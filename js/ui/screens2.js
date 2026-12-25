// Second screen module: redesigned main menu, daily challenges, team battles and party (code) lobbies.
import { $, $$, esc } from './helpers.js';
import { ICON } from './icons.js';
import { store } from '../store.js';
import { api } from '../api.js';
import { PAINT_BY_ID, PAINTS } from '../core/vehicles.js';
import { RACE_TRACKS } from '../core/tracks.js';
import { classFor } from '../core/skill.js';
import { rollQuests, claimQuest, levelFromXp, dailyBonus, localDay } from '../core/economy.js';
import { trackThumb } from './thumbs.js';
import { totalStars, maxStars } from '../core/career.js';

const I = (d) => `<svg viewBox="0 0 48 48" aria-hidden="true">${d}</svg>`;
const ST = 'fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"';
export const ICON2 = {
  coin: I(`<circle cx="24" cy="24" r="17" fill="#ffc23a" stroke="#b97a00" stroke-width="3"/><circle cx="24" cy="24" r="11" fill="none" stroke="#b97a00" stroke-width="2.4"/><path d="M24 15v18M19 20h8a3 3 0 0 1 0 6h-6a3 3 0 0 0 0 6h8" fill="none" stroke="#b97a00" stroke-width="2.6" stroke-linecap="round"/>`),
  team: I(`<circle cx="16" cy="16" r="6" ${ST}/><circle cx="34" cy="16" r="6" ${ST}/><path d="M4 40c0-8 5-12 12-12s12 4 12 12M26 30c2-1.5 4-2 8-2 7 0 10 4 10 12" ${ST}/>`),
  party: I(`<path d="M8 16h32v20H8zM8 22h32M18 16v-5h12v5" ${ST}/><path d="M20 30h8" ${ST}/>`),
  shop: I(`<path d="M6 18l4-10h28l4 10zM8 18v22h32V18M20 40V28h8v12" ${ST}/>`),
  quest: I(`<path d="M12 6h24v36l-12-8-12 8z" ${ST}/><path d="M18 18l4 4 8-8" ${ST}/>`),
  car: I(`<path d="M5 30l3-9 7-5h18l6 5 4 3v6zM9 36a4 4 0 1 0 8 0M31 36a4 4 0 1 0 8 0" ${ST}/>`),
  link: I(`<path d="M20 28l8-8M17 22l-4 4a6 6 0 0 0 9 9l4-4M31 26l4-4a6 6 0 0 0-9-9l-4 4" ${ST}/>`),
};
const W_OPTS = [['auto', 'Auto'], ['clear', 'Clear'], ['rain', 'Rain'], ['storm', 'Storm'], ['snow', 'Snow'], ['fog', 'Fog']];
const MODES = { '1v1': 1, '2v2': 2, '3v3': 3 };
const pid = () => { try { let v = localStorage.getItem('slipstream.pid'); if (!v) { v = Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join(''); localStorage.setItem('slipstream.pid', v); } return v; } catch { return 'guest' + Math.floor(Math.random() * 1e9).toString(36); } };

export const screens2 = {
  // ---------------------------------------------------------------- main menu (v3)
  screenMenu() {
    this.setBack(null);
    let p = store.profile; this.demo();
    // daily bonus + quests for today
    const bonus = dailyBonus(p, localDay());
    if (bonus.ok) { store.update(bonus.patch); p = store.profile; setTimeout(() => this.coach.toast(`Daily bonus +${bonus.bonus} coins · ${bonus.streak}-day streak`, 2800), 700); }
    const q = rollQuests(p, localDay()), claimable = q.list.filter((x) => x.done && !x.claimed).length;
    const lv = levelFromXp(p.xp || 0), cls = classFor(p.rating), paint = PAINT_BY_ID[p.color] || PAINTS[0];
    const tile = (act, icon, title, sub, cls2 = '') => `<button class="tile ${cls2}" data-act="${act}"><span class="t-ic">${icon}</span><span class="t-tx"><b>${title}</b><small>${sub}</small></span><i class="t-sh"></i></button>`;
    const el = this.show(`<div class="screen shade menu3">
      <header class="m-top">
        <div class="logo">${document.querySelector('.boot-logo')?.innerHTML || ''}<div>GrandKarts<small>RACING</small></div></div>
        <span class="grow"></span>
        <div class="chip3 coins" title="Coins">${ICON2.coin}<b>${(p.coins ?? 0).toLocaleString()}</b></div>
        <button class="chip3 lvl" data-act="quests" title="Daily challenges"><span class="lv">LV <b>${lv.level}</b></span><span class="xbar"><i style="width:${Math.round(lv.frac * 100)}%"></i></span>${claimable ? `<em>${claimable}</em>` : ''}</button>
        <button class="chip3 me" data-act="settings"><span class="av" style="background:${paint.color}">${esc((p.name || 'D')[0].toUpperCase())}</span><span><b>${esc(p.name)}</b><small style="color:${cls.color}">${cls.name}</small></span></button>
      </header>
      <main class="m-grid">
        ${tile('quick', ICON.flag, 'Quick Race', 'Pick a track · 8 racers · adaptive rivals', 'hero')}
        ${tile('career', ICON.trophy, 'Career', `The Circuit · ★ ${totalStars(p.career)}/${maxStars()}`, 'c8')}
        ${tile('elim', ICON.flag, 'Elimination', 'Last place is out every 17 s', 'c9')}
        ${tile('team', ICON2.team, 'Team Battle', '1v1 · 2v2 · 3v3 — team points decide', 'c1')}
        ${tile('party', ICON2.party, 'Party Race', 'Share a code, race the same grid with friends', 'c2')}
        ${tile('gp', ICON.trophy, 'Grand Prix', 'Three-race cups', 'c3')}
        ${tile('time', ICON.clock, 'Time Trial', 'You vs the clock', 'c4')}
        ${tile('garage', ICON2.shop, 'Garage & Shop', 'Buy cars · paint · liveries', 'c5')}
        ${tile('quests', ICON2.quest, 'Daily Challenges', claimable ? `${claimable} reward${claimable > 1 ? 's' : ''} ready!` : 'Earn coins every day', 'c6' + (claimable ? ' ping' : ''))}
        ${tile('ach', ICON.trophy, 'Achievements', `${Object.keys(p.ach || {}).length} earned`, 'c10')}
        ${tile('records', ICON.board, 'Records', 'Leaderboards & bests', 'c7')}
      </main>
      <footer class="m-foot"><button class="btn sm ghost" data-act="help">${ICON.help} How to play</button><button class="btn sm ghost" data-act="settings">${ICON.gear} Settings</button><span class="grow"></span>${store.signedIn ? '<button class="btn sm ghost" data-act="logout">Sign out</button>' : '<button class="btn sm ghost" data-act="signup">Create account to save online</button>'}</footer>
    </div>`);
    this.audio.startMusicOnce('menu');
    this.bind(el, { career: () => this.screenCareer(), elim: () => this.screenSetup('elim'), ach: () => this.screenAchievements(), quick: () => this.screenSetup('quick'), team: () => this.screenSetup('team'), party: () => this.screenParty(), gp: () => this.screenSetup('gp'), time: () => this.screenSetup('time'), garage: () => this.screenGarage(), quests: () => this.screenQuests(), records: () => this.screenRecords(), help: () => this.screenHelp(), settings: () => this.screenSettings(),
      logout: async () => { await store.logout(); this.screenTitle(); }, signup: () => this.screenTitle() });
    $('.tile.hero', el)?.focus({ preventScroll: true });
  },

  // ---------------------------------------------------------------- daily challenges
  screenQuests() {
    this.setBack(() => this.screenMenu()); this.demoOff?.();
    const draw = () => {
      const p = store.profile, q = rollQuests(p, localDay()), lv = levelFromXp(p.xp || 0);
      const rows = q.list.map((x) => {
        const pct = Math.min(100, Math.round((x.progress / x.goal) * 100));
        return `<div class="qrow ${x.done ? 'done' : ''}"><div class="q-i">${x.done ? ICON.flag : ICON2.quest}</div><div class="q-m"><b>${esc(x.desc)}</b><div class="qbar"><i style="width:${pct}%"></i></div><small>${x.progress}/${x.goal}</small></div>
          ${x.claimed ? '<span class="q-ok">Claimed</span>' : x.done ? `<button class="btn primary sm" data-claim="${x.id}">+${x.reward} ${ICON2.coin}</button>` : `<span class="q-rw">+${x.reward} ${ICON2.coin}</span>`}</div>`;
      }).join('');
      return `<div class="top"><button class="back" data-act="back">${ICON.back}</button><div><h2>Daily challenges</h2><div class="dim small">New ones every day. Streak: <b>${p.questStreak || 1}</b> day${(p.questStreak || 1) > 1 ? 's' : ''} · login bonus grows up to 250 coins.</div></div><span class="grow"></span><div class="chip3 coins">${ICON2.coin}<b>${(p.coins || 0).toLocaleString()}</b></div></div>
        <div class="panel pad" style="margin:14px 0"><div class="row"><b style="font:700 20px var(--disp)">Level ${lv.level}</b><span class="grow"></span><span class="tiny dim">${lv.into} / ${lv.need} XP</span></div><div class="qbar big"><i style="width:${Math.round(lv.frac * 100)}%"></i></div></div>
        <div class="qlist">${rows}</div>
        <div class="panel pad tiny dim" style="margin-top:14px">Earn coins by finishing races (more for podiums and wins), drifting, clean laps and team victories. Spend them in the Garage.</div>`;
    };
    const el = this.show(`<div class="screen shade-full" id="qs">${draw()}</div>`);
    el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-claim]');
      if (b) { const r = claimQuest(store.profile, b.dataset.claim); if (r.ok) { store.update(r.patch); this.audio.sfx('pickup'); this.coach.toast(`+${r.reward} coins`, 1200); $('#qs', el).innerHTML = draw(); } return; }
      if (e.target.closest('[data-act=back]')) this.screenMenu();
    });
  },

  // ---------------------------------------------------------------- party lobby (create / join by code)
  async screenParty(code) {
    this.setBack(() => { this.partyStop?.(); this.screenMenu(); }); this.demoOff?.();
    const p = store.profile, me = pid();
    const draw = (html) => this.show(`<div class="screen shade-full"><div class="top"><button class="back" data-act="back">${ICON.back}</button><div><h2>Party race</h2><div class="dim small">Friends join with a code and race <b>live</b> on the same track: you see each other’s karts, with the same weather and start. Results are ranked in the lobby.</div></div></div>${html}</div>`);
    if (!code) {
      const el = draw(`<div class="party-start"><div class="panel pad col"><h3>Host a party</h3><div class="dim small">Pick the format; you choose the track in the lobby.</div>
        <div class="opts" id="pm">${['ffa', '1v1', '2v2', '3v3'].map((m, i) => `<button class="opt ${i === 0 ? 'on' : ''}" data-m="${m}">${m === 'ffa' ? 'Free-for-all' : m}</button>`).join('')}</div>
        <button class="btn primary wide" id="mk">Create party</button><div class="err" id="e1"></div></div>
        <div class="panel pad col"><h3>Join with a code</h3><input class="inp code" id="cd" maxlength="5" placeholder="ABCDE" spellcheck="false" autocapitalize="characters"><button class="btn wide" id="jn">Join</button><div class="err" id="e2"></div></div></div>`);
      let mode = 'ffa';
      el.addEventListener('click', (e) => { const b = e.target.closest('[data-m]'); if (b) { mode = b.dataset.m; $$('#pm .opt', el).forEach((x) => x.classList.toggle('on', x === b)); this.audio.sfx('ui'); } else if (e.target.closest('[data-act=back]')) this.screenMenu(); });
      $('#mk', el).onclick = async () => {
        const r = await api.partyCreate({ name: p.name, track: 'apex', laps: 3, weather: 'auto', mode, fill: true, pid: me, vehicle: p.vehicle, color: p.color });
        if (!r.ok) return ($('#e1', el).textContent = r.error || 'Could not create a party (are you online?)');
        this.screenParty(r.code);
      };
      $('#jn', el).onclick = async () => {
        const c = $('#cd', el).value.trim().toUpperCase(); if (c.length < 4) return ($('#e2', el).textContent = 'Enter the 5-letter code.');
        const r = await api.partyJoin(c, { pid: me, name: p.name, vehicle: p.vehicle, color: p.color });
        if (!r.ok) return ($('#e2', el).textContent = r.status === 404 ? 'No party with that code.' : r.error || 'Could not join.');
        this.screenParty(c);
      };
      return;
    }
    // lobby
    let party = null, stopped = false, started = false;
    this.partyStop = () => { stopped = true; api.partyLeave(code, { pid: me }); };
    const render = () => {
      const s = party.settings, host = party.players.find((x) => x.me)?.host, team = s.mode !== 'ffa';
      const pl = party.players.map((x) => `<div class="prow ${x.me ? 'me' : ''} ${team ? 't' + x.team : ''}"><span class="av" style="background:${(PAINT_BY_ID[x.color] || PAINTS[0]).color}">${esc((x.name || '?')[0].toUpperCase())}</span><b>${esc(x.name)}</b>${x.host ? '<em>HOST</em>' : ''}${team ? `<small>${x.team ? 'Red' : 'Blue'} team</small>` : ''}<span class="grow"></span>${x.result ? `<span class="pres">${x.result.finished ? '#' + (party.ranking.find((r) => r.id === x.id)?.place || '?') : 'DNF'} · ${x.result.time ? x.result.time.toFixed(2) + 's' : ''}</span>` : ''}</div>`).join('');
      const rank = party.status !== 'lobby' && party.ranking?.length ? `<div class="panel pad"><h3>Results</h3>${party.ranking.map((r) => `<div class="prow"><b>#${r.place}</b><span>${esc(r.name)}</span><span class="grow"></span><span>${r.finished ? r.time.toFixed(2) + 's' : 'DNF'}</span></div>`).join('')}${party.teams ? `<div class="tiny" style="margin-top:8px">Team points — Blue ${party.teams.points[0]} · Red ${party.teams.points[1]} ${party.teams.winner != null ? '· Winner: ' + (party.teams.winner ? 'Red' : 'Blue') : ''}</div>` : ''}</div>` : '';
      const el = $('#lobby');
      el.innerHTML = `<div class="lobby-grid"><div class="panel pad col"><div class="row"><div><div class="tiny dim">PARTY CODE</div><div class="bigcode" id="bc" title="Click to copy">${code}</div></div><span class="grow"></span><button class="btn sm ghost" id="cp">${ICON2.link} Copy invite</button></div>
        <div class="tiny dim">Mode: <b>${s.mode === 'ffa' ? 'Free-for-all' : s.mode}</b> · ${party.players.length}/${party.cap} players${s.fill ? ' · AI fills empty grid spots' : ''}</div>
        <div class="plist">${pl}</div>${rank}</div>
        <div class="panel pad col"><h3>Race settings</h3>
          ${RACE_TRACKS.length ? `<div class="grid-tracks mini">${RACE_TRACKS.map((t) => `<button class="tcard ${s.track === t.id ? 'sel' : ''}" data-tr="${t.id}" ${host ? '' : 'disabled'}><img src="${trackThumb(t.id, 200, 120)}" alt=""><div class="tb"><b>${esc(t.name)}</b></div></button>`).join('')}</div>` : ''}
          <div class="opts">${W_OPTS.map(([k, l]) => `<button class="opt ${s.weather === k || (k === 'auto' && s.weather === 'default') ? 'on' : ''}" data-wx="${k}" ${host ? '' : 'disabled'}>${l}</button>`).join('')}</div>
          <div class="opts">${[3, 5].map((n) => `<button class="opt ${s.laps === n ? 'on' : ''}" data-lp="${n}" ${host ? '' : 'disabled'}>${n} laps</button>`).join('')}</div>
          ${party.status === 'lobby' ? (host ? '<button class="btn primary wide" id="st">Start race</button><div class="tiny dim">Everyone starts together after a short countdown.</div>' : '<div class="tiny dim">Waiting for the host to start…</div>') : `<div class="tiny dim">Status: ${party.status}</div>`}
          <div class="err" id="pe"></div></div></div>`;
      $('#cp', el).onclick = () => { const url = location.origin + '/?party=' + code; navigator.clipboard?.writeText(`Join my GrandKarts party: ${code}  ${url}`); this.coach.toast('Invite copied', 1000); };
      const st = $('#st', el); if (st) st.onclick = async () => { const r = await api.partyStart(code, { pid: me }); if (!r.ok) $('#pe', el).textContent = r.error || 'Cannot start yet.'; };
    };
    const rootEl = draw('<div id="lobby"><div class="dim" style="padding:30px">Connecting…</div></div>');
    const host = () => party?.players.find((x) => x.me)?.host;
    rootEl.addEventListener('click', async (e) => {
      if (!party) return; const b = e.target.closest('[data-tr],[data-wx],[data-lp]'); if (b && host() && !b.disabled) { /* host settings edit via update */
        const patch = { pid: me }; if (b.dataset.tr) patch.track = b.dataset.tr; if (b.dataset.wx) patch.weather = b.dataset.wx; if (b.dataset.lp) patch.laps = +b.dataset.lp;
        await api.partyUpdate(code, patch); poll(); }
      if (e.target.closest('[data-act=back]')) { stopped = true; this.partyStop = null; api.partyLeave(code, { pid: me }); this.screenMenu(); }
    });
    const poll = async () => {
      if (stopped) return; const r = await api.partyGet(code, me);
      if (stopped || !$('#lobby')) { stopped = true; return; }
      if (!r.ok) { $('#lobby').innerHTML = `<div class="panel pad">${r.status === 404 ? 'This party has expired.' : 'Connection lost… retrying'}</div>`; if (r.status !== 404) setTimeout(poll, 3000); return; }
      if (!r.party) { setTimeout(poll, 1500); return; } // transient empty reply: just retry
      party = r.party; render();
      if (party.status === 'racing' && !started && !party.players.find((x) => x.me)?.result) { started = true; stopped = true; this.partyStop = null; return this.runPartyRace(code, party); }
      setTimeout(poll, party.status === 'lobby' ? 1800 : 3000);
    };
    poll();
  },
};
