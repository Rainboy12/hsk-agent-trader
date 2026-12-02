// Debug why SwapRouter02 exactInputSingle reverts (no revert data).
// Read-only probes + static calls. Nothing is sent.
const { ethers } = require('ethers');
const config = require('../config');

const ROUTER = config.dex.swapRouter;
const QUOTER = config.dex.quoter;
const POOL = config.dex.pairs[0].pool;
const TUSDT = config.dex.tokens.tUSDT;
const TWHSK = config.dex.tokens.tWHSK;
const W = '0xA4E6AD3eC00c9a15Ba100b9a6b4572dd123f2172';

(async () => {
  const provider = new ethers.JsonRpcProvider(config.rpcUrl, config.chainId);
  // 1. Does the router bytecode contain the exactInputSingle selector?
  const code = await provider.getCode(ROUTER);
  console.log('router code bytes:', (code.length - 2) / 2);
  for (const sel of ['414bf389', 'c45a0155', '4aa4a4fc', 'b8e05b16', '04e45aaf']) {
    console.log(`  selector 0x${sel} in bytecode:`, code.toLowerCase().includes(sel));
  }
  // 2. router.factory() ?
  try {
    const f = await provider.call({ to: ROUTER, data: '0xc45a0155' });
    console.log('router.factory():', '0x' + f.slice(26));
  } catch (e) { console.log('router.factory() reverts:', e.shortMessage || e.message); }
  // 3. router.WETH9() ?
  try {
    const w = await provider.call({ to: ROUTER, data: '0x4aa4a4fc' });
    console.log('router.WETH9():', '0x' + w.slice(26));
  } catch (e) { console.log('router.WETH9() reverts:', e.shortMessage || e.message); }
  // 4. pool slot0 unlocked?
  const pool = new ethers.Contract(POOL, [
    'function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint8 feeProtocol, bool unlocked)',
    'function liquidity() view returns (uint128)',
    'function token0() view returns (address)',
    'function token1() view returns (address)',
  ], provider);
  const s = await pool.slot0();
  console.log('pool slot0: tick', s.tick, 'unlocked', s.unlocked, 'liquidity', (await pool.liquidity()).toString());
  console.log('pool token0', await pool.token0(), 'token1', await pool.token1());
  // 5. fresh quoter quote for 1 tUSDT -> tWHSK
  const quoter = new ethers.Contract(QUOTER, [
    'function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, uint24 fee, uint160 sqrtPriceLimitX96) params) external returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)',
  ], provider);
  const q = await quoter.quoteExactInputSingle.staticCall({ tokenIn: TUSDT, tokenOut: TWHSK, amountIn: 1000000n, fee: 3000, sqrtPriceLimitX96: 0 });
  console.log('quote 1 tUSDT ->', ethers.formatUnits(q.amountOut, 18), 'tWHSK, gasEst', q.gasEstimate.toString());
  // 6. static-call the exact swap with minOut = 99% of quote
  const minOut = q.amountOut * 99n / 100n;
  const iface = new ethers.Interface([
    'function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params) external payable returns (uint256 amountOut)',
  ]);
  const deadline = Math.floor(Date.now() / 1000) + 1200;
  const data = iface.encodeFunctionData('exactInputSingle', [{
    tokenIn: TUSDT, tokenOut: TWHSK, fee: 3000, recipient: W, deadline,
    amountIn: 1000000n, amountOutMinimum: minOut, sqrtPriceLimitX96: 0,
  }]);
  try {
    const r = await provider.call({ to: ROUTER, from: W, data });
    console.log('static exactInputSingle (minOut 99%): OK, returned', r);
  } catch (e) {
    console.log('static exactInputSingle (minOut 99%): REVERTS ->', (e.info && e.info.error && (e.info.error.message || JSON.stringify(e.info.error))) || e.shortMessage || e.message);
  }
  // 7. same but minOut = 0 (rule out slippage-guard issue)
  const data0 = iface.encodeFunctionData('exactInputSingle', [{
    tokenIn: TUSDT, tokenOut: TWHSK, fee: 3000, recipient: W, deadline,
    amountIn: 1000000n, amountOutMinimum: 0n, sqrtPriceLimitX96: 0,
  }]);
  try {
    const r = await provider.call({ to: ROUTER, from: W, data: data0 });
    console.log('static exactInputSingle (minOut 0): OK, returned', r);
  } catch (e) {
    console.log('static exactInputSingle (minOut 0): REVERTS ->', (e.info && e.info.error && (e.info.error.message || JSON.stringify(e.info.error))) || e.shortMessage || e.message);
  }
  // 8. allowance check — did the approve actually land?
  const usdt = new ethers.Contract(TUSDT, ['function allowance(address,address) view returns (uint256)'], provider);
  console.log('allowance tUSDT -> router:', (await usdt.allowance(W, ROUTER)).toString());
})().catch((e) => { console.error('ERR', e.message); process.exit(1); });
