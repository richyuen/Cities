// demo/watch — "Watch it grow" (?watch=1): the demo city built live from empty ground, with a camera director and
// captions, the way Warism's Watch History plays a war out by itself.
//
// How it works: index.js generates the shipped demo city exactly as usual (buildCity, no set-pieces, no warm-up),
// captureCity() copies it out (roads, zoning, parks, buildings), the world is cleared and the simulation reset, and
// then createWatch() lays the same city back down a piece at a time through the public World mutators (the same
// replay menu/serialize.js uses for Load): each district's streets one by one, its power and water, then its
// blocks, nearest the district's heart first, each block's zoning, parks, alleys, civic buildings and buildings in
// one frame. Every other module reacts through world events as it does for a player's edits: roads mesh, traffic
// drives the new streets, props dress them, the simulation counts the people moving in, and the normal growth pass
// fills leftover zoned gaps on its own.
//
// Pacing: buildings are added in whole-block batches and the next batch waits until buildings' chunk re-merge has
// finished (buildings.api.busy()), because a chunk touched mid-rebuild restarts its merge (a steady drip of single
// buildings could keep a quarter of the map from ever being redrawn).
//
// The camera is driven only while the director is on (ARCHITECTURE §2: demo may move the camera in watch mode);
// any drag, wheel or WASD on the map hands it back to the player, and the Director button takes it again.

const TILE = 100;            // metres: one block-sized batch (downtown's street grid is exactly 100 m)
const UTILITY = new Set(['power_plant', 'water_tower']);
const CIVIC = new Set(['fire_department', 'police_station', 'school', 'hospital']);
const SPEEDS = [1, 2, 4];
const PACE = { title: 2.6, roads: 0.32, tile: 1.1, bus: 2.4, maxWait: 6 }; // seconds at 1x
const ROADS_PER_STEP = 2;

/** Districts in build order. `test` sorts a point into a district (first match wins, outskirts takes the rest);
 * the highway chapter holds the highway and its ramps whatever their position. Boxes follow demo/citygen.js. */
const DISTRICTS = [
  { id: 'downtown', centre: [0, 0], test: (x, z) => Math.abs(x) <= 205 && Math.abs(z) <= 205,
    roads: ['Breaking ground', 'Two avenues cross on empty land, and a grid of streets grows out from them.'],
    util: ['Power and water', 'A power plant and water towers come on before anyone moves in.'],
    fill: ['Downtown rises', 'Shops and flats fill the blocks around Central Park, one block at a time.'] },
  { id: 'suburb', centre: [0, -390], test: (x, z) => z < -205 && z > -600 && Math.abs(x) <= 660,
    roads: ['The suburbs', 'Streets push out past downtown, with room for houses and gardens.'],
    util: ['Services for the suburbs', 'More power and water, so the new streets are ready for families.'],
    fill: ['Neighbourhoods fill in', 'Houses go up street by street, with schools and parks between them.'] },
  { id: 'highway', centre: [-100, -560], test: () => false,
    roads: ['The highway', 'A highway along the edge of town, with ramps down onto the industrial avenue.'] },
  { id: 'industrial', centre: [-410, 0], test: (x, z) => x < -205 && Math.abs(z) <= 205,
    roads: ['The industrial district', 'The land west of downtown is graded flat for a grid of wide streets.'],
    util: ['Power for industry', 'Plants and towers go up first, ready for the factories.'],
    fill: ['Factories open', 'Workshops and factories bring the jobs the new residents need.'] },
  { id: 'waterfront', centre: [400, 0], test: (x, z) => x > 205 && Math.abs(z) <= 205,
    roads: ['The waterfront', 'Downtown\'s streets run on east to the bay.'],
    util: ['Power by the bay', 'Power and water for the waterfront blocks.'],
    fill: ['Life by the water', 'Waterfront blocks, a park on the shore, and a pier out over the bay.'] },
  { id: 'outskirts', centre: [0, 0], test: () => true,
    roads: ['Joining it all up', 'Connector roads stitch the districts into one city.'],
    util: ['Last services', 'Power and water for the edges of town.'],
    fill: ['The outskirts', 'Houses and green belts fill the land between the districts.'] },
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

/** Turn the snapshot into an ordered list of steps (district title, road batches, block batches, bus, finale). */
export function planWatch(ctx, snap) {
  const world = ctx.world, W = world.size.w;
  const districtOf = (x, z) => {
    for (let k = 0; k < DISTRICTS.length; k++) if (DISTRICTS[k].id !== 'highway' && DISTRICTS[k].test(x, z)) return k;
    return DISTRICTS.length - 1;
  };
  const tileKey = (x, z) => `${Math.floor(x / TILE)},${Math.floor(z / TILE)}`;
  const per = DISTRICTS.map(() => ({ roads: [], utils: [], tiles: new Map() }));
  const tileOf = (d, x, z) => {
    const key = tileKey(x, z);
    let t = per[d].tiles.get(key);
    if (!t) {
      const [tx, tz] = key.split(',').map(Number);
      t = { key, x: (tx + 0.5) * TILE, z: (tz + 0.5) * TILE, paths: [], parks: [], zones: [], buildings: [] };
      per[d].tiles.set(key, t);
    }
    return t;
  };
  const highway = DISTRICTS.findIndex((d) => d.id === 'highway');
  for (const r of snap.roads) {
    const mx = (r.a.x + r.b.x) / 2, mz = (r.a.z + r.b.z) / 2;
    if (r.kind === 'highway' || r.oneway) { per[highway].roads.push({ ...r, mx, mz }); continue; }
    const d = districtOf(mx, mz);
    if (r.kind === 'path') tileOf(d, mx, mz).paths.push(r);
    else per[d].roads.push({ ...r, mx, mz });
  }
  // A building's cells go in with the building's own block, so no zoned-but-empty cell of it is left for the growth
  // pass to build on before the building arrives.
  const owner = new Map();
  for (const b of snap.buildings) {
    const c = buildingCentre(world, b);
    const d = districtOf(c.x, c.z);
    if (UTILITY.has(b.kind)) { per[d].utils.push(b); continue; }
    const t = tileOf(d, c.x, c.z);
    t.buildings.push(b);
    for (let j = b.j; j < b.j + b.d; j++) for (let i = b.i; i < b.i + b.w; i++) owner.set(j * W + i, t);
  }
  for (const z of snap.zones) {
    let t = owner.get(z.j * W + z.i);
    if (!t) { const p = world.cellToWorld(z.i, z.j); t = tileOf(districtOf(p.x, p.z), p.x, p.z); }
    t.zones.push(z);
  }
  for (const p of snap.parks) { const w = world.cellToWorld(p.i, p.j); tileOf(districtOf(w.x, w.z), w.x, w.z).parks.push(p); }

  const steps = [];
  let totalBuildings = 0;
  DISTRICTS.forEach((dist, d) => {
    const P = per[d];
    const tiles = [...P.tiles.values()].filter((t) => t.buildings.length || t.parks.length || t.paths.length || t.zones.length);
    if (!P.roads.length && !P.utils.length && !tiles.length) return;
    const [cx, cz] = dist.centre;
    const near = (x, z) => Math.hypot(x - cx, z - cz);
    // Whole district framing for the title card.
    const pts = [...P.roads.map((r) => [r.mx, r.mz]), ...tiles.map((t) => [t.x, t.z]), ...P.utils.map((b) => { const c = buildingCentre(world, b); return [c.x, c.z]; })];
    steps.push({ kind: 'title', caption: dist.roads, district: dist.id, focus: boundsFocus(pts) });
    P.roads.sort((p, q) => (near(p.mx, p.mz) - near(q.mx, q.mz)) || (p.mx - q.mx) || (p.mz - q.mz));
    const placed = [];
    for (let k = 0; k < P.roads.length; k += ROADS_PER_STEP) {
      const roads = P.roads.slice(k, k + ROADS_PER_STEP);
      for (const r of roads) placed.push([r.a.x, r.a.z], [r.b.x, r.b.z]);
      steps.push({ kind: 'roads', roads, focus: boundsFocus(placed) });
    }
    if (P.utils.length && dist.util) {
      const cs = P.utils.map((b) => { const c = buildingCentre(world, b); return [c.x, c.z]; });
      steps.push({ kind: 'tile', caption: dist.util, tile: { paths: [], parks: [], zones: [], buildings: P.utils }, focus: boundsFocus(cs, 90) });
      totalBuildings += P.utils.length;
    }
    tiles.sort((p, q) => (near(p.x, p.z) - near(q.x, q.z)) || (p.x - q.x) || (p.z - q.z));
    tiles.forEach((t, k) => {
      t.buildings.sort((p, q) => (CIVIC.has(q.kind) - CIVIC.has(p.kind)) || ((p.level || 1) - (q.level || 1)) || (p.j - q.j) || (p.i - q.i));
      totalBuildings += t.buildings.length;
      steps.push({ kind: 'tile', caption: k === 0 ? dist.fill : null, tile: t, focus: { x: t.x, z: t.z, r: 120 } });
    });
  });
  steps.push({ kind: 'bus', caption: ['The first bus line', 'Six stops loop around downtown, and the first buses start their rounds.'], focus: { x: -50, z: 100, r: 180 } });
  return { steps, totalBuildings, totalRoads: snap.roads.length };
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
  const city = ctx.params?.get?.('city') || 'Brickport';
  const mod = (id) => { const m = ctx.modules.get(id); return m?.status === 'ok' ? m.api : null; };
  const S = {
    idx: 0, wait: 0.8, waitedBusy: 0, speed: 1, paused: false, done: false, finished: false, director: true,
    built: 0, roads: 0, caption: null, captionAt: -1,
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
  const line = el('div', 'dw-line', 'Nothing here yet. Watch a city grow from scratch.');
  const bar = el('div', 'dw-bar', '<i></i>');
  const stats = el('div', 'dw-stats');
  cap.append(kick, title, line, bar, stats);
  const ctl = el('div', 'dw-ctl');
  const btn = (label, fn, tip) => { const b = el('button', '', label); b.title = tip || ''; b.addEventListener('click', fn); return b; };
  const pauseBtn = btn('Pause', () => setPaused(!S.paused), 'Pause or resume the build');
  const speedBtns = SPEEDS.map((s) => btn(`${s}x`, () => setSpeed(s), `Build at ${s}x speed`));
  const dirBtn = btn('Director', () => setDirector(!S.director), 'Let the camera follow the build by itself');
  const skipBtn = btn('Skip to end', () => skipToEnd(), 'Finish the city now');
  const takeBtn = btn('Play from here', () => stop(), 'Stop watching and play the city as it stands');
  ctl.append(pauseBtn, el('span', 'dw-sep'), ...speedBtns, el('span', 'dw-sep'), dirBtn, el('span', 'dw-sep'), skipBtn, takeBtn);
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
  setSpeed(1);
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

  function refresh() {
    const pop = mod('simulation')?.getStats?.()?.population ?? 0;
    const pct = plan.steps.length ? Math.min(100, (S.idx / plan.steps.length) * 100) : 100;
    bar.firstChild.style.width = `${pct.toFixed(1)}%`;
    stats.innerHTML = `<span><b>${fmt(S.roads)}</b>roads</span><span><b>${fmt(ctx.world.buildings.size)}</b>buildings</span><span><b>${fmt(pop)}</b>people</span>`;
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
  function runStep(step, { flash = true } = {}) {
    if (step.caption) setCaption(step.caption);
    if (step.kind === 'roads') { for (const r of step.roads) addRoad(r); return PACE.roads; }
    if (step.kind === 'title') return PACE.title;
    if (step.kind === 'bus') { try { addBusLine?.(); } catch (e) { ctx.log('[demo] watch: bus line failed', e); } return PACE.bus; }
    if (step.kind === 'tile') {
      const t = step.tile;
      for (const p of t.parks) {
        const c = world.cellAt(p.i, p.j);
        if (c && c.type === 'none' && !c.buildingId) world.setCell(p.i, p.j, { type: 'park', parkKind: p.parkKind ?? undefined });
      }
      for (const r of t.paths) addRoad(r);
      for (const z of t.zones) world.setZone(z.i, z.j, z.zone, z.density);
      const ids = [];
      for (const b of t.buildings) {
        if (!fits(b)) continue;
        const id = world.addBuilding({ ...b });
        if (id) { ids.push(id); S.built++; }
      }
      if (flash) { const fx = mod('buildings'); for (const id of ids.slice(0, 32)) fx?.flash?.(id); }
      return ids.length ? PACE.tile : 0.15;
    }
    return 0;
  }

  function skipToEnd() {
    if (S.done) return;
    while (S.idx < plan.steps.length) runStep(plan.steps[S.idx++], { flash: false });
    finish();
  }

  function finish() {
    if (S.finished) return;
    S.finished = true;
    S.idx = plan.steps.length;
    refresh();
    setCaption([`${city} is built`, 'Every street and block of the demo city, laid down from empty land.']);
    S.focus = { x: 0, z: -120, r: 760 };
    const card = el('div', 'dw-card');
    const pop = mod('simulation')?.getStats?.()?.population ?? 0;
    card.innerHTML = `<h2>${escapeHtml(city)} is built</h2><p>${fmt(ctx.world.buildings.size)} buildings and ${fmt(S.roads)} roads, and ${fmt(pop)} people have moved in so far.</p><p>The city keeps growing on its own from here.</p>`;
    const btns = el('div', 'dw-btns');
    btns.append(
      btn('Play this city', () => stop(), 'Close this and play'),
      btn('Keep watching', () => card.remove(), 'Close this card; the camera keeps circling'),
      btn('Watch again', () => location.reload(), 'Start again from empty land'),
    );
    btns.firstChild.classList.add('primary');
    card.append(btns);
    root.append(card);
    skipBtn.disabled = true; skipBtn.style.opacity = '0.45';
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
    get state() { return { idx: S.idx, steps: plan.steps.length, built: S.built, roads: S.roads, speed: S.speed, paused: S.paused, director: S.director, done: S.done, finished: S.finished }; },
    skipToEnd, stop, setSpeed, setPaused, setDirector,
    update(dt) {
      if (S.done) return;
      if (!S.hudHidden) {
        // First frame: ui has finished its own init by now (demo inits before it). Clean picture while watching.
        S.hudHidden = true;
        const ui = mod('ui');
        S.prevHud = ui?.isHudVisible?.() ?? true;
        ui?.setHudVisible?.(false);
      }
      if (!S.paused && !S.finished) {
        S.wait -= dt * S.speed;
        if (S.wait <= 0) {
          // Hold the next block until the last one is drawn (see the header), but never longer than maxWait.
          const busy = plan.steps[S.idx]?.kind === 'tile' && mod('buildings')?.busy?.();
          if (busy && S.waitedBusy < PACE.maxWait) S.waitedBusy += dt;
          else if (S.idx < plan.steps.length) {
            S.waitedBusy = 0;
            const step = plan.steps[S.idx++];
            S.focus = step.focus || S.focus;
            S.wait = runStep(step);
          } else finish();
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
