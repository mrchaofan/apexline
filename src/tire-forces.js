import { VEHICLE_SPEC } from './vehicle-spec.js';

// All forces are road-on-wheel forces in the wheel's tangent frame.
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const RELAXATION_LENGTH = 0.34; // m
const PEAK_STIFFNESS_LOAD_RATIO = 1.8; // fitted multiple of the static corner load
// Knots in the fitted dry lateral-force curve, in radians of tyre slip.
const LINEAR_ANGLE = 0.8 * Math.PI / 180;
const NONLINEAR_ANGLE = 1.5 * Math.PI / 180;
// The dry cornering fit includes the normal working inclinations from the
// skidpad. Outside that band the tyre increasingly runs on its shoulder.
const WORKING_CAMBER = Math.sin(4 * Math.PI / 180);

export function camberGrip(sinCamber, axle) {
  const shoulderDrop = axle.treadWidth * Math.max(0, Math.abs(sinCamber) - WORKING_CAMBER);
  const sidewallHeight = axle.tireRadius - axle.rimRadius;
  // Bounded quadratic camber loss. The tread/sidewall proportions set the
  // scale of this estimate; there is no measured high-camber slick map.
  return 1 / (1 + (shoulderDrop / sidewallHeight) ** 2);
}

export function longitudinalCapacity(load, referenceLoad, surfaceGrip) {
  const loadRatio = clamp(load / referenceLoad, 0.2, 3.5);
  return load * surfaceGrip * clamp(1 - 0.075 * (loadRatio - 1), 0.83, 1.06);
}

export function slipAngleAt(longitudinal, lateral) {
  return Math.atan2(lateral, Math.max(0.45, Math.abs(longitudinal)));
}

export function lateralDemand(wheel, contact, groundSpeed, rear, mass, dt) {
  const { longitudinal, lateral, lateralLimit: limit, load } = contact;
  const rollingSpeed = Math.max(0.45, Math.abs(longitudinal));
  const angle = slipAngleAt(longitudinal, lateral);
  // A rolling tyre needs distance to build side force. The low-speed
  // constraint below takes over as the vehicle approaches rest.
  const relaxation = 1 - Math.exp(-dt * Math.max(4, Math.abs(longitudinal)) / RELAXATION_LENGTH);
  wheel.lateralSlip += (angle - wheel.lateralSlip) * relaxation;
  // The peak lateral force and the small-angle cornering stiffness have
  // different load curves. The Magic Formula stiffness term sin(2 atan(r/k))
  // divided by load r and normalised at r=1 gives (1+k²)/(r²+k²).
  const axleShare = rear ? 1 - VEHICLE_SPEC.frontWeightShare : VEHICLE_SPEC.frontWeightShare;
  const loadRatio = load / (mass * 9.81 * axleShare / 2);
  const k2 = PEAK_STIFFNESS_LOAD_RATIO ** 2;
  const stiffnessFactor = (1 + k2) / (loadRatio * loadRatio + k2);
  // Calibrate the elastic slope independently of the cornering envelope.
  // Join them with matching first derivatives at both fitted slip-angle knots.
  const t = clamp((Math.abs(wheel.lateralSlip) - LINEAR_ANGLE) / (NONLINEAR_ANGLE - LINEAR_ANGLE), 0, 1);
  const elastic = 1 - t * t * (3 - 2 * t);
  const slip = (rear ? 10.6 : 10.1) * wheel.lateralSlip * (1 + (stiffnessFactor - 1) * elastic);
  const curve = Math.sin((rear ? 1.28 : 1.47) * Math.atan(slip + 0.4 * (slip - Math.atan(slip))));
  // At walking speed solve contact damping implicitly instead of dividing by near-zero wheel speed.
  const stiffness = 14 * limit / rollingSpeed;
  const rolling = clamp(-stiffness * lateral / (1 + stiffness * dt * 4 / mass), -limit, limit);
  const blend = clamp((groundSpeed - 1.1) / 2.7, 0, 1);
  return { angle, force: rolling + blend * (-limit * curve - rolling) };
}

export function combinedTireForce(
  longitudinalDemand, lateralDemand, longitudinalLimit, lateralLimit,
  slipRatio, longitudinalSlipSpeed, lateralSpeed,
) {
  if (longitudinalLimit <= 0 || lateralLimit <= 0) return { fx: 0, fy: 0 };
  const demand = Math.hypot(longitudinalDemand / longitudinalLimit, lateralDemand / lateralLimit);
  const slide = clamp((Math.abs(slipRatio) - 0.11) / 0.85, 0, 1);
  const slidingGrip = 1 - 0.18 * slide * (2 - slide);
  const scale = Math.min(1, slidingGrip / Math.max(0.001, demand));
  let fx = longitudinalDemand * scale;
  let fy = lateralDemand * scale;
  // Tread velocity relative to the road is (Vlong − ωR, Vlat).
  // As the patch slides, friction aligns with the opposite vector. The
  // isotropic sliding limit fits inside the rolling tyre's friction ellipse.
  const slipMagnitude = Math.hypot(longitudinalSlipSpeed, lateralSpeed);
  if (slide > 0 && slipMagnitude > 0) {
    const blend = slide * slide;
    const kinetic = slidingGrip * Math.min(longitudinalLimit, lateralLimit) / slipMagnitude;
    fx += blend * (longitudinalSlipSpeed * kinetic - fx);
    fy += blend * (-lateralSpeed * kinetic - fy);
  }
  return { fx, fy };
}
