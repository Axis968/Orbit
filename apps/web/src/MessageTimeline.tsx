import React,{useEffect,useRef} from 'react';
import {useVirtualizer} from '@tanstack/react-virtual';
import type {Entry} from './api';

type Props={rows:Entry[],live:boolean,loaded:boolean,bookmark:(seq:number)=>void,saved:number|null};
export function MessageTimeline({rows,live,loaded,bookmark,saved}:Props){
 const area=useRef<HTMLDivElement>(null),follow=useRef(true);
 const list=useVirtualizer({
  count:rows.length,getScrollElement:()=>area.current,estimateSize:()=>70,overscan:5,
  getItemKey:index=>rows[index]!.seq
 });
 useEffect(()=>{
  if(!rows.length)return;
  if(live&&follow.current)list.scrollToIndex(rows.length-1,{align:'end'});
 },[live,rows,list]);
 return <div ref={area} className="timeline" onScroll={e=>{const el=e.currentTarget;follow.current=el.scrollHeight-el.scrollTop-el.clientHeight<80;}}>
 {!rows.length&&<p className="muted">{loaded?'Ce salon attend son premier message.':'Chargement des messages…'}</p>}
 <div style={{height:list.getTotalSize(),position:'relative'}}>{list.getVirtualItems().map(item=>{
 const m=rows[item.index]!;
 return <article key={item.key} ref={list.measureElement} data-index={item.index} style={{position:'absolute',top:0,left:0,width:'100%',transform:'translateY('+item.start+'px)'}}>
 <div className="avatar" aria-hidden="true">{m.username.slice(0,1).toUpperCase()}</div><div><b>{m.username}</b> <time title={new Date(m.created_ms).toLocaleString()}>{new Date(m.created_ms).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})}</time><p>{m.body}</p></div>
 <button className="bookmark quiet" aria-label="Enregistrer dans les favoris" title="Enregistrer dans les favoris" onClick={()=>bookmark(m.seq)}>{saved===m.seq?'✓':'☆'}</button></article>;
 })}</div></div>;
}

