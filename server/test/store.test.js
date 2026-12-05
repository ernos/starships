'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createStore } = require('../store');
const { loadConfig } = require('../config');
const { Room } = require('../room');

function tempFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'void-lance-store-'));
  return path.join(dir, 'store.json');
}

function fakeWs() {
  return {
    readyState: 1,
    sent: [],
    send(raw) { this.sent.push(JSON.parse(raw)); },
    close() {}
  };
}

test('store flushes wallet/upgrades and reloads them', () => {
  const file = tempFile();
  const a = createStore(file, { debounceMs: 0 });
  a.saveProfile('token-a', {
    name: 'Nova',
    wallet: 640,
    upgrades: { speed: 2, damage: 1, recharge: 0, missiles: 0, maxHealth: 0 },
    wins: 2
  });
  a.recordRound('token-a', { score: 450, kills: 4, deaths: 1, assists: 1, damage: 380, won: true });
  a.flush();
  a.close();

  const b = createStore(file, { debounceMs: 0 });
  const profile = b.getProfile('token-a');
  assert.strictEqual(profile.name, 'Nova');
  assert.strictEqual(profile.wallet, 640);
  assert.strictEqual(profile.upgrades.speed, 2);
  assert.strictEqual(profile.rounds, 1);
  assert.strictEqual(profile.bestScore, 450);
  assert.strictEqual(profile.wins, 3);
  const board = b.leaderboard(10);
  assert.strictEqual(board.length, 1);
  assert.strictEqual(board[0].name, 'Nova');
  assert.strictEqual(board[0].bestScore, 450);
  b.close();
});

test('leaderboard sorts by best score and excludes zero-round profiles', () => {
  const file = tempFile();
  const store = createStore(file, { debounceMs: 0 });
  store.saveProfile('a', { name: 'Slow', wallet: 0, upgrades: {}, wins: 0 });
  store.saveProfile('b', { name: 'Fast', wallet: 0, upgrades: {}, wins: 0 });
  store.recordRound('a', { score: 100, kills: 1, won: false });
  store.recordRound('b', { score: 300, kills: 3, won: true });
  const board = store.leaderboard(10);
  assert.deepStrictEqual(board.map((r) => r.name), ['Fast', 'Slow']);
  assert.strictEqual(board[0].wins, 1);
  store.close();
});

test('room restores a token profile from the store and records the round', () => {
  const file = tempFile();
  const store = createStore(file, { debounceMs: 0 });
  const config = loadConfig({ freezeSeconds: 1, startingCredits: 1000, botFill: 0 });
  const room = new Room(config, { store, now: () => 1000 });
  const pa = room.addPlayer(fakeWs(), 'Nova', 'token-room');
  room.handlePlayerMessage(pa, { t: 'buy', item: 'speed' });
  assert.strictEqual(pa.wallet, 800);
  room.removePlayer(pa.id);

  const again = room.addPlayer(fakeWs(), 'Nova', 'token-room');
  assert.strictEqual(again.wallet, 800);
  assert.strictEqual(again.upgrades.speed, 1);

  again.phase = 'live';
  again.score = 500;
  again.kills = 3;
  room.startRoundOver(again, 1000);
  assert.strictEqual(again.wins, 1);
  assert.strictEqual(room.allTimeWire()[0].bestScore, 500);
  store.flush();
  store.close();
});
