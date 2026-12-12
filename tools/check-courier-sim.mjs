#!/usr/bin/env node
// Courier movement regression: runs src/courier/sim.js and src/courier/deliveries.js in Node (no browser, no dev
// server) against small hand-built worlds and prints one line per check.
//   node tools/check-courier-sim.mjs        exit code 1 if any check fails
import { CollisionWorld, createPlayer, stepPlayer, aimGrapple, solidBoxes, FIXED_DT, TUNING, cameraRig, placeCamera } from '../src/courier/sim.js';
import { findRoofs, pickTarget, Shift, SHIFT } from '../src/courier/deliveries.js';

let pass = 0, fail = 0;
function check(name, ok, detail = '') {
  if (ok) pass++; else fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? `  (${detail})` : ''}`);
}
const near = (a, b, eps) => Math.abs(a - b) <= eps;

function input(over = {}) {
  return { moveX: 0, moveZ: 0, jumpPressed: false, grappleHeld: false, grapplePressed: false,
    aimOrigin: { x: 0, y: 0, z: 0 }, aimDir: { x: 0, y: 0, z: -1 }, ...over };
}
function run(p, w, seconds, inp, each) {
  const n = Math.round(seconds / FIXED_DT);
  for (let i = 0; i < n; i++) {
    const t = i * FIXED_DT;
    stepPlayer(p, typeof inp === 'function' ? inp(t) : inp, FIXED_DT, w);
    each?.(t);
  }
}
const flat = () => new CollisionWorld({ groundAt: () => 0 });
const block = (w, minX, minZ, maxX, maxZ, h, owner = 0, minY = 0) => w.add({ minX, minY, minZ, maxX, maxY: h, maxZ }, owner);
const aimAt = (o, t) => { const l = Math.hypot(t.x - o.x, t.y - o.y, t.z - o.z); return { x: (t.x - o.x) / l, y: (t.y - o.y) / l, z: (t.z - o.z) / l }; };

// --- movement -----------------------------------------------------------------------------------------------
{
  const w = flat(); block(w, -10, -10, 10, 10, 20);
  const p = createPlayer(0, 20.5, 0);
  run(p, w, 1, input());
  check('stands still on a roof', p.grounded && near(p.y, 20, 1e-5) && Math.abs(p.vy) < 1, `y=${p.y.toFixed(4)}`);
}
{
  const w = flat(); block(w, -10, -10, 10, 10, 20);
  const p = createPlayer(0, 20, 0); run(p, w, 0.2, input());
  let peak = 0;
  run(p, w, 1.2, (t) => input({ jumpPressed: t === 0 }), () => (peak = Math.max(peak, p.y - 20)));
  check('jumps about 1.6 m', peak > 1.45 && peak < 1.8 && p.grounded, `peak=${peak.toFixed(2)}`);
}
{
  const w = flat(); block(w, -30, -5, 0, 5, 20, 0); block(w, 4, -5, 30, 5, 20, 1);
  const p = createPlayer(-25, 20, 0); let jumped = false;
  run(p, w, 4, () => { const j = !jumped && p.x > -0.8 && p.grounded; if (j) jumped = true; return input({ moveX: 1, jumpPressed: j }); });
  check('running jump clears a 4 m alley', jumped && p.x > 5 && near(p.y, 20, 1e-3), `x=${p.x.toFixed(1)} y=${p.y.toFixed(2)}`);
}
{
  const w = flat(); block(w, -10, -10, 10, 10, 20); w.add({ minX: 2, minY: 20, minZ: -10, maxX: 10, maxY: 20.4, maxZ: 10 }, 0);
  const p = createPlayer(-5, 20, 0); run(p, w, 1.5, input({ moveX: 1 }));
  check('steps up a curb', p.x > 3 && near(p.y, 20.4, 1e-3), `y=${p.y.toFixed(3)}`);
}
{
  const w = flat(); block(w, -10, -10, 10, 10, 20); w.add({ minX: 2, minY: 20, minZ: -3, maxX: 6, maxY: 21.4, maxZ: 3 }, 0);
  const p = createPlayer(-3, 20, 0); const ev = []; let top = 0;
  run(p, w, 1.2, input({ moveX: 1 }), () => { ev.push(...p.events); if (p.grounded) top = Math.max(top, p.y); });
  check('mantles a chest-high ledge', ev.includes('mantle') && near(top, 21.4, 0.01), `top=${top.toFixed(2)}`);
}
{
  const w = flat(); block(w, -10, -10, 10, 10, 20); block(w, 2, -10, 10, 10, 30, 1);
  const p = createPlayer(-3, 20, 0); run(p, w, 1.5, input({ moveX: 1 }));
  check('no mantle up a tall wall', near(p.y, 20, 1e-3) && p.x <= 2 - TUNING.radius + 1e-6, `x=${p.x.toFixed(3)}`);
}
{
  const w = flat(); block(w, -40, -10, 0, 10, 20, 0); block(w, -40, 10, 60, 14, 40, 1); block(w, 15, -10, 60, 10, 20, 2);
  const p = createPlayer(-20, 20, 7); let jumped = false, wr = 0, start = NaN, rise = 0; const ev = [];
  run(p, w, 4.5, () => { const j = !jumped && p.x > -1.5 && p.grounded; if (j) jumped = true; return input({ moveX: 0.95, moveZ: 0.3, jumpPressed: j }); },
    () => { ev.push(...p.events); if (p.wallRun) { wr += FIXED_DT; if (Number.isNaN(start)) start = p.y; rise = Math.max(rise, p.y - start); } });
  check('wall run carries across a 15 m gap', ev.includes('wallrun') && wr > 0.8 && p.x > 20 && near(p.y, 20, 1e-3), `run=${wr.toFixed(2)}s x=${p.x.toFixed(1)}`);
  check('wall runs never gain height', !Number.isNaN(start) && rise < 1e-6, `rise=${rise}`);
}
{
  const w = flat(); block(w, -40, -10, 60, 10, 20, 0); block(w, -40, 10, 60, 14, 40, 1);
  const p = createPlayer(-20, 30, 10 - TUNING.radius - 0.05); p.vx = 10; p.vz = 1;
  let jumped = false, jy = 0, apex = 0, out = 0;
  run(p, w, 0.8, () => { const j = !jumped && p.wallRun; if (j) jumped = true; return input({ moveX: 1, moveZ: jumped ? 0 : 0.3, jumpPressed: j }); },
    () => { if (p.events.includes('walljump')) { jy = apex = p.y; out = -p.vz; } if (jy) apex = Math.max(apex, p.y); });
  check('wall jump goes sideways with a small hop', jumped && out > 7 && apex - jy < 0.6 && p.vx > 8, `out=${out.toFixed(1)} hop=${(apex - jy).toFixed(2)}`);
}
{
  const w = flat(); block(w, -40, -14, 60, -2, 60, 0); block(w, -40, 2, 60, 14, 60, 1);
  const p = createPlayer(-20, 30, 1); p.vx = 10; p.vz = 4; const y0 = p.y; let maxY = y0, toward = 1, wj = 0;
  run(p, w, 3, () => { const j = p.wallContactAge < 0.05; if (j) toward = Math.sign(p.wallNz) || toward; return input({ moveX: 0.8, moveZ: 0.6 * toward, jumpPressed: j }); },
    () => { maxY = Math.max(maxY, p.y); if (p.events.includes('walljump')) wj++; });
  check("can't climb an alley by wall jumps", wj >= 3 && maxY - y0 < 0.6, `jumps=${wj} rise=${(maxY - y0).toFixed(2)}`);
}
{
  const w = flat(); block(w, -10, -10, 10, 10, 20, 0); const tower = block(w, 30, -5, 40, 5, 60, 1);
  const p = createPlayer(0, 20, 0); run(p, w, 0.1, input());
  const aimOrigin = { x: -4, y: 23, z: 0 }, aimDir = aimAt(aimOrigin, { x: 30, y: 45, z: 0 });
  const hit = aimGrapple(w, p, input({ aimOrigin, aimDir }));
  let over = 0;
  run(p, w, 2, (t) => input({ aimOrigin, aimDir, grappleHeld: true, grapplePressed: t === 0 }), () => {
    if (p.grapple) over = Math.max(over, Math.hypot(p.grapple.x - p.x, p.grapple.y - (p.y + TUNING.ropeAttach), p.grapple.z - p.z) - p.grapple.len);
  });
  check('grapple hooks where aimed and holds the line', hit?.box === tower && p.grapple && over < 0.05 && p.x > 15 && p.y > 22, `x=${p.x.toFixed(1)} over=${over.toFixed(3)}`);
}
{
  const w = flat(); block(w, -10, -10, 10, 10, 20, 0); block(w, 24, -10, 40, 10, 30, 1);
  const p = createPlayer(0, 20, 0); run(p, w, 0.1, input());
  const aimOrigin = { x: -5, y: 22.5, z: 0 }, aimDir = aimAt(aimOrigin, { x: 24, y: 26, z: 0 });
  const hit = aimGrapple(w, p, input({ aimOrigin, aimDir })); const ev = [];
  run(p, w, 3, (t) => input({ aimOrigin, aimDir, grappleHeld: p.grapple !== null || t === 0, grapplePressed: t === 0 }), () => ev.push(...p.events));
  check('ledge assist: grapple below an edge pulls you onto the roof', near(hit.y, 30 + TUNING.ledgeLip, 1e-5) && ev.includes('mantle') && near(p.y, 30, 0.02) && p.x > 24, `y=${p.y.toFixed(2)}`);
}
{
  // a tower with a 1 m parapet round its roof, hooked from the street with the line held the whole time
  const w = flat(); block(w, 20, -10, 40, 10, 30, 1);
  w.add({ minX: 20, minY: 30, minZ: -10, maxX: 21, maxY: 31, maxZ: 10 }, 1);
  const p = createPlayer(0, 0, 0); run(p, w, 0.1, input());
  const aimOrigin = { x: -4, y: 2.2, z: 0 }, aimDir = aimAt(aimOrigin, { x: 20, y: 28.5, z: 0 });
  const ev = [];
  run(p, w, 5, (t) => input({ aimOrigin, aimDir, grappleHeld: true, grapplePressed: t === 0 }), () => ev.push(...p.events));
  check('holding the line over a parapet ends on the roof, not hanging under it', ev.includes('mantle') && p.grounded && near(p.y, 30, 0.02) && p.x > 21, `x=${p.x.toFixed(2)} y=${p.y.toFixed(2)}`);
}
{
  const w = flat(); block(w, -10, -10, 10, 10, 20, 0); block(w, 200, -5, 210, 5, 60, 1);
  const p = createPlayer(0, 20, 0);
  check('grapple ignores targets out of range', aimGrapple(w, p, input({ aimOrigin: { x: -4, y: 22, z: 0 }, aimDir: { x: 1, y: 0.05, z: 0 } })) === null);
}
{
  const w = flat(); block(w, -50, -10, 50, 10, 20, 0); w.add({ minX: 10, minY: 20, minZ: -10, maxX: 10.3, maxY: 40, maxZ: 10 }, 0);
  const p = createPlayer(0, 21, 0); p.vx = 34; run(p, w, 0.5, input());
  check('no tunnelling through a thin wall at full speed', p.x < 10, `x=${p.x.toFixed(2)}`);
}

// --- terrain ------------------------------------------------------------------------------------------------
{
  const w = new CollisionWorld({ groundAt: (x) => 3 + Math.floor(Math.max(0, x) / 2) * 0.32 }); // 0.32 m plates every 2 m
  const p = createPlayer(-5, 6, 0); run(p, w, 0.6, input());
  const y0 = p.y; run(p, w, 2, input({ moveX: 1 }));
  check('runs up stepped terrain', p.x > 10 && p.grounded && near(p.y, 3 + Math.floor(p.x / 2) * 0.32, 0.33), `landed=${y0.toFixed(2)} x=${p.x.toFixed(1)} y=${p.y.toFixed(2)}`);
  let airborne = 0;
  run(p, w, 1.5, input({ moveX: -1 }), () => { if (!p.grounded) airborne++; });
  check('runs down stepped terrain without hopping', airborne <= 2 && p.x < 2, `air frames=${airborne} x=${p.x.toFixed(1)}`);
}
{
  const w = new CollisionWorld({ groundAt: (x) => (x > 2 ? 6 : 0) }); // a 6 m terrain cliff
  const p = createPlayer(-3, 0, 0); run(p, w, 1.5, input({ moveX: 1 }));
  check('a terrain cliff blocks like a wall', p.x < 2 && near(p.y, 0, 1e-3), `x=${p.x.toFixed(2)} y=${p.y.toFixed(2)}`);
}
{
  const w = new CollisionWorld({ groundAt: () => 2.5 });
  const p = createPlayer(0, 30, 0); run(p, w, 3, input());
  check('falls to the terrain and stands on it', p.grounded && near(p.y, 2.5, 1e-6), `y=${p.y}`);
}

// --- collision boxes from building parts, rooftops, shifts ----------------------------------------------------
{
  const parts = [
    { min: [0, 0, 0], max: [6.5, 15, 6.5], liner: false },          // body
    { min: [0.1, 0.1, 0.1], max: [6.4, 14.9, 6.4], liner: true },   // liner
    { min: [-0.05, 3, 1], max: [6.55, 3.15, 5.5], liner: false },   // trim band (0.15 thick)
    { min: [1, 4, -0.1], max: [2.2, 5.2, 0.05], liner: false },     // window frame
    { min: [1, 5, 1], max: [3, 7, 3], liner: false },               // inside the body
    { min: [0, 15, 0], max: [6.55, 15.35, 6.55], liner: false },    // roof slab
    { min: [2, 15.35, 2], max: [3.4, 16.05, 2.85], liner: false },  // small rooftop box: 1.4 x 0.85, kept
  ];
  const s = solidBoxes(parts);
  check('solid boxes keep body, roof slab and rooftop box only', s.length === 3, `kept=${s.length}`);
}
{
  const w = flat();
  const own = new Map();
  const add = (owner, ...b) => { own.set(owner, b.map((x) => w.add(x, owner))); };
  add('a', { minX: 0, minY: 0, minZ: 0, maxX: 8, maxY: 20, maxZ: 8 });
  add('b', { minX: 100, minY: 0, minZ: 0, maxX: 108, maxY: 12, maxZ: 8 }, { minX: 103, minY: 12, minZ: 3, maxX: 105, maxY: 14, maxZ: 5 }); // hut on centre
  add('c', { minX: 200, minY: 0, minZ: 0, maxX: 203, maxY: 30, maxZ: 3 }); // too narrow
  const roofs = findRoofs(w, own);
  check('rooftops: clear centres only, one per building', roofs.length === 1 && roofs[0].owner === 'a' && roofs[0].y === 20, JSON.stringify(roofs.map((r) => r.owner)));
  let seed = 7; const rng = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const roofs2 = [{ owner: 'x', x: 0, y: 10, z: 0 }, { owner: 'y', x: 150, y: 20, z: 0 }, { owner: 'z', x: 5000, y: 20, z: 0 }];
  const t = pickTarget(roofs2, 0, 0, rng, 'x');
  check('picks a drop in range and not your own roof', t && t.owner === 'y' && t.timeLimit === Math.round(SHIFT.baseTime + 150 * SHIFT.timePerMetre), JSON.stringify(t));
  const sh = new Shift(2); sh.setTarget({ ...t });
  const p = createPlayer(150, 20, 0); p.grounded = true;
  const ev1 = sh.update(0.1, p);
  sh.setTarget({ ...t, timeLimit: 0.05 }); p.x = 0;
  const late = sh.update(0.1, p); p.x = 150;
  const ev2 = sh.update(0.1, p);
  check('shift pays on time, flags late, finishes', ev1 === 'delivered' && late === 'late' && ev2 === 'done' && sh.results[0].onTime && !sh.results[1].onTime && sh.pay === sh.results[0].pay + SHIFT.latePay,
    `${ev1}/${late}/${ev2} pay=${sh.pay}`);
}

// --- camera ---------------------------------------------------------------------------------------------------
{
  // the camera must never sit inside a building (the inside of a body is drawn as a dark block over the screen)
  const inside = (w, c) => w.boxes.some((b) => b && c.x > b.minX && c.x < b.maxX && c.y > b.minY && c.y < b.maxY && c.z > b.minZ && c.z < b.maxZ);
  const sweep = (w, foot) => {
    let bad = 0, n = 0;
    for (let yi = 0; yi < 24; yi++) for (const pitch of [-0.6, -0.2, 0.3, 0.9]) for (const want of [2.6, 5.2, 9]) {
      const rig = cameraRig(w, foot, (yi / 24) * Math.PI * 2, pitch, want);
      for (const d of [rig.reach, want]) { n++; if (inside(w, placeCamera(w, rig, Math.min(d, rig.reach)))) bad++; }
    }
    return { bad, n };
  };
  {
    // wall running: the courier's side is 0.32 m from a tall wall, so the old shoulder offset put the pivot in it
    const w = flat(); block(w, -12, -20, -0.32, 20, 40);
    const r = sweep(w, { x: 0, y: 6, z: 0 });
    check('camera stays out of a wall the courier is running along', r.bad === 0, `${r.bad}/${r.n} inside`);
  }
  {
    // a narrow alley between two towers, and a corner
    const w = flat(); block(w, -12, -20, -0.6, 20, 40); block(w, 0.6, -20, 12, 20, 40); block(w, -12, 1.2, 12, 8, 40);
    const r = sweep(w, { x: 0, y: 0, z: 0 });
    check('camera stays out of buildings in a narrow alley corner', r.bad === 0, `${r.bad}/${r.n} inside`);
  }
  {
    // under an overhang, looking up: lifting the camera off the ground must not push it into the slab above
    const w = flat(); block(w, -10, -10, 10, 10, 6, 0, 2.2);
    const r = sweep(w, { x: 0, y: 0, z: 0 });
    check('camera stays out of an overhang the courier stands under', r.bad === 0, `${r.bad}/${r.n} inside`);
  }
}

console.log(`\ncheck-courier-sim: ${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
