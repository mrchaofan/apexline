import test from 'node:test';
import assert from 'node:assert/strict';
import { NoBlending, NormalBlending, RGBFormat } from 'three';
import { createCanvasCompositor } from '../src/canvas-compositor.js';

test('a paused opaque framebuffer is restored before UI blending, including after resize', () => {
  const output = { width: 320, height: 180 };
  const layers = [];
  let snapshot;
  const renderer = {
    domElement: output, autoClear: true,
    copyFramebufferToTexture(texture) {
      // An RGB backbuffer cannot be copied into an RGBA8 destination. An
      // unsized RGB internal format also fails WebGL2 immutable allocation.
      assert.equal(texture.format, RGBFormat);
      assert.equal(texture.internalFormat, 'RGB8');
      assert.deepEqual([texture.image.width, texture.image.height], [output.width, output.height]);
      snapshot = texture;
    },
    render(scene) {
      assert.equal(this.autoClear, false);
      const material = scene.children[0].material;
      layers.push({ texture: material.uniforms.pixels.value, blending: material.blending });
    },
  };
  const compositor = createCanvasCompositor(renderer);
  const ui = { width: 320, height: 180 };
  compositor.setUI(ui);
  compositor.freezeWorld();
  compositor.restoreWorld();
  compositor.drawUI();
  assert.equal(layers[0].texture, snapshot);
  assert.equal(layers[0].blending, NoBlending);
  assert.equal(layers[1].texture.image, ui);
  assert.equal(layers[1].blending, NormalBlending);
  assert.equal(layers[1].texture.premultiplyAlpha, true);
  assert.equal(renderer.autoClear, true);

  const oldSnapshot = snapshot;
  ui.width = output.width = 640;
  compositor.setUI(ui);
  compositor.freezeWorld();
  compositor.restoreWorld();
  compositor.drawUI();
  assert.notEqual(snapshot, oldSnapshot);
  assert.equal(layers[2].texture, snapshot);
  assert.notEqual(layers[3].texture, layers[1].texture);
  compositor.dispose();
});
