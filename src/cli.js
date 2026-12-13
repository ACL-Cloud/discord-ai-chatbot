'use strict';

/**
 * A message object with the parts of the discord.js Message API that the bot
 * uses. It lets `--ask` (and the tests) run the real pipeline without Discord.
 */
function fakeMessage({ content, botId = '100', userId = '200', userName = 'tester', guildId = '300', channelId = '400', roleIds = [], admin = false, out = [] }) {
  const channel = {
    id: channelId,
    parentId: null,
    isThread: () => false,
    sendTyping: async () => {
      out.push({ type: 'typing' });
    },
    send: async (payload) => {
      out.push({ type: 'send', ...payload });
      return payload;
    },
  };
  return {
    id: String(Date.now()),
    content: content.includes(`<@${botId}>`) ? content : `<@${botId}> ${content}`,
    author: { id: userId, bot: false, username: userName },
    member: {
      displayName: userName,
      roles: { cache: new Map(roleIds.map((r) => [r, { id: r }])) },
      permissions: { has: () => admin },
    },
    guildId,
    channelId,
    channel,
    mentions: { everyone: false, users: new Map(), roles: new Map(), channels: new Map(), repliedUser: null },
    reference: null,
    reply: async (payload) => {
      out.push({ type: 'reply', ...payload });
      return payload;
    },
    react: async (emoji) => {
      out.push({ type: 'react', emoji });
    },
  };
}

module.exports = { fakeMessage };
