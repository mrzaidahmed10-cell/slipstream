// End-to-end API test against the real handler with a mock KV.
import { onRequest } from '../functions/api/[[path]].js';
import { makeKV } from './mock-kv.mjs';
import * as eco from '../js/core/economy.js';
import { defaultProfile } from '../js/store.js';
const env = { SLIPSTREAM_KV: makeKV() };
let fails = 0;
const call = async (method, path, body, token, ip = '1.1.1.1') => {
  const headers = { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip }; if (token) headers.Authorization = 'Bearer ' + token;
  const r = await onRequest({ request: new Request('http://x' + path, { method, headers, body: body ? JSON.stringify(body) : undefined }), env });
  return { status: r.status, body: await r.json() };
};
const ok = (name, cond, extra = '') => { if (!cond) fails++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond ? '' : ' ' + extra)); };

let r = await call('GET', '/api/ping'); ok('ping', r.status === 200 && r.body.ok);
r = await call('POST', '/api/signup', { username: 'ab', password: 'secret1' }); ok('rejects short username', r.status === 400);
r = await call('POST', '/api/signup', { username: 'zaid', password: '123' }); ok('rejects short password', r.status === 400);
r = await call('POST', '/api/signup', { username: 'Zaid', password: 'secret1', profile: { name: '<b>Zed</b>', rating: 7, vehicle: 'comet' } });
ok('signup', r.status === 200 && r.body.token?.length === 64, JSON.stringify(r.body));
ok('profile sanitised', r.body.profile.rating === 1 && !/[<>]/.test(r.body.profile.name), JSON.stringify(r.body.profile));
const token = r.body.token;
ok('password not stored in plaintext', !JSON.stringify(env.SLIPSTREAM_KV._data).includes('secret1'));
r = await call('POST', '/api/signup', { username: 'zaid', password: 'secret1' }); ok('duplicate username 409', r.status === 409);
r = await call('POST', '/api/login', { username: 'zaid', password: 'wrongpw' }); ok('wrong password 401', r.status === 401);
r = await call('POST', '/api/login', { username: 'nobody', password: 'secret1' }); ok('unknown user 401', r.status === 401);
r = await call('POST', '/api/login', { username: 'ZAID', password: 'secret1' }); ok('login (case-insensitive)', r.status === 200 && r.body.token);
r = await call('GET', '/api/me'); ok('me requires auth', r.status === 401);
r = await call('GET', '/api/me', null, token); ok('me', r.status === 200 && r.body.username === 'zaid');
r = await call('PUT', '/api/me', { profile: { name: 'Zed', rating: 0.61, onboarded: true, bests: { apex: { lap: 44.2, race: 140 } }, evil: 'x' } }, token);
ok('save profile', r.status === 200 && r.body.profile.rating === 0.61 && !('evil' in r.body.profile) && r.body.profile.bests.apex.lap === 44.2, JSON.stringify(r.body));
r = await call('POST', '/api/score', { track: 'apex', mode: 'lap', time: 5 }, token); ok('rejects impossible lap', r.status === 422);
r = await call('POST', '/api/score', { track: 'nope', mode: 'lap', time: 50 }, token); ok('rejects unknown track', r.status === 400);
r = await call('POST', '/api/score', { track: 'apex', mode: 'lap', time: 47.5, vehicle: 'comet' }, token); ok('score accepted', r.status === 200 && r.body.improved && r.body.rank === 1);
r = await call('POST', '/api/score', { track: 'apex', mode: 'lap', time: 49.0 }, token); ok('slower score not an improvement', r.status === 200 && r.body.improved === false);
const t2 = (await call('POST', '/api/signup', { username: 'racer2', password: 'hunter22' })).body.token;
await call('POST', '/api/score', { track: 'apex', mode: 'lap', time: 45.1, vehicle: 'pip' }, t2);
r = await call('GET', '/api/leaderboard?track=apex&mode=lap'); ok('leaderboard sorted', r.body.entries.length === 2 && r.body.entries[0].u === 'racer2' && r.body.entries[1].u === 'zaid', JSON.stringify(r.body));
r = await call('POST', '/api/logout', null, token); r = await call('GET', '/api/me', null, token); ok('logout invalidates session', r.status === 401);

// ---- economy
{
  const base = { total: 8, mode: 'race', difficulty: 'auto', laps: 3, stats: { driftBoosts: 0, hits: 1 }, finished: true };
  const tot = (place, o = {}) => eco.raceRewards({ ...base, place, ...o }).total;
  ok('rewards monotonic with place', tot(1) > tot(2) && tot(2) > tot(3) && tot(3) > tot(4) && tot(4) > tot(5) && tot(5) >= tot(8));
  ok('DNF pays little', tot(1, { finished: false }) < tot(8) && tot(1, { finished: false }) > 0);
  ok('hard pays more than easy', tot(2, { difficulty: 'hard' }) > tot(2, { difficulty: 'easy' }));
  ok('drift boosts add coins', tot(3, { stats: { driftBoosts: 10, hits: 1 } }) > tot(3));
  const rr = eco.raceRewards({ ...base, place: 1 }); ok('reward lines sum to total', rr.total === rr.lines.reduce((a, l) => a + l.coins, 0));
  ok('time trial small reward', eco.raceRewards({ mode: 'time', place: 1, total: 1, finished: true }).total > 0 && eco.raceRewards({ mode: 'time', place: 1, total: 1 }).total < tot(1));
  ok('levels increase with xp', eco.levelFromXp(0).level === 1 && eco.levelFromXp(1000).level > eco.levelFromXp(200).level);
  const p0 = defaultProfile();
  const q1 = eco.rollQuests(p0, '2026-11-28'), q2 = eco.rollQuests(defaultProfile(), '2026-11-28'), q3 = eco.rollQuests(p0, '2026-11-29');
  ok('quests deterministic per day', q1.list.length === 3 && JSON.stringify(q1) === JSON.stringify(q2) && JSON.stringify(q1) !== JSON.stringify(q3), JSON.stringify([q1, q3]));
  ok('quests have valid rewards', q1.list.every((q) => q.reward >= 60 && q.reward <= 250 && q.goal >= 1));
  // progress + claim
  let prof = { ...p0, quests: { day: '2026-11-28', list: [{ id: 'win1', desc: 'Win', goal: 1, progress: 0, reward: 120, done: false, claimed: false }] } };
  const res = eco.settleRace(prof, { day: '2026-11-28', trackId: 'apex', place: 1, total: 8, mode: 'race', stats: { driftBoosts: 2, hits: 0, itemsUsed: 1 }, finished: true });
  ok('applyRace pays coins/xp and completes quest', res.patch.coins > prof.coins && res.patch.xp > 0 && res.patch.quests.list[0].done && res.questsCompleted.length === 1);
  prof = { ...prof, ...res.patch };
  const cl = eco.claimQuest(prof, 'win1'); ok('claimQuest pays once', cl.ok && cl.patch.coins === prof.coins + 120 && !eco.claimQuest({ ...prof, ...cl.patch }, 'win1').ok);
  ok('claim unfinished rejected', !eco.claimQuest(p0 && { ...p0, quests: q1 }, q1.list[0].id).ok);
  const newDay = eco.applyRace(prof, { day: '2026-11-30', trackId: 'apex', place: 5, total: 8, mode: 'race', stats: {} });
  ok('quests re-roll on a new day', newDay.quests.day === '2026-11-30');
  // shop
  const poor = { ...p0, coins: 10 };
  ok('buy: insufficient funds', eco.buyVehicle(poor, 'bruiser').ok === false);
  ok('buy: already owned', eco.buyVehicle(p0, 'comet').error === 'Already owned');
  ok('buy: unknown id', eco.buyVehicle(p0, 'nope').ok === false);
  const bought = eco.buyVehicle({ ...p0, coins: 5000 }, 'bruiser');
  ok('buy: success', bought.ok && bought.patch.owned.includes('bruiser') && bought.patch.coins === 5000 - bought.price);
  // daily bonus
  const d1 = eco.dailyBonus(p0, '2026-11-28'), d1b = eco.dailyBonus({ ...p0, ...d1.patch }, '2026-11-28');
  const d2 = eco.dailyBonus({ ...p0, ...d1.patch }, '2026-11-29'), d3 = eco.dailyBonus({ ...p0, ...d2.patch }, '2026-12-05');
  ok('daily bonus streak', d1.bonus === 50 && !d1b.ok && d2.streak === 2 && d2.bonus > 50 && d3.streak === 1);
  ok('daily bonus capped', eco.dailyBonus({ ...p0, questStreak: 40, lastQuestDay: '2026-11-27' }, '2026-11-28').bonus === 250);
}
// ---- profile economy persistence + clamping (server)
r = await call('POST', '/api/signup', { username: 'rich', password: 'secret1', profile: { coins: 99999999999, owned: ['comet', 'bad id!', 'x'.repeat(30), 'dart'], quests: { day: '2026-11-28', list: [{ id: 'win1', desc: '<b>x', goal: 1, progress: 9, reward: 5000, done: true }] }, level: 3, xp: 500, questStreak: 2, lastQuestDay: '2026-11-27' } });
ok('economy fields clamp + persist', r.body.profile.coins === 9999999 && r.body.profile.owned.join() === 'comet,dart' && r.body.profile.quests.list[0].progress === 1 && r.body.profile.quests.list[0].reward === 1000 && !/</.test(r.body.profile.quests.list[0].desc) && r.body.profile.xp === 500 && r.body.profile.lastQuestDay === '2026-11-27', JSON.stringify(r.body.profile));
r = await call('POST', '/api/signup', { username: 'poor', password: 'secret1' }); ok('economy defaults', r.body.profile.coins === 500 && r.body.profile.owned.join() === 'comet,pip' && r.body.profile.level === 1);

// ---- party races
{
  const P = (path, body, tok, ip = '2.2.2.2') => call('POST', path, body, tok, ip);
  const g = (code, pid) => call('GET', `/api/party/${code}${pid ? '?pid=' + pid : ''}`);
  r = await P('/api/party', { name: 'Host', track: 'nope', pid: 'hostpid1' }); ok('party: bad track 400', r.status === 400);
  r = await P('/api/party', { name: 'Host', track: 'apex', laps: 3, weather: 'rain', mode: '2v2', fill: false, pid: 'hostpid1', vehicle: 'comet', color: 'azure' });
  ok('party create', r.status === 200 && /^[A-HJKMNP-Z2-9]{5}$/.test(r.body.code) && r.body.party.players.length === 1 && r.body.party.players[0].host && r.body.party.players[0].me, JSON.stringify(r.body));
  const code = r.body.code;
  r = await g('ZZZZZ'); ok('party bad code 404', r.status === 404); r = await g('abc'); ok('party malformed code 404', r.status === 404);
  r = await g(code.toLowerCase(), 'hostpid1'); ok('party get (case-insensitive)', r.status === 200 && r.body.party.status === 'lobby' && r.body.party.settings.weather === 'rain');
  ok('party hides raw pids', !JSON.stringify(r.body).includes('hostpid1'));
  r = await P(`/api/party/${code}/start`, { pid: 'hostpid1' }); ok('start without opponents rejected (no fill)', r.status === 422);
  r = await P(`/api/party/${code}/join`, { pid: 'guestpid2', name: '<i>Gus</i>', vehicle: 'pip', color: 'lime' });
  ok('party join', r.status === 200 && r.body.party.players.length === 2 && r.body.party.players[1].team === 1 && !/[<>]/.test(r.body.party.players[1].name), JSON.stringify(r.body));
  r = await P(`/api/party/${code}/join`, { pid: 'guestpid2' }); ok('rejoin idempotent', r.status === 200 && r.body.party.players.length === 2);
  r = await P(`/api/party/${code}/update`, { pid: 'guestpid2', ready: true, vehicle: 'dart' }); ok('update ready/vehicle', r.body.party.players[1].ready && r.body.party.players[1].vehicle === 'dart');
  r = await P(`/api/party/${code}/update`, { pid: 'nobodyxx', ready: true }); ok('update by non-member 403', r.status === 403);
  r = await P(`/api/party/${code}/start`, { pid: 'guestpid2' }); ok('start by non-host rejected', r.status === 403);
  // team balance: 4 more joiners fill 2v2 (cap 4)
  await P(`/api/party/${code}/join`, { pid: 'guestpid3' }); await P(`/api/party/${code}/join`, { pid: 'guestpid4' });
  r = await P(`/api/party/${code}/join`, { pid: 'guestpid5' }); ok('2v2 capacity enforced', r.status === 409);
  r = await g(code); ok('teams balanced', r.body.party.players.filter((x) => x.team === 0).length === 2 && r.body.party.players.filter((x) => x.team === 1).length === 2);
  r = await P(`/api/party/${code}/result`, { pid: 'hostpid1', time: 100 }); ok('result before start rejected', r.status === 409);
  r = await P(`/api/party/${code}/start`, { pid: 'hostpid1' });
  const pt = r.body.party; ok('start ok', r.status === 200 && pt.status === 'racing' && Number.isInteger(pt.seed) && pt.seed >= 0 && pt.seed < 2 ** 32 && pt.startAt - Date.now() > 4000 && pt.startAt - Date.now() <= 9000, JSON.stringify(r.body));
  r = await P(`/api/party/${code}/join`, { pid: 'latecomer1' }); ok('join after start rejected', r.status === 409);
  r = await P(`/api/party/${code}/result`, { pid: 'guestpid2', time: 2 }); ok('implausible time rejected', r.status === 422);
  await P(`/api/party/${code}/result`, { pid: 'guestpid2', time: 101.5, bestLap: 33.1, place: 2 });
  r = await P(`/api/party/${code}/result`, { pid: 'guestpid2', time: 50, place: 1 }); ok('one result per pid', r.body.duplicate === true);
  await P(`/api/party/${code}/result`, { pid: 'hostpid1', time: 99.25, bestLap: 32.8, place: 1 });
  await P(`/api/party/${code}/result`, { pid: 'guestpid3', finished: false });
  r = await g(code); ok('still racing until all in', r.body.party.status === 'racing');
  r = await P(`/api/party/${code}/leave`, { pid: 'guestpid4' }); // DNF
  r = await g(code, 'hostpid1');
  ok('auto-finish + ranking', r.body.party.status === 'done' && r.body.party.ranking[0].time === 99.25 && r.body.party.ranking[1].time === 101.5 && r.body.party.ranking[0].place === 1 && r.body.party.ranking[2].place === null && r.body.party.teams.points.length === 2, JSON.stringify(r.body.party.ranking));
  // ffa / fill / host handoff / account identity
  r = await P('/api/party', { track: 'dune', mode: 'ffa', fill: true, pid: 'solohost1' }); const c2 = r.body.code;
  r = await P(`/api/party/${c2}/start`, { pid: 'solohost1' }); ok('ffa solo start allowed with AI fill', r.status === 200);
  r = await P('/api/party', { track: 'dune', mode: 'ffa', pid: 'hhost001' }); const c3 = r.body.code;
  await P(`/api/party/${c3}/join`, { pid: 'jjoin001' }); await P(`/api/party/${c3}/leave`, { pid: 'hhost001' });
  r = await g(c3, 'jjoin001'); ok('host handoff on leave', r.body.party.players.length === 1 && r.body.party.players[0].host);
  const rt = (await call('POST', '/api/login', { username: 'rich', password: 'secret1' }, null, '3.3.3.3')).body.token;
  r = await P('/api/party', { track: 'apex', mode: 'ffa', pid: 'ignored1' }, rt); ok('account party uses account name', r.status === 200 && r.body.party.players[0].name === 'rich', JSON.stringify(r.body));
  r = await P('/api/party', { track: 'apex' }); ok('party without pid/token 400', r.status === 400);
}
{ // WebRTC signalling relay: single-writer keys, members only
  const P = (path, body, ip = '5.5.5.5') => call('POST', path, body, null, ip);
  r = await P('/api/party', { name: 'H', track: 'iowacity', pid: 'sighost1', mode: 'ffa' }); const code = r.body.code;
  ok('party on iowacity allowed', r.status === 200 && !!code);
  r = await P(`/api/party/${code}/join`, { pid: 'sigguest1', name: 'G' }, '5.5.5.6');
  const ids = r.body.party.players; const gid = ids.find((x) => x.me).id, hid = ids.find((x) => !x.me).id;
  r = await P(`/api/party/${code}/sig`, { pid: 'sighost1', to: gid, data: '{"offer":1}' }); ok('sig post', r.status === 200, JSON.stringify(r.body));
  r = await call('GET', `/api/party/${code}/sig?pid=sigguest1&from=${hid}`); ok('sig delivered to recipient only', r.body.data === '{"offer":1}', JSON.stringify(r.body));
  r = await call('GET', `/api/party/${code}/sig?pid=sighost1&from=${hid}`); ok('sig not readable by sender', r.body.data === null);
  r = await call('GET', `/api/party/${code}/sig?pid=intruder1&from=${hid}`); ok('sig forbidden for non-members', r.status === 403);
  r = await P(`/api/party/${code}/sig`, { pid: 'intruder1', to: gid, data: 'x' }); ok('sig post by non-member rejected', r.status === 403);
  r = await P(`/api/party/${code}/sig`, { pid: 'sighost1', to: 'zzzzzzz', data: 'x' }); ok('sig to unknown player 404', r.status === 404);
}
{ // career / achievements persistence + sanitising
  const tk = (await call('POST', '/api/login', { username: 'zaid', password: 'secret1' }, null, '4.4.4.4')).body.token;
  r = await call('PUT', '/api/me', { profile: { career: { stars: { r1: 3, p1: 99, '<x>': 2 }, done: { rookie: true } }, ach: { first: 1, 'b<ad': 1 }, life: { races: 5, wins: -3, evil: 9 } } }, tk);
  r = await call('GET', '/api/me', null, tk); const pr = r.body.profile || {};
  ok('career stars clamped', pr.career?.stars?.r1 === 3 && pr.career.stars.p1 === 3 && !('<x>' in pr.career.stars) && pr.career.done.rookie === 1, JSON.stringify(pr.career));
  ok('achievements + life sanitised', pr.ach?.first === 1 && !('b<ad' in pr.ach) && pr.life?.races === 5 && pr.life.wins === 0 && !('evil' in pr.life), JSON.stringify([pr.ach, pr.life]));
}
let limited = false; for (let i = 0; i < 15; i++) { const x = await call('POST', '/api/login', { username: 'zaid', password: 'bad' + i }, null, '9.9.9.9'); if (x.status === 429) limited = true; }
ok('auth rate limit', limited);
console.log(fails ? `\n${fails} FAILED` : '\nall API tests passed'); process.exit(fails ? 1 : 0);
