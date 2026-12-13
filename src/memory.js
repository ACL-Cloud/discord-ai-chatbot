'use strict';

/**
 * Rough token count: about 4 characters per token for English text.
 * Good enough to keep the prompt small; no tokenizer dependency.
 */
function estimateTokens(text) {
  return Math.ceil(String(text || '').length / 4);
}

/**
 * Keep the last `maxMessages` entries, then drop the oldest ones until the
 * total fits in `maxTokens`. The newest entry is always kept.
 */
function trimMemory(entries, { maxMessages, maxTokens }) {
  let out = maxMessages > 0 ? entries.slice(-maxMessages) : [];
  let total = out.reduce((n, e) => n + estimateTokens(e.content), 0);
  while (out.length > 1 && total > maxTokens) {
    total -= estimateTokens(out[0].content);
    out = out.slice(1);
  }
  return out;
}

class ChannelMemory {
  constructor(store, limits) {
    this.store = store;
    this.limits = limits;
  }

  get(channelId) {
    const ch = this.store.peekChannel(channelId);
    return ch && Array.isArray(ch.memory) ? ch.memory.slice() : [];
  }

  /** Add a user turn and the bot answer, then trim. */
  addExchange(channelId, userText, botText) {
    if (this.limits.maxMessages <= 0) return;
    const ch = this.store.channel(channelId);
    const now = Date.now();
    const list = Array.isArray(ch.memory) ? ch.memory : [];
    list.push({ role: 'user', content: userText, at: now }, { role: 'assistant', content: botText, at: now });
    ch.memory = trimMemory(list, this.limits);
    // Never start the stored history with a bot answer.
    while (ch.memory.length && ch.memory[0].role !== 'user') ch.memory.shift();
    this.store.save();
  }

  clear(channelId) {
    const ch = this.store.peekChannel(channelId);
    const count = ch && Array.isArray(ch.memory) ? ch.memory.length : 0;
    if (ch) {
      delete ch.memory;
      this.store.save();
    }
    return count;
  }
}

module.exports = { estimateTokens, trimMemory, ChannelMemory };
