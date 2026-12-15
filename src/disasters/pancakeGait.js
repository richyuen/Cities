// Pancake monster gait: the pure math both the simulation (index.js) and the rig (pancake.js) read, so the feet
// that are drawn are the feet that stomp and the disc that lands is the disc that flattens. No THREE, no state.
//
// Conventions as in kaijuGait.js: `heading` is atan2(dz, dx); forward = (cos h, sin h); a side is +1 (right,
// local +Z) or -1 (left). The rig's local space has +X forward, so its group is rotated by -heading about Y.
// A pancake record `p` carries { x, z, heading, age, walked, steps, footL, footR, phase, ... } (index.js).
//
// The monster is a giant pancake standing on its edge, its face (+X) looking where it walks, on two stubby legs.
// Phases: 'drop' (flipped in from the sky, turning over as it falls) -> 'walk' (stomps toward tall blocks) ->
// 'crouch' (stops, bends its knees) -> 'jump' (leaps ahead, tipping onto its back in the air) -> 'flat' (lies
// face up where it landed, crushing what is under it) -> 'sink' (sinks away).

export const P_DISC_R = 18;          // m, radius of the pancake (36 m across)
export const P_DISC_T = 5;           // m, thickness
export const P_DISC_Y = 29;          // m, centre of the disc above the ground when standing
export const P_HIP_DOWN = 16;        // m, hips below the centre of the disc (so 13 m above the ground)
export const P_BONE = 6.8;           // m, thigh and shin
export const P_STEP_LEN = 9;         // m of travel per footfall
export const P_FOOT_LATERAL = 5.5;   // m, feet land this far either side of the path
export const P_DROP_SEC = 2;         // falls in from the sky
export const P_DROP_H = 120;         // m above the ground it falls from
export const P_CROUCH_SEC = 0.8;     // bends its knees before the jump
export const P_JUMP_SEC = 2.2;       // in the air
export const P_JUMP_H = 55;          // m, top of the leap
export const P_FLAT_SEC = 6;         // lies flat this long before it sinks away
export const P_SINK_SEC = 2;
export const P_FLAT_Y = P_DISC_T / 2 + 0.3;   // centre of the disc above the ground when lying flat

/** +1 / -1: the side whose foot lands on footfall `n`. */
export function pSideOf(n) { return (n & 1) === 0 ? 1 : -1; }

/** 0..1: progress from the last footfall to the next. */
export function pStepPhase(p) {
  const t = p.walked / P_STEP_LEN - p.steps;
  return t < 0 ? 0 : t > 1 ? 1 : t;
}

/** Where the `side` foot lands on footfall `stepIndex`, on the present heading: [x, z]. */
export function pFootPlant(p, side, stepIndex) {
  const c = Math.cos(p.heading), s = Math.sin(p.heading);
  const ahead = stepIndex * P_STEP_LEN - p.walked + P_STEP_LEN / 2;
  return [p.x + c * ahead - s * side * P_FOOT_LATERAL, p.z + s * ahead + c * side * P_FOOT_LATERAL];
}

function smooth(t) { t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t); }

/** How the disc is held right now: { lift (m above its usual place), tilt (rad: 0 standing, PI/2 lying face up),
 * cy (centre of the disc above the ground, lift included), squash (1 = round; < 1 flattened along its face normal),
 * crouch (0..1 knee bend), sink (m below the ground) }. Pure function of the record. */
export function pPose(p) {
  const out = { lift: 0, tilt: 0, cy: P_DISC_Y, squash: 1, crouch: 0, sink: 0 };
  if (p.phase === 'drop') {
    const t = Math.min(1, Math.max(0, p.age / P_DROP_SEC));
    const fall = 1 - t * t;                       // accelerates down
    out.lift = P_DROP_H * fall;
    out.tilt = (1 - smooth(t)) * (Math.PI / 2 + Math.PI * 2);   // a flip and a quarter, ending upright
    out.cy = P_DISC_Y + out.lift;
    // lands with a little squat
    if (t > 0.9) out.crouch = Math.sin(Math.PI * (t - 0.9) / 0.1) * 0.5;
  } else if (p.phase === 'crouch') {
    const t = Math.min(1, Math.max(0, (p.phaseT || 0) / P_CROUCH_SEC));
    out.crouch = smooth(t);
    out.cy = P_DISC_Y - 3 * out.crouch;
  } else if (p.phase === 'jump') {
    const t = Math.min(1, Math.max(0, p.jumpT || 0));
    out.lift = 4 * P_JUMP_H * t * (1 - t);
    const tip = smooth((t - 0.25) / 0.65);
    out.tilt = (Math.PI / 2) * tip;
    out.cy = P_DISC_Y + (P_FLAT_Y - P_DISC_Y) * tip + out.lift;
    out.crouch = t < 0.15 ? 1 - t / 0.15 : 0;
  } else if (p.phase === 'flat' || p.phase === 'sink') {
    out.tilt = Math.PI / 2;
    out.cy = P_FLAT_Y;
    const ft = p.phase === 'flat' ? (p.phaseT || 0) : P_FLAT_SEC;
    // splats on landing and wobbles back, like batter
    out.squash = 1 - 0.45 * Math.exp(-ft * 2.2) * Math.cos(ft * 9);
    if (p.phase === 'sink') out.sink = (P_DISC_T + 4) * smooth(p.phaseT / P_SINK_SEC);
  }
  return out;
}
