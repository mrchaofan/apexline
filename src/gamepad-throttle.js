// A full squeeze can build from zero to full throttle in 110 ms. A lift
// immediately clips the delivered throttle. Further squeezes start there.
export function createThrottlePedal() {
  const riseMs = 110;
  const rest = { time: -Infinity, from: 0, target: 0 };
  const changes = [];
  let held = rest;

  function level(segment, time) {
    return Math.min(segment.target, segment.from + (time - segment.time) / riseMs);
  }

  function area(segment, start, end) {
    const from = level(segment, start);
    const duration = end - start;
    const rising = Math.min(duration, (segment.target - from) * riseMs);
    return rising * (from + rising / (2 * riseMs)) + (duration - rising) * segment.target;
  }

  return {
    sample(time, target) {
      const last = changes.at(-1) ?? held;
      if (last.target === target) return;
      changes.push({ time, target, from: Math.min(target, level(last, time)) });
    },
    mean(start, end) {
      while (changes.length && changes[0].time <= start) held = changes.shift();
      if (end <= start) return level(held, start);
      let segment = held, since = start, total = 0;
      for (const change of changes) {
        if (change.time >= end) break;
        total += area(segment, since, change.time);
        segment = change;
        since = change.time;
      }
      return (total + area(segment, since, end)) / (end - start);
    },
    reset() {
      held = rest;
      changes.length = 0;
    },
  };
}
