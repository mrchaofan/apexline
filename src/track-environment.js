import * as THREE from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { halfRoadWidth, driveableSurfaceMesh, EDGE_LINE_INSETS, MARK_HEIGHT } from './road-surface.js';

const ASSETS = import.meta.env?.BASE_URL ? import.meta.env.BASE_URL + 'assets/track/' : '/assets/track/';
const TAU = Math.PI * 2;
const clamp = THREE.MathUtils.clamp;
const mix = THREE.MathUtils.lerp;
const smooth = (a, b, v) => THREE.MathUtils.smoothstep(v, a, b);
const textureLoader = new THREE.TextureLoader();
const up = new THREE.Vector3(0, 1, 0);
// Thin painted and rubber markings follow the road. The depth bias keeps
// coplanar fragments legible at a distance without lifting them centimetres.
const markingDepth = { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 };
function seeded(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}
function texture(name, repeat = false) {
  const t = textureLoader.load(ASSETS + name);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}
function offset(p, lateral, height = 0) {
  return new THREE.Vector3(
    p.x + Math.cos(p.heading) * lateral,
    p.y + height,
    p.z - Math.sin(p.heading) * lateral,
  );
}
function meshGeometry(positions, uvs, indices, colors) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  if (uvs.length) geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  if (colors?.length) geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}
function earthHeight(x, z, p, references) {
  const r = Math.hypot(x - p.x, z - p.z);
  const hills =
    28 +
    18 * Math.sin(x * 0.0041 + z * 0.0023) +
    13 * Math.cos(x * 0.009 - z * 0.004) +
    7 * Math.sin(x * 0.013 + z * 0.019);
  const rise =
    (smooth(21, 160, r) * hills * 0.57 +
      smooth(100, 520, r) * (12 + 18 * Math.sin(z * 0.0028 + x * 0.003))) *
    mix(1, 0.37, smooth(-460, 20, z));
  let base = p.y;
  if (r > 28) {
    let sum = 0,
      weight = 0;
    for (const ref of references) {
      const q = (ref.x - x) ** 2 + (ref.z - z) ** 2 + 550;
      const w = 1 / (q * q);
      sum += w * ref.y;
      weight += w;
    }
    base = mix(base, sum / weight, smooth(28, 95, r));
  }
  return base - 1.3 + rise;
}
function startArea(d) {
  return d > 6675 || d < 209;
}
function timber(scene, track, heightAt) {
  const rand = seeded(109742),
    chunks = new Map();
  const atlas = texture('ardenne-woodland.webp');
  const mat = new THREE.MeshBasicMaterial({ map: atlas, alphaTest: 0.49, side: THREE.DoubleSide });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = 'attribute float species;\n' + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <uv_vertex>',
      '#include <uv_vertex>\n vMapUv.x = (vMapUv.x + species) / 3.0;',
    );
    shader.vertexShader = shader.vertexShader.replace(
      '#include <project_vertex>',
      `
      vec4 localCenter = instanceMatrix * vec4(0.0,0.0,0.0,1.0);
      vec4 worldCenter = modelMatrix * localCenter;
      vec2 viewDirection = normalize(cameraPosition.xz - worldCenter.xz);
      vec3 right = vec3(viewDirection.y,0.0,-viewDirection.x);
      vec3 worldPositionTree = worldCenter.xyz + right * position.x * instanceMatrix[0][0] +
                         vec3(0.0,position.y * instanceMatrix[1][1],0.0);
      vec4 mvPosition = viewMatrix * vec4(worldPositionTree,1.0);
      gl_Position = projectionMatrix * mvPosition;
    `,
    );
  };
  function plant(x, z, p, near = false) {
    const r = Math.hypot(x - p.x, z - p.z),
      d = p.distance;
    const space = startArea(d) ? (p.lateral < 0 ? 52 : 48) : d > 700 && d < 1195 ? 38 : 24;
    if (r < space) return;
    // Keep the small paddock and entrance gaps clear.
    if (startArea(d) && r < 68 && rand() < 0.74) return;
    if (d > 2200 && d < 2390 && r < 48) return;
    const y = heightAt(x, z) - 0.14;
    const kind = rand() < 0.21 ? 2 : Math.floor(rand() * 2);
    const h =
      ((kind === 2 ? 12.5 : 15) + (near ? 4 : 0) + rand() * (kind === 2 ? 9 : 12)) *
      mix(1, 0.85, smooth(-350, 5, z));
    const w = h * (kind === 2 ? 0.83 : 0.47) * (0.87 + 0.22 * rand());
    const key = Math.floor(x / 270) + ',' + Math.floor(z / 270);
    if (!chunks.has(key)) chunks.set(key, []);
    chunks.get(key).push({ x, y, z, h, w, kind, tint: 0.79 + 0.29 * rand() });
  }
  for (let x = -735; x < 1630; x += 22)
    for (let z = -2300; z < 760; z += 22) {
      const px = x + (rand() - 0.5) * 20,
        pz = z + (rand() - 0.5) * 20;
      const p = track.sample(px, pz),
        d = Math.hypot(px - p.x, pz - p.z);
      if (d > 560 || (d > 110 && rand() < 0.06)) continue;
      plant(px, pz, p);
    }
  for (let d = 0; d < track.length; d += 5.8) {
    const p = track.at(d),
      side = rand() < 0.5 ? -1 : 1;
    const v = offset(p, side * ((startArea(d) ? 48 : 24) + rand() * 40));
    plant(v.x, v.z, track.sample(v.x, v.z), true);
  }
  const matrix = new THREE.Matrix4(),
    col = new THREE.Color();
  chunks.forEach((entries) => {
    const g = new THREE.PlaneGeometry(1, 1);
    g.translate(0, 0.5, 0);
    g.setAttribute(
      'species',
      new THREE.InstancedBufferAttribute(
        Float32Array.from(entries, (v) => v.kind),
        1,
      ),
    );
    const m = new THREE.InstancedMesh(g, mat, entries.length);
    entries.forEach((v, i) => {
      matrix.makeScale(v.w, v.h, v.w).setPosition(v.x, v.y, v.z);
      m.setMatrixAt(i, matrix);
      col.setRGB(v.tint * 1.05, v.tint, v.tint * 0.98);
      m.setColorAt(i, col);
    });
    m.computeBoundingSphere();
    scene.add(m);
  });
}
export function buildLandscape(scene, track) {
  // Poly Haven CC0: Kloofendal 48d Partly Cloudy (Pure Sky) with a Niederwihl Forest horizon.
  textureLoader.load(ASSETS + 'ardennes-daylight.webp', (t) => {
    t.colorSpace = THREE.SRGBColorSpace;
    t.mapping = THREE.EquirectangularReflectionMapping;
    scene.background = t;
  });
  new HDRLoader().load(ASSETS + 'daylight-environment.hdr', (t) => {
    t.mapping = THREE.EquirectangularReflectionMapping;
    scene.environment = t;
    scene.environmentIntensity = 0.55;
  });
  const pos = [],
    uv = [],
    idx = [],
    colors = [],
    step = 19;
  const nx = 146,
    nz = 180;
  const heights = new Float32Array((nx + 1) * (nz + 1)),
    references = track.points.filter((_, i) => i % 14 === 0);
  const c = new THREE.Color();
  for (let zi = 0; zi <= nz; zi++)
    for (let xi = 0; xi <= nx; xi++) {
      const x = -760 + xi * step,
        z = -2400 + zi * step,
        p = track.sample(x, z);
      const h = earthHeight(x, z, p, references);
      heights[zi * (nx + 1) + xi] = h;
      pos.push(x, h, z);
      uv.push(x / 9, z / 9);
      const r = Math.hypot(x - p.x, z - p.z),
        s = 0.88 + 0.11 * Math.cos(x * 0.048 + z * 0.023);
      c.setRGB(s * 0.95, s, s * 0.88).multiplyScalar(1 - smooth(40, 160, r) * 0.35);
      colors.push(c.r, c.g, c.b);
      if (xi < nx && zi < nz) {
        const a = zi * (nx + 1) + xi,
          b = a + nx + 1;
        idx.push(a, b, a + 1, b, b + 1, a + 1);
      }
    }
  const ground = new THREE.Mesh(
    meshGeometry(pos, uv, idx, colors),
    new THREE.MeshLambertMaterial({
      map: texture('grass.webp', true),
      color: 0x9fa876,
      vertexColors: true,
    }),
  );
  ground.receiveShadow = true;
  scene.add(ground);
  function heightAt(x, z) {
    const fx = clamp((x + 760) / step, 0, nx - 0.0001),
      fz = clamp((z + 2400) / step, 0, nz - 0.0001);
    const ix = Math.floor(fx),
      iz = Math.floor(fz),
      u = fx - ix,
      v = fz - iz;
    const a = iz * (nx + 1) + ix,
      b = a + nx + 1;
    if (u + v < 1) return heights[a] + u * (heights[a + 1] - heights[a]) + v * (heights[b] - heights[a]);
    return (
      heights[b + 1] +
      (1 - u) * (heights[b] - heights[b + 1]) +
      (1 - v) * (heights[a + 1] - heights[b + 1])
    );
  }
  timber(scene, track, heightAt);
}

function marksTexture(kind) {
  const c = document.createElement('canvas');
  c.width = kind === 'fence' ? 96 : 512;
  c.height = kind === 'fence' ? 96 : 64;
  const ctx = c.getContext('2d');
  if (kind === 'fence') {
    ctx.strokeStyle = 'rgba(119,126,123,.90)';
    ctx.lineWidth = 2.25;
    for (let i = -96; i < 192; i += 48) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + 96, 96);
      ctx.moveTo(i, 96);
      ctx.lineTo(i + 96, 0);
      ctx.stroke();
    }
  } else {
    for (let i = 0; i < 32; i++)
      for (let j = 0; j < 4; j++) {
        ctx.fillStyle = (i + j) % 2 ? '#292c2e' : '#e4e1d8';
        ctx.fillRect(16 * i, 16 * j, 16, 16);
      }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
function faceTexture(type, word = '') {
  const c = document.createElement('canvas');
  const logo = type === 'gantry',
    wall = type === 'wall';
  c.width = logo ? 1536 : wall ? 1024 : 768;
  c.height = logo ? 192 : wall ? 108 : 192;
  const w = c.width,
    h = c.height,
    ctx = c.getContext('2d');
  ctx.fillStyle = logo ? '#17201f' : wall ? '#e2e0d6' : '#1c2729';
  ctx.fillRect(0, 0, w, h);
  const flag = (x, y, s) => {
    for (let i = 0; i < 4; i++)
      for (let j = 0; j < 3; j++)
        if ((i + j) % 2 === 0) {
          const a = x + i * s + (2 - j) * s * 0.3,
            b = y + j * s;
          ctx.fillRect(a, b, s + 1, s + 1);
        }
  };
  if (logo) {
    ctx.fillStyle = '#ce3637';
    ctx.fillRect(0, 0, 18, h);
    ctx.fillRect(w - 18, 0, 18, h);
    ctx.fillStyle = '#edece4';
    flag(72, 47, 26);
    ctx.textAlign = 'center';
    ctx.font = '700 23px Arial';
    ctx.letterSpacing = '5px';
    ctx.fillText('CIRCUIT DE', w * 0.5, 49);
    ctx.font = 'italic 900 76px Arial';
    ctx.letterSpacing = '-2px';
    ctx.fillText('SPA-FRANCORCHAMPS', w * 0.5, 127);
    ctx.fillStyle = '#f3ca49';
    ctx.fillRect(w - 136, 61, 23, 58);
    ctx.fillStyle = '#cf3037';
    ctx.fillRect(w - 111, 61, 23, 58);
    ctx.fillStyle = '#141516';
    ctx.fillRect(w - 161, 61, 23, 58);
  } else if (wall) {
    ctx.fillStyle = '#292f2e';
    flag(22, 25, 17);
    ctx.font = 'italic 900 46px Arial';
    ctx.textAlign = 'center';
    ctx.fillText('SPA-FRANCORCHAMPS', w * 0.54, h * 0.67);
  } else {
    ctx.fillStyle = '#c33b37';
    ctx.fillRect(0, 0, 14, h);
    ctx.fillStyle = '#efeee5';
    ctx.textAlign = 'center';
    ctx.font = '800 75px Arial';
    ctx.fillText(word, w * 0.5, h * 0.68);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function structures(scene, track) {
  const bins = new Map(),
    box = new THREE.BoxGeometry(1, 1, 1);
  const gridPlane = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const gridPaint = new THREE.MeshLambertMaterial(markingDepth);
  const ordinary = new THREE.MeshStandardMaterial({ roughness: 0.76, metalness: 0.18 });
  const glass = new THREE.MeshStandardMaterial({
    roughness: 0.18,
    metalness: 0.65,
    envMapIntensity: 1.15,
  });
  const emissive = new THREE.MeshBasicMaterial({ toneMapped: false });
  const q = new THREE.Quaternion(),
    matrix = new THREE.Matrix4(),
    sc = new THREE.Vector3();
  function add(v, quat, size, color, material = ordinary) {
    const key = material.id + ':' + Math.floor(v.x / 400) + ',' + Math.floor(v.z / 400);
    if (!bins.has(key)) bins.set(key, { m: material, items: [] });
    bins.get(key).items.push([matrix.compose(v, quat, size).clone(), color]);
  }
  let standBasis = null;
  function station(d) {
    if (!standBasis) return track.at(d);
    const { point, slope } = standBasis,
      dz = d - point.distance;
    return {
      x: point.x + Math.sin(point.heading) * dz,
      z: point.z + Math.cos(point.heading) * dz,
      y: point.y + slope * dz,
      heading: point.heading,
    };
  }
  function block(d, l, h, sx, sy, sz, color, roll = 0, material = ordinary) {
    const p = station(d),
      v = offset(p, l, h);
    const pitch = standBasis
      ? -Math.atan(standBasis.slope)
      : -Math.atan2(track.at(d + 1).y - track.at(d - 1).y, 2);
    q.setFromEuler(new THREE.Euler(pitch, p.heading, roll, 'YXZ'));
    add(v, q, sc.set(sx, sy, sz), color, material);
  }
  function beam(a, b, w, color, depth = w) {
    const v = new THREE.Vector3().subVectors(b, a),
      len = v.length();
    q.setFromUnitVectors(up, v.normalize());
    add(a.clone().lerp(b, 0.5), q, sc.set(w, len, depth), color);
  }
  function post(d, l, h1, h2, w, color, tilt = 0) {
    const p = station(d);
    beam(offset(p, l, h1), offset(p, l + tilt, h2), w, color);
  }
  const cache = new Map();
  function board(d, l, h, w, ht, rot, type, label = '') {
    const p = track.at(d),
      key = type + label,
      v = offset(p, l, h);
    if (!cache.has(key))
      cache.set(
        key,
        new THREE.MeshBasicMaterial({ map: faceTexture(type, label), side: THREE.DoubleSide }),
      );
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, ht), cache.get(key));
    m.rotation.y = p.heading + rot;
    m.position.copy(v);
    scene.add(m);
  }
  // Main straight pit lane, enclosed garages and the glazed hospitality floor.
  for (let d = -215; d <= 144; d += 12) {
    const end = d > 108;
    block(d, -36, 3.9, 12.0, 7.8, 11.94, '#726e66');
    block(d, -29.89, 2.35, 0.28, 4.1, 10.85, '#3b4042');
    block(d, -29.72, 2.12, 0.12, 3.25, 9.66, end ? '#545153' : '#42484a');
    for (let j = 0; j < 4; j++) block(d, -29.62, 1.1 + j * 0.57, 0.06, 0.065, 9.62, '#6a7070');
    block(d, -29.69, 4.43, 0.23, 0.32, 11.85, '#c5b9a4');
    block(d, -29.56, 5.02, 0.55, 0.18, 12.02, '#9d3534');
    block(d, -35.8, 7.3, 12.55, 0.36, 12.04, '#a9ab9f');
    block(d, -30, 6.06, 0.32, 1.83, 11.0, '#4b6570', 0, glass);
    for (let j = -1; j < 2; j++) block(d + 3.7 * j, -29.76, 6.09, 0.22, 1.9, 0.14, '#c1c0b2');
    block(d, -33.2, 7.65, 8.8, 0.23, 12.05, '#616a68', 0.022);
    if (d % 24 === -23) block(d, -29.48, 4.0, 0.14, 0.08, 4.6, '#f4dfad', 0, emissive);
  }
  // A raised race-control suite with deep glazing above the pit complex.
  block(71, -37, 9.05, 11.6, 3.8, 29.1, '#84857f');
  block(71, -31.12, 9.52, 0.32, 2.34, 27.7, '#455762', 0, glass);
  for (let i = -3; i <= 3; i++) block(71 + i * 3.9, -30.9, 9.52, 0.31, 2.4, 0.18, '#bec0b5');
  block(71, -36.0, 11.33, 14.1, 0.38, 31, '#979789');
  // Rows, columns, individual spectators, and diagonal trusses in the grandstand.
  function stand(begin, end, side, base) {
    const sign = Math.sign(side),
      middle = (begin + end) * 0.5;
    const anchor = track.at(middle);
    // Each spectator structure is built on a straight foundation, including on the hillside.
    // Unwrap the start straight's negative distances into the same linear frame as its anchor.
    anchor.distance = middle;
    standBasis = { point: anchor, slope: (track.at(end).y - track.at(begin).y) / (end - begin) };
    const crowdTexture = texture('spectators.webp', true);
    const crowdMat = new THREE.MeshLambertMaterial({
      map: crowdTexture,
      alphaTest: 0.5,
      side: THREE.DoubleSide,
      color: 0xbdbab2,
    });
    for (let row = 0; row < 10; row++) {
      const verts = [],
        uvs = [],
        inds = [],
        l = side + sign * (row * 0.95 - 0.18);
      const h = base + row * 0.51 + 0.41;
      let j = 0;
      for (let d = begin - 4.5; d <= end + 4.5 + 0.01; d += 9) {
        const p = station(d),
          va = offset(p, l, h),
          vb = offset(p, l, h + 1.0);
        verts.push(va.x, va.y, va.z, vb.x, vb.y, vb.z);
        const u = d / 20.3 + row * 0.378;
        uvs.push(u, 0, u, 1);
        if (j > 0) inds.push(j - 2, j - 1, j, j, j - 1, j + 1);
        j += 2;
      }
      const crowd = new THREE.Mesh(meshGeometry(verts, uvs, inds), crowdMat);
      crowd.receiveShadow = true;
      scene.add(crowd);
    }
    for (let d = begin; d <= end; d += 9) {
      for (let row = 0; row < 10; row++) {
        const l = side + sign * row * 0.95,
          h = base + row * 0.51;
        block(d, l, h, 0.96, 0.59, 9.02, '#565d5b');
        if ((d - begin) % 18 === 0 || d + 9 > end) {
          block(d - 4.26, l, h * 0.5 - 2.75, 0.96, h + 5.5, 0.46, '#70716a');
        }
        block(d, l - sign * 0.16, h + 0.36, 0.54, 0.21, 8.95, row % 3 ? '#697573' : '#926b65');
      }
      if ((d - begin) % 18 === 0) {
        post(d, side + sign * 9.5, 0, base + 10, 0.26, '#555e5f');
        const p = station(d),
          a = side + sign * 9.5,
          b = side - sign * 2.4;
        beam(offset(p, a, base + 9.9), offset(p, b, base + 8.45), 0.18, '#8a9290');
        beam(offset(p, a, base + 7.7), offset(p, b, base + 8.45), 0.19, '#545f5e');
        beam(offset(p, a, base + 7.7), offset(p, a - sign * 5, base + 9.32), 0.1, '#68706c');
      }
      block(d, side + sign * 3.8, base + 9.31, 13.65, 0.26, 9.08, '#636f71', sign * 0.13);
      block(d, side - sign * 2.95, base + 8.45, 0.23, 0.42, 9.09, '#979c97');
    }
    standBasis = null;
  }
  stand(-127, 125, 21.4, 0.7);
  stand(921, 993, 28.5, 0.7);
  // Lattice gantry bearing the circuit's name, Belgian colours and start lamps.
  const bridge = 54,
    mid = track.at(bridge),
    left = mid.barrierPositive + 1,
    right = -mid.barrierNegative - 1;
  for (const l of [left, right]) {
    post(bridge, l, -0.1, 7.5, 0.39, '#8c9698');
    post(bridge + 1.27, l, -0.1, 7.5, 0.28, '#748084');
    for (let h = 0; h < 7; h += 1.35) {
      beam(offset(mid, l, h), offset(track.at(bridge + 1.27), l, h + 1.35), 0.095, '#969d9a');
      beam(offset(track.at(bridge + 1.27), l, h), offset(mid, l, h + 1.35), 0.095, '#969d9a');
    }
  }
  const span = left - right,
    center = (left + right) * 0.5;
  block(bridge, center, 6.48, span + 0.9, 2.28, 1.05, '#242c2d');
  board(bridge - 0.55, center, 6.51, span + 0.6, 2.13, Math.PI, 'gantry');
  block(bridge, center, 5.29, span + 0.7, 0.15, 1.23, '#929a96');
  for (let i = 0; i < 5; i++) {
    const l = 1.18 - i * 0.59;
    block(bridge, l, 4.83, 0.44, 0.72, 0.34, '#191e1e');
    block(bridge - 0.18, l, 4.97, 0.2, 0.2, 0.035, '#6d2829');
    block(bridge - 0.18, l, 4.7, 0.2, 0.2, 0.035, '#353b33');
  }
  // Flat grid marks follow the pitch of the start straight.
  for (let i = 0; i < 24; i++) {
    const d = 18 - i * 8.5,
      l = i % 2 ? -3.25 : 3.25;
    block(d, l, MARK_HEIGHT, 2.25, 1, 0.12, '#dedccd', 0, gridPaint);
    block(d - 1.3, l - 1.08, MARK_HEIGHT, 0.1, 1, 2.67, '#dedccd', 0, gridPaint);
    block(d - 1.3, l + 1.08, MARK_HEIGHT, 0.1, 1, 2.67, '#dedccd', 0, gridPaint);
    if (i % 2 === 0) block(d + 1.02, l, MARK_HEIGHT, 0.8, 1, 0.1, '#d4ac50', 0, gridPaint);
  }
  // Light poles, armco posts, striped marshals' stations and braking markers.
  for (let d = -204; d < 209; d += 42) {
    const l = -23.9;
    post(d, l, 0, 9.25, 0.2, '#737b78');
    const p = track.at(d);
    beam(offset(p, l, 9.2), offset(p, l + 2.9, 9.82), 0.14, '#9ba39a');
    block(d, l + 2.9, 9.77, 0.75, 0.18, 1.52, '#38413e');
    block(d, l + 2.9, 9.66, 0.62, 0.07, 1.35, '#f3ddb1', 0, emissive);
  }
  for (let d = 0; d < track.length; d += 5.8) {
    const p = track.at(d);
    for (const s of [-1, 1]) {
      const l = s * (s > 0 ? p.barrierPositive : p.barrierNegative);
      const pit = startArea(d) && s === -1;
      if (!pit) post(d, l + s * 0.24, -0.1, 0.93, 0.13, '#858d86');
      if ((d < 270 || d > 6510 || (d > 840 && d < 1210)) && Math.round(d / 5.8) % 2 === 0) {
        post(d, l + s * 0.16, 0.6, 3.03, 0.095, '#6e7671');
        post(d, l + s * 0.16, 3, 3.45, 0.075, '#7a817b', -s * 0.27);
      }
    }
  }
  for (const d of [210, 883, 2220, 2830, 3590, 4245, 4810, 6040, 6588]) {
    const right = d === 883 || d === 3590 ? 1 : -1;
    [150, 100, 50].forEach((dist) => {
      const p = track.at(d - dist),
        l = right * (right > 0 ? p.barrierPositive + 0.65 : p.barrierNegative + 0.65);
      post(d - dist, l, 0, 2.25, 0.11, '#777f75');
      board(d - dist, l, 1.87, 2.45, 1.0, Math.PI, 'corner', String(dist));
    });
  }
  for (const [d, l, word] of [
    [202, 16, 'LA SOURCE'],
    [902, -17, 'EAU ROUGE'],
    [1162, 17, 'RAIDILLON'],
    [2203, -17, 'LES COMBES'],
    [3635, 17, 'POUHON'],
    [6004, -17, 'BLANCHIMONT'],
  ]) {
    post(d, l, 0, 2.65, 0.18, '#737c76');
    board(d, l, 2.2, 4.8, 1.2, Math.PI, 'corner', word);
  }
  for (let d = -164; d < 146; d += 21) {
    const p = track.at(d);
    board(d, -p.barrierNegative + 0.07, 0.69, 8.7, 0.8, Math.PI / 2, 'wall');
  }
  for (const [d, s] of [
    [410, 1],
    [910, -1],
    [1540, 1],
    [2311, -1],
    [2923, 1],
    [3670, -1],
    [4530, 1],
    [5160, -1],
    [6090, 1],
    [6610, 1],
  ]) {
    const p = track.at(d),
      l = s * (s > 0 ? p.barrierPositive + 3 : p.barrierNegative + 3);
    block(d, l, 1.36, 2.8, 2.72, 3.7, '#a39c87');
    block(d, l, 2.84, 3.3, 0.23, 4.2, '#525c5b');
    block(d, l - s * 1.42, 1.64, 0.06, 0.94, 3.16, '#45585a', 0, glass);
    block(d, l, 3.2, 0.32, 0.6, 0.32, '#df6d31');
  }
  for (const { m, items } of bins.values()) {
    const inst = new THREE.InstancedMesh(m === gridPaint ? gridPlane : box, m, items.length);
    const col = new THREE.Color();
    items.forEach(([matrix, color], i) => {
      inst.setMatrixAt(i, matrix);
      inst.setColorAt(i, col.set(color));
    });
    inst.castShadow = m !== emissive && m !== gridPaint;
    inst.receiveShadow = true;
    inst.computeBoundingSphere();
    scene.add(inst);
  }
}

export function addRoadMeshes(scene, ground, materials) {
  const position = new THREE.BufferAttribute(ground.positions, 3);
  const normal = new THREE.BufferAttribute(ground.normals, 3);
  const uv = new THREE.BufferAttribute(ground.uvs, 2);
  const index = new THREE.BufferAttribute(ground.indices, 1);
  // Share the GPU buffers while culling the portions of the 7 km circuit
  // outside the camera's view.
  for (const { groups, low, high } of ground.sections) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', position);
    geo.setAttribute('normal', normal);
    geo.setAttribute('uv', uv);
    geo.setIndex(index);
    groups.forEach(({ start, count }, i) => geo.addGroup(start, count, i));
    geo.boundingBox = new THREE.Box3(new THREE.Vector3(...low), new THREE.Vector3(...high));
    geo.boundingSphere = geo.boundingBox.getBoundingSphere(new THREE.Sphere());
    const road = new THREE.Mesh(geo, groups.map(({ material }) => materials[material]));
    road.receiveShadow = true;
    scene.add(road);
  }
}

export function buildRaceway(scene, track) {
  const cache = new Map();
  const paint = (color) => {
    if (!cache.has(color))
      cache.set(color, new THREE.MeshLambertMaterial({ color, side: THREE.DoubleSide }));
    return cache.get(color);
  };
  const grass = texture('grass.webp', true),
    asphalt = texture('circuit-asphalt.webp', true);
  const verge = new THREE.MeshLambertMaterial({ map: grass, color: 0xa9b5a0, side: THREE.DoubleSide });
  const asphaltMat = new THREE.MeshStandardMaterial({
    map: asphalt,
    color: 0xc5c5b9,
    roughness: 0.92,
    metalness: 0.035,
    side: THREE.DoubleSide,
  });
  function strip(from, to, step, edges, mat, uvFn, shadow = false) {
    const pos = [],
      uv = [],
      idx = [];
    const rows = Array.isArray(step) ? step : null;
    const n = rows ? rows.length - 1 : Math.ceil((to - from) / step);
    for (let i = 0; i <= n; i++) {
      const d = rows ? rows[i].distance : mix(from, to, i / n),
        p = track.at(d),
        [a, ha, b, hb] = edges(p, d);
      const va = offset(p, a, ha),
        vb = offset(p, b, hb);
      pos.push(va.x, va.y, va.z, vb.x, vb.y, vb.z);
      if (uvFn) uv.push(...uvFn(a, b, d, ha, hb));
      else uv.push(a / 6, d / 6, b / 6, d / 6);
      if (i < n) {
        const j = i * 2;
        idx.push(j, j + 2, j + 1, j + 1, j + 2, j + 3);
      }
    }
    const m = new THREE.Mesh(meshGeometry(pos, uv, idx), mat);
    m.receiveShadow = true;
    m.castShadow = shadow;
    scene.add(m);
  }
  const all = track.length;
  const ground = driveableSurfaceMesh(track);
  addRoadMeshes(scene, ground, {
    asphalt: asphaltMat, grass: verge, paint: paint('#437667'),
    kerbRed: paint('#b73533'), kerbYellow: paint('#e7b244'),
  });
  for (const s of [-1, 1]) {
    const boundary = (p) => (s > 0 ? p.barrierPositive : p.barrierNegative);
    const extent = (p, extra) =>
      Math.min(boundary(p) + extra, s * p.curvature > 0 ? 0.975 / (s * p.curvature) : Infinity);
    strip(0, all, ground.rows, (p) => [s * extent(p, 4), -0.065, s * extent(p, 7), -0.075], verge);
    strip(0, all, ground.rows, (p) => [s * extent(p, 7), -0.075, s * extent(p, 15), -1.5], verge);
    strip(
      0,
      all,
      ground.rows,
      (p) => [s * (halfRoadWidth(p, s) - EDGE_LINE_INSETS[0]), MARK_HEIGHT, s * (halfRoadWidth(p, s) - EDGE_LINE_INSETS[1]), MARK_HEIGHT],
      Object.assign(paint('#e7e4d9'), markingDepth),
    );
    // The rolled double-wave shape gives the metal rail a highlight on each fold.
    const prof = [
      [0.19, 0.14],
      [0.27, 0],
      [0.36, 0.13],
      [0.46, 0.13],
      [0.55, 0],
      [0.64, 0.13],
      [0.72, 0.13],
      [0.82, 0],
      [0.88, 0.08],
    ];
    const greys = [
      '#7f8985',
      '#a7afac',
      '#a0a7a6',
      '#8c9591',
      '#b6bab7',
      '#929b98',
      '#afb7b3',
      '#969f9a',
    ];
    for (let k = 1; k < prof.length; k++) {
      const [y1, o1] = prof[k - 1],
        [y2, o2] = prof[k];
      strip(
        0,
        all,
        5.4,
        (p) => [s * (boundary(p) + o1), y1, s * (boundary(p) + o2), y2],
        paint(greys[k - 1]),
      );
    }
  }
  const pitWall = paint('#c2bfb6');
  strip(-235, 191, 4, (p) => [-p.barrierNegative, 0, -p.barrierNegative, 1.04], pitWall);
  strip(
    -235,
    191,
    4,
    (p) => [-p.barrierNegative, 1.04, -p.barrierNegative - 0.46, 1.04],
    paint('#cdc9ba'),
  );
  strip(-233, 192, 4, (p) => [-p.barrierNegative - 0.01, 0, -31, 0], asphaltMat);
  for (const l of [-14.6, -22.3]) {
    strip(-223, 180, 1, () => [l, MARK_HEIGHT, l + 0.18, MARK_HEIGHT], Object.assign(paint('#d6d2c4'), markingDepth));
  }
  strip(-215, 145, 1, () => [-28.1, MARK_HEIGHT, -27.76, MARK_HEIGHT], Object.assign(paint('#c3a94d'), markingDepth));
  const fenceMat = new THREE.MeshBasicMaterial({
    map: marksTexture('fence'),
    transparent: true,
    opacity: 0.52,
    depthWrite: false,
    side: THREE.DoubleSide,
    color: 0xa8aca7,
  });
  for (const [a, b] of [
    [-230, 238],
    [835, 1200],
    [6510, 6675],
  ])
    for (const s of [-1, 1]) {
      strip(
        a,
        b,
        4,
        (p) => {
          const l = s * ((s > 0 ? p.barrierPositive : p.barrierNegative) + 0.18);
          return [l, 0.83, l, 3.03];
        },
        fenceMat,
        (_a, _b, d, h1, h2) => [d / 0.89, h1 / 0.89, d / 0.89, h2 / 0.89],
      );
    }
  // A translucent rubbered-in racing line and individual braking streaks.
  const rubber = new THREE.MeshBasicMaterial({
    ...markingDepth,
    color: 0x202123,
    transparent: true,
    opacity: 0.035,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const lane = (d) => Math.sin(d * 0.0056 + 0.8) * 1.75 + Math.sin(d * 0.016) * 0.76;
  for (const l of [-0.85, 0.87]) {
    strip(0, all, ground.rows, (_p, d) => [lane(d) + l - 0.35, MARK_HEIGHT, lane(d) + l + 0.35, MARK_HEIGHT], rubber);
  }
  const rand = seeded(2410),
    pv = [],
    pi = [];
  for (const spot of [165, 865, 2090, 2750, 3510, 4170, 4720, 5920, 6490]) {
    for (let k = 0; k < 18; k++) {
      const begin = spot + rand() * 62,
        len = 9 + rand() * 32,
        x = (rand() - 0.5) * 6,
        sway = (rand() - 0.5) * 0.68,
        wide = 0.022 + rand() * 0.11;
      const base = pv.length / 3, segments = Math.ceil(len);
      for (let i = 0; i <= segments; i++) {
        const t = i / segments,
          p = track.at(begin + len * t),
          l = x + sway * t * t;
        const a = offset(p, l, MARK_HEIGHT),
          b = offset(p, l + wide * Math.sin(t * Math.PI), MARK_HEIGHT);
        pv.push(a.x, a.y, a.z, b.x, b.y, b.z);
        if (i < segments) {
          const j = base + i * 2;
          pi.push(j, j + 2, j + 1, j + 1, j + 2, j + 3);
        }
      }
    }
  }
  const skid = new THREE.Mesh(
    meshGeometry(pv, [], pi),
    new THREE.MeshBasicMaterial({
      ...markingDepth,
      color: 0x202126,
      transparent: true,
      opacity: 0.17,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );
  scene.add(skid);
  strip(
    -0.44,
    0.44,
    0.44,
    (p) => [-p.rightWidth + 0.35, MARK_HEIGHT, p.leftWidth - 0.35, MARK_HEIGHT],
    new THREE.MeshLambertMaterial({ ...markingDepth, map: marksTexture('line'), side: THREE.DoubleSide }),
    (_a, _b, d) => [0, (d + 0.44) / 0.88, 1, (d + 0.44) / 0.88],
  );
  structures(scene, track);
}
