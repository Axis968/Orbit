import test from 'node:test';
import assert from 'node:assert/strict';
import {iceConfiguration} from '../backend/ice.mjs';
test('ICE endpoints and expiring TURN credentials',()=>{
  assert.deepEqual(iceConfiguration({},'a'),[]);
  const env={ORBIT_STUN_URL:'stun:[::1]:3478',ORBIT_TURN_URL:'turns:relay.example:5349?transport=tcp',ORBIT_TURN_SECRET:'test-secret'};
  const servers=iceConfiguration(env,'alice',0);
  assert.equal(servers[1].username,'3600:alice');
  assert.notEqual(servers[1].credential,iceConfiguration(env,'bob',0)[1].credential);
  assert.ok(!JSON.stringify(servers).includes(env.ORBIT_TURN_SECRET));
  for(const url of ['turn:relay:65536','https://relay','turn:user@relay','turns:relay?transport=udp','turn:[:::]'])assert.throws(()=>iceConfiguration({...env,ORBIT_TURN_URL:url},'a'));
  assert.throws(()=>iceConfiguration({ORBIT_TURN_SECRET:'x'},'a'));
});

test('relay-only policy requires a TURN server',async()=>{
  const {icePolicy}=await import('../backend/ice.mjs');
  assert.equal(icePolicy({}),'all');
  assert.throws(()=>icePolicy({ORBIT_ICE_POLICY:'relay'}));
  assert.equal(icePolicy({ORBIT_ICE_POLICY:'relay',ORBIT_TURN_URL:'turn:relay.example'}),'relay');
});
