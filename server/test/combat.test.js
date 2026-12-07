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

test('lasers damage and kill, round ends, then respawns', () => {
  let now = 1000;
  const config = loadConfig({ freezeSeconds: 1, roundOverSeconds: 0.1, tickRate: 60, snapshotRate: 60, botFill: 0 });
  const room = new Room(config, { now: () => now });
  const wa = fakeWs();
  const wb = fakeWs();
  const pa = room.addPlayer(wa, 'Alpha', 'ta');
  const pb = room.addPlayer(wb, 'Bravo', 'tb');

  room.handleReady(pa);
  room.handleReady(pb);
  assert.strictEqual(room.phase, 'live');

  // Put Bravo directly on Alpha's nose and keep both stationary.
  pa.state.pos.x = 0; pa.state.pos.y = 0; pa.state.pos.z = 0;
  pa.state.quat.x = 0; pa.state.quat.y = 0; pa.state.quat.z = 0; pa.state.quat.w = 1;
  pb.state.pos.x = 0; pb.state.pos.y = 0; pb.state.pos.z = -30;
  pb.state.quat.x = 0; pb.state.quat.y = 0; pb.state.quat.z = 0; pb.state.quat.w = 1;

  let seq = 0;
  for (let i = 0; i < 180 && room.phase === 'live'; i++) {
    seq += 1;
    room.handleInput(pa, {
      t: 'input', seq, thrust: 0, boost: false, pitch: 0, yaw: 0, roll: 0,
      fire: true, missile: false
    });
    now += 16.67;
    room.step(1 / 60, now);
  }

  assert.strictEqual(room.phase, 'round_over');
  assert.strictEqual(pa.kills, 1, 'Alpha should get the kill');
  assert.strictEqual(pb.alive, false, 'Bravo should be dead');
  assert.strictEqual(pb.hull, 0);
  assert.strictEqual(room.winnerId, pa.id);
  assert.strictEqual(pa.wallet, config.startingCredits + config.killReward, 'kill pays credits');
  const board = room.leaderboardWire();
  assert.strictEqual(board.length, 2);
  assert.strictEqual(board[0].id, pa.id, 'winner leads the board');
  assert.strictEqual(board[0].alive, true);
  assert.strictEqual(board[1].alive, false, 'dead ships stay on the board');
  assert.ok(wa.sent.some((m) => m.t === 'event' && m.kind === 'kill' && m.victimId === pb.id));
  assert.ok(wa.sent.some((m) => m.t === 'event' && m.kind === 'shot' && m.weapon === 'laser'));

  const round = room.round;
  for (let i = 0; i < 10; i++) {
    now += 16.67;
    room.step(1 / 60, now);
  }
  assert.strictEqual(room.phase, 'freeze');
  assert.strictEqual(room.round, round + 1);
  assert.strictEqual(pa.alive, true);
  assert.strictEqual(pb.alive, true);
  assert.strictEqual(pa.hull, 100);
  assert.strictEqual(pa.kills, 0, 'round stats reset');
  assert.strictEqual(pa.wins, 1, 'wins persist');
});

test('missile lock fires a homing missile and damages the target', () => {
  let now = 1000;
  const config = loadConfig({ freezeSeconds: 1, roundOverSeconds: 0.1, tickRate: 60, snapshotRate: 60, botFill: 0 });
  const room = new Room(config, { now: () => now });
  const wa = fakeWs();
  const wb = fakeWs();
  const pa = room.addPlayer(wa, 'Alpha', 'ta');
  const pb = room.addPlayer(wb, 'Bravo', 'tb');
  room.handleReady(pa);
  room.handleReady(pb);
  assert.strictEqual(room.phase, 'live');

  pa.state.pos.x = 0; pa.state.pos.y = 0; pa.state.pos.z = 0;
  pa.state.quat.x = 0; pa.state.quat.y = 0; pa.state.quat.z = 0; pa.state.quat.w = 1;
  pb.state.pos.x = 0; pb.state.pos.y = 0; pb.state.pos.z = -30;
  pb.state.quat.x = 0; pb.state.quat.y = 0; pb.state.quat.z = 0; pb.state.quat.w = 1;

  for (let i = 0; i < 45; i++) {
    now += 16.67;
    room.step(1 / 60, now);
  }
  assert.strictEqual(pa.lockState, 'locked', 'nose target should lock');
  assert.strictEqual(pa.lockTargetId, pb.id);

  room.handleInput(pa, {
    t: 'input', seq: 1, thrust: 0, boost: false, pitch: 0, yaw: 0, roll: 0,
    fire: false, missile: true
  });
  for (let i = 0; i < 30; i++) {
    now += 16.67;
    room.step(1 / 60, now);
  }

  assert.strictEqual(pa.missiles, pa.maxMissiles - 1, 'missile ammo consumed');
  assert.ok(pb.hull < 100, 'missile damaged the target');
  assert.ok(wa.sent.some((m) => m.t === 'event' && m.kind === 'shot' && m.weapon === 'missile'));
});
