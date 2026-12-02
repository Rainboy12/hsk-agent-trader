const { ethers } = require('ethers');
(async () => {
  const provider = new ethers.JsonRpcProvider('https://testnet.hsk.xyz', 133);
  const W = '0xA4E6AD3eC00c9a15Ba100b9a6b4572dd123f2172';
  const iface = new ethers.Interface(['function faucet()']);
  const data = iface.encodeFunctionData('faucet', []);
  for (const [name, addr] of Object.entries({ tWHSK: '0x198c3EC5530463290e2F16988Bf6B8006F4C6995', tUSDT: '0xD57a8171b83E154145f47DcE512786173a9A36ca' })) {
    try {
      const res = await provider.send('debug_traceCall', [{ from: W, to: addr, data }, 'latest', { tracer: 'callTracer', tracerConfig: { onlyTopCall: false } }]);
      console.log(`--- ${name} trace:`, JSON.stringify(res).slice(0, 2000));
    } catch (e) { console.log(`--- ${name} trace failed:`, (e.info?.error?.message || e.message).slice(0, 200)); }
  }
})();
