import {createHash,createPrivateKey,sign} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {basename,join} from 'node:path';
import updates from '../desktop/updates.cjs';
const [version,output,...entries]=process.argv.slice(2);
if(!output||!entries.length||!process.env.ORBIT_SIGNING_KEY_FILE)throw Error('Usage: node scripts/sign-update.mjs VERSION OUTPUT win32-x64=INSTALLER [linux-x64=APPIMAGE darwin-arm64=ZIP]. Set ORBIT_SIGNING_KEY_FILE.');
const pem=await readFile(new URL('../desktop/release-public.pem',import.meta.url));
const key=createPrivateKey(await readFile(process.env.ORBIT_SIGNING_KEY_FILE));
const assets={};
for(const entry of entries){
  const match=/^(win32-x64|linux-x64|darwin-arm64)=(.+)$/.exec(entry);
  if(!match||assets[match[1]])throw Error('Invalid or duplicate platform');
  const hash=createHash('sha256');let bytes=0;
  for await(const chunk of createReadStream(match[2])){bytes+=chunk.length;hash.update(chunk)}
  assets[match[1]]={name:basename(match[2]),bytes,sha256:hash.digest('hex')};
}
const bytes=Buffer.from(JSON.stringify({version,assets}));
const signature=sign(null,bytes,key);
for(const id of Object.keys(assets)){
  const [platform,arch]=id.split('-');
  if(!updates.selectAsset(bytes,signature,pem,'0.0.0-dev',platform,arch))throw Error('Invalid release asset');
}
await mkdir(output,{recursive:true});
await writeFile(join(output,'orbit-update.json'),bytes,{flag:'wx'});
await writeFile(join(output,'orbit-update.sig'),signature,{flag:'wx'});
