// Slipstream audio v3: everything is generated at runtime (no sample files, no downloads).
//
//  * Engine: cycle-accurate looping buffers rendered in JS at boot (firing-order pulse train -> exhaust resonators ->
//    intake noise). 4 rpm layers x on/off-throttle, crossfaded by rpm/load and pitched with playbackRate. Rev limiter,
//    shift blips, decel burble, turbo whistle + blow-off, wind, tyre squeal / gravel / wet / ice / kerb, positional AI engines.
//  * Weather bed (rain / storm / snow / fog), cabin-mode filter, convolution reverb, sidechained generative music.
//  * Master chain: highpass -> compressor -> soft clipper, so nothing hard-clips.
//
// PUBLIC API: ensure(), setVolumes({master,sfx,music}), startEngine(), stopEngine(),
//   updateEngine(speedRatio, throttle, boosting, drifting, offroad [, extra]), updateOthers(list),
//   sfx(name, params), startMusic(style), startMusicOnce(style), stopMusic(), setMusicIntensity(0..1),
//   duckMusic(amount, secs), suspend(), resume(), tone(), noise().
//   extra = { rpm (0..1, idle~0.18), gear, slip (m/s), surface ('road'|'kerb'|'off'), zone ('ice'|'sand'|'wet'|null), brake }
//   updateOthers(list) list = [{ dist (m), rel (closing m/s), rpm (0..1), pan (-1..1) }]
// ADDED: setVehicle(id)            engine character per vehicle id (karts = 2-stroke buzz, muscle = V8, zephyr = EV whine ...)
//        setWeather(kind, amount)  kind 'clear'|'rain'|'storm'|'snow'|'fog', amount 0..1 (fades in over ~1.5 s)
//        thunder(delay)            one thunder roll after delay seconds
//        setCabinMode(mode)        'chase' | 'hood' (hood = engine presence up, highs down)
// sfx names: count go final-lap lap finish win lose boost turbo pad rocket tier drift-spark hop shift pop respawn wall bump
//   hit explosion mine oil seeker box pickup item-got item-use shield ui ui-hover ui-ok ui-back ui-error step
// Pure DSP functions are exported so they can be unit-tested offline in node (see CREDITS.txt).

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const fin = (v, d = 0) => (Number.isFinite(v) ? v : d);
const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
const hashStr = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
export const mulberry = (a) => () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const MIN = 0.0001, TAU = Math.PI * 2;

// ================================================================== pure DSP (no WebAudio)
// RBJ biquad coefficients [b0,b1,b2,a1,a2]
function coef(type, f, q, sr, g = 0) {
  const w = TAU * Math.min(f, sr * 0.45) / sr, c = Math.cos(w), s = Math.sin(w), al = s / (2 * q), A = Math.pow(10, g / 40);
  let b0, b1, b2, a0, a1, a2;
  if (type === 'lp') { b0 = (1 - c) / 2; b1 = 1 - c; b2 = b0; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; }
  else if (type === 'hp') { b0 = (1 + c) / 2; b1 = -(1 + c); b2 = b0; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; }
  else if (type === 'bp') { b0 = al; b1 = 0; b2 = -al; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; }
  else { b0 = 1 + al * A; b1 = -2 * c; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * c; a2 = 1 - al / A; } // peaking
  return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
}
function run(x, [b0, b1, b2, a1, a2]) {
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) { const v = x[i], y = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = v; y2 = y1; y1 = y; x[i] = y; }
}
// filter a periodic signal so the result is also periodic (tile 3x, keep the middle copy => loops without a seam)
function circ(x, chain) {
  const N = x.length, t = new Float64Array(3 * N); t.set(x, 0); t.set(x, N); t.set(x, 2 * N);
  for (const k of chain) run(t, k);
  return t.slice(N, 2 * N);
}
const white = (N, rnd) => { const a = new Float64Array(N); for (let i = 0; i < N; i++) a[i] = rnd() * 2 - 1; return a; };
const rmsOf = (x) => { let s = 0; for (let i = 0; i < x.length; i++) s += x[i] * x[i]; return Math.sqrt(s / x.length) || 1; };
const norm = (x, rms, clip = 0) => {
  const k = rms / rmsOf(x), o = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) { const v = x[i] * k; o[i] = clip ? Math.tanh(v * clip) / clip : v; }
  return o;
};
const peakNorm = (x, pk) => { let m = 1e-9; for (let i = 0; i < x.length; i++) m = Math.max(m, Math.abs(x[i])); const o = new Float32Array(x.length), k = pk / m; for (let i = 0; i < x.length; i++) o[i] = x[i] * k; return o; };
const dcOut = (y) => { let m = 0; for (let i = 0; i < y.length; i++) m += y[i]; m /= y.length; for (let i = 0; i < y.length; i++) y[i] -= m; return y; };
const addScaled = (dst, src, k) => { for (let i = 0; i < dst.length; i++) dst[i] += src[i] * k; };

// engine families. off = firing positions (fractions of a 4-stroke cycle / 2-stroke rev), amp = per-cylinder punch,
// res = exhaust resonances [Hz, Q, dB], comb = [exhaust-pipe delay ms, feedforward gain], br = brightness, w = pulse width
const even = (n, dev) => Array.from({ length: n }, (_, j) => j / n + (dev[j % dev.length] || 0));
export const ENGINES = {
  v6: { n: 6, st: 4, off: even(6, [0, .008, -.006, .01, -.008, .005]), amp: [1, .94, 1, .96, .98, .93], idle: 850, red: 7000, w: .8, res: [[130, 4, 7], [310, 5, 5], [700, 6, 5], [1500, 5, 3]], comb: [2.4, .35], br: 1.15, intake: .22, rough: .5, pops: .6, turbo: .6, gain: 1 },
  v8: { n: 8, st: 4, off: even(8, [0, .012, -.01, .014, -.012, .01, -.014, .008]), amp: [1, .6, .75, 1, .6, 1, .75, .6], idle: 700, red: 6200, w: .95, res: [[90, 4, 9], [210, 5, 7], [440, 5, 5], [980, 5, 3]], comb: [3.4, .4], br: .85, intake: .16, rough: .65, pops: 1, turbo: .1, gain: 1.05 },
  v8f: { n: 8, st: 4, off: even(8, [0, .004, -.004, .004]), amp: [1, .96, 1, .96, 1, .96, 1, .96], idle: 900, red: 8600, w: .75, res: [[160, 4, 6], [380, 5, 5], [900, 6, 6], [2100, 6, 4]], comb: [1.9, .35], br: 1.5, intake: .24, rough: .3, pops: .7, turbo: .2, gain: 1 },
  i4: { n: 4, st: 4, off: even(4, [0, .006, -.005, .004]), amp: [1, .95, .97, .93], idle: 950, red: 7800, w: .8, res: [[220, 4, 6], [540, 5, 5], [1100, 5, 4], [2300, 5, 3]], comb: [1.6, .3], br: 1.3, intake: .3, rough: .45, pops: .35, turbo: .5, gain: .95 },
  i4t: { n: 4, st: 4, off: even(4, [0, .006, -.005, .004]), amp: [1, .95, .97, .93], idle: 1000, red: 7600, w: .7, res: [[200, 4, 6], [500, 5, 5], [1250, 6, 5], [2600, 5, 3]], comb: [1.9, .35], br: 1.35, intake: .34, rough: .4, pops: .8, turbo: 1, gain: 1 },
  kart: { n: 4, st: 4, off: even(4, [0, .003, -.003, .002]), amp: [1, .97, .98, .96], idle: 850, red: 6400, w: .9, res: [[160, 4, 6], [380, 5, 5], [900, 5, 3], [1800, 4, 1]], comb: [2.2, .3], br: .8, intake: .1, rough: .12, pops: 0, turbo: 0, gain: .8 },
  kartlo: { n: 6, st: 4, off: even(6, [0, .003, -.003]), amp: [1, .97, 1, .96, .98, .95], idle: 750, red: 5600, w: .95, res: [[120, 4, 7], [300, 5, 5], [700, 5, 3], [1400, 4, 1]], comb: [2.8, .3], br: .7, intake: .1, rough: .1, pops: 0, turbo: 0, gain: .85 },
  ev: { ev: true, idle: 900, red: 9500, rough: 0, pops: 0, turbo: 0, gain: .8 },
};
const VEHICLES = { comet: 'kart', bruiser: 'kartlo', whisper: 'ev', pip: 'i4', fennec: 'i4', dart: 'i4t', roadster: 'v6', kestrel: 'v6', mesa: 'v8', marauder: 'v8', brawler: 'v8', zephyr: 'ev', vortex: 'v8f' };
export const LAYER_FR = [0.03, 0.2, 0.48, 0.85];   // rpm fractions (idle..redline) of the 4 rendered layers
export function layerWeights(rn) {
  const f = LAYER_FR, w = [0, 0, 0, 0];
  if (rn <= f[0]) w[0] = 1; else if (rn >= f[3]) w[3] = 1;
  else { let i = 0; while (rn >= f[i + 1]) i++; const u = (rn - f[i]) / (f[i + 1] - f[i]); w[i] = Math.cos(u * Math.PI / 2); w[i + 1] = Math.sin(u * Math.PI / 2); }
  return w;
}

// One seamless engine loop. frac = 0..1 between idle and redline, load = 1 (on throttle) .. 0 (coasting). returns {data, rpm}.
export function renderEngine(sr, sp, frac, load, seed = 1) {
  const R = sp.idle + frac * (sp.red - sp.idle);
  if (sp.ev) {                                        // electric motor: integer harmonics of the motor frequency + inverter hiss
    const N = Math.round(0.25 * sr), f = Math.round((R / 12) * N / sr) * sr / N, rnd = mulberry(seed), y = new Float64Array(N);
    for (const [k, a] of [[1, 1], [2, .45], [3, .3], [4, .12], [6, .2 + .2 * frac], [9, .12], [12, .06 + .1 * frac]]) { const ph = rnd() * TAU, kk = Math.round(k * f * N / sr); for (let i = 0; i < N; i++) y[i] += a * Math.sin(ph + TAU * kk * i / N); }
    const h = circ(white(N, rnd), [coef('bp', 4200 + frac * 3000, 3, sr)]); addScaled(y, h, .15 * rmsOf(y) / rmsOf(h) * (.4 + .6 * load));
    return { data: norm(y, .2, 1.3), rpm: f * 12 };
  }
  const per = sp.st === 2 ? 60 : 120, K = Math.max(2, Math.round(0.3 * R / per)), N = Math.round(K * per / R * sr), R2 = K * per * sr / N;
  const rnd = mulberry(seed), x = new Float64Array(N), cyc = N / K, rough = sp.rough * (1.2 - frac) * 0.35;
  for (let k = 0; k < K; k++) for (let j = 0; j < sp.n; j++) {
    const ph = (k + sp.off[j]) * cyc + (rnd() - .5) * rough * .06 * cyc / sp.n;
    let a = sp.amp[j] * (1 + (rnd() - .5) * rough * .6) * (.3 + .7 * load); if (rnd() < .04 * rough) a *= .4;     // uneven combustion
    const tp = Math.max(2, sp.w * cyc / sp.n * (1.3 - .5 * load) * .25), len = Math.ceil(tp * 7), i0 = Math.floor(ph), fr = ph - i0;
    for (let i = 0; i < len; i++) { const u = (i - fr) / tp; if (u > 0) x[(((i0 + i) % N) + N) % N] += a * u * Math.exp(1 - u); }
  }
  let mean = 0; for (let i = 0; i < N; i++) mean += x[i]; mean /= N; for (let i = 0; i < N; i++) x[i] -= mean;
  const chain = [coef('hp', 55, .7, sr), coef('pk', 1000, .8, sr, 4 * (.5 + .5 * load)), coef('pk', 2100, 1, sr, 2.5 * (.4 + .6 * load))]; for (const [f, q, g] of sp.res) chain.push(coef('pk', f, q, sr, g * (.6 + .4 * load)));
  const fc = sp.br * (900 + R * .45) * (.5 + .5 * load); chain.push(coef('lp', fc, .8, sr), coef('lp', fc * 1.9, .7, sr));
  const m = circ(x, chain), y = new Float64Array(N), d = Math.max(1, Math.round(sp.comb[0] * sr / 1000));
  for (let i = 0; i < N; i++) y[i] = m[i] + sp.comb[1] * m[(i - d + N) % N];
  const k0 = 1 / rmsOf(y); for (let i = 0; i < N; i++) y[i] *= k0;
  const nz = circ(white(N, rnd), [coef('bp', 900 + R * .3, .9, sr)]), kn = sp.intake * (.15 + .85 * load) * (.4 + .6 * frac) / rmsOf(nz);
  for (let i = 0; i < N; i++) y[i] += nz[i] * kn * (.4 + .6 * Math.min(1, Math.abs(y[i])));
  return { data: norm(y, .2, 1.3), rpm: R2 };
}
// seamless filtered-noise loops / textures
export function renderNoiseLoop(sr, secs, kind, seed = 5) {
  const N = Math.round(sr * secs), rnd = mulberry(seed), w = white(N, rnd);
  if (kind === 'white') return norm(w, .3);
  if (kind === 'brown') return norm(circ(w, [coef('lp', 110, .7, sr), coef('lp', 160, .7, sr)]), .4);
  // pink with slow periodic gusts (wind)
  const t = new Float64Array(3 * N); t.set(w, 0); t.set(w, N); t.set(w, 2 * N); let b0 = 0, b1 = 0, b2 = 0;
  for (let i = 0; i < t.length; i++) { const v = t[i]; b0 = .99765 * b0 + v * .099046; b1 = .963 * b1 + v * .2965164; b2 = .57 * b2 + v * 1.0526913; t[i] = b0 + b1 + b2 + v * .1848; }
  const y = t.slice(N, 2 * N); for (let i = 0; i < N; i++) { const u = i / N; y[i] *= 1 + .35 * Math.sin(TAU * u + .7) + .2 * Math.sin(TAU * 3 * u + 1.9); }
  return norm(y, .3);
}
// sparse crackly grain (gravel / sand): Poisson micro-impulses ringing at random frequencies
export function renderGrain(sr, secs = 2, rate = 1400, seed = 9) {
  const N = Math.round(sr * secs), rnd = mulberry(seed), y = new Float64Array(N), T = [];
  for (let k = 0; k < 6; k++) { const f = 700 + rnd() * 2800, dec = 18 + rnd() * 30, a = new Float64Array(140); for (let i = 0; i < 140; i++) a[i] = Math.sin(TAU * f * i / sr) * Math.exp(-i / dec); T.push(a); }
  for (let n = 0; n < secs * rate; n++) { const p = Math.floor(rnd() * N), a = Math.pow(rnd(), 2.2) + .03, t = T[(rnd() * 6) | 0]; for (let i = 0; i < 140; i++) y[(p + i) % N] += a * t[i]; }
  return norm(dcOut(y), .25);
}
// tonal tyre squeal: FM-wobbled partials with stick-slip tremor + band noise, all periodic over the loop
export function renderSqueal(sr, seed = 4) {
  const L = 1.5, N = Math.round(L * sr), rnd = mulberry(seed), y = new Float64Array(N), P = [[1000, 1], [2010, .4], [3030, .2]];
  const am = white(N, rnd), amF = circ(am, [coef('lp', 45, .7, sr)]), kam = .3 / rmsOf(amF), slip = Math.round(85 * L);
  for (const [f0, a] of P) {
    const f = Math.round(f0 * L) / L, ph = rnd() * TAU, b1 = rnd() * TAU, b2 = rnd() * TAU, beta = .02 * f;
    for (let i = 0; i < N; i++) { const u = i / N, p = TAU * f * i / sr + ph + beta * (Math.sin(TAU * 2 * u + b1) + .5 * Math.sin(TAU * 5 * u + b2)); y[i] += a * Math.sin(p) * (1 + .25 * Math.sin(TAU * slip * u) + kam * amF[i]); }
  }
  const h = circ(white(N, rnd), [coef('bp', 1700, 3, sr)]); addScaled(y, h, .35 * rmsOf(y) / rmsOf(h));
  return norm(y, .2, 1.2);
}
// rumble-strip loop: 40 Hz pulses
export function renderKerb(sr, seed = 6) {
  const N = Math.round(.4 * sr), rnd = mulberry(seed), y = new Float64Array(N), n = 16, per = N / n;
  for (let k = 0; k < n; k++) { const p = Math.round(k * per), a = .8 + rnd() * .4, f = 62 + rnd() * 20; for (let i = 0; i < 1200; i++) y[(p + i) % N] += a * Math.sin(TAU * f * i / sr) * Math.exp(-i / (.014 * sr)) + (i < 90 ? (rnd() - .5) * .8 * Math.exp(-i / 25) : 0); }
  return norm(dcOut(y), .3, 1.2);
}
// heavy rain: thousands of tiny droplet resonances over a hiss bed
export function renderRain(sr, secs = 4, seed = 7) {
  const N = Math.round(sr * secs), rnd = mulberry(seed), y = new Float64Array(N), T = [];
  for (let k = 0; k < 8; k++) { const f = 1600 + rnd() * 4800, dec = 30 + rnd() * 70, a = new Float64Array(380); for (let i = 0; i < 380; i++) a[i] = Math.sin(TAU * f * i / sr) * Math.exp(-i / dec); T.push(a); }
  for (let n = 0; n < secs * 2200; n++) { const p = Math.floor(rnd() * N), a = Math.pow(rnd(), 3) + .04, t = T[(rnd() * 8) | 0]; for (let i = 0; i < 380; i++) y[(p + i) % N] += a * t[i]; }
  const h = circ(white(N, rnd), [coef('hp', 1800, .7, sr)]); addScaled(y, h, .5 * rmsOf(y) / rmsOf(h));
  return norm(dcOut(y), .25, 1.1);
}
// thunder: initial crack then a long rolling rumble whose cutoff falls
export function renderThunder(sr, secs = 6, seed = 3) {
  const N = Math.round(sr * secs), rnd = mulberry(seed), y = new Float64Array(N), ph = [rnd() * 6, rnd() * 6, rnd() * 6]; let l1 = 0, l2 = 0, hp = 0;
  for (let i = 0; i < N; i++) {
    const t = i / sr, a = 1 - Math.exp(-TAU * (60 + 1000 * Math.exp(-t / .9)) / sr), v = rnd() * 2 - 1;
    l1 += a * (v - l1); l2 += a * (l1 - l2); hp += .2 * (v - hp);
    const roll = .6 + .25 * Math.sin(t * 5.3 + ph[0]) + .15 * Math.sin(t * 11 + ph[1]), env = Math.min(1, t / .03) * Math.exp(-t / 1.7) * roll;
    y[i] = l2 * 9 * env + (v - hp) * Math.exp(-t / .06) * .35 + (rnd() < .0015 && t < 1.2 ? (rnd() - .5) * .8 : 0);
  }
  for (let i = 0; i < 400; i++) y[N - 1 - i] *= i / 400;
  return peakNorm(y, .85);
}
// body thump + metallic modes + crunch + debris; kind: wall | bump | hit | boom
export function renderImpact(sr, kind, seed = 1) {
  const C = { wall: [.7, 150, .16, .5, .5, 10], bump: [.35, 210, .07, .4, .15, 3], hit: [.9, 120, .22, .8, .4, 12], boom: [2.2, 70, .5, 1.2, 0, 20] }[kind] || [.5, 150, .15, .5, .3, 6];
  const [len, th, thd, body, metal, deb] = C, N = Math.round(len * sr), rnd = mulberry(seed), y = new Float64Array(N), tau = thd * .3;
  const modes = Array.from({ length: 5 }, () => [350 + rnd() * 2250, .04 + rnd() * .16, rnd() * .25 * metal, rnd() * TAU]);
  let lp = 0, lp2 = 0, hp = 0; const aLp = kind === 'boom' ? .03 : .12;
  for (let i = 0; i < N; i++) {
    const t = i / sr, v = rnd() * 2 - 1; lp += aLp * (v - lp); lp2 += (kind === 'boom' ? .02 : .3) * (lp - lp2); hp += .35 * (v - hp);
    y[i] = Math.sin(TAU * (th * .3 * t + (th - th * .3) * tau * (1 - Math.exp(-t / tau)))) * Math.exp(-t / thd) * 1.1 + lp2 * 4.5 * body * Math.exp(-t / (thd * (kind === 'boom' ? 2.4 : .8))) + (v - hp) * Math.exp(-t / .03) * .45 * (kind === 'boom' ? .4 : 1);
    for (const [f, d, a, p] of modes) if (a) y[i] += a * Math.sin(TAU * f * t + p) * Math.exp(-t / d);
  }
  for (let k = 0; k < deb; k++) {                       // debris ticks scattered over the tail
    const t0 = .04 + Math.pow(rnd(), 1.6) * len * .8, p = Math.floor(t0 * sr), a = (.1 + rnd() * .22) * Math.exp(-t0 / (len * .6)), f = 2000 + rnd() * 4000;
    for (let i = 0; i < 260 && p + i < N; i++) y[p + i] += a * Math.sin(TAU * f * i / sr + rnd()) * Math.exp(-i / 40);
  }
  for (let i = 0; i < 300; i++) y[N - 1 - i] *= i / 300;
  return peakNorm(y.map(Math.tanh), .9);
}
// stereo room impulse for the convolution reverb
export function renderIR(sr, secs = 1.3) {
  return [11, 29].map((seed) => {
    const N = Math.round(sr * secs), rnd = mulberry(seed), o = new Float32Array(N); let y = 0;
    for (let i = 0; i < N; i++) { const t = i / sr, a = 1 - Math.exp(-TAU * (6500 * Math.exp(-t * 2.2) + 400) / sr); y += a * ((rnd() * 2 - 1) - y); o[i] = y * Math.exp(-t * 4.6) * Math.min(1, t / .006) * (t < .012 ? 0 : 1) * (1.6 + (rnd() - .5) * .2); }
    return o;
  });
}

// ================================================================== the Audio engine
export class Audio {
  constructor() {
    this.ctx = null; this.master = null; this.sfxBus = null; this.musicBus = null; this.engBus = null; this.engine = null;
    this.vol = { master: 0.8, sfx: 0.9, music: 0.3 };
    this.muted = false; this.music = null; this.noiseBuf = null; this.brownBuf = null;
    this.A = { eng: {}, bufs: {}, imp: {} }; this.autoTick = true; this.intensity = 0.55; this.tempoMul = 1;
    this.vehType = 'v6'; this.cabin = 'chase'; this.wx = { kind: 'clear', amt: 0 }; this.wxNodes = null;
    this._countN = 0; this._countT = 0; this._shiftCool = 0; this._ready = false; this._cbs = []; this._jobs = [];
  }

  // ------------------------------------------------------------------ context + buses
  ensure() {
    if (this.ctx) { if (this.ctx.state === 'suspended' && this.ctx.resume) { try { const r = this.ctx.resume(); r && r.catch && r.catch(() => {}); } catch (_) {} } return true; }
    const AC = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
    if (!AC) return false;
    try { this.attach(new AC({ latencyHint: 'interactive' })); this._boot(); return true; } catch (e) { this.ctx = null; return false; }
  }

  // Build the mix graph on any (Offline)AudioContext.
  attach(ctx) {
    this.ctx = ctx; const c = ctx, sr = c.sampleRate;
    const G = (v = 1) => { const n = c.createGain(); n.gain.value = v; return n; };
    this.master = G(); this.sfxBus = G(); this.musicBus = G(); this.engBus = G(); this.wxBus = G(); this.musDuck = G();
    const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 24; hp.Q.value = 0.6;
    const comp = c.createDynamicsCompressor(); comp.threshold.value = -14; comp.knee.value = 12; comp.ratio.value = 4; comp.attack.value = 0.003; comp.release.value = 0.2;
    const clip = c.createWaveShaper(), curve = new Float32Array(2048); for (let i = 0; i < 2048; i++) { const x = (i / 1023.5) - 1; curve[i] = 0.92 * Math.tanh(x * 1.2) / Math.tanh(1.2); } clip.curve = curve;
    this.master.connect(hp); hp.connect(comp); comp.connect(clip); clip.connect(c.destination);
    // cabin voicing sits on the engine bus only
    this.cabShelf = c.createBiquadFilter(); this.cabShelf.type = 'lowshelf'; this.cabShelf.frequency.value = 200; this.cabShelf.gain.value = 0;
    this.cabLp = c.createBiquadFilter(); this.cabLp.type = 'lowpass'; this.cabLp.frequency.value = 18000; this.cabLp.Q.value = 0.5;
    this.engBus.connect(this.cabShelf); this.cabShelf.connect(this.cabLp); this.cabLp.connect(this.master);
    this.sfxBus.connect(this.master); this.wxBus.connect(this.master);
    this.musDuck.connect(this.musicBus); this.musicBus.connect(this.master);
    // convolution reverb (generated impulse)
    const [L, R] = renderIR(sr), ir = c.createBuffer(2, L.length, sr); ir.getChannelData(0).set(L); ir.getChannelData(1).set(R);
    this.rv = c.createConvolver(); this.rv.buffer = ir; const rvOut = G(0.5); this.rv.connect(rvOut); rvOut.connect(this.master);
    this.sfxSend = G(0.22); this.sfxBus.connect(this.sfxSend); this.sfxSend.connect(this.rv);
    this.musicSend = G(0.2); this.musicBus.connect(this.musicSend); this.musicSend.connect(this.rv);
    this.applyVolumes();
    this.A.noise = renderNoiseLoop(sr, 2, 'white'); this.A.brown = renderNoiseLoop(sr, 2, 'brown');
    this.noiseBuf = this._buf(this.A.noise); this.brownBuf = this._buf(this.A.brown);
    this.setCabinMode(this.cabin);
    if (this.wx.amt > 0) this.setWeather(this.wx.kind, this.wx.amt);
    return true;
  }
  applyVolumes() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, m = this.muted ? 0 : this.vol.master, T = (p, v) => p.setTargetAtTime(v, t, 0.02);
    T(this.master.gain, m); T(this.sfxBus.gain, this.vol.sfx); T(this.engBus.gain, this.vol.sfx); T(this.wxBus.gain, this.vol.sfx); T(this.musicBus.gain, this.vol.music);
  }
  setVolumes(v) { Object.assign(this.vol, v); this.applyVolumes(); }
  t() { return this.ctx.currentTime; }
  _buf(arr, ch = 1) { const b = this.ctx.createBuffer(1, arr.length, this.ctx.sampleRate); b.copyToChannel ? b.copyToChannel(arr, 0) : b.getChannelData(0).set(arr); return b; }
  _src(buf, loop = true) { const s = this.ctx.createBufferSource(); s.buffer = buf; s.loop = loop; return s; }
  _g(v = 0) { const n = this.ctx.createGain(); n.gain.value = v; return n; }
  _bq(type, f, q = 0.7) { const n = this.ctx.createBiquadFilter(); n.type = type; n.frequency.value = f; n.Q.value = q; return n; }

  // ------------------------------------------------------------------ boot: render buffers in small chunks (never one long block)
  _boot() {
    const sr = this.ctx.sampleRate, A = this.A, q = this._jobs;
    q.push(...this._engineJobs(this.vehType));
    q.push(() => { A.ai = renderEngine(sr, ENGINES.v6, .5, .8, 99); });
    q.push(() => { A.squeal = this._buf(renderSqueal(sr)); }, () => { A.grain = this._buf(renderGrain(sr)); }, () => { A.wind = this._buf(renderNoiseLoop(sr, 3, 'pink')); }, () => { A.kerb = this._buf(renderKerb(sr)); });
    const step = () => { const j = q.shift(); if (!j) { this._ready = true; const cb = this._cbs.splice(0); cb.forEach((f) => f()); return; } try { j(); } catch (_) {} setTimeout(step, 0); };
    setTimeout(step, 0);
  }
  _engineJobs(type) {
    const sr = this.ctx.sampleRate, sp = ENGINES[type], jobs = [], set = [[], [], [], []]; this.A.eng[type] = { set, done: false };
    LAYER_FR.forEach((fr, li) => [1, 0].forEach((ld) => jobs.push(() => { set[li][ld] = renderEngine(sr, sp, fr, ld, 17 + li * 5 + ld); })));
    jobs.push(() => { this.A.eng[type].done = true; });
    return jobs;
  }
  _whenReady(fn) { if (this._ready) fn(); else this._cbs.push(fn); }
  _runJobs(jobs, done) { const next = () => { const j = jobs.shift(); if (!j) { done && done(); return; } try { j(); } catch (_) {} setTimeout(next, 0); }; next(); }

  setVehicle(id) {
    const type = VEHICLES[id] || (ENGINES[id] ? id : 'v6'); if (type === this.vehType) return;
    this.vehType = type; if (!this.ctx) return;
    this._whenReady(() => {
      const apply = () => { if (this.engine && this.engine.built && this.vehType === type) this._swapVoices(this.engine); };
      if (this.A.eng[type]?.done) apply(); else this._runJobs(this._engineJobs(type), apply);
    });
  }

  // ------------------------------------------------------------------ engine (player)
  startEngine() {
    if (!this.ensure() || this.engine) return;
    const c = this.ctx, t = c.currentTime;
    const e = { out: this._g(0), lim: this._g(1), rpm: 0.18, load: 0, boost: 0, spool: 0, gear: 1, lastT: t, shiftT: 0, popCd: 0, prevLoad: 0, skid: 0, others: [], built: false, dead: false, burst: 0 };
    e.out.connect(this.engBus); e.out.gain.setTargetAtTime(0.5, t, 0.25); e.lim.connect(e.out);
    this.engine = e;
    this._whenReady(() => { if (!e.dead && this.engine === e) this._buildEngine(e); });
  }
  _buildEngine(e) {
    const c = this.ctx, A = this.A, t = c.currentTime, g = (v) => this._g(v), bq = (ty, f, q) => this._bq(ty, f, q), out = e.out;
    const loopSrc = (buf, f, q, ty = 'bandpass') => { const s = this._src(buf), fl = bq(ty, f, q), gn = g(0); s.connect(fl).connect(gn).connect(out); s.start(t, Math.random() * 1.5); e.nodes.push(s); return { s, fl, gn }; };
    e.nodes = [];
    e.wd = loopSrc(A.wind, 700, 0.5);                                       // wind (pink, baked gusts)
    e.sq = loopSrc(A.squeal, 1000, 1.1); e.sqN = loopSrc(this.noiseBuf, 2200, 1.2);   // tyre squeal + texture
    e.gv = loopSrc(A.grain, 1500, 0.6); e.ws = loopSrc(this.noiseBuf, 4200, 0.5, 'highpass'); e.rb = loopSrc(this.brownBuf, 180, 0.7, 'lowpass');
    e.kb = loopSrc(A.kerb, 400, 0.6, 'lowpass');
    // turbo whistle: two sines + a hint of band noise
    e.t1 = c.createOscillator(); e.t2 = c.createOscillator(); e.t1.type = 'sine'; e.t2.type = 'sine'; e.tg = g(0); e.t1.connect(e.tg); e.t2.connect(e.tg); e.tg.connect(out); e.t1.start(t); e.t2.start(t); e.nodes.push(e.t1, e.t2);
    e.tn = loopSrc(this.noiseBuf, 5000, 3);
    // AI voices
    for (let i = 0; i < 3; i++) {
      const s = this._src(this._buf(A.ai.data)), lp = bq('lowpass', 1200, 0.6), gn = g(0), pan = c.createStereoPanner ? c.createStereoPanner() : null;
      s.connect(lp).connect(gn); if (pan) { gn.connect(pan); pan.connect(out); } else gn.connect(out); s.start(t, Math.random()); e.nodes.push(s); e.others.push({ s, lp, g: gn, pan });
    }
    e.built = true; this._swapVoices(e);
  }
  // (re)build the engine sample voices for the current vehicle type; old voices fade out
  _swapVoices(e) {
    const c = this.ctx, t = c.currentTime, type = this.vehType, set = this.A.eng[type]; if (!set || !set.done) return;
    const sp = ENGINES[type], v = { type, sp, out: this._g(0), tone: this._bq('lowpass', 6000, 0.5), L: [] };
    v.tone.connect(v.out); v.out.connect(e.lim); v.out.gain.setTargetAtTime(1, t, 0.12);
    for (let li = 0; li < 4; li++) { v.L[li] = []; for (let ld = 0; ld < 2; ld++) { const r = set.set[li][ld], s = this._src(this._buf(r.data)), gn = this._g(0); s.connect(gn).connect(v.tone); s.start(t, Math.random() * s.buffer.duration); v.L[li][ld] = { s, g: gn, rpm: r.rpm }; } }
    const old = e.v; e.v = v;
    if (old) { old.out.gain.cancelScheduledValues(t); old.out.gain.setTargetAtTime(0, t, 0.06); setTimeout(() => { try { old.L.flat().forEach((x) => x.s.stop()); old.out.disconnect(); } catch (_) {} }, 600); }
  }

  updateEngine(speedRatio, throttle, boosting, drifting, offroad, x = {}) {
    const e = this.engine; if (!e || !this.ctx) return;
    try { this._updateEngine(e, speedRatio, throttle, boosting, drifting, offroad, x || {}); } catch (_) {}
  }
  _updateEngine(e, speedRatio, throttle, boosting, drifting, offroad, x) {
    const c = this.ctx, t = c.currentTime, dt = clamp(t - e.lastT, 0.004, 0.12); e.lastT = t;
    const sr = clamp(fin(speedRatio), 0, 1.4), thr = clamp(fin(throttle), 0, 1), k = (tau) => 1 - Math.exp(-dt / tau);
    // ---- gearbox + rpm
    let gear, rpmT;
    if (x.rpm != null) { gear = x.gear || e.gear; rpmT = clamp(fin(x.rpm, 0.18), 0.12, 1.05); }
    else {
      const N = 5; gear = e.gear;
      if (sr > gear / N + 0.005 && gear < N) gear++; else if (gear > 1 && sr < (gear - 1) / N - 0.035) gear--;
      const f = clamp(sr * N - (gear - 1), 0, 1.05);
      rpmT = gear === 1 ? 0.18 + 0.82 * Math.pow(f, 0.9) : 0.36 + 0.64 * f;
      if (sr < 0.02) rpmT = thr > 0.1 ? 0.52 : 0.18;
      rpmT *= 1 - 0.07 * (1 - thr);
    }
    if (gear !== e.gear) {
      const up = gear > e.gear; e.shiftT = up ? 0.15 : 0.1;
      if (up) e.rpm = Math.max(0.2, e.rpm - 0.2); else e.rpm = Math.min(1, e.rpm + 0.14);
      this._shiftBlip(up, e); e.gear = gear;
    }
    e.rpm += (rpmT - e.rpm) * k(rpmT > e.rpm ? 0.07 : 0.12);
    e.shiftT = Math.max(0, e.shiftT - dt);
    e.load += (thr * (e.shiftT > 0 ? 0.3 : 1) - e.load) * k(0.07);
    e.boost += ((boosting ? 1 : 0) - e.boost) * k(boosting ? 0.06 : 0.25);
    const load = e.load, boost = e.boost, v = e.v, sp = v ? v.sp : ENGINES[this.vehType];
    // rev limiter: fuel-cut bounce at the redline
    const atLim = e.rpm > 0.985 && thr > 0.55, cut = atLim && (Math.floor(t * 9) & 1) === 1;
    const rpm = clamp(e.rpm - (cut ? 0.04 : 0), 0.1, 1.1), rn = clamp((rpm - 0.18) / 0.82, 0, 1.08);
    // turbo spool model + blow-off on lift
    const tgt = load * clamp(rn * 1.3, 0, 1) + 0.4 * boost; e.spool += (tgt - e.spool) * k(tgt > e.spool ? 0.28 : 0.12);
    e.popCd = Math.max(0, e.popCd - dt);
    if (e.prevLoad > 0.6 && load < 0.35 && e.spool > 0.4 && sp.turbo > 0 && t > (e.boCd || 0)) { e.boCd = t + 0.7; this._blowoff(e.spool * sp.turbo * 0.4); }
    if (e.prevLoad > 0.7 && load < 0.35 && rpm > 0.55 && e.popCd <= 0 && sp.pops > 0 && Math.random() < sp.pops * 0.3) this._burble(rpm, sp.pops * 0.5);   // decel crackle
    e.prevLoad = load;
    if (!e.built) return;
    const T = (p, val, tau = 0.04) => { try { p.setTargetAtTime(fin(val), t, tau); } catch (_) {} };
    // ---- engine voices
    if (v) {
      const w = layerWeights(rn), rpmAct = sp.idle + clamp(rn, 0, 1.05) * (sp.red - sp.idle) * 1, wOn = Math.sin(load * Math.PI / 2), wOff = Math.cos(load * Math.PI / 2) * 0.78;
      const vol = (0.55 + 0.45 * rn) * (e.shiftT > 0 ? 0.55 : 1) * (1 + 0.1 * boost) * sp.gain * 0.95, pm = 1 + 0.03 * boost;
      for (let li = 0; li < 4; li++) for (let ld = 0; ld < 2; ld++) {
        const L = v.L[li][ld], wt = w[li] * (ld ? wOn : wOff) * vol;
        T(L.g.gain, wt, 0.035); if (wt > 0.002) T(L.s.playbackRate, rpmAct / L.rpm * pm, 0.025);
      }
      T(v.tone.frequency, 2200 + 4200 * load + 2600 * rn, 0.06);
    }
    T(e.lim.gain, cut ? 0.72 : 1, 0.02);
    // turbo whistle
    const tf = (1500 + e.spool * 4800) * (0.8 + 0.3 * rn);
    T(e.t1.frequency, Math.min(tf, 3200), 0.05); T(e.t2.frequency, Math.min(tf, 3200) * 1.5, 0.05);
    T(e.tg.gain, (0.0008 + 0.0045 * e.spool * e.spool) * sp.turbo * (e.shiftT > 0 ? 0.3 : 1), 0.08);
    T(e.tn.fl.frequency, tf * 1.2, 0.05); T(e.tn.gn.gain, 0.003 * e.spool * sp.turbo, 0.06);
    // wind: rises with speed, a bit less in hood view
    const hood = this.cabin === 'hood' ? 0.6 : 1;
    T(e.wd.fl.frequency, 380 + sr * 1900, 0.08); T(e.wd.gn.gain, (0.004 + 0.09 * Math.pow(sr, 2.1) + 0.03 * boost) * hood, 0.08);
    // ---- tyres / surfaces
    const surf = x.surface || (offroad ? 'off' : 'road'), zone = x.zone || null, slipMs = Math.abs(fin(x.slip, 0));
    let skid = clamp((slipMs - 1.8) / 7, 0, 1); if (drifting) skid = Math.max(skid, 0.5 + 0.2 * clamp(slipMs / 6, 0, 1)); if (x.brake > 0.85 && sr > 0.4) skid = Math.max(skid, 0.25 * x.brake);
    skid *= clamp(sr / 0.14, 0, 1);
    e.skid += (skid - e.skid) * k(skid > e.skid ? 0.05 : 0.12); const sk = e.skid;
    const onRoad = surf !== 'off' && zone !== 'sand', squeal = onRoad ? sk * (zone === 'ice' ? 0.4 : zone === 'wet' ? 0.65 : 1) : 0;
    const prate = (zone === 'ice' ? 1.38 : zone === 'wet' ? 0.86 : 1) * (0.8 + sk * 0.35 + sr * 0.2);
    T(e.sq.s.playbackRate, prate, 0.05); T(e.sq.fl.frequency, 1000 * prate, 0.05); T(e.sq.gn.gain, squeal * 0.15, 0.05);
    T(e.sqN.fl.frequency, 1500 + sk * 1500, 0.06); T(e.sqN.gn.gain, squeal * 0.06, 0.05);
    const loose = (surf === 'off' || zone === 'sand') ? clamp(0.25 + sr * 0.9, 0, 1) : sk * 0.12, sand = zone === 'sand';
    T(e.gv.s.playbackRate, 0.7 + sr * 0.7, 0.08); T(e.gv.fl.frequency, sand ? 900 : 1500 + sr * 1200, 0.08); T(e.gv.gn.gain, loose * (surf === 'off' ? 0.28 : 0.2) * (sand ? 0.7 : 1) * clamp(sr / 0.1, 0, 1), 0.05);
    T(e.ws.gn.gain, (zone === 'wet' ? 0.03 * Math.pow(sr, 1.2) + sk * 0.03 : 0) + (zone === 'ice' ? sk * 0.04 : 0), 0.08);
    const road = surf === 'road' ? (zone === 'ice' ? 0.01 : 0.045) * clamp(sr * 1.6, 0, 1) : 0;     // low tyre/road rumble
    T(e.rb.gn.gain, road + (surf === 'off' ? 0.3 * clamp(sr * 1.5, 0, 1) : 0), 0.06);
    T(e.kb.s.playbackRate, 0.5 + sr * 1.1, 0.03); T(e.kb.gn.gain, surf === 'kerb' ? 0.3 * clamp(sr * 2, 0, 1) : 0, 0.03);
  }

  // nearest AI engines: [{ dist, rel, rpm, pan }]
  updateOthers(list = []) {
    const e = this.engine; if (!e || !e.built || !e.others.length || !A_ok(this)) return;
    const t = this.ctx.currentTime, L = (list || []).filter((o) => o && Number.isFinite(o.dist)).sort((a, b) => a.dist - b.dist).slice(0, 2), sp = ENGINES.v6, aiR = this.A.ai.rpm;
    e.others.forEach((v, i) => {
      const o = L[i];
      if (!o) { v.g.gain.setTargetAtTime(0, t, 0.08); return; }
      const d = Math.max(1, o.dist), rn = clamp((clamp(fin(o.rpm, 0.55), 0.12, 1) - 0.18) / 0.82, 0, 1), dopp = 1 + clamp(fin(o.rel), -45, 45) * 0.0042;
      v.s.playbackRate.setTargetAtTime(clamp((sp.idle + rn * (sp.red - sp.idle)) / aiR, 0.4, 1.9) * dopp * (0.95 + i * 0.025), t, 0.05);
      v.g.gain.setTargetAtTime(clamp(0.4 / (1 + Math.pow(d / 8, 1.6)), 0, 0.4), t, 0.06);
      v.lp.frequency.setTargetAtTime(350 + 2200 / (1 + d / 14), t, 0.06);
      if (v.pan) v.pan.pan.setTargetAtTime(clamp(fin(o.pan), -1, 1), t, 0.06);
    });
  }

  stopEngine() {
    const e = this.engine; this.engine = null; if (!e) return; e.dead = true; if (!this.ctx) return;
    const t = this.ctx.currentTime; e.out.gain.cancelScheduledValues(t); e.out.gain.setTargetAtTime(0, t, 0.05);
    setTimeout(() => { try { (e.nodes || []).forEach((n) => n.stop()); if (e.v) e.v.L.flat().forEach((x) => x.s.stop()); e.others.forEach((o) => o.s.stop()); e.out.disconnect(); } catch (_) {} }, 500);
  }

  // engine one-shots -------------------------------------------------
  _shiftBlip(up, e) {
    const t = this.t(); if (t < this._shiftCool) return; this._shiftCool = t + 0.18;
    const sp = (e && e.v && e.v.sp) || ENGINES[this.vehType];
    this.noise(up ? 0.05 : 0.07, { gain: (up ? 0.03 : 0.05) * (sp.ev ? 0.3 : 1), f0: up ? 2600 : 1500, f1: up ? 1200 : 700, q: 1.3, bus: this.engBus });
    this.tone(up ? 100 : 80, 0.09, { type: 'sine', gain: 0.05, slide: -35, bus: this.engBus });
  }
  _pop(s, when = 0) {    // exhaust pop: bandpassed crack + low thud
    this.noise(0.07, { gain: 0.07 + 0.1 * s, f0: 2400 + Math.random() * 800, f1: 500, q: 1.2, when, bus: this.engBus });
    this.tone(110, 0.08, { type: 'sine', gain: 0.07 + 0.06 * s, slide: -50, when, bus: this.engBus });
  }
  _burble(rpm, amt) {
    if (this.engine) this.engine.popCd = 0.9;
    const n = 2 + Math.floor(Math.random() * (2 + 3 * amt)); let w = 0.03;
    for (let i = 0; i < n; i++) { this._pop(rpm * (1 - i / (n + 1)) * (0.6 + Math.random() * 0.5), w); w += 0.05 + Math.random() * 0.12; }
  }
  _blowoff(a) {          // compressor-surge flutter: hissy chirp that falls away
    this.noise(0.5, { gain: 0.07 * a, f0: 4200, f1: 1100, q: 1.6, attack: 0.01, bus: this.engBus });
    this.tone(3200, 0.28, { type: 'sine', gain: 0.025 * a, slide: -1900, vibrato: 40, bus: this.engBus });
  }

  // ------------------------------------------------------------------ cabin + weather
  setCabinMode(mode) {
    this.cabin = mode === 'hood' ? 'hood' : 'chase';
    if (!this.ctx || !this.cabShelf) return;
    const t = this.ctx.currentTime, h = this.cabin === 'hood';
    this.cabShelf.gain.setTargetAtTime(h ? 3.5 : 0, t, 0.08); this.cabLp.frequency.setTargetAtTime(h ? 6500 : 18000, t, 0.08);
  }
  setWeather(kind = 'clear', amount = 1) {
    kind = ['rain', 'storm', 'snow', 'fog'].includes(kind) ? kind : 'clear'; const amt = kind === 'clear' ? 0 : clamp(fin(amount, 1), 0, 1);
    this.wx = { kind, amt }; if (!this.ctx) return;
    try { if (!this.wxNodes && amt > 0) this._buildWeather(); if (this.wxNodes) this._applyWeather(); } catch (_) {}
  }
  _buildWeather() {
    const c = this.ctx, sr = c.sampleRate, A = this.A, t = c.currentTime;
    if (!A.rain) A.rain = this._buf(renderRain(sr)); if (!A.wind) A.wind = this._buf(renderNoiseLoop(sr, 3, 'pink'));
    const W = this.wxNodes = { out: this._g(0), timer: 0 }; W.out.connect(this.wxBus);
    const lane = (buf, ty, f, q) => { const s = this._src(buf), fl = this._bq(ty, f, q), gn = this._g(0); s.connect(fl).connect(gn).connect(W.out); s.start(t, Math.random() * 3); return { s, fl, gn }; };
    W.hiss = lane(A.rain, 'highpass', 900, 0.6); W.body = lane(A.rain, 'lowpass', 1100, 0.6); W.wind = lane(A.wind, 'lowpass', 700, 0.6); W.howl = lane(A.wind, 'bandpass', 900, 7);
    const lfo = c.createOscillator(), lg = this._g(300); lfo.frequency.value = 0.13; lfo.connect(lg).connect(W.howl.fl.frequency); lfo.start(t); W.lfo = lfo;
  }
  _applyWeather() {
    const W = this.wxNodes, { kind, amt } = this.wx, t = this.ctx.currentTime, T = (p, v) => p.setTargetAtTime(v, t, 0.6);
    const P = { clear: [0, 0, 0, 0, 900], rain: [.2, .12, .035, 0, 900], storm: [.3, .2, .13, .03, 700], snow: [0, 0, .05, .015, 500], fog: [0, 0, .025, 0, 300] }[kind];
    T(W.hiss.gn.gain, P[0] * amt); T(W.body.gn.gain, P[1] * amt); T(W.wind.gn.gain, P[2] * amt); T(W.howl.gn.gain, P[3] * amt); T(W.wind.fl.frequency, P[4]); T(W.out.gain, 1);
    clearTimeout(W.timer);
    if (kind === 'storm' && amt > 0.3) { const next = () => { W.timer = setTimeout(() => { this._thunder(); next(); }, 6000 + Math.random() * 12000); }; next(); }
    if (kind === 'clear') W.timer = setTimeout(() => this._killWeather(), 4000);
  }
  _killWeather() {
    const W = this.wxNodes; if (!W || this.wx.kind !== 'clear') return;
    try { [W.hiss, W.body, W.wind, W.howl].forEach((l) => l.s.stop()); W.lfo.stop(); W.out.disconnect(); } catch (_) {}
    this.wxNodes = null;
  }
  thunder(delay = 0) {      // public: one thunder roll after `delay` seconds (works in any weather that has a bed, builds one if needed)
    if (!this.ensure()) return;
    setTimeout(() => { try { if (!this.wxNodes) { this._buildWeather(); this._applyWeather(); } this._thunder(); } catch (_) {} }, Math.max(0, fin(delay)) * 1000);
  }
  _thunder() {
    if (!this.ctx || !this.wxNodes) return;
    const c = this.ctx, A = this.A, n = A.thunder ? A.thunder.length : 0, i = Math.floor(Math.random() * 2);
    A.thunder = A.thunder || []; if (!A.thunder[i]) A.thunder[i] = this._buf(renderThunder(c.sampleRate, 6, 3 + i * 7));
    const s = this._src(A.thunder[i], false), lp = this._bq('lowpass', 500 + Math.random() * 900, 0.5), g = this._g(0.45 * Math.max(0.5, this.wx.amt)), t = c.currentTime;
    s.playbackRate.value = 0.85 + Math.random() * 0.3; s.connect(lp); lp.connect(g);
    if (c.createStereoPanner) { const p = c.createStereoPanner(); p.pan.value = Math.random() * 1.6 - 0.8; g.connect(p); p.connect(this.wxNodes.out); } else g.connect(this.wxNodes.out);
    s.start(t); s.stop(t + 6.2); this.duckMusic(0.25, 1.5);
  }

  // ------------------------------------------------------------------ building blocks
  _bus(b) { return b || this.sfxBus; }
  tone(freq, dur, { type = 'sine', gain = 0.3, slide = 0, when = 0, bus = null, attack = 0.005, release = null, detune = 0, filter = null, pan = 0, vibrato = 0 } = {}) {
    if (!this.ensure()) return;
    const c = this.ctx, t = this.t() + Math.max(0, when), rel = release ?? dur;
    const o = c.createOscillator(), g = c.createGain(); o.type = type; o.detune.value = detune;
    o.frequency.setValueAtTime(Math.max(10, freq), t); if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq + slide), t + dur);
    g.gain.setValueAtTime(MIN, t); g.gain.exponentialRampToValueAtTime(Math.max(MIN * 2, gain), t + attack); g.gain.exponentialRampToValueAtTime(MIN, t + Math.max(attack + 0.01, rel));
    let n = o;
    if (vibrato) { const l = c.createOscillator(), lg = c.createGain(); l.frequency.value = 18; lg.gain.value = vibrato; l.connect(lg).connect(o.frequency); l.start(t); l.stop(t + dur + 0.1); }
    if (filter) { const f = c.createBiquadFilter(); f.type = filter.type || 'lowpass'; f.Q.value = filter.q ?? 0.8; f.frequency.setValueAtTime(filter.f, t); if (filter.fEnd) f.frequency.exponentialRampToValueAtTime(Math.max(40, filter.fEnd), t + dur); n.connect(f); n = f; }
    n.connect(g); let out = g;
    if (pan && c.createStereoPanner) { const p = c.createStereoPanner(); p.pan.value = pan; g.connect(p); out = p; }
    out.connect(this._bus(bus)); o.start(t); o.stop(t + dur + 0.08);
  }
  noise(dur, { gain = 0.3, f0 = 1200, f1 = 300, q = 1, type = 'bandpass', when = 0, bus = null, pan = 0, attack = 0.003, brown = false } = {}) {
    if (!this.ensure()) return;
    const c = this.ctx, t = this.t() + Math.max(0, when);
    const n = c.createBufferSource(); n.buffer = brown ? this.brownBuf : this.noiseBuf; const f = c.createBiquadFilter(); f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(Math.max(40, f0), t); f.frequency.exponentialRampToValueAtTime(Math.max(40, f1), t + dur);
    const g = c.createGain(); g.gain.setValueAtTime(MIN, t); g.gain.exponentialRampToValueAtTime(Math.max(MIN * 2, gain), t + attack); g.gain.exponentialRampToValueAtTime(MIN, t + dur);
    n.connect(f).connect(g); let out = g; if (pan && c.createStereoPanner) { const p = c.createStereoPanner(); p.pan.value = pan; g.connect(p); out = p; }
    out.connect(this._bus(bus)); n.loop = true; n.start(t, Math.random() * 1.5); n.stop(t + dur + 0.05);
  }
  // rendered one-shot impacts (3 cached variants per kind)
  _impact(kind, pw, gain, pan = 0) {
    const c = this.ctx, i = Math.floor(Math.random() * 3), key = kind + i;
    if (!this.A.imp[key]) this.A.imp[key] = this._buf(renderImpact(c.sampleRate, kind, 1 + i * 13));
    const s = this._src(this.A.imp[key], false), g = c.createGain(), t = this.t(); g.gain.value = gain * clamp(pw, 0.1, 1.5); s.playbackRate.value = (0.94 + Math.random() * 0.12) * (1.08 - 0.12 * clamp(pw, 0, 1.2));
    s.connect(g); let out = g; if (pan && c.createStereoPanner) { const p = c.createStereoPanner(); p.pan.value = pan; g.connect(p); out = p; } out.connect(this.sfxBus); s.start(t);
  }
  bell(f, dur = 0.5, gain = 0.2, when = 0, bus = null) {
    this.tone(f, dur, { type: 'sine', gain, when, bus, attack: 0.002 });
    this.tone(f * 2.76, dur * 0.5, { type: 'sine', gain: gain * 0.35, when, bus, attack: 0.002 });
    this.tone(f * 5.4, dur * 0.25, { type: 'sine', gain: gain * 0.12, when, bus, attack: 0.002 });
  }
  brass(f, dur, gain = 0.14, when = 0, bus = null) {
    for (const d of [-9, 0, 9]) this.tone(f, dur, { type: 'sawtooth', gain: gain / 2, when, bus, attack: 0.03, release: dur, detune: d, filter: { type: 'lowpass', f: f * 1.5, fEnd: f * 5, q: 0.7 } });
  }
  thump(f = 70, dur = 0.3, gain = 0.5, when = 0) { this.tone(f * 2.2, dur, { type: 'sine', gain, when, slide: -f * 1.45, attack: 0.002 }); }

  // ------------------------------------------------------------------ sfx
  sfx(name, p = {}) {
    if (!this.ensure()) return;
    try { this._sfx(name, p || {}); } catch (_) {}
  }
  _sfx(name, p) {
    const v = p.vol ?? 1, t = this.t();
    switch (name) {
      case 'count': {
        if (t - this._countT > 4) this._countN = 0; this._countT = t;
        const n = p.n ?? (3 - this._countN++), f = { 3: 392, 2: 440, 1: 494 }[n] || 440; this.duckMusic(0.3, 0.4);
        this.tone(f, 0.28, { type: 'sine', gain: 0.3 * v, attack: 0.004 }); this.tone(f * 2, 0.2, { type: 'triangle', gain: 0.1 * v }); this.tone(f * 0.5, 0.3, { type: 'sine', gain: 0.12 * v }); break;
      }
      case 'go': {
        this._countN = 0; this.duckMusic(0.35, 0.8);
        for (const f of [1047, 1319, 1568, 2093]) this.tone(f, 0.7, { type: 'triangle', gain: 0.17 * v, attack: 0.004 });
        this.tone(523, 0.7, { type: 'sine', gain: 0.22 * v }); this.bell(2637, 0.8, 0.08 * v); this.noise(0.35, { gain: 0.12 * v, f0: 3000, f1: 8000, type: 'highpass', q: 0.4 }); break;
      }
      case 'final-lap': {
        this.duckMusic(0.35, 1.2);
        [[659, 0], [784, 0.1], [988, 0.2], [1319, 0.3]].forEach(([f, w]) => { this.tone(f, 0.22, { type: 'square', gain: 0.1 * v, when: w, filter: { type: 'lowpass', f: 3000, q: 0.5 } }); this.bell(f * 2, 0.4, 0.07 * v, w); });
        this.tone(330, 0.6, { type: 'sawtooth', gain: 0.1 * v, when: 0.3, filter: { f: 900, type: 'lowpass' } });
        this.setMusicIntensity(1); this.tempoMul = 1.07; break;
      }
      case 'lap': this.duckMusic(0.25, 0.6); for (const [f, w] of [[784, 0], [988, 0.1], [1175, 0.2]]) { this.bell(f, 0.45, 0.16 * v, w); this.tone(f, 0.12, { type: 'triangle', gain: 0.08 * v, when: w }); } break;
      case 'finish': case 'win': {
        this.duckMusic(0.5, 3.2);
        [[523, 0.0, 0.3], [659, 0.15, 0.3], [784, 0.3, 0.3], [1047, 0.45, 0.9]].forEach(([f, w, d]) => this.brass(f, d + 0.1, 0.13 * v, w));
        [523, 659, 784, 1047].forEach((f) => this.tone(f * 0.5, 1.0, { type: 'triangle', gain: 0.07 * v, when: 0.45 }));
        this.thump(60, 0.45, 0.4 * v, 0); this.thump(60, 0.55, 0.4 * v, 0.45); this.noise(0.7, { gain: 0.1 * v, f0: 5000, f1: 9000, type: 'highpass', when: 0.45, q: 0.3 });
        [1047, 1319, 1568, 2093, 1568, 2093].forEach((f, i) => this.bell(f, 0.5, 0.1 * v, 0.75 + i * 0.09)); break;
      }
      case 'lose': [392, 349, 311, 262].forEach((f, i) => this.tone(f, 0.38, { type: 'triangle', gain: 0.16 * v, when: i * 0.2, filter: { type: 'lowpass', f: 1800 } })); break;
      case 'boost': case 'turbo': case 'pad':
        this.duckMusic(0.2, 0.7);
        this.noise(0.8, { gain: 0.3 * v, f0: 500, f1: 5200, q: 0.7, attack: 0.06 }); this.tone(180, 0.6, { type: 'sawtooth', gain: 0.1 * v, slide: 700, filter: { type: 'lowpass', f: 1500, q: 1 } });
        this.tone(1200, 0.35, { type: 'sine', gain: 0.06 * v, slide: 1800, when: 0.05 }); this.thump(55, 0.25, 0.25 * v); break;
      case 'rocket': this.noise(1.0, { gain: 0.34 * v, f0: 400, f1: 4800, q: 0.6, attack: 0.08 }); this.tone(120, 0.9, { type: 'sawtooth', gain: 0.12 * v, slide: 900, filter: { type: 'lowpass', f: 2000 } }); this.thump(50, 0.4, 0.35 * v, 0.05); break;
      case 'tier': {
        const n = p.tier || 1, f = [660, 880, 1175][clamp(n - 1, 0, 2)];
        this.tone(f, 0.16, { type: 'triangle', gain: 0.15 * v }); this.bell(f * 2, 0.3, 0.1 * v, 0.02); if (n >= 3) { this.bell(f * 3, 0.4, 0.08 * v, 0.06); this.noise(0.2, { gain: 0.08 * v, f0: 5000, f1: 9000, type: 'highpass' }); } break;
      }
      case 'drift-spark': this.noise(0.06, { gain: 0.08 * v, f0: 6000, f1: 3000, type: 'highpass' }); break;
      case 'hop': this.thump(90, 0.12, 0.2 * v); this.tone(300, 0.1, { type: 'sine', gain: 0.09 * v, slide: 250 }); this.noise(0.08, { gain: 0.06 * v, f0: 2500, f1: 800 }); break;
      case 'shift': this._shiftBlip(true, this.engine); break;
      case 'respawn': this.tone(300, 0.45, { type: 'sine', gain: 0.14 * v, slide: 900 }); [1047, 1319, 1568].forEach((f, i) => this.bell(f, 0.35, 0.08 * v, 0.1 + i * 0.07)); this.noise(0.35, { gain: 0.08 * v, f0: 600, f1: 4000 }); break;
      case 'wall': { const pw = clamp((p.power ?? 8) / 12, 0.15, 1.4); this.duckMusic(0.25 * pw, 0.35); this._impact('wall', pw, 0.8 * v); break; }
      case 'bump': this._impact('bump', 0.7, 0.55 * v); break;
      case 'hit': {
        this.duckMusic(0.35, 0.6); this._impact('hit', 1, 0.85 * v);
        [0, 1, 2].forEach((i) => this.tone(880 - i * 140, 0.1, { type: 'square', gain: 0.04 * v, when: 0.12 + i * 0.07 })); this.tone(260, 0.5, { type: 'sawtooth', gain: 0.1 * v, slide: -180, filter: { type: 'lowpass', f: 1200 } }); break;
      }
      case 'explosion': this.duckMusic(0.5, 1.2); this._impact('boom', 1, 0.95 * v); this.noise(0.5, { gain: 0.2 * v, f0: 5000, f1: 400, q: 0.5, type: 'highpass' }); break;
      case 'mine': this.tone(1760, 0.05, { type: 'square', gain: 0.07 * v }); this.tone(1760, 0.05, { type: 'square', gain: 0.07 * v, when: 0.1 }); this.thump(120, 0.1, 0.2 * v); this.noise(0.08, { gain: 0.1 * v, f0: 2500, f1: 900, q: 2 }); break;
      case 'oil': this.tone(330, 0.2, { type: 'sine', gain: 0.2 * v, slide: -200 }); this.noise(0.25, { gain: 0.14 * v, f0: 900, f1: 200, type: 'lowpass' }); this.tone(200, 0.12, { type: 'sine', gain: 0.12 * v, slide: 250, when: 0.1 }); break;
      case 'seeker': this.noise(0.7, { gain: 0.2 * v, f0: 800, f1: 4200, q: 1.2, attack: 0.05 }); this.tone(400, 0.6, { type: 'sawtooth', gain: 0.07 * v, slide: 1200, filter: { type: 'bandpass', f: 1500, q: 2 } }); this.thump(90, 0.15, 0.2 * v); break;
      case 'box': [880, 1109, 1319, 1760].forEach((f, i) => { this.tone(f, 0.1, { type: 'triangle', gain: 0.09 * v, when: i * 0.05 }); this.bell(f * 2, 0.25, 0.04 * v, i * 0.05); }); break;
      case 'pickup': case 'item-got': this.duckMusic(0.15, 0.4); this.bell(1320, 0.4, 0.14 * v); this.bell(1760, 0.5, 0.13 * v, 0.09); this.tone(660, 0.18, { type: 'triangle', gain: 0.08 * v }); break;
      case 'item-use': {
        const it = p.item;
        if (it === 'turbo') this._sfx('turbo', { vol: v * 0.9 }); else if (it === 'triple') [0, 0.12, 0.24].forEach((w) => this.tone(500, 0.14, { type: 'square', gain: 0.1 * v, slide: 400, when: w, filter: { type: 'lowpass', f: 2200 } }));
        else if (['oil', 'mine', 'seeker', 'shield'].includes(it)) this._sfx(it, { vol: v });
        else if (it === 'ghost') this._sfx('shield', { vol: v });
        else if (it === 'pulse') { this.tone(160, 0.5, { type: 'sine', gain: 0.22 * v, slide: -100 }); this.noise(0.4, { gain: 0.12 * v, f0: 3000, f1: 300, type: 'lowpass' }); }
        else if (it === 'spring') { this.tone(220, 0.25, { type: 'triangle', gain: 0.15 * v, slide: 500 }); this.bell(880, 0.3, 0.08 * v, 0.1); }
        else { this.tone(500, 0.14, { type: 'square', gain: 0.1 * v, slide: 300, filter: { type: 'lowpass', f: 2500 } }); this.noise(0.12, { gain: 0.1 * v, f0: 2000, f1: 5000 }); }
        break;
      }
      case 'shield': this.tone(500, 0.5, { type: 'sine', gain: 0.14 * v, slide: 900, attack: 0.04 }); this.bell(1400, 0.5, 0.08 * v, 0.1); this.noise(0.4, { gain: 0.07 * v, f0: 2000, f1: 7000, type: 'highpass', attack: 0.08 }); break;
      case 'pop': this.tone(900, 0.07, { type: 'sine', gain: 0.18 * v, slide: -600 }); this.noise(0.12, { gain: 0.16 * v, f0: 5000, f1: 1200, q: 0.6 }); break;
      case 'ui-hover': case 'ui': this.tone(1400, 0.035, { type: 'sine', gain: 0.07 * v }); this.tone(2100, 0.025, { type: 'sine', gain: 0.025 * v }); break;
      case 'ui-ok': this.tone(660, 0.07, { type: 'triangle', gain: 0.12 * v }); this.tone(990, 0.12, { type: 'triangle', gain: 0.12 * v, when: 0.055 }); this.bell(1980, 0.2, 0.04 * v, 0.06); break;
      case 'ui-back': this.tone(520, 0.07, { type: 'triangle', gain: 0.1 * v }); this.tone(380, 0.11, { type: 'triangle', gain: 0.1 * v, when: 0.055 }); break;
      case 'ui-error': this.tone(180, 0.1, { type: 'square', gain: 0.07 * v, filter: { type: 'lowpass', f: 900 } }); this.tone(150, 0.14, { type: 'square', gain: 0.07 * v, when: 0.09, filter: { type: 'lowpass', f: 900 } }); break;
      case 'step': [659, 880, 1319].forEach((f, i) => { this.tone(f, 0.16, { type: 'triangle', gain: 0.14 * v, when: i * 0.07 }); this.bell(f * 2, 0.3, 0.05 * v, i * 0.07); }); break;
      default: break;
    }
  }

  // ------------------------------------------------------------------ music
  setMusicIntensity(x) { this.intensity = clamp(fin(x, 0.55), 0, 1); }
  duckMusic(amount = 0.5, secs = 2) {      // sidechain-style dip on the music; overlapping ducks just extend
    if (!this.ctx || !this.musDuck) return; const t = this.t(), g = this.musDuck.gain;
    g.cancelScheduledValues(t); g.setTargetAtTime(1 - clamp(amount, 0, 0.9), t, 0.03); g.setTargetAtTime(1, t + Math.max(0.05, secs), 0.35);
  }

  startMusic(style = 'menu') {
    if (!this.ensure()) return;
    this.stopMusic();
    const c = this.ctx, S = MUSIC[style] || MUSIC.race, isMenu = style === 'menu';
    this.tempoMul = 1; this.intensity = isMenu ? 0.42 : 0.55;
    const rnd = mulberry(hashStr(style)), out = c.createGain(), lp = c.createBiquadFilter(), sc = c.createGain();
    lp.type = 'lowpass'; lp.frequency.value = 8500; lp.Q.value = 0.5; out.gain.value = 0; out.gain.setTargetAtTime(0.55, c.currentTime, 0.4); out.connect(lp); lp.connect(this.musDuck); sc.connect(out);
    const dl = c.createDelay(1.5), fb = c.createGain(), dlp = c.createBiquadFilter(), dsend = c.createGain(); dlp.type = 'lowpass'; dlp.frequency.value = 2600; fb.gain.value = 0.36; dsend.gain.value = 0.3;
    dl.delayTime.value = (60 / S.bpm) * 0.75; dsend.connect(dl); dl.connect(dlp); dlp.connect(fb); fb.connect(dl); dlp.connect(sc);
    const m = { out, sc, dsend, dl, S, alive: true, step: 0, next: c.currentTime + 0.12, rnd, style, nodes: [dl, fb, dlp, dsend, sc, lp] };
    // melody: rhythm motif repeats every bar; pitches random-walk through the scale, landing on chord tones on the strong beats
    const sc2 = []; for (const oct of [0, 12]) for (const d of S.scale) sc2.push(d + oct);
    const mask = Array.from({ length: 16 }, (_, s) => s % 4 === 0 || rnd() > S.rest); let idx = 3; m.lead = [];
    for (let bar = 0; bar < 4; bar++) {
      const ch = S.prog[bar % S.prog.length], ct = ch.q.map((q) => (((ch.r + q) % 12) + 12) % 12), row = [];
      for (let s = 0; s < 16; s++) {
        if (!mask[s] || (bar === 3 && s >= 14)) { row.push(null); continue; }
        if (s % 4 === 0) { const c2 = sc2.map((n, i) => [i, Math.abs(i - idx) + rnd() * 1.2]).filter(([i]) => ct.includes(((sc2[i] % 12) + 12) % 12)).sort((a, b) => a[1] - b[1]); if (c2.length) idx = c2[0][0]; }
        else idx = clamp(idx + [-2, -1, -1, 0, 1, 1, 2][Math.floor(rnd() * 7)], 0, sc2.length - 1);
        row.push(sc2[idx]);
      }
      m.lead.push(row);
    }
    this.music = m;
    const tick = () => {
      if (!m.alive) return;
      const stepDur = (60 / (S.bpm * this.tempoMul)) / 4;
      while (m.next < c.currentTime + 0.45) { this._musicStep(m, m.step, m.next, stepDur); m.next += stepDur * (S.swing ? (m.step % 2 === 0 ? 1 + S.swing : 1 - S.swing) : 1); m.step++; }
      if (this.autoTick) m.timer = setTimeout(tick, 100);
    };
    m.tick = tick; tick();
    m.stop = () => {
      m.alive = false; clearTimeout(m.timer); const t = c.currentTime; out.gain.cancelScheduledValues(t); out.gain.setTargetAtTime(0, t, 0.25);
      setTimeout(() => { try { out.disconnect(); m.nodes.forEach((n) => n.disconnect()); } catch (_) {} }, 1500);
    };
  }
  startMusicOnce(style) { if (!this.music || this.music.style !== style) this.startMusic(style); }
  stopMusic() { if (this.music) { this.music.stop(); this.music = null; } }

  _musicStep(m, step, when, sd) {
    const S = m.S, c = this.ctx, bar = Math.floor(step / 16) % S.prog.length, pos = step % 16, ch = S.prog[bar], I = this.intensity;
    const w = when - c.currentTime, out = m.out, sc = m.sc, beat = sd * 4, root = S.root, dr = S.drums, k = dr.k[pos], sn = dr.s[pos], h = dr.h[pos];
    if (k !== '.' && I > (S.kickMin ?? 0.05)) this._kick(w, out, 0.5 * (k === 'x' ? 1 : 0.6), sc, I > 0.3 ? 0.55 : 0.8);
    if (sn !== '.' && I > 0.25) this._snare(w, out, sn === 'c' ? 'clap' : 'snare', sn === 'g' ? 0.45 : 0.7);
    if (h !== '.' && I > 0.2) this._hat(w, out, h === 'o', h === 'o' ? 0.5 : h === 'x' ? 0.7 : 0.4);
    if (I > 0.85 && pos % 2 === 1 && h === '.') this._hat(w, out, false, 0.3, 8500);
    if (S.shaker && I > 0.35 && pos % 2 === 1) this._hat(w, out, false, 0.28, 9500);
    const bp = S.bass[pos];
    if (bp != null && bp !== '.' && I > 0.12) this._bass(w, sc, root + ch.r + ({ r: 0, o: 12, f: 7, b: 10, t: 3, T: 4, s: 5 }[bp] ?? 0), (S.bassLen ?? 1.7) * sd, S.bassType || 'sawtooth', 0.22);
    if (S.pad && pos === 0 && I > 0.1) ch.q.forEach((q, i) => this._pad(w, sc, root + 24 + ch.r + q, beat * 15.2 * (S.padLen ?? 1), 0.03, i % 2 ? 0.45 : -0.45));
    if (S.stab && S.stab.includes(pos) && I > 0.38) ch.q.forEach((q) => this._stab(w, sc, root + 24 + ch.r + q, sd * 2.2, 0.04));
    if (S.arp && I > 0.5 && pos % (S.arpEvery || 1) === 0) {
      const seq = ch.q.concat(ch.q.map((q) => q + 12)), n = seq[(step >> (S.arpEvery === 2 ? 1 : 0)) % seq.length];
      this._pluck(w, sc, root + 36 + ch.r + n, sd * 1.8, 0.045, S.arpType || 'triangle', m.dsend);
    }
    if (S.lead && I > 0.68) { const n = m.lead[bar % m.lead.length][pos]; if (n != null) this._lead(w, sc, root + 36 + n, sd * 2.4, S.leadType || 'square', 0.06, m.dsend); }
  }
  _kick(w, out, gain, sc, depth) {
    const c = this.ctx, t = c.currentTime + w, o = c.createOscillator(), g = c.createGain(); o.type = 'sine';
    o.frequency.setValueAtTime(160, t); o.frequency.exponentialRampToValueAtTime(44, t + 0.14); g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(MIN, t + 0.3);
    o.connect(g).connect(out); o.start(t); o.stop(t + 0.32);
    const n = c.createBufferSource(); n.buffer = this.noiseBuf; n.loop = true; const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 3000; const ng = c.createGain(); ng.gain.setValueAtTime(gain * 0.25, t); ng.gain.exponentialRampToValueAtTime(MIN, t + 0.02);
    n.connect(f).connect(ng).connect(out); n.start(t, Math.random()); n.stop(t + 0.03);
    const p = sc.gain; p.setValueAtTime(1, t); p.linearRampToValueAtTime(depth, t + 0.012); p.setTargetAtTime(1, t + 0.02, 0.09);      // sidechain pump
  }
  _snare(w, out, kind, gain) {
    const c = this.ctx, t = c.currentTime + w;
    const n = c.createBufferSource(); n.buffer = this.noiseBuf; n.loop = true; const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = kind === 'clap' ? 1500 : 2100; f.Q.value = 0.7; const g = c.createGain();
    if (kind === 'clap') { g.gain.setValueAtTime(MIN, t); for (let i = 0; i < 3; i++) { g.gain.linearRampToValueAtTime(gain * 0.45, t + i * 0.011 + 0.002); g.gain.linearRampToValueAtTime(0.02, t + i * 0.011 + 0.01); } g.gain.linearRampToValueAtTime(gain * 0.4, t + 0.036); g.gain.exponentialRampToValueAtTime(MIN, t + 0.2); }
    else { g.gain.setValueAtTime(gain * 0.5, t); g.gain.exponentialRampToValueAtTime(MIN, t + 0.17); const o = c.createOscillator(), og = c.createGain(); o.type = 'triangle'; o.frequency.setValueAtTime(220, t); o.frequency.exponentialRampToValueAtTime(150, t + 0.08); og.gain.setValueAtTime(gain * 0.35, t); og.gain.exponentialRampToValueAtTime(MIN, t + 0.12); o.connect(og).connect(out); o.start(t); o.stop(t + 0.14); }
    n.connect(f).connect(g).connect(out); n.start(t, Math.random()); n.stop(t + 0.25);
  }
  _hat(w, out, open, gain, fc = 7500) {
    const c = this.ctx, t = c.currentTime + w, n = c.createBufferSource(); n.buffer = this.noiseBuf; n.loop = true; const f = c.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = fc; const g = c.createGain(), d = open ? 0.16 : 0.04;
    g.gain.setValueAtTime(gain * 0.16, t); g.gain.exponentialRampToValueAtTime(MIN, t + d); n.connect(f).connect(g).connect(out); n.start(t, Math.random()); n.stop(t + d + 0.02);
  }
  _bass(w, out, midi, len, type, gain) {
    const c = this.ctx, t = c.currentTime + w, f0 = hz(midi), o = c.createOscillator(), o2 = c.createOscillator(), lp = c.createBiquadFilter(), g = c.createGain();
    o.type = type; o2.type = 'sine'; o.frequency.value = f0; o2.frequency.value = f0 * 0.5; lp.type = 'lowpass'; lp.Q.value = 3; lp.frequency.setValueAtTime(f0 * 9, t); lp.frequency.exponentialRampToValueAtTime(f0 * 1.6, t + len * 0.8);
    g.gain.setValueAtTime(MIN, t); g.gain.exponentialRampToValueAtTime(gain, t + 0.008); g.gain.exponentialRampToValueAtTime(MIN, t + len);
    o.connect(lp); o2.connect(g); lp.connect(g); g.connect(out); o.start(t); o2.start(t); o.stop(t + len + 0.05); o2.stop(t + len + 0.05);
  }
  _pad(w, out, midi, len, gain, pan = 0) {
    const c = this.ctx, t = c.currentTime + w, lp = c.createBiquadFilter(), g = c.createGain(); lp.type = 'lowpass'; lp.Q.value = 0.5; lp.frequency.setValueAtTime(700, t); lp.frequency.linearRampToValueAtTime(1800, t + len * 0.6);
    g.gain.setValueAtTime(MIN, t); g.gain.exponentialRampToValueAtTime(gain, t + Math.min(0.6, len * 0.2)); g.gain.setValueAtTime(gain, t + len * 0.7); g.gain.exponentialRampToValueAtTime(MIN, t + len);
    for (const d of [-9, 9]) { const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = hz(midi); o.detune.value = d; o.connect(lp); o.start(t); o.stop(t + len + 0.05); }
    lp.connect(g); if (c.createStereoPanner) { const p = c.createStereoPanner(); p.pan.value = pan; g.connect(p); p.connect(out); } else g.connect(out);
  }
  _stab(w, out, midi, len, gain) {
    const c = this.ctx, t = c.currentTime + w, lp = c.createBiquadFilter(), g = c.createGain(); lp.type = 'lowpass'; lp.Q.value = 1.2; lp.frequency.setValueAtTime(3600, t); lp.frequency.exponentialRampToValueAtTime(600, t + len);
    g.gain.setValueAtTime(MIN, t); g.gain.exponentialRampToValueAtTime(gain, t + 0.005); g.gain.exponentialRampToValueAtTime(MIN, t + len);
    for (const d of [-7, 7]) { const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = hz(midi); o.detune.value = d; o.connect(lp); o.start(t); o.stop(t + len + 0.05); }
    lp.connect(g).connect(out);
  }
  _pluck(w, out, midi, len, gain, type, send) {
    const c = this.ctx, t = c.currentTime + w, o = c.createOscillator(), lp = c.createBiquadFilter(), g = c.createGain(); o.type = type; o.frequency.value = hz(midi);
    lp.type = 'lowpass'; lp.frequency.setValueAtTime(5000, t); lp.frequency.exponentialRampToValueAtTime(900, t + len); g.gain.setValueAtTime(MIN, t); g.gain.exponentialRampToValueAtTime(gain, t + 0.004); g.gain.exponentialRampToValueAtTime(MIN, t + len);
    o.connect(lp).connect(g); g.connect(out); if (send) g.connect(send); o.start(t); o.stop(t + len + 0.05);
  }
  _lead(w, out, midi, len, type, gain, send) {
    const c = this.ctx, t = c.currentTime + w, lp = c.createBiquadFilter(), g = c.createGain(); lp.type = 'lowpass'; lp.Q.value = 1; lp.frequency.setValueAtTime(4200, t); lp.frequency.exponentialRampToValueAtTime(1500, t + len);
    g.gain.setValueAtTime(MIN, t); g.gain.exponentialRampToValueAtTime(gain, t + 0.01); g.gain.exponentialRampToValueAtTime(MIN, t + len);
    for (const d of [-6, 6]) { const o = c.createOscillator(); o.type = type; o.frequency.value = hz(midi); o.detune.value = d; o.connect(lp); o.start(t); o.stop(t + len + 0.05); }
    lp.connect(g); g.connect(out); if (send) g.connect(send);
  }

  suspend() { try { const r = this.ctx && this.ctx.suspend && this.ctx.suspend(); r && r.catch && r.catch(() => {}); } catch (_) {} }
  resume() { try { const r = this.ctx && this.ctx.resume && this.ctx.resume(); r && r.catch && r.catch(() => {}); } catch (_) {} }
}
const A_ok = (a) => !!(a.A && a.A.ai);

// ---------------------------------------------------------------------------- track styles
// drums: 16-char rows (x=hit, g=ghost, .=rest, o=open hat, c=clap). bass: r root, o octave, f fifth, b b7, t m3, T M3, s 4th.
// prog: chord root offset (semitones from key root) + chord tones. lead notes walk through `scale`.
const P = (r, ...q) => ({ r, q });
const MUSIC = {
  menu: { bpm: 92, root: 45, scale: [0, 2, 3, 5, 7, 9, 10], swing: 0.06, rest: 0.55, pad: true, padLen: 1, arp: true, arpEvery: 2, arpType: 'sine', lead: false, kickMin: 0.2, bassType: 'sine', bassLen: 3.2,
    prog: [P(0, 0, 3, 7, 10), P(-4, 0, 4, 7, 11), P(3, 0, 4, 7, 11), P(-2, 0, 4, 7, 9)],
    drums: { k: 'x.......x.......', s: '....g.......g...', h: 'g.g.g.g.g.g.g.g.' }, bass: ['r', null, null, null, null, null, 'f', null, 'r', null, null, null, null, null, 'o', null] },
  race: { bpm: 140, root: 45, scale: [0, 2, 3, 5, 7, 8, 10], rest: 0.45, pad: true, stab: [2, 6, 10, 14], arp: true, lead: true, leadType: 'sawtooth',
    prog: [P(0, 0, 3, 7), P(-4, 0, 4, 7), P(3, 0, 4, 7), P(-2, 0, 4, 7)],
    drums: { k: 'x...x...x...x...', s: '....x.......x...', h: 'x.xox.xox.xox.xo' }, bass: ['r', null, 'r', 'o', 'r', null, 'r', 'f', 'r', null, 'r', 'o', 'r', null, 'f', 'r'] },
  stadium: { bpm: 142, root: 40, scale: [0, 3, 5, 7, 10], rest: 0.4, pad: false, stab: [0, 3, 6, 10, 12], arp: false, lead: true, leadType: 'sawtooth', bassType: 'square',
    prog: [P(0, 0, 7, 12), P(-4, 0, 7, 12), P(3, 0, 7, 12), P(-2, 0, 7, 12)],
    drums: { k: 'x..x..x.x..x..x.', s: '....c.......c...', h: 'x.x.x.x.x.x.x.xo' }, bass: ['r', 'r', null, 'r', null, 'r', 'o', null, 'r', 'r', null, 'r', null, 'r', 'f', null] },
  desert: { bpm: 128, root: 38, scale: [0, 1, 4, 5, 7, 8, 10], rest: 0.4, pad: true, stab: [3, 7, 11, 15], arp: true, arpType: 'sawtooth', lead: true, leadType: 'triangle', shaker: true,
    prog: [P(0, 0, 4, 7), P(1, 0, 4, 7), P(0, 0, 4, 7), P(-2, 0, 4, 7)],
    drums: { k: 'x.....x.x.......', s: '....x.......x..g', h: 'g.x.g.x.g.x.g.xo' }, bass: ['r', null, null, 'r', null, 'o', null, null, 'r', null, 'f', null, 'r', null, 'b', null] },
  winter: { bpm: 116, root: 43, scale: [0, 2, 4, 7, 9], rest: 0.5, pad: true, padLen: 1, arp: true, arpEvery: 1, arpType: 'sine', lead: true, leadType: 'sine', swing: 0.03, bassType: 'sine', bassLen: 2.4,
    prog: [P(0, 0, 4, 7, 14), P(-3, 0, 4, 7, 11), P(5, 0, 4, 7, 14), P(7, 0, 4, 7, 11)],
    drums: { k: 'x...x...x...x...', s: '........x.......', h: '..x...x...x...x.' }, bass: ['r', null, null, null, 'f', null, null, null, 'r', null, null, null, 'o', null, null, null] },
  beach: { bpm: 122, root: 41, scale: [0, 2, 4, 7, 9], rest: 0.4, pad: true, stab: [3, 6, 11, 14], arp: true, arpEvery: 2, arpType: 'triangle', lead: true, leadType: 'triangle', swing: 0.1, shaker: true,
    prog: [P(0, 0, 4, 7, 11), P(-3, 0, 4, 7, 9), P(5, 0, 4, 7, 11), P(7, 0, 4, 7, 10)],
    drums: { k: 'x...x...x...x..g', s: '....c.......c...', h: '..x...x...x...x.' }, bass: ['r', null, 'o', null, 'r', null, 'f', null, 'r', null, 'o', null, 'T', null, 'f', null] },
  forest: { bpm: 112, root: 40, scale: [0, 2, 3, 5, 7, 9, 10], rest: 0.5, pad: true, stab: [6, 14], arp: true, arpEvery: 2, arpType: 'triangle', lead: true, leadType: 'triangle', shaker: true,
    prog: [P(0, 0, 3, 7), P(5, 0, 4, 7), P(-2, 0, 4, 7), P(3, 0, 4, 7)],
    drums: { k: 'x.....x...x.....', s: '....x.......x...', h: 'x.x.x.x.x.x.x.x.' }, bass: ['r', null, null, 'r', null, 'f', null, null, 'r', null, 'o', null, null, 'f', null, 'r'] },
  city: { bpm: 132, root: 36, scale: [0, 3, 5, 6, 7, 10], rest: 0.35, pad: true, stab: [2, 10], arp: true, arpEvery: 1, arpType: 'sawtooth', lead: true, leadType: 'sawtooth',
    prog: [P(0, 0, 3, 7, 10), P(-4, 0, 4, 7), P(3, 0, 4, 7), P(-2, 0, 4, 7)],
    drums: { k: 'x...x...x...x...', s: '....c.......c...', h: 'x.xox.xox.xox.xo' }, bass: ['r', 'r', 'o', 'r', 'r', 'r', 'o', 'r', 'r', 'r', 'o', 'r', 'f', 'r', 'o', 'f'] },
};
