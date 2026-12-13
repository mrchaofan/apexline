import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPhysics } from '../src/physics.js';
import { createInput } from '../src/input.js';
import { modulateBrake } from '../src/driver-assists.js';
import { VEHICLE_SPEC } from '../src/vehicle-spec.js';
import { flatPad } from '../test-support/flat-pad.js';

test('an ABS valve continues to rebuild pressure after slip stabilises below its target', () => {
  const speed = 15, radius = 0.325, slip = 0.08;
  const wheel = { omega: (1 - slip) * speed / radius, radius, absPressure: 0.72,
    absActive: true, previousBrakeSlip: slip };
  for (let tick = 0; tick < 12; tick++) modulateBrake(wheel, 1, true, speed, 1 / 120);
  assert.ok(wheel.absPressure > 0.8);
  const before = wheel.absPressure;
  wheel.omega = 0.84 * speed / radius;
  modulateBrake(wheel, 1, true, speed, 1 / 120);
  assert.ok(wheel.absPressure < before);
});

test('turn-in alone cannot dump ABS pressure on freely rolling front wheels', async () => {
  const dt = 1 / 120;
  const sim = await createPhysics(flatPad(), 250);
  try {
    for (const steer of [-0.8, 0.8]) {
      let state = sim.reset(250);
      for (let i = 0; i < 2000 && state.speedKph < 80; i++) state = sim.step(dt, { throttle: 1 });
      assert.ok(state.speedKph >= 80);
      assert.ok(state.wheels.slice(0, 2).every(w => Math.abs(w.longitudinalSlip) < 0.01));
      const controls = { brake: 1, steer, absEnabled: true, stabilityMode: 'off' };
      state = sim.step(dt, controls);
      for (const wheel of state.wheels.slice(0, 2)) {
        assert.equal(wheel.absPressure, 1);
        assert.equal(wheel.absActive, false);
      }
      let frontIntervened = false;
      for (let i = 0; i < 40; i++) {
        state = sim.step(dt, controls);
        frontIntervened ||= state.wheels.slice(0, 2).some(w => w.absActive);
      }
      assert.ok(frontIntervened, 'continued hard braking should trigger wheel-slip control');
      state = sim.step(dt, { ...controls, brake: 0 });
      assert.ok(state.wheels.every(w => w.absPressure === 0 && !w.absActive));
    }
  } finally {
    sim.dispose();
  }
});

test('cornering ABS responds to combined tread slip under pressure in either travel direction', () => {
  for (const speed of [-30, 30]) {
    function pressure(slip, angle, pedal = 1, enabled = true) {
      const radius = 0.325;
      const wheel = { radius, omega: speed * (1 - slip) / radius, lateralSlip: angle,
        previousBrakeSlip: slip, absPressure: pedal, absActive: false };
      return modulateBrake(wheel, pedal, enabled, speed, 1 / 120);
    }
    for (const angle of [-0.18, 0.18]) {
      assert.equal(pressure(0, angle), 1, 'a rolling wheel can receive the whole pedal request');
      assert.equal(pressure(0.07, angle, 0), 0);
      assert.equal(pressure(0.07, angle, 1, false), 1);
      assert.equal(pressure(0.07, 0), 1);
      assert.ok(pressure(0.07, angle) < 1, 'combined slip needs pressure relief before straight-line lock');
      assert.equal(pressure(0.07, angle, 0.25), 0.25, 'a trailing pedal already leaves grip for the turn');
    }
  }
});

test('a 139 km/h turn-in under sustained full ABS braking changes the path while slowing the car', async () => {
  const dt = 1 / 120, seconds = 0.65;
  const sim = await createPhysics(flatPad(), 250);
  function run(rackDegrees, brake) {
    let s = sim.reset(250);
    for (let tick = 0; tick < 3000 && s.speedKph < 160; tick++) s = sim.step(dt, { throttle: 1 });
    for (let tick = 0; tick < 54; tick++) s = sim.step(dt, { brake: 1 });
    const entry = s;
    assert.ok(entry.speedKph > 138 && entry.speedKph < 140);
    for (let tick = 1; tick <= Math.round(seconds / dt); tick++) {
      const steer = rackDegrees / VEHICLE_SPEC.steeringLockDegrees * Math.min(1, tick * dt / 0.10);
      s = sim.step(dt, { steer, brake, absEnabled: true });
    }
    const course = state => Math.atan2(state.velocity.x, state.velocity.z);
    return {
      turn: -Math.sign(rackDegrees) * (course(s) - course(entry)) * 180 / Math.PI,
      decelG: (entry.speedKph - s.speedKph) / (3.6 * seconds * 9.81),
    };
  }
  try {
    for (const side of [-1, 1]) {
      for (const [rack, minFraction] of [[3, 0.85], [8, 0.85], [36, 0.60]]) {
        const fullBrake = run(side * rack, 1), coast = run(side * rack, 0);
        // Compare velocity headings, so rotating the chassis on a straight
        // trajectory cannot satisfy the lane-change requirement.
        assert.ok(coast.turn > 10);
        assert.ok(fullBrake.turn > minFraction * coast.turn && fullBrake.turn < coast.turn,
          `rack ${side * rack}°: full brake ${fullBrake.turn}°, coasting ${coast.turn}°`);
        assert.ok(fullBrake.decelG > 0.90 && fullBrake.decelG > coast.decelG + 0.5);
      }
    }
  } finally {
    sim.dispose();
  }
});


test('a high-speed straight stop remains stable after a small thumb correction has fully returned to centre', async () => {
  const sim = await createPhysics(flatPad({ straight: 4500 }), 250);
  const dt = 1 / 120, degrees = 180 / Math.PI;
  const pad = { index: 0, id: 'test Xbox', mapping: 'standard', axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 17 }, () => ({ value: 0 })) };

  function run(side, brake) {
    let time = 0, command;
    const host = new EventTarget();
    host.performance = { now: () => time };
    host.navigator = { getGamepads: () => [pad] };
    const input = createInput(host);
    function step(stick, rt, lt) {
      pad.axes[0] = stick;
      pad.buttons[7].value = rt;
      pad.buttons[6].value = lt;
      input.sample();
      time += dt * 1000;
      return sim.step(dt, (from, to, kph, motion) => {
        command = input.sampleStep(from, to, kph, motion);
        return { ...command, absEnabled: true, tractionMode: 'off', stabilityMode: 'off' };
      }, time);
    }
    try {
      let state = sim.reset(250);
      pad.axes[0] = pad.buttons[6].value = pad.buttons[7].value = 0;
      input.sample();
      for (let i = 0; i < 4000 && state.speedKph < 220; i++) state = step(0, 1, 0);
      assert.ok(state.speedKph >= 220);
      for (let i = 0; i < 6; i++) state = step(.30 * side, 1, 0);
      if (side) assert.ok(side * state.steering * 36 > .07 && side * state.steering * 36 < .15);
      for (let i = 0; i < 18; i++) state = step(0, 1, 0);
      assert.equal(state.steering, 0, 'the rack must already be centred before braking');
      const entry = state, course = Math.atan2(entry.velocity.x, entry.velocity.z);
      let peakYaw = 0, peakHeading = 0, travelled = 0, lateral = 0;
      for (let i = 0; i < 960; i++) {
        const previous = state.position;
        state = step(0, 0, brake);
        assert.equal(command.source, 'gamepad');
        assert.equal(command.rawSteer, 0);
        assert.equal(command.targetSteer, 0);
        assert.equal(state.steering, 0);
        travelled += Math.hypot(state.position.x - previous.x, state.position.z - previous.z);
        peakYaw = Math.max(peakYaw, Math.abs(state.yawRate) * degrees);
        peakHeading = Math.max(peakHeading, Math.abs(state.heading - entry.heading) * degrees);
        lateral = (state.position.x - entry.position.x) * Math.cos(course) -
          (state.position.z - entry.position.z) * Math.sin(course);
        if (brake && state.speedKph < 1) break;
      }
      if (brake) assert.ok(state.speedKph < 1, 'the car must actually stop');
      return { peakYaw, peakHeading, travelled, lateral };
    } finally {
      input.dispose();
    }
  }

  try {
    const coasts = [-1, 1].map(side => run(side, 0));
    for (const coast of coasts) {
      assert.ok(coast.peakYaw < .4 && coast.peakHeading < .15, 'the unbraked disturbance must be small');
    }
    for (const brake of [.65, .85, 1]) {
      const clean = run(0, brake);
      assert.ok(clean.peakYaw < .01 && Math.abs(clean.lateral) < .05);
      if (brake === 1) assert.ok(clean.travelled > 116 && clean.travelled < 153, 'dry full-brake distance at 220 km/h');
      const stops = [-1, 1].map(side => run(side, brake));
      for (const [i, stop] of stops.entries()) {
        const label = 'LT ' + brake + ', side ' + (i ? 1 : -1);
        assert.ok(stop.peakYaw < coasts[i].peakYaw + 1.25, label + ' amplified yaw to ' + stop.peakYaw + ' deg/s');
        assert.ok(stop.peakHeading < 2 && Math.abs(stop.lateral) < 1.8,
          label + ' turned ' + stop.peakHeading + ' deg and deviated ' + stop.lateral + ' m');
        assert.ok(Math.abs(stop.travelled - clean.travelled) < clean.travelled * .02,
          label + ' changed the straight stopping distance by more than 2%');
      }
      assert.ok(Math.abs(stops[0].lateral + stops[1].lateral) < .15, 'mirrored corrections should give mirrored stops');
    }
  } finally {
    sim.dispose();
  }
});
