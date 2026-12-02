// Claim test tokens via each token's on-chain faucet().
// faucet() eth_call succeeds (mint/drip/claim revert). Sends real txs — needs HSK gas.
// Usage: node scripts/claim-test-tokens.js
const { ethers } = require('ethers');
const { loadWallet } = require('../src/wallet');
const config = require('../config');

const TOKENS = {
  tUSDT: '0xD57a8171b83E154145f47DcE512786173a9A36ca',
  tWHSK: '0x198c3EC5530463290e2F16988Bf6B8006F4C6995',
  tWBTC: '0x2C7A171A58AE1690Cf1e01e296aB0CF9Dfc04aA2',
};
const ERC20 = [
  'function balanceOf(address) view returns (uint256)',
  'function decimals() view returns (uint8)',
  'function faucet()',
];

(async () => {
  const provider = new ethers.JsonRpcProvider(config.rpcUrl, config.chainId);
  const wallet = await loadWallet(provider);
  console.log('wallet:', wallet.address);
  const hsk = await provider.getBalance(wallet.address);
  console.log('HSK balance:', ethers.formatEther(hsk));
  const fee = await provider.getFeeData();
  console.log('gasPrice:', fee.gasPrice ? ethers.formatUnits(fee.gasPrice, 'gwei') + ' gwei' : 'n/a');

  for (const [name, addr] of Object.entries(TOKENS)) {
    const c = new ethers.Contract(addr, ERC20, wallet);
    const dec = Number(await c.decimals());
    const before = await c.balanceOf(wallet.address);
    console.log(`\n--- ${name}: balance before ${ethers.formatUnits(before, dec)}`);
    if (before > 0n) { console.log('  already funded, skipping faucet()'); continue; }
    try {
      const gas = await c.faucet.estimateGas();
      console.log(`  faucet() gas estimate: ${gas}`);
      const tx = await c.faucet();
      console.log(`  faucet() sent: ${tx.hash}`);
      const receipt = await tx.wait();
      console.log(`  confirmed in block ${receipt.blockNumber}, status ${receipt.status}`);
      const after = await c.balanceOf(wallet.address);
      console.log(`  balance after: ${ethers.formatUnits(after, dec)}`);
    } catch (e) {
      console.log(`  faucet() FAILED: ${(e.info && e.info.error && e.info.error.message) || e.shortMessage || e.message}`);
    }
  }
  const hskAfter = await provider.getBalance(wallet.address);
  console.log('\nHSK balance after:', ethers.formatEther(hskAfter));
})().catch((e) => { console.error('ERR', e.message); process.exit(1); });
