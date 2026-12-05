const {test}=require('node:test');
const assert=require('node:assert/strict');
const {chooseDisplay}=require('../desktop/display-picker.cjs');
test('the display picker requires an explicit source and allows cancellation on every page',async()=>{
  const sources=Array.from({length:6},(_,n)=>({name:'Fenêtre '+n,id:String(n)}));
  async function pick(...steps){return chooseDisplay(sources,async options=>{assert.equal(options.defaultId,0);assert.equal(options.cancelId,0);return {response:steps.shift()}})}
  assert.equal(await pick(0),null);
  assert.equal(await pick(5,0),null);
  assert.equal(await pick(5,2),sources[5]);
  assert.equal(await pick(5,3,1),sources[0]);
});
