/**
 * Dry run — proves the V3 wiring end to end WITHOUT sending anything:
 *  1. Reads live slot0 prices from both pools (free).
 *  2. Gets a real QuoterV2 quote for a sample swap (free eth_call).
 *  3. Builds the exact exactInputSingle calldata the live swap would send.
 * No wallet needed, no signing, no broadcast, no gas.
 * Usage: node scripts/dry-run.js [amountInQuoteUnits]  (default: 1 tUSDT)
 */
const { ethers } = require('ethers');
const config = require('../config');
const { PriceMonitor } = require('../src/price');
const { getQuote, buildSwapCalldata } = require('../src/executor');
const { minAmountOut } = require('../src/risk');

async function main() {
  const amountIn = Number(process.argv[2] || 1);
  const provider = new ethers.JsonRpcProvider(config.rpcUrl, config.chainId);
  const chainId = Number((await provider.getNetwork()).chainId);
  console.log(`HSK testnet chain ${chainId}, block ${await provider.getBlockNumber()}`);

  const monitor = new PriceMonitor(provider);
  const prices = await monitor.pollOnce();
  for (const [name, price] of Object.entries(prices)) {
    console.log(`LIVE PRICE ${name}: ${price}`);
  }
  const primary = config.dex.pairs[0];
  const price = prices[primary.name];
  if (price === undefined) throw new Error('Could not read primary pool price.');

  // Quote: spend `amountIn` tUSDT (tokenB) to buy tWHSK (tokenA).
  const quote = await getQuote(provider, {
    tokenIn: primary.tokenB, tokenOut: primary.tokenA, fee: primary.fee, amountIn,
  });
  const decimalsOut = primary.tokenADecimals;
  const amountOutHuman = ethers.formatUnits(quote.amountOutRaw, decimalsOut);
  const amountOutMin = minAmountOut(quote.amountOutRaw);
  console.log(`QUOTE: ${amountIn} tUSDT -> ~${amountOutHuman} tWHSK (fee ${primary.fee}, quote gas ~${quote.gasEstimate})`);
  console.log(`MIN OUT (1% slippage): ${ethers.formatUnits(amountOutMin, decimalsOut)} tWHSK`);

  const recipient = '0xA4E6AD3eC00c9a15Ba100b9a6b4572dd123f2172'; // throwaway wallet (recipient only, not loaded)
  const deadline = Math.floor(Date.now() / 1000) + 1200;
  const call = buildSwapCalldata({
    tokenIn: primary.tokenB, tokenOut: primary.tokenA, fee: primary.fee,
    recipient, deadline, amountIn: quote.amountInRaw, amountOutMinimum: amountOutMin,
  });
  console.log('CALLDATA (exactInputSingle, NOT sent):');
  console.log(`  to: ${call.to}`);
  console.log(`  data: ${call.data}`);
  console.log(`  value: ${call.value}`);
  console.log(`  decoded: tokenIn=${primary.tokenB} tokenOut=${primary.tokenA} fee=${primary.fee} recipient=${recipient} deadline=${deadline} amountIn=${quote.amountInRaw} amountOutMinimum=${amountOutMin}`);
  console.log('Dry run complete — nothing was signed or broadcast. Live swap still blocked: wallet holds 0 HSK for gas.');
}

main().catch((e) => { console.error(`[fatal] ${e.message}`); process.exit(1); });
