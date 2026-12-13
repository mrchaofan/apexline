import assert from 'node:assert/strict';
import test from 'node:test';
import { createInput } from '../src/input.js';
import { createPhysics } from '../src/physics.js';
import { crossSection, sectionNormal } from '../src/road-surface.js';
import { steeringRange } from '../src/steering-response.js';
import { flatPad } from '../test-support/flat-pad.js';

test('hard cornering and abrupt steering reversals transfer load without rolling the car on level asphalt', async () => {
  const dt = 1 / 120;
  const sim = await createPhysics(flatPad({ straight: 8000 }), 1000);
  try {
    for (const [kph, minG] of [[65, 1.2], [160, 1.4], [275, 1.9]]) {
      let state = sim.reset(1000);
      for (let i = 0; i < 12000 && state.speedKph < kph; i++) state = sim.step(dt, { throttle: 1 });
      assert.ok(state.speedKph >= kph);
      let peakRoll = 0, peakTransfer = 0, positiveG = 0, negativeG = 0;
      for (let i = 0; i < 480; i++) {
        // Hold the normal full-input angle for one second, then reverse the
        // actual rack instantly, including repeated sweeps to mechanical lock.
        const stroke = Math.max(0, Math.floor((i - 120) / 54) + 1);
        const range = stroke >= 4 ? 1 : steeringRange(state.speedKph);
        const velocity = state.velocity;
        state = sim.step(dt, {
          steer: (stroke % 2 ? -1 : 1) * range,
          throttle: Math.min(1, Math.max(0, .22 + .10 * (kph - state.speedKph))),
          stabilityMode: 'off', tractionMode: 'off',
        });
        const q = state.quaternion;
        const roll = Math.atan2(2 * (q.w * q.z + q.x * q.y), 1 - 2 * (q.x * q.x + q.z * q.z));
        peakRoll = Math.max(peakRoll, Math.abs(roll) * 180 / Math.PI);
        const g = ((state.velocity.x - velocity.x) * Math.cos(state.heading) -
          (state.velocity.z - velocity.z) * Math.sin(state.heading)) / (9.81 * dt);
        positiveG = Math.max(positiveG, g);
        negativeG = Math.min(negativeG, g);

        const [fl, fr, rl, rr] = state.wheels.map(w => w.normalLoad);
        const left = fl + rl, right = fr + rr;
        assert.ok(left > 0 && right > 0, kph + ' km/h unloaded an entire side');
        peakTransfer = Math.max(peakTransfer, Math.abs(left - right) / (left + right));
        assert.ok(state.wheels.every(w => !w.grounded || w.surface === 'asphalt') && Math.abs(state.position.x) < 200);
        assert.equal(state.recoveryCount, 0);
      }
      assert.ok(positiveG > 1 && negativeG < -minG, kph + ' km/h did not load both sides');
      assert.ok(peakTransfer > .45 && peakRoll > .75 && peakRoll < 8,
        kph + ' km/h load transfer ' + peakTransfer + ', roll ' + peakRoll + '°');
    }
  } finally {
    sim.dispose();
  }
});

test('rejoining asphalt over a kerb while sliding on grass keeps the chassis upright', async t => {
  // A level straight with the production 55 mm kerb and space to turn around
  // on grass. Both barriers are more than 100 m from the driven path.
  const pad = flatPad();
  const at = distance => ({
    ...pad.at(distance), width: 206, leftWidth: 6, rightWidth: 200, kerbPositive: 1.08,
    barrierPositive: 240, barrierNegative: 220, horizontalPerMetre: 1, curvature: 0,
  });
  const track = {
    length: pad.length, at,
    points: Array.from({ length: 500 }, (_, i) => at(i * pad.length / 500)),
    sample(x, z) { return { ...at(z), lateral: x, onRoad: x > -200 && x < 6 }; },
    surfaceAt(x, z) {
      const p = at(z), section = crossSection(p, x);
      return { height: section.height, normal: sectionNormal(p, x, section, p, p),
        surface: section.surface, distance: p.distance, lateral: x };
    },
  };
  const sim = await createPhysics(track, 300);
  t.after(() => sim.dispose());
  let time = 0;
  const host = new EventTarget();
  host.performance = { now: () => time };
  const input = createInput(host);
  t.after(() => input.dispose());
  function key(code, pressed) {
    const event = new Event(pressed ? 'keydown' : 'keyup', { cancelable: true });
    Object.assign(event, { code });
    Object.defineProperty(event, 'timeStamp', { value: time });
    host.dispatchEvent(event);
  }

  let state = sim.getState(), turnedOut = false, turnedBack = false;
  let grass = false, kerbTime = null, asphalt = false, peakRoll = 0;
  key('KeyW', true);
  for (let i = 0; i < 3600; i++) {
    if (!turnedOut && state.speedKph >= 170) {
      key('KeyA', true);
      turnedOut = true;
    }
    if (!turnedBack && state.lateral >= 15) {
      key('KeyW', false);
      key('KeyA', false);
      key('KeyD', true);
      turnedBack = true;
    }
    input.sample();
    time += 1000 / 120;
    state = sim.step(1 / 120, input.sampleStep, time);
    assert.ok(Math.abs(state.lateral) < 100 && state.position.z < 2400, 'left the clear straight');
    assert.equal(state.recoveryCount, 0);
    grass ||= state.wheels.every(w => w.grounded && w.surface === 'grass');
    if (kerbTime === null && grass && turnedBack && state.velocity.x < 0 &&
        state.wheels.some(w => w.kerbCoverage > 0.15)) {
      assert.ok(state.speedKph > 65, 'the car must cross the kerb at speed');
      const sideSpeed = state.velocity.x * Math.cos(state.heading) - state.velocity.z * Math.sin(state.heading);
      assert.ok(Math.abs(sideSpeed) > 1.5, 'the car must still be sliding sideways at the kerb');
      kerbTime = time;
    }
    if (kerbTime === null) continue;
    const q = state.quaternion;
    const roll = Math.atan2(2 * (q.w * q.z + q.x * q.y), 1 - 2 * (q.x ** 2 + q.z ** 2));
    peakRoll = Math.max(peakRoll, Math.abs(roll) * 180 / Math.PI);
    asphalt ||= state.wheels.every(w => w.grounded && w.surface === 'asphalt');
    if (time - kerbTime >= 2000) break;
  }
  assert.ok(kerbTime !== null && time - kerbTime >= 2000, 'must observe the full reentry');
  assert.ok(peakRoll < 25, 'reentry roll reached ' + peakRoll + '°');
  assert.ok(asphalt, 'all four tyres must regain asphalt contact');
});
