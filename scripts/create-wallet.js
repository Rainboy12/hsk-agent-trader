/**
 * Create a fresh THROWAWAY testnet wallet (keystore + passphrase file).
 * Usage: node scripts/create-wallet.js
 * Writes .wallet.json (mode 600) and .wallet-pass (mode 600).
 * Prints ONLY the address — never the key or passphrase.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { ethers } = require('ethers');

async function main() {
  const dir = path.join(__dirname, '..');
  const walletPath = path.join(dir, '.wallet.json');
  const passPath = path.join(dir, '.wallet-pass');
  if (fs.existsSync(walletPath)) {
    console.log(`Wallet already exists at ${walletPath} — refusing to overwrite.`);
    console.log('Delete it first if you really want a fresh one (it holds only testnet funds).');
    process.exit(1);
  }
  const password = crypto.randomBytes(24).toString('hex');
  const wallet = ethers.Wallet.createRandom();
  const keystore = await wallet.encrypt(password);
  fs.writeFileSync(walletPath, keystore, { mode: 0o600 });
  fs.writeFileSync(passPath, password, { mode: 0o600 });
  console.log('Throwaway testnet wallet created.');
  console.log(`Address: ${wallet.address}`);
  console.log('Fund it from the HSK testnet faucet (see README), then run the agent.');
  console.log('Files are mode 600 and git-ignored. Never share them.');
}

main().catch((e) => { console.error(e.message); process.exit(1); });
