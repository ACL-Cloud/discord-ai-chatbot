#!/usr/bin/env node
'use strict';

const path = require('node:path');
const { loadDotEnv, loadEnv, loadConfigFile, validateConfig } = require('./src/config');
const { createLogger } = require('./src/log');
const { JsonStore } = require('./src/store');
const { createProvider } = require('./src/providers');
const { ChatBot } = require('./src/chat');
const { aboutText, VERSION } = require('./src/about');

const HELP = `Usage: node index.js [option]

  (no option)        start the bot (needs DISCORD_TOKEN)
  --check            check .env and config.json, then exit (no network)
  --ask "<text>"     ask the AI from the terminal through the full pipeline
                     (persona, memory, quotas, splitting); repeat --ask to test memory
  --about            version, source and hosting links
  --version          print the version
  --help             this help
`;

async function main(argv) {
  if (argv.includes('--help') || argv.includes('-h')) return void process.stdout.write(HELP);
  if (argv.includes('--version')) return void process.stdout.write(`${VERSION}\n`);
  if (argv.includes('--about')) return void process.stdout.write(`${aboutText()}\n`);

  loadDotEnv();
  const env = loadEnv();
  const logger = createLogger();
  const { config, source } = loadConfigFile(env.configPath);
  const problems = validateConfig(config);
  if (problems.length) {
    for (const p of problems) logger.error(`config: ${p}`);
    process.exitCode = 1;
    return;
  }
  const provider = createProvider(env.ai);

  if (argv.includes('--check')) {
    const out = [
      `config: ${source === 'defaults' ? 'no config.json, using defaults' : source} (ok)`,
      `provider: ${provider.name}, model: ${provider.model}`,
      `api key: ${env.ai.provider === 'ollama' ? 'not needed' : env.ai.apiKey ? 'set' : 'MISSING'}`,
      `discord token: ${env.token ? 'set' : 'MISSING'}`,
      `personas: ${Object.keys(config.personas).join(', ')} (default: ${config.defaultPersona})`,
      `channels configured: ${Object.keys(config.channels).length}, allowlist: ${config.allowedChannels.length || 'all channels'}`,
    ];
    process.stdout.write(`${out.join('\n')}\n`);
    if ((env.ai.provider !== 'ollama' && !env.ai.apiKey && !env.ai.baseUrl) || !env.token) process.exitCode = 1;
    return;
  }

  const asks = [];
  argv.forEach((a, i) => {
    if (a === '--ask' && argv[i + 1]) asks.push(argv[i + 1]);
  });
  if (asks.length) {
    const { fakeMessage } = require('./src/cli');
    const store = new JsonStore(null);
    const bot = new ChatBot({ config: { ...config, cooldownSeconds: 0 }, store, provider, logger });
    for (const q of asks) {
      const out = [];
      process.stdout.write(`\n> ${q}\n`);
      const res = await bot.handleMessage(fakeMessage({ content: q, out }), '100');
      for (const o of out) if (o.content) process.stdout.write(`${o.content}\n${o.type === 'reply' || o.type === 'send' ? '---\n' : ''}`);
      if (res.result && !res.result.ok) process.exitCode = 1;
    }
    return;
  }

  if (!env.token) {
    logger.error('DISCORD_TOKEN is missing: copy .env.example to .env and fill it (see README).');
    process.exitCode = 1;
    return;
  }
  const store = new JsonStore(path.join(env.dataDir, 'state.json'));
  if (store.loadError) logger.warn(store.loadError);
  const bot = new ChatBot({ config, store, provider, logger });
  const { startDiscord } = require('./src/bot');
  const client = await startDiscord({ env, config, store, bot, logger });

  const stop = (signal) => {
    logger.info(`${signal}: saving state and disconnecting`);
    try {
      store.flush();
    } catch (err) {
      logger.error(`could not save state: ${err.message}`);
    }
    client.destroy().finally(() => process.exit(0));
  };
  process.once('SIGINT', () => stop('SIGINT'));
  process.once('SIGTERM', () => stop('SIGTERM'));
}

main(process.argv.slice(2)).catch((err) => {
  process.stderr.write(`${err.message}\n`);
  process.exit(1);
});
