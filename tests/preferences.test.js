import assert from 'node:assert/strict';
import test from 'node:test';
import { adjustSetting, loadPreferences } from '../src/preferences.js';

const key = 'apexline.preferences';

function mockStorage(t, initial = {}) {
  const store = new Map([[key, JSON.stringify(initial)]]);
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: id => store.get(id), setItem: (id, value) => store.set(id, value),
  } });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else delete globalThis.localStorage;
  });
  return store;
}

test('old controller presets retire without losing calibration or other settings', t => {
  const store = mockStorage(t, {
    padLayout: 'nfs', padSteering: 'precision', keyboardSteering: 'direct',
    deadZone: .07, steeringEnd: .93, triggerDeadZone: .04, vibration: false,
    driverAssists: { tractionMode: 'sport', stabilityMode: 'standard' },
  });
  const prefs = loadPreferences();
  assert.equal('padLayout' in prefs, false);
  assert.equal('padSteering' in prefs, false);
  assert.equal(prefs.padSensitivity, .50);
  assert.equal(prefs.deadZone, .07);
  assert.equal(prefs.steeringEnd, .93);
  assert.equal(prefs.triggerDeadZone, .04);
  assert.equal(prefs.vibration, false);
  adjustSetting(prefs, 'deadZone', 1);
  adjustSetting(prefs, 'padSensitivity', -1);
  const saved = JSON.parse(store.get(key));
  assert.equal(saved.deadZone, .08);
  assert.equal(saved.padSensitivity, .45);
  assert.equal(saved.keyboardSteering, 'direct');
  assert.deepEqual(saved.driverAssists, { tractionMode: 'sport', stabilityMode: 'standard' });
  assert.equal('padLayout' in saved, false);
  assert.equal('padSteering' in saved, false);
  assert.deepEqual(loadPreferences(), prefs);
});

test('controller sensitivity changes in five-point steps between 25% and 100%', t => {
  mockStorage(t);
  const prefs = loadPreferences();
  for (let step = 1; step <= 7; step++) {
    adjustSetting(prefs, 'padSensitivity', -1);
    assert.equal(prefs.padSensitivity, Math.max(25, 50 - 5 * step) / 100);
  }
  for (let step = 1; step <= 16; step++) {
    adjustSetting(prefs, 'padSensitivity', 1);
    assert.equal(prefs.padSensitivity, Math.min(100, 25 + 5 * step) / 100);
  }
  assert.equal(prefs.keyboardSteering, 'tap');
  assert.equal(prefs.steeringEnd, 1);
});

test('drift recovery defaults on for existing drivers and remembers either selection', t => {
  const store = mockStorage(t, { driverAssists: { tractionMode: 'sport', stabilityMode: 'off' } });
  let prefs = loadPreferences();
  assert.equal(prefs.driftRecoveryAssist, true);
  for (const [direction, enabled] of [[-1, false], [1, true]]) {
    adjustSetting(prefs, 'driftRecoveryAssist', direction);
    assert.equal(prefs.driftRecoveryAssist, enabled);
    prefs = loadPreferences();
    assert.equal(prefs.driftRecoveryAssist, enabled);
    assert.equal(prefs.absEnabled, true);
    assert.deepEqual(JSON.parse(store.get(key)).driverAssists, { tractionMode: 'sport', stabilityMode: 'off' });
  }
});
