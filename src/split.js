'use strict';

const DISCORD_LIMIT = 2000;

/** Cut a long answer to `maxChars`, on a word boundary when possible. */
function truncate(text, maxChars) {
  if (text.length <= maxChars) return text;
  const cut = text.slice(0, maxChars - 1);
  const space = cut.lastIndexOf(' ');
  return `${space > maxChars * 0.8 ? cut.slice(0, space) : cut}…`;
}

function bestBreak(text, limit) {
  const window = text.slice(0, limit);
  for (const sep of ['\n\n', '\n', '. ', ' ']) {
    const i = window.lastIndexOf(sep);
    if (i > limit * 0.5) return i + sep.length;
  }
  return limit;
}

/**
 * Split text into chunks of at most `limit` characters (Discord: 2000).
 * Breaks on paragraphs, lines, sentences, then words. A ``` code block cut in
 * two is closed at the end of one chunk and reopened (same language) in the next.
 */
function openFence(chunk) {
  let open = '';
  for (const f of chunk.match(/```[^\n`]*/g) || []) open = open ? '' : f;
  return open;
}

function splitMessage(text, limit = DISCORD_LIMIT) {
  const chunks = [];
  let rest = String(text || '').trim();
  let reopen = '';
  while (rest.length) {
    const prefix = reopen ? `${reopen}\n` : '';
    let chunk;
    let next;
    let open = '';
    if (prefix.length + rest.length <= limit) {
      chunk = prefix + rest.replace(/\s+$/, '');
      next = '';
    } else {
      // First try the full room; if a code block stays open, leave space for the closing fence.
      for (const reserve of [0, 4]) {
        const room = Math.max(1, limit - prefix.length - reserve);
        const at = bestBreak(rest, room);
        chunk = prefix + rest.slice(0, at).replace(/\s+$/, '');
        next = rest.slice(at);
        open = openFence(chunk);
        if (!open || chunk.length + 4 <= limit) break;
      }
    }
    if (open && next.trim()) {
      chunk += '\n```';
      reopen = open;
    } else {
      reopen = '';
    }
    rest = next.replace(/^\s+/, '');
    if (chunk.trim()) chunks.push(chunk);
  }
  return chunks;
}

module.exports = { splitMessage, truncate, DISCORD_LIMIT };
