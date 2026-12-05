export const historyMigration={version:15,apply(db){
  db.exec('CREATE INDEX history_channel_cursor ON messages(channel_id,created_at,id); CREATE INDEX history_dm_cursor ON messages(conversation_id,created_at,id)');
}};
export function messageHistory(db,room,isDirect,params){
  const column=isDirect?'conversation_id':'channel_id';
  const direction=params.get('direction'), cursor=params.get('cursor'), time=Number(params.get('time'));
  if(direction&&(!['before','after'].includes(direction)||!cursor||cursor.length>128||!params.has('time')||!Number.isSafeInteger(time))){
    throw Object.assign(new Error('Position de lecture invalide.'),{status:400});
  }
  const newer=direction==='after',order=newer?'ASC':'DESC';
  const constraint=direction?' AND (created_at,id) '+(newer?'>':'<')+' (?,?)':'';
  const rows=db.prepare(`SELECT m.id,m.body,m.created_at AS createdAt,u.username,a.mime AS attachmentType
    FROM (SELECT id,body,user_id,created_at FROM messages WHERE ${column}=?${constraint}
      ORDER BY created_at ${order},id ${order} LIMIT 101) m JOIN users u ON u.id=m.user_id
      LEFT JOIN attachments a ON a.message_id=m.id ORDER BY m.created_at ${order},m.id ${order}`).all(room,...(direction?[time,cursor]:[]));
  const more=rows.length>100;
  if(more)rows.pop();
  return {messages:newer?rows:rows.reverse(),older:newer?true:more,newer:newer?more:!!direction};
}
