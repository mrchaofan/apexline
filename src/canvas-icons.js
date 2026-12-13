// Icons use one coordinate system in CSS pixels. Path objects stay on the
// rendering side so loading the input and menu models does not need a browser.
const paths = {
  menu: 'M3.5 6h17M3.5 12h17M3.5 18h17',
  pause: 'M7 4v16M16.5 4v16',
  play: 'M6 3.6 20 12 6 20.4Z',
  back: 'M20 12H4m6.5-7L3.5 12l7 7',
  left: 'M15 4.5 7.5 12l7.5 7.5',
  right: 'M9 4.5l7.5 7.5L9 19.5',
  up: 'm4.5 15 7.5-7.5 7.5 7.5',
  down: 'm4.5 9 7.5 7.5L19.5 9',
  upRight: 'M5 19 19 5M7 5h12v12',
  enter: 'M20 5v8a2 2 0 0 1-2 2H4m5-5-5 5 5 5',
  check: 'm3.5 12 5.5 5.5L20.5 6',
  close: 'm5 5 14 14m0-14L5 19',
  plus: 'M4 12h16M12 4v16',
  minus: 'M4 12h16',
  keyboard: 'M4 5.5h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2ZM5 9h.5m3 0H9m3 0h.5m3 0h.5m3 0h.15M5 12h.5m3 0H9m3 0h.5m3 0h.5m3 0h.15M8 15h8',
  pad: 'M7.6 6.5h8.8c2.7 0 4.1 2.6 5 6.1.9 3.6 1 5.9-1.2 6.5-2 .6-4.1-2-5.9-3.6H9.7c-1.8 1.6-3.9 4.2-5.9 3.6-2.2-.6-2.1-2.9-1.2-6.5.9-3.5 2.3-6.1 5-6.1ZM5.2 11.7h4.4m-2.2-2.2v4.4m7.4-1.3h.2m2.4-2.4h.2',
  touch: 'M8.5 13V5.5a1.5 1.5 0 0 1 3 0v6.2-2.4a1.4 1.4 0 0 1 2.8 0v2.4-1.6a1.4 1.4 0 0 1 2.8 0v2-1a1.4 1.4 0 0 1 2.8 0v4.5c0 3.1-1.9 5.4-4.6 5.4h-2.8c-1.7 0-3.1-.7-4.4-2.1l-3.9-4.3a1.5 1.5 0 0 1 2.2-2Z',
  wheel: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM14.5 12a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0Zm-11-2.3 6.2 1.5m4.6 0 6.2-1.5M12 14.5v6',
  timer: 'M19.7 14a7.7 7.7 0 1 1-15.4 0 7.7 7.7 0 1 1 15.4 0ZM12 9.4V14l3 1.7M9 2.7h6m-3 0v3.6m5.6 1.5L20 5.5',
  flag: 'M4 21V4m0 .5c4.4-3.2 8.9 3.3 15 .1V14c-6.1 3.2-10.7-3.2-15-.1M9.1 4.1v9m5-7.8v9.3M4 9.1c4.6-3.2 9 3.3 15 .1',
  trophy: 'M7 3h10v6a5 5 0 0 1-10 0ZM7 5H3v2c0 2.8 1.8 4.8 4.6 4.8M17 5h4v2c0 2.8-1.8 4.8-4.6 4.8M12 14v6m-4 1h8',
  route: 'M5.3 16.3 9.7 8a1.3 1.3 0 0 1 2.3 0l2.2 4.7a1.3 1.3 0 0 0 2.2.2l2.6-5.4M6.5 18a1.8 1.8 0 1 1-3.6 0 1.8 1.8 0 1 1 3.6 0ZM21.4 5.9a1.8 1.8 0 1 1-3.6 0 1.8 1.8 0 1 1 3.6 0Z',
  pin: 'M19.2 9.5c0 5.2-7.2 11.8-7.2 11.8S4.8 14.7 4.8 9.5a7.2 7.2 0 1 1 14.4 0ZM14.4 9.4a2.4 2.4 0 1 1-4.8 0 2.4 2.4 0 1 1 4.8 0Z',
  sun: 'M16.4 12a4.4 4.4 0 1 1-8.8 0 4.4 4.4 0 1 1 8.8 0ZM12 1.9v2.5m0 15.2v2.5M1.9 12h2.5m15.2 0h2.5M4.8 4.8l1.8 1.8m10.8 10.8 1.8 1.8M4.8 19.2l1.8-1.8M17.4 6.6l1.8-1.8',
  camera: 'M3.1 7.3h4.3L9 4.5h6l1.6 2.8h4.3v12h-18ZM15.7 13a3.7 3.7 0 1 1-7.4 0 3.7 3.7 0 1 1 7.4 0Z',
  reset: 'M3.2 5v5.5h5.5M4 10.5a8.2 8.2 0 1 1 1.2 7.2',
  expand: 'M3.8 9V3.8H9m6 0h5.2V9m0 6v5.2H15m-6 0H3.8V15',
  collapse: 'M3 9h6V3m12 6h-6V3m6 12h-6v6M3 15h6v6',
  telemetry: 'M2 13h4.2l3.2-8.3 4.1 14.6 3.3-9.4 1.6 3.1H22',
  book: 'M2.7 5.4c3.3-1.4 6.2-1.2 9.3.7 3.1-1.9 6-2.1 9.3-.7v13.1c-3.2-1.2-6.2-.8-9.3 1.1-3.1-1.9-6.1-2.3-9.3-1.1ZM12 6v13',
  muted: 'M3 9h4l5-4v14l-5-4H3Zm13 1 5 5m0-5-5 5',
  volume: 'M3 9h4l5-4v14l-5-4H3Zm13.1-.7a5.7 5.7 0 0 1 0 7.4m2.6-10a9 9 0 0 1 0 12.6',
  settings: 'm10 2.8-.6 2.4-1.8 1.1-2.2-.8-2 3.5 1.8 1.6v2.8l-1.8 1.6 2 3.5 2.2-.8 1.8 1.1.6 2.4h4l.6-2.4 1.8-1.1 2.2.8 2-3.5-1.8-1.6v-2.8L20.6 9l-2-3.5-2.2.8-1.8-1.1-.6-2.4ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
  sliders: 'M3 7h8m4 0h6M3 17h3m4 0h11M15 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0Zm-5 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z',
  car: 'm3 12 2-1 3-5h8l3 5 2 1v5h-2.3m-13.4 0H3m5.6 0h6.8M6 11h12M8.5 17a1.8 1.8 0 1 1-3.6 0 1.8 1.8 0 1 1 3.6 0ZM19.1 17a1.8 1.8 0 1 1-3.6 0 1.8 1.8 0 1 1 3.6 0Z',
  gas: 'M11.5 3h4a1.8 1.8 0 0 1 1.8 1.8v14.4a1.8 1.8 0 0 1-1.8 1.8h-4a1.8 1.8 0 0 1-1.8-1.8V4.8A1.8 1.8 0 0 1 11.5 3Zm1 3v12m2-12v12',
  brake: 'M5.5 6.8h13a1.9 1.9 0 0 1 1.9 1.9v6.6a1.9 1.9 0 0 1-1.9 1.9h-13a1.9 1.9 0 0 1-1.9-1.9V8.7a1.9 1.9 0 0 1 1.9-1.9Zm2.4 2.6-1.3 5m5.2-5-1.3 5m5.2-5-1.3 5',
  handbrake: 'M18.4 12a6.4 6.4 0 1 1-12.8 0 6.4 6.4 0 1 1 12.8 0Zm2.1-5.9a10.1 10.1 0 0 1 0 11.8m-17 0a10.1 10.1 0 0 1 0-11.8m7 9.2V9h2a1.7 1.7 0 1 1 0 3.4h-2',
  monitor: 'M2.5 4h19v13h-19Zm9.5 13v3m-4.5.5h9',
};
const aliases = { chevron: 'right', pulse: 'telemetry', sound: 'volume', gamepad: 'pad',
  controls: 'pad', audio: 'volume', mute: 'muted', fullscreen: 'expand', records: 'timer',
  guide: 'book', gear: 'settings', location: 'pin', parking: 'handbrake', arrow: 'right' };
const cachedPaths = new Map();

export function drawIcon(ctx, name, x, y, size = 24, color = '#f7f5ef', lineWidth = 1.65) {
  const key = aliases[name] ?? name;
  if (!paths[key]) return;
  let path = cachedPaths.get(key);
  if (!path) {
    path = new Path2D(paths[key]);
    cachedPaths.set(key, path);
  }
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 24, size / 24);
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = ctx.lineJoin = 'round';
  if (key === 'play') ctx.fill(path);
  else ctx.stroke(path);
  ctx.restore();
}
