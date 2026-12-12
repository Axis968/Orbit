import {expect,test} from 'vitest';
import {merge} from './timeline';
test('overlapping replay pages retain one ordered copy',()=>{
 const entry=(seq:number)=>({seq,username:'a',body:'m',created_ms:0});
 expect(merge([entry(2),entry(3)],[entry(1),entry(2)]).map(m=>m.seq)).toEqual([1,2,3]);
});
