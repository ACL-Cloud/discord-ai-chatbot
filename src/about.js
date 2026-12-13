'use strict';

const pkg = require('../package.json');

const HOSTING_URL = 'https://aclclouds.com/en/bots?utm_source=github&utm_campaign=discord-ai-chatbot';
const REPO_URL = 'https://github.com/ACL-Cloud/discord-ai-chatbot';

function aboutText() {
  return [
    `discord-ai-chatbot ${pkg.version}`,
    'Self-hosted Discord AI chatbot: OpenAI, Anthropic, Google Gemini or Ollama.',
    `Source and docs: ${REPO_URL}`,
    `Hosting: ${HOSTING_URL}`,
    'License: MIT, (c) ACLClouds',
  ].join('\n');
}

module.exports = { HOSTING_URL, REPO_URL, VERSION: pkg.version, aboutText };
