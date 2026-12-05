import {createHash,createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
import {passwordDigest} from './password.mjs';
export const factorMigration={version:9,apply(db){
 db.exec(`CREATE TABLE factors(user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,seed BLOB NOT NULL,enabled INTEGER NOT NULL DEFAULT 0,created INTEGER NOT NULL,last_step INTEGER NOT NULL DEFAULT -1);
 CREATE TABLE recovery_codes(user_id TEXT REFERENCES users(id) ON DELETE CASCADE,digest TEXT NOT NULL,PRIMARY KEY(user_id,digest));`);
}};
const hash=code=>createHash('sha256').update(code).digest('hex');
export function base32(bytes){
 let bits=0,value=0,result='';const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
 for(const byte of bytes){value=(value<<8)|byte;bits+=8;while(bits>=5){result+=alphabet[(value>>>(bits-5))&31];bits-=5}}
 if(bits)result+=alphabet[(value<<(5-bits))&31];return result;
}
export function otp(seed,step){
 const counter=Buffer.alloc(8);counter.writeBigUInt64BE(BigInt(step));
 const digest=createHmac('sha1',seed).update(counter).digest(),offset=digest[19]&15;
 return String((digest.readUInt32BE(offset)&0x7fffffff)%1000000).padStart(6,'0');
}
function matchingStep(row,code,time){
 if(typeof code!=='string'||!/^\d{6}$/.test(code))return null;
 const step=Math.floor(time/30000);
 for(const n of [step,step-1,step+1])if(n>=0&&n>row.last_step&&timingSafeEqual(Buffer.from(otp(row.seed,n)),Buffer.from(code)))return n;
 return null;
}
export function verifyLoginFactor(db,userId,raw,time=Date.now()){
 const row=db.prepare('SELECT * FROM factors WHERE user_id=? AND enabled=1').get(userId);
 if(!row)return true;
 const code=typeof raw==='string'?raw.trim().toLowerCase():'';
 const step=matchingStep(row,code,time);
 if(step!==null)return !!db.prepare('UPDATE factors SET last_step=? WHERE user_id=? AND last_step<?').run(step,userId,step).changes;
 return /^[0-9a-f]{24}$/.test(code)&&!!db.prepare('DELETE FROM recovery_codes WHERE user_id=? AND digest=?').run(userId,hash(code)).changes;
}
export function factorRoutes({db,currentUser,json,body,limited,revokeOthers}){
 return async function(req,res){
   const data=req.method==='POST'?await body(req):{};
   const user=currentUser(req);if(!user)return json(res,401,{error:'Connexion requise.'});
   const read=()=>db.prepare('SELECT * FROM factors WHERE user_id=?').get(user.id);
   if(req.method==='GET')return json(res,200,{enabled:!!read()?.enabled});
   if(req.method!=='POST')return json(res,405,{error:'Méthode indisponible.'});
   if(limited(req,'factor',12,60000))return json(res,429,{error:'Trop de tentatives.'});
   const record=db.prepare('SELECT password_hash,password_salt FROM users WHERE id=?').get(user.id);
   if(typeof data.password!=='string'||Buffer.byteLength(data.password)>128||!timingSafeEqual(await passwordDigest(data.password,record.password_salt),record.password_hash)||currentUser(req)?.id!==user.id)return json(res,403,{error:'Authentification requise.'});
   const row=read(),now=Date.now();
   if(data.action==='disable'&&row?.enabled&&verifyLoginFactor(db,user.id,data.code)){
     db.prepare('DELETE FROM factors WHERE user_id=?').run(user.id);db.prepare('DELETE FROM recovery_codes WHERE user_id=?').run(user.id);revokeOthers(req,user.id);return json(res,200,{ok:true});
   }
   if(row?.enabled)return json(res,409,{error:'Double authentification active.'});
   if(data.action==='start'){
     const seed=randomBytes(20);db.prepare('INSERT OR REPLACE INTO factors(user_id,seed,created) VALUES(?,?,?)').run(user.id,seed,now);
     return json(res,200,{secret:base32(seed)});
   }
   const step=row&&matchingStep(row,data.code,now);
   if(data.action!=='confirm'||!row||now-row.created>600000||step==null)return json(res,400,{error:'Code invalide ou configuration expirée.'});
   const codes=Array.from({length:8},()=>randomBytes(12).toString('hex'));
   db.exec('BEGIN IMMEDIATE');
   try{
     db.prepare('UPDATE factors SET enabled=1,last_step=? WHERE user_id=?').run(step,user.id);
     for(const code of codes)db.prepare('INSERT INTO recovery_codes VALUES(?,?)').run(user.id,hash(code));
     db.exec('COMMIT');
   }catch(error){db.exec('ROLLBACK');throw error}
   revokeOthers(req,user.id);return json(res,200,{codes});
 };
}
