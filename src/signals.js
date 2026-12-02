/**
 * Signal engine — honest, simple, explainable. No backtests, no fake claims.
 * Signals are computed from LIVE testnet prices only.
 *
 * 1. Momentum: short MA vs long MA crossover (BUY on cross up, SELL on cross down).
 * 2. Mean reversion: z-score vs rolling mean (|z| > threshold, price far from mean).
 * 3. Spread: if two pairs quote the same token, a price gap above threshold = signal.
 */
const config = require('../config');

function sma(values, period) {
  if (!values || values.length < period) return null;
  const slice = values.slice(-period);
  return slice.reduce((a, b) => a + b, 0) / slice.length;
}

function mean(values) {
  if (!values || !values.length) return null;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

function stddev(values, m) {
  if (!values || values.length < 2) return null;
  const mu = m !== undefined ? m : mean(values);
  const variance = values.reduce((a, v) => a + (v - mu) ** 2, 0) / values.length;
  return Math.sqrt(variance);
}

function zScore(price, values) {
  const mu = mean(values);
  const sd = stddev(values, mu);
  if (mu === null || sd === null || sd === 0) return null;
  return (price - mu) / sd;
}

/** Momentum: returns 'BUY' | 'SELL' | 'HOLD'. Needs longMaPeriod samples. */
function momentumSignal(prices, shortPeriod, longPeriod) {
  const t = config.trading;
  shortPeriod = shortPeriod ?? t.shortMaPeriod;
  longPeriod = longPeriod ?? t.longMaPeriod;
  if (!prices || prices.length < longPeriod + 1) return { signal: 'HOLD', reason: 'not enough samples for MA' };
  const shortNow = sma(prices, shortPeriod);
  const longNow = sma(prices, longPeriod);
  const shortPrev = sma(prices.slice(0, -1), shortPeriod);
  const longPrev = sma(prices.slice(0, -1), longPeriod);
  if ([shortNow, longNow, shortPrev, longPrev].some((v) => v === null)) {
    return { signal: 'HOLD', reason: 'MA unavailable' };
  }
  if (shortPrev <= longPrev && shortNow > longNow) {
    return { signal: 'BUY', reason: `golden cross: SMA${shortPeriod} ${shortNow.toFixed(6)} crossed above SMA${longPeriod} ${longNow.toFixed(6)}` };
  }
  if (shortPrev >= longPrev && shortNow < longNow) {
    return { signal: 'SELL', reason: `death cross: SMA${shortPeriod} ${shortNow.toFixed(6)} crossed below SMA${longPeriod} ${longNow.toFixed(6)}` };
  }
  return { signal: 'HOLD', reason: `no crossover (SMA${shortPeriod} ${shortNow.toFixed(6)} vs SMA${longPeriod} ${longNow.toFixed(6)})` };
}

/** Mean reversion: BUY when price is far BELOW the rolling mean, SELL when far ABOVE. */
function meanReversionSignal(prices, window, zThreshold) {
  const t = config.trading;
  window = window ?? t.meanReversionWindow;
  zThreshold = zThreshold ?? t.meanReversionZ;
  if (!prices || prices.length < window) return { signal: 'HOLD', reason: 'not enough samples for mean reversion', z: null };
  const recent = prices.slice(-window);
  const price = prices[prices.length - 1];
  const z = zScore(price, recent);
  if (z === null) return { signal: 'HOLD', reason: 'z-score unavailable', z: null };
  if (z <= -zThreshold) return { signal: 'BUY', reason: `price ${z.toFixed(2)}σ below ${window}-sample mean (oversold)`, z };
  if (z >= zThreshold) return { signal: 'SELL', reason: `price ${z.toFixed(2)}σ above ${window}-sample mean (overbought)`, z };
  return { signal: 'HOLD', reason: `z = ${z.toFixed(2)} within ±${zThreshold}`, z };
}

/** Spread between two pairs quoting the same token: |p1-p2|/avg above threshold. */
function spreadSignal(priceA, priceB, thresholdPct) {
  const t = config.trading;
  thresholdPct = thresholdPct ?? t.spreadThresholdPct;
  if (priceA === null || priceA === undefined || priceB === null || priceB === undefined) {
    return { signal: 'HOLD', reason: 'second pair unavailable', spreadPct: null };
  }
  const avg = (priceA + priceB) / 2;
  if (avg <= 0) return { signal: 'HOLD', reason: 'invalid prices', spreadPct: null };
  const spreadPct = (Math.abs(priceA - priceB) / avg) * 100;
  if (spreadPct >= thresholdPct) {
    const cheap = priceA < priceB ? 'A' : 'B';
    return { signal: 'BUY', reason: `spread ${spreadPct.toFixed(2)}% ≥ ${thresholdPct}% — pair ${cheap} is cheaper`, spreadPct };
  }
  return { signal: 'HOLD', reason: `spread ${spreadPct.toFixed(2)}% < ${thresholdPct}%`, spreadPct };
}

/** Spread comparison is only meaningful for two pairs quoting the SAME token
 * (same base + same quote). Comparing different assets (e.g. tWHSK vs tWBTC
 * prices) would fire a permanent false "spread" — that bug opened 3 bogus
 * paper positions on 2026-12-02 before this guard existed. */
function shouldCompareSpread(pairA, pairB) {
  if (!pairA || !pairB) return false;
  return String(pairA.tokenA).toLowerCase() === String(pairB.tokenA).toLowerCase()
    && String(pairA.tokenB).toLowerCase() === String(pairB.tokenB).toLowerCase();
}

/** Combine signals for one pair. BUY wins only if no SELL disagrees; SELL wins if any SELL. */
function evaluate(prices, secondPrice = null) {
  const mom = momentumSignal(prices);
  const mr = meanReversionSignal(prices);
  const sp = secondPrice !== null ? spreadSignal(prices[prices.length - 1], secondPrice) : { signal: 'HOLD', reason: 'no second pair' };
  const votes = [mom, mr, sp].map((s) => s.signal);
  let signal = 'HOLD';
  if (votes.includes('SELL')) signal = 'SELL';
  else if (votes.includes('BUY')) signal = 'BUY';
  return { signal, momentum: mom, meanReversion: mr, spread: sp };
}

module.exports = { sma, mean, stddev, zScore, momentumSignal, meanReversionSignal, spreadSignal, shouldCompareSpread, evaluate };
