import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import { DEFAULT_LIVERY } from './cayman-livery.js';
import { addCaymanDetails } from './cayman-details.js';
import { VEHICLE_SPEC } from './vehicle-spec.js';

const TAU = Math.PI * 2;
const axles = [VEHICLE_SPEC.front, VEHICLE_SPEC.rear];
const axleZ = axles.map((axle) => axle.z);
const clamp = THREE.MathUtils.clamp;
const mix = THREE.MathUtils.lerp;

// Surface strips share vertices across sections, giving the body its curved highlights.
function surface(columns, rows, point) {
  const positions = [],
    uvs = [],
    indices = [];
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= columns; i++) {
      const u = i / columns,
        v = j / rows;
      positions.push(...point(u, v));
      uvs.push(u, v);
      if (i && j) {
        const d = j * (columns + 1) + i,
          c = d - 1;
        const b = d - columns - 1,
          a = b - 1;
        indices.push(a, c, b, b, c, d);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

function paint(color, roughness = 0.4, metalness = 0) {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness, side: THREE.DoubleSide });
}

// Static parts sharing a finish are drawn together, including repeated vents and bolts.
function batch(parent) {
  const materials = new Map();
  function add(g, material, position, rotation, scale) {
    if (scale) g.scale(...scale);
    if (rotation) {
      const matrix = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...rotation));
      g.applyMatrix4(matrix);
    }
    if (position) g.translate(...position);
    const geometry = g.index ? g.toNonIndexed() : g;
    if (!materials.has(material)) materials.set(material, []);
    materials.get(material).push(geometry);
    if (geometry !== g) g.dispose();
  }
  function box(material, size, position, rotation) {
    add(new THREE.BoxGeometry(...size), material, position, rotation);
  }
  function line(material, points, radius = 0.009) {
    const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
    add(new THREE.TubeGeometry(curve, Math.max(2, points.length * 2), radius, 5, false), material);
  }
  function finish() {
    for (const [material, geometries] of materials) {
      const geometry = mergeGeometries(geometries, false);
      for (const item of geometries) item.dispose();
      const mesh = new THREE.Mesh(geometry, material);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      parent.add(mesh);
    }
  }
  return { add, box, line, finish };
}

function decalTexture(width, height, draw) {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  draw(ctx, width, height);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function silhouette(points) {
  const delta = points.slice(1).map(([x, y], i) => (y - points[i][1]) / (x - points[i][0]));
  const slopes = points.map((_, i) => {
    if (i === 0) return delta[0];
    if (i === points.length - 1) return delta[i - 1];
    const a = delta[i - 1],
      b = delta[i];
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  });
  return (value) => {
    if (value <= points[0][0]) return points[0][1];
    for (let i = 1; i < points.length; i++) {
      const [x0, y0] = points[i - 1],
        [x1, y1] = points[i];
      if (value > x1) continue;
      const span = x1 - x0,
        t = (value - x0) / span,
        k = 1 - t;
      return (
        y0 * k * k * (1 + 2 * t) +
        y1 * t * t * (3 - 2 * t) +
        span * t * k * (slopes[i - 1] * k - slopes[i] * t)
      );
    }
    return points.at(-1)[1];
  };
}
function faceGeometry(points) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(points.flat(), 3));
  g.setAttribute(
    'uv',
    new THREE.Float32BufferAttribute(
      points.flatMap((_, i) => [i % 2, Math.floor(i / 2) % 2]),
      2,
    ),
  );
  const indices = [];
  for (let i = 1; i < points.length - 1; i++) indices.push(0, i, i + 1);
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

// 982 Clubsport shell, modelled in metres from the ground; +Z is the nose.
// The front/rear wheel centres and the slicks below use the simulation axles.
const tailJoin = -1.98,
  nose = 2.24;
const rearGlassFoot = -1.57,
  windscreenFoot = 1.04;
const widthAt = silhouette([
  [tailJoin, 0.858],
  [-1.68, 0.889],
  [-1.26, 0.905],
  [-0.99, 0.891],
  [-0.64, 0.847],
  [-0.38, 0.835],
  [0.23, 0.842],
  [0.64, 0.856],
  [1.2, 0.893],
  [1.54, 0.895],
  [1.9, 0.867],
  [nose, 0.807],
]);
const deckAt = silhouette([
  [tailJoin, 0.795],
  [-1.73, 0.8],
  [-1.33, 0.8],
  [-0.76, 0.776],
  [0, 0.743],
  [0.74, 0.727],
  [1.02, 0.703],
  [1.35, 0.655],
  [1.75, 0.59],
  [2.02, 0.556],
  [nose, 0.501],
]);
const shoulderAt = silhouette([
  [tailJoin, 0.772],
  [-1.74, 0.795],
  [-1.32, 0.842],
  [-1.05, 0.827],
  [-0.65, 0.765],
  [-0.18, 0.731],
  [0.41, 0.713],
  [0.77, 0.751],
  [1.23, 0.82],
  [1.49, 0.805],
  [1.74, 0.763],
  [1.92, 0.686],
  [2.12, 0.571],
  [nose, 0.486],
]);
const smooth = (a, b, x) => THREE.MathUtils.smoothstep(x, a, b);
function bodyTop(z, xFraction) {
  const u = Math.abs(xFraction),
    c = deckAt(z),
    s = shoulderAt(z);
  const shoulderArc = clamp((u - 0.86) / 0.14, 0, 1);
  const edgeRoll = 0.065 * (1 - Math.sqrt(1 - shoulderArc ** 2));
  return c + (s - c) * smooth(0.34, 0.84, u) - edgeRoll;
}
function shellPoint(x, y, z) {
  const rounding =
    smooth(1.64, nose, z) * (0.26 * (Math.abs(x) / 0.9) ** 4 + 0.025 * (1 - smooth(0.12, 0.41, y)));
  return [x, y, z - rounding];
}
function deck(x, z, lift = 0) {
  return shellPoint(x, bodyTop(z, x / widthAt(z)) + lift, z);
}
const tailZ = (x, y) => -2.124 + 0.08 * (Math.abs(x) / 0.89) ** 3 + 0.017 * ((y - 0.52) / 0.36) ** 2;
const archRadius = (z) => (z < 0 ? 0.369 : 0.349);
function archLower(z) {
  const axle = z < 0 ? axles[1] : axles[0];
  const radius = archRadius(z),
    delta = Math.abs(z - axle.z);
  if (delta < radius) return axle.tireRadius + Math.sqrt(radius * radius - delta * delta);
  return mix(axle.tireRadius, 0.189, smooth(radius, radius + 0.044, delta));
}
function sideAt(z, y) {
  const t = clamp((y - 0.189) / Math.max(0.12, bodyTop(z, 1) - 0.189), 0, 1);
  const waist = 0.038 * Math.exp(-((z / 0.7) ** 2));
  const airInlet = 0.047 * Math.exp(-(((z + 0.775) / 0.17) ** 2) - (((y - 0.53) / 0.15) ** 2));
  return widthAt(z) - 0.037 * (1 - t) ** 2 - waist * Math.sin(t * Math.PI) ** 2 - airInlet;
}
const cabinWidthAt = silhouette([
  [rearGlassFoot, 0.596],
  [-1.27, 0.68],
  [-0.9, 0.711],
  [-0.3, 0.728],
  [0.18, 0.733],
  [0.64, 0.721],
  [windscreenFoot, 0.661],
]);
const roofHeightAt = silhouette([
  [rearGlassFoot, 0.799],
  [-1.39, 0.846],
  [-1.15, 0.933],
  [-0.9, 1.048],
  [-0.61, 1.158],
  [-0.39, 1.211],
  [-0.12, 1.238],
  [0.16, 1.218],
  [0.34, 1.175],
  [0.56, 1.076],
  [0.83, 0.877],
  [windscreenFoot, 0.701],
]);
function roof(z, u, lift = 0) {
  const w = cabinWidthAt(z),
    s = Math.abs(u);
  const edge = bodyTop(z, w / widthAt(z)) - 0.004,
    h = roofHeightAt(z);
  return [u * w, h - (h - edge) * (0.13 * s ** 2 + 0.87 * s ** 7) + lift, z];
}

function bodywork(b, m) {
  const stations = new Set([tailJoin, rearGlassFoot, windscreenFoot, nose]);
  for (let i = 0; i <= 100; i++) stations.add(mix(tailJoin, nose, i / 100));
  for (const axle of axles) {
    const r = archRadius(axle.z);
    for (let j = 0; j <= 32; j++) stations.add(axle.z + r * Math.cos((j * Math.PI) / 32));
    stations.add(axle.z - r - 0.044);
    stations.add(axle.z + r + 0.044);
  }
  const zs = [...stations].sort((a, b) => a - b);
  // Leave a real cockpit aperture under the windows.
  for (const [first, last, cockpit] of [
    [tailJoin, rearGlassFoot, false],
    [rearGlassFoot, windscreenFoot, true],
    [windscreenFoot, nose, false],
  ]) {
    const span = zs.filter((z) => z >= first && z <= last);
    for (const side of [-1, 1]) {
      b.add(
        surface(19, span.length - 1, (u, v) => {
          const z = span[Math.round(v * (span.length - 1))];
          return deck(side * mix(cockpit ? cabinWidthAt(z) - 0.003 : 0, widthAt(z), u), z);
        }),
        m.body,
      );
    }
  }
  // Inner wheelhouse, arch lips and the drawn-in waist below the belt line.
  for (const sign of [-1, 1]) {
    b.add(
      surface(8, zs.length - 1, (u, v) => {
        const z = zs[Math.round(v * (zs.length - 1))],
          y = mix(bodyTop(z, 1), archLower(z), u);
        return shellPoint(sign * sideAt(z, y), y, z);
      }),
      m.body,
    );
    for (const axle of axles) {
      const r = archRadius(axle.z);
      function arch(u) {
        const a = u * Math.PI,
          z = axle.z + r * Math.cos(a),
          y = axle.tireRadius + r * Math.sin(a);
        return { z, y, x: sideAt(z, y) };
      }
      b.add(
        surface(40, 2, (u, v) => {
          const { x, y, z } = arch(u);
          return shellPoint(sign * mix(0.55, x, v), y - 0.002, z);
        }),
        m.black,
      );
      b.line(
        m.body,
        Array.from({ length: 37 }, (_, i) => {
          const { x, y, z } = arch(i / 36);
          return shellPoint(sign * x, y, z);
        }),
        0.007,
      );
    }
    b.add(
      surface(3, 21, (u, v) => {
        const z = mix(-0.879, 0.89, v),
          p = Math.sin(v * Math.PI),
          w = widthAt(z);
        const edge = [
          [w - 0.021, 0.213],
          [w + 0.004, 0.163],
          [w + 0.007, 0.122],
          [w - 0.072, 0.13],
        ][Math.round(u * 3)];
        return [sign * (edge[0] + 0.009 * p), edge[1] + 0.012 * (1 - p), z];
      }),
      m.aero,
    );
    b.add(
      surface(19, 2, (u, v) => {
        const z = mix(-0.797, 0.802, u);
        return [sign * (widthAt(z) + 0.013), 0.15 + 0.013 * v + 0.005 * Math.sin(u * Math.PI), z];
      }),
      m.primary,
    );
    const trace = (zy, lift = 0) => zy.map(([z, y]) => [sign * (sideAt(z, y) + lift), y, z]);
    b.line(
      m.seam,
      trace(
        [
          [0.7, 0.705],
          [0.685, 0.59],
          [0.615, 0.338],
          [0.53, 0.257],
          [-0.43, 0.254],
          [-0.57, 0.296],
          [-0.68, 0.544],
          [-0.754, 0.737],
        ],
        0.002,
      ),
      0.003,
    );
    const handle = trace(
      [
        [-0.44, 0.657],
        [-0.37, 0.662],
        [-0.3, 0.663],
      ],
      0.006,
    );
    b.line(m.seam, handle, 0.013);
    b.line(
      m.body,
      handle.map(([x, y, z]) => [x + sign * 0.008, y + 0.003, z]),
      0.009,
    );
    // The 718's door scallop opens into a deep, forward-facing inlet ahead of the rear tyre.
    const contour = [
      [-0.968, 0.685],
      [-0.897, 0.708],
      [-0.735, 0.678],
      [-0.562, 0.598],
      [-0.505, 0.535],
      [-0.536, 0.479],
      [-0.697, 0.325],
      [-0.785, 0.302],
      [-0.854, 0.371],
      [-0.901, 0.492],
      [-0.968, 0.685],
    ];
    const rim = trace(contour, 0.008);
    const intakeCurve = new THREE.CatmullRomCurve3(
      rim.slice(0, -1).map((p) => new THREE.Vector3(...p)),
      true,
    );
    const contourPoint = (t) => intakeCurve.getPoint(t);
    b.add(
      surface(36, 4, (u, v) => {
        const face = contourPoint(u);
        const z = mix(-0.79, face.z, v),
          y = mix(0.52, face.y, v);
        return [sign * (sideAt(z, y) + 0.009), y, z];
      }),
      m.black,
    );
    b.line(
      m.ink,
      intakeCurve.getPoints(32).map((p) => p.toArray()),
      0.009,
    );
    b.line(
      m.aero,
      trace(
        [
          [-0.885, 0.593],
          [-0.846, 0.614],
          [-0.744, 0.609],
          [-0.594, 0.565],
        ],
        0.023,
      ),
      0.011,
    );
    b.line(
      m.aero,
      trace(
        [
          [-0.857, 0.504],
          [-0.811, 0.531],
          [-0.697, 0.542],
          [-0.555, 0.535],
        ],
        0.022,
      ),
      0.008,
    );
    b.line(
      m.body,
      trace(
        [
          [-0.742, 0.308],
          [-0.56, 0.357],
          [-0.24, 0.404],
          [0.15, 0.42],
          [0.49, 0.417],
        ],
        0.002,
      ),
      0.005,
    );
    // Mirrors sit on swept cast stalks, above the front of the door.
    b.line(
      m.ink,
      [
        [sign * 0.696, 0.729, 0.525],
        [sign * 0.792, 0.806, 0.54],
        [sign * 0.878, 0.813, 0.583],
      ],
      0.018,
    );
    b.add(
      new THREE.SphereGeometry(1, 20, 12),
      m.primary,
      [sign * 0.906, 0.832, 0.583],
      undefined,
      [0.105, 0.053, 0.092],
    );
    b.add(
      new THREE.SphereGeometry(1, 18, 10),
      m.alloy,
      [sign * 0.907, 0.834, 0.535],
      undefined,
      [0.082, 0.035, 0.034],
    );
  }
  // Floor and wheel tubs close the sill from below without filling the windows.
  b.box(m.black, [1.26, 0.075, 3.73], [0, 0.155, 0]);
}

function cockpit(b, m) {
  // Light cage tubes can be seen through the polycarbonate, particularly across the rear hatch.
  for (const sign of [-1, 1]) {
    b.line(
      m.cage,
      [
        [sign * 0.62, 0.41, -1.22],
        [sign * 0.57, 1.087, -0.49],
        [sign * 0.55, 1.146, -0.12],
        [sign * 0.559, 1.113, 0.25],
        [sign * 0.61, 0.789, 0.7],
        [sign * 0.62, 0.34, 0.75],
      ],
      0.022,
    );
    b.line(
      m.cage,
      [
        [sign * 0.59, 0.352, -0.57],
        [sign * 0.57, 1.092, -0.45],
      ],
      0.023,
    );
    b.line(
      m.cage,
      [
        [sign * 0.565, 1.08, -0.45],
        [-sign * 0.574, 0.541, -1.18],
      ],
      0.019,
    );
    b.line(
      m.cage,
      [
        [sign * 0.65, 0.346, 0.57],
        [sign * 0.655, 0.582, -0.43],
      ],
      0.018,
    );
  }
  b.line(
    m.cage,
    [
      [-0.57, 1.09, -0.46],
      [0, 1.131, -0.47],
      [0.57, 1.09, -0.46],
    ],
    0.023,
  );
  b.box(m.black, [1.19, 0.3, 0.36], [0, 0.53, -0.988]);
  b.box(m.ink, [1.26, 0.13, 0.285], [0, 0.664, 0.612], [-0.105, 0, 0]);
  b.add(
    new THREE.SphereGeometry(1, 16, 12),
    m.seat,
    [0.32, 0.577, -0.244],
    [-0.11, 0, 0],
    [0.191, 0.292, 0.129],
  );
  b.add(new THREE.SphereGeometry(1, 16, 12), m.seat, [0.32, 0.796, -0.282], undefined, [0.137, 0.15, 0.09]);
  for (const s of [-1, 1]) {
    b.line(
      m.harness,
      [
        [0.32 + s * 0.077, 0.823, -0.253],
        [0.32 + s * 0.091, 0.721, -0.143],
        [0.32 + s * 0.076, 0.511, -0.111],
      ],
      0.016,
    );
  }
  b.add(new THREE.TorusGeometry(0.135, 0.017, 8, 28), m.rubber, [0.32, 0.734, 0.369], [-0.23, 0, 0]);
  b.line(
    m.aero,
    [
      [0.188, 0.734, 0.37],
      [0.32, 0.717, 0.378],
      [0.454, 0.734, 0.37],
    ],
    0.014,
  );
  b.box(m.ink, [0.18, 0.055, 0.2], [0, 0.385, 0.263]);
}

function glazing(b, m) {
  const join = 0.774;
  // The base of each screen bows forward or back at its centre.
  const backBottom = (u) => -1.481 + 0.122 * Math.abs(u) ** 2;
  const backTop = (u) => -0.625 - 0.098 * Math.abs(u) ** 2;
  const frontTop = (u) => 0.289 - 0.074 * Math.abs(u) ** 2;
  const frontBottom = (u) => 0.986 - 0.131 * Math.abs(u) ** 2;
  const constant = (z) => () => z;
  function panel(from, to, a, c, mat, lift = 0) {
    b.add(
      surface(24, 14, (u, v) => {
        const t = mix(a, c, u),
          z = mix(from(t), to(t), v);
        return roof(z, t, lift);
      }),
      mat,
    );
  }
  panel(constant(rearGlassFoot), backBottom, -join, join, m.body);
  panel(backBottom, backTop, -join, join, m.window);
  panel(backTop, frontTop, -join, join, m.body);
  panel(frontTop, frontBottom, -join, join, m.window);
  panel(frontBottom, constant(windscreenFoot), -join, join, m.body);
  for (const edge of [backBottom, backTop, frontTop, frontBottom]) {
    b.line(
      m.pillar,
      Array.from({ length: 19 }, (_, i) => {
        const u = mix(-join, join, i / 18);
        return roof(edge(u), u, 0.003);
      }),
      0.008,
    );
  }
  for (const sign of [-1, 1]) {
    const lowerSide = (t) => smooth(join, 1, Math.abs(t));
    const sideBack = (t) => mix(backTop(sign * join), -1.19, lowerSide(t));
    const sideNose = (t) => mix(frontTop(sign * join), 0.812, lowerSide(t));
    const sidePillar = (t) => mix(-0.46, -0.574, lowerSide(t));
    panel(constant(rearGlassFoot), sideBack, sign * join, sign, m.body);
    panel(sideBack, sidePillar, sign * join, sign, m.ink);
    panel(sidePillar, sideNose, sign * join, sign, m.window);
    panel(sideNose, constant(windscreenFoot), sign * join, sign, m.body);
    for (const edge of [sideBack, sidePillar, sideNose]) {
      b.line(
        m.pillar,
        Array.from({ length: 15 }, (_, i) => {
          const u = sign * mix(join, 1, i / 14);
          return roof(edge(u), u, 0.003);
        }),
        edge === sidePillar ? 0.009 : 0.012,
      );
    }
    // Engine air enters the triangular rear quarter aperture on the Clubsport.
    const mouth = (u, v) => {
      const q = sign * mix(0.81, 0.98, v),
        z = mix(sideBack(q) + 0.038, sidePillar(q) - 0.033, u);
      return roof(z, q, 0.006);
    };
    b.add(surface(10, 10, mouth), m.black);
    b.line(m.aero, [mouth(0.15, 0.81), mouth(0.35, 0.57), mouth(0.67, 0.27), mouth(0.87, 0.13)], 0.015);
    b.line(
      m.pillar,
      Array.from({ length: 32 }, (_, i) => {
        const z = mix(backBottom(sign * join), frontBottom(sign * join), i / 31);
        return roof(z, sign * join, 0.002);
      }),
      0.007,
    );
    b.line(
      m.ink,
      Array.from({ length: 29 }, (_, i) => {
        const z = mix(-1.16, 0.81, i / 28);
        return roof(z, sign * 0.998, 0.004);
      }),
      0.006,
    );
  }
  // A single racing wiper and an outlined FIA roof escape hatch.
  b.line(m.ink, [roof(0.941, -0.24, 0.018), roof(0.825, 0.025, 0.023), roof(0.711, 0.31, 0.024)], 0.009);
  b.line(m.black, [roof(0.754, 0.155, 0.024), roof(0.694, 0.334, 0.024), roof(0.625, 0.515, 0.024)], 0.01);
  const hatch = [
    [-0.345, -0.36],
    [-0.33, 0.109],
    [-0.292, 0.144],
    [0.292, 0.144],
    [0.33, 0.109],
    [0.345, -0.36],
    [0.315, -0.407],
    [-0.315, -0.407],
    [-0.345, -0.36],
  ];
  b.line(
    m.seam,
    hatch.map(([x, z]) => roof(z, x / cabinWidthAt(z), 0.002)),
    0.0027,
  );
}

function frontClip(b, m) {
  const hoodWidth = silhouette([
    [1.04, 0.524],
    [1.31, 0.565],
    [1.65, 0.555],
    [1.94, 0.503],
    [2.111, 0.427],
  ]);
  b.add(
    surface(26, 40, (u, v) => {
      const z = mix(1.04, 2.111, v),
        x = (u * 2 - 1) * hoodWidth(z);
      return deck(x, z, 0.0028);
    }),
    m.body,
  );
  for (const side of [-1, 1]) {
    b.line(
      m.seam,
      Array.from({ length: 21 }, (_, i) => {
        const z = mix(1.04, 2.111, i / 20);
        return deck(side * hoodWidth(z), z, 0.0032);
      }),
      0.0033,
    );
    // Paired NACA brake ducts in the bonnet, with a raised lip at each throat.
    const nacapath = [
      [0.275, 1.72],
      [0.257, 1.678],
      [0.245, 1.585],
      [0.211, 1.486],
      [0.367, 1.464],
      [0.339, 1.577],
      [0.312, 1.661],
      [0.298, 1.72],
    ];
    b.add(faceGeometry(nacapath.map(([x, z]) => deck(side * x, z, 0.008))), m.black);
    b.line(
      m.aero,
      [
        [0.214, 1.486],
        [0.287, 1.468],
        [0.366, 1.464],
      ].map(([x, z]) => deck(side * x, z, 0.012)),
      0.011,
    );
    // Wheelhouse exhaust louvres sit behind the headlamps on top of the fenders.
    for (let i = 0; i < 3; i++) {
      const z = 1.18 + i * 0.087;
      b.add(
        surface(9, 2, (u, v) => {
          const x = side * mix(0.631, 0.828, u);
          return deck(x, z + 0.043 * u + v * 0.039, 0.004 + Math.sin(Math.PI * v) * 0.006);
        }),
        m.ink,
      );
      b.line(
        m.aero,
        Array.from({ length: 8 }, (_, i) => {
          const u = i / 7;
          return deck(side * mix(0.63, 0.826, u), z + 0.043 * u + 0.034, 0.01);
        }),
        0.005,
      );
    }
    // Each clear teardrop covers its own projector and four separate LED elements.
    const lamp = (across, along, up = 0) => {
      const x = side * (0.693 + 0.11 * across - 0.038 * along - 0.013 * across * along);
      const z = 1.873 + 0.21 * along + 0.025 * across;
      return deck(x, z, 0.01 + up);
    };
    function lens(scale, mat, bulge, lift) {
      b.add(
        surface(40, 8, (u, v) => {
          const a = u * TAU,
            r = 0.001 + v * (scale - 0.001);
          return lamp(r * Math.cos(a), r * Math.sin(a), lift + bulge * (1 - v * v));
        }),
        mat,
      );
    }
    lens(1.07, m.seam, 0.008, 0);
    lens(1.01, m.optic, 0.012, 0.005);
    const ellipse = (cx, cz, rx, rz, mat, radius, lift) => {
      b.line(
        mat,
        Array.from({ length: 33 }, (_, i) => {
          const a = (i * TAU) / 32;
          return lamp(cx + Math.cos(a) * rx, cz + Math.sin(a) * rz, lift);
        }),
        radius,
      );
    };
    ellipse(0, 0, 1.0, 0.99, m.pillar, 0.006, 0.01);
    ellipse(0.08, -0.15, 0.39, 0.273, m.alloy, 0.007, 0.021);
    b.add(
      surface(24, 6, (u, v) => {
        const a = u * TAU,
          r = Math.max(0.001, v);
        return lamp(
          0.08 + 0.32 * r * Math.cos(a),
          -0.15 + 0.239 * r * Math.sin(a),
          0.025 + 0.012 * (1 - v * v),
        );
      }),
      m.projector,
    );
    for (const dx of [-1, 1])
      for (const dz of [-1, 1]) {
        const land = 0.1 + dx * 0.55,
          lz = dz * 0.43;
        b.line(
          m.head,
          [
            lamp(land - 0.11, lz - 0.014, 0.024),
            lamp(land, lz + 0.048, 0.026),
            lamp(land + 0.065, lz + 0.144, 0.026),
          ],
          0.0068,
        );
      }
    lens(0.99, m.lens, 0.038, 0.017);
    // Bonnet quick releases and the flush dark fender/bumper cut line.
    b.add(
      new THREE.SphereGeometry(1, 12, 6),
      m.alloy,
      deck(side * 0.438, 1.49, 0.01),
      undefined,
      [0.021, 0.004, 0.028],
    );
    b.line(
      m.seam,
      [
        [0.833, 1.73],
        [0.837, 1.88],
        [0.802, 2.026],
        [0.733, 2.142],
      ].map(([x, z]) => deck(side * x, z, 0.003)),
      0.003,
    );
  }
  // Raised bumper bridge and three separate, recessed cooling openings.
  const capY = (x) => bodyTop(nose, Math.abs(x) / widthAt(nose));
  const upper = (x) =>
    0.363 + 0.03 * smooth(0.4, 0.58, Math.abs(x)) - 0.015 * smooth(0.72, 0.81, Math.abs(x));
  const low = (x) => 0.169 + 0.03 * smooth(0.62, 0.81, Math.abs(x));
  function face(x, y, delta = 0) {
    const edge = Math.abs(x) / widthAt(nose);
    const sideTuck = Math.sign(x) * edge ** 6 * (widthAt(nose) - sideAt(nose, y));
    const p = shellPoint(x - sideTuck, y, nose);
    const middle = clamp((capY(x) - y) / 0.11, 0, 1);
    p[2] += delta + 0.046 * (1 - edge ** 4) * Math.sin(middle * Math.PI * 0.74);
    return p;
  }
  const strip = (x0, x1, bottom, top, mat, depth = 0) =>
    b.add(
      surface(30, 5, (u, v) => {
        const x = mix(x0, x1, u);
        return face(x, mix(bottom(x), top(x), v), depth);
      }),
      mat,
    );
  const fw = widthAt(nose);
  strip(-fw, fw, upper, capY, m.body);
  strip(-fw, fw, () => 0.143, low, m.aero);
  strip(-fw, fw, low, upper, m.mesh, -0.032);
  for (const sign of [-1, 1]) {
    const strut = (x0, x1, y0, y1, mat) =>
      b.add(
        surface(6, 5, (u, v) => {
          const x = sign * mix(mix(x0, y0, v), mix(x1, y1, v), u);
          return face(x, mix(low(x), upper(x), v), 0.004);
        }),
        mat,
      );
    strut(0.418, 0.524, 0.351, 0.464, m.graphite);
    strut(0.749, 0.808, 0.744, 0.808, m.graphite);
    b.line(
      m.ink,
      Array.from({ length: 17 }, (_, i) => {
        const x = sign * mix(0, 0.798, i / 16);
        return face(x, upper(x), 0.002);
      }),
      0.007,
    );
    for (const y of [0.219, 0.266, 0.311]) {
      b.line(
        m.grille,
        [
          [0.508, y],
          [0.628, y + 0.006],
          [0.743, y + 0.013],
        ].map(([x, h]) => face(sign * x, h, -0.014)),
        0.004,
      );
    }
    b.add(
      surface(10, 4, (u, v) => {
        const x = sign * mix(0.546, 0.749, u),
          y = mix(0.382, 0.406, v);
        return face(x, y + 0.006 * u, 0.009);
      }),
      m.black,
    );
    b.line(
      m.head,
      [
        [0.574, 0.395],
        [0.657, 0.399],
        [0.731, 0.407],
      ].map(([x, y]) => face(sign * x, y, 0.013)),
      0.005,
    );
    b.add(
      surface(17, 4, (u, v) => {
        const z = mix(1.69, 2.237, u),
          x = sign * mix(widthAt(z) * 0.95, widthAt(z) + 0.017, v);
        return shellPoint(x, 0.148 + 0.033 * v, z + 0.011 * v);
      }),
      m.aero,
    );
  }
  b.add(
    surface(32, 4, (u, v) => {
      const x = mix(-0.869, 0.869, u),
        front = 2.301 - 0.245 * (Math.abs(x) / 0.87) ** 3;
      return [x, 0.131 + 0.013 * v + 0.007 * (x / 0.87) ** 2, mix(1.94, front, v)];
    }),
    m.aero,
  );
  b.add(
    surface(32, 2, (u, v) => {
      const x = mix(-0.856, 0.856, u),
        z = 2.301 - 0.245 * (Math.abs(x) / 0.87) ** 3;
      return [x, 0.147 + 0.007 * (x / 0.87) ** 2, z - 0.04 + 0.026 * v];
    }),
    m.primary,
  );
  // A short red recovery loop is visible beside the centre intake.
  b.line(
    m.harness,
    [
      face(0.442, 0.369, 0.011),
      face(0.474, 0.342, 0.032),
      face(0.488, 0.308, 0.034),
      face(0.467, 0.301, 0.031),
      face(0.448, 0.339, 0.024),
    ],
    0.009,
  );
}

function racingLivery(b, m) {
  const number = decalTexture(384, 288, (ctx, w, h) => {
    ctx.fillStyle = '#f7f7f0';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#192128';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'italic 800 259px Arial, sans-serif';
    ctx.fillText('07', w * 0.48, h * 0.53, w * 0.91);
  });
  const banner = decalTexture(1024, 124, (ctx, w, h) => {
    ctx.fillStyle = '#141a1e';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#f0f2f1';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 96px Arial, sans-serif';
    ctx.fillText('P O R S C H E', w * 0.5, h * 0.5, w * 0.92);
  });
  const crest = decalTexture(96, 126, (ctx, w, h) => {
    ctx.beginPath();
    ctx.moveTo(8, 9);
    ctx.quadraticCurveTo(46, 0, 87, 9);
    ctx.lineTo(82, 72);
    ctx.quadraticCurveTo(75, 102, 48, 121);
    ctx.quadraticCurveTo(18, 105, 12, 75);
    ctx.closePath();
    ctx.clip();
    ctx.fillStyle = '#d2b061';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#161721';
    ctx.textAlign = 'center';
    ctx.font = 'bold 12px sans-serif';
    ctx.fillText('PORSCHE', 48, 22);
    for (const [x, y] of [
      [50, 28],
      [2, 72],
    ]) {
      ctx.fillStyle = '#872d30';
      ctx.fillRect(x, y, 46, 8);
      ctx.fillRect(x, y + 18, 46, 8);
      ctx.fillStyle = '#12171c';
      ctx.fillRect(x, y + 9, 46, 8);
      ctx.fillRect(x, y + 27, 46, 7);
    }
    ctx.fillStyle = '#d6b569';
    ctx.beginPath();
    ctx.ellipse(47, 67, 17, 23, 0, 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#1c1b1d';
    ctx.beginPath();
    ctx.moveTo(37, 72);
    ctx.lineTo(44, 64);
    ctx.lineTo(49, 63);
    ctx.lineTo(52, 51);
    ctx.lineTo(58, 53);
    ctx.lineTo(60, 57);
    ctx.lineTo(55, 58);
    ctx.lineTo(55, 72);
    ctx.lineTo(49, 78);
    ctx.lineTo(46, 73);
    ctx.lineTo(39, 80);
    ctx.lineTo(41, 72);
    ctx.fill();
  });
  function decal(map) {
    return new THREE.MeshStandardMaterial({
      map,
      roughness: 0.43,
      side: THREE.DoubleSide,
      alphaTest: 0.1,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
  }
  if (number) {
    const mat = decal(number);
    b.add(
      surface(12, 12, (u, v) => deck(mix(-0.269, 0.269, u), mix(1.99, 1.57, v), 0.008)),
      mat,
    );
    for (const side of [-1, 1]) {
      b.add(
        surface(11, 9, (u, v) => {
          const z = side * mix(0.338, -0.224, u),
            y = mix(0.314, 0.674, v);
          return [side * (sideAt(z, y) + 0.005), y, z];
        }),
        mat,
      );
      b.add(
        surface(11, 2, (u, v) => {
          const z = side * mix(0.338, -0.224, u),
            y = mix(0.294, 0.313, v);
          return [side * (sideAt(z, y) + 0.006), y, z];
        }),
        m.secondary,
      );
    }
  }
  if (banner)
    b.add(
      surface(26, 5, (u, v) => {
        const t = mix(-0.748, 0.748, u);
        return roof(0.302 - 0.072 * Math.abs(t) ** 2 + (1 - v) * 0.14, t, 0.007);
      }),
      decal(banner),
    );
  if (crest)
    b.add(
      surface(4, 5, (u, v) => deck(mix(-0.023, 0.023, u), mix(2.144, 2.089, v), 0.01)),
      decal(crest),
    );
}

export function createCar(livery = DEFAULT_LIVERY) {
  const group = new THREE.Group();
  group.name = 'Porsche 718 Cayman GT4 RS Clubsport · 07';
  const body = new THREE.Group();
  body.name = '982 Clubsport bodywork';
  body.position.y = -0.52;
  group.add(body);
  const enamel = (color, metalness, roughness) =>
    new THREE.MeshPhysicalMaterial({
      color,
      metalness,
      roughness,
      clearcoat: 1,
      clearcoatRoughness: 0.17,
      side: THREE.DoubleSide,
    });
  const m = {
    body: enamel(0xebedef, 0.19, 0.28),
    graphite: enamel(0x353b42, 0.32, 0.32),
    primary: paint(livery.primary, 0.3, 0.25),
    secondary: paint(livery.secondary, 0.3, 0.25),
    black: paint(0x101216, 0.72, 0.07),
    ink: paint(0x1c2023, 0.32, 0.22),
    seam: paint(0x383d47, 0.54, 0.16),
    aero: paint(0x262b2e, 0.34, 0.42),
    pillar: paint(0x121b21, 0.24, 0.34),
    rubber: paint(0x1b1c1d, 0.88, 0.01),
    rubberLine: paint(0x292c2f, 0.72, 0.04),
    rim: paint(0x373d40, 0.3, 0.69),
    alloy: paint(0xa4abad, 0.23, 0.78),
    rotor: paint(0x666968, 0.54, 0.7),
    caliper: paint(0x574b3c, 0.43, 0.38),
    grille: paint(0x41494c, 0.46, 0.54),
    cage: paint(0x78808a, 0.4, 0.38),
    seat: paint(0x181a1c, 0.94, 0.01),
    harness: paint(0xc62024, 0.6, 0.03),
    optic: paint(0x31353a, 0.21, 0.72),
    projector: enamel(0xa3c6dc, 0.46, 0.12),
    tail: new THREE.MeshStandardMaterial({
      color: 0xb41322,
      emissive: 0xef1219,
      emissiveIntensity: 0.55,
      roughness: 0.21,
      side: THREE.DoubleSide,
    }),
    reverse: new THREE.MeshStandardMaterial({
      color: 0x989fa6,
      emissive: 0xedf5ff,
      emissiveIntensity: 0,
      roughness: 0.23,
      side: THREE.DoubleSide,
    }),
    head: new THREE.MeshStandardMaterial({
      color: 0xe5f1fd,
      emissive: 0xe0f3ff,
      emissiveIntensity: 1.35,
      side: THREE.DoubleSide,
    }),
    lens: new THREE.MeshPhysicalMaterial({
      color: 0xbcd9ef,
      transparent: true,
      opacity: 0.17,
      roughness: 0.09,
      metalness: 0.05,
      clearcoat: 1,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
    window: new THREE.MeshPhysicalMaterial({
      color: 0x496373,
      roughness: 0.1,
      metalness: 0.28,
      transparent: true,
      opacity: 0.68,
      clearcoat: 1,
      clearcoatRoughness: 0.1,
      side: THREE.DoubleSide,
      depthWrite: false,
      envMapIntensity: 1.16,
    }),
  };
  m.primary.name = 'Cayman primary accent';
  m.secondary.name = 'Cayman secondary accent';
  const net = decalTexture(512, 96, (ctx, w, h) => {
    ctx.fillStyle = '#0e1115';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#484c4e';
    ctx.lineWidth = 1.3;
    for (let j = -1; j < 8; j++)
      for (let i = -1; i < 54; i++) {
        const x = i * 10 + (j % 2) * 5,
          y = j * 9;
        ctx.beginPath();
        for (let k = 0; k < 6; k++) {
          const a = ((k + 0.5) * Math.PI) / 3,
            px = x + 5.5 * Math.cos(a),
            py = y + 5.5 * Math.sin(a);
          if (k) ctx.lineTo(px, py);
          else ctx.moveTo(px, py);
        }
        ctx.closePath();
        ctx.stroke();
      }
  });
  m.mesh = paint(net ? 0xc0c0c2 : 0x25282b, 0.59, 0.25);
  if (net) m.mesh.map = net;
  const b = batch(body);
  bodywork(b, m);
  cockpit(b, m);
  glazing(b, m);
  frontClip(b, m);
  racingLivery(b, m);
  addCaymanDetails({
    b,
    m,
    surface,
    faceGeometry,
    decalTexture,
    bodyTop,
    widthAt,
    sideAt,
    roof,
    cabinWidthAt,
    tailZ,
  });
  b.finish();
  const wheelRoots = [],
    rotating = [];
  for (let i = 0; i < 4; i++) {
    const side = i % 2 === 0 ? 1 : -1,
      axle = axles[i < 2 ? 0 : 1];
    const mount = new THREE.Group(),
      spin = new THREE.Group();
    mount.name = (i < 2 ? 'Front ' : 'Rear ') + (side > 0 ? 'left hub' : 'right hub');
    group.add(mount);
    mount.add(spin);
    mount.position.set((side * axle.trackWidth) / 2, axle.tireRadius - 0.52, axle.z);
    wheelRoots.push(mount);
    rotating.push(spin);
    const wb = batch(spin),
      half = axle.tireWidth / 2,
      bead = axle.rimWidth / 2;
    const tyreProfile = [
      [0.231, -bead],
      [0.283, -half],
      [0.313, -half * 0.94],
      [0.327, -half * 0.76],
      [0.33, -half * 0.57],
      [0.33, half * 0.57],
      [0.327, half * 0.76],
      [0.313, half * 0.94],
      [0.283, half],
      [0.231, bead],
      [0.231, -bead],
    ];
    wb.add(
      new THREE.LatheGeometry(
        tyreProfile.map(
          ([r, h]) =>
            new THREE.Vector2(
              axle.rimRadius + ((r - 0.231) / (0.33 - 0.231)) * (axle.tireRadius - axle.rimRadius),
              h,
            ),
        ),
        42,
      ),
      m.rubber,
      undefined,
      [0, 0, Math.PI / 2],
    );
    const face = side * bead,
      dx = side * 0.006;
    const ring = (r, tube, x, mat) =>
      wb.add(new THREE.TorusGeometry(r, tube, 5, 42), mat, [x, 0, 0], [0, Math.PI / 2, 0]);
    ring(0.277, 0.0028, side * half, m.rubberLine);
    ring(0.237, 0.009, face, m.rim);
    ring(0.226, 0.005, face + dx, m.alloy);
    wb.add(
      new THREE.CylinderGeometry(0.19, 0.19, 0.026, 38),
      m.rotor,
      [face - side * 0.064, 0, 0],
      [0, 0, Math.PI / 2],
    );
    wb.add(
      new THREE.CylinderGeometry(0.084, 0.084, 0.045, 20),
      m.rim,
      [face - side * 0.034, 0, 0],
      [0, 0, Math.PI / 2],
    );
    const yz = (r, a, d) => [face - side * d, Math.cos(a) * r, Math.sin(a) * r];
    for (let j = 0; j < 10; j++) {
      const a = (j * TAU) / 10;
      for (const branch of [-1, 1]) {
        wb.add(
          faceGeometry([
            yz(0.055, a - 0.075, 0.021),
            yz(0.061, a + 0.075, 0.02),
            yz(0.138, a + 0.115, 0.012),
            yz(0.224, a + 0.13 + branch * 0.072, 0.004),
            yz(0.225, a + 0.115 + branch * 0.109, 0.004),
            yz(0.122, a + 0.011, 0.011),
          ]),
          m.rim,
        );
      }
      wb.add(
        faceGeometry([
          yz(0.073, a + 0.058, 0.014),
          yz(0.137, a + 0.098, 0.007),
          yz(0.224, a + 0.191, 0.001),
          yz(0.222, a + 0.213, 0.001),
          yz(0.132, a + 0.114, 0.007),
        ]),
        m.alloy,
      );
    }
    wb.add(
      new THREE.CylinderGeometry(0.044, 0.045, 0.034, 12),
      m.alloy,
      [face - side * 0.002, 0, 0],
      [0, 0, Math.PI / 2],
    );
    wb.add(
      new THREE.CylinderGeometry(0.028, 0.028, 0.036, 6),
      m.caliper,
      [face + side * 0.004, 0, 0],
      [0, 0, Math.PI / 2],
    );
    wb.finish();
    const fixed = batch(mount);
    fixed.box(m.caliper, [0.061, 0.132, 0.066], [face - side * 0.049, 0.014, -0.165], [0.16, 0, 0]);
    fixed.finish();
  }

  const shadowData = decalTexture(96, 160, (ctx, w, h) => {
    const img = ctx.createImageData(w, h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const dx = (x - w / 2) / (w * 0.49),
          dy = (y - h / 2) / (h * 0.49);
        const d = (dx ** 4 + dy ** 4) ** 0.25;
        img.data[(y * w + x) * 4 + 3] = Math.round(134 * (1 - clamp((d - 0.57) / 0.43, 0, 1)) ** 1.4);
      }
    ctx.putImageData(img, 0, 0);
  });
  if (shadowData) {
    const contact = new THREE.Mesh(
      new THREE.PlaneGeometry(2.72, 5.2),
      new THREE.MeshBasicMaterial({
        map: shadowData,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
      }),
    );
    contact.rotation.x = -Math.PI / 2;
    contact.position.y = 0.025;
    body.add(contact);
  }
  function update(state, dt = 1 / 60) {
    m.tail.emissiveIntensity = 0.55 + clamp(state.brake || 0, 0, 1) * 3.4;
    m.reverse.emissiveIntensity = state.gear === -1 ? 2.8 : 0;
    for (let i = 0; i < 4; i++) {
      const w = state.wheels?.[i];
      if (w) {
        wheelRoots[i].position.set(w.x, w.y, w.z);
        wheelRoots[i].rotation.y = w.steer || 0;
        rotating[i].rotation.x = w.spin || 0;
      } else {
        rotating[i].rotation.x += ((state.signedSpeed || 0) * dt) / axles[i < 2 ? 0 : 1].tireRadius;
      }
    }
  }
  function setLivery({ primary, secondary }) {
    m.primary.color.setHex(primary);
    m.secondary.color.setHex(secondary);
  }
  return { group, update, setLivery };
}
