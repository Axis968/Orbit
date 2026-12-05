export const contactsMigration={version:7,apply(db){
  db.exec(`CREATE TABLE friendships(a TEXT REFERENCES users(id) ON DELETE CASCADE,b TEXT REFERENCES users(id) ON DELETE CASCADE,requester TEXT NOT NULL,accepted INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(a,b),CHECK(a<b));
  CREATE INDEX friendships_b ON friendships(b);
  CREATE TABLE contact_preferences(user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,friends_only INTEGER NOT NULL DEFAULT 0);`);
}};
export const blockMigration={version:12,apply(db){db.exec('CREATE TABLE contact_blocks(owner TEXT REFERENCES users(id) ON DELETE CASCADE,target TEXT REFERENCES users(id) ON DELETE CASCADE,PRIMARY KEY(owner,target));CREATE INDEX blocks_target ON contact_blocks(target,owner)')}};
export function blocked(db,a,b){
 return !!db.prepare('SELECT 1 FROM contact_blocks WHERE (owner=? AND target=?) OR (owner=? AND target=?)').get(a,b,b,a);
}
export function acceptsInvite(db,from,to){
  if(!db.prepare('SELECT friends_only FROM contact_preferences WHERE user_id=?').get(to)?.friends_only)return true;
  return !!db.prepare('SELECT 1 FROM friendships WHERE a=? AND b=? AND accepted=1').get(...[from,to].sort());
}
export function contactRoutes({db,currentUser,json,body,limited,onBlock}){
  return async function(req,res){
    const value=req.method==='POST'?await body(req):{};
    const user=currentUser(req);
    if(!user)return json(res,401,{error:'Connexion requise.'});
    if(req.method==='GET'){
      const contacts=db.prepare(`SELECT u.username,f.accepted,f.requester=? AS outgoing FROM friendships f
      JOIN users u ON u.id=CASE WHEN f.a=? THEN f.b ELSE f.a END WHERE f.a=? OR f.b=? ORDER BY u.username COLLATE NOCASE`).all(user.id,user.id,user.id,user.id);
      const blocks=db.prepare('SELECT u.username FROM contact_blocks b JOIN users u ON u.id=b.target WHERE b.owner=? ORDER BY u.username').all(user.id);
      return json(res,200,{contacts,blocks,friendsOnly:!!db.prepare('SELECT friends_only FROM contact_preferences WHERE user_id=?').get(user.id)?.friends_only});
    }
    if(req.method!=='POST')return json(res,405,{error:'Méthode indisponible.'});
    if(value.action==='privacy'&&typeof value.friendsOnly==='boolean'){
      db.prepare('INSERT INTO contact_preferences VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET friends_only=excluded.friends_only').run(user.id,Number(value.friendsOnly));
      return json(res,200,{ok:true});
    }
    const target=typeof value.username==='string'&&db.prepare('SELECT id FROM users WHERE username=? COLLATE NOCASE').get(value.username.trim());
    if(!target||target.id===user.id)return json(res,400,{error:'Destinataire indisponible.'});
    const pair=[user.id,target.id].sort();
    if(value.action==='block'){
      db.exec('BEGIN IMMEDIATE');
      try{
        db.prepare('INSERT OR IGNORE INTO contact_blocks VALUES(?,?)').run(user.id,target.id);
        db.prepare('DELETE FROM friendships WHERE a=? AND b=?').run(...pair);
        db.exec('COMMIT');
      }catch(error){db.exec('ROLLBACK');throw error}
      onBlock(user.id,target.id);return json(res,200,{ok:true});
    }
    if(value.action==='unblock'){
      db.prepare('DELETE FROM contact_blocks WHERE owner=? AND target=?').run(user.id,target.id);
      return json(res,200,{ok:true});
    }
    if(blocked(db,user.id,target.id))return json(res,403,{error:'Contact indisponible.'});
    if(value.action==='request'){
      if(limited(req,'friend',12,60000))return json(res,429,{error:'Trop de demandes.'});
      const result=db.prepare('INSERT OR IGNORE INTO friendships(a,b,requester) VALUES(?,?,?)').run(...pair,user.id);
      if(!result.changes)return json(res,409,{error:'Cette relation existe déjà.'});
    }else if(value.action==='accept'){
      const result=db.prepare('UPDATE friendships SET accepted=1 WHERE a=? AND b=? AND requester<>? AND accepted=0').run(...pair,user.id);
      if(!result.changes)return json(res,409,{error:'Aucune demande reçue.'});
    }else if(value.action==='remove'){
      db.prepare('DELETE FROM friendships WHERE a=? AND b=?').run(...pair);
    }else return json(res,400,{error:'Action inconnue.'});
    return json(res,200,{ok:true});
  };
}
