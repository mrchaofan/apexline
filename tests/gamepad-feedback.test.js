import test from 'node:test';
import assert from 'node:assert/strict';
import { createGamepadFeedback } from '../src/gamepad-feedback.js';
import { createInput } from '../src/input.js';
import { createPhysics } from '../src/physics.js';
import { flatPad } from '../test-support/flat-pad.js';

function testRig(actuator = {}) {
  const host = new EventTarget();
  host.document = new EventTarget();
  const pad = { index: 2, id: 'test pad', connected: true, vibrationActuator: actuator };
  host.navigator = { getGamepads: () => [null, null, pad] };
  const status = { source: 'gamepad', gamepadConnected: true, gamepadIndex: 2, gamepadName: pad.id };
  const road = {
    speedKph: 80, brake: 0, impact: 0,
    wheels: Array.from({ length: 4 }, () => ({ grounded: true, normalLoad: 3500,
      kerbCoverage: 0, slipSpeed: 0, longitudinalSlip: 0.08, lateralSlip: 0.07, absPressure: 1 })),
  };
  const feedback = createGamepadFeedback(host);
  return { host, pad, status, road, feedback, tick(ms, enabled = true) { feedback.update(road, status, enabled, ms); } };
}
function recorder() {
  return {
    calls: [], stops: 0,
    playEffect(type, options) { assert.equal(type, 'dual-rumble'); this.calls.push(options); },
    reset() { this.stops++; },
  };
}

test('feedback distinguishes kerbs, driven tyre slip, ABS and a new impact; normal running stays quiet', () => {
  const motors = recorder();
  const { road, feedback, tick } = testRig(motors);
  tick(0);
  assert.equal(motors.calls.length, 0);
  road.wheels[0].kerbCoverage = 0.7;
  road.wheels[0].grounded = false;
  tick(10);
  assert.equal(motors.calls.length, 0);
  road.wheels[0].grounded = true;
  tick(20);
  const kerb = motors.calls.at(-1);
  assert.ok(kerb.weakMagnitude > 0.12 && kerb.weakMagnitude > kerb.strongMagnitude);
  road.wheels[0].kerbCoverage = 0;
  Object.assign(road.wheels[2], { slipSpeed: 5, longitudinalSlip: 0.8 });
  tick(110);
  const spin = motors.calls.at(-1);
  assert.ok(spin.strongMagnitude > kerb.strongMagnitude && spin.weakMagnitude > 0);
  Object.assign(road.wheels[2], { slipSpeed: 0, longitudinalSlip: 0.05, lateralSlip: 0.45 });
  tick(200);
  assert.ok(motors.calls.at(-1).strongMagnitude > 0.1);
  road.wheels[2].lateralSlip = 0;
  road.brake = 1;
  Object.assign(road.wheels[0], { absActive: true, absPressure: 0.5 });
  tick(290);
  assert.ok(motors.calls.at(-1).weakMagnitude > 0.1 && motors.calls.at(-1).strongMagnitude === 0);
  road.impact = 0.85;
  tick(307);
  assert.ok(motors.calls.at(-1).strongMagnitude > 0.35);
  assert.ok(motors.calls.every(p => p.duration < 120 && p.strongMagnitude < 0.6 && p.weakMagnitude < 0.3));
  feedback.dispose();
});

test('only the selected driving pad pulses; stop, focus, visibility, standstill and disconnect preempt it', () => {
  const motors = recorder();
  const { host, pad, status, road, feedback, tick } = testRig(motors);
  road.wheels[0].kerbCoverage = 1;
  for (let i = 0; i < 120; i++) tick(i * 1000 / 120);
  assert.ok(motors.calls.length >= 10 && motors.calls.length <= 15);
  road.speedKph = 0;
  tick(1100);
  assert.equal(motors.stops, 1);
  const count = motors.calls.length;
  road.speedKph = 80;
  status.gamepadIndex = 0; tick(1200);
  status.gamepadIndex = 2; status.gamepadName = 'other pad'; tick(1300);
  status.gamepadName = pad.id; status.source = 'keyboard'; tick(1400);
  assert.equal(motors.calls.length, count);
  status.source = 'gamepad'; tick(1500);
  host.dispatchEvent(new Event('blur'));
  tick(1600);
  assert.equal(motors.calls.length, count + 1);
  assert.equal(motors.stops, 2);
  host.dispatchEvent(new Event('focus')); tick(1700);
  host.document.hidden = true; host.document.dispatchEvent(new Event('visibilitychange'));
  tick(1800);
  assert.equal(motors.stops, 3);
  host.document.hidden = false; tick(1900);
  tick(1901, false);
  assert.equal(motors.stops, 4);
  tick(2000);
  host.dispatchEvent(Object.assign(new Event('gamepaddisconnected'), { gamepad: pad }));
  assert.equal(motors.stops, 5);
  pad.connected = false; tick(2100);
  feedback.dispose();
  assert.equal(motors.calls.length, count + 4);
});

test('a late rejection cannot disable another pulse, and legacy actuators receive bounded effects', async () => {
  const motors = recorder();
  let reject;
  motors.playEffect = function (type, options) {
    this.calls.push(options);
    if (this.calls.length === 1) return new Promise((resolve, fail) => { reject = fail; });
    if (this.calls.length === 3) throw new DOMException('No dual rumble', 'NotSupportedError');
  };
  const single = { calls: [], pulse(strength, duration) { this.calls.push([strength, duration]); } };
  const { pad, road, feedback, tick } = testRig(motors);
  pad.hapticActuators = [single];
  road.wheels[1].kerbCoverage = 1;
  tick(0);
  feedback.stop();
  tick(100);
  reject(new DOMException('Old effect disconnected', 'NotSupportedError'));
  await Promise.resolve();
  tick(200);
  assert.equal(motors.calls.length, 3);
  tick(300);
  assert.equal(single.calls.length, 1);
  assert.ok(single.calls[0][0] > 0 && single.calls[0][0] < 0.3 && single.calls[0][1] < 120);
  feedback.dispose();
  assert.deepEqual(single.calls.at(-1), [0, 0]);
});

test('gamepad launch vibration follows physical rear wheelspin after the car begins moving', async () => {
  const motors = recorder();
  const { host, pad, feedback } = testRig(motors);
  pad.axes = [0, 0];
  pad.buttons = Array.from({ length: 17 }, () => ({ value: 0 }));
  let now = 0;
  host.performance = { now: () => now };
  const input = createInput(host), sim = await createPhysics(flatPad(), 250);
  try {
    input.sample();
    function step() {
      input.sample();
      now += 1000 / 120;
      const state = sim.step(1 / 120, (start, end, speed) => ({ ...input.sampleStep(start, end, speed),
        tractionMode: 'off', stabilityMode: 'off' }), now);
      feedback.update(state, input.getStatus(), true, now);
      return state;
    }
    pad.buttons[6].value = pad.buttons[7].value = 1;
    let state;
    for (let i = 0; i < 180; i++) state = step();
    assert.equal(input.getDevice(), 'gamepad');
    assert.ok(state.rpm > 7000 && state.speedKph < 0.1);
    assert.equal(motors.calls.length, 0);
    pad.buttons[6].value = 0;
    for (let i = 0; i < 120 && !motors.calls.length; i++) state = step();
    assert.ok(state.speedKph >= 1);
    assert.ok(state.wheels.slice(2).some(w => w.longitudinalSlip > 0.15));
    assert.equal(motors.calls.length, 1);
    feedback.stop();
    sim.reset(250);
    input.clear();
    pad.buttons[7].value = 0;
    input.sample();
    pad.buttons[7].value = 0.25;
    for (let i = 0; i < 600; i++) state = step();
    assert.ok(state.speedKph > 15);
    assert.equal(motors.calls.length, 1, 'a normal rolling tyre on level asphalt needs no vibration');
  } finally {
    feedback.dispose();
    input.dispose();
    sim.dispose();
  }
});
