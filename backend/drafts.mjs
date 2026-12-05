export const draftMigration={version:6,apply(db){
  db.exec('CREATE TABLE drafts(user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,room TEXT NOT NULL,body TEXT NOT NULL,PRIMARY KEY(user_id,room))');
}};
export function draftRoutes({db,currentUser,json,body,canAccessChannel,canAccessConversation}){
  return async function(req,res,url){
    const value=req.method==='PUT'?await body(req):{};
    const user=currentUser(req);
    if(!user)return json(res,401,{error:'Connexion requise.'});
    const channel=url.searchParams.get('channelId'),dm=url.searchParams.get('conversationId');
    if(!!channel===!!dm||!(channel?canAccessChannel(user.id,channel):canAccessConversation(user.id,dm)))return json(res,403,{error:'Conversation inaccessible.'});
    const room=channel?'channel:'+channel:'dm:'+dm;
    if(req.method==='GET')return json(res,200,{body:db.prepare('SELECT body FROM drafts WHERE user_id=? AND room=?').get(user.id,room)?.body||''});
    if(req.method!=='PUT')return json(res,405,{error:'Méthode indisponible.'});
    if(typeof value.body!=='string'||value.body.length>2000)return json(res,400,{error:'Brouillon invalide.'});
    if(value.body)db.prepare('INSERT INTO drafts VALUES(?,?,?) ON CONFLICT(user_id,room) DO UPDATE SET body=excluded.body').run(user.id,room,value.body);
    else db.prepare('DELETE FROM drafts WHERE user_id=? AND room=?').run(user.id,room);
    return json(res,200,{ok:true});
  };
}
