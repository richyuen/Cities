// courier — a third-person parkour mode: a Blox courier runs, wall runs, wall jumps and grapples across the city
// you built, carrying parcels to rooftops against the clock. Entered from the Play > Courier button above the minimap (click the
// map where to start) or courier.api.start(). While it runs it owns the camera and the keyboard and mouse; the city
// sim keeps going around it. Leaving restores the camera, the controls and the HUD exactly as they were.
//
// Collision is the buildings' own generated parts boiled down to solid boxes (sim.js solidBoxes), kept in step with
// building:spawned / building:removed and each building's generation; the ground is terrain.surfaceHeight. Props,
// cars, trees and bridges are not solid. Pay is a score for the shift and never touches the city's money.
import * as THREE from 'three';
import { FIXED_DT, TUNING, CollisionWorld, createPlayer, teleport, aimGrapple, stepPlayer, solidBoxes, cameraRig, placeCamera } from './sim.js';
import { SHIFT, findRoofs, pickTarget, Shift } from './deliveries.js';
import { createCourierFigure, poseCourier, createBeacon, createGrappleFx } from './view.js';
import { CourierHud } from './hud.js';
import { CourierSfx } from './sfx.js';

const LOOK_TOUCH = 0.0062, STICK_R = 56; // touch: radians of look per pixel of drag; joystick throw in px
const LOOK_SENS = 0.0024, PITCH_MIN = -0.55, PITCH_MAX = 1.25;
const CAM_DIST = 5.2, CAM_MIN = 2.6, CAM_MAX = 9;
const MOVE_KEYS = { KeyW: [0, 1], ArrowUp: [0, 1], KeyS: [0, -1], ArrowDown: [0, -1], KeyA: [-1, 0], ArrowLeft: [-1, 0], KeyD: [1, 0], ArrowRight: [1, 0] };
const GAME_KEYS = new Set([...Object.keys(MOVE_KEYS), 'Space', 'KeyE', 'KeyR', 'Tab', 'ShiftLeft', 'ShiftRight']);

let S = null;

const mod = (id) => { const m = S?.ctx.modules.get(id); return m?.status === 'ok' ? m.api : null; };

function groundAt(x, z) {
  const t = mod('terrain');
  return t ? t.surfaceHeight(x, z) : S.ctx.world.getHeight(x, z);
}

// ---- collision world ----------------------------------------------------------------------------------------

function ensureWorld() {
  if (S.world) return;
  const w = S.ctx.world, pad = 2;
  S.world = new CollisionWorld({
    groundAt,
    bounds: { minX: w.minX + pad, maxX: w.minX + w.widthMeters - pad, minZ: w.minZ + pad, maxZ: w.minZ + w.depthMeters - pad },
  });
  S.byOwner = new Map();
  S.gens = new Map();
}

/** (Re)build one building's boxes. Returns false while its geometry is not generated yet. */
function syncBuilding(id) {
  const b = mod('buildings');
  S.world.removeOwner(id);
  S.byOwner.delete(id);
  S.gens.delete(id);
  S.roofsDirty = true;
  if (!b || !S.ctx.world.buildings.has(id)) return true;
  const info = b.getParts(id);
  if (!info) return false;
  const added = solidBoxes(info.parts).map((box) => S.world.add(box, id));
  S.byOwner.set(id, added);
  S.gens.set(id, info.gen);
  if (S.shift.target?.owner === id) S.targetDirty = true;
  return true;
}

/** Queue every building whose generation differs from what the boxes were built from, and drop removed ones. */
function sweepBuildings() {
  const b = mod('buildings');
  if (!b) return;
  for (const id of S.ctx.world.buildings.keys()) {
    const g = b.getGen(id);
    if (g !== null && g !== S.gens.get(id)) S.dirty.add(id);
  }
  for (const id of S.gens.keys()) if (!S.ctx.world.buildings.has(id)) S.dirty.add(id);
}

function syncAll() {
  ensureWorld();
  const t0 = performance.now();
  sweepBuildings();
  for (const id of S.dirty) syncBuilding(id);
  S.dirty.clear();
  S.ctx.log(`[courier] collision: ${S.world.count} boxes from ${S.byOwner.size} buildings in ${Math.round(performance.now() - t0)} ms`);
}

function processDirty(max) {
  let n = 0;
  for (const id of S.dirty) {
    if (n++ >= max) break;
    S.dirty.delete(id);
    syncBuilding(id);
  }
}

function roofs() {
  if (S.roofsDirty || !S.roofs) { S.roofs = findRoofs(S.world, S.byOwner); S.roofsDirty = false; }
  return S.roofs;
}

// ---- shift --------------------------------------------------------------------------------------------------

function nextTarget(avoidOwner) {
  const p = S.player;
  const t = pickTarget(roofs(), p.x, p.z, () => S.rng.float(), avoidOwner);
  S.shift.setTarget(t);
  S.beacon.show(t);
}

/** The drop's building was rebuilt: follow its new roof, or move the drop if the roof is gone. */
function refreshTarget() {
  S.targetDirty = false;
  const t = S.shift.target;
  if (!t) return;
  const r = roofs().find((x) => x.owner === t.owner);
  if (r) { Object.assign(t, { x: r.x, y: r.y, z: r.z }); S.beacon.show(t); return; }
  nextTarget(t.owner);
  S.hud.toast('Drop moved');
}

function newShift() {
  S.shift.reset();
  S.nextIn = 0;
  S.endIn = 0;
  nextTarget(S.player.groundId != null ? ownerOf(S.player.groundId) : null);
}

function ownerOf(boxId) { return boxId >= 0 ? S.world.boxes[boxId]?.owner ?? null : null; }

function onShiftEvent(ev) {
  const sh = S.shift;
  if (ev === 'late') { S.sfx.play('late'); S.hud.toast('Late! Drop it anyway', true); }
  else if (ev === 'delivered' || ev === 'done') {
    const r = sh.results[sh.results.length - 1];
    S.sfx.play(ev === 'done' ? 'done' : 'deliver');
    S.hud.toast(r.onTime ? `+$${r.pay}` : `Late +$${r.pay}`, !r.onTime);
    S.beacon.show(null);
    if (ev === 'delivered') S.nextIn = 0.7; else S.endIn = 1.2;
  }
}

function showResults() {
  const sh = S.shift;
  const onTime = sh.results.filter((r) => r.onTime).length;
  const key = `cities.courier.best.${S.ctx.seed}`;
  let best = 0;
  try { best = Number(localStorage.getItem(key)) || 0; if (sh.pay > best) localStorage.setItem(key, String(sh.pay)); } catch (_) { /* private mode */ }
  const mins = Math.floor(sh.elapsed / 60), secs = Math.round(sh.elapsed % 60);
  pause(true, {
    title: 'Shift done',
    stars: sh.stars(),
    lines: [`${onTime} of ${sh.total} drops on time in ${mins}:${String(secs).padStart(2, '0')}`,
      `Earned <b>$${sh.pay}</b>${sh.pay > best ? ' (new best)' : best ? ` (best $${best})` : ''}`],
    buttons: [['New shift', () => { newShift(); resume(); }, true], ['Leave courier mode', () => api.stop()]],
  });
}

// ---- input --------------------------------------------------------------------------------------------------

function canvas() { return S.ctx.renderer.domElement; }
function locked() { return document.pointerLockElement === canvas(); }

function requestLock() {
  if (S.free) return;
  try {
    const r = canvas().requestPointerLock?.();
    if (r && typeof r.catch === 'function') r.catch(() => {});
  } catch (_) { /* not allowed now: the pause card stays up */ }
}

function onKeyDown(e) {
  if (!S?.active) return;
  e.stopImmediatePropagation();
  if (GAME_KEYS.has(e.code)) e.preventDefault();
  if (e.code === 'Escape') {
    if (performance.now() - S.lockLostAt < 400) return; // the same press that just released the mouse
    if (S.paused && !S.resultsUp) api.stop();
    else if (!S.paused) pause(false);
    return;
  }
  if (e.repeat) return;
  S.keys.add(e.code);
  if (S.paused) return;
  if (e.code === 'Space') S.input.jumpPressed = true;
  if (e.code === 'KeyE') { S.grappleKey = true; S.input.grapplePressed = true; }
  if (e.code === 'KeyR') respawn('Back to the last roof');
}

function onKeyUp(e) {
  if (!S?.active) return;
  e.stopImmediatePropagation();
  S.keys.delete(e.code);
  if (e.code === 'KeyE') S.grappleKey = false;
}

// ---- touch: a joystick wherever the left thumb lands, look by dragging on the right, buttons for the rest ----

function touchButton(name, down) {
  if (name === 'pause') { if (down && !S.paused) pause(false); return; }
  if (S.paused) return;
  if (name === 'jump' && down) S.input.jumpPressed = true;
  if (name === 'swing') { S.grappleTouch = down; if (down) S.input.grapplePressed = true; }
  if (name === 'reel') S.reelTouch = down;
  if (name === 'roof' && down) respawn('Back to the last roof');
}

function onTouch(e) {
  const t = S.touchState, id = e.pointerId;
  if (e.type === 'pointerdown') {
    const btn = e.target?.closest?.('[data-cc]');
    if (btn) { t.buttons.set(id, btn.dataset.cc); btn.classList.add('down'); touchButton(btn.dataset.cc, true); return; }
    if (S.paused) return;
    if (e.clientX < window.innerWidth * 0.45 && t.stick == null) { t.stick = id; t.sx = e.clientX; t.sy = e.clientY; S.stickX = S.stickY = 0; S.hud.setStick(e.clientX, e.clientY, 0, 0); }
    else if (t.look == null) { t.look = id; t.lx = e.clientX; t.ly = e.clientY; }
    return;
  }
  if (e.type === 'pointermove') {
    if (id === t.stick) {
      let dx = e.clientX - t.sx, dy = e.clientY - t.sy;
      const d = Math.hypot(dx, dy);
      if (d > STICK_R) { dx *= STICK_R / d; dy *= STICK_R / d; }
      S.stickX = dx / STICK_R; S.stickY = -dy / STICK_R;
      S.hud.setStick(t.sx, t.sy, dx, dy);
    } else if (id === t.look && !S.paused) {
      S.yaw -= (e.clientX - t.lx) * LOOK_TOUCH;
      S.pitch = THREE.MathUtils.clamp(S.pitch + (e.clientY - t.ly) * LOOK_TOUCH, PITCH_MIN, PITCH_MAX);
      t.lx = e.clientX; t.ly = e.clientY;
    }
    return;
  }
  if (e.type === 'pointerup' || e.type === 'pointercancel') {
    const name = t.buttons.get(id);
    if (name) { t.buttons.delete(id); S.hud.root.querySelector(`[data-cc="${name}"]`)?.classList.remove('down'); touchButton(name, false); }
    if (id === t.stick) { t.stick = null; S.stickX = S.stickY = 0; S.hud.setStick(null); }
    if (id === t.look) t.look = null;
  }
}

function clearTouch() {
  if (!S) return;
  S.touchState = { stick: null, look: null, buttons: new Map() };
  S.stickX = S.stickY = 0;
  S.grappleTouch = S.reelTouch = false;
  S.hud?.setStick(null);
  for (const b of S.hud?.root.querySelectorAll('[data-cc].down') || []) b.classList.remove('down');
}

function onPointer(e) {
  if (!S?.active) return;
  if (S.hud.contains(e.target)) return; // the pause / results card's buttons
  if (e.pointerType === 'touch' && S.touch) {
    e.stopImmediatePropagation();
    if (e.cancelable && e.type !== 'pointerdown') e.preventDefault();
    if (e.type === 'pointerdown' || e.type === 'pointermove' || e.type === 'pointerup' || e.type === 'pointercancel') onTouch(e);
    return;
  }
  e.stopImmediatePropagation();
  if (e.type === 'contextmenu' || e.type === 'wheel') e.preventDefault();
  if (e.type === 'wheel') { S.camDistWant = THREE.MathUtils.clamp(S.camDistWant + Math.sign(e.deltaY) * 0.6, CAM_MIN, CAM_MAX); return; }
  if (e.type === 'pointermove') {
    if (!locked() && !S.free) return;
    if (S.paused) return;
    S.yaw -= (e.movementX || 0) * LOOK_SENS;
    S.pitch = THREE.MathUtils.clamp(S.pitch + (e.movementY || 0) * LOOK_SENS, PITCH_MIN, PITCH_MAX);
    return;
  }
  if (e.type === 'pointerdown' && e.button === 0) {
    if (S.paused) return;
    if (!locked() && !S.free) { requestLock(); return; }
    S.grappleMouse = true;
    S.input.grapplePressed = true;
  }
  if (e.type === 'pointerup' && e.button === 0) S.grappleMouse = false;
}

function onLockChange() {
  if (!S?.active || S.free) return;
  if (locked()) { if (S.paused && !S.resultsUp) resume(); return; }
  S.lockLostAt = performance.now();
  if (!S.paused) pause(false);
}

function onBlur() { if (S?.active) { S.keys.clear(); S.grappleKey = S.grappleMouse = false; clearTouch(); } }

function pause(results, card) {
  S.paused = true;
  S.resultsUp = !!results;
  S.keys.clear();
  S.grappleKey = S.grappleMouse = false;
  clearTouch();
  if (locked()) document.exitPointerLock();
  S.hud.setCard(card || {
    title: 'Paused',
    lines: [S.touch ? 'Your shift waits here.' : 'Esc again leaves courier mode.'],
    buttons: [['Resume', () => { requestLock(); resume(); }, true], ['Leave courier mode', () => api.stop()]],
  });
}

function resume() {
  if (!S.free && !locked()) requestLock();
  S.paused = false;
  S.resultsUp = false;
  S.hud.setCard(null);
}

function respawn(msg) {
  const s = S.safe;
  teleport(S.player, s.x, s.y + 0.05, s.z);
  S.prev.x = s.x; S.prev.y = s.y; S.prev.z = s.z;
  if (msg) S.hud.toast(msg);
}

// ---- per frame ----------------------------------------------------------------------------------------------

const _pivot = new THREE.Vector3(), _dir = new THREE.Vector3(), _pos = new THREE.Vector3(), _ndc = new THREE.Vector3();
const _ropeFrom = new THREE.Vector3(), _ropeTo = new THREE.Vector3();

function buildInput() {
  let f = 0, r = 0;
  for (const code of S.keys) { const m = MOVE_KEYS[code]; if (m) { r += m[0]; f += m[1]; } }
  r += S.stickX || 0; f += S.stickY || 0; // touch joystick (0 without one)
  const sy = Math.sin(S.yaw), cy = Math.cos(S.yaw);
  const inp = S.input;
  inp.moveX = sy * f - cy * r;
  inp.moveZ = cy * f + sy * r;
  inp.grappleHeld = S.grappleKey || S.grappleMouse || !!S.grappleTouch;
  inp.reel = S.keys.has('ShiftLeft') || S.keys.has('ShiftRight') || !!S.reelTouch;   // reel the line in instead of swinging
  inp.aimOrigin.x = S.ctx.camera.position.x; inp.aimOrigin.y = S.ctx.camera.position.y; inp.aimOrigin.z = S.ctx.camera.position.z;
  inp.aimDir.x = _dir.x; inp.aimDir.y = _dir.y; inp.aimDir.z = _dir.z;
  return inp;
}

function stepSim(dt) {
  const p = S.player, inp = buildInput();
  S.acc = Math.min(S.acc + dt, 0.25);
  S.frameEvents.length = 0;
  let landK = 0;
  while (S.acc >= FIXED_DT) {
    S.acc -= FIXED_DT;
    S.prev.x = p.x; S.prev.y = p.y; S.prev.z = p.z;
    stepPlayer(p, inp, FIXED_DT, S.world);
    inp.jumpPressed = false; inp.grapplePressed = false;
    for (const ev of p.events) {
      S.frameEvents.push(ev);
      if (ev === 'land') landK = Math.min(1, p.landSpeed / 20);
    }
    if (!S.nextIn && !S.endIn) { const ev = S.shift.update(FIXED_DT, p); if (ev) onShiftEvent(ev); }
    // a safe spot to come back to: standing still enough on something above the water
    if (p.grounded && !p.grapple && p.y > S.waterY + 0.3) {
      S.safeT += FIXED_DT;
      if (S.safeT > 0.4) { S.safe.x = p.x; S.safe.y = p.y; S.safe.z = p.z; S.safeT = 0; }
    } else S.safeT = 0;
    if (p.y < S.waterY - 0.6) { S.sfx.play('splash'); respawn('Splash! Back to the last roof'); break; }
  }
  for (const ev of S.frameEvents) {
    if (ev === 'land') S.sfx.play('land', landK);
    else if (ev === 'jump' || ev === 'launch') S.sfx.play('jump');
    else if (ev === 'walljump') S.sfx.play('walljump');
    else if (ev === 'grapple') S.sfx.play('grapple');
    else if (ev === 'release') S.sfx.play('release');
    else if (ev === 'mantle') S.sfx.play('mantle');
    else if (ev === 'wallclimb') S.sfx.play('walljump');
    else if (ev === 'vault') S.sfx.play('mantle');
  }
  if (S.nextIn && (S.nextIn -= dt) <= 0) { S.nextIn = 0; nextTarget(ownerOf(p.groundId)); }
  if (S.endIn && (S.endIn -= dt) <= 0) { S.endIn = 0; showResults(); }
}

const _camAt = {};
function updateCamera(dt, pos) {
  const cam = S.ctx.camera;
  const rig = cameraRig(S.world, pos, S.yaw, S.pitch, S.camDistWant);
  _dir.set(rig.dir.x, rig.dir.y, rig.dir.z);
  _pivot.set(rig.pivot.x, rig.pivot.y, rig.pivot.z);
  // pull in at once when a wall is between the courier and the camera; ease back out
  const limit = rig.reach;
  S.camDist = limit < S.camDist ? limit : S.camDist + (limit - S.camDist) * (1 - Math.exp(-dt * 4));
  const at = placeCamera(S.world, rig, S.camDist, _camAt);
  cam.position.set(at.x, at.y, at.z);
  // very close in (a tight alley, a wall run) the camera would be inside the courier: hide the figure
  S.fig.root.visible = cam.position.distanceTo(_pivot) > 0.8;
  _pos.copy(cam.position).addScaledVector(_dir, 20);
  cam.lookAt(_pos);
  _dir.subVectors(_pos, cam.position).normalize(); // the aim ray goes through the crosshair
  if (S.ctx.controls) S.ctx.controls.target.copy(_pivot);
  const fov = 68 + Math.min(10, Math.max(0, Math.hypot(S.player.vx, S.player.vz) - TUNING.runSpeed) * 0.8);
  if (Math.abs(cam.fov - fov) > 0.05) { cam.fov += (fov - cam.fov) * (1 - Math.exp(-dt * 5)); cam.updateProjectionMatrix(); }
}

function updateMarker() {
  const t = S.shift.target, cam = S.ctx.camera;
  if (!t) { S.hud.setMarker(null); return; }
  const w = window.innerWidth, h = window.innerHeight;
  _ndc.set(t.x, t.y + 3.4, t.z).project(cam);
  const behind = _ndc.z > 1;
  let x = (_ndc.x * 0.5 + 0.5) * w, y = (-_ndc.y * 0.5 + 0.5) * h;
  const onScreen = !behind && x > 40 && x < w - 40 && y > 90 && y < h - 40;
  if (onScreen && y < 120 && Math.abs(x - w / 2) < 170) y = 120; // keep clear of the shift panel
  let angle = 0;
  if (!onScreen) {
    let dx = x - w / 2, dy = y - h / 2;
    if (behind) { dx = -dx; dy = -dy; }
    if (Math.abs(dx) < 1e-3 && Math.abs(dy) < 1e-3) dy = 1;
    angle = Math.atan2(dy, dx);
    const m = Math.min((w / 2 - 50) / Math.abs(Math.cos(angle) || 1e-6), (h / 2 - 60) / Math.abs(Math.sin(angle) || 1e-6));
    x = w / 2 + Math.cos(angle) * m; y = h / 2 + Math.sin(angle) * m;
  }
  const d = Math.hypot(t.x - S.player.x, t.y - S.player.y, t.z - S.player.z);
  S.hud.setMarker({ x, y, onScreen, angle }, d, S.shift.target && S.shift.timeLeft <= 0);
}

function frame(dt) {
  processDirty(4);
  if ((S.sweepT -= dt) <= 0) { S.sweepT = 1; sweepBuildings(); }
  if (S.targetDirty) refreshTarget();
  if (!S.paused) stepSim(dt);
  const p = S.player, a = S.acc / FIXED_DT;
  _pos.set(S.prev.x + (p.x - S.prev.x) * a, S.prev.y + (p.y - S.prev.y) * a, S.prev.z + (p.z - S.prev.z) * a);
  const feet = _pos.clone();
  poseCourier(S.fig, p, feet, S.paused ? 0 : dt, S.frameEvents);
  updateCamera(dt, feet);
  if (p.grapple) {
    _ropeFrom.set(feet.x, feet.y + TUNING.ropeAttach + 0.2, feet.z);
    _ropeTo.set(p.grapple.x, p.grapple.y, p.grapple.z);
    S.grappleFx.setRope(_ropeFrom, _ropeTo);
  } else S.grappleFx.setRope(null, null);
  const aim = !S.paused && !p.grapple ? aimGrapple(S.world, p, S.input) : null;
  S.grappleFx.setMarker(aim, S.ctx.camera);
  S.hud.setHook(!!aim);
  S.time += dt;
  S.beacon.update(S.time, S.shift.target && S.shift.timeLeft <= 0);
  S.hud.setShift(S.shift);
  updateMarker();
  S.hud.update(dt);
  S.frameEvents.length = 0;
}

// ---- start / stop -------------------------------------------------------------------------------------------

function findStart(x, z, y) {
  const w = S.world, r = TUNING.radius;
  let top = w.surfaceBelow(x, y == null ? 1e4 : y + 0.5, z, r).y;
  if (y != null && top < y - 2.5) top = w.surfaceBelow(x, 1e4, z, r).y; // clicked a wall: start on top of it
  for (let k = 0; k < 40; k++, top += 0.5) {
    if (!w.query(x - r, top + 0.01, z - r, x + r, top + TUNING.height, z + r).length) break;
  }
  return Math.max(top, S.waterY + 0.05);
}

const api = {
  isActive: () => !!S?.active,
  /**
   * Start a courier shift at world (x, z) (on top of whatever is there). opts.free: no pointer lock — the mouse
   * still turns the camera, for tooling and screenshots. Returns false if the city is not ready.
   */
  start(at = null, opts = {}) {
    if (!S || S.active) return false;
    const ctx = S.ctx;
    S.free = !!opts.free;
    // touch screens: on-screen joystick and buttons, no pointer lock (opts.touch overrides the device check)
    S.touch = opts.touch ?? !!ctx.touch;
    if (S.touch) S.free = true;
    // Only refuse where the mouse cannot be captured at all (phones, tablets). Media queries such as
    // (any-pointer: fine) misreport some desktops, so they are not used here.
    if (!S.free && typeof canvas().requestPointerLock !== 'function') {
      mod('ui')?.notify?.('Courier mode needs a keyboard and mouse', 'warn');
      return false;
    }
    syncAll();
    if (!S.world.count) { mod('ui')?.notify?.('Build a few buildings first: the courier runs across rooftops', 'warn'); return false; }
    S.waterY = mod('terrain')?.waterY?.() ?? -1e9;
    const x = at?.x ?? ctx.controls?.target.x ?? 0, z = at?.z ?? ctx.controls?.target.z ?? 0;
    const y = findStart(x, z, at?.y);
    S.player = createPlayer(x, y, z);
    S.prev = { x, y, z };
    S.safe = { x, y, z };
    S.safeT = 0; S.acc = 0; S.time = 0;
    // face the camera's current heading
    const cam = ctx.camera;
    cam.getWorldDirection(_dir);
    S.yaw = Math.atan2(_dir.x, _dir.z);
    S.pitch = 0.32;
    S.camDist = S.camDistWant = CAM_DIST;
    S.player.facing = S.yaw;
    S.saved = {
      pos: cam.position.clone(), quat: cam.quaternion.clone(), fov: cam.fov, near: cam.near, far: cam.far,
      target: ctx.controls?.target.clone(), controls: ctx.controls?.enabled, hud: mod('ui')?.isHudVisible?.() ?? true,
    };
    cam.near = 0.15; cam.far = 3000; cam.updateProjectionMatrix();
    if (ctx.controls) ctx.controls.enabled = false;
    mod('ui')?.setTool?.(null);
    mod('ui')?.setHudVisible?.(false);
    S.group.visible = true;
    S.keys.clear();
    S.grappleKey = S.grappleMouse = false;
    S.active = true;
    S.paused = false;
    S.resultsUp = false;
    clearTouch();
    S.hud.setTouch(S.touch);
    S.hud.show(true);
    S.hud.setCard(null);
    S.sfx.start();
    newShift();
    const session = ++S.session;
    if (!S.free) {
      requestLock();
      // if the browser refused the lock (no click to go with it), wait on a card instead of running blind
      setTimeout(() => { if (S?.active && S.session === session && !S.free && !locked() && !S.paused) pause(false, { title: 'Courier mode', lines: ['Click to start your shift.'], buttons: [['Start', () => { requestLock(); resume(); }, true], ['Leave', () => api.stop()]] }); }, 400);
    }
    ctx.events.emit('courier:started', { x, y, z });
    return true;
  },
  stop() {
    if (!S?.active) return false;
    const ctx = S.ctx, cam = ctx.camera, sv = S.saved;
    S.active = false;
    S.paused = false;
    if (locked()) document.exitPointerLock();
    S.group.visible = false;
    S.beacon.show(null);
    S.hud.setCard(null);
    clearTouch();
    S.hud.show(false);
    S.sfx.stop();
    cam.position.copy(sv.pos); cam.quaternion.copy(sv.quat);
    cam.fov = sv.fov; cam.near = sv.near; cam.far = sv.far; cam.updateProjectionMatrix();
    if (ctx.controls) { if (sv.target) ctx.controls.target.copy(sv.target); ctx.controls.enabled = sv.controls !== false; ctx.controls.update(); }
    mod('ui')?.setHudVisible?.(sv.hud);
    ctx.events.emit('courier:stopped', { pay: S.shift.pay, drops: S.shift.index });
    return true;
  },
  /** Read-only state for tooling and tests. */
  getState() {
    if (!S?.active) return null;
    const p = S.player, sh = S.shift;
    return { x: p.x, y: p.y, z: p.z, vx: p.vx, vy: p.vy, vz: p.vz, grounded: p.grounded, wallRun: p.wallRun, wallClimb: p.wallClimb, grapple: !!p.grapple,
      paused: S.paused, boxes: S.world.count, drop: sh.index, total: sh.total, pay: sh.pay, timeLeft: sh.timeLeft,
      target: sh.target ? { x: sh.target.x, y: sh.target.y, z: sh.target.z, owner: sh.target.owner } : null };
  },
  /** Tooling: set the camera's look angles (radians). */
  look(yaw, pitch) { if (S?.active) { S.yaw = yaw; S.pitch = THREE.MathUtils.clamp(pitch, PITCH_MIN, PITCH_MAX); } },
  /** Tooling: put the courier at a point (on top of whatever is there). */
  teleport(x, z) { if (!S?.active) return; const y = findStart(x, z, null); teleport(S.player, x, y, z); S.prev = { x, y, z }; },
};

export default {
  id: 'courier',
  deps: ['terrain', 'buildings'],
  order: 75,

  async init(ctx) {
    S = {
      ctx, active: false, paused: false, free: false, resultsUp: false, session: 0,
      world: null, byOwner: null, gens: null, dirty: new Set(), roofs: null, roofsDirty: true, targetDirty: false, sweepT: 0,
      rng: ctx.rng.fork('courier'), shift: new Shift(SHIFT.deliveries), nextIn: 0, endIn: 0,
      keys: new Set(), grappleKey: false, grappleMouse: false, lockLostAt: 0,
      input: { moveX: 0, moveZ: 0, jumpPressed: false, grapplePressed: false, grappleHeld: false, reel: false, aimOrigin: { x: 0, y: 0, z: 0 }, aimDir: { x: 0, y: 0, z: 1 } },
      frameEvents: [], yaw: 0, pitch: 0.3, camDist: CAM_DIST, camDistWant: CAM_DIST, waterY: -1e9, time: 0, unsub: [],
    };
    S.group = new THREE.Group();
    S.group.name = 'courier';
    S.group.visible = false;
    S.fig = createCourierFigure(ctx);
    S.beacon = createBeacon(ctx, SHIFT.zoneRadius);
    S.grappleFx = createGrappleFx(ctx);
    S.group.add(S.fig.root, S.beacon.group, S.grappleFx.group);
    ctx.scene.add(S.group);
    S.hud = new CourierHud();
    S.sfx = new CourierSfx();

    // Capture phase on window, registered before the menu's (order 95): while active, every key and pointer event
    // is the courier's and never reaches the city's shortcuts, tools or camera controls.
    S.listeners = [
      ['keydown', onKeyDown], ['keyup', onKeyUp],
      ['pointerdown', onPointer], ['pointerup', onPointer], ['pointermove', onPointer], ['wheel', onPointer, { passive: false }],
      ['contextmenu', onPointer], ['click', onPointer], ['dblclick', onPointer], ['blur', onBlur],
    ];
    for (const [t, fn, o] of S.listeners) window.addEventListener(t, fn, { capture: true, ...(o || {}) });
    document.addEventListener('pointerlockchange', onLockChange);

    const mark = ({ building }) => { if (S.world && building) S.dirty.add(building.id); };
    S.unsub.push(ctx.events.on('building:spawned', mark));
    S.unsub.push(ctx.events.on('building:removed', mark));
  },

  update(dt) {
    if (!S?.active) return;
    frame(dt);
  },

  dispose(ctx) {
    if (!S) return;
    if (S.active) api.stop();
    for (const [t, fn, o] of S.listeners || []) window.removeEventListener(t, fn, { capture: true, ...(o || {}) });
    document.removeEventListener('pointerlockchange', onLockChange);
    for (const u of S.unsub) { try { u(); } catch (_) { /* ignore */ } }
    ctx.scene.remove(S.group);
    S.hud.dispose();
    S = null;
  },

  api,
};
