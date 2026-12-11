'use strict';

const Flight = require('../shared/flight.js');
const Bots = require('./bots');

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
    this.bolts = [];
    this.missiles = [];
    this.nextShotId = 1;
    this.winnerId = null;
    this.winnerName = '';
    this.draw = false;
    this.roundStartedWith = 0;
    this.profiles = new Map();
    this.botSerial = 0;
    this.store = this.options.store || null;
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
        if (player.isBot) {
          Bots.think(this, player, dt, now);
        } else {
          // Consume one input per tick. The client sends at the same rate, so
          // this keeps the ack sequence aligned with the movement it predicts.
          const cmd = player.inputQueue.length ? player.inputQueue.shift() : null;
          if (cmd) {
            player.input = cmd.input;
            player.inputSeq = cmd.seq;
          }
        }
        Flight.stepShip(player.state, player.input, dt, this.flightStatsFor(player));
        this.keepInsideArena(player);

        player.fireCd = Math.max(0, player.fireCd - dt);
        player.missileCd = Math.max(0, player.missileCd - dt);
        player.energy = Math.min(this.config.energyMax, player.energy + this.energyRegenFor(player) * dt);
        this.updateLock(player, dt);
        if (player.input.fire) this.fireLaser(player);
        if (player.input.missile) this.fireMissile(player);
      }
      this.stepProjectiles(dt);
      this.updateSuddenDeath(now);
      this.checkRoundEnd(now);
    } else if (this.phase === 'round_over') {
      if (now >= this.phaseEndsAt) this.startRound();
    }

    this.snapAccum += dt;
    const snapInterval = 1 / this.config.snapshotRate;
    if (this.snapAccum >= snapInterval) {
      this.snapAccum %= snapInterval;
      this.broadcastSnapshot(now);
    }
  }

  /* -------------------------------------------------------------- join/leave */

  makePlayer(id, name, ws, token, profile, isBot) {
    const upgrades = profile && profile.upgrades
      ? Object.assign({ speed: 0, damage: 0, recharge: 0, missiles: 0, maxHealth: 0 }, profile.upgrades)
      : { speed: 0, damage: 0, recharge: 0, missiles: 0, maxHealth: 0 };
    return {
      id: id,
      token: token || '',
      name: name,
      ws: ws,
      isBot: !!isBot,
      takeover: false,
      ai: null,
      connected: true,
      ready: false,
      spectator: false,
      queued: false,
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
      hull: 0,
      maxHull: this.config.hull,
      maxMissiles: this.config.missileMax,
      energy: this.config.energyMax,
      missiles: this.config.missileMax,
      fireCd: 0,
      missileCd: 0,
      muzzle: 0,
      lockTargetId: null,
      lockProgress: 0,
      lockState: 'idle',
      kills: 0,
      assists: 0,
      deaths: 0,
      damage: 0,
      score: 0,
      lastDamagerId: 0,
      lastDamageAt: 0,
      damagers: Object.create(null),
      deathCause: '',
      wallet: profile && typeof profile.wallet === 'number' ? profile.wallet : this.config.startingCredits,
      wins: profile && typeof profile.wins === 'number' ? profile.wins : 0,
      upgrades: upgrades
    };

  }

  profileFor(token) {
    if (!token) return null;
    if (this.store) return this.store.getProfile(token);
    return this.profiles.get(token) || null;
  }

  persistProfile(player) {
    if (!player || !player.token) return;
    const patch = {
      name: player.name,
      wallet: player.wallet,
      upgrades: Object.assign({}, player.upgrades),
      wins: player.wins
    };
    if (this.store) this.store.saveProfile(player.token, patch);
    else this.profiles.set(player.token, patch);
  }

  allTimeWire() {
    return this.store ? this.store.leaderboard(10) : [];
  }

  humanCount() {
    let n = 0;
    for (const player of this.players.values()) if (!player.isBot && player.connected) n += 1;
    return n;
  }

  botCount() {
    let n = 0;
    for (const player of this.players.values()) if (player.isBot) n += 1;
    return n;
  }

  addBot() {
    if (this.players.size >= this.config.maxPlayers) return null;
    const id = this.nextId++;
    const name = Bots.BOT_NAMES[this.botSerial % Bots.BOT_NAMES.length];
    this.botSerial += 1;
    const wallet = this.config.startingCredits + Math.max(0, (this.round - 1) * 80);
    const bot = this.makePlayer(id, name, null, '', {
      wallet: wallet,
      upgrades: { speed: 0, damage: 0, recharge: 0, missiles: 0, maxHealth: 0 },
      wins: 0
    }, true);
    bot.connected = true;
    this.players.set(id, bot);
    return bot;
  }

  removeBot(id) {
    const bot = this.players.get(id);
    if (!bot || !bot.isBot) return false;
    this.players.delete(id);
    if (this.onPlayerCount) this.onPlayerCount(this.players.size);
    return true;
  }

  fillBots() {
    const humans = this.humanCount();
    if (humans === 0) {
      for (const player of [...this.players.values()]) {
        if (player.isBot) this.players.delete(player.id);
      }
      return;
    }
    const targetTotal = Math.min(this.config.maxPlayers, Math.max(humans, this.config.botFill));
    const targetBots = Math.max(0, targetTotal - humans);
    let bots = this.botCount();
    while (bots > targetBots) {
      let victim = null;
      for (const player of this.players.values()) {
        if (!player.isBot) continue;
        if (!victim || (!player.takeover && victim.takeover)) victim = player;
      }
      if (!victim || !this.removeBot(victim.id)) break;
      bots -= 1;
    }
    while (bots < targetBots && this.players.size < this.config.maxPlayers) {
      if (!this.addBot()) break;
      bots += 1;
    }
  }

  /* Called when a human joins during freeze: trim/add bots without touching
   * the current round's spawn state more than needed. */
  balanceBots() {
    if (this.phase !== 'freeze') return;
    const before = new Set(this.players.keys());
    this.fillBots();
    for (const player of this.players.values()) {
      if (!before.has(player.id)) {
        this.spawnPlayer(player);
        Bots.spend(this, player);
      }
    }
    this.roundStartedWith = this.players.size;
  }

  abortIfNoHumans() {
    if (this.humanCount() > 0) return false;
    this.players.clear();
    this.phase = 'idle';
    this.phaseEndsAt = 0;
    this.round = 0;
    this.bolts.length = 0;
    this.missiles.length = 0;
    this.winnerId = null;
    this.winnerName = '';
    this.draw = false;
    return true;
  }

  addPlayer(ws, rawName, token) {
    if (token) {
      for (const player of this.players.values()) {
        if (!player.takeover || player.token !== token) continue;
        if (!player.alive) {
          this.players.delete(player.id);
          break;
        }
        player.ws = ws;
        player.isBot = false;
        player.takeover = false;
        player.connected = true;
        if (rawName) player.name = sanitizeName(rawName, player.name);
        this.send(player, this.welcomeMessage(player));
        return player;
      }
    }
    if (this.players.size >= this.config.maxPlayers) {
      let disposable = null;
      for (const player of this.players.values()) {
        if (player.isBot && !player.takeover) { disposable = player; break; }
      }
      if (!disposable) return null;
      this.removeBot(disposable.id);
    }
    const id = this.nextId++;
    const name = sanitizeName(rawName, 'Pilot-' + String(id).padStart(2, '0'));
    const profile = this.profileFor(token);
    const player = this.makePlayer(id, name, ws, token, profile, false);
    this.players.set(id, player);
    if (token) this.persistProfile(player);

    if (this.phase === 'idle') {
      this.startRound();
    } else if (this.phase === 'freeze') {
      this.spawnPlayer(player);
      this.balanceBots();
      this.broadcastPhase();
    } else if (this.phase === 'live' || this.phase === 'round_over') {
      // Joining mid-round would either drop a fresh ship into a fight it never
      // entered or let it inflate the alive count. Queue it until the next
      // freeze; until then it watches (spectates) and can cycle targets.
      this.queuePlayer(player);
    }

    this.send(player, this.welcomeMessage(player));
    if (this.onPlayerCount) this.onPlayerCount(this.players.size);
    return player;
  }

  removePlayer(id) {
    const player = this.players.get(id);
    if (!player) return;
    this.persistProfile(player);

    // A live human ship is handed to the bot controller instead of vanishing.
    // The token is kept so a reconnect can resume the same ship.
    if (!player.isBot && this.phase === 'live' && player.alive) {
      player.isBot = true;
      player.takeover = true;
      player.ws = null;
      player.connected = true;
      if (this.abortIfNoHumans()) return;
      return;
    }

    this.players.delete(id);
    if (this.onPlayerCount) this.onPlayerCount(this.players.size);
    if (this.abortIfNoHumans()) return;
    if (this.phase === 'freeze') this.balanceBots();
    if (this.phase === 'live') this.checkRoundEnd(this.now());
  }

  /* -------------------------------------------------------------- round flow */

  startRound() {
    if (this.players.size === 0) {
      this.phase = 'idle';
      this.phaseEndsAt = 0;
      this.round = 0;
      return;
    }
    this.round += 1;
    this.phase = 'freeze';
    this.phaseEndsAt = this.now() + Math.max(0, this.config.freezeSeconds) * 1000;
    this.snapAccum = 0;
    this.bolts.length = 0;
    this.missiles.length = 0;
    this.winnerId = null;
    this.winnerName = '';
    this.draw = false;
    this.fillBots();
    this.roundStartedWith = this.players.size;
    for (const player of this.players.values()) {
      player.ready = false;
      player.spectator = false;
      player.queued = false;
      player.alive = true;
      player.kills = 0;
      player.deaths = 0;
      player.damage = 0;
      player.score = 0;
      player.input = { thrust: 0, boost: false, pitch: 0, yaw: 0, roll: 0, fire: false, missile: false };
      player.inputQueue.length = 0;
      player.lastQueuedSeq = player.inputSeq;
      this.spawnPlayer(player);
    }
    for (const player of this.players.values()) {
      if (player.isBot) Bots.spend(this, player);
    }
    console.log('[room] freeze round=' + this.round + ' players=' + this.players.size + ' seconds=' + this.config.freezeSeconds);
    this.broadcastPhase();
  }

  startLive(now, reason) {
    if (this.phase !== 'freeze') return;
    console.log('[room] live round=' + this.round + ' reason=' + (reason || 'direct') + ' players=' + this.players.size);
    this.phase = 'live';
    this.phaseEndsAt = 0;
    this.liveStartedAt = now === undefined ? this.now() : now;
    this.sudden = false;
    for (const player of this.players.values()) {
      player.input = { thrust: 0, boost: false, pitch: 0, yaw: 0, roll: 0, fire: false, missile: false };
      player.inputQueue.length = 0;
      player.lastQueuedSeq = player.inputSeq;
      player.fireCd = 0;
      player.missileCd = 0;
      player.lockTargetId = null;
      player.lockProgress = 0;
      player.lockState = 'idle';
    }
    this.broadcastPhase(now);
  }

  startRoundOver(winner, now) {
    if (this.phase === 'round_over' || this.phase === 'idle') return;
    if (now === undefined) now = this.now();
    this.phase = 'round_over';
    this.phaseEndsAt = now + Math.max(0.1, this.config.roundOverSeconds) * 1000;
    this.winnerId = winner ? winner.id : null;
    this.winnerName = winner ? winner.name : '';
    this.draw = !winner;
    if (winner) winner.wins += 1;
    this.bolts.length = 0;
    this.missiles.length = 0;
    for (const player of this.players.values()) {
      player.input = { thrust: 0, boost: false, pitch: 0, yaw: 0, roll: 0, fire: false, missile: false };
      player.inputQueue.length = 0;
      if (this.store && player.token) {
        this.store.recordRound(player.token, {
          score: player.score,
          kills: player.kills,
          deaths: player.deaths,
          assists: player.assists,
          damage: player.damage,
          won: winner === player
        });
        this.persistProfile(player);
      }
    }
    console.log('[room] round_over round=' + this.round + ' winner=' + (winner ? winner.name : 'draw'));
    this.broadcastPhase(now);
  }

  /* A round where nobody can finish the fight would otherwise run forever.
   * After `suddenDeathAt` seconds of LIVE the arena contracts, damage doubles
   * and a hard deadline ends the round on the score leader. */
  updateSuddenDeath(now) {
    const start = this.liveStartedAt || 0;
    const at = (this.config.suddenDeathAt || 0) * 1000;
    const duration = (this.config.suddenDeathSeconds || 0) * 1000;
    if (!start || at <= 0) return;
    const elapsed = (now === undefined ? this.now() : now) - start;
    if (elapsed >= at && !this.sudden) {
      this.sudden = true;
      console.log('[room] sudden death round=' + this.round);
      this.broadcastEvent({ kind: 'sudden', round: this.round, deadIn: duration / 1000 });
      this.broadcastPhase(now);
    }
    if (this.sudden && duration > 0 && elapsed >= at + duration) {
      let leader = null;
      for (const player of this.players.values()) {
        if (player.spectator) continue;
        if (!leader || player.score > leader.score) leader = player;
      }
      this.startRoundOver(leader, now);
    }
  }

  suddenProgress(now) {
    if (!this.sudden) return 0;
    const start = this.liveStartedAt || 0;
    const at = (this.config.suddenDeathAt || 0) * 1000;
    const duration = (this.config.suddenDeathSeconds || 0) * 1000;
    if (!start || duration <= 0) return 0;
    const elapsed = (now === undefined ? this.now() : now) - start - at;
    return clamp(elapsed / duration, 0, 1);
  }

  /* The boundary contracts during sudden death, from the full arena down to
   * 55% so ships are forced into range. */
  arenaRadiusNow(now) {
    const base = this.config.arenaRadius;
    const p = this.suddenProgress(now);
    return p <= 0 ? base : base * (1 - 0.45 * p);
  }

  checkRoundEnd(now) {
    if (this.phase !== 'live' || this.roundStartedWith < 2) return;
    const alive = [];
    for (const player of this.players.values()) {
      if (player.alive && !player.spectator) alive.push(player);
    }
    if (alive.length <= 1) this.startRoundOver(alive[0] || null, now === undefined ? this.now() : now);
  }

  allHumansReady() {
    let humans = 0;
    for (const player of this.players.values()) {
      if (player.isBot) continue;
      if (player.queued) continue; // they only join the next freeze
      humans += 1;
      if (!player.ready) return false;
    }
    return humans > 0;
  }

  /* A queued ship has no presence in the world: it is not alive, cannot be
   * targeted and does not count toward the round. It is promoted in the next
   * freeze, where startRound resets everyone. */
  queuePlayer(player) {
    player.queued = true;
    player.alive = false;
    player.hull = 0;
    player.ready = false;
    player.input = { thrust: 0, boost: false, pitch: 0, yaw: 0, roll: 0, fire: false, missile: false };
    player.inputQueue.length = 0;
    player.lastQueuedSeq = player.inputSeq;
    player.state.pos = vec3(0, 0, 0);
    player.state.vel = vec3(0, 0, 0);
    player.state.speed = 0;
  }

  queuedCount() {
    let n = 0;
    for (const player of this.players.values()) if (player.queued) n += 1;
    return n;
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
    player.maxHull = this.maxHullFor(player);
    player.hull = player.maxHull;
    player.maxMissiles = this.maxMissilesFor(player);
    player.energy = this.config.energyMax;
    player.missiles = player.maxMissiles;
    player.damagers = Object.create(null);
    player.fireCd = 0;
    player.missileCd = 0;
    player.muzzle = 0;
    player.lockTargetId = null;
    player.lockProgress = 0;
    player.lockState = 'idle';
    player.lastDamagerId = 0;
    player.lastDamageAt = 0;
    player.deathCause = '';
  }

  maxHullFor(player) {
    return this.config.hull + (player.upgrades.maxHealth || 0) * this.config.maxHullStep;
  }

  maxMissilesFor(player) {
    return this.config.missileMax + (player.upgrades.missiles || 0);
  }

  dockPrice(base, step, rank) {
    return Math.round(base + step * rank);
  }

  shopItems(player) {
    const d = this.config.dock;
    const wallet = player.wallet;
    const make = (id, name, desc, base, step, max, rank) => {
      const price = this.dockPrice(base, step, rank);
      const maxed = rank >= max;
      return {
        id: id, name: name, desc: desc, rank: rank, max: max,
        price: maxed ? 0 : price,
        affordable: !maxed && wallet >= price,
        maxed: maxed
      };
    };
    return [
      make('speed', 'ENGINE TUNE',
        '+' + Math.round(d.speedStep * 100) + '% speed and afterburner',
        d.speedCost, d.speedCostStep, d.speedMax, player.upgrades.speed || 0),
      make('damage', 'GUN DAMAGE',
        '+' + Math.round(d.damageStep * 100) + '% laser damage',
        d.damageCost, d.damageCostStep, d.damageMax, player.upgrades.damage || 0),
      make('recharge', 'GUN RECHARGE',
        '+' + Math.round(d.rechargeStep * 100) + '% fire rate and energy regen',
        d.rechargeCost, d.rechargeCostStep, d.rechargeMax, player.upgrades.recharge || 0),
      make('missiles', 'MISSILE BAYS',
        '+1 maximum missile',
        d.missileCost, d.missileCostStep, d.missileMax, player.upgrades.missiles || 0),
      make('maxHealth', 'MAX HULL',
        '+' + this.config.maxHullStep + ' maximum hull',
        d.maxHealthCost, d.maxHealthCostStep, d.maxHealthMax, player.upgrades.maxHealth || 0)
    ];
  }

  shopWire(player) {
    return {
      wallet: player.wallet,
      maxHull: this.maxHullFor(player),
      maxMissiles: this.maxMissilesFor(player),
      items: this.shopItems(player)
    };
  }

  handleBuy(player, itemId) {
    if (this.phase !== 'freeze') {
      this.send(player, { t: 'shop', shop: this.shopWire(player), error: 'Refits are only available during freeze' });
      return;
    }
    if (!player.alive) return;
    const id = String(itemId || '');
    const entry = this.shopItems(player).find((item) => item.id === id);
    if (!entry) {
      this.send(player, { t: 'shop', shop: this.shopWire(player), error: 'Unknown refit' });
      return;
    }
    if (entry.maxed) {
      this.send(player, { t: 'shop', shop: this.shopWire(player), error: 'Already maxed' });
      return;
    }
    if (player.wallet < entry.price) {
      this.send(player, { t: 'shop', shop: this.shopWire(player), error: 'Not enough credits' });
      return;
    }
    player.wallet -= entry.price;
    player.upgrades[id] = (player.upgrades[id] || 0) + 1;
    if (id === 'maxHealth') {
      player.maxHull = this.maxHullFor(player);
      player.hull = player.maxHull;
    } else if (id === 'missiles') {
      player.maxMissiles = this.maxMissilesFor(player);
      player.missiles = player.maxMissiles;
    }
    this.persistProfile(player);
    this.send(player, { t: 'shop', shop: this.shopWire(player) });
  }

  flightStatsFor(player) {
    const mult = 1 + (player.upgrades.speed || 0) * this.config.dock.speedStep;
    return {
      cruise: this.config.flight.playerSpeed * mult,
      boost: this.config.flight.boostSpeed * mult,
      maxThrottle: 1.25,
      throttleRate: this.config.flight.throttleRate,
      yawRate: this.config.flight.yawRate,
      pitchRate: this.config.flight.pitchRate
    };
  }

  gunIntervalFor(player) {
    const step = this.config.dock.rechargeStep;
    return Math.max(0.03, this.config.fireInterval * Math.pow(1 - step, player.upgrades.recharge || 0));
  }

  energyRegenFor(player) {
    return this.config.energyRegen * (1 + (player.upgrades.recharge || 0) * this.config.dock.rechargeStep);
  }

  suddenDamageScale() {
    return this.sudden ? 2 : 1;
  }

  laserDamageFor(player) {
    return this.config.laserDamage * (1 + (player.upgrades.damage || 0) * this.config.dock.damageStep) * this.suddenDamageScale();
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
    const r = this.arenaRadiusNow();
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

  /* --------------------------------------------------------------- combat */

  forwardOf(player, out) {
    Flight.rotateVector(out, 0, 0, -1, player.state.quat);
    return out;
  }

  rightOf(player, out) {
    Flight.rotateVector(out, 1, 0, 0, player.state.quat);
    return out;
  }

  aimDot(player, target) {
    const fwd = this.forwardOf(player, { x: 0, y: 0, z: 0 });
    const dx = target.state.pos.x - player.state.pos.x;
    const dy = target.state.pos.y - player.state.pos.y;
    const dz = target.state.pos.z - player.state.pos.z;
    const d = Math.hypot(dx, dy, dz);
    if (d < 1e-6) return 1;
    return (dx * fwd.x + dy * fwd.y + dz * fwd.z) / d;
  }

  updateLock(player, dt) {
    const acq = Math.cos(this.config.lockCone * Math.PI / 180);
    const keep = Math.cos(this.config.lockKeepCone * Math.PI / 180);
    let target = player.lockTargetId ? this.players.get(player.lockTargetId) : null;
    let dot = -1;

    if (target) {
      if (!target.alive || target.spectator || target === player) {
        target = null;
      } else {
        const dx = target.state.pos.x - player.state.pos.x;
        const dy = target.state.pos.y - player.state.pos.y;
        const dz = target.state.pos.z - player.state.pos.z;
        const dist = Math.hypot(dx, dy, dz);
        dot = this.aimDot(player, target);
        if (dist > 480 || dot < keep) target = null;
      }
    }

    if (!target) {
      player.lockTargetId = null;
      player.lockProgress = 0;
      player.lockState = 'idle';
      // Acquire a fresh target close to the nose.
      let best = null;
      let bestScore = Infinity;
      for (const other of this.players.values()) {
        if (other === player || !other.alive || other.spectator) continue;
        const dx = other.state.pos.x - player.state.pos.x;
        const dy = other.state.pos.y - player.state.pos.y;
        const dz = other.state.pos.z - player.state.pos.z;
        const dist = Math.hypot(dx, dy, dz);
        if (dist > 480) continue;
        const d = this.aimDot(player, other);
        if (d < acq) continue;
        const score = (1 - d) * 120 + dist * 0.02;
        if (score < bestScore) { bestScore = score; best = other; }
      }
      if (best) {
        target = best;
        dot = this.aimDot(player, best);
        player.lockTargetId = best.id;
        player.lockProgress = 0;
        player.lockState = 'tracking';
      }
    }

    if (!target) return;
    if (dot > acq) {
      if (player.lockState !== 'locked') {
        player.lockProgress = Math.min(1, player.lockProgress + dt / Math.max(0.3, this.config.lockTime));
        player.lockState = player.lockProgress >= 1 ? 'locked' : 'tracking';
      }
    } else if (dot > keep) {
      player.lockProgress = Math.max(0, player.lockProgress - dt * (player.lockState === 'locked' ? 0.45 : 0.7));
      if (player.lockProgress <= 0) {
        player.lockTargetId = null;
        player.lockState = 'idle';
      }
    } else {
      player.lockProgress -= dt * 1.6;
      if (player.lockProgress <= 0) {
        player.lockProgress = 0;
        player.lockTargetId = null;
        player.lockState = 'idle';
      }
    }
  }

  fireLaser(player) {
    if (player.fireCd > 0 || player.energy < this.config.energyCost) return;
    player.energy -= this.config.energyCost;
    player.fireCd = this.gunIntervalFor(player);
    player.muzzle = (player.muzzle + 1) % 2;

    const fwd = this.forwardOf(player, { x: 0, y: 0, z: 0 });
    const right = this.rightOf(player, { x: 0, y: 0, z: 0 });
    const side = player.muzzle === 0 ? -1 : 1;
    const origin = {
      x: player.state.pos.x + fwd.x * 2.4 + right.x * side * 1.0,
      y: player.state.pos.y + fwd.y * 2.4 + right.y * side * 1.0,
      z: player.state.pos.z + fwd.z * 2.4 + right.z * side * 1.0
    };
    let dir = { x: fwd.x, y: fwd.y, z: fwd.z };

    // Gentle convergence toward the locked target, matching the offline gun.
    const lock = player.lockTargetId ? this.players.get(player.lockTargetId) : null;
    if (lock && lock.alive) {
      const tx = lock.state.pos.x - origin.x;
      const ty = lock.state.pos.y - origin.y;
      const tz = lock.state.pos.z - origin.z;
      const len = Math.hypot(tx, ty, tz) || 1;
      const nx = tx / len, ny = ty / len, nz = tz / len;
      if (nx * fwd.x + ny * fwd.y + nz * fwd.z > 0.9) {
        dir = { x: fwd.x * 0.5 + nx * 0.5, y: fwd.y * 0.5 + ny * 0.5, z: fwd.z * 0.5 + nz * 0.5 };
        const dl = Math.hypot(dir.x, dir.y, dir.z) || 1;
        dir.x /= dl; dir.y /= dl; dir.z /= dl;
      }
    }

    const id = this.nextShotId++;
    this.bolts.push({
      id: id,
      ownerId: player.id,
      pos: origin,
      vel: { x: dir.x * this.config.boltSpeed, y: dir.y * this.config.boltSpeed, z: dir.z * this.config.boltSpeed },
      life: this.config.boltLife,
      dmg: this.laserDamageFor(player)
    });
    this.broadcastEvent({
      kind: 'shot', weapon: 'laser', id: id, ownerId: player.id,
      pos: [origin.x, origin.y, origin.z], dir: [dir.x, dir.y, dir.z],
      speed: this.config.boltSpeed
    });
  }

  fireMissile(player) {
    // Missile is an edge-triggered action: consume the intent even when the
    // shot is rejected, otherwise the last input would repeat every tick.
    if (player.input.missile) player.input.missile = false;
    if (player.missileCd > 0 || player.missiles <= 0 || player.lockState !== 'locked') return;
    const target = player.lockTargetId ? this.players.get(player.lockTargetId) : null;
    if (!target || !target.alive) return;
    player.missiles -= 1;
    player.missileCd = 0.28;

    const fwd = this.forwardOf(player, { x: 0, y: 0, z: 0 });
    const origin = {
      x: player.state.pos.x - fwd.x * 1.2,
      y: player.state.pos.y - fwd.y * 1.2,
      z: player.state.pos.z - fwd.z * 1.2
    };
    const id = this.nextShotId++;
    this.missiles.push({
      id: id,
      ownerId: player.id,
      targetId: target.id,
      pos: origin,
      vel: { x: fwd.x * this.config.missileSpeed, y: fwd.y * this.config.missileSpeed, z: fwd.z * this.config.missileSpeed },
      speed: this.config.missileSpeed,
      turn: this.config.missileTurn,
      life: this.config.missileLife,
      dmg: this.config.missileDamage * this.suddenDamageScale()
    });
    this.broadcastEvent({
      kind: 'shot', weapon: 'missile', id: id, ownerId: player.id,
      targetId: target.id, pos: [origin.x, origin.y, origin.z],
      dir: [fwd.x, fwd.y, fwd.z], speed: this.config.missileSpeed
    });
  }

  stepProjectiles(dt) {
    for (let i = this.bolts.length - 1; i >= 0; i--) {
      const b = this.bolts[i];
      const px = b.pos.x, py = b.pos.y, pz = b.pos.z;
      b.pos.x += b.vel.x * dt;
      b.pos.y += b.vel.y * dt;
      b.pos.z += b.vel.z * dt;
      b.life -= dt;
      if (b.life <= 0) { this.bolts.splice(i, 1); continue; }

      let hit = null;
      for (const target of this.players.values()) {
        if (!target.alive || target.spectator || target.id === b.ownerId) continue;
        if (segmentSphere(px, py, pz, b.pos.x, b.pos.y, b.pos.z,
          target.state.pos.x, target.state.pos.y, target.state.pos.z, 2.6)) {
          hit = target;
          break;
        }
      }
      if (hit) {
        this.bolts.splice(i, 1);
        this.damagePlayer(hit, b.dmg, b.ownerId, b.pos, 'laser', b.id);
      }
    }

    for (let i = this.missiles.length - 1; i >= 0; i--) {
      const m = this.missiles[i];
      const target = this.players.get(m.targetId);
      if (target && target.alive) {
        const dx = target.state.pos.x - m.pos.x;
        const dy = target.state.pos.y - m.pos.y;
        const dz = target.state.pos.z - m.pos.z;
        const dist = Math.hypot(dx, dy, dz);
        if (dist > 1e-4) {
          const speed = Math.hypot(m.vel.x, m.vel.y, m.vel.z) || m.speed;
          let vx = m.vel.x / speed, vy = m.vel.y / speed, vz = m.vel.z / speed;
          const desiredX = dx / dist, desiredY = dy / dist, desiredZ = dz / dist;
          const dot = clamp(vx * desiredX + vy * desiredY + vz * desiredZ, -1, 1);
          const angle = Math.acos(dot);
          const maxTurn = m.turn * dt;
          if (angle > 1e-4) {
            const t = Math.min(1, maxTurn / angle);
            vx += (desiredX - vx) * t;
            vy += (desiredY - vy) * t;
            vz += (desiredZ - vz) * t;
            const vl = Math.hypot(vx, vy, vz) || 1;
            vx /= vl; vy /= vl; vz /= vl;
          }
          m.vel.x = vx * speed;
          m.vel.y = vy * speed;
          m.vel.z = vz * speed;
        }
      }

      m.pos.x += m.vel.x * dt;
      m.pos.y += m.vel.y * dt;
      m.pos.z += m.vel.z * dt;
      m.life -= dt;

      let hit = null;
      if (target && target.alive) {
        const dx = target.state.pos.x - m.pos.x;
        const dy = target.state.pos.y - m.pos.y;
        const dz = target.state.pos.z - m.pos.z;
        if (dx * dx + dy * dy + dz * dz < 4.2 * 4.2) hit = target;
      }
      if (hit) {
        this.missiles.splice(i, 1);
        this.damagePlayer(hit, m.dmg, m.ownerId, m.pos, 'missile', m.id);
      } else if (m.life <= 0) {
        this.missiles.splice(i, 1);
      }
    }
  }

  damagePlayer(target, dmg, byId, at, weapon, shotId) {
    if (!target.alive) return;
    target.hull = Math.max(0, target.hull - dmg);
    target.lastDamagerId = byId;
    target.lastDamageAt = this.now();
    if (byId) target.damagers[byId] = this.now();
    const killer = this.players.get(byId);
    if (killer && killer !== target) killer.damage += dmg;
    this.broadcastEvent({
      kind: 'hit', targetId: target.id, byId: byId, dmg: dmg,
      hull: target.hull, at: [at.x, at.y, at.z], weapon: weapon, shotId: shotId
    });
    if (target.hull <= 0) this.killPlayer(target, byId, at);
  }

  killPlayer(victim, killerId, at) {
    if (!victim.alive) return;

    // The leader bounty is decided before the victim leaves the alive set.
    let leader = null, topScore = 0;
    for (const player of this.players.values()) {
      if (player.alive && player.score > topScore) { topScore = player.score; leader = player; }
    }
    const bounty = leader === victim && topScore > 0 ? this.config.leaderBounty : 0;

    victim.alive = false;
    victim.hull = 0;
    victim.deaths += 1;
    victim.lockTargetId = null;
    victim.lockProgress = 0;
    victim.lockState = 'idle';
    const killer = this.players.get(killerId);
    victim.deathCause = killer && killer !== victim ? killer.name : 'THE VOID';
    let reward = 0;
    if (killer && killer !== victim) {
      killer.kills += 1;
      killer.score += this.config.killScore;
      reward = this.config.killReward + bounty;
      killer.wallet = Math.min(this.config.walletCap, killer.wallet + reward);
    }

    const assistIds = [];
    const now = this.now();
    for (const key in victim.damagers) {
      const id = Number(key);
      if (id === killerId) continue;
      if (now - victim.damagers[key] > 6000) continue;
      const assister = this.players.get(id);
      if (!assister || assister === victim) continue;
      assister.assists += 1;
      assister.score += this.config.assistScore;
      assister.wallet = Math.min(this.config.walletCap, assister.wallet + this.config.assistReward);
      assistIds.push(id);
    }
    victim.damagers = Object.create(null);
    if (killer && killer.token) this.persistProfile(killer);
    for (const id of assistIds) {
      const assister = this.players.get(id);
      if (assister && assister.token) this.persistProfile(assister);
    }

    this.broadcastEvent({
      kind: 'kill',
      killerId: killer ? killer.id : null,
      victimId: victim.id,
      killerName: killer ? killer.name : '',
      victimName: victim.name,
      killerBot: !!(killer && killer.isBot),
      victimBot: !!victim.isBot,
      at: [victim.state.pos.x, victim.state.pos.y, victim.state.pos.z],
      score: killer ? killer.score : 0,
      reward: reward,
      bounty: bounty,
      wallet: killer ? killer.wallet : 0,
      assists: assistIds
    });
  }

  broadcastEvent(msg) {
    msg.t = 'event';
    for (const player of this.players.values()) this.send(player, msg);
  }

  /* ----------------------------------------------------------------- messages */

  handlePlayerMessage(player, msg) {
    if (!player || !player.state || !msg || typeof msg !== 'object') return;
    if (msg.t === 'input') this.handleInput(player, msg);
    else if (msg.t === 'ready') this.handleReady(player);
    else if (msg.t === 'buy') this.handleBuy(player, msg.item);
    else if (msg.t === 'rename') this.handleRename(player, msg);
    else if (msg.t === 'ping') this.send(player, { t: 'pong', c: msg.c, time: this.now() });
  }

  /* A pilot picked a new callsign in the settings panel. The name is
   * sanitised exactly like at join time; an empty name falls back to the
   * default callsign, and the change is broadcast so every client shows it on
   * the leaderboard and on the nameplate right away. */
  handleRename(player, msg) {
    if (!player) return;
    const fallback = 'Pilot-' + String(player.id).padStart(2, '0');
    const name = sanitizeName(msg && msg.name, '') || fallback;
    if (name !== player.name) {
      player.name = name;
      this.persistProfile(player);
    }
    const wire = { t: 'rename', id: player.id, name: player.name, auto: player.name === fallback };
    for (const other of this.players.values()) this.send(other, wire);
    // A snapshot carries the new name in the leaderboard and on every ship.
    this.broadcastSnapshot();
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
    if (this.phase !== 'freeze' || player.queued) return;
    // Duplicate READY must be idempotent: re-broadcasting the phase makes
    // every client answer with READY again, which is an amplification loop.
    if (player.ready) return;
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
      winnerId: this.winnerId,
      winnerName: this.winnerName,
      draw: this.draw,
      serverTime: this.now(),
      arena: { radius: this.config.arenaRadius, flatten: this.config.arenaFlatten, now: this.arenaRadiusNow() },
      config: {
        tickRate: this.config.tickRate,
        snapshotRate: this.config.snapshotRate,
        interpolationMs: this.config.interpolationMs,
        freezeSeconds: this.config.freezeSeconds,
        readySkip: this.config.readySkip,
        radarRange: this.config.radarRange,
        maxPlayers: this.config.maxPlayers,
        botFill: this.config.botFill,
        roundOverSeconds: this.config.roundOverSeconds
      },
      you: this.playerWire(player),
      ships: this.otherShipsWire(player),
      ready: this.readyIds(),
      humans: this.humanCount(),
      shop: this.shopWire(player),
      leaderboard: this.leaderboardWire(),
      allTime: this.allTimeWire()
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
      hull: round2(player.hull),
      maxHull: round2(player.maxHull),
      energy: round2(player.energy),
      missiles: player.missiles,
      maxMissiles: player.maxMissiles,
      wallet: player.wallet,
      upgrades: {
        speed: player.upgrades.speed || 0,
        damage: player.upgrades.damage || 0,
        recharge: player.upgrades.recharge || 0,
        missiles: player.upgrades.missiles || 0,
        maxHealth: player.upgrades.maxHealth || 0
      },
      score: player.score,
      kills: player.kills,
      assists: player.assists,
      wins: player.wins,
      deaths: player.deaths,
      alive: player.alive,
      queued: !!player.queued,
      ack: player.inputSeq,
      ready: player.ready,
      lock: {
        targetId: player.lockTargetId,
        progress: round2(player.lockProgress),
        state: player.lockState
      }
    };
  }

  otherShipsWire(self) {
    const out = [];
    for (const player of this.players.values()) {
      if (player === self || !player.alive || player.spectator) continue;
      out.push({
        id: player.id,
        name: player.name,
        pos: [round2(player.state.pos.x), round2(player.state.pos.y), round2(player.state.pos.z)],
        quat: [round4(player.state.quat.x), round4(player.state.quat.y), round4(player.state.quat.z), round4(player.state.quat.w)],
        speed: round2(player.state.speed),
        hull: round2(player.hull),
        maxHull: round2(player.maxHull),
        kills: player.kills,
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

  leaderboardWire() {
    const rows = [];
    for (const player of this.players.values()) {
      rows.push({
        id: player.id,
        name: player.name,
        isBot: !!player.isBot,
        alive: !!player.alive,
        kills: player.kills || 0,
        deaths: player.deaths || 0,
        assists: player.assists || 0,
        score: player.score || 0,
        damage: Math.round(player.damage || 0),
        wins: player.wins || 0
      });
    }
    rows.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (b.kills !== a.kills) return b.kills - a.kills;
      if (a.deaths !== b.deaths) return a.deaths - b.deaths;
      return a.name.localeCompare(b.name);
    });
    return rows;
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
        winnerId: this.winnerId,
        winnerName: this.winnerName,
        draw: this.draw,
        sudden: !!this.sudden,
        suddenLeft: this.sudden ? Math.max(0, (this.liveStartedAt + (this.config.suddenDeathAt + this.config.suddenDeathSeconds) * 1000) - time) / 1000 : 0,
        arenaRadius: this.arenaRadiusNow(time),
        alive: alive,
        queued: this.queuedCount(),
        ready: this.readyIds(),
        humans: this.humanCount(),
        you: this.playerWire(player),
        ships: this.otherShipsWire(player),
        shop: this.shopWire(player),
        leaderboard: this.leaderboardWire(),
        allTime: this.allTimeWire()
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
      winnerId: this.winnerId,
      winnerName: this.winnerName,
      draw: this.draw,
      sudden: !!this.sudden,
      arenaRadius: this.arenaRadiusNow(time),
      queued: this.queuedCount(),
      serverTime: time,
      ready: this.readyIds(),
      humans: this.humanCount(),
      leaderboard: this.leaderboardWire(),
      allTime: this.allTimeWire()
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
      humans: this.humanCount(),
      bots: this.botCount(),
      queued: this.queuedCount(),
      alive: this.aliveCount(),
      tick: this.tickCount,
      tickRate: this.config.tickRate,
      winnerId: this.winnerId,
      store: this.store ? this.store.health() : null,
      uptime: process.uptime()
    };
  }
}

function segmentSphere(px, py, pz, x, y, z, cx, cy, cz, radius) {
  const dx = x - px, dy = y - py, dz = z - pz;
  const len2 = dx * dx + dy * dy + dz * dz;
  let t = 0;
  if (len2 > 0) t = ((cx - px) * dx + (cy - py) * dy + (cz - pz) * dz) / len2;
  t = Math.max(0, Math.min(1, t));
  const qx = px + dx * t, qy = py + dy * t, qz = pz + dz * t;
  const ex = cx - qx, ey = cy - qy, ez = cz - qz;
  return ex * ex + ey * ey + ez * ez <= radius * radius;
}

function round2(n) { return Math.round(n * 100) / 100; }
function round3(n) { return Math.round(n * 1000) / 1000; }
function round4(n) { return Math.round(n * 10000) / 10000; }

module.exports = { Room, sanitizeName };
