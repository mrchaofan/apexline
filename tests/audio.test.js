import test from 'node:test';
import assert from 'node:assert/strict';
import { tireSoundLevels } from '../src/audio.js';
import { caymanEngineState, caymanPulseTrain, VOICE_RPM } from '../src/cayman-engine-audio.js';
import { closedThrottleDragTorque, practiceTorque } from '../src/vehicle-spec.js';

test('Cayman exhaust and induction follow the six firing events of each 720-degree cycle', () => {
  const rate = 44100;
  const voice = caymanPulseTrain(rate);
  const firingHz = VOICE_RPM / 20;
  function amplitude(samples, hz) {
    let sine = 0, cosine = 0;
    for (let i = 0; i < samples.length; i++) {
      const phase = i * hz * 2 * Math.PI / rate;
      sine += samples[i] * Math.sin(phase);
      cosine += samples[i] * Math.cos(phase);
    }
    return 2 * Math.hypot(sine, cosine) / samples.length;
  }
  for (const samples of [voice.exhaust, voice.induction]) {
    const firing = amplitude(samples, firingHz);
    const bank = amplitude(samples, firingHz / 2);
    assert.ok(firing > .1 && bank > .005 && bank < firing);
    assert.ok(amplitude(samples, 2 * firingHz) > .035);
    assert.ok(Math.abs(samples[0] - samples.at(-1)) < .05, 'loop seam must be continuous');
  }
});

test('PDK torque cut and downshift blip are audible with the accelerator held or released', () => {
  const rpm = 6800;
  const negative = -closedThrottleDragTorque(rpm);
  const positive = practiceTorque(rpm);
  const at = (torque, throttle) => caymanEngineState({ rpm, engineTorque: torque, throttle });
  assert.equal(at(negative, 1).load, 0);
  assert.equal(at(positive, 0).load, 1);
  assert.ok(Math.abs(at((positive + negative) / 2, 0).load - .5) < 1e-9);
  assert.equal(at(negative, 1).rpm, rpm);
});

const rolling = { grounded: true, surface: 'asphalt', slip: 0, slipSpeed: 0, longitudinalSlip: 0 };
const spinning = { ...rolling, slip: 1.2, slipSpeed: 10, longitudinalSlip: 1.2 };

test('a powered rear contact can squeal at standstill or walking speed', () => {
  for (const speedKph of [0, 3]) {
    const levels = (rear, gear = 1) => tireSoundLevels({ wheels: [rolling, rolling, rear, rear], gear, speedKph });
    assert.equal(levels(spinning).scrub, 1);
    const partial = levels({ ...spinning, slipSpeed: 5 }).scrub;
    assert.ok(partial > 0 && partial < 1);
    assert.equal(levels(rolling).scrub, 0);
    const opposite = { ...spinning, slipSpeed: -10, longitudinalSlip: -1.2 };
    assert.equal(levels(opposite).scrub, 0);
    assert.equal(levels(opposite, -1).scrub, 1);
    assert.equal(levels({ ...spinning, surface: 'grass' }).scrub, 0);
    assert.equal(levels({ ...spinning, grounded: false }).scrub, 0);
    assert.equal(tireSoundLevels({ wheels: [spinning, spinning, rolling, rolling], gear: 1, speedKph }).scrub, 0);
  }
});

test('rolling skids and surface rumble follow the tyres in contact', () => {
  const levels = (wheel) => tireSoundLevels({ wheels: Array(4).fill(wheel), speedKph: 80, gear: 1 });
  const sliding = { ...rolling, slip: 0.7 };
  const road = levels(sliding);
  const grass = levels({ ...sliding, surface: 'grass' });
  assert.ok(road.scrub > grass.scrub && grass.scrub > 0);
  assert.ok(grass.rumble > road.rumble && road.rumble > 0);
  assert.deepEqual(levels({ ...spinning, grounded: false }), { scrub: 0, rumble: 0 });
});
