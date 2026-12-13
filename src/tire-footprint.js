import { halfRoadWidth, KERB_INNER_EDGE, PAINT_OUTER_EDGE } from './road-surface.js';

const GAUSS = 1 / (2 * Math.sqrt(3));

// Area of a rotated rectangle below a line. The projected coordinates of
// uniform tread points are the sum of two uniforms, with a trapezoidal CDF.
function fractionBelow(offset, widthProjection, lengthProjection) {
  const a = Math.abs(widthProjection),
    b = Math.abs(lengthProjection);
  const major = Math.max(a, b),
    minor = Math.min(a, b);
  const range = major + minor,
    t = offset + range / 2;
  if (t <= 0) return 0;
  if (t >= range) return 1;
  if (minor < 1e-7) return t / major;
  if (t < minor) return (t * t) / (2 * major * minor);
  if (t > major) return 1 - (range - t) ** 2 / (2 * major * minor);
  return (t - minor / 2) / major;
}

export function sampleTireFootprint(track, point, wheelHeading, near, surfaceGrip, width = 0.24, length = 0.2) {
  if (!track.surfaceAt) return null;
  const center = track.surfaceAt(point.x, point.z, near.distance);
  const p = track.at(center.distance);
  const halfDiagonal = Math.hypot(width, length) / 2;
  const edge = Math.abs(center.lateral) - halfRoadWidth(p, center.lateral);
  if (edge < KERB_INNER_EDGE - halfDiagonal - 0.04 || edge > PAINT_OUTER_EDGE + halfDiagonal + 0.04) {
    return {
      ...center,
      grip: surfaceGrip[center.surface],
      grassCoverage: Number(center.surface === 'grass'),
      kerbCoverage: Number(center.surface === 'kerb'),
      paintCoverage: Number(center.surface === 'paint'),
    };
  }

  const yaw =
    typeof wheelHeading === 'number' ? wheelHeading : Math.atan2(wheelHeading.x, wheelHeading.z);
  const sinYaw = Math.sin(yaw),
    cosYaw = Math.cos(yaw),
    relative = yaw - p.heading;
  const cosDelta = Math.cos(relative),
    sinDelta = Math.sin(relative);
  const sign = center.lateral < 0 ? -1 : 1;
  // For a positive yaw, the rolling direction gains a +lateral component.
  const crossWidth = sign * width * cosDelta,
    crossLength = sign * length * sinDelta;
  const metric = p.horizontalPerMetre * Math.max(0.18, 1 - center.lateral * p.curvature);
  const alongWidth = (-width * sinDelta) / metric,
    alongLength = (length * cosDelta) / metric;
  const halfSpan = (Math.abs(alongWidth) + Math.abs(alongLength)) / 2;
  const d = center.distance,
    field = sign > 0 ? 'kerbPositive' : 'kerbNegative';
  const before = track.at(d - halfSpan),
    after = track.at(d + halfSpan);
  const roadHalfGrade = (halfRoadWidth(after, sign) - halfRoadWidth(before, sign)) / (2 * halfSpan);
  function within(outwardOffset, offsetGrade = 0) {
    const slope = roadHalfGrade + offsetGrade;
    return fractionBelow(
      outwardOffset - edge,
      crossWidth - slope * alongWidth,
      crossLength - slope * alongLength,
    );
  }

  // A tyre can overlap the start/end of a painted runoff even if the centre
  // is entirely over grass. Integrate the portion alongside the kerb too.
  let apron = Number(p[field] > 0);
  if (before[field] > 0 !== after[field] > 0) {
    const entering = after[field] > 0;
    let lo = -halfSpan,
      hi = halfSpan;
    for (let i = 0; i < 12; i++) {
      const m = (lo + hi) / 2;
      if (track.at(d + m)[field] > 0 === entering) hi = m;
      else lo = m;
    }
    const fraction = fractionBelow((lo + hi) / 2, alongWidth, alongLength);
    apron = entering ? 1 - fraction : fraction;
  }
  const bareAsphalt = within(0);
  const kerbStart = within(KERB_INNER_EDGE);
  const kerbEnd = Math.max(kerbStart, within(p[field], (after[field] - before[field]) / (2 * halfSpan)));
  const paintEnd = Math.max(kerbEnd, within(PAINT_OUTER_EDGE));
  const asphaltCoverage = bareAsphalt * (1 - apron) + kerbStart * apron;
  const kerbCoverage = (kerbEnd - kerbStart) * apron;
  const paintCoverage = (paintEnd - kerbEnd) * apron;
  const grassCoverage = Math.max(0, 1 - asphaltCoverage - kerbCoverage - paintCoverage);
  const grip =
    asphaltCoverage * surfaceGrip.asphalt +
    kerbCoverage * surfaceGrip.kerb +
    paintCoverage * surfaceGrip.paint +
    grassCoverage * surfaceGrip.grass;

  let height = 0,
    nx = 0,
    ny = 0,
    nz = 0;
  for (const side of [-1, 1])
    for (const end of [-1, 1]) {
      const across = side * width * GAUSS,
        along = end * length * GAUSS;
      const sample = track.surfaceAt(
        point.x + across * cosYaw + along * sinYaw,
        point.z - across * sinYaw + along * cosYaw,
        d,
      );
      height += sample.height;
      nx += sample.normal.x;
      ny += sample.normal.y;
      nz += sample.normal.z;
    }
  const inverseLength = 1 / Math.hypot(nx, ny, nz);
  return {
    ...center,
    height: height / 4,
    normal: { x: nx * inverseLength, y: ny * inverseLength, z: nz * inverseLength },
    grip,
    grassCoverage,
    kerbCoverage,
    paintCoverage,
  };
}
