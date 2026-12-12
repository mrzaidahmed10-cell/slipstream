// Vehicle customization catalog. Everything here is cosmetic. Free items are always available; priced items are bought
// once with coins and recorded in profile.ownedParts as "<group>:<id>".
export const FINISHES = [
  { id: 'gloss', name: 'Gloss', price: 0, m: 0.3, r: 0.32, cc: 1, ccr: 0.05 },
  { id: 'matte', name: 'Matte', price: 0, m: 0.15, r: 0.85, cc: 0, ccr: 0.5 },
  { id: 'satin', name: 'Satin', price: 150, m: 0.35, r: 0.55, cc: 0.4, ccr: 0.3 },
  { id: 'metallic', name: 'Metallic', price: 300, m: 0.85, r: 0.22, cc: 1, ccr: 0.03 },
  { id: 'pearl', name: 'Pearl', price: 500, m: 0.5, r: 0.18, cc: 1, ccr: 0.02, sheen: true },
  { id: 'chrome', name: 'Chrome', price: 900, m: 1, r: 0.06, cc: 1, ccr: 0.0 },
];
export const RIMS = [
  { id: 'stock', name: 'Stock', price: 0, color: null },
  { id: 'black', name: 'Blackout', price: 0, color: '#15171c' },
  { id: 'match', name: 'Body colour', price: 0, color: 'paint' },
  { id: 'accent', name: 'Accent', price: 0, color: 'accent' },
  { id: 'gold', name: 'Gold', price: 250, color: '#e0b04a' },
  { id: 'bronze', name: 'Bronze', price: 250, color: '#b9783a' },
  { id: 'neon', name: 'Neon cyan', price: 350, color: '#34e0ff', emissive: 0.5 },
  { id: 'hot', name: 'Neon pink', price: 350, color: '#ff4fa8', emissive: 0.5 },
];
export const GLOWS = [
  { id: 'none', name: 'None', price: 0, color: null },
  { id: 'cyan', name: 'Cyan', price: 300, color: '#34e0ff' },
  { id: 'magenta', name: 'Magenta', price: 300, color: '#ff3fd0' },
  { id: 'lime', name: 'Lime', price: 300, color: '#9dff3a' },
  { id: 'amber', name: 'Amber', price: 300, color: '#ffb02e' },
  { id: 'white', name: 'Ice', price: 300, color: '#dff3ff' },
  { id: 'rainbow', name: 'Rainbow', price: 900, color: '#ffffff', rainbow: true },
];
export const FLAMES = [
  { id: 'amber', name: 'Amber', price: 0, outer: '#ffa030', core: '#fff3b0' },
  { id: 'blue', name: 'Plasma', price: 250, outer: '#3aa0ff', core: '#d8f2ff' },
  { id: 'green', name: 'Toxic', price: 250, outer: '#4cff6a', core: '#eaffd8' },
  { id: 'purple', name: 'Violet', price: 250, outer: '#b05cff', core: '#f3dcff' },
  { id: 'pink', name: 'Bubblegum', price: 250, outer: '#ff4fa8', core: '#ffe0f0' },
  { id: 'white', name: 'Ghost', price: 400, outer: '#e8f1ff', core: '#ffffff' },
];
export const HELMETS = [
  { id: 'match', name: 'Match paint', color: null }, { id: 'white', name: 'White', color: '#f4f6fa' }, { id: 'black', name: 'Black', color: '#16181d' },
  { id: 'red', name: 'Red', color: '#e0243a' }, { id: 'blue', name: 'Blue', color: '#1d6fe8' }, { id: 'yellow', name: 'Yellow', color: '#ffc61a' },
  { id: 'green', name: 'Green', color: '#0fa968' }, { id: 'pink', name: 'Pink', color: '#ff4f9a' }, { id: 'orange', name: 'Orange', color: '#ff7a1a' },
].map((h) => ({ price: 0, ...h }));
export const GROUPS = { finish: FINISHES, rims: RIMS, glow: GLOWS, flame: FLAMES, helmet: HELMETS };

export const defaultLook = () => ({ paint: null, accent: null, finish: 'gloss', rims: 'stock', glow: 'none', flame: 'amber', helmet: 'match', number: 7 });
const HEX = /^#[0-9a-fA-F]{6}$/;
const pick = (group, id, d) => (GROUPS[group].some((x) => x.id === id) ? id : d);
export function cleanLook(l) {
  const d = defaultLook(); if (!l || typeof l !== 'object') return d;
  return {
    paint: HEX.test(l.paint) ? l.paint.toLowerCase() : null, accent: HEX.test(l.accent) ? l.accent.toLowerCase() : null,
    finish: pick('finish', l.finish, d.finish), rims: pick('rims', l.rims, d.rims), glow: pick('glow', l.glow, d.glow),
    flame: pick('flame', l.flame, d.flame), helmet: pick('helmet', l.helmet, d.helmet), number: Math.max(0, Math.min(99, Math.floor(+l.number) || 0)) || 7,
  };
}
export const partKey = (group, id) => group + ':' + id;
export const partPrice = (group, id) => (GROUPS[group].find((x) => x.id === id) || {}).price || 0;
export const ownsPart = (profile, group, id) => partPrice(group, id) === 0 || (profile.ownedParts || []).includes(partKey(group, id));
/** Which equipped parts of a look are not owned (so the UI can offer to buy them). */
export function unownedParts(profile, look) {
  const out = [];
  for (const g of Object.keys(GROUPS)) { const id = look[g]; if (id && !ownsPart(profile, g, id)) out.push({ group: g, id, price: partPrice(g, id) }); }
  return out;
}
export function buyParts(profile, list) {
  const total = list.reduce((a, p) => a + p.price, 0);
  if ((profile.coins || 0) < total) return { ok: false, error: 'Not enough coins' };
  return { ok: true, total, patch: { coins: profile.coins - total, ownedParts: [...new Set([...(profile.ownedParts || []), ...list.map((p) => partKey(p.group, p.id))])] } };
}
/** Fall back to free parts for anything not owned (used when racing / when a synced profile is missing items). */
export function ownedLook(profile, look) {
  const l = cleanLook(look), d = defaultLook();
  for (const g of Object.keys(GROUPS)) if (!ownsPart(profile, g, l[g])) l[g] = d[g];
  return l;
}
export function randomLook(rnd = Math.random) {
  const hex = () => '#' + [0, 0, 0].map(() => Math.floor(rnd() * 200 + 40).toString(16).padStart(2, '0')).join('');
  const free = (g) => GROUPS[g].filter((x) => !x.price);
  const p = (g) => free(g)[Math.floor(rnd() * free(g).length)].id;
  return { paint: null, accent: null, finish: p('finish'), rims: p('rims'), glow: 'none', flame: 'amber', helmet: 'match', number: 1 + Math.floor(rnd() * 98), _hex: hex() };
}
