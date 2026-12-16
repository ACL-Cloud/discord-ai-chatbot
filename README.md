# discord-ai-chatbot

A self-hosted AI chatbot for Discord. Pick the model behind it: **OpenAI**, **Anthropic**, **Google Gemini** or a local **Ollama** model. Give each channel its own persona, keep a short memory per channel, and limit how many messages each member or role can send per day.

Node.js 22 and discord.js 14, one dependency, no database server: state lives in one JSON file.

[English](README.md) · [Français](README.fr.md)

## Features

| | |
| --- | --- |
| 4 providers | OpenAI (Responses API), Anthropic (Messages API), Google Gemini (generateContent), Ollama (local `/api/chat`). Plain HTTP calls with `fetch`, no SDK. Switch with one line in `.env`. |
| Triggers | Mention the bot (or its role), reply to one of its messages, or set channels where it answers every message. |
| Slash commands | `/ask`, `/persona` (admins), `/reset`, `/usage`. |
| Personas | One system prompt per channel, from `config.json` or set live with `/persona`. Threads follow their parent channel. |
| Short memory | The last N messages of each channel, capped in tokens, kept across restarts. `/reset` clears it. |
| Limits | Daily messages per member, higher limits per role, unlimited roles, a cooldown between questions, max question and answer length. |
| Discord-friendly | Typing indicator, answers split under the 2000-character limit (code blocks stay valid), never pings anyone. |
| Safe defaults | Ignores bots, webhooks, DMs and messages that ping `@everyone`/`@here`. Optional channel allowlist and ignore list. |
| Clear errors | Provider down, rate limit, bad key, unknown model: a short message in Discord, the details in the log. |

## Quick start

### 1. Create the Discord bot

1. Open the [Discord developer portal](https://discord.com/developers/applications) and click **New Application**.
2. In **Bot**, click **Reset Token** and copy the token (you put it in `.env` below).
3. Still in **Bot**, under **Privileged Gateway Intents**, turn on **Message Content Intent**. Without it the bot cannot read what people write to it (slash commands still work).
4. In **OAuth2 > URL Generator**, tick the scopes `bot` and `applications.commands`, then the permissions **View Channels**, **Send Messages**, **Send Messages in Threads**, **Read Message History** and **Add Reactions**. Open the generated URL and add the bot to your server.

Or use this URL with your application id: `https://discord.com/oauth2/authorize?client_id=YOUR_APP_ID&scope=bot+applications.commands&permissions=274877975616`

### 2. Get an AI key (or run Ollama)

| Provider | `AI_PROVIDER` | Key variable | Default model | Where |
| --- | --- | --- | --- | --- |
| OpenAI | `openai` | `OPENAI_API_KEY` | `gpt-6-luna` | [platform.openai.com/api-keys](https://platform.openai.com/api-keys) |
| Anthropic | `anthropic` | `ANTHROPIC_API_KEY` | `claude-haiku-5-5` | [platform.claude.com](https://platform.claude.com/) |
| Google Gemini | `gemini` | `GEMINI_API_KEY` | `gemini-3.5-flash-lite` | [aistudio.google.com/apikey](https://aistudio.google.com/apikey) |
| Ollama (local) | `ollama` | none | `llama3.2` | [ollama.com/download](https://ollama.com/download) |

The defaults are the small, cheap models of each provider, which are enough for chat. Set `AI_MODEL` to use another one, for example `gpt-6.3-astra`, `claude-sonnet-5-5`, `gemini-3.8-flash` or `qwen3:1.7b`. Check the provider's model list for the current names.

### 3. Run it

With Node.js 22 or newer:

```bash
git clone https://github.com/ACL-Cloud/discord-ai-chatbot.git
cd discord-ai-chatbot
npm ci --omit=dev
cp .env.example .env              # fill DISCORD_TOKEN, AI_PROVIDER and the key
cp config.example.json config.json   # optional: personas, channels, quotas
npm run check                     # checks .env and config.json, no network
node index.js --ask "Say hello in one sentence"   # tests the AI without Discord
npm start
```

With Docker:

```bash
cp .env.example .env && cp config.example.json config.json
docker compose up -d --build
docker compose logs -f
```

The state is kept in the `ai-chatbot-data` Docker volume. To back it up: `docker compose cp discord-ai-chatbot:/app/data/state.json ./state.json`.

The log shows `ready as YourBot#1234 in N server(s)` when it is connected. Slash commands are registered at startup: globally by default (Discord can take a while to show them the first time), or instantly in one server if you set `GUILD_ID`.

## Using it

- `@YourBot what is a reverse proxy?` answers in the channel.
- Reply to one of its answers to continue the conversation, no mention needed.
- In a channel with `"alwaysAnswer": true`, it answers every message.
- `/ask question:<text>` answers with the question quoted. Add `private:true` to get an answer only you can see.
- `/persona set`, `/persona custom`, `/persona show`, `/persona clear` choose the system prompt of the channel. Needs **Manage Server**. Changing the persona clears the channel memory.
- `/reset` clears the memory of the channel. Needs **Manage Messages**.
- `/usage` shows your messages today and your limit. Admins also see the server total and tokens used today.

Server admins can change who sees each command in **Server Settings > Integrations > your bot**.

## Configuration

### `.env`

| Variable | Default | |
| --- | --- | --- |
| `DISCORD_TOKEN` | | Bot token. Required. |
| `GUILD_ID` | | Register slash commands in this server only (instant). Empty = global. |
| `REGISTER_COMMANDS` | `true` | `false` to skip registration at startup. |
| `AI_PROVIDER` | `openai` | `openai`, `anthropic`, `gemini` or `ollama`. |
| `AI_MODEL` | provider default | Model name. |
| `AI_TIMEOUT_SECONDS` | `60` | Give up after this many seconds. |
| `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY` | | Key of the provider in use. |
| `OLLAMA_URL` | `http://localhost:11434` | Ollama server. |
| `OLLAMA_THINK` | model default | `false` (as in `.env.example`) makes thinking models such as qwen3 answer much faster: on a CPU, a thinking model can spend the whole token budget thinking. |
| `OLLAMA_KEEP_ALIVE` | Ollama default | How long the model stays loaded, e.g. `30m`. |
| `OPENAI_REASONING_EFFORT` | | e.g. `low` for reasoning models. |
| `OPENAI_BASE_URL`, `ANTHROPIC_BASE_URL`, `GEMINI_BASE_URL` | official API | For a proxy or gateway that speaks the same API. |
| `CONFIG_PATH` | `./config.json` | |
| `DATA_DIR` | `./data` | Where `state.json` is written. |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error`. |

### `config.json`

Everything is optional; start from [`config.example.json`](config.example.json). Channel and role ids: enable **Developer Mode** in Discord (Settings > Advanced), then right-click > Copy ID.

| Key | Default | |
| --- | --- | --- |
| `defaultPersona` | `assistant` | Persona used where nothing else is set. |
| `personas` | `assistant` | `{ "name": { "description": "...", "prompt": "..." } }`. Names: `a-z 0-9 _ -`. The first 25 appear in `/persona set`. |
| `channels` | `{}` | `{ "<channel id>": { "persona": "support", "alwaysAnswer": true } }`. Threads use their parent's settings. |
| `allowedChannels` | `[]` | If not empty, the bot only answers in these channels (and their threads). |
| `ignoredChannels` | `[]` | Never answer here. |
| `memory.maxMessages` | `12` | Messages remembered per channel (questions and answers). `0` turns memory off. |
| `memory.maxTokens` | `2000` | Token cap for that memory (estimated at 4 characters per token). The oldest messages go first. |
| `quotas.messagesPerDay` | `30` | Answers per member per day (UTC). `0` = unlimited. |
| `quotas.roles` | `{}` | `{ "<role id>": 100 }`. The highest limit among a member's roles wins; `0` = unlimited. |
| `quotas.unlimitedRoles` | `[]` | Role ids with no limit. |
| `quotas.adminsUnlimited` | `true` | Members with Manage Server have no limit and no cooldown. |
| `cooldownSeconds` | `5` | Wait between two questions of the same member. In always-answer channels the bot reacts with ⏳ instead of replying. |
| `maxOutputTokens` | `800` | Token budget for each answer (sent to the provider). |
| `maxReplyChars` | `3800` | Longer answers are cut. Answers over 2000 characters are sent as several messages. |
| `maxInputChars` | `2000` | Longer questions are cut. |
| `discordHints` | `true` | Adds a short note to the system prompt: Discord markdown, several speakers, length limit, no mass pings. |
| `messages` | English | Texts shown to users: `quota`, `cooldown`, `rateLimited`, `unavailable`, `timeout`, `auth`, `notFound`, `blocked`, `error`, `notAllowed`, `empty`. Translate them here. |

Only answered messages count toward the quota. Failed requests do not.

### What is stored

`data/state.json` holds the persona set with `/persona` in each channel, the short memory of each channel, and today's counters (messages and tokens per member and per server, reset at 00:00 UTC). Nothing else: no message logs. Delete the file to start fresh.

## Running Ollama

```bash
curl -fsSL https://ollama.com/install.sh | sh
ollama pull llama3.2
```

Then in `.env`: `AI_PROVIDER=ollama`, and `AI_MODEL=llama3.2` (or any model you pulled). A model of 1 to 3B parameters runs on a CPU with 4 to 8 GB of RAM; answers take a few seconds. Bigger models want a GPU. If Ollama runs on another machine, set `OLLAMA_URL` and do not expose port 11434 to the internet without a proxy and authentication.

With Docker Compose, uncomment the `ollama` service in `docker-compose.yml` and set `OLLAMA_URL=http://ollama:11434`.

## FAQ

**The bot is online but does not answer mentions.** Message Content Intent is off (developer portal > Bot), or the bot cannot see the channel or send messages there. `/ask` works without the intent, which helps to tell the two apart.

**Slash commands do not show up.** Global commands can take a while the first time. Set `GUILD_ID` to your server id for instant registration while testing, and check that the bot was invited with the `applications.commands` scope.

**How much does it cost?** The bot is free. The provider bills tokens: `/usage` shows the tokens used today for the server, and the daily quota caps the spend. Ollama costs nothing but the machine.

**Can it see images or search the web?** Not yet: text only. Contributions are welcome.

**Does it remember people across channels?** No. Memory is per channel and short on purpose, so a conversation in one channel never leaks into another.

**Can I use an OpenAI-compatible server?** `OPENAI_BASE_URL` works with gateways that implement the OpenAI Responses API. For local models, use the `ollama` provider.

**It answered "The AI provider is busy right now".** The provider returned HTTP 429 (rate limit or quota on your API account). The log line has the provider's own message.

**Can it run several bots or several providers at once?** Run one copy per bot, each with its own `.env` and `DATA_DIR`.

## Development

```bash
npm ci
npm run lint
npm test
```

The tests mock `fetch` for each provider and use fake Discord messages and interactions, so they need no token and no network. `node index.js --ask "..."` runs the full pipeline (persona, memory, quotas, splitting) against the real provider without Discord; repeat `--ask` to see the memory at work.

```
index.js            entry point and CLI (--check, --ask, --about)
src/providers/      openai, anthropic, gemini, ollama + shared errors
src/chat.js         triggers, pipeline, replies
src/commands.js     slash commands
src/persona.js      persona resolution and system prompt
src/memory.js       per-channel memory and trimming
src/quota.js        daily quotas and cooldown
src/split.js        2000-character splitting
src/store.js        data/state.json
```

## Contributing

Issues and pull requests are welcome: keep the single dependency, add a test with each change. Ideas are discussed in [Discussions](https://github.com/ACL-Cloud/discord-ai-chatbot/discussions).

## Related

- [minecraft-discord-bot](https://github.com/ACL-Cloud/minecraft-discord-bot): Minecraft server status, whitelist and RCON from Discord
- [discord-ticket-bot](https://github.com/ACL-Cloud/discord-ticket-bot): support tickets with buttons, forms and transcripts
- [discord-giveaway-bot](https://github.com/ACL-Cloud/discord-giveaway-bot): giveaways with button entries, role and account-age requirements, bonus entries and fair draws
- [discord-verification-bot](https://github.com/ACL-Cloud/discord-verification-bot): image captcha verification, welcome messages, kick of unverified members and raid mode on join floods

## Hosting

The bot needs a machine that stays on. With a hosted provider it is light (one dependency, small caches), so it fits on the [Discord bot hosting of ACLClouds](https://aclclouds.com/en/bots?utm_source=github&utm_campaign=discord-ai-chatbot).

## License

MIT, (c) ACLClouds. Not affiliated with Discord, OpenAI, Anthropic, Google or Ollama. Using a provider means accepting its terms of use and usage policies.
