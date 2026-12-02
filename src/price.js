/**
 * Price monitor — Uniswap V3 pools. Reads pool slot0 sqrtPriceX96 and
 * derives price = tokenB per tokenA (decimals-adjusted, token0/token1
 * ordering handled). Tracks history in memory and persists it to
 * state/price-history.json.
 */
const { ethers } = require('ethers');
const config = require('../config');
const { loadPriceHistory, savePriceHistory } = require('./state');

const POOL_ABI = [
  'function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint8 feeProtocol, bool unlocked)',
  'function token0() view returns (address)',
  'function token1() view returns (address)',
  'function fee() view returns (uint24)',
  'function liquidity() view returns (uint128)',
];

const MAX_HISTORY = 500; // samples kept per pair
const Q96 = 2n ** 96n;
const Q192 = 2n ** 192n;
const SCALE = 10n ** 12n; // 12 digits of precision in the returned float

/**
 * Pure V3 price math (BigInt-exact, no float precision loss on huge sqrt values).
 * @returns token1 per token0, human units (decimals-adjusted), or null on bad input.
 */
function priceFromSqrtPriceX96(sqrtPriceX96, decimals0, decimals1) {
  const sqrt = BigInt(sqrtPriceX96);
  if (sqrt <= 0n) return null;
  // raw price = (sqrt / 2^96)^2  (token1 raw per token0 raw)
  // human price = raw * 10^(dec0 - dec1)
  const exp = decimals0 - decimals1;
  let num = sqrt * sqrt * SCALE;
  let den = Q192;
  if (exp >= 0) num *= 10n ** BigInt(exp);
  else den *= 10n ** BigInt(-exp);
  return Number(num / den) / 1e12;
}

/**
 * Price of tokenA in units of tokenB, given the pool's sqrtPriceX96 and
 * whether tokenA is token0. Inverts when tokenA is token1.
 */
function priceTokenBPerTokenA(sqrtPriceX96, decimalsA, decimalsB, aIsToken0) {
  if (aIsToken0) return priceFromSqrtPriceX96(sqrtPriceX96, decimalsA, decimalsB);
  const p = priceFromSqrtPriceX96(sqrtPriceX96, decimalsB, decimalsA);
  return p === null || p === 0 ? null : 1 / p;
}

class PriceMonitor {
  constructor(provider, pairs = null) {
    this.provider = provider;
    this.pairs = (pairs || config.dex.pairs).filter((p) => p.pool);
    this.history = loadPriceHistory(); // { [pairName]: [{ ts, price }] }
    this.latest = {}; // { [pairName]: { price, ts } }
  }

  async fetchPrice(poolCfg) {
    const pool = new ethers.Contract(poolCfg.pool, POOL_ABI, this.provider);
    const [slot0, token0] = await Promise.all([pool.slot0(), pool.token0()]);
    const aIsToken0 = token0.toLowerCase() === String(poolCfg.tokenA).toLowerCase();
    const price = priceTokenBPerTokenA(
      slot0.sqrtPriceX96, poolCfg.tokenADecimals, poolCfg.tokenBDecimals, aIsToken0
    );
    if (price === null) throw new Error(`Invalid sqrtPriceX96 for ${poolCfg.name}`);
    return price;
  }

  async pollOnce() {
    const out = {};
    for (const poolCfg of this.pairs) {
      try {
        const price = await this.fetchPrice(poolCfg);
        const sample = { ts: Date.now(), price };
        this.latest[poolCfg.name] = sample;
        (this.history[poolCfg.name] = this.history[poolCfg.name] || []).push(sample);
        if (this.history[poolCfg.name].length > MAX_HISTORY) {
          this.history[poolCfg.name] = this.history[poolCfg.name].slice(-MAX_HISTORY);
        }
        out[poolCfg.name] = price;
      } catch (e) {
        console.warn(`[price] ${poolCfg.name}: ${e.message}`);
      }
    }
    if (Object.keys(out).length) savePriceHistory(this.history);
    return out;
  }

  getHistory(pairName) {
    return (this.history[pairName] || []).map((s) => s.price);
  }

  getLatest(pairName) {
    return this.latest[pairName] || null;
  }

  start(intervalMs, onPrice) {
    const tick = async () => {
      const prices = await this.pollOnce();
      if (onPrice) await onPrice(prices);
    };
    tick();
    return setInterval(tick, intervalMs);
  }
}

module.exports = { PriceMonitor, priceFromSqrtPriceX96, priceTokenBPerTokenA, POOL_ABI };
