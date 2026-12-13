import test from 'node:test';
import assert from 'node:assert/strict';
import { createInput, supportsDrivingPad } from '../src/input.js';
import { countersteerDemand, createSteeringRack, steeringTarget, steeringRange } from '../src/steering-response.js';
import { MAX_STEER } from '../src/steering.js';
import { createPhysics } from '../src/physics.js';
import { createTrack } from '../src/track.js';
import { flatPad } from '../test-support/flat-pad.js';

function devices() {
  const host = new EventTarget();
  const pad = {
    id: 'standard test pad',
    index: 0,
    axes: [0],
    buttons: Array.from({ length: 17 }, () => ({ value: 0 })),
  };
  let connected = false;
  host.document = new EventTarget();
  host.navigator = { getGamepads: () => (connected ? [pad] : []) };
  const input = createInput(host);
  function key(type, code, repeat = false, time) {
    const event = new Event(type, { cancelable: true });
    Object.assign(event, { code, repeat });
    if (time !== undefined) Object.defineProperty(event, 'timeStamp', { value: time });
    host.dispatchEvent(event);
  }
  return {
    host,
    pad,
    input,
    key,
    connect(value = true) {
      connected = value;
    },
  };
}

test('idle stick cannot steer or steal a held key, real pad commands stay linear', () => {
  const { input, pad, key, connect } = devices();
  key('keydown', 'KeyW');
  connect();
  pad.axes[0] = 0.08;
  for (let i = 0; i < 40; i++) {
    const control = input.sample(1 / 60, 65);
    assert.equal(control.source, 'keyboard');
    assert.equal(control.steer, 0);
  }
  key('keyup', 'KeyW');
  input.sample();
  pad.buttons[7].value = 0.37;
  const gas = input.sample();
  assert.equal(gas.source, 'gamepad');
  assert.equal(gas.throttle, (0.37 - 0.02) / 0.98);
  assert.equal(gas.steer, 0);
  assert.equal(gas.rawSteer, 0.08);
  pad.axes[0] = 0.55;
  pad.buttons[6].value = 0.23;
  const half = input.sample();
  assert.ok(Math.abs(half.steer - 0.5) < 1e-12);
  assert.equal(half.brake, (0.23 - 0.02) / 0.98);
  connect(false);
  assert.equal(input.sample().steer, 0);
  assert.equal(input.getDevice(), 'keyboard');
  input.dispose();
});

test('steering alone can select a centred controller immediately outside its configured dead zone', () => {
  for (const deadZone of [0.04, 0.1, 0.25]) {
    for (const direction of [-1, 1]) {
      const { input, pad, connect } = devices();
      input.setDeadZone(deadZone);
      connect();
      pad.axes[0] = direction * (deadZone + 0.02);
      assert.equal(input.sample().source, 'keyboard', 'a stick already held on connection must wait');
      pad.axes[0] = direction * deadZone;
      assert.equal(input.sample().steer, 0);
      pad.axes[0] = direction * (deadZone + 0.02);
      const turned = input.sample();
      assert.equal(turned.source, 'gamepad');
      assert.ok(Math.abs(turned.steer - (direction * 0.02) / (1 - deadZone)) < 1e-10);
      assert.equal(turned.throttle, 0);
      input.dispose();
    }
  }
});

test('reset discards held and repeated inputs, including an unreleased controller', () => {
  const { input, pad, key, connect } = devices();
  connect();
  input.sample();
  pad.axes[0] = 0.9;
  assert.equal(input.sample().source, 'gamepad');
  input.clear();
  assert.equal(input.sample().steer, 0);
  key('keydown', 'KeyD', true);
  assert.equal(input.sample().steer, 0);
  pad.axes[0] = 0;
  input.sample();
  pad.axes[0] = -0.55;
  assert.ok(Math.abs(input.sample().steer + 0.5) < 1e-12);
  input.setEnabled(false);
  assert.equal(input.sample().steer, 0);
  input.setEnabled(true);
  assert.equal(input.sample().steer, 0);
  input.dispose();
});

test('stick noise cannot take over or turn the front wheels when only RT is pressed', async () => {
  const sim = await createPhysics(createTrack(), 1500);
  try {
    for (const sign of [-1, 1]) {
      sim.reset(1500);
      const { host, input, pad, connect, key } = devices();
      let time = 0;
      host.performance = { now: () => time };
      connect();
      key('keydown', 'KeyW', false, time);
      pad.axes[0] = sign * .097;
      input.sample();
      key('keyup', 'KeyW', false, time);
      for (const device of ['keyboard', 'gamepad']) {
        if (device === 'gamepad') pad.buttons[7].value = .36;
        for (let i = 0; i < 120; i++) {
          pad.axes[0] = sign * (i % 2 ? .103 : .097);
          const request = input.sample();
          assert.equal(request.source, device);
          assert.equal(request.steer, 0);
          assert.equal(input.getStatus().previewSteer, 0);
          time += 1000 / 120;
          const state = sim.step(1 / 120, input.sampleStep, time);
          assert.equal(state.steering, 0);
          assert.ok(state.wheels.slice(0, 2).every(w => w.steer === 0));
        }
      }
      assert.ok(sim.getState().throttle > .34, 'RT still drives the car');
      pad.axes[0] = sign * .13;
      nearAxis(input.sample().steer, sign * .03 / .9);
      pad.axes[0] = sign * .103;
      nearAxis(input.sample().steer, sign * .003 / .9);
      input.dispose();
    }
  } finally {
    sim.dispose();
  }
});

test('paused calibration uses the same edge-noise gate and changing the dead zone immediately recalibrates a held stick', () => {
  const { input, pad, connect } = devices();
  connect();
  input.setEnabled(false);
  pad.axes[0] = .097;
  input.sample();
  pad.axes[0] = .103;
  assert.equal(input.getStatus().previewSteer, 0);
  input.sample();
  assert.equal(input.getStatus().previewSteer, 0);
  // The new dead zone excludes the old neutral reference. Holding still
  // must expose the full linear target without a second stick excursion.
  input.setDeadZone(.04);
  nearAxis(input.getStatus().previewSteer, (.103 - .04) / .96);
  input.sample();
  nearAxis(input.getStatus().previewSteer, (.103 - .04) / .96);
  input.setDeadZone(.15);
  assert.equal(input.getStatus().previewSteer, 0);
  pad.axes[0] = .148;
  input.sample();
  pad.axes[0] = .152;
  input.sample();
  assert.equal(input.getStatus().previewSteer, 0);
  pad.axes[0] = .17;
  input.sample();
  pad.axes[0] = .152;
  input.sample();
  nearAxis(input.getStatus().previewSteer, .002 / .85);
  input.setDeadZone(0);
  pad.axes[0] = -.00001;
  input.sample();
  nearAxis(input.getStatus().previewSteer, -.00001);
  assert.equal(input.getStatus().appliedSteer, 0);
  input.dispose();
});

test('touch, key takeover, simultaneous opposite keys and pointer cancellation', () => {
  const { input, key } = devices();
  input.setTouch('right', true, 0, 17);
  for (let i = 0; i < 40; i++) input.sample();
  key('keydown', 'KeyA');
  const left = input.sample();
  assert.equal(left.source, 'keyboard');
  assert.equal(left.rawSteer, -1);
  assert.ok(left.steer < 0);
  key('keydown', 'KeyD');
  assert.equal(input.sample().rawSteer, 1);
  key('keyup', 'KeyD');
  assert.equal(input.sample().rawSteer, -1);
  input.setTouch('right', true, 0, 33);
  assert.equal(input.sample().source, 'touch');
  input.setTouch('right', false, 0, 33, true);
  assert.equal(input.sample().steer, 0);
  input.setTouch('gas', true, 0, 17);
  input.clear();
  const clear = input.sample();
  assert.equal(clear.steer, 0);
  assert.equal(clear.throttle, 0);
  assert.deepEqual(input.getStatus().keys, []);
  input.dispose();
});

test('releasing the last brake key or finger clears brake pressure before turn-in', () => {
  for (const source of ['keyboard', 'touch']) {
    const { input, key } = devices();
    function setBrake(down) {
      if (source === 'keyboard') key(down ? 'keydown' : 'keyup', 'KeyS');
      else input.setTouch('brake', down);
    }
    setBrake(true);
    for (let i = 0; i < 15; i++) input.sample();
    setBrake(false);
    if (source === 'keyboard') key('keydown', 'KeyD');
    else input.setTouch('right', true);
    const released = input.sample(1 / 144, 8);
    assert.equal(released.brakeHeld, false);
    assert.equal(released.brake, 0);
    assert.ok(released.steer > 0);
    setBrake(true);
    assert.equal(input.sample().brakeHeld, true);
    input.setEnabled(false);
    assert.equal(input.sample().brakeHeld, false);
    input.dispose();
  }
});

test('digital launch pedals stay independent through start and brake release, in either press order', () => {
  for (const device of ['keyboard', 'touch']) {
    for (const brakeFirst of [true, false]) {
      const { input, key } = devices();
      function setPedal(action, down) {
        if (device === 'touch') input.setTouch(action, down);
        else key(down ? 'keydown' : 'keyup', action === 'gas' ? 'KeyW' : 'KeyS');
      }
      input.setEnabled(true); // Ready on the grid.
      if (brakeFirst) {
        setPedal('brake', true);
        for (let i = 0; i < 20; i++) input.sample();
      }
      setPedal('gas', true);
      input.setEnabled(true); // W starts the session.
      if (!brakeFirst) setPedal('brake', true);
      const first = input.sample();
      assert.ok(first.brakeHeld && first.throttle > 0 && first.brake > 0);
      for (let i = 0; i < 30; i++) input.sample();
      const held = input.sample();
      assert.equal(held.throttle, 1);
      assert.equal(held.brake, 1);
      setPedal('brake', false);
      const released = input.sample();
      assert.equal(released.throttle, 1);
      assert.equal(released.brakeHeld, false);
      assert.equal(released.brake, 0);
      for (let i = 0; i < 10; i++) input.sample();
      assert.equal(input.sample().brake, 0);
      assert.equal(input.sample().throttle, 1);
      input.dispose();
    }
  }
});

test('both gamepad triggers keep their full independent range during a brake-held launch', () => {
  const { input, pad, connect } = devices();
  input.setTriggerDeadZone(0); // raw passthrough for a controller that rests at zero
  connect();
  input.sample();
  for (const [gas, brake] of [[0, 1], [0.35, 1], [0.81, 0.47], [1, 1], [1, 0]]) {
    pad.buttons[7].value = gas;
    pad.buttons[6].value = brake;
    const pedals = input.sample();
    assert.equal(pedals.source, 'gamepad');
    assert.equal(pedals.throttle, gas);
    assert.equal(pedals.brake, brake);
    assert.equal(pedals.brakeHeld, brake > 0);
  }
  input.dispose();
});

test('trigger noise does not toggle brake intent or reduce linear brake resolution', () => {
  const { input, pad, connect } = devices();
  input.setTriggerDeadZone(0);
  connect();
  input.sample();
  pad.axes[0] = 0.3;
  for (const [value, held] of [[0.04, false], [0.06, true], [0.04, true], [0.03, false]]) {
    pad.buttons[6].value = value;
    const control = input.sample();
    assert.equal(control.source, 'gamepad');
    assert.equal(control.brake, value);
    assert.equal(control.brakeHeld, held);
  }
  input.dispose();
});

test('touch reports one release when the last brake finger lifts, including between samples', () => {
  const { input } = devices();
  input.setTouch('brake', true, 0, 1);
  for (let i = 0; i < 15; i++) input.sample();
  const previous = input.sample();
  input.setTouch('brake', true, 0, 2);
  input.setTouch('brake', false, 0, 1, true);
  const overlap = input.sample();
  assert.equal(overlap.brake, 1);
  assert.equal(overlap.brakeReleaseId, previous.brakeReleaseId);
  input.setTouch('brake', false, 0, 2);
  input.setTouch('brake', true, 0, 3);
  const next = input.sample();
  assert.equal(next.brakeHeld, true);
  assert.equal(next.brakeReleaseId, previous.brakeReleaseId + 1);
  input.dispose();
});

test('raw digital steering, both pedals and handbrake report every switch on the first poll', () => {
  for (const source of ['keyboard', 'touch']) {
    const { input, key } = devices();
    function set(action, code, down) {
      if (source === 'keyboard') key(down ? 'keydown' : 'keyup', code);
      else input.setTouch(action, down);
    }
    set('gas', 'KeyW', true);
    set('brake', 'KeyS', true);
    set('handbrake', 'Space', true);
    set('right', 'KeyD', true);
    const held = input.sample();
    assert.deepEqual([held.steer, held.throttle, held.brake, held.handbrake], [1, 1, 1, 1]);
    set('left', 'KeyA', true);
    assert.equal(input.sample().steer, -1);
    set('left', 'KeyA', false);
    assert.equal(input.sample().steer, 1);
    set('right', 'KeyD', false);
    set('gas', 'KeyW', false);
    set('brake', 'KeyS', false);
    set('handbrake', 'Space', false);
    const up = input.sample();
    assert.deepEqual([up.steer, up.throttle, up.brake, up.handbrake], [0, 0, 0, 0]);
    input.dispose();
  }
});

test('zero dead zone preserves every active stick value without letting a resting pad take over', () => {
  const { host, input, pad, connect } = devices();
  let time = 0;
  host.performance = { now: () => ++time };
  input.setDeadZone(0);
  connect();
  pad.axes[0] = 0.004;
  assert.equal(input.sample().source, 'keyboard');
  pad.buttons[7].value = 0.5;
  for (const x of [0.004, 0.00401, 0, -0.00001, -0.59, 1, -1]) {
    pad.axes[0] = x;
    const live = input.sample();
    assert.equal(live.source, 'gamepad');
    assert.equal(live.steer, x);
    assert.equal(input.sampleStep(time, time + 1).targetSteer, steeringTarget(x, 0));
  }
  input.dispose();
});

test('complete digital taps between rendering frames land in their own physics steps', () => {
  for (const source of ['keyboard', 'touch']) {
    const { host, input, key } = devices();
    host.performance = { now: () => 120 };
    function set(action, code, down, time) {
      if (source === 'keyboard') key(down ? 'keydown' : 'keyup', code, false, time);
      else input.setTouch(action, down, time);
    }
    const tick = 1000 / 120, start = 60;
    set('right', 'KeyD', true, start);
    set('gas', 'KeyW', true, start + 1);
    set('gas', 'KeyW', false, start + 3);
    set('right', 'KeyD', false, start + 4);
    set('left', 'KeyA', true, start + 2 * tick);
    set('left', 'KeyA', false, start + 3 * tick);
    assert.equal(input.sample().rawSteer, 0, 'live poll sees the released keys');
    const [first, released, opposite, unwind] = Array.from({ length: 4 }, (_, i) =>
      input.sampleStep(start + i * tick, start + (i + 1) * tick, 160));
    nearAxis(first.throttle, 2 / tick);
    if (source === 'keyboard') {
      assert.ok(first.steer > 0 && first.steer < steeringRange(160));
      assert.equal(first.targetSteer, 0);
      assert.ok(released.steer >= 0 && released.steer < first.steer);
      nearAxis(opposite.targetSteer, -steeringRange(160));
      assert.ok(opposite.steer < 0 && unwind.steer <= 0);
    } else {
      nearAxis(first.steer, 4 / tick);
      assert.deepEqual([released.steer, opposite.steer, unwind.steer], [0, -1, 0]);
    }
    set('right', 'KeyD', true, start + 5 * tick);
    input.setEnabled(false);
    input.setEnabled(true);
    assert.equal(input.sampleStep(start + 5 * tick, start + 6 * tick, 160).steer, 0);
    input.dispose();
  }
});

test('the physical front wheels on Kemmel follow the speed-limited keyboard command in both profiles', async () => {
  const sim = await createPhysics(createTrack(), 1500);
  const { host, input, key } = devices();
  const dt = 1 / 120, tick = 1000 / 120;
  let clock = 0;
  host.performance = { now: () => clock };
  try {
    for (const profile of ['tap', 'direct']) {
      let state = sim.reset(1500);
      input.clear();
      input.setKeyboardSteering(profile);
      clock = 0;
      const step = () => {
        input.sample();
        clock += tick;
        return sim.step(dt, input.sampleStep, clock);
      };
      key('keydown', 'KeyW', false, clock);
      for (let i = 0; i < 3000 && state.speedKph < 175; i++) state = step();
      assert.ok(state.speedKph >= 175);
      key('keydown', 'KeyD', false, clock);
      for (let i = 0; i < 48; i++) {
        state = step();
        const [left, right] = state.wheels;
        const rack = Math.atan(2 / (1 / Math.tan(left.steer) + 1 / Math.tan(right.steer)));
        nearAxis(rack, -MAX_STEER * state.steering);
        assert.ok(state.steering > 0 && state.steering * 36 < 3.5, 'high speed uses the road-speed range');
        if (i === 0) assert.ok(state.steering < .5 * steeringRange(175), 'steering starts progressively');
      }
      assert.ok(state.steering * 36 > 1, 'a sustained key builds usable front-wheel angle');
      const held = state.steering;
      key('keyup', 'KeyD', false, clock);
      state = step();
      assert.ok(state.steering < held && state.steering >= 0);
      for (let i = 0; i < 25; i++) state = step();
      assert.equal(state.steering, 0);
    }
  } finally {
    input.dispose();
    sim.dispose();
  }
});

test('fixed steps replay a device handover without reviving held keys or old touches', () => {
  const { host, input, key } = devices();
  host.performance = { now: () => 100 };
  key('keydown', 'KeyW', false, 1);
  input.setTouch('right', true, 11, 5);
  input.setTouch('gas', true, 12, 6);
  key('keydown', 'KeyA', false, 23);
  key('keyup', 'KeyW', false, 26);
  input.setTouch('right', false, 28, 5);
  input.setTouch('gas', false, 29, 6);
  key('keyup', 'KeyA', false, 34);
  const solo = devices();
  solo.host.performance = { now: () => 100 };
  solo.key('keydown', 'KeyA', false, 23);
  solo.key('keyup', 'KeyA', false, 34);
  const tick = 1000 / 120;
  const owners = ['keyboard', 'touch', 'keyboard', 'keyboard', 'keyboard'];
  const gas = [.88, .88, .76, 0, 0];
  for (let i = 0; i < owners.length; i++) {
    const start = i * tick, end = (i + 1) * tick;
    const c = input.sampleStep(start, end, 160);
    const keyboard = solo.input.sampleStep(start, end, 160);
    const touchMs = Math.max(0, Math.min(end, 23) - Math.max(start, 11));
    assert.equal(c.source, owners[i]);
    nearAxis(c.throttle, gas[i]);
    nearAxis(c.steer, touchMs / tick + keyboard.steer);
  }
  input.dispose();
  solo.input.dispose();
});

test('keyboard profiles share normal steering limits and reverse smoothly through centre', () => {
  const { host, input, key, connect, pad } = devices();
  host.performance = { now: () => 2000 };
  const tick = 1000 / 120;
  const at = (i, speed) => input.sampleStep(i * tick, (i + 1) * tick, speed);
  for (const profile of ['tap', 'direct']) {
    input.setKeyboardSteering(profile);
    for (const speed of [25, 175]) {
      const range = steeringRange(speed);
      for (const [code, sign] of [['KeyA', -1], ['KeyD', 1]]) {
        input.clear();
        key('keydown', code, false, 0);
        let previous = 0;
        for (let i = 0; i < 72; i++) {
          const s = at(i, speed);
          assert.equal(s.rawSteer, sign);
          nearAxis(s.targetSteer, sign * range);
          assert.ok(s.steer * sign >= previous - 1e-12 && s.steer * sign <= range + 1e-12);
          if (i === 0) assert.ok(s.steer * sign > 0 && s.steer * sign < range / 2);
          previous = s.steer * sign;
        }
        nearAxis(previous, range);
        key('keydown', code === 'KeyA' ? 'KeyD' : 'KeyA', false, 72 * tick);
        const unwinding = at(72, speed);
        assert.ok(unwinding.steer * sign < range && unwinding.steer * sign > 0);
        nearAxis(unwinding.targetSteer, -sign * range);
        for (let i = 73; i < 144; i++) {
          const s = at(i, speed);
          assert.ok(s.steer * sign <= previous + 1e-12);
          previous = s.steer * sign;
        }
        nearAxis(previous, -range);
        key('keyup', 'KeyA', false, 144 * tick);
        key('keyup', 'KeyD', false, 144 * tick);
        assert.ok(at(144, speed).steer * sign > -range);
        for (let i = 145; i < 175; i++) at(i, speed);
        assert.equal(at(175, speed).steer, 0);
      }
    }
  }
  // Keyboard preferences do not alter the analogue ramp or stick sensitivity.
  input.clear();
  connect();
  input.sample();
  pad.axes[0] = 0.55;
  nearAxis(input.sample().steer, .5);
  const sampled = input.sampleStep(2000, 2000 + tick, 190);
  nearAxis(sampled.targetSteer, steeringTarget(.5, 190));
  const fresh = responseRig();
  fresh.poll(0, .5, 0, 0);
  nearAxis(sampled.steer, fresh.tick(0, 190).steer);
  fresh.input.dispose();
  input.dispose();
});

test('a complete sub-tick key press retains its physical travel and starts unwinding at the release edge', () => {
  const tick = 1000 / 120;
  for (const profile of ['tap', 'direct']) {
    const replay = (until) => {
      const { host, input, key } = devices();
      host.performance = { now: () => 100 };
      input.setKeyboardSteering(profile);
      key('keydown', 'KeyA', false, 1);
      key('keyup', 'KeyA', false, until);
      const samples = Array.from({ length: 30 }, (_, i) => input.sampleStep(i * tick, (i + 1) * tick, 175));
      input.dispose();
      return samples;
    };
    const short = replay(5), held = replay(9);
    assert.equal(short[0].rawSteer, 0);
    assert.equal(short[0].targetSteer, 0);
    assert.ok(held[0].steer < short[0].steer && short[0].steer < 0);
    assert.ok(short.every(s => s.steer <= 0));
    assert.equal(short.at(-1).steer, 0);
  }
});

test('a 100–180 ms A or D press at 60 and 70 km/h uses the front tyres on Kemmel', async () => {
  const sim = await createPhysics(createTrack(), 1500);
  const { host, key, input } = devices();
  input.setKeyboardSteering('tap');
  const tick = 1000 / 120;
  let clock = 0;
  host.performance = { now: () => clock };
  try {
    for (const [speed, code, sign] of [[60, 'KeyA', -1], [60, 'KeyD', 1], [70, 'KeyA', -1], [70, 'KeyD', 1]]) {
      let s = sim.reset(1500);
      for (let i = 0; i < 1000 && s.speedKph < speed; i++) s = sim.step(1 / 120, { throttle: 1 });
      assert.ok(s.speedKph >= speed && s.speedKph < speed + 1);
      const initialCourse = Math.atan2(s.velocity.x, s.velocity.z);
      input.clear();
      clock = 0;
      key('keydown', code, false, 0);
      const [min100, max100, min175, max175] = speed === 60 ? [5, 10, 9, 15] : [2.75, 5, 4.2, 7];
      let firstAngle = 0, heldAngle = 0, previousAngle = 0;
      for (let i = 1; i <= 60; i++) {
        clock = i * tick;
        if (i === 22) key('keyup', code, false, 180);
        input.sample();
        s = sim.step(1 / 120, input.sampleStep, clock);
        const angle = s.steering * sign * 36;
        if (i === 12) {
          firstAngle = angle;
          assert.ok(firstAngle > min100 && firstAngle < max100, '100 ms should already steer usefully at ' + speed);
        }
        if (i === 21) {
          heldAngle = angle;
          const front = s.wheels.slice(0, 2);
          const maxSlip = Math.max(...front.map(w => Math.abs(w.lateralSlip))) * 180 / Math.PI;
          const sideForce = front.reduce((sum, w) => sum + w.bodyLateralForce, 0);
          assert.ok(heldAngle > firstAngle && heldAngle > min175 && heldAngle < max175, 'turn builds with key duration');
          assert.ok(maxSlip > 2.8 && maxSlip < 14, 'front tyres generate useful slip at ' + speed);
          assert.ok(-sign * sideForce > 5500, 'front axle should produce cornering force');
        }
        if (i === 23) assert.ok(angle < heldAngle && angle >= 0, 'release starts during the first physics step');
        if (i > 23) assert.ok(angle >= 0 && angle <= previousAngle + 1e-10, 'release unwinds continuously');
        previousAngle = angle;
      }
      assert.equal(s.steering, 0);
      const course = Math.atan2(s.velocity.x, s.velocity.z) - initialCourse;
      assert.ok(-sign * Math.atan2(Math.sin(course), Math.cos(course)) > 2 * Math.PI / 180);
      assert.ok(s.wheels.every(w => w.grounded && w.surface === 'asphalt'));
    }
  } finally {
    input.dispose();
    sim.dispose();
  }
});

test('both keyboard profiles replay the same Kemmel trajectory at 6, 30, 60 and 120 Hz', async () => {
  const events = [
    [101, 'keydown', 'KeyD'], [142, 'keyup', 'KeyD'],
    [246, 'keydown', 'KeyA'], [284, 'keyup', 'KeyA'],
    [409, 'keydown', 'KeyD'], [557, 'keyup', 'KeyD'],
    [557, 'keydown', 'KeyA'], [740, 'keyup', 'KeyA'],
  ];
  const sim = await createPhysics(createTrack(), 1500);
  function replay(fps, mode) {
    const { host, key, input } = devices();
    input.setKeyboardSteering(mode);
    let s = sim.reset(1500);
    for (let i = 0; i < 3000 && s.speedKph < 175; i++) s = sim.step(1 / 120, { throttle: 1 });
    assert.ok(s.speedKph >= 175);
    let frameEnd = 0, next = 0;
    host.performance = { now: () => frameEnd };
    key('keydown', 'KeyW', false, 0);
    const controls = [], poses = [];
    for (let frame = 1; frame <= fps; frame++) {
      frameEnd = frame * 1000 / fps;
      while (next < events.length && events[next][0] <= frameEnd) {
        const [time, type, code] = events[next++];
        key(type, code, false, time);
      }
      input.sample();
      s = sim.step(1 / fps, (start, end, speedKph, motion) => {
        const c = input.sampleStep(start, end, speedKph, motion);
        controls.push(c.steer);
        return c;
      }, frameEnd);
      if (frame % (fps / 6) === 0) poses.push([s.position.x, s.position.z, s.heading]);
    }
    input.dispose();
    return { controls, poses };
  }
  try {
    const firstPress = [];
    for (const mode of ['tap', 'direct']) {
      const reference = replay(120, mode);
      const { controls } = reference;
      assert.ok(controls.slice(0, 12).every(angle => angle === 0));
      assert.ok(controls[16] > controls[12] && controls[12] > 0);
      assert.ok(controls[18] < controls[16], 'key release starts unwinding');
      assert.ok(controls[35] < 0, 'opposite key produces an opposite correction');
      assert.equal(controls.at(-1), 0, 'last stroke settles back to centre');
      firstPress.push(controls[12]);
      for (const fps of [6, 30, 60]) {
        const result = replay(fps, mode);
        for (let i = 0; i < controls.length; i++) nearAxis(result.controls[i], controls[i]);
        assert.deepEqual(result.poses, reference.poses);
      }
    }
    assert.ok(firstPress[1] > firstPress[0], 'the quick keyboard preset builds faster');
  } finally {
    sim.dispose();
  }
});

test('the calibrated stick target stays linear and symmetric to both adjustable endpoints', () => {
  const { input, pad, connect } = devices();
  connect();
  input.sample();
  input.setSteeringEnd(.90);
  for (const [raw, target] of [[.26, .2], [.5, .5], [.90, 1], [-.90, -1], [-1, -1],
    [-.5, -.5], [-.26, -.2], [0, 0], [1, 1]]) {
    pad.axes[0] = raw;
    const observed = input.sample();
    assert.equal(observed.rawSteer, raw);
    assert.ok(Math.abs(observed.steer - target) < 1e-12);
  }
  for (const [value, expected] of [[.2, .8], [2, 1], [NaN, 1]]) {
    input.setSteeringEnd(value);
    assert.equal(input.getStatus().steeringEnd, expected);
  }
  input.dispose();
});

test('Rapier executes the integrated stick and pedal requests on the moving Cayman', async () => {
  const { host, input, pad, connect } = devices();
  const sim = await createPhysics(createTrack(), 1500);
  const dt = 1 / 120, tickMs = dt * 1000;
  let now = 0;
  host.performance = { now: () => now };
  try {
    connect();
    input.sample();
    pad.buttons[7].value = 1;
    input.sample();
    let state = sim.getState();
    for (let i = 0; i < 1500 && state.speedKph < 70; i++) {
      now += tickMs;
      state = sim.step(dt, input.sampleStep, now);
    }
    assert.ok(state.speedKph >= 70);
    pad.buttons[7].value = .51;
    pad.buttons[6].value = .265;
    input.setSteeringEnd(.9);
    let priorSteer = 0;
    for (const [raw, destination] of [[-.5, -.5], [.5, .5], [-.9, -1], [.9, 1], [0, 0]]) {
      const targetAngles = [];
      pad.axes[0] = raw;
      input.sample();
      // Allow time to reverse and settle at the speed-dependent endpoint.
      const holdTicks = Math.abs(destination) === 1 ? 72 : 34;
      for (let i = 0; i < holdTicks; i++) {
        targetAngles.push(steeringTarget(destination, state.speedKph));
        now += tickMs;
        state = sim.step(dt, input.sampleStep, now);
        const [left, right] = state.wheels;
        const actual = input.getStatus();
        assert.equal(state.steering, actual.appliedSteer);
        assert.equal(state.throttle, actual.appliedThrottle);
        assert.equal(state.brake, actual.appliedBrake);
        assert.ok(Math.abs(state.steering - priorSteer) <= tickMs / 100 + 1e-10);
        const rack = Math.atan(2 / (1 / Math.tan(left.steer) + 1 / Math.tan(right.steer)));
        assert.ok(Math.abs(rack + MAX_STEER * state.steering) < 1e-10);
        priorSteer = state.steering;
      }
      // Entry speed is changing under both pedals. The settled rack follows
      // the moving target over the most recent physics steps.
      const recent = targetAngles.slice(-6);
      assert.ok(state.steering >= Math.min(...recent) - 1e-10 && state.steering <= Math.max(...recent) + 1e-10);
      assert.ok(Math.abs(state.throttle - .5) < 1e-10);
      assert.ok(Math.abs(state.brake - .25) < 1e-10);
    }
  } finally {
    input.dispose();
    sim.dispose();
  }
});

test('both analogue pedals release at their calibrated rest and remain independent up to full travel', () => {
  const { input, pad, connect } = devices();
  for (const dead of [0.02, 0.1, 0]) {
    input.setTriggerDeadZone(dead);
    connect();
    pad.axes[0] = 0;
    pad.buttons[7].value = pad.buttons[6].value = 0;
    input.sample();
    pad.axes[0] = .35;
    input.sample();
    for (const [rt, lt] of [[.012,.019], [dead, dead], [0.5 + dead / 2,0.25 + .75 * dead],
      [1,1],[0,.62],[1,0],[0,0]]) {
      pad.buttons[7].value = rt;
      pad.buttons[6].value = lt;
      const s = input.sample(), status = input.getStatus();
      assert.equal(s.source, 'gamepad');
      assert.equal(s.throttle, Math.max(0,(rt-dead)/(1-dead)));
      assert.equal(s.brake, Math.max(0,(lt-dead)/(1-dead)));
      assert.equal(status.rawThrottle, rt);
      assert.equal(status.rawBrake, lt);
      assert.equal(status.triggerDeadZone, dead);
    }
  }
  input.dispose();
});

test('two controllers cannot steal a held control and a reconnected pad must first return to neutral', () => {
  const { host, pad, input } = devices();
  const other = structuredClone(pad);
  other.index = 1;
  other.id = 'second controller';
  let pads = [pad, other];
  host.navigator.getGamepads = () => pads;
  input.sample();
  pad.axes[0] = .55;
  assert.ok(input.sample().steer > .49);
  other.buttons[6].value = 1;
  assert.equal(input.sample().brake, 0, 'a second pad cannot take over while steering');
  pads.reverse();
  pad.axes[0] = 0;
  assert.equal(input.sample().brake, 0, 'a blocked held trigger needs a fresh press');
  other.buttons[6].value = 0;
  input.sample();
  other.buttons[7].value = .7;
  assert.ok(input.sample().throttle > .65);
  assert.equal(input.getStatus().gamepadIndex, 1);
  const unplug = new Event('gamepaddisconnected');
  Object.assign(unplug, { gamepad: other });
  host.dispatchEvent(unplug);
  assert.equal(input.getDevice(), 'keyboard');
  // The replacement has the same name and slot. No poll saw an empty array.
  const replacement = structuredClone(other);
  pads = [replacement, pad];
  assert.equal(input.sample().throttle, 0);
  replacement.buttons[7].value = 0;
  input.sample();
  replacement.buttons[7].value = 1;
  assert.equal(input.sample().throttle, 1);
  pads = [pad];
  assert.equal(input.sample().source, 'keyboard');
  assert.equal(input.sample().throttle, 0);
  input.dispose();
});

test('unmapped devices cannot claim standard pedal slots or steer the car', () => {
  const { host, input, pad } = devices();
  pad.mapping = '';
  pad.axes[0] = 0;
  host.navigator.getGamepads = () => [null, pad];
  input.sample();
  pad.axes[0] = -1;
  pad.buttons[7].value = 1;
  const controls = input.sample();
  assert.equal(controls.source, 'keyboard');
  assert.equal(controls.throttle, 0);
  assert.equal(controls.steer, 0);
  assert.equal(input.getStatus().gamepadConnected, false);
  assert.equal(supportsDrivingPad({ ...pad, mapping: 'standard' }), true);
  assert.equal(supportsDrivingPad({ ...pad, id: 'Generic (STANDARD GAMEPAD Vendor: 123)' }), true);
  assert.equal(supportsDrivingPad({ ...pad, mapping: 'xr-standard' }), false);
  input.dispose();
});

test('a fresh RT press can start from a neutral menu reading while held menu controls stay cleared on resume', () => {
  const { host, input, pad, connect } = devices();
  let clock = 10;
  host.performance = { now: () => clock };
  input.setEnabled(false);
  connect();
  input.sample();
  for (const value of [.01, .03, .04, .05]) {
    pad.buttons[7].value = value;
    assert.equal(input.sample().throttle, 0);
  }
  // The front end recognises this new trigger edge before polling driving axes.
  pad.buttons[7].value = .06;
  pad.timestamp = 15;
  clock = 20;
  input.setEnabled(true);
  const launched = input.sample();
  assert.ok(launched.throttle > 0);
  assert.equal(launched.changedAt, clock);
  assert.equal(input.sampleStep(10, 20).throttle, 0, 'the menu never drove the car');
  assert.ok(input.sampleStep(20, 20 + padTickMs).throttle > 0, 'launch uses the first driving tick');
  input.setEnabled(false);
  pad.buttons[7].value = 1;
  input.sample();
  input.clear();
  input.setEnabled(true);
  assert.equal(input.sample().throttle, 0);
  pad.buttons[7].value = 0;
  input.sample();
  pad.buttons[7].value = 1;
  assert.equal(input.sample().throttle, 1);
  input.dispose();
});

test('menu calibration follows the chosen controller and updates while driving input is disabled', () => {
  const { host, input, pad } = devices();
  const second = { ...structuredClone(pad), id: 'second', index: 1 };
  let pads = [pad, second];
  host.navigator.getGamepads = () => pads;
  input.setEnabled(false);
  input.sample();
  input.setMenuPad(1);
  second.axes[0] = .55;
  second.buttons[6].value = .1;
  second.buttons[7].value = .55;
  input.setSteeringEnd(.90);
  input.setTriggerDeadZone(.1);
  const driving = input.sample();
  assert.deepEqual([driving.steer, driving.throttle, driving.brake], [0, 0, 0]);
  assert.equal(input.sampleStep(0, 1000 / 120).throttle, 0);
  let s = input.getStatus();
  assert.deepEqual([s.padAxis, s.rawThrottle, s.rawBrake], [.55, .55, .1]);
  assert.ok(Math.abs(s.previewSteer - (.55 - .10) / (.90 - .10)) < 1e-12);
  assert.ok(Math.abs(s.previewThrottle - .5) < 1e-12);
  assert.equal(s.previewBrake, 0);
  input.setDeadZone(.2);
  const linear = (.55 - .2) / (.9 - .2);
  assert.ok(Math.abs(input.getStatus().previewSteer - linear) < 1e-12);
  input.setMenuPad(999);
  assert.equal(input.getStatus().gamepadIndex, 1);

  input.setEnabled(true);
  input.setMenuPad(0);
  assert.equal(input.getStatus().gamepadIndex, 1);
  assert.equal(input.sample().throttle, 0, 'a pedal held during calibration cannot start the car');
  second.axes[0] = second.buttons[6].value = second.buttons[7].value = 0;
  input.sample();
  second.buttons[7].value = pad.buttons[7].value = 1;
  assert.equal(input.sample().throttle, 1);
  assert.equal(input.getStatus().gamepadIndex, 1, 'simultaneous fresh commands prefer the chosen controller');
  pads = [];
  input.sample();
  s = input.getStatus();
  assert.deepEqual([s.padAxis, s.previewSteer, s.previewThrottle, s.previewBrake], [null, null, null, null]);
  input.dispose();
});

test('A handbrake releases independently of both analogue pedals; X is free for other controls', () => {
  const { host, pad, input, connect } = devices();
  let clock = 0;
  const tick = 1000 / 120;
  host.performance = { now: () => clock };
  input.setTriggerDeadZone(0);
  connect();
  input.sample();
  pad.buttons[2].value = 1;
  assert.equal(input.sample().source, 'keyboard');
  for (const [handbrake, throttle, brake] of [[1, 0, 0], [1, .8, .4], [0, .8, .4], [0, 1, 0]]) {
    pad.buttons[0].value = handbrake;
    pad.buttons[6].value = brake;
    pad.buttons[7].value = throttle;
    input.sample();
    const state = input.sampleStep(clock, clock + tick);
    assert.equal(state.source, 'gamepad');
    assert.deepEqual([state.handbrake, state.targetThrottle, state.targetBrake], [handbrake, throttle, brake]);
    clock += tick;
  }
  input.dispose();
});

const padTickMs = 1000 / 120;

function responseRig() {
  const rig = devices();
  let clock = 0;
  rig.host.performance = { now: () => clock };
  rig.input.setDeadZone(0);
  rig.input.setTriggerDeadZone(0);
  rig.connect();
  rig.input.sample();
  return {
    ...rig,
    poll(time, steer, throttle, brake) {
      clock = time;
      rig.pad.axes[0] = steer;
      rig.pad.buttons[7].value = throttle;
      rig.pad.buttons[6].value = brake;
      return rig.input.sample();
    },
    tick(i, speed = 70) {
      return rig.input.sampleStep(i * padTickMs, (i + 1) * padTickMs, speed);
    },
  };
}

function nearAxis(value, expected) {
  assert.ok(Math.abs(value - expected) < 1e-10, 'expected ' + expected + ', got ' + value);
}

test('all sensitivities use a continuous symmetric speed-dependent range and full lock at parking speed', () => {
  for (const speed of [0, 20, 40, 70, 100, 160, 250]) {
    for (const sensitivity of [.25, .50, .75, 1]) {
      let previous = 0;
      assert.equal(steeringTarget(0, speed, sensitivity), 0);
      for (let step = 1; step <= 100; step++) {
        const x = step / 100;
        const rack = steeringTarget(x, speed, sensitivity);
        assert.ok(rack > previous);
        nearAxis(steeringTarget(-x, speed, sensitivity), -rack);
        if (sensitivity === 1 && speed <= 20) nearAxis(rack, x);
        if (sensitivity < 1 && x < 1) assert.ok(rack < steeringTarget(x, speed, sensitivity + .05));
        previous = rack;
      }
      nearAxis(previous, steeringRange(speed));
      if (speed <= 40) nearAxis(previous, 1);
      if (speed >= 120) assert.ok(previous * 36 < 3);
    }
  }
});

test('adjusting pad sensitivity during held input keeps calibration and both pedals independent', () => {
  const rig = responseRig();
  rig.poll(0, .7, .45, .25);
  let tick = 0;
  for (const sensitivity of [.5, .25, 1]) {
    if (tick) rig.input.setPadSensitivity(sensitivity);
    let state;
    for (let i = 0; i < 60; i++) state = rig.tick(tick++, 160);
    nearAxis(state.steer, steeringTarget(.7, 160, sensitivity));
    nearAxis(state.targetSteer, state.steer);
    nearAxis(rig.input.getStatus().previewSteer, .7);
    nearAxis(state.throttle, .45);
    nearAxis(state.brake, .25);
  }
  rig.input.dispose();
});

test('device-specific settings preserve the other device’s ongoing steering stroke', () => {
  for (const source of ['keyboard', 'gamepad']) {
    const active = responseRig(), baseline = responseRig();
    for (const rig of [active, baseline]) {
      if (source === 'keyboard') rig.key('keydown', 'KeyA', false, 0);
      else rig.poll(0, -.8, 0, 0);
    }
    for (let i = 0; i < 60; i++) {
      if (i === 6) {
        if (source === 'keyboard') active.input.setPadSensitivity(1);
        else active.input.setKeyboardSteering('direct');
      }
      const current = active.tick(i, 160), expected = baseline.tick(i, 160);
      assert.ok(current.steer < 0);
      nearAxis(current.steer, expected.steer);
      nearAxis(current.targetSteer, expected.targetSteer);
    }
    active.input.dispose();
    baseline.input.dispose();
  }
});

test('LT follows linear trigger travel instantly and RT builds progressively then lifts immediately', () => {
  function throttleArea(time, target) {
    const moving = Math.min(time, 110 * target);
    return moving ** 2 / 220 + (time - moving) * target;
  }
  for (const target of [1, .5]) {
    const rig = responseRig();
    rig.poll(0, target, target, target);
    for (const release of [false, true]) {
      if (release) rig.poll(24 * padTickMs, 0, 0, 0);
      for (let i = 0; i < 24; i++) {
        const s = rig.tick(i + (release ? 24 : 0), 5);
        const ramp = (throttleArea((i + 1) * padTickMs, target) - throttleArea(i * padTickMs, target)) / padTickMs;
        nearAxis(s.throttle, release ? 0 : ramp);
        nearAxis(s.brake, release ? 0 : target);
        assert.equal(s.brakeHeld, !release);
      }
    }
    rig.input.dispose();
  }
});

test('partial pedal lifts and reapplications in one tick retain their observed times, then stay released', () => {
  const rig = responseRig();
  rig.poll(0, 0, 1, 1);
  for (let i = 0; i < 24; i++) rig.tick(i);
  const start = 24 * padTickMs;
  rig.poll(start + 1, 0, .3, .4);
  rig.poll(start + 3, 0, .8, .6);
  rig.poll(start + 7, 0, .2, 0);
  const mixed = rig.tick(24);
  // RT starts the fresh squeeze from 30%. LT reaches every new pressure at its edge.
  const rtArea = 1 + 2 * .3 + 4 * (.3 + 2 / 110) + (padTickMs - 7) * .2;
  nearAxis(mixed.throttle, rtArea / padTickMs);
  nearAxis(mixed.brake, (1 + 2 * .4 + 4 * .6) / padTickMs);
  for (let i = 25; i < 44; i++) {
    const settled = rig.tick(i);
    nearAxis(settled.throttle, .2);
    assert.equal(settled.brake, 0);
  }
  rig.input.dispose();
});

test('short observed controller pulses contribute only after their timestamp, including releases inside one step', () => {
  const steeringAreas = [];
  for (const start of [11, 16.5, 20]) {
    const rig = responseRig();
    rig.input.setPadSensitivity(1);
    const end = start + 2;
    rig.poll(start, -1, 1, 1);
    rig.poll(end, 0, 0, 0);
    const ticks = Array.from({ length: 26 }, (_, i) => rig.tick(i, 5));
    for (const [axis, sign] of [['steer', -1], ['throttle', 1], ['brake', 1]]) {
      const expectedArea = axis === 'throttle' ? (end - start) ** 2 / 220 : sign * (end - start);
      const total = ticks.reduce((sum, s) => sum + s[axis] * padTickMs, 0);
      if (axis === 'steer') {
        // Progressive steering delivers a small negative stroke, independent
        // of which physics boundary splits the two-millisecond press.
        assert.ok(total < 0 && total > expectedArea && ticks.every(t => t.steer <= 0));
        steeringAreas.push(total);
      } else nearAxis(total, expectedArea);
      assert.ok(ticks.filter((_, i) => (i + 1) * padTickMs <= start).every(s => s[axis] === 0));
      assert.equal(ticks.at(-1)[axis], 0);
    }
    rig.input.dispose();
  }
  for (const area of steeringAreas) nearAxis(area, steeringAreas[0]);
});

test('a fresh hardware report replays a thumb release and LT squeeze at the same fixed steps as a timely poll', () => {
  const later = responseRig(), timely = responseRig();
  for (const rig of [later, timely]) rig.poll(0, .5, 1, 0);
  let tick = 0;
  // Only the final hardware state in each poll interval is available.
  // Compare a 20 Hz renderer with a driver polled at the actual report time.
  for (const [observed, reported, steer, gas, brake] of [
    [50, 32, .5, 1, 0], [100, 56, 0, 0, 1], [150, 134, -.35, 0, .65], [200, 161, 0, 0, 0],
  ]) {
    later.pad.timestamp = reported;
    const live = later.poll(observed, steer, gas, brake);
    timely.poll(reported, steer, gas, brake);
    if (observed > 50) assert.equal(live.changedAt, reported);
    while ((tick + 1) * padTickMs <= observed + 1e-6) {
      const actual = later.tick(tick, 200), expected = timely.tick(tick, 200);
      for (const axis of ['steer', 'throttle', 'brake', 'targetSteer']) nearAxis(actual[axis], expected[axis]);
      if (tick === 6) {
        nearAxis(actual.brake, (7 * padTickMs - 56) / padTickMs);
        assert.equal(actual.targetSteer, 0);
      }
      tick++;
    }
  }
  later.input.dispose();
  timely.input.dispose();
});

test('absent, stale, repeated and out-of-clock controller reports take effect on observation', () => {
  // A broken clock can first report a future timestamp and repeat it at a
  // later poll when the same value happens to lie in the observation window.
  for (const [previousStamp, stamp] of [[10, undefined], [10, 0], [10, -1], [10, NaN], [10, Infinity],
    [10, 15], [10, 30], [10, 60.001], [10, 1710000000000], [50, 50]]) {
    const rig = responseRig();
    rig.poll(0, .5, 1, 0);
    rig.pad.timestamp = previousStamp;
    rig.poll(30, .5, 1, 0);
    rig.pad.timestamp = stamp;
    const sample = rig.poll(60, 0, 0, 1);
    assert.equal(sample.changedAt, 60);
    assert.equal(rig.input.sampleStep(30, 60, 200).brake, 0);
    assert.equal(rig.input.sampleStep(60, 60 + padTickMs, 200).brake, 1);
    rig.input.dispose();
  }
});

test('changing stick calibration cannot backdate a new target to an unrelated pad report', () => {
  const rig = responseRig();
  rig.poll(0, .55, 1, 0);
  rig.poll(10, .55, 1, 0);
  rig.input.setSteeringEnd(.85);
  rig.pad.axes[2] = .4; // A new right-stick report did not move the driving controls.
  rig.pad.timestamp = 20;
  const live = rig.poll(40, .55, 1, 0);
  assert.equal(live.changedAt, 40);
  nearAxis(rig.input.sampleStep(10, 40, 200).targetSteer, steeringTarget(.55, 200));
  nearAxis(rig.input.sampleStep(40, 48, 200).targetSteer, steeringTarget(.55 / .85, 200));
  rig.input.dispose();
});

test('steering builds faster at low speed and unwinds immediately on a lift', () => {
  const fractions = [];
  for (const speed of [30, 90, 160, 220]) {
    const rack = createSteeringRack(), full = steeringTarget(1, speed);
    let after100;
    for (let i = 0; i < 12; i++) after100 = rack.integrate(1, speed, .5, padTickMs) / padTickMs;
    fractions.push(after100 / full);
    for (let i = 0; i < 72; i++) rack.integrate(1, speed, .5, padTickMs);
    nearAxis(rack.integrate(1, speed, .5, padTickMs) / padTickMs, full);
    const backedOff = rack.integrate(.92, speed, .5, padTickMs) / padTickMs;
    assert.ok(backedOff < full && backedOff > steeringTarget(.92, speed), 'start partial return on first tick');
    const released = rack.integrate(0, speed, .5, padTickMs) / padTickMs;
    assert.ok(released < backedOff && released > 0, 'start full return on first tick');
    rack.integrate(0, speed, .5, 160);
    assert.equal(rack.integrate(0, speed, .5, padTickMs), 0);
  }
  for (let i = 1; i < fractions.length; i++) assert.ok(fractions[i] < fractions[i - 1]);
});

test('recovery travel requires a grounded forward slide and a thumb stroke towards the travel direction', () => {
  for (const side of [-1, 1]) {
    const motion = { forwardSpeed: 42, lateralSpeed: 5 * side, yawRate: -.7 * side,
      rearGrounded: true, slipRate: .55 * side };
    const speed = 152, correct = -side, extra = countersteerDemand(motion);
    assert.ok(correct * extra > 0);
    for (const travel of [0, -correct * .5, -correct]) {
      nearAxis(steeringTarget(travel, speed, .5, extra), steeringTarget(travel, speed, .5));
    }
    assert.ok(correct * steeringTarget(correct, speed, .5, extra) > 3 * steeringRange(speed));
    assert.ok(correct * countersteerDemand({ ...motion, lateralSpeed: 9 * side, yawRate: 0, slipRate: 0 }) > 0);
    for (const change of [{ forwardSpeed: -15 }, { rearGrounded: false }, { lateralSpeed: 0, yawRate: 0 }]) {
      nearAxis(countersteerDemand({ ...motion, ...change }), 0);
    }
  }
});

test('recovery authority for a fixed slip angle fades in continuously with road speed', () => {
  const angle = 15 * Math.PI / 180;
  function authority(kph) {
    return Math.abs(countersteerDemand({
      forwardSpeed: kph / 3.6 * Math.cos(angle), lateralSpeed: kph / 3.6 * Math.sin(angle),
      yawRate: 0, rearGrounded: true,
    }));
  }
  nearAxis(authority(40), 0);
  const full = authority(150);
  assert.ok(full > 0);
  let last = 0;
  for (let kph = 41; kph <= 72; kph++) {
    const next = authority(kph);
    assert.ok(next > last && next - last < full / 16, 'discontinuous recovery at ' + kph + ' km/h');
    last = next;
  }
  nearAxis(last, full);
});

test('switching off drift recovery removes all motion feedback from keyboard and gamepad steering', () => {
  function replay(device, speed, sliding, assist) {
    const rig = responseRig(), states = [];
    if (assist !== undefined) rig.input.setDriftRecoveryAssist(assist);
    const angle = (sliding ? 16 : 0) * Math.PI / 180;
    const motion = { forwardSpeed: speed / 3.6 * Math.cos(angle), lateralSpeed: speed / 3.6 * Math.sin(angle),
      yawRate: sliding ? -.7 : 0, slipRate: sliding ? .55 : 0, rearGrounded: true };
    for (let i = 0; i < 90; i++) {
      const time = i * padTickMs, stroke = i < 4 || i >= 54 ? 0 : i < 18 ? 1 : -1;
      rig.poll(time, device === 'gamepad' ? stroke : 0, 0, 0);
      if (device === 'keyboard') {
        if (i === 4 || i === 18) rig.key(i === 4 ? 'keydown' : 'keyup', 'KeyD', false, time);
        if (i === 18 || i === 54) rig.key(i === 18 ? 'keydown' : 'keyup', 'KeyA', false, time);
      }
      const s = rig.input.sampleStep(time, time + padTickMs, speed, motion);
      states.push([s.targetSteer, s.steer]);
    }
    rig.input.dispose();
    return states;
  }
  for (const device of ['keyboard', 'gamepad']) {
    for (const kph of [30, 55, 160]) {
      const straight = replay(device, kph, false, false);
      assert.deepEqual(replay(device, kph, true, false), straight);
      const assisted = replay(device, kph, true);
      if (kph === 30) assert.deepEqual(assisted, straight);
      else assert.ok(assisted[53][1] < straight[53][1], 'manual countersteer gains travel as speed rises');
      assert.ok(assisted.slice(0, 4).every(([target, steer]) => target === 0 && steer === 0));
      assert.ok(assisted[54][1] > assisted[53][1], 'release begins on the first physics tick');
      nearAxis(assisted.at(-1)[1], 0);
    }
  }
});

test('full lock and throttle from rest sustain two tight powered donuts with either device', async t => {
  const sim = await createPhysics(flatPad(), 300);
  t.after(() => sim.dispose());
  for (const [device, sign] of [['keyboard', -1], ['gamepad', 1]]) {
    let unassisted;
    for (const assist of [false, true]) {
      const rig = responseRig();
      t.after(() => rig.input.dispose());
      rig.input.setDriftRecoveryAssist(assist);
      let state = sim.reset(300), heading = state.heading, angle = 0, path = 0, slip = 0, steps = 0;
      for (let i = 0; i < 8 * 120 && angle < 4 * Math.PI; i++) {
        const time = i * padTickMs;
        if (device === 'gamepad') rig.poll(time, sign, Number(i >= 30), 0);
        else {
          rig.poll(time, 0, 0, 0);
          if (i === 0 || i === 30) rig.key('keydown', i === 0 ? 'KeyA' : 'KeyW', false, time);
        }
        state = sim.step(1 / 120, rig.input.sampleStep, time + padTickMs);
        angle -= sign * Math.atan2(Math.sin(state.heading - heading), Math.cos(state.heading - heading));
        heading = state.heading;
        if (angle >= 2 * Math.PI) {
          path += Math.hypot(state.velocity.x, state.velocity.z) / 120;
          const side = state.velocity.x * Math.cos(heading) - state.velocity.z * Math.sin(heading);
          slip += Math.abs(Math.atan2(side, state.signedSpeed));
          steps++;
        }
      }
      assert.ok(angle >= 4 * Math.PI, device + ' must sustain two revolutions');
      assert.ok(path / (2 * Math.PI) < 3 && slip / steps > Math.PI / 6,
        'the second revolution requires a tight radius and sustained sideslip');
      assert.equal(state.recoveryCount, 0);
      if (assist) assert.deepEqual([angle, path, slip, steps], unassisted);
      else unassisted = [angle, path, slip, steps];
    }
  }
});

test('a held partial reversal crosses centre promptly and settles monotonically on the opposite target', () => {
  for (const sign of [-1, 1]) {
    const rig = responseRig();
    rig.poll(0, .5 * sign, 0, 0);
    for (let i = 0; i < 24; i++) rig.tick(i, 5);
    rig.poll(200, -.5 * sign, 0, 0);
    let previous = steeringTarget(.5, 5), crossover = null;
    for (let i = 0; i < 24; i++) {
      const state = rig.tick(24 + i, 5);
      nearAxis(state.targetSteer, steeringTarget(-.5 * sign, 5));
      const actual = sign * state.steer;
      assert.ok(actual <= previous + 1e-10 && actual >= -steeringTarget(.5, 5) - 1e-10);
      if (actual < 0) crossover ??= (i + 1) * padTickMs;
      previous = actual;
    }
    assert.ok(crossover > 0 && crossover <= 100);
    nearAxis(previous, -steeringTarget(.5, 5));
    rig.input.dispose();
  }
});

test('deepening a gamepad countersteer never steers less in that direction than holding the same correction', () => {
  function replay(sign, first, firstTicks, correction, extra) {
    const rig = responseRig();
    rig.input.setDeadZone(.1); // Default steering calibration.
    rig.poll(0, -sign * first, 0, 0);
    let i = 0;
    for (; i < firstTicks; i++) rig.tick(i, 160);
    rig.poll(i * padTickMs, sign * correction, 0, 0);
    for (let j = 0; j < 6; j++) rig.tick(i++, 160); // 50 ms on the new side.
    rig.poll(i * padTickMs, sign * (correction + extra), 0, 0);
    const angles = Array.from({ length: 30 }, () => sign * rig.tick(i++, 160).steer);
    rig.input.dispose();
    return angles;
  }

  // A small trim after a normal stroke, and a countersteer after a gate tap.
  for (const [first, ticks, correction, extra] of [[.45, 16, .42, .06], [1, 6, .46, .12]]) {
    for (const sign of [-1, 1]) {
      const held = replay(sign, first, ticks, correction, 0);
      const deeper = replay(sign, first, ticks, correction, extra);
      for (let i = 0; i < held.length; i++) {
        assert.ok(deeper[i] >= held[i] - 1e-10,
          `extra ${extra} after ${first} stroke weakened countersteer on tick ${i + 1}`);
      }
      assert.ok(held.at(-1) > 0 && deeper.at(-1) > held.at(-1));
    }
  }
});

test('the same observed pad history produces identical physics ticks at every render rate for each road speed', () => {
  function replay(fps, speed) {
    const rig = responseRig(), samples = [];
    const ticksPerFrame = 120 / fps;
    for (let frame = 0; frame < fps; frame++) {
      const t = frame * 1000 / fps;
      // All edges land on a shared frame boundary (0, 100, 200, 400 and 600 ms).
      rig.poll(t, t < 100 ? 0 : t < 400 ? 1 : t < 600 ? -.5 : 0,
        t < 200 ? .8 : 0, t >= 200 && t < 600 ? .4 : 0);
      for (let j = 0; j < ticksPerFrame; j++) {
        const s = rig.tick(frame * ticksPerFrame + j, speed);
        samples.push([s.steer, s.throttle, s.brake]);
      }
    }
    rig.input.dispose();
    return samples;
  }
  for (const speed of [5, 70, 230]) {
    const reference = replay(120, speed);
    for (const fps of [10, 20, 30, 60]) {
      assert.deepEqual(replay(fps, speed), reference);
    }
  }
});

test('arrow keys and the right stick never drive or claim the vehicle; the selected look axes are safe to read', () => {
  const rig = responseRig();
  for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) {
    rig.key('keydown', key, false, 0);
    assert.deepEqual(rig.input.getStatus().keys, []);
    rig.key('keyup', key, false, 0);
  }
  for (const [x, y, wantX, wantY] of [[.33, -.47, .33, -.47], [2, -2, 1, -1], [NaN, undefined, 0, 0]]) {
    rig.pad.axes[2] = x;
    rig.pad.axes[3] = y;
    rig.input.sample();
    const s = rig.input.getStatus();
    assert.equal(s.source, 'keyboard');
    assert.deepEqual([s.rawLookX, s.rawLookY], [wantX, wantY]);
  }
  assert.deepEqual([rig.tick(0).steer, rig.tick(1).throttle, rig.tick(2).brake], [0, 0, 0]);
  rig.input.dispose();
});

test('clear, pause, unplug and device handover discard every pad response tail', () => {
  for (const action of ['clear', 'pause', 'unplug', 'keyboard', 'touch']) {
    const rig = responseRig();
    rig.poll(0, 1, 1, 1);
    for (let i = 0; i < 24; i++) rig.tick(i);
    const time = 24 * padTickMs;
    rig.poll(time, 0, 0, 0);
    if (action === 'clear') rig.input.clear();
    if (action === 'pause') rig.input.setEnabled(false);
    if (action === 'unplug') { rig.connect(false); rig.input.sample(); }
    if (action === 'keyboard') rig.key('keydown', 'Space', false, time);
    if (action === 'touch') rig.input.setTouch('handbrake', true, time);
    const s = rig.tick(24);
    const status = rig.input.getStatus();
    assert.deepEqual([s.steer, s.throttle, s.brake], [0, 0, 0], action);
    assert.deepEqual([status.appliedSteer, status.appliedThrottle, status.appliedBrake], [0, 0, 0], action);
    rig.input.dispose();
  }
});

test('switching or unplugging a loaded gamepad keeps each axis until the handover timestamp', () => {
  for (const next of ['keyboard', 'disconnect', 'missing pad']) {
    for (const offset of [.025, 7, padTickMs - .025]) {
      const rig = responseRig();
      rig.input.setKeyboardSteering('tap');
      rig.pad.buttons[0].value = .4;
      rig.poll(0, .95, .8, .55);
      let prior;
      for (let i = 0; i < 60; i++) prior = rig.tick(i, 160);
      const time = 60 * padTickMs + offset;
      rig.poll(time, .95, .8, .55);
      if (next === 'keyboard') rig.key('keydown', 'KeyW', false, time);
      else if (next === 'disconnect') {
        const event = new Event('gamepaddisconnected');
        Object.defineProperties(event, { timeStamp: { value: time }, gamepad: { value: rig.pad } });
        rig.host.dispatchEvent(event);
      } else {
        rig.connect(false);
        rig.input.sample();
      }
      const mixed = rig.tick(60, 160), clean = rig.tick(61, 160);
      const fraction = offset / padTickMs;
      for (const axis of ['steer', 'throttle', 'brake', 'handbrake']) {
        const newCommand = Number(next === 'keyboard' && axis === 'throttle');
        nearAxis(mixed[axis], prior[axis] * fraction + newCommand * (1 - fraction));
        nearAxis(clean[axis], newCommand);
      }
      assert.equal(mixed.source, 'keyboard');
      assert.equal(mixed.brakeHeld, false);
      rig.input.dispose();
    }
  }
});

test('one physics tick can contain pad, touch, keyboard and a freshly armed pad in order', () => {
  const rig = responseRig();
  let time = 0;
  rig.host.performance = { now: () => time };
  rig.pad.buttons[0].value = .6;
  rig.poll(0, .82, .5, .4);
  let prior;
  for (let i = 0; i < 60; i++) prior = rig.tick(i, 160);
  const start = 60 * padTickMs;
  time = start + 1;
  rig.input.setTouch('right', true, time);
  time = start + 2;
  rig.input.setTouch('brake', true, time);
  time = start + 3;
  rig.key('keydown', 'KeyA', false, time);
  time = start + 5;
  rig.key('keyup', 'KeyA', false, time);
  rig.pad.buttons[0].value = 0;
  rig.poll(time, 0, 0, 0);
  time = start + 6;
  rig.pad.buttons[0].value = .5;
  rig.poll(time, 0, 1, .8);
  const freshMs = padTickMs - 6;
  const freshThrottleArea = freshMs ** 2 / 220;
  const mixed = rig.tick(60, 160);
  assert.equal(mixed.source, 'gamepad');
  // Measure the isolated 2 ms A press and its 1 ms unwind before the pad takes over.
  const solo = devices();
  solo.host.performance = { now: () => 3 };
  solo.key('keydown', 'KeyA', false, 0);
  solo.key('keyup', 'KeyA', false, 2);
  const keyArea = 3 * solo.input.sampleStep(0, 3, 160).steer;
  assert.ok(keyArea < 0);
  nearAxis(mixed.steer, (prior.steer + 2 + keyArea) / padTickMs);
  solo.input.dispose();
  nearAxis(mixed.throttle, (prior.throttle + freshThrottleArea) / padTickMs);
  nearAxis(mixed.brake, (prior.brake + 1 + .8 * freshMs) / padTickMs);
  nearAxis(mixed.handbrake, (prior.handbrake + .5 * freshMs) / padTickMs);
  const clean = rig.tick(61, 160);
  nearAxis(clean.steer, 0);
  nearAxis(clean.throttle, (freshMs + padTickMs / 2) / 110);
  nearAxis(clean.brake, .8);
  nearAxis(clean.handbrake, .5);
  rig.input.dispose();
});

test('a second gamepad adds only its own filtered stroke after its takeover', () => {
  const rig = responseRig(), fresh = responseRig();
  let time = 0;
  const secondPad = { ...rig.pad, index: 1, id: 'second pad', axes: [0],
    buttons: Array.from({ length: 17 }, () => ({ value: 0 })) };
  rig.host.performance = { now: () => time };
  rig.host.navigator.getGamepads = () => [rig.pad, secondPad];
  rig.input.sample();
  rig.pad.buttons[0].value = .5;
  rig.poll(0, .95, .8, .55);
  let prior;
  for (let i = 0; i < 60; i++) {
    prior = rig.tick(i, 160);
    fresh.tick(i, 160);
  }
  const offset = 3, fraction = offset / padTickMs;
  time = 60 * padTickMs + offset;
  // The second pad reported its stroke while the first still had the wheel.
  // Ownership changes on observation, even with real timestamps on both pads.
  secondPad.timestamp = fresh.pad.timestamp = time - 2.5;
  rig.pad.timestamp = time - .25;
  rig.pad.buttons[0].value = 0;
  secondPad.axes[0] = -1;
  secondPad.buttons[0].value = fresh.pad.buttons[0].value = .75;
  secondPad.buttons[7].value = .33;
  secondPad.buttons[6].value = 1;
  rig.poll(time, 0, 0, 0);
  fresh.poll(time, -1, .33, 1);
  const mixed = rig.tick(60, 160), incoming = fresh.tick(60, 160);
  assert.equal(rig.input.getStatus().gamepadIndex, 1);
  assert.ok(incoming.steer < 0);
  for (const axis of ['steer', 'throttle', 'brake', 'handbrake']) {
    nearAxis(mixed[axis], fraction * prior[axis] + incoming[axis]);
  }
  for (let i = 61; i < 91; i++) {
    const clean = rig.tick(i, 160), reference = fresh.tick(i, 160);
    for (const axis of ['steer', 'throttle', 'brake', 'handbrake']) nearAxis(clean[axis], reference[axis]);
  }
  rig.input.dispose();
  fresh.input.dispose();
});

test('analogue brake intent survives a sub-tick release and re-press after braking the actual car to rest', async () => {
  const rig = responseRig();
  const sim = await createPhysics(createTrack(), 1500);
  let i = 0, state = sim.getState();
  function step() {
    i++;
    state = sim.step(1 / 120, rig.input.sampleStep, i * padTickMs);
  }
  try {
    rig.poll(0, 0, 1, 0);
    while (i < 1200 && state.speedKph < 50) step();
    assert.ok(state.speedKph >= 50);
    rig.poll(i * padTickMs, 0, 0, 1);
    for (let j = 0; j < 600; j++) step();
    assert.ok(state.speedKph < .2 && state.gear === 1);
    const start = i * padTickMs;
    rig.poll(start + 1, 0, 0, 0);
    rig.poll(start + 3, 0, 0, 1);
    for (let j = 0; j < 150; j++) step();
    assert.equal(state.gear, -1);
    assert.ok(state.signedSpeed < -.3);
  } finally {
    rig.input.dispose();
    sim.dispose();
  }
});
