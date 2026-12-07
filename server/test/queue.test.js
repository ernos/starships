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
    freezeSeconds: 5, botFill: 0, suddenDeathAt: 0
  }, extra));
  let clock = 10000;
  const room = new Room(config, { now: () => clock });
  return { room, advance(ms) { clock += ms; } };
}

test('a late joiner is queued during LIVE instead of spawning into the fight', () => {
  const { room } = makeRoom();
  const pa = room.addPlayer(fakeWs(), 'Alpha', 'tok-a');
  const pb = room.addPlayer(fakeWs(), 'Beta', 'tok-b');
  room.startLive(room.now(), 'test');
  assert.strictEqual(pa.alive, true);

  const late = room.addPlayer(fakeWs(), 'Late', 'tok-late');
  assert.strictEqual(late.queued, true, 'queued, not spawned');
  assert.strictEqual(late.alive, false, 'not part of the round');
  assert.strictEqual(room.aliveCount(), 2, 'alive count unchanged');
  assert.strictEqual(room.queuedCount(), 1);
  assert.strictEqual(room.roundStartedWith, 2, 'round roster unchanged');

  // Queued ships cannot be damaged or targeted.
  const before = late.hull;
  room.damagePlayer(late, 50, pa.id, late.state.pos, 'laser', 1);
  assert.strictEqual(late.hull, before, 'queued ship is untouchable');
  assert.strictEqual(late.alive, false);
  assert.notStrictEqual(room.phase, 'round_over');
  assert.ok(pb.alive);
});

test('a queued joiner is promoted when the next freeze starts', () => {
  const { room, advance } = makeRoom({ freezeSeconds: 0, roundOverSeconds: 0 });
  const pa = room.addPlayer(fakeWs(), 'Alpha', 'tok-a');
  room.addPlayer(fakeWs(), 'Beta', 'tok-b');
  room.startLive(room.now(), 'test');
  const late = room.addPlayer(fakeWs(), 'Late', 'tok-late');
  assert.strictEqual(late.queued, true);

  room.startRoundOver(pa, room.now());
  advance(150);
  room.step(1 / 60, room.now());

  assert.strictEqual(room.phase, 'freeze');
  assert.strictEqual(late.queued, false, 'promoted at freeze');
  assert.strictEqual(late.alive, true, 'now part of the round');
  assert.strictEqual(late.hull, room.config.hull, 'fresh hull');
  assert.strictEqual(room.queuedCount(), 0);
  assert.ok(room.aliveCount() >= 3);
});

test('a promoted joiner counts as a human for the all-ready skip', () => {
  const { room, advance } = makeRoom({ freezeSeconds: 999, roundOverSeconds: 0 });
  const pa = room.addPlayer(fakeWs(), 'Alpha', 'tok-a');
  const pb = room.addPlayer(fakeWs(), 'Beta', 'tok-b');
  room.startLive(room.now(), 'test');

  const late = room.addPlayer(fakeWs(), 'Late', 'tok-late');
  assert.strictEqual(late.queued, true);

  room.startRoundOver(pa, room.now());
  advance(150);
  room.step(1 / 60, room.now());
  assert.strictEqual(room.phase, 'freeze');
  assert.strictEqual(late.queued, false);

  room.handlePlayerMessage(pa, { t: 'ready' });
  room.handlePlayerMessage(pb, { t: 'ready' });
  assert.strictEqual(room.phase, 'freeze', 'the promoted joiner still has to ready');
  room.handlePlayerMessage(late, { t: 'ready' });
  assert.strictEqual(room.phase, 'live', 'all three ready skips the freeze');
});
