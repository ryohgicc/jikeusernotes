(() => {
  'use strict';
  const prefix = 'jkn.followSource.';
  const ttl = 10 * 60 * 1000;
  const followButtons = 'button[class*="_followButton_"], button[class*="_followedButton_"]';
  const idPattern = /^[a-zA-Z0-9_-]{1,128}$/;
  const validId = value => typeof value === 'string' && idPattern.test(value);
  let stopped = false;
  let timer;
  let path = location.pathname + location.search;
  let navigation = null;
  let hover = null;
  const pending = new Map();
  let records = {};
  let activeAccount = null;
  let generation = 0;
  const panels = new Map();
  function profileId(node) {
    try {
      const url = new URL(node?.getAttribute('href'), location.href);
      const match = url.pathname.match(/^\/u\/([a-zA-Z0-9_-]{1,128})\/?$/);
      return url.origin === location.origin && match ? match[1] : null;
    } catch { return null; }
  }
  function account() {
    return profileId(document.querySelector('[title="个人主页"], [aria-label="个人主页"]')?.closest('a[href]'));
  }
  function stop() {
    stopped = true;
    generation++;
    clearTimeout(timer);
    observer.disconnect();
    pending.clear();
    navigation = hover = null;
    for (const panel of panels.values()) panel.remove();
    panels.clear();
  }
  async function storage(method, value) {
    if (stopped) throw new Error('扩展已失效');
    try {
      if (!chrome?.runtime?.id) { stop(); throw new Error('扩展已失效'); }
      return await chrome.storage.local[method](value);
    } catch (error) {
      if (/context invalidated|扩展已失效/i.test(error.message)) stop();
      throw error;
    }
  }
  async function message(value) {
    if (stopped || !chrome.runtime?.sendMessage) return {};
    try { return await chrome.runtime.sendMessage(value) || {}; }
    catch (error) {
      if (/context invalidated/i.test(error.message)) stop();
      return {};
    }
  }
  const source = JknFollowData.source;
  function metadata(node) {
    try { return source(JSON.parse(node?.dataset.jknFollowSource || 'null')); } catch { return null; }
  }
  function fresh(item) { return item && item.account === activeAccount && Date.now() >= item.at && Date.now() - item.at < ttl; }
  function key(user) { return prefix + activeAccount + ':' + user; }
  function recordFor(user) { return user ? JknFollowData.record(key(user), records[key(user)]) : null; }
  function cardFor(node) {
    const card = node.closest('[role="dialog"], .mantine-HoverCard-dropdown');
    return card?.querySelector('[class*="_header_yuyf0_"]') ? card : null;
  }
  function cardUser(card) {
    const ids = new Set([...card.querySelectorAll('[class*="_header_yuyf0_"] a[href]')].map(profileId).filter(Boolean));
    return ids.size === 1 ? [...ids][0] : null;
  }
  function cardTrigger(card) {
    return [...document.querySelectorAll('[aria-controls]')].find(node => node.getAttribute('aria-controls') === card.id);
  }
  function userFor(button) {
    if (validId(button.dataset.jknFollowUser)) return button.dataset.jknFollowUser;
    const card = cardFor(button);
    if (card) return cardUser(card);
    return null;
  }
  function routeChanged() {
    const next = location.pathname + location.search;
    if (path === next) return;
    const target = next.match(/^\/u\/([a-zA-Z0-9_-]{1,128})\/?$/)?.[1];
    if (!fresh(navigation) || navigation.user !== target || !navigation.awaiting) navigation = null;
    else navigation.awaiting = false;
    path = next;
    hover = null;
    pending.clear();
  }
  function interaction(event) {
    if (stopped) return;
    syncAccount();
    routeChanged();
    const anchor = event.target.closest?.('a[href]');
    if (anchor && !anchor.closest('[data-jkn-follow-panel]')) {
      const user = profileId(anchor);
      const data = metadata(anchor);
      const card = cardFor(anchor);
      const inherited = card && fresh(hover) && hover.user === user && cardTrigger(card) === hover.trigger ? hover.source : null;
      if ((event.type === 'auxclick' && event.button === 1 || event.type === 'click' && (event.modified || anchor.target === '_blank')) &&
          activeAccount && user && (data || inherited)) {
        message({ type: 'jkn.follow.open', account: activeAccount, user, source: data || inherited });
      }
      if (event.type === 'pointerover' || event.type === 'focusin') {
        if (!card) hover = user && data ? { account: activeAccount, user, source: data, at: Date.now(), trigger: anchor.closest('[aria-controls]') } : null;
      } else if (event.type === 'click' && event.button === 0 && !event.modified && anchor.target !== '_blank') {
        navigation = user && (data || inherited) ? { account: activeAccount, user, source: data || inherited, at: Date.now(),
          awaiting: location.pathname.replace(/\/$/, '') !== '/u/' + user || !!location.search } : null;
      }
    }
    if (event.type !== 'click') return;
    const button = event.target.closest?.(followButtons);
    if (!button || button.disabled) return;
    const text = button.textContent.trim();
    if (!['关注', '已关注'].includes(text)) return;
    const user = userFor(button);
    if (!user || !activeAccount) return;
    const card = cardFor(button);
    const direct = metadata(button);
    const fromHover = card && fresh(hover) && hover.user === user && cardTrigger(card) === hover.trigger ? hover.source : null;
    const fromProfile = fresh(navigation) && !navigation.awaiting && navigation.user === user && location.pathname.replace(/\/$/, '') === '/u/' + user ? navigation.source : null;
    pending.set(user, { account: activeAccount, user, source: direct || fromHover || fromProfile, following: text === '关注',
      scope: card || button.parentElement.parentElement, at: Date.now(), stableAt: null, generation });
    schedule();
  }
  function syncAccount() {
    const user = account();
    if (user === activeAccount) return;
    generation++;
    activeAccount = user;
    navigation = hover = null;
    pending.clear();
    records = {};
    for (const panel of panels.values()) panel.remove();
    panels.clear();
    if (!user) return;
    const token = generation;
    const profile = location.pathname.match(/^\/u\/([a-zA-Z0-9_-]{1,128})\/?$/)?.[1];
    if (profile && !location.search) {
      message({ type: 'jkn.follow.claim', account: user, user: profile }).then(result => {
        if (stopped || token !== generation || navigation || location.pathname.replace(/\/$/, '') !== '/u/' + profile) return;
        const trail = result.trail;
        const data = source(trail?.source);
        if (trail?.account === user && trail.user === profile && data?.author === profile && fresh(trail)) {
          navigation = { ...trail, source: data, awaiting: false };
        }
      });
    }
    storage('get', null).then(data => {
      if (stopped || token !== generation) return;
      records = data;
      schedule();
    }).catch(() => {});
  }
  function checkPending() {
    for (const [user, job] of pending) {
      if (job.generation !== generation || job.account !== activeAccount || Date.now() - job.at > 15000 || !job.scope.isConnected) {
        pending.delete(user);
        continue;
      }
      const expected = job.following ? '已关注' : '关注';
      const confirmed = [...job.scope.querySelectorAll(followButtons)].some(button =>
        !button.disabled && userFor(button) === job.user && button.textContent.trim() === expected);
      if (!confirmed) { job.stableAt = null; continue; }
      // Wait through the native pending/transition state; a failed click must not save.
      if (!job.stableAt) { job.stableAt = Date.now(); continue; }
      if (Date.now() - job.stableAt < 600) continue;
      pending.delete(user);
      const recordKey = key(job.user);
      const record = job.following && job.source ? { version: 1, ...job.source, followedAt: Date.now() } : null;
      storage(record ? 'set' : 'remove', record ? { [recordKey]: record } : recordKey).then(() => {
        if (stopped || job.generation !== generation) return;
        if (record) records[recordKey] = record;
        else delete records[recordKey];
        schedule();
      }).catch(() => {});
    }
  }
  function render() {
    for (const [card, panel] of panels) {
      const user = card.isConnected && cardUser(card);
      const record = recordFor(user);
      if (!user || panel.dataset.record !== JSON.stringify(record)) { panel.remove(); panels.delete(card); }
    }
    for (const header of document.querySelectorAll('[class*="_header_yuyf0_"]')) {
      const card = cardFor(header);
      if (!card || panels.has(card)) continue;
      const user = cardUser(card);
      const record = recordFor(user);
      if (!record) continue;
      const panel = document.createElement('section');
      panel.dataset.jknFollowPanel = '';
      panel.dataset.record = JSON.stringify(record);
      const shadow = panel.attachShadow({ mode: 'open' });
      shadow.innerHTML = `<style>:host{display:block;border-top:1px solid #8883;padding-top:10px;font:12px/1.6 system-ui;color:inherit}strong{font-size:13px}p{margin:5px 0;overflow-wrap:anywhere}a{display:inline-block;margin-top:4px;color:inherit;text-decoration:underline}small{display:block;opacity:.65}button{float:right;background:none;border:0;color:inherit;cursor:pointer;font:inherit}</style><strong>关注来源</strong><button type="button" aria-label="删除关注来源">删除</button><p></p><small></small><p class="via"></p><a target="_blank" rel="noopener noreferrer">查看原动态</a>`;
      shadow.querySelector('p').textContent = record.excerpt || '图片或视频动态';
      shadow.querySelector('small').textContent = new Date(record.followedAt).toLocaleDateString('zh-CN') + ' 关注';
      const via = shadow.querySelector('.via');
      via.textContent = record.via ? `通过 ${record.via.name} 的转发看到` : '';
      via.hidden = !record.via;
      shadow.querySelector('a').href = `https://web.okjike.com/u/${record.author}/${record.type}/${record.postId}`;
      const panelAccount = activeAccount;
      shadow.querySelector('button').addEventListener('click', async event => {
        event.stopPropagation();
        if (account() !== panelAccount) { syncAccount(); return; }
        const recordKey = prefix + panelAccount + ':' + user;
        try { await storage('remove', recordKey); delete records[recordKey]; schedule(); }
        catch { event.target.textContent = '删除失败，重试'; }
      });
      card.querySelector('[class*="_header_yuyf0_"]').parentElement.append(panel);
      panels.set(card, panel);
    }
  }
  function tick() {
    timer = null;
    if (stopped) return;
    syncAccount();
    routeChanged();
    checkPending();
    render();
    if (pending.size) timer = setTimeout(tick, 150);
  }
  function schedule() { if (!stopped && !timer) timer = setTimeout(tick, 80); }
  const observer = new MutationObserver(schedule);
  observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['href', 'class', 'disabled', 'data-jkn-follow-user'] });
  // MAIN sends before native click handlers navigate, with freshly read metadata.
  document.addEventListener('jkn-follow-interaction', event => {
    try { interaction({ ...JSON.parse(event.detail), target: event.target }); } catch { /* Ignore malformed page events. */ }
  });
  addEventListener('jkn-navigation', () => { routeChanged(); schedule(); });
  addEventListener('popstate', () => { routeChanged(); schedule(); });
  addEventListener('jkn-context-expired', stop);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (stopped || area !== 'local') return;
    for (const [name, change] of Object.entries(changes)) {
      if (!name.startsWith(prefix)) continue;
      if (change.newValue) records[name] = change.newValue;
      else delete records[name];
    }
    schedule();
  });
  tick();
})();
