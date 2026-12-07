const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const os=require('node:os');
const {chromium}=require('playwright');
test('installed extension connects MAIN props, native follow, real storage and new-tab opener',async()=>{
  const repo=fs.realpathSync(path.resolve(__dirname,'..'));
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'jike-follow-extension-'));
  const id=crypto.createHash('sha256').update(repo).digest('hex').slice(0,32).replace(/./g,c=>String.fromCharCode(97+parseInt(c,16)));
  let context;const errors=[];
  try{
    context=await chromium.launchPersistentContext(profile,{executablePath:process.env.EXTENSION_CHROME_PATH||undefined,channel:process.env.EXTENSION_CHROME_PATH?undefined:'chromium',headless:true,args:[`--disable-extensions-except=${repo}`,`--load-extension=${repo}`]});
    await context.route('https://web.okjike.com/**',route=>route.fulfill({contentType:'text/html',body:fs.readFileSync(path.join(__dirname,'follow-fixture.html'),'utf8')}));
    const popup=await context.newPage();await popup.goto(`chrome-extension://${id}/popup.html`);
    await popup.evaluate(()=>chrome.storage.local.set({'jkn.settings':{showReadingChoices:false},'jkn.note.author':'产品设计博主'}));
    assert.equal(await popup.locator('[data-follow-export]').count(),1);
    const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));await page.goto('https://web.okjike.com/following');
    await page.locator('#original-author').click();await page.locator('main button').filter({hasText:'关注'}).click();
    let saved;
    for(let i=0;i<40;i++){saved=await popup.evaluate(async()=>(await chrome.storage.local.get(null))['jkn.followSource.account-a:author']);if(saved)break;await page.waitForTimeout(100);}
    assert.equal(saved?.postId,'first');assert.equal(saved.via.author,'sharer');
    await page.goto('https://web.okjike.com/following');
    const newTab=context.waitForEvent('page');await page.locator('#second-author').click({button:'middle'});
    const child=await newTab;child.on('pageerror',e=>errors.push(e.message));
    // Chromium starts middle-click navigation before Playwright attaches routing
    // to the new target. Load the fixture after attachment, keeping the real opener.
    await child.goto('https://web.okjike.com/u/author');
    await child.locator('main button').filter({hasText:'关注'}).click();
    for(let i=0;i<40;i++){saved=await popup.evaluate(async()=>(await chrome.storage.local.get(null))['jkn.followSource.account-a:author']);if(saved?.postId==='second')break;await child.waitForTimeout(100);}
    assert.equal(saved?.postId,'second','new tab retains exact initiating dynamic');
    await page.bringToFront();await page.evaluate(()=>{fixture.following(true);fixture.feed();});await page.locator('#second-author').hover();const panel=page.locator('[data-jkn-follow-panel]');await panel.waitFor();
    await page.waitForFunction(()=>document.querySelector('[data-jkn-follow-panel]')?.shadowRoot.querySelector('a')?.href.endsWith('/post/second'));
    assert.equal(await panel.locator('a').getAttribute('href'),'https://web.okjike.com/u/author/post/second');
    fs.mkdirSync(path.join(repo,'test-results'),{recursive:true});await page.locator('.mantine-HoverCard-dropdown').screenshot({path:path.join(repo,'test-results','follow-source-card.png')});
    await popup.locator('#clear-reading').click();assert.equal((await popup.evaluate(()=>chrome.storage.local.get(null)))['jkn.followSource.account-a:author'].postId,'second');
    assert.equal((await popup.evaluate(()=>chrome.storage.local.get(null)))['jkn.note.author'],'产品设计博主');
    assert.deepEqual(errors,[]);
  }finally{await context?.close();fs.rmSync(profile,{recursive:true,force:true});}
});
