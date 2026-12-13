'use strict';

const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags } = require('discord.js');
const { memberInfo, NO_PINGS } = require('./chat');
const { resolvePersona, setChannelPersona } = require('./persona');

const CUSTOM_PROMPT_MAX = 1500;

/** Slash command definitions (JSON, ready for Discord). */
function buildCommands(config) {
  const personaChoices = Object.entries(config.personas)
    .slice(0, 25)
    .map(([name, p]) => ({ name: (p.description ? `${name}: ${p.description}` : name).slice(0, 100), value: name }));

  const ask = new SlashCommandBuilder()
    .setName('ask')
    .setDescription('Ask the AI a question')
    .setDMPermission(false)
    .addStringOption((o) => o.setName('question').setDescription('Your question').setRequired(true).setMaxLength(config.maxInputChars > 6000 ? 6000 : config.maxInputChars))
    .addBooleanOption((o) => o.setName('private').setDescription('Only you see the answer'));

  const persona = new SlashCommandBuilder()
    .setName('persona')
    .setDescription('Choose how the AI behaves in this channel (admins)')
    .setDMPermission(false)
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((s) =>
      s
        .setName('set')
        .setDescription('Use a persona from config.json in this channel')
        .addStringOption((o) => o.setName('name').setDescription('Persona').setRequired(true).addChoices(...personaChoices)),
    )
    .addSubcommand((s) =>
      s
        .setName('custom')
        .setDescription('Write a custom system prompt for this channel')
        .addStringOption((o) => o.setName('prompt').setDescription('System prompt').setRequired(true).setMaxLength(CUSTOM_PROMPT_MAX)),
    )
    .addSubcommand((s) => s.setName('show').setDescription('Show the persona used in this channel'))
    .addSubcommand((s) => s.setName('clear').setDescription('Go back to the persona from config.json'));

  const reset = new SlashCommandBuilder()
    .setName('reset')
    .setDescription('Clear the AI memory of this channel')
    .setDMPermission(false)
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages);

  const usage = new SlashCommandBuilder().setName('usage').setDescription('Your AI messages today and your daily limit').setDMPermission(false);

  return [ask, persona, reset, usage].map((c) => c.toJSON());
}

function hasPerm(interaction, flag) {
  const p = interaction.memberPermissions;
  return Boolean(p && (p.has(PermissionFlagsBits.Administrator) || p.has(flag)));
}

function parentOf(interaction) {
  const ch = interaction.channel;
  return ch && typeof ch.isThread === 'function' && ch.isThread() ? ch.parentId : null;
}

async function sendChunks(interaction, chunks, ephemeral) {
  const flags = ephemeral ? MessageFlags.Ephemeral : undefined;
  await interaction.editReply({ content: chunks[0], allowedMentions: NO_PINGS });
  for (const chunk of chunks.slice(1)) {
    await interaction.followUp({ content: chunk, allowedMentions: NO_PINGS, ...(flags ? { flags } : {}) });
  }
}

/**
 * Handle one chat input interaction. deps: { bot (ChatBot), config, store, logger }.
 * Returns the name of the handled command, or null.
 */
async function handleInteraction(interaction, { bot, config, store, logger }) {
  if (!interaction.isChatInputCommand || !interaction.isChatInputCommand()) return null;
  const name = interaction.commandName;
  const eph = { flags: MessageFlags.Ephemeral };
  if (!interaction.guildId) {
    await interaction.reply({ content: 'Use this command in a server.', ...eph });
    return name;
  }
  const channelId = interaction.channelId;
  const parentId = parentOf(interaction);

  if (name === 'ask') {
    if (!bot.channelAllowed(channelId, parentId)) {
      await interaction.reply({ content: config.messages.notAllowed, ...eph });
      return name;
    }
    const question = interaction.options.getString('question', true);
    const isPrivate = Boolean(interaction.options.getBoolean('private'));
    const member = memberInfo(interaction.member, interaction.memberPermissions);
    const gate = bot.quotas.check(interaction.user.id, member);
    if (!gate.ok) {
      await interaction.reply({ content: bot.limitMessage(gate), ...eph });
      return name;
    }
    await interaction.deferReply(isPrivate ? eph : {});
    const userName = (interaction.member && (interaction.member.displayName || interaction.member.nick)) || interaction.user.globalName || interaction.user.username;
    const res = await bot.answer({ guildId: interaction.guildId, channelId, parentId, userId: interaction.user.id, userName, member, text: question });
    const chunks = res.ok ? res.chunks : [res.message];
    if (res.ok && !isPrivate) {
      // Show the question above the answer, so the channel can follow.
      const quote = `> ${question.replace(/\s+/g, ' ').slice(0, 300)}\n`;
      if (quote.length + chunks[0].length <= 2000) chunks[0] = quote + chunks[0];
      else chunks.unshift(quote.trim());
    }
    await sendChunks(interaction, chunks, isPrivate);
    return name;
  }

  if (name === 'persona') {
    if (!hasPerm(interaction, PermissionFlagsBits.ManageGuild)) {
      await interaction.reply({ content: 'You need the Manage Server permission.', ...eph });
      return name;
    }
    const sub = interaction.options.getSubcommand();
    if (sub === 'set') {
      const persona = interaction.options.getString('name', true);
      if (!config.personas[persona]) {
        await interaction.reply({ content: `Unknown persona "${persona}".`, ...eph });
        return name;
      }
      setChannelPersona(store, channelId, { persona });
      bot.memory.clear(channelId);
      logger.info(`persona channel=${channelId} set=${persona} by=${interaction.user.id}`);
      await interaction.reply({ content: `Persona for this channel: **${persona}**. Memory cleared.`, ...eph });
    } else if (sub === 'custom') {
      const prompt = interaction.options.getString('prompt', true).trim().slice(0, CUSTOM_PROMPT_MAX);
      setChannelPersona(store, channelId, { customPrompt: prompt });
      bot.memory.clear(channelId);
      logger.info(`persona channel=${channelId} set=custom by=${interaction.user.id}`);
      await interaction.reply({ content: 'Custom persona saved for this channel. Memory cleared.', ...eph });
    } else if (sub === 'clear') {
      setChannelPersona(store, channelId, {});
      bot.memory.clear(channelId);
      const p = resolvePersona(config, store, channelId, parentId);
      await interaction.reply({ content: `Back to **${p.name}** (${p.source}). Memory cleared.`, ...eph });
    } else {
      const p = resolvePersona(config, store, channelId, parentId);
      const preview = p.prompt.length > 1500 ? `${p.prompt.slice(0, 1500)}…` : p.prompt;
      await interaction.reply({ content: `Persona: **${p.name}** (from ${p.source})\n\`\`\`\n${preview.replace(/```/g, "'''")}\n\`\`\``, ...eph });
    }
    return name;
  }

  if (name === 'reset') {
    if (!hasPerm(interaction, PermissionFlagsBits.ManageMessages)) {
      await interaction.reply({ content: 'You need the Manage Messages permission.', ...eph });
      return name;
    }
    const count = bot.memory.clear(channelId);
    logger.info(`reset channel=${channelId} by=${interaction.user.id} entries=${count}`);
    await interaction.reply({ content: count ? `Memory cleared (${count} messages forgotten).` : 'Memory was already empty.' });
    return name;
  }

  if (name === 'usage') {
    const member = memberInfo(interaction.member, interaction.memberPermissions);
    const limit = bot.quotas.limitFor(member);
    const used = bot.quotas.used(interaction.user.id);
    const lines = [`Today: **${used}** message${used === 1 ? '' : 's'}, limit: **${limit === 0 ? 'unlimited' : limit}** (resets at 00:00 UTC).`];
    if (config.cooldownSeconds > 0 && !(config.quotas.adminsUnlimited && member.isAdmin)) lines.push(`Cooldown: ${config.cooldownSeconds} s between questions.`);
    if (member.isAdmin) {
      const g = bot.quotas.guildToday(interaction.guildId);
      lines.push(`Server today: ${g.messages} answers, ${g.input} input + ${g.output} output tokens. Model: \`${bot.provider.name}/${bot.provider.model}\`.`);
    }
    await interaction.reply({ content: lines.join('\n'), ...eph });
    return name;
  }
  return null;
}

module.exports = { buildCommands, handleInteraction, CUSTOM_PROMPT_MAX };
