import test from 'node:test';
import assert from 'node:assert/strict';
import { createInput } from '../src/input.js';
import { createPhysics } from '../src/physics.js';
import { MAX_STEER, travelSlip } from '../src/steering.js';
import { flatPad } from '../test-support/flat-pad.js';

const dt = 1 / 120;
const degrees = 180 / Math.PI;
const peak = (samples, field) => Math.max(...samples.map(s => Math.abs(s[field])));

// Replay real key edges into the vehicle's fixed-step input callback. Each
// stroke is [direction, duration in ticks, optional handbrake, optional device].
async function drive(entryKph, strokes, { profile = 'tap', maintainSpeed = false } = {}) {
  const host = new EventTarget();
  let clock = 0;
  host.performance = { now: () => clock };
  const pad = { id: 'test Xbox', index: 0, mapping: 'standard', axes: [0], buttons: Array(17).fill(0) };
  host.navigator = { getGamepads: () => [pad] };
  const input = createInput(host);
  input.setKeyboardSteering(profile);
  input.sample();
  const sim = await createPhysics(flatPad(), 250);
  const held = new Set();
  let state = sim.getState();
  function setKey(code, down) {
    if (held.has(code) === down) return;
    if (down) held.add(code);
    else held.delete(code);
    const event = new Event(down ? 'keydown' : 'keyup', { cancelable: true });
    Object.assign(event, { code });
    Object.defineProperty(event, 'timeStamp', { value: clock });
    host.dispatchEvent(event);
  }
  function tick(direction, throttle, handbrake, device) {
    const keys = device === 'keyboard';
    setKey('KeyA', keys && direction < 0);
    setKey('KeyD', keys && direction > 0);
    setKey('KeyW', keys && throttle);
    setKey('Space', keys && handbrake);
    pad.axes[0] = keys ? 0 : direction;
    pad.buttons[7] = Number(!keys && throttle);
    pad.buttons[0] = Number(!keys && handbrake);
    input.sample();
    clock += dt * 1000;
    // TC and ESC are disabled by default in the physics.
    state = sim.step(dt, input.sampleStep, clock);
  }
  try {
    const initialDevice = strokes[0][3] ?? 'keyboard';
    while (state.speedKph < entryKph && clock < 30000) tick(0, true, false, initialDevice);
    assert.ok(state.speedKph >= entryKph);
    const samples = [];
    for (const [direction, ticks, handbrake = false, device = 'keyboard'] of strokes) {
      for (let i = 0; i < ticks; i++) {
        tick(direction, maintainSpeed && state.speedKph < entryKph, handbrake, device);
        samples.push({
          source: input.getDevice(),
          kph: state.speedKph,
          rack: state.steering * MAX_STEER * degrees,
          frontAngles: state.wheels.slice(0, 2).map(w => w.steer * degrees),
          rearSlip: (state.wheels[2].lateralSlip + state.wheels[3].lateralSlip) * degrees / 2,
          slip: travelSlip(state) * degrees,
          yaw: state.yawRate * degrees,
        });
      }
    }
    return samples;
  } finally {
    input.dispose();
    sim.dispose();
  }
}

const settlingTime = run => (run.findLastIndex(s => Math.abs(s.slip) >= 2 || Math.abs(s.yaw) >= 6) + 1) * dt;

test('50 and 117 ms A/D taps produce distinct, controllable corrections at highway speed', async () => {
  for (const [speed, side] of [[160, -1], [220, 1]]) {
    let shorterPeak = 0;
    for (const heldTicks of [6, 14]) {
      const run = await drive(speed, [[side, heldTicks], [0, 180]]);
      const angle = peak(run, 'rack');
      assert.ok(side * run[0].rack > 0 && angle > shorterPeak + .04 && angle < 2.5,
        `${speed} km/h, ${heldTicks} ticks reached ${angle}°`);
      assert.ok(run[heldTicks].rack * side < run[heldTicks - 1].rack * side,
        'the first released tick must start unwinding');
      assert.ok(run.slice(heldTicks + 18).every(s => s.frontAngles.every(a => a === 0)));
      assert.ok(run.some(s => -side * s.yaw > .5) && peak(run, 'yaw') < 18 && peak(run, 'slip') < 2);
      assert.ok(Math.abs(run.at(-1).yaw) < 1 && Math.abs(run.at(-1).slip) < .7);
      shorterPeak = angle;
    }
  }
});

test('held A/D can use mechanical lock at parking speed and sustain a loaded high-speed corner', async () => {
  for (const profile of ['tap', 'direct']) {
    const low = await drive(30, [[1, 75]], { profile, maintainSpeed: true });
    assert.ok(Math.abs(low.at(-1).rack - MAX_STEER * degrees) < .01);
    for (const speed of [160, 220]) {
      const run = await drive(speed, [[1, 240], [0, 180]], { profile, maintainSpeed: true });
      const corner = run.slice(120, 240);
      assert.ok(corner.every(s => Math.abs(s.kph - speed) < 4 && s.yaw < -5));
      assert.ok(corner.every(s => s.frontAngles.every(a => a < -1 && a > -3.5)) && peak(corner, 'slip') < 7,
        `${profile}, ${speed} km/h reached ${peak(corner, 'rack')}° steer, ${peak(corner, 'slip')}° sideslip`);
      assert.equal(run.at(-1).rack, 0);
      assert.ok(Math.abs(run.at(-1).yaw) < 1 && Math.abs(run.at(-1).slip) < 1);
    }
  }
});

test('A and D can catch mirrored rear-axle slides sooner than releasing both keys', async () => {
  const turnTicks = 50, handbrakeTicks = 20;
  const release = turnTicks + handbrakeTicks;
  for (const profile of ['tap', 'direct']) {
    for (const side of [-1, 1]) {
      const entry = [[side, turnTicks], [side, handbrakeTicks, true]];
      const neutral = await drive(160, [...entry, [0, 288]], { profile });
      const manual = await drive(160, [...entry, [-side, 48], [0, 240]], { profile });
      const start = manual[release - 1];
      assert.deepEqual(start, neutral[release - 1], 'driver responses must start from the same slide');
      assert.ok(start.kph > 145 && side * start.slip > 4 && -side * start.yaw > 28);
      assert.ok(side * (start.rearSlip - manual[turnTicks - 1].rearSlip) > 1,
        'the rear axle must actually lose grip under the handbrake');
      const caught = manual.slice(release), released = neutral.slice(release);
      assert.ok(released.slice(18).every(s => s.rack === 0), 'a sliding car must not steer without a key');
      assert.ok(Math.max(...caught.map(s => -side * s.rack)) > Math.abs(start.rack) + 2,
        'manual countersteering must have more authority than the normal cornering angle');
      assert.ok(peak(caught, 'slip') < .75 * peak(released, 'slip') &&
        settlingTime(caught) < settlingTime(released) - .25 && settlingTime(caught) < 1.25,
        `${profile}, side ${side}: countersteer ${peak(caught, 'slip')}° / ${settlingTime(caught)}s, ` +
        `released ${peak(released, 'slip')}° / ${settlingTime(released)}s`);
      assert.ok(caught.slice(-60).every(s => Math.abs(s.slip) < 1 && Math.abs(s.yaw) < 2));
    }
  }
});

test('from an identical sliding chassis and centred rack either device can catch the car', async () => {
  const side = 1;
  // Use a single preparation device and let the rack reach centre *before*
  // releasing the rear brake. Neither response gets an earlier start.
  const entry = [[side, 50, false, 'gamepad'], [side, 16, true, 'gamepad'], [0, 20, true, 'gamepad']];
  const release = entry.reduce((ticks, stroke) => ticks + stroke[1], 0);
  const neutral = await drive(160, [...entry, [0, 340, false, 'gamepad']]);
  const start = neutral[release - 1], coasting = neutral.slice(release);
  assert.ok(start.kph > 145 && start.slip > 8 && start.rack === 0 && coasting.every(s => s.rack === 0));
  for (const device of ['keyboard', 'gamepad']) {
    const manual = await drive(160, [...entry, [-side, 48, false, device], [0, 292, false, device]]);
    assert.deepEqual(manual[release - 1], start);
    const caught = manual.slice(release);
    assert.ok(caught[0].source === device && caught[0].rack < 0, device + ' must respond at the branch');
    assert.ok(peak(caught, 'slip') < .65 * peak(coasting, 'slip') &&
      settlingTime(caught) < settlingTime(coasting) - .5 && settlingTime(caught) < 1.25,
      device + ' should arrest the slide with the same available reaction time');
  }
});
