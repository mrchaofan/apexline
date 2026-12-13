import assert from 'node:assert/strict';
import test from 'node:test';
import { camberGrip, combinedTireForce, lateralDemand, longitudinalCapacity } from '../src/tire-forces.js';
import { VEHICLE_SPEC } from '../src/vehicle-spec.js';

test('the loaded shoulder progressively loses cornering capacity on either side', () => {
  for (const axle of [VEHICLE_SPEC.front, VEHICLE_SPEC.rear]) {
    let previous = 1;
    for (let degrees = 0; degrees <= 70; degrees++) {
      const inclination = Math.sin(degrees * Math.PI / 180);
      const grip = camberGrip(inclination, axle);
      assert.equal(grip, camberGrip(-inclination, axle));
      if (degrees <= 4) assert.equal(grip, 1);
      else assert.ok(grip > 0 && grip < previous);
      previous = grip;
    }
  }
});

test('cornering stiffness grows more slowly than wheel load and joins the cornering curve continuously', () => {
  const { mass, frontWeightShare } = VEHICLE_SPEC;
  for (const rear of [false, true]) {
    const reference = mass * 9.81 * (rear ? 1 - frontWeightShare : frontWeightShare) / 2;
    function force(ratio, degrees) {
      const angle = degrees * Math.PI / 180;
      const load = ratio * reference;
      const limit = 1.4 * load;
      const contact = { load, longitudinal: 50, lateral: 50 * Math.tan(angle), lateralLimit: limit };
      // Measure the settled tyre, with relaxation already at the imposed angle.
      return -lateralDemand({ lateralSlip: angle }, contact, 50, rear, mass, 1 / 120).force;
    }
    const small = .01;
    assert.ok(force(1.6, small) > force(1, small));
    assert.ok(force(1.6, small) < 1.35 * force(1, small));
    for (const ratio of [.2, .7, 1, 1.6, 2.5]) {
      let previous = 0;
      for (let i = 1; i <= 200; i++) {
        const next = force(ratio, i / 100);
        assert.ok(next > previous, 'increasing slip must increase force through the stiffness transition');
        previous = next;
      }
      for (const knot of [.8, 1.5]) {
        const left = force(ratio, knot) - force(ratio, knot - small / 100);
        const right = force(ratio, knot + small / 100) - force(ratio, knot);
        assert.ok(Math.abs(left - right) < .003 * Math.max(left, right));
      }
    }
  }
});

test('combined braking and cornering share the grip available at each wheel load', () => {
  const referenceLoad = 3200;
  const mu = 1.31;
  const nominal = longitudinalCapacity(referenceLoad, referenceLoad, mu);
  const loaded = longitudinalCapacity(2 * referenceLoad, referenceLoad, mu);
  assert.ok(loaded > nominal && loaded < 2 * nominal);
  for (const limit of [nominal, loaded]) {
    for (const lateralLimit of [0.95 * limit, 1.085 * limit]) {
      for (const slip of [-1, -0.6, -0.1, 0, 0.1, 0.6, 1.5]) {
        const { fx, fy } = combinedTireForce(3 * limit, -2 * lateralLimit, limit, lateralLimit, slip, slip * 20, 8);
        assert.ok(Math.hypot(fx / limit, fy / lateralLimit) <= 1 + 1e-12);
      }
      const hold = combinedTireForce(-limit, lateralLimit, limit, lateralLimit, -0.1, -2, -4);
      const coast = combinedTireForce(0, lateralLimit, limit, lateralLimit, 0, 0, -4);
      assert.ok(hold.fx < 0 && hold.fy > 0 && coast.fy > hold.fy);
    }
  }
});

test('a fully locked tyre opposes ground velocity at any steering angle', () => {
  const limit = 4200;
  for (const speed of [-18, 18]) {
    for (const steer of [-0.60, -0.23, 0, 0.23, 0.60]) {
      const cos = Math.cos(steer), sin = Math.sin(steer);
      const longitudinal = speed * cos, lateral = -speed * sin;
      // A locked wheel has zero circumferential speed. Its longitudinal slip
      // ratio is ±1, even when the driver has turned it away from the heading.
      const { fx, fy } = combinedTireForce(
        -limit * Math.sign(speed), -limit * Math.sign(lateral), limit, limit * 1.085,
        -Math.sign(longitudinal), -longitudinal, lateral,
      );
      const forceAlongTravelAxis = fx * cos - fy * sin;
      const forceAcrossTravelAxis = fx * sin + fy * cos;
      assert.ok(forceAlongTravelAxis * speed < 0);
      assert.ok(Math.abs(forceAcrossTravelAxis) < 1e-9);
      assert.ok(Math.abs(Math.hypot(fx, fy) - 0.82 * limit) < 1e-9);
    }
  }
});
