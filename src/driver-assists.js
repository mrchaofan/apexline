import { MAX_STEER, WHEELBASE } from './vehicle-spec.js';

const clamp = (value, lo, hi) => Math.min(hi, Math.max(lo, value));
// Simulation calibration for the dry slick. Keep some longitudinal slip
// available for braking even during a strongly scrubbed corner entry.
const STRAIGHT_BRAKE_SLIP = 0.10;
const MIN_CORNER_BRAKE_SLIP = 0.035;

// The controllers read the vehicle state and return actuator commands. Only
// the mechanical tyre, suspension and rigid-body solvers produce road forces.
// Each wheel has its own inlet/outlet valve. Pressure is expressed as a
// fraction of the axle's service brake torque, before parking-brake torque.
export function modulateBrake(wheel, request, enabled, longitudinal, dt) {
  const speed = Math.abs(longitudinal);
  let pressure = request;
  if (enabled && request > 0 && speed > 0) {
    // Use the road velocity along this wheel's heading, in either travel
    // direction. Allow 15 ms of valve response time when slip is growing.
    // Regularise the slip ratio over the speed lost in one 1-g step as
    // the tyre comes to rest. Keep measuring slip through walking speed.
    const locking = (speed - Math.sign(longitudinal) * wheel.omega * wheel.radius) / Math.max(speed, 9.81 * dt);
    const growth = (locking - (wheel.previousBrakeSlip ?? locking)) / dt;
    const projected = locking + 0.015 * Math.max(0, growth);
    // κ and tan(α) are the longitudinal and lateral tread slip speeds
    // divided by rolling speed. Project the straight-line slip target onto
    // the braking component of that combined demand. The tyre's relaxed α
    // comes from the moving contact patch, including when the rack is centred.
    const sideSlip = Math.tan(wheel.lateralSlip ?? 0);
    const cornerSlip = Math.max(MIN_CORNER_BRAKE_SLIP,
      STRAIGHT_BRAKE_SLIP / Math.hypot(1, sideSlip / STRAIGHT_BRAKE_SLIP));
    // A driver trailing off the pedal is already giving lateral grip back.
    // Reserve the full extra margin for simultaneous hard braking and turning.
    const targetSlip = STRAIGHT_BRAKE_SLIP + request * (cornerSlip - STRAIGHT_BRAKE_SLIP);
    if (locking > 0 && projected > targetSlip) {
      const drop = dt * (8 + 12 * clamp(projected - targetSlip, 0, 1));
      pressure = Math.max(0, Math.min(request, wheel.absPressure) - drop);
    } else if (wheel.absActive) {
      const rebuild = dt * 2 * clamp((targetSlip - projected) / 0.03, 0, 1);
      pressure = Math.min(request, wheel.absPressure + rebuild);
    }
    wheel.previousBrakeSlip = locking;
  } else {
    wheel.previousBrakeSlip = null;
  }
  wheel.absActive = enabled && pressure < request - 0.001;
  wheel.absPressure = pressure;
  return pressure;
}

export function sportSlipAllowance(steering, throttle, gear, groundSpeed, rearSlip) {
  if (gear < 0) return 0;
  const demand = Math.max(clamp((Math.abs(steering) - 0.15) / 0.5, 0, 1),
    clamp((Math.abs(rearSlip) - 0.15) / 0.35, 0, 1));
  return clamp((throttle - 0.65) / 0.3, 0, 1) * demand * clamp((15 - groundSpeed) / 5, 0, 1);
}

export function tractionTorqueCut(mode, previousCut, {
  gear, drive, shifting, left, right, speed, groundSpeed, powerOversteer,
}) {
  if (mode === 'off' || drive === 0 || shifting) return 0;
  // A lightly loaded inside wheel can spin by itself. On a powered sport
  // turn, base the torque cut on slip across the axle as both tyres take load.
  const direction = Math.sign(gear);
  const axleSlip = (direction * (left.slipSpeed + right.slipSpeed)) / (2 * Math.max(2.8, Math.abs(speed)));
  const worstSlip = Math.max(0, direction * left.longitudinalSlip, direction * right.longitudinalSlip);
  const drivingSlip = worstSlip + powerOversteer * (axleSlip - worstSlip);
  const targetSlip = 0.19 - 0.075 * clamp((groundSpeed - 2) / 12, 0, 1);
  // Sport retains engine torque for a powered turn. Standard still has the
  // full cut range on both driven wheels and Off always bypasses this valve.
  const cut = clamp((drivingSlip - targetSlip) * 3, 0, 0.72) * (1 - 0.75 * powerOversteer);
  return previousCut + (cut - previousCut) * 0.5;
}

export function stabilityBrakeRequest(mode, {
  kinematicSteer, speed, lateralSpeed, groundSpeed, yawRate, rearArm, lateralCapacity, mass, gear, handbrake, powerOversteer,
}) {
  if (mode === 'off' || gear <= 0 || handbrake >= 1) return 0;
  const rearSlip = Math.atan2(lateralSpeed + rearArm * yawRate, Math.max(0.4, Math.abs(speed)));
  const yawLimit = lateralCapacity / (mass * Math.max(4, groundSpeed));
  const desiredYaw = clamp((speed * Math.tan(kinematicSteer)) / WHEELBASE, -yawLimit, yawLimit);
  const excessYaw = Math.max(
    0,
    Math.abs(yawRate) - Math.max(0, Math.sign(yawRate) * desiredYaw) - 0.12,
  );
  // Use rear-axle slip: a body at normal cornering yaw has geometric side
  // velocity at its centre even when the rear tyres roll without sliding.
  const tailOut = clamp((-Math.sign(rearSlip) * yawRate) / 0.3, 0, 1);
  const sideSlipCorrection = Math.sign(rearSlip) * Math.max(0, Math.abs(rearSlip) - 0.07) * tailOut;
  const counterDemand = clamp((kinematicSteer * Math.sign(rearSlip)) / MAX_STEER, 0, 1);
  // Release the assisting brake as the driver countersteers, reserving the
  // front tyre force budget for the requested lateral correction.
  return clamp(0.75 * sideSlipCorrection - 0.55 * Math.sign(yawRate) * excessYaw, -0.28, 0.28) *
    (1 - 0.75 * counterDemand) *
    clamp((groundSpeed - 7) / 8, 0, 1) *
    (1 - handbrake) *
    (mode === 'sport' ? 1 - 0.8 * powerOversteer : 1);
}
