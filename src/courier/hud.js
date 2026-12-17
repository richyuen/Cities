// courier/hud — the courier mode's DOM overlay: the shift panel (drop, clock, pay), a crosshair, the drop marker
// (on screen, or pinned to the edge with an arrow when it is behind you), short toasts, the key help, and the
// pause and end-of-shift cards. Styled with the game's --lc-* variables. Owns no game state.

const CSS = `
.cc-root { --lc-bg: rgba(20, 25, 33, 0.88); --lc-yellow: #F7C948;
  --lc-display: "Arial Rounded MT Bold", "Segoe UI Black", "Arial Black", "Segoe UI", system-ui, sans-serif;
  position: fixed; inset: 0; pointer-events: none; z-index: 30; font-family: system-ui, sans-serif; color: #f5f7fa; }
.cc-root[hidden] { display: none; }
body.cc-active .lc-show-ui { display: none !important; }
.cc-panel { position: absolute; top: 14px; left: 50%; transform: translateX(-50%); display: flex; gap: 18px; align-items: center;
  padding: 8px 18px; border-radius: 14px; background: var(--lc-bg, rgba(24,28,36,.82)); box-shadow: 0 4px 0 rgba(0,0,0,.25); }
.cc-stat { display: flex; flex-direction: column; align-items: center; min-width: 64px; }
.cc-stat b { font: 800 26px/1 var(--lc-display, system-ui); letter-spacing: .5px; font-variant-numeric: tabular-nums; }
.cc-stat span { font-size: 11px; text-transform: uppercase; letter-spacing: 1px; opacity: .7; margin-top: 3px; }
.cc-clock b { color: var(--lc-yellow, #F7C948); font-size: 34px; }
.cc-clock.late b { color: #ff6b5e; }
.cc-clock.low b { animation: cc-pulse .5s infinite alternate; }
@keyframes cc-pulse { to { transform: scale(1.12); } }
.cc-cross { position: absolute; left: 50%; top: 50%; width: 22px; height: 22px; margin: -11px 0 0 -11px; opacity: .85; }
.cc-cross::before, .cc-cross::after { content: ''; position: absolute; background: #fff; box-shadow: 0 0 2px #000; }
.cc-cross::before { left: 10px; top: 2px; width: 2px; height: 18px; }
.cc-cross::after { top: 10px; left: 2px; height: 2px; width: 18px; }
.cc-cross.hook::before, .cc-cross.hook::after { background: #7be07a; }
.cc-mark { position: absolute; left: 0; top: 0; transform: translate(-50%, -100%); display: flex; flex-direction: column; align-items: center;
  font: 800 15px/1 var(--lc-display, system-ui); text-shadow: 0 2px 0 rgba(0,0,0,.55); white-space: nowrap; }
.cc-mark i { width: 18px; height: 18px; margin-top: 4px; background: var(--lc-yellow, #F7C948); border: 2px solid #1a1e25;
  clip-path: polygon(50% 100%, 0 0, 100% 0); }
.cc-mark.edge i { clip-path: polygon(100% 50%, 0 0, 0 100%); margin: 0; }
.cc-mark.late i { background: #ff6b5e; }
.cc-toast { position: absolute; left: 50%; top: 28%; transform: translateX(-50%); font: 800 34px/1 var(--lc-display, system-ui);
  color: var(--lc-yellow, #F7C948); text-shadow: 0 3px 0 #1a1e25; transition: opacity .4s, transform .4s; opacity: 0; }
.cc-toast.show { opacity: 1; transform: translate(-50%, -8px); }
.cc-toast.bad { color: #ff6b5e; }
.cc-keys { position: absolute; left: 16px; bottom: 16px; padding: 10px 14px; border-radius: 12px; background: var(--lc-bg, rgba(24,28,36,.82));
  font-size: 13px; line-height: 1.7; transition: opacity 1s; }
.cc-keys kbd { display: inline-block; min-width: 18px; padding: 0 5px; margin-right: 6px; border-radius: 4px; background: rgba(255,255,255,.16);
  font: 700 12px/18px system-ui; text-align: center; }
.cc-keys.fade { opacity: 0; }
.cc-card { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); pointer-events: auto; min-width: 300px; text-align: center;
  padding: 22px 28px; border-radius: 18px; background: var(--lc-bg, rgba(24,28,36,.92)); box-shadow: 0 6px 0 rgba(0,0,0,.3); }
.cc-card h2 { margin: 0 0 6px; font: 800 28px/1.1 var(--lc-display, system-ui); color: var(--lc-yellow, #F7C948); }
.cc-card p { margin: 6px 0; font-size: 15px; opacity: .9; }
.cc-card .cc-stars { font-size: 34px; letter-spacing: 6px; color: var(--lc-yellow, #F7C948); margin: 8px 0; }
.cc-card .cc-stars s { text-decoration: none; opacity: .25; }
.cc-card .cc-btns { display: flex; gap: 10px; justify-content: center; margin-top: 16px; }
.cc-card button { pointer-events: auto; cursor: pointer; border: 0; border-radius: 10px; padding: 10px 18px; font: 800 15px/1 var(--lc-display, system-ui);
  background: rgba(255,255,255,.14); color: #fff; box-shadow: 0 3px 0 rgba(0,0,0,.3); }
.cc-card button.primary { background: var(--lc-yellow, #F7C948); color: #1a1e25; }
.cc-card button:hover { filter: brightness(1.1); }
/* touch controls (phones, tablets) */
.cc-touch { display: none; }
.cc-root.touch .cc-touch { display: block; }
.cc-root.touch .cc-keys { bottom: auto; top: calc(86px + env(safe-area-inset-top, 0px)); left: 50%; transform: translateX(-50%); text-align: center; white-space: normal; width: max-content; max-width: calc(100% - 32px); font-size: 12px; }
.cc-root.touch .cc-panel { top: calc(8px + env(safe-area-inset-top, 0px)); gap: 12px; padding: 6px 14px; }
.cc-root.touch .cc-stat b { font-size: 20px; } .cc-root.touch .cc-clock b { font-size: 26px; }
.cc-btn { position: absolute; pointer-events: auto; display: grid; place-items: center; border-radius: 50%; touch-action: none; user-select: none; -webkit-user-select: none;
  background: rgba(24, 28, 36, 0.62); border: 2px solid rgba(255, 255, 255, 0.28); color: #fff; font: 800 13px/1 var(--lc-display, system-ui); text-shadow: 0 1px 0 #000;
  -webkit-tap-highlight-color: transparent; }
.cc-btn.down { background: rgba(247, 201, 72, 0.85); color: #1a1e25; text-shadow: none; border-color: #fff; }
.cc-btn.swing { width: 92px; height: 92px; right: calc(22px + env(safe-area-inset-right, 0px)); bottom: calc(34px + env(safe-area-inset-bottom, 0px)); font-size: 15px; }
.cc-btn.jump { width: 72px; height: 72px; right: calc(126px + env(safe-area-inset-right, 0px)); bottom: calc(22px + env(safe-area-inset-bottom, 0px)); }
.cc-btn.reel { width: 60px; height: 60px; right: calc(40px + env(safe-area-inset-right, 0px)); bottom: calc(140px + env(safe-area-inset-bottom, 0px)); font-size: 12px; }
.cc-btn.roof { width: 52px; height: 52px; right: calc(124px + env(safe-area-inset-right, 0px)); bottom: calc(112px + env(safe-area-inset-bottom, 0px)); font-size: 11px; }
.cc-btn.pause { width: 48px; height: 48px; left: calc(14px + env(safe-area-inset-left, 0px)); top: calc(10px + env(safe-area-inset-top, 0px)); border-radius: 12px; font-size: 18px; letter-spacing: -2px; }
.cc-stick { position: absolute; left: 0; top: 0; width: 120px; height: 120px; margin: -60px 0 0 -60px; border-radius: 50%; display: none;
  background: rgba(24, 28, 36, 0.35); border: 2px solid rgba(255, 255, 255, 0.3); }
.cc-stick i { position: absolute; left: 50%; top: 50%; width: 54px; height: 54px; margin: -27px 0 0 -27px; border-radius: 50%; background: rgba(255, 255, 255, 0.55); }
.cc-stick-hint { position: absolute; left: calc(26px + env(safe-area-inset-left, 0px)); bottom: calc(30px + env(safe-area-inset-bottom, 0px)); width: 110px; height: 110px; border-radius: 50%;
  border: 2px dashed rgba(255, 255, 255, 0.28); display: grid; place-items: center; font: 800 12px/1.2 system-ui; text-align: center; color: rgba(255,255,255,0.7); }
.cc-root.sticking .cc-stick-hint { display: none; }
`;

const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
const fmtTime = (s) => { s = Math.max(0, Math.ceil(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

export class CourierHud {
  constructor() {
    if (!document.getElementById('cc-style')) {
      const st = document.createElement('style');
      st.id = 'cc-style';
      st.textContent = CSS;
      document.head.append(st);
    }
    this.root = el('div', 'cc-root');
    this.root.hidden = true;
    this.panel = el('div', 'cc-panel');
    this.drop = el('div', 'cc-stat', '<b>1/6</b><span>Drop</span>');
    this.clock = el('div', 'cc-stat cc-clock', '<b>0:00</b><span>Time left</span>');
    this.pay = el('div', 'cc-stat', '<b>$0</b><span>Earned</span>');
    this.panel.append(this.drop, this.clock, this.pay);
    this.cross = el('div', 'cc-cross');
    this.mark = el('div', 'cc-mark', '<span>0 m</span><i></i>');
    this.toastEl = el('div', 'cc-toast');
    this.keys = el('div', 'cc-keys', [
      ['W A S D', 'Run (into a wall to run up it)'], ['Mouse', 'Look'], ['Space', 'Jump, jump off a wall'],
      ['Click / E', 'Hold to swing (aim at a roof edge to zip up)'], ['Shift', 'Reel the line in'],
      ['R', 'Back to last roof'], ['Esc', 'Pause'],
    ].map(([k, v]) => `<div><kbd>${k}</kbd>${v}</div>`).join(''));
    this.card = el('div', 'cc-card');
    this.card.hidden = true;
    // touch controls: shown only on touch screens (setTouch); courier/index.js reads presses by their data-cc name
    this.touch = el('div', 'cc-touch');
    const btn = (name, label) => { const b = el('div', `cc-btn ${name}`, label); b.dataset.cc = name; return b; };
    this.stick = el('div', 'cc-stick', '<i></i>');
    this.touch.append(el('div', 'cc-stick-hint', 'Run<br>here'), this.stick,
      btn('swing', 'Swing'), btn('jump', 'Jump'), btn('reel', 'Reel'), btn('roof', 'Roof'), btn('pause', '| |'));
    this.keysTouch = el('div', 'cc-keys', 'Left thumb runs &middot; drag on the right to look &middot; hold Swing while aiming at a roof edge');
    this.keysDesk = this.keys;
    this.root.append(this.panel, this.cross, this.mark, this.toastEl, this.touch, this.keys, this.card);
    document.body.append(this.root);
    this._toastT = 0;
    this._keysT = 0;
  }

  show(on) {
    this.root.hidden = !on;
    document.body.classList.toggle('cc-active', !!on);
    if (on) { this.keys.classList.remove('fade'); this._keysT = 9; }
  }

  /** Touch screens: show the joystick and buttons and the touch help line in place of the key list. */
  setTouch(on) {
    this.root.classList.toggle('touch', !!on);
    const want = on ? this.keysTouch : this.keysDesk;
    if (this.keys !== want) { this.keys.replaceWith(want); this.keys = want; }
  }

  /** Joystick at client (x, y) with the knob pushed (dx, dy) px, or null to hide it. */
  setStick(x, y, dx = 0, dy = 0) {
    if (x == null) { this.stick.style.display = 'none'; this.root.classList.remove('sticking'); return; }
    this.stick.style.display = 'block';
    this.root.classList.add('sticking');
    this.stick.style.transform = `translate(${x}px, ${y}px)`;
    this.stick.firstChild.style.transform = `translate(${dx}px, ${dy}px)`;
  }

  contains(node) { return !!node && this.card.contains(node); }

  setShift(shift) {
    this.drop.firstChild.textContent = `${Math.min(shift.index + 1, shift.total)}/${shift.total}`;
    const t = shift.target ? shift.timeLeft : 0;
    this.clock.firstChild.textContent = !shift.target ? '–' : t <= 0 ? 'LATE' : fmtTime(t);
    this.clock.classList.toggle('late', !!shift.target && t <= 0);
    this.clock.classList.toggle('low', !!shift.target && t > 0 && t < 6);
    this.pay.firstChild.textContent = `$${shift.pay}`;
  }

  setHook(ok) { this.cross.classList.toggle('hook', !!ok); }

  /** Place the drop marker: `s` = { x, y, onScreen, angle } in CSS pixels, or null to hide. */
  setMarker(s, dist, late) {
    if (!s) { this.mark.style.display = 'none'; return; }
    this.mark.style.display = '';
    this.mark.firstChild.textContent = `${Math.round(dist)} m`;
    this.mark.classList.toggle('edge', !s.onScreen);
    this.mark.classList.toggle('late', !!late);
    const arrow = this.mark.lastChild;
    arrow.style.transform = s.onScreen ? '' : `rotate(${s.angle}rad)`;
    this.mark.style.transform = s.onScreen ? `translate(${s.x}px, ${s.y}px) translate(-50%, -100%)` : `translate(${s.x}px, ${s.y}px) translate(-50%, -50%)`;
  }

  toast(text, bad = false) {
    this.toastEl.textContent = text;
    this.toastEl.classList.toggle('bad', bad);
    this.toastEl.classList.add('show');
    this._toastT = 1.6;
  }

  update(dt) {
    if (this._toastT > 0 && (this._toastT -= dt) <= 0) this.toastEl.classList.remove('show');
    if (this._keysT > 0 && (this._keysT -= dt) <= 0) this.keys.classList.add('fade');
  }

  /** A centred card: { title, lines: [html], stars?, buttons: [[label, fn, primary?]] }, or null to close. */
  setCard(c) {
    if (!c) { this.card.hidden = true; this.card.innerHTML = ''; this.cross.style.display = ''; return; }
    this.card.innerHTML = '';
    this.card.append(el('h2', '', c.title));
    if (c.stars != null) this.card.append(el('div', 'cc-stars', '★'.repeat(c.stars) + '<s>' + '★'.repeat(3 - c.stars) + '</s>'));
    for (const l of c.lines || []) this.card.append(el('p', '', l));
    const btns = el('div', 'cc-btns');
    for (const [label, fn, primary] of c.buttons || []) {
      const b = el('button', primary ? 'primary' : '', label);
      b.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
      btns.append(b);
    }
    this.card.append(btns);
    this.card.hidden = false;
    this.cross.style.display = 'none';
  }

  dispose() { this.root.remove(); }
}
