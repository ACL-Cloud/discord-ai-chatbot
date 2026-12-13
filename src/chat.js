'use strict';

const { PermissionFlagsBits } = require('discord.js');
const { ChannelMemory } = require('./memory');
const { Quotas } = require('./quota');
const { resolvePersona, buildSystemPrompt } = require('./persona');
const { splitMessage, truncate } = require('./split');

const NO_PINGS = { parse: [], repliedUser: false };

/** { roleIds, isAdmin } from a discord.js GuildMember (or the API member of an interaction). */
function memberInfo(member, permissions) {
  let roleIds = [];
  if (member && member.roles) {
    if (Array.isArray(member.roles)) roleIds = member.roles.slice();
    else if (member.roles.cache) roleIds = [...member.roles.cache.keys()];
  }
  const perms = permissions || (member && member.permissions && typeof member.permissions.has === 'function' ? member.permissions : null);
  const isAdmin = Boolean(perms && (perms.has(PermissionFlagsBits.Administrator) || perms.has(PermissionFlagsBits.ManageGuild)));
  return { roleIds, isAdmin };
}

function format(template, values) {
  return String(template).replace(/\{(\w+)\}/g, (m, k) => (k in values ? String(values[k]) : m));
}

/** User-facing message for a ProviderError kind. */
function errorText(messages, err) {
  const map = {
    rate_limit: messages.rateLimited,
    unavailable: messages.unavailable,
    timeout: messages.timeout,
    auth: messages.auth,
    not_found: messages.notFound,
    blocked: messages.blocked,
  };
  return (err && map[err.kind]) || messages.error;
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Small models sometimes copy the "Name: message" format of the user turns
 * and start their answer with "Ana:" or "Assistant:". Remove that prefix when
 * it is the name of someone in the conversation.
 */
function stripSpeakerPrefix(text, names) {
  const known = [...new Set(['assistant', 'bot', ...names.filter(Boolean)])].filter((n) => n.length <= 40);
  const re = new RegExp(`^\\s*\\**\\[?(?:${known.map(escapeRegExp).join('|')})\\]?\\**\\s*:\\s*`, 'i');
  const out = text.replace(re, '');
  return out.trim() ? out : text;
}

class ChatBot {
  /**
   * deps: { config, store, provider, logger, now? }
   * provider: { name, model, chat({ system, messages, maxTokens }) }
   */
  constructor({ config, store, provider, logger, now }) {
    this.config = config;
    this.store = store;
    this.provider = provider;
    this.log = logger;
    this.memory = new ChannelMemory(store, config.memory);
    this.quotas = new Quotas(store, config, now ? { now } : {});
    this.locks = new Map();
  }

  channelAllowed(channelId, parentId) {
    const ids = [channelId, parentId].filter(Boolean);
    if (ids.some((id) => this.config.ignoredChannels.includes(id))) return false;
    if (!this.config.allowedChannels.length) return true;
    return ids.some((id) => this.config.allowedChannels.includes(id));
  }

  alwaysAnswer(channelId, parentId) {
    const own = this.config.channels[channelId];
    if (own && own.alwaysAnswer !== undefined) return Boolean(own.alwaysAnswer);
    const parent = parentId ? this.config.channels[parentId] : null;
    return Boolean(parent && parent.alwaysAnswer);
  }

  limitMessage(gate) {
    const msgs = this.config.messages;
    return gate.reason === 'cooldown' ? format(msgs.cooldown, { seconds: gate.seconds }) : format(msgs.quota, { limit: gate.limit });
  }

  /** Run tasks for one channel one after the other, so the memory stays in order. */
  async withChannelLock(channelId, task) {
    const prev = this.locks.get(channelId) || Promise.resolve();
    const run = prev.then(task, task);
    const tail = run.catch(() => {});
    this.locks.set(channelId, tail);
    try {
      return await run;
    } finally {
      if (this.locks.get(channelId) === tail) this.locks.delete(channelId);
    }
  }

  /**
   * The whole pipeline for one question, without Discord objects.
   * req: { guildId, channelId, parentId, userId, userName, member: {roleIds,isAdmin}, text, quoted? }
   * Returns { ok: true, chunks, usage } or { ok: false, reason, message }.
   */
  async answer(req) {
    const msgs = this.config.messages;
    const text = truncate(String(req.text || '').trim(), this.config.maxInputChars);
    if (!text) return { ok: false, reason: 'empty', message: msgs.empty };

    const gate = this.quotas.check(req.userId, req.member);
    if (!gate.ok) return { ok: false, reason: gate.reason, message: this.limitMessage(gate) };
    this.quotas.touch(req.userId);

    return this.withChannelLock(req.channelId, async () => {
      const persona = resolvePersona(this.config, this.store, req.channelId, req.parentId);
      const system = buildSystemPrompt(this.config, persona);
      const userTurn = `${req.userName}: ${text}`;
      const history = this.memory.get(req.channelId).map((e) => ({ role: e.role, content: e.content }));
      if (req.quoted) {
        const last = history[history.length - 1];
        if (!last || last.content !== req.quoted) history.push({ role: 'assistant', content: req.quoted });
      }
      history.push({ role: 'user', content: userTurn });

      const started = Date.now();
      let result;
      try {
        result = await this.provider.chat({ system, messages: history, maxTokens: this.config.maxOutputTokens });
      } catch (err) {
        this.log.warn(
          `ai error kind=${err.kind || 'unknown'} provider=${this.provider.name} model=${this.provider.model}`,
          `guild=${req.guildId || '-'} channel=${req.channelId} user=${req.userId}: ${err.message}`,
        );
        return { ok: false, reason: err.kind || 'error', message: errorText(msgs, err), error: err };
      }
      const speakers = [req.userName, ...history.filter((e) => e.role === 'user').map((e) => e.content.split(':')[0])];
      const reply = truncate(stripSpeakerPrefix(result.text, speakers), this.config.maxReplyChars);
      this.memory.addExchange(req.channelId, userTurn, reply);
      this.quotas.record(req.userId, req.guildId, result.usage);
      this.log.info(
        `answer guild=${req.guildId || '-'} channel=${req.channelId} user=${req.userId} persona=${persona.name}`,
        `tokens=${result.usage.input}+${result.usage.output} finish=${result.finish} ms=${Date.now() - started}`,
      );
      return { ok: true, chunks: splitMessage(reply), usage: result.usage, persona: persona.name };
    });
  }

  /** Text of a message without the bot mention, other mentions turned into readable names. */
  cleanPrompt(message, botId, botRoleId) {
    const m = message.mentions || {};
    const nameOf = (id) => {
      const member = m.members && typeof m.members.get === 'function' ? m.members.get(id) : null;
      if (member && member.displayName) return member.displayName;
      const user = m.users && typeof m.users.get === 'function' ? m.users.get(id) : null;
      return user ? user.globalName || user.username : 'user';
    };
    return String(message.content || '')
      .replace(/<@!?(\d+)>/g, (s, id) => (id === botId ? '' : `@${nameOf(id)}`))
      .replace(/<@&(\d+)>/g, (s, id) => {
        if (id === botRoleId) return '';
        const role = m.roles && typeof m.roles.get === 'function' ? m.roles.get(id) : null;
        return `@${role ? role.name : 'role'}`;
      })
      .replace(/<#(\d+)>/g, (s, id) => {
        const ch = m.channels && typeof m.channels.get === 'function' ? m.channels.get(id) : null;
        return `#${ch && ch.name ? ch.name : 'channel'}`;
      })
      .replace(/\s+/g, ' ')
      .trim();
  }

  /**
   * Should the bot answer this message? Returns { respond, trigger, quoted }.
   * trigger: 'mention' | 'reply' | 'always'
   */
  async shouldRespond(message, botId, botRoleId = null) {
    const no = { respond: false };
    if (!message || !message.author || message.author.bot || message.webhookId || message.system) return no;
    if (!message.guildId) return no; // no DMs: quotas and personas are per server
    const m = message.mentions || {};
    if (m.everyone) return no; // @everyone / @here are never a question for the bot
    const channel = message.channel || {};
    const parentId = typeof channel.isThread === 'function' && channel.isThread() ? channel.parentId : null;
    if (!this.channelAllowed(message.channelId, parentId)) return no;

    const content = String(message.content || '');
    const mentioned =
      new RegExp(`<@!?${botId}>`).test(content) || Boolean(botRoleId && content.includes(`<@&${botRoleId}>`));

    let quoted = null;
    let replyToBot = false;
    if (message.reference && message.reference.messageId && typeof message.fetchReference === 'function') {
      if (m.repliedUser && m.repliedUser.id !== botId) {
        replyToBot = false;
      } else {
        try {
          const ref = await message.fetchReference();
          if (ref && ref.author && ref.author.id === botId) {
            replyToBot = true;
            quoted = ref.content || null;
          }
        } catch {
          replyToBot = Boolean(m.repliedUser && m.repliedUser.id === botId);
        }
      }
    }
    if (mentioned) return { respond: true, trigger: 'mention', parentId, quoted };
    if (replyToBot) return { respond: true, trigger: 'reply', parentId, quoted };
    if (this.alwaysAnswer(message.channelId, parentId)) return { respond: true, trigger: 'always', parentId, quoted: null };
    return no;
  }

  /** Entry point for messageCreate. */
  async handleMessage(message, botId, botRoleId = null) {
    const decision = await this.shouldRespond(message, botId, botRoleId);
    if (!decision.respond) return { handled: false };

    const member = memberInfo(message.member);
    const text = this.cleanPrompt(message, botId, botRoleId);
    const userName = (message.member && message.member.displayName) || message.author.globalName || message.author.username;

    // In "always answer" channels, stay quiet on empty messages and use a reaction for the cooldown.
    if (!text && decision.trigger === 'always') return { handled: false };

    let typing = null;
    const channel = message.channel;
    const sendTyping = () => {
      if (channel && typeof channel.sendTyping === 'function') channel.sendTyping().catch(() => {});
    };

    const gate = this.quotas.check(message.author.id, member);
    if (gate.ok && text) {
      sendTyping();
      typing = setInterval(sendTyping, 8000);
      if (typing.unref) typing.unref();
    }
    let res;
    try {
      res = await this.answer({
        guildId: message.guildId,
        channelId: message.channelId,
        parentId: decision.parentId,
        userId: message.author.id,
        userName,
        member,
        text,
        quoted: decision.quoted,
      });
    } finally {
      if (typing) clearInterval(typing);
    }

    if (!res.ok && res.reason === 'cooldown' && decision.trigger === 'always') {
      if (typeof message.react === 'function') await message.react('⏳').catch(() => {});
      return { handled: true, result: res };
    }
    const chunks = res.ok ? res.chunks : [res.message];
    await this.send(message, chunks);
    return { handled: true, result: res };
  }

  async send(message, chunks) {
    try {
      for (let i = 0; i < chunks.length; i += 1) {
        if (i === 0) await message.reply({ content: chunks[i], allowedMentions: NO_PINGS });
        else await message.channel.send({ content: chunks[i], allowedMentions: NO_PINGS });
      }
    } catch (err) {
      this.log.warn(`cannot send in channel=${message.channelId}: ${err.message} (check the bot permissions: Send Messages, Read Message History)`);
    }
  }
}

module.exports = { ChatBot, memberInfo, errorText, format, stripSpeakerPrefix, NO_PINGS };
