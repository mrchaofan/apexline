import test from 'node:test';
import assert from 'node:assert/strict';
import { createInput } from '../src/input.js';
import { steeringTarget } from '../src/steering-response.js';
import { createPhysics } from '../src/physics.js';
import { MAX_STEER, travelSlip } from '../src/steering.js';
import { VEHICLE_SPEC } from '../src/vehicle-spec.js';
import { flatPad } from '../test-support/flat-pad.js';

const dt = 1 / 120;
const degrees = 180 / Math.PI;

// Reach entry speed on the real driveline. Gamepad samples carry timestamps
// and pass through the same fixed-step callback as a live driving session.
async function drive(entryKph, segments, { throttle = .30, brake = 0, handbrake = 0, absEnabled = true, padSensitivity } = {}) {
  const host = new EventTarget();
  const pad = {
    id: 'test controller', mapping: 'standard', index: 0, axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 17 }, () => ({ value: 0 })),
  };
  let time = 0;
  host.document = new EventTarget();
  host.navigator = { getGamepads: () => [pad] };
  host.performance = { now: () => time };
  const input = createInput(host);
  if (padSensitivity !== undefined) input.setPadSensitivity(padSensitivity);
  const sim = await createPhysics(flatPad(), 250);
  function tick(stick, accelerator, brakePedal = 0, rearBrake = 0) {
    pad.axes[0] = stick;
    pad.buttons[0].value = rearBrake;
    pad.buttons[6].value = brakePedal;
    pad.buttons[7].value = accelerator;
    input.sample();
    time += dt * 1000;
    return sim.step(dt, (start, end, speed, motion) => ({
      ...input.sampleStep(start, end, speed, motion), absEnabled,
    }), time);
  }

  try {
    input.sample(); // Centre on connection before applying the accelerator.
    let state = sim.getState();
    while (state.speedKph < entryKph && time < 30000) state = tick(0, 1);
    assert.ok(state.speedKph >= entryKph, 'did not reach test speed');
    const samples = [];
    const { x: startX, z: startZ } = state.position;
    for (const [steering, ticks] of segments) {
      for (let i = 0; i < ticks; i++) {
        const before = state.velocity;
        const stick = typeof steering === 'function' ? steering(samples, i) : steering;
        const gas = typeof throttle === 'function' ? throttle(state.speedKph, samples.length) : throttle;
        const pedal = typeof brake === 'function' ? brake(state.speedKph) : brake;
        const rearBrake = typeof handbrake === 'function' ? handbrake(samples.length) : handbrake;
        state = tick(stick, gas, pedal, rearBrake);
        const dvx = state.velocity.x - before.x;
        const dvz = state.velocity.z - before.z;
        samples.push({
          stick,
          rackDeg: state.steering * MAX_STEER * degrees,
          wheelDeg: [state.wheels[0].steer * degrees, state.wheels[1].steer * degrees],
          lateralG: (dvx * Math.cos(state.heading) - dvz * Math.sin(state.heading)) / (dt * 9.81),
          yawDegS: state.yawRate * degrees,
          headingDeg: state.heading * degrees,
          slipDeg: travelSlip(state) * degrees,
          frontSlipDeg: (state.wheels[0].lateralSlip + state.wheels[1].lateralSlip) * degrees / 2,
          rearSlipDeg: (state.wheels[2].lateralSlip + state.wheels[3].lateralSlip) * degrees / 2,
          displacement: state.position.x - startX,
          forward: state.position.z - startZ,
          speedKph: state.speedKph,
          brake: state.brake,
          courseDeg: Math.atan2(state.velocity.x, state.velocity.z) * degrees,
          frontAbs: state.wheels[0].absActive || state.wheels[1].absActive,
          absActive: state.wheels.some(w => w.absActive),
        });
      }
    }
    return samples;
  } finally {
    input.dispose();
    sim.dispose();
  }
}

const peak = (run, field) => Math.max(...run.map(sample => Math.abs(sample[field])));

test('default gamepad sensitivity reduces mid-stroke and outer-stroke corrections on the moving car', async () => {
  for (const [speed, stick] of [[70, .4], [160, .5], [160, .7]]) {
    const pulse = [[stick, 30], [0, 90]];
    const previous = await drive(speed, pulse, { padSensitivity: 1 });
    const current = await drive(speed, pulse);
    // The two sensitivity curves converge towards their common endpoint.
    // Compare this stroke with its calibrated gain at this speed.
    const travel = (stick - .1) / .9;
    const gainRatio = steeringTarget(travel, speed) / steeringTarget(travel, speed, 1);
    const movingRatio = peak(current, 'rackDeg') / peak(previous, 'rackDeg');
    assert.ok(gainRatio < .9 && Math.abs(movingRatio - gainRatio) < .08);
    const shift = Math.abs(current.at(-1).displacement);
    const shiftRatio = shift / Math.abs(previous.at(-1).displacement);
    assert.ok(shift > VEHICLE_SPEC.front.treadWidth && shiftRatio < .9 && Math.abs(shiftRatio - gainRatio) < .15,
      'a moderate pulse should move the line by at least one tread width and follow the chosen gain');
    assert.equal(current.at(-1).rackDeg, 0);
  }
});

test('a quarter-second small stick correction moves the car progressively at 120, 160 and 200 km/h', async () => {
  for (const kph of [120, 160, 200]) {
    const run = await drive(kph, [[.20, 30], [0, 90]]);
    // Positive pad X turns to the right (negative world X on this straight).
    const rightMetres = -run.at(-1).displacement;
    assert.ok(rightMetres > .2 && rightMetres < 1.6, kph + ' km/h correction moved ' + rightMetres + ' m');
    assert.ok(peak(run, 'lateralG') < .55, kph + ' km/h correction saturated lateral grip');
    assert.ok(peak(run, 'yawDegS') < 13, kph + ' km/h correction produced an abrupt yaw response');
    assert.equal(run.at(-1).rackDeg, 0);
  }
});

test('a sustained small input at 200 km/h follows a gentle curve and settles on release', async () => {
  const run = await drive(200, [[.16, 90], [0, 120]]);
  assert.ok(run[89].yawDegS < -1 && run[89].rackDeg > .04, 'holding the stick must keep turning');
  assert.ok(peak(run, 'lateralG') < .6, 'holding a fine correction must leave cornering grip in reserve');
  assert.ok(peak(run, 'slipDeg') < 1.5, 'a fine correction should not break the rear axle away');
  assert.ok(Math.abs(run.at(-1).yawDegS) < 1 && Math.abs(run.at(-1).slipDeg) < 1);
});

test('a moderate 160 km/h S-turn responds to a reversal and straightens after release', async () => {
  for (const [stick, maxSlip] of [[.33, 5], [.55, 11]]) {
    const run = await drive(160, [[stick, 60], [-stick, 60], [0, 180]]);
    assert.ok(run[59].yawDegS < -3 && run[119].yawDegS > 3, 'yaw must follow both strokes');
    assert.ok(run[83].rackDeg < 0, 'within 200 ms the wheels must reach the opposite side');
    assert.ok(peak(run, 'slipDeg') < maxSlip, 'a deliberate correction turned into a spin');
    assert.ok(Math.abs(run.at(-1).yawDegS) < 1 && Math.abs(run.at(-1).slipDeg) < 1);
  }
});

test('continuous thumb sweeps build and unwind wheel angle smoothly through two loaded reversals', async () => {
  // Each 60 Hz stick sample lasts two physics ticks. A half-cosine stroke
  // starts and ends with zero thumb speed at each change of direction.
  function sweep(from, to, frames) {
    return Array.from({ length: frames }, (_, i) => {
      const fraction = (1 - Math.cos(Math.PI * (i + 1) / frames)) / 2;
      return [from + (to - from) * fraction, 2];
    });
  }
  const strokes = [
    ...sweep(0, .82, 14), ...sweep(.82, -.72, 18),
    ...sweep(-.72, .65, 18), ...sweep(.65, 0, 14), [0, 180],
  ];
  for (const speed of [120, 160]) {
    const run = await drive(speed, strokes);
    let angle = 0, velocity = 0, peakAcceleration = 0;
    for (const sample of run) {
      const nextVelocity = (sample.rackDeg - angle) / dt;
      peakAcceleration = Math.max(peakAcceleration, Math.abs(nextVelocity - velocity) / dt);
      angle = sample.rackDeg;
      velocity = nextVelocity;
    }
    assert.ok(peakAcceleration < 1600, speed + ' km/h peak rack acceleration ' + peakAcceleration + '°/s²');
    let from = 0;
    for (const side of [1, -1, 1]) {
      const stickCross = run.findIndex((s, i) => i >= from && side * s.stick > 0);
      assert.ok(stickCross >= 0);
      const rackCross = run.findIndex((s, i) => i >= stickCross && side * s.rackDeg > .1);
      // On the first stroke the thumb also has to pass the physical dead zone.
      const rackDelay = from === 0 ? .18 : .125;
      assert.ok(rackCross >= 0 && (rackCross - stickCross) * dt <= rackDelay, 'rack late on stroke');
      const yawCross = run.findIndex((s, i) => i >= rackCross && -side * s.yawDegS > 3);
      assert.ok(yawCross >= 0 && (yawCross - stickCross) * dt < .30, 'chassis missed reversal');
      from = stickCross + 1;
    }
    assert.equal(run.at(-1).rackDeg, 0);
    assert.ok(Math.abs(run.at(-1).yawDegS) < 1 && Math.abs(run.at(-1).slipDeg) < 1);
  }
});

test('short alternating stick movements average out without pulling the car off line at 160 km/h', async () => {
  // A new input every 60 Hz sample, six consecutive left/right pairs.
  const alternating = Array.from({ length: 12 }, (_, i) => [i % 2 === 0 ? .20 : -.20, 2]);
  const run = await drive(160, [...alternating, [0, 120]]);
  assert.ok(peak(run, 'rackDeg') < .2 && peak(run, 'yawDegS') < 1);
  assert.ok(peak(run, 'displacement') < .05, 'alternating corrections introduced a steering bias');
});

test('small 6 Hz thumb movements around half-stick leave a steady cornering demand', async () => {
  const frames = 60;
  const segments = Array.from({ length: frames }, (_, i) => {
    const seconds = i / frames;
    const turnIn = .52 * Math.min(1, seconds / .20);
    const trim = seconds < .50 ? 0 : .065 * Math.sin(2 * Math.PI * 6 * (seconds - .50));
    return [turnIn + trim, 2];
  });
  const run = await drive(160, segments);
  // Exclude the initial turn-in. Measure the ripple around the driver's
  // held turn in degrees at the actual front rack.
  const held = run.slice(72); // 0.6–1.0 s
  const mean = held.reduce((sum, sample) => sum + sample.rackDeg, 0) / held.length;
  const rms = Math.sqrt(held.reduce((sum, sample) => sum + (sample.rackDeg - mean) ** 2, 0) / held.length);
  const steady = steeringTarget((.52 - .1) / .9, held[0].speedKph) * MAX_STEER * degrees;
  assert.ok(Math.abs(mean - steady) < .1 && held.every(s => s.yawDegS < -5), 'trim must preserve the underlying turn');
  assert.ok(rms <= .15, 'wheel-angle ripple reached ' + rms + '° RMS');
});

test('a 2.5-second full-stick corner sustains lateral grip at speed and straightens on release', async () => {
  for (const [speed, sign] of [[150, -1], [160, 1], [240, -1]]) {
    const full = await drive(speed, [[sign, 300], [0, 180]], { throttle: holdSpeed(speed) });
    const corner = full.slice(120, 300), last = corner.at(-1), release = full.slice(300);
    assert.ok(corner.every(s => s.speedKph > speed - 8 && s.wheelDeg.every(a => Math.abs(a) > 1 && Math.abs(a) < 3)),
      'a held stick should stay in the useful wheel-angle range throughout the corner');
    assert.ok(Math.abs(last.rackDeg - steeringTarget(sign, last.speedKph) * MAX_STEER * degrees) < .02);
    const outside = Math.abs(last.wheelDeg[sign > 0 ? 0 : 1]);
    const inside = Math.abs(last.wheelDeg[sign > 0 ? 1 : 0]);
    assert.ok(inside > outside && last.wheelDeg.every(a => sign * a < 0), 'both front wheels must follow Ackermann geometry');
    assert.ok(corner.every(s => -sign * s.yawDegS > 5 && -sign * s.lateralG > .95));
    assert.ok(peak(corner, 'slipDeg') < 7 && peak(corner, 'yawDegS') < 30);
    assert.ok(release[0].rackDeg * sign < last.rackDeg * sign && release.slice(20).every(s => s.rackDeg === 0));
    assert.ok(Math.abs(release.at(-1).yawDegS) < .5 && Math.abs(release.at(-1).slipDeg) < .5);
  }
});

test('full LT plus steering at 160 km/h deflects the path farther with ABS while retaining strong deceleration', async () => {
  const entry = 160;
  const gate = 40;
  // Brake straight for 250 ms, then compare the same full LT and full
  // stick at the same gate on the actual vehicle, changing only ABS.
  async function brakeAndTurn(absEnabled, stick) {
    const run = await drive(entry, [[0, 30], [stick, 120]], { brake: 1, throttle: 0, absEnabled });
    const index = run.findIndex(sample => sample.forward >= gate);
    assert.ok(index > 0, 'the car must cross the same 40 m gate');
    assert.equal(run.slice(0, index + 1).some(sample => sample.frontAbs), absEnabled);
    const before = run[index - 1], after = run[index];
    const fraction = (gate - before.forward) / (after.forward - before.forward);
    const atGate = key => before[key] + fraction * (after[key] - before[key]);
    return { rightMetres: -atGate('displacement'), courseRightDeg: -atGate('courseDeg'), speedLoss: entry - atGate('speedKph') };
  }

  const enabled = await brakeAndTurn(true, 1), disabled = await brakeAndTurn(false, 1);
  const halfStick = await brakeAndTurn(true, .55);
  assert.ok(halfStick.rightMetres > 1 && halfStick.rightMetres < enabled.rightMetres);
  assert.ok(enabled.rightMetres > halfStick.rightMetres + .6 && enabled.rightMetres > 1.25 * disabled.rightMetres);
  assert.ok(enabled.courseRightDeg > 1.25 * disabled.courseRightDeg, 'the velocity vector must follow the turn');
  assert.ok(enabled.speedLoss > 30 && enabled.speedLoss >= .85 * disabled.speedLoss,
    'brake-pressure modulation must retain most of the speed loss while turning');
});

// A steady speed lets us compare the input and vehicle over several cycles.
const holdSpeed = target => speed => Math.max(0, Math.min(1, .28 + .15 * (target - speed)));

test('hard braking into a corner and lifting LT permits repeatable left-right trim', async () => {
  // Start both a loaded turn and a short gate-tap correction at the actual
  // brake-release speed, irrespective of the stopping power of this setup.
  for (const [releaseKph, stick, preTurn, ticksPerStroke, maxAngle, maxYaw] of [
    [80, .4, .4, 14, 1.6, 18], [95, .4, -.4, 14, 1.1, 16],
    [65, .95, 0, 10, 7, 26], [80, .95, 0, 10, 5.3, 23],
  ]) {
    let releaseTick;
    const steering = history => {
      const speed = history.at(-1)?.speedKph ?? 180;
      if (speed > releaseKph) return speed < releaseKph + 16 ? preTurn : 0;
      releaseTick ??= history.length;
      const stroke = Math.floor((history.length - releaseTick) / ticksPerStroke);
      return stroke < 6 ? (stroke % 2 ? -stick : stick) : 0;
    };
    const run = await drive(180, [[steering, 530]], {
      throttle: 0, brake: speed => Number(speed > releaseKph),
    });
    assert.ok(releaseTick > 0 && run[releaseTick - 1].brake > .95);
    assert.ok(run.slice(0, releaseTick).some(s => s.absActive));
    assert.ok(run[releaseTick].brake < 1e-9, 'the first physics step after lifting LT must release the brake');
    const post = run.slice(releaseTick);
    assert.ok(peak(post, 'rackDeg') < maxAngle && peak(post, 'yawDegS') < maxYaw,
      releaseKph + ' km/h release at ' + stick + ' stick: ' + peak(post, 'rackDeg') + '°, ' + peak(post, 'yawDegS') + '°/s');
    assert.ok(post.some(s => s.yawDegS < -2) && post.some(s => s.yawDegS > 2));
    assert.equal(post.at(-1).rackDeg, 0);
    assert.ok(Math.abs(post.at(-1).yawDegS) < .3 && Math.abs(post.at(-1).slipDeg) < .3);
  }
});

test('small alternating thumb corrections steer both ways promptly at 160 and 220 km/h', async () => {
  for (const speed of [160, 220]) {
    for (const [framesPerCycle, amplitude] of [[48, .30], [24, .40]]) {
      const ticksPerCycle = framesPerCycle * 2; // sample the thumb at 60 Hz
      const strokes = Array.from({ length: framesPerCycle * 4 }, (_, i) =>
        [amplitude * Math.sin(2 * Math.PI * i / framesPerCycle), 2]);
      const run = await drive(speed, [...strokes, [0, 180]], { throttle: holdSpeed(speed) });
      const steady = run.slice(ticksPerCycle, 4 * ticksPerCycle);
      // The dead zone flattens each zero crossing. Measure amplitude and lag
      // of the repeated correction at its driving frequency instead.
      function response(value) {
        let sine = 0, cosine = 0;
        for (const [i, row] of steady.entries()) {
          const phase = 2 * Math.PI * i / ticksPerCycle;
          sine += value(row) * Math.sin(phase);
          cosine += value(row) * Math.cos(phase);
        }
        return { amplitude: 2 * Math.hypot(sine, cosine) / steady.length, phase: Math.atan2(cosine, sine) };
      }
      const input = response(s => s.stick), rack = response(s => s.rackDeg), yaw = response(s => -s.yawDegS);
      const lag = output => (input.phase - output.phase) * ticksPerCycle * dt / (2 * Math.PI);
      assert.ok(rack.amplitude > .04 && yaw.amplitude > .55, 'both strokes must move the wheels and turn the car');
      assert.ok(rack.amplitude < (amplitude === .30 ? .31 : .48) && yaw.amplitude < 3.1,
        'small corrections must leave grip available for a stronger steering input');
      assert.ok(lag(rack) >= 0 && lag(rack) < .055, speed + ' km/h stick-to-wheel lag ' + lag(rack) + ' s');
      assert.ok(lag(yaw) > lag(rack) && lag(yaw) < .180, speed + ' km/h stick-to-yaw lag ' + lag(yaw) + ' s');
      assert.equal(run.at(-1).rackDeg, 0);
      assert.ok(Math.abs(run.at(-1).yawDegS) < .4 && Math.abs(run.at(-1).slipDeg) < .4);
    }
  }
});

test('uneven left-right trim does not spike or accumulate front-wheel angle across repeated strokes', async () => {
  // Raw stick travel and duration in 120 Hz ticks. Brief returns to centre
  // and unequal left/right strokes exercise histories that a sine wave misses.
  const strokes = [
    [.20, 12], [0, 3], [-.31, 8], [.14, 5], [-.39, 14], [0, 5], [.36, 10], [-.21, 6],
    [.26, 8], [0, 5], [-.33, 8], [.20, 11], [-.12, 6], [.30, 7], [-.19, 11],
  ];
  const repeats = 5;
  const cycleTicks = strokes.reduce((sum, [, ticks]) => sum + ticks, 0);
  const replay = [...Array.from({ length: repeats }, () => strokes).flat(), [0, 144]];
  for (const [speed, maxPerTick, maxAngle] of [[160, .12, .60], [220, .085, .42]]) {
    const run = await drive(speed, replay, { throttle: holdSpeed(speed) });
    for (const wheel of [0, 1]) {
      const angles = run.map(s => s.wheelDeg[wheel]);
      const maxStep = Math.max(...angles.map((angle, i) => Math.abs(angle - (angles[i - 1] ?? 0))));
      assert.ok(maxStep < maxPerTick, speed + ' km/h front-wheel step reached ' + maxStep + '°');
      for (const side of [-1, 1]) {
        // Both wheels point opposite to stick X in the test pad's world axes.
        // Compare the short stroke with the steady angle at this same speed.
        const rawPeak = Math.max(...strokes.map(([stick]) => -side * stick));
        const steadyAngle = steeringTarget((rawPeak - .1) / .9, speed) * MAX_STEER * degrees;
        const peaks = Array.from({ length: repeats }, (_, i) => {
          const cycle = angles.slice(i * cycleTicks, (i + 1) * cycleTicks);
          return Math.max(...cycle.map(angle => side * angle));
        });
        assert.ok(peaks.every(value => value > .6 * steadyAngle && value < maxAngle && value <= peaks[0] + .025),
          speed + ' km/h signed wheel-angle peaks across five cycles: ' + peaks);
      }
      // Released tick 18 ends at 150 ms.
      assert.ok(angles.slice(repeats * cycleTicks + 17).every(angle => angle === 0),
        'each front wheel must settle and stay centred within 150 ms of release');
    }
    assert.ok(Math.abs(run.at(-1).yawDegS) < .2 && Math.abs(run.at(-1).slipDeg) < .2);
  }
});

test('a delayed driver correcting a heading disturbance damps out repeated high-speed countersteering', async () => {
  for (const [speed, padSensitivity] of [[120, 1], [140, 1], [160, .5], [160, 1], [220, .5], [220, 1]]) {
    let raw = 0;
    function correctHeading(history, i) {
      if (i % 2 === 0) {
        // A deliberate initial right nudge. Then a driver reacts to the
        // heading and yaw seen 150 ms ago, with at most 40% stick travel.
        const seen = history.at(-19);
        const correction = .22 * (seen?.headingDeg ?? 0) + .012 * (seen?.yawDegS ?? 0);
        const target = i * dt < .38 ? .38 : Math.max(-.4, Math.min(.4, correction));
        raw += Math.max(-.075, Math.min(.075, target - raw));
      }
      return raw;
    }
    const run = await drive(speed, [[correctHeading, 8 * 120]], { throttle: holdSpeed(speed), padSensitivity });
    assert.ok(peak(run.slice(0, 120), 'headingDeg') > .7 && run.some(s => s.rackDeg < -.04));
    const late = run.slice(5 * 120);
    assert.ok(peak(late, 'yawDegS') < .8, speed + ' km/h late yaw ' + peak(late, 'yawDegS') + '°/s');
    assert.ok(peak(late, 'headingDeg') < .8, 'heading continued to swing after the correction');
  }
});

test('the duration of a near-gate thumb tap controls a usable high-speed correction', async () => {
  for (const [speed, padSensitivity] of [[160, .5], [220, 1]]) {
    const tapPeaks = [];
    for (const stick of [.90, .95, 1]) {
      let shortPeak = 0;
      for (const heldTicks of [6, 14]) { // 50 and 117 ms
        const run = await drive(speed, [[stick, heldTicks], [0, 180]], { padSensitivity });
        const held = run.slice(0, heldTicks);
        const largest = peak(run, 'rackDeg'); // include the return stroke
        assert.ok(held.at(-1).rackDeg > .05 && held.every((s, i) => !i || s.rackDeg >= held[i - 1].rackDeg - 1e-6),
          'a short press must start steering and build in the requested direction');
        assert.ok(largest > shortPeak + .04 && largest < 2.5,
          speed + ' km/h at ' + stick + ' for ' + heldTicks + ' ticks reached ' + largest + '°');
        const acceleration = peak(run, 'lateralG'), yaw = peak(run, 'yawDegS');
        assert.ok(acceleration < .75 && yaw < 18,
          speed + ' km/h at ' + stick + ' for ' + heldTicks + ' ticks reached ' + acceleration + ' g and ' + yaw + '°/s');
        assert.ok(run.every(s => s.rackDeg >= -1e-8) && run.at(-1).rackDeg === 0);
        assert.ok(Math.abs(run.at(-1).yawDegS) < 1 && Math.abs(run.at(-1).slipDeg) < .7);
        shortPeak = largest;
      }
      tapPeaks.push(shortPeak);
    }
    // The same 117 ms movement should be a similar correction anywhere
    // within the outer 10% of travel, including a tap against the rim.
    assert.ok(Math.max(...tapPeaks) - Math.min(...tapPeaks) < .65, 'tap demanded precise placement at the gate: ' + tapPeaks);
    const longer = await drive(speed, [[1, 24], [0, 180]], { padSensitivity });
    const longerPeak = peak(longer, 'rackDeg');
    assert.ok(longerPeak > tapPeaks.at(-1) + .15 && longerPeak < 8,
      'holding the stick for 200 ms should turn farther than a shorter tap: ' + longerPeak);
  }
});

test('opposite near-gate taps each steer their own way and return to centre', async () => {
  const taps = [.9, -.95, 1, -.9, .95, -1].map(stick => [stick, 14]);
  const reversal = await drive(160, [...taps, [0, 180]]);
  for (const [i, [stick]] of taps.entries()) {
    const stroke = reversal.slice(i * 14, (i + 1) * 14);
    assert.ok(stroke.at(-1).rackDeg * Math.sign(stick) > .05, 'the next tap must take over the wheel');
  }
  assert.ok(peak(reversal, 'rackDeg') < 2.5 && peak(reversal, 'slipDeg') < 2);
  assert.equal(reversal.at(-1).rackDeg, 0);
  assert.ok(Math.abs(reversal.at(-1).yawDegS) < 1);
});

test('91–97% thumb trim and two reversals remain controllable after a sustained high-speed turn', async () => {
  const holdTicks = 270, trimTicks = 8, reverseTicks = 60;
  const trim = Array.from({ length: 24 }, (_, i) => [i % 2 ? .91 : .97, trimTicks]);
  const reverseAt = holdTicks + trim.length * trimTicks;
  for (const speed of [160, 220]) {
    const run = await drive(speed, [[.94, holdTicks], ...trim, [-.97, reverseTicks], [.91, reverseTicks], [0, 180]],
      { throttle: holdSpeed(speed) });
    const trimmed = run.slice(holdTicks, reverseAt);
    assert.ok(trimmed.every(s => s.speedKph > speed - 8 && s.yawDegS < -5));
    for (const wheel of [0, 1]) {
      const angles = trimmed.map(s => s.wheelDeg[wheel]);
      const spread = Math.max(...angles) - Math.min(...angles);
      assert.ok(spread > .05 && spread < .4, 'six percent stick travel moved a front wheel by ' + spread + '°');
    }
    const yaw = trimmed.map(s => s.yawDegS);
    assert.ok(Math.max(...yaw) - Math.min(...yaw) < 2, 'near-gate trim introduced yaw oscillation');
    for (const [start, side] of [[reverseAt, -1], [reverseAt + reverseTicks, 1]]) {
      const stroke = run.slice(start, start + reverseTicks);
      assert.ok(side * (stroke[0].rackDeg - run[start - 1].rackDeg) > 0, 'unwind must begin in the first observed tick');
      const wheelCross = stroke.findIndex(s => s.wheelDeg.every(a => -side * a > .05));
      const yawCross = stroke.findIndex(s => -side * s.yawDegS > 1);
      assert.ok(wheelCross >= 0 && wheelCross * dt < .14);
      assert.ok(yawCross > wheelCross && yawCross * dt < .33 && -side * stroke.at(-1).yawDegS > 5);
    }
    assert.ok(peak(run, 'slipDeg') < 7 && peak(run, 'yawDegS') < 30);
    assert.equal(run.at(-1).rackDeg, 0);
    assert.ok(Math.abs(run.at(-1).yawDegS) < .5 && Math.abs(run.at(-1).slipDeg) < .5);
  }
});

test('driver countersteer arrests rear-axle breakaway on both sides before it develops into a large slide', async () => {
  const cornerTicks = 80, skidTicks = 30, responseTicks = 48;
  const release = cornerTicks + skidTicks;
  const pullingRearBrake = tick => tick >= cornerTicks && tick < release;
  const pedals = {
    throttle: (_, tick) => pullingRearBrake(tick) ? 0 : .2,
    handbrake: tick => Number(pullingRearBrake(tick)),
  };
  for (const side of [-1, 1]) {
    async function replay(response, reactionTicks = 0) {
      // Release the rear brake on the same tick in every run. Allow a
      // delayed response, then hold the chosen correction for 400 ms.
      const run = await drive(160,
        [[side * .78, release + reactionTicks], [response, responseTicks], [0, 312 - reactionTicks]], pedals);
      const beforeSkid = run[cornerTicks - 1], atRelease = run[release - 1];
      assert.ok(atRelease.speedKph > 145 && side * atRelease.slipDeg > 5);
      assert.ok(-side * atRelease.yawDegS > -side * beforeSkid.yawDegS + 12);
      assert.ok(side * (atRelease.rearSlipDeg - atRelease.frontSlipDeg) > .5 &&
        side * (atRelease.rearSlipDeg - beforeSkid.rearSlipDeg) > 2, 'rear tyres must actually break away');
      const after = run.slice(release);
      const lastUnsettled = after.findLastIndex(s => Math.abs(s.slipDeg) >= 2 || Math.abs(s.yawDegS) >= 6);
      return {
        peakSlip: peak(after, 'slipDeg'), yawTravel: after.reduce((sum, s) => sum + Math.abs(s.yawDegS) * dt, 0),
        recovered: (lastUnsettled + 1) * dt, after,
      };
    }
    const neutral = await replay(0), intoCorner = await replay(side * .78);
    // Zero stick lets the fronts return to centre even with a sliding rear.
    assert.ok(neutral.after.slice(20).every(s => s.rackDeg === 0));
    // Repeat with a 70% stroke given 67 ms later to exercise both stick
    // placement and driver reaction time.
    for (const [travel, delay] of [[1, 0], [.70, 8]]) {
      const catchSlide = await replay(-side * travel, delay);
      for (const other of [neutral, intoCorner]) {
        assert.ok(catchSlide.peakSlip < .75 * other.peakSlip && catchSlide.yawTravel < .8 * other.yawTravel,
          'peak slip and total rotation with countersteer must both improve: ' + catchSlide.peakSlip + '° vs ' + other.peakSlip + '°');
        assert.ok(catchSlide.recovered < other.recovered - .25 && catchSlide.recovered < 1.25,
          'the driver must be able to catch and unwind in this recoverable slide');
      }
      assert.ok(catchSlide.after.slice(-60).every(s => Math.abs(s.slipDeg) < 1 && Math.abs(s.yawDegS) < 2));
    }
  }
});
