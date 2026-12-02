// Read-only probes: do the tWHSK/tUSDT/tWBTC test tokens expose a public
// mint/faucet/drip? eth_call only — nothing is sent, no gas needed.
const { ethers } = require('ethers');
const provider = new ethers.JsonRpcProvider('https://testnet.hsk.xyz', 133);
const W = '0xA4E6AD3eC00c9a15Ba100b9a6b4572dd123f2172';
const tokens = { tWHSK: '0x198c3EC5530463290e2F16988Bf6B8006F4C6995', tUSDT: '0xD57a8171b83E154145f47DcE512786173a9A36ca', tWBTC: '0x2C7A171A58AE1690Cf1e01e296aB0CF9Dfc04aA2' };
const iface = new ethers.Interface([
  'function mint(address to, uint256 amount)',
  'function faucet()', 'function drip()', 'function claim()',
  'function owner() view returns (address)',
  'function totalSupply() view returns (uint256)',
  'function name() view returns (string)',
]);
(async () => {
  for (const [name, addr] of Object.entries(tokens)) {
    console.log(`--- ${name} ${addr}`);
    try { console.log('  name:', await new ethers.Contract(addr, ['function name() view returns (string)'], provider).name(),
      '| totalSupply:', (await new ethers.Contract(addr, ['function totalSupply() view returns (uint256)'], provider).totalSupply()).toString()); } catch (e) { console.log('  name/supply read failed:', e.message); }
    try { console.log('  owner:', await new ethers.Contract(addr, ['function owner() view returns (address)'], provider).owner()); } catch { console.log('  owner: (no owner() — not Ownable or different interface)'); }
    for (const fn of ['mint', 'faucet', 'drip', 'claim']) {
      try {
        const data = fn === 'mint'
          ? iface.encodeFunctionData('mint', [W, ethers.parseUnits('1', 18)])
          : iface.encodeFunctionData(fn, []);
        await provider.call({ to: addr, from: W, data });
        console.log(`  ${fn}(): eth_call SUCCEEDED (would succeed on-chain if sent with gas)`);
      } catch (e) {
        const reason = (e.info && e.info.error && e.info.error.message) || e.shortMessage || e.message;
        console.log(`  ${fn}(): reverts -> ${String(reason).slice(0, 120)}`);
      }
    }
  }
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
