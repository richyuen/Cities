// courier/deliveries — a courier shift: a run of timed parcel drops on rooftops. Pure (no THREE, no DOM); the
// rooftops come from the collision world, and every random choice is drawn from the caller's seeded rng.

export const SHIFT = {
  deliveries: 6,
  minDist: 90,
  maxDist: 320,
  zoneRadius: 3.2,
  baseTime: 14,
  timePerMetre: 1 / 6.5,    // seconds allowed per metre of straight-line distance
  basePay: 20,
  tipPerSecond: 1.5,
  latePay: 8,
  minRoofSide: 4,           // a drop roof is at least 4 x 4 m
  minRoofY: 4,              // and at least this far above the ground under it
};

/**
 * Rooftops a parcel can be dropped on, one per building: the highest solid box at least SHIFT.minRoofSide on each
 * side with nothing standing on its centre. `boxesByOwner`: Map<buildingId, box[]>.
 */
export function findRoofs(world, boxesByOwner) {
  const roofs = [];
  const tmp = [];
  for (const [owner, boxes] of boxesByOwner) {
    let best = null;
    for (const b of boxes) {
      if (b.maxX - b.minX < SHIFT.minRoofSide || b.maxZ - b.minZ < SHIFT.minRoofSide) continue;
      if (best && b.maxY <= best.maxY) continue;
      const cx = (b.minX + b.maxX) / 2, cz = (b.minZ + b.maxZ) / 2;
      if (b.maxY - world.groundAt(cx, cz) < SHIFT.minRoofY) continue;
      // Clear above the centre: nothing within 2.4 m of the roof over a 2.4 m square.
      if (world.query(cx - 1.2, b.maxY + 0.01, cz - 1.2, cx + 1.2, b.maxY + 2.4, cz + 1.2, tmp).length) continue;
      best = b;
    }
    if (best) {
      roofs.push({ owner, x: (best.minX + best.maxX) / 2, y: best.maxY, z: (best.minZ + best.maxZ) / 2,
        sx: best.maxX - best.minX, sz: best.maxZ - best.minZ });
    }
  }
  return roofs;
}

/** Pick the next drop: a roof SHIFT.minDist..maxDist away (widening if none), not the one you are on. */
export function pickTarget(roofs, px, pz, rng, avoidOwner = null) {
  if (!roofs.length) return null;
  for (const widen of [1, 1.6, 3, 100]) {
    const lo = SHIFT.minDist / widen, hi = SHIFT.maxDist * widen;
    const pool = roofs.filter((r) => {
      if (r.owner === avoidOwner) return false;
      const d = Math.hypot(r.x - px, r.z - pz);
      return d >= lo && d <= hi;
    });
    if (pool.length) {
      const r = pool[Math.min(pool.length - 1, Math.floor(rng() * pool.length))];
      const distance = Math.hypot(r.x - px, r.z - pz);
      return { ...r, distance, timeLimit: Math.round(SHIFT.baseTime + distance * SHIFT.timePerMetre) };
    }
  }
  return null;
}

export class Shift {
  constructor(total = SHIFT.deliveries) {
    this.total = total;
    this.reset();
  }

  reset() {
    this.index = 0; this.pay = 0; this.elapsed = 0; this.timeLeft = 0; this.results = [];
    this.target = null; this.done = false; this.deliveryTime = 0; this.wasLate = false;
  }

  setTarget(t) {
    this.target = t;
    this.timeLeft = t ? t.timeLimit : 0;
    this.deliveryTime = 0;
    this.wasLate = false;
  }

  inZone(p) {
    const t = this.target;
    if (!t || !p.grounded) return false;
    return Math.abs(p.y - t.y) < 0.8 && Math.hypot(p.x - t.x, p.z - t.z) <= SHIFT.zoneRadius;
  }

  /** Advance the clock. Returns 'late' (the clock just ran out), 'delivered', 'done' (last drop made) or null. */
  update(dt, p) {
    if (this.done || !this.target) return null;
    this.elapsed += dt;
    this.deliveryTime += dt;
    this.timeLeft -= dt;
    let ev = null;
    if (this.timeLeft <= 0 && !this.wasLate) { this.wasLate = true; ev = 'late'; }
    if (this.inZone(p)) {
      const onTime = this.timeLeft > 0;
      const pay = onTime ? SHIFT.basePay + Math.round(this.timeLeft * SHIFT.tipPerSecond) : SHIFT.latePay;
      this.results.push({ onTime, time: this.deliveryTime, pay });
      this.pay += pay;
      this.index++;
      this.target = null;
      if (this.index >= this.total) { this.done = true; return 'done'; }
      return 'delivered';
    }
    return ev;
  }

  /** 1-3 stars from on-time drops. */
  stars() {
    const onTime = this.results.filter((r) => r.onTime).length;
    return onTime >= this.total ? 3 : onTime >= this.total - 2 ? 2 : 1;
  }
}
