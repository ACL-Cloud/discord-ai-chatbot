'use strict';

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };

function createLogger(level = process.env.LOG_LEVEL || 'info', write = (line) => process.stdout.write(`${line}\n`)) {
  const min = LEVELS[level] || LEVELS.info;
  const out = {};
  for (const [name, value] of Object.entries(LEVELS)) {
    out[name] = (...parts) => {
      if (value < min) return;
      write(`${new Date().toISOString()} ${name.toUpperCase().padEnd(5)} ${parts.join(' ')}`);
    };
  }
  return out;
}

module.exports = { createLogger };
