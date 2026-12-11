# AGENTS.md — Void Lance

Guidance for AI agents (and humans) working on this repository.

## What this project is

**Void Lance** is a 3D arcade space-combat game: fly the Vanguard, clear every
hostile in a sector, chain combos, pick up hull patches, missiles and score
shards, and survive a dreadnought every fifth sector.

It is a **DSH Game Studio "voxel"-template project**. That means:

- The game is **one classic-script file**: [`game.js`](game.js) (~3 700 lines), no
  modules, no bundler, no npm dependencies.
- **All art is drawn in code** with three.js (`window.THREE`, supplied by the
  host page). There are no sprites, no meshes on disk, no fonts to fetch.
- The host page injects `window.GAME = { title, rules, slots, assets }` and the
  game reads it. Nothing is imported.
- Ships are drawn twice from the same source: once in the live scene
  (`BUILDERS`) and once as studio close-ups (`renderSlots`). Keep both working.
- The single-player build ships inside a strict CSP
  (`default-src 'none'; connect-src 'none'`). **No network at runtime.** Any new
  asset must be inlined as a `data:` URL. The opt-in online shell relaxes
  `connect-src` for WebSocket only — see **Online mode (opt-in)** below.

The game client has no package manager, bundler, test runner or linter. The
opt-in online server under `server/` is a small Node package with one runtime
dependency (`ws`) and `node --test` suites; that is the only place a package
manager is used. The build and playtest loop below is still the only supported
way to validate the single-player game.

## TL;DR for agents

```bash
node --check game.js     # always, before building
```

Then use the Game Studio tools (they are the project's build system):

| Goal | Tool |
| --- | --- |
| Rebuild after editing `game.js` / `game.json` | `game_studio_build` |
| Play the build headlessly, get screenshots | `game_studio_playtest` |
| List / roll back versions | `game_studio_versions`, `game_studio_restore_version` |
| Make/replace art for a slot | `game_studio_generate_asset`, `game_studio_apply_asset` |
| Single-file playable HTML | `game_studio_export` |
| Publish | `game_studio_publish` (ask first) |

Never hand-edit `dist/index.html` or `export/*.html` — they are generated, and
the next build overwrites them.

## Repository map

```
game.js                 THE GAME. All logic, art, audio, HUD. Edit this.
game.json               Identity + rules. The gameplay tuning surface.
build.mjs               Standalone builder — same output as the studio build.
vendor/three.js         The three.js runtime the builder inlines.
assets/
  background.svg        Optional backdrop art slot (placeholder today).
  ASSETS.json           Tool-owned manifest of applied art. Do not hand-edit.
dist/index.html         Build artifact: game.js + three.js + assets inlined.
export/void-lance.html  Self-contained shareable build (game_studio_export).
server/                 Opt-in online room (Node `ws`) + its build script/tests.
online/                 Online client transport + status overlay.
shared/flight.js        Flight model used by the browser prediction and server.
.studio/                Tool-owned studio state — do not edit.
  state.json            Build id, slot records, spend, version list.
  versions/<n>.json     One immutable record per build (note + file hashes).
  snapshots/<sha>.js    Content-addressed copies of each version's sources.
  playtest/<run>/       Last headless playtest captures.
AGENTS.md               This file.
```

`dist/`, `export/` and `.studio/` are checked in, but they are **build output**.
Read them to understand what shipped; never patch them.

## Building without DSH / the game-studio plugin

[`build.mjs`](build.mjs) is a standalone, dependency-free Node script that
reproduces the studio build **byte for byte** (same HTML template, same CSP,
same `window.GAME` payload, same sha256 build id). Use it when the harness is
not available — on a CI box, a VPS, or a plain checkout:

```bash
node build.mjs                 # → dist/index.html + export/void-lance.html
node build.mjs --check         # is the committed artifact still current?
node build.mjs --out /tmp/g.html
node build.mjs --serve 8080    # build, then serve ./dist over HTTP (for phones)
node build.mjs --three path.js # use a different three.js build
```

It needs only Node 18+ and one copy of three.js, which lives in
[`vendor/three.js`](vendor/three.js) (fallback: the runtime is also extracted
from the previous `dist/index.html`). It writes **no** `.studio/` state and
creates no version record — the version history is the studio's alone.

If you change `build.mjs`'s HTML template, the studio build and this script
will diverge; re-verify with `node build.mjs --check` against a fresh
`game_studio_build`.

## The build / verify loop

1. **Edit** [`game.js`](game.js) and/or [`game.json`](game.json).
2. **Syntax-check**: `node --check game.js`. A build with a syntax error still
   produces a file, so check first — it makes failures obvious and fast.
3. **Build**: `game_studio_build` with a short, human note describing the
   change ("Hull patch drops now guaranteed on last pip"). That note becomes the
   version label the user sees in the sidebar.
4. **Playtest**: `game_studio_playtest` (default 15 s). Confirm the phase moves
   title → playing, no script errors, the hero stays framed, gameplay is sane.
   Use `rules: {...}` to force a state for one run without changing the project:
   - `{"hearts": 1}` — last-pip / repair-pod behaviour
   - `{"bossEvery": 1}` — jump straight to a dreadnought
   - `{"playerSpeed": 8}` — slow fight to inspect models
   Use `characters: true` for fast close-ups of all five ships (one image per
   slot, a few seconds, no play). Use `seconds: 40` for a longer soak.
5. **Inspect** the screenshots. This is a 3D game: read the actual frames. Check
   for the ship being off-screen, HUD overlap, blown-out bloom, invisible
   projectiles, or a black screen (a WebGL failure renders an error card).
6. **Only then** report back. If a change is risky, mention the version number
   so the user can roll back with `game_studio_restore_version`.

Do not build on every keystroke; batch related edits, then build once. Do not
create a version that only reformats or reverts.

## Non-negotiable runtime contracts

The Game Studio sidebar and the automated playtest depend on these. Breaking
them makes the project look broken in the GUI even if the game "works".

### `window.__gameState()` — section 21, [`game.js`](game.js#L2696)

Called by the studio; must return a plain object with at least:

```js
{ phase: 'title'|'playing'|'won'|'lost'|'paused'|'error',
  score, hearts, fps,
  hero: { x, y },              // world-space ground plane (x, z)
  pickups: [{ x, y }], enemies: [{ x, y }],
  world: { w, h } }
```

This game is an endless runner-of-sectors, so it only ever reports `title`,
`playing`, `paused` and `lost` — there is no win state. Everything else in the
shape above is still expected.

This game additionally reports `level`, `combo`, `energy`, `missiles`,
`throttle`, `speed`, `time`, `heroAlt`, `lock`, `seeker`, `renderer`, `heroMode`
and `heroOnScreen`. Keep the required keys present at all times — the error
fallback at [`game.js`](game.js#L76) shows the minimal shape.

### `window.__autoplay(state)` — [`game.js`](game.js#L2769)

Called ~10×/s during a playtest. This game is not arrow-key-driven (it has yaw,
pitch, roll, throttle and a lock-on), so it ships a real autopilot: pick the
best hostile, drive `autoInput.yaw/pitch`, set `throttle`, fire when aligned,
and launch a missile when locked. Without this the playtest only flies to the
nearest pickup and never fights. **Keep it working when you change the flight
model, weapons or targeting.**

### `window.__renderSlots(size)` — [`game.js`](game.js#L2807)

Returns `{ [slot]: 'data:image/png;base64,…' }` — a transparent `size × size`
render of every code-drawn character, centred. It runs against `BUILDERS`, so a
new ship type must be added to `BUILDERS` to appear in the sidebar. Also posted
once to the parent as `{ type: 'renders', … }` 420 ms after boot.

### PostMessage to the host

`post({ type: 'state', phase, score, hearts })` and `post({ type: 'error',
message })` keep the sidebar live. Errors are also captured by the global
`error` / `unhandledrejection` listeners at the top of the IIFE.

### QA hooks: `window.__vl`

Handy for targeted checks, and safe to extend
([`game.js`](game.js#L2729)): `setLevel(n)`, `pickup(type)`, `hull(n)`,
`roll()` (peek at what the next pod would be), `rockAhead(dist)`, `clearWave()`.

## Code map: `game.js`

One IIFE, `'use strict'`, **strict ES5** — `var` only, no arrow functions, no
`let`/`const`, no template literals, no classes, no destructuring. Match that
style; the file is deliberately runnable as a classic script.

The file is divided by numbered banner comments. **Use them as the primary
anchor** — the line numbers in the table are a snapshot and *will* drift, so
re-derive them before trusting them:

```bash
grep -nE "^  /\* [0-9]+[b]?\.|^  /\* -+ [0-9]" game.js   # all 24 section banners
```

| § | Section | Line (approx.) | What lives there |
| --- | --- | --- | --- |
| 1 | RULES | 25 | `DEFAULTS`, `merge()`, `R` (merged effective rules), `SLOTS`, `ASSETS`, `customArt()` |
| 2 | RENDERER | 63 | WebGL init, tone mapping, `scene`/`camera`, WebGL-failure card |
| 3 | HELPERS | 94 | `clamp` `lerp` `damp` `rnd` `pick` `mulberry32` (seeded RNG), `C` colour palette |
| 4 | TEXTURES | 125 | Procedural canvas textures: glow, flare, nebula, planet |
| 5 | WORLD | 195 | Starfield, nebula sprites, ringed planet, sun, lighting rig, asteroid field, dust |
| 6 | SHIP MODELS | 338 | `metal` `neonMat` `glassMat` `addPart` `plateGeometry` `engineGlow`, then `buildPlayer` / `buildRaider` / `buildAce` / `buildBomber` / `buildBoss`, `BUILDERS` |
| 7 | EFFECTS POOL | 520 | Instanced particle pool (`spawnParticle`, `spawnRing`, `explode`) |
| 8 | AUDIO | 593 | WebAudio synth: `initAudio`, `blip`, `noiseBurst`, all `sfx*` |
| 9 | HUD | 686 | CSS injected as one string, HUD DOM built imperatively, element refs |
| 10 | GAME STATE | 918 | `R`-derived tunables, `player` object, `cruiseSpeed`/`boostSpeed`/`speedForThrottle` |
| 10b | PICKUPS | 966 | `rollPickupType`, `spawnPickup` (4 types), `collectPickup`, `updatePickups`, `showToast` |
| 11 | LEVELS | 1198 | `TYPES` stat table, `spawnEnemy`, `spawnWave` (boss every `R.bossEvery`), `showBanner` |
| 12 | SCORING | 1307 | `addScore` (combo multiplier), `breakCombo` |
| 13 | PHASES | 1324 | `updateCard` (menu/lost/paused cards), `start`, `clearEntities`, `gameOver`, `togglePause` |
| 13b | STARSHIP DOCK | 2714 | `DOCK_ORDER`, `renderDock`, `buyDockItem`, `openDock`, `launchFromDock` |
| 13c | MAIN MENU | 3000 | menu screens (`main` / `settings` / `multi`), settings load/save, `joinMultiplayer`, `startSinglePlayer`, `openMainMenu` |
| 14 | INPUT | 3231 | `KEYMAP`, key handlers (menu keys first), pointer/joystick, touch buttons, `canRestart` |
| 15 | SHIP ACTIONS | 1538 | Flight model (`updateRenderQuat`, `rotateLocal`), `fireLaser` (energy-gated), `launchMissile` |
| 16 | COLLISIONS | 1613 | `closestOnSegment`, `damageEnemy`, `killEnemy`, `hurtPlayer` |
| 17 | UPDATE | 1666 | The frame simulation: steering, throttle, wave flow, pickups, visuals |
| 18 | CAMERA | 2318 | `placeCamera` (rides the ship's up axis, boost FOV) |
| 19 | HUD | 2366 | `buildHudStatics`, `renderHud`, `updateChevrons`, `updateLockCone`, `updateThrustBar`, `drawRadar` |
| 20 | LOOP | 2632 | `resize`, `frame`, `renderBolts` |
| 21 | CONTRACT EXPORTS | 2690 | `heroOnScreen`, `__gameState`, `__vl`, `__autoplay` |
| 22 | CHARACTER RENDERS | 2805 | `renderSlots` + the delayed `renders` post |
| 23 | BOOT | 2856 | `updateCard()`, first `requestAnimationFrame` |

### Find it fast

| I need to change… | Go to |
| --- | --- |
| Flight feel (turn rate, speed, boost band) | §17 steering block, `rotateLocal`, `speedForThrottle` (§10), `R.yawRate`/`R.pitchRate`/`R.playerSpeed` |
| Lasers: damage, cadence, energy gate | `fireLaser` (§15) — returns early when `energy < R.energyCost`; `R.laserDamage`, `R.fireInterval`, `R.energyCost`, `R.energyRegen` |
| The aim-ahead pip (where to shoot a crossing ship) | `leadPointFor` (§15), `updateLeadPip` (§17), the `#vl-lead` / `#vl-leadline` HUD block (§19); hostiles carry `e.vel` (§11/§17) |
| Missile behaviour or lock-on | `launchMissile` (§15), `updateTargeting` and `updateSeekers` (§17), `R.lockTime`/`R.lockCone`/`R.lockKeepCone` |
| An enemy's stats or behaviour | `TYPES` (§11), `updateEnemy`, `enemyFire`, `bossLaunchSeeker` (§17) |
| Which ships spawn in a sector | `spawnWave` (§11) |
| Pickup drop odds | `rollPickupType` (§10b) — hull-weighted; last pip guarantees a patch |
| Pickup models / effects | `spawnPickup` (§10b), `collectPickup` |
| A ship's geometry | `buildPlayer` … `buildBoss` (§6) |
| Explosions, sparks, rings | §7 (`spawnParticle`, `explode`) |
| Any sound | §8 (`blip`, `noiseBurst`, `sfx*`) |
| HUD layout / styling | the `style.textContent` array and the DOM string in §9 |
| Radar sweep, chevrons, lock bracket | §19: `drawRadar`, `updateChevrons`, `updateLockCone` |
| Title / game-over / pause cards | `updateCard` (§13) |
| The main menu (SINGLE PLAYER / MULTIPLAYER / SETTINGS) | §13c MAIN MENU; the DOM and CSS are in §9 |
| The "invert vertical control" option | `settings.invertPitch` (§13c); applied in §17 and in `readOnlineInput` |
| The pilot callsign (name) | `settings.playerName` (§13c); the rename packet is handled in `server/room.js` `handleRename` |
| Which server MULTIPLAYER joins | `R.online.serverUrl` (`game.json` → `rules.online.serverUrl`) |
| Skybox, planet, nebula, asteroids | §5 |
| Camera framing | `placeCamera` (§18) |
| Score / combo rules | §12 |

## Tuning gameplay: `game.json` vs `DEFAULTS`

[`game.json`](game.json) `rules` are merged over `DEFAULTS` in `game.js` §1 by
`merge()`, and **`game.json` wins**. So gameplay tuning belongs in
[`game.json`](game.json) — edit it, rebuild, done. No code change needed.

`DEFAULTS` is the fallback for anything a project forgets to declare, and it is
currently **stale relative to the live design**. Do not "sync" the two files;
reconcile them only if the user asks. The biggest divergences:

| Rule | `DEFAULTS` | `game.json` | Effect |
| --- | --- | --- | --- |
| `energyCost` | 2.6 | 25 | lasers are an energy magazine, not free |
| `energyRegen` | 30 | 5 | recovery is slow — a handful of shots, then wait |
| `fireInterval` | 0.095 | 2.095 | ~one shot every two seconds |
| `lockTime` / `lockCone` | 1.5 / 12° | 0.5 / 25° | fast, generous missile lock |
| `radarRange` | 120 | 360 | much wider sensor range |

So a number that looks absurd next to `DEFAULTS` is probably deliberate — read
[`game.json`](game.json) (and `R` in game code) before reasoning about balance,
and never lower a value just to match the fallback.

If you add a new rule, add a sane fallback to `DEFAULTS` **and** the intended
value to `game.json`, then read it as `R.yourRule` — never as a literal.

Rule names are free-form: `game_studio_build` does not validate them, so a typo
silently falls back to `DEFAULTS` instead of erroring. Cross-check both files.

Other top-level `game.json` keys: `schema`, `template` (`voxel`), `title`,
`runtime` (`["three"]`), `slots`, `style` (art direction prompt used by asset
generation), `orientation` (`landscape` — playtests use a 960×540 viewport).

## Assets

There is only one art slot, and it is optional:

```json
"slots": { "background": { "file": "assets/background.svg", … , "transparent": false } }
```

- [`assets/background.svg`](assets/background.svg) is a **placeholder** — a flat
  coloured rectangle with an "S". The game ignores it unless the slot is marked
  `custom`, so the live game shows its own procedural starfield, planet and
  nebula instead. `customArt('background')` (§1) is the gate, and it wraps the
  art onto a far sphere in §5.
- To give the user real art, go through the tools: `game_studio_generate_asset`
  (costs money — the user is asked to approve first), then
  `game_studio_apply_asset`. The tool writes the file, updates
  [`assets/ASSETS.json`](assets/ASSETS.json) and sets `custom`. **Leave
  `ASSETS.json` alone.**
- You may also hand-write an SVG over a slot file if it is genuinely better than
  generated art; the studio notices on the next build and records it as an edit.
- All five ships are code-drawn (no slot). Change them in §6.

## Conventions

- **Style**: strict ES5, 2-space indent, banner comments between sections,
  `var` declarations grouped at the top of a section.
- **Never** add a build step, a dependency, a `fetch`, a web font or a remote
  image to the **single-player game**. CSP forbids it and `game.js` must stay a
  single classic script. The opt-in online server is separate and may depend on
  `ws`.
- **Shared temporaries**: the file reuses `tmpA`/`tmpB`/`tmpC`, `tmpQ`,
  `tmpM`, `boltDummy`, `partDummy` etc. to avoid per-frame allocation. Do not
  hold a reference to one across a call that also uses it.
- **Dispose what you create.** `clearEntities` calls `disposeTree`, which skips
  the two shared geometries (`rockGeo`, `partGeo`). New per-entity geometry must
  be disposed there.
- **Pools, not allocations**: particles, rings, bolts, chevrons and radar
  markers are pre-allocated pools. Extend the pool rather than creating objects
  in `update`.
- **Frame budget**: `update` + `renderHud` run every frame. Keep `renderHud`
  cheap — it uses `setText` with a `hudCache` diff to avoid layout thrash.
- **Comment the *why*.** The existing comments explain mechanics (e.g. why the
  last hull pip guarantees a patch); preserve that habit.

## Gotchas

- **`keys` object, not listeners.** Input state is a map of booleans; handlers
  set flags and `update` reads them. Add a key to `KEYMAP` *and* read it in §17.
- **Touch parity is required.** Any new keyboard action needs a pointer
  equivalent (`pointerdown`, `stopPropagation`, tracked by `pointerId`) — the
  studio playtests on a phone viewport and the user may play on one.
- **Pitch is inverted by design.** `↑` pushes the nose down. Holding a pitch key
  loops the ship over the top; there is no pitch clamp. Do not "fix" it.
- **The camera rides the ship's up axis.** Rolls and loops are coherent by
  construction. If the view flips, suspect `camUp` in `placeCamera`.
- **`phase` is a single string, checked in many places** (`update`, `updateCard`,
  input handlers, `__gameState`). Adding a phase means updating all of them.
- **Best score persists** in `localStorage` under
  `dsh-game-studio:void-lance:best` inside a `try/catch` (sandboxed hosts throw).
  Keep the try/catch.
- **`dist/index.html` is bigger than `game.js`** because three.js and the asset
  data URLs are inlined. A sudden size drop usually means a failed asset inline.
- **`.studio/state.json` is written by the tools.** Build ids, slot records,
  spend and version notes all come from there. Do not fabricate or hand-edit it.
- **A build that changes nothing creates no version.** If the user expects a new
  version and the number did not move, the sources were byte-identical.

## Main menu

The first screen a pilot sees is the main menu (§13c), which replaced the old
title card. It owns the **title phase** — `phase` is still `'title'`, so the
studio contract is unchanged and `__autoplay` still starts a run from it.

- **SINGLE PLAYER** — the offline game. In the online shell this drops the
  socket first (`goOffline()` → `NET.leave()`), so the pilot leaves the room
  cleanly and flies the single-player game in the same tab.
- **MULTIPLAYER** — joins the sector. In the online shell that is a flag
  (`netWanted`) and the room starts the round as soon as the link is up. The
  offline build cannot open a socket (studio CSP: `connect-src 'none'`), so it
  hands the page over to `R.online.serverUrl` with `?play=multi`; that page
  skips the menu and joins straight away.
  - **Never hop to the page you are already on.** If the sector address *is*
    this page and the page has no transport, the sector client is simply not
    deployed there; reloading would loop forever. `samePage()` catches that
    and the panel says so instead (`multiBlocked`).
- **SETTINGS** — pilot preferences, stored in `localStorage` under
  `dsh-game-studio:void-lance:settings` and restored on the next page load
  (`loadSettings()` / `saveSettings()`). Two options:
  - **INVERT VERTICAL CONTROL** — flips the ↑/↓ pitch axis (pitch is
    inverted by default: ↑ pushes the nose down). It applies to the offline
    flight model (§17) and to the online input (`readOnlineInput`), so both
    feel the same.
  - **PLAYER NAME** — the pilot callsign (≤16 chars, sanitised). The row
    opens an inline text field (`#vl-opt-name-input`, with SAVE and RANDOM);
    ENTER saves, ESC cancels, blur/change commits. The name is shown in the
    menu footer and the HUD. Empty means "no callsign chosen": the room
    assigns `Pilot-NN`.
    - `applyPlayerName()` writes it to `vl-online-name` and calls
      `VL_NET.setName()`, which sends `{ t: 'rename', name }` to the room.
    - The server handles `rename` (`server/room.js` `handleRename`):
      sanitises the name, falls back to `Pilot-NN` when it is empty, stores it
      in the profile and broadcasts `{ t: 'rename', id, name, auto }` plus a
      fresh snapshot. Every client then shows the new callsign on the TAB
      leaderboard, on the ship nameplate and in the all-time board.
    - The online status bar carries the pilot's own callsign as a button
      (`#vl-pilot-btn`); clicking it opens the settings **over the running
      round** (`window.__vl.openSettings()` → `menuOverlay`), and BACK
      returns to the fight.

Menu input: ↑/↓ (or W/S) move, Enter/Space or a number picks, Escape goes
back. A tap on the canvas does **not** start a run while the menu is up.
While the name field has focus the menu gives up the keyboard (typing does
not navigate, `M` does not mute).

While the menu is open the online overlays (status bar, refit shop, READY) are
hidden so they do not cover the panel; they come back when the pilot asks for
the sector.

## Online mode (opt-in)

The single-player studio build is still the canonical game, but there is now an
opt-in online mode (M0–M6: connectivity, movement, combat, spectating, round
restart, freeze refit economy, bots, leaderboard/HUD, durable profiles and
deployment configs). Actual VPS cutover is an operator action.

- **Gate:** `window.VL_NET` is loaded only by the online shell. When it is
  absent, `ONLINE` is false and every online branch in `game.js` is skipped.
  Never assume `window.VL_NET` exists inside the studio build.
- **Directories:** `server/` (Node `ws` room), `shared/flight.js` (flight model
  used by both sides), `online/net.js` (transport/interpolation),
  `online/ui.js` + `online/ui.css` (status/ready overlay).
- **Online client build:** `cd server && npm run build` rewrites
  `server/public/` from the live `game.js`, `shared/`, `online/`, and the
  three.js runtime extracted from `dist/index.html`. `server/public/` is
  generated — do not hand-edit it.
- **Run:** `cd server && npm start` (default `http://localhost:8080`). The
  first player starts a 15 s FREEZE; Enter/READY skips it when everyone is
  ready. A second browser window joins the same room.
- **Late joiners** queue for the next freeze (`queued` on the wire); they
  watch the live round and cycle spectate targets with ←/→ (or A/D) while
  waiting. **Spectating** (dead or queued) is a chase camera on one ship,
  cycled with the same keys or the on-screen ◀ ▶ buttons.
- **Test:** `cd server && npm test` (`node --test`: flight, room, combat,
  economy, bots, store, sudden death, websocket). `NET_DELAY_MS=100` is a
  test-only one-way delay; keep it 0 in production.
- **Soak:** `cd server && node soak.js --clients 12 --seconds 180` starts a
  throwaway server + store on port 8090 and reports tick/snapshot rate,
  bandwidth and RSS. Use `SUDDEN_DEATH_AT=20` to force fast round turnover.
- **Tuning:** `game.json` `rules.online` (arena, freeze, hull/weapons, lobby,
  economy) is read by both the client and the server. Do not duplicate those
  numbers in code.
- **Deploy target:** `starships.yourdev.net` via nginx + Certbot; see
  `DEPLOYMENT.md`, `deploy/nginx/`, and `deploy/systemd/`.
- **The site root serves `server/public/index.html` (the online client), never
  a copy of `dist/index.html`.** The studio build has `connect-src 'none'` and
  no transport, so a pilot who lands on it cannot join a round. `npm run build`
  in `server/` regenerates the online client; `npm run verify -- <url>` checks
  a live deployment and `/healthz` reports `"client":"multiplayer"`.

## Verification checklist

Before saying a change is done:

- [ ] `node --check game.js` passes.
- [ ] `game_studio_build` succeeded and returned a new version number.
- [ ] `game_studio_playtest` ran clean: title → playing, no script errors, fps
      sane, hero on screen, score climbing.
- [ ] Screenshots inspected — nothing black, off-frame, overlapping or
      invisible.
- [ ] Contract hooks intact: `__gameState` returns all required keys,
      `__autoplay` still fights, `__renderSlots` still returns all five ships.
- [ ] Gameplay numbers changed in **`game.json`**, not buried in code.
- [ ] Rebuild is reflected in `dist/index.html` (and re-run
      `game_studio_export` if the user wants the shareable file updated).
- [ ] Online changes: `cd server && npm test` passes; rebuild `server/public`
      with `npm run build`; two clients can join and the offline build still
      reports no `window.VL_NET`.
- [ ] Multiplayer menu: the offline build hops to the sector client and joins
      (`?play=multi`), the sector client joins in place, and a page whose
      address *is* the sector address but has no transport says so instead of
      reloading itself.

## Development

- After writing a patch to fix something or creating a new feature write a commit message and save it into "commit-message.md"
- After writing a patch/implementation/feature and the above ## Verification checklist has passed, ask the user if he wants to commit these new changes to the currently active branch and push them to the remote repository. If the answer is yes, do these steps:
```bash
git add .
git commit -F commit-message.md
git push
```
And then print the contents of commit-message.md into the chat and say it has been commited and pushed.