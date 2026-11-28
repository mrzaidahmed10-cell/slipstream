// Slipstream audio: sample-based engine with a gearbox model, tyre/wind/impact layers, positional AI engines,
// polished synthesized sfx on a reverb + limiter bus, and a layered generative soundtrack.
//
// PUBLIC API (kept from v1): ensure(), setVolumes({master,sfx,music}), startEngine(), stopEngine(),
//   updateEngine(speedRatio, throttle, boosting, drifting, offroad [, extra]), sfx(name, params),
//   startMusic(style), startMusicOnce(style), stopMusic(), suspend(), resume(), tone(), noise().
//
// OPTIONAL ADDITIONS
//   updateEngine(..., extra)  extra = { rpm (0..1, idle~0.18), gear (1..6), slip (lateral m/s, abs),
//                                       surface ('road'|'kerb'|'off'), zone ('ice'|'sand'|'wet'|null), brake (0..1) }
//     Without extra.rpm/gear the engine derives rpm + gear from speedRatio with an internal 5-speed gearbox.
//   updateOthers(list)        list = [{ dist (m), rel (closing speed m/s, + = approaching), rpm (0..1), pan (-1..1) }];
//                             the 3 nearest karts get an engine voice with distance filtering + Doppler.
//   setMusicIntensity(0..1)   layers drums/bass/stabs/arp/lead in and out. sfx('final-lap') sets it to 1 and speeds up the tempo.
//   duckMusic(amount, secs)   temporary music dip (e.g. for fanfares).
//   sfx names (v1): count go boost tier hop box item-got item-use hit wall bump explosion shield pop lap finish
//                   ui ui-ok ui-back step rocket respawn
//   sfx names (new): ui-hover ui-error final-lap pickup win lose oil mine seeker turbo shift pad drift-spark
//   sfx('count', {n}) n = 3|2|1 picks a distinct pitch (otherwise an internal counter steps 3-2-1; 'go' resets it).
//   sfx('item-use', {item}) item = turbo|triple|oil|mine|seeker|shield.
//   sfx('wall', {power}) scales with impact power.
//   Samples live in /audio (Kenney starter kit, MIT) and load lazily; everything falls back to synthesis if they fail.

const SAMPLE_BASE = new URL('../audio/', import.meta.url);
const SAMPLES = { engine: 'engine.ogg', moto: 'engine-motorcycle.ogg', skid: 'skid.ogg', impact: 'impact.ogg' };

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const fin = (v, d = 0) => (Number.isFinite(v) ? v : d);
const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const hashStr = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
const mulberry = (a) => () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const MIN = 0.0001;

export class Audio {
  constructor() {
    this.ctx = null; this.master = null; this.sfxBus = null; this.musicBus = null; this.engine = null;
    this.vol = { master: 0.8, sfx: 0.9, music: 0.45 };
    this.muted = false; this.music = null; this.noiseBuf = null; this.brownBuf = null;
    this.buf = {}; this.samplesLoading = null; this.autoTick = true; this.intensity = 0.55; this.tempoMul = 1;
    this._countN = 0; this._countT = 0; this._shiftCool = 0;
  }

  // ------------------------------------------------------------------ context + buses
  ensure() {
    if (this.ctx) { if (this.ctx.state === 'suspended' && this.ctx.resume) this.ctx.resume(); return true; }
    const AC = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
    if (!AC) return false;
    try { this.attach(new AC({ latencyHint: 'interactive' })); this.loadSamples(); return true; } catch (e) { return false; }
  }

  // Build the mix graph on any (Offline)AudioContext.
  attach(ctx) {
    this.ctx = ctx; const c = ctx;
    this.master = c.createGain(); this.sfxBus = c.createGain(); this.musicBus = c.createGain(); this.engBus = c.createGain();
    // gentle bus compressor then a soft clipper so nothing ever hard-clips
    const comp = c.createDynamicsCompressor(); comp.threshold.value = -12; comp.knee.value = 14; comp.ratio.value = 6; comp.attack.value = 0.004; comp.release.value = 0.18;
    const clip = c.createWaveShaper(); const curve = new Float32Array(1024); for (let i = 0; i < 1024; i++) { const x = (i / 511.5) - 1; curve[i] = 0.94 * Math.tanh(x * 1.25) / Math.tanh(1.25); } clip.curve = curve;
    this.engBus.connect(this.sfxBus); this.sfxBus.connect(this.master); this.musicBus.connect(this.master);
    this.master.connect(comp); comp.connect(clip); clip.connect(c.destination);
    // convolution-free reverb: 4 damped feedback combs + 2 allpass diffusers
    this.rvIn = c.createGain(); const rvOut = c.createGain(); rvOut.gain.value = 0.55; const sum = c.createGain();
    for (const [t, fb] of [[0.0297, 0.5], [0.0371, 0.48], [0.0411, 0.46], [0.0437, 0.44]]) {
      const d = c.createDelay(0.1); d.delayTime.value = t; const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 3200; const g = c.createGain(); g.gain.value = fb;
      this.rvIn.connect(d); d.connect(lp); lp.connect(g); g.connect(d); lp.connect(sum);
    }
    let node = sum; for (const f of [1100, 2300]) { const ap = c.createBiquadFilter(); ap.type = 'allpass'; ap.frequency.value = f; ap.Q.value = 0.6; node.connect(ap); node = ap; }
    node.connect(rvOut); rvOut.connect(this.master);
    this.sfxSend = c.createGain(); this.sfxSend.gain.value = 0.2; this.sfxBus.connect(this.sfxSend); this.sfxSend.connect(this.rvIn);
    this.musicSend = c.createGain(); this.musicSend.gain.value = 0.16; this.musicBus.connect(this.musicSend); this.musicSend.connect(this.rvIn);
    this.applyVolumes();
    // noise sources
    const len = Math.floor(c.sampleRate * 2);
    this.noiseBuf = c.createBuffer(1, len, c.sampleRate); const d = this.noiseBuf.getChannelData(0); for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.brownBuf = c.createBuffer(1, len, c.sampleRate); const b = this.brownBuf.getChannelData(0); let last = 0; for (let i = 0; i < len; i++) { last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; b[i] = last * 3.5; }
    return true;
  }
  applyVolumes() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, m = this.muted ? 0 : this.vol.master;
    this.master.gain.setTargetAtTime(m, t, 0.02); this.sfxBus.gain.setTargetAtTime(this.vol.sfx, t, 0.02); this.musicBus.gain.setTargetAtTime(this.vol.music, t, 0.02);
  }
  setVolumes(v) { Object.assign(this.vol, v); this.applyVolumes(); }
  t() { return this.ctx.currentTime; }

  // ------------------------------------------------------------------ samples
  loadSamples() {
    if (this.samplesLoading || !this.ctx) return this.samplesLoading;
    const c = this.ctx;
    const one = async (key, file) => {
      const r = await fetch(new URL(file, SAMPLE_BASE)); if (!r.ok) throw new Error(file);
      const ab = await r.arrayBuffer();
      let buf = await new Promise((res, rej) => { const p = c.decodeAudioData(ab, res, rej); if (p && p.catch) p.catch(rej); });
      if (key === 'engine' || key === 'moto') buf = this.loopable(buf, 0.06);
      else if (key === 'skid') buf = this.loopable(buf, 0.12);
      this.buf[key] = buf;
    };
    this.samplesLoading = Promise.all(Object.entries(SAMPLES).map(([k, f]) => one(k, f).catch(() => null))).then(() => {
      if (this.engine) this.attachEngineSamples();
      return this.buf;
    });
    return this.samplesLoading;
  }
  // equal-power crossfade of the tail into the head so a looped sample has no seam click
  loopable(buf, fadeSec) {
    const c = this.ctx, sr = buf.sampleRate, fade = Math.floor(fadeSec * sr), n = buf.length - fade;
    if (n <= fade * 2) return buf;
    const out = c.createBuffer(buf.numberOfChannels, n, sr);
    for (let ch = 0; ch < buf.numberOfChannels; ch++) {
      const s = buf.getChannelData(ch), o = out.getChannelData(ch);
      for (let i = 0; i < n; i++) o[i] = s[i];
      for (let i = 0; i < fade; i++) { const f = i / fade, a = Math.cos(f * Math.PI / 2), b = Math.sin(f * Math.PI / 2); o[i] = s[i] * b + s[n + i] * a; }
    }
    return out;
  }
  // mono-sum helper for sample layers that should sit in the centre
  src(buf, loop = true, offset = 0) { const s = this.ctx.createBufferSource(); s.buffer = buf; s.loop = loop; if (loop) { s.loopStart = 0; s.loopEnd = buf.duration; } s._off = offset; return s; }

  // ------------------------------------------------------------------ engine (player)
  startEngine() {
    if (!this.ensure() || this.engine) return;
    const c = this.ctx, t = c.currentTime, B = this.engBus;
    const g = (v = 0) => { const n = c.createGain(); n.gain.value = v; return n; };
    const bq = (type, f, q = 0.7) => { const n = c.createBiquadFilter(); n.type = type; n.frequency.value = f; n.Q.value = q; return n; };
    const out = g(0); out.connect(B); out.gain.setTargetAtTime(1, t, 0.25);
    const e = { out, rpm: 0.18, load: 0, boost: 0, gear: 1, lastT: t, shiftT: 0, popCd: 0, prevLoad: 0, skid: 0, others: [], nodes: [], samples: false };
    // synthesized body + whine (always present; louder while samples are still loading)
    e.o1 = c.createOscillator(); e.o1.type = 'sawtooth'; e.o2 = c.createOscillator(); e.o2.type = 'square';
    e.synLp = bq('lowpass', 500, 1.5); e.synG = g(0.2);
    const o1g = g(0.55), o2g = g(0.2); e.o1.connect(o1g).connect(e.synLp); e.o2.connect(o2g).connect(e.synLp); e.synLp.connect(e.synG).connect(out);
    e.wh = c.createOscillator(); e.wh.type = 'sine'; e.whG = g(0); e.wh2 = c.createOscillator(); e.wh2.type = 'triangle'; e.wh.connect(e.whG); e.wh2.connect(e.whG); e.whG.connect(out);
    e.nz = c.createBufferSource(); e.nz.buffer = this.noiseBuf; e.nz.loop = true; e.nzF = bq('bandpass', 1500, 0.9); e.nzG = g(0); e.nz.connect(e.nzF).connect(e.nzG).connect(out);
    // wind
    e.wd = c.createBufferSource(); e.wd.buffer = this.noiseBuf; e.wd.loop = true; e.wdF = bq('bandpass', 700, 0.5); e.wdG = g(0); e.wd.connect(e.wdF).connect(e.wdG).connect(out);
    // tyre layers: sample squeal, gravel/sand, wet hiss, ice shimmer, kerb rumble, off-road rumble
    e.sk = null; e.skF = bq('bandpass', 1800, 0.9); e.skG = g(0); e.skF.connect(e.skG).connect(out);
    e.gv = c.createBufferSource(); e.gv.buffer = this.noiseBuf; e.gv.loop = true; e.gvF = bq('bandpass', 900, 0.6); e.gvG = g(0); e.gv.connect(e.gvF).connect(e.gvG).connect(out);
    e.ws = c.createBufferSource(); e.ws.buffer = this.noiseBuf; e.ws.loop = true; e.wsF = bq('highpass', 4200, 0.5); e.wsG = g(0); e.ws.connect(e.wsF).connect(e.wsG).connect(out);
    e.rb = c.createBufferSource(); e.rb.buffer = this.brownBuf; e.rb.loop = true; e.rbF = bq('lowpass', 220, 0.7); e.rbG = g(0); e.rb.connect(e.rbF).connect(e.rbG).connect(out);
    e.kb = c.createOscillator(); e.kb.type = 'square'; e.kbF = bq('lowpass', 260, 1); e.kbG = g(0); e.kb.connect(e.kbF).connect(e.kbG).connect(out);
    [e.o1, e.o2, e.wh, e.wh2, e.kb].forEach((x) => x.start(t)); e.nz.start(t, Math.random()); e.wd.start(t, Math.random()); e.gv.start(t, Math.random()); e.ws.start(t, Math.random()); e.rb.start(t, Math.random());
    this.engine = e;
    this.attachEngineSamples();
  }
  attachEngineSamples() {
    const e = this.engine, c = this.ctx; if (!e) return;
    const t = c.currentTime;
    if (!e.samples && this.buf.engine && this.buf.moto) {
      e.sA = this.src(this.buf.engine); e.sB = this.src(this.buf.moto);
      e.aLp = c.createBiquadFilter(); e.aLp.type = 'lowpass'; e.aLp.frequency.value = 1500; e.aLp.Q.value = 0.6;
      e.bLp = c.createBiquadFilter(); e.bLp.type = 'lowpass'; e.bLp.frequency.value = 1500; e.bLp.Q.value = 0.6;
      e.aG = c.createGain(); e.aG.gain.value = 0; e.bG = c.createGain(); e.bG.gain.value = 0; e.smp = c.createGain(); e.smp.gain.value = 0;
      e.sA.connect(e.aLp).connect(e.aG).connect(e.smp); e.sB.connect(e.bLp).connect(e.bG).connect(e.smp); e.smp.connect(e.out);
      e.sA.start(t, Math.random() * 6); e.sB.start(t, Math.random() * 6);
      e.samples = true; e.synG.gain.setTargetAtTime(0.045, t, 0.3);
    }
    if (!e.sk && this.buf.skid) { e.sk = this.src(this.buf.skid); e.sk.connect(e.skF); e.sk.start(t, Math.random() * 2); }
    // positional AI engines: 3 pooled voices
    if (!e.others.length && this.buf.engine) {
      for (let i = 0; i < 3; i++) {
        const s = this.src(this.buf.engine), lp = c.createBiquadFilter(), g = c.createGain(), pan = c.createStereoPanner ? c.createStereoPanner() : null;
        lp.type = 'lowpass'; lp.frequency.value = 1200; g.gain.value = 0; s.connect(lp).connect(g); if (pan) { g.connect(pan); pan.connect(e.out); } else g.connect(e.out);
        s.playbackRate.value = 1; s.start(t, Math.random() * 7); e.others.push({ s, lp, g, pan });
      }
    }
  }

  updateEngine(speedRatio, throttle, boosting, drifting, offroad, x = {}) {
    const e = this.engine; if (!e || !this.ctx) return;
    const c = this.ctx, t = c.currentTime;
    const dt = clamp(t - e.lastT, 0.004, 0.12); e.lastT = t;
    const sr = clamp(fin(speedRatio), 0, 1.4), thr = clamp(fin(throttle), 0, 1);
    const k = (tau) => 1 - Math.exp(-dt / tau);
    // ---- gearbox + rpm
    let gear, rpmT;
    if (x.rpm != null) { gear = x.gear || e.gear; rpmT = clamp(fin(x.rpm, 0.18), 0.12, 1.05); }
    else {
      const N = 5; gear = e.gear;
      if (sr > gear / N + 0.005 && gear < N) gear++; else if (gear > 1 && sr < (gear - 1) / N - 0.035) gear--;
      const f = clamp(sr * N - (gear - 1), 0, 1.05);
      rpmT = gear === 1 ? 0.18 + 0.82 * Math.pow(f, 0.9) : 0.36 + 0.64 * f;
      if (sr < 0.02) rpmT = thr > 0.1 ? 0.52 : 0.18;       // launch revving / idle
      rpmT *= 1 - 0.07 * (1 - thr);                          // off-throttle sag
    }
    if (gear !== e.gear) {
      const up = gear > e.gear; e.shiftT = up ? 0.15 : 0.1;
      if (up) e.rpm = Math.max(0.2, e.rpm - 0.2); else e.rpm = Math.min(1, e.rpm + 0.14);
      if (t > this._shiftCool) { this._shiftCool = t + 0.18; this.sfx(up ? 'shift' : 'pop', { vol: 0.5 }); }
      e.gear = gear;
    }
    e.rpm += (rpmT - e.rpm) * k(rpmT > e.rpm ? 0.07 : 0.12);
    e.shiftT = Math.max(0, e.shiftT - dt);
    const loadT = thr * (e.shiftT > 0 ? 0.3 : 1);
    e.load += (loadT - e.load) * k(0.07);
    e.boost += ((boosting ? 1 : 0) - e.boost) * k(boosting ? 0.06 : 0.25);
    const rpm = clamp(e.rpm, 0.1, 1.1), load = e.load, boost = e.boost, rn = clamp((rpm - 0.18) / 0.82, 0, 1.1);
    // decel pops on a lift from high revs
    e.popCd = Math.max(0, e.popCd - dt);
    if (e.prevLoad > 0.7 && load < 0.35 && rpm > 0.55 && e.popCd <= 0) {
      e.popCd = 0.8; const n = 1 + Math.floor(Math.random() * 3);
      for (let i = 0; i < n; i++) this.noise(0.05, { gain: 0.07 + 0.08 * rpm, f0: 2600, f1: 900, q: 1.4, when: 0.04 + i * (0.06 + Math.random() * 0.1), bus: this.engBus });
    }
    e.prevLoad = load;
    const T = (p, v, tau = 0.04) => { try { p.setTargetAtTime(fin(v), t, tau); } catch (_) {} };
    // ---- engine layers
    const rate = (0.72 + rn * 2.35) * (1 + 0.055 * boost);
    const hi = smooth(0.42, 0.92, rpm), lowLoad = 0.45 + 0.55 * load;
    if (e.samples) {
      T(e.sA.playbackRate, rate * 0.98, 0.03); T(e.sB.playbackRate, rate * 1.01, 0.03);
      const cut = (650 + rn * 3600 + boost * 800) * (0.4 + 0.6 * lowLoad);
      T(e.aLp.frequency, cut); T(e.bLp.frequency, cut * 1.15);
      const vol = (0.5 + 0.5 * lowLoad) * (e.shiftT > 0 ? 0.6 : 1) * (0.9 + 0.35 * rn);
      T(e.aG.gain, (1 - hi * 0.85) * vol * 0.8, 0.05); T(e.bG.gain, (0.12 + hi * 0.88) * vol * 0.62, 0.05);
      T(e.smp.gain, 0.9, 0.1);
    }
    const F = 32 + rn * 150;
    T(e.o1.frequency, F, 0.03); T(e.o2.frequency, F * 0.5 * (1 + 0.003), 0.03);
    T(e.synLp.frequency, 350 + rn * 1700 + load * 600, 0.05);
    const synBase = e.samples ? 0.045 : 0.2;
    T(e.synG.gain, synBase * (0.5 + 0.8 * load) * (0.6 + 0.6 * rn), 0.06);
    // turbo / supercharger whine rises with rpm and load, flutters on lift
    T(e.wh.frequency, 520 + rn * 2200 + boost * 400, 0.04); T(e.wh2.frequency, (520 + rn * 2200 + boost * 400) * 1.5, 0.04);
    T(e.whG.gain, (0.004 + 0.016 * load * rn * rn + 0.02 * boost) * (e.shiftT > 0 ? 0.2 : 1), 0.05);
    T(e.nzF.frequency, 900 + rn * 2800, 0.06); T(e.nzG.gain, 0.012 + 0.03 * load + 0.07 * boost + 0.02 * rn, 0.06);
    // wind
    T(e.wdF.frequency, 380 + sr * 1900, 0.08); T(e.wdG.gain, 0.003 + 0.17 * Math.pow(sr, 2.1) + 0.04 * boost, 0.08);
    // ---- tyres
    const surf = x.surface || (offroad ? 'off' : 'road'), zone = x.zone || null;
    const slipMs = Math.abs(fin(x.slip, 0));
    let skid = clamp((slipMs - 1.8) / 7, 0, 1); if (drifting) skid = Math.max(skid, 0.5 + 0.2 * clamp(slipMs / 6, 0, 1)); if (x.brake > 0.85 && sr > 0.4) skid = Math.max(skid, 0.25 * x.brake);
    skid *= clamp(sr / 0.14, 0, 1);
    e.skid += (skid - e.skid) * k(skid > e.skid ? 0.05 : 0.12); const sk = e.skid;
    const onRoad = surf !== 'off' && zone !== 'sand';
    const squeal = onRoad ? sk * (zone === 'ice' ? 0.35 : zone === 'wet' ? 0.7 : 1) : 0;
    if (e.sk) T(e.sk.playbackRate, 0.82 + sk * 0.35 + sr * 0.18 + (zone === 'ice' ? 0.25 : 0), 0.05);
    T(e.skF.frequency, 1400 + sk * 1500, 0.06); T(e.skG.gain, squeal * 0.32, 0.04);
    const loose = (surf === 'off' || zone === 'sand') ? clamp(0.25 + sr * 0.9, 0, 1) : sk * 0.15;
    T(e.gvF.frequency, 600 + sr * 900, 0.08); T(e.gvG.gain, loose * (surf === 'off' ? 0.16 : 0.1) * clamp(sr / 0.1, 0, 1), 0.05);
    T(e.wsG.gain, (zone === 'wet' ? 0.07 * Math.pow(sr, 1.2) + sk * 0.06 : 0) + (zone === 'ice' ? sk * 0.05 : 0), 0.08);
    T(e.rbG.gain, (surf === 'off' ? 0.5 * clamp(sr * 1.5, 0, 1) : 0), 0.06);
    T(e.kb.frequency, 22 + sr * 70, 0.03); T(e.kbG.gain, surf === 'kerb' ? 0.08 * clamp(sr * 2, 0, 1) : 0, 0.03);
  }

  // nearest AI engines: [{ dist, rel, rpm, pan }]
  updateOthers(list = []) {
    const e = this.engine; if (!e || !e.others.length) return;
    const t = this.ctx.currentTime, L = (list || []).filter((o) => o && Number.isFinite(o.dist)).sort((a, b) => a.dist - b.dist).slice(0, 3);
    e.others.forEach((v, i) => {
      const o = L[i];
      if (!o) { v.g.gain.setTargetAtTime(0, t, 0.08); return; }
      const d = Math.max(1, o.dist), rpm = clamp(fin(o.rpm, 0.55), 0.12, 1), rn = clamp((rpm - 0.18) / 0.82, 0, 1);
      const dopp = 1 + clamp(fin(o.rel), -45, 45) * 0.0042;
      v.s.playbackRate.setTargetAtTime((0.72 + rn * 2.3) * dopp * (0.94 + i * 0.02), t, 0.05);
      v.g.gain.setTargetAtTime(clamp(0.5 / (1 + Math.pow(d / 9, 1.5)), 0, 0.5), t, 0.06);
      v.lp.frequency.setTargetAtTime(500 + 4500 / (1 + d / 14), t, 0.06);
      if (v.pan) v.pan.pan.setTargetAtTime(clamp(fin(o.pan), -1, 1), t, 0.06);
    });
  }

  stopEngine() {
    const e = this.engine; if (!e || !this.ctx) { this.engine = null; return; }
    const t = this.ctx.currentTime; e.out.gain.cancelScheduledValues(t); e.out.gain.setTargetAtTime(0, t, 0.05);
    const all = [e.o1, e.o2, e.wh, e.wh2, e.kb, e.nz, e.wd, e.gv, e.ws, e.rb, e.sA, e.sB, e.sk, ...e.others.map((o) => o.s)];
    for (const n of all) if (n) { try { n.stop(t + 0.35); } catch (_) {} }
    setTimeout(() => { try { e.out.disconnect(); } catch (_) {} }, 600);
    this.engine = null;
  }

  // ------------------------------------------------------------------ building blocks
  _bus(b) { return b || this.sfxBus; }
  // oscillator note with envelope, optional filter, pan
  tone(freq, dur, { type = 'sine', gain = 0.3, slide = 0, when = 0, bus = null, attack = 0.005, release = null, detune = 0, filter = null, pan = 0, vibrato = 0 } = {}) {
    if (!this.ensure()) return;
    const c = this.ctx, t = this.t() + Math.max(0, when), rel = release ?? dur;
    const o = c.createOscillator(), g = c.createGain(); o.type = type; o.detune.value = detune;
    o.frequency.setValueAtTime(Math.max(10, freq), t); if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq + slide), t + dur);
    g.gain.setValueAtTime(MIN, t); g.gain.exponentialRampToValueAtTime(Math.max(MIN * 2, gain), t + attack); g.gain.exponentialRampToValueAtTime(MIN, t + Math.max(attack + 0.01, rel));
    let n = o;
    if (vibrato) { const l = c.createOscillator(), lg = c.createGain(); l.frequency.value = 5.5; lg.gain.value = vibrato; l.connect(lg).connect(o.frequency); l.start(t); l.stop(t + dur + 0.1); }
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
    out.connect(this._bus(bus)); n.start(t, Math.random() * 1.5); n.stop(t + dur + 0.05);
  }
  play(key, { rate = 1, gain = 0.5, when = 0, offset = 0, dur = null, pan = 0, lp = 0, bus = null } = {}) {
    const b = this.buf[key]; if (!b || !this.ensure()) return false;
    const c = this.ctx, t = this.t() + Math.max(0, when);
    const s = c.createBufferSource(); s.buffer = b; s.playbackRate.value = rate; const g = c.createGain(); g.gain.value = gain;
    let n = s; if (lp) { const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = lp; n.connect(f); n = f; }
    n.connect(g); let out = g; if (pan && c.createStereoPanner) { const p = c.createStereoPanner(); p.pan.value = pan; g.connect(p); out = p; }
    out.connect(this._bus(bus)); s.start(t, offset); if (dur) { g.gain.setTargetAtTime(0, t + dur * 0.7, dur * 0.12); s.stop(t + dur + 0.1); }
    return true;
  }
  bell(f, dur = 0.5, gain = 0.2, when = 0, bus = null) {
    this.tone(f, dur, { type: 'sine', gain, when, bus, attack: 0.002 });
    this.tone(f * 2.76, dur * 0.5, { type: 'sine', gain: gain * 0.35, when, bus, attack: 0.002 });
    this.tone(f * 5.4, dur * 0.25, { type: 'sine', gain: gain * 0.12, when, bus, attack: 0.002 });
  }
  // brass-ish stab: detuned saws through a sweeping lowpass
  brass(f, dur, gain = 0.14, when = 0, bus = null) {
    for (const d of [-9, 0, 9]) this.tone(f, dur, { type: 'sawtooth', gain: gain / 2, when, bus, attack: 0.03, release: dur, detune: d, filter: { type: 'lowpass', f: f * 1.5, fEnd: f * 5, q: 0.7 } });
  }
  thump(f = 70, dur = 0.3, gain = 0.5, when = 0) { this.tone(f * 2.2, dur, { type: 'sine', gain, when, slide: -f * 1.45, attack: 0.002 }); }

  // ------------------------------------------------------------------ sfx
  sfx(name, p = {}) {
    if (!this.ensure()) return;
    const v = p.vol ?? 1, t = this.t();
    switch (name) {
      // --- countdown / race flow
      case 'count': {
        if (t - this._countT > 4) this._countN = 0; this._countT = t;
        const n = p.n ?? (3 - this._countN++); const f = { 3: 392, 2: 440, 1: 494 }[n] || 440;
        this.tone(f, 0.28, { type: 'sine', gain: 0.3 * v, attack: 0.004 }); this.tone(f * 2, 0.2, { type: 'triangle', gain: 0.1 * v }); this.tone(f * 0.5, 0.3, { type: 'sine', gain: 0.12 * v }); break;
      }
      case 'go': {
        this._countN = 0;
        for (const [f, d] of [[1047, 0], [1319, 0.0], [1568, 0.0], [2093, 0.0]]) this.tone(f, 0.7, { type: 'triangle', gain: 0.17 * v, when: d, attack: 0.004 });
        this.tone(523, 0.7, { type: 'sine', gain: 0.22 * v }); this.bell(2637, 0.8, 0.08 * v); this.noise(0.35, { gain: 0.12 * v, f0: 3000, f1: 8000, type: 'highpass', q: 0.4 }); break;
      }
      case 'final-lap': {
        [[659, 0], [784, 0.1], [988, 0.2], [1319, 0.3]].forEach(([f, w]) => { this.tone(f, 0.22, { type: 'square', gain: 0.1 * v, when: w, filter: { type: 'lowpass', f: 3000, q: 0.5 } }); this.bell(f * 2, 0.4, 0.07 * v, w); });
        this.tone(330, 0.6, { type: 'sawtooth', gain: 0.1 * v, when: 0.3, filter: { f: 900, type: 'lowpass' } });
        this.setMusicIntensity(1); this.tempoMul = 1.07; break;
      }
      case 'lap': for (const [f, w] of [[784, 0], [988, 0.1], [1175, 0.2]]) { this.bell(f, 0.45, 0.16 * v, w); this.tone(f, 0.12, { type: 'triangle', gain: 0.08 * v, when: w }); } break;
      case 'finish': case 'win': {
        this.duckMusic(0.5, 3.2);
        [[523, 0.0, 0.3], [659, 0.15, 0.3], [784, 0.3, 0.3], [1047, 0.45, 0.9]].forEach(([f, w, d]) => this.brass(f, d + 0.1, 0.13 * v, w));
        [[523, 0.45], [659, 0.45], [784, 0.45], [1047, 0.45]].forEach(([f, w]) => this.tone(f * 0.5, 1.0, { type: 'triangle', gain: 0.07 * v, when: w }));
        this.thump(60, 0.45, 0.4 * v, 0); this.thump(60, 0.55, 0.4 * v, 0.45); this.noise(0.7, { gain: 0.1 * v, f0: 5000, f1: 9000, type: 'highpass', when: 0.45, q: 0.3 });
        [1047, 1319, 1568, 2093, 1568, 2093].forEach((f, i) => this.bell(f, 0.5, 0.1 * v, 0.75 + i * 0.09)); break;
      }
      case 'lose': [392, 349, 311, 262].forEach((f, i) => this.tone(f, 0.38, { type: 'triangle', gain: 0.16 * v, when: i * 0.2, filter: { type: 'lowpass', f: 1800 } })); break;
      // --- driving
      case 'boost': case 'turbo': case 'pad':
        this.noise(0.8, { gain: 0.3 * v, f0: 500, f1: 5200, q: 0.7, attack: 0.06 }); this.tone(180, 0.6, { type: 'sawtooth', gain: 0.1 * v, slide: 700, filter: { type: 'lowpass', f: 1500, q: 1 } });
        this.tone(1200, 0.35, { type: 'sine', gain: 0.06 * v, slide: 1800, when: 0.05 }); this.thump(55, 0.25, 0.25 * v); break;
      case 'rocket': this.noise(1.0, { gain: 0.34 * v, f0: 400, f1: 4800, q: 0.6, attack: 0.08 }); this.tone(120, 0.9, { type: 'sawtooth', gain: 0.12 * v, slide: 900, filter: { type: 'lowpass', f: 2000 } }); this.thump(50, 0.4, 0.35 * v, 0.05); break;
      case 'tier': {
        const n = p.tier || 1, f = [660, 880, 1175][clamp(n - 1, 0, 2)];
        this.tone(f, 0.16, { type: 'triangle', gain: 0.15 * v }); this.bell(f * 2, 0.3, 0.1 * v, 0.02); if (n >= 3) { this.bell(f * 3, 0.4, 0.08 * v, 0.06); this.noise(0.2, { gain: 0.08 * v, f0: 5000, f1: 9000, type: 'highpass' }); } break;
      }
      case 'drift-spark': this.noise(0.06, { gain: 0.08 * v, f0: 6000, f1: 3000, type: 'highpass' }); break;
      case 'hop': this.thump(90, 0.12, 0.2 * v); this.tone(300, 0.1, { type: 'sine', gain: 0.09 * v, slide: 250 }); this.noise(0.08, { gain: 0.06 * v, f0: 2500, f1: 800 }); break;
      case 'shift': this.noise(0.035, { gain: 0.07 * v, f0: 3000, f1: 1800, q: 1.2 }); this.thump(110, 0.07, 0.07 * v); break;
      case 'respawn': this.tone(300, 0.45, { type: 'sine', gain: 0.14 * v, slide: 900 }); [1047, 1319, 1568].forEach((f, i) => this.bell(f, 0.35, 0.08 * v, 0.1 + i * 0.07)); this.noise(0.35, { gain: 0.08 * v, f0: 600, f1: 4000 }); break;
      // --- impacts
      case 'wall': {
        const pw = clamp((p.power ?? 8) / 12, 0.15, 1.4);
        if (!this.play('impact', { gain: 0.5 * pw * v, rate: 0.95 + Math.random() * 0.12 })) this.noise(0.18, { gain: 0.3 * pw * v, f0: 900, f1: 150 });
        this.thump(70, 0.22, 0.4 * pw * v); this.noise(0.14, { gain: 0.14 * pw * v, f0: 3200, f1: 700, q: 1.2 }); break;
      }
      case 'bump': this.thump(95, 0.1, 0.22 * v); this.noise(0.09, { gain: 0.13 * v, f0: 1400, f1: 400 }); this.tone(520, 0.06, { type: 'square', gain: 0.03 * v, slide: -200 }); break;
      case 'hit': {
        this.play('impact', { gain: 0.6 * v, rate: 0.8 }); this.noise(0.55, { gain: 0.4 * v, f0: 2200, f1: 120, q: 0.5 });
        this.tone(260, 0.6, { type: 'sawtooth', gain: 0.16 * v, slide: -200, filter: { type: 'lowpass', f: 1200 } }); this.thump(60, 0.4, 0.4 * v);
        [0, 1, 2].forEach((i) => this.tone(880 - i * 140, 0.1, { type: 'square', gain: 0.04 * v, when: 0.12 + i * 0.07 })); break;
      }
      case 'explosion': {
        this.play('impact', { gain: 0.8 * v, rate: 0.55 }); this.noise(1.3, { gain: 0.6 * v, f0: 1600, f1: 60, q: 0.4, type: 'lowpass', attack: 0.005 });
        this.noise(0.5, { gain: 0.3 * v, f0: 5000, f1: 400, q: 0.5, type: 'highpass' }); this.thump(48, 0.9, 0.7 * v);
        for (let i = 0; i < 6; i++) this.noise(0.05, { gain: 0.1 * v, f0: 3000, f1: 1000, q: 1.5, when: 0.25 + i * 0.09 + Math.random() * 0.06 }); break;
      }
      case 'mine': this.tone(1760, 0.05, { type: 'square', gain: 0.07 * v }); this.tone(1760, 0.05, { type: 'square', gain: 0.07 * v, when: 0.1 }); this.thump(120, 0.1, 0.2 * v); this.noise(0.08, { gain: 0.1 * v, f0: 2500, f1: 900, q: 2 }); break;
      case 'oil': this.tone(330, 0.2, { type: 'sine', gain: 0.2 * v, slide: -200 }); this.noise(0.25, { gain: 0.14 * v, f0: 900, f1: 200, type: 'lowpass' }); this.tone(200, 0.12, { type: 'sine', gain: 0.12 * v, slide: 250, when: 0.1 }); break;
      case 'seeker': this.noise(0.7, { gain: 0.2 * v, f0: 800, f1: 4200, q: 1.2, attack: 0.05 }); this.tone(400, 0.6, { type: 'sawtooth', gain: 0.07 * v, slide: 1200, filter: { type: 'bandpass', f: 1500, q: 2 } }); this.thump(90, 0.15, 0.2 * v); break;
      // --- pickups / items
      case 'box': [880, 1109, 1319, 1760].forEach((f, i) => { this.tone(f, 0.1, { type: 'triangle', gain: 0.09 * v, when: i * 0.05 }); this.bell(f * 2, 0.25, 0.04 * v, i * 0.05); }); break;
      case 'pickup': case 'item-got': this.bell(1320, 0.4, 0.14 * v); this.bell(1760, 0.5, 0.13 * v, 0.09); this.tone(660, 0.18, { type: 'triangle', gain: 0.08 * v }); break;
      case 'item-use': {
        const it = p.item;
        if (it === 'turbo') this.sfx('turbo', { vol: v * 0.9 }); else if (it === 'triple') [0, 0.12, 0.24].forEach((w) => this.tone(500, 0.14, { type: 'square', gain: 0.1 * v, slide: 400, when: w, filter: { type: 'lowpass', f: 2200 } }));
        else if (it === 'oil') this.sfx('oil', { vol: v }); else if (it === 'mine') this.sfx('mine', { vol: v }); else if (it === 'seeker') this.sfx('seeker', { vol: v }); else if (it === 'shield') this.sfx('shield', { vol: v });
        else { this.tone(500, 0.14, { type: 'square', gain: 0.1 * v, slide: 300, filter: { type: 'lowpass', f: 2500 } }); this.noise(0.12, { gain: 0.1 * v, f0: 2000, f1: 5000 }); }
        break;
      }
      case 'shield': this.tone(500, 0.5, { type: 'sine', gain: 0.14 * v, slide: 900, attack: 0.04 }); this.bell(1400, 0.5, 0.08 * v, 0.1); this.noise(0.4, { gain: 0.07 * v, f0: 2000, f1: 7000, type: 'highpass', attack: 0.08 }); break;
      case 'pop': this.tone(900, 0.07, { type: 'sine', gain: 0.18 * v, slide: -600 }); this.noise(0.12, { gain: 0.16 * v, f0: 5000, f1: 1200, q: 0.6 }); break;
      // --- UI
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
  duckMusic(amount = 0.5, secs = 2) {
    if (!this.ctx) return; const t = this.t(), g = this.musicBus.gain, base = this.vol.music;
    g.cancelScheduledValues(t); g.setTargetAtTime(base * (1 - clamp(amount, 0, 1)), t, 0.05); g.setTargetAtTime(base, t + secs, 0.5);
  }

  startMusic(style = 'menu') {
    if (!this.ensure()) return;
    this.stopMusic();
    const c = this.ctx, S = MUSIC[style] || MUSIC.race, isMenu = style === 'menu';
    this.tempoMul = 1; this.intensity = isMenu ? 0.42 : 0.55;
    const rnd = mulberry(hashStr(style)), out = c.createGain(); out.gain.value = 0; out.gain.setTargetAtTime(1, c.currentTime, 0.4); out.connect(this.musicBus);
    // feedback delay for lead/arp
    const dl = c.createDelay(1.5), fb = c.createGain(), dlp = c.createBiquadFilter(), dsend = c.createGain(); dlp.type = 'lowpass'; dlp.frequency.value = 2600; fb.gain.value = 0.38; dsend.gain.value = 0.3;
    dl.delayTime.value = (60 / S.bpm) * 0.75; dsend.connect(dl); dl.connect(dlp); dlp.connect(fb); fb.connect(dl); dlp.connect(out);
    const m = { out, dsend, dl, S, alive: true, step: 0, next: c.currentTime + 0.12, rnd, style, nodes: [dl, fb, dlp, dsend] };
    // deterministic lead phrase per style: 4 bars x 16 steps of scale degrees (or -1 rest)
    m.lead = [];
    for (let bar = 0; bar < 4; bar++) {
      const ch = S.prog[bar % S.prog.length], row = [];
      for (let s = 0; s < 16; s++) {
        const strong = s % 4 === 0;
        if (!strong && rnd() < S.rest) { row.push(null); continue; }
        const tones = strong ? ch.q.map((q) => q + ch.r) : S.scale.map((q) => q + ch.r * 0);
        const pick = tones[Math.floor(rnd() * tones.length)];
        row.push(pick + (rnd() < 0.3 ? 12 : 0));
      }
      if (bar === 3) { row[12] = ch.q[0] + ch.r; row[14] = null; row[15] = null; }
      m.lead.push(row);
    }
    this.music = m; m.style = style;
    const tick = () => {
      if (!m.alive) return;
      const stepDur = (60 / (S.bpm * this.tempoMul)) / 4;
      while (m.next < c.currentTime + 0.45) { this._musicStep(m, m.step, m.next, stepDur); const sw = S.swing && m.step % 2 === 1 ? 0 : 0; m.next += stepDur * (S.swing ? (m.step % 2 === 0 ? 1 + S.swing : 1 - S.swing) : 1) + sw; m.step++; }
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
    const w = when - c.currentTime, out = m.out, beat = sd * 4, root = S.root;
    const dr = S.drums, k = dr.k[pos], sn = dr.s[pos], h = dr.h[pos];
    // drums (gate by intensity so the track builds)
    if (k !== '.' && I > (S.kickMin ?? 0.05)) this._kick(w, out, 0.55 * (k === 'x' ? 1 : 0.6));
    if (sn !== '.' && I > 0.25) this._snare(w, out, sn === 'c' ? 'clap' : 'snare', sn === 'g' ? 0.5 : 0.75);
    if (h !== '.' && I > 0.2) this._hat(w, out, h === 'o', h === 'o' ? 0.5 : h === 'x' ? 0.7 : 0.4);
    if (I > 0.85 && pos % 2 === 1 && h === '.') this._hat(w, out, false, 0.3, 8500);   // final-lap 16ths
    if (S.shaker && I > 0.35 && pos % 2 === 1) this._hat(w, out, false, 0.28, 9500);
    // bass
    const bp = S.bass[pos];
    if (bp != null && bp !== '.' && I > 0.12) {
      const off = { r: 0, o: 12, f: 7, b: 10, t: 3, T: 4, s: 5 }[bp] ?? 0, len = (S.bassLen ?? 1.7) * sd;
      this._bass(w, out, root + ch.r + off, len, S.bassType || 'sawtooth', 0.26);
    }
    // chord layer
    if (S.pad && pos === 0 && I > 0.1) ch.q.forEach((q) => this._pad(w, out, root + 24 + ch.r + q, beat * 15.2 * (S.padLen ?? 1), 0.034));
    if (S.stab && S.stab.includes(pos) && I > 0.38) ch.q.forEach((q) => this._stab(w, out, root + 24 + ch.r + q, sd * 2.2, 0.045));
    // arp
    if (S.arp && I > 0.5 && pos % (S.arpEvery || 1) === 0) {
      const seq = ch.q.concat(ch.q.map((q) => q + 12)), n = seq[(step >> (S.arpEvery === 2 ? 1 : 0)) % seq.length];
      this._pluck(w, out, root + 36 + ch.r + n, sd * 1.8, 0.05, S.arpType || 'triangle', m.dsend);
    }
    // lead phrase
    if (S.lead && I > 0.68) {
      const n = m.lead[bar % m.lead.length][pos];
      if (n != null) this._lead(w, out, root + 36 + ch.r + n, sd * 2.4, S.leadType || 'square', 0.07, m.dsend);
    }
  }
  _g(v, t, out) { const g = this.ctx.createGain(); g.gain.setValueAtTime(MIN, t); return g; }
  _kick(w, out, gain) {
    const c = this.ctx, t = c.currentTime + w, o = c.createOscillator(), g = c.createGain(); o.type = 'sine';
    o.frequency.setValueAtTime(160, t); o.frequency.exponentialRampToValueAtTime(44, t + 0.14); g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(MIN, t + 0.3);
    o.connect(g).connect(out); o.start(t); o.stop(t + 0.32);
    const n = c.createBufferSource(); n.buffer = this.noiseBuf; const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 3000; const ng = c.createGain(); ng.gain.setValueAtTime(gain * 0.25, t); ng.gain.exponentialRampToValueAtTime(MIN, t + 0.02);
    n.connect(f).connect(ng).connect(out); n.start(t, Math.random()); n.stop(t + 0.03);
  }
  _snare(w, out, kind, gain) {
    const c = this.ctx, t = c.currentTime + w;
    const n = c.createBufferSource(); n.buffer = this.noiseBuf; const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = kind === 'clap' ? 1500 : 2100; f.Q.value = 0.7; const g = c.createGain();
    if (kind === 'clap') { g.gain.setValueAtTime(MIN, t); for (let i = 0; i < 3; i++) { g.gain.linearRampToValueAtTime(gain * 0.45, t + i * 0.011 + 0.002); g.gain.linearRampToValueAtTime(0.02, t + i * 0.011 + 0.01); } g.gain.linearRampToValueAtTime(gain * 0.4, t + 0.036); g.gain.exponentialRampToValueAtTime(MIN, t + 0.2); }
    else { g.gain.setValueAtTime(gain * 0.5, t); g.gain.exponentialRampToValueAtTime(MIN, t + 0.17); const o = c.createOscillator(), og = c.createGain(); o.type = 'triangle'; o.frequency.setValueAtTime(220, t); o.frequency.exponentialRampToValueAtTime(150, t + 0.08); og.gain.setValueAtTime(gain * 0.35, t); og.gain.exponentialRampToValueAtTime(MIN, t + 0.12); o.connect(og).connect(out); o.start(t); o.stop(t + 0.14); }
    n.connect(f).connect(g).connect(out); n.start(t, Math.random()); n.stop(t + 0.25);
  }
  _hat(w, out, open, gain, fc = 7500) {
    const c = this.ctx, t = c.currentTime + w, n = c.createBufferSource(); n.buffer = this.noiseBuf; const f = c.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = fc; const g = c.createGain(), d = open ? 0.16 : 0.04;
    g.gain.setValueAtTime(gain * 0.16, t); g.gain.exponentialRampToValueAtTime(MIN, t + d); n.connect(f).connect(g).connect(out); n.start(t, Math.random()); n.stop(t + d + 0.02);
  }
  _bass(w, out, midi, len, type, gain) {
    const c = this.ctx, t = c.currentTime + w, f0 = hz(midi), o = c.createOscillator(), o2 = c.createOscillator(), lp = c.createBiquadFilter(), g = c.createGain();
    o.type = type; o2.type = 'sine'; o.frequency.value = f0; o2.frequency.value = f0 * 0.5; lp.type = 'lowpass'; lp.Q.value = 3; lp.frequency.setValueAtTime(f0 * 9, t); lp.frequency.exponentialRampToValueAtTime(f0 * 1.6, t + len * 0.8);
    g.gain.setValueAtTime(MIN, t); g.gain.exponentialRampToValueAtTime(gain, t + 0.008); g.gain.exponentialRampToValueAtTime(MIN, t + len);
    o.connect(lp); o2.connect(g); lp.connect(g); g.connect(out); o.start(t); o2.start(t); o.stop(t + len + 0.05); o2.stop(t + len + 0.05);
  }
  _pad(w, out, midi, len, gain) {
    const c = this.ctx, t = c.currentTime + w, lp = c.createBiquadFilter(), g = c.createGain(); lp.type = 'lowpass'; lp.frequency.value = 1400; lp.Q.value = 0.5;
    g.gain.setValueAtTime(MIN, t); g.gain.exponentialRampToValueAtTime(gain, t + Math.min(0.5, len * 0.2)); g.gain.setValueAtTime(gain, t + len * 0.7); g.gain.exponentialRampToValueAtTime(MIN, t + len);
    for (const d of [-8, 8]) { const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = hz(midi); o.detune.value = d; o.connect(lp); o.start(t); o.stop(t + len + 0.05); }
    lp.connect(g).connect(out);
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

  suspend() { if (this.ctx && this.ctx.suspend) this.ctx.suspend(); }
  resume() { if (this.ctx && this.ctx.resume) this.ctx.resume(); }
}

// ---------------------------------------------------------------------------- track styles
// drums: 16-char rows (x=hit, g=ghost, .=rest, o=open hat, c=clap). bass: r root, o octave, f fifth, b b7, t m3, T M3, s 4th.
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
