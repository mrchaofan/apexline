import { EDGE_LINE_INSETS, halfRoadWidth } from './road-surface.js';
import { VEHICLE_SPEC } from './vehicle-spec.js';

const TREADS = [VEHICLE_SPEC.front, VEHICLE_SPEC.rear].flatMap(axle => [-1, 1].map(side => ({
  x: side * axle.trackWidth / 2, z: axle.z, treadWidth: axle.treadWidth, steer: 0,
})));
const PATCH_HALF_LENGTH = 0.1; // largest contact length used by the tyre model
const LEGAL_OVERHANG = Math.max(...TREADS.map(w =>
  Math.hypot(w.x, w.z) + Math.hypot(w.treadWidth / 2, PATCH_HALF_LENGTH)));
const whiteEdge = (p, side) => halfRoadWidth(p, side) - EDGE_LINE_INSETS[0];
const wrap = (x, length) => ((x % length) + length) % length;

export function outsideWhiteLines(track, state) {
  const p = track.at(state.distance);
  // Most physical ticks are several metres from either white line.
  if (Math.abs(state.lateral) < whiteEdge(p, state.lateral) - LEGAL_OVERHANG - 1) return false;
  const { position, heading } = state;
  const c = Math.cos(heading), s = Math.sin(heading);
  return (state.wheels ?? TREADS).every(wheel => {
    const x = position.x + wheel.x * c + wheel.z * s;
    const z = position.z - wheel.x * s + wheel.z * c;
    const atWheel = track.sample(x, z, state.distance);
    if (Math.abs(atWheel.lateral) <= whiteEdge(atWheel, atWheel.lateral)) return false;
    const yaw = heading + wheel.steer, cw = Math.cos(yaw), sw = Math.sin(yaw);
    // Even a sliver of tread on the paint counts. Evaluate against the local
    // width at the four tread corners, including tapers and a sideways car.
    for (const across of [-wheel.treadWidth / 2, wheel.treadWidth / 2]) {
      for (const along of [-PATCH_HALF_LENGTH, PATCH_HALF_LENGTH]) {
        const q = track.sample(x + across * cw + along * sw, z - across * sw + along * cw, atWheel.distance);
        if (Math.abs(q.lateral) <= whiteEdge(q, q.lateral)) return false;
      }
    }
    return true;
  });
}

// The shortest possible longitudinal component on the legal ribbon is the
// inside edge's radius. Allow enough overhang for any one tyre to touch the
// line, ignore lateral travel, and integrate the actual track metric/grade.
function legalDistanceTable(track) {
  const count = Math.ceil(track.length / 2), spacing = track.length / count;
  const distances = new Float64Array(count + 1);
  for (let i = 0; i < count; i++) {
    const p = track.at((i + 0.5) * spacing);
    const curvature = p.curvature;
    const radiusFactor = Math.max(0, 1 - Math.abs(curvature) * (whiteEdge(p, curvature) + LEGAL_OVERHANG));
    distances[i + 1] = distances[i] + spacing * p.horizontalPerMetre * Math.hypot(radiusFactor, p.grade);
  }
  return station => {
    const lap = Math.floor(station / track.length);
    const index = (station - lap * track.length) / spacing;
    const i = Math.min(count - 1, Math.floor(index));
    return lap * distances[count] + distances[i] + (index - i) * (distances[i + 1] - distances[i]);
  };
}

export function createTrackLimits(track) {
  const legalDistance = legalDistanceTable(track);
  const count = Math.ceil(track.length / 8), spacing = track.length / count;
  const fastest = new Array(count);
  let clean = null, outing = null;

  // Store only complete gate-to-gate traversals made with tyres on the track.
  // Partial bins after a reset, cut, reversal or start cannot set a reference.
  function logClean(from, to, delta, dt) {
    if (delta < 0 || Math.min(from.speed, to.speed) < 3) { clean = null; return; }
    if (delta === 0) { if (clean) clean.time += dt; return; }
    const start = from.distance, end = start + delta;
    let consumed = 0;
    for (let gate = Math.floor(start / spacing) + 1; gate * spacing <= end; gate++) {
      const fraction = (gate * spacing - start) / delta;
      const speed = from.speed + fraction * (to.speed - from.speed);
      if (clean) {
        clean.time += (fraction - consumed) * dt;
        const keptMoving = spacing / clean.time >= 0.65 * Math.min(clean.entry, speed);
        if (keptMoving && (!fastest[clean.index] || clean.time < fastest[clean.index].time)) {
          fastest[clean.index] = { time: clean.time, entry: clean.entry, exit: speed };
        }
      }
      clean = { index: wrap(gate, count), entry: speed, time: 0 };
      consumed = fraction;
    }
    if (clean) clean.time += (1 - consumed) * dt;
  }

  function cleanReference(run) {
    let time = 0, entry = 0, rejoinSpeed = 0, loadedDistance = 0;
    const end = run.start + run.progress, rejoin = run.start + run.rejoinAt;
    for (let gate = Math.floor(run.start / spacing); gate * spacing < end; gate++) {
      const start = gate * spacing;
      const a = Math.max(start, run.start), b = Math.min(start + spacing, end);
      const best = fastest[wrap(gate, count)];
      if (!best) return null;
      const speedAt = d => best.entry + (best.exit - best.entry) * (d - start) / spacing;
      if (a === run.start) entry = speedAt(a);
      if (a <= rejoin && rejoin <= b) rejoinSpeed = speedAt(rejoin);
      if (a < rejoin) {
        const mid = (a + Math.min(b, rejoin)) / 2;
        if (speedAt(mid) ** 2 * Math.abs(track.at(mid).curvature) > 9.81) {
          loadedDistance += Math.min(b, rejoin) - a;
        }
      }
      time += best.time * (b - a) / spacing;
    }
    if (Math.abs(run.entry - entry) > Math.max(2, entry * 0.1)) return null;
    // If the car already arrived faster than on the clean run, give it the
    // benefit of that speed difference over the entire comparison window.
    time *= Math.min(1, entry / Math.max(1, run.entry));
    return { time, rejoinSpeed, fasterExit: loadedDistance > 4 && run.rejoinSpeed > rejoinSpeed + 2 };
  }

  function settle() {
    const run = outing;
    outing = null;
    if (!run || run.progress <= 0) return 0;
    const distance = legalDistance(run.start + run.progress) - legalDistance(run.start);
    let referenceTime = distance / Math.max(1, run.peakSpeed);
    const reference = cleanReference(run);
    if (reference) {
      // A faster driver's ordinary improvement alone is insufficient. Require
      // either a shorter physical route or extra exit speed in a loaded bend.
      const shorter = distance > run.travelled + 1;
      if (shorter) {
        // Credit at most the metres actually saved, at the faster of approach
        // and average pace. A slow personal reference cannot multiply a cut.
        const pace = Math.max(1, run.entry, run.travelled / run.time);
        referenceTime = distance / pace;
      }
      if (reference.fasterExit) {
        const pace = Math.max(1, run.entry, reference.rejoinSpeed);
        const excess = run.rejoinSpeed - reference.rejoinSpeed;
        const speedGain = run.travelled * (1 / pace - 1 / (pace + excess));
        const keptGain = Math.max(0, run.travelled / pace - run.time);
        referenceTime = Math.max(run.time, referenceTime) + Math.min(speedGain, keptGain);
      }
      referenceTime = Math.min(referenceTime, reference.time);
    }
    const gain = referenceTime - run.time;
    return gain > 0.20 ? Math.round(gain * 10) / 10 : 0;
  }

  return {
    reset() { clean = null; outing = null; },
    settle,
    advance(from, to, delta, dt) {
      if (!outing && !from.outside && !to.outside) {
        logClean(from, to, delta, dt);
        return 0;
      }
      clean = null;
      if (!outing) outing = { start: from.distance, progress: 0, entry: from.speed, peakSpeed: from.speed,
        travelled: 0, time: 0, insideTime: 0, rejoinAt: 0, rejoinSpeed: from.speed };
      outing.progress += delta;
      outing.time += dt;
      outing.travelled += (from.speed + to.speed) * 0.5 * dt;
      outing.peakSpeed = Math.max(outing.peakSpeed, to.speed);
      if (from.outside || to.outside) {
        outing.insideTime = 0;
        outing.rejoinAt = outing.progress;
        outing.rejoinSpeed = to.speed;
      } else {
        outing.insideTime += dt;
      }
      // Give the driver time to surrender a gain on re-entry. Pauses in the
      // simulation add no time, stopping the moving car does.
      return outing.insideTime >= 1 && outing.progress - outing.rejoinAt >= 25 ? settle() : 0;
    },
  };
}
