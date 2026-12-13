import assert from 'node:assert/strict';
import test from 'node:test';
import { solveWheelContact, WHEEL_INERTIA } from '../src/wheel-contact.js';

const dt = 1 / 120;
const unloaded = { driveTorque: 0, brakeTorque: 0, staticForce: null, mass: 1405, groundSpeed: 0, rear: true };
const wheelAt = omega => ({ radius: 0.341, omega, spin: 0, lateralSlip: 0 });

test('a free wheel conserves angular momentum in air and responds only to applied torques', () => {
  for (const sign of [-1, 1]) {
    const wheel = wheelAt(25 * sign);
    for (let i = 0; i < 120; i++) solveWheelContact(wheel, null, unloaded, dt);
    assert.equal(wheel.omega, 25 * sign);
    assert.equal(wheel.tractionForce, 0);
    assert.equal(wheel.lateralForce, 0);
    solveWheelContact(wheel, null, { ...unloaded, driveTorque: sign * 310 }, dt);
    assert.equal(wheel.omega, sign * (25 + 310 * dt / WHEEL_INERTIA));
    solveWheelContact(wheel, null, { ...unloaded, brakeTorque: 10000 }, dt);
    assert.equal(Math.abs(wheel.omega), 0);
  }
});

test('road reaction consumes shaft torque and combined tyre forces remain inside the grip ellipse', () => {
  const contact = { longitudinal: 18, lateral: -2, load: 3500, forceLimit: 4100, lateralLimit: 4350,
    rollingResistance: 0.012 };
  for (const torque of [-650, 0, 650]) {
    const wheel = wheelAt(contact.longitudinal / 0.341), initial = wheel.omega;
    solveWheelContact(wheel, contact, { ...unloaded, driveTorque: torque, groundSpeed: 18 }, dt);
    const angularImpulse = (torque - wheel.tractionForce * wheel.radius -
      contact.load * wheel.radius * contact.rollingResistance) * dt;
    assert.ok(Math.abs((wheel.omega - initial) * WHEEL_INERTIA - angularImpulse) < 1e-10);
    assert.ok(wheel.lateralForce > 0);
    assert.ok(Math.hypot(wheel.tractionForce / contact.forceLimit, wheel.lateralForce / contact.lateralLimit) <= 1);
  }
});

test('a clamped wheel skids against the road at walking speed and rolls again when released', () => {
  for (const direction of [-1, 1]) {
    const wheel = wheelAt(0);
    const contact = { longitudinal: direction, lateral: 0, load: 3500, forceLimit: 4100,
      lateralLimit: 4350, rollingResistance: 0 };
    const locked = { ...unloaded, brakeTorque: 2400, groundSpeed: 1 };
    solveWheelContact(wheel, contact, locked, dt);
    assert.equal(Math.abs(wheel.omega), 0);
    assert.ok(-direction * wheel.tractionForce > 0.80 * contact.forceLimit);
    assert.ok(-direction * wheel.tractionForce <= contact.forceLimit);

    // Four equal patches cannot reverse the remaining translational momentum.
    contact.longitudinal = direction * 0.002;
    solveWheelContact(wheel, contact, locked, dt);
    assert.ok(direction * (contact.longitudinal + 4 * wheel.tractionForce * dt / locked.mass) >= -1e-10);
    contact.longitudinal = direction;
    solveWheelContact(wheel, contact, { ...locked, brakeTorque: 20 }, dt);
    assert.ok(direction * wheel.omega > 0);
  }
});
