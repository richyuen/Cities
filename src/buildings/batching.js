import * as THREE from 'three';

// Chunk + material batching: each building contributes a handful of small static geometries tagged by a material
// key (palette colour name, or one of our own dynamic emissive keys). We bucket by (128-cell chunk, matKey) and
// merge into one static Mesh per bucket, so draw calls scale with (chunk count x distinct materials used), not
// with building count. A 256x256-cell world at 128-cell chunks is a fixed 2x2 = 4 chunks, so even a dense city
// that eventually touches most of the ~70-colour palette in every chunk stays at 4 x ~90 = well under the 400
// draw-call budget (a smaller chunk size scales worse: a saturated 16-chunk grid could reach 16 x 90 = 1440).
// Roof/ledge studs are handed to a BuildingStudField (studfield.js): one distance-culled InstancedMesh for the
// whole module, so a fully studded roof costs one instance per stud and far studs are simply not uploaded.
const CHUNK_CELLS = 128;

/** Squash `count` vertices of a packed xyz array from `start` onto the first of them (zero-area triangles: nothing
 * is rasterised, in the colour pass or the shadow pass). */
function collapseArray(a, start, count) {
  if (count <= 0) return;
  const o = start * 3;
  const x = a[o], y = a[o + 1], z = a[o + 2];
  for (let k = 1; k < count; k++) { const q = o + k * 3; a[q] = x; a[q + 1] = y; a[q + 2] = z; }
}

/** collapseArray on a drawn attribute; `upload` queues just that range for the GPU. */
function collapseRange(attr, start, count, upload) {
  if (count <= 0) return;
  collapseArray(attr.array, start, count);
  if (upload) { attr.addUpdateRange(start * 3, count * 3); attr.needsUpdate = true; }
}

/** Copy one attribute of a generated part into a packed xyz array at vertex `at` (plain or interleaved). */
function copyXYZ(dst, at, attr) {
  if (!attr.isInterleavedBufferAttribute && attr.itemSize === 3 && attr.array.length >= attr.count * 3) {
    dst.set(attr.array.length === attr.count * 3 ? attr.array : attr.array.subarray(0, attr.count * 3), at * 3);
    return;
  }
  for (let v = 0; v < attr.count; v++) { const q = (at + v) * 3; dst[q] = attr.getX(v); dst[q + 1] = attr.getY(v); dst[q + 2] = attr.getZ(v); }
}

/** Copy a part's normals into a packed array of 4 signed bytes per vertex (x, y, z, pad), normalised to -1..1 by
 * the GPU. 4 bytes instead of 12: 8-bit normals are exact for the flat faces of boxes and within half a degree on
 * the rounded edges, which is invisible under the plastic shading. The pad byte keeps every vertex 4-byte aligned. */
function copyNormals(dst, at, attr) {
  for (let v = 0; v < attr.count; v++) {
    const q = (at + v) * 4;
    dst[q] = Math.round(Math.max(-1, Math.min(1, attr.getX(v))) * 127);
    dst[q + 1] = Math.round(Math.max(-1, Math.min(1, attr.getY(v))) * 127);
    dst[q + 2] = Math.round(Math.max(-1, Math.min(1, attr.getZ(v))) * 127);
  }
}

/** Pack a building's generated parts ([{ mat, geom, liner? }], each its own BufferGeometry) into two flat arrays
 * (positions, 3 floats a vertex; normals, 4 bytes a vertex: copyNormals) plus one small record per part. Memory: the full demo city generates ~190,000 parts, and
 * keeping each as a BufferGeometry (with its uv attribute, which no building material reads) held ~700 MB of
 * JS heap beside the merged meshes - enough on its own for iPhone Safari to kill the tab while "Generating the
 * city". Packed, the same parts are ~180 MB of plain arrays. Each part's box is taken here, before any hide()
 * can squash it. */
function packParts(parts) {
  const list = [];
  let verts = 0;
  for (const p of parts) {
    let g = p.geom;
    if (!g?.attributes?.position) continue;
    if (g.index) g = g.toNonIndexed(); // the generator emits non-indexed pieces; this is only a guard
    if (!g.attributes.normal) g.computeVertexNormals();
    list.push({ p, g });
    verts += g.attributes.position.count;
  }
  const pos = new Float32Array(verts * 3), nrm = new Int8Array(verts * 4), box = new Float32Array(list.length * 6);
  const out = new Array(list.length);
  let at = 0;
  for (let k = 0; k < list.length; k++) {
    const { p, g } = list[k];
    const n = g.attributes.position.count;
    copyXYZ(pos, at, g.attributes.position);
    copyNormals(nrm, at, g.attributes.normal);
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let q = at * 3, e = (at + n) * 3; q < e; q += 3) {
      const x = pos[q], y = pos[q + 1], z = pos[q + 2];
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
    box.set([x0, y0, z0, x1, y1, z1], k * 6);
    out[k] = p.liner ? { mat: p.mat, start: at, count: n, liner: true } : { mat: p.mat, start: at, count: n };
    at += n;
  }
  return { parts: out, pos, nrm, box };
}

export class BuildingBatcher {
  // Parts copied into a bucket's merged arrays between two deadline checks while time-slicing a rebuild (see
  // _stepChunkRebuild): small enough that every per-frame flushIncremental() budget check stays well clear of a
  // 16ms frame even for the single most-reused palette colour's bucket in the most densely-built chunk.
  static SLICE_GEOMS = 48;
  // How long a chunk whose only pending change is the removal of already-hidden buildings waits for its re-merge.
  static LAZY_MS = 4000;

  constructor(ctx, group, dynMats, studField) {
    this.ctx = ctx;
    this.group = group;
    this.dynMats = dynMats;
    this.studField = studField || null;
    this.chunks = new Map();     // chunkKey -> { group, meshes: Map<matKey, Mesh> }
    this.buildings = new Map();  // id -> { chunkKey, parts, studs, height, kind, cx, cz, baseY }
    this.dirtyChunks = new Set();
    // In-progress incremental rebuild of one chunk, or null. A chunk can contain hundreds of buildings (see
    // CHUNK_CELLS comment above - only 4 chunks total for a 256x256 world), each contributing dozens of
    // material-tagged parts, so merging every (chunk, material) bucket in one synchronous pass
    // was the source of a 500-600ms main-thread stall every ~3s (full-game auto-growth rebuild - see
    // docs/core-requests/environment.md "## 2." perf note). flushIncremental() below processes one bucket's
    // merge at a time and yields back to the caller once a time budget is spent, so the full-game per-frame
    // update() can spread a big chunk's rebuild across many frames instead of paying it all in one.
    this._rebuild = null; // { key, chunk, entries: [[matKey, { parts, runs, verts }], ...], idx, seen: Set, cur }
    this._gen = 0;        // bumped on every set(): tells a caller its part indices went stale (level-up, repair)
    // chunkKey -> time of the last removal of a fully hidden building (see remove()): chunks that only need a
    // re-merge to drop triangles nobody can see. Promoted to dirtyChunks once they have been quiet for LAZY_MS.
    this.lazyChunks = new Map();
  }

  chunkKeyFor(i, j) { return `${Math.floor(i / CHUNK_CELLS)}_${Math.floor(j / CHUNK_CELLS)}`; }

  resolveMaterial(matKey) {
    if (this.dynMats[matKey]) return this.dynMats[matKey];
    return this.ctx.materials.plastic(matKey);
  }

  set(id, i, j, data) {
    const prev = this.buildings.get(id);
    const chunkKey = this.chunkKeyFor(i, j);
    if (prev) this._markChunkDirty(prev.chunkKey);
    // `hidden` = part indices collapsed by hide(); it starts empty for every (re)generated record, so a repaired or
    // levelled-up building is whole again. The previous generation's triangles stay in the drawn mesh until the
    // re-merge; their vertex ranges live on the mesh (userData.byId), so hide(id, 'all') still reaches them.
    // The generated part geometries are packed (packParts) and dropped: rec.parts[k] = { mat, start, count, liner? }
    // is a vertex range of rec.pos / rec.nrm, and rec.box holds each part's world-space AABB.
    const packed = packParts(data.parts || []);
    this.buildings.set(id, { ...data, ...packed, id, chunkKey, gen: ++this._gen, hidden: new Set(), liveStuds: null });
    this.studField?.set(id, data.studs);
    this._markChunkDirty(chunkKey);
  }

  remove(id) {
    const b = this.buildings.get(id);
    if (!b) return;
    this.buildings.delete(id);
    this.studField?.remove(id);
    if (b.allHidden) {
      // Nothing of it is drawn any more (hide(id, 'all') squashed every triangle, in the drawn mesh and in its own
      // parts, which an in-flight rebuild may still hold: they merge as zero-area triangles). Re-merging a whole
      // chunk for each such removal is what makes a storm stutter, so the chunk is only queued; the dead vertices
      // are dropped by the next re-merge, whenever something visible changes or the chunk has been quiet a while.
      if (!this.dirtyChunks.has(b.chunkKey)) this.lazyChunks.set(b.chunkKey, performance.now());
      return;
    }
    this._markChunkDirty(b.chunkKey);
  }

  /** Move lazily queued chunks (see remove()) into the dirty set: all of them, or those quiet for `olderThanMs`. */
  _promoteLazy(olderThanMs = 0) {
    if (!this.lazyChunks.size) return;
    const now = performance.now();
    for (const [key, at] of this.lazyChunks) {
      if (olderThanMs > 0 && now - at < olderThanMs && !this.dirtyChunks.has(key)) continue;
      this.lazyChunks.delete(key);
      this.dirtyChunks.add(key);
    }
  }

  get(id) { return this.buildings.get(id); }

  /** Cached pre-collapse AABB of one part (hide() squashes the vertices, so the box is taken first and kept). */
  partBox(rec, idx) {
    const b = rec.box, o = idx * 6;
    return new THREE.Box3(new THREE.Vector3(b[o], b[o + 1], b[o + 2]), new THREE.Vector3(b[o + 3], b[o + 4], b[o + 5]));
  }

  /** Instantly stop drawing some parts of a building (`which` = part indices, or 'all') without a re-merge.
   *
   * remove() only marks the chunk dirty; the time-sliced re-merge then takes 16-60 frames in the full game, during
   * which the building is still drawn, and all of it goes in one frame at the end. hide() instead squashes the parts'
   * triangles to a point: in the part's own geometry (so any later or in-flight re-merge copies the squashed
   * version, and _stepChunkRebuild re-squashes whatever it merged earlier) and in the drawn bucket mesh, through
   * the vertex ranges recorded when that mesh was merged. It never marks the chunk dirty. A squashed vertex stays
   * inside the part's old box, so the merged geometry's bounds remain valid. Returns the number of parts hidden. */
  hide(id, which = 'all') {
    const rec = this.buildings.get(id);
    if (!rec) return 0;
    const chunk = this.chunks.get(rec.chunkKey);
    const all = which === 'all';
    const list = all ? rec.parts.map((_, k) => k) : which;
    let n = 0;
    const fresh = [];
    const mats = new Set(); // drawn bucket meshes holding the parts hidden by this call
    for (const idx of list) {
      const part = rec.parts[idx];
      if (!part || rec.hidden.has(idx)) continue;
      collapseArray(rec.pos, part.start, part.count);
      rec.hidden.add(idx);
      fresh.push(idx);
      n++;
      if (all || !chunk) continue;
      const mesh = chunk.meshes.get(part.mat);
      if (mesh) mats.add(mesh);
    }
    if (!all && fresh.length && mats.size) {
      // one pass over this building's ranges in each drawn bucket it just lost parts from. A bucket that has not
      // merged it yet has no ranges for it: the pending re-merge picks the squashed parts up instead.
      const want = new Set(fresh);
      for (const mesh of mats) {
        const runs = mesh.userData.byId?.get(id);
        if (!runs) continue;
        for (const run of runs) {
          if (run.gen !== rec.gen) continue;
          const it = run.items;
          for (let q = 0; q < it.length; q += 3) if (want.has(it[q])) this._collapseDrawn(mesh, it[q + 1], it[q + 2]);
        }
      }
    }
    if (all) {
      // every range this id owns in the drawn meshes, including a previous generation's (see set())
      if (chunk) for (const mesh of chunk.meshes.values()) {
        const runs = mesh.userData.byId?.get(id);
        if (!runs) continue;
        for (const run of runs) { const it = run.items; for (let q = 0; q < it.length; q += 3) this._collapseDrawn(mesh, it[q + 1], it[q + 2]); }
      }
      this.studField?.remove(id);
      rec.liveStuds = [];
      rec.allHidden = true;
    } else if (fresh.length && this.studField && rec.studs?.length) {
      // studs standing on a part that just went (roof tiles, sills, awning tops) go with it
      let studs = rec.liveStuds || rec.studs;
      const before = studs.length;
      for (const idx of fresh) {
        const bb = this.partBox(rec, idx);
        studs = studs.filter((p) => !(p.x > bb.min.x - 0.1 && p.x < bb.max.x + 0.1 && p.z > bb.min.z - 0.1 && p.z < bb.max.z + 0.1
          && p.y > bb.min.y - 0.1 && p.y < bb.max.y + 0.2));
      }
      if (studs.length !== before) { rec.liveStuds = studs; this.studField.set(id, studs); }
    }
    return n;
  }

  _collapseDrawn(mesh, start, count) {
    const attr = mesh.geometry.attributes.position;
    if (start + count > attr.count) {
      this.ctx.error?.(`[buildings] hide: vertex range ${start}+${count} is outside ${mesh.name} (${attr.count})`);
      return;
    }
    collapseRange(attr, start, count, true);
  }

  // If a chunk currently being incrementally rebuilt (see flushIncremental) gets touched again by a building
  // add/level-up/remove mid-rebuild, its snapshotted bucket list is now stale (could reference disposed
  // geometry). Drop the in-progress state - the key stays in dirtyChunks so the next flushIncremental/flush call
  // just restarts that chunk's rebuild from a fresh scan; nothing renders incorrectly, it just redoes a bit of
  // work.
  _markChunkDirty(key) {
    this.dirtyChunks.add(key);
    if (this._rebuild && this._rebuild.key === key) this._dropRebuild();
  }

  /** Synchronous, unbounded rebuild of every currently-dirty chunk. Used where callers need the result
   * immediately (showcases, the explicit rebuild(id) API) - not from the full game's per-frame update loop,
   * which uses flushIncremental() instead to avoid a multi-hundred-millisecond main-thread stall. */
  flush() {
    this._dropRebuild(); // discard any partial incremental work; we're about to redo it all synchronously anyway
    this._promoteLazy();
    if (!this.dirtyChunks.size) return;
    for (const key of this.dirtyChunks) this._rebuildChunkFully(key);
    this.dirtyChunks.clear();
  }

  /** Time-sliced rebuild: processes dirty chunks' material buckets a slice of parts at a time,
   * stopping once `timeBudgetMs` has elapsed and resuming on the next call (tracked via this._rebuild). Call
   * this every frame from update(); it's a no-op once nothing is dirty. */
  flushIncremental(timeBudgetMs = 4) {
    this._promoteLazy(BuildingBatcher.LAZY_MS);
    const deadline = performance.now() + timeBudgetMs;
    while (performance.now() < deadline) {
      if (!this._rebuild) {
        const key = this.dirtyChunks.values().next().value;
        if (key === undefined) return;
        const state = this._beginChunkRebuild(key);
        if (!state) { this.dirtyChunks.delete(key); continue; } // chunk had no buildings; handled synchronously
        this._rebuild = state;
      }
      const done = this._stepChunkRebuild(this._rebuild, deadline);
      if (done) {
        this.dirtyChunks.delete(this._rebuild.key);
        this._rebuild = null;
      }
    }
  }

  /** Scans every building in `key`'s chunk once (cheap: array pushes, no geometry work) and groups their parts
   * into per-material buckets. Shared by the sync and incremental rebuild paths so they can never disagree on
   * what "the chunk's current buildings" are. Returns null (after handling empty-chunk teardown synchronously)
   * when the chunk has no buildings left. */
  _beginChunkRebuild(key) {
    let chunk = this.chunks.get(key);
    const buckets = new Map();
    let any = false;
    for (const b of this.buildings.values()) {
      if (b.chunkKey !== key) continue;
      any = true;
      for (let k = 0; k < b.parts.length; k++) {
        const p = b.parts[k];
        let bucket = buckets.get(p.mat);
        if (!bucket) { bucket = { parts: 0, runs: [], last: null, verts: 0 }; buckets.set(p.mat, bucket); }
        // The merge copies parts in this order, so this part's vertices are [start, start+count) of the bucket's
        // merged position attribute (see hide()).
        const count = p.count;
        bucket.parts++;
        // One run per (bucket, building): a building's parts of one material are consecutive in the bucket. The
        // ranges are plain numbers (partIdx, start, count triples), so this scan allocates per building, not per part.
        let run = bucket.last;
        if (!run || run.rec !== b) { run = { rec: b, gen: b.gen, items: [] }; bucket.runs.push(run); bucket.last = run; }
        run.items.push(k, bucket.verts, count);
        bucket.verts += count;
      }
    }
    if (!any) {
      if (chunk) {
        for (const m of chunk.meshes.values()) { chunk.group.remove(m); m.geometry.dispose(); }
        this.group.remove(chunk.group);
        this.chunks.delete(key);
      }
      return null;
    }
    if (!chunk) {
      chunk = { group: new THREE.Group(), meshes: new Map() };
      chunk.group.name = `buildings-chunk-${key}`;
      this.group.add(chunk.group);
      this.chunks.set(key, chunk);
    }
    return { key, chunk, entries: [...buckets], idx: 0, seen: new Set(), ready: [] };
  }

  /** Merges a bucket's parts in small slices (the actual expensive work) until `state` is fully consumed or
   * `deadline` (performance.now()) is reached. Returns true when the chunk is fully rebuilt (stale meshes removed,
   * studs committed), false if there's more work left for a later call.
   *
   * A single bucket can itself hold thousands of tiny parts (e.g. every building's window frames sharing one
   * palette colour across a whole 128-cell chunk). The bucket's merged arrays are allocated once at their final
   * size (its vertex count is known from the scan) and the parts' packed ranges are copied straight in, SLICE_GEOMS
   * parts at a time with a deadline check after every slice, so a big bucket spreads over several calls and no
   * intermediate partial merges are allocated. */
  _stepChunkRebuild(state, deadline) {
    const { key, chunk, entries, seen } = state;
    while (state.idx < entries.length) {
      if (!state.cur) {
        const [matKey, bucket] = entries[state.idx];
        state.cur = {
          matKey, runs: bucket.runs, verts: bucket.verts, parts: bucket.parts,
          pos: new Float32Array(bucket.verts * 3), nrm: new Int8Array(bucket.verts * 4), run: 0, item: 0,
        };
      }
      const cur = state.cur;
      let sliced = 0;
      while (cur.run < cur.runs.length) {
        const run = cur.runs[cur.run], it = run.items, rec = run.rec;
        while (cur.item < it.length) {
          const part = rec.parts[it[cur.item]], at = it[cur.item + 1];
          cur.pos.set(rec.pos.subarray(part.start * 3, (part.start + part.count) * 3), at * 3);
          cur.nrm.set(rec.nrm.subarray(part.start * 4, (part.start + part.count) * 4), at * 4);
          cur.item += 3;
          if (++sliced >= BuildingBatcher.SLICE_GEOMS) {
            sliced = 0;
            if (performance.now() >= deadline) return false; // resume mid-bucket next call
          }
        }
        cur.run++;
        cur.item = 0;
      }
      seen.add(cur.matKey);
      const merged = new THREE.BufferGeometry();
      merged.setAttribute('position', new THREE.BufferAttribute(cur.pos, 3));
      merged.setAttribute('normal', new THREE.BufferAttribute(cur.nrm, 4, true)); // vec3 in the shader; w is padding
      // Held back, not drawn yet: every bucket of the chunk is swapped in together once the last one has merged
      // (_commitChunk). Swapping each bucket as it finished drew a changed building one colour at a time over
      // 16-60 frames, and in the frames where its dark interior liner was in but its walls were not, a dark box
      // stood where the building was (very visible at street level in courier mode).
      state.ready.push({ matKey: cur.matKey, merged, runs: cur.runs, verts: cur.verts });
      state.idx++;
      state.cur = null;
      if (performance.now() >= deadline) return false; // yield; resume at the next bucket next call
    }
    this._commitChunk(state);
    return true;
  }

  /** Draw a finished rebuild: swap every merged bucket in at once and drop buckets the chunk no longer uses. */
  _commitChunk(state) {
    const { key, chunk, seen } = state;
    for (const { matKey, merged, runs, verts } of state.ready) {
      // Vertex ranges of the mesh about to be drawn, by building id. Parts hidden since their slice was merged
      // (or before this rebuild began) are squashed again here, so hidden state survives every re-merge.
      const byId = new Map();
      if (merged.attributes.position.count !== verts) {
        // ranges would be wrong: draw the bucket without them, so hide() waits for a re-merge instead of
        // squashing somebody else's triangles
        this.ctx.error?.(`[buildings] merged vertex count ${merged.attributes.position.count} != ${verts} for mat="${matKey}"`);
      } else {
        const pos = merged.attributes.position;
        for (const run of runs) {
          const id = run.rec.id;
          const list = byId.get(id);
          if (list) list.push(run); else byId.set(id, [run]);
          const hidden = run.rec.hidden;
          if (!hidden.size) continue;
          const it = run.items;
          for (let q = 0; q < it.length; q += 3) if (hidden.has(it[q])) collapseRange(pos, it[q + 1], it[q + 2], false);
        }
      }
      let mesh = chunk.meshes.get(matKey);
      if (!mesh) {
        mesh = new THREE.Mesh(merged, this.resolveMaterial(matKey));
        mesh.name = `buildings-${key}-${matKey}`;
        mesh.castShadow = true; mesh.receiveShadow = true; mesh.frustumCulled = true;
        chunk.group.add(mesh);
        chunk.meshes.set(matKey, mesh);
      } else {
        mesh.geometry.dispose();
        mesh.geometry = merged;
      }
      mesh.userData.byId = byId;
    }
    state.ready = [];
    for (const [matKey, mesh] of [...chunk.meshes]) {
      if (!seen.has(matKey)) { chunk.group.remove(mesh); mesh.geometry.dispose(); chunk.meshes.delete(matKey); }
    }
  }

  /** Throw away an unfinished rebuild's merged buckets (they were never drawn). */
  _dropRebuild() {
    if (this._rebuild) for (const r of this._rebuild.ready) r.merged.dispose();
    this._rebuild = null;
  }

  /** Full unbounded rebuild of one chunk (begin + step-to-completion with an infinite deadline). */
  _rebuildChunkFully(key) {
    const state = this._beginChunkRebuild(key);
    if (!state) return;
    this._stepChunkRebuild(state, Infinity);
  }

  stats() {
    let draws = 0, tris = 0;
    for (const chunk of this.chunks.values()) {
      draws += chunk.meshes.size;
      for (const m of chunk.meshes.values()) tris += (m.geometry.index ? m.geometry.index.count : m.geometry.attributes.position.count) / 3;
    }
    if (this.studField && this.studField.count > 0) {
      draws += 1;
      const g = this.studField.geometry;
      tris += ((g.index?.count || 0) / 3) * this.studField.count;
    }
    return { draws, tris: Math.round(tris) };
  }

  dispose() {
    for (const chunk of this.chunks.values()) {
      for (const m of chunk.meshes.values()) { chunk.group.remove(m); m.geometry.dispose(); }
      this.group.remove(chunk.group);
    }
    this.chunks.clear();
    this.buildings.clear();
    this.dirtyChunks.clear();
    this.lazyChunks.clear();
    this.studField?.clear();
    this._dropRebuild();
  }
}
