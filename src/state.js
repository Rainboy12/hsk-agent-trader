/**
 * State persistence — JSON files under state/.
 * positions.json: open positions { id, pair, token, entryPrice, size, quoteSpent, openedAt, side }
 * trades.json:    append-only trade log
 * pnl.json:       realised PnL + daily loss tracking
 * price-history.json: recent price samples per pair
 */
const fs = require('fs');
const path = require('path');
const config = require('../config');

function ensureStateDir() {
  fs.mkdirSync(config.stateDir, { recursive: true });
}

function readJson(file, fallback) {
  try {
    if (!fs.existsSync(file)) return fallback;
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    console.warn(`[state] could not read ${path.basename(file)}: ${e.message}; using default`);
    return fallback;
  }
}

function writeJson(file, data) {
  ensureStateDir();
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file); // atomic-ish
}

const loadPositions = () => readJson(config.positionsFile, []);
const savePositions = (p) => writeJson(config.positionsFile, p);
const loadTrades = () => readJson(config.tradesFile, []);
const loadPnl = () => readJson(config.pnlFile, { realised: 0, trades: 0, wins: 0, losses: 0, dailyLoss: 0, dailyLossDate: null });
const savePnl = (p) => writeJson(config.pnlFile, p);
const loadPriceHistory = () => readJson(config.priceHistoryFile, {});
const savePriceHistory = (h) => writeJson(config.priceHistoryFile, h);

function appendTrade(trade) {
  const trades = loadTrades();
  trades.push({ ...trade, ts: new Date().toISOString() });
  writeJson(config.tradesFile, trades);
  return trades.length;
}

/** Record a realised PnL delta (quote-token units, negative = loss). */
function recordPnl(delta, won) {
  const pnl = loadPnl();
  const today = new Date().toISOString().slice(0, 10);
  if (pnl.dailyLossDate !== today) { pnl.dailyLoss = 0; pnl.dailyLossDate = today; }
  pnl.realised += delta;
  pnl.trades += 1;
  if (won) pnl.wins += 1; else if (delta < 0) pnl.losses += 1;
  if (delta < 0) pnl.dailyLoss += Math.abs(delta);
  savePnl(pnl);
  return pnl;
}

module.exports = {
  ensureStateDir, readJson, writeJson,
  loadPositions, savePositions, loadTrades, loadPnl, savePnl,
  loadPriceHistory, savePriceHistory, appendTrade, recordPnl,
};
