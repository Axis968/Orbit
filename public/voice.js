const OrbitVoice=(()=>{
  const el=id=>document.getElementById(id);
  let socket,channelId,stream,joining=false,generation=0;
  const peers=new Map();let iceServers=[];
  function send(data){const ws=socket();if(ws?.readyState!==WebSocket.OPEN)return false;ws.send(JSON.stringify(data));return true}
  function status(text){el('voiceStatus').textContent=text}
  function buttons(){
    el('voiceBar').hidden=!channelId;
    el('voiceJoin').hidden=!!stream;el('voiceJoin').disabled=joining;
    el('voiceLeave').hidden=!stream;el('voiceMute').hidden=!stream;
    el('voiceMute').textContent=stream?.getAudioTracks()[0]?.enabled?'Couper le micro':'Activer le micro';
  }
  function remove(id){const peer=peers.get(id);if(!peer)return;peers.delete(id);peer.pc.close();peer.audio.srcObject=null;peer.label.remove()}
  function reset(){
    generation++;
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
      const config=await settings.json();if(generation!==current)return;iceServers=config.iceServers;
      const mic=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true}});
      if(generation!==current){mic.getTracks().forEach(track=>track.stop());return}
      stream=mic;stream.getAudioTracks()[0].onended=()=>{reset();status('Microphone déconnecté.')};
      if(!send({type:'voice-join',channelId}))throw Error();
      buttons();status('Connexion au vocal…');
    }catch(error){if(generation===current){reset();status(error.name==='NotAllowedError'?'Accès au microphone refusé.':'Microphone ou connexion indisponible.')}}
  }
  function participant(member){
    if(peers.has(member.id))return peers.get(member.id);
    const pc=new RTCPeerConnection({iceServers}),audio=document.createElement('audio'),label=document.createElement('span');
    label.textContent=member.name;el('voicePeers').append(label);audio.autoplay=true;label.append(audio);
    const volume=document.createElement('input');volume.type='range';volume.min=0;volume.max=100;volume.value=100;volume.setAttribute('aria-label','Volume de '+member.name);volume.oninput=()=>{audio.volume=Number(volume.value)/100};label.append(volume);
    const peer={pc,audio,label,pending:[],chain:Promise.resolve()};peers.set(member.id,peer);
    for(const track of stream.getTracks())pc.addTrack(track,stream);
    pc.onicecandidate=event=>{if(event.candidate)send({type:'voice-signal',to:member.id,signal:event.candidate.toJSON()})};
    pc.ontrack=event=>{audio.srcObject=event.streams[0];audio.play().catch(()=>status('Lecture audio bloquée par le navigateur.'))};
    pc.onconnectionstatechange=()=>{if(peers.get(member.id)===peer)label.firstChild.textContent=member.name+' · '+({connected:'en ligne',failed:'échec réseau',disconnected:'interrompu'}[pc.connectionState]||'connexion')};
    return peer;
  }
  async function description(pc,to,type){
    const desc=type==='offer'?await pc.createOffer():await pc.createAnswer();
    await pc.setLocalDescription(desc);send({type:'voice-signal',to,signal:desc});
  }
  async function receive(data){
    if(!stream)return;
    const current=generation;
    try{
      if(data.type==='voice-denied'){reset();status(data.error);return}
      if(data.type==='voice-left'){remove(data.id);return}
      if(data.type==='voice-member'){participant(data.peer);return}
      if(data.type==='voice-ready'&&data.channelId===channelId){
        joining=false;buttons();status('Micro connecté');
        await Promise.all(data.peers.map(member=>description(participant(member).pc,member.id,'offer')));
      }
      if(data.type==='voice-signal'){
        const peer=peers.get(data.from);if(!peer)return;
        peer.chain=peer.chain.then(async()=>{
          const {pc,pending}=peer,signal=data.signal;
          if(signal.type==='offer'||signal.type==='answer'){
            await pc.setRemoteDescription(signal);
            for(const candidate of pending.splice(0))await pc.addIceCandidate(candidate);
            if(signal.type==='offer')await description(pc,data.from,'answer');
          }else if(pc.remoteDescription)await pc.addIceCandidate(signal);else pending.push(signal);
        });await peer.chain;
      }
    }catch{if(generation===current)status('Connexion audio interrompue. Quitte puis rejoins le vocal.')}
  }
  function init(getSocket){
    socket=getSocket;buttons();el('voiceJoin').onclick=join;el('voiceLeave').onclick=reset;
    el('voiceMute').onclick=()=>{const track=stream?.getAudioTracks()[0];if(track){track.enabled=!track.enabled;buttons();status(track.enabled?'Micro connecté':'Micro coupé')}};
  }
  function select(id){if(id!==channelId){reset();channelId=id;buttons()}}
  return {init,select,reset,receive};
})();
