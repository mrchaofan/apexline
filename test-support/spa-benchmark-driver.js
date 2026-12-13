import { AERO } from '../src/physics.js';
import { VEHICLE_SPEC } from '../src/vehicle-spec.js';
import { spaEauRougeLine, spaRacingLineSteering } from './spa-racing-line.js';
import { surveyedBenchmarkPoint } from './spa-high-speed-lines.js';
import { busStopReferencePoint } from './spa-bus-stop-line.js';
import { createLaSourceBenchmarkDriver } from './spa-la-source-driver.js';
import { createEauRougeBenchmarkDriver } from './spa-eau-rouge-driver.js';

export const STEP = 1 / 120;
export const HOLD_HEADROOM_KPH = 1;
export const ASSISTS = { tractionMode: 'off', stabilityMode: 'off', absEnabled: true, source: 'gamepad' };

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const wrap = (x, n) => ((x % n) + n) % n;

// The offline driver eases the accelerator when both driven tyres spin up.
// With the rear already sliding sideways it tolerates less power slip.
export function benchmarkControls(state, request) {
  const left = state.wheels[2], right = state.wheels[3];
  const rearSlipAngle = Math.abs(left.lateralSlip + right.lateralSlip) / 2;
  const driveSlip = (left.longitudinalSlip + right.longitudinalSlip) / 2;
  const sideDemand = clamp((rearSlipAngle - 0.06) / 0.10, 0, 1);
  const allowedSlip = 0.20 - 0.04 * sideDemand;
  const acceleratorLimit = clamp(1 - 4 * Math.max(0, driveSlip - allowedSlip), 0, 1);
  return { ...ASSISTS, ...request, throttle: Math.min(request.throttle ?? 0, acceleratorLimit) };
}

// Converts the time between consecutive onboard readings into approximate travel
// using trapezoidal integration. The video has no synchronised station data.
function positionVideoSamples(reference, minimumStation, allowance) {
  let distance = 0;
  const points = reference.samples.map(([time, speed], i, samples) => {
    if (i) {
      const [previousTime, previousSpeed] = samples[i - 1];
      distance += (speed + previousSpeed) * (time - previousTime) / 7.2;
    }
    return [distance, speed];
  });
  const anchor = points.find(([, speed]) => speed === reference.minimumKph)[0];
  return points.map(([station, speed]) => [station + (minimumStation - anchor), speed + allowance]);
}

export function benchmarkSectors(reference) {
  const pouhon = positionVideoSamples(reference.pouhon, 3671, 1.4);
  const blanchimont = positionVideoSamples(reference.blanchimont, 6070, 2.1);
  // Stations only describe the test driver's approach to each surveyed curve.
  // None are read by the vehicle, player controls or rendering.
  return {
    'la-source': { spawn: 0, entry: 165, exit: 299, scale: 0.92, lead: 0.43 },
    'eau-rouge': { spawn: 260, entry: 835, exit: 1300, scale: 0.85, lead: 0.4 },
    'pouhon': { spawn: 3070, entry: pouhon[0][0], exit: Math.max(3980, pouhon.at(-1)[0]),
      scale: 0.84, lead: 0.36, points: pouhon },
    'blanchimont': { spawn: 5030, entry: blanchimont[0][0], exit: Math.max(6160, blanchimont.at(-1)[0]),
      scale: 0.8, lead: 0.43, points: blanchimont, profileLeadM: 350 },
    'bus-stop': { spawn: 6100, entry: 6568, exit: 6715, scale: 0.92, lead: 0.43,
      points: [[6490, 160], [6568, 99], [6590, 74], [6605, 63], [6621, 60],
        [6640, 57.3], [6665, 55.2], [6681, 55.2], [6715, 77]] },
  };
}

// The driver's speed planner reserves braking distance on the approach. It has
// no access to the rigid body apart from the same telemetry available to a HUD.
function brakingPlan(track, lineAt, lateralAcceleration) {
  const n = Math.ceil(track.length / 3), spacing = track.length / n;
  const limits = new Float64Array(n), segmentLengths = new Float64Array(n);
  const downforce = (AERO.frontDownforce + AERO.rearDownforce) / VEHICLE_SPEC.mass;
  for (let i = 0; i < n; i++) {
    const d = i * spacing, a = lineAt(d - spacing), b = lineAt(d), c = lineAt(d + spacing);
    const dx = b.x - a.x, dz = b.z - a.z, ex = c.x - b.x, ez = c.z - b.z;
    const ab = Math.hypot(dx, dz), bc = Math.hypot(ex, ez);
    const curvature = 2 * Math.abs(dz * ex - dx * ez) / (ab * bc * Math.hypot(dx + ex, dz + ez));
    const verticalCurvature = 2 * (Math.atan2(c.y - b.y, bc) - Math.atan2(b.y - a.y, ab)) / (ab + bc);
    const effectiveCurvature = curvature - lateralAcceleration / 9.81 * (verticalCurvature + downforce);
    limits[i] = Math.min(84 ** 2, lateralAcceleration / Math.max(0.0005, effectiveCurvature));
    segmentLengths[i] = bc;
  }
  for (let j = 2 * n - 1; j >= 0; j--) {
    const i = j % n;
    limits[i] = Math.min(limits[i], limits[(i + 1) % n] + 2 * 8 * segmentLengths[i]);
  }
  return distance => {
    const station = wrap(distance, track.length) / spacing, i = Math.floor(station), fraction = station - i;
    return Math.sqrt(limits[i] * (1 - fraction) + limits[(i + 1) % n] * fraction) * 3.6;
  };
}

function profileSpeed(points, station) {
  const next = points.findIndex(([distance]) => distance >= station);
  if (next === 0) return points[0][1];
  if (next < 0) return points.at(-1)[1];
  const [start, v0] = points[next - 1], [end, v1] = points[next];
  const fraction = (station - start) / (end - start);
  return Math.sqrt(v0 * v0 * (1 - fraction) + v1 * v1 * fraction);
}

function createAnalogueDriver(track, lineAt, lookAheadSeconds) {
  const steer = spaRacingLineSteering(track, lineAt, { lookAheadMetres: 3.5, lookAheadSeconds,
    slipCorrection: 0.8, frontSlipAngle: 0.19, rackStep: 0.045 });
  let integral = 0;
  return function drive(state, target, acceleration = 0) {
    const error = target - state.speedKph;
    integral = clamp(integral + clamp(error, -12, 12) * 0.24 * STEP, -0.9, 0.92);
    const pedal = clamp(0.24 * error + integral + acceleration / (acceleration > 0 ? 4 : 12), -1, 1);
    return { steer: steer(state), throttle: Math.max(0, pedal), brake: Math.max(0, -pedal) };
  };
}

export function sectorDriver(track, line, name, sector, reference, requestedKph, mode) {
  const speedOffset = requestedKph - reference.minimumKph;
  if (mode === 'reference' && name === 'eau-rouge') return createEauRougeBenchmarkDriver(track, speedOffset);
  if (mode === 'reference' && name === 'la-source') {
    return createLaSourceBenchmarkDriver(track, speedOffset);
  }
  const crestLine = name === 'eau-rouge' ? spaEauRougeLine(track, sector.scale) : null;
  function lineAt(station) {
    if (name === 'bus-stop' && mode === 'reference') {
      const point = busStopReferencePoint(track, station);
      if (point) return point;
    }
    if (crestLine) return { ...crestLine(station), y: track.at(station).y };
    return surveyedBenchmarkPoint(track, name, station) ?? line(station, sector.scale);
  }
  const approach = brakingPlan(track, lineAt, 11);
  const steerAndPedals = createAnalogueDriver(track, lineAt, sector.lead);
  return (state, station) => {
    if (mode === 'hold') {
      // Leave space for the closed-loop driver's small tracking errors above
      // the requested floor. The reported minimum always uses the actual car.
      const setpoint = requestedKph + HOLD_HEADROOM_KPH;
      const target = station < sector.entry - 70 ? Math.min(setpoint, approach(station)) : setpoint;
      return steerAndPedals(state, target);
    }
    const profile = d => profileSpeed(sector.points, d) + speedOffset;
    const target = profile(station);
    const speed = station < sector.entry - (sector.profileLeadM ?? 70) ? Math.min(target, approach(station)) : target;
    const acceleration = (profile(station + 3) - target) * state.speedKph / 3.6 ** 2 / 3;
    return steerAndPedals(state, speed, acceleration);
  };
}

export function lapDriver(track, line) {
  const lineAt = station => line(station, 0.8);
  const target = brakingPlan(track, lineAt, 8.8);
  const steerAndPedals = createAnalogueDriver(track, lineAt, 0.43);
  return state => steerAndPedals(state, target(state.distance));
}
