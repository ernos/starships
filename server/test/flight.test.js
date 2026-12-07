'use strict';

const test = require('node:test');
const assert = require('node:assert');
const Flight = require('../../shared/flight.js');

const stats = { cruise: 15, boost: 55, maxThrottle: 1.25, yawRate: 1.55, pitchRate: 1.2 };

function state() {
  return {
    pos: { x: 0, y: 0, z: 0 },
    quat: { x: 0, y: 0, z: 0, w: 1 },
    vel: { x: 0, y: 0, z: 0 },
    speed: 0,
    throttle: 0,
    bank: 0
  };
}

test('throttle accelerates along -Z and the quaternion stays normalised', () => {
  const s = state();
  const input = { thrust: 1, boost: true, pitch: 0, yaw: 0, roll: 0 };
  for (let i = 0; i < 60; i++) Flight.stepShip(s, input, 1 / 60, stats);
  assert.ok(s.pos.z < -1, 'ship should move forward');
  assert.ok(s.speed > 1, 'speed should build');
  const len = Math.sqrt(s.quat.x ** 2 + s.quat.y ** 2 + s.quat.z ** 2 + s.quat.w ** 2);
  assert.ok(Math.abs(len - 1) < 1e-6, 'quaternion normalised');
});

test('yaw turns the nose and a zero throttle eventually stops', () => {
  const s = state();
  s.throttle = 0;
  s.speed = 15;
  for (let i = 0; i < 60; i++) {
    Flight.stepShip(s, { thrust: 0, boost: false, pitch: 0, yaw: 1, roll: 0 }, 1 / 60, stats);
  }
  assert.ok(Math.abs(s.quat.y) > 1e-4, 'yaw changed the quaternion');
  assert.ok(s.speed < 15, 'no throttle should decelerate');
});

test('speedForThrottle maps the cruise and boost bands', () => {
  assert.strictEqual(Flight.speedForThrottle(0, stats), 0);
  assert.strictEqual(Flight.speedForThrottle(1, stats), 15);
  assert.strictEqual(Flight.speedForThrottle(1.25, stats), 55);
});
