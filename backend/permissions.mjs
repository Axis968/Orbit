export function channelPermissions(db){
  const membership=db.prepare('SELECT c.id,c.name,c.server_id,c.kind,c.topic,c.private,m.role FROM channels c JOIN server_members m ON m.server_id=c.server_id WHERE c.id=? AND m.user_id=?');
  const roles=db.prepare(`SELECT r.permissions AS base,p.permissions AS override
    FROM member_custom_roles m JOIN server_roles r ON r.id=m.role_id AND r.server_id=m.server_id
    LEFT JOIN channel_role_permissions p ON p.role_id=m.role_id AND p.channel_id=?
    WHERE m.server_id=? AND m.user_id=? ORDER BY m.role_id`);
  function evaluate(userId,channelId,permission){
    const channel=membership.get(channelId,userId);
    if(!channel)return null;
    if(['owner','admin'].includes(channel.role))return channel;
    let visible=!channel.private;
    let allowed=!permission||permission==='send_messages';
    for(const row of roles.all(channelId,channel.server_id,userId)){
      const override=JSON.parse(row.override||'{}');
      if(override.view_channel===false)return null;
      if(override.view_channel===true)visible=true;
      if(permission){
        const value=override[permission]??JSON.parse(row.base)[permission];
        if(typeof value==='boolean')allowed=value;
      }
    }
    return visible&&allowed?channel:null;
  }
  return {canAccessChannel:(user,channel)=>evaluate(user,channel,null),hasChannelPermission:(user,channel,permission)=>!!evaluate(user,channel,permission)};
}
