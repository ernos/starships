'use strict';

const Flight = require('../shared/flight.js');

const BOT_NAMES = [
  'VEX', 'NOVA', 'RAZOR', 'HALO', 'ORION', 'SABLE', 'KESTREL', 'DRIFT',
  'ONYX', 'VANTA', 'CINDER', 'ECHO', 'RIFT', 'SOL', 'MIRA', 'TALON'
];

function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
function num(value, fallback) {
  return typeof value === 'number' && isFinite(value) ? value : fallback;
}

/* How well a bot can shoot.
 *
 * This is a handicap on the input it sends, not a different physics path: the
 * room still applies the same movement, lock and weapon code as for a human.
 * The four numbers live in game.json `rules.online` (documented in
 * server/README.md) and are merged by server/config.js:
 *
 *   botSkill      0..1 master difficulty; 1 is the sharp original bot
 *   botAimError   steering wobble at skill 1 (fraction of full yaw/pitch)
 *   botFireCone   aim dot needed to open fire at skill 1 (0.975 ≈ 13°)
 *   botFireRange  longest laser shot in world units at skill 1
 *
 * A bot's own "hand" is jittered around botSkill so eight bots are not eight
 * identical shooters. Everything else is derived from that hand:
 *   - wobble grows as the hand gets worse (up to 4x),
 *   - it tracks a phantom point beside the target, so its nose (and therefore
 *     its bolts) is a few degrees off even while it believes it is lined up,
 *   - its internal aim point lags the target, so it shoots where the target
 *     *was* — this makes it miss a strafing human,
 *   - the fire gate loosens and the range limit shrinks, so a sloppy bot
 *     sprays early and misses instead of holding fire for a clean shot.
 * A low-skill bot is still dangerous in a close knife fight on purpose: the
 * handicap is accuracy, not aggression.
 *
 * Steering wobble alone turned out to be a weak lever: the tracking term
 * cancels it before it ever reaches the nose. The persistent phantom offset
 * and the lag are what actually make bolts miss.
 */
function handFor(config) {
  const skill = clamp(num(config && config.botSkill, 1), 0, 1);
  const hand = clamp(skill * (0.8 + Math.random() * 0.4), 0, 1);
  const aimError = clamp(num(config && config.botAimError, 0.05), 0, 1);
  const fireCone = clamp(num(config && config.botFireCone, 0.975), 0.9, 0.999);
  const fireRange = clamp(num(config && config.botFireRange, 300), 20, 900);
  return {
    skill: hand,
    // Steering-input units, like the yaw/pitch values: 4x base at hand 0.
    aimError: aimError * (1 + 3 * (1 - hand)) * (0.9 + Math.random() * 0.2),
    // Angular handicap in radians at the worst hand, drifting slowly, plus a
    // per-bot multiplier so the lobby is not uniformly bad.
    aimWander: aimError * 4 * (1 - hand) * (0.75 + Math.random() * 0.5),
    // First-order tracking rate (1/s). Hand 1 keeps up within a few frames;
    // hand 0 trails a turning target by about half a second.
    trackRate: 2 + 22 * hand,
    // Fires when it *believes* it is aligned; a bad hand also fires earlier.
    fireDot: 0.93 + (fireCone - 0.93) * hand,
    fireRange: fireRange * (0.35 + 0.65 * hand),
    missileEagerness: 0.3 + 0.7 * hand
  };
}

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
      yawBias: (Math.random() - 0.5) * 0.08,
      pitchBias: (Math.random() - 0.5) * 0.08,
      aggression: 0.5 + Math.random() * 0.5,
      hand: handFor(room.config),
      aim: null,
      aimTargetId: null
    };
  }
  const ai = bot.ai;
  const hand = ai.hand;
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

  // Where the bot *thinks* the target is: the true point plus a slowly
  // drifting phantom offset, then filtered through its reaction lag.
  //
  // The phantom is the accuracy handicap that actually bites: the bot steers
  // and fires at the phantom, so its nose (and therefore its bolts, which fly
  // straight down the crosshair like the player's) is a few degrees off. The
  // lag makes it shoot where a moving target *was*. A fresh target snaps the
  // aim point, otherwise the bot would fly at a ghost from wherever it used
  // to be.
  if (target) {
    const tx = target.state.pos.x;
    const ty = target.state.pos.y;
    const tz = target.state.pos.z;
    let px = tx, py = ty, pz = tz;
    const sight = Math.hypot(tx - s.pos.x, ty - s.pos.y, tz - s.pos.z) || 1;
    if (hand.aimWander > 0) {
      // Unit sight line, then two perpendicular axes to offset along.
      const sx = (tx - s.pos.x) / sight;
      const sy = (ty - s.pos.y) / sight;
      const sz = (tz - s.pos.z) / sight;
      let e1x, e1y, e1z;
      if (Math.abs(sy) > 0.9) { e1x = 0; e1y = sz; e1z = -sy; } // s × x̂
      else { e1x = -sz; e1y = 0; e1z = sx; }                    // s × ŷ
      const e1len = Math.hypot(e1x, e1y, e1z) || 1;
      e1x /= e1len; e1y /= e1len; e1z /= e1len;
      const e2x = sy * e1z - sz * e1y;
      const e2y = sz * e1x - sx * e1z;
      const e2z = sx * e1y - sy * e1x;
      // tan(angle) * range turns the angular handicap into world units, so
      // the miss distance grows with range exactly like a real aim error.
      const scale = Math.tan(hand.aimWander) * sight;
      const offA = Math.sin(now * 0.0007 + ai.phase) * scale;
      const offB = Math.sin(now * 0.0011 + ai.phase * 2.3) * 0.6 * scale;
      px = tx + e1x * offA + e2x * offB;
      py = ty + e1y * offA + e2y * offB;
      pz = tz + e1z * offA + e2z * offB;
    }
    if (!ai.aim || ai.aimTargetId !== target.id) {
      ai.aim = { x: px, y: py, z: pz };
      ai.aimTargetId = target.id;
    } else {
      const k = 1 - Math.exp(-hand.trackRate * dt);
      ai.aim.x += (px - ai.aim.x) * k;
      ai.aim.y += (py - ai.aim.y) * k;
      ai.aim.z += (pz - ai.aim.z) * k;
    }
  } else {
    ai.aim = null;
    ai.aimTargetId = null;
  }

  let dx = 0, dy = 0, dz = 0, range = 0;
  if (target && ai.aim) {
    range = Math.hypot(
      target.state.pos.x - s.pos.x,
      target.state.pos.y - s.pos.y,
      target.state.pos.z - s.pos.z
    ) || 1;
    const ax = ai.aim.x - s.pos.x;
    const ay = ai.aim.y - s.pos.y;
    const az = ai.aim.z - s.pos.z;
    const alen = Math.hypot(ax, ay, az) || 1;
    dx = ax / alen; dy = ay / alen; dz = az / alen;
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
  yaw = clamp(yaw + Math.sin(now * 0.0013 + ai.phase) * hand.aimError, -1, 1);
  pitch = clamp(pitch + Math.cos(now * 0.0016 + ai.phase * 1.4) * hand.aimError * 0.8, -1, 1);

  let thrust = 0;
  if (s.throttle < 1.02 || rad > 0.88) thrust = 1;
  else if (target && range < 30) thrust = -1;
  const boost = !!(target && range > 95 && s.throttle < 1.2);

  let fire = false;
  let missile = false;
  if (target && rad < 0.95) {
    // Alignment is measured against the bot's own (lagged) aim point, not the
    // true target: a sloppy bot thinks it is on target and pulls the trigger.
    const aim = dx * fwd.x + dy * fwd.y + dz * fwd.z;
    if (aim > hand.fireDot && range < hand.fireRange) fire = true;
    if (bot.lockState === 'locked' && bot.missiles > 0 && range < 380 &&
        Math.random() < 0.012 * hand.missileEagerness) {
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

module.exports = { think, spend, pickTarget, handFor, BOT_NAMES };
