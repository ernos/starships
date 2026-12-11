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
  energyMax: 100,
  energyCost: 5,
  fireInterval: 0.095,
  missileAmmo: 3,
  missileMax: 4,
  boltSpeed: 400,
  boltLife: 1.7,
  missileSpeed: 118,
  missileTurn: 3.6,
  missileLife: 6,
  lockTime: 0.5,
  lockCone: 25,
  lockKeepCone: 30,
  killScore: 100,
  assistScore: 30,
  startingCredits: 250,
  killReward: 150,
  assistReward: 50,
  leaderBounty: 100,
  walletCap: 5000,
  keepWallet: true,
  keepUpgrades: true,
  suddenDeathAt: 480,
  suddenDeathSeconds: 120,
  readySkip: true,

  // Bot aim handicap (see bots.js handFor). botSkill is the master dial:
  // 1 = the sharp original marksman, 0 = sprays and trails badly. The other
  // three scale the accuracy pieces at skill 1.
  botSkill: 0.1,
  botAimError: 0.95,
  botFireCone: 0.975,
  botFireRange: 300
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
  cfg.storePath = process.env.STORE_PATH || path.join(__dirname, 'data', 'void-lance.json');
  cfg.maxPlayers = envNumber('MAX_PLAYERS', cfg.maxPlayers);
  cfg.botFill = envNumber('BOT_FILL', cfg.botFill);
  cfg.freezeSeconds = envNumber('FREEZE_SECONDS', cfg.freezeSeconds);
  cfg.roundOverSeconds = envNumber('ROUND_OVER_SECONDS', cfg.roundOverSeconds);
  cfg.arenaRadius = envNumber('ARENA_RADIUS', cfg.arenaRadius);
  cfg.spawnMinDistance = envNumber('SPAWN_MIN_DISTANCE', cfg.spawnMinDistance);
  cfg.tickRate = envNumber('TICK_RATE', cfg.tickRate);
  cfg.snapshotRate = envNumber('SNAPSHOT_RATE', cfg.snapshotRate);
  cfg.interpolationMs = envNumber('INTERPOLATION_MS', cfg.interpolationMs);
  cfg.radarRange = envNumber('RADAR_RANGE', cfg.radarRange);
  cfg.suddenDeathAt = envNumber('SUDDEN_DEATH_AT', cfg.suddenDeathAt);
  cfg.suddenDeathSeconds = envNumber('SUDDEN_DEATH_SECONDS', cfg.suddenDeathSeconds);
  cfg.suddenDeathAt = Math.max(0, cfg.suddenDeathAt || 0);
  cfg.suddenDeathSeconds = Math.max(0, cfg.suddenDeathSeconds || 0);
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
    pitchRate: rules.pitchRate || 1.2,
    // How fast the throttle sweeps under W / S, shared by client and server.
    throttleRate: rules.throttleRate || 1.275
  };

  // Weapon/energy values come from the top-level rules block (game.json owns
  // them for the offline game too), while damage/hull/regen come from the
  // online block above.
  cfg.energyMax = Number(rules.energyMax) || 100;
  cfg.energyCost = Number(rules.energyCost) || 5;
  cfg.fireInterval = Number(rules.fireInterval) || 0.095;
  cfg.missileAmmo = Number(rules.missileAmmo) || 3;
  cfg.missileMax = Number(rules.missileMax) || 4;
  cfg.lockTime = Number(rules.lockTime) || 0.5;
  cfg.lockCone = Number(rules.lockCone) || 25;
  cfg.lockKeepCone = Number(rules.lockKeepCone) || 30;

  // Starship Dock prices/steps for the five online upgrade tracks.
  const dock = rules.dock || {};
  cfg.dock = {
    speedCost: Number(dock.speedCost) || 200,
    speedCostStep: Number(dock.speedCostStep) || 140,
    speedStep: Number(dock.speedStep) || 0.06,
    speedMax: Number(dock.speedMax) || 5,
    damageCost: Number(dock.damageCost) || 220,
    damageCostStep: Number(dock.damageCostStep) || 170,
    damageStep: Number(dock.damageStep) || 0.15,
    damageMax: Number(dock.damageMax) || 5,
    rechargeCost: Number(dock.rechargeCost) || 180,
    rechargeCostStep: Number(dock.rechargeCostStep) || 150,
    rechargeStep: Number(dock.rechargeStep) || 0.12,
    rechargeMax: Number(dock.rechargeMax) || 5,
    missileCost: Number(dock.missileCost) || 260,
    missileCostStep: Number(dock.missileCostStep) || 200,
    missileStep: Number(dock.missileStep) || 1,
    missileMax: Number(dock.missileMax) || 4,
    maxHealthCost: Number(dock.maxHealthCost) || 320,
    maxHealthCostStep: Number(dock.maxHealthCostStep) || 260,
    maxHealthStep: Number(dock.maxHealthStep) || 1,
    maxHealthMax: Number(dock.maxHealthMax) || 4
  };

  return cfg;
}

module.exports = { loadConfig, merge, DEFAULTS };
