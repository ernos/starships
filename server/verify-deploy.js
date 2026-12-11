'use strict';

/* Check a deployed Void Lance site.
 *
 *   node server/verify-deploy.js https://starships.yourdev.net
 *
 * Three things have to line up for multiplayer to work:
 *   1. the site root serves the ONLINE client (server/public/index.html —
 *      the net transport and a CSP that allows the WebSocket), not the
 *      offline studio build;
 *   2. /healthz answers and reports the same client;
 *   3. the WebSocket upgrade at /ws succeeds.
 *
 * Exit code 0 means "multiplayer should work", 1 means it will not.
 */
const https = require('https');
const http = require('http');
const { URL } = require('url');
const WebSocket = require('ws');

const target = process.argv[2] || 'https://starships.yourdev.net';
const url = new URL(target);
const origin = url.origin;

function fetchText(path) {
  return new Promise((resolve, reject) => {
    const lib = url.protocol === 'https:' ? https : http;
    const req = lib.get(origin + path, { timeout: 10000 }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode, body, headers: res.headers }));
    });
    req.on('timeout', () => { req.destroy(new Error('timeout')); });
    req.on('error', reject);
  });
}

function checkSocket() {
  return new Promise((resolve) => {
    const wsUrl = (url.protocol === 'https:' ? 'wss://' : 'ws://') + url.host + '/ws';
    const ws = new WebSocket(wsUrl);
    const done = (ok, detail) => { try { ws.close(); } catch (e) {} resolve({ ok, detail }); };
    const timer = setTimeout(() => done(false, 'no welcome within 5 s'), 5000);
    ws.on('open', () => {
      ws.send(JSON.stringify({ t: 'join', name: 'deploy-check', token: 'deploy-check-' + Date.now(), ver: 1 }));
    });
    ws.on('message', (data) => {
      clearTimeout(timer);
      let msg = null;
      try { msg = JSON.parse(String(data)); } catch (e) { /* ignore */ }
      done(!!msg && (msg.t === 'welcome' || msg.t === 'phase'), msg ? 'room answered (' + msg.t + ')' : 'unreadable message');
    });
    ws.on('error', (err) => { clearTimeout(timer); done(false, err.message); });
  });
}

async function main() {
  console.log('checking ' + origin + '\n');
  let ok = true;

  const root = await fetchText('/');
  const isShell = /VL_ONLINE_SHELL/.test(root.body) && /online\/net\.js/.test(root.body);
  console.log((isShell ? '  ok  ' : ' FAIL ') + 'GET /            -> ' + root.status +
    (isShell ? ' (online client)' : ' (NOT the online client)'));
  if (!isShell) {
    ok = false;
    console.log('        the site root serves the offline studio build; it has no net');
    console.log('        transport and cannot join a round. Run `npm run build` in');
    console.log('        server/ on the host so server/public/index.html is the online client.');
  }

  try {
    const health = await fetchText('/healthz');
    const body = JSON.parse(health.body);
    const client = body.client || 'unknown';
    const good = client === 'multiplayer';
    console.log((good ? '  ok  ' : ' FAIL ') + 'GET /healthz     -> ' + health.status + ' (client: ' + client + ')');
    if (!good) ok = false;
  } catch (error) {
    console.log(' FAIL GET /healthz     -> ' + error.message);
    ok = false;
  }

  const socket = await checkSocket();
  console.log((socket.ok ? '  ok  ' : ' FAIL ') + 'WebSocket /ws    -> ' + socket.detail);
  if (!socket.ok) ok = false;

  console.log('\n' + (ok ? 'multiplayer should work.' : 'multiplayer is NOT ready.'));
  process.exit(ok ? 0 : 1);
}

main().catch((error) => {
  console.error('check failed: ' + (error && error.message || error));
  process.exit(1);
});
