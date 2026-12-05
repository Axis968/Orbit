export const sanctionMigration={version:14,apply(db){
  db.exec(`CREATE TABLE sanctions(server_id TEXT NOT NULL REFERENCES servers(id), user_id TEXT NOT NULL REFERENCES users(id), kind TEXT NOT NULL CHECK(kind IN ('kick','ban','timeout')), expires INTEGER, PRIMARY KEY(server_id,user_id))`);
}};
export function moderate(db,server,actor,data) {
  const {kind,username,reason,minutes}=data;
  if(!['kick','ban','timeout','lift'].includes(kind)||typeof username!=='string'||typeof reason!=='string'||!reason.trim()||reason.length>300)return [400,{error:'Membre, action et motif requis.'}];
  if(kind==='timeout'&&(!Number.isInteger(minutes)||minutes<1||minutes>40320))return [400,{error:'Durée autorisée de 1 minute à 28 jours.'}];
  const target=db.prepare('SELECT u.id,m.role FROM users u LEFT JOIN server_members m ON m.server_id=? AND m.user_id=u.id WHERE u.username=?').get(server,username);
  if(!target||target.id===actor.id||['owner','admin'].includes(target.role))return [403,{error:'Ce membre ne peut pas être sanctionné.'}];
  if(kind!=='lift'&&!target.role)return [404,{error:'Membre absent de la communauté.'}];
  db.exec('BEGIN IMMEDIATE');
  try{
    if(kind==='lift'){
      if(!db.prepare('DELETE FROM sanctions WHERE server_id=? AND user_id=?').run(server,target.id).changes){
        db.exec('ROLLBACK');return [404,{error:'Aucune sanction à lever.'}];
      }
    }else{
      db.prepare('INSERT OR REPLACE INTO sanctions VALUES(?,?,?,?)').run(server,target.id,kind,kind==='timeout'?Date.now()+minutes*60000:null);
      if(kind!=='timeout'){
        db.prepare('DELETE FROM member_custom_roles WHERE server_id=? AND user_id=?').run(server,target.id);
        db.prepare('DELETE FROM server_members WHERE server_id=? AND user_id=?').run(server,target.id);
      }
    }
    db.prepare('INSERT INTO audit_events(server_id,action,detail,created) VALUES(?,?,?,?)').run(server,kind,actor.username+' → '+username+' · '+reason.trim(),Date.now());
    db.exec('COMMIT');
  }catch(error){db.exec('ROLLBACK');throw error}
  return [200,{ok:true,userId:target.id}];
}
