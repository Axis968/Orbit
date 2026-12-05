import {scrypt} from 'node:crypto';
import {promisify} from 'node:util';
const derive=promisify(scrypt);
const options={N:32768,r:8,p:1,maxmem:64*1024*1024};
let active=0;
export async function passwordDigest(password,salt){
  if(active>=4)throw Object.assign(new Error('Authentification occupée. Réessaie dans un instant.'),{status:503});
  active++;
  try{return await derive(password,salt,64,options)}
  finally{active--}
}
