import { MAX_STEER, VEHICLE_SPEC, WHEELBASE } from './vehicle-spec.js';

export const DEFAULT_PAD_SENSITIVITY = .50;

function smoothstep(value) {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
}

function highSpeedBlend(speedKph) {
  // Fade out the parking response across the speeds of a typical corner
  // entry. A held steering input gains road-wheel angle gradually under braking.
  return smoothstep((Math.abs(speedKph) - 20) / 80);
}

// Through manoeuvring speeds both devices have the full mechanical rack.
// Blend into the normal cornering range and manual slide recovery together.
function corneringBlend(speedKph) {
  return smoothstep((speedKph - 40) / 32);
}

// At speed the front rack supplies both the curvature of the path and the
// difference in slip angle between the axles. Flat-pad runs reach sustained
// GT4 cornering loads with roughly a degree of additional steer. Blend the
// manoeuvring range out continuously above 40 km/h.
export function steeringRange(speedKph) {
  const kph = Math.abs(speedKph);
  const speed = kph / 3.6;
  const cornerAngle = Math.atan2(WHEELBASE * 1.35 * 9.81, speed * speed) + Math.PI / 180;
  const road = corneringBlend(kph);
  return 1 + road * (Math.min(1, cornerAngle / MAX_STEER) - 1);
}

// Resolve the travel direction at each axle in the chassis frame. A
// developing rear slide has outward rear slip while the nose yaws inwards.
// The extra travel is available only on the driver's countersteering side.
const rad = Math.PI / 180;
export function countersteerDemand(motion) {
  if (!motion?.rearGrounded || motion.forwardSpeed < 4) return 0;
  const { forwardSpeed, lateralSpeed, yawRate, slipRate = 0 } = motion;
  // Use chassis travel, independent of how fast the driven tyres are spinning.
  // A tight, low-speed donut keeps the same rack travel and response as a
  // tight turn at the same speed, even with a large sideslip or yaw rate.
  const speedWeight = corneringBlend(3.6 * Math.hypot(forwardSpeed, lateralSpeed));
  if (!speedWeight) return 0;
  const rearArm = WHEELBASE * VEHICLE_SPEC.frontWeightShare;
  const rear = Math.atan2(lateralSpeed - rearArm * yawRate, forwardSpeed);
  const side = Math.sign(rear);
  const outwardYaw = -side * yawRate;
  const developing = smoothstep((side * slipRate - 2 * rad) / (18 * rad)) *
    smoothstep(outwardYaw / (10 * rad));
  // Even once the nose stops rotating, a car already travelling sideways
  // can still need corrective lock. Fade it as the nose rotates back.
  const sliding = smoothstep((Math.abs(rear) - 5 * rad) / (5 * rad)) *
    smoothstep((outwardYaw + 10 * rad) / (20 * rad));
  const weight = Math.max(developing, sliding) * smoothstep((Math.abs(rear) - 2.5 * rad) / (3 * rad)) *
    smoothstep((forwardSpeed - 4) / 6);
  const front = Math.atan2(lateralSpeed + (WHEELBASE - rearArm) * yawRate, forwardSpeed);
  // Anticipate the rotation of the nose during the initial steering response.
  const align = Math.max(0, side * front + .060 * outwardYaw);
  return -side * speedWeight * weight * Math.min(MAX_STEER, align) / MAX_STEER;
}

// Steady driver demand to normalised road-wheel angle. Stick sensitivity changes the middle
// of the travel. Each speed has one continuous, symmetric range to the rim.
export function steeringTarget(travel, speedKph, sensitivity = DEFAULT_PAD_SENSITIVITY, correction = 0) {
  const magnitude = Math.abs(travel);
  const range = steeringRange(speedKph);
  const outer = Math.max(0, 2 * magnitude - 1);
  const stroke = magnitude - 1.5 * (1 - sensitivity) * outer ** 2 * (1 - outer);
  const roadSpeed = Math.max(0, Math.abs(speedKph) - 25);
  const centreGain = sensitivity / (1 + (roadSpeed / 48) ** 2);
  const parking = range * stroke * (centreGain + (1 - centreGain) * stroke ** 4);

  const road = highSpeedBlend(speedKph);
  // Preserve fine authority at the centre while keeping every slider setting
  // distinct. At full travel they converge on the same cornering angle.
  const centre = sensitivity * Math.min(1.3 * range, .225 / (1 + (speedKph / 100) ** 2));
  const corner = magnitude * magnitude * (.25 + .75 * magnitude);
  const cruise = centre * magnitude + (range - centre) * corner;
  const extra = Math.min(1 - range, Math.max(0, Math.sign(travel) * correction));
  return Math.sign(travel) * (parking + road * (cruise - parking) + extra * smoothstep(magnitude));
}

// Times are milliseconds for a full sweep from centre at parking, corner-entry
// and high speed. A switch has no partial travel, so give the start of a
// low-speed key press a finer rate before the rest of the lock builds.
export const STEERING_RESPONSE = {
  gamepad: { parkingMs: 150, entryMs: 150, fastMs: 275, fineMs: 65, onset: 0, returnScale: 1 },
  tap:     { parkingMs: 120, entryMs: 235, fastMs: 265, fineMs: 0, onset: .55, returnScale: .95 },
  direct:  { parkingMs: 90, entryMs: 155, fastMs: 200, fineMs: 0, onset: .30, returnScale: .8 },
};

// A single rack position follows the latest demand. Its speed ramps up over
// the onset fraction of the stroke, then eases out to the target. Integrating
// this curve exactly keeps a 4 ms tap identical on either side of a tick.
export function createSteeringRack() {
  let position = 0;
  function move(target, ms, spanMs, range, onset = 0) {
    const error = target - position;
    if (ms <= 0 || !error) return target * ms;

    const distance = Math.min(1, Math.abs(error) / range);
    const signedRange = Math.sign(error) * range;
    const decelFraction = 1 - onset;
    // Normalised time remaining, from the inverse of the stroke curve.
    const start = distance <= decelFraction ? Math.sqrt(distance * decelFraction)
      : 1 - Math.sqrt((1 - distance) * onset);
    const end = Math.max(0, start - ms / spanMs);
    const remaining = end <= decelFraction ? end * end / decelFraction : 1 - (1 - end) ** 2 / onset;
    position = target - signedRange * remaining;

    // Integral of the remaining distance, including either side of peak rate.
    const integral = t => t <= decelFraction ? t ** 3 / (3 * decelFraction)
      : t - (2 - onset) / 3 + (1 - t) ** 3 / (3 * onset);
    return target * ms - signedRange * spanMs * (integral(start) - integral(end));
  }
  return {
    reset() { position = 0; },
    integrate(travel, speedKph, sensitivity, ms, correction = 0, profile = STEERING_RESPONSE.gamepad) {
      if (ms <= 0) return 0;
      const baseRange = steeringRange(speedKph);
      const extra = Math.min(1 - baseRange, Math.max(0, Math.sign(travel) * correction));
      const range = Math.max(baseRange + extra, Math.abs(position));
      const target = steeringTarget(travel, speedKph, sensitivity, correction);
      const speed = Math.abs(speedKph);
      const entry = smoothstep((speed - 12) / 48);
      const fast = smoothstep((speed - 30) / 190);
      const catchWeight = smoothstep(extra * MAX_STEER / (4 * rad));
      const fine = 1 - smoothstep((Math.abs(travel) - .25) / .35);
      const normalMs = profile.parkingMs + (profile.entryMs - profile.parkingMs) * entry +
        (profile.fastMs - profile.entryMs + profile.fineMs * fine) * fast;
      const buildMs = Math.max(normalMs + (85 - normalMs) * catchWeight, 240 * extra);
      const normalReturnMs = profile.returnScale * Math.max(120 * baseRange, 65 + 40 * smoothstep((speed - 95) / 65));
      const unwinding = position * correction < 0 && (target - position) * correction > 0;
      const releaseWeight = unwinding ? smoothstep(Math.abs(correction) * MAX_STEER / (4 * rad)) : catchWeight;
      const excessLock = Math.max(0, Math.abs(position) - baseRange);
      const returnMs = Math.max(normalReturnMs + (55 - normalReturnMs) * releaseWeight, 200 * excessLock);

      let area = 0;
      if (position * target < 0) {
        const toCentre = returnMs * Math.sqrt(Math.abs(position) / range);
        const returning = Math.min(ms, toCentre);
        area = move(0, returning, returnMs, range);
        ms -= returning;
      }
      const building = Math.abs(target) > Math.abs(position);
      const onset = building ? profile.onset * baseRange * (1 - catchWeight) : 0;
      return area + move(target, ms, building ? buildMs : returnMs, range, onset);
    },
  };
}
