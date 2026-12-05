'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {createHash,createPublicKey,verify}=require('node:crypto');
const latest='https://github.com/Axis968/Orbit/releases/latest/download/';
const formats={win32:'.exe',linux:'.AppImage',darwin:'.zip'};
const stable=/^(0|[1-9]\d{0,6})\.(0|[1-9]\d{0,6})\.(0|[1-9]\d{0,6})$/;

function selectAsset(bytes,signature,pem,current,platform,arch){
  const key=createPublicKey(pem);
  if(key.asymmetricKeyType!=='ed25519'||!verify(null,bytes,key,signature))throw Error('Signature de mise à jour invalide.');
  const manifest=JSON.parse(bytes.toString('utf8'));
  const base=current.split('-')[0];
  if(!stable.test(manifest.version)||!stable.test(base)||!formats[platform])throw Error('Version ou plateforme invalide.');
  const parts=base.split('.').map(Number);
  const delta=manifest.version.split('.').map((n,i)=>Number(n)-parts[i]).find(n=>n!==0)||0;
  if(delta<0||(!delta&&base===current))return null;
  const asset=manifest.assets?.[platform+'-'+arch];
  if(!asset)return null;
  if(!/^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/.test(asset.name)||!asset.name.endsWith(formats[platform])||
    !Number.isSafeInteger(asset.bytes)||asset.bytes<1||asset.bytes>512*1024*1024||!/^[a-f0-9]{64}$/.test(asset.sha256))throw Error('Fichier de mise à jour invalide.');
  return {...asset,version:manifest.version,url:'https://github.com/Axis968/Orbit/releases/download/v'+manifest.version+'/'+asset.name};
}
async function bounded(response,limit,consume){
  if(!response.ok||!response.body)throw Error('Téléchargement impossible ('+response.status+').');
  let total=0;
  for await(const chunk of response.body){
    total+=chunk.length;
    if(total>limit)throw Error('Téléchargement trop volumineux.');
    await consume(chunk);
  }
  return total;
}
async function metadata(name,limit){
  const response=await fetch(latest+name,{signal:AbortSignal.timeout(15000)});
  const chunks=[];await bounded(response,limit,c=>chunks.push(c));return Buffer.concat(chunks);
}
async function saveVerified(response,asset,directory){
  const file=path.join(directory,asset.name),handle=await fs.open(file,'wx',0o700);
  let valid=false;
  try{
    const hash=createHash('sha256');
    const size=await bounded(response,asset.bytes,async chunk=>{hash.update(chunk);await handle.writeFile(chunk)});
    if(size!==asset.bytes||hash.digest('hex')!==asset.sha256)throw Error('Intégrité du paquet invalide.');
    await handle.sync();valid=true;
  }finally{await handle.close();if(!valid)await fs.unlink(file)}
  return file;
}
async function checkUpdates({app,dialog,shell,window}){
  let pem;
  try{pem=await fs.readFile(path.join(__dirname,'release-public.pem'))}catch(error){if(error.code==='ENOENT')return;throw error}
  const [bytes,sig]=await Promise.all([metadata('orbit-update.json',65536),metadata('orbit-update.sig',64)]);
  const asset=selectAsset(bytes,sig,pem,app.getVersion(),process.platform,process.arch);
  if(!asset||window.isDestroyed())return;
  const choice=await dialog.showMessageBox(window,{type:'question',message:'Orbit '+asset.version+' est disponible.',buttons:['Plus tard','Télécharger'],defaultId:0,cancelId:0});
  if(choice.response!==1)return;
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'orbit-update-'));
  let file;
  try{file=await saveVerified(await fetch(asset.url,{signal:AbortSignal.timeout(180000)}),asset,directory)}
  catch(error){await fs.rmdir(directory);throw error}
  if(window.isDestroyed())return;
  const open=process.platform==='win32';
  const launch=await dialog.showMessageBox(window,{message:'Paquet Orbit '+asset.version+' vérifié.',buttons:['Plus tard',open?'Ouvrir l’installateur':'Afficher le paquet'],detail:file,defaultId:0,cancelId:0});
  if(launch.response===1){
    if(open){const error=await shell.openPath(file);if(error)throw Error(error);app.quit()}
    else shell.showItemInFolder(file);
  }
}
module.exports={selectAsset,saveVerified,checkUpdates};
