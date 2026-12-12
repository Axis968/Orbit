export type Room={id:number,name:string,owner:boolean};
export type Entry={seq:number,username:string,body:string,created_ms:number};
export const host=/^(tauri\.localhost|localhost)$/.test(location.hostname) && (location.protocol==='tauri:' || location.hostname==='tauri.localhost') ? 'http://127.0.0.1:7404' : location.origin;
export function api(path:string,token:string,body:undefined,method:'DELETE'):Promise<void>;
export function api<T>(path:string,token:string,body?:object,method?:string):Promise<T>;
export async function api<T>(path:string,token:string,body?:object,method?:string):Promise<T|void>{
  const response=await fetch(host+'/api/'+path,{method:method??(body?'POST':'GET'),headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
  if(!response.ok){const result=await response.json().catch(()=>({})); throw new Error(result.error??('Erreur HTTP '+response.status));}
  return response.status===204?undefined:response.json();
}
