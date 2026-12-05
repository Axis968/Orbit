import test from 'node:test';
import assert from 'node:assert/strict';
import permissions from '../desktop/permissions.cjs';
test('only the Orbit main frame receives supported device permissions',()=>{
  let check,request;
  const origin='http://127.0.0.1:34001';
  const content={isDestroyed:()=>false,getURL:()=>origin,session:{
    setPermissionCheckHandler(fn){check=fn},setPermissionRequestHandler(fn){request=fn}
  }};
  permissions.configurePermissions(content,origin);
  for(const [sender,type,url,isMainFrame,expected] of [
    [content,'media',origin,true,true],[content,'media',origin,false,false],
    [content,'media',origin+'0',true,false],[null,'media',origin,true,false],
    [content,'geolocation',origin,true,false],[content,'media','data:text/plain,test',true,false]
  ]){
    const details={isMainFrame,requestingUrl:url};
    assert.equal(check(sender,type,url,details),expected);
    request(sender,type,answer=>assert.equal(answer,expected),details);
  }
});
