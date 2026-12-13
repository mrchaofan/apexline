import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createPhysics } from '../src/physics.js';
import { createTrack } from '../src/track.js';
import { createBenchmarkLine } from '../test-support/benchmark-racing-line.js';
import { benchmarkControls, benchmarkSectors, sectorDriver, STEP } from '../test-support/spa-benchmark-driver.js';

const reference = JSON.parse(readFileSync(new URL('../test-support/spa-gt4-reference.json', import.meta.url)));
const sectors = benchmarkSectors(reference);
const track = createTrack(), line = createBenchmarkLine(track);

// Only the offline driver's guidance points move. The tyres and chassis
// continue to see the production track mesh, kerbs and barriers.
function offsetGuide(centre, width, amplitude) {
  return { ...track, at(station) {
    const p = track.at(station);
    const offset = amplitude * Math.exp(-(((station - centre) / width) ** 2));
    return { ...p, x: p.x + Math.cos(p.heading) * offset, z: p.z - Math.sin(p.heading) * offset };
  } };
}

async function replay(t, name, {
  guide = track, extraKph = 0, holdSteer = false, seconds = 20, endStation = sectors[name].exit,
} = {}) {
  const sector = sectors[name], ref = reference[name];
  const sim = await createPhysics(track);
  t.after(() => sim.dispose());
  const driver = sectorDriver(guide, line, name, sector, ref, ref.minimumKph + extraKph, 'reference');
  let state = sim.reset(sector.spawn);
  const recoveries = state.recoveryCount;
  let peakRoll = 0, peakGrass = 0, peakKerb = 0, kerbKph = 0, minimumKph = Infinity;
  let onGrass = false, reentered = false, elapsed = 0;
  for (let i = 0; i < 60 / STEP; i++) {
    const request = driver(state, state.distance);
    if (holdSteer && state.distance >= 870) {
      Object.assign(request, { steer: 0.28, throttle: 1, brake: 0 });
    }
    state = sim.step(STEP, benchmarkControls(state, request));
    assert.equal(state.recoveryCount, recoveries, name + ' required a recovery');
    if (state.distance < sector.entry) continue;
    elapsed += STEP;
    const q = state.quaternion;
    const roll = Math.atan2(2 * (q.w * q.z + q.x * q.y), 1 - 2 * (q.x ** 2 + q.z ** 2));
    peakRoll = Math.max(peakRoll, Math.abs(roll) * 180 / Math.PI);
    minimumKph = Math.min(minimumKph, state.speedKph);
    for (const wheel of state.wheels) {
      peakGrass = Math.max(peakGrass, wheel.grassCoverage);
      peakKerb = Math.max(peakKerb, wheel.kerbCoverage);
      if (wheel.kerbCoverage > 0.1) kerbKph = Math.max(kerbKph, state.speedKph);
    }
    onGrass ||= state.wheels.every(w => w.grassCoverage > 0.5);
    reentered ||= onGrass && state.wheels.some(w => w.normalLoad > 100 && w.surface === 'asphalt');
    if (elapsed >= seconds || state.distance >= endStation) break;
  }
  return { peakRoll, peakGrass, peakKerb, kerbKph, minimumKph, reentered, distance: state.distance };
}

for (const [name, guide, extraKph, minimum, kerbSpeed] of [
  ['eau-rouge', offsetGuide(932, 45, 1), 0, 185, 215],
  ['la-source', offsetGuide(210, 24, 3), 4, 65, 70],
]) {
  test(name + ' remains upright through a loaded kerb crossing', async t => {
    const r = await replay(t, name, { guide, extraKph });
    assert.ok(r.distance >= sectors[name].exit);
    assert.ok(r.minimumKph >= minimum, 'corner minimum ' + r.minimumKph + ' km/h');
    assert.ok(r.kerbKph >= kerbSpeed, 'loaded kerb contact at ' + r.kerbKph + ' km/h');
    assert.ok(r.peakKerb > 0.1 && r.peakKerb < 1 && r.peakGrass === 0,
      'kerb ' + r.peakKerb + ', grass ' + r.peakGrass);
    assert.ok(r.peakRoll > 1 && r.peakRoll < 10, 'peak body roll ' + r.peakRoll + '°');
  });
}

// Both of these windows end before the old replay's first chassis or barrier
// contact. The overspeed driver may slide, spin or leave the racing surface.
for (const [name, extraKph, guide, endStation] of [
  ['eau-rouge', 20, offsetGuide(1142, 50, 3), 1190],
  ['bus-stop', 9, track, 6669],
]) {
  test(name + ' can run across the kerb and grass without overturning', async t => {
    const r = await replay(t, name, { extraKph, guide, endStation, seconds: 7 });
    assert.ok(r.peakKerb > 0.1 && r.peakGrass > 0.1, 'the replay must cross the track edge');
    assert.ok(r.peakRoll < 45, 'peak body roll ' + r.peakRoll + '°');
  });
}

test('eau-rouge remains upright after a high-speed kerb strike on the reference line', async t => {
  // The old car touched the kerb at 208 km/h, rolled over on asphalt at
  // 1168 m and only reached the grass or barrier after that. A slide is valid.
  const r = await replay(t, 'eau-rouge', { extraKph: 18, endStation: 1172, seconds: 7 });
  assert.ok(r.peakKerb > 0.1, 'the replay must load the kerb');
  assert.ok(r.peakRoll < 45, 'peak body roll ' + r.peakRoll + '°');
});

// In the old replay the chassis struck the barrier upright at 190 km/h,
// regained asphalt and then rolled through 90° at 130 km/h.
test('eau-rouge remains upright after a barrier strike and regaining asphalt', async t => {
  const r = await replay(t, 'eau-rouge', { holdSteer: true, seconds: 7, endStation: Infinity });
  assert.ok(r.reentered, 'the replay must leave the track and regain loaded asphalt contact');
  assert.ok(r.peakRoll < 45, 'peak body roll ' + r.peakRoll + '°');
});
