const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const repo = path.resolve(__dirname, '..');
const key = 'jkn.followSource.account-a:author';
let browser;
before(async () => {
  const local = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || (fs.existsSync(local) ? local : undefined), headless: true });
});
after(async () => browser?.close());
async function session(seed = {}) {
  const context = await browser.newContext();
  const data = structuredClone(seed), errors = [];
  await context.exposeBinding('__storage', async (_, { method, value }) => {
    if (method === 'get') return value == null ? data : { [value]: data[value] };
    if (method === 'set') Object.assign(data,value);
    if (method === 'remove') delete data[value];
  });
  await context.addInitScript(() => {
    window.chrome = { runtime:{id:'fixture'},storage:{onChanged:{addListener:()=>{}},local:{
      get:v=>window.__storage({method:'get',value:v}),set:v=>window.__storage({method:'set',value:v}),remove:v=>window.__storage({method:'remove',value:v})
    }}};
  });
  await context.route('https://web.okjike.com/**', route=>route.fulfill({contentType:'text/html',body:fs.readFileSync(path.join(__dirname,'follow-fixture.html'),'utf8')}));
  async function open() {
    const p=await context.newPage();p.on('pageerror',e=>errors.push(e.message));
    await p.goto('https://web.okjike.com/following');
    await p.addScriptTag({path:path.join(repo,'follow-data.js')});
    await p.addScriptTag({path:path.join(repo,'follow-source.js')});
    await p.addScriptTag({path:path.join(repo,'follow-bridge.js')});
    await p.waitForTimeout(120);
    return p;
  }
  return { data,open,close:async()=>{await context.close();assert.deepEqual(errors,[]);} };
}
const cardButton = p => p.locator('[role=dialog] button').filter({hasText:/^(已关注|关注)$/});
async function waitSaved(p,s,k=key) { await assert.doesNotReject(async()=>{for(let i=0;i<40;i++){if(s.data[k])return;await p.waitForTimeout(100);}throw Error('关注成功但未保存来源');});return s.data[k]; }

test('direct follow saves only after success, reopens persistently in native hover card and deletes without affecting old data',async()=>{
  const old={'jkn.note.author':'朋友','jkn.reading.account-a:/following':{version:1,id:'old',top:50,offset:0,savedAt:123}};
  const s=await session(old);
  try{
    const p=await s.open();await p.locator('article').first().locator('button').click();
    assert.equal(s.data[key],undefined);
    const saved=await waitSaved(p,s);assert.equal(saved.postId,'first');assert.equal(saved.version,1);
    await p.close();const reopened=await s.open();await reopened.locator('#first-author').hover();
    const panel=reopened.locator('[data-jkn-follow-panel]');await panel.waitFor();
    assert.equal(await panel.locator('strong').textContent(),'关注来源');
    assert.equal(await panel.locator('a').getAttribute('href'),'https://web.okjike.com/u/author/post/first');
    assert.equal(await panel.locator('script').count(),0);
    await panel.locator('button').click();await panel.waitFor({state:'detached'});assert.equal(s.data[key],undefined);
    for(const [k,v] of Object.entries(old)) assert.deepEqual(s.data[k],v);
  }finally{await s.close();}
});
test('a repost → original author profile → follow retains original and sharer',async()=>{
  const s=await session();try{const p=await s.open();await p.locator('#original-author').click();await p.locator('main button').click();
    const saved=await waitSaved(p,s);assert.equal(saved.postId,'first');assert.equal(saved.via.author,'sharer');assert.equal(saved.via.postId,'repost-1');
    assert.equal(s.data['jkn.followSource.account-a:sharer'],undefined);
  }finally{await s.close();}
});
test('follow inside hover card and from its profile link keeps the triggering post',async()=>{
  for(const profile of [false,true]){const s=await session();try{const p=await s.open();await p.locator('#second-author').hover();
    if(profile){await p.locator('[role=dialog] a').click();await p.locator('main button').click();}else await cardButton(p).click();
    assert.equal((await waitSaved(p,s)).postId,'second');
  }finally{await s.close();}}
});
test('failed follow, unknown route, expired trail, and account switching do not produce a source',async()=>{
  for(const mode of ['failure','unknown','expired','account']){const s=await session();try{const p=await s.open();
    if(mode==='unknown')await p.evaluate(()=>fixture.openUnknown());
    else await p.locator('#first-author').click();
    if(mode==='failure')await p.evaluate(()=>fixture.fail(true));
    if(mode==='expired')await p.clock.setFixedTime(new Date(Date.now()+11*60000));
    if(mode==='account')await p.evaluate(()=>fixture.account('account-b'));
    await p.locator('main button').click();await p.waitForTimeout(1300);assert.equal(s.data[key],undefined,mode);assert.equal(s.data['jkn.followSource.account-b:author'],undefined,mode);
  }finally{await s.close();}}
});
test('leaving profile and reentering without a source clears the old trail; subsequent visit uses newest post',async()=>{
  const s=await session();try{const p=await s.open();await p.locator('#first-author').click();
    await p.evaluate(()=>{history.pushState({},'','/explore');dispatchEvent(new Event('jkn-navigation'));fixture.feed();});
    await p.evaluate(()=>fixture.openUnknown());await p.locator('main button').click();await p.waitForTimeout(1300);assert.equal(s.data[key],undefined);
    await p.evaluate(()=>{fixture.following(false);history.pushState({},'','/following');dispatchEvent(new Event('jkn-navigation'));fixture.feed();});
    await p.locator('#second-author').click();await p.locator('main button').click();assert.equal((await waitSaved(p,s)).postId,'second');
  }finally{await s.close();}
});
test('missing and malformed saved records stay hidden; successful unfollow removes the old source',async()=>{
  const s=await session({[key]:{version:1,postId:'x',author:'author',type:'post',authorName:'x',excerpt:'x',followedAt:123}});
  try{const p=await s.open();await p.evaluate(()=>{fixture.following(true);fixture.feed();});await p.locator('#first-author').hover();await p.locator('[data-jkn-follow-panel]').waitFor();
    await cardButton(p).click();await p.waitForTimeout(1500);assert.equal(s.data[key],undefined);assert.equal(await p.locator('[data-jkn-follow-panel]').count(),0);
    await p.evaluate(()=>{chrome.runtime.id=null;dispatchEvent(new Event('jkn-context-expired'));fixture.feed();});await p.locator('#first-author').click();await p.locator('main button').click();await p.waitForTimeout(1000);assert.equal(s.data[key],undefined);
  }finally{await s.close();}
  const malformed=await session({[key]:{version:1,author:'author',postId:'<invalid>'}});try{const p=await malformed.open();await p.locator('#first-author').hover();await p.waitForTimeout(300);assert.equal(await p.locator('[data-jkn-follow-panel]').count(),0);}finally{await malformed.close();}
});

test('source backup roundtrip isolates namespaces; an invalid import and a failed write preserve existing data',async()=>{
  const saved={version:1,postId:'first',author:'author',authorName:'原作者',type:'post',excerpt:'快照',followedAt:123};
  const s=await session({[key]:saved,'jkn.note.author':'旧备注','jkn.reading.account-a:/following':{version:1,id:'old'}});
  try{
    const p=await s.open();
    await p.addScriptTag({path:path.join(repo,'follow-backup.js')});
    await p.evaluate(()=>JknFollowBackup.mount(document.body));
    const download=p.waitForEvent('download');await p.locator('[data-follow-export]').click();
    const data=JSON.parse(fs.readFileSync(await (await download).path(),'utf8'));
    assert.deepEqual(data,{format:'jike-follow-sources-v1',sources:{[key]:saved}});
    const upload=async value=>p.locator('[data-follow-import]').setInputFiles({name:'sources.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(value))});
    const changed={...saved,excerpt:'更新后的快照'};
    await upload({format:data.format,sources:{[key]:changed}});await p.waitForFunction(()=>document.querySelector('[data-follow-status]').textContent.includes('已合并'));
    assert.equal(s.data[key].excerpt,changed.excerpt);
    await upload({format:data.format,sources:{[key]:saved,'jkn.note.author':saved}});
    await p.waitForFunction(()=>document.querySelector('[data-follow-status]').textContent.includes('无效记录'));
    assert.equal(s.data[key].excerpt,changed.excerpt);assert.equal(s.data['jkn.note.author'],'旧备注');
    await p.evaluate(()=>chrome.storage.local.set=()=>Promise.reject(Error('quota exceeded')));
    await upload(data);await p.waitForFunction(()=>document.querySelector('[data-follow-status]').textContent.includes('quota exceeded'));
    assert.equal(s.data[key].excerpt,changed.excerpt);
    const reopened=await s.open();await reopened.locator('#first-author').hover();
    assert.equal(await reopened.locator('[data-jkn-follow-panel] p').first().textContent(),changed.excerpt);
  }finally{await s.close();}
});


test('quick follows of different authors retain both sources',async()=>{
  const s=await session();try{
    const p=await s.open();
    await p.locator('article').first().locator('button').click();
    await p.locator('article').last().locator('button').click();
    assert.equal((await waitSaved(p,s)).postId,'first');
    const other=await waitSaved(p,s,'jkn.followSource.account-a:sharer');
    assert.equal(other.postId,'repost-1');assert.equal(other.type,'repost');
  }finally{await s.close();}
});

test('clicking an old card while accounts switch cannot delete either account source',async()=>{
  const saved={version:1,postId:'first',author:'author',authorName:'原作者',type:'post',excerpt:'快照',followedAt:123};
  const other='jkn.followSource.account-b:author';
  const s=await session({[key]:saved,[other]:{...saved,postId:'second'}});
  try{
    const p=await s.open();await p.locator('#first-author').hover();await p.locator('[data-jkn-follow-panel]').waitFor();
    await p.evaluate(()=>{fixture.account('account-b');document.querySelector('[data-jkn-follow-panel]').shadowRoot.querySelector('button').click();});
    await p.waitForTimeout(200);
    assert.equal(s.data[key].postId,'first');assert.equal(s.data[other].postId,'second');
  }finally{await s.close();}
});

test('comment authors are not attributed to the containing post; unrelated ancestors cannot replace a source',async()=>{
  for(const comment of [true,false]){
    const s=await session();try{
      const p=await s.open();
      await p.evaluate(comment=>{
        const link=document.querySelector('#first-author');
        const fiber=link.__reactFiber$fixture;
        if(comment)fiber.return={memoizedProps:{data:{id:'comment-1',targetId:'first',user:fixture.posts.first.user}},return:fiber.return};
        else fiber.return.return={memoizedProps:{data:fixture.posts.second},return:null};
      },comment);
      await p.locator('#first-author').click();await p.locator('main button').click();
      if(comment){await p.waitForTimeout(1300);assert.equal(s.data[key],undefined);}
      else assert.equal((await waitSaved(p,s)).postId,'first');
    }finally{await s.close();}
  }
});
