import React,{useEffect,useRef,useState} from 'react';
import {Call,type Participant} from './call';
function Remote({person}:{person:Participant}){
 const ref=useRef<HTMLVideoElement>(null);
 useEffect(()=>{const el=ref.current!;el.srcObject=person.stream;return()=>{el.srcObject=null;};},[person.stream]);
 return <figure><video ref={ref} autoPlay playsInline controls aria-label={'Appel avec '+person.name}/><figcaption>{person.name} · {person.connected?'Connecté':'Connexion…'}</figcaption></figure>;
}
export function CallPanel({path,token}:{path:string,token:string}){
 const active=useRef<Call|null>(null),[joined,setJoined]=useState(false),[busy,setBusy]=useState(false),
 [peers,setPeers]=useState<Participant[]>([]),[status,setStatus]=useState(''),[error,fail]=useState(''),[muted,mute]=useState(false),
 [source,setSource]=useState<'camera'|'screen'|'off'>('off');
 useEffect(()=>()=>{active.current?.leave();active.current=null;},[]);
 async function join(){
  setBusy(true);fail('');const c=new Call(path,token,{status:setStatus,peers:setPeers,error:fail,sourceEnded:()=>setSource('off')});active.current=c;
  try{await c.start();if(active.current===c)setJoined(true);}catch(e){c.leave();active.current=null;fail(String(e));}finally{setBusy(false);}
 }
 function leave(){active.current?.leave();active.current=null;setJoined(false);mute(false);setSource('off');fail('');}
 async function video(next:'camera'|'screen'|'off'){setBusy(true);try{await active.current?.video(next);setSource(next);fail('');}
 catch(e){fail(String(e));}finally{setBusy(false);}}
 return <div className="callbar">{joined?<><span>{status}</span>
 <button className="quiet" aria-pressed={muted} onClick={()=>{active.current?.mute(!muted);mute(!muted);}}>{muted?'Réactiver le micro':'Couper le micro'}</button>
 <button disabled={busy} className="quiet" onClick={()=>video(source==='camera'?'off':'camera')}>{source==='camera'?'Arrêter la caméra':'Activer la caméra'}</button>
 <button className="quiet" disabled={busy} onClick={()=>video(source==='screen'?'off':'screen')}>{source==='screen'?'Arrêter le partage':'Partager un écran'}</button>
 <button className="quiet" onClick={leave}>Raccrocher</button>
 <div className="streams">{peers.map(p=><Remote key={p.id} person={p}/>)}</div></>:<button className="quiet" disabled={busy} onClick={join}>{busy?'Ouverture du micro…':'Rejoindre le vocal'}</button>}
 {error&&<p role="alert">{error}</p>}</div>;
}
