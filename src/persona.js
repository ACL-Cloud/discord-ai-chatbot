'use strict';

/**
 * Which system prompt applies in a channel, in this order:
 *  1. set with /persona in this channel (stored)
 *  2. set with /persona in the parent channel (for threads)
 *  3. "channels" in config.json for this channel, then for the parent
 *  4. defaultPersona
 * Returns { name, prompt, source }.
 */
function resolvePersona(config, store, channelId, parentId = null) {
  const fromStore = (id) => {
    const ch = id ? store.peekChannel(id) : null;
    if (!ch) return null;
    if (ch.customPrompt) return { name: 'custom', prompt: ch.customPrompt, source: id === channelId ? 'channel' : 'parent' };
    if (ch.persona && config.personas[ch.persona]) {
      return { name: ch.persona, prompt: config.personas[ch.persona].prompt, source: id === channelId ? 'channel' : 'parent' };
    }
    return null;
  };
  const fromConfig = (id) => {
    const ch = id ? config.channels[id] : null;
    if (ch && ch.persona && config.personas[ch.persona]) {
      return { name: ch.persona, prompt: config.personas[ch.persona].prompt, source: 'config' };
    }
    return null;
  };
  return (
    fromStore(channelId) ||
    fromStore(parentId) ||
    fromConfig(channelId) ||
    fromConfig(parentId) || {
      name: config.defaultPersona,
      prompt: config.personas[config.defaultPersona].prompt,
      source: 'default',
    }
  );
}

function setChannelPersona(store, channelId, { persona = null, customPrompt = null }) {
  const ch = store.channel(channelId);
  delete ch.persona;
  delete ch.customPrompt;
  if (customPrompt) ch.customPrompt = customPrompt;
  else if (persona) ch.persona = persona;
  store.save();
}

/** Short rules added after the persona so answers fit Discord. */
function discordHints(maxReplyChars) {
  return (
    `\n\nYou are talking in a Discord channel where several people may write. ` +
    `Each user message starts with the author's display name followed by a colon. ` +
    `Use Discord markdown, keep answers under ${maxReplyChars} characters, and never ping @everyone or @here.`
  );
}

function buildSystemPrompt(config, persona) {
  return persona.prompt + (config.discordHints ? discordHints(config.maxReplyChars) : '');
}

module.exports = { resolvePersona, setChannelPersona, buildSystemPrompt };
