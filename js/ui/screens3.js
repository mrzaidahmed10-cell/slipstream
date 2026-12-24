// Third screen module: Career "Circuit" and Achievements.
import { $, $$, esc } from './helpers.js';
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

  // ------------------------------------------------------------ photo mode
  startPhotoMode() {
    const g = this.game; $('#pause')?.remove(); this.photoOn = true; g.startPhoto(); this.hud.show(false);
    const ph = g.photo, w = document.createElement('div'); w.id = 'photo'; w.className = 'photo';
    w.innerHTML = `<div class="ph-hint">Drag to orbit · wheel to zoom · Shift + drag to raise · <kbd>Esc</kbd> to exit</div>
      <div class="ph-bar"><label>FOV<input type="range" id="ph-fov" min="22" max="95" value="${ph.fov}"></label><label>Tilt<input type="range" id="ph-roll" min="-30" max="30" value="0"></label>
      <div class="opts" id="ph-f">${['none', 'vivid', 'noir', 'vintage', 'dream'].map((f) => `<button class="opt ${f === 'none' ? 'on' : ''}" data-f="${f}">${f === 'none' ? 'Natural' : f[0].toUpperCase() + f.slice(1)}</button>`).join('')}</div>
      <button class="btn primary" id="ph-shot">Capture</button><button class="btn" id="ph-exit">Done</button></div><div class="ph-flash"></div>`;
    document.body.appendChild(w);
    let drag = false, shift = false;
    w.addEventListener('pointerdown', (e) => { if (e.target.closest('.ph-bar')) return; drag = true; shift = e.shiftKey || e.button === 2; w.setPointerCapture(e.pointerId); });
    w.addEventListener('pointerup', () => (drag = false)); w.addEventListener('contextmenu', (e) => e.preventDefault());
    w.addEventListener('pointermove', (e) => { if (!drag) return; if (shift) ph.h = Math.max(-0.5, Math.min(4, ph.h + e.movementY * 0.01)); else { ph.yaw -= e.movementX * 0.006; ph.pitch = Math.max(-0.1, Math.min(1.45, ph.pitch + e.movementY * 0.005)); } });
    w.addEventListener('wheel', (e) => { ph.dist = Math.max(2.4, Math.min(24, ph.dist * (1 + Math.sign(e.deltaY) * 0.08))); e.preventDefault(); }, { passive: false });
    $('#ph-fov', w).oninput = (e) => (ph.fov = +e.target.value); $('#ph-roll', w).oninput = (e) => (ph.roll = (+e.target.value * Math.PI) / 180);
    $('#ph-f', w).onclick = (e) => { const b = e.target.closest('[data-f]'); if (!b) return; g.photoFilter(b.dataset.f); $$('#ph-f .opt', w).forEach((o) => o.classList.toggle('on', o === b)); };
    $('#ph-exit', w).onclick = () => this.exitPhoto();
    $('#ph-shot', w).onclick = () => {
      g.renderFrame(0, performance.now() / 1000, 1);
      const a = document.createElement('a'); a.download = 'grandkarts-' + Date.now() + '.png'; a.href = g.canvas.toDataURL('image/png'); a.click();
      const f = $('.ph-flash', w); f.classList.add('on'); setTimeout(() => f.classList.remove('on'), 160); this.audio.sfx('ui-ok');
    };
    this.pauseBack = this.pauseBack || null; this.setBack(() => this.exitPhoto());
  },
  exitPhoto() {
    if (!this.photoOn) return; this.photoOn = false; $('#photo')?.remove(); this.game.stopPhoto(); this.hud.show(true);
    this.paused = false; this.showPause();
  },

  // ------------------------------------------------------------ instant replay
  watchReplay() {
    const g = this.game, scr = document.querySelector('.res-wrap')?.closest('.screen'); if (!g.startReplay()) return;
    if (scr) scr.style.visibility = 'hidden';
    const r = g.replay, w = document.createElement('div'); w.id = 'replay'; w.className = 'replay';
    w.innerHTML = `<div class="rp-tag">REPLAY</div><div class="rp-bar"><button id="rp-play" class="rp-b" title="Play / pause">❚❚</button><input id="rp-seek" type="range" min="0" max="1000" value="0"><span id="rp-time">0:00</span>
      <div class="seg" id="rp-spd"><button class="opt" data-s="0.25">¼×</button><button class="opt on" data-s="1">1×</button><button class="opt" data-s="2">2×</button></div>
      <div class="seg" id="rp-cam">${['Auto', 'Chase', 'Trackside', 'Orbit', 'Heli'].map((c, i) => `<button class="opt ${i === 0 ? 'on' : ''}" data-c="${i}">${c}</button>`).join('')}</div>
      <button class="btn primary" id="rp-exit">Done</button></div>`;
    document.body.appendChild(w); this.setBack(() => this.exitReplay());
    const seek = $('#rp-seek', w), tm = $('#rp-time', w), play = $('#rp-play', w);
    $('#rp-play', w).onclick = () => { r.paused = !r.paused; play.textContent = r.paused ? '▶' : '❚❚'; };
    seek.oninput = () => { r.t = (seek.value / 1000) * r.dur; r.pick = -99; };
    $('#rp-spd', w).onclick = (e) => { const b = e.target.closest('[data-s]'); if (!b) return; r.speed = +b.dataset.s; $$('#rp-spd .opt', w).forEach((o) => o.classList.toggle('on', o === b)); };
    $('#rp-cam', w).onclick = (e) => { const b = e.target.closest('[data-c]'); if (!b) return; const c = +b.dataset.c; r.auto = c === 0; if (c) r.cam = c - 1; $$('#rp-cam .opt', w).forEach((o) => o.classList.toggle('on', o === b)); };
    $('#rp-exit', w).onclick = () => this.exitReplay();
    this._rpTimer = setInterval(() => { if (!document.body.contains(w)) return; if (!r.paused) seek.value = (r.t / r.dur) * 1000; const s = Math.floor(r.t); tm.textContent = Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); if (r.t >= r.dur && !r.paused) { r.t = 0; r.pick = -99; } }, 120);
  },
  exitReplay() {
    clearInterval(this._rpTimer); $('#replay')?.remove(); this.game.stopReplay();
    const scr = document.querySelector('.res-wrap')?.closest('.screen'); if (scr) scr.style.visibility = '';
    this.setBack(() => this.screenMenu());
  },
};
