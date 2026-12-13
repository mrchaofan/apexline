import test from 'node:test';
import assert from 'node:assert/strict';
import { createStrut, strutContact, transferAntiRoll } from '../src/suspension.js';

test('a road normal supports the same spring and damper work on a tilted strut', () => {
  const corner = createStrut(350, 0.6, 0.325, 9.81);
  const compression = 0.045;
  for (const alignment of [1, 0.98, 0.9]) {
    for (const rate of [0, -0.12, 0.12]) {
      const travel = corner.restLength - compression;
      const contact = strutContact(corner, travel + 0.325 / alignment, 0.325, alignment, rate * alignment);
      const force = corner.springRate * compression - corner.criticalDamping * rate * (rate < 0 ? 0.78 : 0.92);
      assert.ok(Math.abs(contact.travel - travel) < 1e-10);
      assert.ok(Math.abs(contact.load * alignment - force) < 1e-8);
    }
  }
});

test('the anti-roll bar transfers strut load without lifting a tyre in tension', () => {
  for (const rate of [12000, 300000]) {
    const inside = { alignment: 0.97, compression: 0.02, load: 2000 };
    const outside = { alignment: 0.94, compression: 0.09, load: 4700 };
    const axialForce = inside.load * inside.alignment + outside.load * outside.alignment;
    transferAntiRoll(inside, outside, rate);
    assert.ok(inside.load >= 0 && inside.load < 2000 && outside.load > 4700);
    assert.ok(Math.abs(inside.load * inside.alignment + outside.load * outside.alignment - axialForce) < 1e-8);
  }
});

test('fast kerb strokes continue building damper force past the relief valve', () => {
  const corner = createStrut(350, 0.6, 0.325, 9.81);
  const impactLoad = speed => strutContact(corner, 0.6, 0.325, 1, -speed).load;
  const lowSlope = (impactLoad(0.35) - impactLoad(0)) / 0.35;
  const highSlope = (impactLoad(2) - impactLoad(0.35)) / 1.65;
  assert.ok(lowSlope > 0 && highSlope > 0 && highSlope < lowSlope / 4);
});
