import {randomUUID} from 'node:crypto';
export const discussionMigration={version:8,apply(db){
 db.exec(`CREATE TABLE replies(id TEXT PRIMARY KEY,message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,author TEXT REFERENCES users(id),body TEXT NOT NULL,created INTEGER NOT NULL);
 CREATE INDEX replies_parent ON replies(message_id,created);
 CREATE TABLE reactions(message_id TEXT REFERENCES messages(id) ON DELETE CASCADE,user_id TEXT REFERENCES users(id) ON DELETE CASCADE,emoji TEXT NOT NULL,PRIMARY KEY(message_id,user_id,emoji));
 CREATE TABLE pins(message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE);`);
}};
export function discussions({db,currentUser,json,body,canAccessChannel,hasChannelPermission,canAccessConversation,limited,sendToChannel,sendToConversation}){
  return async function(req,res,url){
    const value=req.method==='POST'?await body(req):{};
    const user=currentUser(req);
    if(!user)return json(res,401,{error:'Connexion requise.'});
    const id=url.searchParams.get('id');
    if(!id&&req.method==='GET'){
      const channel=url.searchParams.get('channelId'),dm=url.searchParams.get('conversationId');
      if(!!channel===!!dm||!(channel?canAccessChannel(user.id,channel):canAccessConversation(user.id,dm)))return json(res,403,{error:'Accès refusé.'});
      const q=url.searchParams.get('q')||'',author=url.searchParams.get('author')||'',pins=url.searchParams.get('pins')==='1';
      const media=url.searchParams.get('media')||'';
      if(!['','image','video','audio','any'].includes(media))return json(res,400,{error:'Type de média invalide.'});
      const rows=db.prepare(`SELECT m.id,m.body,u.username,m.created_at AS createdAt FROM messages m JOIN users u ON u.id=m.user_id
      WHERE m.${channel?'channel_id':'conversation_id'}=? AND instr(lower(m.body),lower(?))>0 AND (?='' OR u.username=? COLLATE NOCASE)
      AND (?=0 OR EXISTS(SELECT 1 FROM pins p WHERE p.message_id=m.id))
      AND (?='' OR EXISTS(SELECT 1 FROM attachments a WHERE a.message_id=m.id AND (?='any' OR a.mime LIKE ?)))
      ORDER BY m.created_at DESC,m.id DESC LIMIT 100`).all(channel||dm,q,author,author,Number(pins),media,media,media+'/%');
      return json(res,200,{rows});
    }
    const message=db.prepare('SELECT channel_id AS channelId,conversation_id AS conversationId,body FROM messages WHERE id=?').get(id);
    if(!message||!(message.channelId?canAccessChannel(user.id,message.channelId):canAccessConversation(user.id,message.conversationId)))return json(res,404,{error:'Message inaccessible.'});
    const manage=!message.channelId||hasChannelPermission(user.id,message.channelId,'manage_messages');
    if(req.method==='GET'){
      const replies=db.prepare('SELECT r.body,u.username,r.created FROM replies r JOIN users u ON u.id=r.author WHERE r.message_id=? ORDER BY r.created DESC LIMIT 100').all(id).reverse();
      const reactions=db.prepare('SELECT emoji,count(*) AS total,max(user_id=?) AS mine FROM reactions WHERE message_id=? GROUP BY emoji').all(user.id,id);
      return json(res,200,{message:message.body,replies,reactions,manage,pinned:!!db.prepare('SELECT 1 FROM pins WHERE message_id=?').get(id)});
    }
    if(req.method!=='POST')return json(res,405,{error:'Méthode indisponible.'});
    if(message.channelId&&!hasChannelPermission(user.id,message.channelId,'send_messages'))return json(res,403,{error:'Écriture interdite.'});
    if(limited(req,'discussion',45,60000))return json(res,429,{error:'Trop de modifications.'});
    if(value.action==='reply'&&typeof value.text==='string'&&value.text.trim()&&value.text.length<=2000){
      db.prepare('INSERT INTO replies VALUES(?,?,?,?,?)').run(randomUUID(),id,user.id,value.text.trim(),Date.now());
    }else if(value.action==='react'&&['👍','❤️','🎉','👀','✅'].includes(value.emoji)&&typeof value.enabled==='boolean'){
      if(value.enabled)db.prepare('INSERT OR IGNORE INTO reactions VALUES(?,?,?)').run(id,user.id,value.emoji);
      else db.prepare('DELETE FROM reactions WHERE message_id=? AND user_id=? AND emoji=?').run(id,user.id,value.emoji);
    }else if(value.action==='pin'&&typeof value.enabled==='boolean'){
      if(!manage)return json(res,403,{error:'Gestion des messages requise.'});
      if(value.enabled)db.prepare('INSERT OR IGNORE INTO pins VALUES(?)').run(id);
      else db.prepare('DELETE FROM pins WHERE message_id=?').run(id);
    }else return json(res,400,{error:'Action invalide.'});
    const event={type:'discussion',id};
    if(message.channelId)sendToChannel(message.channelId,event);else sendToConversation(message.conversationId,event);
    return json(res,200,{ok:true});
  };
}
