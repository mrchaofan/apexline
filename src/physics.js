import RAPIER from '@dimforge/rapier3d-compat';
import { createStrut, strutContact, transferAntiRoll } from './suspension.js';
import { modulateBrake, sportSlipAllowance, stabilityBrakeRequest, tractionTorqueCut } from './driver-assists.js';
import { VEHICLE_SPEC, closedThrottleDragTorque, practiceTorque, frontWheelAngle, MAX_STEER, WHEELBASE } from './vehicle-spec.js';
import { camberGrip, longitudinalCapacity } from './tire-forces.js';
import { solveWheelContact, WHEEL_INERTIA } from './wheel-contact.js';
import { driveableSurfaceMesh, crossSection } from './road-surface.js';
import { sampleTireFootprint } from './tire-footprint.js';

const STEP = 1 / 120;
export const MAX_FRAME_ADVANCE = 0.5;
const MASS = VEHICLE_SPEC.mass;
const ENGINE_INERTIA = 0.32; // crankshaft and flywheel, kg m²
const RAD_S_TO_RPM = 60 / (2 * Math.PI);
const IDLE_RPM = 1050;
const CLUTCH_CAPACITY = 800; // Nm at full engagement
const DRIVE_EFFICIENCY = 0.93;
const MOUNT_Y = 0.08;
const RIDE_HEIGHT = 0.52;
// The render origin follows the chassis. The mid-engine GT's actual mass centre
// sits 7 cm below it. Inertias are for the whole car, including its running gear.
const CG_Y = -0.07;
const FRONT_AXLE_Z = VEHICLE_SPEC.front.z;
const REAR_AXLE_Z = VEHICLE_SPEC.rear.z;
const CG_Z = REAR_AXLE_Z + WHEELBASE * VEHICLE_SPEC.frontWeightShare;
// Effective ½ρCA in kg/m. Multiplying by airspeed squared gives newtons.
export const AERO = Object.freeze({ drag: 0.56, frontDownforce: 0.76, rearDownforce: 0.84 });
const GRAVITY = 9.81;
const STATIC_WHEEL_LOAD = (MASS * GRAVITY) / 4;
const STRUTS = [VEHICLE_SPEC.front, VEHICLE_SPEC.rear].map((axle, i) => {
  const axleShare = i === 0 ? VEHICLE_SPEC.frontWeightShare : 1 - VEHICLE_SPEC.frontWeightShare;
  return createStrut(0.5 * MASS * axleShare, RIDE_HEIGHT + MOUNT_Y, axle.tireRadius, GRAVITY);
});
const MIN_SUPPORT_ALIGNMENT = 0.35;
const ANTI_ROLL = [12000, 8500]; // N/m at the wheels
const REVERSE_ENTRY_SPEED = 0.25; // m/s, tolerance for settling on a grade
const HOLD_ENTRY_SPEED = 0.5 / 3.6; // m/s, the speedometer first reads zero
const HOLD_RELEASE_PEDAL = 0.035; // same neutral tolerance as the analogue pedals
const GEARS = VEHICLE_SPEC.gearRatios;
const FINAL_DRIVE = VEHICLE_SPEC.finalDrive;
const SURFACE_GRIP = { asphalt: 1.31, kerb: 1.14, paint: 1.04, grass: 0.62 };
const ZERO = { x: 0, y: 0, z: 0 };
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const plus = (a, b) => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
const scale = (v, s) => ({ x: v.x * s, y: v.y * s, z: v.z * s });
const cross = (a, b) => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});
const unit = (v) => scale(v, 1 / (Math.hypot(v.x, v.y, v.z) || 1));

function rotate(q, x, y, z) {
  const tx = 2 * (q.y * z - q.z * y);
  const ty = 2 * (q.z * x - q.x * z);
  const tz = 2 * (q.x * y - q.y * x);
  return {
    x: x + q.w * tx + q.y * tz - q.z * ty,
    y: y + q.w * ty + q.z * tx - q.x * tz,
    z: z + q.w * tz + q.x * ty - q.y * tx,
  };
}

export function buildCircuitColliders(world, track) {
  // Each strip follows the same centreline, elevation and barrier offsets as the renderer.
  const count = track.points?.length ?? Math.max(8, Math.ceil(track.length / 4));
  const rows =
    track.points ?? Array.from({ length: count }, (_, i) => track.at((track.length * i) / count));
  const walls = [], wallTriangles = [];
  for (let i = 0; i < count; i++) {
    const p = rows[i], next = (i + 1) % count;
    for (const sign of [-1, 1]) {
      const lateral = sign * ((sign > 0 ? p.barrierPositive : p.barrierNegative) ?? p.width / 2 + 5);
      const x = p.x + Math.cos(p.heading) * lateral, z = p.z - Math.sin(p.heading) * lateral;
      walls.push(x, p.y - 0.25, z, x, p.y + 1.25, z);
      const side = sign < 0 ? 0 : 2,
        a = 4 * i + side,
        b = 4 * next + side;
      if (sign < 0) wallTriangles.push(a, a + 1, b, b, a + 1, b + 1);
      else wallTriangles.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  const mesh = (points, indices) =>
    RAPIER.ColliderDesc.trimesh(points, indices, RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES);
  const ground = driveableSurfaceMesh(track);
  const road = world.createCollider(mesh(ground.positions, ground.indices).setFriction(0.62));
  world.createCollider(
    mesh(new Float32Array(walls), new Uint32Array(wallTriangles))
      .setRestitution(0.02)
      .setFriction(0.12)
      .setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min),
  );
  return road;
}

let engineReady;
export async function createPhysics(track, startDistance = 0) {
  engineReady ??= RAPIER.init();
  await engineReady;
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = STEP;
  const surface = buildCircuitColliders(world, track);
  const body = world.createRigidBody(
    RAPIER.RigidBodyDesc.dynamic().setCanSleep(false).setCcdEnabled(true),
  );
  world.createCollider(
    RAPIER.ColliderDesc.roundCuboid(VEHICLE_SPEC.width / 2 - 0.07, 0.14, VEHICLE_SPEC.length / 2 - 0.07, 0.07)
      .setMassProperties(
        MASS,
        { x: 0, y: CG_Y, z: CG_Z },
        { x: MASS * 1.10 ** 2, y: MASS * 1.22 ** 2, z: MASS * 0.62 ** 2 },
        { x: 0, y: 0, z: 0, w: 1 },
      )
      .setRestitution(0.015)
      .setFriction(0.42),
    body,
  );
  const surfaceOnly = (collider) => collider.handle === surface.handle;
  const wheels = [VEHICLE_SPEC.front, VEHICLE_SPEC.rear].flatMap(axle => [1, -1].map(side => ({
    x: side * axle.trackWidth / 2, z: axle.z,
    radius: axle.tireRadius, treadWidth: axle.treadWidth,
    y: axle.tireRadius - RIDE_HEIGHT,
    grounded: true,
    steer: 0,
    spin: 0,
    omega: 0,
    externalTorque: 0,
    longitudinalSlip: 0,
    slipSpeed: 0,
    tractionForce: 0,
    normalLoad: 0,
    lateralForce: 0,
    roadGrade: null,
    bodyLateralForce: 0,
    bodyForwardForce: 0,
    absPressure: 0,
    absActive: false,
    previousBrakeSlip: null,
    slip: 0,
    lateralSlip: 0,
    surface: 'asphalt',
    kerbCoverage: 0,
    grassCoverage: 0,
    paintCoverage: 0,
  })));
  let accumulator = 0,
    gear = 1,
    rpm = IDLE_RPM,
    clutch = 0,
    tractionControlCut = 0,
    engineTorque = 0,
    clutchTorque = 0,
    stabilityBrake = 0,
    shiftTime = 0,
    downshifting = false,
    reverseHold = 0;
  let brakeWasHeld = false,
    brakeSource,
    lastBrakeReleaseId,
    reverseEligible = false,
    brakingInReverse = false;
  let autoHold = true;
  const heldPatchPoints = wheels.map(() => null);
  let distance = startDistance,
    flippedTime = 0,
    recoveryCount = 0;
  let steering = 0,
    throttle = 0,
    brake = 0,
    peakSlip = 0,
    impact = 0;
  let state, previousPose;
  let previousBodySlip = null;
  let lastSteeringInput = null;
  let physicsTick = 0;

  function snapshot() {
    const position = body.translation(),
      quaternion = body.rotation();
    const forward = rotate(quaternion, 0, 0, 1);
    const velocity = body.linvel(),
      signedSpeed = dot(velocity, forward);
    const lateralSpeed = dot(velocity, rotate(quaternion, 1, 0, 0));
    const near = track.sample(position.x, position.z, distance);
    distance = near.distance;
    state = {
      position,
      quaternion,
      velocity,
      heading: Math.atan2(forward.x, forward.z),
      speedKph: Math.hypot(signedSpeed, lateralSpeed) * 3.6,
      yawRate: dot(body.angvel(), rotate(quaternion, 0, 1, 0)),
      physicsTick,
      signedSpeed,
      gear,
      rpm,
      clutch,
      tractionControlCut,
      engineTorque,
      clutchTorque,
      stabilityBrake,
      absActive: wheels.some((wheel) => wheel.absActive),
      steering,
      lastSteeringInput,
      throttle,
      brake,
      autoHold,
      distance,
      lateral: near.lateral,
      onRoad: near.onRoad,
      wheels,
      slip: peakSlip,
      impact,
      recoveryCount,
    };
    return state;
  }

  function reset(d = startDistance) {
    distance = ((d % track.length) + track.length) % track.length;
    const p = track.at(distance);
    const before = track.at((distance - 1 + track.length) % track.length);
    const after = track.at((distance + 1) % track.length);
    const pitch = -Math.atan2(after.y - before.y, Math.hypot(after.x - before.x, after.z - before.z));
    const sy = Math.sin(p.heading / 2),
      cy = Math.cos(p.heading / 2);
    const sx = Math.sin(pitch / 2),
      cx = Math.cos(pitch / 2);
    body.setTranslation({ x: p.x, y: p.y + RIDE_HEIGHT, z: p.z }, true);
    body.setRotation({ x: cy * sx, y: sy * cx, z: -sy * sx, w: cy * cx }, true);
    body.setLinvel(ZERO, true);
    body.setAngvel(ZERO, true);
    accumulator = shiftTime = reverseHold = flippedTime = 0;
    downshifting = false;
    brakeWasHeld = reverseEligible = brakingInReverse = false;
    autoHold = true;
    heldPatchPoints.fill(null);
    brakeSource = undefined;
    lastBrakeReleaseId = undefined;
    steering = throttle = brake = peakSlip = impact = 0;
    previousBodySlip = null;
    lastSteeringInput = null;
    gear = 1;
    rpm = IDLE_RPM;
    clutch = tractionControlCut = engineTorque = clutchTorque = stabilityBrake = 0;
    for (const wheel of wheels) {
      Object.assign(wheel, {
        y: wheel.radius - RIDE_HEIGHT,
        grounded: true,
        spin: 0,
        steer: 0,
        omega: 0,
        externalTorque: 0,
        longitudinalSlip: 0,
        slipSpeed: 0,
        tractionForce: 0,
        normalLoad: 0,
        lateralForce: 0,
        roadGrade: null,
        bodyLateralForce: 0,
        bodyForwardForce: 0,
        absPressure: 0,
        absActive: false,
        previousBrakeSlip: null,
        slip: 0,
        lateralSlip: 0,
        surface: 'asphalt',
        kerbCoverage: 0,
        grassCoverage: 0,
        paintCoverage: 0,
      });
    }
    state = snapshot();
    previousPose = state;
    return state;
  }

  function renderPose() {
    const alpha = clamp(accumulator / STEP, 0, 1);
    const a = previousPose,
      b = state;
    const p = plus(scale(a.position, 1 - alpha), scale(b.position, alpha));
    const qa = a.quaternion,
      qb = b.quaternion;
    const sign = qa.w * qb.w + qa.x * qb.x + qa.y * qb.y + qa.z * qb.z < 0 ? -1 : 1;
    const q = {
      x: qa.x * (1 - alpha) + qb.x * alpha * sign,
      y: qa.y * (1 - alpha) + qb.y * alpha * sign,
      z: qa.z * (1 - alpha) + qb.z * alpha * sign,
      w: qa.w * (1 - alpha) + qb.w * alpha * sign,
    };
    const length = Math.hypot(q.x, q.y, q.z, q.w);
    q.x /= length;
    q.y /= length;
    q.z /= length;
    q.w /= length;
    const half = track.length / 2;
    const delta = ((b.distance - a.distance + track.length + half) % track.length) - half;
    return {
      position: p,
      quaternion: q,
      heading: Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.x * q.x + q.y * q.y)),
      distance: (a.distance + delta * alpha + track.length) % track.length,
    };
  }

  function transmission(speed, groundSpeed, input, tractionMode, powerOversteer) {
    const gas = clamp(input.throttle ?? 0, 0, 1);
    const stop = clamp(input.brake ?? 0, 0, 1);
    let drive = gas;
    brake = stop;
    shiftTime = Math.max(0, shiftTime - STEP);
    if (shiftTime === 0) downshifting = false;
    const brakeHeld = input.brakeHeld ?? stop > (brakeWasHeld ? 0.035 : 0.05);
    // A key/finger can release and press again between two physics samples.
    const releasedBetweenTicks =
      brakeSource === input.source &&
      lastBrakeReleaseId != null &&
      input.brakeReleaseId > lastBrakeReleaseId;
    if (brakeSource !== input.source) reverseEligible = false;
    if (brakeHeld && (!brakeWasHeld || releasedBetweenTicks)) {
      // A fresh pedal press at rest can request reverse. A press begun while
      // moving remains a service-brake application all the way through the stop.
      reverseEligible = groundSpeed < REVERSE_ENTRY_SPEED;
      reverseHold = 0;
    }
    if (!brakeHeld || gas > 0.08 || groundSpeed > 0.55) reverseEligible = false;
    brakeWasHeld = brakeHeld;
    brakeSource = input.source;
    lastBrakeReleaseId = input.brakeReleaseId;
    if (gear !== -1) {
      reverseHold = reverseEligible && stop > 0.32 && gas < 0.05 ? reverseHold + STEP : 0;
      if ((reverseHold > 0.45 || input.reverse) && groundSpeed < 1) {
        gear = -1;
        reverseEligible = false;
        reverseHold = 0;
        downshifting = false;
        shiftTime = 0.12;
      }
    }
    if (gear === -1) {
      drive = stop;
      brake = gas;
      // In reverse the accelerator acts as the service brake. A press begun
      // while rolling must be released before it can request forward drive.
      if (gas <= HOLD_RELEASE_PEDAL) brakingInReverse = false;
      else if (groundSpeed >= REVERSE_ENTRY_SPEED) brakingInReverse = true;
      if (!brakingInReverse && gas > 0.08) {
        gear = 1;
        drive = gas;
        brake = stop;
        downshifting = false;
        shiftTime = 0.12;
      }
    }
    const shaftRpm = (Math.abs(speed) / VEHICLE_SPEC.rear.tireRadius) * FINAL_DRIVE * RAD_S_TO_RPM;
    if (gear > 0 && shiftTime === 0) {
      const roadRpm = shaftRpm * GEARS[gear - 1];
      // Under normal traction the rolling tyre has slight drive slip. Waiting
      // for a no-slip road-speed estimate can strand a loaded engine on its
      // limiter uphill. During a burnout the road speed still guards shifts.
      const coupled = clutch > 0.95 && [wheels[2], wheels[3]].every(w =>
        w.grounded && Math.abs(w.longitudinalSlip) < 0.14);
      const shiftRpm = coupled ? Math.max(roadRpm, rpm) : roadRpm;
      if (shiftRpm > VEHICLE_SPEC.redlineRpm - 250 && gear < GEARS.length) {
        gear++;
        shiftTime = 0.16;
      } else if (roadRpm < 4100 && gear > 1 && shaftRpm * GEARS[gear - 2] < 7350) {
        gear--;
        downshifting = true;
        // Allow enough time for the engine to spin up to the shorter gear.
        const revGap = shaftRpm * GEARS[gear - 1] - rpm;
        const spinUpTime = ENGINE_INERTIA * revGap / (RAD_S_TO_RPM * practiceTorque(rpm));
        shiftTime = Math.max(0.12, spinUpTime + STEP);
      }
    }
    throttle = drive;
    const ratio = (gear < 0 ? -3.5 : GEARS[gear - 1]) * FINAL_DRIVE;
    const left = wheels[2],
      right = wheels[3];
    const shaftOmega = 0.5 * (left.omega + right.omega) * ratio;
    const heldAtStart = groundSpeed < 1.5 && (brake > 0.16 || input.handbrake > 0.2);
    const freeRev = heldAtStart || shiftTime > 0 || input.handbrake > 0.3;
    // Below idle in the selected gear, the idle governor should only turn the
    // engine. Releasing both pedals lets the car roll to a stop on level ground.
    const rollingEngagement = clamp((shaftOmega * RAD_S_TO_RPM - IDLE_RPM) / 500, 0, 1);
    // At high launch demand, feed torque in immediately at the bite point,
    // then increase clutch capacity as the flywheel spins up under load.
    const takeUp = clamp((drive - 0.45) / 0.55, 0, 1) * clamp((8 - groundSpeed) / 5, 0, 1);
    const antiStall = clamp((rpm - 840) / 510, 0, 1);
    const progressiveBite = 0.25 + 0.75 * clamp((rpm - 1950) / 1900, 0, 1);
    const launchCapacity = 1 - takeUp * (1 - progressiveBite);
    const requestedClutch = Math.max(drive, rollingEngagement) * Math.min(antiStall, launchCapacity);
    clutch = freeRev ? 0 : clutch + clamp(requestedClutch - clutch, -12 * STEP, 4.5 * STEP);

    tractionControlCut = tractionTorqueCut(tractionMode, tractionControlCut, {
      gear, drive, shifting: shiftTime > 0, left, right, speed, groundSpeed, powerOversteer,
    });
    const fullTorque = practiceTorque(rpm);
    const limiter = clamp((VEHICLE_SPEC.redlineRpm - rpm) / 200, 0, 1);
    const reverseLimit = gear < 0 ? clamp((11 - Math.abs(speed)) / 1.5, 0, 1) : 1;
    const overrunDrag = closedThrottleDragTorque(rpm);
    let combustion = shiftTime > 0 ? 0 : drive;
    if (downshifting) {
      // Open the throttle against the flywheel inertia with the clutch open.
      // Track the driven axle as the car slows under braking during the shift.
      const targetTorque = ENGINE_INERTIA * (shaftOmega - rpm / RAD_S_TO_RPM) / STEP;
      combustion = clamp((targetTorque + overrunDrag) / (fullTorque * limiter + overrunDrag), 0, 1);
    }
    const drag = (1 - combustion) * overrunDrag;
    const idleTorque = clamp(0.6 * (IDLE_RPM - rpm) + drag, 0, 120);
    engineTorque =
      fullTorque * combustion * limiter * (1 - tractionControlCut) * reverseLimit + idleTorque - drag;
    const freeOmega = rpm / RAD_S_TO_RPM + (engineTorque * STEP) / ENGINE_INERTIA;

    // Synchronise the two rotating inertias with bounded, equal and opposite
    // clutch torque. Previous tyre and brake reactions predict the shaft speed
    // within this tick when the wheels are already loaded against the ground.
    const shaftPrediction =
      shaftOmega + (0.5 * (left.externalTorque + right.externalTorque) * ratio * STEP) / WHEEL_INERTIA;
    const efficiency = freeOmega >= shaftPrediction ? DRIVE_EFFICIENCY : 1 / DRIVE_EFFICIENCY;
    const inverseInertia = 1 / ENGINE_INERTIA + (ratio * ratio * efficiency) / (2 * WHEEL_INERTIA);
    clutchTorque = clamp(
      (freeOmega - shaftPrediction) / (STEP * inverseInertia),
      -CLUTCH_CAPACITY * clutch,
      CLUTCH_CAPACITY * clutch,
    );
    rpm = clamp((freeOmega - (clutchTorque * STEP) / ENGINE_INERTIA) * RAD_S_TO_RPM, 600, VEHICLE_SPEC.redlineRpm + 450);
    return 0.5 * clutchTorque * ratio * efficiency;
  }

  function advance(command, endMs) {
    physicsTick++;
    const position = body.translation(),
      q = body.rotation();
    const velocity = body.linvel(),
      angular = body.angvel();
    const forward = rotate(q, 0, 0, 1),
      up = rotate(q, 0, 1, 0);
    const down = scale(up, -1);
    const speed = dot(velocity, forward);
    const near = track.sample(position.x, position.z, distance);
    distance = near.distance;
    // Resolve velocity in the chassis plane. Uphill and downhill travel count
    // towards road speed, while suspension heave does not.
    const lateralSpeed = dot(velocity, rotate(q, 1, 0, 0));
    const groundSpeed = Math.hypot(speed, lateralSpeed);
    const yawRate = dot(angular, up);
    const rearGrounded = wheels[2].grounded || wheels[3].grounded;
    const bodySlip = speed > 2 && rearGrounded ? Math.atan2(lateralSpeed, speed) : null;
    const slipRate = bodySlip != null && previousBodySlip != null ? (bodySlip - previousBodySlip) / STEP : 0;
    previousBodySlip = bodySlip;
    const input = typeof command === 'function'
      ? command(endMs - STEP * 1000, endMs, groundSpeed * 3.6,
        { forwardSpeed: speed, lateralSpeed, yawRate, rearGrounded, slipRate })
      : command;
    const tractionMode = input.tractionMode ?? input.assistMode ?? 'off';
    const stabilityMode = input.stabilityMode ?? input.assistMode ?? 'off';
    const previousDirection = Math.sign(steering);
    steering = clamp(input.steer ?? 0, -1, 1);
    const powerOversteer = sportSlipAllowance(steering, input.throttle ?? 0, gear, groundSpeed,
      (wheels[2].lateralSlip + wheels[3].lateralSlip) / 2);
    const driveTorque = transmission(
      speed, groundSpeed, input, tractionMode, tractionMode === 'sport' ? powerOversteer : 0,
    );
    // Power-side locking transfers torque from the faster half-shaft to the
    // slower one. On overrun only light preload and viscous drag remain.
    const axleOmega = 0.5 * (Math.abs(wheels[2].omega) + Math.abs(wheels[3].omega));
    const powerBias = Math.max(0, Math.sign(gear) * driveTorque) * 0.4;
    const differentialLimit = 10 + powerBias + 0.15 * Math.abs(driveTorque);
    const differentialTorque = clamp(
      (wheels[2].omega - wheels[3].omega) * (4 + powerBias / Math.max(20, axleOmega)),
      -differentialLimit,
      differentialLimit,
    );
    const handbrake = clamp(input.handbrake ?? 0, 0, 1);
    const kinematicSteer = -steering * MAX_STEER;
    const massCenter = plus(position, rotate(q, 0, CG_Y, CG_Z));
    previousPose = { position, quaternion: q, distance: near.distance };
    peakSlip = 0;

    // Sample all struts first. This gives both ends of each anti-roll bar
    // the same point in time and lets it transfer load without adding lift.
    const contacts = wheels.map((w, i) => {
      w.steer = i >= 2 ? 0 : frontWheelAngle(kinematicSteer, w.x);
      const strut = STRUTS[i < 2 ? 0 : 1];
      const mount = plus(position, rotate(q, w.x, MOUNT_Y, w.z));
      const ray = new RAPIER.Ray(mount, down);
      const hit = world.castRayAndGetNormal(
        ray,
        strut.restLength + 0.045 + w.radius / MIN_SUPPORT_ALIGNMENT + 0.04,
        false,
        RAPIER.QueryFilterFlags.ONLY_FIXED,
        undefined,
        undefined,
        body,
        surfaceOnly,
      );
      w.grounded = false;
      w.y = MOUNT_Y - strut.restLength;
      w.slip = 0;
      if (!hit) return null;
      let point = ray.pointAt(hit.timeOfImpact);
      const wheelHeading = rotate(q, Math.sin(w.steer), 0, Math.cos(w.steer));
      // Rectangular area estimate A = Fz / hot gauge pressure. Previous-tick
      // load breaks the force/footprint feedback loop in the same solver step.
      const patchLength = clamp((w.normalLoad || STATIC_WHEEL_LOAD) /
        (VEHICLE_SPEC.hotPressurePa * w.treadWidth), 0.045, 0.20);
      const profile = sampleTireFootprint(track, point, wheelHeading, near, SURFACE_GRIP, w.treadWidth, patchLength);
      const normal = profile?.normal ?? (hit.normal.y < 0 ? scale(hit.normal, -1) : hit.normal);
      const alignment = dot(up, normal);
      if (alignment < MIN_SUPPORT_ALIGNMENT) return null;
      // The trimesh establishes actual support. Its local tangent plane then
      // refines the ray distance, removing contact-normal jumps at triangle edges.
      const range = profile
        ? hit.timeOfImpact - ((profile.height - point.y) * normal.y) / alignment
        : hit.timeOfImpact;
      if (range < 0) return null;
      const side = unit(cross(normal, wheelHeading)), along = unit(cross(side, normal));
      // At the sampled longitudinal station the support lies below the hub
      // in the road-normal direction. The tilted strut ray hits farther
      // inboard by the transverse projection of the hub-to-road distance.
      const lateralOffset = w.radius * dot(up, side) / alignment;
      point = plus(ray.pointAt(range), scale(side, lateralOffset));
      const arm = plus(point, scale(massCenter, -1));
      const pointVelocity = plus(velocity, cross(angular, arm));
      const suspension = strutContact(strut, range, w.radius, alignment, dot(pointVelocity, normal));
      if (!suspension) return null;
      w.y = MOUNT_Y - clamp(suspension.travel, 0.045, strut.restLength + 0.045);
      const longitudinal = dot(pointVelocity, along),
        lateral = dot(pointVelocity, side);
      const offset =
        (point.x - near.x) * Math.cos(near.heading) - (point.z - near.z) * Math.sin(near.heading);
      w.surface = profile?.surface ?? crossSection(near, offset).surface;
      const surfaceGrip = profile?.grip ?? SURFACE_GRIP[w.surface];
      const grassCoverage = profile?.grassCoverage ?? Number(w.surface === 'grass');
      w.kerbCoverage = profile?.kerbCoverage ?? Number(w.surface === 'kerb');
      w.grassCoverage = grassCoverage;
      w.paintCoverage = profile?.paintCoverage ?? Number(w.surface === 'paint');
      return {
        ...suspension,
        sinCamber: dot(rotate(q, Math.cos(w.steer), 0, -Math.sin(w.steer)), normal),
        point,
        normal,
        side,
        along,
        longitudinal,
        lateral,
        surfaceGrip,
        rollingResistance: 0.012 + 0.063 * grassCoverage,
      };
    });
    // Capture the peak of each physical steering input, including taps that
    // begin and end between two HUD frames.
    if (steering && (previousDirection !== Math.sign(steering) ||
        Math.abs(steering) > Math.abs(lastSteeringInput.steering))) {
      lastSteeringInput = {
        distance: previousDirection === Math.sign(steering) ? lastSteeringInput.distance : distance,
        steering, left: wheels[0].steer, right: wheels[1].steer,
      };
    }
    transferAntiRoll(contacts[0], contacts[1], ANTI_ROLL[0]);
    transferAntiRoll(contacts[2], contacts[3], ANTI_ROLL[1]);

    // Use the same load-sensitive force limits for the tyres and the stability
    // controller. The available cornering acceleration changes with suspension
    // loading, downforce, road material and loss of contact.
    let lateralCapacity = 0;
    for (const [i, patch] of contacts.entries()) {
      if (!patch || patch.load <= 1) continue;
      patch.forceLimit = longitudinalCapacity(patch.load, STATIC_WHEEL_LOAD, patch.surfaceGrip);
      const axleLateralBalance = i >= 2 ? 1.085 : 1;
      patch.lateralLimit = patch.forceLimit * VEHICLE_SPEC.tireLateralPeakRatio * axleLateralBalance;
      patch.lateralLimit *= camberGrip(patch.sinCamber, i < 2 ? VEHICLE_SPEC.front : VEHICLE_SPEC.rear);
      lateralCapacity += patch.lateralLimit;
    }
    const esc = stabilityBrakeRequest(stabilityMode, {
      kinematicSteer, speed, lateralSpeed, groundSpeed, yawRate, rearArm: REAR_AXLE_Z - CG_Z,
      lateralCapacity, mass: MASS, gear, handbrake, powerOversteer,
    });
    stabilityBrake = contacts[0]?.load > 1 || contacts[1]?.load > 1 ? Math.abs(esc) : 0;

    // The driving pedal is resolved by the transmission, including a deliberate
    // reverse request. Release the held calipers on that same physics tick.
    if (throttle > HOLD_RELEASE_PEDAL || groundSpeed > 0.55) autoHold = false;
    const serviceBrake = autoHold ? 1 : brake;
    const stopping = groundSpeed < 0.55 && (autoHold || throttle < 0.02 || clutch < 0.02) &&
      (serviceBrake > 0 || handbrake > 0);
    const heldLoad = stopping ? contacts.reduce((sum, contact, i) =>
      sum + (serviceBrake > 0 || i >= 2 ? contact?.load || 0 : 0), 0) : 0;

    for (let i = 0; i < wheels.length; i++) {
      const w = wheels[i],
        contact = contacts[i],
        rear = i >= 2;
      const engine = rear ? driveTorque + (i === 2 ? -differentialTorque : differentialTorque) : 0;
      const caliperTorque = rear ? 1390 : 2080;
      const parkingTorque = rear ? handbrake * 2100 : 0;
      const grounded = Boolean(contact && contact.load > 1);
      let brakeTorque = serviceBrake * caliperTorque + parkingTorque, staticForce = null, staticSideForce = null;
      if (grounded) {
        const { longitudinal, lateral, along } = contact;
        // The static contact solver uses caliper torque to support the patch.
        // Wheel-speed slip modulation only applies while the patch is rolling or sliding.
        const staticPatch = heldLoad > 0 && Math.abs(longitudinal) < 0.55 && Math.abs(w.omega * w.radius) < 0.65;
        const brakeCommand = clamp(serviceBrake + (rear ? 0 : esc * Math.sign(w.x)), 0, 1);
        const pressure = modulateBrake(w, serviceBrake > 0 ? brakeCommand : 0,
          !staticPatch && !autoHold && input.absEnabled !== false && !(rear && handbrake > 0.12), longitudinal, STEP);
        // An ESC demand can reach a caliper while the service pedal is up.
        const caliperPressure = serviceBrake > 0 ? pressure : brakeCommand;
        brakeTorque = caliperPressure * caliperTorque + parkingTorque;
        if (brakeTorque > 0 && staticPatch) {
          const supportedMass = MASS * contact.load / heldLoad;
          if (autoHold) {
            // A clamped tyre can deflect against its stationary footprint.
            // A critically damped 10 rad/s response resists accumulated creep.
            // Let the last centimetres of braking settle before anchoring.
            if (Math.hypot(longitudinal, lateral) < 0.025) heldPatchPoints[i] ??= contact.point;
            const deflection = heldPatchPoints[i] ? plus(contact.point, scale(heldPatchPoints[i], -1)) : ZERO;
            const verticalSupport = contact.load / Math.max(0.001, contact.normal.y);
            staticForce = verticalSupport * along.y -
              supportedMass * (100 * dot(deflection, along) + 20 * longitudinal);
            staticSideForce = verticalSupport * contact.side.y -
              supportedMass * (100 * dot(deflection, contact.side) + 20 * lateral);
          } else {
            staticForce = supportedMass * (GRAVITY * along.y - 20 * longitudinal);
          }
        }
      } else {
        w.absActive = false;
        w.absPressure = serviceBrake;
        w.previousBrakeSlip = null;
        w.surface = 'air';
        w.kerbCoverage = 0;
        w.grassCoverage = 0;
        w.paintCoverage = 0;
        w.roadGrade = null;
        w.bodyForwardForce = w.bodyLateralForce = 0;
      }
      if (staticSideForce === null) heldPatchPoints[i] = null;
      solveWheelContact(w, contact, { driveTorque: engine, brakeTorque, staticForce, staticSideForce, mass: MASS, groundSpeed, rear }, STEP);
      if (!grounded) continue;
      peakSlip = Math.max(peakSlip, w.slip);
      const { along, side, normal, load, point } = contact;
      const treadForce = plus(scale(along, w.tractionForce), scale(side, w.lateralForce));
      const bodySide = unit(cross(normal, forward));
      w.bodyLateralForce = dot(treadForce, bodySide);
      w.bodyForwardForce = dot(treadForce, cross(bodySide, normal));
      w.roadGrade = -(normal.x * forward.x + normal.z * forward.z) /
        Math.max(0.001, normal.y * Math.hypot(forward.x, forward.z));
      const force = plus(scale(normal, load), treadForce);
      // The road acts at the patch. The lever from there to the CG generates
      // pitch and roll; the next suspension solve then redistributes normal load.
      body.applyImpulseAtPoint(scale(force, STEP), point, true);
    }
    const v = Math.hypot(velocity.x, velocity.y, velocity.z);
    body.applyImpulse(scale(velocity, -AERO.drag * v * STEP), true);
    // Splitter and rear wing load the chassis at their respective axles. The
    // suspension transmits this load to the contact patches, including on crests.
    const flow = Math.max(0, speed) ** 2;
    const aeroImpulse = scale(up, -flow * STEP);
    body.applyImpulseAtPoint(scale(aeroImpulse, AERO.frontDownforce),
      plus(position, rotate(q, 0, CG_Y, FRONT_AXLE_Z)), true);
    body.applyImpulseAtPoint(scale(aeroImpulse, AERO.rearDownforce),
      plus(position, rotate(q, 0, CG_Y, REAR_AXLE_Z)), true);
    world.step();

    const next = body.linvel();
    if (!autoHold && throttle <= HOLD_RELEASE_PEDAL && (brake > 0 || handbrake > 0) &&
        groundSpeed < 0.55 && lateralCapacity > 0) {
      // Use the completed step, so lifting immediately on seeing 0 km/h
      // cannot miss the hold. A spinning car or driven tyre is still moving.
      const orientation = body.rotation();
      const roadSpeed = Math.hypot(dot(next, rotate(orientation, 0, 0, 1)), dot(next, rotate(orientation, 1, 0, 0)));
      const axleYawSpeed = Math.abs(dot(body.angvel(), rotate(orientation, 0, 1, 0))) * WHEELBASE / 2;
      autoHold = Math.max(roadSpeed, axleYawSpeed) < HOLD_ENTRY_SPEED &&
        wheels.every(w => !w.grounded || Math.abs(w.omega * w.radius) < HOLD_ENTRY_SPEED);
    }
    const delta = Math.hypot(next.x - velocity.x, next.z - velocity.z);
    impact = Math.max(impact * Math.exp(-STEP * 7), clamp((delta - 1.15) / 9, 0, 1));
    flippedTime = up.y < 0.25 && v < 1.5 ? flippedTime + STEP : 0;
    if (position.y < near.y - 3 || flippedTime > 2.7) {
      recoveryCount++;
      reset(distance);
    }
  }

  reset(startDistance);
  // Prime Rapier's query broadphase before the first set of wheel rays.
  world.step();
  reset(startDistance);
  return {
    getState: () => state,
    getRenderPose: renderPose,
    reset,
    step(dt, input = {}, frameEndMs, onTick) {
      accumulator += clamp(Number.isFinite(dt) ? dt : 0, 0, MAX_FRAME_ADVANCE);
      while (accumulator >= STEP - 1e-9) {
        accumulator -= STEP;
        // An input provider can replay several events from one rendered frame
        // at the physical ticks they occupied. Constant commands remain useful
        // for analogue controls and deterministic vehicle experiments.
        advance(input, frameEndMs - accumulator * 1000);
        onTick?.(snapshot(), STEP);
      }
      return onTick ? state : snapshot();
    },
    dispose() {
      world.free();
    },
  };
}
