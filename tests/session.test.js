import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTrack } from '../src/track.js';
import { createLapSession } from '../src/session.js';
import { createTrackLimits, outsideWhiteLines } from '../src/track-limits.js';
import { EDGE_LINE_INSETS } from '../src/road-surface.js';
import { VEHICLE_SPEC } from '../src/vehicle-spec.js';

const circuit = createTrack();
const dt = 1 / 120;
const wrap = (x, length) => ((x % length) + length) % length;
const courseLength = 480;
const straight = {
  length: courseLength,
  at(d) { return { x: 0, z: wrap(d, courseLength), heading: 0, grade: 0, curvature: 0,
    horizontalPerMetre: 1, leftWidth: 5, rightWidth: 7 }; },
  sample(x, z) { return { ...this.at(z), lateral: x, distance: wrap(z, courseLength) }; },
};
const pose = (d, lateral = 0, speed = 20) => ({
  distance: wrap(d, courseLength), speedKph: speed * 3.6, heading: 0, lateral, position: { x: lateral, z: d },
});

function isolatedRecords(t, records = []) {
  const memory = new Map([['apexline.spa.v1.laps', JSON.stringify(records)]]);
  const old = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true,
    value: { getItem: k => memory.get(k), setItem: (k, v) => memory.set(k, v) } });
  t.after(() => {
    if (old) Object.defineProperty(globalThis, 'localStorage', old);
    else delete globalThis.localStorage;
  });
  return memory;
}

test('a sliver of any tread on the outer painted edge still counts, on either side and with yaw', () => {
  const tread = Math.max(...[VEHICLE_SPEC.front, VEHICLE_SPEC.rear].map(a => (a.trackWidth + a.treadWidth) / 2));
  for (const [side, width] of [[1, 5], [-1, 7]]) {
    const justOut = width - EDGE_LINE_INSETS[0] + tread;
    assert.equal(outsideWhiteLines(straight, pose(48, side * (justOut - 0.002))), false);
    assert.equal(outsideWhiteLines(straight, pose(48, side * (justOut + 0.002))), true);
    const sideways = { ...pose(48, side * (width + 1.1)), heading: Math.PI / 2 };
    assert.equal(outsideWhiteLines(straight, sideways), false);
  }
});

// Continuous constant-speed replay along the actual 3-D chord, with the game's
// station projection and measured white lines. An optional wait starts as soon
// as one tyre regains the circuit and consumes simulation time at zero speed.
function replaySpa(a, b, { wait = 0, cut = true, offset = 0, pace = 15 } = {}) {
  const limits = createTrackLimits(circuit);
  const start = circuit.at(a), end = circuit.at(b);
  function point(d) {
    const p = circuit.at(d);
    if (d <= a || d >= b) return p;
    if (cut) {
      const f = (d - a) / (b - a);
      return { x: start.x + f * (end.x - start.x), y: start.y + f * (end.y - start.y), z: start.z + f * (end.z - start.z) };
    }
    const l = offset * Math.min(1, (d - a) / 15, (b - d) / 15);
    return { x: p.x + l * Math.cos(p.heading), y: p.y, z: p.z - l * Math.sin(p.heading) };
  }
  let previous, d = a - 40, cost = 0, off = 0, assessments = 0;
  while (d < b + 60) {
    const p = point(d), q = point(d + 0.01);
    const dx = q.x - p.x, dy = q.y - p.y, dz = q.z - p.z;
    const station = circuit.sample(p.x, p.z, previous?.distance ?? d);
    const outside = outsideWhiteLines(circuit, { distance: station.distance, lateral: station.lateral,
      position: p, heading: Math.atan2(dx, dz) });
    const waiting = off > 0 && !outside && wait > 0;
    const current = { distance: station.distance, speed: waiting ? 0 : pace, outside };
    if (previous) {
      const penalty = limits.advance(previous, current, current.distance - previous.distance, dt);
      if (penalty) { cost += penalty; assessments++; }
    }
    previous = current;
    if (outside) off += dt;
    if (waiting) wait -= dt;
    d += current.speed * dt * 0.01 / Math.hypot(dx, dy, dz);
  }
  return { off, cost, assessments };
}

test('first-lap shortcuts at La Source and the Bus Stop earn proportional time penalties', () => {
  const hairpin = replaySpa(190, 287), chicane = replaySpa(6568, 6715);
  assert.ok(hairpin.cost >= 1 && hairpin.cost <= 3);
  assert.ok(chicane.cost >= 0.5 && chicane.cost < hairpin.cost);
  assert.equal(hairpin.assessments, 1);
  assert.equal(chicane.assessments, 1, 'multiple changes of road side form one incident');
});

test('surrendering time on re-entry or leaving the circuit without getting ahead is penalty free', () => {
  for (const replay of [replaySpa(190, 287, { wait: 10 }), replaySpa(6568, 6715, { wait: 10 }),
    replaySpa(1460, 1620, { cut: false, offset: 8.8, pace: 25 })]) {
    assert.ok(replay.off > 1);
    assert.equal(replay.cost, 0);
  }
});

test('matching clean gate times can identify a fast wide exit, without penalising a slower return', () => {
  const circuit = { ...straight, at: d => ({ ...straight.at(d), curvature: 0.025 }) };
  function run(wideSpeed) {
    const limits = createTrackLimits(circuit);
    const read = (d, speed, outside = false) => ({ distance: d, speed, outside });
    let last = read(0, 23);
    for (let d = 1; d < 221; d++) {
      const next = read(d, 23);
      limits.advance(last, next, 1, 1 / 23);
      last = next;
    }
    limits.reset();
    let fee = 0;
    last = read(40, 23);
    for (let d = 41; d <= 195; d++) {
      const speed = 23 + (wideSpeed - 23) * Math.min(1, (d - 40) / 38);
      const next = read(d, speed, d <= 145);
      fee += limits.advance(last, next, 1, 2 / (next.speed + last.speed));
      last = next;
    }
    return fee;
  }
  assert.ok(run(29) >= 0.7);
  assert.equal(run(19), 0);
});

test('a long excursion without gain counts as a normal lap and partial old records remain readable', t => {
  const memory = isolatedRecords(t, [{ time: 20, date: '2020-01-01', lap: 3 },
    { time: 50, date: '2021-01-01', rawTime: 'x', penalty: -5 }]);
  let done;
  const lap = createLapSession(straight, (...args) => { done = args; });
  assert.equal(lap.best(), 20);
  assert.deepEqual(lap.records.map(r => [r.rawTime, r.penalty]), [[20, 0], [50, 0]]);
  lap.step(pose(0, 0, 0), 0);
  for (let d = 1; d <= courseLength + 1; d++) {
    assert.equal(lap.step(pose(d, d > 110 && d < 200 ? 9 : 0), 1 / 20), 0);
  }
  assert.equal(lap.valid, true);
  assert.equal(lap.lap, 2);
  const [time, best, record] = done;
  assert.ok(Math.abs(time - 24) < 1e-8);
  assert.equal(best, false);
  assert.equal(record.time, record.rawTime);
  assert.equal(record.penalty, 0);
  assert.equal(JSON.parse(memory.get('apexline.spa.v1.laps'))[0].time, time);
});

test('a cut spanning the timing line is settled once on each side and rankings use adjusted time', t => {
  const memory = isolatedRecords(t, [{ time: 23.5, date: '2020-01-01' }]);
  const finished = [];
  const lap = createLapSession(straight, (...result) => finished.push(result));
  lap.step(pose(0, 0, 0), 0);
  // The centreline advances 2m per tick while only 1m is travelled on the cut.
  for (let d = 1; d <= 440; d++) lap.step(pose(d), 1 / 20);
  for (let d = 442; d <= 478; d += 2) lap.step(pose(d, 8), 1 / 20);
  assert.equal(finished.length, 0);
  const atFinish = lap.step(pose(482, 8), 2 / 20);
  assert.equal(atFinish, 0);
  assert.equal(finished.length, 1);
  const [time, best, record] = finished[0];
  assert.equal(best, false);
  assert.ok(Math.abs(record.rawTime - 23) < 1e-8);
  assert.equal(record.penalty, 1);
  assert.ok(Math.abs(time - 24) < 1e-8);
  assert.equal(JSON.parse(memory.get('apexline.spa.v1.laps'))[0].time, time);
  let updates = 0;
  for (let d = 484; d <= 500; d += 2) updates += lap.step(pose(d, 8), 1 / 20);
  for (let d = 501; d <= 560; d++) updates += lap.step(pose(d), 1 / 20);
  assert.equal(lap.penalty, 0.5);
  assert.equal(updates, lap.penalty);
  assert.equal(lap.records[0].penalty, 1);
});

test('reverse crossings and a recovery past missed checkpoints cannot complete a lap', t => {
  isolatedRecords(t);
  const lap = createLapSession(straight);
  for (const d of [0, 1, 0, 479, 477, 475, 477, 479, 1, 2]) lap.step(pose(d, 9), 0.1);
  assert.equal(lap.records.length, 0);
  assert.equal(lap.penalty, 0);
  assert.equal(lap.recover(470), 0);
  for (let d = 470; d <= 485; d++) lap.step(pose(d), 0.05);
  assert.equal(lap.lap, 1);
  assert.equal(lap.valid, true);
  assert.equal(lap.records.length, 0);
  assert.equal(lap.penalty, 0);
  for (let d = 486; d <= 2 * courseLength; d++) lap.step(pose(d), 0.05);
  assert.equal(lap.lap, 2);
  assert.equal(lap.records.length, 1);
  lap.reset();
  assert.equal(lap.lap, 1);
  assert.equal(lap.started, false);
  assert.equal(lap.elapsed, 0);
  assert.equal(lap.records.length, 1);
});

test('recovery preserves clock, checkpoints and penalties and settles a pending shortcut once', t => {
  const memory = isolatedRecords(t);
  const lap = createLapSession(straight);
  assert.equal(lap.recover(0), 0);
  lap.step(pose(0, 0, 0), 2);
  assert.equal(lap.started, false);
  assert.equal(lap.elapsed, 0);

  for (let d = 1; d <= 220; d++) {
    const cutting = (d > 60 && d <= 100) || d > 180;
    lap.step(pose(d, cutting ? 8 : 0), cutting ? 0.025 : 0.05);
  }
  assert.equal(lap.penalty, 1);
  const elapsed = lap.elapsed;
  assert.equal(lap.recover(220), 1);
  assert.equal(lap.recover(220), 0);
  assert.equal(lap.elapsed, elapsed);
  assert.equal(lap.penalty, 2);
  lap.step(pose(220, 0, 0), 2);
  for (let d = 221; d <= courseLength; d++) lap.step(pose(d), 0.05);

  assert.equal(lap.lap, 2);
  const [record] = JSON.parse(memory.get('apexline.spa.v1.laps'));
  assert.ok(Math.abs(record.rawTime - 24) < 1e-8);
  assert.equal(record.penalty, 2);
  assert.ok(Math.abs(lap.best() - 26) < 1e-8);
});

test('repositioning across the finish with every gate passed does not trigger a finish', t => {
  isolatedRecords(t);
  const lap = createLapSession(straight);
  for (let d = 0; d < courseLength; d++) lap.step(pose(d), 0.05);
  lap.recover(2);
  lap.step(pose(2, 0, 0), 0.05);
  assert.equal(lap.lap, 1);
  assert.equal(lap.records.length, 0);
  assert.equal(lap.penalty, 0);
});

test('a previous slow lap or a 20-second stop cannot turn a 0.3s shortcut into a large penalty', () => {
  for (const hold of ['none', 'stopped', 'no forward progress']) {
    const limits = createTrackLimits(straight);
    const read = (distance, speed, outside = false) => ({ distance, speed, outside });
    let prev = read(0, 20);
    for (let d = 1; d < 200; d++) {
      const speed = d > 80 && d < 110 ? 10 : 20;
      const at = read(d, speed);
      limits.advance(prev, at, 1, 2 / (prev.speed + speed));
      if (d === 92 && hold !== 'none') {
        const halted = read(d, hold === 'stopped' ? 0 : speed);
        limits.advance(at, halted, 0, 20);
      }
      prev = at;
    }
    limits.reset();
    let penalty = 0;
    prev = read(48, 20);
    for (let d = 49; d <= 178; d++) {
      const next = read(d, 20, d <= 119);
      const actualDt = d > 85 && d <= 115 ? 0.04 : 0.05;
      penalty += limits.advance(prev, next, 1, actualDt);
      prev = next;
    }
    assert.equal(penalty, 0.3, hold);
  }
});

test('two independent cuts accumulate once during the lap and leave its result eligible', t => {
  isolatedRecords(t);
  const lap = createLapSession(straight);
  let reports = 0;
  lap.step(pose(0, 0, 0), 0);
  for (let d = 1; d < 480; d++) {
    const outside = (d >= 61 && d <= 100) || (d >= 201 && d <= 240);
    const fee = lap.step(pose(d, outside ? 8 : 0), outside ? 0.025 : 0.05);
    if (fee) { reports++; assert.equal(fee, 1); }
  }
  assert.equal(reports, 2);
  assert.equal(lap.penalty, 2);
  assert.equal(lap.valid, true);
  lap.step(pose(480), 0.05);
  assert.equal(lap.penalty, 0);
  assert.equal(lap.records[0].penalty, 2);
  assert.ok(Math.abs(lap.best() - 24) < 1e-8);
});
