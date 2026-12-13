'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { resolvePersona, setChannelPersona, buildSystemPrompt } = require('../src/persona');
const { mergeConfig } = require('../src/config');
const { JsonStore } = require('../src/store');

const config = mergeConfig({
  defaultPersona: 'assistant',
  personas: {
    assistant: { prompt: 'You help.' },
    pirate: { prompt: 'Arr.' },
    support: { prompt: 'You answer support questions.' },
  },
  channels: { help: { persona: 'support' }, forum: { persona: 'pirate' }, stale: { persona: 'removed' } },
});

test('default persona when nothing is set', () => {
  assert.deepEqual(resolvePersona(config, new JsonStore(null), 'x'), { name: 'assistant', prompt: 'You help.', source: 'default' });
});

test('channel from config.json', () => {
  const p = resolvePersona(config, new JsonStore(null), 'help');
  assert.equal(p.name, 'support');
  assert.equal(p.source, 'config');
});

test('threads inherit the parent channel', () => {
  const store = new JsonStore(null);
  assert.equal(resolvePersona(config, store, 'thread1', 'forum').name, 'pirate');
  setChannelPersona(store, 'forum', { persona: 'support' });
  const p = resolvePersona(config, store, 'thread1', 'forum');
  assert.equal(p.name, 'support');
  assert.equal(p.source, 'parent');
});

test('/persona overrides config.json, custom prompt wins', () => {
  const store = new JsonStore(null);
  setChannelPersona(store, 'help', { persona: 'pirate' });
  assert.equal(resolvePersona(config, store, 'help').name, 'pirate');
  setChannelPersona(store, 'help', { customPrompt: 'Only haiku.' });
  assert.deepEqual(resolvePersona(config, store, 'help'), { name: 'custom', prompt: 'Only haiku.', source: 'channel' });
  setChannelPersona(store, 'help', {});
  assert.equal(resolvePersona(config, store, 'help').name, 'support');
});

test('a stored persona removed from config falls back', () => {
  const store = new JsonStore(null);
  store.channel('c').persona = 'gone';
  assert.equal(resolvePersona(config, store, 'c').name, 'assistant');
  assert.equal(resolvePersona(config, store, 'stale').name, 'assistant');
});

test('system prompt adds Discord hints unless disabled', () => {
  const p = { name: 'assistant', prompt: 'You help.' };
  const withHints = buildSystemPrompt(config, p);
  assert.ok(withHints.startsWith('You help.'));
  assert.match(withHints, /under 3800 characters/);
  assert.match(withHints, /never ping @everyone/);
  assert.equal(buildSystemPrompt({ ...config, discordHints: false }, p), 'You help.');
});
