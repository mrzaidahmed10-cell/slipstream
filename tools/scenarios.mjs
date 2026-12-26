// Handling scenarios (headless): measures acceleration, coast, braking, turn-in, drift/recovery, landing and kart-kart contact.
import { Race } from '../js/core/race.js';
import { getTrack, TRACK_DEFS } from '../js/core/tracks.js';
TRACK_DEFS.push({ id: '__oval', name: 'Test oval', theme: 'stadium', laps: 9, width: 90, wallGap: 30, difficulty: 1, itemRows: 1, pads: 0, zones: [], hidden: true, ctrl: [[0, 400], [0, 900], [0, 1400], [0, 1900], [40, 2000], [120, 2040], [200, 2000], [240, 1900], [240, 1400], [240, 900], [240, 400], [240, -100], [200, -200], [120, -240], [40, -200], [0, -100], [0, 150]] });
import { VEHICLES } from '../js/core/vehicles.js';
const DT = 1 / 60, wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const id = process.argv[2] || 'comet';
function mk(track = '__oval', veh = id, extra = []) {
  const entries = [{ id: 'me', name: 'Me', vehicle: veh, color: 'crimson', isPlayer: true }, ...extra];
  const race = new Race({ track: getTrack(track), laps: 9, entries, seed: 3, items: false, rubber: 0 });
  const k = race.player;
  const T = race.track;
  // lane keeping autopilot: aim along the road tangent, pulled toward the centre line
  const hold = (inp) => { const he = wrap(T.H[k.idx] - k.h), want = clamp(he * 2.2 - k.off * 0.05, -1, 1); return { steer: want, ...inp }; };
  const step = (inp, n = 1, auto = true) => { for (let i = 0; i < n; i++) { Object.assign(race.input, { steer: 0, throttle: 0, brake: 0, drift: false, jump: false, item: false }, auto ? hold(inp) : inp); race.step(DT); race.drain(); } };
  step({}, 60 * 3.5);          // countdown
  return { race, k, step, T };
}
const setSpeed = (k, v) => { k.vx = Math.sin(k.h) * v; k.vz = Math.cos(k.h) * v; k.speed = v; };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const f = (v, d = 1) => (+v).toFixed(d);

// 1. acceleration from rest
{ const { k, step, race } = mk(); const P = k.P; const t = {}; let ti = 0; const vm = P.vmax;
  let prevV = 0, maxJump = 0; for (let i = 0; i < 60 * 14; i++) { step({ throttle: 1 }); ti = i * DT; for (const q of [0.5, 0.9, 0.97]) if (t[q] === undefined && k.speed >= q * vm) t[q] = ti; maxJump = Math.max(maxJump, Math.abs(k.speed - prevV) / DT); prevV = k.speed; }
  console.log(`[${id}] vmax ${f(P.vmax)} | 0-50% ${f(t[0.5] ?? NaN, 2)}s  0-90% ${f(t[0.9] ?? NaN, 2)}s  0-97% ${f(t[0.97] ?? NaN, 2)}s | peak accel ${f(maxJump)} m/s2 | top reached ${f(k.speed)}`); }
// 1b. acceleration vs speed (what the driver feels): m/s2 at fractions of vmax
{ const out = []; for (const q of [0.05, 0.2, 0.4, 0.6, 0.8, 0.92]) { const { k, step } = mk(); setSpeed(k, q * k.P.vmax); step({ throttle: 1 }, 6); const v1 = k.speed; step({ throttle: 1 }, 12); out.push(`${f(q * 100, 0)}%:${f((k.speed - v1) / (12 * DT), 1)}`); } console.log('  accel m/s2 at % vmax -> ' + out.join('  ')); }
// 2. coast
{ const { k, step } = mk(); step({ throttle: 1 }, 60 * 9); const v0 = k.speed; const tt = {}; for (let i = 0; i < 60 * 12; i++) { step({}); const t = i * DT; for (const q of [0.75, 0.5, 0.25]) if (tt[q] === undefined && k.speed <= q * v0) tt[q] = t; }
  console.log(`  coast from ${f(v0)}: to 75% ${f(tt[0.75] ?? NaN, 1)}s  50% ${f(tt[0.5] ?? NaN, 1)}s  25% ${f(tt[0.25] ?? NaN, 1)}s  after 12s ${f(k.speed)} m/s`); }
// 3. braking from several speeds
for (const q of [0.4, 0.7, 1.0]) { const { k, step } = mk(); setSpeed(k, q * k.P.vmax * 0.97); step({ throttle: 1 }, 30); const v0 = k.speed, x0 = k.prog; let t = 0; while (k.speed > 0.5 && t < 900) { step({ brake: 1 }); t++; }
  console.log(`  brake from ${f(v0)} m/s (${f(q * 100, 0)}%): ${f(t * DT, 2)}s, ${f(k.prog - x0, 1)} m, mean decel ${f(v0 / (t * DT), 1)} m/s2 (${f(v0 / (t * DT) / 9.81, 2)} g)`); }
// 3b. throttle-off deceleration vs brake at 40 m/s
{ const a = mk(); setSpeed(a.k, 40); a.step({}, 60); const b = mk(); setSpeed(b.k, 40); b.step({ brake: 1 }, 60); console.log(`  1s from 40 m/s: lift-off -> ${f(a.k.speed)}, brake -> ${f(b.k.speed)} m/s`); }
// 4. turn-in on a straight: yaw rate / lateral accel over 0.6 s of full lock at fixed speeds (throttle held)
for (const q of [0.15, 0.4, 0.7, 1.0]) { const { k, step } = mk(); const v = q * k.P.vmax * 0.97; setSpeed(k, v); step({ throttle: 1 }, 20); const v0 = k.speed, h0 = k.h; step({ steer: 1, throttle: 1 }, 36, false); const w = wrap(k.h - h0) / (36 * DT);
  console.log(`  full lock @ ${f(v0)} m/s: yaw ${f(Math.abs(w), 2)} rad/s -> ~${f(Math.abs(w) * k.speed / 9.81, 2)} g lateral, radius ${f(k.speed / Math.max(Math.abs(w), 1e-3), 0)} m, slip ${f(k.alpha * 57.3, 1)} deg, speed after ${f(k.speed)}`); }
// 5. step steer response: yaw rate at 0.05/0.1/0.2/0.4/0.8 s after a half-lock step input at 40 m/s
{ const { k, step } = mk(); setSpeed(k, 40); step({ throttle: 1 }, 20); const ys = []; for (let i = 0; i < 60; i++) { step({ steer: 0.5, throttle: 1 }, 1, false); ys.push(Math.abs(k.yaw)); } const yf = ys[ys.length - 1];
  console.log(`  steering response (40 m/s, half lock): yaw ${[3, 6, 12, 24, 48].map((n) => f(ys[n - 1] / yf * 100, 0) + '%').join(' / ')} of final ${f(yf, 2)} rad/s at 0.05/0.1/0.2/0.4/0.8 s`); }
// 6. drift: enter at 85% speed, hold 1.8s, release; measure slip angle, charge and recovery time to |slip|<1 deg
{ const { k, step } = mk(); setSpeed(k, 0.85 * k.P.vmax); step({ throttle: 1 }, 20); step({ steer: 0.5, throttle: 1, drift: true }, 1, false); let maxA = 0, tier = 0; for (let i = 0; i < 60 * 1.2; i++) { step({ steer: 0.5, throttle: 1, drift: true }, 1, false); maxA = Math.max(maxA, Math.abs(k.alpha)); tier = k.driftTier; }
  const sp0 = k.speed; step({ steer: 0, throttle: 1, drift: false }, 1, false); let rec = 0; while (Math.abs(k.alpha) > 0.03 && rec < 240) { step({ throttle: 1 }); rec++; }
  console.log(`  drift: state ${k.driftState}, peak slip ${f(maxA * 57.3, 1)} deg, tier ${tier}, speed during drift ${f(sp0)}; recovery to <1.7deg slip in ${f(rec * DT, 2)}s`); }
// 7. jump & landing
{ const { k, step, race } = mk(); setSpeed(k, 40); step({ throttle: 1 }, 30); const vy = []; step({ throttle: 1, jump: true }, 1); let t = 0, peak = 0; while (k.air && t < 200) { step({ throttle: 1 }); peak = Math.max(peak, k.y); t++; } console.log(`  jump: air ${f(t * DT, 2)}s, apex ${f(peak, 2)} m, landed ${!k.air}`); }
// 8. contact: rear-end and head-on
{ const o = [{ id: 'o', name: 'O', vehicle: 'bruiser', color: 'azure', isPlayer: false, skill: 0 }]; const { race, k, step } = mk('__oval', id, o); const b = race.karts.find((q) => q.id === 'o'); setSpeed(k, 50); step({ throttle: 1 }, 30);
  b.x = k.x + Math.sin(k.h) * 2.4; b.z = k.z + Math.cos(k.h) * 2.4; b.h = k.h; b.vx = b.vz = 0; b.speed = 0; b.off = k.off; let maxV = 0; const v0 = k.speed; for (let i = 0; i < 120; i++) { step({ throttle: 1 }); maxV = Math.max(maxV, Math.hypot(k.vx, k.vz), Math.hypot(b.vx, b.vz)); }
  console.log(`  rear-end into stationary Bruiser at ${f(v0)} m/s: after 2s me ${f(k.speed)} m/s, them ${f(b.speed)} m/s, peak any speed ${f(maxV)} (vmax ${f(k.P.vmax)}), finite ${Number.isFinite(k.x) && Number.isFinite(b.x)}`); }
// 9. surfaces
for (const [name, key, val] of [['off-road', 'off', 0], ['kerb', 'kerb', 0]]) { const { k, step, T } = mk(); step({ throttle: 1 }, 60 * 6); const v0 = k.speed; k.off = (T.W[k.idx] / 2 + (key === 'off' ? 1.2 : 0.8)); /* placing is approximate */ }
