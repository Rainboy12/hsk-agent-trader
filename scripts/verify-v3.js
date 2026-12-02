const { ethers } = require('ethers');
const provider = new ethers.JsonRpcProvider('https://testnet.hsk.xyz', 133);
const POOL_ABI = ['function slot0() view returns (uint160 sqrtPriceX96,int24 tick,uint16 observationIndex,uint16 observationCardinality,uint16 observationCardinalityNext,uint8 feeProtocol,bool unlocked)',
 'function token0() view returns (address)','function token1() view returns (address)','function fee() view returns (uint24)','function liquidity() view returns (uint128)'];
const ERC20 = ['function decimals() view returns (uint8)','function symbol() view returns (string)','function balanceOf(address) view returns (uint256)'];
const pools = {
  'WHSK/USDT': '0x840fa6e439F52cEa60dABec8BBB820DE80dDb542',
  'WBTC/USDT': '0x9d6A06ae873aD5d34ef13Ac8afE3BA80d1A5eF07',
};
const addrs = { Factory:'0x2dC2c21D1049F786C535bF9d45F999dB5474f3A0', SwapRouter02:'0xa6914E66690c6794244B5f66a09eAEbf66254237', QuoterV2:'0x73820d9eE5Bf1BfcD429580320FC7A374E8fa1cC', PositionManager:'0x73dEc6bfa6751509b08480bd97f54b874E3b20e8', WHSK:'0xCA8aAceEC5Db1e91B9Ed3a344bA026c4a2B3ebF6' };
(async () => {
  console.log('block:', await provider.getBlockNumber());
  for (const [n, a] of Object.entries(addrs)) console.log(n, 'code:', (await provider.getCode(a)).length > 2 ? 'non-empty OK' : 'EMPTY!');
  for (const [name, addr] of Object.entries(pools)) {
    const p = new ethers.Contract(addr, POOL_ABI, provider);
    const [t0, t1, fee, liq, s0] = await Promise.all([p.token0(), p.token1(), p.fee(), p.liquidity(), p.slot0()]);
    const d0 = Number(await new ethers.Contract(t0, ERC20, provider).decimals());
    const s0sym = await new ethers.Contract(t0, ERC20, provider).symbol();
    const d1 = Number(await new ethers.Contract(t1, ERC20, provider).decimals());
    const s1sym = await new ethers.Contract(t1, ERC20, provider).symbol();
    const sqrt = Number(s0.sqrtPriceX96) / 2**96; // approx (precision loss ok for display)
    const raw = sqrt * sqrt;
    const price0in1 = raw * 10**(d0 - d1); // token1 per token0 (human)
    const price1in0 = (1 / raw) * 10**(d1 - d0);
    console.log(`--- ${name} ${addr}\n  token0=${t0} ${s0sym} ${d0}dp  token1=${t1} ${s1sym} ${d1}dp  fee=${fee}  liquidity=${liq}\n  tick=${s0.tick} sqrtPriceX96=${s0.sqrtPriceX96}\n  price ${s0sym} in ${s1sym} = ${price0in1}\n  price ${s1sym} in ${s0sym} = ${price1in0}`);
    const bal = await new ethers.Contract(t0, ERC20, provider).balanceOf('0xA4E6AD3eC00c9a15Ba100b9a6b4572dd123f2172');
    const bal1 = await new ethers.Contract(t1, ERC20, provider).balanceOf('0xA4E6AD3eC00c9a15Ba100b9a6b4572dd123f2172');
    console.log(`  wallet balances: ${s0sym}=${bal} ${s1sym}=${bal1}`);
  }
  console.log('wallet HSK:', ethers.formatEther(await provider.getBalance('0xA4E6AD3eC00c9a15Ba100b9a6b4572dd123f2172')));
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
