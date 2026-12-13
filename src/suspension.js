// Effective wheel rates and damping are calibrated at the wheel. A published
// coil rate alone does not specify the suspension's installation ratio.
export function createStrut(cornerMass, rideReach, tireRadius, gravity) {
  const frequency = 2 * Math.PI * 2.05;
  const springRate = cornerMass * frequency ** 2;
  return {
    restLength: rideReach - tireRadius + cornerMass * gravity / springRate,
    springRate, criticalDamping: 2 * cornerMass * frequency,
  };
}

// The suspension moves along the chassis strut, while the road can only
// support the tyre along its local normal. Equate work along these two axes.
export function strutContact(strut, range, radius, alignment, normalVelocity) {
  const travel = range - radius / alignment;
  if (travel > strut.restLength + 0.045) return null;
  const compression = strut.restLength - travel;
  const extensionSpeed = normalVelocity / alignment;
  const damping = strut.criticalDamping * (extensionSpeed < 0 ? 0.78 : 0.92);
  // A digressive damper's relief valve opens on fast wheel strokes. Retain
  // low-speed body control while allowing a kerb strike to use suspension travel.
  // Knee speed (m/s at the wheel) and high-speed slope are setup estimates.
  const strokeSpeed = Math.abs(extensionSpeed);
  const damperSpeed = Math.sign(extensionSpeed) *
    (Math.min(strokeSpeed, 0.35) + 0.16 * Math.max(0, strokeSpeed - 0.35));
  const strutForce = Math.max(0, strut.springRate * compression - damping * damperSpeed);
  return { travel, compression, alignment, load: strutForce / alignment };
}

export function transferAntiRoll(left, right, rate) {
  if (!left || !right) return;
  const requested = rate * (left.compression - right.compression);
  // Equal and opposite strut forces, bounded by the load on the unloading
  // wheel. With different road normals the two normal-force increments differ.
  const transfer = Math.max(-left.load * left.alignment, Math.min(right.load * right.alignment, requested));
  left.load += transfer / left.alignment;
  right.load -= transfer / right.alignment;
}
