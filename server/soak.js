'use strict';

/* Local 12-client soak harness.
 *
 * Spawns a throwaway server on its own port + store, connects N WebSocket
 * clients, readies every freeze, and flies random inputs while sampling health
 * and RSS. Intended for pre-deploy load checks, not part of `npm test`.
 *
 *   node soak.js --clients 12 --seconds 120 --port 8090
 */

const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');
const WebSocket = require('ws');

function arg(name, fallback) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const CLIENTS = Math.max(1, Math.min(12, Number(arg('clients', 12)) || 12));
const SECONDS = Math.max(10, Number(arg('seconds', 90)) || 90);
const PORT = Math.max(1024, Number(arg('port', 8090)) || 8090);
const STORE = path.join(os.tmpdir(), 'void-lance-soak-' + process.pid + '.json');

function get(url) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => {
        try { resolve(JSON.parse(body)); } catch (error) { reject(error); }
      });
    });
    req.on('error', reject);
    req.setTimeout(2000, () => req.destroy(new Error('timeout')));
  });
}

function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

function rss(pid) {
  try {
    const status = fs.readFileSync('/proc/' + pid + '/status', 'utf8');
    const match = /VmRSS:\s+(\d+)\s+kB/.exec(status);
    return match ? Math.round(Number(match[1]) / 1024) : 0;
  } catch (error) { return 0; }
}

async function main() {
  const child = spawn(process.execPath, ['index.js'], {
    cwd: __dirname,
    env: Object.assign({}, process.env, {
      PORT: String(PORT),
      HOST: '127.0.0.1',
      STORE_PATH: STORE,
      DEBUG_STATE: '0',
      FREEZE_SECONDS: '5',
      ROUND_OVER_SECONDS: '5',
      SUDDEN_DEATH_AT: process.env.SUDDEN_DEATH_AT || '0'
    }),
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let serverStderr = '';
  child.stderr.on('data', (chunk) => { serverStderr += chunk.toString(); });
  child.stdout.on('data', () => {});

  let health = null;
  for (let i = 0; i < 40; i++) {
    try { health = await get('http://127.0.0.1:' + PORT + '/healthz'); break; }
    catch (error) { await sleep(100); }
  }
  if (!health) {
    child.kill('SIGKILL');
    throw new Error('server did not start' + (serverStderr ? ': ' + serverStderr : ''));
  }

  const starts = [];
  const errors = [];
  let messages = 0;
  let bytes = 0;
  let snapshots = 0;
  let phases = 0;
  let lastPhase = '';
  let live = false;

  function connect(index) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket('ws://127.0.0.1:' + PORT + '/ws');
      const client = {
        ws: ws,
        id: 0,
        seq: 0,
        timer: null,
        name: 'Soak-' + String(index + 1).padStart(2, '0'),
        token: 'soak-token-' + process.pid + '-' + index,
        joined: false
      };
      starts.push(client);
      let opened = false;
      ws.on('open', () => {
        opened = true;
        ws.send(JSON.stringify({ t: 'join', name: client.name, token: client.token }));
        client.timer = setInterval(function () {
          if (!live || ws.readyState !== WebSocket.OPEN) return;
          client.seq += 1;
          const t = Date.now() / 1000;
          ws.send(JSON.stringify({
            t: 'input',
            seq: client.seq,
            thrust: 0.65 + 0.25 * Math.sin(t * 0.7 + index),
            boost: Math.random() < 0.05,
            pitch: Math.sin(t * 1.3 + index) * 0.5,
            yaw: Math.cos(t * 0.9 + index) * 0.55,
            roll: Math.sin(t * 0.5 + index) * 0.3,
            fire: Math.random() < 0.35,
            missile: Math.random() < 0.01
          }));
        }, 33);
      });
      ws.on('message', (raw) => {
        const text = raw.toString();
        bytes += Buffer.byteLength(text);
        messages += 1;
        let msg;
        try { msg = JSON.parse(text); } catch (error) { return; }
        if (msg.t === 'welcome') {
          client.id = msg.id;
          client.joined = true;
          if (msg.phase === 'freeze') ws.send(JSON.stringify({ t: 'ready' }));
        } else if (msg.t === 'phase') {
          phases += 1;
          lastPhase = msg.phase;
          live = msg.phase === 'live';
          if (msg.phase === 'freeze') ws.send(JSON.stringify({ t: 'ready' }));
        } else if (msg.t === 'snap') {
          snapshots += 1;
          lastPhase = msg.phase;
          live = msg.phase === 'live';
        }
      });
      ws.on('error', (error) => {
        errors.push(client.name + ': ' + error.message);
        if (!opened) reject(error);
      });
      ws.on('close', (code) => {
        if (!opened) reject(new Error('closed before open (' + code + ')'));
      });
      setTimeout(() => { if (opened) resolve(client); else reject(new Error('join timeout')); }, 1500);
    });
  }

  const startedAt = Date.now();
  const healthStart = await get('http://127.0.0.1:' + PORT + '/healthz');
  const rssStart = rss(child.pid);

  for (let i = 0; i < CLIENTS; i++) await connect(i);
  await sleep(1200);

  const samples = [];
  const sampleEvery = 10;
  for (let elapsed = 0; elapsed < SECONDS; elapsed += sampleEvery) {
    const wait = Math.min(sampleEvery, SECONDS - elapsed);
    await sleep(wait * 1000);
    const h = await get('http://127.0.0.1:' + PORT + '/healthz');
    h.rssMb = rss(child.pid);
    h.at = elapsed + wait;
    samples.push(h);
    console.log('[' + h.at + 's] phase=' + h.phase + ' players=' + h.players +
      ' humans=' + h.humans + ' bots=' + h.bots + ' alive=' + h.alive +
      ' tick=' + h.tick + ' rss=' + h.rssMb + 'MB');
  }

  const healthEnd = await get('http://127.0.0.1:' + PORT + '/healthz');
  const elapsed = (Date.now() - startedAt) / 1000;
  const tickRate = (healthEnd.tick - healthStart.tick) / elapsed;
  const rssEnd = rss(child.pid);
  const snapPerClient = snapshots / CLIENTS / elapsed;

  for (const client of starts) {
    clearInterval(client.timer);
    try { client.ws.close(); } catch (error) {}
  }
  await sleep(300);
  child.kill('SIGTERM');
  await sleep(500);
  try { fs.unlinkSync(STORE); } catch (error) {}

  const report = {
    clients: CLIENTS,
    seconds: Math.round(elapsed),
    tickRate: Math.round(tickRate * 10) / 10,
    snapshotsPerClient: Math.round(snapPerClient * 10) / 10,
    messages: messages,
    megabytes: Math.round(bytes / 1048576 * 10) / 10,
    phases: phases,
    healthStart: healthStart,
    healthEnd: healthEnd,
    rssStartMb: rssStart,
    rssEndMb: rssEnd,
    rssGrowthMb: rssEnd - rssStart,
    errors: errors,
    serverStderr: serverStderr.slice(0, 2000),
    samples: samples.map((s) => ({ at: s.at, phase: s.phase, players: s.players, alive: s.alive, tick: s.tick, rssMb: s.rssMb }))
  };
  console.log(JSON.stringify(report, null, 2));
  if (errors.length || tickRate < 55 || healthEnd.players !== CLIENTS) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
