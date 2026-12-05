const OrbitVoice=(()=>{
  const el=id=>document.getElementById(id);
  let socket,channelId,stream,joining=false,generation=0;
  const peers=new Map();let iceTransportPolicy="all",iceServers=[],camera=null,cameraBusy=false,sourceKind=null,screenAudio=null;
  let reconnect=false, muted=false, held=false, statsTimer=null;
  function applyMic(){
    const track=stream?.getAudioTracks()[0];
    if(track)track.enabled=!muted&&(!el('voicePtt').checked||held);
  }
  function interrupted(){
    const resume=!!stream||joining||reconnect, wasMuted=muted;
    reset();reconnect=resume;muted=wasMuted;
    if(resume){buttons();status('Appel interrompu · reconnexion en attente')}
  }
  function restored(){if(reconnect&&channelId){reconnect=false;join()}}
  async function stats(peer){
    try{
      const report=await peer.pc.getStats();
      const result=summarizeCall(report,peer.sample);
      peer.sample=result.sample;peer.stats.textContent=result.details;
      peer.label.classList.toggle('speaking',result.speaking);
    }catch{peer.stats.textContent=''}
  }
  function deviceChoice(id){
    const value=el(id).value;
    return value?{deviceId:{exact:value}}:{};
  }
  async function listDevices(){
    if(!navigator.mediaDevices?.enumerateDevices)return;
    try{
      const devices=await navigator.mediaDevices.enumerateDevices();
      for(const [kind,id] of [['audioinput','voiceInput'],['videoinput','voiceVideoInput'],['audiooutput','voiceOutput']]){
        const select=el(id),previous=select.value;
        const options=devices.filter(item=>item.kind===kind&&item.deviceId&&item.deviceId!=='default');
        select.replaceChildren(new Option('Par défaut',''),...options.map((item,i)=>new Option(item.label||'Périphérique '+(i+1),item.deviceId)));
        if(options.some(item=>item.deviceId===previous))select.value=previous;
      }
    }catch{status('Liste des périphériques indisponible.')}
  }
  async function routeAudio(audio){
    if(typeof audio.setSinkId==='function')await audio.setSinkId(el('voiceOutput').value);
  }
  function send(data){const ws=socket();if(ws?.readyState!==WebSocket.OPEN)return false;ws.send(JSON.stringify(data));return true}
  function status(text){el('voiceStatus').textContent=text}
  let switching=null;
  async function switchDevice(kind){
    const mic=kind==='audio', select=el(mic?'voiceInput':'voiceVideoInput');
    const old=mic?stream?.getAudioTracks()[0]:sourceKind==='camera'&&camera;
    if(!old||switching)return;
    const session=generation,previous=old.getSettings().deviceId;
    switching=kind;buttons();
    let next;
    try{
      const constraints=mic?{audio:{...deviceChoice(select.id),echoCancellation:true,noiseSuppression:el('voiceNoise').checked}}:
        {video:{...deviceChoice(select.id),width:{ideal:640},height:{ideal:360},frameRate:{ideal:20}}};
      const capture=await navigator.mediaDevices.getUserMedia(constraints);
      next=capture.getTracks()[0];
      if(session!==generation){next.stop();return}
      if(mic){stream.removeTrack(old);stream.addTrack(next);applyMic()}else camera=next;
      const swaps=Array.from(peers.values(),peer=>{
        const sender=mic?peer.pc.getSenders().find(item=>item.track===old):peer.videoSender;
        return sender?.replaceTrack(next);
      });
      const results=await Promise.allSettled(swaps);
      if(session!==generation){old.stop();next.stop();return}
      if(results.some(item=>item.status==='rejected'))throw Error();
      old.onended=null;old.stop();
      next.onended=()=>{if(mic){reset();status('Microphone déconnecté.')}else if(camera===next)toggleCamera()};
      status(mic?'Microphone sélectionné':'Caméra sélectionnée');
    }catch{
      if(session===generation){
        if(next){
          if(mic){stream.removeTrack(next);stream.addTrack(old);applyMic()}else camera=old;
          const restore=[...peers.values()].flatMap(peer=>peer.pc.getSenders().filter(item=>item.track===next).map(item=>item.replaceTrack(old)));
          const results=await Promise.allSettled(restore);
          if(results.some(item=>item.status==='rejected')&&session===generation)reset();
        }
        select.value=[...select.options].some(item=>item.value===previous)?previous:'';
        status('Changement de périphérique impossible.');
      }
      next?.stop();
    }finally{if(session===generation){switching=null;buttons()}}
  }
  function buttons(){
    el('voiceInput').disabled=joining||!!switching;el('voiceVideoInput').disabled=cameraBusy||!!switching;
    el('voiceScreen').hidden=!stream||!navigator.mediaDevices?.getDisplayMedia;
    el('voiceScreen').textContent=camera&&sourceKind==='screen'?'Arrêter le partage':'Partager l’écran';
    el('voiceScreen').disabled=cameraBusy||!!switching||!!camera&&sourceKind!=='screen';
    el('voiceCamera').hidden=!stream;
    el('voiceCamera').disabled=cameraBusy||!!switching||!!camera&&sourceKind==='screen';
    el('voiceCamera').textContent=camera&&sourceKind==='camera'?'Arrêter la caméra':'Caméra';
    el('voiceBar').hidden=!channelId;el('voiceStage').hidden=!stream||!document.fullscreenEnabled;
    el('voiceJoin').hidden=!!stream;el('voiceJoin').disabled=joining;
    el('voiceLeave').hidden=!stream&&!reconnect&&!joining;el('voiceMute').hidden=!stream;
    el('voiceMute').textContent=!muted?'Couper le micro':'Activer le micro';
  }
  function remove(id){const peer=peers.get(id);if(!peer)return;peers.delete(id);clearTimeout(peer.retryTimer);peer.pc.close();peer.audio.srcObject=null;peer.system.srcObject=null;peer.video.srcObject=null;peer.label.remove()}
  function reset(){
    if(document.fullscreenElement===el('voiceBar'))document.exitFullscreen().catch(()=>{});
    clearInterval(statsTimer);statsTimer=null;reconnect=false;muted=false;held=false;generation++;switching=null;cameraBusy=false;camera?.stop();camera=null;screenAudio?.stop();screenAudio=null;
    if(stream)send({type:'voice-leave'});
    for(const id of peers.keys())remove(id);
    stream?.getTracks().forEach(track=>track.stop());stream=null;joining=false;buttons();status('Micro désactivé');
  }
  async function join(){
    if(joining||stream||!channelId)return;
    if(socket()?.readyState!==WebSocket.OPEN){status('Attends la reconnexion au serveur.');return}
    if(!navigator.mediaDevices?.getUserMedia){status('Le micro nécessite l’application locale ou un accès HTTPS.');return}
    const current=++generation;joining=true;buttons();status('Autorisation du microphone…');
    try{
      const settings=await fetch('/api/ice');if(!settings.ok)throw Error();
      const config=await settings.json();if(generation!==current)return;iceServers=config.iceServers;iceTransportPolicy=config.iceTransportPolicy||"all";
      const mic=await navigator.mediaDevices.getUserMedia({audio:{...deviceChoice('voiceInput'),echoCancellation:true,noiseSuppression:el('voiceNoise').checked}});
      if(generation!==current){mic.getTracks().forEach(track=>track.stop());return}
      stream=mic;listDevices();applyMic();stream.getAudioTracks()[0].onended=()=>{reset();status('Microphone déconnecté.')};
      if(!send({type:'voice-join',channelId}))throw Error();
      buttons();status('Connexion au vocal…');
    }catch(error){if(generation===current){reset();status(error.name==='NotAllowedError'?'Accès au microphone refusé.':'Microphone ou connexion indisponible.')}}
  }
  async function toggleCamera(kind='camera'){
    if(!stream||cameraBusy)return;
    const version=generation;
    cameraBusy=true;buttons();
    try{
      if(camera){camera.stop();camera=null;screenAudio?.stop();screenAudio=null}
      else{
        const capture=kind==='screen'?await navigator.mediaDevices.getDisplayMedia({video:true,audio:true}):await navigator.mediaDevices.getUserMedia({video:{...deviceChoice('voiceVideoInput'),width:{ideal:640},height:{ideal:360},frameRate:{ideal:20}},audio:false});
        const track=capture.getVideoTracks()[0];
        if(version!==generation){capture.getTracks().forEach(item=>item.stop());return}
        screenAudio=capture.getAudioTracks()[0]||null;
        sourceKind=kind;camera=track;track.onended=()=>{if(camera===track)toggleCamera()};
      }
      await Promise.all([...peers.values()].flatMap(peer=>[peer.videoSender?.replaceTrack(camera),peer.screenSender?.replaceTrack(screenAudio)]));
      if(version===generation)send({type:'voice-camera',enabled:!!camera});
    }catch(error){if(version===generation){camera?.stop();camera=null;screenAudio?.stop();screenAudio=null;send({type:'voice-camera',enabled:false});status('Caméra indisponible. Vérifie le périphérique et son autorisation.')}}
    finally{if(version===generation){cameraBusy=false;buttons()}}
  }
  function participant(member,offerer=false){
    if(peers.has(member.id))return peers.get(member.id);
    const pc=new RTCPeerConnection({iceServers,iceTransportPolicy}),audio=document.createElement('audio'),label=document.createElement('span');
    label.textContent=member.name;el('voicePeers').append(label);audio.autoplay=true;label.append(audio);routeAudio(audio).catch(()=>status('Sortie audio indisponible.'));
    const volume=document.createElement('input');volume.type='range';volume.min=0;volume.max=100;volume.value=100;volume.setAttribute('aria-label','Volume de '+member.name);volume.oninput=()=>{audio.volume=Number(volume.value)/100};label.append(volume);
    const video=document.createElement('video');video.autoplay=true;video.playsInline=true;video.muted=true;video.controls=true;video.hidden=!member.camera;label.append(video);
    const system=document.createElement('audio');system.autoplay=true;label.append(system);routeAudio(system).catch(()=>status('Sortie audio indisponible.'));volume.oninput=()=>{audio.volume=system.volume=Number(volume.value)/100};
    const peer={pc,audio,system,label,video,pending:[],chain:Promise.resolve()};peer.stats=document.createElement('small');peer.stats.setAttribute('aria-label','Statistiques réseau');label.append(peer.stats);peers.set(member.id,peer);
    for(const track of stream.getTracks())pc.addTrack(track,stream);
    if(offerer){peer.videoSender=pc.addTransceiver(camera||'video',{direction:'sendrecv'}).sender;peer.screenSender=pc.addTransceiver(screenAudio||'audio',{direction:'sendrecv'}).sender}
    pc.onicecandidate=event=>{if(event.candidate)send({type:'voice-signal',to:member.id,signal:event.candidate.toJSON()})};
    pc.ontrack=event=>{if(event.track.kind==='video'){video.srcObject=new MediaStream([event.track]);return}const audioSlots=pc.getTransceivers().filter(slot=>slot.receiver.track.kind==='audio');
      const output=event.transceiver===audioSlots[1]?system:audio;
      output.srcObject=new MediaStream([event.track]);output.play().catch(()=>status('Lecture audio bloquée par le navigateur.'))};
    const restart=async()=>{
      peer.retryTimer=null;
      if(peers.get(member.id)!==peer||!offerer||!['disconnected','failed'].includes(pc.iceConnectionState))return;
      peer.attempts=(peer.attempts||0)+1;
      try{
        if(pc.signalingState==='stable')await description(pc,member.id,'offer',true);
      }catch{status('Nouvelle tentative de connexion audio…')}
      if(peers.get(member.id)!==peer)return;
      if(peer.attempts<4)peer.retryTimer=setTimeout(restart,4000*peer.attempts);
      else if(pc.iceConnectionState==='failed')status('Relais audio inaccessible. Quitte puis rejoins le vocal.');
    };
    pc.oniceconnectionstatechange=()=>{
      if(!offerer)return;
      if(['connected','completed'].includes(pc.iceConnectionState)){clearTimeout(peer.retryTimer);peer.retryTimer=null;peer.attempts=0}
      else if(['disconnected','failed'].includes(pc.iceConnectionState)&&!peer.retryTimer){
        peer.retryTimer=setTimeout(restart,pc.iceConnectionState==='failed'?100:2200);
      }
    };
    pc.onconnectionstatechange=()=>{if(peers.get(member.id)===peer)label.firstChild.textContent=member.name+' · '+({connected:'en ligne',failed:'échec réseau',disconnected:'interrompu'}[pc.connectionState]||'connexion')};
    return peer;
  }
  async function description(pc,to,type,iceRestart=false){
    const desc=type==='offer'?await pc.createOffer({iceRestart}):await pc.createAnswer();
    await pc.setLocalDescription(desc);send({type:'voice-signal',to,signal:desc});
  }
  async function receive(data){
    if(!stream)return;
    const current=generation;
    try{
      if(data.type==='voice-denied'){reset();status(data.error);return}
      if(data.type==='voice-left'){remove(data.id);return}
      if(data.type==='voice-camera'){const peer=peers.get(data.id);if(peer)peer.video.hidden=!data.enabled;return}
      if(data.type==='voice-member'){participant(data.peer);return}
      if(data.type==='voice-ready'&&data.channelId===channelId){
        joining=false;clearInterval(statsTimer);statsTimer=setInterval(()=>{if(!document.hidden)for(const peer of peers.values())stats(peer)},3000);buttons();status(muted?'Micro coupé':'Micro connecté');
        await Promise.all(data.peers.map(member=>description(participant(member,true).pc,member.id,'offer')));
      }
      if(data.type==='voice-signal'){
        const peer=peers.get(data.from);if(!peer)return;
        peer.chain=peer.chain.catch(()=>{}).then(async()=>{
          const {pc,pending}=peer,signal=data.signal;
          if(signal.type==='offer'||signal.type==='answer'){
            await pc.setRemoteDescription(signal);
            for(const candidate of pending.splice(0))await pc.addIceCandidate(candidate);
            if(signal.type==='offer'){
              const sharing=pc.getTransceivers().filter(slot=>slot.receiver.track.kind==='audio')[1];
              if(sharing){sharing.direction='sendrecv';peer.screenSender=sharing.sender;await sharing.sender.replaceTrack(screenAudio)}
              const video=pc.getTransceivers().find(item=>item.receiver.track.kind==='video');
              if(video){video.direction='sendrecv';peer.videoSender=video.sender;await video.sender.replaceTrack(camera)}
              await description(pc,data.from,'answer');
            }
          }else if(pc.remoteDescription)await pc.addIceCandidate(signal);else pending.push(signal);
        });await peer.chain;
      }
    }catch{if(generation===current)status('Connexion audio interrompue. Quitte puis rejoins le vocal.')}
  }
  function init(getSocket){
    el('voiceOutputLabel').hidden=typeof HTMLMediaElement.prototype.setSinkId!=='function';
    el('callOptions').ontoggle=()=>{if(el('callOptions').open)listDevices()};
    navigator.mediaDevices?.addEventListener('devicechange',listDevices);
    el('voiceOutput').onchange=()=>Promise.all([...peers.values()].flatMap(peer=>[routeAudio(peer.audio),routeAudio(peer.system)])).catch(()=>status('Impossible de sélectionner cette sortie.'));
    el('voiceInput').onchange=()=>switchDevice('audio');
    el('voiceVideoInput').onchange=()=>switchDevice('video');
    const release=()=>{held=false;applyMic()};
    el('voicePtt').onchange=release;
    document.addEventListener('keydown',event=>{
      if(event.code==='ControlRight'&&stream&&el('voicePtt').checked){event.preventDefault();held=true;applyMic()}
    });
    document.addEventListener('keyup',event=>{if(event.code==='ControlRight')release()});
    window.addEventListener('blur',release);
    document.addEventListener('visibilitychange',()=>{if(document.hidden)release()});
    el('voiceNoise').onchange=async()=>{const track=stream?.getAudioTracks()[0];if(!track)return;
      try{await track.applyConstraints({echoCancellation:true,noiseSuppression:el('voiceNoise').checked})}
      catch{el('voiceNoise').checked=!!track.getSettings().noiseSuppression;status('Réglage audio indisponible sur ce périphérique.')}
    };
    el('voiceScreen').onclick=()=>toggleCamera('screen');
    el('voiceCamera').onclick=()=>toggleCamera('camera');
    document.addEventListener('fullscreenchange',()=>el('voiceStage').setAttribute('aria-pressed',String(document.fullscreenElement===el('voiceBar'))));
    el('voiceStage').onclick=async()=>{try{if(document.fullscreenElement===el('voiceBar'))await document.exitFullscreen();else await el('voiceBar').requestFullscreen()}catch{status('La vue plein écran est indisponible.')}};
    socket=getSocket;buttons();el('voiceJoin').onclick=join;el('voiceLeave').onclick=reset;
    el('voiceMute').onclick=()=>{const track=stream?.getAudioTracks()[0];if(track){muted=!muted;applyMic();buttons();status(!muted?'Micro connecté':'Micro coupé')}};
  }
  function select(id){if(id!==channelId){reset();channelId=id;buttons()}}
  return {init,select,reset,receive,interrupted,restored};
})();
