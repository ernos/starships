/* Void Lance — shared ship flight model.
 *
 * This file is loaded as a classic script in the browser (window.VLFlight) and
 * as a CommonJS module on the server. It deliberately has no three.js
 * dependency: the state objects it mutates are plain { x, y, z } vectors and
 * { x, y, z, w } quaternions, which is also what THREE.Vector3 / Quaternion
 * expose. Keeping one implementation means the client's prediction and the
 * server's authority use exactly the same integration.
 *
 * The order of operations mirrors §17 of game.js exactly:
 *   roll about local Z (when held), yaw about Y, pitch about X.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.VLFlight = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var AXIS_X = { x: 1, y: 0, z: 0 };
  var AXIS_Y = { x: 0, y: 1, z: 0 };
  var AXIS_Z = { x: 0, y: 0, z: 1 };

  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function damp(current, target, rate, dt) {
    return current + (target - current) * (1 - Math.exp(-rate * dt));
  }

  function quatNormalize(q) {
    var len = Math.sqrt(q.x * q.x + q.y * q.y + q.z * q.z + q.w * q.w);
    if (len < 1e-8) { q.x = 0; q.y = 0; q.z = 0; q.w = 1; return q; }
    var inv = 1 / len;
    q.x *= inv; q.y *= inv; q.z *= inv; q.w *= inv;
    return q;
  }

  /* q = q * axisAngle(axis, angle), matching THREE.Quaternion.multiply in
   * game.js's rotateLocal(). */
  function rotateLocal(q, axis, angle) {
    if (!angle) return;
    var half = angle * 0.5, s = Math.sin(half), c = Math.cos(half);
    var bx = axis.x * s, by = axis.y * s, bz = axis.z * s, bw = c;
    var qx = q.x, qy = q.y, qz = q.z, qw = q.w;
    q.x = qw * bx + qx * bw + qy * bz - qz * by;
    q.y = qw * by - qx * bz + qy * bw + qz * bx;
    q.z = qw * bz + qx * by - qy * bx + qz * bw;
    q.w = qw * bw - qx * bx - qy * by - qz * bz;
    quatNormalize(q);
  }

  function rotateVector(out, vx, vy, vz, q) {
    var tx = 2 * (q.y * vz - q.z * vy);
    var ty = 2 * (q.z * vx - q.x * vz);
    var tz = 2 * (q.x * vy - q.y * vx);
    out.x = vx + q.w * tx + (q.y * tz - q.z * ty);
    out.y = vy + q.w * ty + (q.z * tx - q.x * tz);
    out.z = vz + q.w * tz + (q.x * ty - q.y * tx);
    return out;
  }

  function speedForThrottle(throttle, stats) {
    if (throttle <= 1) return Math.max(0, throttle) * stats.cruise;
    var t = clamp((throttle - 1) / Math.max(0.0001, stats.maxThrottle - 1), 0, 1);
    return stats.cruise + t * (stats.boost - stats.cruise);
  }

  /* state: { pos, quat, speed, throttle, bank, vel }
   * input: { thrust, boost, pitch, yaw, roll }
   * stats: { cruise, boost, maxThrottle, yawRate, pitchRate }
   *
   * Returns the state for convenience. No allocations; `state.vel` is reused. */
  function stepShip(state, input, dt, stats) {
    if (!state.vel) state.vel = { x: 0, y: 0, z: 0 };
    if (typeof state.throttle !== 'number') state.throttle = 0;
    if (typeof state.speed !== 'number') state.speed = 0;
    if (typeof state.bank !== 'number') state.bank = 0;

    var thrustIn = clamp(input.thrust || 0, -1, 1);
    if (thrustIn) {
      /* Throttle sweep rate (units per second). W / S move it both ways at the
       * same speed; the game ships 1.275, 50% faster than the old 0.85. */
      var rate = typeof stats.throttleRate === 'number' ? stats.throttleRate : 1.275;
      state.throttle = clamp(state.throttle + thrustIn * rate * dt, 0, stats.maxThrottle);
    }
    if (input.boost) state.throttle = stats.maxThrottle;

    var pitch = clamp(input.pitch || 0, -1, 1);
    var yaw = clamp(input.yaw || 0, -1, 1);
    var roll = clamp(input.roll || 0, -1, 1);

    if (roll) {
      rotateLocal(state.quat, AXIS_Z, roll * 2.1 * dt);
      state.bank = damp(state.bank, roll * 0.35, 6, dt);
    } else {
      state.bank = damp(state.bank, yaw * 0.82, 5.5, dt);
    }
    rotateLocal(state.quat, AXIS_Y, yaw * stats.yawRate * dt);
    rotateLocal(state.quat, AXIS_X, pitch * stats.pitchRate * dt);

    var target = speedForThrottle(state.throttle, stats);
    state.speed = damp(state.speed, target, 3.2, dt);

    rotateVector(state.vel, 0, 0, -1, state.quat);
    state.vel.x *= state.speed;
    state.vel.y *= state.speed;
    state.vel.z *= state.speed;

    state.pos.x += state.vel.x * dt;
    state.pos.y += state.vel.y * dt;
    state.pos.z += state.vel.z * dt;
    return state;
  }

  function quatFromYaw(yaw) {
    var half = yaw * 0.5;
    return { x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) };
  }

  function makeStats(rules) {
    return {
      cruise: rules.playerSpeed,
      boost: rules.boostSpeed,
      maxThrottle: 1.25,
      throttleRate: rules.throttleRate || 1.275,
      yawRate: rules.yawRate,
      pitchRate: rules.pitchRate
    };
  }

  return {
    clamp: clamp,
    damp: damp,
    stepShip: stepShip,
    speedForThrottle: speedForThrottle,
    quatFromYaw: quatFromYaw,
    quatNormalize: quatNormalize,
    rotateVector: rotateVector,
    makeStats: makeStats
  };
});
