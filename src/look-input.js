const arrows = new Map([
  ['ArrowLeft', ['x', -1]], ['ArrowRight', ['x', 1]],
  ['ArrowUp', ['y', -1]], ['ArrowDown', ['y', 1]],
]);
const stickDeadZone = 0.15;

// Camera inputs are render-frame commands. They never enter the driving
// queue or select the active steering/pedal device.
export function createLookInput() {
  const held = new Set();
  let padIndex, padName, stickReady = false;
  const centre = { x: 0, y: 0 };
  return {
    press(code, repeat = false) {
      if (!arrows.has(code)) return false;
      if (!repeat) held.add(code);
      return true;
    },
    release(code) { return held.delete(code); },
    clear() {
      held.clear();
      stickReady = false;
    },
    sample(status) {
      if (padIndex !== status.gamepadIndex || padName !== status.gamepadName || !status.gamepadConnected) {
        padIndex = status.gamepadIndex;
        padName = status.gamepadName;
        stickReady = false;
      }
      const x = status.rawLookX || 0, y = status.rawLookY || 0;
      const radius = Math.hypot(x, y);
      if (status.gamepadConnected && radius <= stickDeadZone) stickReady = true;
      if (held.size) {
        // Latest opposing key wins on each axis. Keep both axes for a diagonal glance.
        const view = { x: 0, y: 0 };
        for (const code of held) {
          const [axis, sign] = arrows.get(code);
          view[axis] = sign;
        }
        const length = Math.hypot(view.x, view.y);
        return { x: view.x / length, y: view.y / length };
      }
      if (!stickReady || radius <= stickDeadZone) return centre;
      const scale = (Math.min(radius, 1) - stickDeadZone) / ((1 - stickDeadZone) * radius);
      return { x: x * scale, y: y * scale };
    },
  };
}
