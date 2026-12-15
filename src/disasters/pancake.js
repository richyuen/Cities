import * as THREE from 'three';
import {
  P_DISC_R, P_DISC_T, P_HIP_DOWN, P_BONE, P_FOOT_LATERAL, P_STEP_LEN,
  pSideOf, pStepPhase, pFootPlant, pPose,
} from './pancakeGait.js';

// Pancake monster visuals: a giant pancake on its edge with a breakfast face (whipped-cream eyes with blueberry
// pupils, chocolate-chip brows, a strawberry nose, banana-slice cheeks, a bacon smile, a pat of butter on top and
// syrup running down), stubby legs in red sneakers and gloved arms, one of them holding a fork. Two instanced
// meshes, so two draw calls plus their shadow passes while it is on the map and none when idle (the group is
// hidden):
//   pancake:round  every round piece (the pancake itself, its two browned faces, eyes, nose, cheeks), unit
//                  cylinders coloured per instance
//   pancake:box    every square piece (legs, shoes, arms, gloves, fork, bacon, butter, syrup), unit boxes
// Local space: origin on the ground under the disc, +X forward (the face), +Z right; the group is turned by
// -heading. Face pieces hang off the disc's own frame ("disc-local": +X out of the face, +Y up the face), which
// tips back onto the ground when it lands from its jump. Where the feet are and how the disc is held come from
// pancakeGait.js, the same functions the simulation stomps and flattens with. Wobble and swing are presentation.

const R = P_DISC_R, T = P_DISC_T, FX = T / 2;   // FX: the face plane in disc-local x
const ANKLE_Y = 1.6;
const FOOT_LIFT = 3.5;
const SHOULDER_Y = 1.5, SHOULDER_Z = R - 0.6;
const ARM_UP = 6.5, ARM_LOW = 6;

// colours: palette names, or hex for the pancake's own browns
const RIM = '#E9C07A', FACE = '#C7832F', SYRUP = '#8E3F0B', FAT = '#F3D9B8', LIMB = '#E2B565';

export function createPancakeVisuals(ctx) {
  const group = new THREE.Group();
  group.name = 'disasters:pancake';
  group.visible = false;

  const boxGeo = new THREE.BoxGeometry(1, 1, 1).toNonIndexed();
  boxGeo.deleteAttribute('uv');
  const cylGeo = new THREE.CylinderGeometry(1, 1, 1, 40, 1, false);   // axis +Y, radius 1, height 1
  cylGeo.deleteAttribute('uv');
  const mat = ctx.materials.plastic('white', { instanceColor: true, roughness: 0.4, clearcoat: 0.5 });
  const env = ctx.modules.get('environment');
  if (env?.status === 'ok') { try { env.api?.setupMaterial?.(mat); } catch (_) { /* the scene sweep covers it */ } }

  const col = (c) => (c.startsWith('#') ? new THREE.Color(c) : ctx.materials.color(c));
  const _e = new THREE.Euler(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3();
  const _m = new THREE.Matrix4(), _discM = new THREE.Matrix4(), _t = new THREE.Matrix4();

  // ---- static pieces in disc-local space ----
  const rounds = [];   // { m, color }
  const boxes = [];
  // a round piece lying on the face: its axis along x (thickness `th`), centred at (x, y, z), radius r
  function round(color, x, y, z, r, th, list = rounds) {
    _q.setFromEuler(_e.set(0, 0, -Math.PI / 2));
    list.push({ color, m: new THREE.Matrix4().compose(_p.set(x, y, z), _q, _s.set(r, th, r)) });
  }
  function box(color, x, y, z, sx, sy, sz, rx = 0, rz = 0) {
    _q.setFromEuler(_e.set(rx, 0, rz));
    boxes.push({ color, m: new THREE.Matrix4().compose(_p.set(x, y, z), _q, _s.set(sx, sy, sz)) });
  }
  // the pancake: a golden rim and two browned faces, a little proud of it
  round(RIM, 0, 0, 0, R, T);
  round(FACE, FX, 0, 0, R - 1.3, 0.5);
  round(FACE, -FX, 0, 0, R - 1.3, 0.5);
  for (const s of [-1, 1]) {
    // whipped-cream eyes with blueberry pupils looking slightly down at the city, a highlight on each
    round('white', FX + 0.5, 5.5, s * 6, 3.4, 0.9);
    round('mediumLilac', FX + 1.0, 4.8, s * 5.6, 1.9, 1.1);
    round('white', FX + 1.4, 5.6, s * 5.0, 0.5, 0.4);
    // chocolate-chip brows, tilted up toward the middle (a mean look)
    box('reddishBrown', FX + 0.6, 10, s * 6.2, 0.8, 1.3, 4.6, s * 0.35);
    // banana-slice cheeks
    round('brickYellow', FX + 0.45, -2.2, s * 11, 2.3, 0.7);
    round('tan', FX + 0.75, -2.2, s * 11, 0.9, 0.4);
  }
  // strawberry nose, with its leaves
  round('brightRed', FX + 0.7, 0.5, 0, 2.4, 1.2);
  box('brightGreen', FX + 0.6, 2.9, 0, 0.6, 0.7, 2.6);
  // bacon smile: an arc of rashers, red with a fat stripe down the middle
  const MOUTH_C = 1, MOUTH_R = 9.5, RASHERS = 7;
  for (let n = 0; n < RASHERS; n++) {
    const a = -Math.PI * (0.18 + 0.64 * (n + 0.5) / RASHERS);
    const y = MOUTH_C + Math.sin(a) * MOUTH_R, z = Math.cos(a) * MOUTH_R;
    const len = (2 * Math.PI * MOUTH_R * 0.64) / RASHERS + 0.4;
    const rx = -(a + Math.PI / 2);   // lays the rasher's length (its z) along the arc
    box(n % 2 ? 'darkRed' : 'brightRed', FX + 0.5, y, z, 0.8, 2.6, len, rx);
    box(FAT, FX + 0.95, y, z, 0.3, 0.7, len, rx);
  }
  // a pat of butter on top, a pool of syrup round it and drips down the face (and one down the back)
  box('brightYellow', 0.4, R + 1.2, -1, 6, 2.4, 6.5, 0, 0.06);
  box(SYRUP, 0, R + 0.2, 0, T + 1.2, 0.6, 9);
  for (const [z, len] of [[-5, 7], [-1.5, 4], [3, 9.5], [7, 5]]) {
    const top = Math.sqrt(Math.max(0, (R - 0.5) ** 2 - z * z));
    box(SYRUP, FX + 0.35, top - len / 2 + 0.6, z, 0.5, len, 1.6);
    box(SYRUP, FX + 0.35, top - len - 0.2, z, 0.6, 1.4, 2.2);   // the drop at the end
  }
  box(SYRUP, -FX - 0.35, R - 4, 2, 0.5, 8, 1.6);

  // dynamic boxes first: per leg thigh, shin, shoe, sole; per arm upper, fore, glove; then the fork (handle and 4
  // tines, on the right glove); then the static boxes
  const LEG = 4, ARM = 3, ARM0 = 2 * LEG, FORK0 = ARM0 + 2 * ARM, FORK_N = 6, DYN = FORK0 + FORK_N;
  const roundMesh = new THREE.InstancedMesh(cylGeo, mat, rounds.length);
  roundMesh.name = 'pancake:round';
  const boxMesh = new THREE.InstancedMesh(boxGeo, mat, DYN + boxes.length);
  boxMesh.name = 'pancake:box';
  for (const mesh of [roundMesh, boxMesh]) {
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.castShadow = true; mesh.receiveShadow = true;
  }
  for (let i = 0; i < rounds.length; i++) roundMesh.setColorAt(i, col(rounds[i].color));
  for (let l = 0; l < 2; l++) {
    boxMesh.setColorAt(l * LEG, col(LIMB)); boxMesh.setColorAt(l * LEG + 1, col(LIMB));
    boxMesh.setColorAt(l * LEG + 2, col('brightRed')); boxMesh.setColorAt(l * LEG + 3, col('white'));
    boxMesh.setColorAt(ARM0 + l * ARM, col(LIMB)); boxMesh.setColorAt(ARM0 + l * ARM + 1, col(LIMB)); boxMesh.setColorAt(ARM0 + l * ARM + 2, col('white'));
  }
  for (let i = 0; i < FORK_N; i++) boxMesh.setColorAt(FORK0 + i, col('lightStoneGrey'));
  for (let i = 0; i < boxes.length; i++) boxMesh.setColorAt(DYN + i, col(boxes[i].color));
  roundMesh.instanceColor.needsUpdate = true; boxMesh.instanceColor.needsUpdate = true;
  group.add(roundMesh, boxMesh);

  const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _d = new THREE.Vector3(), _n = new THREE.Vector3(), _k = new THREE.Vector3();
  const UP = new THREE.Vector3(0, 1, 0);
  const _rot = new THREE.Quaternion(), _knee = new THREE.Vector3(), _elbow = new THREE.Vector3(), _o = new THREE.Vector3();

  /** A box from `a` to `b` (its +Y laid along the bone), `w` x `d` thick. */
  function bone(i, a, b, w, d, extra = 0.8) {
    _d.subVectors(b, a);
    const len = _d.length() || 1e-3;
    _q.setFromUnitVectors(UP, _d.multiplyScalar(1 / len));
    _p.addVectors(a, b).multiplyScalar(0.5);
    boxMesh.setMatrixAt(i, _m.compose(_p, _q, _s.set(w, len + extra, d)));
  }

  /** Knee (or elbow) of a two-bone limb from `a` to `b`, bent toward `hint`: written into `out`. */
  function joint(out, a, b, bone1, hint) {
    _d.subVectors(b, a);
    const dist = Math.min(2 * bone1 - 0.05, Math.max(1, _d.length()));
    _d.normalize();
    b.copy(a).addScaledVector(_d, dist);
    _n.copy(hint).addScaledVector(_d, -hint.dot(_d));
    if (_n.lengthSq() < 1e-6) _n.set(0, 0, 1); else _n.normalize();
    return out.copy(_n.multiplyScalar(Math.sqrt(Math.max(0, bone1 * bone1 - dist * dist / 4)))).addScaledVector(_d, dist / 2).add(a);
  }

  /** `p`: the pancake record; `time`: presentation clock; `groundAt(x, z)`: terrain height. */
  function update(p, time, groundAt) {
    const gy = groundAt(p.x, p.z);
    const pose = pPose(p);
    group.position.set(p.x, gy - pose.sink, p.z);
    group.rotation.y = -p.heading;
    group.visible = true;
    const ch = Math.cos(p.heading), sh = Math.sin(p.heading);
    const walking = p.phase === 'walk';
    const ph = walking ? pStepPhase(p) : 0;
    const planted = pSideOf(p.steps), swing = -planted;

    // the disc: up at its centre, tipped back by pose.tilt, waddling side to side as it walks, squashed on landing
    const bob = walking ? -0.9 * Math.cos(2 * Math.PI * ph) : 0;
    const roll = walking ? 0.07 * planted * Math.sin(Math.PI * ph) : Math.sin(time * 0.8) * 0.01;
    const lean = walking ? -0.05 : 0;
    _q.setFromEuler(_e.set(roll, 0, pose.tilt + lean, 'ZXY'));
    _discM.compose(_p.set(0, pose.cy + bob, 0), _q, _s.set(pose.squash, 1 + (1 - pose.squash) * 0.25, 1 + (1 - pose.squash) * 0.25));
    for (let i = 0; i < rounds.length; i++) roundMesh.setMatrixAt(i, _m.multiplyMatrices(_discM, rounds[i].m));
    for (let i = 0; i < boxes.length; i++) boxMesh.setMatrixAt(DYN + i, _m.multiplyMatrices(_discM, boxes[i].m));
    _rot.setFromRotationMatrix(_t.extractRotation(_discM));
    const fwd = _k.set(1, 0, 0).applyQuaternion(_rot);   // the face normal: knees bend this way

    // legs: two-bone IK from the hip (on the disc's lower rim) to the ankle
    for (let l = 0; l < 2; l++) {
      const side = l === 0 ? 1 : -1, o = l * LEG;
      _a.set(0, -P_HIP_DOWN, side * P_FOOT_LATERAL).applyMatrix4(_discM);
      let fx, fy, fz, lift = 0;
      if (walking || p.phase === 'crouch') {
        const f = side > 0 ? p.footR : p.footL;
        let wx = f[0], wz = f[1];
        if (walking && side === swing) {
          const to = pFootPlant(p, side, p.steps + 1);
          const e = ph * ph * (3 - 2 * ph);
          wx += (to[0] - wx) * e; wz += (to[1] - wz) * e;
          lift = Math.sin(Math.PI * ph) * FOOT_LIFT;
        }
        const dx = wx - p.x, dz = wz - p.z;
        fx = dx * ch + dz * sh; fz = -dx * sh + dz * ch; fy = groundAt(wx, wz) - gy + lift;
      } else {
        // in the air, landing or lying down: the legs hang (or stick out) straight from the hips, knees a little bent
        _b.set(0.8, -P_HIP_DOWN - 2 * P_BONE * 0.9, side * (P_FOOT_LATERAL + 1)).applyMatrix4(_discM);
        fx = _b.x; fy = Math.max(_b.y, p.phase === 'drop' ? -1e9 : 0.6) - ANKLE_Y; fz = _b.z;
        if (p.phase === 'flat' || p.phase === 'sink') { fy = 0.6 - ANKLE_Y + 2.2; }
        // kick while airborne
        if (p.phase === 'jump' || p.phase === 'drop') fx += Math.sin(time * 9 + l * Math.PI) * 1.6;
      }
      _b.set(fx, fy + ANKLE_Y, fz);
      const knee = joint(_knee, _a, _b, P_BONE, fwd);
      bone(o, _a, knee, 3.2, 3.2, 1.2);
      bone(o + 1, knee, _b, 2.8, 2.8, 1);
      // sneaker and its sole: pitched with the stride on the ground, else held square to the disc (toes up when
      // it lies on its back)
      if (walking || p.phase === 'crouch') _q.setFromEuler(_e.set(0, 0, lift > 0 ? -0.3 * Math.sin(Math.PI * ph) : 0));
      else _q.copy(_rot);
      boxMesh.setMatrixAt(o + 2, _m.compose(_o.set(1.4, -0.4, 0).applyQuaternion(_q).add(_b), _q, _s.set(6.4, 2.4, 3.8)));
      boxMesh.setMatrixAt(o + 3, _m.compose(_o.set(1.4, -1.3, 0).applyQuaternion(_q).add(_b), _q, _s.set(6.8, 0.8, 4)));
    }

    // arms: from the rim at the sides, swinging against the legs while it walks, up in the air when it jumps, flung
    // out when it lies flat
    for (let l = 0; l < 2; l++) {
      const side = l === 0 ? 1 : -1, o = ARM0 + l * ARM;
      _a.set(0, SHOULDER_Y, side * SHOULDER_Z).applyMatrix4(_discM);
      let hand;
      if (walking || p.phase === 'crouch') {
        const sw = walking ? Math.sin(Math.PI * (p.walked / P_STEP_LEN)) * side * 0.6 : 0;
        const down = p.phase === 'crouch' ? 0.4 : 0;
        hand = _b.set(Math.sin(sw) * 9 + 3, SHOULDER_Y - 7.5 - down * 2, side * (SHOULDER_Z + 4.5)).applyMatrix4(_discM);
      } else if (p.phase === 'jump' || p.phase === 'drop') {
        hand = _b.set(2 + Math.sin(time * 7 + l) * 1.5, SHOULDER_Y + 9, side * (SHOULDER_Z + 5)).applyMatrix4(_discM);
      } else {
        hand = _b.set(0, SHOULDER_Y + 2, side * (SHOULDER_Z + 11)).applyMatrix4(_discM);
        hand.y = Math.max(hand.y, 1.5);
      }
      const elbow = joint(_elbow, _a, hand, (ARM_UP + ARM_LOW) / 2, _n.set(-fwd.x, -fwd.y - 0.3, -fwd.z));
      bone(o, _a, elbow, 2.2, 2.2, 0.8);
      bone(o + 1, elbow, hand, 2, 2, 0.6);
      boxMesh.setMatrixAt(o + 2, _m.compose(hand, _rot, _s.set(3.4, 3.4, 3.4)));
      if (side > 0) {
        // the fork, held upright in the right glove, tines up
        const up = _d.set(0, 1, 0).applyQuaternion(_rot);
        const base = _a.copy(hand).addScaledVector(up, 4.5);
        boxMesh.setMatrixAt(FORK0, _m.compose(base, _rot, _s.set(0.8, 11, 0.8)));
        const neck = _n.copy(hand).addScaledVector(up, 10.5);
        boxMesh.setMatrixAt(FORK0 + 1, _m.compose(neck, _rot, _s.set(0.8, 1, 3.6)));
        for (let k = 0; k < 4; k++) {
          _p.copy(hand).addScaledVector(up, 12.8).add(_o.set(0, 0, (k - 1.5) * 1.05).applyQuaternion(_rot));
          boxMesh.setMatrixAt(FORK0 + 2 + k, _m.compose(_p, _rot, _s.set(0.5, 3.8, 0.45)));
        }
      }
    }
    roundMesh.instanceMatrix.needsUpdate = true;
    boxMesh.instanceMatrix.needsUpdate = true;
  }

  function dispose() {
    group.remove(roundMesh, boxMesh);
    roundMesh.dispose(); boxMesh.dispose();
    boxGeo.dispose(); cylGeo.dispose();
  }

  return { group, update, dispose };
}
