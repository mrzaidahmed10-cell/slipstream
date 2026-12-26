// Game: owns the renderer and scenes (race / demo / garage), runs the fixed-timestep simulation,
// the chase camera, kart visuals and effects, and emits a per-frame snapshot for the HUD.
import * as THREE from 'three';
import { buildWorld } from './render/world.js';
import { createVehicle, animateVehicle } from './render/vehicles.js';
import { Effects } from './render/fx.js';
import { Post } from './render/post.js';
import { Weather } from './render/weather.js';
import { glowTex, canvasTex } from './render/gfx.js';
import { Race, COUNTDOWN, ITEM_INFO, JUMP } from './core/race.js';
import { getTrack } from './core/tracks.js';
import { PAINT_BY_ID, VEHICLES } from './core/vehicles.js';
import { clamp, damp, lerp, wrapPi, smoothstep } from './core/util.js';

const DT = 1 / 60;
const PI = Math.PI;
const POST_LOOK = {
  stadium: { bloom: 0.3, threshold: 1.1, vig: 0.3, sat: 1.1, con: 1.07, tint: [1.02, 1, 0.98] },
  desert: { bloom: 0.34, threshold: 1.25, vig: 0.3, sat: 1.12, con: 1.06, tint: [1.04, 1, 0.94] },
  winter: { bloom: 0.28, threshold: 1.55, vig: 0.26, sat: 1.05, con: 1.05, tint: [0.98, 1, 1.04] },
  beach: { bloom: 0.32, threshold: 1.25, vig: 0.28, sat: 1.14, con: 1.06, tint: [1.02, 1.01, 0.98] },
  forest: { bloom: 0.3, threshold: 1.1, vig: 0.34, sat: 1.12, con: 1.08, tint: [1, 1.02, 0.96] },
  town: { bloom: 0.3, threshold: 1.05, vig: 0.3, sat: 1.1, con: 1.07, tint: [1, 1, 0.97] },
  city: { bloom: 0.55, threshold: 0.9, vig: 0.36, sat: 1.15, con: 1.1, tint: [0.98, 0.98, 1.05] },
};
export const WEATHER_GRIP = { clear: 1, rain: 0.8, storm: 0.68, snow: 0.74, fog: 0.96 };
export function pickWeather(want, theme, seed = 1) {
  if (want && want !== 'auto') return want;
  const r = ((Math.sin(seed * 12.9898) * 43758.5453) % 1 + 1) % 1;
  if (theme === 'winter') return r < 0.6 ? 'snow' : 'clear';
  if (theme === 'desert') return r < 0.85 ? 'clear' : 'fog';
  return r < 0.62 ? 'clear' : r < 0.8 ? 'rain' : r < 0.9 ? 'fog' : 'storm';
}
const CAM_MODES = [
  { name: 'Chase', dist: 7.4, height: 3.0, look: 7, lookY: 1.4, fov: 60 },
  { name: 'Far chase', dist: 10.6, height: 4.4, look: 9, lookY: 1.3, fov: 58 },
  { name: 'Hood', hood: true, fov: 76, fwd: 0.55, h: 0.98 },
  { name: 'Bumper', hood: true, fov: 84, fwd: 1.9, h: 0.5 },
  { name: 'Overhead', dist: 5.5, height: 17, look: 2, lookY: 0.6, fov: 58 },
  { name: 'Cockpit', cockpit: true, fov: 80 },
];
const SURFACE_FX = {
  stadium: { dust: '#9a948a' }, desert: { dust: '#e2bd7e' }, winter: { dust: '#f2f7ff' },
  beach: { dust: '#f0d79a' }, forest: { dust: '#7a6040' }, city: { dust: '#8a90a8' }, town: { dust: '#a9a49a' },
};

const REPLAY_FIELDS = ['x', 'z', 'h', 'y', 'speed', 'slip', 'yaw', 'steer', 'driftState', 'driftDir', 'boostT', 'boostPow', 'air', 'flipP', 'flipR', 'aLon', 'landT', 'bumpT', 'spinT', 'spinAng', 'invulnT', 'shieldT', 'ghostT', 'hopT', 'wallHit', 'out'];

export class Game {
  constructor(canvas, { input, audio, settings }) {
    this.canvas = canvas; this.input = input; this.audio = audio; this.settings = settings;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: false });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.camera = new THREE.PerspectiveCamera(64, 1, 0.3, 3200);
    this.mode = 'idle';
    this.scene = null; this.world = null; this.race = null; this.cfg = null;
    this.visuals = new Map(); this.hazardMeshes = new Map(); this.projMeshes = new Map(); this.markers = [];
    this.acc = 0; this.last = 0; this.paused = false; this.running = false;
    this.camMode = clamp(settings.camera | 0, 0, 4);
    this.orbit = { yaw: 0, pitch: 0, drag: false };
    { const cv = this.canvas, o = this.orbit; cv.addEventListener('contextmenu', (e) => e.preventDefault());
      cv.addEventListener('pointerdown', (e) => { if (e.button === 2) { o.drag = true; cv.setPointerCapture(e.pointerId); } });
      cv.addEventListener('pointermove', (e) => { if (o.drag) { o.yaw = clamp(o.yaw - e.movementX * 0.006, -3.2, 3.2); o.pitch = clamp(o.pitch + e.movementY * 0.004, -0.5, 0.9); } });
      const up = (e) => { if (e.button === 2) o.drag = false; }; cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', () => (o.drag = false)); }
    this.cam = { yaw: 0, pos: new THREE.Vector3(), look: new THREE.Vector3(), fov: 64, shake: 0, init: false, orbit: 0 };
    this.garage = null; this.snapT = 0; this.raf = 0; this.timeScale = 1; this.finishTimer = 0; this.resultsSent = false;
    this.tmpV = new THREE.Vector3();
    this.post = new Post(this.renderer, settings.quality);
    this.applyQuality();
    addEventListener('resize', () => this.resize());
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.audio.suspend(); else this.audio.resume(); });
    this.resize();
    this.loop = this.loop.bind(this);
  }

  applyQuality() {
    const q = this.settings.quality;
    const dpr = window.devicePixelRatio || 1;
    this.renderer.setPixelRatio(q === 'low' ? 1 : q === 'medium' ? Math.min(dpr, 1.5) : Math.min(dpr, 2));
    this.renderer.shadowMap.enabled = q !== 'low';
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.post?.setQuality(q);
    this.resize();
  }
  resize() {
    const w = this.canvas.clientWidth || innerWidth, h = this.canvas.clientHeight || innerHeight;
    this.renderer.setSize(w, h, false);
    this.post?.setSize(w, h, this.renderer.getPixelRatio());
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    if (this.fx) this.fx.setScale(h * this.renderer.getPixelRatio(), this.camera.fov);
  }

  // ------------------------------------------------------------ scene management
  clearScene() {
    try { this.camera.clearViewOffset(); } catch {}
    this.stopLoopSounds();
    if (this.weather) { this.weather.dispose(); this.weather = null; this.audio.setWeather?.('clear', 0); }
    if (this.world) { this.world.dispose(); this.world = null; }
    if (this.garage) { this.garage.dispose(); this.garage = null; }
    for (const v of this.visuals.values()) v.dispose?.();
    this.visuals.clear(); this.hazardMeshes.clear(); this.projMeshes.clear(); this.markers = [];
    if (this.scene) this.scene.traverse((o) => { if (o.geometry && !o.userData.shared) o.geometry.dispose?.(); });
    this.scene = null; this.fx = null; this.race = null; this.cfg = null; this.guide = null;
    this.renderer.renderLists.dispose();
  }
  stopLoopSounds() { this.audio.stopEngine(); }

  async buildScene(trackId, tod = 'default') {
    this.dark = tod === 'night' || (tod === 'default' && (getTrack(trackId).theme === 'city'));
    const track = getTrack(trackId);
    this.scene = new THREE.Scene();
    this.world = buildWorld(track, { quality: this.settings.quality, renderer: this.renderer, tod });
    this.scene.add(this.world.group, this.world.sky.mesh);
    this.scene.fog = this.world.fog; this.scene.background = new THREE.Color(this.world.bg);
    this.scene.environment = this.world.env;
    this.renderer.toneMappingExposure = this.world.exposure;
    this.post.look(POST_LOOK[track.theme] || POST_LOOK.stadium);
    this.fx = new Effects(this.scene);
    this.fx.setScale(this.canvas.height, this.camera.fov);
    this.track = track;
    return track;
  }

  // additive headlight cones (cheap: no real lights, so no shader recompiles)
  addBeams(v) {
    if (!Game._beamTex) {
      const c = document.createElement('canvas'); c.width = 4; c.height = 64; const g = c.getContext('2d'), gr = g.createLinearGradient(0, 0, 0, 64);
      gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.5, 'rgba(255,255,255,.12)'); gr.addColorStop(0.92, 'rgba(255,255,255,.4)'); gr.addColorStop(1, 'rgba(255,255,255,.1)'); g.fillStyle = gr; g.fillRect(0, 0, 4, 64);
      Game._beamTex = new THREE.CanvasTexture(c); Game._beamGeo = new THREE.ConeGeometry(1.9, 17, 16, 1, true).translate(0, -8.5, 0).rotateX(-Math.PI / 2);
      Game._beamMat = new THREE.MeshBasicMaterial({ map: Game._beamTex, color: '#fff0c4', transparent: true, opacity: 0.2, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
    }
    const grp = new THREE.Group();
    for (const sx of [-0.55, 0.55]) { const m = new THREE.Mesh(Game._beamGeo, Game._beamMat); m.position.set(sx, 0.5, 1.9); m.rotation.x = 0.1; m.renderOrder = 3; grp.add(m); }
    v.root.add(grp); v.beams = grp;
  }

  makeKartVisual(k) {
    const paint = PAINT_BY_ID[k.color] || { color: k.color, accent: '#ffffff' };
    const v = createVehicle(k.vehicle, { color: paint.color, accent: paint.accent, stripe: k.stripe, number: (k.look && k.look.number) || k.number, look: k.look });
    this.scene.add(v.root);
    if (this.dark) this.addBeams(v);
    // blob shadow for low quality
    const vis = { v, px: k.x, pz: k.z, ph: k.h, hop: 0, spin: 0, tilt: 0, pitch: 0, last: { x: k.x, z: k.z, h: k.h } };
    if (k.pid && k.pid[0] !== 'a' && !k.isPlayer) { // name tag over other human players
      const c = document.createElement('canvas'); c.width = 256; c.height = 64; const x = c.getContext('2d');
      x.font = '700 30px system-ui'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillStyle = 'rgba(8,12,30,.7)'; x.beginPath(); x.roundRect(8, 8, 240, 48, 24); x.fill();
      x.fillStyle = '#fff'; x.fillText(String(k.name || '').slice(0, 14), 128, 33);
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false, depthTest: false })); sp.scale.set(4.2, 1.05, 1); sp.position.y = 3.2; sp.renderOrder = 20; v.root.add(sp);
    }
    this.visuals.set(k.id, vis);
    return vis;
  }

  // ------------------------------------------------------------ race
  async startRace(cfg) {
    this.clearScene();
    this.mode = 'race'; this.cfg = cfg; this.resultsSent = false; this.finishTimer = 0; this.paused = false; this.rec = { f: [], t: [], n: 0 }; this.replay = null;
    const track = await this.buildScene(cfg.trackId, cfg.tod || 'default');
    const wkind = pickWeather(cfg.weather, track.theme, cfg.seed ?? 1); cfg.weatherKind = wkind;
    if (cfg.weather !== 'none') {
      this.weather = new Weather(this.scene, this.camera, this.renderer, this.settings.quality);
      this.weather.applyToWorld(this.world); this.weather.onThunder = (d) => this.audio.thunder?.(d);
      this.weather.set(wkind, 1); this.audio.setWeather?.(wkind, 1);
    }
    const race = new Race({
      gripMul: WEATHER_GRIP[wkind] ?? 1,
      track, laps: cfg.laps, entries: cfg.entries, seed: cfg.seed ?? (Math.random() * 1e6) | 0, rubber: cfg.rubber ?? 0.5,
      items: cfg.items !== false, layout: cfg.layout, forceItem: cfg.forceItem, mode: cfg.raceMode || 'race',
    });
    if (cfg.skipCountdown) { race.time = 0; race.state = 'racing'; race.lastCount = 0; }
    this.race = race; if (cfg.hold) race.hold = true;
    this.world.setBoxes(race.boxes);
    for (const k of race.karts) { this.makeKartVisual(k); k.px = k.x; k.pz = k.z; k.ph = k.h; }
    this.camMode = clamp(this.settings.camera | 0, 0, CAM_MODES.length - 1); this.orbit.yaw = this.orbit.pitch = 0;
    this.cam.init = false; this.acc = 0;
    this.audio.setVehicle?.(race.player?.vehicle); this.audio.setCabinMode?.(CAM_MODES[this.camMode].hood || CAM_MODES[this.camMode].cockpit ? 'hood' : 'chase');
    this.audio.startEngine();
    this.audio.startMusic(track.theme);
    this.world.gate.setLights(cfg.skipCountdown ? 0 : 4);
    this.run();
    return race;
  }

  async startDemo(trackId) {
    this.clearScene();
    this.mode = 'demo'; this.cfg = { trackId };
    const track = await this.buildScene(trackId);
    const ids = VEHICLES.map((v) => v.id), paints = Object.keys(PAINT_BY_ID);
    const entries = [];
    for (let i = 0; i < 8; i++) entries.push({ id: 'd' + i, name: 'AI', vehicle: ids[i % ids.length], color: paints[(i * 3 + 1) % paints.length], stripe: ['none', 'dual', 'chevron', 'checker'][i % 4], skill: 0.55 + (i % 5) * 0.08, number: i + 1 });
    const race = new Race({ track, laps: 99, entries, seed: 99, rubber: 0, items: true });
    race.time = 0; race.state = 'racing'; race.lastCount = 0;
    this.race = race; this.world.setBoxes(race.boxes);
    for (const k of race.karts) { this.makeKartVisual(k); k.px = k.x; k.pz = k.z; k.ph = k.h; }
    this.demo = { target: 0, camKind: 0, t: 0 };
    this.cam.init = false; this.acc = 0;
    this.world.gate.setLights(0);
    this.run();
  }

  setMarkers(list) {
    for (const m of this.markers) { this.scene.remove(m.obj); }
    this.markers = [];
    for (const d of list) this.addMarker(d);
  }
  addMarker(d) {
    const g = new THREE.Group();
    const col = new THREE.Color(d.color || '#34e0ff');
    if (d.kind === 'gate') {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(d.r || 4.2, 0.28, 10, 36), new THREE.MeshBasicMaterial({ color: col }));
      ring.position.y = (d.r || 4.2) * 0.9; g.add(ring);
      const fill = new THREE.Mesh(new THREE.CircleGeometry(d.r || 4.2, 36), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.12, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }));
      fill.position.y = (d.r || 4.2) * 0.9; g.add(fill);
    } else {
      const ring = new THREE.Mesh(new THREE.RingGeometry((d.r || 9) - 0.6, d.r || 9, 48).rotateX(-PI / 2), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.9, side: THREE.DoubleSide }));
      ring.position.y = 0.08; g.add(ring);
      const disc = new THREE.Mesh(new THREE.CircleGeometry((d.r || 9) - 0.6, 48).rotateX(-PI / 2), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.16, depthWrite: false, blending: THREE.AdditiveBlending }));
      disc.position.y = 0.07; g.add(disc);
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(d.r || 9, d.r || 9, 22, 32, 1, true), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.1, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }));
      beam.position.y = 11; g.add(beam);
    }
    g.position.set(d.x, 0, d.z); g.rotation.y = d.h || 0;
    this.scene.add(g);
    const m = { obj: g, data: d };
    this.markers.push(m);
    return m;
  }
  removeMarker(m) { this.scene.remove(m.obj); this.markers = this.markers.filter((x) => x !== m); }
  setGuide(target) { // target: {x,z} or null -> floating arrow over the player
    if (!this.scene) return;
    if (!this.guide) {
      const g = new THREE.Group();
      const m = new THREE.MeshBasicMaterial({ color: 0x34e0ff, transparent: true, opacity: 0.95, depthTest: false });
      const cone = new THREE.Mesh(new THREE.ConeGeometry(0.7, 1.6, 4).rotateX(PI / 2), m); cone.position.z = 0.9;
      const tail = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.2, 1.2), m); tail.position.z = -0.3;
      g.add(cone, tail); g.renderOrder = 20; g.traverse((o) => (o.renderOrder = 20));
      this.scene.add(g); this.guide = g;
    }
    this.guideTarget = target; this.guide.visible = !!target;
  }

  pause(v = true) { this.paused = v; if (v) { this.audio.stopEngine(); } else if (this.mode === 'race') { this.audio.startEngine(); } }

  // ------------------------------------------------------------ garage
  async showGarage(sel) {
    this.clearScene();
    this.mode = 'garage';
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b1020);
    this.scene = scene; this.renderer.toneMappingExposure = 1.05;
    this.post.look({ bloom: 0.5, threshold: 0.8, vig: 0.38, sat: 1.1, con: 1.08 }); Object.assign(this.post.params, { speed: 0, boost: 0, hit: 0 });
    const pm = new THREE.PMREMGenerator(this.renderer);
    const env = new THREE.Scene();
    env.add(new THREE.Mesh(new THREE.BoxGeometry(60, 30, 60), new THREE.MeshBasicMaterial({ color: 0x10162a, side: THREE.BackSide })));
    for (const [x, y, z, w, h, c] of [[-14, 12, 8, 14, 6, 0xffffff], [16, 8, -6, 10, 10, 0x9ad8ff], [0, 18, -12, 22, 3, 0xffd9a0], [0, 9, 20, 18, 4, 0xff8ad0]]) {
      const p = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(2.2), side: THREE.DoubleSide }));
      p.position.set(x, y, z); p.lookAt(0, 0, 0); env.add(p);
    }
    scene.environment = pm.fromScene(env, 0.03).texture; pm.dispose();
    // platform
    const plat = new THREE.Group();
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(5.2, 5.5, 0.4, 64), new THREE.MeshStandardMaterial({ color: 0x1a2038, roughness: 0.35, metalness: 0.7 }));
    disc.position.y = -0.2; disc.receiveShadow = true;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(5.0, 0.07, 8, 96).rotateX(PI / 2), new THREE.MeshBasicMaterial({ color: 0x34e0ff }));
    ring.position.y = 0.02;
    const floor = new THREE.Mesh(new THREE.CircleGeometry(60, 48).rotateX(-PI / 2), new THREE.MeshStandardMaterial({ color: 0x0a0e1c, roughness: 0.6, metalness: 0.3 }));
    floor.position.y = -0.45;
    // studio backdrop: curved wall with a horizon glow, light bars and a lit turntable
    const wallTex = canvasTex(8, 256, (ctx, w, h) => { const g = ctx.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#05081a'); g.addColorStop(0.55, '#10204a'); g.addColorStop(0.78, '#2a5a9a'); g.addColorStop(0.86, '#6fd8ff'); g.addColorStop(0.9, '#1a2a55'); g.addColorStop(1, '#070a18'); ctx.fillStyle = g; ctx.fillRect(0, 0, w, h); });
    const wall = new THREE.Mesh(new THREE.CylinderGeometry(34, 34, 40, 48, 1, true), new THREE.MeshBasicMaterial({ map: wallTex, side: THREE.BackSide, fog: false }));
    wall.position.y = 10;
    const bars = new THREE.Group();
    for (let i = 0; i < 14; i++) { const a2 = (i / 14) * PI * 2; const b = new THREE.Mesh(new THREE.BoxGeometry(0.35, 11, 0.2), new THREE.MeshBasicMaterial({ color: new THREE.Color(i % 2 ? 0x34e0ff : 0xff4fa8).multiplyScalar(1.6) })); b.position.set(Math.sin(a2) * 27, 8, Math.cos(a2) * 27); b.lookAt(0, 8, 0); bars.add(b); }
    disc.material.color.set(0x2b3560); disc.material.roughness = 0.22;
    const spot = new THREE.SpotLight(0xffffff, 90, 40, 0.55, 0.8, 1.6); spot.position.set(0, 14, 2); spot.target.position.set(0, 0, 0); scene.add(spot, spot.target);
    plat.add(wall, bars, disc, ring, floor); scene.add(plat);
    const key = new THREE.DirectionalLight(0xfff0dd, 2.4); key.position.set(-6, 10, 7); key.castShadow = true; key.shadow.mapSize.set(1024, 1024);
    Object.assign(key.shadow.camera, { left: -7, right: 7, top: 7, bottom: -7, near: 1, far: 30 });
    const rim = new THREE.DirectionalLight(0x6ab8ff, 1.6); rim.position.set(7, 4, -8);
    scene.add(key, rim, new THREE.HemisphereLight(0x8aa8ff, 0x1a1a2a, 0.5));
    this.garage = { scene, yaw: 0.6, dragYaw: 0, vehicle: null, auto: true, sel: null, ring, dispose: () => {} };
    this.garageSet(sel);
    this.fx = null; this.race = null; this.cam.init = false;
    this.audio.stopEngine();
    this.run();
  }
  garageView(yaw) { const g = this.garage; if (!g) return; if (yaw == null) { g.auto = true; g.target = null; } else { g.auto = false; g.target = yaw; } }
  garageDrag(dx, start) { const g = this.garage; if (!g) return; if (start) { g.auto = false; g.target = null; return; } g.yaw += dx; }
  garageSet(sel) {
    const g = this.garage; if (!g) return;
    const key = [sel.vehicle, sel.color, sel.stripe, JSON.stringify(sel.look || {})].join('|');
    if (g.sel === key) return;
    g.sel = key;
    if (g.vehicle) this.scene.remove(g.vehicle.root);
    const paint = PAINT_BY_ID[sel.color] || PAINT_BY_ID.crimson;
    g.vehicle = createVehicle(sel.vehicle, { color: paint.color, accent: paint.accent, stripe: sel.stripe, number: (sel.look && sel.look.number) || sel.number || 1, look: sel.look });
    g.vehicle.root.position.y = 0.0;
    this.scene.add(g.vehicle.root);
    g.pop = 1;
  }

  // ------------------------------------------------------------ loop
  run() { if (this.running) return; this.running = true; this.last = performance.now(); this.raf = requestAnimationFrame(this.loop); }
  halt() { this.running = false; cancelAnimationFrame(this.raf); }

  loop(now) {
    if (!this.running) return;
    this.raf = requestAnimationFrame(this.loop);
    let dt = Math.min(0.1, (now - this.last) / 1000); this.last = now;
    if (!this.scene) return;
    const t = now / 1000;
    if (this.mode === 'garage') { this.updateGarage(dt, t); this.post.render(this.scene, this.camera, dt); return; }
    if (this.replay) { this.replayTick(dt, t); return; }
    if (this.paused) { this.renderFrame(0, t, 1); return; }
    this.acc += dt * this.timeScale;
    let steps = 0;
    const race = this.race;
    while (this.acc >= DT && steps < 6) {
      for (const k of race.karts) { k.px = k.x; k.pz = k.z; k.ph = k.h; }
      if (race.player && this.mode === 'race') Object.assign(race.input, this.input.poll(DT));
      race.step(DT);
      if (this.rec && this.rec.f.length < 12000 && (this.rec.n++ & 1) === 0) this.recordFrame(race);
      this.cfg.onStep?.(race, DT);
      this.handleEvents(race.drain());
      this.acc -= DT; steps++;
    }
    if (steps === 6) this.acc = 0;
    const alpha = clamp(this.acc / DT, 0, 1);
    this.renderFrame(dt, t, alpha);
    this.updateFinish(dt);
    this.snapT -= dt;
    if (this.snapT <= 0 && this.cfg.onFrame) { this.snapT = 1 / 30; this.cfg.onFrame(this.snapshot()); }
  }

  updateGarage(dt, t) {
    const g = this.garage; if (!g || !g.vehicle) return;
    if (g.auto) g.yaw += dt * 0.35;
    else if (g.target != null) { g.yaw += wrapPi(g.target - g.yaw) * Math.min(1, dt * 6); }
    g.pop = Math.max(0, (g.pop || 0) - dt * 3);
    const s = 1 + g.pop * 0.06 * Math.sin(g.pop * 9);
    g.vehicle.root.rotation.y = g.yaw; g.vehicle.root.scale.setScalar(s);
    g.vehicle.root.position.y = 0.04 + Math.sin(t * 1.5) * 0.01;
    animateVehicle(g.vehicle, { speed: 2, steer: Math.sin(t * 0.8) * 0.4, dt, boost: 0 });
    const sz = Math.max(g.vehicle.size.length, 3.4);
    this.camera.fov = 38;
    { const W = this.canvas.clientWidth || 1280, H = this.canvas.clientHeight || 720;
      if (W / H < 0.9) this.camera.setViewOffset(W, H, 0, H * 0.3, W, H); else this.camera.clearViewOffset(); }
    this.camera.updateProjectionMatrix();
    const zoom = this.canvas.clientWidth / Math.max(1, this.canvas.clientHeight) < 0.9 ? 1.65 : 1;
    this.camera.position.set(Math.sin(0.55) * sz * 2.1 * zoom, sz * 0.62 * zoom, Math.cos(0.55) * sz * 2.1 * zoom + 0.5);
    this.camera.lookAt(0, 0.85, 0);
    g.ring.material.color.setHSL((t * 0.05) % 1, 0.8, 0.6);
  }

  // ------------------------------------------------------------ rendering
  renderFrame(dt, t, alpha) {
    const race = this.race;
    const cam = this.camera;
    // kart visuals
    for (const k of race.karts) {
      let vis = this.visuals.get(k.id);
      if (!vis) vis = this.makeKartVisual(k);
      this.updateKartVisual(k, vis, dt, t, alpha);
    }
    this.updateHazards(race, t);
    this.updateMarkers(t);
    this.updateCamera(dt, t, alpha);
    this.world.update(dt, t, cam, this.focusPos());
    if (this.weather) { const fk0 = this.focusKart(); this.weather.update(dt, t, this.focusPos(), Math.abs(fk0.speed), fk0.h, { fog: this.scene.fog, sun: this.world.sun, hemi: this.world.hemi }); }
    this.fx.update(dt);
    // gate countdown lights
    if (this.mode === 'race' && race.state === 'countdown') { const n = Math.ceil(-race.time); this.world.gate.setLights(clamp(4 - n, 0, 3)); }
    else if (this.mode === 'race' && race.time < 1.6 && race.time >= 0) this.world.gate.setLights(4);
    else if (this.mode === 'race' && race.time >= 1.6) this.world.gate.setLights(0);
    // engine audio
    const p = race.player;
    if (p && this.mode === 'race') {
      const sr = clamp(Math.abs(p.speed) / p.P.vmax, 0, 1.4);
      const brakeIn = race.input?.brake || 0;
      this.audio.updateEngine(sr, p.prev.rawThr > 0 ? 1 : 0, p.boostT > 0, p.driftState === 2, p.surface === 'off',
        { rpm: p.rpm, gear: p.gear, slip: Math.abs(p.slip), surface: p.surface, zone: p.zone, brake: brakeIn });
      // nearby rivals: engine voices with doppler-ish closing speed and stereo pan
      const fwx = Math.sin(this.cam.yaw), fwz = Math.cos(this.cam.yaw), rgx = -fwz, rgz = fwx;
      const near = [];
      for (const o of race.karts) {
        if (o === p) continue;
        const dx = o.x - p.x, dz = o.z - p.z, d = Math.hypot(dx, dz); if (d > 70) continue;
        const rel = ((p.vx - o.vx) * dx + (p.vz - o.vz) * dz) / Math.max(d, 0.5);
        near.push({ dist: d, rel, rpm: o.rpm, pan: clamp((dx * rgx + dz * rgz) / Math.max(d, 6), -1, 1) });
      }
      near.sort((a, b) => a.dist - b.dist);
      this.audio.updateOthers(near.slice(0, 3));
      this.audio.setMusicIntensity(race.state === 'countdown' ? 0.3 : clamp(0.45 + sr * 0.35 + (p.boostT > 0 ? 0.15 : 0) + (race.laps > 1 && p.lapsDone === race.laps - 1 ? 0.2 : 0), 0, 1));
    }
    const fk = this.focusKart(), sr2 = clamp(Math.abs(fk.speed) / fk.P.vmax, 0, 1.4);
    this.post.params.speed = clamp((sr2 - 0.5) / 0.7, 0, 1) * 0.75 + (fk.boostT > 0 ? 0.35 : 0);
    this.post.params.boost = fk.boostT > 0 ? clamp(fk.boostT * 1.5, 0, 1) : 0;
    this.post.params.hit = clamp(this.cam.shake - 0.9, 0, 1);
    this.post.render(this.scene, cam, dt);
  }

  focusPos() {
    const race = this.race; const k = this.focusKart();
    const v = this.visuals.get(k.id);
    return v ? v.v.root.position : this.tmpV.set(k.x, 0, k.z);
  }
  focusKart() { const race = this.race; return race.player || race.order?.[this.demo?.target ?? 0] || race.karts[0]; }

  updateKartVisual(k, vis, dt, t, alpha) {
    const v = vis.v, root = v.root;
    const x = lerp(k.px, k.x, alpha), z = lerp(k.pz, k.z, alpha), h = k.ph + wrapPi(k.h - k.ph) * alpha;
    const speedRatio = clamp(Math.abs(k.speed) / k.P.vmax, 0, 1.3);
    const drifting = k.driftState === 2;
    // body attitude
    const slideYaw = 0; // the real slip angle already shows in the heading
    vis.slide = lerp(vis.slide ?? 0, slideYaw, damp(12, dt || 0.016));
    // suspension: underdamped springs driven by real lateral / longitudinal acceleration
    const D = Math.min(dt || 0.016, 0.03), spd = k.speed;
    const lonA = clamp(k.aLon || 0, -45, 45);
    vis.lonA = lerp(vis.lonA ?? 0, lonA, damp(14, D));
    const rollT = clamp(k.yaw * spd * 0.0046, -0.13, 0.13) + (drifting ? k.driftDir * 0.015 : 0);
    const pitchT = clamp(-vis.lonA * 0.0019, -0.075, 0.075) + (k.boostT > 0 ? -0.03 : 0);
    const W = 17, Z = 0.34;
    vis.rollV = (vis.rollV ?? 0) + ((rollT - vis.tilt) * W * W - 2 * Z * W * (vis.rollV ?? 0)) * D; vis.tilt += vis.rollV * D;
    vis.pitchV = (vis.pitchV ?? 0) + ((pitchT - vis.pitch) * W * W - 2 * Z * W * (vis.pitchV ?? 0)) * D; vis.pitch += vis.pitchV * D;
    if (!Number.isFinite(vis.tilt) || !Number.isFinite(vis.pitch)) { vis.tilt = vis.pitch = vis.rollV = vis.pitchV = 0; }
    const accel = 0;
    let hop = 0;
    if (k.driftState === 1 && k.hopT > 0) hop = Math.sin((1 - k.hopT / 0.16) * PI) * 0.5;
    if (k.spinT > 0) { hop = Math.sin(Math.min(1, (1.0 - k.spinT) * 2.2) * PI) * 1.1 * clamp(k.spinT, 0, 1); }
    const bump = Math.sin(t * 38 + k.slot) * 0.012 * speedRatio * (k.surface === 'off' ? 3 : 1);
    root.position.set(x, hop + bump + k.y, z);
    root.rotation.set(0, h, 0);
    v.body.rotation.set(vis.pitch + (k.air ? k.flipP : 0), vis.slide + (k.spinT > 0 ? k.spinAng : 0), vis.tilt + (k.air ? k.flipR : 0));
    const hoodHide = k.isPlayer && this.mode === 'race' && CAM_MODES[this.camMode ?? 0].hood && !this.input.state.look && !k.finished;
    const inCockpit = k.isPlayer && this.mode === 'race' && CAM_MODES[this.camMode ?? 0].cockpit && !this.input.state.look && !k.finished;
    v.head.visible = !inCockpit;
    if (k.out) { root.visible = false; return; }
    root.visible = hoodHide ? false : k.invulnT > 0 && k.shieldT <= 0 && k.spinT <= 0 ? Math.floor(t * 14) % 2 === 0 : true;
    animateVehicle(v, { speed: k.speed, steer: k.steer, dt: dt || 0.016, boost: k.boostT > 0 ? clamp(k.boostT * 1.4, 0, 1) : 0, lookBack: k.isPlayer && this.input.state.look });
    if (v.glow) { const gl = v.glow; gl.mesh.position.y = 0.05; const pulse = 0.78 + 0.22 * Math.sin(t * 3 + k.slot); gl.mat.opacity = pulse * (k.air ? 0.45 : 1); if (gl.rainbow) gl.mat.color.setHSL((t * 0.25 + k.slot * 0.13) % 1, 1, 0.55); }
    v.shield.visible = k.shieldT > 0;
    if (v.shield.visible) { v.shield.scale.setScalar(1 + Math.sin(t * 8) * 0.03); v.shield.material.opacity = k.shieldT < 2 && Math.floor(t * 8) % 2 ? 0.08 : 0.24; }
    // item overhead marker (AI only: small spinning icon for readability)
    if (dt > 0) this.emitKartFx(k, vis, dt, t, x, z, h, speedRatio);
  }

  emitKartFx(k, vis, dt, t, x, z, h, speedRatio) {
    const fx = this.fx, cam = this.camera.position;
    const near = (x - cam.x) ** 2 + (z - cam.z) ** 2 < 70 * 70;
    const fxs = Math.sin(h), fzs = Math.cos(h);
    const rx = -fzs, rz = fxs; // right vector
    const theme = this.track.theme, dustCol = SURFACE_FX[theme].dust;
    const rearX = x - fxs * 1.1, rearZ = z - fzs * 1.1;
    const drifting = k.driftState === 2;
    const skidding = drifting || (Math.abs(k.slip) > 3.2 && speedRatio > 0.35) || (k.spinT > 0);
    if (near || k.isPlayer) {
      for (const s of [-1, 1]) {
        const wx = rearX + rx * s * 0.85, wz = rearZ + rz * s * 0.85;
        const key = k.id + s;
        if (skidding && k.surface !== 'off') fx.skid.segment(key, wx, wz, fxs, fzs, 0.42, 0.5); else fx.skid.breakLine(key);
        if (skidding && Math.random() < dt * 40 && k.surface !== 'off') fx.tireSmoke(wx, wz, k.vx, k.vz, k.zone === 'ice' ? '#e6f2ff' : '#d8dce6', 0.9);
        if (drifting && k.driftTier > 0 && Math.random() < dt * 60) fx.spark(wx, 0.3, wz, -fxs * 2 + rx * s * 3, -fzs * 2 + rz * s * 3, ['#7dd3ff', '#ffb02e', '#d27dff'][k.driftTier - 1]);
        if (k.surface === 'off' && speedRatio > 0.15 && Math.random() < dt * 55) fx.dust(wx, wz, k.vx, k.vz, dustCol, 1);
        if (k.zone === 'sand' && speedRatio > 0.2 && Math.random() < dt * 50) fx.dust(wx, wz, k.vx, k.vz, '#e8c585', 1.2);
        if (k.zone === 'wet' && speedRatio > 0.25 && Math.random() < dt * 40) fx.tireSmoke(wx, wz, k.vx * 0.4, k.vz * 0.4, '#9fc4ff', 0.7);
        if (k.zone === 'ice' && speedRatio > 0.25 && Math.random() < dt * 30) fx.spark(wx, 0.2, wz, rx * s * 1.5, rz * s * 1.5, '#cfeaff');
      }
    }
    if (k.boostT > 0 && (near || k.isPlayer)) {
      const ex = x - fxs * 1.7, ez = z - fzs * 1.7;
      for (const s of [-1, 1]) if (Math.random() < dt * 70) fx.boostFlame(ex + rx * s * 0.28, 0.72, ez + rz * s * 0.28, fxs, fzs, k.speed);
    }
    if (k.spinT > 0 && Math.random() < dt * 30) fx.tireSmoke(x, z, 0, 0, '#cfd3dc', 1.2);
  }

  updateHazards(race, t) {
    const seen = new Set();
    for (const h of race.hazards) {
      seen.add(h.id);
      let m = this.hazardMeshes.get(h.id);
      if (!m) {
        m = new THREE.Group();
        if (h.type === 'oil') {
          const mesh = new THREE.Mesh(new THREE.CircleGeometry(h.r, 28).rotateX(-PI / 2), new THREE.MeshStandardMaterial({ color: 0x1a0f2e, roughness: 0.03, metalness: 0.85, emissive: 0x3a1a6a, emissiveIntensity: 0.35, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 }));
          mesh.position.y = 0.05; m.add(mesh);
          const sheen = new THREE.Mesh(new THREE.RingGeometry(h.r * 0.35, h.r * 0.8, 28).rotateX(-PI / 2), new THREE.MeshBasicMaterial({ color: 0x9a6aff, transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false })); sheen.position.y = 0.06; m.add(sheen); m.userData.sheen = sheen;
        } else {
          const body = new THREE.Mesh(new THREE.SphereGeometry(0.75, 16, 12), new THREE.MeshStandardMaterial({ color: 0x2a2d38, roughness: 0.4, metalness: 0.8 })); body.position.y = 0.85; m.add(body);
          for (let i = 0; i < 12; i++) { const a = (i / 12) * PI * 2; const s = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.5, 6), new THREE.MeshStandardMaterial({ color: 0x9aa3b4, metalness: 0.9, roughness: 0.3 })); s.position.set(Math.cos(a) * 0.78, 0.85, Math.sin(a) * 0.78); s.rotation.z = -Math.cos(a) * PI / 2; s.rotation.x = Math.sin(a) * PI / 2; m.add(s); }
          const led = new THREE.Mesh(new THREE.SphereGeometry(0.2, 10, 8), new THREE.MeshBasicMaterial({ color: 0xff2a2a })); led.position.y = 1.5; m.add(led); m.userData.led = led;
          const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex('#ff4040', 64), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true })); halo.scale.setScalar(3.2); halo.position.y = 1.5; m.add(halo); m.userData.halo = halo;
        }
        m.position.set(h.x, 0, h.z); this.scene.add(m); this.hazardMeshes.set(h.id, m);
      }
      if (m.userData.led) { const on = h.age < h.arm ? Math.floor(t * 14) % 2 : Math.floor(t * 3) % 2; m.userData.led.material.color.setHex(on ? 0xff2a2a : 0x551010); m.userData.halo.visible = !!on; }
      if (m.userData.sheen) m.userData.sheen.rotation.y = t * 0.6;
    }
    for (const [id, m] of this.hazardMeshes) if (!seen.has(id)) { this.scene.remove(m); this.hazardMeshes.delete(id); }
    // projectiles
    const pseen = new Set();
    for (const p of race.projectiles) {
      pseen.add(p.id);
      let m = this.projMeshes.get(p.id);
      if (!m) {
        m = new THREE.Group();
        const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.35, 0.9, 6, 12).rotateX(PI / 2), new THREE.MeshStandardMaterial({ color: 0x2ee6c8, emissive: 0x16a090, emissiveIntensity: 1.2, roughness: 0.3, metalness: 0.4 })); body.position.y = 0.9;
        const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex('#2ee6c8', 64), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true })); halo.scale.setScalar(4); halo.position.y = 0.9;
        m.add(body, halo); this.scene.add(m); this.projMeshes.set(p.id, m);
      }
      m.position.set(p.x, 0, p.z); m.rotation.y = p.h;
      if (Math.random() < 0.7) this.fx.add.emit([p.x, 0.9, p.z], [Math.random() - 0.5, 0.5, Math.random() - 0.5], 0.4, 0.9, 0.1, this.fx.rgba('#46ffe0', 0.9), this.fx.rgba('#1a8cff', 0), 0, 1);
    }
    for (const [id, m] of this.projMeshes) if (!pseen.has(id)) { this.scene.remove(m); this.projMeshes.delete(id); }
  }

  updateMarkers(t) {
    for (const m of this.markers) {
      const s = 1 + Math.sin(t * 4 + m.data.x) * 0.04; m.obj.scale.set(s, s, s);
      m.obj.visible = m.data.visible !== false;
      if (m.data.done) m.obj.scale.setScalar(0.001);
    }
    if (this.guide && this.guide.visible && this.race.player) {
      const p = this.race.player, tg = this.guideTarget;
      const v = this.visuals.get(p.id);
      if (v && tg) {
        this.guide.position.set(v.v.root.position.x, 4.2 + Math.sin(t * 5) * 0.2, v.v.root.position.z);
        this.guide.rotation.y = Math.atan2(tg.x - p.x, tg.z - p.z);
      }
    }
  }

  cycleCamera() {
    this.camMode = ((this.camMode ?? 0) + 1) % CAM_MODES.length;
    this.audio.setCabinMode?.(CAM_MODES[this.camMode].hood || CAM_MODES[this.camMode].cockpit ? 'hood' : 'chase');
    this.cam.init = false; this.cam.camKick = 0;
    try { this.settings.camera = this.camMode; } catch {}
    return CAM_MODES[this.camMode].name;
  }
  setCameraMode(m) { this.camMode = clamp(m | 0, 0, CAM_MODES.length - 1); this.cam.init = false; }

  // ---- instant replay: 30 Hz recording of every kart's pose/dynamics, played back through the normal visuals
  recordFrame(race) {
    const F = REPLAY_FIELDS, n = F.length, a = new Float32Array(race.karts.length * n);
    race.karts.forEach((k, i) => { for (let j = 0; j < n; j++) { const v = k[F[j]]; a[i * n + j] = v === true ? 1 : v === false || v == null ? 0 : v; } });
    this.rec.f.push(a); this.rec.t.push(race.time);
  }
  hasReplay() { return !!(this.rec && this.rec.f.length > 60 && this.mode === 'race'); }
  startReplay() {
    if (!this.hasReplay()) return false;
    const F = REPLAY_FIELDS; this.replaySaved = this.race.karts.map((k) => F.map((f) => k[f]));
    this.replay = { t: 0, speed: 1, paused: false, cam: 0, auto: true, dur: (this.rec.f.length - 1) / 30, pick: -99, anchor: new THREE.Vector3() };
    this.audio.stopEngine(); return true;
  }
  stopReplay() {
    if (!this.replay) return; const F = REPLAY_FIELDS;
    this.race.karts.forEach((k, i) => { F.forEach((f, j) => { k[f] = this.replaySaved[i][j]; }); k.px = k.x; k.pz = k.z; k.ph = k.h; });
    this.replay = null; this.cam.init = false; this.camera.rotation.z = 0;
    if (this.camera.fov !== this.camBaseFov && this.camBaseFov) { this.camera.fov = this.camBaseFov; this.camera.updateProjectionMatrix(); }
  }
  replayTick(dt, t) {
    const r = this.replay, F = REPLAY_FIELDS, n = F.length;
    if (!r.paused) r.t = Math.min(r.dur, r.t + dt * r.speed);
    if (r.auto) { const c = Math.floor(r.t / 4.5) % 4; r.cam = c; }
    const fi = r.t * 30, a = Math.min(this.rec.f.length - 1, Math.floor(fi)), b = Math.min(this.rec.f.length - 1, a + 1), u = fi - a, A = this.rec.f[a], B = this.rec.f[b];
    this.race.karts.forEach((k, i) => {
      for (let j = 0; j < n; j++) {
        const f = F[j], va = A[i * n + j], vb = B[i * n + j];
        if (f === 'out' || f === 'air' || f === 'driftState' || f === 'driftDir') k[f] = f === 'out' || f === 'air' ? !!va : va;
        else if (f === 'h') k.h = va + wrapPi(vb - va) * u;
        else k[f] = va + (vb - va) * u;
      }
      k.px = k.x; k.pz = k.z; k.ph = k.h;
    });
    this.renderFrame(dt, t, 1);
  }
  replayCamera(dt, t) {
    const r = this.replay, cam = this.camera, k = this.focusKart(), vis = this.visuals.get(k.id); if (!vis) return;
    const kp = vis.v.root.position, fx = Math.sin(k.h), fz = Math.cos(k.h);
    this.camBaseFov = this.camBaseFov || cam.fov;
    cam.up.set(0, 1, 0); let fov = 52;
    if (r.cam === 1) { // trackside: hold a spot ahead & to the side, re-pick every few seconds
      if (r.t - r.pick > 4.4 || r.t < r.pick) { r.pick = r.t; r.anchor.set(kp.x + fx * 34 + fz * 13, 1.9, kp.z + fz * 34 - fx * 13); }
      cam.position.lerp(r.anchor, 1 - Math.exp(-dt * 12)); cam.lookAt(kp.x, kp.y + 0.7, kp.z);
      fov = 28 + Math.min(20, cam.position.distanceTo(kp) * 0.25);
    } else if (r.cam === 2) { // orbit
      const ang = t * 0.7; cam.position.set(kp.x + Math.sin(ang) * 7.5, kp.y + 2.4, kp.z + Math.cos(ang) * 7.5); cam.lookAt(kp.x, kp.y + 0.7, kp.z); fov = 55;
    } else { // helicopter
      cam.position.set(kp.x - fx * 12, kp.y + 22, kp.z - fz * 12); cam.lookAt(kp.x + fx * 4, kp.y, kp.z + fz * 4); fov = 58;
    }
    if (Math.abs(cam.fov - fov) > 0.05) { cam.fov += (fov - cam.fov) * Math.min(1, dt * 6 + 0.001); cam.updateProjectionMatrix(); }
  }

  // ---- photo mode (free orbit around the focused car while paused)
  startPhoto() { const k = this.focusKart(); this.photo = { yaw: k.h + Math.PI + 0.5, pitch: 0.22, dist: 7.5, fov: 48, h: 0, roll: 0 }; this.photoFilter('none'); }
  stopPhoto() { this.photo = null; this.cam.init = false; this.camera.rotation.z = 0; if (this.track) this.post.look(POST_LOOK[this.track.theme] || POST_LOOK.stadium); }
  photoFilter(name) {
    const b = POST_LOOK[this.track?.theme] || POST_LOOK.stadium;
    const f = { none: {}, vivid: { sat: 1.5, con: 1.12, bloom: b.bloom * 1.2 }, noir: { sat: 0.03, con: 1.25, vig: 0.55 }, vintage: { sat: 0.78, con: 1.04, vig: 0.55, tint: [1.12, 1.0, 0.82] }, dream: { bloom: 0.9, threshold: 0.7, sat: 1.2, tint: [1.04, 0.98, 1.1] } }[name] || {};
    this.post.look({ ...b, ...f });
  }
  photoCamera() {
    const ph = this.photo, cam = this.camera, k = this.focusKart(), vis = this.visuals.get(k.id); if (!vis) return;
    const kp = vis.v.root.position, cp = Math.cos(ph.pitch);
    const tx = kp.x, ty = kp.y + 0.7 + ph.h, tz = kp.z;
    cam.position.set(tx + Math.sin(ph.yaw) * cp * ph.dist, ty + Math.sin(ph.pitch) * ph.dist, tz + Math.cos(ph.yaw) * cp * ph.dist);
    cam.position.y = Math.max(cam.position.y, 0.25);
    cam.up.set(0, 1, 0); cam.lookAt(tx, ty, tz); cam.rotateZ(ph.roll);
    if (cam.fov !== ph.fov) { cam.fov = ph.fov; cam.updateProjectionMatrix(); }
  }
  updateCamera(dt, t, alpha) {
    if (this.photo) return this.photoCamera();
    if (this.replay && this.replay.cam !== 0) return this.replayCamera(dt, t);
    const cam = this.camera, c = this.cam, race = this.race;
    { const o = this.orbit; if (!o.drag) { const k2 = 1 - Math.exp(-(dt || 0.016) * 4.5); o.yaw -= o.yaw * k2; o.pitch -= o.pitch * k2; } }
    const k = this.focusKart();
    const vis = this.visuals.get(k.id); if (!vis) return;
    const kp = vis.v.root.position;
    if (this.mode === 'demo') return this.demoCamera(dt, t, k, kp, k.ph + wrapPi(k.h - k.ph) * alpha);
    const D = dt || 0.016;
    const M = CAM_MODES[this.camMode ?? 0];
    const speedRatio = clamp(Math.abs(k.speed) / k.P.vmax, 0, 1.3);
    const kh = k.ph + wrapPi(k.h - k.ph) * alpha;
    const look = this.input.state.look && this.mode === 'race' && race.player;
    const boosting = k.boostT > 0;
    const fwdX = Math.sin(kh), fwdZ = Math.cos(kh);
    // body-frame accelerations for camera feel (smoothed)
    const spd = k.speed, dv = (spd - (c.lastSpd ?? spd)) / D; c.lastSpd = spd;
    c.accel = lerp(c.accel ?? 0, clamp(dv, -40, 40), damp(5, D));
    c.lat = lerp(c.lat ?? 0, clamp(k.slip * 0.1 + k.steer * speedRatio * 0.9, -1.5, 1.5), damp(6, D));
    c.kick = lerp(c.kick ?? 0, boosting ? 1 : 0, damp(boosting ? 7 : 2.4, D));

    // ---- cockpit: eyes at the driver's head, the whole vehicle (body, wheel, mirrors) stays visible and rotates with flips
    const cockpitOn = M.cockpit && !look && !(race.player && race.player.finished);
    if (cockpitOn) {
      const v = vis.v; v.root.updateMatrixWorld(true);
      const eye = v.body.localToWorld(this.tmpV.copy(v.headBase).add(new THREE.Vector3(0, 0.16, -0.03)));
      const q = v.body.getWorldQuaternion(this.tmpQ || (this.tmpQ = new THREE.Quaternion()));
      c.shake = Math.max(0, c.shake - D * 2.8);
      const sh = c.shake * 0.12 * (this.settings.shake ?? 1) + (k.surface === 'off' ? 0.012 * speedRatio : 0.002 * speedRatio);
      cam.position.set(eye.x + (Math.random() - 0.5) * sh, eye.y + (Math.random() - 0.5) * sh, eye.z + (Math.random() - 0.5) * sh);
      cam.quaternion.copy(q).multiply(this.tmpQ2 || (this.tmpQ2 = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, PI, 0))));
      const o = this.orbit; cam.rotateY(-o.yaw * 0.9); cam.rotateX(o.pitch * 0.8);
      cam.rotateZ(-c.lat * 0.02 * (this.settings.shake ?? 1));
      const f = M.fov + speedRatio * 14 + c.kick * 10; c.fov += (f - c.fov) * damp(4, D); c.init = true;
      this.applyFov(c.fov, 0.05);
      return;
    }

    // ---- hood / bumper camera
    if (M.hood && !look && !(race.player && race.player.finished)) {
      const hp = this.tmpV.set(kp.x + fwdX * M.fwd, M.h + kp.y * 0.5, kp.z + fwdZ * M.fwd);
      const lean = c.lat * 0.04;
      const targetYaw = kh + k.steer * -0.05 * speedRatio;
      c.yaw = c.init ? c.yaw + wrapPi(targetYaw - c.yaw) * damp(16, D) : targetYaw;
      const bob = Math.sin(t * 31) * 0.006 * speedRatio * (k.surface === 'off' ? 3.5 : 1) + c.accel * -0.0006;
      c.shake = Math.max(0, c.shake - D * 2.8);
      const sh = c.shake * 0.3 * (this.settings.shake ?? 1);
      cam.position.set(hp.x + (Math.random() - 0.5) * sh, hp.y + bob + (Math.random() - 0.5) * sh * 0.6, hp.z + (Math.random() - 0.5) * sh);
      const oy = c.yaw + this.orbit.yaw;
      c.look.set(cam.position.x + Math.sin(oy) * 30, 0.9 + kp.y * 0.5 + c.accel * -0.004 + this.orbit.pitch * 25, cam.position.z + Math.cos(oy) * 30);
      cam.up.set(0, 1, 0); cam.lookAt(c.look); cam.rotateZ(-lean * 1.2 - (k.driftState === 2 ? -k.driftDir * 0.03 : 0));
      const f = M.fov + speedRatio * 12 + c.kick * 9; c.fov += (f - c.fov) * damp(4, D); c.init = true;
      this.applyFov(c.fov, 0.08);
      return;
    }

    // ---- chase cameras
    let targetYaw = kh;
    if (k.speed > 6) { const vh = Math.atan2(k.vx, k.vz); targetYaw = kh + wrapPi(vh - kh) * (k.driftState === 2 ? 0.4 : 0.15); }
    if (k.driftState === 2) targetYaw -= k.driftDir * 0.05;
    const ease = speedRatio * speedRatio * (3 - 2 * Math.min(1, speedRatio));
    let dist = M.dist + ease * 1.5 + c.kick * 1.1 - (c.accel < -8 ? 0.5 : 0), height = M.height - ease * 0.55 + (c.accel < -8 ? 0.15 : 0), lookAhead = M.look;
    let fov = M.fov + ease * 13 + c.kick * 8 + (k.driftState === 2 ? 2 : 0);
    if (!c.init) { c.yaw = kh; c.pos.set(kp.x - fwdX * dist, height, kp.z - fwdZ * dist); c.fov = fov; c.init = true; c.roll = 0; }
    c.yaw += wrapPi(targetYaw - c.yaw) * damp(look ? 14 : 9, D);
    let yawView = c.yaw + this.orbit.yaw, extra = 0;
    if (this.mode === 'race' && race.state === 'countdown') {
      const u = clamp(-race.time / COUNTDOWN, 0, 1), e = smoothstep(0, 1, u);
      extra = e * 2.6; dist *= 1 - 0.42 * e; height = lerp(height, 1.9, e);
    }
    if (race.player && race.player.finished) { c.orbit += D * 0.5; extra = Math.sin(c.orbit) * 1.1 + 0.6; dist = 11; height = 3.4; fov = 56; }
    if (look) yawView += PI;
    const d = look ? 6.5 : dist;
    const tx = kp.x - Math.sin(yawView + extra) * d, tz = kp.z - Math.cos(yawView + extra) * d;
    const ty = height + kp.y * 0.5 + this.orbit.pitch * 9 + (M.name === 'Overhead' ? 0 : 0);
    const rate = c.skip ? 99 : 16;
    c.pos.x += (tx - c.pos.x) * damp(rate, D); c.pos.z += (tz - c.pos.z) * damp(rate, D); c.pos.y += (ty - c.pos.y) * damp(6, D);
    // never let the lag arm get closer than 70% of the target distance (stops the car swallowing the camera)
    { const dx = c.pos.x - kp.x, dz = c.pos.z - kp.z, hd = Math.hypot(dx, dz), mn = d * 0.7; if (hd < mn && hd > 1e-3) { c.pos.x = kp.x + dx / hd * mn; c.pos.z = kp.z + dz / hd * mn; } }
    c.fov += (fov - c.fov) * damp(3.5, D);
    c.shake = Math.max(0, c.shake - D * 2.8);
    const rough = speedRatio * (k.surface === 'off' ? 0.05 : 0.008) + (boosting ? 0.02 : 0);
    const sh = c.shake * (0.35 + (boosting ? 0.1 : 0)) * (this.settings.shake ?? 1) + rough * (this.settings.shake ?? 1);
    cam.position.set(c.pos.x + (Math.random() - 0.5) * sh, c.pos.y + (Math.random() - 0.5) * sh * 0.6, c.pos.z + (Math.random() - 0.5) * sh);
    cam.position.y = Math.max(cam.position.y, 1.2);
    const la = lookAhead * 0.3, lx = kp.x + Math.sin(yawView) * (look ? -la : la), lz = kp.z + Math.cos(yawView) * (look ? -la : la);
    c.look.set(lx, M.lookY + kp.y * 0.5 - c.accel * 0.006, lz);
    cam.up.set(0, 1, 0); cam.lookAt(c.look);
    c.roll = lerp(c.roll ?? 0, -c.lat * 0.02 * (this.settings.shake ?? 1), damp(5, D));
    cam.rotateZ(c.roll);
    this.applyFov(c.fov, 0.3);
  }
  applyFov(f, near) {
    const cam = this.camera;
    if (Math.abs(cam.fov - f) > 0.01 || cam.near !== near) { cam.fov = f; cam.near = near; cam.updateProjectionMatrix(); this.fx.setScale(this.canvas.height, f); }
  }

  demoCamera(dt, t, k, kp, kh) {
    const cam = this.camera, c = this.cam, d = this.demo;
    d.t += dt;
    if (d.t > 9) { d.t = 0; d.camKind = (d.camKind + 1) % 3; d.target = (d.target + 1) % this.race.karts.length; c.init = false; }
    const fx = Math.sin(kh), fz = Math.cos(kh);
    let pos, look;
    if (d.camKind === 0) { pos = [kp.x - fx * 12, 4.5, kp.z - fz * 12]; look = [kp.x + fx * 6, 1.3, kp.z + fz * 6]; }
    else if (d.camKind === 1) { const rx = -fz, rz = fx; pos = [kp.x + fx * 16 + rx * 9, 2.2, kp.z + fz * 16 + rz * 9]; look = [kp.x, 1.2, kp.z]; }
    else { const a = d.t * 0.5; pos = [kp.x + Math.cos(a) * 20, 8 + Math.sin(d.t * 0.3) * 2, kp.z + Math.sin(a) * 20]; look = [kp.x, 1.2, kp.z]; }
    if (!c.init) { c.pos.set(...pos); c.look.set(...look); c.init = true; }
    c.pos.x += (pos[0] - c.pos.x) * damp(3, dt || 0.016); c.pos.y += (pos[1] - c.pos.y) * damp(3, dt || 0.016); c.pos.z += (pos[2] - c.pos.z) * damp(3, dt || 0.016);
    c.look.x += (look[0] - c.look.x) * damp(5, dt || 0.016); c.look.y += (look[1] - c.look.y) * damp(5, dt || 0.016); c.look.z += (look[2] - c.look.z) * damp(5, dt || 0.016);
    cam.position.copy(c.pos); cam.lookAt(c.look);
    const fov = 52; if (cam.fov !== fov) { cam.fov = fov; cam.updateProjectionMatrix(); this.fx.setScale(this.canvas.height, fov); }
  }

  // ------------------------------------------------------------ events
  handleEvents(events) {
    const race = this.race, a = this.audio, player = race.player, pid = player?.id;
    for (const e of events) {
      const mine = e.id === pid;
      const k = e.id ? race.kartById(e.id) : null;
      switch (e.type) {
        case 'count': a.sfx('count', { n: e.n }); break;
        case 'go': a.sfx('go'); break;
        case 'rocket': if (mine) a.sfx('rocket'); break;
        case 'boost': if (mine) { this.input.rumble(0.2, 0.7, 260); a.sfx('boost'); this.cam.shake = Math.max(this.cam.shake, 0.5); } break;
        case 'pad': if (mine) { this.input.rumble(0.3, 0.8, 300); a.sfx('boost'); this.cam.shake = Math.max(this.cam.shake, 0.6); } break;
        case 'hop': if (mine) a.sfx('hop'); break;
        case 'drift-tier': if (mine) { this.input.rumble(0.1, 0.5, 120); a.sfx('tier', { tier: e.tier }); } break;
        case 'drift-boost': if (mine) this.cam.shake = Math.max(this.cam.shake, 0.4); break;
        case 'box': if (k) { this.fx.burst(e.x, 1.5, e.z, '#ffe08a', 16); if (mine) a.sfx('box'); } break;
        case 'item-got': if (mine) a.sfx('item-got'); break;
        case 'item-use': if (mine) a.sfx('item-use', { item: e.item }); break;
        case 'hit': if (k) { if (mine) { this.input.rumble(1, 0.8, 480); a.sfx('hit'); this.cam.shake = 1.4; } this.fx.burst(k.x, 0.8, k.z, e.kind === 'oil' ? '#b58aff' : '#ffb02e', 22); } break;
        case 'wall': if (mine) { this.input.rumble(clamp(e.power / 10, 0.3, 1), 0.4, 200); a.sfx('wall', { power: e.power }); this.cam.shake = Math.max(this.cam.shake, clamp(e.power / 12, 0.3, 1.1)); } if (k) for (let i = 0; i < 8; i++) this.fx.spark(k.x, 0.6, k.z, (Math.random() - 0.5) * 8, (Math.random() - 0.5) * 8, '#ffd27a'); break;
        case 'bump': { const near = player && Math.hypot(player.x - e.x, player.z - e.z) < 30; if (near) { a.sfx('bump'); if (e.a === pid || e.b === pid) this.input.rumble(clamp(e.power / 12, 0.2, 0.8), 0.5, 160); } for (let i = 0; i < 6; i++) this.fx.spark(e.x, 0.7, e.z, (Math.random() - 0.5) * 6, (Math.random() - 0.5) * 6, '#fff0b0'); break; }
        case 'explosion': this.fx.explosion(e.x, e.z); a.sfx('explosion'); if (player && Math.hypot(player.x - e.x, player.z - e.z) < 25) this.cam.shake = 1.5; break;
        case 'projectile-hit': this.fx.burst(e.x, 1, e.z, '#46ffe0', 24); break;
        case 'shield': if (mine) a.sfx('shield'); break;
        case 'pulse': this.fx.burst(e.x, 0.8, e.z, '#7df9ff', 50); this.fx.burst(e.x, 0.4, e.z, '#ffffff', 24); if (this.focusKart().id === e.id || Math.hypot(this.focusKart().x - e.x, this.focusKart().z - e.z) < 32) this.cam.shake = Math.max(this.cam.shake, 0.6); break;
        case 'shield-pop': if (mine) a.sfx('pop'); if (k) this.fx.burst(k.x, 1, k.z, '#6ab8ff', 24); break;
        case 'lap': if (mine) a.sfx(e.lap === race.laps - 1 ? 'final-lap' : 'lap'); break;
        case 'shift': if (mine && e.dir > 0) a.sfx('shift'); break;
        case 'perfect-shift': if (mine) { a.sfx('tier', { tier: 2 }); } break;
        case 'jump': if (mine) { a.sfx('hop'); this.cam.shake = Math.max(this.cam.shake, 0.3); } if (k) { this.fx.burst(k.x, 0.3, k.z, '#d8dce6', 8); } break;
        case 'land': if (mine) { this.input.rumble(clamp(e.power / 10, 0.2, 0.9), 0.3, 220); a.sfx('wall', { power: Math.min(8, e.power) }); this.cam.shake = Math.max(this.cam.shake, clamp(e.power / 14, 0.2, 0.8)); } if (k) this.fx.burst(k.x, 0.2, k.z, '#e8e8f0', 10); break;
        case 'flip': if (mine) { a.sfx('boost'); this.cam.shake = Math.max(this.cam.shake, 0.7); } if (k) this.fx.burst(k.x, 0.4, k.z, '#7dd3ff', 18); break;
        case 'crash-land': if (mine) { this.input.rumble(1, 0.6, 420); a.sfx('hit'); this.cam.shake = 1.2; } if (k) this.fx.burst(k.x, 0.4, k.z, '#ffb02e', 16); break;
        case 'finish': if (mine) a.sfx('finish'); break;
        case 'elim': a.sfx(mine ? 'hit' : 'wall', { power: 6 }); this.fx.burst(e.x, 0.6, e.z, '#ff4fa8', 22); if (mine) this.cam.shake = 1.0; break;
        case 'slingshot': if (mine) { a.sfx('boost'); this.cam.shake = Math.max(this.cam.shake, 0.4); } break;
        case 'draft-full': if (mine) a.sfx('tier', { tier: 1 }); break;
        case 'respawn': if (mine) a.sfx('respawn'); break;
      }
      this.cfg.onEvent?.(e, race);
    }
  }

  // ------------------------------------------------------------ finish & results
  updateFinish(dt) {
    const race = this.race;
    if (this.mode !== 'race' || !race.player || this.resultsSent) return;
    const finished = race.player.finished || (race.cfgMaxTime && race.time > race.cfgMaxTime);
    if (finished) {
      this.finishTimer += dt;
      if (this.finishTimer > 3.6) {
        this.resultsSent = true;
        // fast-forward the rest of the field so everyone gets a real finish time
        let guard = 0;
        while (!race.karts.every((k) => k.finished) && guard++ < 60 * 220) race.step(DT);
        race.drain();
        this.cfg.onFinish?.(race.results(), race);
      }
    }
  }

  // ------------------------------------------------------------ HUD snapshot
  snapshot() {
    const race = this.race, p = race.player || race.karts[0];
    const T = race.track;
    const lap = clamp(p.lapsDone + 1, 1, race.laps);
    const info = p.item ? ITEM_INFO[p.item] : null;
    return {
      time: race.time, state: race.state, mode: this.mode,
      lap, laps: race.laps, rank: p.rank, total: race.karts.length, speed: Math.abs(p.speed), speedRatio: clamp(Math.abs(p.speed) / p.P.vmax, 0, 1.4),
      item: p.item, itemCount: p.itemCount, itemInfo: info, rolling: p.rollT > 0,
      draft: p.draft, elim: race.elim ? { left: race.elim.left || race.karts.length, in: Math.max(0, race.elim.next - race.time), out: p.out } : null, rpm: p.rpm, gear: p.gear, manual: p.manual, limiter: p.limiter, air: p.air, jump: clamp(1 - p.jumpCd / JUMP.cd, 0, 1), nitro: clamp(p.boostT / 2.2, 0, 1), team: p.team, weather: this.weather ? this.weather.kind : 'clear',
      driftTier: p.driftState === 2 ? p.driftCharge : 0, drifting: p.driftState === 2, tier: p.driftTier, boosting: p.boostT > 0, boostPow: p.boostPow,
      wrong: p.wrongT > 1.2, surface: p.surface, zone: p.zone, shield: p.shieldT, finished: p.finished,
      lapStart: p.lapStart, lapTimes: p.lapTimes, countdown: race.state === 'countdown' ? Math.ceil(-race.time) : 0,
      karts: race.karts.map((k) => ({ id: k.id, x: k.x, z: k.z, h: k.h, color: k.color, isPlayer: k.isPlayer, rank: k.rank, name: k.name, prog: k.prog, finished: k.finished, team: k.team, out: k.out })),
      order: race.order.map((k) => ({ id: k.id, name: k.name, isPlayer: k.isPlayer, color: k.color, rank: k.rank, team: k.team, lap: Math.max(1, Math.min(race.laps, k.lapsDone + 1)), finished: k.finished })),
      player: p,
    };
  }
}
