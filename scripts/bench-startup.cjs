const {app,BrowserWindow,utilityProcess}=require('electron');
const {mkdtemp,rm,writeFile}=require('node:fs/promises');
const {join,resolve}=require('node:path');
const {tmpdir}=require('node:os');
const {once}=require('node:events');
const {performance}=require('node:perf_hooks');

async function trial(root,profile,index){
  const started=performance.now();
  const server=utilityProcess.fork(join(root,'server.mjs'),[],{cwd:root,env:{
    ...process.env,PORT:'0',HOST:'127.0.0.1',APP_DATA_DIR:profile,NODE_ENV:'development'
  }});
  const stopped=once(server,'exit');
  let win;
  try{
    const [ready]=await once(server,'message',{signal:AbortSignal.timeout(20000)});
    const readyMs=performance.now()-started;
    win=new BrowserWindow({show:false,webPreferences:{partition:'trial-'+index,backgroundThrottling:false}});
    await win.loadURL(ready.url);
    const metrics=await win.webContents.executeJavaScript(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>{
      if(!document.getElementById('authSubmit'))return resolve(null);
      resolve({resources:performance.getEntriesByType('resource').length,bytes:performance.getEntriesByType('resource').reduce((n,r)=>n+r.encodedBodySize,0)})
    })))`);
    if(!metrics)throw Error('Authentication form missing');
    return {serverMs:readyMs,entryMs:performance.now()-started,...metrics};
  }finally{win?.destroy();server.kill();await stopped}
}
app.on('window-all-closed',()=>{});
app.whenReady().then(async()=>{
  const [base,candidate,output]=process.argv.slice(-3).map(value=>resolve(value));
  const {access}=require('node:fs/promises');
  for(const root of [base,candidate])await access(join(root,'server.mjs'));
  const folder=await mkdtemp(join(tmpdir(),'orbit-startup-'));
  const samples={baseline:[],candidate:[]};
  try{
    for(let i=0;i<6;i++)for(const key of (i%2?['candidate','baseline']:['baseline','candidate'])){
      const profile=await mkdtemp(join(folder,key));
      const data=await trial(key==='baseline'?base:candidate,profile,key+i);
      if(i)samples[key].push(data);
    }
    const medians={};
    for(const [name,rows] of Object.entries(samples)){
      medians[name]=Object.fromEntries(Object.keys(rows[0]).map(field=>[field,rows.map(r=>r[field]).sort((a,b)=>a-b)[2]]));
    }
    console.log(JSON.stringify(medians,null,2));
    await writeFile(output,JSON.stringify({platform:process.platform,electron:process.versions.electron,medians,samples},null,2));
  }finally{await rm(folder,{recursive:true,force:true})}
}).then(()=>app.exit(0),error=>{console.error(error);app.exit(1)});
