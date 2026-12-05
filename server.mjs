import {passwordDigest} from './backend/password.mjs';
import {messageActions} from './backend/message-actions.mjs';
import {workspaceMigration,workspaceRoutes} from './backend/workspace.mjs';
import { createServer } from 'node:http';
import { mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isIP } from 'node:net';
import {channelPermissions} from './backend/permissions.mjs';
import {unreadMigration,unreadRoutes} from './backend/unread.mjs';
import {messageHistory,historyMigration} from './backend/history.mjs';
import {sanctionMigration} from './backend/sanctions.mjs';
import {adminMigration,adminRoutes} from './backend/admin.mjs';
import {profileMigration,profileRoutes} from './backend/profiles.mjs';
import {factorMigration,factorRoutes,verifyLoginFactor} from './backend/factors.mjs';
import {discussionMigration,discussions} from './backend/discussions.mjs';
import {blockMigration,blocked,contactsMigration,contactRoutes,acceptsInvite} from './backend/contacts.mjs';
import {draftMigration,draftRoutes} from './backend/drafts.mjs';
import {attachmentMigration,attachmentRoutes} from './backend/attachments.mjs';
import {iceConfiguration,icePolicy} from './backend/ice.mjs';
import { randomBytes, randomUUID, createHash, timingSafeEqual } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { WebSocketServer, WebSocket } from 'ws';

const root = fileURLToPath(new URL('.', import.meta.url));
const publicDir = resolve(root, 'public');
const production = process.env.NODE_ENV === 'production';
const lanMode = process.env.LAN_MODE === '1';
const port = Number(process.env.PORT || (lanMode ? 3210 : 3000));
const host = process.env.HOST || (production || lanMode ? '0.0.0.0' : '127.0.0.1');
let actualPort = port;
let publicOrigin = process.env.PUBLIC_ORIGIN || `http://127.0.0.1:${port}`;
if (production && !process.env.PUBLIC_ORIGIN?.startsWith('https://')) {
  throw new Error('Production requires PUBLIC_ORIGIN=https://your-domain (serve through HTTPS).');
}

function isPrivateLanHost(hostHeader) {
  if (!hostHeader || hostHeader.length > 255) return false;
  let url;
  try { url = new URL(`http://${hostHeader}`); } catch { return false; }
  if (url.port !== String(actualPort) || url.username || url.password) return false;
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (hostname === 'localhost') return true;
  if (isIP(hostname) === 4) {
    const [a,b] = hostname.split('.').map(Number);
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
  }
  if (isIP(hostname) === 6) return hostname === '::1' || hostname.startsWith('fc') || hostname.startsWith('fd') || hostname.startsWith('fe80:');
  return false;
}
function originAllowed(req, origin) {
  if (!origin) return false;
  if (production) return origin === publicOrigin;
  if (!lanMode) return [`http://127.0.0.1:${actualPort}`, `http://localhost:${actualPort}`].includes(origin);
  try {
    const parsed = new URL(origin);
    return parsed.protocol === 'http:' && parsed.host === req.headers.host && isPrivateLanHost(req.headers.host);
  } catch { return false; }
}

const dataDir = process.env.APP_DATA_DIR || root;
const now = () => Date.now();
mkdirSync(dataDir, { recursive:true });
const db = new DatabaseSync(resolve(dataDir, 'orbit.sqlite'));
db.exec(`PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash BLOB NOT NULL, password_salt BLOB NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user_id ON sessions(user_id);
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY, channel TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS messages_channel_time ON messages(channel, created_at DESC);
CREATE TABLE IF NOT EXISTS servers (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS channels (
  id TEXT PRIMARY KEY, server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
  name TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'text' CHECK(kind IN ('text','forum')),
  topic TEXT NOT NULL DEFAULT '', position INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL,
  UNIQUE(server_id,name)
);
CREATE TABLE IF NOT EXISTS server_members (
  server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member' CHECK(role IN ('owner','admin','member')),
  joined_at INTEGER NOT NULL, PRIMARY KEY(server_id,user_id)
);
CREATE TABLE IF NOT EXISTS server_invites (
  code TEXT PRIMARY KEY, server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL, max_uses INTEGER NOT NULL, uses INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('direct','group')), name TEXT NOT NULL DEFAULT '',
  unique_key TEXT NOT NULL UNIQUE, created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS conversation_members (
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, joined_at INTEGER NOT NULL,
  PRIMARY KEY(conversation_id,user_id)
);
CREATE INDEX IF NOT EXISTS channels_server_position ON channels(server_id,position);
CREATE INDEX IF NOT EXISTS server_members_user ON server_members(user_id);
CREATE INDEX IF NOT EXISTS conversation_members_user ON conversation_members(user_id);
`);
db.exec('CREATE TABLE IF NOT EXISTS schema_migrations(version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL)');
const migrations = [
  {
    version: 1,
    apply() {
      const columns = new Set(db.prepare('PRAGMA table_info(messages)').all().map(row=>row.name));
      if (!columns.has('channel_id')) db.exec('ALTER TABLE messages ADD COLUMN channel_id TEXT REFERENCES channels(id) ON DELETE SET NULL');
      if (!columns.has('conversation_id')) db.exec('ALTER TABLE messages ADD COLUMN conversation_id TEXT REFERENCES conversations(id) ON DELETE CASCADE');
      db.exec('CREATE INDEX IF NOT EXISTS messages_channel_id_time ON messages(channel_id,created_at DESC)');
      db.exec('CREATE INDEX IF NOT EXISTS messages_conversation_time ON messages(conversation_id,created_at DESC)');
    }
  },
  {
    version: 2,
    apply() {
      db.exec(`CREATE TABLE server_roles (
        id TEXT PRIMARY KEY, server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
        name TEXT NOT NULL, permissions TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL,
        UNIQUE(server_id,name)
      );
      CREATE TABLE member_custom_roles (
        server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        role_id TEXT NOT NULL REFERENCES server_roles(id) ON DELETE CASCADE,
        PRIMARY KEY(server_id,user_id,role_id)
      );
      CREATE INDEX member_custom_roles_user ON member_custom_roles(user_id,server_id);
      CREATE TABLE channel_role_permissions (
        channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
        role_id TEXT NOT NULL REFERENCES server_roles(id) ON DELETE CASCADE,
        permissions TEXT NOT NULL, PRIMARY KEY(channel_id,role_id)
      );`);
    }
  },
  {
    version: 3,
    apply() {
      db.exec(`CREATE TABLE reminders (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
        remind_at INTEGER NOT NULL, created_at INTEGER NOT NULL, delivered_at INTEGER
      );
      CREATE INDEX reminders_due ON reminders(delivered_at,remind_at);
      CREATE TABLE user_notifications (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        kind TEXT NOT NULL, body TEXT NOT NULL, message_id TEXT,
        created_at INTEGER NOT NULL, read_at INTEGER
      );
      CREATE INDEX notifications_user_unread ON user_notifications(user_id,read_at,created_at DESC);`);
    }
  },workspaceMigration,attachmentMigration,draftMigration,contactsMigration,discussionMigration,factorMigration,profileMigration,adminMigration,blockMigration,{version:13,apply(db){db.exec("ALTER TABLE channels ADD COLUMN private INTEGER NOT NULL DEFAULT 0; ALTER TABLE channels ADD COLUMN category TEXT NOT NULL DEFAULT '';")}},sanctionMigration,historyMigration,unreadMigration
];
for (const migration of migrations) {
  if (db.prepare('SELECT 1 FROM schema_migrations WHERE version=?').get(migration.version)) continue;
  db.exec('BEGIN IMMEDIATE');
  try {
    migration.apply(db);
    db.prepare('INSERT INTO schema_migrations(version,applied_at) VALUES(?,?)').run(migration.version,now());
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw new Error(`SQLite migration ${migration.version} failed: ${error.message}`,{cause:error});
  }
}

const mime = { '.html':'text/html; charset=utf-8', '.css':'text/css; charset=utf-8', '.js':'text/javascript; charset=utf-8' };
const limits = new Map();

const defaultServerId = 'orbit-home';
const defaultChannelIds = new Map();
const sockets = new Set();
function initializeCommunity() {
  let community = db.prepare('SELECT id FROM servers ORDER BY created_at LIMIT 1').get();
  if (!community) {
    const owner = db.prepare('SELECT id FROM users ORDER BY created_at LIMIT 1').get();
    if (!owner) return;
    db.prepare('INSERT INTO servers(id,name,owner_id,created_at) VALUES(?,?,?,?)').run(defaultServerId,'Le coin tranquille',owner.id,now());
    community = { id:defaultServerId };
    db.prepare("INSERT INTO server_members(server_id,user_id,role,joined_at) VALUES(?,?,'owner',?)").run(community.id,owner.id,now());
    for (const [position,name,legacy] of [[0,'général','general'],[1,'présentations','introductions'],[2,'vos-créations','share-your-work'],[3,'musique','music-room']]) {
      const id = `orbit-${legacy}`;
      db.prepare('INSERT INTO channels(id,server_id,name,position,created_at) VALUES(?,?,?,?,?)').run(id,community.id,name,position,now());
      defaultChannelIds.set(legacy,id);
    }
  } else {
    for (const row of db.prepare('SELECT id,name FROM channels WHERE server_id=?').all(community.id)) {
      const legacy = ({'général':'general','présentations':'introductions','vos-créations':'share-your-work','musique':'music-room'})[row.name];
      if (legacy) defaultChannelIds.set(legacy,row.id);
    }
  }
  const firstUser = db.prepare('SELECT id FROM users ORDER BY created_at LIMIT 1').get();
  if (firstUser) db.prepare("INSERT OR IGNORE INTO server_members(server_id,user_id,role,joined_at) VALUES(?,?,'owner',?)").run(community.id,firstUser.id,now());
  db.prepare("UPDATE messages SET channel_id=(SELECT id FROM channels WHERE server_id=? AND channels.name=CASE messages.channel WHEN 'general' THEN 'général' WHEN 'introductions' THEN 'présentations' WHEN 'share-your-work' THEN 'vos-créations' WHEN 'music-room' THEN 'musique' END) WHERE channel_id IS NULL").run(community.id);
}
initializeCommunity();
function ensureDefaultCommunity(userId) {
  let community = db.prepare('SELECT id FROM servers ORDER BY created_at LIMIT 1').get();
  if (!community) {
    db.prepare('INSERT INTO servers(id,name,owner_id,created_at) VALUES(?,?,?,?)').run(defaultServerId,'Le coin tranquille',userId,now());
    community = {id:defaultServerId};
    db.prepare("INSERT INTO server_members(server_id,user_id,role,joined_at) VALUES(?,?,'owner',?)").run(community.id,userId,now());
    for (const [position,name,legacy] of [[0,'général','general'],[1,'présentations','introductions'],[2,'vos-créations','share-your-work'],[3,'musique','music-room']]) {
      const id=`orbit-${legacy}`;
      db.prepare('INSERT INTO channels(id,server_id,name,position,created_at) VALUES(?,?,?,?,?)').run(id,community.id,name,position,now());
      defaultChannelIds.set(legacy,id);
    }
  } else if(!db.prepare("SELECT 1 FROM sanctions WHERE server_id=? AND user_id=? AND kind IN ('kick','ban')").get(community.id,userId)) {
    db.prepare("INSERT OR IGNORE INTO server_members(server_id,user_id,role,joined_at) VALUES(?,?,'member',?)").run(community.id,userId,now());
  }
}
const {canAccessChannel,hasChannelPermission:roleAllows}=channelPermissions(db);
const activeTimeout=db.prepare("SELECT 1 FROM sanctions WHERE server_id=? AND user_id=? AND kind='timeout' AND expires>?");
const roomTimeout=db.prepare("SELECT 1 FROM channels c JOIN sanctions s ON s.server_id=c.server_id WHERE c.id=? AND s.user_id=? AND s.kind='timeout' AND s.expires>?");
function hasChannelPermission(user,room,key){return roleAllows(user,room,key)&&!roomTimeout.get(room,user,now())}
function canManageServer(userId, serverId) {
  const member = db.prepare('SELECT role FROM server_members WHERE server_id=? AND user_id=?').get(serverId,userId);
  return !!member && (member.role === 'owner' || member.role === 'admin');
}
function canAccessConversation(userId,conversationId){
  const room=db.prepare('SELECT c.id,c.name,c.kind FROM conversations c JOIN conversation_members m ON m.conversation_id=c.id WHERE c.id=? AND m.user_id=?').get(conversationId,userId)||null;
  if(room?.kind==='direct'){
    const other=db.prepare('SELECT user_id FROM conversation_members WHERE conversation_id=? AND user_id<>?').get(conversationId,userId);
    if(other&&blocked(db,userId,other.user_id))return null;
  }
  return room;
}
function closeSessions(matches) {
  for (const ws of sockets) if (matches(ws)) ws.close(4001,'Session ended');
}
function invalidateUnread(event,room,subscribed,access){
  if(event.type!=='message')return;
  for(const ws of sockets)if(ws.readyState===WebSocket.OPEN&&!ws.channels.has(subscribed)&&ws.user.username!==event.message.username&&access(ws.user.id,room))ws.send('{"type":"unread-changed"}');
}
function sendToChannel(channelId, event) {
  invalidateUnread(event,channelId,'channel:'+channelId,canAccessChannel);
  const payload = JSON.stringify(event);
  for (const socket of sockets) if (socket.readyState === WebSocket.OPEN && socket.channels.has(`channel:${channelId}`)) {
    if (canAccessChannel(socket.user.id,channelId)) socket.send(payload);
    else socket.channels.delete(`channel:${channelId}`);
  }
}
function sendToConversation(conversationId,event){invalidateUnread(event,conversationId,'conversation:'+conversationId,canAccessConversation);const payload=JSON.stringify(event);for(const socket of sockets)if(socket.readyState===WebSocket.OPEN&&socket.channels.has(`conversation:${conversationId}`)&&canAccessConversation(socket.user.id,conversationId))socket.send(payload)}
function sendToUser(userId,event){const payload=JSON.stringify(event);for(const socket of sockets)if(socket.readyState===WebSocket.OPEN&&socket.user.id===userId)socket.send(payload)}
function notifyMentions(message){
  const handles=new Set(Array.from(message.body.matchAll(/(?:^|[^a-zA-Z0-9_@])@([a-zA-Z0-9_]{3,20})(?![a-zA-Z0-9_])/g),match=>match[1].toLowerCase()));
  for(const name of [...handles].slice(0,10)){
    const target=db.prepare('SELECT id,username FROM users WHERE username=? COLLATE NOCASE').get(name);
    if(!target||target.username===message.username)continue;
    if(message.channelId?!canAccessChannel(target.id,message.channelId):!canAccessConversation(target.id,message.conversationId))continue;
    const event={id:randomUUID(),kind:'mention',body:message.username+' t’a mentionné.',messageId:message.id,createdAt:message.createdAt};
    db.prepare('INSERT INTO user_notifications(id,user_id,kind,body,message_id,created_at) VALUES(?,?,?,?,?,?)').run(event.id,target.id,event.kind,event.body,event.messageId,event.createdAt);
    sendToUser(target.id,{type:'notification',notification:event});
  }
}
db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now());
const hashToken = token => createHash('sha256').update(token).digest('hex');
const json = (res, status, value, headers={}) => {
  res.writeHead(status, { 'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store', ...headers });
  res.end(JSON.stringify(value));
};
function limited(req, key, max, windowMs) {
  const ip = req.socket.remoteAddress || 'unknown';
  const id = `${key}:${ip}`, time = now();
  let item = limits.get(id);
  if (!item || item.until < time) item = { count:0, until:time + windowMs };
  item.count++;
  limits.set(id, item);
  if (limits.size > 2000) for (const [k,v] of limits) if (v.until < time) limits.delete(k);
  return item.count > max;
}
async function body(req) {
  const chunks=[];
  let size=0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 12_000) throw Object.assign(new Error('Request too large'), { status:413 });
    chunks.push(chunk);
  }
  try {
    const value=JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    if(!value||typeof value!=='object'||Array.isArray(value))throw new Error();
    return value;
  }
  catch { throw Object.assign(new Error('Invalid JSON'), { status:400 }); }
}
function cookies(req) {
  return Object.fromEntries((req.headers.cookie || '').split(';').map(part => {
    const split=part.trim().indexOf('=');
    return split<0?null:[part.trim().slice(0,split),part.trim().slice(split+1)];
  }).filter(Boolean));
}
function currentUser(req) {
  const token = cookies(req).orbit_session;
  if (!token || token.length > 128) return null;
  return db.prepare(`SELECT u.id, u.username FROM sessions s JOIN users u ON u.id=s.user_id
    WHERE s.token_hash=? AND s.expires_at>?`).get(hashToken(token), now()) || null;
}
function makeSession(userId) {
  const token = randomBytes(32).toString('base64url');
  db.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').run(hashToken(token), userId, now() + 7*24*60*60*1000);
  return token;
}
const sessionCookie = token => `orbit_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=604800${production ? '; Secure' : ''}`;
const clearCookie = `orbit_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${production ? '; Secure' : ''}`;

const handleAdmin=adminRoutes({db,currentUser,json,body,limited,canManageServer,onSanction(id){enforceVoiceAccess();sendToUser(id,{type:'membership-changed'})}});
const handleProfiles=profileRoutes({db,currentUser,json,body});
const handleFactors=factorRoutes({db,currentUser,json,body,limited,revokeOthers(req,userId){
  const keep=hashToken(cookies(req).orbit_session);
  db.prepare('DELETE FROM sessions WHERE user_id=? AND token_hash<>?').run(userId,keep);
  closeSessions(ws=>ws.user.id===userId&&ws.sessionHash!==keep);
}});
const handleDiscussion=discussions({db,currentUser,json,body,canAccessChannel,hasChannelPermission,canAccessConversation,limited,sendToChannel,sendToConversation});
const handleContacts=contactRoutes({db,currentUser,json,body,limited,onBlock(a,b){enforceVoiceAccess();for(const id of [a,b])sendToUser(id,{type:'contacts-changed'})}});
const handleUnread=unreadRoutes({db,currentUser,json,body,canAccessChannel,canAccessConversation,sendToUser});
const handleDraft=draftRoutes({db,currentUser,json,body,canAccessChannel,canAccessConversation});
const handleAttachment=attachmentRoutes({db,currentUser,json,canAccessChannel,hasChannelPermission,canAccessConversation,limited,sendToChannel,sendToConversation});
const handleMessageAction=messageActions({db,currentUser,json,body,canAccessConversation,canAccessChannel,hasChannelPermission,sendToChannel,sendToConversation});
const handleWorkspace=workspaceRoutes({db,currentUser,json,body,randomUUID,activeTimeout});
async function api(req, res, url) {
  const path = url.pathname;
  if (!['GET','HEAD'].includes(req.method)) {
    const origin = req.headers.origin;
    if (!originAllowed(req, origin)) return json(res,403,{error:origin ? 'Request origin not allowed.' : 'Origin required.'});
  }
  if(path==='/api/admin')return handleAdmin(req,res,url);
  if(path==='/api/profile')return handleProfiles(req,res,url);
  if(path==='/api/factor')return handleFactors(req,res);
  if(path==='/api/discussion')return handleDiscussion(req,res,url);
  if(path==='/api/contacts')return handleContacts(req,res);
  if(path==='/api/unread')return handleUnread(req,res);
  if(path==='/api/draft')return handleDraft(req,res,url);
  if(path==='/api/attachments')return handleAttachment(req,res,url);
  if(path==='/api/ice'&&req.method==='GET'){
    const user=currentUser(req);
    if(!user)return json(res,401,{error:'Connexion requise.'});
    try{return json(res,200,{iceServers:iceConfiguration(process.env,user.id),iceTransportPolicy:icePolicy(process.env)})}
    catch(error){return json(res,503,{error:error.message})}
  }
  if(await handleMessageAction(req,res,path))return;
  if(await handleWorkspace(req,res,path))return;
  if (path === '/api/register' && req.method === 'POST') {
    if (limited(req,'register',8,60*60*1000)) return json(res,429,{error:'Too many sign-up attempts. Try again later.'});
    const data = await body(req), username = String(data.username || '').trim(), password = String(data.password || '');
    if (!/^[a-zA-Z0-9_]{3,20}$/.test(username)) return json(res,400,{error:'Username: 3–20 letters, numbers, or underscores.'});
    if (password.length < 12 || Buffer.byteLength(password,'utf8') > 128) return json(res,400,{error:'Use a password between 12 and 128 bytes.'});
    const salt = randomBytes(16), digest = await passwordDigest(password,salt), id = randomUUID();
    try { db.prepare('INSERT INTO users(id,username,password_hash,password_salt,created_at) VALUES(?,?,?,?,?)').run(id,username,digest,salt,now()); }
    catch (e) { if (String(e.message).includes('UNIQUE')) return json(res,409,{error:'That username is already taken.'}); throw e; }
    ensureDefaultCommunity(id);
    const token = makeSession(id);
    return json(res,201,{user:{id,username}},{'Set-Cookie':sessionCookie(token)});
  }
  if (path === '/api/login' && req.method === 'POST') {
    if (limited(req,'login',10,15*60*1000)) return json(res,429,{error:'Too many login attempts. Try again in a little while.'});
    const data = await body(req), username = String(data.username || '').trim(), password = String(data.password || '');
    const user = db.prepare('SELECT * FROM users WHERE username=?').get(username);
    const salt = user?.password_salt || Buffer.alloc(16);
    const actual = await passwordDigest(password.slice(0,128), salt);
    const valid = user && password.length <= 128 && timingSafeEqual(actual, user.password_hash);
    if (!valid) return json(res,401,{error:'Username or password is incorrect.'});
    if(!verifyLoginFactor(db,user.id,data.code))return json(res,401,{error:'Code temporaire ou code de récupération requis.'});
    ensureDefaultCommunity(user.id);
    const previous=cookies(req).orbit_session;
    if(previous){
      const digest=hashToken(previous);
      db.prepare('DELETE FROM sessions WHERE token_hash=?').run(digest);
      closeSessions(ws=>ws.sessionHash===digest);
    }
    const token = makeSession(user.id);
    return json(res,200,{user:{id:user.id,username:user.username}},{'Set-Cookie':sessionCookie(token)});
  }
  if(path==='/api/sessions' && ['GET','DELETE'].includes(req.method)){
    const user=currentUser(req);
    if(!user)return json(res,401,{error:'Connexion requise.'});
    const current=hashToken(cookies(req).orbit_session);
    const rows=db.prepare('SELECT token_hash,expires_at FROM sessions WHERE user_id=? AND expires_at>? ORDER BY expires_at DESC').all(user.id,now());
    const publicId=row=>hashToken('session:'+row.token_hash);
    if(req.method==='GET')return json(res,200,{sessions:rows.map(row=>({id:publicId(row),expiresAt:row.expires_at,current:row.token_hash===current}))});
    const {id}=await body(req);
    const target=rows.find(row=>publicId(row)===id);
    if(!target)return json(res,404,{error:'Session introuvable.'});
    if(target.token_hash===current)return json(res,409,{error:'Utilise Déconnexion pour fermer cette session.'});
    db.prepare('DELETE FROM sessions WHERE token_hash=? AND user_id=?').run(target.token_hash,user.id);
    closeSessions(ws=>ws.sessionHash===target.token_hash);
    return json(res,200,{ok:true});
  }
  if (path === '/api/logout' && req.method === 'POST') {
    const token = cookies(req).orbit_session;
    if (token) {
      const digest=hashToken(token);
      db.prepare('DELETE FROM sessions WHERE token_hash=?').run(digest);
      closeSessions(ws=>ws.sessionHash===digest);
    }
    return json(res,200,{ok:true},{'Set-Cookie':clearCookie});
  }
  if (path === '/api/me' && req.method === 'GET') {
    const user = currentUser(req);
    return json(res,200,{user:user ? {id:user.id,username:user.username} : null});
  }
  if(path==='/api/notifications'&&req.method==='GET'){
    const user=currentUser(req);if(!user)return json(res,401,{error:'Sign in to view notifications.'});
    return json(res,200,{notifications:db.prepare('SELECT id,kind,body,message_id AS messageId,created_at AS createdAt,read_at AS readAt FROM user_notifications WHERE user_id=? ORDER BY created_at DESC LIMIT 50').all(user.id)});
  }
  if(path==='/api/notifications/read'&&req.method==='POST'){
    const user=currentUser(req);if(!user)return json(res,401,{error:'Sign in to update notifications.'});
    db.prepare('UPDATE user_notifications SET read_at=? WHERE user_id=? AND read_at IS NULL').run(now(),user.id);return json(res,200,{ok:true});
  }
  if(path==='/api/reminders'&&req.method==='GET'){
    const user=currentUser(req);if(!user)return json(res,401,{error:'Sign in to view reminders.'});
    return json(res,200,{reminders:db.prepare('SELECT r.id,r.message_id AS messageId,r.remind_at AS remindAt,r.delivered_at AS deliveredAt,m.body FROM reminders r JOIN messages m ON m.id=r.message_id WHERE r.user_id=? ORDER BY r.remind_at DESC LIMIT 50').all(user.id)});
  }
  if(path==='/api/reminders'&&req.method==='POST'){
    const user=currentUser(req);if(!user)return json(res,401,{error:'Sign in to create a reminder.'});
    const data=await body(req),messageId=String(data.messageId||''),remindAt=Number(data.remindAt);
    if(!Number.isSafeInteger(remindAt)||remindAt<now()+10_000||remindAt>now()+30*24*60*60*1000)return json(res,400,{error:'Choose a reminder time between 10 seconds and 30 days from now.'});
    const message=db.prepare('SELECT id,channel_id,conversation_id,body FROM messages WHERE id=?').get(messageId);
    if(!message)return json(res,404,{error:'Message not found.'});
    if(message.channel_id?!canAccessChannel(user.id,message.channel_id):!canAccessConversation(user.id,message.conversation_id))return json(res,403,{error:'You cannot set a reminder for this message.'});
    const id=randomUUID();db.prepare('INSERT INTO reminders(id,user_id,message_id,remind_at,created_at) VALUES(?,?,?,?,?)').run(id,user.id,messageId,remindAt,now());
    return json(res,201,{reminder:{id,messageId,remindAt,body:message.body}});
  }
  if(path==='/api/conversations' && req.method==='GET'){
    const user=currentUser(req);if(!user)return json(res,401,{error:'Sign in to view conversations.'});
    const conversations=db.prepare(`SELECT c.id,c.kind,c.name,c.created_at AS createdAt FROM conversations c
      JOIN conversation_members m ON m.conversation_id=c.id WHERE m.user_id=? ORDER BY c.created_at DESC`).all(user.id).filter(room=>room.kind!=='direct'||canAccessConversation(user.id,room.id));
    for(const conversation of conversations){
      conversation.members=db.prepare('SELECT u.id,u.username FROM conversation_members m JOIN users u ON u.id=m.user_id WHERE m.conversation_id=? ORDER BY u.username COLLATE NOCASE').all(conversation.id);
      conversation.label=conversation.kind==='direct'?(conversation.members.find(member=>member.id!==user.id)?.username||'Conversation'):conversation.name;
      conversation.lastMessage=db.prepare('SELECT body,created_at AS createdAt FROM messages WHERE conversation_id=? ORDER BY created_at DESC LIMIT 1').get(conversation.id)||null;
    }
    return json(res,200,{conversations});
  }
  if(path==='/api/conversations' && req.method==='POST'){
    const user=currentUser(req);if(!user)return json(res,401,{error:'Sign in to start a conversation.'});
    const data=await body(req), requested=Array.isArray(data.usernames)?data.usernames:[];
    const usernames=[...new Set(requested.map(name=>String(name).trim()).filter(Boolean))];
    if(usernames.length<1||usernames.length>19)return json(res,400,{error:'Choose between 1 and 19 other people.'});
    const others=usernames.map(name=>db.prepare('SELECT id,username FROM users WHERE username=? COLLATE NOCASE').get(name)).filter(Boolean);
    if(others.length!==usernames.length)return json(res,404,{error:'One or more usernames were not found.'});
    if(others.some(other=>other.id===user.id))return json(res,400,{error:'You cannot start a conversation with yourself.'});
    const kind=others.length===1?'direct':'group',memberIds=[user.id,...others.map(other=>other.id)].sort();
    const requestedName=String(data.name||'').trim();
    if(kind==='group'&&(requestedName.length<2||requestedName.length>48))return json(res,400,{error:'Group names must contain 2–48 characters.'});
    const uniqueKey=kind==='direct'?`direct:${memberIds.join(':')}`:`group:${randomUUID()}`;
    const existing=kind==='direct'?db.prepare('SELECT id FROM conversations WHERE unique_key=?').get(uniqueKey):null;
    if(memberIds.some((id,i)=>memberIds.slice(i+1).some(other=>blocked(db,id,other))))return json(res,403,{error:'Contact indisponible.'});
    if(existing)return json(res,200,{conversation:{id:existing.id,kind,label:others[0].username}});
    if(others.some(other=>!acceptsInvite(db,user.id,other.id)))return json(res,403,{error:'Les préférences du destinataire empêchent cette invitation.'});
    const id=randomUUID(),createdAt=now();
    db.exec('BEGIN IMMEDIATE');
    try{
      db.prepare('INSERT INTO conversations(id,kind,name,unique_key,created_by,created_at) VALUES(?,?,?,?,?,?)').run(id,kind,kind==='group'?requestedName:'',uniqueKey,user.id,createdAt);
      const addMember=db.prepare('INSERT INTO conversation_members(conversation_id,user_id,joined_at) VALUES(?,?,?)');
      for(const memberId of memberIds)addMember.run(id,memberId,createdAt);
      db.exec('COMMIT');
    }catch(error){db.exec('ROLLBACK');throw error;}
    return json(res,201,{conversation:{id,kind,label:kind==='group'?requestedName:others[0].username,members:memberIds}});
  }
  const conversationMessages=path.match(/^\/api\/conversations\/([a-zA-Z0-9-]+)\/messages$/);
  if(conversationMessages && req.method==='GET'){
    const user=currentUser(req),conversationId=conversationMessages[1];if(!user)return json(res,401,{error:'Sign in to view messages.'});
    if(!canAccessConversation(user.id,conversationId))return json(res,403,{error:'You are not a participant in this conversation.'});
    return json(res,200,messageHistory(db,conversationId,true,url.searchParams));
  }
  if(conversationMessages && req.method==='POST'){
    const user=currentUser(req),conversationId=conversationMessages[1];if(!user)return json(res,401,{error:'Sign in to send messages.'});
    if(!canAccessConversation(user.id,conversationId))return json(res,403,{error:'You are not a participant in this conversation.'});
    const data=await body(req),message=String(data.body||'').trim();
    if(!message||message.length>2000)return json(res,400,{error:'Messages must contain 1–2,000 characters.'});
    if(limited(req,'message',30,60*1000))return json(res,429,{error:'You are sending messages too quickly.'});
    const result={id:randomUUID(),body:message,createdAt:now(),username:user.username,conversationId};
    db.prepare('INSERT INTO messages(id,channel,conversation_id,user_id,body,created_at) VALUES(?,?,?,?,?,?)').run(result.id,`dm:${conversationId}`,conversationId,user.id,message,result.createdAt);
    sendToConversation(conversationId,{type:'message',message:result});
    notifyMentions(result);
    return json(res,201,{message:result});
  }
  if (path === '/api/servers' && req.method === 'GET') {
    const user = currentUser(req);
    if (!user) return json(res,401,{error:'Sign in to view communities.'});
    const servers = db.prepare(`SELECT s.id,s.name,s.owner_id AS ownerId,m.role FROM servers s
      JOIN server_members m ON m.server_id=s.id WHERE m.user_id=? ORDER BY s.created_at`).all(user.id);
    for (const server of servers) {
      server.canManage = server.role === 'owner' || server.role === 'admin';
      server.channels = db.prepare('SELECT id,name,kind,topic,position,category,private FROM channels WHERE server_id=? ORDER BY position,created_at').all(server.id).filter(item=>canAccessChannel(user.id,item.id));
    }
    return json(res,200,{servers});
  }
  if (path === '/api/servers' && req.method === 'POST') {
    const user = currentUser(req);
    if (!user) return json(res,401,{error:'Sign in to create a community.'});
    const data=await body(req), name=String(data.name||'').trim();
    if (name.length<2 || name.length>48) return json(res,400,{error:'Community names must contain 2–48 characters.'});
    const id=randomUUID(), channelId=randomUUID(), createdAt=now();
    db.prepare('INSERT INTO servers(id,name,owner_id,created_at) VALUES(?,?,?,?)').run(id,name,user.id,createdAt);
    db.prepare("INSERT INTO server_members(server_id,user_id,role,joined_at) VALUES(?,?,'owner',?)").run(id,user.id,createdAt);
    db.prepare('INSERT INTO channels(id,server_id,name,position,created_at) VALUES(?,?,?,?,?)').run(channelId,id,'général',0,createdAt);
    return json(res,201,{server:{id,name,ownerId:user.id,role:'owner',canManage:true,channels:[{id:channelId,name:'général',kind:'text',topic:'',position:0}]}});
  }
  const channelRoute=path.match(/^\/api\/servers\/([a-zA-Z0-9-]+)\/channels$/);
  const memberRoute=path.match(/^\/api\/servers\/([a-zA-Z0-9-]+)\/members$/);
  if(memberRoute && req.method==='GET') {
    const user=currentUser(req),serverId=memberRoute[1];
    if(!user)return json(res,401,{error:'Sign in to view community members.'});
    if(!db.prepare('SELECT 1 FROM server_members WHERE server_id=? AND user_id=?').get(serverId,user.id))return json(res,403,{error:'You are not a member of this community.'});
    const members=db.prepare('SELECT u.id,u.username,m.role FROM server_members m JOIN users u ON u.id=m.user_id WHERE m.server_id=? ORDER BY CASE m.role WHEN \'owner\' THEN 0 WHEN \'admin\' THEN 1 ELSE 2 END,u.username COLLATE NOCASE').all(serverId);
    return json(res,200,{members});
  }
  const rolesRoute=path.match(/^\/api\/servers\/([a-zA-Z0-9-]+)\/roles$/);
  if(rolesRoute){
    const user=currentUser(req),serverId=rolesRoute[1];if(!user)return json(res,401,{error:'Sign in to manage roles.'});
    if(req.method==='GET'){
      if(!db.prepare('SELECT 1 FROM server_members WHERE server_id=? AND user_id=?').get(serverId,user.id))return json(res,403,{error:'You are not a member of this community.'});
      const roles=db.prepare('SELECT id,name,permissions FROM server_roles WHERE server_id=? ORDER BY created_at').all(serverId).map(row=>({...row,permissions:JSON.parse(row.permissions)}));
      return json(res,200,{roles});
    }
    if(req.method==='POST'){
      if(!canManageServer(user.id,serverId))return json(res,403,{error:'Only community owners and admins can manage roles.'});
      const data=await body(req),name=String(data.name||'').trim(),permissions=data.permissions||{};
      const permissionKeys=['view_channel','send_messages','manage_messages','manage_channels','manage_server'];
      if(name.length<2||name.length>32)return json(res,400,{error:'Role names must contain 2–32 characters.'});
      if(!permissions||typeof permissions!=='object'||Array.isArray(permissions)||Object.keys(permissions).some(key=>!permissionKeys.includes(key))||Object.values(permissions).some(value=>typeof value!=='boolean'))return json(res,400,{error:'Role permissions must use supported permission names and boolean values.'});
      const id=randomUUID();try{db.prepare('INSERT INTO server_roles(id,server_id,name,permissions,created_at) VALUES(?,?,?,?,?)').run(id,serverId,name,JSON.stringify(permissions),now())}catch(error){if(String(error.message).includes('UNIQUE'))return json(res,409,{error:'A role with that name already exists.'});throw error}
      return json(res,201,{role:{id,name,permissions}});
    }
  }
  const roleAssignRoute=path.match(/^\/api\/servers\/([a-zA-Z0-9-]+)\/roles\/([a-zA-Z0-9-]+)\/members$/);
  if(roleAssignRoute&&req.method==='POST'){
    const user=currentUser(req),[,serverId,roleId]=roleAssignRoute;if(!user)return json(res,401,{error:'Sign in to assign roles.'});
    if(!canManageServer(user.id,serverId))return json(res,403,{error:'Only community owners and admins can assign roles.'});
    const data=await body(req),username=String(data.username||'').trim(),target=db.prepare('SELECT id FROM users WHERE username=? COLLATE NOCASE').get(username);
    if(!target||!db.prepare('SELECT 1 FROM server_members WHERE server_id=? AND user_id=?').get(serverId,target.id))return json(res,404,{error:'Community member not found.'});
    if(!db.prepare('SELECT 1 FROM server_roles WHERE id=? AND server_id=?').get(roleId,serverId))return json(res,404,{error:'Role not found.'});
    db.prepare('INSERT OR IGNORE INTO member_custom_roles(server_id,user_id,role_id) VALUES(?,?,?)').run(serverId,target.id,roleId);
    enforceVoiceAccess();
    return json(res,200,{ok:true});
  }
  const channelPermissionsRoute=path.match(/^\/api\/channels\/([a-zA-Z0-9-]+)\/permissions$/);
  if(channelPermissionsRoute&&req.method==='PUT'){
    const user=currentUser(req),channel=db.prepare('SELECT id,server_id FROM channels WHERE id=?').get(channelPermissionsRoute[1]);
    if(!user)return json(res,401,{error:'Sign in to manage channel permissions.'});if(!channel)return json(res,404,{error:'Channel not found.'});
    if(!canManageServer(user.id,channel.server_id))return json(res,403,{error:'Only community owners and admins can manage channel permissions.'});
    const data=await body(req),roleId=String(data.roleId||''),permissions=data.permissions||{},valid=['view_channel','send_messages','manage_messages'];
    if(!db.prepare('SELECT 1 FROM server_roles WHERE id=? AND server_id=?').get(roleId,channel.server_id))return json(res,404,{error:'Role not found.'});
    if(!permissions||typeof permissions!=='object'||Array.isArray(permissions)||Object.keys(permissions).some(key=>!valid.includes(key))||Object.values(permissions).some(value=>typeof value!=='boolean'))return json(res,400,{error:'Channel permissions must use supported permission names and boolean values.'});
    db.prepare('INSERT INTO channel_role_permissions(channel_id,role_id,permissions) VALUES(?,?,?) ON CONFLICT(channel_id,role_id) DO UPDATE SET permissions=excluded.permissions').run(channel.id,roleId,JSON.stringify(permissions));
    enforceVoiceAccess();
    return json(res,200,{ok:true});
  }
  const inviteRoute=path.match(/^\/api\/servers\/([a-zA-Z0-9-]+)\/invites$/);
  if(inviteRoute && req.method==='POST'){
    const user=currentUser(req),serverId=inviteRoute[1];
    if(!user)return json(res,401,{error:'Sign in to create an invitation.'});
    if(!canManageServer(user.id,serverId))return json(res,403,{error:'Only community owners and admins can create invitations.'});
    const {hours=168,maxUses=10}=await body(req);
    if(!Number.isInteger(hours)||hours<1||hours>720||!Number.isInteger(maxUses)||maxUses<1||maxUses>100)return json(res,400,{error:'Choisis entre 1 et 720 heures et entre 1 et 100 utilisations.'});
    if(!currentUser(req)||!canManageServer(user.id,serverId))return json(res,403,{error:'Gestion des invitations interdite.'});
    const code=randomBytes(8).toString('hex'),createdAt=now(),expiresAt=createdAt+hours*3600000;
    db.prepare('INSERT INTO server_invites(code,server_id,created_by,created_at,expires_at,max_uses) VALUES(?,?,?,?,?,?)').run(code,serverId,user.id,createdAt,expiresAt,maxUses);
    return json(res,201,{invite:{code,expiresAt,maxUses}});
  }
  const joinRoute=path.match(/^\/api\/invites\/([a-f0-9]{16})\/join$/i);
  if(joinRoute && req.method==='POST'){
    const user=currentUser(req);
    if(!user)return json(res,401,{error:'Sign in to join a community.'});
    const invite=db.prepare('SELECT * FROM server_invites WHERE code=?').get(joinRoute[1]);
    if(!invite || invite.expires_at<=now() || invite.uses>=invite.max_uses)return json(res,404,{error:'This invitation is invalid, expired, or full.'});
    if(db.prepare("SELECT 1 FROM sanctions WHERE server_id=? AND user_id=? AND kind='ban'").get(invite.server_id,user.id))return json(res,403,{error:'Accès à cette communauté suspendu.'});
    const already=db.prepare('SELECT 1 FROM server_members WHERE server_id=? AND user_id=?').get(invite.server_id,user.id);
    if(already)return json(res,409,{error:'You are already a member of this community.'});
    db.exec('BEGIN IMMEDIATE');
    try{
      const current=db.prepare('SELECT uses,expires_at,max_uses FROM server_invites WHERE code=?').get(invite.code);
      if(!current || current.expires_at<=now() || current.uses>=current.max_uses){db.exec('ROLLBACK');return json(res,404,{error:'This invitation is invalid, expired, or full.'});}
      db.prepare("INSERT INTO server_members(server_id,user_id,role,joined_at) VALUES(?,?,'member',?)").run(invite.server_id,user.id,now());
      db.prepare("DELETE FROM sanctions WHERE server_id=? AND user_id=? AND kind='kick'").run(invite.server_id,user.id);
      db.prepare('UPDATE server_invites SET uses=uses+1 WHERE code=?').run(invite.code);db.exec('COMMIT');
    }catch(error){db.exec('ROLLBACK');throw error;}
    return json(res,200,{ok:true,serverId:invite.server_id});
  }
  if (channelRoute && req.method === 'POST') {
    const user=currentUser(req), serverId=channelRoute[1];
    if (!user) return json(res,401,{error:'Sign in to manage channels.'});
    if (!canManageServer(user.id,serverId)) return json(res,403,{error:'Only community owners and admins can create channels.'});
    const data=await body(req), name=String(data.name||'').trim().toLowerCase().replace(/\s+/g,'-'), kind=data.kind==='forum'?'forum':'text';
    if (!/^[\p{L}\p{N}_-]{2,48}$/u.test(name)) return json(res,400,{error:'Use 2–48 letters, numbers, underscores, or hyphens.'});
    const category=data.category??'', restricted=data.private??false;
    if(typeof category!=='string'||category.trim().length>48||typeof restricted!=='boolean')return json(res,400,{error:'Catégorie ou visibilité invalide.'});
    if(currentUser(req)?.id!==user.id||!canManageServer(user.id,serverId))return json(res,403,{error:'Administration requise.'});
    const id=randomUUID();
    try { db.prepare('INSERT INTO channels(id,server_id,name,kind,category,private,position,created_at) VALUES(?,?,?,?,?,?,?,?)').run(id,serverId,name,kind,category.trim(),Number(restricted),db.prepare('SELECT COALESCE(MAX(position),-1)+1 AS n FROM channels WHERE server_id=?').get(serverId).n,now()); }
    catch(error) { if (String(error.message).includes('UNIQUE')) return json(res,409,{error:'That channel name is already in use.'}); throw error; }
    return json(res,201,{channel:{id,name,kind,category:category.trim(),private:Number(restricted),topic:'',position:0}});
  }
  if (path === '/api/messages' && req.method === 'GET') {
    const user = currentUser(req);
    if (!user) return json(res,401,{error:'Sign in to view messages.'});
    const legacy = url.searchParams.get('channel');
    const channelId = url.searchParams.get('channelId') || defaultChannelIds.get(legacy || 'general');
    if (!channelId) return json(res,404,{error:'Channel not found.'});
    if (!canAccessChannel(user.id,channelId)) return json(res,403,{error:'You do not have access to this channel.'});
    return json(res,200,messageHistory(db,channelId,false,url.searchParams));
  }
  if (path === '/api/messages' && req.method === 'POST') {
    const user = currentUser(req);
    if (!user) return json(res,401,{error:'Sign in to send messages.'});
    const data = await body(req), legacy=String(data.channel||''), channelId=String(data.channelId||defaultChannelIds.get(legacy)||''), message = String(data.body || '').trim();
    const channel=canAccessChannel(user.id,channelId);
    if (!channel) return json(res,channelId?403:404,{error:channelId?'You do not have access to this channel.':'Channel not found.'});
    if(!hasChannelPermission(user.id,channelId,'send_messages'))return json(res,403,{error:'You do not have permission to send messages in this channel.'});
    if (!message || message.length > 2000) return json(res,400,{error:'Messages must contain 1–2,000 characters.'});
    if (limited(req,'message',30,60*1000)) return json(res,429,{error:'You are sending messages too quickly.'});
    const createdAt = now(), id = randomUUID();
    db.prepare('INSERT INTO messages(id,channel,channel_id,user_id,body,created_at) VALUES(?,?,?,?,?,?)').run(id,legacy||channelId,channelId,user.id,message,createdAt);
    const result={id,body:message,createdAt,username:user.username,channelId};
    sendToChannel(channelId,{type:'message',message:result});
    notifyMentions(result);
    return json(res,201,{message:result});
  }
  return json(res,404,{error:'Not found.'});
}

const server = createServer(async (req,res) => {
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('X-Frame-Options','DENY');
  res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:; connect-src 'self' ws: wss:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
  try {
    const url = new URL(req.url,'http://localhost');
    if (url.pathname.startsWith('/api/')) return await api(req,res,url);
    if (req.method !== 'GET' && req.method !== 'HEAD') return json(res,405,{error:'Method not allowed.'});
    const path = url.pathname === '/' ? '/index.html' : url.pathname;
    if (!['/index.html','/styles.css','/app.js','/voice.js','/workspace.js','/workspace.css','/call-stats.js','/message-menu.js','/markdown.js','/markdown-it.js'].includes(path)) return json(res,404,{error:'Not found.'});
    const file = await readFile(path==='/markdown-it.js' ? resolve(root,'node_modules/markdown-it/dist/browser/markdown-it.umd.min.js') : resolve(publicDir,path.slice(1)));
    res.writeHead(200,{'Content-Type':mime[extname(path)],'Cache-Control':'no-cache'});
    res.end(req.method === 'HEAD' ? undefined : file);
  } catch (error) {
    if (!res.headersSent) json(res,error.status || 500,{error:error.status ? error.message : 'Something went wrong.'});
  }
});
const wss = new WebSocketServer({noServer:true,clientTracking:false,maxPayload:16*1024});
server.on('upgrade',(req,socket,head)=>{
  try {
    const url=new URL(req.url,'http://localhost');
    const origin=req.headers.origin;
    if(url.pathname!=='/socket' || !originAllowed(req, origin)) { socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');socket.destroy();return; }
    const user=currentUser(req);
    if(!user) { socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');socket.destroy();return; }
    const sessionHash=hashToken(cookies(req).orbit_session);
    const session=db.prepare('SELECT expires_at FROM sessions WHERE token_hash=?').get(sessionHash);
    wss.handleUpgrade(req,socket,head,ws=>{
      ws.user=user;ws.sessionHash=sessionHash;ws.channels=new Set();sockets.add(ws);
      const expiry=setTimeout(()=>ws.close(4001,'Session expired'),Math.max(1,session.expires_at-now()));
      ws.once('close',()=>clearTimeout(expiry));
      wss.emit('connection',ws,req);
    });
  } catch { socket.destroy(); }
});
function voicePeers(ws) {
  return [...sockets].filter(peer=>peer!==ws && peer.readyState===WebSocket.OPEN && peer.voiceRoom===ws.voiceRoom);
}
function leaveVoice(ws) {
  if(!ws.voiceRoom)return;
  for(const peer of voicePeers(ws))peer.send(JSON.stringify({type:'voice-left',id:ws.voiceId}));
  ws.voiceRoom=null;
}
function canJoinVoice(user,room){
  return room.startsWith('dm:')?canAccessConversation(user,room.slice(3)):canAccessChannel(user,room)&&!roomTimeout.get(room,user,now());
}
function enforceVoiceAccess(){
  for(const ws of sockets){
    if(ws.voiceRoom&&!canJoinVoice(ws.user.id,ws.voiceRoom)){
      leaveVoice(ws);
      if(ws.readyState===WebSocket.OPEN)ws.send(JSON.stringify({type:'voice-denied',error:'Accès au vocal retiré.'}));
    }
  }
}
function voiceEvent(ws,data) {
  if(data.type==='voice-leave'){leaveVoice(ws);return}
  if(data.type==='voice-join'){
    leaveVoice(ws);
    if(typeof data.channelId!=='string'||!canJoinVoice(ws.user.id,data.channelId)){
      ws.send(JSON.stringify({type:'voice-denied',error:'Salon inaccessible.'}));return;
    }
    ws.camera=false;ws.voiceRoom=data.channelId;
    const peers=voicePeers(ws);
    if(peers.length>=8){ws.voiceRoom=null;ws.send(JSON.stringify({type:'voice-denied',error:'Le vocal est complet.'}));return}
    const member=peer=>({id:peer.voiceId,name:peer.user.username,camera:!!peer.camera});
    ws.send(JSON.stringify({type:'voice-ready',channelId:ws.voiceRoom,peers:peers.map(member)}));
    for(const peer of peers)peer.send(JSON.stringify({type:'voice-member',peer:member(ws)}));
    return;
  }
  if(data.type==='voice-camera'&&ws.voiceRoom&&typeof data.enabled==='boolean'&&ws.camera!==data.enabled){
    ws.camera=data.enabled;
    for(const peer of voicePeers(ws))peer.send(JSON.stringify({type:'voice-camera',id:ws.voiceId,enabled:data.enabled}));
    return;
  }
  if(data.type!=='voice-signal'||!ws.voiceRoom)return;
  const peer=voicePeers(ws).find(item=>item.voiceId===data.to);
  if(!peer||!canJoinVoice(ws.user.id,ws.voiceRoom)||!canJoinVoice(peer.user.id,ws.voiceRoom))return;
  const signal=data.signal;
  if(!signal||typeof signal!=='object')return;
  if(!(['offer','answer'].includes(signal.type)&&typeof signal.sdp==='string') && typeof signal.candidate!=='string')return;
  peer.send(JSON.stringify({type:'voice-signal',from:ws.voiceId,signal}));
}
wss.on('connection',ws=>{
  ws.voiceId=randomUUID();ws.once('close',()=>leaveVoice(ws));
  ws.send(JSON.stringify({type:'ready'}));
  let remaining=160,windowEnds=now()+10000;
  ws.on('message',raw=>{
    if(now()>=windowEnds){remaining=160;windowEnds=now()+10000}
    if(--remaining<0){ws.close(1008,'Event limit');return}
    let data;try{data=JSON.parse(raw.toString())}catch{return}
    if(!data||typeof data!=='object'||Array.isArray(data))return;
    if(typeof data.type==='string'&&data.type.startsWith('voice-')){voiceEvent(ws,data);return}
    if(data.type==='typing'){
      const {channelId,conversationId}=data;
      if(!!channelId===!!conversationId||typeof (channelId||conversationId)!=='string')return;
      const key=channelId?'channel:'+channelId:'conversation:'+conversationId;
      if(!ws.channels.has(key)||now()<(ws.nextTyping||0))return;
      if(channelId?!hasChannelPermission(ws.user.id,channelId,'send_messages'):!canAccessConversation(ws.user.id,conversationId))return;
      ws.nextTyping=now()+1800;
      const event={type:'typing',channelId,conversationId,username:ws.user.username};
      if(channelId)sendToChannel(channelId,event);else sendToConversation(conversationId,event);
      return;
    }
    if(data.type==='subscribe' && (typeof data.channelId==='string'||typeof data.conversationId==='string')) {
      const channelId=data.channelId,conversationId=data.conversationId;
      if ((channelId!==undefined && typeof channelId!=='string') || (conversationId!==undefined && typeof conversationId!=='string') || Boolean(channelId)===Boolean(conversationId))return;
      const subscription=channelId?`channel:${channelId}`:`conversation:${conversationId}`;
      if(ws.channels.size>=50 && !ws.channels.has(subscription)) { ws.send(JSON.stringify({type:'error',error:'Subscription limit reached.'}));return; }
      if(channelId&&!canAccessChannel(ws.user.id,channelId)) { ws.send(JSON.stringify({type:'error',error:'Channel access denied.',channelId}));return; }
      if(conversationId&&!canAccessConversation(ws.user.id,conversationId)) { ws.send(JSON.stringify({type:'error',error:'Conversation access denied.',conversationId}));return; }
      ws.channels.add(subscription);ws.send(JSON.stringify({type:'subscribed',channelId,conversationId}));
    } else if(data.type==='unsubscribe') {
      if(typeof data.channelId==='string')ws.channels.delete(`channel:${data.channelId}`);
      if(typeof data.conversationId==='string')ws.channels.delete(`conversation:${data.conversationId}`);
    }
  });
  ws.on('close',()=>sockets.delete(ws));
  ws.on('error',()=>sockets.delete(ws));
});
const heartbeat=setInterval(()=>{
  for(const ws of sockets) if(ws.readyState===WebSocket.OPEN) {
    if(ws.isAlive===false) {ws.terminate();sockets.delete(ws);continue;}
    ws.isAlive=false;ws.ping();
  }
},30000).unref();
const reminderTimer=setInterval(()=>{
  const due=db.prepare('SELECT r.id,r.user_id,r.message_id,m.body,m.channel_id,m.conversation_id FROM reminders r JOIN messages m ON m.id=r.message_id WHERE r.delivered_at IS NULL AND r.remind_at<=? ORDER BY r.remind_at LIMIT 50').all(now());
  for(const reminder of due){
    const createdAt=now(),id=randomUUID(),bodyText=`Rappel : ${reminder.body}`;
    const changed=db.prepare('UPDATE reminders SET delivered_at=? WHERE id=? AND delivered_at IS NULL').run(createdAt,reminder.id);
    if(!changed.changes)continue;
    if(reminder.channel_id?!canAccessChannel(reminder.user_id,reminder.channel_id):!canAccessConversation(reminder.user_id,reminder.conversation_id))continue;
    db.prepare('INSERT INTO user_notifications(id,user_id,kind,body,message_id,created_at) VALUES(?,?,?,?,?,?)').run(id,reminder.user_id,'reminder',bodyText,reminder.message_id,createdAt);
    sendToUser(reminder.user_id,{type:'notification',notification:{id,kind:'reminder',body:bodyText,messageId:reminder.message_id,createdAt}});
  }
},5000).unref();
wss.on('connection',ws=>ws.on('pong',()=>{ws.isAlive=true}));
server.listen(port,host,() => {
  actualPort = server.address().port;
  if (!production) publicOrigin = `http://127.0.0.1:${actualPort}`;
  const ready = { type:'ready', url:publicOrigin, lanMode, port:actualPort };
  if (process.parentPort) process.parentPort.postMessage(ready);
  else console.log(`Orbit is running at ${publicOrigin}`);
});
function shutdown() { clearInterval(heartbeat);clearInterval(reminderTimer);for(const ws of sockets)ws.close(1001,'Server shutting down');wss.close();server.close(()=>{db.close();process.exit(0)}); }
process.on('SIGINT',shutdown);
process.on('SIGTERM',shutdown);
process.parentPort?.on('message',event=>{if(event.data?.type==='shutdown')shutdown()});
