export const profileMigration={version:10,apply(db){
  db.exec("CREATE TABLE profiles(user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,bio TEXT NOT NULL,status TEXT NOT NULL,expires INTEGER NOT NULL,banner TEXT NOT NULL)");
}};
export function profileRoutes({db,currentUser,json,body}){
  return async(req,res,url)=>{
    if(req.method!=='GET'&&req.method!=='PUT')return json(res,405,{error:'Méthode indisponible.'});
    const data=req.method==='PUT'?await body(req):null;
    const user=currentUser(req);
    if(!user)return json(res,401,{error:'Connexion requise.'});
    if(req.method==='PUT'){
      if(!data||typeof data.bio!=='string'||data.bio.length>320||typeof data.status!=='string'||data.status.length>80||!['violet','ocean','ambre'].includes(data.banner)||(data.hours!==null&&![0,1,8,24].includes(data.hours)))return json(res,400,{error:'Profil invalide.'});
      const previous=db.prepare('SELECT status,expires FROM profiles WHERE user_id=?').get(user.id);
      if(data.hours===null&&data.status.trim()!==(previous?.status||''))return json(res,409,{error:'Choisissez une durée pour le nouveau statut.'});
      const expires=data.hours===null?(previous?.expires||0):data.hours?Date.now()+3600000*data.hours:0;
      db.prepare('INSERT OR REPLACE INTO profiles VALUES(?,?,?,?,?)').run(user.id,data.bio.trim(),data.status.trim(),expires,data.banner);
      return json(res,200,{ok:true});
    }
    const name=url.searchParams.get('username')||user.username;
    const target=db.prepare('SELECT id,username FROM users WHERE username=?').get(name);
    if(!target)return json(res,404,{error:'Profil inaccessible.'});
    const own=target.id===user.id;
    if(!own&&!db.prepare('SELECT 1 FROM server_members a JOIN server_members b USING(server_id) WHERE a.user_id=? AND b.user_id=? LIMIT 1').get(user.id,target.id)&&!db.prepare('SELECT 1 FROM conversation_members a JOIN conversation_members b USING(conversation_id) WHERE a.user_id=? AND b.user_id=? LIMIT 1').get(user.id,target.id))return json(res,404,{error:'Profil inaccessible.'});
    const profile=db.prepare('SELECT bio,status,banner,expires FROM profiles WHERE user_id=?').get(target.id)||{bio:'',status:'',banner:'violet',expires:0};
    if(profile.expires&&profile.expires<=Date.now()){profile.status='';profile.expires=0}
    const founder=db.prepare('SELECT 1 FROM servers s JOIN server_members m ON m.server_id=s.id WHERE s.owner_id=? AND m.user_id=? LIMIT 1').get(target.id,user.id);
    return json(res,200,{...profile,username:target.username,own,badges:founder?['Créateur de communauté']:[]});
  };
}
