import assert from 'node:assert/strict';
import test from 'node:test';
import { createPadShortcuts } from '../src/gamepad-shortcuts.js';

function controller(index = 0) {
  return { id: 'Controller ' + index, index, mapping: 'standard', axes: [0, 0],
    buttons: Array.from({ length: 17 }, () => ({ value: 0, pressed: false })) };
}
function fixture() {
  const shortcuts = createPadShortcuts();
  const pad = controller();
  let now = 0;
  const state = { mode: 'ready', panel: 'home', status: { source: 'keyboard', deadZone: 0.1 },
    triggerDeadZone: 0.02 };
  function read(pads = [pad], elapsed = 16) {
    now += elapsed;
    return shortcuts.read(pads, { ...state, now });
  }
  return { pad, shortcuts, state, read, action: () => read()?.action };
}

test('RT launches from the grid once, including a gradual squeeze and calibrated resting triggers', () => {
  for (const deadZone of [0, 0.02, 0.10]) {
    const { pad, state, action } = fixture();
    state.triggerDeadZone = deadZone;
    pad.buttons[7].value = 0.9;
    assert.equal(action(), undefined, 'held when connected');
    assert.equal(action(), undefined);
    pad.buttons[6].value = deadZone;
    const start = Math.max(0.05, deadZone);
    for (let raw = deadZone; raw < start; raw += 0.01) {
      pad.buttons[7].value = raw;
      assert.equal(action(), undefined);
    }
    pad.buttons[7].value = start;
    assert.equal(action(), undefined);
    pad.buttons[7].value = start + 0.01;
    assert.equal(action(), 'launch');
    assert.equal(action(), undefined);
    for (const [mode, panel] of [['paused', 'home'], ['ready', 'settings'], ['ready', 'controller']]) {
      Object.assign(state, { mode, panel });
      pad.buttons[7].value = 0;
      action();
      pad.buttons[7].value = 1;
      assert.equal(action(), undefined);
    }
  }
});

test('driving shortcuts act once per press and the same buttons have distinct menu actions', () => {
  const { pad, state, action } = fixture();
  for (const [mode, cases] of [
    ['running', [[0, undefined], [2, undefined], [5, 'camera'], [3, 'camera'], [1, 'recover'], [9, 'menu']]],
    ['paused', [[0, 'confirm'], [1, 'back'], [4, 'previous'], [5, 'next'], [9, 'menu']]],
  ]) {
    state.mode = mode;
    for (const [button, expected] of cases) {
      assert.equal(action(), undefined);
      pad.buttons[button].value = 1;
      assert.equal(action(), expected);
      assert.equal(action(), undefined);
      pad.buttons[button].value = 0;
    }
  }
});

test('menu navigation supports four D-pad and stick directions with controlled hold-to-repeat', () => {
  const { pad, read } = fixture();
  for (const [button, axes, direction] of [
    [12, [0, -1], 'up'], [13, [0, 1], 'down'], [14, [-1, 0], 'left'], [15, [1, 0], 'right'],
  ]) {
    read();
    pad.buttons[button].value = 1;
    assert.equal(read()?.action, direction);
    assert.equal(read([pad], 379), null);
    assert.equal(read([pad], 1)?.action, direction);
    assert.equal(read([pad], 149), null);
    assert.equal(read([pad], 1)?.action, direction);
    pad.buttons[button].value = 0;
    read();
    pad.axes = axes;
    assert.equal(read()?.action, direction);
    pad.axes = [0, 0];
  }
});

test('steering held through pause is ignored by the menu and a calibration sweep never navigates', () => {
  const { pad, state, action } = fixture();
  state.mode = 'running';
  action();
  pad.axes[0] = 1;
  pad.buttons[9].value = 1;
  assert.equal(action(), 'menu');
  state.mode = 'paused';
  pad.buttons[9].value = 0;
  assert.equal(action(), undefined);
  pad.axes[0] = -1;
  assert.equal(action(), undefined);
  pad.axes[0] = 0;
  action();
  pad.axes[0] = -1;
  assert.equal(action(), 'left');
  state.panel = 'controller';
  for (const axes of [[0, 0], [1, 1], [0, 0], [-1, 0]]) {
    pad.axes = axes;
    assert.equal(action(), undefined);
  }
  pad.buttons[15].value = 1;
  assert.equal(action(), 'right');
});

test('only the active driving controller can pause, change camera or recover the car', () => {
  const { pad, state, read } = fixture();
  const other = controller(2);
  const pads = [null, other, pad];
  Object.assign(state, { mode: 'running', status: { gamepadIndex: pad.index, gamepadName: pad.id,
    source: 'gamepad', deadZone: 0.1 } });
  read(pads);
  for (const [button, action] of [[1, 'recover'], [5, 'camera'], [9, 'menu']]) {
    other.buttons[button].value = 1;
    assert.equal(read(pads), null);
    pad.buttons[button].value = 1;
    assert.deepEqual(read(pads), { action, padIndex: pad.index });
    other.buttons[button].value = pad.buttons[button].value = 0;
    read(pads);
  }
  read([null, other]);
  pad.buttons[1].value = 1;
  assert.equal(read(pads), null, 'reconnecting with B held cannot reset the car');
});

test('a held input on refocus requires neutral before it can confirm or launch', () => {
  const { shortcuts, pad, action, read } = fixture();
  read();
  shortcuts.suspend();
  read([null]);
  pad.buttons[9].value = 1;
  pad.buttons[7].value = 1;
  assert.equal(action(), undefined);
  pad.buttons[9].value = 0;
  pad.buttons[0].value = 1;
  assert.equal(action(), undefined);
  pad.buttons[0].value = pad.buttons[7].value = 0;
  assert.equal(action(), undefined);
  pad.buttons[0].value = 1;
  assert.equal(action(), 'confirm');
});
