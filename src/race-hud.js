import { drawIcon } from './canvas-icons.js';
import { formatTime } from './session.js';
import { VEHICLE_SPEC } from './vehicle-spec.js';

const white = '#f7f5ef';
const orange = '#ff512f';
const ink = 'rgba(13,16,18,.83)';
const muted = '#bac0be';
const mono = '"IBM Plex Mono", monospace';
const display = '"Game Display","Barlow Condensed",sans-serif';
const chinese = 'Barlow,"PingFang SC","Microsoft YaHei",sans-serif';
const mapCache = new WeakMap();

function label(ctx, value, x, y, font, color = white, align = 'left') {
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(value, x, y);
}

function panel(ctx, x, y, w, h, notch = 6) {
  ctx.beginPath();
  ctx.moveTo(x + notch, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + h - notch);
  ctx.lineTo(x + w - notch, y + h);
  ctx.lineTo(x, y + h);
  ctx.lineTo(x, y + notch);
  ctx.closePath();
}

// This rotation gives the Spa outline its horizontal broadcast orientation.
// Plot the actual chassis position, including travel across a track boundary.
function mapPoint(x, z) {
  return { x: x * 0.259 - z * 0.966, y: x * 0.966 + z * 0.259 };
}

function mapGeometry(track) {
  let cached = mapCache.get(track);
  if (cached) return cached;
  const path = new Path2D();
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const [i, p] of track.points.entries()) {
    const v = mapPoint(p.x, p.z);
    left = Math.min(left, v.x); top = Math.min(top, v.y);
    right = Math.max(right, v.x); bottom = Math.max(bottom, v.y);
    if (i === 0) path.moveTo(v.x, v.y);
    else if (i % 3 === 0) path.lineTo(v.x, v.y);
  }
  path.closePath();
  const start = track.points[0];
  cached = { path, left, top, width: right - left, height: bottom - top,
    start: mapPoint(start.x, start.z), heading: start.heading };
  mapCache.set(track, cached);
  return cached;
}

export function drawTrackMap(ctx, track, x, y, width, height, state = null) {
  if (!track?.points?.length) return;
  const map = mapGeometry(track);
  const scale = Math.min((width - 16) / map.width, (height - 16) / map.height);
  if (!(scale > 0)) return;
  const originX = x + (width - map.width * scale) / 2 - map.left * scale;
  const originY = y + (height - map.height * scale) / 2 - map.top * scale;
  ctx.save();
  ctx.translate(originX, originY);
  ctx.scale(scale, scale);
  ctx.lineCap = ctx.lineJoin = 'round';
  ctx.lineWidth = 5.2 / scale;
  ctx.strokeStyle = 'rgba(15,17,18,.74)';
  ctx.stroke(map.path);
  ctx.lineWidth = 2.25 / scale;
  ctx.strokeStyle = '#f3f1e9';
  ctx.stroke(map.path);
  ctx.restore();

  // Mark the timing line across the track. The orange arrow is the car.
  const dir = mapPoint(Math.sin(map.heading), Math.cos(map.heading));
  const startX = originX + map.start.x * scale, startY = originY + map.start.y * scale;
  ctx.save();
  ctx.translate(startX, startY);
  ctx.rotate(Math.atan2(dir.y, dir.x));
  ctx.fillStyle = ink;
  ctx.fillRect(-2.5, -4.5, 5, 9);
  ctx.fillStyle = white;
  ctx.fillRect(-1.8, -4, 1.8, 4);
  ctx.fillRect(0, 0, 1.8, 4);
  ctx.restore();
  if (!state?.position) return;
  const position = mapPoint(state.position.x, state.position.z);
  const heading = mapPoint(Math.sin(state.heading), Math.cos(state.heading));
  ctx.save();
  ctx.translate(originX + position.x * scale, originY + position.y * scale);
  ctx.rotate(Math.atan2(heading.y, heading.x));
  ctx.beginPath();
  ctx.moveTo(6.6, 0);
  ctx.lineTo(-4.8, 4.5);
  ctx.lineTo(-2.8, 0);
  ctx.lineTo(-4.8, -4.5);
  ctx.closePath();
  ctx.strokeStyle = '#1b1817'; ctx.lineWidth = 3.5; ctx.stroke();
  ctx.strokeStyle = white; ctx.lineWidth = 1.45; ctx.stroke();
  ctx.fillStyle = orange; ctx.fill();
  ctx.restore();
}

function timing(ctx, x, y, compact, lap) {
  const h = compact ? 35 : 42;
  const chipWidth = compact ? 54 : 63;
  const width = chipWidth + (compact ? 126 : 156);
  ctx.fillStyle = ink;
  panel(ctx, x, y, width, h);
  ctx.fill();
  ctx.fillStyle = orange;
  ctx.fillRect(x + 1, y + 8, 2, h - 16);
  label(ctx, 'LAP', x + 11, y + h / 2, 'bold 10px Barlow,sans-serif', muted);
  label(ctx, String(lap.lap).padStart(2, '0'), x + chipWidth - 3, y + h / 2 - 1,
    (compact ? '23px ' : '25px ') + display, white, 'right');
  ctx.fillStyle = 'rgba(255,255,255,.25)';
  ctx.fillRect(x + chipWidth + 3, y + 10, 1, h - 20);
  label(ctx, formatTime(lap.elapsed + lap.penalty), x + width - 10, y + h / 2,
    (compact ? '19px ' : '23px ') + mono, white, 'right');

  if (lap.penalty > 0) {
    const message = '+' + lap.penalty.toFixed(1) + ' s';
    const infoFont = 'bold 12px ' + chinese;
    ctx.font = infoFont;
    ctx.fillStyle = ink;
    ctx.fillRect(x, y + h + 2, ctx.measureText(message).width + 16, 22);
    label(ctx, message, x + 8, y + h + 13, infoFont, '#ffc1ac');
  }
}

function instruments(ctx, x, y, compact, state, input) {
  const w = compact ? 150 : 205;
  const h = compact ? 64 : 82;
  ctx.fillStyle = ink;
  panel(ctx, x, y, w, h, 8);
  ctx.fill();
  const bars = 16, left = x + 11, right = x + w - 10;
  const pitch = (right - left) / bars;
  const rpm = Math.max(0, Math.min(1, state.rpm / VEHICLE_SPEC.redlineRpm));
  for (let i = 0; i < bars; i++) {
    ctx.fillStyle = rpm >= (i + 0.5) / bars ? (i >= 12 ? orange : white) : 'rgba(248,247,238,.2)';
    ctx.fillRect(left + i * pitch, y + 8, pitch - 2, compact ? 3 : 4);
  }
  const gearX = x + (compact ? 24 : 35), speedRight = right - 2;
  const centreY = y + h * 0.49;
  const gear = state.gear < 0 ? 'R' : state.gear || 'N';
  label(ctx, gear, gearX, centreY, (compact ? '33px ' : '43px ') + display, orange, 'center');
  label(ctx, 'GEAR', gearX, y + h - 10, 'bold 10px Barlow,sans-serif', muted, 'center');
  ctx.fillStyle = 'rgba(255,255,255,.2)';
  ctx.fillRect(x + (compact ? 46 : 63), y + 21, 1, h - 32);
  label(ctx, String(Math.round(state.speedKph)), speedRight, centreY + 1,
    (compact ? '44px ' : '59px ') + display, white, 'right');
  label(ctx, 'KM/H', speedRight, y + h - 10, 'bold 10px Barlow,sans-serif', muted, 'right');

  // These indicators only occupy the view while the corresponding system acts.
  const alerts = [];
  if (state.autoHold || input?.handbrake > 0.1) alerts.push('P');
  if (state.absActive) alerts.push('ABS');
  if (state.tractionControlCut >= 0.01) alerts.push('TCS');
  let end = x + w;
  for (const alert of alerts) {
    const width = alert === 'P' ? 27 : 36;
    end -= width;
    ctx.fillStyle = ink;
    panel(ctx, end, y - 23, width, 19, 3);
    ctx.fill();
    if (alert === 'P') drawIcon(ctx, 'handbrake', end + 5, y - 22, 17, '#ffae8d');
    else label(ctx, alert, end + width / 2, y - 13, 'bold 11px Barlow,sans-serif', '#ffae8d', 'center');
    end -= 3;
  }
}

function touchControls(ctx, ui, model, inset, y, size) {
  const gap = 6, compact = ui.height < 500;
  const h = compact ? Math.min(48, size) : size;
  const right = ui.width - inset;
  const controls = [
    ['left', '左转', inset], ['right', '右转', inset + size + gap],
    ['handbrake', '手刹', right - size * 3 - gap * 2],
    ['brake', '制动', right - size * 2 - gap], ['gas', '油门', right - size],
  ];
  for (const [action, title, x] of controls) {
    const id = 'touch:' + action, active = model.pressedTouch?.has(action);
    const withLabel = action === 'gas' || action === 'brake';
    ui.hit(id, x, y, size, h, title);
    ctx.fillStyle = active ? '#ff5939' : 'rgba(18,21,23,.75)';
    panel(ctx, x + 0.5, y + 0.5, size - 1, h - 1, 5);
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = active ? '#ffaf91' : 'rgba(255,255,255,.55)';
    ctx.stroke();
    const side = withLabel ? 23 : 25, color = active ? '#16191a' : white;
    drawIcon(ctx, action, x + (size - side) / 2, y + (h - side) / 2 - (withLabel ? 5 : 0), side, color, 1.9);
    if (withLabel) label(ctx, title, x + size / 2, y + h / 2 + 12, 'bold 10px ' + chinese, color, 'center');
  }
}

export function drawRaceHud(ctx, ui, model) {
  const { width, height } = ui, { state, lap, showTouch, track } = model;
  if (!state || !lap) return;
  ctx.save();
  const compact = width < 700 || height < 500;
  const gutter = compact ? 14 : Math.min(40, Math.max(22, width * 0.022));
  const inset = Math.max(gutter, ui.safe?.left || 0, ui.safe?.right || 0);
  const top = Math.max(gutter, ui.safe?.top || 0);
  const floor = height - Math.max(gutter, ui.safe?.bottom || 0);
  const size = Math.min(65, Math.max(36, Math.floor((width - inset * 2 - 34) / 5)));
  const touchHeight = height < 500 ? Math.min(48, size) : size;
  const bottom = floor - (showTouch ? touchHeight + 13 : 0);
  if (model.prefs?.showInstruments !== false) {
    timing(ctx, inset, top, compact, lap);
    const w = compact ? 150 : 205, h = compact ? 64 : 82;
    instruments(ctx, width - inset - w, bottom - h, compact, state, model.input);
    const mapWidth = compact ? Math.min(130, width * 0.38) : Math.min(195, width * 0.16);
    const mapHeight = mapWidth * 0.62;
    drawTrackMap(ctx, track, inset, bottom - mapHeight, mapWidth, mapHeight, state);
  }

  const menuWidth = compact || showTouch ? 44 : 75;
  const menuHeight = showTouch ? 44 : compact ? 35 : 42;
  const menuX = width - inset - menuWidth;
  const hot = ui.hover === 'menu';
  ui.hit('menu', menuX, top, menuWidth, menuHeight, '暂停菜单');
  ctx.fillStyle = hot ? '#403330' : ink;
  panel(ctx, menuX, top, menuWidth, menuHeight);
  ctx.fill();
  ctx.strokeStyle = hot ? orange : 'rgba(255,255,255,.32)';
  ctx.lineWidth = 1;
  ctx.stroke();
  drawIcon(ctx, 'pause', menuX + (menuWidth === 44 ? 13 : 10),
    top + (menuHeight - 18) / 2, 18, white, 2.6);
  if (menuWidth > 44) {
    label(ctx, model.device === 'gamepad' ? 'START' : 'ESC', menuX + 50, top + menuHeight / 2,
      'bold 11px ' + mono, muted, 'center');
  }
  if (showTouch) touchControls(ctx, ui, model, inset, floor - touchHeight, size);

  if (model.notice) {
    const font = 'bold ' + (compact ? 12 : 14) + 'px ' + chinese;
    ctx.font = font;
    const nw = Math.min(width - 2 * inset, Math.ceil(ctx.measureText(model.notice).width) + 28);
    const ny = top + (compact ? 66 : 4);
    const nx = (width - nw) / 2;
    ctx.fillStyle = ink;
    panel(ctx, nx, ny, nw, 30, 4);
    ctx.fill();
    ctx.fillStyle = orange;
    ctx.fillRect(nx + 1, ny + 8, 2, 14);
    ctx.fillStyle = white;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(model.notice, width / 2, ny + 15, nw - 18);
  }
  ctx.restore();
}
