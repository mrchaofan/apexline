import { supportsDrivingPad } from './input.js';

function value(pad, index) {
  const button = pad.buttons[index];
  return typeof button === 'number' ? button : button?.value ?? Number(Boolean(button?.pressed));
}
const held = (pad, index) => Boolean(pad.buttons[index]?.pressed || value(pad, index) > 0.5);

function stickDirection(pad, previous) {
  const x = pad.axes[0] || 0, y = pad.axes[1] || 0;
  const threshold = previous ? 0.38 : 0.55;
  if (Math.max(Math.abs(x), Math.abs(y)) <= threshold) return '';
  if (Math.abs(x) > Math.abs(y)) return x < 0 ? 'left' : 'right';
  return y < 0 ? 'up' : 'down';
}

export function createPadShortcuts() {
  let history = new Map(), lastScreen, needNeutral = false;
  return {
    suspend() {
      history.clear();
      needNeutral = true;
    },
    read(pads, { mode, panel, status, triggerDeadZone, now }) {
      const next = new Map();
      let choice = null;
      const driving = mode === 'running';
      const screen = mode + '/' + panel;
      for (const pad of pads) {
        if (!supportsDrivingPad(pad)) continue;
        const old = history.get(pad.index);
        const before = old?.id === pad.id ? old : null;
        const buttons = pad.buttons.map((_, i) => held(pad, i));
        const press = i => buttons[i] && !before?.buttons[i];
        const gas = value(pad, 7), brake = value(pad, 6);
        const stick = stickDirection(pad, before?.stick);
        const dpad = buttons[12] ? 'up' : buttons[13] ? 'down' : buttons[14] ? 'left' : buttons[15] ? 'right' : '';
        const stickReady = !stick || (screen === lastScreen && before?.stickReady);
        const direction = dpad || (stickReady && panel !== 'controller' ? stick : '');
        const centre = Math.abs(pad.axes[0] || 0) <= (status.deadZone || 0.012);
        const pedalRest = Math.max(0.035, triggerDeadZone ?? 0);
        const neutralPedals = gas <= pedalRest && brake <= pedalRest;
        const neutral = !buttons.some(Boolean) && !stick && centre && neutralPedals;
        const blocked = (before ? before.blocked : needNeutral) && !neutral;
        const threshold = Math.max(0.05, triggerDeadZone ?? 0);
        const launchArmed = mode === 'ready' && panel === 'home' && !blocked && (
          (neutralPedals && centre && !buttons[0]) ||
          (screen === lastScreen && before?.launchArmed && gas <= threshold && brake <= pedalRest && centre)
        );
        let repeatAt = before?.repeatAt ?? 0, action = '';
        if (!blocked) {
          if (press(9)) action = 'menu';
          else if (driving) {
            // A button already held as a controller connects is not a recovery request.
            if (before && press(1)) action = 'recover';
            else if (before && (press(3) || press(5))) action = 'camera';
          } else if (press(1)) action = 'back';
          else if (press(0)) action = 'confirm';
          else if (press(4)) action = 'previous';
          else if (press(5)) action = 'next';
          else if (mode === 'ready' && panel === 'home' && before?.launchArmed && gas > threshold && brake <= pedalRest && centre) {
            action = 'launch';
          } else if (direction && (direction !== before?.direction || now >= repeatAt)) {
            action = direction;
            repeatAt = now + (direction === before?.direction ? 150 : 380);
          }
        }
        next.set(pad.index, { id: pad.id, buttons, stick, stickReady, direction, repeatAt, blocked, launchArmed });
        const owner = status.gamepadIndex === pad.index && status.gamepadName === pad.id;
        if (action && (!driving || status.source !== 'gamepad' || owner) && (!choice || owner)) {
          choice = { action, padIndex: pad.index };
        }
      }
      history = next;
      lastScreen = screen;
      if (next.size) needNeutral = false;
      return choice;
    },
  };
}
