'use strict';

const Flight = require('../shared/flight.js');

const OPEN = 1;

function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
function rand(a, b) { return a + Math.random() * (b - a); }

function sanitizeName(value, fallback) {
  let name = typeof value === 'string' ? value : '';
  name = name.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 16);
  return name || fallback;
}

function vec3(x, y, z) { return { x: x, y: y, z: z }; }
function quat(x, y, z, w) { return { x: x, y: y, z: z, w: w }; }

class Room {
  constructor(config, options) {
    this.config = config;
    this.options = options || {};
    this.now = this.options.now || (() => Date.now());
    this.players = new Map();
    this.nextId = 1;
    this.phase = 'idle';
    this.round = 0;
    this.phaseEndsAt = 0;
    this.tickCount = 0;
    this.lastTickAt = 0;
    this.tickAccum = 0;
    this.snapAccum = 0;
    this.timer = null;
    this.flightStats = Flight.makeStats(config.flight);
    this.sendDelayMs = config.netDelayMs || 0;
    this.onPlayerCount = this.options.onPlayerCount || null;
  }

  /* --------------------------------------------------------------- lifecycle */

  start() {
    if (this.timer) return;
    this.lastTickAt = this.now();
    this.tickAccum = 0;
    // Poll at half a tick; the accumulator below absorbs timer jitter and keeps
    // the simulation at exactly tickRate steps per second instead of
    // floor(interval / dt) steps per interval.
    const interval = Math.max(4, Math.round(500 / this.config.tickRate));
    this.timer = setInterval(() => this.advance(), interval);
    if (this.timer.unref) this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  advance() {
    const now = this.now();
    let elapsed = (now - this.lastTickAt) / 1000;
    this.lastTickAt = now;
    if (!isFinite(elapsed) || elapsed < 0) elapsed = 0;
    elapsed = Math.min(elapsed, 0.25); // never simulate more than a short catch-up
    this.tickAccum += elapsed;
    const dt = 1 / this.config.tickRate;
    let steps = 0;
    while (this.tickAccum >= dt && steps < 12) {
      this.step(dt, now);
      this.tickAccum -= dt;
      steps += 1;
    }
    if (this.tickAccum > 0.25) this.tickAccum = 0.1;
  }

  /* One authoritative tick. Tests call this directly with a controlled clock. */
  step(dt, now) {
    if (this.phase === 'idle') return;
    now = now === undefined ? this.now() : now;
    this.tickCount += 1;

    if (this.phase === 'freeze') {
      if (this.config.readySkip && this.allHumansReady()) this.startLive(now, 'all-ready');
      else if (now >= this.phaseEndsAt) this.startLive(now, 'timer');
    }

    if (this.phase === 'live') {
      for (const player of this.players.values()) {
        if (!player.alive || player.spectator) continue;
        // Consume one input per tick. The client sends at the same rate, so
        // this keeps the ack sequence aligned with the movement it predicts.
        const cmd = player.inputQueue.length ? player.inputQueue.shift() : null;
        if (cmd) {
          player.input = cmd.input;
          player.inputSeq = cmd.seq;
        }
        Flight.stepShip(player.state, player.input, dt, this.flightStats);
        this.keepInsideArena(player);
      }
    }

    this.snapAccum += dt;
    const snapInterval = 1 / this.config.snapshotRate;
    if (this.snapAccum >= snapInterval) {
      this.snapAccum %= snapInterval;
      this.broadcastSnapshot(now);
    }
  }

  /* -------------------------------------------------------------- join/leave */

  addPlayer(ws, rawName, token) {
    if (this.players.size >= this.config.maxPlayers) return null;
    const id = this.nextId++;
    const name = sanitizeName(rawName, 'Pilot-' + String(id).padStart(2, '0'));
    const player = {
      id: id,
      token: token || '',
      name: name,
      ws: ws,
      isBot: false,
      connected: true,
      ready: false,
      spectator: false,
      alive: true,
      inputSeq: 0,
      lastQueuedSeq: 0,
      inputQueue: [],
      lastInputAt: 0,
      state: {
        pos: vec3(0, 0, 0),
        quat: quat(0, 0, 0, 1),
        vel: vec3(0, 0, 0),
        speed: 0,
        throttle: 0,
        bank: 0
      },
      input: { thrust: 0, boost: false, pitch: 0, yaw: 0, roll: 0, fire: false, missile: false },
      kills: 0,
      assists: 0,
      damage: 0,
      score: 0,
      wallet: 0,
      upgrades: { speed: 0, damage: 0, recharge: 0, missiles: 0, maxHealth: 0 }
    };

    this.players.set(id, player);

    if (this.phase === 'idle') {
      this.startRound();
    } else if (this.phase === 'freeze') {
      this.spawnPlayer(player);
      this.broadcastPhase();
    } else if (this.phase === 'live') {
      // M1: late joiners spawn immediately. M3 will queue them for the next
      // freeze instead; the client already knows how to spectate.
      this.spawnPlayer(player);
    }

    this.send(player, this.welcomeMessage(player));
    if (this.onPlayerCount) this.onPlayerCount(this.players.size);
    return player;
  }

  removePlayer(id) {
    const player = this.players.get(id);
    if (!player) return;
    this.players.delete(id);
    if (this.onPlayerCount) this.onPlayerCount(this.players.size);
    if (this.players.size === 0) {
      this.phase = 'idle';
      this.phaseEndsAt = 0;
      this.round = 0;
      this.snapAccum = 0;
      return;
    }
    if (this.phase === 'live') {
      // M2 will award the round; M1 just leaves the remaining ships flying.
    }
    this.broadcastPhase();
  }

  /* -------------------------------------------------------------- round flow */

  startRound() {
    this.round += 1;
    this.phase = 'freeze';
    this.phaseEndsAt = this.now() + Math.max(0, this.config.freezeSeconds) * 1000;
    this.snapAccum = 0;
    for (const player of this.players.values()) {
      player.ready = false;
      player.spectator = false;
      player.alive = true;
      player.input = { thrust: 0, boost: false, pitch: 0, yaw: 0, roll: 0, fire: false, missile: false };
      player.inputQueue.length = 0;
      player.lastQueuedSeq = player.inputSeq;
      this.spawnPlayer(player);
    }
    console.log('[room] freeze round=' + this.round + ' players=' + this.players.size + ' seconds=' + this.config.freezeSeconds);
    this.broadcastPhase();
  }

  startLive(now, reason) {
    if (this.phase !== 'freeze') return;
    console.log('[room] live round=' + this.round + ' reason=' + (reason || 'direct') + ' players=' + this.players.size);
    this.phase = 'live';
    this.phaseEndsAt = 0;
    for (const player of this.players.values()) {
      player.input = { thrust: 0, boost: false, pitch: 0, yaw: 0, roll: 0, fire: false, missile: false };
      player.inputQueue.length = 0;
      player.lastQueuedSeq = player.inputSeq;
    }
    this.broadcastPhase(now);
  }

  allHumansReady() {
    let humans = 0;
    for (const player of this.players.values()) {
      if (player.isBot) continue;
      humans += 1;
      if (!player.ready) return false;
    }
    return humans > 0;
  }

  spawnPlayer(player) {
    let best = null;
    let bestDistance = -1;
    for (let attempt = 0; attempt < 32; attempt++) {
      const point = this.randomSpawnPoint();
      let nearest = Infinity;
      for (const other of this.players.values()) {
        if (other === player || !other.alive) continue;
        const dx = other.state.pos.x - point.x;
        const dy = other.state.pos.y - point.y;
        const dz = other.state.pos.z - point.z;
        nearest = Math.min(nearest, Math.sqrt(dx * dx + dy * dy + dz * dz));
      }
      if (nearest > bestDistance) { best = point; bestDistance = nearest; }
      if (nearest >= this.config.spawnMinDistance) break;
    }

    player.state.pos.x = best.x;
    player.state.pos.y = best.y;
    player.state.pos.z = best.z;
    player.state.vel.x = 0;
    player.state.vel.y = 0;
    player.state.vel.z = 0;
    player.state.speed = 0;
    player.state.throttle = 0;
    player.state.bank = 0;
    // Face the arena centre: a ship's nose is -Z, so yaw = atan2(-dx, -dz).
    const yaw = Math.atan2(best.x, best.z);
    const q = Flight.quatFromYaw(yaw);
    player.state.quat.x = q.x;
    player.state.quat.y = q.y;
    player.state.quat.z = q.z;
    player.state.quat.w = q.w;
    player.alive = true;
    player.spectator = false;
    player.ready = false;
  }

  randomSpawnPoint() {
    const radius = this.config.arenaRadius;
    const flatten = this.config.arenaFlatten;
    // Uniform direction on a sphere, then pushed out to ~0.66 of the shell.
    const u = Math.random() * 2 - 1;
    const theta = Math.random() * Math.PI * 2;
    const s = Math.sqrt(Math.max(0, 1 - u * u));
    const r = radius * rand(0.6, 0.72);
    return vec3(Math.cos(theta) * s * r, u * r * flatten, Math.sin(theta) * s * r);
  }

  /* Keep ships inside the ellipsoid. Projecting the normalised position back
   * to length 1 is cheap and stable; the momentum is mostly killed so the
   * player does not immediately drift back out. */
  keepInsideArena(player) {
    const pos = player.state.pos;
    const r = this.config.arenaRadius;
    const ry = r * this.config.arenaFlatten;
    let nx = pos.x / r, ny = pos.y / ry, nz = pos.z / r;
    const d = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (d <= 1) return;
    pos.x /= d; pos.y /= d; pos.z /= d;

    const vel = player.state.vel;
    // Outward normal of the ellipsoid at this point.
    let gx = pos.x / (r * r), gy = pos.y / (ry * ry), gz = pos.z / (r * r);
    const gl = Math.hypot(gx, gy, gz) || 1;
    gx /= gl; gy /= gl; gz /= gl;
    const vn = vel.x * gx + vel.y * gy + vel.z * gz;
    if (vn > 0) {
      vel.x -= gx * vn;
      vel.y -= gy * vn;
      vel.z -= gz * vn;
    }
    player.state.speed *= 0.45;
    player.state.throttle = Math.min(player.state.throttle, 0.5);
  }

  /* ----------------------------------------------------------------- messages */

  handlePlayerMessage(player, msg) {
    if (!player || !player.state || !msg || typeof msg !== 'object') return;
    if (msg.t === 'input') this.handleInput(player, msg);
    else if (msg.t === 'ready') this.handleReady(player);
    else if (msg.t === 'ping') this.send(player, { t: 'pong', c: msg.c, time: this.now() });
  }

  handleInput(player, msg) {
    const seq = Math.floor(Number(msg.seq));
    if (!isFinite(seq) || seq <= player.lastQueuedSeq) return;
    const input = {
      thrust: clamp(Number(msg.thrust) || 0, -1, 1),
      boost: !!msg.boost,
      pitch: clamp(Number(msg.pitch) || 0, -1, 1),
      yaw: clamp(Number(msg.yaw) || 0, -1, 1),
      roll: clamp(Number(msg.roll) || 0, -1, 1),
      fire: !!msg.fire,
      missile: !!msg.missile
    };
    player.inputQueue.push({ seq: seq, input: input });
    if (player.inputQueue.length > 600) player.inputQueue.shift();
    player.lastQueuedSeq = seq;
    player.lastInputAt = this.now();
  }

  handleReady(player) {
    if (this.phase !== 'freeze') return;
    player.ready = true;
    this.broadcastPhase();
    if (this.allHumansReady()) this.startLive(this.now(), 'all-ready');
  }

  welcomeMessage(player) {
    return {
      t: 'welcome',
      protocol: this.config.protocol,
      id: player.id,
      name: player.name,
      token: player.token,
      phase: this.phase,
      round: this.round,
      endsAt: this.phaseEndsAt,
      serverTime: this.now(),
      arena: { radius: this.config.arenaRadius, flatten: this.config.arenaFlatten },
      config: {
        tickRate: this.config.tickRate,
        snapshotRate: this.config.snapshotRate,
        interpolationMs: this.config.interpolationMs,
        freezeSeconds: this.config.freezeSeconds,
        readySkip: this.config.readySkip,
        radarRange: this.config.radarRange,
        maxPlayers: this.config.maxPlayers,
        botFill: this.config.botFill
      },
      you: this.playerWire(player),
      ships: this.otherShipsWire(player),
      ready: this.readyIds()
    };
  }

  playerWire(player) {
    return {
      id: player.id,
      name: player.name,
      pos: [round2(player.state.pos.x), round2(player.state.pos.y), round2(player.state.pos.z)],
      quat: [round4(player.state.quat.x), round4(player.state.quat.y), round4(player.state.quat.z), round4(player.state.quat.w)],
      speed: round2(player.state.speed),
      throttle: round3(player.state.throttle),
      alive: player.alive,
      ack: player.inputSeq,
      ready: player.ready
    };
  }

  otherShipsWire(self) {
    const out = [];
    for (const player of this.players.values()) {
      if (player === self) continue;
      out.push({
        id: player.id,
        name: player.name,
        pos: [round2(player.state.pos.x), round2(player.state.pos.y), round2(player.state.pos.z)],
        quat: [round4(player.state.quat.x), round4(player.state.quat.y), round4(player.state.quat.z), round4(player.state.quat.w)],
        speed: round2(player.state.speed),
        alive: player.alive,
        isBot: player.isBot,
        ready: player.ready
      });
    }
    return out;
  }

  readyIds() {
    const out = [];
    for (const player of this.players.values()) if (player.ready) out.push(player.id);
    return out;
  }

  broadcastSnapshot(now) {
    const time = now === undefined ? this.now() : now;
    const alive = this.aliveCount();
    for (const player of this.players.values()) {
      this.send(player, {
        t: 'snap',
        tick: this.tickCount,
        time: time,
        phase: this.phase,
        round: this.round,
        endsAt: this.phaseEndsAt,
        alive: alive,
        ready: this.readyIds(),
        you: this.playerWire(player),
        ships: this.otherShipsWire(player)
      });
    }
  }

  broadcastPhase(now) {
    const time = now === undefined ? this.now() : now;
    const msg = {
      t: 'phase',
      phase: this.phase,
      round: this.round,
      endsAt: this.phaseEndsAt,
      serverTime: time,
      ready: this.readyIds()
    };
    for (const player of this.players.values()) this.send(player, msg);
  }

  aliveCount() {
    let n = 0;
    for (const player of this.players.values()) if (player.alive && !player.spectator) n += 1;
    return n;
  }

  send(player, msg) {
    const ws = player && player.ws;
    if (!ws || ws.readyState !== OPEN) return;
    const deliver = () => {
      if (!ws || ws.readyState !== OPEN) return;
      try {
        ws.send(JSON.stringify(msg));
      } catch (error) {
        // A broken socket is handled by the index close handler.
      }
    };
    // Optional one-way delay for netcode tests (NET_DELAY_MS). Zero in prod.
    if (this.sendDelayMs > 0) setTimeout(deliver, this.sendDelayMs);
    else deliver();
  }

  health() {
    return {
      ok: true,
      phase: this.phase,
      round: this.round,
      players: this.players.size,
      alive: this.aliveCount(),
      tick: this.tickCount,
      tickRate: this.config.tickRate,
      uptime: process.uptime()
    };
  }
}

function round2(n) { return Math.round(n * 100) / 100; }
function round3(n) { return Math.round(n * 1000) / 1000; }
function round4(n) { return Math.round(n * 10000) / 10000; }

module.exports = { Room, sanitizeName };
