// Offsets are measured outward from the white-line edge. Each kerb comes up
// gradually from the road, then returns to the adjoining runoff.
export const KERB_INNER_EDGE = -0.08;
export const PAINT_OUTER_EDGE = 1.9;
export const MARK_HEIGHT = 0.001;
export const NORMAL_SAMPLE_HALF_SPAN = 0.0125;
export const EDGE_LINE_INSETS = [0.13, 0.27];
const FULL_WIDTH = 1.08;
const CROWN_HEIGHT = 0.055;
const VERGE_DEPTH = 0.065;

export function halfRoadWidth(station, side) {
  return (side < 0 ? station.rightWidth : station.leftWidth) ?? station.width / 2;
}

export function kerbProfile(width) {
  const peak = (CROWN_HEIGHT * width) / FULL_WIDTH;
  return Array.from({ length: 5 }, (_, i) => {
    const fraction = i / 4;
    return [
      KERB_INNER_EDGE + fraction * (width - KERB_INNER_EDGE),
      i === 0 || i === 4 ? 0 : peak * Math.sin(Math.PI * fraction) ** 2,
    ];
  });
}

export function crossSection(station, lateral) {
  const side = lateral < 0 ? -1 : 1;
  const half = halfRoadWidth(station, side);
  const edge = Math.abs(lateral) - half;
  const width = (side < 0 ? station.kerbNegative : station.kerbPositive) || 0;
  if (width > 0 && edge >= KERB_INNER_EDGE && edge <= width) {
    const span = width - KERB_INNER_EDGE;
    const fraction = (edge - KERB_INNER_EDGE) / span;
    const peak = (CROWN_HEIGHT * width) / FULL_WIDTH;
    return {
      height: peak * Math.sin(Math.PI * fraction) ** 2,
      lateralGrade: (side * peak * Math.PI * Math.sin(2 * Math.PI * fraction)) / span,
      surface: 'kerb',
    };
  }
  if (edge <= 0) return { height: 0, lateralGrade: 0, surface: 'asphalt' };
  const barrier = (side < 0 ? station.barrierNegative : station.barrierPositive) ?? half + 5;
  const span = Math.max(1, barrier + 4 - half - width);
  const t = Math.min(1, Math.max(0, (edge - width) / span));
  return {
    height: -VERGE_DEPTH * t * t * (3 - 2 * t),
    lateralGrade: (-side * VERGE_DEPTH * 6 * t * (1 - t)) / span,
    surface: width > 0 && edge <= PAINT_OUTER_EDGE ? 'paint' : 'grass',
  };
}

const surfaceMeshes = new WeakMap();

// Cross sections go from driver-right to driver-left. The paint and kerb
// bands remain in the same order when the adjoining unpainted verge is grass.
export function driveableCrossSections(station) {
  function band(surface, from, to, count) {
    const lateral = [], height = [];
    for (let i = 0; i <= count; i++) {
      const l = from + (to - from) * (i / count);
      lateral.push(l);
      height.push(crossSection(station, l).height);
    }
    return { surface, lateral, height };
  }
  function shoulder(side) {
    const half = halfRoadWidth(station, side);
    const kerbWidth = (side < 0 ? station.kerbNegative : station.kerbPositive) || 0;
    const barrier = (side < 0 ? station.barrierNegative : station.barrierPositive) ?? half + 5;
    const far = Math.min(barrier + 4,
      side * station.curvature > 0 ? 0.975 / (side * station.curvature) : Infinity);
    const paintEnd = Math.min(half + PAINT_OUTER_EDGE, far);
    const bands = [
      band(kerbWidth ? 'kerb' : 'asphalt', side * (half + KERB_INNER_EDGE), side * (half + kerbWidth), kerbWidth ? 24 : 1),
      band(kerbWidth ? 'paint' : 'grass', side * (half + kerbWidth), side * paintEnd, 3),
      band('grass', side * paintEnd, side * far, 5),
    ];
    if (side < 0) {
      bands.reverse();
      for (const part of bands) {
        part.lateral.reverse();
        part.height.reverse();
      }
    }
    return bands;
  }
  const left = halfRoadWidth(station, 1), right = halfRoadWidth(station, -1);
  const curvature = station.curvature || 0, grade = station.grade || 0;
  const minMetric = Math.max(0.18, 1 - (curvature > 0 ? left : -right) * curvature);
  const gradeVariation = Math.abs(grade * curvature) * (left + right) / minMetric ** 2;
  const lanes = Math.max(8, Math.ceil(gradeVariation / 0.003));
  return [...shoulder(-1), band('asphalt', -right - KERB_INNER_EDGE, left + KERB_INNER_EDGE, lanes), ...shoulder(1)];
}

export function driveableSurfaceMesh(track) {
  if (surfaceMeshes.has(track)) return surfaceMeshes.get(track);
  const positions = [], uvs = [], normals = [];
  const triangles = { asphalt: [], grass: [], paint: [], kerbRed: [], kerbYellow: [] };
  const baseCount = track.points?.length ?? Math.max(8, Math.ceil(track.length / 4));
  const baseStep = track.length / baseCount;
  const distances = new Set(track.surfaceBreaks ?? []);
  // Each row samples the physical profile itself. Subdivide changing kerb
  // widths and tight bends more finely than straight, level sections.
  for (let i = 0; i < baseCount; i++) {
    const d = i * baseStep;
    const p = track.points?.[i] ?? track.at(d);
    const q = track.points?.[(i + 1) % baseCount] ?? track.at(d + baseStep);
    const taper = Math.abs((p.kerbPositive || 0) - (q.kerbPositive || 0)) +
      Math.abs((p.kerbNegative || 0) - (q.kerbNegative || 0));
    const curvature = Math.max(Math.abs(p.curvature || 0), Math.abs(q.curvature || 0));
    const grade = Math.max(Math.abs(p.grade || 0), Math.abs(q.grade || 0));
    const divisions = !track.surfaceAt ? 1 : taper > 0.0001 || curvature > 0.025 ? 6 :
      p.kerbPositive > 0 || p.kerbNegative > 0 || curvature * grade > 0.0002 || Math.abs((p.grade || 0) - (q.grade || 0)) > 0.002 ? 2 : 1;
    for (let j = 0; j < divisions; j++) distances.add(d + baseStep * j / divisions);
  }
  const stations = [...distances, track.length].sort((a, b) => a - b);
  const rows = [], sections = [], materialPatterns = new Map();
  let previous, chunk;
  for (let row = 0; row < stations.length; row++) {
    const d = stations[row];
    // External tracks may provide fixed mesh stations distinct from their
    // spawn pose (for example a car placed above the road).
    const p = !track.surfaceAt && track.points ? track.points[row % baseCount] : track.at(d);
    const c = Math.cos(p.heading), s = Math.sin(p.heading);
    const before = track.at(d - NORMAL_SAMPLE_HALF_SPAN), after = track.at(d + NORMAL_SAMPLE_HALF_SPAN);
    const bands = driveableCrossSections(p);
    if (!chunk) {
      const ranges = Object.fromEntries(Object.entries(triangles).map(([key, tris]) => [key, tris.length]));
      chunk = { from: d, startVertex: positions.length / 3, ranges };
    }
    const current = [];
    for (const part of bands) {
      const indexes = [];
      for (let j = 0; j < part.lateral.length; j++) {
        if (current.length && j === 0) {
          indexes.push(current.at(-1).at(-1));
          continue;
        }
        const l = part.lateral[j];
        indexes.push(positions.length / 3);
        positions.push(p.x + c * l, p.y + part.height[j], p.z - s * l);
        const normal = sectionNormal(p, l, crossSection(p, l), before, after);
        normals.push(normal.x, normal.y, normal.z);
        uvs.push(l / 5.1, d / 5.1);
      }
      current.push(indexes);
    }
    if (previous) {
      const middle = (stations[row - 1] + d) / 2;
      const mid = track.at(middle);
      const red = Math.floor(middle / baseStep) % 2 === 0;
      const left = mid.kerbPositive > 0, right = mid.kerbNegative > 0;
      const mask = (red ? 1 : 0) + (left ? 2 : 0) + (right ? 4 : 0);
      if (!materialPatterns.has(mask)) {
        const stripe = red ? 'kerbRed' : 'kerbYellow';
        materialPatterns.set(mask, ['grass', right ? 'paint' : 'grass', right ? stripe : 'asphalt',
          'asphalt', left ? stripe : 'asphalt', left ? 'paint' : 'grass', 'grass']);
      }
      const materials = materialPatterns.get(mask);
      rows.at(-1).materials = materials;
      for (let band = 0; band < current.length; band++) {
        const indices = triangles[materials[band]];
        const a = previous[band], b = current[band];
        let i = 0, k = 0;
        while (i < a.length - 1 || k < b.length - 1) {
          if (i < a.length - 1 && (k === b.length - 1 || (i + 1) * (b.length - 1) <= (k + 1) * (a.length - 1))) {
            indices.push(a[i], b[k], a[i + 1]);
            i++;
          } else {
            indices.push(a[i], b[k], b[k + 1]);
            k++;
          }
        }
      }
    }
    const borders = [...current.map(band => band[0]), current.at(-1).at(-1)];
    rows.push({ distance: d, bands: new Uint32Array(borders), materials: null });
    if (d - chunk.from >= 160 || row === stations.length - 1) {
      const groups = [];
      for (const [material, start] of Object.entries(chunk.ranges)) {
        const count = triangles[material].length - start;
        if (count) groups.push({ material, start, count });
      }
      const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
      for (let i = 3 * chunk.startVertex; i < positions.length; i++) {
        const axis = i % 3;
        low[axis] = Math.min(low[axis], positions[i]);
        high[axis] = Math.max(high[axis], positions[i]);
      }
      sections.push({ low, high, groups });
      // The next section shares this last row.
      chunk = { from: d, startVertex: borders[0], ranges:
        Object.fromEntries(Object.entries(triangles).map(([key, tris]) => [key, tris.length])) };
    }
    previous = current;
  }
  const faces = [], groups = [];
  for (const [material, indices] of Object.entries(triangles)) {
    if (!indices.length) continue;
    groups.push({ material, start: faces.length, count: indices.length });
    for (const section of sections) {
      const group = section.groups.find(g => g.material === material);
      if (group) group.start += faces.length;
    }
    for (const index of indices) faces.push(index);
  }
  const mesh = {
    positions: new Float32Array(positions), normals: new Float32Array(normals),
    uvs: new Float32Array(uvs), indices: new Uint32Array(faces), groups, rows, sections,
  };
  surfaceMeshes.set(track, mesh);
  return mesh;
}

// The surface normal accounts for the shorter path on the inside of a bend.
export function sectionNormal(p, lateral, section, before, after) {
  const metres = p.horizontalPerMetre || 1;
  let grade = p.grade || 0;
  if (section.surface !== 'asphalt') {
    grade += (crossSection(after, lateral).height - crossSection(before, lateral).height) / (2 * NORMAL_SAMPLE_HALF_SPAN * metres);
  }
  grade /= Math.max(0.18, 1 - lateral * (p.curvature || 0));
  const s = Math.sin(p.heading), c = Math.cos(p.heading);
  const gx = grade * s + section.lateralGrade * c;
  const gz = grade * c - section.lateralGrade * s;
  const inv = 1 / Math.hypot(gx, 1, gz);
  return { x: -gx * inv, y: inv, z: -gz * inv };
}
