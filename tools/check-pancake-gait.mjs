#!/usr/bin/env node
// Pancake monster gait regression: runs src/disasters/pancakeGait.js in Node (no browser, no dev server) through
// a whole rampage (drop, walk, crouch, jump, flat, sink) and prints one line per check.
//   node tools/check-pancake-gait.mjs        exit code 1 if any check fails
import {
  pPose, pFootPlant, pSideOf, pStepPhase, P_DISC_R, P_DISC_T, P_DISC_Y, P_HIP_DOWN, P_BONE, P_STEP_LEN,
  P_DROP_SEC, P_DROP_H, P_CROUCH_SEC, P_JUMP_SEC, P_FLAT_SEC, P_SINK_SEC, P_FLAT_Y,
} from '../src/disasters/pancakeGait.js';

let pass = 0, fail = 0;
function check(name, ok, detail = '') {
  if (ok) pass++; else fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? `  (${detail})` : ''}`);
}
const finitePose = (o) => Object.values(o).every(Number.isFinite);
// lowest point of the disc above the ground: centre minus the half-extent of a tilted disc along Y
const lowest = (o) => o.cy - o.sink - (P_DISC_R * Math.cos(o.tilt) + (P_DISC_T / 2) * Math.sin(o.tilt) * o.squash);

const DT = 1 / 60;
const rec = { x: 0, z: 0, heading: 0.3, age: 0, phaseT: 0, walked: 0, steps: 0, phase: 'drop', jumpT: 0 };
const frames = [];
function run(phase, sec, step) {
  rec.phase = phase; rec.phaseT = 0;
  const n = Math.round(sec / DT);
  for (let i = 0; i <= n; i++) {
    step?.(i * DT);
    frames.push({ phase, pose: pPose(rec) });
    if (i < n) { rec.age += DT; rec.phaseT += DT; }
  }
}
rec.age = 0; run('drop', P_DROP_SEC);
run('walk', 3, () => { rec.walked += 5.5 * DT; if (rec.walked >= (rec.steps + 1) * P_STEP_LEN) rec.steps++; });
run('crouch', P_CROUCH_SEC);
run('jump', P_JUMP_SEC, (t) => { rec.jumpT = t / P_JUMP_SEC; });
run('flat', P_FLAT_SEC);
run('sink', P_SINK_SEC);

check('every pose in a whole rampage is finite (no NaN reaches the rig)', frames.every((f) => finitePose(f.pose)), `${frames.length} frames`);
const d0 = pPose({ phase: 'drop', age: 0 });
check('it drops from high in the sky', d0.cy > P_DROP_H, `cy ${d0.cy.toFixed(0)} m`);
const dEnd = pPose({ phase: 'drop', age: P_DROP_SEC });
const w = pPose({ phase: 'walk' });
check('the drop ends standing upright on its feet, where walking starts', Math.abs(dEnd.cy - w.cy) < 1e-6 && Math.abs(dEnd.tilt % (2 * Math.PI)) < 1e-6 && w.tilt === 0);
check('standing, the hips are a leg length or less above the ground (feet can reach it)',
  P_DISC_Y - P_HIP_DOWN <= 2 * P_BONE + 0.01 && P_DISC_Y - P_HIP_DOWN > P_BONE, `hips ${(P_DISC_Y - P_HIP_DOWN).toFixed(1)} m, legs ${(2 * P_BONE).toFixed(1)} m`);
check('standing, the disc clears the ground', lowest(w) > 5, `bottom ${lowest(w).toFixed(1)} m`);
let worstJump = Infinity;
for (const f of frames) if (f.phase === 'jump') worstJump = Math.min(worstJump, lowest(f.pose));
check('in the air the disc never cuts into the ground', worstJump > -0.5, `lowest ${worstJump.toFixed(2)} m`);
const jEnd = pPose({ phase: 'jump', jumpT: 1 }), f0 = pPose({ phase: 'flat', phaseT: 0 });
check('the jump lands exactly where lying flat starts (face up, on the ground)',
  Math.abs(jEnd.cy - f0.cy) < 1e-6 && Math.abs(jEnd.tilt - f0.tilt) < 1e-6 && Math.abs(f0.tilt - Math.PI / 2) < 1e-9 && f0.cy === P_FLAT_Y);
const cEnd = pPose({ phase: 'crouch', phaseT: P_CROUCH_SEC }), j0 = pPose({ phase: 'jump', jumpT: 0 });
check('the crouch flows into the jump (knees bent, then straighten)', cEnd.crouch === 1 && j0.crouch === 1);
check('the landing splats it and the wobble settles', f0.squash < 0.6 && Math.abs(pPose({ phase: 'flat', phaseT: P_FLAT_SEC }).squash - 1) < 0.01);
const s1 = pPose({ phase: 'sink', phaseT: P_SINK_SEC });
check('at the end of the sink it is all under the ground', s1.cy - s1.sink + P_DISC_T / 2 < 0, `top ${(s1.cy - s1.sink + P_DISC_T / 2).toFixed(1)} m`);
let jumpMax = 0; for (const f of frames) if (f.phase === 'jump') jumpMax = Math.max(jumpMax, f.pose.cy);
check('the leap goes well above the city', jumpMax > P_DISC_Y + 20, `top ${jumpMax.toFixed(0)} m`);

// feet
const p = { x: 10, z: -4, heading: 1.1, walked: 0, steps: 0 };
const a = pFootPlant(p, 1, 0), b = pFootPlant(p, -1, 0);
check('the two feet land either side of the path', Math.abs(Math.hypot(a[0] - b[0], a[1] - b[1]) - 11) < 1e-9);
const n1 = pFootPlant(p, 1, 1);
check('one footfall is a step length further on', Math.abs(Math.hypot(n1[0] - a[0], n1[1] - a[1]) - P_STEP_LEN) < 1e-9);
check('feet take turns', pSideOf(0) === 1 && pSideOf(1) === -1 && pSideOf(2) === 1);
check('step phase stays in 0..1', [0, 3, 9, 9.01, 50].every((wk) => { const ph = pStepPhase({ walked: wk, steps: Math.floor(wk / P_STEP_LEN) }); return ph >= 0 && ph <= 1; }));
check('a bad record still gives a finite pose', finitePose(pPose({ phase: 'flat', phaseT: undefined })) && finitePose(pPose({ phase: 'jump' })) && finitePose(pPose({})));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
