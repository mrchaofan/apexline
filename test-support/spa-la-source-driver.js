import { MAX_STEER, VEHICLE_SPEC, WHEELBASE } from '../src/vehicle-spec.js';

const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const wrap = angle => Math.atan2(Math.sin(angle), Math.cos(angle));

// Centre-of-car guide offsets in metres, positive to the driver's left. At
// eight-metre intervals from station 110, each pair gives the offset and its
// derivative with respect to station. The last sample is at station 365.
const offsets = [
  [-0.0, -0.0], [-0.0, -0.0], [0.087848, 0.032946], [0.527184, 0.065891],
  [1.054275, 0.065891], [1.581459, 0.065891], [2.10855, 0.065891], [2.635734, 0.065891],
  [3.163387, 0.066116], [3.679039, 0.060913], [4.116965, 0.047804], [4.453801, 0.038411],
  [4.79005, 0.050883], [5.128736, 0.010749], [4.451661, -0.221134], [1.643651, -0.431006],
  [-1.652666, -0.341201], [-3.328143, -0.074071], [-2.87092, 0.177349], [-0.832391, 0.307982],
  [1.493245, 0.224999], [2.647839, 0.092893], [3.214162, 0.054101], [3.50031, 0.011646],
  [3.406994, -0.031161], [3.049546, -0.056672], [2.525636, -0.07219], [1.918092, -0.078653],
  [1.278723, -0.080722], [0.633971, -0.079973], [0.105193, -0.039433], [-0.0, -9e-06],
  [-0.0, 0.0]
];

function offsetAt(distance) {
  if (distance < 110 || distance > 365) return 0;
  const i = Math.min(offsets.length - 2, Math.floor((distance - 110) / 8));
  const span = i === offsets.length - 2 ? 7 : 8;
  const t = (distance - 110 - 8 * i) / span, u = 1 - t;
  const [offset, slope] = offsets[i], [next, nextSlope] = offsets[i + 1];
  return u * u * ((1 + 2 * t) * offset + t * span * slope) +
    t * t * ((1 + 2 * u) * next - u * span * nextSlope);
}

// This driver operates the normal pedals and linear steering axis, from rest
// at station zero. No vehicle state is written. Integration is at 120 Hz.
export function createLaSourceBenchmarkDriver(track, speedOffsetKph = 0) {
  const minimumTarget = (63.82184 + speedOffsetKph) / 3.6;
  const line = Array.from({ length: 401 }, (_, d) => {
    const p = track.at(d), offset = offsetAt(d);
    return { x: p.x + Math.cos(p.heading) * offset, z: p.z - Math.sin(p.heading) * offset };
  });
  function point(distance) {
    const i = clamp(Math.floor(distance), 0, line.length - 2), t = distance - i;
    const a = line[i], b = line[i + 1];
    return { x: a.x + t * (b.x - a.x), z: a.z + t * (b.z - a.z) };
  }
  let steer = 0, pedalIntegral = 0;
  return function drive(state) {
    const d = state.distance, speed = state.speedKph / 3.6;
    const target = Math.min(172 / 3.6, Math.sqrt(minimumTarget ** 2 +
      2 * 3.557539 * Math.max(0, 220.8131 - d) + 2 * 3.707953 * Math.max(0, d - 268.0726)));
    const errorKph = 3.6 * (target - speed);
    pedalIntegral = clamp(pedalIntegral + clamp(errorKph, -8, 8) * 0.0003804086 / 120, -0.95, 0.95);
    const feedback = clamp(0.3628329 * errorKph + pedalIntegral, -1, 1);
    const exitThrottle = clamp((d - 262.212) / 11.699, 0, 1) * 0.77247;
    const pedal = exitThrottle > 0 ? Math.max(exitThrottle, feedback) : feedback;

    const course = Math.atan2(state.velocity.x, state.velocity.z);
    const sideslip = speed > 2 ? wrap(course - state.heading) : 0;
    const here = point(d), previous = point(d - 1), next = point(d + 1);
    const heading = Math.atan2(next.x - previous.x, next.z - previous.z);
    const lateralError = (here.x - state.position.x) * Math.cos(heading) -
      (here.z - state.position.z) * Math.sin(heading);
    const ahead = d + 3.824643, a = point(ahead - 3), b = point(ahead), c = point(ahead + 3);
    const nearHeading = Math.atan2(b.x - a.x, b.z - a.z);
    const farHeading = Math.atan2(c.x - b.x, c.z - b.z);
    const lineCurvature = 2 * wrap(farHeading - nearHeading) / Math.hypot(c.x - a.x, c.z - a.z);
    const curvature = lineCurvature + 0.002704365 * lateralError +
      0.09095163 * wrap(heading - state.heading - sideslip);
    const requestedAngle = Math.atan(WHEELBASE * curvature) + 0.008556224 * speed ** 2 * curvature +
      0.1539419 * (speed * curvature - state.yawRate);
    // Near peak lateral force, winding on more steering scrubs the front tyres.
    // Aim the rack relative to the direction of travel at the front axle.
    const frontVelocityAngle = Math.atan2(speed * Math.sin(sideslip) +
      WHEELBASE * (1 - VEHICLE_SPEC.frontWeightShare) * state.yawRate, Math.max(1, speed * Math.cos(sideslip)));
    const angle = speed > 10 ? clamp(requestedAngle, frontVelocityAngle - 0.1347703, frontVelocityAngle + 0.1347703) : requestedAngle;
    const axis = -clamp(angle / MAX_STEER, -1, 1);
    steer += clamp(axis - steer, -0.05, 0.05);
    return { steer, throttle: Math.max(0, pedal), brake: Math.max(0, -pedal) };
  };
}
