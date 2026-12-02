/**
 * Executor — Uniswap V3 (HSKSwap = V3 fork).
 * Flow: QuoterV2 quoteExactInputSingle (static call, free) -> slippage guard
 * -> exact-amount ERC20 approve to SwapRouter02 -> exactInputSingle.
 * In PAPER_MODE (default) it quotes against live pool prices and logs the
 * intended trade — no transaction is sent.
 */
const { ethers } = require('ethers');
const config = require('../config');
const { minAmountOut } = require('./risk');
const { appendTrade, loadPositions, savePositions, recordPnl } = require('./state');

const ERC20_ABI = [
  'function decimals() view returns (uint8)',
  'function symbol() view returns (string)',
  'function balanceOf(address) view returns (uint256)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function approve(address spender, uint256 amount) returns (bool)',
];
// QuoterV2: quote fns are NOT view — call them via .staticCall().
const QUOTER_ABI = [
  'function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, uint24 fee, uint160 sqrtPriceLimitX96) params) external returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)',
];
const ROUTER_ABI = [
  // SwapRouter02 (NOT the V3-v1 SwapRouter): ExactInputSingleParams has NO
  // deadline field — deadline lives in multicall, not in the swap struct.
  // The v1 struct (with deadline) hashes to selector 0x414bf389, which does
  // not exist on this router and reverts with no data. Verified against the
  // Blockscout-verified ABI: selector here is 0x04e45aaf.
  'function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params) external payable returns (uint256 amountOut)',
];

const ROUTER_IFACE = new ethers.Interface(ROUTER_ABI);

async function getDecimals(provider, token) {
  const c = new ethers.Contract(token, ERC20_ABI, provider);
  return Number(await c.decimals());
}

/** Free read: what would exactInputSingle return for this swap? */
async function getQuote(provider, { tokenIn, tokenOut, fee, amountIn }) {
  const decimalsIn = await getDecimals(provider, tokenIn);
  const amountInRaw = ethers.parseUnits(String(amountIn), decimalsIn);
  const quoter = new ethers.Contract(config.dex.quoter, QUOTER_ABI, provider);
  const q = await quoter.quoteExactInputSingle.staticCall({
    tokenIn, tokenOut, amountIn: amountInRaw, fee, sqrtPriceLimitX96: 0,
  });
  return { amountInRaw, amountOutRaw: q.amountOut, gasEstimate: q.gasEstimate, sqrtPriceX96After: q.sqrtPriceX96After };
}

/** Build the exact calldata a live swap would send (no signing, no broadcast). */
function buildSwapCalldata({ tokenIn, tokenOut, fee, recipient, amountIn, amountOutMinimum }) {
  const data = ROUTER_IFACE.encodeFunctionData('exactInputSingle', [{
    tokenIn, tokenOut, fee, recipient, amountIn, amountOutMinimum, sqrtPriceLimitX96: 0,
  }]);
  return { to: config.dex.swapRouter, data, value: 0n };
}

/**
 * Execute (or paper-log) a swap.
 * @param {object} opts { provider, wallet, tokenIn, tokenOut, fee, amountIn (human units), price, pairName, side }
 * @returns {object} { mode: 'paper'|'live', txHash?, amountOut, ... }
 */
async function executeSwap({ provider, wallet, tokenIn, tokenOut, fee, amountIn, price, pairName, side = 'BUY' }) {
  if (!config.dex.swapRouter) {
    throw new Error('DEX router address not configured — set config.dex.swapRouter (see README, Testnet addresses).');
  }
  if (!config.dex.quoter) {
    throw new Error('Quoter address not configured — set config.dex.quoter.');
  }
  const quote = await getQuote(provider, { tokenIn, tokenOut, fee, amountIn });
  const decimalsOut = await getDecimals(provider, tokenOut);
  const amountOutMin = minAmountOut(quote.amountOutRaw);

  const trade = {
    mode: config.paperMode ? 'paper' : 'live',
    pair: pairName, side, tokenIn, tokenOut, fee,
    amountIn: String(amountIn), amountOut: ethers.formatUnits(quote.amountOutRaw, decimalsOut),
    amountOutMin: amountOutMin.toString(), price, slippageBps: config.trading.slippageBps,
    quoteGasEstimate: quote.gasEstimate.toString(),
  };

  if (config.paperMode) {
    trade.txHash = null;
    appendTrade(trade);
    console.log(`[paper] ${side} ${amountIn} -> ~${trade.amountOut} (min ${ethers.formatUnits(amountOutMin, decimalsOut)}, quote gas ~${quote.gasEstimate}) @ price ${price} — NO TX SENT`);
    return { mode: 'paper', ...trade, amountOutRaw: quote.amountOutRaw };
  }

  // LIVE (testnet only): exact-amount approve, then exactInputSingle.
  const token = new ethers.Contract(tokenIn, ERC20_ABI, wallet);
  const allowance = await token.allowance(wallet.address, config.dex.swapRouter);
  if (allowance < quote.amountInRaw) {
    console.log(`[live] approving exactly ${amountIn} of ${tokenIn} for router...`);
    const approveTx = await token.approve(config.dex.swapRouter, quote.amountInRaw);
    await approveTx.wait();
    console.log(`[live] approve confirmed: ${approveTx.hash}`);
  }
  const router = new ethers.Contract(config.dex.swapRouter, ROUTER_ABI, wallet);
  const tx = await router.exactInputSingle({
    tokenIn, tokenOut, fee, recipient: wallet.address,
    amountIn: quote.amountInRaw, amountOutMinimum: amountOutMin, sqrtPriceLimitX96: 0,
  });
  console.log(`[live] swap sent: ${tx.hash} — waiting for confirmation...`);
  const receipt = await tx.wait();
  trade.txHash = tx.hash;
  trade.blockNumber = receipt.blockNumber;
  appendTrade(trade);
  console.log(`[live] swap confirmed in block ${receipt.blockNumber}: ${tx.hash}`);
  return { mode: 'live', ...trade, receipt };
}

/** Open a tracked position after a BUY (paper or live). */
function openPosition({ pair, token, entryPrice, size, quoteSpent }) {
  const positions = loadPositions();
  const pos = {
    id: `pos-${Date.now()}`, pair, token, entryPrice, size, quoteSpent,
    openedAt: new Date().toISOString(), side: 'LONG',
  };
  positions.push(pos);
  savePositions(positions);
  return pos;
}

/** Close a tracked position after a SELL; records realised PnL. */
function closePosition(positionId, exitPrice) {
  const positions = loadPositions();
  const idx = positions.findIndex((p) => p.id === positionId);
  if (idx === -1) return null;
  const pos = positions[idx];
  const proceeds = pos.size * exitPrice;
  const pnlDelta = proceeds - pos.quoteSpent;
  positions.splice(idx, 1);
  savePositions(positions);
  recordPnl(pnlDelta, pnlDelta > 0);
  appendTrade({ mode: config.paperMode ? 'paper' : 'live', pair: pos.pair, side: 'SELL', tokenIn: pos.token, tokenOut: 'quote', amountIn: String(pos.size), amountOut: String(proceeds), price: exitPrice, closeReason: 'position closed', pnl: pnlDelta });
  return { position: pos, pnlDelta };
}

module.exports = { executeSwap, openPosition, closePosition, getDecimals, getQuote, buildSwapCalldata, ERC20_ABI, QUOTER_ABI, ROUTER_ABI };
