(() => {
  'use strict';
  const prefix = 'jkn.followSource.';
  const validId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
  function source(value) {
    if (!value || !validId(value.postId) || !validId(value.author) || !['post', 'repost'].includes(value.type) ||
        typeof value.excerpt !== 'string' || value.excerpt.length > 280 || typeof value.authorName !== 'string' || value.authorName.length > 100) return null;
    const result = { postId: value.postId, author: value.author, type: value.type, excerpt: value.excerpt, authorName: value.authorName };
    if (value.via) {
      if (!validId(value.via.author) || !validId(value.via.postId) || !['post', 'repost'].includes(value.via.type) || typeof value.via.name !== 'string' || value.via.name.length > 100) return null;
      result.via = { author: value.via.author, postId: value.via.postId, type: value.via.type, name: value.via.name };
    }
    return result;
  }
  function record(key, value) {
    const match = key.match(/^jkn\.followSource\.([a-zA-Z0-9_-]{1,128}):([a-zA-Z0-9_-]{1,128})$/);
    const data = source(value);
    return match && data && data.author === match[2] && value.version === 1 && Number.isSafeInteger(value.followedAt) && value.followedAt > 0 && value.followedAt <= 8640000000000000
      ? { version: 1, ...data, followedAt: value.followedAt } : null;
  }
  globalThis.JknFollowData = { prefix, source, record };
})();
