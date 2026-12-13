'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const INDEX = path.join(__dirname, '..', 'index.js');
const cleanEnv = () => {
  const env = { PATH: process.env.PATH, HOME: process.env.HOME };
  return env;
};
const cwd = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aibot-cli-'));

test('--about shows the source and hosting links once', () => {
  const out = execFileSync(process.execPath, [INDEX, '--about'], { encoding: 'utf8' });
  assert.match(out, /github\.com\/ACL-Cloud\/discord-ai-chatbot/);
  assert.equal(out.match(/aclclouds\.com/g).length, 1);
  assert.match(out, /utm_source=github&utm_campaign=discord-ai-chatbot/);
});

test('--help and --version', () => {
  assert.match(execFileSync(process.execPath, [INDEX, '--help'], { encoding: 'utf8' }), /--ask/);
  assert.match(execFileSync(process.execPath, [INDEX, '--version'], { encoding: 'utf8' }), /^\d+\.\d+\.\d+\n$/);
});

test('--check fails without a token and key, passes with them', () => {
  const dir = cwd();
  const bad = spawnSync(process.execPath, [INDEX, '--check'], { cwd: dir, env: cleanEnv(), encoding: 'utf8' });
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /api key: MISSING/);
  const ok = spawnSync(process.execPath, [INDEX, '--check'], { cwd: dir, env: { ...cleanEnv(), DISCORD_TOKEN: 't', AI_PROVIDER: 'ollama' }, encoding: 'utf8' });
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.match(ok.stdout, /provider: ollama, model: llama3\.2/);
});

test('--check reports config problems', () => {
  const dir = cwd();
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ defaultPersona: 'nope' }));
  const r = spawnSync(process.execPath, [INDEX, '--check'], { cwd: dir, env: { ...cleanEnv(), DISCORD_TOKEN: 't', AI_PROVIDER: 'ollama' }, encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /config: defaultPersona "nope"/);
});

test('.env is loaded from the working directory', () => {
  const dir = cwd();
  fs.writeFileSync(path.join(dir, '.env'), 'DISCORD_TOKEN=abc\nAI_PROVIDER=gemini\nGEMINI_API_KEY=k\nAI_MODEL=gemini-3.8-flash\n');
  const r = spawnSync(process.execPath, [INDEX, '--check'], { cwd: dir, env: cleanEnv(), encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /provider: gemini, model: gemini-3\.8-flash/);
});

test('without DISCORD_TOKEN the bot explains what to do', () => {
  const r = spawnSync(process.execPath, [INDEX], { cwd: cwd(), env: { ...cleanEnv(), AI_PROVIDER: 'ollama' }, encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /DISCORD_TOKEN is missing/);
});

test('--ask runs the full pipeline against an Ollama-compatible HTTP server', async () => {
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const json = JSON.parse(body);
      seen.push(json);
      const last = json.messages[json.messages.length - 1].content;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ message: { role: 'assistant', content: `echo ${last}` }, done: true, done_reason: 'stop', prompt_eval_count: 5, eval_count: 2 }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const { spawn } = require('node:child_process');
  const child = spawn(process.execPath, [INDEX, '--ask', 'my name is Ana', '--ask', 'what is my name?'], {
    cwd: cwd(),
    env: { ...cleanEnv(), AI_PROVIDER: 'ollama', OLLAMA_URL: `http://127.0.0.1:${port}`, AI_MODEL: 'tiny' },
  });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  const code = await new Promise((r) => child.on('close', r));
  server.close();
  assert.equal(code, 0, out);
  assert.match(out, /echo tester: my name is Ana/);
  assert.equal(seen.length, 2);
  assert.equal(seen[0].model, 'tiny');
  assert.equal(seen[0].messages[0].role, 'system');
  assert.equal(seen[1].messages.length, 4, 'system + first exchange + second question');
});
