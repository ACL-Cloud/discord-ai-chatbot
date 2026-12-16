# discord-ai-chatbot

Un chatbot IA auto-hébergé pour Discord. Vous choisissez le modèle derrière : **OpenAI**, **Anthropic**, **Google Gemini** ou un modèle local avec **Ollama**. Chaque salon peut avoir sa propre personnalité, le bot garde une courte mémoire par salon, et vous limitez le nombre de messages par membre ou par rôle et par jour.

Node.js 22 et discord.js 14, une seule dépendance, pas de serveur de base de données : l'état tient dans un fichier JSON.

[English](README.md) · [Français](README.fr.md)

## Fonctions

| | |
| --- | --- |
| 4 fournisseurs | OpenAI (API Responses), Anthropic (API Messages), Google Gemini (generateContent), Ollama (`/api/chat` en local). Appels HTTP directs avec `fetch`, sans SDK. On change de fournisseur avec une ligne dans `.env`. |
| Déclencheurs | Mentionner le bot (ou son rôle), répondre à un de ses messages, ou définir des salons où il répond à tout. |
| Commandes slash | `/ask`, `/persona` (admins), `/reset`, `/usage`. |
| Personas | Un prompt système par salon, depuis `config.json` ou choisi en direct avec `/persona`. Les fils suivent leur salon parent. |
| Mémoire courte | Les N derniers messages de chaque salon, plafonnés en tokens, conservés après un redémarrage. `/reset` l'efface. |
| Limites | Messages par membre et par jour, limites plus hautes par rôle, rôles illimités, délai entre deux questions, longueur max des questions et des réponses. |
| Adapté à Discord | Indicateur « est en train d'écrire », réponses coupées sous la limite de 2000 caractères (les blocs de code restent valides), aucune mention envoyée. |
| Prudent par défaut | Ignore les bots, les webhooks, les MP et les messages qui mentionnent `@everyone`/`@here`. Liste de salons autorisés et liste de salons ignorés en option. |
| Erreurs claires | Fournisseur en panne, limite de débit, clé invalide, modèle inconnu : un message court dans Discord, le détail dans le journal. |

## Démarrage rapide

### 1. Créer le bot Discord

1. Ouvrez le [portail développeur Discord](https://discord.com/developers/applications) et cliquez sur **New Application**.
2. Dans **Bot**, cliquez sur **Reset Token** et copiez le token (il va dans `.env`).
3. Toujours dans **Bot**, sous **Privileged Gateway Intents**, activez **Message Content Intent**. Sans lui, le bot ne peut pas lire ce qu'on lui écrit (les commandes slash fonctionnent quand même).
4. Dans **OAuth2 > URL Generator**, cochez les scopes `bot` et `applications.commands`, puis les permissions **View Channels**, **Send Messages**, **Send Messages in Threads**, **Read Message History** et **Add Reactions**. Ouvrez l'URL générée et ajoutez le bot à votre serveur.

Ou utilisez cette URL avec l'id de votre application : `https://discord.com/oauth2/authorize?client_id=VOTRE_APP_ID&scope=bot+applications.commands&permissions=274877975616`

### 2. Obtenir une clé IA (ou lancer Ollama)

| Fournisseur | `AI_PROVIDER` | Variable de clé | Modèle par défaut | Où |
| --- | --- | --- | --- | --- |
| OpenAI | `openai` | `OPENAI_API_KEY` | `gpt-6-luna` | [platform.openai.com/api-keys](https://platform.openai.com/api-keys) |
| Anthropic | `anthropic` | `ANTHROPIC_API_KEY` | `claude-haiku-5-5` | [platform.claude.com](https://platform.claude.com/) |
| Google Gemini | `gemini` | `GEMINI_API_KEY` | `gemini-3.5-flash-lite` | [aistudio.google.com/apikey](https://aistudio.google.com/apikey) |
| Ollama (local) | `ollama` | aucune | `llama3.2` | [ollama.com/download](https://ollama.com/download) |

Par défaut, le bot prend le petit modèle économique de chaque fournisseur, suffisant pour discuter. Mettez `AI_MODEL` pour en choisir un autre, par exemple `gpt-6.3-astra`, `claude-sonnet-5-5`, `gemini-3.8-flash` ou `qwen3:1.7b`. Vérifiez les noms actuels dans la liste des modèles du fournisseur.

### 3. Lancer le bot

Avec Node.js 22 ou plus récent :

```bash
git clone https://github.com/ACL-Cloud/discord-ai-chatbot.git
cd discord-ai-chatbot
npm ci --omit=dev
cp .env.example .env              # remplir DISCORD_TOKEN, AI_PROVIDER et la clé
cp config.example.json config.json   # optionnel : personas, salons, quotas
npm run check                     # vérifie .env et config.json, sans réseau
node index.js --ask "Dis bonjour en une phrase"   # teste l'IA sans Discord
npm start
```

Avec Docker :

```bash
cp .env.example .env && cp config.example.json config.json
docker compose up -d --build
docker compose logs -f
```

L'état est gardé dans le volume Docker `ai-chatbot-data`. Pour le sauvegarder : `docker compose cp discord-ai-chatbot:/app/data/state.json ./state.json`.

Le journal affiche `ready as VotreBot#1234 in N server(s)` une fois connecté. Les commandes slash sont enregistrées au démarrage : globalement par défaut (Discord peut mettre un moment à les afficher la première fois), ou tout de suite sur un serveur si vous renseignez `GUILD_ID`.

## Utilisation

- `@VotreBot c'est quoi un reverse proxy ?` répond dans le salon.
- Répondez à une de ses réponses pour continuer la conversation, sans mention.
- Dans un salon avec `"alwaysAnswer": true`, il répond à chaque message.
- `/ask question:<texte>` répond en citant la question. Ajoutez `private:true` pour une réponse visible par vous seul.
- `/persona set`, `/persona custom`, `/persona show`, `/persona clear` choisissent le prompt système du salon. Permission **Gérer le serveur** requise. Changer de persona efface la mémoire du salon.
- `/reset` efface la mémoire du salon. Permission **Gérer les messages** requise.
- `/usage` affiche vos messages du jour et votre limite. Les admins voient aussi le total du serveur et les tokens du jour.

Les admins peuvent choisir qui voit chaque commande dans **Paramètres du serveur > Intégrations > votre bot**.

## Configuration

### `.env`

| Variable | Par défaut | |
| --- | --- | --- |
| `DISCORD_TOKEN` | | Token du bot. Obligatoire. |
| `GUILD_ID` | | Enregistre les commandes slash sur ce serveur seulement (immédiat). Vide = global. |
| `REGISTER_COMMANDS` | `true` | `false` pour ne pas les enregistrer au démarrage. |
| `AI_PROVIDER` | `openai` | `openai`, `anthropic`, `gemini` ou `ollama`. |
| `AI_MODEL` | celui du fournisseur | Nom du modèle. |
| `AI_TIMEOUT_SECONDS` | `60` | Abandon après ce nombre de secondes. |
| `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY` | | Clé du fournisseur utilisé. |
| `OLLAMA_URL` | `http://localhost:11434` | Serveur Ollama. |
| `OLLAMA_THINK` | défaut du modèle | `false` (comme dans `.env.example`) rend les modèles qui « réfléchissent », comme qwen3, bien plus rapides : sur CPU, ils peuvent dépenser tout le budget de tokens à réfléchir. |
| `OLLAMA_KEEP_ALIVE` | défaut d'Ollama | Durée pendant laquelle le modèle reste chargé, par ex. `30m`. |
| `OPENAI_REASONING_EFFORT` | | Par ex. `low` pour les modèles de raisonnement. |
| `OPENAI_BASE_URL`, `ANTHROPIC_BASE_URL`, `GEMINI_BASE_URL` | API officielle | Pour un proxy ou une passerelle qui parle la même API. |
| `CONFIG_PATH` | `./config.json` | |
| `DATA_DIR` | `./data` | Dossier de `state.json`. |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error`. |

### `config.json`

Tout est optionnel ; partez de [`config.example.json`](config.example.json). Pour copier l'id d'un salon ou d'un rôle : activez le **Mode développeur** dans Discord (Paramètres > Avancés), puis clic droit > Copier l'identifiant.

| Clé | Par défaut | |
| --- | --- | --- |
| `defaultPersona` | `assistant` | Persona utilisée quand rien d'autre n'est défini. |
| `personas` | `assistant` | `{ "nom": { "description": "...", "prompt": "..." } }`. Noms : `a-z 0-9 _ -`. Les 25 premières apparaissent dans `/persona set`. |
| `channels` | `{}` | `{ "<id du salon>": { "persona": "support", "alwaysAnswer": true } }`. Les fils reprennent les réglages du parent. |
| `allowedChannels` | `[]` | Si la liste n'est pas vide, le bot ne répond que dans ces salons (et leurs fils). |
| `ignoredChannels` | `[]` | Jamais de réponse ici. |
| `memory.maxMessages` | `12` | Messages gardés par salon (questions et réponses). `0` désactive la mémoire. |
| `memory.maxTokens` | `2000` | Plafond en tokens de cette mémoire (estimé à 4 caractères par token). Les plus anciens partent d'abord. |
| `quotas.messagesPerDay` | `30` | Réponses par membre et par jour (UTC). `0` = illimité. |
| `quotas.roles` | `{}` | `{ "<id du rôle>": 100 }`. La limite la plus haute parmi les rôles du membre l'emporte ; `0` = illimité. |
| `quotas.unlimitedRoles` | `[]` | Rôles sans limite. |
| `quotas.adminsUnlimited` | `true` | Les membres avec « Gérer le serveur » n'ont ni limite ni délai. |
| `cooldownSeconds` | `5` | Délai entre deux questions d'un même membre. Dans les salons où le bot répond à tout, il réagit avec ⏳ au lieu de répondre. |
| `maxOutputTokens` | `800` | Budget de tokens par réponse (envoyé au fournisseur). |
| `maxReplyChars` | `3800` | Les réponses plus longues sont coupées. Au-delà de 2000 caractères, elles partent en plusieurs messages. |
| `maxInputChars` | `2000` | Les questions plus longues sont coupées. |
| `discordHints` | `true` | Ajoute une courte consigne au prompt système : markdown Discord, plusieurs interlocuteurs, longueur max, pas de mention de masse. |
| `messages` | anglais | Textes montrés aux membres : `quota`, `cooldown`, `rateLimited`, `unavailable`, `timeout`, `auth`, `notFound`, `blocked`, `error`, `notAllowed`, `empty`. Traduisez-les ici. |

Seules les réponses réussies comptent dans le quota, pas les échecs.

Exemple de textes en français :

```json
"messages": {
  "quota": "Vous avez atteint votre limite de {limit} messages pour aujourd'hui. Elle repart à 0 à minuit UTC.",
  "cooldown": "Doucement : attendez {seconds} s avant la prochaine question.",
  "rateLimited": "Le fournisseur d'IA est saturé. Réessayez dans une minute.",
  "unavailable": "Le fournisseur d'IA ne répond pas pour le moment. Réessayez plus tard.",
  "timeout": "L'IA a mis trop de temps à répondre. Essayez une question plus courte.",
  "error": "Un problème est survenu en interrogeant l'IA. Réessayez.",
  "empty": "Posez-moi une question après la mention."
}
```

### Ce qui est enregistré

`data/state.json` contient la persona choisie avec `/persona` dans chaque salon, la mémoire courte de chaque salon et les compteurs du jour (messages et tokens par membre et par serveur, remis à zéro à minuit UTC). Rien d'autre : pas d'historique des messages. Supprimez le fichier pour repartir de zéro.

## Utiliser Ollama

```bash
curl -fsSL https://ollama.com/install.sh | sh
ollama pull llama3.2
```

Puis dans `.env` : `AI_PROVIDER=ollama` et `AI_MODEL=llama3.2` (ou tout modèle téléchargé). Un modèle de 1 à 3 milliards de paramètres tourne sur un CPU avec 4 à 8 Go de RAM ; la réponse prend quelques secondes. Les gros modèles demandent un GPU. Si Ollama tourne sur une autre machine, renseignez `OLLAMA_URL` et n'exposez pas le port 11434 sur internet sans proxy ni authentification.

Avec Docker Compose, décommentez le service `ollama` dans `docker-compose.yml` et mettez `OLLAMA_URL=http://ollama:11434`.

## FAQ

**Le bot est en ligne mais ne répond pas aux mentions.** Le Message Content Intent est désactivé (portail développeur > Bot), ou le bot ne voit pas le salon ou ne peut pas y écrire. `/ask` fonctionne sans l'intent, ce qui permet de faire la différence.

**Les commandes slash n'apparaissent pas.** Les commandes globales peuvent mettre un moment la première fois. Renseignez `GUILD_ID` avec l'id de votre serveur pour un enregistrement immédiat pendant les tests, et vérifiez que le bot a été invité avec le scope `applications.commands`.

**Combien ça coûte ?** Le bot est gratuit. Le fournisseur facture les tokens : `/usage` affiche les tokens du jour pour le serveur et le quota quotidien plafonne la dépense. Avec Ollama, seule la machine compte.

**Peut-il voir les images ou chercher sur le web ?** Pas encore : texte uniquement. Les contributions sont bienvenues.

**Se souvient-il des gens d'un salon à l'autre ?** Non. La mémoire est par salon et courte exprès : une conversation dans un salon ne fuit jamais dans un autre.

**Puis-je utiliser un serveur compatible OpenAI ?** `OPENAI_BASE_URL` fonctionne avec les passerelles qui implémentent l'API Responses d'OpenAI. Pour des modèles locaux, utilisez le fournisseur `ollama`.

**Il a répondu « The AI provider is busy right now ».** Le fournisseur a renvoyé HTTP 429 (limite de débit ou quota de votre compte API). La ligne de journal contient le message exact du fournisseur.

**Plusieurs bots ou plusieurs fournisseurs à la fois ?** Lancez une copie par bot, chacune avec son `.env` et son `DATA_DIR`.

## Développement

```bash
npm ci
npm run lint
npm test
```

Les tests simulent `fetch` pour chaque fournisseur et utilisent de faux messages et de fausses interactions Discord : ni token ni réseau nécessaires. `node index.js --ask "..."` fait passer une question par tout le circuit (persona, mémoire, quotas, découpage) avec le vrai fournisseur, sans Discord ; répétez `--ask` pour voir la mémoire fonctionner.

## Contribuer

Issues et pull requests bienvenues : gardez une seule dépendance et ajoutez un test à chaque changement. Les idées se discutent dans les [Discussions](https://github.com/ACL-Cloud/discord-ai-chatbot/discussions).

## Voir aussi

- [minecraft-discord-bot](https://github.com/ACL-Cloud/minecraft-discord-bot) : statut d'un serveur Minecraft, whitelist et RCON depuis Discord
- [discord-ticket-bot](https://github.com/ACL-Cloud/discord-ticket-bot) : tickets de support avec boutons, formulaires et transcriptions
- [discord-giveaway-bot](https://github.com/ACL-Cloud/discord-giveaway-bot) : concours avec participation par bouton, rôles et âge de compte requis, participations bonus et tirages équitables
- [discord-verification-bot](https://github.com/ACL-Cloud/discord-verification-bot) : vérification par captcha en image, messages de bienvenue, expulsion des membres non vérifiés et mode raid

## Héberger

Le bot a besoin d'une machine allumée en permanence. Avec un fournisseur hébergé, il est léger (une dépendance, petits caches) et tient sur l'[hébergement de bots Discord d'ACLClouds](https://aclclouds.com/fr/bots?utm_source=github&utm_campaign=discord-ai-chatbot).

## Licence

MIT, (c) ACLClouds. Sans lien avec Discord, OpenAI, Anthropic, Google ou Ollama. Utiliser un fournisseur implique d'accepter ses conditions et ses règles d'utilisation.
