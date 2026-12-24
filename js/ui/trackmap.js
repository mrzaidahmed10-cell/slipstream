// Premium top-down track maps (pure canvas, rendered at 2x). Shaded-relief terrain per theme, scenery sprites,
// asphalt with kerbs / barriers / patterned hazard zones, glowing racing line, sector tints, pad + item icons,
// numbered corners with severity, start gantry, compass + scale bar, vignette.
//
// MAP ORIENTATION: screen = (ox - x*s, oy - z*s). That is a true (non-mirrored) top-down view with the start
// heading UP; left turns look like left turns. (The old map was mirrored.)
//
// Exports: trackMap(id,w,h,opts) -> data URL (sync, cached)   [signature unchanged]
//          ZONE_COLORS, cornerList(t)                           [unchanged]
//          + mapCanvas, mapLayout, racingLineOffsets, sectorBounds, severity, SECTOR_COLORS, SEVERITY, warmTrackMaps
import { getTrack } from '../core/tracks.js';

export const ZONE_COLORS = { ice: '#9fe8ff', sand: '#ffd58a', wet: '#6aa0ff' };
export const SECTOR_COLORS = ['#34e0ff', '#ff5fd0', '#ffd23f'];
export const SEVERITY = [
  { label: 'Fast', color: '#5dff9a' }, { label: 'Medium', color: '#ffd23f' },
  { label: 'Sharp', color: '#ff9a3c' }, { label: 'Hairpin', color: '#ff4f5e' },
];
export const severity = (k) => { const r = 1 / Math.max(1e-6, Math.abs(k)); return r < 28 ? 3 : r < 45 ? 2 : r < 75 ? 1 : 0; };

export function cornerList(t) {
  const N = t.N, K = t.K, out = [];
  const sm = new Float32Array(N);
  for (let i = 0; i < N; i++) { let a = 0; for (let d = -4; d <= 4; d++) a += K[(i + d + N) % N]; sm[i] = a / 9; }
  const win = 14;
  for (let i = 0; i < N; i++) {
    const v = Math.abs(sm[i]); if (v < 0.011) continue;
    let peak = true; for (let d = -win; d <= win; d++) { if (Math.abs(sm[(i + d + N) % N]) > v + 1e-9) { peak = false; break; } }
    if (peak && !out.some((o) => Math.min(Math.abs(o.i - i), N - Math.abs(o.i - i)) < 16)) out.push({ i, dir: Math.sign(sm[i]), k: v });
  }
  return out.sort((a, b) => a.i - b.i);
}
export const sectorBounds = (t) => [0, Math.round(t.N / 3), Math.round((2 * t.N) / 3), t.N];

// Smoothed ideal-line lateral offset (metres, + = right) per sample.
const rlCache = new WeakMap();
export function racingLineOffsets(t) {
  if (rlCache.has(t)) return rlCache.get(t);
  const N = t.N, lim = t.def.width / 2 - 3.5, a = new Float32Array(N), b = new Float32Array(N);
  for (let i = 0; i < N; i++) { let s = 0; for (let d = -12; d <= 12; d++) s += t.K[(i + d + N) % N]; a[i] = -Math.max(-1, Math.min(1, (s / 25) / 0.026)) * lim; }
  for (let i = 0; i < N; i++) { let s = 0; for (let d = -10; d <= 10; d++) s += a[(i + d + N) % N]; b[i] = s / 21; }
  rlCache.set(t, b); return b;
}

export function mapLayout(t, w, h, pad = 40) {
  const b = t.bounds(0);
  const s = Math.min((w - pad * 2) / (b.maxX - b.minX), (h - pad * 2) / (b.maxZ - b.minZ));
  const ox = w / 2 + ((b.minX + b.maxX) / 2) * s, oy = h / 2 + ((b.minZ + b.maxZ) / 2) * s;
  return { s, ox, oy, w, h,
    P: (i, lane = 0) => { const p = t.pointAt(i, lane); return [ox - p.x * s, oy - p.z * s]; },
    W: (x, z) => [ox - x * s, oy - z * s] };
}

// ------------------------------------------------------------------ helpers
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const ss = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const mx = (a, b, t) => { t = clamp(t, 0, 1); return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; };
const add = (a, v) => [a[0] + v, a[1] + v, a[2] + v];
function rng(seed) { let a = seed | 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const hashStr = (s) => s.split('').reduce((a, c) => (a * 31 + c.charCodeAt(0)) | 0, 7);
function makeNoise(seed) {
  const lat = (x, y) => { let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + seed) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
  const n = (x, y) => { const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
    const a = lat(xi, yi), b = lat(xi + 1, yi), c = lat(xi, yi + 1), d = lat(xi + 1, yi + 1); return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v; };
  n.fbm = (x, y, o = 4) => { let s = 0, a = 0.5, f = 1, m = 0; for (let i = 0; i < o; i++) { s += a * n(x * f, y * f); m += a; a *= 0.5; f *= 2; } return s / m; };
  return n;
}
function blurPass(a, b, gw, gh, r, horiz) {
  const len = horiz ? gw : gh, lines = horiz ? gh : gw, inv = 1 / (2 * r + 1);
  for (let l = 0; l < lines; l++) {
    const base = horiz ? l * gw : l, st = horiz ? 1 : gw; let acc = 0;
    for (let k = -r; k <= r; k++) acc += a[base + clamp(k, 0, len - 1) * st];
    for (let i = 0; i < len; i++) { b[base + i * st] = acc * inv; acc += a[base + Math.min(len - 1, i + r + 1) * st] - a[base + Math.max(0, i - r) * st]; }
  }
}
function blur(f, gw, gh, r) {
  r = Math.max(1, Math.round(r)); let a = Float32Array.from(f), b = new Float32Array(f.length);
  for (let it = 0; it < 3; it++) { blurPass(a, b, gw, gh, r, true); blurPass(b, a, gw, gh, r, false); }
  return a;
}
const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };
function sprite(sz, fn) { const c = canvas(sz, sz); fn(c.getContext('2d'), sz); return c; }

// ------------------------------------------------------------------ sprites (top-down, light from NW)
function treeSpr(sz, c1, c2, c3, seed) {
  return sprite(sz, (g, S) => { const r = rng(seed), R = S * 0.34, cx = S * 0.45, cy = S * 0.43;
    g.fillStyle = 'rgba(0,0,0,.34)'; g.beginPath(); g.ellipse(cx + S * 0.11, cy + S * 0.13, R * 1.04, R * 0.96, 0, 0, 7); g.fill();
    for (let i = 0; i < 7; i++) { const a = r() * 6.28, d = R * 0.5 * r(), rr = R * (0.5 + 0.28 * r()), x = cx + Math.cos(a) * d, y = cy + Math.sin(a) * d;
      const gr = g.createRadialGradient(x - rr * 0.35, y - rr * 0.4, rr * 0.08, x, y, rr); gr.addColorStop(0, c1); gr.addColorStop(0.6, c2); gr.addColorStop(1, c3);
      g.fillStyle = gr; g.beginPath(); g.arc(x, y, rr, 0, 7); g.fill(); } });
}
function pineSpr(sz, c1, c2, snow) {
  return sprite(sz, (g, S) => { const R = S * 0.36, cx = S * 0.45, cy = S * 0.43;
    g.fillStyle = 'rgba(0,0,0,.3)'; g.beginPath(); g.ellipse(cx + S * 0.13, cy + S * 0.15, R * 0.8, R * 0.95, 0.5, 0, 7); g.fill();
    for (let l = 0; l < 3; l++) { const rr = R * (1 - l * 0.28); g.beginPath();
      for (let k = 0; k < 20; k++) { const a = (k / 20) * 6.283, q = k % 2 ? rr * 0.52 : rr; k ? g.lineTo(cx + Math.cos(a) * q, cy + Math.sin(a) * q) : g.moveTo(cx + Math.cos(a) * q, cy + Math.sin(a) * q); }
      g.closePath(); g.fillStyle = l === 0 ? c2 : l === 1 ? c1 : c1; g.fill(); g.strokeStyle = 'rgba(0,0,0,.25)'; g.lineWidth = 0.7; g.stroke(); }
    if (snow) { g.fillStyle = 'rgba(255,255,255,.82)'; g.beginPath(); g.arc(cx - R * 0.12, cy - R * 0.14, R * 0.34, 0, 7); g.fill(); } });
}
function palmSpr(sz, c1, c2) {
  return sprite(sz, (g, S) => { const R = S * 0.4, cx = S * 0.45, cy = S * 0.43;
    for (const [dx, dy, col] of [[S * 0.1, S * 0.12, 'rgba(0,0,0,.28)'], [0, 0, null]]) for (let k = 0; k < 8; k++) { g.save(); g.translate(cx + dx, cy + dy); g.rotate((k / 8) * 6.283 + 0.2);
      g.fillStyle = col || (k % 2 ? c1 : c2); g.beginPath(); g.ellipse(R * 0.5, 0, R * 0.55, R * 0.14, 0, 0, 7); g.fill(); g.restore(); }
    g.fillStyle = '#6a4a2a'; g.beginPath(); g.arc(cx, cy, R * 0.12, 0, 7); g.fill(); });
}
function rockSpr(sz, c1, c2, seed) {
  return sprite(sz, (g, S) => { const r = rng(seed), cx = S * 0.45, cy = S * 0.44, R = S * 0.3; const pts = [];
    for (let k = 0; k < 9; k++) { const a = (k / 9) * 6.283, q = R * (0.72 + 0.35 * r()); pts.push([cx + Math.cos(a) * q, cy + Math.sin(a) * q * 0.88]); }
    const poly = (ox, oy) => { g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(p[0] + ox, p[1] + oy) : g.moveTo(p[0] + ox, p[1] + oy))); g.closePath(); };
    g.fillStyle = 'rgba(0,0,0,.34)'; poly(S * 0.09, S * 0.11); g.fill();
    const gr = g.createLinearGradient(cx - R, cy - R, cx + R, cy + R); gr.addColorStop(0, c1); gr.addColorStop(1, c2); g.fillStyle = gr; poly(0, 0); g.fill();
    g.strokeStyle = 'rgba(0,0,0,.3)'; g.lineWidth = 0.8; g.stroke(); g.strokeStyle = 'rgba(255,255,255,.28)'; g.lineWidth = 1; g.beginPath(); g.moveTo(pts[5][0], pts[5][1]); g.lineTo(pts[6][0], pts[6][1]); g.lineTo(pts[7][0], pts[7][1]); g.stroke(); });
}

// ------------------------------------------------------------------ terrain
const PAL = {
  G1: hex('#44a653'), G2: hex('#3b9a49'), GD: hex('#2b6e3a'), GRAVEL: hex('#9c9a86'), POND1: hex('#2f86c8'), POND2: hex('#7fd0f0'),
  SAND_LO: hex('#d79f55'), SAND_HI: hex('#f3d392'), MESA: hex('#b8683c'), MESA2: hex('#8f4a2c'), PACK: hex('#c8935a'),
  SNOW: hex('#f4f9ff'), SNOW2: hex('#dbe8f7'), ROCK: hex('#77859c'), ICE1: hex('#a8dcf5'), ICE2: hex('#d9f3ff'),
  DEEP: hex('#0a5b94'), SHAL: hex('#2fd2d8'), FOAM: hex('#f4ffff'), WET: hex('#d8bb84'), DRY: hex('#f3deae'), VEG: hex('#62a95b'),
  MOSS: hex('#25552f'), MOSS2: hex('#356b3a'), DIRT: hex('#6b5a3b'), RIVER: hex('#2f858e'),
  PLAZA: hex('#1a2048'), STREET: hex('#2b3262'), SEA: hex('#0a1d4a'), SEA2: hex('#154a86'),
};

function buildTerrain(L, t, W, H, dpr, theme, noise) {
  const CELL = 3, gw = Math.ceil(W / CELL), gh = Math.ceil(H / CELL), sc = dpr / CELL, k = L.s * sc; // k = cells per metre
  const rw = t.def.width, N = t.N;
  const field = (widthM, blurM, fill) => {
    const c = canvas(gw, gh), g = c.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, gw, gh); g.scale(sc, sc);
    g.beginPath(); for (let i = 0; i < N; i += 3) { const [x, y] = L.P(i); i ? g.lineTo(x, y) : g.moveTo(x, y); } g.closePath();
    if (fill) { g.fillStyle = '#fff'; g.fill(); } else { g.strokeStyle = '#fff'; g.lineJoin = 'round'; g.lineWidth = widthM * L.s; g.stroke(); }
    const d = g.getImageData(0, 0, gw, gh).data, f = new Float32Array(gw * gh); for (let i = 0; i < f.length; i++) f[i] = d[i * 4] / 255;
    return blur(f, gw, gh, blurM * k);
  };
  const beach = theme === 'beach';
  const pn = field(rw * 2.1, rw * 0.55), pw = field(beach ? rw * 3.4 : rw * 6, beach ? rw * 1.5 : rw * 2.4), ins = field(0, 6, true);
  const n1 = new Float32Array(gw * gh), n2 = new Float32Array(gw * gh), n3 = new Float32Array(gw * gh), h = new Float32Array(gw * gh), aux = new Float32Array(gw * gh);
  const water = new Uint8Array(gw * gh), solid = new Uint8Array(gw * gh);
  const fs = 1 / (rw * k * 7); // feature size ~ 7 road widths
  for (let y = 0, i = 0; y < gh; y++) for (let x = 0; x < gw; x++, i++) {
    const a = noise.fbm(x * fs, y * fs, 4), b = noise.fbm(x * fs * 3.1 + 40, y * fs * 3.1 + 7, 3), c = noise.fbm(x * fs * 0.6 + 90, y * fs * 0.6 + 33, 3);
    n1[i] = a; n2[i] = b; n3[i] = c;
    let hh = 0;
    switch (theme) {
      case 'stadium': hh = a * 0.25 + b * 0.05; break;
      case 'desert': {
        const rx = (x * 0.8 + y * 0.6) * fs * 1.3, ry = (-x * 0.6 + y * 0.8) * fs * 3.4, ridge = 1 - Math.abs(2 * noise.fbm(rx + 5, ry + 11, 3) - 1);
        const mesa = ss(0.6, 0.64, c) * (1 - ss(0.08, 0.26, pw[i])); aux[i] = mesa; solid[i] = mesa > 0.5 ? 1 : 0;
        hh = ridge * 0.85 + b * 0.12 + mesa * 2.4; hh = hh + (0.35 + b * 0.05 - hh) * ss(0.1, 0.5, pn[i]); break; }
      case 'winter': {
        hh = a * (0.5 + (1 - pw[i]) * 2.2) + b * 0.22; const lake = c > 0.64 && pw[i] < 0.5 && pn[i] < 0.03; if (lake) { water[i] = 1; hh = 0.2; } hh = hh + (0.3 - hh) * ss(0.1, 0.55, pn[i]); break; }
      case 'beach': { const lv = pw[i] + (a - 0.5) * 0.5; aux[i] = lv; if (lv < 0.3) water[i] = 1; hh = lv > 0.3 ? 0.2 + b * 0.12 : 0; break; }
      case 'forest': { const ra = noise.fbm(x * fs * 0.9 + 70, y * fs * 0.9 + 70, 3), rv = Math.abs(ra - 0.5); aux[i] = rv; if (rv < 0.018 && pn[i] < 0.02) water[i] = 1; hh = a * 0.9 + b * 0.25; break; }
      case 'town': hh = 0; break;
      case 'city': hh = 0; { const coast = y / gh + (a - 0.5) * 0.16 - pw[i] * 0.55; aux[i] = coast; if (coast > 0.8) water[i] = 1; } break;
    }
    h[i] = hh;
  }
  const relief = { stadium: 6, desert: 3.2, winter: 3.4, beach: 4, forest: 4.2, city: 0, town: 0 }[theme] * 5 * (1 / (rw * k * 0.25 + 1)) * 8;
  const rel = relief * 0.12;
  const out = canvas(gw, gh), og = out.getContext('2d'), img = og.createImageData(gw, gh), D = img.data;
  const stripeW = 10 * k;
  for (let y = 0, i = 0; y < gh; y++) for (let x = 0; x < gw; x++, i++) {
    const hx = h[Math.min(gw - 1, x + 1) + y * gw] - h[Math.max(0, x - 1) + y * gw], hy = h[x + Math.min(gh - 1, y + 1) * gw] - h[x + Math.max(0, y - 1) * gw];
    let shade = 1 + (hx + hy) * rel; if (water[i]) shade = 1 + (shade - 1) * 0.15; shade = clamp(shade, 0.55, 1.45);
    const a = n1[i], b = n2[i], c = n3[i], P = pn[i], Pw = pw[i], I = ins[i];
    let col;
    switch (theme) {
      case 'stadium': {
        col = mx(PAL.G1, PAL.G2, ((((x + y) / stripeW) | 0) & 1)); col = add(col, (b - 0.5) * 30); col = mx(col, PAL.GD, (1 - ss(0.05, 0.28, Pw)) * 0.6);
        const pond = I > 0.6 && Pw < 0.3 ? ss(0.5, 0.56, a) : 0;
        if (pond > 0) { water[i] = 1; col = mx(col, mx(PAL.POND2, PAL.POND1, ss(0.56, 0.75, a)), pond); }
        col = mx(col, PAL.GRAVEL, ss(0.1, 0.35, P) * 0.55); break; }
      case 'desert': {
        const m = aux[i]; col = mx(PAL.SAND_LO, PAL.SAND_HI, h[i] * 0.55 + b * 0.35); col = mx(col, PAL.PACK, ss(0.1, 0.5, P) * 0.7);
        if (m > 0.02) { const strata = 0.5 + 0.5 * Math.sin(h[i] * 30 + b * 6); col = mx(col, mx(PAL.MESA, PAL.MESA2, strata * 0.7), ss(0, 0.6, m)); } break; }
      case 'winter': {
        col = mx(PAL.SNOW2, PAL.SNOW, b + 0.15); const slope = Math.hypot(hx, hy);
        col = mx(col, PAL.ROCK, ss(0.09, 0.2, slope) * (1 - ss(0.2, 0.5, P)) * 0.85);
        if (water[i]) col = mx(PAL.ICE1, PAL.ICE2, b * 1.4); col = mx(col, hex('#c9d8ea'), ss(0.1, 0.4, P) * 0.7); break; }
      case 'beach': {
        const lv = aux[i];
        if (lv < 0.3) { const dep = ss(0.0, 0.3, lv); col = mx(PAL.DEEP, PAL.SHAL, Math.pow(dep, 1.4)); col = add(col, (b - 0.5) * 22 + Math.sin((x + y * 0.4) * 0.5 + c * 20) * 5); col = mx(col, PAL.FOAM, ss(0.255, 0.298, lv) * 0.85); }
        else { col = mx(PAL.WET, PAL.DRY, ss(0.3, 0.42, lv)); col = add(col, Math.sin((y + a * 40) * 0.7) * 4 + (b - 0.5) * 16); col = mx(col, PAL.VEG, ss(0.62, 0.78, lv) * ss(0.45, 0.62, b)); col = mx(col, PAL.FOAM, (1 - ss(0.3, 0.33, lv)) * 0.7); }
        break; }
      case 'forest': {
        col = mx(PAL.MOSS, PAL.MOSS2, a * 1.1 + b * 0.3 - 0.1); col = add(col, (b - 0.5) * 20); col = mx(col, PAL.DIRT, ss(0.15, 0.4, P) * 0.7);
        if (water[i]) col = mx(PAL.RIVER, hex('#58b3b4'), b); else col = mx(col, hex('#14301c'), (1 - ss(0.01, 0.07, aux[i])) * 0.5); break; }
      case 'town': {
        const cs = 70 * k, ss0 = 10 * k, px = ((x + 5 * k) % cs + cs) % cs, py = ((y + 9 * k) % cs + cs) % cs, street = px < ss0 || py < ss0;
        col = street ? mx(hex('#9a9690'), hex('#8c8a86'), b) : mx(hex('#b46a4e'), hex('#6f9a58'), ss(0.45, 0.6, a)); break; }
      default: { // city
        const cs = 82 * k, ss0 = 11 * k, px = ((x + 5 * k) % cs + cs) % cs, py = ((y + 9 * k) % cs + cs) % cs, street = px < ss0 || py < ss0;
        col = street ? mx(PAL.STREET, hex('#363e74'), b) : mx(PAL.PLAZA, hex('#222a58'), b);
        if (water[i]) { const dep = ss(0.8, 1.05, aux[i]); col = mx(PAL.SEA2, PAL.SEA, dep); col = add(col, Math.sin(x * 0.45 + b * 9) * 6); const e = 1 - ss(0.8, 0.83, aux[i]); col = mx(col, hex('#5aa0ff'), e * 0.5); }
        else col = mx(col, hex('#0e1230'), ss(0.74, 0.8, aux[i]) * 0.6); break; }
    }
    const j = i * 4; D[j] = clamp(col[0] * shade, 0, 255); D[j + 1] = clamp(col[1] * shade, 0, 255); D[j + 2] = clamp(col[2] * shade, 0, 255); D[j + 3] = 255;
  }
  og.putImageData(img, 0, 0);
  return { img: out, gw, gh, CELL, pn, pw, water, solid, k };
}

// ------------------------------------------------------------------ scenery
function scenery(g, L, t, theme, T, dpr, rnd) {
  const { gw, gh, CELL, pn, water, solid } = T, sc = dpr / CELL, w = L.w, h = L.h;
  const free = (x, y, clear = 0.025) => { const gx = Math.floor(x * sc), gy = Math.floor(y * sc); if (gx < 0 || gy < 0 || gx >= gw || gy >= gh) return false; const i = gx + gy * gw; return pn[i] < clear && !water[i] && !solid[i]; };
  const zs = clamp(L.s / 0.8, 0.8, 1.7), items = [];
  const grid = new Map(); const spaced = (x, y, d) => { const cx = Math.floor(x / d), cy = Math.floor(y / d); for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const o = grid.get((cx + a) + ',' + (cy + b)); if (o && Math.hypot(o[0] - x, o[1] - y) < d) return false; } grid.set(cx + ',' + cy, [x, y]); return true; };
  const scatter = (n, spr, size, d, clear) => { for (let q = 0; q < n; q++) { const x = rnd() * w, y = rnd() * h; if (!free(x, y, clear)) continue; const sz = size * (0.75 + rnd() * 0.6) * zs; if (!spaced(x, y, d * zs * (sz / (size * zs)))) continue; items.push([y, spr[Math.floor(rnd() * spr.length)], x, y, sz]); } };
  const S = Math.round(40 * dpr);
  if (theme === 'stadium') {
    const sp = [treeSpr(S, '#78c06a', '#3f8f48', '#1f5a2c', 1), treeSpr(S, '#8ccf70', '#4a9a4a', '#235f2f', 2)];
    scatter(900, sp, 12, 9, 0.002);
  } else if (theme === 'desert') {
    scatter(220, [rockSpr(S, '#c98b5a', '#8b5430', 3), rockSpr(S, '#d9a070', '#9b6038', 4), rockSpr(S, '#b87a4e', '#7a4528', 5)], 11, 12, 0.02);
    scatter(120, [treeSpr(S, '#b9c070', '#7d9a4a', '#4a6a30', 6)], 7, 22, 0.02);
  } else if (theme === 'winter') {
    const sp = [pineSpr(S, '#2f7a52', '#1e5a3c', true), pineSpr(S, '#3a8a60', '#235f42', true), pineSpr(S, '#2a6e4a', '#1a5236', false)];
    scatter(1600, sp, 13, 8, 0.002); scatter(80, [rockSpr(S, '#aab6c8', '#6d7b92', 7), rockSpr(S, '#98a6bb', '#5f6d85', 8)], 11, 12, 0.02);
  } else if (theme === 'beach') {
    scatter(260, [palmSpr(Math.round(52 * dpr), '#3fae52', '#2a8a3e'), palmSpr(Math.round(52 * dpr), '#52c060', '#33994a')], 17, 20, 0.004);
    scatter(40, [rockSpr(S, '#9aa3a8', '#5d666c', 9)], 10, 16, 0.02);
  } else if (theme === 'forest') {
    const sp = [treeSpr(S, '#3f8f4c', '#1f5d30', '#0d3418', 11), treeSpr(S, '#4a9a52', '#25663a', '#0f3a1c', 12), treeSpr(S, '#357f44', '#194f2b', '#0a2c14', 13), pineSpr(S, '#2a6e3e', '#18482a', false)];
    scatter(5000, sp, 17, 8, 0.002);
  }
  // theme specifics
  if (theme === 'stadium') { // grandstands along straights + floodlights + tyre stacks
    const N = t.N, picks = [], used = [];
    for (let i = 0; i < N; i += 8) { let kmax = 0; for (let d = -14; d <= 14; d++) kmax = Math.max(kmax, Math.abs(t.K[(i + d + N) % N])); if (kmax < 0.004) picks.push(i); }
    for (const i of picks) { if (used.some((u) => Math.min(Math.abs(u - i), N - Math.abs(u - i)) < 70) || used.length >= 6) continue; used.push(i); }
    for (const i of used) for (const side of [1, -1]) { if (side === -1 && used.indexOf(i) % 2) continue; stand(g, L, t, i, side * (t.def.width / 2 + t.def.wallGap + 14), 18, dpr, rnd); }
  }
  if (theme === 'city' || theme === 'town') cityBlocks(g, L, t, T, dpr, rnd, free);
  items.sort((a, b) => a[0] - b[0]);
  for (const [, spr, x, y, sz] of items) g.drawImage(spr, x - sz * 0.45, y - sz * 0.43, sz, sz);
  if (theme === 'beach') { // umbrellas + boats
    for (let q = 0; q < 220; q++) { const x = rnd() * w, y = rnd() * h; const gx = Math.floor(x * sc), gy = Math.floor(y * sc); if (gx < 0 || gy < 0 || gx >= gw || gy >= gh) continue; const i = gx + gy * gw;
      if (!water[i] && pn[i] < 0.01 && T.aux && 0) continue; if (!water[i] || pn[i] > 0.0001) continue;
      if (q % 9) continue; boat(g, x, y, zs, rnd); }
  }
}
function stand(g, L, t, i, lane, depthM, dpr, rnd) {
  const [x, y] = L.P(i, lane), [x2, y2] = L.P(i + 12, lane), a = Math.atan2(y2 - y, x2 - x), len = 52 * L.s, dep = depthM * L.s * 0.8;
  g.save(); g.translate(x, y); g.rotate(a); g.fillStyle = 'rgba(0,0,0,.35)'; g.fillRect(-len / 2 + 4, -dep / 2 + 5, len, dep);
  g.fillStyle = '#2a3250'; g.fillRect(-len / 2, -dep / 2, len, dep);
  const rows = Math.max(3, Math.round(dep / 3)); for (let r = 0; r < rows; r++) { const yy = -dep / 2 + (r + 0.5) * (dep / rows);
    for (let c = 0; c < len / 2.4; c++) { g.fillStyle = ['#ff5f6a', '#ffd23f', '#5ac8ff', '#fff', '#a0a8c0', '#ff9a3c'][(rnd() * 6) | 0]; g.globalAlpha = 0.85; g.fillRect(-len / 2 + 1 + c * 2.4, yy - 0.8, 1.6, 1.6); } }
  g.globalAlpha = 1; g.fillStyle = 'rgba(225,232,250,.9)'; g.fillRect(-len / 2, -dep / 2, len, 2.2); g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(-len / 2, dep / 2 - 2, len, 2);
  g.strokeStyle = 'rgba(255,255,255,.35)'; g.lineWidth = 1; g.strokeRect(-len / 2, -dep / 2, len, dep); g.restore();
}
function boat(g, x, y, zs, rnd) {
  g.save(); g.translate(x, y); g.rotate(rnd() * 6.28); g.fillStyle = 'rgba(255,255,255,.35)'; g.beginPath(); g.moveTo(-5 * zs, 0); g.lineTo(-18 * zs, -3 * zs); g.lineTo(-18 * zs, 3 * zs); g.fill();
  g.fillStyle = '#fff'; g.beginPath(); g.ellipse(0, 0, 6 * zs, 2.4 * zs, 0, 0, 7); g.fill(); g.fillStyle = '#ff5f6a'; g.fillRect(-1 * zs, -1.2 * zs, 3 * zs, 2.4 * zs); g.restore();
}
function cityBlocks(g, L, t, T, dpr, rnd, free) {
  const k = T.k, sc = dpr / T.CELL, cs = 82 * L.s, st = 11 * L.s, off = [5 * L.s * 0, 0];
  // grid in map px mirrors the terrain street grid: pitch cs, street width st, offset (5,9) metres-cells
  const ox = (5 * T.CELL / dpr) % cs * -1 + 0, oy = (9 * T.CELL / dpr) % cs * -1 + 0; // cells->px
  const pitch = (82 * T.CELL) / dpr * (k * 0 + 1) * (L.s * 0 + 1); void pitch; void off; void ox; void oy; void st;
  const pc = (82 * T.CELL) / (dpr * 1) / (T.CELL / (dpr)) * 0 + (82 * k * T.CELL) / dpr; // pitch in px = 82 cells... (82*k is cells) -> px
  const P = (82 * k) * T.CELL / dpr, SW = 11 * k * T.CELL / dpr, X0 = -5 * k * T.CELL / dpr, Y0 = -9 * k * T.CELL / dpr; void pc; void cs;
  const roofs = ['#3a4272', '#434c82', '#2f3866', '#4b5490', '#38406e'], neon = ['#ff4fd8', '#34e0ff', '#ffd23f', '#8cff6a'];
  const list = [];
  for (let by = Y0 - P; by < L.h; by += P) for (let bx = X0 - P; bx < L.w; bx += P) {
    const x0 = bx + SW, y0 = by + SW, bw = P - SW, bh = P - SW;
    const pts = [[0.1, 0.1], [0.9, 0.1], [0.1, 0.9], [0.9, 0.9], [0.5, 0.5], [0.5, 0.1], [0.5, 0.9], [0.1, 0.5], [0.9, 0.5]];
    if (!pts.every(([u, v]) => free(x0 + bw * u, y0 + bh * v, 0.02))) continue;
    const nx = 1 + ((rnd() * 2) | 0), ny = 1 + ((rnd() * 2) | 0);
    for (let a = 0; a < nx; a++) for (let b = 0; b < ny; b++) { const m = 2.2, w = bw / nx - m * 2, hh = bh / ny - m * 2, x = x0 + (bw / nx) * a + m, y = y0 + (bh / ny) * b + m; list.push([x, y, w, hh, rnd()]); }
  }
  for (const [x, y, w, hh, r] of list) { const ht = 3 + r * 9;
    g.fillStyle = 'rgba(0,0,0,.4)'; g.beginPath(); g.moveTo(x + w, y + hh); g.lineTo(x + w + ht, y + hh + ht); g.lineTo(x + w + ht, y + ht); g.lineTo(x + ht, y + ht); g.lineTo(x, y + hh); g.closePath(); g.fill();
    g.fillStyle = roofs[(r * 5) | 0]; g.fillRect(x, y, w, hh); g.fillStyle = 'rgba(255,255,255,.14)'; g.fillRect(x, y, w, 1.5); g.fillRect(x, y, 1.5, hh);
    g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(x + w * 0.2, y + hh * 0.25, w * 0.25, hh * 0.25);
    if (r > 0.6) { g.strokeStyle = neon[(r * 40 | 0) % 4]; g.globalAlpha = 0.85; g.shadowColor = g.strokeStyle; g.shadowBlur = 6; g.lineWidth = 1.2; g.strokeRect(x + 1, y + 1, w - 2, hh - 2); g.shadowBlur = 0; g.globalAlpha = 1; } }
}

// ------------------------------------------------------------------ zone patterns
function zonePattern(type, dpr) {
  const S = 20 * dpr, c = canvas(S, S), g = c.getContext('2d'), r = rng(type.length * 977);
  if (type === 'ice') { const gr = g.createLinearGradient(0, 0, S, S); gr.addColorStop(0, '#c6f1ff'); gr.addColorStop(1, '#86cdf0'); g.fillStyle = gr; g.fillRect(0, 0, S, S);
    g.strokeStyle = 'rgba(255,255,255,.85)'; g.lineWidth = dpr * 0.9; for (let i = 0; i < 4; i++) { g.beginPath(); let x = r() * S, y = r() * S; g.moveTo(x, y); for (let k = 0; k < 3; k++) { x += (r() - 0.5) * S * 0.6; y += (r() - 0.5) * S * 0.6; g.lineTo(x, y); } g.stroke(); }
    g.fillStyle = 'rgba(255,255,255,.55)'; for (let i = 0; i < 3; i++) { const x = r() * S, y = r() * S, s = (2 + r() * 3) * dpr; g.beginPath(); g.moveTo(x, y - s); g.lineTo(x + s * 0.7, y + s * 0.6); g.lineTo(x - s * 0.7, y + s * 0.6); g.closePath(); g.fill(); } }
  else if (type === 'sand') { g.fillStyle = '#ebc17a'; g.fillRect(0, 0, S, S); for (let i = 0; i < 46; i++) { g.fillStyle = r() > 0.5 ? 'rgba(130,85,30,.5)' : 'rgba(255,240,190,.7)'; g.beginPath(); g.arc(r() * S, r() * S, (0.5 + r() * 0.9) * dpr, 0, 7); g.fill(); } }
  else { g.fillStyle = '#2f5fb8'; g.fillRect(0, 0, S, S); g.strokeStyle = 'rgba(190,220,255,.55)'; g.lineWidth = dpr; for (let i = -1; i < 4; i++) { g.beginPath(); g.moveTo(i * S / 3, S); g.lineTo(i * S / 3 + S * 0.7, 0); g.stroke(); }
    g.fillStyle = 'rgba(255,255,255,.35)'; for (let i = 0; i < 4; i++) { g.beginPath(); g.ellipse(r() * S, r() * S, 2.2 * dpr, 0.9 * dpr, 0.5, 0, 7); g.fill(); } }
  return c;
}

// ------------------------------------------------------------------ icons
export function drawPadIcon(g, x, y, a, sc = 1) {
  g.save(); g.translate(x, y); g.rotate(a); g.scale(sc, sc);
  g.shadowColor = '#ffb02e'; g.shadowBlur = 8; const gr = g.createLinearGradient(0, -6, 0, 6); gr.addColorStop(0, '#ffe066'); gr.addColorStop(1, '#ff9a1f');
  g.fillStyle = gr; g.beginPath(); g.roundRect(-8, -6, 16, 12, 3); g.fill(); g.shadowBlur = 0; g.strokeStyle = 'rgba(80,40,0,.85)'; g.lineWidth = 1; g.stroke();
  g.fillStyle = '#fff'; g.strokeStyle = 'rgba(120,60,0,.6)'; g.lineWidth = 0.6;
  for (let q = -1; q <= 1; q++) { g.beginPath(); g.moveTo(q * 4.2 - 2.2, -3.6); g.lineTo(q * 4.2 + 1.6, 0); g.lineTo(q * 4.2 - 2.2, 3.6); g.lineTo(q * 4.2 - 0.6, 0); g.closePath(); g.fill(); g.stroke(); }
  g.restore();
}
export function drawItemIcon(g, x, y, r = 4.2) {
  g.save(); g.translate(x, y); g.shadowColor = 'rgba(255,120,220,.9)'; g.shadowBlur = 6;
  const hexp = (R) => { g.beginPath(); for (let k = 0; k < 6; k++) { const a = -Math.PI / 2 + (k * Math.PI) / 3; k ? g.lineTo(Math.cos(a) * R, Math.sin(a) * R) : g.moveTo(Math.cos(a) * R, Math.sin(a) * R); } g.closePath(); };
  hexp(r); g.fillStyle = '#ff5fb0'; g.fill(); g.shadowBlur = 0;
  g.fillStyle = '#ffd23f'; g.beginPath(); g.moveTo(0, -r); g.lineTo(r * 0.87, -r * 0.5); g.lineTo(0, 0); g.lineTo(-r * 0.87, -r * 0.5); g.closePath(); g.fill();
  g.fillStyle = '#4fc3ff'; g.beginPath(); g.moveTo(0, 0); g.lineTo(r * 0.87, -r * 0.5); g.lineTo(r * 0.87, r * 0.5); g.lineTo(0, r); g.closePath(); g.fill();
  hexp(r); g.strokeStyle = 'rgba(255,255,255,.9)'; g.lineWidth = 0.8; g.stroke();
  g.fillStyle = '#fff'; g.font = `800 ${Math.max(4, r * 1.1)}px system-ui,sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('?', 0, r * 0.1); g.restore();
}
function zoneGlyph(g, type, x, y) {
  g.save(); g.translate(x, y); g.fillStyle = 'rgba(8,14,34,.85)'; g.beginPath(); g.arc(0, 0, 7.5, 0, 7); g.fill(); g.strokeStyle = ZONE_COLORS[type]; g.lineWidth = 1.4; g.stroke();
  g.strokeStyle = ZONE_COLORS[type]; g.fillStyle = ZONE_COLORS[type]; g.lineWidth = 1.2; g.lineCap = 'round';
  if (type === 'ice') for (let k = 0; k < 3; k++) { const a = (k * Math.PI) / 3; g.beginPath(); g.moveTo(Math.cos(a) * 4.2, Math.sin(a) * 4.2); g.lineTo(-Math.cos(a) * 4.2, -Math.sin(a) * 4.2); g.stroke(); }
  else if (type === 'wet') { g.beginPath(); g.moveTo(0, -4.4); g.quadraticCurveTo(4.2, 1, 0, 4); g.quadraticCurveTo(-4.2, 1, 0, -4.4); g.fill(); }
  else { g.beginPath(); g.moveTo(-4.4, 3); g.lineTo(-1, -3); g.lineTo(1.2, 0.5); g.lineTo(2.6, -1.4); g.lineTo(4.4, 3); g.closePath(); g.fill(); }
  g.restore();
}
function pill(g, x, y, text, bg, fg, size = 10, border) {
  g.save(); g.font = `800 ${size}px "Chakra Petch",Inter,system-ui,sans-serif`; const tw = g.measureText(text).width, ph = size + 6, pw = tw + 12;
  g.shadowColor = 'rgba(0,0,0,.55)'; g.shadowBlur = 6; g.shadowOffsetY = 2; g.fillStyle = bg; g.beginPath(); g.roundRect(x - pw / 2, y - ph / 2, pw, ph, ph / 2); g.fill(); g.shadowBlur = 0; g.shadowOffsetY = 0;
  if (border) { g.strokeStyle = border; g.lineWidth = 1.2; g.stroke(); } g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, x, y + 0.5); g.restore();
}

// ------------------------------------------------------------------ main painter
const BARRIER = { stadium: ['#d8e0f0', '#e03a4a'], desert: ['#c9965a', '#a8733c'], winter: ['#f2f8ff', '#b8cde8'], beach: ['#fff4dc', '#e8c58a'], forest: ['#7a5a38', '#5a4028'], city: ['#9aa6c8', '#6a76a0'], town: ['#e8e0d0', '#b5472f'] };

export function mapCanvas(trackId, w = 640, h = 400, { numbers = true, labels = true, dpr = 2, scenery: sceneryOn = true } = {}) {
  const t = getTrack(trackId), theme = t.theme in BARRIER ? t.theme : 'stadium', W = Math.round(w * dpr), H = Math.round(h * dpr);
  const cv = canvas(W, H), g = cv.getContext('2d'); g.imageSmoothingQuality = 'high';
  const pad = Math.max(26, Math.min(w, h) * 0.1), L = mapLayout(t, w, h, pad), s = L.s, N = t.N, rw = t.def.width;
  const seed = hashStr(trackId), rnd = rng(seed), noise = makeNoise(seed);
  const dbg = (n) => { if (window.__mapdbg) console.log('map', n, Math.round(performance.now())); };
  dbg('start');
  // 1. terrain
  const T = buildTerrain(L, t, W, H, dpr, theme, noise);
  dbg('terrain');
  g.drawImage(T.img, 0, 0, W, H);
  g.scale(dpr, dpr);
  { const gn = canvas(96 * dpr, 96 * dpr), gg = gn.getContext('2d'), r = rng(5); for (let i = 0; i < 900; i++) { gg.fillStyle = r() > 0.5 ? 'rgba(255,255,255,.07)' : 'rgba(0,0,0,.07)'; gg.fillRect(r() * 96 * dpr, r() * 96 * dpr, dpr, dpr); }
    const pat = g.createPattern(gn, 'repeat'); pat.setTransform(new DOMMatrix().scale(1 / dpr)); g.fillStyle = pat; g.fillRect(0, 0, w, h); }
  dbg('grain');
  if (sceneryOn) scenery(g, L, t, theme, T, dpr, rnd);
  dbg('scenery');
  // 2. track
  const lanePts = (lane, from = 0, to = N, step = 2) => { const a = []; for (let i = from; i <= to; i += step) a.push(L.P(i, lane)); if ((to - from) % step) a.push(L.P(to, lane)); return a; };
  const stroke = (pts, closed) => { g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); if (closed) g.closePath(); g.stroke(); };
  g.lineJoin = 'round'; g.lineCap = 'round';
  const centre = lanePts(0), rwp = rw * s, bw = Math.max(2.4, 1.7 * s);
  const [b1, b2] = BARRIER[theme];
  // drop shadow
  g.save(); g.shadowColor = 'rgba(0,0,0,.55)'; g.shadowBlur = 10; g.shadowOffsetX = 2; g.shadowOffsetY = 4; g.strokeStyle = 'rgba(0,0,0,.6)'; g.lineWidth = rwp + bw * 2 + 2; stroke(centre, true); g.restore();
  // barriers
  g.strokeStyle = 'rgba(10,14,30,.9)'; g.lineWidth = rwp + bw * 2 + 2; stroke(centre, true);
  g.strokeStyle = b1; g.lineWidth = rwp + bw * 2; stroke(centre, true);
  if (theme === 'stadium' || theme === 'city' || theme === 'town') { g.strokeStyle = b2; g.lineWidth = rwp + bw * 2; g.setLineDash([bw * 2.2, bw * 2.2]); g.lineCap = 'butt'; stroke(centre, true); g.setLineDash([]); g.lineCap = 'round'; }
  else { g.strokeStyle = b2; g.lineWidth = rwp + bw * 1.1; stroke(centre, true); }
  // sector-tinted neon guard line
  const sb = sectorBounds(t);
  for (let q = 0; q < 3; q++) for (const side of [-1, 1]) { g.save(); g.shadowColor = SECTOR_COLORS[q]; g.shadowBlur = 7; g.strokeStyle = SECTOR_COLORS[q]; g.globalAlpha = 0.9; g.lineWidth = 1.1; stroke(lanePts(side * (rw / 2 + bw / s + 0.5), sb[q], sb[q + 1]), false); g.restore(); }
  dbg('barriers');
  // asphalt
  g.strokeStyle = '#242938'; g.lineWidth = rwp; stroke(centre, true);
  g.strokeStyle = 'rgba(70,80,110,.45)'; g.lineWidth = rwp * 0.62; stroke(centre, true);
  g.strokeStyle = 'rgba(255,255,255,.07)'; g.lineWidth = rwp * 0.18; stroke(centre, true);
  // edge lines
  g.strokeStyle = 'rgba(255,255,255,.75)'; g.lineWidth = 1; for (const side of [-1, 1]) stroke(lanePts(side * (rw / 2 - 1.2)), true);
  // kerbs on corners
  { const Ks = new Float32Array(N); for (let i = 0; i < N; i++) { let a = 0; for (let d = -6; d <= 6; d++) a += t.K[(i + d + N) % N]; Ks[i] = a / 13; }
    const kw = Math.max(2.2, 1.7 * s), kl = Math.max(3, 2.6 * s); let i = 0;
    while (i < N) { const v = Ks[i]; if (Math.abs(v) < 0.0075) { i++; continue; } const sg = Math.sign(v); let j = i; while (j < N && Math.sign(Ks[j]) === sg && Math.abs(Ks[j]) >= 0.0075) j++;
      const a = i - 6, b = j + 6, sides = Math.abs(v) > 0.02 ? [-sg, sg] : [-sg];
      for (const side of sides) { const pts = lanePts(side * (rw / 2 - kw / s / 2), a, b, 1); g.lineCap = 'butt'; g.lineWidth = kw; g.strokeStyle = '#f4f6ff'; stroke(pts, false); g.strokeStyle = '#e8283c'; g.setLineDash([kl, kl]); stroke(pts, false); g.setLineDash([]); }
      g.lineCap = 'round'; i = j + 1; } }
  dbg('kerbs');
  // hazard zones
  for (const z of t.zones) { const pat = g.createPattern(zonePattern(z.type, dpr), 'repeat'); pat.setTransform(new DOMMatrix().scale(1 / dpr)); const pts = lanePts(0, z.i0, z.i1, 1);
    g.save(); g.lineCap = 'butt'; g.globalAlpha = 0.97; g.strokeStyle = pat; g.lineWidth = rwp * 0.9; stroke(pts, false); g.globalAlpha = 1; g.strokeStyle = ZONE_COLORS[z.type]; g.lineWidth = 1.2; g.shadowColor = ZONE_COLORS[z.type]; g.shadowBlur = 8;
    for (const side of [-1, 1]) stroke(lanePts(side * rw * 0.45, z.i0, z.i1, 1), false);
    for (const i of [z.i0, z.i1]) { const [x1, y1] = L.P(i, -rw * 0.45), [x2, y2] = L.P(i, rw * 0.45); g.setLineDash([3, 3]); g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); g.setLineDash([]); }
    g.restore(); }
  // direction arrows
  g.fillStyle = 'rgba(255,255,255,.65)';
  for (let i = 30; i < N - 10; i += Math.round(N / 10)) { const [x, y] = L.P(i), [x2, y2] = L.P(i + 3), a = Math.atan2(y2 - y, x2 - x); g.save(); g.translate(x, y); g.rotate(a); g.beginPath(); g.moveTo(5.5, 0); g.lineTo(-3, -5); g.lineTo(-0.5, 0); g.lineTo(-3, 5); g.closePath(); g.fill(); g.restore(); }
  dbg('arrows');
  // racing line
  const rl = racingLineOffsets(t);
  for (let q = 0; q < 3; q++) { const pts = []; for (let i = sb[q]; i <= sb[q + 1]; i += 2) pts.push(L.P(i, rl[i % N]));
    g.save(); g.shadowColor = SECTOR_COLORS[q]; g.shadowBlur = 9; g.strokeStyle = SECTOR_COLORS[q]; g.globalAlpha = 0.9; g.lineWidth = 2; g.lineCap = 'butt'; stroke(pts, false);
    g.shadowBlur = 0; g.strokeStyle = '#fff'; g.globalAlpha = 0.85; g.lineWidth = 0.9; g.setLineDash([2.5, 7]); stroke(pts, false); g.restore(); }
  // sector ticks
  for (let q = 0; q < 3; q++) { const i = sb[q], [x1, y1] = L.P(i, -rw / 2 - 2), [x2, y2] = L.P(i, rw / 2 + 2); if (q) { g.save(); g.strokeStyle = SECTOR_COLORS[q]; g.shadowColor = SECTOR_COLORS[q]; g.shadowBlur = 8; g.lineWidth = 2; g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); g.restore(); }
    if (labels) { const [lx, ly] = L.P(i + 8, rw / 2 + 12); pill(g, lx, ly, 'S' + (q + 1), 'rgba(10,15,34,.9)', SECTOR_COLORS[q], 9, SECTOR_COLORS[q]); } }
  // pads + item boxes
  const ir = clamp(1.9 * s + 1.8, 3.2, 5);
  for (const r of t.itemRows) for (const ln of r.lanes) { const [x, y] = L.P(r.idx, ln); drawItemIcon(g, x, y, ir); }
  for (const p of t.pads) { const [x, y] = L.P(p.idx, p.lane), [x2, y2] = L.P(p.idx + 4, p.lane); drawPadIcon(g, x, y, Math.atan2(y2 - y, x2 - x), 0.85); }
  for (const z of t.zones) { const [x, y] = L.P(Math.round((z.i0 + z.i1) / 2), rw / 2 + 11); if (labels) zoneGlyph(g, z.type, x, y); }
  dbg('icons');
  // corners
  if (numbers) cornerList(t).forEach((c, n) => {
    const sev = SEVERITY[severity(c.k)], [ax, ay] = L.P(c.i, c.dir * (rw / 2 + bw / s)), [x, y] = L.P(c.i, c.dir * (rw / 2 + 11 + sev.label.length * 0.0)), r = 9;
    g.save(); g.strokeStyle = 'rgba(255,255,255,.6)'; g.lineWidth = 1; g.beginPath(); g.moveTo(ax, ay); g.lineTo(x, y); g.stroke();
    g.shadowColor = sev.color; g.shadowBlur = 8; g.fillStyle = 'rgba(8,12,30,.95)'; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); g.shadowBlur = 0; g.strokeStyle = sev.color; g.lineWidth = 2; g.stroke();
    g.fillStyle = '#fff'; g.font = '800 10.5px "Chakra Petch",Inter,system-ui,sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(n + 1), x, y + 0.6);
    // severity chevrons (1-3 bars) + turn arrow: small bent arrow beside badge
    const [tx, ty] = L.P(c.i + 3, c.dir * (rw / 2 + 11)), ang = Math.atan2(ty - y, tx - x) * 0 + 0; void ang;
    g.translate(x, y + r + 5.5); g.fillStyle = sev.color; for (let q = 0; q <= severity(c.k); q++) g.fillRect(-6 + q * 3.2, -2, 2.2, 4); g.restore(); });
  // start / finish gantry
  { const [x, y] = L.P(0), [x2, y2] = L.P(3), a = Math.atan2(y2 - y, x2 - x);
    g.save(); g.translate(x, y); g.rotate(a);
    for (let r = 0; r < 2; r++) for (let c = 0; c < 8; c++) { g.fillStyle = (r + c) % 2 ? '#f8f8f8' : '#111'; g.fillRect(-3 + r * 3, -rwp / 2 + 1 + (c * (rwp - 2)) / 8, 3, (rwp - 2) / 8); }
    // grid slots
    g.strokeStyle = 'rgba(255,255,255,.55)'; g.lineWidth = 1; for (let q = 1; q <= 4; q++) for (const ln of [-0.25, 0.25]) { const bx = -q * 7 * s - 4; g.strokeRect(bx, ln * rwp - 3, 6 * s, 6); }
    // gantry
    g.fillStyle = 'rgba(0,0,0,.45)'; g.fillRect(-1.2 + 3, -rwp / 2 - 7 + 4, 4, rwp + 14);
    g.fillStyle = '#c8d2ee'; g.fillRect(-2.5, -rwp / 2 - 7, 5, rwp + 14); g.fillStyle = '#e8283c'; g.fillRect(-2.5, -rwp / 2 - 7, 5, 4); g.fillRect(-2.5, rwp / 2 + 3, 5, 4);
    g.fillStyle = '#34e0ff'; g.shadowColor = '#34e0ff'; g.shadowBlur = 8; g.fillRect(-0.7, -rwp / 2 + 3, 1.4, rwp - 6); g.restore();
    if (labels) pill(g, ...L.P(-6, -rw / 2 - 16 * 0 - 14), 'START / FINISH', 'rgba(255,210,63,.96)', '#1a1200', 9.5);
  }
  dbg('gantry');
  // 3. frame: vignette, border, compass, scale bar
  g.setTransform(1, 0, 0, 1, 0, 0); g.scale(dpr, dpr);
  const vg = g.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.38, w / 2, h / 2, Math.max(w, h) * 0.78); vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(2,6,20,.62)'); g.fillStyle = vg; g.fillRect(0, 0, w, h);
  g.strokeStyle = 'rgba(255,255,255,.16)'; g.lineWidth = 1; g.strokeRect(0.5, 0.5, w - 1, h - 1);
  if (labels) {
    const cx = w - 26, cy = 28; g.save(); g.translate(cx, cy); g.fillStyle = 'rgba(8,12,30,.7)'; g.beginPath(); g.arc(0, 0, 15, 0, 7); g.fill(); g.strokeStyle = 'rgba(255,255,255,.3)'; g.stroke();
    // world +z (north) is UP on this map
    g.fillStyle = '#ff5f6a'; g.beginPath(); g.moveTo(0, -11); g.lineTo(4, 0); g.lineTo(-4, 0); g.closePath(); g.fill(); g.fillStyle = '#e8eeff'; g.beginPath(); g.moveTo(0, 11); g.lineTo(4, 0); g.lineTo(-4, 0); g.closePath(); g.fill();
    g.restore();
    let m = 50; if (m * s < 36) m = 100; if (m * s > 110) m = 25; const bwid = m * s, bx = 16, by = h - 16;
    g.save(); g.fillStyle = 'rgba(8,12,30,.7)'; g.beginPath(); g.roundRect(bx - 6, by - 14, bwid + 44, 22, 6); g.fill(); g.strokeStyle = '#e8eeff'; g.lineWidth = 2; g.beginPath(); g.moveTo(bx, by - 3); g.lineTo(bx, by + 2); g.lineTo(bx + bwid, by + 2); g.lineTo(bx + bwid, by - 3); g.stroke();
    g.fillStyle = '#e8eeff'; g.font = '700 9.5px system-ui,sans-serif'; g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillText(m + ' m', bx + bwid + 6, by - 3); g.restore();
  }
  return cv;
}

const urlCache = new Map();
export function trackMap(trackId, w = 640, h = 400, opts = {}) {
  const { numbers = true } = opts, key = trackId + '|' + w + 'x' + h + '|' + numbers + '|' + (opts.labels ?? true);
  if (urlCache.has(key)) return urlCache.get(key);
  const url = mapCanvas(trackId, w, h, { numbers, labels: opts.labels ?? true, dpr: opts.dpr || 2 }).toDataURL('image/jpeg', 0.92);
  urlCache.set(key, url); return url;
}
// Pre-render maps one per idle slot so opening the track screen never stalls.
export function warmTrackMaps(ids, w = 640, h = 400) {
  const q = [...ids], step = () => { const id = q.shift(); if (!id) return; try { trackMap(id, w, h); } catch (e) { /* ignore */ } (window.requestIdleCallback || ((f) => setTimeout(f, 60)))(step); };
  (window.requestIdleCallback || ((f) => setTimeout(f, 200)))(step);
}
