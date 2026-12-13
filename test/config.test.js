'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { mergeConfig, validateConfig, loadConfigFile, loadEnv } = require('../src/config');
const { JsonStore } = require('../src/store');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aibot-'));

test('config.example.json is valid', () => {
  const { config } = loadConfigFile(path.join(__dirname, '..', 'config.example.json'));
  assert.deepEqual(validateConfig(config), []);
  assert.ok(Object.keys(config.personas).length >= 3);
});

test('defaults are valid and merge keeps nested defaults', () => {
  assert.deepEqual(validateConfig(mergeConfig({})), []);
  const cfg = mergeConfig({ memory: { maxMessages: 4 }, messages: { quota: 'Stop.' } });
  assert.equal(cfg.memory.maxMessages, 4);
  assert.equal(cfg.memory.maxTokens, 2000);
  assert.equal(cfg.messages.quota, 'Stop.');
  assert.ok(cfg.messages.cooldown);
  assert.ok(cfg.personas.assistant, 'built-in persona kept');
});

test('validateConfig reports clear problems', () => {
  const cfg = mergeConfig({
    defaultPersona: 'missing',
    personas: { 'Bad Name': { prompt: 'x' }, empty: { prompt: '' } },
    channels: { 1: { persona: 'nope' } },
    allowedChannels: 'x',
    memory: { maxMessages: -1, maxTokens: 5 },
    quotas: { messagesPerDay: 1.5, roles: { r: -2 } },
    cooldownSeconds: -1,
    maxOutputTokens: 1,
  });
  const p = validateConfig(cfg).join('\n');
  for (const needle of ['defaultPersona "missing"', 'persona name "Bad Name"', 'personas.empty.prompt', 'channels.1.persona "nope"', 'allowedChannels', 'memory.maxMessages', 'memory.maxTokens', 'quotas.messagesPerDay', 'quotas.roles.r', 'cooldownSeconds', 'maxOutputTokens']) {
    assert.ok(p.includes(needle), `expected: ${needle}`);
  }
});

test('loadConfigFile: missing file uses defaults, bad JSON is a clear error', () => {
  const dir = tmp();
  assert.equal(loadConfigFile(path.join(dir, 'none.json')).source, 'defaults');
  fs.writeFileSync(path.join(dir, 'bad.json'), '{ nope');
  assert.throws(() => loadConfigFile(path.join(dir, 'bad.json')), /invalid JSON/);
  fs.writeFileSync(path.join(dir, 'arr.json'), '[]');
  assert.throws(() => loadConfigFile(path.join(dir, 'arr.json')), /must be an object/);
});

test('loadEnv picks the key of the chosen provider', () => {
  const env = loadEnv({ AI_PROVIDER: 'Anthropic', ANTHROPIC_API_KEY: 'a', OPENAI_API_KEY: 'o', AI_MODEL: 'claude-sonnet-5-5', AI_TIMEOUT_SECONDS: '30' });
  assert.equal(env.ai.provider, 'anthropic');
  assert.equal(env.ai.apiKey, 'a');
  assert.equal(env.ai.model, 'claude-sonnet-5-5');
  assert.equal(env.ai.timeoutMs, 30000);
  const o = loadEnv({ AI_PROVIDER: 'ollama', OLLAMA_URL: 'http://ollama:11434', OLLAMA_THINK: 'false' });
  assert.equal(o.ai.baseUrl, 'http://ollama:11434');
  assert.equal(o.ai.think, false);
  assert.equal(loadEnv({ OLLAMA_THINK: 'low', AI_PROVIDER: 'ollama' }).ai.think, 'low');
  assert.equal(loadEnv({}).ai.provider, 'openai');
  assert.equal(loadEnv({ REGISTER_COMMANDS: 'false' }).registerCommands, false);
  assert.equal(loadEnv({}).registerCommands, true);
});

test('JsonStore saves atomically and reloads', () => {
  const file = path.join(tmp(), 'data', 'state.json');
  const s = new JsonStore(file);
  s.channel('c').persona = 'pirate';
  s.flush();
  assert.ok(!fs.existsSync(`${file}.tmp`));
  const again = new JsonStore(file);
  assert.equal(again.peekChannel('c').persona, 'pirate');
});

test('JsonStore moves a broken file aside instead of crashing', () => {
  const dir = tmp();
  const file = path.join(dir, 'state.json');
  fs.writeFileSync(file, '{broken');
  const s = new JsonStore(file);
  assert.match(s.loadError, /moved to/);
  assert.deepEqual(s.data.channels, {});
  assert.equal(fs.readdirSync(dir).filter((f) => f.startsWith('state.json.broken-')).length, 1);
});

test('JsonStore debounced save writes once', async () => {
  const file = path.join(tmp(), 'state.json');
  const s = new JsonStore(file, { debounceMs: 20 });
  s.channel('a').persona = 'x';
  s.save();
  s.save();
  assert.equal(fs.existsSync(file), false);
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).channels.a.persona, 'x');
});

test('a directory in place of config.json (Docker bind mount) means defaults', () => {
  const dir = tmp();
  fs.mkdirSync(path.join(dir, 'config.json'));
  assert.equal(loadConfigFile(path.join(dir, 'config.json')).source, 'defaults');
});
