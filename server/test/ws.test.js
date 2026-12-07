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

test('two websocket clients join, ready up and exchange snapshots', async () => {
  const app = createApp({ freezeSeconds: 0.2, tickRate: 60, snapshotRate: 30, botFill: 0, noStore: true });
  await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
  const port = app.server.address().port;
  const url = 'ws://127.0.0.1:' + port + '/ws';
  const a = await open(url);
  const b = await open(url);
  try {
    const welcomeA = waitFor(a, (m) => m.t === 'welcome');
    send(a, { t: 'join', name: 'Alpha', token: 'ta', ver: 1 });
    const wa = await welcomeA;
    assert.strictEqual(wa.protocol, 1);
    assert.strictEqual(wa.phase, 'freeze');
    assert.ok(wa.you && wa.you.pos.length === 3);

    const welcomeB = waitFor(b, (m) => m.t === 'welcome');
    send(b, { t: 'join', name: 'Bravo', token: 'tb', ver: 1 });
    const wb = await welcomeB;
    assert.ok(wb.you.pos.length === 3);

    const live = waitFor(a, (m) => m.t === 'phase' && m.phase === 'live', 3000);
    send(a, { t: 'ready' });
    send(b, { t: 'ready' });
    await live;

    const start = wa.you.pos;
    for (let i = 1; i <= 60; i++) {
      send(a, {
        t: 'input', seq: i, thrust: 1, boost: true,
        pitch: 0, yaw: 0, roll: 0, fire: false, missile: false
      });
      await new Promise((r) => setTimeout(r, 16));
    }

    const snap = await waitFor(a, (m) => m.t === 'snap' && m.you.ack > 0, 3000);
    assert.ok(snap.you.ack > 0);
    const moved = Math.abs(snap.you.pos[0] - start[0]) + Math.abs(snap.you.pos[1] - start[1]) + Math.abs(snap.you.pos[2] - start[2]);
    assert.ok(moved > 0.5, 'ship moved after acknowledged input');
    assert.ok(snap.ships.some((s) => s.id === wb.you.id), 'other ship present');

    const health = await new Promise((resolve, reject) => {
      fetch('http://127.0.0.1:' + port + '/healthz')
        .then((r) => r.json()).then(resolve).catch(reject);
    });
    assert.strictEqual(health.ok, true);
    assert.ok(health.players >= 2);
  } finally {
    try { a.close(); } catch (e) {}
    try { b.close(); } catch (e) {}
    await new Promise((resolve) => app.close(resolve));
  }
});
