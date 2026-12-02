/**
 * HSK Chain Horizon — Track 1 (AI Agent Trading)
 * ALL configuration lives here. DEX addresses are the ONLY place that
 * needs updating. Testnet only. No mainnet, no real funds.
 *
 * HSKSwap is a Uniswap V3 fork (NOT V2): pricing reads pool slot0
 * sqrtPriceX96, swaps go through SwapRouter02 exactInputSingle with a
 * QuoterV2 quote.
 *
 * ADDRESS PROVENANCE: the HSKSwap addresses below are community-sourced
 * (AceVikings/horizon-hack-flow deployments/133.json), NOT official HSK
 * docs — but each was verified on-chain (eth_getCode non-empty, and the
 * factory/pool cross-checks pass). See README for the caveat.
 */
const path = require('path');

const PAPER_MODE = process.env.HSK_PAPER_MODE !== 'false'; // default ON (safe)

module.exports = {
  // --- Network (HSK Chain testnet) ---
  rpcUrl: process.env.HSK_RPC_URL || 'https://testnet.hsk.xyz',
  chainId: 133,
  explorerUrl: 'https://testnet-explorer.hskchain.net',

  // --- Wallet (fresh throwaway testnet wallet) ---
  // Keystore JSON + passphrase file. NEVER print keys. Code fails clearly if absent.
  walletPath: process.env.HSK_WALLET_PATH || path.join(__dirname, '.wallet.json'),
  walletPassPath: process.env.HSK_WALLET_PASS_PATH || path.join(__dirname, '.wallet-pass'),

  // --- DEX (HSKSwap testnet, Uniswap V3 fork) ---
  // Community-sourced, on-chain-verified (see header). Drop replacements here only.
  dex: {
    factory: '0x2dC2c21D1049F786C535bF9d45F999dB5474f3A0',
    swapRouter: '0xa6914E66690c6794244B5f66a09eAEbf66254237', // SwapRouter02
    quoter: '0x73820d9eE5Bf1BfcD429580320FC7A374E8fa1cC',    // QuoterV2
    positionManager: '0x73dEc6bfa6751509b08480bd97f54b874E3b20e8',
    weth: '0xCA8aAceEC5Db1e91B9Ed3a344bA026c4a2B3ebF6',      // WHSK (wrapped HSK)
    // Test tokens. NOTE: the pools trade tWHSK (TESTHSK), not WHSK.
    // Each test token exposes an on-chain faucet() (no social auth) — but
    // calling it is still a tx, so it needs HSK gas first. WHSK wrapping
    // also needs HSK gas, so it is not a workaround for the gas blocker.
    tokens: {
      tWHSK: '0x198c3EC5530463290e2F16988Bf6B8006F4C6995', // TESTHSK, 18dp
      tUSDT: '0xD57a8171b83E154145f47DcE512786173a9A36ca', // TESTDT, 6dp
      tWBTC: '0x2C7A171A58AE1690Cf1e01e296aB0CF9Dfc04aA2', // TESTBTC, 8dp
    },
    pairs: [
      // price = tokenB per tokenA. tokenA is the base, tokenB the quote.
      { name: 'tWHSK/tUSDT', pool: '0x840fa6e439F52cEa60dABec8BBB820DE80dDb542', tokenA: '0x198c3EC5530463290e2F16988Bf6B8006F4C6995', tokenB: '0xD57a8171b83E154145f47DcE512786173a9A36ca', tokenADecimals: 18, tokenBDecimals: 6, fee: 3000 },
      { name: 'tWBTC/tUSDT', pool: '0x9d6A06ae873aD5d34ef13Ac8afE3BA80d1A5eF07', tokenA: '0x2C7A171A58AE1690Cf1e01e296aB0CF9Dfc04aA2', tokenB: '0xD57a8171b83E154145f47DcE512786173a9A36ca', tokenADecimals: 8, tokenBDecimals: 6, fee: 3000 },
    ],
  },

  // --- Trading parameters ---
  trading: {
    pollIntervalMs: 15000,          // price poll interval
    maxTradeSize: 10,               // max quote-token (tokenB) amount per trade
    minTradeSize: 0.1,              // min quote-token amount per trade
    slippageBps: 100,               // 1% slippage guard (100 bps)
    stopLossPct: 5,                 // close position if price falls 5% below entry
    takeProfitPct: 10,              // close position if price rises 10% above entry
    dailyLossCap: 5,                // halt trading after 5 quote-token units lost in a day
    maxOpenPositions: 3,
    shortMaPeriod: 5,               // momentum: short MA window (samples)
    longMaPeriod: 20,               // momentum: long MA window (samples)
    meanReversionWindow: 20,        // mean-reversion rolling window (samples)
    meanReversionZ: 1.5,            // |z| above this triggers a mean-reversion signal
    spreadThresholdPct: 2,          // spread between two pairs above this = signal
  },

  paperMode: PAPER_MODE,

  // --- Kill switch: create state/KILL, or set HSK_KILL=1, to halt all trading ---
  killFile: path.join(__dirname, 'state', 'KILL'),

  // --- State files ---
  stateDir: path.join(__dirname, 'state'),
  priceHistoryFile: path.join(__dirname, 'state', 'price-history.json'),
  positionsFile: path.join(__dirname, 'state', 'positions.json'),
  tradesFile: path.join(__dirname, 'state', 'trades.json'),
  pnlFile: path.join(__dirname, 'state', 'pnl.json'),
};
