'use strict';

const { mergeConfig } = require('../src/config');
const { JsonStore } = require('../src/store');
const { ChatBot } = require('../src/chat');

const silent = { debug() {}, info() {}, warn() {}, error() {} };

function capturingLogger() {
  const lines = [];
  const log = {};
  for (const l of ['debug', 'info', 'warn', 'error']) log[l] = (...p) => lines.push(`${l} ${p.join(' ')}`);
  log.lines = lines;
  return log;
}

/** A provider that records the calls and answers from a script. */
function fakeProvider(answers = ['ok']) {
  const calls = [];
  let i = 0;
  return {
    name: 'fake',
    model: 'fake-1',
    calls,
    async chat(req) {
      calls.push(req);
      const a = answers[Math.min(i, answers.length - 1)];
      i += 1;
      if (a instanceof Error) throw a;
      if (typeof a === 'function') return a(req);
      return { text: a, finish: 'stop', usage: { input: 10, output: 5 }, model: 'fake-1' };
    },
  };
}

function makeBot({ config = {}, answers, now, logger = silent } = {}) {
  const cfg = mergeConfig({ cooldownSeconds: 0, ...config });
  const store = new JsonStore(null);
  const provider = fakeProvider(answers);
  const bot = new ChatBot({ config: cfg, store, provider, logger, now });
  return { bot, store, provider, config: cfg };
}

/** Minimal fetch Response. */
function jsonResponse(status, body, headers = {}) {
  const h = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (k) => (h.has(k.toLowerCase()) ? h.get(k.toLowerCase()) : null) },
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  };
}

function mockFetch(responder) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init, body: init && init.body ? JSON.parse(init.body) : null });
    return responder(url, init, calls.length);
  };
  fn.calls = calls;
  return fn;
}

module.exports = { silent, capturingLogger, fakeProvider, makeBot, jsonResponse, mockFetch };
