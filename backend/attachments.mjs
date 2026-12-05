import {randomUUID} from 'node:crypto';
const maxBytes=4*1024*1024;
export const attachmentMigration={version:5,apply(db){
  db.exec('CREATE TABLE attachments(message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,mime TEXT NOT NULL,bytes BLOB NOT NULL)');
}};
export function mediaType(data){
  if(data.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')))return 'image/png';
  if(data.subarray(0,3).equals(Buffer.from('ffd8ff','hex')))return 'image/jpeg';
  if(['GIF87a','GIF89a'].includes(data.toString('ascii',0,6)))return 'image/gif';
  if(data.toString('ascii',0,4)==='RIFF'&&data.toString('ascii',8,12)==='WEBP')return 'image/webp';
  if(data.toString('ascii',4,8)==='ftyp'&&['isom','mp42','mp41','avc1'].includes(data.toString('ascii',8,12)))return 'video/mp4';
  if(data.subarray(0,4).equals(Buffer.from('1a45dfa3','hex'))&&data.subarray(4,128).includes(Buffer.from('webm')))return 'video/webm';
  return null;
}
export function attachmentRoutes({db,currentUser,json,canAccessChannel,hasChannelPermission,canAccessConversation,limited,sendToChannel,sendToConversation}){
  let pending=0;
  return async function(req,res,url){
    const fail=(code,error)=>json(res,code,{error});
    const user=currentUser(req);
    if(!user)return fail(401,'Connexion requise.');
    const readable=(channel,dm)=>channel?canAccessChannel(user.id,channel):canAccessConversation(user.id,dm);
    if(req.method==='GET'){
      const id=url.searchParams.get('id');
      const room=db.prepare('SELECT channel_id,conversation_id FROM messages WHERE id=?').get(id);
      if(!room||!readable(room.channel_id,room.conversation_id))return fail(404,'Fichier inaccessible.');
      const file=db.prepare('SELECT mime,bytes FROM attachments WHERE message_id=?').get(id);
      if(!file)return fail(404,'Fichier inaccessible.');
      res.writeHead(200,{'Content-Type':file.mime,'Cache-Control':'private, no-store','Content-Security-Policy':"sandbox; default-src 'none'",'Content-Length':file.bytes.byteLength});res.end(file.bytes);return;
    }
    if(req.method!=='POST')return fail(405,'Méthode indisponible.');
    const channelId=url.searchParams.get('channelId'),conversationId=url.searchParams.get('conversationId');
    const writable=()=>readable(channelId,conversationId)&&(!channelId||hasChannelPermission(user.id,channelId,'send_messages'));
    if(!!channelId===!!conversationId||!writable())return fail(403,'Envoi interdit.');
    const name=url.searchParams.get('name')?.trim();
    if(!name||name.length>120||/[\u0000-\u001f\\/]/u.test(name))return fail(400,'Nom de fichier invalide.');
    if(pending>=8||limited(req,'upload',12,60000))return fail(429,'Trop de transferts en cours.');
    if(Number(req.headers['content-length'])>maxBytes)return fail(413,'Maximum 4 Mio.');
    pending++;
    try{
      const chunks=[];let size=0;
      for await(const chunk of req){size+=chunk.length;if(size>maxBytes)return fail(413,'Maximum 4 Mio.');chunks.push(chunk)}
      const bytes=Buffer.concat(chunks),detected=mediaType(bytes);
      const attachmentType=detected==='video/webm'&&req.headers['content-type']?.split(';')[0]==='audio/webm'?'audio/webm':detected;
      if(!attachmentType)return fail(415,'Format de média non pris en charge.');
      if(currentUser(req)?.id!==user.id||!writable())return fail(403,'Envoi interdit.');
      const total=db.prepare('SELECT COALESCE(sum(length(a.bytes)),0) AS size FROM messages m JOIN attachments a ON a.message_id=m.id WHERE m.user_id=?').get(user.id).size;
      if(total+size>128*1024*1024)return fail(413,'Quota personnel de 128 Mio atteint.');
      const msg={id:randomUUID(),body:name,createdAt:Date.now(),username:user.username,channelId,conversationId,attachmentType};
      db.exec('BEGIN IMMEDIATE');
      try{
        db.prepare('INSERT INTO messages(id,channel,channel_id,conversation_id,user_id,body,created_at) VALUES(?,?,?,?,?,?,?)').run(msg.id,channelId||'dm:'+conversationId,channelId,conversationId,user.id,name,msg.createdAt);
        db.prepare('INSERT INTO attachments VALUES(?,?,?)').run(msg.id,attachmentType,bytes);
        db.exec('COMMIT');
      }catch(error){db.exec('ROLLBACK');throw error}
      if(channelId)sendToChannel(channelId,{type:'message',message:msg});else sendToConversation(conversationId,{type:'message',message:msg});
      return json(res,201,{message:msg});
    }finally{pending--}
  };
}
