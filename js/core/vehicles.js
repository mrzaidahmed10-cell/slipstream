// Vehicle roster: stats feed the physics, `look` feeds the 3D builders.
// Stat scale is 0..1 (shown as bars in the garage).
export const VEHICLES = [
  {
    id: 'comet', type: 'kart', name: 'Comet',
    price: 0, cls: 'Kart',
    blurb: 'The all-rounder. Predictable, forgiving, quick off the line.',
    stats: { speed: 0.6, accel: 0.6, handling: 0.6, weight: 0.5 },
    look: { width: 1.7, nose: 1.0, wing: 'tall', tire: 1.0, engine: 'twin', roll: false },
  },
  {
    id: 'bruiser', type: 'kart', name: 'Bruiser',
    price: 700, cls: 'Kart',
    blurb: 'Heavy, wide, and fast on the long straights. Slow to wind up.',
    stats: { speed: 0.88, accel: 0.32, handling: 0.4, weight: 0.9 },
    look: { width: 1.95, nose: 0.75, wing: 'wide', tire: 1.22, engine: 'big', roll: true },
  },
  {
    id: 'whisper', type: 'kart', name: 'Whisper',
    price: 400, cls: 'Kart',
    blurb: 'Featherweight with razor turn-in. Out-accelerates everything.',
    stats: { speed: 0.4, accel: 0.88, handling: 0.9, weight: 0.22 },
    look: { width: 1.5, nose: 1.35, wing: 'slim', tire: 0.9, engine: 'single', roll: false },
  },
  {
    id: 'pip', type: 'car', name: 'Pip',
    price: 0, cls: 'Compact',
    blurb: 'A retro city mini. Tiny, tossable, and surprisingly punchy.',
    stats: { speed: 0.42, accel: 0.8, handling: 0.82, weight: 0.3 },
    look: { model: 'pip' },
  },
  {
    id: 'dart', type: 'car', name: 'Rally Dart',
    price: 550, cls: 'Compact',
    blurb: 'A turbo hatch built for loose surfaces. Grippy and balanced.',
    stats: { speed: 0.72, accel: 0.66, handling: 0.62, weight: 0.55 },
    look: { model: 'dart' },
  },
  {
    id: 'roadster', type: 'car', name: 'Roadster Zero',
    price: 800, cls: 'Sport',
    blurb: 'A low open-top roadster with a long top speed and a wide arc.',
    stats: { speed: 0.82, accel: 0.5, handling: 0.52, weight: 0.45 },
    look: { model: 'roadster' },
  },
  {
    id: 'fennec', type: 'car', name: 'Fennec RS', price: 900, cls: 'Compact',
    blurb: 'A hot hatch with a big wing, bigger attitude, and zero understeer excuses.',
    stats: { speed: 0.7, accel: 0.78, handling: 0.8, weight: 0.42 },
    look: { model: 'fennec' },
  },
  {
    id: 'mesa', type: 'car', name: 'Mesa 4x4', price: 1100, cls: 'Truck',
    blurb: 'Lifted pickup on chunky all-terrains. Heavy, steady, and happiest off the tarmac.',
    stats: { speed: 0.62, accel: 0.55, handling: 0.5, weight: 0.85, offroad: 0.9 },
    look: { model: 'mesa' },
  },
  {
    id: 'marauder', type: 'car', name: 'Marauder 69', price: 1300, cls: 'Muscle',
    blurb: 'A classic fastback muscle coupe. Big noise, big stripes, big slides.',
    stats: { speed: 0.8, accel: 0.7, handling: 0.48, weight: 0.78 },
    look: { model: 'marauder' },
  },
  {
    id: 'brawler', type: 'car', name: 'Brawler R/T', price: 1600, cls: 'Muscle',
    blurb: 'Four-door muscle with a long hood and a louder attitude. Monstrous pull, heavy hands.',
    stats: { speed: 0.93, accel: 0.82, handling: 0.46, weight: 0.88 },
    look: { model: 'brawler' },
  },
  {
    id: 'kestrel', type: 'car', name: 'Kestrel GT', price: 1900, cls: 'Sport',
    blurb: 'A razor-sharp grand-touring coupe. Balanced, precise, and quick everywhere.',
    stats: { speed: 0.85, accel: 0.8, handling: 0.92, weight: 0.55 },
    look: { model: 'kestrel' },
  },
  {
    id: 'zephyr', type: 'car', name: 'Zephyr EV', price: 2600, cls: 'Electric',
    blurb: 'Electric hyper-sedan. Silent, instant torque, and a seriously long stride.',
    stats: { speed: 0.9, accel: 0.97, handling: 0.78, weight: 0.7 },
    look: { model: 'zephyr' },
  },
  {
    id: 'vortex', type: 'car', name: 'Vortex LX', price: 3500, cls: 'Super',
    blurb: 'Mid-engine wedge supercar. The fastest thing here, and it knows it. Twitchy.',
    stats: { speed: 0.99, accel: 0.93, handling: 0.88, weight: 0.4 },
    look: { model: 'vortex' },
  },
];

// Garage display order (cheapest first within each family) and the free starters everyone owns.
export const STARTER_VEHICLES = ['comet', 'pip'];
export const VEHICLE_ORDER = ['comet', 'pip', 'whisper', 'dart', 'bruiser', 'roadster', 'fennec', 'mesa', 'marauder', 'brawler', 'kestrel', 'zephyr', 'vortex'];

export const VEHICLE_BY_ID = Object.fromEntries(VEHICLES.map((v) => [v.id, v]));

export const PAINTS = [
  { id: 'crimson', name: 'Crimson', color: '#e0243a', accent: '#ffd23f' },
  { id: 'tangerine', name: 'Tangerine', color: '#ff7a1a', accent: '#1b2a49' },
  { id: 'sun', name: 'Sunburst', color: '#ffc61a', accent: '#d7263d' },
  { id: 'lime', name: 'Volt', color: '#8ee000', accent: '#10151f' },
  { id: 'emerald', name: 'Emerald', color: '#0fa968', accent: '#f4f4f4' },
  { id: 'teal', name: 'Lagoon', color: '#12b5b0', accent: '#ff5d8f' },
  { id: 'azure', name: 'Azure', color: '#1d6fe8', accent: '#f4f4f4' },
  { id: 'indigo', name: 'Indigo', color: '#4b3fd6', accent: '#7dffd8' },
  { id: 'violet', name: 'Violet', color: '#9a3ff0', accent: '#ffe14d' },
  { id: 'rose', name: 'Rose', color: '#ff4f9a', accent: '#ffffff' },
  { id: 'graphite', name: 'Graphite', color: '#3b4252', accent: '#ff5a36' },
  { id: 'pearl', name: 'Pearl', color: '#eef1f6', accent: '#e0243a' },
];
export const PAINT_BY_ID = Object.fromEntries(PAINTS.map((p) => [p.id, p]));

export const STRIPES = [
  { id: 'none', name: 'Clean' },
  { id: 'dual', name: 'Twin Stripe' },
  { id: 'chevron', name: 'Chevron' },
  { id: 'checker', name: 'Checker' },
];

// Derive physics constants from the 0..1 stats.
export function physicsFor(vehicleId) {
  const v = VEHICLE_BY_ID[vehicleId] || VEHICLES[0];
  const s = v.stats;
  return {
    vmax: (34 + s.speed * 6) * 1.72,   // m/s  (~63-69 => 140-155 mph)
    accel: (15 + s.accel * 11) * 1.72,   // m/s^2 at standstill
    maxTurn: (1.75 + s.handling * 0.85) * 1.08,  // rad/s at low speed
    aLat: (21 + s.handling * 6) * 1.95,  // lateral accel budget (m/s^2)
    weight: 0.7 + s.weight * 0.9,
    radius: v.radius ?? (v.type === 'car' ? 1.55 : 1.45),
    offroad: s.offroad ?? 0.3,        // 0..1 tolerance of rough surfaces (optional stat)
  };
}
