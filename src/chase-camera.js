// Heights are measured above the road. Positive setback is behind the car.
const VIEWS = [
  { height: 1.68, setback: 5.9, downAngle: 4.9, fov: 47 },
  { height: 1.3, setback: -0.55, downAngle: 2.2, fov: 63 },
  { height: 2.82, setback: 9.1, downAngle: 8.7, fov: 47.5 },
];
const RAD = Math.PI / 180;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const wrap = angle => Math.atan2(Math.sin(angle), Math.cos(angle));

export function createRaceCamera(track) {
  let yaw, gradeAngle, verticalOffset;
  let lookYaw = 0, ahead = 0, targetYaw = 0, targetAhead = 0;
  let snapGrade = false;

  function cameraPose(pose, viewIndex, aspect, dt, snap) {
    const { height, setback, downAngle, fov } = VIEWS[viewIndex] ?? VIEWS[0];
    const hood = viewIndex === 1;
    const compact = clamp((1.4 - aspect) / 0.55, 0, 1);
    const road = track.surfaceAt(pose.position.x, pose.position.z, pose.distance);

    // Filter the small angular and vertical offsets in the car's frame. Filtering
    // world translation would change the following distance by speed × filter time.
    const instant = snap || yaw === undefined;
    const elapsed = clamp(dt, 0, 0.1);
    if (instant || hood) yaw = pose.heading;
    else {
      const delta = wrap(pose.heading - yaw);
      const turn = delta * (1 - Math.exp(-elapsed / 0.115));
      yaw += clamp(turn, -2.9 * elapsed, 2.9 * elapsed);
    }

    // Drive the orbit relative to the stabilised chassis heading. Always cross
    // the rear seam by the short arc, even when stick X changes sign while held back.
    const delta = wrap(targetYaw - lookYaw);
    const response = 1 - Math.exp(-elapsed / 0.085);
    lookYaw = Math.abs(delta) < 0.0002 ? targetYaw :
      wrap(lookYaw + clamp(delta * response, -10 * elapsed, 10 * elapsed));
    ahead = Math.abs(targetAhead - ahead) < 0.0002 ? targetAhead : ahead + (targetAhead - ahead) * response;
    const direction = yaw + lookYaw;
    const forward = Math.cos(lookYaw), sideways = Math.abs(Math.sin(lookYaw));
    // A bonnet glance stays on board. Move the eye to the outward-facing
    // shoulder or rear deck as it turns, keeping the roof clear of the sightline.
    const distance = hood
      ? setback - 0.50 * sideways - 1.90 * Math.max(0, -forward) - 0.12 * ahead
      : setback + compact * 0.85 - 0.40 * ahead;

    // Follow the road's incline in the viewing direction, including when reversing
    // or looking across the hill. Suspension roll and brake dive stay on the car.
    const normal = road.normal;
    const incline = Math.atan2(-normal.x * Math.sin(direction) - normal.z * Math.cos(direction), normal.y);
    const heave = pose.position.y - road.height - 0.52;
    const suspension = clamp(heave, -0.18, 0.18);
    const desiredOffset = heave - suspension + suspension * (hood ? 0.25 : 0.1);
    if (instant) {
      gradeAngle = incline;
      verticalOffset = desiredOffset;
    } else {
      gradeAngle = snapGrade ? incline : gradeAngle + (incline - gradeAngle) * (1 - Math.exp(-elapsed / 0.16));
      verticalOffset += (desiredOffset - verticalOffset) * (1 - Math.exp(-elapsed / 0.14));
    }
    snapGrade = false;

    return {
      x: pose.position.x - Math.sin(direction) * distance,
      y: road.height + height + verticalOffset - Math.tan(gradeAngle) * distance + 0.10 * ahead,
      z: pose.position.z - Math.cos(direction) * distance,
      yaw: direction,
      pitch: gradeAngle - (downAngle - 1.8 * ahead) * RAD,
      fov: fov + compact * (hood ? 4 : 7) - 1.5 * ahead,
      lookYaw,
    };
  }

  cameraPose.setLook = (look, snap = false) => {
    const x = Number.isFinite(look?.x) ? clamp(look.x, -1, 1) : 0;
    const y = Number.isFinite(look?.y) ? clamp(look.y, -1, 1) : 0;
    const strength = Math.min(1, Math.hypot(x, y));
    targetAhead = Math.max(0, -y) * (1 - Math.abs(x) * 0.5);
    // The centred stick points forward; its outer ring maps the full horizon.
    // Near the ambiguous point on the rear axis retain the previous bearing.
    // A straight pull engages rear view above 65%, and releases below 55%.
    const forward = 1.5 * (1 - strength) - y;
    if (Math.hypot(x, forward) > 0.13) targetYaw = x === 0 && forward > 0 ? 0 : Math.atan2(-x, forward);
    if (snap) {
      snapGrade ||= Math.abs(wrap(targetYaw - lookYaw)) > 0.0002;
      lookYaw = targetYaw;
      ahead = targetAhead;
    }
  };
  return cameraPose;
}
