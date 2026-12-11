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
    '<span id="vl-online-timer"></span><span id="vl-online-vitals"></span>' +
    '<button type="button" class="vl-pilot-btn" id="vl-pilot-btn" title="Change your callsign">PILOT</button></div>' +
    '<div class="vl-online-shop" id="vl-online-shop">' +
    '<div class="vl-shop-head"><span>REFIT WINDOW</span><b id="vl-shop-wallet">$0</b></div>' +
    '<div class="vl-shop-items" id="vl-shop-items"></div>' +
    '<div class="vl-shop-error" id="vl-shop-error"></div>' +
    '<div class="vl-shop-foot"><button type="button" id="vl-shop-ready">READY</button>' +
    '<span>ENTER to launch</span></div></div>' +
    '<div class="vl-online-feed" id="vl-online-feed"></div>' +
    '<button type="button" class="vl-scores-btn" id="vl-scores-btn">SCORES <kbd>TAB</kbd></button>' +
    '<div class="vl-online-board" id="vl-online-board">' +
    '<div class="vl-board-head"><span id="vl-board-title">LEADERBOARD</span>' +
    '<b id="vl-board-sub">ROUND 1</b></div>' +
    '<div class="vl-board-rows" id="vl-board-rows"></div></div>' +
    '<div class="vl-online-center" id="vl-online-center">CONNECTING TO THE SECTOR…</div>' +
    '<div class="vl-online-ready" id="vl-online-ready">' +
    '<button type="button" id="vl-online-ready-btn">READY</button>' +
    '<span id="vl-online-ready-count"></span></div>';
  document.body.appendChild(root);

  var phaseEl = document.getElementById('vl-online-phase');
  var timerEl = document.getElementById('vl-online-timer');
  var vitalsEl = document.getElementById('vl-online-vitals');
  var shopWrap = document.getElementById('vl-online-shop');
  var shopWalletEl = document.getElementById('vl-shop-wallet');
  var shopItemsEl = document.getElementById('vl-shop-items');
  var shopErrorEl = document.getElementById('vl-shop-error');
  var shopReadyBtn = document.getElementById('vl-shop-ready');
  var centerEl = document.getElementById('vl-online-center');
  var readyWrap = document.getElementById('vl-online-ready');
  var readyBtn = document.getElementById('vl-online-ready-btn');
  var readyCountEl = document.getElementById('vl-online-ready-count');
  var feedEl = document.getElementById('vl-online-feed');
  var pilotBtn = document.getElementById('vl-pilot-btn');
  var scoresBtn = document.getElementById('vl-scores-btn');
  var boardEl = document.getElementById('vl-online-board');
  var boardTitleEl = document.getElementById('vl-board-title');
  var boardSubEl = document.getElementById('vl-board-sub');
  var boardRowsEl = document.getElementById('vl-board-rows');

  var lastPhase = '';
  var lastTimer = '';
  var lastVitals = '';
  var lastCenter = '';
  var lastShopSig = '';
  var lastShopVisible = false;
  var lastReady = '';
  var lastReadyLabel = '';
  var lastReadyCount = '';
  var lastStatus = '';
  var boardHeld = false;
  var boardPinned = false;
  var boardVisible = false;
  var lastBoardSig = '';
  var lastBoardPhase = '';

  readyBtn.addEventListener('pointerdown', function (event) {
    event.preventDefault();
    event.stopPropagation();
    NET.ready();
  });

  /* The pilot's own callsign: clicking it opens the settings panel, where the
   * name can be changed. The rename is broadcast to the whole room. */
  if (pilotBtn) {
    pilotBtn.addEventListener('click', function (event) {
      event.preventDefault();
      event.stopPropagation();
      if (window.__vl && window.__vl.openSettings) window.__vl.openSettings();
    });
    pilotBtn.addEventListener('pointerdown', function (event) {
      event.stopPropagation();
    });
  }

  shopReadyBtn.addEventListener('click', function (event) {
    event.preventDefault();
    event.stopPropagation();
    NET.ready();
  });

  shopItemsEl.addEventListener('click', function (event) {
    var node = event.target;
    while (node && node !== shopItemsEl) {
      if (node.getAttribute && node.getAttribute('data-buy')) {
        event.preventDefault();
        event.stopPropagation();
        NET.buy(node.getAttribute('data-buy'));
        return;
      }
      node = node.parentNode;
    }
  });

  function setText(el, value, key) {
    if (el.__k === value) return;
    el.__k = value;
    el.textContent = value;
  }

  function shopSignature(shop, error) {
    if (!shop) return '';
    var parts = [String(shop.wallet), error || ''];
    var items = shop.items || [];
    for (var i = 0; i < items.length; i++) {
      var item = items[i];
      parts.push(item.id + ':' + item.rank + ':' + item.price + ':' + (item.affordable ? 1 : 0) + ':' + (item.maxed ? 1 : 0));
    }
    return parts.join('|');
  }

  function renderShop(shop, error) {
    var sig = shopSignature(shop, error);
    if (sig === lastShopSig) return;
    lastShopSig = sig;
    shopWalletEl.textContent = '$' + (shop && typeof shop.wallet === 'number' ? shop.wallet : 0);
    shopErrorEl.textContent = error || '';
    shopItemsEl.textContent = '';
    var items = shop && shop.items ? shop.items : [];
    for (var i = 0; i < items.length; i++) {
      var item = items[i];
      var row = document.createElement('button');
      row.type = 'button';
      row.className = 'vl-shop-item' + (item.maxed ? ' maxed' : (item.affordable ? '' : ' locked'));
      row.disabled = !!item.maxed || !item.affordable;
      row.setAttribute('data-buy', item.id);

      var head = document.createElement('span');
      head.className = 'vl-shop-line';
      var name = document.createElement('b');
      name.textContent = item.name;
      var rank = document.createElement('em');
      rank.textContent = item.maxed ? 'MAXED' : 'RANK ' + item.rank + '/' + item.max;
      head.appendChild(name);
      head.appendChild(rank);
      row.appendChild(head);

      var desc = document.createElement('span');
      desc.className = 'vl-shop-desc';
      desc.textContent = item.desc;
      row.appendChild(desc);

      var price = document.createElement('span');
      price.className = 'vl-shop-price';
      price.textContent = item.maxed ? 'MAXED' : '$' + item.price;
      row.appendChild(price);

      shopItemsEl.appendChild(row);
    }
  }

  function isTyping(target) {
    if (!target) return false;
    var tag = (target.tagName || '').toUpperCase();
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
  }

  function botTag() {
    var em = document.createElement('em');
    em.className = 'vl-bot-tag';
    em.textContent = 'BOT';
    return em;
  }

  function buildBoard() {
    var phase = NET.phase;
    var final = phase === 'round_over';
    boardTitleEl.textContent = final ? 'FINAL STANDINGS' : 'LEADERBOARD';
    boardSubEl.textContent = 'ROUND ' + NET.round + (final ? ' · COMPLETE' : ' · HOLD TAB');
    boardRowsEl.textContent = '';

    var head = document.createElement('div');
    head.className = 'vl-board-row vl-board-headrow';
    ['#', 'PILOT', 'K', 'SCORE', 'DMG', 'STATUS'].forEach(function (text) {
      var cell = document.createElement('span');
      cell.textContent = text;
      head.appendChild(cell);
    });
    boardRowsEl.appendChild(head);

    var rows = NET.leaderboard || [];
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      var row = document.createElement('div');
      row.className = 'vl-board-row' + (r.id === NET.id ? ' local' : '') +
        (final && r.id === NET.winnerId ? ' winner' : '') +
        (r.alive ? '' : ' down');

      var rank = document.createElement('span');
      rank.className = 'vl-board-rank';
      rank.textContent = String(i + 1);
      row.appendChild(rank);

      var pilot = document.createElement('span');
      pilot.className = 'vl-board-pilot';
      pilot.textContent = r.name;
      if (r.isBot) pilot.appendChild(botTag());
      row.appendChild(pilot);

      var kills = document.createElement('span');
      kills.textContent = String(r.kills || 0);
      row.appendChild(kills);

      var score = document.createElement('span');
      score.className = 'vl-board-score';
      score.textContent = String(r.score || 0);
      row.appendChild(score);

      var damage = document.createElement('span');
      damage.className = 'vl-board-damage';
      damage.textContent = String(r.damage || 0);
      row.appendChild(damage);

      var status = document.createElement('span');
      status.className = r.alive ? 'vl-board-alive' : 'vl-board-dead';
      status.textContent = r.alive ? 'ALIVE' : 'DOWN';
      row.appendChild(status);

      boardRowsEl.appendChild(row);
    }
    if (!rows.length) {
      var empty = document.createElement('div');
      empty.className = 'vl-board-empty';
      empty.textContent = 'WAITING FOR PILOTS…';
      boardRowsEl.appendChild(empty);
    }

    if (final && NET.allTime && NET.allTime.length) {
      var divider = document.createElement('div');
      divider.className = 'vl-board-divider';
      divider.textContent = 'ALL-TIME TOP 10';
      boardRowsEl.appendChild(divider);
      var top = NET.allTime.slice(0, 10);
      for (var a = 0; a < top.length; a++) {
        var at = top[a];
        var arow = document.createElement('div');
        arow.className = 'vl-board-row vl-board-alltime-row';
        var arank = document.createElement('span');
        arank.className = 'vl-board-rank';
        arank.textContent = String(a + 1);
        arow.appendChild(arank);
        var aname = document.createElement('span');
        aname.className = 'vl-board-pilot';
        aname.textContent = at.name;
        arow.appendChild(aname);
        var abest = document.createElement('span');
        abest.className = 'vl-board-score';
        abest.textContent = String(at.bestScore || 0);
        arow.appendChild(abest);
        var awins = document.createElement('span');
        awins.className = 'vl-board-alive';
        awins.textContent = (at.wins || 0) + 'W';
        arow.appendChild(awins);
        boardRowsEl.appendChild(arow);
      }
    }
  }

  function updateBoard() {
    var show = boardHeld || boardPinned || NET.phase === 'round_over';
    if (show !== boardVisible) {
      boardVisible = show;
      boardEl.style.display = show ? 'flex' : 'none';
      boardEl.setAttribute('aria-hidden', show ? 'false' : 'true');
    }
    if (!show) return;
    var sig = NET.leaderboardVersion + '|' + NET.allTimeVersion + '|' + NET.phase + '|' + NET.id + '|' + (NET.winnerId || '');
    if (sig === lastBoardSig) return;
    lastBoardSig = sig;
    buildBoard();
  }

  function pushKill(ev) {
    if (!ev) return;
    var row = document.createElement('div');
    row.className = 'vl-feed-row' +
      (ev.killerId === NET.id ? ' mine' : '') +
      (ev.victimId === NET.id ? ' victim' : '');
    var killer = document.createElement('b');
    killer.textContent = ev.killerName || 'THE VOID';
    if (ev.killerBot) killer.appendChild(botTag());
    var arrow = document.createElement('span');
    arrow.className = 'vl-feed-arrow';
    arrow.textContent = '▸';
    var victim = document.createElement('b');
    victim.textContent = ev.victimName || 'UNKNOWN';
    if (ev.victimBot) victim.appendChild(botTag());
    row.appendChild(killer);
    row.appendChild(arrow);
    row.appendChild(victim);
    feedEl.insertBefore(row, feedEl.firstChild);
    while (feedEl.children.length > 5) feedEl.removeChild(feedEl.lastChild);
    window.setTimeout(function () {
      if (row.parentNode) row.parentNode.removeChild(row);
    }, 6000);
  }

  scoresBtn.addEventListener('click', function (event) {
    event.preventDefault();
    event.stopPropagation();
    boardPinned = !boardPinned;
    updateBoard();
  });
  scoresBtn.addEventListener('pointerdown', function (event) {
    event.stopPropagation();
  });

  window.addEventListener('keydown', function (event) {
    if (event.code !== 'Tab' || NET.status !== 'ready' || isTyping(event.target)) return;
    event.preventDefault();
    boardHeld = true;
    updateBoard();
  }, true);
  window.addEventListener('keyup', function (event) {
    if (event.code !== 'Tab') return;
    boardHeld = false;
    updateBoard();
  }, true);
  window.addEventListener('blur', function () {
    boardHeld = false;
    updateBoard();
  });
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) { boardHeld = false; updateBoard(); }
  });
  window.addEventListener('vl-kill', function (event) {
    pushKill(event.detail);
  });
  window.addEventListener('vl-sudden', function (event) {
    var row = document.createElement('div');
    row.className = 'vl-feed-row vl-feed-sudden';
    row.textContent = 'SUDDEN DEATH · ARENA CLOSING';
    feedEl.insertBefore(row, feedEl.firstChild);
    while (feedEl.children.length > 5) feedEl.removeChild(feedEl.lastChild);
    window.setTimeout(function () {
      if (row.parentNode) row.parentNode.removeChild(row);
    }, 6000);
  });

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
      showReady = !(NET.you && NET.you.queued);
      if (NET.you && NET.you.queued) {
        centerText = 'JOINING ROUND ' + NET.round + ' WHEN IT STARTS';
      } else if (NET.readyIds && NET.readyIds.indexOf(NET.id) >= 0) {
        centerText = 'READY — WAITING FOR THE OTHER PILOTS';
      } else {
        centerText = 'REFIT WINDOW · ENTER OR TAP READY';
      }
    } else if (phase === 'live') {
      var shipText = NET.alive ? NET.alive + ' SHIP' + (NET.alive === 1 ? '' : 'S') : '';
      if (NET.sudden) {
        phaseText = 'ROUND ' + NET.round + ' · SUDDEN DEATH';
        timerText = (shipText ? shipText + ' · ' : '') + 'ARENA CLOSING ' + fmtTime(NET.suddenLeft || 0);
      } else {
        phaseText = 'ROUND ' + NET.round + ' · LIVE';
        timerText = shipText;
      }
      if (NET.you && NET.you.queued) {
        centerText = 'QUEUED FOR NEXT ROUND · WATCHING ' + (NET.spectateName || 'THE FIGHT');
      } else if (NET.you && NET.you.alive === false) {
        var spectateLabel = 'SPECTATING ' + (NET.spectateName || 'THE SURVIVORS');
        if (NET.spectateCount > 1) spectateLabel += ' · ←/→ CYCLE';
        centerText = spectateLabel;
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
    if (pilotBtn) setText(pilotBtn, (NET.name || 'PILOT').toUpperCase());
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
      var count = 'READY ' + (NET.readyIds ? NET.readyIds.length : 0) + '/' + Math.max(1, NET.humans || NET.alive || 1);
      if (count !== lastReadyCount) {
        lastReadyCount = count;
        readyCountEl.textContent = count;
      }
    }
    var shopVisible = connected && phase === 'freeze' && !!NET.shop;
    if (shopVisible !== lastShopVisible) {
      lastShopVisible = shopVisible;
      shopWrap.style.display = shopVisible ? 'block' : 'none';
    }
    if (shopVisible) {
      renderShop(NET.shop, NET.shopError);
      var shopMine = NET.readyIds && NET.readyIds.indexOf(NET.id) >= 0;
      var shopReadyLabel = shopMine ? 'READY ✓' : 'READY';
      if (shopReadyBtn.__label !== shopReadyLabel) {
        shopReadyBtn.__label = shopReadyLabel;
        shopReadyBtn.textContent = shopReadyLabel;
        shopReadyBtn.disabled = shopMine;
      }
    }

    if (phase !== lastBoardPhase) {
      if (phase === 'freeze') boardPinned = false;
      lastBoardPhase = phase;
    }
    updateBoard();

    if (status !== lastStatus) {
      lastStatus = status;
      root.className = status === 'error' ? 'error' : (status === 'ready' ? 'online' : 'waiting');
    }
    var suddenClass = NET.sudden && phase === 'live' ? ' sudden' : '';
    if (root.__sudden !== suddenClass) {
      root.__sudden = suddenClass;
      root.classList.toggle('sudden', !!suddenClass);
    }

    window.requestAnimationFrame(tick);
  }

  window.requestAnimationFrame(tick);
})();
