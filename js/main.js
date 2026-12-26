// GrandKarts — app orchestration: boot, screen flow, race lifecycle, onboarding (test drive → skill check).
import { Game } from './game.js';
import { Input } from './input.js';
import { Audio as GameAudio } from './audio.js';
import { store } from './store.js';
import { api } from './api.js';
import { HUD } from './ui/hud.js';
import { Coach, $, $$ } from './ui/helpers.js';
import { screens } from './ui/screens.js';
import { screens2 } from './ui/screens2.js';
import { screens3 } from './ui/screens3.js';
import { evaluate, applyResult, liveStates, totalStars, EVENT_BY_ID } from './core/career.js';
import { updateLife, checkAchievements } from './core/achievements.js';
import { settleRace } from './core/economy.js';
import { ownedLook, defaultLook, FLAMES, GLOWS } from './core/customize.js';
import { logoMark } from './ui/icons.js';
import { VEHICLES, PAINTS } from './core/vehicles.js';
import { RACE_TRACKS, CUPS } from './core/tracks.js';
import { fieldCenter, fieldSkills, updateRating, classFor } from './core/skill.js';
import { rng, ordinal } from './core/util.js';
import { Mesh, packKart } from './net.js';
import { runTutorial } from './flow/tutorial.js';
import { runPlacement } from './flow/placement.js';

GameAudio.prototype.startMusicOnce = function (style) { if (!this.music || this.music.style !== style) this.startMusic(style); };
const POINTS = [15, 12, 10, 8, 6, 4, 2, 1];
const NAMES = ['Nova', 'Blitz', 'Juno', 'Rex', 'Pixel', 'Mako', 'Zephyr', 'Cinder', 'Orbit', 'Tango', 'Vesper', 'Kiko', 'Drift', 'Echo', 'Sable', 'Quill'];

class App {
  constructor() {
    this.root = $('#ui'); this.backFn = null; this.paused = false; this.raceCtl = null; this.opts = null; this.cup = null; this.lastRun = null;
    this.input = new Input(); this.audio = new GameAudio();
    this.coach = new Coach($('#coach'), $('#toast'));
    this.hud = new HUD($('#hud'));
    const settings = new Proxy({}, { get: (_, k) => store.profile.settings[k] });
    this.game = new Game($('#gl'), { input: this.input, audio: this.audio, settings });
    if (matchMedia('(pointer:coarse)').matches) this.input.device = 'touch';
    this.wire();
  }

  wire() {
    this.input.on('padconnect', (id) => this.coach?.toast?.(/xbox|045e/i.test(id) ? 'Xbox controller connected' : 'Controller connected', 1800));
    this.input.on('pause', () => {
      if (this.raceCtl && this.game.mode === 'race' && !this.finishedUi) this.paused ? this.hidePause() : this.showPause();
      else if (!this.raceCtl) this.backFn?.();
    });
    $('#tc-pause').addEventListener('click', () => this.raceCtl && (this.paused ? this.hidePause() : this.showPause()));
    document.addEventListener('visibilitychange', () => { if (document.hidden && this.raceCtl && !this.paused && this.game.mode === 'race') this.showPause(); });
    addEventListener('pointerdown', () => { this.audio.ensure(); }, { passive: true });
    addEventListener('keydown', (e) => { if (e.code === 'KeyV' && !e.repeat && this.raceCtl && !this.paused && !this.finishedUi && this.game.mode === 'race') this.nextCamera(); this.menuKeys(e); });
    let lastHover = null;
    this.root.addEventListener('pointerover', (e) => { if (e.pointerType === 'touch') return; const b = e.target.closest('.btn,.mitem,.opt,.tile,button'); if (b && b !== lastHover) { lastHover = b; this.audio.sfx('ui-hover'); } });
    $('#tc-cam')?.addEventListener('click', () => this.raceCtl && !this.paused && this.nextCamera());
    store.on((p) => { this.applyAudio(p); this.applyControls(p); });
    addEventListener('beforeunload', () => { store.flush?.(); });
  }
  nextCamera() { const n = this.game.cycleCamera(); store.updateSettings({ camera: this.game.camMode }); this.audio.sfx('ui-ok'); this.coach.toast('Camera: ' + n, 900); }
  applyControls(p = store.profile) { const c = p.settings; this.input.configure({ scheme: c.controls, onscreen: c.onscreen, autoGas: c.autoGas, manual: c.manual }); }
  applyAudio(p = store.profile) { const s = p.settings; this.audio.setVolumes({ master: s.master, music: s.music, sfx: s.sfx }); }

  // ------------------------------------------------------------ small UI helpers
  show(html) { this.root.innerHTML = html; return this.root.firstElementChild; }
  setBack(fn) { this.backFn = fn; }
  getBack() { return this.backFn; }
  bind(el, map) {
    el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]'); if (!b) return; const a = b.dataset.act;
      if (a === 'back') { this.audio.sfx('ui-back'); this.backFn?.(); } else if (map[a]) { this.audio.sfx('ui-ok'); map[a](); }
    });
  }
  menuKeys(e) {
    if (this.raceCtl && !this.paused) return;
    const tag = e.target?.tagName; if (/INPUT|TEXTAREA/.test(tag) && !['ArrowUp', 'ArrowDown'].includes(e.code)) return;
    if (tag === 'INPUT' && e.target.type === 'range') return;
    const dirs = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }; if (!(e.code in dirs)) return;
    if (/INPUT/.test(tag) && e.target.type !== 'range' && (e.code === 'ArrowLeft' || e.code === 'ArrowRight')) return;
    const scope = $('#pause') || this.root;
    const items = $$('button:not([disabled]), input.inp', scope).filter((b) => b.offsetParent !== null && !b.closest('[hidden]'));
    if (!items.length) return;
    let i = items.indexOf(document.activeElement); i = i < 0 ? 0 : (i + dirs[e.code] + items.length) % items.length;
    items[i].focus(); items[i].scrollIntoView?.({ block: 'nearest' }); this.audio.sfx('ui'); e.preventDefault();
  }

  // ------------------------------------------------------------ background scenes
  async demo() {
    if (this.game.mode === 'demo' && !this.demoBusy) return;
    if (this.demoBusy) return; this.demoBusy = true;
    try { const t = RACE_TRACKS[(Math.random() * RACE_TRACKS.length) | 0].id; await this.game.startDemo(t); this.audio.stopEngine(); } finally { this.demoBusy = false; }
  }
  demoOff() { this.demo(); }

  // ------------------------------------------------------------ entries
  makeEntry(isPlayer = true, slot = 0) {
    const p = store.profile;
    const look = ownedLook(p, p.look);
    return { id: 'me', name: p.name, vehicle: p.vehicle, color: p.color, stripe: p.stripe, look, skill: 0.5, number: look.number, isPlayer: true, slot };
  }
  buildField(skills, seed = 1) {
    const r = rng(seed * 31 + 7), p = store.profile, n = skills.length;
    const names = NAMES.slice().sort(() => r() - 0.5), paints = PAINTS.filter((c) => c.id !== p.color).sort(() => r() - 0.5);
    const slots = Array.from({ length: n + 1 }, (_, i) => i).sort(() => r() - 0.5);
    const entries = skills.map((skill, i) => ({
      id: 'ai' + i, name: names[i], vehicle: VEHICLES[Math.floor(r() * VEHICLES.length)].id, color: paints[i % paints.length].id,
      stripe: ['none', 'dual', 'chevron', 'checker'][Math.floor(r() * 4)], skill, number: i + 2, isPlayer: false, slot: slots[i],
      look: { ...defaultLook(), finish: ['gloss', 'gloss', 'matte', 'metallic', 'pearl'][Math.floor(r() * 5)], rims: ['stock', 'black', 'match', 'accent', 'gold'][Math.floor(r() * 5)], flame: FLAMES[Math.floor(r() * FLAMES.length)].id, glow: r() < 0.25 ? GLOWS[1 + Math.floor(r() * 5)].id : 'none', number: 2 + Math.floor(r() * 97) },
    }));
    entries.push({ ...this.makeEntry(true, slots[n]) });
    return entries;
  }

  // ------------------------------------------------------------ race lifecycle
  playRace(cfg) {
    return new Promise(async (resolve) => {
      this.cleanupRace(false);
      this.raceCtl = { cfg, resolve }; this.finishedUi = false; this.paused = false;
      this.root.innerHTML = ''; this.setBack(null);
      this.hud.setTrack(cfg.trackId); this.hud.setObjectives(null); this.hud.show(true);
      this.applyControls(); this.input.refreshOnscreen(); const touch = this.input.onscreen; document.body.classList.toggle('touchmode', touch); if (touch) this.rotateHint(); $('#touch').hidden = !touch; $('#touch').dataset.scheme = this.input.scheme; $('#touch').classList.toggle('manual', !!store.profile.settings.manual);
      const full = {
        ...cfg,
        onFrame: (snap) => { this.hud.update(snap, cfg.hud || {}); if (cfg.liveObjs) cfg.liveObjs(snap); },
        onEvent: (e, race) => { this.hudEvent(e, race); cfg.onEvent?.(e, race); },
        onFinish: (results, race) => {
          if (!this.raceCtl || this.raceCtl.cfg !== cfg) return;
          this.finishedUi = true; this.audio.stopEngine(); this.hud.show(false); $('#touch').hidden = true; this.coach.hide();
          const ctl = this.raceCtl; this.raceCtl = null; ctl.resolve({ results, race, cfg });
        },
      };
      try { await this.game.startRace(full); } catch (err) { console.error(err); this.cleanupRace(); resolve(null); return; }
      if (cfg.raceMode === 'placement' || cfg.raceMode === 'race' || cfg.raceMode === 'time') this.coach.toast(cfg.raceMode === 'time' ? 'Beat the clock' : 'Get ready!', 900);
      cfg.onReady?.();
    });
  }
  cleanupRace(resolveNull = true) {
    this.hud.show(false); $('#touch').hidden = true; this.coach.hide(); this.coach.onSkip = null; document.body.classList.remove('touchmode');
    $('#pause')?.remove(); this.paused = false; this.game.pause(false);
    const c = this.raceCtl; this.raceCtl = null; if (c && resolveNull) c.resolve(null);
  }
  endRace() { this.cleanupRace(true); }
  quitRace() { this.cleanupRace(true); this.cup = null; this.screenMenu(); }
  restartRace(fromResults) {
    if (fromResults) return this.lastRun?.();
    const c = this.raceCtl; if (!c) return; this.raceCtl = null; this.game.pause(false);
    this.playRace(c.cfg).then(c.resolve);
  }
  hudEvent(e, race) {
    const me = race.player; if (!me) return; const mine = e.id === me.id, h = this.hud;
    if (e.type === 'go') { /* the big GO! is drawn by the HUD countdown */ }
    else if (e.type === 'rocket' && mine) h.message('ROCKET START!', 'gold', 1400);
    else if (e.type === 'lap' && mine && race.mode !== 'tutorial') { const n = me.lapsDone + 1; if (n === race.laps) h.message('FINAL LAP', 'gold', 1800); else if (n > 1 && n < race.laps) h.message('LAP ' + n, '', 1200); }
    else if (e.type === 'finish' && mine && race.mode !== 'tutorial') h.message('FINISH!', 'gold', 3000);
    else if (e.type === 'hit' && mine) h.message('OUCH!', 'bad', 900);
    else if (e.type === 'elim') h.message(mine ? 'ELIMINATED' : (race.kartById(e.id)?.name || 'Racer') + ' OUT', mine ? 'bad' : 'gold', 1400);
    else if (e.type === 'slingshot' && mine) h.message('SLINGSHOT!', 'good', 800);
    else if (e.type === 'flip' && mine) h.message(e.flips > 1 ? e.flips + '× FLIP!' : 'FLIP BOOST!', 'gold', 1200);
    else if (e.type === 'perfect-shift' && mine) h.message('PERFECT SHIFT', 'good', 800);
    else if (e.type === 'crash-land' && mine) h.message('BAD LANDING', 'bad', 1000);
    else if (e.type === 'drift-boost' && mine && e.tier >= 3) h.message('MEGA TURBO', 'gold', 800);
  }

  // ------------------------------------------------------------ flows
  afterAuth() {
    this.applyAudio(); this.applyControls();
    if (!store.profile.onboarded) return this.screenGarage({ first: true });
    const pc = new URLSearchParams(location.search).get('party');
    if (pc) { history.replaceState(null, '', location.pathname); return this.screenParty(pc.toUpperCase().slice(0, 5)); }
    this.screenMenu();
  }
  async runTutorialFlow() {
    await runTutorial(this);
    store.update({ tutorialDone: true });
    this.screenIntro('placement');
  }
  async runPlacementFlow() {
    const res = await runPlacement(this, {
      onIntro: (i) => this.raceIntro(i),
      onRaceDone: (entry) => new Promise((go) => {
        const el = this.show(`<div class="screen shade-full" style="align-items:center;justify-content:center"><div class="panel modal" style="text-align:center"><div class="dim small" style="letter-spacing:.2em">RACE COMPLETE</div><div class="res-place" style="font-size:96px">${entry.place}<sup>${ordinal(entry.place).replace(/\d+/, '')}</sup></div><button class="btn primary wide" id="go">Continue</button></div></div>`);
        $('#go', el).onclick = () => { this.audio.sfx('ui-ok'); go(); }; $('#go', el).focus();
      }),
    });
    if (!res) { store.update({ placementDone: true, onboarded: true }); this.screenMenu(); return; }
    store.update({ rating: +res.rating.toFixed(3), placementDone: true, onboarded: true, tutorialDone: true });
    this.screenReveal(res);
  }

  fieldFor(difficulty) {
    const center = fieldCenter(difficulty, store.profile.rating);
    return fieldSkills(center, 7, 0.06);
  }
  // Common post-race bookkeeping → { summary, delta }
  finishRace(res, { mode, difficulty, team = null, ev = null }) {
    const me = res.results.find((r) => r.isPlayer), p = store.profile;
    let ratingAfter = null, delta = null;
    if (mode !== 'time' && mode !== 'team' && difficulty === 'auto' && res.results.length > 1) { ratingAfter = updateRating(p.rating, me.place, res.results.length, p.racesPlayed); delta = ratingAfter - p.rating; }
    const summary = store.recordRace({ trackId: res.cfg.trackId, results: res.results, laps: res.cfg.laps, mode, ratingAfter });
    if (store.signedIn && summary) {
      const mir = String(res.cfg.trackId).endsWith('~m');
      if (summary.newLap && !mir && mode !== 'elim') api.score({ track: res.cfg.trackId, mode: 'lap', time: summary.bestLap, vehicle: p.vehicle });
      if (summary.newRace && !mir) api.score({ track: res.cfg.trackId, mode: 'race', laps: res.cfg.laps, time: me.time, vehicle: p.vehicle });
    }
    if (summary) {
      // team scoring: every place is worth (racers - place + 1) points
      if (team) { const n = res.results.length, pts = [0, 0]; for (const r of res.results) if (r.team === 0 || r.team === 1) pts[r.team] += n - r.place + 1; summary.team = { pts, won: pts[0] > pts[1], tie: pts[0] === pts[1] }; }
      const reward = settleRace(store.profile, { trackId: res.cfg.trackId, place: me.place, total: res.results.length, mode: mode === 'time' ? 'time' : 'race', weather: res.cfg.weatherKind, stats: { ...me.stats, collisions: me.stats.hits }, bestLapImproved: summary.newLap, teamWon: !!summary.team?.won, difficulty, laps: res.cfg.laps, finished: !me.estimated, isTeam: !!team });
      store.update(reward.patch); summary.reward = reward;
      this.progressMeta(res, me, summary, { mode, ev });
    }
    return { summary, delta };
  }

  // Career stars, lifetime counters and achievements after a race. Mutates summary (.career, .ach).
  rotateHint() {
    if (!document.body.classList.contains('touchmode') || this._rotSeen) return;
    let h = $('#rot'); if (!h) { h = document.createElement('div'); h.id = 'rot'; h.className = 'rotate-hint'; h.innerHTML = '<span>📱↻ Turn your phone sideways for a much better view.</span><button>OK</button>'; document.body.appendChild(h); h.querySelector('button').onclick = () => h.classList.remove('on'); }
    h.classList.add('on'); this._rotSeen = true; setTimeout(() => h.classList.remove('on'), 7000);
  }
  progressMeta(res, me, summary, { mode, ev }) {
    let p = store.profile; const patch = {}; let coins = 0;
    const rr = { mode, place: me.place, total: res.results.length, finished: !me.estimated, hits: me.stats.hits, wallHits: me.stats.wallHits, weather: res.cfg.weatherKind, trackId: res.cfg.trackId, stats: me.stats, teamWon: !!summary.team?.won };
    const life = updateLife(p.life, rr); patch.life = life;
    let career = p.career;
    if (ev) {
      const passed = evaluate(ev, me), ar = applyResult(p.career, ev, passed);
      career = ar.career; patch.career = career; coins += ar.coins;
      if (ar.unlocked.length) patch.owned = [...new Set([...(p.owned || []), ...ar.unlocked])];
      summary.career = { ev, passed, ...ar };
    }
    const ac = checkAchievements(p.ach, life, rr, totalStars(career), (p.lifetimeCoins || 0) + coins);
    patch.ach = ac.ach; coins += ac.coins; summary.ach = ac.earned;
    if (coins) { patch.coins = Math.min(9999999, (p.coins || 0) + coins); patch.lifetimeCoins = (p.lifetimeCoins || 0) + coins; }
    store.update(patch);
  }

  async runElim(opts) {
    const o = { ...opts };
    this.lastRun = () => this.runElim(o);
    const entries = this.buildField(this.fieldFor(o.difficulty), (Math.random() * 1e6) | 0);
    const res = await this.playRace({ trackId: o.track, laps: 999, items: o.items, rubber: 0.5, entries, raceMode: 'elim', weather: o.weather, tod: o.tod });
    if (!res) return;
    const { summary, delta } = this.finishRace(res, { mode: 'elim', difficulty: o.difficulty });
    this.screenResults({ ...res, summary, delta });
  }
  // One career event, whatever its kind.
  async runCareerEvent(id) {
    const ev = EVENT_BY_ID[id]; if (!ev) return;
    this.lastRun = () => this.runCareerEvent(id);
    const seed = (Math.random() * 1e6) | 0, base = { trackId: ev.track, laps: ev.laps, items: ev.items, rubber: 0.5, weather: ev.weather, tod: ev.tod, seed, hud: {}, liveObjs: (snap) => { if (snap.state !== 'racing') return; const st = liveStates(ev, snap).join(); if (st === this._objKey) return; this._objKey = st; const ls = st.split(','); this.hud.setObjectives(ev.objs.map((o, i) => ({ text: o.text, state: ls[i] }))); }, onReady: () => { this._objKey = null; this.hud.setObjectives(ev.objs.map((o) => ({ text: o.text, state: 'pend' }))); } };
    let entries, cfg, mode, team = false;
    if (ev.kind === 'time') { entries = [this.makeEntry(true, 0)]; cfg = { ...base, items: false, rubber: 0, entries, raceMode: 'time' }; mode = 'time'; }
    else if (ev.kind === 'team') { const size = { '1v1': 1, '2v2': 2, '3v3': 3 }[ev.team] || 2; entries = this.buildTeamField(size, ev.diff, seed); cfg = { ...base, entries, raceMode: 'race', teams: true }; mode = 'team'; team = true; }
    else if (ev.kind === 'elim') { entries = this.buildField(this.fieldFor(ev.diff), seed); cfg = { ...base, laps: 999, entries, raceMode: 'elim' }; mode = 'elim'; }
    else { entries = this.buildField(this.fieldFor(ev.diff), seed); cfg = { ...base, entries, raceMode: 'race' }; mode = 'career'; }
    const res = await this.playRace(cfg);
    if (!res) return;
    const { summary, delta } = this.finishRace(res, { mode, difficulty: ev.diff, team, ev });
    this.screenResults({ ...res, summary, delta: null, careerEv: ev });
  }

  async runQuick(opts) {
    const o = { ...opts };
    this.lastRun = () => this.runQuick(o);
    const entries = this.buildField(this.fieldFor(o.difficulty), (Math.random() * 1e6) | 0);
    const res = await this.playRace({ trackId: o.track, laps: o.laps, items: o.items, rubber: 0.5, entries, raceMode: 'race', weather: o.weather, tod: o.tod });
    if (!res) return;
    const { summary, delta } = this.finishRace(res, { mode: 'quick', difficulty: o.difficulty });
    this.screenResults({ ...res, summary, delta });
  }
  // team field: team 0 = you + AI mates (blue), team 1 = AI rivals (red)
  buildTeamField(size, difficulty, seed) {
    const skills = this.fieldFor(difficulty).slice(0, size * 2 - 1);
    const entries = this.buildField(skills, seed);
    const blue = ['azure', 'indigo', 'teal'], red = ['crimson', 'tangerine', 'rose'];
    const ai = entries.filter((e) => !e.isPlayer); let bi = 0, ri = 0;
    ai.forEach((e, i) => { if (i < size - 1) { e.team = 0; e.color = blue[bi++ % 3]; } else { e.team = 1; e.color = red[ri++ % 3]; } });
    const me = entries.find((e) => e.isPlayer); me.team = 0;
    return entries;
  }
  async runTeam(opts) {
    const o = { ...opts }, size = { '1v1': 1, '2v2': 2, '3v3': 3 }[o.team] || 2;
    this.lastRun = () => this.runTeam(o);
    const seed = (Math.random() * 1e6) | 0, entries = this.buildTeamField(size, o.difficulty, seed);
    const res = await this.playRace({ trackId: o.track, laps: o.laps, items: o.items, rubber: 0.5, entries, raceMode: 'race', weather: o.weather, tod: o.tod, seed, teams: true });
    if (!res) return;
    const { summary, delta } = this.finishRace(res, { mode: 'team', difficulty: o.difficulty, team: true });
    this.screenResults({ ...res, summary, delta: null });
  }
  // Live party race: every player drives their own kart; the others are shown from WebRTC snapshots (js/net.js).
  partyField(party, seed) {
    const s = party.settings, size = { '1v1': 1, '2v2': 2, '3v3': 3 }[s.mode] || 0, total = size ? size * 2 : 8;
    const humans = party.players.slice().sort((a, b) => (a.id < b.id ? -1 : 1));
    const r = rng(seed * 31 + 7), shuf = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
    const slots = shuf(Array.from({ length: Math.max(total, humans.length) }, (_, i) => i));
    const hostId = party.players.find((x) => x.host)?.id, iAmHost = !!party.players.find((x) => x.me)?.host;
    const entries = [];
    humans.forEach((h, i) => {
      const slot = slots[i];
      if (h.me) { entries.push({ ...this.makeEntry(true, slot), team: size ? h.team : -1, pid: h.id }); return; }
      entries.push({ id: 'h' + h.id, pid: h.id, remote: true, name: h.name, vehicle: h.vehicle, color: h.color, stripe: 'none', look: defaultLook(), skill: 0.5, number: 20 + i, isPlayer: false, slot, team: size ? h.team : -1 });
    });
    const nAI = s.fill ? Math.max(0, total - humans.length) : 0;
    if (nAI) {
      const skills = fieldSkills(0.55, nAI, 0.06), taken = new Set(humans.map((h) => h.color));
      const names = shuf(NAMES.slice()), paints = shuf(PAINTS.filter((c) => !taken.has(c.id)));
      const blue = ['azure', 'indigo', 'teal'], red = ['crimson', 'tangerine', 'rose'];
      const need = [size - humans.filter((h) => h.team === 0).length, size - humans.filter((h) => h.team === 1).length];
      for (let i = 0; i < nAI; i++) {
        let team = -1, color = paints[i % paints.length].id;
        if (size) { team = need[0] > 0 ? 0 : 1; need[team]--; color = (team === 0 ? blue : red)[i % 3]; }
        entries.push({ id: 'ai' + i, pid: 'a' + i, remote: !iAmHost, name: names[i], vehicle: VEHICLES[Math.floor(r() * VEHICLES.length)].id, color, stripe: ['none', 'dual', 'chevron', 'checker'][Math.floor(r() * 4)], skill: skills[i], number: 40 + i, isPlayer: false, slot: slots[humans.length + i], team, look: defaultLook() });
      }
    }
    return { entries, hostId, iAmHost };
  }
  async runPartyRace(code, party) {
    const s = party.settings, size = { '1v1': 1, '2v2': 2, '3v3': 3 }[s.mode] || 0, seed = party.seed >>> 0;
    const off = (party.serverNow || Date.now()) - Date.now(); // server clock − local clock
    const startAt = party.startAt || 0, me = localStorage.getItem('slipstream.pid') || '';
    const mine = party.players.find((x) => x.me);
    const { entries, hostId, iAmHost } = this.partyField(party, seed);
    const mesh = new Mesh({ code, pid: me, myId: mine.id, hostId, peers: party.players.filter((x) => !x.me).map((x) => ({ id: x.id })) });
    mesh.start(); this.mesh = mesh;
    this.lastRun = null;
    let timers = [], released = false;
    const cfg = {
      trackId: s.track, laps: s.laps, items: true, rubber: 0.5, entries, raceMode: 'race', weather: s.weather === 'default' ? 'auto' : s.weather, seed, teams: !!size, hold: true,
      onEvent: (e, race) => {
        if (e.type !== 'nethit') return;
        const to = e.to[0] === 'a' ? hostId : e.to; mesh.sendTo(to, { t: 'hit', to: e.to, kind: e.kind });
      },
      onReady: () => {
        const race = this.game.race; if (!race) return;
        const meK = race.player;
        for (const k of race.karts) if (k.remote) { const tr = mesh.track(k.pid); k.sample = (t) => tr.sample(t); }
        mesh.on((from, m) => {
          if (m.t !== 'hit') return;
          const k = race.karts.find((x) => x.pid === m.to && !x.remote); if (k) race.hitKart(k, m.kind);
        });
        timers.push(setInterval(() => { // broadcast my kart (+ the AI field if I host it)
          if (race.hold || mesh.closed) return;
          const msg = { t: 's', rt: Math.round(race.time * 1000) / 1000, k: packKart(meK) };
          if (iAmHost) { msg.ai = {}; for (const k of race.karts) if (!k.remote && !k.isPlayer && k.pid) msg.ai[k.pid] = packKart(k); }
          mesh.broadcast(msg);
        }, 50));
        const need = entries.filter((e) => e.remote && e.pid[0] !== 'a').length;
        const tick = () => {
          if (!mesh.supported && !released) this.coach.toast('Live view needs WebRTC — racing the same race anyway', 2500);
          const now = Date.now() + off;
          if (now >= startAt) { released = true; race.hold = false; return; }
          const left = Math.ceil((startAt - now) / 1000);
          this.coach.toast(need ? `Linking up ${mesh.connectedCount()}/${need} · starting in ${left}…` : `Starting in ${left}…`, 400);
          timers.push(setTimeout(tick, 250));
        };
        tick();
      },
    };
    const res = await this.playRace(cfg);
    timers.forEach((t) => { clearInterval(t); clearTimeout(t); }); mesh.close();
    if (!res) return this.screenMenu();
    const meR = res.results.find((r) => r.isPlayer);
    const { summary } = this.finishRace(res, { mode: 'party', difficulty: 'auto', team: !!size });
    await api.partyResult(code, { pid: me, time: Math.min(2999, meR.time), bestLap: meR.bestLap || 0, place: meR.place, finished: !meR.estimated });
    this.screenResults({ ...res, summary, delta: null });
    const btn = document.querySelector('[data-act=menu]'); if (btn) { btn.textContent = 'Back to lobby'; btn.onclick = () => this.screenParty(code); }
  }
  async runTimeTrial(opts) {
    const o = { ...opts };
    this.lastRun = () => this.runTimeTrial(o);
    const res = await this.playRace({ trackId: o.track, laps: o.laps, items: false, rubber: 0, entries: [this.makeEntry(true, 0)], raceMode: 'time', weather: o.weather, tod: o.tod });
    if (!res) return;
    const { summary } = this.finishRace(res, { mode: 'time', difficulty: 'none' });
    this.screenResults({ ...res, summary, delta: null });
  }
  async runCup(opts) {
    const o = { ...opts }, def = CUPS.find((c) => c.id === o.cup), seed = (Math.random() * 1e6) | 0;
    const skills = this.fieldFor(o.difficulty);
    const cup = (this.cup = { def, table: [] });
    this.lastRun = () => this.runCup(o);
    for (let i = 0; i < def.tracks.length; i++) {
      const entries = this.buildField(skills, seed);
      if (!cup.table.length) cup.table = entries.map((e) => ({ id: e.id, name: e.name, isPlayer: e.isPlayer, pts: 0, places: [], lastPlace: 0 }));
      const res = await this.playRace({ trackId: def.tracks[i], laps: o.laps, items: o.items, rubber: 0.5, entries, raceMode: 'race', weather: o.weather || 'auto' });
      if (!res || this.cup !== cup) return;
      for (const r of res.results) { const row = cup.table.find((t) => t.id === r.id); if (row) { row.pts += POINTS[r.place - 1] || 0; row.places.push(r.place); row.lastPlace = r.place; } }
      const { summary, delta } = this.finishRace(res, { mode: 'gp', difficulty: o.difficulty });
      await new Promise((next) => this.screenResults({ ...res, summary, delta, gp: { raceNo: i + 1, of: def.tracks.length, next } }));
      if (this.cup !== cup) return;
    }
    this.screenCupResults(cup);
  }
}
Object.assign(App.prototype, screens, screens2, screens3);

async function boot() {
  const boot = $('#boot'); $('.boot-logo', boot).innerHTML = logoMark;
  let app;
  try { app = new App(); } catch (err) {
    console.error(err);
    boot.querySelector('.boot-in').innerHTML = '<h2 style="font-family:var(--disp)">Can’t start the game</h2><p class="dim">GrandKarts needs a browser with WebGL enabled.</p>'; return;
  }
  window.slipstream = app;
  const kind = await store.restore().catch(() => null);
  app.applyAudio(); app.applyControls();
  if (kind) app.afterAuth(); else app.screenTitle();
  setTimeout(() => boot.classList.add('gone'), 450);
  setTimeout(() => boot.remove(), 1200);
}
boot();
