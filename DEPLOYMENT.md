# Deploying Void Lance on a VPS

Target: **`starships.yourdev.net`**, one Node room behind nginx, TLS via
Certbot. Nginx serves the generated static client; Node handles `/ws` and
`/healthz`.

The current online work is on the **`onlineplay`** branch. The remote default
branch (`main`) does not have the online server yet, so clone `onlineplay` or
merge it first. Repository: `https://github.com/ernos/starship-shooter.git`.

> **Persistence:** wallets, upgrade ranks, wins and all-time stats are written
> atomically to `STORE_PATH` (default `/var/lib/void-lance/void-lance.json` in
> the systemd unit). A service restart keeps progression; back up that file.

## 1. DNS

At your DNS provider, create:

| Type | Name | Value |
| --- | --- | --- |
| A | `starships` | your VPS IPv4 |
| AAAA | `starships` | your VPS IPv6 (optional) |

If Cloudflare is proxying the record (orange cloud), set it to **DNS only**
(grey cloud) for the first certificate issuance. Turn the proxy back on after
TLS is working; Cloudflare supports WebSockets.

Check propagation:

```bash
dig +short A starships.yourdev.net
dig +short AAAA starships.yourdev.net
```

## 2. Base packages and firewall

Ubuntu/Debian:

```bash
sudo apt update
sudo apt install -y curl git nginx certbot python3-certbot-nginx ufw

# Node 22 LTS
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
node -v
```

Firewall — allow SSH first so you do not lock yourself out:

```bash
sudo ufw allow OpenSSH
sudo ufw allow 'Nginx Full'
sudo ufw enable
sudo ufw status
```

Do **not** open 8080; the Node process listens on loopback only.

## 3. Service user and checkout

```bash
sudo useradd --system --user-group --create-home --home-dir /opt/void-lance \
  --shell /usr/sbin/nologin voidlance

sudo -u voidlance git clone -b onlineplay \
  https://github.com/ernos/starship-shooter.git /opt/void-lance/app

sudo -u voidlance sh -c '
  cd /opt/void-lance/app/server &&
  npm ci &&
  npm run build
'

# nginx (www-data) must be able to read the generated client.
sudo find /opt/void-lance/app/server/public -type d -exec chmod 755 {} \;
sudo find /opt/void-lance/app/server/public -type f -exec chmod 644 {} \;
```

`server/public/` is generated and git-ignored; `npm run build` creates it from
`game.js`, `shared/`, `online/` and the three.js runtime in `dist/index.html`.
`dist/index.html` is committed, so the VPS does not need the Game Studio tools.

> **The site root must serve `server/public/index.html` — the online client.**
> It is the only build that carries the net transport (`online/net.js`) and a
> CSP that allows the WebSocket. Do **not** copy the studio build
> (`dist/index.html`) over it: that build has `connect-src 'none'` and no
> transport, so a pilot who lands on it cannot join a round and the main
> menu's MULTIPLAYER button has nowhere to send them. `npm run build` always
> rewrites `server/public`, so running it repairs the deployment.

If the repository is private, use a read-only GitHub deploy key instead of an
HTTPS clone:

```bash
sudo -u voidlance ssh-keygen -t ed25519 -C void-lance-deploy
# add /opt/void-lance/.ssh/id_ed25519.pub as a read-only Deploy key on GitHub,
# then clone with git@github.com:ernos/starship-shooter.git
```

## 4. systemd service

Install the unit and environment file from the repo:

```bash
sudo cp /opt/void-lance/app/deploy/systemd/void-lance.service \
  /etc/systemd/system/void-lance.service

sudo cp /opt/void-lance/app/deploy/void-lance.env.example \
  /etc/void-lance.env
sudo chmod 600 /etc/void-lance.env
sudo nano /etc/void-lance.env
```

The important values:

```ini
NODE_ENV=production
HOST=127.0.0.1
PORT=8080
DEBUG_STATE=0
STORE_PATH=/var/lib/void-lance/void-lance.json
```

Start it:

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now void-lance
sudo systemctl status void-lance --no-pager
sudo journalctl -u void-lance -f
```

Confirm it is loopback-only and healthy:

```bash
ss -ltnp | grep 8080          # expect 127.0.0.1:8080
curl -s http://127.0.0.1:8080/healthz
```

Expected JSON includes `"ok":true`, `"players"`, `"humans"`, `"bots"`.

## 5. nginx site

Install the example and enable it:

```bash
sudo cp /opt/void-lance/app/deploy/nginx/starships.yourdev.net.conf \
  /etc/nginx/sites-available/starships.yourdev.net

sudo ln -s /etc/nginx/sites-available/starships.yourdev.net \
  /etc/nginx/sites-enabled/starships.yourdev.net

sudo rm -f /etc/nginx/sites-enabled/default   # optional, avoids a stray default
sudo nginx -t
sudo systemctl reload nginx


# Fixing the permissions of directories so nginx can access them
sudo chmod +x /opt /opt/void-lance /opt/void-lance/app /opt/void-lance/app/server /opt/void-lance/app/server/public
sudo chmod -R o+rX /opt/void-lance/app/server/public
```

The config does three things:

- serves `server/public` statically;
- proxies `/ws` to `127.0.0.1:8080` with `Upgrade`/`Connection` headers and a
  1-hour read timeout;
- proxies `/healthz` to Node.

The `map $http_upgrade $connection_upgrade` block is at the top of the site
file, which is valid because `sites-enabled` is included in nginx's `http`
context.

At this point HTTP should work:

```bash
curl -I http://starships.yourdev.net/
curl -s http://starships.yourdev.net/healthz
```

## 6. Certbot

With DNS pointing at the VPS and port 80 reachable:

```bash
sudo certbot --nginx -d starships.yourdev.net \
  --redirect --agree-tos --no-eff-email -m you@yourdev.net
```

Certbot adds the TLS listener/certificate to the same server block and adds the
HTTP→HTTPS redirect. Verify:

```bash
sudo nginx -t
sudo systemctl reload nginx
sudo certbot certificates
curl -I https://starships.yourdev.net/
curl -s https://starships.yourdev.net/healthz
```

Check that the `/ws` location still contains the `Upgrade` and `Connection`
headers after Certbot's edit:

```bash
sudo nginx -T | grep -n -A 25 'location /ws'
```

### WebSocket check

A successful upgrade returns `HTTP/1.1 101 Switching Protocols`:

```bash
timeout 5 curl -i -N \
  -H "Connection: Upgrade" \
  -H "Upgrade: websocket" \
  -H "Sec-WebSocket-Version: 13" \
  -H "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==" \
  https://starships.yourdev.net/ws || true
```

The server waits for a `join` message and closes after a few seconds; the 101
is what matters. Alternatively:

```bash
npx wscat -c wss://starships.yourdev.net/ws
```

## 7. Play

Open `https://starships.yourdev.net/` in two browser windows. You should get a
15-second freeze, then bots fill the room to 8 total ships. Closing a live tab
hands that ship to a bot; reconnecting with the same browser token resumes it.

## 8. Updating the deployment

```bash
sudo -u voidlance git -C /opt/void-lance/app pull --ff-only
sudo -u voidlance sh -c '
  cd /opt/void-lance/app/server &&
  npm ci &&
  npm run build
'
sudo systemctl restart void-lance
```

The restart drops the current round, but wallets/upgrades/all-time stats are
loaded back from `STORE_PATH`. The client reconnects automatically.

If you change `game.js`, remember `server/public` must be rebuilt on the server.
The online build reads the live `game.js`, so it does not strictly need a fresh
`dist/index.html` for the client, but `dist/index.html` must exist because the
build extracts the three.js runtime from it.

### Verify the deployment

```bash
cd /opt/void-lance/app/server
sudo -u voidlance npm run verify -- https://starships.yourdev.net
```

It checks the three things multiplayer needs and exits non-zero if any of them
is off:

```text
checking https://starships.yourdev.net

  ok  GET /            -> 200 (online client)
  ok  GET /healthz     -> 200 (client: multiplayer)
  ok  WebSocket /ws    -> room answered (welcome)

multiplayer should work.
```

`GET /` must report **online client** — that is the page the menu's
MULTIPLAYER button joins from. `GET /healthz` reports the same thing from the
server's side (`"client":"multiplayer"`), so the operator can see which build
is deployed without opening a browser.

### Soak before you announce the URL

```bash
cd /opt/void-lance/app/server
sudo -u voidlance node soak.js --clients 12 --seconds 180
```

It runs a throwaway server on port 8090 with its own store, so it does not touch
the live room. Expect ~60 Hz, no errors and RSS flat after warm-up.

## 9. Persistent data and backups

The game writes one JSON file atomically (`tmp` + rename), mode `0600`, at:

```text
/var/lib/void-lance/void-lance.json
```

It contains hashed client tokens, names, wallets, upgrade ranks, wins and
all-time stats. `StateDirectory=void-lance` creates the directory with mode
`0700`.

Back it up before upgrades:

```bash
sudo systemctl stop void-lance
sudo cp /var/lib/void-lance/void-lance.json   /var/lib/void-lance/void-lance-$(date +%F).json
sudo systemctl start void-lance
```

Or copy it while running; the atomic rename means a copy is never half-written.

Check it is being written:

```bash
sudo ls -l /var/lib/void-lance/
sudo -u voidlance test -w /var/lib/void-lance/void-lance.json && echo writable
```

If you prefer a different location, set `STORE_PATH` in `/etc/void-lance.env`
and make sure it is writable by `voidlance` under `ProtectSystem=full`.

## 10. Certbot renewal

Ubuntu installs a systemd timer:

```bash
systemctl status certbot.timer
sudo certbot renew --dry-run
```

No manual cron job is needed.

## 11. Optional hardening

After HTTPS and WebSockets are confirmed, add HSTS inside the TLS server block:

```nginx
add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
```

Then:

```bash
sudo nginx -t && sudo systemctl reload nginx
```

Keep the Node process on `127.0.0.1`, keep `DEBUG_STATE=0` in production, and
do not expose `/state`, `/debug/damage` or `/debug/kill`.

## Cloudflare notes

- **DNS only (grey cloud)** during first Certbot issuance is simplest.
- With the proxy on (orange cloud), set SSL/TLS mode to **Full (strict)** and
  leave WebSockets enabled (Cloudflare supports them by default).
- If HTTP-01 validation fails behind the proxy, either temporarily switch to
  DNS-only, or use a DNS challenge:

```bash
sudo apt install -y python3-certbot-dns-cloudflare
sudo certbot certonly --dns-cloudflare \
  --dns-cloudflare-credentials /root/.secrets/cloudflare.ini \
  -d starships.yourdev.net
```

Then keep the existing nginx TLS block pointed at the issued certificate.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| `502 Bad Gateway` | `systemctl status void-lance`; `curl 127.0.0.1:8080/healthz`; `ss -ltnp \| grep 8080` |
| `403` on static files | `namei -l /opt/void-lance/app/server/public/index.html`; directories 755, files 644 |
| WebSocket fails / 400 | `sudo nginx -T`; `/ws` must keep `Upgrade` and `Connection` headers |
| WebSocket drops after ~60s | `proxy_read_timeout 3600s` must be in the `/ws` location |
| Certbot cannot validate | DNS points at this VPS; port 80 open; Cloudflare grey-cloud or DNS challenge |
| `EADDRINUSE` | old Node process: `ss -ltnp \| grep 8080`; stop the duplicate |
| Browser says `ws://` connection refused | page must be HTTPS so `location.protocol` makes it `wss://`; check redirect |
| Wallets/upgrades reset after restart | check `STORE_PATH`, directory ownership/mode, and `journalctl -u void-lance` for store write errors |
| All-time board empty | profiles only enter it after a completed round; check `/leaderboard` and the store file |
| MULTIPLAYER reloads the page forever | the site root serves the offline studio build instead of the online client: run `npm run build` in `server/` on the host, then `npm run verify -- <url>` |
| MULTIPLAYER says "not served from this page" | same cause — that page has no net transport, so it cannot open a link to the sector |
| `/healthz` says `"client":"single-player"` | `server/public/index.html` is the studio build; `npm run build` in `server/` regenerates the online client |
