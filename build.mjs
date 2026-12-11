#!/usr/bin/env node
/* Standalone builder for Void Lance — no DSH Harness, no game-studio plugin.
 *
 * This is a faithful re-implementation of the build that
 * @zseven-w/dsh-game-studio performs (plugins/game-studio/scripts/mcp-server.mjs,
 * src/build.ts: renderHtml + buildProject). It produces a byte-identical
 * dist/index.html, so the studio build and this script are interchangeable.
 *
 *   node build.mjs                 # build dist/index.html (+ export/void-lance.html)
 *   node build.mjs --out out.html  # build somewhere else
 *   node build.mjs --three path.js # point at a specific three.js build
 *   node build.mjs --check         # verify the build matches the committed one
 *   node build.mjs --serve 8080    # build, then serve ./dist over HTTP (for phones)
 *
 * Requirements: Node.js 18+ and one copy of three.js (see --three below).
 * The game itself has no other dependency: no bundler, no npm install.
 */

import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, writeFile, mkdir, copyFile, stat } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/* ---------------------------------------------------------------- constants */
/* Kept byte-for-byte identical to the plugin so the output matches. */

const CSP = [
  "default-src 'none'",
  "img-src data: blob:",
  "media-src data: blob:",
  "font-src data:",
  "style-src 'unsafe-inline'",
  "script-src 'unsafe-inline'",
  "connect-src 'none'",
  "form-action 'none'"
].join('; ');

const STYLE = 'html,body{margin:0;width:100%;height:100%;height:100dvh;overflow:hidden;background:#000;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;overscroll-behavior:none}canvas{display:block;width:100vw;height:100vh;height:100dvh;touch-action:none;outline:none;-webkit-tap-highlight-color:transparent}';

const MAX_ARTIFACT_BYTES = 24 * 1024 * 1024;

/* ------------------------------------------------------------------- helpers */

function fail(message) {
  console.error('[build] ' + message);
  process.exit(1);
}

function inlineSafe(text) {
  return text.replace(/<\/(script)/giu, '<\\/$1').replace(/<!--/gu, '<\\!--');
}

function escapeHtml(text) {
  return text.replace(/[&<>"]/gu, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]
  ));
}

function mimeOf(path) {
  const lower = path.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  fail('Unsupported asset type: ' + path + ' (use png, jpg, webp or svg)');
}

function slugify(text) {
  return text.normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/gu, '').toLowerCase() || 'game';
}

/* Extract the first <script>…</script> payload from a built HTML file. The
 * studio build always inlines the runtime first, so this recovers three.js
 * from a previous build without needing the plugin installed. */
function extractFirstScript(html) {
  const start = html.indexOf('<script>');
  if (start < 0) return null;
  const bodyStart = start + '<script>'.length;
  const end = html.indexOf('</script>', bodyStart);
  if (end < 0) return null;
  return html.slice(bodyStart, end);
}

/* ------------------------------------------------------------- three.js input */

async function resolveRuntime(dir, explicit) {
  const candidates = [];
  if (explicit) candidates.push(explicit);
  candidates.push(join(dir, 'vendor', 'three.js'));
  candidates.push(join(dir, 'node_modules', 'three', 'build', 'three.min.js'));

  for (const path of candidates) {
    if (existsSync(path)) {
      return { source: path, code: await readFile(path, 'utf8') };
    }
  }

  // Fall back to the runtime embedded in the previous build.
  const previous = join(dir, 'dist', 'index.html');
  if (existsSync(previous)) {
    const code = extractFirstScript(await readFile(previous, 'utf8'));
    if (code) return { source: previous + ' (runtime extracted from the previous build)', code };
  }

  fail(
    'Could not find three.js.\n' +
    '  Pass it explicitly:  node build.mjs --three /path/to/three.js\n' +
    '  Or drop a copy at:     ' + join(dir, 'vendor', 'three.js') + '\n' +
    '  (three.js r150+ builds are ~600 KB minified.)'
  );
}

/* ------------------------------------------------------------------ the build */

async function loadManifest(dir) {
  const path = join(dir, 'game.json');
  if (!existsSync(path)) fail('game.json is missing in ' + dir);
  const manifest = JSON.parse(await readFile(path, 'utf8'));
  if (manifest === null || typeof manifest !== 'object' || manifest.schema !== 1 || typeof manifest.slots !== 'object') {
    fail('game.json is not a game-studio manifest (schema 1)');
  }
  for (const [slot, spec] of Object.entries(manifest.slots)) {
    if (typeof spec?.file !== 'string' || spec.file.includes('..')) {
      fail('Slot "' + slot + '" has an invalid file path');
    }
  }
  manifest.rules ??= {};
  return manifest;
}

async function loadLedger(dir) {
  const path = join(dir, 'assets', 'ASSETS.json');
  if (!existsSync(path)) return { schema: 1, assets: {} };
  return JSON.parse(await readFile(path, 'utf8'));
}

async function renderHtml(dir, manifest, runtimeCode) {
  const assets = {};
  for (const [slot, spec] of Object.entries(manifest.slots)) {
    const path = join(dir, spec.file);
    if (!existsSync(path)) fail('Asset for slot "' + slot + '" is missing: ' + spec.file);
    const bytes = await readFile(path);
    assets[slot] = 'data:' + mimeOf(spec.file) + ';base64,' + bytes.toString('base64');
  }

  const codePath = join(dir, 'game.js');
  if (!existsSync(codePath)) fail('game.js is missing in ' + dir);
  const code = await readFile(codePath, 'utf8');

  let ledger = { assets: {} };
  try {
    ledger = await loadLedger(dir);
  } catch {
    ledger = { assets: {} };
  }

  const game = {
    title: manifest.title,
    rules: manifest.rules,
    slots: Object.fromEntries(Object.entries(manifest.slots).map(([slot, spec]) => [slot, {
      tile: spec.tile === true,
      custom: ledger?.assets[slot] !== undefined && ledger.assets[slot].source !== 'template'
    }])),
    assets
  };

  return [
    '<!doctype html>',
    '<html lang="en"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover">',
    '<meta http-equiv="Content-Security-Policy" content="' + CSP + '">',
    '<title>' + escapeHtml(manifest.title) + '</title>',
    '<style>' + STYLE + '</style></head><body><canvas id="game" tabindex="0"></canvas>',
    '<script>' + inlineSafe(runtimeCode) + '</script>',
    '<script>window.addEventListener("keydown",function(e){if(e.key==="Escape")try{parent.postMessage({type:"dsh-wall-escape"},"*")}catch(_){}});window.GAME=' + inlineSafe(JSON.stringify(game)) + ';</script>',
    '<script>' + inlineSafe(code) + '</script>',
    '</body></html>',
    ''
  ].join('\n');
}

/* ------------------------------------------------------------------- CLI glue */

function parseArgs(argv) {
  const args = { dir: process.cwd(), out: null, three: null, check: false, serve: null, export: true };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dir') args.dir = resolve(argv[++i]);
    else if (arg === '--out') args.out = resolve(argv[++i]);
    else if (arg === '--three') args.three = resolve(argv[++i]);
    else if (arg === '--check') args.check = true;
    else if (arg === '--serve') args.serve = Number(argv[++i] ?? 8080);
    else if (arg === '--no-export') args.export = false;
    else if (arg === '--help' || arg === '-h') args.help = true;
    else fail('Unknown argument: ' + arg);
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    const self = readFileSync(fileURLToPath(import.meta.url), 'utf8');
    console.log(self.split('\n').slice(1, 20).join('\n').replace(/^ \* ?/gm, ''));
    return;
  }

  const dir = args.dir;
  const manifest = await loadManifest(dir);
  const runtime = await resolveRuntime(dir, args.three);

  const html = await renderHtml(dir, manifest, runtime.code);
  const bytes = Buffer.byteLength(html);
  if (bytes > MAX_ARTIFACT_BYTES) {
    fail('Build is ' + (bytes / 1048576).toFixed(1) + ' MB; the limit is ' + (MAX_ARTIFACT_BYTES / 1048576) + ' MB.');
  }
  const buildId = createHash('sha256').update(html).digest('hex').slice(0, 12);

  const outPath = args.out ?? join(dir, 'dist', 'index.html');

  if (args.check) {
    if (!existsSync(outPath)) fail('Nothing to compare against: ' + outPath + ' does not exist');
    const current = await readFile(outPath, 'utf8');
    if (current === html) {
      console.log('[build] OK — ' + outPath + ' is up to date (buildId ' + buildId + ')');
    } else {
      console.log('[build] DRIFT — ' + outPath + ' differs from a fresh build');
      console.log('        on disk: ' + createHash('sha256').update(current).digest('hex').slice(0, 12));
      console.log('        fresh:   ' + buildId);
      process.exitCode = 1;
    }
    return;
  }

  await mkdir(dirname(outPath), { recursive: true });
  await writeFile(outPath, html);

  let exportPath = null;
  if (args.export && !args.out) {
    exportPath = join(dir, 'export', slugify(manifest.title) + '.html');
    await mkdir(dirname(exportPath), { recursive: true });
    await copyFile(outPath, exportPath);
  }

  console.log('[build] ' + manifest.title);
  console.log('[build] artifact: ' + outPath + ' (' + bytes.toLocaleString('en-US') + ' bytes)');
  if (exportPath) console.log('[build] shareable: ' + exportPath);
  console.log('[build] buildId: ' + buildId);
  console.log('[build] runtime: ' + runtime.source);

  if (args.serve) {
    const root = dirname(outPath);
    const server = createServer(async (req, res) => {
      const name = (req.url || '/').split('?')[0];
      const file = name === '/' ? join(root, 'index.html') : join(root, name.replace(/^\/+/, ''));
      if (!file.startsWith(root) || !existsSync(file)) {
        res.writeHead(404).end('not found');
        return;
      }
      const type = file.endsWith('.html') ? 'text/html; charset=utf-8'
        : file.endsWith('.js') ? 'text/javascript'
        : file.endsWith('.css') ? 'text/css'
        : file.endsWith('.svg') ? 'image/svg+xml'
        : file.endsWith('.png') ? 'image/png'
        : file.endsWith('.json') ? 'application/json'
        : 'application/octet-stream';
      res.writeHead(200, { 'content-type': type });
      createReadStream(file).pipe(res);
    });
    server.listen(args.serve, '0.0.0.0', () => {
      console.log('[build] serving ' + root + ' on http://localhost:' + args.serve +
        ' (LAN: open this host\'s IP on your phone)');
    });
  }
}

main().catch((error) => fail(error && error.stack ? error.stack : String(error)));
