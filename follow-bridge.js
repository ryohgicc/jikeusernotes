(() => {
  'use strict';
  // Read only rendered component props. Never inspect hooks, auth or query caches.
  const validId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
  const followButtons = 'button[class*="_followButton_"], button[class*="_followedButton_"]';
  let scheduled = false;
  let stopped = false;
  function profileId(node) {
    try {
      const url = new URL(node.getAttribute('href'), location.href);
      const match = url.pathname.match(/^\/u\/([a-zA-Z0-9_-]{1,128})\/?$/);
      return url.origin === location.origin && match ? match[1] : null;
    } catch { return null; }
  }
  function renderedData(node) {
    const key = Object.keys(node).find(name => name.startsWith('__reactFiber$'));
    let fiber = key && node[key];
    let user = null;
    let post = null;
    for (let depth = 0; fiber && depth < 48; depth++, fiber = fiber.return) {
      const data = fiber.memoizedProps?.data;
      if (!data || typeof data !== 'object') continue;
      if (!user && validId(data.username)) user = data.username;
      if (validId(data.id) && validId(data.user?.username) && ['ORIGINAL_POST', 'REPOST'].includes(data.type)) {
        // A quoted post has its own component before the enclosing repost.
        // Keep climbing only through an explicit target chain to retain its sharer.
        if (post) {
          let target = data;
          for (let level = 0; target && level < 5; level++, target = target.target) {
            if (target.id === post.id && target.type === post.type) break;
          }
          if (!target || target.id !== post.id || target.type !== post.type) break;
        }
        post = data;
      } else if (data.targetId && data.user) {
        // Reposts also carry targetId; only non-post data is a comment boundary.
        return { user, post: null };
      }
    }
    return { user, post };
  }
  function sourceFor(data, username) {
    const outer = data;
    for (let depth = 0; data && depth < 5; depth++, data = data.target) {
      if (data.deleted || data.status === 'DELETED') return null;
      if (!validId(data.id) || !['ORIGINAL_POST', 'REPOST'].includes(data.type)) return null;
      if (data.user?.username !== username) continue;
      const result = { postId: data.id, author: username, type: data.type === 'REPOST' ? 'repost' : 'post',
        excerpt: typeof data.content === 'string' ? data.content.slice(0, 280) : '',
        authorName: typeof data.user.screenName === 'string' ? data.user.screenName.slice(0, 100) : username };
      if (outer !== data && validId(outer.user?.username)) {
        result.via = { author: outer.user.username, name: typeof outer.user.screenName === 'string' ? outer.user.screenName.slice(0, 100) : outer.user.username,
          postId: outer.id, type: outer.type === 'REPOST' ? 'repost' : 'post' };
      }
      return result;
    }
    return null;
  }
  function mark(node) {
    const { user, post } = renderedData(node);
    const username = node.matches('a') ? profileId(node) : user;
    const source = username && post ? sourceFor(post, username) : null;
    const text = source ? JSON.stringify(source) : '';
    if (node.dataset.jknFollowSource !== text) node.dataset.jknFollowSource = text;
    if (!node.matches('a') && node.dataset.jknFollowUser !== (username || '')) node.dataset.jknFollowUser = username || '';
  }
  function scan() {
    scheduled = false;
    if (stopped) return;
    document.querySelectorAll(`a[href*="/u/"], ${followButtons}`).forEach(mark);
  }
  function schedule() {
    if (scheduled || stopped) return;
    scheduled = true;
    setTimeout(scan, 80);
  }
  // Refresh metadata synchronously on interaction, including freshly mounted cards.
  for (const type of ['pointerover', 'focusin', 'click', 'auxclick']) {
    document.addEventListener(type, event => {
      if (stopped) return;
      const node = event.target.closest?.(`a[href], ${followButtons}`);
      if (!node) return;
      mark(node);
      node.dispatchEvent(new CustomEvent('jkn-follow-interaction', { bubbles: true, detail: JSON.stringify({
        type, button: event.button, modified: !!(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
      }) }));
    }, true);
  }
  scan();
  const observer = new MutationObserver(schedule);
  addEventListener('jkn-context-expired', () => { stopped = true; observer.disconnect(); });
  observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['href', 'class'] });
})();
