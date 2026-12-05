import assert from 'node:assert/strict';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import WebSocket from 'ws';

// The release job launches the installed executable with a loopback debugging
// port and a fresh profile. Regular Orbit launches do not enable this port.
const restart=process.argv.includes('--restart');
async function until(description, check) {
  const end=Date.now()+20000;
  while(Date.now()<end) {
    const value=await check();
    if(value)return value;
    await delay(100);
  }
  throw new Error('Timed out waiting for '+description);
}
const page=await until('installed chat window', async()=>{
  try {
    const pages=await (await fetch('http://127.0.0.1:9323/json/list')).json();
    return pages.find(item=>item.type==='page' && /^http:\/\/127\.0\.0\.1:\d+\/$/.test(item.url));
  }catch{return false}
});
const ws=new WebSocket(page.webSocketDebuggerUrl);
await once(ws,'open');
let id=0;
const pending=new Map(),errors=[];
ws.on('message',raw=>{
  const data=JSON.parse(raw);
  if(data.method==='Runtime.exceptionThrown')errors.push(data.params.exceptionDetails.exception?.description||data.params.exceptionDetails.text);
  const handler=pending.get(data.id);
  if(handler){pending.delete(data.id);if(data.error)handler.reject(new Error(data.error.message));else handler.resolve(data.result)}
});
function call(method,params={}) {
  const key=++id;
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{pending.delete(key);reject(new Error(method+' timed out'))},10000);
    pending.set(key,{resolve:value=>{clearTimeout(timer);resolve(value)},reject:error=>{clearTimeout(timer);reject(error)}});
    ws.send(JSON.stringify({id:key,method,params}));
  });
}
async function evaluate(expression) {
  const result=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
  if(result.exceptionDetails)throw new Error(result.exceptionDetails.exception?.description||result.exceptionDetails.text);
  return result.result.value;
}
const el=id=>'document.getElementById('+JSON.stringify(id)+')';
const click=id=>evaluate(el(id)+'.click()');
const fill=(id,value)=>evaluate(el(id)+'.value='+JSON.stringify(value));
const wait=expr=>until(expr,()=>evaluate(expr));
const heading=name=>wait(el('channelName')+'.textContent==='+JSON.stringify(name));
const countMessage=value=>"Array.from(document.querySelectorAll('.message-body p')).filter(n=>n.textContent==="+JSON.stringify(value)+").length";
async function answer(value) {
  await wait(el('actionDialog')+'.open');
  await fill('dialogInput',value);
  await click('dialogAccept');
}
const origin=new URL(page.url).origin;
let cookie;
async function post(path,data) {
  const response=await fetch(origin+path,{method:'POST',headers:{origin,'content-type':'application/json',...(cookie?{cookie}:{})},body:JSON.stringify(data)});
  const result=await response.json();
  assert.ok(response.ok,path+' '+JSON.stringify(result));
  if(response.headers.has('set-cookie'))cookie=response.headers.get('set-cookie').split(';')[0];
  return result;
}
try {
  await call('Runtime.enable');
  await wait("document.readyState==='complete' && typeof connectSocket==='function'");
  if(restart){
    await wait(el('currentName')+".textContent==='OrbitTester'");
    await wait("document.documentElement.dataset.theme==='light'");
    await wait("Array.from(document.querySelectorAll('#serverList button')).some(b=>b.title==='Windows QA')");
    await evaluate("Array.from(document.querySelectorAll('#serverList button')).find(b=>b.title==='Windows QA').click()");
    await wait("Array.from(document.querySelectorAll('#channelList button')).some(b=>b.textContent.includes('controle'))");
    await evaluate("Array.from(document.querySelectorAll('#channelList button')).find(b=>b.textContent.includes('controle')).click()");
    await wait(countMessage('Installation vérifiée')+'===1');
    await wait("getComputedStyle(document.querySelector('.message-body p')).fontSize==='18px' && document.body.classList.contains('compact-messages')");
    await wait(el('messageText')+".value==='Brouillon persistant'");
    await click('openNotes');await wait("document.querySelector('#workspaceContent textarea')?.value==='Note Windows'");await click('closeWorkspace');
    console.log('PASS Restart restored account, channel history and theme');
    await click('logout');
    await wait("!document.getElementById('auth').classList.contains('hidden')");
  }else{
    assert.equal(await evaluate("performance.getEntriesByName(location.origin+'/workspace.js').length"),0);
    assert.equal(await evaluate("performance.getEntriesByName(location.origin+'/markdown-it.js').length"),0);
    await click('authSwitch');
    await fill('username','OrbitTester');await fill('password','Orbit-Test-Password-984');
    await click('authSubmit');
    await wait(el('connectionState')+".classList.contains('connected')");
    await click('createServer');await answer('Windows QA');
    await wait(el('serverName')+".textContent==='Windows QA'");
    await click('createChannel');await fill('channelNameInput','controle');await fill('channelCategory','Atelier');await click('saveChannel');await heading('controle');await wait("Array.from(document.querySelectorAll('h3')).some(h=>h.textContent==='Atelier')");
    await fill('messageText','Installation vérifiée');await evaluate(el('messageForm')+'.requestSubmit()');
    await wait(countMessage('Installation vérifiée')+'===1');
    await wait("performance.getEntriesByName(location.origin+'/markdown-it.js').length===1");
    await fill('messageText','Brouillon de test');await evaluate(el('messageForm')+'.requestSubmit()');
    await wait(countMessage('Brouillon de test')+'===1');
    const action=(value,label)=>evaluate("Array.from(document.querySelectorAll('.message')).find(n=>n.querySelector('p')?.textContent==="+JSON.stringify(value)+").querySelectorAll('button') && Array.from(Array.from(document.querySelectorAll('.message')).find(n=>n.querySelector('p')?.textContent==="+JSON.stringify(value)+").querySelectorAll('button')).find(b=>b.textContent==="+JSON.stringify(label)+").click()");
    await action('Brouillon de test','Modifier');await answer('Texte corrigé');await wait(countMessage('Texte corrigé')+'===1');
    await action('Texte corrigé','Supprimer');await wait(el('actionDialog')+'.open');await click('dialogAccept');await wait(countMessage('Texte corrigé')+'===0');
    await fill('messageSearch','inconnu');await evaluate(el('messageSearch')+".dispatchEvent(new Event('input'))");
    assert.equal(await evaluate("document.querySelectorAll('.message:not([hidden])').length"),0);
    await fill('messageSearch','');await evaluate(el('messageSearch')+".dispatchEvent(new Event('input'))");
    await fill('messageText','Brouillon persistant');await evaluate(el('messageText')+".dispatchEvent(new Event('input'))");
    assert.ok(await evaluate("document.querySelector('#themeToggle use').getBBox().width>0"));
    await click('themeToggle');
    await evaluate("document.querySelector('.reminder-button').click()");await answer('1');
    await wait(el('toast')+".textContent==='Rappel enregistré.'");
    await evaluate("const row=document.querySelector('.message');row.focus();row.dispatchEvent(new KeyboardEvent('keydown',{key:'F10',shiftKey:true,bubbles:true}))");
    await wait("document.querySelector('#messageMenu:popover-open [role=menuitem]')===document.activeElement");
    await evaluate("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
    await wait("document.activeElement.matches('.message') && !document.querySelector('#messageMenu:popover-open')");
    console.log('PASS Keyboard message menu and focus restoration');
    console.log('PASS Account creation, community, channel, message, search and reminder');

    for(const reduced of [true,false]){
      await call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:reduced?'reduce':'no-preference'}]});
      assert.equal(await evaluate("enterRoom();document.querySelector('.channel-heading').getAnimations().length"),reduced?0:1);
    }
    await call('Emulation.setEmulatedMedia',{features:[]});
    await click('openAppearance');
    await evaluate("const slider=document.getElementById('readingSize');slider.value='18';slider.dispatchEvent(new Event('input'));document.getElementById('compactMessages').click()");
    await wait("getComputedStyle(document.querySelector('.message-body p')).fontSize==='18px' && getComputedStyle(document.querySelector('.message')).paddingTop==='3px'");
    await evaluate("Array.from(document.querySelectorAll('.settings-nav button')).find(b=>b.textContent==='Compte').click()");
    await evaluate("Array.from(document.querySelectorAll('#workspaceContent button')).find(b=>b.textContent==='Mon profil').click()");
    await wait("!!document.querySelector('.orbit-card textarea')");
    await evaluate("document.querySelector('.orbit-card textarea').value='Profil validé';document.querySelector('.orbit-card button').click()");
    await wait(el('workspaceFeedback')+".textContent==='Profil enregistré.'");
    await click('closeWorkspace');
    await click('openContacts');
    await wait("document.querySelector('#workspaceContent input[aria-label]')?.placeholder==='Pseudonyme'");
    await click('closeWorkspace');
    await click('openHistorySearch');
    await evaluate("document.querySelector('#workspaceContent form input').value='Installation vérifiée';document.querySelector('#workspaceContent form').requestSubmit()");
    await wait("Array.from(document.querySelectorAll('#workspaceContent button')).some(b=>b.textContent.includes('OrbitTester · Installation vérifiée'))");
    await evaluate("Array.from(document.querySelectorAll('#workspaceContent button')).find(b=>b.textContent.includes('OrbitTester · Installation vérifiée')).click()");
    await wait("Array.from(document.querySelectorAll('#workspaceContent button')).some(b=>b.textContent==='Épingler')");
    await evaluate("Array.from(document.querySelectorAll('#workspaceContent button')).find(b=>b.textContent==='Épingler').click()");
    await wait("Array.from(document.querySelectorAll('#workspaceContent button')).some(b=>b.textContent==='Désépingler')");
    await click('closeWorkspace');
    console.log('PASS Installed contacts, server-side history search and pin');
    await click('openCommands');await wait("document.querySelector('.command-list').children.length>0");await click('closeWorkspace');
    await click('openNotes');await wait("document.querySelector('#workspaceContent textarea')?.disabled===false");
    await evaluate("document.querySelector('#workspaceContent textarea').value='Note Windows'");
    await evaluate("document.querySelector('#workspaceContent button').click()");await wait(el('workspaceFeedback')+".textContent==='Note enregistrée.'");await click('closeWorkspace');
    await click('openTasks');await wait("document.querySelector('#workspaceContent form button')?.disabled===false");
    await evaluate("document.querySelector('#workspaceContent form input').value='Test Windows';document.querySelector('#workspaceContent form').requestSubmit()");
    await wait("document.querySelector('.task-list label')?.textContent==='Test Windows'");await click('closeWorkspace');
    await post('/api/register',{username:'OrbitPeer',password:'Peer-Test-Password-593'});
    await click('createInvite');await answer('24');await answer('1');await wait(el('actionDialog')+'.open');
    const code=await evaluate(el('dialogInput')+'.value');await click('dialogAccept');
    const {serverId}=await post('/api/invites/'+code+'/join',{});
    const {servers}=await (await fetch(origin+'/api/servers',{headers:{cookie}})).json();
    const room=servers.find(server=>server.id===serverId).channels.find(channel=>channel.name==='controle');
    await click('createConversation');await answer('OrbitPeer');await heading('OrbitPeer');
    await evaluate('loadServers()');await heading('OrbitPeer');
    const {conversation}=await post('/api/conversations',{usernames:['OrbitTester']});
    await post('/api/messages',{channelId:room.id,body:'Réservé au salon'});
    await post('/api/conversations/'+conversation.id+'/messages',{body:'Message du deuxième compte'});
    await wait(countMessage('Message du deuxième compte')+'===1');
    assert.equal(await evaluate(countMessage('Réservé au salon')),0);
    assert.equal(await evaluate(countMessage('Installation vérifiée')),0);
    await click('createServer');await wait(el('actionDialog')+'.open');await click('dialogCancel');await heading('OrbitPeer');
    console.log('PASS Invitation, private conversation, realtime room isolation and cancel');
    for(const kind of ['drop','paste']){
      await evaluate(`(async()=>{
        const canvas=document.createElement('canvas');canvas.width=2;canvas.height=2;
        const blob=await new Promise(done=>canvas.toBlob(done,'image/png'));
        const transfer=new DataTransfer();transfer.items.add(new File([blob],'${kind}.png',{type:'image/png'}));
        const event='${kind}'==='drop'?new DragEvent('drop',{dataTransfer:transfer,cancelable:true}):new ClipboardEvent('paste',{clipboardData:transfer,cancelable:true});
        document.getElementById('${kind}'==='drop'?'messages':'messageText').dispatchEvent(event);
      })()`);
      await wait("Array.from(document.querySelectorAll('img.chat-media')).some(i=>i.alt.includes("+JSON.stringify(kind+".png")+")&&i.naturalWidth===2)");
    }
    await wait("lastRead===document.querySelector('#messages .message:last-child')?.dataset.id&&!!lastRead");
    const writes=()=>evaluate("performance.getEntriesByType('resource').filter(e=>e.name.endsWith('/api/unread')).length");
    await new Promise(resolve=>setTimeout(resolve,750));
    const beforeScroll=await writes();
    for(let i=0;i<3;i++){await evaluate("document.getElementById('messages').dispatchEvent(new Event('scroll'))");await new Promise(resolve=>setTimeout(resolve,250))}
    assert.equal(await writes(),beforeScroll);
    console.log('PASS Repeated scroll events at the last read message issue no unread requests');
    console.log('PASS Drop and paste events uploaded and decoded PNGs in a private conversation');
  }
  assert.deepEqual(errors,[]);
 }catch(error){
  console.error('Renderer errors:',errors);
  console.error('Orbit screen:',await evaluate("Object.fromEntries(['authTitle','authError','currentName','connectionState','status','toast','channelName','dialogTitle'].map(id=>[id,document.getElementById(id)?.textContent]))"));
  throw error;
}finally{ws.close()}
