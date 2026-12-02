/**
 * Risk controls — every trade must pass these BEFORE execution.
 * - Kill switch: state/KILL file exists OR HSK_KILL=1 → halt everything.
 * - Max trade size per trade, min trade size.
 * - Stop-loss / take-profit on open positions (checked by the main loop).
 * - Daily loss cap: halt new trades once the day's realised loss hits the cap.
 * - Max open positions.
 * - Paused flag (CLI pause/resume, in-memory).
 */
const fs = require('fs');
const config = require('../config');
const { loadPnl, loadPositions } = require('./state');

let paused = false;
function isPaused() { return paused; }
function setPaused(v) { paused = !!v; return paused; }

function killSwitchActive() {
  if (process.env.HSK_KILL === '1') return true;
  try { return fs.existsSync(config.killFile); } catch { return false; }
}

/** Check a proposed trade. Returns { ok, reasons[] }. */
function checkTrade({ size, price, side = 'BUY' }) {
  const t = config.trading;
  const reasons = [];
  if (killSwitchActive()) reasons.push('KILL SWITCH ACTIVE (state/KILL or HSK_KILL=1)');
  if (paused) reasons.push('agent paused (CLI pause)');
  if (config.paperMode && side === 'LIVE') reasons.push('paper mode is on');
  if (!(size > 0)) reasons.push('size must be > 0');
  if (size > t.maxTradeSize) reasons.push(`size ${size} exceeds max trade size ${t.maxTradeSize}`);
  if (size < t.minTradeSize) reasons.push(`size ${size} below min trade size ${t.minTradeSize}`);
  if (!(price > 0)) reasons.push('price must be > 0');
  const pnl = loadPnl();
  if (pnl.dailyLoss >= t.dailyLossCap) {
    reasons.push(`daily loss cap hit: lost ${pnl.dailyLoss.toFixed(4)} / cap ${t.dailyLossCap}`);
  }
  if (side === 'BUY' && loadPositions().length >= t.maxOpenPositions) {
    reasons.push(`max open positions reached (${t.maxOpenPositions})`);
  }
  return { ok: reasons.length === 0, reasons };
}

/** Check open positions against stop-loss / take-profit at the current price. */
function checkPositions(currentPrice) {
  const t = config.trading;
  const actions = [];
  for (const pos of loadPositions()) {
    const changePct = ((currentPrice - pos.entryPrice) / pos.entryPrice) * 100;
    if (changePct <= -t.stopLossPct) {
      actions.push({ action: 'SELL', position: pos, reason: `stop-loss: ${changePct.toFixed(2)}% <= -${t.stopLossPct}%` });
    } else if (changePct >= t.takeProfitPct) {
      actions.push({ action: 'SELL', position: pos, reason: `take-profit: ${changePct.toFixed(2)}% >= +${t.takeProfitPct}%` });
    }
  }
  return actions;
}

/** Slippage guard: minimum acceptable output for a swap. */
function minAmountOut(amountOut, slippageBps = config.trading.slippageBps) {
  // amountOut is a bigint (raw units). Returns bigint.
  return (amountOut * BigInt(10000 - slippageBps)) / 10000n;
}

module.exports = { isPaused, setPaused, killSwitchActive, checkTrade, checkPositions, minAmountOut };
