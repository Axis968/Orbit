import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { request as httpRequest } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import WebSocket from 'ws';
import { DatabaseSync } from 'node:sqlite';

import { fileURLToPath } from 'node:url';
const root=fileURLToPath(new URL('..',import.meta.url));
const originFor=url=>new URL(url).origin;
function lanPost(url,host,origin,username){
  const target=new URL(url);
  return new Promise((resolve,reject)=>{
    const request=httpRequest({hostname:target.hostname,port:target.port,path:'/api/register',method:'POST',headers:{host,origin,'content-type':'application/json'}},response=>{
      response.resume();response.once('end',()=>resolve({status:response.statusCode,cookie:response.headers['set-cookie']?.[0]?.match(/orbit_session=([^;]+)/)?.[1]}));
    });
    request.once('error',reject);request.end(JSON.stringify({username,password:'OrbitPassword2026!'}));
  });
}
async function startServer(dataDir,{lan=false}={}){
  const child=spawn(process.execPath,['server.mjs'],{cwd:root,env:{...process.env,PORT:'0',HOST:'127.0.0.1',LAN_MODE:lan?'1':'0',APP_DATA_DIR:dataDir,NODE_ENV:'development'},stdio:['ignore','pipe','pipe']});
  let output='';
  const url=await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error(`Server did not start. ${output}`)),10000);
    child.stdout.on('data',chunk=>{output+=chunk.toString();const match=output.match(/Orbit is running at (http:\/\/127\.0\.0\.1:\d+)/);if(match){clearTimeout(timer);resolve(match[1])}});
    child.stderr.on('data',chunk=>{output+=chunk.toString()});
    child.once('exit',code=>{clearTimeout(timer);reject(new Error(`Server exited ${code}. ${output}`))});
  });
  return {child,url};
}

test('LAN mode accepts same-origin private-network clients and rejects cross-origin writes',async t=>{
  const dataDir=await mkdtemp(join(tmpdir(),'orbit-lan-test-'));
  const running=await startServer(dataDir,{lan:true});
  t.after(async()=>{await stopServer(running.child);await rm(dataDir,{recursive:true,force:true})});
  const port=new URL(running.url).port;
  const lanOrigin=`http://192.168.1.50:${port}`;
  const joined=await lanPost(running.url,`192.168.1.50:${port}`,lanOrigin,'LanMember');
  assert.equal(joined.status,201,'A client using the host PC private IPv4 address should be able to sign up.');
  assert.ok(joined.cookie);
  const ws=new WebSocket(running.url.replace('http:','ws:')+'/socket',{origin:lanOrigin,headers:{host:`192.168.1.50:${port}`,cookie:`orbit_session=${joined.cookie}`}});
  t.after(()=>ws.close());
  await once(ws,'open');
  assert.equal(JSON.parse((await once(ws,'message'))[0]).type,'ready','LAN clients should receive realtime WebSocket events.');
  const rejected=await lanPost(running.url,`192.168.1.50:${port}`,`http://192.168.1.51:${port}`,'BadOrigin');
  assert.equal(rejected.status,403,'Writes from an origin different from the requested host must be rejected.');
  const publicHost=await lanPost(running.url,`8.8.8.8:${port}`,`http://8.8.8.8:${port}`,'PublicHost');
  assert.equal(publicHost.status,403,'LAN mode must not accept public IP host headers.');
});

test('versioned migration preserves messages from the legacy SQLite schema',async t=>{
  const dataDir=await mkdtemp(join(tmpdir(),'orbit-migration-test-'));
  const legacy=new DatabaseSync(join(dataDir,'orbit.sqlite'));
  legacy.exec(`CREATE TABLE users(id TEXT PRIMARY KEY,username TEXT NOT NULL UNIQUE COLLATE NOCASE,password_hash BLOB NOT NULL,password_salt BLOB NOT NULL,created_at INTEGER NOT NULL);
    CREATE TABLE messages(id TEXT PRIMARY KEY,channel TEXT NOT NULL,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,body TEXT NOT NULL,created_at INTEGER NOT NULL);
    INSERT INTO users VALUES('legacy-user','LegacyUser',X'00',X'00',1);
    INSERT INTO messages VALUES('legacy-message','general','legacy-user','Message conservé',2);`);
  legacy.close();
  const running=await startServer(dataDir);
  t.after(async()=>{await stopServer(running.child);await rm(dataDir,{recursive:true,force:true})});
  const migrated=new DatabaseSync(join(dataDir,'orbit.sqlite'));
  const columns=new Set(migrated.prepare('PRAGMA table_info(messages)').all().map(row=>row.name));
  assert.ok(columns.has('channel_id'));assert.ok(columns.has('conversation_id'));
  assert.equal(migrated.prepare('SELECT body,channel_id FROM messages WHERE id=?').get('legacy-message').body,'Message conservé');
  assert.deepEqual(migrated.prepare('SELECT version FROM schema_migrations ORDER BY version').all().map(row=>row.version),[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16]);
  migrated.close();
});

test('custom roles and per-channel permissions are enforced by the API',async t=>{
  const dataDir=await mkdtemp(join(tmpdir(),'orbit-roles-test-'));
  const running=await startServer(dataDir);
  t.after(async()=>{await stopServer(running.child);await rm(dataDir,{recursive:true,force:true})});
  const owner=await api(running.url,'/api/register',{method:'POST',body:{username:'RoleOwner',password:'OrbitPassword2026!'}});
  const member=await api(running.url,'/api/register',{method:'POST',body:{username:'RoleMember',password:'OrbitPassword2026!'}});
  const server=(await api(running.url,'/api/servers',{cookie:owner.cookie})).data.servers[0];
  const channel=server.channels[0];
  const roleResponse=await api(running.url,`/api/servers/${server.id}/roles`,{method:'POST',cookie:owner.cookie,body:{name:'Lecteur',permissions:{view_channel:true,send_messages:true}}});
  assert.equal(roleResponse.response.status,201,roleResponse.data.error);const role=roleResponse.data.role;
  const assigned=await api(running.url,`/api/servers/${server.id}/roles/${role.id}/members`,{method:'POST',cookie:owner.cookie,body:{username:'RoleMember'}});assert.equal(assigned.response.status,200,assigned.data.error);
  const secret=(await api(running.url,'/api/servers/'+server.id+'/channels',{method:'POST',cookie:owner.cookie,body:{name:'prive',private:true,category:'Équipe'}})).data.channel;
  assert.equal(secret.category,'Équipe');
  const listFor=async()=> (await api(running.url,'/api/servers',{cookie:member.cookie})).data.servers[0].channels;
  assert.ok(!(await listFor()).some(row=>row.id===secret.id));
  assert.equal((await api(running.url,'/api/messages?channelId='+secret.id,{cookie:member.cookie})).response.status,403);
  assert.equal((await api(running.url,'/api/channels/'+secret.id+'/permissions',{method:'PUT',cookie:owner.cookie,body:{roleId:role.id,permissions:{view_channel:true}}})).response.status,200);
  assert.equal((await listFor()).find(row=>row.id===secret.id).category,'Équipe');
  const acl=await api(running.url,`/api/channels/${channel.id}/permissions`,{method:'PUT',cookie:owner.cookie,body:{roleId:role.id,permissions:{view_channel:false,send_messages:false}}});assert.equal(acl.response.status,200,acl.data.error);
  const hidden=await api(running.url,`/api/messages?channelId=${channel.id}`,{cookie:member.cookie});assert.equal(hidden.response.status,403);
  const hiddenList=await api(running.url,'/api/servers',{cookie:member.cookie});assert.equal(hiddenList.data.servers[0].channels.some(item=>item.id===channel.id),false);
  const restoreView=await api(running.url,`/api/channels/${channel.id}/permissions`,{method:'PUT',cookie:owner.cookie,body:{roleId:role.id,permissions:{view_channel:true,send_messages:false}}});assert.equal(restoreView.response.status,200);
  const deniedSend=await api(running.url,'/api/messages',{method:'POST',cookie:member.cookie,body:{channelId:channel.id,body:'Accès bloqué'}});assert.equal(deniedSend.response.status,403);
  const sanction=(cookie,kind,username='RoleMember')=>api(running.url,'/api/admin?server='+server.id,{method:'POST',cookie,body:{action:'moderate',kind,username,reason:'Test',minutes:1}});
  assert.equal((await sanction(member.cookie,'ban','RoleOwner')).response.status,403);
  assert.equal((await sanction(owner.cookie,'timeout','RoleOwner')).response.status,403);
  assert.equal((await sanction(owner.cookie,'timeout')).response.status,200);
  assert.equal((await api(running.url,'/api/messages',{method:'POST',cookie:member.cookie,body:{channelId:secret.id,body:'test'}})).response.status,403);
  assert.equal((await sanction(owner.cookie,'lift')).response.status,200);
  assert.equal((await api(running.url,'/api/messages',{method:'POST',cookie:member.cookie,body:{channelId:secret.id,body:'test'}})).response.status,201);
  const invite=(await api(running.url,'/api/servers/'+server.id+'/invites',{method:'POST',cookie:owner.cookie,body:{}})).data.invite;
  const joinAgain=()=>api(running.url,'/api/invites/'+invite.code+'/join',{method:'POST',cookie:member.cookie,body:{}});
  for(const kind of ['kick','ban']){
    assert.equal((await sanction(owner.cookie,kind)).response.status,200);
    assert.equal((await api(running.url,'/api/messages?channelId='+channel.id,{cookie:member.cookie})).response.status,403);
    if(kind==='ban'){assert.equal((await joinAgain()).response.status,403);assert.equal((await sanction(owner.cookie,'lift')).response.status,200)}
    assert.equal((await joinAgain()).response.status,200);
  }
  const post=await api(running.url,'/api/messages',{method:'POST',cookie:owner.cookie,body:{channelId:channel.id,body:'Non lu'}});
  const unread=async()=> (await api(running.url,'/api/unread',{cookie:member.cookie})).data.unread;
  assert.equal((await unread())['channel:'+channel.id],1);
  assert.equal((await api(running.url,'/api/unread',{method:'PUT',cookie:member.cookie,body:{channelId:secret.id,last:post.data.message.id}})).response.status,403);
  assert.equal((await api(running.url,'/api/unread',{method:'PUT',cookie:member.cookie,body:{channelId:channel.id,last:post.data.message.id}})).response.status,200);
  assert.equal((await unread())['channel:'+channel.id],undefined);
  const ownerOnly=await api(running.url,`/api/channels/${channel.id}/permissions`,{method:'PUT',cookie:member.cookie,body:{roleId:role.id,permissions:{send_messages:true}}});assert.equal(ownerOnly.response.status,403);
});

test('message reminders are delivered once and persist as notifications',async t=>{
  const dataDir=await mkdtemp(join(tmpdir(),'orbit-reminder-test-'));
  const running=await startServer(dataDir);
  t.after(async()=>{await stopServer(running.child);await rm(dataDir,{recursive:true,force:true})});
  const owner=await api(running.url,'/api/register',{method:'POST',body:{username:'ReminderOwner',password:'OrbitPassword2026!'}});
  const server=(await api(running.url,'/api/servers',{cookie:owner.cookie})).data.servers[0],channel=server.channels[0];
  const posted=await api(running.url,'/api/messages',{method:'POST',cookie:owner.cookie,body:{channelId:channel.id,body:'Rendez-vous à 18 h'}});assert.equal(posted.response.status,201);
  const reminder=await api(running.url,'/api/reminders',{method:'POST',cookie:owner.cookie,body:{messageId:posted.data.message.id,remindAt:Date.now()+15_000}});assert.equal(reminder.response.status,201,reminder.data.error);
  const invalid=await api(running.url,'/api/reminders',{method:'POST',cookie:owner.cookie,body:{messageId:posted.data.message.id,remindAt:Date.now()+1000}});assert.equal(invalid.response.status,400);
  const guest=await api(running.url,'/api/register',{method:'POST',body:{username:'ReminderGuest',password:'OrbitPassword2026!'}});
  const role=(await api(running.url,'/api/servers/'+server.id+'/roles',{method:'POST',cookie:owner.cookie,body:{name:'Archives',permissions:{view_channel:true}}})).data.role;
  const assigned=await api(running.url,'/api/servers/'+server.id+'/roles/'+role.id+'/members',{method:'POST',cookie:owner.cookie,body:{username:'ReminderGuest'}});
  assert.equal(assigned.response.status,200);
  const pending=await api(running.url,'/api/reminders',{method:'POST',cookie:guest.cookie,body:{messageId:posted.data.message.id,remindAt:Date.now()+15_000}});
  assert.equal(pending.response.status,201);
  const revoke=await api(running.url,'/api/channels/'+channel.id+'/permissions',{method:'PUT',cookie:owner.cookie,body:{roleId:role.id,permissions:{view_channel:false}}});
  assert.equal(revoke.response.status,200);
  let notifications=[];const until=Date.now()+24_000;
  while(Date.now()<until){notifications=(await api(running.url,'/api/notifications',{cookie:owner.cookie})).data.notifications;if(notifications.some(item=>item.kind==='reminder'))break;await new Promise(resolve=>setTimeout(resolve,300))}
  const inspect=new DatabaseSync(join(dataDir,'orbit.sqlite'),{readOnly:true});
  try{
    const processed=inspect.prepare('SELECT delivered_at FROM reminders WHERE id=?');
    const deadline=Date.now()+7000;
    while(!processed.get(pending.data.reminder.id)?.delivered_at&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,200));
    assert.ok(processed.get(pending.data.reminder.id)?.delivered_at);
  }finally{inspect.close()}
  assert.equal((await api(running.url,'/api/notifications',{cookie:guest.cookie})).data.notifications.length,0);
  const delivered=notifications.filter(item=>item.kind==='reminder');assert.equal(delivered.length,1);assert.match(delivered[0].body,/Rendez-vous à 18 h/);
  await api(running.url,'/api/notifications/read',{method:'POST',cookie:owner.cookie,body:{}});
  const read=(await api(running.url,'/api/notifications',{cookie:owner.cookie})).data.notifications.find(item=>item.id===delivered[0].id);assert.ok(read.readAt);
});
async function stopServer(child){if(child.exitCode!==null)return;child.kill();await Promise.race([once(child,'exit'),new Promise(resolve=>setTimeout(resolve,3000))])}
async function api(url,path,{method='GET',cookie,body}={}){
  const response=await fetch(url+path,{method,headers:{...(cookie?{cookie:`orbit_session=${cookie}`} :{}),...(body?{origin:originFor(url),'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
  return {response,data:await response.json(),cookie:response.headers.get('set-cookie')?.match(/orbit_session=([^;]+)/)?.[1]};
}
function wsConnect(url,cookie){return new Promise((resolve,reject)=>{const ws=new WebSocket(url.replace('http:','ws:')+'/socket',{origin:originFor(url),headers:{cookie:`orbit_session=${cookie}`}});const timeout=setTimeout(()=>reject(new Error('WebSocket handshake timed out')),5000);ws.once('open',()=>{clearTimeout(timeout);resolve(ws)});ws.once('error',error=>{clearTimeout(timeout);reject(error)})})}

test('community membership, channel permissions, realtime messages, and persistence',async t=>{
  const dataDir=await mkdtemp(join(tmpdir(),'orbit-test-'));let running;
  t.after(async()=>{if(running)await stopServer(running.child);await rm(dataDir,{recursive:true,force:true})});
  running=await startServer(dataDir);
  const a=await api(running.url,'/api/register',{method:'POST',body:{username:'OwnerTest',password:'OrbitPassword2026!'}});
  assert.equal(a.response.status,201);const ownerCookie=a.cookie;assert.ok(ownerCookie);
  const identity=await api(running.url,'/api/me',{cookie:ownerCookie});assert.ok(identity.data.user,'New session cookie was not accepted.');
  const initial=await api(running.url,'/api/servers',{cookie:ownerCookie});assert.equal(initial.response.status,200,initial.data.error);assert.equal(initial.data.servers.length,1);
  assert.equal(initial.data.servers[0].role,'owner');const server=initial.data.servers[0];
  const b=await api(running.url,'/api/register',{method:'POST',body:{username:'MemberTest',password:'OrbitPassword2026!'}});assert.equal(b.response.status,201);
  const denied=await api(running.url,`/api/servers/${server.id}/channels`,{method:'POST',cookie:b.cookie,body:{name:'restricted'}});assert.equal(denied.response.status,403);
  const outsiderServer=await api(running.url,'/api/servers',{method:'POST',cookie:ownerCookie,body:{name:'Espace privé'}});assert.equal(outsiderServer.response.status,201);
  const outsiderChannel=outsiderServer.data.server.channels[0];const noAccess=await api(running.url,`/api/messages?channelId=${outsiderChannel.id}`,{cookie:b.cookie});assert.equal(noAccess.response.status,403);
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0o8AAAAASUVORK5CYII=','base64');
  const upload=(data,cookie)=>fetch(running.url+'/api/attachments?name=test.png&channelId='+outsiderChannel.id,{method:'POST',headers:{origin:running.url,cookie:'orbit_session='+cookie},body:data});
  assert.equal((await upload(png,b.cookie)).status,403);
  assert.equal((await upload(Buffer.from('plain text'),ownerCookie)).status,415);
  const uploaded=await upload(png,ownerCookie);assert.equal(uploaded.status,201);
  const mediaId=(await uploaded.json()).message.id;
  const download=running.url+'/api/attachments?id='+mediaId;
  const thread='/api/discussion?id='+mediaId;
  const change=data=>api(running.url,thread,{method:'POST',cookie:ownerCookie,body:data});
  assert.equal((await api(running.url,thread,{cookie:b.cookie})).response.status,404);
  await change({action:'reply',text:'Sur cette image'});await change({action:'react',emoji:'👍',enabled:true});await change({action:'react',emoji:'👍',enabled:true});await change({action:'pin',enabled:true});
  const detail=(await api(running.url,thread,{cookie:ownerCookie})).data;
  assert.equal(detail.replies[0].body,'Sur cette image');assert.equal(detail.reactions[0].total,1);assert.equal(detail.pinned,true);
  assert.equal((await api(running.url,'/api/discussion?channelId='+outsiderChannel.id+'&q=test&author=OwnerTest&pins=1',{cookie:ownerCookie})).data.rows[0].id,mediaId);
  assert.equal((await fetch(download,{headers:{cookie:'orbit_session='+b.cookie}})).status,404);
  assert.deepEqual(Buffer.from(await (await fetch(download,{headers:{cookie:'orbit_session='+ownerCookie}})).arrayBuffer()),png);
  const searchMedia=kind=>api(running.url,'/api/discussion?channelId='+outsiderChannel.id+'&media='+kind,{cookie:ownerCookie});
  assert.ok((await searchMedia('image')).data.rows.some(row=>row.id===mediaId));
  assert.equal((await searchMedia('audio')).data.rows.length,0);
  assert.equal((await searchMedia('unknown')).response.status,400);
  const draft='/api/draft?channelId='+outsiderChannel.id;
  assert.equal((await api(running.url,draft,{method:'PUT',cookie:ownerCookie,body:{body:'privé'}})).response.status,200);
  assert.equal((await api(running.url,draft,{cookie:b.cookie})).response.status,403);
  assert.equal((await api(running.url,draft,{cookie:ownerCookie})).data.body,'privé');
  const profile={bio:'Astronomie',status:'En ligne',hours:1,banner:'ocean'};
  assert.equal((await api(running.url,'/api/profile',{method:'PUT',cookie:ownerCookie,body:profile})).response.status,200);
  const visible=(await api(running.url,'/api/profile?username=OwnerTest',{cookie:b.cookie})).data;
  assert.deepEqual(visible.badges,['Créateur de communauté']);
  const memberProfile=(await api(running.url,'/api/profile?username=MemberTest',{cookie:ownerCookie})).data;
  assert.deepEqual(memberProfile.badges,[]);
  await api(running.url,'/api/profile',{method:'PUT',cookie:ownerCookie,body:{...profile,bio:'Météores',hours:null}});
  assert.equal((await api(running.url,'/api/profile',{cookie:ownerCookie})).data.expires,visible.expires);
  const clockFixture=new DatabaseSync(join(dataDir,'orbit.sqlite'));
  try{clockFixture.prepare('UPDATE profiles SET expires=? WHERE user_id=(SELECT id FROM users WHERE username=?)').run(Date.now()-1,'OwnerTest')}finally{clockFixture.close()}
  const expired=(await api(running.url,'/api/profile?username=OwnerTest',{cookie:b.cookie})).data;
  assert.equal(expired.status,'');assert.equal(expired.expires,0);assert.equal(expired.bio,'Météores');
  assert.equal(visible.bio,'Astronomie');assert.equal(visible.own,false);assert.ok(visible.expires>Date.now());
  assert.equal((await api(running.url,'/api/profile',{method:'PUT',cookie:b.cookie,body:{...profile,banner:'inconnue'}})).response.status,400);
  const contact=(cookie,data)=>api(running.url,'/api/contacts',{cookie,method:'POST',body:data});
  assert.equal((await contact(b.cookie,{action:'privacy',friendsOnly:true})).response.status,200);
  assert.equal((await api(running.url,'/api/conversations',{cookie:ownerCookie,method:'POST',body:{usernames:['MemberTest']}})).response.status,403);
  assert.equal((await contact(ownerCookie,{action:'request',username:'MemberTest'})).response.status,200);
  assert.equal((await contact(ownerCookie,{action:'accept',username:'MemberTest'})).response.status,409);
  assert.equal((await contact(b.cookie,{action:'accept',username:'OwnerTest'})).response.status,200);
  assert.equal((await api(running.url,'/api/contacts',{cookie:b.cookie})).data.contacts[0].accepted,1);
  const invalidInvite=await api(running.url,`/api/servers/${outsiderServer.data.server.id}/invites`,{method:'POST',cookie:ownerCookie,body:{hours:0}});assert.equal(invalidInvite.response.status,400);
  const invite=await api(running.url,`/api/servers/${outsiderServer.data.server.id}/invites`,{method:'POST',cookie:ownerCookie,body:{hours:2,maxUses:1}});assert.equal(invite.response.status,201);assert.equal(invite.data.invite.maxUses,1);assert.ok(Math.abs(invite.data.invite.expiresAt-Date.now()-7200000)<10000);
  const joined=await api(running.url,`/api/invites/${invite.data.invite.code}/join`,{method:'POST',cookie:b.cookie,body:{}});assert.equal(joined.response.status,200);
  const inviteAccess=await api(running.url,`/api/messages?channelId=${outsiderChannel.id}`,{cookie:b.cookie});assert.equal(inviteAccess.response.status,200);
  const created=await api(running.url,`/api/servers/${server.id}/channels`,{method:'POST',cookie:ownerCookie,body:{name:'real-time'}});assert.equal(created.response.status,201);const channel=created.data.channel;
  const socket=await wsConnect(running.url,ownerCookie);t.after(()=>socket.close());
  const ready=await once(socket,'message');assert.equal(JSON.parse(ready[0]).type,'ready');
  socket.send(JSON.stringify({type:'subscribe',channelId:channel.id}));
  let subscribed=false;while(!subscribed){const [raw]=await once(socket,'message');subscribed=JSON.parse(raw).type==='subscribed'}
  const pushed=once(socket,'message');const posted=await api(running.url,'/api/messages',{method:'POST',cookie:b.cookie,body:{channelId:channel.id,body:'Message temps réel'}});
  assert.equal(posted.response.status,201);const event=JSON.parse((await pushed)[0]);assert.equal(event.type,'message');assert.equal(event.message.body,'Message temps réel');
  const forbidden=await api(running.url,`/api/messages?channelId=${channel.id}`,{cookie:b.cookie});assert.equal(forbidden.response.status,200);
  const c=await api(running.url,'/api/register',{method:'POST',body:{username:'OtherTest',password:'OrbitPassword2026!'}});assert.equal(c.response.status,201);
  const direct=await api(running.url,'/api/conversations',{method:'POST',cookie:ownerCookie,body:{usernames:['MemberTest']}});assert.equal(direct.response.status,201);const dmId=direct.data.conversation.id;
  await api(running.url,'/api/conversations/'+dmId+'/messages',{method:'POST',cookie:ownerCookie,body:{body:'@MemberTest @MemberTest @OtherTest'}});
  const mentions=async cookie=>(await api(running.url,'/api/notifications',{cookie})).data.notifications.filter(item=>item.kind==='mention');
  assert.equal((await mentions(b.cookie)).length,1);assert.equal((await mentions(c.cookie)).length,0);
  const admin='/api/admin?server='+server.id;
  assert.equal((await api(running.url,admin,{cookie:b.cookie})).response.status,403);
  assert.equal((await api(running.url,admin,{cookie:b.cookie,method:'POST',body:{action:'report',username:'OtherTest',reason:'Modération demandée'}})).response.status,201);
  const review=(await api(running.url,admin,{cookie:ownerCookie})).data;
  assert.ok(review.audit.some(event=>event.action==='Signalement reçu'));assert.equal(review.reports[0].username,'OtherTest');
  assert.equal((await api(running.url,admin,{method:'POST',cookie:ownerCookie,body:{action:'resolve',id:review.reports[0].id}})).response.status,200);
  assert.equal((await api(running.url,admin,{cookie:ownerCookie})).data.reports.length,0);
  const noDmAccess=await api(running.url,`/api/conversations/${dmId}/messages`,{cookie:c.cookie});assert.equal(noDmAccess.response.status,403);
  socket.send(JSON.stringify({type:'subscribe',conversationId:dmId}));let dmSubscribed=false;while(!dmSubscribed){const [raw]=await once(socket,'message');dmSubscribed=JSON.parse(raw).type==='subscribed'}
  const dmPush=once(socket,'message');const dmPost=await api(running.url,`/api/conversations/${dmId}/messages`,{method:'POST',cookie:b.cookie,body:{body:'En privé'}});assert.equal(dmPost.response.status,201);const dmEvent=JSON.parse((await dmPush)[0]);assert.equal(dmEvent.message.conversationId,dmId);assert.equal(dmEvent.message.body,'En privé');
  const group=await api(running.url,'/api/conversations',{method:'POST',cookie:ownerCookie,body:{usernames:['MemberTest','OtherTest'],name:'Groupe de test'}});assert.equal(group.response.status,201);assert.equal(group.data.conversation.kind,'group');
  const groupPath='/api/conversations/'+group.data.conversation.id+'/messages';
  const sent=await api(running.url,groupPath,{method:'POST',cookie:c.cookie,body:{body:'Message du groupe'}});
  assert.equal(sent.response.status,201);
  for(const cookie of [ownerCookie,b.cookie,c.cookie]){
    const history=await api(running.url,groupPath,{cookie});
    assert.ok(history.data.messages.some(item=>item.id===sent.data.message.id));
  }
  const guest=await api(running.url,'/api/register',{method:'POST',body:{username:'GroupGuest',password:'OrbitPassword2026!'}});
  assert.equal(guest.response.status,201);
  assert.equal((await api(running.url,groupPath,{cookie:guest.cookie})).response.status,403);
  assert.equal((await api(running.url,groupPath,{method:'POST',cookie:guest.cookie,body:{body:'Accès refusé'}})).response.status,403);
  assert.equal((await contact(b.cookie,{action:'block',username:'OwnerTest'})).response.status,200);
  assert.equal((await api(running.url,'/api/conversations/'+dmId+'/messages',{cookie:ownerCookie})).response.status,403);
  assert.equal((await contact(ownerCookie,{action:'request',username:'MemberTest'})).response.status,403);
  assert.equal((await contact(b.cookie,{action:'unblock',username:'OwnerTest'})).response.status,200);
  assert.equal((await api(running.url,'/api/conversations/'+dmId+'/messages',{cookie:ownerCookie})).response.status,200);
  const closed=once(socket,'close',{signal:AbortSignal.timeout(5000)});
  assert.equal((await api(running.url,'/api/logout',{method:'POST',cookie:ownerCookie,body:{}})).response.status,200);
  assert.equal((await closed)[0],4001);
  await stopServer(running.child);running=null;
  const restarted=await startServer(dataDir);running=restarted;
  const login=await api(restarted.url,'/api/login',{method:'POST',body:{username:'OwnerTest',password:'OrbitPassword2026!'}});assert.equal(login.response.status,200);
  const persisted=await api(restarted.url,`/api/messages?channelId=${channel.id}`,{cookie:login.cookie});assert.equal(persisted.response.status,200);assert.equal(persisted.data.messages.at(-1).body,'Message temps réel');
});

test('private notebook revisions, community tasks and resource isolation',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'orbit-workspace-'));
  const running=await startServer(dir);
  t.after(async()=>{await stopServer(running.child);await rm(dir,{recursive:true,force:true})});
  const call=(path,cookie,method='GET',body)=>api(running.url,path,{cookie,method,body});
  const account=async username=>(await call('/api/register',undefined,'POST',{username,password:'OrbitPassword2026!'})).cookie;
  const owner=await account('NotebookOwner'),peer=await account('NotebookPeer');
  assert.equal((await call('/api/notebook',owner,'PUT',{body:'privé',revision:0})).data.revision,1);
  assert.equal((await call('/api/notebook',owner,'PUT',{body:'ancien',revision:0})).response.status,409);
  assert.equal((await call('/api/notebook',peer)).data.body,'');
  const space=await call('/api/servers',owner,'POST',{name:'Travail'});
  const tasks='/api/servers/'+space.data.server.id+'/tasks';
  assert.equal((await call(tasks,peer)).response.status,403);
  const created=await call(tasks,owner,'POST',{title:'Vérifier'});
  assert.equal(created.response.status,201);
  assert.equal((await call(tasks+'/'+created.data.id,owner,'PUT',{done:true})).response.status,200);
  assert.equal((await call(tasks,owner)).data.tasks[0].done,1);
});

test('session inventory is private and revocation closes the target socket',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'orbit-sessions-'));
  const running=await startServer(dir);
  t.after(async()=>{await stopServer(running.child);await rm(dir,{recursive:true,force:true})});
  const auth=async(path,name)=>(await api(running.url,path,{method:'POST',body:{username:name,password:'OrbitPassword2026!'}})).cookie;
  const first=await auth('/api/register','SessionOwner'), second=await auth('/api/login','SessionOwner'), outsider=await auth('/api/register','SessionGuest');
  const list=cookie=>api(running.url,'/api/sessions',{cookie});
  const sessions=(await list(first)).data.sessions;
  assert.equal(sessions.length,2);
  const target=sessions.find(session=>!session.current);
  const revoke=cookie=>api(running.url,'/api/sessions',{cookie,method:'DELETE',body:{id:target.id}});
  assert.equal((await revoke(outsider)).response.status,404);
  const socket=await wsConnect(running.url,second);t.after(()=>socket.close());
  const closed=once(socket,'close');
  assert.equal((await revoke(first)).response.status,200);
  assert.equal((await closed)[0],4001);
  assert.equal((await list(second)).response.status,401);
  assert.equal((await list(first)).data.sessions.length,1);
});

test('message changes enforce authorship and reject stale edits',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'orbit-edits-')), running=await startServer(dir);
  t.after(async()=>{await stopServer(running.child);await rm(dir,{recursive:true,force:true})});
  const account=async username=>(await api(running.url,'/api/register',{method:'POST',body:{username,password:'OrbitPassword2026!'}})).cookie;
  const author=await account('EditAuthor'),reader=await account('EditReader');
  const channelId=(await api(running.url,'/api/servers',{cookie:author})).data.servers[0].channels[0].id;
  const msg=(await api(running.url,'/api/messages',{method:'POST',cookie:author,body:{channelId,body:'premier'}})).data.message;
  const update=(cookie,previous,method='PATCH')=>api(running.url,'/api/messages/'+msg.id,{cookie,method,body:{previous,body:'second'}});
  assert.equal((await update(reader,'premier')).response.status,404);
  assert.equal((await update(author,'premier')).response.status,200);
  assert.equal((await update(author,'premier')).response.status,409);
  const history=async()=>(await api(running.url,'/api/messages?channelId='+channelId,{cookie:reader})).data.messages;
  assert.equal((await history()).find(row=>row.id===msg.id).body,'second');
  assert.equal((await update(author,'second','DELETE')).response.status,200);
  assert.equal((await history()).some(row=>row.id===msg.id),false);
});

test('second factor enrollment, password reauthentication and recovery over HTTP',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'orbit-factor-')),running=await startServer(dir);
  t.after(async()=>{await stopServer(running.child);await rm(dir,{recursive:true,force:true})});
  const username='FactorUser',password='OrbitPassword2026!';
  const {cookie}=await api(running.url,'/api/register',{method:'POST',body:{username,password}});
  const factor=data=>api(running.url,'/api/factor',{cookie,method:'POST',body:{password,...data}});
  assert.equal((await factor({action:'start',password:'incorrect'})).response.status,403);
  const started=await factor({action:'start'});assert.equal(started.response.status,200);
  const bits=[...started.data.secret].map(c=>'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5,'0')).join('');
  const seed=Buffer.from(bits.match(/.{8}/g).map(b=>parseInt(b,2)));
  const {otp}=await import('../backend/factors.mjs');
  const confirmed=await factor({action:'confirm',code:otp(seed,Math.floor(Date.now()/30000))});
  assert.equal(confirmed.response.status,200);assert.equal(confirmed.data.codes.length,8);
  const login=code=>api(running.url,'/api/login',{method:'POST',body:{username,password,code}});
  assert.equal((await login('')).response.status,401);
  assert.equal((await login(confirmed.data.codes[0])).response.status,200);
  assert.equal((await login(confirmed.data.codes[0])).response.status,401);
});
