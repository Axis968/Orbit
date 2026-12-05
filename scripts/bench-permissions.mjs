import {DatabaseSync} from 'node:sqlite';
import {performance} from 'node:perf_hooks';
import assert from 'node:assert/strict';
import {channelPermissions} from '../backend/permissions.mjs';
// Independent fixture. Legacy evaluator copied from Orbit 3.0.0.
const db=new DatabaseSync(':memory:');
db.exec(`CREATE TABLE channels(id PRIMARY KEY,name,server_id,kind,topic,private DEFAULT 0);
CREATE TABLE server_members(server_id,user_id,role,PRIMARY KEY(server_id,user_id));
CREATE TABLE member_custom_roles(server_id,user_id,role_id,PRIMARY KEY(server_id,user_id,role_id));
CREATE TABLE channel_role_permissions(channel_id,role_id,permissions,PRIMARY KEY(channel_id,role_id));
CREATE TABLE server_roles(id PRIMARY KEY,server_id,permissions);
INSERT INTO channels VALUES('c','general','s','text','',0);INSERT INTO server_members VALUES('s','u','member')`);
function canAccessChannel(userId, channelId) {
  const channel=db.prepare('SELECT c.id,c.name,c.server_id,c.kind,c.topic,m.role FROM channels c JOIN server_members m ON m.server_id=c.server_id WHERE c.id=? AND m.user_id=?').get(channelId,userId);
  if(!channel)return null;
  if(channel.role==='owner'||channel.role==='admin')return channel;
  const roles=db.prepare('SELECT role_id FROM member_custom_roles WHERE server_id=? AND user_id=?').all(channel.server_id,userId).map(row=>row.role_id);
  let canView=true;
  for(const roleId of roles){
    const row=db.prepare('SELECT permissions FROM channel_role_permissions WHERE channel_id=? AND role_id=?').get(channelId,roleId);
    if(row){try{if(JSON.parse(row.permissions).view_channel===false)canView=false}catch{}}
  }
  return canView?channel:null;
}
function hasChannelPermission(userId,channelId,permission){
  const channel=canAccessChannel(userId,channelId);if(!channel)return false;
  if(channel.role==='owner'||channel.role==='admin')return true;
  const roles=db.prepare('SELECT role_id FROM member_custom_roles WHERE server_id=? AND user_id=?').all(channel.server_id,userId).map(row=>row.role_id);
  let allowed=permission==='send_messages';
  for(const roleId of roles){
    const channelOverride=db.prepare('SELECT permissions FROM channel_role_permissions WHERE channel_id=? AND role_id=?').get(channelId,roleId);
    const serverRole=db.prepare('SELECT permissions FROM server_roles WHERE id=? AND server_id=?').get(roleId,channel.server_id);
    for(const source of [serverRole?.permissions,channelOverride?.permissions])if(source){try{const value=JSON.parse(source)[permission];if(typeof value==='boolean')allowed=value}catch{}}
  }
  return allowed;
}


const candidate=channelPermissions(db);
function median(fn){
  for(let n=0;n<40;n++)fn();
  const batches=[];
  for(let n=0;n<7;n++){const start=performance.now();for(let j=0;j<100;j++)fn();batches.push(performance.now()-start)}
  return batches.sort((a,b)=>a-b)[3].toFixed(2);
}
for(let n=0;n<=32;n++){
  if(n){
    const id=String(n).padStart(2,'0');
    db.prepare('INSERT INTO member_custom_roles VALUES(?,?,?)').run('s','u',id);
    db.prepare('INSERT INTO server_roles VALUES(?,?,?)').run(id,'s',JSON.stringify({send_messages:n%3!==0}));
    if(n%2===0)db.prepare('INSERT INTO channel_role_permissions VALUES(?,?,?)').run('c',id,'{"send_messages":false}');
  }
  const old=()=>hasChannelPermission('u','c','send_messages'),updated=()=>candidate.hasChannelPermission('u','c','send_messages');
  assert.equal(updated(),old());
  if([0,8,32].includes(n))console.log(n+' roles, ms / 100 checks, baseline '+median(old)+', candidate '+median(updated));
}
db.close();
