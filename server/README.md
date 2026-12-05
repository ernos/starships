# Void Lance — online server

Authoritative single-room server for the online mode. It serves the online
client shell from `public/` and runs the simulation on a fixed 60 Hz tick with
15 Hz snapshots.

## Run locally

```bash
cd server
npm ci
npm run build       # composes public/ from ../game.js, ../shared, ../online, and dist's three.js
npm start           # http://localhost:8080
```

Open two browser windows (or two devices) at the printed URL. The first player
starts a round in FREEZE. Press **Enter** or **READY** to start early; otherwise
the 15-second freeze expires on its own.

## Test

```bash
cd server
npm test            # node --test: flight, room, websocket integration
```

Soak (12 clients, throwaway server + store, no effect on `npm start`):

```bash
node soak.js --clients 12 --seconds 180
SUDDEN_DEATH_AT=20 node soak.js --clients 12 --seconds 70
```

Optional netcode checks:

```bash
NET_DELAY_MS=100 FREEZE_SECONDS=3 ARENA_RADIUS=140 npm start
```

`NET_DELAY_MS` adds one-way delay to inputs and snapshots, which is useful for
watching reconciliation and remote interpolation. It is 0 by default and should
stay 0 in production.

## Environment

| Variable | Meaning |
| --- | --- |
| `PORT` | HTTP/WebSocket port, default `8080` |
| `HOST` | bind address, default `0.0.0.0` |
| `FREEZE_SECONDS` | override the 15s refit window |
| `ARENA_RADIUS` | override the 900-unit arena |
| `SPAWN_MIN_DISTANCE` | override spawn separation |
| `STORE_PATH` | Durable profile file (default `server/data/void-lance.json`) |
| `SUDDEN_DEATH_AT` | Seconds of LIVE before sudden death (default 480, 0 disables) |
| `SUDDEN_DEATH_SECONDS` | Sudden-death deadline after the announcement (default 120) |
| `NET_DELAY_MS` | test-only one-way delay |
| `DEBUG_STATE` | `1` enables `/state`, `/debug/damage` and `/debug/kill` (off by default) |
| `ROUND_OVER_SECONDS` | override the 10s round-over pause |
| `MAX_PLAYERS` / `BOT_FILL` | lobby size and bot fill target |

Gameplay values live in `../game.json` under `rules.online`; the client and the
server both read that block.

## Bot difficulty

Bots fly and shoot through the same input struct a human sends — no separate
physics, no aim assist, no damage bonus. What they do get is a handicap, tuned
from `game.json` → `rules.online`:

| Rule | Default | Meaning |
| --- | --- | --- |
| `botSkill` | `0.4` | Master dial, `0`..`1`. `1` is the sharp original marksman; `0` sprays and trails badly. Each bot's own hand is jittered ±20% around it, so eight bots are not eight identical shooters. |
| `botAimError` | `0.05` | Steering wobble amplitude at skill 1 (fraction of full yaw/pitch). Grows to 4× at skill 0. |
| `botFireCone` | `0.975` | Aim dot a full-skill bot needs before it opens fire (`0.975` ≈ 13° off the nose). At skill 0 the gate loosens to `0.93`: a sloppy bot fires before it is lined up and misses. |
| `botFireRange` | `300` | Longest laser shot in world units at skill 1. Shrinks to 35% at skill 0, so bad hands only commit in knife range. |

As skill drops the bot's internal aim point also picks up two handicaps: a slow
phantom offset of a few degrees (`tan(angle) × range`, so the miss grows with
distance) and a first-order tracking lag (about half a second behind a turning
target at skill 0). The phantom offset is the lever that actually makes bolts
miss — steering wobble alone is cancelled by the tracking term before it ever
reaches the nose.

Bots still fill the lobby, buy refits, fight each other and take over
disconnected ships exactly as before; they just land fewer shots. The rules are
read at server start, so edit `game.json` and restart. `server/test/bots.test.js`
pins the dial's direction: a low hand aims off-target, holds fire at 200 units
where a marksman shoots, but still fires in a close fight.

## Build output

`npm run build` deletes and rewrites `public/`. Do not edit it by hand. The build
reads the live `game.js` from the repo root, so online changes do not have to
wait for a studio build. three.js is extracted from `../dist/index.html` (the
exact runtime the game was tested with); the studio build is still the canonical
single-player artifact.

## Current milestone status

Implemented (M0/M1/M2/M3/M4/M5):

- WebSocket join, reconnect/backoff, `welcome` + snapshots
- server-authoritative arena spawns, 15s freeze with all-ready skip, LIVE phase
- shared flight model used by both sides
- client prediction, input acknowledgement/replay, remote interpolation
- authoritative lasers and homing missiles, energy/fire cadence, lock-on
- hull damage, kill credit, hit/kill events, explosions
- death -> spectator camera following the killer, alive count and winner banner
- last-ship-alive round result, ROUND_OVER countdown, automatic respawn/restart
- freeze refit shop with server-validated purchases: engine, damage, recharge,
  missile bays and max hull
- wallet and upgrades persist across rounds and across reconnects by token;
  kill/assist rewards and a leader bounty
- upgrade effects on speed, laser damage, fire rate/energy regen, hull and
  missile capacity
- bots fill the room to `botFill` (8), buy refits during freeze, fight with the
  same input/authority path, and are labelled BOT on their nameplates
- a live human disconnect hands the ship to a bot; reconnecting with the same
  token resumes the same ship; a room with no humans clears
- nameplates, radar/chevron contacts, online status/vitals overlay
- TAB-hold leaderboard (humans + bots, dead ships included), kill feed,
  round/alive HUD labels and automatic final standings on ROUND_OVER
- optional simulated latency and debug-only `/state`, `/debug/damage`,
  `/debug/kill` routes (`DEBUG_STATE=1`)

- late joiners queue for the next freeze instead of dropping into a live round;
  they watch (and can cycle spectate targets) meanwhile
- sudden death: after `suddenDeathAt` seconds of LIVE (default 240) the arena
  contracts to 55% and damage doubles; a hard deadline ends the round on the
  score leader
- durable profile/all-time store at `STORE_PATH` (default `server/data/void-lance.json`,
  `/var/lib/void-lance/void-lance.json` in the systemd unit)
- public `/leaderboard` endpoint with the all-time top 20

Production deployment is described in `../DEPLOYMENT.md`; the systemd unit sets
`StateDirectory=void-lance` and `STORE_PATH=/var/lib/void-lance/void-lance.json`.
Back up that file.

## Deploy notes

The full VPS guide (nginx `sites-enabled`, Certbot, systemd, firewall, DNS and
Cloudflare notes) is in [`../DEPLOYMENT.md`](../DEPLOYMENT.md). Example files
live in [`../deploy`](../deploy).

The short version: run Node on `127.0.0.1:8080`, serve `server/public` from
nginx, proxy `/ws` with `Upgrade`/`Connection` headers and a long read timeout,
then issue TLS with `certbot --nginx -d starships.yourdev.net`. Keep the Node
port firewalled and `DEBUG_STATE=0`.
