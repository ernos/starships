'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { loadConfig } = require('../config');
const { Room } = require('../room');
const Bots = require('../bots');

function fakeWs() {
  return {
    readyState: 1,
    sent: [],
    send(raw) { this.sent.push(JSON.parse(raw)); },
    close() {}
  };
}

/* handFor jitters a bot's hand around botSkill with Math.random. Pin it so the
 * aim-quality assertions describe the dial, not the dice. */
function withFixedRng(value, fn) {
  const original = Math.random;
  Math.random = () => value;
  try { return fn(); } finally { Math.random = original; }
}

/* A room with one human and one bot, placed by hand, both in LIVE.
 *
 * The aim and trigger dials are pinned here so these tests describe the
 * botSkill dial itself, not whatever aim tuning game.json happens to ship. */
function duelConfig(overrides) {
  let now = 1000;
  const config = loadConfig(Object.assign({
    freezeSeconds: 1, botFill: 2, maxPlayers: 6, startingCredits: 0,
    botFireCone: 0.975, botAimError: 0.05
  }, overrides || {}));
  const room = new Room(config, { now: () => now });
  const pa = room.addPlayer(fakeWs(), 'Alpha', 'ta');
  room.handleReady(pa);
  const bot = [...room.players.values()].find((p) => p.isBot);
  return { room, pa, bot, advance(ms) { now += ms; } };
}

function placeDuel(pa, bot, distance) {
  pa.state.pos.x = 0; pa.state.pos.y = 0; pa.state.pos.z = 0;
  pa.state.quat.x = 0; pa.state.quat.y = 0; pa.state.quat.z = 0; pa.state.quat.w = 1;
  bot.state.pos.x = 0; bot.state.pos.y = 0; bot.state.pos.z = -distance;
  // Face +Z (toward the human).
  bot.state.quat.x = 0; bot.state.quat.y = 1; bot.state.quat.z = 0; bot.state.quat.w = 0;
}

test('bots fill the lobby and buy during freeze', () => {
  let now = 1000;
  const config = loadConfig({ freezeSeconds: 1, botFill: 4, maxPlayers: 6, startingCredits: 250 });
  const room = new Room(config, { now: () => now });
  const pa = room.addPlayer(fakeWs(), 'Alpha', 'ta');
  assert.strictEqual(room.players.size, 4, 'one human + three bots');
  assert.strictEqual(room.botCount(), 3);
  assert.ok([...room.players.values()].filter((p) => p.isBot).every((p) => p.alive));
  const spent = [...room.players.values()].some((p) => p.isBot && (p.wallet < 250 || Object.values(p.upgrades).some((r) => r > 0)));
  assert.ok(spent, 'bots spend freeze credits on refits');

  room.handleReady(pa);
  assert.strictEqual(room.phase, 'live');
  const before = new Map();
  for (const p of room.players.values()) before.set(p.id, { x: p.state.pos.x, y: p.state.pos.y, z: p.state.pos.z });
  for (let i = 0; i < 60; i++) { now += 16.67; room.step(1 / 60, now); }
  let moved = 0;
  for (const p of room.players.values()) {
    const b = before.get(p.id);
    if (Math.hypot(p.state.pos.x - b.x, p.state.pos.y - b.y, p.state.pos.z - b.z) > 1) moved += 1;
  }
  assert.ok(moved >= 2, 'bots should fly and fight');
});

test('a disconnected live human is taken over and can reconnect', () => {
  let now = 1000;
  const config = loadConfig({ freezeSeconds: 1, botFill: 4, maxPlayers: 6, startingCredits: 250 });
  const room = new Room(config, { now: () => now });
  const pa = room.addPlayer(fakeWs(), 'Alpha', 'alpha-token');
  const pb = room.addPlayer(fakeWs(), 'Bravo', 'bravo-token');
  room.handleReady(pa);
  room.handleReady(pb);
  assert.strictEqual(room.phase, 'live');

  const id = pa.id;
  room.removePlayer(id);
  const ghost = room.players.get(id);
  assert.ok(ghost, 'ship remains in the world');
  assert.strictEqual(ghost.isBot, true);
  assert.strictEqual(ghost.takeover, true);
  assert.strictEqual(room.humanCount(), 1);

  const resumed = room.addPlayer(fakeWs(), 'Alpha', 'alpha-token');
  assert.strictEqual(resumed.id, id, 'reconnect reuses the same ship');
  assert.strictEqual(resumed.isBot, false);
  assert.strictEqual(resumed.takeover, false);
  assert.strictEqual(room.humanCount(), 2);
});

test('if the last human leaves, the room clears instead of running bot-only rounds', () => {
  const room = new Room(loadConfig({ freezeSeconds: 1, botFill: 4 }), { now: () => 1000 });
  const pa = room.addPlayer(fakeWs(), 'Alpha', 'ta');
  room.handleReady(pa);
  assert.strictEqual(room.phase, 'live');
  room.removePlayer(pa.id);
  assert.strictEqual(room.phase, 'idle');
  assert.strictEqual(room.players.size, 0);
});

test('a bot engages a stationary human', () => {
  // Explicit marksman: this asserts the bot can fight at all, not the handicap.
  const { room, pa, bot, advance } = duelConfig({ botSkill: 1 });
  assert.strictEqual(room.botCount(), 1);
  assert.strictEqual(room.phase, 'live');
  placeDuel(pa, bot, 40);

  for (let i = 0; i < 240 && pa.alive; i++) { advance(16.67); room.step(1 / 60); }
  assert.ok(pa.hull < 100 || !pa.alive, 'bot should land shots');
});

test('botSkill dials aim quality from marksman down to spray', () => {
  const base = { botAimError: 0.05, botFireCone: 0.975, botFireRange: 300 };
  const sharp = withFixedRng(0.5, () => Bots.handFor(Object.assign({ botSkill: 1 }, base)));
  const sloppy = withFixedRng(0.5, () => Bots.handFor(Object.assign({ botSkill: 0 }, base)));

  assert.ok(sharp.aimWander < 0.01, 'a full-skill bot aims dead on');
  assert.ok(sloppy.aimWander > 0.1, 'a bad hand carries a real angular offset');
  assert.ok(sloppy.aimError > sharp.aimError * 2, 'wobble grows as skill drops');
  assert.ok(sharp.trackRate > sloppy.trackRate * 4, 'bad hands react late');
  assert.ok(sharp.fireDot > sloppy.fireDot, 'bad hands fire before they are lined up');
  assert.ok(sharp.fireRange > sloppy.fireRange, 'bad hands take shorter shots');

  // Missing rules must fall back to usable numbers, never NaN.
  const fallback = withFixedRng(0.5, () => Bots.handFor({}));
  assert.strictEqual(fallback.skill, 1);
  assert.ok(Number.isFinite(fallback.trackRate) && fallback.trackRate > 0);
  assert.ok(Number.isFinite(fallback.fireRange) && fallback.fireRange > 0);
});

test('a sloppy bot aims away from the target, a sharp one does not', () => {
  function aimAngle(skill) {
    const { room, pa, bot } = duelConfig({ botSkill: skill });
    placeDuel(pa, bot, 200);
    withFixedRng(0.5, () => room.step(1 / 60, 1000));
    const ax = bot.ai.aim.x - bot.state.pos.x;
    const ay = bot.ai.aim.y - bot.state.pos.y;
    const az = bot.ai.aim.z - bot.state.pos.z;
    const bx = pa.state.pos.x - bot.state.pos.x;
    const by = pa.state.pos.y - bot.state.pos.y;
    const bz = pa.state.pos.z - bot.state.pos.z;
    const alen = Math.hypot(ax, ay, az) || 1;
    const blen = Math.hypot(bx, by, bz) || 1;
    return Math.acos(Math.max(-1, Math.min(1, (ax * bx + ay * by + az * bz) / (alen * blen))));
  }
  assert.ok(aimAngle(1) < 1e-6, 'marksman tracks the true position');
  assert.ok(aimAngle(0) > 0.05, 'bad hand is degrees off the target');
});

test('a sloppy bot holds fire at long range where a sharp one shoots', () => {
  function firesAt(skill, distance) {
    const { room, pa, bot } = duelConfig({ botSkill: skill });
    placeDuel(pa, bot, distance);
    withFixedRng(0.5, () => room.step(1 / 60, 1000));
    return bot.input.fire;
  }
  assert.strictEqual(firesAt(1, 200), true, 'marksman takes the long shot');
  assert.strictEqual(firesAt(0, 200), false, 'spray bot is out of its range');
  assert.strictEqual(firesAt(0, 40), true, 'but still shoots in a knife fight');
});
