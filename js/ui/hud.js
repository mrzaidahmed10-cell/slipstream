// In-race HUD: position, lap, timer, speed, drift meter, item slot, minimap, standings, banners.
import { getTrack } from '../core/tracks.js';
import { fmtTime, ordinal, clamp } from '../core/util.js';
import { ITEM_ICONS } from './icons.js';
import { PAINT_BY_ID } from '../core/vehicles.js';

const $ = (s, r = document) => r.querySelector(s);
const TIER_COLORS = ['#7dd3ff', '#ffb02e', '#d27dff'];

export class HUD {
  constructor(root) {
    this.root = root; this.el = {}; this.mini = null; this.track = null; this.trackPath = null; this.msgTimer = 0;
    root.innerHTML = `
      <div class="hud-top-left"><div class="pos"><span class="pos-n" id="h-pos">1</span><span class="pos-s" id="h-pos-s">st</span><span class="pos-of" id="h-total">/ 8</span></div>
        <div class="standings" id="h-stand"></div></div>
      <div class="hud-top-right">
        <div class="lapbox"><div class="lap-l">LAP</div><div class="lap-n"><b id="h-lap">1</b><i id="h-laps">/3</i></div></div>
        <div class="timebox"><div id="h-time">0:00.00</div><div class="best" id="h-best"></div></div>
        <canvas id="h-mini" width="260" height="260"></canvas>
      </div>
      <div class="hud-item" id="h-item"><div class="item-ring"><div class="item-ic" id="h-item-ic"></div><div class="item-ct" id="h-item-ct"></div></div><div class="item-name" id="h-item-name"></div></div>
      <div class="hud-center"><div class="count" id="h-count"></div><div class="msg" id="h-msg"></div><div class="wrong" id="h-wrong">WRONG WAY</div></div>
      <div class="hud-speed"><div class="drift-meter" id="h-drift"><i></i></div><div class="spd"><b id="h-spd">0</b><span>KM/H</span></div><div class="speed-bar"><i id="h-spd-bar"></i></div><div class="surface" id="h-surf"></div></div>
      <div class="speedlines" id="h-lines"></div><div class="vignette" id="h-vig"></div>`;
    for (const id of ['h-pos', 'h-pos-s', 'h-total', 'h-stand', 'h-lap', 'h-laps', 'h-time', 'h-best', 'h-mini', 'h-item', 'h-item-ic', 'h-item-ct', 'h-item-name', 'h-count', 'h-msg', 'h-wrong', 'h-spd', 'h-spd-bar', 'h-drift', 'h-surf', 'h-lines', 'h-vig']) this.el[id] = $('#' + id, root);
    this.mini = this.el['h-mini'].getContext('2d');
    this.last = {};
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
    set('lap', s.lap, (v) => (E['h-lap'].textContent = v));
    set('laps', s.laps, (v) => (E['h-laps'].textContent = v >= 90 ? '' : '/' + v));
    const t = Math.max(0, s.time);
    set('time', fmtTime(t), (v) => (E['h-time'].textContent = v));
    const best = s.lapTimes.length ? Math.min(...s.lapTimes) : null;
    set('best', best, (v) => (E['h-best'].textContent = v ? 'BEST ' + fmtTime(v) : ''));
    const kmh = Math.round(s.speed * 3.6 * 1.6);
    set('spd', kmh, (v) => (E['h-spd'].textContent = v));
    E['h-spd-bar'].style.transform = `scaleX(${clamp(s.speedRatio / 1.2, 0, 1)})`;
    E['h-spd-bar'].style.background = s.boosting ? 'linear-gradient(90deg,#ffb02e,#ff4f4f)' : '';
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
    set('count', s.countdown, (v) => { const c = E['h-count']; c.textContent = v || ''; c.className = 'count' + (v ? ' show' : ''); if (v) { void c.offsetWidth; c.classList.add('pop'); } });
    E['h-wrong'].classList.toggle('show', !!s.wrong);
    set('surf', s.zone || (s.surface === 'off' ? 'off' : ''), (v) => { E['h-surf'].textContent = { ice: 'ICE', sand: 'SAND', wet: 'WET', off: 'OFF-ROAD' }[v] || ''; E['h-surf'].className = 'surface ' + (v || ''); });
    E['h-lines'].style.opacity = clamp((s.speedRatio - 0.85) * 2.2 + (s.boosting ? 0.5 : 0), 0, 0.9);
    E['h-vig'].classList.toggle('boost', s.boosting);
    // standings
    const sk = s.order.map((o) => o.id + o.rank).join(',');
    set('stand', sk, () => {
      const rows = s.order.slice(0, 8).map((o) => { const c = (PAINT_BY_ID[o.color] || { color: '#999' }).color; return `<div class="st ${o.isPlayer ? 'me' : ''}"><b>${o.rank}</b><i style="background:${c}"></i><span>${o.name}</span></div>`; });
      E['h-stand'].innerHTML = rows.join('');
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
