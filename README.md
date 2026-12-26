# GrandKarts (formerly Slipstream)

A fast, drift-heavy kart racer for the browser. Three.js, no build step.

- 3 karts + 3 small cars, 12 paints, 4 liveries (all procedural 3D)
- 6 tracks: Apex Stadium, Dune Run (desert), Frostbite Pass (winter), Coral Cove (beach), Redwood Run (forest), Neon Harbor (city)
- Drift mini-turbos, rocket starts, boost pads, 6 items, ice/sand/wet surfaces
- First run: guided test drive, then an adaptive skill check that sets AI difficulty (Rookie → Legend); rating keeps adapting
- Quick Race, Grand Prix (Sun / Moon cups), Time Trial, Garage, online leaderboards
- Keyboard, gamepad and touch controls (steering wheel or buttons, gas and brake pedals); V cycles Chase / Far / Hood cameras
- HDR post-processing (bloom, MSAA, speed blur, per-map grading), gearbox + engine model, sampled engine/tyre audio
- Weather (rain, storm, snow, fog), MPH gauge with RPM/gear/nitro, 5 camera modes (right-mouse drag to look around), rarer item boxes shown only when held
- Team battles (1v1, 2v2, 3v3), private party codes (synchronized same-seed races, ranked in lobby), 13-vehicle Garage shop, coins, XP and daily challenges
- Jump (J, 2 s cooldown) with air tricks: hold Drift in the air and steer / throttle to flip, land clean for a boost; manual gearbox (X / Z) with perfect-shift boosts and a rev limiter; first-person Cockpit camera
- Garage customization: custom paint + accent colour pickers, finishes (matte → chrome), rims, underglow, boost-flame colours, helmet, race number; premium parts are bought with coins
- Accounts + progress sync via Cloudflare Pages Functions + KV

## Deploy (Cloudflare Pages)

1. Create a Pages project from this repo. Framework preset: None. Build command: leave blank. Build output directory: leave blank or `/` (the site is at the repo root: `index.html`, `js/`, `css/`, `vendor/`).
2. Create a KV namespace and bind it to the project (Settings → Bindings → KV namespace) with variable name `SLIPSTREAM_KV` (production and preview).
3. `functions/` must stay at the repo root: it serves `/api/*`.

## Local dev

```
node tools/serve.mjs 8123   # serves the repo root and runs the real /api handler with a file-backed mock KV
node tools/test-api.mjs     # API tests
```

Real-time multiplayer later will need Workers + Durable Objects.

## v7 — Circuit, Elimination, Slipstream
- **Career · The Circuit**: 18 events in four tiers (Rookie → Legend), 3 star objectives each (place, flips, drift boosts, slingshots, clean racing, par times). Stars unlock tiers; tier clears pay coins and unlock free cars.
- **Elimination**: last place is knocked out every 17 s; last one standing wins.
- **Slipstream**: tuck behind a rival to charge the draft bar, then slingshot past.
- **Mirror layouts** for every track (Setup → Layout), and **24 Achievements** with coin rewards.

## v8
- **Time of day** (Setup → Time of day, and used by some Career events): Noon, Dusk, Night.
- **Live Career objectives** tick off / fail during the race.
- **3 new items**: EMP Pulse (slows rivals within 32 m), Phase Cloak (5 s ghost + invulnerable), Launch Spring (instant jump for flips).
- **Photo mode** (Pause → Photo mode): orbit camera, FOV/tilt, five filters, PNG capture.

- **2 new tracks**: Canyon Rush (fast desert loop) and Ridge Rally (tight forest switchbacks), plus a Star Cup.

## v9
- **Fix**: game no longer breaks when the player finishes a race (finished player kart had no autopilot and the sim crashed every frame).
- **Speed**: ~20% higher top speeds (140-155 mph), stronger acceleration, aero downforce for high-speed grip.
- **Phones**: landscape and portrait HUD/menu layouts, rotate hint.

## v10–v11
- Setup screen redesign, AI jumps/flips, night headlight cones, instant replay (results → Replay: play/pause, speed, scrub, auto/chase/trackside/orbit/heli cameras).
- Handling: stiffer, less twitchy steering (slower keyboard ramp, expo curve, lower yaw gain, speed-sensitive lock).
- Boost pad arrows now point (and scroll) in the direction of travel.
- Rendering: soft shadows, 4× MSAA on medium and high.
- Renamed GrandKarts; new favicon, app icons and manifest; red/gold grand-prix theme.
- New track **Downtown Iowa City** (+ Hawkeye Cup): a hand-built street circuit inspired by the Clinton / Market / Gilbert / Burlington grid and the Old Capitol. It is NOT built from Google Earth or OSM data (not reachable from the build sandbox), so it is an approximation, not a survey.
- Internal names (`SLIPSTREAM_KV`, `slipstream.*` localStorage keys) are unchanged on purpose so existing deployments and saves keep working.
- Iowa City layout rework: origin Clinton St × Iowa Ave; Old Capitol/Pentacrest, Ped Mall, Englert, Prairie Lights, Gabe's and Hamburg Inn placed from published coordinates; ~20 other downtown venues (Airliner, Summit, Pullman, Basta, The Mill, Zombie Burger, …) placed from street addresses with signs on their facades. Positions are approximate (±20–40 m), blocks between them are procedural.

## v12: live multiplayer
- Party races are now live: WebRTC data channels (js/net.js) carry kart snapshots at 20 Hz; the server (KV) only relays the one-time handshake via `/api/party/:code/sig`. Everyone sees everyone's karts with name tags; the host simulates and shares the AI field; item *hits* are synced (shell/oil/mine effects land on the victim's machine), the projectiles themselves are not drawn for others.
- The race holds until the shared server start time, and remote karts are interpolated on the race clock, so lag shows up as a ~120 ms visual delay, not as desync.
- Limits: public STUN only (no TURN relay) — some mobile/corporate NATs won't connect; kart-on-kart bumping is resolved on each machine separately; not cheat-proof.
- Fixed: Canyon, Ridge and Downtown Iowa City were rejected by the party API; lobby no longer crashes on an empty poll reply.
- Downtown Iowa City v2: dense street grid on the real street lines (instanced mid-rises with brick/limestone facade textures, lintels/sills/mullions, storefront bands with awnings, cornices, rooftop units), asphalt streets with sidewalks, surface lots, a detailed Old Capitol (columned portico + pediment, drum, lathe-turned dome, lantern), the Iowa River with banks and a Burlington St bridge, clearer atmosphere.

## v13 - building variety, Xbox controller, braking

- Downtown Iowa City now uses eight building types (Italianate brick, Chicago-style buff brick, Art Deco, mid-century, glass towers, modern mixed-use, parking ramps, gabled houses) with their own proportions, palettes and rooflines, placed by district. Plaza Towers, The Chauncey, Park@201, the Graduate and Ecumenical Towers are placed by real height. See `js/render/buildings.js`.
- Xbox / standard gamepad: radial dead zone, View = respawn, stick click = look back, rumble on hits/boosts/landings, full menu navigation (D-pad or stick, A select, B back, LB/RB tabs).
- Braking is progressive (pedal ramps in, bite grows with speed) at about 3-3.5 g instead of a constant 6 g; grip eases back after a drift instead of snapping. `node tools/scenarios.mjs [vehicle]` prints acceleration, coast, braking, turn-in, drift, jump and contact measurements.
