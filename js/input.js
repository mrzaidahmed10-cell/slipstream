// Unified input: keyboard, gamepad, on-screen touch controls. Produces { steer, throttle, brake, drift, item, reset, look }.
import { clamp, damp } from './core/util.js';

export class Input {
  constructor() {
    this.keys = new Set();
    this.touch = { left: false, right: false, brake: false, drift: false, item: false, gas: false, jump: false, up: false, dn: false };
    this.wheelAngle = 0; this.wheelMax = 1.9; this.wheelHeld = false; this.gasV = 0; this.brakeV = 0; this.onscreen = false; this.scheme = 'buttons';
    this.state = { steer: 0, throttle: 0, brake: 0, drift: false, item: false, reset: false, look: false, jump: false, gearUp: false, gearDn: false, manual: false };
    this.device = 'keyboard';
    this.listeners = {};
    this.kbSteer = 0; this.btnSteer = 0; this.autoGas = false;
    this.padPrev = {};
    this.enabled = true; this.manual = false; this.padGear = { up: false, dn: false };
    this.touchAutoGas = true;
    const norm = (e) => e.code;
    addEventListener('keydown', (e) => {
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code) && !(e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName))) e.preventDefault();
      if (e.repeat) return;
      this.keys.add(norm(e)); this.device = 'keyboard';
      this.emit('key', e.code);
      if (e.code === 'Escape' || e.code === 'KeyP') this.emit('pause');
      if (e.code === 'KeyR') { this.resetFlag = true; this.emit('reset'); }
    });
    addEventListener('keyup', (e) => this.keys.delete(norm(e)));
    addEventListener('blur', () => this.keys.clear());
    this.bindTouch();
    this.rumbleOn = true; this.navT = 0; this.navHeld = {}; this.navLast = 0;
    addEventListener('gamepadconnected', (e) => { this.device = 'gamepad'; this.emit('padconnect', e.gamepad.id || 'Controller'); });
    addEventListener('gamepaddisconnected', () => { if (!this.pad()) this.device = 'keyboard'; this.emit('paddisconnect'); });
    addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') { document.body.classList.remove('using-pad'); } }, { passive: true });
    const loop = (t) => { const dt = Math.min(0.1, (t - this.navLast) / 1000 || 0.016); this.navLast = t; try { this.navPoll(dt); } catch {} requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
  }
  on(ev, fn) { (this.listeners[ev] ||= []).push(fn); return () => (this.listeners[ev] = this.listeners[ev].filter((f) => f !== fn)); }
  emit(ev, ...a) { (this.listeners[ev] || []).forEach((f) => f(...a)); }

  // On-screen controls (pointer events, so they work with touch and mouse): buttons, pedals and a steering wheel.
  bindTouch() {
    const map = { 'tc-left': 'left', 'tc-right': 'right', 'tc-brake': 'brake', 'tc-drift': 'drift', 'tc-item': 'item', 'tc-gas': 'gas', 'tc-jump': 'jump', 'tc-up': 'up', 'tc-dn': 'dn' };
    const set = (k, v, pt) => { this.touch[k] = v; if (pt === 'touch' && v) this.device = 'touch'; if (v && k === 'item') this.emit('touch-item'); };
    document.addEventListener('pointerdown', (e) => {
      const el = e.target.closest && e.target.closest('[data-tc]'); if (!el) return;
      e.preventDefault(); try { el.setPointerCapture(e.pointerId); } catch {}
      el.classList.add('down'); set(map[el.id], true, e.pointerType);
      const up = () => { el.classList.remove('down'); set(map[el.id], false); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); el.removeEventListener('lostpointercapture', up); };
      el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up); el.addEventListener('lostpointercapture', up);
    }, { passive: false });
    // steering wheel: drag around the hub; springs back to centre on release
    const wheel = document.getElementById('tc-wheel'); this.wheelEl = wheel;
    if (wheel) {
      let id = null, last = 0;
      const ang = (e) => { const r = wheel.getBoundingClientRect(); return Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2)); };
      wheel.addEventListener('pointerdown', (e) => { e.preventDefault(); id = e.pointerId; wheel.setPointerCapture(id); last = ang(e); this.wheelHeld = true; if (e.pointerType === 'touch') this.device = 'touch'; }, { passive: false });
      wheel.addEventListener('pointermove', (e) => {
        if (e.pointerId !== id) return;
        const a = ang(e); let d = a - last; if (d > Math.PI) d -= 2 * Math.PI; if (d < -Math.PI) d += 2 * Math.PI; last = a;
        this.wheelAngle = clamp(this.wheelAngle + d, -this.wheelMax * 1.15, this.wheelMax * 1.15);
      });
      const end = (e) => { if (e.pointerId === id) { id = null; this.wheelHeld = false; } };
      wheel.addEventListener('pointerup', end); wheel.addEventListener('pointercancel', end); wheel.addEventListener('lostpointercapture', end);
    }
  }

  pad() {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const p of pads) if (p && p.connected) return p;
    return null;
  }

  poll(dt) {
    const k = this.keys, s = this.state;
    let steerT = (k.has('ArrowRight') || k.has('KeyD') ? 1 : 0) - (k.has('ArrowLeft') || k.has('KeyA') ? 1 : 0);
    let thr = k.has('ArrowUp') || k.has('KeyW') ? 1 : 0;
    let brk = k.has('ArrowDown') || k.has('KeyS') ? 1 : 0;
    let drift = k.has('Space');
    let item = k.has('KeyE') || k.has('ShiftLeft') || k.has('ShiftRight') || k.has('KeyF') || k.has('Enter') && false;
    let look = k.has('KeyC') || k.has('KeyB');
    let jump = k.has('KeyJ') || k.has('KeyN');
    let gUp = k.has('KeyX') || k.has('BracketRight'), gDn = k.has('KeyZ') || k.has('KeyQ') || k.has('BracketLeft');
    // keyboard steering ramps for finer control
    const rate = steerT === 0 ? 11 : 5.2;
    this.kbSteer += (steerT - this.kbSteer) * damp(rate, dt);
    let steer = Math.abs(this.kbSteer) < 0.01 ? 0 : this.kbSteer;
    if (k.has('ArrowUp') || k.has('ArrowDown') || k.has('ArrowLeft') || k.has('ArrowRight') || k.has('KeyW') || k.has('KeyA') || k.has('KeyS') || k.has('KeyD')) this.device = 'keyboard';

    // gamepad (Xbox / standard mapping): left stick steers, RT gas, LT brake, RB drift, Y item, LB jump, View respawn
    const p = this.pad();
    if (p) {
      const rs = this.stick(p, 0, 1), gs = rs.x;
      const rt = p.buttons[7] ? p.buttons[7].value : 0, lt = p.buttons[6] ? p.buttons[6].value : 0;
      const a = p.buttons[0]?.pressed, b = p.buttons[1]?.pressed, x = p.buttons[2]?.pressed, y = p.buttons[3]?.pressed;
      const lb = p.buttons[4]?.pressed, rb = p.buttons[5]?.pressed;
      const dl = p.buttons[14]?.pressed, dr = p.buttons[15]?.pressed;
      const any = Math.abs(gs) > 0.25 || rt > 0.2 || lt > 0.2 || a || b || x || y || lb || rb || dl || dr;
      if (any) this.device = 'gamepad';
      if (this.device === 'gamepad') {
        steer = clamp(gs + (dr ? 1 : 0) - (dl ? 1 : 0), -1, 1);
        thr = Math.max(rt, a ? 1 : 0); brk = Math.max(lt, b ? 1 : 0);
        drift = !!(rb || x); item = !!y; jump = !!lb; gUp = !!p.buttons[12]?.pressed; gDn = !!p.buttons[13]?.pressed; look = !!(p.buttons[10]?.pressed || p.buttons[11]?.pressed);
        const edge = (n, i) => { const v = !!p.buttons[i]?.pressed, r = v && !this.padPrev[n]; this.padPrev[n] = v; return r; };
        if (edge('start', 9)) this.emit('pause');
        if (edge('back', 8)) { this.resetFlag = true; this.emit('reset'); }
      }
    }

    // on-screen controls (touch, or mouse when shown on desktop). Combined with keyboard/pad: the stronger input wins.
    if (this.onscreen) {
      const t = this.touch;
      this.gasV += ((t.gas ? 1 : 0) - this.gasV) * damp(t.gas ? 8 : 16, dt);
      this.brakeV += ((t.brake ? 1 : 0) - this.brakeV) * damp(t.brake ? 9 : 16, dt);
      let ts;
      if (this.scheme === 'wheel') {
        if (!this.wheelHeld) this.wheelAngle *= Math.exp(-9 * dt);
        if (Math.abs(this.wheelAngle) < 0.004) this.wheelAngle = 0;
        ts = clamp(this.wheelAngle / this.wheelMax, -1, 1);
        // progressive response around centre for fine control
        ts = Math.sign(ts) * Math.pow(Math.abs(ts), 1.25);
        if (this.wheelEl) this.wheelEl.style.transform = `rotate(${(this.wheelAngle * 180 / Math.PI).toFixed(1)}deg)`;
      } else {
        const tgt = (t.right ? 1 : 0) - (t.left ? 1 : 0);
        this.btnSteer += (tgt - this.btnSteer) * damp(tgt ? 6.5 : 13, dt); ts = Math.abs(this.btnSteer) < 0.01 ? 0 : this.btnSteer;
      }
      if (Math.abs(ts) > Math.abs(steer)) steer = ts;
      thr = Math.max(thr, this.gasV);
      if (this.autoGas && this.device === 'touch' && !t.brake) thr = Math.max(thr, 1);
      brk = Math.max(brk, this.brakeV);
      drift = drift || t.drift; item = item || t.item; jump = jump || t.jump; gUp = gUp || t.up; gDn = gDn || t.dn;
      const g = document.getElementById('tc-gas'), b = document.getElementById('tc-brake');
      if (g) g.style.setProperty('--p', this.gasV.toFixed(2)); if (b) b.style.setProperty('--p', this.brakeV.toFixed(2));
    }

    s.steer = Math.sign(steer) * Math.pow(Math.min(1, Math.abs(steer)), 1.35); s.throttle = thr; s.brake = brk; s.drift = !!drift; s.item = !!item; s.look = !!look; s.jump = !!jump; s.gearUp = !!gUp; s.gearDn = !!gDn; s.manual = !!this.manual;
    s.reset = !!this.resetFlag; this.resetFlag = false;
    return s;
  }


  // Radial dead zone with a rescaled, slightly progressive response, so small stick movements make small corrections.
  stick(p, ix, iy, dz = 0.16) {
    const x = p.axes[ix] || 0, y = p.axes[iy] || 0, m = Math.hypot(x, y);
    if (m < dz) return { x: 0, y: 0 };
    const k = Math.min(1, (m - dz) / (1 - dz)) / m; return { x: x * k, y: y * k };
  }
  rumble(strong = 0.5, weak = 0.5, ms = 200) {
    if (!this.rumbleOn || this.device !== 'gamepad') return;
    const p = this.pad(), a = p && (p.vibrationActuator || (p.hapticActuators && p.hapticActuators[0])); if (!a) return;
    try { if (a.playEffect) a.playEffect('dual-rumble', { startDelay: 0, duration: ms, strongMagnitude: clamp(strong, 0, 1), weakMagnitude: clamp(weak, 0, 1) }); else if (a.pulse) a.pulse(clamp(strong, 0, 1), ms); } catch {}
  }

  // Menu navigation with the controller: D-pad / left stick moves focus, A selects, B goes back, LB/RB switch tabs.
  navPoll(dt) {
    const p = this.pad(); if (!p) return;
    const root = document.getElementById('ui'); if (!root || !root.children.length) { this.navHeld = {}; this.navHadUI = false; return; }
    if (!this.navHadUI) { this.navHadUI = true; this.navHeld = { a: 1, b: 1, lb: 1, rb: 1 }; }   // buttons held while a screen opens (e.g. gas at the finish) don't trigger it
    const btn = (i) => !!p.buttons[i]?.pressed, st = this.stick(p, 0, 1, 0.5);
    const held = { up: btn(12) || st.y < -0.5, dn: btn(13) || st.y > 0.5, lf: btn(14) || st.x < -0.5, rt: btn(15) || st.x > 0.5, a: btn(0), b: btn(1), lb: btn(4), rb: btn(5) };
    const fire = (k) => { const h = this.navHeld[k]; if (!held[k]) { this.navHeld[k] = 0; return false; } if (h === undefined || h === 0) { this.navHeld[k] = -0.32; return true; } this.navHeld[k] = h + dt; if (this.navHeld[k] > 0) { this.navHeld[k] = -0.09; return true; } return false; };
    const once = (k) => { const was = this.navHeld[k] === 1; this.navHeld[k] = held[k] ? 1 : 0; return held[k] && !was; };
    const anyIn = held.up || held.dn || held.lf || held.rt || held.a || held.b || held.lb || held.rb;
    if (anyIn) { this.device = 'gamepad'; document.body.classList.add('using-pad'); }
    if (!document.body.classList.contains('using-pad')) return;
    const vis = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 4 && r.height > 4 && cs.visibility !== 'hidden' && cs.display !== 'none' && !el.disabled; };
    const list = [...root.querySelectorAll('button, a[href], input, select, textarea, [data-act], [data-p], [data-id], [role="button"], [tabindex]:not([tabindex="-1"])')].filter(vis);
    let cur = document.activeElement && root.contains(document.activeElement) && list.includes(document.activeElement) ? document.activeElement : null;
    const setFocus = (el) => { root.querySelectorAll('.padfocus').forEach((e) => e.classList.remove('padfocus')); if (!el) return; el.classList.add('padfocus'); try { el.focus({ preventScroll: true }); } catch {} el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); };
    if (!cur && list.length) { cur = list.find((e) => e.classList.contains('primary')) || list[0]; setFocus(cur); }
    if (!cur) return;
    if (!cur.classList.contains('padfocus')) setFocus(cur);
    const isRange = cur.tagName === 'INPUT' && cur.type === 'range';
    const dirs = [['up', 0, -1], ['dn', 0, 1], ['lf', -1, 0], ['rt', 1, 0]];
    for (const [k, dx, dy] of dirs) {
      if (!fire(k)) continue;
      if (isRange && dx) { const step = +cur.step || 1; cur.value = clamp(+cur.value + dx * step, +cur.min, +cur.max); cur.dispatchEvent(new Event('input', { bubbles: true })); cur.dispatchEvent(new Event('change', { bubbles: true })); continue; }
      const r0 = cur.getBoundingClientRect(), cx = r0.left + r0.width / 2, cy = r0.top + r0.height / 2; let best = null, bs = 1e12;
      for (const el of list) { if (el === cur) continue; const r = el.getBoundingClientRect(), ex = r.left + r.width / 2 - cx, ey = r.top + r.height / 2 - cy, along = ex * dx + ey * dy, perp = Math.abs(ex * dy) + Math.abs(ey * dx);
        if (along <= 2) continue; const sc = along + perp * 2.2; if (sc < bs) { bs = sc; best = el; } }
      if (best) { cur = best; setFocus(cur); }
    }
    if (once('a')) { if (cur.tagName === 'INPUT' && (cur.type === 'text' || cur.type === 'search' || cur.type === 'password')) cur.focus(); else cur.click(); }
    if (once('b')) { const back = root.querySelector('[data-act="back"], .back, [data-p="resume"], #skip, [data-act="menu"]'); if (back && vis(back)) back.click(); }
    const tabs = [...root.querySelectorAll('[role="tab"], .tabs > *, .seg > *, .chips > *')].filter(vis);
    if (tabs.length > 1) { const ai = Math.max(0, tabs.findIndex((t) => t.classList.contains('on') || t.classList.contains('active') || t.getAttribute('aria-selected') === 'true')); if (once('lb')) { const t = tabs[(ai + tabs.length - 1) % tabs.length]; t.click(); } if (once('rb')) { const t = tabs[(ai + 1) % tabs.length]; t.click(); } }
  }

  configure({ scheme, onscreen, autoGas, manual }) { this.manual = !!manual; this.scheme = scheme === 'wheel' ? 'wheel' : 'buttons'; this.autoGas = !!autoGas; this.onscreenMode = onscreen; this.refreshOnscreen(); }
  refreshOnscreen() { const m = this.onscreenMode || 'auto'; this.onscreen = m === 'on' || (m === 'auto' && this.device === 'touch'); }

  anyPress() { return this.keys.size > 0; }
}

export function keyHints(device) {
  if (device === 'touch') return { accel: 'the GAS pedal', steer: 'the wheel / arrow pads', brake: 'the BRAKE pedal', drift: 'DRIFT', item: 'ITEM', reset: 'Menu → Respawn', jump: 'JUMP', shiftUp: 'SHIFT+', shiftDn: 'SHIFT−' };
  if (device === 'gamepad') return { accel: 'RT', steer: 'Left stick', brake: 'LT', drift: 'RB', item: 'Y', reset: 'View', jump: 'LB', shiftUp: 'D-pad ↑', shiftDn: 'D-pad ↓' };
  return { accel: 'W / ↑', steer: 'A D / ← →', brake: 'S / ↓', drift: 'Space', item: 'E / Shift', reset: 'R', jump: 'J', shiftUp: 'X', shiftDn: 'Z' };
}
