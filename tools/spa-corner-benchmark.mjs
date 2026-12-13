import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { createPhysics } from '../src/physics.js';
import { createTrack } from '../src/track.js';
import { createBenchmarkLine } from '../test-support/benchmark-racing-line.js';
import { HOLD_HEADROOM_KPH, STEP, benchmarkControls, benchmarkSectors, lapDriver, sectorDriver } from '../test-support/spa-benchmark-driver.js';
import { createMeasurement, measureContact } from '../test-support/spa-benchmark-measurement.js';

const reference = JSON.parse(readFileSync(new URL('../test-support/spa-gt4-reference.json', import.meta.url), 'utf8'));
const sectors = benchmarkSectors(reference);
const names = Object.keys(sectors);

const help = `Usage: node tools/spa-corner-benchmark.mjs [options]
  --mode reference|hold|lap   Reproduce an onboard speed profile, request a constant
                              speed, or drive a warm-up and a timed flying lap.
  --corner NAME|all           ${names.join(', ')} (default: all).
  --speed KPH[,KPH,...]       Requested sector speed floors (hold: constant pedal-control
                              setpoint 1 km/h above the floor).
                              Without this option each corner uses its onboard minimum.
  --run-up METRES             Start a sector run up to this far before its usual grid,
                              bounded by the timing line. Use the regular lap driver up
                              to that grid. All four wheels are measured from the start.
  --json                      Print all stations, limits and per-wheel measurements.
  --strict                    Require clean asphalt from standing start to exit. Default
                              reference runs must reach all three onboard speed floors.
                              With --speed or --mode hold, require the requested minimum.
  --help                      Show this text.

The simulation uses 120 Hz, normalised analogue driver controls, ABS on, TCS/ESC off.
Sector speeds use fixed in-game gates. The onboard video has no synchronised GPS.
Checks run from the standing start through the exit. Asphalt: all four footprints
carry more than 1 N, non-asphalt fractions stay below 0.00001, and the six horizontal
body-envelope points (each side, front/middle/rear) stay inside the in-game white lines.
Kerbs allowed: no grass/runoff paint, all four wheels loaded, at least one wheel centre
inside the lines. Both require a completed run with no recovery or impact signal above
0.05. Pass uses the measured sector minimum. JSON also compares both gate speeds against
the first and last onboard readings and reports whether all three raw speeds reach them.
Hold mode also requires the last 20 m before entry and the whole sector within ±3 km/h.
A successful or unsuccessful run measures this driver, line and setup.`;

function progressDelta(before, after, length) {
  const half = length / 2;
  return ((after - before + length + half) % length) - half;
}

// A shared memoised contact snapshot avoids projecting the same wheels and
// body more than once when a sector lies inside a full-lap measurement.
function sampleAt(track, state) {
  let cached;
  return () => cached ??= measureContact(track, state);
}

function invalidProgress(state, station, furthest) {
  if (state.recoveryCount) return 'vehicle recovery';
  if (station < furthest - 3) return 'reversed along track';
  return null;
}

async function runSector(track, line, name, requestedKph, mode, runUpM) {
  const sector = sectors[name], real = reference[name];
  const drive = sectorDriver(track, line, name, sector, real, requestedKph, mode);
  const spawn = Math.max(0, sector.spawn - runUpM);
  const approachDriver = spawn < sector.spawn ? lapDriver(track, line) : null;
  const approach = createMeasurement(spawn, sector.entry);
  const measurement = createMeasurement(sector.entry, sector.exit);
  const sim = await createPhysics(track, spawn);
  let state = sim.getState(), station = state.distance, furthest = station, stop = null;
  let approachError = 0, approachTicks = 0;
  try {
    const timeLimit = 135 + (sector.spawn - spawn) / 20;
    for (let i = 0; i < timeLimit / STEP && station < sector.exit; i++) {
      const previous = state, from = station;
      const request = approachDriver && station < sector.spawn ? approachDriver(state) : drive(state, station);
      state = sim.step(STEP, benchmarkControls(state, request));
      station += progressDelta(previous.distance, state.distance, track.length);
      stop = invalidProgress(state, station, furthest);
      if (stop) break;
      furthest = Math.max(furthest, station);
      const contact = sampleAt(track, state);
      approach.observe(previous, state, from, station, i * STEP, contact);
      if (mode === 'hold' && station >= sector.entry - 20 && station < sector.entry) {
        approachTicks++;
        approachError = Math.max(approachError, Math.abs(state.speedKph - requestedKph));
      }
      measurement.observe(previous, state, from, station, i * STEP, contact);
    }
    if (station < sector.exit) stop ??= 'did not reach exit gate';
    const approachReport = approach.report(0, 0);
    return { corner: name, spawnM: spawn,
      onboardSampleSpanSeconds: Number((real.samples.at(-1)[0] - real.samples[0][0]).toFixed(3)),
      holdSetpointKph: mode === 'hold' ? requestedKph + HOLD_HEADROOM_KPH : null,
      ...measurement.report(requestedKph, real.minimumKph, {
      mode, approachMaxError: mode === 'hold' ? approachError : undefined,
      approachValid: approachTicks > 0, stop,
      entryReference: real.samples[0][1], exitReference: real.samples.at(-1)[1],
      approachAsphalt: approachReport.asphaltAndBodyInside, approachKerb: approachReport.kerbsAllowed,
    }), approach: approachReport };
  } finally {
    sim.dispose();
  }
}

async function runLap(track, line) {
  const length = track.length, end = length * 2, drive = lapDriver(track, line);
  const warmup = createMeasurement(0, length);
  const lap = createMeasurement(length, end);
  const sections = Object.fromEntries(names.map(name =>
    [name, createMeasurement(length + sectors[name].entry, length + sectors[name].exit)]));
  const sim = await createPhysics(track, 0);
  let state = sim.getState(), station = 0, furthest = 0, stop = null, checkpoints = 0;
  try {
    for (let i = 0; i < 600 / STEP && station < end; i++) {
      const previous = state, from = station;
      state = sim.step(STEP, benchmarkControls(state, drive(state)));
      station += progressDelta(previous.distance, state.distance, length);
      stop = invalidProgress(state, station, furthest);
      if (stop) break;
      furthest = Math.max(furthest, station);
      const contact = sampleAt(track, state);
      warmup.observe(previous, state, from, station, i * STEP, contact);
      if (station < length) continue;
      const nextGate = length + (checkpoints + 1) * length / 24;
      if (checkpoints < 24 && from < nextGate && station >= nextGate && station - from < length / 24) checkpoints++;
      lap.observe(previous, state, from, station, i * STEP, contact);
      for (const section of Object.values(sections)) section.observe(previous, state, from, station, i * STEP, contact);
    }
    if (checkpoints !== 24) stop ??= 'missing flying-lap checkpoints';
    const options = { mode: 'lap', stop, lapOffset: length };
    return { checkpoints, expectedCheckpoints: 24, warmupLaps: 1, warmup: warmup.report(0, 0),
      flyingLap: lap.report(0, 0, options), sectors: names.map(name => ({
        corner: name, ...sections[name].report(reference[name].minimumKph, reference[name].minimumKph, {
          ...options, entryReference: reference[name].samples[0][1], exitReference: reference[name].samples.at(-1)[1],
        }),
      })) };
  } finally {
    sim.dispose();
  }
}

function printSectors(runs) {
  console.table(runs.map(r => ({ corner: r.corner, 'gates m': r.gatesM.map(Math.round).join('–'),
    'request km/h': r.requestedKph, entry: r.entryKph, minimum: r.minimumKph, exit: r.exitKph,
    'body margin m': r.minimumBodyMarginM, 'met speed': r.meetsRequestedMinimum,
    'asphalt pass': r.asphaltPass, 'kerb pass': r.kerbPass, 'all 3 onboard floors': r.meetsAllThreeOnboardSpeeds,
    issue: r.stop ?? r.approach?.firstAsphaltViolation?.reason ?? r.firstAsphaltViolation?.reason ??
      (!r.meetsRequestedMinimum ? 'speed below request' : r.steadyWithin3Kph === false ? 'outside hold window' : ''),
  })));
}

async function main() {
  const { values } = parseArgs({ options: {
    mode: { type: 'string', default: 'reference' }, corner: { type: 'string', default: 'all' },
    speed: { type: 'string' }, 'run-up': { type: 'string' }, json: { type: 'boolean' },
    strict: { type: 'boolean' }, help: { type: 'boolean' },
  } });
  if (values.help) { console.log(help); return; }
  if (!['reference', 'hold', 'lap'].includes(values.mode)) throw new Error('Unknown mode. See --help.');
  if (values.corner !== 'all' && !names.includes(values.corner)) throw new Error('Unknown corner. See --help.');
  const speeds = values.speed?.split(',').map(Number);
  if (speeds?.some(speed => !Number.isFinite(speed) || speed <= 0)) throw new Error('Speeds must be positive numbers.');
  const runUpM = Number(values['run-up'] ?? 0);
  if (!Number.isFinite(runUpM) || runUpM < 0) throw new Error('Run-up must be a nonnegative number of metres.');
  if (values.mode === 'lap' && (speeds || values.corner !== 'all' || runUpM > 0)) {
    throw new Error('Lap mode measures all corners with its own warm-up lap.');
  }
  const track = createTrack(), line = createBenchmarkLine(track);
  const info = { mode: values.mode, hz: 1 / STEP, aids: { abs: true, traction: false, stability: false },
    units: 'metres, seconds, km/h, newtons', gates: 'in-game stations; no GPS synchronisation with onboard video' };
  if (values.mode === 'lap') {
    const run = await runLap(track, line);
    if (values.json) console.log(JSON.stringify({ ...info, ...run }, null, 2));
    else {
      console.log(`Flying lap ${run.flyingLap.elapsedSeconds ?? '—'} s, ${run.checkpoints}/24 checkpoints, ` +
        `asphalt and body inside: ${run.flyingLap.asphaltAndBodyInside}`);
      printSectors(run.sectors);
    }
    if (values.strict && (!run.warmup.asphaltAndBodyInside || !run.flyingLap.asphaltAndBodyInside)) process.exitCode = 1;
    return;
  }
  const runs = [];
  for (const name of values.corner === 'all' ? names : [values.corner]) {
    for (const speed of speeds ?? [reference[name].minimumKph]) {
      runs.push(await runSector(track, line, name, speed, values.mode, runUpM));
    }
  }
  if (values.json) console.log(JSON.stringify({ ...info, runs }, null, 2));
  else printSectors(runs);
  const requireOnboardGates = values.mode === 'reference' && speeds === undefined;
  if (values.strict && runs.some(r => !r.asphaltPass || (requireOnboardGates && !r.allThreeOnboardSpeedsOnAsphalt))) {
    process.exitCode = 1;
  }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
