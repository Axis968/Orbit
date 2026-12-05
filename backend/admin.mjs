import {moderate} from './sanctions.mjs';
export const adminMigration={version:11,apply(db){
 db.exec(`CREATE TABLE audit_events(id INTEGER PRIMARY KEY,server_id TEXT REFERENCES servers(id) ON DELETE CASCADE,action TEXT NOT NULL,detail TEXT NOT NULL,created INTEGER NOT NULL);
 CREATE INDEX audit_by_server ON audit_events(server_id,id DESC);
 CREATE TABLE member_reports(id INTEGER PRIMARY KEY,server_id TEXT REFERENCES servers(id) ON DELETE CASCADE,reporter TEXT REFERENCES users(id),subject TEXT REFERENCES users(id),reason TEXT NOT NULL,closed INTEGER NOT NULL DEFAULT 0);
 CREATE INDEX reports_by_server ON member_reports(server_id,closed,id DESC);`);
 for(const [table,event,detail] of [['server_roles','Rôle créé','NEW.name'],['member_custom_roles','Rôle attribué','(SELECT username FROM users WHERE id=NEW.user_id)'],['channels','Salon créé','NEW.name'],['server_invites','Invitation créée',"'Durée limitée'"]]){
   db.exec(`CREATE TRIGGER audit_${table} AFTER INSERT ON ${table} BEGIN INSERT INTO audit_events(server_id,action,detail,created) VALUES(NEW.server_id,'${event}',${detail},unixepoch()*1000); END`);
 }
 db.exec(`CREATE TRIGGER audit_report AFTER INSERT ON member_reports BEGIN INSERT INTO audit_events(server_id,action,detail,created) VALUES(NEW.server_id,'Signalement reçu','#'||NEW.id,unixepoch()*1000); END;
 CREATE TRIGGER audit_resolution AFTER UPDATE OF closed ON member_reports WHEN NEW.closed<>OLD.closed BEGIN INSERT INTO audit_events(server_id,action,detail,created) VALUES(NEW.server_id,'Signalement traité','#'||NEW.id,unixepoch()*1000); END`);
}};
export function adminRoutes({db,currentUser,json,body,limited,canManageServer,onSanction}){
 return async(req,res,url)=>{
   const data=req.method==='POST'?await body(req):{};
   const server=url.searchParams.get('server'),user=currentUser(req);
   if(!user)return json(res,401,{error:'Connexion requise.'});
   const member=db.prepare('SELECT role FROM server_members WHERE server_id=? AND user_id=?').get(server,user.id);
   if(!member)return json(res,403,{error:'Accès refusé.'});
   if(req.method==='POST'&&data.action==='report'){
     const target=typeof data.username==='string'&&db.prepare('SELECT u.id FROM users u JOIN server_members m ON m.user_id=u.id WHERE m.server_id=? AND u.username=?').get(server,data.username);
     if(!target||target.id===user.id||typeof data.reason!=='string'||!data.reason.trim()||data.reason.length>500)return json(res,400,{error:'Signalement invalide.'});
     if(limited(req,'report',6,60000))return json(res,429,{error:'Trop de signalements.'});
     db.prepare('INSERT INTO member_reports(server_id,reporter,subject,reason) VALUES(?,?,?,?)').run(server,user.id,target.id,data.reason.trim());
     return json(res,201,{ok:true});
   }
   if(!canManageServer(user.id,server))return json(res,403,{error:'Administration requise.'});
   if(req.method==='POST'&&data.action==='moderate'){
     const [status,result]=moderate(db,server,user,data);
     if(status===200)onSanction(result.userId);
     return json(res,status,result);
   }
   if(req.method==='POST'&&data.action==='resolve'&&Number.isSafeInteger(data.id)){
     const changed=db.prepare('UPDATE member_reports SET closed=1 WHERE server_id=? AND id=? AND closed=0').run(server,data.id);
     return changed.changes?json(res,200,{ok:true}):json(res,404,{error:'Signalement indisponible.'});
   }
   if(req.method!=='GET')return json(res,400,{error:'Action inconnue.'});
   const query=(url.searchParams.get('q')||'').slice(0,100);
   const audit=db.prepare("SELECT action,detail,created FROM audit_events WHERE server_id=? AND instr(lower(action||' '||detail),lower(?))>0 ORDER BY id DESC LIMIT 50").all(server,query);
   const reports=db.prepare('SELECT r.id,u.username,r.reason FROM member_reports r JOIN users u ON u.id=r.subject WHERE r.server_id=? AND closed=0 ORDER BY r.id LIMIT 50').all(server);
   return json(res,200,{audit,reports});
 };
}
