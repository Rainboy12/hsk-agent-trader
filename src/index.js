/**
 * Main loop — monitor prices, evaluate signals, execute only when
 * signal + risk checks pass. Logs everything.
 * Testnet only. PAPER_MODE on by default: no transactions are sent.
 */
const { ethers } = require('ethers');
const config = require('../config');
const { PriceMonitor } = require('./price');
const { evaluate, shouldCompareSpread } = require('./signals');
const { checkTrade, checkPositions, killSwitchActive, isPaused } = require('./risk');
const { executeSwap, openPosition, closePosition } = require('./executor');
const { loadWallet } = require('./wallet');
const { loadPositions, loadPnl } = require('./state');

async function main() {
  console.log('=== HSK Agent Trading — Track 1 ===');
  console.log(`Network: HSK testnet (chain ${config.chainId}) — ${config.rpcUrl}`);
  console.log(`Mode: ${config.paperMode ? 'PAPER (no tx sent)' : 'LIVE TESTNET'}`);
  console.log(`Kill switch: state/KILL file or HSK_KILL=1`);

  const provider = new ethers.JsonRpcProvider(config.rpcUrl, config.chainId);
  // Testnet RPC can be slow — retry the first connect a few times.
  let chainId = null;
  for (let attempt = 1; attempt <= 3 && chainId === null; attempt++) {
    try {
      chainId = Number((await provider.getNetwork()).chainId);
    } catch (e) {
      console.log(`[warn] connect attempt ${attempt}/3 failed: ${e.message}`);
      if (attempt < 3) await new Promise((r) => setTimeout(r, 3000));
    }
  }
  if (chainId === null) throw new Error('Could not reach HSK testnet RPC after 3 attempts.');
  if (chainId !== config.chainId) {
    throw new Error(`Wrong chain: connected to ${chainId}, expected ${config.chainId}. Refusing to run.`);
  }
  console.log(`Connected to chain ${chainId}.`);

  let wallet = null;
  if (!config.paperMode) {
    wallet = await loadWallet(provider);
    console.log(`Wallet: ${wallet.address} (testnet throwaway only)`);
  } else {
    console.log('Paper mode: wallet not loaded (no tx will be sent).');
  }

  const pairs = config.dex.pairs.filter((p) => p.pool);
  if (!pairs.length) {
    console.log('[warn] No DEX pool configured yet (config.dex.pairs has no pool address).');
    console.log('[warn] Agent will idle-poll once research lands the HSKSwap addresses.');
    console.log('[warn] Drop them into config.js only — then restart.');
  }

  const monitor = new PriceMonitor(provider);
  const primary = pairs[0];

  async function onPrice(prices) {
    if (killSwitchActive()) { console.log('[risk] KILL SWITCH ACTIVE — halting.'); return; }
    if (isPaused()) { console.log('[paused] skipping tick.'); return; }
    if (!primary || prices[primary.name] === undefined) return;

    const price = prices[primary.name];
    const history = monitor.getHistory(primary.name);
    console.log(`[tick] ${primary.name} price=${price} samples=${history.length}`);

    // 1) Stop-loss / take-profit on open positions first.
    for (const { action, position, reason } of checkPositions(price)) {
      console.log(`[risk] ${reason} — closing ${position.id}`);
      if (!config.paperMode && wallet) {
        try {
          await executeSwap({ provider, wallet, tokenIn: position.token, tokenOut: primary.tokenB, fee: primary.fee, amountIn: position.size, price, pairName: primary.name, side: 'SELL' });
        } catch (e) { console.log(`[exec] close failed: ${e.message}`); continue; }
      }
      const closed = closePosition(position.id, price);
      if (closed) console.log(`[pnl] closed ${position.id}: realised ${closed.pnlDelta.toFixed(6)}`);
    }

    // 2) Signals. Spread only compares two pairs quoting the SAME token.
    const second = pairs[1] && shouldCompareSpread(primary, pairs[1]) ? pairs[1] : null;
    const secondName = second ? second.name : null;
    const secondPrice = secondName && prices[secondName] !== undefined ? prices[secondName] : null;
    const verdict = evaluate(history, secondPrice);
    console.log(`[signal] ${verdict.signal} — momentum: ${verdict.momentum.reason} | mean-rev: ${verdict.meanReversion.reason} | spread: ${verdict.spread.reason}`);

    // 3) Execute only on a fresh signal + passing risk checks.
    if (verdict.signal === 'BUY') {
      const size = config.trading.maxTradeSize; // quote-token units to spend
      const check = checkTrade({ size, price, side: 'BUY' });
      if (!check.ok) { console.log(`[risk] BUY blocked: ${check.reasons.join('; ')}`); return; }
      const tokenAmount = size / price; // tokenA bought with `size` quote
      try {
        if (!config.paperMode && wallet) {
          await executeSwap({ provider, wallet, tokenIn: primary.tokenB, tokenOut: primary.tokenA, fee: primary.fee, amountIn: size, price, pairName: primary.name, side: 'BUY' });
        } else {
          console.log(`[paper] BUY ${tokenAmount.toFixed(6)} ${primary.name} for ${size} quote @ ${price} — NO TX SENT`);
        }
        openPosition({ pair: primary.name, token: primary.tokenA, entryPrice: price, size: tokenAmount, quoteSpent: size });
      } catch (e) { console.log(`[exec] BUY failed: ${e.message}`); }
    } else if (verdict.signal === 'SELL') {
      const positions = loadPositions();
      if (!positions.length) { console.log('[signal] SELL but no open positions — nothing to do.'); return; }
      for (const pos of positions) {
        const check = checkTrade({ size: pos.quoteSpent, price, side: 'SELL' });
        if (!check.ok) { console.log(`[risk] SELL blocked: ${check.reasons.join('; ')}`); continue; }
        try {
          if (!config.paperMode && wallet) {
            await executeSwap({ provider, wallet, tokenIn: pos.token, tokenOut: primary.tokenB, fee: primary.fee, amountIn: pos.size, price, pairName: primary.name, side: 'SELL' });
          }
          const closed = closePosition(pos.id, price);
          if (closed) console.log(`[pnl] closed ${pos.id}: realised ${closed.pnlDelta.toFixed(6)}`);
        } catch (e) { console.log(`[exec] SELL failed: ${e.message}`); }
      }
    }
  }

  if (pairs.length) {
    monitor.start(config.trading.pollIntervalMs, onPrice);
    console.log(`Polling every ${config.trading.pollIntervalMs / 1000}s. Ctrl+C to stop. CLI: npm run cli`);
  } else {
    // Idle: keep process alive and re-check config every minute (so a
    // config drop-in + no restart still gets noticed in logs).
    console.log('Idling (no pairs). Press Ctrl+C to stop.');
    setInterval(() => console.log('[idle] still waiting for DEX addresses in config.js'), 60000);
  }
}

if (require.main === module) {
  main().catch((e) => { console.error(`[fatal] ${e.message}`); process.exit(1); });
}

module.exports = { main };
