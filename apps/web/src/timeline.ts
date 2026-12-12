import type {Entry} from './api';
export function merge(previous:Entry[],page:Entry[]):Entry[]{
  const index=new Map(previous.map(m=>[m.seq,m]));
  for(const item of page)index.set(item.seq,item);
  return [...index.values()].sort((a,b)=>a.seq-b.seq);
}
