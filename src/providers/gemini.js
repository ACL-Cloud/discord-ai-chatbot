'use strict';

// Google Gemini API: POST {base}/v1beta/models/{model}:generateContent
// https://ai.google.dev/api/generate-content
const { ProviderError } = require('./errors');

const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
const DEFAULT_BASE_URL = 'https://generativelanguage.googleapis.com';

function buildRequest({ system, messages, maxTokens }, cfg) {
  const model = String(cfg.model || DEFAULT_MODEL).replace(/^models\//, '');
  const body = {
    contents: messages.map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    })),
    generationConfig: { maxOutputTokens: maxTokens },
  };
  if (system) body.systemInstruction = { parts: [{ text: system }] };
  return {
    url: `${(cfg.baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, '')}/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    headers: {
      'content-type': 'application/json',
      'x-goog-api-key': cfg.apiKey,
    },
    body,
  };
}

const BLOCKED = new Set(['SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII', 'IMAGE_SAFETY']);

function parseResponse(json) {
  const u = json.usageMetadata || {};
  const usage = { input: u.promptTokenCount || 0, output: (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0) };
  if (json.promptFeedback && json.promptFeedback.blockReason) {
    return { text: '', finish: 'blocked', usage };
  }
  const cand = Array.isArray(json.candidates) && json.candidates[0] ? json.candidates[0] : {};
  const parts = cand.content && Array.isArray(cand.content.parts) ? cand.content.parts : [];
  // Parts flagged "thought" are the model's reasoning, not the answer.
  const text = parts.filter((p) => !p.thought && typeof p.text === 'string').map((p) => p.text).join('');
  const reason = cand.finishReason;
  let finish = 'stop';
  if (reason === 'MAX_TOKENS') finish = 'length';
  else if (BLOCKED.has(reason)) finish = 'blocked';
  else if (reason && reason !== 'STOP') finish = 'other';
  return { text, finish, usage };
}

function checkConfig(cfg) {
  if (!cfg.apiKey) throw new ProviderError('auth', 'GEMINI_API_KEY is missing', { provider: 'gemini' });
}

module.exports = { name: 'gemini', DEFAULT_MODEL, buildRequest, parseResponse, checkConfig };
