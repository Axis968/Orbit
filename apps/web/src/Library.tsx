import React,{useEffect,useRef,useState} from 'react';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {api} from './api';

type Hit={room:number,name:string,seq:number,username:string,body:string};
export function Library({token}:{token:string}){
 const dialog=useRef<HTMLDialogElement>(null),cache=useQueryClient();
 const [mode,setMode]=useState<'search'|'bookmarks'>('search'),[active,setActive]=useState(false);
 const [entry,type]=useState(''),[query,search]=useState(''),[page,move]=useState(0),[problem,fail]=useState('');
 function open(next:'search'|'bookmarks'){
  setMode(next);move(0);fail('');setActive(true);if(!dialog.current?.open)dialog.current?.showModal();
 }
 useEffect(()=>{
  function shortcut(e:KeyboardEvent){if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();open('search');}}
  window.addEventListener('keydown',shortcut);return()=>window.removeEventListener('keydown',shortcut);
 },[]);
 const key=['library',mode,query,page];
 const hits=useQuery({queryKey:key,enabled:active&&(mode==='bookmarks'||!!query),queryFn:()=>api<Hit[]>((mode==='bookmarks'?'bookmarks?':'search?q='+encodeURIComponent(query)+'&')+'offset='+page*50,token)});
 async function remove(hit:Hit){
  try{await api('bookmarks/'+hit.room+'/'+hit.seq,token,undefined,'DELETE');fail('');if(hits.data?.length===1&&page>0)move(page-1);await cache.invalidateQueries({queryKey:['library','bookmarks']});}
  catch(e){fail(String(e));}
 }
 return <div className="library"><button className="quiet" onClick={()=>open('search')}>Rechercher</button>
 <button className="quiet" onClick={()=>open('bookmarks')}>Favoris</button>
 <dialog ref={dialog} onClose={event=>{if(!event.currentTarget.open)setActive(false);}} aria-labelledby="library-title">
 <header><h2 id="library-title">{mode==='search'?'Rechercher des messages':'Messages favoris'}</h2><button className="quiet" onClick={()=>dialog.current?.close()}>Fermer</button></header>
 {mode==='search'&&<form onSubmit={e=>{e.preventDefault();search(entry.trim());move(0);}}><label>Texte à rechercher<input autoFocus maxLength={128} value={entry} onChange={e=>type(e.target.value)}/></label>
 <button disabled={!entry.trim()}>Lancer la recherche</button></form>}
 {(hits.error||problem)&&<p role="alert">{problem||String(hits.error)}</p>}
 {hits.isFetching&&<p>Chargement…</p>}{hits.data?.length===0&&<p>{mode==='search'?'Aucun résultat.':'Aucun favori enregistré.'}</p>}
 <ul>{hits.data?.map(hit=><li key={hit.room+'-'+hit.seq}><small>{hit.name} · {hit.username}</small><p>{hit.body}</p>
 {mode==='bookmarks'&&<button className="quiet" onClick={()=>void remove(hit)}>Retirer des favoris</button>}</li>)}</ul>
 {page>0&&<button className="quiet" onClick={()=>move(page-1)}>Page précédente</button>}
 {hits.data?.length===50&&<button className="quiet" onClick={()=>move(page+1)}>Page suivante</button>}
 </dialog></div>;
}

