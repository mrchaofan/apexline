import test from 'node:test';
import assert from 'node:assert/strict';
import { createRaceCamera } from '../src/chase-camera.js';

function straight(grade = 0, crossfall = 0) {
  return { surfaceAt: (x, z) => ({
    height: z * grade + x * crossfall,
    normal: { x: -crossfall, y: 1, z: -grade },
  }) };
}

function vehicle(distance, elevation, heading = 0) {
  return { distance, position: { x: 0, y: elevation + 0.52, z: distance }, heading };
}

test('chase framing stays fixed through acceleration and braking on desktop and portrait', () => {
  for (const aspect of [3.1, 16 / 9, 0.8]) {
    for (const fps of [30, 60, 144]) {
      const camera = createRaceCamera(straight());
      const initial = camera(vehicle(0, 0), 0, aspect, 0, true);
      assert.ok(initial.y > 1.6 && initial.y < 2);
      let distance = 0;
      for (let tick = 0; tick < 6 * fps; tick++) {
        // Accelerate to 180 km/h, then brake to a stop.
        const speed = 50 * (1 - Math.abs(tick / fps - 3) / 3);
        distance += speed / fps;
        const view = camera(vehicle(distance, 0), 0, aspect, 1 / fps, false);
        assert.ok(Math.abs(view.z - distance - initial.z) < 1e-10);
        assert.equal(view.fov, initial.fov);
        assert.equal(view.y, initial.y);
        assert.equal(view.pitch, initial.pitch);
      }
    }
  }
});

test('chase camera follows sustained road grade and isolates rapid suspension motion', () => {
  const grade = 0.15;
  const camera = createRaceCamera(straight(grade));
  const level = createRaceCamera(straight())(vehicle(0, 0), 0, 16 / 9, 0, true);
  const initial = camera(vehicle(0, 0), 0, 16 / 9, 0, true);
  assert.ok(Math.abs(initial.pitch - level.pitch - Math.atan(grade)) < 1e-10);
  for (let tick = 1; tick < 300; tick++) {
    const distance = tick * 0.55;
    const ground = distance * grade;
    const bodyMotion = 0.12 * Math.sin((2 * Math.PI * tick) / 6);
    const view = camera(vehicle(distance, ground + bodyMotion), 0, 16 / 9, 1 / 60, false);
    assert.equal(view.pitch, initial.pitch);
    assert.ok(Math.abs(view.y - ground - initial.y) < 0.004);
  }
});

test('camera takes the short yaw path across π and resets after repositioning', () => {
  const camera = createRaceCamera(straight());
  const heading = Math.PI - 0.01;
  camera(vehicle(0, 0, heading), 0, 2.2, 0, true);
  const wrapped = camera(vehicle(0, 0, -heading), 0, 2.2, 1 / 60, false);
  assert.ok(wrapped.yaw > heading && wrapped.yaw < heading + 0.02);
  const paused = camera(vehicle(0, 0, -heading), 0, 2.2, 0, false);
  assert.equal(paused.yaw, wrapped.yaw);
  const reset = camera(vehicle(1000, 0, -1.3), 0, 2.2, 0, true);
  assert.equal(reset.yaw, -1.3);
});

test('camera uses the local surface below the car in the direction it faces', () => {
  const hill = straight(0.15, -0.06);
  const level = createRaceCamera(straight())(vehicle(0, 0), 0, 16 / 9, 0, true);
  for (const [heading, grade] of [[0, 0.15], [Math.PI, -0.15], [Math.PI / 2, -0.06]]) {
    const pose = vehicle(30, 30 * 0.15 - 4 * 0.06, heading);
    pose.position.x = 4;
    const view = createRaceCamera(hill)(pose, 0, 16 / 9, 0, true);
    assert.ok(Math.abs(view.pitch - level.pitch - Math.atan(grade)) < 1e-10);
    assert.ok(Math.abs(view.y - level.y - hill.surfaceAt(4, 30).height + 5.9 * grade) < 1e-10);
  }
});

test('all three views glance with the stick, look ahead, and restore the driving pose', () => {
  for (const index of [0, 1, 2]) {
    const camera = createRaceCamera(straight());
    const pose = vehicle(300, 0);
    const base = camera(pose, index, 16 / 9, 0, true);
    const tick = () => camera(pose, index, 16 / 9, 1 / 60, false);
    const settle = () => { let view; for (let i = 0; i < 100; i++) view = tick(); return view; };
    camera.setLook({ x: 0.50, y: 0 });
    assert.ok(tick().yaw < 0);
    const glance = settle();
    assert.ok(glance.yaw < -0.5 && glance.yaw > -0.8);
    camera.setLook({ x: 1, y: 0 });
    const right = settle();
    assert.ok(Math.abs(right.yaw + Math.PI / 2) < 0.0001);
    assert.ok(index === 1 ? right.x < -0.90 : right.x > 5);
    camera.setLook({ x: -1, y: 0 });
    const left = settle();
    assert.ok(Math.abs(left.yaw - Math.PI / 2) < 0.0001);
    camera.setLook({ x: 0, y: -1 });
    const ahead = settle();
    assert.equal(ahead.yaw, base.yaw);
    assert.ok(ahead.pitch > base.pitch && ahead.fov < base.fov);
    camera.setLook({ x: 0, y: 0 });
    const returning = tick();
    assert.ok(returning.pitch > base.pitch && returning.pitch < ahead.pitch);
    assert.deepEqual(settle(), base);
    camera.setLook({ x: 0, y: 1 }, true);
    const rear = tick();
    assert.ok(Math.abs(Math.abs(rear.yaw) - Math.PI) < 1e-12);
    assert.ok(index === 1 ? rear.z < 298 : rear.z > 305);
    camera.setLook({ x: 0, y: 0 }, true);
    assert.deepEqual(tick(), base);
  }
});

test('small pulls and rear-axis jitter do not trigger a sweep; diagonals cross the rear on its short arc', () => {
  const camera = createRaceCamera(straight());
  const pose = vehicle(0, 0);
  const tick = () => camera(pose, 0, 16 / 9, 1 / 60, false);
  tick();
  for (const y of [0.05, 0.25, 0.56, 0.60, 0.64]) {
    camera.setLook({ x: 0, y });
    assert.equal(tick().yaw, 0);
  }
  camera.setLook({ x: 0, y: 0.75 }, true);
  for (const y of [0.60, 0.64, 0.56]) {
    camera.setLook({ x: 0, y });
    assert.equal(Math.abs(tick().yaw), Math.PI);
  }
  camera.setLook({ x: 0, y: 0.48 });
  assert.ok(Math.abs(tick().yaw) < Math.PI);
  camera.setLook({ x: 0.08, y: 1 }, true);
  let previous = tick().yaw, travel = 0;
  camera.setLook({ x: -0.08, y: 1 });
  for (let i = 0; i < 100; i++) {
    const angle = tick().yaw;
    travel += Math.abs(Math.atan2(Math.sin(angle - previous), Math.cos(angle - previous)));
    previous = angle;
  }
  assert.ok(previous > Math.PI * 0.90 && travel < 0.17);
});
