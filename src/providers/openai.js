'use strict';

// OpenAI Responses API: POST {base}/responses
// https://developers.openai.com/api/docs/guides/text
const { ProviderError } = require('./errors');

const DEFAULT_MODEL = 'gpt-6-luna';
const DEFAULT_BASE_URL = 'https://api.openai.com/v1';

function buildRequest({ system, messages, maxTokens }, cfg) {
  const body = {
    model: cfg.model || DEFAULT_MODEL,
    input: messages.map((m) => ({ role: m.role, content: m.content })),
    max_output_tokens: maxTokens,
    store: false,
  };
  if (system) body.instructions = system;
  if (cfg.reasoningEffort) body.reasoning = { effort: cfg.reasoningEffort };
  return {
    url: `${(cfg.baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, '')}/responses`,
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${cfg.apiKey}`,
    },
    body,
  };
}

function parseResponse(json) {
  const parts = [];
  let refusal = '';
  for (const item of Array.isArray(json.output) ? json.output : []) {
    if (item.type !== 'message' || !Array.isArray(item.content)) continue;
    for (const c of item.content) {
      if (c.type === 'output_text' && typeof c.text === 'string') parts.push(c.text);
      else if (c.type === 'refusal' && typeof c.refusal === 'string') refusal = c.refusal;
    }
  }
  const text = parts.join('') || refusal;
  let finish = 'stop';
  if (json.status === 'incomplete') {
    const reason = json.incomplete_details && json.incomplete_details.reason;
    finish = reason === 'max_output_tokens' ? 'length' : reason === 'content_filter' ? 'blocked' : 'other';
  } else if (refusal && !parts.length) {
    finish = 'refusal';
  }
  const u = json.usage || {};
  return { text, finish, usage: { input: u.input_tokens || 0, output: u.output_tokens || 0 } };
}

function checkConfig(cfg) {
  if (!cfg.apiKey && !cfg.baseUrl) {
    throw new ProviderError('auth', 'OPENAI_API_KEY is missing', { provider: 'openai' });
  }
}

module.exports = { name: 'openai', DEFAULT_MODEL, buildRequest, parseResponse, checkConfig };
