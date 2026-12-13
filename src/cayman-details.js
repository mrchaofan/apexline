import * as THREE from 'three';

const lerp = THREE.MathUtils.lerp;
const smooth = THREE.MathUtils.smoothstep;
const REAR_SEAM = -1.98;

function finish(color, roughness, metalness = 0) {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness, side: THREE.DoubleSide });
}

// Straight strokes with rounded bowls keep the wide lettering legible at race-camera distance.
function drawWordmark(ctx, width, height) {
  const glyphs = [
    'M2 19V2H28Q36 2 36 7Q36 12 28 12H2',
    'M8 2H29Q36 2 36 8V13Q36 19 29 19H8Q2 19 2 13V8Q2 2 8 2Z',
    'M2 19V2H28Q36 2 36 7Q36 12 28 12H2M23 12L36 19',
    'M36 2H8Q2 2 2 6Q2 10 8 10H29Q36 10 36 14Q36 19 29 19H2',
    'M36 2H9Q2 2 2 8V13Q2 19 9 19H36',
    'M2 2V19M36 2V19M2 10H36',
    'M36 2H2V19H36M2 10H32',
  ];
  ctx.scale(width / 296, height / 24);
  ctx.translate(1, 1);
  ctx.strokeStyle = '#f6f7f4';
  ctx.lineWidth = 2.8;
  ctx.lineJoin = 'round';
  for (const path of glyphs) {
    ctx.stroke(new Path2D(path));
    ctx.translate(43, 0);
  }
}

export function addCaymanDetails({
  b,
  m,
  surface,
  faceGeometry,
  decalTexture,
  bodyTop,
  widthAt,
  sideAt,
  tailZ,
}) {
  // Ground coordinates match the shell; the mid-engine car faces +Z.
  // Reference: Porsche Motorsport 718 Cayman GT4 RS Clubsport technical brochure, pp. 2, 6.
  const graphite = finish(0x191d22, 0.38, 0.22);
  const trim = finish(0x272e35, 0.23, 0.35);
  const alloy = finish(0x9c9f99, 0.33, 0.86);
  const exhaust = finish(0x625345, 0.43, 0.84);
  const reflector = finish(0x711322, 0.21, 0.16);
  const socket = finish(0x070b10, 0.5);
  const smoked = finish(0x252b36, 0.17, 0.34);
  const lip = 0.815;
  const deckAtTail = (s) => 0.797 - 0.024 * s * s - 0.06 * s ** 8;
  const skirtAtTail = (s) => 0.148 + 0.081 * s ** 4;
  const halfTail = (f) => lip + 0.035 * Math.sin(Math.PI * f);
  function perimeterZ(x, y) {
    const corner = Math.max(0, (Math.abs(x) - 0.64) / 0.2);
    const lowerRoll = 0.018 * (1 - smooth(y, 0.15, 0.37));
    const deckRoll = 0.017 * smooth(y, 0.73, 0.8);
    return tailZ(x, y) + 0.036 * corner ** 2 + lowerRoll + deckRoll;
  }
  // A stamped recess around the rain-light carrier gives the bumper a real crease.
  function bumperZ(x, y) {
    const mouth = 0.35 - 0.1 * smooth(y, 0.36, 0.51);
    const recess =
      (1 - smooth(Math.abs(x), mouth - 0.03, mouth)) *
      smooth(y, 0.295, 0.346) *
      (1 - smooth(y, 0.468, 0.516));
    return perimeterZ(x, y) + 0.036 * recess;
  }
  const outer = (f, s) => {
    const x = s * halfTail(f),
      y = lerp(skirtAtTail(Math.abs(s)), deckAtTail(Math.abs(s)), f);
    return [x, y, bumperZ(x, y)];
  };

  // Close the truncated clamshell with a continuously rounded shoulder and rear quarters.
  const seamWidth = widthAt(REAR_SEAM);
  b.add(
    surface(48, 8, (u, v) => {
      const s = u * 2 - 1,
        p = outer(1, s),
        y = bodyTop(REAR_SEAM, Math.abs(s));
      return [
        lerp(p[0], seamWidth * s, v),
        lerp(p[1], y, v) + 0.011 * Math.sin(Math.PI * v),
        lerp(p[2], REAR_SEAM, v),
      ];
    }),
    m.body,
  );
  for (const sign of [-1, 1]) {
    b.add(
      surface(12, 12, (u, v) => {
        const p = outer(v, sign),
          y = lerp(0.189, bodyTop(REAR_SEAM, 1), v);
        const sideX = sideAt(REAR_SEAM, y);
        return [lerp(p[0], sign * sideX, u), lerp(p[1], y, u), lerp(p[2], REAR_SEAM, u)];
      }),
      m.body,
    );
  }
  b.add(
    surface(64, 36, (u, v) => outer(v, u * 2 - 1)),
    m.body,
  );

  function band(x0, x1, lower, upper, mat, offset, depth = bumperZ, slices = 32) {
    b.add(
      surface(slices, 3, (u, v) => {
        const x = lerp(x0, x1, u),
          y = lerp(lower(x), upper(x), v);
        return [x, y, depth(x, y) - offset];
      }),
      mat,
    );
  }
  // Slim painted ducktail above the piano-black center bridge, with two independent lenses.
  const bridgeTop = (x) => 0.741 - 0.008 * x * x;
  const bridgeBottom = (x) => 0.691 + 0.015 * Math.abs(x);
  band(-0.57, 0.57, bridgeBottom, bridgeTop, trim, 0.013);
  band(
    -0.55,
    0.55,
    (x) => bridgeTop(x) - 0.003,
    (x) => bridgeTop(x) + 0.012,
    m.body,
    0.018,
  );
  band(-0.49, 0.49, (x) => bridgeBottom(x) - 0.004, bridgeBottom, socket, 0.014);
  function lens(side, u, v, offset = 0) {
    const center = 0.701 - 0.015 * Math.sin(Math.PI * u) - 0.018 * smooth(u, 0.59, 0.85);
    const height = (0.039 + 0.016 * u) * Math.sqrt(Math.max(0, 1 - Math.abs(2 * u - 1) ** 3));
    const y = center + (v * 2 - 1) * height;
    const sideFraction = THREE.MathUtils.clamp((y - skirtAtTail(1)) / (deckAtTail(1) - skirtAtTail(1)), 0, 1);
    const edgeX = halfTail(sideFraction);
    const depth = 0.006 + offset;
    if (u <= 0.8) {
      const x = lerp(0.451, edgeX, u / 0.8),
        turn = smooth(u, 0.65, 0.8);
      return [side * (x + depth * turn), y, bumperZ(x, y) - depth];
    }
    const z0 = bumperZ(edgeX, y),
      z = lerp(z0, -1.925, (u - 0.8) / 0.2);
    const f = THREE.MathUtils.clamp((z - z0) / (REAR_SEAM - z0), 0, 1);
    const x = z > REAR_SEAM ? sideAt(z, y) : lerp(edgeX, sideAt(REAR_SEAM, y), f);
    return [side * (x + depth), y, z - depth * (1 - f)];
  }
  for (const side of [-1, 1]) {
    b.add(
      surface(32, 8, (u, v) => lens(side, u, v)),
      socket,
    );
    b.add(
      surface(32, 8, (u, v) => lens(side, 0.011 + 0.976 * u, 0.055 + 0.89 * v, 0.003)),
      smoked,
    );
    // Horizontal red light guides disappear inside the rounded outer ends.
    for (const [low, high, begin, end] of [
      [0.46, 0.55, 0.065, 0.93],
      [0.3, 0.352, 0.115, 0.868],
    ]) {
      b.add(
        surface(30, 2, (u, v) => lens(side, lerp(begin, end, u), lerp(low, high, v), 0.011)),
        m.tail,
      );
    }
    b.add(
      surface(9, 2, (u, v) => lens(side, lerp(0.08, 0.25, u), lerp(0.6, 0.65, v), 0.009)),
      m.reverse,
    );
    const radius = 0.006;
    const lensRim = Array.from({ length: 17 }, (_, i) => lens(side, (i + 0.2) / 16.4, 0.97, 0.004));
    b.line(trim, lensRim, radius);
  }

  const wordmark = decalTexture(1024, 96, drawWordmark);
  function decalMaterial(texture, color = 0xffffff) {
    return new THREE.MeshStandardMaterial({
      map: texture,
      color,
      alphaTest: 0.23,
      roughness: 0.39,
      side: THREE.DoubleSide,
    });
  }
  if (wordmark) {
    const mat = decalMaterial(wordmark, 0xabb0b4);
    band(
      0.263,
      -0.263,
      () => 0.701,
      () => 0.727,
      mat,
      0.0155,
    );
  }
  const badge = decalTexture(768, 112, (ctx, width, height) => {
    ctx.fillStyle = '#e5e8e7';
    ctx.textBaseline = 'middle';
    ctx.font = 'italic 800 86px Arial, sans-serif';
    ctx.fillText('GT4 RS', 8, 58, 340);
    ctx.font = 'italic 65px Georgia, serif';
    ctx.fillText('Clubsport', 365, 62, width - 374);
  });
  if (badge)
    band(
      0.191,
      -0.191,
      () => 0.54,
      () => 0.578,
      decalMaterial(badge, 0x515761),
      0.004,
    );

  // The homologated racer carries a square rain light in the number-plate recess.
  const mountY = 0.42,
    mountZ = bumperZ(0, mountY);
  b.box(graphite, [0.235, 0.12, 0.009], [0, mountY, mountZ - 0.004]);
  b.box(alloy, [0.078, 0.078, 0.012], [0, mountY, mountZ - 0.012]);
  b.box(socket, [0.069, 0.069, 0.009], [0, mountY, mountZ - 0.02]);
  for (let row = -1; row <= 1; row++)
    for (let col = -1; col <= 1; col++)
      b.box(reflector, [0.014, 0.014, 0.004], [0.02 * col, mountY + 0.02 * row, mountZ - 0.026]);

  const diffuserLip = (x) => 0.322 - 0.147 * smooth(Math.abs(x), 0.55, 0.795);
  band(
    -0.81,
    0.81,
    (x) => 0.118 + 0.046 * (Math.abs(x) / 0.81) ** 3,
    diffuserLip,
    graphite,
    0.009,
    perimeterZ,
  );
  band(
    -0.8,
    0.8,
    (x) => diffuserLip(x) - 0.006,
    (x) => diffuserLip(x) + 0.01,
    trim,
    0.015,
    perimeterZ,
  );
  b.add(
    surface(30, 2, (u, v) => {
      const x = lerp(-0.81, 0.81, u),
        y = 0.118 + 0.046 * (Math.abs(x) / 0.81) ** 3;
      return [x, lerp(y, 0.108, v), lerp(perimeterZ(x, y) - 0.009, REAR_SEAM + 0.16, v)];
    }),
    graphite,
  );
  const outline = (side, shape, mat, offset) => {
    const vertices = shape.map(([x, y]) => [x * side, y, bumperZ(x * side, y) - offset]);
    b.add(faceGeometry(vertices), mat);
    return vertices;
  };
  for (const side of [-1, 1]) {
    band(
      side * 0.5,
      side * 0.8,
      (x) => 0.349 + (0.027 * (Math.abs(x) - 0.5)) / 0.3,
      (x) => 0.35 + 0.025 * smooth(Math.abs(x), 0.5, 0.55) + (0.02 * (Math.abs(x) - 0.5)) / 0.3,
      reflector,
      0.005,
    );
    band(
      side * 0.5,
      side * 0.813,
      (x) => diffuserLip(x) + 0.012,
      (x) => diffuserLip(x) + 0.012 + 0.021 * smooth(Math.abs(x), 0.5, 0.69),
      m.primary,
      0.01,
    );
    const well = outline(
      side,
      [
        [0.25, 0.286],
        [0.505, 0.287],
        [0.558, 0.245],
        [0.537, 0.158],
        [0.24, 0.155],
      ],
      socket,
      0.016,
    );
    b.line(trim, [...well, well[0]], 0.0085);
    const x = side * 0.405,
      y = 0.214,
      z = bumperZ(x, y) - 0.02;
    // Concentric annulus + recessed dark bore leave a hollow titanium tailpipe.
    b.add(
      new THREE.CylinderGeometry(0.054, 0.048, 0.125, 32, 1, true),
      exhaust,
      [x, y, z + 0.008],
      [-Math.PI / 2, 0, 0],
    );
    b.add(new THREE.RingGeometry(0.045, 0.054, 32), alloy, [x, y, z - 0.055], [0, Math.PI, 0]);
    b.add(
      new THREE.CylinderGeometry(0.045, 0.04, 0.043, 28, 1, true),
      socket,
      [x, y, z - 0.032],
      [-Math.PI / 2, 0, 0],
    );
    b.add(new THREE.CircleGeometry(0.041, 28), socket, [x, y, z - 0.011], [0, Math.PI, 0]);
  }
  for (const x of [-0.6, -0.24, 0, 0.24, 0.6]) {
    const z = bumperZ(x, 0.18) - 0.02;
    b.add(
      faceGeometry([
        [x, 0.171, z],
        [x, 0.096, z + 0.01],
        [x, 0.089, -1.74],
        [x, 0.138, -1.6],
      ]),
      graphite,
    );
  }
  const towRed = finish(0xba1823, 0.54, 0.08);
  b.add(
    new THREE.TorusGeometry(0.033, 0.009, 8, 22),
    towRed,
    [-0.319, 0.354, bumperZ(-0.319, 0.36) - 0.024],
    [0.35, 0, -0.36],
    [0.87, 1.16, 1],
  );

  // Composite swan-neck uprights wrap the leading edge and bolt to the wing's upper skin.
  const span = 0.902;
  const chordAt = (x) => 0.317 + 0.018 * (x / span) ** 2;
  const leadingAt = (x) => -1.793 + 0.035 * (x / span) ** 2;
  const wingHeight = (x, t) => 1.076 + 0.014 * (x / span) ** 2 + 0.038 * t ** 1.35;
  const profile = [
    [0, 0],
    [0.025, 0.011],
    [0.12, 0.018],
    [0.34, 0.016],
    [0.68, 0.008],
    [1, 0.001],
    [1, -0.005],
    [0.72, -0.008],
    [0.35, -0.014],
    [0.09, -0.012],
    [0.015, -0.006],
    [0, 0],
  ];
  const skin = (x, t, h) => [x, wingHeight(x, t) + h, leadingAt(x) - chordAt(x) * t];
  b.add(
    surface(30, profile.length - 1, (u, v) => {
      const x = (u * 2 - 1) * span,
        [t, h] = profile[Math.round(v * (profile.length - 1))];
      return skin(x, t, h);
    }),
    graphite,
  );
  b.add(
    surface(26, 1, (u, v) => skin((2 * u - 1) * span, 1, 0.02 * v)),
    m.secondary,
  );
  if (wordmark) {
    function topSkin(x, t) {
      let i = 1;
      while (i < 5 && profile[i][0] < t) i++;
      const a = profile[i - 1],
        c = profile[i];
      const h = lerp(a[1], c[1], (t - a[0]) / (c[0] - a[0]));
      return skin(x, t, h + 0.0013);
    }
    b.add(
      surface(30, 10, (u, v) => topSkin(0.711 * (1 - 2 * u), lerp(0.84, 0.23, v))),
      decalMaterial(wordmark),
    );
  }
  const mount = [
    [-1.58, 0.799],
    [-1.72, 0.793],
    [-1.79, 0.845],
    [-1.755, 0.928],
    [-1.717, 1.033],
    [-1.76, 1.084],
    [-1.814, 1.112],
    [-1.911, 1.111],
    [-1.929, 1.1],
    [-1.909, 1.093],
    [-1.839, 1.097],
    [-1.792, 1.074],
    [-1.756, 1.024],
    [-1.795, 0.914],
    [-1.831, 0.84],
    [-1.795, 0.801],
    [-1.755, 0.777],
    [-1.572, 0.783],
  ];
  const endplate = [
    [-1.709, 1.097],
    [-1.786, 1.126],
    [-2.08, 1.149],
    [-2.144, 1.143],
    [-2.13, 1.036],
    [-2.104, 0.999],
    [-1.992, 0.982],
    [-1.825, 1.006],
    [-1.718, 1.056],
  ];

  function plate(x, points, thickness, material) {
    // Triangulate the concave hooks instead of using a triangle fan across the opening.
    const path = new THREE.Shape();
    points.forEach(([z, y], i) => {
      if (i) path.lineTo(-z, y);
      else path.moveTo(-z, y);
    });
    path.closePath();
    const geometry = new THREE.ExtrudeGeometry(path, { depth: thickness, bevelEnabled: false });
    geometry.rotateY(Math.PI / 2);
    b.add(geometry, material, [x - thickness / 2, 0, 0]);
  }
  for (const side of [-1, 1]) {
    const x = side * 0.469;
    plate(x, mount, 0.025, trim);
    plate(side * span, endplate, 0.009, m.primary);
    const z = -1.68;
    b.box(trim, [0.084, 0.012, 0.175], [x, bodyTop(z, Math.abs(x) / widthAt(z)) + 0.003, z]);
    for (const y of [1.09, 1.112]) {
      b.add(
        new THREE.CylinderGeometry(0.008, 0.008, 0.014, 8),
        alloy,
        [side * (span + 0.005), y, -2.05],
        [0, 0, Math.PI / 2],
      );
    }
  }
}
