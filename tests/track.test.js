import { test } from 'node:test';
import assert from 'node:assert/strict';
import { halfRoadWidth } from '../src/road-surface.js';
import { createTrack } from '../src/track.js';
import { sampleTireFootprint } from '../src/tire-footprint.js';
import { VEHICLE_SPEC } from '../src/vehicle-spec.js';

const track = createTrack();
const offset = (p, l) => ({ x: p.x + l * Math.cos(p.heading), z: p.z - l * Math.sin(p.heading) });
const cyclicError = (a, b) => Math.min(Math.abs(a - b), track.length - Math.abs(a - b));

test('both painted edges follow the surveyed ribbon at a hairpin, valley and two fast sections', () => {
  const lineInset = 0.20;
  // Independent 2 m orthophoto observations. Allow the width filter and
  // the native 0.25 m image pixels, including opposite sides of each section.
  for (const [station, left, right] of [[248, 18.625, 6.750], [272, 9.000, 9.125],
    [920, 4.875, 5.0], [1550, 5.25, 5.0], [6000, 6.625, 3.375]]) {
    const road = track.at(station);
    assert.ok(Math.abs(road.leftWidth - lineInset - left) <= 0.5, 'left boundary at ' + station);
    assert.ok(Math.abs(road.rightWidth - lineInset - right) <= 0.5, 'right boundary at ' + station);
  }
  for (const side of [-1, 1]) {
    assert.ok(Math.abs(halfRoadWidth(track.at(-0.001), side) -
      halfRoadWidth(track.at(0.001), side)) < 0.001, 'width seam at start/finish');
  }
});

test('a full slick footprint has the same asphalt grip across the usable width of the entire circuit', () => {
  const grip = { asphalt: 1.31, kerb: 1.14, paint: 1.04, grass: 0.62 };
  for (let d = 0; d < track.length; d += 2) {
    const p = track.at(d);
    for (const fraction of [-1, -0.75, -0.5, -0.25, 0, 0.25, 0.5, 0.75, 1]) {
      const lateral = fraction * (halfRoadWidth(p, fraction) - 0.30);
      const foot = sampleTireFootprint(track, offset(p, lateral), p.heading + 0.4, p, grip, VEHICLE_SPEC.rear.treadWidth, 0.20);
      assert.equal(foot.surface, 'asphalt');
      assert.equal(foot.grip, grip.asphalt);
      assert.equal(foot.grassCoverage + foot.kerbCoverage, 0);
    }
  }
});

test('wheel contact stays on the same cross-section, including the inside of both hairpins', () => {
  for (let d = 0; d < track.length; d += 1) {
    const p = track.at(d);
    for (const side of [-1, 1]) {
      const l = side * (halfRoadWidth(p, side) - 0.4),
        pos = offset(p, l);
      const s = track.surfaceAt(pos.x, pos.z, d - 3);
      assert.ok(cyclicError(s.distance, p.distance) < 0.001);
      assert.ok(Math.abs(s.height - p.y) < 0.0001);
      const metric = 1 - l * p.curvature;
      const expectedGrade = p.grade / metric;
      const normalGrade =
        -(s.normal.x * Math.sin(p.heading) + s.normal.z * Math.cos(p.heading)) / s.normal.y;
      assert.ok(Math.abs(expectedGrade - normalGrade) < 0.0001);
      const size = side > 0 ? p.barrierPositive : p.barrierNegative;
      assert.ok(
        1 - side * (size + 4) * p.curvature > 0,
        'inside barrier backing folded through itself at ' + d,
      );
    }
  }
});

test('Spa retains the climb and elevation change with continuous grades and bounded crest curvature', () => {
  const heights = track.points.map((p) => p.y),
    grades = track.points.map((p) => p.grade);
  const range = Math.max(...heights) - Math.min(...heights);
  assert.ok(range > 103 && range < 106);
  assert.ok(Math.max(...grades) > 0.14 && Math.max(...grades) < 0.17);
  let last = track.at(track.length - 0.5);
  for (let d = 0; d < track.length; d += 0.5) {
    const p = track.at(d),
      curvature = (p.grade - last.grade) / 0.5;
    assert.ok(curvature > -0.0017 && curvature < 0.0028, 'sharp vertical curve at ' + d);
    last = p;
  }
  const before = track.at(-0.001),
    after = track.at(0.001);
  assert.ok(Math.abs(before.grade - after.grade) < 0.00001);
  assert.ok(Math.abs(before.curvature - after.curvature) < 0.00001);
});

test('surveyed sweepers and hairpins keep their turning direction, radius and total heading change', () => {
  // Stations are metres along the centreline. These broad bounds distinguish
  // a sustained arc from an isolated curvature spike in the same road corridor.
  const arcs = [
    { name: 'La Source', from: 218, to: 278, sign: -1, radius: [10, 17], degrees: [135, 152] },
    { name: 'Raidillon', from: 965, to: 1080, sign: -1, radius: [76, 110], degrees: [44, 55] },
    { name: 'Pouhon second apex', from: 3725, to: 3780, sign: 1, radius: [65, 95], degrees: [19, 27] },
    { name: 'Courbe du Parc', from: 5660, to: 5760, sign: 1, radius: [150, 250], degrees: [16, 26] },
    { name: 'Blanchimont', from: 6005, to: 6090, sign: 1, radius: [90, 140], degrees: [30, 45] },
    { name: 'Bus Stop entry', from: 6570, to: 6622, sign: -1, radius: [11, 18], degrees: [90, 111] },
  ];
  for (const arc of arcs) {
    let turn = 0, peak = 0;
    for (let d = arc.from; d <= arc.to; d += 0.5) {
      const p = track.at(d), k = arc.sign * p.curvature;
      assert.ok(k > 0, arc.name + ' reversed curvature at ' + d);
      peak = Math.max(peak, k);
      turn += k * p.horizontalPerMetre * 0.5 * 180 / Math.PI;
    }
    assert.ok(1 / peak > arc.radius[0] && 1 / peak < arc.radius[1], arc.name + ' radius ' + 1 / peak);
    assert.ok(turn > arc.degrees[0] && turn < arc.degrees[1], arc.name + ' heading change ' + turn);
  }
});

test('the crown of a kerb fades with its width; the edges meet the adjacent road and runoff', () => {
  const p = track.at(985),
    side = -1,
    width = p.kerbNegative;
  assert.ok(width > 1);
  const profile = track.kerbProfile(width);
  for (const [delta, height] of profile) {
    const pos = offset(p, side * (halfRoadWidth(p, side) + delta));
    const s = track.surfaceAt(pos.x, pos.z, p.distance);
    assert.ok(Math.abs(s.height - (p.y + height)) < 0.00001);
  }
  assert.equal(profile[0][1], 0);
  assert.equal(profile.at(-1)[1], 0);
  assert.ok(Math.max(...profile.map(([, h]) => h)) <= 0.0551);
  for (const w of [0, 0.01, 0.05, 0.2, 0.5, 1.08]) {
    const pts = track.kerbProfile(w);
    assert.ok(Math.max(...pts.map(([, y]) => y)) <= w * 0.052);
    for (let j = 1; j < pts.length; j++) {
      assert.ok(Math.abs((pts[j][1] - pts[j - 1][1]) / (pts[j][0] - pts[j - 1][0])) < 0.16);
    }
  }
});

test('tread coverage changes continuously across both sides of a kerb and a bare asphalt edge', () => {
  const mu = { asphalt: 1.3, kerb: 1.1, paint: 0.95, grass: 0.64 };
  const p = track.at(600),
    sign = 1;
  for (const a of [0, 0.3, Math.PI * 0.5]) {
    const pos = offset(p, sign * halfRoadWidth(p, sign));
    const patch = sampleTireFootprint(track, pos, p.heading + a, p, mu);
    assert.ok(Math.abs(patch.grassCoverage - 0.5) < 0.002);
    assert.ok(Math.abs(patch.grip - (mu.grass + mu.asphalt) / 2) < 0.002);
  }
  const pointAt = (p, e) => offset(p, -(p.rightWidth + e));
  const kerb = track.at(985);
  let previous = null;
  for (let mm = -250; mm <= 2180; mm += 2) {
    const result = sampleTireFootprint(track, pointAt(kerb, mm / 1000), kerb.heading + 0.23, kerb, mu);
    assert.ok(result.grip >= mu.grass - 1e-8 && result.grip <= mu.asphalt + 1e-8);
    assert.ok(result.kerbCoverage + result.grassCoverage <= 1.00001);
    if (previous) assert.ok(Math.abs(result.grip - previous.grip) < 0.006);
    previous = result;
  }
  // The tread also straddles a longitudinal change from grass to painted runoff.
  previous = null;
  for (let offsetM = -0.18; offsetM <= 0.18; offsetM += 0.002) {
    const p = track.at(931 + offsetM);
    const r = sampleTireFootprint(track, pointAt(p, 1.5), p.heading, p, mu);
    if (previous) assert.ok(Math.abs(r.grip - previous.grip) < 0.008);
    previous = r;
  }
});
