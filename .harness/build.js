// Replicates the dsh-game-studio single-file build for headless verification.
var fs = require('fs');
var path = process.argv[2] || '/home/peb/projects/void-lance/game.js';
var out = process.argv[3] || '/home/peb/projects/void-lance/.harness/harness.html';

var dist = fs.readFileSync('/home/peb/projects/void-lance/dist/index.html', 'utf8');

var headEnd = dist.indexOf('<script>/* three.js');
var head = dist.slice(0, headEnd);

var threeStart = dist.indexOf('<script>/* three.js');
var threeScriptTagEnd = dist.indexOf('</script>', threeStart);
var threeScript = dist.slice(threeStart, threeScriptTagEnd + '</script>'.length);

var gameSetupStart = dist.indexOf('<script>window.addEventListener("keydown"');
var gameSetupEnd = dist.indexOf('</script>', gameSetupStart);
var gameSetup = dist.slice(gameSetupStart, gameSetupEnd + '</script>'.length);

var gameJs = fs.readFileSync(path, 'utf8');

var html = head + threeScript + '\n' + gameSetup + '\n<script>\n' + gameJs + '\n</script>\n</body></html>';
fs.writeFileSync(out, html);
console.log('wrote', out, html.length, 'bytes; game.js from', path);

// Optional auto-start: dispatch a synthetic keydown ~1.5s in so the title card
// is skipped under --virtual-time-budget (any unhandled key starts at >450ms).
if (process.argv[4] === 'start') {
  var html2 = fs.readFileSync(out, 'utf8');
  html2 = html2.replace('</body></html>',
    '<script>setTimeout(function(){window.dispatchEvent(new KeyboardEvent("keydown",{code:"KeyJ"}));},1500);</script>\n</body></html>');
  fs.writeFileSync(out, html2);
  console.log('auto-start injected');
}
