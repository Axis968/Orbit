import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {otp,base32,verifyLoginFactor,factorMigration} from '../backend/factors.mjs';
import {createHash} from 'node:crypto';
test('TOTP vector, replay rejection and one-use recovery code',()=>{
 const seed=Buffer.from('12345678901234567890');
 assert.equal(otp(seed,1),'287082');assert.equal(base32(Buffer.from('foobar')),'MZXW6YTBOI');
 const db=new DatabaseSync(':memory:');db.exec("CREATE TABLE users(id TEXT PRIMARY KEY);INSERT INTO users VALUES('u')");
 try{
 factorMigration.apply(db);db.prepare("INSERT INTO factors VALUES('u',?,1,0,-1)").run(seed);
 assert.equal(verifyLoginFactor(db,'u','287082',59000),true);assert.equal(verifyLoginFactor(db,'u','287082',59000),false);
 const recovery='f'.repeat(24);db.prepare("INSERT INTO recovery_codes VALUES('u',?)").run(createHash('sha256').update(recovery).digest('hex'));
 assert.equal(verifyLoginFactor(db,'u',recovery,59000),true);assert.equal(verifyLoginFactor(db,'u',recovery,59000),false);
 }finally{db.close()}
});
