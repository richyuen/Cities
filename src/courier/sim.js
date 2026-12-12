// courier/sim — the courier's movement: run, jump, mantle, wall run, wall jump and a grapple line, against a
// collision world of axis-aligned boxes plus the terrain surface. Pure math on plain numbers (no THREE, no DOM,
// no world access), stepped at a fixed rate, so tools/check-courier-sim.mjs can test it in Node.
//
// Coordinates are the game's: metres, +Y up. The player's position is the centre of their feet.

export const FIXED_DT = 1 / 120;

export const TUNING = {
  radius: 0.32,
  height: 1.6,               // a minifig: hip axis 0.61 m, neck 1.31 m, helmet top ~1.6 m
  gravity: 26,
  maxFall: 48,
  runSpeed: 10,
  groundAccel: 80,
  groundDecel: 60,
  overspeedDecay: 9,         // how fast speed above runSpeed bleeds off on the ground, m/s^2
  airAccel: 16,
  swingAccel: 16,           // on a swinging line, steering along the swing pumps it (no cap below maxHorizontal)
  jumpSpeed: 9.2,
  coyoteTime: 0.12,
  jumpBufferTime: 0.14,
  stepHeight: 0.6,
  groundSnap: 0.7,           // walking down terrain steps up to this tall keeps you on the ground
  mantleHeight: 1.9,
  mantleTime: 0.24,
  wallRunMinSpeed: 2.5,      // permissive: brushing a wall at a jog is enough to run along it
  wallRunSpeed: 10.5,
  wallRunMaxTime: 1.6,       // wall runs are flat: you keep your height, then drop off when this runs out
  wallJumpOut: 9,            // wall jumps go sideways off the wall with only a small hop, so they can't climb
  wallJumpUp: 4.5,
  wallJumpGrace: 0.15,
  wallRegrab: 0.4,           // after leaving a wall you can grab the same wall again this soon
  wallClimbSpeed: 9,         // running straight up a wall (push into it); no time limit, you vault over the top
  wallStick: 0.8,            // airborne and steering toward a wall this close: you're pulled onto it
  grappleRange: 75,
  grappleMinDist: 2.5,
  grappleMinLen: 1.2,
  ledgeAssist: 12,           // wall hits this close below a roof edge hook the edge instead (and zip you onto the roof)
  ledgeLip: 0.5,             // the hook sits this far above the edge it catches
  grappleReel: 12,           // a line hooked on a roof (or with Shift held) reels you in; on a wall it swings
  grapplePull: 28,
  grappleYankReel: 34,       // a swing line started on the ground first reels in this fast, until its arc clears the ground
  grappleYankMax: 1.0,
  grappleCooldown: 0.2,
  releaseBoost: 4,           // upward kick when letting go of the line while not falling fast
  grappleJumpUp: 8,        // jumping while on the line lets go and launches
  ropeAttach: 1.0,           // rope attach point above the feet
  maxHorizontal: 40,
};

const EPS = 1e-4;
const GROUND_ID = -1;

/** Slab test of a unit ray against one box. Ignores boxes that contain the ray origin. */
export function rayBox(ox, oy, oz, dx, dy, dz, b, maxT) {
  let tmin = 0, tmax = maxT, axis = -1, sign = 0;
  const o = [ox, oy, oz], d = [dx, dy, dz];
  const mn = [b.minX, b.minY, b.minZ], mx = [b.maxX, b.maxY, b.maxZ];
  for (let i = 0; i < 3; i++) {
    if (Math.abs(d[i]) < 1e-12) {
      if (o[i] < mn[i] || o[i] > mx[i]) return null;
      continue;
    }
    const inv = 1 / d[i];
    let t1 = (mn[i] - o[i]) * inv, t2 = (mx[i] - o[i]) * inv;
    if (t1 > t2) { const s = t1; t1 = t2; t2 = s; }
    if (t1 > tmin) { tmin = t1; axis = i; sign = d[i] > 0 ? -1 : 1; }
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return null;
  }
  if (axis < 0) return null;
  return { t: tmin, axis, sign };
}

/**
 * Collision boxes in a uniform grid, plus a ground surface `groundAt(x, z)`. Boxes are grouped by an owner key
 * (a building id) so a building can be replaced or removed when the city changes under the courier.
 */
export class CollisionWorld {
  constructor({ groundAt = () => 0, bounds = null, cell = 16 } = {}) {
    this.groundAt = groundAt;
    this.bounds = bounds || { minX: -1e6, maxX: 1e6, minZ: -1e6, maxZ: 1e6 };
    this.cell = cell;
    this.boxes = [];            // id -> box | null (removed)
    this.free = [];
    this.grid = new Map();
    this.byOwner = new Map();
    this.stamp = new Uint32Array(1024);
    this.stampId = 0;
  }

  key(ix, iz) { return (ix + 4096) * 8192 + (iz + 4096); }

  add(box, owner = null) {
    const id = this.free.length ? this.free.pop() : this.boxes.length;
    const b = { minX: box.minX, minY: box.minY, minZ: box.minZ, maxX: box.maxX, maxY: box.maxY, maxZ: box.maxZ, id, owner };
    this.boxes[id] = b;
    const c = this.cell;
    for (let ix = Math.floor(b.minX / c); ix <= Math.floor(b.maxX / c); ix++) {
      for (let iz = Math.floor(b.minZ / c); iz <= Math.floor(b.maxZ / c); iz++) {
        const k = this.key(ix, iz);
        let list = this.grid.get(k);
        if (!list) { list = []; this.grid.set(k, list); }
        list.push(id);
      }
    }
    if (owner !== null) {
      let set = this.byOwner.get(owner);
      if (!set) { set = []; this.byOwner.set(owner, set); }
      set.push(id);
    }
    return b;
  }

  removeOwner(owner) {
    const ids = this.byOwner.get(owner);
    if (!ids) return 0;
    const c = this.cell;
    for (const id of ids) {
      const b = this.boxes[id];
      if (!b) continue;
      for (let ix = Math.floor(b.minX / c); ix <= Math.floor(b.maxX / c); ix++) {
        for (let iz = Math.floor(b.minZ / c); iz <= Math.floor(b.maxZ / c); iz++) {
          const list = this.grid.get(this.key(ix, iz));
          if (!list) continue;
          const at = list.indexOf(id);
          if (at >= 0) { list[at] = list[list.length - 1]; list.pop(); }
        }
      }
      this.boxes[id] = null;
      this.free.push(id);
    }
    this.byOwner.delete(owner);
    return ids.length;
  }

  clear() {
    this.boxes.length = 0; this.free.length = 0; this.grid.clear(); this.byOwner.clear();
  }

  get count() { return this.boxes.length - this.free.length; }

  nextStamp() {
    if (this.stamp.length < this.boxes.length) this.stamp = new Uint32Array(this.boxes.length * 2);
    this.stampId = (this.stampId + 1) >>> 0;
    if (this.stampId === 0) { this.stamp.fill(0); this.stampId = 1; }
    return this.stampId;
  }

  /** Boxes overlapping the query box (touching does not count). */
  query(minX, minY, minZ, maxX, maxY, maxZ, out = []) {
    out.length = 0;
    const s = this.nextStamp(), c = this.cell;
    for (let ix = Math.floor(minX / c); ix <= Math.floor(maxX / c); ix++) {
      for (let iz = Math.floor(minZ / c); iz <= Math.floor(maxZ / c); iz++) {
        const list = this.grid.get(this.key(ix, iz));
        if (!list) continue;
        for (const id of list) {
          if (this.stamp[id] === s) continue;
          this.stamp[id] = s;
          const b = this.boxes[id];
          if (minX < b.maxX - EPS && maxX > b.minX + EPS && minY < b.maxY - EPS && maxY > b.minY + EPS &&
              minZ < b.maxZ - EPS && maxZ > b.minZ + EPS) out.push(b);
        }
      }
    }
    return out;
  }

  /** Nearest box hit along a unit direction (the ground is not included). */
  raycast(ox, oy, oz, dx, dy, dz, maxDist) {
    const ex = ox + dx * maxDist, ez = oz + dz * maxDist;
    const ey = oy + dy * maxDist;
    const rMinY = Math.min(oy, ey), rMaxY = Math.max(oy, ey);
    const c = this.cell, s = this.nextStamp();
    let best = null, bestT = maxDist;
    for (let ix = Math.floor(Math.min(ox, ex) / c); ix <= Math.floor(Math.max(ox, ex) / c); ix++) {
      for (let iz = Math.floor(Math.min(oz, ez) / c); iz <= Math.floor(Math.max(oz, ez) / c); iz++) {
        const list = this.grid.get(this.key(ix, iz));
        if (!list) continue;
        for (const id of list) {
          if (this.stamp[id] === s) continue;
          this.stamp[id] = s;
          const b = this.boxes[id];
          if (b.maxY < rMinY || b.minY > rMaxY) continue;
          const h = rayBox(ox, oy, oz, dx, dy, dz, b, bestT);
          if (h && h.t < bestT) {
            bestT = h.t;
            best = { t: h.t, x: ox + dx * h.t, y: oy + dy * h.t, z: oz + dz * h.t,
              nx: h.axis === 0 ? h.sign : 0, ny: h.axis === 1 ? h.sign : 0, nz: h.axis === 2 ? h.sign : 0, box: b };
          }
        }
      }
    }
    return best;
  }

  /** Where a downward ray from (x, y, z) first lands: the top of a box or the ground. */
  surfaceBelow(x, y, z, r = 0) {
    let top = this.groundAt(x, z), box = null;
    const hits = this.query(x - r - 0.01, -1e4, z - r - 0.01, x + r + 0.01, y, z + r + 0.01);
    for (const b of hits) if (b.maxY <= y + EPS && b.maxY > top) { top = b.maxY; box = b; }
    return { y: top, box };
  }
}

export function createPlayer(x, y, z) {
  return {
    x, y, z, vx: 0, vy: 0, vz: 0,
    grounded: false, groundId: null, coyote: 0, jumpBuffer: 0,
    wallNx: 0, wallNz: 0, wallBoxId: -2, wallContactAge: 99,
    wallRun: false, wallRunTime: 0, wallRunBlocked: -2, wallBlockT: 0, wallClimb: false,
    grapple: null, grappleCooldown: 0, mantle: null,
    facing: 0, airTime: 0, landSpeed: 0, events: [],
  };
}

export function teleport(p, x, y, z) {
  p.x = x; p.y = y; p.z = z;
  p.vx = p.vy = p.vz = 0;
  p.grapple = null; p.mantle = null; p.wallRun = false; p.wallClimb = false; p.grounded = false;
}

/** Where the grapple would attach if fired now, or null. The ray starts at the camera but skips anything between
 * the camera and the courier. */
// Aim assist: when the crosshair ray finds nothing in range, nearby rays (up to ~4 degrees off) are tried too.
const ASSIST = [];
for (const r of [0.03, 0.07]) for (let i = 0; i < 8; i++) ASSIST.push([Math.cos(i * Math.PI / 4) * r, Math.sin(i * Math.PI / 4) * r]);

export function aimGrapple(world, p, input) {
  const T = TUNING, d = input.aimDir, o = input.aimOrigin;
  const cx = p.x, cy = p.y + T.ropeAttach, cz = p.z;
  const t0 = Math.max(0, (cx - o.x) * d.x + (cy - o.y) * d.y + (cz - o.z) * d.z);
  const sx = o.x + d.x * t0, sy = o.y + d.y * t0, sz = o.z + d.z * t0;
  const first = castGrapple(world, sx, sy, sz, d.x, d.y, d.z, cx, cy, cz);
  if (first) return first;
  let ux = -d.z, uz = d.x; const ul = Math.hypot(ux, uz) || 1; ux /= ul; uz /= ul;   // two axes across the ray
  const vx = d.y * uz, vy = d.z * ux - d.x * uz, vz = -d.y * ux;
  for (const [a, b] of ASSIST) {
    let rx = d.x + ux * a + vx * b, ry = d.y + vy * b, rz = d.z + uz * a + vz * b;
    const l = Math.hypot(rx, ry, rz); rx /= l; ry /= l; rz /= l;
    const h = castGrapple(world, sx, sy, sz, rx, ry, rz, cx, cy, cz);
    if (h) return h;
  }
  return null;
}

function castGrapple(world, sx, sy, sz, dx, dy, dz, cx, cy, cz) {
  const T = TUNING;
  const hit = world.raycast(sx, sy, sz, dx, dy, dz, T.grappleRange + 14);
  if (!hit) return null;
  const dist = Math.hypot(hit.x - cx, hit.y - cy, hit.z - cz);
  if (dist > T.grappleRange || dist < T.grappleMinDist) return null;
  if (hit.ny <= 0) {
    const ledge = ledgeAbove(world, hit);
    if (ledge) return ledge;
  }
  return hit;
}

/**
 * Ledge assist: a hook on a wall, or under an overhang, within ledgeAssist of the top of what it hit becomes a hook
 * over that top, so the line zips you onto it. The top is found by climbing the stack of boxes on that face (a
 * water tower's bowl, drum and lid, a tower's setbacks), so a hook on a lower box still reaches the real roof.
 */
const stackScratch = [];
function ledgeAbove(world, hit) {
  const T = TUNING, b = hit.box;
  let x = hit.x, z = hit.z, nx = hit.nx, nz = hit.nz;
  if (hit.ny < 0) {
    // under an overhang near its rim (not the middle of a bridge, which you swing from): go out to the nearest side
    const opts = [[x - b.minX, -1, 0], [b.maxX - x, 1, 0], [z - b.minZ, 0, -1], [b.maxZ - z, 0, 1]];
    let best = opts[0];
    for (const o of opts) if (o[0] < best[0]) best = o;
    if (best[0] > 2.5) return null;
    nx = best[1]; nz = best[2];
    if (nx) x = nx < 0 ? b.minX : b.maxX; else z = nz < 0 ? b.minZ : b.maxZ;
  }
  const limit = hit.y + T.ledgeAssist;
  // deepest column first: it finds the roof behind a parapet, or the lid set back on a water tower's drum
  let best = null;
  for (const inset of [1.6, 0.9, 0.15]) {
    const cx = x - nx * inset, cz = z - nz * inset;
    if (cx < b.minX - 0.01 || cx > b.maxX + 0.01 || cz < b.minZ - 0.01 || cz > b.maxZ + 0.01) continue;
    let top = b.maxY, roof = b;
    for (let k = 0; k < 12; k++) {
      const above = world.query(cx - 0.01, top + 0.01, cz - 0.01, cx + 0.01, top + 0.03, cz + 0.01, stackScratch);
      if (!above.length) break;
      for (const a of above) if (a.maxY > top) { top = a.maxY; roof = a; }
      if (top > limit) break;
    }
    if (top > limit) continue;
    best = { top, roof };
    break;
  }
  if (!best) return null;
  // under a plain slab (a bridge deck) you swing; only under a ledge with more built on top (a water tower's bowl) does the line take you up
  if (hit.ny < 0 && best.top - b.maxY < 1) return null;
  // the hook hangs just outside the face, so the line lifts you clear of anything that overhangs below the top
  const out = T.radius + 0.15;
  return { ...hit, box: best.roof, y: best.top + T.ledgeLip, ny: 1, nx: 0, nz: 0, x: x + nx * out, z: z + nz * out, ledge: true };
}

const scratch = [];
function overlaps(world, x, y, z, out = scratch) {
  const r = TUNING.radius;
  return world.query(x - r, y, z - r, x + r, y + TUNING.height, z + r, out);
}
/** Ground under the courier's footprint: the highest of the centre and four edge samples. */
function groundUnder(world, x, z) {
  const r = TUNING.radius * 0.7, g = world.groundAt;
  return Math.max(g(x, z), g(x + r, z), g(x - r, z), g(x, z + r), g(x, z - r));
}
function spaceFree(world, x, y, z) {
  if (y < groundUnder(world, x, z) - 0.02) return false;
  return overlaps(world, x, y, z).length === 0;
}

export function stepPlayer(p, input, dt, world) {
  const T = TUNING;
  p.events.length = 0;
  p.coyote = Math.max(0, p.coyote - dt);
  p.jumpBuffer = Math.max(0, p.jumpBuffer - dt);
  p.grappleCooldown = Math.max(0, p.grappleCooldown - dt);
  p.wallContactAge += dt;
  p.wallBlockT = Math.max(0, p.wallBlockT - dt);
  if (input.jumpPressed) p.jumpBuffer = T.jumpBufferTime;

  let wishX = input.moveX, wishZ = input.moveZ;
  const rawLen = Math.hypot(wishX, wishZ);
  const wishLen = Math.min(1, rawLen);
  if (rawLen > 1e-6) { wishX *= wishLen / rawLen; wishZ *= wishLen / rawLen; }

  if (p.mantle) { stepMantle(p, dt); return; }

  // Grapple attach / release.
  if (input.grapplePressed && !p.grapple && p.grappleCooldown <= 0) {
    const hit = aimGrapple(world, p, input);
    if (hit) {
      const len = Math.hypot(hit.x - p.x, hit.y - (p.y + T.ropeAttach), hit.z - p.z);
      // a hook on a roof (its top face, or the ledge assist over its edge) lets you climb onto that roof
      const roof = hit.ny > 0 || hit.ledge ? hit.box : null;
      // a roof hook zips you up to it; a hook on a wall is a swing line of fixed length (gravity does the rest)
      p.grapple = { x: hit.x, y: hit.y, z: hit.z, len, boxId: hit.box.id, roof, yank: 0, yankLen: len };
      if (p.grounded && !roof) {
        // from the ground, shorten the line until the bottom of its arc is above where you stand, so you swing up
        // and away instead of being dragged along the street
        const clear = hit.y - T.ropeAttach - (p.y + 1);
        if (clear > T.grappleMinLen && clear < len) { p.grapple.yank = T.grappleYankMax; p.grapple.yankLen = clear; }
      }
      p.wallRun = false; p.wallClimb = false;
      p.events.push('grapple');
      if (p.grounded && hit.y > p.y + T.ropeAttach) { p.vy = Math.max(p.vy, 5); p.grounded = false; }
    }
  }
  if (p.grapple && !input.grappleHeld) {
    releaseGrapple(p);
    if (p.vy > -4) p.vy += T.releaseBoost;   // let go on the up-swing to fly
  }

  // Steering away from a wall you're climbing or clinging to lets go of it (before it can lift you this step).
  if (p.wallClimb && wishLen > 0.1 && -(wishX * p.wallNx + wishZ * p.wallNz) < -0.2) {
    p.wallClimb = false; p.wallRunBlocked = p.wallBoxId; p.wallBlockT = T.wallRegrab; p.vy = Math.min(p.vy, 0);
  }

  // Horizontal control.
  if (p.grounded) {
    const speed = Math.hypot(p.vx, p.vz);
    let target = T.runSpeed;
    if (speed > T.runSpeed && wishLen > 0.1) {
      const align = (p.vx * wishX + p.vz * wishZ) / (speed * wishLen);
      if (align > 0.6) target = Math.max(T.runSpeed, speed - T.overspeedDecay * dt);
    }
    const tvx = wishX * target, tvz = wishZ * target;
    const dvx = tvx - p.vx, dvz = tvz - p.vz;
    const dl = Math.hypot(dvx, dvz);
    const maxDelta = (wishLen > 0.05 ? T.groundAccel : T.groundDecel) * dt;
    if (dl > maxDelta) { p.vx += (dvx / dl) * maxDelta; p.vz += (dvz / dl) * maxDelta; }
    else { p.vx = tvx; p.vz = tvz; }
  } else if (p.wallClimb) {
    // straight up the wall: a little sideways steering, and a push into the wall to keep contact
    const tx = -p.wallNz, tz = p.wallNx;
    const side = wishX * tx + wishZ * tz;
    p.vx = tx * side * 3.5 - p.wallNx * 1.5;
    p.vz = tz * side * 3.5 - p.wallNz * 1.5;
  } else if (p.wallRun) {
    const tx = -p.wallNz, tz = p.wallNx;
    let s = p.vx * tx + p.vz * tz;
    const sign = s >= 0 ? 1 : -1;
    s = sign * Math.max(Math.abs(s), T.wallRunSpeed);
    p.vx = tx * s - p.wallNx * 1.5;   // a small push into the wall keeps contact while running along it
    p.vz = tz * s - p.wallNz * 1.5;
  } else if (wishLen > 0.05 && p.grapple && !p.grapple.roof && !input.reel) {
    // swinging: steering along the swing (across the line) pumps it, with no cap below maxHorizontal, so swings build
    // speed and height
    const gr = p.grapple;
    let ux = gr.x - p.x, uy = gr.y - (p.y + T.ropeAttach), uz = gr.z - p.z;
    const ul = Math.hypot(ux, uy, uz) || 1; ux /= ul; uy /= ul; uz /= ul;
    const along = wishX * ux + wishZ * uz;
    p.vx += (wishX - along * ux) * T.swingAccel * dt;
    p.vy += (-along * uy) * T.swingAccel * dt;
    p.vz += (wishZ - along * uz) * T.swingAccel * dt;
  } else if (wishLen > 0.05) {
    const wdx = wishX / wishLen, wdz = wishZ / wishLen;
    const add = T.runSpeed * wishLen - (p.vx * wdx + p.vz * wdz);
    if (add > 0) {
      const acc = Math.min(add, (p.grapple ? T.swingAccel : T.airAccel) * dt);
      p.vx += wdx * acc; p.vz += wdz * acc;
    }
  }

  // Jumping.
  if (p.jumpBuffer > 0) {
    if (p.grounded || p.coyote > 0) {
      p.vy = T.jumpSpeed; p.grounded = false; p.coyote = 0; p.jumpBuffer = 0;
      p.events.push('jump');
    } else if (p.grapple) {
      releaseGrapple(p);
      p.vy = Math.max(p.vy, 0) + T.grappleJumpUp; p.jumpBuffer = 0;
      p.events.push('launch');
    } else if (p.wallClimb) {
      // kick back off a wall you're climbing: out and up, ready to grapple
      p.vx = p.wallNx * T.wallJumpOut * 0.8; p.vz = p.wallNz * T.wallJumpOut * 0.8;
      p.vy = T.jumpSpeed;
      p.wallRunBlocked = p.wallBoxId; p.wallBlockT = T.wallRegrab; p.wallClimb = false; p.wallContactAge = 99; p.jumpBuffer = 0;
      p.events.push('walljump');
    } else if (p.wallRun || p.wallContactAge < T.wallJumpGrace) {
      p.vx += p.wallNx * T.wallJumpOut; p.vz += p.wallNz * T.wallJumpOut;
      p.vy = T.wallJumpUp;
      p.wallRunBlocked = p.wallBoxId; p.wallBlockT = T.wallRegrab; p.wallRun = false; p.wallContactAge = 99; p.jumpBuffer = 0;
      p.events.push('walljump');
    }
  }

  // Gravity. Flat wall runs: no height gained or lost while on the wall.
  if (p.wallRun) p.vy = 0;
  else if (p.wallClimb) p.vy = wishLen < 0.1 ? 0 : T.wallClimbSpeed;   // no input: cling to the wall
  else p.vy = Math.max(p.vy - T.gravity * dt, -T.maxFall);

  // Grapple: reel in and pull toward the anchor.
  // A roof hook (or Shift held, or the first moment of a swing started on the ground) reels in and pulls toward the
  // anchor. Otherwise the line keeps its length and you swing on it.
  if (p.grapple) {
    const gr = p.grapple;
    if (gr.yank > 0) {
      gr.yank = Math.max(0, gr.yank - dt);
      gr.len = Math.max(gr.yankLen, gr.len - T.grappleYankReel * dt);
      if (gr.len <= gr.yankLen) gr.yank = 0;
    } else if (gr.roof || input.reel) {
      gr.len = Math.max(T.grappleMinLen, gr.len - T.grappleReel * dt);
      const dx = gr.x - p.x, dy = gr.y - (p.y + T.ropeAttach), dz = gr.z - p.z;
      const d = Math.hypot(dx, dy, dz);
      if (d > T.grappleMinLen) {
        p.vx += (dx / d) * T.grapplePull * dt; p.vy += (dy / d) * T.grapplePull * dt; p.vz += (dz / d) * T.grapplePull * dt;
      }
    }
  }

  const hs = Math.hypot(p.vx, p.vz);
  if (hs > T.maxHorizontal) { p.vx *= T.maxHorizontal / hs; p.vz *= T.maxHorizontal / hs; }

  // Move.
  const wasGrounded = p.grounded;
  const fallSpeed = -p.vy;
  p.grounded = false;
  p.groundId = null;
  moveWithCollision(p, world, p.vx * dt, p.vy * dt, p.vz * dt, wasGrounded, wishX, wishZ);
  if (p.mantle) { p.wallClimb = false; return; }
  if (p.wallClimb && p.vy < 0) {
    // a ceiling stopped the climb. Floor bands, sills and balconies stick out past the wall: lean out past them and
    // keep climbing. A roof slab or cornice: climb over its lip. A real overhang with no room on top: drop off.
    if (leanPast(p, world)) p.vy = T.wallClimbSpeed;
    else if (vaultOver(p, world, -p.wallNx, -p.wallNz, T.height + 2.2)) return;
    else { p.wallClimb = false; p.wallRunBlocked = p.wallBoxId; p.wallBlockT = 99; }
  }

  // Walking down a slope or off a low step: stay on the ground instead of falling a frame at a time.
  if (wasGrounded && !p.grounded && p.vy <= 0 && !p.grapple) {
    const s = world.surfaceBelow(p.x, p.y + 0.01, p.z, T.radius * 0.7);
    if (p.y - s.y <= T.groundSnap && spaceFree(world, p.x, s.y, p.z)) {
      p.y = s.y; p.vy = 0; p.grounded = true; p.groundId = s.box ? s.box.id : GROUND_ID;
    }
  }

  // Rope constraint: keep within the line length, drop outward speed.
  if (p.grapple) {
    const gr = p.grapple;
    const dx = gr.x - p.x, dy = gr.y - (p.y + T.ropeAttach), dz = gr.z - p.z;
    const d = Math.hypot(dx, dy, dz);
    if (d > gr.len) {
      const ux = dx / d, uy = dy / d, uz = dz / d;
      const corr = d - gr.len;
      const groundedBefore = p.grounded;
      moveWithCollision(p, world, ux * corr, uy * corr, uz * corr, false, 0, 0);
      p.grounded = p.grounded || groundedBefore;
      const outward = -(p.vx * ux + p.vy * uy + p.vz * uz);
      if (outward > 0) { p.vx += ux * outward; p.vy += uy * outward; p.vz += uz * outward; }
    }
  }

  if (p.grapple?.roof && !p.grounded && climbOntoRoof(p, world)) return;

  if (p.grounded) {
    if (!wasGrounded) { p.events.push('land'); p.landSpeed = fallSpeed; }
    p.coyote = T.coyoteTime;
    p.wallRun = false; p.wallRunTime = 0; p.wallRunBlocked = -2; p.airTime = 0;
  } else {
    p.airTime += dt;
  }

  // Stick to a wall you steer toward in the air, so grabbing walls is forgiving.
  if (!p.grounded && !p.grapple && !p.wallRun && !p.wallClimb && p.wallContactAge > 0.05 && wishLen > 0.3) {
    const wdx = wishX / wishLen, wdz = wishZ / wishLen;
    const hit = world.raycast(p.x, p.y + T.height * 0.5, p.z, wdx, 0, wdz, T.radius + T.wallStick);
    if (hit && hit.ny === 0 && hit.t > T.radius) {
      const go = hit.t - T.radius + 0.02;
      moveWithCollision(p, world, wdx * go, 0, wdz * go, false, wishX, wishZ);
      if (p.mantle) return;
    }
  }

  // Wall climb / wall run start and end. Push into a wall taller than a mantle to run straight up it (from the ground
  // or the air); move along a wall in the air to run along it, keeping your height.
  const canGrab = p.wallBoxId !== p.wallRunBlocked || p.wallBlockT <= 0;
  // swinging into a wall sticks you to it (the line lets go): cling there, or climb if you push into it
  const swingHit = p.grapple && !p.grapple.roof && !input.reel && p.wallContactAge < 0.06 && wallAbove(p, world);
  if (swingHit) { releaseGrapple(p); p.grappleCooldown = 0; }
  if (!p.grapple && p.wallContactAge < 0.06 && canGrab && !p.wallClimb) {
    const into = -(wishX * p.wallNx + wishZ * p.wallNz);
    if ((into > 0.45 || swingHit) && wallAbove(p, world)) {
      p.wallClimb = true; p.wallRun = false; p.grounded = false; p.vy = wishLen < 0.1 ? 0 : T.wallClimbSpeed;
      p.events.push('wallclimb');
    } else if (!p.grounded && !p.wallRun) {
      const tx = -p.wallNz, tz = p.wallNx;
      const along = Math.abs(p.vx * tx + p.vz * tz);
      const away = wishX * p.wallNx + wishZ * p.wallNz;
      if (along >= T.wallRunMinSpeed && p.vy > -12 && away < 0.3) {
        p.wallRun = true; p.wallRunTime = 0; p.vy = 0;
        p.events.push('wallrun');
      }
    }
  }
  if (p.wallClimb) {
    const into = -(wishX * p.wallNx + wishZ * p.wallNz);
    if (p.wallContactAge > 0.1) {
      // ran off the top (or past the wall's end): step onto whatever is just ahead, or vault forward over it
      if (vaultOver(p, world, -p.wallNx, -p.wallNz, T.mantleHeight)) return;
      p.wallClimb = false;
      p.vx = -p.wallNx * 5; p.vz = -p.wallNz * 5; p.vy = Math.max(p.vy, 5);
      p.events.push('vault');
    } else if ((wishLen > 0.1 && into < -0.2) || p.grapple) {   // steer away from the wall to drop off
      p.wallClimb = false; p.wallRunBlocked = p.wallBoxId; p.wallBlockT = T.wallRegrab;
    }
  }
  if (p.wallRun) {
    p.wallRunTime += dt;
    const away = wishX * p.wallNx + wishZ * p.wallNz;
    if (p.wallRunTime > T.wallRunMaxTime || p.wallContactAge > 0.12 || p.grounded || p.grapple || away > 0.6) {
      p.wallRun = false; p.wallRunBlocked = p.wallBoxId; p.wallBlockT = T.wallRegrab;
    }
  }

  const speed = Math.hypot(p.vx, p.vz);
  if (p.wallClimb) p.facing = Math.atan2(-p.wallNx, -p.wallNz);
  else if (p.wallRun || speed > 0.6) p.facing = Math.atan2(p.vx, p.vz);
}

/**
 * Reeled up to a roof you are hooked on: climb over its edge. Runs when your feet are within mantle reach below the
 * roof and you are next to its footprint, so a line hooked over a ledge always ends on the roof, not hanging under
 * it. Looks for standing room from 0.8 to 3 m in from where you are, toward the hook (over a parapet if need be).
 */
function climbOntoRoof(p, world) {
  const T = TUNING, b = p.grapple.roof;
  const below = b.maxY - p.y;
  if (below <= 0.05 || below > T.mantleHeight + 0.4) return false;
  const nx = Math.max(b.minX, Math.min(b.maxX, p.x)), nz = Math.max(b.minZ, Math.min(b.maxZ, p.z));
  if (Math.hypot(p.x - nx, p.z - nz) > T.radius + 0.9) return false;
  let dx = p.grapple.x - p.x, dz = p.grapple.z - p.z;
  const dl = Math.hypot(dx, dz);
  if (dl < 1e-3) { dx = (b.minX + b.maxX) / 2 - p.x; dz = (b.minZ + b.maxZ) / 2 - p.z; }
  const l = Math.hypot(dx, dz) || 1;
  dx /= l; dz /= l;
  for (const inset of [0.8, 1.3, 1.9, 2.5, 3.1]) {
    const tx = p.x + dx * (Math.hypot(p.x - nx, p.z - nz) + inset), tz = p.z + dz * (Math.hypot(p.x - nx, p.z - nz) + inset);
    const s = world.surfaceBelow(tx, b.maxY + 2.2, tz, T.radius * 0.7);
    if (s.y < b.maxY - 0.3 || s.y > b.maxY + T.stepHeight) continue;
    if (!spaceFree(world, tx, s.y + 0.001, tz)) continue;
    p.grapple = null; p.wallRun = false; p.wallClimb = false;
    p.mantle = { t: 0, fx: p.x, fy: p.y, fz: p.z, tx, ty: s.y + 0.001, tz, dirX: dx, dirZ: dz };
    p.events.push('mantle');
    return true;
  }
  return false;
}

/** Is there wall in front of you above mantle reach? (then pushing into it climbs it rather than mantling) */
function wallAbove(p, world) {
  const T = TUNING, fx = p.x - p.wallNx * (T.radius + 0.3), fz = p.z - p.wallNz * (T.radius + 0.3);
  const y = p.y + T.mantleHeight + 0.3;
  return world.query(fx - 0.1, y, fz - 0.1, fx + 0.1, y + 0.2, fz + 0.1, leanScratch).length > 0;
}

/** Climbing into the underside of something that sticks out up to 1.2 m (a floor band, a sill, a balcony): step out past it. */
const leanScratch = [];
function leanPast(p, world) {
  for (const k of [0.12, 0.25, 0.4, 0.55, 0.7, 0.85, 1.0, 1.2]) {
    const tx = p.x + p.wallNx * k, tz = p.z + p.wallNz * k;
    if (spaceFree(world, tx, p.y + 0.12, tz)) { p.x = tx; p.z = tz; p.y += 0.12; return true; }
  }
  return false;
}

/**
 * Climb over the top of a wall you're on: look for standing room 0.5 to 3 m ahead (in dirX/dirZ) whose surface is
 * above your feet and at most maxRise up, and mantle onto it. Gets you past roof slabs and cornices that stick out.
 */
function vaultOver(p, world, dirX, dirZ, maxRise) {
  const T = TUNING;
  for (const ahead of [0.5, 0.9, 1.4, 2.0, 2.7, 3.4]) {
    const tx = p.x + dirX * (T.radius + ahead), tz = p.z + dirZ * (T.radius + ahead);
    const s = world.surfaceBelow(tx, p.y + maxRise + 0.01, tz, T.radius * 0.7);
    if (s.y <= p.y + 0.05 || s.y > p.y + maxRise) continue;
    if (!spaceFree(world, tx, s.y + 0.001, tz)) continue;
    p.grapple = null; p.wallRun = false; p.wallClimb = false;
    p.mantle = { t: 0, fx: p.x, fy: p.y, fz: p.z, tx, ty: s.y + 0.001, tz, dirX, dirZ };
    p.events.push('mantle');
    return true;
  }
  return false;
}

function releaseGrapple(p) {
  p.grapple = null;
  p.grappleCooldown = TUNING.grappleCooldown;
  p.events.push('release');
}

function stepMantle(p, dt) {
  const m = p.mantle;
  m.t += dt / TUNING.mantleTime;
  const t = Math.min(1, m.t);
  const up = Math.min(1, t / 0.65), fwd = Math.max(0, (t - 0.35) / 0.65);
  const eUp = 1 - (1 - up) * (1 - up), eF = fwd * fwd * (3 - 2 * fwd);
  p.y = m.fy + (m.ty - m.fy) * eUp;
  p.x = m.fx + (m.tx - m.fx) * eF;
  p.z = m.fz + (m.tz - m.fz) * eF;
  p.vx = p.vy = p.vz = 0;
  if (t >= 1) {
    p.mantle = null; p.grounded = true; p.coyote = TUNING.coyoteTime;
    p.vx = m.dirX * 6; p.vz = m.dirZ * 6; p.vy = 0;
    p.wallRun = false; p.wallRunTime = 0; p.wallRunBlocked = -2;
  }
}

const moveScratch = [];
function moveWithCollision(p, world, dx, dy, dz, onGround, wishX, wishZ) {
  const len = Math.hypot(dx, dy, dz);
  const steps = Math.max(1, Math.ceil(len / 0.25));
  const sx = dx / steps, sy = dy / steps, sz = dz / steps;
  for (let i = 0; i < steps; i++) {
    if (sx !== 0) moveAxis(p, world, 0, sx, onGround || p.grounded, wishX, wishZ);
    if (p.mantle) return;
    if (sz !== 0) moveAxis(p, world, 2, sz, onGround || p.grounded, wishX, wishZ);
    if (p.mantle) return;
    if (sy !== 0) moveAxis(p, world, 1, sy, onGround, wishX, wishZ);
  }
}

function moveAxis(p, world, axis, delta, onGround, wishX, wishZ) {
  const T = TUNING, r = T.radius;
  const px0 = p.x, pz0 = p.z;
  if (axis === 0) p.x += delta; else if (axis === 1) p.y += delta; else p.z += delta;

  const bnd = world.bounds;
  if (axis === 0 && (p.x - r < bnd.minX || p.x + r > bnd.maxX)) { p.x = Math.min(bnd.maxX - r, Math.max(bnd.minX + r, p.x)); p.vx = 0; }
  if (axis === 2 && (p.z - r < bnd.minZ || p.z + r > bnd.maxZ)) { p.z = Math.min(bnd.maxZ - r, Math.max(bnd.minZ + r, p.z)); p.vz = 0; }

  // Terrain surface.
  const g = groundUnder(world, p.x, p.z);
  if (axis === 1) {
    if (p.y < g) {
      p.y = g;
      if (delta < 0) { p.vy = 0; p.grounded = true; p.groundId = GROUND_ID; }
    }
  } else if (p.y < g - 0.001) {
    const rise = g - p.y;
    if (rise <= T.stepHeight + 0.02) {
      p.y = g;                                  // terrain plates and curbs: step up
    } else {
      // A terrain cliff taller than a step: blocked like a wall.
      if (axis === 0) { p.x = px0; p.vx = 0; } else { p.z = pz0; p.vz = 0; }
      return;
    }
  }

  const hits = overlaps(world, p.x, p.y, p.z, moveScratch);
  if (hits.length === 0) return;

  if (axis === 1) {
    if (delta < 0) {
      let top = -Infinity, topBox = null;
      for (const b of hits) if (b.maxY > top) { top = b.maxY; topBox = b; }
      p.y = top; p.vy = Math.max(0, p.vy); p.grounded = true; p.groundId = topBox.id;
    } else {
      let bottom = Infinity;
      for (const b of hits) bottom = Math.min(bottom, b.minY);
      p.y = bottom - T.height;
      p.vy = Math.min(0, p.vy) - 0.1;
    }
    return;
  }

  // Horizontal: try stepping up a low obstacle first.
  let highest = -Infinity;
  for (const b of hits) highest = Math.max(highest, b.maxY);
  const rise = highest - p.y;
  if (onGround && rise > 0 && rise <= T.stepHeight && spaceFree(world, p.x, highest + 0.001, p.z)) { p.y = highest; return; }

  // Blocked: push back out against the nearest face.
  let blocker = hits[0];
  if (axis === 0) {
    let pos = p.x;
    for (const b of hits) {
      const target = delta > 0 ? b.minX - r : b.maxX + r;
      if (delta > 0 ? target < pos : target > pos) { pos = target; blocker = b; }
    }
    p.x = pos; p.vx = 0;
  } else {
    let pos = p.z;
    for (const b of hits) {
      const target = delta > 0 ? b.minZ - r : b.maxZ + r;
      if (delta > 0 ? target < pos : target > pos) { pos = target; blocker = b; }
    }
    p.z = pos; p.vz = 0;
  }
  const nx = axis === 0 ? -Math.sign(delta) : 0;
  const nz = axis === 2 ? -Math.sign(delta) : 0;

  // Mantle onto a ledge you are pushing into (or being reeled into on the line).
  const ledge = blocker.maxY - p.y;
  const into = -(wishX * nx + wishZ * nz);
  const pushing = into > 0.5 || (p.grapple !== null && p.grapple.boxId === blocker.id);
  if (ledge > T.stepHeight && ledge <= T.mantleHeight && pushing && p.vy < 12) {
    const tx = p.x - nx * (r + 0.45), tz = p.z - nz * (r + 0.45), ty = blocker.maxY + 0.001;
    if (spaceFree(world, tx, ty, tz) && spaceFree(world, p.x, ty, p.z)) {
      p.grapple = null; p.wallRun = false; p.wallClimb = false;
      p.mantle = { t: 0, fx: p.x, fy: p.y, fz: p.z, tx, ty, tz, dirX: -nx, dirZ: -nz };
      p.events.push('mantle');
      return;
    }
  }

  // recorded on the ground too, so running into a tall wall starts a climb
  p.wallNx = nx; p.wallNz = nz; p.wallBoxId = blocker.id; p.wallContactAge = 0;
}

/**
 * Solid collision boxes from a building's generated parts (buildings.api.getParts().parts): drops liners, thin trim,
 * window frames and decals (anything under 0.6 m thick or 0.5 m^3), and boxes wholly inside another kept box.
 */
export function solidBoxes(parts) {
  const keep = [];
  for (const p of parts) {
    if (p.liner || p.hidden) continue;
    const dx = p.max[0] - p.min[0], dy = p.max[1] - p.min[1], dz = p.max[2] - p.min[2];
    if (Math.min(dx, dz) < 0.6 || dy < 0.25 || Math.max(dx, dz) < 1.0 || dx * dy * dz < 0.5) continue;
    keep.push({ minX: p.min[0], minY: p.min[1], minZ: p.min[2], maxX: p.max[0], maxY: p.max[1], maxZ: p.max[2] });
  }
  const e = 0.02;
  return keep.filter((a, i) => !keep.some((b, j) => j !== i &&
    a.minX >= b.minX - e && a.minY >= b.minY - e && a.minZ >= b.minZ - e &&
    a.maxX <= b.maxX + e && a.maxY <= b.maxY + e && a.maxZ <= b.maxZ + e &&
    // of two identical boxes keep the first
    !(j > i && a.minX === b.minX && a.maxX === b.maxX && a.minY === b.minY && a.maxY === b.maxY && a.minZ === b.minZ && a.maxZ === b.maxZ)));
}

// --- third-person camera ----------------------------------------------------------------------------------
// Kept here (not in index.js) so tools/check-courier-sim.mjs can test it. The camera sits behind and to the right
// of the courier's head; it must never end up inside a building, because the inside of a part is drawn as a dark
// block filling the screen. Rays that start inside a box report no hit, so every ray here starts at the head,
// which the courier's own collision keeps out of walls.
// clear: how far the camera stays from every wall. The near clip plane (0.15 m) has corners about 0.25 m from the
// camera at courier mode's field of view; any wall closer than that is cut open and its dark inside shows.
export const CAMERA = { pivotY: 1.35, shoulder: 0.55, wallGap: 0.3, minDist: 0.2, floorGap: 0.35, clear: 0.3 };

/** Pivot and look direction for a courier standing at foot, plus how far back the camera can go (≤ want). */
export function cameraRig(world, foot, yaw, pitch, want) {
  const cp = Math.cos(pitch);
  const dir = { x: Math.sin(yaw) * cp, y: -Math.sin(pitch), z: Math.cos(yaw) * cp };
  const hx = foot.x, hy = foot.y + CAMERA.pivotY, hz = foot.z;
  const sx = -Math.cos(yaw), sz = Math.sin(yaw);
  const side = world.raycast(hx, hy, hz, sx, 0, sz, CAMERA.shoulder + CAMERA.wallGap);
  const s = side ? Math.max(0, side.t - CAMERA.wallGap) : CAMERA.shoulder;
  const pivot = { x: hx + sx * s, y: hy, z: hz + sz * s };
  const back = world.raycast(pivot.x, pivot.y, pivot.z, -dir.x, -dir.y, -dir.z, want + CAMERA.wallGap);
  const reach = back ? Math.max(CAMERA.minDist, back.t - CAMERA.wallGap) : want;
  return { pivot, dir, reach };
}

/** Camera position dist behind the rig's pivot, kept above the ground and out of buildings. */
export function placeCamera(world, rig, dist, out = {}) {
  const { pivot, dir } = rig;
  out.x = pivot.x - dir.x * dist; out.y = pivot.y - dir.y * dist; out.z = pivot.z - dir.z * dist;
  const floor = world.groundAt(out.x, out.z) + CAMERA.floorGap;
  if (out.y < floor) out.y = floor;
  // the floor lift or the eased distance can still put the camera behind a wall: pull it back along the segment
  const dx = out.x - pivot.x, dy = out.y - pivot.y, dz = out.z - pivot.z, len = Math.hypot(dx, dy, dz);
  if (len > 1e-6) {
    const hit = world.raycast(pivot.x, pivot.y, pivot.z, dx / len, dy / len, dz / len, len + CAMERA.wallGap);
    if (hit) {
      const k = Math.max(0, hit.t - CAMERA.wallGap) / len;
      if (k < 1) { out.x = pivot.x + dx * k; out.y = pivot.y + dy * k; out.z = pivot.z + dz * k; }
    }
  }
  keepClear(world, out, CAMERA.clear);
  return out;
}

const _near = [];
/**
 * Moves p until no box is within r of it: the rays above only keep the camera's centre out of walls, but a wall
 * beside it, or one right behind it when the courier presses against it, still cuts the near clip plane.
 */
export function keepClear(world, p, r) {
  for (let pass = 0; pass < 6; pass++) {
    const near = world.query(p.x - r, p.y - r, p.z - r, p.x + r, p.y + r, p.z + r, _near);
    let moved = false;
    for (const b of near) {
      const cx = Math.min(Math.max(p.x, b.minX), b.maxX), cy = Math.min(Math.max(p.y, b.minY), b.maxY), cz = Math.min(Math.max(p.z, b.minZ), b.maxZ);
      const dx = p.x - cx, dy = p.y - cy, dz = p.z - cz, d = Math.hypot(dx, dy, dz);
      if (d >= r - 1e-4) continue;
      if (d > 1e-6) { const k = (r - d) / d + 1e-4; p.x += dx * k; p.y += dy * k; p.z += dz * k; }
      else {
        // centre inside the box: out through the nearest face
        const opts = [[p.x - b.minX, 'x', b.minX - r], [b.maxX - p.x, 'x', b.maxX + r], [p.y - b.minY, 'y', b.minY - r],
          [b.maxY - p.y, 'y', b.maxY + r], [p.z - b.minZ, 'z', b.minZ - r], [b.maxZ - p.z, 'z', b.maxZ + r]];
        let best = opts[0];
        for (const o of opts) if (o[0] < best[0]) best = o;
        p[best[1]] = best[2];
      }
      moved = true;
    }
    if (!moved) break;
  }
  const floor = world.groundAt(p.x, p.z) + CAMERA.floorGap;
  if (p.y < floor) p.y = floor;
  return p;
}
