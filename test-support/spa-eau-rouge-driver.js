import { spaRacingLineSteering } from './spa-racing-line.js';
import { createSpeedController } from './speed-controller.js';

// Reference-driver line for the dry Sorg onboard. Each sample specifies
// station, offset towards the driver's left, and slope. The line leaves room
// for the car to rotate before the vertical crest unloads the inside tyres.
const guide = [
  [666, -0.0, -0.0], [688, -0.0, -0.0], [705, -0.0677, -0.01544],
  [719, -0.3994, -0.026636], [737, -0.8788, -0.026629], [793, -2.374, -0.026959],
  [828, -3.3523, -0.029676], [837, -3.626, -0.031054], [846, -3.8563, -0.015376],
  [853, -3.8712, 0.011163], [861, -3.6716, 0.038187], [871, -3.0424, 0.094701],
  [877, -2.3378, 0.137701], [893, 0.2859, 0.170001], [904, 1.9197, 0.113099],
  [911, 2.4534, 0.039376], [921, 2.6025, 0.008709], [937, 2.664, -0.014894],
  [948, 2.2114, -0.071163], [961, 0.7943, -0.145544], [969, -0.5165, -0.179771],
  [980, -2.3142, -0.118061], [992, -3.2695, -0.083616], [1005, -4.3386, -0.029933],
  [1017, -4.3874, -0.025559], [1025, -4.7167, -0.039213], [1030, -4.8222, -0.000257],
  [1041, -4.6239, 0.014194], [1052, -4.3743, 0.055096], [1064, -3.4014, 0.071731],
  [1076, -2.672, 0.083513], [1085, -1.7137, 0.11008], [1090, -1.2339, 0.079167],
  [1099, -0.6697, 0.057409], [1107, -0.1458, 0.07378], [1114, 0.419, 0.086665],
  [1124, 1.2453, 0.069909], [1133, 1.6598, 0.017602], [1147, 1.146, -0.087034],
  [1162, -0.5821, -0.122468], [1173, -1.9286, -0.125652], [1186, -3.427, -0.091359],
  [1203, -4.2834, -0.009876], [1210, -4.2329, 0.023744], [1223, -3.738, 0.041754],
  [1246, -2.805, 0.040107], [1290, -1.0534, 0.039692], [1303, -0.5375, 0.039675],
  [1316, -0.0965, 0.021004], [1328, -0.0, 0.000777], [1340, -0.0, -0.0],
];

function referencePoint(track, station) {
  const road = track.at(station);
  if (station <= guide[0][0] || station >= guide.at(-1)[0]) return road;
  const end = guide.findIndex(([d]) => d >= station);
  const [a, from, m] = guide[end - 1], [b, to, n] = guide[end];
  const span = b - a, t = (station - a) / span, u = 1 - t;
  const offset = u * u * ((1 + 2 * t) * from + t * span * m) +
    t * t * ((1 + 2 * u) * to - u * span * n);
  return { x: road.x + Math.cos(road.heading) * offset, z: road.z - Math.sin(road.heading) * offset };
}

export function createEauRougeBenchmarkDriver(track, speedOffsetKph = 0) {
  const steer = spaRacingLineSteering(track, d => referencePoint(track, d), {
    lookAheadMetres: 2.5143, lookAheadSeconds: 0.42022, slipCorrection: 0.68774,
    frontSlipAngle: 0.15370, rackStep: 0.045,
  });
  const approach = (231 + speedOffsetKph) / 3.6;
  const uphill = (195.780 + speedOffsetKph) / 3.6;
  const exit = (206 + speedOffsetKph) / 3.6;
  const pedals = createSpeedController(0.342 / 3.6, 0.28, 1 / 120);
  const brakeStart = 867.93, brakeEnd = 1004.55, powerStart = 1050, powerEnd = 1270;
  const deceleration = (uphill ** 2 - approach ** 2) / (2 * (brakeEnd - brakeStart));
  const exitSpeedGradient = (exit - uphill) / (powerEnd - powerStart);
  return function drive(state) {
    const d = state.distance, speed = state.speedKph / 3.6;
    let target = approach, acceleration = 0;
    if (d >= brakeStart && d < brakeEnd) {
      acceleration = deceleration;
      target = Math.sqrt(approach ** 2 + 2 * deceleration * (d - brakeStart));
    } else if (d >= brakeEnd) {
      target = uphill;
      if (d > powerStart) {
        target += Math.min(d - powerStart, powerEnd - powerStart) * exitSpeedGradient;
        if (d < powerEnd) acceleration = exitSpeedGradient * speed;
      }
    }
    // The driver anticipates grade and drag, then corrects speed error using
    // the pedals. Nothing writes to the rigid body, contact forces or wheels.
    const effort = acceleration + 9.81 * track.at(d).grade + 1.4;
    const pedal = pedals(3.6 * (target - speed), effort / (effort > 0 ? 3.6 : 12));
    return { throttle: Math.max(0, pedal), brake: Math.max(0, -pedal), steer: steer(state) };
  };
}
