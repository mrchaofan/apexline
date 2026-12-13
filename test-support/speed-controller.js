// Offline test driver. Integrate only when the pedals have authority or the
// error acts to bring a saturated pedal back into its working range.
export function createSpeedController(kp, ki, dt) {
  let integral = 0;
  return (errorKph, feedForward = 0) => {
    const demand = kp * errorKph + integral + feedForward;
    if ((demand < 1 || errorKph < 0) && (demand > -1 || errorKph > 0)) {
      integral = Math.max(-1, Math.min(1, integral + ki * errorKph * dt));
    }
    return Math.max(-1, Math.min(1, demand));
  };
}
