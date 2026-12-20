// Career "Circuit": four tiers of events, each with three star objectives. Stars unlock tiers and pay coins.
// Objectives are evaluated against the finished race (place + the player's per-race stats).

export const OBJ = {
  place: (n) => ({ k: 'place', n, id: 'place' + n, text: n === 1 ? 'Win the race' : `Finish top ${n}`, test: (r) => r.finished && r.place <= n, live: (s) => s.place }),
  flips: (n) => ({ k: 'cnt', st: 'flips', n, id: 'flips' + n, text: `Land ${n} flip${n > 1 ? 's' : ''}`, test: (r) => r.stats.flips >= n }),
  clean: (n = 0) => ({ k: 'cap', n, id: 'clean' + n, text: n ? `Hit walls or karts ≤ ${n} times` : 'No collisions', test: (r) => r.finished && r.stats.hits + r.stats.wallHits <= n }),
  drifts: (n) => ({ k: 'cnt', st: 'driftBoosts', n, id: 'drifts' + n, text: `${n} drift boosts`, test: (r) => r.stats.driftBoosts >= n }),
  shifts: (n) => ({ k: 'cnt', st: 'perfectShifts', n, id: 'shifts' + n, text: `${n} perfect shifts`, test: (r) => r.stats.perfectShifts >= n }),
  slings: (n) => ({ k: 'cnt', st: 'slingshots', n, id: 'slings' + n, text: `${n} slingshot${n > 1 ? 's' : ''}`, test: (r) => (r.stats.slingshots || 0) >= n }),
  items: (n) => ({ k: 'cnt', st: 'itemsUsed', n, id: 'items' + n, text: `Use ${n} items`, test: (r) => r.stats.itemsUsed >= n }),
  par: (sec) => ({ k: 'par', n: sec, id: 'par' + sec, text: `Finish under ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`, test: (r) => r.finished && r.time > 0 && r.time <= sec }),
  jumps: (n) => ({ k: 'cnt', st: 'jumps', n, id: 'jumps' + n, text: `Jump ${n} times`, test: (r) => r.stats.jumps >= n }),
};
const O = OBJ;

export const TIERS = [
  { id: 'rookie', name: 'Rookie', need: 0, color: '#38c15c', bonus: 150 },
  { id: 'pro', name: 'Pro', need: 10, color: '#2f6fe0', bonus: 300 },
  { id: 'elite', name: 'Elite', need: 22, color: '#9a4dff', bonus: 600 },
  { id: 'legend', name: 'Legend', need: 36, color: '#e8a317', bonus: 1200 },
];

// kind: race | elim | time | team ; diff: rival skill preset id ('easy'..'expert') ; unlock: free vehicle on tier clear
const E = (tier, id, name, kind, track, o, objs) => ({ tier, id, name, kind, track, laps: 3, weather: 'auto', items: true, diff: 'standard', ...o, objs });

export const EVENTS = [
  // Rookie
  E('rookie', 'r1', 'Open Doors', 'race', 'apex', { laps: 2, diff: 'relaxed', weather: 'clear' }, [O.place(4), O.drifts(3), O.clean(6)]),
  E('rookie', 'r2', 'Dust Devils', 'race', 'dune', { laps: 2, diff: 'relaxed' }, [O.place(4), O.jumps(2), O.items(2)]),
  E('rookie', 'r3', 'Against the Clock', 'time', 'cove', { laps: 2, items: false, diff: 'none' }, [O.par(95), O.drifts(4), O.clean(5)]),
  E('rookie', 'r4', 'Last Place Out', 'elim', 'apex~m', { diff: 'relaxed', weather: 'clear' }, [O.place(4), O.place(2), O.place(1)]),
  // Pro
  E('pro', 'p1', 'Frozen Lines', 'race', 'frost', { diff: 'standard', weather: 'snow' }, [O.place(3), O.drifts(6), O.clean(4)]),
  E('pro', 'p2', 'Slipstream 101', 'race', 'redwood', { diff: 'standard' }, [O.place(3), O.slings(2), O.items(3)]),
  E('pro', 'p3', 'Harbour Lights', 'race', 'neon', { diff: 'standard', weather: 'rain' }, [O.place(3), O.flips(1), O.clean(5)]),
  E('pro', 'p4', 'Tag Team', 'team', 'dune~m', { diff: 'standard', team: '2v2', laps: 2 }, [O.place(4), O.slings(1), O.items(2)]),
  E('pro', 'p5', 'Sudden Cull', 'elim', 'cove~m', { diff: 'standard' }, [O.place(4), O.place(2), O.place(1)]),
  // Elite
  E('elite', 'e1', 'Mirror Mirror', 'race', 'neon~m', { diff: 'hard' }, [O.place(3), O.drifts(10), O.slings(3)]),
  E('elite', 'e2', 'Storm Front', 'race', 'cove', { diff: 'hard', weather: 'storm', tod: 'dusk' }, [O.place(3), O.clean(3), O.flips(2)]),
  E('elite', 'e3', 'Perfect Shift', 'race', 'apex', { diff: 'hard', laps: 5, tod: 'night' }, [O.place(2), O.shifts(4), O.clean(8)]),
  E('elite', 'e4', 'Snow Cull', 'elim', 'frost~m', { diff: 'hard', weather: 'snow' }, [O.place(3), O.place(2), O.place(1)]),
  E('elite', 'e5', 'Three Is a Crowd', 'team', 'redwood~m', { diff: 'hard', team: '3v3' }, [O.place(3), O.slings(3), O.drifts(8)]),
  // Legend
  E('legend', 'l1', 'Fog of War', 'race', 'redwood', { diff: 'insane', weather: 'fog', laps: 3, tod: 'dusk' }, [O.place(2), O.clean(2), O.slings(4)]),
  E('legend', 'l2', 'Desert Gauntlet', 'elim', 'dune', { diff: 'insane' }, [O.place(3), O.place(2), O.place(1)]),
  E('legend', 'l3', 'Neon Grand Finale', 'race', 'neon', { diff: 'insane', laps: 5 }, [O.place(1), O.flips(3), O.clean(4)]),
  E('legend', 'l4', 'Ice Cold', 'race', 'frost~m', { diff: 'insane', weather: 'snow' }, [O.place(1), O.drifts(12), O.slings(5)]),
];
export const EVENT_BY_ID = Object.fromEntries(EVENTS.map((e) => [e.id, e]));
export const KIND_LABEL = { race: 'Race', elim: 'Elimination', time: 'Time Trial', team: 'Team Battle' };
export const STAR_COIN = 40;
export const TIER_UNLOCK = { pro: 'kestrel', elite: 'zephyr', legend: 'vortex' }; // free car on first reaching a tier clear (tier BEFORE)

export const eventsOf = (tier) => EVENTS.filter((e) => e.tier === tier);
export const starsOf = (career, id) => Math.min(3, Math.max(0, (career?.stars?.[id]) | 0));
export const totalStars = (career) => EVENTS.reduce((a, e) => a + starsOf(career, e.id), 0);
export const tierUnlocked = (career, tierId) => totalStars(career) >= TIERS.find((t) => t.id === tierId).need;
export const maxStars = () => EVENTS.length * 3;

// Evaluate objectives for a result row `me` ({place,time,estimated,stats}). Returns bool[] aligned to ev.objs.
export function evaluate(ev, me) {
  const r = { place: me.place, time: me.time, finished: !me.estimated, stats: me.stats || {} };
  return ev.objs.map((o) => { try { return !!o.test(r); } catch { return false; } });
}
// Merge into career, return { career, newStars, coins, tierCleared:[tierIds], unlocked: [vehicleId] }
export function applyResult(career, ev, passed) {
  const c = { stars: { ...(career?.stars || {}) }, done: { ...(career?.done || {}) } };
  const before = starsOf(career, ev.id), got = passed.filter(Boolean).length;
  // stars are awarded per objective count; completing the event (place objective is first) not required for partial stars
  const after = Math.max(before, got);
  c.stars[ev.id] = after;
  const newStars = after - before;
  let coins = newStars * STAR_COIN;
  const tierCleared = [], unlocked = [];
  const tierEvents = eventsOf(ev.tier);
  if (!career?.done?.[ev.tier] && tierEvents.every((e) => (c.stars[e.id] | 0) >= 1)) {
    c.done[ev.tier] = true; tierCleared.push(ev.tier); coins += TIERS.find((t) => t.id === ev.tier).bonus;
    const i = TIERS.findIndex((t) => t.id === ev.tier), nxt = TIERS[i + 1];
    if (nxt && TIER_UNLOCK[nxt.id]) unlocked.push(TIER_UNLOCK[nxt.id]);
  }
  return { career: c, newStars, coins, tierCleared, unlocked, stars: after };
}

// Live state of each objective during the race: 'ok' | 'fail' | 'pend'
export function liveStates(ev, snap) {
  const p = snap.player, st = p.stats || {};
  return ev.objs.map((o) => {
    if (o.k === 'cnt') return (st[o.st] || 0) >= o.n ? 'ok' : 'pend';
    if (o.k === 'cap') return st.hits + st.wallHits > o.n ? 'fail' : 'pend';
    if (o.k === 'par') return snap.time > o.n ? 'fail' : 'pend';
    if (o.k === 'place') return p.out && snap.rank > o.n ? 'fail' : 'pend';
    return 'pend';
  });
}
