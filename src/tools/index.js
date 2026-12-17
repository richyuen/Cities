// tools — interactive glue between pointer/keyboard input and world mutations. Listens to `ui`'s `tool:selected`
// events, raycasts the canvas, and drives other modules' public APIs (roads.addRoad via ctx.world, zoning,
// props, simulation, audio) to place/remove content. Renders only a handful of translucent ghost meshes.
//
// Isolation: every optional collaborator (`ui`, `simulation`, `audio`, `props`, `buildings`, `zoning`) is looked
// up fresh via `ctx.modules.get(id)` and guarded with `?.status === 'ok'` before use — this module must keep
// working (placing roads/zones, bulldozing) even when any of them is missing/failed. That is exactly the
// situation its own showcase runs under: `?showcase=tools` only loads terrain/roads(/zoning)+environment+effects,
// so ui/simulation/audio/props/buildings are all absent there even though they exist in the full game.
import * as THREE from 'three';
import { stageShowcase, ghostEmissiveIntensity } from './showcase.js';

// `zoning` has shipped in this build, but mirror the TERRAIN_PRESENT pattern roads/index.js uses anyway: declare
// the dep only when a loader for it actually exists (import.meta.glob sees its src/zoning/index.js). This way,
// if zoning is ever reverted/missing again (e.g. mid-development on another agent's branch), the registry never
// marks `tools` "skipped: deps not ok: zoning" for a module this one merely *uses optionally* everywhere else.
const ZONING_PRESENT = Object.keys(import.meta.glob('../zoning/index.js')).length > 0;

const PRICE_PER_M = { street: 100, avenue: 200, highway: 400, path: 20 };
const FALLBACK_WIDTH = { street: 8, avenue: 16, highway: 16, path: 3 };
const ROAD_LABEL = { street: 'Street', avenue: 'Avenue', highway: 'Highway', path: 'Path' };
const ROAD_EDIT_MIN_COVERAGE = 0.85;   // matches World.planRoadEdit's own edit threshold
const ONEWAY_FEE = 0.2;                // re-striping fee (fraction of the kind price) when only the direction changes
const ZONE_LABEL = { r: 'Residential', c: 'Commercial', i: 'Industrial' };
const AREA_LABEL = { park: 'Park', trees: 'Trees', plaza: 'Plaza' };
const MIN_ROAD_LEN = 4; // meters — shorter drags are treated as a no-op tap, not an error
const BRIDGE_MAX_SPAN_M = 200; // longest contiguous run of water a bridge may cross in one drag
const BRIDGE_COST_MULTIPLIER = 3; // construction premium applied to a road drag that crosses water
// Fixed-footprint civic structures, placed with a single click (not drag-painted like roads/zones/areas).
const UTILITY_DEF = {
  power: { kind: 'power_plant', label: 'Power Plant', w: 3, d: 3, cost: 8000 },
  water: { kind: 'water_tower', label: 'Water Tower', w: 2, d: 2, cost: 4000 },
  firedept: { kind: 'fire_department', label: 'Fire Department', w: 2, d: 2, cost: 6000 },
  police: { kind: 'police_station', label: 'Police Station', w: 2, d: 2, cost: 5000 },
  school: { kind: 'school', label: 'School', w: 2, d: 2, cost: 5000 },
  hospital: { kind: 'hospital', label: 'Hospital', w: 2, d: 2, cost: 8000 },
};

const S = {
  ctx: null, rng: null, group: null, raycaster: null, ghosts: null,
  tool: null, drag: null, pointerId: null, clickStart: null, selectedBuildingId: null,
  pointer: { over: false, lastClient: null },
  touches: new Set(), multiTouch: false, // fingers down on the map; a second finger hands the gesture to the camera
  showcaseExtra: null, oneWay: false,
  unsub: [], onPointerDown: null, onPointerMove: null, onPointerUp: null, onPointerLeave: null, onKeyDown: null,
};

// ---- small pure-ish helpers (no DOM/event access) --------------------------------------------------------

function uiApi(ctx) { const m = ctx.modules.get('ui'); return m?.status === 'ok' ? m.api : null; }
function zoningApi(ctx) { const m = ctx.modules.get('zoning'); return m?.status === 'ok' ? m.api : null; }
function transitApi(ctx) { const m = ctx.modules.get('transit'); return m?.status === 'ok' ? m.api : null; }
function notify(msg, kind = 'info') { uiApi(S.ctx)?.notify?.(msg, kind); }
function safeCall(fn, fallback = null) { try { return fn(); } catch (_) { return fallback; } }

function fail(msg, worldPos) {
  const ctx = S.ctx;
  uiApi(ctx)?.notify?.(msg, 'error');
  const audio = ctx.modules.get('audio');
  if (audio?.status === 'ok') {
    try {
      const p = worldPos ? { x: worldPos.x, y: (worldPos.y ?? ctx.world.getHeight(worldPos.x, worldPos.z)) + 1, z: worldPos.z } : null;
      audio.api?.play?.('error', p);
    } catch (_) { /* isolation: never let a missing/broken audio api break tools */ }
  }
}

function toolKindOf(tool) {
  if (!tool) return null;
  if (tool.startsWith('road:')) return { group: 'road', kind: tool.slice(5) };
  if (tool.startsWith('zone:')) { const z = tool.slice(5); return { group: 'zone', zone: z === 'none' ? null : z }; }
  if (tool === 'park' || tool === 'trees' || tool === 'plaza') return { group: 'area', areaKind: tool };
  if (tool.startsWith('utility:')) { const k = tool.slice(8); return UTILITY_DEF[k] ? { group: 'stamp', utilKind: k } : null; }
  if (tool.startsWith('transit:')) return { group: 'transit', transitKind: tool.slice(8) };
  if (tool === 'bulldoze') return { group: 'bulldoze' };
  if (tool === 'select') return { group: 'select' };
  if (tool === 'hazard:tornado' || tool === 'hazard:kaiju' || tool === 'hazard:pancake') return { group: 'hazard' };
  if (tool === 'hazard:fire' || tool === 'hazard:burglary') return { group: 'hazard' };
  if (tool === 'play:courier') return { group: 'play' };
  return null;
}

// 'r' uses 'lime' rather than the palette's 'transGreen' (a near-colourless sage, #84B68D) — r1 review: up close,
// mid-drag (the range that matters most), transGreen read as almost the same pale mint-grey as the ground studs
// underneath it, no crisp "buildable" statement. 'lime' (#A5CA18) is a saturated yellow-green with real punch
// through the glass() tint, unmistakable as a positive/valid signal at any range. See ghostMat() below for the
// matching emissive boost that makes it glow, not just sit flat, at night.
function zoneColorFor(zone) { return zone === 'r' ? 'lime' : zone === 'c' ? 'transBlue' : zone === 'i' ? 'transYellow' : 'transRed'; }

function gridSnap(world, x, z) {
  const cs = world.cellSize;
  return { x: world.minX + Math.round((x - world.minX) / cs) * cs, z: world.minZ + Math.round((z - world.minZ) / cs) * cs };
}

/** Snap a road endpoint to nearby existing road geometry (for junctions): a node first — exact, and dead-end
 * nodes are reachable across their visible cul-de-sac bulb — then a point on the nearest centreline (split),
 * else the 8 m cell grid. */
function snapRoadPoint(ctx, x, z) {
  const roads = ctx.modules.get('roads');
  if (roads?.status === 'ok') {
    try {
      if (typeof roads.api?.snapToNode === 'function') {
        const n = roads.api.snapToNode(x, z);
        if (n) return { x: n.x, z: n.z };
      }
      if (typeof roads.api?.snapToRoad === 'function') {
        const s = roads.api.snapToRoad(x, z, 6);
        if (s) return { x: s.x, z: s.z };
      }
    } catch (_) { /* fall through to grid snap */ }
  }
  return gridSnap(ctx.world, x, z);
}

/** Samples a-b every ~8m. A path may cross water as a bridge, but only if both ends anchor on dry land and no
 * single contiguous water run is longer than BRIDGE_MAX_SPAN_M — otherwise it's rejected like any other water
 * block. `crossesWater` tells the caller whether to mark the resulting edge as a bridge / charge the premium. */
function roadCrossingInfo(ctx, a, b) {
  const world = ctx.world;
  const dx = b.x - a.x, dz = b.z - a.z, len = Math.hypot(dx, dz) || 1;
  const steps = Math.max(1, Math.ceil(len / 8));
  const stepLen = len / steps;
  let crossesWater = false, ok = true, waterRun = 0, maxWaterRun = 0;
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    const c = world.cellAtWorld(a.x + dx * t, a.z + dz * t);
    if (!c) { ok = false; break; }
    const isWater = c.type === 'water';
    if (isWater) {
      crossesWater = true;
      waterRun += s === 0 ? 0 : stepLen;
      maxWaterRun = Math.max(maxWaterRun, waterRun);
      if (s === 0 || s === steps) ok = false; // must anchor on dry land at both ends
    } else {
      waterRun = 0;
    }
  }
  if (maxWaterRun > BRIDGE_MAX_SPAN_M) ok = false;
  return { ok, crossesWater };
}

function roadPathBuildable(ctx, a, b) { return roadCrossingInfo(ctx, a, b).ok; }

/** True when the carriageway would be paved over a cell that already has a building on it. Road and building
 * meshes overlapping each other is exactly the "roads overlap" artefact players see; the game's convention is
 * that you bulldoze first (same as fixed-footprint utility placement, see stampBuildable). */
function roadBuildingBlocked(ctx, a, b, kind) {
  const world = ctx.world;
  const roads = ctx.modules.get('roads');
  let half = (FALLBACK_WIDTH[kind] || 8) / 2;
  if (roads?.status === 'ok' && typeof roads.api?.roadWidth === 'function') { try { half = roads.api.roadWidth(kind) / 2; } catch (_) { /* keep fallback */ } }
  const dx = b.x - a.x, dz = b.z - a.z, len = Math.hypot(dx, dz) || 1;
  const nx = -dz / len, nz = dx / len;
  const steps = Math.max(1, Math.ceil(len / 4));
  const lat = Math.max(1, Math.ceil((half - 0.1) / 4));
  for (let s = 0; s <= steps; s++) {
    const t = s / steps, cx = a.x + dx * t, cz = a.z + dz * t;
    for (let o = -lat; o <= lat; o++) {
      const u = (o / lat) * Math.max(0.1, half - 0.1);
      const c = world.cellAtWorld(cx + nx * u, cz + nz * u);
      if (c && c.buildingId) return true;
    }
  }
  return false;
}

/** The read-only in-place edit verdict for a drag, or null when the drag is a new build (or is not on a road at
 * all). Thin wrapper over World.planRoadEdit with the tools' own coverage bar. */
function roadEditPlan(ctx, a, b, kind) {
  if (typeof ctx.world.planRoadEdit !== 'function') return null;
  const plan = safeCall(() => ctx.world.planRoadEdit(a, b, kind), null);
  if (!plan || plan.coverage < ROAD_EDIT_MIN_COVERAGE) return null;
  return plan;
}

/** Cost + change flags of applying `kind`/`oneway` to a plan's chain. Upgrades charge the positive price
 * difference; a direction-only change charges a small re-striping fee. Downgrades are free. `e.flow` is the
 * edge's current one-way flow **along the drag** (the plan normalizes edge orientation to the drag). */
function roadEditCost(plan, kind, oneway) {
  const price = PRICE_PER_M[kind] ?? 100;
  const want = oneway ? 1 : 0;
  let cost = 0, kindChanged = false, dirChanged = false;
  for (const e of plan.edges) {
    const covered = e.covered ?? e.length;
    const oldPrice = PRICE_PER_M[e.kind] ?? 100;
    if (e.kind !== kind) { kindChanged = true; cost += Math.max(0, covered * (price - oldPrice)); }
    if ((e.flow | 0) !== want) { dirChanged = true; if (e.kind === kind) cost += covered * price * ONEWAY_FEE; }
  }
  return { cost: Math.round(cost), kindChanged, dirChanged };
}

function roadGhostGeom(ctx, kind, a, b) {
  const dx = b.x - a.x, dz = b.z - a.z;
  const length = Math.hypot(dx, dz);
  const roads = ctx.modules.get('roads');
  let width = FALLBACK_WIDTH[kind] || 8;
  if (roads?.status === 'ok' && typeof roads.api?.footprintWidth === 'function') { try { width = roads.api.footprintWidth(kind); } catch (_) { /* keep fallback */ } }
  let points = [a, b];
  const oneway = S.oneWay && kind !== 'path';
  const label = `${oneway ? 'One-way ' : ''}${ROAD_LABEL[kind] || kind}`;
  const plan = roadEditPlan(ctx, a, b, kind);
  let mode = 'new', valid, cost, status;
  if (plan) {
    // drag-over edit: upgrade/downgrade the road beneath (or set its one-way direction)
    mode = 'edit';
    cost = 0;
    if (plan.blocked === 'building') { valid = false; status = `${label} edit blocked — bulldoze the building first`; }
    else if (plan.blocked === 'water') { valid = false; status = `${label} edit blocked — water in the way`; }
    else {
      const e = roadEditCost(plan, kind, oneway);
      cost = e.cost;
      valid = length >= MIN_ROAD_LEN && (e.kindChanged || e.dirChanged);
      if (!valid) status = `Already ${oneway ? 'a one-way ' : 'a '}${ROAD_LABEL[kind] || kind}`;
      else if (currentMoney(ctx) < cost) { valid = false; status = `Insufficient funds — need $${cost.toLocaleString()}`; }
      else status = `${label} upgrade: ${Math.round(length)} m, ${priceText(ctx, cost)}`;
    }
  } else if (length < MIN_ROAD_LEN) {
    valid = false; cost = 0; status = `${label}: ${Math.round(length)} m`;
  } else {
    const crossing = roadCrossingInfo(ctx, a, b);
    const buildingBlocked = roadBuildingBlocked(ctx, a, b, kind);
    // the road is built through any junction it passes within reach of: draw the ghost along that same route
    if (typeof ctx.world.previewRoadRoute === 'function') points = safeCall(() => ctx.world.previewRoadRoute(a, b, kind, { bridge: crossing.crossesWater }), points);
    valid = crossing.ok && !buildingBlocked && !ctx.world.roadOverlapBlocked(a, b, kind);
    cost = Math.round(length * (PRICE_PER_M[kind] ?? 100) * (crossing.crossesWater ? BRIDGE_COST_MULTIPLIER : 1));
    if (valid && currentMoney(ctx) < cost) { valid = false; status = `Insufficient funds — need $${cost.toLocaleString()}`; }
    else status = `${label}: ${Math.round(length)} m, ${priceText(ctx, cost)}`;
  }
  return { length, width, points, valid, cost, mode, status };
}

const RIBBON_STEP = 8;       // metres between ghost cross-sections: one per cell, so the ribbon follows the ground
const RIBBON_MAX_SAMPLES = 400;
const RIBBON_BELOW = 0.05, RIBBON_ABOVE = 0.55; // the slab's bottom / top relative to the road surface

/** Road-surface height for the ghost at (x,z): an existing road's own surface near one (so a ghost joining a
 * raised road or running along a bridge sits on it), else the ground; never below the water. */
function ghostSurfaceY(ctx, x, z) {
  const roads = ctx.modules.get('roads');
  let y = null;
  if (roads?.status === 'ok' && typeof roads.api?.heightAt === 'function') y = safeCall(() => roads.api.heightAt(x, z), null);
  if (!Number.isFinite(y)) y = ctx.world.getHeight(x, z);
  const sea = Number.isFinite(ctx.world.seaLevel) ? ctx.world.seaLevel : 0;
  return Math.max(y, sea);
}

/** Cross-section centres [{ x, y, z }] along the polyline `points`, at most RIBBON_STEP apart and always
 * including the polyline's own vertices. */
function ribbonSamples(ctx, points) {
  const pts = [points[0]];
  for (const p of points) { const q = pts[pts.length - 1]; if (Math.hypot(p.x - q.x, p.z - q.z) > 0.01) pts.push(p); }
  if (pts.length < 2) pts.push({ x: pts[0].x + 0.05, z: pts[0].z }); // a press with no drag yet: a stub, as before
  let total = 0;
  for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
  const step = Math.max(RIBBON_STEP, total / (RIBBON_MAX_SAMPLES - pts.length - 1));
  const out = [];
  const push = (x, z) => out.push({ x, y: ghostSurfaceY(ctx, x, z), z });
  push(pts[0].x, pts[0].z);
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i - 1], q = pts[i];
    const n = Math.max(1, Math.ceil(Math.hypot(q.x - p.x, q.z - p.z) / step));
    for (let k = 1; k <= n; k++) push(p.x + (q.x - p.x) * k / n, p.z + (q.z - p.z) * k / n);
  }
  return out.slice(0, RIBBON_MAX_SAMPLES);
}

/** The road ghost's geometry: a slab swept along a centreline, 8 vertices per cross-section (each face owns its
 * pair, so faces shade flat) after the 8 of the two end caps. The index buffer is fixed; applyRibbon() rewrites
 * the positions and moves the draw range. */
function buildRibbonGeometry() {
  const nVerts = 8 + RIBBON_MAX_SAMPLES * 8;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(nVerts * 3), 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nVerts * 3), 3).setUsage(THREE.DynamicDrawUsage));
  // caps: 0 LB, 1 RB, 2 RT, 3 LT at the start, 4..7 the same at the end
  const idx = [0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6];
  // per cross-section: 0 LT 1 RT (top), 2 LB 3 RB (bottom), 4 LT 5 LB (left), 6 RT 7 RB (right)
  for (let i = 0; i + 1 < RIBBON_MAX_SAMPLES; i++) {
    const a = 8 + i * 8, b = a + 8;
    idx.push(a, a + 1, b + 1, a, b + 1, b);                 // top
    idx.push(a + 2, b + 3, a + 3, a + 2, b + 2, b + 3);     // bottom
    idx.push(a + 5, b + 4, b + 5, a + 5, a + 4, b + 4);     // left
    idx.push(a + 7, b + 7, b + 6, a + 7, b + 6, a + 6);     // right
  }
  geo.setIndex(idx);
  geo.setDrawRange(0, 0);
  geo.userData.samples = 0;
  return geo;
}

function normRect(d) { return { i0: Math.min(d.i0, d.i1), i1: Math.max(d.i0, d.i1), j0: Math.min(d.j0, d.j1), j1: Math.max(d.j0, d.j1) }; }

function rectCellCount(world, i0, j0, i1, j1) {
  let n = 0;
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (world.cellAt(i, j)) n++;
  return n;
}

/** `ctx.world.cells[].height` is averaged straight off the smooth heightField (see World._refreshCellHeights),
 * not the terrain module's rendered plate-quantized surface — so a ghost positioned from it can hover visibly
 * off the ground it's meant to be flush with. Prefer the same terrain.surfaceHeight groundHeightFn() uses for
 * raycasting, so every ghost's Y matches what's actually on screen; fall back to the cell-height average when
 * terrain isn't loaded. */
function rectBounds(ctx, i0, j0, i1, j1) {
  const world = ctx.world;
  const cs = world.cellSize;
  const x0 = world.minX + i0 * cs, x1 = world.minX + (i1 + 1) * cs;
  const z0 = world.minZ + j0 * cs, z1 = world.minZ + (j1 + 1) * cs;
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  const groundFn = groundHeightFn(ctx);
  let y;
  if (groundFn) {
    y = groundFn(cx, cz);
  } else {
    let sum = 0, n = 0;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const c = world.cellAt(i, j); if (c) { sum += c.height; n++; } }
    y = n ? sum / n : world.getHeight(cx, cz);
  }
  return { i0, j0, i1, j1, x0, x1, z0, z1, cx, cz, w: x1 - x0, d: z1 - z0, y };
}

function cellBuildable(ctx, i, j) {
  const terr = ctx.modules.get('terrain');
  if (terr?.status === 'ok' && typeof terr.api?.isBuildable === 'function') { try { return terr.api.isBuildable(i, j); } catch (_) { /* fall through */ } }
  const c = ctx.world.cellAt(i, j);
  return !!c && c.type !== 'water';
}

/** A fixed-footprint civic structure needs every cell free of an existing building — bare 'none' land or
 * zoned-but-unbuilt 'zone' land are both fine (placing here uses up any prior zoning, see World.addBuilding),
 * matching how RCI auto-growth treats zoned-empty cells as available. Road/park/building cells still block. */
function stampBuildable(ctx, i0, j0, w, d) { return !stampSite(ctx, i0, j0, w, d).reason; }

const GRADE_MAX_SPREAD = 1.2;     // metres across the whole footprint that a placement may level out
const GRADE_COST_PER_CELL = 150;

/** Can gently uneven ground under a footprint be levelled for it? Only when the whole footprint's height spread
 * is small, the levelled pad stays above the water, and nothing stands in the one-cell ring around it: flattening
 * moves the footprint's edge vertices, which the neighbouring cells share, and buildings do not follow the
 * terrain after they are built. */
function stampGradable(ctx, i0, j0, w, d) {
  const world = ctx.world;
  const terr = ctx.modules.get('terrain');
  if (terr?.status !== 'ok' || typeof terr.api?.flatten !== 'function') return false;
  let lo = Infinity, hi = -Infinity, sum = 0, n = 0;
  for (let j = j0; j <= j0 + d; j++) for (let i = i0; i <= i0 + w; i++) {
    const h = world.getVertexHeight(i, j);
    if (!Number.isFinite(h)) return false;
    lo = Math.min(lo, h); hi = Math.max(hi, h); sum += h; n++;
  }
  if (hi - lo > GRADE_MAX_SPREAD) return false;
  const sea = Number.isFinite(world.seaLevel) ? world.seaLevel : 0;
  if (sum / n < sea + 0.4) return false;
  for (let j = j0 - 1; j <= j0 + d; j++) for (let i = i0 - 1; i <= i0 + w; i++) {
    if (i >= i0 && i < i0 + w && j >= j0 && j < j0 + d) continue;
    const c = world.cellAt(i, j);
    if (!c || c.buildingId || c.type === 'building' || c.type === 'road' || c.type === 'water') return false;
  }
  return true;
}

/** Placement verdict for a footprint: { reason, gradeCost }. reason null = can build; gradeCost > 0 means the
 * ground is levelled first (and charged). */
function stampSite(ctx, i0, j0, w, d) {
  const reason = stampBlockReason(ctx, i0, j0, w, d);
  if (reason === 'uneven' && stampGradable(ctx, i0, j0, w, d)) return { reason: null, gradeCost: GRADE_COST_PER_CELL * w * d };
  return { reason, gradeCost: 0 };
}

// Worst blocker first, so the message names the thing the player has to deal with.
const STAMP_BLOCK_ORDER = ['edge', 'building', 'road', 'water', 'park', 'uneven'];
const STAMP_BLOCK_TEXT = {
  edge: 'off the map', building: 'building in the way', road: 'road in the way', water: 'water',
  park: 'park in the way', uneven: 'ground too uneven',
};

/** Why a w x d footprint at (i0, j0) cannot be built: null when it can, else a STAMP_BLOCK_TEXT key. */
function stampBlockReason(ctx, i0, j0, w, d) {
  let worst = -1;
  const note = (r) => { const k = STAMP_BLOCK_ORDER.indexOf(r); if (worst < 0 || k < worst) worst = k; };
  for (let j = j0; j < j0 + d; j++) {
    for (let i = i0; i < i0 + w; i++) {
      const c = ctx.world.cellAt(i, j);
      if (!c) note('edge');
      else if (c.buildingId || c.type === 'building') note('building');
      else if (c.type === 'road') note('road');
      else if (c.type === 'water') note('water');
      else if (!(c.type === 'none' || c.type === 'zone')) note('park');
      else if (!cellBuildable(ctx, i, j)) note('uneven'); // terrain.isBuildable: plate spread within the cell
    }
  }
  return worst < 0 ? null : STAMP_BLOCK_ORDER[worst];
}

/** Footprint origin for a stamp under the cursor: the cursor's cell is the footprint's centre cell (odd sizes)
 * or the cell just up-left of centre (even sizes), so the ghost never grows away from the pointer. */
function stampOrigin(def, hit) {
  return { i0: hit.i - Math.floor((def.w - 1) / 2), j0: hit.j - Math.floor((def.d - 1) / 2) };
}

/** The terrain module renders a plate-quantized (stepped, "Blox brick") surface, not the smooth bilinear one
 * world.getHeight() interpolates from — see terrain/data.js surfaceH(). Pointer raycasting must march against
 * whichever surface is actually on screen, or the resolved ground point (and so the selected cell) can drift
 * off from the pixel under the cursor wherever the two diverge. Falls back to world's own smooth height when
 * terrain isn't loaded (matches the cellBuildable guard above). */
function groundHeightFn(ctx) {
  const terr = ctx.modules.get('terrain');
  return terr?.status === 'ok' && typeof terr.api?.surfaceHeight === 'function' ? terr.api.surfaceHeight : null;
}

/** Free construction mode (simulation.setFreeBuild): nothing is charged, so every funds check passes. */
function freeBuild(ctx) {
  const sim = ctx.modules.get('simulation');
  return sim?.status === 'ok' && !!sim.api?.getFreeBuild?.();
}

/** Price as shown in the status bar and toasts: "$12,000", or "free" under free construction. */
function priceText(ctx, cost) { return freeBuild(ctx) ? 'free' : `$${cost.toLocaleString()}`; }

function currentMoney(ctx) {
  if (freeBuild(ctx)) return Infinity;
  const sim = ctx.modules.get('simulation');
  if (sim?.status === 'ok' && typeof sim.api?.getStats === 'function') {
    try { const m = sim.api.getStats()?.money; if (Number.isFinite(m)) return m; } catch (_) { /* fall through */ }
  }
  const m2 = ctx.world.stats?.money;
  return Number.isFinite(m2) ? m2 : Infinity;
}

/** Best-effort deduction: only when no `simulation` is running its own money model (else our write would be
 * clobbered by the next sim:tick, since simulation republishes world.stats.money from its own ledger). */
function spendMoney(ctx, cost) {
  const sim = ctx.modules.get('simulation');
  // The simulation owns the ledger: debit it there. (This used to return without charging whenever the simulation
  // was loaded, so roads and zoning showed a price in the toast and cost nothing.)
  if (sim?.status === 'ok' && typeof sim.api?.spend === 'function') { sim.api.spend(cost); return; }
  if (sim?.status === 'ok') return;
  const cur = Number.isFinite(ctx.world.stats?.money) ? ctx.world.stats.money : 0;
  ctx.world.setStats({ money: Math.max(0, cur - cost) });
}

function pickBuildingId(ctx, x, z, i, j) {
  const buildings = ctx.modules.get('buildings');
  if (buildings?.status === 'ok' && typeof buildings.api?.pickAt === 'function') {
    try { const id = buildings.api.pickAt(x, z); if (id) return id; } catch (_) { /* fall through */ }
  }
  return ctx.world.cellAt(i, j)?.buildingId || null;
}

// kind -> key in simulation.getUtilityRadii() (kinds without a coverage radius, e.g. fire_department, are absent).
const UTILITY_RADIUS_KEY = {
  power_plant: 'power', water_tower: 'water', police_station: 'police', school: 'school', hospital: 'hospital',
};
// ghost/decal colour for each coverage ring (cached glass names — see ghostMat).
const UTILITY_GHOST_COLOR = {
  power_plant: 'transYellow', water_tower: 'transBlue', police_station: 'brightBlue',
  school: 'transYellow', hospital: 'brightRed',
};

function prettyKind(kind) {
  if (!kind) return 'Building';
  return kind.replace(/[_-]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function buildingInfoHtml(ctx, b) {
  const zone = b.zone || null;
  const isNetwork = b.kind === 'power_plant' || b.kind === 'water_tower';     // network utility (Utility tag)
  const isCivic = isNetwork || b.kind === 'fire_department' || b.kind === 'police_station'
    || b.kind === 'school' || b.kind === 'hospital';                          // ploppable civic/utility building
  const tag = isCivic ? `<span class="lc-tag" style="background:#666">${isNetwork ? 'Utility' : 'Civic'}</span>`
    : zone ? `<span class="lc-tag ${zone}">${ZONE_LABEL[zone] || zone}</span>` : `<span class="lc-tag" style="background:#666">Unzoned</span>`;
  const cells = (b.w || 1) * (b.d || 1);
  const kind = prettyKind(b.kind);
  let rows = `<span>Level</span><span>${b.level ?? 1}</span>
      <span>Height</span><span>${Number.isFinite(b.height) ? b.height.toFixed(1) : b.height} m</span>
      <span>Footprint</span><span>${b.w}&times;${b.d} (${cells} cell${cells === 1 ? '' : 's'})</span>`;
  const sim = ctx.modules.get('simulation');
  const radiusKey = UTILITY_RADIUS_KEY[b.kind];
  if (radiusKey) {
    const radii = sim?.status === 'ok' ? safeCall(() => sim.api?.getUtilityRadii?.()) : null;
    const cellsR = radii ? radii[radiusKey] : null;
    if (cellsR != null) rows += `<span>Coverage radius</span><span>${Math.round(cellsR * ctx.world.cellSize)} m</span>`;
  } else if (zone) {
    const cov = sim?.status === 'ok' ? safeCall(() => sim.api?.getBuildingCoverage?.(b.id)) : null;
    if (cov) {
      rows += `<span>Road</span><span>${cov.roadConnected ? 'Yes' : 'No'}</span>
      <span>Powered</span><span>${cov.powered ? 'Yes' : 'No'}</span>
      <span>Watered</span><span>${cov.watered ? 'Yes' : 'No'}</span>
      <span>Policed</span><span>${cov.policed ? 'Yes' : 'No'}</span>
      <span>Schooled</span><span>${cov.schooled ? 'Yes' : 'No'}</span>
      <span>Hospital</span><span>${cov.hospitaled ? 'Yes' : 'No'}</span>`;
    }
  }
  if (b.onFire || b.damage > 0) {
    rows += `<span>On Fire</span><span>${b.onFire ? 'Yes' : 'No'}</span>
      <span>Damage</span><span>${Math.round((b.damage || 0) * 100)}%</span>`;
  }
  return `${tag}<h2>${kind} #${b.id}</h2>
    <div class="lc-kv">
      ${rows}
    </div>`;
}

// ---- ghost mesh application (mutate the 3 reusable meshes; never allocate geometry per call) ---------------

// A brighter/less-transparent variant of the shared glass cache (still cached-by-key, still reused across every
// ghost instance and every frame — never a one-off material) so ghosts read clearly over grass or other
// low-contrast ground instead of nearly disappearing at the standard glass() opacity (0.55). The valid/"lime"
// ghost gets a touch more opacity still (r1 review: even the boosted 0.8 read as a pale wash up close for the
// old transGreen — the colour swap above does most of the work, this pushes it further). emissiveIntensity comes
// from the shared ghostEmissiveIntensity() table in showcase.js (ARCHITECTURE.md §7: red/blue need >=4 to bloom
// at night, yellow/white 2.5-3) — r1 review found this hardcoded at 0.35 here, ~10x too low to bloom at all.
function ghostMat(ctx, colorName) {
  return ctx.materials.glass(colorName, {
    opacity: colorName === 'lime' ? 0.9 : 0.8,
    emissive: colorName,
    emissiveIntensity: ghostEmissiveIntensity(colorName, !!ctx.clock?.isNight),
  });
}

/** The coverage plate spans a whole district, so it is a faint tint, not a ghost: low opacity, rough (no sun
 * glint off a 300 m mirror) and barely emissive, so at night it reads as a wash instead of a lit yellow slab. */
function coverageMat(ctx, colorName) {
  return ctx.materials.glass(colorName, { opacity: 0.26, roughness: 0.7, emissive: colorName, emissiveIntensity: ctx.clock?.isNight ? 0.12 : 0.05 });
}

// Ghost/decorative materials are cached-by-key (see ghostMat/addDecorativeRect), so day<->night just means
// picking a different cached material — cheap, no allocation. But a mesh only gets a *fresh* material when
// something re-applies one of those functions to it; an in-progress drag (or the showcase's deliberately-frozen
// one, see showcase.js) doesn't touch its ghost mesh every frame, so without this it would stay locked to
// whichever isNight was true when the gesture started. Subscribed to `time:changed` (cheap, event-driven, not
// per-frame) so every glass ghost/decorative mesh in this module's own group (including the showcase's static
// decorative rects, which live under S.group too) picks up the right intensity for the *current* clock state —
// this is what actually makes the day-vs-night gating in ghostEmissiveIntensity() correct rather than a
// build-time snapshot.
function refreshGhostEmissiveForTime() {
  if (!S.group || !S.ctx) return;
  S.group.traverse((obj) => {
    const mat = obj.material;
    if (!mat || !mat.name || !mat.name.startsWith('glass:')) return;
    const name = mat.name.slice(6);
    obj.material = obj === S.ghosts?.coverage ? coverageMat(S.ctx, name) : ghostMat(S.ctx, name);
  });
}

function applyRibbon(g, colorName) {
  const mesh = S.ghosts.ribbon;
  const sm = ribbonSamples(S.ctx, g.points);
  const geo = mesh.geometry, pos = geo.attributes.position.array, nor = geo.attributes.normal.array;
  const hw = Math.max(g.width, 0.5) / 2;
  const put = (v, x, y, z, nx, ny, nz) => { const o = v * 3; pos[o] = x; pos[o + 1] = y; pos[o + 2] = z; nor[o] = nx; nor[o + 1] = ny; nor[o + 2] = nz; };
  for (let i = 0; i < sm.length; i++) {
    const p = sm[i], prev = sm[Math.max(0, i - 1)], next = sm[Math.min(sm.length - 1, i + 1)];
    const fl = Math.hypot(next.x - prev.x, next.z - prev.z) || 1;
    const fx = (next.x - prev.x) / fl, fz = (next.z - prev.z) / fl;
    const rx = -fz * hw, rz = fx * hw; // to the right of the heading: (x, z) -> (-z, x)
    const yb = p.y - RIBBON_BELOW, yt = p.y + RIBBON_ABOVE;
    const v = 8 + i * 8;
    put(v, p.x - rx, yt, p.z - rz, 0, 1, 0); put(v + 1, p.x + rx, yt, p.z + rz, 0, 1, 0);
    put(v + 2, p.x - rx, yb, p.z - rz, 0, -1, 0); put(v + 3, p.x + rx, yb, p.z + rz, 0, -1, 0);
    put(v + 4, p.x - rx, yt, p.z - rz, fz, 0, -fx); put(v + 5, p.x - rx, yb, p.z - rz, fz, 0, -fx);
    put(v + 6, p.x + rx, yt, p.z + rz, -fz, 0, fx); put(v + 7, p.x + rx, yb, p.z + rz, -fz, 0, fx);
    if (i === 0 || i === sm.length - 1) {
      const c = i === 0 ? 0 : 4, s = i === 0 ? -1 : 1;
      put(c, p.x - rx, yb, p.z - rz, s * fx, 0, s * fz); put(c + 1, p.x + rx, yb, p.z + rz, s * fx, 0, s * fz);
      put(c + 2, p.x + rx, yt, p.z + rz, s * fx, 0, s * fz); put(c + 3, p.x - rx, yt, p.z - rz, s * fx, 0, s * fz);
    }
  }
  geo.attributes.position.needsUpdate = true; geo.attributes.normal.needsUpdate = true;
  geo.setDrawRange(0, 12 + (sm.length - 1) * 24);
  geo.userData.samples = sm.length;
  mesh.material = ghostMat(S.ctx, colorName || (g.valid ? 'lime' : 'transRed'));
  mesh.visible = true;
  S.ghosts.rect.visible = false; S.ghosts.point.visible = false;
}

function applyRect(bounds, colorName) {
  const mesh = S.ghosts.rect;
  mesh.position.set(bounds.cx, bounds.y + 0.35, bounds.cz);
  mesh.scale.set(Math.max(bounds.w, 0.3), 0.5, Math.max(bounds.d, 0.3));
  mesh.material = ghostMat(S.ctx, colorName);
  mesh.visible = true;
  S.ghosts.ribbon.visible = false; S.ghosts.point.visible = false;
}

function applyPoint(p, colorName) {
  const mesh = S.ghosts.point;
  const y = (p.y ?? S.ctx.world.getHeight(p.x, p.z)) + 0.3;
  mesh.position.set(p.x, y, p.z);
  mesh.scale.set(1.2, 0.6, 1.2);
  mesh.material = ghostMat(S.ctx, colorName);
  mesh.visible = true;
  S.ghosts.ribbon.visible = false; S.ghosts.rect.visible = false;
}

function hideGhosts() {
  if (S.ghosts) { S.ghosts.ribbon.visible = false; S.ghosts.rect.visible = false; S.ghosts.point.visible = false; }
  if (S.ctx) { safeCall(() => zoningApi(S.ctx)?.hidePreview?.()); uiApi(S.ctx)?.setStatus?.(null); }
}

function hideCoverageRing() { if (S.ghosts) S.ghosts.coverage.visible = false; }

// ---- gesture state machine --------------------------------------------------------------------------------

function startDrag(hit) {
  const info = toolKindOf(S.tool);
  if (!info || info.group === 'select') return;
  if (info.group === 'road') {
    const p = snapRoadPoint(S.ctx, hit.x, hit.z);
    S.drag = { group: 'road', kind: info.kind, a: p, b: p };
  } else if (info.group === 'stamp') {
    const def = UTILITY_DEF[info.utilKind];
    const { i0, j0 } = stampOrigin(def, hit);
    S.drag = { group: 'stamp', utilKind: info.utilKind, i0, j0, i1: i0 + def.w - 1, j1: j0 + def.d - 1 };
  } else {
    S.drag = { group: info.group, zone: info.zone, areaKind: info.areaKind, i0: hit.i, j0: hit.j, i1: hit.i, j1: hit.j };
  }
  updateGhostsForDrag();
}

function updateDrag(hit) {
  if (!S.drag) return;
  if (S.drag.group === 'road') S.drag.b = snapRoadPoint(S.ctx, hit.x, hit.z);
  else if (S.drag.group === 'stamp') {
    const def = UTILITY_DEF[S.drag.utilKind];
    const { i0, j0 } = stampOrigin(def, hit);
    S.drag.i0 = i0; S.drag.j0 = j0; S.drag.i1 = i0 + def.w - 1; S.drag.j1 = j0 + def.d - 1;
  } else { S.drag.i1 = hit.i; S.drag.j1 = hit.j; }
  updateGhostsForDrag();
}

/** True if the zoning module's own (nicer, pulsing) preview plate was used, so the caller should keep our
 * generic rect ghost hidden instead of drawing a redundant second overlay on top of it. */
function tryZoningPreview(ctx, i0, j0, i1, j1, zone) {
  const z = zoningApi(ctx);
  if (!z?.showPreview) return false;
  const ok = safeCall(() => { z.showPreview(i0, j0, i1 - i0 + 1, j1 - j0 + 1, zone); return true; }, false);
  if (ok) { S.ghosts.ribbon.visible = false; S.ghosts.rect.visible = false; S.ghosts.point.visible = false; }
  return ok;
}

function updateGhostsForDrag() {
  const ctx = S.ctx, d = S.drag;
  if (!d) return;
  if (d.group === 'road') {
    const g = roadGhostGeom(ctx, d.kind, d.a, d.b);
    applyRibbon(g, g.mode === 'edit' ? 'brightYellow' : (g.valid ? 'lime' : 'transRed'));
    uiApi(ctx)?.setStatus?.(g.status);
    return;
  }
  if (d.group === 'stamp') {
    const def = UTILITY_DEF[d.utilKind];
    const { reason: blocked, gradeCost } = stampSite(ctx, d.i0, d.j0, def.w, def.d);
    applyRect(rectBounds(ctx, d.i0, d.j0, d.i1, d.j1), blocked ? 'transRed' : 'lime');
    const afford = currentMoney(ctx) >= def.cost + gradeCost;
    const price = freeBuild(ctx) ? 'free' : `$${def.cost.toLocaleString()}${gradeCost ? ` + $${gradeCost.toLocaleString()} grading` : ''}`;
    const txt = blocked ? `Blocked — ${STAMP_BLOCK_TEXT[blocked]}` : afford ? price : 'Insufficient funds';
    uiApi(ctx)?.setStatus?.(`${def.label}: ${txt}`);
    return;
  }
  const { i0, j0, i1, j1 } = normRect(d);
  const count = rectCellCount(ctx.world, i0, j0, i1, j1);
  if (d.group === 'zone' && d.zone) {
    if (!tryZoningPreview(ctx, i0, j0, i1, j1, d.zone)) applyRect(rectBounds(ctx, i0, j0, i1, j1), zoneColorFor(d.zone));
    const preview = safeCall(() => zoningApi(ctx)?.costFor?.(i0, j0, i1, j1, d.zone, 1));
    const costTxt = preview ? `, $${preview.cost.toLocaleString()}` : '';
    uiApi(ctx)?.setStatus?.(`${ZONE_LABEL[d.zone]}: ${count} cell${count === 1 ? '' : 's'}${costTxt}`);
    return;
  }
  const color = d.group === 'bulldoze' ? 'transRed' : d.group === 'zone' ? 'transRed' /* dezone */ : 'lime';
  applyRect(rectBounds(ctx, i0, j0, i1, j1), color);
  const label = d.group === 'zone' ? 'Dezone' : d.group === 'area' ? AREA_LABEL[d.areaKind] : 'Bulldoze';
  uiApi(ctx)?.setStatus?.(`${label}: ${count} cell${count === 1 ? '' : 's'}`);
}

function updateHoverGhost(hit) {
  const ctx = S.ctx;
  const info = toolKindOf(S.tool);
  if (!info || info.group === 'select') { hideGhosts(); return; }
  if (info.group === 'play') { applyRect(rectBounds(ctx, hit.i, hit.j, hit.i, hit.j), 'transYellow'); return; }
  if (info.group === 'hazard') {
    // a click with the live hazard's own tool sends it away: say so, and mark the cell differently
    const live = hazardOnMap(ctx.modules.get('disasters'));
    const dismiss = !!live && S.tool === `hazard:${live}`;
    applyRect(rectBounds(ctx, hit.i, hit.j, hit.i, hit.j), dismiss ? 'transYellow' : 'transRed');
    uiApi(ctx)?.setStatus?.(dismiss ? `Click to send the ${live === 'pancake' ? 'pancake monster' : live} away` : null);
    return;
  }
  if (info.group === 'road') {
    const p = snapRoadPoint(ctx, hit.x, hit.z);
    applyPoint({ x: p.x, z: p.z }, 'lime');
    return;
  }
  if (info.group === 'zone' && info.zone) {
    if (!tryZoningPreview(ctx, hit.i, hit.j, hit.i, hit.j, info.zone)) applyRect(rectBounds(ctx, hit.i, hit.j, hit.i, hit.j), zoneColorFor(info.zone));
    return;
  }
  if (info.group === 'stamp') {
    const def = UTILITY_DEF[info.utilKind];
    const { i0, j0 } = stampOrigin(def, hit);
    const valid = stampBuildable(ctx, i0, j0, def.w, def.d);
    applyRect(rectBounds(ctx, i0, j0, i0 + def.w - 1, j0 + def.d - 1), valid ? 'lime' : 'transRed');
    return;
  }
  if (info.group === 'transit') {
    const t = transitApi(ctx);
    if (!t) { hideGhosts(); return; }
    if (info.transitKind === 'stop') {
      const p = safeCall(() => t.previewStop(hit.x, hit.z));
      if (p?.ok) applyPoint({ x: p.x, y: p.y, z: p.z }, 'lime');
      else applyPoint({ x: hit.x, y: hit.y, z: hit.z }, 'transRed');
      safeCall(() => t.setHoverStop(null));
      return;
    }
    if (info.transitKind === 'line') {
      const stop = safeCall(() => t.findStop(hit.x, hit.z, 5));
      safeCall(() => t.setHoverStop(stop ? stop.id : null));
      if (stop) applyPoint({ x: stop.x, y: stop.y + 0.2, z: stop.z }, 'lime'); else hideGhosts();
      return;
    }
    hideGhosts();
    return;
  }
  const color = info.group === 'bulldoze' ? 'transRed' : info.group === 'zone' ? 'transRed' : 'lime';
  applyRect(rectBounds(ctx, hit.i, hit.j, hit.i, hit.j), color);
}

function cancelDrag() {
  if (!S.drag) return;
  S.drag = null;
  hideGhosts();
  if (S.ctx.controls) S.ctx.controls.enabled = true;
  releasePointerCapture();
}

function releasePointerCapture() {
  if (S.pointerId != null) { try { S.ctx.renderer.domElement.releasePointerCapture?.(S.pointerId); } catch (_) { /* ignore */ } S.pointerId = null; }
}

function finishDrag() {
  const d = S.drag;
  S.drag = null;
  hideGhosts();
  if (!d) return;
  if (d.group === 'road') finishRoad(d);
  else if (d.group === 'zone') finishZone(d);
  else if (d.group === 'area') finishArea(d);
  else if (d.group === 'stamp') finishStamp(d);
  else if (d.group === 'bulldoze') finishBulldoze(d);
}

function finishRoad(d) {
  const ctx = S.ctx;
  const { a, b, kind } = d;
  const length = Math.hypot(b.x - a.x, b.z - a.z);
  if (length < MIN_ROAD_LEN) return; // a tap, not a drag: silent no-op
  const oneway = S.oneWay && kind !== 'path' ? 1 : 0;
  const label = ROAD_LABEL[kind] || kind;

  // Drag-over edit: the drag runs along an existing road, so apply the tool's settings to it in place instead of
  // rejecting it as an overlap. Covers kind upgrades/downgrades and one-way / two-way conversion.
  const plan = roadEditPlan(ctx, a, b, kind);
  if (plan) {
    if (plan.blocked === 'building') { fail('Cannot upgrade here — bulldoze the building first', a); return; }
    if (plan.blocked === 'water') { fail('Cannot upgrade here — blocked by water', a); return; }
    const { cost, kindChanged, dirChanged } = roadEditCost(plan, kind, oneway);
    if (!kindChanged && !dirChanged) { fail(`Already ${oneway ? 'a one-way ' : 'a '}${label}`, a); return; }
    if (currentMoney(ctx) < cost) { fail(`Insufficient funds — need $${cost.toLocaleString()}`, a); return; }
    let res;
    try { res = ctx.world.upgradeRoad({ x: a.x, z: a.z }, { x: b.x, z: b.z }, kind, { oneway }); }
    catch (e) { ctx.error('[tools] upgradeRoad failed:', e); fail('Road upgrade failed', a); return; }
    if (!res) { fail('Cannot upgrade here — the drag must follow the road', a); return; }
    spendMoney(ctx, cost);
    const what = res.kindChanged ? `Upgraded to ${label}` : oneway ? 'One-way set' : 'Two-way set';
    notify(`${what}: ${Math.round(res.length)} m, ${priceText(ctx, cost)}`, 'success');
    return;
  }

  const crossing = roadCrossingInfo(ctx, a, b);
  if (!crossing.ok) { fail('Cannot build there — blocked by water', a); return; }
  if (roadBuildingBlocked(ctx, a, b, kind)) { fail('Cannot build there — bulldoze the building first', a); return; }
  if (ctx.world.roadOverlapBlocked(a, b, kind)) { fail('A road already runs along this path', a); return; }
  const cost = Math.round(length * (PRICE_PER_M[kind] ?? 100) * (crossing.crossesWater ? BRIDGE_COST_MULTIPLIER : 1));
  if (currentMoney(ctx) < cost) { fail(`Insufficient funds — need $${cost.toLocaleString()}`, a); return; }
  let edgeId;
  try { edgeId = ctx.world.addRoad({ x: a.x, z: a.z }, { x: b.x, z: b.z }, kind, { bridge: crossing.crossesWater, snapNodes: true, oneway }); }
  catch (e) { ctx.error('[tools] addRoad failed:', e); fail('Road placement failed', a); return; }
  if (!edgeId) { fail('Road placement failed', a); return; }
  spendMoney(ctx, cost);
  const props = ctx.modules.get('props');
  if (props?.status === 'ok') { try { props.api?.populateAlongRoad?.(edgeId); } catch (e) { ctx.error('[tools] props.populateAlongRoad failed:', e); } }
  notify(`${oneway ? 'One-way ' : ''}${label} built: ${Math.round(length)} m, ${priceText(ctx, cost)}`, 'success');
  // world.addRoad emits 'road:added', which the audio module already listens to and plays 'road' for — no
  // explicit ctx.modules.get('audio').api.play('road', ...) here, to avoid an audible double-trigger.
}

function finishZone(d) {
  const ctx = S.ctx;
  const { i0, j0, i1, j1 } = normRect(d);
  const zoning = zoningApi(ctx);

  if (!d.zone) { // dezone: no cost, no funds check
    let cells = 0;
    if (zoning?.clearZone) cells = safeCall(() => zoning.clearZone(i0, j0, i1, j1), 0) ?? 0;
    else for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const c = ctx.world.cellAt(i, j); if (c?.zone && !c.buildingId && ctx.world.setZone(i, j, null) !== false) cells++; }
    if (cells > 0) {
      notify(`Dezoned: ${cells} cell${cells === 1 ? '' : 's'}`, 'success');
      // world.setZone(...,null) emits zone:changed with a falsy zone, which audio's own listener ignores
      // (`if (zone) play('zone')`) — play it ourselves so dezoning still gets feedback.
      const audio = ctx.modules.get('audio');
      if (audio?.status === 'ok') { try { audio.api?.play?.('zone'); } catch (_) { /* ignore */ } }
    } else fail('Nothing to zone here');
    return;
  }

  if (zoning?.setZoneRect) {
    const preview = safeCall(() => zoning.costFor?.(i0, j0, i1, j1, d.zone, 1)) || { cost: 0 };
    if (currentMoney(ctx) < preview.cost) { fail(`Insufficient funds — need $${preview.cost.toLocaleString()}`); return; }
    const res = safeCall(() => zoning.setZoneRect(i0, j0, i1, j1, d.zone, 1)) || { cells: 0, cost: 0 };
    if (res.cells > 0) {
      spendMoney(ctx, res.cost);
      notify(`${ZONE_LABEL[d.zone]}: ${res.cells} cell${res.cells === 1 ? '' : 's'}, ${priceText(ctx, res.cost)}`, 'success');
    } else fail('Nothing to zone here');
    return;
  }
  // zoning module absent: bare fallback straight on world.setZone, no cost model
  let count = 0;
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const c = ctx.world.cellAt(i, j);
    if (!c || c.type === 'road' || c.type === 'water' || c.buildingId) continue;
    if (ctx.world.setZone(i, j, d.zone, 1) !== false) count++;
  }
  if (count > 0) notify(`${ZONE_LABEL[d.zone]}: ${count} cell${count === 1 ? '' : 's'}`, 'success');
  else fail('Nothing to zone here');
}

function finishArea(d) {
  const ctx = S.ctx;
  const { i0, j0, i1, j1 } = normRect(d);
  const cells = [];
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const c = ctx.world.cellAt(i, j);
    if (!c || c.type === 'road' || c.type === 'building' || !cellBuildable(ctx, i, j)) continue;
    ctx.world.setCell(i, j, { type: 'park', zone: null, density: 0, parkKind: d.areaKind });
    cells.push({ i, j });
  }
  if (cells.length) {
    notify(`${AREA_LABEL[d.areaKind]}: ${cells.length} cell${cells.length === 1 ? '' : 's'}`, 'success');
    const props = ctx.modules.get('props');
    if (props?.status === 'ok') { try { props.api?.populatePark?.(cells, { kind: d.areaKind }); } catch (e) { ctx.error('[tools] props.populatePark failed:', e); } }
    const audio = ctx.modules.get('audio');
    if (audio?.status === 'ok') { try { audio.api?.play?.('zone'); } catch (_) { /* ignore */ } }
  } else fail('Nothing to place here');
}

function finishStamp(d) {
  const ctx = S.ctx;
  const def = UTILITY_DEF[d.utilKind];
  if (!def) return;
  const { reason: blocked, gradeCost } = stampSite(ctx, d.i0, d.j0, def.w, def.d);
  if (blocked) { fail(`Cannot build here — ${STAMP_BLOCK_TEXT[blocked]}`); return; }
  const sim = ctx.modules.get('simulation');
  const hasLedger = sim?.status === 'ok' && typeof sim.api?.spend === 'function';
  const total = def.cost + gradeCost;
  if (hasLedger && !sim.api.spend(total)) { fail(`Insufficient funds — need $${total.toLocaleString()}`); return; }
  // Level the pad before the building exists, so it is generated on the finished ground.
  if (gradeCost) ctx.modules.get('terrain').api.flatten(d.i0, d.j0, d.i0 + def.w - 1, d.j0 + def.d - 1);
  ctx.world.addBuilding({ i: d.i0, j: d.j0, w: def.w, d: def.d, zone: null, kind: def.kind, level: 1 });
  notify(`${def.label} built${hasLedger ? `, ${priceText(ctx, total)}` : ''}${gradeCost ? ' (site graded)' : ''}`, 'success');
  const audio = ctx.modules.get('audio');
  if (audio?.status === 'ok') { try { audio.api?.play?.('zone'); } catch (_) { /* ignore */ } }
}

function finishBulldoze(d) {
  const ctx = S.ctx, world = ctx.world;
  const { i0, j0, i1, j1 } = normRect(d);
  const buildingIds = new Set(), roadIds = new Set();
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const c = world.cellAt(i, j);
    if (!c) continue;
    if (c.buildingId) buildingIds.add(c.buildingId);
    else if (c.roadId) roadIds.add(c.roadId);
  }
  let removed = 0;
  for (const id of buildingIds) { try { if (world.removeBuilding(id)) removed++; } catch (e) { ctx.error('[tools] removeBuilding failed:', e); } }
  // world.removeRoad on an edge whose nodes vanish is patched defensively by roads/index.js's guardRemoveRoad
  // (a hard dep of this module, so it is always installed before tools can run) — see docs/core-requests/roads.md.
  for (const id of roadIds) { try { if (world.removeRoad(id)) removed++; } catch (e) { ctx.error('[tools] removeRoad failed:', e); } }
  // Bus stops inside the rect come off with the rest (and their lines are re-routed/removed by transit itself).
  const transit = transitApi(ctx);
  if (transit) {
    const cs = world.cellSize;
    const minX = world.minX + i0 * cs, maxX = world.minX + (i1 + 1) * cs;
    const minZ = world.minZ + j0 * cs, maxZ = world.minZ + (j1 + 1) * cs;
    for (const s of safeCall(() => transit.getStops(), []) || []) {
      if (s.x >= minX && s.x <= maxX && s.z >= minZ && s.z <= maxZ) { if (safeCall(() => transit.removeStop(s.id), false)) removed++; }
    }
  }
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const c = world.cellAt(i, j);
    if (!c) continue;
    if (c.zone) { world.setZone(i, j, null); removed++; }
    else if (c.type === 'park') { world.setCell(i, j, { type: 'none', parkKind: null }); removed++; }
  }
  if (removed > 0) {
    const parts = [];
    if (buildingIds.size) parts.push(`${buildingIds.size} building${buildingIds.size === 1 ? '' : 's'}`);
    if (roadIds.size) parts.push(`${roadIds.size} road${roadIds.size === 1 ? '' : 's'}`);
    notify(`Bulldozed: ${parts.length ? parts.join(', ') : `${removed} cell${removed === 1 ? '' : 's'}`}`, 'success');
    if (buildingIds.size === 0) {
      // 'building:removed' already auto-plays 'bulldoze' via audio's own listener; only cover road/zone/park-only
      // clears explicitly here (no other event fires for those).
      const audio = ctx.modules.get('audio');
      if (audio?.status === 'ok') { try { audio.api?.play?.('bulldoze'); } catch (_) { /* ignore */ } }
    }
  } else fail('Nothing to bulldoze here');
}

// ---- select/inspect ------------------------------------------------------------------------------------

function handleClick(e) {
  // Reached only when S.tool is null (no tool) or 'select' — onPointerDown only sets S.clickStart in those two
  // cases (every other tool takes the startDrag/paint path instead), so no extra tool check is needed here: a
  // plain click with no tool selected inspects a building exactly like the dedicated "Inspect" tool does.
  const ctx = S.ctx;
  const hit = screenToHit(ctx, e.clientX, e.clientY);
  const api = uiApi(ctx);
  if (!hit) { api?.setInfoPanel?.(null); S.selectedBuildingId = null; hideCoverageRing(); return; }
  const buildingId = hit.buildingId || pickBuildingId(ctx, hit.x, hit.z, hit.i, hit.j);
  const b = buildingId ? ctx.world.buildings.get(buildingId) : null;
  api?.setInfoPanel?.(b ? buildingInfoHtml(ctx, b) : null);
  S.selectedBuildingId = b?.id ?? null;
  if (b) showCoverageRing(ctx, b); else hideCoverageRing();
}

// ---- hazard: start fire / start burglary -------------------------------------------------------------------

function handleFireClick(e) {
  const ctx = S.ctx;
  const hit = screenToHit(ctx, e.clientX, e.clientY);
  const buildingId = hit ? (hit.buildingId || pickBuildingId(ctx, hit.x, hit.z, hit.i, hit.j)) : null;
  if (!buildingId) { fail('No building here', hit); return; }
  const sim = ctx.modules.get('simulation');
  const ok = sim?.status === 'ok' ? safeCall(() => sim.api.igniteBuilding(buildingId), false) : false;
  if (!ok) { fail('Already on fire', hit); return; }
  const b = ctx.world.buildings.get(buildingId);
  notify(`\u{1F525} ${prettyKind(b?.kind)} is on fire!`, 'warn');
  const audio = ctx.modules.get('audio');
  if (audio?.status === 'ok') safeCall(() => audio.api?.play?.('error', hit));
}

// Tornado, kaiju and pancake monster: one hazard on the map at a time. A click with the live hazard's own tool sends it away; a click
// with the other tool swaps it for a new one at the click.
function handleTornadoClick(e) {
  const ctx = S.ctx;
  const hit = screenToHit(ctx, e.clientX, e.clientY);
  if (!hit) { fail('Click the map to drop a tornado', null); return; }
  const d = ctx.modules.get('disasters');
  if (d?.status !== 'ok') { fail('Disasters unavailable'); return; }
  const live = hazardOnMap(d);
  if (live) { safeCall(() => d.api.despawn()); uiApi(ctx)?.setStatus?.(null); }
  if (live === 'tornado') return;
  const id = safeCall(() => d.api.spawnTornado({ x: hit.x, z: hit.z }), null);
  if (!id) { fail('The tornado will not come'); return; }
}

function handleKaijuClick(e) {
  const ctx = S.ctx;
  const hit = screenToHit(ctx, e.clientX, e.clientY);
  if (!hit) { fail('Click the map to release a kaiju', null); return; }
  const d = ctx.modules.get('disasters');
  if (d?.status !== 'ok' || typeof d.api.spawnKaiju !== 'function') { fail('Disasters unavailable'); return; }
  const live = hazardOnMap(d);
  if (live) { safeCall(() => d.api.despawn()); uiApi(ctx)?.setStatus?.(null); }
  if (live === 'kaiju') return;
  const id = safeCall(() => d.api.spawnKaiju({ x: hit.x, z: hit.z }), null);
  if (!id) { fail('The kaiju will not come'); return; }
}

function handlePancakeClick(e) {
  const ctx = S.ctx;
  const hit = screenToHit(ctx, e.clientX, e.clientY);
  if (!hit) { fail('Click the map to drop the pancake monster', null); return; }
  const d = ctx.modules.get('disasters');
  if (d?.status !== 'ok' || typeof d.api.spawnPancake !== 'function') { fail('Disasters unavailable'); return; }
  const live = hazardOnMap(d);
  if (live) { safeCall(() => d.api.despawn()); uiApi(ctx)?.setStatus?.(null); }
  if (live === 'pancake') return;
  const id = safeCall(() => d.api.spawnPancake({ x: hit.x, z: hit.z }), null);
  if (!id) { fail('The pancake monster will not come'); return; }
}

// Play > Courier: start a courier shift where the map was clicked (the courier module takes over from there).
function handleCourierClick(e) {
  const ctx = S.ctx;
  const hit = screenToHit(ctx, e.clientX, e.clientY);
  if (!hit) { fail('Click the city to start a courier shift', null); return; }
  const c = ctx.modules.get('courier');
  if (c?.status !== 'ok') { fail('Courier mode unavailable'); return; }
  safeCall(() => c.api.start({ x: hit.x, y: hit.y, z: hit.z }));
}

/** 'tornado' | 'kaiju' | 'pancake' | null: the hazard on the map now. */
function hazardOnMap(d) {
  if (d?.status !== 'ok') return null;
  return safeCall(() => (d.api.getKaiju?.() ? 'kaiju' : d.api.getPancake?.() ? 'pancake' : d.api.getActive().length ? 'tornado' : null), null);
}

function handleBurglaryClick(e) {
  const ctx = S.ctx;
  const hit = screenToHit(ctx, e.clientX, e.clientY);
  const buildingId = hit ? (hit.buildingId || pickBuildingId(ctx, hit.x, hit.z, hit.i, hit.j)) : null;
  if (!buildingId) { fail('No building here', hit); return; }
  const b = ctx.world.buildings.get(buildingId);
  if (b?.onFire) { fail('On fire', hit); return; }
  const sim = ctx.modules.get('simulation');
  if (sim?.status !== 'ok') { fail('Simulation unavailable', hit); return; }
  if (!safeCall(() => sim.api.startBurglary(buildingId), false)) { fail('Already burgled', hit); return; }
  notify(`\u{1F6A8} ${prettyKind(b?.kind)} is being burgled!`, 'warn');
  const audio = ctx.modules.get('audio');
  if (audio?.status === 'ok') safeCall(() => audio.api?.play?.('error', hit));
}

// ---- transit: bus stops / bus lines -------------------------------------------------------------------------

function handleTransitClick(e) {
  const ctx = S.ctx;
  const t = transitApi(ctx);
  if (!t) { fail('Transit unavailable'); return; }
  const hit = screenToHit(ctx, e.clientX, e.clientY);
  if (!hit) return;
  const info = toolKindOf(S.tool);
  if (info?.transitKind === 'stop') {
    const res = safeCall(() => t.placeStop(hit.x, hit.z)) || { ok: false, reason: 'Cannot place a stop here' };
    if (!res.ok) { fail(res.reason || 'Cannot place a stop here', hit); return; }
    const audio = ctx.modules.get('audio');
    if (audio?.status === 'ok') safeCall(() => audio.api?.play?.('place', hit));
    return;
  }
  if (info?.transitKind === 'line') {
    const stop = safeCall(() => t.findStop(hit.x, hit.z, 5));
    if (!stop) { fail('Click a bus stop to add it to the line', hit); return; }
    const draft = safeCall(() => t.getDraft());
    // Clicking the first stop again closes the loop and opens the line.
    if (draft && draft.stopIds.length >= 2 && draft.stopIds[0] === stop.id) {
      const res = safeCall(() => t.finishLine()) || { ok: false, reason: 'Cannot close this line' };
      if (!res.ok) { fail(res.reason, hit); return; }
      const audio = ctx.modules.get('audio');
      if (audio?.status === 'ok') safeCall(() => audio.api?.play?.('levelup'));
      return;
    }
    const res = safeCall(() => t.addLineStop(stop.id)) || { ok: false, reason: 'Cannot add that stop' };
    if (!res.ok) fail(res.reason, hit);
  }
  // 'transit:lines' is a panel toggle — no canvas action.
}

// ---- pointer plumbing ------------------------------------------------------------------------------------

function screenToHit(ctx, clientX, clientY) {
  const rect = ctx.renderer.domElement.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
  const ny = -(((clientY - rect.top) / rect.height) * 2 - 1);
  S.raycaster.setFromCamera({ x: nx, y: ny }, ctx.camera);
  const hit = ctx.world.raycastScene(S.raycaster.ray, 6000, groundHeightFn(ctx));
  if (!hit) return null;
  const { i, j } = ctx.world.worldToCell(hit.point.x, hit.point.z);
  return { x: hit.point.x, y: hit.point.y, z: hit.point.z, i, j, buildingId: hit.buildingId };
}

function onPointerDown(e) {
  const ctx = S.ctx;
  S.pointer.lastClient = { x: e.clientX, y: e.clientY };
  if (e.pointerType === 'touch') {
    S.touches.add(e.pointerId);
    if (S.touches.size > 1) {
      // a second finger turns the gesture into a camera move (pan / pinch / twist): drop what the first started
      S.multiTouch = true;
      S.clickStart = null;
      if (S.drag) { S.drag = null; hideGhosts(); S.pointerId = null; if (ctx.controls) ctx.controls.enabled = true; }
      return;
    }
    S.multiTouch = false;
  }
  if (e.button === 2) { if (S.drag) cancelDrag(); return; } // right click: cancel in-progress gesture only
  if (e.button !== 0) return;
  const info = toolKindOf(S.tool);
  if (!info || info.group === 'select' || info.group === 'hazard' || info.group === 'transit' || info.group === 'play') { S.clickStart = { x: e.clientX, y: e.clientY }; return; }
  const hit = screenToHit(ctx, e.clientX, e.clientY);
  if (!hit) return;
  if (ctx.controls) ctx.controls.enabled = false; // suspend MapControls' left-drag pan while paint-dragging
  S.pointerId = e.pointerId;
  try { ctx.renderer.domElement.setPointerCapture?.(e.pointerId); } catch (_) { /* ignore */ }
  startDrag(hit);
}

function onPointerMove(e) {
  const ctx = S.ctx;
  S.pointer.lastClient = { x: e.clientX, y: e.clientY };
  S.pointer.over = true;
  if (S.drag) { const hit = screenToHit(ctx, e.clientX, e.clientY); if (hit) updateDrag(hit); return; }
  if (e.pointerType === 'touch') { hideGhosts(); return; } // a finger that is not painting is moving the camera: no hover ghost
  if (!S.tool) { hideGhosts(); return; }
  const hit = screenToHit(ctx, e.clientX, e.clientY);
  if (hit) updateHoverGhost(hit); else hideGhosts();
}

function onPointerUp(e) {
  if (e.button === 2) return;
  const ctx = S.ctx;
  if (e.pointerType === 'touch') {
    S.touches.delete(e.pointerId);
    if (S.multiTouch) { if (!S.touches.size) S.multiTouch = false; return; } // end of a two-finger camera move
    if (e.type === 'pointercancel') { cancelDrag(); S.clickStart = null; return; } // the browser took the touch over
  }
  if (S.drag) {
    finishDrag();
    if (ctx.controls) ctx.controls.enabled = true;
    releasePointerCapture();
    return;
  }
  if (S.clickStart) {
    const dx = e.clientX - S.clickStart.x, dy = e.clientY - S.clickStart.y;
    S.clickStart = null;
    if (Math.hypot(dx, dy) < 6) {
      if (S.tool === 'hazard:fire') handleFireClick(e);
      else if (S.tool === 'hazard:tornado') handleTornadoClick(e);
      else if (S.tool === 'hazard:kaiju') handleKaijuClick(e);
      else if (S.tool === 'hazard:pancake') handlePancakeClick(e);
      else if (S.tool === 'hazard:burglary') handleBurglaryClick(e);
      else if (S.tool === 'play:courier') handleCourierClick(e);
      else if (S.tool?.startsWith('transit:')) handleTransitClick(e);
      else handleClick(e);
    }
  }
}

function onPointerLeave() { S.pointer.over = false; if (!S.drag) hideGhosts(); }

function onToolSelected(p) {
  const next = p?.tool ?? null;
  if (S.tool === next) return;
  if (S.drag) cancelDrag();
  const prev = S.tool;
  S.tool = next;
  hideGhosts();
  if (next !== 'select') { S.selectedBuildingId = null; hideCoverageRing(); }
  const t = transitApi(S.ctx);
  if (t) {
    if (prev === 'transit:line' && next !== 'transit:line') safeCall(() => t.cancelLine());
    if (!next || !next.startsWith('transit:')) safeCall(() => t.setHoverStop(null));
  }
  const ui = uiApi(S.ctx);
  if (next === 'transit:stop') ui?.setStatus?.('Bus Stop — click a road to place ($400)');
  else if (next === 'play:courier') ui?.setStatus?.('Courier — click a rooftop or street to start a delivery shift');
  else if (next === 'transit:line') ui?.setStatus?.('Bus Line — click stops in visiting order; Enter or click the first stop to close the loop');
  else if (prev === 'transit:stop' || prev === 'transit:line' || prev === 'hazard:tornado' || prev === 'hazard:kaiju' || prev === 'hazard:pancake' || prev === 'play:courier') ui?.setStatus?.(null);
}

function onKeyDown(e) {
  if (e.code === 'Escape' && S.drag) cancelDrag(); // own listener: works even if `ui` failed to load
  if (e.code === 'Enter' && S.tool === 'transit:line') {
    const t = transitApi(S.ctx);
    const draft = t ? safeCall(() => t.getDraft()) : null;
    if (draft && draft.stopIds.length >= 2) {
      e.preventDefault();
      const res = safeCall(() => t.finishLine());
      if (res && !res.ok) fail(res.reason || 'Cannot close this line');
    }
  }
}

// ---- ghost mesh construction (a handful of reused meshes; recolour via cached ctx.materials.glass(...)) ----

function buildGhosts(ctx) {
  const boxGeo = new THREE.BoxGeometry(1, 1, 1);
  const cylGeo = new THREE.CylinderGeometry(1, 1, 1, 16);
  const mk = (geo, name) => { const m = new THREE.Mesh(geo, ctx.materials.glass('lime')); m.name = name; m.visible = false; m.renderOrder = 10; m.castShadow = false; m.receiveShadow = false; return m; };
  // the road ghost owns a swept slab (see buildRibbonGeometry) written in world space, so it is never culled by
  // the stale bounds of an earlier drag
  const ribbonGeo = buildRibbonGeometry();
  const ribbonMesh = mk(ribbonGeo, 'tools-ghost-road');
  ribbonMesh.frustumCulled = false;
  return {
    ribbon: ribbonMesh, ribbonGeo, rect: mk(boxGeo, 'tools-ghost-rect'), point: mk(cylGeo, 'tools-ghost-point'),
    coverage: mk(boxGeo, 'tools-ghost-coverage'), boxGeo, cylGeo,
  };
}

/** Utility coverage (see simulation/model.js _stampRadius) is a Chebyshev square, not a circle — show a flat
 * square plate sized to match, or it would misrepresent the real covered area. */
function showCoverageRing(ctx, b) {
  const mesh = S.ghosts?.coverage;
  if (!mesh) return;
  const radiusKey = b ? UTILITY_RADIUS_KEY[b.kind] : null;
  const sim = radiusKey ? ctx.modules.get('simulation') : null;
  const radii = sim?.status === 'ok' ? safeCall(() => sim.api?.getUtilityRadii?.()) : null;
  const cellsR = radii && radiusKey ? radii[radiusKey] : null;
  if (cellsR == null) { mesh.visible = false; return; }
  const ci = b.i + ((b.w || 1) >> 1), cj = b.j + ((b.d || 1) >> 1);
  const bounds = rectBounds(ctx, ci - cellsR, cj - cellsR, ci + cellsR, cj + cellsR);
  mesh.position.set(bounds.cx, bounds.y + 0.15, bounds.cz);
  mesh.scale.set(bounds.w, 0.15, bounds.d);
  mesh.material = coverageMat(ctx, UTILITY_GHOST_COLOR[b.kind] || 'brightBlue');
  mesh.visible = true;
}

/** World-space centreline of the road ghost as it is actually drawn (the middle of each cross-section's top
 * edge, read back off the mesh's vertices, so a check compares what is on screen rather than the inputs it was
 * built from). Null when no ribbon is showing. */
function ribbonPath() {
  const mesh = S.ghosts?.ribbon;
  if (!mesh?.visible) return null;
  mesh.updateMatrixWorld(true);
  const pos = mesh.geometry.attributes.position, out = [];
  const l = new THREE.Vector3(), r = new THREE.Vector3();
  for (let i = 0; i < mesh.geometry.userData.samples; i++) {
    l.fromBufferAttribute(pos, 8 + i * 8); r.fromBufferAttribute(pos, 9 + i * 8);
    const p = mesh.localToWorld(l.add(r).multiplyScalar(0.5));
    out.push({ x: p.x, y: p.y, z: p.z });
  }
  return out;
}

// ---- public api -------------------------------------------------------------------------------------------

const api = {
  getActiveTool: () => S.tool,
  cancel: () => cancelDrag(),
  getGhostState: () => ({
    tool: S.tool,
    dragging: !!S.drag,
    drag: S.drag ? { ...S.drag } : null,
    ribbonVisible: !!S.ghosts?.ribbon.visible,
    ribbonPath: ribbonPath(),
    rectVisible: !!S.ghosts?.rect.visible,
    pointVisible: !!S.ghosts?.point.visible,
  }),
};

// Internal handles the showcase needs to drive the same state machine with synthetic input.
const internal = { startDrag, updateDrag, finishDrag, cancelDrag, rectBounds, setTool: (t) => { S.tool = t; } };

export default {
  id: 'tools',
  deps: ['terrain', 'roads', ...(ZONING_PRESENT ? ['zoning'] : [])],
  order: 70,
  api,
  showcaseVariants: ['default'],
  presets: {
    // 3/4 overview of the whole demo scene; the frozen live gesture (an uncommitted road drag, green ribbon) is
    // the dominant ghost visible from here alongside the two decorative ghosts and the bulldozed gap.
    'tools:default': (world) => ({ pos: [170, 130 + world.getHeight(20, 20), 190], target: [20, 10 + world.getHeight(20, 20), 30] }),
    'tools:closeup': (world) => ({ pos: [37, 22 + world.getHeight(37, 40), 88], target: [37, 3 + world.getHeight(37, 40), 40], fov: 42 }),
    // the live zoning-preview plate (a direct, uncommitted zoning.api.showPreview call — "mid zone-paint drag").
    'tools:zone': (world) => ({ pos: [110, 46 + world.getHeight(56, 71), 130], target: [56, 3 + world.getHeight(56, 71), 71] }),
    // the decorative red hover-to-bulldoze ghost ringing the still-standing demo building's base.
    'tools:bulldoze': (world) => ({ pos: [70, 16 + world.getHeight(70, -70), -22], target: [70, 4 + world.getHeight(70, -70), -70], fov: 44 }),
    // r2 verification preset: framed on the live road-drag ghost ribbon's near edge against bare grass, at the
    // range a player is actually watching mid-drag (r1 review flagged the old transGreen as reading
    // near-colourless at this exact range). core's MapControls minDistance is 2.5 (src/core/camera.js) and this
    // request is just outside it, so it no longer gets rescaled — the ribbon-vs-grass edge reads at a real
    // closeup range instead of being lost behind foreground studs. Not part of the standard 4; confirms the
    // 'lime' swap reads as a crisp "buildable" signal up close, not the near-colourless wash r1 flagged.
    'tools:vclose': (world) => {
      const y = world.getHeight(15, 34); // ribbon's near (grass-side) edge — z=34, x=15 sit just inside it
      return { pos: [15, y + 2.84, 35.14], target: [15, y + 0.3, 34], fov: 42 };
    },
  },

  async init(ctx) {
    S.ctx = ctx;
    S.rng = ctx.rng.fork('tools');
    S.raycaster = new THREE.Raycaster();
    S.group = new THREE.Group();
    S.group.name = 'tools';
    ctx.scene.add(S.group);
    S.ghosts = buildGhosts(ctx);
    S.group.add(S.ghosts.ribbon, S.ghosts.rect, S.ghosts.point, S.ghosts.coverage);

    const el = ctx.renderer.domElement;
    S.onPointerDown = onPointerDown; S.onPointerMove = onPointerMove; S.onPointerUp = onPointerUp; S.onPointerLeave = onPointerLeave; S.onKeyDown = onKeyDown;
    el.addEventListener('pointerdown', S.onPointerDown);
    el.addEventListener('pointermove', S.onPointerMove);
    window.addEventListener('pointerup', S.onPointerUp);
    window.addEventListener('pointercancel', S.onPointerUp);
    el.addEventListener('pointerleave', S.onPointerLeave);
    window.addEventListener('keydown', S.onKeyDown);
    S.unsub.push(ctx.events.on('tool:selected', onToolSelected));
    S.unsub.push(ctx.events.on('settings:changed', (p = {}) => { if ('oneWay' in p) S.oneWay = !!p.oneWay; }));
    S.unsub.push(ctx.events.on('time:changed', refreshGhostEmissiveForTime));
    S.unsub.push(ctx.events.on('inspect:closed', () => { S.selectedBuildingId = null; hideCoverageRing(); }));
    S.unsub.push(ctx.events.on('building:removed', ({ building }) => {
      if (building?.id === S.selectedBuildingId) { S.selectedBuildingId = null; hideCoverageRing(); uiApi(ctx)?.setInfoPanel?.(null); }
    }));
  },

  update(dt, ctx) {
    if (S.drag) return; // ghost already tracks pointermove/synthetic updateDrag() calls
    if (S.pointer.over && S.tool && S.pointer.lastClient) {
      const hit = screenToHit(ctx, S.pointer.lastClient.x, S.pointer.lastClient.y);
      if (hit) updateHoverGhost(hit); else hideGhosts();
    }
  },

  async showcase(ctx, variant = 'default') {
    S.showcaseExtra = stageShowcase(ctx, internal, S.showcaseExtra, S.group);
  },

  dispose(ctx) {
    const el = ctx.renderer.domElement;
    if (S.onPointerDown) el.removeEventListener('pointerdown', S.onPointerDown);
    if (S.onPointerMove) el.removeEventListener('pointermove', S.onPointerMove);
    if (S.onPointerUp) { window.removeEventListener('pointerup', S.onPointerUp); window.removeEventListener('pointercancel', S.onPointerUp); }
    if (S.onPointerLeave) el.removeEventListener('pointerleave', S.onPointerLeave);
    if (S.onKeyDown) window.removeEventListener('keydown', S.onKeyDown);
    for (const u of S.unsub) { try { u(); } catch (_) { /* ignore */ } }
    S.unsub.length = 0;
    if (S.showcaseExtra) { for (const g of S.showcaseExtra.geos) g.dispose(); if (S.showcaseExtra.group) S.group?.remove(S.showcaseExtra.group); S.showcaseExtra = null; }
    if (S.ghosts) { S.ghosts.boxGeo.dispose(); S.ghosts.cylGeo.dispose(); S.ghosts.ribbonGeo.dispose(); }
    if (S.group) ctx.scene.remove(S.group);
    Object.assign(S, {
      ctx: null, group: null, ghosts: null, tool: null, drag: null, pointerId: null, clickStart: null, selectedBuildingId: null,
      pointer: { over: false, lastClient: null }, touches: new Set(), multiTouch: false, showcaseExtra: null, oneWay: false, unsub: [],
      onPointerDown: null, onPointerMove: null, onPointerUp: null, onPointerLeave: null, onKeyDown: null,
    });
  },
};
