import { whiteLineDistance } from './track-widths.js';
import * as THREE from 'three';
import { centreline, kerbWindows } from './centreline.js';
import { EDGE_LINE_INSETS, NORMAL_SAMPLE_HALF_SPAN, crossSection, kerbProfile, sectionNormal } from './road-surface.js';
import { buildLandscape, buildRaceway } from './track-environment.js';

const LENGTH = 7004;
const COUNT = 2336;
const STEP = LENGTH / COUNT;
const wrap = (d) => ((d % LENGTH) + LENGTH) % LENGTH;
const clamp = THREE.MathUtils.clamp;
const lerp = THREE.MathUtils.lerp;

// Elevations are relative to the F1 start line (~417 m above sea level).
// Smooth longitudinal grades follow the Ardennes terrain and the Eau Rouge valley.
const heights = [
  [0, 0],
  [110, 5.4],
  [245, 11],
  [405, 0],
  [650, -16],
  [873, -29],
  [933, -24.5],
  [1000, -14.8],
  [1080, -3],
  [1150, 6.5],
  [1270, 12.5],
  [1540, 19.5],
  [1900, 29.5],
  [2215, 46],
  [2395, 49],
  [2520, 47],
  [2670, 40],
  [2925, 28],
  [3100, 16],
  [3300, 5],
  [3530, -11],
  [3780, -27],
  [4020, -37],
  [4300, -41],
  [4530, -44],
  [4870, -50],
  [5070, -55],
  [5200, -50],
  [5400, -41],
  [5670, -31],
  [5940, -19],
  [6160, -10],
  [6390, -6.5],
  [6620, -8],
  [6750, -8],
  [6910, -4.7],
  [7004, 0],
];

function elevation(d) {
  let i = 0;
  while (i < heights.length - 2 && heights[i + 1][0] < d) i++;
  const p = heights[i],
    q = heights[i + 1],
    span = q[0] - p[0];
  const before = i ? heights[i - 1] : [-94, -4.7];
  const after = i + 2 < heights.length ? heights[i + 2] : [LENGTH + 110, 5.4];
  const m = (q[1] - before[1]) / (q[0] - before[0]);
  const n = (after[1] - p[1]) / (after[0] - p[0]);
  const t = clamp((d - p[0]) / span, 0, 1),
    t2 = t * t,
    t3 = t2 * t;
  return (
    (2 * t3 - 3 * t2 + 1) * p[1] +
    (t3 - 2 * t2 + t) * m * span +
    (-2 * t3 + 3 * t2) * q[1] +
    (t3 - t2) * n * span
  );
}

// Filter the survey-scale elevation anchors into broad vertical curves. Sampling
// wraps round start/finish so the surface and its derivatives match there too.
function smoothLoop(values, sigmaMetres) {
  const reach = Math.ceil((3 * sigmaMetres) / STEP);
  const weights = Array.from({ length: reach * 2 + 1 }, (_, i) =>
    Math.exp(-0.5 * (((i - reach) * STEP) / sigmaMetres) ** 2),
  );
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  return values.map((_, i) => {
    let sum = 0;
    for (let j = -reach; j <= reach; j++) {
      sum += weights[j + reach] * values[(i + j + COUNT) % COUNT];
    }
    return sum / total;
  });
}

// Uniform cubic B-splines give position, tangent and curvature a shared,
// periodic analytic definition. The polynomials are compiled once per lap.
function splines(values) {
  return values.map((b, i) => {
    const a = values[(i + COUNT - 1) % COUNT];
    const c = values[(i + 1) % COUNT],
      d = values[(i + 2) % COUNT];
    return [(a + 4 * b + c) / 6, (c - a) / 2, (a - 2 * b + c) / 2, (-a + 3 * b - 3 * c + d) / 6];
  });
}
const positionAt = (c, u) => c[0] + u * (c[1] + u * (c[2] + u * c[3]));
const tangentAt = (c, u) => c[1] + u * (2 * c[2] + 3 * u * c[3]);
const secondAt = (c, u) => 2 * c[2] + 6 * u * c[3];
const smoothstep = (x) => {
  const u = clamp(x, 0, 1);
  return u * u * (3 - 2 * u);
};

function apexWeight(distance, begin, end) {
  return smoothstep((distance - begin + 18) / 18) * smoothstep((end + 18 - distance) / 18);
}

function layout() {
  const controls = [];
  centreline.forEach(([x, z], i) => {
    const [nx, nz] = centreline[(i + 1) % centreline.length];
    const chord = Math.hypot(nx - x, nz - z);
    // Survey chords of 15–45 m already describe the sweep of a corner.
    // Extra collinear knots there would flatten each chord and concentrate
    // curvature at its ends. Only subdivide longer spans to anchor straights.
    const n = Math.ceil(chord / 48);
    for (let j = 0; j < n; j++)
      controls.push(new THREE.Vector3(lerp(x, nx, j / n), 0, lerp(z, nz, j / n)));
  });
  const curve = new THREE.CatmullRomCurve3(controls, true, 'centripetal');
  curve.arcLengthDivisions = 7004;
  const samples = curve.getSpacedPoints(COUNT).slice(0, -1);
  const xCurve = splines(
    smoothLoop(
      samples.map((p) => p.x),
      4.5,
    ),
  );
  const zCurve = splines(
    smoothLoop(
      samples.map((p) => p.z),
      4.5,
    ),
  );
  const yCurve = splines(
    smoothLoop(
      samples.map((_, i) => elevation(i * STEP)),
      24,
    ),
  );
  // Preserve the specified 3-D lap length after plan-view corner smoothing.
  const spans = [];
  const gaussOffset = 1 / (2 * Math.sqrt(3));
  for (let i = 0; i < COUNT; i++) {
    for (const u of [0.5 - gaussOffset, 0.5 + gaussOffset]) {
      spans.push([
        Math.hypot(tangentAt(xCurve[i], u), tangentAt(zCurve[i], u)) * 0.5,
        tangentAt(yCurve[i], u) * 0.5,
      ]);
    }
  }
  let scale = 1;
  for (let i = 0; i < 3; i++) {
    const length = spans.reduce((sum, [run, rise]) => sum + Math.hypot(scale * run, rise), 0);
    scale *= LENGTH / length;
  }
  const x0 = xCurve[0][0],
    y0 = yCurve[0][0],
    z0 = zCurve[0][0];
  const kerbs = Array.from({ length: COUNT }, (_, i) =>
    kerbWindows.filter(([begin, end]) => begin <= (i + 1) * STEP && end >= i * STEP),
  );

  const lineCentreInset = (EDGE_LINE_INSETS[0] + EDGE_LINE_INSETS[1]) / 2;
  function at(distance) {
    const d = wrap(distance),
      f = d / STEP,
      i = Math.min(COUNT - 1, Math.floor(f)),
      u = f - i;
    const x = xCurve[i],
      z = zCurve[i],
      y = yCurve[i];
    const dx = tangentAt(x, u),
      dz = tangentAt(z, u),
      dy = tangentAt(y, u);
    const speed = Math.hypot(dx, dz);
    const curvature = (dz * secondAt(x, u) - dx * secondAt(z, u)) / (speed ** 3 * scale);
    const straight = 1 - smoothstep((d - 196) / 40) * (1 - smoothstep((d - 6680) / 40));
    const leftWidth = whiteLineDistance(d, 1) + lineCentreInset;
    const rightWidth = whiteLineDistance(d, -1) + lineCentreInset;
    const width = leftWidth + rightWidth;
    let kerbPositive = 0,
      kerbNegative = 0;
    for (const [begin, end, side] of kerbs[i]) {
      const w = 1.08 * smoothstep(Math.min(d - begin, end - d) / 8.8);
      if (side > 0) kerbPositive = Math.max(kerbPositive, w);
      else kerbNegative = Math.max(kerbNegative, w);
    }
    // A normal-offset ribbon folds through itself when its offset exceeds
    // the local turn radius. Keep the barrier plus its backing strip inside
    // that radius on the three tight inside apexes.
    const rightApex = Math.max(apexWeight(d, 229, 264), apexWeight(d, 6593, 6621));
    const leftApex = apexWeight(d, 6650, 6684);
    return {
      x: (positionAt(x, u) - x0) * scale,
      z: (positionAt(z, u) - z0) * scale,
      y: positionAt(y, u) - y0,
      distance: d,
      heading: Math.atan2(dx, dz),
      grade: dy / (speed * scale),
      curvature,
      horizontalPerMetre: (speed * scale) / STEP,
      width, leftWidth, rightWidth,
      kerbPositive,
      kerbNegative,
      barrierPositive: Math.min(leftWidth + lerp(lerp(7.8, 7, straight), 3, leftApex), curvature > 0 ? 0.99 / curvature - 4 : Infinity),
      barrierNegative: Math.min(rightWidth + lerp(lerp(8.2, 3.4, straight), 1.8, rightApex), curvature < 0 ? -0.99 / curvature - 4 : Infinity),
    };
  }
  const points = Array.from({ length: COUNT }, (_, i) => at(i * STEP));
  const grid = new Map(),
    cell = 45,
    key = (x, z) => x + z * 65536;
  for (let i = 0; i < COUNT; i++) {
    const p = points[i],
      k = key(Math.floor(p.x / cell), Math.floor(p.z / cell));
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(i, (i + COUNT - 1) % COUNT);
  }
  function project(x, z, initial) {
    let station = at(initial);
    // Project perpendicular to the continuous tangent. A closest chord can
    // choose an adjacent station discontinuously at the inside of a hairpin.
    for (let i = 0; i < 5; i++) {
      const s = Math.sin(station.heading),
        c = Math.cos(station.heading);
      const dx = x - station.x,
        dz = z - station.z;
      const lateral = dx * c - dz * s,
        residual = dx * s + dz * c;
      const metric = station.horizontalPerMetre * (1 - lateral * station.curvature);
      station.lateral = lateral;
      station.onRoad = lateral >= -station.rightWidth && lateral <= station.leftWidth;
      if (Math.abs(residual) < 0.00005 || metric < 0.1 || i === 4) break;
      station = at(station.distance + clamp(residual / metric, -8, 8));
    }
    return station;
  }
  function sample(x, z, hint) {
    if (Number.isFinite(hint)) {
      const local = project(x, z, hint);
      // The previous station keeps successive wheel queries on the same
      // section even where opposite directions of a hairpin are nearby.
      if (
        Math.hypot(x - local.x, z - local.z) < 20 &&
        Math.abs((x - local.x) * Math.sin(local.heading) + (z - local.z) * Math.cos(local.heading)) <
          0.01 &&
        1 - local.lateral * local.curvature > 0.12
      )
        return local;
    }
    let best = Infinity,
      along = 0;
    function test(i) {
      const a = points[i],
        b = points[(i + 1) % COUNT],
        dx = b.x - a.x,
        dz = b.z - a.z;
      const t = clamp(((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz), 0, 1);
      const s = (a.x + dx * t - x) ** 2 + (a.z + dz * t - z) ** 2;
      if (s < best) {
        best = s;
        along = (i + t) * STEP;
      }
    }
    const cx = Math.floor(x / cell),
      cz = Math.floor(z / cell);
    for (let dx = -1; dx <= 1; dx++)
      for (let dz = -1; dz <= 1; dz++) {
        const candidates = grid.get(key(cx + dx, cz + dz));
        if (candidates) for (const i of candidates) test(i);
      }
    if (best >= cell * cell) {
      let closest = 0,
        sq = Infinity;
      for (let i = 0; i < COUNT; i += 12) {
        const p = points[i],
          dist = (p.x - x) ** 2 + (p.z - z) ** 2;
        if (dist < sq) {
          sq = dist;
          closest = i;
        }
      }
      for (let i = closest - 14; i <= closest + 14; i++) test((i + COUNT) % COUNT);
    }
    return project(x, z, along);
  }
  function surfaceAt(x, z, hint) {
    const p = sample(x, z, hint),
      lateral = p.lateral;
    const section = crossSection(p, lateral);
    const onVerge = section.surface !== 'asphalt';
    const normal = sectionNormal(p, lateral, section,
      onVerge ? at(p.distance - NORMAL_SAMPLE_HALF_SPAN) : p, onVerge ? at(p.distance + NORMAL_SAMPLE_HALF_SPAN) : p);
    return {
      height: p.y + section.height,
      normal,
      surface: section.surface,
      distance: p.distance,
      lateral,
    };
  }
  return { length: LENGTH, points, at, sample, surfaceAt, kerbProfile,
    surfaceBreaks: kerbWindows.flatMap(([a, b]) => [a, b]), spawn: points[0] };
}

export function createTrack(scene) {
  const track = layout();
  if (scene) {
    buildLandscape(scene, track);
    buildRaceway(scene, track);
  }
  return track;
}
