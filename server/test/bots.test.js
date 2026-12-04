'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { loadConfig } = require('../config');
const { Room } = require('../room');

function fakeWs() {
  return {
    readyState: 1,
    sent: [],
    send(raw) { this.sent.push(JSON.parse(raw)); },
    close() {}
  };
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
  let now = 1000;
  const config = loadConfig({ freezeSeconds: 1, botFill: 2, maxPlayers: 6, startingCredits: 250 });
  const room = new Room(config, { now: () => now });
  const pa = room.addPlayer(fakeWs(), 'Alpha', 'ta');
  assert.strictEqual(room.botCount(), 1);
  room.handleReady(pa);
  assert.strictEqual(room.phase, 'live');

  const bot = [...room.players.values()].find((p) => p.isBot);
  pa.state.pos.x = 0; pa.state.pos.y = 0; pa.state.pos.z = 0;
  pa.state.quat.x = 0; pa.state.quat.y = 0; pa.state.quat.z = 0; pa.state.quat.w = 1;
  bot.state.pos.x = 0; bot.state.pos.y = 0; bot.state.pos.z = -40;
  // Face +Z (toward the human).
  bot.state.quat.x = 0; bot.state.quat.y = 1; bot.state.quat.z = 0; bot.state.quat.w = 0;

  for (let i = 0; i < 240 && pa.alive; i++) { now += 16.67; room.step(1 / 60, now); }
  assert.ok(pa.hull < 100 || !pa.alive, 'bot should land shots');
});
