import assert from 'node:assert/strict';
import test from 'node:test';
import { createCanvasUI } from '../src/canvas-ui.js';

test('menu focus follows visible controls and pointer-only setting arrows share their hit geometry', () => {
  const calls = [];
  const ui = createCanvasUI((...args) => calls.push(args), () => {});
  ui.begin(480, 320);
  ui.hit('back', 10, 5, 35, 35, '返回菜单');
  ui.hit('setting:volume', 10, 60, 210, 40, '主音量', { adjustable: true });
  ui.hit('adjust:volume:+', 210, 60, 35, 40, '增加主音量', { pointerOnly: true });
  ui.hit('page:prev', 140, 190, 40, 40, '上一页', { disabled: true });
  ui.hit('page:next', 200, 190, 40, 40, '下一页');
  ui.finish();
  assert.equal(ui.focus, 'setting:volume');
  ui.move(1, 0);
  assert.deepEqual(calls, [['setting:volume', 1]]);
  assert.equal(ui.at(215, 80).id, 'adjust:volume:+');
  assert.equal(ui.at(210, 100), undefined);
  assert.equal(ui.at(150, 200), undefined);
  ui.move(0, 1);
  assert.equal(ui.focus, 'page:next');
  ui.cycle(1);
  assert.equal(ui.focus, 'back');

  ui.reset('drive');
  ui.begin(480, 320);
  ui.hit('menu', 405, 10, 55, 35, '暂停菜单');
  ui.hit('touch:brake', 420, 250, 40, 40, '制动');
  ui.finish();
  assert.equal(ui.focus, 'menu');
  assert.equal(ui.at(215, 80), undefined);
  ui.cycle(1);
  assert.equal(ui.focus, 'menu');
});
