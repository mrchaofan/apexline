// Porsche Motorsport, 718 Cayman GT4 RS Clubsport (2021 technical data).
// https://racing.porsche.com/en-US/cars/718-cayman-gt4-rs-clubsport
// All geometry is in metres; the chassis origin is halfway between the axles.
const wheelbase = 2.476;
const width = 1.810;
const unladenMass = 1330;
// The 2025 Spa GT4 Europe bulletin lists a 1375 kg base for this car.
// Model the weighing condition with an 85 kg driver and a fixed setup.
// https://www.gt4europeanseries.com/documents/notice/2702/49+STW+Bulletin+n%C2%BA07.pdf
const practiceCarMass = 1375;
const driverMass = 85;
const rimRadius = 18 * 0.0254 / 2;

// The 2024 Porsche Sprint Challenge GT4 RS Yokohama bulletin lists actual
// overall diameter, section width and tread width for these dry A005 slicks.
// https://www.porschesprint.com/wp-content/uploads/2024/02/Yokohama-Tire-Technical-Specs-PSC-GT4-RS-Class-010124.pdf
function axle(z, rimInches, tireWidth, treadWidth, tireDiameter) {
  return Object.freeze({
    z, rimRadius, rimWidth: rimInches * 0.0254, tireWidth, treadWidth, tireRadius: tireDiameter / 2,
    // Estimate wheel centres from the published body envelope and fitted slick.
    // Actual offsets depend on the wheels, alignment and event regulations.
    trackWidth: width - tireWidth - 0.015,
  });
}

export const VEHICLE_SPEC = Object.freeze({
  wheelbase, width, length: 4.450, height: 1.238, unladenMass, practiceCarMass, driverMass,
  mass: practiceCarMass + driverMass,
  front: axle(wheelbase / 2, 9, 0.273, 0.269, 0.650),
  rear: axle(-wheelbase / 2, 10.35, 0.299, 0.284, 0.682),
  hotPressurePa: 29 * 6894.757, // fixed dry setup, 29 psi gauge
  // Effective dry slick lateral / longitudinal peak ratio. The 65 km/h
  // constant-speed circle and the La Source onboard bound the low-speed fit.
  tireLateralPeakRatio: 1.085,
  steeringLockDegrees: 36, // mechanical rack centre angle chosen for the simulation
  frontWeightShare: 0.467, // estimated static balance
  displacementM3: 0.003996, strokeM: 0.0815,
  maxPowerW: 368000, peakPowerRpm: 8300, maxTorqueNm: 465, peakTorqueRpm: 6000, redlineRpm: 9000,
  // Effective restricted practice setup, estimated from dry Spa acceleration.
  // The factory engine's published unrestricted rating is kept above.
  practicePowerLimitW: 315000,
  // Seven PDK forward speeds. The intermediate ratios and final drive are a
  // short gearing setup for the simulation.
  gearRatios: Object.freeze([3.75, 2.38, 1.72, 1.34, 1.11, 0.96, 0.84]),
  finalDrive: 4.17,
});

export const WHEELBASE = VEHICLE_SPEC.wheelbase;
export const MAX_STEER = VEHICLE_SPEC.steeringLockDegrees * Math.PI / 180;

export function frontWheelAngle(rackAngle, lateral) {
  const sine = Math.sin(rackAngle);
  return Math.atan2(sine, Math.cos(rackAngle) - lateral * sine / WHEELBASE);
}

// Pumping, friction and accessory losses at zero accelerator pedal. The loss
// MEP fit uses the lower quartile of four naturally aspirated EPA dynamometer
// maps at comparable mean piston speeds. It is an estimate for this engine.
// https://www.epa.gov/vehicle-and-fuel-emissions-testing/combining-data-complete-engine-alpha-maps
export function closedThrottleDragTorque(rpm) {
  const boundedRpm = Math.min(Math.max(rpm, 0), VEHICLE_SPEC.redlineRpm);
  const pistonSpeed = 2 * VEHICLE_SPEC.strokeM * boundedRpm / 60;
  const lossBar = 0.995 + 0.045 * pistonSpeed + 0.00174 * pistonSpeed ** 2;
  // Pressure times swept volume is the work lost in two crank revolutions.
  return lossBar * 100000 * VEHICLE_SPEC.displacementM3 / (4 * Math.PI);
}

// The manufacturer publishes both full-load peaks and the redline.
// https://newsroom.porsche.com/en/2021/products/porsche-718-cayman-gt4-rs-clubsport-la-auto-show-26461.html
// Crankshaft torque between these points is estimated.
// Linear interpolation keeps the full-load curve continuous across the gears.
const powerRpm = VEHICLE_SPEC.peakPowerRpm;
const powerTorque = VEHICLE_SPEC.maxPowerW * 60 / (2 * Math.PI * powerRpm);
const torqueMap = [
  [0, 160], [1500, 330], [3500, 390], [VEHICLE_SPEC.peakTorqueRpm, VEHICLE_SPEC.maxTorqueNm], [7500, 445],
  [powerRpm, powerTorque], [9000, 360],
];
export function fullLoadTorque(rpm) {
  for (let i = 1; i < torqueMap.length; i++) {
    const [speed, torque] = torqueMap[i];
    if (rpm <= speed) {
      const [before, previous] = torqueMap[i - 1];
      return previous + (torque - previous) * (Math.max(0, rpm) - before) / (speed - before);
    }
  }
  return torqueMap.at(-1)[1];
}

// A restricted intake limits the work the engine can deliver per second at
// high revs. Below that flow limit the measured full-load peaks and estimated
// torque map determine thrust. This is a crankshaft limit in every gear.
export function practiceTorque(rpm) {
  const omega = Math.max(1, rpm * Math.PI / 30);
  return Math.min(fullLoadTorque(rpm), VEHICLE_SPEC.practicePowerLimitW / omega);
}
