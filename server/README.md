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
| `NET_DELAY_MS` | test-only one-way delay |
| `DEBUG_STATE` | `1` enables `/state`, `/debug/damage` and `/debug/kill` (off by default) |
| `ROUND_OVER_SECONDS` | override the 10s round-over pause |
| `MAX_PLAYERS` / `BOT_FILL` | lobby size and bot fill target |

Gameplay values live in `../game.json` under `rules.online`; the client and the
server both read that block.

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
