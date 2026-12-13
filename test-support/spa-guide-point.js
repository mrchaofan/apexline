// Cubic Hermite interpolation along a surveyed path offset.
export function guidePoint(track, guide, distance) {
  if (distance < guide[0][0] || distance > guide.at(-1)[0]) return null;
  const i = Math.max(1, guide.findIndex(([station]) => station >= distance));
  const [start, from, startSlope] = guide[i - 1], [end, to, endSlope] = guide[i];
  const span = end - start, t = (distance - start) / span, u = 1 - t;
  const offset = u * u * ((1 + 2 * t) * from + span * t * startSlope) +
    t * t * ((1 + 2 * u) * to - span * u * endSlope);
  const p = track.at(distance);
  return { x: p.x + Math.cos(p.heading) * offset, z: p.z - Math.sin(p.heading) * offset, y: p.y };
}
