import { combinedTireForce, lateralDemand } from './tire-forces.js';

export const WHEEL_INERTIA = 1.55; // kg m², estimated complete wheel and tyre
const clamp = (value, lo, hi) => Math.max(lo, Math.min(hi, value));
const opposeRotation = (omega, impulse) => Math.sign(omega) * Math.max(0, Math.abs(omega) - impulse);

// Forces and velocities are in the wheel's road-tangent frame (N, m/s).
// Axle torque is signed. The applied brake torque is a positive magnitude,
// and can stop a wheel without reversing its rotation.
export function solveWheelContact(wheel, contact, { driveTorque, brakeTorque, staticForce, staticSideForce, mass, groundSpeed, rear }, dt) {
  const oldOmega = wheel.omega, radius = wheel.radius;
  const grounded = Boolean(contact && contact.load > 1);
  wheel.grounded = grounded;
  let fx = 0, fy = 0;
  let opposingTorque = brakeTorque;
  if (grounded) {
    const { load, longitudinal, lateral, forceLimit, lateralLimit, rollingResistance } = contact;
    wheel.normalLoad = load;
    opposingTorque += load * radius * rollingResistance;
    const incomingOmega = oldOmega + driveTorque * dt / WHEEL_INERTIA;
    const brakeDelta = opposingTorque * dt / WHEEL_INERTIA;
    let freeOmega = opposeRotation(incomingOmega, brakeDelta);
    const referenceSpeed = Math.max(2.8, Math.abs(longitudinal));
    const slipVelocity = oldOmega * radius - longitudinal;
    const slipRatio = slipVelocity / referenceSpeed;
    const side = lateralDemand(wheel, contact, groundSpeed, rear, mass, dt);
    // Solve longitudinal compliance implicitly with the wheel and chassis
    // inertias coupled, including as the slip speed approaches zero.
    const stiffness = 16 * load / referenceSpeed;
    // If the caliper can hold the wheel still, the patch only decelerates
    // the chassis. Test the tire reaction against the brake's remaining impulse.
    let held = false;
    if (brakeTorque > 0 && freeOmega === 0 && staticForce == null) {
      const heldDemand = -stiffness * longitudinal / (1 + stiffness * dt * 2 / mass);
      const lockSlip = oldOmega === 0 ? 1 : slipRatio;
      ({ fx, fy } = combinedTireForce(heldDemand, side.force, forceLimit, lateralLimit,
        lockSlip, slipVelocity, lateral));
      // Four contact patches share the chassis. Coulomb friction may use up
      // the remaining slip impulse at rest but cannot reverse the skid.
      const slipSpeed = Math.hypot(longitudinal, lateral);
      const force = Math.hypot(fx, fy);
      if (oldOmega === 0 && force > 0) {
        const scale = Math.min(1, (mass / 4) * slipSpeed / (dt * force));
        fx *= scale;
        fy *= scale;
      }
      const reactionOmega = incomingOmega - fx * radius * dt / WHEEL_INERTIA;
      held = Math.abs(reactionOmega) <= brakeDelta;
      freeOmega = incomingOmega - Math.sign(reactionOmega) * brakeDelta;
    }
    if (!held) {
      const response = 1 + stiffness * dt * (radius * radius / WHEEL_INERTIA + 2 / mass);
      const demand = staticForce == null ? stiffness * (freeOmega * radius - longitudinal) / response :
        clamp(staticForce, -opposingTorque / radius, opposingTorque / radius);
      ({ fx, fy } = combinedTireForce(demand, staticSideForce ?? side.force, forceLimit, lateralLimit,
        slipRatio, slipVelocity, lateral));
    }
    wheel.slip = Math.max(Math.abs(slipRatio), Math.abs(side.angle));
  } else {
    wheel.normalLoad = wheel.lateralSlip = wheel.slip = 0;
  }
  // Apply the road's equal and opposite angular impulse before the brake.
  // With no contact, brake or shaft torque a wheel conserves angular momentum.
  const omegaBeforeBrake = oldOmega + (driveTorque - fx * radius) * dt / WHEEL_INERTIA;
  wheel.omega = opposeRotation(omegaBeforeBrake, opposingTorque * dt / WHEEL_INERTIA);
  wheel.externalTorque = (wheel.omega - oldOmega) * WHEEL_INERTIA / dt - driveTorque;
  wheel.spin = (wheel.spin + wheel.omega * dt) % (2 * Math.PI);
  wheel.tractionForce = fx;
  wheel.lateralForce = fy;
  wheel.slipSpeed = grounded ? wheel.omega * radius - contact.longitudinal : 0;
  wheel.longitudinalSlip = grounded ? wheel.slipSpeed / Math.max(2.8, Math.abs(contact.longitudinal)) : 0;
}
