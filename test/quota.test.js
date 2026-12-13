'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { Quotas, utcDay } = require('../src/quota');
const { JsonStore } = require('../src/store');
const { mergeConfig } = require('../src/config');

function setup(over = {}, start = Date.UTC(2026, 11, 13, 10, 0, 0)) {
  let t = start;
  const cfg = mergeConfig({ cooldownSeconds: 10, ...over, quotas: { messagesPerDay: 3, ...(over.quotas || {}) } });
  const store = new JsonStore(null);
  const q = new Quotas(store, cfg, { now: () => t });
  return { q, store, advance: (ms) => (t += ms), set: (v) => (t = v) };
}
const plain = { roleIds: [], isAdmin: false };

test('utcDay uses the UTC date', () => {
  assert.equal(utcDay(Date.UTC(2026, 11, 13, 23, 59)), '2026-12-13');
  assert.equal(utcDay(Date.UTC(2026, 11, 14, 0, 0)), '2026-12-14');
});

test('daily quota blocks after the limit', () => {
  const { q, advance } = setup({ cooldownSeconds: 0 });
  for (let i = 0; i < 3; i += 1) {
    assert.equal(q.check('u', plain).ok, true);
    q.record('u', 'g', { input: 1, output: 1 });
    advance(1000);
  }
  const res = q.check('u', plain);
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'quota');
  assert.equal(res.limit, 3);
  assert.equal(q.check('other', plain).ok, true, 'quotas are per user');
});

test('quota resets at 00:00 UTC', () => {
  const { q, set } = setup({ cooldownSeconds: 0 });
  for (let i = 0; i < 3; i += 1) q.record('u', 'g');
  assert.equal(q.check('u', plain).ok, false);
  set(Date.UTC(2026, 11, 14, 0, 0, 1));
  assert.equal(q.check('u', plain).ok, true);
  assert.equal(q.used('u'), 0);
});

test('role limits: highest wins, 0 means unlimited', () => {
  const { q } = setup({ quotas: { roles: { vip: 100, booster: 20, staff: 0 } } });
  assert.equal(q.limitFor({ roleIds: ['booster'], isAdmin: false }), 20);
  assert.equal(q.limitFor({ roleIds: ['booster', 'vip'], isAdmin: false }), 100);
  assert.equal(q.limitFor({ roleIds: ['vip', 'staff'], isAdmin: false }), 0);
  assert.equal(q.limitFor({ roleIds: ['unknown'], isAdmin: false }), 3);
});

test('a role with a lower limit does not lower the default', () => {
  const { q } = setup({ quotas: { roles: { newbie: 1 } } });
  assert.equal(q.limitFor({ roleIds: ['newbie'], isAdmin: false }), 3);
});

test('unlimitedRoles and admins are unlimited', () => {
  const { q } = setup({ quotas: { unlimitedRoles: ['mods'] } });
  assert.equal(q.limitFor({ roleIds: ['mods'], isAdmin: false }), 0);
  assert.equal(q.limitFor({ roleIds: [], isAdmin: true }), 0);
  const { q: q2 } = setup({ quotas: { adminsUnlimited: false } });
  assert.equal(q2.limitFor({ roleIds: [], isAdmin: true }), 3);
});

test('messagesPerDay 0 disables the daily limit', () => {
  const { q } = setup({ cooldownSeconds: 0, quotas: { messagesPerDay: 0 } });
  for (let i = 0; i < 50; i += 1) q.record('u', 'g');
  assert.equal(q.check('u', plain).ok, true);
});

test('cooldown between two questions of the same user', () => {
  const { q, advance } = setup();
  assert.equal(q.check('u', plain).ok, true);
  q.touch('u');
  advance(3000);
  const res = q.check('u', plain);
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'cooldown');
  assert.equal(res.seconds, 7);
  assert.equal(q.check('v', plain).ok, true, 'cooldown is per user');
  advance(7000);
  assert.equal(q.check('u', plain).ok, true);
});

test('admins skip the cooldown when adminsUnlimited', () => {
  const { q } = setup();
  q.touch('a');
  assert.equal(q.check('a', { roleIds: [], isAdmin: true }).ok, true);
});

test('record counts tokens per user and per server', () => {
  const { q } = setup();
  q.record('u', 'g', { input: 100, output: 20 });
  q.record('v', 'g', { input: 10, output: 2 });
  assert.deepEqual(q.guildToday('g'), { messages: 2, input: 110, output: 22 });
  assert.deepEqual(q.guildToday('none'), { messages: 0, input: 0, output: 0 });
  assert.equal(q.used('u'), 1);
});
