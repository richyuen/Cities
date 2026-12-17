import * as THREE from 'three';
import { EventBus } from './eventbus.js';
import { Rng } from './rng.js';
import { Clock } from './clock.js';
import { World } from './world.js';
import { Assets } from './assets.js';
import { Materials } from './materials.js';
import { createRenderer, FrameStats } from './renderer.js';
import { createCamera } from './camera.js';

// Console capture: every console.error / uncaught error / rejection is recorded for the screenshot tool.
export const captured = { errors: [], warnings: [] };
(function hookConsole() {
  const origError = console.error.bind(console);
  const origWarn = console.warn.bind(console);
  const fmt = (args) => args.map((a) => (a instanceof Error ? (a.stack || a.message) : typeof a === 'string' ? a : safeJson(a))).join(' ');
  console.error = (...args) => { captured.errors.push(fmt(args).slice(0, 2000)); origError(...args); };
  console.warn = (...args) => { const t = fmt(args); if (!/X4122|Program Info Log/.test(t)) captured.warnings.push(t.slice(0, 500)); origWarn(...args); };
  window.addEventListener('error', (e) => captured.errors.push(`uncaught: ${e.message} @${e.filename}:${e.lineno}`));
  window.addEventListener('unhandledrejection', (e) => captured.errors.push(`unhandledrejection: ${e.reason?.stack || e.reason}`));
})();

function safeJson(a) { try { return JSON.stringify(a); } catch { return String(a); } }

/** Phones and tablets get a smaller memory budget: iPhone Safari closes a tab that holds much over a gigabyte
 * (page and graphics memory together), which the full city with desktop-sized shadow maps reached. iPadOS Safari
 * reports a Mac, so a Mac with a multi-touch screen counts as an iPad. `?lowmem=1` / `?lowmem=0` overrides. */
function detectLowMemory(params) {
  const forced = params.get('lowmem');
  if (forced === '1' || forced === '0') return forced === '1';
  const nav = typeof navigator !== 'undefined' ? navigator : {};
  const ua = nav.userAgent || '';
  if (/iPhone|iPad|iPod|Android/i.test(ua)) return true;
  return /Mac/.test(nav.platform || ua) && (nav.maxTouchPoints || 0) > 1;
}

/** Touch-first screens (phones, tablets): the HUD switches to its compact touch layout and courier mode shows
 * on-screen controls. A touch laptop whose main pointer is a mouse or trackpad stays a desktop. iPadOS Safari
 * reports a Mac, so a Mac with a multi-touch screen counts as an iPad. `?touch=1` / `?touch=0` overrides. */
export function detectTouch(params) {
  const forced = params?.get?.('touch');
  if (forced === '1' || forced === '0') return forced === '1';
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/iPhone|iPad|iPod|Android/i.test(ua)) return true;
  if (/Mac/.test(navigator.platform || ua) && (navigator.maxTouchPoints || 0) > 1) return true;
  return typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
}

export async function createContext({ container, dom, params }) {
  const seed = Number(params.get('seed') || 1) || 1;
  const events = new EventBus(console);
  const rng = new Rng(seed);
  const world = new World(events, { w: Number(params.get('w') || 256), h: Number(params.get('h') || 256) });
  const clock = new Clock(events, { hours: Number(params.get('tod') ?? 14) });
  const renderer = createRenderer(container);
  const scene = new THREE.Scene();
  scene.name = 'root';
  const cam = createCamera(renderer, world, events, clock);
  const assets = new Assets(rng, (...a) => console.log(...a));
  await assets.load();
  const materials = new Materials();
  const frameStats = new FrameStats(renderer);
  const showcase = params.get('showcase');

  let renderFn = null;
  const ctx = {
    THREE, seed, events, rng, world, clock, renderer, scene,
    camera: cam.camera, controls: cam.controls, cameraPresets: cam.presets, cameraApi: cam,
    assets, materials, modules: new Map(), dom, container, params,
    showcase: showcase || null,
    lowMemory: detectLowMemory(params), // phones and tablets: modules pick smaller buffers (see detectLowMemory)
    touch: detectTouch(params), // touch-first screen: compact HUD and on-screen courier controls (see detectTouch)
    paused: false,
    stats: { fps: 0, frameMs: 0, drawCalls: 0, triangles: 0 },
    frameStats,
    log: (...a) => console.log(...a),
    error: (...a) => console.error(...a),
    setRenderFn(fn) { renderFn = fn; },
    getRenderFn() { return renderFn; },
    render(dt) {
      if (renderFn) renderFn(dt); else renderer.render(scene, cam.camera);
    },
  };
  return ctx;
}
