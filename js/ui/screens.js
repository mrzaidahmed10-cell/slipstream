// All menu screens. Mixed into App.prototype; each screen renders into #ui and wires its own events.
import { $, $$, esc, stars } from './helpers.js';
import { ICON, ITEM_ICONS, logoMark } from './icons.js';
import { trackThumb } from './thumbs.js';
import { store } from '../store.js';
import { api } from '../api.js';
import { buyVehicle, priceOf } from '../core/economy.js';
import { VEHICLES, PAINTS, STRIPES, PAINT_BY_ID, VEHICLE_BY_ID } from '../core/vehicles.js';
import { FINISHES, RIMS, GLOWS, FLAMES, HELMETS, defaultLook, cleanLook, randomLook, ownsPart, unownedParts, buyParts } from '../core/customize.js';
import { RACE_TRACKS, CUPS, TRACK_DEFS, getTrack } from '../core/tracks.js';
import { trackMap, ZONE_COLORS } from './trackmap.js';
import { confetti } from './helpers.js';
import { CLASSES, DIFFICULTIES, classFor } from '../core/skill.js';
import { ITEM_INFO } from '../core/race.js';
import { keyHints } from '../input.js';
import { fmtTime, ordinal } from '../core/util.js';

const trackName = (id) => { const m = id.endsWith('~m'), b = m ? id.slice(0, -2) : id; return (TRACK_DEFS.find((t) => t.id === b)?.name || id) + (m ? ' (Mirror)' : ''); };
const logo = (extra = '') => `<div class="logo">${logoMark}<div>Slipstream<small>${extra || 'KART RACING'}</small></div></div>`;
const back = (label = 'Back') => `<button class="back" data-act="back" aria-label="${label}">${ICON.back}</button>`;
const POINTS = [15, 12, 10, 8, 6, 4, 2, 1];
const ACC = { stadium: '#ff9a3a', desert: '#ffb02e', winter: '#7dd3ff', beach: '#2ee6c8', forest: '#6fd36f', city: '#ff4fa8' };
const ZNAME = { ice: 'Black ice', sand: 'Soft sand', wet: 'Wet road' };
function trackDetail(id, p) {
  const t = getTrack(id), d = t.def, b = p.bests[id] || {};
  const zs = [...new Set(t.zones.map((z) => z.type))];
  return `<div class="d-banner" style="--acc:${ACC[d.theme]}"><img src="${trackThumb(id)}" alt=""><div class="d-title"><div class="tiny" style="letter-spacing:.2em;color:var(--acc)">${d.theme.toUpperCase()}</div><h2>${esc(d.name)}</h2>${stars(d.difficulty)}</div></div>
    <p class="dim small" style="margin:10px 0">${esc(d.blurb)}</p>
    <div class="d-stats"><div><b>${(t.length / 1000).toFixed(2)}<small> km</small></b><span>Length</span></div><div><b>${b.lap ? fmtTime(b.lap) : '—'}</b><span>Your best lap</span></div><div><b>${t.pads.length}</b><span>Boost pads</span></div><div><b>${t.itemRows.reduce((a, r) => a + r.lanes.length, 0)}</b><span>Item boxes</span></div></div>
    <div class="row wrap" style="gap:6px;margin:10px 0">${zs.length ? zs.map((z) => `<span class="chip"><i class="dot" style="background:${ZONE_COLORS[z]}"></i>${ZNAME[z]}</span>`).join('') : '<span class="chip">Clean tarmac</span>'}</div>
    <img class="d-map" src="${trackMap(id)}" alt="Track map of ${esc(d.name)}">
    <div class="legend"><span><i style="background:#ffd23f"></i>Boost pad</span><span><i style="background:linear-gradient(135deg,#ff5fa8,#34e0ff)"></i>Item box</span><span><i class="n">1</i>Corner</span></div>`;
}

export const screens = {
  // ---------------------------------------------------------------- title / sign in
  async screenTitle() {
    this.setBack(null);
    this.demo();
    const el = this.show(`<div class="screen shade title-wrap">
      <div class="row">${logo()}<span class="grow"></span><span class="chip" id="net"><i class="dot"></i><span>Connecting…</span></span></div>
      <div class="title-main">
        <h1>Drift. Boost.<br>Slipstream.</h1>
        <p class="dim">Six tracks, six items and rivals that learn how fast <em>you</em> are. Your first stop is a short test drive.</p>
        <form class="panel auth" id="auth" autocomplete="on">
          <div class="tabs"><button type="button" data-mode="signup" class="on">Create account</button><button type="button" data-mode="login">Sign in</button></div>
          <div class="field"><label for="u">Username</label><input class="inp" id="u" name="username" autocomplete="username" maxlength="16" placeholder="3–16 letters, numbers, _" spellcheck="false" autocapitalize="off"></div>
          <div class="field"><label for="p">Password</label><input class="inp" id="p" name="password" type="password" autocomplete="new-password" maxlength="72" placeholder="At least 8 characters"></div>
          <div class="err" id="err" role="alert"></div>
          <button class="btn primary wide" id="go">Create account</button>
          <button type="button" class="btn ghost wide" id="guest">Play as guest</button>
          <div class="tiny dim" id="gnote">Guest progress is saved on this device only.</div>
        </form>
      </div>
      <div class="title-foot"><span>Keyboard · Gamepad · Touch</span><span>v1.0</span></div></div>`);
    let mode = 'signup';
    const setMode = (m) => { mode = m; $$('.tabs button', el).forEach((b) => b.classList.toggle('on', b.dataset.mode === m)); $('#go', el).textContent = m === 'signup' ? 'Create account' : 'Sign in'; $('#p', el).autocomplete = m === 'signup' ? 'new-password' : 'current-password'; $('#err', el).textContent = ''; };
    $$('.tabs button', el).forEach((b) => (b.onclick = () => { this.audio.sfx('ui'); setMode(b.dataset.mode); }));
    api.ping().then((ok) => { const n = $('#net', el); if (!n) return; n.innerHTML = `<i class="dot ${ok ? 'on' : 'off'}"></i><span>${ok ? 'Online' : 'Offline'}</span>`; if (!ok) $('#gnote', el).textContent = 'Server unreachable — you can still play as a guest.'; });
    $('#auth', el).onsubmit = async (e) => {
      e.preventDefault(); const btn = $('#go', el), err = $('#err', el); err.textContent = '';
      const u = $('#u', el).value.trim(), p = $('#p', el).value;
      if (!/^[A-Za-z0-9_]{3,16}$/.test(u)) return (err.textContent = 'Username must be 3–16 letters, numbers or underscores.');
      if (p.length < 8) return (err.textContent = 'Password must be at least 8 characters.');
      btn.disabled = true; btn.textContent = '…';
      const r = mode === 'signup' ? await store.signup(u, p) : await store.login(u, p);
      btn.disabled = false; btn.textContent = mode === 'signup' ? 'Create account' : 'Sign in';
      if (!r.ok) return (err.textContent = r.error || 'Something went wrong.');
      this.audio.sfx('ui-ok');
      if (mode === 'signup' && store.profile.name === 'Driver') store.update({ name: u });
      this.afterAuth();
    };
    $('#guest', el).onclick = () => { this.audio.sfx('ui-ok'); store.startGuest(); this.afterAuth(); };
    setTimeout(() => $('#u', el)?.focus(), 400);
  },

  // ---------------------------------------------------------------- garage (also first-run setup)
  async screenGarage({ first = false } = {}) {
    const p = store.profile;
    const sel = { vehicle: p.vehicle, color: p.color, stripe: p.stripe, look: { ...defaultLook(), ...cleanLook(p.look) } };
    let name = p.name, tab = 'vehicle';
    this.setBack(first ? null : () => this.screenMenu());
    this.demoOff();
    const TABS = [['vehicle', 'Vehicle'], ['paint', 'Paint'], ['finish', 'Finish'], ['wheels', 'Wheels'], ['fx', 'Effects'], ['driver', 'Driver']];
    const el = this.show(`<div class="screen garage">
      <div class="side">
        <div class="top">${first ? '' : back()}<div><h2>${first ? 'Build your ride' : 'Garage'}</h2><div class="dim small">${first ? 'Pick a name and a vehicle. Everything can be changed later.' : 'Pick a ride, then make it yours.'}</div></div>
          ${first ? '' : `<div class="chip3 coins" style="margin-left:auto"><svg viewBox="0 0 48 48" width="20"><circle cx="24" cy="24" r="17" fill="#ffc23a" stroke="#b97a00" stroke-width="3"/></svg><b id="coinchip"></b></div>`}</div>
        <div class="field"><label for="nm">Driver name</label><input class="inp" id="nm" maxlength="14" value="${esc(name)}" spellcheck="false"></div>
        <div class="gtabs" id="gt">${TABS.map(([id, l]) => `<button data-tab="${id}">${l}</button>`).join('')}</div>
        <div class="gbody" id="gb"></div>
        <div class="gbar">
          <button class="btn sm ghost" id="g-rand" title="Random look">Shuffle</button><button class="btn sm ghost" id="g-reset" title="Reset customization">Reset</button>
          <button class="btn primary grow" id="done">${first ? 'Continue' : 'Save'}</button>
        </div>
      </div>
      <div class="stage" id="stage"><div class="vname"><h1 id="vn"></h1><div class="dim" id="vt"></div></div>
        <div class="gview" id="gv"><button data-gv="0.55">Front ¾</button><button data-gv="1.57">Side</button><button data-gv="3.14">Rear</button><button data-gv="auto" class="on">Spin</button></div>
        <div class="ghint">Drag to rotate</div></div></div>`);
    await this.game.showGarage(sel);
    const owned = (id) => (store.profile.owned || ['comet', 'pip']).includes(id) || (priceOf(id) || 0) === 0;
    const coin = (n) => `<em class="price"><i class="ci">●</i>${n.toLocaleString()}</em>`;
    const part = (group, list, cur, extra = () => '') => `<div class="pgrid">${list.map((x) => { const ow = ownsPart(store.profile, group, x.id); return `<button class="pcard ${x.id === cur ? 'on' : ''} ${ow ? '' : 'locked'}" data-g="${group}" data-id="${x.id}">${extra(x)}<span>${esc(x.name)}</span>${ow ? '' : coin(x.price)}</button>`; }).join('')}</div>`;
    const dot = (c) => `<i class="pdot" style="background:${c}"></i>`;
    const cost = () => {
      const parts = unownedParts(store.profile, sel.look), v = owned(sel.vehicle) ? 0 : (priceOf(sel.vehicle) || 0);
      return { parts, v, total: v + parts.reduce((a, x) => a + x.price, 0) };
    };
    const body = () => {
      const v = VEHICLE_BY_ID[sel.vehicle], L = sel.look, pc = PAINT_BY_ID[sel.color] || PAINTS[0];
      if (tab === 'vehicle') {
        return `<div class="vlist" id="vl">${[...VEHICLES].sort((a, b) => (owned(b.id) - owned(a.id)) || ((a.price || 0) - (b.price || 0))).filter((x) => !first || owned(x.id)).map((x) => `<button class="vbtn ${x.id === sel.vehicle ? 'on' : ''} ${owned(x.id) ? '' : 'locked'}" data-v="${x.id}"><span>${esc(x.name)}<small>${esc(x.cls || x.type)}</small></span>${owned(x.id) ? '' : coin(x.price || 600)}</button>`).join('')}</div>
          <div class="panel pad col" style="gap:10px"><div class="dim small">${esc(v.blurb)}</div><div class="stats">${Object.entries(v.stats).map(([k, val]) => `<div class="stat"><span>${k}</span><div class="bar"><i style="width:${val * 100}%"></i></div></div>`).join('')}</div></div>`;
      }
      if (tab === 'paint') {
        return `<div class="sect">Body colour</div><div class="swatches">${PAINTS.map((c) => `<button class="sw ${!L.paint && c.id === sel.color ? 'on' : ''}" data-c="${c.id}" style="background:${c.color}" aria-label="${c.name}" title="${c.name}"></button>`).join('')}
            <label class="sw custom ${L.paint ? 'on' : ''}" title="Any colour" style="${L.paint ? 'background:' + L.paint : ''}"><input type="color" id="cp" value="${L.paint || pc.color}"><span>${L.paint ? '' : '+'}</span></label></div>
          <div class="sect">Accent colour <button class="mini" data-acc="auto">Auto</button></div><div class="swatches">${PAINTS.map((c) => `<button class="sw ${L.accent === c.color.toLowerCase() ? 'on' : ''}" data-ac="${c.color}" style="background:${c.color}" aria-label="${c.name}"></button>`).join('')}
            <label class="sw custom ${L.accent && !PAINTS.some((c) => c.color.toLowerCase() === L.accent) ? 'on' : ''}" style="${L.accent && !PAINTS.some((c) => c.color.toLowerCase() === L.accent) ? 'background:' + L.accent : ''}"><input type="color" id="ca" value="${L.accent || pc.accent}"><span>+</span></label></div>
          <div class="sect">Livery</div><div class="opts" id="lv">${STRIPES.map((x) => `<button class="opt ${x.id === sel.stripe ? 'on' : ''}" data-s="${x.id}">${x.name}</button>`).join('')}</div>`;
      }
      if (tab === 'finish') return `<div class="sect">Paint finish</div>${part('finish', FINISHES, L.finish, (x) => `<i class="fball f-${x.id}" style="--c:${L.paint || pc.color}"></i>`)}`;
      if (tab === 'wheels') return `<div class="sect">Rim style</div>${part('rims', RIMS, L.rims, (x) => `<i class="pdot rim" style="background:${x.color === 'paint' ? (L.paint || pc.color) : x.color === 'accent' ? (L.accent || pc.accent) : x.color || 'linear-gradient(135deg,#eee,#778)'}"></i>`)}`;
      if (tab === 'fx') return `<div class="sect">Underglow</div>${part('glow', GLOWS, L.glow, (x) => x.id === 'none' ? '<i class="pdot off"></i>' : x.rainbow ? '<i class="pdot rainbow"></i>' : dot(x.color))}<div class="sect">Boost flames</div>${part('flame', FLAMES, L.flame, (x) => dot(x.outer))}`;
      return `<div class="sect">Helmet</div>${part('helmet', HELMETS, L.helmet, (x) => dot(x.color || (L.paint || pc.color)))}
        <div class="sect">Race number</div><div class="numrow"><button class="opt" data-num="-1">−</button><input class="inp" id="rn" type="number" min="1" max="99" value="${L.number}"><button class="opt" data-num="1">+</button></div>`;
    };
    const draw = (full = true) => {
      const v = VEHICLE_BY_ID[sel.vehicle], c = cost(), L = sel.look;
      if (full) {
        $$('#gt button', el).forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
        $('#gb', el).innerHTML = body();
      }
      const bt = $('#done', el), can = (store.profile.coins || 0) >= c.total;
      bt.innerHTML = c.total ? `Buy <span class="bp">● ${c.total.toLocaleString()}</span>` : (first ? 'Continue' : 'Save');
      bt.disabled = c.total > 0 && !can; bt.classList.toggle('buy', c.total > 0);
      bt.title = c.total && !can ? `You need ${(c.total - store.profile.coins).toLocaleString()} more coins` : '';
      const cc = $('#coinchip', el); if (cc) cc.textContent = (store.profile.coins || 0).toLocaleString();
      $('#vn', el).textContent = v.name;
      $('#vt', el).textContent = (v.cls || (v.type === 'car' ? 'Car' : 'Kart')) + ' · ' + (L.paint ? 'Custom' : (PAINT_BY_ID[sel.color] || {}).name) + ' · ' + (FINISHES.find((f) => f.id === L.finish) || {}).name + (c.v ? ' · LOCKED' : '');
      this.game.garageSet(sel);
    };
    const upd = (patch) => { sel.look = { ...sel.look, ...patch }; };
    el.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      const d = b.dataset; let full = true;
      if (d.tab) tab = d.tab;
      else if (d.v) sel.vehicle = d.v;
      else if (d.c) { sel.color = d.c; upd({ paint: null }); }
      else if (d.ac) upd({ accent: d.ac.toLowerCase() });
      else if (d.acc === 'auto') upd({ accent: null });
      else if (d.s) sel.stripe = d.s;
      else if (d.g) upd({ [d.g]: d.id });
      else if (d.num) { upd({ number: Math.max(1, Math.min(99, (sel.look.number | 0) + +d.num)) }); }
      else if (d.gv) { $$('#gv button', el).forEach((x) => x.classList.toggle('on', x === b)); this.game.garageView(d.gv === 'auto' ? null : +d.gv); this.audio.sfx('ui'); return; }
      else if (b.id === 'g-rand') {
        const r = randomLook(), pk = PAINTS[Math.floor(Math.random() * PAINTS.length)];
        sel.color = pk.id; sel.stripe = STRIPES[Math.floor(Math.random() * STRIPES.length)].id;
        sel.look = { ...defaultLook(), finish: r.finish, rims: r.rims, number: r.number, paint: Math.random() < 0.4 ? r._hex : null };
      } else if (b.id === 'g-reset') { sel.look = defaultLook(); sel.color = 'crimson'; sel.stripe = 'dual'; }
      else return;
      this.audio.sfx('ui'); draw(full);
    });
    el.addEventListener('input', (e) => {
      if (e.target.id === 'cp') { upd({ paint: e.target.value.toLowerCase() }); draw(false); }
      else if (e.target.id === 'ca') { upd({ accent: e.target.value.toLowerCase() }); draw(false); }
      else if (e.target.id === 'rn') { const n = Math.max(1, Math.min(99, parseInt(e.target.value, 10) || 1)); upd({ number: n }); draw(false); }
    });
    el.addEventListener('change', (e) => { if (e.target.id === 'cp' || e.target.id === 'ca') draw(true); });
    // drag to rotate the vehicle
    { const st = $('#stage', el); let dragging = false, lx = 0;
      st.addEventListener('pointerdown', (e) => { if (e.target.closest('button')) return; dragging = true; lx = e.clientX; try { st.setPointerCapture(e.pointerId); } catch {} this.game.garageDrag(0, true); $$('#gv button', el).forEach((x) => x.classList.remove('on')); });
      st.addEventListener('pointermove', (e) => { if (!dragging) return; this.game.garageDrag((e.clientX - lx) * 0.012); lx = e.clientX; });
      const end = () => { dragging = false; }; st.addEventListener('pointerup', end); st.addEventListener('pointercancel', end); }
    $('#done', el).onclick = () => {
      name = $('#nm', el).value.trim().slice(0, 14) || 'Driver';
      const c = cost();
      if (c.total > 0) {
        if (store.profile.coins < c.total) return this.coach.toast('Not enough coins', 1500);
        if (c.v) { const r = buyVehicle(store.profile, sel.vehicle); if (!r.ok) return this.coach.toast(r.error || 'Not enough coins', 1500); store.update(r.patch); }
        if (c.parts.length) { const r = buyParts(store.profile, c.parts); if (!r.ok) return this.coach.toast(r.error, 1500); store.update(r.patch); }
        this.audio.sfx('pickup'); confetti(); this.coach.toast('Purchased!', 1600);
      }
      this.audio.sfx('ui-ok');
      store.update({ name, vehicle: sel.vehicle, color: sel.color, stripe: sel.stripe, look: cleanLook(sel.look) });
      first ? this.screenIntro('tutorial') : this.screenMenu();
    };
    draw();
  },

  // ---------------------------------------------------------------- intros for the onboarding flow
  screenIntro(kind) {
    this.setBack(null); this.demo();
    const tut = kind === 'tutorial';
    const el = this.show(`<div class="screen shade-full" style="align-items:center;justify-content:center">
      <div class="panel modal big" style="gap:14px">
        <div class="chip" style="align-self:flex-start">STEP ${tut ? 1 : 2} OF 2</div>
        <h2>${tut ? 'Test drive' : 'Skill check'}</h2>
        <p class="dim" style="margin:0">${tut
          ? 'A closed course with no rivals. You’ll learn to accelerate, steer, brake, drift for turbo boosts, hit boost pads and use items. About two minutes.'
          : 'Two or three short races against a ladder of AI drivers, from slow to fast. Where you finish tells us how strong you are, so every race after this is a good fight. Just drive your best.'}</p>
        <button class="btn primary wide" id="go">${tut ? 'Start test drive' : 'Start skill check'}</button>
        <button class="btn ghost wide" id="skip">${tut ? 'I know how to play — skip' : 'Skip — start me at Pro'}</button>
      </div></div>`);
    $('#go', el).onclick = () => { this.audio.sfx('ui-ok'); tut ? this.runTutorialFlow() : this.runPlacementFlow(); };
    $('#skip', el).onclick = () => {
      this.audio.sfx('ui');
      if (tut) { store.update({ tutorialDone: true }); this.screenIntro('placement'); }
      else { store.update({ placementDone: true, onboarded: true, rating: 0.45 }); this.screenMenu(); }
    };
  },
  raceIntro({ index, total, trackId }) {
    return new Promise((res) => {
      this.setBack(null);
      const el = this.show(`<div class="screen shade-full" style="align-items:center;justify-content:center"><div class="panel modal">
        <div class="chip" style="align-self:flex-start">SKILL CHECK · RACE ${index + 1}${index === 0 ? '' : ''}</div>
        <img src="${trackThumb(trackId)}" style="width:100%;border-radius:12px" alt="">
        <h2>${esc(trackName(trackId))}</h2><p class="dim" style="margin:0">2 laps. ${index === 0 ? 'A wide field of rivals — just race.' : 'The field is now tuned closer to your level.'}</p>
        <button class="btn primary wide" id="go">Go!</button><button class="btn ghost wide" id="skip">Stop skill check</button></div></div>`);
      $('#go', el).onclick = () => { this.audio.sfx('ui-ok'); res('go'); };
      $('#skip', el).onclick = () => res('skip');
    });
  },
  screenReveal(res) {
    this.setBack(null); this.demo();
    const cls = res.cls, idx = CLASSES.indexOf(cls);
    const el = this.show(`<div class="screen shade-full reveal">
      <div class="dim" style="letter-spacing:.3em">YOUR CLASS</div>
      <div class="cls" style="color:${cls.color};text-shadow:0 0 60px ${cls.color}88">${cls.name}</div>
      <div class="ladder">${CLASSES.map((c, i) => `<i style="${i <= idx ? 'background:' + c.color : ''}"></i>`).join('')}</div>
      <p class="dim" style="max-width:420px;margin:0">Rivals will start around <b style="color:#fff">${cls.name}</b> level and keep adapting as you win and lose. You can change difficulty any time.</p>
      <button class="btn primary" id="go" style="min-width:240px">Start racing</button></div>`);
    this.audio.sfx('finish');
    $('#go', el).onclick = () => { this.audio.sfx('ui-ok'); this.screenMenu(); };
  },

  // ---------------------------------------------------------------- main menu
  screenMenu() {
    this.setBack(null);
    const p = store.profile, cls = classFor(p.rating), paint = PAINT_BY_ID[p.color] || PAINTS[0];
    this.demo();
    const sync = store.signedIn ? ({ saved: 'Saved', pending: 'Saving…', offline: 'Offline', expired: 'Session expired', idle: 'Synced' }[store.syncState] || 'Synced') : 'Guest';
    const el = this.show(`<div class="screen shade menu-wrap">
      <div class="menu-left">
        ${logo()}
        <div class="panel profile"><div class="avatar" style="background:${paint.color}">${esc((p.name || 'D')[0].toUpperCase())}</div>
          <div><b style="font:700 17px var(--disp)">${esc(p.name)}</b><div class="tiny dim">${store.signedIn ? '@' + esc(store.user) + ' · ' + sync : 'Guest · saved on this device'}</div></div>
          <div class="rank-badge"><b style="color:${cls.color}">${cls.name}</b><div class="ratebar"><i style="width:${Math.round(p.rating * 100)}%;background:${cls.color}"></i></div></div></div>
        <div class="menu-list">
          <button class="mitem hero" data-act="quick">${ICON.flag}<div><b>Quick race</b><span>Pick a track · 8 karts · adaptive rivals</span></div></button>
          <div class="menu-grid">
            <button class="mitem" data-act="gp">${ICON.trophy}<div><b>Grand Prix</b></div></button>
            <button class="mitem" data-act="time">${ICON.clock}<div><b>Time trial</b></div></button>
            <button class="mitem" data-act="garage">${ICON.wrench}<div><b>Garage</b></div></button>
            <button class="mitem" data-act="records">${ICON.board}<div><b>Records</b></div></button>
            <button class="mitem" data-act="help">${ICON.help}<div><b>How to play</b></div></button>
            <button class="mitem" data-act="settings">${ICON.gear}<div><b>Settings</b></div></button>
          </div>
        </div>
        <div class="menu-foot">${store.signedIn ? '<button class="btn sm ghost" data-act="logout">Sign out</button>' : '<button class="btn sm ghost" data-act="signup">Create account to save online</button>'}</div>
      </div></div>`);
    this.audio.startMusicOnce('menu');
    this.bind(el, { quick: () => this.screenSetup('quick'), gp: () => this.screenSetup('gp'), time: () => this.screenSetup('time'), garage: () => this.screenGarage(), records: () => this.screenRecords(), help: () => this.screenHelp(), settings: () => this.screenSettings(),
      logout: async () => { await store.logout(); this.screenTitle(); }, signup: () => this.screenTitle() });
    $('.mitem.hero', el).focus();
  },

  // ---------------------------------------------------------------- race setup (quick / time trial / grand prix)
  screenSetup(mode) {
    this.setBack(() => this.screenMenu());
    const p = store.profile;
    const opts = this.opts ||= { laps: p.settings.laps || 3, difficulty: p.difficulty || 'auto', items: true, track: 'apex', cup: 'sun', team: '2v2', weather: 'auto', tod: 'default' };
    opts.difficulty = opts.difficulty || 'auto';
    const title = { elim: 'Elimination', quick: 'Quick race', time: 'Time trial', gp: 'Grand Prix', team: 'Team battle' }[mode];
    this.demoOff();
    const el = this.show(`<div class="screen shade-full">
      <div class="top">${back()}<div><h2>${title}</h2><div class="dim small">${{ elim: 'Every 17 seconds the racer in last place is knocked out. Be the last one standing.', quick: 'Choose a track.', team: 'Your team earns points for every finishing place. Highest team total wins.', time: 'Just you and the clock. Chase a personal best.', gp: 'Three races, one cup. Points decide the champion.' }[mode]}</div></div></div>
      <div id="pick"></div>
      <div class="row wrap" style="gap:22px;margin:18px 0 90px" id="opts"></div>
      <div style="position:sticky;bottom:0;padding-top:14px;margin-top:auto;background:linear-gradient(0deg,rgba(5,8,20,.95) 60%,transparent)"><button class="btn primary wide" id="go" style="max-width:420px">Start</button></div></div>`);
    const draw = () => {
      if (mode === 'gp') {
        $('#pick', el).innerHTML = `<div class="grid-tracks" style="grid-template-columns:repeat(auto-fill,minmax(320px,1fr))">${CUPS.map((c) => `<button class="tcard ${opts.cup === c.id ? 'sel' : ''}" data-cup="${c.id}"><div style="display:grid;grid-template-columns:repeat(3,1fr)">${c.tracks.map((t) => `<img src="${trackThumb(t, 240, 150)}" alt="" style="aspect-ratio:8/5">`).join('')}</div><div class="tb"><b>${c.name}</b><span class="dim small">${c.tracks.map(trackName).join(' · ')}</span></div></button>`).join('')}</div>`;
      } else {
        $('#pick', el).innerHTML = `<div class="setup-cols"><div class="setup-left"><div class="grid-tracks compact">${RACE_TRACKS.map((t) => {
          const b = p.bests[t.id] || {};
          return `<button class="tcard ${opts.track === t.id ? 'sel' : ''}" data-track="${t.id}" style="--acc:${ACC[t.theme]}"><img src="${trackThumb(t.id, 320, 180)}" alt="" loading="lazy"><div class="tb"><div class="row"><b>${esc(t.name)}</b><span class="grow"></span>${stars(t.difficulty)}</div>${b.lap ? `<div class="tiny" style="margin-top:2px;color:var(--gold)">BEST ${fmtTime(b.lap)}</div>` : ''}</div></button>`;
        }).join('')}</div></div><aside class="panel detail" id="detail">${trackDetail(opts.track, p)}</aside></div>`;
      }
      const sl = $('.setup-left', el), ob = $('#opts', el); if (sl && ob && ob.parentNode !== sl) sl.appendChild(ob);
      const o = [];
      if (mode !== 'elim') o.push(`<div><div class="sect">Laps</div><div class="opts">${[3, 5].map((n) => `<button class="opt ${opts.laps === n ? 'on' : ''}" data-laps="${n}">${n} laps</button>`).join('')}</div></div>`);

      if (mode === 'team') o.push(`<div><div class="sect">Format</div><div class="opts">${['1v1', '2v2', '3v3'].map((m) => `<button class="opt ${opts.team === m ? 'on' : ''}" data-team="${m}">${m}</button>`).join('')}</div><div class="tiny dim" style="margin-top:6px">${{ '1v1': 'Head-to-head duel.', '2v2': 'You + 1 AI teammate vs 2 rivals.', '3v3': 'You + 2 AI teammates vs 3 rivals.' }[opts.team]}</div></div>`);
      if (mode !== 'gp') o.push(`<div><div class="sect">Layout</div><div class="opts"><button class="opt ${!opts.mirror ? 'on' : ''}" data-mir="0">Normal</button><button class="opt ${opts.mirror ? 'on' : ''}" data-mir="1">Mirror</button></div></div>`);
      if (mode !== 'gp') o.push(`<div><div class="sect">Time of day</div><div class="opts">${[['default', 'Track default'], ['noon', 'Noon'], ['dusk', 'Dusk'], ['night', 'Night']].map(([k, l]) => `<button class="opt ${opts.tod === k ? 'on' : ''}" data-tod="${k}">${l}</button>`).join('')}</div></div>`);
      if (mode !== 'gp') o.push(`<div><div class="sect">Weather</div><div class="opts">${[['auto', 'Auto'], ['clear', 'Clear'], ['rain', 'Rain'], ['storm', 'Storm'], ['snow', 'Snow'], ['fog', 'Fog']].map(([k, l]) => `<button class="opt ${opts.weather === k ? 'on' : ''}" data-wx="${k}">${l}</button>`).join('')}</div></div>`);
      if (mode !== 'time') {
        o.push(`<div><div class="sect">Rival difficulty</div><div class="opts">${DIFFICULTIES.map((d) => `<button class="opt ${opts.difficulty === d.id ? 'on' : ''}" data-diff="${d.id}">${d.name}${d.id === 'auto' ? `<small>${classFor(p.rating).name}</small>` : ''}</button>`).join('')}</div><div class="tiny dim" style="margin-top:6px">${DIFFICULTIES.find((d) => d.id === opts.difficulty).blurb}</div></div>`);
        o.push(`<div><div class="sect">Items</div><div class="opts"><button class="opt ${opts.items ? 'on' : ''}" data-items="1">On</button><button class="opt ${!opts.items ? 'on' : ''}" data-items="0">Off</button></div></div>`);
      }
      $('#opts', el).innerHTML = o.join('');
      $('#go', el).textContent = mode === 'gp' ? 'Start cup' : mode === 'elim' ? 'Start elimination' : 'Start race';
    };
    el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-track],[data-cup],[data-laps],[data-diff],[data-items],[data-team],[data-wx],[data-mir],[data-tod]'); if (!b) return;
      const d = b.dataset; if (d.track) opts.track = d.track; if (d.cup) opts.cup = d.cup; if (d.laps) opts.laps = +d.laps; if (d.diff) opts.difficulty = d.diff; if (d.items != null) opts.items = d.items === '1'; if (d.team) opts.team = d.team; if (d.wx) opts.weather = d.wx; if (d.tod) opts.tod = d.tod; if (d.mir != null) opts.mirror = d.mir === '1';
      this.audio.sfx('ui'); draw();
    });
    $('#go', el).onclick = () => { this.audio.sfx('ui-ok'); store.update({ difficulty: opts.difficulty }); const o2 = { ...opts, track: opts.mirror && mode !== 'gp' ? opts.track + '~m' : opts.track }; mode === 'gp' ? this.runCup(opts) : mode === 'team' ? this.runTeam(o2) : mode === 'time' ? this.runTimeTrial(o2) : mode === 'elim' ? this.runElim(o2) : this.runQuick(o2); };
    draw();
  },

  // ---------------------------------------------------------------- pause
  showPause() {
    if (this.paused) return; this.paused = true; this.game.pause(true);
    const wrap = document.createElement('div'); wrap.className = 'overlay'; wrap.id = 'pause';
    const tid = this.raceCtl?.cfg?.trackId;
    wrap.innerHTML = `<div class="panel modal"><h2>Paused</h2>${tid ? `<img class="pause-map" src="${trackMap(tid, 420, 230, { numbers: false })}" alt="">` : ''}
      <button class="btn primary wide" data-p="resume">Resume</button>
      <button class="btn wide" data-p="photo">Photo mode</button>
      <button class="btn wide" data-p="respawn">Respawn on track</button>
      <button class="btn wide" data-p="restart">Restart race</button>
      <button class="btn ghost wide" data-p="quit">Quit to menu</button>
      <div class="tiny dim" style="text-align:center">${(() => { const k = keyHints(this.input.device); return `Drift <kbd>${k.drift}</kbd> · Item <kbd>${k.item}</kbd> · Respawn <kbd>${k.reset}</kbd>`; })()}</div></div>`;
    this.root.appendChild(wrap);
    this.pauseBack = this.getBack(); this.setBack(() => this.hidePause());
    wrap.onclick = (e) => {
      const b = e.target.closest('[data-p]'); if (!b) return; this.audio.sfx('ui');
      const a = b.dataset.p;
      if (a === 'resume') this.hidePause();
      else if (a === 'photo') this.startPhotoMode();
      else if (a === 'respawn') { this.hidePause(); this.input.resetFlag = true; }
      else if (a === 'restart') { this.hidePause(); this.restartRace(); }
      else if (a === 'quit') { this.hidePause(); this.quitRace(); }
    };
    $('[data-p=resume]', wrap).focus();
  },
  hidePause() { if (this.photoOn) return this.exitPhoto(); const w = $('#pause'); if (w) w.remove(); this.paused = false; this.game.pause(false); this.setBack(this.pauseBack || null); },

  // ---------------------------------------------------------------- results
  screenResults({ results, cfg, summary, delta, gp, ratingNow, coachNote, careerEv }) {
    const me = results.find((r) => r.isPlayer);
    const el = this.show(`<div class="screen shade res-wrap">
      <div class="res-main">
        <div class="res-head">${cfg.raceMode === 'time' ? '<div class="res-place" style="font-size:54px;line-height:1">TIME<br>TRIAL</div>' : `<div class="res-place">${me.place}<sup>${ordinal(me.place).replace(/\d+/, '')}</sup></div>`}
          <div class="col" style="gap:6px;padding-bottom:6px"><div class="dim small" style="letter-spacing:.14em">${esc(trackName(cfg.trackId)).toUpperCase()}${gp ? ' · RACE ' + gp.raceNo + ' OF ' + gp.of : ''}</div>
            <div style="font:700 26px var(--disp)">${fmtTime(me.time)}</div>
            <div class="row wrap" style="gap:8px">${me.bestLap ? `<span class="chip">BEST LAP ${fmtTime(me.bestLap)}</span>` : ''}${summary?.newLap ? '<span class="badge">★ NEW PERSONAL BEST LAP</span>' : ''}${summary?.newRace ? '<span class="badge">★ NEW BEST RACE</span>' : ''}
            ${delta != null && Math.abs(delta) >= 0.002 ? `<span class="delta ${delta > 0 ? 'up' : 'down'}">${delta > 0 ? '▲' : '▼'} Skill ${delta > 0 ? '+' : ''}${(delta * 100).toFixed(1)}</span>` : ''}</div></div></div>
        <div class="panel table">${results.map((r) => `<div class="r ${r.isPlayer ? 'me' : ''}"><b>${r.place}</b><i class="sw2" style="background:${(PAINT_BY_ID[r.color] || { color: '#999' }).color}"></i><span>${esc(r.name)}</span><span class="t">${r.time != null && !r.estimated ? fmtTime(r.time) : r.time != null ? '~' + fmtTime(r.time) : '—'}${gp ? ` · +${POINTS[r.place - 1] || 0}` : ''}</span></div>`).join('')}</div>
        ${summary?.team ? `<div class="panel pad team-banner ${summary.team.won ? 'won' : ''}"><b>${summary.team.won ? 'TEAM VICTORY' : summary.team.tie ? 'TEAM DRAW' : 'TEAM DEFEAT'}</b><span class="a">Blue ${summary.team.pts[0]}</span><span class="b">Red ${summary.team.pts[1]}</span></div>` : ''}
        ${summary?.reward ? `<div class="panel pad rewards"><div class="row"><b style="font:700 18px var(--disp)">REWARDS</b><span class="grow"></span><span class="rtot">+${summary.reward.rewards.total} <i class="ci">●</i></span></div>${summary.reward.rewards.lines.map((l) => `<div class="rl"><span>${esc(l.label)}</span><b>+${l.coins}</b></div>`).join('')}<div class="rl xp"><span>XP</span><b>+${summary.reward.xpGained}</b></div>${summary.reward.levelUp ? '<div class="lvup">LEVEL UP!</div>' : ''}${summary.reward.questsCompleted.map((q) => `<div class="qdone">✓ Challenge complete: ${esc(q.desc)} — claim in Daily Challenges</div>`).join('')}</div>` : ''}
        ${summary?.career ? `<div class="panel pad career-res"><div class="row"><b style="font:700 18px var(--disp)">${esc(summary.career.ev.name.toUpperCase())}</b><span class="grow"></span><span class="stars">${[0, 1, 2].map((i) => `<i class="${summary.career.passed.filter(Boolean).length > i ? 'on' : ''}">★</i>`).join('')}</span></div>${summary.career.ev.objs.map((o, i) => `<div class="rl ${summary.career.passed[i] ? 'okk' : 'nok'}"><span>${summary.career.passed[i] ? '✓' : '✕'} ${esc(o.text)}</span></div>`).join('')}${summary.career.newStars ? `<div class="rl xp"><span>New stars</span><b>+${summary.career.newStars} ★ · +${summary.career.coins} coins</b></div>` : '<div class="rl"><span class="dim">No new stars this time — best stars are kept.</span></div>'}${summary.career.tierCleared.map((t) => `<div class="lvup">${esc(t.toUpperCase())} TIER CLEARED</div>`).join('')}${summary.career.unlocked.map((v) => `<div class="qdone">🎁 Free car unlocked: ${esc(v)} — see Garage</div>`).join('')}</div>` : ''}
        ${summary?.ach?.length ? `<div class="panel pad rewards"><b style="font:700 18px var(--disp)">ACHIEVEMENTS</b>${summary.ach.map((a) => `<div class="rl"><span>🏆 ${esc(a.name)} — ${esc(a.desc)}</span><b>+${a.coins}</b></div>`).join('')}</div>` : ''}
        ${coachNote ? `<div class="dim small">${coachNote}</div>` : ''}
        <div class="row wrap">${careerEv ? `<button class="btn primary" data-act="again">Retry</button><button class="btn" data-act="career">Back to Career</button>` : gp ? `<button class="btn primary" data-act="next">${gp.raceNo < gp.of ? 'Next race' : 'See cup results'}</button>` : `<button class="btn primary" data-act="again">Race again</button>`}<button class="btn" data-act="menu">Menu</button></div>
      </div></div>`);
    this.setBack(null);
    if (me.place <= 3 && cfg.raceMode !== 'time') { confetti(); this.audio.sfx('win'); } else if (cfg.raceMode !== 'time' && me.place > 5) this.audio.sfx('lose');
    this.bind(el, { again: () => this.restartRace(true), next: () => gp.next(), menu: () => { gp ? this.cup = null : 0; this.screenMenu(); }, career: () => this.screenCareer() });
    $('.btn.primary', el).focus();
  },
  screenCupResults(cup) {
    const rows = cup.table.slice().sort((a, b) => b.pts - a.pts || a.lastPlace - b.lastPlace);
    const me = rows.findIndex((r) => r.isPlayer) + 1;
    const el = this.show(`<div class="screen shade-full" style="align-items:center"><div class="res-main" style="max-width:560px;width:100%">
      <div class="dim" style="letter-spacing:.24em;text-align:center">${esc(cup.def.name.toUpperCase())}</div>
      <div style="text-align:center"><div class="res-place" style="display:inline-block">${me}<sup>${ordinal(me).replace(/\d+/, '')}</sup></div><h2>${me === 1 ? 'Cup champion!' : me <= 3 ? 'On the podium' : 'Cup complete'}</h2></div>
      <div class="panel table cup-rows">${rows.map((r, i) => `<div class="r ${r.isPlayer ? 'me' : ''}"><b>${i + 1}</b><span>${esc(r.name)}</span><span class="dim small">${r.places.map((x) => ordinal(x)).join(' · ')}</span><span class="t" style="color:#fff">${r.pts} pts</span></div>`).join('')}</div>
      <button class="btn primary" data-act="menu" style="align-self:center">Back to menu</button></div></div>`);
    this.audio.sfx(me <= 3 ? 'finish' : 'lap'); if (me <= 3) confetti(); this.setBack(null);
    this.bind(el, { menu: () => { this.cup = null; this.screenMenu(); } });
  },

  // ---------------------------------------------------------------- records
  async screenRecords() {
    this.setBack(() => this.screenMenu()); this.demoOff();
    const st = (this.recState ||= { track: 'apex', mode: 'lap' });
    const el = this.show(`<div class="screen shade-full"><div class="top">${back()}<div><h2>Records</h2><div class="dim small">Best times worldwide, plus your own.</div></div></div>
      <div class="row wrap" style="gap:16px"><div class="opts" id="rt"></div></div>
      <div class="row wrap" style="gap:18px;align-items:flex-start;margin-top:14px"><div class="col grow" style="min-width:280px;max-width:640px"><div class="tabs" id="rm" style="max-width:340px"><button data-m="lap">Best lap</button><button data-m="race">3-lap race</button></div><div class="panel lb" id="lb"></div></div>
      <div class="panel pad col" style="min-width:240px" id="me"></div></div></div>`);
    const p = store.profile;
    const draw = async () => {
      $('#rt', el).innerHTML = RACE_TRACKS.map((t) => `<button class="opt ${st.track === t.id ? 'on' : ''}" data-t="${t.id}">${esc(t.name)}</button>`).join('');
      $$('#rm button', el).forEach((b) => b.classList.toggle('on', b.dataset.m === st.mode));
      const b = p.bests[st.track] || {};
      $('#me', el).innerHTML = `<h3>Your bests</h3><div class="stat" style="grid-template-columns:90px 1fr"><span>Best lap</span><b style="color:var(--gold)">${b.lap ? fmtTime(b.lap) : '—'}</b></div><div class="stat" style="grid-template-columns:90px 1fr"><span>3-lap race</span><b style="color:var(--gold)">${b.race ? fmtTime(b.race) : '—'}</b></div><hr style="border:0;border-top:1px solid var(--line);width:100%"><div class="dim small">Wins <b style="color:#fff">${p.stats.wins}</b> · Podiums <b style="color:#fff">${p.stats.podiums}</b> · Races <b style="color:#fff">${p.racesPlayed}</b><br>Drift boosts <b style="color:#fff">${p.stats.driftBoosts}</b></div>`;
      const lb = $('#lb', el); lb.innerHTML = '<div class="empty">Loading…</div>';
      const my = ++this.recTok; const r = await api.leaderboard(st.track, st.mode);
      if (my !== this.recTok || !$('#lb')) return;
      if (!r.ok) lb.innerHTML = '<div class="empty">Leaderboards are offline right now.</div>';
      else if (!r.entries.length) lb.innerHTML = '<div class="empty">No times yet — be the first.</div>';
      else lb.innerHTML = r.entries.map((e, i) => `<div class="r ${e.u === store.user ? 'me' : ''}"><b>${i + 1}</b><span>${esc(e.n)} <span class="dim tiny">@${esc(e.u)}</span></span><span class="t">${fmtTime(e.t)}</span></div>`).join('');
    };
    this.recTok = (this.recTok || 0);
    el.addEventListener('click', (e) => { const b = e.target.closest('[data-t],[data-m]'); if (!b) return; if (b.dataset.t) st.track = b.dataset.t; if (b.dataset.m) st.mode = b.dataset.m; this.audio.sfx('ui'); draw(); });
    this.bind(el, {});
    draw();
  },

  // ---------------------------------------------------------------- settings
  screenSettings() {
    this.setBack(() => this.screenMenu()); this.demoOff();
    const s = store.profile.settings;
    const el = this.show(`<div class="screen shade-full"><div class="top">${back()}<h2>Settings</h2></div>
      <div class="panel pad" style="max-width:640px;width:100%">
        <div class="srow"><div><b>Graphics quality</b><div class="tiny dim">Lower if the game stutters.</div></div><div class="opts" id="q">${['low', 'medium', 'high'].map((q) => `<button class="opt ${s.quality === q ? 'on' : ''}" data-q="${q}">${q[0].toUpperCase() + q.slice(1)}</button>`).join('')}</div></div>
        ${[['master', 'Master volume'], ['music', 'Music'], ['sfx', 'Sound effects']].map(([k, l]) => `<div class="srow"><b>${l}</b><input type="range" min="0" max="1" step="0.05" value="${s[k]}" data-vol="${k}" aria-label="${l}"></div>`).join('')}
        <div class="srow"><b>Camera shake</b><input type="range" min="0" max="1" step="0.1" value="${s.shake}" data-shake aria-label="Camera shake"></div>
        <div class="srow"><div><b>Steering style</b><div class="tiny dim">Buttons = arrow pads. Wheel = drag a steering wheel (touch or mouse). Both come with gas and brake pedals.</div></div><div class="opts" id="cs">${[['buttons', 'Buttons'], ['wheel', 'Wheel']].map(([v, l]) => `<button class="opt ${s.controls === v ? 'on' : ''}" data-cs="${v}">${l}</button>`).join('')}</div></div>
        <div class="srow"><div><b>On-screen controls</b><div class="tiny dim">Wheel, pedals and buttons on the screen. Auto shows them on touch devices only.</div></div><div class="opts" id="os">${[['auto', 'Auto'], ['on', 'Always'], ['off', 'Off']].map(([v, l]) => `<button class="opt ${s.onscreen === v ? 'on' : ''}" data-os="${v}">${l}</button>`).join('')}</div></div>
        <div class="srow"><div><b>Auto-accelerate (touch)</b><div class="tiny dim">Keep your foot down automatically; use the brake pedal to slow.</div></div><div class="opts" id="ag">${[[true, 'On'], [false, 'Off']].map(([v, l]) => `<button class="opt ${!!s.autoGas === v ? 'on' : ''}" data-ag="${v}">${l}</button>`).join('')}</div></div>
        <div class="srow"><div><b>Transmission</b><div class="tiny dim">Manual: shift with <kbd>X</kbd> up / <kbd>Z</kbd> down (D-pad up/down, or the ▲▼ buttons). Shift near redline for a perfect-shift boost; hit the limiter and you lose power.</div></div><div class="opts" id="mt">${[[false, 'Auto'], [true, 'Manual']].map(([v, l]) => `<button class="opt ${!!s.manual === v ? 'on' : ''}" data-mt="${v}">${l}</button>`).join('')}</div></div>
        <div class="srow"><div><b>Camera</b><div class="tiny dim">Press V in a race (or the camera button) to switch any time. Hold right mouse button to look around.</div></div><div class="opts" id="cm">${['Chase', 'Far', 'Hood', 'Bumper', 'Top', 'Cockpit'].map((l, i) => `<button class="opt ${(s.camera | 0) === i ? 'on' : ''}" data-cm="${i}">${l}</button>`).join('')}</div></div>
        <div class="srow"><div><b>Default rival difficulty</b></div><div class="opts" id="df">${DIFFICULTIES.map((d) => `<button class="opt ${store.profile.difficulty === d.id ? 'on' : ''}" data-d="${d.id}">${d.name}</button>`).join('')}</div></div>
        <div class="srow"><div><b>Skill check</b><div class="tiny dim">Retake the calibration races to reset your rating (${classFor(store.profile.rating).name}).</div></div><button class="btn sm" data-act="retake">Retake</button></div>
        <div class="srow"><div><b>Test drive</b><div class="tiny dim">Replay the tutorial.</div></div><button class="btn sm" data-act="tut">Replay</button></div>
        <div class="srow"><div><b>Account</b><div class="tiny dim">${store.signedIn ? 'Signed in as @' + esc(store.user) + ' — progress syncs online.' : 'Guest — progress stays on this device.'}</div></div><button class="btn sm" data-act="acct">${store.signedIn ? 'Sign out' : 'Create account'}</button></div>
      </div></div>`);
    el.addEventListener('click', (e) => {
      const q = e.target.closest('[data-q]'); if (q) { store.updateSettings({ quality: q.dataset.q }); this.game.applyQuality(); $$('#q .opt', el).forEach((b) => b.classList.toggle('on', b === q)); this.audio.sfx('ui'); }
      const sel = (att, key, conv) => { const b = e.target.closest('[' + att + ']'); if (!b) return false; const v = b.getAttribute(att); store.updateSettings({ [key]: conv(v) }); $$('[' + att + ']', el).forEach((x) => x.classList.toggle('on', x === b)); this.audio.sfx('ui'); return true; };
      if (sel('data-cs', 'controls', (v) => v) || sel('data-os', 'onscreen', (v) => v) || sel('data-ag', 'autoGas', (v) => v === 'true') || sel('data-mt', 'manual', (v) => { this.applyControls(); return v === 'true'; }) || sel('data-cm', 'camera', (v) => +v)) return;
      const d = e.target.closest('[data-d]'); if (d) { store.update({ difficulty: d.dataset.d }); if (this.opts) this.opts.difficulty = d.dataset.d; $$('#df .opt', el).forEach((b) => b.classList.toggle('on', b === d)); this.audio.sfx('ui'); }
    });
    el.addEventListener('input', (e) => {
      const v = e.target.dataset.vol; if (v) { store.updateSettings({ [v]: +e.target.value }); this.audio.setVolumes({ [v]: +e.target.value }); }
      if ('shake' in e.target.dataset) store.updateSettings({ shake: +e.target.value });
    });
    el.addEventListener('change', (e) => { if (e.target.dataset.vol === 'sfx') this.audio.sfx('ui-ok'); });
    this.bind(el, { retake: () => this.screenIntro('placement'), tut: () => { this.screenIntro('tutorial'); }, acct: async () => { if (store.signedIn) await store.logout(); this.screenTitle(); } });
  },

  // ---------------------------------------------------------------- how to play
  screenHelp() {
    this.setBack(() => this.screenMenu()); this.demoOff();
    const k = keyHints(this.input.device), kb = keyHints('keyboard'), pad = keyHints('gamepad');
    const itemDesc = { turbo: 'Instant speed boost.', triple: 'Three boosts — use them one at a time.', oil: 'Drop a slick behind you; rivals who hit it spin out.', mine: 'Leave a mine on the road.', seeker: 'Homing pod that chases the kart ahead.', shield: 'Absorbs one hit.' };
    const el = this.show(`<div class="screen shade-full"><div class="top">${back()}<h2>How to play</h2></div>
      <div class="help-grid">
        <div class="panel"><h3>Controls</h3><div class="small col" style="gap:6px"><div>Accelerate <kbd>${kb.accel}</kbd></div><div>Steer <kbd>${kb.steer}</kbd></div><div>Brake / reverse <kbd>${kb.brake}</kbd></div><div>Drift <kbd>${kb.drift}</kbd></div><div>Use item <kbd>${kb.item}</kbd></div><div>Jump <kbd>${kb.jump}</kbd> (2 s cooldown) · hold Drift in the air + steer / <kbd>W</kbd><kbd>S</kbd> to flip, land clean for a boost</div><div>Manual gears <kbd>${kb.shiftUp}</kbd> up · <kbd>${kb.shiftDn}</kbd> down (Settings → Transmission)</div><div>Respawn <kbd>R</kbd> · Look back <kbd>C</kbd> · Pause <kbd>Esc</kbd></div><div class="dim tiny" style="margin-top:6px">Gamepad: ${pad.steer} · ${pad.accel} gas · ${pad.brake} brake · ${pad.drift} drift · ${pad.item} item. Touch / mouse: on-screen steering wheel or arrow pads, plus gas and brake pedals (Settings → Steering style).</div></div></div>
        <div class="panel"><h3>Drifting</h3><div class="small">Tap drift while turning to hop into a slide. Hold it and the meter charges through <b style="color:#7dd3ff">blue</b>, <b style="color:#ffb02e">orange</b> and <b style="color:#d27dff">purple</b>. Release to fire a turbo boost — the longer the slide, the bigger the boost.</div></div>
        <div class="panel"><h3>Rocket start</h3><div class="small">Hold accelerate as the last light goes out for a free burst off the line — but go too early and you’ll stall.</div></div>
        <div class="panel"><h3>Surfaces</h3><div class="small">Stay on the tarmac: grass and sand slow you down. <b style="color:#9fe8ff">Ice</b> removes grip, <b style="color:#8ab4ff">wet</b> patches loosen it, and kerbs are safe to clip. Boost pads give a free burst.</div></div>
      </div>
      <div class="sect" style="margin-top:20px">Items</div>
      <div class="items">${Object.keys(ITEM_ICONS).map((i) => `<div class="panel it">${ITEM_ICONS[i]}<div><b>${ITEM_INFO[i]?.name || i}</b><div class="tiny dim">${itemDesc[i] || ''}</div></div></div>`).join('')}</div></div>`);
    this.bind(el, {});
  },
};
