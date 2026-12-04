'use strict';

const Flight = require('../shared/flight.js');

const BOT_NAMES = [
  'VEX', 'NOVA', 'RAZOR', 'HALO', 'ORION', 'SABLE', 'KESTREL', 'DRIFT',
  'ONYX', 'VANTA', 'CINDER', 'ECHO', 'RIFT', 'SOL', 'MIRA', 'TALON'
];

function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

function pickTarget(room, bot) {
  let best = null;
  let bestScore = Infinity;
  for (const other of room.players.values()) {
    if (other === bot || !other.alive || other.spectator) continue;
    const dx = other.state.pos.x - bot.state.pos.x;
    const dy = other.state.pos.y - bot.state.pos.y;
    const dz = other.state.pos.z - bot.state.pos.z;
    const dist = Math.hypot(dx, dy, dz);
    // Slightly prefer human targets and wounded ships; bots still fight bots.
    let score = dist + Math.max(0, other.hull / 4);
    if (other.hull < 35) score -= 90;
    if (score < bestScore) { bestScore = score; best = other; }
  }
  return best;
}

/* Fill bot.input for one tick. The room applies the same movement, lock,
 * weapon and damage code path as a human input, so bots cannot cheat. */
function think(room, bot, dt, now) {
  if (!bot.ai) {
    bot.ai = {
      targetId: null,
      thinkCd: 0,
      phase: Math.random() * 6.28,
      aimError: 0.05 + Math.random() * 0.055,
      yawBias: (Math.random() - 0.5) * 0.08,
      pitchBias: (Math.random() - 0.5) * 0.08,
      aggression: 0.5 + Math.random() * 0.5
    };
  }
  const ai = bot.ai;
  const s = bot.state;

  ai.thinkCd -= dt;
  let target = ai.targetId ? room.players.get(ai.targetId) : null;
  if (!target || !target.alive || target === bot) {
    target = pickTarget(room, bot);
    ai.targetId = target ? target.id : null;
  } else if (ai.thinkCd <= 0) {
    const fresh = pickTarget(room, bot);
    if (fresh && fresh !== target) {
      const a = Math.hypot(target.state.pos.x - s.pos.x, target.state.pos.y - s.pos.y, target.state.pos.z - s.pos.z);
      const b = Math.hypot(fresh.state.pos.x - s.pos.x, fresh.state.pos.y - s.pos.y, fresh.state.pos.z - s.pos.z);
      if (b < a * 0.75) { target = fresh; ai.targetId = fresh.id; }
    }
  }
  if (ai.thinkCd <= 0) ai.thinkCd = 0.3 + Math.random() * 0.45;

  const fwd = Flight.rotateVector({ x: 0, y: 0, z: 0 }, 0, 0, -1, s.quat);
  const right = Flight.rotateVector({ x: 0, y: 0, z: 0 }, 1, 0, 0, s.quat);
  const up = Flight.rotateVector({ x: 0, y: 0, z: 0 }, 0, 1, 0, s.quat);

  let dx = 0, dy = 0, dz = 0, range = 0;
  if (target) {
    dx = target.state.pos.x - s.pos.x;
    dy = target.state.pos.y - s.pos.y;
    dz = target.state.pos.z - s.pos.z;
    range = Math.hypot(dx, dy, dz) || 1;
    dx /= range; dy /= range; dz /= range;
  } else {
    dx = -s.pos.x; dy = -s.pos.y; dz = -s.pos.z;
    const len = Math.hypot(dx, dy, dz) || 1;
    dx /= len; dy /= len; dz /= len;
  }

  // Turn back before the soft boundary becomes a problem.
  const radius = room.config.arenaRadius;
  const ry = radius * room.config.arenaFlatten;
  const rad = Math.sqrt(
    (s.pos.x / radius) * (s.pos.x / radius) +
    (s.pos.y / ry) * (s.pos.y / ry) +
    (s.pos.z / radius) * (s.pos.z / radius)
  );
  if (rad > 0.88) {
    const len = Math.hypot(s.pos.x, s.pos.y, s.pos.z) || 1;
    dx = -s.pos.x / len;
    dy = -s.pos.y / len;
    dz = -s.pos.z / len;
  }

  const lx = dx * right.x + dy * right.y + dz * right.z;
  const ly = dx * up.x + dy * up.y + dz * up.z;
  const lz = dx * fwd.x + dy * fwd.y + dz * fwd.z;

  let yaw = clamp(-lx * 3.4 + ai.yawBias, -1, 1);
  let pitch = clamp(ly * 3.2 + ai.pitchBias, -1, 1);
  if (lz > 0.35 && Math.abs(lx) < 0.18 && Math.abs(ly) < 0.18) {
    yaw = lx >= 0 ? -1 : 1;
  }
  yaw = clamp(yaw + Math.sin(now * 0.0013 + ai.phase) * ai.aimError, -1, 1);
  pitch = clamp(pitch + Math.cos(now * 0.0016 + ai.phase * 1.4) * ai.aimError * 0.8, -1, 1);

  let thrust = 0;
  if (s.throttle < 1.02 || rad > 0.88) thrust = 1;
  else if (target && range < 30) thrust = -1;
  const boost = !!(target && range > 95 && s.throttle < 1.2);

  let fire = false;
  let missile = false;
  if (target && rad < 0.95) {
    const aim = dx * fwd.x + dy * fwd.y + dz * fwd.z;
    if (aim > 0.975 && range < 300) fire = true;
    if (bot.lockState === 'locked' && bot.missiles > 0 && range < 380 && Math.random() < 0.012) {
      missile = true;
    }
  }

  bot.input = {
    thrust: thrust,
    boost: boost,
    pitch: pitch,
    yaw: yaw,
    roll: 0,
    fire: fire,
    missile: missile
  };
}

/* Spend freeze-time credits on a random affordable refit. Bots use the same
 * server purchase path and prices as humans. */
function spend(room, bot) {
  if (room.phase !== 'freeze') return;
  for (let n = 0; n < 6; n++) {
    const options = room.shopItems(bot).filter((item) => !item.maxed && item.affordable);
    if (!options.length) return;
    const choice = options[Math.floor(Math.random() * options.length)];
    const before = bot.upgrades[choice.id] || 0;
    room.handleBuy(bot, choice.id);
    if ((bot.upgrades[choice.id] || 0) === before) return;
  }
}

module.exports = { think, spend, pickTarget, BOT_NAMES };
