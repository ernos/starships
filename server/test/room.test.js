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

function makeConfig(overrides) {
  return loadConfig(Object.assign({ freezeSeconds: 1, tickRate: 60, snapshotRate: 30, botFill: 0 }, overrides));
}

test('room spawns two pilots apart and freezes them', () => {
  let now = 1000;
  const room = new Room(makeConfig(), { now: () => now });
  const a = fakeWs();
  const b = fakeWs();
  const pa = room.addPlayer(a, 'Alpha', 'ta');
  const pb = room.addPlayer(b, 'Bravo', 'tb');

  assert.ok(pa && pb);
  assert.strictEqual(room.phase, 'freeze');
  assert.strictEqual(room.aliveCount(), 2);

  const dx = pa.state.pos.x - pb.state.pos.x;
  const dy = pa.state.pos.y - pb.state.pos.y;
  const dz = pa.state.pos.z - pb.state.pos.z;
  assert.ok(Math.sqrt(dx * dx + dy * dy + dz * dz) > 1, 'pilots should not share a spawn');

  const frozenX = pa.state.pos.x;
  room.step(1 / 60, now);
  assert.strictEqual(pa.state.pos.x, frozenX, 'no movement during freeze');
  assert.ok(a.sent.some((m) => m.t === 'welcome'));
});

test('ready skips the freeze and authoritative movement acknowledges inputs', () => {
  let now = 1000;
  const room = new Room(makeConfig({ readySkip: true }), { now: () => now });
  const a = fakeWs();
  const b = fakeWs();
  const pa = room.addPlayer(a, 'Alpha', 'ta');
  const pb = room.addPlayer(b, 'Bravo', 'tb');

  room.handlePlayerMessage(pa, { t: 'ready' });
  assert.strictEqual(room.phase, 'freeze');
  room.handlePlayerMessage(pb, { t: 'ready' });
  assert.strictEqual(room.phase, 'live');

  const start = { x: pa.state.pos.x, y: pa.state.pos.y, z: pa.state.pos.z };
  for (let i = 1; i <= 90; i++) {
    room.handlePlayerMessage(pa, {
      t: 'input', seq: i, thrust: 1, boost: true,
      pitch: 0, yaw: 0, roll: 0, fire: false, missile: false
    });
    room.step(1 / 60, now += 16.67);
  }

  assert.ok(pa.inputSeq >= 90, 'all queued inputs should be consumed');
  const moved = Math.hypot(pa.state.pos.x - start.x, pa.state.pos.y - start.y, pa.state.pos.z - start.z);
  assert.ok(moved > 1, 'thrust should move the ship');
  assert.ok(pa.state.speed > 1, 'speed should build');

  const snaps = a.sent.filter((m) => m.t === 'snap');
  assert.ok(snaps.length > 0, 'snapshots should be emitted');
  const last = snaps[snaps.length - 1];
  assert.strictEqual(last.you.ack, pa.inputSeq);
  assert.ok(last.ships.some((s) => s.id === pb.id), 'the other ship should be in the snapshot');
});

test('arena boundary projects a runaway ship back inside', () => {
  let now = 1000;
  const room = new Room(makeConfig({ freezeSeconds: 0 }), { now: () => now });
  const a = fakeWs();
  const pa = room.addPlayer(a, 'Edge', 'te');
  pa.state.pos.x = room.config.arenaRadius * 4;
  pa.state.pos.y = 0;
  pa.state.pos.z = 0;
  room.step(1 / 60, now);
  const r = room.config.arenaRadius;
  const ry = r * room.config.arenaFlatten;
  const d = Math.sqrt(
    (pa.state.pos.x / r) * (pa.state.pos.x / r) +
    (pa.state.pos.y / ry) * (pa.state.pos.y / ry) +
    (pa.state.pos.z / r) * (pa.state.pos.z / r)
  );
  assert.ok(d <= 1.0001, 'position should be on or inside the ellipsoid');
});
