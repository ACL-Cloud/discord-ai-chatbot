'use strict';

// Anthropic Messages API: POST https://api.anthropic.com/v1/messages
// https://platform.claude.com/docs/en/api/messages/create
const { ProviderError } = require('./errors');

const DEFAULT_MODEL = 'claude-haiku-5-5';
const DEFAULT_BASE_URL = 'https://api.anthropic.com';
const API_VERSION = '2026-10-21';

function buildRequest({ system, messages, maxTokens }, cfg) {
  const body = {
    model: cfg.model || DEFAULT_MODEL,
    max_tokens: maxTokens,
    messages: messages.map((m) => ({ role: m.role, content: m.content })),
  };
  if (system) body.system = system;
  return {
    url: `${(cfg.baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, '')}/v1/messages`,
    headers: {
      'content-type': 'application/json',
      'x-api-key': cfg.apiKey,
      'anthropic-version': API_VERSION,
    },
    body,
  };
}

function parseResponse(json) {
  // Only "text" blocks are the answer; "thinking" and other blocks are skipped.
  const text = (Array.isArray(json.content) ? json.content : [])
    .filter((b) => b.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text)
    .join('');
  const map = { end_turn: 'stop', stop_sequence: 'stop', max_tokens: 'length', refusal: 'refusal' };
  const u = json.usage || {};
  return {
    text,
    finish: map[json.stop_reason] || (json.stop_reason ? 'other' : 'stop'),
    usage: { input: u.input_tokens || 0, output: u.output_tokens || 0 },
  };
}

function checkConfig(cfg) {
  if (!cfg.apiKey) throw new ProviderError('auth', 'ANTHROPIC_API_KEY is missing', { provider: 'anthropic' });
}

module.exports = { name: 'anthropic', DEFAULT_MODEL, API_VERSION, buildRequest, parseResponse, checkConfig };
