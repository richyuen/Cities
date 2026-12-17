// Touch camera: drives MapControls' camera from finger gestures, map-app style.
//   one finger     — drag the ground (the point under the finger stays under it)
//   two fingers    — move together to pan, pinch to zoom, twist to turn the view
//   two fingers up/down together (held side by side) — tilt
// MapControls' own touch handling is switched off (its defaults have no twist and no two-finger pan); mouse,
// wheel and keyboard input still go through MapControls unchanged. A tool that is painting with a finger
// disables the controls (see tools), and this controller then leaves the camera alone.
import * as THREE from 'three';

const NONE = -1;
const DECIDE_PX = 10;     // two-finger movement before choosing between tilt and pan/zoom/turn
const TILT_PER_PX = 0.006; // radians of tilt per pixel of two-finger vertical drag
const MIN_POLAR = 0.08;    // never quite straight down (MapControls' own limit covers the horizon side)

export function attachTouchCamera(camera, controls, el) {
  controls.touches = { ONE: NONE, TWO: NONE }; // OrbitControls treats an unknown touch mode as "do nothing"
  const pts = new Map();   // pointerId -> { x, y } (client px)
  let mode = null;         // two-finger gesture: null (undecided) | 'map' | 'tilt'
  let travel = { a: [0, 0], b: [0, 0] };
  let active = false;
  const ray = new THREE.Raycaster();
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _off = new THREE.Vector3(), _ndc = new THREE.Vector2();
  const _sph = new THREE.Spherical();

  /** The point on the horizontal plane through the orbit target under client (x, y), or null near the horizon. */
  function ground(x, y, out) {
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return null;
    _ndc.set(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(_ndc, camera);
    plane.constant = -controls.target.y;
    if (!ray.ray.intersectPlane(plane, out)) return null;
    // far past the target (grazing angles) a small finger move would throw the camera kilometres
    const dist = camera.position.distanceTo(controls.target);
    if (out.distanceTo(controls.target) > dist * 6 + 200) return null;
    return out;
  }

  function translate(dx, dz) {
    camera.position.x += dx; camera.position.z += dz;
    controls.target.x += dx; controls.target.z += dz;
  }

  function pan(fromX, fromY, toX, toY) {
    if (!ground(fromX, fromY, _a) || !ground(toX, toY, _b)) return;
    translate(_a.x - _b.x, _a.z - _b.z);
  }

  /** Zoom by `s` (new distance / old distance) and turn by `ang` radians around the ground point under (x, y). */
  function zoomTurn(x, y, s, ang) {
    if (!ground(x, y, _a)) return;
    const d0 = camera.position.distanceTo(controls.target);
    s = THREE.MathUtils.clamp(s, controls.minDistance / d0, controls.maxDistance / d0);
    const c = Math.cos(ang), sn = Math.sin(ang);
    for (const p of [camera.position, controls.target]) {
      // rotate about the vertical axis through the anchor, then scale towards it (y scales too, so the view keeps its tilt)
      const ox = p.x - _a.x, oz = p.z - _a.z;
      const rx = ox * c + oz * sn, rz = -ox * sn + oz * c;
      p.x = _a.x + rx * s; p.z = _a.z + rz * s;
      if (p === camera.position) p.y = controls.target.y + (p.y - controls.target.y) * s;
    }
  }

  function tilt(dy) {
    _off.copy(camera.position).sub(controls.target);
    _sph.setFromVector3(_off);
    _sph.phi = THREE.MathUtils.clamp(_sph.phi - dy * TILT_PER_PX, MIN_POLAR, controls.maxPolarAngle);
    _off.setFromSpherical(_sph);
    camera.position.copy(controls.target).add(_off);
  }

  function onDown(e) {
    if (e.pointerType !== 'touch') return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try { el.setPointerCapture(e.pointerId); } catch (_) { /* already captured */ }
    mode = null; travel = { a: [0, 0], b: [0, 0] };
    if (!active && controls.enabled) { active = true; controls.dispatchEvent({ type: 'start' }); }
  }

  function onMove(e) {
    if (e.pointerType !== 'touch') return;
    const p = pts.get(e.pointerId);
    if (!p) return;
    const prev = [...pts.entries()].map(([id, q]) => [id, q.x, q.y]);
    p.x = e.clientX; p.y = e.clientY;
    if (!controls.enabled) return; // a tool is painting with this finger, or a mode owns the camera
    if (pts.size === 1) {
      pan(prev[0][1], prev[0][2], p.x, p.y);
    } else {
      const [ia, ax0, ay0] = prev[0], [ib, bx0, by0] = prev[1];
      const A = pts.get(ia), B = pts.get(ib);
      const dax = A.x - ax0, day = A.y - ay0, dbx = B.x - bx0, dby = B.y - by0;
      if (!mode) {
        travel.a[0] += dax; travel.a[1] += day; travel.b[0] += dbx; travel.b[1] += dby;
        const ta = Math.hypot(...travel.a), tb = Math.hypot(...travel.b);
        if (Math.max(ta, tb) < DECIDE_PX) return;
        const sideBySide = Math.abs(A.y - B.y) < Math.abs(A.x - B.x) * 0.7;
        const vertical = (t) => Math.abs(t[1]) > Math.abs(t[0]) * 1.8;
        const together = Math.sign(travel.a[1]) === Math.sign(travel.b[1]) && vertical(travel.a) && vertical(travel.b)
          && Math.min(ta, tb) > Math.max(ta, tb) * 0.4;
        mode = sideBySide && together ? 'tilt' : 'map';
      }
      if (mode === 'tilt') tilt((day + dby) / 2);
      else {
        const mx0 = (ax0 + bx0) / 2, my0 = (ay0 + by0) / 2, mx = (A.x + B.x) / 2, my = (A.y + B.y) / 2;
        const d0 = Math.hypot(bx0 - ax0, by0 - ay0), d1 = Math.hypot(B.x - A.x, B.y - A.y);
        let ang = Math.atan2(B.y - A.y, B.x - A.x) - Math.atan2(by0 - ay0, bx0 - ax0);
        if (ang > Math.PI) ang -= Math.PI * 2; else if (ang < -Math.PI) ang += Math.PI * 2;
        pan(mx0, my0, mx, my);
        if (d0 > 4 && d1 > 4) zoomTurn(mx, my, d0 / d1, ang);
      }
    }
    controls.update();
  }

  function onUp(e) {
    if (e.pointerType !== 'touch' || !pts.has(e.pointerId)) return;
    pts.delete(e.pointerId);
    mode = null; travel = { a: [0, 0], b: [0, 0] };
    if (!pts.size && active) { active = false; controls.dispatchEvent({ type: 'end' }); }
  }

  el.addEventListener('pointerdown', onDown);
  el.addEventListener('pointermove', onMove);
  el.addEventListener('pointerup', onUp);
  el.addEventListener('pointercancel', onUp);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
  return {
    /** Fingers down on the map right now. */
    count: () => pts.size,
    dispose() {
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onUp);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    },
  };
}
