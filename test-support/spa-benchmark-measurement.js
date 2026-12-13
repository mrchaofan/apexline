import { halfRoadWidth, EDGE_LINE_INSETS } from '../src/road-surface.js';
import { VEHICLE_SPEC } from '../src/vehicle-spec.js';
import { STEP } from './spa-benchmark-driver.js';

const COVERAGE_EPSILON = 1e-5;
const round = (value, digits = 3) => Number.isFinite(value) ? Number(value.toFixed(digits)) : null;

// This horizontal body envelope samples its front, centre and rear on each
// side. Wheel surface fractions come directly from the loaded tire footprint.
export function measureContact(track, state) {
  const p = state.position, sin = Math.sin(state.heading), cos = Math.cos(state.heading);
  function margin(x, z) {
    const road = track.sample(p.x + x * cos + z * sin, p.z - x * sin + z * cos, state.distance);
    return halfRoadWidth(road, road.lateral) - EDGE_LINE_INSETS[0] - Math.abs(road.lateral);
  }
  let bodyMargin = Infinity;
  for (const z of [-VEHICLE_SPEC.length / 2, 0, VEHICLE_SPEC.length / 2]) {
    for (const x of [-VEHICLE_SPEC.width / 2, VEHICLE_SPEC.width / 2]) {
      bodyMargin = Math.min(bodyMargin, margin(x, z));
    }
  }
  const wheels = state.wheels.map(wheel => ({
    margin: margin(wheel.x, wheel.z), load: wheel.normalLoad, grounded: wheel.grounded,
    grass: wheel.grassCoverage, paint: wheel.paintCoverage, kerb: wheel.kerbCoverage,
  }));
  return { bodyMargin, wheels, impact: state.impact, recovery: state.recoveryCount };
}

function newWheelReport() {
  return { minimumLoadN: Infinity, airborneTicks: 0, maxGrass: 0, maxPaint: 0, maxKerb: 0 };
}

export function createMeasurement(entry, exit) {
  const wheelNames = ['frontLeft', 'frontRight', 'rearLeft', 'rearRight'];
  const wheels = wheelNames.map(newWheelReport);
  let entrySpeed, entryTime, exitSpeed, exitTime, minimum = Infinity, maximum = 0, minimumStation;
  let bodyMargin = Infinity, bestWheelMargin = Infinity, maxImpact = 0, measuredTicks = 0;
  let firstAsphaltViolation = null, firstKerbViolation = null;
  let brakeMax = 0, throttleMin = 1;

  function velocity(speed, station) {
    if (speed < minimum) { minimum = speed; minimumStation = station; }
    maximum = Math.max(maximum, speed);
  }

  // Absolute station and time increase across the start/finish line. Interpolate
  // both gates within their 120 Hz physics tick; measure all enclosed tick ends.
  function observe(previous, state, from, to, time, sampleContact) {
    if (exitTime !== undefined) return;
    if (entryTime === undefined && (from > entry || to < entry)) return;
    const atGate = gate => {
      const fraction = Math.max(0, Math.min(1, (gate - from) / Math.max(1e-9, to - from)));
      const speed = previous.speedKph + fraction * (state.speedKph - previous.speedKph);
      velocity(speed, gate);
      return [speed, time + fraction * STEP];
    };
    if (entryTime === undefined) [entrySpeed, entryTime] = atGate(entry);
    if (to >= exit) [exitSpeed, exitTime] = atGate(exit);
    else velocity(state.speedKph, to);
    const contact = sampleContact();
    bodyMargin = Math.min(bodyMargin, contact.bodyMargin);
    bestWheelMargin = Math.min(bestWheelMargin, Math.max(...contact.wheels.map(w => w.margin)));
    maxImpact = Math.max(maxImpact, contact.impact);
    brakeMax = Math.max(brakeMax, state.brake);
    throttleMin = Math.min(throttleMin, state.throttle);
    let commonReason = null;
    if (contact.recovery) commonReason = 'recovery';
    else if (contact.impact > 0.05) commonReason = 'impact';
    let touchesKerb = false;
    contact.wheels.forEach((w, i) => {
      const report = wheels[i];
      report.minimumLoadN = Math.min(report.minimumLoadN, w.load);
      report.maxGrass = Math.max(report.maxGrass, w.grass);
      report.maxPaint = Math.max(report.maxPaint, w.paint);
      report.maxKerb = Math.max(report.maxKerb, w.kerb);
      if (!w.grounded || w.load <= 1) {
        report.airborneTicks++;
        commonReason ??= 'unloaded wheel';
      }
      if (w.grass > COVERAGE_EPSILON) commonReason ??= 'grass';
      if (w.paint > COVERAGE_EPSILON) commonReason ??= 'painted runoff';
      touchesKerb ||= w.kerb > COVERAGE_EPSILON;
    });
    const asphaltReason = commonReason ?? (contact.bodyMargin < 0 ? 'body crosses white line' : touchesKerb ? 'kerb' : null);
    const kerbReason = commonReason ?? (contact.wheels.every(w => w.margin < 0) ? 'all wheel centres outside white line' : null);
    const violation = reason => ({ stationM: round(state.distance), reason });
    if (asphaltReason) firstAsphaltViolation ??= violation(asphaltReason);
    if (kerbReason) firstKerbViolation ??= violation(kerbReason);
    measuredTicks++;
  }

  function report(requestedKph, referenceKph, options = {}) {
    const { mode = 'reference', approachMaxError, approachValid = true, stop = null, lapOffset = 0,
      approachAsphalt = true, approachKerb = true, entryReference, exitReference } = options;
    const completed = entryTime !== undefined && exitTime !== undefined && stop === null;
    const meetsRequestedMinimum = completed && minimum >= requestedKph;
    const meetsOnboardMinimum = completed && minimum >= referenceKph;
    const entryStable = mode === 'hold' ? approachValid && approachMaxError <= 3 : null;
    const steadyWithin3Kph = mode === 'hold'
      ? completed && entryStable && minimum >= requestedKph - 3 && maximum <= requestedKph + 3 : null;
    const strictCourse = completed && firstAsphaltViolation === null;
    const kerbCourse = completed && firstKerbViolation === null;
    const speedTest = meetsRequestedMinimum && steadyWithin3Kph !== false;
    const hasEndSpeeds = Number.isFinite(entryReference) && Number.isFinite(exitReference);
    const allOnboardFloors = hasEndSpeeds ? meetsOnboardMinimum && entrySpeed >= entryReference &&
      exitSpeed >= exitReference : null;
    return {
      gatesM: [round(entry - lapOffset), round(exit - lapOffset)], requestedKph, onboardMinimumKph: referenceKph,
      entryKph: round(entrySpeed), minimumKph: round(minimum), minimumStationM: round(minimumStation - lapOffset),
      exitKph: round(exitSpeed), maximumKph: round(maximum), elapsedSeconds: round(exitTime - entryTime),
      onboardEntryKph: entryReference ?? null, onboardExitKph: exitReference ?? null,
      entryDifferenceKph: round(entrySpeed - entryReference), exitDifferenceKph: round(exitSpeed - exitReference),
      meetsAllThreeOnboardSpeeds: allOnboardFloors,
      allThreeOnboardSpeedsOnAsphalt: hasEndSpeeds ? allOnboardFloors && strictCourse && approachAsphalt : null,
      completed, stop, measuredTicks, meetsRequestedMinimum, meetsOnboardMinimum,
      entryStableWithin3Kph: entryStable, approachMaxErrorKph: round(approachMaxError),
      steadyWithin3Kph, asphaltAndBodyInside: strictCourse, kerbsAllowed: kerbCourse,
      asphaltPass: strictCourse && approachAsphalt && speedTest, kerbPass: kerbCourse && approachKerb && speedTest,
      minimumBodyMarginM: round(bodyMargin), minimumBestWheelCentreMarginM: round(bestWheelMargin),
      firstAsphaltViolation, firstKerbViolation, maximumImpact: round(maxImpact),
      minimumThrottle: round(throttleMin), maximumBrake: round(brakeMax),
      wheels: Object.fromEntries(wheels.map((w, i) => [wheelNames[i], {
        minimumLoadN: round(w.minimumLoadN, 1), airborneTicks: w.airborneTicks,
        maximumKerbPercent: round(100 * w.maxKerb), maximumGrassPercent: round(100 * w.maxGrass),
        maximumRunoffPaintPercent: round(100 * w.maxPaint),
      }])),
    };
  }
  return { observe, report };
}
