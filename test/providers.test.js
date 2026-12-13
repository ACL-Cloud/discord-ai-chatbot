'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createProvider, normalizeMessages } = require('../src/providers');
const openai = require('../src/providers/openai');
const anthropic = require('../src/providers/anthropic');
const gemini = require('../src/providers/gemini');
const ollama = require('../src/providers/ollama');
const { ProviderError } = require('../src/providers/errors');
const { jsonResponse, mockFetch } = require('./helpers');

const convo = [
  { role: 'user', content: 'Ana: hi' },
  { role: 'assistant', content: 'Hello Ana' },
  { role: 'user', content: 'Ana: 2+2?' },
];

test('normalizeMessages merges same-role turns and starts with a user turn', () => {
  const out = normalizeMessages([
    { role: 'assistant', content: 'orphan' },
    { role: 'user', content: 'a' },
    { role: 'user', content: 'b' },
    { role: 'system', content: 'ignored' },
    { role: 'assistant', content: '' },
    { role: 'assistant', content: 'c' },
  ]);
  assert.deepEqual(out, [
    { role: 'user', content: 'a\n\nb' },
    { role: 'assistant', content: 'c' },
  ]);
});

test('openai: request uses the Responses API', () => {
  const r = openai.buildRequest({ system: 'Be nice', messages: convo, maxTokens: 300 }, { apiKey: 'sk-x', model: 'gpt-6-luna', reasoningEffort: 'low' });
  assert.equal(r.url, 'https://api.openai.com/v1/responses');
  assert.equal(r.headers.authorization, 'Bearer sk-x');
  assert.equal(r.body.model, 'gpt-6-luna');
  assert.equal(r.body.instructions, 'Be nice');
  assert.equal(r.body.max_output_tokens, 300);
  assert.equal(r.body.store, false);
  assert.deepEqual(r.body.reasoning, { effort: 'low' });
  assert.deepEqual(r.body.input[1], { role: 'assistant', content: 'Hello Ana' });
});

test('openai: custom base URL without trailing slash duplication', () => {
  const r = openai.buildRequest({ system: '', messages: convo, maxTokens: 10 }, { apiKey: 'k', baseUrl: 'http://proxy.local/v1/' });
  assert.equal(r.url, 'http://proxy.local/v1/responses');
  assert.equal(r.body.instructions, undefined);
  assert.equal(r.body.reasoning, undefined);
});

test('openai: parses output_text and skips reasoning items', () => {
  const out = openai.parseResponse({
    status: 'completed',
    output: [
      { type: 'reasoning', summary: [] },
      { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Four', annotations: [] }, { type: 'output_text', text: '.' }] },
    ],
    usage: { input_tokens: 12, output_tokens: 3 },
  });
  assert.deepEqual(out, { text: 'Four.', finish: 'stop', usage: { input: 12, output: 3 } });
});

test('openai: incomplete because of max_output_tokens is "length"', () => {
  const out = openai.parseResponse({ status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, output: [] });
  assert.equal(out.finish, 'length');
  assert.equal(out.text, '');
});

test('openai: refusal text is returned', () => {
  const out = openai.parseResponse({ status: 'completed', output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'I cannot help with that.' }] }] });
  assert.equal(out.text, 'I cannot help with that.');
  assert.equal(out.finish, 'refusal');
});

test('anthropic: request has version header, system and max_tokens', () => {
  const r = anthropic.buildRequest({ system: 'Be nice', messages: convo, maxTokens: 500 }, { apiKey: 'sk-ant' });
  assert.equal(r.url, 'https://api.anthropic.com/v1/messages');
  assert.equal(r.headers['x-api-key'], 'sk-ant');
  assert.equal(r.headers['anthropic-version'], anthropic.API_VERSION);
  assert.equal(r.body.model, anthropic.DEFAULT_MODEL);
  assert.equal(r.body.system, 'Be nice');
  assert.equal(r.body.max_tokens, 500);
  assert.equal(r.body.messages.length, 3);
  assert.equal('temperature' in r.body, false);
});

test('anthropic: keeps text blocks only, maps stop_reason', () => {
  const out = anthropic.parseResponse({
    content: [{ type: 'thinking', thinking: 'hmm' }, { type: 'text', text: 'Four' }],
    stop_reason: 'end_turn',
    usage: { input_tokens: 20, output_tokens: 2 },
  });
  assert.deepEqual(out, { text: 'Four', finish: 'stop', usage: { input: 20, output: 2 } });
  assert.equal(anthropic.parseResponse({ content: [], stop_reason: 'max_tokens' }).finish, 'length');
  assert.equal(anthropic.parseResponse({ content: [], stop_reason: 'refusal' }).finish, 'refusal');
});

test('gemini: request uses contents/parts, model role and systemInstruction', () => {
  const r = gemini.buildRequest({ system: 'Be nice', messages: convo, maxTokens: 256 }, { apiKey: 'g-key', model: 'models/gemini-3.8-flash' });
  assert.equal(r.url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent');
  assert.equal(r.headers['x-goog-api-key'], 'g-key');
  assert.equal(r.url.includes('g-key'), false, 'the key must not be in the URL');
  assert.deepEqual(r.body.systemInstruction, { parts: [{ text: 'Be nice' }] });
  assert.deepEqual(r.body.contents.map((c) => c.role), ['user', 'model', 'user']);
  assert.equal(r.body.generationConfig.maxOutputTokens, 256);
});

test('gemini: skips thought parts, maps finish reasons and block reasons', () => {
  const out = gemini.parseResponse({
    candidates: [{ content: { role: 'model', parts: [{ text: 'thinking...', thought: true }, { text: 'Four' }] }, finishReason: 'STOP' }],
    usageMetadata: { promptTokenCount: 9, candidatesTokenCount: 1, thoughtsTokenCount: 4 },
  });
  assert.deepEqual(out, { text: 'Four', finish: 'stop', usage: { input: 9, output: 5 } });
  assert.equal(gemini.parseResponse({ candidates: [{ finishReason: 'MAX_TOKENS' }] }).finish, 'length');
  assert.equal(gemini.parseResponse({ candidates: [{ finishReason: 'SAFETY' }] }).finish, 'blocked');
  assert.equal(gemini.parseResponse({ promptFeedback: { blockReason: 'PROHIBITED_CONTENT' } }).finish, 'blocked');
});

test('ollama: request puts system first, no stream, num_predict', () => {
  const r = ollama.buildRequest({ system: 'Be nice', messages: convo, maxTokens: 128 }, { model: 'qwen3:1.7b', think: false, keepAlive: '30m' });
  assert.equal(r.url, 'http://localhost:11434/api/chat');
  assert.equal(r.body.stream, false);
  assert.equal(r.body.think, false);
  assert.equal(r.body.keep_alive, '30m');
  assert.deepEqual(r.body.options, { num_predict: 128 });
  assert.deepEqual(r.body.messages[0], { role: 'system', content: 'Be nice' });
  assert.equal(r.headers.authorization, undefined);
  const withKey = ollama.buildRequest({ system: '', messages: convo, maxTokens: 1 }, { apiKey: 'k', baseUrl: 'http://gpu:11434/' });
  assert.equal(withKey.url, 'http://gpu:11434/api/chat');
  assert.equal(withKey.headers.authorization, 'Bearer k');
  assert.equal(withKey.body.think, undefined);
});

test('ollama: strips inline <think> blocks and reads counts', () => {
  const out = ollama.parseResponse({ message: { role: 'assistant', content: '<think>\nlet me see\n</think>\n\nFour' }, done: true, done_reason: 'stop', prompt_eval_count: 30, eval_count: 7 });
  assert.deepEqual(out, { text: 'Four', finish: 'stop', usage: { input: 30, output: 7 } });
  assert.equal(ollama.stripThinking('no tags'), 'no tags');
  assert.equal(ollama.parseResponse({ message: { content: 'x' }, done_reason: 'length' }).finish, 'length');
});

test('createProvider: end to end with a mocked fetch for each provider', async () => {
  const bodies = {
    openai: { status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: 'A' }] }], usage: { input_tokens: 1, output_tokens: 1 } },
    anthropic: { content: [{ type: 'text', text: 'B' }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } },
    gemini: { candidates: [{ content: { parts: [{ text: 'C' }] }, finishReason: 'STOP' }] },
    ollama: { message: { content: 'D' }, done: true, done_reason: 'stop' },
  };
  for (const [name, body] of Object.entries(bodies)) {
    const fetchImpl = mockFetch(() => jsonResponse(200, body));
    const p = createProvider({ provider: name, apiKey: 'key' }, { fetchImpl });
    const out = await p.chat({ system: 's', messages: convo, maxTokens: 10 });
    assert.ok(out.text.length === 1, name);
    assert.equal(fetchImpl.calls.length, 1);
    assert.equal(fetchImpl.calls[0].init.method, 'POST');
    assert.ok(fetchImpl.calls[0].init.signal, 'a timeout signal is set');
  }
});

test('createProvider: unknown provider and missing keys', async () => {
  assert.throws(() => createProvider({ provider: 'nope' }), /Unknown AI_PROVIDER/);
  for (const name of ['openai', 'anthropic', 'gemini']) {
    const fetchImpl = mockFetch(() => jsonResponse(200, {}));
    const p = createProvider({ provider: name, apiKey: '' }, { fetchImpl });
    await assert.rejects(p.chat({ messages: convo }), (e) => e instanceof ProviderError && e.kind === 'auth');
    assert.equal(fetchImpl.calls.length, 0, 'no request without a key');
  }
});

test('createProvider: HTTP errors map to kinds', async () => {
  const cases = [
    [401, { error: { message: 'bad key' } }, 'auth'],
    [403, { error: { message: 'denied' } }, 'auth'],
    [404, { error: "model 'x' not found" }, 'not_found'],
    [429, { type: 'error', error: { type: 'rate_limit_error', message: 'slow down' } }, 'rate_limit'],
    [529, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }, 'unavailable'],
    [503, 'Service Unavailable', 'unavailable'],
    [400, { error: { code: 400, message: 'bad', status: 'INVALID_ARGUMENT' } }, 'bad_request'],
  ];
  for (const [status, body, kind] of cases) {
    const p = createProvider({ provider: 'anthropic', apiKey: 'k' }, { fetchImpl: mockFetch(() => jsonResponse(status, body, { 'retry-after': '7' })) });
    await assert.rejects(p.chat({ messages: convo }), (e) => {
      assert.equal(e.kind, kind, `status ${status}`);
      assert.equal(e.status, status);
      assert.equal(e.retryAfter, 7);
      return true;
    });
  }
});

test('createProvider: error message comes from the body', async () => {
  const p = createProvider({ provider: 'ollama' }, { fetchImpl: mockFetch(() => jsonResponse(404, { error: "model 'tiny' not found" })) });
  await assert.rejects(p.chat({ messages: convo }), /model 'tiny' not found/);
});

test('createProvider: network failure and timeout', async () => {
  const down = createProvider({ provider: 'ollama' }, {
    fetchImpl: async () => {
      const err = new TypeError('fetch failed');
      err.cause = { code: 'ECONNREFUSED' };
      throw err;
    },
  });
  await assert.rejects(down.chat({ messages: convo }), (e) => e.kind === 'unavailable' && /ECONNREFUSED/.test(e.message));

  const slow = createProvider({ provider: 'ollama', timeoutMs: 20 }, {
    fetchImpl: (url, init) =>
      new Promise((resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(init.signal.reason));
      }),
  });
  // AbortSignal.timeout does not keep the process alive: hold it open for the test.
  const keep = setTimeout(() => {}, 1000);
  await assert.rejects(slow.chat({ messages: convo }), (e) => e.kind === 'timeout');
  clearTimeout(keep);
});

test('createProvider: non JSON, empty and blocked answers', async () => {
  const html = createProvider({ provider: 'ollama' }, { fetchImpl: mockFetch(() => jsonResponse(200, '<html>proxy</html>')) });
  await assert.rejects(html.chat({ messages: convo }), (e) => e.kind === 'unavailable');

  const empty = createProvider({ provider: 'openai', apiKey: 'k' }, {
    fetchImpl: mockFetch(() => jsonResponse(200, { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, output: [] })),
  });
  await assert.rejects(empty.chat({ messages: convo }), (e) => e.kind === 'empty' && /maxOutputTokens/.test(e.message));

  const blocked = createProvider({ provider: 'gemini', apiKey: 'k' }, { fetchImpl: mockFetch(() => jsonResponse(200, { promptFeedback: { blockReason: 'SAFETY' } })) });
  await assert.rejects(blocked.chat({ messages: convo }), (e) => e.kind === 'blocked');
});

test('createProvider: refuses an empty conversation', async () => {
  const p = createProvider({ provider: 'ollama' }, { fetchImpl: mockFetch(() => jsonResponse(200, {})) });
  await assert.rejects(p.chat({ messages: [{ role: 'assistant', content: 'x' }] }), (e) => e.kind === 'bad_request');
});
