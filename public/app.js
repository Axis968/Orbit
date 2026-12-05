const $ = id => document.getElementById(id);
const auth=$('auth'),app=$('app'),authForm=$('authForm');
let registering=false,activeUser=null,servers=[],conversations=[],server=null,channel=null,activeConversation=null,socket=null,reconnectTimer=null,reconnectDelay=1000,seenIds=new Set(),toastTimer;
const colors=['#d98176','#5a9cd0','#59aa89','#b370c3','#d29a4f','#6582d5'];
const searchInput=$('messageSearch');
function applyMessageSearch(){
  const query=searchInput.value.trim().toLocaleLowerCase('fr');let matches=0;
  for(const node of $('messages').querySelectorAll('.message')){const found=!query||node.dataset.search.includes(query);node.hidden=!found;if(found)matches++}
  $('searchStatus').hidden=!query;$('searchStatus').textContent=query?`${matches} résultat${matches===1?'':'s'} dans les messages chargés.`:'';
}
searchInput.addEventListener('input',applyMessageSearch);
document.addEventListener('keydown',event=>{
  if(!activeUser||$('actionDialog').open)return;
  if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='f'){event.preventDefault();searchInput.focus();searchInput.select()}
  if(event.key==='Escape'&&document.activeElement===searchInput){searchInput.value='';applyMessageSearch();searchInput.blur()}
});
const savedTheme=document.cookie.split('; ').find(item=>item.startsWith('orbit_theme='))?.slice('orbit_theme='.length)||localStorage.getItem('orbit-theme');if(savedTheme==='light')document.documentElement.dataset.theme='light';
function updateThemeButton(){const light=document.documentElement.dataset.theme==='light';$('themeToggle').setAttribute('aria-pressed',String(light));$('themeToggle').title=light?'Activer le thème sombre':'Activer le thème clair';$('themeToggle').setAttribute('aria-label',$('themeToggle').title)}
updateThemeButton();$('themeToggle').addEventListener('click',()=>{const light=document.documentElement.dataset.theme!=='light';if(light)document.documentElement.dataset.theme='light';else delete document.documentElement.dataset.theme;document.cookie=`orbit_theme=${light?'light':'dark'}; Path=/; Max-Age=31536000; SameSite=Strict`;localStorage.setItem('orbit-theme',light?'light':'dark');updateThemeButton()});
function actionDialog(title, {value='', mode='text', accept='Valider', cancel='Annuler'}={}) {
  const dialog=$('actionDialog'), input=$('dialogInput');
  if(dialog.open)return Promise.resolve(null);
  $('dialogTitle').textContent=title;
  $('dialogAccept').value='accept';
  $('dialogAccept').textContent=accept;
  $('dialogCancel').textContent=cancel;
  $('dialogCancel').hidden=mode==='notice';
  input.hidden=mode!=='text'&&mode!=='copy';
  input.readOnly=mode==='copy';
  input.value=value;
  dialog.returnValue='';
  return new Promise(resolve=>{
    const form=dialog.querySelector('form');
    function finish(accept){
      const answer=accept?input.value:null;
      form.onsubmit=null;dialog.oncancel=null;$('dialogCancel').onclick=null;
      dialog.close();resolve(answer);
    }
    form.onsubmit=event=>{event.preventDefault();finish(true)};
    dialog.oncancel=event=>{event.preventDefault();finish(false)};
    $('dialogCancel').onclick=()=>finish(false);
    dialog.showModal();
    if(input.hidden)$('dialogAccept').focus();
    else {input.focus();input.select()}
  });
}
function ask(title,value=''){return actionDialog(title,{value})}
function showAuthError(message=''){$('authError').textContent=message}
function setAuthMode(create){
  registering=create;$('factorLogin').hidden=create;$('factorCode').value='';$('authTitle').textContent=create?'Bienvenue à toi.':'Content de te revoir.';$('authIntro').textContent=create?'Choisis un nom et un mot de passe solide.':'Connecte-toi pour retrouver ta communauté.';
  $('authSubmit').innerHTML=create?'Créer mon compte <span>→</span>':'Se connecter <span>→</span>';$('authSwitch').innerHTML=create?'Déjà inscrit ? <button type="button">Se connecter</button>':'Nouveau ici ? <button type="button">Créer un compte</button>';
  $('password').autocomplete=create?'new-password':'current-password';$('password').minLength=create?12:1;showAuthError('');
}
$('authSwitch').addEventListener('click',()=>setAuthMode(!registering));
async function request(path,data,method){
  const response=await fetch(path,{method:method||(data?'POST':'GET'),credentials:'same-origin',headers:data?{'Content-Type':'application/json'}:{},body:data?JSON.stringify(data):undefined});
  let result;try{result=await response.json()}catch{result={}}
  if(!response.ok)throw new Error(result.error||'Une erreur est survenue.');return result;
}
authForm.addEventListener('submit',async event=>{
  event.preventDefault();showAuthError('');const button=$('authSubmit');button.disabled=true;
  try{const result=await request(registering?'/api/register':'/api/login',{username:$('username').value.trim(),password:$('password').value,code:$('factorCode').value});$('password').value='';$('factorCode').value='';await enterApp(result.user)}
  catch(error){showAuthError(error.message)}finally{button.disabled=false}
});
const chatScripts=new Map();
function loadChatScript(name){
  if(!chatScripts.has(name)){
    const loaded=new Promise((resolve,reject)=>{
      const script=document.createElement('script');script.src='/'+name+'.js';
      script.onload=resolve;
      script.onerror=()=>{script.remove();chatScripts.delete(name);reject(Error('Chargement du chat interrompu. Réessaie de te connecter.'))};
      document.head.append(script);
    });
    chatScripts.set(name,loaded);
  }
  return chatScripts.get(name);
}
let voiceInitialized=false;
async function enterApp(user){
  await Promise.all(['workspace','call-stats','voice','markdown','message-menu'].map(loadChatScript));
  if(!voiceInitialized){OrbitVoice.init(()=>socket);voiceInitialized=true}
  activeUser=user;$('currentName').textContent=user.username;$('profileAvatar').textContent=user.username.slice(0,1).toUpperCase();auth.classList.add('hidden');app.classList.remove('hidden');
  try{await loadServers();await loadConversations();await refreshNotificationCount()}catch(error){showToast(error.message)}connectSocket();
}
async function exitApp(expired=false){
  clearTimeout(unreadTimer);clearTimeout(readTimer);unreadVersion++;unreadCounts={};lastRead=null;pendingRead=null;
  cancelClip();
  clearTyping();
  OrbitVoice.reset();
  if(!expired){try{await request('/api/logout',{})}catch(error){showToast(error.message);return}}
  server=channel=activeConversation=subscribedRoom=null;servers=[];conversations=[];searchInput.value='';$('messageText').value='';$('memberList').replaceChildren();$('memberNote').textContent='';applyMessageSearch();if($('actionDialog').open)$('actionDialog').close();
  draftGeneration++;for(const draft of pendingDrafts.values())clearTimeout(draft.timer);pendingDrafts.clear();activeUser=null;clearTimeout(reconnectTimer);reconnectTimer=null;if(socket){socket.onclose=null;socket.close();socket=null}
  app.classList.add('hidden');auth.classList.remove('hidden');$('messages').querySelectorAll('.message').forEach(node=>node.remove());seenIds.clear();
  setAuthMode(false);
}
$('logout').addEventListener('click',()=>exitApp());
let serverRefresh=0;
async function loadServers(){
  const version=++serverRefresh,user=activeUser;
  const result=await request('/api/servers');
  if(version!==serverRefresh||user!==activeUser)return;
  servers=result.servers;
  const updated=servers.find(item=>item.id===server?.id);
  const retained=updated?.channels.find(item=>item.id===channel?.id);
  if(activeConversation||retained){
    server=updated||servers[0]||null;channel=retained||null;
    $('serverName').textContent=server?.name||'Aucune communauté';
    if(server)$('welcomeTitle').textContent='Bienvenue dans '+server.name;
    renderServers();renderChannels();loadMembers();return;
  }
  renderServers();
  if(!servers.length){cancelClip();clearTyping();OrbitVoice.select(null);channel=null;server=null;historyGeneration++;syncSubscription();seenIds.clear();$('messages').querySelectorAll('.message').forEach(node=>node.remove());renderChannels();$('channelName').textContent='Aucun salon';$('serverName').textContent='Aucune communauté';return}
  const next=servers.find(item=>item.id===server?.id)||servers[0];selectServer(next);
}
function renderServers(){
  const list=$('serverList');list.replaceChildren();
  for(const item of servers){const button=document.createElement('button');button.className='server'+(item.id===server?.id?' active':'');button.title=item.name;button.setAttribute('aria-label',item.name);button.textContent=item.name.trim().slice(0,1).toUpperCase();button.addEventListener('click',()=>selectServer(item));list.append(button)}
}
function selectServer(item){
  cancelClip();clearTyping();
  OrbitVoice.select(null);
  server=item;channel=null;activeConversation=null;$('serverName').textContent=item.name;$('welcomeTitle').textContent=`Bienvenue dans ${item.name}`;renderServers();renderConversations();renderChannels();loadMembers();
  $('messageText').value='';const initial=item.channels[0];if(initial)selectChannel(initial);else{syncSubscription();seenIds.clear();$('status').textContent='Aucun salon accessible.';$('channelName').textContent='Aucun salon';$('messages').querySelectorAll('.message').forEach(node=>node.remove())}
}
let unreadCounts={},unreadTimer,unreadVersion=0,readTimer,lastRead=null,pendingRead=null;
function scheduleUnread(){
  clearTimeout(unreadTimer);const version=++unreadVersion,user=activeUser;
  if(!user)return;
  unreadTimer=setTimeout(async()=>{try{const result=await request('/api/unread');if(version===unreadVersion&&activeUser===user){unreadCounts=result.unread;renderChannels();renderConversations()}}catch(error){if(activeUser===user)showToast(error.message)}},180);
}
function acknowledge(){
  clearTimeout(readTimer);
  const room=currentRoom(),last=$('messages').querySelector('.message:last-child')?.dataset.id,user=activeUser;
  const box=$('messages'),key=JSON.stringify(room);
  const visible=()=>!document.hidden&&!browsingHistory&&box.scrollHeight-box.scrollTop-box.clientHeight<=100;
  if(!user||!room||!last||lastRead===last||pendingRead?.last===last||!visible())return;
  readTimer=setTimeout(async()=>{
    if(activeUser!==user||!visible()||key!==JSON.stringify(currentRoom()))return;
    const attempt={last};pendingRead=attempt;
    try{
      await request('/api/unread',{...room,last},'PUT');
      if(activeUser===user&&pendingRead===attempt){lastRead=last;scheduleUnread()}
    }catch(error){if(activeUser===user)showToast(error.message)}
    finally{if(pendingRead===attempt)pendingRead=null}
  },180);
}
$('messages').addEventListener('scroll',acknowledge,{passive:true});
document.addEventListener('visibilitychange',()=>{if(!document.hidden){acknowledge();scheduleUnread()}});
function appendUnread(button,key){
  const count=unreadCounts[key];if(!count)return;
  const badge=document.createElement('small');badge.className='unread-count';badge.textContent=String(count);badge.setAttribute('aria-label',count+' messages non lus');button.append(badge);
}
function renderChannels(){
  const list=$('channelList');list.replaceChildren();
  const groups=new Map();
  for(const item of server?.channels||[]){const key=item.category||'';if(!groups.has(key))groups.set(key,[]);groups.get(key).push(item)}
  for(const [category,items] of groups){
    if(category){const title=document.createElement('h3');title.className='section-label';title.textContent=category;list.append(title)}
    for(const item of items){const button=document.createElement('button');button.className='channel'+(item.id===channel?.id?' active':'');button.dataset.channelId=item.id;button.innerHTML=`<span>${item.kind==='forum'?'≡':'#'}</span>`;const label=document.createTextNode(` ${item.name}`);button.append(label);appendUnread(button,'channel:'+item.id);button.addEventListener('click',()=>selectChannel(item));list.append(button)}}
  $('createChannel').disabled=!server?.canManage;
  $('manageRoles').disabled=!server?.canManage;
}
async function loadConversations(){conversations=(await request('/api/conversations')).conversations;renderConversations()}
function renderConversations(){
  const list=$('conversationList');list.replaceChildren();
  for(const item of conversations){const button=document.createElement('button');button.className='channel direct-channel'+(item.id===activeConversation?.id?' active':'');button.title=item.label;const glyph=document.createElement('span');glyph.textContent=item.kind==='group'?'◉':'@';const label=document.createTextNode(` ${item.label}`);button.append(glyph,label);appendUnread(button,'conversation:'+item.id);button.addEventListener('click',()=>selectConversation(item));list.append(button)}
}
let roomAnimation;
function enterRoom(){
  roomAnimation?.cancel();
  if(!matchMedia('(prefers-reduced-motion: reduce)').matches){
    roomAnimation=document.querySelector('.channel-heading').animate(
      [{opacity:0.45,transform:'translateY(3px)'},{opacity:1,transform:'none'}],
      {duration:150,easing:'ease-out'}
    );
  }
}
function selectConversation(item){
  if(activeConversation?.id!==item.id)enterRoom();
  resetPage();
  cancelClip();clearTyping();
  OrbitVoice.select('dm:'+item.id);
  activeConversation=item;channel=null;renderConversations();renderChannels();$('channelGlyph').textContent=item.kind==='group'?'◉':'@';$('channelName').textContent=item.label;$('channelTopic').textContent=item.kind==='group'?'Conversation de groupe':'Message privé';$('messageText').placeholder=`Écrire à ${item.label}`;document.querySelector('.sidebar').classList.remove('open');
  $('messages').querySelectorAll('.message').forEach(node=>node.remove());seenIds.clear();$('messageText').value=restoreDraft();applyMessageSearch();$('status').textContent='Chargement des messages…';
  syncSubscription();
  loadConversationMessages();
}
function selectChannel(item){
  if(channel?.id!==item.id)enterRoom();
  resetPage();
  cancelClip();clearTyping();
  OrbitVoice.select(item.id);
  activeConversation=null;channel=item;renderConversations();renderChannels();$('channelGlyph').textContent=item.kind==='forum'?'≡':'#';$('channelName').textContent=item.name;$('channelTopic').textContent=item.topic|| (item.kind==='forum'?'Forum de la communauté':'Salon de discussion Orbit');$('messageText').placeholder=`Écrire dans #${item.name}`;
  document.querySelector('.sidebar').classList.remove('open');
  $('messages').querySelectorAll('.message').forEach(node=>node.remove());seenIds.clear();$('messageText').value=restoreDraft();applyMessageSearch();$('status').textContent='Chargement des messages…';
  syncSubscription();
  loadMessages();
}
const pendingDrafts=new Map();
let draftGeneration=0;
function draftUrl(){return '/api/draft?'+new URLSearchParams(currentRoom())}
function flushDraft(url){
  const entry=pendingDrafts.get(url);
  if(!entry||entry.sending)return;
  clearTimeout(entry.timer);entry.sending=true;
  const value=entry.value;
  request(url,{body:value},'PUT').then(()=>{
    entry.sending=false;
    if(pendingDrafts.get(url)!==entry)return;
    if(value!==entry.value)flushDraft(url);else pendingDrafts.delete(url);
  }).catch(error=>{entry.sending=false;showToast(error.message)});
}
function saveDraft(){
  if(!currentRoom())return;
  draftGeneration++;
  const url=draftUrl(),entry=pendingDrafts.get(url)||{};
  clearTimeout(entry.timer);entry.value=$('messageText').value;
  pendingDrafts.set(url,entry);entry.timer=setTimeout(()=>flushDraft(url),220);
}
function restoreDraft(){
  const url=draftUrl(),version=++draftGeneration;
  if(pendingDrafts.has(url))return pendingDrafts.get(url).value;
  request(url).then(result=>{if(version===draftGeneration&&currentRoom()&&draftUrl()===url)$('messageText').value=result.body}).catch(error=>{if(version===draftGeneration)showToast(error.message)});
  return '';
}
$('messageText').addEventListener('input',saveDraft);
$('messageText').addEventListener('blur',()=>{if(currentRoom())flushDraft(draftUrl())});
let subscribedRoom=null;
function currentRoom(){return channel?{channelId:channel.id}:activeConversation?{conversationId:activeConversation.id}:null}
function isSelected(message){return Boolean(message&&((channel&&channel.id===message.channelId)||(activeConversation&&activeConversation.id===message.conversationId)))}
function syncSubscription(){
  if(socket?.readyState!==WebSocket.OPEN)return;
  if(subscribedRoom)socket.send(JSON.stringify({type:'unsubscribe',...subscribedRoom}));
  subscribedRoom=currentRoom();
  if(subscribedRoom)socket.send(JSON.stringify({type:'subscribe',...subscribedRoom}));
}
let historyGeneration=0;
const messageUpdates=new WeakMap();
function updateVisibleMessage(change){
  if(!change||!isSelected(change))return;
  if(typeof change.deleted!=='boolean'){refreshHistory();return}
  const row=$('messages').querySelector('[data-id="'+CSS.escape(change.id)+'"]');
  if(!row)return;
  if(change.deleted){seenIds.delete(change.id);row.remove();if(!seenIds.size)$('status').textContent='Pas encore de messages.'}
  else messageUpdates.get(row)?.(change.body);
  applyMessageSearch();
}
function refreshHistory(){
  resetPage();
  clearTyping();
  historyGeneration++;
  $('messages').querySelectorAll('.message').forEach(node=>node.remove());seenIds.clear();
  if(channel)loadMessages();else if(activeConversation)loadConversationMessages();
}

function connectSocket(){
  if(!activeUser||socket?.readyState===WebSocket.CONNECTING||socket?.readyState===WebSocket.OPEN)return;
  clearTimeout(reconnectTimer);reconnectTimer=null;const protocol=location.protocol==='https:'?'wss:':'ws:',connection=new WebSocket(`${protocol}//${location.host}/socket`);socket=connection;
  connection.addEventListener('open',()=>{if(socket!==connection)return;$('connectionState').textContent='En direct';$('connectionState').className='connection-state connected';reconnectDelay=1000;subscribedRoom=null;syncSubscription();refreshHistory();scheduleUnread();OrbitVoice.restored()});
  connection.addEventListener('message',event=>{if(socket!==connection)return;let data;try{data=JSON.parse(event.data)}catch{return}if(data.type?.startsWith('voice-'))OrbitVoice.receive(data);if(data.type==='message'&&isSelected(data.message))addMessage(data.message);if(data.type==='history-changed')updateVisibleMessage(data.message);if(data.type==='typing'&&isSelected(data)&&data.username!==activeUser?.username)displayTyping(data.username);if(data.type==='unread-changed')scheduleUnread();if(data.type==='membership-changed')loadServers().catch(error=>showToast(error.message));if(data.type==='contacts-changed'){loadConversations().then(()=>{if(activeConversation&&!conversations.some(room=>room.id===activeConversation.id)&&server)selectServer(server)}).catch(e=>showToast(e.message))}if(data.type==='discussion')document.dispatchEvent(new CustomEvent('orbit-discussion',{detail:data.id}));if(data.type==='notification'){showToast(data.notification.body);refreshNotificationCount()}if(data.type==='error')showToast(data.error)});
  connection.addEventListener('close',event=>{if(socket!==connection)return;OrbitVoice.interrupted();socket=null;subscribedRoom=null;if(event.code===4001){exitApp(true);return}$('connectionState').textContent='Reconnexion…';$('connectionState').className='connection-state';if(activeUser&&!reconnectTimer){reconnectTimer=setTimeout(()=>{reconnectTimer=null;connectSocket()},reconnectDelay);reconnectDelay=Math.min(reconnectDelay*2,30000)}});
  connection.addEventListener('error',()=>connection.close());
}
const shortTime=new Intl.DateTimeFormat('fr-FR',{hour:'2-digit',minute:'2-digit'});
const exactTime=new Intl.DateTimeFormat('fr-FR',{dateStyle:'full',timeStyle:'medium'});
function addMessage(message,batch=false){
  if((!batch&&browsingHistory)||seenIds.has(message.id))return;seenIds.add(message.id);
  const box=$('messages'),nearBottom=box.scrollHeight-box.scrollTop-box.clientHeight<100,row=document.createElement('article');row.className='message';row.tabIndex=0;row.dataset.id=message.id;row.dataset.search=(message.username+' '+message.body).toLocaleLowerCase('fr');row.dataset.time=String(message.createdAt);
  const avatar=document.createElement('div');avatar.className='avatar';avatar.textContent=message.username.slice(0,1).toUpperCase();avatar.style.background=`linear-gradient(135deg,${colors[message.username.charCodeAt(0)%colors.length]},#8067cc)`;
  const content=document.createElement('div');content.className='message-body';const byline=document.createElement('div');byline.className='byline';const name=document.createElement('b');name.textContent=message.username;
  const date=new Date(message.createdAt),time=document.createElement('time');time.textContent=shortTime.format(date);time.title=exactTime.format(date);byline.append(name,time);
  if(message.attachmentType){
    const isImage=message.attachmentType.startsWith('image/');
    const media=document.createElement(isImage?'img':message.attachmentType.startsWith('audio/')?'audio':'video');
    if(isImage){media.alt=message.body;media.loading='lazy'}else{media.controls=true;media.preload='none'}
    media.className='chat-media';media.src='/api/attachments?id='+encodeURIComponent(message.id);
    content.append(media);
  }
  const text=document.createElement(message.attachmentType?'p':'div');
  if(message.attachmentType)text.textContent=message.body;
  else {text.className='markdown';window.renderOrbitText(text,message.body)}
  messageUpdates.set(row,value=>{
    message.body=value;row.dataset.search=(message.username+' '+value).toLocaleLowerCase('fr');
    if(message.attachmentType){text.textContent=value;const img=content.querySelector('img');if(img)img.alt=value}
    else window.renderOrbitText(text,value);
  });
  content.append(byline,text);const actions=document.createElement('div');actions.className='message-actions';const copyId=document.createElement('button');copyId.type='button';copyId.title='Copier l’identifiant du message';copyId.setAttribute('aria-label','Copier l’identifiant du message');copyId.textContent='ID';copyId.addEventListener('click',async()=>{try{await navigator.clipboard.writeText(message.id);showToast('Identifiant copié.')}catch{showToast('Copie impossible dans ce contexte.')}});const reminder=document.createElement('button');reminder.type='button';reminder.className='reminder-button';reminder.title='Créer un rappel';reminder.setAttribute('aria-label','Créer un rappel pour ce message');reminder.textContent='⏰';reminder.addEventListener('click',async()=>{const minutes=Number(await ask('Dans combien de minutes rappeler ce message ? (1 à 43 200)'));if(!Number.isInteger(minutes)||minutes<1||minutes>43200)return;try{await request('/api/reminders',{messageId:message.id,remindAt:Date.now()+minutes*60_000});showToast('Rappel enregistré.')}catch(error){showToast(error.message)}});const detail=document.createElement('button');detail.type='button';detail.textContent='Fil';detail.onclick=()=>openDiscussion(message.id);actions.append(detail,copyId,reminder);
  if(activeUser.username===message.username){
    for(const [label,method] of [['Modifier','PATCH'],['Supprimer','DELETE']]){
      const button=document.createElement('button');button.type='button';button.textContent=label;
      button.onclick=async()=>{
        const value=method==='PATCH'?await ask('Modifier le message',message.body):await actionDialog('Supprimer ce message ?', {mode:'confirm',accept:'Supprimer'});
        if(value===null)return;
        try{
          const result=await request('/api/messages/'+message.id,{previous:message.body,body:value},method);
          updateVisibleMessage(result.message);
        }catch(error){showToast(error.message)}
      };
      actions.append(button);
    }
  }
  row.append(avatar,content,actions);const last=box.lastElementChild;
  if(last?.classList.contains('message')&&Number(last.dataset.time)>message.createdAt){
    const next=[...box.querySelectorAll('.message')].find(item=>Number(item.dataset.time)>message.createdAt);
    box.insertBefore(row,next);
  }else box.append(row);
  if(!batch&&seenIds.size>150){const first=box.querySelector('.message');seenIds.delete(first.dataset.id);first.remove();$('historyNav').hidden=false;$('olderPage').disabled=false}
  if(!batch){$('status').textContent='';applyMessageSearch();if(nearBottom)box.scrollTop=box.scrollHeight;acknowledge()}
}
let pageSequence=0,browsingHistory=false;
function resetPage(){pageSequence++;browsingHistory=false;$('historyNav').hidden=true;$('newerPage').disabled=true;$('latestPage').disabled=true}
async function loadPage(direction){
  const room=currentRoom();if(!room||!activeUser)return;
  const sequence=++pageSequence,box=$('messages'),params=new URLSearchParams();
  if(direction){
    const rows=box.querySelectorAll('.message'),edge=direction==='before'?rows[0]:rows[rows.length-1];if(!edge)return;
    params.set('direction',direction);params.set('time',edge.dataset.time);params.set('cursor',edge.dataset.id);
  }
  const path=room.channelId?'/api/messages':'/api/conversations/'+encodeURIComponent(room.conversationId)+'/messages';
  if(room.channelId)params.set('channelId',room.channelId);
  try{
    const result=await request(path+'?'+params);if(sequence!==pageSequence||!activeUser||JSON.stringify(room)!==JSON.stringify(currentRoom()))return;
    if(direction&&!result.messages.length){$(direction==='before'?'olderPage':'newerPage').disabled=true;return}
    if(direction||browsingHistory){box.querySelectorAll('.message').forEach(row=>row.remove());seenIds.clear()}
    browsingHistory=result.newer;
    result.messages.forEach(message=>addMessage(message,true));
    let trimmed=false;
    while(seenIds.size>150){const first=box.querySelector('.message');seenIds.delete(first.dataset.id);first.remove();trimmed=true}
    $('historyNav').hidden=!trimmed&&!result.older&&!result.newer;$('olderPage').disabled=!trimmed&&!result.older;$('newerPage').disabled=!result.newer;$('latestPage').disabled=!result.newer;
    $('status').textContent=seenIds.size?'':'Pas encore de messages.';applyMessageSearch();box.scrollTop=direction?0:box.scrollHeight;acknowledge();
  }catch(error){if(sequence===pageSequence)$('status').textContent=error.message}
}
$('olderPage').onclick=()=>loadPage('before');$('newerPage').onclick=()=>loadPage('after');$('latestPage').onclick=()=>loadPage();
function loadMessages(){return loadPage()}
function loadConversationMessages(){return loadPage()}
async function uploadMedia(files){
  const room=currentRoom();if(!room)return;
  for(const file of files){
    try{
      if(file.size>4194304)throw Error('Maximum 4 Mio par fichier.');
      const query=new URLSearchParams({...room,name:file.name});
      const response=await fetch('/api/attachments?'+query,{method:'POST',body:file});
      const result=await response.json();
      if(!response.ok)throw Error(result.error||'Échec du transfert.');
      if(isSelected(result.message))addMessage(result.message);
    }catch(error){showToast(error.message)}
  }
}
let typingTimer,nextTyping=0;
function clearTyping(){clearTimeout(typingTimer);$('typingState').hidden=true}
function displayTyping(username){
  clearTimeout(typingTimer);const label=$('typingState');
  label.textContent=username+' écrit…';label.hidden=false;
  typingTimer=setTimeout(clearTyping,4200);
}
$('messageText').addEventListener('input',()=>{
  if(!$('messageText').value.trim()||!subscribedRoom||socket?.readyState!==WebSocket.OPEN||Date.now()<nextTyping)return;
  nextTyping=Date.now()+2000;socket.send(JSON.stringify({type:'typing',...subscribedRoom}));
});
let clip=null;
function cancelClip(){
  const old=clip;
  clip=null;
  if(old){
    clearTimeout(old.timer);
    if(old.recorder?.state==='recording')old.recorder.stop();
    old.stream?.getTracks().forEach(track=>track.stop());
  }
  $('recordClip').textContent='Micro';
  $('recordClip').setAttribute('aria-label','Enregistrer un message vocal');
}
$('recordClip').hidden=!window.MediaRecorder?.isTypeSupported('audio/webm;codecs=opus')||!navigator.mediaDevices?.getUserMedia;
$('recordClip').onclick=async()=>{
  if(clip){if(clip.recorder?.state==='recording')clip.recorder.stop();return}
  if(!currentRoom())return;
  const session={};clip=session;
  try{
    const stream=await navigator.mediaDevices.getUserMedia({audio:true});
    if(clip!==session){stream.getTracks().forEach(track=>track.stop());return}
    session.stream=stream;
    const recorder=new MediaRecorder(stream,{mimeType:'audio/webm;codecs=opus',audioBitsPerSecond:64000});
    session.recorder=recorder;const chunks=[];
    recorder.ondataavailable=event=>{if(event.data.size)chunks.push(event.data)};
    recorder.onerror=()=>{if(session===clip){cancelClip();showToast('Enregistrement interrompu.')}};
    recorder.onstop=()=>{
      if(session!==clip)return;
      cancelClip();
      if(chunks.length)uploadMedia([new File(chunks,['Message vocal.webm'],{type:'audio/webm'})]);
    };
    recorder.start();session.timer=setTimeout(()=>{if(recorder.state==='recording')recorder.stop()},60000);
    $('recordClip').textContent='Envoyer le vocal';$('recordClip').setAttribute('aria-label','Arrêter et envoyer le message vocal');
    showToast('Enregistrement en cours. Envoi à l’arrêt ou après une minute. Échap pour annuler.');
  }catch(error){if(session===clip){cancelClip();showToast(error.message)}}
};
document.addEventListener('keydown',event=>{if(clip&&event.key==='Escape')cancelClip()});
$('attachMedia').onclick=()=>$('mediaFile').click();
$('mediaFile').onchange=event=>{uploadMedia(Array.from(event.target.files));event.target.value=''};
$('messages').ondragover=event=>{if(event.dataTransfer.types.includes('Files'))event.preventDefault()};
$('messages').ondrop=event=>{if(event.dataTransfer.files.length){event.preventDefault();uploadMedia(Array.from(event.dataTransfer.files))}};
$('messageText').onpaste=event=>{if(event.clipboardData.files.length){event.preventDefault();uploadMedia(Array.from(event.clipboardData.files))}};
$('messageForm').addEventListener('submit',async event=>{
  event.preventDefault();const input=$('messageText'),message=input.value.trim();if(!message||(!channel&&!activeConversation))return;const send=$('messageForm').querySelector('.send');send.disabled=true;
  try{const result=activeConversation?await request(`/api/conversations/${encodeURIComponent(activeConversation.id)}/messages`,{body:message}):await request('/api/messages',{channelId:channel.id,body:message});if(isSelected(result.message)){addMessage(result.message);if(input.value.trim()===message){input.value='';saveDraft()}input.focus()}}
  catch(error){showToast(error.message)}finally{send.disabled=false}
});
async function loadMembers(){
  const list=$('memberList');list.replaceChildren();if(!server)return;
  const selected=server;try{const {members}=await request(`/api/servers/${encodeURIComponent(selected.id)}/members`);if(server!==selected)return;list.replaceChildren();for(const member of members){const row=document.createElement('button');row.type='button';row.className='member';row.onclick=()=>window.openMemberProfile(member.username,selected.id);const avatar=document.createElement('div');avatar.className='avatar';avatar.textContent=member.username.slice(0,1).toUpperCase();avatar.style.background=`linear-gradient(135deg,${colors[member.username.charCodeAt(0)%colors.length]},#8067cc)`;const info=document.createElement('div'),name=document.createElement('b'),role=document.createElement('small');name.textContent=member.username;role.textContent=member.role==='owner'?'Propriétaire':member.role==='admin'?'Admin':'Membre';info.append(name,role);row.append(avatar,info);list.append(row)}$('memberNote').textContent=`${members.length} membre${members.length>1?'s':''}`}
  catch(error){$('memberNote').textContent=error.message}
}
function showToast(message){const toast=$('toast');toast.textContent=message;toast.classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>toast.classList.remove('show'),2500)}
$('createServer').addEventListener('click',async()=>{const name=await ask('Nom de la communauté (2 à 48 caractères)');if(name===null)return;try{const {server:created}=await request('/api/servers',{name});servers.push(created);selectServer(created)}catch(error){showToast(error.message)}});
$('mobileNavToggle').addEventListener('click',()=>document.querySelector('.sidebar').classList.toggle('open'));
$('joinServer').addEventListener('click',async()=>{const code=await ask('Saisis le code d’invitation à 16 caractères');if(code===null)return;try{const {serverId}=await request(`/api/invites/${encodeURIComponent(code.trim())}/join`,{});await loadServers();const joined=servers.find(item=>item.id===serverId);if(joined)selectServer(joined)}catch(error){showToast(error.message)}});
$('createInvite').addEventListener('click',async()=>{if(!server?.canManage){showToast('Seuls les administrateurs peuvent créer une invitation.');return}const serverId=server.id;
  const duration=await ask('Durée de validité en heures (1 à 720)','168');if(duration===null)return;
  const limit=await ask('Nombre maximal d’utilisations (1 à 100)','10');if(limit===null)return;
  try{const {invite}=await request(`/api/servers/${encodeURIComponent(serverId)}/invites`,{hours:Number(duration),maxUses:Number(limit)});await actionDialog(`Code valable jusqu’au ${new Date(invite.expiresAt).toLocaleString('fr')} · ${invite.maxUses} utilisation(s)`,{value:invite.code,mode:'copy',accept:'Fermer'})}catch(error){showToast(error.message)}});
$('createConversation').addEventListener('click',async()=>{
  const entered=await ask('Nom(s) d’utilisateur, séparés par des virgules');if(entered===null)return;const usernames=entered.split(',').map(value=>value.trim()).filter(Boolean);if(!usernames.length)return;
  const name=usernames.length>1?await ask('Nom du groupe (2 à 48 caractères)'):'';if(usernames.length>1&&name===null)return;
  try{const {conversation}=await request('/api/conversations',{usernames,name});await loadConversations();const selected=conversations.find(item=>item.id===conversation.id);if(selected)selectConversation(selected)}catch(error){showToast(error.message)}
});
$('createChannel').addEventListener('click',()=>{if(server?.canManage)window.openCreateChannel(server)});
$('notifications').addEventListener('click',async()=>{
  try{const {notifications}=await request('/api/notifications');const unread=notifications.filter(item=>!item.readAt);if(!notifications.length)showToast('Aucune notification.');else{const list=unread.slice(0,8).map(item=>`• ${item.body}`).join('\n');await actionDialog(list||'Aucune notification non lue.',{mode:'notice',accept:'Fermer'});await request('/api/notifications/read',{});refreshNotificationCount()}}
  catch(error){showToast(error.message)}
});
async function refreshNotificationCount(){try{const {notifications}=await request('/api/notifications');const count=notifications.filter(item=>!item.readAt).length;$('notificationCount').textContent=count?String(count):'';$('notifications').setAttribute('aria-label',count?`Notifications (${count} non lues)`:'Notifications');}catch{}}
$('manageRoles').addEventListener('click',async()=>{
  if(!server?.canManage)return;
  const action=await ask('Gestion des rôles : 1 = créer, 2 = attribuer à un membre, 3 = permissions d’un salon, 4 = journal et signalements');if(!action)return;
  try{
    const base=`/api/servers/${encodeURIComponent(server.id)}/roles`;
    if(action==='4'){await window.openAdmin(server.id);return}
    if(action==='1'){
      const name=await ask('Nom du rôle (2 à 32 caractères)');if(name===null)return;
      const selected=await ask('Permissions à accorder (séparées par des virgules) : view_channel, send_messages, manage_messages, manage_channels, manage_server','view_channel,send_messages');if(selected===null)return;
      const permissions={};for(const key of selected.split(',').map(value=>value.trim()).filter(Boolean)){if(!['view_channel','send_messages','manage_messages','manage_channels','manage_server'].includes(key))throw new Error(`Permission inconnue : ${key}`);permissions[key]=true}
      await request(base,{name,permissions});showToast('Rôle créé.');
    }else if(action==='2'||action==='3'){
      const {roles}=await request(base);if(!roles.length){showToast('Crée d’abord un rôle.');return}
      const listing=roles.map((role,index)=>`${index+1}. ${role.name}`).join('\n');const choice=Number(await ask(`Choisis le rôle :\n${listing}`));const role=roles[choice-1];if(!role)return;
      if(action==='2'){
        const username=await ask('Nom exact du membre');if(username===null)return;
        await request(`${base}/${encodeURIComponent(role.id)}/members`,{username});showToast('Rôle attribué.');
      }else{
        if(!server.channels.length)return;
        const channelListing=server.channels.map((item,index)=>`${index+1}. #${item.name}`).join('\n');const channelChoice=Number(await ask(`Choisis le salon :\n${channelListing}`));const target=server.channels[channelChoice-1];if(!target)return;
        const raw=await ask('Permissions à définir pour ce rôle dans ce salon, format clé=true/false séparées par des virgules. Exemple : view_channel=false,send_messages=false');if(raw===null)return;
        const permissions={};for(const entry of raw.split(',').map(value=>value.trim()).filter(Boolean)){const [key,value,...extra]=entry.split('=');if(extra.length||!['view_channel','send_messages','manage_messages'].includes(key)||!['true','false'].includes(value))throw new Error(`Valeur invalide : ${entry}`);permissions[key]=value==='true'}
        await request(`/api/channels/${encodeURIComponent(target.id)}/permissions`,{roleId:role.id,permissions},'PUT');showToast('Permissions du salon mises à jour.');
      }
    }else showToast('Choisis 1, 2 ou 3.');
  }catch(error){showToast(error.message)}
});
request('/api/me').then(({user})=>user&&enterApp(user)).catch(error=>showAuthError(error.message));
