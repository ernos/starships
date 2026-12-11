/* Void Lance online transport.
 *
 * Loaded before game.js when the online shell is served. It owns the
 * WebSocket, reconnect/backoff, clock estimate and the remote snapshot
 * history. It does not predict the local ship and it does not touch the DOM;
 * game.js reads `window.VL_NET` for the authoritative state and for
 * `sampleRemote()`, and online/ui.js renders the status overlays.
 */
(function () {
  'use strict';

  var THREE = window.THREE;
  var WS_URL = (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws';
  var PROTOCOL = 1;

  function storageGet(key) {
    try { return window.localStorage.getItem(key); } catch (error) { return null; }
  }
  function storageSet(key, value) {
    try { window.localStorage.setItem(key, value); } catch (error) { /* sandboxed */ }
  }
  function storageRemove(key) {
    try { window.localStorage.removeItem(key); } catch (error) { /* sandboxed */ }
  }
  function randomHex(bytes) {
    var out = '';
    if (window.crypto && window.crypto.getRandomValues) {
      var buf = new Uint8Array(bytes);
      window.crypto.getRandomValues(buf);
      for (var i = 0; i < buf.length; i++) out += ('0' + buf[i].toString(16)).slice(-2);
      return out;
    }
    for (var j = 0; j < bytes * 2; j++) out += Math.floor(Math.random() * 16).toString(16);
    return out;
  }

  var token = storageGet('vl-online-token');
  if (!token) {
    token = randomHex(16);
    storageSet('vl-online-token', token);
  }
  var name = storageGet('vl-online-name') || ('Pilot-' + token.slice(0, 4).toUpperCase());

  var NET = window.VL_NET = {
    enabled: true,
    protocol: PROTOCOL,
    status: 'connecting',
    statusDetail: '',
    id: null,
    name: name,
    token: token,
    phase: 'idle',
    round: 0,
    endsAt: 0,
    winnerId: null,
    winnerName: '',
    draw: false,
    alive: 0,
    humans: 0,
    leaderboard: [],
    leaderboardVersion: 0,
    allTime: [],
    allTimeVersion: 0,
    readyIds: [],
    config: null,
    arena: null,
    sudden: false,
    queued: 0,
    suddenLeft: 0,
    arenaRadius: 0,
    you: null,
    youVersion: 0,
    latestSnapAt: 0,
    serverOffset: 0,
    lastError: null,
    shop: null,
    shopError: '',
    sendInput: sendInput,
    buy: sendBuy,
    ready: sendReady,
    leave: leave,
    rejoin: rejoin,
    setName: setName,
    sampleRemote: sampleRemote,
    serverNow: serverNow,
    drainEvents: drainEvents
  };

  var ws = null;
  var reconnectTimer = null;
  var reconnectDelay = 600;
  var manualClose = false;
  var pingTimer = null;
  var offsetSamples = 0;

  // id -> [{ t, pos:[3], quat:[4], speed, name, alive, isBot }]
  var histories = Object.create(null);
  var events = [];
  var leaderboardSig = '';
  var allTimeSig = '';

  // Reused by sampleRemote to keep the render path allocation-light.
  var qA = new THREE.Quaternion();
  var qB = new THREE.Quaternion();

  function connect() {
    clearTimeout(reconnectTimer);
    NET.status = NET.status === 'ready' ? 'reconnecting' : 'connecting';
    NET.statusDetail = '';
    try {
      ws = new WebSocket(WS_URL);
    } catch (error) {
      NET.status = 'error';
      NET.statusDetail = error && error.message || 'WebSocket unavailable';
      scheduleReconnect();
      return;
    }

    ws.onopen = function () {
      reconnectDelay = 600;
      NET.status = 'joining';
      send({ t: 'join', name: storageGet('vl-online-name') || NET.name, token: NET.token, ver: PROTOCOL });
      startPing();
    };

    ws.onmessage = function (event) {
      var msg;
      try { msg = JSON.parse(event.data); } catch (error) { return; }
      handleMessage(msg);
    };

    ws.onclose = function (event) {
      stopPing();
      ws = null;
      if (manualClose) return;
      NET.status = 'reconnecting';
      NET.statusDetail = event && event.code ? 'code ' + event.code : '';
      scheduleReconnect();
    };

    ws.onerror = function () {
      NET.status = 'reconnecting';
    };
  }

  function scheduleReconnect() {
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(connect, reconnectDelay);
    reconnectDelay = Math.min(5000, Math.round(reconnectDelay * 1.6));
  }

  /* The pilot left the sector for the single-player game: close the socket
   * (the server frees the ship on close) and stop reconnecting. */
  function leave() {
    manualClose = true;
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
    stopPing();
    NET.enabled = false;
    NET.status = 'offline';
    NET.statusDetail = '';
    if (ws) {
      try { ws.close(); } catch (error) { /* already gone */ }
      ws = null;
    }
  }

  /* …and back again: the main menu can hand the pilot to the sector later. */
  function rejoin() {
    if (NET.status === 'ready' || NET.status === 'connecting' || NET.status === 'joining') return;
    manualClose = false;
    NET.enabled = true;
    NET.status = 'connecting';
    reconnectDelay = 600;
    connect();
  }

  function startPing() {
    stopPing();
    pingTimer = setInterval(function () {
      if (ws && ws.readyState === 1) send({ t: 'ping', c: Date.now() });
    }, 1000);
  }

  function stopPing() {
    if (pingTimer) clearInterval(pingTimer);
    pingTimer = null;
  }

  function send(msg) {
    if (!ws || ws.readyState !== 1) return false;
    try { ws.send(JSON.stringify(msg)); return true; } catch (error) { return false; }
  }

  function sendInput(seq, input) {
    return send({
      t: 'input',
      seq: seq,
      thrust: input.thrust,
      boost: input.boost,
      pitch: input.pitch,
      yaw: input.yaw,
      roll: input.roll,
      fire: input.fire,
      missile: input.missile
    });
  }

  function sendReady() {
    return send({ t: 'ready' });
  }

  /* Change the pilot name. The name is read from storage at join time, so a
   * name set while the link is already up is sent to the room right away and
   * takes effect for every pilot at once. */
  function setName(value) {
    var text = String(value == null ? '' : value).replace(/[\u0000-\u001f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 16);
    NET.name = text;
    if (text) storageSet('vl-online-name', text);
    else storageRemove('vl-online-name');
    if (ws && ws.readyState === 1) send({ t: 'rename', name: text });
  }

  function sendBuy(item) {
    return send({ t: 'buy', item: item });
  }

  function handleMessage(msg) {
    if (!msg || typeof msg !== 'object') return;

    if (msg.t === 'welcome') {
      if (msg.protocol && msg.protocol !== PROTOCOL) {
        NET.status = 'error';
        NET.statusDetail = 'Protocol mismatch (server ' + msg.protocol + ', client ' + PROTOCOL + ')';
        manualClose = true;
        try { ws.close(); } catch (error) {}
        return;
      }
      NET.id = msg.id;
      if (msg.name) { NET.name = msg.name; storageSet('vl-online-name', NET.name); }
      NET.phase = msg.phase;
      NET.round = msg.round;
      NET.sudden = !!msg.sudden;
      if (typeof msg.queued === 'number') NET.queued = msg.queued;
      if (typeof msg.suddenLeft === 'number') NET.suddenLeft = msg.suddenLeft;
      if (typeof msg.arenaRadius === 'number') NET.arenaRadius = msg.arenaRadius;
      NET.endsAt = msg.endsAt;
      NET.winnerId = msg.winnerId;
      NET.winnerName = msg.winnerName || '';
      NET.draw = !!msg.draw;
      NET.alive = (msg.ships ? msg.ships.length : 0) + 1;
      NET.humans = msg.humans || 1;
      NET.config = msg.config || null;
      NET.arena = msg.arena || null;
      NET.readyIds = msg.ready || [];
      NET.you = msg.you || null;
      NET.shop = msg.shop || null;
      NET.shopError = '';
      setLeaderboard(msg.leaderboard);
      setAllTime(msg.allTime);
      NET.youVersion += 1;
      NET.status = 'ready';
      NET.statusDetail = '';
      NET.latestSnapAt = performance.now();
      NET.serverOffset = (msg.serverTime || Date.now()) - Date.now();
      offsetSamples = 1;
      events.length = 0;
      seedHistories(msg.ships || [], msg.serverTime || Date.now());
      return;
    }

    if (msg.t === 'snap') {
      NET.phase = msg.phase;
      NET.round = msg.round;
      NET.sudden = !!msg.sudden;
      if (typeof msg.queued === 'number') NET.queued = msg.queued;
      if (typeof msg.suddenLeft === 'number') NET.suddenLeft = msg.suddenLeft;
      if (typeof msg.arenaRadius === 'number') NET.arenaRadius = msg.arenaRadius;
      NET.endsAt = msg.endsAt;
      NET.winnerId = msg.winnerId;
      NET.winnerName = msg.winnerName || '';
      NET.draw = !!msg.draw;
      NET.alive = msg.alive;
      NET.humans = msg.humans || NET.humans;
      NET.readyIds = msg.ready || [];
      NET.you = msg.you || null;
      NET.shop = msg.shop || NET.shop;
      if (msg.leaderboard) setLeaderboard(msg.leaderboard);
      if (msg.allTime) setAllTime(msg.allTime);
      NET.youVersion += 1;
      NET.latestSnapAt = performance.now();
      NET.status = 'ready';

      // Smooth the server clock. The snap's `time` is the server time the
      // snapshot was built; using it directly adds one-way delay, so lean on
      // the ping-derived offset after the first samples.
      var sample = (msg.time || Date.now()) - Date.now();
      if (offsetSamples < 5) {
        NET.serverOffset = NET.serverOffset * 0.5 + sample * 0.5;
        offsetSamples += 1;
      } else {
        NET.serverOffset = NET.serverOffset * 0.97 + sample * 0.03;
      }

      updateHistories(msg.ships || [], msg.time || Date.now());
      return;
    }

    if (msg.t === 'phase') {
      NET.phase = msg.phase;
      NET.round = msg.round;
      NET.sudden = !!msg.sudden;
      if (typeof msg.queued === 'number') NET.queued = msg.queued;
      if (typeof msg.suddenLeft === 'number') NET.suddenLeft = msg.suddenLeft;
      if (typeof msg.arenaRadius === 'number') NET.arenaRadius = msg.arenaRadius;
      NET.endsAt = msg.endsAt;
      NET.winnerId = msg.winnerId;
      NET.winnerName = msg.winnerName || '';
      NET.draw = !!msg.draw;
      NET.readyIds = msg.ready || [];
      NET.humans = msg.humans || NET.humans;
      if (msg.leaderboard) setLeaderboard(msg.leaderboard);
      if (msg.allTime) setAllTime(msg.allTime);
      if (msg.serverTime) NET.serverOffset = msg.serverTime - Date.now();
      return;
    }

    if (msg.t === 'rename') {
      // The room confirms a callsign change: the renaming pilot and everybody
      // watching has to show the new name right away.
      if (msg.id === NET.id && msg.name) {
        NET.name = msg.name;
        if (msg.auto) storageRemove('vl-online-name');
        else storageSet('vl-online-name', msg.name);
      }
      if (NET.leaderboard && msg.name) {
        for (var li = 0; li < NET.leaderboard.length; li++) {
          if (NET.leaderboard[li].id === msg.id) NET.leaderboard[li].name = msg.name;
        }
        // The signature guard would swallow the next board push, so drop it.
        leaderboardSig = '';
        NET.leaderboardVersion += 1;
      }
      if (msg.name && histories[msg.id]) {
        var list = histories[msg.id];
        for (var hi = 0; hi < list.length; hi++) list[hi].name = msg.name;
      }
      return;
    }

    if (msg.t === 'pong') {
      var rtt = Math.max(0, Date.now() - msg.c);
      var offset = (msg.time || Date.now()) - (Date.now() - rtt / 2);
      if (offsetSamples < 5) {
        NET.serverOffset = NET.serverOffset * 0.5 + offset * 0.5;
        offsetSamples += 1;
      } else {
        NET.serverOffset = NET.serverOffset * 0.9 + offset * 0.1;
      }
      return;
    }

    if (msg.t === 'shop') {
      NET.shop = msg.shop || null;
      NET.shopError = msg.error || '';
      return;
    }

    if (msg.t === 'event') {
      events.push(msg);
      if (events.length > 240) events.shift();
      return;
    }

    if (msg.t === 'error') {
      NET.status = 'error';
      NET.statusDetail = msg.message || msg.code || 'Server error';
      NET.lastError = msg;
    }
  }

  function seedHistories(ships, time) {
    histories = Object.create(null);
    for (var i = 0; i < ships.length; i++) {
      var ship = ships[i];
      histories[ship.id] = [{
        t: time,
        pos: ship.pos,
        quat: ship.quat,
        speed: ship.speed,
        name: ship.name,
        alive: ship.alive,
        isBot: !!ship.isBot
      }];
    }
  }

  function updateHistories(ships, time) {
    var seen = Object.create(null);
    for (var i = 0; i < ships.length; i++) {
      var ship = ships[i];
      seen[ship.id] = true;
      var list = histories[ship.id];
      if (!list) { list = histories[ship.id] = []; }
      list.push({
        t: time,
        pos: ship.pos,
        quat: ship.quat,
        speed: ship.speed,
        name: ship.name,
        alive: ship.alive,
        isBot: !!ship.isBot
      });
      while (list.length > 1 && list[0].t < time - 3000) list.shift();
    }
    for (var id in histories) {
      if (!seen[id]) delete histories[id];
    }
  }

  function setLeaderboard(list) {
    if (!Array.isArray(list)) return;
    var parts = [];
    for (var i = 0; i < list.length; i++) {
      var r = list[i];
      parts.push(r.id + ':' + r.name + ':' + r.kills + ':' + r.deaths + ':' + r.score + ':' + r.alive + ':' + r.isBot + ':' + r.damage);
    }
    var sig = parts.join('|');
    if (sig === leaderboardSig) return;
    leaderboardSig = sig;
    NET.leaderboard = list;
    NET.leaderboardVersion += 1;
  }

  function setAllTime(list) {
    if (!Array.isArray(list)) return;
    var parts = [];
    for (var i = 0; i < list.length; i++) {
      var r = list[i];
      parts.push(r.name + ':' + r.bestScore + ':' + r.wins + ':' + r.kills);
    }
    var sig = parts.join('|');
    if (sig === allTimeSig) return;
    allTimeSig = sig;
    NET.allTime = list;
    NET.allTimeVersion += 1;
  }

  function serverNow() {
    return Date.now() + NET.serverOffset;
  }

  function drainEvents() {
    var out = events;
    events = [];
    return out;
  }

  function sampleRemote(nowPerf) {
    var cfg = NET.config;
    var interp = cfg && typeof cfg.interpolationMs === 'number' ? cfg.interpolationMs : 100;
    var renderTime = serverNow() - interp;
    var out = Object.create(null);
    for (var id in histories) {
      var list = histories[id];
      if (!list || list.length === 0) continue;
      var a = list[0];
      var b = list[list.length - 1];
      if (list.length > 1) {
        for (var i = list.length - 1; i >= 0; i--) {
          if (list[i].t <= renderTime) { a = list[i]; b = list[i + 1] || list[i]; break; }
        }
        if (renderTime <= list[0].t) { a = list[0]; b = list[0]; }
      }
      var span = b.t - a.t;
      var alpha = span > 0 ? Math.max(0, Math.min(1, (renderTime - a.t) / span)) : 0;

      qA.set(a.quat[0], a.quat[1], a.quat[2], a.quat[3]);
      if (b !== a) {
        qB.set(b.quat[0], b.quat[1], b.quat[2], b.quat[3]);
        qA.slerp(qB, alpha);
      }
      out[id] = {
        id: Number(id),
        name: a.name,
        isBot: !!a.isBot,
        alive: !!a.alive,
        speed: a.speed + (b.speed - a.speed) * alpha,
        pos: [
          a.pos[0] + (b.pos[0] - a.pos[0]) * alpha,
          a.pos[1] + (b.pos[1] - a.pos[1]) * alpha,
          a.pos[2] + (b.pos[2] - a.pos[2]) * alpha
        ],
        quat: [qA.x, qA.y, qA.z, qA.w]
      };
    }
    return out;
  }

  window.addEventListener('beforeunload', function () { manualClose = true; });
  connect();
})();
