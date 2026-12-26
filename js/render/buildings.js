// Downtown building kit: 8 building types, each with its own facade texture, palettes, proportions and roofline.
// Everything is instanced. One unit box per kind is scaled per building, and a patched shader scales the facade UVs from the
// instance scale, so the windows always tile in whole bays and floors, whatever the building's size.
import { THREE, canvasTex, mat4 } from './gfx.js';

const PI = Math.PI, PPM = 72;               // texture density: pixels per metre
const GROUND = 4.6;                         // shop-front storey height
const rnd = (n) => { let t = (n * 2654435761) >>> 0; t ^= t >>> 15; t = Math.imul(t, 2246822519) >>> 0; t ^= t >>> 13; return (t >>> 0) / 4294967296; };
const pickOf = (arr, n) => arr[Math.floor(rnd(n) * arr.length) % arr.length];

// ---------------------------------------------------------------- painting helpers
function brick(c, W, H, base, seed, mortar = '#bfb6a4') {
  const len = W / Math.max(1, Math.round(W / 15)), rows = Math.max(2, 2 * Math.round(H / 5 / 2)), ch = H / rows;
  c.fillStyle = mortar; c.fillRect(0, 0, W, H);
  for (let y = 0; y < rows; y++) {
    const off = (y % 2) * len / 2;
    for (let x = -1; x * len < W + len; x++) {
      const r = rnd(seed * 131 + x * 31 + y * 7);
      c.fillStyle = base; c.fillRect(x * len + off, y * ch, len - 1.3, ch - 1.2);
      c.fillStyle = r > 0.5 ? `rgba(255,232,205,${0.03 + r * 0.09})` : `rgba(0,0,0,${0.03 + (1 - r) * 0.13})`;
      c.fillRect(x * len + off, y * ch, len - 1.3, ch - 1.2);
    }
  }
}
function ashlar(c, W, H, base, seed) {
  c.fillStyle = base; c.fillRect(0, 0, W, H);
  const rows = Math.max(2, 2 * Math.round(H / 40 / 2)), ch = H / rows, cols = Math.max(1, Math.round(W / 82)), cw = W / cols;
  for (let y = 0; y < rows; y++) for (let x = -1; x < cols + 1; x++) {
    const off = (y % 2) * cw / 2, r = rnd(seed * 17 + x * 13 + y * 5);
    c.fillStyle = r > 0.5 ? `rgba(255,255,245,${0.04 + r * 0.06})` : `rgba(60,50,30,${0.03 + (1 - r) * 0.07})`; c.fillRect(x * cw + off, y * ch, cw, ch);
  }
  c.strokeStyle = 'rgba(60,50,35,.28)'; c.lineWidth = 1.4;
  for (let y = 0; y <= rows; y++) { c.beginPath(); c.moveTo(0, y * ch); c.lineTo(W, y * ch); c.stroke(); }
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) { const xx = x * cw + (y % 2) * cw / 2; c.beginPath(); c.moveTo(xx, y * ch); c.lineTo(xx, y * ch + ch); c.stroke(); }
}
function pane(c, x, y, w, h, a, b, lit = false) {
  const g = c.createLinearGradient(0, y, 0, y + h); g.addColorStop(0, a); g.addColorStop(0.55, b); g.addColorStop(1, a);
  c.fillStyle = g; c.fillRect(x, y, w, h);
  c.fillStyle = 'rgba(190,222,255,.24)'; c.beginPath(); c.moveTo(x, y); c.lineTo(x + w * 0.75, y); c.lineTo(x, y + h * 0.6); c.fill();
}
const blank = (c, W, H) => { c.fillStyle = '#000'; c.fillRect(0, 0, W, H); };

// ---------------------------------------------------------------- building types
// draw(c, W, H, palette, seed, mask): when mask is true only glass is painted (white on black); the shader uses it to vary reflections.
const ST = {
  // 1850s-1890s brick commercial blocks: tall arched windows, hood moulds, bracketed tin cornice (e.g. Blackstone Building, 118 S Dubuque)
  italianate: {
    bay: 3.4, bays: 1, fh: 3.8, floors: [2, 4], n: [3, 6], dep: [16, 22], rough: 0.9,
    pals: [{ wall: '#9a4a33', trim: '#e8dfc8', glass: '#26354e' }, { wall: '#8a3e2c', trim: '#cbbf9d', glass: '#1f2c42' }, { wall: '#a65a3a', trim: '#3f5d4a', glass: '#27374f' }, { wall: '#7d4a3a', trim: '#e1d6bd', glass: '#2a3548' }, { wall: '#b27a52', trim: '#efe6d0', glass: '#2d3b52' }],
    draw(c, W, H, p, seed, m) {
      if (m) blank(c, W, H); else brick(c, W, H, p.wall, seed);
      const ww = W * 0.42, wx = (W - ww) / 2, wy = H * 0.14, wh = H * 0.62, r = ww / 2;
      const path = (ox = 0, oy = 0, gr = 0) => { c.beginPath(); c.moveTo(wx - gr + ox, wy + wh + gr + oy); c.lineTo(wx - gr + ox, wy + r + oy); c.arc(W / 2 + ox, wy + r + oy, r + gr, PI, 0); c.lineTo(wx + ww + gr + ox, wy + wh + gr + oy); c.closePath(); };
      if (m) { path(); c.fillStyle = '#fff'; c.fill(); return; }
      path(4, 4, 0); c.fillStyle = 'rgba(0,0,0,.32)'; c.fill();
      path(0, 0, 6); c.fillStyle = p.trim; c.fill();
      path(); const g = c.createLinearGradient(0, wy, 0, wy + wh); g.addColorStop(0, p.glass); g.addColorStop(0.55, '#0f1a2a'); g.addColorStop(1, p.glass); c.fillStyle = g; c.fill();
      c.save(); path(); c.clip(); c.fillStyle = 'rgba(185,218,255,.26)'; c.beginPath(); c.moveTo(wx, wy); c.lineTo(wx + ww * 0.8, wy); c.lineTo(wx, wy + wh * 0.62); c.fill(); c.restore();
      c.fillStyle = p.trim; c.fillRect(W / 2 - 2, wy, 4, wh); c.fillRect(wx, wy + wh * 0.48, ww, 4); c.fillRect(wx, wy + r - 2, ww, 3);
      c.fillRect(wx - 10, wy + wh + 5, ww + 20, 8);
      c.fillRect(0, H - 9, W, 9); c.fillStyle = 'rgba(0,0,0,.2)'; c.fillRect(0, H - 14, W, 5);
    },
    cornice: true,
    shop: (p, a) => ({ wall: p.wall, pier: '#1f2d27', pierW: 0.07, band: '#2a2420', letters: '#e9d9a8', bandH: 0.13, trans: true, awn: a, frame: '#1e2a24', glassTop: '#243348', glassBot: '#101a28', bulk: '#2b2019', bulkH: 0.1 }),
  },
  // 1900s-1920s Chicago-commercial: buff brick, wide tripartite windows, terracotta spandrels, flat parapet (College Block, Jefferson Bldg era)
  chicago: {
    bay: 4.8, bays: 1, fh: 3.7, floors: [3, 6], n: [3, 5], dep: [18, 24], rough: 0.88,
    pals: [{ wall: '#c8b58c', trim: '#efe6d2', span: '#8c6f4a', glass: '#27364c' }, { wall: '#d4c59a', trim: '#f3ecd9', span: '#9a7d55', glass: '#2b3a50' }, { wall: '#b89c6c', trim: '#e6dcc3', span: '#6e5538', glass: '#223048' }, { wall: '#a9532f', trim: '#e4d8bb', span: '#5a3a2a', glass: '#233047' }, { wall: '#bdb59f', trim: '#f0eadb', span: '#7c735e', glass: '#2a384e' }],
    draw(c, W, H, p, seed, m) {
      const x0 = W * 0.1, ww = W * 0.8, wy = H * 0.1, wh = H * 0.6, side = ww * 0.22, mid = ww - 2 * side;
      if (m) { blank(c, W, H); c.fillStyle = '#fff'; c.fillRect(x0 + side, wy + wh * 0.2, mid, wh * 0.8); c.fillRect(x0, wy + wh * 0.2, side, wh * 0.8); c.fillRect(x0 + side + mid, wy + wh * 0.2, side, wh * 0.8); return; }
      brick(c, W, H, p.wall, seed, '#c4baa6');
      c.fillStyle = 'rgba(0,0,0,.3)'; c.fillRect(x0 - 3, wy - 2, ww + 6, wh + 6);
      c.fillStyle = p.trim; c.fillRect(x0 - 7, wy - 8, ww + 14, 9);
      pane(c, x0 + side, wy + wh * 0.2, mid, wh * 0.8, p.glass, '#101b2c'); pane(c, x0, wy + wh * 0.2, side, wh * 0.8, p.glass, '#101b2c'); pane(c, x0 + side + mid, wy + wh * 0.2, side, wh * 0.8, p.glass, '#101b2c');
      for (let k = 0; k < 3; k++) { const tx = k === 1 ? x0 + side : k === 0 ? x0 : x0 + side + mid, tw = k === 1 ? mid : side; pane(c, tx, wy, tw, wh * 0.18, '#2c4560', '#1b2f48'); c.fillStyle = p.trim; for (let q = 1; q < (k === 1 ? 5 : 2); q++) c.fillRect(tx + tw * q / (k === 1 ? 5 : 2) - 1.5, wy, 3, wh * 0.18); }
      c.fillStyle = p.trim; c.fillRect(x0, wy + wh * 0.19, ww, 4); c.fillRect(x0 + side - 3, wy, 6, wh); c.fillRect(x0 + side + mid - 3, wy, 6, wh); c.fillRect(x0 - 3, wy, 6, wh); c.fillRect(x0 + ww - 3, wy, 6, wh);
      c.fillRect(x0 - 9, wy + wh + 3, ww + 18, 8);
      c.fillStyle = p.span; c.fillRect(x0, wy + wh + 11, ww, H * 0.14); c.fillStyle = 'rgba(255,240,210,.22)'; c.fillRect(x0 + 8, wy + wh + 18, ww - 16, 3);
      for (let k = 0; k < 3; k++) { c.beginPath(); c.arc(x0 + ww * (0.2 + k * 0.3), wy + wh + 11 + H * 0.07, H * 0.034, 0, PI * 2); c.fillStyle = p.trim; c.fill(); }
      c.fillStyle = p.trim; c.fillRect(0, H - 8, W, 8); c.fillStyle = 'rgba(0,0,0,.18)'; c.fillRect(0, H - 13, W, 5);
    },
    parapet: true,
    shop: (p, a) => ({ wall: p.wall, pier: p.trim, pierW: 0.1, band: '#3a2c20', letters: '#f1e2b0', bandH: 0.14, trans: true, awn: a, frame: '#2a211a', glassTop: '#2a3a52', glassBot: '#111c2c', bulk: '#4a3a2c', bulkH: 0.09 }),
  },
  // 1930s Art Deco / Moderne: cream limestone & terracotta, vertical piers, zig-zag spandrels, stepped parapet
  deco: {
    bay: 3.9, bays: 1, fh: 3.8, floors: [3, 5], n: [3, 6], dep: [18, 22], rough: 0.8,
    pals: [{ wall: '#e6dcc2', trim: '#f4eedb', acc: '#2f6f6a', glass: '#25354b' }, { wall: '#ece8dc', trim: '#fbf8ee', acc: '#6a2d35', glass: '#283850' }, { wall: '#c9c5b8', trim: '#e6e2d6', acc: '#2d3f55', glass: '#22334a' }],
    draw(c, W, H, p, seed, m) {
      const wx = W * 0.25, ww = W * 0.5, wy = H * 0.1, wh = H * 0.62;
      if (m) { blank(c, W, H); c.fillStyle = '#fff'; c.fillRect(wx, wy, ww, wh); return; }
      ashlar(c, W, H, p.wall, seed);
      c.fillStyle = p.trim; c.fillRect(0, 0, W * 0.15, H); c.fillRect(W * 0.85, 0, W * 0.15, H);
      c.strokeStyle = 'rgba(0,0,0,.18)'; c.lineWidth = 2; for (let k = 1; k < 4; k++) { c.beginPath(); c.moveTo(W * 0.15 * k / 4, 0); c.lineTo(W * 0.15 * k / 4, H); c.moveTo(W - W * 0.15 * k / 4, 0); c.lineTo(W - W * 0.15 * k / 4, H); c.stroke(); }
      c.fillStyle = 'rgba(0,0,0,.34)'; c.fillRect(wx - 3, wy - 2, ww + 8, wh + 6);
      for (let k = 0; k < 3; k++) pane(c, wx + k * ww / 3 + 2, wy, ww / 3 - 4, wh, p.glass, '#0e1928');
      c.fillStyle = p.trim; c.fillRect(wx - 6, wy - 7, ww + 12, 7); c.fillRect(wx - 6, wy + wh, ww + 12, 7);
      c.fillStyle = p.acc; c.fillRect(W * 0.15, wy + wh + 7, W * 0.7, H - (wy + wh + 7) - 7);
      c.strokeStyle = p.trim; c.lineWidth = 3; c.beginPath(); const zy = wy + wh + 7 + (H - wy - wh - 14) / 2, za = (H - wy - wh - 14) * 0.3; c.moveTo(W * 0.15, zy); for (let k = 0; k <= 8; k++) c.lineTo(W * 0.15 + W * 0.7 * k / 8, zy + (k % 2 ? za : -za)); c.stroke();
      c.fillStyle = p.trim; c.fillRect(0, H - 7, W, 7);
    },
    stepped: true,
    shop: (p, a) => ({ wall: p.wall, pier: '#15171a', pierW: 0.06, band: '#15171a', letters: '#e7d8a3', bandH: 0.15, trans: false, awn: null, frame: '#9a9a96', glassTop: '#26364c', glassBot: '#0f1927', bulk: '#15171a', bulkH: 0.12 }),
  },
  // 1950s-70s low commercial: ribbon windows, brick piers, concrete slab edges
  mid: {
    bay: 5.2, bays: 1, fh: 3.4, floors: [2, 3], n: [2, 5], dep: [18, 26], rough: 0.92,
    pals: [{ wall: '#8a5a44', trim: '#c9c3b6', glass: '#2a3a4c' }, { wall: '#b0a48c', trim: '#d6d1c4', glass: '#2c3b4d' }, { wall: '#6f7378', trim: '#a8abae', glass: '#26343f' }, { wall: '#a2453a', trim: '#d2cdc0', glass: '#2a3748' }],
    draw(c, W, H, p, seed, m) {
      const px = W * 0.07, wy = H * 0.3, wh = H * 0.42;
      if (m) { blank(c, W, H); c.fillStyle = '#fff'; c.fillRect(px, wy, W - 2 * px, wh); return; }
      if (p.wall === '#6f7378') { c.fillStyle = p.wall; c.fillRect(0, 0, W, H); c.fillStyle = 'rgba(0,0,0,.08)'; for (let k = 0; k < 6; k++) c.fillRect(0, k * H / 6, W, 2); } else brick(c, W, H, p.wall, seed);
      c.fillStyle = p.trim; c.fillRect(0, 0, W, H * 0.12); c.fillRect(0, H - H * 0.1, W, H * 0.1);
      pane(c, px, wy, W - 2 * px, wh, p.glass, '#0f1b29');
      c.fillStyle = '#b9bcbf'; for (let k = 0; k <= 3; k++) c.fillRect(px + (W - 2 * px) * k / 3 - 2, wy, 4, wh); c.fillRect(px, wy + wh * 0.62, W - 2 * px, 3); c.fillRect(px, wy - 2, W - 2 * px, 4); c.fillRect(px, wy + wh - 2, W - 2 * px, 4);
      c.fillStyle = 'rgba(0,0,0,.25)'; c.fillRect(0, H * 0.12, W, 4);
    },
    slab: true,
    shop: (p, a) => ({ wall: p.wall, pier: p.wall, pierW: 0.08, band: '#cbc6b8', letters: '#3a3a3a', bandH: 0.15, trans: false, awn: a, frame: '#aeb2b6', glassTop: '#2e4056', glassBot: '#142030', bulk: '#8e8b82', bulkH: 0.06 }),
  },
  // 2005-2020 towers (Plaza Towers, The Chauncey, Park@201): glass curtain wall over a podium
  glass: {
    bay: 3.2, bays: 1, fh: 3.5, floors: [6, 11], n: [5, 8], dep: [20, 26], rough: 0.32, metal: 0.25,
    pals: [{ sky: '#6f9cc6', deep: '#1c3a58', span: '#27435f', frame: '#1c2128' }, { sky: '#65aaa2', deep: '#184744', span: '#255f5a', frame: '#1a2224' }, { sky: '#8b9eb0', deep: '#2c3844', span: '#3b4855', frame: '#20252b' }, { sky: '#b09a74', deep: '#4a3a28', span: '#5c4a35', frame: '#241f1a' }],
    draw(c, W, H, p, seed, m) {
      const gh = H * 0.78;
      if (m) { blank(c, W, H); c.fillStyle = '#fff'; c.fillRect(0, 0, W, gh); return; }
      const g = c.createLinearGradient(0, 0, 0, gh); g.addColorStop(0, p.sky); g.addColorStop(1, p.deep); c.fillStyle = g; c.fillRect(0, 0, W, gh);
      c.fillStyle = 'rgba(255,255,255,.16)'; c.beginPath(); c.moveTo(0, gh); c.lineTo(W * 0.5, 0); c.lineTo(W * 0.78, 0); c.lineTo(W * 0.28, gh); c.fill();
      c.fillStyle = p.span; c.fillRect(0, gh, W, H - gh); c.fillStyle = 'rgba(255,255,255,.1)'; c.fillRect(0, gh, W, 3);
      c.fillStyle = p.frame; c.fillRect(0, 0, 4, H); c.fillRect(W / 2 - 1.5, 0, 3, gh); c.fillRect(0, gh - 3, W, 5); c.fillRect(0, H - 3, W, 3);
    },
    cap: true, mech: true, tiers: true,
    shop: (p, a) => ({ wall: p.span, pier: p.frame, pierW: 0.03, band: p.frame, letters: '#cfd6dd', bandH: 0.1, trans: false, awn: null, frame: p.frame, glassTop: p.sky, glassBot: p.deep, bulk: p.frame, bulkH: 0.03 }),
  },
  // 2010s mixed-use apartments: brick or panel, big punched windows, accent fins
  contemp: {
    bay: 3.4, bays: 2, fh: 3.3, floors: [4, 7], n: [2, 4], dep: [18, 24], rough: 0.7, metal: 0.05,
    pals: [{ wall: '#a85a45', panel: '#2d3138', acc: '#c9a35e', glass: '#1d2a3c' }, { wall: '#e4e1d8', panel: '#5b6b73', acc: '#8a5a3a', glass: '#1f2d3f' }, { wall: '#6d7378', panel: '#1f2226', acc: '#cfd3d6', glass: '#1b2837' }, { wall: '#c9bda4', panel: '#3d4a44', acc: '#a85a45', glass: '#1f2d3d' }],
    draw(c, W, H, p, seed, m) {
      const wins = [[W * 0.07, W * 0.3], [W * 0.5, W * 0.3]], wy = H * 0.1, wh = H * 0.66;
      if (m) { blank(c, W, H); c.fillStyle = '#fff'; for (const [x, w] of wins) c.fillRect(x, wy, w, wh); return; }
      if (p.wall === '#a85a45') brick(c, W, H, p.wall, seed); else { c.fillStyle = p.wall; c.fillRect(0, 0, W, H); c.fillStyle = 'rgba(0,0,0,.05)'; for (let k = 0; k < 8; k++) c.fillRect(W * k / 8, 0, 2, H); }
      c.fillStyle = p.panel; c.fillRect(0, H * 0.78, W, H * 0.22);
      c.fillStyle = p.acc; c.fillRect(W * 0.9, 0, W * 0.1, H);
      wins.forEach(([x, w], i) => { c.fillStyle = 'rgba(0,0,0,.3)'; c.fillRect(x - 3, wy - 2, w + 8, wh + 6); pane(c, x, wy, w, wh, p.glass, '#0c1520'); c.fillStyle = p.panel; c.fillRect(x - 4, wy - 4, w + 8, 5); c.fillRect(x + w / 2 - 1.5, wy, 3, wh); if (i === 1) { c.fillStyle = 'rgba(210,215,220,.55)'; c.fillRect(x - 6, wy + wh * 0.72, w + 12, 3); for (let k = 0; k <= 8; k++) c.fillRect(x - 6 + (w + 12) * k / 8, wy + wh * 0.72, 2, wh * 0.28); } });
    },
    cap: true, mech: true, tiers: true,
    shop: (p, a) => ({ wall: p.wall, pier: p.wall, pierW: 0.05, band: p.panel, letters: '#d9dde0', bandH: 0.14, trans: false, awn: null, frame: '#23272c', glassTop: '#2b4056', glassBot: '#111c2a', bulk: p.panel, bulkH: 0.05 }),
  },
  // municipal parking ramps: concrete decks with open sides
  ramp: {
    bay: 5, bays: 1, fh: 3.0, floors: [4, 6], n: [5, 7], dep: [22, 28], rough: 0.95,
    pals: [{ wall: '#a8a69f' }, { wall: '#8f9094' }, { wall: '#b8b3a6' }],
    draw(c, W, H, p, seed, m) {
      const oy = H * 0.12, oh = H * 0.62;
      if (m) { blank(c, W, H); c.fillStyle = '#fff'; c.fillRect(W * 0.08, oy, W * 0.92, oh); return; }
      c.fillStyle = p.wall; c.fillRect(0, 0, W, H); c.fillStyle = 'rgba(0,0,0,.06)'; for (let k = 0; k < 40; k++) c.fillRect(rnd(k + seed) * W, rnd(k * 3 + seed) * H, 3 + rnd(k) * 12, 2);
      const g = c.createLinearGradient(0, oy, 0, oy + oh); g.addColorStop(0, '#0c0e11'); g.addColorStop(1, '#2d3137'); c.fillStyle = g; c.fillRect(W * 0.08, oy, W * 0.92, oh);
      for (let k = 0; k < 3; k++) { c.fillStyle = ['#6a6f78', '#7a3030', '#cfd3d8', '#2f4a6a', '#b8b8b8'][Math.floor(rnd(seed + k * 7) * 5)]; c.fillRect(W * (0.2 + k * 0.27), oy + oh - 20, 34, 14); }
      c.fillStyle = 'rgba(255,255,255,.18)'; c.fillRect(W * 0.08, oy + oh * 0.8, W * 0.92, 3);
      c.fillStyle = p.wall; c.fillRect(0, oy, W * 0.08, oh);
      c.fillStyle = 'rgba(255,255,255,.14)'; c.fillRect(0, H * 0.76, W, 6); c.fillStyle = 'rgba(0,0,0,.28)'; c.fillRect(0, H * 0.76 + 6, W, 8);
    },
    cap: true, stair: true,
    shop: (p, a) => ({ wall: p.wall, pier: p.wall, pierW: 0.08, band: '#d8d6cf', letters: '#2a3a8a', bandH: 0.12, trans: false, awn: null, frame: '#222', glassTop: '#0d0f12', glassBot: '#1d2025', bulk: p.wall, bulkH: 0.02 }),
  },
  // 1890-1930 wood-frame houses on the fringes
  house: {
    bay: 3.0, bays: 1, fh: 3.0, ground: 0, floors: [2, 2], n: [3, 4], dep: [9, 12], rough: 0.9, house: true,
    pals: [{ wall: '#e8e6df', trim: '#f6f3ec', sh: '#2d4a3a', glass: '#1f2c3d' }, { wall: '#9fae98', trim: '#f2efe6', sh: '#2d3f33', glass: '#202d3d' }, { wall: '#e3cf8a', trim: '#f7f3e4', sh: '#6b2b28', glass: '#1f2b3b' }, { wall: '#7f93a8', trim: '#f1f1ee', sh: '#1f3552', glass: '#1d2a3b' }, { wall: '#a4a29b', trim: '#f3f1ea', sh: '#2a2a2a', glass: '#1f2b3a' }, { wall: '#b8a48a', trim: '#efe9dc', sh: '#3b2f26', glass: '#202c3b' }, { wall: '#c9d3d9', trim: '#f6f6f3', sh: '#38526b', glass: '#1f2b3a' }],
    draw(c, W, H, p, seed, m) {
      const wx = W * 0.3, ww = W * 0.4, wy = H * 0.2, wh = H * 0.52;
      if (m) { blank(c, W, H); c.fillStyle = '#fff'; c.fillRect(wx, wy, ww, wh); return; }
      c.fillStyle = p.wall; c.fillRect(0, 0, W, H);
      for (let y = 0; y < H; y += 10) { c.fillStyle = 'rgba(0,0,0,.14)'; c.fillRect(0, y + 8, W, 2); c.fillStyle = 'rgba(255,255,255,.08)'; c.fillRect(0, y, W, 2); }
      c.fillStyle = p.sh; c.fillRect(wx - W * 0.11, wy, W * 0.09, wh); c.fillRect(wx + ww + W * 0.02, wy, W * 0.09, wh);
      c.fillStyle = p.trim; c.fillRect(wx - 7, wy - 9, ww + 14, wh + 18);
      pane(c, wx, wy, ww, wh, p.glass, '#0f1a2a'); c.fillStyle = p.trim; c.fillRect(wx + ww / 2 - 2, wy, 4, wh); c.fillRect(wx, wy + wh * 0.5 - 2, ww, 4); c.fillRect(wx - 10, wy + wh + 8, ww + 20, 6);
      c.fillStyle = p.trim; c.fillRect(0, 0, 6, H); c.fillRect(W - 6, 0, 6, H);
    },
    shop: () => null,
  },
};

const ZONES = {
  core: { italianate: 34, chicago: 22, deco: 10, mid: 8, contemp: 14, glass: 4, ramp: 5 },
  campus: { mid: 30, chicago: 22, deco: 16, contemp: 16, ramp: 8, glass: 4, italianate: 4 },
  mid: { italianate: 8, chicago: 10, deco: 8, mid: 20, contemp: 26, glass: 8, ramp: 8, house: 12 },
  outer: { house: 64, contemp: 10, mid: 12, italianate: 6, deco: 4, chicago: 4 },
};
export const zoneOf = (rx, rz) => {
  if (rx > -10 && rx < 240 && rz > -350 && rz < 30) return 'core';
  if (rx < -190 && rz > -430) return 'campus';
  if (rx > -330 && rx < 440 && rz > -520 && rz < 340) return 'mid';
  return 'outer';
};

// ---------------------------------------------------------------- materials
const matCache = new Map();
function patch(mat, { bay, floor, ground, mask }) {
  mat.customProgramCacheKey = () => `bld${bay.toFixed(2)}_${floor.toFixed(2)}_${ground.toFixed(2)}${mask ? 'm' : ''}`;
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.winMask = { value: mask };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vInstXZ;')
      .replace('#include <uv_vertex>', `#include <uv_vertex>
#if defined( USE_MAP ) && defined( USE_INSTANCING )
{ vec3 bs = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
  float hs = abs(normal.x) > 0.5 ? bs.z : bs.x;
  if (abs(normal.y) > 0.5) vMapUv = vec2(0.03, 0.03);
  else vMapUv = vec2(uv.x * max(1.0, floor(hs / ${bay.toFixed(3)} + 0.5)), (instanceMatrix[3].y + uv.y * bs.y - ${ground.toFixed(3)}) / ${floor.toFixed(3)});
  vInstXZ = instanceMatrix[3].xz; }
#else
vInstXZ = vec2(0.0);
#endif`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vInstXZ;\nuniform sampler2D winMask;\nfloat bh(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }')
      .replace('#include <map_fragment>', `#include <map_fragment>
#ifdef USE_MAP
{ float wm = texture2D(winMask, vMapUv).r; vec2 cell = floor(vMapUv + 0.0005) + vInstXZ * 0.137; float h1 = bh(cell), h2 = bh(cell + 7.3);
  diffuseColor.rgb *= mix(0.95 + 0.1 * h1, 0.5 + 1.9 * h1 * h1 + 0.35 * step(0.86, h2), wm); }
#endif`);
  };
}
function tex(W, H, fn, aniso = 8) { return canvasTex(W, H, (c, w, h) => fn(c, w, h), { aniso }); }

function bodyMat(style, pi) {
  const k = `b_${style}_${pi}`; if (matCache.has(k)) return matCache.get(k);
  const s = ST[style], p = s.pals[pi], W = Math.round(s.bay * s.bays * PPM), H = Math.round(s.fh * PPM), seed = pi * 7 + style.length;
  const map = tex(W, H, (c, w, h) => s.draw(c, w, h, p, seed, false)), mask = tex(W, H, (c, w, h) => s.draw(c, w, h, p, seed, true), 2); mask.colorSpace = THREE.NoColorSpace;
  const mat = new THREE.MeshStandardMaterial({ map, roughness: s.rough, metalness: s.metal || 0 });
  patch(mat, { bay: s.bay * s.bays, floor: s.fh, ground: s.ground === undefined ? GROUND : s.ground, mask }); matCache.set(k, mat); return mat;
}
function shopFront(c, W, H, o, m, seed) {
  const px = o.pierW * W, bandH = o.bandH * H, tH = o.trans ? 0.13 * H : 0, bulkH = o.bulkH * H, gy = bandH + tH, gh = H - bandH - tH - bulkH;
  if (m) { blank(c, W, H); c.fillStyle = '#fff'; c.fillRect(px, gy, W - 2 * px, gh); if (o.trans) c.fillRect(px, bandH, W - 2 * px, tH); return; }
  c.fillStyle = o.wall; c.fillRect(0, 0, W, H);
  c.fillStyle = o.band; c.fillRect(0, 0, W, bandH); c.fillStyle = 'rgba(255,255,255,.16)'; c.fillRect(0, bandH - 3, W, 3);
  c.fillStyle = o.letters; for (let k = 0; k < 6; k++) { const bw = W * (0.04 + rnd(seed + k) * 0.05); c.fillRect(W * 0.14 + k * W * 0.12, bandH * 0.3, bw, bandH * 0.4); }
  const g = c.createLinearGradient(0, gy, 0, gy + gh); g.addColorStop(0, o.glassTop); g.addColorStop(1, o.glassBot); c.fillStyle = g; c.fillRect(px, gy, W - 2 * px, gh);
  c.fillStyle = 'rgba(255,214,150,.15)'; c.fillRect(px + 8, gy + gh * 0.5, W - 2 * px - 16, 4); c.fillRect(px + 8, gy + gh * 0.74, W - 2 * px - 16, 4);
  c.fillStyle = 'rgba(190,222,255,.2)'; c.beginPath(); c.moveTo(px, gy); c.lineTo(px + (W - 2 * px) * 0.6, gy); c.lineTo(px, gy + gh * 0.7); c.fill();
  c.strokeStyle = o.frame; c.lineWidth = 5; c.strokeRect(px, gy, W - 2 * px, gh); c.beginPath(); c.moveTo(W / 2, gy); c.lineTo(W / 2, gy + gh); c.stroke();
  if (o.trans) { c.fillStyle = o.frame; c.fillRect(px, bandH + tH - 3, W - 2 * px, 5); for (let k = 1; k < 4; k++) c.fillRect(px + (W - 2 * px) * k / 4 - 1.5, bandH, 3, tH); }
  c.fillStyle = o.pier; c.fillRect(0, bandH, px, H - bandH); c.fillRect(W - px, bandH, px, H - bandH);
  c.fillStyle = o.bulk; c.fillRect(px, H - bulkH, W - 2 * px, bulkH);
  if (o.awn) { const ay = bandH + 2, ah = H * 0.15; c.fillStyle = o.awn; c.fillRect(0, ay, W, ah); c.fillStyle = '#f3ede0'; for (let x = 0; x < W; x += W / 6) c.fillRect(x + W / 12, ay, W / 12, ah); c.fillStyle = o.awn; for (let x = 0; x < W; x += W / 12) { c.beginPath(); c.arc(x + W / 24, ay + ah, W / 24, 0, PI); c.fill(); }
    const sg = c.createLinearGradient(0, ay + ah, 0, ay + ah + 26); sg.addColorStop(0, 'rgba(0,0,0,.4)'); sg.addColorStop(1, 'rgba(0,0,0,0)'); c.fillStyle = sg; c.fillRect(0, ay + ah + W / 24, W, 26); }
}
const AWN = [null, '#b3262e', '#1f4d8a', '#1d6a46', '#7a1f6b'];
function baseMat(style, pi, ai) {
  const s = ST[style]; if (s.house) return null;
  const k = `s_${style}_${pi}_${ai}`; if (matCache.has(k)) return matCache.get(k);
  const o = s.shop(s.pals[pi], AWN[ai]), W = Math.round(s.bay * s.bays * PPM), H = Math.round(GROUND * PPM), seed = pi * 5 + ai + 11;
  const map = tex(W, H, (c, w, h) => shopFront(c, w, h, o, false, seed)), mask = tex(W, H, (c, w, h) => shopFront(c, w, h, o, true, seed), 2); mask.colorSpace = THREE.NoColorSpace;
  const mat = new THREE.MeshStandardMaterial({ map, roughness: style === 'glass' ? 0.3 : 0.7 });
  patch(mat, { bay: s.bay * s.bays, floor: GROUND, ground: 0, mask }); matCache.set(k, mat); return mat;
}
let _cornice = null;
function corniceMat() {
  if (_cornice) return _cornice;
  const W = Math.round(3.4 * PPM), H = Math.round(1.3 * PPM);
  const map = tex(W, H, (c, w, h) => {
    c.fillStyle = '#e9e4d6'; c.fillRect(0, 0, w, h);
    c.fillStyle = 'rgba(0,0,0,.22)'; c.fillRect(0, h - 10, w, 10); c.fillRect(0, 0, w, 6);
    for (let k = 0; k < 2; k++) { const bx = w * (0.1 + k * 0.5); c.fillStyle = '#d4cdb9'; c.fillRect(bx, 8, w * 0.1, h - 22); c.fillStyle = 'rgba(0,0,0,.3)'; c.fillRect(bx + w * 0.1 - 3, 8, 3, h - 22); c.fillStyle = 'rgba(255,255,255,.4)'; c.fillRect(bx, 8, 3, h - 22); }
    c.fillStyle = 'rgba(0,0,0,.14)'; c.fillRect(w * 0.26, 14, w * 0.2, h - 34); c.fillRect(w * 0.76, 14, w * 0.2, h - 34);
    for (let x = 0; x < w; x += 8) { c.fillStyle = 'rgba(0,0,0,.2)'; c.fillRect(x, h - 18, 4, 6); }
  });
  _cornice = new THREE.MeshStandardMaterial({ map, roughness: 0.8 }); patch(_cornice, { bay: 3.4, floor: 1.3, ground: 0, mask: tex(2, 2, (c) => { c.fillStyle = '#000'; c.fillRect(0, 0, 2, 2); }, 1) });
  return _cornice;
}

// ---------------------------------------------------------------- builder
export function createBuildings(ctx, { sx = 1 } = {}) {
  const UB = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  const sh = new THREE.Shape(); sh.moveTo(-0.5, 0); sh.lineTo(0.5, 0); sh.lineTo(0, 1); sh.closePath();
  const GABLE = new THREE.ExtrudeGeometry(sh, { depth: 1, bevelEnabled: false }).translate(0, 0, -0.5);
  const HIP = new THREE.ConeGeometry(0.7071, 1, 4).rotateY(PI / 4).translate(0, 0.5, 0);
  const YARD = new THREE.PlaneGeometry(1, 1).rotateX(-PI / 2);
  const plain = (c, r = 0.85, m = 0) => new THREE.MeshStandardMaterial({ color: c, roughness: r, metalness: m });
  const capM = plain('#ffffff'), mechM = plain('#8d9298', 0.6, 0.4), roofFlat = plain('#6d7075', 0.92), shingle = plain('#ffffff', 0.95), yardM = plain('#5d8f45', 1), glassStair = plain('#5a6f82', 0.3, 0.4);
  const groups = new Map(); // key -> {geo, mat, ms:[], cs:[]}
  const put = (key, geo, mat, m, color) => { let g = groups.get(key); if (!g) groups.set(key, g = { geo, mat, ms: [], cs: [] }); g.ms.push(m); g.cs.push(color || null); };
  const tint = (n, a = 0.1) => new THREE.Color(1 - a * rnd(n), 1 - a * rnd(n + 1) * 0.9, 1 - a * rnd(n + 2) * 0.8);
  const white = new THREE.Color(1, 1, 1);

  // choose a building for real-world position (rx east, rz north)
  function spec(rx, rz, seed) {
    const zone = zoneOf(rx, rz), W = ZONES[zone]; let tot = 0; for (const k in W) tot += W[k];
    let r = rnd(seed * 3 + 1) * tot, style = 'italianate'; for (const k in W) { r -= W[k]; if (r <= 0) { style = k; break; } }
    const s = ST[style], units = s.n[0] + Math.floor(rnd(seed * 5 + 2) * (s.n[1] - s.n[0] + 1)), w = units * s.bay * s.bays;
    const dep = s.dep[0] + rnd(seed * 7 + 3) * (s.dep[1] - s.dep[0]);
    let fmax = s.floors[1]; if (zone === 'core' && style !== 'glass') fmax = Math.min(fmax, 5); if (zone === 'core' && style === 'glass') fmax = 8;
    const floors = s.floors[0] + Math.floor(Math.pow(rnd(seed * 11 + 4), 1.4) * (fmax - s.floors[0] + 1));
    return { style, w, d: Math.round(dep * 2) / 2, floors, pi: Math.floor(rnd(seed * 13 + 5) * s.pals.length), ai: Math.floor(rnd(seed * 17 + 6) * AWN.length), seed, setback: s.house ? 6 : 0, gabled: rnd(seed * 19 + 7) > 0.3, flip: rnd(seed * 23 + 8) > 0.5 };
  }

  // place a building (x, z world, rot yaw: 0 = width along x)
  function add(sp, x, z, rot = 0, front = 1) {
    const s = ST[sp.style], g0 = s.ground === undefined ? GROUND : s.ground, seed = sp.seed, { w, d } = sp;
    const H = g0 + (sp.floors - (s.house ? 0 : 1)) * s.fh, bk = `${sp.style}_${sp.pi}`;
    const T = tint(seed * 29 + 1);
    const tiered = s.tiers && sp.floors >= 7;
    const H1 = tiered ? g0 + (sp.floors - 3) * s.fh : H;
    put('B' + bk, UB, bodyMat(sp.style, sp.pi), mat4([x, 0, z], [0, rot, 0], [w, H1, d]), T);
    if (tiered) put('B' + bk, UB, bodyMat(sp.style, sp.pi), mat4([x, H1, z], [0, rot, 0], [w * 0.8, H - H1, d * 0.8]), T);
    const topY = H, topW = tiered ? w * 0.8 : w, topD = tiered ? d * 0.8 : d;
    if (!s.house) { const ai = sp.style === 'italianate' || sp.style === 'chicago' || sp.style === 'mid' ? sp.ai : 0, bm = baseMat(sp.style, sp.pi, ai); put(`S${bk}_${ai}`, UB, bm, mat4([x, 0, z], [0, rot, 0], [w + 0.2, GROUND, d + 0.2]), white); }
    const trim = new THREE.Color(s.pals[sp.pi].trim || s.pals[sp.pi].wall || '#c8c8c0');
    if (s.cornice) put('C', UB, corniceMat(), mat4([x, topY - 0.2, z], [0, rot, 0], [w + 0.7, 1.3, d + 0.7]), white);
    if (s.parapet) { put('P', UB, capM, mat4([x, topY, z], [0, rot, 0], [w + 0.5, 1.0, d + 0.5]), trim); put('R', UB, roofFlat, mat4([x, topY + 0.9, z], [0, rot, 0], [w - 0.4, 0.15, d - 0.4]), white); }
    if (s.stepped) { put('P', UB, capM, mat4([x, topY, z], [0, rot, 0], [w + 0.4, 1.2, d + 0.4]), trim); put('P', UB, capM, mat4([x, topY + 1.2, z], [0, rot, 0], [w * 0.5, 1.6, d * 0.5]), trim); put('P', UB, capM, mat4([x, topY + 2.8, z], [0, rot, 0], [w * 0.3, 1.0, d * 0.3]), trim); }
    if (s.slab) put('R', UB, roofFlat, mat4([x, topY, z], [0, rot, 0], [w + 1.2, 0.55, d + 1.2]), white);
    if (s.cap && !s.house) { put('P', UB, capM, mat4([x, topY, z], [0, rot, 0], [topW + 0.4, 0.9, topD + 0.4]), s.pals[sp.pi].frame ? new THREE.Color(s.pals[sp.pi].frame) : new THREE.Color(0.7, 0.7, 0.7)); put('R', UB, roofFlat, mat4([x, topY + 0.85, z], [0, rot, 0], [topW - 0.6, 0.12, topD - 0.6]), white); }
    if (s.mech) put('M', UB, mechM, mat4([x + (rnd(seed + 3) - 0.5) * w * 0.25, topY + 0.9, z], [0, rot, 0], [topW * 0.4, 3.2 + rnd(seed + 4) * 1.4, topD * 0.45]), white);
    if (s.stair) { const o = rot ? [0, 1] : [1, 0]; put('G', UB, glassStair, mat4([x + o[0] * (w / 2 - 3), topY + 0.9, z + o[1] * (w / 2 - 3)], [0, rot, 0], [5, 3.6, 6]), white); }
    if (!s.house && rnd(seed * 31 + 9) > 0.4) for (let q = 0; q < 1 + Math.floor(rnd(seed + 12) * 3); q++) put('H', UB, mechM, mat4([x + (rnd(seed * 3 + q) - 0.5) * w * 0.7, topY + 1.0, z + (rnd(seed * 5 + q) - 0.5) * d * 0.6], [0, rot, 0], [1.4 + rnd(seed + q) * 2, 0.9 + rnd(seed * 2 + q) * 0.6, 1.2 + rnd(seed + 5 * q) * 1.8]), white);
    if (s.house) {
      const roofC = new THREE.Color(pickOf(['#4a4d52', '#5a3b2e', '#2f3a40', '#6b4a3a', '#55595e'], seed * 37 + 3)), rise = 2.6 + rnd(seed * 41) * 1.6;
      if (sp.gabled) { const fl = sp.flip; put('RG', GABLE, shingle, mat4([x, topY, z], [0, rot + (fl ? PI / 2 : 0), 0], [(fl ? d : w) + 1.0, rise, (fl ? w : d) + 1.0]), roofC); }
      else put('RH', HIP, shingle, mat4([x, topY, z], [0, rot, 0], [w + 1.2, rise * 0.8, d + 1.2]), roofC);
      const lz = (d / 2 + 1.2) * front, cx = x + Math.sin(rot) * lz, cz = z + Math.cos(rot) * lz;   // porch on the street side
      put('PD', UB, capM, mat4([cx, 0, cz], [0, rot, 0], [w * 0.62, 0.5, 2.4]), new THREE.Color('#b9b3a6'));
      put('PR', UB, capM, mat4([cx, 2.9, cz], [0, rot, 0], [w * 0.7, 0.22, 2.8]), trim);
      for (const o of [-1, 1]) put('PP', UB, capM, mat4([cx + Math.cos(rot) * o * w * 0.29, 0.5, cz - Math.sin(rot) * o * w * 0.29], [0, rot, 0], [0.22, 2.4, 0.22]), trim);
      put('Y', YARD, yardM, mat4([x, 0.03, z], [0, rot, 0], [w + 7, 1, d + 9]), tint(seed * 43, 0.3));
    }
  }

  function flush() {
    for (const [, g] of groups) {
      const mesh = ctx.inst(g.geo, g.mat, g.ms, { cast: g.geo !== YARD });
      if (g.geo === YARD) mesh.receiveShadow = true;
      mesh.castShadow = g.geo !== YARD; if (g.geo !== YARD) mesh.receiveShadow = true;
      g.cs.forEach((c, i) => mesh.setColorAt(i, c || white)); if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }
  return { spec, add, flush, ST };
}
