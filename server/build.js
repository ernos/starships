'use strict';

/* Build the online shell.
 *
 * The offline studio build (dist/index.html) is the canonical single-player
 * artifact, but the online build deliberately composes from the live sources:
 *   - three.js is lifted from dist/index.html (the exact runtime the game was
 *     tested against), and
 *   - game.js is read from the repo root, so a fresh edit is never served
 *     stale while dist has not been rebuilt.
 * It writes server/public, which is what the Node process serves.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DIST = path.join(ROOT, 'dist', 'index.html');
const PUBLIC = path.join(__dirname, 'public');

function fail(message) {
  console.error('[build] ' + message);
  process.exit(1);
}

function read(file) {
  try { return fs.readFileSync(file, 'utf8'); }
  catch (error) { fail('cannot read ' + path.relative(ROOT, file) + ': ' + error.message); }
}

function copy(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}

function extractThree(html) {
  const start = html.indexOf('<script>');
  if (start < 0) fail('dist/index.html has no <script>');
  const bodyStart = start + '<script>'.length;
  const end = html.indexOf('</script>', bodyStart);
  if (end < 0) fail('dist/index.html has an unterminated first <script>');
  const source = html.slice(bodyStart, end);
  if (source.length < 100000 || source.indexOf('three.js') < 0) {
    fail('the first script in dist/index.html does not look like three.js; rebuild dist first');
  }
  return source;
}

function main() {
  if (!fs.existsSync(DIST)) {
    fail('dist/index.html is missing. Run the studio build once to produce the three.js runtime.');
  }
  const distHtml = read(DIST);
  const threeSource = extractThree(distHtml);
  const gameJson = JSON.parse(read(path.join(ROOT, 'game.json')));

  const game = {
    title: gameJson.title || 'Void Lance',
    rules: gameJson.rules || {},
    slots: { background: { tile: false, custom: false } },
    assets: {}
  };

  // Say it out loud when the public dir held the offline studio build: that
  // build has no net transport, so a pilot who lands on it cannot join a
  // round (and the menu would send them in circles).
  try {
    const previous = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
    if (previous.indexOf('VL_ONLINE_SHELL') < 0) {
      console.log('[build] replacing the offline studio build with the online client');
    }
  } catch (error) {
    /* no previous build — nothing to report */
  }

  fs.rmSync(PUBLIC, { recursive: true, force: true });
  fs.mkdirSync(PUBLIC, { recursive: true });

  const csp = [
    "default-src 'none'",
    "img-src data: blob:",
    "media-src data: blob:",
    "font-src data:",
    "style-src 'self' 'unsafe-inline'",
    "script-src 'self' 'unsafe-inline'",
    "connect-src 'self' ws: wss:",
    "form-action 'none'"
  ].join('; ');

  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<title>${escapeHtml(game.title)} — Online</title>
<style>html,body{margin:0;width:100%;height:100%;height:100dvh;overflow:hidden;background:#000;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;overscroll-behavior:none}canvas{display:block;width:100vw;height:100vh;height:100dvh;touch-action:none;outline:none;-webkit-tap-highlight-color:transparent}</style>
<link rel="stylesheet" href="/online/ui.css">
</head><body><canvas id="game" tabindex="0"></canvas>
<script src="/vendor/three.js"></script>
<script>window.GAME = ${JSON.stringify(game)};</script>
<script>window.VL_ONLINE_SHELL = true;</script>
<script src="/shared/flight.js"></script>
<script src="/online/net.js"></script>
<script src="/online/ui.js"></script>
<script src="/game.js"></script>
</body></html>
`;

  fs.writeFileSync(path.join(PUBLIC, 'index.html'), html);
  console.log('[build]   index.html carries the online-client marker (VL_ONLINE_SHELL)');
  fs.mkdirSync(path.join(PUBLIC, 'vendor'), { recursive: true });
  fs.writeFileSync(path.join(PUBLIC, 'vendor', 'three.js'), threeSource);
  copy(path.join(ROOT, 'game.js'), path.join(PUBLIC, 'game.js'));
  copy(path.join(ROOT, 'shared', 'flight.js'), path.join(PUBLIC, 'shared', 'flight.js'));
  copy(path.join(ROOT, 'online', 'net.js'), path.join(PUBLIC, 'online', 'net.js'));
  copy(path.join(ROOT, 'online', 'ui.js'), path.join(PUBLIC, 'online', 'ui.js'));
  copy(path.join(ROOT, 'online', 'ui.css'), path.join(PUBLIC, 'online', 'ui.css'));

  console.log('[build] wrote ' + path.relative(ROOT, PUBLIC));
  console.log('[build]   index.html, vendor/three.js (' + Math.round(threeSource.length / 1024) + ' KB)');
  console.log('[build]   game.js, shared/flight.js, online/{net,ui}.js, online/ui.css');
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

main();
