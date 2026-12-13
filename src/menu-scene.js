// Game screens draw in logical (CSS) pixels. Input registers hits in the same space.
import { drawIcon } from './canvas-icons.js';
import { formatTime } from './session.js';
import { ranges } from './preferences.js';
import { steeringTarget } from './steering-response.js';
import { VEHICLE_SPEC } from './vehicle-spec.js';

const PAPER = '#f6f4ec';
const INK = '#121615';
const ORANGE = '#ff512f';
const SECONDARY = '#bac1bb';
const LINE = 'rgba(232,239,232,.24)';
const UI = 'Barlow,"PingFang SC","Microsoft YaHei",sans-serif';
const NUM = '"IBM Plex Mono",monospace';
const DISPLAY = '"Game Display","Barlow Condensed",Impact,sans-serif';
const BRAND = '"Game Brand",Barlow,sans-serif';
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function label(ctx, text, x, y, size, opts = {}) {
  const { color = PAPER, face = UI, weight = 600, italic = false, align = 'left', maxWidth } = opts;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.font = (italic ? 'italic ' : '') + weight + ' ' + size + 'px ' + face;
  if (maxWidth) ctx.fillText(text, x, y, maxWidth);
  else ctx.fillText(text, x, y);
}
function technical(ctx, text, x, y, size = 11, color = SECONDARY, align = 'left') {
  label(ctx, text, x, y, size, { face: NUM, weight: 500, color, align });
}
function rect(ctx, x, y, w, h, color) {
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, h);
}
function hairline(ctx, x, y, w, color = LINE) {
  rect(ctx, x, Math.round(y), w, 1, color);
}
function tint(ctx, bounds, start, end, stops) {
  const g = ctx.createLinearGradient(start[0], start[1], end[0], end[1]);
  for (const [position, color] of stops) g.addColorStop(position, color);
  ctx.fillStyle = g;
  ctx.fillRect(...bounds);
}
function active(ui, id) {
  return ui.hover === id || ui.focus === id;
}

const sections = [
  ['records', 'timer', '圈速记录'],
  ['telemetry', 'telemetry', '驾驶遥测'],
  ['guide', 'pad', '操作指南'],
  ['settings', 'sliders', '设置'],
];
const devices = { keyboard: ['keyboard', '键盘'], gamepad: ['pad', '手柄'], touch: ['touch', '触屏'] };

function iconButton(ctx, ui, id, name, description, x, y, size, options = {}) {
  const selected = !options.disabled && active(ui, id);
  if (selected) rect(ctx, x, y, size, size, 'rgba(248,247,239,.16)');
  drawIcon(
    ctx,
    name,
    x + size * 0.26,
    y + size * 0.26,
    size * 0.48,
    options.disabled ? '#606763' : selected ? PAPER : '#d8ded7',
    1.65,
  );
  ui.hit(id, x, y, size, size, description, options);
}

function wordmark(ctx, x, y, compact) {
  const scale = compact ? 0.85 : 1;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.fillStyle = ORANGE;
  for (let i = 0; i < 3; i++) {
    const offset = i * 8.5;
    ctx.beginPath();
    ctx.moveTo(offset, 9);
    ctx.lineTo(offset + 7, 9);
    ctx.lineTo(offset + 16, -9);
    ctx.lineTo(offset + 9, -9);
    ctx.closePath();
    ctx.fill();
  }
  label(ctx, 'APEXLINE', 43, 0, 26, { face: BRAND, italic: true, weight: 800 });
  ctx.restore();
}

function drawMenuArt(ctx, model, w, heroH, narrow) {
  if (model.mode === 'paused') return; // the compositor keeps the player's current view
  rect(ctx, 0, 0, w, heroH, '#293735');
  const portrait = narrow && model.art?.heroPortrait?.naturalWidth;
  const hero = portrait ? model.art.heroPortrait : model.art?.hero;
  const source = hero || model.art?.preview;
  if (!source || !source.naturalWidth) return;
  let scale, x, y;
  if (portrait) {
    scale = Math.max(w / source.naturalWidth, heroH / source.naturalHeight);
    x = (w - source.naturalWidth * scale) * 0.5;
    y = (heroH - source.naturalHeight * scale) * 0.8;
  } else if (narrow) {
    scale = (w * (hero ? 1.72 : 2.05)) / source.naturalWidth;
    x = w * 0.53 - source.naturalWidth * scale * (hero ? 0.65 : 0.5);
    y = heroH - source.naturalHeight * scale - 12;
  } else {
    scale = Math.max(w / source.naturalWidth, heroH / source.naturalHeight);
    x = (w - source.naturalWidth * scale) * (hero ? 0.68 : 0.5);
    y = (heroH - source.naturalHeight * scale) * 0.74;
  }
  ctx.drawImage(source, x, y, source.naturalWidth * scale, source.naturalHeight * scale);
  if (!hero && model.art?.trim?.naturalWidth) {
    ctx.drawImage(model.art.trim, x, y, source.naturalWidth * scale, source.naturalHeight * scale);
  }
  if (narrow && !portrait) {
    const fade = Math.min(heroH * 0.16, source.naturalHeight * scale * 0.3);
    tint(
      ctx,
      [0, y - 1, w, fade + 2],
      [0, y],
      [0, y + fade],
      [
        [0, '#293735'],
        [1, 'rgba(41,55,53,0)'],
      ],
    );
  }
}

function header(ctx, ui, model, pad, top, compact) {
  wordmark(ctx, pad, top, compact);
  const size = compact ? 34 : 40;
  const right = ui.width - pad;
  iconButton(
    ctx,
    ui,
    'setting:muted',
    model.prefs.muted ? 'muted' : 'volume',
    model.prefs.muted ? '开启声音' : '关闭声音',
    right - size * 2 - 9,
    top - size / 2,
    size,
  );
  rect(ctx, right - size - 5, top - 8, 1, 16, LINE);
  iconButton(
    ctx,
    ui,
    'fullscreen',
    model.fullscreen ? 'collapse' : 'expand',
    model.fullscreen ? '退出全屏' : '全屏',
    right - size,
    top - size / 2,
    size,
  );
  hairline(ctx, pad, top + size / 2 + 9, right - pad, 'rgba(235,238,232,.24)');
}

function keycap(ctx, name, x, y, w, dark = false) {
  const color = dark ? 'rgba(17,25,20,.62)' : '#b0b9b0';
  ctx.strokeStyle = dark ? 'rgba(17,25,20,.45)' : '#616761';
  ctx.lineWidth = 1;
  ctx.strokeRect(x + 0.5, y + 0.5, w - 1, 19);
  if (name === 'enter') drawIcon(ctx, 'enter', x + (w - 13) / 2, y + 3, 13, color, 2);
  else technical(ctx, name, x + w / 2, y + 10, 10, color, 'center');
}

function primaryButton(ctx, ui, model, x, y, w, h) {
  const loading = model.mode === 'loading';
  const id = model.mode === 'failed' ? 'retry' : 'drive';
  const name = loading
    ? '载入赛道'
    : id === 'retry'
      ? '重新载入'
      : model.mode === 'paused'
        ? '继续驾驶'
        : '开始驾驶';
  const selected = active(ui, id);
  rect(ctx, x, y, w, h, loading ? '#9a8973' : selected ? '#ff603e' : ORANGE);
  drawIcon(ctx, id === 'retry' ? 'reset' : loading ? 'timer' : 'play', x + 17, y + (h - 18) / 2, 18, INK, 2);
  label(ctx, name, x + 48, y + h / 2, h > 44 ? 18 : 16, { color: INK, weight: 750 });
  if (!loading) {
    if (model.device === 'keyboard') keycap(ctx, 'enter', x + w - 42, y + (h - 20) / 2, 25, true);
    else if (model.device === 'gamepad') keycap(ctx, 'A', x + w - 37, y + (h - 20) / 2, 20, true);
    else drawIcon(ctx, 'right', x + w - 31, y + h / 2 - 7, 14, INK, 2);
  }
  ui.hit(id, x, y, w, h, name, { disabled: loading });
}

function belgium(ctx, x, y) {
  ['#121311', '#f2cb41', '#e35147'].forEach((color, i) => rect(ctx, x + i * 5, y - 5, 5, 10, color));
}
function trackDetails(ctx, x, y, compact) {
  drawIcon(ctx, 'route', x, y - 8, 16, SECONDARY, 1.6);
  technical(ctx, '7.004 KM', x + 25, y, compact ? 10 : 12, PAPER);
  const second = x + (compact ? 105 : 126);
  rect(ctx, second - 12, y - 6, 1, 12, LINE);
  label(ctx, '19 弯', second, y, compact ? 11 : 13, { color: PAPER });
  const third = second + (compact ? 63 : 77);
  rect(ctx, third - 12, y - 6, 1, 12, LINE);
  drawIcon(ctx, 'sun', third, y - 8, 16, SECONDARY);
  label(ctx, '干地', third + 24, y, compact ? 11 : 13, { color: PAPER });
}
function carCaption(ctx, right, bottom, compact) {
  const size = compact ? 12 : 15;
  const text = compact ? '718 CAYMAN GT4 RS CLUBSPORT' : 'PORSCHE 718 CAYMAN GT4 RS CLUBSPORT';
  ctx.font = '600 ' + size + 'px "Barlow Condensed",sans-serif';
  const tw = ctx.measureText(text).width;
  label(ctx, text, right, bottom, size, { face: '"Barlow Condensed",sans-serif', align: 'right' });
  rect(ctx, right - tw - 13, bottom - 7, 2, 14, ORANGE);
  technical(ctx, '07', right - tw - 23, bottom, size - 1, PAPER, 'right');
}

function home(ctx, ui, model) {
  const w = ui.width,
    h = ui.height;
  const narrow = w < 850 && h > w;
  const short = h < 480 && !narrow;
  const safe = ui.safe ?? {};
  const pad = Math.max(narrow ? 21 : clamp(w * 0.049, 24, 78), (safe.left || 0) + 8, (safe.right || 0) + 8);
  const footerContentH = short ? 22 : narrow ? 35 : 48;
  const footH = footerContentH + (safe.bottom || 0);
  const navH = short ? 42 : narrow ? 88 : clamp(h * 0.09, 54, 76);
  const heroH = h - footH - navH;
  const top = Math.max(short ? 23 : narrow ? 33 : clamp(h * 0.065, 33, 52), (safe.top || 0) + 22);
  drawMenuArt(ctx, model, w, heroH, narrow);
  const bounds = [0, 0, w, heroH];
  if (narrow) {
    tint(
      ctx,
      bounds,
      [0, 0],
      [0, heroH],
      [
        [0, 'rgba(9,15,14,.65)'],
        [0.32, 'rgba(11,17,15,.62)'],
        [0.54, 'rgba(11,17,15,.25)'],
        [0.68, 'rgba(11,17,15,.03)'],
        [0.84, 'rgba(11,17,15,.12)'],
        [1, 'rgba(11,17,15,.94)'],
      ],
    );
  } else {
    tint(
      ctx,
      bounds,
      [0, 0],
      [w, 0],
      [
        [0, 'rgba(10,17,15,.94)'],
        [0.24, 'rgba(10,17,15,.80)'],
        [0.43, 'rgba(10,17,15,.41)'],
        [0.61, 'rgba(10,17,15,.03)'],
        [1, 'rgba(10,17,15,.015)'],
      ],
    );
    tint(
      ctx,
      bounds,
      [0, 0],
      [0, heroH],
      [
        [0, 'rgba(4,9,8,.50)'],
        [0.24, 'rgba(4,9,8,0)'],
        [0.73, 'rgba(4,9,8,0)'],
        [1, 'rgba(4,9,8,.72)'],
      ],
    );
  }
  header(ctx, ui, model, pad, top, narrow || short);
  const paused = model.mode === 'paused';
  const contentTop = narrow
    ? top + (h < 670 ? 42 : 64)
    : short
      ? top + 44
      : clamp(heroH * 0.26, top + 70, 300);
  belgium(ctx, pad + 1, contentTop);
  technical(ctx, 'STAVELOT, BELGIUM', pad + 26, contentTop, narrow || short ? 9 : 11, PAPER);
  const big = narrow ? clamp(w * 0.235, 68, 99) : clamp(Math.min(w * 0.101, heroH * 0.221), 56, 174);
  const sub = narrow ? clamp(w * 0.101, 30, 44) : clamp(Math.min(w * 0.045, heroH * 0.081), 23, 70);
  const titleY = contentTop + (short ? 9 : 16) + big * 0.4;
  label(ctx, 'SPA', pad - big * 0.037, titleY, big, { face: DISPLAY, italic: true, weight: 800 });
  const subY = titleY + big * 0.37 + sub * 0.48;
  label(ctx, 'FRANCORCHAMPS', pad - 2, subY, sub, { face: DISPLAY, italic: true, weight: 800 });
  const metricY = subY + sub * 0.54 + (short ? 12 : 22);
  trackDetails(ctx, pad + 1, metricY, narrow || short);
  const buttonH = short ? 36 : narrow ? 46 : 52;
  const ctaY = Math.min(heroH - buttonH - 24, metricY + (short ? 17 : narrow ? 24 : 33));
  const buttonW = narrow ? 162 : short ? 167 : 202;
  primaryButton(ctx, ui, model, pad, ctaY, buttonW, buttonH);
  if (paused) {
    iconButton(ctx, ui, 'recover', 'reset', '赛车复位', pad + buttonW + 10, ctaY, buttonH);
  }
  carCaption(ctx, w - pad, heroH - (short ? 12 : narrow ? 13 : 25), narrow || short);

  rect(ctx, 0, heroH, w, navH + footH, '#171b19');
  hairline(ctx, 0, heroH, w, 'rgba(241,238,223,.28)');
  const columns = narrow ? 2 : 4,
    rowH = navH / (narrow ? 2 : 1);
  const cellW = (w - pad * 2) / columns;
  sections.forEach(([id, icon, text], i) => {
    const x = pad + (i % columns) * cellW,
      y = heroH + Math.floor(i / columns) * rowH;
    const selected = active(ui, id);
    if (selected) {
      rect(ctx, x, y + 1, cellW, rowH - 1, '#2e342f');
      rect(ctx, x, y + 1, cellW, 2, ORANGE);
    }
    if (i % columns) rect(ctx, x, y + rowH * 0.29, 1, rowH * 0.42, LINE);
    const inset = narrow ? 12 : clamp(cellW * 0.09, 12, 25),
      iconSize = short || narrow ? 18 : 22;
    drawIcon(ctx, icon, x + inset, y + (rowH - iconSize) / 2, iconSize, selected ? ORANGE : '#d1d7cd');
    label(ctx, text, x + inset + iconSize + 10, y + rowH / 2, short || narrow ? 13 : 16);
    if (cellW > 140)
      drawIcon(
        ctx,
        'upRight',
        x + cellW - inset - 12,
        y + rowH / 2 - 6,
        12,
        selected ? PAPER : '#8d978f',
        1.7,
      );
    ui.hit(id, x, y, cellW, rowH, text);
  });
  const footY = h - footH;
  hairline(ctx, pad, footY, w - pad * 2, 'rgba(229,236,227,.14)');
  drawIcon(ctx, paused ? 'pause' : 'flag', pad, footY + (footerContentH - 13) / 2, 13, ORANGE);
  label(ctx, paused ? '练习已暂停' : '自由练习', pad + 20, footY + footerContentH / 2, short ? 10 : 12, {
    color: SECONDARY,
  });
  const [deviceIcon, deviceName] = devices[model.device] ?? devices.keyboard;
  drawIcon(ctx, deviceIcon, w - pad - 47, footY + (footerContentH - 14) / 2, 14, SECONDARY);
  label(ctx, deviceName, w - pad, footY + footerContentH / 2, short ? 10 : 12, {
    color: SECONDARY,
    align: 'right',
  });
}

const choices = {
  keyboardSteering: { tap: '点按渐进', direct: '快速响应' },
  tractionMode: { off: '关闭', sport: '运动', standard: '标准' },
  stabilityMode: { off: '关闭', sport: '运动', standard: '标准' },
  quality: { high: '高画质', standard: '流畅' },
  camera: ['追尾', '引擎盖', '远距'],
};
function settingRows(model) {
  const p = model.prefs;
  const controller = model.panel === 'controller';
  const entries = controller ? [
    ['padSensitivity', 'sliders', '转向灵敏度'],
    ['deadZone', 'wheel', '摇杆中心死区'],
    ['steeringEnd', 'wheel', '满舵触发位置'],
    ['triggerDeadZone', 'brake', '扳机起始死区'],
    ['vibration', 'telemetry', '手柄振动'],
  ] : [
    ['camera', 'camera', '驾驶视角'],
    ['showInstruments', 'monitor', '驾驶仪表'],
    ['keyboardSteering', 'keyboard', '键盘转向'],
    ['controller', 'pad', '手柄设置'],
    ['driftRecoveryAssist', 'wheel', '漂移回正辅助'],
    ['absEnabled', 'brake', '防抱死制动 · ABS'],
    ['tractionMode', 'wheel', '牵引力控制 · TCS'],
    ['stabilityMode', 'car', '车身稳定 · ESC'],
    ['muted', p.muted ? 'muted' : 'volume', '声音'],
    ['volume', 'volume', '主音量'],
    ['quality', 'monitor', '图形质量'],
  ];
  const list = entries.map(([key, icon, name]) => {
    if (key === 'controller') return { id: key, icon, name };
    const limits = ranges[key];
    const on = key === 'muted' ? !p.muted : typeof p[key] === 'boolean' ? p[key] : null;
    const value = choices[key]?.[p[key]] ?? (limits ? Math.round(p[key] * 100) + '%' : on ? '开启' : '关闭');
    const range = limits ? (p[key] - limits[0]) / (limits[1] - limits[0]) : null;
    return { id: 'setting:' + key, icon, name, value, range, on };
  });
  if (!controller && model.mode === 'paused') list.push({ id: 'restart', icon: 'reset', name: '重新开始练习' });
  return list;
}
const guides = {
  keyboard: [
    ['wheel', '转向', 'A / D'],
    ['gas', '油门 / 首页起步', 'W'],
    ['brake', '制动', 'S'],
    ['handbrake', '手刹', '空格'],
    ['camera', '向左 / 右看', '按住 ← / →'],
    ['camera', '向前 / 后看', '按住 ↑ / ↓'],
    ['camera', '切换驾驶视角', 'Tab / C'],
    ['menu', '菜单 / 继续驾驶', 'Esc / P'],
    ['enter', '菜单导航 / 确认', '方向键 / Enter'],
    ['book', '翻页', 'Page Up / Down'],
    ['back', '返回上层', 'Backspace'],
    ['reset', '赛车复位', 'R'],
    ['brake', '倒车', '停稳后松开，再按住制动'],
  ],
  gamepad: [
    ['wheel', '转向', '左摇杆'],
    ['gas', '油门 / 首页起步', 'RT / R2'],
    ['brake', '线性制动', 'LT / L2'],
    ['handbrake', '手刹', 'A / ×'],
    ['camera', '观察四周', '右摇杆'],
    ['camera', '切换驾驶视角', 'RB / R1　或　Y / △'],
    ['menu', '菜单 / 继续驾驶', 'Start / Options'],
    ['enter', '菜单导航', '方向键 / 左摇杆'],
    ['check', '确认', 'A / ×'],
    ['back', '返回上层', 'B / ○'],
    ['book', '菜单翻页 / 切换项目', 'LB / RB'],
    ['reset', '赛车复位', 'B / ○'],
    ['brake', '倒车', '停稳后松开，再按住制动'],
  ],
  touch: [
    ['wheel', '转向', '左右方向键'],
    ['gas', '油门', '油门踏板'],
    ['brake', '制动', '制动踏板'],
    ['handbrake', '手刹', '驻车图标按键'],
    ['menu', '菜单', '轻触暂停图标'],
    ['brake', '倒车', '停稳后松开，再按住制动'],
  ],
};

function drawSettingsRow(ctx, ui, row, x, y, w, h, compact) {
  const selected = active(ui, row.id);
  if (selected) {
    rect(ctx, x, y, w, h, 'rgba(235,239,227,.075)');
    rect(ctx, x, y + 8, 2, h - 16, ORANGE);
  }
  const iconSize = compact ? 16 : 19,
    inset = compact ? 10 : 16;
  drawIcon(ctx, row.icon, x + inset, y + (h - iconSize) / 2, iconSize, selected ? ORANGE : SECONDARY);
  label(ctx, row.name, x + inset + iconSize + 10, y + h / 2, compact ? 12 : 15);
  hairline(ctx, x, y + h - 1, w, 'rgba(223,232,218,.16)');
  if (!row.id.startsWith('setting:')) {
    drawIcon(ctx, 'right', x + w - 29, y + (h - 15) / 2, 15, SECONDARY);
    ui.hit(row.id, x, y, w, h, row.name);
    return;
  }
  const key = row.id.slice(8),
    arrowW = Math.min(h, compact ? 31 : 37);
  const right = x + w - 2;
  const valueX = right - (row.on === null ? arrowW * 2 + 8 : 13);
  label(ctx, row.value, valueX, y + h / 2, compact ? 12 : 14, {
    color: row.on ? '#ffa083' : PAPER,
    align: 'right',
  });
  if (row.on !== null) {
    if (!compact) {
      const cx = valueX - 47;
      rect(ctx, cx, y + h / 2 - 2, 12, 4, row.on ? ORANGE : '#687069');
    }
    ui.hit(row.id, x, y, w, h, row.name, { adjustable: true, value: row.value });
  } else {
    if (row.range !== null && w > 500) {
      const bar = valueX - 111;
      rect(ctx, bar, y + h / 2 - 1, 65, 2, '#515c53');
      rect(ctx, bar, y + h / 2 - 1, 65 * row.range, 2, ORANGE);
    }
    ui.hit(row.id, x, y, w - arrowW * 2 - 2, h, row.name, { adjustable: true, value: row.value });
    for (const [i, sign] of ['-', '+'].entries()) {
      const id = 'adjust:' + key + ':' + sign,
        bx = right - (2 - i) * arrowW;
      if (active(ui, id)) rect(ctx, bx, y + 3, arrowW, h - 6, '#444b44');
      drawIcon(ctx, i ? 'right' : 'left', bx + (arrowW - 12) / 2, y + (h - 12) / 2, 12, SECONDARY, 2);
      ui.hit(id, bx, y, arrowW, h, (i ? '增加' : '减少') + row.name, { pointerOnly: true });
    }
  }
}

function calibration(ctx, model, x, y, w, compact) {
  const pad = model.pad;
  const connected = Boolean(pad?.gamepadConnected);
  const header = connected ? pad.gamepadName.split(' (')[0] : '未连接手柄';
  drawIcon(ctx, 'pad', x + 4, y + 2, 19, connected ? ORANGE : SECONDARY);
  label(ctx, header, x + 32, y + 12, compact ? 12 : 15, { maxWidth: w * .50 });
  label(ctx, connected ? '原始 → 有效行程' : '按手柄按键唤醒', x + w - 4, y + 12, 11,
    { align: 'right', color: SECONDARY });
  const signedPercent = n => Math.round((n || 0) * 100);
  const readings = [
    ['转向', pad?.padAxis, pad?.previewSteer, x + 4, w * .43 - 12, true],
    ['LT', pad?.rawBrake, pad?.previewBrake, x + w * .46, w * .25 - 8, false],
    ['RT', pad?.rawThrottle, pad?.previewThrottle, x + w * .74, w * .26 - 5, false],
  ];
  for (const [name, raw, output, start, width, signed] of readings) {
    technical(ctx, name, start, y + 39, 11, SECONDARY);
    const origin = start + (signed ? width / 2 : 0);
    const travel = signed ? width / 2 : width;
    const end = origin + (output || 0) * travel;
    rect(ctx, start, y + 50, width, 4, '#444c46');
    rect(ctx, Math.min(origin, end), y + 50, Math.abs(end - origin), 4, ORANGE);
    if (connected) rect(ctx, origin + (raw || 0) * travel - 1, y + 47, 2, 10, PAPER);
    const reading = connected ? signedPercent(raw) + ' → ' + signedPercent(output) + '%' : '—';
    technical(ctx, reading, start, y + 70, compact ? 10 : 12, PAPER);
  }
  let bottom = y + 86;
  if (connected) {
    const speedKph = model.mode === 'paused' ? model.state.speedKph : 160;
    const rack = steeringTarget(pad.previewSteer, speedKph, model.prefs.padSensitivity);
    const degrees = Math.round(rack * VEHICLE_SPEC.steeringLockDegrees * 100) / 100;
    label(ctx, '前轮角预览 · ' + Math.round(speedKph) + ' km/h', x + 4, bottom + 6, 11, { color: SECONDARY });
    technical(ctx, degrees.toFixed(2) + '°', x + w - 4, bottom + 6, 13, PAPER, 'right');
    bottom += 23;
  }
  hairline(ctx, x, bottom, w);
  return bottom - y + 8;
}

function subMenu(ctx, ui, model) {
  const w = ui.width,
    h = ui.height,
    compact = w < 640 || h < 470;
  const safe = ui.safe ?? {};
  const pad = Math.max(
    compact ? clamp(w * 0.045, 15, 28) : clamp(w * 0.06, 34, 92),
    (safe.left || 0) + 8,
    (safe.right || 0) + 8,
  );
  const top = Math.max(compact ? 29 : 49, (safe.top || 0) + 22);
  drawMenuArt(ctx, model, w, h, w < 850 && h > w);
  const panelW = Math.min(w - pad * 2, 800);
  const bounds = [0, 0, w, h];
  tint(
    ctx,
    bounds,
    [0, 0],
    [w, 0],
    [
      [0, 'rgba(12,17,15,.98)'],
      [Math.min(0.88, (pad + panelW * 0.75) / w), 'rgba(12,17,15,.965)'],
      [1, 'rgba(12,17,15,.68)'],
    ],
  );
  iconButton(ctx, ui, 'back', 'back', model.panel === 'controller' ? '返回设置' : '返回菜单', pad - 6, top - 19, 38);
  const title = model.panel === 'controller' ? '手柄设置' : sections.find(([id]) => id === model.panel)?.[2] || '';
  label(ctx, title, pad + 46, top, compact ? 22 : 28);
  const right = pad + panelW;
  hairline(ctx, pad, top + (compact ? 24 : 36), panelW);
  let body = top + (compact ? 35 : 53);
  let rows;
  const rowH = h < 435 ? 34 : compact ? 45 : 52;
  if (model.panel === 'controller') {
    body += calibration(ctx, model, pad, body, panelW, compact);
    rows = settingRows(model);
  } else if (model.panel === 'settings') rows = settingRows(model);
  else if (model.panel === 'guide') {
    const gw = Math.min(panelW / 3, 108),
      gh = compact ? 30 : 36;
    for (const [i, [device, [symbol, name]]] of Object.entries(devices).entries()) {
      const id = 'guide:' + device,
        x = pad + gw * i,
        chosen = device === model.guideDevice;
      if (chosen || active(ui, id)) rect(ctx, x, body, gw - 4, gh, chosen ? '#333b34' : '#252d27');
      if (chosen) rect(ctx, x, body + gh - 2, gw - 4, 2, ORANGE);
      drawIcon(ctx, symbol, x + 10, body + (gh - 16) / 2, 16, chosen ? ORANGE : SECONDARY);
      label(ctx, name, x + 35, body + gh / 2, 13);
      ui.hit(id, x, body, gw - 4, gh, name + '操作');
    }
    body += gh + 10;
    rows = guides[model.guideDevice] || guides.keyboard;
  } else if (model.panel === 'records') {
    const records = model.lap?.records || [];
    if (!records.length) {
      drawIcon(ctx, 'timer', pad + 8, body + 13, 26, ORANGE);
      label(ctx, '尚无圈速', pad + 50, body + 26, compact ? 16 : 20);
      label(ctx, '完成一个有效圈后，成绩会出现在这里。', pad + 8, body + 68, compact ? 12 : 14, {
        color: SECONDARY,
      });
      return;
    }
    label(ctx, '个人最佳', pad, body + 13, 13, { color: SECONDARY });
    technical(ctx, formatTime(model.lap.best()), right, body + 13, 24, PAPER, 'right');
    body += 45;
    rows = records;
  } else rows = model.telemetry ?? [];
  const footerY = h - (safe.bottom || 0) - (compact ? 28 : 43);
  const count = Math.max(1, Math.floor((footerY - body - 28) / rowH));
  const pages = Math.max(1, Math.ceil(rows.length / count));
  const page = clamp(model.page || 0, 0, pages - 1);
  ui.page = page;
  rows.slice(page * count, (page + 1) * count).forEach((r, i) => {
    const y = body + i * rowH,
      cy = y + rowH / 2;
    if (model.panel === 'settings' || model.panel === 'controller') {
      drawSettingsRow(ctx, ui, r, pad, y, panelW, rowH, compact);
      return;
    }
    hairline(ctx, pad, y + rowH - 1, panelW, 'rgba(223,232,218,.16)');
    if (model.panel === 'guide') {
      drawIcon(ctx, r[0], pad + 7, cy - 8, 16, SECONDARY);
      label(ctx, r[1], pad + 36, cy, compact ? 12 : 15);
      label(ctx, r[2], right - 7, cy, compact ? 12 : 14, { align: 'right' });
    } else if (model.panel === 'records') {
      const date = new Date(r.date).toLocaleDateString('zh-CN');
      label(ctx, '第 ' + (r.lap || 1) + ' 圈', pad + 7, cy, compact ? 13 : 15);
      label(ctx, date, pad + (compact ? 78 : 101), cy, compact ? 10 : 12, { color: SECONDARY });
      if (r.penalty > 0) {
        const detail = '实跑 ' + formatTime(r.rawTime) + '  +' + r.penalty.toFixed(1) + ' s';
        label(ctx, detail, right - 7, cy - 9, compact ? 10 : 12, { color: '#ffad96', align: 'right' });
        technical(ctx, formatTime(r.time), right - 7, cy + 8, compact ? 13 : 16, PAPER, 'right');
      } else technical(ctx, formatTime(r.time), right - 7, cy, compact ? 14 : 17, PAPER, 'right');
    } else {
      const half = panelW * (compact ? 0.48 : 0.51);
      label(ctx, r[0], pad + 6, cy, compact ? 11 : 14, { color: SECONDARY, maxWidth: half - 12 });
      label(ctx, r[1], right - 6, cy, compact ? 12 : 14, { align: 'right', maxWidth: panelW - half - 8 });
    }
  });
  if (pages > 1) {
    const size = compact ? 34 : 40;
    technical(ctx, page + 1 + ' / ' + pages, pad + 4, footerY, 12, SECONDARY);
    iconButton(ctx, ui, 'page:prev', 'left', '上一页', right - size * 2 - 5, footerY - size / 2, size, {
      disabled: page === 0,
    });
    iconButton(ctx, ui, 'page:next', 'right', '下一页', right - size, footerY - size / 2, size, {
      disabled: page >= pages - 1,
    });
  }
}

export function drawMenu(ctx, ui, model) {
  ctx.save();
  if (model.panel === 'home') home(ctx, ui, model);
  else subMenu(ctx, ui, model);
  if (model.notice && model.panel === 'home') {
    const y = ui.height < 480 ? 60 : 90;
    ctx.font = '600 13px ' + UI;
    const width = Math.min(ui.width - 32, ctx.measureText(model.notice).width + 36);
    rect(ctx, (ui.width - width) / 2, y, width, 32, 'rgba(16,22,19,.92)');
    label(ctx, model.notice, ui.width / 2, y + 16, 13, { align: 'center', maxWidth: width - 22 });
  }
  ctx.restore();
}
