import { Vector3 } from 'three';
import { CAYMAN_ATLAS_URL, DEFAULT_LIVERY, GRID_PREVIEW_URL } from './cayman-livery.js';
import { VEHICLE_SPEC } from './vehicle-spec.js';
import { createTrack } from './track.js';
import { driveableSurfaceMesh, EDGE_LINE_INSETS, KERB_INNER_EDGE, MARK_HEIGHT } from './road-surface.js';
import { createPhysics } from './physics.js';
import { createRaceCamera } from './chase-camera.js';
import { createSoftwareLookCar } from './software-look-car.js';
import { createSmokeImage, createTireSmoke } from './tire-smoke.js';

const ASSETS = (import.meta.env?.BASE_URL || '/') + 'assets/';
const TAU = Math.PI * 2;
const clamp = (n, low, high) => Math.max(low, Math.min(high, n));

// Baked from createCar at each gameplay camera. Pixel anchors project the axle reference points.
const CAYMAN_VIEWS = [
  { body: [0, 0, 820, 595], anchor: [410.0, 424.623], metresPerPixel: 0.00313574, stop: [0, 598, 616, 48, 102, 215], reverse: [0, 649, 420, 10, 200, 257] },
  { body: [0, 662, 1440, 249], anchor: [720.0, 227.839], metresPerPixel: 0.00151653 },
  { body: [0, 914, 486, 375], anchor: [243.0, 284.82], metresPerPixel: 0.00508639, stop: [0, 1292, 366, 32, 60, 162], reverse: [0, 1327, 240, 4, 123, 191] },
];

function loadImage(url) {
  const image = new Image();
  return new Promise((resolve) => {
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = url;
  });
}
function offset(p, lateral = 0, height = 0) {
  return {
    x: p.x + Math.cos(p.heading) * lateral,
    y: p.y + height,
    z: p.z - Math.sin(p.heading) * lateral,
  };
}

export function makeScenery(track, mesh) {
  // Keep scenery sorting at about three metres, with every road triangle taken
  // from the same indexed mesh as the hardware renderer and the wheel rays.
  const stations = [0];
  for (let i = 1; i < mesh.rows.length - 1; i++) {
    if (mesh.rows[i].distance - mesh.rows[stations.at(-1)].distance >= 2.8) stations.push(i);
  }
  stations.push(mesh.rows.length - 1);
  const count = stations.length - 1;
  const cursor = Object.fromEntries(mesh.groups.map(g => [g.material, g.start]));
  function vertex(id) {
    const i = 3 * id;
    return { x: mesh.positions[i], y: mesh.positions[i + 1], z: mesh.positions[i + 2] };
  }
  // The asphalt band's two end vertices sit just inboard of the kerbs.
  // Interpolate the paint along that actual mesh row on both shoulders.
  const edgeRows = mesh.rows.map(({ bands }) => {
    const a = vertex(bands[3]), b = vertex(bands[4]);
    const width = Math.hypot(a.x - b.x, a.z - b.z);
    return [[a, b], [b, a]].map(([from, to]) => EDGE_LINE_INSETS.map(inset => {
      const t = (inset + KERB_INNER_EDGE) / width;
      return { x: from.x + (to.x - from.x) * t, y: from.y + MARK_HEIGHT, z: from.z + (to.z - from.z) * t };
    }));
  });
  const road = [],
    trees = [];
  let seed = 9721;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const rows = stations.map((id) => {
    const station = mesh.rows[id];
    const p = track.at(station.distance);
    const pit = p.distance < 182 || p.distance > track.length - 211;
    const row = {
      p,
      pit,
      left: offset(p, -p.rightWidth),
      right: offset(p, p.leftWidth),
      grassL: vertex(station.bands[0]),
      grassR: vertex(station.bands[7]),
      hillL: offset(p, -125, pit ? 2 : 10),
      hillR: offset(p, 125, pit ? 2 : 10),
      rails: [],
      pits: [],
    };
    for (const side of [-1, 1]) {
      const rail = side * (side < 0 ? p.barrierNegative : p.barrierPositive);
      row.rails.push([offset(p, rail, 0.19), offset(p, rail, 0.56), offset(p, rail, 0.77)]);
    }
    if (pit) {
      // The garage fascia, upper glass and projecting roof run alongside the pit wall.
      for (const [lat, height] of [
        [-26, 0],
        [-26, 3.2],
        [-25.6, 3.5],
        [-25.6, 5.6],
        [-24, 5.8],
        [-24, 6.25],
        [-32, 6.25],
      ]) {
        row.pits.push(offset(p, lat, height));
      }
    }
    return row;
  });
  for (let i = 0; i < count; i++) {
    const a = rows[i],
      b = rows[i + 1];
    const first = stations[i], end = stations[i + 1];
    const faces = new Map(), seams = new Map();
    for (let row = first; row < end; row++) {
      const current = mesh.rows[row], next = mesh.rows[row + 1];
      current.materials.forEach((material, band) => {
        const triangles = current.bands[band + 1] - current.bands[band] +
          next.bands[band + 1] - next.bands[band];
        if (!faces.has(material)) faces.set(material, [cursor[material], 0]);
        faces.get(material)[1] += triangles * 3;
        cursor[material] += triangles * 3;
        // Only independently filled paths need an undercoat. All interior
        // triangles of a single fill already share full pixel coverage.
        if (!seams.has(material)) seams.set(material, []);
        const edges = seams.get(material);
        if (row === first || mesh.rows[row - 1].materials[band] !== material) {
          const begin = current.bands[band], end = current.bands[band + 1];
          // The asphalt is a straight line across each row. The kerb crown
          // needs all its samples; preserve the curved verge profile too.
          if (material === 'asphalt') edges.push(begin, end);
          else for (let v = begin; v < end; v++) edges.push(v, v + 1);
        }
        if (band && current.materials[band - 1] !== material) edges.push(current.bands[band], next.bands[band]);
      });
    }
    const edges = edgeRows.slice(first, end + 1);
    const markings = [0, 1].map(side => [
      ...edges.map(row => row[side][0]),
      ...edges.map(row => row[side][1]).reverse(),
    ]);
    road.push({ type: 'road', p: a.p, a, b, index: i, faces, seams, markings, length: mesh.rows[end].distance - mesh.rows[first].distance });
    if (i % 4) continue;
    for (const sign of [-1, 1]) {
      for (let band = 0; band < 2; band++) {
        const gap = (a.pit ? 61 : 23) + random() * 19 + band * 34;
        const heightAtTree = Math.max(0, (gap - 26) / 99) * (a.pit ? 2 : 10);
        const p = offset(a.p, sign * gap, heightAtTree - 0.22);
        const height = (band ? 19 : 15) + random() * 12;
        trees.push({
          type: 'tree',
          p,
          height,
          width: height * (0.38 + random() * 0.14),
          species: Math.floor(random() * 3),
        });
      }
    }
  }
  return [...road, ...trees];
}

export async function createSoftwareGame(canvas, preferences = {}, onSurfaceReady) {
  const output = canvas.getContext('2d', { alpha: false });
  if (!output) throw new Error('无法创建 Canvas 2D 画面');
  const world = document.createElement('canvas');
  const ctx = world.getContext('2d', { alpha: false });
  let uiLayer;
  function sizeScreen() {
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const width = Math.round(Math.max(1, canvas.clientWidth) * ratio);
    const height = Math.round(Math.max(1, canvas.clientHeight) * ratio);
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
  }
  function present(ui) {
    sizeScreen();
    if (ui !== undefined) uiLayer = ui;
    output.drawImage(world, 0, 0, canvas.width, canvas.height);
    if (uiLayer) output.drawImage(uiLayer, 0, 0, canvas.width, canvas.height);
  }
  onSurfaceReady?.(present, canvas);
  const track = createTrack(null);
  const lookCar = createSoftwareLookCar(preferences.livery ?? DEFAULT_LIVERY);
  const [physics, sky, forest, asphalt, grass, baseCar, preview] = await Promise.all([
    createPhysics(track),
    loadImage(ASSETS + 'track/ardennes-daylight.webp'),
    loadImage(ASSETS + 'track/ardenne-woodland.webp'),
    loadImage(ASSETS + 'track/circuit-asphalt.webp'),
    loadImage(ASSETS + 'track/grass.webp'),
    loadImage(CAYMAN_ATLAS_URL),
    loadImage(GRID_PREVIEW_URL),
  ]);
  const mesh = driveableSurfaceMesh(track);
  const scenery = makeScenery(track, mesh);
  const projected = new Float32Array(mesh.positions.length);
  const seen = new Uint32Array(mesh.positions.length / 3);
  const colors = { asphalt: '#66686a', grass: '#798d53', paint: '#498775', kerbRed: '#c04f43', kerbYellow: '#dfac4b' };
  let drawNumber = 0;
  const cameraPose = createRaceCamera(track);
  const carAnchor = new Vector3();
  const smoke = createTireSmoke();
  const smokeImage = createSmokeImage();
  const asphaltPattern = asphalt && ctx.createPattern(asphalt, 'repeat');
  const grassPattern = grass && ctx.createPattern(grass, 'repeat');
  const patternMatrix = new DOMMatrix();
  let state = physics.getState(),
    cameraIndex = preferences.camera || 0,
    quality = preferences.quality || 'high';
  let w = 0,
    h = 0,
    ratio = 1,
    yaw = state.heading,
    pitch = 0,
    snap = true;
  let sinYaw, cosYaw, sinPitch, cosPitch, cameraX, cameraY, cameraZ, focal;
  let lookYaw = 0;
  let worldDirty = true, lastDriving, lastReady, carImage = baseCar, previewOverlay = null;
  let activeLivery = DEFAULT_LIVERY, liveryRequest = 0;

  async function setLivery(livery = DEFAULT_LIVERY) {
    const request = ++liveryRequest;
    if (livery.id === activeLivery.id) return;
    const [tint, grid] = await Promise.all([
      livery.atlasOverlayUrl && loadImage(livery.atlasOverlayUrl),
      livery.previewOverlayUrl && loadImage(livery.previewOverlayUrl),
    ]);
    if (request !== liveryRequest) return;
    carImage = baseCar;
    if (baseCar && tint) {
      const sheet = document.createElement('canvas');
      sheet.width = baseCar.width;
      sheet.height = baseCar.height;
      const layers = sheet.getContext('2d');
      layers.drawImage(baseCar, 0, 0);
      // The overlay holds changed RGB values; preserve the base car's edge alpha.
      layers.globalCompositeOperation = 'source-atop';
      layers.drawImage(tint, 0, 0);
      carImage = sheet;
    }
    activeLivery = livery;
    lookCar.setLivery(livery);
    previewOverlay = grid;
    worldDirty = true;
  }
  await Promise.all([setLivery(preferences.livery ?? DEFAULT_LIVERY), lookCar.ready]);

  function resize() {
    const width = Math.max(1, canvas.clientWidth || canvas.width),
      height = Math.max(1, canvas.clientHeight || canvas.height);
    const dpr =
      quality === 'high'
        ? Math.min(1.4, window.devicePixelRatio || 1, 1750 / width)
        : Math.min(1, 1250 / width);
    if (width === w && height === h && dpr === ratio) return;
    w = width;
    h = height;
    ratio = dpr;
    world.width = Math.max(1, Math.round(w * ratio));
    world.height = Math.max(1, Math.round(h * ratio));
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    worldDirty = true;
  }
  function camera(pose, dt) {
    const view = cameraPose(pose, cameraIndex, w / h, dt, snap);
    lookYaw = view.lookYaw;
    yaw = view.yaw;
    pitch = view.pitch;
    sinYaw = Math.sin(yaw);
    cosYaw = Math.cos(yaw);
    sinPitch = Math.sin(pitch);
    cosPitch = Math.cos(pitch);
    cameraX = view.x;
    cameraY = view.y;
    cameraZ = view.z;
    focal = h / (2 * Math.tan((view.fov * Math.PI) / 360));
    snap = false;
  }
  function view(p) {
    const x = p.x - cameraX,
      z = p.z - cameraZ,
      y = p.y - cameraY;
    const forward = x * sinYaw + z * cosYaw;
    return {
      x: -x * cosYaw + z * sinYaw,
      y: y * cosPitch - forward * sinPitch,
      z: forward * cosPitch + y * sinPitch,
    };
  }
  function screen(v) {
    return { x: w * 0.5 + (focal * v.x) / v.z, y: h * 0.5 - (focal * v.y) / v.z };
  }
  function polygon(vertices, color) {
    let points = vertices.map(view);
    if (points.some((p) => p.z < 0.45)) {
      const clipped = [];
      for (let i = 0; i < points.length; i++) {
        const a = points[i],
          b = points[(i + 1) % points.length];
        if (a.z >= 0.45) clipped.push(a);
        if (a.z >= 0.45 !== b.z >= 0.45) {
          const t = (0.45 - a.z) / (b.z - a.z);
          clipped.push({ x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y), z: 0.45 });
        }
      }
      points = clipped;
    }
    if (points.length < 3) return null;
    points = points.map(screen);
    if (
      points.every((p) => p.x < 0) ||
      points.every((p) => p.x > w) ||
      points.every((p) => p.y < 0) ||
      points.every((p) => p.y > h)
    )
      return null;
    ctx.beginPath();
    points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    return points;
  }
  function line(a, b, color, thickness) {
    const c = view(a),
      d = view(b);
    if (c.z < 0.6 || d.z < 0.6) return;
    const p = screen(c),
      q = screen(d);
    ctx.strokeStyle = color;
    ctx.lineWidth = clamp((focal * thickness) / Math.min(c.z, d.z), 0.38, 25);
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(q.x, q.y);
    ctx.stroke();
  }
  function textureQuad(points, pattern, image, span, row, meters, opacity) {
    if (points?.length !== 4 || !pattern) return;
    const [a, b, , d] = points;
    const u = (span * image.width) / meters,
      v = (row.length * image.height) / meters;
    patternMatrix.a = (b.x - a.x) / u;
    patternMatrix.b = (b.y - a.y) / u;
    patternMatrix.c = (d.x - a.x) / v;
    patternMatrix.d = (d.y - a.y) / v;
    const longitudinal = ((row.p.distance / meters) % 1) * image.height;
    patternMatrix.e = a.x - patternMatrix.c * longitudinal;
    patternMatrix.f = a.y - patternMatrix.d * longitudinal;
    pattern.setTransform(patternMatrix);
    ctx.globalAlpha = opacity;
    ctx.fillStyle = pattern;
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  function projectVertex(id) {
    const i = 3 * id;
    if (seen[id] !== drawNumber) {
      const x = mesh.positions[i] - cameraX, y = mesh.positions[i + 1] - cameraY, z = mesh.positions[i + 2] - cameraZ;
      const forward = x * sinYaw + z * cosYaw;
      const depth = forward * cosPitch + y * sinPitch;
      // Homogeneous screen coordinates also allow exact near-plane clipping.
      projected[i] = (-x * cosYaw + z * sinYaw) * focal + w * 0.5 * depth;
      projected[i + 1] = -(y * cosPitch - forward * sinPitch) * focal + h * 0.5 * depth;
      projected[i + 2] = depth;
      seen[id] = drawNumber;
    }
    return i;
  }
  function addTriangle(a, b, c) {
    const za = projected[a + 2], zb = projected[b + 2], zc = projected[c + 2];
    const near = 0.45;
    if (za < near && zb < near && zc < near) return;
    if (za >= near && zb >= near && zc >= near) {
      ctx.moveTo(projected[a] / za, projected[a + 1] / za);
      ctx.lineTo(projected[b] / zb, projected[b + 1] / zb);
      ctx.lineTo(projected[c] / zc, projected[c + 1] / zc);
    } else {
      let previous = c, first = true;
      for (const next of [a, b, c]) {
        const from = projected[previous + 2], to = projected[next + 2];
        if ((from >= near) !== (to >= near)) {
          const t = (near - from) / (to - from);
          const x = (projected[previous] + t * (projected[next] - projected[previous])) / near;
          const y = (projected[previous + 1] + t * (projected[next + 1] - projected[previous + 1])) / near;
          if (first) ctx.moveTo(x, y); else ctx.lineTo(x, y);
          first = false;
        }
        if (to >= near) {
          const x = projected[next] / to, y = projected[next + 1] / to;
          if (first) ctx.moveTo(x, y); else ctx.lineTo(x, y);
          first = false;
        }
        previous = next;
      }
    }
    ctx.closePath();
  }
  function paintRoadSeams(visible) {
    // Two separately antialiased half-pixels composited over the landscape
    // leave 25% of the background visible. Cover just their common edge
    // before filling the road; its projected world geometry stays unchanged.
    const paths = new Map();
    for (const { item } of visible) {
      if (item.type !== 'road') continue;
      for (const [material, edges] of item.seams) {
        if (!paths.has(material)) paths.set(material, new Path2D());
        const path = paths.get(material);
        for (let i = 0; i < edges.length; i += 2) {
          const a = projectVertex(edges[i]), b = projectVertex(edges[i + 1]);
          const za = projected[a + 2], zb = projected[b + 2];
          if (za < 0.45 && zb < 0.45) continue;
          const ta = za < 0.45 ? (0.45 - za) / (zb - za) : 0;
          const tb = zb < 0.45 ? (0.45 - zb) / (za - zb) : 0;
          const dx = projected[b] - projected[a], dy = projected[b + 1] - projected[a + 1];
          path.moveTo((projected[a] + ta * dx) / Math.max(za, 0.45), (projected[a + 1] + ta * dy) / Math.max(za, 0.45));
          path.lineTo((projected[b] - tb * dx) / Math.max(zb, 0.45), (projected[b + 1] - tb * dy) / Math.max(zb, 0.45));
        }
      }
    }
    ctx.lineWidth = 2.8 / ratio;
    for (const [material, path] of paths) {
      ctx.strokeStyle = colors[material];
      ctx.stroke(path);
    }
  }
  function roadSegment(r, depth) {
    const { a, b } = r;
    for (const [material, [start, count]] of r.faces) {
      ctx.beginPath();
      for (let i = start; i < start + count; i += 3) {
        addTriangle(projectVertex(mesh.indices[i]), projectVertex(mesh.indices[i + 1]), projectVertex(mesh.indices[i + 2]));
      }
      ctx.fillStyle = colors[material];
      ctx.fill();
      if (material === 'asphalt' && depth < 240 || material === 'grass' && depth < 135) {
        const quad = [a.left, a.right, b.right, b.left].map(view);
        if (quad.every(p => p.z > 0.45)) {
          const paved = material === 'asphalt';
          textureQuad(quad.map(screen), paved ? asphaltPattern : grassPattern, paved ? asphalt : grass,
            a.p.width, r, paved ? 6.5 : 6, paved ? 0.55 : 0.34);
        }
      }
    }
    for (const marking of r.markings) polygon(marking, '#d8d8c9');
    if (r.index === 0) {
      const before = track.at(-0.35),
        after = track.at(0.35),
        mid = track.at(0);
      for (let k = 0; k < 20; k++) {
        const u = a.p.width * k / 20 - a.p.rightWidth,
          v = u + a.p.width / 20;
        for (const [from, to, parity] of [
          [before, mid, 0],
          [mid, after, 1],
        ]) {
          polygon(
            [offset(from, u), offset(from, v), offset(to, v), offset(to, u)],
            (k + parity) % 2 ? '#252627' : '#e8e3d4',
          );
        }
      }
    }
    for (let side = 0; side < 2; side++) {
      const x = a.rails[side],
        y = b.rails[side];
      polygon([x[0], x[2], y[2], y[0]], '#909695');
      line(x[2], y[2], '#c4c2b9', 0.09);
      line(x[1], y[1], '#5e6867', 0.065);
      if (depth < 100) line(x[0], x[2], '#57615e', 0.11);
    }
    if (a.pit && b.pit) {
      const colors = ['#747575', '#aeaba3', '#475560', '#a6a39a', '#484a4d', '#818184'];
      for (let i = 0; i < colors.length; i++) {
        polygon([a.pits[i], a.pits[i + 1], b.pits[i + 1], b.pits[i]], colors[i]);
      }
      line(a.pits[0], a.pits[1], '#484b4c', 0.19);
      line(a.pits[2], a.pits[3], '#a8a59c', 0.1);
    }
  }
  function background() {
    const horizon = h * 0.5 + focal * Math.tan(pitch);
    if (sky) {
      const vfov = 2 * Math.atan(h / (2 * focal)),
        hfov = 2 * Math.atan(w / (2 * focal));
      const sw = (w * TAU) / hfov,
        sh = (h * Math.PI) / vfov;
      // The Three.js equirectangular map places +Z at u=0.75.
      const u = (((0.75 - yaw / TAU) % 1) + 1) % 1;
      const x = w * 0.5 - u * sw,
        y = horizon - 0.5 * sh;
      ctx.drawImage(sky, x, y, sw, sh);
      if (x > 0) ctx.drawImage(sky, x - sw, y, sw, sh);
      if (x + sw < w) ctx.drawImage(sky, x + sw, y, sw, sh);
    } else {
      const clearSky = ctx.createLinearGradient(0, 0, 0, Math.max(1, horizon));
      clearSky.addColorStop(0, '#5ea9de');
      clearSky.addColorStop(1, '#d4eaf3');
      ctx.fillStyle = clearSky;
      ctx.fillRect(0, 0, w, h);
    }
    for (let layer = 0; layer < 2; layer++) {
      ctx.fillStyle = layer ? '#648470' : '#92afb2';
      ctx.beginPath();
      ctx.moveTo(0, h);
      for (let x = 0; x <= w + 12; x += 12) {
        const az = yaw - Math.atan((x - w * 0.5) / focal);
        const ridge = 0.055 + Math.sin(az * 4.2 + layer) * 0.029 + Math.cos(az * 13.1 + layer) * 0.012;
        ctx.lineTo(x, horizon - h * ridge + layer * h * 0.035);
      }
      ctx.lineTo(w, h);
      ctx.closePath();
      ctx.fill();
    }
    ctx.fillStyle = '#798f57';
    ctx.fillRect(0, horizon + 3, w, Math.max(0, h - horizon));
  }
  function tree(record) {
    const base = view(record.p);
    if (base.z < 0.5) return;
    const p = screen(base),
      height = (record.height * focal) / base.z,
      width = (record.width * focal) / base.z;
    if (forest) {
      const sw = forest.width / 3;
      ctx.drawImage(
        forest,
        record.species * sw,
        0,
        sw,
        forest.height,
        p.x - width / 2,
        p.y - height,
        width,
        height,
      );
    } else {
      ctx.fillStyle = '#496449';
      ctx.beginPath();
      ctx.moveTo(p.x, p.y - height);
      ctx.lineTo(p.x - width * 0.5, p.y - 1);
      ctx.lineTo(p.x + width * 0.5, p.y - 1);
      ctx.fill();
    }
  }
  function drawCar(pose, contact) {
    const glance = Math.abs(lookYaw);
    if (cameraIndex !== 1 && glance > 0.035) {
      // The orbit atlas uses the ground directly below the chassis centre.
      // Bake perspective by azimuth; the ordinary sprite depicts only its tail.
      const centre = view(carAnchor.set(0, -0.52, 0).applyQuaternion(pose.quaternion).add(pose.position));
      if (centre.z > 0.15) {
        const point = screen(centre);
        const q = pose.quaternion;
        const upX = 2 * (q.x * q.y - q.w * q.z), upZ = 2 * (q.y * q.z + q.w * q.x);
        const roll = Math.asin(clamp(-upX * cosYaw + upZ * sinYaw, -1, 1));
        if (lookCar.draw(ctx, { x: point.x, y: point.y, pixelsPerMetre: focal / centre.z,
          yaw: yaw - pose.heading, viewIndex: cameraIndex, roll, brake: state.brake, reverse: state.gear < 0 })) return;
      }
    }
    // At the bonnet camera the side/rear eye lies outboard and faces away
    // from the body. The baked forward bonnet leaves the frame as the eye turns.
    const bonnetAlpha = cameraIndex === 1 ? clamp((0.58 - glance) / 0.42, 0, 1) : 1;
    if (contact.z < 0.15 || !bonnetAlpha) return;
    const base = screen(contact), q = pose.quaternion;
    ctx.save();
    ctx.globalAlpha = bonnetAlpha;
    ctx.translate(base.x, base.y);
    ctx.rotate(clamp(2 * (q.w * q.z + q.y * q.x), -0.13, 0.13) * 0.42);
    if (carImage) {
      const frame = CAYMAN_VIEWS[cameraIndex];
      const scale = focal * frame.metresPerPixel / contact.z;
      ctx.scale(scale, scale);
      ctx.translate(-frame.anchor[0], -frame.anchor[1]);
      const draw = (rect) => {
        const [x, y, width, height, left = 0, top = 0] = rect;
        ctx.drawImage(carImage, x, y, width, height, left, top, width, height);
      };
      draw(frame.body);
      if (state.gear < 0 && frame.reverse) draw(frame.reverse);
      if (state.brake > 0 && frame.stop) {
        ctx.globalAlpha = state.brake;
        draw(frame.stop);
      }
    } else if (cameraIndex === 1) {
      // Keep the forward sightline usable even if the local atlas fails to decode.
      const s = focal / contact.z;
      ctx.scale(s, s);
      ctx.beginPath();
      ctx.moveTo(-1.15, 0.32);
      ctx.quadraticCurveTo(-0.83, -0.19, -0.64, -0.05);
      ctx.bezierCurveTo(-0.40, 0.02, 0.40, 0.02, 0.64, -0.05);
      ctx.quadraticCurveTo(0.83, -0.19, 1.15, 0.32);
      ctx.lineTo(1.6, 2);
      ctx.lineTo(-1.6, 2);
      ctx.fillStyle = '#e4e5e1';
      ctx.fill();
    } else {
      const width = focal * VEHICLE_SPEC.width / contact.z;
      ctx.scale(width, width);
      ctx.fillStyle = '#e9e9e5';
      ctx.beginPath();
      ctx.moveTo(-0.48, -0.08);
      ctx.bezierCurveTo(-0.55, -0.36, -0.49, -0.43, -0.34, -0.46);
      ctx.bezierCurveTo(-0.22, -0.67, 0.22, -0.67, 0.34, -0.46);
      ctx.bezierCurveTo(0.49, -0.43, 0.55, -0.36, 0.48, -0.08);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#18262c';
      ctx.beginPath();
      ctx.ellipse(0, -0.49, 0.31, 0.10, 0, 0, TAU);
      ctx.fill();
      ctx.fillRect(-0.46, -0.17, 0.92, 0.085);
      ctx.fillRect(-0.53, -0.48, 1.06, 0.032);
      ctx.fillStyle = '#' + activeLivery.secondary.toString(16).padStart(6, '0');
      ctx.fillRect(-0.52, -0.48, 1.04, 0.007);
      for (const side of [-1, 1]) {
        ctx.fillStyle = '#' + activeLivery.primary.toString(16).padStart(6, '0');
        ctx.fillRect(side * 0.52 - 0.009, -0.49, 0.018, 0.054);
        ctx.fillStyle = '#252b2e';
        ctx.fillRect(side * 0.22 - 0.012, -0.47, 0.024, 0.12);
        ctx.fillStyle = state.brake > 0 ? '#ff534f' : '#ab282c';
        ctx.fillRect(side * 0.32 - 0.10, -0.32, 0.20, 0.028);
      }
    }
    ctx.restore();
  }
  function drawWorld(dt, driving, ready) {
    if (
      preview &&
      ready &&
      cameraIndex === 0 &&
      (state.distance < 1 || state.distance > track.length - 1)
    ) {
      const fit = Math.max(w / preview.width, h / preview.height);
      const width = preview.width * fit, height = preview.height * fit;
      const x = (w - width) / 2, y = (h - height) / 2;
      ctx.drawImage(preview, x, y, width, height);
      if (previewOverlay) ctx.drawImage(previewOverlay, x, y, width, height);
      return;
    }
    drawNumber++;
    const pose = physics.getRenderPose();
    camera(pose, driving ? dt : 0);
    background();
    const limit = quality === 'high' ? 435 : 310,
      visible = [];
    for (const item of scenery) {
      const dx = item.p.x - cameraX,
        dz = item.p.z - cameraZ;
      if (dx * dx + dz * dz > limit * limit) continue;
      const depth = dx * sinYaw + dz * cosYaw;
      const margin = item.type === 'tree' ? item.width : 37;
      if (depth < -margin || Math.abs(-dx * cosYaw + dz * sinYaw) > (depth * w) / (2 * focal) + margin)
        continue;
      visible.push({ item, depth });
    }
    visible.sort((a, b) => b.depth - a.depth);
    for (const { item } of visible) {
      if (item.type !== 'road') continue;
      const { a, b } = item;
      polygon([a.hillL, a.grassL, b.grassL, b.hillL], '#81965e');
      polygon([a.grassR, a.hillR, b.hillR, b.grassR], '#81965e');
    }
    paintRoadSeams(visible);
    for (const { item, depth } of visible) {
      if (item.type === 'tree') tree(item);
      else roadSegment(item, depth);
    }
    // The forward camera sees the bonnet ahead of its near plane. The chase
    // views are projected about the rear tyre contact point.
    if (cameraIndex === 1) carAnchor.set(0, 0.15, VEHICLE_SPEC.front.z);
    else carAnchor.set(0, -0.52, VEHICLE_SPEC.rear.z);
    const contact = view(carAnchor.applyQuaternion(pose.quaternion).add(pose.position));
    smoke.update(driving ? dt : 0, state, pose);
    const clouds = [];
    for (const puff of smoke.particles) {
      if (puff.age >= puff.life) continue;
      const projected = view(puff.position);
      if (projected.z > 0.45) clouds.push({ puff, projected });
    }
    clouds.sort((a, b) => b.projected.z - a.projected.z);
    let carDrawn = false;
    for (const { puff, projected } of clouds) {
      if (!carDrawn && projected.z < contact.z) {
        drawCar(pose, contact);
        carDrawn = true;
      }
      const p = screen(projected);
      const size = puff.size * focal / projected.z;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(puff.rotation);
      ctx.globalAlpha = puff.opacity;
      ctx.drawImage(smokeImage, -size / 2, -size / 2, size, size);
      ctx.restore();
    }
    if (!carDrawn) drawCar(pose, contact);
  }
  function draw(dt, driving, ready, ui) {
    resize();
    const redraw = worldDirty || driving || driving !== lastDriving || ready !== lastReady;
    if (redraw) {
      drawWorld(dt, driving, ready);
      worldDirty = false;
      lastDriving = driving;
      lastReady = ready;
    }
    if (redraw || ui !== undefined) present(ui);
  }
  draw(0, false, true);
  return {
    canvas,
    track,
    get state() {
      return state;
    },
    step(dt, input, frameEndMs, onTick) {
      const previousRecovery = state.recoveryCount;
      state = physics.step(dt, input, frameEndMs, onTick);
      if (state.recoveryCount !== previousRecovery) {
        smoke.clear();
        cameraPose.setLook(null, true);
        snap = true;
      }
      return state;
    },
    reset(distance = 0) {
      state = physics.reset(distance);
      smoke.clear();
      cameraPose.setLook(null, true);
      snap = true;
      worldDirty = true;
      return state;
    },
    draw,
    setLivery,
    setLook(look, instant = false) {
      cameraPose.setLook(look, instant);
      if (instant) worldDirty = true;
    },
    setQuality(value) {
      quality = value;
      worldDirty = true;
    },
    setCamera(index) {
      cameraIndex = index;
      snap = true;
      worldDirty = true;
    },
    dispose() {
      liveryRequest++;
      physics.dispose();
    },
  };
}
