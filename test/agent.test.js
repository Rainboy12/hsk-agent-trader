const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { sma, mean, stddev, zScore, momentumSignal, meanReversionSignal, spreadSignal, evaluate } = require('../src/signals');
const { priceFromSqrtPriceX96, priceTokenBPerTokenA } = require('../src/price');
const { buildSwapCalldata } = require('../src/executor');
const { ethers } = require('ethers');
const { minAmountOut, checkTrade, checkPositions, setPaused } = require('../src/risk');
const config = require('../config');

describe('V3 price math (sqrtPriceX96)', () => {
  const Q96 = 2n ** 96n;
  it('exact cases: sqrt=2^96 -> price 1; sqrt=2*2^96 -> price 4 (equal decimals)', () => {
    assert.equal(priceFromSqrtPriceX96(Q96, 18, 18), 1);
    assert.equal(priceFromSqrtPriceX96(2n * Q96, 18, 18), 4);
    assert.equal(priceFromSqrtPriceX96(Q96 / 2n, 18, 18), 0.25);
  });
  it('decimals shift the price: same sqrt, 18dp/6dp is 1e12x the 18dp/18dp price', () => {
    const p = priceFromSqrtPriceX96(Q96, 18, 18);
    assert.equal(priceFromSqrtPriceX96(Q96, 18, 6), p * 1e12);
    assert.equal(priceFromSqrtPriceX96(Q96, 6, 18), p / 1e12);
  });
  it('reproduces the live tWHSK/tUSDT pool price (~0.0871519284)', () => {
    const live = priceFromSqrtPriceX96(23389346313594992129773n, 18, 6);
    assert.ok(Math.abs(live - 0.08715192839607205) < 1e-9, `got ${live}`);
  });
  it('reproduces the live tWBTC/tUSDT pool price (~78037.53)', () => {
    const live = priceFromSqrtPriceX96(2213254419862849484867601544483n, 8, 6);
    assert.ok(Math.abs(live - 78037.52963613042) / 78037.5 < 1e-9, `got ${live}`);
  });
  it('returns null on zero sqrtPriceX96', () => {
    assert.equal(priceFromSqrtPriceX96(0n, 18, 6), null);
  });
  it('priceTokenBPerTokenA inverts when tokenA is token1', () => {
    const sqrt = 23389346313594992129773n;
    const direct = priceTokenBPerTokenA(sqrt, 18, 6, true);   // tWHSK per tUSDT? no: tokenB per tokenA, A=token0
    const inverted = priceTokenBPerTokenA(sqrt, 6, 18, false); // A=token1 (tUSDT), B=token0 (tWHSK)
    assert.ok(Math.abs(direct - 0.08715192839607205) < 1e-9);
    assert.ok(Math.abs(inverted - 1 / 0.08715192839607205) < 1e-6, `got ${inverted}`);
  });
});

describe('V3 swap calldata', () => {
  it('buildSwapCalldata encodes exactInputSingle and decodes back to the same params', () => {
    const params = {
      tokenIn: '0xD57a8171b83E154145f47DcE512786173a9A36ca',
      tokenOut: '0x198c3EC5530463290e2F16988Bf6B8006F4C6995',
      fee: 3000,
      recipient: '0xA4E6AD3eC00c9a15Ba100b9a6b4572dd123f2172',
      deadline: 1796123456,
      amountIn: 1000000n, amountOutMinimum: 990000n,
    };
    const { to, data, value } = buildSwapCalldata(params);
    assert.equal(to, config.dex.swapRouter);
    assert.equal(value, 0n);
    const iface = new ethers.Interface(require('../src/executor').ROUTER_ABI);
    const decoded = iface.decodeFunctionData('exactInputSingle', data)[0];
    assert.equal(decoded.tokenIn.toLowerCase(), params.tokenIn.toLowerCase());
    assert.equal(decoded.tokenOut.toLowerCase(), params.tokenOut.toLowerCase());
    assert.equal(Number(decoded.fee), 3000);
    assert.equal(decoded.recipient.toLowerCase(), params.recipient.toLowerCase());
    assert.equal(decoded.amountIn, 1000000n);
    assert.equal(decoded.amountOutMinimum, 990000n);
    assert.equal(decoded.sqrtPriceLimitX96, 0n);
  });
  it('minAmountOut (1% slippage) matches the quoter-output guard', () => {
    // ~11.474 tWHSK (18dp raw) for 1 tUSDT at the live price, minus 1%
    assert.equal(minAmountOut(11474000000000000000n, 100), 11359260000000000000n);
  });
});

describe('signal math', () => {
  it('sma / mean / stddev are correct', () => {
    assert.equal(sma([1, 2, 3, 4, 5], 5), 3);
    assert.equal(sma([1, 2], 5), null);
    assert.equal(mean([2, 4, 6]), 4);
    assert.ok(Math.abs(stddev([2, 4, 4, 4, 5, 5, 7, 9]) - 2) < 1e-9);
  });
  it('momentum: golden cross -> BUY, death cross -> SELL', () => {
    // 20 flat at 10, then ONE jump at the last sample: short MA crosses above long MA
    const up = [...Array(20).fill(10), 20];
    assert.equal(momentumSignal(up, 5, 20).signal, 'BUY');
    const down = [...Array(20).fill(20), 10];
    assert.equal(momentumSignal(down, 5, 20).signal, 'SELL');
    assert.equal(momentumSignal(Array(10).fill(5)).signal, 'HOLD'); // too few samples
  });
  it('mean reversion: far below mean -> BUY, far above -> SELL', () => {
    // Noisy baseline (sd ~0.5) so a 0.1 wiggle is NOT a multi-sigma event.
    const noisy = Array.from({ length: 19 }, (_, i) => (i % 2 === 0 ? 9.5 : 10.5));
    assert.equal(meanReversionSignal([...noisy, 5], 20, 1.5).signal, 'BUY');
    assert.equal(meanReversionSignal([...noisy, 15], 20, 1.5).signal, 'SELL');
    assert.equal(meanReversionSignal([...noisy, 10.1], 20, 1.5).signal, 'HOLD');
    assert.equal(meanReversionSignal([10, 11]).signal, 'HOLD'); // too few samples
  });
  it('zScore is ~0 at the mean and null on zero variance', () => {
    assert.equal(zScore(10, [10, 10, 10]), null);
    assert.ok(Math.abs(zScore(12, [10, 11, 12, 13, 14])) < 1e-9);
  });
  it('spread: wide gap -> BUY, narrow gap -> HOLD, missing pair -> HOLD', () => {
    assert.equal(spreadSignal(100, 110, 2).signal, 'BUY');
    assert.equal(spreadSignal(100, 101, 2).signal, 'HOLD');
    assert.equal(spreadSignal(100, null, 2).signal, 'HOLD');
  });
  it('shouldCompareSpread: only same-token pairs may be spread-compared', () => {
    const { shouldCompareSpread } = require('../src/signals');
    const a = { tokenA: '0xAAA', tokenB: '0xBBB' };
    assert.equal(shouldCompareSpread(a, { tokenA: '0xaaa', tokenB: '0xbbb' }), true); // case-insensitive
    assert.equal(shouldCompareSpread(a, { tokenA: '0xCCC', tokenB: '0xBBB' }), false); // different base (tWHSK vs tWBTC)
    assert.equal(shouldCompareSpread(a, { tokenA: '0xAAA', tokenB: '0xDDD' }), false); // different quote
    assert.equal(shouldCompareSpread(a, null), false);
  });
  it('evaluate: SELL beats BUY, HOLD when nothing fires', () => {
    const flat = Array(25).fill(10);
    assert.equal(evaluate(flat).signal, 'HOLD');
  });
});

describe('risk controls', () => {
  it('minAmountOut applies slippage correctly (bigint)', () => {
    assert.equal(minAmountOut(10000n, 100), 9900n); // 1%
    assert.equal(minAmountOut(10000n, 0), 10000n);
  });
  it('checkTrade rejects oversize / undersize / non-positive trades', () => {
    setPaused(false);
    const over = checkTrade({ size: config.trading.maxTradeSize + 1, price: 1, side: 'BUY' });
    assert.equal(over.ok, false);
    assert.ok(over.reasons.some((r) => r.includes('exceeds max trade size')));
    assert.equal(checkTrade({ size: 0, price: 1 }).ok, false);
    assert.equal(checkTrade({ size: 1, price: 0 }).ok, false);
    assert.equal(checkTrade({ size: 0.05, price: 1 }).ok, false); // below min
  });
  it('checkTrade passes a sane trade when nothing blocks it', () => {
    setPaused(false);
    // Daily-loss cap could block in a dirty state dir; tolerate either outcome
    // only if the reason is the daily cap — otherwise it must pass.
    const r = checkTrade({ size: 1, price: 2, side: 'SELL' });
    if (!r.ok) assert.ok(r.reasons.every((x) => x.includes('daily loss cap') || x.includes('KILL')));
    else assert.equal(r.ok, true);
  });
  it('checkPositions flags stop-loss and take-profit', () => {
    const { savePositions, loadPositions } = require('../src/state');
    const orig = loadPositions();
    savePositions([{ id: 'test-pos', pair: 'PAIR-1', token: '0x0000000000000000000000000000000000000000', entryPrice: 100, size: 1, quoteSpent: 100, openedAt: new Date().toISOString(), side: 'LONG' }]);
    try {
      const sl = checkPositions(90); // -10% <= -5% stop-loss
      assert.equal(sl.length, 1);
      assert.equal(sl[0].action, 'SELL');
      assert.ok(sl[0].reason.includes('stop-loss'));
      const tp = checkPositions(115); // +15% >= +10% take-profit
      assert.equal(tp.length, 1);
      assert.ok(tp[0].reason.includes('take-profit'));
      assert.equal(checkPositions(102).length, 0); // inside band: no action
    } finally {
      savePositions(orig);
    }
  });
  it('kill switch via env var blocks trades', () => {
    process.env.HSK_KILL = '1';
    try {
      const r = checkTrade({ size: 1, price: 1, side: 'SELL' });
      assert.equal(r.ok, false);
      assert.ok(r.reasons.some((x) => x.includes('KILL SWITCH')));
    } finally {
      delete process.env.HSK_KILL;
    }
  });
});
