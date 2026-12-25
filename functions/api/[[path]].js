// Slipstream API — Cloudflare Pages Function (catch-all under /api/*).
// Storage: one KV namespace bound as SLIPSTREAM_KV.
//   u:<username>           account { name, salt, hash, iter, created, profile }
//   s:<token>              session { u, exp }          (TTL 30 days)
//   lb:<track>:<mode>      top-50 leaderboard array     (mode: lap | race)
//   rl:<ip>:<minute>       auth rate-limit counter      (TTL 120 s)
//   rlp*/rlq:<ip>:<min>    party create / party mutation rate-limit counters
//   p:<CODE>               party lobby/race state       (TTL 2 h) — see the PARTY RACES section

const ENC = new TextEncoder();
const ITER = 100000; // Workers' PBKDF2 maximum
const SESSION_TTL = 60 * 60 * 24 * 30;
const TRACKS = ['apex', 'dune', 'frost', 'cove', 'redwood', 'neon', 'canyon', 'ridge', 'iowacity'];
// Minimum plausible times (seconds) — a cheap sanity filter, not real anti-cheat.
const MIN_LAP = { apex: 22, dune: 24, frost: 33, cove: 26, redwood: 32, neon: 25, canyon: 26, ridge: 33, iowacity: 24 };

const json = (data, status = 200, extra = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra } });
const err = (status, message) => json({ error: message }, status);

const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const randToken = (n = 32) => { const a = new Uint8Array(n); crypto.getRandomValues(a); return [...a].map((x) => x.toString(16).padStart(2, '0')).join(''); };

async function hashPassword(password, salt, iter = ITER) {
  const key = await crypto.subtle.importKey('raw', ENC.encode(password), 'PBKDF2', false, ['deriveBits']);
  return b64(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, key, 256));
}
function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

const validUser = (u) => typeof u === 'string' && /^[a-z0-9_]{3,16}$/.test(u);

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const ID_RE = /^[a-z0-9_:]{1,24}$/;
const HEXC = /^#[0-9a-fA-F]{6}$/, IDW = /^[a-z0-9_]{1,12}$/;
function sanitizeLook(l) {
  const d = { paint: null, accent: null, finish: 'gloss', rims: 'stock', glow: 'none', flame: 'amber', helmet: 'match', number: 7 };
  if (!l || typeof l !== 'object') return d;
  const id = (v, f) => (typeof v === 'string' && IDW.test(v) ? v : f);
  return { paint: HEXC.test(l.paint) ? l.paint.toLowerCase() : null, accent: HEXC.test(l.accent) ? l.accent.toLowerCase() : null, finish: id(l.finish, d.finish), rims: id(l.rims, d.rims), glow: id(l.glow, d.glow), flame: id(l.flame, d.flame), helmet: id(l.helmet, d.helmet), number: Math.max(1, Math.min(99, Math.floor(+l.number) || 7)) };
} // vehicle/paint ids: format-checked, not looked up (keeps the server decoupled from the client roster)
function idList(v, dflt) {
  if (!Array.isArray(v)) return dflt.slice();
  const out = [...new Set(v.filter((x) => typeof x === 'string' && ID_RE.test(x)))].slice(0, 40);
  return out.length || !dflt.length ? out : dflt.slice();
}
function sanitizeQuests(q) {
  const out = { day: '', list: [] };
  if (!q || typeof q !== 'object') return out;
  if (DAY_RE.test(q.day)) out.day = q.day;
  const n = (v, lo, hi) => Math.floor(Math.min(hi, Math.max(lo, Number.isFinite(+v) ? +v : lo)));
  if (Array.isArray(q.list)) for (const x of q.list.slice(0, 5)) {
    if (!x || typeof x.id !== 'string' || !/^[a-z0-9_]{1,24}$/.test(x.id)) continue;
    const goal = n(x.goal, 1, 1000);
    out.list.push({ id: x.id, desc: String(x.desc || '').slice(0, 80).replace(/[<>&"']/g, ''), goal, progress: n(x.progress, 0, goal), reward: n(x.reward, 0, 1000), done: !!x.done, claimed: !!x.claimed });
  }
  return out;
}

const ID_OK = /^[a-z0-9_:~-]{1,24}$/i;
function sanitizeFlags(o) { const out = {}; if (o && typeof o === 'object') for (const k of Object.keys(o).slice(0, 80)) if (ID_OK.test(k) && o[k]) out[k] = 1; return out; }
function sanitizeCareer(c) {
  const out = { stars: {}, done: {} };
  if (c && typeof c === 'object') {
    if (c.stars && typeof c.stars === 'object') for (const k of Object.keys(c.stars).slice(0, 60)) if (ID_OK.test(k)) out.stars[k] = Math.min(3, Math.max(0, Math.floor(+c.stars[k]) || 0));
    out.done = sanitizeFlags(c.done);
  }
  return out;
}
function sanitizeLife(l) {
  const out = {};
  if (l && typeof l === 'object') for (const k of ['races', 'wins', 'flips', 'jumps', 'drifts', 'shifts', 'slings', 'elimWins', 'teamWins', 'mirror']) out[k] = Math.floor(Math.min(1e7, Math.max(0, +l[k] || 0)));
  return out;
}

// Whitelist + clamp everything coming from the client before it is stored.
function sanitizeProfile(p = {}) {
  const num = (v, lo, hi, d) => (Number.isFinite(+v) ? Math.min(hi, Math.max(lo, +v)) : d);
  const str = (v, n, d = '') => (typeof v === 'string' ? v.slice(0, n) : d);
  const out = {
    name: str(p.name, 16, 'Driver').replace(/[<>&"']/g, ''),
    vehicle: str(p.vehicle, 16, 'comet'), color: str(p.color, 16, 'crimson'), stripe: str(p.stripe, 16, 'none'),
    rating: num(p.rating, 0, 1, 0.4), racesPlayed: Math.floor(num(p.racesPlayed, 0, 1e6, 0)),
    onboarded: !!p.onboarded, tutorialDone: !!p.tutorialDone, placementDone: !!p.placementDone,
    difficulty: str(p.difficulty, 12, 'auto'),
    bests: {}, cups: {}, stats: {}, settings: {},
    // economy (client-authoritative; the server only clamps)
    coins: Math.floor(num(p.coins, 0, 9999999, 500)), lifetimeCoins: Math.floor(num(p.lifetimeCoins, 0, 1e9, 0)),
    level: Math.floor(num(p.level, 1, 99, 1)), xp: Math.floor(num(p.xp, 0, 1e9, 0)),
    questStreak: Math.floor(num(p.questStreak, 0, 9999, 0)), lastQuestDay: DAY_RE.test(p.lastQuestDay) ? p.lastQuestDay : '',
    owned: idList(p.owned, ['comet', 'pip']), ownedPaints: idList(p.ownedPaints, []), ownedParts: idList(p.ownedParts, []), look: sanitizeLook(p.look),
    quests: sanitizeQuests(p.quests),
    career: sanitizeCareer(p.career), ach: sanitizeFlags(p.ach), life: sanitizeLife(p.life),
  };
  if (p.bests && typeof p.bests === 'object') for (const t of TRACKS) { const b = p.bests[t]; if (b) out.bests[t] = { lap: num(b.lap, 0, 9999, 0) || null, race: num(b.race, 0, 99999, 0) || null }; }
  if (p.cups && typeof p.cups === 'object') for (const c of ['sun', 'moon']) { const v = p.cups[c]; if (v) out.cups[c] = { best: num(v.best, 0, 999, 0), medal: str(v.medal, 8) }; }
  if (p.stats && typeof p.stats === 'object') for (const k of ['wins', 'podiums', 'driftBoosts', 'hits', 'distance']) out.stats[k] = num(p.stats[k], 0, 1e9, 0);
  if (p.settings && typeof p.settings === 'object') {
    const s = p.settings;
    out.settings = { quality: ['low', 'medium', 'high'].includes(s.quality) ? s.quality : 'medium', master: num(s.master, 0, 1, 0.8), music: num(s.music, 0, 1, 0.45), sfx: num(s.sfx, 0, 1, 0.9), shake: num(s.shake, 0, 1, 1), laps: [3, 5].includes(+s.laps) ? +s.laps : 3, controls: s.controls === 'wheel' ? 'wheel' : 'buttons', onscreen: ['auto', 'on', 'off'].includes(s.onscreen) ? s.onscreen : 'auto', autoGas: !!s.autoGas, camera: [0, 1, 2, 3, 4, 5].includes(+s.camera) ? +s.camera : 0, manual: !!s.manual };
  }
  return out;
}

async function readBody(request) {
  try { const t = await request.text(); if (t.length > 20000) return null; return JSON.parse(t || '{}'); } catch { return null; }
}

async function rateLimit(env, request, limit = 12, bucket = 'rl') {
  const ip = request.headers.get('CF-Connecting-IP') || 'local';
  const key = `${bucket}:${ip}:${Math.floor(Date.now() / 60000)}`;
  const n = parseInt((await env.SLIPSTREAM_KV.get(key)) || '0', 10);
  if (n >= limit) return false;
  await env.SLIPSTREAM_KV.put(key, String(n + 1), { expirationTtl: 120 });
  return true;
}

async function auth(env, request) {
  const h = request.headers.get('Authorization') || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : '';
  if (!/^[a-f0-9]{64}$/.test(token)) return null;
  const s = await env.SLIPSTREAM_KV.get(`s:${token}`, 'json');
  if (!s || s.exp < Date.now()) return null;
  return { token, user: s.u };
}

async function newSession(env, user) {
  const token = randToken(32);
  await env.SLIPSTREAM_KV.put(`s:${token}`, JSON.stringify({ u: user, exp: Date.now() + SESSION_TTL * 1000 }), { expirationTtl: SESSION_TTL });
  return token;
}

// ============================================================ PARTY RACES
// DESIGN NOTE: KV cannot carry real-time traffic, so it only runs the lobby and the WebRTC *signalling* handshake
// (POST/GET /api/party/:code/sig, one single-writer key per directed pair, TTL 120 s). Once the host starts, the server
// hands out a seed + a shared startAt (now + 9 s); players connect peer-to-peer (js/net.js), each drives their own kart,
// the host also simulates the AI field, and everyone sees everyone from interpolated snapshots. If a pair cannot connect
// (strict NAT: only public STUN, no TURN) that player simply isn't shown to the other; the race itself still works.
// Finish times are posted back and ranked in the lobby.
//
// KV is eventually consistent and has no transactions: every mutation is read-modify-write on `p:<CODE>`, so two
// writers within ~1 s can clobber each other (last write wins). We reduce the damage by keeping per-player data in a
// pid-keyed map and by having clients retry/poll (a lost join or result shows up as "missing" on the next GET and the
// client simply re-sends; join and result are idempotent). Good enough for friends; not for tournaments.
const PARTY_TTL = 7200, START_DELAY = 9000, FINISH_WINDOW = 10 * 60000, PARTY_CAP = 8;
const CODE_ALPHA = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_RE = /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{5}$/;
const PID_RE = /^[a-z0-9]{1,24}$/;
const PARTY_MODES = { ffa: 0, '1v1': 1, '2v2': 2, '3v3': 3 }; // value = team size (0 = no teams)
const WEATHERS = ['default', 'clear', 'rain', 'snow'];
const RANK_POINTS = [15, 12, 10, 8, 6, 5, 4, 3];

const fnv = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36).padStart(7, '0'); };
const cleanName = (v, d) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 16).replace(/[<>&"']/g, '') : d);
const cleanId = (v, d) => (typeof v === 'string' && ID_RE.test(v) ? v : d);
const partyCap = (set) => (PARTY_MODES[set.mode] ? Math.min(PARTY_CAP, PARTY_MODES[set.mode] * 2) : PARTY_CAP);

function genCode() { const a = new Uint8Array(5); crypto.getRandomValues(a); return [...a].map((x) => CODE_ALPHA[x % CODE_ALPHA.length]).join(''); }
const saveParty = (env, p) => env.SLIPSTREAM_KV.put(`p:${p.code}`, JSON.stringify(p), { expirationTtl: PARTY_TTL });

// Identity: account name if a valid token is present (secure), else the client-made pid (guest; the pid is a bearer secret).
// Players are stored under their key but only an opaque hash `id` is ever sent back, so nobody can steal a host pid from GET.
async function identify(env, request, b) {
  const a = await auth(env, request);
  if (a) { const rec = await env.SLIPSTREAM_KV.get(`u:${a.user}`, 'json'); return { key: 'acct_' + a.user, name: (rec && rec.profile && rec.profile.name) || a.user, acct: true }; }
  if (!b || typeof b.pid !== 'string' || !PID_RE.test(b.pid)) return null;
  return { key: b.pid, name: null, acct: false };
}

// Auto-finish: all humans have a result, or FINISH_WINDOW after startAt. Returns true if it changed the party.
function settle(p, now = Date.now()) {
  if (p.status !== 'racing') return false;
  const keys = Object.keys(p.players);
  if (keys.every((k) => p.players[k].result) || now > p.startAt + FINISH_WINDOW) {
    for (const k of keys) if (!p.players[k].result) p.players[k].result = { finished: false, time: null, bestLap: null, dnf: true };
    p.status = 'done'; return true;
  }
  return false;
}

function ranking(p) {
  const rows = Object.entries(p.players).map(([k, pl]) => ({ k, pl, r: pl.result }));
  const fin = rows.filter((x) => x.r && x.r.finished).sort((a, b) => a.r.time - b.r.time);
  const rest = rows.filter((x) => !(x.r && x.r.finished));
  return fin.concat(rest).map((x, i) => ({ id: fnv(x.k), name: x.pl.name, team: x.pl.team, place: x.r && x.r.finished ? i + 1 : null, finished: !!(x.r && x.r.finished), time: x.r ? x.r.time : null, bestLap: x.r ? x.r.bestLap : null }));
}
function teamScores(p, rank) {
  if (!PARTY_MODES[p.settings.mode]) return null;
  const pts = [0, 0];
  rank.forEach((r) => { if (r.place && r.team != null) pts[r.team] += RANK_POINTS[r.place - 1] || 1; });
  return { points: pts, winner: p.status === 'done' ? (pts[0] === pts[1] ? null : pts[0] > pts[1] ? 0 : 1) : null };
}

function view(p, meKey) {
  const order = Object.keys(p.players).sort((a, b) => p.players[a].joined - p.players[b].joined);
  const rank = ranking(p);
  return {
    code: p.code, status: p.status, settings: p.settings, seed: p.seed, startAt: p.startAt, serverNow: Date.now(), cap: partyCap(p.settings),
    players: order.map((k) => { const pl = p.players[k]; return { id: fnv(k), name: pl.name, vehicle: pl.vehicle, color: pl.color, team: pl.team, ready: pl.ready, host: k === p.host, me: k === meKey, result: pl.result || null }; }),
    ranking: p.status === 'lobby' ? [] : rank, teams: teamScores(p, rank),
  };
}

function balancedTeam(p) {
  const c = [0, 0]; for (const k in p.players) if (p.players[k].team === 0 || p.players[k].team === 1) c[p.players[k].team]++;
  return c[0] <= c[1] ? 0 : 1;
}
const teamFull = (p, t) => Object.values(p.players).filter((x) => x.team === t).length >= PARTY_MODES[p.settings.mode];

async function partyRoute(env, request, url, parts, m) {
  const [codeRaw, action] = parts;
  if (!codeRaw) {
    if (m !== 'POST') return err(405, 'Method not allowed');
    if (!(await rateLimit(env, request, 10, 'rlp'))) return err(429, 'Too many parties. Try again in a minute.');
    const b = await readBody(request); if (!b) return err(400, 'Bad request');
    const who = await identify(env, request, b); if (!who) return err(400, 'Missing pid');
    const track = String(b.track || ''); if (!TRACKS.includes(track)) return err(400, 'Unknown track');
    const mode = Object.prototype.hasOwnProperty.call(PARTY_MODES, b.mode) ? b.mode : 'ffa';
    const laps = Math.min(5, Math.max(1, Math.floor(+b.laps) || 3));
    const settings = { track, laps, weather: WEATHERS.includes(b.weather) ? b.weather : 'default', mode, fill: !!b.fill };
    let code = null;
    for (let i = 0; i < 6 && !code; i++) { const c = genCode(); if (!(await env.SLIPSTREAM_KV.get(`p:${c}`))) code = c; }
    if (!code) return err(503, 'Try again');
    const party = { code, host: who.key, created: Date.now(), settings, status: 'lobby', seed: null, startAt: null, players: {} };
    party.players[who.key] = { name: who.name || cleanName(b.name, 'Guest'), vehicle: cleanId(b.vehicle, 'comet'), color: cleanId(b.color, 'crimson'), team: PARTY_MODES[mode] ? 0 : null, ready: true, joined: Date.now(), result: null };
    await saveParty(env, party);
    return json({ code, party: view(party, who.key) });
  }

  const code = codeRaw.toUpperCase();
  if (!CODE_RE.test(code)) return err(404, 'Party not found');
  const p = await env.SLIPSTREAM_KV.get(`p:${code}`, 'json');
  if (!p) return err(404, 'Party not found');

  if (!action) {
    if (m !== 'GET') return err(405, 'Method not allowed');
    const pid = url.searchParams.get('pid') || '';
    const a = await auth(env, request);
    const meKey = a ? 'acct_' + a.user : (PID_RE.test(pid) ? pid : null);
    if (settle(p)) await saveParty(env, p);
    return json({ party: view(p, meKey) });
  }
  if (action === 'sig' && m === 'GET') { // WebRTC signalling: read what `from` left for me (single-writer keys → no clobbering)
    const pid = url.searchParams.get('pid') || '', from = url.searchParams.get('from') || '';
    const a = await auth(env, request); const meKey = a ? 'acct_' + a.user : (PID_RE.test(pid) ? pid : null);
    if (!meKey || !p.players[meKey] || !/^[a-z0-9]{7}$/.test(from)) return err(403, 'Not in party');
    const v = await env.SLIPSTREAM_KV.get(`sg:${code}:${from}:${fnv(meKey)}`);
    return json({ data: v || null });
  }
  if (m !== 'POST') return err(405, 'Method not allowed');
  if (action !== 'sig' && !(await rateLimit(env, request, 90, 'rlq'))) return err(429, 'Slow down.');
  const b = await readBody(request); if (!b) return err(400, 'Bad request');
  const who = await identify(env, request, b); if (!who) return err(400, 'Missing pid');
  const me = p.players[who.key];
  settle(p);

  if (action === 'join') {
    if (me) { // idempotent rejoin; refresh cosmetics only
      if (p.status === 'lobby') { me.vehicle = cleanId(b.vehicle, me.vehicle); me.color = cleanId(b.color, me.color); await saveParty(env, p); }
      return json({ party: view(p, who.key) });
    }
    if (p.status !== 'lobby') return err(409, 'Race already started');
    if (Object.keys(p.players).length >= partyCap(p.settings)) return err(409, 'Party is full');
    p.players[who.key] = { name: who.name || cleanName(b.name, 'Guest'), vehicle: cleanId(b.vehicle, 'comet'), color: cleanId(b.color, 'crimson'), team: PARTY_MODES[p.settings.mode] ? balancedTeam(p) : null, ready: false, joined: Date.now(), result: null };
    await saveParty(env, p);
    return json({ party: view(p, who.key) });
  }

  if (!me) return err(403, 'You are not in this party');

  if (action === 'sig') {
    const to = String(b.to || ''), data = typeof b.data === 'string' ? b.data : '';
    if (!/^[a-z0-9]{7}$/.test(to) || !data || data.length > 12000) return err(400, 'Bad signal');
    if (!Object.keys(p.players).some((k) => fnv(k) === to)) return err(404, 'No such player');
    await env.SLIPSTREAM_KV.put(`sg:${code}:${fnv(who.key)}:${to}`, data, { expirationTtl: 120 });
    return json({ ok: true });
  }

  if (action === 'update') {
    if (p.status !== 'lobby') return err(409, 'Race already started');
    if (typeof b.ready === 'boolean') me.ready = b.ready;
    if (b.vehicle != null) me.vehicle = cleanId(b.vehicle, me.vehicle);
    if (b.color != null) me.color = cleanId(b.color, me.color);
    if (b.team != null && PARTY_MODES[p.settings.mode]) {
      const t = +b.team; if (t !== 0 && t !== 1) return err(400, 'Bad team');
      if (me.team !== t && teamFull(p, t)) return err(409, 'That team is full');
      me.team = t;
    }
    await saveParty(env, p);
    return json({ party: view(p, who.key) });
  }

  if (action === 'start') {
    if (p.host !== who.key) return err(403, 'Only the host can start');
    if (p.status !== 'lobby') return err(409, 'Already started');
    const list = Object.values(p.players), size = PARTY_MODES[p.settings.mode];
    if (!p.settings.fill) {
      if (list.length < 2) return err(422, 'Need at least 2 players (or turn on AI fill)');
      if (size && (!list.some((x) => x.team === 0) || !list.some((x) => x.team === 1))) return err(422, 'Both teams need a player (or turn on AI fill)');
    }
    p.status = 'racing'; p.seed = crypto.getRandomValues(new Uint32Array(1))[0]; p.startAt = Date.now() + START_DELAY;
    await saveParty(env, p);
    return json({ party: view(p, who.key) });
  }

  if (action === 'result') {
    if (p.status === 'lobby') return err(409, 'Race has not started');
    if (me.result) return json({ ok: true, duplicate: true, party: view(p, who.key) });
    const finished = b.finished !== false;
    const t = +b.time, bl = +b.bestLap;
    // Sanity only (not anti-cheat): finishers need a plausible total time.
    if (finished && !(Number.isFinite(t) && t >= 5 && t <= 3000)) return err(422, 'Result rejected');
    me.result = { finished, time: finished ? Math.round(t * 1000) / 1000 : null, bestLap: Number.isFinite(bl) && bl >= 1 && bl <= 3000 ? Math.round(bl * 1000) / 1000 : null, place: Math.min(8, Math.max(1, Math.floor(+b.place) || 8)) };
    settle(p);
    await saveParty(env, p);
    return json({ ok: true, party: view(p, who.key) });
  }

  if (action === 'leave') {
    if (p.status === 'lobby') {
      delete p.players[who.key];
      const left = Object.keys(p.players).sort((a, c) => p.players[a].joined - p.players[c].joined);
      if (!left.length) { await env.SLIPSTREAM_KV.delete(`p:${code}`); return json({ ok: true, closed: true }); }
      if (p.host === who.key) p.host = left[0];
    } else if (!me.result) { me.result = { finished: false, time: null, bestLap: null, dnf: true }; settle(p); }
    await saveParty(env, p);
    return json({ ok: true });
  }
  return err(404, 'Not found');
}

export async function onRequest({ request, env }) {
  if (!env.SLIPSTREAM_KV) return err(500, 'KV namespace SLIPSTREAM_KV is not bound');
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api\/?/, '').replace(/\/$/, '');
  const m = request.method;
  try {
    if (path === 'ping') return json({ ok: true, v: 1 });

    if (path === 'signup' && m === 'POST') {
      if (!(await rateLimit(env, request))) return err(429, 'Too many attempts. Try again in a minute.');
      const b = await readBody(request); if (!b) return err(400, 'Bad request');
      const user = String(b.username || '').toLowerCase().trim();
      if (!validUser(user)) return err(400, 'Username must be 3–16 characters: letters, numbers, underscore.');
      if (typeof b.password !== 'string' || b.password.length < 6 || b.password.length > 100) return err(400, 'Password must be at least 6 characters.');
      if (await env.SLIPSTREAM_KV.get(`u:${user}`)) return err(409, 'That username is taken.');
      const salt = crypto.getRandomValues(new Uint8Array(16));
      const profile = sanitizeProfile({ ...(b.profile || {}), name: (b.profile && b.profile.name) || user });
      const rec = { name: user, salt: b64(salt), hash: await hashPassword(b.password, salt), iter: ITER, created: Date.now(), profile };
      await env.SLIPSTREAM_KV.put(`u:${user}`, JSON.stringify(rec));
      return json({ token: await newSession(env, user), username: user, profile });
    }

    if (path === 'login' && m === 'POST') {
      if (!(await rateLimit(env, request))) return err(429, 'Too many attempts. Try again in a minute.');
      const b = await readBody(request); if (!b) return err(400, 'Bad request');
      const user = String(b.username || '').toLowerCase().trim();
      const rec = validUser(user) ? await env.SLIPSTREAM_KV.get(`u:${user}`, 'json') : null;
      // always do the hash work so timing doesn't reveal whether the user exists
      const salt = rec ? unb64(rec.salt) : new Uint8Array(16);
      const h = await hashPassword(String(b.password || ''), salt, rec ? rec.iter : ITER);
      if (!rec || !safeEqual(h, rec.hash)) return err(401, 'Wrong username or password.');
      return json({ token: await newSession(env, user), username: user, profile: rec.profile });
    }

    if (path === 'logout' && m === 'POST') {
      const a = await auth(env, request); if (a) await env.SLIPSTREAM_KV.delete(`s:${a.token}`);
      return json({ ok: true });
    }

    if (path === 'me') {
      const a = await auth(env, request); if (!a) return err(401, 'Not signed in');
      const rec = await env.SLIPSTREAM_KV.get(`u:${a.user}`, 'json'); if (!rec) return err(401, 'Account not found');
      if (m === 'GET') return json({ username: a.user, profile: rec.profile });
      if (m === 'PUT') {
        const b = await readBody(request); if (!b || !b.profile) return err(400, 'Bad request');
        rec.profile = sanitizeProfile(b.profile);
        await env.SLIPSTREAM_KV.put(`u:${a.user}`, JSON.stringify(rec));
        return json({ ok: true, profile: rec.profile });
      }
    }

    if (path === 'score' && m === 'POST') {
      const a = await auth(env, request); if (!a) return err(401, 'Not signed in');
      const b = await readBody(request); if (!b) return err(400, 'Bad request');
      const track = String(b.track || ''), mode = b.mode === 'race' ? 'race' : 'lap', t = +b.time;
      if (!TRACKS.includes(track) || !Number.isFinite(t)) return err(400, 'Bad score');
      const min = MIN_LAP[track] * (mode === 'race' ? (+b.laps === 5 ? 5 : 3) : 1);
      if (t < min || t > 3600) return err(422, 'Score rejected');
      const key = `lb:${track}:${mode}`;
      const list = (await env.SLIPSTREAM_KV.get(key, 'json')) || [];
      const prev = list.find((e) => e.u === a.user);
      if (prev && prev.t <= t) return json({ ok: true, improved: false });
      const rec = await env.SLIPSTREAM_KV.get(`u:${a.user}`, 'json');
      const entry = { u: a.user, n: (rec && rec.profile.name) || a.user, t: Math.round(t * 1000) / 1000, v: String(b.vehicle || '').slice(0, 16), d: Date.now() };
      const next = list.filter((e) => e.u !== a.user).concat(entry).sort((x, y) => x.t - y.t).slice(0, 50);
      await env.SLIPSTREAM_KV.put(key, JSON.stringify(next));
      return json({ ok: true, improved: true, rank: next.findIndex((e) => e.u === a.user) + 1 });
    }

    if (path === 'leaderboard' && m === 'GET') {
      const track = url.searchParams.get('track') || 'apex', mode = url.searchParams.get('mode') === 'race' ? 'race' : 'lap';
      if (!TRACKS.includes(track)) return err(400, 'Unknown track');
      const list = (await env.SLIPSTREAM_KV.get(`lb:${track}:${mode}`, 'json')) || [];
      return json({ track, mode, entries: list.slice(0, 25) });
    }

    if (path === 'party' || path.startsWith('party/')) return await partyRoute(env, request, url, path.split('/').slice(1), m);

    return err(404, 'Not found');
  } catch (e) {
    return err(500, 'Server error');
  }
}
