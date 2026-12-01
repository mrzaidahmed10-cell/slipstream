// Economy: coins, XP/levels, daily quests, vehicle purchases. Pure logic, no DOM, no storage.
// Every function takes a profile snapshot and returns a PATCH (or result) — the caller applies it with store.update().
// NOTE: balances live in the client profile and the server only clamps them; this is a casual-game economy, not anti-cheat.
import { VEHICLE_BY_ID } from './vehicles.js';

export const DEFAULT_PRICE = 600;
export const START_COINS = 500;
export const MAX_COINS = 9999999;
export const DEFAULT_OWNED = ['comet', 'pip'];

const DIFF_MULT = { easy: 0.8, normal: 1, medium: 1, auto: 1, hard: 1.25, expert: 1.5, pro: 1.5 };
const PLACE_BONUS = { 1: 150, 2: 100, 3: 70, 4: 50 };

// Local calendar date 'YYYY-MM-DD' (the player's own day, not UTC).
export function localDay(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
const dayNum = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); return m ? Math.round(Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86400000) : NaN; };

// ------------------------------------------------------------------ race rewards
// "clean race" = no collisions: stats.collisions if provided, else stats.hits.
export function raceRewards({ place = 99, total = 1, mode = 'race', difficulty = 'auto', laps = 3, stats = {}, finished = true, team = null } = {}) {
  const lines = [];
  const add = (label, coins) => { coins = Math.round(coins); if (coins > 0) lines.push({ label, coins }); };
  if (!finished) {
    add('Did not finish', 15);
    return { total: lines.reduce((a, l) => a + l.coins, 0), lines };
  }
  const trial = mode === 'time' || total < 2;
  const drifts = Math.max(0, Math.min(20, stats.driftBoosts | 0));
  if (trial) {
    add('Time trial', 30);
    add('Drift boosts', drifts * 2);
  } else {
    add('Finish bonus', 40);
    add(`P${place} bonus`, PLACE_BONUS[place] || 0);
    add('Drift boosts', drifts * 3);
    const collisions = stats.collisions != null ? stats.collisions : stats.hits;
    if ((collisions | 0) === 0) add('Clean race', 25);
    if (team && team.won) add('Team win', 40);
  }
  const mult = (DIFF_MULT[difficulty] || 1) * (laps >= 5 ? 1.25 : 1);
  if (mult !== 1) {
    // Scale each line so labels still sum to the total.
    for (const l of lines) l.coins = Math.round(l.coins * mult);
  }
  return { total: lines.reduce((a, l) => a + l.coins, 0), lines };
}

// ------------------------------------------------------------------ xp / levels
export function xpFor({ place = 99, total = 1, mode = 'race', finished = true, stats = {} } = {}) {
  if (!finished) return 10;
  let xp = 40 + Math.min(20, stats.driftBoosts | 0) * 2;
  if (mode !== 'time' && total > 1) xp += { 1: 80, 2: 55, 3: 40, 4: 25 }[place] || 10;
  return xp;
}
// Cumulative xp needed to reach level L: L1=0, L2=120, L3=360, L4=720 ...
const xpToReach = (L) => 60 * (L - 1) * L / 2;
export function levelFromXp(xp) {
  xp = Math.max(0, +xp || 0);
  let L = 1; while (L < 99 && xp >= xpToReach(L + 1)) L++;
  const base = xpToReach(L), next = xpToReach(L + 1);
  return { level: L, into: xp - base, need: next - base, frac: L >= 99 ? 1 : (xp - base) / (next - base) };
}

// ------------------------------------------------------------------ quests
const DESERT = ['dune'], WINTER = ['frost'];
const raced = (s) => s.finished !== false;
const placed = (s) => raced(s) && s.mode !== 'time' && s.total > 1;
// pool entry: { id, desc, goal, reward, gain(summary) -> progress increment }
export const QUEST_POOL = [
  { id: 'win1', desc: 'Win a race', goal: 1, reward: 120, gain: (s) => (placed(s) && s.place === 1 ? 1 : 0) },
  { id: 'finish3', desc: 'Finish 3 races', goal: 3, reward: 100, gain: (s) => (raced(s) ? 1 : 0) },
  { id: 'finish5', desc: 'Finish 5 races', goal: 5, reward: 170, gain: (s) => (raced(s) ? 1 : 0) },
  { id: 'drift10', desc: 'Land 10 drift boosts', goal: 10, reward: 90, gain: (s) => (s.stats && s.stats.driftBoosts) | 0 },
  { id: 'drift25', desc: 'Land 25 drift boosts', goal: 25, reward: 160, gain: (s) => (s.stats && s.stats.driftBoosts) | 0 },
  { id: 'items8', desc: 'Use 8 items', goal: 8, reward: 80, gain: (s) => (s.stats && s.stats.itemsUsed) | 0 },
  { id: 'hit3', desc: 'Hit 3 rivals', goal: 3, reward: 90, gain: (s) => (s.stats && s.stats.hits) | 0 },
  { id: 'podium_desert', desc: 'Podium on Dune Run', goal: 1, reward: 140, gain: (s) => (placed(s) && s.place <= 3 && DESERT.includes(s.trackId) ? 1 : 0) },
  { id: 'podium_winter', desc: 'Podium on Frostbite Pass', goal: 1, reward: 140, gain: (s) => (placed(s) && s.place <= 3 && WINTER.includes(s.trackId) ? 1 : 0) },
  { id: 'podium2', desc: 'Reach the podium twice', goal: 2, reward: 150, gain: (s) => (placed(s) && s.place <= 3 ? 1 : 0) },
  { id: 'lap_record', desc: 'Set a new personal lap record', goal: 1, reward: 110, gain: (s) => (s.bestLapImproved ? 1 : 0) },
  { id: 'time_trial', desc: 'Run a time trial', goal: 1, reward: 60, gain: (s) => (raced(s) && s.mode === 'time' ? 1 : 0) },
  { id: 'team_win', desc: 'Win a team race', goal: 1, reward: 250, gain: (s) => (s.teamWon ? 1 : 0) },
  { id: 'rain', desc: 'Finish a race in the rain', goal: 1, reward: 100, gain: (s) => (raced(s) && s.weather === 'rain' ? 1 : 0) },
  { id: 'snow', desc: 'Finish a race in the snow', goal: 1, reward: 100, gain: (s) => (raced(s) && s.weather === 'snow' ? 1 : 0) },
];
const POOL_BY_ID = Object.fromEntries(QUEST_POOL.map((q) => [q.id, q]));

function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
function mulberry(a) { return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// Today's 3 quests. Same day -> same quests for everyone (and the existing list, with progress, if already rolled).
export function rollQuests(profile, todayStr = localDay()) {
  const cur = profile && profile.quests;
  if (cur && cur.day === todayStr && Array.isArray(cur.list) && cur.list.length) return cur;
  const rnd = mulberry(hashStr('slipstream:' + todayStr));
  const pool = QUEST_POOL.slice();
  for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
  const list = pool.slice(0, 3).map((q) => ({ id: q.id, desc: q.desc, goal: q.goal, progress: 0, reward: q.reward, done: false, claimed: false }));
  return { day: todayStr, list };
}

// ------------------------------------------------------------------ settle a race
// summary: { trackId, place, total, mode, weather, stats:{driftBoosts,hits,itemsUsed}, bestLapImproved, teamWon, difficulty?, laps?, finished?, day? }
// Returns { patch, rewards, xpGained, levelUp, questsCompleted:[quest] }. Stats counters (wins/podiums/...) stay with store.recordRace.
export function settleRace(profile, summary) {
  const day = summary.day || localDay();
  const rewards = raceRewards({ ...summary, team: summary.teamWon ? { won: true } : null });
  const xpGained = xpFor(summary);
  const quests = JSON.parse(JSON.stringify(rollQuests(profile, day)));
  const completed = [];
  for (const q of quests.list) {
    const def = POOL_BY_ID[q.id]; if (!def || q.done) continue;
    q.progress = Math.min(q.goal, q.progress + Math.max(0, def.gain(summary) || 0));
    if (q.progress >= q.goal) { q.done = true; completed.push(q); }
  }
  const coins = Math.min(MAX_COINS, (profile.coins == null ? START_COINS : profile.coins) + rewards.total);
  const xp = (profile.xp || 0) + xpGained;
  const before = levelFromXp(profile.xp || 0).level, after = levelFromXp(xp).level;
  const patch = { coins, xp, level: after, quests, lifetimeCoins: (profile.lifetimeCoins || 0) + rewards.total };
  return { patch, rewards, xpGained, levelUp: after > before, questsCompleted: completed };
}
export const applyRace = (profile, summary) => settleRace(profile, summary).patch;

export function claimQuest(profile, id) {
  const quests = profile.quests && JSON.parse(JSON.stringify(profile.quests));
  const q = quests && quests.list.find((x) => x.id === id);
  if (!q) return { ok: false, error: 'No such quest' };
  if (!q.done) return { ok: false, error: 'Quest not finished yet' };
  if (q.claimed) return { ok: false, error: 'Already claimed' };
  q.claimed = true;
  const coins = Math.min(MAX_COINS, (profile.coins || 0) + q.reward);
  return { ok: true, reward: q.reward, patch: { coins, quests, lifetimeCoins: (profile.lifetimeCoins || 0) + q.reward } };
}

// ------------------------------------------------------------------ shop
export const priceOf = (id) => { const v = VEHICLE_BY_ID[id]; return v ? (Number.isFinite(v.price) ? v.price : DEFAULT_PRICE) : null; };
export function buyVehicle(profile, id) {
  const price = priceOf(id);
  if (price == null) return { ok: false, error: 'Unknown vehicle' };
  const owned = profile.owned || DEFAULT_OWNED;
  if (owned.includes(id)) return { ok: false, error: 'Already owned' };
  const coins = profile.coins == null ? START_COINS : profile.coins;
  if (coins < price) return { ok: false, error: `Need ${price - coins} more coins` };
  return { ok: true, price, patch: { coins: coins - price, owned: [...owned, id] } };
}

// ------------------------------------------------------------------ daily login bonus
// Streak 1,2,3... pays 50,90,130,170,210,250 (cap). Missing a day resets to 1. Also rolls today's quests.
export function dailyBonus(profile, todayStr = localDay()) {
  if (profile.lastQuestDay === todayStr) return { ok: false, error: 'Already claimed today' };
  const gap = dayNum(todayStr) - dayNum(profile.lastQuestDay);
  const streak = gap === 1 ? (profile.questStreak || 0) + 1 : 1;
  const bonus = Math.min(250, 50 + (streak - 1) * 40);
  return {
    ok: true, bonus, streak,
    patch: { coins: Math.min(MAX_COINS, (profile.coins == null ? START_COINS : profile.coins) + bonus), lifetimeCoins: (profile.lifetimeCoins || 0) + bonus, questStreak: streak, lastQuestDay: todayStr, quests: rollQuests(profile, todayStr) },
  };
}
