import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {messageHistory,historyMigration} from '../backend/history.mjs';
test('page forward and backward across equal timestamps without duplicates',()=>{
  const db=new DatabaseSync(':memory:');
  db.exec("CREATE TABLE messages(id TEXT PRIMARY KEY,body,user_id,channel_id,conversation_id,created_at); CREATE TABLE users(id,username); CREATE TABLE attachments(message_id,mime); INSERT INTO users VALUES('u','Alice')");
  historyMigration.apply(db);
  const insert=db.prepare("INSERT INTO messages VALUES(?,'test','u','room',NULL,100)");
  for(let i=0;i<320;i++)insert.run(String(i).padStart(3,'0'));
  function page(direction,edge){return messageHistory(db,'room',false,new URLSearchParams(edge?{direction,cursor:edge.id,time:edge.createdAt}:{}))}
  const latest=page(),mid=page('before',latest.messages[0]),early=page('before',mid.messages[0]),first=page('before',early.messages[0]);
  assert.equal(first.older,false);assert.equal(latest.newer,false);
  assert.equal(new Set([...latest.messages,...mid.messages,...early.messages,...first.messages].map(m=>m.id)).size,320);
  assert.deepEqual(page('after',mid.messages.at(-1)).messages,latest.messages);
  assert.throws(()=>messageHistory(db,'room',false,new URLSearchParams({direction:'before'})));
  db.close();
});
