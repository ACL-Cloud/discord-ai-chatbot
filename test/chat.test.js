'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { PermissionFlagsBits } = require('discord.js');
const { makeBot, capturingLogger } = require('./helpers');
const { fakeMessage } = require('../src/cli');
const { memberInfo, errorText } = require('../src/chat');
const { ProviderError } = require('../src/providers/errors');
const { DEFAULT_MESSAGES } = require('../src/config');

const BOT = '100';

function msg(opts = {}) {
  const out = [];
  const m = fakeMessage({ content: opts.content || 'hello', botId: BOT, out, ...opts });
  if (opts.raw !== undefined) m.content = opts.raw;
  return { m, out };
}

test('answers a mention and replies without pinging anyone', async () => {
  const { bot, provider } = makeBot({ answers: ['Hi there'] });
  const { m, out } = msg({ content: 'hello bot', userName: 'Ana' });
  const res = await bot.handleMessage(m, BOT);
  assert.equal(res.handled, true);
  assert.equal(provider.calls.length, 1);
  const call = provider.calls[0];
  assert.deepEqual(call.messages, [{ role: 'user', content: 'Ana: hello bot' }]);
  assert.match(call.system, /friendly and helpful assistant/);
  const reply = out.find((o) => o.type === 'reply');
  assert.equal(reply.content, 'Hi there');
  assert.deepEqual(reply.allowedMentions, { parse: [], repliedUser: false });
  assert.ok(out.some((o) => o.type === 'typing'), 'typing indicator sent');
});

test('ignores bots, webhooks, system messages and DMs', async () => {
  const { bot, provider } = makeBot();
  const cases = [
    (m) => (m.author.bot = true),
    (m) => (m.webhookId = '1'),
    (m) => (m.system = true),
    (m) => (m.guildId = null),
  ];
  for (const change of cases) {
    const { m } = msg();
    change(m);
    assert.equal((await bot.handleMessage(m, BOT)).handled, false);
  }
  assert.equal(provider.calls.length, 0);
});

test('ignores messages that ping @everyone or @here', async () => {
  const { bot, provider } = makeBot();
  const { m } = msg({ content: '@everyone look' });
  m.mentions.everyone = true;
  assert.equal((await bot.handleMessage(m, BOT)).handled, false);
  assert.equal(provider.calls.length, 0);
});

test('does not answer without a mention, reply or always-answer channel', async () => {
  const { bot } = makeBot();
  const { m } = msg({ raw: 'just chatting' });
  assert.equal((await bot.handleMessage(m, BOT)).handled, false);
});

test('answers a mention of the bot role', async () => {
  const { bot, provider } = makeBot();
  const { m } = msg({ raw: '<@&555> what time is it' });
  assert.equal((await bot.handleMessage(m, BOT, '555')).handled, true);
  assert.equal(provider.calls[0].messages[0].content, 'tester: what time is it');
});

test('answers a reply to the bot and quotes the bot message when it is not in memory', async () => {
  const { bot, provider } = makeBot();
  const { m } = msg({ raw: 'and then?' });
  m.reference = { messageId: '9' };
  m.fetchReference = async () => ({ author: { id: BOT }, content: 'Earlier bot answer' });
  assert.equal((await bot.handleMessage(m, BOT)).handled, true);
  assert.deepEqual(provider.calls[0].messages, [
    { role: 'assistant', content: 'Earlier bot answer' },
    { role: 'user', content: 'tester: and then?' },
  ]);
});

test('a reply to another user is not a trigger (no fetch needed)', async () => {
  const { bot } = makeBot();
  const { m } = msg({ raw: 'agreed' });
  m.reference = { messageId: '9' };
  m.mentions.repliedUser = { id: '777' };
  let fetched = false;
  m.fetchReference = async () => {
    fetched = true;
    return { author: { id: '777' } };
  };
  assert.equal((await bot.handleMessage(m, BOT)).handled, false);
  assert.equal(fetched, false);
});

test('always-answer channels answer every message, threads inherit it', async () => {
  const { bot, provider } = makeBot({ config: { channels: { '400': { alwaysAnswer: true } } } });
  const { m } = msg({ raw: 'no mention here' });
  assert.equal((await bot.handleMessage(m, BOT)).handled, true);
  const { m: t } = msg({ raw: 'in a thread', channelId: '401' });
  t.channel.isThread = () => true;
  t.channel.parentId = '400';
  assert.equal((await bot.handleMessage(t, BOT)).handled, true);
  assert.equal(provider.calls.length, 2);
});

test('allowlist and ignore list', async () => {
  const { bot } = makeBot({ config: { allowedChannels: ['500'], ignoredChannels: ['501'] } });
  assert.equal((await bot.handleMessage(msg({ channelId: '400' }).m, BOT)).handled, false);
  assert.equal((await bot.handleMessage(msg({ channelId: '500' }).m, BOT)).handled, true);
  const { bot: bot2 } = makeBot({ config: { ignoredChannels: ['501'] } });
  assert.equal((await bot2.handleMessage(msg({ channelId: '501' }).m, BOT)).handled, false);
});

test('cleanPrompt removes the bot mention and names other mentions', () => {
  const { bot } = makeBot();
  const { m } = msg({ raw: '<@100> ask <@!200> and <@&9> in <#7>   please' });
  m.mentions.members = new Map([['200', { displayName: 'Bob' }]]);
  m.mentions.roles = new Map([['9', { name: 'Mods' }]]);
  m.mentions.channels = new Map([['7', { name: 'general' }]]);
  assert.equal(bot.cleanPrompt(m, BOT, null), 'ask @Bob and @Mods in #general please');
});

test('an empty mention gets a short hint', async () => {
  const { bot, provider } = makeBot();
  const { m, out } = msg({ raw: '<@100>' });
  await bot.handleMessage(m, BOT);
  assert.equal(provider.calls.length, 0);
  assert.equal(out.find((o) => o.type === 'reply').content, DEFAULT_MESSAGES.empty);
});

test('memory: the second question sees the first exchange', async () => {
  const { bot, provider } = makeBot({ answers: ['Nice to meet you, Ana', 'Your name is Ana'] });
  await bot.handleMessage(msg({ content: 'my name is Ana', userName: 'Ana' }).m, BOT);
  await bot.handleMessage(msg({ content: 'what is my name?', userName: 'Ana' }).m, BOT);
  assert.deepEqual(provider.calls[1].messages, [
    { role: 'user', content: 'Ana: my name is Ana' },
    { role: 'assistant', content: 'Nice to meet you, Ana' },
    { role: 'user', content: 'Ana: what is my name?' },
  ]);
});

test('memory is per channel', async () => {
  const { bot, provider } = makeBot({ answers: ['a', 'b'] });
  await bot.handleMessage(msg({ channelId: '1' }).m, BOT);
  await bot.handleMessage(msg({ channelId: '2' }).m, BOT);
  assert.equal(provider.calls[1].messages.length, 1);
});

test('long answers are split in several messages under 2000 chars', async () => {
  const long = Array.from({ length: 300 }, (_, i) => `Line ${i} of a long answer.`).join('\n');
  const { bot } = makeBot({ answers: [long], config: { maxReplyChars: 6000 } });
  const { m, out } = msg();
  await bot.handleMessage(m, BOT);
  const sent = out.filter((o) => o.type === 'reply' || o.type === 'send');
  assert.ok(sent.length >= 3);
  assert.equal(sent[0].type, 'reply');
  for (const s of sent) {
    assert.ok(s.content.length <= 2000);
    assert.deepEqual(s.allowedMentions.parse, []);
  }
});

test('answers are cut to maxReplyChars', async () => {
  const { bot } = makeBot({ answers: ['word '.repeat(2000)], config: { maxReplyChars: 500 } });
  const { m, out } = msg();
  await bot.handleMessage(m, BOT);
  const sent = out.filter((o) => o.type === 'reply' || o.type === 'send');
  assert.equal(sent.length, 1);
  assert.ok(sent[0].content.length <= 500);
});

test('input is cut to maxInputChars', async () => {
  const { bot, provider } = makeBot({ config: { maxInputChars: 60 } });
  await bot.handleMessage(msg({ content: 'q'.repeat(500) }).m, BOT);
  assert.ok(provider.calls[0].messages[0].content.length <= 'tester: '.length + 60);
});

test('quota: the user gets the limit message and the provider is not called', async () => {
  const { bot, provider } = makeBot({ config: { quotas: { messagesPerDay: 1 } } });
  await bot.handleMessage(msg().m, BOT);
  const { m, out } = msg();
  await bot.handleMessage(m, BOT);
  assert.equal(provider.calls.length, 1);
  assert.match(out.find((o) => o.type === 'reply').content, /daily limit of 1 messages/);
});

test('failed answers do not use the quota', async () => {
  const { bot } = makeBot({ answers: [new ProviderError('unavailable', 'down')], config: { quotas: { messagesPerDay: 1 } } });
  await bot.handleMessage(msg().m, BOT);
  assert.equal(bot.quotas.used('200'), 0);
});

test('cooldown: reply on mention, reaction in always-answer channels', async () => {
  let t = 1_000_000;
  const { bot } = makeBot({ config: { cooldownSeconds: 30, channels: { '400': { alwaysAnswer: true } } }, now: () => t });
  await bot.handleMessage(msg().m, BOT);
  t += 5000;
  const a = msg();
  await bot.handleMessage(a.m, BOT);
  assert.match(a.out.find((o) => o.type === 'reply').content, /wait 25 s/);
  const b = msg({ raw: 'no mention' });
  await bot.handleMessage(b.m, BOT);
  assert.deepEqual(b.out, [{ type: 'react', emoji: '⏳' }]);
});

test('provider errors give a short message in Discord and one log line', async () => {
  const cases = [
    ['rate_limit', DEFAULT_MESSAGES.rateLimited],
    ['unavailable', DEFAULT_MESSAGES.unavailable],
    ['timeout', DEFAULT_MESSAGES.timeout],
    ['auth', DEFAULT_MESSAGES.auth],
    ['not_found', DEFAULT_MESSAGES.notFound],
    ['blocked', DEFAULT_MESSAGES.blocked],
    ['bad_request', DEFAULT_MESSAGES.error],
  ];
  for (const [kind, text] of cases) {
    const logger = capturingLogger();
    const { bot } = makeBot({ answers: [new ProviderError(kind, `fake: ${kind} detail`)], logger });
    const { m, out } = msg();
    await bot.handleMessage(m, BOT);
    assert.equal(out.find((o) => o.type === 'reply').content, text, kind);
    assert.equal(logger.lines.length, 1);
    assert.match(logger.lines[0], new RegExp(`^warn ai error kind=${kind} provider=fake`));
    assert.doesNotMatch(out.find((o) => o.type === 'reply').content, /detail/, 'no internal detail in Discord');
  }
});

test('custom messages from config.json are used', async () => {
  const { bot } = makeBot({ answers: [new ProviderError('rate_limit', 'x')], config: { messages: { rateLimited: 'Trop de demandes.' } } });
  const { m, out } = msg();
  await bot.handleMessage(m, BOT);
  assert.equal(out.find((o) => o.type === 'reply').content, 'Trop de demandes.');
  assert.equal(errorText(DEFAULT_MESSAGES, new Error('x')), DEFAULT_MESSAGES.error);
});

test('send failures are logged, not thrown', async () => {
  const logger = capturingLogger();
  const { bot } = makeBot({ logger });
  const { m } = msg();
  m.reply = async () => {
    throw new Error('Missing Permissions');
  };
  await bot.handleMessage(m, BOT);
  assert.ok(logger.lines.some((l) => /cannot send.*Missing Permissions/.test(l)));
});

test('questions in one channel are answered in order', async () => {
  const order = [];
  const slowFirst = (req) =>
    new Promise((resolve) => {
      const q = req.messages[req.messages.length - 1].content;
      setTimeout(() => {
        order.push(q);
        resolve({ text: `re ${q}`, finish: 'stop', usage: { input: 1, output: 1 } });
      }, q.includes('first') ? 30 : 1);
    });
  const { bot, provider } = makeBot({ answers: [slowFirst, slowFirst] });
  await Promise.all([bot.handleMessage(msg({ content: 'first', userId: '1' }).m, BOT), bot.handleMessage(msg({ content: 'second', userId: '2' }).m, BOT)]);
  assert.deepEqual(order, ['tester: first', 'tester: second']);
  assert.equal(provider.calls[1].messages.length, 3, 'second question saw the first exchange');
});

test('memberInfo reads roles and admin permissions', () => {
  const perms = (flags) => ({ has: (f) => flags.includes(f) });
  assert.deepEqual(memberInfo({ roles: { cache: new Map([['r1', {}]]) }, permissions: perms([]) }), { roleIds: ['r1'], isAdmin: false });
  assert.equal(memberInfo({ roles: ['r2'] }, perms([PermissionFlagsBits.ManageGuild])).isAdmin, true);
  assert.equal(memberInfo({ roles: [] }, perms([PermissionFlagsBits.Administrator])).isAdmin, true);
  assert.deepEqual(memberInfo(null), { roleIds: [], isAdmin: false });
});

test('the persona of the channel is the system prompt', async () => {
  const { bot, provider } = makeBot({ config: { personas: { pirate: { prompt: 'Talk like a pirate.' } }, channels: { '400': { persona: 'pirate' } } } });
  await bot.handleMessage(msg().m, BOT);
  assert.match(provider.calls[0].system, /^Talk like a pirate\./);
});

test('stripSpeakerPrefix removes a copied "Name:" prefix only for known names', () => {
  const { stripSpeakerPrefix } = require('../src/chat');
  assert.equal(stripSpeakerPrefix('Ana: Hello!', ['Ana']), 'Hello!');
  assert.equal(stripSpeakerPrefix('Assistant: Sure.', []), 'Sure.');
  assert.equal(stripSpeakerPrefix('**Bob**: hi', ['Bob']), 'hi');
  assert.equal(stripSpeakerPrefix('Note: this stays.', ['Ana']), 'Note: this stays.');
  assert.equal(stripSpeakerPrefix('Ana:', ['Ana']), 'Ana:', 'never returns an empty answer');
  assert.equal(stripSpeakerPrefix('a.b: x', ['a.b']), 'x', 'names are escaped');
});

test('the copied prefix is removed from the reply and the memory', async () => {
  const { bot } = makeBot({ answers: ['Ana: Nice to meet you.'] });
  const { m, out } = msg({ content: 'hi', userName: 'Ana' });
  await bot.handleMessage(m, BOT);
  assert.equal(out.find((o) => o.type === 'reply').content, 'Nice to meet you.');
  assert.equal(bot.memory.get('400')[1].content, 'Nice to meet you.');
});
