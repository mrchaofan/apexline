import { cornerAt } from './map.js';
import { MAX_STEER } from './steering.js';

const devices = { keyboard: '键盘', gamepad: '手柄', touch: '触屏' };
const drivingKeys = {
  KeyW: 'W',
  KeyA: 'A',
  KeyS: 'S',
  KeyD: 'D',
  Space: '空格',
  left: '左转',
  right: '右转',
  gas: '油门',
  brake: '制动',
  handbrake: '手刹',
};
const degrees = 180 / Math.PI;
const unavailable = '—';
const wheelNames = ['左前', '右前', '左后', '右后'];
const surfaces = { asphalt: '沥青', paint: '标线', kerb: '路肩', grass: '草地', air: '离地' };

// Positive values mean driver-right in this readout. Wheel and body rotations
// from the +Y physics axes use the opposite sign.
function direction(value, unit, precision = 0) {
  if (!Number.isFinite(value)) return unavailable;
  const magnitude = Math.abs(value).toFixed(precision);
  if (Number(magnitude) === 0) return magnitude + unit;
  return (value > 0 ? '右 ' : '左 ') + magnitude + unit;
}
const percent = (x) => direction(x * 100, '%', 0);
const angle = (x) => direction(-x * degrees, '°', 1);

const labels = {
  device: '输入设备', keys: '按下的驾驶键', pedalTargets: '油门 / 刹车目标', pedals: '油门 / 刹车执行', handbrake: '手刹',
  raw: '原始转向', commands: '请求 / 执行转向', angle: '等效前轮角', wheels: '左右前轮角',
  peak: '最近转向 · 里程 / 峰值', yaw: '横摆角速度', latency: '输入处理延迟', axis: '摇杆原始 X',
  deadZone: '摇杆死区', corner: '当前路段', location: '里程 / 横向位置', surfaces: '四轮路面', grades: '四轮纵坡',
  axleLoads: '前 / 后轴载荷', frontForces: '前轴制动 / 侧向力', esc: 'ESC 差动制动',
  abs: 'ABS 调压车轮', clutch: '离合接合', tcCut: 'TCS 限扭', torqueBalance: '发动机 / 离合扭矩',
  traction: '后轴牵引力', slipSpeed: '左右后胎滑移速度', tick: '物理步',
};

// Captured at pause so entering a menu cannot erase the last driving inputs.
export function telemetryRows({ input, status, state, latencyMs }) {
  const values = {};
  const setField = (name, value) => { values[name] = value; };
  const source = input?.source ?? status?.source;
  if (state) setField('corner', cornerAt(state.distance));
  const left = state?.wheels?.[0]?.steer,
    right = state?.wheels?.[1]?.steer;
  setField('device', devices[source] ?? unavailable);
  setField('raw', percent(input?.rawSteer));
  setField('angle', direction(state?.steering * MAX_STEER * degrees, '°', 1));
  setField('commands', percent(input?.targetSteer ?? input?.steer) + ' / ' + percent(state?.steering));
  setField('wheels', angle(left) + ' / ' + angle(right));
  const peak = state?.lastSteeringInput;
  setField('peak', peak ? Math.round(peak.distance) + ' m · ' + angle(peak.left) + ' / ' + angle(peak.right) : unavailable);
  setField('yaw', direction(-state?.yawRate * degrees, '°/s', 1));
  const rearLeft = state?.wheels?.[2], rearRight = state?.wheels?.[3];
  if (rearLeft && rearRight) {
    const wheels = state.wheels;
    const road = wheels.map((w) => surfaces[w.surface] ?? unavailable);
    setField('surfaces', road.slice(0, 2).join(' / ') + ' · ' + road.slice(2).join(' / '));
    const grades = wheels.map(w => w.roadGrade == null ? unavailable : (100 * w.roadGrade).toFixed(1) + '%');
    setField('grades', grades.slice(0, 2).join(' / ') + ' · ' + grades.slice(2).join(' / '));
    const lateral = Math.abs(state.lateral);
    const position = lateral < 0.1 ? '中线' : (state.lateral > 0 ? '左 ' : '右 ') + lateral.toFixed(1) + ' m';
    setField('location', Math.round(state.distance) + ' m / ' + position);
    const fzFront = wheels[0].normalLoad + wheels[1].normalLoad;
    const fzRear = rearLeft.normalLoad + rearRight.normalLoad;
    setField('axleLoads', (fzFront / 1000).toFixed(2) + ' / ' + (fzRear / 1000).toFixed(2) + ' kN');
    const directionOfTravel = state.signedSpeed < 0 ? -1 : 1;
    const frontBraking = Math.max(0, -directionOfTravel * (wheels[0].bodyForwardForce + wheels[1].bodyForwardForce));
    const frontCornering = Math.abs(wheels[0].bodyLateralForce + wheels[1].bodyLateralForce);
    setField('frontForces', (frontBraking / 1000).toFixed(2) + ' / ' + (frontCornering / 1000).toFixed(2) + ' kN');
    setField('clutch', Math.round(100 * state.clutch) + '%');
    setField('tcCut', input?.tractionMode === 'off' ? '已关闭' : Math.round(100 * state.tractionControlCut) + '%');
    setField('torqueBalance', Math.round(state.engineTorque) + ' / ' + Math.round(state.clutchTorque) + ' N·m');
    setField('esc', input?.stabilityMode === 'off' ? '已关闭' : Math.round(100 * state.stabilityBrake) + '%');
    const modulating = wheelNames.filter((_, i) => wheels[i].absActive);
    setField('abs', input?.absEnabled === false ? '已关闭' : modulating.join('、') || '无');
    setField('traction', ((rearLeft.tractionForce + rearRight.tractionForce) / 1000).toFixed(1) + ' kN');
    setField('slipSpeed', Math.round(3.6 * rearLeft.slipSpeed) + ' / ' +
      Math.round(3.6 * rearRight.slipSpeed) + ' km/h');
  }
  const held = source === 'touch' ? status?.touchActions : status?.keys;
  const keys = (held ?? []).map((key) => drivingKeys[key] ?? key);
  setField('keys', keys.length ? keys.join(' + ') : '无');
  const pedalPercent = value => Math.round(100 * (value || 0)) + '%';
  const pedals = (gas, brake) => pedalPercent(gas) + ' / ' + pedalPercent(brake);
  if (source === 'gamepad') {
    setField('pedalTargets', pedals(input?.targetThrottle ?? status?.previewThrottle, input?.targetBrake ?? status?.previewBrake));
  }
  setField('pedals', pedals(input?.throttle, input?.brake));
  setField('handbrake', pedalPercent(input?.handbrake));
  const axis = status?.padAxis,
    deadZone = status?.deadZone;
  const rawAxis = Number.isFinite(axis) ? (axis > 0 ? '+' : '') + axis.toFixed(3) : unavailable;
  const inDeadZone = Number.isFinite(axis) && Number.isFinite(deadZone) && Math.abs(axis) <= deadZone;
  setField('axis', rawAxis + (inDeadZone ? ' · 死区内' : ''));
  setField(
    'deadZone',
    Number.isFinite(deadZone) ? Number((100 * deadZone).toFixed(1)) + '%' : unavailable,
  );
  setField(
    'tick',
    Number.isFinite(state?.physicsTick)
      ? String(state.physicsTick)
      : unavailable,
  );
  const measured = Number.isFinite(latencyMs) && latencyMs >= 0;
  setField('latency', measured ? latencyMs.toFixed(1) + ' ms' : unavailable);
  return Object.entries(labels)
    .filter(([key]) => key !== 'pedalTargets' || source === 'gamepad')
    .map(([key, label]) => [label, values[key] ?? unavailable]);
}
