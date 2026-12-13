export { WHEELBASE, MAX_STEER } from './vehicle-spec.js';

export function travelSlip(state) {
  if (!state || state.speedKph < 10 || state.gear < 0) return 0;
  const sin = Math.sin(state.heading),
    cos = Math.cos(state.heading);
  const side = state.velocity.x * cos - state.velocity.z * sin;
  const forward = state.velocity.x * sin + state.velocity.z * cos;
  return Math.atan2(side, Math.max(0.5, forward));
}
