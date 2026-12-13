#!/usr/bin/env node
'use strict';

// Cheap checks without dependencies: JS syntax (node --check), valid JSON,
// no trailing spaces, no tabs, files end with a newline.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const skip = new Set(['node_modules', '.git', 'data']);
const files = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (skip.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(js|json|md|yml)$/.test(e.name) || e.name === 'Dockerfile') files.push(p);
  }
})(root);

const problems = [];
for (const file of files) {
  const rel = path.relative(root, file);
  const text = fs.readFileSync(file, 'utf8');
  if (file.endsWith('.js')) {
    try {
      execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
    } catch (err) {
      problems.push(`${rel}: syntax error\n${err.stderr}`);
    }
  }
  if (file.endsWith('.json') && !rel.endsWith('package-lock.json')) {
    try {
      JSON.parse(text);
    } catch (err) {
      problems.push(`${rel}: invalid JSON (${err.message})`);
    }
  }
  text.split('\n').forEach((line, i) => {
    if (/[ \t]+$/.test(line) && !file.endsWith('.md')) problems.push(`${rel}:${i + 1}: trailing whitespace`);
    if (line.includes('\t') && !rel.endsWith('package-lock.json')) problems.push(`${rel}:${i + 1}: tab character`);
  });
  if (text.length && !text.endsWith('\n')) problems.push(`${rel}: no newline at end of file`);
}

if (problems.length) {
  process.stderr.write(`${problems.join('\n')}\n`);
  process.exit(1);
}
process.stdout.write(`lint ok (${files.length} files)\n`);
