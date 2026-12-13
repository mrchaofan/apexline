import {
  countersteerDemand, createSteeringRack, DEFAULT_PAD_SENSITIVITY, STEERING_RESPONSE, steeringTarget,
} from './steering-response.js';
import { createThrottlePedal } from './gamepad-throttle.js';

const actions = {
  KeyA: 'left',
  KeyD: 'right',
  KeyW: 'gas',
  KeyS: 'brake',
  Space: 'handbrake',
};
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const released = { rawSteer: 0, steer: 0, throttle: 0, brake: 0, brakeHeld: false, handbrake: 0 };
const STICK_NOISE = 0.012;
const driveAxes = ['steer', 'throttle', 'brake', 'handbrake'];
const epsilonMs = 1e-6;

// Standard mappings guarantee that buttons 6 and 7 are the two triggers.
// Older browser shims may omit mapping entirely while supplying the standard layout.
export function supportsDrivingPad(pad) {
  if (!pad?.axes?.length || !pad.buttons || pad.buttons.length < 8 || pad.connected === false) return false;
  if (pad.mapping === 'standard') return true;
  return pad.buttons.length >= 16 &&
    (pad.mapping == null || (pad.mapping === '' && /\bstandard gamepad\b/i.test(pad.id ?? '')));
}

function scaleTravel(value, start, end = 1) {
  return clamp((value - start) / (end - start), 0, 1);
}

function stickAxis(pad, index) {
  const value = pad?.axes?.[index];
  return Number.isFinite(value) ? clamp(value, -1, 1) : 0;
}
function pedal(pad, index) {
  const button = pad.buttons[index];
  const value = typeof button === 'number' ? button : button?.value ?? Number(Boolean(button?.pressed));
  return Number.isFinite(value) ? clamp(value, 0, 1) : 0;
}
function readAxes(pad) {
  return {
    raw: stickAxis(pad, 0),
    rawBrake: pedal(pad, 6),
    rawThrottle: pedal(pad, 7),
  };
}

export function createInput(host = window) {
  const defaultSource = host.matchMedia?.('(pointer:coarse)').matches ? 'touch' : 'keyboard';
  const held = new Set(),
    pointers = new Map();
  const brakeReleases = { keyboard: 0, touch: 0 };
  let source = defaultSource;
  let active = true,
    deadZone = 0.1,
    steeringEnd = 1,
    padSensitivity = DEFAULT_PAD_SENSITIVITY,
    driftRecoveryAssist = true,
    triggerDeadZone = 0.02,
    selectedIndex = -1,
    selectedPad = null;
  let previousPads = new Map(),
    padAxis = null,
    changeId = 0,
    changedAt = null,
    changeSource = null;
  let padSession = 0, padBrakeReleases = 0;
  const padThrottle = createThrottlePedal();
  const steeringRack = createSteeringRack();
  let lastPadOutput = released;
  const now = () => host.performance?.now() ?? performance.now();
  // Unconsumed input edges are replayed at their timestamps within a physics tick.
  const pendingEvents = [];
  let applied = controls();
  let keyResponse = STEERING_RESPONSE.tap;

  function record(value) {
    const lastTime = pendingEvents.at(-1)?.time ?? 0;
    pendingEvents.push({ time: Math.max(lastTime, changedAt), value: { ...value } });
  }

  function markChange(timestamp, origin = source) {
    const sampledAt = now();
    changedAt =
      Number.isFinite(timestamp) && timestamp >= 0 && timestamp <= sampledAt ? timestamp : sampledAt;
    changeSource = origin;
    changeId++;
  }

  function clear() {
    held.clear();
    pointers.clear();
    changedAt = null;
    source = defaultSource;
    for (const pad of previousPads.values()) pad.armed = false;
    pendingEvents.length = 0;
    applied = controls();
    resetResponse();
  }
  function resetResponse() {
    padThrottle.reset();
    steeringRack.reset();
    lastPadOutput = released;
  }
  function digitalEvent(nextSource, action, down, timestamp) {
    if (source !== nextSource) {
      if (nextSource === 'keyboard') pointers.clear();
      else held.clear();
    }
    source = nextSource;
    for (const pad of previousPads.values()) pad.armed = false;
    if (!down && action === 'brake') {
      const stillHeld =
        source === 'keyboard'
          ? [...held].some((code) => actions[code] === 'brake')
          : [...pointers.values()].includes('brake');
      if (!stillHeld) brakeReleases[source]++;
    }
    markChange(timestamp);
    record(controls());
  }

  function keyDown(event) {
    if (!active || !Object.hasOwn(actions, event.code) || event.metaKey || event.ctrlKey || event.altKey)
      return;
    if (event.target?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(event.target?.tagName))
      return;
    event.preventDefault();
    // A repeat delivered after reset, blur or resume is not a new physical press.
    if (event.repeat || held.has(event.code)) return;
    held.add(event.code);
    digitalEvent('keyboard', actions[event.code], true, event.timeStamp);
  }
  function keyUp(event) {
    if (!held.delete(event.code)) return;
    event.preventDefault();
    digitalEvent('keyboard', actions[event.code], false, event.timeStamp);
  }

  function setTouch(action, down, timestamp, pointerId = action) {
    if (!active) return;
    if (down) {
      if (pointers.get(pointerId) === action) return;
      pointers.set(pointerId, action);
    } else if (!pointers.delete(pointerId)) return;
    digitalEvent('touch', action, down, timestamp);
  }

  function connectedPads() {
    try {
      return Array.from(host.navigator?.getGamepads?.() ?? []).filter(supportsDrivingPad);
    } catch {
      return [];
    }
  }

  function calibrateAxes({ raw, rawBrake, rawThrottle }, previous) {
    // A stick resting just inside the calibrated edge can jitter across it.
    // A deliberate stroke stays linear all the way back to the dead zone.
    const rest = previous?.neutralAxis;
    const restingEdge = deadZone > 0 && !previous?.stickMoving && rest !== undefined &&
      Math.abs(rest) <= deadZone && Math.abs(raw - rest) < STICK_NOISE;
    const travel = restingEdge ? 0 : scaleTravel(Math.abs(raw), deadZone, steeringEnd);
    return {
      steer: travel === 0 ? 0 : Math.sign(raw) * travel,
      throttle: scaleTravel(rawThrottle, triggerDeadZone),
      brake: scaleTravel(rawBrake, triggerDeadZone),
    };
  }

  function readPad() {
    const pads = connectedPads();
    const observedAt = now();
    const current = new Map();
    if (
      source === 'gamepad' &&
      !pads.some((p) => p.index === selectedIndex && p.id === selectedPad?.id)
    ) {
      source = defaultSource;
      markChange(undefined, 'gamepad');
    }
    const digitalHeld = held.size > 0 || pointers.size > 0;
    let candidate = null;
    for (const pad of pads) {
      const axes = readAxes(pad);
      const { raw, rawBrake, rawThrottle } = axes;
      const previous = previousPads.get(pad.index);
      const old = previous?.id === pad.id ? previous : undefined;
      // Zero dead zone preserves every active steering sample. Device
      // selection still requires an intentional movement from neutral.
      const centred = Math.abs(raw) <= (deadZone || STICK_NOISE);
      const neutralAxis = centred ? raw : old?.neutralAxis;
      const stickMoving = !centred && (old?.stickMoving ||
        (neutralAxis !== undefined && Math.abs(raw - neutralAxis) >= STICK_NOISE));
      const values = {
        ...calibrateAxes(axes, old),
        // Small trigger jitter should not count as a release and second press.
        brakeHeld: rawBrake > Math.max(triggerDeadZone, old?.values.brakeHeld ? 0.035 : 0.05),
        handbrake: pedal(pad, 0),
      };
      const triggerTravel = Math.max(rawThrottle, rawBrake);
      const neutral = centred && triggerTravel <= Math.max(0.035, triggerDeadZone) && values.handbrake < 0.1;
      const intent =
        stickMoving ||
        triggerTravel > Math.max(0.05, triggerDeadZone) ||
        values.handbrake > 0.25;
      // A resting or already-held controller cannot take over from a key/finger.
      // It must pass neutral, then receive fresh deliberate input. Once selected,
      // the axes and independent triggers are returned at their full resolution.
      const takingOver =
        active &&
        !digitalHeld &&
        old?.armed &&
        intent &&
        (source !== 'gamepad' || selectedIndex !== pad.index);
      if (takingOver && (!candidate || pad.index === selectedIndex ||
          (candidate.index !== selectedIndex && pad.index < candidate.index))) candidate = pad;
      current.set(pad.index, {
        id: pad.id,
        observedAt, reportedAt: pad.timestamp,
        ...axes, neutral,
        neutralAxis,
        stickMoving,
        values,
        armed: neutral || (!digitalHeld && old?.armed && !intent),
      });
    }
    // Read all pads first: a second player's input cannot replace a still
    // engaged steering wheel or pedal, regardless of enumeration order.
    const takeOver = candidate && (source !== 'gamepad' || current.get(selectedIndex)?.neutral);
    if (source === 'gamepad' && previousPads.get(selectedIndex)?.values.brakeHeld &&
        current.get(selectedIndex)?.values.brakeHeld === false) padBrakeReleases++;
    if (takeOver) {
      source = 'gamepad';
      selectedIndex = candidate.index;
      padSession++;
    }
    selectedPad = pads.find((p) => p.index === selectedIndex) ?? pads[0] ?? null;
    const selected = selectedPad && current.get(selectedPad.index);
    if (active && source === 'gamepad' && selected) {
      const before = previousPads.get(selectedIndex);
      if (takeOver || !before || Object.keys(selected.values).some(key => selected.values[key] !== before.values[key])) {
        // A report can locate the latest hardware state inside this render
        // frame. Device ownership and software calibration changes take
        // effect when observed. Neither can predate the outgoing controls.
        const stamp = selected.reportedAt;
        const hardwareMoved = before && (before.raw !== selected.raw || before.rawBrake !== selected.rawBrake ||
          before.rawThrottle !== selected.rawThrottle || before.values.handbrake !== selected.values.handbrake);
        const timed = !takeOver && hardwareMoved && Number.isFinite(stamp) && stamp > 0 &&
          stamp > before.observedAt && stamp <= observedAt && stamp !== before.reportedAt;
        markChange(timed ? stamp : observedAt);
      }
    }
    previousPads = current;
    padAxis = selected?.raw ?? null;
    return selected?.values;
  }

  function controls(pad) {
    const meta = { source, changedAt, changeId, changeSource, reverse: false };
    if (!active) return { ...meta, ...released };
    if (source === 'gamepad' && pad) {
      return { ...meta, rawSteer: padAxis, ...pad, padSession, brakeReleaseId: padBrakeReleases };
    }
    const commands = source === 'touch' ? [...pointers.values()] : Array.from(held, code => actions[code]);
    // A newer held direction takes priority. Releasing it exposes the previous
    // still-held direction.
    const turn = commands.findLast(action => action === 'left' || action === 'right');
    const steer = turn === 'left' ? -1 : Number(turn === 'right');
    const stop = commands.includes('brake');
    return {
      ...meta,
      rawSteer: steer,
      steer,
      throttle: Number(commands.includes('gas')),
      brake: Number(stop),
      brakeHeld: stop,
      brakeReleaseId: brakeReleases[source],
      handbrake: Number(commands.includes('handbrake')),
    };
  }

  function sample() {
    const previousChange = changeId;
    const value = controls(readPad());
    if (changeId !== previousChange) record(value);
    return value;
  }

  function changesDevice(value) {
    return value.source !== applied.source || value.padSession !== applied.padSession;
  }

  function applyEvent({ time, value }) {
    if (changesDevice(value)) resetResponse();
    if (value.source === 'gamepad') {
      padThrottle.sample(time, value.throttle);
    }
    applied = value;
  }

  // Mean of the observed switch/axis itself, including sub-tick presses
  // and the first partial tick after this controller takes over.
  function heldMean(axis, start, end, before, first, count) {
    if (count === first || end <= start) return applied[axis];
    let value = before[axis], since = start, area = 0;
    for (let i = first; i < count; i++) {
      const until = clamp(pendingEvents[i].time, since, end);
      area += value * (until - since);
      since = until;
      value = pendingEvents[i].value[axis];
    }
    return (area + value * (end - since)) / (end - start);
  }

  function sampleDeviceInterval(start, end, speedKph, before, first, count, handover, correction) {
    const result = { ...applied };
    const pad = applied.source === 'gamepad';
    if (pad || applied.source === 'keyboard') {
      const sensitivity = pad ? padSensitivity : DEFAULT_PAD_SENSITIVITY;
      const profile = pad ? STEERING_RESPONSE.gamepad : keyResponse;
      let travel = before.steer, since = start, area = 0;
      for (let i = first; i < count; i++) {
        const event = pendingEvents[i];
        if (event.value.steer === travel) continue;
        const at = clamp(event.time, since, end);
        area += steeringRack.integrate(travel, speedKph, sensitivity, at - since, correction, profile);
        travel = event.value.steer;
        since = at;
      }
      area += steeringRack.integrate(travel, speedKph, sensitivity, end - since, correction, profile);
      result.targetSteer = steeringTarget(result.steer, speedKph, sensitivity, correction);
      result.steer = end > start ? area / (end - start) : 0;
    }
    if (pad) {
      result.targetThrottle = result.throttle;
      result.targetBrake = result.brake;
      result.throttle = clamp(padThrottle.mean(start, end), 0, 1);
      result.brake = heldMean('brake', start, end, before, first, count);
      result.handbrake = heldMean('handbrake', start, end, before, first, count);
      lastPadOutput = result;
    } else if (count > first && end > start) {
      const keyboard = applied.source === 'keyboard';
      for (const axis of driveAxes) {
        if (keyboard && axis === 'steer') continue;
        // Digital pedals use their actual switch time. Touch also preserves
        // a complete sub-tick pulse and ownership changes within a tick.
        if (keyboard || handover || (count - first >= 2 && result[axis] === before[axis])) {
          result[axis] = heldMean(axis, start, end, before, first, count);
        }
      }
    }
    return result;
  }

  function sampleStep(startMs, endMs, speedKph = 0, motion) {
    const correction = driftRecoveryAssist ? countersteerDemand(motion) : 0;
    // A shared physics boundary reconstructed from different render frames
    // may differ by a few floating-point ulps.
    let count = 0;
    while (count < pendingEvents.length && pendingEvents[count].time < startMs - epsilonMs) {
      applyEvent(pendingEvents[count++]);
    }
    let before = applied, first = count, since = startMs;
    let area;
    while (count < pendingEvents.length && pendingEvents[count].time < endMs - epsilonMs) {
      const event = pendingEvents[count];
      if (changesDevice(event.value)) {
        const boundary = event.time <= since + epsilonMs ? since : event.time;
        if (boundary > since) {
          // Finish this owner's actual driving time before clearing its filters.
          const old = sampleDeviceInterval(since, boundary, speedKph, before, first, count, true, correction);
          area ??= { steer: 0, throttle: 0, brake: 0, handbrake: 0 };
          for (const axis of driveAxes) area[axis] += old[axis] * (boundary - since);
        }
        since = boundary;
        first = count;
        before = released;
      }
      applyEvent(event);
      count++;
    }
    const result = sampleDeviceInterval(since, endMs, speedKph, before, first, count, Boolean(area), correction);
    if (area) {
      for (const axis of driveAxes) {
        result[axis] = (area[axis] + result[axis] * (endMs - since)) / (endMs - startMs);
      }
    }
    if (count) pendingEvents.splice(0, count);
    return result;
  }

  function visibilityChange() {
    if (host.document.hidden) clear();
  }
  function disconnect(event) {
    const pad = event.gamepad;
    if (!pad || previousPads.get(pad.index)?.id !== pad.id) return;
    previousPads.delete(pad.index);
    if (selectedPad?.index !== pad.index) return;
    selectedPad = null;
    padAxis = null;
    selectedIndex = -1;
    if (source === 'gamepad') {
      source = defaultSource;
      markChange(event.timeStamp, 'gamepad');
      record(controls());
    }
  }
  host.addEventListener('keydown', keyDown);
  host.addEventListener('keyup', keyUp);
  host.addEventListener('blur', clear);
  host.addEventListener('gamepaddisconnected', disconnect);
  host.document?.addEventListener('visibilitychange', visibilityChange);
  return {
    sample,
    sampleStep,
    clear,
    setTouch,
    setKeyboardSteering(mode) {
      if (mode !== 'tap' && mode !== 'direct') return;
      keyResponse = STEERING_RESPONSE[mode];
    },
    setDriftRecoveryAssist(enabled) {
      driftRecoveryAssist = Boolean(enabled);
    },
    setDeadZone(value) {
      if (Number.isFinite(value)) deadZone = clamp(value, 0, 0.25);
    },
    setSteeringEnd(value) {
      if (Number.isFinite(value)) steeringEnd = clamp(value, 0.8, 1);
    },
    setPadSensitivity(value) {
      if (Number.isFinite(value)) padSensitivity = clamp(value, .25, 1);
    },
    // Selecting a calibration device must not consume a fresh RT edge just
    // before the menu hands that same press to the first driving sample.
    setMenuPad(index) {
      if (active) return;
      const pad = connectedPads().find(p => p.index === index);
      if (!pad) return;
      selectedIndex = index;
      selectedPad = pad;
    },
    setTriggerDeadZone(value) {
      if (Number.isFinite(value)) triggerDeadZone = clamp(value, 0, 0.1);
    },
    getDevice: () => source,
    getStatus() {
      // Calibration shows the measured axis and its linear destination. The
      // achieved values are the last active controller's physical tick means.
      const snapshot = selectedPad && previousPads.get(selectedPad.index);
      const previous = snapshot?.id === selectedPad?.id ? snapshot : null;
      const axes = selectedPad && (active ? previous : readAxes(selectedPad));
      const values = axes && (active ? axes.values : calibrateAxes(axes, previous));
      const output = source === 'gamepad' && lastPadOutput.padSession === padSession ? lastPadOutput : released;
      return {
        source, keys: [...held], touchActions: [...pointers.values()],
        padAxis: axes?.raw ?? null, rawThrottle: axes?.rawThrottle ?? null, rawBrake: axes?.rawBrake ?? null,
        rawLookX: stickAxis(selectedPad, 2), rawLookY: stickAxis(selectedPad, 3),
        deadZone, steeringEnd, triggerDeadZone,
        previewSteer: values?.steer ?? null, previewThrottle: values?.throttle ?? null,
        previewBrake: values?.brake ?? null,
        appliedSteer: output.steer, appliedThrottle: output.throttle, appliedBrake: output.brake,
        gamepadConnected: Boolean(selectedPad),
        gamepadIndex: selectedPad?.index,
        gamepadName: selectedPad?.id ?? '',
      };
    },
    setEnabled(value) {
      active = Boolean(value);
      if (!active) clear();
    },
    dispose() {
      clear();
      host.removeEventListener('keydown', keyDown);
      host.removeEventListener('keyup', keyUp);
      host.removeEventListener('blur', clear);
      host.removeEventListener('gamepaddisconnected', disconnect);
      host.document?.removeEventListener('visibilitychange', visibilityChange);
    },
  };
}
