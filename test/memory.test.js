'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { estimateTokens, trimMemory, ChannelMemory } = require('../src/memory');
const { JsonStore } = require('../src/store');

const e = (role, n) => ({ role, content: 'x'.repeat(n) });

test('estimateTokens is about 4 chars per token', () => {
  assert.equal(estimateTokens(''), 0);
  assert.equal(estimateTokens('abcd'), 1);
  assert.equal(estimateTokens('abcde'), 2);
  assert.equal(estimateTokens(null), 0);
});

test('trimMemory keeps the last N messages', () => {
  const list = Array.from({ length: 10 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `m${i}` }));
  const out = trimMemory(list, { maxMessages: 4, maxTokens: 1000 });
  assert.deepEqual(out.map((m) => m.content), ['m6', 'm7', 'm8', 'm9']);
});

test('trimMemory drops the oldest messages to fit the token cap', () => {
  const list = [e('user', 400), e('assistant', 400), e('user', 400), e('assistant', 400)]; // 100 tokens each
  const out = trimMemory(list, { maxMessages: 10, maxTokens: 250 });
  assert.equal(out.length, 2);
  assert.deepEqual(out, list.slice(2));
});

test('trimMemory always keeps the newest entry, even if alone over the cap', () => {
  const out = trimMemory([e('user', 40), e('assistant', 4000)], { maxMessages: 10, maxTokens: 100 });
  assert.equal(out.length, 1);
  assert.equal(out[0].role, 'assistant');
});

test('trimMemory with maxMessages 0 keeps nothing', () => {
  assert.deepEqual(trimMemory([e('user', 1)], { maxMessages: 0, maxTokens: 100 }), []);
});

test('ChannelMemory stores exchanges per channel and never starts with a bot turn', () => {
  const store = new JsonStore(null);
  const mem = new ChannelMemory(store, { maxMessages: 3, maxTokens: 1000 });
  mem.addExchange('a', 'u1', 'b1');
  mem.addExchange('a', 'u2', 'b2');
  const a = mem.get('a');
  // maxMessages 3 would keep [b1, u2, b2]; the leading bot turn is dropped.
  assert.deepEqual(a.map((m) => m.content), ['u2', 'b2']);
  assert.deepEqual(mem.get('b'), []);
});

test('ChannelMemory.clear returns the count and empties the channel', () => {
  const store = new JsonStore(null);
  const mem = new ChannelMemory(store, { maxMessages: 10, maxTokens: 1000 });
  mem.addExchange('a', 'u', 'b');
  assert.equal(mem.clear('a'), 2);
  assert.deepEqual(mem.get('a'), []);
  assert.equal(mem.clear('a'), 0);
  assert.equal(mem.clear('never-used'), 0);
});

test('ChannelMemory disabled with maxMessages 0', () => {
  const store = new JsonStore(null);
  const mem = new ChannelMemory(store, { maxMessages: 0, maxTokens: 1000 });
  mem.addExchange('a', 'u', 'b');
  assert.deepEqual(mem.get('a'), []);
});

test('get returns a copy, not the stored array', () => {
  const store = new JsonStore(null);
  const mem = new ChannelMemory(store, { maxMessages: 10, maxTokens: 1000 });
  mem.addExchange('a', 'u', 'b');
  mem.get('a').push({ role: 'user', content: 'injected' });
  assert.equal(mem.get('a').length, 2);
});
