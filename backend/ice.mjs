import {createHmac} from 'node:crypto';
import {isIP} from 'node:net';

function validateUri(uri, relay){
  const match=/^(stun|turn|turns):([a-z0-9.-]+|\[[0-9a-f:]+\])(?::(\d{1,5}))?(?:\?transport=(udp|tcp))?$/i.exec(uri);
  if(!match) return false;
  const [,scheme,host,port,transport]=match;
  const validHost=host.startsWith('[')?isIP(host.slice(1,-1))===6:host.length<=253&&host.split('.').every(label=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label));
  return validHost&&(!port||Number(port)>0&&Number(port)<=65535)&&(relay?/^turns?$/i.test(scheme):/^stun$/i.test(scheme)&&!transport)&&!(scheme.toLowerCase()==='turns'&&transport==='udp');
}

export function iceConfiguration(env,userId,time=Date.now()){
  const servers=[];
  if(env.ORBIT_STUN_URL){
    if(!validateUri(env.ORBIT_STUN_URL,false))throw Error('Adresse STUN incorrecte.');
    servers.push({urls:env.ORBIT_STUN_URL});
  }
  if(env.ORBIT_TURN_URL||env.ORBIT_TURN_SECRET){
    if(!env.ORBIT_TURN_URL||!env.ORBIT_TURN_SECRET||!validateUri(env.ORBIT_TURN_URL,true))throw Error('Configuration TURN incomplète ou incorrecte.');
    const username=Math.floor(time/1000+3600)+':'+userId;
    servers.push({urls:env.ORBIT_TURN_URL,username,credential:createHmac('sha1',env.ORBIT_TURN_SECRET).update(username).digest('base64')});
  }
  return servers;
}

export function icePolicy(env){
  const policy=env.ORBIT_ICE_POLICY||'all';
  if(!['all','relay'].includes(policy)||(policy==='relay'&&!env.ORBIT_TURN_URL))throw Error('La politique de relais nécessite un serveur TURN.');
  return policy;
}
