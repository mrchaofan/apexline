import { closedThrottleDragTorque, practiceTorque, VEHICLE_SPEC } from './vehicle-spec.js';

const clamp01 = n => Math.min(1, Math.max(0, n));
export const VOICE_RPM = 6000;

// The RS Clubsport uses the naturally aspirated 4.0 from the 911 GT3 Cup.
// Generate the exhaust and induction excitations over the same 720° crank
// cycles. The pulse shapes and acoustic path lengths are sound design values.
// https://newsroom.porsche.com/en/2021/products/porsche-718-cayman-gt4-rs-clubsport-la-auto-show-26461.html
export function caymanPulseTrain(sampleRate) {
  const cycles = 32;
  const length = Math.round(sampleRate * cycles * 120 / VOICE_RPM);
  const exhaust = new Float32Array(length);
  const induction = new Float32Array(length);
  const spacing = length / (cycles * 6);
  const bankStrength = [1.00, .82, .96, .86, 1.02, .84];
  let seed = 718;
  function variation() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296 - .5;
  }
  // A blowdown front with a finite rise and an exponentially decaying tail.
  function pulse(age, rise, decay) {
    return age <= 0 ? 0 : (1 - Math.exp(-age / rise)) * Math.exp(-age / decay);
  }
  for (let firing = 0; firing < cycles * 6; firing++) {
    const strength = bankStrength[firing % 6] * (1 + .13 * variation());
    const onset = Math.round((firing + .012 * variation()) * spacing);
    // Relative to one 120° firing interval. The intake-valve closure of the
    // same cylinder follows its exhaust opening later in the cycle.
    const intakeOnset = Math.round(onset + 3.1 * spacing);
    for (let i = 0; i < 2 * spacing; i++) {
      const age = i / spacing;
      const tail = Math.min(1, (2 - age) * 4);
      const pressure = pulse(age, .024, .24) - .39 * pulse(age - .22, .052, .34);
      const draw = pulse(age, .15, .38) - .91 * pulse(age - .45, .014, .16);
      exhaust[(onset + i + length) % length] += tail * strength * pressure;
      induction[(intakeOnset + i) % length] += tail * strength * draw;
    }
  }
  return { exhaust, induction };
}

export function caymanEngineState(state) {
  const rpm = Math.min(VEHICLE_SPEC.redlineRpm, Math.max(600, state.rpm || 1050));
  const rev = clamp01((rpm - 1050) / (VEHICLE_SPEC.redlineRpm - 1050));
  const drag = closedThrottleDragTorque(rpm);
  // Net crank torque includes the closed-throttle losses. Undo that part of
  // the driveline equation to hear PDK blips, torque cuts and free revs.
  const load = Number.isFinite(state.engineTorque)
    ? clamp01((state.engineTorque + drag) / (practiceTorque(rpm) + drag))
    : clamp01(state.throttle || 0);
  return { rpm, rev, load };
}
