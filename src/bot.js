'use strict';

const { Client, GatewayIntentBits, Events, REST, Routes, Options, ActivityType, MessageFlags } = require('discord.js');
const { handleInteraction, buildCommands } = require('./commands');
const { HOSTING_URL, VERSION } = require('./about');

/**
 * Connect to Discord and wire the events. Returns the discord.js client.
 * deps: { env, config, store, bot (ChatBot), logger }
 */
async function startDiscord({ env, config, store, bot, logger }) {
  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent, // privileged: enable it in the developer portal
    ],
    // The bot does not need big caches: keep memory low.
    makeCache: Options.cacheWithLimits({
      ...Options.DefaultMakeCacheSettings,
      MessageManager: 50,
      GuildMemberManager: { maxSize: 200, keepOverLimit: (m) => m.id === m.client.user.id },
      PresenceManager: 0,
      ReactionManager: 0,
    }),
  });

  client.once(Events.ClientReady, async (c) => {
    logger.info(
      `discord-ai-chatbot ${VERSION} ready as ${c.user.tag} in ${c.guilds.cache.size} server(s)`,
      `· provider ${bot.provider.name}/${bot.provider.model} · hosting: ${HOSTING_URL}`,
    );
    c.user.setActivity({ name: 'Mention me to chat', type: ActivityType.Custom });
    if (env.registerCommands) {
      try {
        const rest = new REST({ version: '10' }).setToken(env.token);
        const body = buildCommands(config);
        if (env.guildId) {
          await rest.put(Routes.applicationGuildCommands(c.application.id, env.guildId), { body });
          logger.info(`slash commands registered in server ${env.guildId}`);
        } else {
          await rest.put(Routes.applicationCommands(c.application.id), { body });
          logger.info('slash commands registered globally');
        }
      } catch (err) {
        logger.error(`could not register slash commands: ${err.message}`);
      }
    }
  });

  client.on(Events.MessageCreate, async (message) => {
    try {
      const botRole = message.guild && message.guild.members.me ? message.guild.members.me.roles.botRole : null;
      await bot.handleMessage(message, client.user.id, botRole ? botRole.id : null);
    } catch (err) {
      logger.error(`message handler: ${err.stack || err.message}`);
    }
  });

  client.on(Events.InteractionCreate, async (interaction) => {
    try {
      await handleInteraction(interaction, { bot, config, store, logger });
    } catch (err) {
      logger.error(`/${interaction.commandName || '?'}: ${err.stack || err.message}`);
      const payload = { content: config.messages.error, flags: MessageFlags.Ephemeral };
      if (interaction.deferred || interaction.replied) await interaction.editReply({ content: config.messages.error }).catch(() => {});
      else if (typeof interaction.reply === 'function') await interaction.reply(payload).catch(() => {});
    }
  });

  client.on(Events.Error, (err) => logger.error(`discord: ${err.message}`));
  client.on(Events.Warn, (msg) => logger.warn(`discord: ${msg}`));

  try {
    await client.login(env.token);
  } catch (err) {
    if (/disallowed intents/i.test(err.message)) {
      throw new Error('Discord refused the Message Content intent: enable it in the developer portal (Bot > Privileged Gateway Intents).');
    }
    if (/invalid token|TokenInvalid/i.test(err.message) || err.code === 'TokenInvalid') {
      throw new Error('DISCORD_TOKEN is invalid: copy it again from the developer portal (Bot > Reset Token).');
    }
    throw err;
  }
  return client;
}

module.exports = { startDiscord };
