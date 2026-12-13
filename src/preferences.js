import { DEFAULT_PAD_SENSITIVITY } from './steering-response.js';

const modes = ['off', 'sport', 'standard'];
const toggles = ['muted', 'absEnabled', 'driftRecoveryAssist', 'showInstruments', 'vibration'];
const choices = {
  tractionMode: modes, stabilityMode: modes, camera: [0, 1, 2],
  keyboardSteering: ['tap', 'direct'], quality: ['high', 'standard'],
};
// Store ratios in preferences; the menu adjusts them in percentage points.
export const ranges = {
  volume: [0, 1, .05], deadZone: [0, .25, .01],
  padSensitivity: [.25, 1, .05],
  steeringEnd: [.80, 1, .01], triggerDeadZone: [0, .10, .01],
};
const clamp = (value, lo, hi) => Math.min(hi, Math.max(lo, value));

export function loadPreferences() {
  const prefs = { muted: false, volume: 0.55, camera: 0, quality: 'high', deadZone: 0.10,
    padSensitivity: DEFAULT_PAD_SENSITIVITY, steeringEnd: 1, triggerDeadZone: .02, vibration: true,
    showInstruments: true, keyboardSteering: 'tap', driftRecoveryAssist: true,
    tractionMode: 'off', stabilityMode: 'off', absEnabled: true };
  try {
    const saved = JSON.parse(localStorage.getItem('apexline.preferences')) || {};
    for (const [key, list] of Object.entries(choices)) {
      const value = (key === 'tractionMode' || key === 'stabilityMode') ? saved.driverAssists?.[key] : saved[key];
      if (list.includes(value)) prefs[key] = value;
    }
    for (const key of toggles) {
      if (typeof saved[key] === 'boolean') prefs[key] = saved[key];
    }
    for (const [key, [lo, hi]] of Object.entries(ranges)) {
      if (Number.isFinite(saved[key])) prefs[key] = clamp(saved[key], lo, hi);
    }
  } catch { /* Storage may be disabled. */ }
  return prefs;
}

export function adjustSetting(prefs, key, direction) {
  if (choices[key]) {
    const list = choices[key];
    prefs[key] = list[(list.indexOf(prefs[key]) + direction + list.length) % list.length];
  } else if (ranges[key]) {
    const [lo, hi, step] = ranges[key];
    prefs[key] = clamp(Math.round(100 * (prefs[key] + direction * step)) / 100, lo, hi);
  } else if (toggles.includes(key)) {
    prefs[key] = !prefs[key];
  } else return;
  try {
    const { tractionMode, stabilityMode, ...settings } = prefs;
    localStorage.setItem('apexline.preferences', JSON.stringify({
      ...settings, driverAssists: { tractionMode, stabilityMode },
    }));
  } catch { /* The new settings still apply in memory. */ }
}
