import { DEFAULT_LIVERY } from './cayman-livery.js';

// Baked from the driving GLB under the circuit lighting. Each camera distance
// has its own perspective and a common anchor at the ground below the chassis.
const assetRoot = (import.meta.env?.BASE_URL ?? '/') + 'assets/cayman/';
const width = 420, height = 224, anchorY = 128, pixelsPerMetre = 68;
const tau = Math.PI * 2;

function loadImage(url) {
  const image = new Image();
  image.src = url;
  return image.decode().then(() => image).catch(() => null);
}

function imageLayer() {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas.getContext('2d');
}

export function createSoftwareLookCar(livery = DEFAULT_LIVERY) {
  const layer = imageLayer(), blend = imageLayer();
  let frames, sheets, lastView, lastAngle, lastBrake, lastReverse;
  const ready = Promise.all([
    fetch(assetRoot + 'look-frames.json').then(response => response.json()),
    Promise.all([loadImage(assetRoot + 'look-0.webp'), loadImage(assetRoot + 'look-2.webp')]),
  ]).then(([data, [near, far]]) => {
    frames = data;
    sheets = { 0: near, 2: far };
    return Boolean(near || far);
  }).catch(() => false);

  function patches(sheet, entries) {
    for (const [sx, sy, w, h, x, y] of entries || []) {
      layer.drawImage(sheet, sx, sy, w, h, x, y, w, h);
    }
  }

  function paint(sheet, frame, brake, reverse, weight, offset) {
    layer.clearRect(0, 0, width, height);
    patches(sheet, frame.body);
    const [primary, secondary] = livery.id.split('-');
    patches(sheet, frame[primary]);
    patches(sheet, frame[secondary]);
    if (reverse) patches(sheet, frame.reverse);
    if (brake > 0) {
      layer.globalAlpha = brake;
      patches(sheet, frame.brake);
      layer.globalAlpha = 1;
    }
    blend.globalAlpha = weight;
    blend.drawImage(layer.canvas, offset, 0);
  }

  return {
    ready,
    setLivery(value) {
      livery = value ?? DEFAULT_LIVERY;
      lastView = undefined;
    },
    draw(ctx, { x, y, pixelsPerMetre: projectedScale, yaw, viewIndex, roll = 0, brake = 0, reverse = false }) {
      const sheet = sheets?.[viewIndex], poses = frames?.[viewIndex];
      if (!sheet || !poses || !(projectedScale > 0)) return false;
      const angle = ((yaw / tau) % 1 + 1) % 1 * poses.length;
      if (viewIndex !== lastView || angle !== lastAngle || brake !== lastBrake || reverse !== lastReverse) {
        const first = Math.floor(angle), fraction = angle - first;
        blend.clearRect(0, 0, width, height);
        // Add the two weighted premultiplied images. A normal translucent
        // overdraw would let the asphalt show through the car between angles.
        blend.globalCompositeOperation = 'lighter';
        // The near face crosses the image as the camera moves. Its travel
        // was measured against a GLB render halfway between these two poses.
        const travel = poses[first].travel;
        paint(sheet, poses[first], brake, reverse, 1 - fraction, travel * fraction);
        if (fraction > 0) {
          paint(sheet, poses[(first + 1) % poses.length], brake, reverse, fraction, -travel * (1 - fraction));
        }
        lastView = viewIndex;
        lastAngle = angle;
        lastBrake = brake;
        lastReverse = reverse;
      }
      const scale = projectedScale / pixelsPerMetre;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(roll);
      ctx.scale(scale, scale);
      ctx.drawImage(blend.canvas, -width / 2, -anchorY);
      ctx.restore();
      return true;
    },
  };
}
