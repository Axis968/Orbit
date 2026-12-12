// Isolated integration run. Requires the release binaries and a PostgreSQL bin directory.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { copyDatabase } from './database-copy.mjs';

const exec = promisify(execFile);
const suffix = process.platform === 'win32' ? '.exe' : '';
const pg = name => join(resolve(process.env.PG_BIN), name + suffix);
const rust = name => resolve('target/release', name + suffix);
const tmp = await mkdtemp(join(tmpdir(), 'orbit4-check-'));
const children = new Set();
const password = randomBytes(24).toString('hex');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
function start(command, args, env, ready) {
  const child = spawn(command,args,{windowsHide:true,env:{...process.env,...env},stdio:['ignore','pipe','pipe']});
  children.add(child);
  return new Promise((resolve,reject) => {
    let output='';
    const timer=setTimeout(()=>reject(new Error('Startup timeout: '+output.slice(-1200))),20000);
    function consume(chunk) {
      output=(output+chunk).slice(-8000);
      const match=ready.exec(output);
      if (match) {clearTimeout(timer); resolve({child,match});}
    }
    child.stdout.on('data',consume); child.stderr.on('data',consume);
    child.once('error', e=>{clearTimeout(timer);reject(e);});
    child.once('exit',code=>{children.delete(child);clearTimeout(timer);reject(new Error('Process exited '+code+': '+output.slice(-1200)));});
  });
}
async function stop(child) {
  if (!children.has(child)) return;
  const exited=once(child,'exit');
  child.kill();
  await exited;
}
try {
  const pwfile=join(tmp,'password');
  await writeFile(pwfile,password,{mode:0o600});
  const data=join(tmp,'pg');
  await exec(pg('initdb'),['-D',data,'-U','orbit_test','--auth=scram-sha-256','--pwfile',pwfile,'--encoding=UTF8','--locale=C'],{windowsHide:true});
  await rm(pwfile);
  const probe=createServer();probe.listen(0,'127.0.0.1');await once(probe,'listening');
  const port=probe.address().port;await new Promise(r=>probe.close(r));
  const env={DATABASE_URL:'postgres://orbit_test:'+password+'@127.0.0.1:'+port+'/postgres',ORBIT_BIND:'127.0.0.1:0'};
  const starter=spawn(pg('pg_ctl'),['-D',data,'-l',join(tmp,'pg.log'),'-o','-h 127.0.0.1 -p '+port,'-w','start'],{windowsHide:true,stdio:'ignore'});
  assert.equal((await once(starter,'exit'))[0],0,'temporary PostgreSQL failed to start');
  try {
    const source=join(tmp,'legacy');await mkdir(source);
    const old=await start(process.execPath,['server.mjs'],{APP_DATA_DIR:source,HOST:'127.0.0.1',PORT:'0'},/Orbit is running at/);
    await stop(old.child);
    const db=new DatabaseSync(join(source,'orbit.sqlite'));
    db.exec("INSERT INTO users VALUES('u','sample',x'0001ff',x'00',1); INSERT INTO messages(id,channel,user_id,body,created_at) VALUES('m','general','u','texte été',42); INSERT INTO attachments VALUES('m','application/octet-stream',x'0000ff')");
    db.close();
    const snapshot=join(tmp,'snapshot.sqlite');await copyDatabase(join(source,'orbit.sqlite'),snapshot);
    const migrate=()=>exec(rust('orbit-migration'),[snapshot],{env:{...process.env,...env},windowsHide:true});
    console.log((await migrate()).stdout.trim());
    await assert.rejects(migrate(),e=>e.stderr.includes('already exists'));
    const launch=()=>start(rust('orbit-server'),[],env,/Orbit listening on (127\.0\.0\.1:\d+)/);
    let server=await launch(), base='http://'+server.match[1];
    async function api(path,token,body,expected=200,method) {
      const res=await fetch(base+'/api/'+path,{method:method??(body?'POST':'GET'),headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined});
      const text=await res.text();assert.equal(res.status,expected,path+' '+text);
      if(text) return JSON.parse(text);
    }
    const a=await api('register',null,{username:'alice',password});
    const b=await api('register',null,{username:'bruno',password});
    await api('register',null,{username:'ALICE',password},409);
    await api('login',null,{username:'alice',password:password+'extra'},401);
    const another=await api('login',null,{username:'alice',password});
    const room=await api('rooms',a.token,{name:'Studio'});
    const prefix='rooms/'+room.id+'/';
    await api(prefix+'messages',b.token,undefined,404);
    await api(prefix+'messages',b.token,{nonce:'denied',body:'denied'},404);
    const invite=await api(prefix+'invite',a.token,{});
    await api('join',b.token,invite);await api('join',b.token,invite,404);
    await api(prefix+'invite',b.token,{},404);
    const ws=new WebSocket(base.replace('http','ws')+'/api/'+prefix+'live');
    const sync=()=>new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{ws.removeEventListener('message',onMessage);reject(new Error('sync timeout'));},4000);
      function onMessage(event){clearTimeout(timer);resolve(event.data);}
      ws.addEventListener('message',onMessage,{once:true});
    });
    try {
      await once(ws,'open');let update=sync();ws.send(b.token);assert.equal(await update,'sync');
      update=sync();const draft={nonce:'first',body:'Bonjour'};
      const [first,retry]=await Promise.all([api(prefix+'messages',a.token,draft),api(prefix+'messages',a.token,draft)]);
      assert.equal(first.seq,1);assert.deepEqual(first,retry);assert.equal(await update,'sync');
      await api(prefix+'messages',a.token,{...draft,body:'different'},409);
      const history=await api(prefix+'messages?after=0',b.token);assert.deepEqual(history.map(x=>x.body),['Bonjour']);
    } finally {ws.close();}
    await api('session',another.token,undefined,204,'DELETE');await api('session',another.token,undefined,401);
    await stop(server.child);server=await launch();base='http://'+server.match[1];
    assert.equal((await api(prefix+'messages',b.token))[0].username,'alice');
    assert.equal((await api('rooms',a.token))[0].owner,true);
    if(process.env.ORBIT_BROWSER_TEST==='1'){
      const { verifyBrowser }=await import('../apps/web/check-browser.mjs');
      await verifyBrowser(base);
    }
    console.log('PASS registration, login, revocation, invitations, access isolation, WebSocket signal, concurrent deduplication, cursor replay and restart.');
    await stop(server.child);
  } finally {await exec(pg('pg_ctl'),['-D',data,'-m','fast','-w','stop'],{windowsHide:true});}
} finally {
  for(const child of children) await stop(child);
  for(let n=0;;n++){try{await rm(tmp,{recursive:true,force:true});break;}catch(e){if(n>=4)throw e;await wait(250);}}
}
