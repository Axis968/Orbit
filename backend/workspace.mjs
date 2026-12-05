export const workspaceMigration={version:4,apply(db){
  db.exec(`CREATE TABLE personal_notes(user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, body TEXT NOT NULL, revision INTEGER NOT NULL);
    CREATE TABLE community_tasks(id TEXT PRIMARY KEY, server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE, title TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0, author TEXT NOT NULL REFERENCES users(id), created_at INTEGER NOT NULL);
    CREATE INDEX community_tasks_by_time ON community_tasks(server_id,created_at);`);
}};
export function workspaceRoutes({db,currentUser,json,body,randomUUID,activeTimeout}){
  return async function(req,res,path){
    const tasks=/^\/api\/servers\/([a-zA-Z0-9-]+)\/tasks(?:\/([a-zA-Z0-9-]+))?$/.exec(path);
    if(!tasks&&path!=='/api/notebook')return false;
    const user=currentUser(req);
    const reply=(status,data)=>{json(res,status,data);return true};
    if(!user)return reply(401,{error:'Connexion requise.'});
    if(!tasks){
      const read=()=>db.prepare('SELECT body,revision FROM personal_notes WHERE user_id=?').get(user.id)||{body:'',revision:0};
      if(req.method==='GET')return reply(200,read());
      if(req.method==='PUT'){
        const data=await body(req);
        if(typeof data.body!=='string'||data.body.length>2500||!Number.isSafeInteger(data.revision))return reply(400,{error:'Note ou version invalide.'});
        if(read().revision!==data.revision)return reply(409,{error:'Une autre session a modifié la note. Copie tes changements avant de rouvrir le carnet.'});
        db.prepare('INSERT INTO personal_notes VALUES(?,?,1) ON CONFLICT(user_id) DO UPDATE SET body=excluded.body,revision=revision+1').run(user.id,data.body);
        return reply(200,read());
      }
    }else{
      const [,server,id]=tasks;
      if(!db.prepare('SELECT 1 FROM server_members WHERE server_id=? AND user_id=?').get(server,user.id))return reply(403,{error:'Communauté inaccessible.'});
      const mayWrite=()=>currentUser(req)?.id===user.id&&db.prepare('SELECT 1 FROM server_members WHERE server_id=? AND user_id=?').get(server,user.id)&&!activeTimeout.get(server,user.id,Date.now());
      if(!id&&req.method==='GET')return reply(200,{tasks:db.prepare('SELECT id,title,done FROM community_tasks WHERE server_id=? ORDER BY created_at DESC,id').all(server)});
      if(!id&&req.method==='POST'){
        const data=await body(req),title=typeof data.title==='string'?data.title.trim():'';
        if(!mayWrite())return reply(403,{error:"Écriture interdite."});
        if(!title||title.length>160)return reply(400,{error:'Le titre doit contenir entre 1 et 160 caractères.'});
        if(db.prepare('SELECT COUNT(*) AS n FROM community_tasks WHERE server_id=?').get(server).n>=500)return reply(409,{error:'Limite de 500 tâches atteinte.'});
        const key=randomUUID();
        db.prepare('INSERT INTO community_tasks(id,server_id,title,author,created_at) VALUES(?,?,?,?,?)').run(key,server,title,user.id,Date.now());
        return reply(201,{id:key,title,done:0});
      }
      if(id&&req.method==='PUT'){
        const data=await body(req);
        if(!mayWrite())return reply(403,{error:"Écriture interdite."});
        if(typeof data.done!=='boolean')return reply(400,{error:'État invalide.'});
        if(!db.prepare('UPDATE community_tasks SET done=? WHERE server_id=? AND id=?').run(Number(data.done),server,id).changes)return reply(404,{error:'Tâche introuvable.'});
        return reply(200,{ok:true});
      }
    }
    return reply(405,{error:'Méthode non disponible.'});
  }
}
