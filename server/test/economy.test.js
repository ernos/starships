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

test('freeze shop charges server-side prices and rejects bad purchases', () => {
  let now = 1000;
  const room = new Room(loadConfig({ freezeSeconds: 1, startingCredits: 1000, botFill: 0 }), { now: () => now });
  const wa = fakeWs();
  const wb = fakeWs();
  const pa = room.addPlayer(wa, 'Alpha', 'ta');
  room.addPlayer(wb, 'Bravo', 'tb');

  assert.strictEqual(room.phase, 'freeze');
  assert.strictEqual(pa.wallet, 1000);

  room.handlePlayerMessage(pa, { t: 'buy', item: 'speed' });
  assert.strictEqual(pa.wallet, 800);
  assert.strictEqual(pa.upgrades.speed, 1);

  room.handlePlayerMessage(pa, { t: 'buy', item: 'damage' });
  assert.strictEqual(pa.wallet, 580);
  assert.strictEqual(pa.upgrades.damage, 1);

  room.handlePlayerMessage(pa, { t: 'buy', item: 'speed' });
  assert.strictEqual(pa.wallet, 240);
  assert.strictEqual(pa.upgrades.speed, 2);

  room.handlePlayerMessage(pa, { t: 'buy', item: 'speed' });
  assert.strictEqual(pa.upgrades.speed, 2, 'third speed rank is unaffordable');
  const lastShop = [...wa.sent].reverse().find((m) => m.t === 'shop');
  assert.ok(lastShop && lastShop.error, 'shop error is reported');

  room.handleReady(pa);
  room.handleReady(room.players.get(2));
  assert.strictEqual(room.phase, 'live');
  room.handlePlayerMessage(pa, { t: 'buy', item: 'damage' });
  assert.strictEqual(pa.upgrades.damage, 1, 'no purchases during LIVE');
});

test('upgrades affect stats and survive a round reset', () => {
  let now = 1000;
  const room = new Room(loadConfig({ freezeSeconds: 1, botFill: 0 }), { now: () => now });
  const wa = fakeWs();
  const pa = room.addPlayer(wa, 'Alpha', 'ta');

  const baseHull = room.maxHullFor(pa);
  const baseMissiles = room.maxMissilesFor(pa);
  const baseGun = room.gunIntervalFor(pa);
  const baseDamage = room.laserDamageFor(pa);
  const baseRegen = room.energyRegenFor(pa);

  pa.upgrades.maxHealth = 2;
  pa.upgrades.missiles = 2;
  pa.upgrades.damage = 1;
  pa.upgrades.recharge = 2;
  pa.upgrades.speed = 1;
  assert.ok(room.maxHullFor(pa) > baseHull);
  assert.ok(room.maxMissilesFor(pa) > baseMissiles);
  assert.ok(room.gunIntervalFor(pa) < baseGun);
  assert.ok(room.laserDamageFor(pa) > baseDamage);
  assert.ok(room.energyRegenFor(pa) > baseRegen);

  const wallet = pa.wallet;
  const upgrades = Object.assign({}, pa.upgrades);
  room.startRound();
  assert.strictEqual(room.players.get(pa.id).wallet, wallet, 'wallet survives');
  assert.deepStrictEqual(room.players.get(pa.id).upgrades, upgrades, 'upgrades survive');
  assert.strictEqual(pa.hull, room.maxHullFor(pa));
  assert.strictEqual(pa.missiles, room.maxMissilesFor(pa));
});

test('wallet and upgrades restore when the same token reconnects', () => {
  let now = 1000;
  const room = new Room(loadConfig({ freezeSeconds: 1, startingCredits: 1000, botFill: 0 }), { now: () => now });
  const ws = fakeWs();
  const pa = room.addPlayer(ws, 'Alpha', 'stable-token');
  room.handlePlayerMessage(pa, { t: 'buy', item: 'damage' });
  const wallet = pa.wallet;
  const rank = pa.upgrades.damage;
  room.removePlayer(pa.id);

  const again = room.addPlayer(fakeWs(), 'Alpha', 'stable-token');
  assert.strictEqual(again.wallet, wallet);
  assert.strictEqual(again.upgrades.damage, rank);
});

test('killing the score leader pays the bounty', () => {
  const room = new Room(loadConfig({ freezeSeconds: 1, startingCredits: 250, botFill: 0 }), { now: () => 1000 });
  const wa = fakeWs();
  const wb = fakeWs();
  const pa = room.addPlayer(wa, 'Alpha', 'ta');
  const pb = room.addPlayer(wb, 'Bravo', 'tb');
  pb.score = 500;
  pa.wallet = 250;
  const start = pa.wallet;
  room.killPlayer(pb, pa.id, pb.state.pos);
  assert.strictEqual(pa.wallet, start + room.config.killReward + room.config.leaderBounty);
  assert.strictEqual(pb.alive, false);
});
