import { pathToFileURL } from 'node:url';
import { createInput } from '../src/input.js';
import { createPhysics } from '../src/physics.js';
import { VEHICLE_SPEC } from '../src/vehicle-spec.js';
import { flatPad } from '../test-support/flat-pad.js';

// Use driver commands throughout, including the preparation for a measurement.
// The fixture changes the road under the car and uses the game's collision mesh.
const dt = 1 / 120;
const g = 9.81;
const aids = { tractionMode: 'off', stabilityMode: 'off', absEnabled: true };
const clamp = (n, low, high) => Math.min(high, Math.max(low, n));
const round = n => Number(n.toFixed(3));

function step(sim, input, frameEndMs) {
  const controls = typeof input === 'function'
    ? (start, end, speed) => ({ ...aids, ...input(start, end, speed) })
    : { ...aids, ...input };
  const s = sim.step(dt, controls, frameEndMs);
  if (s.recoveryCount || s.impact > 0.05 || s.wheels.some(w => !w.grounded || w.surface !== 'asphalt')) {
    throw new Error('Lost clean asphalt contact on the test pad');
  }
  return s;
}

function reset(sim) {
  sim.reset(200);
  for (let i = 0; i < 120; i++) step(sim, {});
}

function speedController(kph) {
  let integral = 0;
  return s => {
    const error = kph - s.speedKph;
    integral = clamp(integral + 0.10 * clamp(error, -3, 3) * dt, -1, 1);
    const pedal = clamp(0.12 * error + integral, -1, 1);
    return { throttle: Math.max(0, pedal), brake: Math.max(0, -pedal) };
  };
}

function settleAt(sim, kph, approachKph = kph) {
  reset(sim);
  let s = sim.getState();
  for (let i = 0; s.speedKph < approachKph && i < 30 / dt; i++) s = step(sim, { throttle: 1 });
  if (s.speedKph < approachKph) throw new Error('Could not reach ' + approachKph + ' km/h');
  if (approachKph > kph) {
    for (let i = 0; s.speedKph > kph && i < 30 / dt; i++) s = step(sim, {});
  }
  const hold = speedController(kph);
  let pedals;
  for (let i = 0; i < 5 / dt; i++) {
    pedals = hold(s);
    s = step(sim, pedals);
  }
  if (Math.abs(s.speedKph - kph) > 0.15) throw new Error('Could not stabilise at ' + kph + ' km/h');
  return pedals;
}

function straight(sim, input, thresholds) {
  let s = sim.getState();
  const start = { kph: s.speedKph, t: 0, z: s.position.z, gear: s.gear, rpm: s.rpm };
  const marks = [start];
  for (let i = 0; i < 120 / dt && marks.length <= thresholds.length; i++) {
    const prev = s;
    s = step(sim, input, (i + 1) * dt * 1000);
    const kph = thresholds[marks.length - 1];
    if (kph < Math.min(prev.speedKph, s.speedKph) || kph > Math.max(prev.speedKph, s.speedKph)) continue;
    const fraction = (kph - prev.speedKph) / (s.speedKph - prev.speedKph);
    marks.push({ kph, t: (i + fraction) * dt, z: prev.position.z + fraction * (s.position.z - prev.position.z),
      gear: s.gear, rpm: prev.rpm + fraction * (s.rpm - prev.rpm) });
  }
  if (marks.length !== thresholds.length + 1) throw new Error('Did not reach ' + thresholds[marks.length - 1] + ' km/h');
  return marks;
}

function interval(a, b) {
  return { fromKph: round(a.kph), toKph: round(b.kph), seconds: round(b.t - a.t), metres: round(b.z - a.z),
    meanG: round((b.kph - a.kph) / (3.6 * g * (b.t - a.t))), gears: [a.gear, b.gear],
    rpm: [Math.round(a.rpm), Math.round(b.rpm)] };
}

function fromSteadySpeed(sim, entry, exit, input, approach = entry) {
  settleAt(sim, entry, approach);
  const [start, end] = straight(sim, input, [exit]);
  return interval(start, end);
}

function brakeWithDevice(sim, device, gates, approachThrottle) {
  const kph = sim.getState().speedKph;
  const host = new EventTarget();
  let now = 0;
  host.performance = { now: () => now };
  const pad = { id: 'Audit controller', mapping: 'standard', index: 0, axes: [0, 0],
    buttons: Array.from({ length: 17 }, () => ({ value: 0 })) };
  host.navigator = { getGamepads: () => device === 'gamepad' ? [pad] : [] };
  const input = createInput(host);
  try {
    input.sample();
    if (device === 'gamepad') {
      // Preserve the approach throttle's release history as RT gives way to LT.
      const deadZone = input.getStatus().triggerDeadZone;
      pad.buttons[7].value = deadZone + approachThrottle * (1 - deadZone);
      input.sample();
      for (let tick = 0; tick < 30; tick++) {
        const end = (tick + 1) * dt * 1000;
        input.sampleStep(now, end, kph);
        now = end;
      }
      pad.buttons[7].value = 0;
      pad.buttons[6].value = 1;
      input.sample();
    } else {
      const press = new Event('keydown', { cancelable: true });
      Object.defineProperties(press, { code: { value: 'KeyS' }, timeStamp: { value: now } });
      host.dispatchEvent(press);
    }
    const brakeTime = now;
    return straight(sim, (start, end, speed) =>
      input.sampleStep(brakeTime + start, brakeTime + end, speed), gates);
  } finally {
    input.dispose();
  }
}

function compareSpaBraking(sim) {
  // Patrick Kolb, Sorg-Rennsport, 12H Spa. Seconds on the onboard and its
  // integer km/h reading approaching Les Combes, after braking from 244 km/h.
  const samples = [
    [46.633, 201], [46.767, 195], [46.900, 187], [47.033, 181], [47.167, 174], [47.300, 168],
    [47.433, 160], [47.567, 155], [47.700, 149], [47.833, 139], [47.967, 134],
  ];
  const [start, fromKph] = samples[0], [end, toKph] = samples.at(-1);
  let metres = 0;
  for (let i = 1; i < samples.length; i++) {
    const [previousTime, previousSpeed] = samples[i - 1], [time, speed] = samples[i];
    metres += (previousSpeed + speed) / (2 * 3.6) * (time - previousTime);
  }
  const comparison = { onboard: { fromKph, toKph, seconds: round(end - start), estimatedMetres: round(metres),
    meanG: round((toKph - fromKph) / (3.6 * g * (end - start))),
    source: 'https://www.youtube.com/watch?v=x3n11lEGNQk&t=46s' } };
  for (const device of ['keyboard', 'gamepad']) {
    reset(sim);
    straight(sim, { throttle: 1 }, [244]);
    const [, a, b] = brakeWithDevice(sim, device, [fromKph, toKph], 1);
    comparison[device] = interval(a, b);
  }
  return comparison;
}

function circle(sim, kph, rackDegrees) {
  settleAt(sim, kph);
  let s = sim.getState(), courseChange = 0, metres = 0, speed = 0, lateralAccel = 0, frontSlip = 0;
  const hold = speedController(kph);
  for (let i = 0; i < 600; i++) {
    const previous = s;
    const steer = Math.min(i * dt, 1) * rackDegrees / VEHICLE_SPEC.steeringLockDegrees;
    s = step(sim, { ...hold(s), steer });
    if (i < 480) continue;
    const a = previous.velocity, b = s.velocity;
    courseChange += Math.atan2(a.z * b.x - a.x * b.z, a.x * b.x + a.z * b.z);
    metres += (Math.hypot(a.x, a.z) + Math.hypot(b.x, b.z)) * 0.5 * dt;
    const ax = (b.x - a.x) / dt, az = (b.z - a.z) / dt;
    lateralAccel += Math.abs(ax * Math.cos(s.heading) - az * Math.sin(s.heading));
    frontSlip += (Math.abs(s.wheels[0].lateralSlip) + Math.abs(s.wheels[1].lateralSlip)) / 2;
    speed += s.speedKph;
  }
  if (Math.abs(speed / 120 - kph) > 0.5) throw new Error('Unsettled circular run');
  return { kph: round(speed / 120), rackDegrees, radiusM: round(metres / Math.abs(courseChange)),
    meanFrontSlipDegrees: round(frontSlip * 180 / (120 * Math.PI)),
    lateralG: round(lateralAccel / (120 * g)) };
}

async function topSpeed() {
  // Leave enough straight road for thrust and resistance to reach equilibrium.
  const road = flatPad({ straight: 18000 });
  road.points = Array.from({ length: 1600 }, (_, i) => road.at(road.length * i / 1600));
  const sim = await createPhysics(road, 100);
  try {
    let previousKph = 0;
    for (let i = 1; i <= 180 / dt; i++) {
      const s = step(sim, { throttle: 1 });
      if (i % 1200 !== 0) continue;
      if (Math.abs(s.speedKph - previousKph) < 0.1 && i * dt >= 60) {
        return { kph: round(s.speedKph), gear: s.gear, rpm: Math.round(s.rpm),
          metresFromStart: Math.round(s.position.z - 100), changeInLast10sKph: round(s.speedKph - previousKph) };
      }
      previousKph = s.speedKph;
    }
    throw new Error('Top speed did not settle');
  } finally {
    sim.dispose();
  }
}

async function gradeRun(grade, entry, exit) {
  const sim = await createPhysics(flatPad({ grade }), 200);
  try {
    reset(sim);
    const [, a, b] = straight(sim, { throttle: 1 }, [entry, exit]);
    return { gradePercent: round(100 * grade), ...interval(a, b),
      metres: round((b.z - a.z) * Math.hypot(1, grade)) };
  } finally {
    sim.dispose();
  }
}

export async function measureDynamics() {
  const sim = await createPhysics(flatPad(), 200);
  try {
    reset(sim);
    const [start, hundred, oneTwenty, twoHundred, usEntry, usExit] =
      straight(sim, { throttle: 1 }, [100, 120, 200, 127 * 1.609344, 145 * 1.609344]);
    const stops = [100, 60, 20].map(entry => fromSteadySpeed(sim, entry, 0.5, { brake: 1 }));
    settleAt(sim, 205);
    const [, fast, twoHundredBraking, slow, oneHundredBraking, sixty, twenty, brakeEnd] =
      straight(sim, { brake: 1 }, [201, 200, 134, 100, 60, 20, 0.5]);
    const brakeGates = [twoHundredBraking, oneHundredBraking, sixty, twenty, brakeEnd];
    // On the way up the PDK holds second at 100. Approaching from 130 reaches
    // the same 100 km/h steady state in third, without overriding the gearbox.
    const fourthGearLift = fromSteadySpeed(sim, 160, 120, {});
    const lowerGearLifts = [100, 130].map(approach => fromSteadySpeed(sim, 100, 80, {}, approach));
    return {
      hz: 1 / dt, massKg: VEHICLE_SPEC.mass, practicePowerKW: VEHICLE_SPEC.practicePowerLimitW / 1000, aids,
      acceleration: [interval(start, hundred), interval(hundred, twoHundred), interval(oneTwenty, twoHundred),
        interval(usEntry, usExit)],
      braking: [stops[0], interval(fast, slow)], steadyStops: stops,
      deviceStops: [100, 160, 200].map(entryKph => {
        const result = { entryKph };
        for (const device of ['keyboard', 'gamepad']) {
          const approach = settleAt(sim, entryKph);
          const [a, b] = brakeWithDevice(sim, device, [0.01], approach.throttle);
          result[device] = interval(a, b);
        }
        return result;
      }),
      spaBraking: compareSpaBraking(sim),
      continuousStop: brakeGates.slice(1).map((gate, i) => interval(brakeGates[i], gate)),
      coasting: fourthGearLift, coastingAt100: lowerGearLifts,
      topSpeed: await topSpeed(),
      rollingAccelerationOnGrade: [
        await gradeRun(-0.0576, 120, 200), await gradeRun(0.0453, 217, 239),
      ],
      steering: [[60, 5], [60, 9], [60, 36], [65, 9], [175, 4]].map(([kph, rack]) => circle(sim, kph, rack)),
    };
  } finally {
    sim.dispose();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(await measureDynamics(), null, 2));
}
