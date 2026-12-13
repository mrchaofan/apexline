// Left and right distances from the existing survey reference to the white lines.
// Each successive pair is 4 m further around the 7004 m lap; values in cm.
// Derived from Service public de Wallonie (SPW) Orthophotos 2023 Été and
// 2025 Printemps under CC BY 4.0. See docs/spa-gt4-validation.md for provenance.
import lineDistancesCm from './track-width-data.json' with { type: 'json' };

const stationSpacing = 4;
const stations = lineDistancesCm.length / 2;

// Monotone periodic Hermite interpolation preserves the measured values and
// prevents a local width minimum from overshooting into the racing surface.
function tangent(previous, current, next) {
  const before = current - previous, after = next - current;
  return before * after > 0 ? 2 * before * after / (before + after) : 0;
}

const sides = [0, 1].map(side => {
  const sample = i => lineDistancesCm[2 * ((i + stations) % stations) + side] / 100;
  return Array.from({ length: stations }, (_, i) => {
    const a = sample(i), b = sample(i + 1);
    const m = tangent(sample(i - 1), a, b), n = tangent(a, b, sample(i + 2));
    return [a, m, 3 * (b - a) - 2 * m - n, 2 * (a - b) + m + n];
  });
});

// The caller supplies a wrapped station in [0, 7004).
export function whiteLineDistance(station, side) {
  const u = station / stationSpacing, i = Math.floor(u), t = u - i;
  const [a, b, c, d] = sides[side > 0 ? 0 : 1][i];
  return ((d * t + c) * t + b) * t + a;
}
