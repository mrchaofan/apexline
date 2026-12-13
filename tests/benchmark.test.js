import test from 'node:test';
import assert from 'node:assert/strict';
import { createMeasurement } from '../test-support/spa-benchmark-measurement.js';

const state = (distance, speedKph) => ({ distance, speedKph, brake: 0, throttle: 0.3 });
function patch(overrides = {}) {
  return { bodyMargin: 1, impact: 0, recovery: 0,
    wheels: Array.from({ length: 4 }, () => ({ margin: 1, load: 1000, grounded: true,
      kerb: 0, grass: 0, paint: 0 })), ...overrides };
}

test('sector gates interpolate speeds and judge the unrounded measured speed floor', () => {
  const sector = createMeasurement(10, 14), surface = () => patch();
  sector.observe(state(9, 64), state(11, 62), 9, 11, 0, surface);
  sector.observe(state(11, 62), state(13, 61.9996), 11, 13, 1 / 120, surface);
  sector.observe(state(13, 61.9996), state(15, 66.0004), 13, 15, 2 / 120, surface);
  const result = sector.report(62, 62);
  assert.equal(result.entryKph, 63);
  assert.equal(result.exitKph, 64);
  assert.equal(result.minimumKph, 62);
  assert.equal(result.minimumStationM, 13);
  assert.equal(result.meetsRequestedMinimum, false);
  assert.equal(result.asphaltAndBodyInside, true);
  assert.equal(result.asphaltPass, false);
});

test('a loaded tyre on an available kerb and one on painted runoff have different outcomes', () => {
  for (const [surface, kerbPass] of [['kerb', true], ['paint', false]]) {
    const sector = createMeasurement(10, 11), contact = patch({ bodyMargin: -0.05 });
    contact.wheels[0][surface] = 0.02;
    sector.observe(state(9, 70), state(12, 70), 9, 12, 0, () => contact);
    const result = sector.report(60, 60);
    assert.equal(result.asphaltPass, false);
    assert.equal(result.kerbPass, kerbPass);
    assert.equal(result.wheels.frontLeft.minimumLoadN, 1000);
  }
});

test('approach tolerance cannot waive the minimum, contact requirements or an unfinished sector', () => {
  const sector = createMeasurement(10, 12), surface = () => patch();
  sector.observe(state(9, 66), state(11, 66), 9, 11, 0, surface);
  assert.equal(sector.report(65, 65).asphaltPass, false);
  sector.observe(state(11, 66), state(13, 66), 11, 13, 1 / 120, surface);
  const options = { mode: 'hold', approachMaxError: 1, approachValid: true };
  assert.equal(sector.report(67, 67, options).steadyWithin3Kph, true);
  assert.equal(sector.report(67, 67, options).asphaltPass, false);
  assert.equal(sector.report(65, 65, { ...options, approachValid: false }).asphaltPass, false);
  assert.equal(sector.report(65, 65, options).asphaltPass, true);
  const gates = { ...options, entryReference: 67, exitReference: 64 };
  assert.equal(sector.report(65, 65, gates).meetsAllThreeOnboardSpeeds, false);
  const failedApproach = { ...gates, entryReference: 66, approachAsphalt: false, approachKerb: true };
  const result = sector.report(65, 65, failedApproach);
  assert.equal(result.meetsAllThreeOnboardSpeeds, true);
  assert.equal(result.allThreeOnboardSpeedsOnAsphalt, false);
  assert.equal(result.asphaltPass, false);
  assert.equal(result.kerbPass, true);
});
