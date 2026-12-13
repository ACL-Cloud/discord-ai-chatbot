'use strict';

const fs = require('node:fs');
const path = require('node:path');

/**
 * State kept in one JSON file (data/state.json): channel personas set with
 * /persona, channel memory, and today's usage. No database, no native module.
 * Writes are grouped (debounced) and atomic (temp file + rename).
 */
class JsonStore {
  constructor(file, { debounceMs = 1000 } = {}) {
    this.file = file;
    this.debounceMs = debounceMs;
    this.timer = null;
    this.data = { version: 1, channels: {}, usage: { day: '', users: {}, guilds: {} } };
    if (file && fs.existsSync(file)) {
      try {
        const loaded = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (loaded && typeof loaded === 'object') {
          this.data.channels = loaded.channels || {};
          this.data.usage = { day: '', users: {}, guilds: {}, ...(loaded.usage || {}) };
        }
      } catch (err) {
        const backup = `${file}.broken-${Date.now()}`;
        fs.renameSync(file, backup);
        this.loadError = `state file was not valid JSON, moved to ${backup}: ${err.message}`;
      }
    }
  }

  channel(id) {
    if (!this.data.channels[id]) this.data.channels[id] = {};
    return this.data.channels[id];
  }

  peekChannel(id) {
    return this.data.channels[id];
  }

  save() {
    if (!this.file) return;
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.flush();
    }, this.debounceMs);
    if (this.timer.unref) this.timer.unref();
  }

  flush() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (!this.file) return;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data));
    fs.renameSync(tmp, this.file);
  }
}

module.exports = { JsonStore };
