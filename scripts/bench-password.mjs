import {scryptSync} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {passwordDigest} from '../backend/password.mjs';
import assert from 'node:assert/strict';
const salt=Buffer.alloc(16,7);
async function sample(hash){
  const start=performance.now();
  const timer=new Promise(resolve=>setTimeout(()=>resolve(performance.now()-start),5));
  const result=await hash('orbit-benchmark',salt);
  return {delay:await timer,result};
}
const old=[],current=[];
for(let n=0;n<5;n++){
  const a=await sample((p,s)=>scryptSync(p,s,64,{N:32768,r:8,p:1,maxmem:64*1024*1024}));
  const b=await sample(passwordDigest);
  assert.deepEqual(a.result,b.result);
  old.push(a.delay);current.push(b.delay);
}
const median=values=>values.sort((a,b)=>a-b)[2].toFixed(1);
console.log('5ms timer, median of five hashes. Sync '+median(old)+' ms. Async '+median(current)+' ms.');
