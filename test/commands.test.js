'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { PermissionFlagsBits, MessageFlags } = require('discord.js');
const { buildCommands, handleInteraction } = require('../src/commands');
const { makeBot, silent } = require('./helpers');

/** Fake ChatInputCommandInteraction with the parts the bot uses. */
function interaction({ name, sub = null, options = {}, perms = [], guildId = 'g1', channelId = 'c1', userId = 'u1', roles = [], thread = null }) {
  const log = [];
  const it = {
    commandName: name,
    guildId,
    channelId,
    channel: thread ? { isThread: () => true, parentId: thread } : { isThread: () => false },
    user: { id: userId, username: 'ana', globalName: 'Ana' },
    member: { displayName: 'Ana', roles },
    memberPermissions: { has: (f) => perms.includes(f) },
    deferred: false,
    replied: false,
    log,
    isChatInputCommand: () => true,
    options: {
      getString: (k, req) => {
        if (req && options[k] === undefined) throw new Error(`missing ${k}`);
        return options[k] ?? null;
      },
      getBoolean: (k) => options[k] ?? null,
      getSubcommand: () => sub,
    },
    reply: async (p) => {
      it.replied = true;
      log.push({ type: 'reply', ...p });
    },
    deferReply: async (p = {}) => {
      it.deferred = true;
      log.push({ type: 'defer', ...p });
    },
    editReply: async (p) => log.push({ type: 'edit', ...p }),
    followUp: async (p) => log.push({ type: 'followUp', ...p }),
  };
  return it;
}

function deps(opts) {
  const made = makeBot(opts);
  return { ...made, deps: { bot: made.bot, config: made.config, store: made.store, logger: silent } };
}

test('buildCommands: four commands with the right permissions', () => {
  const { config } = makeBot({ config: { personas: { pirate: { description: 'Arr', prompt: 'Arr.' } } } });
  const cmds = buildCommands(config);
  assert.deepEqual(cmds.map((c) => c.name), ['ask', 'persona', 'reset', 'usage']);
  const persona = cmds.find((c) => c.name === 'persona');
  assert.equal(persona.default_member_permissions, String(PermissionFlagsBits.ManageGuild));
  assert.deepEqual(persona.options.map((o) => o.name), ['set', 'custom', 'show', 'clear']);
  const choices = persona.options[0].options[0].choices;
  assert.deepEqual(choices.map((c) => c.value), ['assistant', 'pirate']);
  assert.equal(choices[1].name, 'pirate: Arr');
  assert.equal(cmds.find((c) => c.name === 'reset').default_member_permissions, String(PermissionFlagsBits.ManageMessages));
  assert.equal(cmds.find((c) => c.name === 'ask').options[0].required, true);
});

test('buildCommands: at most 25 persona choices', () => {
  const personas = {};
  for (let i = 0; i < 40; i += 1) personas[`p${i}`] = { prompt: 'x' };
  const { config } = makeBot({ config: { personas } });
  const persona = buildCommands(config).find((c) => c.name === 'persona');
  assert.equal(persona.options[0].options[0].choices.length, 25);
});

test('/ask defers, answers with the question quoted, uses the pipeline', async () => {
  const { deps: d, provider } = deps({ answers: ['Four.'] });
  const it = interaction({ name: 'ask', options: { question: 'What is 2+2?' } });
  assert.equal(await handleInteraction(it, d), 'ask');
  assert.equal(it.log[0].type, 'defer');
  assert.equal(it.log[0].flags, undefined);
  assert.equal(it.log[1].type, 'edit');
  assert.equal(it.log[1].content, '> What is 2+2?\nFour.');
  assert.equal(provider.calls[0].messages[0].content, 'Ana: What is 2+2?');
});

test('/ask private is ephemeral and long answers use follow-ups', async () => {
  const long = 'word '.repeat(700);
  const { deps: d } = deps({ answers: [long] });
  const it = interaction({ name: 'ask', options: { question: 'long please', private: true } });
  await handleInteraction(it, d);
  assert.equal(it.log[0].flags, MessageFlags.Ephemeral);
  const follow = it.log.filter((l) => l.type === 'followUp');
  assert.ok(follow.length >= 1);
  assert.equal(follow[0].flags, MessageFlags.Ephemeral);
  assert.ok(!it.log[1].content.startsWith('>'), 'private answers do not quote the question');
});

test('/ask over quota replies privately without calling the provider', async () => {
  const { deps: d, provider } = deps({ config: { quotas: { messagesPerDay: 1 } } });
  await handleInteraction(interaction({ name: 'ask', options: { question: 'a' } }), d);
  const it = interaction({ name: 'ask', options: { question: 'b' } });
  await handleInteraction(it, d);
  assert.equal(provider.calls.length, 1);
  assert.equal(it.log[0].type, 'reply');
  assert.equal(it.log[0].flags, MessageFlags.Ephemeral);
  assert.match(it.log[0].content, /daily limit/);
});

test('/ask in a channel outside the allowlist', async () => {
  const { deps: d, provider } = deps({ config: { allowedChannels: ['other'] } });
  const it = interaction({ name: 'ask', options: { question: 'a' } });
  await handleInteraction(it, d);
  assert.equal(provider.calls.length, 0);
  assert.equal(it.log[0].content, d.config.messages.notAllowed);
});

test('/ask provider error shows the short message', async () => {
  const { ProviderError } = require('../src/providers/errors');
  const { deps: d } = deps({ answers: [new ProviderError('rate_limit', 'x')] });
  const it = interaction({ name: 'ask', options: { question: 'a' } });
  await handleInteraction(it, d);
  assert.equal(it.log[1].content, d.config.messages.rateLimited);
});

test('/persona needs Manage Server', async () => {
  const { deps: d, store } = deps({ config: { personas: { pirate: { prompt: 'Arr.' } } } });
  const it = interaction({ name: 'persona', sub: 'set', options: { name: 'pirate' } });
  await handleInteraction(it, d);
  assert.match(it.log[0].content, /Manage Server/);
  assert.equal(store.peekChannel('c1'), undefined);
});

test('/persona set, show, custom, clear', async () => {
  const { deps: d, store, bot } = deps({ config: { personas: { pirate: { prompt: 'Arr.' } } } });
  const admin = [PermissionFlagsBits.ManageGuild];
  bot.memory.addExchange('c1', 'u', 'b');

  let it = interaction({ name: 'persona', sub: 'set', options: { name: 'pirate' }, perms: admin });
  await handleInteraction(it, d);
  assert.match(it.log[0].content, /\*\*pirate\*\*/);
  assert.equal(it.log[0].flags, MessageFlags.Ephemeral);
  assert.equal(store.peekChannel('c1').persona, 'pirate');
  assert.deepEqual(bot.memory.get('c1'), [], 'memory cleared on persona change');

  it = interaction({ name: 'persona', sub: 'show', perms: admin });
  await handleInteraction(it, d);
  assert.match(it.log[0].content, /Persona: \*\*pirate\*\* \(from channel\)/);
  assert.match(it.log[0].content, /Arr\./);

  it = interaction({ name: 'persona', sub: 'custom', options: { prompt: '  Answer in French. ' }, perms: [PermissionFlagsBits.Administrator] });
  await handleInteraction(it, d);
  assert.equal(store.peekChannel('c1').customPrompt, 'Answer in French.');

  it = interaction({ name: 'persona', sub: 'clear', perms: admin });
  await handleInteraction(it, d);
  assert.match(it.log[0].content, /Back to \*\*assistant\*\* \(default\)/);
});

test('/persona set with an unknown name', async () => {
  const { deps: d } = deps();
  const it = interaction({ name: 'persona', sub: 'set', options: { name: 'ghost' }, perms: [PermissionFlagsBits.ManageGuild] });
  await handleInteraction(it, d);
  assert.match(it.log[0].content, /Unknown persona/);
});

test('/reset clears the channel memory (Manage Messages)', async () => {
  const { deps: d, bot } = deps();
  bot.memory.addExchange('c1', 'u', 'b');
  let it = interaction({ name: 'reset' });
  await handleInteraction(it, d);
  assert.match(it.log[0].content, /Manage Messages/);
  assert.equal(bot.memory.get('c1').length, 2);

  it = interaction({ name: 'reset', perms: [PermissionFlagsBits.ManageMessages] });
  await handleInteraction(it, d);
  assert.equal(it.log[0].content, 'Memory cleared (2 messages forgotten).');
  assert.deepEqual(bot.memory.get('c1'), []);

  it = interaction({ name: 'reset', perms: [PermissionFlagsBits.ManageMessages] });
  await handleInteraction(it, d);
  assert.equal(it.log[0].content, 'Memory was already empty.');
});

test('/usage shows the user limit; admins also see server totals', async () => {
  const { deps: d, bot } = deps({ config: { quotas: { messagesPerDay: 10, roles: { vip: 50 } }, cooldownSeconds: 5 } });
  bot.quotas.record('u1', 'g1', { input: 100, output: 40 });

  let it = interaction({ name: 'usage', roles: ['vip'] });
  await handleInteraction(it, d);
  assert.match(it.log[0].content, /Today: \*\*1\*\* message, limit: \*\*50\*\*/);
  assert.match(it.log[0].content, /Cooldown: 5 s/);
  assert.doesNotMatch(it.log[0].content, /Server today/);

  it = interaction({ name: 'usage', perms: [PermissionFlagsBits.ManageGuild] });
  await handleInteraction(it, d);
  assert.match(it.log[0].content, /limit: \*\*unlimited\*\*/);
  assert.match(it.log[0].content, /Server today: 1 answers, 100 input \+ 40 output tokens\. Model: `fake\/fake-1`/);
});

test('commands outside a server and unknown commands', async () => {
  const { deps: d } = deps();
  const it = interaction({ name: 'usage', guildId: null });
  await handleInteraction(it, d);
  assert.match(it.log[0].content, /in a server/);
  assert.equal(await handleInteraction(interaction({ name: 'nope' }), d), null);
  assert.equal(await handleInteraction({ isChatInputCommand: () => false }, d), null);
});

test('threads use the parent channel persona in /persona show', async () => {
  const { deps: d } = deps({ config: { personas: { pirate: { prompt: 'Arr.' } }, channels: { parent: { persona: 'pirate' } } } });
  const it = interaction({ name: 'persona', sub: 'show', perms: [PermissionFlagsBits.ManageGuild], thread: 'parent', channelId: 't1' });
  await handleInteraction(it, d);
  assert.match(it.log[0].content, /\*\*pirate\*\* \(from config\)/);
});
