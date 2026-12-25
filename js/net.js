// GrandKarts live multiplayer: WebRTC data channels between the players of a party.
// The server (Cloudflare KV) only carries the tiny one-time handshake ("signalling"); race traffic goes peer-to-peer
// at 20 Hz. Every player simulates their OWN kart; others are shown from interpolated snapshots (see Race.stepRemote).
// Limits: needs a direct route between the players (public STUN only, no TURN relay), karts do not push each other
// authoritatively, and only item *hits* are synced (not the projectiles/hazards themselves).
import { api } from './api.js';

const ICE = [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }];
const NUM = ['x', 'z', 'h', 'y', 'vx', 'vz', 'speed', 'steer', 'yaw', 'slip', 'rpm', 'flipP', 'flipR', 'spinT', 'spinAng', 'boostT', 'boostPow', 'driftState', 'driftDir', 'driftTier', 'shieldT', 'ghostT', 'invulnT', 'slowT', 'prog', 'lapsDone', 'finishTime', 'gear'];
const BOOL = ['air', 'out', 'finished'];
const r3 = (v) => Math.round(v * 1000) / 1000;
const DELAY = 0.12, STALE = 4;

export function packKart(k) {
  const o = {};
  for (const f of NUM) { const v = k[f]; if (typeof v === 'number' && Number.isFinite(v)) o[f] = r3(v); }
  for (const f of BOOL) o[f] = k[f] ? 1 : 0;
  if (k.lapTimes?.length) o.lt = k.lapTimes.map(r3);
  return o;
}

/** Interpolating sampler over a snapshot buffer keyed by the sender's race time. */
export class Track {
  constructor() { this.buf = []; this.lastAt = 0; }
  push(rt, f) { const b = this.buf; if (b.length && rt <= b[b.length - 1].rt) return; b.push({ rt, f }); if (b.length > 40) b.shift(); this.lastAt = performance.now(); }
  sample(now) {
    const b = this.buf; if (!b.length) return null;
    if (performance.now() - this.lastAt > STALE * 1000 && !b[b.length - 1].f.finished) return { out: true, speed: 0, vx: 0, vz: 0 };
    const t = now - DELAY;
    const unpack = (f) => { const o = { ...f }; for (const k of BOOL) o[k] = !!f[k]; if (f.lt) { o.lapTimes = f.lt; delete o.lt; } return o; };
    if (t <= b[0].rt) return unpack(b[0].f);
    const last = b[b.length - 1];
    if (t >= last.rt) { const o = unpack(last.f), dt = Math.min(0.3, t - last.rt); if (!o.finished) { o.x += (o.vx || 0) * dt; o.z += (o.vz || 0) * dt; } return o; }
    let i = b.length - 2; while (i > 0 && b[i].rt > t) i--;
    const A = b[i], B = b[i + 1], u = (t - A.rt) / Math.max(1e-6, B.rt - A.rt), o = unpack(u < 0.5 ? A.f : B.f);
    for (const k of NUM) { const a = A.f[k], c = B.f[k]; if (typeof a === 'number' && typeof c === 'number') o[k] = a + (c - a) * u; }
    if (typeof A.f.h === 'number' && typeof B.f.h === 'number') { let d = B.f.h - A.f.h; d = ((d + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI; o.h = A.f.h + d * u; }
    return o;
  }
}

export class Mesh {
  /** peers: [{id}] other players (ids from the lobby view); myId: my opaque id; pid: my bearer pid for the API. */
  constructor({ code, pid, myId, peers, hostId }) {
    this.code = code; this.pid = pid; this.myId = myId; this.hostId = hostId; this.ids = peers.map((p) => p.id);
    this.links = new Map(); this.tracks = new Map(); this.closed = false; this.handlers = [];
    this.nonce = Math.random().toString(36).slice(2, 8);
  }
  get supported() { return typeof RTCPeerConnection !== 'undefined'; }
  track(pid) { let t = this.tracks.get(pid); if (!t) { t = new Track(); this.tracks.set(pid, t); } return t; }
  connectedCount() { let n = 0; for (const l of this.links.values()) if (l.dc && l.dc.readyState === 'open') n++; return n; }
  on(fn) { this.handlers.push(fn); }

  start() {
    if (!this.supported) return;
    for (const id of this.ids) this.link(id);
  }
  link(id) {
    const L = { id, pc: null, dc: null, handledOffer: null, tries: 0 };
    this.links.set(id, L);
    if (this.myId < id) this.initiate(L); else this.respond(L);
  }
  newPc(L) {
    try { L.pc?.close(); } catch {}
    const pc = new RTCPeerConnection({ iceServers: ICE }); L.pc = pc;
    pc.onconnectionstatechange = () => { if (this.closed) return; if (['failed', 'disconnected', 'closed'].includes(pc.connectionState) && L.pc === pc) { L.dc = null; } };
    return pc;
  }
  attach(L, dc) {
    L.dc = dc; dc.onmessage = (e) => { try { this.onMsg(L.id, JSON.parse(e.data)); } catch {} };
    dc.onclose = () => { if (L.dc === dc) L.dc = null; };
  }
  async gathered(pc) {
    if (pc.iceGatheringState === 'complete') return;
    await new Promise((res) => { const t = setTimeout(res, 2500); pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') { clearTimeout(t); res(); } }); });
  }
  async initiate(L) {
    while (!this.closed) {
      if (L.dc && L.dc.readyState === 'open') { await sleep(1000); continue; }
      const n = this.nonce + (++L.tries);
      try {
        const pc = this.newPc(L); this.attach(L, pc.createDataChannel('k', { ordered: false, maxRetransmits: 0 }));
        await pc.setLocalDescription(await pc.createOffer()); await this.gathered(pc);
        await api.partySig(this.code, { pid: this.pid, to: L.id, data: JSON.stringify({ n, offer: pc.localDescription }) });
        const until = performance.now() + 15000;
        while (!this.closed && performance.now() < until && pc.signalingState !== 'stable') {
          const r = await api.partySigGet(this.code, this.pid, L.id); const d = r.ok && r.data ? safe(r.data) : null;
          if (d && d.answer && d.n === n) { await pc.setRemoteDescription(d.answer); break; }
          await sleep(450);
        }
        const open = performance.now() + 20000;
        while (!this.closed && performance.now() < open && !(L.dc && L.dc.readyState === 'open')) await sleep(150);
      } catch (e) { await sleep(800); }
    }
  }
  async respond(L) {
    while (!this.closed) {
      try {
        if (L.dc && L.dc.readyState === 'open') { await sleep(1000); continue; }
        const r = await api.partySigGet(this.code, this.pid, L.id); const d = r.ok && r.data ? safe(r.data) : null;
        if (d && d.offer && d.n !== L.handledOffer) {
          L.handledOffer = d.n;
          const pc = this.newPc(L); pc.ondatachannel = (e) => this.attach(L, e.channel);
          await pc.setRemoteDescription(d.offer); await pc.setLocalDescription(await pc.createAnswer()); await this.gathered(pc);
          await api.partySig(this.code, { pid: this.pid, to: L.id, data: JSON.stringify({ n: d.n, answer: pc.localDescription }) });
          const open = performance.now() + 25000;
          while (!this.closed && performance.now() < open && !(L.dc && L.dc.readyState === 'open')) await sleep(150);
          continue;
        }
      } catch (e) { /* retry */ }
      await sleep(450);
    }
  }
  onMsg(from, m) {
    if (m.t === 's') {
      this.track(from).push(m.rt, m.k);
      if (m.ai) for (const [pid, f] of Object.entries(m.ai)) this.track(pid).push(m.rt, f);
    }
    for (const h of this.handlers) h(from, m);
  }
  broadcast(m) { const s = JSON.stringify(m); for (const L of this.links.values()) if (L.dc && L.dc.readyState === 'open') { try { L.dc.send(s); } catch {} } }
  sendTo(id, m) { const L = this.links.get(id); if (L && L.dc && L.dc.readyState === 'open') { try { L.dc.send(JSON.stringify(m)); } catch {} } }
  close() { this.closed = true; for (const L of this.links.values()) { try { L.dc?.close(); L.pc?.close(); } catch {} } this.links.clear(); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const safe = (s) => { try { return JSON.parse(s); } catch { return null; } };
