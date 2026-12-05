export function messageActions({db,currentUser,json,body,canAccessConversation,canAccessChannel,hasChannelPermission,sendToChannel,sendToConversation}) {
  return async function handle(req,res,path) {
    const match=/^\/api\/messages\/([a-zA-Z0-9-]+)$/.exec(path);
    if(!match||!['PATCH','DELETE'].includes(req.method))return false;
    const respond=(code,data)=>{json(res,code,data);return true};
    const user=currentUser(req);
    if(!user)return respond(401,{error:'Connexion requise.'});
    const data=await body(req);
    const message=db.prepare('SELECT user_id,channel_id,conversation_id,body FROM messages WHERE id=?').get(match[1]);
    if(!message||message.user_id!==user.id)return respond(404,{error:'Message inaccessible.'});
    const {channel_id:channelId,conversation_id:conversationId}=message;
    if(channelId?!canAccessChannel(user.id,channelId):!canAccessConversation(user.id,conversationId))return respond(403,{error:'Conversation inaccessible.'});
    const edit=req.method==='PATCH';
    if(edit&&channelId&&!hasChannelPermission(user.id,channelId,'send_messages'))return respond(403,{error:'Écriture interdite dans ce salon.'});
    if(data.previous!==message.body)return respond(409,{error:'Le message a changé. Rouvre son menu.'});
    if(edit){
      if(typeof data.body!=='string'||!data.body.trim()||data.body.trim().length>2000)return respond(400,{error:'Le texte doit contenir entre 1 et 2 000 caractères.'});
      db.prepare('UPDATE messages SET body=? WHERE id=?').run(data.body.trim(),match[1]);
    }else db.prepare('DELETE FROM messages WHERE id=?').run(match[1]);
    const event={type:'history-changed',message:{id:match[1],channelId,conversationId,deleted:!edit,...(edit?{body:data.body.trim()}:{})}};
    if(channelId)sendToChannel(channelId,event);else sendToConversation(conversationId,event);
    return respond(200,{ok:true,message:event.message});
  }
}
