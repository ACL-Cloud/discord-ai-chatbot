'use strict';

const { ProviderError, fromHttp, fromNetwork } = require('./errors');

const PROVIDERS = {
  openai: require('./openai'),
  anthropic: require('./anthropic'),
  gemini: require('./gemini'),
  ollama: require('./ollama'),
};

/**
 * Merge consecutive messages with the same role and make sure the
 * conversation starts with a user turn: every API accepts that shape.
 */
function normalizeMessages(messages) {
  const out = [];
  for (const m of messages) {
    if (!m || !m.content || (m.role !== 'user' && m.role !== 'assistant')) continue;
    const last = out[out.length - 1];
    if (last && last.role === m.role) last.content += `\n\n${m.content}`;
    else out.push({ role: m.role, content: String(m.content) });
  }
  while (out.length && out[0].role !== 'user') out.shift();
  return out;
}

/**
 * Build a provider client.
 * cfg: { provider, model, apiKey, baseUrl, timeoutMs, reasoningEffort, think, keepAlive }
 * The returned object has one method: chat({ system, messages, maxTokens }).
 */
function createProvider(cfg, { fetchImpl = globalThis.fetch } = {}) {
  const impl = PROVIDERS[cfg.provider];
  if (!impl) {
    throw new ProviderError('bad_request', `Unknown AI_PROVIDER "${cfg.provider}". Use one of: ${Object.keys(PROVIDERS).join(', ')}`);
  }
  const model = cfg.model || impl.DEFAULT_MODEL;
  const settings = { ...cfg, model };

  async function chat({ system = '', messages, maxTokens = 800 }) {
    impl.checkConfig(settings);
    const clean = normalizeMessages(messages);
    if (!clean.length) throw new ProviderError('bad_request', 'nothing to send', { provider: impl.name });
    const req = impl.buildRequest({ system, messages: clean, maxTokens }, settings);
    let res;
    try {
      res = await fetchImpl(req.url, {
        method: 'POST',
        headers: req.headers,
        body: JSON.stringify(req.body),
        signal: AbortSignal.timeout(settings.timeoutMs || 60000),
      });
    } catch (err) {
      throw fromNetwork(impl.name, err);
    }
    let raw = '';
    try {
      raw = await res.text();
    } catch (err) {
      throw fromNetwork(impl.name, err);
    }
    let json = null;
    try {
      json = raw ? JSON.parse(raw) : null;
    } catch {
      json = null;
    }
    if (!res.ok) throw fromHttp(impl.name, res.status, json || raw, res.headers);
    if (!json || typeof json !== 'object') {
      throw new ProviderError('unavailable', `${impl.name}: the answer is not JSON`, { provider: impl.name, status: res.status });
    }
    const out = impl.parseResponse(json);
    const text = (out.text || '').trim();
    if (!text) {
      if (out.finish === 'blocked' || out.finish === 'refusal') {
        throw new ProviderError('blocked', `${impl.name}: the provider refused to answer`, { provider: impl.name });
      }
      const hint = out.finish === 'length' ? ' (the token limit was reached before any text: raise maxOutputTokens)' : '';
      throw new ProviderError('empty', `${impl.name}: empty answer${hint}`, { provider: impl.name });
    }
    return { text, finish: out.finish, usage: out.usage, model };
  }

  return { name: impl.name, model, chat };
}

module.exports = { createProvider, normalizeMessages, PROVIDERS };
