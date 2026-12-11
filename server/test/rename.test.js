'use strict';

const test = require('node:test');
const assert = require('node:assert');
const WebSocket = require('ws');
const { createApp } = require('../index');

function waitFor(ws, predicate, timeoutMs) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.removeListener('message', onMessage);
      reject(new Error('timed out waiting for a message'));
    }, timeoutMs || 4000);
    function onMessage(raw) {
      let msg;
      try { msg = JSON.parse(String(raw)); } catch (error) { return; }
      if (!predicate(msg)) return;
      clearTimeout(timer);
      ws.removeListener('message', onMessage);
      resolve(msg);
    }
    ws.on('message', onMessage);
  });
}

function open(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
  });
}

function send(ws, msg) { ws.send(JSON.stringify(msg)); }

test('a pilot rename reaches the room, the leaderboard and the other clients', async () => {
  const app = createApp({ freezeSeconds: 5, tickRate: 60, snapshotRate: 30, botFill: 0, noStore: true });
  await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
  const port = app.server.address().port;
  const url = 'ws://127.0.0.1:' + port + '/ws';
  const a = await open(url);
  const b = await open(url);
  try {
    const welcomeA = waitFor(a, (m) => m.t === 'welcome');
    send(a, { t: 'join', name: 'Alpha', token: 'ta', ver: 1 });
    const wa = await welcomeA;

    const welcomeB = waitFor(b, (m) => m.t === 'welcome');
    send(b, { t: 'join', name: 'Bravo', token: 'tb', ver: 1 });
    const wb = await welcomeB;

    // The renaming pilot hears about it, and so does everybody else.
    const renamedA = waitFor(a, (m) => m.t === 'rename' && m.id === wa.you.id);
    const renamedB = waitFor(b, (m) => m.t === 'rename' && m.id === wa.you.id);
    send(a, { t: 'rename', name: 'Ace Nova' });
    const ra = await renamedA;
    const rb = await renamedB;
    assert.strictEqual(ra.name, 'Ace Nova');
    assert.strictEqual(rb.name, 'Ace Nova');
    assert.strictEqual(ra.auto, false);

    // The next snapshot carries the new name on the board and on the ship.
    const snap = await waitFor(a, (m) => m.t === 'snap' && m.you.name === 'Ace Nova', 3000);
    const row = snap.leaderboard.find((r) => r.id === wa.you.id);
    assert.ok(row, 'the renaming pilot is on the leaderboard');
    assert.strictEqual(row.name, 'Ace Nova');
    assert.strictEqual(snap.you.name, 'Ace Nova');

    // An empty name falls back to the default callsign.
    const cleared = waitFor(a, (m) => m.t === 'rename' && m.id === wa.you.id && m.auto === true);
    send(a, { t: 'rename', name: '   ' });
    const rc = await cleared;
    assert.strictEqual(rc.name, 'Pilot-' + String(wa.you.id).padStart(2, '0'));

    // The other pilot's name is untouched.
    const snapB = await waitFor(b, (m) => m.t === 'snap' && m.you.name === wb.you.name, 3000);
    const rowB = snapB.leaderboard.find((r) => r.id === wb.you.id);
    assert.strictEqual(rowB.name, 'Bravo');
  } finally {
    try { a.close(); } catch (e) {}
    try { b.close(); } catch (e) {}
    await new Promise((resolve) => app.close(resolve));
  }
});
