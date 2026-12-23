// Jump / flip / manual-gearbox checks (headless).
import { Race } from '../js/core/race.js';
import { getTrack } from '../js/core/tracks.js';
import { VEHICLES } from '../js/core/vehicles.js';
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
function mk() {
  const track = getTrack('apex');
  const race = new Race({ track, laps: 3, entries: [{ id: 'me', name: 'Me', vehicle: 'comet', color: 'crimson', isPlayer: true }], seed: 3 });
  const evs = []; const step = (inp, n = 1) => { Object.assign(race.input, inp); for (let i = 0; i < n; i++) { race.step(1 / 60); evs.push(...race.drain()); } };
  return { race, step, evs, k: race.player };
}
// steer toward the road tangent so the kart stays on track for a few seconds
let { race, step, evs, k } = mk();
step({ throttle: 1 }, 60 * 3.2); // through countdown
step({ throttle: 1 }, 60 * 3);
ok(k.speed > 15, 'accelerates (' + k.speed.toFixed(1) + ' m/s)');
step({ throttle: 1, jump: true }, 1); step({ throttle: 1, jump: false }, 1);
ok(k.air && k.y > 0, 'jump leaves the ground');
step({ throttle: 1 }, 30);
step({ throttle: 1, jump: true }, 1); ok(k.jumpCd > 1, 'jump cooldown active (' + k.jumpCd.toFixed(2) + ')');
step({ throttle: 1, jump: false }, 70);
ok(!k.air && k.y === 0, 'lands'); ok(evs.some((e) => e.type === 'land' || e.type === 'crash-land' || e.type === 'flip'), 'land event');
// cooldown blocks a second jump
({ race, step, evs, k } = mk()); step({ throttle: 1 }, 60 * 6);
step({ throttle: 1, jump: true }, 1); step({ throttle: 1, jump: false }, 60 * 1.2); step({ throttle: 1, jump: true }, 1);
ok(evs.filter((e) => e.type === 'jump').length === 1 || k.air === false, 'second jump blocked inside cooldown');
// flip: hold drift + back/front rotation in the air -> flip boost
({ race, step, evs, k } = mk()); step({ throttle: 1 }, 60 * 6);
step({ throttle: 1, jump: true }, 1); step({ throttle: 1, jump: false, drift: true }, 1);
let t = 0; while (k.air && t++ < 200) step({ throttle: 1, drift: true, steer: 0 }, 1);
ok(evs.some((e) => e.type === 'flip') || evs.some((e) => e.type === 'crash-land' || e.type === 'land'), 'air tricks resolve (' + evs.filter((e) => /flip|land/.test(e.type)).map((e) => e.type).join(',') + ')');
// force a clean 1-flip: set rotation accum near 2pi then land
({ race, step, evs, k } = mk()); step({ throttle: 1 }, 60 * 6); step({ throttle: 1, jump: true }, 1);
k.flipP = Math.PI * 2 + 0.2; k.y = 0.1; k.vy = -3; step({ throttle: 0 }, 2);
ok(evs.some((e) => e.type === 'flip'), 'clean flip landing awards flip boost'); ok(k.boostT > 0, 'boost granted');
({ race, step, evs, k } = mk()); step({ throttle: 1 }, 60 * 6); step({ throttle: 1, jump: true }, 1);
k.flipP = Math.PI; k.y = 0.1; k.vy = -3; const sp0 = k.speed; step({ throttle: 0 }, 2);
ok(evs.some((e) => e.type === 'crash-land') && k.speed < sp0 * 0.7, 'landing upside-down wipes out');
// manual gearbox
({ race, step, evs, k } = mk()); step({ throttle: 0, manual: true }, 60 * 3.2); step({ throttle: 1, manual: true }, 60 * 4);
ok(k.gear === 1 && k.limiter, 'manual: stays in 1st and hits the limiter (rpm ' + k.rpm.toFixed(2) + ')');
const v1 = k.speed; step({ throttle: 1, manual: true }, 60 * 2); ok(Math.abs(k.speed - v1) < 3, 'rev limiter caps speed in gear');
step({ throttle: 1, manual: true, gearUp: true }, 1); step({ throttle: 1, manual: true, gearUp: false }, 1);
ok(k.gear === 2, 'manual upshift works'); step({ throttle: 1, manual: true }, 60 * 3); ok(k.speed > v1 + 3, 'accelerates in 2nd');
// elimination: nobody finishes laps; last place is knocked out on schedule, last survivor wins
{
  const track = getTrack('apex');
  const entries = ['a', 'b', 'c', 'd'].map((id, i) => ({ id, name: id, vehicle: 'comet', color: 'crimson', skill: 0.3 + i * 0.2, slot: i, isPlayer: false }));
  const r = new Race({ track, laps: 3, entries, seed: 5, mode: 'elim', rubber: 0.5, items: false });
  const evs = []; for (let i = 0; i < 60 * 150 && r.state !== 'finished'; i++) { r.step(1 / 60); evs.push(...r.drain()); if (r.karts.every((k) => k.finished)) break; }
  const out = evs.filter((e) => e.type === 'elim');
  ok(out.length === 3, 'elimination knocks out all but one (' + out.length + ')');
  ok(r.karts.filter((k) => k.winner).length === 1, 'exactly one winner'); const res = r.results(); ok(res[0].id === r.karts.find((k) => k.winner).id, 'winner ranked first');
  ok(new Set(res.map((x) => x.place)).size === 4, 'unique places');
}
// slipstream: a car tucked behind another builds draft charge
{
  const track = getTrack('apex');
  const entries = [{ id: 'lead', name: 'L', vehicle: 'comet', color: 'crimson', skill: 0.9, slot: 0, isPlayer: false }, { id: 'me', name: 'Me', vehicle: 'comet', color: 'azure', skill: 0.8, slot: 1, isPlayer: false }, { id: 'c3', name: 'C', vehicle: 'comet', color: 'teal', skill: 0.85, slot: 2, isPlayer: false }];
  const r = new Race({ track, laps: 3, entries, seed: 9, items: false }); let maxD = 0;
  for (let i = 0; i < 60 * 40; i++) { r.step(1 / 60); maxD = Math.max(maxD, ...r.karts.map((k) => k.draft)); }
  ok(maxD > 0.2, 'draft charge builds behind another car (max ' + maxD.toFixed(2) + ')');
}

// ---- new items: pulse slows nearby karts, ghost grants invulnerability, spring launches
{
  const track = getTrack('apex');
  const entries = [0, 1, 2].map((i) => ({ id: 'a' + i, name: 'A' + i, vehicle: VEHICLES[i].id, color: '#fff', skill: 0.5 }));
  const race = new Race({ track, laps: 3, entries, seed: 3, rubber: 0 });
  for (let i = 0; i < 60 * 9; i++) race.step(1 / 60);
  const k = race.karts[0], o = race.karts[1];
  o.x = k.x + 6; o.z = k.z; o.speed = 40; k.item = 'pulse'; k.rollT = 0; k.itemCd = 0; race.useItem(k);
  ok(o.speed < 30, 'pulse slows nearby kart (' + o.speed.toFixed(1) + ')');
  k.item = 'ghost'; k.itemCd = 0; race.useItem(k); ok(k.ghostT > 4 && k.invulnT > 4, 'ghost grants invuln');
  ok(!race.hitKart(k, 'mine'), 'ghost blocks hits');
  k.item = 'spring'; k.itemCd = 0; k.air = false; race.useItem(k); ok(k.air && k.vy > 11.5, 'spring launches');
  
}


// ---- regression: player kart on autopilot after finishing must not crash the sim
{
  const track = getTrack('apex');
  const entries = [{ id: 'me', name: 'Me', vehicle: VEHICLES[0].id, color: '#fff', skill: 0.5, isPlayer: true }, { id: 'b', name: 'B', vehicle: VEHICLES[1].id, color: '#fff', skill: 0.5 }];
  const race = new Race({ track, laps: 1, entries, seed: 5, rubber: 0 });
  race.input = { steer: 0, throttle: 1, brake: 0, drift: false, item: false };
  for (let i = 0; i < 60 * 6; i++) race.step(1 / 60);
  let threw = false;
  try { race.player.finished = true; race.player.auto = true; for (let i = 0; i < 60 * 12; i++) race.step(1 / 60); } catch (e) { threw = true; console.log(e.message); }
  ok(!threw && Number.isFinite(race.player.x), 'finished player coasts under AI without crashing');
}

console.log(fails ? fails + ' FAILED' : 'physics ok'); process.exit(fails ? 1 : 0);