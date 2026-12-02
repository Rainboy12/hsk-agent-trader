/**
 * Conversational CLI — readline chat interface for the agent.
 * Commands: status, positions, pnl, price, buy <token> <amount>,
 *           sell <token> <amount>, pause, resume, stop, help
 */
const readline = require('readline');
const { ethers } = require('ethers');
const config = require('../config');
const { PriceMonitor } = require('./price');
const { loadPositions, loadPnl, loadTrades } = require('./state');
const { isPaused, setPaused, killSwitchActive, checkTrade } = require('./risk');
const { executeSwap, openPosition, closePosition } = require('./executor');
const { loadWallet } = require('./wallet');

function fmt(n, d = 6) {
  return typeof n === 'number' && isFinite(n) ? n.toFixed(d) : String(n);
}

function printStatus(monitor) {
  const pnl = loadPnl();
  const positions = loadPositions();
  console.log('--- STATUS ---');
  console.log(`Mode:        ${config.paperMode ? 'PAPER (no tx sent)' : 'LIVE TESTNET'}`);
  console.log(`Network:     HSK testnet chain ${config.chainId} — ${config.rpcUrl}`);
  console.log(`SwapRouter02: ${config.dex.swapRouter || '(not configured yet — TBD)'}`);
  console.log(`QuoterV2:    ${config.dex.quoter || '(not configured yet — TBD)'}`);
  console.log(`Paused:      ${isPaused() ? 'YES' : 'no'}`);
  console.log(`Kill switch: ${killSwitchActive() ? 'ACTIVE — trading halted' : 'off'}`);
  console.log(`Positions:   ${positions.length} open`);
  console.log(`Realised PnL: ${fmt(pnl.realised, 4)} (quote units) over ${pnl.trades} trades — ${pnl.wins} wins / ${pnl.losses} losses`);
  console.log(`Daily loss:  ${fmt(pnl.dailyLoss, 4)} / cap ${config.trading.dailyLossCap}`);
  for (const [name, s] of Object.entries(monitor.latest)) {
    console.log(`Price ${name}: ${fmt(s.price)} (updated ${new Date(s.ts).toLocaleTimeString()})`);
  }
}

function printPositions() {
  const positions = loadPositions();
  console.log('--- POSITIONS ---');
  if (!positions.length) { console.log('(none open)'); return; }
  for (const p of positions) {
    console.log(`• ${p.id} | ${p.pair} | ${fmt(p.size)} tokens @ entry ${fmt(p.entryPrice)} | spent ${fmt(p.quoteSpent, 4)} quote | opened ${p.openedAt}`);
  }
}

function printPnl() {
  const pnl = loadPnl();
  const trades = loadTrades();
  console.log('--- P&L ---');
  console.log(`Realised: ${fmt(pnl.realised, 4)} quote units | trades: ${pnl.trades} | wins: ${pnl.wins} | losses: ${pnl.losses} | daily loss: ${fmt(pnl.dailyLoss, 4)}/${config.trading.dailyLossCap}`);
  console.log('--- Recent trades (last 10) ---');
  for (const t of trades.slice(-10)) {
    console.log(`• ${t.ts} ${t.mode} ${t.side} ${t.pair || ''} in=${t.amountIn} out=${t.amountOut} @ ${t.price}${t.txHash ? ' tx=' + t.txHash : ''}${t.pnl !== undefined ? ' pnl=' + fmt(t.pnl, 4) : ''}`);
  }
}

async function main() {
  const provider = new ethers.JsonRpcProvider(config.rpcUrl, config.chainId);
  const monitor = new PriceMonitor(provider);
  let wallet = null;
  if (!config.paperMode) {
    try { wallet = await loadWallet(provider); } catch (e) { console.log(`[warn] ${e.message}`); }
  }

  console.log('HSK Agent Trading CLI — type "help" for commands. Testnet only.');
  console.log(`Mode: ${config.paperMode ? 'PAPER (no tx sent)' : 'LIVE TESTNET'}`);
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: 'hsk-agent> ' });
  rl.prompt();

  rl.on('line', async (line) => {
    const [cmd, ...args] = line.trim().split(/\s+/);
    try {
      switch ((cmd || '').toLowerCase()) {
        case 'help':
          console.log('status | positions | pnl | price | buy <token> <amount> | sell <token> <amount> | pause | resume | stop');
          console.log('buy/sell amount is in quote-token units (tokenB). buy spends quote to get tokenA of PAIR-1.');
          break;
        case 'status': printStatus(monitor); break;
        case 'positions': printPositions(); break;
        case 'pnl': printPnl(); break;
        case 'price': {
          const prices = await monitor.pollOnce();
          if (!Object.keys(prices).length) console.log('(no pairs configured yet — set config.dex.pairs, or check RPC)');
          for (const [n, p] of Object.entries(prices)) console.log(`${n}: ${fmt(p)}`);
          break;
        }
        case 'buy': case 'sell': {
          const [token, amountStr] = args;
          const amount = Number(amountStr);
          const side = cmd.toUpperCase();
          const pair = config.dex.pairs.find((p) => p.pool);
          if (!pair) { console.log('No pair configured yet — cannot trade. Set config.dex.pairs first.'); break; }
          if (!token || !(amount > 0)) { console.log(`Usage: ${cmd} <token> <amount>  (amount in quote-token units)`); break; }
          const prices = await monitor.pollOnce();
          const price = prices[pair.name];
          if (!price) { console.log('Could not fetch price — check RPC / pair address.'); break; }
          const check = checkTrade({ size: amount, price, side });
          if (!check.ok) { console.log(`Blocked by risk: ${check.reasons.join('; ')}`); break; }
          if (side === 'BUY') {
            if (!config.paperMode && wallet) await executeSwap({ provider, wallet, tokenIn: pair.tokenB, tokenOut: pair.tokenA, fee: pair.fee, amountIn: amount, price, pairName: pair.name, side });
            else console.log(`[paper] BUY ${fmt(amount / price)} ${token} for ${amount} quote @ ${price} — NO TX SENT`);
            openPosition({ pair: pair.name, token: pair.tokenA, entryPrice: price, size: amount / price, quoteSpent: amount });
            console.log('Position opened. See "positions".');
          } else {
            const pos = loadPositions().find((p) => p.token === token || p.pair === pair.name);
            if (!pos) { console.log('No open position matching that token — see "positions".'); break; }
            if (!config.paperMode && wallet) await executeSwap({ provider, wallet, tokenIn: pos.token, tokenOut: pair.tokenB, fee: pair.fee, amountIn: pos.size, price, pairName: pair.name, side });
            else console.log(`[paper] SELL ${fmt(pos.size)} ${token} for ~${fmt(pos.size * price, 4)} quote @ ${price} — NO TX SENT`);
            const closed = closePosition(pos.id, price);
            if (closed) console.log(`Closed. Realised PnL: ${fmt(closed.pnlDelta, 4)}`);
          }
          break;
        }
        case 'pause': setPaused(true); console.log('Paused — the main loop will skip ticks.'); break;
        case 'resume': setPaused(false); console.log('Resumed.'); break;
        case 'stop': case 'exit': case 'quit':
          console.log('Stopping. Bye.');
          // Defer exit one tick so any pending async command output flushes first.
          setTimeout(() => { rl.close(); process.exit(0); }, 200);
          break;
        case '': break;
        default: console.log(`Unknown command "${cmd}" — type "help".`);
      }
    } catch (e) {
      console.log(`[error] ${e.message}`);
    }
    rl.prompt();
  });
}

if (require.main === module) {
  main().catch((e) => { console.error(`[fatal] ${e.message}`); process.exit(1); });
}
module.exports = { main };
