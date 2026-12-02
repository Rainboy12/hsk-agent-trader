/**
 * Wallet loading — fresh throwaway TESTNET wallet only.
 * Loads an ethers v6 encrypted keystore (.wallet.json) + passphrase file.
 * Fails with a clear message if absent. Never prints keys.
 */
const fs = require('fs');
const { ethers } = require('ethers');
const config = require('../config');

async function loadWallet(provider) {
  if (!fs.existsSync(config.walletPath)) {
    throw new Error(
      `Wallet not found at ${config.walletPath}. ` +
      `Ask the research track to generate the throwaway testnet wallet ` +
      `(.wallet.json keystore + .wallet-pass), or run: node scripts/create-wallet.js`
    );
  }
  if (!fs.existsSync(config.walletPassPath)) {
    throw new Error(
      `Wallet passphrase file not found at ${config.walletPassPath}. ` +
      `Create it with mode 600 containing only the keystore passphrase.`
    );
  }
  const keystore = fs.readFileSync(config.walletPath, 'utf8');
  const password = fs.readFileSync(config.walletPassPath, 'utf8').trim();
  const wallet = await ethers.Wallet.fromEncryptedJson(keystore, password);
  return provider ? wallet.connect(provider) : wallet;
}

module.exports = { loadWallet };
