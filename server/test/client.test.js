'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { servedClient } = require('../index');

/* The public dir holds the online client (net transport + a CSP that allows
 * the WebSocket). If the offline studio build is copied over it, pilots land
 * on a page that cannot join a round — the client has to be able to say so. */
const PUBLIC = path.join(__dirname, '..', 'public');
const INDEX = path.join(PUBLIC, 'index.html');

test('the served client is reported so a wrong deployment is visible', () => {
  const saved = fs.existsSync(INDEX) ? fs.readFileSync(INDEX, 'utf8') : null;
  try {
    fs.mkdirSync(PUBLIC, { recursive: true });
    fs.writeFileSync(INDEX, '<script>window.VL_ONLINE_SHELL = true;</script>');
    assert.strictEqual(servedClient(), 'multiplayer', 'the online shell is the multiplayer client');

    fs.writeFileSync(INDEX, '<!doctype html><title>Void Lance</title>');
    assert.strictEqual(servedClient(), 'single-player', 'the offline build cannot join a round');

    fs.rmSync(INDEX);
    assert.strictEqual(servedClient(), 'missing', 'no client at all');
  } finally {
    if (saved === null) fs.rmSync(INDEX, { force: true });
    else fs.writeFileSync(INDEX, saved);
  }
});
