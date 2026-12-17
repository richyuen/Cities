// All HUD styling. Injected once as a single <style> tag by index.js. No external fonts or files.
// Art direction: panels are glossy dark-stone-grey Blox plates with a real stud row along the top edge, a bevelled top
// highlight, a dark bottom lip and a 1 px dark outer ring; primary actions are glossy Blox-yellow / red bricks.

// 16x12 stud tile (inline SVG), 10 px cylinder at 16 px pitch: the plate's own plastic seen from above — top face in
// the plate-hi tone with a crisp specular arc, side in the plate-lo tone, only a 0.6 px 30 % edge (no heavy outline).
const STUD_TILE = encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='16' height='12' viewBox='0 0 16 12'>
<defs><linearGradient id='t' x1='0' y1='0' x2='0' y2='1'><stop offset='0' stop-color='#7b838f'/><stop offset='1' stop-color='#5b626e'/></linearGradient>
<linearGradient id='s' x1='0' y1='0' x2='1' y2='0'><stop offset='0' stop-color='#242930'/><stop offset='.45' stop-color='#343a44'/><stop offset='1' stop-color='#1f242b'/></linearGradient></defs>
<path d='M3 4.8v4a5 2.4 0 0 0 10 0v-4z' fill='url(#s)'/>
<path d='M3 4.8v4a5 2.4 0 0 0 10 0v-4' fill='none' stroke='rgba(0,0,0,.3)' stroke-width='.6'/>
<ellipse cx='8' cy='4.8' rx='5' ry='2.4' fill='url(#t)' stroke='rgba(0,0,0,.3)' stroke-width='.6'/>
<path d='M4.2 4.2a4.3 1.8 0 0 1 7.6 0' fill='none' stroke='#fff' stroke-opacity='.85' stroke-width='1.1' stroke-linecap='round'/>
<ellipse cx='6.8' cy='4.9' rx='1.7' ry='.6' fill='rgba(255,255,255,.2)'/>
</svg>`);

// 20x20 stud tile for coloured brick swatches (white highlight / dark shadow only, so it works over any colour).
// The stud is centred in the tile so `background-repeat: space` can lay whole studs in both axes.
const SWATCH_STUD = encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='20' height='20' viewBox='0 0 20 20'>
<path d='M4.5 9.6v2.6a5.5 2.6 0 0 0 11 0V9.6z' fill='rgba(0,0,0,.3)'/>
<ellipse cx='10' cy='9.6' rx='5.5' ry='2.6' fill='rgba(255,255,255,.14)' stroke='rgba(0,0,0,.3)' stroke-width='.6'/>
<path d='M6 8.9a4.4 1.9 0 0 1 8 0' fill='none' stroke='rgba(255,255,255,.6)' stroke-width='.9' stroke-linecap='round'/>
<ellipse cx='8.6' cy='9.3' rx='1.8' ry='.6' fill='rgba(255,255,255,.3)'/>
</svg>`);

export const CSS = `
.lc-hud {
  --lc-plate-hi: rgba(84, 91, 103, 0.94);
  --lc-plate-lo: rgba(36, 41, 49, 0.95);
  --lc-bg: rgba(20, 25, 33, 0.92);
  --lc-bg-soft: rgba(255, 255, 255, 0.07);
  --lc-bg-hover: rgba(255, 255, 255, 0.15);
  --lc-border: rgba(255, 255, 255, 0.24);
  --lc-ring: rgba(0, 0, 0, 0.55);
  --lc-text: #f5f7fa;
  --lc-muted: rgba(230, 236, 244, 0.7);
  --lc-red: #E3342F;
  --lc-yellow: #F7C948;
  --lc-blue: #2D8BD6;
  --lc-green: #5BB55A;
  --lc-orange: #F58624;
  --lc-radius: 12px;
  --lc-shadow: 0 12px 28px rgba(0, 0, 0, 0.42), 0 2px 4px rgba(0, 0, 0, 0.3);
  --lc-display: "Arial Rounded MT Bold", "Segoe UI Black", "Arial Black", "Segoe UI", system-ui, sans-serif;
  position: absolute; inset: 0; pointer-events: none; overflow: hidden; isolation: isolate;
  font-family: "Segoe UI", system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif;
  font-size: 13px; color: var(--lc-text); line-height: 1.25;
  -webkit-font-smoothing: antialiased; user-select: none;
}
.lc-hud * { box-sizing: border-box; }
.lc-hud.lc-hidden > *:not(.lc-show-ui) { display: none !important; }
.lc-hud svg { display: block; }
:where(.lc-hud) button { font: inherit; color: inherit; background: none; border: 0; padding: 0; margin: 0; cursor: pointer; }
.lc-hud button:focus-visible { outline: 2px solid var(--lc-yellow); outline-offset: 2px; }
.lc-num { font-family: var(--lc-display); font-weight: 900; font-variant-numeric: tabular-nums; letter-spacing: 0.2px; text-shadow: 0 1px 0 rgba(0,0,0,0.6), 0 2px 3px rgba(0,0,0,0.35); }

/* ---------- Blox plate ---------- */
/* stacking tiers (all inside the isolated .lc-hud root): plates 1, info card 2, toasts 3, settings popover 5, tooltip 8 */
.lc-panel {
  position: absolute; pointer-events: auto; isolation: isolate; z-index: 1;
  background: linear-gradient(180deg, var(--lc-plate-hi) 0%, rgba(58, 64, 74, 0.94) 42%, var(--lc-plate-lo) 100%);
  -webkit-backdrop-filter: blur(14px) saturate(140%); backdrop-filter: blur(14px) saturate(140%);
  border: 1px solid var(--lc-border); border-radius: var(--lc-radius);
  box-shadow: 0 0 0 1px var(--lc-ring), 0 3px 0 rgba(0, 0, 0, 0.42), 0 4px 0 1px var(--lc-ring), var(--lc-shadow),
    inset 0 2px 0 rgba(255, 255, 255, 0.2), inset 0 -2px 0 rgba(0, 0, 0, 0.38);
}
/* gloss: a soft specular band across the top third of every plate */
.lc-panel::before {
  content: ""; position: absolute; inset: 1px; border-radius: calc(var(--lc-radius) - 2px); pointer-events: none; z-index: -1;
  background: linear-gradient(180deg, rgba(255,255,255,0.13) 0%, rgba(255,255,255,0.05) 34%, rgba(255,255,255,0) 52%);
}
/* stud row on the top edge of a plate (half above the edge, half rooted in it). space-repeat lays N whole 16 px tiles across
   the strip and spreads the remainder into the gaps, so no plate ever shows a partial stud; the strip starts past the
   corner radius (+ 4 px) so the first stud is clear of the corner tangent. */
.lc-studs {
  position: absolute; left: calc(var(--lc-radius) + 4px); right: calc(var(--lc-radius) + 4px); top: -8px; height: 12px; pointer-events: none; z-index: 1;
  background: url("data:image/svg+xml,${STUD_TILE}") left top / 16px 12px space no-repeat;
  filter: drop-shadow(0 1px 0 rgba(0,0,0,0.35));
}
.lc-divider { width: 1px; align-self: stretch; margin: 6px 4px; background: linear-gradient(180deg, transparent, var(--lc-border) 30%, var(--lc-border) 70%, transparent); flex: none; }

/* glossy brick buttons (yellow = primary / active, red = danger, blue = option, green = on) */
.lc-brick, .lc-speed button.on, .lc-tool.on, .lc-seg button.on, .lc-gear.on, .lc-toast-more {
  background: linear-gradient(180deg, #ffe37a 0%, #f9cf4f 46%, #e9b224 54%, #f0bd33 100%); color: #3a2800;
  border: 1px solid rgba(70, 45, 0, 0.75) !important;
  box-shadow: inset 0 2px 0 rgba(255,255,255,0.55), inset 0 -3px 0 rgba(120, 75, 0, 0.35), 0 2px 0 rgba(0,0,0,0.45), 0 4px 10px rgba(0,0,0,0.35);
  text-shadow: 0 1px 0 rgba(255,255,255,0.35);
}
.lc-brick.red, .lc-speed button.on.pause, .lc-tool.danger.on {
  background: linear-gradient(180deg, #ff8078 0%, #ef4a42 46%, #c8221c 54%, #d92c26 100%); color: #fff;
  border-color: rgba(70, 0, 0, 0.8) !important; text-shadow: 0 1px 0 rgba(0,0,0,0.35);
  box-shadow: inset 0 2px 0 rgba(255,255,255,0.4), inset 0 -3px 0 rgba(90, 0, 0, 0.35), 0 2px 0 rgba(0,0,0,0.45), 0 4px 10px rgba(0,0,0,0.35);
}
.lc-seg button.on {
  background: linear-gradient(180deg, #7bc0f5 0%, #3e9be2 46%, #1f78c2 54%, #2a86d0 100%); color: #fff;
  border-color: rgba(0, 30, 70, 0.8) !important; text-shadow: 0 1px 0 rgba(0,0,0,0.35);
  box-shadow: inset 0 2px 0 rgba(255,255,255,0.4), inset 0 -3px 0 rgba(0, 40, 90, 0.35), 0 2px 0 rgba(0,0,0,0.45);
}

/* ---------- top-left: brand + stats ---------- */
.lc-top-left { left: 16px; top: 18px; height: 62px; display: flex; align-items: center; gap: 6px; padding: 0 14px 0 10px; }
.lc-brand { display: flex; align-items: center; gap: 9px; padding-right: 6px; }
.lc-brand svg { width: 32px; height: 32px; filter: drop-shadow(0 2px 2px rgba(0,0,0,0.4)); }
.lc-city { display: flex; flex-direction: column; }
.lc-city-name { font-family: var(--lc-display); font-size: 16px; font-weight: 900; letter-spacing: 0.2px; text-shadow: 0 1px 0 rgba(0,0,0,0.6); display: flex; align-items: center; gap: 7px; }
.lc-city-level { font: inherit; font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 1.1px; color: #ffe27a; padding: 2px 7px 1px; border-radius: 6px; cursor: pointer;
  background: linear-gradient(180deg, rgba(247,201,72,0.28), rgba(247,201,72,0.12)); border: 1px solid rgba(247,201,72,0.55); box-shadow: inset 0 1px 0 rgba(255,255,255,0.25); text-shadow: 0 1px 0 rgba(0,0,0,0.55); }
.lc-city-level:hover { background: linear-gradient(180deg, rgba(247,201,72,0.42), rgba(247,201,72,0.2)); }
.lc-city-sub { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 1.2px; color: var(--lc-muted); }
.lc-stat { display: flex; align-items: center; gap: 9px; padding: 0 10px; height: 44px; border-radius: 10px; }
.lc-stat-ico { width: 32px; height: 32px; border-radius: 8px; display: grid; place-items: center; border: 1px solid rgba(0,0,0,0.5);
  box-shadow: inset 0 1px 0 rgba(255,255,255,0.35), inset 0 -2px 0 rgba(0,0,0,0.25), 0 1px 0 rgba(0,0,0,0.4); }
.lc-stat-ico svg { width: 20px; height: 20px; filter: drop-shadow(0 1px 1px rgba(0,0,0,0.35)); }
.lc-stat-ico.money { background: linear-gradient(180deg, #ffd964, #e0a91e); }
.lc-stat-ico.pop { background: linear-gradient(180deg, #5fa9e6, #1f6fb5); }
.lc-stat-ico.jobs { background: linear-gradient(180deg, #ff9d45, #d56a12); }
.lc-stat-ico.happy { background: linear-gradient(180deg, #7ccb7b, #3f9a3e); }
.lc-stat-txt { display: flex; flex-direction: column; min-width: 60px; }
.lc-stat-label { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 1px; color: var(--lc-muted); }
.lc-stat-value { font-size: 16px; }
.lc-stat-value.neg { color: #ff8a80; }
/* Statistics entry point (C3): same plate row as the stat chips, with a hover state so it reads as a button */
.lc-stat-chart { border: 1px solid transparent; transition: background 0.12s; }
.lc-stat-chart:hover { background: var(--lc-bg-hover); border-color: rgba(255, 255, 255, 0.12); }
.lc-stat-chart[hidden] { display: none; }
.lc-stat-ico.chart { background: linear-gradient(180deg, #5d6570, #2f343c); }

/* ---------- top-right: weather, clock, speed, tod, settings ---------- */
.lc-top-right { right: 16px; top: 18px; height: 62px; display: flex; align-items: center; gap: 6px; padding: 0 8px 0 14px; }
.lc-weather { display: flex; align-items: center; gap: 8px; padding-right: 6px; }
.lc-weather svg { width: 26px; height: 26px; filter: drop-shadow(0 1px 1px rgba(0,0,0,0.4)); }
.lc-weather-txt { font-size: 13px; font-weight: 700; }
.lc-clock { display: flex; flex-direction: column; align-items: flex-end; padding: 0 8px; min-width: 78px; }
.lc-day { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 1px; color: var(--lc-muted); }
.lc-time { font-size: 20px; letter-spacing: 0.5px; }
.lc-speed { display: flex; gap: 3px; padding: 4px; border-radius: 10px; background: rgba(0,0,0,0.35); box-shadow: inset 0 1px 3px rgba(0,0,0,0.6), 0 1px 0 rgba(255,255,255,0.1); }
.lc-speed button { width: 34px; height: 32px; border-radius: 8px; display: grid; place-items: center; color: var(--lc-muted); border: 1px solid transparent; transition: background 0.12s, color 0.12s; }
.lc-speed button svg { width: 18px; height: 18px; }
.lc-speed button:hover { background: var(--lc-bg-hover); color: var(--lc-text); }
.lc-tod { display: flex; align-items: center; gap: 6px; padding: 0 6px; }
.lc-tod svg { width: 16px; height: 16px; opacity: 0.85; }
.lc-tod input[type=range] {
  -webkit-appearance: none; appearance: none; width: 150px; height: 12px; border-radius: 6px; margin: 0; cursor: pointer;
  background: linear-gradient(90deg, #17203d 0%, #2a2f5e 18%, #f19a5b 25%, #9fd3ff 40%, #bfe6ff 50%, #9fd3ff 62%, #f58624 75%, #3a2455 83%, #17203d 100%);
  box-shadow: inset 0 1px 2px rgba(0,0,0,0.55), 0 1px 0 rgba(255,255,255,0.1); border: 1px solid rgba(0,0,0,0.5);
}
.lc-tod input[type=range]::-webkit-slider-thumb {
  -webkit-appearance: none; width: 18px; height: 18px; border-radius: 50%; background: radial-gradient(circle at 40% 32%, #fff, #ffe27a 45%, #e0a51c);
  border: 2px solid rgba(50,32,0,0.85); box-shadow: 0 2px 4px rgba(0,0,0,0.5), inset 0 -2px 0 rgba(120,75,0,0.35);
}
.lc-gear { width: 40px; height: 40px; border-radius: 9px; display: grid; place-items: center; color: var(--lc-muted); border: 1px solid transparent; transition: background 0.12s, color 0.12s; }
.lc-gear svg { width: 22px; height: 22px; transition: transform 0.3s; }
.lc-gear:hover { background: var(--lc-bg-hover); color: var(--lc-text); }
.lc-gear.on svg { transform: rotate(60deg); }

/* ---------- settings popover (anchored under the gear, with a caret) ---------- */
.lc-settings { right: 16px; top: 94px; width: 300px; padding: 16px 16px 14px; display: none; flex-direction: column; gap: 12px; z-index: 5; }
.lc-settings.open { display: flex; }
.lc-caret { position: absolute; right: 18px; top: -9px; width: 16px; height: 16px; transform: rotate(45deg); border-radius: 3px 0 0 0;
  background: var(--lc-plate-hi); border-left: 1px solid var(--lc-border); border-top: 1px solid var(--lc-border); box-shadow: -1px -1px 0 var(--lc-ring); }
.lc-settings h3 { margin: 0; font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 1.4px; color: var(--lc-muted); }
.lc-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; font-weight: 600; }
.lc-seg { display: flex; gap: 2px; padding: 3px; border-radius: 9px; background: rgba(0,0,0,0.35); box-shadow: inset 0 1px 3px rgba(0,0,0,0.55); }
.lc-seg button { padding: 5px 11px; border-radius: 7px; font-size: 12px; font-weight: 800; color: var(--lc-muted); border: 1px solid transparent; }
.lc-seg button:hover { color: var(--lc-text); background: var(--lc-bg-hover); }
.lc-switch { width: 44px; height: 24px; border-radius: 12px; background: rgba(0,0,0,0.45); position: relative; box-shadow: inset 0 1px 3px rgba(0,0,0,0.6), 0 1px 0 rgba(255,255,255,0.1); transition: background 0.15s; border: 1px solid rgba(0,0,0,0.5); }
.lc-switch::after { content: ""; position: absolute; top: 2px; left: 2px; width: 18px; height: 18px; border-radius: 50%; background: radial-gradient(circle at 40% 32%, #fff, #d5dbe3 60%, #a9b2bd); transition: transform 0.15s; box-shadow: 0 1px 2px rgba(0,0,0,0.5); }
.lc-switch.on { background: linear-gradient(180deg, #7ccb7b, #3f9a3e); }
.lc-switch.on::after { transform: translateX(20px); }
.lc-keys { display: grid; grid-template-columns: auto 1fr; gap: 5px 10px; font-size: 12px; color: var(--lc-muted); align-items: center; }
.lc-key { display: inline-block; min-width: 22px; padding: 2px 6px; border-radius: 5px; text-align: center; font-size: 11px; font-weight: 800; color: var(--lc-text);
  background: linear-gradient(180deg, rgba(255,255,255,0.18), rgba(255,255,255,0.08)); border: 1px solid rgba(0,0,0,0.5); box-shadow: 0 2px 0 rgba(0,0,0,0.5), inset 0 1px 0 rgba(255,255,255,0.25); font-family: inherit; }
/* the open popover pushes the inspect card below itself (hud.js sets --lc-info-top to the popover's bottom + 12 px) */

/* ---------- toasts (top-centre; max 3 visible + "+N" pill, one line each) ---------- */
.lc-toasts { position: absolute; top: 96px; left: 50%; transform: translateX(-50%); display: flex; flex-direction: column; gap: 8px; align-items: flex-start; pointer-events: none; width: 360px; z-index: 3; }
.lc-toast {
  pointer-events: auto; display: flex; align-items: center; gap: 10px; width: 360px; height: 40px; padding: 0 14px 0 8px;
  background: linear-gradient(180deg, rgba(70, 76, 87, 0.95), rgba(34, 39, 47, 0.96)); -webkit-backdrop-filter: blur(12px); backdrop-filter: blur(12px);
  border: 1px solid var(--lc-border); border-radius: 10px;
  box-shadow: 0 0 0 1px var(--lc-ring), 0 2px 0 rgba(0,0,0,0.4), 0 3px 0 1px var(--lc-ring), 0 8px 20px rgba(0,0,0,0.35), inset 0 1px 0 rgba(255,255,255,0.2);
  font-weight: 700; font-size: 13px; animation: lc-toast-in 0.28s cubic-bezier(.2,.9,.3,1.2);
}
.lc-toast > div:last-child { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
.lc-toast.out { animation: lc-toast-out 0.25s ease-in forwards; }
.lc-toast.lc-hid { display: none; }
.lc-toast-ico { width: 26px; height: 26px; border-radius: 7px; display: grid; place-items: center; flex: none; border: 1px solid rgba(0,0,0,0.5);
  box-shadow: inset 0 1px 0 rgba(255,255,255,0.35), inset 0 -2px 0 rgba(0,0,0,0.25); }
.lc-toast-ico svg { width: 16px; height: 16px; }
.lc-toast.info .lc-toast-ico { background: linear-gradient(180deg, #5fa9e6, #1f6fb5); }
.lc-toast.success .lc-toast-ico { background: linear-gradient(180deg, #7ccb7b, #3f9a3e); }
.lc-toast.warn .lc-toast-ico { background: linear-gradient(180deg, #ffd964, #e0a91e); color: #3a2800; }
.lc-toast.error .lc-toast-ico { background: linear-gradient(180deg, #ff7068, #c8221c); }
.lc-toast-more { pointer-events: auto; display: none; height: 24px; padding: 0 12px; border-radius: 12px; font-size: 12px; font-weight: 800; align-items: center; }
.lc-toast-more.open { display: flex; }
@keyframes lc-toast-in { from { opacity: 0; transform: translateY(-14px) scale(0.96); } to { opacity: 1; transform: none; } }
@keyframes lc-toast-out { to { opacity: 0; transform: translateY(-8px); } }

/* ---------- info panel (right) ---------- */
.lc-info { right: 16px; top: var(--lc-info-top, 96px); width: 320px; max-height: calc(100% - 300px - var(--lc-info-top, 96px)); display: none; flex-direction: column; overflow: visible; z-index: 2; transition: top 0.15s ease, max-height 0.15s ease; }
.lc-info.open { display: flex; }
.lc-info-head { display: flex; align-items: center; justify-content: space-between; padding: 12px 10px 8px 16px; border-bottom: 1px solid rgba(0,0,0,0.4); box-shadow: 0 1px 0 rgba(255,255,255,0.08); }
.lc-info-title { font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 1.4px; color: var(--lc-muted); }
.lc-close { width: 28px; height: 28px; border-radius: 7px; display: grid; place-items: center; color: var(--lc-muted); }
.lc-close:hover { background: var(--lc-bg-hover); color: var(--lc-text); }
.lc-close svg { width: 14px; height: 14px; }
.lc-info-body { padding: 14px 16px 16px; overflow: auto; font-size: 13px; border-radius: 0 0 var(--lc-radius) var(--lc-radius); }
.lc-info-body h2 { margin: 0 0 3px; font-family: var(--lc-display); font-size: 18px; font-weight: 900; text-shadow: 0 1px 0 rgba(0,0,0,0.6); }
.lc-info-body h4 { margin: 12px 0 6px; font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 1.2px; color: var(--lc-muted); }
.lc-info-body p { margin: 4px 0; color: var(--lc-muted); }
.lc-info-body .lc-kv { display: grid; grid-template-columns: 1fr auto; gap: 6px 12px; font-weight: 600; }
.lc-info-body .lc-kv span:nth-child(even) { font-weight: 800; font-variant-numeric: tabular-nums; text-align: right; }
.lc-info-body .lc-tag { display: inline-block; padding: 2px 8px; border-radius: 6px; font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.8px; color: #fff;
  border: 1px solid rgba(0,0,0,0.5); box-shadow: inset 0 1px 0 rgba(255,255,255,0.35), 0 1px 0 rgba(0,0,0,0.4); text-shadow: 0 1px 0 rgba(0,0,0,0.3); }
.lc-info-body .lc-tag.r { background: linear-gradient(180deg, #7ccb7b, #3f9a3e); } .lc-info-body .lc-tag.c { background: linear-gradient(180deg, #5fa9e6, #1f6fb5); } .lc-info-body .lc-tag.i { background: linear-gradient(180deg, #ff9d45, #d56a12); }
.lc-info-body .lc-bar { height: 10px; border-radius: 5px; background: rgba(0,0,0,0.4); overflow: hidden; margin: 4px 0 8px; box-shadow: inset 0 1px 2px rgba(0,0,0,0.6); }
.lc-info-body .lc-bar > i { display: block; height: 100%; border-radius: 5px; background: linear-gradient(180deg, #8fdc8e, var(--lc-green) 55%, #3f9a3e); box-shadow: inset 0 1px 0 rgba(255,255,255,0.4); }
/* brick swatch: colour via --lc-sw (or a plain background); studded top face (60 px = 3 whole 20 px stud rows, whole
   studs across via space-repeat) + darker 20 px side face */
.lc-info-body .lc-swatch { --lc-sw: #c4281c; position: relative; width: 100%; height: 80px; border-radius: 8px; margin: 6px 0 12px; overflow: hidden;
  background: linear-gradient(180deg, rgba(255,255,255,0.26) 0, rgba(255,255,255,0.08) 60px, rgba(0,0,0,0.24) 60px, rgba(0,0,0,0.44) 100%), var(--lc-sw);
  border: 1px solid rgba(0,0,0,0.55); box-shadow: 0 2px 0 rgba(0,0,0,0.4), 0 6px 14px rgba(0,0,0,0.35); }
.lc-info-body .lc-swatch::before { content: ""; position: absolute; left: 4px; right: 4px; top: 0; height: 60px;
  background: url("data:image/svg+xml,${SWATCH_STUD}") left top / 20px 20px space; }

/* ---------- clickable stat pill (Treasury / Population / Jobs) ---------- */
.lc-stat.clickable { cursor: pointer; transition: background 0.12s; }
.lc-stat.clickable:hover, .lc-stat.clickable:focus-visible { background: var(--lc-bg-hover); }

/* ---------- generic modal (Treasury/Population/Jobs status windows) ---------- */
.lc-modal-overlay { position: absolute; inset: 0; z-index: 6; display: none; align-items: center; justify-content: center;
  background: rgba(10, 13, 18, 0.55); pointer-events: none; }
.lc-modal-overlay.open { display: flex; pointer-events: auto; }
.lc-modal { position: static; width: 380px; max-height: 74vh; display: flex; flex-direction: column; }
.lc-modal .lc-info-body { overflow: auto; }

/* ---------- milestone modal ---------- */
.lc-ms { display: flex; flex-direction: column; gap: 8px; }
.lc-ms-row { padding: 7px 9px; border-radius: 8px; background: rgba(0,0,0,0.22); box-shadow: inset 0 0 0 1px rgba(255,255,255,0.07); }
.lc-ms-row.current { background: linear-gradient(180deg, rgba(247,201,72,0.18), rgba(247,201,72,0.07)); box-shadow: inset 0 0 0 1px rgba(247,201,72,0.5); }
.lc-ms-row.claimed .lc-ms-state { color: #8ad989; }
.lc-ms-head { display: flex; justify-content: space-between; align-items: baseline; font-weight: 800; }
.lc-ms-name { font-family: var(--lc-display); font-size: 14px; letter-spacing: 0.3px; }
.lc-ms-state { font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.8px; color: var(--lc-muted); }
.lc-ms-bar { height: 7px; margin: 5px 0 4px; border-radius: 4px; background: rgba(0,0,0,0.4); box-shadow: inset 0 1px 2px rgba(0,0,0,0.6); overflow: hidden; }
.lc-ms-bar > i { display: block; height: 100%; border-radius: 4px; background: linear-gradient(90deg, #74b9f2, #f7c948, #f2a01a); }
.lc-ms-foot { display: flex; justify-content: space-between; gap: 8px; font-size: 11px; font-weight: 700; color: var(--lc-muted); }
.lc-ms-foot span:nth-child(2) { color: #ffe27a; }
.lc-ms-note { font-size: 11px; font-weight: 600; color: var(--lc-muted); opacity: 0.9; padding-top: 2px; }

/* ---------- policy modal (C2/F5) ---------- */
.lc-pol { display: flex; flex-direction: column; gap: 8px; }
.lc-pol-row { padding: 8px 10px; border-radius: 8px; background: rgba(0,0,0,0.22); box-shadow: inset 0 0 0 1px rgba(255,255,255,0.07); }
.lc-pol-row.on { background: linear-gradient(180deg, rgba(124,203,123,0.16), rgba(124,203,123,0.06)); box-shadow: inset 0 0 0 1px rgba(124,203,123,0.45); }
.lc-pol-head { display: flex; align-items: center; gap: 8px; font-weight: 800; }
.lc-pol-name { flex: 1; font-family: var(--lc-display); font-size: 14px; letter-spacing: 0.3px; }
.lc-pol-state { font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.8px; color: var(--lc-muted); }
.lc-pol-row.on .lc-pol-state { color: #8ad989; }
.lc-pol-desc { margin-top: 2px; font-size: 12px; color: var(--lc-muted); }
.lc-pol-foot { display: flex; justify-content: space-between; gap: 10px; margin-top: 5px; font-size: 11px; font-weight: 700; color: var(--lc-muted); }
.lc-pol-cost { color: #ffe27a; white-space: nowrap; }
.lc-pol-fx { text-align: right; }
.lc-pol-total { display: flex; justify-content: space-between; padding: 6px 2px 0; border-top: 1px solid rgba(255,255,255,0.12); font-weight: 800; }
.lc-pol-total b { color: #ffe27a; font-variant-numeric: tabular-nums; }
.lc-pol-note { font-size: 11px; font-weight: 600; color: var(--lc-muted); opacity: 0.9; padding-top: 2px; }
.lc-pol-open { width: 100%; margin-top: 12px; padding: 9px 12px; border-radius: 8px; font-weight: 800; text-align: center; color: var(--lc-text);
  background: linear-gradient(180deg, rgba(255,255,255,0.16), rgba(255,255,255,0.06)); border: 1px solid rgba(0,0,0,0.5);
  box-shadow: 0 2px 0 rgba(0,0,0,0.5), inset 0 1px 0 rgba(255,255,255,0.25); }
.lc-pol-open:hover { background: var(--lc-bg-hover); }

/* ---------- statistics modal (C3/F6) ---------- */
.lc-stats { display: flex; flex-direction: column; }
.lc-stats-chips { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 10px; }
.lc-stats-chip { display: inline-flex; align-items: center; gap: 6px; padding: 4px 9px; border-radius: 8px; font-size: 12px; font-weight: 700; color: var(--lc-muted);
  background: rgba(0,0,0,0.28); border: 1px solid rgba(0,0,0,0.5); box-shadow: inset 0 1px 0 rgba(255,255,255,0.06); transition: background 0.12s, color 0.12s; }
.lc-stats-chip:hover { color: var(--lc-text); background: var(--lc-bg-hover); }
.lc-stats-chip.on { color: var(--lc-text); background: linear-gradient(180deg, rgba(255,255,255,0.18), rgba(255,255,255,0.07)); box-shadow: inset 0 1px 0 rgba(255,255,255,0.2), 0 1px 0 rgba(0,0,0,0.4); }
.lc-stats-chip i { width: 10px; height: 10px; border-radius: 3px; flex: none; box-shadow: inset 0 1px 0 rgba(255,255,255,0.45), 0 1px 0 rgba(0,0,0,0.4); opacity: 0.35; }
.lc-stats-chip.on i { opacity: 1; }
.lc-stats-chip b { font-variant-numeric: tabular-nums; font-weight: 800; color: #ffe27a; }
.lc-stats-chip:not(.on) b { color: var(--lc-muted); opacity: 0.6; }
.lc-stats-chart { display: block; border-radius: 8px; background: rgba(0,0,0,0.32); box-shadow: inset 0 1px 3px rgba(0,0,0,0.55), inset 0 -1px 0 rgba(255,255,255,0.06); }
.lc-stats-foot { display: flex; justify-content: space-between; gap: 8px; margin-top: 8px; font-size: 11px; font-weight: 700; color: var(--lc-muted); }
.lc-info-body .lc-bar.debt > i { background: linear-gradient(180deg, #ff8078, var(--lc-red) 55%, #a81812); }
.lc-slider-row { display: flex; flex-direction: column; gap: 4px; margin: 10px 0; }
.lc-slider-row > .lc-slider-head { display: flex; justify-content: space-between; font-weight: 700; }
.lc-slider-row input[type=range] {
  -webkit-appearance: none; appearance: none; width: 100%; height: 10px; border-radius: 5px; margin: 0; cursor: pointer;
  background: rgba(0,0,0,0.4); box-shadow: inset 0 1px 2px rgba(0,0,0,0.6), 0 1px 0 rgba(255,255,255,0.1); border: 1px solid rgba(0,0,0,0.5);
}
.lc-slider-row input[type=range]::-webkit-slider-thumb {
  -webkit-appearance: none; width: 16px; height: 16px; border-radius: 50%; background: radial-gradient(circle at 40% 32%, #fff, #ffe27a 45%, #e0a51c);
  border: 2px solid rgba(50,32,0,0.85); box-shadow: 0 2px 4px rgba(0,0,0,0.5), inset 0 -2px 0 rgba(120,75,0,0.35);
}

/* ---------- RCI demand (bottom-left) ---------- */
.lc-rci { left: 16px; bottom: 16px; width: 124px; padding: 12px 12px 10px; display: flex; flex-direction: column; gap: 8px; }
.lc-rci-title { font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 1.3px; color: var(--lc-muted); text-align: center; }
.lc-rci-bars { display: flex; justify-content: space-between; align-items: flex-end; height: 92px; padding: 0 6px; }
.lc-rci-col { display: flex; flex-direction: column; align-items: center; gap: 5px; height: 100%; justify-content: flex-end; }
.lc-rci-track { width: 18px; height: 72px; border-radius: 5px; background: rgba(0,0,0,0.42); box-shadow: inset 0 1px 3px rgba(0,0,0,0.65), 0 1px 0 rgba(255,255,255,0.1); position: relative; overflow: hidden; border: 1px solid rgba(0,0,0,0.5); }
.lc-rci-fill { position: absolute; left: 0; right: 0; bottom: 0; height: 0%; border-radius: 4px; transition: height 0.4s ease; box-shadow: inset 0 2px 0 rgba(255,255,255,0.4), inset 0 -2px 0 rgba(0,0,0,0.25); }
.lc-rci-col.r .lc-rci-fill { background: linear-gradient(180deg, #8ad989, var(--lc-green)); }
.lc-rci-col.c .lc-rci-fill { background: linear-gradient(180deg, #74b9f2, var(--lc-blue)); }
.lc-rci-col.i .lc-rci-fill { background: linear-gradient(180deg, #ffb46a, var(--lc-orange)); }
.lc-rci-lbl { font-family: var(--lc-display); font-size: 12px; font-weight: 900; padding: 0 5px; border-radius: 4px; background: rgba(0,0,0,0.45); box-shadow: inset 0 1px 0 rgba(255,255,255,0.09); text-shadow: 0 1px 0 rgba(0,0,0,0.6); }
.lc-rci-col.r .lc-rci-lbl { color: #a9eca7; } .lc-rci-col.c .lc-rci-lbl { color: #9ed2ff; } .lc-rci-col.i .lc-rci-lbl { color: #ffcf9e; }

/* ---------- utilities coverage (stacked above RCI, bottom-left) ---------- */
.lc-utilities { left: 16px; bottom: 168px; width: 150px; padding: 10px 12px; display: flex; flex-direction: column; gap: 6px; }
.lc-util-row { display: flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 700; }
.lc-util-lbl { color: var(--lc-muted); flex: 1 1 auto; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lc-util-pct { font-family: var(--lc-display); font-weight: 900; }
/* data-view affordance: rows toggle the views overlay; the eye only shows when that module is loaded */
.lc-util-eye { display: none; width: 12px; height: 12px; flex: none; opacity: 0.5; }
.lc-util-eye svg { display: block; width: 12px; height: 12px; }
.lc-utilities.lc-views-on .lc-util-row { cursor: pointer; margin: -2px -6px; padding: 2px 6px; border-radius: 6px; transition: background 0.12s ease; }
.lc-utilities.lc-views-on .lc-util-row:hover { background: rgba(255, 255, 255, 0.1); }
.lc-utilities.lc-views-on .lc-util-eye { display: block; }
.lc-util-row.on { background: linear-gradient(180deg, rgba(247, 201, 72, 0.3), rgba(247, 201, 72, 0.13)); box-shadow: inset 0 0 0 1px rgba(247, 201, 72, 0.6); }
.lc-util-row.on .lc-util-lbl, .lc-util-row.on .lc-util-pct { color: #ffe27a; }
.lc-util-row.on .lc-util-eye { opacity: 1; color: #ffe27a; }
.lc-view-legend { margin-top: 2px; padding-top: 6px; border-top: 1px solid rgba(255, 255, 255, 0.14); display: flex; flex-direction: column; gap: 4px; }
.lc-view-legend[hidden] { display: none; }
.lc-view-name { font-weight: 800; font-size: 10.5px; letter-spacing: 0.4px; color: #ffe27a; line-height: 1.25; }
.lc-view-chips { display: flex; flex-direction: column; gap: 3px; font-size: 10.5px; font-weight: 700; color: var(--lc-muted); }
.lc-view-chips span { display: flex; align-items: center; gap: 5px; white-space: nowrap; overflow: hidden; }
.lc-view-chips i { width: 9px; height: 9px; border-radius: 2px; border: 1px solid rgba(0, 0, 0, 0.55); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.35); flex: none; }
.lc-view-bar { height: 8px; border-radius: 4px; background: linear-gradient(90deg, #d12a1e, #f2b21a, #1f9e44); box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.5); }
.lc-view-scale { display: flex; justify-content: space-between; font-size: 10px; font-weight: 700; color: var(--lc-muted); }
.lc-view-foot { font-size: 10px; color: var(--lc-muted); opacity: 0.85; white-space: nowrap; }

/* ---------- status line: bottom-centre, directly above the toolbar (never under it) ---------- */
.lc-status { position: absolute; left: 50%; bottom: 126px; transform: translateX(-50%); pointer-events: auto; display: none; align-items: center; gap: 8px; height: 32px; padding: 0 14px 0 10px;
  max-width: min(640px, calc(100vw - 420px)); background: linear-gradient(180deg, rgba(70, 76, 87, 0.95), rgba(34, 39, 47, 0.96)); -webkit-backdrop-filter: blur(12px); backdrop-filter: blur(12px);
  border: 1px solid var(--lc-border); border-radius: 9px; box-shadow: 0 0 0 1px var(--lc-ring), 0 2px 0 rgba(0,0,0,0.4), 0 3px 0 1px var(--lc-ring), 0 6px 16px rgba(0,0,0,0.35), inset 0 1px 0 rgba(255,255,255,0.2);
  font-weight: 700; font-size: 13px; white-space: nowrap; }
.lc-status.open { display: flex; }
.lc-status::before { content: ""; flex: none; width: 9px; height: 9px; border-radius: 50%; background: radial-gradient(circle at 40% 35%, #fff2b0, var(--lc-yellow) 55%, #d69d12); box-shadow: 0 0 8px var(--lc-yellow), 0 0 0 1px rgba(0,0,0,0.5); }
.lc-status > span { overflow: hidden; text-overflow: ellipsis; min-width: 0; }

/* ---------- toolbar (bottom-centre) ---------- */
/* centred in the room between the demand panel (left) and the wider minimap (right), not on the window */
.lc-toolbar { left: calc(50% - 42px); bottom: 16px; transform: translateX(-50%); display: flex; align-items: flex-end; gap: 2px; padding: 8px 8px 8px; }
.lc-group { display: flex; flex-direction: column; align-items: center; gap: 5px; padding: 0 1px; }
.lc-group-lbl { font-size: 12px; font-weight: 800; text-transform: uppercase; letter-spacing: 1.3px; color: var(--lc-muted); }
.lc-group-btns { display: flex; gap: 2px; }
.lc-tool { width: 52px; height: 60px; border-radius: 10px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 3px;
  background: linear-gradient(180deg, rgba(255,255,255,0.1), rgba(255,255,255,0.04)); border: 1px solid rgba(0,0,0,0.35);
  box-shadow: inset 0 1px 0 rgba(255,255,255,0.12), 0 1px 0 rgba(0,0,0,0.3); transition: background 0.12s, transform 0.12s, box-shadow 0.15s, border-color 0.12s; }
.lc-tool svg { width: 28px; height: 28px; filter: drop-shadow(0 1px 1px rgba(0,0,0,0.55)); }
.lc-tool span { font-size: 12px; font-weight: 700; letter-spacing: 0.1px; color: var(--lc-text); text-shadow: 0 1px 0 rgba(0,0,0,0.5); }
.lc-tool:hover { background: linear-gradient(180deg, rgba(255,255,255,0.2), rgba(255,255,255,0.09)); transform: translateY(-2px); border-color: rgba(0,0,0,0.5); }
.lc-tool.on { transform: translateY(-2px); }
.lc-tool.on span { color: #3a2800; text-shadow: 0 1px 0 rgba(255,255,255,0.35); }
.lc-tool.danger.on span { color: #fff; text-shadow: 0 1px 0 rgba(0,0,0,0.35); }
.lc-toolbar .lc-divider { margin: 18px 2px 2px; height: 60px; align-self: flex-end; }

/* ---------- play panel (above the minimap; bottom set from the minimap's height in hud.js) ---------- */
.lc-play { right: 16px; bottom: 300px; padding: 8px 8px 8px; }

/* ---------- minimap (bottom-right) ---------- */
.lc-minimap { right: 16px; bottom: 16px; padding: 10px 10px 8px; display: flex; flex-direction: column; gap: 7px; width: 216px; }
.lc-minimap canvas { width: 194px; height: 194px; border-radius: 7px; display: block; cursor: crosshair; border: 1px solid rgba(0,0,0,0.6);
  box-shadow: inset 0 0 0 1px rgba(255,255,255,0.12), 0 2px 0 rgba(0,0,0,0.35), 0 3px 8px rgba(0,0,0,0.4); }
.lc-minimap-foot { display: flex; justify-content: space-between; align-items: center; font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 1.2px; color: var(--lc-muted); padding: 0 2px; }
.lc-legend { display: grid; grid-template-columns: repeat(3, 1fr); gap: 3px 8px; padding: 0 2px; font-size: 11px; font-weight: 700; color: var(--lc-muted); }
.lc-legend span { display: flex; align-items: center; gap: 5px; white-space: nowrap; }
.lc-legend i { display: inline-block; width: 9px; height: 9px; border-radius: 2px; border: 1px solid rgba(0,0,0,0.55); box-shadow: inset 0 1px 0 rgba(255,255,255,0.35); flex: none; }
.lc-legend i.hatch { background: repeating-linear-gradient(45deg, #146e5a 0 2px, #2a9478 2px 4px) !important; }

/* ---------- tooltip ---------- */
.lc-tooltip { position: absolute; left: 0; top: 0; pointer-events: none; display: none; padding: 6px 10px; border-radius: 7px; font-size: 12px; font-weight: 700; white-space: nowrap;
  background: rgba(16, 20, 27, 0.94); border: 1px solid var(--lc-border); box-shadow: 0 0 0 1px var(--lc-ring), var(--lc-shadow); color: var(--lc-text); z-index: 8; will-change: transform; }
.lc-tooltip.open { display: block; }
.lc-tooltip .lc-key { margin-left: 8px; }

/* ---------- show-ui pill (when HUD hidden) ---------- */
.lc-show-ui { position: absolute; right: 16px; top: 16px; pointer-events: auto; display: none; padding: 7px 12px; border-radius: 9px; font-weight: 800; font-size: 12px; color: #3a2800; }
.lc-hud.lc-hidden .lc-show-ui { display: block; }
.lc-hud.lc-hidden.lc-capture .lc-show-ui { display: none !important; }

/* ======================================================================================================
   Compact layout (.lc-compact): phones, tablets and small windows. hud.setLayout() sets the classes;
   nothing below applies to the desktop layout.
     .lc-phone    — the short side is under 600 px
     .lc-portrait — taller than wide
     .lc-touch    — a touch-first screen (bigger targets, no hover-only hints)
   ====================================================================================================== */
.lc-groupbar, .lc-dock, .lc-menu-btn, .lc-group-play, .lc-tod-row, .lc-touch-help { display: none; }
.lc-hud.lc-touch .lc-touch-help { display: grid; }
.lc-hud.lc-touch h3.lc-touch-help { display: block; }
.lc-hud.lc-touch .lc-keys, .lc-hud.lc-touch .lc-keys-head { display: none; }
.lc-hud.lc-touch .lc-keys.lc-touch-help { display: grid; }
.lc-hud.lc-touch .lc-tool:hover, .lc-hud.lc-touch .lc-groupbtn:hover { transform: none; }

.lc-hud.lc-compact {
  --lc-sa-t: env(safe-area-inset-top, 0px); --lc-sa-b: env(safe-area-inset-bottom, 0px);
  --lc-sa-l: env(safe-area-inset-left, 0px); --lc-sa-r: env(safe-area-inset-right, 0px);
  --lc-t: calc(8px + var(--lc-sa-t));            /* top edge of the top bar */
  --lc-top-h: calc(var(--lc-t) + 62px);           /* first free pixel under the top bar */
  --lc-b: calc(8px + var(--lc-sa-b));            /* bottom edge of the group bar */
  --lc-bar-h: 62px;                               /* group bar height */
  --lc-tray-h: 0px;                               /* tool tray height when open */
  --lc-l: calc(8px + var(--lc-sa-l)); --lc-r: calc(8px + var(--lc-sa-r));
}
.lc-hud.lc-compact.lc-portrait.lc-phone { --lc-top-h: calc(var(--lc-t) + 116px); }
.lc-hud.lc-compact.lc-tray-open { --lc-tray-h: 86px; }
.lc-compact .lc-studs { display: none; }

/* ---- top bar: stats on the left (scrolls sideways if it must), clock / speed / settings / menu on the right ---- */
.lc-compact .lc-top-left { left: var(--lc-l); top: var(--lc-t); height: 54px; padding: 0 8px 0 6px; gap: 2px;
  max-width: calc(100% - var(--lc-l) - var(--lc-r) - 340px); overflow-x: auto; overflow-y: hidden; scrollbar-width: none; touch-action: pan-x; }
.lc-compact .lc-top-left::-webkit-scrollbar { display: none; }
.lc-compact.lc-portrait.lc-phone .lc-top-left { max-width: none; right: var(--lc-r); }
.lc-compact .lc-brand { padding-right: 2px; gap: 6px; flex: none; }
.lc-compact .lc-brand svg { width: 26px; height: 26px; }
.lc-compact .lc-city-name { font-size: 14px; gap: 5px; white-space: nowrap; }
.lc-compact .lc-city-sub { display: none; }
.lc-compact.lc-phone .lc-brand > div:first-child, .lc-compact.lc-phone .lc-city-name { font-size: 0; gap: 0; }
.lc-compact.lc-phone .lc-brand > div:first-child { display: none; }
.lc-compact.lc-phone .lc-city-level { font-size: 10px; }
.lc-compact .lc-top-left > .lc-divider { margin: 8px 2px; }
.lc-compact .lc-stat { height: 44px; padding: 0 6px; gap: 6px; flex: none; }
.lc-compact .lc-stat-ico { width: 26px; height: 26px; border-radius: 7px; }
.lc-compact .lc-stat-ico svg { width: 17px; height: 17px; }
.lc-compact .lc-stat-txt { min-width: 0; }
.lc-compact .lc-stat-label { font-size: 9.5px; letter-spacing: 0.6px; }
.lc-compact .lc-stat-value { font-size: 14px; }
.lc-compact .lc-top-right { right: var(--lc-r); top: var(--lc-t); height: 54px; padding: 0 6px 0 8px; gap: 3px; }
.lc-compact.lc-portrait.lc-phone .lc-top-right { top: calc(var(--lc-t) + 62px); height: 48px; }
.lc-compact .lc-clock { min-width: 0; padding: 0 4px; }
.lc-compact .lc-time { font-size: 17px; }
.lc-compact.lc-phone .lc-weather, .lc-compact.lc-phone .lc-weather + .lc-divider { display: none; }
.lc-compact .lc-weather-txt { display: none; }
.lc-compact .lc-top-right .lc-divider { margin: 8px 2px; }
.lc-compact .lc-menu-btn { display: grid; }
.lc-compact .lc-gear { width: 42px; height: 42px; }
.lc-touch .lc-speed button { width: 38px; height: 36px; }

/* ---- settings popover hangs under the top bar; the time-of-day slider lives in it ---- */
.lc-compact .lc-settings { right: var(--lc-r); top: calc(var(--lc-top-h) + 4px); width: min(300px, calc(100% - var(--lc-l) - var(--lc-r)));
  max-height: calc(100% - var(--lc-top-h) - var(--lc-b) - 12px); overflow-y: auto; touch-action: pan-y; z-index: 7; }
.lc-compact .lc-caret { display: none; }
.lc-compact .lc-tod-row { display: flex; }
.lc-compact .lc-tod-row .lc-tod { padding: 0; }
.lc-compact .lc-tod-row input[type=range] { width: 140px; }
.lc-touch .lc-switch { width: 50px; height: 28px; border-radius: 14px; }
.lc-touch .lc-switch::after { width: 22px; height: 22px; }
.lc-touch .lc-switch.on::after { transform: translateX(22px); }
.lc-touch .lc-seg button { padding: 8px 14px; }

/* ---- bottom: group bar, and the chosen group's tools in a tray just above it ---- */
.lc-compact .lc-groupbar { display: flex; left: var(--lc-l); right: var(--lc-r); bottom: var(--lc-b); height: var(--lc-bar-h);
  max-width: 600px; margin: 0 auto; padding: 5px; gap: 3px; align-items: stretch; }
.lc-groupbtn { flex: 1 1 0; min-width: 0; border-radius: 10px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px;
  color: var(--lc-text); border: 1px solid transparent; transition: background 0.12s; }
.lc-groupbtn svg { width: 26px; height: 26px; filter: drop-shadow(0 1px 1px rgba(0,0,0,0.55)); }
.lc-groupbtn span { font-size: 10.5px; font-weight: 800; letter-spacing: 0.1px; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--lc-muted); }
.lc-groupbtn.open { background: linear-gradient(180deg, rgba(255,255,255,0.2), rgba(255,255,255,0.08)); border-color: rgba(0,0,0,0.45);
  box-shadow: inset 0 1px 0 rgba(255,255,255,0.18); }
.lc-groupbtn.open span { color: var(--lc-text); }
.lc-groupbtn.on span { color: #ffe27a; }
.lc-groupbtn.on::after { content: ""; display: block; width: 14px; height: 3px; border-radius: 2px; margin-top: 1px; background: var(--lc-yellow); }
.lc-compact.lc-phone .lc-groupbtn span { font-size: 9.5px; }
.lc-compact.lc-phone .lc-groupbtn svg { width: 24px; height: 24px; }
.lc-compact .lc-toolbar { display: none; left: var(--lc-l); right: var(--lc-r); bottom: calc(var(--lc-b) + var(--lc-bar-h) + 8px); transform: none;
  width: fit-content; max-width: calc(100% - var(--lc-l) - var(--lc-r)); margin: 0 auto; padding: 6px; overflow-x: auto; overflow-y: hidden;
  scrollbar-width: none; touch-action: pan-x; }
.lc-compact .lc-toolbar::-webkit-scrollbar { display: none; }
.lc-compact.lc-tray-open .lc-toolbar { display: flex; }
.lc-compact .lc-toolbar > .lc-divider, .lc-compact .lc-toolbar .lc-group-lbl { display: none; }
.lc-compact .lc-toolbar .lc-group { display: none; flex: none; }
.lc-compact .lc-toolbar .lc-group.lc-open { display: flex; }
.lc-compact .lc-tool { flex: none; width: 58px; height: 64px; }
.lc-compact .lc-tool span { font-size: 11px; max-width: 54px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lc-compact .lc-tool.on { transform: none; }
.lc-compact .lc-play { display: none; }

/* ---- status line sits above the tray / group bar ---- */
.lc-compact .lc-status { bottom: calc(var(--lc-b) + var(--lc-bar-h) + var(--lc-tray-h) + 10px); max-width: calc(100% - var(--lc-l) - var(--lc-r));
  height: auto; min-height: 30px; padding: 5px 12px 5px 10px; white-space: normal; font-size: 12px; line-height: 1.3; }
.lc-compact .lc-status > span { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }

/* ---- dock (right edge, under the top bar): map / coverage / demand, one panel at a time beside it ---- */
.lc-compact .lc-dock { display: flex; flex-direction: column; gap: 4px; right: var(--lc-r); top: calc(var(--lc-top-h) + 4px); padding: 5px; }
.lc-dockbtn { width: 46px; height: 48px; border-radius: 9px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1px; color: var(--lc-muted);
  border: 1px solid transparent; }
.lc-dockbtn svg { width: 22px; height: 22px; }
.lc-dockbtn span { font-size: 8.5px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.3px; }
.lc-dockbtn.on { color: #3a2800; background: linear-gradient(180deg, #ffe37a 0%, #f9cf4f 46%, #e9b224 54%, #f0bd33 100%); border-color: rgba(70, 45, 0, 0.75); }
.lc-compact .lc-minimap, .lc-compact .lc-utilities, .lc-compact .lc-rci { display: none; right: calc(var(--lc-r) + 66px); left: auto; bottom: auto; top: calc(var(--lc-top-h) + 4px); }
.lc-compact.lc-show-map .lc-minimap, .lc-compact.lc-show-coverage .lc-utilities, .lc-compact.lc-show-demand .lc-rci { display: flex; }
.lc-compact .lc-utilities { width: 170px; max-height: calc(100% - var(--lc-top-h) - var(--lc-b) - var(--lc-bar-h) - 24px); overflow-y: auto; touch-action: pan-y; }
.lc-touch .lc-utilities.lc-views-on .lc-util-row { min-height: 30px; }
.lc-compact.lc-phone .lc-minimap { width: 186px; padding: 8px 8px 6px; }
.lc-compact.lc-phone .lc-minimap canvas { width: 168px; height: 168px; }
.lc-compact.lc-phone .lc-legend { font-size: 10px; gap: 2px 5px; }
.lc-compact.lc-phone:not(.lc-portrait) .lc-legend { display: none; }

/* ---- inspect card: a sheet above the group bar on phones, a card on the left on tablets ---- */
.lc-hud.lc-compact { --lc-card-w: min(320px, calc(100% - var(--lc-l) - var(--lc-r) - 66px)); }
.lc-hud.lc-compact.lc-phone:not(.lc-portrait) { --lc-card-w: min(300px, 40%); }
.lc-compact .lc-info { right: auto; left: var(--lc-l); top: calc(var(--lc-top-h) + 4px); width: var(--lc-card-w);
  max-height: calc(100% - var(--lc-top-h) - var(--lc-b) - var(--lc-bar-h) - var(--lc-tray-h) - 24px); z-index: 4; }
.lc-compact.lc-phone .lc-info { top: auto; left: var(--lc-l); right: var(--lc-r); width: auto; max-width: 560px; margin: 0 auto;
  bottom: calc(var(--lc-b) + var(--lc-bar-h) + var(--lc-tray-h) + 10px); max-height: min(46%, calc(100% - var(--lc-top-h) - var(--lc-b) - var(--lc-bar-h) - var(--lc-tray-h) - 24px)); }
/* a tool hint on screen: lift the sheet above it */
.lc-compact.lc-phone.lc-portrait:has(.lc-status.open) .lc-info { bottom: calc(var(--lc-b) + var(--lc-bar-h) + var(--lc-tray-h) + 52px); }
.lc-compact.lc-phone:not(.lc-portrait) .lc-info { left: var(--lc-l); right: auto; width: var(--lc-card-w); margin: 0; top: calc(var(--lc-top-h) + 4px); bottom: auto;
  max-height: calc(100% - var(--lc-top-h) - 4px - var(--lc-b) - var(--lc-bar-h) - 10px); }
.lc-compact.lc-phone:not(.lc-portrait) .lc-info-body .lc-swatch { display: none; }
/* phone landscape: with the card open, the tray and the tool hint move into the space right of it */
.lc-compact.lc-phone:not(.lc-portrait):has(.lc-info.open) .lc-toolbar { left: calc(var(--lc-l) + var(--lc-card-w) + 8px); margin: 0;
  max-width: calc(100% - var(--lc-l) - var(--lc-card-w) - 8px - var(--lc-r) - 74px); }
.lc-compact.lc-phone:not(.lc-portrait):has(.lc-info.open) .lc-status { left: calc(var(--lc-l) + var(--lc-card-w) + 8px); transform: none; }
.lc-compact .lc-info-body { touch-action: pan-y; }
.lc-touch .lc-close { width: 36px; height: 36px; }

/* ---- toasts, modals ---- */
/* toasts sit left of the dock on phones, centred on tablets; long text wraps to two lines instead of running off */
.lc-compact .lc-toasts { top: calc(var(--lc-top-h) + 4px); width: min(360px, calc(100% - var(--lc-l) - var(--lc-r) - 66px)); }
.lc-compact.lc-phone .lc-toasts { left: var(--lc-l); transform: none; }
.lc-compact.lc-phone:not(.lc-portrait) .lc-toasts { left: 50%; transform: translateX(-50%); width: min(360px, 44%); }
/* card on the left (tablets, phone landscape): alerts start right of it so the card never hides them */
.lc-compact:not(.lc-portrait.lc-phone):has(.lc-info.open) .lc-toasts { left: calc(var(--lc-l) + var(--lc-card-w) + 8px); transform: none;
  width: min(360px, calc(100% - var(--lc-l) - var(--lc-card-w) - 8px - var(--lc-r) - 74px)); }
.lc-compact .lc-toast { width: 100%; height: auto; min-height: 36px; padding: 5px 12px 5px 6px; font-size: 12px; }
.lc-compact .lc-toast > div:last-child { white-space: normal; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
.lc-compact .lc-modal { width: min(380px, calc(100% - 16px)); max-height: calc(100% - var(--lc-sa-t) - var(--lc-sa-b) - 24px); }
.lc-compact .lc-modal .lc-info-body { touch-action: pan-y; }
.lc-compact .lc-stats-chart { max-width: 100%; height: auto; }
.lc-compact .lc-show-ui { top: var(--lc-t); right: var(--lc-r); padding: 10px 14px; }
`;
