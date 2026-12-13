import * as THREE from 'three';

// Both inputs already contain display-space pixels: the scene after its
// lighting/tone mapping pass, and the 2D UI drawn in sRGB. A direct blit
// preserves the UI palette and avoids applying tone mapping a second time.
export function createCanvasCompositor(renderer) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1,-1,0, 3,-1,0, -1,3,0], 3));
  const material = new THREE.ShaderMaterial({
    uniforms: { pixels: { value: null } },
    vertexShader: `
      varying vec2 uvScreen;
      void main() {
        uvScreen = position.xy * 0.5 + 0.5;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader: `
      uniform sampler2D pixels;
      varying vec2 uvScreen;
      void main() {
        gl_FragColor = texture2D(pixels, uvScreen);
      }
    `,
    depthTest: false, depthWrite: false, toneMapped: false,
    transparent: true, premultipliedAlpha: true,
  });
  const camera = new THREE.Camera();
  const scene = new THREE.Scene();
  const triangle = new THREE.Mesh(geometry, material);
  triangle.frustumCulled = false;
  scene.add(triangle);
  let ui, uiWidth, uiHeight, frozen;

  function setUI(canvas) {
    if (canvas === undefined) return;
    // WebGL's immutable texture storage must be reallocated on a pixel resize.
    if (ui?.image !== canvas || uiWidth !== canvas?.width || uiHeight !== canvas?.height) {
      ui?.dispose();
      uiWidth = canvas?.width;
      uiHeight = canvas?.height;
      ui = canvas ? new THREE.CanvasTexture(canvas) : null;
      if (ui) {
        ui.generateMipmaps = false;
        ui.minFilter = THREE.LinearFilter;
        ui.premultiplyAlpha = true;
      }
    }
    if (ui) ui.needsUpdate = true;
  }

  function blit(texture, blend) {
    if (!texture) return;
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    material.blending = blend ? THREE.NormalBlending : THREE.NoBlending;
    material.uniforms.pixels.value = texture;
    renderer.render(scene, camera);
    renderer.autoClear = autoClear;
  }

  return {
    setUI,
    drawUI() { blit(ui, true); },
    // Only paused/ready frames need a copy. The live view is rendered straight
    // to the backbuffer and never read back or copied to a 2D canvas.
    freezeWorld() {
      const { width, height } = renderer.domElement;
      if (!frozen || frozen.image.width !== width || frozen.image.height !== height) {
        frozen?.dispose();
        frozen = new THREE.FramebufferTexture(width, height);
        // Match the opaque default framebuffer for copyTexSubImage2D.
        frozen.format = THREE.RGBFormat;
        frozen.internalFormat = 'RGB8';
      }
      renderer.copyFramebufferToTexture(frozen);
    },
    restoreWorld() { blit(frozen, false); },
    dispose() {
      frozen?.dispose();
      ui?.dispose();
      geometry.dispose();
      material.dispose();
    },
  };
}
