// Achievements: checked after each race against lifetime counters (profile.life) + the race just run.
export const ACH = [
  { id: 'first', name: 'Green Flag', desc: 'Finish your first race', coins: 50, test: (l) => l.races >= 1 },
  { id: 'win1', name: 'Top of the Podium', desc: 'Win a race', coins: 80, test: (l) => l.wins >= 1 },
  { id: 'win10', name: 'Serial Winner', desc: 'Win 10 races', coins: 250, test: (l) => l.wins >= 10 },
  { id: 'races25', name: 'Regular', desc: 'Complete 25 races', coins: 150, test: (l) => l.races >= 25 },
  { id: 'flip1', name: 'Barrel Roll', desc: 'Land a flip', coins: 60, test: (l) => l.flips >= 1 },
  { id: 'flip25', name: 'Acrobat', desc: 'Land 25 flips in total', coins: 200, test: (l) => l.flips >= 25 },
  { id: 'jump50', name: 'Airtime', desc: 'Jump 50 times in total', coins: 120, test: (l) => l.jumps >= 50 },
  { id: 'drift50', name: 'Sideways', desc: '50 drift boosts in total', coins: 120, test: (l) => l.drifts >= 50 },
  { id: 'drift300', name: 'Drift King', desc: '300 drift boosts in total', coins: 350, test: (l) => l.drifts >= 300 },
  { id: 'shift20', name: 'Row Your Own', desc: '20 perfect shifts in total', coins: 150, test: (l) => l.shifts >= 20 },
  { id: 'sling1', name: 'Slingshot', desc: 'Pull off a slipstream slingshot', coins: 60, test: (l) => l.slings >= 1 },
  { id: 'sling25', name: 'Tow Truck', desc: '25 slingshots in total', coins: 220, test: (l) => l.slings >= 25 },
  { id: 'elim1', name: 'Survivor', desc: 'Finish an Elimination race in the top half', coins: 80, test: (l, r) => r?.mode === 'elim' && r.place <= Math.ceil(r.total / 2) },
  { id: 'elimwin', name: 'Last One Standing', desc: 'Win an Elimination race', coins: 180, test: (l) => l.elimWins >= 1 },
  { id: 'clean', name: 'Clean Sheet', desc: 'Win a race with no collisions', coins: 150, test: (l, r) => !!r && r.place === 1 && r.finished && r.hits + r.wallHits === 0 && r.mode !== 'time' },
  { id: 'mirror', name: 'Through the Looking Glass', desc: 'Finish a race on a Mirror track', coins: 80, test: (l) => l.mirror >= 1 },
  { id: 'rain', name: 'Rain Dancer', desc: 'Win a race in rain or storm', coins: 120, test: (l, r) => !!r && r.place === 1 && (r.weather === 'rain' || r.weather === 'storm') },
  { id: 'snow', name: 'Snow Plough', desc: 'Win a race in snow', coins: 120, test: (l, r) => !!r && r.place === 1 && r.weather === 'snow' },
  { id: 'team', name: 'Team Player', desc: 'Win a Team Battle', coins: 100, test: (l) => l.teamWins >= 1 },
  { id: 'career10', name: 'Rising Star', desc: 'Earn 10 Career stars', coins: 150, test: (l, r, c) => (c || 0) >= 10 },
  { id: 'career30', name: 'Headliner', desc: 'Earn 30 Career stars', coins: 400, test: (l, r, c) => (c || 0) >= 30 },
  { id: 'career54', name: 'Perfect Circuit', desc: 'Earn every Career star', coins: 1500, test: (l, r, c) => (c || 0) >= 54 },
  { id: 'rich', name: 'Pocket Change', desc: 'Earn 5,000 coins in total', coins: 250, test: (l, r, c, life) => (life || 0) >= 5000 },
];
export const ACH_BY_ID = Object.fromEntries(ACH.map((a) => [a.id, a]));
export const emptyLife = () => ({ races: 0, wins: 0, flips: 0, jumps: 0, drifts: 0, shifts: 0, slings: 0, elimWins: 0, teamWins: 0, mirror: 0 });

// race: { mode, place, total, finished, hits, wallHits, weather, trackId, stats, startedLast, teamWon }
export function updateLife(life, race) {
  const l = { ...emptyLife(), ...(life || {}) }, s = race.stats || {};
  if (race.finished) l.races++;
  if (race.finished && race.mode !== 'time' && race.place === 1) l.wins++;
  l.flips += s.flips | 0; l.jumps += s.jumps | 0; l.drifts += s.driftBoosts | 0; l.shifts += s.perfectShifts | 0; l.slings += s.slingshots | 0;
  if (race.mode === 'elim' && race.place === 1 && race.finished) l.elimWins++;
  if (race.teamWon) l.teamWins++;
  if (race.finished && String(race.trackId).endsWith('~m')) l.mirror++;
  return l;
}
// → { ach: newMap, earned: [def...], coins }
export function checkAchievements(have, life, race, careerStars, lifetimeCoins) {
  const ach = { ...(have || {}) }, earned = [];
  for (const a of ACH) {
    if (ach[a.id]) continue;
    let ok = false; try { ok = !!a.test(life, race, careerStars, lifetimeCoins); } catch {}
    if (ok) { ach[a.id] = 1; earned.push(a); }
  }
  return { ach, earned, coins: earned.reduce((s, a) => s + a.coins, 0) };
}
