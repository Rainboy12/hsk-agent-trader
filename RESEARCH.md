# HSK Chain Horizon — Track 1 (AI Agent Trading) — RESEARCH

Verified 2026-12-02 ~01:30–01:40 WIB by the research track. Read-only + one fresh throwaway wallet. Nothing deployed, no real funds touched, no existing user wallet/key touched. Deadline: 3 Dec 2026 11:00 WIB.

## 1. RPC liveness — LIVE, claims verified

- RPC: `https://testnet.hsk.xyz`
- `eth_chainId` → `0x85` (= 133) ✅
- `eth_blockNumber` → `0x22caa17` = **36,481,559** at first check; `0x22caa7f` = 36,481,663 a few minutes later (chain advancing) ✅
- Latency: first call ~9.5 s (cold / via egress proxy), subsequent calls ~1.8 s.
- Explorer: `https://testnet-explorer.hskchain.net/` → **HTTP 200**, Blockscout ("HashKey Chain Testnet blockchain explorer"), 203,462 bytes in ~3.1 s ✅
- EVM-compatible: standard JSON-RPC (`eth_chainId`, `eth_blockNumber`, `eth_getCode`, `eth_call`, `eth_getBalance`) all work.

## 2. Faucet — address + reCAPTCHA v2 only, NO social auth. Claim NOT completed (captcha blocker)

- `https://faucet.hsk.xyz` redirects to `https://faucet.hskchain.net/faucet` (HTTP 200, React SPA, JS-rendered).
- Claim flow (read from the served JS bundle `main.DPnlh5Fq.js` + `envs.js`):
  - Paste wallet address, solve **reCAPTCHA v2** (site key present in `envs.js`), click **"Send me 1 HSK"**.
  - Frontend POSTs `https://faucet-api.hashkeychain.net/api/faucet/drip` with body `{token: <recaptcha-v2-token>, address}` plus headers `X-Signature` (HMAC-SHA256, `username="faucet"`, `headers="x-date request-line"`) and `X-Timestamp`, then polls `/api/faucet/query?txId=...`.
  - Amount: **1 HSK**, **once per address per 24 hours** (FAQ text in bundle).
  - **No X/Twitter follow, no Discord, no Telegram, no wallet-connect, no login.** Mentions of Twitter/Discord in the bundle are footer links and Terms-of-Service boilerplate only ("may implement social authentication…"), not part of the claim flow.
- Claim attempt for the fresh wallet: **NOT completed.** A curl POST without a captcha token first returned HTTP 000 (transient egress failure), on retry the API answered `401 {"message":"Missing X-Signature header","error":"Unauthorized","statusCode":401}` — the API is reachable and enforces its auth. A valid reCAPTCHA v2 token can only be obtained by solving the captcha in a browser, which this track cannot do.
- Balance of fresh wallet after attempt: **0 HSK** (`eth_getBalance` → `0x0`).
- **Blocker / next step:** needs a live-browser session (or the user) to open https://faucet.hskchain.net/faucet, solve the captcha, and submit address `0xA4E6AD3eC00c9a15Ba100b9a6b4572dd123f2172`. Then re-check balance.
- Observation (no value reproduced): `envs.js` ships the HMAC secret client-side in plaintext. Do not rely on it; the captcha is the real gate either way.

## 3. HSKSwap testnet contracts — found, on-chain VERIFIED

HSKSwap is a **Uniswap V3 fork** (SwapRouter02 / V3 Factory / QuoterV2 / NonfungiblePositionManager).

### Source of addresses — IMPORTANT CAVEAT
Addresses below come from a third-party hackathon repo, `AceVikings/horizon-hack-flow`, file `deployments/133.json` (their testnet run, 2 Nov 2026; same Horizon hackathon family). They are **NOT** from official HSK docs — `docs.hskchain.net` (homepage fetched) lists no contract addresses, and the official npm package `@hskswap/smart-order-router@1.0.1` (downloaded and inspected) confirms chain 133 = HASHKEY_TESTNET and the testnet subgraph URL but does **not** list these testnet addresses. However every address was verified on-chain (see below), and all cross-checks are internally consistent, so they are usable for the build with that provenance noted.

### Testnet (chain 133) — all have deployed bytecode

| Contract | Address | Code bytes |
|---|---|---|
| V3 Factory | `0x2dC2c21D1049F786C535bF9d45F999dB5474f3A0` | 49,070 |
| SwapRouter02 | `0xa6914E66690c6794244B5f66a09eAEbf66254237` | 48,994 |
| QuoterV2 | `0x73820d9eE5Bf1BfcD429580320FC7A374E8fa1cC` | 16,546 |
| NonfungiblePositionManager | `0x73dEc6bfa6751509b08480bd97f54b874E3b20e8` | 48,768 |
| WHSK (wrapped native) | `0xCA8aAceEC5Db1e91B9Ed3a344bA026c4a2B3ebF6` | 6,286 |
| tUSDT ("TESTDT", 6 dec) | `0xD57a8171b83E154145f47DcE512786173a9A36ca` | 4,980 |
| tWHSK ("TESTHSK", 18 dec) | `0x198c3EC5530463290e2F16988Bf6B8006F4C6995` | 4,980 |
| tWBTC ("TESTBTC", 8 dec) | `0x2C7A171A58AE1690Cf1e01e296aB0CF9Dfc04aA2` | 4,980 |
| WHSK/USDT pool (fee 3000) | `0x840fa6e439F52cEa60dABec8BBB820DE80dDb542` | 44,284 |
| WBTC/USDT pool (fee 3000) | `0x9d6A06ae873aD5d34ef13Ac8afE3BA80d1A5eF07` | 44,284 |

Multicall3 `0xcA11bde05977b3631167028862bE2a173976CA11` listed in the same file — **not** code-checked (standard address, low priority).

### On-chain cross-checks (all passed)
- `router.factory()` → `0x2dC2c21D…` (the factory) ✅
- `pool.factory()` → same factory ✅
- WHSK/USDT pool `token0()` = tWHSK, `token1()` = tUSDT, `fee()` = 3000 ✅
- `factory.getPool(tWHSK, tUSDT, 3000)` → pool address ✅
- `symbol()`/`decimals()` match the table above ✅
- Pool state (live liquidity, prices match the repo's Supra oracle init prices):
  - WHSK/USDT: liquidity 744,097,250,641,454,677; slot0 tick −300727 → **~0.0871 tUSDT per tWHSK** (Supra init $0.087415) ✅
  - WBTC/USDT: liquidity 1,783,701,361; slot0 tick 66601 → **~$78,037 per tWBTC** (Supra init $78,577) ✅
- Testnet subgraph (from official npm package): `https://graphnode-testnet.hashkeychain.net/subgraphs/name/uniswap-v3/hsk-test`

### Mainnet (chain 177) — for reference only, DO NOT use on testnet
Factory `0x972cA9D1662F5e029cD18327D29026532E84c742`, SwapRouter02 `0x2c16f75b95Cf1390c328aB70e2CEE7f4b80bD8F3`, QuoterV2 `0x603f70466fDdbE3F238220B9a74FFF419a2BbFDD`, NPM `0xDF0A9b833Db0E4CeEa103A4408f3B68e7FC0cad5`, WHSK `0xB210D2120d57b758EE163cFfb43e73728c471Cf1` (confirmed from the official npm package + independent docs).

### Closest alternatives if these testnet addresses ever fail
- The same repo's vaults (already-deployed demo traders on these pools): Vault-HSK `0xF80A74F4D9C17Db8a2a0F32558a9FC3A63e2Bcd2`, Vault-BTC `0x6Da0c6EF7328d3aD6b0b8781770D941D065a6693`.
- Official HSK docs repo / HSKSwap app: `hskswap.com` was unreachable from this machine (DNS fails, per prior research); no official testnet address list found.

## 4. Tool versions

| Tool | Version / status |
|---|---|
| node | v24.22.1 |
| npm | 10.9.4 |
| git | 2.43.0 |
| gh CLI | 2.102.0 — **authed** (`gh auth status`: logged in to github.com as Rainboy12, active account, https protocol; token not printed) |
| forge | 1.10.1 (foundry, `~/.foundry/bin/forge`, commit 7c15a1dd, build 2026-11-26) |
| ffmpeg | 8.1.2 |

## 5. Fresh throwaway wallet (project only)

- **Address: `0xA4E6AD3eC00c9a15Ba100b9a6b4572dd123f2172`**
- Generated with ethers v6 (`Wallet.createRandom()`, from `~/workspace/garapan/aura/node_modules/ethers`; ESM import failed on NODE_PATH, CJS `require` worked).
- Keystore JSON (encrypted, random 32-char base64 password) saved to `~/workspace/hsk-hackathon/.wallet.json`, mode **600**.
- Password saved to `~/workspace/hsk-hackathon/.wallet-pass`, mode **600**.
- Private key / mnemonic / keystore content / password are **not** printed anywhere in this file or the report.
- Balance: **0 HSK** (faucet claim pending — see §2).

## 6. Blockers / open items

1. **Faucet claim blocked on reCAPTCHA v2** — needs a live-browser solve for the wallet above (1 HSK / 24 h). Without it the agent wallet has no gas; the build cannot submit testnet txs until funded.
2. **Testnet DEX addresses are third-party-sourced** (horizon-hack-flow repo), not official HSK docs — on-chain verification is strong, but the build should not present them as "official".
3. No official HSKSwap testnet frontend/docs page with addresses was found; `hskswap.com` unreachable from this machine.
