import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createInput } from '../src/input.js';
import { AERO, createPhysics } from '../src/physics.js';
import { VEHICLE_SPEC, closedThrottleDragTorque, fullLoadTorque, practiceTorque } from '../src/vehicle-spec.js';
import { createTrack } from '../src/track.js';
import { MAX_STEER, WHEELBASE } from '../src/steering.js';
import { flatPad } from '../test-support/flat-pad.js';
import { spaRacingLineSteering } from '../test-support/spa-racing-line.js';
import { measureDynamics } from '../tools/gt4-dynamics-audit.mjs';
import { createSpeedController } from '../test-support/speed-controller.js';

const dt = 1 / 120;
const toDegrees = 180 / Math.PI;

function angles(q) {
  return {
    pitch: Math.asin(Math.max(-1, Math.min(1, 2 * (q.y * q.z - q.w * q.x)))) * toDegrees,
    roll: Math.atan2(2 * (q.w * q.z + q.x * q.y), 1 - 2 * (q.x * q.x + q.z * q.z)) * toDegrees,
  };
}

function accelerateTo(sim, kph) {
  for (let i = 0; i < 120 * 25; i++) {
    const state = sim.step(dt, { throttle: 1 });
    if (state.speedKph >= kph) return state;
  }
  assert.fail('Could not reach target entry speed');
}

function dispatchKey(host, code, down, time) {
  const event = new Event(down ? 'keydown' : 'keyup', { cancelable: true });
  event.code = code;
  if (time !== undefined) Object.defineProperty(event, 'timeStamp', { value: time });
  host.dispatchEvent(event);
}

function keyboardDriver(sim, frame = dt) {
  const host = new EventTarget();
  let clock = 0;
  host.performance = { now: () => clock };
  const input = createInput(host);
  return {
    input,
    key(code, down) { dispatchKey(host, code, down, clock); },
    drive(elapsed = frame) {
      input.sample();
      clock += elapsed * 1000;
      return sim.step(elapsed, input.sampleStep, clock);
    },
  };
}

function withPhysics(track, start, run) {
  return createPhysics(track, start).then((sim) => {
    try {
      run(sim);
    } finally {
      sim.dispose();
    }
  });
}

// Use the same fixed road mesh while placing the car on its shoulder or above it.
function displacedGrid(x, y) {
  const pad = flatPad();
  return {
    ...pad,
    points: Array.from({ length: 2000 }, (_, i) => pad.at(i * 4)),
    at(distance) {
      const p = pad.at(distance);
      return { ...p, x: p.x + x, y: p.y + y };
    },
    sample: pad.sample.bind(pad),
  };
}

function straightRun(sim, input, ticks, observe) {
  let s = sim.getState(),
    impulse = 0,
    spinning = 0,
    peakSlip = 0,
    hundredTime = null;
  const entry = s.velocity.z;
  for (let i = 0; i < ticks; i++) {
    const previousKph = s.speedKph;
    const { velocity, quaternion: q } = s;
    const drag = -AERO.drag * Math.hypot(velocity.x, velocity.y, velocity.z) * velocity.z;
    const upZ = 2 * (q.w * q.x + q.y * q.z);
    const aero = drag - (AERO.frontDownforce + AERO.rearDownforce) * Math.max(0, s.signedSpeed) ** 2 * upZ;
    s = sim.step(dt, input);
    observe?.(previousKph, s, i * dt);
    const tyreForce = s.wheels.reduce((sum, wheel) => sum + wheel.tractionForce, 0);
    impulse += (tyreForce + aero) * dt;
    // On the flat straight all four tread directions are parallel to world Z.
    // Compare the rigid body's measured delta-v with the independently
    // integrated road forces and aerodynamic impulse at every physics tick.
    assert.ok(Math.abs(s.velocity.z - entry - impulse / VEHICLE_SPEC.mass) < 0.003, 'wheel-force impulse mismatch');
    const rear = s.wheels[2];
    peakSlip = Math.max(peakSlip, Math.abs(rear.longitudinalSlip));
    if (Math.abs(rear.slipSpeed) > 2 && Math.abs(rear.longitudinalSlip) > 0.25) spinning += dt;
    if (hundredTime === null && s.speedKph >= 100) hundredTime = (i + 1) * dt;
  }
  return { s, spinning, peakSlip, hundredTime };
}

test('the running GT4 uses the specified wheel geometry, mass and full-load engine curve', () =>
  withPhysics(flatPad(), 250, sim => {
    const s = sim.step(dt);
    const [fl, fr, rl, rr] = s.wheels;
    assert.equal(fl.z - rl.z, 2.476);
    assert.equal(fl.x - fr.x, VEHICLE_SPEC.front.trackWidth);
    assert.equal(rl.x - rr.x, VEHICLE_SPEC.rear.trackWidth);
    for (const wheel of [fl, fr]) assert.deepEqual([wheel.radius, wheel.treadWidth], [0.325, 0.269]);
    for (const wheel of [rl, rr]) assert.deepEqual([wheel.radius, wheel.treadWidth], [0.341, 0.284]);
    assert.equal(VEHICLE_SPEC.unladenMass, 1330);
    assert.equal(VEHICLE_SPEC.mass, 1375 + 85);
    assert.equal(VEHICLE_SPEC.gearRatios.length, 7);
    assert.equal(fullLoadTorque(6000), 465);
    assert.ok(Math.abs(fullLoadTorque(8300) * 8300 * Math.PI / 30 - 368000) < 1);
    for (let rpm = 1000; rpm <= 9000; rpm += 10) {
      assert.ok(fullLoadTorque(rpm) <= 465 && fullLoadTorque(rpm) * rpm * Math.PI / 30 <= 368001);
    }
    assert.equal(practiceTorque(3500), fullLoadTorque(3500));
    assert.ok(Math.abs(practiceTorque(8300) * 8300 * Math.PI / 30 - VEHICLE_SPEC.practicePowerLimitW) < 1);
    let engine = sim.reset(250), checked = 0;
    for (let i = 0; i < 250; i++) {
      const rpm = engine.rpm;
      engine = sim.step(dt, { brake: 1, throttle: 1 });
      if (rpm > 2000 && rpm < 8700) {
        assert.ok(Math.abs(engine.engineTorque - practiceTorque(rpm)) < 1e-6);
        checked++;
      }
    }
    assert.ok(checked > 25 && Math.abs(engine.rpm - 9000) < 10);
  }));

test('rolling launches, reverse and lift-off accelerate by the signed wheel-force impulse', () =>
  withPhysics(flatPad(), 250, (sim) => {
    const gentle = straightRun(sim, { throttle: 0.25 }, 480);
    assert.ok(gentle.s.speedKph > 18 && gentle.peakSlip < 0.08);
    assert.equal(gentle.s.clutch, 1);
    const rearOmega = (gentle.s.wheels[2].omega + gentle.s.wheels[3].omega) / 2;
    const shaftRpm = rearOmega * VEHICLE_SPEC.gearRatios[0] * VEHICLE_SPEC.finalDrive * 60 / (2 * Math.PI);
    assert.ok(Math.abs(gentle.s.rpm - shaftRpm) < 35);
    const coast = straightRun(sim, {}, 120);
    assert.ok(coast.s.speedKph < gentle.s.speedKph && coast.s.wheels[2].tractionForce < 0);
    sim.reset(250);
    const full = straightRun(sim, { throttle: 1 }, 600);
    assert.ok(full.hundredTime > 3.5 && full.hundredTime < 4.8);
    assert.ok(full.peakSlip > 0.3 && full.s.gear >= 2);
    sim.reset(250);
    sim.step(dt, { reverse: true });
    const backing = straightRun(sim, { brake: 0.5 }, 180);
    assert.ok(backing.s.gear === -1 && backing.s.signedSpeed < -2);
    assert.ok(backing.s.wheels[2].tractionForce < -500 && backing.s.wheels[2].longitudinalSlip < 0);
  }));

test('the restricted practice car retains its acceleration, terminal speed, braking and in-gear lift-off', async () => {
  // Broad regression windows for this dry practice setup. These measurements
  // exercise the complete car on driver inputs, with no direct velocity writes.
  const run = await measureDynamics();
  const hundredToTwoHundred = run.acceleration.find(segment => segment.fromKph === 100);
  assert.ok(hundredToTwoHundred.seconds > 8 && hundredToTwoHundred.seconds < 10);
  assert.ok(run.topSpeed.kph > 270 && run.topSpeed.kph < 290);
  assert.equal(run.topSpeed.gear, 7);
  assert.ok(run.topSpeed.rpm < VEHICLE_SPEC.redlineRpm - 500);
  assert.ok(run.steadyStops[0].metres > 29 && run.steadyStops[0].metres < 35);
  assert.ok(run.continuousStop.at(-1).meanG < -0.8, 'braking must last through walking speed');
  assert.deepEqual(run.coasting.gears, [4, 4]);
  assert.ok(run.coasting.metres > 265 && run.coasting.metres < 345);
  const [second, third] = run.coastingAt100;
  assert.deepEqual(second.gears, [2, 2]);
  assert.deepEqual(third.gears, [3, 3]);
  assert.ok(second.metres < third.metres * 0.8);
});

test('pre-revving stores flywheel energy while stopped; low grip prolongs wheelspin and reduces thrust', async () => {
  const runs = [];
  const fullThrottle = { throttle: 1, tractionMode: 'sport' };
  // A pre-revved flywheel initially adds thrust. Compare acceleration at the
  // same road speeds once the clutch bites, while the pre-revved tyres slip.
  function launch(sim) {
    const gates = [15, 20], times = [];
    const run = straightRun(sim, fullThrottle, 120, (before, state, seconds) => {
      const gate = gates[times.length];
      if (before < gate && state.speedKph >= gate) {
        times.push(seconds + dt * (gate - before) / (state.speedKph - before));
      }
    });
    return { ...run, splitSeconds: times[1] - times[0] };
  }
  for (const lateral of [0, 254]) {
    await withPhysics(displacedGrid(lateral, 0), 250, (sim) => {
      for (const hold of ['brake', 'handbrake']) {
        sim.reset(250);
        const held = straightRun(sim, { ...fullThrottle, [hold]: 1 }, 180).s;
        assert.ok(held.rpm > 7400 && held.speedKph < 0.1 && held.gear === 1);
        assert.equal(held.clutch, 0);
        assert.ok(held.wheels.every((w) => Math.abs(w.omega) < 0.1));
        const result = launch(sim);
        assert.ok(result.spinning > 0.72, 'rear tyres should sustain wheelspin after clutch engagement');
        assert.ok(result.s.clutch > 0.9 && result.s.wheels[2].slipSpeed > 5);
        if (hold === 'brake') {
          const rear = result.s.wheels[2];
          runs.push({ speed: result.s.speedKph, force: rear.tractionForce, slip: rear.slipSpeed,
            splitSeconds: result.splitSeconds });
        }
      }
      if (lateral === 0) {
        sim.reset(250);
        straightRun(sim, {}, 180); // let the suspension settle for the same duration
        const ordinary = launch(sim);
        assert.ok(ordinary.splitSeconds * 1.05 < runs[0].splitSeconds);
        assert.ok(ordinary.s.speedKph > runs[0].speed);
        assert.ok(ordinary.s.wheels[2].tractionForce > runs[0].force);
        assert.ok(Math.abs(ordinary.s.wheels[2].longitudinalSlip) < 0.11);
      }
    });
  }
  const [asphalt, grass] = runs;
  assert.ok(grass.speed < asphalt.speed * 0.55);
  assert.ok(grass.force < asphalt.force * 0.55 && grass.slip > asphalt.slip * 1.5);
});

test('full throttle RPM follows net flywheel torque as the clutch takes up load', () =>
  withPhysics(flatPad(), 250, (sim) => {
    const radPerRpm = (2 * Math.PI) / 60;
    const start = sim.getState();
    const hold = { brake: 1, throttle: 1 };
    let s = sim.step(dt, hold);
    assert.equal(s.clutchTorque, 0);
    // Measure inertia from the freely accelerating engine, then use the same
    // value to predict every tick with the drivetrain under load.
    const inertia = (s.engineTorque * dt) / ((s.rpm - start.rpm) * radPerRpm);
    assert.ok(inertia > 0.1 && inertia < 0.8);
    let slowingUnderLoad = 0, coupled = 0;
    for (let i = 0; i < 360; i++) {
      const previousRpm = s.rpm;
      s = sim.step(dt, i < 160 ? hold : { throttle: 1 });
      const rpmChange = ((s.engineTorque - s.clutchTorque) * dt) / (inertia * radPerRpm);
      assert.ok(Math.abs(s.rpm - previousRpm - rpmChange) < 1, 'flywheel angular impulse mismatch');
      if (s.clutchTorque > s.engineTorque + 25 && rpmChange < 0) slowingUnderLoad += dt;
      if (s.clutch > 0.98 && s.gear === 1) {
        const axleOmega = (s.wheels[2].omega + s.wheels[3].omega) / 2;
        const shaftRpm = axleOmega * VEHICLE_SPEC.gearRatios[0] * VEHICLE_SPEC.finalDrive / radPerRpm;
        if (Math.abs(shaftRpm - s.rpm) < 120) coupled += dt;
      }
    }
    assert.ok(slowingUnderLoad > 0.05, 'clutch load should briefly pull revs down at full throttle');
    assert.ok(coupled > 0.4, 'engine should then turn with the loaded rear axle');
  }));

test('airborne drive torque spins the rear wheels without contact force or chassis acceleration', () =>
  withPhysics(displacedGrid(0, 5), 250, (sim) => {
    const { s } = straightRun(sim, { throttle: 1, steer: 1 }, 45);
    assert.ok(s.wheels.every(w => !w.grounded && w.normalLoad === 0 &&
      w.tractionForce === 0 && w.lateralForce === 0 && w.slipSpeed === 0));
    assert.ok(s.wheels[2].omega > 30 && s.wheels[0].omega === 0);
    assert.ok(s.rpm > 3500 && s.speedKph < 0.01);
    assert.ok(Math.abs(s.heading) < 1e-6 && Math.abs(s.yawRate) < 1e-6);
  }));

test('a coupled engine absorbs closed-throttle torque at the driven axle during lift-off', () =>
  withPhysics(flatPad(), 250, sim => {
    // Inter-engine range from the EPA zero-pedal curves scaled to the
    // Clubsport displacement at matched mean piston speed.
    for (const [rpm, low, high] of [[3000, 43, 51], [6000, 65, 77]]) {
      const drag = closedThrottleDragTorque(rpm);
      assert.ok(drag >= low && drag <= high);
    }
    const entry = accelerateTo(sim, 160);
    let s = entry;
    for (let i = 0; i < 240; i++) {
      const before = s;
      s = sim.step(dt, {});
      if (i < 60) continue; // allow tyre slip and acceleration load transfer to settle
      assert.equal(s.gear, entry.gear);
      assert.equal(s.clutch, 1);
      assert.equal(s.brake, 0);
      assert.equal(s.throttle, 0);
      assert.ok(Math.abs(s.engineTorque + closedThrottleDragTorque(before.rpm)) < 1e-6);
      assert.ok(s.clutchTorque < 0 && s.wheels.slice(2).every(w => w.tractionForce < 0));
    }
  }));

test('a lift-off downshift spins up the free engine and coasting below idle releases the axle', () =>
  withPhysics(flatPad(), 100, sim => {
    let previous = accelerateTo(sim, 160), shifts = 0, openClutch = false;
    let entryRpm = 0, blipped = false, stopped = false;
    for (let tick = 0; tick < 120 * 110; tick++) {
      // Wheel objects are reused by the next step. Capture shaft speed before recoupling.
      const axleOmega = (previous.wheels[2].omega + previous.wheels[3].omega) / 2;
      const s = sim.step(dt, {});
      assert.equal(s.throttle, 0);
      assert.equal(s.brake, 0);
      if (s.gear < previous.gear) {
        shifts++;
        openClutch = true;
        entryRpm = previous.rpm;
        blipped = false;
      }
      if (openClutch && s.clutch === 0 && s.engineTorque > 100) blipped = true;
      if (openClutch && s.clutch > 0) {
        const shaftRpm = axleOmega * VEHICLE_SPEC.gearRatios[s.gear - 1] * VEHICLE_SPEC.finalDrive * 30 / Math.PI;
        assert.ok(blipped && previous.rpm > entryRpm && Math.abs(previous.rpm - shaftRpm) < 100);
        openClutch = false;
      }
      if (shifts) {
        const deceleration = (previous.speedKph - s.speedKph) / (3.6 * dt);
        assert.ok(deceleration < 0.2 * 9.81, 'no wheel-lock impulse when the PDK re-engages');
      }
      if (s.speedKph < 0.01) {
        assert.equal(s.clutch, 0);
        assert.equal(s.clutchTorque, 0);
        assert.ok(Math.abs(s.rpm - 1050) < 1);
        assert.equal(s.autoHold, false);
        stopped = true;
        break;
      }
      previous = s;
    }
    assert.ok(shifts >= 2 && stopped, 'the idle governor must not sustain a rolling car');
  }));

test('200 km/h panic stop keeps sprung chassis loaded through deceleration and standstill', () =>
  withPhysics(flatPad(), 250, (sim) => {
    const entry = accelerateTo(sim, 200);
    let s = entry,
      maxPitch = 0;
    for (let i = 0; i < 120 * 7 && s.speedKph > 1; i++) {
      s = sim.step(dt, { brake: 1 });
      maxPitch = Math.max(maxPitch, Math.abs(angles(s.quaternion).pitch));
      assert.ok(
        s.wheels.every((w) => w.grounded),
        'a wheel lifted during a straight-line ABS stop',
      );
    }
    assert.ok(s.speedKph < 1);
    const distance = s.position.z - entry.position.z;
    assert.ok(
      distance > 98 && distance < 119,
      'brake distance outside calibrated GT range: ' + distance,
    );
    assert.ok(
      maxPitch > 0.3 && maxPitch < 1.8,
      'suspension must pitch under braking without pitching over',
    );
    assert.equal(s.recoveryCount, 0);
    for (let i = 0; i < 180; i++) s = sim.step(dt, { brake: 0.85 });
    assert.equal(s.gear, 1, 'the same brake application should hold the car in drive');
    assert.ok(s.speedKph < 0.1);
    for (let i = 0; i < 90; i++) s = sim.step(dt, { brake: 0.85, source: 'gamepad' });
    assert.equal(s.gear, 1, 'device handover while braking is not a release');
    sim.step(dt, { brake: 0.02, source: 'gamepad' }); // residual pressure on a released analogue pedal
    for (let i = 0; i < 100; i++) s = sim.step(dt, { brake: 0.85, source: 'gamepad' });
    assert.equal(s.gear, -1);
    assert.ok(s.signedSpeed < -0.3);
  }));

test('braking and steering with the keys turns during the remaining travel and then holds still', () =>
  withPhysics(createTrack(), 0, (sim) => {
    const { input, key, drive } = keyboardDriver(sim, 1 / 60);
    for (const [speed, minAngle] of [[5, 0.8], [10, 2.7], [15, 5.6], [20, 9.5]]) {
      for (const alreadyBraking of [true, false]) {
        for (const direction of ['KeyA', 'KeyD']) {
          sim.reset(0);
          input.clear();
          let s = accelerateTo(sim, speed + (alreadyBraking ? 18 : 0));
          key('KeyS', true);
          if (alreadyBraking) {
            for (let i = 0; i < 120 && s.speedKph > speed; i++) s = drive();
            assert.ok(Math.abs(s.speedKph - speed) < 1);
          }
          const entry = s;
          key(direction, true);
          for (let i = 0; i < 150; i++) s = drive();
          const headingDelta = s.heading - entry.heading;
          const turn = Math.atan2(Math.sin(headingDelta), Math.cos(headingDelta)) * toDegrees;
          const signedTurn = direction === 'KeyA' ? turn : -turn;
          assert.ok(signedTurn > minAngle, `turn at ${speed} km/h was only ${signedTurn}°`);
          assert.ok(s.speedKph < 0.15 && s.gear === 1, 'holding S should keep the car stopped');
        }
      }
    }
    // Looking back and releasing the look key never rearms a held service brake.
    const releaseId = input.sample().brakeReleaseId;
    key('ArrowDown', true);
    key('ArrowDown', false);
    assert.equal(input.sample().brakeReleaseId, releaseId);
    for (let i = 0; i < 40; i++) drive();
    assert.equal(sim.getState().gear, 1);
    // A new input device may have a different release count. Taking over
    // from an active pedal still requires a release on the new device.
    input.setTouch('brake', true);
    input.setTouch('brake', false);
    input.setTouch('brake', true);
    for (let i = 0; i < 40; i++) drive();
    assert.equal(sim.getState().gear, 1);
    key('KeyS', false);
    key('KeyS', true);
    for (let i = 0; i < 40; i++) drive();
    assert.equal(sim.getState().gear, 1);
    // The complete release and new press occur inside one slow render frame.
    key('KeyS', false);
    key('KeyS', true);
    assert.equal(drive(1 / 15).brake, 1);
    for (let i = 0; i < 60; i++) drive();
    assert.equal(sim.getState().gear, -1);
    assert.ok(sim.getState().signedSpeed < -0.3);
    input.dispose();
  }));

test('releasing the brake at 3 km/h allows steering while coasting down through parking speed', () =>
  withPhysics(flatPad(), 500, (sim) => {
    for (const direction of ['KeyA', 'KeyD']) {
      const { input, key, drive } = keyboardDriver(sim);
      let s = sim.reset(500);
      key('KeyW', true);
      for (let i = 0; i < 360 && s.speedKph < 15; i++) s = drive();
      key('KeyW', false);
      key('KeyS', true);
      for (let i = 0; i < 240 && s.speedKph > 3.1; i++) s = drive();
      assert.ok(s.speedKph > 2.65 && s.speedKph <= 3.1);
      const entry = s;
      key('KeyS', false);
      key(direction, true);
      let metres = 0;
      for (let i = 0; i < 360; i++) {
        const p = s.position;
        s = drive();
        metres += Math.hypot(s.position.x - p.x, s.position.z - p.z);
        assert.equal(s.brake, 0);
        const stroke = direction === 'KeyA' ? -s.steering : s.steering;
        if (i === 0) assert.ok(stroke > 0 && stroke < .25, 'turn-in starts on the brake-release tick');
        if (i === 20) assert.equal(stroke, 1, 'parking speed allows full mechanical lock');
      }
      const turn = (s.heading - entry.heading) * toDegrees * (direction === 'KeyA' ? 1 : -1);
      assert.ok(s.speedKph > 0.8 && s.speedKph < 2 && s.gear === 1);
      assert.ok(metres > 1.4 && turn > 22, `coasted ${metres} m and turned ${turn}°`);
      input.dispose();
    }
  }));

test('ABS preserves front lateral grip when full steering is applied during a low-speed stop', () =>
  withPhysics(flatPad(), 250, (sim) => {
    function stop(steer, absEnabled) {
      sim.reset(250);
      let s = accelerateTo(sim, 35);
      for (let i = 0; i < 120 && s.speedKph > 20; i++) s = sim.step(dt, { brake: 1, absEnabled });
      assert.ok(Math.abs(s.speedKph - 20) < 0.5);
      const entry = s;
      let metres = 0, frontLateralImpulse = 0;
      for (let i = 0; i < 120; i++) {
        const previous = s.position;
        s = sim.step(dt, { brake: 1, steer, absEnabled });
        metres += Math.hypot(s.position.x - previous.x, s.position.z - previous.z);
        // Compare the rolling corner-entry phase; parking drag dominates the
        // last few km/h as both stops run down to the same standstill.
        if (s.speedKph > 5) frontLateralImpulse += Math.abs(s.wheels[0].lateralForce + s.wheels[1].lateralForce) * dt;
      }
      assert.ok(s.speedKph < 0.1 && s.gear === 1);
      // Fixed steps cross 20 km/h at different points within a tick. Compare
      // stopping distances at equal entry kinetic energy.
      return { metres: metres * (20 / entry.speedKph) ** 2,
        degrees: -steer * (s.heading - entry.heading) * toDegrees, frontLateralImpulse };
    }
    const straight = stop(0, true);
    for (const steer of [-1, 1]) {
      const turn = stop(steer, true), locked = stop(steer, false);
      assert.ok(turn.degrees > 9 && turn.degrees > 2 * locked.degrees);
      assert.ok(turn.frontLateralImpulse > 1.35 * locked.frontLateralImpulse);
      // At the same kinetic energy average deceleration is inversely proportional
      // to stopping distance. Preserve at least 80% of the straight-line stop
      // while the front slicks also deliver the measured lateral impulse.
      assert.ok(turn.metres > straight.metres && straight.metres / turn.metres > 0.80);
    }
  }));

test('at 60 km/h unassisted front wheels spin back up and turn immediately after brake release', () =>
  withPhysics(flatPad(), 250, sim => {
    const off = { tractionMode: 'off', stabilityMode: 'off', absEnabled: false };
    for (const direction of [-1, 1]) {
      for (const brake of [0, 1]) {
        sim.reset(250);
        let s = accelerateTo(sim, 85);
        for (let i = 0; i < 240 && s.speedKph > 60; i++) s = sim.step(dt, { ...off, brake: 1 });
        assert.ok(s.speedKph > 59 && s.speedKph <= 60 && s.wheels.slice(0, 2).every(w => w.omega === 0));
        const entryCourse = Math.atan2(s.velocity.x, s.velocity.z);
        for (let i = 0; i < 24; i++) {
          s = sim.step(dt, { ...off, steer: 0.35 * direction, brake });
          assert.equal(s.steering, 0.35 * direction);
          assert.ok(s.wheels.slice(0, 2).every(w => w.absPressure === brake && w.grounded));
          if (i === 5 && !brake) {
            assert.ok(s.wheels.slice(0, 2).every(w => w.omega > 35));
            assert.ok(-direction * (s.wheels[0].lateralForce + s.wheels[1].lateralForce) > 6000);
          }
        }
        const change = -direction * (Math.atan2(s.velocity.x, s.velocity.z) - entryCourse) * toDegrees;
        if (brake) assert.ok(Math.abs(change) < 0.3);
        else assert.ok(change > 3.5);
      }
    }
  }));

function brakeFromSpeed(sim, { kph, throttle, reverse = false, steer = 0, absEnabled }) {
  let s = sim.reset(500);
  if (reverse) s = sim.step(dt, { reverse: true });
  const drive = reverse ? { brake: throttle } : { throttle };
  for (let i = 0; i < 3000 && s.speedKph < kph; i++) s = sim.step(dt, drive);
  assert.ok(s.speedKph >= kph);
  const entry = s;
  const command = reverse ? { throttle: 1 } : { brake: 1 };
  // ABS is independent of traction and yaw assistance.
  const controls = { ...command, steer, assistMode: 'off', absEnabled };
  let seconds = 0, slipIntegral = 0, pressureSpread = 0, courseDeflection = 0;
  const activeWheels = new Set();
  while (s.speedKph > kph * 0.4 && seconds < 6) {
    s = sim.step(dt, controls);
    seconds += dt;
    assert.equal(s.absActive, s.wheels.some(w => w.absActive));
    const pressure = s.wheels.map(w => w.absPressure);
    pressureSpread = Math.max(pressureSpread, Math.max(...pressure) - Math.min(...pressure));
    for (const [index, wheel] of s.wheels.entries()) {
      assert.ok(wheel.absPressure >= 0 && wheel.absPressure <= 1);
      if (wheel.absActive) {
        assert.ok(wheel.grounded && wheel.absPressure < 1);
        activeWheels.add(index);
      }
      if (absEnabled === false) assert.equal(wheel.absPressure, 1);
      const brakingSlip = (reverse ? 1 : -1) * wheel.longitudinalSlip;
      slipIntegral += Math.max(0, brakingSlip) * dt / 4;
    }
    if (Math.abs(seconds - 0.6) < dt / 2) {
      courseDeflection = -Math.atan2(s.velocity.x, s.velocity.z) * toDegrees;
    }
  }
  assert.ok(seconds < 6 && s.speedKph < 0.42 * entry.speedKph);
  const released = sim.step(dt, { assistMode: 'off', absEnabled });
  assert.equal(released.absActive, false);
  assert.ok(released.wheels.every(w => !w.absActive && w.absPressure === 0));
  return { meanSlip: slipIntegral / seconds, activeWheels, pressureSpread, courseDeflection };
}

test('individual ABS valves respond to grip and travel direction and release with the service brake', async () => {
  await withPhysics(displacedGrid(254, 0), 500, sim => {
    for (const reverse of [false, true]) {
      // The 254-m grid is on the grass shoulder. Partial drive brings the car
      // to the same entry speed without introducing a powered slide first.
      const run = { kph: reverse ? 25 : 40, throttle: reverse ? 0.45 : 0.38, reverse };
      const enabled = brakeFromSpeed(sim, run);
      const disabled = brakeFromSpeed(sim, { ...run, absEnabled: false });
      assert.equal(enabled.activeWheels.size, 4);
      assert.ok(enabled.pressureSpread > 0.1);
      assert.equal(disabled.activeWheels.size, 0);
      assert.ok(enabled.meanSlip < disabled.meanSlip * 0.8, 'ABS should prevent persistent wheel lock');
    }
  });
  await withPhysics(flatPad(), 500, sim => {
    const run = { kph: 85, throttle: 1, steer: 0.23 };
    const enabled = brakeFromSpeed(sim, run);
    const disabled = brakeFromSpeed(sim, { ...run, absEnabled: false });
    assert.ok(enabled.activeWheels.size > 0 && enabled.pressureSpread > 0.1);
    assert.equal(disabled.activeWheels.size, 0);
    assert.ok(enabled.courseDeflection > disabled.courseDeflection + 0.5,
      'ABS should allow the direction of travel to follow the steered fronts');
  });
});

test('the handbrake can lock the rear wheels without activating service ABS', () =>
  withPhysics(flatPad(), 500, sim => {
    accelerateTo(sim, 45);
    let rearLock = 0;
    for (let i = 0; i < 50; i++) {
      const s = sim.step(dt, { handbrake: 1, absEnabled: true });
      assert.equal(s.absActive, false);
      assert.ok(s.wheels.every(w => w.absPressure === 0 && !w.absActive));
      rearLock = Math.max(rearLock, -s.wheels[2].longitudinalSlip, -s.wheels[3].longitudinalSlip);
    }
    assert.ok(rearLock > 0.7, 'handbrake should be able to lock the rear axle');
    sim.reset(500);
    accelerateTo(sim, 60);
    let frontABS = false;
    for (let i = 0; i < 70; i++) {
      const s = sim.step(dt, { brake: 1, handbrake: 1 });
      frontABS ||= s.wheels[0].absActive || s.wheels[1].absActive;
      assert.ok(!s.wheels[2].absActive && !s.wheels[3].absActive);
    }
    assert.ok(frontABS, 'service ABS can still modulate the fronts with the handbrake on');
  }));

test('settled braking transfers the deceleration load to the front axle on level asphalt', () =>
  withPhysics(flatPad(), 500, sim => {
    let s = sim.getState();
    for (let i = 0; i < 180; i++) s = sim.step(dt);
    const staticLoad = s.wheels.reduce((sum, wheel) => sum + wheel.normalLoad, 0);
    assert.ok(Math.abs(staticLoad - VEHICLE_SPEC.mass * 9.81) < 75);
    const frontShare = (s.wheels[0].normalLoad + s.wheels[1].normalLoad) / staticLoad;
    for (const brake of [0.45, 1]) {
      sim.reset(500);
      s = accelerateTo(sim, 95);
      for (let i = 0; i < 70; i++) s = sim.step(dt); // Settle pitch from acceleration.
      let measured = 0, expected = 0;
      for (let i = 0; i < 95; i++) {
        const speed = s.signedSpeed;
        s = sim.step(dt, { brake });
        if (i < 45) continue; // Exclude the initial pitch acceleration.
        const total = s.wheels.reduce((sum, wheel) => sum + wheel.normalLoad, 0);
        measured += s.wheels[0].normalLoad + s.wheels[1].normalLoad - frontShare * total;
        // Drag acts at the CG, 7 cm below the body origin. Tyre forces act at
        // track height zero and provide the pitch moment.
        const roadForce = VEHICLE_SPEC.mass * (speed - s.signedSpeed) / dt - AERO.drag * speed ** 2;
        expected += roadForce * (s.position.y - 0.07) / WHEELBASE;
      }
      assert.ok(expected > 0 && Math.abs(measured / expected - 1) < 0.12,
        `front load transfer averaged ${measured / 50} N, expected ${expected / 50} N`);
    }
  }));

// The unaided run keeps the front wheels rolling below full service pressure.
for (const [name, startingPressure, aids] of [
  ['with the default driving assists', 1, {}],
  ['with all assists disabled', 0.75, { tractionMode: 'off', stabilityMode: 'off', absEnabled: false }],
]) {
  test('trail braking frees front lateral force as the suspension unloads ' + name, () =>
    withPhysics(flatPad(), 500, sim => {
      const controls = { steer: 0.19, ...aids };
      function branch(release) {
        sim.reset(500);
        let s = accelerateTo(sim, 90);
        for (let i = 0; i < 360 && s.speedKph > 67; i++) s = sim.step(dt, { ...controls, brake: startingPressure });
        assert.ok(s.speedKph > 66 && s.speedKph <= 67);
        const entrySpeed = s.speedKph;
        const samples = [];
        for (let i = 1; i <= 36; i++) {
          const fraction = release === 'hold' ? 1 : release === 'coast' ? 0 : 1 - i / 36;
          s = sim.step(dt, { ...controls, brake: startingPressure * fraction });
          for (const wheel of s.wheels) {
            assert.ok(wheel.normalLoad > 0);
            assert.ok(Math.hypot(wheel.tractionForce, wheel.lateralForce) < 1.6 * wheel.normalLoad,
              'combined contact force exceeded the dry tyre envelope');
          }
          if (i === 1 || i === 24 || i === 36) {
            const [left, right] = s.wheels;
            samples.push({
              load: left.normalLoad + right.normalLoad,
              brakeForce: -(left.tractionForce + right.tractionForce),
              lateralForce: Math.abs(left.lateralForce + right.lateralForce),
              yaw: -s.yawRate,
              course: -Math.atan2(s.velocity.x, s.velocity.z),
            });
          }
        }
        return { entrySpeed, first: samples[0], midway: samples[1], end: samples[2] };
      }
      const hold = branch('hold'), trail = branch('trail'), coast = branch('coast');
      assert.equal(hold.entrySpeed, trail.entrySpeed);
      assert.equal(hold.entrySpeed, coast.entrySpeed);
      // The first released tick still has the same spring/damper state. Its
      // changed brake torque can already give the front tyres more lateral force.
      assert.ok(Math.abs(hold.first.load - coast.first.load) < 15);
      assert.ok(coast.first.brakeForce < hold.first.brakeForce);
      assert.ok(coast.first.lateralForce > hold.first.lateralForce);
      assert.ok(coast.midway.load < trail.midway.load && trail.midway.load < hold.midway.load);
      assert.ok(coast.midway.brakeForce < trail.midway.brakeForce && trail.midway.brakeForce < hold.midway.brakeForce);
      assert.ok(trail.end.yaw > hold.end.yaw && trail.end.course > hold.end.course);
    }));
}

test('a stopped car can select reverse explicitly or with a fresh sustained pedal on a grade', () =>
  withPhysics(createTrack(), 1100, (sim) => {
    assert.equal(sim.step(dt, { reverse: true }).gear, -1);
    sim.reset(1100);
    let s;
    for (let i = 0; i < 120; i++) s = sim.step(dt, { brake: 0.7 });
    assert.equal(s.gear, -1);
    assert.ok(s.signedSpeed < -0.3);
    // With R engaged the forward pedal brakes the backing car. The same
    // press must complete that stop before a new press can launch forwards.
    for (let i = 0; i < 180; i++) s = sim.step(dt, { throttle: 0.8 });
    assert.ok(s.gear === -1 && s.autoHold && s.speedKph < 0.1);
    const held = s.position;
    for (let i = 0; i < 240; i++) s = sim.step(dt, {});
    assert.ok(s.gear === -1 && s.autoHold && Math.hypot(s.position.x - held.x, s.position.z - held.z) < 0.025);
    s = sim.step(dt, { throttle: 0.65 });
    assert.ok(s.gear === 1 && !s.autoHold);
    for (let i = 0; i < 120; i++) s = sim.step(dt, { throttle: 0.65 });
    assert.ok(s.signedSpeed > 1);
  }));

test('releasing the brake after an uphill or downhill stop holds the footprint until drive is requested', () =>
  withPhysics(createTrack(), 0, sim => {
    for (const station of [0, 760, 1010]) {
      sim.reset(station);
      let s = accelerateTo(sim, 23);
      assert.equal(s.autoHold, false);
      for (let i = 0; i < 360 && Math.round(s.speedKph) > 0; i++) s = sim.step(dt, { brake: 1, steer: 1 });
      assert.ok(s.autoHold && s.speedKph < 0.5 && s.gear === 1);
      const stopped = s.position;
      for (let i = 0; i < 1200; i++) {
        s = sim.step(dt, { steer: i < 600 ? 1 : -1 });
        assert.ok(s.autoHold && s.gear === 1 && s.brake === 0 && s.throttle === 0);
        const drift = Math.hypot(s.position.x - stopped.x, s.position.z - stopped.z);
        assert.ok(drift < 0.025, `parked drift at ${station} m: ${drift} m`);
      }
      s = sim.step(dt, { throttle: 0.5 });
      assert.ok(!s.autoHold && s.wheels.every(w => w.absPressure === 0));
      for (let i = 0; i < 120; i++) s = sim.step(dt, { throttle: 0.5 });
      assert.ok(s.signedSpeed > 1, 'the analogue pedal launches immediately from hold');
    }
  }));

test('steady dry skidpad reaches the low- and high-speed GT4 onboard lateral acceleration bands', () =>
  withPhysics(flatPad(), 500, sim => {
    for (const [kph, degrees, lowG, highG] of [[65, 9, 1.25, 1.40], [175, 4, 1.45, 1.65]]) {
      sim.reset(500);
      let state = accelerateTo(sim, kph);
      let integral = 0, lateralG = 0, speedSum = 0, samples = 0;
      for (let tick = 0; tick < 600; tick++) {
        const error = kph - state.speedKph;
        integral = Math.max(-1, Math.min(1, integral + 0.10 * Math.max(-3, Math.min(3, error)) * dt));
        const pedal = Math.max(-1, Math.min(1, 0.12 * error + integral));
        const previous = state.velocity;
        state = sim.step(dt, {
          steer: Math.min(1, tick * dt) * degrees / VEHICLE_SPEC.steeringLockDegrees,
          throttle: Math.max(0, pedal), brake: Math.max(0, -pedal),
          absEnabled: true, tractionMode: 'off', stabilityMode: 'off',
        });
        if (tick < 480) continue;
        assert.ok(state.wheels.every(w => w.grounded && w.surface === 'asphalt'));
        const dvx = state.velocity.x - previous.x, dvz = state.velocity.z - previous.z;
        lateralG += Math.abs(dvx * Math.cos(state.heading) - dvz * Math.sin(state.heading)) / (dt * 9.81);
        speedSum += state.speedKph;
        samples++;
      }
      const measured = lateralG / samples;
      assert.ok(Math.abs(speedSum / samples - kph) < 1, 'skidpad must hold the test speed');
      assert.ok(measured >= lowG && measured <= highG, kph + ' km/h measured ' + measured + ' g');
    }
  }));

test('step-steer at 160 km/h produces load transfer, lateral motion and finite sliding grip', () =>
  withPhysics(flatPad(), 250, (sim) => {
    const entry = accelerateTo(sim, 160);
    let s = entry,
      peakRoll = 0,
      peakSlip = 0,
      travelDifference = 0;
    for (let i = 0; i < 240; i++) {
      s = sim.step(dt, { steer: 1 });
      assert.ok(s.wheels.every((w) => w.grounded));
      peakRoll = Math.max(peakRoll, Math.abs(angles(s.quaternion).roll));
      peakSlip = Math.max(peakSlip, s.wheels[0].slip, s.wheels[1].slip);
      travelDifference = Math.max(travelDifference, Math.abs(s.wheels[0].y - s.wheels[1].y));
    }
    assert.ok(peakRoll > 0.6 && peakRoll < 3.8);
    assert.ok(travelDifference > 0.01, 'suspension must transfer load across an axle');
    assert.ok(peakSlip > 0.2, 'overdriven front tyres must slide');
    assert.ok(s.position.x < entry.position.x - 7 && s.speedKph < entry.speedKph - 5);
    assert.equal(s.recoveryCount, 0);
  }));

test('Raidillon exit accepts combined throttle and steering across the tapering kerb at 125 km/h', () => {
  const track = createTrack();
  return withPhysics(track, 1015, (sim) => {
    let s = sim.getState();
    for (let i = 0; i < 120 * 12 && s.distance < 1170; i++) {
      const look = 7 + 0.45 * Math.max(0, s.signedSpeed);
      const goal = track.at(s.distance + look);
      // Aim towards the outside of the exit to reproduce clipping the kerb.
      const x = goal.x - 2.75 * Math.cos(goal.heading),
        z = goal.z + 2.75 * Math.sin(goal.heading);
      const error = Math.atan2(x - s.position.x, z - s.position.z) - s.heading;
      s = sim.step(dt, {
        throttle: 1,
        steer: -Math.atan((2 * WHEELBASE * Math.sin(error)) / look) / MAX_STEER,
      });
    }
    assert.ok(s.distance >= 1170 && s.speedKph >= 122 && s.speedKph <= 135, 'unexpected corner entry');
    const visited = new Set();
    for (let i = 0; i < 480; i++) {
      s = sim.step(dt, { throttle: 0.82, steer: (0.47 * 0.48) / MAX_STEER });
      for (const w of s.wheels) visited.add(w.surface);
      assert.ok(
        s.wheels.some((w) => w.grounded),
        'all four tyres lost contact',
      );
      assert.ok(s.position.y - track.at(s.distance).y < 0.72, 'chassis launched from the kerb');
      assert.ok(Math.abs(angles(s.quaternion).roll) < 12);
    }
    assert.ok(visited.has('asphalt') && visited.has('kerb') && visited.has('grass'));
    assert.equal(s.recoveryCount, 0);
  });
});

test('fixed-step observers see every advanced state once, including within a slow render frame', () =>
  withPhysics(flatPad(), 250, sim => {
    const start = sim.getState().physicsTick, ticks = [], positions = [];
    const observe = (state, seconds) => {
      assert.equal(state, sim.getState());
      assert.equal(seconds, dt);
      ticks.push(state.physicsTick);
      positions.push(state.position.z);
    };
    sim.step(dt / 2, { throttle: 1 }, 5, observe);
    assert.equal(ticks.length, 0);
    const final = sim.step(dt * 3.5, { throttle: 1 }, 35, observe);
    assert.deepEqual(ticks, [start + 1, start + 2, start + 3, start + 4]);
    assert.ok(positions.every((position, i) => i === 0 || position > positions[i - 1]));
    assert.equal(final.position.z, positions.at(-1));
    sim.step(0, {}, 40, observe);
    assert.equal(ticks.length, 4);
  }));

test('render pose interpolates within the last fixed tick and resets immediately', () =>
  withPhysics(flatPad(), 250, (sim) => {
    accelerateTo(sim, 60);
    const before = sim.getState().position.z;
    const s = sim.step(dt, { throttle: 1 });
    sim.step(dt / 2, { throttle: 1 });
    const pose = sim.getRenderPose();
    assert.ok(Math.abs(pose.position.z - (before + s.position.z) / 2) < 0.0001);
    const q = pose.quaternion;
    assert.ok(Math.abs(Math.hypot(q.x, q.y, q.z, q.w) - 1) < 0.00001);
    sim.reset(75);
    assert.ok(Math.abs(sim.getRenderPose().position.z - 75) < 0.0001);
  }));

function slipAngle(s) {
  const delta = Math.atan2(s.velocity.x, s.velocity.z) - s.heading;
  return Math.atan2(Math.sin(delta), Math.cos(delta));
}

function powerTurn(sim, device, entrySpeed, direction, assistMode) {
  const frame = 1 / 60;
  const host = new EventTarget();
  const pad = {
    index: 0, id: 'standard test controller', mapping: 'standard', axes: [0],
    buttons: Array.from({ length: 17 }, () => ({ value: 0 })),
  };
  let clock = 0;
  host.performance = { now: () => clock };
  host.navigator = { getGamepads: () => (device === 'gamepad' ? [pad] : []) };
  const input = createInput(host);
  input.sample(); // Poll the centred controller before its first action.
  const turnKey = direction === 1 ? 'KeyD' : 'KeyA';
  function press(code, down) {
    if (device === 'keyboard') {
      dispatchKey(host, code, down, clock);
    } else if (code === turnKey) {
      pad.axes[0] = down ? direction : 0;
    } else {
      pad.buttons[code === 'KeyW' ? 7 : 0].value = Number(down);
    }
  }
  let s = sim.reset(500);
  function drive() {
    assert.equal(input.sample().source, device);
    clock += frame * 1000;
    s = sim.step(frame, (start, end, speed, motion) => ({ ...input.sampleStep(start, end, speed, motion), assistMode }), clock);
  }

  try {
    press('KeyW', true);
    for (let i = 0; i < 180 && s.speedKph < entrySpeed; i++) drive();
    assert.ok(s.speedKph >= entrySpeed);
    press(turnKey, true);
    const brakeReleaseFrame = entrySpeed ? 18 : 0;
    let angle = 0, elapsed = 0, driftingFrames = 0, peakCut = 0, firstSecondSpin = 0;
    for (let i = 0; i < 240 && angle < Math.PI; i++) {
      // From rest, just floor it and steer. When rolling, turn in for 100 ms
      // before pulling the handbrake for another 200 ms, keeping full throttle.
      if (entrySpeed && i === 6) press('Space', true);
      if (entrySpeed && i === brakeReleaseFrame) press('Space', false);
      const heading = s.heading;
      drive();
      elapsed += frame;
      const delta = s.heading - heading;
      angle -= direction * Math.atan2(Math.sin(delta), Math.cos(delta));
      const rear = (s.wheels[2].slipSpeed + s.wheels[3].slipSpeed) / 2;
      if (i >= brakeReleaseFrame) {
        assert.ok(s.wheels.every(wheel => wheel.grounded));
        const outwardSlip = direction * slipAngle(s) * toDegrees;
        // A gripped four-metre circle also makes a U-turn. Count only time
        // spent going sideways under power after releasing the handbrake.
        if (outwardSlip > 20 && rear > 3 && s.speedKph > 5) driftingFrames++;
        if (i < brakeReleaseFrame + 60) firstSecondSpin += Math.max(0, rear) * frame;
        peakCut = Math.max(peakCut, s.tractionControlCut);
      }
    }
    assert.equal(s.recoveryCount, 0);
    assert.ok(s.gear > 0);
    const finished = angle >= Math.PI;
    press('KeyW', false);
    press(turnKey, false);
    for (let i = 0; i < 120; i++) drive();
    const liftedSlip = Math.max(Math.abs(s.wheels[2].slipSpeed), Math.abs(s.wheels[3].slipSpeed));
    const sideSpeed = s.velocity.x * Math.cos(s.heading) - s.velocity.z * Math.sin(s.heading);
    const settled = Math.abs(sideSpeed) < 0.8 && Math.abs(s.yawRate) < 0.4;
    return { finished, elapsed, drifting: driftingFrames * frame, peakCut, firstSecondSpin, liftedSlip, settled };
  } finally {
    input.dispose();
  }
}

test('full throttle makes a powered U-turn from rest and after a short handbrake pull', () =>
  withPhysics(flatPad(), 500, (sim) => {
    for (const device of ['keyboard', 'gamepad']) {
      for (const entry of [0, 10, 15, 20]) {
        const times = [];
        for (const side of [-1, 1]) {
          const turn = powerTurn(sim, device, entry, side, 'sport');
          const label = `${device}, ${entry} km/h, side ${side}`;
          assert.ok(turn.finished && turn.elapsed < (entry ? 2.8 : 3.4), 'slow U-turn: ' + label);
          assert.ok(turn.drifting >= 0.2, `powered sideslip lasted ${turn.drifting}s: ${label}`);
          assert.ok(turn.liftedSlip < 1.5, 'rear wheels should roll again after lifting: ' + label);
          assert.ok(turn.settled, 'slide should settle after lifting: ' + label);
          times.push(turn.elapsed);
        }
        assert.ok(Math.abs(times[0] - times[1]) < 0.12, 'left and right rotation times disagree');
      }
    }
  }));

test('standard traction control reduces wheelspin compared with disabled assists', () =>
  withPhysics(flatPad(), 500, (sim) => {
    const standard = powerTurn(sim, 'gamepad', 15, 1, 'standard');
    const off = powerTurn(sim, 'gamepad', 15, 1, 'off');
    assert.ok(standard.peakCut > 0.2);
    assert.equal(off.peakCut, 0);
    assert.ok(off.drifting >= 0.2);
    assert.ok(off.firstSecondSpin > 1.15 * standard.firstSecondSpin);
  }));

test('full rack follows the chassis Ackermann radius at 5, 10 and 20 km/h', () =>
  withPhysics(flatPad(), 500, (sim) => {
    for (const target of [5, 10, 20]) {
      let s = sim.reset(500), metres = 0, radians = 0, integral = 0;
      for (let i = 0; i < 1850; i++) {
        const last = s;
        const error = target - s.speedKph;
        integral = Math.max(0, Math.min(0.25, integral + 0.08 * error * dt));
        s = sim.step(dt, {
          steer: 1,
          throttle: Math.max(0, Math.min(0.4, error * 0.16 + integral)),
          brake: Math.max(0, (s.speedKph - target - 0.25) * 0.12),
        });
        if (i > 850) {
          metres += (s.speedKph / 3.6) * dt;
          const delta = s.heading - last.heading;
          radians += Math.abs(Math.atan2(Math.sin(delta), Math.cos(delta)));
        }
      }
      assert.ok(Math.abs(s.speedKph - target) < 0.6);
      const radius = metres / radians;
      const pureRollingRadius = Math.hypot(WHEELBASE / Math.tan(MAX_STEER), WHEELBASE * VEHICLE_SPEC.frontWeightShare);
      assert.ok(radius > 0.95 * pureRollingRadius && radius < 1.11 * pureRollingRadius, 'unexpected low-speed radius ' + radius);
    }
  }));

test('zero input has zero rack angle, symmetric turns straighten once lateral velocity settles', () =>
  withPhysics(flatPad(), 500, (sim) => {
    const turns = [];
    for (const direction of [-1, 1]) {
      sim.reset(500);
      let s = accelerateTo(sim, 100);
      assert.ok(Math.abs(s.position.x) < 0.001 && Math.abs(s.yawRate) < 0.0005);
      for (let i = 0; i < 100; i++) s = sim.step(dt, { steer: 0.1 * direction, throttle: 0.13 });
      turns.push(s.heading);
      const lastTick = s.physicsTick;
      for (let i = 0; i < 120; i++) {
        s = sim.step(dt, { throttle: 0.13 });
        assert.ok(s.wheels.slice(0, 2).every((w) => Math.abs(w.steer) < 1e-8));
      }
      assert.equal(s.physicsTick, lastTick + 120);
      assert.ok(Math.abs(s.yawRate) * toDegrees < 0.25);
      assert.ok(Math.abs(slipAngle(s)) * toDegrees < 0.2);
    }
    assert.ok(Math.abs(turns[0] + turns[1]) < 0.0001);
  }));

function enterSlide(sim, kph) {
  sim.reset(500);
  let state = accelerateTo(sim, kph);
  for (let i = 0; i < 40; i++) state = sim.step(dt, { steer: 0.52, throttle: 0.16 });
  // Begin each correction at a 23° sideslip. Wheel lock now follows the
  // handbrake request immediately, so the required pull varies with road speed.
  for (let i = 0; i < 100 && slipAngle(state) * toDegrees < 23; i++) {
    state = sim.step(dt, { steer: 0.64, handbrake: 1 });
  }
  return state;
}

test('from the same drift, countersteer changes yaw promptly and can recover at 60–100 km/h', () =>
  withPhysics(flatPad(), 500, (sim) => {
    for (const kph of [60, 80, 100]) {
      const rates = [];
      for (const steer of [-0.7, 0.7]) {
        let s = enterSlide(sim, kph);
        assert.ok(slipAngle(s) * toDegrees > 18 && s.yawRate * toDegrees < -80);
        for (let i = 0; i < 24; i++) s = sim.step(dt, { steer, throttle: 0.15 });
        rates.push(s.yawRate * toDegrees);
      }
      assert.ok(rates[0] - rates[1] > 15, 'opposite steering commands should diverge within 200 ms');
      // A test driver catches the slide, then unwinds the wheel as the rear grips.
      let s = enterSlide(sim, kph);
      for (let i = 0; i < 180; i++) {
        const desiredAngle = 1.25 * slipAngle(s) - s.yawRate * 0.32;
        const steer = Math.max(-1, Math.min(1, -desiredAngle / MAX_STEER));
        s = sim.step(dt, { steer, throttle: 0.15 });
      }
      assert.ok(Math.abs(slipAngle(s)) * toDegrees < 2 && Math.abs(s.yawRate) * toDegrees < 5);
      assert.ok(s.signedSpeed > 8 && s.gear > 0 && s.recoveryCount === 0);
    }
  }));

test('TCS and ESC can each be switched off during an active intervention', () =>
  withPhysics(flatPad(), 500, (sim) => {
    function switchDuringSlide(tractionMode, stabilityMode) {
      enterSlide(sim, 90);
      const demand = { steer: 0.55, throttle: 1, absEnabled: false };
      for (let tick = 0; tick < 240; tick++) {
        const before = sim.step(dt, { ...demand, tractionMode: 'standard', stabilityMode: 'standard' });
        // Compare loaded combustion below the rev limiter, with the clutch
        // engaged. A shift or fuel cut could mask the TCS torque difference.
        const driving = before.engineTorque > 100 && before.clutch > 0.95 && before.rpm < 7000;
        if (!driving || before.tractionControlCut <= 0.4 || before.stabilityBrake <= 0.2) continue;
        // A small service pressure on both front wheels makes the commanded
        // differential braking visible directly at the calipers with ABS off.
        const s = sim.step(dt, { ...demand, brake: 0.04, tractionMode, stabilityMode });
        return {
          cut: s.tractionControlCut, torque: s.engineTorque, esc: s.stabilityBrake,
          pressure: s.wheels.slice(0, 2).map(w => w.absPressure),
        };
      }
      assert.fail('both systems should intervene in the same powered slide');
    }
    const off = switchDuringSlide('off', 'off');
    const tcs = switchDuringSlide('standard', 'off');
    const esc = switchDuringSlide('off', 'standard');
    assert.equal(off.cut, 0);
    assert.equal(off.esc, 0);
    assert.deepEqual(off.pressure, [0.04, 0.04]);
    assert.ok(off.torque > 300 && tcs.torque > 50);
    assert.ok(tcs.cut > 0.2 && tcs.torque < off.torque * 0.8);
    assert.equal(tcs.esc, 0);
    assert.deepEqual(tcs.pressure, off.pressure);
    assert.equal(esc.cut, 0);
    assert.equal(esc.torque, off.torque);
    assert.ok(esc.esc > 0.1 && Math.abs(esc.pressure[0] - esc.pressure[1]) > 0.1);
  }));

test('linear steering carries the GT through Eau Rouge and Raidillon at full throttle', () => {
  const track = createTrack();
  const steerAlongLine = spaRacingLineSteering(track);
  const approachPedals = createSpeedController(0.16, 0.9, dt);
  return withPhysics(track, 450, sim => {
    let s = sim.getState(), entrySpeed;
    const turns = [0, 0, 0];
    for (let i = 0; i < 32 / dt && s.distance < 1300; i++) {
      const steer = steerAlongLine(s);
      const inSector = s.distance >= 835;
      if (inSector) entrySpeed ??= s.speedKph;
      const pedal = inSector ? 1 : approachPedals(200 - s.speedKph, 0.14);
      const throttle = Math.max(0, pedal), brake = Math.min(0.5, Math.max(0, -pedal));
      s = sim.step(dt, { throttle, brake, steer, source: 'gamepad', assistMode: 'sport', absEnabled: true });
      if (!inSector) continue;

      const road = track.at(s.distance), relativeYaw = s.heading - road.heading;
      const halfSpan = (VEHICLE_SPEC.width * Math.abs(Math.cos(relativeYaw)) +
        VEHICLE_SPEC.length * Math.abs(Math.sin(relativeYaw))) / 2;
      const where = ' at ' + s.distance.toFixed(1) + ' m';
      assert.ok(s.lateral + halfSpan <= road.leftWidth && s.lateral - halfSpan >= -road.rightWidth, 'body crossed white line' + where);
      assert.ok(s.wheels.every(w => w.grounded && w.normalLoad > 1 && w.surface === 'asphalt'),
        'each tyre must stay loaded on asphalt' + where);
      assert.ok(s.throttle === 1 && s.brake === 0 && s.impact < 0.1, 'unexpected intervention or impact' + where);
      if (s.distance < 920) turns[0] = Math.min(turns[0], steer);
      else if (s.distance < 1100) turns[1] = Math.max(turns[1], steer);
      else if (s.distance < 1170) turns[2] = Math.min(turns[2], steer);
    }
    assert.ok(entrySpeed >= 195 && entrySpeed <= 205, 'unexpected approach speed ' + entrySpeed);
    assert.ok(s.distance >= 1300 && s.speedKph > 205 && s.recoveryCount === 0, 'did not clear the crest');
    assert.ok(turns[0] < -0.02 && turns[1] > 0.02 && turns[2] < -0.02, 'expected a left-right-left sequence');
  });
});
