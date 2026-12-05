const {app,BrowserWindow,utilityProcess}=require('electron');
const {mkdtempSync}=require('node:fs');
const {join,resolve}=require('node:path');
const {tmpdir}=require('node:os');
const {once}=require('node:events');
const {setTimeout:delay}=require('node:timers/promises');
const folder=mkdtempSync(join(tmpdir(),'orbit-voice-'));
app.setPath('userData',folder);
for(const flag of ['use-fake-device-for-media-stream','use-fake-ui-for-media-stream'])app.commandLine.appendSwitch(flag);
app.commandLine.appendSwitch('autoplay-policy','no-user-gesture-required');
let service;
async function wait(win,expression){
  for(let i=0;i<120;i++){if(await win.webContents.executeJavaScript(expression))return;await delay(200)}
  throw Error('Timed out: '+expression+' / '+await win.webContents.executeJavaScript("document.getElementById('voiceStatus').textContent"));
}
async function client(url,name){
  const win=new BrowserWindow({show:false,webPreferences:{partition:name,backgroundThrottling:false}});
  require('../desktop/permissions.cjs').configurePermissions(win.webContents,new URL(url).origin);
  await win.loadURL(url);
  await win.webContents.executeJavaScript(`document.getElementById('authSwitch').click();
    document.getElementById('username').value=${JSON.stringify(name)};
    document.getElementById('password').value='Temporary-QA-password';
    document.getElementById('authSubmit').click()`);
  await wait(win,"document.getElementById('connectionState').classList.contains('connected')");
  await win.webContents.executeJavaScript("document.getElementById('voiceJoin').click()",true);
  await wait(win,"document.getElementById('voiceStatus').textContent==='Micro connecté'");
  return win;
}
app.whenReady().then(async()=>{
  service=utilityProcess.fork(resolve('server.mjs'),[],{env:{...process.env,PORT:'0',HOST:'127.0.0.1',NODE_ENV:'development',APP_DATA_DIR:folder}});
  const [ready]=await once(service,'message');
  const a=await client(ready.url,'VoiceAlice'),b=await client(ready.url,'VoiceBob');
  const third=await client(ready.url,'VoiceCleo');
  for(const win of [a,b,third]){
    await wait(win,"document.querySelectorAll('#voicePeers span').length===2 && Array.from(document.querySelectorAll('#voicePeers span')).every(row=>row.querySelector('audio')?.srcObject?.active)");
    await win.webContents.executeJavaScript(`window.groupContext=new AudioContext();window.groupMeters=Array.from(document.querySelectorAll('#voicePeers span')).map(row=>{
      const meter=groupContext.createAnalyser();groupContext.createMediaStreamSource(row.querySelector('audio').srcObject).connect(meter);return meter
    });groupContext.resume()`,true);
    await wait(win,"groupMeters.map(meter=>{const values=new Float32Array(meter.fftSize);meter.getFloatTimeDomainData(values);meter.heard ||= values.some(n=>Math.abs(n)>.002);return meter.heard}).every(Boolean)");
    await win.webContents.executeJavaScript("groupContext.close()");
  }
  await third.webContents.executeJavaScript("document.getElementById('voiceLeave').click()");
  third.destroy();await wait(a,"document.querySelectorAll('#voicePeers span').length===1");
  console.log('PASS Three simultaneous clients received PCM on six paths');
  if(process.platform==='linux'&&process.env.ORBIT_QA_RELAY_PID){
    const relayPid=Number(process.env.ORBIT_QA_RELAY_PID);
    if(!Number.isSafeInteger(relayPid)||relayPid<=1)throw Error('Invalid QA relay process');
    await b.webContents.executeJavaScript(`window.outageCtx=new AudioContext();window.outageMeter=outageCtx.createAnalyser();
      outageCtx.createMediaStreamSource(document.querySelector('#voicePeers audio').srcObject).connect(outageMeter);
      window.hasPCM=()=>{const samples=new Float32Array(outageMeter.fftSize);outageMeter.getFloatTimeDomainData(samples);return samples.some(n=>Math.abs(n)>.002)};
      outageCtx.resume()`,true);
    await wait(b,'hasPCM()');
    process.kill(relayPid,'SIGSTOP');
    try{
      await delay(12000);
      for(let sample=0;sample<4;sample++){
        if(await b.webContents.executeJavaScript('hasPCM()'))throw Error('Media continued while the only relay was suspended');
        await delay(100);
      }
    }finally{process.kill(relayPid,'SIGCONT')}
    await wait(b,'hasPCM()');
    await b.webContents.executeJavaScript('outageCtx.close()');
    console.log('PASS PCM resumed after a twelve-second relay outage without manual rejoin');
  }
  async function checkAudio(){
  for(const win of [a,b]){
    await wait(win,"document.querySelector('#voicePeers audio')?.srcObject?.getAudioTracks()[0]?.readyState==='live'");
    await win.webContents.executeJavaScript(`window.ctx=new AudioContext();window.meter=ctx.createAnalyser();
      ctx.createMediaStreamSource(document.querySelector('#voicePeers audio').srcObject).connect(meter);ctx.resume()`,true);
    await wait(win,"(()=>{const a=new Float32Array(meter.fftSize);meter.getFloatTimeDomainData(a);return a.some(n=>Math.abs(n)>0.002)})()");
  }
  await a.webContents.executeJavaScript("document.getElementById('voicePtt').click()");
  await wait(b,"(()=>{const a=new Float32Array(meter.fftSize);meter.getFloatTimeDomainData(a);return a.every(n=>Math.abs(n)<0.002)})()");
  await a.webContents.executeJavaScript("document.dispatchEvent(new KeyboardEvent('keydown',{code:'ControlRight'}))");
  await wait(b,"(()=>{const a=new Float32Array(meter.fftSize);meter.getFloatTimeDomainData(a);return a.some(n=>Math.abs(n)>0.002)})()");
  await a.webContents.executeJavaScript("document.dispatchEvent(new KeyboardEvent('keyup',{code:'ControlRight'}));document.getElementById('voicePtt').click()");
  for(const win of [a,b])await win.webContents.executeJavaScript("document.getElementById('voiceCamera').click()",true);
  for(const win of [a,b])await wait(win,"(()=>{const v=document.querySelector('#voicePeers video');return v&&!v.hidden&&v.videoWidth>0&&v.getVideoPlaybackQuality().totalVideoFrames>2})()");
  for(const [id,message] of [['voiceInput','Microphone sélectionné'],['voiceVideoInput','Caméra sélectionnée']]){
    await a.webContents.executeJavaScript(`(()=>{const s=document.getElementById('${id}');s.selectedIndex=s.selectedIndex===1?0:1;s.dispatchEvent(new Event('change'))})()`,true);
    await wait(a,"document.getElementById('voiceStatus').textContent==="+JSON.stringify(message));
  }
  await b.webContents.executeJavaScript("window.beforeSwapFrames=document.querySelector('#voicePeers video').getVideoPlaybackQuality().totalVideoFrames");
  await wait(b,"document.querySelector('#voicePeers video').getVideoPlaybackQuality().totalVideoFrames>beforeSwapFrames+2");
  await wait(b,"(()=>{const samples=new Float32Array(meter.fftSize);meter.getFloatTimeDomainData(samples);return samples.some(n=>Math.abs(n)>.002)})()");
  console.log('PASS switched live inputs with remote PCM and video continuity');
  await a.webContents.executeJavaScript("document.getElementById('voiceCamera').click()");
  await wait(b,"document.querySelector('#voicePeers video').hidden");
  console.log('PASS remote video frames decoded in both directions and camera stopped');
  await a.webContents.executeJavaScript("document.getElementById('voiceMute').click()");
  await wait(b,"(()=>{const a=new Float32Array(meter.fftSize);meter.getFloatTimeDomainData(a);return a.every(n=>Math.abs(n)<0.002)})()");
  await a.webContents.executeJavaScript("document.getElementById('voiceLeave').click()");
  await wait(b,"document.getElementById('voicePeers').childElementCount===0");
  await b.webContents.executeJavaScript("document.getElementById('voiceLeave').click()");
  for(const win of [a,b])await win.webContents.executeJavaScript("ctx.close()");
  }
  await a.webContents.executeJavaScript("window.beforeDisconnect=socket;socket.close()");
  await wait(a,"socket && socket!==window.beforeDisconnect && socket.readyState===WebSocket.OPEN");
  await wait(a,"document.getElementById('voiceStatus').textContent==='Micro connecté' && document.querySelector('#voicePeers audio')?.srcObject?.active");
  await a.webContents.executeJavaScript("document.getElementById('callOptions').open=true");
  await wait(a,"document.getElementById('voiceInput').options.length>1 && document.getElementById('voiceVideoInput').options.length>1");
  await checkAudio();
  const id=await a.webContents.executeJavaScript("request('/api/conversations',{usernames:['VoiceBob']}).then(result=>result.conversation.id)");
  for(const win of [a,b]){
    await win.webContents.executeJavaScript("loadConversations().then(()=>selectConversation(conversations.find(dm=>dm.id==="+JSON.stringify(id)+")))");
    await win.webContents.executeJavaScript("document.getElementById('voiceJoin').click()",true);
    await wait(win,"document.getElementById('voiceStatus').textContent==='Micro connecté'");
  }
  await checkAudio();
  await a.webContents.executeJavaScript("document.getElementById('messageText').value='Salut';document.getElementById('messageText').dispatchEvent(new Event('input'))");
  await wait(b,"!document.getElementById('typingState').hidden");
  await wait(b,"document.getElementById('typingState').hidden");
  await a.webContents.executeJavaScript("document.getElementById('recordClip').click()",true);
  await wait(a,"document.getElementById('recordClip').textContent==='Envoyer le vocal'");
  await new Promise(resolve=>setTimeout(resolve,950));
  await a.webContents.executeJavaScript("document.getElementById('recordClip').click()",true);
  await wait(b,"!!document.querySelector('.message audio.chat-media')");
  await b.webContents.executeJavaScript("document.querySelector('.message audio.chat-media').play()",true);
  await wait(b,"document.querySelector('.message audio.chat-media').currentTime>0.1");
  console.log('PASS Recorded WebM, private delivery and playback');
  const inspector=a.webContents.debugger;
  inspector.attach();
  try{
    await a.webContents.executeJavaScript(`window.qaTracks=[];
      const capture=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia=async (...args)=>{
        const media=await capture(...args);qaTracks.push(...media.getTracks());return media;
      };void 0;`);
    const samples=[];
    for(let cycle=0;cycle<6;cycle++){
      for(const win of [a,b])await win.webContents.executeJavaScript("document.getElementById('voiceJoin').click()",true);
      await wait(a,"document.querySelector('#voicePeers audio')?.srcObject?.active && qaTracks.length>0");
      for(const win of [a,b])await win.webContents.executeJavaScript("document.getElementById('voiceLeave').click()");
      await wait(a,"qaTracks.every(t=>t.readyState==='ended') && document.getElementById('voicePeers').childElementCount===0");
      await a.webContents.executeJavaScript("qaTracks.length=0;void 0");
      await inspector.sendCommand('HeapProfiler.collectGarbage');
      samples.push((await inspector.sendCommand('Runtime.getHeapUsage')).usedSize);
    }
    console.log('PASS Six call cycles released captured tracks and peer elements. Renderer JS heap after GC (bytes):',samples.join(', '));
    if(samples.at(-1)-samples[1]>8*1024*1024)throw Error('Renderer retained over 8 MiB across four measured call cycles');
  }finally{inspector.detach()}
  console.log('PASS Bidirectional PCM, mute and leave in channel and private conversation');
}).then(()=>{service?.kill();app.exit(0)},error=>{console.error(error);service?.kill();app.exit(1)});
