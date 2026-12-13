import './style.css';
import { createGame, cameraNames } from './game.js';
import { MAX_FRAME_ADVANCE } from './physics.js';
import { createInput } from './input.js';
import { createLookInput } from './look-input.js';
import { createPadShortcuts } from './gamepad-shortcuts.js';
import { createGamepadFeedback } from './gamepad-feedback.js';
import { createAudio } from './audio.js';
import { createLapSession, formatTime } from './session.js';
import { chooseCaymanLivery, GRID_PREVIEW_URL } from './cayman-livery.js';
import { telemetryRows } from './input-monitor.js';
import { loadPreferences, adjustSetting } from './preferences.js';
import { createCanvasUI } from './canvas-ui.js';
import { drawMenu } from './menu-scene.js';
import { drawRaceHud } from './race-hud.js';

let surface = document.getElementById('raceCanvas');
const layer = document.createElement('canvas');
const ctx = layer.getContext('2d');
const prefs = loadPreferences();
const input = createInput(), audio = createAudio();
const lookInput = createLookInput(), padShortcuts = createPadShortcuts(), feedback = createGamepadFeedback();
input.setPadSensitivity(prefs.padSensitivity);
input.setSteeringEnd(prefs.steeringEnd);
input.setTriggerDeadZone(prefs.triggerDeadZone);
input.setDeadZone(prefs.deadZone);
input.setKeyboardSteering(prefs.keyboardSteering);
input.setDriftRecoveryAssist(prefs.driftRecoveryAssist);
input.setEnabled(false);
audio.setMuted(prefs.muted);
audio.setVolume(prefs.volume);

let mode = 'loading', panel = 'home', page = 0;
let game, lap, presentLoading, dirty = true;
let lastFrame = 0, lastHud = -Infinity, lastDescription = -Infinity, simulatedThrough = 0, runningSince = 0;
let latencyMs = null, lastChange = -1, previousRecovery = 0;
let lastInput = {}, lastDrivingStatus = input.getStatus();
let menuDevice = input.getDevice(), guideDevice = menuDevice;
let notice = '', noticeExpires = 0;
let touchSeen = matchMedia('(pointer:coarse)').matches;
const activePointers = new Map();
const menuDirections = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
const menuArrowsHeld = new Set();
const art = { preview: null, trim: null, hero: null, heroPortrait: null };
let requestedPortrait = false, viewportChanged = true;
let livery, liveryRequest = 0;
const ui = createCanvasUI(activate, invalidate);
ui.attach(surface);

function invalidate() { dirty = true; }
function loadArt(url, done) {
  if (!url) return;
  const image = new Image();
  image.onload = () => { done(image); invalidate(); };
  image.src = url;
}
function selectLivery() {
  let previous = livery?.id;
  try { previous ??= sessionStorage.getItem('apexline.lastLivery'); } catch { /* optional */ }
  livery = chooseCaymanLivery(previous);
  try { sessionStorage.setItem('apexline.lastLivery', livery.id); } catch { /* optional */ }
  art.trim = null;
  const request = ++liveryRequest;
  loadArt(livery.previewOverlayUrl, image => { if (request === liveryRequest) art.trim = image; });
}
function toast(text) {
  notice = text;
  noticeExpires = performance.now() + 2200;
  invalidate();
}

function clearPointers() {
  // Clear the registry first. Releasing capture may dispatch another pointer event.
  const active = [...activePointers];
  activePointers.clear();
  for (const [id, point] of active) {
    if (point.touch) input.setTouch(point.touch, false, performance.now(), id);
    if (surface.hasPointerCapture(id)) surface.releasePointerCapture(id);
  }
}
function changePanel(next, focus) {
  panel = next;
  page = 0;
  ui.reset(focus);
  if (next === 'guide') guideDevice = menuDevice;
  invalidate();
}
function clearLook() {
  menuArrowsHeld.clear();
  lookInput.clear();
  // A stick already at rest can start a fresh glance on the first driving frame.
  lookInput.sample(input.getStatus());
  game?.setLook({ x: 0, y: 0 }, true);
}
function startDriving(timestamp, freshTrigger = false) {
  if (!game || document.hidden || (mode !== 'ready' && mode !== 'paused')) return;
  clearPointers();
  if (!freshTrigger) input.clear();
  input.setEnabled(true);
  clearLook();
  mode = 'running';
  changePanel('home');
  notice = '';
  lastInput = {};
  latencyMs = null;
  const now = performance.now();
  runningSince = Number.isFinite(timestamp) && timestamp >= 0 && timestamp <= now ? timestamp : now;
  simulatedThrough = runningSince;
  if (!prefs.muted) audio.unlock();
}
function pauseDriving() {
  if (mode !== 'running') return;
  menuDevice = lastDrivingStatus.source;
  clearPointers();
  input.setEnabled(false);
  clearLook();
  feedback.stop();
  audio.update(game.state, false);
  mode = 'paused';
  changePanel('home', 'drive');
}
function toggleMenu() {
  if (mode === 'running') pauseDriving();
  else if (mode === 'paused' || (mode === 'ready' && panel === 'home')) startDriving();
  else if (mode === 'ready') changePanel('home', panel);
}
function back() {
  if (panel === 'controller') changePanel('settings', 'controller');
  else if (panel !== 'home') changePanel('home', panel);
  else if (mode === 'paused') startDriving();
}
function reportRecovery(distance, message) {
  const penalty = lap.recover(distance);
  toast(penalty > 0 ? message + ' · 出界获利 +' + penalty.toFixed(1) + ' 秒' : message);
}
function recover() {
  if (!game) return;
  feedback.stop();
  const d = mode === 'ready' ? 0 : game.state.distance;
  game.reset(d);
  previousRecovery = game.state.recoveryCount;
  clearPointers();
  input.clear();
  clearLook();
  lastInput = {};
  latencyMs = null;
  simulatedThrough = performance.now();
  if (mode === 'paused') startDriving();
  reportRecovery(game.state.distance, '赛车已复位');
}
function restart() {
  if (!game) return;
  feedback.stop();
  clearPointers();
  input.setEnabled(false);
  clearLook();
  selectLivery();
  game.setLivery(livery);
  game.reset(0);
  previousRecovery = game.state.recoveryCount;
  lap.reset();
  mode = 'ready';
  lastInput = {};
  lastDrivingStatus = input.getStatus();
  latencyMs = null;
  notice = '';
  changePanel('home', 'drive');
}
function fullscreen() { return Boolean(document.fullscreenElement || document.webkitFullscreenElement); }
async function toggleFullscreen() {
  try {
    if (fullscreen()) await (document.exitFullscreen ?? document.webkitExitFullscreen).call(document);
    else {
      const element = document.documentElement;
      const request = element.requestFullscreen ?? element.webkitRequestFullscreen;
      if (!request) { toast('当前浏览器仅支持整窗显示'); return; }
      await request.call(element);
    }
  } catch { toast('此窗口无法切换全屏'); }
  invalidate();
}
function setting(key, direction) {
  adjustSetting(prefs, key, direction);
  switch (key) {
    case 'muted':
      audio.setMuted(prefs.muted);
      if (!prefs.muted) audio.unlock();
      break;
    case 'volume': audio.setVolume(prefs.volume); break;
    case 'camera': game?.setCamera(prefs.camera); break;
    case 'quality': game?.setQuality(prefs.quality); break;
    case 'keyboardSteering': input.setKeyboardSteering(prefs.keyboardSteering); break;
    case 'driftRecoveryAssist': input.setDriftRecoveryAssist(prefs.driftRecoveryAssist); break;
    case 'padSensitivity': input.setPadSensitivity(prefs.padSensitivity); break;
    case 'deadZone': input.setDeadZone(prefs.deadZone); break;
    case 'steeringEnd': input.setSteeringEnd(prefs.steeringEnd); break;
    case 'triggerDeadZone': input.setTriggerDeadZone(prefs.triggerDeadZone); break;
    case 'vibration': if (!prefs.vibration) feedback.stop(); break;
  }
  invalidate();
}
function activate(id, direction = 1) {
  if (!id) return;
  const [type, name, sign] = id.split(':');
  if (type === 'touch' && mode === 'running') {
    // A single activation from assistive technology is a short digital tap.
    input.setTouch(name, true);
    setTimeout(() => input.setTouch(name, false), 100);
    return;
  }
  if (id === 'menu') { pauseDriving(); return; }
  if (mode === 'running') return;
  if (type === 'setting' || type === 'adjust') {
    setting(name, type === 'adjust' ? (sign === '-' ? -1 : 1) : direction);
    return;
  }
  if (type === 'guide' && name) { guideDevice = name; page = 0; invalidate(); return; }
  if (type === 'page') {
    if (ui.get(id)) { page += name === 'next' ? 1 : -1; invalidate(); }
    return;
  }
  switch (id) {
    case 'drive': startDriving(); break;
    case 'retry': window.location.reload(); break;
    case 'back': back(); break;
    case 'fullscreen': toggleFullscreen(); break;
    case 'recover': recover(); break;
    case 'restart': restart(); break;
    case 'guide': case 'records': case 'telemetry': case 'settings': case 'controller': changePanel(id); break;
  }
}

function updateLap(state, dt) {
  if (state.recoveryCount !== previousRecovery) {
    previousRecovery = state.recoveryCount;
    clearLook();
    reportRecovery(state.distance, '赛车已自动复位');
  }
  const penalty = lap.step(state, dt);
  if (penalty > 0) toast('出界获利 +' + penalty.toFixed(1) + ' 秒');
}
function stepPhysics(now) {
  const assists = { tractionMode: prefs.tractionMode, stabilityMode: prefs.stabilityMode, absEnabled: prefs.absEnabled };
  const dt = Math.max(0, Math.min(MAX_FRAME_ADVANCE, (now - simulatedThrough) / 1000));
  simulatedThrough += dt * 1000;
  let applied;
  const state = game.step(dt, (start, end, speed, motion) => {
    applied = Object.assign(input.sampleStep(start, end, speed, motion), assists);
    return applied;
  }, simulatedThrough, updateLap);
  if (applied) lastInput = applied;
  lastDrivingStatus = input.getStatus();
  if (applied?.changedAt != null && applied.changedAt >= runningSince && applied.changeId !== lastChange) {
    lastChange = applied.changeId;
    latencyMs = Math.max(0, performance.now() - applied.changedAt);
  }
  audio.update(state, true);
  feedback.update(state, lastDrivingStatus, prefs.vibration, now);
}
function sizeLayer() {
  const w = surface.clientWidth, h = surface.clientHeight;
  if (viewportChanged) {
    const style = getComputedStyle(surface);
    ui.safe = Object.fromEntries(['left', 'top', 'right', 'bottom'].map(side =>
      [side, parseFloat(style.getPropertyValue('--safe-' + side)) || 0]));
    viewportChanged = false;
  }
  if (!requestedPortrait && w < 850 && h > w && mode !== 'running') {
    requestedPortrait = true;
    loadArt(import.meta.env.BASE_URL + 'assets/menu-spa-portrait.webp', image => { art.heroPortrait = image; });
  }
  const maxWidth = mode === 'running' ? 1920 : 2880;
  const ratio = Math.min(devicePixelRatio || 1, 2, maxWidth / Math.max(w, 1));
  const pixelW = Math.max(1, Math.round(w * ratio)), pixelH = Math.max(1, Math.round(h * ratio));
  if (layer.width !== pixelW || layer.height !== pixelH || ui.width !== w || ui.height !== h) {
    layer.width = pixelW;
    layer.height = pixelH;
    dirty = true;
  }
  return [w, h];
}
function drawInterface(now) {
  const [w, h] = sizeLayer();
  const driving = mode === 'running';
  if (!w || !h || (!dirty && (!driving || now - lastHud < 45))) return false;
  dirty = false;
  lastHud = now;
  ui.begin(w, h);
  ctx.setTransform(layer.width / w, 0, 0, layer.height / h, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.save();
  const state = game?.state;
  const common = { mode, prefs, state, track: game?.track, lap, notice };
  if (driving) {
    const pressedTouch = new Set([...activePointers.values()].map(v => v.touch).filter(Boolean));
    drawRaceHud(ctx, ui, { ...common, input: lastInput, device: input.getDevice(), pressedTouch, showTouch: touchSeen });
  } else {
    const telemetry = panel === 'telemetry' ? telemetryRows({
      input: lastInput, state, status: lastDrivingStatus, latencyMs,
    }) : [];
    drawMenu(ctx, ui, { ...common, panel, page, device: menuDevice, guideDevice, art, livery,
      telemetry, pad: panel === 'controller' ? input.getStatus() : null, fullscreen: fullscreen() });
  }
  ctx.restore();
  if (!driving && panel !== 'home' && ui.page != null) page = ui.page;
  ui.finish();
  if (!driving || now - lastDescription > 300) {
    const description = driving
      ? '驾驶中 · ' + Math.round(state.speedKph) + ' km/h · ' + (state.gear < 0 ? '倒挡' : state.gear + '挡') + ' · Esc 菜单'
      : ({ loading: '载入中', ready: '主菜单', paused: '暂停菜单', failed: '载入失败' })[mode];
    surface.setAttribute('aria-label', 'APEXLINE 斯帕赛车 · ' + description);
    lastDescription = now;
  }
  return true;
}
function render(now, dt = 0) {
  const changed = drawInterface(now);
  if (game && (changed || mode === 'running')) game.draw(dt, mode === 'running', mode === 'ready', changed ? layer : undefined);
  else if (!game && changed) presentLoading?.(layer);
}

function uiKey(event) {
  if (event.ctrlKey || event.metaKey || event.altKey || document.hidden) return;
  const key = event.code;
  function consume() { event.preventDefault(); event.stopPropagation(); }
  if (key === 'Escape' || key === 'KeyP') {
    consume();
    if (event.repeat) return;
    if (key === 'Escape' && mode === 'ready') back();
    else toggleMenu();
    return;
  }
  if (mode === 'running') {
    if (lookInput.press(key, event.repeat)) { consume(); return; }
    if (key === 'KeyR' || key === 'KeyC' || (key === 'Tab' && !event.shiftKey)) {
      consume();
      if (event.repeat) return;
      if (key === 'KeyR') recover();
      else { setting('camera', 1); toast(cameraNames[prefs.camera]); }
    }
    return;
  }
  if (mode === 'ready' && panel === 'home' && key === 'KeyW' && !event.repeat) {
    startDriving(event.timeStamp);
    return; // let the same fresh W press reach the driving input listener
  }
  if (!(key in menuDirections) && !['Tab', 'Enter', 'NumpadEnter', 'Space', 'Backspace', 'PageDown', 'PageUp'].includes(key)) return;
  consume();
  if (key in menuDirections) {
    if (event.repeat && !menuArrowsHeld.has(key)) return;
    menuArrowsHeld.add(key);
  }
  if (event.repeat && ['Space', 'Enter', 'NumpadEnter', 'Backspace'].includes(key)) return;
  if (menuDevice !== 'keyboard') { menuDevice = 'keyboard'; invalidate(); }
  if (dirty) render(performance.now());
  if (menuDirections[key]) ui.move(...menuDirections[key]);
  else if (key === 'Tab') ui.cycle(event.shiftKey ? -1 : 1);
  else if (key === 'PageUp' || key === 'PageDown') activate(key === 'PageUp' ? 'page:prev' : 'page:next');
  else if (key === 'Backspace') back();
  else activate(ui.get(ui.focus)?.id);
}
window.addEventListener('keydown', uiKey, true);
window.addEventListener('keyup', event => {
  menuArrowsHeld.delete(event.code);
  if (lookInput.release(event.code)) event.preventDefault();
}, true);

function underPointer(event) {
  const box = surface.getBoundingClientRect();
  return ui.at((event.clientX - box.left) * ui.width / box.width,
    (event.clientY - box.top) * ui.height / box.height);
}
function setTouchPoint(point, action, event) {
  if (point.touch === action) return;
  if (point.touch) input.setTouch(point.touch, false, event.timeStamp, event.pointerId);
  point.touch = action;
  if (action) input.setTouch(action, true, event.timeStamp, event.pointerId);
  invalidate();
}
window.addEventListener('pointerdown', event => {
  if (event.target !== surface || (event.pointerType === 'mouse' && event.button !== 0)) return;
  event.preventDefault();
  surface.focus({ preventScroll: true });
  if (event.pointerType === 'touch' && !touchSeen) { touchSeen = true; invalidate(); }
  if (mode !== 'running') menuDevice = event.pointerType === 'touch' ? 'touch' : 'keyboard';
  if (dirty) render(performance.now());
  const item = underPointer(event);
  if (!item) return;
  surface.setPointerCapture(event.pointerId);
  const point = { id: item.id, driving: item.id.startsWith('touch:'), touch: null };
  activePointers.set(event.pointerId, point);
  if (point.driving) setTouchPoint(point, item.id.slice(6), event);
  else if (!item.pointerOnly) ui.select(item.id);
});
window.addEventListener('pointermove', event => {
  if (event.target !== surface) return;
  const item = underPointer(event);
  const point = activePointers.get(event.pointerId);
  if (point?.driving) {
    setTouchPoint(point, item?.id.startsWith('touch:') ? item.id.slice(6) : null, event);
  } else if (event.pointerType !== 'touch') {
    const hover = item?.id ?? null;
    if (ui.hover !== hover) {
      ui.hover = hover;
      surface.style.cursor = hover ? 'pointer' : 'default';
      invalidate();
    }
  }
});
function endPointer(event, commit) {
  const point = activePointers.get(event.pointerId);
  if (!point) return;
  activePointers.delete(event.pointerId);
  if (point.driving) setTouchPoint(point, null, event);
  else if (commit && underPointer(event)?.id === point.id) activate(point.id);
}
window.addEventListener('pointerup', e => endPointer(e, true));
window.addEventListener('pointercancel', e => endPointer(e, false));
window.addEventListener('lostpointercapture', e => endPointer(e, false));
window.addEventListener('pointerout', e => {
  if (!e.relatedTarget && ui.hover) { ui.hover = null; invalidate(); }
});
let lastWheel = -Infinity;
window.addEventListener('wheel', event => {
  if (event.target !== surface || mode === 'running' || panel === 'home') return;
  event.preventDefault();
  if (event.timeStamp - lastWheel < 175 || !event.deltaY) return;
  lastWheel = event.timeStamp;
  activate(event.deltaY > 0 ? 'page:next' : 'page:prev');
}, { passive: false });

function pollMenuPad(now) {
  let pads;
  try { pads = Array.from(navigator.getGamepads?.() ?? []); } catch { return; }
  const command = padShortcuts.read(pads, { mode, panel, status: input.getStatus(), now,
    triggerDeadZone: prefs.triggerDeadZone });
  if (!command) return;
  const { action, padIndex } = command;
  if (mode !== 'running') input.setMenuPad(padIndex);
  if (menuDevice !== 'gamepad') { menuDevice = 'gamepad'; invalidate(); }
  if (action === 'menu') {
    toggleMenu();
    menuDevice = 'gamepad';
    if (mode !== 'running') input.setMenuPad(padIndex);
    invalidate();
    return;
  }
  if (action === 'launch') { startDriving(now, true); return; }
  if (mode === 'running') {
    if (action === 'recover') recover();
    else if (action === 'camera') { setting('camera', 1); toast(cameraNames[prefs.camera]); }
    return;
  }
  if (dirty) render(now);
  switch (action) {
    case 'back': back(); break;
    case 'confirm': activate(ui.get(ui.focus)?.id); break;
    case 'previous': case 'next': {
      const direction = action === 'next' ? 1 : -1;
      if (ui.has('page:next')) activate(direction > 0 ? 'page:next' : 'page:prev');
      else ui.cycle(direction);
      break;
    }
    case 'up': ui.move(0, -1); break;
    case 'down': ui.move(0, 1); break;
    case 'left': ui.move(-1, 0); break;
    case 'right': ui.move(1, 0); break;
  }
}
let lastCalibration = '';
function refreshCalibration(now) {
  if (panel !== 'controller' || now - lastHud < 32) return;
  const p = input.getStatus();
  const readings = [p.padAxis, p.previewSteer, p.rawBrake, p.rawThrottle, p.previewBrake, p.previewThrottle];
  const signature = p.gamepadName + '/' + readings.map(v => v == null ? '-' : v.toFixed(3)).join('/');
  if (signature !== lastCalibration) { lastCalibration = signature; invalidate(); }
}
function suspend() {
  menuArrowsHeld.clear();
  padShortcuts.suspend();
  pauseDriving();
  clearPointers();
  lastFrame = 0;
}
window.addEventListener('blur', suspend);
window.addEventListener('pagehide', () => feedback.stop());
document.addEventListener('visibilitychange', () => {
  if (document.hidden) suspend();
  else { lastFrame = 0; invalidate(); }
});
document.addEventListener('fullscreenchange', invalidate);
document.addEventListener('webkitfullscreenchange', invalidate);
window.addEventListener('resize', () => { viewportChanged = true; invalidate(); });

function frame() {
  requestAnimationFrame(frame);
  if (document.hidden) return;
  const frameTime = performance.now();
  if (notice && frameTime >= noticeExpires) { notice = ''; invalidate(); }
  // Poll before driving so a pause can never advance an extra physics frame.
  if (document.hasFocus()) pollMenuPad(frameTime);
  input.sample();
  const now = performance.now();
  refreshCalibration(now);
  const elapsed = lastFrame ? Math.max(0, (now - lastFrame) / 1000) : 0;
  lastFrame = now;
  if (mode === 'running') {
    stepPhysics(now);
    game.setLook(lookInput.sample(lastDrivingStatus));
  }
  render(now, Math.min(0.1, elapsed));
}

loadArt(GRID_PREVIEW_URL, image => { art.preview = image; });
loadArt((import.meta.env.BASE_URL || '/') + 'assets/menu-spa.webp', image => { art.hero = image; });
selectLivery();
Promise.allSettled([
  'italic 800 48px "Game Display"', 'italic 800 22px "Game Brand"', '600 16px "Barlow Condensed"',
  '600 16px Barlow', '500 15px "IBM Plex Mono"',
].map(font => document.fonts.load(font))).then(invalidate);

async function boot() {
  try {
    const initial = { ...prefs, livery };
    game = await createGame(surface, initial, (present, canvas) => {
      surface = canvas;
      ui.attach(surface);
      presentLoading = present;
      invalidate();
      render(performance.now());
    });
    lap = createLapSession(game.track, (time, best, record) => {
      const penalty = record.penalty > 0 ? ' · +' + record.penalty.toFixed(1) + ' 秒' : '';
      toast((best ? '个人最佳 ' : '完成单圈 ') + formatTime(time) + penalty);
    });
    if (prefs.camera !== initial.camera) game.setCamera(prefs.camera);
    if (prefs.quality !== initial.quality) game.setQuality(prefs.quality);
    mode = 'ready';
    if (panel === 'home') changePanel('home', 'drive');
    else invalidate();
  } catch (error) {
    console.error('赛车场景载入失败', error);
    mode = 'failed';
    if (!presentLoading) {
      const fallback = document.createElement('canvas');
      fallback.id = 'raceCanvas';
      fallback.tabIndex = 0;
      fallback.setAttribute('role', 'application');
      surface.replaceWith(fallback);
      surface = fallback;
      ui.attach(surface);
      const target = surface.getContext('2d');
      presentLoading = image => {
        surface.width = image.width; surface.height = image.height;
        target.drawImage(image, 0, 0);
      };
    }
    changePanel('home', 'retry');
  }
  render(performance.now());
}
requestAnimationFrame(frame);
boot();
