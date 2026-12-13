import { VEHICLE_SPEC } from './vehicle-spec.js';

// Short, renewable effects expire on their own if the browser stops polling.
const DURATION_MS = 85;
const INTERVAL_MS = 72;
const unit = value => Math.max(0, Math.min(1, value));
const referenceLoad = VEHICLE_SPEC.mass * 9.81 / 4;

function feedbackFor(state) {
  let kerb = 0, rearSlip = 0, abs = 0;
  for (const [i, wheel] of state.wheels.entries()) {
    if (!wheel.grounded || wheel.normalLoad <= 1) continue;
    const load = unit(wheel.normalLoad / referenceLoad);
    kerb = Math.max(kerb, (wheel.kerbCoverage || 0) * load);
    if (state.brake > 0 && wheel.absActive) {
      abs = Math.max(abs, load * (0.28 + 0.72 * unit(state.brake - wheel.absPressure)));
    }
    if (i < 2) continue;
    const spinning = unit((Math.abs(wheel.longitudinalSlip) - 0.15) / 0.65) *
      unit(Math.abs(wheel.slipSpeed) / 3);
    const sliding = unit((Math.abs(wheel.lateralSlip) - 0.18) / 0.30);
    rearSlip = Math.max(rearSlip, load * Math.max(spinning, sliding));
  }
  const motion = unit(state.speedKph / 28);
  const impact = unit(((state.impact || 0) - 0.035) / 0.70);
  return {
    strong: Math.max(0.54 * impact, 0.16 * rearSlip * motion, 0.08 * kerb * motion),
    weak: Math.max(0.22 * impact, 0.26 * kerb * motion, 0.21 * abs, 0.13 * rearSlip * motion),
    impact,
  };
}

function findOutput(pad, skipDual) {
  const candidates = [pad.vibrationActuator, ...Array.from(pad.hapticActuators ?? [])].filter(Boolean);
  const dual = !skipDual && candidates.find(a => typeof a.playEffect === 'function' &&
    (!a.effects || a.type === 'dual-rumble' || Array.from(a.effects).includes('dual-rumble')));
  if (dual) return { actuator: dual, dual: true };
  const single = candidates.find(a => typeof a.pulse === 'function');
  return single ? { actuator: single, dual: false } : null;
}

export function createGamepadFeedback(host = window) {
  let device, playing, nextAt = 0, sequence = 0, priorImpact = 0;
  let blurred = host.document?.hasFocus?.() === false, disposed = false;

  function stop() {
    sequence++;
    priorImpact = 0;
    if (!playing) return;
    const { actuator, dual } = playing;
    playing = null;
    try {
      let result;
      if (typeof actuator.reset === 'function') result = actuator.reset();
      else if (dual) result = actuator.playEffect('dual-rumble',
        { startDelay: 0, duration: 0, strongMagnitude: 0, weakMagnitude: 0 });
      else result = actuator.pulse(0, 0);
      Promise.resolve(result).catch(() => {});
    } catch { /* The device may have been unplugged. */ }
  }

  function update(state, status, enabled = true, now = host.performance.now()) {
    if (disposed || blurred || host.document?.hidden || !enabled || status?.source !== 'gamepad' ||
        !status.gamepadConnected || !state?.wheels || state.autoHold || state.speedKph < 1) {
      stop();
      return;
    }
    let pad;
    try {
      pad = Array.from(host.navigator.getGamepads()).find(p => p && p.connected !== false &&
        p.index === status.gamepadIndex && p.id === status.gamepadName);
    } catch { /* Some browsers restrict access to the Gamepad API. */ }
    if (!pad) { stop(); return; }
    if (!device || device.index !== pad.index || device.id !== pad.id) {
      stop();
      nextAt = 0;
      device = { index: pad.index, id: pad.id, skipDual: false, retryAt: 0 };
    }
    const { strong, weak, impact } = feedbackFor(state);
    if (Math.max(strong, weak) < 0.025) { stop(); return; }
    // Let a new collision preempt an ordinary road texture pulse.
    const hit = impact > priorImpact + 0.22;
    priorImpact = impact;
    if ((!hit && now < nextAt) || now < device.retryAt) return;
    nextAt = now + INTERVAL_MS;
    const output = findOutput(pad, device.skipDual);
    if (!output) return;
    const ticket = ++sequence;
    const fail = error => {
      if (ticket !== sequence) return;
      if (error?.name === 'NotSupportedError' && output.dual) device.skipDual = true;
      else device.retryAt = now + 1000;
    };
    playing = output;
    try {
      const duration = DURATION_MS;
      const effect = output.dual
        ? output.actuator.playEffect('dual-rumble', { duration, startDelay: 0, strongMagnitude: strong, weakMagnitude: weak })
        : output.actuator.pulse(Math.max(strong, weak), duration);
      Promise.resolve(effect).then(result => {
        if (result === 'not-supported') fail({ name: 'NotSupportedError' });
        else if (result === false) fail();
      }, fail);
    } catch (error) { fail(error); }
  }

  function onBlur() { blurred = true; stop(); }
  function onFocus() { blurred = false; }
  function onVisibility() { if (host.document.hidden) stop(); }
  function onDisconnect(event) {
    if (device && event.gamepad?.index === device.index) {
      stop();
      device = null;
    }
  }
  host.addEventListener('blur', onBlur);
  host.addEventListener('focus', onFocus);
  host.addEventListener('gamepaddisconnected', onDisconnect);
  host.document?.addEventListener('visibilitychange', onVisibility);
  return {
    update, stop,
    dispose() {
      disposed = true;
      stop();
      host.removeEventListener('blur', onBlur);
      host.removeEventListener('focus', onFocus);
      host.removeEventListener('gamepaddisconnected', onDisconnect);
      host.document?.removeEventListener('visibilitychange', onVisibility);
    },
  };
}
