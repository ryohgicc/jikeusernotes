(() => {
  'use strict';
  const { prefix, record } = JknFollowData;
  function mount(target) {
    const section = document.createElement('section');
    section.innerHTML = `<h2>关注来源</h2><p>记录从哪条动态关注了博主，按即刻账号分别保存。</p><button type="button" data-follow-export>导出关注来源备份</button><label>导入关注来源（合并，同一账号和博主以导入为准）<input type="file" accept="application/json,.json" data-follow-import></label><p role="status" data-follow-status></p>`;
    target.append(section);
    const status = section.querySelector('[data-follow-status]');
    section.querySelector('[data-follow-export]').addEventListener('click', async () => {
      try {
        const data = await chrome.storage.local.get(null);
        const sources = Object.fromEntries(Object.entries(data).filter(([key,value]) => key.startsWith(prefix) && record(key,value)).map(([key,value]) => [key,record(key,value)]));
        const url = URL.createObjectURL(new Blob([JSON.stringify({ format:'jike-follow-sources-v1', sources },null,2)],{type:'application/json'}));
        const link=document.createElement('a');link.href=url;link.download='jike-follow-sources.json';link.click();
        setTimeout(()=>URL.revokeObjectURL(url),10000);
        status.textContent=`已导出 ${Object.keys(sources).length} 条关注来源。`;
      } catch { status.textContent='导出失败，请重试。'; }
    });
    section.querySelector('[data-follow-import]').addEventListener('change', async event => {
      const file=event.target.files[0];if(!file)return;
      try {
        if(file.size>2*1024*1024)throw new Error('备份不能超过 2 MB。');
        const data=JSON.parse(await file.text());
        if(data?.format!=='jike-follow-sources-v1'||!data.sources||typeof data.sources!=='object'||Array.isArray(data.sources))throw new Error('不是有效的关注来源备份。');
        const entries=Object.entries(data.sources).map(([key,value])=>{
          const checked=record(key,value);if(!checked)throw new Error('备份中含有无效记录，未导入。');
          return [key,checked];
        });
        await chrome.storage.local.set(Object.fromEntries(entries));
        status.textContent=`已合并 ${entries.length} 条关注来源。`;
      } catch(error) { status.textContent=`导入失败：${error.message}`; }
      event.target.value='';
    });
  }
  globalThis.JknFollowBackup = { mount };
})();
