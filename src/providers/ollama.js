'use strict';

// Ollama, local models: POST {OLLAMA_URL}/api/chat
// https://docs.ollama.com/api/chat
const DEFAULT_MODEL = 'llama3.2';
const DEFAULT_BASE_URL = 'http://localhost:11434';

function buildRequest({ system, messages, maxTokens }, cfg) {
  const body = {
    model: cfg.model || DEFAULT_MODEL,
    messages: [
      ...(system ? [{ role: 'system', content: system }] : []),
      ...messages.map((m) => ({ role: m.role, content: m.content })),
    ],
    stream: false,
    options: { num_predict: maxTokens },
  };
  if (cfg.think !== undefined && cfg.think !== null) body.think = cfg.think;
  if (cfg.keepAlive) body.keep_alive = cfg.keepAlive;
  const headers = { 'content-type': 'application/json' };
  if (cfg.apiKey) headers.authorization = `Bearer ${cfg.apiKey}`;
  return { url: `${(cfg.baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, '')}/api/chat`, headers, body };
}

/** Some models write their reasoning inline as <think>...</think>; it is not part of the answer. */
function stripThinking(text) {
  return text.replace(/<think>[\s\S]*?<\/think>/g, '').replace(/^[\s\S]*?<\/think>/, '').trim();
}

function parseResponse(json) {
  const content = json.message && typeof json.message.content === 'string' ? json.message.content : '';
  const finish = json.done_reason === 'length' ? 'length' : 'stop';
  return {
    text: stripThinking(content),
    finish,
    usage: { input: json.prompt_eval_count || 0, output: json.eval_count || 0 },
  };
}

function checkConfig() {
  // No key needed for a local Ollama.
}

module.exports = { name: 'ollama', DEFAULT_MODEL, buildRequest, parseResponse, checkConfig, stripThinking };
