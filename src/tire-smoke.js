import { Vector3 } from 'three';

const saturate = (value) => Math.max(0, Math.min(1, value));

// Dry tyre smoke and squeal share this contact signal. A nearly stationary tyre can have a high slip ratio,
// and a fast rolling tyre can have appreciable slip speed near peak grip.
export function drivenWheelSpin(wheel, gear) {
  if (!wheel?.grounded || wheel.surface === 'grass' || !Number.isFinite(wheel.slipSpeed)) return 0;
  const direction = Math.sign(gear);
  const speedFactor = saturate((direction * wheel.slipSpeed - 2) / 7);
  const slipFactor = saturate((direction * wheel.longitudinalSlip - 0.2) / 0.35);
  return speedFactor * slipFactor;
}

export function createSmokeImage() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 96;
  const ctx = canvas.getContext('2d');
  for (let i = 0; i < 13; i++) {
    const angle = 2.4 * i;
    const reach = 6 * Math.sqrt(i);
    const x = 48 + reach * Math.cos(angle);
    const y = 48 + reach * Math.sin(angle);
    const radius = 23 + 5 * Math.cos(3.7 * i);
    const mist = ctx.createRadialGradient(x, y, 0, x, y, radius);
    mist.addColorStop(0, 'rgba(218,221,224,0.45)');
    mist.addColorStop(0.45, 'rgba(204,208,213,0.31)');
    mist.addColorStop(1, 'rgba(188,193,198,0)');
    ctx.fillStyle = mist;
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  }
  return canvas;
}

export function createTireSmoke() {
  const particles = Array.from({ length: 36 }, () => ({ position: new Vector3(), age: 0, life: 0 }));
  const emission = [0, 0];
  let cursor = 0;
  function clear() {
    for (const puff of particles) puff.life = 0;
    emission.fill(0);
  }
  function update(dt, state, pose) {
    if (dt <= 0) return;
    for (const puff of particles) {
      if (puff.age >= puff.life) continue;
      puff.age += dt;
      puff.position.x += puff.vx * dt;
      puff.position.y += puff.vy * dt;
      puff.position.z += puff.vz * dt;
      puff.size += dt;
      puff.opacity = puff.density * saturate(puff.age / 0.07) * saturate(1 - puff.age / puff.life);
    }
    for (let i = 0; i < 2; i++) {
      const wheel = state.wheels[i + 2];
      const spin = drivenWheelSpin(wheel, state.gear);
      if (spin <= 0) {
        emission[i] = 0;
        continue;
      }
      emission[i] += spin * 16 * dt;
      while (emission[i] >= 1) {
        emission[i]--;
        const puff = particles[cursor];
        cursor = (cursor + 1) % particles.length;
        const side = Math.sign(wheel.x);
        puff.position
          .set(wheel.x + side * 0.07, wheel.y - 0.22, wheel.z)
          .applyQuaternion(pose.quaternion)
          .add(pose.position);
        puff.vx = 0.13 * state.velocity.x + side * Math.cos(pose.heading) * 0.65;
        puff.vz = 0.13 * state.velocity.z - side * Math.sin(pose.heading) * 0.65;
        puff.vy = 0.45 + Math.random() * 0.27;
        puff.size = 0.43 + Math.random() * 0.19;
        puff.rotation = Math.random() * Math.PI * 2;
        puff.age = puff.opacity = 0;
        puff.life = 0.8 + Math.random() * 0.3;
        puff.density = 0.28 + spin * 0.38;
      }
    }
  }
  return { particles, clear, update };
}
