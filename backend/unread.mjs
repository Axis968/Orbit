export const unreadMigration={version:16,apply(db){
  db.exec(`CREATE TABLE message_order(seq INTEGER PRIMARY KEY AUTOINCREMENT,message TEXT UNIQUE NOT NULL REFERENCES messages(id) ON DELETE CASCADE);
    INSERT INTO message_order(message) SELECT id FROM messages ORDER BY created_at,rowid;
    CREATE TRIGGER order_message AFTER INSERT ON messages BEGIN INSERT INTO message_order(message) VALUES(NEW.id); END;
    CREATE TABLE room_reads(user TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,room TEXT NOT NULL,seen INTEGER NOT NULL,PRIMARY KEY(user,room));`);
}};
export function unreadRoutes({db,currentUser,json,body,canAccessChannel,canAccessConversation,sendToUser}){
  const advance=db.prepare('INSERT INTO room_reads VALUES(?,?,?) ON CONFLICT(user,room) DO UPDATE SET seen=excluded.seen WHERE seen<excluded.seen');
  const counts={},markers={};
  for(const [kind,column] of [['channel','channel_id'],['conversation','conversation_id']]){
    counts[kind]=db.prepare(`SELECT count(*) AS n FROM messages m JOIN message_order o ON o.message=m.id WHERE m.${column}=? AND m.user_id<>? AND m.created_at>=? AND o.seq>?`);
    markers[kind]=db.prepare(`SELECT o.seq FROM message_order o JOIN messages m ON m.id=o.message WHERE m.${column}=? AND m.id=?`);
  }
  return async(req,res)=>{
    const data=req.method==='PUT'?await body(req):{},user=currentUser(req);
    if(!user)return json(res,401,{error:'Connexion requise.'});
    const access=(kind,id)=>kind==='channel'?canAccessChannel(user.id,id):canAccessConversation(user.id,id);
    if(req.method==='PUT'){
      const kind=data.channelId?'channel':'conversation',id=data.channelId||data.conversationId;
      if(typeof id!=='string'||typeof data.last!=='string'||!access(kind,id))return json(res,403,{error:'Conversation inaccessible.'});
      const marker=markers[kind].get(id,data.last);
      if(!marker)return json(res,404,{error:'Message inaccessible.'});
      if(advance.run(user.id,kind+':'+id,marker.seq).changes)sendToUser(user.id,{type:'unread-changed'});
      return json(res,200,{ok:true});
    }
    if(req.method!=='GET')return json(res,405,{error:'Méthode interdite.'});
    const rooms=db.prepare(`SELECT 'channel' AS kind,c.id,m.joined_at,coalesce(r.seen,0) AS seen FROM channels c JOIN server_members m ON m.server_id=c.server_id LEFT JOIN room_reads r ON r.user=m.user_id AND r.room='channel:'||c.id WHERE m.user_id=?
      UNION ALL SELECT 'conversation',m.conversation_id,m.joined_at,coalesce(r.seen,0) FROM conversation_members m LEFT JOIN room_reads r ON r.user=m.user_id AND r.room='conversation:'||m.conversation_id WHERE m.user_id=?`).all(user.id,user.id);
    const unread={};
    for(const {kind,id,joined_at,seen} of rooms){
      if(!access(kind,id))continue;
      const key=kind+':'+id, n=counts[kind].get(id,user.id,joined_at,seen).n;
      if(n)unread[key]=n;
    }
    return json(res,200,{unread});
  };
}
