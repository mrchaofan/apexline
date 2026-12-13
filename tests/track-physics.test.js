import test from 'node:test';
import assert from 'node:assert/strict';
import { VEHICLE_SPEC } from '../src/vehicle-spec.js';
import { createTrack } from '../src/track.js';
import { createPhysics, AERO } from '../src/physics.js';
import { createInput } from '../src/input.js';
import { countersteerDemand, DEFAULT_PAD_SENSITIVITY, steeringTarget } from '../src/steering-response.js';
import { MAX_STEER, WHEELBASE } from '../src/steering.js';
import { spaRacingLineSteering } from '../test-support/spa-racing-line.js';

const dt = 1 / 120;
const track = createTrack();
const assistsOff = { tractionMode: 'off', stabilityMode: 'off', absEnabled: false };
const turns = [240, 900, 1000, 1140, 2250, 2345, 2500, 2880, 3130, 3645, 3740, 4060,
  4175, 4470, 4660, 5140, 6070, 6608, 6659];

function driver(sim, keyboardMode = 'direct', assists) {
  const host = new EventTarget();
  const pad = { index: 0, axes: [0], buttons: Array.from({ length: 17 }, () => ({ value: 0 })) };
  let tick = 0;
  host.performance = { now: () => tick * 1000 / 120 };
  host.navigator = { getGamepads: () => [pad] };
  const input = createInput(host);
  input.setKeyboardSteering(keyboardMode);
  input.sample();
  let request, motion;
  function sample(from, to, speed, vehicleMotion) {
    motion = vehicleMotion;
    request = input.sampleStep(from, to, speed, motion);
    return assists ? { ...request, ...assists } : request;
  }
  function key(code, down) {
    const e = new Event(down ? 'keydown' : 'keyup', { cancelable: true });
    e.code = code;
    Object.defineProperty(e, 'timeStamp', { value: host.performance.now() });
    host.dispatchEvent(e);
  }
  return {
    key, pad, dispose: input.dispose,
    get request() { return request; },
    get motion() { return motion; },
    step() {
      input.sample();
      tick++;
      return sim.step(dt, sample, host.performance.now());
    },
  };
}

function checkRack(state, command) {
  assert.ok(Math.abs(state.steering - command) < 1e-10, 'lost input at ' + state.distance);
  const tangent = Math.tan(-command * MAX_STEER);
  for (const wheel of state.wheels) {
    const angle = wheel.z > 0 ? Math.atan(tangent / (1 - wheel.x * tangent / WHEELBASE)) : 0;
    assert.ok(Math.abs(wheel.steer - angle) < 1e-10, 'wheel angle at ' + state.distance);
  }
}

function checkMappedRack(state, controls, travel, entryKph) {
  const target = steeringTarget(travel, entryKph, DEFAULT_PAD_SENSITIVITY, countersteerDemand(controls.motion));
  assert.ok(Math.abs(controls.request.targetSteer - target) < 1e-10, 'wrong steering target at ' + state.distance);
  checkRack(state, controls.request.steer);
  return target;
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const degrees = 180 / Math.PI;
const difference = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b)) * degrees;

function cruise(target, speedKph) {
  return {
    throttle: clamp(0.32 + 0.17 * (target - speedKph), 0, 1),
    brake: clamp(0.12 * (speedKph - target - 0.45), 0, 0.6),
  };
}

function followLane(sim, road, state, targetSpeed, offset = 0, assists = {}) {
  const speed = state.speedKph / 3.6;
  const aim = road.at(state.distance + 6 + 0.4 * speed);
  const dx = aim.x + offset * Math.cos(aim.heading) - state.position.x;
  const dz = aim.z - offset * Math.sin(aim.heading) - state.position.z;
  const curvature = 2 * Math.sin(Math.atan2(dx, dz) - state.heading) / Math.max(1, Math.hypot(dx, dz));
  const angle = Math.atan(WHEELBASE * curvature) + 0.0048 * speed ** 2 * curvature +
    0.14 * (speed * curvature - state.yawRate);
  return sim.step(dt, { ...assists, steer: clamp(-angle / MAX_STEER, -1, 1), ...cruise(targetSpeed, state.speedKph) });
}

test('both keyboard responses and the stick turn the car on the downhill approach and sustained climb at 175 km/h', async () => {
  const sim = await createPhysics(track, 450);
  const shortTaps = [], longerTaps = [];
  try {
    for (const station of [760, 1010]) {
      let cruiseTarget = 175;
      function approach() {
        let s = sim.reset(450);
        const steer = spaRacingLineSteering(track);
        for (let i = 0; i < 3000 && s.distance < station; i++) {
          s = sim.step(dt, { steer: steer(s), ...cruise(cruiseTarget, s.speedKph) });
        }
        assert.ok(s.distance >= station && s.distance < station + 0.5);
        return s;
      }
      for (let i = 0; i < 2; i++) cruiseTarget += 175 - approach().speedKph;
      function probe(mode, demand, heldTicks = 24) {
        let s = approach();
        assert.ok(Math.abs(s.speedKph - 175) < 0.1);
        const c = driver(sim, mode === 'tap' ? 'tap' : 'direct');
        const code = demand < 0 ? 'KeyA' : 'KeyD';
        let peak = 0, frontForce = 0;
        let previousAngle = 0;
        try {
          if (mode === 'stick') {
            c.pad.axes[0] = Math.sign(demand) * (0.1 + 0.9 * Math.abs(demand));
            c.pad.buttons[7].value = 1;
          } else {
            c.key('KeyW', true);
            if (demand) c.key(code, true);
          }
          for (let i = 0; i < 24; i++) {
            if (i === heldTicks) c.key(code, false);
            const entryKph = s.speedKph;
            s = c.step();
            assert.ok(s.wheels.every(w => w.surface === 'asphalt' && w.grounded));
            const travel = i < heldTicks ? demand : 0;
            const target = checkMappedRack(s, c, travel, entryKph);
            // A moving target can beat the step-mean by a small amount as
            // the car accelerates on the approach or slows on the climb.
            const tolerance = .01 / VEHICLE_SPEC.steeringLockDegrees;
            assert.ok(s.steering >= Math.min(previousAngle, target) - tolerance &&
              s.steering <= Math.max(previousAngle, target) + tolerance);
            if (i === 0 && demand) assert.ok(s.steering / target > 0 && s.steering / target < .5);
            if (i < heldTicks) peak = Math.max(peak, Math.abs(s.steering));
            if (i === heldTicks) assert.ok(Math.abs(s.steering) < Math.abs(previousAngle), 'start unwinding on release');
            if (i === 23 && demand) {
              if (i >= heldTicks) assert.equal(s.steering, 0);
              else assert.ok(Math.abs(s.steering - target) < .15 * Math.abs(target), 'sustained steering authority');
            }
            previousAngle = s.steering;
            if (i === 5) frontForce = s.wheels[0].lateralForce + s.wheels[1].lateralForce;
          }
          return { heading: s.heading, course: Math.atan2(s.velocity.x, s.velocity.z), frontForce, peak };
        } finally {
          c.dispose();
        }
      }
      const neutral = probe('direct', 0), neutralPad = probe('stick', 0);
      for (const direction of [-1, 1]) {
        const motion = (state, field, baseline = neutral) => -direction * difference(state[field], baseline[field]);
        for (const [mode, amount] of [['stick', 0.55], ['tap', 1], ['direct', 1]]) {
          const baseline = mode === 'stick' ? neutralPad : neutral;
          const s = probe(mode, direction * amount);
          assert.ok(motion(s, 'course', baseline) > 0.05 && motion(s, 'heading', baseline) > 0.1);
          assert.ok(-direction * (s.frontForce - baseline.frontForce) > 400);
        }
        const short = probe('tap', direction, 5), longer = probe('tap', direction, 6);
        shortTaps.push(short.peak * VEHICLE_SPEC.steeringLockDegrees);
        longerTaps.push(longer.peak * VEHICLE_SPEC.steeringLockDegrees);
        assert.ok(short.peak > 0 && longer.peak > short.peak);
        assert.ok(motion(short, 'course') > 0.025 && motion(longer, 'course') > motion(short, 'course'));
        assert.ok(motion(short, 'heading') > 0.05 && motion(longer, 'heading') > motion(short, 'heading'));
      }
    }
    // Both directions on both grades, at the same entry speed. A local
    // response-rate override could change the pulse even with the same target.
    for (const angles of [shortTaps, longerTaps]) {
      assert.ok(Math.max(...angles) - Math.min(...angles) < .03, 'key tap changed with the road section');
    }
  } finally {
    sim.dispose();
  }
});

test('hard braking on Kemmel damps a released steering trim at 200 km/h on both sides', async () => {
  const sim = await createPhysics(track, 1500);
  const brakePoint = 2000;
  function replay(direction, braking) {
    let s = sim.reset(1500);
    for (let i = 0; i < 2400 && s.distance < brakePoint - 25; i++) s = followLane(sim, track, s, 205);
    assert.ok(s.distance >= brakePoint - 25 && s.distance < brakePoint - 24);
    // A 0.1° road-wheel stroke for the last 11–1 m before the brake point.
    // The front wheels have already centred when the driver presses S.
    for (let i = 0; i < 90 && s.distance < brakePoint; i++) {
      const left = brakePoint - s.distance;
      const trim = left >= 1 && left < 11 ? direction * .1 / VEHICLE_SPEC.steeringLockDegrees : 0;
      s = sim.step(dt, { steer: trim, ...cruise(205, s.speedKph) });
    }
    assert.ok(s.distance >= brakePoint && s.distance < brakePoint + .5);
    const initial = { speed: s.speedKph, yaw: s.yawRate * degrees, heading: s.heading,
      x: s.position.x, z: s.position.z, course: Math.atan2(s.velocity.x, s.velocity.z) };
    assert.ok(Math.abs(initial.speed - 200) < 1 && -direction * initial.yaw > .5 && -direction * initial.yaw < 2);
    assert.ok(Math.abs(difference(initial.course, initial.heading)) < .15);
    assert.equal(s.steering, 0);
    const controls = driver(sim, 'tap', { ...assistsOff, absEnabled: true });
    let maxYaw = 0, maxHeading = 0, maxSide = 0, oneSecond, abs = false;
    try {
      if (braking) controls.key('KeyS', true);
      for (let i = 1; i <= 3 / dt; i++) {
        s = controls.step();
        assert.equal(controls.request.rawSteer, 0);
        checkRack(s, 0);
        assert.ok(s.wheels.every(w => w.grounded && w.surface === 'asphalt' &&
          !w.paintCoverage && !w.kerbCoverage && !w.grassCoverage), 'left clean tarmac at ' + s.distance);
        abs ||= s.absActive;
        const yaw = Math.abs(s.yawRate * degrees);
        const heading = Math.abs(difference(s.heading, initial.heading));
        const side = (s.position.x - initial.x) * Math.cos(initial.course) -
          (s.position.z - initial.z) * Math.sin(initial.course);
        maxYaw = Math.max(maxYaw, yaw);
        maxHeading = Math.max(maxHeading, heading);
        maxSide = Math.max(maxSide, Math.abs(side));
        if (i === 120) oneSecond = { yaw, heading, speed: s.speedKph };
      }
      return { initial, maxYaw, maxHeading, maxSide, oneSecond, abs };
    } finally {
      controls.dispose();
    }
  }
  try {
    for (const side of [-1, 1]) {
      const coast = replay(side, false), brake = replay(side, true);
      assert.deepEqual(brake.initial, coast.initial);
      assert.ok(brake.abs && !coast.abs && brake.oneSecond.speed < 155 && coast.oneSecond.speed > 185);
      assert.ok(brake.maxYaw < 2 * Math.abs(brake.initial.yaw) && brake.oneSecond.yaw < Math.abs(brake.initial.yaw));
      assert.ok(brake.oneSecond.heading < 1 && brake.maxHeading < coast.maxHeading + 1.25);
      assert.ok(brake.maxSide < 1.5, 'straight-line braking displaced the car by ' + brake.maxSide + ' m');
    }
  } finally {
    sim.dispose();
  }
});

test('suspension loads follow vertical curvature from the downhill approach across the climb', async () => {
  const sim = await createPhysics(track, 600);
  const bins = new Map();
  try {
    let state = sim.getState();
    for (let i = 0; i < 3500 && state.distance < 1250; i++) {
      state = followLane(sim, track, state, 105);
      const d = state.distance;
      if (d < 710 || d >= 1250) continue;
      assert.ok(state.wheels.every(w => w.grounded && w.surface === 'asphalt'), 'lost asphalt at ' + d);
      const p = track.at(d), grade = p.grade;
      const curvature = (track.at(d + 2).grade - track.at(d - 2).grade) /
        (4 * p.horizontalPerMetre * (1 + grade ** 2) ** 1.5);
      const mass = VEHICLE_SPEC.mass, speed = state.speedKph / 3.6;
      const expectedLoad = mass * (9.81 / Math.hypot(1, grade) + speed ** 2 * curvature) +
        (AERO.frontDownforce + AERO.rearDownforce) * state.signedSpeed ** 2;
      const measuredLoad = state.wheels.reduce((sum, w) => sum + w.normalLoad, 0);
      const station = Math.floor(d / 10) * 10;
      const bin = bins.get(station) ?? { error: 0, count: 0, load: 0 };
      bin.error += (measuredLoad - expectedLoad) / expectedLoad;
      bin.load += measuredLoad;
      bin.count++;
      bins.set(station, bin);
    }
    assert.equal(bins.size, 54);
    for (const [d, bin] of bins) {
      assert.ok(Math.abs(bin.error / bin.count) < 0.025, 'normal load disagrees with road curvature at ' + d);
    }
    const meanLoad = d => bins.get(d).load / bins.get(d).count;
    assert.ok(meanLoad(880) > meanLoad(1010) + 1800);
    assert.ok(meanLoad(1010) > meanLoad(1140) + 850);
  } finally {
    sim.dispose();
  }
});

// The same horizontal right-hander in both runs. Mirroring the height around
// sea level reverses the grade while retaining the turn radius and width.
function gradedRightHander(grade) {
  const radius = 300, length = 2 * Math.PI * radius;
  function at(s) {
    const distance = (s % length + length) % length, a = distance / radius;
    return {
      x: radius * (Math.cos(a) - 1), z: radius * Math.sin(a), y: grade * radius * Math.sin(a),
      distance, heading: -a, width: 16, curvature: -1 / radius, grade: grade * Math.cos(a), horizontalPerMetre: 1,
    };
  }
  function sample(x, z) {
    return { ...at(radius * Math.atan2(z, x + radius)), lateral: Math.hypot(x + radius, z) - radius, onRoad: true };
  }
  function surfaceAt(x, z) {
    const p = sample(x, z), slope = p.grade / (1 + p.lateral / radius), scale = 1 / Math.hypot(1, slope);
    return {
      distance: p.distance, lateral: p.lateral, height: p.y, surface: 'asphalt',
      normal: { x: -slope * Math.sin(p.heading) * scale, y: scale, z: -slope * Math.cos(p.heading) * scale },
    };
  }
  return { length, at, sample, surfaceAt };
}

test('reversing a 15% grade at matched entry speed and yaw retains steering authority in the same turn', async () => {
  const runs = [];
  for (const grade of [-0.15, 0.15]) {
    const road = gradedRightHander(grade);
    const start = road.length - 430, end = road.length - 20;
    const sim = await createPhysics(road, start);
    let target = 150;
    function approach() {
      let s = sim.reset(start);
      for (let i = 0; i < 4000 && s.distance < end; i++) s = followLane(sim, road, s, target);
      assert.ok(s.distance >= end && s.distance < end + 0.5 && Math.abs(s.lateral) < 0.15);
      return s;
    }
    try {
      for (let i = 0; i < 3; i++) target += 150 - approach().speedKph;
      const courses = [], entry = approach();
      assert.ok(Math.abs(entry.speedKph - 150) < 0.05);
      const frontLoad = entry.wheels[0].normalLoad + entry.wheels[1].normalLoad;
      for (const demand of [0, 0.15, 1, -1]) {
        let s = approach();
        for (let i = 0; i < 24; i++) {
          s = sim.step(dt, { steer: demand, throttle: 1 });
          checkRack(s, demand);
          assert.ok(s.wheels.every(w => w.grounded && w.surface === 'asphalt'));
        }
        courses.push(Math.atan2(s.velocity.x, s.velocity.z));
      }
      runs.push({ yaw: entry.yawRate, frontLoad, changes: courses.slice(1).map(a => difference(a, courses[0])) });
    } finally {
      sim.dispose();
    }
  }
  const [descent, ascent] = runs;
  assert.ok(Math.abs(ascent.yaw - descent.yaw) * degrees < 0.25);
  assert.ok(descent.frontLoad > ascent.frontLoad + 250);
  for (const run of runs) {
    const [part, full, opposite] = run.changes;
    assert.ok(part < -0.8 && full < -0.6 && opposite > 1);
  }
  for (const [i, change] of ascent.changes.entries()) {
    assert.ok(Math.abs(change - descent.changes[i]) < 0.35, 'lost steering across mirrored grade');
  }
});

test('all 19 turns transmit the shared keyboard and stick steering targets to the wheels', async () => {
  const sim = await createPhysics(track);
  try {
    for (const station of turns) {
      let state = sim.reset(station - 3);
      const controls = driver(sim);
      try {
        controls.key('KeyW', true);
        for (let i = 0; i < 240 && state.speedKph < 20; i++) state = controls.step();
        assert.ok(state.speedKph >= 20 && Math.abs(state.distance - station) < 5);
        controls.key('KeyW', false);
        for (const [code, demand] of [['KeyA', -1], ['KeyD', 1]]) {
          controls.key(code, true);
          for (let i = 0; i < 3; i++) {
            const previous = state;
            state = controls.step();
            checkMappedRack(state, controls, demand, previous.speedKph);
            assert.ok((state.steering - previous.steering) * demand > 0);
          }
          controls.key(code, false);
          for (let i = 0; i < 18; i++) {
            const previous = state;
            state = controls.step();
            checkMappedRack(state, controls, 0, previous.speedKph);
            // The last held step and first released step average over
            // opposite slopes, on either side of the peak at key-up.
            if (i > 0) assert.ok(Math.abs(state.steering) <= Math.abs(previous.steering));
          }
          assert.equal(state.steering, 0);
        }
        for (const demand of [-0.25, 0.25, -0.5, 0.5, -1, 1, 0]) {
          controls.pad.axes[0] = Math.sign(demand) * (0.1 + 0.9 * Math.abs(demand));
          const before = state.steering;
          const targets = [];
          for (let i = 0; i < 60; i++) {
            const entryKph = state.speedKph;
            state = controls.step();
            const target = checkMappedRack(state, controls, demand, entryKph);
            targets.push(target);
            const progress = (state.steering - before) / (target - before);
            if (i === 0) assert.ok(progress > 0 && progress < .5, 'first steering step at ' + station);
            if (i === 11) assert.ok(progress > .2, 'steering response at 100 ms at ' + station);
            if (i >= 54) {
              // On a slope, speed and therefore the held stick's target can
              // change slightly. After building or unwinding, follow that demand.
              const recent = targets.slice(-4);
              assert.ok(state.steering >= Math.min(...recent) - 1e-5 && state.steering <= Math.max(...recent) + 1e-5,
                'held steering did not settle at ' + station);
            }
          }
        }
      } finally {
        controls.dispose();
      }
    }
  } finally {
    sim.dispose();
  }
});

// Changing only the lap's distance origin keeps the mesh, slope, world space,
// approach speed and pedal history identical. Any force depending on the
// sector's name or its mileage would break the repeated trajectories.
for (const targetSpeed of [60, 175]) test('relabelling every turn retains steering, braking and wheel forces at ' + targetSpeed + ' km/h', async () => {
  let origin = 0;
  const wrap = d => (d % track.length + track.length) % track.length;
  const relabel = p => ({ ...p, distance: wrap(p.distance + origin) });
  const relabelled = {
    ...track,
    at: d => relabel(track.at(d - origin)),
    sample: (x, z, d) => relabel(track.sample(x, z, d - origin)),
    surfaceAt: (x, z, d) => relabel(track.surfaceAt(x, z, d - origin)),
  };
  const sim = await createPhysics(relabelled, 1500);
  let reference, entry;
  try {
    for (const station of [null, ...turns]) {
      origin = station === null ? 0 : station - Math.round(entry);
      let state = sim.reset(wrap(1500 + origin));
      const controls = driver(sim, 'direct', assistsOff);
      try {
        controls.key('KeyW', true);
        for (let i = 0; i < 2000 && state.speedKph < targetSpeed; i++) state = controls.step();
        assert.ok(state.speedKph >= targetSpeed);
        if (station === null) entry = state.distance;
        else assert.ok(Math.abs(state.distance - station) <= 0.5);
        const samples = [];
        for (let i = 0; i < 36; i++) {
          if (i === 0) controls.key('KeyD', true);
          if (i === 6) {
            controls.key('KeyD', false);
            controls.key('KeyW', false);
            controls.key('KeyS', true);
            controls.key('KeyA', true);
          }
          if (i === 18) {
            controls.key('KeyA', false);
            controls.key('KeyS', false);
          }
          const entryKph = state.speedKph;
          state = controls.step();
          const target = checkMappedRack(state, controls, i < 6 ? 1 : i < 18 ? -1 : 0, entryKph);
          const { position, heading, yawRate, speedKph, wheels } = state;
          samples.push([position.x, position.y, position.z, heading, yawRate, speedKph, target, state.steering,
            ...wheels.flatMap(w => [w.normalLoad, w.lateralForce, w.tractionForce])]);
        }
        if (!reference) reference = samples;
        else for (const [i, row] of samples.entries()) {
          for (const [j, value] of row.entries()) {
            const tolerance = j < 8 ? 1e-5 : 0.3; // pose, speed and steering command, then newtons
            assert.ok(Math.abs(value - reference[i][j]) < tolerance,
              'trajectory or tyre force changed at station ' + station + ', tick ' + i + ', channel ' + j);
          }
        }
      } finally {
        controls.dispose();
      }
    }
  } finally {
    sim.dispose();
  }
});

test('at 60 km/h the same steering produces comparable path radii across three asphalt lanes on matching bends', async () => {
  const changes = new Map();
  for (const grade of [-0.15, 0, 0.15]) {
    const road = gradedRightHander(grade);
    const start = road.length - 140, end = road.length - 21;
    const sim = await createPhysics(road, start);
    try {
      for (const offset of [-3.5, 0, 3.5]) {
        let target = 60;
        function approach() {
          let s = sim.reset(start);
          for (let i = 0; i < 2000 && s.distance < end; i++) s = followLane(sim, road, s, target, offset, assistsOff);
          assert.ok(s.distance >= end && Math.abs(s.lateral - offset) < 0.15);
          return s;
        }
        for (let i = 0; i < 3; i++) target += 60 - approach().speedKph;
        for (const steer of [-0.15, 0.15, 1]) {
          let s = approach();
          assert.ok(Math.abs(s.speedKph - 60) < 0.05);
          const entryCourse = Math.atan2(s.velocity.x, s.velocity.z);
          let length = 0;
          for (let i = 0; i < 48; i++) {
            const from = s.position;
            s = sim.step(dt, { ...assistsOff, steer, throttle: 0.2 });
            checkRack(s, steer);
            assert.ok(s.wheels.every(w => w.grounded && w.surface === 'asphalt' && w.kerbCoverage === 0));
            assert.ok(!s.absActive && !s.stabilityBrake && !s.tractionControlCut);
            length += Math.hypot(s.position.x - from.x, s.position.z - from.z);
          }
          const angle = difference(Math.atan2(s.velocity.x, s.velocity.z), entryCourse);
          const radius = length / Math.abs(angle / degrees);
          assert.ok(-Math.sign(steer) * angle > 7 && radius < 50);
          if (!changes.has(steer)) changes.set(steer, []);
          changes.get(steer).push({ grade, angle, radius });
        }
      }
    } finally {
      sim.dispose();
    }
  }
  const spread = values => Math.max(...values) - Math.min(...values);
  for (const runs of changes.values()) {
    // Grade changes the subsequent acceleration, so match the entry speed
    // and measure the travelled arc using ground distances and velocity bearings.
    assert.ok(spread(runs.map(r => r.angle)) < 0.6);
    assert.ok(spread(runs.map(r => r.radius)) < 2);
    for (const grade of [-0.15, 0, 0.15]) {
      const lanes = runs.filter(r => r.grade === grade);
      assert.ok(spread(lanes.map(r => r.angle)) < 0.10);
      assert.ok(spread(lanes.map(r => r.radius)) < 0.35);
    }
  }
});

test('grid and parking-brake stops stay parked on the grade until the driver asks to move', async () => {
  const sim = await createPhysics(track, 1010);
  try {
    let s = sim.getState();
    for (let i = 0; i < 240; i++) s = sim.step(dt);
    assert.ok(s.autoHold && Math.abs(s.distance - 1010) < 0.025);
    for (let i = 0; i < 120; i++) s = sim.step(dt, { throttle: 1 });
    assert.ok(s.speedKph > 10 && !s.autoHold);
    for (let i = 0; i < 360 && !s.autoHold; i++) s = sim.step(dt, { handbrake: 1 });
    assert.ok(s.autoHold && s.speedKph < 0.5 && s.gear === 1);
    const held = s.position;
    for (let i = 0; i < 600; i++) {
      s = sim.step(dt, {});
      assert.ok(s.autoHold && !s.absActive && s.stabilityBrake === 0 && s.brake === 0);
      assert.ok(Math.hypot(s.position.x - held.x, s.position.z - held.z) < 0.025);
    }
    for (let i = 0; i < 180; i++) s = sim.step(dt, { brake: 0.7 });
    assert.ok(!s.autoHold && s.gear === -1 && s.signedSpeed < -1);
  } finally {
    sim.dispose();
  }
});
