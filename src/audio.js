import { caymanEngineState, caymanPulseTrain, VOICE_RPM } from './cayman-engine-audio.js';
import { drivenWheelSpin } from './tire-smoke.js';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

const surfaceRumble = { asphalt: 0.017, paint: 0.017, kerb: 0.7, grass: 1.5 };

export function tireSoundLevels({ wheels, gear, speedKph }) {
  const rolling = clamp((speedKph - 8) / 40, 0, 1);
  let scrub = 0, rumble = 0;
  for (let i = 0; i < wheels.length; i++) {
    const wheel = wheels[i];
    if (!wheel.grounded) continue;
    const skid = clamp((wheel.slip - 0.11) * 2.45, 0, 1) * rolling;
    const cornerScrub = wheel.surface === 'grass' ? skid * 0.22 : skid;
    // A driven tyre can spin quickly even while the front brakes hold the body still.
    const spin = i >= 2 ? drivenWheelSpin(wheel, gear) : 0;
    scrub = Math.max(scrub, cornerScrub, spin);
    rumble += (surfaceRumble[wheel.surface] ?? 0) / wheels.length;
  }
  return { scrub, rumble: clamp(rumble * speedKph / 275, 0, 0.65) };
}

function audioGraph(context) {
  const output = context.createGain(),
    session = context.createGain();
  output.gain.value = session.gain.value = 0;
  const compressor = context.createDynamicsCompressor();
  compressor.threshold.value = -14;
  compressor.knee.value = 10;
  compressor.ratio.value = 4;
  compressor.attack.value = 0.005;
  compressor.release.value = 0.16;
  session.connect(compressor).connect(output).connect(context.destination);

  function gain(destination = session, value = 0) {
    const node = context.createGain();
    node.gain.value = value;
    node.connect(destination);
    return node;
  }
  function filter(type, frequency, q, destination) {
    const node = context.createBiquadFilter();
    node.type = type;
    node.frequency.value = frequency;
    node.Q.value = q;
    node.connect(destination);
    return node;
  }
  function oscillator(type, destination, frequency) {
    const node = context.createOscillator();
    node.type = type;
    node.frequency.value = frequency;
    node.connect(destination);
    node.start();
    return node;
  }
  function engineLoop(data, destination) {
    const buffer = context.createBuffer(1, data.length, context.sampleRate);
    buffer.copyToChannel(data, 0);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.playbackRate.value = 1050 / VOICE_RPM;
    source.connect(destination);
    return source;
  }
  const pulses = caymanPulseTrain(context.sampleRate);
  const engine = gain();
  const exhaust = filter('lowpass', 1200, .66, engine);
  const exhaustPort = filter('highpass', 35, .65, exhaust);
  const exhaustSource = engineLoop(pulses.exhaust, exhaustPort);
  // A delayed, attenuated reflection in the exhaust adds pipe colour whose
  // resonances stay in Hz as the combustion frequency rises through them.
  const pipe = context.createDelay(.01);
  pipe.delayTime.value = .00215;
  exhaustSource.connect(pipe).connect(gain(exhaustPort, .32));
  const induction = gain();
  const inductionPort = filter('peaking', 1870, 1.1, induction);
  inductionPort.gain.value = 6;
  const plenum = filter('highpass', 265, .77, inductionPort);
  const intakeSource = engineLoop(pulses.induction, plenum);
  const startTime = context.currentTime;
  exhaustSource.start(startTime);
  intakeSource.start(startTime);
  const mechanical = gain(),
    gearWhine = oscillator('triangle', mechanical, 240);
  const tireToneGain = gain(),
    tireTone = oscillator('sine', tireToneGain, 880);

  const noise = context.createBufferSource();
  const buffer = context.createBuffer(1, Math.floor(context.sampleRate * 1.73), context.sampleRate);
  const samples = buffer.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
  noise.buffer = buffer;
  noise.loop = true;
  const intake = gain(),
    tireNoise = gain(),
    wind = gain(),
    rumble = gain(),
    impact = gain();
  const intakeBand = filter('bandpass', 510, 0.78, intake);
  const tireBand = filter('bandpass', 1400, 2.5, tireNoise);
  const windBand = filter('lowpass', 700, 0.4, wind);
  noise.connect(intakeBand);
  noise.connect(tireBand);
  noise.connect(windBand);
  noise.connect(filter('lowpass', 190, 0.7, rumble));
  noise.connect(filter('lowpass', 590, 1.15, impact));
  noise.start();

  return {
    output,
    session,
    engine,
    exhaust,
    exhaustSource,
    intakeSource,
    induction,
    mechanical,
    gearWhine,
    intake,
    intakeBand,
    tireTone,
    tireToneGain,
    tireNoise,
    tireBand,
    wind,
    windBand,
    rumble,
    impact,
  };
}

export function createAudio() {
  let context,
    graph,
    disposed = false;
  let muted = false,
    volume = 0.62,
    driving = false,
    away = false;
  let previousImpact = 0;
  const targets = new WeakMap();
  const doc = globalThis.document,
    host = globalThis.window;

  function smooth(parameter, value, timeConstant) {
    if (Math.abs((targets.get(parameter) ?? Infinity) - value) < 0.0001) return;
    targets.set(parameter, value);
    parameter.setTargetAtTime(value, context.currentTime, timeConstant);
  }
  function mix() {
    if (!graph) return;
    smooth(graph.output.gain, muted ? 0 : volume * 0.93, 0.025);
    smooth(graph.session.gain, driving && !away && !doc?.hidden ? 1 : 0, 0.037);
  }
  function blur() {
    away = true;
    mix();
  }
  function focus() {
    away = false;
    mix();
  }
  doc?.addEventListener('visibilitychange', mix);
  host?.addEventListener('blur', blur);
  host?.addEventListener('focus', focus);

  async function unlock() {
    if (disposed) return false;
    const AudioEngine = globalThis.AudioContext ?? globalThis.webkitAudioContext;
    if (!AudioEngine) return false;
    try {
      if (!context) {
        context = new AudioEngine({ latencyHint: 'interactive' });
        graph = audioGraph(context);
        mix();
      }
      if (context.state !== 'running') await context.resume();
      return context.state === 'running';
    } catch {
      return false;
    }
  }

  function update(state, isDriving) {
    driving = Boolean(isDriving && state);
    mix();
    if (!graph || !driving || away || doc?.hidden) return;
    const now = context.currentTime;
    const { rpm, rev, load } = caymanEngineState(state);
    const gas = clamp(state.throttle || 0, 0, 1),
      brake = clamp(state.brake || 0, 0, 1);
    const speed = clamp((state.speedKph || 0) / 275, 0, 1.3);
    smooth(graph.exhaustSource.playbackRate, rpm / VOICE_RPM, .018);
    smooth(graph.intakeSource.playbackRate, rpm / VOICE_RPM, .018);
    smooth(graph.exhaust.frequency, 650 + 900 * rev + 3300 * load, .035);
    smooth(graph.engine.gain, .16 + .09 * rev + 1.15 * load, .020);
    smooth(graph.induction.gain, .035 + .055 * rev + load * (.42 + .92 * rev), .026);
    smooth(graph.gearWhine.frequency, 110 + rpm * 0.137, 0.045);
    smooth(graph.mechanical.gain, 0.005 + speed * (0.021 + 0.016 * (1 - gas)), 0.065);
    smooth(graph.intakeBand.frequency, 380 + rev * 1280, 0.08);
    smooth(graph.intake.gain, 0.025 + load * (0.075 + 0.13 * rev), 0.035);

    const { scrub, rumble } = tireSoundLevels(state);
    smooth(graph.tireBand.frequency, 1350 + 720 * scrub + 210 * brake, 0.07);
    smooth(graph.tireNoise.gain, scrub * 0.44, 0.052);
    smooth(graph.tireTone.frequency, 775 + scrub * 420 + 80 * brake, 0.095);
    smooth(graph.tireToneGain.gain, scrub * scrub * 0.061, 0.06);
    smooth(graph.windBand.frequency, 430 + speed * 1260, 0.24);
    smooth(graph.wind.gain, 0.49 * speed * speed, 0.25);
    smooth(graph.rumble.gain, rumble, 0.052);

    const severity = clamp(state.impact || 0, 0, 1);
    if (severity > 0.07 && severity > previousImpact + 0.04) {
      const hit = graph.impact.gain;
      hit.cancelScheduledValues(now);
      hit.setValueAtTime(0.001, now);
      hit.linearRampToValueAtTime(0.3 + severity * 1.55, now + 0.004);
      hit.exponentialRampToValueAtTime(0.001, now + 0.14 + severity * 0.27);
    }
    previousImpact = severity;
  }

  return {
    unlock,
    update,
    setMuted(value) {
      muted = Boolean(value);
      mix();
    },
    setVolume(value) {
      volume = clamp(Number(value) || 0, 0, 1);
      mix();
    },
    dispose() {
      disposed = true;
      doc?.removeEventListener('visibilitychange', mix);
      host?.removeEventListener('blur', blur);
      host?.removeEventListener('focus', focus);
      if (context && context.state !== 'closed') context.close().catch(() => {});
      graph = context = null;
    },
  };
}
