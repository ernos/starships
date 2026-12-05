# Void Lance — Online Multiplayer Plan

**Status:** M0–M6 code implemented (studio version 33); 12-client soak passes locally. Actual VPS cutover is the remaining operational step.
**Scope:** one authoritative server, round-based free-for-all, bot fill, 15-second refit freeze (all-ready skip), last ship alive wins.

---

## 0. TL;DR

Turn Void Lance into a server-authoritative, round-based PvP game:

- **One Node process** owns a single room: 12 players max, bots fill the room to 8. Simulation runs at 60 Hz, snapshots at 15 Hz.
- **15s FREEZE** at round start (skipped when everyone is ready): everyone spawns at a random point, controls are locked, the refit shop is open.
- **LIVE**: last ship alive wins. No respawns — dead players spectate until the round ends.
- **Kills pay money**; money is spent in the next round's freeze. Decided: **wallet and upgrades both persist across rounds**, with bounty/catch-up levers for the snowball risk.
- **TAB (hold)** shows the live leaderboard. A touch button does the same on phones.
- Client stays one classic script with no bundler; the server reuses a small **shared flight model** so prediction and authority agree. WebSocket transport, JSON for v1.

The single-player studio build stays intact: the online code is gated behind `window.VL_NET`, so with the flag absent `game.js` behaves exactly as it does today.

Rough effort: **4–6 weeks solo full-time** (20–31 dev-days), with a two-player internal slice after roughly two weeks. Estimates are in §12.

---

## 1. What exists today

`game.js` is a ~3,500-line classic script (strict ES5, one IIFE) that owns rendering, audio, HUD, input and simulation. It currently ships a single-player PvE loop:

- Flight model: quaternion yaw/pitch/roll, throttle band, boost (`update`, `rotateLocal`, `speedForThrottle`).
- Weapons: energy-gated lasers, lock-on missiles, projectiles, swept collisions (`fireLaser`, `launchMissile`, `updateTargeting`, `updateBolts`, `updateSeekers`, `closestOnSegment`).
- Enemies: sector waves and AI (`spawnWave`, `spawnEnemy`, `updateEnemy`).
- Economy: `dollars`, `upgrades`, and the Starship Dock (`renderDock`, `buyDockItem`, `dockPrice`).
- Presentation: five code-drawn ships (`BUILDERS`), HUD, radar, chevrons, damage FX, audio synth.
- A working autopilot (`window.__autoplay`) that already steers at a target, fires when aligned and launches missiles — the seed for bot AI.
- Build output `dist/index.html` inlines three.js and the game under a CSP with `connect-src 'none'`.

**Reusable online:** flight math, weapon constants, projectile/collision code, ship builders, HUD/radar, dock shop UI and pricing, autopilot behaviour.

**Must be replaced or bypassed online:** sector waves, PvE enemy AI, pickups, between-sector dock, local damage/score/wallet authority, pause, local best score.

**Important constraint:** the CSP in the online shell must allow WebSocket (`connect-src 'self' ws: wss:`). This is a deliberate break from the offline build; it is confined to the online shell, not the studio build.

---

## 2. Round design

### 2.1 Phases

| Phase | Duration | Players can | Server does |
|---|---|---|---|
| `IDLE` | until first join | connect | waits, holds room state |
| `FREEZE` | 15s or all-ready | spawn, look around, buy upgrades; **no thrust, no fire, no missiles** | locks combat input, runs countdown, bots buy |
| `LIVE` | until 1 alive (or sudden death) | fly, shoot, die | simulates, awards kills/money, eliminates |
| `ROUND_OVER` | 10s | view winner + final board | persists results, resets for next freeze |

`DEAD` is a **player state inside LIVE**, not a room phase. A dead player's ship is removed (exploded), and their client enters spectator mode until the round ends.

### 2.2 Start of round

1. Server chooses a round seed and a fresh arena layout.
2. Every connected player gets a random spawn point on the arena shell, facing the centre, at least `spawnMinDistance` from everyone else.
3. Bots are spawned to fill the lobby to `botFill` (8 by default) — so a solo player still gets a full round.
4. Freeze starts. Everyone is invulnerable, movement/fire input is ignored, shop opens.
5. At 0:00, controls unlock with a short "FIGHT" banner; freeze damage is impossible because spawns are far apart.

### 2.3 Death and spectating

- On hull reaching 0, the ship explodes and is removed from the alive set.
- The killer is credited with the kill and the reward; assists (damage within the last 6s) get a smaller cut.
- The dead client:
  - follows the killer's ship by default,
  - can cycle alive ships (`A`/`D`, click, or touch buttons),
  - keeps TAB leaderboard access,
  - sees "N ships remain" and the round timer,
  - cannot fire, move, buy, or re-enter until the next freeze.
- No respawn. This is the user-specified loop.

### 2.4 Winning

- The round ends when exactly **one ship is alive**. That player is the winner.
- If the last two die on the same tick: winner is the one with the higher score; exact tie = draw.
- If zero ships remain for any other reason: draw, no winner.
- If all humans disconnect and only bots remain: finish the round quickly or abort; bots are not a spectator product. Recommended: abort after `ROUND_OVER`, return to `IDLE`.

### 2.5 Stalemate policy (recommended, needs sign-off)

A pure last-man-standing round can stall if the last two players avoid each other. Recommended: after **8 minutes**, a soft sudden-death begins — the arena radius shrinks over 120s, and out-of-bounds damage ramps up. If still unresolved at 10 minutes, the highest-score living player wins.

This is an addition to the stated design. It can be disabled with `suddenDeathAt: 0`.

### 2.6 Joining and leaving

| Join during | Behaviour |
|---|---|
| `IDLE` / `FREEZE` | spawn immediately, shop with remaining time |
| `LIVE` | queue as spectator; join at the next freeze |
| `ROUND_OVER` | next freeze |

| Leave during | Behaviour |
|---|---|
| `FREEZE` | remove ship; fill the gap with a bot at next freeze |
| `LIVE` (alive) | bot takes over immediately; ship stays in the round |
| `LIVE` (dead) | remove from spectator list |
| `ROUND_OVER` | remove from next round |

Immediate bot takeover keeps the alive count meaningful and avoids a disconnected ship becoming an unkillable ghost.

---

## 3. Architecture

```
┌──────────────────────── Browser ────────────────────────┐
│  game.js            render, HUD, input, effects          │
│   ├─ shared/flight.js   ship physics (same as server)    │
│   ├─ online/net.js      WebSocket, prediction, clock     │
│   └─ online/ui.js       lobby, TAB board, status, toasts │
└────────────────────────────┬─────────────────────────────┘
                             │ WSS
                             │ 60 Hz inputs, 15 Hz snapshots, events
                             ▼
┌──────────────────────── Node room ───────────────────────┐
│  index.js    http + ws + static + /healthz               │
│  round.js    phase state machine, timers, scoring        │
│  sim.js      authoritative ships, bolts, missiles, hits  │
│  bots.js     fill, purchases, takeover, AI               │
│  store.js    wallets by token, all-time leaderboard      │
└──────────────────────────────────────────────────────────┘
```

**Authority model:** server-authoritative with client prediction. The client may predict its own movement and muzzle effects; it never decides hits, damage, money, upgrades, or round state.

### Alternatives considered

| Option | Why not |
|---|---|
| Host-authoritative / P2P | cheating, host migration, poor fit for a public server |
| Client-authoritative relay | trivially cheatable; kills/wallet cannot be trusted |
| Deterministic lockstep | mid-round spectating, late join, reconnect and bots all need snapshots; lockstep makes them harder |
| Colyseus / Photon / Socket.io | a framework is possible, but the custom 6DOF prediction/patch protocol is the hard part; `ws` keeps control and dependencies minimal. Revisit Colyseus if room/matchmaking features grow. |
| UDP / WebRTC (geckos.io) | lower latency, but NAT/TURN and hosting complexity for v1; WebSocket over 443 is universally reachable. Keep as a later upgrade. |

---

## 4. Netcode

### 4.1 Rates

| Thing | Rate |
|---|---|
| Server simulation tick | 60 Hz fixed (`dt = 1/60`) |
| Snapshot broadcast | 15 Hz (every other tick) |
| Client input | 60 Hz while alive, 2 Hz while dead |
| Remote ship interpolation | render at `serverTime - 100ms` |
| Ping / clock sync | 1 Hz |

At 12 ships, a JSON snapshot is roughly 1.5–3 KB; 15 Hz is ~25–45 KB/s per client. Total server egress for 12 players is under 1 MB/s. This is comfortable for one small VPS. Binary/quantized snapshots are a later optimization, not a v1 requirement.

### 4.2 Client prediction and reconciliation

- The local ship is stepped immediately from local input at 60 Hz using `shared/flight.js`.
- Each input carries a monotonic `seq`; the client keeps a short history of `{seq, input, dt}`.
- Snapshots include `ackSeq` and the authoritative state for the local ship.
- On a snapshot: rewind to authoritative state, replay unacked inputs. If the correction is small, blend over ~100ms; if large (respawn, teleport, long stall), snap.
- The server clamps all axes, throttle and message rates; it ignores client positions.

**Movement parity rules:** the shared step must preserve the current order of operations — roll about local Z (when roll input is held), then yaw about Y, then pitch about X — and must not introduce `Math.random` or frame-rate-dependent damping. The visual `bank` stays render-only; the authoritative quaternion still includes the roll input. Both sides pin the same three.js version (0.187.0) so quaternion semantics match.

### 4.3 Remote entities

- Buffer the last 2–3 snapshots per remote ship; render by interpolating between the two snapshots around `serverTime - 100ms`.
- Extrapolate up to 100ms on packet loss, then hold.
- If a remote ship dies, play its explosion from the event, not from a snapshot disappearance.

### 4.4 Projectiles

Do **not** stream every bolt in every snapshot. Send discrete events:

- `shot {ownerId, shotId, kind, origin, dir, speed, targetId?}`
- The client spawns and simulates the bolt locally using the same constants (straight line for lasers, homing for missiles).
- The server simulates the authoritative bolt and resolves hits; it broadcasts `hit` and `kill`.
- The client removes its predicted copy when the matching server `shotId` resolves or after a short timeout.

This keeps bandwidth flat and makes bolts smooth at 60fps despite 15 Hz snapshots. Lasers are fast enough that full snapshot-driven projectile motion would look chunky.

### 4.5 Lock-on

The current lock is client-side over `enemies`. Online it must be server-owned:

- Server tracks for each player: candidate target, lock progress, locked state, using the same cone/time rules.
- Snapshots send the local player's `lock {targetId, progress, locked}`; the HUD renders from that.
- A `missile` intent is accepted only when the server says `locked`, and only for the server's target.
- This removes a whole class of "client says I had lock" cheating.

### 4.6 Messages (v1, JSON)

Client → server:

```json
{"t":"join","name":"Nova","token":"<uuid>","ver":1}
{"t":"input","seq":412,"yaw":0.2,"pitch":-0.1,"roll":0,"throttle":1.0,"fire":true,"missile":false}
{"t":"buy","item":"damage"}
{"t":"spectate","targetId":7}
{"t":"ping","c":1712345678901}
```

Server → client:

```json
{"t":"welcome","playerId":3,"token":"...","round":7,"phase":"freeze","endsAt":...,"config":{...},"roster":[...]}
{"t":"snap","tick":9981,"ack":412,"time":...,"you":{...},"ships":[...],"alive":5}
{"t":"phase","phase":"live","round":7,"endsAt":...,"winnerId":null}
{"t":"event","kind":"shot","ownerId":3,"shotId":88,"origin":[0,0,0],"dir":[0,0,-1],"speed":400}
{"t":"event","kind":"kill","killerId":3,"victimId":7,"reward":150,"name":"Nova"}
{"t":"pong","c":1712345678901,"time":...}
{"t":"error","code":"shop/insufficient","message":"Not enough credits"}
```

Keep message names short. Validate every field; reject unknown types and oversized frames.

### 4.7 Clock sync and reconnect

- Server includes `time` in snapshots and pongs. Client estimates offset with the median of `serverTime - clientTime - rtt/2`.
- Countdowns and interpolation use the estimated server clock, not `Date.now()` assumptions.
- A reconnect token lives in `localStorage`; on reconnect:
  - same round + alive → resume control (the ship was bot-controlled),
  - same round + dead → spectate,
  - new round / server restart → join the freeze or queue.
- Persist wallets by token so a restart does not erase progress (debounced writes).
- On `visibilitychange` (background tab), request a fresh keyframe on return; `rAF` paused while hidden, so the local prediction is stale.

### 4.8 Lag compensation

v1: server-simulated projectiles against current server positions, client interpolation 100ms. Players naturally lead moving targets.

If playtests show "my shots pass through", add a 100–150ms rewind for hit checks: keep a short position history per ship and test the attacker's bolt against the target's position at `now - attackerRTT/2`. This is a contained change in `sim.js`.

---

## 5. Authoritative simulation

### 5.1 Loop

```
setInterval 33ms:
  now = hi-res clock
  accumulator += elapsed (cap at 5 ticks)
  while accumulator >= dt:
    consume latest input per player
    tick phase timer
    step ships (shared flight)
    step weapons / cooldowns / energy
    step bolts and missiles
    resolve hits -> damage -> death -> rewards
    boundary check
    bots think (10 Hz)
    win check
    accumulator -= dt
  at 15 Hz: build snapshots + drain events -> broadcast
```

If a client's socket is backed up (`bufferedAmount` high), skip snapshots for that client rather than queueing stale ones. Always send phase changes and kill events.

### 5.2 Ship state

```js
{
  id, name, isBot, connected,
  pos, quat, speed, throttle,
  hull, maxHull, energy, missiles,
  fireCd, missileCd, lock: {targetId, progress, locked},
  alive, lastDamagerId, lastDamageAt,
  wallet, upgrades,
  kills, assists, damageDealt, score,
  input: {seq, yaw, pitch, roll, throttle, fire, missile},
  history: [...] // for lag comp / reconnect
}
```

### 5.3 Combat tuning (starting point)

| Stat | Offline today | Online proposal |
|---|---|---|
| Player health | 5 hearts, 1 hit = 1 heart | 100 hull points |
| Laser damage | 2.5 (PvE) | 9 |
| Missile damage | 30 (PvE) | 40 |
| Fire interval | 0.095s | 0.095s |
| Energy | 100 max, 5/shot, 15/s regen | 100 max, 5/shot, 18/s regen |
| Missile ammo | 3, max 4 | full at spawn |
| Asteroid | instant death | decorative in v1 (no damage) |
| Boundary | none | soft: warning, then damage |

TTK target: ~1.5–3 seconds of sustained laser fire, or 2–3 missiles. Tune from round logs.

### 5.4 Arena

- Ellipsoid roughly **900 × 400 × 900** units (radius 900 horizontally, 400 vertically), so fights stay readable and nobody drifts into infinity.
- Random spawn on the 0.6–0.8 radius shell, facing centre, minimum 240 units apart.
- Visible boundary (subtle grid sphere or rings).
- Out-of-bounds: 3s warning, then push-back force + escalating hull damage.
- Asteroids: v1 keeps them as **decorative, fixed, seeded** rocks shared by all clients; no collision. This avoids the current per-client rock recycling (`updateRocks` repositions rocks around the player) and any desync. Asteroid cover/collision can be added later with a server-owned layout.

### 5.5 Round bookkeeping

- Track `lastDamagerId` + timestamp for assists (6s window).
- Kill reward: base `killReward` (150) + `leaderBounty` (100) if the victim was #1 on the board.
- Assist reward: 50 to each of the last two damagers within 6s.
- Score: kill 100, assist 30, damage 0.05/point, survival 1/s. Leaderboard sorts by score, then kills.
- On death: mark dead, explode event, award, check win.
- On round end: persist winner, top 3, all-time scores; reset round stats; new freeze.

### 5.6 Performance

- Cap live bolts per player (e.g., 64) and missiles (ammo + cooldown).
- Preallocate/reuse vectors in the tick path, like `game.js` does.
- 12 ships × 60 Hz is still trivial for one core; the work is netcode correctness, not throughput.
- One room per process initially; `room.js` is written so a second room is a second instance, not a rewrite.

---

## 6. Client integration

Keep **one** `game.js`. Add a mode flag near the top:

```js
var ONLINE = !!(window.VL_NET && window.VL_NET.enabled);
```

With the flag absent (studio build, `game_studio_export`), every online branch is skipped and the single-player game and contract hooks behave as today. This is important: the Game Studio sidebar/playtest must not regress.

### 6.1 Touchpoints in `game.js`

| Section | Change |
|---|---|
| §1 Rules | read `R.online`; expose protocol version |
| §10 State | add `netPhase`, `roster`, `spectate`, `netPlayers`; do not reset wallet in online `start()` |
| §11 Levels | `spawnWave` early-returns online; no PvE enemies |
| §13 Phases | online phase mapping; `start()` becomes "enter freeze"; `gameOver` becomes "you died" |
| §14 Input | block pause; send input to `VL_NET`; TAB handler; gate controls during freeze/dead |
| §15 Actions | fire/missile send intents; local cosmetic effect only; lock from server |
| §16 Collisions | no local damage online; server `hit`/`kill` events drive FX and HUD |
| §17 Update | branch into `updateOnline(dt)` for prediction/interpolation; skip wave/dock/pickup logic |
| §18 Camera | accept a camera anchor (own ship or spectated ship) |
| §19 HUD | online stats: alive count, phase timer, wallet, hull bar, kill feed, TAB hint |
| §20 Loop | no change |
| §21 Contracts | `phase` stays within the documented values; add online fields; guard `__autoplay` |
| §22 Renders | no change |

The cleanest split is an early `if (ONLINE) { updateOnline(...); } else { ...existing gameplay... }` for the simulation half, while the common visual pass (ship node transforms, engine glow, damage FX, camera, HUD) continues to run. Online arrays like `enemies`/`pickups` stay empty, so the existing loops are harmless.

### 6.2 New client files

- `shared/flight.js` — UMD module. Exports `stepShip(state, input, dt, stats)` and `speedForThrottle`; used by the browser (`window.VLFlight`) and Node (`require`). Server pins `three@0.187.0` to match the inlined runtime.
- `online/net.js` — WebSocket, reconnect/backoff, clock sync, input history, snapshot buffer, prediction/reconciliation. No DOM.
- `online/ui.js` — lobby/queue overlay, connection status, TAB leaderboard, winner screen, kill feed. Freeze shop can either reuse the existing dock DOM in `game.js` or live here; recommended to reuse the dock styling and `buyDockItem` shell.
- `online/ui.css` — overlay styling, reusing the game's colour language.

### 6.3 Remote ships and nameplates

- Build remote ships with `BUILDERS.player()` (or `raider`/`ace`/`bomber` for bots if variety is desired) and tint trim/engine materials per player.
- Add a nameplate sprite: player name + a small BOT tag.
- Hide nameplates beyond ~300 units to keep the scene clean.
- Reuse chevrons/radar for contacts; increase online radar range to the arena size (900) so enemies can be found.
- Bots should be visually identifiable (tag + tint), but not so different that they look like a separate faction.

### 6.4 Freeze shop

- Reuse the Starship Dock card layout and styles.
- Header: `ROUND 7 · REFIT WINDOW · 0:23`.
- Show wallet, five upgrade cards, current rank, next price.
- Purchases go to the server (`buy`); the server validates wallet, rank and price and returns the updated `shop` state.
- No "LAUNCH" button; the countdown starts the round automatically.
- Disable input on the canvas while the shop is open; enable pointer/touch normally.

### 6.5 HUD changes

- Top centre: phase + timer (`FREEZE 0:23`, `SHIPS LEFT 4`, `SUDDEN DEATH 1:40`).
- Top left: alive count, round number.
- Wallet next to score.
- Hull: segmented bar (100 points) with the existing damage FX bands driven by ratio.
- Kill feed: last 5 events, 5s expiry.
- `[TAB] SCORES` hint; a touch button on coarse pointers.
- Spectating: `SPECTATING NOVA · [A/D] SWITCH`.

---

## 7. Economy and upgrades

### 7.1 Decided model: both persist

- **Wallet persists** across rounds and reconnects, keyed by the client token.
- **Upgrades persist too** (the user's choice). Ranks stay capped, so a regular's build eventually maxes out rather than growing without bound.
- Start each new profile at `startingCredits` (250). Cap the wallet at 5,000.
- This makes progression meaningful, but it does favour regulars. Mitigations: a leader bounty on the current #1, optional catch-up credits for the lowest wallet, max-rank caps, and eventually seasonal resets. The first tuning pass should watch new-player retention vs. veteran win rate.
- Bots get a budget comparable to the lobby so a solo round is not a free win.

### 7.2 Rewards

| Event | Credits | Score |
|---|---|---|
| Kill | 150 (+100 if victim is #1) | 100 |
| Assist (last 2 damagers within 6s) | 50 | 30 |
| Damage dealt | — | 0.05/point |
| Survival | — | 1/s |

Optional catch-up: players below the lobby's median wallet get +20% kill rewards. This is a tuning lever, not a requirement.

### 7.3 Shop (five items)

Reuse `R.dock` prices/steps and `dockPrice`, but drop `repair` and `rockets` (everyone spawns at full hull and full missile load). Because online health is numeric, map the max-hull rank to **+20 hull** instead of the offline "+1 heart":

| Item | Effect per rank | Max |
|---|---|---|
| Engine tune | +6% speed / boost | 5 |
| Gun damage | +15% laser damage | 5 |
| Gun recharge | +12% fire rate + energy regen | 5 |
| Missile bays | +1 max missile | 4 |
| Max hull | +20 hull | 4 |

Prices start at 200–320 and step up. With 250 starting credits and ~150 per kill, a normal round funds one or two upgrades next round; a strong round funds three or four. Tune from logs.

### 7.4 Server authority

The client may render affordability, but the server owns:

- wallet balance,
- upgrade ranks,
- item price for the current rank,
- whether the phase is FREEZE,
- whether the player is alive.

Reject purchases during LIVE, after death, with insufficient funds, or at max rank. Never trust a client-supplied price.

### 7.5 Persistence

- `server/store.js` maps a SHA-256 hash of the token to its profile: wallet, upgrades, wins, best/total score, kills, deaths, assists, damage, rounds.
- Debounced atomic write (`tmp` + rename, mode `0600`) to `STORE_PATH`; default `server/data/void-lance.json`, production `/var/lib/void-lance/void-lance.json`.
- All-time top 10 is computed from profiles and shown on the final board; `/leaderboard` returns the top 20.
- On server restart, wallets/upgrades/all-time stats are restored by token; an unknown token starts at 250.

---

## 8. Bots

### 8.1 Fill policy

- `botFill` = 8 total ships by default.
- At FREEZE start: `botCount = clamp(botFill - humans, 0, maxPlayers - humans)`.
- So 1 human → 7 bots; 8+ humans → no bots; 12 humans → full.
- Humans joining during LIVE queue for the next round; bots are recomputed at the next freeze.
- If the lobby is empty, no bots are simulated.

### 8.2 Controller

Port `window.__autoplay` to the server:

- Pick a target: nearest, with a preference for low hull and the current leader.
- Compute local direction via inverse quaternion; set virtual yaw/pitch.
- Throttle: close distance when far, slow when in the pocket.
- Fire when aligned; launch a missile when the server lock is complete.
- Avoid the arena boundary; if low hull, disengage briefly.
- Add reaction delay (80–250ms) and aim error per bot so they are beatable and varied.

Bots write the **same input struct** as humans — no special physics path. That keeps parity and makes bot takeover trivial.

### 8.3 Bot economy

- Bots get a budget comparable to the lobby (median human wallet, or `startingCredits + roundIndex × 100`).
- At FREEZE, spend on a weighted build: damage/speed first, hull if fragile, missiles occasionally; keep a small reserve.
- Bots are not meant to be optimal; they are meant to make a solo lobby feel alive.

### 8.4 Takeover

- Human disconnects mid-round → `isBot = true`, AI takes over the same ship, stats and wallet.
- Human reconnects → control returns if the ship is alive; otherwise they spectate.
- Show the BOT tag after takeover so it is honest.

### 8.5 Edge cases

- Two bots left: force engagement (no permanent retreat) and rely on sudden death if needed.
- Bot stuck outside the boundary: steer inward with priority.
- Bot with no target: patrol toward the arena centre.

---

## 9. Leaderboard and UI

### 9.1 TAB board

- **Hold TAB** to show; release to hide.
- `keydown` calls `preventDefault()` so the browser does not move focus; `keyup`, `blur` and `visibilitychange` hide it.
- Never intercept TAB while a text input (name field) is focused.
- Touch: a persistent small "SCORES" button that toggles the same overlay.

Columns: `# · PILOT · KILLS · SCORE · DAMAGE · STATUS · PING`  
Status: `ALIVE`, `DEAD`, `BOT` tag. Sort by score desc, then kills. The local player is highlighted.

Data comes from the snapshot roster (small at 12 players), so holding TAB needs no extra round trip. Update while visible at ~5 Hz to avoid DOM churn.

### 9.2 Round-over screen

- Winner name and hull remaining.
- "FINAL 3" mini-table.
- "NEXT ROUND IN 0:08".
- All-time top 10 (optional tab).
- Dead players see the same screen; no separate flow.

### 9.3 Freeze overlay

- Reuses the dock visual language.
- Countdown, wallet, five cards.
- Purchases confirm with the existing blip/click sounds.
- If the player joins mid-freeze, open the shop with the remaining time.

### 9.4 Kill feed and banners

- "NOVA destroyed VEX" with a small ship icon.
- "SHIPS LEFT 3", "FINAL TWO", "SUDDEN DEATH".
- Keep announcements short; the game already has a banner system (`showBanner`).

---

## 10. Server runtime

### 10.1 Files

```
server/
  package.json          ws, three@0.187.0 (pinned)
  index.js              http, ws upgrade, static (dev), /healthz
  room.js               phase machine, players, timers, results
  sim.js                authoritative tick
  bots.js               controllers, purchases, takeover
  protocol.js           message validation / serialization
  store.js              wallet + all-time leaderboard
  config.js             reads ../game.json rules.online + env overrides
  build.js              builds server/public from ../dist/index.html
  public/               generated online shell + client scripts
  test/                 node --test suites + headless clients
shared/
  flight.js             UMD flight model shared by browser and Node
```

### 10.2 Dependencies

- `ws` — WebSocket server.
- `three@0.187.0` — math only on the server; pinned to the client's inlined version so quaternion behaviour matches.
- No framework, no bundler, no database required for v1.
- `node --test` for tests; `node:sqlite` only if persistence grows.

### 10.3 Config

- Gameplay values live in `game.json` under `rules.online` (source of truth for client and server).
- Ops values via env: `PORT`, `PUBLIC_ORIGIN`, `MAX_PLAYERS`, `BOT_FILL`, `TICK_RATE`, `LOG_LEVEL`, `STORE_PATH`.
- Protocol version constant; reject mismatched clients with a readable error (avoids silent desync after a deploy).

### 10.4 Static hosting

- Production: Caddy serves `server/public`, proxies `/ws` to Node, handles TLS/WSS automatically.
- Dev: `node index.js` serves static files and WS on `:8080`.
- Path traversal guard; correct MIME types; no directory listing.
- `perMessageDeflate: false` (CPU and latency); Caddy compresses the HTML/JS.

### 10.5 Capacity

One room of 12 at 60 Hz uses a fraction of one core and well under 1 MB/s. A single $5–10/month VPS is enough for launch. A room is an object; multiple rooms later can run in one process or one process per room behind a router.

### 10.6 Operations

- `Dockerfile` (node:22-alpine, non-root, healthcheck) + `docker-compose.yml` with Caddy.
- `systemd` unit as an alternative.
- `/healthz` returns `{ok, phase, players, bots, tickMsP95, round, uptime, version}`.
- Structured logs: one line per round result, one per error, one per connection.
- Daily backup of `data/`.
- Restart policy; clients reconnect automatically.

---

## 11. Build and deployment

### 11.1 Online shell

`dist/index.html` is the studio build: three.js, `window.GAME`, then the game IIFE. Do **not** hand-edit it. A build script:

1. Refuses if `dist/index.html` is older than `game.js` (stale-build guard).
2. Reads the file.
3. Replaces the CSP meta with:

```
default-src 'none';
img-src data: blob:;
media-src data: blob:;
font-src data:;
style-src 'self' 'unsafe-inline';
script-src 'self' 'unsafe-inline';
connect-src 'self' ws: wss:;
form-action 'none'
```

4. Injects, before the game's `<script>`:

```html
<link rel="stylesheet" href="/online/ui.css">
<script src="/shared/flight.js"></script>
<script src="/online/net.js"></script>
<script src="/online/ui.js"></script>
```

5. Writes `server/public/index.html` and copies the client files.

`online/net.js` sets `window.VL_NET = { enabled: true, protocol: 1, ... }` before `game.js` runs. With the studio build, that global is absent and the game stays offline.

### 11.2 Commands

```
node --check game.js                  # always
# rebuild via game_studio_build       # refreshes dist/index.html
cd server && npm ci
npm test
npm run build                         # dist -> server/public
npm start                             # dev server on :8080
docker compose up -d                  # production
```

### 11.3 Deploy shape

- VPS with nginx + Certbot (or Caddy).
- Target hostname: **`starships.yourdev.net`** → VPS. nginx serves `server/public`, proxies `/ws` and `/healthz`, and Certbot issues TLS. See [`DEPLOYMENT.md`](DEPLOYMENT.md); `server/Caddyfile.example` remains an alternative.
- Open 80/443 only; Node listens on localhost.
- Single region to start; choose the region nearest the expected players.
- No secrets beyond an optional session-signing key generated on first boot and persisted.

### 11.4 Preserving the studio build

- `game_studio_build` remains the canonical offline build.
- `game_studio_export` remains the offline shareable file.
- The online build is an additional artifact derived from `dist/index.html`.
- The offline playtest contract (`__gameState`, `__autoplay`, `__renderSlots`) is unchanged when `VL_NET` is absent.

---

## 12. Milestones

| # | Deliverable | Acceptance | Est. |
|---|---|---|---|
| M0 ✅ | Online shell, WS handshake, static serving, `VL_NET` flag, two clients see each other at spawn | Two tabs connect; ships visible; no CSP errors; offline build untouched | done |
| M1 ✅ | Shared flight model, input/snapshot protocol, prediction, remote interpolation, arena + random spawns | At 100ms simulated latency, own ship is responsive and remote ships move smoothly; no drift | done |
| M2 ✅ | Server-authoritative lasers/missiles, hit events, hull, death, spectate, last-alive win, next round | Two players can kill each other; loser spectates; winner banner; round restarts cleanly | done |
| M3 ✅ | Freeze state machine, locked controls, freeze shop, wallet, rewards, server-validated purchases | 15s freeze / ready skip works; buy only with money; upgrades affect the round; wallet and upgrades carry | done |
| M4 ✅ | Bots: fill, fight, buy, takeover, labels | Solo player gets 7 bots; bots kill and get killed; disconnect → bot keeps ship alive | done |
| M5 ✅ | TAB leaderboard, kill feed, HUD, round-over board, reconnect, touch parity | TAB holds/releases correctly; board matches server; reconnect restores control; phone playable | done |
| M6 ✅ | Hardening, deploy configs, logs/metrics, durable persistence, soak | Restart recovers wallets/upgrades; all-time board survives restart; 12-client soak flat; nginx/Certbot/systemd guide | done |

**Total:** roughly 20–31 dev-days, **4–6 weeks** solo full-time. A playable internal slice (two humans, one arena, shooting, spectating) exists after M2, around two weeks in.

These estimates assume the flight/weapon extraction behaves; that refactor is the main schedule risk.

---

## 13. Test plan

### 13.1 Unit / simulation

- `shared/flight.js`: fixed-dt step matches expected yaw/pitch/roll and speed curves.
- Damage, kill credit, assists, bounty, suicide.
- Round transitions: freeze duration, win detection, simultaneous death, draw.
- Shop: price by rank, insufficient funds, max rank, purchase outside freeze.
- Boundary damage/push.
- Bot fill math and takeover.
- Config merge from `game.json`.

### 13.2 Integration (headless)

- Start the server on an ephemeral port; connect 2/8/12 `ws` clients.
- Drive inputs; assert snapshots, hits, kills, round end.
- Reconnect mid-round and after a round ends.
- Malformed/oversized/NaN messages are rejected without crashing.
- `--net-delay=100` option in the test harness to simulate latency and jitter.
- Soak: 12 bot clients for 30 minutes; assert bounded heap and stable tick p95.

### 13.3 Browser

- Two isolated browser contexts (or two devices) on the LAN.
- Verify visuals, freeze overlay, TAB hold, spectate camera, winner screen, touch controls.
- Chrome/Edge may not be installed on this machine (the last commit notes the studio playtest was unavailable); do not make CI depend on `game_studio_playtest`. Use headless clients for logic and a real browser via the browser tool for visual checks.

### 13.4 Load and security

- 16 concurrent connections; measure bandwidth and tick time.
- Input flood (200 msg/s), oversized frames, rapid join/leave, duplicate tokens.
- Verify no player name is injected as HTML.
- Verify clients cannot buy without money, fire during freeze, damage after death, or move faster than stats allow.

### 13.5 Offline regression

- `node --check game.js`.
- Build with `game_studio_build`; run the offline game (playtest tool or browser) and confirm title → playing, no console errors, `__gameState` keys intact, `__autoplay` fights, `__renderSlots` returns all ships.

---

## 14. Risks

| Risk | Impact | Mitigation |
|---|---|---|
| `game.js` monolith entanglement | slow integration, regressions | gate with `ONLINE`; shared flight module; keep the offline path untouched; regression checklist each milestone |
| Netcode feel in 6DOF with projectiles | rubber-banding, shots that miss | prediction + reconciliation from M1; event-driven projectiles; latency harness; optional rewind |
| Economy snowball (persistent wallet) | newcomers feel hopeless | wallet cap, leader bounty, optional catch-up bonus, tune from logs |
| Round stalemate | boring endgame | aggressive bots + optional sudden-death shrink |
| Bot quality | solo lobbies feel dead or unfair | port the proven autopilot; reaction delay/aim error; iterate with round logs |
| Disconnects | broken alive count | immediate bot takeover; reconnect token |
| TAB focus loss | board stuck open | hide on keyup/blur/visibilitychange; never intercept while typing |
| CSP / build drift | blank page or blocked WS | online build script owns the shell; stale-dist guard; CSP test in CI |
| WebSocket head-of-line blocking | snapshot stalls on bad networks | small messages, skip stale snapshots, interpolation; WebTransport later |
| Single server is a SPOF | downtime | systemd/Docker restart, reconnect, persisted wallets; scale later |
| Cheating | unfair rounds | server authority for movement/hits/wallet/shop; input validation; rate limits |
| Phone performance | low fps with 12 ships | reuse existing pools; nameplate LOD; quality setting later |

---

## 15. Config sketch (`game.json`)

Add a block under `rules`; the existing `merge()` already handles nested objects, and `game.json` wins over `DEFAULTS`.

```json
"online": {
  "maxPlayers": 12,
  "botFill": 8,
  "freezeSeconds": 30,
  "roundOverSeconds": 10,
  "arenaRadius": 900,
  "arenaFlatten": 0.45,
  "spawnMinDistance": 240,
  "startingCredits": 250,
  "killReward": 150,
  "assistReward": 50,
  "leaderBounty": 100,
  "walletCap": 5000,
  "keepWallet": true,
  "keepUpgrades": false,
  "suddenDeathAt": 480,
  "suddenDeathSeconds": 120,
  "tickRate": 30,
  "snapshotRate": 15,
  "interpolationMs": 100,
  "radarRange": 900,
  "hull": 100,
  "maxHullStep": 20,
  "laserDamage": 9,
  "missileDamage": 40,
  "energyRegen": 18
}
```

`rules.dock` remains the price/step table for the five shop items. If online needs different prices, add `rules.online.shop` overrides rather than mutating the offline dock.

The client reads the same block through `R.online`, so the countdown, arena and HUD stay in sync with the server. The server still validates every value it accepts from a client.

---

## 16. Decisions (resolved)

1. **Economy persistence** — **both wallet and upgrades persist** across rounds. See §7.1 for the anti-snowball levers.
2. **PvE targets** — **ships only** for v1. No neutral creeps or pickups that pay money; asteroids stay decorative. This keeps the round about the other pilots and gets M2 out sooner.
3. **Stalemate policy** — **yes**: after 8 minutes the arena begins a 120-second sudden-death shrink; if still unresolved at 10 minutes, the highest-score living player wins.
4. **Lobby size** — **confirmed**: fill to 8 ships, cap at 12, label bots honestly. Bots are M4.
5. **Hosting** — target hostname **starships.yourdev.net**; a single small VPS in the players' region is enough for launch.
6. **Freeze** — **15 seconds, with an all-ready skip**. `readySkip` and `freezeSeconds` are already in `rules.online`.

---

## 17. Out of scope for v1

Accounts/passwords, skill-based matchmaking, multiple rooms/regions, chat and emotes, friends/parties, seasons/ranks, cosmetics, voice, replays, spectator tools beyond following a ship, UDP/WebTransport, and asteroid collision/cover.

These are all extensions of the same room/snapshot model; none require rewriting the core.
