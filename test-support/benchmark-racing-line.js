// Test driver only. The car never reads this line. Minimise squared path curvature
// by moving survey stations along the road normal, within both pavement edges.
const wrap = (i, n) => ((i % n) + n) % n;
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

function refineLine(track, spacing, previous) {
  const n = Math.round(track.length / spacing);
  const ds = track.length / n;
  const offsets = new Float64Array(n);
  const x = new Float64Array(n), z = new Float64Array(n);
  const stations = Array.from({ length: n }, (_, i) => {
    const p = track.at(i * ds), before = track.at(i * ds - 5), after = track.at(i * ds + 5);
    const distance = Math.hypot(after.x - before.x, after.z - before.z);
    const verticalCurvature = (Math.atan(after.grade) - Math.atan(before.grade)) / distance;
    const previewSpeedSquared = Math.min(3400, 12 / Math.max(0.0001, Math.abs(p.curvature)));
    // A crest reduces the lateral acceleration available to the test driver.
    const loadRatio = Math.max(0.35, 1 + verticalCurvature * previewSpeedSquared / 9.81);
    return { x: p.x, z: p.z, nx: Math.cos(p.heading), nz: -Math.sin(p.heading),
      left: p.leftWidth - 1.9, right: p.rightWidth - 1.9, weight: 1 / loadRatio ** 2 };
  });

  function setOffset(i, offset) {
    const p = stations[i];
    offsets[i] = offset;
    x[i] = p.x + p.nx * offset;
    z[i] = p.z + p.nz * offset;
  }
  for (let i = 0; i < n; i++) {
    let initial = 0;
    if (previous) {
      const u = i * previous.length / n, first = Math.floor(u), fraction = u - first;
      initial = previous[first] * (1 - fraction) + previous[(first + 1) % previous.length] * fraction;
    }
    setOffset(i, initial);
  }

  function localCost(i) {
    let cost = 1e-9 * offsets[i] ** 2;
    for (let j = i - 1; j <= i + 1; j++) {
      const a = wrap(j - 1, n), b = wrap(j, n), c = wrap(j + 1, n);
      const dx = x[b] - x[a], dz = z[b] - z[a], ex = x[c] - x[b], ez = z[c] - z[b];
      const chordSquared = (dx + ex) ** 2 + (dz + ez) ** 2;
      const curvatureSquared = 4 * (dx * ez - dz * ex) ** 2 /
        ((dx ** 2 + dz ** 2) * (ex ** 2 + ez ** 2) * chordSquared);
      cost += curvatureSquared * Math.sqrt(chordSquared) * stations[b].weight;
    }
    return cost;
  }

  for (let sweep = 0; sweep < 250; sweep++) {
    for (let j = 0; j < n; j++) {
      const i = sweep % 2 === 0 ? j : n - 1 - j, initial = offsets[i], h = 0.025;
      const cost = localCost(i);
      setOffset(i, initial - h);
      const low = localCost(i);
      setOffset(i, initial + h);
      const high = localCost(i);
      const delta = h * (low - high) / (2 * Math.max(1e-12, high + low - 2 * cost));
      const { left, right } = stations[i];
      setOffset(i, clamp(initial + clamp(delta, -0.45, 0.45), -right, left));
      if (localCost(i) > cost) setOffset(i, initial);
    }
  }
  return offsets;
}

export function createBenchmarkLine(track) {
  let offsets;
  for (const spacing of [24, 12, 6]) offsets = refineLine(track, spacing, offsets);
  const n = offsets.length, ds = track.length / n;
  return function lineAt(distance, scale = 1) {
    const u = distance / ds, i = Math.floor(u), t = u - i;
    const a = offsets[wrap(i - 1, n)], b = offsets[wrap(i, n)];
    const c = offsets[wrap(i + 1, n)], d = offsets[wrap(i + 2, n)];
    const t2 = t * t, t3 = t2 * t;
    const offset = scale * ((2 * t3 - 3 * t2 + 1) * b + (t3 - 2 * t2 + t) * (c - a) / 2 +
      (-2 * t3 + 3 * t2) * c + (t3 - t2) * (d - b) / 2);
    const p = track.at(distance);
    return { x: p.x + Math.cos(p.heading) * offset, z: p.z - Math.sin(p.heading) * offset, y: p.y };
  };
}
