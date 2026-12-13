'use strict';

function utcDay(now = Date.now()) {
  return new Date(now).toISOString().slice(0, 10);
}

/**
 * Daily message quotas (per user, raised by roles) and a per-user cooldown.
 * Counters live in the store and reset at 00:00 UTC.
 */
class Quotas {
  constructor(store, cfg, { now = () => Date.now() } = {}) {
    this.store = store;
    this.cfg = cfg; // { quotas: {...}, cooldownSeconds }
    this.now = now;
    this.lastAsk = new Map();
  }

  usage() {
    const u = this.store.data.usage;
    const day = utcDay(this.now());
    if (u.day !== day) {
      u.day = day;
      u.users = {};
      u.guilds = {};
    }
    return u;
  }

  /**
   * Daily limit for a member. Highest role limit wins; 0 means unlimited.
   * member: { roleIds: string[], isAdmin: boolean }
   */
  limitFor(member) {
    const q = this.cfg.quotas;
    const roles = member.roleIds || [];
    if (q.adminsUnlimited && member.isAdmin) return 0;
    if (roles.some((r) => q.unlimitedRoles.includes(r))) return 0;
    let limit = q.messagesPerDay;
    for (const r of roles) {
      if (Object.hasOwn(q.roles, r)) {
        const v = q.roles[r];
        if (v === 0) return 0;
        if (limit !== 0 && v > limit) limit = v;
      }
    }
    return limit;
  }

  used(userId) {
    const rec = this.usage().users[userId];
    return rec ? rec.messages : 0;
  }

  /** Returns { ok: true } or { ok: false, reason: 'cooldown'|'quota', ... }. Does not count. */
  check(userId, member) {
    const now = this.now();
    const bypass = this.cfg.quotas.adminsUnlimited && member.isAdmin;
    const cd = (this.cfg.cooldownSeconds || 0) * 1000;
    const last = this.lastAsk.get(userId) || 0;
    if (!bypass && cd > 0 && now - last < cd) {
      return { ok: false, reason: 'cooldown', seconds: Math.ceil((cd - (now - last)) / 1000) };
    }
    const limit = this.limitFor(member);
    const used = this.used(userId);
    if (limit !== 0 && used >= limit) return { ok: false, reason: 'quota', limit, used };
    return { ok: true, limit, used };
  }

  /** Start the cooldown (called when a question is accepted). */
  touch(userId) {
    this.lastAsk.set(userId, this.now());
    if (this.lastAsk.size > 5000) {
      const cutoff = this.now() - (this.cfg.cooldownSeconds || 0) * 1000;
      for (const [k, t] of this.lastAsk) if (t < cutoff) this.lastAsk.delete(k);
    }
  }

  /** Count one answered message and its tokens. */
  record(userId, guildId, tokens = { input: 0, output: 0 }) {
    const u = this.usage();
    const user = u.users[userId] || (u.users[userId] = { messages: 0, tokens: 0 });
    user.messages += 1;
    user.tokens += (tokens.input || 0) + (tokens.output || 0);
    if (guildId) {
      const g = u.guilds[guildId] || (u.guilds[guildId] = { messages: 0, input: 0, output: 0 });
      g.messages += 1;
      g.input += tokens.input || 0;
      g.output += tokens.output || 0;
    }
    this.store.save();
  }

  guildToday(guildId) {
    return this.usage().guilds[guildId] || { messages: 0, input: 0, output: 0 };
  }
}

module.exports = { Quotas, utcDay };
