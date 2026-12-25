// Environment themes: lighting, terrain, road, walls and scenery for each track style.
import { THREE, canvasTex, fbm, noise2, mat4, glowTex, lerpColor } from './gfx.js';
import * as P from './props.js';
import { clamp, smoothstep, lerp } from '../core/util.js';

const PI = Math.PI;
const col = (h) => new THREE.Color(h);

let _mats = null;
function mats() {
  if (_mats) return _mats;
  _mats = {
    vc: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88 }),
    vcFlat: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: true }),
    glow: new THREE.MeshBasicMaterial({ vertexColors: true, fog: true }),
  };
  return _mats;
}

function M(x, y, z, ry = 0, s = 1, rx = 0, rz = 0) { return mat4([x, y, z], [rx, ry, rz], typeof s === 'number' ? [s, s, s] : s); }

// place geometry at points
function place(ctx, geo, mat, pts, { s0 = 0.85, s1 = 1.3, yo = 0, rot = true, cast = false, sink = 0 } = {}) {
  const ms = pts.map((p) => M(p.x, p.y + yo - sink, p.z, rot ? p.r * PI * 12.37 : 0, lerp(s0, s1, (p.r * 7.31) % 1)));
  return ctx.inst(geo, mat, ms, { cast });
}

function glowPoints(ctx, positions, { color = '#ffe9b0', size = 9, opacity = 0.9 } = {}) {
  if (!positions.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions.flat(), 3));
  const m = new THREE.PointsMaterial({ map: glowTex(color, 64), size, sizeAttenuation: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity, fog: false });
  const p = new THREE.Points(g, m); p.frustumCulled = false; ctx.group.add(p); return p;
}

// distant ring of silhouette hills
function horizonRing(ctx, { color = '#7c8fb4', top = '#aab8d6', h0 = 40, h1 = 150, seed = 3, radius = 1150, snow = false } = {}) {
  const segs = 180, g = new THREE.CylinderGeometry(radius, radius, 1, segs, 1, true);
  const p = g.attributes.position, c = new Float32Array(p.count * 3);
  const base = col(color), tp = col(top), t = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i), up = p.getY(i) > 0;
    const a = Math.atan2(z, x);
    const hgt = h0 + (fbm(a * 3 + seed, 0.5, 4) * 0.7 + fbm(a * 11 + seed, 3.3, 3) * 0.3) * (h1 - h0);
    p.setY(i, up ? hgt : -80);
    t.copy(up ? tp : base);
    if (snow && up) t.lerp(col('#ffffff'), 0.5);
    c[i * 3] = t.r; c[i * 3 + 1] = t.g; c[i * 3 + 2] = t.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, fog: false, side: THREE.BackSide, depthWrite: false }));
  const b = ctx.bounds;
  m.position.set((b.minX + b.maxX) / 2, 0, (b.minZ + b.maxZ) / 2);
  m.renderOrder = -5; m.frustumCulled = false;
  ctx.group.add(m);
}

function straightRuns(track, minLen = 70, thr = 0.003) {
  const N = track.N, ks = new Float32Array(N);
  for (let i = 0; i < N; i++) { let m = 0; for (let d = -4; d <= 4; d += 2) m = Math.max(m, Math.abs(track.K[(i + d + N) % N])); ks[i] = m; }
  const runs = []; let s = -1;
  for (let i = 0; i <= N; i++) {
    const ok = i < N && ks[i] < thr;
    if (ok && s < 0) s = i;
    if ((!ok || i === N) && s >= 0) { if ((i - s) * track.step >= minLen) runs.push([s, i]); s = -1; }
  }
  return { runs, ks };
}

function facadeMaterial() {
  const { col: c, emi } = P.facadeTextures();
  return new THREE.MeshStandardMaterial({ map: c, emissiveMap: emi, emissive: 0xffffff, emissiveIntensity: 1.35, roughness: 0.55, metalness: 0.35 });
}

function noiseColor(out, a, b, n) { return out.copy(col(a)).lerp(col(b), clamp(n, 0, 1)); }

// ================================================================ THEMES
export const THEMES = {
  // ------------------------------------------------------------ STADIUM
  stadium: {
    light: { sun: '#ffb98a', sunInt: 2.7, sunDir: [0.55, 0.22, 0.62], hemiSky: '#7f93d0', hemiGround: '#3c3a52', hemiInt: 1.05, fog: '#b98a86', fogNear: 140, fogFar: 760, exposure: 1.02 },
    terrain: {
      ramp: 120,
      height: (x, z, d, t) => 3 + fbm(x / 90, z / 90, 3) * 9 + smoothstep(0, 1, t) * 7,
      color: (c, y, d, x, z) => { const stripe = Math.floor((x + z) / 14) % 2; noiseColor(c, stripe ? '#2f7a3a' : '#3a8c44', '#24632f', fbm(x / 40, z / 40, 3) * 0.7); if (d > 220) c.lerp(col('#59606e'), smoothstep(220, 320, d)); },
    },
    road: { base: '#3a3d45', line: '#f3f3f3', rough: 0.9, env: 0.35 },
    shoulder: (c, i, o) => { noiseColor(c, '#7d7a72', '#a39c8c', noise2(i * 0.3, Math.abs(o) * 0.4)); },
    wall: {
      rough: 0.8, jitter: 0, stride: 1,
      profile: [[0, 0], [0, 1.15], [0.55, 1.15], [0.55, 0]],
      color: (s, j, y, o) => { if (y > 1.1) return '#dfe3ea'; const blk = Math.floor(s / 4) % 2; return blk ? '#d6202c' : '#f2f2f2'; },
    },
    water: null, weather: null,
    scenery(ctx) {
      const m = mats(), { track } = ctx;
      horizonRing(ctx, { color: '#6f6a86', top: '#a58a9c', h0: 25, h1: 70, seed: 2 });
      const crowdMat = new THREE.MeshBasicMaterial({ map: P.crowdTexture(), transparent: true, alphaTest: 0.5, side: THREE.DoubleSide });
      const { runs } = straightRuns(track, 85);
      let side = 1, placed = 0;
      for (const [a, b] of runs) {
        if (placed >= 7) break;
        const i = Math.floor((a + b) / 2), s = side; side = -side;
        const L = Math.min(130, (b - a) * track.step - 10);
        const gs = P.grandstand(L, 9);
        const pt = track.pointAt(i, s * (track.W[i] / 2 + track.wallGap + 3));
        const rx = track.RX[i] * s, rz = track.RZ[i] * s;
        const grp = new THREE.Group();
        grp.add(new THREE.Mesh(gs.solid, m.vc), new THREE.Mesh(gs.crowd, crowdMat));
        grp.position.set(pt.x, 0, pt.z); grp.rotation.y = Math.atan2(rx, rz);
        ctx.group.add(grp); placed++;
        // flags on top of stand
        const fp = P.flagPole(['#ffd23f', '#d6202c', '#4da3ff'][placed % 3]);
        const fm = [];
        for (let k = -1; k <= 1; k += 2) { const p2 = track.pointAt(i + k * Math.floor(L / 3 / track.step), s * (track.W[i] / 2 + track.wallGap + 22)); fm.push(M(p2.x, 0, p2.z, Math.atan2(rx, rz))); }
        ctx.inst(fp, m.vc, fm);
      }
      // floodlights
      const fl = P.floodlight();
      const pts = ctx.along(10, { out: 26, jitter: 6 }).filter((p, k) => k % 2 === 0).slice(0, 10);
      const flm = pts.map((p) => M(p.x, 0, p.z, Math.atan2(track.X[p.i] - p.x, track.Z[p.i] - p.z)));
      ctx.inst(fl.solid, m.vc, flm, { cast: false });
      ctx.inst(fl.glow, m.glow, flm);
      glowPoints(ctx, pts.map((p) => [p.x, 34.5, p.z]), { size: 60, color: '#fff2c8', opacity: 0.55 });
      // tyre stacks on the outside of corners
      const ts = P.tireStack(); const tm = [];
      for (let i = 0; i < track.N; i += 3) {
        const k = track.K[i]; if (Math.abs(k) < 0.0085) continue;
        const side = k > 0 ? 1 : -1; // outside of the corner is opposite the inside
        const o = side * (track.W[i] / 2 + track.wallGap + 0.9);
        const p = track.pointAt(i, o); tm.push(M(p.x, 0, p.z, i));
      }
      ctx.inst(ts, m.vc, tm, { cast: true });
      // billboards
      const bb = canvasTex(512, 128, (c, w, h) => { c.fillStyle = '#0b1226'; c.fillRect(0, 0, w, h); c.fillStyle = '#ffd23f'; c.font = '900 66px system-ui'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('GRANDKARTS', w / 2, h / 2 + 4); }, { wrap: false });
      const bm = new THREE.MeshBasicMaterial({ map: bb, side: THREE.DoubleSide });
      for (const p of ctx.along(4, { out: 14, jitter: 2, sides: [1] }).slice(0, 3)) {
        const g = new THREE.Group();
        const sc = new THREE.Mesh(new THREE.PlaneGeometry(22, 5.5), bm); sc.position.y = 8;
        const l1 = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 6, 6), new THREE.MeshStandardMaterial({ color: 0x333a48 })); l1.position.set(-8, 3, 0);
        const l2 = l1.clone(); l2.position.x = 8;
        g.add(sc, l1, l2); g.position.set(p.x, 0, p.z); g.rotation.y = Math.atan2(track.X[p.i] - p.x, track.Z[p.i] - p.z);
        ctx.group.add(g);
      }
      // distant city
      const fm = facadeMaterial();
      const geos = [0, 1, 2, 3, 4, 5].map((k) => P.building(20 + (k % 3) * 10, 60 + k * 22, 20 + ((k + 1) % 3) * 8, k));
      const far = ctx.scatter(46, { min: 160, max: 420, minGap: 40 });
      geos.forEach((g, k) => ctx.inst(g, fm, far.filter((_, i) => i % 6 === k).map((p) => M(p.x, p.y - 1, p.z, p.r * 6)), {}));
      // trees
      const tree = P.pine({ snow: 0, dark: '#2c6a2e', light: '#4f9a3c' });
      place(ctx, tree, m.vc, ctx.scatter(120, { min: 24, max: 200 }), { s0: 0.8, s1: 1.5 });
      // blimp
      const bl = P.blimp(); const bg = new THREE.Group();
      bg.add(new THREE.Mesh(bl.solid, m.vc), new THREE.Mesh(bl.glow, m.glow));
      bg.scale.setScalar(2.2); ctx.group.add(bg);
      const cx = (ctx.bounds.minX + ctx.bounds.maxX) / 2, cz = (ctx.bounds.minZ + ctx.bounds.maxZ) / 2;
      ctx.animators.push((dt, t) => { const a = t * 0.04; bg.position.set(cx + Math.cos(a) * 240, 150, cz + Math.sin(a) * 260); bg.rotation.y = -a + PI; });
    },
  },

  // ------------------------------------------------------------ DESERT
  desert: {
    light: { sun: '#fff0cf', sunInt: 3.5, sunDir: [0.35, 0.78, 0.5], hemiSky: '#9ec3f5', hemiGround: '#d1a874', hemiInt: 1.15, fog: '#efd7b0', fogNear: 160, fogFar: 880, exposure: 1.02 },
    terrain: {
      ramp: 90,
      height: (x, z, d, t) => (fbm(x / 120, z / 120, 4) - 0.3) * 56 + (Math.abs(noise2(x / 38, z / 38) - 0.5)) * 4,
      color: (c, y, d, x, z) => {
        const rip = Math.abs(Math.sin((x * 0.4 + z * 0.9) * 0.12 + fbm(x / 50, z / 50, 3) * 5));
        noiseColor(c, '#d6a864', '#efc986', rip * 0.6 + fbm(x / 70, z / 70, 3) * 0.5);
        c.lerp(col('#b0703c'), clamp(smoothstep(8, -6, y) * 0.5, 0, 0.5));
      },
    },
    road: { base: '#4d4339', line: '#fff3d1', rough: 0.92, env: 0.3 },
    shoulder: (c, i, o) => { noiseColor(c, '#d3a867', '#e8c488', noise2(i * 0.2, Math.abs(o) * 0.3)); },
    wall: {
      rough: 1, jitter: 0.55, flat: true,
      profile: [[0, 0], [-0.35, 1.6], [0.1, 3.3], [1.4, 4.6], [3.6, 3.4], [4.8, 0]],
      color: (s, j, y, o) => lerpColor('#b4532f', '#e2a26a', clamp(y / 4.6 + Math.sin(y * 3.2 + s * 0.02) * 0.2, 0, 1)),
    },
    water: null, weather: null,
    scenery(ctx) {
      const m = mats(), { track } = ctx;
      horizonRing(ctx, { color: '#d9b585', top: '#c98a5a', h0: 30, h1: 90, seed: 6 });
      const mesaGeos = [0, 1, 2, 3].map((k) => P.mesa(k * 2 + 1, 30 + k * 8, 56 + k * 18));
      const mpts = ctx.scatter(16, { min: 110, max: 460, minGap: 110 });
      mesaGeos.forEach((g, k) => ctx.inst(g, m.vcFlat, mpts.filter((_, i) => i % 4 === k).map((p) => M(p.x, p.y - 8, p.z, p.r * 6, 0.9 + p.r * 0.7)), { cast: false }));
      const arch = P.rockArch(); ctx.inst(arch, m.vcFlat, ctx.scatter(2, { min: 120, max: 400, minGap: 200 }).map((p) => M(p.x, p.y - 2, p.z, p.r * 6, 1.1)));
      // canyon boulders along the walls
      const rockGeos = [0, 1, 2].map((k) => P.rock(k * 5, '#a8482c', '#e0a56c', 1.2));
      const al = ctx.along(220, { out: 5, jitter: 12 });
      rockGeos.forEach((g, k) => ctx.inst(g, m.vcFlat, al.filter((_, i) => i % 3 === k).map((p) => M(p.x, p.y + 1.0, p.z, p.r * 6, 2.4 + p.r * 4.5)), { cast: false }));
      place(ctx, P.cactus(0), m.vc, ctx.scatter(90, { min: 7, max: 160, minGap: 9 }), { s0: 0.8, s1: 1.5 });
      place(ctx, P.cactus(1), m.vc, ctx.scatter(60, { min: 9, max: 220, minGap: 9 }), { s0: 0.8, s1: 1.7 });
      place(ctx, P.deadTree(), m.vc, ctx.scatter(26, { min: 12, max: 200 }), { s0: 0.9, s1: 1.6 });
      place(ctx, P.shrub(), m.vc, ctx.scatter(180, { min: 5, max: 140 }), { s0: 0.8, s1: 1.7 });
      const rg = P.rock(9, '#9a7a54', '#d8b88a');
      place(ctx, rg, m.vcFlat, ctx.scatter(150, { min: 6, max: 260 }), { s0: 0.6, s1: 2.6, yo: 0.2 });
    },
  },

  // ------------------------------------------------------------ WINTER
  winter: {
    light: { sun: '#ffd0a8', sunInt: 2.5, sunDir: [-0.6, 0.2, 0.55], hemiSky: '#8fb0ff', hemiGround: '#e4efff', hemiInt: 1.35, fog: '#aab9de', fogNear: 120, fogFar: 760, exposure: 1.06 },
    terrain: {
      ramp: 110,
      height: (x, z, d, t) => (fbm(x / 130, z / 130, 4) - 0.3) * 50 + smoothstep(220, 420, d) * fbm(x / 260 + 4, z / 260, 3) * 90,
      color: (c, y, d, x, z) => { noiseColor(c, '#eef4ff', '#cfe0ff', fbm(x / 36, z / 36, 3) * 0.9); if (y < -2) c.lerp(col('#a9cdf5'), 0.5); },
    },
    road: { base: '#4b5362', line: '#e8f2ff', rough: 0.72, metal: 0.05, env: 0.7 },
    shoulder: (c, i, o) => { noiseColor(c, '#e8f0ff', '#f7fbff', noise2(i * 0.2, Math.abs(o) * 0.3)); },
    wall: {
      rough: 0.9, jitter: 0.35,
      profile: [[0, 0], [-0.25, 0.9], [0.3, 1.7], [1.4, 2.2], [2.8, 1.5], [3.8, 0]],
      color: (s, j, y, o) => lerpColor('#c9d9f6', '#ffffff', clamp(y / 2.2 + noise2(s * 0.2, j) * 0.2, 0, 1)),
    },
    water: null, weather: 'snow',
    scenery(ctx) {
      const m = mats(), { track } = ctx;
      horizonRing(ctx, { color: '#9bb0da', top: '#dbe6ff', h0: 60, h1: 190, seed: 11, snow: true });
      // big mountains
      const cx = (ctx.bounds.minX + ctx.bounds.maxX) / 2, cz = (ctx.bounds.minZ + ctx.bounds.maxZ) / 2;
      const R = Math.max(ctx.bounds.maxX - ctx.bounds.minX, ctx.bounds.maxZ - ctx.bounds.minZ) / 2 + 40;
      const mg = [0, 1, 2].map((k) => P.mountain(k * 3, 170 + k * 40, 150 + k * 50));
      mg.forEach((g, k) => { const ms = []; for (let a = k; a < 14; a += 3) { const ang = (a / 14) * PI * 2 + 0.3; ms.push(M(cx + Math.cos(ang) * R, -26, cz + Math.sin(ang) * R, a, 1)); } ctx.inst(g, m.vcFlat, ms); });
      const tree = P.pine({ snow: 0.95 });
      place(ctx, tree, m.vc, ctx.scatter(520, { min: 5, max: 280, minGap: 5 }), { s0: 0.7, s1: 1.7 });
      const al = ctx.along(180, { out: 6, jitter: 10 });
      place(ctx, tree, m.vc, al, { s0: 0.8, s1: 1.5 });
      place(ctx, P.snowman(), m.vc, ctx.along(26, { out: 4, jitter: 3 }).filter((_, i) => i % 5 === 0), { s0: 1.0, s1: 1.5 });
      place(ctx, P.iceSpire(), m.vc, ctx.scatter(34, { min: 12, max: 220 }), { s0: 0.8, s1: 2.0 });
      const cab = P.cabin();
      const cp = ctx.scatter(7, { min: 30, max: 190, minGap: 40, maxY: 12 });
      ctx.inst(cab.solid, m.vc, cp.map((p) => M(p.x, p.y, p.z, p.r * 6, 1.4)), { cast: false });
      ctx.inst(cab.glow, m.glow, cp.map((p) => M(p.x, p.y, p.z, p.r * 6, 1.4)));
      glowPoints(ctx, cp.map((p) => [p.x, p.y + 3.5, p.z]), { size: 26, color: '#ffcf70', opacity: 0.6 });
      const rg = P.rock(4, '#6a7284', '#e7eefc');
      place(ctx, rg, m.vcFlat, ctx.scatter(120, { min: 6, max: 260 }), { s0: 0.6, s1: 2.8, yo: 0.1 });
      // festive pennant posts along the wall
      const pp = ctx.along(70, { out: -0.6, jitter: 0.2 });
      const post = new THREE.CylinderGeometry(0.1, 0.1, 5, 5).translate(0, 2.5, 0);
      ctx.inst(post, new THREE.MeshStandardMaterial({ color: 0x8a5c34, roughness: 0.8 }), pp.map((p) => M(p.x, 0, p.z, 0)));
    },
  },

  // ------------------------------------------------------------ BEACH
  beach: {
    light: { sun: '#ffc68c', sunInt: 2.3, sunDir: [-0.45, 0.42, 0.25], hemiSky: '#a9cdea', hemiGround: '#e6bf72', hemiInt: 0.85, fog: '#f1d9bc', fogNear: 170, fogFar: 940, exposure: 0.95 },
    terrain: {
      ramp: 130,
      height: (x, z, d, t) => {
        const base = 0.5 - 6.5 * Math.pow(t, 1.6) + (fbm(x / 60, z / 60, 3) - 0.5) * 0.7 * (1 - t);
        const n = fbm(x / 150 + 9, z / 150, 3);
        const island = smoothstep(0.58, 0.72, n) * smoothstep(0.35, 0.7, t) * 14;
        return base + island;
      },
      color: (c, y, d, x, z) => {
        if (y > 4.2) noiseColor(c, '#3f9a4a', '#2c7a3a', fbm(x / 20, z / 20, 3));
        else if (y > -0.45) noiseColor(c, '#e9c47a', '#f6d794', fbm(x / 30, z / 30, 3));
        else if (y > -0.85) noiseColor(c, '#cdb27c', '#bd9f68', fbm(x / 30, z / 30, 3));
        else noiseColor(c, '#8fd6cf', '#4fb6c4', clamp((-y - 0.8) / 4, 0, 1));
        if (Math.abs(y + 0.9) < 0.22) c.lerp(col('#ffffff'), 0.55);
      },
    },
    road: { base: '#5a5d63', line: '#ffffff', rough: 0.85, env: 0.4 },
    shoulder: (c, i, o) => { noiseColor(c, '#e6c07a', '#f3d697', noise2(i * 0.25, Math.abs(o) * 0.3)); },
    wall: {
      rough: 0.85, jitter: 0.25,
      profile: [[0, 0], [0, 1.1], [0.5, 1.1], [0.5, 0.7], [1.6, 1.3], [3.4, 1.7], [5.2, 0.7], [6.2, 0]],
      color: (s, j, y, o) => {
        if (j <= 2) { if (y > 1.05) return '#2fb5c8'; return Math.floor(s / 3) % 2 ? '#fdfdfd' : '#e9e2d0'; }
        return lerpColor('#f3dba2', '#e8c98a', noise2(s * 0.2, j));
      },
    },
    water: { level: -0.9, color: '#27c3cf', opacity: 0.8 }, weather: null,
    scenery(ctx) {
      const m = mats(), { track } = ctx;
      horizonRing(ctx, { color: '#8fc0d8', top: '#a9c8d6', h0: 6, h1: 26, seed: 8 });
      const palms = [P.palm(0), P.palm(1), P.palm(2)];
      const al = ctx.along(190, { out: 3.5, jitter: 9 });
      palms.forEach((g, k) => ctx.inst(g, m.vc, al.filter((_, i) => i % 3 === k).filter((p) => p.y > 0.1).map((p) => M(p.x, p.y, p.z, p.r * 6, 0.9 + p.r * 0.5)), { cast: false }));
      const sc = ctx.scatter(160, { min: 6, max: 260, minY: 0.2, minGap: 6 });
      palms.forEach((g, k) => ctx.inst(g, m.vc, sc.filter((_, i) => i % 3 === k).map((p) => M(p.x, p.y, p.z, p.r * 6, 0.8 + p.r * 0.7)), { cast: false }));
      ['#ff4f6a', '#ffb02e', '#2fb5c8', '#8a5cd6'].forEach((c, k) => {
        const g = P.umbrella(c);
        const pts = ctx.along(40, { out: 9, jitter: 6 }).filter((p, i) => i % 4 === k && p.y > 0.2);
        ctx.inst(g, m.vc, pts.map((p) => M(p.x, p.y, p.z, p.r * 6, 1)), { cast: false });
      });
      place(ctx, P.tikiHut(), m.vc, ctx.along(24, { out: 12, jitter: 5 }).filter((p, i) => i % 4 === 0 && p.y > 0.2), { s0: 1, s1: 1.3 });
      // boats
      const boats = ctx.scatter(26, { min: 70, max: 380, maxY: -2.2, minGap: 40 });
      place(ctx, P.sailboat(), m.vc, boats, { s0: 1.0, s1: 1.8, yo: 0.2 });
      // lighthouse on an island
      const lh = P.lighthouse(); const lp = ctx.scatter(2, { min: 90, max: 420, minY: 5, minGap: 100 });
      ctx.inst(lh.solid, m.vc, lp.map((p) => M(p.x, p.y - 0.5, p.z, 0, 1.4)));
      ctx.inst(lh.glow, m.glow, lp.map((p) => M(p.x, p.y - 0.5, p.z, 0, 1.4)));
      glowPoints(ctx, lp.map((p) => [p.x, p.y + 48, p.z]), { size: 80, color: '#fff2b0', opacity: 0.7 });
      // ferris wheel on the nearest land
      const fw = P.ferrisWheel(); const fp = ctx.scatter(1, { min: 40, max: 140, minY: 0.3, attempts: 200 });
      if (fp.length) {
        const g = new THREE.Group(); const wheel = new THREE.Group(); wheel.position.y = 24;
        const sol = new THREE.Mesh(fw.solid, m.vc), glw = new THREE.Mesh(fw.glow, m.glow);
        // split: rotate everything except support legs by rotating the whole thing slowly (legs are thin, acceptable)
        g.add(sol, glw); g.position.set(fp[0].x, fp[0].y, fp[0].z); g.rotation.y = 0.6; g.scale.setScalar(1.3);
        ctx.group.add(g);
      }
      place(ctx, P.rock(7, '#8a8478', '#d6cfbe'), m.vcFlat, ctx.scatter(110, { min: 6, max: 260, minY: -0.3 }), { s0: 0.6, s1: 2.4, yo: 0.1 });
    },
  },

  // ------------------------------------------------------------ FOREST
  forest: {
    light: { sun: '#fff0c0', sunInt: 2.6, sunDir: [0.4, 0.55, 0.7], hemiSky: '#a9d0c8', hemiGround: '#506a3c', hemiInt: 1.1, fog: '#cfe0c6', fogNear: 50, fogFar: 520, exposure: 1.0 },
    terrain: {
      ramp: 80,
      height: (x, z, d, t) => (fbm(x / 80, z / 80, 4) - 0.28) * 54 + 2,
      color: (c, y, d, x, z) => { noiseColor(c, '#35552c', '#587a38', fbm(x / 28, z / 28, 4)); if (fbm(x / 18 + 5, z / 18, 3) > 0.62) c.lerp(col('#6a4a2c'), 0.4); },
    },
    road: { base: '#3d3b36', line: '#f2e8c6', rough: 0.92, env: 0.3 },
    shoulder: (c, i, o) => { noiseColor(c, '#5d4a30', '#7a6040', noise2(i * 0.3, Math.abs(o) * 0.5)); },
    wall: {
      rough: 1, jitter: 0.45, flat: true,
      profile: [[0, 0], [-0.2, 1.3], [0.5, 2.5], [1.8, 2.9], [3.0, 1.7], [3.8, 0]],
      color: (s, j, y, o) => lerpColor('#4a3a2a', '#4f7a3a', clamp(y / 2.9 + noise2(s * 0.3, j * 2) * 0.3, 0, 1)),
    },
    water: null, weather: null,
    scenery(ctx) {
      const m = mats(), { track } = ctx;
      horizonRing(ctx, { color: '#7da28a', top: '#9fbfa8', h0: 40, h1: 130, seed: 4 });
      const rw = P.redwood();
      place(ctx, rw, m.vc, ctx.scatter(330, { min: 4, max: 240, minGap: 8 }), { s0: 0.8, s1: 1.45, sink: 0.5 });
      place(ctx, rw, m.vc, ctx.along(180, { out: 3, jitter: 10 }), { s0: 0.8, s1: 1.3, sink: 0.5 });
      place(ctx, P.fern(), m.vc, ctx.scatter(420, { min: 4, max: 90 }), { s0: 0.8, s1: 1.8 });
      place(ctx, P.fern(), m.vc, ctx.along(240, { out: 2, jitter: 4 }), { s0: 1.0, s1: 2.0 });
      place(ctx, P.mushroom(), m.vc, ctx.scatter(70, { min: 4, max: 80 }), { s0: 0.8, s1: 2.0 });
      place(ctx, P.fallenLog(), m.vc, ctx.scatter(30, { min: 8, max: 160 }), { s0: 0.8, s1: 1.4 });
      place(ctx, P.rock(5, '#4a5a46', '#8aa07a'), m.vcFlat, ctx.scatter(100, { min: 5, max: 200 }), { s0: 0.7, s1: 3.0, yo: 0.2 });
      // light shafts
      const beam = canvasTex(64, 256, (c, w, h) => { const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, 'rgba(255,245,200,0.0)'); g.addColorStop(0.2, 'rgba(255,245,200,0.55)'); g.addColorStop(1, 'rgba(255,245,200,0)'); c.fillStyle = g; c.fillRect(0, 0, w, h); const g2 = c.createLinearGradient(0, 0, w, 0); g2.addColorStop(0, 'rgba(0,0,0,1)'); g2.addColorStop(0.5, 'rgba(0,0,0,0)'); g2.addColorStop(1, 'rgba(0,0,0,1)'); c.globalCompositeOperation = 'destination-out'; c.fillStyle = g2; c.fillRect(0, 0, w, h); }, { wrap: false });
      const bm = new THREE.MeshBasicMaterial({ map: beam, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, opacity: 0.32, fog: true });
      const geo = new THREE.PlaneGeometry(9, 46);
      const bp = ctx.along(60, { out: 12, jitter: 8 }).filter((_, i) => i % 5 === 0);
      ctx.inst(geo, bm, bp.map((p) => M(p.x, 22, p.z, p.r * 6, 1, 0.0, 0.18)));
      ctx.inst(geo, bm, bp.map((p) => M(p.x, 22, p.z, p.r * 6 + PI / 2, 1, 0.0, 0.18)));
    },
  },

  // ------------------------------------------------------------ CITY
  city: {
    light: { sun: '#9db4ff', sunInt: 1.7, sunDir: [-0.45, 0.55, 0.7], hemiSky: '#6252c8', hemiGround: '#2a2050', hemiInt: 1.25, fog: '#241a4a', fogNear: 110, fogFar: 760, exposure: 1.25 },
    terrain: {
      ramp: 60,
      height: (x, z, d, t) => { const mk = fbm(x / 200 + 3, z / 200, 3); return -0.08 - smoothstep(0.62, 0.7, mk) * smoothstep(20, 50, d) * 7; },
      color: (c, y, d, x, z) => { const gx = Math.abs(((x % 70) + 70) % 70 - 35), gz = Math.abs(((z % 70) + 70) % 70 - 35); const lane = gx > 31 || gz > 31 ? 0.18 : 0; noiseColor(c, '#1a1c28', '#262a3a', fbm(x / 30, z / 30, 3) + lane); if (y < -2) c.lerp(col('#0a1626'), 0.7); },
      rough: 0.6,
    },
    road: { base: '#22242d', line: '#f4f6ff', rough: 0.32, metal: 0.2, env: 1.5 },
    shoulder: (c, i, o) => { noiseColor(c, '#3b3f50', '#4d5268', noise2(i * 0.3, Math.abs(o) * 0.5)); },
    wall: {
      rough: 0.6, jitter: 0, stride: 1,
      profile: [[-0.5, 0], [-0.5, 0.25], [-0.12, 0.8], [-0.12, 1.45], [0.55, 1.45], [0.55, 0]],
      color: (s, j, y, o) => { if (y > 1.4) return '#9ef0ff'; if (j === 1) return Math.floor(s / 4) % 2 ? '#ffd23f' : '#1a1a22'; return '#7e8398'; },
    },
    water: { level: -1.8, color: '#0c2a4a', opacity: 0.92 }, weather: 'rain',
    scenery(ctx) {
      const m = mats(), { track } = ctx;
      horizonRing(ctx, { color: '#2a1a4a', top: '#4a2a6a', h0: 40, h1: 120, seed: 5 });
      const fm = facadeMaterial();
      const bg = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => P.building(26 + (k % 4) * 8, 50 + (k * 17) % 90, 26 + ((k + 2) % 4) * 9, k + 1));
      const lining = ctx.along(210, { out: 30, jitter: 16 }).filter((p) => p.y > -0.5);
      bg.forEach((g, k) => ctx.inst(g, fm, lining.filter((_, i) => i % 8 === k).map((p) => M(p.x, 0, p.z, Math.round(p.r * 4) * PI / 2 + Math.atan2(p.x, p.z) * 0)), { cast: false }));
      const far = ctx.scatter(130, { min: 50, max: 420, minGap: 44, minY: -0.5 });
      const tall = [0, 1, 2, 3].map((k) => P.building(34 + k * 7, 140 + k * 45, 34 + k * 5, 20 + k));
      tall.forEach((g, k) => ctx.inst(g, fm, far.filter((_, i) => i % 4 === k).map((p) => M(p.x, 0, p.z, Math.round(p.r * 4) * PI / 2)), { cast: false }));
      // street lights
      const sl = P.streetlight(); const lamps = [];
      const sm = [];
      for (let i = 0; i < track.N; i += 5) for (const s of [-1, 1]) {
        const o = s * (track.W[i] / 2 + track.wallGap + 1.4); const p = track.pointAt(i, o);
        const rx = track.RX[i] * s, rz = track.RZ[i] * s; // away from track
        sm.push(M(p.x, 0, p.z, Math.atan2(-rz, rx)));
        lamps.push([p.x - rx * 2.3, 7.9, p.z - rz * 2.3]);
      }
      ctx.inst(sl.solid, m.vc, sm); ctx.inst(sl.glow, m.glow, sm);
      glowPoints(ctx, lamps, { size: 14, color: '#ffe0a0', opacity: 0.75 });
      // neon signs
      const neonCols = ['#ff2ea6', '#2ee6ff', '#ffd23f', '#8a5cff', '#37ff9a'];
      const nGeo = new THREE.BoxGeometry(1, 1, 0.3);
      const nMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
      const np = ctx.along(70, { out: 16, jitter: 6 }).filter((p) => p.y > -0.5);
      const nm = np.map((p) => { const w = 4 + p.r * 9; return M(p.x, 8 + p.r * 22, p.z, Math.atan2(track.X[p.i] - p.x, track.Z[p.i] - p.z), [w, 0.8 + (p.r * 3.7 % 1) * 1.4, 1]); });
      const nmesh = ctx.inst(nGeo, nMat, nm);
      np.forEach((p, i) => nmesh.setColorAt(i, col(neonCols[i % neonCols.length])));
      if (nmesh.instanceColor) nmesh.instanceColor.needsUpdate = true;
      glowPoints(ctx, np.map((p) => [p.x, 8 + p.r * 22, p.z]), { size: 36, color: '#ff9ad8', opacity: 0.55 });
      // harbour: cranes, containers, ships
      place(ctx, P.crane(), m.vc, ctx.scatter(5, { min: 70, max: 240, minGap: 90, minY: -0.5 }), { s0: 1, s1: 1.3 });
      place(ctx, P.containers(4, 3, 3), m.vc, ctx.scatter(14, { min: 40, max: 220, minGap: 40, minY: -0.5 }), { s0: 1, s1: 1 });
      place(ctx, P.ship(), m.vc, ctx.scatter(4, { min: 60, max: 400, maxY: -3.2, minGap: 150 }), { s0: 1.2, s1: 1.7, yo: -0.2 });
    },
  },

  // ------------------------------------------------------------ TOWN (downtown Iowa City)
  // Layout is anchored to published coordinates (Old Capitol, Ped Mall, Englert, Prairie Lights, Gabe's, Hamburg Inn)
  // and street addresses of well-known restaurants/bars. Origin = Clinton St x Iowa Ave; +x east, +z north.
  town: {
    light: { sun: '#fff1d6', sunInt: 2.9, sunDir: [0.42, 0.62, 0.55], hemiSky: '#8fb8ee', hemiGround: '#6d6a60', hemiInt: 1.2, fog: '#d6e4f3', fogNear: 320, fogFar: 1900, exposure: 1.0 },
    terrain: {
      ramp: 60,
      height: () => -0.06,
      color: (c, y, d, x, z) => { const gx = Math.abs(((x % 70) + 70) % 70 - 35), gz = Math.abs(((z % 70) + 70) % 70 - 35); const walk = gx > 30 || gz > 30; const n = fbm(x / 25, z / 25, 3); if (walk) noiseColor(c, '#9c9a94', '#b3b0a8', n); else noiseColor(c, '#8d8a82', '#a29e94', n); },
      rough: 0.9,
    },
    road: { base: '#383b43', line: '#f6f0d8', rough: 0.85, env: 0.4 },
    shoulder: (c, i, o) => { noiseColor(c, '#aaa69c', '#c4c0b4', noise2(i * 0.3, Math.abs(o) * 0.5)); },
    wall: {
      rough: 0.8, jitter: 0, stride: 1,
      profile: [[0, 0], [0, 1.05], [0.5, 1.05], [0.5, 0]],
      color: (s, j, y, o) => { if (y > 1.0) return '#e4dccb'; return Math.floor(s / 4) % 2 ? '#a8442c' : '#8f3822'; },
    },
    water: null, weather: null,
    scenery(ctx) {
      const m = mats(), { track } = ctx;
      const sx = track.mirrored ? 1 : -1; // world +x is west when heading north, so real east = -x
      horizonRing(ctx, { color: '#8fa2bd', top: '#b9c9de', h0: 18, h1: 70, seed: 9 });
      const mkBox = (w, h, d, tw = 12, th = 14) => { const g = new THREE.BoxGeometry(w, h, d), uv = g.attributes.uv, n = g.attributes.normal;
        for (let k = 0; k < uv.count; k++) { const nx = Math.abs(n.getX(k)), ny = Math.abs(n.getY(k)); if (ny > 0.5) { uv.setXY(k, 0.97, 0.97); continue; } uv.setXY(k, uv.getX(k) * (nx > 0.5 ? d : w) / tw, uv.getY(k) * h / th); }
        return g.translate(0, h / 2, 0); };
      const rnd = (n) => { let t = (n * 2654435761) >>> 0; t ^= t >>> 15; t = Math.imul(t, 2246822519) >>> 0; t ^= t >>> 13; return (t >>> 0) / 4294967296; };
      // 12 m x 14 m facade tile: 4 columns x 4 floors, brick/ashlar texture, stone lintels + sills, mullions, lit/dark rooms
      const facade = (base, trim, win, kind = 'brick', seed = 1) => canvasTex(512, 512, (c, w, h) => {
        c.fillStyle = base; c.fillRect(0, 0, w, h);
        if (kind === 'brick') for (let y = 0; y < 128; y++) for (let x = 0; x < 32; x++) { const o = (y % 2) * 8; c.fillStyle = `rgba(${rnd(seed + x * 31 + y * 7) > 0.5 ? '255,235,210' : '0,0,0'},${0.03 + rnd(x + y * 53 + seed) * 0.09})`; c.fillRect(x * 16 + o - 8, y * 4, 15, 3); }
        else { c.strokeStyle = 'rgba(0,0,0,.14)'; c.lineWidth = 1.2; for (let y = 0; y < 16; y++) { c.beginPath(); c.moveTo(0, y * 32); c.lineTo(w, y * 32); c.stroke(); for (let x = 0; x < 8; x++) { const o = (y % 2) * 32; c.beginPath(); c.moveTo(x * 64 + o, y * 32); c.lineTo(x * 64 + o, y * 32 + 32); c.stroke(); } } }
        for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
          const px = 28 + x * 120, py = 26 + y * 124, ww = 88, wh = 96;
          c.fillStyle = 'rgba(0,0,0,.28)'; c.fillRect(px - 5, py - 3, ww + 10, wh + 8);       // reveal shadow
          c.fillStyle = trim; c.fillRect(px - 8, py - 12, ww + 16, 10);                          // lintel
          c.fillRect(px - 8, py + wh, ww + 16, 8);                                                // sill
          const lit = rnd(seed * 97 + x * 13 + y * 29) > 0.95;
          const g = c.createLinearGradient(0, py, 0, py + wh); g.addColorStop(0, lit ? '#f6d58a' : win); g.addColorStop(0.55, lit ? '#e8b660' : '#0e1829'); g.addColorStop(1, lit ? '#d9a04a' : win);
          c.fillStyle = g; c.fillRect(px, py, ww, wh);
          c.fillStyle = 'rgba(180,215,255,.30)'; c.beginPath(); c.moveTo(px, py); c.lineTo(px + ww * 0.7, py); c.lineTo(px, py + wh * 0.6); c.fill();   // sky reflection
          c.fillStyle = trim; c.fillRect(px + ww / 2 - 2, py, 4, wh); c.fillRect(px, py + wh * 0.45, ww, 4);                                  // mullions
        }
        c.fillStyle = 'rgba(0,0,0,.10)'; for (let x = 0; x < w; x += 2) c.fillRect(x, 0, 1, h * (0.02 + rnd(x + seed) * 0.05)); // grime streaks under cornice
      }, { aniso: 8 });
      const looks = [['#9a4a33', '#e8dfc8', '#26354e'], ['#b8a07c', '#f1ead8', '#2d3b52'], ['#8a3e2c', '#d9cfb8', '#1f2c42'], ['#c9bca0', '#f4eee0', '#33445e'], ['#a65a3a', '#eadfc4', '#27374f']]
        .map(([b, t, w], i) => new THREE.MeshStandardMaterial({ map: facade(b, t, w, i === 1 || i === 3 ? 'stone' : 'brick', i + 3), roughness: 0.84, metalness: 0.02 }));
      const stone = new THREE.MeshStandardMaterial({ color: '#e6dfcf', roughness: 0.75 });
      const fx = (x) => x * sx;
      // ---- anchors
      const CAP = { x: -100, z: 10 };
      const PENT = { x0: -178, x1: -22, z0: -92, z1: 112 };
      const PED = { x0: 86, x1: 114, z0: -322, z1: -150 };
      const inRect = (p, r, pad = 0) => { const x = p.x * sx; return x > r.x0 - pad && x < r.x1 + pad && p.z > r.z0 - pad && p.z < r.z1 + pad; };
      // ---- named venues: [name, x, z, w, h, d, look, face-target override]
      const V = [
        ['SUMMIT', 31, -20, 14, 11, 14, 2], ['AIRLINER', 31, -36, 14, 12, 14, 0], ['CORTADO', 31, -52, 14, 10, 14, 3],
        ['OLD CAPITOL MALL', 62, -240, 54, 15, 42, 1], ["JOSEPH'S STEAKHOUSE", 31, -296, 16, 12, 16, 4],
        ['DEADWOOD', 76, -34, 14, 10, 14, 2, [100, -34]], ['PULLMAN BAR & DINER', 76, -50, 14, 12, 14, 4, [100, -50]], ['PRAIRIE LIGHTS', 74, -68, 20, 13, 16, 0, [100, -68]],
        ['MASALA', 124, -34, 14, 11, 14, 3, [100, -34]], ['DUBLIN UNDERGROUND', 124, -50, 14, 11, 14, 1, [100, -50]],
        ['MESA PIZZA', 70, -162, 14, 11, 14, 2, [100, -162]], ["BROTHERS BAR & GRILL", 124, -196, 18, 12, 16, 4, [100, -196]], ['DONNELLY\u2019S PUB', 76, -306, 16, 11, 14, 0],
        ['ENGLERT THEATRE', 173, -176, 24, 17, 20, 1], ["GABE'S", 306, -105, 18, 11, 16, 2],
        ['BASTA', 113, 26, 16, 12, 14, 0], ['TAKANAMI', 204, 26, 16, 12, 14, 3], ['BLUE MOOSE', 190, -26, 16, 12, 14, 4],
        ['HAMBURG INN NO. 2', 233, 314, 20, 10, 14, 2], ['OASIS FALAFEL', 198, 314, 14, 10, 14, 4],
        ['THE MILL', 111, -482, 20, 11, 16, 0], ['ZOMBIE BURGER', 126, -372, 18, 11, 16, 3],
      ];
      const edges = (x, z) => [[0, z], [358, z], [x, 276], [x, -328]].reduce((b, t) => (Math.hypot(t[0] - x, t[1] - z) < b.d ? { d: Math.hypot(t[0] - x, t[1] - z), t } : b), { d: 1e9, t: null }).t;
      const named = [];
      for (const [name, x, z, w, h, d, look, ft] of V) {
        const wx = fx(x), tgt = ft || edges(x, z), tx = fx(tgt[0]), tz = tgt[1];
        const face = Math.atan2(tx - wx, tz - z);
        const g = new THREE.Group(); g.position.set(wx, 0, z); g.rotation.y = face;
        const body = new THREE.Mesh(mkBox(w, h, d), looks[look % looks.length]); body.castShadow = body.receiveShadow = true; g.add(body);
        const roof = new THREE.Mesh(new THREE.BoxGeometry(w + 0.6, 0.5, d + 0.6), stone); roof.position.y = h + 0.25; g.add(roof);
        const sw = Math.min(w - 1, 12), sg = canvasTex(512, 96, (c, W, H) => { c.fillStyle = ['#1c2540', '#5a1d1d', '#16352a', '#2a1f3d'][name.length % 4]; c.fillRect(0, 0, W, H); c.strokeStyle = '#ffd98a'; c.lineWidth = 5; c.strokeRect(5, 5, W - 10, H - 10); c.fillStyle = '#ffe9b5'; let fs = 52; c.font = `800 ${fs}px system-ui`; while (c.measureText(name).width > W - 40 && fs > 18) { fs -= 2; c.font = `800 ${fs}px system-ui`; } c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(name, W / 2, H / 2 + 3); }, { wrap: false });
        const sign = new THREE.Mesh(new THREE.PlaneGeometry(sw, sw * 96 / 512), new THREE.MeshStandardMaterial({ map: sg, emissive: '#ffffff', emissiveMap: sg, emissiveIntensity: 0.35, roughness: 0.6 }));
        sign.position.set(0, Math.min(h - 1.6, 4.6), d / 2 + 0.06); g.add(sign);
        const aw = new THREE.Mesh(new THREE.BoxGeometry(sw + 1, 0.12, 1.6), new THREE.MeshStandardMaterial({ color: ['#b3262e', '#1f4d8a', '#1d6a46', '#7a1f6b'][name.length % 4], roughness: 0.7 })); aw.position.set(0, 3.3, d / 2 + 0.8); aw.rotation.x = 0.22; g.add(aw);
        ctx.group.add(g); named.push({ x: wx, z, r: Math.max(w, d) * 0.5 + 6 });
      }
      // ---- Ped Mall: paved plaza, planters, trees, benches
      const pav = canvasTex(256, 256, (c, w, h) => { c.fillStyle = '#c9b79d'; c.fillRect(0, 0, w, h); for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) { c.fillStyle = ['#bda98c', '#d3c3aa', '#c2af93', '#cdbca0'][(x * 5 + y * 3) % 4]; c.fillRect(x * 16 + 1, y * 16 + 1, 14, 14); } }, { repeat: [3, 22] });
      const plaza = new THREE.Mesh(new THREE.PlaneGeometry(PED.x1 - PED.x0, PED.z1 - PED.z0).rotateX(-PI / 2), new THREE.MeshStandardMaterial({ map: pav, roughness: 0.9 }));
      plaza.position.set(fx((PED.x0 + PED.x1) / 2), 0.035, (PED.z0 + PED.z1) / 2); plaza.receiveShadow = true; ctx.group.add(plaza);
      // ---- Pentacrest: Old Capitol + four halls + lawn
      const cap = new THREE.Group(); cap.position.set(fx(CAP.x), 0, CAP.z); cap.rotation.y = sx * PI / 2;
      const bx = (w, h, d, x, y, z, mat) => { const q = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); q.position.set(x, y, z); q.castShadow = q.receiveShadow = true; cap.add(q); return q; };
      const ash = new THREE.MeshStandardMaterial({ map: facade('#e6dec9', '#d2c8ae', '#2c384e', 'stone', 9), roughness: 0.78 });
      const box2 = (w, h, d, x, y, z, mat, tw = 12, th = 14) => { const q = new THREE.Mesh(mkBox(w, h, d, tw, th), mat); q.position.set(x, y, z); q.castShadow = q.receiveShadow = true; cap.add(q); return q; };
      box2(36, 14, 22, 0, 0, 0, ash);                                   // main block (limestone, 3 storeys of windows)
      box2(37, 1.4, 23, 0, 14, 0, stone, 100, 100);                    // cornice
      box2(15, 11, 5, 0, 0, 13.5, stone, 100, 100);                     // portico platform / pediment wall
      for (let k = -3; k <= 3; k++) { const q = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.52, 10, 14), stone); q.position.set(k * 2.1, 5, 15.2); q.castShadow = true; cap.add(q); }
      { const sh = new THREE.Shape(); sh.moveTo(-8.2, 0); sh.lineTo(8.2, 0); sh.lineTo(0, 3.4); sh.closePath(); const pg = new THREE.Mesh(new THREE.ExtrudeGeometry(sh, { depth: 2.2, bevelEnabled: false }), stone); pg.position.set(0, 10.2, 14.6); pg.castShadow = true; cap.add(pg); }
      const steps = [0, 1, 2].map((k) => box2(17 + k * 2, 0.35, 3 - k * 0.5, 0, 0.17 + k * 0.35, 18.5 - k * 0.8, stone, 100, 100));
      box2(16, 4.5, 16, 0, 14.4, 0, ash);                              // attic storey
      const drum = new THREE.Mesh(new THREE.CylinderGeometry(5.2, 5.6, 5, 8), new THREE.MeshStandardMaterial({ map: facade('#e6dec9', '#d2c8ae', '#2c384e', 'stone', 4), roughness: 0.78 })); drum.position.set(0, 21.4, 0); drum.castShadow = true; cap.add(drum);
      const gold = new THREE.MeshStandardMaterial({ color: '#e0a92a', roughness: 0.26, metalness: 0.9, emissive: '#5a3a00', emissiveIntensity: 0.28 });
      const prof = []; for (let k = 0; k <= 20; k++) { const a = (k / 20) * PI / 2; prof.push(new THREE.Vector2(Math.cos(a) * 5.0 * (1 - 0.04 * Math.sin(a * 4)), Math.sin(a) * 4.6)); }
      const dome = new THREE.Mesh(new THREE.LatheGeometry(prof, 32), gold); dome.position.set(0, 23.9, 0); dome.castShadow = true; cap.add(dome);
      const lant = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 1.35, 2.6, 12), gold); lant.position.set(0, 28.9, 0); cap.add(lant);
      const lc = new THREE.Mesh(new THREE.SphereGeometry(1.15, 14, 8, 0, PI * 2, 0, PI / 2), gold); lc.position.set(0, 30.2, 0); cap.add(lc);
      const spire = new THREE.Mesh(new THREE.ConeGeometry(0.34, 3.2, 10), gold); spire.position.set(0, 32.4, 0); cap.add(spire);
      const hallMat = ash;
      ctx.group.add(cap);
      for (const [hx, hz] of [[-55, -62], [-55, 62], [-145, -62], [-145, 62]]) {
        const g = new THREE.Mesh(mkBox(28, 14, 20, 10, 12), hallMat); g.position.set(fx(hx), 0, hz); g.castShadow = g.receiveShadow = true; ctx.group.add(g);
        const rf = new THREE.Mesh(new THREE.BoxGeometry(28.6, 0.6, 20.6), stone); rf.position.set(fx(hx), 14.3, hz); ctx.group.add(rf);
      }
      const lawn = new THREE.Mesh(new THREE.PlaneGeometry(PENT.x1 - PENT.x0, PENT.z1 - PENT.z0).rotateX(-PI / 2), new THREE.MeshStandardMaterial({ map: canvasTex(256, 256, (c, w, h) => { c.fillStyle = '#4f8a3e'; c.fillRect(0, 0, w, h); for (let k = 0; k < 2600; k++) { c.fillStyle = `rgba(${rnd(k) > 0.5 ? '120,170,80' : '40,90,40'},${0.1 + rnd(k + 9) * 0.2})`; c.fillRect(rnd(k + 3) * w, rnd(k + 5) * h, 2 + rnd(k + 7) * 3, 2); } c.strokeStyle = '#cfc6ae'; c.lineWidth = 5; c.beginPath(); c.moveTo(0, h / 2); c.lineTo(w, h / 2); c.moveTo(w / 2, 0); c.lineTo(w / 2, h); c.stroke(); }, { repeat: [1, 1] }), roughness: 1 }));
      lawn.position.set(fx((PENT.x0 + PENT.x1) / 2), 0.03, (PENT.z0 + PENT.z1) / 2); lawn.receiveShadow = true; ctx.group.add(lawn);
      const extraTrees = []; const tpush = (p) => extraTrees.push(p);
      const blocked = (p) => inRect(p, PENT, 12) || inRect(p, PED, 14) || named.some((n) => Math.hypot(p.x - n.x, p.z - n.z) < n.r + 12);
      // ---- downtown street grid: real street lines (Clinton 0, Dubuque 100, Linn 191, Gilbert 358 / Iowa Ave 0, Washington -145, College -328, Market 276 ...)
      const XS = [-640, -470, -200, 0, 100, 191, 358, 470, 640], ZS = [-700, -478, -328, -145, 0, 133, 276, 411, 560];
      const onTrack = (v, ax) => (ax === 'x' ? (v === 0 || v === 358) : (v === 276 || v === -328));
      const insetOf = (v, ax) => (onTrack(v, ax) ? 24 : (ax === 'x' && v === 100 ? 16 : 12));
      const roofMat = new THREE.MeshStandardMaterial({ color: '#6d7075', roughness: 0.9 });
      const W3 = [15, 20, 25], H3 = [10.5, 14, 21, 28];
      const bm = new Map(), roofM = new Map(), baseM = new Map(), hvac = [];
      const geoCache = new Map(); const gGet = (w, h) => { const k = w + '_' + h; if (!geoCache.has(k)) geoCache.set(k, mkBox(w, h, 18)); return geoCache.get(k); };
      const addLot = (cx, cz, w, h, look) => {
        const key = w + '_' + h; (bm.get(key + '_' + look) || bm.set(key + '_' + look, []).get(key + '_' + look)).push(M(cx, 0, cz, 0));
        (roofM.get(key) || roofM.set(key, []).get(key)).push(M(cx, h, cz, 0));
        (baseM.get(w) || baseM.set(w, []).get(w)).push(M(cx, 0, cz, 0));
        if (rnd(cx * 7 + cz * 13) > 0.45) hvac.push(M(cx + (rnd(cx) - 0.5) * 6, h + 0.9, cz + (rnd(cz) - 0.5) * 5, 0, [1.5 + rnd(cx + cz) * 2.2, 1 + rnd(cz) * 0.6, 1.2 + rnd(cx - cz) * 2]));
      };
      const hitsNamed = (x, z, w, d) => named.some((n) => Math.abs(x - n.x) < n.r + w / 2 + 2 && Math.abs(z - n.z) < n.r + d / 2 + 2);
      let seedN = 17; const lotOK = (rx, z, w, d) => { const wx = fx(rx); if (inRect({ x: wx, z }, PENT, 14) || inRect({ x: wx, z }, PED, 6) || hitsNamed(wx, z, w, d)) return false; return true; };
      for (let i = 0; i < XS.length - 1; i++) for (let j = 0; j < ZS.length - 1; j++) {
        const xa = XS[i] + insetOf(XS[i], 'x'), xb = XS[i + 1] - insetOf(XS[i + 1], 'x'), za = ZS[j] + insetOf(ZS[j], 'z'), zb = ZS[j + 1] - insetOf(ZS[j + 1], 'z');
        if (xb - xa < 40 || zb - za < 40) continue;
        const D = 18; // building depth
        const row = (ax, a0, a1, fixed, flip) => { // lots along an edge
          let cur = a0 + rnd(++seedN) * 3;
          while (cur < a1 - 12) {
            const w = W3[Math.floor(rnd(++seedN) * 3)], h = H3[Math.min(3, Math.floor(Math.pow(rnd(++seedN), 1.6) * 4))], look = Math.floor(rnd(++seedN) * 4);
            if (cur + w > a1) break;
            const c1 = cur + w / 2, c2 = fixed + (flip ? -D / 2 : D / 2);
            const x = ax === 'x' ? c1 : c2, z = ax === 'x' ? c2 : c1;
            if (ax === 'x') { if (lotOK(x, z, w, D)) addLot(fx(x), z, w, h, look); }
            else { if (lotOK(x, z, D, w)) { const g = gGet(w, h); const key = w + '_' + h; (bm.get('r' + key + '_' + look) || bm.set('r' + key + '_' + look, []).get('r' + key + '_' + look)).push(M(fx(x), 0, z, PI / 2)); (baseM.get('r' + w) || baseM.set('r' + w, []).get('r' + w)).push(M(fx(x), 0, z, PI / 2)); (roofM.get('r' + key) || roofM.set('r' + key, []).get('r' + key)).push(M(fx(x), h, z, PI / 2)); } }
            cur += w + (rnd(++seedN) > 0.7 ? 2 + rnd(seedN) * 4 : 0.4);
          }
        };
        row('x', xa, xb, za, false); row('x', xa, xb, zb, true);
        row('z', za + D + 1, zb - D - 1, xa, false); row('z', za + D + 1, zb - D - 1, xb, true);
        // block interior: large mid-rise or surface parking
        const iw = xb - xa - 2 * D - 4, id = zb - za - 2 * D - 4;
        if (iw > 26 && id > 26) {
          const icx = (xa + xb) / 2, icz = (za + zb) / 2;
          if (rnd(++seedN) > 0.45 && lotOK(icx, icz, Math.min(iw, 36), Math.min(id, 30))) addLot(fx(icx), icz, 25, H3[1 + Math.floor(rnd(seedN + 1) * 3)], Math.floor(rnd(seedN + 2) * 4));
          else if (lotOK(icx, icz, iw, id)) { const lot = new THREE.Mesh(new THREE.PlaneGeometry(iw, id).rotateX(-PI / 2), new THREE.MeshStandardMaterial({ color: '#4a4d54', roughness: 0.95 })); lot.position.set(fx(icx), 0.028, icz); lot.receiveShadow = true; ctx.group.add(lot); }
        }
      }
      const unit = (k) => k.startsWith('r') ? k.slice(1) : k;
      const baseTex = (awn) => canvasTex(256, 128, (c, w, h) => { c.fillStyle = '#d9d2c0'; c.fillRect(0, 0, w, h); for (let x = 0; x < 4; x++) { c.fillStyle = '#1b2638'; c.fillRect(8 + x * 62, 30, 50, 90); c.fillStyle = 'rgba(150,200,255,.3)'; c.fillRect(8 + x * 62, 30, 50, 28); c.fillStyle = '#3b2c20'; c.fillRect(x * 62 + 4, 24, 58, 6); } c.fillStyle = awn; for (let x = 0; x < 256; x += 32) { c.fillRect(x, 0, 16, 22); c.fillStyle = '#f2ece0'; c.fillRect(x + 16, 0, 16, 22); c.fillStyle = awn; } }, { aniso: 8 });
      const baseMats = ['#b3262e', '#1f4d8a', '#1d6a46', '#7a1f6b'].map((a) => new THREE.MeshStandardMaterial({ map: baseTex(a), roughness: 0.8 }));
      for (const [key, arr] of bm) { const rot = key[0] === 'r', kk = unit(key), [w, h, look] = kk.split('_').map(Number); if (!arr.length) continue; ctx.inst(gGet(w, h), looks[look], arr, { cast: true }); }
      for (const [key, arr] of roofM) { const kk = unit(key), [w, h] = kk.split('_').map(Number); ctx.inst(new THREE.BoxGeometry(w + 0.7, 0.9, 18.7).translate(0, 0.45, 0), roofMat, arr, { cast: true }); }
      for (const [key, arr] of baseM) { const w = +unit(String(key)); const half = Math.ceil(arr.length / 4); for (let q = 0; q < 4; q++) { const part = arr.filter((_, i) => i % 4 === q); if (part.length) { const g = new THREE.BoxGeometry(w + 0.25, 4.6, 18.25).translate(0, 2.3, 0); const uv = g.attributes.uv; for (let u = 0; u < uv.count; u++) uv.setXY(u, uv.getX(u) * (w / 6), uv.getY(u)); ctx.inst(g, baseMats[q], part, { cast: false }); } } }
      if (hvac.length) ctx.inst(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), new THREE.MeshStandardMaterial({ color: '#9aa0a6', roughness: 0.6, metalness: 0.4 }), hvac, { cast: true });
      // ---- street surfaces: asphalt ribbons with sidewalks along every grid line that is not the race track
      const asph = new THREE.MeshStandardMaterial({ color: '#40434b', roughness: 0.92 }), walk = new THREE.MeshStandardMaterial({ color: '#b9b5aa', roughness: 0.95 });
      const strip = (x0, z0, x1, z1, w, mat, y) => { const L = Math.hypot(x1 - x0, z1 - z0), g = new THREE.Mesh(new THREE.PlaneGeometry(w, L).rotateX(-PI / 2), mat); g.position.set(fx((x0 + x1) / 2), y, (z0 + z1) / 2); g.rotation.y = Math.atan2(fx(x1) - fx(x0), z1 - z0) * 0 + (Math.abs(x1 - x0) > Math.abs(z1 - z0) ? PI / 2 : 0); g.receiveShadow = true; ctx.group.add(g); };
      const dashM = new THREE.MeshBasicMaterial({ color: '#d8c36a' });
      for (const xv of XS) { if (onTrack(xv, 'x') || xv === 100) continue; strip(xv, ZS[0], xv, ZS[ZS.length - 1], 8, walk, 0.018); strip(xv, ZS[0], xv, ZS[ZS.length - 1], 19, asph, 0.021); strip(xv, ZS[0], xv, ZS[ZS.length - 1], 0.25, dashM, 0.024); }
      for (const zv of ZS) { if (onTrack(zv, 'z')) continue; strip(XS[0], zv, XS[XS.length - 1], zv, 8, walk, 0.018); strip(XS[0], zv, XS[XS.length - 1], zv, 19, asph, 0.021); strip(XS[0], zv, XS[XS.length - 1], zv, 0.25, dashM, 0.024); }
      // ---- Iowa River: ribbon of water with grassy banks to the west of downtown
      { const rv = (zz) => -520 + Math.sin(zz / 210) * 40;
        const pts = []; for (let zz = -760; zz <= 640; zz += 20) pts.push([rv(zz), zz]);
        const wg = new THREE.BufferGeometry(), pos = [], idx = []; pts.forEach(([x, z], i) => { pos.push(fx(x - 28), -0.6, z, fx(x + 28), -0.6, z); if (i) { const k = i * 2; idx.push(k - 2, k - 1, k, k - 1, k + 1, k); } });
        wg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); wg.setIndex(idx); wg.computeVertexNormals();
        const water = new THREE.Mesh(wg, new THREE.MeshStandardMaterial({ color: '#2f6f93', roughness: 0.08, metalness: 0.15, transparent: true, opacity: 0.92, side: THREE.DoubleSide })); ctx.group.add(water);
        const bank = new THREE.BufferGeometry(), bp = [], bi = []; pts.forEach(([x, z], i) => { bp.push(fx(x - 62), -0.04, z, fx(x + 62), -0.04, z); if (i) { const k = i * 2; bi.push(k - 2, k - 1, k, k - 1, k + 1, k); } });
        bank.setAttribute('position', new THREE.Float32BufferAttribute(bp, 3)); bank.setIndex(bi); bank.computeVertexNormals();
        const banks = new THREE.Mesh(bank, new THREE.MeshStandardMaterial({ color: '#5f8f48', roughness: 1, side: THREE.DoubleSide })); banks.receiveShadow = true; ctx.group.add(banks);
        // bridge at Burlington St
        const br = new THREE.Mesh(new THREE.BoxGeometry(150, 1.2, 18), asph); br.position.set(fx(rv(-478)), 0.1, -478); ctx.group.add(br);
        for (const o of [-1, 1]) { const rl = new THREE.Mesh(new THREE.BoxGeometry(150, 1.1, 0.6), stone); rl.position.set(fx(rv(-478)), 0.9, -478 + o * 9); ctx.group.add(rl); }
        for (let k = 0; k < 40; k++) { const z = -740 + k * 34; tpush({ x: fx(rv(z) - 70 + (k % 2) * 140), z, y: 0, r: rnd(k + 5) }); } }
      // ---- trees
      const trunk = new THREE.CylinderGeometry(0.22, 0.32, 3.4, 6).translate(0, 1.7, 0);
      const crown = new THREE.IcosahedronGeometry(2.7, 1).scale(1, 0.9, 1).translate(0, 5.2, 0);
      const tm = new THREE.MeshStandardMaterial({ color: '#5b4330', roughness: 1 }), cm = new THREE.MeshStandardMaterial({ color: '#4c8a3d', roughness: 0.95, flatShading: true });
      const tp = ctx.along(10, { out: 1.6, jitter: 0.5 }).filter((p, i) => i % 2 === 0 && !blocked(p));
      tp.push(...extraTrees);
      for (let k = 0; k < 30; k++) tp.push({ x: fx(-100 + Math.sin(k * 12.9) * 66), z: 10 + Math.cos(k * 7.3) * 78, y: 0, r: (k * 0.137) % 1 });
      for (let k = 0; k < 16; k++) tp.push({ x: fx(k % 2 ? 91 : 109), z: -154 - k * 10.5, y: 0, r: (k * 0.31) % 1 });
      ctx.inst(trunk, tm, tp.map((p) => M(p.x, 0, p.z, p.r * 6, 0.9 + p.r * 0.5)), { cast: true });
      ctx.inst(crown, cm, tp.map((p) => M(p.x, 0, p.z, p.r * 6, 0.9 + p.r * 0.5)), { cast: true });
      // ---- street lights
      const sl = P.streetlight(); const sm = [];
      for (let i = 0; i < track.N; i += 6) for (const s of [-1, 1]) {
        const o = s * (track.W[i] / 2 + track.wallGap + 1.2); const p = track.pointAt(i, o);
        sm.push(M(p.x, 0, p.z, Math.atan2(-track.RZ[i] * s, track.RX[i] * s)));
      }
      ctx.inst(sl.solid, m.vc, sm); ctx.inst(sl.glow, m.glow, sm);
    },
  },
};
