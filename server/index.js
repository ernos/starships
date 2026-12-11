'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');
const { Room } = require('./room');
const { createStore } = require('./store');
const { loadConfig } = require('./config');

const PUBLIC_DIR = path.join(__dirname, 'public');
const MAX_MESSAGE = 4096;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8'
};

function sendJson(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(data),
    'Cache-Control': 'no-store'
  });
  res.end(data);
}

function serveStatic(req, res, pathname) {
  let rel = pathname === '/' ? '/index.html' : pathname;
  try { rel = decodeURIComponent(rel); } catch (error) { res.writeHead(400); res.end('bad path'); return; }
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR + path.sep) && file !== PUBLIC_DIR) {
    res.writeHead(403); res.end('forbidden'); return;
  }
  fs.stat(file, (error, stat) => {
    if (error || !stat.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('not found');
      return;
    }
    const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': stat.size,
      'Cache-Control': 'no-cache'
    });
    fs.createReadStream(file).pipe(res);
  });
}

/* 'multiplayer' when the public dir holds the online shell (with the net
 * transport), 'single-player' when the offline studio build was copied over
 * it, 'missing' when there is no index.html at all. */
function servedClient() {
  try {
    const html = fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8');
    if (html.indexOf('VL_ONLINE_SHELL') >= 0) return 'multiplayer';
    return 'single-player';
  } catch (error) {
    return 'missing';
  }
}

function createApp(overrides) {
  const config = loadConfig(overrides);
  const store = config.noStore ? null : createStore(config.storePath);
  const room = new Room(config, { store });

  const server = http.createServer((req, res) => {
    let url;
    try { url = new URL(req.url, 'http://localhost'); } catch (error) { res.writeHead(400); res.end(); return; }

    if (url.pathname === '/healthz') {
      const health = room.health();
      // Which client is being served from the public dir? The online shell
      // (server/public/index.html) carries the net transport; the offline
      // studio build does not, and a pilot who lands on it cannot join a
      // round. Worth surfacing: it is the difference between "multiplayer is
      // broken" and "the wrong client is deployed".
      health.client = servedClient();
      sendJson(res, 200, health);
      return;
    }
    if (url.pathname === '/state') {
      // Debug-only: full positions would be a wallhack on a public server.
      if (!config.debugState) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('not found');
        return;
      }
      const players = [];
      for (const player of room.players.values()) {
        players.push({
          id: player.id,
          name: player.name,
          pos: [player.state.pos.x, player.state.pos.y, player.state.pos.z],
          quat: [player.state.quat.x, player.state.quat.y, player.state.quat.z, player.state.quat.w],
          speed: player.state.speed,
          throttle: player.state.throttle,
          alive: player.alive,
          ack: player.inputSeq,
          queued: player.inputQueue.length
        });
      }
      sendJson(res, 200, { phase: room.phase, round: room.round, tick: room.tickCount, players });
      return;
    }
    if (url.pathname === '/debug/damage' && req.method === 'POST') {
      if (!config.debugState) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('not found');
        return;
      }
      const victimId = Number(url.searchParams.get('victimId'));
      const byId = Number(url.searchParams.get('byId') || 0);
      const dmgRaw = Number(url.searchParams.get('dmg') || 10);
      const dmg = isFinite(dmgRaw) && dmgRaw > 0 ? dmgRaw : 10;
      const victim = room.players.get(victimId);
      const by = room.players.get(byId);
      if (!victim || !victim.alive) {
        sendJson(res, 400, { ok: false, error: 'no such living victim' });
        return;
      }
      room.damagePlayer(victim, dmg, by ? by.id : 0, victim.state.pos, 'debug', 0);
      sendJson(res, 200, { ok: true, hull: victim.hull });
      return;
    }
    if (url.pathname === '/debug/kill' && req.method === 'POST') {
      if (!config.debugState) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('not found');
        return;
      }
      const victimId = Number(url.searchParams.get('victimId'));
      const killerId = Number(url.searchParams.get('killerId') || 0);
      const victim = room.players.get(victimId);
      const killer = room.players.get(killerId);
      if (!victim || !victim.alive) {
        sendJson(res, 400, { ok: false, error: 'no such living victim' });
        return;
      }
      room.damagePlayer(victim, 9999, killer ? killer.id : 0, victim.state.pos, 'debug', 0);
      sendJson(res, 200, { ok: true, victimId: victim.id, killerId: killer ? killer.id : null });
      return;
    }
    if (url.pathname === '/leaderboard') {
      sendJson(res, 200, {
        allTime: store ? store.leaderboard(20) : [],
        phase: room.phase,
        round: room.round
      });
      return;
    }
    if (url.pathname === '/config') {
      sendJson(res, 200, {
        protocol: config.protocol,
        arena: { radius: config.arenaRadius, flatten: config.arenaFlatten },
        tickRate: config.tickRate,
        snapshotRate: config.snapshotRate,
        interpolationMs: config.interpolationMs,
        freezeSeconds: config.freezeSeconds,
        maxPlayers: config.maxPlayers,
        botFill: config.botFill
      });
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' });
      res.end('method not allowed');
      return;
    }
    serveStatic(req, res, url.pathname);
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE });

  server.on('upgrade', (req, socket, head) => {
    let url;
    try { url = new URL(req.url, 'http://localhost'); } catch (error) { socket.destroy(); return; }
    if (url.pathname !== '/ws') { socket.destroy(); return; }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });

  wss.on('connection', (ws, req) => {
    let player = null;
    let closed = false;
    let joinTimer = setTimeout(() => {
      if (!player) {
        try { ws.send(JSON.stringify({ t: 'error', code: 'join/timeout', message: 'Join timed out' })); } catch (e) {}
        ws.close(4001, 'join timeout');
      }
    }, 5000);

    ws.on('message', (raw) => {
      let msg;
      try { msg = JSON.parse(String(raw)); } catch (error) {
        try { ws.send(JSON.stringify({ t: 'error', code: 'bad/json', message: 'Malformed message' })); } catch (e) {}
        return;
      }
      if (!msg || typeof msg !== 'object') return;

      if (!player) {
        if (msg.t !== 'join') return;
        const playerName = typeof msg.name === 'string' ? msg.name : '';
        const token = typeof msg.token === 'string' ? msg.token : '';
        player = room.addPlayer(ws, playerName, token);
        if (!player) {
          try { ws.send(JSON.stringify({ t: 'error', code: 'room/full', message: 'The room is full' })); } catch (e) {}
          ws.close(4002, 'room full');
          return;
        }
        clearTimeout(joinTimer);
        return;
      }

      if (config.netDelayMs > 0) {
        const target = player;
        setTimeout(() => {
          if (target && target.ws && target.ws.readyState === 1 && room.players.has(target.id)) {
            room.handlePlayerMessage(target, msg);
          }
        }, config.netDelayMs);
      } else {
        room.handlePlayerMessage(player, msg);
      }
    });

    ws.on('close', () => {
      closed = true;
      clearTimeout(joinTimer);
      if (player) room.removePlayer(player.id);
      player = null;
    });

    ws.on('error', () => {
      if (!closed) {
        try { ws.close(); } catch (e) {}
      }
    });
  });

  function listen(port, host, callback) {
    return server.listen(port, host, () => {
      room.start();
      if (callback) callback(server.address());
    });
  }

  function close(callback) {
    room.stop();
    if (store) store.close();
    for (const client of wss.clients) {
      try { client.close(1001, 'server closing'); } catch (e) {}
    }
    wss.close(() => server.close(callback));
  }

  return { server, wss, room, config, store, listen, close };
}

if (require.main === module) {
  const config = loadConfig();
  const app = createApp(config);
  app.listen(config.port, config.host, (address) => {
    console.log('[void-lance] listening on http://' + address.address + ':' + address.port);
    console.log('[void-lance] phase=' + app.room.phase + ' tick=' + config.tickRate + 'Hz snap=' + config.snapshotRate + 'Hz');
  });
  process.on('SIGTERM', () => app.close(() => process.exit(0)));
  process.on('SIGINT', () => app.close(() => process.exit(0)));
}

module.exports = { createApp, servedClient };
