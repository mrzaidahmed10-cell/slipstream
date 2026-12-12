// Procedural vehicle models (3 karts + 3 small cars). Static parts are merged per material
// into a handful of meshes; wheels, head and steering wheel stay separate so they can animate.
import { THREE, mergeGeometries, toCreasedNormals, canvasTex, glowTex } from './gfx.js';
import { FINISHES, RIMS, GLOWS, FLAMES, HELMETS } from '../core/customize.js';
import { VEHICLE_BY_ID, PAINT_BY_ID } from '../core/vehicles.js';

const V3 = THREE.Vector3;
const PI = Math.PI;

// ============================================================ geometry helpers
function smoothPoly(pts, iters = 2) {
  let p = pts;
  for (let it = 0; it < iters; it++) {
    const out = [];
    for (let i = 0; i < p.length; i++) {
      const a = p[i], b = p[(i + 1) % p.length];
      out.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25]);
      out.push([a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
    }
    p = out;
  }
  return p;
}

function shapeFrom(pts) {
  const s = new THREE.Shape();
  s.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) s.lineTo(pts[i][0], pts[i][1]);
  s.closePath();
  return s;
}

// Side-profile (z,y) polygon extruded across the car's width (x). Optional vertex deformer.
function profileSolid(pts, width, { smooth = 2, bevel = 0.07, deform = null, crease = 0.85 } = {}) {
  const shape = shapeFrom(smoothPoly(pts, smooth));
  const bt = bevel;
  const g = new THREE.ExtrudeGeometry(shape, { depth: Math.max(0.01, width - 2 * bt), bevelEnabled: true, bevelThickness: bt, bevelSize: bt * 0.8, bevelSegments: 3, curveSegments: 4 });
  g.translate(0, 0, -(width - 2 * bt) / 2);
  g.rotateY(-PI / 2); // x_s -> z, extrusion -> x
  if (deform) {
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const o = deform(p.getX(i), p.getY(i), p.getZ(i));
      p.setXYZ(i, o[0], o[1], o[2]);
    }
  }
  return toCreasedNormals(g, crease);
}

function rbox(w, h, d, r = 0.05) {
  r = Math.min(r, w / 2 - 0.002, h / 2 - 0.002, d / 2 - 0.002);
  const bs = r * 0.6, bt = r * 0.6;
  const iw = Math.max(0.002, w - 2 * bs), ih = Math.max(0.002, h - 2 * bs);
  const x = -iw / 2, y = -ih / 2, rr = Math.max(0.001, r - bs);
  const s = new THREE.Shape();
  s.moveTo(x + rr, y);
  s.lineTo(x + iw - rr, y); s.quadraticCurveTo(x + iw, y, x + iw, y + rr);
  s.lineTo(x + iw, y + ih - rr); s.quadraticCurveTo(x + iw, y + ih, x + iw - rr, y + ih);
  s.lineTo(x + rr, y + ih); s.quadraticCurveTo(x, y + ih, x, y + ih - rr);
  s.lineTo(x, y + rr); s.quadraticCurveTo(x, y, x + rr, y);
  const g = new THREE.ExtrudeGeometry(s, { depth: Math.max(0.002, d - 2 * bt), bevelEnabled: true, bevelThickness: bt, bevelSize: bs, bevelSegments: 2, curveSegments: 3 });
  g.translate(0, 0, -(d - 2 * bt) / 2);
  return toCreasedNormals(g, 0.9);
}

function ellipsoid(rx, ry, rz, ws = 24, hs = 16) {
  const g = new THREE.SphereGeometry(1, ws, hs);
  g.scale(rx, ry, rz);
  return g;
}

function cyl(r1, r2, h, seg = 16) { return new THREE.CylinderGeometry(r1, r2, h, seg); }

function lathe(profile, seg = 32) {
  return new THREE.LatheGeometry(profile.map((p) => new THREE.Vector2(p[0], p[1])), seg);
}

// Matrix for a capsule/cylinder spanning a -> b (geometry has its axis along Y).
function between(a, b) {
  const A = new V3(...a), B = new V3(...b);
  const mid = A.clone().add(B).multiplyScalar(0.5);
  const dir = B.clone().sub(A);
  const len = dir.length();
  const q = new THREE.Quaternion().setFromUnitVectors(new V3(0, 1, 0), dir.normalize());
  return { mid, q, len };
}
function limbMatrix(a, b) {
  const { mid, q } = between(a, b);
  return new THREE.Matrix4().compose(mid, q, new V3(1, 1, 1));
}

function M(pos = [0, 0, 0], rot = [0, 0, 0], scale = [1, 1, 1]) {
  const e = new THREE.Euler(rot[0], rot[1], rot[2], 'YXZ');
  const q = new THREE.Quaternion().setFromEuler(e);
  if (typeof scale === 'number') scale = [scale, scale, scale];
  return new THREE.Matrix4().compose(new V3(pos[0], pos[1], pos[2]), q, new V3(scale[0], scale[1], scale[2]));
}

// Collects geometry per material key and merges at the end.
class Parts {
  constructor() { this.m = new Map(); }
  add(key, geo, matrix = new THREE.Matrix4()) {
    if (!this.m.has(key)) this.m.set(key, []);
    this.m.get(key).push({ geo, matrix });
    return this;
  }
  mirror(key, geo, pos, rot = [0, 0, 0], scale = [1, 1, 1]) {
    this.add(key, geo, M(pos, rot, scale));
    // mirrored copy across x (flip rotation y/z)
    const mp = [-pos[0], pos[1], pos[2]];
    const g2 = geo;
    const mat = M(mp, [rot[0], -rot[1], -rot[2]], scale);
    this.add(key, g2, mat);
    return this;
  }
  build() {
    const out = {};
    for (const [key, list] of this.m) {
      const gs = list.map(({ geo, matrix }) => {
        let g = geo.clone();
        g.applyMatrix4(matrix);
        if (g.index) g = g.toNonIndexed();
        for (const n of Object.keys(g.attributes)) if (n !== 'position' && n !== 'normal') g.deleteAttribute(n);
        if (!g.attributes.normal) g.computeVertexNormals();
        return g;
      });
      out[key] = mergeGeometries(gs, false);
    }
    return out;
  }
}

// ============================================================ materials
const shared = {};
function sharedMats() {
  if (shared.ready) return shared;
  shared.carbon = new THREE.MeshPhysicalMaterial({ color: 0x15171c, roughness: 0.42, metalness: 0.55, clearcoat: 0.6, clearcoatRoughness: 0.25 });
  shared.metal = new THREE.MeshStandardMaterial({ color: 0xaab2bc, roughness: 0.28, metalness: 1 });
  shared.rimMetal = new THREE.MeshStandardMaterial({ color: 0xc4cad3, roughness: 0.22, metalness: 1, side: THREE.DoubleSide });
  shared.chrome = new THREE.MeshStandardMaterial({ color: 0xf2f5fa, roughness: 0.05, metalness: 1 });
  shared.rubber = new THREE.MeshStandardMaterial({ color: 0x121316, roughness: 0.95, metalness: 0 });
  shared.disc = new THREE.MeshStandardMaterial({ color: 0x8b919a, roughness: 0.4, metalness: 0.9 });
  shared.glass = new THREE.MeshPhysicalMaterial({ color: 0x0b1522, roughness: 0.03, metalness: 0.55, transparent: true, opacity: 0.8, clearcoat: 1, clearcoatRoughness: 0.02, envMapIntensity: 1.5 });
  shared.lens = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.05, metalness: 0, transparent: true, opacity: 0.18, clearcoat: 0.3, envMapIntensity: 0.6, depthWrite: false });
  shared.lightW = new THREE.MeshBasicMaterial({ color: 0xfff3c4 });
  shared.lightR = new THREE.MeshBasicMaterial({ color: 0xff2a2a });
  shared.lightA = new THREE.MeshBasicMaterial({ color: 0xffb020 });
  shared.interior = new THREE.MeshStandardMaterial({ color: 0x1d1f26, roughness: 0.85, side: THREE.DoubleSide });
  shared.leather = new THREE.MeshStandardMaterial({ color: 0x3a2a20, roughness: 0.6, metalness: 0.05 });
  shared.dark = new THREE.MeshStandardMaterial({ color: 0x07080b, roughness: 0.7, metalness: 0.2, side: THREE.DoubleSide });
  shared.visor = new THREE.MeshPhysicalMaterial({ color: 0x0a1220, roughness: 0.03, metalness: 0.85, clearcoat: 1 });
  shared.rimDark = new THREE.MeshStandardMaterial({ color: 0x23262d, roughness: 0.3, metalness: 0.9, side: THREE.DoubleSide });
  shared.bronze = new THREE.MeshStandardMaterial({ color: 0xc88a3a, roughness: 0.3, metalness: 0.95, side: THREE.DoubleSide });
  shared.ready = true;
  return shared;
}

const paintCache = new Map();
function paintMats(color, accent, finish = 'gloss', helmet = null) {
  const key = color + '|' + accent + '|' + finish + '|' + helmet;
  if (paintCache.has(key)) return paintCache.get(key);
  const F = FINISHES.find((f) => f.id === finish) || FINISHES[0];
  const paint = new THREE.MeshPhysicalMaterial({ color, metalness: F.m, roughness: F.r, clearcoat: F.cc, clearcoatRoughness: F.ccr });
  if (F.sheen) { paint.iridescence = 0.9; paint.iridescenceIOR = 1.6; paint.iridescenceThicknessMinimum = 200; paint.iridescenceThicknessMaximum = 520; }
  if (F.id === 'chrome') { paint.envMapIntensity = 1.6; }
  const o = {
    paint,
    accent: new THREE.MeshPhysicalMaterial({ color: accent, metalness: 0.2, roughness: 0.35, clearcoat: 0.8, clearcoatRoughness: 0.1 }),
    suit: new THREE.MeshStandardMaterial({ color: accent, roughness: 0.7 }),
    helmet: new THREE.MeshPhysicalMaterial({ color: helmet || color, metalness: 0.3, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.04 }),
    stripe: new THREE.MeshStandardMaterial({ color: accent, roughness: 0.4, metalness: 0.1, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
  };
  paintCache.set(key, o);
  return o;
}
const rimCache = new Map();
function rimMaterial(R, color, emissive, base) {
  const key = color + '|' + emissive; if (rimCache.has(key)) return rimCache.get(key);
  const m = base.clone(); m.color.set(color); m.metalness = 0.9; m.roughness = 0.25;
  if (emissive) { m.emissive = new THREE.Color(color); m.emissiveIntensity = emissive; }
  rimCache.set(key, m); return m;
}

let _numberTex = new Map();
function numberTexture(n, bg, fg) {
  const key = n + bg + fg;
  if (_numberTex.has(key)) return _numberTex.get(key);
  const t = canvasTex(128, 128, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = bg; ctx.beginPath(); ctx.arc(w / 2, h / 2, w * 0.46, 0, PI * 2); ctx.fill();
    ctx.lineWidth = 6; ctx.strokeStyle = fg; ctx.stroke();
    ctx.fillStyle = fg; ctx.font = 'bold 78px system-ui, Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(String(n), w / 2, h / 2 + 6);
  }, { wrap: false });
  _numberTex.set(key, t);
  return t;
}

// ============================================================ wheels
// Wheel axis is +X (outboard for the right-hand wheel). Left wheels are mirrored by the caller.
const wheelCache = new Map();
const _basis = new THREE.Matrix4().makeBasis(new V3(0, 1, 0), new V3(0, 0, 1), new V3(1, 0, 0)); // shape x->radial(Y), y->tangent(Z), depth->axle(X)
function latheX(profile, seg = 40) { return lathe(profile, seg).rotateZ(-PI / 2); } // profile [r, axial]
function spokeGeo(r0, r1, w0, w1, depth) {
  const s = new THREE.Shape();
  s.moveTo(r0, -w0 / 2); s.lineTo(r1, -w1 / 2); s.lineTo(r1, w1 / 2); s.lineTo(r0, w0 / 2); s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelThickness: depth * 0.25, bevelSize: Math.min(w0, w1) * 0.12, bevelSegments: 2, curveSegments: 2 });
  g.translate(0, 0, -depth / 2);
  return g.applyMatrix4(_basis);
}
const rotX = (a) => new THREE.Matrix4().makeRotationX(a);

function wheelBlueprint(R, w, kind = 'sport') {
  const key = [R, w, kind].join('|');
  if (wheelCache.has(key)) return wheelCache.get(key);
  const rimR = R * ({ kart: 0.58, classic: 0.66, rally: 0.64, offroad: 0.56, muscle: 0.68, multi: 0.72, turbine: 0.75 }[kind] ?? 0.7);
  const chunky = kind === 'rally' || kind === 'offroad';
  const s = R - rimR;
  const hw = w / 2;
  // tyre: bulged sidewall, rounded shoulder
  const half = [[rimR * 0.97, 0.9], [rimR + s * 0.2, 0.98], [rimR + s * 0.55, 1.0], [R - s * 0.2, 0.92], [R - s * 0.05, 0.76], [R, 0.5]];
  const prof = [...half.map(([r, k]) => [r, -hw * k * 0.98]), ...half.slice().reverse().map(([r, k]) => [r, hw * k * 0.98])];
  const tireP = new Parts();
  tireP.add('t', latheX(prof, 44));
  // tread
  const n = kind === 'offroad' ? 24 : kind === 'rally' ? 22 : kind === 'kart' ? 0 : 30;
  const th = kind === 'offroad' ? 0.055 : kind === 'rally' ? 0.034 : 0.014;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * PI * 2;
    for (const sd of [-1, 1]) {
      const b = new THREE.BoxGeometry(w * (chunky ? 0.3 : 0.4), th, kind === 'offroad' ? 0.13 : chunky ? 0.09 : 0.035);
      const q = new THREE.Quaternion().setFromAxisAngle(new V3(1, 0, 0), a).multiply(new THREE.Quaternion().setFromAxisAngle(new V3(0, 1, 0), sd * 0.6));
      tireP.add('t', b, new THREE.Matrix4().compose(new V3(sd * w * (kind === 'rally' ? 0.2 : 0.2), Math.cos(a) * (R + th * 0.3), Math.sin(a) * (R + th * 0.3)), q, new V3(1, 1, 1)));
    }
  }
  if (kind === 'kart') for (const sd of [-1, 1]) tireP.add('t', latheX([[R - 0.004, sd * w * 0.12 - 0.012], [R + 0.012, sd * w * 0.12 - 0.008], [R + 0.012, sd * w * 0.12 + 0.008], [R - 0.004, sd * w * 0.12 + 0.012]], 44)); // slick grooves
  // sidewall ring (lettering band)
  for (const sd of [-1, 1]) tireP.add('t', latheX([[rimR + s * 0.45, sd * hw * 0.99], [rimR + s * 0.62, sd * hw * 0.995], [rimR + s * 0.62, sd * hw * 1.0 + sd * 0.006], [rimR + s * 0.45, sd * hw * 1.0 + sd * 0.006]], 44));

  const rp = new Parts();
  // barrel with lips (double-sided material)
  rp.add('rim', latheX([[rimR * 1.03, -hw * 0.5], [rimR * 1.0, -hw * 0.46], [rimR * 0.9, -hw * 0.4], [rimR * 0.9, hw * 0.4], [rimR * 1.0, hw * 0.46], [rimR * 1.03, hw * 0.5], [rimR * 1.0, hw * 0.52]], 40));
  const xf = hw * 0.34; // face plane of the spokes
  const hubR = rimR * (kind === 'classic' ? 0.3 : 0.2);
  if (kind === 'classic') {
    // retro steel wheel: dished disc, trim ring, chrome hubcap, bolt ring
    rp.add('rim', latheX([[rimR * 0.9, hw * 0.1], [rimR * 0.82, hw * 0.3], [rimR * 0.4, hw * 0.34], [rimR * 0.34, hw * 0.4], [0.001, hw * 0.4]], 36));
    rp.add('rim', latheX([[rimR * 0.96, hw * 0.46], [rimR * 0.96, hw * 0.5], [rimR * 0.9, hw * 0.5], [rimR * 0.9, hw * 0.46]], 36));
    for (let i = 0; i < 8; i++) { const a = (i / 8) * PI * 2; rp.add('hub', new THREE.BoxGeometry(0.02, rimR * 0.2, rimR * 0.06), new THREE.Matrix4().compose(new V3(hw * 0.345, Math.cos(a) * rimR * 0.62, Math.sin(a) * rimR * 0.62), new THREE.Quaternion().setFromAxisAngle(new V3(1, 0, 0), a), new V3(1, 1, 1))); }
    rp.add('hub', latheX([[0.001, hw * 0.62], [hubR * 0.7, hw * 0.58], [hubR, hw * 0.46], [hubR * 1.05, hw * 0.4], [0.001, hw * 0.4]], 28));
  } else {
    const cfg = kind === 'kart' ? { n: 5, w0: rimR * 0.34, w1: rimR * 0.5, dep: hw * 0.3, twin: false }
      : kind === 'rally' ? { n: 6, w0: rimR * 0.26, w1: rimR * 0.46, dep: hw * 0.3, twin: false }
        : kind === 'offroad' ? { n: 6, w0: rimR * 0.3, w1: rimR * 0.5, dep: hw * 0.3, twin: false }
          : kind === 'muscle' ? { n: 5, w0: rimR * 0.2, w1: rimR * 0.36, dep: hw * 0.26, twin: true }
            : kind === 'multi' ? { n: 10, w0: rimR * 0.07, w1: rimR * 0.15, dep: hw * 0.18, twin: false }
              : { n: 5, w0: rimR * 0.13, w1: rimR * 0.22, dep: hw * 0.2, twin: true };
    if (kind === 'turbine') {
      // aero wheel: dished disc with swept blades
      rp.add('rim', latheX([[rimR * 0.93, hw * 0.3], [rimR * 0.9, hw * 0.36], [rimR * 0.4, hw * 0.4], [rimR * 0.22, hw * 0.44], [0.001, hw * 0.45]], 40));
      for (let i = 0; i < 20; i++) {
        const a = (i / 20) * PI * 2;
        rp.add('hub', new THREE.BoxGeometry(0.014, rimR * 0.5, rimR * 0.08), new THREE.Matrix4().compose(new V3(hw * 0.41, Math.cos(a) * rimR * 0.64, Math.sin(a) * rimR * 0.64), new THREE.Quaternion().setFromEuler(new THREE.Euler(a, 0, 0, 'XYZ')).multiply(new THREE.Quaternion().setFromAxisAngle(new V3(0, 1, 0), 0.5)), new V3(1, 1, 1)));
      }
      rp.add('rim', latheX([[rimR * 0.93, hw * 0.3], [rimR * 0.93, hw * 0.4], [rimR * 0.86, hw * 0.42], [rimR * 0.86, hw * 0.34]], 40));
    } else {
      for (let i = 0; i < cfg.n; i++) {
        const a = (i / cfg.n) * PI * 2;
        if (cfg.twin) {
          for (const o of [-1, 1]) {
            const g = spokeGeo(hubR * 1.1, rimR * 0.93, cfg.w0, cfg.w1, cfg.dep);
            rp.add('rim', g, rotX(a + o * 0.12).setPosition(xf, 0, 0));
          }
        } else rp.add('rim', spokeGeo(hubR * 1.1, rimR * 0.93, cfg.w0, cfg.w1, cfg.dep), rotX(a).setPosition(xf, 0, 0));
      }
      if (kind === 'multi') rp.add('rim', new THREE.TorusGeometry(rimR * 0.58, 0.011, 6, 36).rotateY(PI / 2), M([xf + hw * 0.04, 0, 0]));
      if (kind === 'offroad') for (let i = 0; i < 16; i++) { const a = (i / 16) * PI * 2; rp.add('hub', cyl(0.016, 0.016, 0.03, 6).rotateZ(PI / 2), M([hw * 0.5, Math.cos(a) * rimR * 0.97, Math.sin(a) * rimR * 0.97])); }
    }
    rp.add('rim', latheX([[hubR * 1.5, hw * 0.3], [hubR * 1.35, hw * 0.42], [hubR * 0.9, hw * 0.46], [0.001, hw * 0.46]], 24));
    rp.add('hub', latheX([[0.001, hw * 0.56], [hubR * 0.8, hw * 0.52], [hubR, hw * 0.44], [0.001, hw * 0.44]], 24));
    for (let i = 0; i < 5; i++) { const a = (i / 5) * PI * 2 + 0.3; rp.add('rim', cyl(0.014, 0.014, 0.03, 6).rotateZ(PI / 2), M([hw * 0.46, Math.cos(a) * hubR * 1.15, Math.sin(a) * hubR * 1.15])); }
  }
  // brake disc with drilled slots + hat; caliper is static (added to the pivot)
  const dx = -hw * 0.1;
  rp.add('disc', latheX([[rimR * 0.35, dx - 0.015], [rimR * 0.8, dx - 0.015], [rimR * 0.8, dx + 0.015], [rimR * 0.35, dx + 0.015]], 36));
  rp.add('disc', latheX([[0.001, dx + 0.03], [rimR * 0.36, dx + 0.03], [rimR * 0.36, dx - 0.015], [0.001, dx - 0.015]], 24));
  for (let i = 0; i < 22; i++) { const a = (i / 22) * PI * 2; rp.add('dark', new THREE.BoxGeometry(0.004, rimR * 0.34, 0.012), new THREE.Matrix4().compose(new V3(dx + 0.016, Math.cos(a) * rimR * 0.6, Math.sin(a) * rimR * 0.6), new THREE.Quaternion().setFromAxisAngle(new V3(1, 0, 0), a), new V3(1, 1, 1))); }
  const cp = new Parts();
  for (const side of [1, -1]) {
    // caliper sits behind the face at the rear-top quadrant (pivot frame, +x outboard for side=+1)
    const cx = side * dx, a = 2.2;
    const pos = [cx, Math.sin(a) * rimR * 0.58, Math.cos(a) * rimR * 0.58];
    cp.add('cal' + side, rbox(0.075, rimR * 0.3, rimR * 0.36, 0.02), new THREE.Matrix4().compose(new V3(...pos), new THREE.Quaternion().setFromAxisAngle(new V3(1, 0, 0), a - PI / 2), new V3(1, 1, 1)));
  }
  const rb = rp.build();
  const out = { tire: tireP.build().t, rim: rb.rim, hub: rb.hub, disc: rb.disc, dark: rb.dark, cal: cp.build(), R, w, rimKind: kind };
  wheelCache.set(key, out);
  return out;
}

function makeWheel(bp, M_, rimMat, S) {
  const spin = new THREE.Group();
  const tire = new THREE.Mesh(bp.tire, M_.rubber); tire.castShadow = true;
  spin.add(tire, new THREE.Mesh(bp.rim, rimMat), new THREE.Mesh(bp.hub, M_.accent), new THREE.Mesh(bp.disc, S.disc), new THREE.Mesh(bp.dark, S.carbon));
  return spin;
}

// ============================================================ loft kit (smooth lofted bodies + implicit surface queries)
const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;
// monotone cubic through [z, v] control points -> f(z)
function curve(pts) {
  const n = pts.length, xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]), d = [], m = [];
  for (let i = 0; i < n - 1; i++) d[i] = (ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]);
  m[0] = d[0]; m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) { m[i] = m[i + 1] = 0; continue; }
    const a = m[i] / d[i], b = m[i + 1] / d[i], s = a * a + b * b;
    if (s > 9) { const t = 3 / Math.sqrt(s); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }
  }
  return (z) => {
    if (z <= xs[0]) return ys[0]; if (z >= xs[n - 1]) return ys[n - 1];
    let i = 0; while (z > xs[i + 1]) i++;
    const h = xs[i + 1] - xs[i], t = (z - xs[i]) / h, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h * m[i + 1];
  };
}
const fn = (v) => (typeof v === 'function' ? v : () => v);

// A body lofted along Z. Cross-section is a superellipse (|x/w|^n + |y/h|^n = 1) with separate top/bottom exponents.
class Loft {
  constructor(o) {
    this.z0 = o.z0; this.z1 = o.z1;
    this.top = fn(o.top); this.bot = fn(o.bot); this.hw = fn(o.hw); this.cx = fn(o.cx ?? 0);
    this.nt = fn(o.nTop ?? 2.6); this.nb = fn(o.nBot ?? 4);
    this.r0 = o.r0 ?? 0.3; this.r1 = o.r1 ?? 0.3; this.ew = o.ew ?? 0.5; this.eh = o.eh ?? 0.4;
    this.cap0 = !!o.cap0; this.cap1 = !!o.cap1;
  }
  prof(z) {
    let f = 1; const d0 = z - this.z0, d1 = this.z1 - z;
    if (d0 < this.r0) { const u = 1 - d0 / this.r0; f = Math.sqrt(Math.max(0, 1 - u * u)); }
    else if (d1 < this.r1) { const u = 1 - d1 / this.r1; f = Math.sqrt(Math.max(0, 1 - u * u)); }
    const top = this.top(z), bot = this.bot(z);
    return { xc: this.cx(z), w: this.hw(z) * Math.pow(f, this.ew), yc: (top + bot) / 2, hh: ((top - bot) / 2) * Math.pow(f, this.eh), nt: this.nt(z), nb: this.nb(z) };
  }
  F(x, y, z) {
    if (z <= this.z0 || z >= this.z1) return 1;
    const p = this.prof(z); if (p.w < 1e-4 || p.hh < 1e-4) return 1;
    const sy = (y - p.yc) / p.hh, n = sy >= 0 ? p.nt : p.nb;
    return Math.pow(Math.abs((x - p.xc) / p.w), n) + Math.pow(Math.abs(sy), n) - 1;
  }
  at(z, th, off = 0) {
    const p = this.prof(z), c = Math.cos(th), s = Math.sin(th), n = s >= 0 ? p.nt : p.nb;
    const P = new V3(p.xc + p.w * Math.sign(c) * Math.pow(Math.abs(c), 2 / n), p.yc + p.hh * Math.sign(s) * Math.pow(Math.abs(s), 2 / n), z);
    return off ? P.addScaledVector(this.normal(P), off) : P;
  }
  normal(P) {
    const e = 0.004;
    return new V3(this.F(P.x + e, P.y, P.z) - this.F(P.x - e, P.y, P.z), this.F(P.x, P.y + e, P.z) - this.F(P.x, P.y - e, P.z), this.F(P.x, P.y, P.z + e) - this.F(P.x, P.y, P.z - e)).normalize();
  }
  // first surface hit along an axis. 'x': (a=z,b=y), 'y': (a=x,b=z), 'z': (a=x,b=y). dir: +1/-1 = which side the ray comes from.
  hit(axis, a, b, dir = 1) {
    let P;
    const bis = (lo, hi, mk) => { for (let i = 0; i < 26; i++) { const m = (lo + hi) / 2; if (this.F(...mk(m)) < 0) lo = m; else hi = m; } return (lo + hi) / 2; };
    if (axis === 'x') {
      const z = a, y = b, p = this.prof(z), xc = p.xc;
      if (this.F(xc, y, z) >= 0) return null;
      const t = bis(0, p.w * 1.3 + 0.05, (m) => [xc + dir * m, y, z]); P = new V3(xc + dir * t, y, z);
    } else if (axis === 'y') {
      const x = a, z = b, p = this.prof(z);
      if (this.F(x, p.yc, z) >= 0) return null;
      const t = bis(0, p.hh * 1.3 + 0.05, (m) => [x, p.yc + dir * m, z]); P = new V3(x, p.yc + dir * t, z);
    } else {
      const x = a, y = b, e = dir > 0 ? this.z1 : this.z0; let zo = e + dir * 0.02, zi = null;
      for (let k = 0; k < 400; k++) { const z = e - dir * k * 0.01; if (this.F(x, y, z) < 0) { zi = z; break; } zo = z; }
      if (zi === null) return null;
      let lo = zi, hi = zo; for (let i = 0; i < 26; i++) { const m = (lo + hi) / 2; if (this.F(x, y, m) < 0) lo = m; else hi = m; }
      P = new V3(x, y, (lo + hi) / 2);
    }
    return { p: P, n: this.normal(P) };
  }
  geometry({ nz = 100, nr = 48, deform = null, split = null } = {}) {
    const pos = [], inf = [];
    for (let i = 0; i <= nz; i++) {
      const z = this.z0 + (this.z1 - this.z0) * (0.5 - 0.5 * Math.cos(PI * i / nz)), p = this.prof(z);
      for (let j = 0; j < nr; j++) {
        const th = (j / nr) * PI * 2, c = Math.cos(th), s = Math.sin(th), n = s >= 0 ? p.nt : p.nb;
        const sx = Math.sign(c) * Math.pow(Math.abs(c), 2 / n), sy = Math.sign(s) * Math.pow(Math.abs(s), 2 / n);
        let v = [p.xc + p.w * sx, p.yc + p.hh * sy, z];
        if (deform) v = deform(v[0], v[1], v[2], { sx, sy, th, i, j });
        pos.push(...v); inf.push(split ? split(v[0], v[1], v[2], { sx, sy, th }) : 0);
      }
    }
    const build = (alt) => {
      const idx = [];
      for (let i = 0; i < nz; i++) for (let j = 0; j < nr; j++) {
        const a = i * nr + j, b = i * nr + (j + 1) % nr, c = (i + 1) * nr + j, d = (i + 1) * nr + (j + 1) % nr;
        for (const t of [[a, b, c], [b, d, c]]) {
          const cnt = t.reduce((k, v) => k + (inf[v] > 0.5 ? 1 : 0), 0);
          const isAlt = cnt >= 2;
          if (isAlt === alt) idx.push(...t);
        }
      }
      if (!idx.length) return null;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(idx); g.computeVertexNormals();
      // orientation: the side vertex (j=0) must point +x outward
      const mid = Math.floor(nz / 2) * nr, nx = g.attributes.normal.getX(mid);
      if (nx * (pos[mid * 3] - this.cx(pos[mid * 3 + 2])) < 0) { for (let k = 0; k < idx.length; k += 3) { const t = idx[k + 1]; idx[k + 1] = idx[k + 2]; idx[k + 2] = t; } g.setIndex(idx); g.computeVertexNormals(); }
      return g;
    };
    const main = build(false);
    return { main, alt: split ? build(true) : null };
  }
}

// carve wheel arches (vertical push of the lower hull) -- list of {z, y, r, xIn}
function archDeform(list, extra = null) {
  return (x, y, z, info) => {
    for (const a of list) {
      const dz = z - a.z;
      if (Math.abs(dz) < a.r) {
        const ay = a.y + Math.sqrt(a.r * a.r - dz * dz), m = sstep(a.xIn - 0.07, a.xIn, Math.abs(x));
        if (y < ay) y += (ay - y) * m;
      }
    }
    return extra ? extra(x, y, z, info) : [x, y, z];
  };
}
// dark half-pipe liner + trim lip for a wheel arch
function archLiner(P, side, a, x0, x1) {
  const len = Math.abs(x1 - x0);
  P.add('dark', new THREE.CylinderGeometry(a.r - 0.012, a.r - 0.012, len, 28, 1, true, -0.2, PI + 0.4).rotateZ(PI / 2), M([side * (x0 + x1) / 2, a.y, a.z], [0, 0, 0]));
}
function tube(pts, r, seg = 40, rad = 8) {
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => (p.isVector3 ? p : new V3(...p))), false, 'centripetal'), seg, r, rad, false);
}
// thin ribbon laid on a loft surface through hits: pts [[a,b],...] in the axis plane
function ribbon(P, key, loft, axis, pts, w, dir = 1, off = 0.004) {
  const hs = pts.map(([a, b]) => loft.hit(axis, a, b, dir)).filter(Boolean);
  if (hs.length < 2) return;
  const pos = [], idx = [];
  hs.forEach((h, i) => {
    const t = (hs[Math.min(hs.length - 1, i + 1)].p.clone().sub(hs[Math.max(0, i - 1)].p)).normalize();
    const side = new V3().crossVectors(t, h.n).normalize().multiplyScalar(w / 2);
    const c = h.p.clone().addScaledVector(h.n, off);
    pos.push(...c.clone().add(side).toArray(), ...c.clone().sub(side).toArray());
  });
  for (let i = 0; i < hs.length - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  // face outward
  if (g.attributes.normal.getX(0) * hs[0].n.x + g.attributes.normal.getY(0) * hs[0].n.y + g.attributes.normal.getZ(0) * hs[0].n.z < 0) { for (let k = 0; k < idx.length; k += 3) { const t = idx[k + 1]; idx[k + 1] = idx[k + 2]; idx[k + 2] = t; } g.setIndex(idx); g.computeVertexNormals(); }
  P.add(key, g);
}
// filled patch in loft parameter space (z, theta)
function fillPatch(P, key, loft, z0, z1, t0, t1, off = 0.008, nz = 16, nt = 12) {
  const pos = [], idx = [];
  for (let i = 0; i <= nz; i++) for (let j = 0; j <= nt; j++) pos.push(...loft.at(lerp(z0, z1, i / nz), lerp(t0, t1, j / nt), off).toArray());
  for (let i = 0; i < nz; i++) for (let j = 0; j < nt; j++) { const a = i * (nt + 1) + j, b = a + 1, c = a + nt + 1, d = c + 1; idx.push(a, b, c, b, d, c); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  const mid = loft.at(lerp(z0, z1, 0.5), lerp(t0, t1, 0.5), 0), k = (Math.floor(nz / 2) * (nt + 1) + Math.floor(nt / 2));
  const nrm = new V3(g.attributes.normal.getX(k), g.attributes.normal.getY(k), g.attributes.normal.getZ(k));
  if (nrm.dot(loft.normal(mid)) < 0) { for (let q = 0; q < idx.length; q += 3) { const t = idx[q + 1]; idx[q + 1] = idx[q + 2]; idx[q + 2] = t; } g.setIndex(idx); g.computeVertexNormals(); }
  P.add(key, g);
}
// tube following loft-parameter points [[z,theta],...]
function railOn(P, key, loft, pts, r, off = 0.0) { P.add(key, tube(pts.map(([z, t]) => loft.at(z, t, off)), r, pts.length * 8, 8)); }

// ---- flush fittings placed on the hull
const hitZ = (hull, x, y, side) => hull.hit('z', x, y, side === 'front' ? 1 : -1);
function onSurface(h, off = -0.012, roll = 0) {
  const n = h.n.clone().normalize();
  let x = new V3().crossVectors(new V3(0, 1, 0), n);
  if (x.lengthSq() < 1e-6) x.set(1, 0, 0);
  x.normalize();
  const y = new V3().crossVectors(n, x);
  const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, n));
  if (roll) q.multiply(new THREE.Quaternion().setFromAxisAngle(new V3(0, 0, 1), roll));
  return new THREE.Matrix4().compose(h.p.clone().addScaledVector(n, off), q, new V3(1, 1, 1));
}
// round retro headlamp: chrome bezel ring, reflector bowl, bulb, clear lens
function lampRound(P, hull, x, y, side, r, key = 'lightW', bezel = 'chrome') {
  const h = hitZ(hull, x, y, side); if (!h) return;
  const m = onSurface(h, -0.03);
  P.add(bezel, latheZ([[r * 1.0, 0.0], [r * 1.24, 0.0], [r * 1.26, 0.04], [r * 1.18, 0.075], [r * 1.0, 0.07]]), m);
  P.add(key, cyl(r * 0.96, r * 0.96, 0.02, 24).rotateX(PI / 2).translate(0, 0, 0.03), m);
  P.add('chrome', new THREE.TorusGeometry(r * 0.55, r * 0.07, 6, 20).translate(0, 0, 0.045), m);
  P.add(key, new THREE.SphereGeometry(r * 0.38, 14, 10).translate(0, 0, 0.05), m);
  P.add('lens', new THREE.SphereGeometry(r * 1.02, 22, 10, 0, PI * 2, 0, PI / 2).scale(1, 1, 0.3).translate(0, 0, 0.065), m);
}
function latheZ(profile, seg = 28) { return lathe(profile, seg).rotateX(PI / 2); } // profile [r, z]
// modern lamp: dark housing, bright strip, clear lens cover
function lampBar(P, hull, x, y, side, w, h, key, roll = 0, off = -0.02) {
  const hit = hitZ(hull, x, y, side); if (!hit) return;
  const m = onSurface(hit, off, roll);
  P.add('dark', rbox(w * 1.12, h * 1.5, 0.07, Math.min(0.03, h * 0.3)).translate(0, 0, 0.034), m);
  P.add(key, rbox(w * 0.94, h * 0.9, 0.05, Math.min(0.02, h * 0.2)).translate(0, 0.0, 0.052), m);
  P.add('chrome', rbox(w * 0.2, h * 0.7, 0.03, 0.008).translate(-w * 0.32, 0, 0.056), m);
  P.add('lens', rbox(w * 1.04, h * 1.3, 0.025, Math.min(0.02, h * 0.25)).translate(0, 0, 0.072), m);
}
function tailCluster(P, hull, x, y, side, w, h, roll = 0) {
  const hit = hitZ(hull, x, y, side); if (!hit) return;
  const m = onSurface(hit, -0.02, roll);
  P.add('dark', rbox(w * 1.1, h * 1.4, 0.07, Math.min(0.03, h * 0.3)).translate(0, 0, 0.034), m);
  P.add('lightR', rbox(w * 0.64, h * 0.8, 0.04, 0.012).translate(w * 0.17 * Math.sign(x || 1) * -1, 0, 0.052), m);
  P.add('lightA', rbox(w * 0.22, h * 0.8, 0.04, 0.01).translate(w * 0.38 * Math.sign(x || 1), 0, 0.052), m);
  P.add('lens', rbox(w * 1.04, h * 1.2, 0.02, 0.012).translate(0, 0, 0.07), m);
}
function plate(P, hull, x, y, side, w, h, key, d = 0.06, off = -0.02) {
  const hit = hitZ(hull, x, y, side); if (!hit) return null;
  P.add(key, rbox(w, h, d, Math.min(0.02, h * 0.3)).translate(0, 0, d / 2 + 0.002), onSurface(hit, off));
  return hit;
}
function slats(P, hull, x, y, side, w, n, gap, key = 'carbon', vertical = false) {
  for (let i = 0; i < n; i++) {
    const hit = vertical ? hitZ(hull, x + (i - (n - 1) / 2) * gap, y, side) : hitZ(hull, x, y + i * gap, side); if (!hit) continue;
    P.add(key, vertical ? rbox(0.014, w, 0.03, 0.005).translate(0, 0, 0.05) : rbox(w, 0.014, 0.03, 0.005).translate(0, 0, 0.05), onSurface(hit, -0.002));
  }
}
function mirrorAt(P, s, x, y, z, key = 'paint') {
  P.add('carbon', rbox(0.1, 0.035, 0.035, 0.012), limbMatrix([s * (x - 0.1), y - 0.02, z], [s * x, y, z]));
  P.add(key, ellipsoid(0.07, 0.055, 0.1, 18, 12), M([s * (x + 0.04), y + 0.01, z - 0.01]));
  P.add('glass', rbox(0.012, 0.075, 0.13, 0.004), M([s * (x + 0.04), y + 0.01, z - 0.045 + 0.04], [0, s * 0.35, 0]).setPosition(s * (x + 0.04), y + 0.01, z - 0.012));
}
// chrome/carbon bumper bar wrapping the hull plan (sampled from the hull front/back)
function bumperBar(P, hull, side, y, r, key = 'chrome', inset = 0.03, xmax = 0.9) {
  const pts = [];
  for (let k = -6; k <= 6; k++) {
    const x = (k / 6) * xmax, h = hitZ(hull, x, y, side); if (!h) continue;
    pts.push(h.p.clone().addScaledVector(h.n, r - inset));
  }
  if (pts.length < 3) return;
  P.add(key, tube(pts, r, 36, 8));
  for (const p of [pts[0], pts[pts.length - 1]]) P.add(key, new THREE.SphereGeometry(r, 10, 8), new THREE.Matrix4().makeTranslation(p.x, p.y, p.z));
}
function exhaustTip(P, x, y, z, r, key = 'chrome') {
  P.add(key, latheZ([[r * 0.8, -0.1], [r, -0.1], [r * 1.05, 0.12], [r * 0.9, 0.14], [r * 0.85, 0.1], [r * 0.82, -0.1]]).scale(1, 1, -1), M([x, y, z + 0.0]));
  P.add('dark', new THREE.CircleGeometry(r * 0.85, 16).rotateY(PI), M([x, y, z - 0.1]));
}

// ============================================================ blueprint cache
const blueprints = new Map();

function kartBlueprint(look) {
  const P = new Parts();
  const W = look.width, nose = look.nose, tireK = look.tire;
  const Rr = 0.38 * tireK, wr = 0.36 * tireK, Rf = 0.3 * tireK, wf = 0.24 * tireK;
  const zr = -0.98, zf = 0.98 + (nose - 1) * 0.28;
  const xr = W / 2 - 0.1, xf = W / 2 - 0.2;
  const frontZ = zf + 0.7 * nose;

  // chassis
  P.add('carbon', rbox(W * 0.7, 0.1, 2.7 + (nose - 1) * 0.5, 0.04), M([0, 0.27, 0.1 + (nose - 1) * 0.2]));
  P.add('carbon', cyl(0.05, 0.05, W * 0.92, 10).rotateZ(PI / 2), M([0, Rr, zr]));
  P.add('carbon', cyl(0.04, 0.04, W * 0.84, 10).rotateZ(PI / 2), M([0, Rf, zf]));
  // wishbones
  for (const s of [-1, 1]) {
    P.add('metal', cyl(0.018, 0.018, 0.55, 6), limbMatrix([s * 0.18, 0.34, zf - 0.12], [s * xf, Rf + 0.02, zf]));
    P.add('metal', cyl(0.018, 0.018, 0.55, 6), limbMatrix([s * 0.18, 0.34, zf + 0.12], [s * xf, Rf + 0.02, zf]));
    P.add('metal', cyl(0.02, 0.02, 0.4, 6), limbMatrix([s * 0.25, 0.4, 0.55], [s * 0.18, 0.28, zf]));
  }
  // side pods (lofted) with intake and accent flash
  const podX = W / 2 - 0.46;
  const pz1 = 0.75 + (nose - 1) * 0.2;
  for (const sd of [-1, 1]) {
    const pod = new Loft({ z0: -0.6, z1: pz1, cx: sd * podX, top: curve([[-0.6, 0.66], [0.2, 0.72], [pz1, 0.58]]), bot: 0.3, hw: curve([[-0.6, 0.2], [0.1, 0.25], [pz1, 0.17]]), nTop: 2.4, nBot: 3.5, r0: 0.25, r1: 0.3, ew: 0.5, eh: 0.4 });
    P.add('paint', pod.geometry({ nz: 40, nr: 32 }).main);
    plate(P, pod, sd * podX, 0.46, 'front', 0.2, 0.14, 'dark', 0.03);
    ribbon(P, 'accent', pod, 'x', Array.from({ length: 8 }, (_, k) => [lerp(-0.4, 0.55, k / 7), 0.5]), 0.06, sd, 0.004);
  }
  // nose cone (lofted) with lamps and a wrap-around bumper tube
  const nz1 = frontZ + 0.04;
  const noseL = new Loft({ z0: 0.1, z1: nz1, top: curve([[0.1, 0.66], [0.7, 0.64], [nz1 * 0.8, 0.54], [nz1, 0.44]]), bot: 0.34, hw: curve([[0.1, 0.3 + W * 0.08], [0.8, 0.31 + W * 0.07], [nz1, 0.13]]), nTop: 2.5, nBot: 3.5, r0: 0.2, r1: 0.32, ew: 0.6, eh: 0.4 });
  P.add('paint', noseL.geometry({ nz: 40, nr: 36 }).main);
  for (const s of [-1, 1]) {
    lampRound(P, noseL, s * 0.2, 0.5, 'front', 0.07, 'lightW', 'carbon');
  }
  bumperBar(P, noseL, 'front', 0.39, 0.03, 'carbon', 0.02, 0.28);
  plate(P, noseL, 0, 0.47, 'front', 0.16, 0.05, 'dark', 0.03);
  // front wing
  P.add('accent', rbox(W * 0.86, 0.035, 0.3, 0.015), M([0, 0.27, frontZ + 0.06], [0.08, 0, 0]));
  for (const s of [-1, 1]) P.add('paint', rbox(0.035, 0.18, 0.38, 0.015), M([s * W * 0.43, 0.3, frontZ + 0.05]));
  // cockpit
  seat(P, 0, 0.4, -0.6, 0.56, -0.2);
  // pedals
  P.add('metal', rbox(0.1, 0.02, 0.1, 0.01), M([-0.1, 0.55, 0.66], [-0.5, 0, 0]));
  P.add('metal', rbox(0.1, 0.02, 0.1, 0.01), M([0.1, 0.55, 0.66], [-0.5, 0, 0]));

  // engine / rear cowl
  const eng = look.engine;
  P.add('paint', rbox(W * 0.6, 0.48, 0.82, 0.12), M([0, 0.62, -1.02]));
  P.add('accent', rbox(W * 0.34, 0.06, 0.5, 0.025), M([0, 0.9, -1.05]));
  const cylCount = eng === 'single' ? 1 : 2;
  const cylR = eng === 'big' ? 0.15 : 0.11;
  for (let i = 0; i < cylCount; i++) {
    const x = cylCount === 1 ? 0 : (i === 0 ? -1 : 1) * (eng === 'big' ? 0.24 : 0.2);
    P.add('metal', cyl(cylR, cylR, 0.3, 16), M([x, 0.98, -1.03]));
    P.add('chrome', cyl(cylR * 1.08, cylR * 1.08, 0.04, 16), M([x, 1.14, -1.03]));
    for (let f = 0; f < 4; f++) P.add('carbon', cyl(cylR * 1.3, cylR * 1.3, 0.018, 16), M([x, 0.86 + f * 0.065, -1.03]));
    P.add('chrome', cyl(0.025, 0.025, 0.22, 8), M([x, 1.1, -1.03]));
  }
  if (eng === 'big') {
    P.add('carbon', rbox(0.5, 0.12, 0.3, 0.04), M([0, 1.05, -0.78]));
    P.add('chrome', cyl(0.1, 0.1, 0.12, 14).rotateX(PI / 2), M([0, 1.05, -0.64]));
  }
  // exhausts
  const ex = [];
  for (const s of [-1, 1]) {
    const a = [s * 0.18, 0.62, -1.38], b = [s * 0.2, 0.7, -1.78];
    P.add('chrome', cyl(0.06, 0.075, 0.5, 14), limbMatrix(a, b));
    P.add('dark', new THREE.CircleGeometry(0.058, 14).rotateY(PI), M([b[0], b[1] + 0.005, b[2] - 0.003]));
    ex.push(new V3(b[0], b[1], b[2] - 0.05));
  }
  // tail lights
  for (const s of [-1, 1]) P.add('lightR', rbox(0.2, 0.05, 0.03, 0.01), M([s * 0.28, 0.78, -1.44]));

  // rear wing
  const wing = look.wing;
  const wy = wing === 'tall' ? 1.38 : wing === 'wide' ? 1.18 : 1.05;
  const ww = wing === 'wide' ? W * 1.0 : wing === 'tall' ? W * 0.9 : W * 0.78;
  const wz = -1.4;
  P.add('accent', rbox(ww, 0.05, 0.42, 0.02), M([0, wy, wz], [0.1, 0, 0]));
  if (wing !== 'tall') P.add('paint', rbox(ww * 0.96, 0.04, 0.3, 0.02), M([0, wy + 0.13, wz - 0.06], [0.2, 0, 0]));
  for (const s of [-1, 1]) {
    P.add('paint', rbox(0.04, wing === 'tall' ? 0.34 : 0.32, 0.56, 0.02), M([s * ww / 2, wy + 0.05, wz - 0.02]));
    P.add('carbon', cyl(0.03, 0.03, wy - 0.7, 8), limbMatrix([s * 0.3, 0.72, wz + 0.1], [s * 0.34, wy - 0.02, wz]));
  }
  // roll hoop
  if (look.roll) {
    P.add('chrome', new THREE.TorusGeometry(0.46, 0.045, 10, 24, PI), M([0, 0.72, -0.62]));
    P.add('chrome', cyl(0.035, 0.035, 0.9, 8).rotateZ(PI / 2), M([0, 1.18, -0.62]));
    for (const s of [-1, 1]) P.add('chrome', cyl(0.03, 0.03, 0.7, 8), limbMatrix([s * 0.44, 0.74, -0.62], [s * 0.44, 0.74, -1.0]));
  } else {
    P.add('chrome', new THREE.TorusGeometry(0.34, 0.03, 8, 18, PI), M([0, 0.9, -0.74], [-0.2, 0, 0]));
  }

  // driver body (static parts)
  P.add('suit', new THREE.CapsuleGeometry(0.17, 0.3, 6, 12), M([0, 0.9, -0.38], [-0.25, 0, 0], [1.1, 1, 0.85]));
  P.add('suit', ellipsoid(0.12, 0.09, 0.14), M([-0.24, 1.04, -0.36]));
  P.add('suit', ellipsoid(0.12, 0.09, 0.14), M([0.24, 1.04, -0.36]));
  for (const s of [-1, 1]) {
    P.add('suit', new THREE.CapsuleGeometry(0.058, 0.38, 5, 10), limbMatrix([s * 0.25, 1.02, -0.36], [s * 0.14, 0.9, 0.32]));
    P.add('carbon', ellipsoid(0.065, 0.065, 0.075), M([s * 0.13, 0.9, 0.36]));
    P.add('suit', new THREE.CapsuleGeometry(0.075, 0.4, 5, 10), limbMatrix([s * 0.13, 0.58, -0.42], [s * 0.15, 0.72, 0.14]));
    P.add('suit', new THREE.CapsuleGeometry(0.06, 0.4, 5, 10), limbMatrix([s * 0.15, 0.72, 0.14], [s * 0.13, 0.55, 0.6]));
    P.add('carbon', rbox(0.12, 0.08, 0.2, 0.03), M([s * 0.13, 0.52, 0.68], [-0.3, 0, 0]));
  }

  return {
    kind: 'kart', parts: P.build(), size: { length: 3.2, width: W + 0.4 },
    wheels: [
      { x: xr, y: Rr, z: zr, R: Rr, w: wr, front: false }, { x: -xr, y: Rr, z: zr, R: Rr, w: wr, front: false },
      { x: xf, y: Rf, z: zf, R: Rf, w: wf, front: true }, { x: -xf, y: Rf, z: zf, R: Rf, w: wf, front: true },
    ],
    head: { pos: [0, 1.22, -0.34], helmetR: 0.2 },
    steeringWheel: { pos: [0, 0.92, 0.36], tilt: -1.0, r: 0.14 },
    exhaust: ex, numberSpot: { pos: [0, noseL.top(0.75) + 0.014, 0.75], rot: -0.06, size: 0.3 },
    stripeLines: [Array.from({ length: 12 }, (_, i) => { const z = lerp(0.3, nz1 - 0.2, i / 11); return [z, noseL.top(z) + 0.012]; })], rimKind: 'kart', ride: 0,
  };
}

// Top-contour polylines used for stripe ribbons on karts (nose and rear cowl)
function kartStripes(W, nose) {
  const pts = [];
  const cz = 0.88 + (nose - 1) * 0.28, rz = 0.95 * nose, cy = 0.5, ry = 0.23;
  for (let i = 0; i <= 14; i++) {
    const z = cz - rz * 0.92 + (i / 14) * rz * 1.82;
    const t = (z - cz) / rz;
    pts.push([z, cy + ry * Math.sqrt(Math.max(0, 1 - t * t)) + 0.012]);
  }
  return [pts];
}

// ---------------------------------------------------------------- cars
function carCommon() { /* wheel wells are carved into the hull and lined per car */ }

function addStripeRibbons(P, key, paths, style) {
  // paths: array of polylines [[z,y],...]; ribbons run along the car at selected x ranges
  const xr = style === 'dual' ? [[0.1, 0.26], [-0.26, -0.1]] : style === 'chevron' ? [[-0.34, 0.34]] : style === 'checker' ? [[-0.22, 0.22]] : [];
  for (const pts of paths) {
    for (const [x0, x1] of xr) {
      const n = pts.length;
      if (style === 'checker') {
        const cols = 4;
        for (let i = 0; i < n - 1; i++) {
          for (let c = 0; c < cols; c++) {
            if ((i + c) % 2) continue;
            const xa = x0 + ((x1 - x0) * c) / cols, xb = x0 + ((x1 - x0) * (c + 1)) / cols;
            P.add(key, quadStrip([pts[i], pts[i + 1]], xa, xb));
          }
        }
      } else if (style === 'chevron') {
        // two angled bars
        for (let i = 0; i < n - 1; i += 2) {
          const a = pts[i], b = pts[Math.min(n - 1, i + 1)];
          P.add(key, quadStrip([a, b], -0.34, -0.12, 0.08));
          P.add(key, quadStrip([a, b], 0.12, 0.34, -0.08));
        }
      } else P.add(key, quadStrip(pts, x0, x1));
    }
  }
}
function quadStrip(pts, x0, x1, skew = 0) {
  const pos = [], idx = [];
  pts.forEach((p, i) => {
    pos.push(x0, p[1] + (i ? 0 : 0), p[0] + skew * (x0 < 0 ? 1 : -1) * 0, x1, p[1], p[0] + skew * 0);
  });
  for (let i = 0; i < pts.length - 1; i++) {
    const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
    idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  // ensure upward normals
  const n = g.attributes.normal;
  for (let i = 0; i < n.count; i++) if (n.getY(i) < 0) { n.setXYZ(i, -n.getX(i), -n.getY(i), -n.getZ(i)); }
  // flip winding if needed so the strip renders from above
  const ix = g.index.array;
  for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; }
  return g;
}

function carBlueprint(model) {
  const P = new Parts();
  let o;
  if (model === 'pip') o = pipCar(P);
  else if (model === 'dart') o = dartCar(P);
  else if (model === 'roadster') o = roadsterCar(P);
  else o = garageCar(P, model);
  carCommon(P, o);
  return {
    kind: 'car', parts: P.build(), size: { length: o.L, width: o.W },
    wheels: [
      { x: o.wheelX, y: o.Rw, z: o.wheelZr, R: o.Rw, w: o.ww, front: false }, { x: -o.wheelX, y: o.Rw, z: o.wheelZr, R: o.Rw, w: o.ww, front: false },
      { x: o.wheelX, y: o.Rw, z: o.wheelZf, R: o.Rw, w: o.ww, front: true }, { x: -o.wheelX, y: o.Rw, z: o.wheelZf, R: o.Rw, w: o.ww, front: true },
    ],
    head: o.head, steeringWheel: o.steer, exhaust: o.exhaust, numberSpot: o.numberSpot, stripeLines: o.stripes, rimKind: o.rim, rimMat: o.rimMat, ride: 0,
  };
}

// Body deformer: taper nose/tail in plan, tumble-home toward the top, soften corners.
function bodyDeform(L, W, beltY, topY, noseK = 0.2, tailK = 0.14) {
  return (x, y, z) => {
    const zn = z / (L / 2);
    const a = Math.abs(zn);
    let k = 1;
    if (zn > 0) k -= noseK * Math.pow(Math.max(0, a - 0.35) / 0.65, 2);
    else k -= tailK * Math.pow(Math.max(0, a - 0.35) / 0.65, 2);
    const h = Math.max(0, (y - beltY) / Math.max(0.01, topY - beltY));
    k -= 0.1 * h * h;
    const low = 1 - Math.min(1, Math.max(0, (y - 0.26) / 0.3));
    k -= 0.05 * low;
    return [x * k, y, z];
  };
}


function seat(P, x, y, z, w = 0.5, tilt = -0.16) {
  P.add('leather', rbox(w, 0.12, 0.5, 0.05), M([x, y, z + 0.3]));
  P.add('leather', rbox(w, 0.5, 0.14, 0.06), M([x, y + 0.28, z - 0.0], [tilt, 0, 0]));
  for (const s of [-1, 1]) P.add('leather', ellipsoid(0.06, 0.2, 0.1, 10, 8), M([x + s * (w / 2 - 0.02), y + 0.26, z + 0.04], [tilt, 0, 0]));
  P.add('leather', rbox(w * 0.52, 0.16, 0.1, 0.05), M([x, y + 0.56, z - 0.03], [tilt, 0, 0]));
}
function driverCar(P, { x = 0, ty, tz, hy, hz, w = 1 }) {
  P.add('suit', new THREE.CapsuleGeometry(0.17, 0.26, 6, 12), M([x, ty, tz], [-0.1, 0, 0], [1.2, 1, 0.9]));
  P.add('suit', cyl(0.07, 0.08, 0.1, 10), M([x, ty + 0.32, tz - 0.02]));
  for (const s of [-1, 1]) {
    P.add('suit', ellipsoid(0.085, 0.085, 0.085, 10, 8), M([x + s * 0.25, ty + 0.1, tz]));
    P.add('suit', new THREE.CapsuleGeometry(0.052, 0.17, 5, 10), limbMatrix([x + s * 0.25, ty + 0.1, tz], [x + s * 0.2, ty - 0.02, tz + 0.2]));
    P.add('suit', new THREE.CapsuleGeometry(0.048, 0.17, 5, 10), limbMatrix([x + s * 0.2, ty - 0.02, tz + 0.2], [x + s * 0.14, hy, hz]));
    P.add('carbon', ellipsoid(0.06, 0.055, 0.07, 10, 8), M([x + s * 0.14, hy, hz + 0.02]));
  }
  P.add('carbon', rbox(0.04, 0.5, 0.012, 0.004), limbMatrix([x - 0.12, ty + 0.3, tz + 0.12], [x + 0.08, ty - 0.1, tz + 0.14]));
  P.add('carbon', rbox(0.04, 0.5, 0.012, 0.004), limbMatrix([x + 0.12, ty + 0.3, tz + 0.12], [x - 0.08, ty - 0.1, tz + 0.14]));
}
function carHull(P, hull, arches, o) {
  const { main } = hull.geometry({ nz: o.nz || 110, nr: 52, deform: archDeform(arches, o.deform), split: o.split });
  P.add('paint', main);
  return main;
}
function wellLiners(P, hull, arches) { for (const s of [-1, 1]) for (const a of arches) archLiner(P, s, a, a.xIn - 0.07, hull.hw(a.z) - 0.015); }

function pipCar(P) {
  const L = 3.0, W = 1.64, Rw = 0.31, ww = 0.2, zf = 1.0, zr = -0.98, wheelX = 0.73;
  const hull = new Loft({
    z0: -1.5, z1: 1.5,
    top: curve([[-1.5, 0.84], [-1.3, 0.94], [-0.6, 0.97], [0.5, 0.97], [0.95, 0.95], [1.3, 0.9], [1.5, 0.84]]),
    bot: curve([[-1.5, 0.4], [-1.3, 0.28], [-1.1, 0.26], [1.1, 0.26], [1.3, 0.28], [1.5, 0.4]]),
    hw: curve([[-1.5, 0.7], [-1.1, 0.81], [-0.6, 0.82], [0.6, 0.82], [1.1, 0.8], [1.5, 0.68]]),
    nTop: 2.8, nBot: 4.5, r0: 0.3, r1: 0.34, ew: 0.55, eh: 0.3,
  });
  const arches = [{ z: zf, y: Rw, r: Rw * 1.22 + 0.02, xIn: 0.57 }, { z: zr, y: Rw, r: Rw * 1.22 + 0.02, xIn: 0.57 }];
  carHull(P, hull, arches, {});
  wellLiners(P, hull, arches);
  // greenhouse: tinted glass loft, painted roof/pillars on top
  const cab = new Loft({
    z0: -1.3, z1: 0.64,
    top: curve([[-1.3, 1.0], [-1.1, 1.42], [-0.9, 1.57], [-0.3, 1.6], [0.2, 1.58], [0.45, 1.4], [0.64, 1.02]]),
    bot: 0.9, hw: curve([[-1.3, 0.69], [-1.0, 0.72], [0.3, 0.72], [0.64, 0.69]]), nTop: 2.3, nBot: 4, r0: 0.05, r1: 0.05, ew: 0.3, eh: 0.3,
  });
  P.add('glass', cab.geometry({ nz: 70, nr: 40 }).main);
  const R0 = 0.95;
  fillPatch(P, 'paint', cab, -0.98, 0.24, R0, PI - R0, 0.01, 20, 10);
  for (const z of [0.24, -0.98]) railOn(P, 'paint', cab, [[z, R0 + 0.02], [z, PI / 2], [z, PI - R0 - 0.02]], 0.034, 0.004);
  for (const s of [0, 1]) {
    const T = (t) => (s ? PI - t : t);
    railOn(P, 'paint', cab, [[0.62, T(-0.75)], [0.52, T(-0.2)], [0.4, T(0.4)], [0.26, T(0.95)]], 0.03, 0.004); // A
    railOn(P, 'paint', cab, [[-1.26, T(-0.75)], [-1.16, T(-0.2)], [-1.04, T(0.45)], [-0.98, T(0.95)]], 0.04, 0.004); // C
    railOn(P, 'paint', cab, [[-0.34, T(-0.75)], [-0.34, T(0.1)], [-0.36, T(0.6)], [-0.38, T(0.95)]], 0.03, 0.004); // B
    railOn(P, 'paint', cab, [[0.26, T(0.95)], [-0.4, T(0.97)], [-0.98, T(0.95)]], 0.03, 0.004); // roof rail
  }
  // lamps / grille / bumpers / details on the hull
  for (const s of [-1, 1]) {
    lampRound(P, hull, s * 0.5, 0.76, 'front', 0.13, 'lightW');
    lampRound(P, hull, s * 0.52, 0.54, 'front', 0.055, 'lightA');
    lampRound(P, hull, s * 0.52, 0.72, 'rear', 0.1, 'lightR');
    lampRound(P, hull, s * 0.52, 0.52, 'rear', 0.04, 'lightW');
    mirrorAt(P, s, 0.9, 1.04, 0.5);
    // door shut lines + handle
    const d = [[0.5, 0.33], [0.5, 0.93], [-0.46, 0.93], [-0.46, 0.33]];
    ribbon(P, 'dark', hull, 'x', d.flatMap((p, i) => (i < d.length - 1 ? Array.from({ length: 8 }, (_, k) => [lerp(p[0], d[i + 1][0], k / 8), lerp(p[1], d[i + 1][1], k / 8)]) : [p])), 0.012, s, 0.003);
    const hh = hull.hit('x', -0.3, 0.8, s);
    if (hh) P.add('chrome', rbox(0.2, 0.03, 0.03, 0.012), onSurface(hh, 0.0, 0).multiply(new THREE.Matrix4().makeRotationZ(0)).multiply(new THREE.Matrix4().makeRotationX(0)).clone());
    ribbon(P, 'carbon', hull, 'x', [[-1.0, 0.31], [-0.5, 0.3], [0.5, 0.3], [0.95, 0.31]], 0.07, s, 0.004); // sill
  }
  const g1 = plate(P, hull, 0, 0.62, 'front', 0.64, 0.24, 'chrome', 0.04);
  plate(P, hull, 0, 0.62, 'front', 0.56, 0.17, 'dark', 0.055);
  slats(P, hull, 0, 0.62, 'front', 0.15, 7, 0.07, 'chrome', true);
  bumperBar(P, hull, 'front', 0.4, 0.04, 'chrome', 0.025, 0.66);
  bumperBar(P, hull, 'rear', 0.4, 0.04, 'chrome', 0.025, 0.64);
  plate(P, hull, 0, 0.55, 'rear', 0.3, 0.09, 'chrome', 0.04);
  exhaustTip(P, -0.34, 0.34, -1.5, 0.05);
  P.add('chrome', cyl(0.006, 0.006, 0.5, 6), limbMatrix([-0.5, 1.6, -0.8], [-0.62, 2.0, -1.0]));
  void g1;
  // interior
  P.add('interior', rbox(0.5, 0.14, 1.5, 0.04), M([0, 1.0, -0.3]));
  P.add('interior', rbox(1.2, 0.16, 0.26, 0.05), M([0, 1.0, 0.42], [0.25, 0, 0])); // dash
  seat(P, 0, 0.92, -0.52, 0.5);
  driverCar(P, { ty: 1.18, tz: -0.36, hy: 1.1, hz: 0.24 });
  return {
    L, W, Rw, ww, wheelX, wheelZf: zf, wheelZr: zr,
    head: { pos: [0, 1.5, -0.34], helmetR: 0.2 },
    steer: { pos: [0, 1.12, 0.3], tilt: -0.9, r: 0.17 },
    exhaust: [new V3(-0.34, 0.34, -1.62)],
    numberSpot: { pos: [0, 0.985, 1.05], rot: -0.12, size: 0.28 },
    stripes: [[[1.42, 0.9], [1.05, 0.975], [0.6, 0.985]], [[0.24, 1.625], [-0.4, 1.625], [-0.86, 1.625]]],
    rim: 'classic', hull,
  };
}

function limbMatrixBox(a, b, w, h) {
  // orient a box whose long axis is Z from a to b
  const A = new V3(...a), B = new V3(...b);
  const mid = A.clone().add(B).multiplyScalar(0.5);
  const dir = B.clone().sub(A);
  const q = new THREE.Quaternion().setFromUnitVectors(new V3(0, 0, 1), dir.clone().normalize());
  return new THREE.Matrix4().compose(mid, q, new V3(1, 1, dir.length() / 0.8));
}

function flare(P, s, a, hull, key = 'carbon') {
  const x = hull.hw(a.z) + 0.012, r = a.r + 0.035, pts = [];
  for (let k = 0; k <= 14; k++) { const t = -0.12 + (k / 14) * (PI + 0.24); pts.push(new V3(s * x, a.y + Math.sin(t) * r, a.z + Math.cos(t) * r)); }
  P.add(key, tube(pts, 0.032, 28, 8));
}
function doorLines(P, hull, s, z0, z1, yb, yt, hz) {
  const d = [[z0, yb], [z0, yt], [z1, yt], [z1, yb]];
  ribbon(P, 'dark', hull, 'x', d.flatMap((p, i) => (i < d.length - 1 ? Array.from({ length: 8 }, (_, k) => [lerp(p[0], d[i + 1][0], k / 8), lerp(p[1], d[i + 1][1], k / 8)]) : [p])), 0.012, s, 0.003);
  const h = hull.hit('x', hz, yt - 0.14, s);
  if (h) P.add('chrome', rbox(0.2, 0.03, 0.03, 0.012), onSurface(h, 0.0));
}
function cabinFrame(P, cab, o) {
  const R0 = o.R0;
  fillPatch(P, o.roofKey || 'paint', cab, o.zr1, o.zr0, R0, PI - R0, 0.01, 20, 10);
  for (const z of [o.zr0, o.zr1]) railOn(P, 'paint', cab, [[z, R0 + 0.02], [z, PI / 2], [z, PI - R0 - 0.02]], 0.034, 0.004);
  for (const s of [0, 1]) {
    const T = (t) => (s ? PI - t : t), bt = o.belt;
    railOn(P, 'paint', cab, [[o.aBase, T(bt)], [lerp(o.aBase, o.zr0, 0.35), T(-0.15)], [lerp(o.aBase, o.zr0, 0.7), T(0.45)], [o.zr0, T(R0)]], 0.032, 0.004);
    railOn(P, 'paint', cab, [[o.cBase, T(bt)], [lerp(o.cBase, o.zr1, 0.35), T(-0.2)], [lerp(o.cBase, o.zr1, 0.7), T(0.45)], [o.zr1, T(R0)]], 0.038, 0.004);
    if (o.b) railOn(P, 'paint', cab, [[o.b, T(bt)], [o.b, T(0.1)], [o.b - 0.02, T(0.6)], [o.b - 0.04, T(R0)]], 0.03, 0.004);
    railOn(P, 'paint', cab, [[o.zr0, T(R0)], [lerp(o.zr0, o.zr1, 0.5), T(R0 + 0.02)], [o.zr1, T(R0)]], 0.03, 0.004);
  }
}

function dartCar(P) {
  const L = 3.7, W = 1.82, Rw = 0.35, ww = 0.26, zf = 1.12, zr = -1.12, wheelX = 0.8;
  const hull = new Loft({
    z0: -1.85, z1: 1.85,
    top: curve([[-1.85, 0.88], [-1.6, 1.0], [-1.0, 1.04], [0.3, 1.02], [1.0, 0.96], [1.5, 0.89], [1.85, 0.78]]),
    bot: curve([[-1.85, 0.46], [-1.6, 0.33], [-1.3, 0.3], [1.3, 0.3], [1.6, 0.33], [1.85, 0.44]]),
    hw: curve([[-1.85, 0.74], [-1.4, 0.9], [-1.0, 0.92], [1.0, 0.92], [1.5, 0.88], [1.85, 0.72]]),
    nTop: 2.7, nBot: 5, r0: 0.32, r1: 0.36, ew: 0.55, eh: 0.3,
  });
  const arches = [{ z: zf, y: Rw, r: Rw * 1.25 + 0.03, xIn: 0.64 }, { z: zr, y: Rw, r: Rw * 1.25 + 0.03, xIn: 0.64 }];
  carHull(P, hull, arches, {});
  wellLiners(P, hull, arches);
  for (const s of [-1, 1]) for (const a of arches) flare(P, s, a, hull);
  const cab = new Loft({
    z0: -1.65, z1: 0.5,
    top: curve([[-1.65, 1.06], [-1.4, 1.48], [-1.0, 1.6], [-0.2, 1.62], [0.1, 1.58], [0.28, 1.42], [0.5, 1.07]]),
    bot: 0.95, hw: curve([[-1.65, 0.74], [-1.2, 0.8], [0.3, 0.8], [0.5, 0.75]]), nTop: 2.3, nBot: 4, r0: 0.05, r1: 0.05, ew: 0.3, eh: 0.3,
  });
  P.add('glass', cab.geometry({ nz: 70, nr: 40 }).main);
  cabinFrame(P, cab, { R0: 0.95, zr0: 0.1, zr1: -1.2, aBase: 0.5, cBase: -1.62, b: -0.55, belt: -0.7, roofKey: 'accent' });
  // spoiler lip + roof scoop + antenna
  P.add('carbon', rbox(0.3, 0.1, 0.4, 0.04), M([0, 1.68, -0.05]));
  P.add('dark', rbox(0.2, 0.04, 0.1, 0.02), M([0, 1.67, 0.1]));
  for (const s of [-1, 1]) {
    mirrorAt(P, s, 0.97, 1.12, 0.42);
    lampBar(P, hull, s * 0.55, 0.76, 'front', 0.38, 0.075, 'lightW', s * 0.07);
    lampRound(P, hull, s * 0.78, 0.5, 'front', 0.055, 'lightA', 'carbon');
    lampRound(P, hull, s * 0.3, 0.58, 'front', 0.07, 'lightW', 'carbon'); // rally spot lamps
    tailCluster(P, hull, s * 0.6, 0.8, 'rear', 0.38, 0.1, -s * 0.05);
    doorLines(P, hull, s, 0.4, -0.7, 0.34, 0.98, -0.55);
    ribbon(P, 'carbon', hull, 'x', [[-1.3, 0.33], [0, 0.32], [1.2, 0.33]], 0.08, s, 0.004);
    P.add('carbon', rbox(0.04, 0.2, 0.22, 0.01), M([s * (hull.hw(zr) - 0.1), 0.36, zr - 0.62])); // mud flap
    P.add('accent', tube([[s * 0.5, 0.42, 1.78], [s * 0.5, 0.36, 1.92], [s * 0.4, 0.36, 1.92], [s * 0.4, 0.42, 1.78]], 0.018, 12, 6)); // tow loop
    P.add('chrome', cyl(0.012, 0.012, 0.03, 6).rotateX(PI / 2), M([s * 0.45, 1.03, 0.62])); // hood pins
  }
  plate(P, hull, 0, 0.5, 'front', 0.62, 0.22, 'dark', 0.05);
  slats(P, hull, 0, 0.5, 'front', 0.56, 4, 0.045, 'carbon');
  plate(P, hull, 0, 0.7, 'front', 0.24, 0.045, 'accent', 0.04);
  bumperBar(P, hull, 'front', 0.34, 0.06, 'carbon', 0.04, 0.8);
  bumperBar(P, hull, 'rear', 0.38, 0.06, 'carbon', 0.04, 0.8);
  // bonnet scoop
  const sc = hull.hit('y', 0, 0.85, 1);
  if (sc) { P.add('accent', rbox(0.6, 0.09, 0.62, 0.04), M([0, sc.p.y + 0.02, 0.85], [0.06, 0, 0])); P.add('dark', rbox(0.46, 0.05, 0.05, 0.015), M([0, sc.p.y + 0.05, 1.17], [0.06, 0, 0])); }
  // rear wing
  P.add('accent', rbox(1.7, 0.05, 0.44, 0.02), M([0, 1.56, -1.95], [0.08, 0, 0]));
  P.add('paint', rbox(1.5, 0.04, 0.26, 0.02), M([0, 1.66, -2.0], [0.2, 0, 0]));
  for (const s of [-1, 1]) {
    P.add('paint', rbox(0.04, 0.38, 0.58, 0.02), M([s * 0.86, 1.6, -1.96]));
    P.add('carbon', cyl(0.03, 0.03, 0.6, 8), limbMatrix([s * 0.5, 1.02, -1.74], [s * 0.54, 1.54, -1.92]));
  }
  const ex = hull.hit('z', 0.5, 0.4, -1);
  exhaustTip(P, 0.5, 0.4, (ex ? ex.p.z : -1.84) - 0.02, 0.07);
  lampBar(P, hull, 0, 0.6, 'rear', 0.3, 0.06, 'lightW');
  // interior
  P.add('interior', rbox(0.8, 0.12, 2.0, 0.04), M([0, 1.0, -0.5]));
  P.add('interior', rbox(1.3, 0.16, 0.26, 0.05), M([0, 1.04, 0.2], [0.25, 0, 0]));
  seat(P, 0, 0.98, -0.56, 0.52);
  driverCar(P, { ty: 1.26, tz: -0.42, hy: 1.17, hz: 0.2 });
  return {
    L, W, Rw, ww, wheelX, wheelZf: zf, wheelZr: zr,
    head: { pos: [0, 1.56, -0.4], helmetR: 0.2 },
    steer: { pos: [0, 1.18, 0.22], tilt: -0.95, r: 0.17 },
    exhaust: [new V3(0.5, 0.4, -2.0), new V3(-0.5, 0.4, -2.0)],
    numberSpot: { pos: [0, 1.0, 0.95], rot: -0.2, size: 0.3 },
    stripes: [[[1.8, 0.92], [1.4, 0.975], [1.0, 1.0]], [[0.0, 1.635], [-0.6, 1.645], [-1.2, 1.645]]],
    rim: 'rally', hull,
  };
}

function roadsterCar(P) {
  const L = 3.6, W = 1.72, Rw = 0.33, ww = 0.24, zf = 1.08, zr = -1.06, wheelX = 0.77;
  const hull = new Loft({
    z0: -1.8, z1: 1.85,
    top: curve([[-1.8, 0.74], [-1.55, 0.88], [-1.2, 0.93], [-0.5, 0.9], [0.2, 0.9], [0.5, 0.93], [1.0, 0.93], [1.5, 0.84], [1.85, 0.66]]),
    bot: curve([[-1.8, 0.42], [-1.5, 0.3], [-1.2, 0.27], [1.3, 0.27], [1.6, 0.3], [1.85, 0.4]]),
    hw: curve([[-1.8, 0.7], [-1.4, 0.85], [-1.0, 0.86], [1.0, 0.86], [1.5, 0.82], [1.85, 0.66]]),
    nTop: 2.9, nBot: 5, r0: 0.3, r1: 0.36, ew: 0.55, eh: 0.3,
  });
  const arches = [{ z: zf, y: Rw, r: Rw * 1.22 + 0.02, xIn: 0.6 }, { z: zr, y: Rw, r: Rw * 1.22 + 0.02, xIn: 0.6 }];
  const floorY = 0.52;
  const cw = (z) => 0.52 * sstep(-0.82, -0.72, z) * (1 - sstep(0.4, 0.5, z));
  const pitM = (x, z) => sstep(cw(z), cw(z) - 0.05, Math.abs(x)) * (cw(z) > 0.01 ? 1 : 0);
  const deform = (x, y, z, i) => (i.sy > 0 ? [x, lerp(y, floorY, pitM(x, z)), z] : [x, y, z]);
  const split = (x, y, z, i) => (i.sy > 0 && pitM(x, z) > 0.5 ? 1 : 0);
  const { main, alt } = hull.geometry({ nz: 120, nr: 56, deform: archDeform(arches, deform), split });
  P.add('paint', main); if (alt) P.add('interior', alt);
  wellLiners(P, hull, arches);
  // windscreen: glass + chrome A-frame
  P.add('glass', rbox(1.26, 0.34, 0.025, 0.01), M([0, 1.08, 0.48], [-0.9, 0, 0]));
  for (const s of [-1, 1]) {
    P.add('chrome', tube([[s * 0.64, 0.93, 0.64], [s * 0.64, 1.1, 0.5], [s * 0.64, 1.24, 0.34]], 0.017, 14, 8));
    P.add('chrome', tube([[s * 0.64, 0.95, 0.64], [s * 0.74, 0.93, 0.6]], 0.02, 6, 6));
  }
  P.add('chrome', tube([[-0.64, 1.24, 0.34], [0, 1.25, 0.33], [0.64, 1.24, 0.34]], 0.016, 12, 8));
  // streamlined headrest fairings + tonneau
  for (const s of [-1, 1]) P.add('paint', ellipsoid(0.17, 0.1, 0.6, 20, 12), M([s * 0.34, 0.93, -1.05], [-0.04, 0, 0]));
  P.add('paint', rbox(0.5, 0.06, 0.6, 0.03), M([0, 0.93, -1.2]));
  for (const s of [-1, 1]) {
    lampRound(P, hull, s * 0.56, 0.76, 'front', 0.115, 'lightW');
    tailCluster(P, hull, s * 0.5, 0.74, 'rear', 0.3, 0.075, -s * 0.05);
    mirrorAt(P, s, 0.93, 1.1, 0.4, 'chrome');
    exhaustTip(P, s * 0.42, 0.4, -1.84, 0.055);
    for (let k = 0; k < 3; k++) { const h = hull.hit('x', 0.62 + k * 0.08, 0.66, s); if (h) P.add('chrome', rbox(0.03, 0.12, 0.03, 0.01), onSurface(h, -0.004, 0.5)); }
    const d = hull.hit('x', -0.1, 0.8, s); if (d) P.add('chrome', rbox(0.14, 0.025, 0.03, 0.01), onSurface(d, 0));
    ribbon(P, 'dark', hull, 'x', Array.from({ length: 10 }, (_, k) => [lerp(-0.75, 0.48, k / 9), 0.52]), 0.01, s, 0.003); // shut line
    ribbon(P, 'carbon', hull, 'x', [[-1.1, 0.31], [0, 0.3], [1.2, 0.31]], 0.07, s, 0.004); // sill
    ribbon(P, 'dark', hull, 'y', Array.from({ length: 10 }, (_, k) => [s * 0.22, lerp(0.6, 1.5, k / 9)]), 0.012, 1, 0.003); // power-bulge lines
    P.add('chrome', tube([[s * 0.5, 0.88, -0.85], [s * 0.5, 1.2, -0.9], [s * 0.4, 1.28, -0.9]], 0.02, 14, 8)); // roll hoop
  }
  plate(P, hull, 0, 0.52, 'front', 0.9, 0.22, 'chrome', 0.045);
  plate(P, hull, 0, 0.52, 'front', 0.82, 0.16, 'dark', 0.06);
  slats(P, hull, 0, 0.52, 'front', 0.14, 9, 0.088, 'chrome', true);
  bumperBar(P, hull, 'front', 0.33, 0.035, 'chrome', 0.02, 0.72);
  bumperBar(P, hull, 'rear', 0.36, 0.035, 'chrome', 0.02, 0.62);
  plate(P, hull, 0, 0.5, 'rear', 0.28, 0.08, 'chrome', 0.04);
  // cockpit: dash cowl, seat, harness
  P.add('interior', rbox(1.0, 0.2, 0.2, 0.06), M([0, 0.88, 0.45], [0.3, 0, 0]));
  P.add('carbon', rbox(0.9, 0.04, 0.12, 0.02), M([0, 0.98, 0.4], [0.3, 0, 0]));
  seat(P, 0, 0.5, -0.5, 0.5);
  driverCar(P, { ty: 0.96, tz: -0.36, hy: 0.86, hz: 0.2 });
  return {
    L, W, Rw, ww, wheelX, wheelZf: zf, wheelZr: zr,
    head: { pos: [0, 1.3, -0.34], helmetR: 0.2 },
    steer: { pos: [0, 0.94, 0.16], tilt: -0.95, r: 0.17 },
    exhaust: [new V3(0.42, 0.4, -1.98), new V3(-0.42, 0.4, -1.98)],
    numberSpot: { pos: [0, 0.935, 1.3], rot: -0.12, size: 0.3 },
    stripes: [[[1.78, 0.8], [1.4, 0.925], [0.9, 0.945], [0.55, 0.945]], [[-1.46, 0.925], [-1.7, 0.86]]],
    rim: 'sport', hull,
  };
}

// ============================================================ garage cars: generic lofted builder + per-model specs
// pad: rounded slab laid on the front/rear hull surface (local +z = out of the surface)
function pad(P, hull, x, y, side, w, h, key, d = 0.05, roll = 0, off = -0.02) {
  const hit = hitZ(hull, x, y, side); if (!hit) return null;
  P.add(key, rbox(w, h, d, Math.min(0.02, h * 0.3, w * 0.3)).translate(0, 0, d / 2 + 0.002), onSurface(hit, off, roll));
  return hit;
}
// same on the flank (s = +1 right / -1 left); w runs along the car
function sidePad(P, hull, s, z, y, w, h, key, d = 0.03, off = -0.01, roll = 0) {
  const hit = hull.hit('x', z, y, s); if (!hit) return null;
  P.add(key, rbox(w, h, d, Math.min(0.012, h * 0.3, w * 0.3)).translate(0, 0, d / 2 + 0.002), onSurface(hit, off, roll));
  return hit;
}
// glowing light bar following the hull plan at height y (housing + emissive core)
function lightBarOn(P, hull, side, y, xmax, key, r = 0.03) {
  bumperBar(P, hull, side, y, r * 1.7, 'dark', r * 1.5, xmax);
  bumperBar(P, hull, side, y, r, key, -r * 0.5, xmax - 0.03);
}
// BMW-style kidney (original shape, no badge): s = +1 right, -1 left
function kidneyGeo(s, w, h, d) {
  const pts = [[0.0, -0.075], [0.22, -0.1], [0.245, 0.1], [0.0, 0.055]].map(([x, y]) => [s * x * w, y * h]);
  const sh = shapeFrom(smoothPoly(pts, 2));
  const g = new THREE.ExtrudeGeometry(sh, { depth: d, bevelEnabled: true, bevelThickness: d * 0.3, bevelSize: 0.01, bevelSegments: 2, curveSegments: 3 });
  // keep outward normals regardless of mirroring
  return toCreasedNormals(g, 0.9);
}
function hoodScoop(P, hull, z, w, len, h = 0.1, key = 'paint') {
  const hs = hull.hit('y', 0, z, 1); if (!hs) return;
  const hs2 = hull.hit('y', 0, z + 0.3, 1);
  const tilt = hs2 ? Math.atan2(hs.p.y - hs2.p.y, 0.3) : 0.05;
  P.add(key, rbox(w, h, len, 0.045), M([0, hs.p.y + h * 0.3, z], [tilt, 0, 0]));
  P.add('dark', rbox(w * 0.78, h * 0.55, 0.05, 0.018), M([0, hs.p.y + h * 0.42, z + len / 2 - 0.01], [tilt, 0, 0]));
}
function pitMask(pits) {
  const cw = (p, z) => p.hw(z) * sstep(p.z0, p.z0 + p.f, z) * (1 - sstep(p.z1 - p.f, p.z1, z));
  return (p, x, z) => { const c = cw(p, z); return c > 0.01 ? sstep(c, c - 0.12, Math.abs(x)) : 0; };
}
function stripePath(hullOrCab, z0, z1, n = 7, lift = 0.014) {
  const pts = [];
  for (let k = 0; k < n; k++) { const z = lerp(z0, z1, k / (n - 1)), h = hullOrCab.hit('y', 0, z, 1); if (h) pts.push([z, h.p.y + lift]); }
  return pts;
}

function buildCar(P, s) {
  const { Rw, ww, zf, zr, wheelX } = s;
  const hull = new Loft({
    z0: -s.hl, z1: s.hl, top: curve(s.top), bot: curve(s.bot), hw: curve(s.hw),
    nTop: s.nTop ?? 2.7, nBot: s.nBot ?? 5, r0: s.r0 ?? 0.32, r1: s.r1 ?? 0.36, ew: s.ew ?? 0.55, eh: 0.3,
  });
  const xIn = wheelX - ww / 2 - 0.03;
  const arches = [zf, zr].map((z) => ({ z, y: Rw, r: Rw * (s.archK ?? 1.2) + 0.02, xIn }));
  const cabHw = curve(s.cabHw);
  const roof = Math.max(...s.cabTop.map((p) => p[1]));
  const S = s.seatS ?? roof - 0.82, floor = S - 0.1;
  const tz = s.seatZ ?? -0.4;
  const pits = [...(s.pits || [])];
  const mk = pitMask(pits);
  const deform = (x, y, z, i) => { if (i.sy > 0) for (const p of pits) y = lerp(y, p.floor, mk(p, x, z)); return [x, y, z]; };
  const split = (x, y, z, i) => (i.sy > 0 && pits.some((p) => mk(p, x, z) > 0.5) ? 1 : 0);
  const { main, alt } = hull.geometry({ nz: s.nz ?? 150, nr: 96, deform: archDeform(arches, deform), split });
  P.add('paint', main); if (alt) P.add('interior', alt);
  wellLiners(P, hull, arches);
  if (s.flares) for (const sd of [-1, 1]) for (const a of arches) flare(P, sd, a, hull, s.flares === true ? 'carbon' : s.flares);

  // greenhouse
  const cab = new Loft({
    z0: s.cz0, z1: s.cz1, top: curve(s.cabTop), bot: s.cabBot, hw: cabHw, nTop: 2.3, nBot: 4, r0: 0.05, r1: 0.05, ew: 0.3, eh: 0.3,
  });
  P.add('glass', cab.geometry({ nz: 80, nr: 44 }).main);
  cabinFrame(P, cab, { R0: 0.95, belt: -0.7, ...s.frame });

  // interior + driver
  P.add('interior', rbox(1.3, 0.16, 0.26, 0.05), M([0, S + 0.1, s.cz1 - 0.42], [0.25, 0, 0]));
  seat(P, 0, S, tz - 0.14, 0.52);
  if (s.rearSeat) { seat(P, 0, S + 0.02, tz - 1.0, 1.1); }
  driverCar(P, { ty: S + 0.28, tz, hy: S + 0.19, hz: tz + 0.62 });

  // shared body details
  for (const sd of [-1, 1]) {
    if (s.mirror) mirrorAt(P, sd, s.mirror[0], s.mirror[1], s.mirror[2], s.mirrorKey || 'paint');
    for (const d of s.doors || []) doorLines(P, hull, sd, d[0], d[1], d[2] ?? 0.36, d[3] ?? 1.0, d[4] ?? (d[0] + d[1]) / 2);
    ribbon(P, 'carbon', hull, 'x', [[-s.hl * 0.55, 0.33], [0, 0.32], [s.hl * 0.55, 0.33]], s.sillW ?? 0.08, sd, 0.004);
  }
  const ctx = { P, hull, cab, arches, S, roof, floor, tz, s };
  if (s.detail) s.detail(ctx);

  // number decal + stripes
  const nz = s.numZ ?? 1.2, n1 = hull.hit('y', 0, nz, 1), n2 = hull.hit('y', 0, nz + 0.2, 1);
  const numberSpot = { pos: [0, (n1 ? n1.p.y : 1.1) + 0.02, nz], rot: n1 && n2 ? Math.atan2(n2.p.y - n1.p.y, 0.2) : -0.1, size: s.numSize ?? 0.3 };
  const stripes = (s.stripes ? s.stripes(ctx) : []).filter((p) => p.length > 1);
  return {
    L: s.hl * 2, W: Math.max(...s.hw.map((p) => p[1])) * 2, Rw, ww, wheelX, wheelZf: zf, wheelZr: zr,
    head: { pos: [0, S + 0.58, tz], helmetR: 0.2 },
    steer: { pos: [0, S + 0.2, tz + 0.64], tilt: -0.95, r: 0.17 },
    exhaust: s.exhaust.map((e) => new V3(...e)),
    numberSpot, stripes, rim: s.rim, rimMat: s.rimMat, hull,
  };
}

// ------------------------------------------------------------ Brawler R/T (four-door muscle sedan)
const brawlerSpec = {
  hl: 2.35, Rw: 0.4, ww: 0.3, zf: 1.45, zr: -1.42, wheelX: 0.86, archK: 1.2, nTop: 2.8,
  top: [[-2.35, 0.9], [-2.2, 1.04], [-1.75, 1.12], [-0.9, 1.12], [0.4, 1.1], [1.2, 1.12], [1.9, 1.08], [2.2, 1.0], [2.35, 0.88]],
  bot: [[-2.35, 0.52], [-2.15, 0.36], [-1.85, 0.31], [1.85, 0.31], [2.15, 0.35], [2.35, 0.48]],
  hw: [[-2.35, 0.82], [-1.9, 0.99], [-1.4, 1.0], [1.4, 1.0], [1.9, 0.99], [2.35, 0.84]],
  cz0: -2.0, cz1: 0.8, cabBot: 1.03,
  cabTop: [[-2.0, 1.12], [-1.7, 1.24], [-1.2, 1.42], [-0.6, 1.54], [-0.1, 1.58], [0.3, 1.54], [0.55, 1.4], [0.8, 1.14]],
  cabHw: [[-2.0, 0.82], [-1.5, 0.86], [0.3, 0.88], [0.8, 0.84]],
  frame: { zr0: 0.25, zr1: -1.4, aBase: 0.8, cBase: -2.0, b: -0.42 },
  seatZ: -0.4, rearSeat: true, flares: true, rim: 'muscle', numZ: 1.75, mirror: [1.0, 1.2, 0.5],
  doors: [[0.55, -0.42, 0.36, 1.04, -0.1], [-0.46, -1.42, 0.36, 1.04, -1.2]],
  exhaust: [[0.55, 0.4, -2.4], [-0.55, 0.4, -2.4]],
  stripes: ({ hull, cab }) => [stripePath(hull, 2.2, 0.95), stripePath(cab, 0.2, -1.5, 8, 0.012), stripePath(hull, -2.0, -2.25, 4)],
  detail({ P, hull }) {
    hoodScoop(P, hull, 0.95, 0.56, 0.8, 0.12);
    for (const s of [-1, 1]) {
      ribbon(P, 'dark', hull, 'y', Array.from({ length: 9 }, (_, k) => [s * 0.34, lerp(0.4, 1.8, k / 8)]), 0.012, 1, 0.003); // hood creases
      lampBar(P, hull, s * 0.72, 0.84, 'front', 0.36, 0.075, 'lightW', s * 0.06);
      lampBar(P, hull, s * 0.72, 0.7, 'front', 0.3, 0.035, 'lightA', s * 0.04);
      pad(P, hull, s * 0.33, 0.6, 'front', 0.56, 0.2, 'dark', 0.055);
      slats(P, hull, s * 0.33, 0.6, 'front', 0.5, 4, 0.045, 'carbon');
      pad(P, hull, s * 0.5, 0.4, 'front', 0.3, 0.1, 'dark', 0.05);
      // fender gills + side marker
      for (let k = 0; k < 3; k++) sidePad(P, hull, s, 1.0 - k * 0.07 + 0.0, 0.7, 0.045, 0.2, 'dark', 0.02, -0.006);
      lampRound(P, hull, s * 0.93, 0.62, 'front', 0.035, 'lightA', 'carbon');
      // tail
      pad(P, hull, s * 0.82, 0.76, 'rear', 0.1, 0.16, 'lightR', 0.03, 0, 0.02);
      exhaustTip(P, s * 0.42, 0.4, -2.37, 0.06); exhaustTip(P, s * 0.66, 0.4, -2.36, 0.06);
    }
    pad(P, hull, 0, 0.6, 'front', 0.07, 0.24, 'paint', 0.07); // centre divider of the split grille
    pad(P, hull, 0, 0.6, 'front', 1.5, 0.28, 'carbon', 0.04, 0, 0, -0.03);
    bumperBar(P, hull, 'front', 0.33, 0.055, 'carbon', 0.035, 0.84);
    bumperBar(P, hull, 'rear', 0.38, 0.055, 'carbon', 0.035, 0.8);
    lightBarOn(P, hull, 'rear', 0.78, 0.74, 'lightR', 0.034);
    pad(P, hull, 0, 0.5, 'rear', 0.9, 0.12, 'carbon', 0.05);
    // ducktail + roof antenna
    const dk = hull.hit('y', 0, -2.1, 1);
    if (dk) { P.add('paint', rbox(1.36, 0.045, 0.3, 0.02), M([0, dk.p.y + 0.05, -2.14], [0.28, 0, 0])); for (const s of [-1, 1]) P.add('carbon', rbox(0.04, 0.1, 0.2, 0.01), M([s * 0.5, dk.p.y + 0.01, -2.12])); }
    P.add('carbon', cyl(0.007, 0.007, 0.36, 6), limbMatrix([0.5, 1.58, -0.75], [0.55, 1.92, -0.9]));
  },
};

// ------------------------------------------------------------ Marauder 69 (classic fastback muscle coupe)
const marauderSpec = {
  hl: 2.25, Rw: 0.38, ww: 0.28, zf: 1.4, zr: -1.35, wheelX: 0.84, archK: 1.2, nTop: 2.6,
  top: [[-2.25, 0.95], [-2.1, 1.07], [-1.6, 1.1], [-0.8, 1.08], [0.2, 1.1], [1.0, 1.16], [1.7, 1.12], [2.1, 1.02], [2.25, 0.9]],
  bot: [[-2.25, 0.52], [-2.05, 0.36], [-1.8, 0.32], [1.8, 0.32], [2.05, 0.36], [2.25, 0.5]],
  hw: [[-2.25, 0.8], [-1.8, 0.94], [-1.3, 0.96], [1.3, 0.96], [1.8, 0.94], [2.25, 0.82]],
  cz0: -2.05, cz1: 0.78, cabBot: 1.0,
  cabTop: [[-2.05, 1.08], [-1.75, 1.26], [-1.2, 1.44], [-0.5, 1.54], [0.1, 1.55], [0.45, 1.46], [0.78, 1.14]],
  cabHw: [[-2.05, 0.78], [-1.4, 0.82], [0.4, 0.84], [0.78, 0.8]],
  frame: { zr0: 0.2, zr1: -1.3, aBase: 0.78, cBase: -2.05, belt: -0.72 },
  seatZ: -0.35, flares: 'chrome', rim: 'muscle', numZ: 1.75, mirror: [0.95, 1.18, 0.5], mirrorKey: 'chrome',
  doors: [[0.5, -1.2, 0.36, 1.02, -0.3]],
  exhaust: [[0.55, 0.4, -2.3], [-0.55, 0.4, -2.3]],
  stripes: ({ hull, cab }) => [stripePath(hull, 2.15, 0.9), stripePath(cab, 0.15, -1.9, 9, 0.012)],
  detail({ P, hull }) {
    hoodScoop(P, hull, 0.75, 0.5, 0.7, 0.1, 'paint');
    for (const s of [-1, 1]) {
      // round headlamps in chrome bezels, flanking a chrome grille
      lampRound(P, hull, s * 0.7, 0.8, 'front', 0.13, 'lightW');
      lampRound(P, hull, s * 0.7, 0.55, 'front', 0.05, 'lightA');
      pad(P, hull, s * 0.2, 0.62, 'front', 0.36, 0.3, 'dark', 0.05);
      slats(P, hull, s * 0.2, 0.62, 'front', 0.3, 5, 0.05, 'chrome');
      // tri-bar tail lamps
      for (let k = 0; k < 3; k++) { pad(P, hull, s * (0.4 + k * 0.17), 0.76, 'rear', 0.12, 0.17, 'lightR', 0.03); }
      exhaustTip(P, s * 0.58, 0.4, -2.28, 0.06);
      // side marker + door handle trim
      lampRound(P, hull, s * 0.9, 0.62, 'front', 0.03, 'lightA', 'chrome');
      ribbon(P, 'chrome', hull, 'x', [[-1.9, 0.6], [-0.8, 0.62], [0.6, 0.62], [1.5, 0.6]], 0.012, s, 0.005);
      for (const k of [0, 1]) ribbon(P, 'accent', hull, 'x', [[-1.8, 0.46 + k * 0.1], [0, 0.47 + k * 0.1], [1.1, 0.47 + k * 0.1]], 0.03, s, 0.004);
    }
    pad(P, hull, 0, 0.62, 'front', 0.5, 0.34, 'chrome', 0.04);
    pad(P, hull, 0, 0.62, 'front', 0.42, 0.27, 'dark', 0.055);
    slats(P, hull, 0, 0.62, 'front', 0.38, 5, 0.052, 'chrome');
    pad(P, hull, 0, 0.62, 'front', 0.9, 0.3, 'chrome', 0.03, 0, 0, -0.035);
    bumperBar(P, hull, 'front', 0.38, 0.055, 'chrome', 0.03, 0.82);
    bumperBar(P, hull, 'rear', 0.4, 0.055, 'chrome', 0.03, 0.8);
    pad(P, hull, 0, 0.56, 'rear', 0.26, 0.09, 'chrome', 0.03);
    const dk = hull.hit('y', 0, -2.15, 1);
    if (dk) P.add('paint', rbox(1.2, 0.04, 0.22, 0.018), M([0, dk.p.y + 0.045, -2.12], [0.22, 0, 0]));
    P.add('chrome', rbox(0.3, 0.025, 0.025, 0.01), M([0.78, 1.0, 0.5])); // gas cap hint
  },
};

// ------------------------------------------------------------ Kestrel GT (sport coupe)
const kestrelSpec = {
  hl: 2.2, Rw: 0.38, ww: 0.3, zf: 1.35, zr: -1.32, wheelX: 0.85, archK: 1.18, nTop: 2.8,
  top: [[-2.2, 0.92], [-2.05, 1.03], [-1.6, 1.07], [-0.8, 1.06], [0.3, 1.07], [1.0, 1.06], [1.7, 1.0], [2.05, 0.92], [2.2, 0.8]],
  bot: [[-2.2, 0.5], [-2.0, 0.34], [-1.7, 0.3], [1.7, 0.3], [2.0, 0.33], [2.2, 0.46]],
  hw: [[-2.2, 0.8], [-1.7, 0.95], [-1.3, 0.96], [1.3, 0.96], [1.8, 0.94], [2.2, 0.8]],
  cz0: -1.85, cz1: 0.74, cabBot: 1.02,
  cabTop: [[-1.85, 1.07], [-1.6, 1.24], [-1.2, 1.42], [-0.6, 1.52], [0, 1.54], [0.35, 1.48], [0.74, 1.1]],
  cabHw: [[-1.85, 0.8], [-1.2, 0.85], [0.3, 0.86], [0.74, 0.8]],
  frame: { zr0: 0.22, zr1: -1.12, aBase: 0.74, cBase: -1.85, belt: -0.72 },
  seatZ: -0.32, flares: true, rim: 'multi', rimMat: 'rimDark', numZ: 1.6, mirror: [0.97, 1.18, 0.45], sillW: 0.09,
  doors: [[0.5, -0.95, 0.36, 1.02, -0.1]],
  exhaust: [[0.55, 0.4, -2.22], [-0.55, 0.4, -2.22]],
  stripes: ({ hull, cab }) => [stripePath(hull, 2.05, 0.85), stripePath(cab, 0.1, -1.05, 8, 0.012), stripePath(hull, -1.95, -2.15, 4)],
  detail({ P, hull, cab }) {
    for (const s of [-1, 1]) {
      // twin kidney-style grilles (original shapes, no badge)
      const h = hitZ(hull, s * 0.1, 0.68, 'front');
      if (h) {
        const mtx = onSurface(h, -0.035, s * -0.0);
        P.add('carbon', kidneyGeo(s, 1.1, 1.3, 0.06).translate(s * 0.01, 0, 0.0), mtx);
        P.add('dark', kidneyGeo(s, 0.94, 1.05, 0.05).translate(s * 0.015, 0, 0.045), mtx);
        for (let k = 0; k < 0; k++) P.add('carbon', rbox(0.2, 0.012, 0.02, 0.004), mtx.clone().multiply(new THREE.Matrix4().makeTranslation(s * 0.13, -0.075 + k * 0.04, 0.085)));
      }
      // slim angular headlamps with ring lights
      lampBar(P, hull, s * 0.68, 0.8, 'front', 0.4, 0.085, 'lightW', s * 0.05);
      lampRound(P, hull, s * 0.57, 0.8, 'front', 0.04, 'lightW', 'carbon');
      lampRound(P, hull, s * 0.74, 0.8, 'front', 0.04, 'lightW', 'carbon');
      pad(P, hull, s * 0.62, 0.45, 'front', 0.52, 0.1, 'dark', 0.05, s * 0.04);
      // L-shaped tail lights
      pad(P, hull, s * 0.74, 0.8, 'rear', 0.09, 0.2, 'lightR', 0.03);
      exhaustTip(P, s * 0.46, 0.38, -2.2, 0.055); exhaustTip(P, s * 0.68, 0.38, -2.18, 0.055);
      // side gill + Hofmeister kink: window trim lifts at the C-pillar base
      sidePad(P, hull, s, 1.1, 0.74, 0.3, 0.07, 'dark', 0.02, -0.006, s * 0.25);
      ribbon(P, 'chrome', cab, 'x', [[0.6, 1.1], [0.0, 1.1], [-0.8, 1.1], [-1.05, 1.13], [-1.12, 1.2], [-1.3, 1.34], [-1.45, 1.4]], 0.016, s, 0.006);
      ribbon(P, 'paint', cab, 'x', [[-1.02, 1.1], [-1.12, 1.24], [-1.3, 1.4], [-1.5, 1.4], [-1.6, 1.3]], 0.07, s, 0.01);
      sidePad(P, hull, s, 0.3, 0.9, 0.2, 0.025, 'chrome', 0.02, -0.006);
    }
    pad(P, hull, 0, 0.42, 'front', 0.46, 0.09, 'dark', 0.045);
    bumperBar(P, hull, 'front', 0.32, 0.05, 'carbon', 0.035, 0.82);
    lightBarOn(P, hull, 'rear', 0.72, 0.7, 'lightR', 0.026);
    pad(P, hull, 0, 0.46, 'rear', 0.9, 0.12, 'carbon', 0.05);
    bumperBar(P, hull, 'rear', 0.38, 0.05, 'carbon', 0.03, 0.8);
    const dk = hull.hit('y', 0, -2.0, 1);
    if (dk) P.add('paint', rbox(1.0, 0.035, 0.2, 0.015), M([0, dk.p.y + 0.03, -2.02], [0.2, 0, 0]));
    P.add('carbon', rbox(0.1, 0.1, 0.16, 0.04), M([0, 1.5, -0.85])); // shark-fin
  },
};

// ------------------------------------------------------------ Zephyr EV (electric hyper-sedan)
const zephyrSpec = {
  hl: 2.4, Rw: 0.38, ww: 0.3, zf: 1.5, zr: -1.45, wheelX: 0.87, archK: 1.18, nTop: 3.0,
  top: [[-2.4, 0.9], [-2.25, 1.02], [-1.7, 1.08], [-0.8, 1.08], [0.3, 1.08], [1.0, 1.06], [1.7, 0.98], [2.1, 0.88], [2.4, 0.72]],
  bot: [[-2.4, 0.5], [-2.2, 0.34], [-1.9, 0.3], [1.9, 0.3], [2.2, 0.32], [2.4, 0.44]],
  hw: [[-2.4, 0.8], [-1.9, 0.96], [-1.4, 0.98], [1.4, 0.98], [1.9, 0.95], [2.4, 0.78]],
  cz0: -2.05, cz1: 0.98, cabBot: 1.03,
  cabTop: [[-2.05, 1.1], [-1.8, 1.3], [-1.2, 1.5], [-0.5, 1.58], [0.1, 1.58], [0.5, 1.5], [0.98, 1.1]],
  cabHw: [[-2.05, 0.8], [-1.4, 0.86], [0.4, 0.88], [0.98, 0.8]],
  frame: { zr0: 0.4, zr1: -1.5, aBase: 0.98, cBase: -2.05, roofKey: 'glass', b: -0.5 },
  seatZ: -0.3, rearSeat: true, flares: false, rim: 'turbine', rimMat: 'rimDark', numZ: 1.7, mirror: [1.0, 1.2, 0.6], mirrorKey: 'carbon',
  doors: [[0.6, -0.45, 0.36, 1.04, 0.2], [-0.5, -1.45, 0.36, 1.04, -0.3]],
  exhaust: [[0.4, 0.4, -2.45], [-0.4, 0.4, -2.45]],
  stripes: ({ hull, cab }) => [stripePath(hull, 2.3, 1.15)],
  detail({ P, hull }) {
    for (const s of [-1, 1]) {
      // thin light-bar headlamps stretching toward the nose
      lampBar(P, hull, s * 0.5, 0.82, 'front', 0.5, 0.045, 'lightW', s * 0.1);
      pad(P, hull, s * 0.42, 0.42, 'front', 0.6, 0.12, 'dark', 0.045, s * 0.03);
      ribbon(P, 'carbon', hull, 'x', [[-1.9, 0.9], [-0.5, 0.92], [0.6, 0.92], [1.3, 0.9]], 0.016, s, 0.004); // flush door handles / character line
      sidePad(P, hull, s, 0.55, 1.0, 0.3, 0.022, 'carbon', 0.016, -0.004); // flush handle
      sidePad(P, hull, s, -0.5, 1.0, 0.3, 0.022, 'carbon', 0.016, -0.004);
      sidePad(P, hull, s, -1.7, 0.95, 0.12, 0.05, 'lightW', 0.016, -0.004); // charge-port glow
    }
    pad(P, hull, 0, 0.74, 'front', 0.9, 0.05, 'lightW', 0.03); // light blade between lamps
    pad(P, hull, 0, 0.5, 'front', 0.7, 0.18, 'carbon', 0.04);
    bumperBar(P, hull, 'front', 0.32, 0.045, 'carbon', 0.03, 0.8);
    lightBarOn(P, hull, 'rear', 0.84, 0.78, 'lightR', 0.026);
    pad(P, hull, 0, 0.48, 'rear', 1.3, 0.14, 'carbon', 0.05);
    const dk = hull.hit('y', 0, -2.2, 1);
    if (dk) P.add('paint', rbox(1.2, 0.03, 0.2, 0.012), M([0, dk.p.y + 0.03, -2.2], [0.15, 0, 0]));
    bumperBar(P, hull, 'rear', 0.34, 0.045, 'carbon', 0.03, 0.8);
  },
};

// ------------------------------------------------------------ Vortex LX (mid-engine supercar)
const vortexSpec = {
  hl: 2.25, Rw: 0.37, ww: 0.34, zf: 1.4, zr: -1.3, wheelX: 0.9, archK: 1.1, nTop: 2.8, r0: 0.34, r1: 0.4,
  top: [[-2.25, 0.88], [-2.0, 1.0], [-1.3, 1.02], [-0.5, 0.98], [0.2, 0.92], [0.9, 0.9], [1.5, 0.86], [1.95, 0.72], [2.25, 0.54]],
  bot: [[-2.25, 0.44], [-2.0, 0.26], [-1.5, 0.22], [1.6, 0.22], [2.1, 0.24], [2.25, 0.34]],
  hw: [[-2.25, 0.8], [-1.8, 1.0], [-1.3, 1.04], [0, 0.99], [1.3, 1.0], [1.8, 0.95], [2.25, 0.76]],
  cz0: -0.75, cz1: 1.38, cabBot: 0.86,
  cabTop: [[-0.75, 0.98], [-0.5, 1.12], [-0.1, 1.22], [0.5, 1.26], [0.9, 1.2], [1.38, 0.9]],
  cabHw: [[-0.75, 0.78], [0, 0.88], [0.8, 0.88], [1.38, 0.8]],
  frame: { zr0: 0.8, zr1: -0.3, aBase: 1.38, cBase: -0.75, belt: -0.5 },
  seatZ: 0.1, flares: false, rim: 'sport', rimMat: 'rimDark', numZ: 1.75, mirror: [1.02, 1.0, 0.85], mirrorKey: 'carbon', sillW: 0.1,
  doors: [[1.0, -0.45, 0.36, 0.9, 0.5]],
  exhaust: [[0.28, 0.5, -2.3], [-0.28, 0.5, -2.3]],
  stripes: ({ hull, cab }) => [stripePath(hull, 2.2, 1.45), stripePath(cab, 0.8, -0.5, 7, 0.012), stripePath(hull, -0.9, -2.15, 8)],
  detail({ P, hull }) {
    // engine bay: glass cover with louvres behind the cabin
    const e0 = hull.hit('y', 0, -1.2, 1);
    if (e0) {
      P.add('glass', rbox(0.9, 0.04, 1.0, 0.02), M([0, e0.p.y + 0.012, -1.3]));
      for (let k = 0; k < 7; k++) P.add('carbon', rbox(0.9, 0.03, 0.03, 0.01), M([0, e0.p.y + 0.04, -0.88 - k * 0.14]));
      for (const s of [-1, 1]) P.add('carbon', rbox(0.05, 0.05, 1.1, 0.02), M([s * 0.46, e0.p.y + 0.03, -1.3]));
    }
    for (const s of [-1, 1]) {
      // wedge nose: slim lamps, canards, splitter
      lampBar(P, hull, s * 0.7, 0.68, 'front', 0.46, 0.06, 'lightW', s * 0.16);
      lampBar(P, hull, s * 0.52, 0.55, 'front', 0.18, 0.025, 'lightA', s * 0.1);
      pad(P, hull, s * 0.46, 0.38, 'front', 0.46, 0.1, 'dark', 0.05);
      P.add('carbon', rbox(0.2, 0.025, 0.2, 0.01), M([s * 0.95, 0.36, 2.0], [0, 0, s * 0.2]));
      // big flank intakes feeding the engine
      const ih = hull.hit('x', -0.75, 0.62, s);
      if (ih) { const mt = onSurface(ih, -0.02);
        P.add('carbon', rbox(0.56, 0.3, 0.06, 0.05), mt.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0, 0.0)));
        P.add('dark', rbox(0.46, 0.22, 0.07, 0.04), mt.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0, 0.012)));
        for (let k = 0; k < 4; k++) P.add('carbon', rbox(0.44, 0.012, 0.04, 0.004), mt.clone().multiply(new THREE.Matrix4().makeTranslation(0, -0.08 + k * 0.055, 0.04))); }
      sidePad(P, hull, s, 1.05, 0.6, 0.5, 0.05, 'dark', 0.02, -0.006, s * -0.12); // front-fender vent
      // tail: thin Y lights, diffuser, quad outlets
      pad(P, hull, s * 0.7, 0.78, 'rear', 0.42, 0.05, 'lightR', 0.03, 0, s * -0.12);
      pad(P, hull, s * 0.66, 0.78, 'rear', 0.5, 0.1, 'dark', 0.025, 0, s * -0.12, -0.03);
      exhaustTip(P, s * 0.22, 0.52, -2.14, 0.065); exhaustTip(P, s * 0.46, 0.5, -2.14, 0.065);
      for (let k = 0; k < 3; k++) P.add('carbon', rbox(0.02, 0.18, 0.3, 0.006), M([s * (0.22 + k * 0.28), 0.34, -2.12]));
    }
    pad(P, hull, 0, 0.36, 'rear', 1.3, 0.16, 'carbon', 0.06);
    pad(P, hull, 0, 0.7, 'front', 0.3, 0.04, 'lightW', 0.03);
    bumperBar(P, hull, 'front', 0.28, 0.05, 'carbon', 0.035, 0.84);
    // front splitter + rear wing
    P.add('carbon', rbox(1.8, 0.03, 0.34, 0.012), M([0, 0.24, 2.22]));
    for (const s of [-1, 1]) {
      P.add('carbon', rbox(0.035, 0.3, 0.5, 0.012), M([s * 0.5, 1.26, -2.3]));
      P.add('carbon', rbox(0.04, 0.34, 0.5, 0.012), M([s * 0.98, 1.22, -2.3]));
      P.add('carbon', cyl(0.025, 0.03, 0.34, 8), limbMatrix([s * 0.5, 1.0, -2.1], [s * 0.5, 1.28, -2.28]));
    }
    P.add('paint', rbox(2.0, 0.045, 0.46, 0.02), M([0, 1.38, -2.32], [0.12, 0, 0]));
    P.add('carbon', rbox(1.9, 0.03, 0.22, 0.01), M([0, 1.3, -2.18], [0.3, 0, 0]));
    // roof intake scoop
    P.add('carbon', rbox(0.3, 0.07, 0.4, 0.03), M([0, 1.25, -0.62], [-0.1, 0, 0]));
  },
};

// ------------------------------------------------------------ Fennec RS (rally hot hatch)
const fennecSpec = {
  hl: 2.0, Rw: 0.37, ww: 0.28, zf: 1.22, zr: -1.2, wheelX: 0.85, archK: 1.22, nTop: 2.7,
  top: [[-2.0, 0.98], [-1.85, 1.08], [-1.3, 1.12], [-0.3, 1.1], [0.5, 1.1], [1.2, 1.08], [1.7, 1.02], [2.0, 0.9]],
  bot: [[-2.0, 0.5], [-1.8, 0.34], [-1.5, 0.3], [1.5, 0.3], [1.8, 0.33], [2.0, 0.46]],
  hw: [[-2.0, 0.8], [-1.6, 0.95], [-1.2, 0.97], [1.2, 0.97], [1.7, 0.94], [2.0, 0.78]],
  cz0: -1.8, cz1: 0.76, cabBot: 1.05,
  cabTop: [[-1.8, 1.12], [-1.72, 1.34], [-1.5, 1.52], [-1.0, 1.6], [-0.1, 1.62], [0.35, 1.55], [0.76, 1.14]],
  cabHw: [[-1.8, 0.84], [-1.2, 0.88], [0.3, 0.88], [0.76, 0.82]],
  frame: { zr0: 0.25, zr1: -1.38, aBase: 0.76, cBase: -1.78, b: -0.5, roofKey: 'paint' },
  seatZ: -0.4, flares: true, rim: 'sport', rimMat: 'bronze', numZ: 1.6, mirror: [0.98, 1.18, 0.48], mirrorKey: 'carbon',
  doors: [[0.5, -0.5, 0.36, 1.04, -0.1], [-0.5, -1.35, 0.36, 1.04, -1.2]],
  exhaust: [[0.0, 0.4, -2.1]],
  stripes: ({ hull, cab }) => [stripePath(hull, 1.95, 0.9), stripePath(cab, 0.2, -1.4, 8, 0.012)],
  detail({ P, hull }) {
    // hood vents + louvres
    for (const s of [-1, 1]) {
      for (let k = 0; k < 4; k++) { const h = hull.hit('y', s * 0.4, 0.5 + k * 0.1, 1); if (h) P.add('dark', rbox(0.34, 0.012, 0.045, 0.004), M([s * 0.4, h.p.y + 0.008, 0.5 + k * 0.1], [0.06, 0, s * -0.05])); }
      lampBar(P, hull, s * 0.62, 0.84, 'front', 0.44, 0.08, 'lightW', s * 0.1);
      lampBar(P, hull, s * 0.62, 0.72, 'front', 0.42, 0.018, 'lightA', s * 0.08);
      pad(P, hull, s * 0.62, 0.42, 'front', 0.34, 0.14, 'dark', 0.05);
      slats(P, hull, s * 0.62, 0.42, 'front', 0.3, 3, 0.04, 'carbon');
      P.add('accent', rbox(0.02, 0.1, 0.16, 0.006), M([s * 0.8, 0.4, 1.78], [0, 0, s * 0.2])); // canards
      sidePad(P, hull, s, 1.1, 0.58, 0.34, 0.06, 'dark', 0.02, -0.006);
      sidePad(P, hull, s, 0.0, 0.34, 1.3, 0.06, 'accent', 0.03, -0.004);
      tailCluster(P, hull, s * 0.62, 0.86, 'rear', 0.36, 0.1, -s * 0.05);
      // side skirts
      sidePad(P, hull, s, 0, 0.36, 1.9, 0.07, 'carbon', 0.04, 0.0);
    }
    pad(P, hull, 0, 0.64, 'front', 0.62, 0.3, 'dark', 0.05);
    slats(P, hull, 0, 0.64, 'front', 0.58, 6, 0.045, 'carbon');
    pad(P, hull, 0, 0.8, 'front', 0.62, 0.025, 'accent', 0.04);
    bumperBar(P, hull, 'front', 0.32, 0.055, 'carbon', 0.04, 0.82);
    bumperBar(P, hull, 'rear', 0.34, 0.055, 'carbon', 0.04, 0.8);
    pad(P, hull, 0, 0.44, 'rear', 1.0, 0.18, 'carbon', 0.07);
    exhaustTip(P, 0.0, 0.4, -2.0, 0.07); exhaustTip(P, -0.16, 0.4, -2.0, 0.045); exhaustTip(P, 0.16, 0.4, -2.0, 0.045);
    // roof spoiler + big GT wing on swan-neck struts
    P.add('carbon', rbox(1.4, 0.05, 0.3, 0.02), M([0, 1.68, -1.45], [0.35, 0, 0]));
    for (const s of [-1, 1]) {
      P.add('carbon', rbox(0.04, 0.36, 0.7, 0.015), M([s * 0.92, 1.5, -2.0]));
      P.add('carbon', cyl(0.03, 0.035, 0.46, 8), limbMatrix([s * 0.45, 1.1, -1.8], [s * 0.45, 1.5, -2.0]));
    }
    P.add('accent', rbox(1.86, 0.05, 0.5, 0.02), M([0, 1.46, -2.0], [0.1, 0, 0]));
    P.add('paint', rbox(1.82, 0.04, 0.3, 0.02), M([0, 1.6, -2.1], [0.22, 0, 0]));
    P.add('chrome', cyl(0.012, 0.012, 0.03, 6).rotateX(PI / 2), M([0.45, 1.1, 0.7]));
  },
};

// ------------------------------------------------------------ Mesa 4x4 (lifted pickup)
const mesaSpec = {
  hl: 2.5, Rw: 0.5, ww: 0.4, zf: 1.6, zr: -1.45, wheelX: 0.9, archK: 1.18, nTop: 3.0, r0: 0.3, r1: 0.3, ew: 0.4, nz: 150,
  top: [[-2.5, 1.1], [-2.35, 1.12], [-1.05, 1.12], [-0.6, 1.5], [0.5, 1.55], [1.0, 1.6], [1.9, 1.56], [2.35, 1.45], [2.5, 1.3]],
  bot: [[-2.5, 0.72], [-2.3, 0.62], [-2.0, 0.6], [2.0, 0.6], [2.3, 0.62], [2.5, 0.72]],
  hw: [[-2.5, 0.94], [-2.2, 1.05], [-1.5, 1.07], [1.5, 1.07], [2.2, 1.05], [2.5, 0.96]],
  cz0: -0.9, cz1: 1.05, cabBot: 1.45,
  cabTop: [[-0.9, 1.5], [-0.85, 2.0], [-0.5, 2.2], [0.4, 2.24], [0.75, 2.12], [1.05, 1.6]],
  cabHw: [[-0.9, 0.92], [0, 0.95], [1.05, 0.9]],
  frame: { zr0: 0.62, zr1: -0.6, aBase: 1.05, cBase: -0.9, belt: -0.75 },
  seatZ: -0.2, flares: true, rim: 'offroad', rimMat: 'rimDark', numZ: 1.65, mirror: [1.08, 1.9, 0.75], mirrorKey: 'carbon', sillW: 0.12,
  doors: [[0.85, -0.12, 0.8, 1.85, 0.0], [-0.1, -0.8, 0.8, 1.85, -0.7]],
  exhaust: [[0.7, 0.7, -2.55]],
  stripes: ({ hull }) => [stripePath(hull, 2.3, 1.2)],
  detail({ P, hull }) {
    for (const s of [-1, 1]) {
      lampBar(P, hull, s * 0.72, 1.3, 'front', 0.34, 0.2, 'lightW', s * 0.0);
      lampBar(P, hull, s * 0.88, 0.95, 'front', 0.16, 0.08, 'lightA', 0);
      pad(P, hull, s * 0.5, 1.2, 'front', 0.58, 0.28, 'dark', 0.06);
      // fender vents, door handle, side steps
      sidePad(P, hull, s, 1.15, 1.1, 0.3, 0.07, 'dark', 0.02, -0.006);
      P.add('carbon', rbox(0.2, 0.05, 1.7, 0.02), M([s * 1.08, 0.78, -0.05]));
      for (const z of [0.5, -0.45]) P.add('carbon', rbox(0.06, 0.05, 0.3, 0.015), M([s * 1.05, 0.88, z])); // step hangers
      lampRound(P, hull, s * 1.0, 1.26, 'front', 0.03, 'lightA', 'carbon');
      // tail lamps + bed cleat hooks
      pad(P, hull, s * 0.9, 1.1, 'rear', 0.1, 0.3, 'lightR', 0.03);
      P.add('chrome', cyl(0.018, 0.018, 0.04, 6), M([s * 0.82, 1.4, -0.98]));
      P.add('carbon', rbox(0.06, 0.18, 0.3, 0.015), M([s * 0.9, 0.5, 1.82])); // lifted springs
      // snorkel
      if (s > 0) {
        P.add('carbon', tube([[1.0, 1.55, 1.05], [1.02, 1.8, 0.96], [1.04, 2.1, 0.86], [1.03, 2.32, 0.78]], 0.04, 14, 8));
        P.add('dark', cyl(0.05, 0.04, 0.06, 10), M([1.03, 2.33, 0.78]));
      }
    }
    // grille + bumper + bull bar
    pad(P, hull, 0, 1.2, 'front', 0.6, 0.38, 'carbon', 0.06);
    pad(P, hull, 0, 1.2, 'front', 0.5, 0.3, 'dark', 0.075);
    slats(P, hull, 0, 1.2, 'front', 0.48, 5, 0.06, 'chrome');
    bumperBar(P, hull, 'front', 0.72, 0.09, 'carbon', 0.05, 0.9);
    bumperBar(P, hull, 'front', 0.9, 0.05, 'chrome', 0.02, 0.76);
    P.add('carbon', tube([[0.5, 0.78, 2.56], [0.45, 1.3, 2.58], [0.0, 1.55, 2.55], [-0.45, 1.3, 2.58], [-0.5, 0.78, 2.56]], 0.04, 24, 8));
    P.add('dark', rbox(0.5, 0.1, 0.1, 0.03), M([0, 0.82, 2.58])); // winch
    for (const s of [-1, 1]) P.add('accent', tube([[s * 0.35, 0.86, 2.58], [s * 0.35, 0.78, 2.7], [s * 0.2, 0.78, 2.7], [s * 0.2, 0.86, 2.58]], 0.018, 12, 6));
    bumperBar(P, hull, 'rear', 0.8, 0.08, 'carbon', 0.04, 0.9);
    exhaustTip(P, 0.7, 0.72, -2.52, 0.06);
    // roof light bar + rack
    P.add('dark', rbox(1.3, 0.09, 0.1, 0.03), M([0, 2.3, 0.62], [0.1, 0, 0]));
    P.add('lightW', rbox(1.2, 0.05, 0.03, 0.01), M([0, 2.3, 0.675], [0.1, 0, 0]));
    for (const s of [-1, 1]) P.add('carbon', rbox(0.04, 0.04, 1.1, 0.01), M([s * 0.6, 2.28, -0.1]));
    for (let k = 0; k < 3; k++) P.add('carbon', rbox(1.2, 0.04, 0.04, 0.01), M([0, 2.28, -0.5 + k * 0.4]));
    // pickup bed: liner floor, side walls, tailgate, cleats
    P.add('interior', rbox(1.74, 0.03, 1.5, 0.012), M([0, 1.13, -1.72]));
    for (const s of [-1, 1]) {
      P.add('paint', rbox(0.14, 0.62, 1.55, 0.05), M([s * 0.95, 1.14, -1.72]));
      P.add('carbon', rbox(0.16, 0.04, 1.56, 0.02), M([s * 0.95, 1.46, -1.72]));
      P.add('paint', rbox(0.5, 0.3, 0.3, 0.1), M([s * 0.82, 1.3, -2.38])); // tail corner
    }
    P.add('paint', rbox(1.9, 0.6, 0.12, 0.04), M([0, 1.14, -2.44]));
    P.add('carbon', rbox(1.9, 0.04, 0.14, 0.02), M([0, 1.46, -2.44]));
    P.add('dark', rbox(1.6, 0.012, 0.012, 0.004), M([0, 1.2, -2.51]));
    // chassis: axles, shocks, skid plate
    for (const z of [1.6, -1.45]) {
      P.add('dark', cyl(0.07, 0.07, 1.6, 12).rotateZ(PI / 2), M([0, 0.5, z]));
      P.add('dark', cyl(0.14, 0.14, 0.2, 14), M([0, 0.52, z]));
      for (const s of [-1, 1]) P.add('metal', cyl(0.04, 0.04, 0.55, 8), M([s * 0.55, 0.88, z + 0.12]));
    }
    P.add('carbon', rbox(1.0, 0.04, 0.9, 0.02), M([0, 0.58, 1.1]));
    P.add('dark', cyl(0.05, 0.05, 3.6, 8).rotateX(PI / 2), M([0, 0.55, 0]));
  },
};

function garageCar(P, model) {
  const spec = { brawler: brawlerSpec, marauder: marauderSpec, kestrel: kestrelSpec, zephyr: zephyrSpec, vortex: vortexSpec, fennec: fennecSpec, mesa: mesaSpec }[model];
  return buildCar(P, spec);
}

// ============================================================ public API
function getBlueprint(id) {
  if (blueprints.has(id)) return blueprints.get(id);
  const v = VEHICLE_BY_ID[id];
  const bp = v.type === 'kart' ? kartBlueprint(v.look) : carBlueprint(v.look.model);
  blueprints.set(id, bp);
  return bp;
}

const MAT_FOR_KEY = (S, M_) => ({
  paint: M_.paint, accent: M_.accent, carbon: S.carbon, metal: S.metal, chrome: S.chrome, glass: S.glass,
  lightW: S.lightW, lightR: S.lightR, lightA: S.lightA, interior: S.interior, dark: S.dark, suit: M_.suit,
  stripe: M_.stripe, rim: S.metal, hub: M_.accent, disc: S.carbon, lens: S.lens, leather: S.leather,
});

// Returns { root, body, wheels, head, steerWheel, flames, shield, ... }
export function createVehicle(vehicleId, { color = '#e0243a', accent = '#ffd23f', stripe = 'none', number = 1, look = null } = {}) {
  const bp = getBlueprint(vehicleId);
  const S = sharedMats();
  look = look || {};
  if (look.paint) color = look.paint; if (look.accent) accent = look.accent;
  const helmetHex = (HELMETS.find((h) => h.id === look.helmet) || {}).color || null;
  const M_ = paintMats(color, accent, look.finish || 'gloss', helmetHex);
  const mm = MAT_FOR_KEY(S, M_);
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  for (const key in bp.parts) {
    const mesh = new THREE.Mesh(bp.parts[key], mm[key] || S.carbon);
    mesh.castShadow = key !== 'glass' && key !== 'lens';
    if (key === 'lens') mesh.renderOrder = 2;
    mesh.receiveShadow = false;
    body.add(mesh);
  }

  // stripes
  if (stripe !== 'none' && bp.stripeLines && bp.stripeLines.length) {
    const sp = new Parts();
    addStripeRibbons(sp, 'stripe', bp.stripeLines, stripe);
    const built = sp.build();
    if (built.stripe) { const m = new THREE.Mesh(built.stripe, M_.stripe); body.add(m); }
  }

  // race number decal
  if (bp.numberSpot) {
    const t = numberTexture(number, '#ffffff', '#111');
    const dm = new THREE.Mesh(new THREE.PlaneGeometry(bp.numberSpot.size, bp.numberSpot.size), new THREE.MeshBasicMaterial({ map: t, transparent: true, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }));
    dm.rotation.x = -PI / 2 - bp.numberSpot.rot;
    dm.position.set(...bp.numberSpot.pos);
    body.add(dm);
  }

  // wheels
  const wheels = [];
  let rimMat = S[bp.rimMat] || (bp.rimKind === 'rally' ? S.bronze : S.rimMetal);
  { const R = RIMS.find((r) => r.id === look.rims); if (R && R.color) { const c = R.color === 'paint' ? color : R.color === 'accent' ? accent : R.color; rimMat = rimMaterial(0, c, R.emissive || 0, rimMat); } }
  for (const w of bp.wheels) {
    const wbp = wheelBlueprint(w.R, w.w, bp.rimKind);
    const pivot = new THREE.Group();
    pivot.position.set(w.x, w.y, w.z);
    const side = Math.sign(w.x) || 1;
    const spin = makeWheel(wbp, { ...M_, rubber: S.rubber }, rimMat, S);
    if (side < 0) spin.rotation.y = PI; // mirror so the dish faces outward
    const holder = new THREE.Group();
    holder.add(spin);
    pivot.add(holder);
    const cal = new THREE.Mesh(wbp.cal['cal' + side], M_.accent);
    cal.castShadow = false;
    pivot.add(cal);
    body.add(pivot);
    wheels.push({ pivot, spin: holder, R: w.R, front: w.front, side });
  }

  // driver head
  const head = new THREE.Group();
  head.position.set(...bp.head.pos);
  const hr = bp.head.helmetR;
  const helmet = new THREE.Mesh(new THREE.SphereGeometry(hr, 24, 18), M_.helmet);
  helmet.scale.set(1, 1.05, 1.12); helmet.castShadow = true;
  const visor = new THREE.Mesh(new THREE.SphereGeometry(hr * 1.03, 24, 14, -PI * 0.42, PI * 0.84, PI * 0.3, PI * 0.28), S.visor);
  visor.rotation.y = PI; visor.scale.set(1, 1.05, 1.12);
  const chin = new THREE.Mesh(new THREE.TorusGeometry(hr * 0.78, hr * 0.07, 8, 16, PI), M_.accent);
  chin.rotation.set(PI / 2, 0, 0); chin.position.set(0, -hr * 0.15, hr * 0.1);
  const stripeH = new THREE.Mesh(new THREE.TorusGeometry(hr * 1.0, hr * 0.06, 8, 24, PI), M_.accent);
  stripeH.rotation.set(0, PI / 2, 0); stripeH.scale.set(1, 1.05, 1.12);
  const chinBar = new THREE.Mesh(new THREE.SphereGeometry(hr * 0.5, 14, 10), S.carbon); chinBar.scale.set(1.3, 0.55, 0.9); chinBar.position.set(0, -hr * 0.62, hr * 0.72);
  const trim = new THREE.Mesh(new THREE.TorusGeometry(hr * 0.82, hr * 0.045, 8, 26, PI * 1.0), S.carbon); trim.rotation.set(0, 0, PI); trim.position.set(0, hr * 0.02, hr * 0.5); trim.scale.set(1, 0.6, 1);
  const scoop = new THREE.Mesh(new THREE.BoxGeometry(hr * 0.5, hr * 0.22, hr * 0.5), M_.accent); scoop.position.set(0, hr * 0.7, -hr * 0.85); scoop.rotation.x = 0.4;
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(hr * 0.55, hr * 0.7, hr * 0.6, 14), M_.suit); neck.position.y = -hr * 0.95;
  head.add(helmet, visor, stripeH, chinBar, scoop, neck);
  body.add(head);

  // steering wheel
  const sw = new THREE.Group();
  sw.position.set(...bp.steeringWheel.pos);
  const col = new THREE.Group();
  col.rotation.x = bp.steeringWheel.tilt;
  const R = bp.steeringWheel.r;
  const ring = new THREE.Mesh(new THREE.TorusGeometry(R, 0.017, 10, 36), S.carbon);
  col.add(ring);
  for (const a0 of [PI * 0.5, -PI * 0.5]) { // grips at 3 and 9 o'clock
    const grip = new THREE.Mesh(new THREE.TorusGeometry(R, 0.027, 10, 12, 0.9).rotateZ(a0 === PI * 0.5 ? -0.45 : PI - 0.45), S.rubber); col.add(grip);
  }
  const mark = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.04, 0.032), M_.accent); mark.position.set(0, R, 0); col.add(mark);
  const hubm = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.055, 0.04, 20).rotateX(PI / 2), S.carbon); col.add(hubm);
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.046, 16).rotateX(PI / 2), M_.accent); col.add(cap);
  for (const a1 of [0, PI * 2 / 3, PI * 4 / 3]) {
    const sp = new THREE.Mesh(new THREE.BoxGeometry(0.022, R * 0.95, 0.014), S.metal);
    sp.position.set(-Math.sin(a1) * R * 0.5, Math.cos(a1) * R * 0.5, 0); sp.rotation.z = a1 - 0 ; col.add(sp);
  }
  sw.add(col);
  body.add(sw);
  const column = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.5, 8), S.metal);
  column.position.set(bp.steeringWheel.pos[0], bp.steeringWheel.pos[1] - 0.2, bp.steeringWheel.pos[2] + 0.12);
  column.rotation.x = -0.9;
  body.add(column);

  // exhaust flames (visible when boosting)
  const flames = new THREE.Group();
  const flameMat = new THREE.MeshBasicMaterial({ color: 0xffa030, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false });
  const flameCore = new THREE.MeshBasicMaterial({ color: 0xfff3b0, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false });
  for (const e of bp.exhaust) {
    const f = new THREE.Group();
    f.position.copy(e);
    const outer = new THREE.Mesh(new THREE.ConeGeometry(0.14, 1.1, 12, 1, true).rotateX(-PI / 2).translate(0, 0, -0.55), flameMat);
    const inner = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.7, 10, 1, true).rotateX(-PI / 2).translate(0, 0, -0.35), flameCore);
    f.add(outer, inner);
    flames.add(f);
  }
  flames.visible = false;
  { const F = FLAMES.find((f) => f.id === look.flame); if (F && F.id !== 'amber') { flameMat.color.set(F.outer); flameCore.color.set(F.core); } }
  body.add(flames);
  // underglow (lives on root so it stays flat on the road while the body flips)
  let glow = null;
  { const G = GLOWS.find((g) => g.id === look.glow);
    if (G && G.color) {
      const mat = new THREE.MeshBasicMaterial({ map: glowTex('#ffffff', 128), color: G.color, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(bp.size.width * 2.1, bp.size.length * 1.55).rotateX(-PI / 2), mat);
      mesh.position.y = 0.05; mesh.renderOrder = 1; root.add(mesh); glow = { mesh, mat, rainbow: !!G.rainbow };
    } }

  // shield bubble
  const shield = new THREE.Mesh(
    new THREE.SphereGeometry(Math.max(bp.size.length, bp.size.width) * 0.62, 28, 20),
    new THREE.MeshPhysicalMaterial({ color: 0x4da3ff, transparent: true, opacity: 0.22, roughness: 0.1, metalness: 0, emissive: 0x2a7bff, emissiveIntensity: 0.6, side: THREE.DoubleSide, depthWrite: false }),
  );
  shield.position.y = 0.9; shield.visible = false;
  root.add(shield);

  return {
    root, body, wheels, head, steerWheel: col, flames, shield, size: bp.size, id: vehicleId, kind: bp.kind,
    headBase: new V3(...bp.head.pos), flameMat, flameCore, helmet, glow,
  };
}

// Per-frame animation. s: { speed, steer (-1..1 right+), dt, boost (0..1), roll, pitch, slip }
export function animateVehicle(v, s) {
  const { dt } = s;
  for (const w of v.wheels) {
    w.spin.rotation.x += (s.speed * dt) / w.R;
    if (w.front) w.pivot.rotation.y = -s.steer * 0.5;
  }
  v.steerWheel.rotation.z = s.steer * 1.4;
  v.head.rotation.y = -s.steer * 0.35 + (s.lookBack ? PI : 0);
  v.head.rotation.z = -s.steer * 0.12;
  v.head.position.x = v.headBase.x - s.steer * 0.05;
  v.flames.visible = s.boost > 0.02;
  if (v.flames.visible) {
    const flick = 0.85 + Math.random() * 0.3;
    for (const f of v.flames.children) { f.scale.set(1, 1, (0.4 + s.boost * 1.3) * flick); }
  }
}

export function disposeVehicleCaches() { /* materials/geometry are shared and live for the page lifetime */ }

export { PAINT_BY_ID };
