import {host} from './api';

export type Participant={id:string,name:string,stream:MediaStream,connected:boolean};
type Hooks={status:(s:string)=>void, peers:(p:Participant[])=>void, error:(s:string)=>void, sourceEnded:()=>void};
type Signal={description?:RTCSessionDescriptionInit,candidate?:RTCIceCandidateInit};
type Peer={pc:RTCPeerConnection,view:Participant,queue:RTCIceCandidateInit[]};
export class Call {
 private socket?:WebSocket;
 private closed=false;
 private peers=new Map<string,Peer>();
 private ice:RTCConfiguration={};
 private reconnect?:ReturnType<typeof setTimeout>;
 private attempts=0;
 private mic?:MediaStreamTrack;
 private picture?:MediaStreamTrack;
 constructor(private path:string,private token:string,private hooks:Hooks){}
 async start(){
  const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}});
  if(this.closed){stream.getTracks().forEach(t=>t.stop());return;}
  this.mic=stream.getAudioTracks()[0];this.open();
 }
 private open(){
  this.hooks.status('Connexion vocale…');
  const ws=this.socket=new WebSocket(host.replace(/^http/,'ws')+'/api/'+this.path+'call');
  let chain=Promise.resolve();
  ws.onopen=()=>ws.send(this.token);
  ws.onmessage=e=>{chain=chain.then(async()=>{
   if(this.closed||this.socket!==ws)return;
   const packet=JSON.parse(e.data);
   if(packet.type==='ready'){
    this.ice=packet.ice;this.attempts=0;this.hooks.status('Salon vocal rejoint');
    for(const remote of packet.peers){
     const peer=this.get(remote.id,remote.name);
     for(const kind of ['audio','video'] as const){
      const tr=peer.pc.addTransceiver(kind,{direction:'sendrecv'});
      await tr.sender.replaceTrack(kind==='audio'?this.mic??null:this.picture??null);
     }
     await peer.pc.setLocalDescription(await peer.pc.createOffer());
     this.signal(remote.id,{description:peer.pc.localDescription!});
    }
   }else if(packet.type==='left'){this.drop(packet.id);}
   else if(packet.type==='signal'){
    const {pc,queue}=this.get(packet.from,packet.name),s:Signal=packet.signal;
    if(s.description){
     await pc.setRemoteDescription(s.description);
     if(s.description.type==='offer'){
      for(const tr of pc.getTransceivers()){
       tr.direction='sendrecv';
       await tr.sender.replaceTrack(tr.receiver.track.kind==='audio'?this.mic??null:this.picture??null);
      }
      await pc.setLocalDescription(await pc.createAnswer());this.signal(packet.from,{description:pc.localDescription!});
     }
     while(queue.length)await pc.addIceCandidate(queue.shift()!);
    }else if(s.candidate){
     if(pc.remoteDescription)await pc.addIceCandidate(s.candidate);else queue.push(s.candidate);
    }
   }
  }).catch((e:Error)=>{if(!this.closed){this.hooks.error(e.message);ws.close();}});};
  ws.onclose=()=>{
   if(this.closed||ws!==this.socket)return;
   this.clearPeers();
   if(++this.attempts>6){this.hooks.status('Connexion vocale interrompue');this.leave();return;}
   this.hooks.status('Reconnexion vocale…');
   this.reconnect=setTimeout(()=>{if(!this.closed)this.open();},Math.min(8000,400*2**this.attempts));
  };
 }
 private signal(id:string,signal:Signal){if(this.socket?.readyState===WebSocket.OPEN)this.socket.send(JSON.stringify({to:id,signal}));}
 private publish(){this.hooks.peers([...this.peers.values()].map(p=>({...p.view})));}
 private get(id:string,name:string):Peer{
  const existing=this.peers.get(id);if(existing)return existing;
  const pc=new RTCPeerConnection(this.ice);
  const peer:Peer={pc,view:{id,name,stream:new MediaStream(),connected:false},queue:[]};
  this.peers.set(id,peer);
  pc.onicecandidate=e=>{if(e.candidate)this.signal(id,{candidate:e.candidate.toJSON()});};
  pc.ontrack=e=>{peer.view.stream.addTrack(e.track);this.publish();};
  pc.onconnectionstatechange=()=>{
   peer.view.connected=pc.connectionState==='connected';this.publish();
   if(pc.connectionState==='failed')this.socket?.close();
  };
  this.publish();return peer;
 }
 private drop(id:string){const p=this.peers.get(id);if(p){p.pc.onconnectionstatechange=null;p.pc.close();this.peers.delete(id);this.publish();}}
 private clearPeers(){for(const id of this.peers.keys())this.drop(id);}
 mute(on:boolean){if(this.mic)this.mic.enabled=!on;}
 async video(source:'camera'|'screen'|'off'){
  let next:MediaStreamTrack|undefined;
  if(source!=='off'){
   const stream=source==='camera'?await navigator.mediaDevices.getUserMedia({video:true}):await navigator.mediaDevices.getDisplayMedia({video:true});
   next=stream.getVideoTracks()[0];
  }
  if(this.closed){next?.stop();return;}
  const old=this.picture;
  try{
   for(const {pc} of this.peers.values()){
    const tr=pc.getTransceivers().find(t=>t.receiver.track.kind==='video');
    if(tr)await tr.sender.replaceTrack(next??null);
   }
  }catch(e){next?.stop();throw e;}
  this.picture=next;if(old){old.onended=null;old.stop();}
  if(next)next.onended=()=>{void this.video('off').then(()=>this.hooks.sourceEnded()).catch((e:Error)=>this.hooks.error(e.message));};
 }
 leave(){
  this.closed=true;clearTimeout(this.reconnect);this.socket?.close();
  this.clearPeers();this.mic?.stop();this.picture?.stop();
 }
}
