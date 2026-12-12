// Weather system: rain / storm / snow / fog.  All particles are GPU-animated (no per-frame per-particle CPU work).
//
//   const w = new Weather(scene, camera, renderer, 'high');
//   w.applyToWorld(world);                   // once after buildWorld(): wet-road hook (+ sky dimming)
//   w.onThunder = (delay) => audio.thunder(delay);
//   w.set('rain', 1);                        // 'clear'|'rain'|'storm'|'snow'|'fog', intensity 0..1, ~2.5s cross-fade
//   each frame: w.update(dt, t, car.pos, speed, heading, { fog: scene.fog, sun: world.sun, hemi: world.hemi });
//   w.grip -> grip multiplier for the physics (smoothed with the weather);  w.kind -> current target kind.
//   w.dispose() on teardown (restores fog/lights/road to their clear values).
//
// Notes: fog / sun / hemi / sky / scene.background are remembered while weather is clear and restored exactly when it ends
// (the "clear" values are re-captured every frame the weather blend is 0, so per-track values are always honoured).
// Streak brightness is deliberately modest so HDR bloom does not blow it out.  No allocations per frame.
import * as THREE from 'three';

const TIERS = {
  low:    { rain: 2200,  snowBig: 260, snowSmall: 900,  splash: 0 },
  medium: { rain: 5200,  snowBig: 480, snowSmall: 1900, splash: 0 },
  high:   { rain: 10000, snowBig: 800, snowSmall: 3200, splash: 280 },
};

// per-kind targets.  rain/snow: particle densities; dark: sky+light dimming; grey: desaturation; fogMul: fog distance multiplier
const KINDS = {
  clear: { rain: 0, snow: 0, dark: 0,    grey: 0,    fogMul: 1,    wet: 0,    wind: 0,  grip: 1,    tint: [0.5, 0.55, 0.62] },
  rain:  { rain: 0.7, snow: 0, dark: 0.3, grey: 0.5,  fogMul: 0.55, wet: 0.85, wind: 2.5, grip: 0.78, tint: [0.5, 0.55, 0.62] },
  storm: { rain: 1.0, snow: 0, dark: 0.55, grey: 0.7, fogMul: 0.38, wet: 1,    wind: 9,  grip: 0.65, tint: [0.42, 0.47, 0.56] },
  snow:  { rain: 0, snow: 1, dark: 0.12, grey: 0.55, fogMul: 0.5,  wet: 0.25, wind: 2,  grip: 0.72, tint: [0.78, 0.82, 0.9] },
  fog:   { rain: 0, snow: 0, dark: 0.18, grey: 0.7,  fogMul: 0.13, wet: 0.2,  wind: 0.5, grip: 0.95, tint: [0.7, 0.74, 0.8] },
};

// ------------------------------------------------------------------ shaders
const RAIN_VS = /* glsl */`
attribute vec3 aC;            // x: seed w, y: side(-1/1), z: end (0 head, 1 tail)
uniform vec3 uCenter, uDrift, uVel, uBox;
uniform float uLen, uWidth, uDensity, uAlpha;
uniform vec2 uRes;
varying float vA;
void main(){
  float sw = aC.x;
  vec3 b = position * uBox;
  vec3 q = mod(b + uDrift - uCenter, uBox);
  vec3 p = uCenter + q - uBox * 0.5;
  vec3 qn = q / uBox - 0.5;
  float edge = 1.0 - smoothstep(0.36, 0.5, max(max(abs(qn.x), abs(qn.z)), abs(qn.y)));
  float on = step(sw, uDensity);
  vec3 d = uVel * uLen * (0.65 + 0.7 * fract(sw * 37.0));
  float dl = length(d); if (dl > 4.0) d *= 4.0 / dl;
  vec4 ch = projectionMatrix * viewMatrix * vec4(p, 1.0);
  vec4 ct = projectionMatrix * viewMatrix * vec4(p - d, 1.0);
  vec2 a = ch.xy / max(ch.w, 0.05), c2 = ct.xy / max(ct.w, 0.05);
  vec2 dp = (c2 - a) * uRes * 0.5;
  float l = length(dp);
  vec2 dir = l > 1e-3 ? dp / l : vec2(0.0, -1.0);
  vec2 perp = vec2(-dir.y, dir.x);
  vec4 cp = mix(ch, ct, aC.z);
  float hw = uWidth * (0.7 + 0.6 * fract(sw * 91.0));
  cp.xy += perp * aC.y * hw * 2.0 / uRes * cp.w;
  gl_Position = cp;
  float near = smoothstep(0.4, 2.0, ch.w);
  vA = uAlpha * edge * on * near * (1.0 - aC.z * 0.92) * (0.5 + 0.8 * fract(sw * 53.0));
  if (ch.w < 0.1 || ct.w < 0.1) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`;
const RAIN_FS = /* glsl */`
uniform vec3 uColor; varying float vA;
void main(){ gl_FragColor = vec4(uColor, vA); }`;

const SPLASH_VS = /* glsl */`
uniform vec3 uCenter; uniform float uT, uGround, uScale, uDensity, uRange, uRate;
varying float vLife; varying float vA;
float h(vec2 s){ return fract(sin(dot(s, vec2(12.9898, 78.233))) * 43758.5453); }
void main(){
  float ph = uT * uRate + position.z * 7.0;
  float cyc = floor(ph); vLife = fract(ph);
  vec2 r = vec2(h(position.xy + cyc * 0.173), h(position.yx + cyc * 0.311 + 3.1));
  vec2 q = mod(r * uRange - uCenter.xz, uRange);
  vec2 xz = uCenter.xz + q - uRange * 0.5;
  vec2 qn = q / uRange - 0.5;
  float edge = 1.0 - smoothstep(0.3, 0.5, max(abs(qn.x), abs(qn.y)));
  vec4 mv = viewMatrix * vec4(xz.x, uGround + 0.04, xz.y, 1.0);
  gl_Position = projectionMatrix * mv;
  float dist = max(-mv.z, 0.5);
  float szw = 0.1 + 0.32 * vLife;
  gl_PointSize = clamp(szw * uScale / dist, 1.0, 48.0);
  vA = edge * step(position.z, uDensity) * (1.0 - vLife) * smoothstep(0.3, 1.2, dist);
}`;
const SPLASH_FS = /* glsl */`
uniform vec3 uColor; varying float vLife; varying float vA;
void main(){
  vec2 pc = (gl_PointCoord - 0.5) * 2.0; pc.y *= 2.4;
  float d = length(pc);
  float ring = smoothstep(0.28, 0.0, abs(d - (0.25 + 0.75 * vLife)));
  float a = ring * vA * 0.3;
  if (a < 0.01) discard;
  gl_FragColor = vec4(uColor, a);
}`;

const SNOW_VS = /* glsl */`
uniform vec3 uCenter, uDrift, uBox;
uniform float uT, uSize, uScale, uDensity, uAlpha, uTurb;
varying float vA;
void main(){
  float sw = position.x * 0.0 + fract(position.x * 12.37 + position.y * 7.13 + position.z * 3.7);
  vec3 b = position * uBox;
  vec3 q = mod(b + uDrift - uCenter, uBox);
  vec3 p = uCenter + q - uBox * 0.5;
  float ph = sw * 6.2831;
  float k = 0.6 + sw;
  p.x += sin(uT * 0.6 * k + ph) * uTurb + sin(uT * 1.7 + ph * 3.0 + p.y * 0.4) * uTurb * 0.35;
  p.z += cos(uT * 0.5 * k + ph * 1.7) * uTurb + cos(uT * 1.3 + ph * 2.0 + p.y * 0.3) * uTurb * 0.35;
  p.y += sin(uT * 0.9 + ph * 5.0) * uTurb * 0.15;
  vec3 qn = q / uBox - 0.5;
  float edge = 1.0 - smoothstep(0.36, 0.5, max(max(abs(qn.x), abs(qn.z)), abs(qn.y)));
  vec4 mv = viewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float dist = max(-mv.z, 0.2);
  float sz = uSize * (0.7 + 0.6 * fract(sw * 13.0));
  float px = sz * uScale / dist;
  gl_PointSize = clamp(px, 1.5, 38.0);
  float thin = clamp(px / 2.5, 0.35, 1.0);
  vA = uAlpha * edge * step(fract(sw * 7.7), uDensity) * smoothstep(0.25, 1.4, dist) * thin * (0.6 + 0.6 * fract(sw * 29.0));
}`;
const SNOW_FS = /* glsl */`
uniform vec3 uColor; uniform float uSoft; varying float vA;
void main(){
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float a = smoothstep(1.0, uSoft, d);
  if (a * vA < 0.005) discard;
  gl_FragColor = vec4(uColor, a * vA);
}`;

// ------------------------------------------------------------------ helpers
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const lerp = (a, b, k) => a + (b - a) * k;

function seeded(n, seed = 1) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}

/** Colour slot that is graded from a remembered clear value. */
class Slot {
  constructor() { this.ref = null; this.base = new THREE.Color(); }
  capture(c) { this.ref = c; this.base.copy(c); }
}

export class Weather {
  constructor(scene, camera, renderer, quality = 'high') {
    this.scene = scene; this.camera = camera; this.renderer = renderer;
    this.quality = TIERS[quality] ? quality : 'medium';
    const tier = TIERS[this.quality];
    this.tier = tier;
    this.onThunder = null;
    this._kind = 'clear'; this._intensity = 1;
    // smoothed state
    this.s = { rain: 0, snow: 0, dark: 0, grey: 0, fogMul: 1, wet: 0, wind: 0, grip: 1, tint: new THREE.Vector3(0.5, 0.55, 0.62) };
    this.tg = { rain: 0, snow: 0, dark: 0, grey: 0, fogMul: 1, wet: 0, wind: 0, grip: 1, tint: [0.5, 0.55, 0.62] };
    this.rate = 1.6; // 1/s, ~2.5s to settle
    this.gust = 0; this.gustT = 0;
    this.flash = 0; this.flashT = 99; this.nextStrike = 8;
    this.drift = new THREE.Vector3();
    this.snowDriftB = new THREE.Vector3(); this.snowDriftS = new THREE.Vector3();
    this._fwd = new THREE.Vector3(); this._res = new THREE.Vector2(1280, 720);
    this._vel = new THREE.Vector3(); this._ctr = new THREE.Vector3();
    this._tmpC = new THREE.Color();
    // remembered "clear" values
    this.slots = { fog: new Slot(), bg: new Slot(), top: new Slot(), mid: new Slot(), hor: new Slot(), gnd: new Slot() };
    this.base = { fogNear: 0, fogFar: 0, fogDen: 0, sun: 0, hemi: 0, fogRef: null, sunRef: null, hemiRef: null, cloud: 0, sunSize: 0, stars: 0, aurora: 0, haze: 0 };
    this.skyMat = null; this.road = null; this.shoulders = [];
    this.group = new THREE.Group(); this.group.name = 'weather'; this.group.frustumCulled = false;
    scene.add(this.group);
    this._buildRain(tier.rain);
    this._buildSnow(tier.snowBig, tier.snowSmall);
    if (tier.splash) this._buildSplash(tier.splash);
    this.active = false; this._restored = true;
  }

  // ------------------------------------------------------------ build
  _buildRain(N) {
    const rnd = seeded(N, 7);
    const pos = new Float32Array(N * 12), aC = new Float32Array(N * 12), idx = new Uint32Array(N * 6);
    for (let i = 0; i < N; i++) {
      const x = rnd(), y = rnd(), z = rnd(), w = (i + 0.5) / N; // w stratified so density threshold thins uniformly...
      const ww = w;
      for (let v = 0; v < 4; v++) {
        const o = (i * 4 + v) * 3;
        pos[o] = x; pos[o + 1] = y; pos[o + 2] = z;
        aC[o] = ww; aC[o + 1] = v & 1 ? 1 : -1; aC[o + 2] = v >> 1;
      }
      const k = i * 4, j = i * 6;
      idx[j] = k; idx[j + 1] = k + 1; idx[j + 2] = k + 2; idx[j + 3] = k + 1; idx[j + 4] = k + 3; idx[j + 5] = k + 2;
    }
    // shuffle stratified w so thresholding isn't spatially banded (positions are random already -> fine)
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aC', new THREE.BufferAttribute(aC, 3));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    this.rainBox = new THREE.Vector3(30, 20, 30);
    this.rainMat = new THREE.ShaderMaterial({
      vertexShader: RAIN_VS, fragmentShader: RAIN_FS, transparent: true, side: THREE.DoubleSide, depthWrite: false, fog: false,
      uniforms: {
        uCenter: { value: new THREE.Vector3() }, uDrift: { value: new THREE.Vector3() }, uVel: { value: new THREE.Vector3(0, -18, 0) },
        uBox: { value: this.rainBox }, uLen: { value: 0.03 }, uWidth: { value: 0.8 }, uDensity: { value: 0 }, uAlpha: { value: 0.32 },
        uRes: { value: this._res }, uColor: { value: new THREE.Color(0.62, 0.68, 0.78) },
      },
    });
    this.rain = new THREE.Mesh(g, this.rainMat); this.rain.frustumCulled = false; this.rain.renderOrder = 20; this.rain.visible = false;
    this.group.add(this.rain);
  }

  _buildSnow(nBig, nSmall) {
    this.snowBox = new THREE.Vector3(40, 24, 40);
    const mk = (N, seed, size, soft, alpha, turb) => {
      const rnd = seeded(N, seed), pos = new Float32Array(N * 3);
      for (let i = 0; i < pos.length; i++) pos[i] = rnd();
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      const m = new THREE.ShaderMaterial({
        vertexShader: SNOW_VS, fragmentShader: SNOW_FS, transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending,
        uniforms: {
          uCenter: { value: new THREE.Vector3() }, uDrift: { value: new THREE.Vector3() }, uBox: { value: this.snowBox },
          uT: { value: 0 }, uSize: { value: size }, uScale: { value: 500 }, uDensity: { value: 0 }, uAlpha: { value: alpha }, uTurb: { value: turb },
          uColor: { value: new THREE.Color(0.85, 0.9, 1.0) }, uSoft: { value: soft },
        },
      });
      const p = new THREE.Points(g, m); p.frustumCulled = false; p.renderOrder = 21; p.visible = false;
      this.group.add(p); return p;
    };
    this.snowBig = mk(nBig, 11, 0.16, 0.0, 0.42, 1.1);
    this.snowSmall = mk(nSmall, 23, 0.045, 0.35, 0.6, 0.45);
  }

  _buildSplash(N) {
    const rnd = seeded(N, 5), pos = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) { pos[i * 3] = rnd(); pos[i * 3 + 1] = rnd(); pos[i * 3 + 2] = (i + 0.5) / N; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.splashMat = new THREE.ShaderMaterial({
      vertexShader: SPLASH_VS, fragmentShader: SPLASH_FS, transparent: true, depthWrite: false, fog: false,
      uniforms: {
        uCenter: { value: new THREE.Vector3() }, uT: { value: 0 }, uGround: { value: 0 }, uScale: { value: 500 }, uDensity: { value: 0 },
        uRange: { value: 26 }, uRate: { value: 3.2 }, uColor: { value: new THREE.Color(0.7, 0.76, 0.86) },
      },
    });
    this.splash = new THREE.Points(g, this.splashMat); this.splash.frustumCulled = false; this.splash.renderOrder = 19; this.splash.visible = false;
    this.group.add(this.splash);
  }

  // ------------------------------------------------------------ API
  /** kind: 'clear'|'rain'|'storm'|'snow'|'fog'; intensity 0..1 scales the effect.  Cross-fades over ~2.5s. */
  set(kind, intensity = 1) {
    const K = KINDS[kind] || KINDS.clear;
    this._kind = KINDS[kind] ? kind : 'clear'; this._intensity = clamp01(intensity);
    const k = this._intensity, c = KINDS.clear, t = this.tg;
    for (const key of ['rain', 'snow', 'dark', 'grey', 'wet', 'wind', 'grip']) t[key] = lerp(c[key], K[key], k);
    t.fogMul = lerp(1, K.fogMul, k); t.tint = K.tint;
    if (this._kind === 'storm' || this._kind === 'clear') this.nextStrike = this.flashT + 3 + Math.random() * 4;
    if (this._kind !== 'clear' || this.s.rain + this.s.snow + this.s.dark > 0) this.active = true;
  }

  get kind() { return this._kind; }
  /** current effective grip multiplier (follows the cross-fade) */
  get grip() { return this.s.grip; }
  /** 0..1 how wet the road currently is */
  get wetness() { return this.s.wet; }

  /** Hook the world: finds the road + shoulder materials and sky material; remembers originals. */
  applyToWorld(world) {
    this.world = world;
    this.road = null; this.shoulders.length = 0;
    if (world.sky?.mesh?.material?.uniforms) {
      const u = world.sky.mesh.material.uniforms; this.skyMat = world.sky.mesh.material;
      this.base.cloud = u.uCloud.value; this.base.sunSize = u.uSunSize.value; this.base.stars = u.uStars.value; this.base.aurora = u.uAurora.value; this.base.haze = u.uHaze.value;
    }
    world.group?.traverse((o) => {
      if (!o.isMesh || !(o.material && o.material.isMeshStandardMaterial) || o.parent !== world.group) return;
      const m = o.material;
      if (m.vertexColors) { this.shoulders.push({ m, color: m.color.clone(), rough: m.roughness }); return; }
      if (!this.road && m.map && !m.polygonOffset && o.receiveShadow) {
        this.road = { m, color: m.color.clone(), rough: m.roughness, metal: m.metalness, env: m.envMapIntensity };
      }
    });
    this._applyRoad(this.s.wet);
  }

  _applyRoad(w) {
    const r = this.road;
    if (r) {
      r.m.roughness = lerp(r.rough, Math.min(r.rough, 0.36), w * 0.7);
      r.m.metalness = lerp(r.metal, Math.max(r.metal, 0.12), w);
      r.m.envMapIntensity = lerp(r.env, Math.max(r.env, 1.0) * 1.7, w);
      const d = 1 - 0.42 * w; r.m.color.setRGB(r.color.r * d, r.color.g * d, r.color.b * d);
    }
    for (const s of this.shoulders) { const d = 1 - 0.3 * w; s.m.color.setRGB(s.color.r * d, s.color.g * d, s.color.b * d); s.m.roughness = lerp(s.rough, s.rough * 0.7, w); }
  }

  // ------------------------------------------------------------ per frame
  update(dt, t, focus, speed = 0, heading = 0, info = {}) {
    dt = Math.min(Math.max(dt, 0), 0.1);
    const s = this.s, tg = this.tg;
    const k = 1 - Math.exp(-dt * this.rate);
    for (const key of ['rain', 'snow', 'dark', 'grey', 'fogMul', 'wet', 'wind', 'grip']) s[key] += (tg[key] - s[key]) * k;
    s.tint.x += (tg.tint[0] - s.tint.x) * k; s.tint.y += (tg.tint[1] - s.tint.y) * k; s.tint.z += (tg.tint[2] - s.tint.z) * k;
    const blend = Math.max(s.rain, s.snow, s.dark / 0.55, 1 - s.fogMul > 0.002 ? 1 : 0, s.wet);
    const settledClear = this._kind === 'clear' && Math.abs(s.dark) < 0.002 && s.rain < 0.002 && s.snow < 0.002 && Math.abs(1 - s.fogMul) < 0.002 && s.wet < 0.002;
    if (settledClear) { s.dark = s.grey = s.rain = s.snow = s.wet = s.wind = 0; s.fogMul = 1; s.grip = 1; }

    // gusts + lightning
    const storm = this._kind === 'storm' ? this._intensity : 0;
    this.gustT -= dt;
    if (this.gustT <= 0) { this.gustT = 1.5 + Math.random() * 3.5; this.gustTarget = (Math.random() * 2 - 1) * (0.5 + storm * 1.2) + 0.3; }
    this.gust += ((this.gustTarget || 0) - this.gust) * (1 - Math.exp(-dt * 0.8));
    this.flashT += dt;
    if (storm > 0.3 && this.flashT >= this.nextStrike) {
      this.flashT = 0; this.nextStrike = 6 + Math.random() * 9; this.strikeAmp = 0.6 + Math.random() * 0.4;
      if (this.onThunder) this.onThunder(0.25 + Math.random() * 2.6);
    }
    const ft = this.flashT;
    this.flash = ft < 0.8 ? this.strikeAmp * (Math.exp(-ft * 14) + (ft > 0.11 ? 0.8 * Math.exp(-(ft - 0.11) * 11) : 0) + (ft > 0.3 ? 0.45 * Math.exp(-(ft - 0.3) * 12) : 0)) : 0;
    const flash = Math.min(this.flash, 1.2) * (storm > 0 ? 1 : 0);

    // grading of fog / lights / sky
    const needGrade = !settledClear || !this._restored || flash > 0;
    if (needGrade) { this._grade(info, flash, blend); this._restored = settledClear; }
    else this._captureBase(info);
    if (!settledClear) { this._applyRoad(s.wet); this._roadDirty = true; } else if (this._roadDirty) { this._applyRoad(0); this._roadDirty = false; }

    // particles
    const rainOn = s.rain > 0.004, snowOn = s.snow > 0.004;
    this.rain.visible = rainOn; this.snowBig.visible = this.snowSmall.visible = snowOn;
    if (this.splash) this.splash.visible = rainOn;
    if (!rainOn && !snowOn) { this.active = !settledClear; return; }

    const cam = this.camera;
    this.renderer.getDrawingBufferSize(this._res);
    const pxScale = this._res.y * 0.5 * cam.projectionMatrix.elements[5]; // px per (world unit at distance 1)
    cam.getWorldDirection(this._fwd);
    const hx = Math.sin(heading), hz = Math.cos(heading);
    const windX = (s.wind * (1 + this.gust * (storm ? 0.9 : 0.4))) , windZ = s.wind * 0.35 * this.gust;
    const camP = cam.position;

    if (rainOn) {
      const u = this.rainMat.uniforms, B = this.rainBox;
      const fall = 17 + 5 * s.rain;
      // drift (world-space motion of drops), wrapped per component
      this.drift.x = (this.drift.x + windX * dt) % B.x; this.drift.z = (this.drift.z + windZ * dt) % B.z;
      this.drift.y = (this.drift.y - fall * dt) % B.y; if (this.drift.y < 0) this.drift.y += B.y;
      u.uDrift.value.copy(this.drift);
      u.uCenter.value.set(camP.x + this._fwd.x * 9, camP.y + 3.5, camP.z + this._fwd.z * 9);
      // streak direction: drop velocity relative to the (moving) camera
      u.uVel.value.set(windX - hx * speed, -fall, windZ - hz * speed);
      u.uDensity.value = clamp01(s.rain) * 0.55;
      u.uWidth.value = Math.max(0.7, this._res.y / 900);
      u.uAlpha.value = 0.16 + 0.08 * s.rain;
      u.uLen.value = 0.022;
      if (this.splash) {
        const su = this.splashMat.uniforms;
        su.uCenter.value.set(focus.x + hx * 6, 0, focus.z + hz * 6); su.uGround.value = focus.y;
        su.uT.value = t; su.uScale.value = pxScale; su.uDensity.value = clamp01(s.rain * 1.1);
      }
    }
    if (snowOn) {
      const B = this.snowBox;
      const fb = 1.0, fs = 2.1;
      const wx = windX * 0.6, wz = windZ * 0.6;
      const D1 = this.snowDriftB, D2 = this.snowDriftS;
      D1.x = (D1.x + wx * 0.7 * dt) % B.x; D1.z = (D1.z + wz * dt) % B.z; D1.y = (D1.y - fb * dt) % B.y; if (D1.y < 0) D1.y += B.y;
      D2.x = (D2.x + wx * dt) % B.x; D2.z = (D2.z + wz * dt) % B.z; D2.y = (D2.y - fs * dt) % B.y; if (D2.y < 0) D2.y += B.y;
      const c = this._ctr.set(camP.x + this._fwd.x * 10, camP.y + 2.5, camP.z + this._fwd.z * 10);
      for (const [p, D] of [[this.snowBig, D1], [this.snowSmall, D2]]) {
        const u = p.material.uniforms;
        u.uDrift.value.copy(D); u.uCenter.value.copy(c); u.uT.value = t; u.uScale.value = pxScale; u.uDensity.value = clamp01(s.snow);
      }
    }
    this.active = true;
  }

  _captureBase(info) {
    const b = this.base, S = this.slots;
    if (info.fog) { b.fogRef = info.fog; if (info.fog.isFogExp2) b.fogDen = info.fog.density; else { b.fogNear = info.fog.near; b.fogFar = info.fog.far; } S.fog.capture(info.fog.color); }
    if (info.sun) { b.sunRef = info.sun; b.sun = info.sun.intensity; }
    if (info.hemi) { b.hemiRef = info.hemi; b.hemi = info.hemi.intensity; }
    const bg = this.scene.background; if (bg && bg.isColor) S.bg.capture(bg); else S.bg.ref = null;
    if (this.skyMat) {
      const u = this.skyMat.uniforms;
      S.top.capture(u.uTop.value); S.mid.capture(u.uMid.value); S.hor.capture(u.uHorizon.value); S.gnd.capture(u.uGround.value);
      b.cloud = u.uCloud.value; b.sunSize = u.uSunSize.value; b.stars = u.uStars.value; b.aurora = u.uAurora.value; b.haze = u.uHaze.value;
    }
  }

  _gradeColor(slot, grey, dark, flash, lumMul = 1) {
    if (!slot.ref) return;
    const b = slot.base, c = slot.ref, tn = this.s.tint;
    const lum = (0.3 * b.r + 0.59 * b.g + 0.11 * b.b);
    const dm = 1 - dark * 0.5 * lumMul;
    // desaturate towards a tinted grey of equal luminance, then dim
    const gr = lum * tn.x * 2, gg = lum * tn.y * 2, gb = lum * tn.z * 2;
    c.r = lerp(b.r, gr, grey) * dm; c.g = lerp(b.g, gg, grey) * dm; c.b = lerp(b.b, gb, grey) * dm;
    if (flash > 0) { c.r = lerp(c.r, 0.82, flash * 0.5); c.g = lerp(c.g, 0.86, flash * 0.5); c.b = lerp(c.b, 1.0, flash * 0.5); }
  }

  _grade(info, flash, blend) {
    // when blend==0 and nothing remembered the base is current; capture only while still clear-ish
    const s = this.s, b = this.base, S = this.slots;
    if (b.fogRef !== info.fog || b.sunRef !== info.sun || b.hemiRef !== info.hemi || !S.fog.ref) {
      // new objects (track change) -> adopt their current values as the clear base
      this._captureBase(info);
    }
    const fogRef = info.fog;
    if (fogRef) {
      this._gradeColor(S.fog, s.grey, s.dark, flash);
      if (fogRef.isFogExp2) fogRef.density = b.fogDen / Math.max(s.fogMul, 0.05);
      else { fogRef.near = b.fogNear * lerp(1, s.fogMul, 1) * (s.fogMul < 1 ? lerp(1, 0.5, 1 - s.fogMul) : 1); fogRef.far = b.fogFar * s.fogMul; }
    }
    this._gradeColor(S.bg, s.grey, s.dark, flash);
    if (this.skyMat) {
      this._gradeColor(S.top, s.grey, s.dark * 1.2, flash); this._gradeColor(S.mid, s.grey, s.dark, flash);
      this._gradeColor(S.hor, s.grey, s.dark * 0.8, flash); this._gradeColor(S.gnd, s.grey, s.dark, flash);
      const u = this.skyMat.uniforms, cov = Math.max(s.rain, s.snow, 1 - s.fogMul);
      u.uCloud.value = lerp(b.cloud, Math.max(b.cloud, 1.0), clamp01(cov * 1.2));
      u.uSunSize.value = b.sunSize * (1 - 0.85 * clamp01(s.grey * 1.3));
      u.uStars.value = b.stars * (1 - clamp01(s.grey * 1.6));
      u.uAurora.value = b.aurora * (1 - clamp01(s.grey * 1.6));
      u.uHaze.value = lerp(b.haze, Math.max(b.haze, 1), clamp01(s.grey));
    }
    const lightDim = 1 - s.dark * 0.9, hemiDim = 1 - s.dark * 0.45;
    if (info.sun) info.sun.intensity = b.sun * lightDim + flash * 1.2;
    if (info.hemi) info.hemi.intensity = b.hemi * hemiDim + flash * Math.max(1.6, b.hemi * 2.2);
  }

  dispose() {
    // restore everything to clear
    this.set('clear', 1);
    const z = this.s; z.dark = z.grey = z.rain = z.snow = z.wet = z.wind = 0; z.fogMul = 1; z.grip = 1;
    this.flash = 0;
    const info = { fog: this.base.fogRef, sun: this.base.sunRef, hemi: this.base.hemiRef };
    if (this.slots.fog.ref || this.skyMat) this._grade(info, 0, 0);
    this._applyRoad(0);
    this.scene.remove(this.group);
    this.group.traverse((o) => { o.geometry?.dispose?.(); o.material?.dispose?.(); });
    this.onThunder = null;
  }
}
