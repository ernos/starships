'use strict';

const fs = require('fs');
const path = require('path');

const DEFAULTS = {
  maxPlayers: 12,
  botFill: 8,
  freezeSeconds: 15,
  roundOverSeconds: 10,
  arenaRadius: 900,
  arenaFlatten: 0.45,
  spawnMinDistance: 240,
  tickRate: 60,
  snapshotRate: 15,
  interpolationMs: 100,
  radarRange: 900,
  hull: 100,
  maxHullStep: 20,
  laserDamage: 9,
  missileDamage: 40,
  energyRegen: 18,
  startingCredits: 250,
  killReward: 150,
  assistReward: 50,
  leaderBounty: 100,
  walletCap: 5000,
  keepWallet: true,
  keepUpgrades: true,
  suddenDeathAt: 480,
  suddenDeathSeconds: 120,
  readySkip: true
};

function merge(fallback, value) {
  if (typeof fallback === 'number') {
    return typeof value === 'number' && isFinite(value) ? value : fallback;
  }
  if (typeof fallback === 'string') return typeof value === 'string' && value ? value : fallback;
  if (typeof fallback === 'boolean') return typeof value === 'boolean' ? value : fallback;
  const out = {};
  for (const key of Object.keys(fallback)) {
    out[key] = merge(fallback[key], value && typeof value === 'object' ? value[key] : undefined);
  }
  return out;
}

function readGameRules() {
  const file = path.join(__dirname, '..', 'game.json');
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    return raw && raw.rules ? raw.rules : {};
  } catch (error) {
    console.error('[config] could not read game.json:', error.message);
    return {};
  }
}

function envNumber(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  return isFinite(n) ? n : fallback;
}

function loadConfig(overrides) {
  const rules = readGameRules();
  const online = merge(DEFAULTS, rules.online || {});
  const cfg = Object.assign({}, online, overrides || {});

  cfg.port = envNumber('PORT', cfg.port || 8080);
  cfg.host = process.env.HOST || cfg.host || '0.0.0.0';
  cfg.maxPlayers = envNumber('MAX_PLAYERS', cfg.maxPlayers);
  cfg.botFill = envNumber('BOT_FILL', cfg.botFill);
  cfg.freezeSeconds = envNumber('FREEZE_SECONDS', cfg.freezeSeconds);
  cfg.arenaRadius = envNumber('ARENA_RADIUS', cfg.arenaRadius);
  cfg.spawnMinDistance = envNumber('SPAWN_MIN_DISTANCE', cfg.spawnMinDistance);
  cfg.tickRate = envNumber('TICK_RATE', cfg.tickRate);
  cfg.snapshotRate = envNumber('SNAPSHOT_RATE', cfg.snapshotRate);
  cfg.interpolationMs = envNumber('INTERPOLATION_MS', cfg.interpolationMs);
  cfg.radarRange = envNumber('RADAR_RANGE', cfg.radarRange);
  cfg.freezeSeconds = Math.max(0, cfg.freezeSeconds);
  cfg.tickRate = Math.max(10, Math.min(120, cfg.tickRate));
  cfg.snapshotRate = Math.max(1, Math.min(cfg.tickRate, cfg.snapshotRate));
  cfg.arenaFlatten = Math.max(0.1, Math.min(1, cfg.arenaFlatten));
  cfg.netDelayMs = envNumber('NET_DELAY_MS', cfg.netDelayMs || 0);
  cfg.debugState = process.env.DEBUG_STATE === '1';
  cfg.protocol = 1;

  // The flight stats the shared model expects. Kept here so both rooms and
  // tests read the exact same numbers.
  cfg.flight = {
    playerSpeed: rules.playerSpeed || 15,
    boostSpeed: rules.boostSpeed || 55,
    yawRate: rules.yawRate || 1.55,
    pitchRate: rules.pitchRate || 1.2
  };

  return cfg;
}

module.exports = { loadConfig, merge, DEFAULTS };
