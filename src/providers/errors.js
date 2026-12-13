'use strict';

/**
 * One error type for every provider, so the bot can answer with a short,
 * useful message whatever API is behind it.
 *
 * kind:
 *   auth        missing or rejected API key
 *   rate_limit  the provider says "slow down" (HTTP 429)
 *   unavailable provider down, overloaded or unreachable
 *   timeout     no answer in time
 *   not_found   unknown model (or wrong URL)
 *   bad_request the provider refused the request
 *   blocked     the provider's own safety filter refused to answer
 *   empty       the provider answered with no text
 */
class ProviderError extends Error {
  constructor(kind, message, { provider = '', status = 0, retryAfter = 0 } = {}) {
    super(message);
    this.name = 'ProviderError';
    this.kind = kind;
    this.provider = provider;
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

/** Pull a readable message out of the error bodies of the four APIs. */
function errorMessageFromBody(body) {
  if (!body) return '';
  if (typeof body === 'string') return body.slice(0, 300);
  if (typeof body.error === 'string') return body.error; // Ollama
  if (body.error && typeof body.error.message === 'string') return body.error.message; // OpenAI, Anthropic, Gemini
  if (typeof body.message === 'string') return body.message;
  return '';
}

function kindFromStatus(status) {
  if (status === 401 || status === 403) return 'auth';
  if (status === 404) return 'not_found';
  if (status === 408) return 'timeout';
  if (status === 429) return 'rate_limit';
  if (status === 529 || status >= 500) return 'unavailable';
  return 'bad_request';
}

function fromHttp(provider, status, body, headers) {
  const detail = errorMessageFromBody(body) || `HTTP ${status}`;
  let retryAfter = 0;
  const raw = headers && typeof headers.get === 'function' ? headers.get('retry-after') : null;
  if (raw && /^\d+(\.\d+)?$/.test(raw)) retryAfter = Math.ceil(Number(raw));
  return new ProviderError(kindFromStatus(status), `${provider}: ${detail}`, { provider, status, retryAfter });
}

function fromNetwork(provider, err) {
  if (err && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
    return new ProviderError('timeout', `${provider}: no answer before the timeout`, { provider });
  }
  const c = err && err.cause;
  const code = c && (c.code || (Array.isArray(c.errors) && c.errors[0] && c.errors[0].code) || c.message);
  const cause = code ? ` (${code})` : '';
  return new ProviderError('unavailable', `${provider}: ${err && err.message ? err.message : 'network error'}${cause}`, { provider });
}

module.exports = { ProviderError, fromHttp, fromNetwork, errorMessageFromBody, kindFromStatus };
