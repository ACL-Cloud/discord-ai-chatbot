'use strict';

const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_PROMPT =
  'You are a friendly and helpful assistant in a Discord server. Answer clearly and briefly. ' +
  'If you do not know something, say so.';

const DEFAULT_MESSAGES = {
  rateLimited: 'The AI provider is busy right now. Try again in a minute.',
  unavailable: 'The AI provider is not reachable right now. Try again later.',
  timeout: 'The AI took too long to answer. Try again with a shorter question.',
  auth: 'The bot is not configured correctly (API key). An admin has to check the logs.',
  notFound: 'The configured AI model was not found. An admin has to check the logs.',
  blocked: 'The AI provider refused to answer this one.',
  error: 'Something went wrong while asking the AI. Try again.',
  quota: 'You reached your daily limit of {limit} messages. It resets at 00:00 UTC.',
  cooldown: 'Slow down a little: wait {seconds} s before the next question.',
  notAllowed: 'I do not answer in this channel.',
  empty: 'Ask me something after the mention.',
};

const DEFAULTS = {
  defaultPersona: 'assistant',
  personas: {
    assistant: { description: 'Helpful general assistant', prompt: DEFAULT_PROMPT },
  },
  channels: {},
  allowedChannels: [],
  ignoredChannels: [],
  memory: { maxMessages: 12, maxTokens: 2000 },
  quotas: { messagesPerDay: 30, roles: {}, unlimitedRoles: [], adminsUnlimited: true },
  cooldownSeconds: 5,
  maxOutputTokens: 800,
  maxReplyChars: 3800,
  maxInputChars: 2000,
  discordHints: true,
  messages: DEFAULT_MESSAGES,
};

const PROVIDER_KEYS = {
  openai: 'OPENAI_API_KEY',
  anthropic: 'ANTHROPIC_API_KEY',
  gemini: 'GEMINI_API_KEY',
  ollama: 'OLLAMA_API_KEY',
};

const PROVIDER_URLS = {
  openai: 'OPENAI_BASE_URL',
  anthropic: 'ANTHROPIC_BASE_URL',
  gemini: 'GEMINI_BASE_URL',
  ollama: 'OLLAMA_URL',
};

function isObject(v) {
  return v && typeof v === 'object' && !Array.isArray(v);
}

/** Merge user config over defaults (one level deep for nested objects). */
function mergeConfig(user) {
  const cfg = { ...DEFAULTS, ...user };
  for (const key of ['memory', 'quotas', 'messages']) {
    cfg[key] = { ...DEFAULTS[key], ...(isObject(user[key]) ? user[key] : {}) };
  }
  cfg.personas = { ...DEFAULTS.personas, ...(isObject(user.personas) ? user.personas : {}) };
  return cfg;
}

/** Returns a list of problems (empty when the config is valid). */
function validateConfig(cfg) {
  const problems = [];
  const intOk = (v, min) => Number.isInteger(v) && v >= min;
  for (const [name, p] of Object.entries(cfg.personas)) {
    if (!isObject(p) || typeof p.prompt !== 'string' || !p.prompt.trim()) problems.push(`personas.${name}.prompt must be a non-empty string`);
    if (!/^[a-z0-9_-]{1,32}$/.test(name)) problems.push(`persona name "${name}" must be 1-32 chars: a-z, 0-9, _ or -`);
  }
  if (!cfg.personas[cfg.defaultPersona]) problems.push(`defaultPersona "${cfg.defaultPersona}" is not in personas`);
  if (!isObject(cfg.channels)) problems.push('channels must be an object { "<channel id>": { ... } }');
  else {
    for (const [id, ch] of Object.entries(cfg.channels)) {
      if (!isObject(ch)) problems.push(`channels.${id} must be an object`);
      else if (ch.persona && !cfg.personas[ch.persona]) problems.push(`channels.${id}.persona "${ch.persona}" is not in personas`);
    }
  }
  for (const key of ['allowedChannels', 'ignoredChannels']) {
    if (!Array.isArray(cfg[key])) problems.push(`${key} must be an array of channel ids`);
  }
  if (!intOk(cfg.memory.maxMessages, 0)) problems.push('memory.maxMessages must be an integer >= 0');
  if (!intOk(cfg.memory.maxTokens, 100)) problems.push('memory.maxTokens must be an integer >= 100');
  if (!intOk(cfg.quotas.messagesPerDay, 0)) problems.push('quotas.messagesPerDay must be an integer >= 0 (0 = unlimited)');
  if (!isObject(cfg.quotas.roles)) problems.push('quotas.roles must be an object { "<role id>": <messages per day> }');
  else {
    for (const [id, v] of Object.entries(cfg.quotas.roles)) if (!intOk(v, 0)) problems.push(`quotas.roles.${id} must be an integer >= 0`);
  }
  if (!Array.isArray(cfg.quotas.unlimitedRoles)) problems.push('quotas.unlimitedRoles must be an array of role ids');
  if (!(typeof cfg.cooldownSeconds === 'number' && cfg.cooldownSeconds >= 0)) problems.push('cooldownSeconds must be a number >= 0');
  if (!intOk(cfg.maxOutputTokens, 16)) problems.push('maxOutputTokens must be an integer >= 16');
  if (!intOk(cfg.maxReplyChars, 100)) problems.push('maxReplyChars must be an integer >= 100');
  if (!intOk(cfg.maxInputChars, 50)) problems.push('maxInputChars must be an integer >= 50');
  return problems;
}

function loadConfigFile(file) {
  // A missing file (or a directory created by a Docker bind mount) means: use the defaults.
  if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) return { config: mergeConfig({}), source: 'defaults' };
  let user;
  try {
    user = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    throw new Error(`${file}: invalid JSON (${err.message})`);
  }
  if (!isObject(user)) throw new Error(`${file}: the top level must be an object`);
  return { config: mergeConfig(user), source: file };
}

function parseBool(v) {
  if (v === undefined || v === '') return undefined;
  return /^(1|true|yes|on)$/i.test(String(v));
}

/** Read the environment (after .env is loaded) into a plain object. */
function loadEnv(env = process.env) {
  const provider = String(env.AI_PROVIDER || 'openai').trim().toLowerCase();
  const timeout = Number(env.AI_TIMEOUT_SECONDS || 60);
  let think;
  if (env.OLLAMA_THINK !== undefined && env.OLLAMA_THINK !== '') {
    think = /^(true|false)$/i.test(env.OLLAMA_THINK) ? /^true$/i.test(env.OLLAMA_THINK) : env.OLLAMA_THINK;
  }
  return {
    token: env.DISCORD_TOKEN || '',
    guildId: env.GUILD_ID || '',
    registerCommands: parseBool(env.REGISTER_COMMANDS) !== false,
    configPath: env.CONFIG_PATH || path.join(process.cwd(), 'config.json'),
    dataDir: env.DATA_DIR || path.join(process.cwd(), 'data'),
    ai: {
      provider,
      model: env.AI_MODEL || '',
      apiKey: env[PROVIDER_KEYS[provider]] || '',
      baseUrl: env[PROVIDER_URLS[provider]] || '',
      timeoutMs: Number.isFinite(timeout) && timeout > 0 ? timeout * 1000 : 60000,
      reasoningEffort: env.OPENAI_REASONING_EFFORT || '',
      think,
      keepAlive: env.OLLAMA_KEEP_ALIVE || '',
    },
  };
}

/** Tiny .env loader (Node 22 has process.loadEnvFile; existing variables win). */
function loadDotEnv(file = path.join(process.cwd(), '.env')) {
  if (!fs.existsSync(file)) return false;
  process.loadEnvFile(file);
  return true;
}

module.exports = { DEFAULTS, DEFAULT_MESSAGES, PROVIDER_KEYS, mergeConfig, validateConfig, loadConfigFile, loadEnv, loadDotEnv };
