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

function makeRoom(extra) {
  const config = loadConfig(Object.assign({
    freezeSeconds: 0,
    botFill: 0,
    suddenDeathAt: 2,
    suddenDeathSeconds: 2
  }, extra));
  let clock = 10000;
  const room = new Room(config, { now: () => clock });
  return {
    room,
    advance(ms) { clock += ms; }
  };
}

test('sudden death announces, shrinks the arena and doubles damage', () => {
  const { room, advance } = makeRoom();
  const pa = room.addPlayer(fakeWs(), 'Alpha', 'tok-a');
  const pb = room.addPlayer(fakeWs(), 'Beta', 'tok-b');
  room.startLive(room.now(), 'test');

  assert.strictEqual(room.sudden, false);
  assert.strictEqual(room.arenaRadiusNow(), room.config.arenaRadius);

  advance(2100);
  room.step(1 / 60, room.now());
  assert.strictEqual(room.sudden, true, 'sudden death started');
  assert.ok(room.arenaRadiusNow() < room.config.arenaRadius, 'arena contracted');
  assert.ok(room.laserDamageFor(pa) > room.config.laserDamage, 'laser damage doubled');

  const before = room.arenaRadiusNow();
  advance(1000);
  assert.ok(room.arenaRadiusNow() < before, 'arena keeps contracting');
  assert.ok(room.arenaRadiusNow() >= room.config.arenaRadius * 0.5, 'arena never collapses past half');
  assert.ok(pa.alive && pb.alive);
});

test('the sudden-death deadline ends the round on the score leader', () => {
  const { room, advance } = makeRoom();
  const pa = room.addPlayer(fakeWs(), 'Leader', 'tok-lead');
  room.addPlayer(fakeWs(), 'Trailer', 'tok-trail');
  room.startLive(room.now(), 'test');
  pa.score = 420;

  advance(2200);
  room.step(1 / 60, room.now());
  assert.strictEqual(room.sudden, true);

  advance(2100);
  room.step(1 / 60, room.now());
  assert.strictEqual(room.phase, 'round_over', 'round forced to end');
  assert.strictEqual(room.winnerId, pa.id, 'score leader wins');
});

test('sudden death is off when the config disables it', () => {
  const { room, advance } = makeRoom({ suddenDeathAt: 0 });
  room.addPlayer(fakeWs(), 'Solo', 'tok-solo');
  room.startLive(room.now(), 'test');
  advance(60000);
  room.step(1 / 60, room.now());
  assert.strictEqual(room.sudden, false);
  assert.strictEqual(room.phase, 'live');
});

test('duplicate READY does not re-broadcast the phase', () => {
  const config = loadConfig({ freezeSeconds: 30, botFill: 0, readySkip: false });
  const room = new Room(config, { now: () => 5000 });
  const ws = fakeWs();
  const pa = room.addPlayer(ws, 'Ready', 'tok-ready');
  room.addPlayer(fakeWs(), 'Other', 'tok-other');
  const before = ws.sent.filter((m) => m.t === 'phase').length;
  room.handlePlayerMessage(pa, { t: 'ready' });
  const afterFirst = ws.sent.filter((m) => m.t === 'phase').length;
  room.handlePlayerMessage(pa, { t: 'ready' });
  room.handlePlayerMessage(pa, { t: 'ready' });
  const afterSpam = ws.sent.filter((m) => m.t === 'phase').length;
  assert.strictEqual(afterFirst, before + 1, 'first READY broadcasts once');
  assert.strictEqual(afterSpam, afterFirst, 'duplicate READY sends nothing');
});
