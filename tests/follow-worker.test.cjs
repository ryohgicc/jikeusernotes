const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
function worker(){
  const data={}, listeners=[],events={};let now=100000;
  const context=vm.createContext({importScripts:()=>{},setTimeout:()=>{},Date:{now:()=>now},URL,chrome:{runtime:{id:'extension',onMessage:{addListener:fn=>listeners.push(fn)}},
    tabs:{onCreated:{addListener:fn=>events.created=fn},onRemoved:{addListener:fn=>events.removed=fn}},storage:{session:{
      get:async key=>({[key]:data[key]}),set:async values=>Object.assign(data,structuredClone(values)),remove:async keys=>{for(const k of Array.isArray(keys)?keys:[keys])delete data[k];}
    }}}});
  for(const name of ['follow-data.js','follow-worker.js'])vm.runInContext(fs.readFileSync(path.join(__dirname,'..',name),'utf8'),context);
  const request=(id,type,extra={},url='https://web.okjike.com/u/author')=>new Promise(resolve=>{
    const accepted=listeners[0]({type,account:'account-a',user:'author',...extra},{id:'extension',tab:{id},url},resolve);
    if(!accepted)resolve(undefined);
  });
  return {events,request,time:v=>now=v};
}
const source={postId:'original',author:'author',authorName:'作者',type:'post',excerpt:'内容'};
test('new-tab source requires its opener, matching account and target; claims are consumed once',async()=>{
  const w=worker();await w.request(1,'jkn.follow.open',{source});w.time(100100);w.events.created({id:2,openerTabId:1});
  const result=await w.request(2,'jkn.follow.claim');assert.equal(result.trail.source.postId,'original');
  assert.equal((await w.request(2,'jkn.follow.claim')).trail,undefined);
  assert.equal((await w.request(3,'jkn.follow.claim')).trail,undefined);
});
test('ambiguous, expired, wrong-account and unrelated-opener trails are rejected',async()=>{
  for(const mode of ['ambiguous','expired','account','opener']){
    const w=worker();await w.request(1,'jkn.follow.open',{source});
    if(mode==='ambiguous')await w.request(1,'jkn.follow.open',{source:{...source,postId:'another'}});
    w.events.created({id:2,openerTabId:mode==='opener'?3:1});
    if(mode==='expired')w.time(111000);
    const result=await w.request(2,'jkn.follow.claim',mode==='account'?{account:'account-b'}:{});
    assert.equal(result.trail,undefined,mode);
  }
});
test('non-Jike senders and wrong target routes cannot claim a source',async()=>{
  const w=worker();assert.equal(await w.request(1,'jkn.follow.open',{source},'https://example.com/u/author'),undefined);
  await w.request(1,'jkn.follow.open',{source});w.events.created({id:2,openerTabId:1});
  assert.equal((await w.request(2,'jkn.follow.claim',{},'https://web.okjike.com/u/other')).trail,undefined);
});
test('tab creation before the click message still associates the source within the allowed window',async()=>{
  const w=worker();w.events.created({id:2,openerTabId:1});
  w.time(100100);await w.request(1,'jkn.follow.open',{source});
  const result=await w.request(2,'jkn.follow.claim');assert.equal(result.trail?.source.postId,'original');
});
test('a click arriving too late after tab creation cannot attach a source',async()=>{
  const w=worker();w.events.created({id:2,openerTabId:1});
  w.time(100501);await w.request(1,'jkn.follow.open',{source});
  assert.equal((await w.request(2,'jkn.follow.claim')).trail,undefined);
});
test('a later open cannot revive a tab association that was already consumed',async()=>{
  const w=worker();await w.request(1,'jkn.follow.open',{source});w.events.created({id:2,openerTabId:1});
  assert.equal((await w.request(2,'jkn.follow.claim')).trail.source.postId,'original');
  w.time(100100);await w.request(1,'jkn.follow.open',{source:{...source,postId:'another'}});
  assert.equal((await w.request(2,'jkn.follow.claim')).trail,undefined);
});
