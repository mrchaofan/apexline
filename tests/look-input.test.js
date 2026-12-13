import assert from 'node:assert/strict';
import test from 'node:test';
import { createLookInput } from '../src/look-input.js';

const noPad = { gamepadConnected: false };
const pad = (x, y, index = 0) => ({ gamepadConnected: true, gamepadName: 'Standard ' + index,
  gamepadIndex: index, rawLookX: x, rawLookY: y });
const centre = { x: 0, y: 0 };

test('driving arrows glance in four directions, including diagonals and overlapping opposites', () => {
  const look = createLookInput();
  assert.equal(look.press('KeyW'), false);
  assert.equal(look.press('KeyD'), false);
  for (const [key, expected] of [
    ['ArrowRight', { x: 1, y: 0 }], ['ArrowLeft', { x: -1, y: 0 }],
    ['ArrowUp', { x: 0, y: -1 }], ['ArrowDown', { x: 0, y: 1 }],
  ]) {
    assert.equal(look.press(key), true);
    assert.deepEqual(look.sample(noPad), expected);
    assert.equal(look.release(key), true);
    assert.deepEqual(look.sample(noPad), centre);
  }
  look.press('ArrowRight');
  look.press('ArrowDown');
  const diagonal = look.sample(noPad);
  assert.ok(Math.abs(diagonal.x - Math.SQRT1_2) < 1e-12 && diagonal.x === diagonal.y);
  look.press('ArrowLeft');
  assert.equal(look.sample(noPad).x, -diagonal.x);
  look.release('ArrowLeft');
  assert.deepEqual(look.sample(noPad), diagonal);
  look.clear();
  look.press('ArrowRight', true); // held across a menu transition
  assert.deepEqual(look.sample(noPad), centre);
});

test('right stick preserves direction and magnitude outside a radial dead zone', () => {
  const look = createLookInput();
  assert.deepEqual(look.sample(pad(0, 0)), centre);
  assert.deepEqual(look.sample(pad(.08, -.09)), centre);
  for (const [x, y] of [[1, 0], [0, -1], [-.6, .8], [.3, -.4]]) {
    const vector = look.sample(pad(x, y));
    const r = Math.hypot(x, y);
    assert.ok(Math.abs(Math.hypot(vector.x, vector.y) - (r - .15) / .85) < 1e-10);
    assert.ok(Math.abs(vector.x * y - vector.y * x) < 1e-10);
  }
  assert.ok(Math.abs(Math.hypot(...Object.values(look.sample(pad(1, 1)))) - 1) < 1e-10);
  look.press('ArrowLeft');
  assert.deepEqual(look.sample(pad(0, 1)), { x: -1, y: 0 });
  look.release('ArrowLeft');
  assert.deepEqual(look.sample(pad(0, 1)), { x: 0, y: 1 });
});

test('a held stick from a previous session or another controller cannot pull the camera around', () => {
  const look = createLookInput();
  look.sample(pad(0, 0));
  assert.deepEqual(look.sample(pad(1, 0)), { x: 1, y: 0 });
  look.clear();
  assert.deepEqual(look.sample(pad(1, 0)), centre);
  look.sample(pad(0, 0));
  assert.deepEqual(look.sample(pad(-1, 0)), { x: -1, y: 0 });
  assert.deepEqual(look.sample(pad(1, 0, 2)), centre);
  look.sample(pad(0, 0, 2));
  assert.deepEqual(look.sample(pad(1, 0, 2)), { x: 1, y: 0 });
  assert.deepEqual(look.sample(noPad), centre);
  assert.deepEqual(look.sample(pad(1, 0, 2)), centre);
});
