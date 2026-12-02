// ONE real live testnet trade through the agent's executor.
// Run with: HSK_PAPER_MODE=false node scripts/live-trade.js
// Buys tWHSK with 1 tUSDT on the tWHSK/tUSDT pool (fee 3000) via SwapRouter02.
// Within risk limits: size 1 (min 0.1 / max 10), 1% slippage guard, exact-amount approval.
const { ethers } = require('ethers');
const config = require('../config');
const { loadWallet } = require('../src/wallet');
const { PriceMonitor } = require('../src/price');
const { executeSwap, openPosition } = require('../src/executor');

const PAIR = config.dex.pairs[0]; // tWHSK/tUSDT
const TUSDT = config.dex.tokens.tUSDT;
const TWHSK = config.dex.tokens.tWHSK;
const AMOUNT_IN = 1; // tUSDT

(async () => {
  if (config.paperMode) {
    console.error('ABORT: PAPER_MODE is still ON. Run with HSK_PAPER_MODE=false.');
    process.exit(1);
  }
  const provider = new ethers.JsonRpcProvider(config.rpcUrl, config.chainId);
  const wallet = await loadWallet(provider);
  console.log('wallet:', wallet.address);
  console.log('HSK:', ethers.formatEther(await provider.getBalance(wallet.address)));
  const usdt = new ethers.Contract(TUSDT, ['function balanceOf(address) view returns (uint256)'], provider);
  console.log('tUSDT before:', ethers.formatUnits(await usdt.balanceOf(wallet.address), 6));
  const whsk = new ethers.Contract(TWHSK, ['function balanceOf(address) view returns (uint256)'], provider);
  console.log('tWHSK before:', ethers.formatUnits(await whsk.balanceOf(wallet.address), 18));

  const pm = new PriceMonitor(provider, [PAIR]);
  const price = await pm.fetchPrice(PAIR);
  console.log('live price tWHSK/tUSDT:', price);

  const result = await executeSwap({
    provider, wallet,
    tokenIn: TUSDT, tokenOut: TWHSK, fee: PAIR.fee,
    amountIn: AMOUNT_IN, price, pairName: PAIR.name, side: 'BUY',
  });
  console.log('trade result:', JSON.stringify({ mode: result.mode, txHash: result.txHash, blockNumber: result.blockNumber, amountIn: result.amountIn, amountOut: result.amountOut }, null, 2));

  console.log('tUSDT after:', ethers.formatUnits(await usdt.balanceOf(wallet.address), 6));
  console.log('tWHSK after:', ethers.formatUnits(await whsk.balanceOf(wallet.address), 18));
  console.log('HSK after:', ethers.formatEther(await provider.getBalance(wallet.address)));

  if (result.mode === 'live' && result.txHash) {
    openPosition({ pair: PAIR.name, token: TWHSK, entryPrice: price, size: parseFloat(result.amountOut), quoteSpent: AMOUNT_IN });
    console.log('position opened in state/positions.json');
  }
})().catch((e) => { console.error('ERR', e.message); process.exit(1); });
