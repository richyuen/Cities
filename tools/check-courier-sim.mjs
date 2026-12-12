#!/usr/bin/env node
// Courier movement regression: runs src/courier/sim.js and src/courier/deliveries.js in Node (no browser, no dev
// server) against small hand-built worlds and prints one line per check.
//   node tools/check-courier-sim.mjs        exit code 1 if any check fails
import { CollisionWorld, createPlayer, stepPlayer, aimGrapple, solidBoxes, FIXED_DT, TUNING, cameraRig, placeCamera } from '../src/courier/sim.js';
import { findRoofs, pickTarget, Shift, SHIFT } from '../src/courier/deliveries.js';
import * as THREE from 'three';
import { BuildingBatcher } from '../src/buildings/batching.js';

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
  const p = createPlayer(-3, 20, 0); const ev = []; let top = 0;
  run(p, w, 2.5, input({ moveX: 1 }), () => { ev.push(...p.events); if (p.grounded) top = Math.max(top, p.y); });
  check('runs straight up a tall wall and over onto its roof', ev.includes('wallclimb') && near(top, 30, 0.01),
    `top=${top.toFixed(2)} events=${[...new Set(ev)].join(',')}`);
}
{
  // a wall with a slab sticking out above: the climb stops under the overhang instead of sticking there
  const w = flat(); block(w, 2, -10, 10, 10, 30, 1); block(w, 0, -10, 10, 10, 9, 2, 8);
  const p = createPlayer(-3, 0, 0); let stuck = 0;
  run(p, w, 3, input({ moveX: 1 }), () => { if (p.wallClimb && p.y > 6.3) stuck++; });
  check('a wall climb stops under an overhang', stuck < 30 && !p.wallClimb, `y=${p.y.toFixed(2)}`);
}
{
  // forgiving grabs: in the air, steering toward a wall 0.7 m away pulls you onto it and you climb
  const w = flat(); block(w, 2, -10, 10, 10, 30, 1);
  const p = createPlayer(2 - TUNING.radius - 0.7, 3, 0); p.vy = 2; const ev = [];
  run(p, w, 0.4, input({ moveX: 1 }), () => ev.push(...p.events));
  check('steering at a nearby wall in the air grabs it', ev.includes('wallclimb') && p.y > 4, `y=${p.y.toFixed(2)}`);
}
{
  // a slow, glancing touch is enough for a wall run
  const w = flat(); block(w, -40, 2, 40, 10, 30, 1);
  const p = createPlayer(0, 5, 2 - TUNING.radius - 0.05); p.vx = 3; p.vz = 1; p.vy = 1; const ev = [];
  run(p, w, 0.3, input({ moveX: 0.9, moveZ: 0.3 }), () => ev.push(...p.events));
  check('a slow glancing touch starts a wall run', ev.includes('wallrun'), ev.join(','));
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
  const w = flat(); block(w, -10, -10, 10, 10, 20, 0); const tower = block(w, 30, -5, 40, 5, 60, 1);
  const p = createPlayer(0, 20, 0); run(p, w, 0.1, input());
  const aimOrigin = { x: -4, y: 23, z: 0 }, aimDir = aimAt(aimOrigin, { x: 30, y: 45, z: 0 });
  const hit = aimGrapple(w, p, input({ aimOrigin, aimDir }));
  let over = 0;
  run(p, w, 2, (t) => input({ aimOrigin, aimDir, grappleHeld: true, grapplePressed: t === 0 }), () => {
    if (p.grapple) over = Math.max(over, Math.hypot(p.grapple.x - p.x, p.grapple.y - (p.y + TUNING.ropeAttach), p.grapple.z - p.z) - p.grapple.len);
  });
  check('grapple hooks where aimed, holds the line, and a swing into the wall sticks you to it',
    hit?.box === tower && over < 0.05 && p.wallClimb && !p.grapple && near(p.x, 30 - TUNING.radius, 0.01) && p.y > 20.5,
    `x=${p.x.toFixed(2)} y=${p.y.toFixed(1)} over=${over.toFixed(3)} clinging=${p.wallClimb}`);
  // from there: push into the wall to climb up it and onto the roof; steering away drops you off
  const q = { ...p, events: [] }; let top = 0;
  run(q, w, 6, input({ moveX: 1 }), () => { if (q.grounded) top = Math.max(top, q.y); });
  check('from clinging, pushing into the wall climbs onto the roof', near(top, 60, 0.01), `top=${top.toFixed(2)}`);
  run(p, w, 0.3, input({ moveX: -1 }));
  check('steering away from the wall drops you off it', !p.wallClimb && p.vy < 0, `vy=${p.vy.toFixed(1)}`);
}
{
  // swinging: hooked under a high bridge, gravity swings you through and up the far side; steering pumps it higher
  const mk = () => { const w = flat(); w.add({ minX: -1, minY: 60, minZ: -50, maxX: 1, maxY: 61, maxZ: 50 }, 1); return w; };
  const swing = (pump) => {
    const w = mk(), p = createPlayer(-20, 50, 0);
    const aimOrigin = { x: -20, y: 51, z: 0 }, aimDir = aimAt(aimOrigin, { x: 0, y: 60, z: 0 });
    let far = -1e9, farX = -1e9;
    run(p, w, 3.4, (t) => input({ aimOrigin, aimDir, grappleHeld: true, grapplePressed: t === 0, moveX: pump ? 1 : 0 }),
      () => { if (p.x > 2) far = Math.max(far, p.y); farX = Math.max(farX, p.x); });
    return { far, farX, w, p };
  };
  const a = swing(false), b = swing(true);
  check('a line under a bridge swings you through and up the far side', a.farX > 15 && a.far > 47, `far side x=${a.farX.toFixed(1)} top=${a.far.toFixed(1)}`);
  check('steering pumps a swing higher', b.far > a.far + 1, `${a.far.toFixed(1)} -> ${b.far.toFixed(1)}`);
}
{
  // let go on the up-swing and you fly on: the release keeps your speed and adds a kick
  const w = flat(); w.add({ minX: -1, minY: 60, minZ: -50, maxX: 1, maxY: 61, maxZ: 50 }, 1);
  const p = createPlayer(-20, 50, 0);
  const aimOrigin = { x: -20, y: 51, z: 0 }, aimDir = aimAt(aimOrigin, { x: 0, y: 60, z: 0 });
  let released = false, peak = -1e9, vx = 0;
  run(p, w, 4, (t) => {
    if (!released && p.x > 12 && p.vy > 0) { released = true; vx = p.vx; }
    return input({ aimOrigin, aimDir, grappleHeld: !released, grapplePressed: t === 0, moveX: 1 });
  }, () => { if (released) peak = Math.max(peak, p.y); });
  check('letting go on the up-swing flings you up and on', released && vx > 12 && peak > 51 && p.x > 30, `vx=${vx.toFixed(1)} peak=${peak.toFixed(1)} x=${p.x.toFixed(1)}`);
}
{
  // easier rooftops: from the street, a hook anywhere on the top 12 m of a 40 m tower zips you onto its roof
  const w = flat(); block(w, 20, -10, 40, 10, 40, 1);
  const p = createPlayer(0, 0, 0);
  const aimOrigin = { x: -4, y: 3, z: 0 }, aimDir = aimAt(aimOrigin, { x: 20, y: 29, z: 0 });
  run(p, w, 5, (t) => input({ aimOrigin, aimDir, grappleHeld: true, grapplePressed: t === 0 }));
  check('a hook near the top of a tower zips you onto its roof', p.grounded && near(p.y, 40, 0.01) && p.x > 20, `x=${p.x.toFixed(1)} y=${p.y.toFixed(1)}`);
}
{
  // a water tower: thin legs (not solid) under a bowl, a drum and a narrower lid; the drop is on the lid
  const tower = () => {
    const w = flat();
    w.add({ minX: -5, minY: 10, minZ: -5, maxX: 5, maxY: 11.4, maxZ: 5 }, 1);      // bowl
    w.add({ minX: -5, minY: 11.4, minZ: -5, maxX: 5, maxY: 15.3, maxZ: 5 }, 1);    // drum
    w.add({ minX: -4.6, minY: 15.3, minZ: -4.6, maxX: 4.6, maxY: 16.5, maxZ: 4.6 }, 1); // lid
    return w;
  };
  {
    // from the ground beside it, a hook on the bowl's side zips you all the way onto the lid
    const w = tower(), p = createPlayer(-9, 0, 0);
    const aimOrigin = { x: -13, y: 3, z: 0 }, aimDir = aimAt(aimOrigin, { x: -5, y: 10.6, z: 0 });
    run(p, w, 5, (t) => input({ aimOrigin, aimDir, grappleHeld: true, grapplePressed: t === 0 }));
    check('a hook low on a water tower zips you onto its top', p.grounded && near(p.y, 16.5, 0.01), `x=${p.x.toFixed(1)} y=${p.y.toFixed(1)}`);
  }
  {
    // standing under it between the legs, a hook on its underside still takes you round the rim and onto the top
    const w = tower(), p = createPlayer(-2.5, 0, 0);
    const aimOrigin = { x: -2.5, y: 1.5, z: 3 }, aimDir = aimAt(aimOrigin, { x: -3.5, y: 10, z: 0 });
    run(p, w, 6, (t) => input({ aimOrigin, aimDir, grappleHeld: true, grapplePressed: t === 0 }));
    check('a hook under a water tower takes you onto its top', p.grounded && near(p.y, 16.5, 0.01), `x=${p.x.toFixed(1)} y=${p.y.toFixed(1)}`);
  }
}
{
  // aim assist: a crosshair just past a tower's corner still hooks it
  const w = flat(); block(w, 20, -10, 40, 10, 40, 1);
  const p = createPlayer(0, 0, 0);
  const aimOrigin = { x: -4, y: 3, z: 0 }, aimDir = aimAt(aimOrigin, { x: 20, y: 20, z: 11.2 });
  check('aim assist hooks a tower just beside the crosshair', !!aimGrapple(w, p, input({ aimOrigin, aimDir })));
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
  // The near clip plane's corners reach about 0.25 m from the camera, so a wall closer than that is cut open and
  // the dark inside shows as a box over part of the screen: a camera counts as bad when any wall is within 0.27 m.
  const gap = (b, c) => Math.hypot(Math.max(b.minX - c.x, 0, c.x - b.maxX), Math.max(b.minY - c.y, 0, c.y - b.maxY), Math.max(b.minZ - c.z, 0, c.z - b.maxZ));
  const inside = (w, c) => w.boxes.some((b) => b && gap(b, c) < 0.27);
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
    check('camera stays out of a wall the courier is running along', r.bad === 0, `${r.bad}/${r.n} too close`);
  }
  {
    // climbing or clinging: the courier's front is against the wall, and you look back at it or along it
    const w = flat(); block(w, -12, 0.32, 12, 2, 60); block(w, -12, -0.6, 12, 0.32, 9.3, 0, 9.0);
    let bad = 0, n = 0;
    for (const y of [3, 7.0, 9.3, 20]) { const r = sweep(w, { x: 0, y, z: 0 }); bad += r.bad; n += r.n; }
    check('camera stays out of a wall the courier is climbing', bad === 0, `${bad}/${n} too close`);
  }
  {
    // a narrow alley between two towers, and a corner
    const w = flat(); block(w, -12, -20, -0.6, 20, 40); block(w, 0.6, -20, 12, 20, 40); block(w, -12, 1.2, 12, 8, 40);
    const r = sweep(w, { x: 0, y: 0, z: 0 });
    check('camera stays out of buildings in a narrow alley corner', r.bad === 0, `${r.bad}/${r.n} too close`);
  }
  {
    // under an overhang, looking up: lifting the camera off the ground must not push it into the slab above
    const w = flat(); block(w, -10, -10, 10, 10, 6, 0, 2.2);
    const r = sweep(w, { x: 0, y: 0, z: 0 });
    check('camera stays out of an overhang the courier stands under', r.bad === 0, `${r.bad}/${r.n} too close`);
  }
}

// --- buildings drawn whole --------------------------------------------------------------------------------
{
  // A building's walls and its dark interior liner are merged into different colour buckets. While a chunk
  // re-merges over many frames, a building must never be drawn with its liner but not its walls: at street level
  // that shows as a big dark box in the air.
  const box = (w, h, d, x, y, z) => new THREE.BoxGeometry(w, h, d).translate(x, y, z).toNonIndexed();
  const ctx = { materials: { plastic: () => new THREE.MeshBasicMaterial() }, error: () => {} };
  const batcher = new BuildingBatcher(ctx, new THREE.Group(), {}, null);
  const build = (id, i, wallMat, gen) => {
    const parts = [];
    // filler buckets so the re-merge takes several steps
    for (let k = 0; k < 6; k++) parts.push({ mat: `trim${k}`, geom: box(1, 1, 1, i, k, 0) });
    parts.push({ mat: 'liner', geom: box(9, 29, 9, i, 15, 0), liner: true });
    parts.push({ mat: wallMat, geom: box(10, 30, 10, i, 15, 0) });
    batcher.set(id, i, 0, { parts, studs: [], height: 30, kind: 'tower', cx: i, cz: 0, baseY: 0 });
  };
  for (let n = 0; n < 4; n++) build(n, n * 12, 'red', 0);
  batcher.flush();
  // drawn generation of each building in a bucket mesh (null when that bucket does not draw it)
  const drawnGen = (mat, id) => {
    for (const chunk of batcher.chunks.values()) {
      const runs = chunk.meshes.get(mat)?.userData.byId?.get(id);
      if (runs) return runs[0].gen;
    }
    return null;
  };
  let bad = 0, steps = 0;
  const watch = () => {
    for (let id = 0; id < 5; id++) {
      const lg = drawnGen('liner', id);
      if (lg == null) continue;
      if (drawnGen('red', id) !== lg && drawnGen('blue', id) !== lg) bad++;
    }
  };
  build(1, 12, 'blue');          // a level-up into a new wall colour
  build(4, 48, 'blue');          // a new building
  // a clock that moves 1 ms per read, so each flushIncremental(1.5) call does one slice of work and yields
  const realNow = performance.now.bind(performance);
  let fake = 0;
  performance.now = () => ++fake;
  try { while (batcher.dirtyChunks.size && steps < 500) { batcher.flushIncremental(1.5); steps++; watch(); } }
  finally { performance.now = realNow; }
  const done = drawnGen('blue', 1) != null && drawnGen('blue', 4) != null && drawnGen('red', 1) == null;
  check('a re-merging building never shows its dark inside without its walls', bad === 0 && done && steps > 3,
    `${bad} bad frames over ${steps} steps${done ? '' : ', not finished'}`);
}

console.log(`\ncheck-courier-sim: ${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
