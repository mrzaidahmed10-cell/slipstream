// In-race HUD: position, lap, timer, speed, drift meter, item slot, minimap, standings, banners.
import { getTrack } from '../core/tracks.js';
import { fmtTime, ordinal, clamp } from '../core/util.js';
import { ITEM_ICONS } from './icons.js';
import { PAINT_BY_ID } from '../core/vehicles.js';

const $ = (s, r = document) => r.querySelector(s);
const TIER_COLORS = ['#7dd3ff', '#ffb02e', '#d27dff'];

const MPH = 2.23694;
const polar = (cx, cy, r, deg) => { const a = (deg - 90) * Math.PI / 180; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; };
const arc = (cx, cy, r, a0, a1) => { const [x0, y0] = polar(cx, cy, r, a0), [x1, y1] = polar(cx, cy, r, a1); return `M${x0.toFixed(2)} ${y0.toFixed(2)}A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`; };
const A0 = 225, A1 = 495; // 270 degree sweep, gap at the bottom
function gaugeSVG() {
  let ticks = '';
  for (let i = 0; i <= 40; i++) {
    const f = i / 40, a = A0 + (A1 - A0) * f, major = i % 5 === 0, r0 = major ? 112 : 117, [x0, y0] = polar(150, 150, r0, a), [x1, y1] = polar(150, 150, 124, a);
    ticks += `<line x1="${x0.toFixed(1)}" y1="${y0.toFixed(1)}" x2="${x1.toFixed(1)}" y2="${y1.toFixed(1)}" class="tk ${f > 0.86 ? 'red' : ''} ${major ? 'maj' : ''}"/>`;
    if (major) { const [lx, ly] = polar(150, 150, 98, a); ticks += `<text x="${lx.toFixed(1)}" y="${(ly + 4).toFixed(1)}" class="tl ${f > 0.86 ? 'red' : ''}">${i / 5}</text>`; }
  }
  return `<svg viewBox="0 0 300 300" class="gsvg">
    <defs><linearGradient id="gg" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#34e0ff"/><stop offset=".6" stop-color="#7a6cff"/><stop offset="1" stop-color="#ff4fa8"/></linearGradient>
    <radialGradient id="gbg" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="rgba(14,22,52,.88)"/><stop offset="1" stop-color="rgba(5,8,22,.9)"/></radialGradient></defs>
    <circle cx="150" cy="150" r="136" fill="url(#gbg)" stroke="rgba(150,185,255,.25)" stroke-width="2"/>
    <path d="${arc(150, 150, 134, A0, A1)}" class="rtrack"/>
    <path id="g-rpm" d="${arc(150, 150, 134, A0, A1)}" class="rfill" pathLength="100" stroke-dasharray="0 100"/>
    ${ticks}
    <path d="${arc(150, 150, 72, A0 + 14, A1 - 14)}" class="ntrack"/>
    <path id="g-nit" d="${arc(150, 150, 72, A0 + 14, A1 - 14)}" class="nfill" pathLength="100" stroke-dasharray="0 100"/>
  </svg>`;
}
const GEAR_LET = ['N', '1', '2', '3', '4', '5', '6'];

export class HUD {
  constructor(root) {
    this.root = root; this.el = {}; this.mini = null; this.track = null; this.trackPath = null; this.msgTimer = 0;
    root.innerHTML = `
      <div class="hud-top-left"><div class="pos"><span class="pos-n" id="h-pos">1</span><span class="pos-s" id="h-pos-s">st</span><span class="pos-of" id="h-total">/ 8</span></div>
        <div class="standings" id="h-stand"></div></div>
      <div class="hud-top-mid"><div class="pill lap"><small>LAP</small><b id="h-lap">1</b><i id="h-laps">/3</i></div>
        <div class="pill time"><b id="h-time">0:00.00</b><small id="h-best"></small></div><div class="pill weather" id="h-wx"></div></div>
      <div class="hud-elim" id="h-elim"></div><div class="hud-draft" id="h-draft"><i></i><span>SLIPSTREAM</span></div><div class="hud-obj" id="h-obj"></div>
      <div class="hud-top-right"><canvas id="h-mini" width="260" height="260"></canvas><div class="teamscore" id="h-team"></div></div>
      <div class="hud-item" id="h-item"><div class="item-tag">ITEM</div><div class="item-ring"><div class="item-ic" id="h-item-ic"></div><div class="item-ct" id="h-item-ct"></div></div><div class="item-name" id="h-item-name"></div><div class="item-key"><kbd>E</kbd></div></div>
      <div class="hud-center"><div class="count" id="h-count"></div><div class="msg" id="h-msg"></div><div class="wrong" id="h-wrong">WRONG WAY</div></div>
      <div class="hud-gauge" id="h-gauge">
        ${gaugeSVG()}
        <div class="g-speed"><b id="h-spd">0</b><span>MPH</span></div>
        <div class="g-gear"><small>GEAR</small><b id="h-gear">N</b></div>
        <div class="g-rpm"><b id="h-rpm">0</b><small>RPM</small></div>
        <div class="g-nit"></div>
        <div class="g-jump" id="h-jump"><i></i><span>JUMP</span><kbd>J</kbd></div><div class="g-mode" id="h-mode"></div><div class="shiftlight" id="h-sl"></div>
        <div class="surface" id="h-surf"></div>
        <div class="drift-meter" id="h-drift"><i></i><u></u><u></u></div>
      </div>
      <div class="speedlines" id="h-lines"></div><div class="vignette" id="h-vig"></div>`;
    for (const id of ['h-pos', 'h-pos-s', 'h-total', 'h-stand', 'h-lap', 'h-laps', 'h-time', 'h-best', 'h-mini', 'h-item', 'h-item-ic', 'h-item-ct', 'h-item-name', 'h-count', 'h-msg', 'h-wrong', 'h-spd', 'h-gear', 'h-rpm', 'h-rpm', 'g-rpm', 'g-nit', 'h-drift', 'h-surf', 'h-lines', 'h-vig', 'h-wx', 'h-team', 'h-gauge', 'h-jump', 'h-mode', 'h-sl', 'h-elim', 'h-draft', 'h-obj'].filter((x) => x !== 'g-rpm' && x !== 'g-nit')) this.el[id] = $('#' + id, root);
    this.el.rpmArc = $('#g-rpm', root); this.el.nitArc = $('#g-nit', root);
    this.mini = this.el['h-mini'].getContext('2d');
    this.last = {}; this.rpmS = 0;
  }
  setTrack(trackId) {
    this.track = getTrack(trackId);
    const t = this.track, b = t.bounds(0), S = 260, pad = 26;
    const s = Math.min((S - pad * 2) / (b.maxX - b.minX), (S - pad * 2) / (b.maxZ - b.minZ));
    // true top-down (+z up, right = -x), same orientation as the full track map
    this.mm = { s, ox: S / 2 + ((b.minX + b.maxX) / 2) * s, oz: S / 2 + ((b.minZ + b.maxZ) / 2) * s };
    const mk = (a, z) => { const p = new Path2D(); for (let i = a; i <= z; i += 2) { const j = i % t.N, x = this.mm.ox - t.X[j] * s, y = this.mm.oz - t.Z[j] * s; i > a ? p.lineTo(x, y) : p.moveTo(x, y); } return p; };
    this.trackPath = mk(0, t.N); this.trackPath.closePath();
    const th = Math.round(t.N / 3); this.sectors = [mk(0, th), mk(th, 2 * th), mk(2 * th, t.N)];
    this.last = {};
  }
  /** career objectives: [{ text, state: 'ok' | 'fail' | 'pend' }] */
  setObjectives(list) {
    const key = list ? JSON.stringify(list) : '';
    if (key === this._objKey) return; this._objKey = key;
    const el = this.el['h-obj']; if (!el) return;
    el.className = 'hud-obj' + (list && list.length ? ' on' : '');
    el.innerHTML = (list || []).map((o) => `<div class="ob ${o.state}"><i>${o.state === 'ok' ? '✓' : o.state === 'fail' ? '✕' : '○'}</i><span>${o.text}</span></div>`).join('');
  }
  show(v) { this.root.classList.toggle('on', v); }
  set(k, v, fn) { if (this.last[k] !== v) { this.last[k] = v; fn(v); } }

  message(text, cls = '', ms = 1800) {
    const m = this.el['h-msg']; m.textContent = text; m.className = 'msg show ' + cls; clearTimeout(this.msgTimer);
    this.msgTimer = setTimeout(() => (m.className = 'msg ' + cls), ms);
  }

  update(s, opts = {}) {
    const E = this.el, set = this.set.bind(this);
    set('pos', s.rank, (v) => { E['h-pos'].textContent = v; E['h-pos-s'].textContent = ordinal(v).replace(/\d+/, ''); });
    set('total', s.total, (v) => (E['h-total'].textContent = '/ ' + v));
    E['h-pos'].parentElement.style.display = opts.hidePos ? 'none' : '';
    if (s.elim) {
      const secs = Math.ceil(s.elim.in), el = E['h-elim'];
      el.className = 'hud-elim on' + (s.elim.in < 5 ? ' warn' : '') + (s.elim.out ? ' out' : '');
      el.innerHTML = s.elim.out ? '<b>ELIMINATED</b>' : `<small>ELIMINATION</small><b>${s.elim.left} LEFT</b><span>${s.elim.left > 1 ? 'Last place out in ' + secs + 's' : 'Winner!'}</span>`;
    } else if (E['h-elim'].className) E['h-elim'].className = 'hud-elim';
    { const d = s.draft || 0, dr = E['h-draft']; dr.style.setProperty('--p', d.toFixed(2)); dr.className = 'hud-draft' + (d > 0.05 ? ' on' : '') + (d >= 0.99 ? ' full' : ''); }
    set('lap', s.lap, (v) => (E['h-lap'].textContent = v));
    set('laps', s.laps, (v) => (E['h-laps'].textContent = v >= 90 ? '' : '/' + v));
    const t = Math.max(0, s.time);
    set('time', fmtTime(t), (v) => (E['h-time'].textContent = v));
    const best = s.lapTimes.length ? Math.min(...s.lapTimes) : null;
    set('best', best, (v) => (E['h-best'].textContent = v ? 'BEST ' + fmtTime(v) : ''));
    const mph = Math.round(Math.abs(s.speed) * MPH);
    set('spd', mph, (v) => (E['h-spd'].textContent = v));
    const rpm = clamp(s.rpm ?? 0.16, 0, 1.02); this.rpmS += (rpm - this.rpmS) * 0.5;
    E.rpmArc.setAttribute('stroke-dasharray', `${(this.rpmS * 100).toFixed(1)} 100`);
    E.rpmArc.classList.toggle('red', this.rpmS > 0.86);
    set('rpm', Math.round(rpm * 80) * 100, (v) => (E['h-rpm'].textContent = v));
    set('gear', s.speed < -1 ? 'R' : GEAR_LET[s.gear | 0] || 'N', (v) => { const g = E['h-gear']; g.textContent = v; g.classList.remove('pop'); void g.offsetWidth; g.classList.add('pop'); });
    set('mode', s.manual ? 'M' : 'A', (v) => { E['h-mode'].textContent = v === 'M' ? 'MANUAL' : 'AUTO'; E['h-mode'].classList.toggle('man', v === 'M'); });
    E['h-jump'].style.setProperty('--p', (s.jump ?? 1).toFixed(2)); E['h-jump'].classList.toggle('ready', (s.jump ?? 1) >= 1); E['h-jump'].classList.toggle('air', !!s.air);
    E['h-sl'].className = 'shiftlight' + (this.rpmS > 0.9 ? ' red' : this.rpmS > 0.8 ? ' amber' : this.rpmS > 0.7 && s.manual ? ' green' : '');
    E.nitArc.setAttribute('stroke-dasharray', `${clamp(s.nitro ?? 0, 0, 1) * 100} 100`);
    E['h-gauge'].classList.toggle('boost', !!s.boosting);
    // drift meter
    const dm = E['h-drift'];
    if (s.drifting) { const tier = s.tier; dm.classList.add('on'); dm.style.setProperty('--c', tier ? TIER_COLORS[tier - 1] : '#ffffff55'); dm.firstChild.style.transform = `scaleX(${clamp(s.driftTier / 3.6, 0, 1)})`; }
    else dm.classList.remove('on');
    // item
    set('item', (s.rolling ? 'roll' : s.item) + ':' + s.itemCount, () => {
      const ic = E['h-item-ic'];
      E['h-item'].classList.toggle('has', !!s.item || s.rolling); E['h-item'].classList.toggle('roll', s.rolling);
      if (s.rolling) ic.innerHTML = ITEM_ICONS.turbo; else ic.innerHTML = s.item ? ITEM_ICONS[s.item] : '';
      E['h-item-ct'].textContent = s.item === 'triple' ? '×' + s.itemCount : '';
      E['h-item-name'].textContent = s.rolling ? '' : s.itemInfo ? s.itemInfo.name : '';
    });
    if (s.rolling && this.track) { const keys = Object.keys(ITEM_ICONS); const k = keys[Math.floor(performance.now() / 70) % keys.length]; if (this.last.rk !== k) { this.last.rk = k; E['h-item-ic'].innerHTML = ITEM_ICONS[k]; } }
    set('count', s.countdown, (v) => {
      const c = E['h-count'], prev = this.last.cdPrev || 0; this.last.cdPrev = v; clearTimeout(this.cdT);
      if (v) { c.textContent = v; c.dataset.n = v; c.className = 'count show'; void c.offsetWidth; c.classList.add('pop'); }
      else if (prev) { c.textContent = 'GO!'; c.dataset.n = 'go'; c.className = 'count show go'; void c.offsetWidth; c.classList.add('pop'); this.cdT = setTimeout(() => { c.textContent = ''; c.className = 'count'; }, 950); }
      else { c.textContent = ''; c.className = 'count'; }
    });
    E['h-wrong'].classList.toggle('show', !!s.wrong);
    set('surf', s.zone || (s.surface === 'off' ? 'off' : ''), (v) => { E['h-surf'].textContent = { ice: 'ICE', sand: 'SAND', wet: 'WET', off: 'OFF-ROAD' }[v] || ''; E['h-surf'].className = 'surface ' + (v || ''); });
    E['h-lines'].style.opacity = clamp((s.speedRatio - 0.85) * 2.2 + (s.boosting ? 0.5 : 0), 0, 0.9);
    E['h-vig'].classList.toggle('boost', s.boosting);
    // standings
    const sk = s.order.map((o) => o.id + o.rank).join(',');
    set('stand', sk, () => {
      const pi = Math.max(0, s.order.findIndex((o) => o.isPlayer)), lo = Math.max(0, Math.min(pi - 2, s.order.length - 5)), shown = s.order.length <= 5 ? s.order : s.order.slice(lo, lo + 5);
      const rows = shown.map((o) => { const c = (PAINT_BY_ID[o.color] || { color: '#999' }).color; return `<div class="st ${o.isPlayer ? 'me' : ''} ${o.team != null ? 't' + o.team : ''}"><b>${o.rank}</b><i style="background:${c}"></i><span>${o.name}</span></div>`; });
      E['h-stand'].innerHTML = rows.join('');
      if (E['h-team']) { const pts = [0, 0]; let any = false; for (const o of s.order) if (o.team != null && o.finished) { pts[o.team] += Math.max(0, 9 - o.rank); any = true; } E['h-team'].textContent = s.order.some((o) => o.team != null) ? `BLUE ${pts[0]} · RED ${pts[1]}` : ''; }
    });
    this.drawMini(s);
  }

  drawMini(s) {
    if (!this.trackPath) return; const g = this.mini, m = this.mm, S = 260;
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, S, S);
    // glass backdrop
    const bg = g.createRadialGradient(S * 0.4, S * 0.35, 10, S / 2, S / 2, S * 0.72); bg.addColorStop(0, 'rgba(24,34,70,.78)'); bg.addColorStop(1, 'rgba(6,10,26,.82)');
    g.fillStyle = bg; g.beginPath(); g.roundRect(2, 2, S - 4, S - 4, 34); g.fill();
    g.strokeStyle = 'rgba(160,190,255,.28)'; g.lineWidth = 2; g.stroke();
    g.save(); g.clip();
    g.lineJoin = 'round'; g.lineCap = 'round';
    g.strokeStyle = 'rgba(0,0,0,.6)'; g.lineWidth = 15; g.stroke(this.trackPath);
    g.strokeStyle = '#e8eeff'; g.lineWidth = 12; g.stroke(this.trackPath);
    g.strokeStyle = '#2a3052'; g.lineWidth = 8.5; g.stroke(this.trackPath);
    const SC = ['#34e0ff', '#ff5fd0', '#ffd23f'];
    this.sectors.forEach((p, i) => { g.strokeStyle = SC[i]; g.globalAlpha = 0.55; g.lineWidth = 2; g.stroke(p); }); g.globalAlpha = 1;
    // start / finish
    { const t = this.track, x = m.ox - t.X[0] * m.s, y = m.oz - t.Z[0] * m.s, a = Math.atan2(-(t.Z[3] - t.Z[0]), -(t.X[3] - t.X[0]));
      g.save(); g.translate(x, y); g.rotate(a); g.fillStyle = '#fff'; g.fillRect(-1.5, -7.5, 3, 15); g.fillStyle = '#111'; for (let q = 0; q < 5; q++) if (q % 2 === 0) g.fillRect(-1.5, -7.5 + q * 3, 3, 3); g.restore(); }
    const sorted = [...s.karts].sort((a, b) => (a.isPlayer ? 1 : 0) - (b.isPlayer ? 1 : 0));
    const now = performance.now() / 1000;
    for (const k of sorted) {
      const x = m.ox - k.x * m.s, y = m.oz - k.z * m.s;
      if (k.isPlayer) {
        g.save(); g.translate(x, y); g.rotate(Math.atan2(-Math.cos(k.h), -Math.sin(k.h)) + Math.PI / 2 * 0);
        const pr = 9 + Math.sin(now * 5) * 1.5; g.strokeStyle = 'rgba(52,224,255,.55)'; g.lineWidth = 2; g.beginPath(); g.arc(0, 0, pr, 0, 7); g.stroke();
        g.shadowColor = '#34e0ff'; g.shadowBlur = 10; g.fillStyle = '#fff'; g.beginPath(); g.moveTo(9, 0); g.lineTo(-6, 6); g.lineTo(-3, 0); g.lineTo(-6, -6); g.closePath(); g.fill(); g.restore();
      } else {
        g.beginPath(); g.arc(x, y, 5.2, 0, 7); g.fillStyle = (PAINT_BY_ID[k.color] || { color: '#aaa' }).color; g.fill(); g.lineWidth = 2; g.strokeStyle = 'rgba(5,8,20,.9)'; g.stroke();
      }
    }
    g.restore();
  }
}
