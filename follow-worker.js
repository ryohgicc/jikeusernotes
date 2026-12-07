'use strict';
importScripts('follow-data.js');
// Short-lived trails are scoped to the originating and newly created tabs. They
// live in session storage, never in the user's permanent records or backups.
let followQueue = Promise.resolve();
function followSerial(task) {
  const result = followQueue.then(task);
  followQueue = result.catch(() => {});
  return result;
}
const followTabKey = id => 'jkn.followTab.' + id;
const followTrailKey = id => 'jkn.followTrail.' + id;
const followCreatedTabs = new Map();
chrome.tabs.onCreated.addListener(tab => {
  if (!Number.isInteger(tab.openerTabId)) return;
  const openedAt = Date.now();
  // Chrome may deliver tab creation just before the originating click message.
  // Keep that race in memory; persist only tabs linked to a Jike interaction.
  followCreatedTabs.set(tab.id, { opener: tab.openerTabId, at: openedAt });
  setTimeout(() => followCreatedTabs.delete(tab.id), 500);
  followSerial(async () => {
    const key = followTrailKey(tab.openerTabId);
    const trails = (await chrome.storage.session.get(key))[key];
    if (!Array.isArray(trails) || !trails.some(item => openedAt - item.at >= 0 && openedAt - item.at < 2000)) return;
    await chrome.storage.session.set({ [followTabKey(tab.id)]: { opener: tab.openerTabId, at: openedAt } });
  }).catch(() => {});
});
chrome.tabs.onRemoved.addListener(id => {
  followCreatedTabs.delete(id);
  followSerial(() => chrome.storage.session.remove([followTabKey(id), followTrailKey(id)])).catch(() => {});
});
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || !Number.isInteger(sender.tab?.id) ||
      !['jkn.follow.open', 'jkn.follow.claim'].includes(message?.type)) return;
  let url;
  try { url = new URL(sender.url || sender.tab.url); } catch { return; }
  if (url.origin !== 'https://web.okjike.com') return;
  const validId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
  if (!validId(message.account) || !validId(message.user)) return;
  followSerial(async () => {
    const now = Date.now();
    if (message.type === 'jkn.follow.open') {
      const source = JknFollowData.source(message.source);
      if (!source || source.author !== message.user) return {};
      const key = followTrailKey(sender.tab.id);
      const data = await chrome.storage.session.get(key);
      const previous = Array.isArray(data[key]) ? data[key].filter(item => now - item.at < 10000) : [];
      await chrome.storage.session.set({ [key]: [...previous, { account: message.account, user: message.user, source, at: now }].slice(-8) });
      for (const [id, tab] of followCreatedTabs) {
        if (tab.opener === sender.tab.id && now >= tab.at && now - tab.at <= 500) {
          await chrome.storage.session.set({ [followTabKey(id)]: tab });
        }
      }
      return {};
    }
    if (url.pathname.replace(/\/$/, '') !== '/u/' + message.user || url.search) return {};
    const tabKey = followTabKey(sender.tab.id);
    const tab = (await chrome.storage.session.get(tabKey))[tabKey];
    if (!tab || now - tab.at > 10000) return {};
    const trailKey = followTrailKey(tab.opener);
    const trails = (await chrome.storage.session.get(trailKey))[trailKey] || [];
    const matches = trails.filter(item => item.account === message.account && item.user === message.user &&
      item.at >= tab.at - 2000 && item.at <= tab.at + 500);
    followCreatedTabs.delete(sender.tab.id);
    await chrome.storage.session.remove(tabKey);
    // Simultaneous opens with ambiguous provenance are intentionally not linked.
    if (matches.length !== 1) return {};
    const trail = matches[0];
    await chrome.storage.session.set({ [trailKey]: trails.filter(item => item !== trail) });
    return { trail };
  }).then(respond).catch(() => respond({}));
  return true;
});
