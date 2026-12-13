import test from 'node:test';
import assert from 'node:assert/strict';
import { createInput } from '../src/input.js';
import { MAX_STEER } from '../src/steering.js';
import { steeringRange } from '../src/steering-response.js';

const tickMs = 1000 / 120;
const lockDegrees = MAX_STEER * 180 / Math.PI;

function press(code, down, up) {
  return [[down, 'keydown', code], [up, 'keyup', code]];
}

function replay(events, ticks, speedKph = 70, profile = 'tap') {
  const host = new EventTarget();
  host.document = new EventTarget();
  let clock = 0;
  host.performance = { now: () => clock };
  const input = createInput(host);
  input.setKeyboardSteering(profile);
  const timeline = [...events].sort((a, b) => a[0] - b[0]);
  const samples = [];
  let next = 0;
  try {
    for (let i = 0; i < ticks; i++) {
      clock = (i + 1) * tickMs;
      while (next < timeline.length && timeline[next][0] <= clock) {
        const [time, type, code] = timeline[next++];
        const event = new Event(type, { cancelable: true });
        Object.assign(event, { code });
        Object.defineProperty(event, 'timeStamp', { value: time });
        host.dispatchEvent(event);
      }
      input.sample();
      samples.push(input.sampleStep(i * tickMs, clock, speedKph));
    }
  } finally {
    input.dispose();
  }
  return samples;
}

function near(actual, expected, message) {
  assert.ok(Math.abs(actual - expected) < 1e-8, message + ': ' + actual + ' vs ' + expected);
}

test('4, 20 and 50 ms keyboard taps retain their steering impulse at every sampled phase in both profiles', () => {
  const phases = Array.from({ length: 48 }, (_, i) => tickMs * i / 48);
  phases.push(.001, tickMs - .001);
  for (const profile of ['tap', 'direct']) {
    let lastImpulse = 0;
    for (const widthMs of [4, 20, 50]) {
      let reference;
      for (const phase of phases) {
        const start = tickMs + phase;
        const samples = replay(press('KeyD', start, start + widthMs), 30, 70, profile);
        assert.equal(samples.at(-1).steer, 0);
        const impulse = samples.reduce((sum, s) => sum + s.steer * lockDegrees * tickMs, 0);
        reference ??= impulse;
        near(impulse, reference, profile + ' ' + widthMs + ' ms tap at phase ' + phase);
      }
      assert.ok(reference > lastImpulse, 'longer presses must produce more real steering');
      lastImpulse = reference;
    }
  }
});

test('overlapping W, S and Space retain their separate physical hold times, including both fractional edges', () => {
  const pedals = [
    ['throttle', 'KeyW', 3.1, 28.3],
    ['brake', 'KeyS', 4.9, 19.4],
    ['handbrake', 'Space', 7.9, 11.9],
  ];
  const together = replay(pedals.flatMap(([, code, down, up]) => press(code, down, up)), 5);
  for (const [axis, code, down, up] of pedals) {
    const solo = replay(press(code, down, up), together.length);
    let heldMs = 0;
    for (let i = 0; i < together.length; i++) {
      const overlap = Math.max(0, Math.min((i + 1) * tickMs, up) - Math.max(i * tickMs, down));
      near(together[i][axis], overlap / tickMs, code + ' fraction in tick ' + i);
      near(solo[i][axis], together[i][axis], code + ' alone vs simultaneous');
      heldMs += together[i][axis] * tickMs;
    }
    near(heldMs, up - down, code + ' held duration');
  }
});

test('short same-direction taps deepen the turn, and each brief lift immediately unwinds it', () => {
  const taps = [0, 9, 18];
  const events = taps.flatMap(i => press('KeyA', i * tickMs, (i + 6) * tickMs));
  const samples = replay(events, 40);
  let previousPeak = 0;
  for (const start of taps) {
    const stroke = samples.slice(start, start + 6);
    assert.ok(stroke.every(s => s.rawSteer === -1 && s.steer < 0));
    const peak = -stroke.at(-1).steer * lockDegrees;
    assert.ok(peak > previousPeak + .1, '50 ms on / 25 ms off deepens the next stroke');
    previousPeak = peak;
    let angle = peak;
    for (const s of samples.slice(start + 6, start + 9)) {
      assert.equal(s.targetSteer, 0);
      const next = -s.steer * lockDegrees;
      assert.ok(next >= 0 && next < angle);
      angle = next;
    }
  }
  assert.equal(samples.at(-1).steer, 0);
});

test('125 ms or longer neutral gaps clear the rack for subsequent presses to either side', () => {
  const initialHold = 42;
  for (const gap of [15, 20]) {
    const restart = initialHold + gap;
    for (const next of ['KeyA', 'KeyD']) {
      const samples = replay([
        ...press('KeyA', 0, initialHold * tickMs),
        ...press(next, restart * tickMs, (restart + 9) * tickMs),
      ], restart + 10);
      near(samples[initialHold - 1].steer, -steeringRange(70), 'steady angle');
      assert.ok(samples.slice(initialHold, restart).every(s => s.targetSteer === 0));
      assert.equal(samples[restart - 1].steer, 0);
      const fresh = replay(press(next, 0, 9 * tickMs), 10);
      fresh.forEach((s, i) => near(samples[restart + i].steer, s.steer, 'first press after neutral gap'));
    }
  }
});

test('a brief lift from a held turn retains a continuous angle and rapid high-duty taps use the available lock', () => {
  const limit = steeringRange(70);
  const samples = replay([...press('KeyD', 0, 40 * tickMs),
    ...press('KeyD', 40 * tickMs + 1, 55 * tickMs)], 70);
  near(samples[39].steer, limit, 'steady hold');
  assert.ok(samples[40].steer < limit && samples[40].steer > .95 * limit, 'one millisecond lift');
  near(samples[54].steer, limit, 'settled re-press');
  const train = Array.from({ length: 12 }, (_, i) => press('KeyD', 65 * i, 65 * i + 60));
  const held = replay(train.flat(), 120);
  assert.ok(held.every(s => s.steer <= limit + 1e-10));
  assert.ok(held.some(s => s.steer > .9 * limit), 'high duty cycle should sustain a deep turn');
  assert.equal(held.at(-1).steer, 0);
});

test('overlapping opposite keys select the newest demand and unwind continuously through centre', () => {
  function drive(first, opposite) {
    return replay([
      ...press(first, 0, 45 * tickMs),
      ...press(opposite, 12 * tickMs, 26 * tickMs),
      ...press(opposite, 40 * tickMs, 53 * tickMs),
    ], 70);
  }
  const leftFirst = drive('KeyA', 'KeyD');
  const rightFirst = drive('KeyD', 'KeyA');
  for (let i = 0; i < leftFirst.length; i++) {
    const expected = i >= 53 ? 0 : (i < 12 || (i >= 26 && i < 40) ? -1 : 1);
    assert.equal(leftFirst[i].rawSteer, expected);
    near(leftFirst[i].targetSteer, expected * steeringRange(70), 'target on each key edge');
    near(rightFirst[i].steer, -leftFirst[i].steer, 'mirrored steering in tick ' + i);
  }
  for (const [start, end, direction] of [[12, 26, 1], [26, 40, -1], [40, 53, 1]]) {
    for (let i = start; i < end; i++) {
      assert.ok(direction * (leftFirst[i].steer - leftFirst[i - 1].steer) > 0);
    }
    assert.ok(direction * leftFirst[start].steer < 0 && direction * leftFirst[end - 1].steer > 0);
  }
  assert.equal(leftFirst.at(-1).steer, 0);
});

test('parking and corner-entry speeds start with fine steering and converge to their shared full-travel target', () => {
  let previousFirst;
  for (const speed of [15, 30, 35, 40, 45, 50, 60, 70]) {
    const samples = replay(press('KeyD', 0, 40 * tickMs), 60, speed);
    const firstDegrees = samples[0].steer * lockDegrees;
    assert.ok(firstDegrees > 0 && firstDegrees < 1.5, speed + ' km/h first tick: ' + firstDegrees + ' degrees');
    if (previousFirst !== undefined) assert.ok(Math.abs(firstDegrees - previousFirst) < .5);
    previousFirst = firstDegrees;
    const target = steeringRange(speed);
    near(samples[39].steer, target, 'sustained steering at ' + speed);
    if (speed <= 40) near(samples[39].steer * lockDegrees, 36, 'mechanical lock at parking speeds');
    assert.ok(samples[40].steer > 0 && samples[40].steer < target);
    assert.equal(samples.at(-1).steer, 0);
  }
});
