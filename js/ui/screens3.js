// Third screen module: Career "Circuit" and Achievements.
import { $, esc } from './helpers.js';
import { ICON } from './icons.js';
import { store } from '../store.js';
import { trackThumb } from './thumbs.js';
import { TIERS, EVENTS, KIND_LABEL, eventsOf, starsOf, totalStars, tierUnlocked, maxStars, STAR_COIN, TIER_UNLOCK } from '../core/career.js';
import { ACH } from '../core/achievements.js';
import { getTrack } from '../core/tracks.js';

const stars = (n) => [0, 1, 2].map((i) => `<i class="${n > i ? 'on' : ''}">★</i>`).join('');
const wxLabel = { auto: 'Dynamic weather', clear: 'Clear', rain: 'Rain', storm: 'Storm', snow: 'Snow', fog: 'Fog' };

export const screens3 = {
  screenCareer(sel) {
    this.setBack(() => this.screenMenu()); this.demoOff?.();
    const p = store.profile, c = p.career, tot = totalStars(c);
    const open = sel && EVENTS.find((e) => e.id === sel);
    const tiers = TIERS.map((t) => {
      const un = tierUnlocked(c, t.id), evs = eventsOf(t.id), got = evs.reduce((a, e) => a + starsOf(c, e.id), 0);
      const cards = evs.map((e) => {
        const s = starsOf(c, e.id), tk = getTrack(e.track);
        return `<button class="ev ${un ? '' : 'locked'} ${open && open.id === e.id ? 'sel' : ''}" data-ev="${e.id}" ${un ? '' : 'disabled'} style="--tc:${t.color}"><img src="${trackThumb(e.track.replace('~m', ''), 280, 150)}" alt="" loading="lazy" ${e.track.endsWith('~m') ? 'style="transform:scaleX(-1)"' : ''}><span class="ek">${KIND_LABEL[e.kind]}</span><b>${esc(e.name)}</b><small>${esc(tk.def.name)}</small><span class="stars">${stars(s)}</span></button>`;
      }).join('');
      return `<section class="tier ${un ? '' : 'locked'}" style="--tc:${t.color}"><header><h3>${t.name}</h3><span class="dim small">${got}/${evs.length * 3} ★</span><span class="grow"></span>${un ? (c.done[t.id] ? '<span class="badge">CLEARED</span>' : `<span class="dim small">Clear every event once: +${t.bonus} coins${TIER_UNLOCK[TIERS[TIERS.findIndex((x) => x.id === t.id) + 1]?.id] ? ' + free car' : ''}</span>`) : `<span class="dim small">🔒 Needs ${t.need} ★</span>`}</header><div class="evs">${cards}</div></section>`;
    }).join('');
    const detail = open ? (() => {
      const e = open, s = starsOf(c, e.id), tk = getTrack(e.track);
      return `<div class="overlay" id="evd"><div class="panel modal evmodal"><div class="row"><div><div class="dim small" style="letter-spacing:.14em">${KIND_LABEL[e.kind].toUpperCase()} · ${esc(tk.def.name.toUpperCase())}</div><h2 style="margin:4px 0">${esc(e.name)}</h2></div><span class="grow"></span><span class="stars big">${stars(s)}</span></div>
        <div class="row wrap" style="gap:8px;margin:8px 0"><span class="chip">${e.kind === 'elim' ? 'Last place out every 17 s' : e.kind === 'time' ? e.laps + ' laps solo' : e.laps + ' laps'}</span><span class="chip">${wxLabel[e.weather] || e.weather}</span><span class="chip">Rivals: ${esc(e.diff)}</span>${e.kind === 'team' ? `<span class="chip">${e.team}</span>` : ''}</div>
        <div class="objs">${e.objs.map((o, i) => `<div class="ob2 ${s > i ? 'ok' : ''}"><i>${s > i ? '★' : '☆'}</i><span>${esc(o.text)}</span></div>`).join('')}</div>
        <div class="tiny dim" style="margin:6px 0 12px">Each completed objective is a star (+${STAR_COIN} coins the first time).</div>
        <button class="btn primary wide" data-go="${e.id}">Start event</button><button class="btn ghost wide" data-act="close">Close</button></div></div>`;
    })() : '';
    const el = this.show(`<div class="screen shade-full career">
      <div class="top"><button class="back" data-act="back">${ICON.back}</button><div><h2>Career · The Circuit</h2><div class="dim small">Earn stars from event objectives to unlock tougher tiers, bonus coins and free cars.</div></div><span class="grow"></span><div class="chip3"><b>★ ${tot}</b> / ${maxStars()}</div></div>
      <div class="tiers">${tiers}</div>${detail}</div>`);
    el.addEventListener('click', (e) => {
      const ev = e.target.closest('[data-ev]'), go = e.target.closest('[data-go]'), cl = e.target.closest('[data-act=close]');
      if (go) { this.audio.sfx('ui-ok'); this.runCareerEvent(go.dataset.go); }
      else if (ev && !ev.disabled) { this.audio.sfx('ui'); this.screenCareer(ev.dataset.ev); }
      else if (cl || e.target.id === 'evd') this.screenCareer();
      else if (e.target.closest('[data-act=back]')) this.screenMenu();
    });
  },

  screenAchievements() {
    this.setBack(() => this.screenMenu()); this.demoOff?.();
    const p = store.profile, have = p.ach || {}, n = ACH.filter((a) => have[a.id]).length;
    const rows = ACH.map((a) => `<div class="ach ${have[a.id] ? 'got' : ''}"><div class="ai">${have[a.id] ? '🏆' : '🔒'}</div><div class="am"><b>${esc(a.name)}</b><small>${esc(a.desc)}</small></div><span class="ar">${have[a.id] ? 'Earned' : '+' + a.coins}</span></div>`).join('');
    const el = this.show(`<div class="screen shade-full"><div class="top"><button class="back" data-act="back">${ICON.back}</button><div><h2>Achievements</h2><div class="dim small">${n} of ${ACH.length} earned · coins are paid automatically after the race.</div></div></div><div class="achlist">${rows}</div></div>`);
    this.bind(el, {});
  },
};
