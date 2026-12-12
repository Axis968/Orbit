import React,{useEffect,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {QueryClient,QueryClientProvider,useQuery} from '@tanstack/react-query';
import {create} from 'zustand';
import {api,host,type Entry,type Room} from './api';
import {merge} from './timeline';
import {CallPanel} from './CallPanel';
import {Library} from './Library';
import './style.css';

const client=new QueryClient({defaultOptions:{queries:{retry:1}}});
const session=create<{token:string,set:(token:string)=>void}>(set=>({token:'',set:token=>set({token})}));
const errorText=(e:unknown)=>e instanceof Error?e.message:'Connexion interrompue.';
function Brand(){return <div className="brand"><i aria-hidden="true"/>Orbit</div>}
function Auth(){
 const [register,toggle]=useState(false),[busy,loading]=useState(false),[error,fail]=useState('');
 const enter=session(s=>s.set);
 async function submit(e:React.FormEvent<HTMLFormElement>){
  e.preventDefault();const form=new FormData(e.currentTarget);loading(true);fail('');
  try{const result=await api<{token:string}>(register?'register':'login','',Object.fromEntries(form));enter(result.token);}
  catch(e){fail(errorText(e));}finally{loading(false);}
 }
 return <main className="welcome"><section><Brand/><h1>{register?'Créer un compte':'Se connecter'}</h1>
 <form onSubmit={submit}><label>Pseudonyme<input name="username" required minLength={3} maxLength={32} pattern="[A-Za-z0-9_]+" autoComplete="username"/></label>
 <label>Mot de passe<input name="password" type="password" required minLength={12} autoComplete={register?'new-password':'current-password'}/></label>
 {register&&<small>Au moins 12 caractères.</small>}<button disabled={busy}>{busy?'Connexion…':register?'Créer mon compte':'Continuer'}</button></form>
 <button className="quiet" disabled={busy} onClick={()=>{toggle(!register);fail('');}}>{register?'Utiliser un compte existant':'Créer un compte'}</button>
 {error&&<p role="alert">{error}</p>}</section></main>;
}
function Chat({room,user,token}:{room:Room,user:string,token:string}){
 const key='orbit4.draft.'+host+'.'+user+'.'+room.id;
 const [draft,setDraft]=useState(()=>localStorage.getItem(key)??''),[messages,setMessages]=useState<Entry[]>([]),
 [status,connect]=useState('Connexion…'),[error,fail]=useState(''),[sending,sendBusy]=useState(false),[older,setOlder]=useState(false),
 [paging,pageBusy]=useState(false),[code,inviteCode]=useState(''),[loaded,setLoaded]=useState(false);
 const latest=useRef<number|null>(null),attempt=useRef<{body:string,nonce:string}|null>(null);
 const log=useRef<HTMLDivElement>(null),follow=useRef(true);
 const [saved,markSaved]=useState<number|null>(null);
 async function bookmark(seq:number){
  try{await api('bookmarks/'+room.id+'/'+seq,token,{});markSaved(seq);fail('');await client.invalidateQueries({queryKey:['library','bookmarks']});}
  catch(e){fail(errorText(e));}
 }
 useEffect(()=>{if(draft)localStorage.setItem(key,draft);else localStorage.removeItem(key);},[draft,key]);
 const path='rooms/'+room.id+'/';
 useEffect(()=>{
  let alive=true,ws:WebSocket|undefined,timer:ReturnType<typeof setTimeout>,backoff=400,busy=false,pending=false;
  async function sync(){
   pending=true;if(busy)return;busy=true;
   try{while(pending&&alive){
    pending=false;const after=latest.current;
    const items=await api<Entry[]>(path+'messages'+(after===null?'':'?after='+after),token);
    if(!alive)return;
    if(after===null){setOlder(items.length===100);setLoaded(true);}
    if(items.length){latest.current=items[items.length-1]!.seq;setMessages(prev=>merge(prev,items));}
    else if(after===null)latest.current=0;
    if(after!==null && items.length===100)pending=true;
   }if(alive)fail('');}catch(e){if(alive)fail(errorText(e));}finally{busy=false;}
  }
  function open(){
   if(!alive)return;connect('Connexion…');
   ws=new WebSocket(host.replace(/^http/,'ws')+'/api/'+path+'live');
   ws.onopen=()=>ws?.send(token);
   ws.onmessage=e=>{if(alive&&e.data==='sync'){backoff=400;connect('En direct');void sync();}};
   ws.onclose=()=>{if(alive){connect('Reconnexion…');timer=setTimeout(open,backoff);backoff=Math.min(backoff*2,10000);}};
   ws.onerror=()=>ws?.close();
  }
  open();void sync();
  return ()=>{alive=false;clearTimeout(timer);if(ws){ws.onclose=null;ws.close();}};
 },[path,token]);
 useEffect(()=>{if(follow.current && log.current)log.current.scrollTop=log.current.scrollHeight;},[messages]);
 async function send(e:React.FormEvent){
  e.preventDefault();if(!draft.trim()||sending)return;
  if(attempt.current?.body!==draft)attempt.current={body:draft,nonce:crypto.randomUUID()};
  sendBusy(true);try{await api(path+'messages',token,attempt.current);setDraft('');attempt.current=null;follow.current=true;fail('');}
  catch(e){fail(errorText(e));}finally{sendBusy(false);}
 }
 async function previous(){
  const first=messages[0];if(!first)return;pageBusy(true);
  try{const page=await api<Entry[]>(path+'messages?before='+first.seq,token);
   setOlder(page.length===100);follow.current=false;setMessages(prev=>merge(prev,page));}
  catch(e){fail(errorText(e));}finally{pageBusy(false);}
 }
 return <section className="chat"><header><div><span className="caption">Salon privé</span><h1>{room.name}</h1></div>
 <span role="status" className="connection">{status}</span>
 {room.owner&&<button className="quiet" onClick={async()=>{try{inviteCode((await api<{code:string}>(path+'invite',token,{})).code);}catch(e){fail(errorText(e));}}}>Inviter</button>}</header>
 {code&&<div className="invite"><label>Invitation à usage unique · 24 h<input readOnly value={code} onFocus={e=>e.target.select()}/></label><button className="quiet" onClick={()=>inviteCode('')}>Fermer</button></div>}
 <CallPanel path={path} token={token}/>
 <div className="timeline" ref={log} onScroll={e=>{const el=e.currentTarget;follow.current=el.scrollHeight-el.scrollTop-el.clientHeight<60;}}>
 {older&&<button className="quiet" disabled={paging} onClick={previous}>Messages précédents</button>}
 {!messages.length&&<p className="muted">{loaded?'Ce salon attend son premier message.':'Chargement des messages…'}</p>}
 {messages.map(m=><article key={m.seq}><div className="avatar" aria-hidden="true">{m.username.slice(0,1).toUpperCase()}</div><div><b>{m.username}</b> <time title={new Date(m.created_ms).toLocaleString()}>{new Date(m.created_ms).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})}</time><p>{m.body}</p></div><button className="bookmark quiet" aria-label="Enregistrer dans les favoris" title="Enregistrer dans les favoris" onClick={()=>void bookmark(m.seq)}>{saved===m.seq?'✓':'☆'}</button></article>)}</div>
 {error&&<p role="alert">{error}</p>}<form className="composer" onSubmit={send}><label className="sr-only" htmlFor="draft">Message</label>
 <textarea id="draft" placeholder="Écrire un message…" rows={2} maxLength={4000} value={draft} disabled={sending} onChange={e=>setDraft(e.target.value)}
 onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();e.currentTarget.form?.requestSubmit();}}}/>
 <button disabled={!draft.trim()||sending}>Envoyer</button></form></section>;
}
function Workspace({token}:{token:string}){
 const end=session(s=>s.set),[selected,select]=useState(0),[mode,change]=useState(''),[error,fail]=useState(''),[busy,loading]=useState(false);
 const me=useQuery({queryKey:['me'],queryFn:()=>api<{username:string}>('session',token)});
 const rooms=useQuery({queryKey:['rooms'],queryFn:()=>api<Room[]>('rooms',token)});
 const current=rooms.data?.find(r=>r.id===selected)??rooms.data?.[0];
 async function manage(e:React.FormEvent<HTMLFormElement>){
  e.preventDefault();const value=String(new FormData(e.currentTarget).get('value'));loading(true);
  try{const r=await api<{id:number}>(mode==='create'?'rooms':'join',token,mode==='create'?{name:value}:{code:value});
   await rooms.refetch();select(r.id);change('');fail('');}catch(e){fail(errorText(e));}finally{loading(false);}
 }
 async function logout(){try{await api('session',token,undefined,'DELETE');client.clear();end('');}catch(e){fail(errorText(e));}}
 return <main className="shell"><aside><Brand/><h2>Mes salons</h2><nav aria-label="Salons">{rooms.data?.map(r=><button
 aria-current={current?.id===r.id?'page':undefined} className="room" key={r.id} onClick={()=>select(r.id)}><span aria-hidden="true">#</span>{r.name}</button>)}</nav>
 <div className="actions"><button className="quiet" onClick={()=>change('create')}>Créer un salon</button><button className="quiet" onClick={()=>change('join')}>Rejoindre</button></div>
 <Library token={token}/>
 {mode&&<form key={mode} onSubmit={manage}><label>{mode==='create'?'Nom du salon':'Code d’invitation'}<input name="value" required autoFocus maxLength={mode==='create'?80:64}/></label><button disabled={busy}>Valider</button><button type="button" className="quiet" onClick={()=>change('')}>Annuler</button></form>}
 <footer><span>{me.data?.username}</span><button className="quiet" onClick={logout}>Déconnexion</button></footer>
 {(error||me.error||rooms.error)&&<p role="alert">{error||errorText(me.error??rooms.error)}</p>}</aside>
 {current&&me.data?<Chat key={current.id} user={me.data.username} room={current} token={token}/>:<section className="empty"><h1>{rooms.isPending?'Chargement…':'Vos conversations'}</h1><p>Créez un salon ou rejoignez vos contacts avec une invitation.</p></section>}</main>;
}
function App(){const token=session(s=>s.token);return token?<Workspace token={token}/>:<Auth/>;}
createRoot(document.getElementById('root')!).render(<QueryClientProvider client={client}><App/></QueryClientProvider>);
