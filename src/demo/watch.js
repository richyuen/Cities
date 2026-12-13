// demo/watch — "Watch it grow" (?watch=1): a city grown live from empty ground by the game's own rules, with a
// camera director and captions, the way Warism's Watch History plays a war out by itself.
//
// How it works: index.js generates the shipped demo city as usual (buildCity, no set-pieces, no warm-up) only to
// use it as a street plan. captureCity() copies out its roads, zoning, parks and civic buildings, the world is
// cleared and the simulation reset (a new city's $50,000), and createWatch() then plays it the way a player would,
// one decision at a time, with the money the city actually has:
//  - streets: it buys the planned road that opens the most land per dollar, weighted by RCI demand for that
//    land and by how close it is to the city so far (tools' price per metre, bridges at 3x); a road that opens no
//    land (the highway, connectors) waits until nothing better is left. A street must join a built street and a
//    lane (a footpath; most industrial land is reached by lanes) must touch a built road, so the network stays one
//    piece. It buys the next road only once the lots it opened before have mostly filled, or a while has passed;
//  - zoning: once a block's first street is in, the block's planned zoning and parks go in (both free, as in the
//    game; cells under a planned service stay unzoned);
//  - services: when enough grown buildings lack power, water, a school, police, a fire station or a clinic (the
//    simulation's coverage grids), it buys the one that would serve the most of them, at the old city's site or,
//    when that is built over or far away, at a free road-side spot by the thickest unserved cluster (tools' stamp
//    prices). It saves up for a service before it buys more streets;
//  - taxes: once a day it raises rates a point while profit is thin (the game's city services cost grows with
//    population, so a big city needs ~11%) and lowers them again when comfortable; no new streets while losing money;
//  - the downtown bus loop, once enough people live there.
// No house, shop or factory is placed: the normal growth pass builds them where RCI demand allows and the
// simulation levels them up, so how fast the city grows, what it grows and when the money comes in are the game's.
// Planned services the city never needs are never built.
//
// Pacing: everything waits in game seconds, so the speed buttons (which set clock.timeScale) speed up the whole
// game. The camera is driven only while the director is on (ARCHITECTURE §2: demo may move the camera in watch
// mode); any drag, wheel or WASD on the map hands it back to the player, and the Director button takes it again.

const TILE = 100;            // metres: one block (downtown's street grid is exactly 100 m)
const UTILITY = new Set(['power_plant', 'water_tower']);
const CIVIC = new Set(['fire_department', 'police_station', 'school', 'hospital']);
// Prices as the player pays them: tools/index.js PRICE_PER_M, BRIDGE_COST_MULTIPLIER and UTILITY_DEF costs,
// transit/index.js STOP_COST and LINE_COST (the bus line charges itself). Keep in step with those.
const PRICE_PER_M = { street: 100, avenue: 200, highway: 400, path: 20 };
const BRIDGE_MUL = 3;
const STAMP_COST = { power_plant: 8000, water_tower: 4000, fire_department: 6000, police_station: 5000, school: 5000, hospital: 8000 };
const BUS_COST = 6 * 400 + 2000;
// When a service is worth buying: grown buildings it would serve, population first, and for civic buildings at
// most one per `per` people (simulation coverage layers and Chebyshev radii in cells, simulation/model.js).
const SERVICE = {
  power_plant: { layer: 'power', radius: 18, need: 24, pop: 100, label: 'a power plant' },
  water_tower: { layer: 'water', radius: 14, need: 24, pop: 100, label: 'a water tower' },
  school: { layer: 'school', radius: 14, need: 25, pop: 1500, per: 4000, label: 'a school' },
  police_station: { layer: 'police', radius: 14, need: 30, pop: 3000, per: 6000, label: 'a police station' },
  fire_department: { layer: 'fire', radius: 14, need: 30, pop: 2500, per: 6000, label: 'a fire station' },
  hospital: { layer: 'hospital', radius: 16, need: 40, pop: 5000, per: 8000, label: 'a clinic' },
};
const BUS_POP = 1200;
const START = [-205, 0]; // where the first street goes (see bestRoad)
const SPEEDS = [1, 4, 16, 64];
const PACE = { title: 2.6, road: 0.6, service: 2, bus: 2.4, idle: 1 }; // game seconds
// Buy the next street once at most GATE_LOTS zoned, road-side lots are still empty, or after GATE_MAX game seconds.
const GATE_LOTS = 30;
const GATE_MAX = 90;
// Money kept back: a street is bought only if this much is left after it.
const STREET_RESERVE = 3000;
// A street joining two built street ends is bought ahead of other roads up to this price (see pickRoad)...
const CLOSER_MAX = 12000;
const EARLY_POP = 2000; // below this many people, street choice ignores RCI demand (see pickRoad)
const CLOSER_SPARE = 15000; // ...and only with this much to spare, so it never starves the young city of land

/** Districts in build order. `test` sorts a point into a district (first match wins, outskirts takes the rest);
 * the highway chapter holds the highway and its ramps whatever their position. Boxes follow demo/citygen.js. */
const DISTRICTS = [
  { id: 'downtown', centre: [0, 0], test: (x, z) => Math.abs(x) <= 205 && Math.abs(z) <= 205,
    roads: ['Breaking ground', 'A first street on empty land, paid for out of a new city\'s $50,000.'],
    fill: ['Downtown grows', 'Blocks are zoned as their streets go in, and buildings grow only where people want them.'] },
  { id: 'suburb', centre: [0, -390], test: (x, z) => z < -205 && z > -600 && Math.abs(x) <= 660,
    roads: ['The suburbs', 'With taxes coming in, streets push out past downtown.'],
    fill: ['Neighbourhoods fill in', 'Houses grow on the new lots, and schools help them grow bigger.'] },
  { id: 'highway', centre: [-100, -560], test: () => false,
    roads: ['The highway', 'The city pays for a highway along the edge of town, at $400 a metre.'] },
  { id: 'industrial', centre: [-410, 0], test: (x, z) => x < -205 && Math.abs(z) <= 205,
    roads: ['The industrial district', 'Wide streets west of downtown, for the jobs the new residents need.'],
    fill: ['Factories open', 'Industry grows where workers are looking for jobs.'] },
  { id: 'waterfront', centre: [400, 0], test: (x, z) => x > 205 && Math.abs(z) <= 205,
    roads: ['The waterfront', 'Downtown\'s streets run on east to the bay.'],
    fill: ['Life by the water', 'Waterfront blocks are zoned as their streets go in.'] },
  { id: 'outskirts', centre: [0, 0], test: () => true,
    roads: ['The outskirts', 'Connector roads reach out to the land between the districts.'],
    fill: ['The outskirts fill in', 'Homes and green belts grow along the new roads.'] },
];

const fmt = (n) => Math.round(n).toLocaleString('en-US');

function buildingCentre(world, b) {
  const c = world.cellToWorld(b.i, b.j), cs = world.cellSize;
  return { x: c.x + (b.w - 1) * cs / 2, z: c.z + (b.d - 1) * cs / 2 };
}

/** Copy the generated city out of the world: everything the replay needs, as plain data. */
export function captureCity(ctx) {
  const world = ctx.world;
  const roads = [];
  for (const e of world.roads.edges.values()) {
    const a = world.roads.nodes.get(e.a), b = world.roads.nodes.get(e.b);
    if (!a || !b) continue;
    roads.push({ a: { x: a.x, z: a.z }, b: { x: b.x, z: b.z }, kind: e.kind, bridge: !!e.bridge, oneway: e.oneway | 0 });
  }
  const zones = [], parks = [];
  for (const c of world.cells) {
    if (c.zone) zones.push({ i: c.i, j: c.j, zone: c.zone, density: c.density });
    else if (c.type === 'park') parks.push({ i: c.i, j: c.j, parkKind: c.parkKind ?? null });
  }
  const buildings = [...world.buildings.values()].map((b) => ({ ...b }));
  return { roads, zones, parks, buildings };
}

/** Clear the world after captureCity(), so the watch starts on empty ground. clearContent() resets park cells
 * without an event, so each former park cell is re-set through setCell (terrain and props drop their park look). */
export function clearForWatch(ctx, snap) {
  const world = ctx.world;
  world.clearContent();
  for (const p of snap.parks) world.setCell(p.i, p.j, { type: 'none', parkKind: undefined });
  ctx.modules.get('simulation')?.api?.reset?.();
}

/** What a road costs the player (tools' price per metre, bridges at 3x). */
export function roadCost(r) {
  const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);
  return Math.round(len * (PRICE_PER_M[r.kind] ?? 100) * (r.bridge ? BRIDGE_MUL : 1));
}

const nodeKey = (p) => `${Math.round(p.x * 2)},${Math.round(p.z * 2)}`;

/** The snapshot as a plan the watch can choose from: streets (with the planned zone cells each one would put beside
 * a road, and the blocks those cells are in), blocks (zoning and parks) and services. Houses, shops and
 * factories are not in the plan: growth builds them. */
export function planWatch(ctx, snap) {
  const world = ctx.world, W = world.size.w, H = world.size.h, cs = world.cellSize;
  const districtOf = (x, z) => {
    for (let k = 0; k < DISTRICTS.length; k++) if (DISTRICTS[k].id !== 'highway' && DISTRICTS[k].test(x, z)) return k;
    return DISTRICTS.length - 1;
  };
  const highway = DISTRICTS.findIndex((d) => d.id === 'highway');
  const tileKey = (x, z) => `${Math.floor(x / TILE)},${Math.floor(z / TILE)}`;
  const blocks = new Map();
  const blockAt = (x, z) => {
    const key = tileKey(x, z);
    let t = blocks.get(key);
    if (!t) {
      const [tx, tz] = key.split(',').map(Number);
      t = { key, x: (tx + 0.5) * TILE, z: (tz + 0.5) * TILE, district: districtOf((tx + 0.5) * TILE, (tz + 0.5) * TILE), zones: [], parks: [] };
      blocks.set(key, t);
    }
    return t;
  };
  const zoneAt = new Map(); // cell index -> { i, j, zone, density, block }
  // Cells under a planned service stay unzoned, or growth would build homes there before the city can afford it.
  const reserved = new Set();
  for (const b of snap.buildings) if (!b.zone && SERVICE[b.kind]) for (let j = b.j; j < b.j + b.d; j++) for (let i = b.i; i < b.i + b.w; i++) reserved.add(j * W + i);
  for (const z of snap.zones) { if (reserved.has(z.j * W + z.i)) continue; const p = world.cellToWorld(z.i, z.j); const t = blockAt(p.x, p.z); const rec = { ...z, block: t }; t.zones.push(rec); zoneAt.set(z.j * W + z.i, rec); }
  for (const p of snap.parks) { const w = world.cellToWorld(p.i, p.j); blockAt(w.x, w.z).parks.push(p); }

  const roads = [];
  for (const r of snap.roads) {
    const mx = (r.a.x + r.b.x) / 2, mz = (r.a.z + r.b.z) / 2;
    const rr = { ...r, mx, mz, cost: roadCost(r), ka: nodeKey(r.a), kb: nodeKey(r.b), built: false, near: [], blocks: new Set() };
    rr.district = r.kind === 'highway' || r.oneway ? highway : districtOf(mx, mz);
    // Planned zone cells whose centre lies within ~1.3 cells of the street: the land it opens to growth.
    const c0 = world.worldToCell(Math.min(r.a.x, r.b.x) - 2 * cs, Math.min(r.a.z, r.b.z) - 2 * cs);
    const c1 = world.worldToCell(Math.max(r.a.x, r.b.x) + 2 * cs, Math.max(r.a.z, r.b.z) + 2 * cs);
    const dx = r.b.x - r.a.x, dz = r.b.z - r.a.z, L2 = dx * dx + dz * dz || 1;
    for (let j = Math.max(0, c0.j); j <= Math.min(H - 1, c1.j); j++) for (let i = Math.max(0, c0.i); i <= Math.min(W - 1, c1.i); i++) {
      const z = zoneAt.get(j * W + i);
      if (!z) continue;
      const p = world.cellToWorld(i, j);
      const t = Math.max(0, Math.min(1, ((p.x - r.a.x) * dx + (p.z - r.a.z) * dz) / L2));
      if (Math.hypot(p.x - (r.a.x + t * dx), p.z - (r.a.z + t * dz)) <= cs * 1.3) { rr.near.push(j * W + i); rr.blocks.add(z.block); }
    }
    roads.push(rr);
  }
  const services = [];
  for (const b of snap.buildings) {
    if (b.zone || !SERVICE[b.kind]) continue; // homes, shops, factories: growth's job
    const c = buildingCentre(world, b);
    services.push({ rec: { ...b }, kind: b.kind, cost: STAMP_COST[b.kind] ?? 0, ci: b.i + (b.w - 1) / 2, cj: b.j + (b.d - 1) / 2, x: c.x, z: c.z, built: false });
  }
  const totalCost = roads.reduce((n, r) => n + r.cost, 0);
  return { roads, blocks, services, zoneAt, totalRoads: roads.length, totalCost };
}

function boundsFocus(pts, minR = 120) {
  if (!pts.length) return { x: 0, z: 0, r: minR };
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const [x, z] of pts) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (z < z0) z0 = z; if (z > z1) z1 = z; }
  return { x: (x0 + x1) / 2, z: (z0 + z1) / 2, r: Math.max(minR, Math.hypot(x1 - x0, z1 - z0) / 2) };
}

// ---------------------------------------------------------------------------------------------------------------
// Overlay

const CSS = `
.dw-root { position: fixed; inset: 0; pointer-events: none; z-index: 25; font-family: system-ui, sans-serif; color: #f5f7fa;
  --dw-bg: rgba(20, 25, 33, 0.84); --dw-yellow: #F7C948;
  --dw-display: "Arial Rounded MT Bold", "Segoe UI Black", "Arial Black", "Segoe UI", system-ui, sans-serif; }
body.dw-active .lc-show-ui { display: none !important; }
.dw-cap { position: absolute; top: 18px; left: 50%; transform: translateX(-50%); width: min(560px, calc(100vw - 32px)); padding: 12px 20px 14px;
  border-radius: 16px; background: var(--dw-bg); box-shadow: 0 4px 0 rgba(0,0,0,.25); text-align: center; }
.dw-kick { font-size: 11px; font-weight: 800; letter-spacing: 2px; text-transform: uppercase; opacity: .7; }
.dw-title { font: 800 26px/1.15 var(--dw-display); color: var(--dw-yellow); margin-top: 4px; transition: opacity .35s; }
.dw-line { font-size: 14px; line-height: 1.4; opacity: .9; margin-top: 4px; min-height: 20px; transition: opacity .35s; }
.dw-fade .dw-title, .dw-fade .dw-line { opacity: 0; }
.dw-bar { height: 5px; border-radius: 3px; background: rgba(255,255,255,.14); margin-top: 10px; overflow: hidden; }
.dw-bar i { display: block; height: 100%; width: 0; background: var(--dw-yellow); transition: width .4s; }
.dw-stats { display: flex; justify-content: center; gap: 22px; margin-top: 8px; font-size: 12px; opacity: .85; }
.dw-status { margin-top: 6px; min-height: 16px; font-size: 12px; color: var(--dw-yellow); opacity: .9; }
.dw-stats b { font: 800 15px/1 var(--dw-display); font-variant-numeric: tabular-nums; margin-right: 4px; color: #fff; }
.dw-ctl { position: absolute; bottom: 18px; left: 50%; transform: translateX(-50%); display: flex; gap: 6px; padding: 7px; border-radius: 14px;
  background: var(--dw-bg); box-shadow: 0 4px 0 rgba(0,0,0,.25); pointer-events: auto; }
.dw-ctl button, .dw-card button { cursor: pointer; border: 0; border-radius: 10px; padding: 9px 14px; font: 800 14px/1 var(--dw-display);
  background: rgba(255,255,255,.12); color: #fff; white-space: nowrap; }
.dw-ctl button:hover, .dw-card button:hover { filter: brightness(1.15); }
.dw-ctl button.on { background: var(--dw-yellow); color: #1a1e25; }
.dw-ctl .dw-sep { width: 1px; margin: 4px 2px; background: rgba(255,255,255,.18); }
.dw-card { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); pointer-events: auto; min-width: 320px; max-width: calc(100vw - 32px);
  text-align: center; padding: 22px 28px; border-radius: 18px; background: rgba(20,25,33,.92); box-shadow: 0 6px 0 rgba(0,0,0,.3); }
.dw-card h2 { margin: 0 0 6px; font: 800 28px/1.1 var(--dw-display); color: var(--dw-yellow); }
.dw-card p { margin: 6px 0; font-size: 15px; opacity: .9; }
.dw-card .dw-btns { display: flex; gap: 10px; justify-content: center; margin-top: 16px; flex-wrap: wrap; }
.dw-card button.primary { background: var(--dw-yellow); color: #1a1e25; }
@media (max-width: 640px) { .dw-title { font-size: 20px; } .dw-ctl button { padding: 8px 9px; font-size: 12px; } .dw-ctl { bottom: 10px; } }
`;

const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };

// ---------------------------------------------------------------------------------------------------------------
// The watch itself

export function createWatch(ctx, snap, { addBusLine } = {}) {
  const world = ctx.world;
  const plan = planWatch(ctx, snap);
  const roadsLeftNow = () => plan.roads.reduce((n, r) => n + (r.built ? 0 : 1), 0);
  const city = ctx.params?.get?.('city') || 'Brickport';
  const mod = (id) => { const m = ctx.modules.get(id); return m?.status === 'ok' ? m.api : null; };
  const simApi = () => mod('simulation');
  // getBudget().money is the live treasury; getStats() only refreshes once a simulation tick.
  const money = () => { const sim = simApi(); const m = sim?.getBudget?.()?.money ?? sim?.getStats?.()?.money; return Number.isFinite(m) ? m : 0; };
  const usd = (n) => `${n < 0 ? '-' : ''}$${fmt(Math.abs(n))}`;
  const S = {
    idx: 0, wait: 0.8, waitedBusy: 0, waitedGate: 0, speed: 4, paused: false, done: false, finished: false, director: true,
    built: 0, roads: 0, spent: 0, caption: null, captionAt: -1, status: '', gameTime: 0, emptyLots: 0, lotsAcc: 1,
    cam: null, az: -0.75, focus: { x: 0, z: 0, r: 520 },
    prevClockPaused: ctx.clock.paused, prevHud: true, unsub: [],
  };

  // --- overlay ---
  if (!document.getElementById('dw-style')) {
    const st = document.createElement('style'); st.id = 'dw-style'; st.textContent = CSS; document.head.append(st);
  }
  const root = el('div', 'dw-root');
  const cap = el('div', 'dw-cap');
  const kick = el('div', 'dw-kick', `Watching ${escapeHtml(city)} grow`);
  const title = el('div', 'dw-title', 'Empty land');
  const line = el('div', 'dw-line', 'Nothing here yet. Watch a city grow from scratch, by the game\'s own rules.');
  const bar = el('div', 'dw-bar', '<i></i>');
  const stats = el('div', 'dw-stats');
  const status = el('div', 'dw-status');
  cap.append(kick, title, line, bar, stats, status);
  const ctl = el('div', 'dw-ctl');
  const btn = (label, fn, tip) => { const b = el('button', '', label); b.title = tip || ''; b.addEventListener('click', fn); return b; };
  const pauseBtn = btn('Pause', () => setPaused(!S.paused), 'Pause or resume the build');
  const speedBtns = SPEEDS.map((s) => btn(`${s}x`, () => setSpeed(s), `Run the game at ${s}x speed`));
  const dirBtn = btn('Director', () => setDirector(!S.director), 'Let the camera follow the build by itself');
  const takeBtn = btn('Play from here', () => stop(), 'Stop watching and play the city as it stands');
  ctl.append(pauseBtn, el('span', 'dw-sep'), ...speedBtns, el('span', 'dw-sep'), dirBtn, el('span', 'dw-sep'), takeBtn);
  root.append(cap, ctl);
  (document.body).append(root);
  document.body.classList.add('dw-active');

  // --- camera hand-off: any player camera input turns the director off ---
  const canvas = ctx.renderer?.domElement;
  const takeCamera = () => { if (S.director && !S.done) setDirector(false); };
  const onKey = (e) => {
    if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
    if (/^(Key[WASDQE]|Arrow)/.test(e.code)) takeCamera();
  };
  if (canvas) {
    canvas.addEventListener('pointerdown', takeCamera);
    canvas.addEventListener('wheel', takeCamera, { passive: true });
    S.unsub.push(() => { canvas.removeEventListener('pointerdown', takeCamera); canvas.removeEventListener('wheel', takeCamera); });
  }
  window.addEventListener('keydown', onKey);
  S.unsub.push(() => window.removeEventListener('keydown', onKey));

  // Start in the morning, at the build's pace.
  ctx.clock.set?.(7.25);
  ctx.clock.paused = false;
  setSpeed(S.speed);
  refresh();

  function setSpeed(s) {
    S.speed = s;
    if (!S.done) ctx.clock.timeScale = s;
    speedBtns.forEach((b, k) => b.classList.toggle('on', SPEEDS[k] === s));
  }
  function setPaused(p) {
    S.paused = p;
    ctx.clock.paused = p;
    pauseBtn.textContent = p ? 'Resume' : 'Pause';
    pauseBtn.classList.toggle('on', p);
  }
  function setDirector(on) {
    S.director = on;
    dirBtn.classList.toggle('on', on);
    if (on) S.cam = null; // re-read the camera so the director eases from wherever the player left it
  }
  setDirector(true);

  function setCaption(c) {
    if (!c || c === S.caption) return;
    S.caption = c;
    cap.classList.add('dw-fade');
    setTimeout(() => { title.textContent = c[0]; line.textContent = c[1]; cap.classList.remove('dw-fade'); }, 300);
  }

  function setStatus(t) { if (t !== S.status) { S.status = t; status.textContent = t; } }

  function refresh() {
    const pop = simApi()?.getStats?.()?.population ?? 0;
    const pct = plan.totalRoads ? Math.min(100, ((plan.totalRoads - roadsLeftNow()) / plan.totalRoads) * 100) : 100;
    bar.firstChild.style.width = `${pct.toFixed(1)}%`;
    const day = 1 + Math.floor(S.gameTime / (ctx.clock.dayLengthSec || 600));
    stats.innerHTML = `<span><b>${fmt(day)}</b>day</span><span><b>${fmt(ctx.world.buildings.size)}</b>buildings</span><span><b>${fmt(pop)}</b>people</span><span><b>${usd(money())}</b>in the bank</span>`;
  }

  /** Zoned cells beside a road that nothing has grown on yet (the growth pass only builds beside a road). */
  function countEmptyLots() {
    const W = world.size.w, H = world.size.h, cells = world.cells;
    const isRoad = (i, j) => i >= 0 && j >= 0 && i < W && j < H && cells[j * W + i].type === 'road';
    let n = 0;
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      const c = cells[j * W + i];
      if (!c.zone || c.buildingId || c.type !== 'zone') continue;
      if (isRoad(i - 1, j) || isRoad(i + 1, j) || isRoad(i, j - 1) || isRoad(i, j + 1)) n++;
    }
    return n;
  }

  // --- step execution ---
  function addRoad(r) {
    if (world.addRoad(r.a, r.b, r.kind, { bridge: !!r.bridge, oneway: r.oneway | 0 })) S.roads++;
  }
  function fits(b) {
    for (let j = b.j; j < b.j + b.d; j++) for (let i = b.i; i < b.i + b.w; i++) {
      const c = world.cellAt(i, j);
      if (!c || c.buildingId || c.type === 'road' || c.type === 'water') return false;
    }
    return true;
  }
  function pay(cost) {
    if (cost <= 0) return true;
    const sim = simApi();
    if (!sim?.spend) return true;
    if (!sim.spend(cost)) return false;
    S.spent += cost;
    return true;
  }

  // --- the player's decisions ---
  const served = new Set();      // planned zone cells that have a street beside them
  const visited = new Set();     // districts whose title card has been shown
  const filled = new Set();      // districts whose first block has been zoned
  let roadsLeft = plan.roads.length;

  const moves = [];
  const lastBuilt = {};
  function note(m) { moves.push(`d${1 + Math.floor(S.gameTime / (ctx.clock.dayLengthSec || 600))} ${m}`); if (moves.length > 400) moves.shift(); }
  function weightOf(zone, demand) { return 0.1 + (demand?.[zone] ?? 0.5); }

  // What each planned road joins: roads sharing an end, and for a lane (a footpath: the game does not join paths
  // to the street network) the streets its ends touch. Streets are bought only joined to a built street, so the
  // network stays one piece; a lane only once a road it joins is in, so no block grows off an orphan lane.
  const links = new Map(plan.roads.map((r) => [r, new Set()]));
  {
    const atNode = new Map();
    for (const r of plan.roads) for (const k of [r.ka, r.kb]) { if (!atNode.has(k)) atNode.set(k, []); atNode.get(k).push(r); }
    for (const list of atNode.values()) for (const a of list) for (const b of list) if (a !== b) links.get(a).add(b);
    const segDist = (p, r) => {
      const dx = r.b.x - r.a.x, dz = r.b.z - r.a.z, L2 = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((p.x - r.a.x) * dx + (p.z - r.a.z) * dz) / L2));
      return Math.hypot(p.x - (r.a.x + t * dx), p.z - (r.a.z + t * dz));
    };
    const streets = plan.roads.filter((r) => r.kind !== 'path');
    for (const p of plan.roads) {
      if (p.kind !== 'path') continue;
      for (const st of streets) if (segDist(p.a, st) <= world.cellSize || segDist(p.b, st) <= world.cellSize) { links.get(p).add(st); links.get(st).add(p); }
    }
  }
  const isLane = (r) => r.kind === 'path';
  const streetEnds = new Set(); // plan node keys where a built street (not a lane) ends
  const builtKinds = new Set(); // service kinds the watch has actually built
  /** Can `r` be bought now without leaving it cut off? A street needs a built street at one end, a lane any built road. */
  const joined = (r) => { for (const o of links.get(r)) if (o.built && (isLane(r) || !isLane(o))) return true; return false; };

  /** The planned street worth buying next, or null when none is left. A street is scored by the best land per
   * dollar along a run of up to four unbuilt streets starting with it, so the city will pay for a street that
   * opens little when it leads to land people want (the first factories, out past downtown). */
  let roadPick = null, roadPickAt = -1e9;
  function bestRoad() {
    // Working this out walks many street runs, so it is redone only after a purchase or every few game seconds.
    if (roadPick && !roadPick.built && S.gameTime - roadPickAt < 8) return roadPick;
    roadPick = pickRoad(); roadPickAt = S.gameTime;
    return roadPick;
  }
  function pickRoad() {
    // Demand only steers once the town has some size: in the first hours it swings with every new block, so the
    // same city would open different streets from one watch to the next (and some of those starts stall for a day
    // with no shop land). Until then every kind of land counts the same, and day one always plays out the same way.
    const pop0 = simApi()?.getStats?.()?.population ?? 0;
    const demand = pop0 >= EARLY_POP ? simApi()?.getDemand?.() : null;
    let cx = 0, cz = 0, n = 0;
    const value = new Map();
    for (const r of plan.roads) {
      if (r.built) { cx += r.mx; cz += r.mz; n++; continue; }
      let v = 0;
      for (const c of r.near) if (!served.has(c)) v += weightOf(plan.zoneAt.get(c).zone, demand);
      value.set(r, v);
    }
    if (n) { cx /= n; cz /= n; }
    else {
      // The first street: where homes and shops (downtown) meet factory land (the industrial district), so the
      // first residents have jobs to go to. Downtown alone stalls at a few hundred people with no work for them.
      // It is a real street (lanes hang off streets); the land its lanes open counts too.
      let first = null, firstScore = -1;
      for (const r of plan.roads) {
        if (isLane(r) || Math.hypot(r.mx - START[0], r.mz - START[1]) > 220) continue;
        const cells = [...r.near];
        for (const o of links.get(r)) if (isLane(o)) cells.push(...o.near);
        const kinds = new Set(cells.map((c) => plan.zoneAt.get(c).zone));
        if (!kinds.has('i') || kinds.size < 2) continue;
        const sc = cells.length / Math.max(1, r.cost);
        if (sc > firstScore) { firstScore = sc; first = r; }
      }
      if (first) return first;
    }
    // A short street whose both ends are already on built streets closes a gap a player would not leave: without
    // it the street beside it ends in a cul-de-sac one block from the road it should meet. It opens no new land,
    // so the land-per-dollar score below would leave it to the very end; buy it first.
    let closer = null;
    for (const r of plan.roads) {
      if (r.built || isLane(r) || r.cost > CLOSER_MAX || !streetEnds.has(r.ka) || !streetEnds.has(r.kb)) continue;
      if (!closer || r.cost < closer.cost) closer = r;
    }
    // A young town buys one only with money to spare; from EARLY_POP on, the city saves up for it before any other street.
    if (closer && (pop0 >= EARLY_POP || money() >= closer.cost + CLOSER_SPARE)) return closer;
    // Best land per dollar over a run of up to 4 roads starting with r (a street may lead on to streets or lanes,
    // a lane only to lanes), so a street that opens little itself but leads to good land still scores.
    const runScore = (r) => {
      let best = 0;
      const walk = (road, v, cost, depth, seen) => {
        v += value.get(road); cost += road.cost;
        if (v > 0) best = Math.max(best, v / Math.max(1, cost));
        if (depth >= 4) return;
        for (const nx of links.get(road)) {
          if (nx.built || seen.has(nx) || (isLane(road) && !isLane(nx))) continue;
          seen.add(nx); walk(nx, v, cost, depth + 1, seen); seen.delete(nx);
        }
      };
      walk(r, 0, 0, 1, new Set([r]));
      return best;
    };
    let best = null, bestScore = -1;
    for (const pass of [true, false]) { // joined roads first; a stray piece only when nothing joins on
      for (const r of plan.roads) {
        if (r.built) continue;
        if (pass ? n && !joined(r) : isLane(r)) continue; // a lane is never bought cut off
        const d = n ? Math.hypot(r.mx - cx, r.mz - cz) : Math.hypot(r.mx, r.mz);
        const per = runScore(r);
        // Land per dollar, nearer the city first; a street that leads to nothing comes last.
        const score = per > 0 ? per * 1e4 / (1 + d / 600) : 1e-3 / (1 + d / 300) / (1 + r.cost / 1e4);
        if (score > bestScore) { bestScore = score; best = r; }
      }
      if (best) break;
    }
    return best;
  }

  /** Put a block's planned zoning and parks in (its first street is in). */
  function openBlock(t) {
    if (!t.zonedDone) {
      t.zonedDone = true;
      for (const p of t.parks) {
        const c = world.cellAt(p.i, p.j);
        if (c && c.type === 'none' && !c.buildingId) world.setCell(p.i, p.j, { type: 'park', parkKind: p.parkKind ?? undefined });
      }
      for (const z of t.zones) world.setZone(z.i, z.j, z.zone, z.density);
      if (t.zones.length && !filled.has(t.district)) { filled.add(t.district); setCaption(DISTRICTS[t.district].fill); }
    }
  }

  /** Grown buildings that lack `layer` coverage (the simulation's coverage grid), as [i, j] cells. */
  function unserved(layer) {
    const grid = simApi()?.getCoverageGrid?.(layer);
    if (!grid) return [];
    const W = world.size.w, out = [];
    for (const b of world.buildings.values()) if (b.zone && !grid[b.j * W + b.i]) out.push([b.i, b.j]);
    return out;
  }

  /** The service most needed now ({ svc, def }), or null; looked up every few game seconds (it reads six
   * coverage grids over every building). Power and water first. */
  let svcCache = null, svcCheckAt = -1e9;
  function neededService() {
    if (S.gameTime - svcCheckAt < 3) return svcCache;
    svcCheckAt = S.gameTime;
    svcCache = findNeededService();
    return svcCache;
  }
  function findNeededService() {
    const pop = simApi()?.getStats?.()?.population ?? 0;
    for (const kind of Object.keys(SERVICE)) {
      const def = SERVICE[kind];
      if (pop < def.pop) continue;
      if (def.per && plan.services.filter((sv) => sv.built && sv.kind === kind).length >= Math.max(1, Math.floor(pop / def.per))) continue;
      // The coverage grid catches up with a new service on the next simulation ticks: give it a moment.
      if (S.gameTime - (lastBuilt[kind] ?? -1e9) < 60) continue;
      const lack = unserved(def.layer);
      if (lack.length < def.need) continue;
      const covers = (sv) => { let v = 0; for (const [i, j] of lack) if (Math.max(Math.abs(i - sv.ci), Math.abs(j - sv.cj)) <= def.radius) v++; return v; };
      let best = null, bestValue = 0;
      for (const sv of plan.services) {
        if (sv.built || sv.kind !== kind || !fits(sv.rec)) continue;
        const v = covers(sv);
        if (v > bestValue) { bestValue = v; best = sv; }
      }
      // The old city's site when it serves nearly as many as the best free spot by the thickest unserved cluster
      // (the old site may be built over or far from where people live now), as a player would place it.
      const spot = findSpot(kind, def, lack);
      const spotValue = spot ? covers(spot) : 0;
      if (best && bestValue >= def.need && bestValue >= spotValue * 0.75) return { svc: best, def };
      if (spot && spotValue >= def.need) return { svc: spot, def };
    }
    return null;
  }

  /** A free spot for a new `kind` near the thickest cluster of `lack` (unserved buildings), or null. Prefers bare
   * land beside a road; zoned but empty lots will do (their zoning is cleared when it is built). */
  function findSpot(kind, def, lack) {
    const tpl = plan.services.find((sv) => sv.kind === kind)?.rec;
    if (!tpl || !lack.length) return null;
    const R = def.radius;
    const step = Math.max(1, Math.ceil(lack.length / 160));
    let hub = null, hubN = 0;
    for (let k = 0; k < lack.length; k += step) {
      const [i, j] = lack[k];
      let n = 0;
      for (const [a, b] of lack) if (Math.max(Math.abs(a - i), Math.abs(b - j)) <= R) n++;
      if (n > hubN) { hubN = n; hub = lack[k]; }
    }
    if (!hub || hubN < def.need) return null;
    const w = tpl.w || 1, d = tpl.d || 1, reach = Math.floor(R / 2);
    const cellOk = (i, j) => { const c = world.cellAt(i, j); return c && !c.buildingId && (c.type === 'none' || c.type === 'zone'); };
    const nearRoad = (i, j) => {
      for (let y = j - 1; y <= j + d; y++) for (let x = i - 1; x <= i + w; x++) {
        if (x >= i && x < i + w && y >= j && y < j + d) continue;
        const c = world.cellAt(x, y);
        if (c && c.type === 'road') return true;
      }
      return false;
    };
    let best = null, bestScore = Infinity;
    for (let j = hub[1] - reach; j <= hub[1] + reach; j++) for (let i = hub[0] - reach; i <= hub[0] + reach; i++) {
      let ok = true, zoned = 0;
      for (let y = j; y < j + d && ok; y++) for (let x = i; x < i + w; x++) {
        if (!cellOk(x, y)) { ok = false; break; }
        if (world.cellAt(x, y).zone) zoned++;
      }
      if (!ok || !nearRoad(i, j)) continue;
      const score = Math.max(Math.abs(i - hub[0]), Math.abs(j - hub[1])) + zoned * 2;
      if (score < bestScore) { bestScore = score; best = [i, j]; }
    }
    if (!best) return null;
    const rec = { ...tpl, i: best[0], j: best[1] };
    delete rec.id;
    const c = buildingCentre(world, rec);
    return { rec, kind, cost: STAMP_COST[kind] ?? 0, ci: rec.i + (w - 1) / 2, cj: rec.j + (d - 1) / 2, x: c.x, z: c.z, built: false, own: true };
  }

  function districtTitle(d, focus) {
    if (visited.has(d)) return false;
    visited.add(d);
    setCaption(DISTRICTS[d].roads);
    S.focus = focus;
    return true;
  }

  /** Taxes, as a player watching the budget would: up a point while profit is thin (at most 12%), back down
   * toward the default 9% once it is comfortable. Once a game day. */
  function manageTaxes() {
    const sim = simApi();
    if (!sim?.getBudget || !sim.setTaxRate) return false;
    const day = Math.floor(S.gameTime / (ctx.clock.dayLengthSec || 600));
    if (day === S.taxDay) return false;
    S.taxDay = day;
    const b = sim.getBudget(), net = b.perDay?.net ?? 0, rate = b.taxRate?.r ?? 0.09;
    const pop = sim.getStats?.()?.population ?? 0;
    let next = rate;
    const income = b.perDay?.income?.total ?? 0;
    // The game's city services cost grows with population, so a big city has to raise its rates (towards ~11%):
    // keep about a tenth of income as profit to pay for new streets.
    if (pop > 5000 && net < income * 0.08) next = Math.min(0.12, rate + 0.01);
    else if (net > income * 0.25 && rate > 0.09) next = Math.max(0.09, rate - 0.01);
    next = Math.round(next * 100) / 100;
    if (next === Math.round(rate * 100) / 100) return false;
    for (const z of ['r', 'c', 'i']) sim.setTaxRate(z, next);
    note(`taxes ${Math.round(next * 100)}%`);
    setStatus(`${next > rate ? 'Raised' : 'Lowered'} taxes to ${Math.round(next * 100)}% to ${next > rate ? 'balance the budget' : 'bring more people in'}`);
    return true;
  }

  /** Make one move. Returns the game seconds to wait before the next. */
  function decide() {
    const sim = simApi();
    const pop = sim?.getStats?.()?.population ?? 0;
    if (manageTaxes()) return PACE.service;
    // 1. Services the grown city needs: save up for them before buying more streets.
    const need = neededService();
    if (need) {
      const { svc, def } = need;
      if (!fits(svc.rec)) { svc.built = true; svcCheckAt = -1e9; return PACE.idle; } // built over while saving up: pick again
      if (!pay(svc.cost)) { setStatus(`Saving up for ${def.label}: ${usd(money())} of ${usd(svc.cost)}`); return PACE.idle; }
      svc.built = true;
      if (svc.own) plan.services.push(svc);
      svcCheckAt = -1e9;
      lastBuilt[svc.kind] = S.gameTime;
      note(`${svc.kind} $${svc.cost}`);
      if (svc.own) for (let j = svc.rec.j; j < svc.rec.j + (svc.rec.d || 1); j++) for (let i = svc.rec.i; i < svc.rec.i + (svc.rec.w || 1); i++) if (world.cellAt(i, j)?.zone) world.setZone(i, j, null, 0);
      const id = world.addBuilding({ ...svc.rec });
      if (id) { S.built++; builtKinds.add(svc.kind); mod('buildings')?.flash?.(id); }
      setStatus(`Built ${def.label} for ${usd(svc.cost)}`);
      S.focus = { x: svc.x, z: svc.z, r: 130 };
      return PACE.service;
    }
    // 2. The bus loop, once downtown has the people for it (not worth waiting on).
    if (!S.busDone && pop >= BUS_POP && money() >= BUS_COST * 2) {
      S.busDone = true;
      try { addBusLine?.(); } catch (e) { ctx.log('[demo] watch: bus line failed', e); }
      setCaption(['The first bus line', 'Six stops loop around downtown, and the first buses start their rounds.']);
      S.focus = { x: -50, z: 100, r: 180 };
      return PACE.bus;
    }
    // 3. The next street, once the land opened so far has mostly filled.
    const r = bestRoad();
    if (!r) { finish(); return 0; }
    const opensLand = r.near.some((c) => !served.has(c));
    const closesGap = !isLane(r) && streetEnds.has(r.ka) && streetEnds.has(r.kb);
    if (!closesGap && roadsLeft < plan.roads.length && S.emptyLots > GATE_LOTS && S.waitedGate < GATE_MAX) {
      S.waitedGate += PACE.idle;
      setStatus(`Waiting for the new blocks to fill: ${fmt(S.emptyLots)} empty lots`);
      return PACE.idle;
    }
    // No new streets while the city is losing money (unless the treasury is deep): each one adds upkeep.
    const net = sim?.getBudget?.()?.perDay?.net ?? 0;
    if (pop > 5000 && net < -2000 && money() < 100000) { setStatus(`Holding off on new streets until the budget is back in the black (${usd(Math.round(net))} a day)`); return PACE.idle; }
    if (districtTitle(r.district, { x: r.mx, z: r.mz, r: 220 })) return PACE.title;
    // Until the first power plant and water tower stand, keep their price in hand: two big streets bought on day
    // one can otherwise leave the young town unable to afford power for a whole day.
    const reserve = STREET_RESERVE + (builtKinds.has('power_plant') ? 0 : STAMP_COST.power_plant) + (builtKinds.has('water_tower') ? 0 : STAMP_COST.water_tower);
    if (money() < r.cost + reserve || !pay(r.cost)) { setStatus(`Saving up for the next ${opensLand ? 'street' : 'road'}: ${usd(money())} of ${usd(r.cost + reserve)}`); return PACE.idle; }
    note(`${r.kind} $${r.cost} d${r.district} opens ${r.near.filter((c) => !served.has(c)).length}`);
    S.waitedGate = 0;
    r.built = true; roadsLeft--;
    if (!isLane(r)) { streetEnds.add(r.ka); streetEnds.add(r.kb); }
    addRoad(r);
    for (const c of r.near) served.add(c);
    for (const t of r.blocks) openBlock(t);
    setStatus(`Built a ${r.kind === 'highway' ? 'stretch of highway' : r.kind === 'path' ? 'lane' : r.kind} for ${usd(r.cost)}`);
    S.focus = { x: r.mx, z: r.mz, r: 150 };
    return PACE.road;
  }

  function finish() {
    if (S.finished) return;
    S.finished = true;
    setStatus('');
    refresh();
    const pop = simApi()?.getStats?.()?.population ?? 0;
    const days = 1 + Math.floor(S.gameTime / (ctx.clock.dayLengthSec || 600));
    setCaption([`${city} is laid out`, `Every street of the plan is paid for and zoned, after ${fmt(days)} game days.`]);
    S.focus = { x: 0, z: -120, r: 760 };
    const card = el('div', 'dw-card');
    card.innerHTML = `<h2>${escapeHtml(city)} is laid out</h2><p>${fmt(days)} game days, ${usd(S.spent)} spent on streets and services, ${fmt(ctx.world.buildings.size)} buildings and ${fmt(pop)} people.</p><p>The empty lots keep filling as long as people want to move in.</p>`;
    const btns = el('div', 'dw-btns');
    btns.append(
      btn('Play this city', () => stop(), 'Close this and play'),
      btn('Keep watching', () => card.remove(), 'Close this card; the camera keeps circling'),
      btn('Watch again', () => location.reload(), 'Start again from empty land'),
    );
    btns.firstChild.classList.add('primary');
    card.append(btns);
    root.append(card);
  }

  /** End the watch: overlay gone, HUD and clock back, the city stays as it is and is the player's. */
  function stop() {
    if (S.done) return;
    S.done = true;
    for (const off of S.unsub) { try { off(); } catch (_) { /* ignore */ } }
    S.unsub.length = 0;
    root.remove();
    document.body.classList.remove('dw-active');
    ctx.clock.timeScale = 1;
    ctx.clock.paused = false;
    mod('ui')?.setHudVisible?.(S.prevHud);
    // A reload from here should open the city normally, not start the watch again.
    try {
      const url = new URL(location.href);
      url.searchParams.delete('watch'); url.searchParams.delete('menu');
      history.replaceState(history.state, '', url);
    } catch (_) { /* ignore */ }
  }

  // --- director camera ---
  function driveCamera(dt) {
    const camera = ctx.camera, controls = ctx.controls;
    const f = S.focus;
    const dist = Math.min(1250, Math.max(170, f.r * 2.3 + 70));
    if (!S.cam) {
      const t = controls.target, p = camera.position;
      const dx = p.x - t.x, dz = p.z - t.z;
      S.az = Math.atan2(dz, dx);
      S.cam = { x: t.x, z: t.z, dist: Math.max(170, Math.hypot(dx, p.y - t.y, dz)) };
      if (camera.fov !== 46) { camera.fov = 46; camera.updateProjectionMatrix(); }
    }
    const k = 1 - Math.exp(-dt / 1.6);
    S.cam.x += (f.x - S.cam.x) * k;
    S.cam.z += (f.z - S.cam.z) * k;
    S.cam.dist += (dist - S.cam.dist) * (1 - Math.exp(-dt / 2.2));
    S.az += dt * (S.finished ? 0.09 : 0.045);
    const pitch = 0.62; // ~35 degrees down
    const ty = world.getHeight(S.cam.x, S.cam.z);
    const h = Math.cos(pitch) * S.cam.dist;
    controls.target.set(S.cam.x, ty, S.cam.z);
    camera.position.set(S.cam.x + Math.cos(S.az) * h, ty + Math.sin(pitch) * S.cam.dist, S.cam.z + Math.sin(S.az) * h);
  }

  let refreshAcc = 0;
  return {
    get plan() { return plan; },
    get state() { return { roadsLeft: roadsLeftNow(), totalRoads: plan.totalRoads, built: S.built, roads: S.roads, spent: S.spent, gameTime: S.gameTime, emptyLots: S.emptyLots, status: S.status, speed: S.speed, paused: S.paused, director: S.director, done: S.done, finished: S.finished }; },
    get moves() { return moves.slice(); },
    stop, setSpeed, setPaused, setDirector,
    update(dt) {
      if (S.done) return;
      if (!S.hudHidden) {
        // First frame: ui has finished its own init by now (demo inits before it). Clean picture while watching.
        S.hudHidden = true;
        const ui = mod('ui');
        S.prevHud = ui?.isHudVisible?.() ?? true;
        ui?.setHudVisible?.(false);
      }
      const gdt = S.paused ? 0 : dt * S.speed; // game seconds this frame (the speed buttons set clock.timeScale)
      S.gameTime += gdt;
      S.lotsAcc += dt;
      if (S.lotsAcc >= 0.5) { S.lotsAcc = 0; S.emptyLots = countEmptyLots(); }
      if (!S.paused && !S.finished) {
        S.wait -= gdt;
        if (S.wait <= 0) {
          S.wait = decide();
        }
      }
      if (S.director) driveCamera(dt);
      refreshAcc += dt;
      if (refreshAcc > 0.25) { refreshAcc = 0; refresh(); }
    },
    dispose() { stop(); },
  };
}

function escapeHtml(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]); }
