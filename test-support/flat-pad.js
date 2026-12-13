// A wide closed skidpad isolates handling from barriers. Its first long straight
// permits equal initial speeds in brake and transient steering experiments.
export function flatPad({ straight = 2500, grade = 0 } = {}) {
  const bend = 1500, radius = bend / Math.PI;
  const halfLap = straight + bend, length = 2 * halfLap;
  return {
    length,
    at(distance) {
      const d = ((distance % length) + length) % length;
      let x = 0,
        z = d,
        heading = 0;
      if (d >= straight && d < halfLap) {
        heading = (d - straight) / radius;
        x = radius * (1 - Math.cos(heading));
        z = straight + radius * Math.sin(heading);
      } else if (d >= halfLap && d < halfLap + straight) {
        heading = Math.PI;
        x = 2 * radius;
        z = halfLap + straight - d;
      } else if (d >= halfLap + straight) {
        heading = Math.PI + (d - halfLap - straight) / radius;
        x = radius * (1 - Math.cos(heading));
        z = radius * Math.sin(heading);
      }
      return {
        x,
        y: grade * z,
        grade: grade * Math.cos(heading),
        z,
        heading,
        distance: d,
        width: 500,
        barrierNegative: 260,
        barrierPositive: 260,
      };
    },
    sample(x, z) {
      return { ...this.at(z), lateral: x, onRoad: Math.abs(x) < 250 };
    },
  };
}
