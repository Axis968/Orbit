'use strict';
function summarizeCall(report,previous) {
  const values=[...report.values()];
  const transport=values.find(stat=>stat.type==='transport'&&stat.selectedCandidatePairId);
  const pair=transport&&report.get(transport.selectedCandidatePairId);
  const audio=values.filter(stat=>stat.type==='inbound-rtp'&&stat.kind==='audio'&&stat.packetsReceived>0);
  const details=[];
  if(Number.isFinite(pair?.currentRoundTripTime))details.push('RTT '+Math.round(pair.currentRoundTripTime*1000)+' ms');
  const jitter=audio.map(stat=>stat.jitter).filter(Number.isFinite);
  if(jitter.length)details.push('Gigue '+Math.round(Math.max(...jitter)*1000)+' ms');
  const lost=audio.reduce((sum,stat)=>sum+Math.max(0,stat.packetsLost||0),0);
  const total=lost+audio.reduce((sum,stat)=>sum+stat.packetsReceived,0);
  if(total)details.push('Pertes '+(100*lost/total).toFixed(1)+' %');
  const sample=pair&&Number.isFinite(pair.bytesReceived)?{id:pair.id,bytes:pair.bytesReceived,time:pair.timestamp}:null;
  if(sample&&previous?.id===sample.id&&sample.time>previous.time&&sample.bytes>=previous.bytes){
    details.push(Math.round(8*(sample.bytes-previous.bytes)/(sample.time-previous.time))+' kbit/s reçus');
  }
  return {details:details.join(' · '),sample,speaking:audio.some(stat=>stat.audioLevel>.035)};
}
if(typeof module!=='undefined')module.exports=summarizeCall;
