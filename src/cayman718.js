import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DEFAULT_LIVERY } from './cayman-livery.js';
import { VEHICLE_SPEC } from './vehicle-spec.js';

const modelUrl = new URL('./assets/718-cayman-gt4.glb', import.meta.url);
// The mesh is authored from the ground. Wheel coordinates from Rapier are chassis-local.
const chassisHeight = 0.52;
const corners = ['FL', 'FR', 'RL', 'RR'];

function contactShadow() {
  const canvas = document.createElement('canvas');
  canvas.width = 96;
  canvas.height = 160;
  const ctx = canvas.getContext('2d');
  const pixels = ctx.createImageData(canvas.width, canvas.height);
  for (let y = 0; y < canvas.height; y++) {
    for (let x = 0; x < canvas.width; x++) {
      const dx = (x + 0.5 - canvas.width / 2) / (canvas.width / 2);
      const dz = (y + 0.5 - canvas.height / 2) / (canvas.height / 2);
      const distance = (dx ** 4 + dz ** 4) ** 0.25;
      pixels.data[(y * canvas.width + x) * 4 + 3] = Math.round(105 * (1 - THREE.MathUtils.smoothstep(distance, 0.48, 1)));
    }
  }
  ctx.putImageData(pixels, 0, 0);
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2.52, 4.96), new THREE.MeshBasicMaterial({
    map: new THREE.CanvasTexture(canvas), transparent: true, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -1,
  }));
  mesh.name = 'Contact shadow';
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = 0.018;
  return mesh;
}

export async function createCar(livery = DEFAULT_LIVERY) {
  const { scene: model } = await new GLTFLoader().loadAsync(modelUrl.href);
  const group = new THREE.Group();
  group.name = 'Porsche 718 Cayman GT4 RS Clubsport · 07';
  group.add(model);
  model.position.y = -chassisHeight;

  const finishes = new Map();
  model.traverse((part) => {
    if (!part.isMesh) return;
    part.castShadow = !part.material.transparent;
    part.receiveShadow = true;
    finishes.set(part.material.name, part.material);
    if (part.material.transparent) part.material.depthWrite = false;
  });
  const wheels = corners.map((corner) => ({
    hub: model.getObjectByName('Hub_' + corner),
    rotor: model.getObjectByName('Spin_' + corner),
  }));
  const brake = finishes.get('brake');
  const reverse = finishes.get('reverse');
  model.add(contactShadow());

  function setLivery({ primary, secondary }) {
    finishes.get('primary').color.setHex(primary);
    finishes.get('secondary').color.setHex(secondary);
  }

  function update(state, dt = 1 / 60) {
    brake.emissiveIntensity = 0.50 + 3.4 * THREE.MathUtils.clamp(state.brake || 0, 0, 1);
    reverse.emissiveIntensity = state.gear === -1 ? 3.0 : 0;
    wheels.forEach(({ hub, rotor }, i) => {
      const wheel = state.wheels?.[i];
      if (wheel) {
        hub.position.set(wheel.x, wheel.y + chassisHeight, wheel.z);
        hub.rotation.y = wheel.steer || 0;
        rotor.rotation.x = wheel.spin || 0;
      } else {
        const axle = i < 2 ? VEHICLE_SPEC.front : VEHICLE_SPEC.rear;
        rotor.rotation.x += ((state.signedSpeed || 0) * dt) / axle.tireRadius;
      }
    });
  }

  function dispose() {
    const materials = new Set();
    const geometries = new Set();
    model.traverse((part) => {
      if (!part.isMesh) return;
      materials.add(part.material);
      geometries.add(part.geometry);
    });
    for (const material of materials) {
      material.map?.dispose();
      material.dispose();
    }
    for (const geometry of geometries) geometry.dispose();
  }

  setLivery(livery);
  update({ gear: 1 }, 0);
  return { group, update, setLivery, dispose };
}
