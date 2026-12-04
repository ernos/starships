/* Void Lance online status overlay. Kept separate from game.js so the offline
 * studio build never loads it. It only reads window.VL_NET and renders text. */
(function () {
  'use strict';

  var NET = window.VL_NET;
  if (!NET) return;

  var root = document.createElement('div');
  root.id = 'vl-online';
  root.innerHTML =
    '<div class="vl-online-status"><span id="vl-online-phase">CONNECTING</span>' +
    '<span id="vl-online-timer"></span><span id="vl-online-vitals"></span></div>' +
    '<div class="vl-online-center" id="vl-online-center">CONNECTING TO THE SECTOR…</div>' +
    '<div class="vl-online-ready" id="vl-online-ready">' +
    '<button type="button" id="vl-online-ready-btn">READY</button>' +
    '<span id="vl-online-ready-count"></span></div>';
  document.body.appendChild(root);

  var phaseEl = document.getElementById('vl-online-phase');
  var timerEl = document.getElementById('vl-online-timer');
  var vitalsEl = document.getElementById('vl-online-vitals');
  var centerEl = document.getElementById('vl-online-center');
  var readyWrap = document.getElementById('vl-online-ready');
  var readyBtn = document.getElementById('vl-online-ready-btn');
  var readyCountEl = document.getElementById('vl-online-ready-count');

  var lastPhase = '';
  var lastTimer = '';
  var lastVitals = '';
  var lastCenter = '';
  var lastReady = '';
  var lastReadyLabel = '';
  var lastReadyCount = '';
  var lastStatus = '';

  readyBtn.addEventListener('pointerdown', function (event) {
    event.preventDefault();
    event.stopPropagation();
    NET.ready();
  });

  function setText(el, value, key) {
    if (el.__k === value) return;
    el.__k = value;
    el.textContent = value;
  }

  function fmtTime(seconds) {
    var s = Math.max(0, Math.ceil(seconds));
    var m = Math.floor(s / 60);
    var r = s % 60;
    return m + ':' + (r < 10 ? '0' : '') + r;
  }

  function tick() {
    var status = NET.status;
    var connected = status === 'ready';
    var phase = NET.phase;
    var now = Date.now() + NET.serverOffset;
    var left = NET.endsAt ? (NET.endsAt - now) / 1000 : 0;

    var phaseText = '';
    var timerText = '';
    var vitalsText = '';
    var centerText = '';
    var showReady = false;

    if (!connected) {
      phaseText = status === 'error' ? 'ONLINE ERROR' : 'CONNECTING';
      centerText = status === 'error'
        ? (NET.statusDetail || 'CONNECTION FAILED')
        : (status === 'joining' ? 'JOINING THE SECTOR…' : 'CONNECTING TO THE SECTOR…');
    } else if (phase === 'freeze') {
      phaseText = 'ROUND ' + NET.round + ' · FREEZE';
      timerText = fmtTime(left);
      showReady = true;
      if (NET.readyIds && NET.readyIds.indexOf(NET.id) >= 0) {
        centerText = 'READY — WAITING FOR THE OTHER PILOTS';
      } else {
        centerText = 'REFIT WINDOW · ENTER OR TAP READY';
      }
    } else if (phase === 'live') {
      phaseText = 'ROUND ' + NET.round + ' · LIVE';
      timerText = NET.alive ? NET.alive + ' SHIP' + (NET.alive === 1 ? '' : 'S') : '';
      if (NET.you && NET.you.alive === false) {
        centerText = 'SPECTATING ' + (NET.spectateName || 'THE SURVIVORS');
      } else {
        centerText = '';
      }
    } else if (phase === 'round_over') {
      phaseText = 'ROUND ' + NET.round + ' · OVER';
      timerText = 'NEXT ' + fmtTime(left);
      if (NET.draw) centerText = 'DRAW — NO SURVIVOR';
      else centerText = 'WINNER: ' + (NET.winnerName || 'UNKNOWN');
    } else {
      phaseText = 'ONLINE';
      centerText = 'WAITING FOR THE NEXT ROUND…';
    }

    if (connected) {
      var you = NET.you;
      if (you) {
        var hull = Math.max(0, Math.round(typeof you.hull === 'number' ? you.hull : 0));
        var en = Math.max(0, Math.round(typeof you.energy === 'number' ? you.energy : 0));
        vitalsText = 'HULL ' + hull + ' · EN ' + en + ' · MSL ' + (you.missiles || 0);
      }
    }

    if (phaseText !== lastPhase) { lastPhase = phaseText; setText(phaseEl, phaseText); }
    if (timerText !== lastTimer) { lastTimer = timerText; setText(timerEl, timerText); }
    if (vitalsText !== lastVitals) { lastVitals = vitalsText; setText(vitalsEl, vitalsText); }
    if (centerText !== lastCenter) {
      lastCenter = centerText;
      centerEl.textContent = centerText;
      centerEl.style.opacity = centerText ? '1' : '0';
    }
    if (showReady !== (lastReady === '1')) {
      lastReady = showReady ? '1' : '0';
      readyWrap.style.opacity = showReady ? '1' : '0';
      readyWrap.style.visibility = showReady ? 'visible' : 'hidden';
      readyWrap.style.pointerEvents = showReady ? 'auto' : 'none';
    }
    if (showReady) {
      var mine = NET.readyIds && NET.readyIds.indexOf(NET.id) >= 0;
      var label = mine ? 'READY ✓' : 'READY';
      if (label !== lastReadyLabel) {
        lastReadyLabel = label;
        readyBtn.textContent = label;
        readyBtn.disabled = mine;
      }
      var count = 'READY ' + (NET.readyIds ? NET.readyIds.length : 0) + '/' + Math.max(1, NET.alive || 1);
      if (count !== lastReadyCount) {
        lastReadyCount = count;
        readyCountEl.textContent = count;
      }
    }
    if (status !== lastStatus) {
      lastStatus = status;
      root.className = status === 'error' ? 'error' : (status === 'ready' ? 'online' : 'waiting');
    }

    window.requestAnimationFrame(tick);
  }

  window.requestAnimationFrame(tick);
})();
