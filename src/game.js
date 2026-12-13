import * as THREE from 'three';
import { createCar } from './cayman718.js';
import { createTrack } from './track.js';
import { createPhysics } from './physics.js';
import { createRaceCamera } from './chase-camera.js';
import { createSmokeImage, createTireSmoke } from './tire-smoke.js';
import { createCanvasCompositor } from './canvas-compositor.js';

export const cameraNames = ['追尾视角', '引擎盖视角', '远距视角'];

export async function createGame(canvas, preferences, onSurfaceReady) {
  let renderer, context;
  try {
    const attributes = { antialias: true, alpha: false, powerPreference: 'high-performance' };
    context = canvas.getContext('webgl2', attributes);
    if (context) renderer = new THREE.WebGLRenderer({ canvas, context, ...attributes });
  } catch {
    /* The browser may have a GPU context but no usable rendering device. */
  }
  if (!renderer) {
    // A failed getContext leaves the element available for the 2D backend.
    // Replace it only when a GPU driver failed after claiming this element.
    let surface = canvas;
    if (context) {
      surface = canvas.cloneNode(false);
      canvas.replaceWith(surface);
    }
    const { createSoftwareGame } = await import('./software-game.js');
    return createSoftwareGame(surface, preferences, onSurfaceReady);
  }
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  const compositor = createCanvasCompositor(renderer);
  const pixelRatio = quality => Math.min(window.devicePixelRatio || 1, quality === 'high' ? 1.8 : 1);
  renderer.setPixelRatio(pixelRatio(preferences.quality));
  onSurfaceReady?.(ui => {
    const w = canvas.clientWidth || 1, h = canvas.clientHeight || 1;
    const ratio = pixelRatio(preferences.quality);
    if (canvas.width !== Math.floor(w * ratio) || canvas.height !== Math.floor(h * ratio)) {
      renderer.setDrawingBufferSize(w, h, ratio);
    }
    renderer.clear();
    compositor.setUI(ui);
    compositor.drawUI();
  }, canvas);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#79b9e8');
  scene.fog = new THREE.FogExp2('#c2deed', 0.00048);
  const hemi = new THREE.HemisphereLight(0xdceeff, 0x87916b, 1.55);
  const sun = new THREE.DirectionalLight(0xfff5e3, 2.65);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -37, right: 37, top: 37, bottom: -37, near: 1, far: 240 });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.normalBias = 0.025;
  sun.shadow.bias = -0.00014;
  scene.add(hemi, sun, sun.target);
  let materialChanged = true;
  const previousProgress = THREE.DefaultLoadingManager.onProgress;
  const trackTexturesReady = new Promise((resolve) => {
    THREE.DefaultLoadingManager.onProgress = (url, loaded, total) => {
      materialChanged = true;
      previousProgress?.(url, loaded, total);
      if (loaded === total) resolve();
    };
  });
  const track = createTrack(scene);
  const [car, physics] = await Promise.all([
    createCar(preferences.livery), createPhysics(track), trackTexturesReady,
  ]);
  scene.add(car.group);
  const smoke = createTireSmoke();
  const smokeTexture = new THREE.CanvasTexture(createSmokeImage());
  smokeTexture.colorSpace = THREE.SRGBColorSpace;
  const smokeSprites = smoke.particles.map(() => {
    const material = new THREE.SpriteMaterial({
      map: smokeTexture,
      depthWrite: false,
      transparent: true,
      toneMapped: false,
    });
    const sprite = new THREE.Sprite(material);
    sprite.visible = false;
    scene.add(sprite);
    return sprite;
  });
  const camera = new THREE.PerspectiveCamera(44, 1, 0.06, 5200);
  const cameraPose = createRaceCamera(track);
  // Direction of the solar disc in the daylight panorama (48° elevation).
  const sunOffset = new THREE.Vector3(0.552, 0.745, 0.374).multiplyScalar(140);
  let state = physics.getState(),
    cameraIndex = preferences.camera,
    quality = preferences.quality;
  let shouldSnap = true,
    width = 0,
    height = 0,
    lastDriving,
    lastReady;
  function resize() {
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    const ratio = pixelRatio(quality);
    if (!w || !h || (width === w && height === h && ratio === renderer.getPixelRatio())) return;
    width = w;
    height = h;
    renderer.setDrawingBufferSize(w, h, ratio);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    shouldSnap = true;
  }
  function setQuality(value) {
    quality = value;
    width = 0;
    resize();
    renderer.shadowMap.enabled = quality === 'high';
    shouldSnap = true;
  }
  function draw(dt, driving, ready, ui) {
    resize();
    compositor.setUI(ui);
    if (!driving && !shouldSnap && !materialChanged && lastDriving === driving && lastReady === ready) {
      if (ui !== undefined) {
        compositor.restoreWorld();
        compositor.drawUI();
      }
      return;
    }
    const pose = physics.getRenderPose();
    car.group.position.copy(pose.position);
    car.group.quaternion.copy(pose.quaternion);
    car.update(state, dt);
    smoke.update(driving ? dt : 0, state, pose);
    smoke.particles.forEach((puff, i) => {
      const sprite = smokeSprites[i];
      sprite.visible = puff.age < puff.life;
      if (!sprite.visible) return;
      sprite.position.copy(puff.position);
      sprite.scale.setScalar(puff.size);
      sprite.material.opacity = puff.opacity;
      sprite.material.rotation = puff.rotation;
    });
    const view = cameraPose(pose, cameraIndex, camera.aspect, driving ? dt : 0, shouldSnap);
    camera.position.set(view.x, view.y, view.z);
    camera.lookAt(
      view.x + Math.sin(view.yaw) * Math.cos(view.pitch),
      view.y + Math.sin(view.pitch),
      view.z + Math.cos(view.yaw) * Math.cos(view.pitch),
    );
    if (camera.fov !== view.fov) {
      camera.fov = view.fov;
      camera.updateProjectionMatrix();
    }
    sun.target.position.copy(car.group.position);
    sun.position.copy(car.group.position).add(sunOffset);
    renderer.render(scene, camera);
    if (!driving) compositor.freezeWorld();
    compositor.drawUI();
    shouldSnap = false;
    materialChanged = false;
    lastDriving = driving;
    lastReady = ready;
  }
  setQuality(quality);
  draw(0, false, true);
  return {
    canvas,
    track,
    get state() {
      return state;
    },
    step(dt, input, frameEndMs, onTick) {
      const previousRecovery = state.recoveryCount;
      state = physics.step(dt, input, frameEndMs, onTick);
      if (state.recoveryCount !== previousRecovery) {
        smoke.clear();
        cameraPose.setLook(null, true);
        shouldSnap = true;
      }
      return state;
    },
    reset(distance = 0) {
      state = physics.reset(distance);
      smoke.clear();
      cameraPose.setLook(null, true);
      shouldSnap = true;
      return state;
    },
    draw,
    setQuality,
    setLook(look, snap = false) {
      cameraPose.setLook(look, snap);
      if (snap) materialChanged = true;
    },
    setLivery(livery) {
      car.setLivery(livery);
      materialChanged = true;
    },
    setCamera(index) {
      cameraIndex = index;
      shouldSnap = true;
    },
    dispose() {
      THREE.DefaultLoadingManager.onProgress = previousProgress;
      car.dispose();
      smokeTexture.dispose();
      for (const sprite of smokeSprites) sprite.material.dispose();
      physics.dispose();
      compositor.dispose();
      renderer.dispose();
    },
  };
}
