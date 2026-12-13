import { MAX_STEER, WHEELBASE } from '../src/steering.js';
import { VEHICLE_SPEC } from '../src/vehicle-spec.js';

export function spaEauRougeLine(track, lateralScale = 1) {
  // Distance (m), signed offset from the centreline (m), and offset slope (m/m).
  // The line allows room to change direction before the uphill crest unloads the tyres.
  const knots = [
    [666, -0.0, -0.0], [690, -0.0, -0.0], [708, -0.0678, -0.015758],
    [722, -0.4129, -0.027884], [739, -0.8868, -0.027874], [793, -2.3932, -0.027985],
    [830, -3.455, -0.030254], [840, -3.7662, -0.03199], [857, -4.0132, 0.014775],
    [880, -2.447, 0.143364], [896, 0.3164, 0.181122], [908, 2.2005, 0.115369],
    [914, 2.6907, 0.048634], [924, 2.911, 0.014541], [941, 3.0368, -0.016367],
    [965, 0.9967, -0.15782], [973, -0.4465, -0.200631], [982, -2.1932, -0.167061],
    [996, -3.8732, -0.121645], [1005, -4.9093, -0.080836], [1010, -5.1163, -0.004185],
    [1020, -4.9537, -6.3e-05], [1031, -5.0857, 0.008046], [1043, -4.6223, 0.039843],
    [1055, -4.1517, 0.068829], [1067, -3.0111, 0.084531], [1080, -2.0926, 0.096834],
    [1092, -0.7867, 0.085149], [1102, -0.2021, 0.046198], [1111, 0.2693, 0.059227],
    [1133, 1.5166, 0.021419], [1148, 1.0566, -0.082134], [1164, -0.7594, -0.121609],
    [1176, -2.1822, -0.120996], [1190, -3.7235, -0.084273], [1206, -4.4711, -0.009281],
    [1225, -3.9461, 0.04356], [1246, -3.063, 0.041628], [1292, -1.1519, 0.041536],
    [1306, -0.5705, 0.041529], [1319, -0.1052, 0.022596], [1340, 0.0005, -0.00026],
  ];
  return function lineAt(distance) {
    let offset = 0;
    const end = knots.findIndex(([station]) => station >= distance);
    if (end > 0) {
      const [a, y0, slope0] = knots[end - 1];
      const [b, y1, slope1] = knots[end];
      const width = b - a, t = (distance - a) / width, u = 1 - t;
      offset = u * u * ((1 + 2 * t) * y0 + t * width * slope0) +
        t * t * ((1 + 2 * u) * y1 - u * width * slope1);
    }
    offset *= lateralScale;
    const p = track.at(distance);
    return { x: p.x + Math.cos(p.heading) * offset, z: p.z - Math.sin(p.heading) * offset };
  };
}

export function spaRacingLineSteering(track, lineAt = spaEauRougeLine(track), {
  lookAheadMetres = 4, lookAheadSeconds = 0.4, slipCorrection = 0.85,
  frontSlipAngle = 0.14, rackStep = 0.04,
} = {}) {
  const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
  let steer = 0;
  return function steerAlongLine(s) {
    const speed = s.speedKph / 3.6;
    const aim = lineAt(s.distance + (lookAheadMetres + lookAheadSeconds * speed));
    const dx = aim.x - s.position.x, dz = aim.z - s.position.z;
    const slip = speed > 1 ? Math.atan2(s.velocity.x, s.velocity.z) - s.heading : 0;
    const beta = Math.atan2(Math.sin(slip), Math.cos(slip));
    const bearing = Math.atan2(dx, dz) - s.heading - slipCorrection * beta;
    const curvature = 2 * Math.sin(bearing) / Math.max(2, Math.hypot(dx, dz));
    // Preview driver with yaw-rate feedback. Bound the driver's steering demand at
    // speed to avoid asking the front tyres for more angle once they are sliding.
    const desired = Math.atan(WHEELBASE * curvature) + 0.0048 * speed * speed * curvature +
      0.14 * (speed * curvature - s.yawRate);
    const frontToCG = WHEELBASE * (1 - VEHICLE_SPEC.frontWeightShare);
    const frontVelocityAngle = Math.atan2(speed * Math.sin(beta) + frontToCG * s.yawRate,
      Math.max(1, speed * Math.cos(beta)));
    const angle = speed > 16 ? clamp(desired, frontVelocityAngle - frontSlipAngle, frontVelocityAngle + frontSlipAngle) : desired;
    steer += clamp(-clamp(angle / MAX_STEER, -1, 1) - steer, -rackStep, rackStep);
    return steer;
  };
}
