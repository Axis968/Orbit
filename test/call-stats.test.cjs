const test=require('node:test');
const assert=require('node:assert/strict');
const summarize=require('../public/call-stats.js');
test('call statistics use RTP measurements and discard samples across ICE pairs',()=>{
  const report=new Map([['t',{type:'transport',selectedCandidatePairId:'p'}],['p',{id:'p',bytesReceived:2000,timestamp:2000,currentRoundTripTime:.018}],['a',{type:'inbound-rtp',kind:'audio',packetsReceived:99,packetsLost:1,jitter:.004,audioLevel:.1}]]);
  assert.deepEqual(summarize(report,{id:'p',time:1000,bytes:1000}),{details:'RTT 18 ms · Gigue 4 ms · Pertes 1.0 % · 8 kbit/s reçus',speaking:true,sample:{id:'p',time:2000,bytes:2000}});
  assert.doesNotMatch(summarize(report,{id:'old',time:1000,bytes:1000}).details,/kbit/);
  assert.equal(summarize(new Map()).details,'');
});
