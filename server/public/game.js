/* Void Lance — a 3D arcade space-combat game built on the dsh-game-studio
 * "voxel" runtime (three.js is provided by the page as window.THREE).
 * Classic script: the page supplies window.GAME = { title, rules, slots, assets }.
 * Everything visual is drawn in code; the optional background slot is used when
 * the user applies their own art. */
(function () {
  'use strict';

  var GAME = window.GAME || {};
  var canvas = document.getElementById('game');
  var parentWindow = window.parent && window.parent !== window ? window.parent : null;

  function post(message) {
    if (!parentWindow) return;
    message.source = 'dsh-game-studio';
    try { parentWindow.postMessage(message, '*'); } catch (e) { /* host gone */ }
  }
  function reportError(text) { post({ type: 'error', message: String(text).slice(0, 300) }); }
  window.addEventListener('error', function (event) { reportError(event.message || event.error || 'error'); });
  window.addEventListener('unhandledrejection', function (event) {
    var reason = event.reason;
    reportError((reason && reason.message) || reason || 'unhandled rejection');
  });

  /* ------------------------------------------------------------------ 1. RULES */
  var DEFAULTS = {
    hearts: 5,
    playerSpeed: 34,
    boostSpeed: 55,
    /* How fast W / S sweep the throttle (units of throttle per second).
     * 1.275 = 50% faster than the old 0.85: full throttle in ~0.8s. */
    throttleRate: 1.275,
    yawRate: 1.55,
    pitchRate: 1.2,
    laserDamage: 2.5,
    /* How much of a hull's radius a bolt has to pass through to count as a
     * hit. Below 1 the shot has to land on the hull the pilot can see. */
    laserHitScale: 0.75,
    fireInterval: 0.095,
    energyMax: 100,
    energyCost: 2.6,
    energyRegen: 30,
    missileAmmo: 3,
    missileMax: 4,
    missileDamage: 30,
    repairHeal: 1,
    overhaulChance: 0.05,
    lockTime: 1.5,
    lockCone: 12,
    lockKeepCone: 30,
    bossEvery: 5,
    radarRange: 120,
    /* Seconds the "SECTOR CLEAR" prompt waits before the dock opens itself.
     * The pilot can still press ENTER / tap to open it right away. */
    dockAutoDelay: 5,
    seed: 11,
    /* Enemy scaling — see difficultyFor() in §11. Sectors 1–3 start well below
     * par, then every stat climbs per sector; all of it is re-tunable here. */
    enemyCountBase: 2,
    enemyCountStep: 0.8,
    enemyCountMax: 10,
    enemyHpStart: 0.50,
    enemyHpStep: 0.22,
    enemyHpMax: 8,
    enemySpeedStart: 0.40,
    enemySpeedStep: 0.075,
    enemySpeedMax: 1.35,
    enemyTurnStart: 0.48,
    enemyTurnStep: 0.06,
    enemyTurnMax: 1.5,
    enemyFireStart: 2.0,
    enemyFireStep: 0.095,
    enemyFireMin: 0.5,
    enemySpreadStart: 2.2,
    enemySpreadStep: 0.2,
    enemySpreadMin: 0.28,
    enemyLeadStart: 0.15,
    enemyLeadStep: 0.07,
    enemyLeadMax: 1,
    enemyBoltStart: 44,
    enemyBoltStep: 2.6,
    enemyBoltMax: 108,
    enemyAttackStart: 1.5,
    enemyAttackStep: 0.08,
    enemyAttackMax: 3.4,
    enemyBreakStart: 2.8,
    enemyBreakStep: 0.07,
    enemyBreakMin: 1.2,
    enemySeekerStart: 9.5,
    enemySeekerStep: 0.22,
    enemySeekerMin: 4.2,
    /* Starship Dock economy — every point of score also pays a credit, and
     * upgrades persist for the run until the hull is lost. */
    dock: {
      creditsPerScore: 1,
      speedCost: 200, speedCostStep: 140, speedStep: 0.06, speedMax: 5,
      damageCost: 220, damageCostStep: 170, damageStep: 0.15, damageMax: 5,
      rechargeCost: 180, rechargeCostStep: 150, rechargeStep: 0.12, rechargeMax: 5,
      missileCost: 260, missileCostStep: 200, missileStep: 1, missileMax: 4,
      maxHealthCost: 320, maxHealthCostStep: 260, maxHealthStep: 1, maxHealthMax: 4,
      repairCost: 100, repairHeal: 1,
      rocketCost: 60, rocketPack: 1
    },
    /* Online defaults. game.json's rules.online overrides this; the client
     * reads a few of these for HUD/ceiling values and the server reads the
     * same block. Keep the shape in sync with game.json. */
    online: {
      maxPlayers: 12, botFill: 8, freezeSeconds: 15, roundOverSeconds: 10,
      arenaRadius: 900, arenaFlatten: 0.45, spawnMinDistance: 240,
      tickRate: 60, snapshotRate: 15, interpolationMs: 100, radarRange: 900,
      hull: 100, maxHullStep: 20, laserDamage: 9, missileDamage: 40, energyRegen: 18,
      startingCredits: 250, killReward: 150, assistReward: 50, assistScore: 30, leaderBounty: 100,
      walletCap: 5000, keepWallet: true, keepUpgrades: true,
      suddenDeathAt: 480, suddenDeathSeconds: 120, readySkip: true,
      /* Where the multiplayer client lives. The offline build cannot open a
       * socket (the studio CSP forbids it), so MULTIPLAYER sends the pilot to
       * this address, which serves the same game with the net transport. */
      serverUrl: 'https://starships.yourdev.net'
    },
    /* Visual battle-damage bands, as a fraction of maximum hull. At or below
     * these ratios the Vanguard shows scorch marks, then smoke, then fire. */
    damageFx: { damaged: 0.5, smoke: 0.4, fire: 0.3 }
  };
  function merge(fallback, value) {
    if (typeof fallback === 'number') return typeof value === 'number' && isFinite(value) ? value : fallback;
    if (typeof fallback === 'string') return typeof value === 'string' && value ? value : fallback;
    if (typeof fallback === 'boolean') return typeof value === 'boolean' ? value : fallback;
    var out = {};
    for (var key in fallback) out[key] = merge(fallback[key], value && typeof value === 'object' ? value[key] : undefined);
    return out;
  }
  var R = merge(DEFAULTS, GAME.rules || {});
  var SLOTS = GAME.slots || {};
  var ASSETS = GAME.assets || {};
  var TITLE = GAME.title || 'Void Lance';
  function customArt(slot) { return !!(SLOTS[slot] && SLOTS[slot].custom && ASSETS[slot]); }

  /* Online mode is opt-in. The online shell loads online/net.js before this
   * script, which sets window.VL_NET (and shared/flight.js sets VLFlight).
   * The studio build never does, so ONLINE stays false and every branch below
   * is skipped: the single-player game and its contracts are unchanged. */
  var VLFlight = window.VLFlight || null;
  var NET = window.VL_NET || null;
  var ONLINE = !!(NET && NET.enabled && VLFlight);

  /* --------------------------------------------------------------- 2. RENDERER */
  var THREE = window.THREE;
  var renderer;
  try {
    if (!THREE) throw new Error('the three.js runtime is missing');
    renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  } catch (error) {
    var note = document.createElement('div');
    note.textContent = 'This game needs WebGL, which is not available here (' + (error && error.message || error) + ').';
    note.style.cssText = 'position:fixed;inset:0;display:flex;align-items:center;justify-content:center;padding:24px;'
      + 'color:#fff;font:16px system-ui,sans-serif;text-align:center;background:#05070f';
    document.body.appendChild(note);
    reportError('WebGL unavailable: ' + (error && error.message || error));
    window.__gameState = function () { return { phase: 'error', score: 0, renderer: 'none', hearts: 0, enemies: [] }; };
    window.__renderSlots = function () { return {}; };
    return;
  }
  try {
    canvas.setAttribute('tabindex', '0');
    canvas.style.outline = 'none';
  } catch (e) { /* not critical */ }
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  if ('outputColorSpace' in renderer) renderer.outputColorSpace = THREE.SRGBColorSpace;
  canvas.style.background = 'radial-gradient(ellipse 120% 90% at 62% 18%, #101a3c 0%, #070b1a 42%, #03040b 78%, #010208 100%)';

  var scene = new THREE.Scene();
  var camera = new THREE.PerspectiveCamera(64, 1, 0.3, 4000);

  /* ---------------------------------------------------------------- 3. HELPERS */
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function damp(current, target, rate, dt) { return lerp(current, target, 1 - Math.exp(-rate * dt)); }
  function rnd(a, b) { return a + Math.random() * (b - a); }
  function pick(list) { return list[Math.floor(Math.random() * list.length)]; }
  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  var seeded = mulberry32(Math.round(R.seed) * 2654435761);
  var FORWARD = new THREE.Vector3(0, 0, -1);
  var UP = new THREE.Vector3(0, 1, 0);
  var RIGHT = new THREE.Vector3(1, 0, 0);
  var tmpA = new THREE.Vector3(), tmpB = new THREE.Vector3(), tmpC = new THREE.Vector3();
  var tmpD = new THREE.Vector3(), tmpE = new THREE.Vector3();
  var ZERO_VEL = new THREE.Vector3();
  var tmpQ = new THREE.Quaternion(), tmpQ2 = new THREE.Quaternion();
  var tmpM = new THREE.Matrix4();
  var euler = new THREE.Euler(0, 0, 0, 'YXZ');

  var C = {
    cyan: 0x5ef2ff, ice: 0xd6fbff, magenta: 0xff4fa3, rose: 0xff8bc4,
    amber: 0xffc25c, orange: 0xff7a3c, violet: 0x8a7dff, red: 0xff3b4d,
    hull: 0x8b9ab4, hullDark: 0x2b3446, glass: 0x0e2b3d
  };

  /* --------------------------------------------------------------- 4. TEXTURES */
  function canvasTexture(w, h, draw) {
    var c = document.createElement('canvas');
    c.width = w; c.height = h;
    var g = c.getContext('2d');
    draw(g, w, h);
    var tex = new THREE.CanvasTexture(c);
    if ('colorSpace' in tex) tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }
  var GLOW_TEX = canvasTexture(128, 128, function (g, w, h) {
    var grd = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    grd.addColorStop(0, 'rgba(255,255,255,1)');
    grd.addColorStop(0.2, 'rgba(255,255,255,0.85)');
    grd.addColorStop(0.45, 'rgba(255,255,255,0.28)');
    grd.addColorStop(0.75, 'rgba(255,255,255,0.06)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd; g.fillRect(0, 0, w, h);
  });
  var FLARE_TEX = canvasTexture(256, 64, function (g, w, h) {
    var grd = g.createLinearGradient(0, 0, w, 0);
    grd.addColorStop(0, 'rgba(255,255,255,0)');
    grd.addColorStop(0.5, 'rgba(255,255,255,0.9)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd; g.fillRect(0, 0, w, h);
    var v = g.createLinearGradient(0, 0, 0, h);
    v.addColorStop(0, 'rgba(0,0,0,1)');
    v.addColorStop(0.5, 'rgba(0,0,0,0)');
    v.addColorStop(1, 'rgba(0,0,0,1)');
    g.globalCompositeOperation = 'destination-out';
    g.fillStyle = v; g.fillRect(0, 0, w, h);
  });
  function nebulaTexture(seed) {
    return canvasTexture(256, 256, function (g, w, h) {
      var rr = mulberry32(seed);
      for (var i = 0; i < 34; i++) {
        var x = rr() * w, y = rr() * h, r = 18 + rr() * 96;
        var grd = g.createRadialGradient(x, y, 0, x, y, r);
        grd.addColorStop(0, 'rgba(255,255,255,' + (0.04 + rr() * 0.12).toFixed(3) + ')');
        grd.addColorStop(0.55, 'rgba(255,255,255,0.05)');
        grd.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = grd; g.beginPath(); g.arc(x, y, r, 0, 6.2832); g.fill();
      }
      g.globalCompositeOperation = 'destination-in';
      var fade = g.createRadialGradient(w / 2, h / 2, w * 0.12, w / 2, h / 2, w * 0.5);
      fade.addColorStop(0, 'rgba(0,0,0,1)');
      fade.addColorStop(0.72, 'rgba(0,0,0,0.85)');
      fade.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = fade; g.fillRect(0, 0, w, h);
    });
  }
  var PLANET_TEX = canvasTexture(512, 256, function (g, w, h) {
    var rr = mulberry32(91);
    g.fillStyle = '#1b2a52'; g.fillRect(0, 0, w, h);
    for (var i = 0; i < 90; i++) {
      var y = rr() * h, bh = 3 + rr() * 22;
      var light = 20 + Math.floor(rr() * 55);
      var hue = 200 + Math.floor(rr() * 40);
      g.fillStyle = 'hsla(' + hue + ',55%,' + light + '%,' + (0.25 + rr() * 0.5).toFixed(2) + ')';
      g.beginPath();
      g.ellipse(rr() * w, y, w * (0.2 + rr() * 0.6), bh, 0, 0, 6.2832);
      g.fill();
    }
    for (var j = 0; j < 400; j++) {
      var gx = rr() * w, gy = rr() * h, gr = 1 + rr() * 9;
      g.fillStyle = 'rgba(255,255,255,' + (rr() * 0.06).toFixed(3) + ')';
      g.beginPath(); g.arc(gx, gy, gr, 0, 6.2832); g.fill();
    }
  });

  /* ------------------------------------------------------------------ 5. WORLD */
  var backdrop = new THREE.Group();
  scene.add(backdrop);

  // Distant star field (two layers, follows the camera so it reads as infinity).
  function makeStars(count, radius, size, color, opacity) {
    var geo = new THREE.BufferGeometry();
    var pos = [];
    for (var i = 0; i < count; i++) {
      var u = seeded() * 2 - 1, theta = seeded() * Math.PI * 2, r = radius * (0.65 + seeded() * 0.35);
      var s = Math.sqrt(Math.max(0, 1 - u * u));
      pos.push(Math.cos(theta) * s * r, u * r, Math.sin(theta) * s * r);
    }
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    var mat = new THREE.PointsMaterial({
      color: color, size: size, sizeAttenuation: false, transparent: true,
      opacity: opacity, depthWrite: false, fog: false, blending: THREE.AdditiveBlending
    });
    var pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    backdrop.add(pts);
    return pts;
  }
  makeStars(1500, 1600, 1.5, 0xdfe9ff, 0.85);
  makeStars(420, 1500, 3.1, 0xa8d8ff, 0.75);

  // Nebula clouds.
  var NEB_COLORS = [0x2a5bff, 0xff3d9a, 0x7a3bff, 0x1ce0d0, 0xff6a2e];
  for (var ni = 0; ni < 7; ni++) {
    var neb = new THREE.Sprite(new THREE.SpriteMaterial({
      map: nebulaTexture(300 + ni * 37), color: NEB_COLORS[ni % NEB_COLORS.length],
      transparent: true, opacity: 0.24, depthWrite: false,
      blending: THREE.AdditiveBlending, fog: false
    }));
    var na = seeded() * Math.PI * 2, nr = 900 + seeded() * 700;
    neb.position.set(Math.cos(na) * nr, (seeded() - 0.5) * 1100, Math.sin(na) * nr);
    neb.scale.setScalar(700 + seeded() * 900);
    neb.material.rotation = seeded() * 6.28;
    backdrop.add(neb);
  }

  // A big ringed planet and its sun.
  var planet = new THREE.Mesh(
    new THREE.SphereGeometry(300, 48, 32),
    new THREE.MeshStandardMaterial({ map: PLANET_TEX, roughness: 0.95, metalness: 0.0, emissive: 0x0a1738, emissiveIntensity: 0.6 })
  );
  planet.position.set(-980, 180, -1550);
  planet.rotation.set(0.2, 0.6, 0.1);
  backdrop.add(planet);
  var atmo = new THREE.Mesh(
    new THREE.SphereGeometry(316, 48, 32),
    new THREE.MeshBasicMaterial({ color: 0x4fa8ff, transparent: true, opacity: 0.14, side: THREE.BackSide, depthWrite: false, blending: THREE.AdditiveBlending })
  );
  atmo.position.copy(planet.position);
  backdrop.add(atmo);
  var planetGlow = new THREE.Sprite(new THREE.SpriteMaterial({
    map: GLOW_TEX, color: 0x2f7bff, transparent: true, opacity: 0.5, depthWrite: false,
    blending: THREE.AdditiveBlending, fog: false
  }));
  planetGlow.position.copy(planet.position).add(new THREE.Vector3(-140, 40, 120));
  planetGlow.scale.setScalar(1500);
  backdrop.add(planetGlow);

  var sun = new THREE.Sprite(new THREE.SpriteMaterial({
    map: GLOW_TEX, color: 0xfff0d0, transparent: true, opacity: 0.95, depthWrite: false,
    blending: THREE.AdditiveBlending, fog: false
  }));
  sun.position.set(1300, 620, -1750);
  sun.scale.setScalar(760);
  backdrop.add(sun);
  var sunCore = new THREE.Sprite(new THREE.SpriteMaterial({
    map: GLOW_TEX, color: 0xffffff, transparent: true, opacity: 1, depthWrite: false,
    blending: THREE.AdditiveBlending, fog: false
  }));
  sunCore.position.copy(sun.position);
  sunCore.scale.setScalar(210);
  backdrop.add(sunCore);

  // Optional user art as a far backdrop.
  var artSphere = null;
  if (customArt('background')) {
    var artTex = new THREE.TextureLoader().load(ASSETS.background);
    if ('colorSpace' in artTex) artTex.colorSpace = THREE.SRGBColorSpace;
    artSphere = new THREE.Mesh(
      new THREE.SphereGeometry(2200, 32, 20),
      new THREE.MeshBasicMaterial({ map: artTex, side: THREE.BackSide, depthWrite: false, transparent: true, opacity: 0.8, fog: false })
    );
    backdrop.add(artSphere);
  }

  // Lighting rig — repositioned around the camera every frame.
  scene.add(new THREE.AmbientLight(0x3b4a80, 1.05));
  var hemi = new THREE.HemisphereLight(0x9fd8ff, 0x2a1030, 0.85);
  scene.add(hemi);
  var keyLight = new THREE.DirectionalLight(0xffe6c8, 2.35);
  keyLight.position.set(70, 90, 40);
  scene.add(keyLight);
  scene.add(keyLight.target);
  var rimLight = new THREE.DirectionalLight(0x58e6ff, 1.7);
  rimLight.position.set(-80, 20, -60);
  scene.add(rimLight);
  scene.add(rimLight.target);
  var fillLight = new THREE.DirectionalLight(0xff3f86, 0.75);
  fillLight.position.set(30, -70, 30);
  scene.add(fillLight);
  scene.add(fillLight.target);

  // Asteroid field with recycling (real parallax as the player travels).
  var ASTEROIDS = 64;
  var rockGeo = new THREE.IcosahedronGeometry(1, 0);
  var rockMat = new THREE.MeshStandardMaterial({ color: 0x4a4f63, roughness: 0.95, metalness: 0.06, flatShading: true });
  var rocks = new THREE.InstancedMesh(rockGeo, rockMat, ASTEROIDS);
  rocks.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  rocks.frustumCulled = false;
  scene.add(rocks);
  var rockData = [];
  var rockDummy = new THREE.Object3D();
  for (var ai = 0; ai < ASTEROIDS; ai++) {
    var ra = seeded() * Math.PI * 2, rr2 = 150 + seeded() * 620;
    rockData.push({
      pos: new THREE.Vector3(Math.cos(ra) * rr2, (seeded() - 0.5) * 420, Math.sin(ra) * rr2),
      scale: 5 + seeded() * 19, rot: new THREE.Euler(seeded() * 6.28, seeded() * 6.28, seeded() * 6.28),
      spin: (seeded() - 0.5) * 0.22
    });
  }

  // Space dust that streams past the ship for a speed read.
  var DUST = 260;
  var dustGeo = new THREE.BufferGeometry();
  var dustPos = new Float32Array(DUST * 3);
  for (var di = 0; di < DUST; di++) {
    dustPos[di * 3] = (Math.random() - 0.5) * 320;
    dustPos[di * 3 + 1] = (Math.random() - 0.5) * 200;
    dustPos[di * 3 + 2] = (Math.random() - 0.5) * 320;
  }
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
  var dust = new THREE.Points(dustGeo, new THREE.PointsMaterial({
    color: 0x9fd8ff, size: 1.5, sizeAttenuation: false, transparent: true,
    opacity: 0.5, depthWrite: false, blending: THREE.AdditiveBlending, fog: false
  }));
  dust.frustumCulled = false;
  scene.add(dust);

  /* ------------------------------------------------------------- 6. SHIP MODELS */
  var matCache = {};
  function metal(color, rough, metalness) {
    var key = 'm' + color + ':' + rough + ':' + metalness;
    if (!matCache[key]) matCache[key] = new THREE.MeshStandardMaterial({ color: color, roughness: rough, metalness: metalness });
    return matCache[key];
  }
  function neonMat(color) {
    var key = 'n' + color;
    if (!matCache[key]) { matCache[key] = new THREE.MeshBasicMaterial({ color: color }); matCache[key].toneMapped = false; }
    return matCache[key];
  }
  function glassMat() {
    if (!matCache.glass) matCache.glass = new THREE.MeshStandardMaterial({ color: C.glass, roughness: 0.12, metalness: 0.9, emissive: 0x08243a, emissiveIntensity: 1.4 });
    return matCache.glass;
  }
  function addPart(parent, geo, material, x, y, z, rx, ry, rz) {
    var mesh = new THREE.Mesh(geo, material);
    mesh.position.set(x, y, z);
    if (rx || ry || rz) mesh.rotation.set(rx || 0, ry || 0, rz || 0);
    parent.add(mesh);
    return mesh;
  }
  /** A flat extruded plate from a 2D outline [x, forward] — swept wings, fins, hull plates. */
  function plateGeometry(outline, thickness) {
    var shape = new THREE.Shape();
    shape.moveTo(outline[0][0], outline[0][1]);
    for (var i = 1; i < outline.length; i++) shape.lineTo(outline[i][0], outline[i][1]);
    shape.closePath();
    var geo = new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false, curveSegments: 1 });
    geo.rotateX(-Math.PI / 2);
    geo.computeVertexNormals();
    return geo;
  }
  function engineGlow(parent, x, y, z, size, color) {
    var sprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: GLOW_TEX, color: color, transparent: true, opacity: 0.95, depthWrite: false,
      blending: THREE.AdditiveBlending, fog: false
    }));
    sprite.position.set(x, y, z);
    sprite.scale.setScalar(size);
    parent.add(sprite);
    return sprite;
  }

  /* The Vanguard was modeled in Forma and exported as a watertight GLB.
   * Its quantized, base64 mesh is embedded below from the Forma export;
   * this standalone classic script never fetches a mesh or uses a GLTF loader. */
  /* Forma v2 export; 0.1 mm quantized vertices + triangle indices, base64 little-endian. */
  var VANGUARD_FORMA = {
    "armor_spine": "kAAC78b4JfRL8cb4bvZL8SI9bvYC7yI9JfRL8cb4bva1Dsb4bva1DiI9bvZL8SI9bva1Dsb4bvb+EMb4JfT+ECI9JfS1DiI9bvb+EMb4JfT+EMb4o/P+ECI9o/P+ECI9JfT+EMb4o/O1Dsb4WvG1DiI9WvH+ECI9o/O1Dsb4WvFL8cb4WvFL8SI9WvG1DiI9WvFL8cb4WvEC78b4o/MC7yI9o/NL8SI9WvEC78b4o/MC78b4JfQC7yI9JfQC7yI9o/MC78b4JfQC78b4o/NL8cb4WvG1Dsb4WvH+EMb4o/P+EMb4JfS1Dsb4bvZL8cb4bvYC7yI9o/MC7yI9JfRL8SI9bva1DiI9bvb+ECI9JfT+ECI9o/O1DiI9WvFL8SI9WvEAAAEAAgAAAAIAAwAEAAUABgAEAAYABwAIAAkACgAIAAoACwAMAA0ADgAMAA4ADwAQABEAEgAQABIAEwAUABUAFgAUABYAFwAYABkAGgAYABoAGwAcAB0AHgAcAB4AHwAgACEAIgAgACIAIwAgACMAJAAgACQAJQAgACUAJgAmACcAIAAoACkAKgAoACoAKwAoACsALAAoACwALQAoAC0ALgAuAC8AKAA=",
    "canopy": "pgUAANjD0O7qAnnEZe75AnnE0O6/AnnE/+15AnnEoe0aAnnETu2nAXnECu0jAXnE1+yUAHnEuOwAAHnEruxs/3nEuOzd/nnE1+xZ/nnECu3m/XnETu2H/XnEoe1B/XnE/+0W/XnEZe4H/XnE0O4W/XnEO+9B/XnEoe+H/XnE/+/m/XnEUvBZ/nnElvDd/nnEyfBs/3nE6PAAAHnE8vCUAHnE6PAjAXnEyfCnAXnElvAaAnnEUvB5AnnE/++/AnnEoe/qAnnEO++4BVfG/+3UBVfG0O5jBVfGNu3ZBFfGfewfBFfG2us9A1fGVes7AlfG8uojAVfGteoAAFfGoOrd/lfGterF/VfG8urD/FfGVevh+1fG2usn+1fGfeyd+lfGNu1I+lfG/+0s+lfG0O5I+lfGoe+d+lfGavAn+1fGI/Hh+1fGxvHD/FfGS/LF/VfGrvLd/lfG6/IAAFfGAPMjAVfG6/I7AlfGrvI9A1fGS/IfBFfGxvHZBFfGI/FjBVfGavC4BVfGoe9NCGDJoe13CGDJ0O7SB2DJfewKB2DJcOv8BWDJhOq0BGDJw+k9A2DJM+mnAWDJ2ugAAGDJvOhZ/mDJ2ujD/GDJM+lM+2DJw+kE+mDJhOr2+GDJcOsu+GDJfeyz92DJoe2J92DJ0O6z92DJ/+8u+GDJI/H2+GDJMPIE+mDJHPNM+2DJ3fPD/GDJbfRZ/mDJxvQAAGDJ5PSnAWDJxvQ9A2DJbfS0BGDJ3fP8BWDJHPMKB2DJMPLSB2DJI/FNCGDJ/++RCnTNTu3GCnTN0O70CXTN2uv1CHTNhOqeB3TNWOn8BXTNYugfBHTNq+caAnTNOucAAHTNFOfm/XTNOufh+3TNq+cE+nTNYuhi+HTNWOkL93TNhOoM9nTN2utv9XTNTu069XTN0O5v9XTNUvAM9nTNxvEL93TNHPNi+HTNSPQE+nTNPvXh+3TN9fXm/XTNZvYAAHTNjPYaAnTNZvYfBHTN9fX8BXTNPvWeB3TNSPT1CHTNHPP0CXTNxvGRCnTNUvBsDG3SCu2rDG3S0O60C23SVeuICm3Sw+n1CG3SYugKB23SQOfZBG3SaeZ5Am3S5eUAAG3SuOWH/W3S5eUn+23Saeb2+G3SQOcL923SYuh49W3Sw+lM9G3SVeuU823SCu1V823S0O6U823SlvBM9G3SS/J49W3S3fML923SPvX2+G3SYPYn+23SN/eH/W3Su/cAAG3S6Pd5Am3Su/fZBG3SN/cKB23SYPb1CG3SPvWICm3S3fO0C23SS/JsDG3SlvDODRnY1+wTDhnY0O4BDRnY8uq0CxnYM+n0CRnYq+fSBxnYaeZjBRnYeuW/AhnY5+QAABnYteRB/RnY5+Sd+hnYeuUu+BnYaeYM9hnYq+dM9BnYM+n/8hnY8uoy8hnY1+zt8RnY0O4y8hnYyfD/8hnYrvJM9BnYbfQM9hnY9fUu+BnYN/ed+hnYJvhB/RnYufgAABnY6/i/AhnYufhjBRnYJvjSBxnYN/f0CRnY9fW0CxnYbfQBDRnYrvLODRnYyfCoDkHeuOzxDkHe0O7ODUHetepsDEHe2uiRCkHeOudNCEHe5eW4BUHe5+TqAkHeS+QAAEHeFuQW/UHeS+RI+kHe5+Sz90He5eVv9UHeOueU80He2ugy8kHetepY8UHeuOwP8UHe0O5Y8UHe6PAy8kHe6/KU80HexvRv9UHeZvaz90Heu/dI+kHeufgW/UHeVfkAAEHeivnqAkHeVfm4BUHeufhNCEHeu/eRCkHeZvZsDEHexvTODUHe6/KoDkHe6PDxDqjkruw8D6jk0O4TDqjkoOqrDKjkvOjGCqjkFOd3CKjkuOXUBajkteT5AqjkFuQAAKjk4OMH/ajkFuQs+qjkteSJ96jkuOU69ajkFOdV86jkvOjt8ajkoOoP8ajkruzE8Kjk0O4P8ajk8vDt8ajkAPNV86jk5PQ69ajkjPaJ96jk6Pcs+qjk6/gH/ajkivkAAKjkwPn5AqjkivnUBajk6/h3CKjk6PfGCqjkjParDKjk5PQTDqjkAPPxDqjk8vCoDg/ruOzxDg/r0O7ODQ/rtepsDA/r2uiRCg/rOudNCA/r5eW4BQ/r5+TqAg/rS+QAAA/rFuQW/Q/rS+RI+g/r5+Sz9w/r5eVv9Q/rOueU8w/r2ugy8g/rtepY8Q/ruOwP8Q/r0O5Y8Q/r6PAy8g/r6/KU8w/rxvRv9Q/rZvaz9w/ru/dI+g/rufgW/Q/rVfkAAA/rivnqAg/rVfm4BQ/rufhNCA/ru/eRCg/rZvZsDA/rxvTODQ/r6/KoDg/r6PDODTfx1+wTDjfx0O4BDTfx8uq0CzfxM+n0CTfxq+fSBzfxaeZjBTfxeuW/Ajfx5+QAADfxteRB/Tfx5+Sd+jfxeuUu+DfxaeYM9jfxq+dM9DfxM+n/8jfx8uoy8jfx1+zt8Tfx0O4y8jfxyfD/8jfxrvJM9DfxbfQM9jfx9fUu+DfxN/ed+jfxJvhB/TfxufgAADfx6/i/AjfxufhjBTfxJvjSBzfxN/f0CTfx9fW0CzfxbfQBDTfxrvLODTfxyfBsDOP2Cu2rDOP20O60C+P2VeuICuP2w+n1COP2YugKB+P2QOfZBOP2aeZ5AuP25eUAAOP2uOWH/eP25eUn++P2aeb2+OP2QOcL9+P2Yuh49eP2w+lM9OP2VeuU8+P2Cu1V8+P20O6U8+P2lvBM9OP2S/J49eP23fML9+P2PvX2+OP2YPYn++P2N/eH/eP2u/cAAOP26Pd5AuP2u/fZBOP2N/cKB+P2YPb1COP2PvWICuP23fO0C+P2S/JsDOP2lvCRCtz7Tu3GCtz70O70Cdz72uv1CNz7hOqeB9z7WOn8Bdz7YugfBNz7q+caAtz7OucAANz7FOfm/dz7Oufh+9z7q+cE+tz7Yuhi+Nz7WOkL99z7hOoM9tz72utv9dz7Tu069dz70O5v9dz7UvAM9tz7xvEL99z7HPNi+Nz7SPQE+tz7PvXh+9z79fXm/dz7ZvYAANz7jPYaAtz7ZvYfBNz79fX8Bdz7PvWeB9z7SPT1CNz7HPP0Cdz7xvGRCtz7UvBNCPD/oe13CPD/0O7SB/D/fewKB/D/cOv8BfD/hOq0BPD/w+k9A/D/M+mnAfD/2ugAAPD/vOhZ/vD/2ujD/PD/M+lM+/D/w+kE+vD/hOr2+PD/cOsu+PD/feyz9/D/oe2J9/D/0O6z9/D//+8u+PD/I/H2+PD/MPIE+vD/HPNM+/D/3fPD/PD/bfRZ/vD/xvQAAPD/5PSnAfD/xvQ9A/D/bfS0BPD/3fP8BfD/HPMKB/D/MPLSB/D/I/FNCPD//++4BfkC/+3UBfkC0O5jBfkCNu3ZBPkCfewfBPkC2us9A/kCVes7AvkC8uojAfkCteoAAPkCoOrd/vkCterF/fkC8urD/PkCVevh+/kC2usn+/kCfeyd+vkCNu1I+vkC/+0s+vkC0O5I+vkCoe+d+vkCavAn+/kCI/Hh+/kCxvHD/PkCS/LF/fkCrvLd/vkC6/IAAPkCAPMjAfkC6/I7AvkCrvI9A/kCS/IfBPkCxvHZBPkCI/FjBfkCavC4BfkCoe/qAtcEZe75AtcE0O6/AtcE/+15AtcEoe0aAtcETu2nAdcECu0jAdcE1+yUANcEuOwAANcEruxs/9cEuOzd/tcE1+xZ/tcECu3m/dcETu2H/dcEoe1B/dcE/+0W/dcEZe4H/dcE0O4W/dcEO+9B/dcEoe+H/dcE/+/m/dcEUvBZ/tcElvDd/tcEyfBs/9cE6PAAANcE8vCUANcE6PAjAdcEyfCnAdcElvAaAtcEUvB5AtcE/++/AtcEoe/qAtcEO+8AAHgF0O4AAAEAAgAAAAMAAQAAAAQAAwAAAAUABAAAAAYABQAAAAcABgAAAAgABwAAAAkACAAAAAoACQAAAAsACgAAAAwACwAAAA0ADAAAAA4ADQAAAA8ADgAAABAADwAAABEAEAAAABIAEQAAABMAEgAAABQAEwAAABUAFAAAABYAFQAAABcAFgAAABgAFwAAABkAGAAAABoAGQAAABsAGgAAABwAGwAAAB0AHAAAAB4AHQAAAB8AHgAAACAAHwAAAAIAIAACAAEAIQACACEAIgABAAMAIwABACMAIQADAAQAJAADACQAIwAEAAUAJQAEACUAJAAFAAYAJgAFACYAJQAGAAcAJwAGACcAJgAHAAgAKAAHACgAJwAIAAkAKQAIACkAKAAKACoAKQAKACkACQALACsAKgALACoACgAMACwAKwAMACsACwANAC0ALAANACwADAAOAC4ALQAOAC0ADQAPAC8ALgAPAC4ADgAQADAALwAQAC8ADwARADEAMAARADAAEAARABIAMgARADIAMQASABMAMwASADMAMgATABQANAATADQAMwAUABUANQAUADUANAAVABYANgAVADYANQAWABcANwAWADcANgAXABgAOAAXADgANwAYABkAOQAYADkAOAAaADoAOQAaADkAGQAbADsAOgAbADoAGgAcADwAOwAcADsAGwAdAD0APAAdADwAHAAeAD4APQAeAD0AHQAfAD8APgAfAD4AHgAgAEAAPwAgAD8AHwACACIAQAACAEAAIAAiACEAQQAiAEEAQgAhACMAQwAhAEMAQQAjACQARAAjAEQAQwAkACUARQAkAEUARAAlACYARgAlAEYARQAmACcARwAmAEcARgAnACgASAAnAEgARwAoACkASQAoAEkASAAqAEoASQAqAEkAKQArAEsASgArAEoAKgAsAEwASwAsAEsAKwAtAE0ATAAtAEwALAAuAE4ATQAuAE0ALQAvAE8ATgAvAE4ALgAwAFAATwAwAE8ALwAxAFEAUAAxAFAAMAAxADIAUgAxAFIAUQAyADMAUwAyAFMAUgAzADQAVAAzAFQAUwA0ADUAVQA0AFUAVAA1ADYAVgA1AFYAVQA2ADcAVwA2AFcAVgA3ADgAWAA3AFgAVwA4ADkAWQA4AFkAWAA6AFoAWQA6AFkAOQA7AFsAWgA7AFoAOgA8AFwAWwA8AFsAOwA9AF0AXAA9AFwAPAA+AF4AXQA+AF0APQA/AF8AXgA/AF4APgBAAGAAXwBAAF8APwAiAEIAYAAiAGAAQABCAEEAYQBCAGEAYgBBAEMAYwBBAGMAYQBDAEQAZABDAGQAYwBEAEUAZQBEAGUAZABFAEYAZgBFAGYAZQBGAEcAZwBGAGcAZgBHAEgAaABHAGgAZwBIAEkAaQBIAGkAaABKAGoAaQBKAGkASQBLAGsAagBLAGoASgBMAGwAawBMAGsASwBNAG0AbABNAGwATABOAG4AbQBOAG0ATQBPAG8AbgBPAG4ATgBQAHAAbwBQAG8ATwBRAHEAcABRAHAAUABRAFIAcgBRAHIAcQBSAFMAcwBSAHMAcgBTAFQAdABTAHQAcwBUAFUAdQBUAHUAdABVAFYAdgBVAHYAdQBWAFcAdwBWAHcAdgBXAFgAeABXAHgAdwBYAFkAeQBYAHkAeABaAHoAeQBaAHkAWQBbAHsAegBbAHoAWgBcAHwAewBcAHsAWwBdAH0AfABdAHwAXABeAH4AfQBeAH0AXQBfAH8AfgBfAH4AXgBgAIAAfwBgAH8AXwBCAGIAgABCAIAAYABiAGEAgQBiAIEAggBhAGMAgwBhAIMAgQBjAGQAhABjAIQAgwBkAGUAhQBkAIUAhABlAGYAhgBlAIYAhQBmAGcAhwBmAIcAhgBnAGgAiABnAIgAhwBoAGkAiQBoAIkAiABqAIoAiQBqAIkAaQBrAIsAigBrAIoAagBsAIwAiwBsAIsAawBtAI0AjABtAIwAbABuAI4AjQBuAI0AbQBvAI8AjgBvAI4AbgBwAJAAjwBwAI8AbwBxAJEAkABxAJAAcABxAHIAkgBxAJIAkQByAHMAkwByAJMAkgBzAHQAlABzAJQAkwB0AHUAlQB0AJUAlAB1AHYAlgB1AJYAlQB2AHcAlwB2AJcAlgB3AHgAmAB3AJgAlwB4AHkAmQB4AJkAmAB6AJoAmQB6AJkAeQB7AJsAmgB7AJoAegB8AJwAmwB8AJsAewB9AJ0AnAB9AJwAfAB+AJ4AnQB+AJ0AfQB/AJ8AngB/AJ4AfgCAAKAAnwCAAJ8AfwBiAIIAoABiAKAAgACCAIEAoQCCAKEAogCBAIMAowCBAKMAoQCDAIQApACDAKQAowCEAIUApQCEAKUApACFAIYApgCFAKYApQCGAIcApwCGAKcApgCHAIgAqACHAKgApwCIAIkAqQCIAKkAqACKAKoAqQCKAKkAiQCLAKsAqgCLAKoAigCMAKwAqwCMAKsAiwCNAK0ArACNAKwAjACOAK4ArQCOAK0AjQCPAK8ArgCPAK4AjgCQALAArwCQAK8AjwCRALEAsACRALAAkACRAJIAsgCRALIAsQCSAJMAswCSALMAsgCTAJQAtACTALQAswCUAJUAtQCUALUAtACVAJYAtgCVALYAtQCWAJcAtwCWALcAtgCXAJgAuACXALgAtwCYAJkAuQCYALkAuACaALoAuQCaALkAmQCbALsAugCbALoAmgCcALwAuwCcALsAmwCdAL0AvACdALwAnACeAL4AvQCeAL0AnQCfAL8AvgCfAL4AngCgAMAAvwCgAL8AnwCCAKIAwACCAMAAoACiAKEAwQCiAMEAwgChAKMAwwChAMMAwQCjAKQAxACjAMQAwwCkAKUAxQCkAMUAxAClAKYAxgClAMYAxQCmAKcAxwCmAMcAxgCnAKgAyACnAMgAxwCoAKkAyQCoAMkAyACqAMoAyQCqAMkAqQCrAMsAygCrAMoAqgCsAMwAywCsAMsAqwCtAM0AzACtAMwArACuAM4AzQCuAM0ArQCvAM8AzgCvAM4ArgCwANAAzwCwAM8ArwCxANEA0ACxANAAsACxALIA0gCxANIA0QCyALMA0wCyANMA0gCzALQA1ACzANQA0wC0ALUA1QC0ANUA1AC1ALYA1gC1ANYA1QC2ALcA1wC2ANcA1gC3ALgA2AC3ANgA1wC4ALkA2QC4ANkA2AC6ANoA2QC6ANkAuQC7ANsA2gC7ANoAugC8ANwA2wC8ANsAuwC9AN0A3AC9ANwAvAC+AN4A3QC+AN0AvQC/AN8A3gC/AN4AvgDAAOAA3wDAAN8AvwCiAMIA4ACiAOAAwADCAMEA4QDCAOEA4gDBAMMA4wDBAOMA4QDDAMQA5ADDAOQA4wDEAMUA5QDEAOUA5ADFAMYA5gDFAOYA5QDGAMcA5wDGAOcA5gDHAMgA6ADHAOgA5wDIAMkA6QDIAOkA6ADKAOoA6QDKAOkAyQDLAOsA6gDLAOoAygDMAOwA6wDMAOsAywDNAO0A7ADNAOwAzADOAO4A7QDOAO0AzQDPAO8A7gDPAO4AzgDQAPAA7wDQAO8AzwDRAPEA8ADRAPAA0ADRANIA8gDRAPIA8QDSANMA8wDSAPMA8gDTANQA9ADTAPQA8wDUANUA9QDUAPUA9ADVANYA9gDVAPYA9QDWANcA9wDWAPcA9gDXANgA+ADXAPgA9wDYANkA+QDYAPkA+ADaAPoA+QDaAPkA2QDbAPsA+gDbAPoA2gDcAPwA+wDcAPsA2wDdAP0A/ADdAPwA3ADeAP4A/QDeAP0A3QDfAP8A/gDfAP4A3gDgAAAB/wDgAP8A3wDCAOIAAAHCAAAB4ADhAAEBAgHhAAIB4gDjAAMBAQHjAAEB4QDkAAQBAwHkAAMB4wDlAAUBBAHlAAQB5ADmAAYBBQHmAAUB5QDnAAcBBgHnAAYB5gDoAAgBBwHoAAcB5wDpAAkBCAHpAAgB6ADpAOoACgHpAAoBCQHqAOsACwHqAAsBCgHrAOwADAHrAAwBCwHsAO0ADQHsAA0BDAHtAO4ADgHtAA4BDQHuAO8ADwHuAA8BDgHvAPAAEAHvABABDwHwAPEAEQHwABEBEAHyABIBEQHyABEB8QDzABMBEgHzABIB8gD0ABQBEwH0ABMB8wD1ABUBFAH1ABQB9AD2ABYBFQH2ABUB9QD3ABcBFgH3ABYB9gD4ABgBFwH4ABcB9wD5ABkBGAH5ABgB+AD5APoAGgH5ABoBGQH6APsAGwH6ABsBGgH7APwAHAH7ABwBGwH8AP0AHQH8AB0BHAH9AP4AHgH9AB4BHQH+AP8AHwH+AB8BHgH/AAABIAH/ACABHwEAAeIAAgEAAQIBIAEBASEBIgEBASIBAgEDASMBIQEDASEBAQEEASQBIwEEASMBAwEFASUBJAEFASQBBAEGASYBJQEGASUBBQEHAScBJgEHASYBBgEIASgBJwEIAScBBwEJASkBKAEJASgBCAEJAQoBKgEJASoBKQEKAQsBKwEKASsBKgELAQwBLAELASwBKwEMAQ0BLQEMAS0BLAENAQ4BLgENAS4BLQEOAQ8BLwEOAS8BLgEPARABMAEPATABLwEQAREBMQEQATEBMAESATIBMQESATEBEQETATMBMgETATIBEgEUATQBMwEUATMBEwEVATUBNAEVATQBFAEWATYBNQEWATUBFQEXATcBNgEXATYBFgEYATgBNwEYATcBFwEZATkBOAEZATgBGAEZARoBOgEZAToBOQEaARsBOwEaATsBOgEbARwBPAEbATwBOwEcAR0BPQEcAT0BPAEdAR4BPgEdAT4BPQEeAR8BPwEeAT8BPgEfASABQAEfAUABPwEgAQIBIgEgASIBQAEhAUEBQgEhAUIBIgEjAUMBQQEjAUEBIQEkAUQBQwEkAUMBIwElAUUBRAElAUQBJAEmAUYBRQEmAUUBJQEnAUcBRgEnAUYBJgEoAUgBRwEoAUcBJwEpAUkBSAEpAUgBKAEpASoBSgEpAUoBSQEqASsBSwEqAUsBSgErASwBTAErAUwBSwEsAS0BTQEsAU0BTAEtAS4BTgEtAU4BTQEuAS8BTwEuAU8BTgEvATABUAEvAVABTwEwATEBUQEwAVEBUAEyAVIBUQEyAVEBMQEzAVMBUgEzAVIBMgE0AVQBUwE0AVMBMwE1AVUBVAE1AVQBNAE2AVYBVQE2AVUBNQE3AVcBVgE3AVYBNgE4AVgBVwE4AVcBNwE5AVkBWAE5AVgBOAE5AToBWgE5AVoBWQE6ATsBWwE6AVsBWgE7ATwBXAE7AVwBWwE8AT0BXQE8AV0BXAE9AT4BXgE9AV4BXQE+AT8BXwE+AV8BXgE/AUABYAE/AWABXwFAASIBQgFAAUIBYAFBAWEBYgFBAWIBQgFDAWMBYQFDAWEBQQFEAWQBYwFEAWMBQwFFAWUBZAFFAWQBRAFGAWYBZQFGAWUBRQFHAWcBZgFHAWYBRgFIAWgBZwFIAWcBRwFJAWkBaAFJAWgBSAFJAUoBagFJAWoBaQFKAUsBawFKAWsBagFLAUwBbAFLAWwBawFMAU0BbQFMAW0BbAFNAU4BbgFNAW4BbQFOAU8BbwFOAW8BbgFPAVABcAFPAXABbwFQAVEBcQFQAXEBcAFSAXIBcQFSAXEBUQFTAXMBcgFTAXIBUgFUAXQBcwFUAXMBUwFVAXUBdAFVAXQBVAFWAXYBdQFWAXUBVQFXAXcBdgFXAXYBVgFYAXgBdwFYAXcBVwFZAXkBeAFZAXgBWAFZAVoBegFZAXoBeQFaAVsBewFaAXsBegFbAVwBfAFbAXwBewFcAV0BfQFcAX0BfAFdAV4BfgFdAX4BfQFeAV8BfwFeAX8BfgFfAWABgAFfAYABfwFgAUIBYgFgAWIBgAFhAYEBggFhAYIBYgFjAYMBgQFjAYEBYQFkAYQBgwFkAYMBYwFlAYUBhAFlAYQBZAFmAYYBhQFmAYUBZQFnAYcBhgFnAYYBZgFoAYgBhwFoAYcBZwFpAYkBiAFpAYgBaAFpAWoBigFpAYoBiQFqAWsBiwFqAYsBigFrAWwBjAFrAYwBiwFsAW0BjQFsAY0BjAFtAW4BjgFtAY4BjQFuAW8BjwFuAY8BjgFvAXABkAFvAZABjwFwAXEBkQFwAZEBkAFyAZIBkQFyAZEBcQFzAZMBkgFzAZIBcgF0AZQBkwF0AZMBcwF1AZUBlAF1AZQBdAF2AZYBlQF2AZUBdQF3AZcBlgF3AZYBdgF4AZgBlwF4AZcBdwF5AZkBmAF5AZgBeAF5AXoBmgF5AZoBmQF6AXsBmwF6AZsBmgF7AXwBnAF7AZwBmwF8AX0BnQF8AZ0BnAF9AX4BngF9AZ4BnQF+AX8BnwF+AZ8BngF/AYABoAF/AaABnwGAAWIBggGAAYIBoAGBAaEBogGBAaIBggGDAaMBoQGDAaEBgQGEAaQBowGEAaMBgwGFAaUBpAGFAaQBhAGGAaYBpQGGAaUBhQGHAacBpgGHAaYBhgGIAagBpwGIAacBhwGJAakBqAGJAagBiAGJAYoBqgGJAaoBqQGKAYsBqwGKAasBqgGLAYwBrAGLAawBqwGMAY0BrQGMAa0BrAGNAY4BrgGNAa4BrQGOAY8BrwGOAa8BrgGPAZABsAGPAbABrwGQAZEBsQGQAbEBsAGSAbIBsQGSAbEBkQGTAbMBsgGTAbIBkgGUAbQBswGUAbMBkwGVAbUBtAGVAbQBlAGWAbYBtQGWAbUBlQGXAbcBtgGXAbYBlgGYAbgBtwGYAbcBlwGZAbkBuAGZAbgBmAGZAZoBugGZAboBuQGaAZsBuwGaAbsBugGbAZwBvAGbAbwBuwGcAZ0BvQGcAb0BvAGdAZ4BvgGdAb4BvQGeAZ8BvwGeAb8BvgGfAaABwAGfAcABvwGgAYIBogGgAaIBwAGhAcEBwgGhAcIBogGjAcMBwQGjAcEBoQGkAcQBwwGkAcMBowGlAcUBxAGlAcQBpAGmAcYBxQGmAcUBpQGnAccBxgGnAcYBpgGoAcgBxwGoAccBpwGpAckByAGpAcgBqAGpAaoBygGpAcoByQGqAasBywGqAcsBygGrAawBzAGrAcwBywGsAa0BzQGsAc0BzAGtAa4BzgGtAc4BzQGuAa8BzwGuAc8BzgGvAbAB0AGvAdABzwGwAbEB0QGwAdEB0AGyAdIB0QGyAdEBsQGzAdMB0gGzAdIBsgG0AdQB0wG0AdMBswG1AdUB1AG1AdQBtAG2AdYB1QG2AdUBtQG3AdcB1gG3AdYBtgG4AdgB1wG4AdcBtwG5AdkB2AG5AdgBuAG5AboB2gG5AdoB2QG6AbsB2wG6AdsB2gG7AbwB3AG7AdwB2wG8Ab0B3QG8Ad0B3AG9Ab4B3gG9Ad4B3QG+Ab8B3wG+Ad8B3gG/AcAB4AG/AeAB3wHAAaIBwgHAAcIB4AHhAcIBwQHhAcEBwwHhAcMBxAHhAcQBxQHhAcUBxgHhAcYBxwHhAccByAHhAcgByQHhAckBygHhAcoBywHhAcsBzAHhAcwBzQHhAc0BzgHhAc4BzwHhAc8B0AHhAdAB0QHhAdEB0gHhAdIB0wHhAdMB1AHhAdQB1QHhAdUB1gHhAdYB1wHhAdcB2AHhAdgB2QHhAdkB2gHhAdoB2wHhAdsB3AHhAdwB3QHhAd0B3gHhAd4B3wHhAd8B4AHhAeABwgE=",
    "core": "PgE4/8SM9AEBAMSM9AEMAby3mAh++by3mAjIAMSM8gGaCLy3mAjlAMSMKgH5Dby3gAblAMSMKgEBAcSMYwClDby39P75Dby3gAYeAcSMnP9RDby3aPceAcSMnP/IAMSMOP+CBry3oPZRDby3aPf//8SMOP/0/ry3oPY2/8SMOP9m97y3oPbj/sSMn/+Y8ry3gPnj/sSMn////sSMZgBE8ry3DAGY8ry3gPkc/8SMLQHw8by3mAgc/8SMLQHw8by3mAjbAMQJuAt99cQJuAs4DMQJuAupFcQJBgo7FMQJv/6pFcQJBgrNEsQJefODCsQJ/O/NEsQJefMl/8QJ/O/I88QJ/O/87MQJK/XI88QJ/O+O68QJcgD87MQJK/Ug6sQJuAsg6sQJuAvk/4A+/AiS9oA+/Ag2CYA+/AiIEoA+/AgKEoA+6f+IEoA+/AhPEYA+n/ZuCYA+EPVPEYA+n/YcAIA+EPXI88QJ/O/K9oA+EPW17oA+Z/b77YA+sf+17oA+Z/ZA7YA+/AhA7YA+/AiGAPBVFAXF+/BVFAVHBfBVFAXyCPBVCATHCPBVSP/yCPBVCAScCPBViPo7BPBVJPqcCPBViPp6//BVJPq5+vBVJPpb9/BVlPsv9/BVVABb9/BVlPsE9/BVFAUE9/BVFAX//sSMZgDj/sSMn/82/8SMOP8c/8SMLQE4/8SM9AH//8SMOP/IAMSMOP8eAcSMnP8BAcSMYwDlAMSMKgHIAMSM8gEBAMSM9AGGAPBVFAVHBfBVFAXyCPBVCATF+/BVFAUE9/BVFAXHCPBVSP+cCPBViPo7BPBVJPp6//BVJPq5+vBVJPpb9/BVlPsv9/BVVAAAAAEAAgAAAAIAAwAEAAUAAgAEAAIAAQAGAAcABQAGAAUABAAIAAkACgAIAAoACwAMAA0ACgAMAAoACQAOAA8AEAAOABAAEQAPABIAEwAPABMAEAAUABUAEwAUABMAEgAWABcAFQAWABUAFAAYABkAGgAYABoAGwAcAB0AGgAcABoAGQAeAAAAAwAeAAMAHwADAAIAIAADACAAIQAFACIAIAAFACAAAgAHACMAIgAHACIABQALAAoAJAALACQAJQANACYAJAANACQACgARABAAJwARACcAKAAQABMAKQAQACkAJwAVACoAKQAVACkAEwAXACsALAAXACwAFQAbABoALQAbAC0ALgAdAC8ALQAdAC0AGgAfAAMAIQAfACEAMAAgADEAMgAgADIAIQAgACIAMwAgADMAMQAiACMANAAiADQAMwAkADUANgAkADYAJQAkACYANwAkADcANQAnADgAOQAnADkAKAApADoAOAApADgAJwApADsAPAApADwAOgAqACsAPQAqAD0APAAtAD4APwAtAD8ALgAtAC8AQAAtAEAAPgAhADIAQQAhAEEAMAAxAEIAQwAxAEMAMgAxADMARAAxAEQAQgAzADQARQAzAEUARAA1AEYARwA1AEcANgA1ADcASAA1AEgARgA4AEkASgA4AEoAOQA6AEsASQA6AEkAOAA6ADwATAA6AEwASwA8AD0ATQA8AE0ATAA+AE4ATwA+AE8APwA+AEAAUAA+AFAATgAyAEMAUQAyAFEAQQBSAFMAVABVAFIAVABWAFUAVABWAFQAVwBWAFcAWABWAFgAWQBWAFkAWgBWAFoAWwBWAFsAXABcAF0AVgBeAF8AYABhAF4AYABiAGEAYABiAGAAYwBiAGMAZABiAGQAZQBiAGUAZgBiAGYAZwBnAGgAaQBnAGkAYgA=",
    "engine_left": "kABA7aw/cu2G6x5Gcu2G6x5GdhZA7aw/dhbO5tZKcu3O5tZKdhZc4JBMcu1c4JBMdhbq2dZKcu3q2dZKdhYy1R5Gcu0y1R5GdhZ406w/cu1406w/dhYy1To5cu0y1To5dhbq2YI0cu3q2YI0dhZc4Mgycu1c4MgydhbO5oI0cu3O5oI0dhaG6zo5cu2G6zo5dhZA7aw/cu2G6zo5cu3O5oI0cu1c4Mgycu3q2YI0cu0y1To5cu1406w/cu0y1R5Gcu3q2dZKcu1c4JBMcu3O5tZKcu2G6x5Gcu2G6zo5dhZA7aw/dhaG6x5GdhbO5tZKdhZc4JBMdhbq2dZKdhYy1R5GdhZ406w/dhYy1To5dhbq2YI0dhZc4MgydhbO5oI0dhYAAAEAAgAAAAIAAwABAAQABQABAAUAAgAEAAYABwAEAAcABQAGAAgACQAGAAkABwAIAAoACwAIAAsACQAKAAwADQAKAA0ACwAMAA4ADwAMAA8ADQAOABAAEQAOABEADwAQABIAEwAQABMAEQASABQAFQASABUAEwAUABYAFwAUABcAFQAWAAAAAwAWAAMAFwAYABkAGgAYABoAGwAYABsAHAAYABwAHQAYAB0AHgAYAB4AHwAYAB8AIAAYACAAIQAYACEAIgAiACMAGAAkACUAJgAkACYAJwAkACcAKAAkACgAKQAkACkAKgAkACoAKwAkACsALAAkACwALQAkAC0ALgAuAC8AJAA=",
    "engine_right": "kACILKw/cu3OKh5Gcu3OKh5GdhaILKw/dhYWJtZKcu0WJtZKdhakH5BMcu2kH5BMdhYyGdZKcu0yGdZKdhZ6FB5Gcu16FB5GdhbAEqw/cu3AEqw/dhZ6FDo5cu16FDo5dhYyGYI0cu0yGYI0dhakH8gycu2kH8gydhYWJoI0cu0WJoI0dhbOKjo5cu3OKjo5dhaILKw/cu3OKjo5cu0WJoI0cu2kH8gycu0yGYI0cu16FDo5cu3AEqw/cu16FB5Gcu0yGdZKcu2kH5BMcu0WJtZKcu3OKh5Gcu3OKjo5dhaILKw/dhbOKh5GdhYWJtZKdhakH5BMdhYyGdZKdhZ6FB5GdhbAEqw/dhZ6FDo5dhYyGYI0dhakH8gydhYWJoI0dhYAAAEAAgAAAAIAAwABAAQABQABAAUAAgAEAAYABwAEAAcABQAGAAgACQAGAAkABwAIAAoACwAIAAsACQAKAAwADQAKAA0ACwAMAA4ADwAMAA8ADQAOABAAEQAOABEADwAQABIAEwAQABMAEQASABQAFQASABUAEwAUABYAFwAUABcAFQAWAAAAAwAWAAMAFwAYABkAGgAYABoAGwAYABsAHAAYABwAHQAYAB0AHgAYAB4AHwAYAB8AIAAYACAAIQAYACEAIgAiACMAGAAkACUAJgAkACYAJwAkACcAKAAkACgAKQAkACkAKgAkACoAKwAkACsALAAkACwALQAkAC0ALgAuAC8AJAA=",
    "gun_left": "SABcxzgY6ANkzjgY6ANkzjgY4PxcxzgY4Pxcx9jc6ANcx9jc4Pxkztjc4Pxkztjc6ANcx9jc6ANkztjc6ANkzjgY6ANcxzgY6ANkztjc4Pxcx9jc4PxcxzgY4PxkzjgY4Pxcx9jc4Pxcx9jc6ANcxzgY6ANcxzgY4Pxkztjc6ANkztjc4PxkzjgY4PxkzjgY6AMAAAEAAgAAAAIAAwAEAAUABgAEAAYABwAIAAkACgAIAAoACwAMAA0ADgAMAA4ADwAQABEAEgAQABIAEwAUABUAFgAUABYAFwA=",
    "gun_right": "SACcMTgY6AOkODgY6AOkODgY4PycMTgY4PycMdjc6AOcMdjc4PykONjc4PykONjc6AOcMdjc6AOkONjc6AOkODgY6AOcMTgY6AOkONjc4PycMdjc4PycMTgY4PykODgY4PycMdjc4PycMdjc6AOcMTgY6AOcMTgY4PykONjc6AOkONjc4PykODgY4PykODgY6AMAAAEAAgAAAAIAAwAEAAUABgAEAAYABwAIAAkACgAIAAoACwAMAA0ADgAMAA4ADwAQABEAEgAQABIAEwAUABUAFgAUABYAFwA=",
    "gun_tip_left": "kACZzm7dRP2Zzm7dhAMsz0jbhAMsz0jbRP0GzQHfRP0GzQHfhAPgypTfRP3gypTfhAO6yAHfRP26yAHfhAMnx27dRP0nx27dhAOUxkjbRP2UxkjbhAMnxyLZRP0nxyLZhAO6yI/XRP26yI/XhAPgyvzWRP3gyvzWhAMGzY/XRP0GzY/XhAOZziLZRP2ZziLZhAMsz0jbRP2ZziLZRP0GzY/XRP3gyvzWRP26yI/XRP0nxyLZRP2UxkjbRP0nx27dRP26yAHfRP3gypTfRP0GzQHfRP2Zzm7dRP2ZziLZhAMsz0jbhAOZzm7dhAMGzQHfhAPgypTfhAO6yAHfhAMnx27dhAOUxkjbhAMnxyLZhAO6yI/XhAPgyvzWhAMGzY/XhAMAAAEAAgAAAAIAAwAEAAUAAQAEAAEAAAAEAAYABwAEAAcABQAGAAgACQAGAAkABwAIAAoACwAIAAsACQAKAAwADQAKAA0ACwAMAA4ADwAMAA8ADQAOABAAEQAOABEADwAQABIAEwAQABMAEQASABQAFQASABUAEwAUABYAFwAUABcAFQAWAAMAAgAWAAIAFwAYABkAGgAYABoAGwAYABsAHAAYABwAHQAYAB0AHgAYAB4AHwAYAB8AIAAYACAAIQAYACEAIgAiACMAGAAkACUAJgAkACYAJwAkACcAKAAkACgAKQAkACkAKgAkACoAKwAkACsALAAkACwALQAkAC0ALgAuAC8AJAA=",
    "gun_tip_right": "kADZOG7dRP3ZOG7dhANsOUjbhANsOUjbRP1GNwHfRP1GNwHfhAMgNZTfRP0gNZTfhAP6MgHfRP36MgHfhANnMW7dRP1nMW7dhAPUMEjbRP3UMEjbhANnMSLZRP1nMSLZhAP6Mo/XRP36Mo/XhAMgNfzWRP0gNfzWhANGN4/XRP1GN4/XhAPZOCLZRP3ZOCLZhANsOUjbRP3ZOCLZRP1GN4/XRP0gNfzWRP36Mo/XRP1nMSLZRP3UMEjbRP1nMW7dRP36MgHfRP0gNZTfRP1GNwHfRP3ZOG7dRP3ZOCLZhANsOUjbhAPZOG7dhANGNwHfhAMgNZTfhAP6MgHfhANnMW7dhAPUMEjbhANnMSLZhAP6Mo/XhAMgNfzWhANGN4/XhAMAAAEAAgAAAAIAAwAEAAUAAQAEAAEAAAAEAAYABwAEAAcABQAGAAgACQAGAAkABwAIAAoACwAIAAsACQAKAAwADQAKAA0ACwAMAA4ADwAMAA8ADQAOABAAEQAOABEADwAQABIAEwAQABMAEQASABQAFQASABUAEwAUABYAFwAUABcAFQAWAAMAAgAWAAIAFwAYABkAGgAYABoAGwAYABsAHAAYABwAHQAYAB0AHgAYAB4AHwAYAB8AIAAYACAAIQAYACEAIgAiACMAGAAkACUAJgAkACYAJwAkACcAKAAkACgAKQAkACkAKgAkACoAKwAkACsALAAkACwALQAkAC0ALgAuAC8AJAA=",
    "nozzle_left": "AAPc7IxV1P6f7PxX1P6f7PxXFAXc7IxVFAUs6U1X1P5Y6YxV1P5Y6YxVFAUs6U1XFAXc7IxVFAWf7PxXFAUs6U1XFAVY6YxVFAXc7IxV1P5Y6YxV1P4s6U1X1P6f7PxX1P7o61Va1P7o61VaFAWp6PxY1P6p6PxYFAXo61VaFAWp6PxYFAXo61Va1P6p6PxY1P7B6n5c1P7B6n5cFAXU54paFAXU54pa1P7B6n5cFAXU54paFAXU54pa1P7B6n5c1P4z6WNe1P4z6WNeFAW25uZb1P625uZbFAUz6WNeFAW25uZbFAW25uZb1P4z6WNe1P5O5/Ff1P5O5/FfFAVa5QRd1P5a5QRdFAVO5/FfFAVa5QRdFAVO5/Ff1P5a5QRd1P4l5Rhh1P4l5RhhFAXM49ld1P7M49ldFAUl5RhhFAXM49ldFAUl5Rhh1P7M49ld1P7M4s9h1P7M4s9hFAUd4lxe1P4d4lxeFAXM4s9hFAUd4lxeFAXM4s9h1P4d4lxe1P5c4Axi1P5c4AxiFAVc4Ihe1P5c4IheFAVc4AxiFAVc4IheFAVc4Ihe1P5c4Axi1P7s3c9h1P7s3c9hFAWb3lxe1P6b3lxeFAXs3c9hFAWb3lxeFAXs3c9h1P6b3lxe1P6T2xhh1P6T2xhhFAXs3Nld1P7s3NldFAWT2xhhFAXs3NldFAXs3Nld1P6T2xhh1P5q2fFf1P5q2fFfFAVe2wRd1P5e2wRdFAVq2fFfFAVe2wRdFAVe2wRd1P5q2fFf1P6F12Ne1P6F12NeFAUC2uZb1P4C2uZbFAWF12NeFAUC2uZbFAUC2uZb1P6F12Ne1P731X5c1P731X5cFAXk2Ipa1P7k2IpaFAX31X5cFAXk2IpaFAX31X5c1P7k2Ipa1P7Q1FVa1P7Q1FVaFAUP2PxY1P4P2PxYFAXQ1FVaFAUP2PxYFAXQ1FVa1P4P2PxY1P4Z1PxX1P4Z1PxXFAWM101X1P6M101XFAUZ1PxXFAWM101XFAUZ1PxX1P6M101X1P7c04xV1P7c04xVFAVg14xV1P5g14xVFAXc04xVFAVg14xVFAVg14xV1P7c04xV1P4Z1BxT1P4Z1BxTFAWM18tT1P6M18tTFAUZ1BxTFAWM18tTFAUZ1BxT1P6M18tT1P7Q1MNQ1P7Q1MNQFAUP2BxS1P4P2BxSFAXQ1MNQFAUP2BxSFAUP2BxS1P7Q1MNQ1P731ZpO1P731ZpOFAXk2I5Q1P7k2I5QFAX31ZpOFAXk2I5QFAXk2I5Q1P731ZpO1P6F17VM1P6F17VMFAUC2jJP1P4C2jJPFAWF17VMFAUC2jJPFAUC2jJP1P6F17VM1P5q2SdL1P5q2SdLFAVe2xRO1P5e2xROFAVq2SdLFAVe2xROFAVq2SdL1P5e2xRO1P6T2wBK1P6T2wBKFAXs3D9N1P7s3D9NFAWT2wBKFAXs3D9NFAWT2wBK1P7s3D9N1P7s3UlJ1P7s3UlJFAWb3rxM1P6b3rxMFAXs3UlJFAWb3rxMFAWb3rxM1P7s3UlJ1P5c4AxJ1P5c4AxJFAVc4JBM1P5c4JBMFAVc4AxJFAVc4JBMFAVc4AxJ1P5c4JBM1P7M4klJ1P7M4klJFAUd4rxM1P4d4rxMFAXM4klJFAUd4rxMFAXM4klJ1P4d4rxM1P4l5QBK1P4l5QBKFAXM4z9N1P7M4z9NFAUl5QBKFAXM4z9NFAXM4z9N1P4l5QBK1P5O5ydL1P5O5ydLFAVa5RRO1P5a5RROFAVO5ydLFAVa5RROFAVO5ydL1P5a5RRO1P4z6bVM1P4z6bVMFAW25jJP1P625jJPFAUz6bVMFAW25jJPFAW25jJP1P4z6bVM1P7B6ppO1P7B6ppOFAXU545Q1P7U545QFAXB6ppOFAXU545QFAXB6ppO1P7U545Q1P7o68NQ1P7o68NQFAWp6BxSFAWp6BxS1P7o68NQFAWp6BxSFAWp6BxS1P7o68NQ1P6f7BxT1P6f7BxTFAUs6ctT1P4s6ctTFAWf7BxTFAUs6ctTFAUs6ctT1P6f7BxT1P4AAAEAAgAAAAIAAwAEAAUABgAEAAYABwAIAAkACgAIAAoACwAMAA0ADgAMAA4ADwABABAAEQABABEAAgASAAQABwASAAcAEwAJABQAFQAJABUACgAWAA8ADgAWAA4AFwAQABgAGQAQABkAEQASABMAGgASABoAGwAUABwAHQAUAB0AFQAWABcAHgAWAB4AHwAYACAAIQAYACEAGQAiABsAGgAiABoAIwAcACQAJQAcACUAHQAfAB4AJgAfACYAJwAgACgAKQAgACkAIQAqACIAIwAqACMAKwAsAC0AJQAsACUAJAAuACcAJgAuACYALwAoADAAMQAoADEAKQAyACoAKwAyACsAMwA0ADUALQA0AC0ALAA2AC4ALwA2AC8ANwAwADgAOQAwADkAMQA6ADIAMwA6ADMAOwA8AD0ANQA8ADUANAA+ADYANwA+ADcAPwA4AEAAQQA4AEEAOQBCADoAOwBCADsAQwA8AEQARQA8AEUAPQA+AD8ARgA+AEYARwBAAEgASQBAAEkAQQBKAEIAQwBKAEMASwBMAE0ARQBMAEUARABOAEcARgBOAEYATwBIAFAAUQBIAFEASQBSAEoASwBSAEsAUwBMAFQAVQBMAFUATQBOAE8AVgBOAFYAVwBQAFgAWQBQAFkAUQBaAFIAUwBaAFMAWwBUAFwAXQBUAF0AVQBXAFYAXgBXAF4AXwBYAGAAYQBYAGEAWQBiAFoAWwBiAFsAYwBcAGQAZQBcAGUAXQBfAF4AZgBfAGYAZwBgAGgAaQBgAGkAYQBqAGIAYwBqAGMAawBsAG0AZQBsAGUAZABuAGcAZgBuAGYAbwBoAHAAcQBoAHEAaQByAGoAawByAGsAcwB0AHUAbQB0AG0AbAB2AG4AbwB2AG8AdwB4AHkAcQB4AHEAcAB6AHIAcwB6AHMAewB8AH0AdQB8AHUAdAB+AHYAdwB+AHcAfwB4AIAAgQB4AIEAeQCCAHoAewCCAHsAgwB8AIQAhQB8AIUAfQB+AH8AhgB+AIYAhwCAAIgAiQCAAIkAgQCKAIIAgwCKAIMAiwCMAI0AhQCMAIUAhACOAIcAhgCOAIYAjwCQAJEAiQCQAIkAiACSAIoAiwCSAIsAkwCMAJQAlQCMAJUAjQCOAI8AlgCOAJYAlwCQAJgAmQCQAJkAkQCaAJIAkwCaAJMAmwCUAJwAnQCUAJ0AlQCXAJYAngCXAJ4AnwCYAKAAoQCYAKEAmQCiAJoAmwCiAJsAowCcAKQApQCcAKUAnQCfAJ4ApgCfAKYApwCgAKgAqQCgAKkAoQCqAKIAowCqAKMAqwCsAK0ApQCsAKUApACuAKcApgCuAKYArwCoALAAsQCoALEAqQCyAKoAqwCyAKsAswC0ALUArQC0AK0ArAC2AK4ArwC2AK8AtwCwALgAuQCwALkAsQC6ALIAswC6ALMAuwC0ALwAvQC0AL0AtQC2ALcAvgC2AL4AvwC4AMAAwQC4AMEAuQDCALoAuwDCALsAwwDEAMUAvQDEAL0AvADGAL8AvgDGAL4AxwDAAMgAyQDAAMkAwQDKAMIAwwDKAMMAywDMAM0AxQDMAMUAxADOAMYAxwDOAMcAzwDIANAA0QDIANEAyQDSAMoAywDSAMsA0wDMANQA1QDMANUAzQDOAM8A1gDOANYA1wDQANgA2QDQANkA0QDaANIA0wDaANMA2wDcAN0A1QDcANUA1ADeANcA1gDeANYA3wDYAOAA4QDYAOEA2QDiANoA2wDiANsA4wDcAOQA5QDcAOUA3QDeAN8A5gDeAOYA5wDgAOgA6QDgAOkA4QDqAOIA4wDqAOMA6wDsAO0A5QDsAOUA5ADuAOcA5gDuAOYA7wDoAPAA8QDoAPEA6QDqAOsA8gDqAPIA8wDsAPQA9QDsAPUA7QDuAO8A9gDuAPYA9wDwAPgA+QDwAPkA8QD6APMA8gD6APIA+wD0APwA/QD0AP0A9QD3APYA/gD3AP4A/wD4AAAAAwD4AAMA+QAFAPoA+wAFAPsABgD8AAgACwD8AAsA/QD/AP4ADQD/AA0ADAA=",
    "nozzle_right": "AAMkLIxV1P7nK/xX1P7nK/xXFAUkLIxVFAV0KE1X1P6gKIxV1P6gKIxVFAV0KE1XFAXnK/xXFAV0KE1XFAWgKIxVFAUkLIxVFAXnK/xX1P4kLIxV1P6gKIxV1P50KE1X1P4wK1Va1P4wK1VaFAXxJ/xY1P7xJ/xYFAUwK1VaFAXxJ/xYFAXxJ/xY1P4wK1Va1P4JKn5c1P4JKn5cFAUcJ4paFAUcJ4pa1P4JKn5cFAUcJ4paFAUcJ4pa1P4JKn5c1P57KGNe1P57KGNeFAX+JeZb1P7+JeZbFAV7KGNeFAX+JeZbFAX+JeZb1P57KGNe1P6WJvFf1P6WJvFfFAWiJARd1P6iJARdFAWWJvFfFAWiJARdFAWWJvFf1P6iJARd1P5tJBhh1P5tJBhhFAUUI9ld1P4UI9ldFAVtJBhhFAUUI9ldFAVtJBhh1P4UI9ld1P4UIs9h1P4UIs9hFAVlIVxe1P5lIVxeFAUUIs9hFAVlIVxeFAUUIs9h1P5lIVxe1P6kHwxi1P6kHwxiFAWkH4he1P6kH4heFAWkHwxiFAWkH4heFAWkH4he1P6kHwxi1P40Hc9h1P40Hc9hFAXjHVxe1P7jHVxeFAU0Hc9hFAXjHVxeFAU0Hc9h1P7jHVxe1P7bGhhh1P7bGhhhFAU0HNld1P40HNldFAXbGhhhFAU0HNldFAU0HNld1P7bGhhh1P6yGPFf1P6yGPFfFAWmGgRd1P6mGgRdFAWyGPFfFAWmGgRdFAWmGgRd1P6yGPFf1P7NFmNe1P7NFmNeFAVKGeZb1P5KGeZbFAXNFmNeFAVKGeZbFAVKGeZb1P7NFmNe1P4/FX5c1P4/FX5cFAUsGIpa1P4sGIpaFAU/FX5cFAUsGIpaFAU/FX5c1P4sGIpa1P4YFFVa1P4YFFVaFAVXF/xY1P5XF/xYFAUYFFVaFAVXF/xYFAUYFFVa1P5XF/xY1P5hE/xX1P5hE/xXFAXUFk1X1P7UFk1XFAVhE/xXFAXUFk1XFAVhE/xX1P7UFk1X1P4kE4xV1P4kE4xVFAWoFoxV1P6oFoxVFAUkE4xVFAWoFoxVFAUkE4xV1P6oFoxV1P5hExxT1P5hExxTFAXUFstT1P7UFstTFAVhExxTFAXUFstTFAXUFstT1P5hExxT1P4YFMNQ1P4YFMNQFAVXFxxS1P5XFxxSFAUYFMNQFAVXFxxSFAVXFxxS1P4YFMNQ1P4/FZpO1P4/FZpOFAUsGI5Q1P4sGI5QFAU/FZpOFAUsGI5QFAUsGI5Q1P4/FZpO1P7NFrVM1P7NFrVMFAVKGTJP1P5KGTJPFAXNFrVMFAVKGTJPFAVKGTJP1P7NFrVM1P6yGCdL1P6yGCdLFAWmGhRO1P6mGhROFAWyGCdLFAWmGhROFAWyGCdL1P6mGhRO1P7bGgBK1P7bGgBKFAU0HD9N1P40HD9NFAXbGgBKFAU0HD9NFAXbGgBK1P40HD9N1P40HUlJ1P40HUlJFAXjHbxM1P7jHbxMFAU0HUlJFAXjHbxMFAXjHbxM1P40HUlJ1P6kHwxJ1P6kHwxJFAWkH5BM1P6kH5BMFAWkHwxJFAWkH5BMFAWkHwxJ1P6kH5BM1P4UIklJ1P4UIklJFAVlIbxM1P5lIbxMFAUUIklJFAVlIbxMFAUUIklJ1P5lIbxM1P5tJABK1P5tJABKFAUUIz9N1P4UIz9NFAVtJABKFAUUIz9NFAUUIz9N1P5tJABK1P6WJidL1P6WJidLFAWiJBRO1P6iJBROFAWWJidLFAWiJBROFAWWJidL1P6iJBRO1P57KLVM1P57KLVMFAX+JTJP1P7+JTJPFAV7KLVMFAX+JTJPFAX+JTJP1P57KLVM1P4JKppO1P4JKppOFAUcJ45Q1P4cJ45QFAUJKppOFAUcJ45QFAUJKppO1P4cJ45Q1P4wK8NQ1P4wK8NQFAXxJxxSFAXxJxxS1P4wK8NQFAXxJxxSFAUwK8NQ1P7xJxxS1P7nKxxT1P7nKxxTFAV0KMtT1P50KMtTFAXnKxxTFAV0KMtTFAV0KMtT1P7nKxxT1P4AAAEAAgAAAAIAAwAEAAUABgAEAAYABwAIAAkACgAIAAoACwAMAA0ADgAMAA4ADwABABAAEQABABEAAgASAAQABwASAAcAEwAIABQAFQAIABUACQAMAA8AFgAMABYAFwAQABgAGQAQABkAEQASABMAGgASABoAGwAUABwAHQAUAB0AFQAXABYAHgAXAB4AHwAYACAAIQAYACEAGQAiABsAGgAiABoAIwAcACQAJQAcACUAHQAfAB4AJgAfACYAJwAgACgAKQAgACkAIQAqACIAIwAqACMAKwAsAC0AJQAsACUAJAAuACcAJgAuACYALwAoADAAMQAoADEAKQAyACoAKwAyACsAMwA0ADUALQA0AC0ALAA2AC4ALwA2AC8ANwAwADgAOQAwADkAMQA6ADIAMwA6ADMAOwA8AD0ANQA8ADUANAA+ADYANwA+ADcAPwA4AEAAQQA4AEEAOQBCADoAOwBCADsAQwA8AEQARQA8AEUAPQA+AD8ARgA+AEYARwBAAEgASQBAAEkAQQBKAEIAQwBKAEMASwBMAE0ARQBMAEUARABOAEcARgBOAEYATwBIAFAAUQBIAFEASQBSAEoASwBSAEsAUwBMAFQAVQBMAFUATQBOAE8AVgBOAFYAVwBQAFgAWQBQAFkAUQBaAFIAUwBaAFMAWwBUAFwAXQBUAF0AVQBXAFYAXgBXAF4AXwBYAGAAYQBYAGEAWQBiAFoAWwBiAFsAYwBcAGQAZQBcAGUAXQBfAF4AZgBfAGYAZwBgAGgAaQBgAGkAYQBqAGIAYwBqAGMAawBsAG0AZQBsAGUAZABuAGcAZgBuAGYAbwBoAHAAcQBoAHEAaQByAGoAawByAGsAcwB0AHUAbQB0AG0AbAB2AG4AbwB2AG8AdwB4AHkAcQB4AHEAcAB6AHIAcwB6AHMAewB0AHwAfQB0AH0AdQB+AHYAdwB+AHcAfwB4AIAAgQB4AIEAeQCCAHoAewCCAHsAgwCEAIUAfQCEAH0AfACGAH4AfwCGAH8AhwCAAIgAiQCAAIkAgQCKAIIAgwCKAIMAiwCEAIwAjQCEAI0AhQCGAIcAjgCGAI4AjwCQAJEAiQCQAIkAiACSAIoAiwCSAIsAkwCMAJQAlQCMAJUAjQCPAI4AlgCPAJYAlwCQAJgAmQCQAJkAkQCaAJIAkwCaAJMAmwCUAJwAnQCUAJ0AlQCXAJYAngCXAJ4AnwCYAKAAoQCYAKEAmQCiAJoAmwCiAJsAowCcAKQApQCcAKUAnQCfAJ4ApgCfAKYApwCgAKgAqQCgAKkAoQCqAKIAowCqAKMAqwCsAK0ApQCsAKUApACuAKcApgCuAKYArwCoALAAsQCoALEAqQCyAKoAqwCyAKsAswC0ALUArQC0AK0ArAC2AK4ArwC2AK8AtwCwALgAuQCwALkAsQC6ALIAswC6ALMAuwC0ALwAvQC0AL0AtQC2ALcAvgC2AL4AvwC4AMAAwQC4AMEAuQDCALoAuwDCALsAwwDEAMUAvQDEAL0AvADGAL8AvgDGAL4AxwDAAMgAyQDAAMkAwQDKAMIAwwDKAMMAywDMAM0AxQDMAMUAxADOAMYAxwDOAMcAzwDIANAA0QDIANEAyQDSAMoAywDSAMsA0wDMANQA1QDMANUAzQDOAM8A1gDOANYA1wDQANgA2QDQANkA0QDaANIA0wDaANMA2wDcAN0A1QDcANUA1ADeANcA1gDeANYA3wDYAOAA4QDYAOEA2QDiANoA2wDiANsA4wDcAOQA5QDcAOUA3QDeAN8A5gDeAOYA5wDgAOgA6QDgAOkA4QDqAOIA4wDqAOMA6wDsAO0A5QDsAOUA5ADuAOcA5gDuAOYA7wDoAPAA8QDoAPEA6QDqAOsA8gDqAPIA8wD0APUA7QD0AO0A7AD2AO4A7wD2AO8A9wDwAPgA+QDwAPkA8QD6APMA8gD6APIA+wD0APwA/QD0AP0A9QD2APcA/gD2AP4A/wD4AAAAAwD4AAMA+QAFAPoA+wAFAPsABgD8AAsACgD8AAoA/QD/AP4ADgD/AA4ADQA=",
    "rocket_1": "kAC04qgW+PgG4jIZ+PgG4jIZABm04qgWABkq4A4b+Pgq4A4bABmg3bwb+Pig3bwbABkW2w4b+PgW2w4bABk62TIZ+Pg62TIZABmM2KgW+PiM2KgWABk62R4U+Pg62R4UABkW20IS+PgW20ISABmg3ZQR+Pig3ZQRABkq4EIS+Pgq4EISABkG4h4U+PgG4h4UABm04qgW+PgG4h4U+Pgq4EIS+Pig3ZQR+PgW20IS+Pg62R4U+PiM2KgW+Pg62TIZ+PgW2w4b+Pig3bwb+Pgq4A4b+PgG4jIZ+PgG4h4UABm04qgWABkG4jIZABkq4A4bABmg3bwbABkW2w4bABk62TIZABmM2KgWABk62R4UABkW20ISABmg3ZQRABkq4EISABkAAAEAAgAAAAIAAwABAAQABQABAAUAAgAEAAYABwAEAAcABQAGAAgACQAGAAkABwAIAAoACwAIAAsACQAKAAwADQAKAA0ACwAMAA4ADwAMAA8ADQAOABAAEQAOABEADwAQABIAEwAQABMAEQASABQAFQASABUAEwAUABYAFwAUABcAFQAWAAAAAwAWAAMAFwAYABkAGgAYABoAGwAYABsAHAAYABwAHQAYAB0AHgAYAB4AHwAYAB8AIAAYACAAIQAYACEAIgAiACMAGAAkACUAJgAkACYAJwAkACcAKAAkACgAKQAkACkAKgAkACoAKwAkACsALAAkACwALQAkAC0ALgAuAC8AJAA=",
    "rocket_2": "kAB0J6gW+PjGJjIZ+PjGJjIZABl0J6gWABnqJA4b+PjqJA4bABlgIrwb+PhgIrwbABnWHw4b+PjWHw4bABn6HTIZ+Pj6HTIZABlMHagW+PhMHagWABn6HR4U+Pj6HR4UABnWH0IS+PjWH0ISABlgIpQR+PhgIpQRABnqJEIS+PjqJEISABnGJh4U+PjGJh4UABl0J6gW+PjGJh4U+PjqJEIS+PhgIpQR+PjWH0IS+Pj6HR4U+PhMHagW+Pj6HTIZ+PjWHw4b+PhgIrwb+PjqJA4b+PjGJjIZ+PjGJh4UABl0J6gWABnGJjIZABnqJA4bABlgIrwbABnWHw4bABn6HTIZABlMHagWABn6HR4UABnWH0ISABlgIpQRABnqJEISABkAAAEAAgAAAAIAAwABAAQABQABAAUAAgAEAAYABwAEAAcABQAGAAgACQAGAAkABwAIAAoACwAIAAsACQAKAAwADQAKAA0ACwAMAA4ADwAMAA8ADQAOABAAEQAOABEADwAQABIAEwAQABMAEQASABQAFQASABUAEwAUABYAFwAUABcAFQAWAAAAAwAWAAMAFwAYABkAGgAYABoAGwAYABsAHAAYABwAHQAYAB0AHgAYAB4AHwAYAB8AIAAYACAAIQAYACEAIgAiACMAGAAkACUAJgAkACYAJwAkACcAKAAkACgAKQAkACkAKgAkACoAKwAkACsALAAkACwALQAkAC0ALgAuAC8AJAA=",
    "tail_left": "VAAA56hI0vYwxrBP0vYwxrBPVvoA56hIVvowxrBP0vZEy6BB0vZEy6BBVvowxrBPVvqQ6KAo0vaQ6KAoVvqw6yAc0vaw6yAcVvqQ6KAoVvqQ6KAo0vaw6yAc0vYA56hI0vYA56hIVvqw6yAcVvoA56hI0vaw6yAc0vaQ6KAo0vZEy6BB0vYwxrBP0vYA56hIVvowxrBPVvpEy6BBVvqQ6KAoVvqw6yAcVvoAAAEAAgAAAAIAAwAEAAUABgAEAAYABwAFAAgACQAFAAkABgAKAAsADAAKAAwADQAOAA8AEAAOABAAEQASABMAFAASABQAFQAVABYAEgAXABgAGQAXABkAGgAXABoAGwA=",
    "tail_right": "VABQFCAc0vZwF6Ao0vZwF6AoVvpQFCAcVvpwF6Ao0va8NKBB0va8NKBBVvpwF6AoVvrQObBP0vbQObBPVvrQObBP0vYAGahI0vYAGahIVvrQObBPVvoAGahI0vZQFCAc0vZQFCAcVvoAGahIVvoAGahI0vbQObBP0va8NKBB0vZwF6Ao0vZQFCAc0vYAGahIVvpQFCAcVvpwF6AoVvq8NKBBVvrQObBPVvoAAAEAAgAAAAIAAwAEAAUABgAEAAYABwAFAAgACQAFAAkABgAKAAsADAAKAAwADQAOAA8AEAAOABAAEQASABMAFAASABQAFQASABUAFgAXABgAGQAXABkAGgAaABsAFwA=",
    "wing_left": "ZgBA7VQ9fPxEyyA1fPxEyyA1hANA7VQ9hAOEnzBDfPyEnzBDhAOkibg9fPykibg9hAM0pGgQfPw0pGgQhAOkibg9hAOkibg9fPwk4UDtfPwk4UDthAM071jpfPw071jphAM071jpfPxA7VQ9fPxA7VQ9hAM071jphANA7VQ9fPw071jpfPwk4UDtfPw0pGgQfPykibg9fPyEnzBDfPxEyyA1fPw071jphANA7VQ9hANEyyA1hAOEnzBDhAOkibg9hAM0pGgQhAMk4UDthAMAAAEAAgAAAAIAAwABAAQABQABAAUAAgAEAAYABwAEAAcABQAIAAkACgAIAAoACwAIAAwADQAIAA0ACQAMAA4ADwAMAA8ADQAQABEAEgAQABIAEwAUABUAFgAUABYAFwAXABgAGQAXABkAGgAXABoAFAAbABwAHQAbAB0AHgAbAB4AHwAbAB8AIAAgACEAGwA=",
    "wing_line_left": "QgD0nQwX8vn0nQwX5vsMmmAi5vsMmmAi8vn0nQwX8vmg3bjy8vmg3bjy5vv0nQwX5vuc5mzu8vmc5mzu5vuc5mzu8vkMmmAi8vkMmmAi5vuc5mzu5vug3bjy8vn0nQwX8vkMmmAi8vmc5mzu8vkMmmAi5vv0nQwX5vug3bjy5vuc5mzu5vsAAAEAAgAAAAIAAwAEAAUABgAEAAYABwAFAAgACQAFAAkABgAKAAsADAAKAAwADQAOAA8AEAAOABAAEQASABMAFAASABQAFQA=",
    "wing_line_right": "QgBkGWzu8vlgIrjy8vlgIrjy5vtkGWzu5vsMYgwX8vkMYgwX5vsMYgwX8vn0ZWAi8vn0ZWAi5vsMYgwX5vv0ZWAi8vlkGWzu8vlkGWzu5vv0ZWAi5vv0ZWAi8vkMYgwX8vlgIrjy8vlkGWzu8vlgIrjy5vsMYgwX5vv0ZWAi5vtkGWzu5vsAAAEAAgAAAAIAAwABAAQABQABAAUAAgAGAAcACAAGAAgACQAKAAsADAAKAAwADQAOAA8AEAAOABAAEQASABMAFAASABQAFQA=",
    "wing_right": "ZgDMEFjpfPzcHkDtfPzcHkDthAPMEFjphAPMW2gQfPzMW2gQhANcdrg9fPxcdrg9hANcdrg9fPx8YDBDfPx8YDBDhANcdrg9hAO8NCA1fPy8NCA1hAPAElQ9fPzAElQ9hAPAElQ9fPzMEFjpfPzMEFjphAPAElQ9hAPMEFjpfPzAElQ9fPy8NCA1fPx8YDBDfPxcdrg9fPzMW2gQfPzcHkDtfPzAElQ9hAPMEFjphAPcHkDthAPMW2gQhANcdrg9hAN8YDBDhAO8NCA1hAMAAAEAAgAAAAIAAwABAAQABQABAAUAAgAEAAYABwAEAAcABQAIAAkACgAIAAoACwAJAAwADQAJAA0ACgAMAA4ADwAMAA8ADQAQABEAEgAQABIAEwAUABUAFgAUABYAFwAUABcAGAAUABgAGQAZABoAFAAbABwAHQAbAB0AHgAeAB8AIAAeACAAIQAeACEAGwA="
  };
  var formaGeometries = {};
  function formaGeometry(name) {
    if (formaGeometries[name]) return formaGeometries[name];
    var bytes = atob(VANGUARD_FORMA[name]);
    var view = new DataView(new ArrayBuffer(bytes.length));
    var k, i, indices = [], floats, positions;
    for (k = 0; k < bytes.length; k++) view.setUint8(k, bytes.charCodeAt(k));
    floats = view.getUint16(0, true);
    positions = new Float32Array(floats);
    for (i = 0; i < floats; i++) positions[i] = view.getInt16(2 + i * 2, true) / 10000;
    for (i = 2 + floats * 2; i < bytes.length; i += 2) indices.push(view.getUint16(i, true));
    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setIndex(indices);
    geo = geo.toNonIndexed();
    geo.computeVertexNormals();
    geo.userData.formaShared = true;
    formaGeometries[name] = geo;
    return geo;
  }
  /* The Forma export keeps the hull's long axis on Y with the nose at -Y, while
   * the game flies along -Z with +Y as up (see plateGeometry). Rotating every
   * hull part +90° about X remaps model Y onto scene Z (engines aft) and model
   * Z onto scene -Y, which lifts the canopy and armor spine on top instead of
   * jamming the nose straight down. Missile meshes are exempt — they already
   * sit on the pod's flight axis (see buildPlayer). */
  function addForma(parent, name, material) {
    return addPart(parent, formaGeometry(name), material, 0, 0, 0, Math.PI / 2, 0, 0);
  }
  function buildPlayer() {
    var g = new THREE.Group();
    var hull = metal(0x728da7, 0.32, 0.76);
    var wing = metal(0x35485f, 0.35, 0.72);
    var dark = metal(0x1b2c3c, 0.36, 0.82);
    var nacelle = metal(0x1d303e, 0.31, 0.85);
    var laser = neonMat(0x4becff);
    var stripe = neonMat(0x12a9dc);
    var exhaust = neonMat(0x56e5ff);
    var armorMat = metal(0x354251, 0.31, 0.8);
    var missileMat = metal(0xd0d5c7, 0.38, 0.72);
    var i, x, side, pod, tip;
    addForma(g, 'core', hull);
    addForma(g, 'canopy', glassMat());
    addForma(g, 'armor_spine', dark);
    addForma(g, 'wing_left', wing);
    addForma(g, 'wing_right', wing);
    addForma(g, 'wing_line_left', stripe);
    addForma(g, 'wing_line_right', stripe);
    addForma(g, 'tail_left', dark);
    addForma(g, 'tail_right', dark);
    addForma(g, 'engine_left', nacelle);
    addForma(g, 'engine_right', nacelle);
    addForma(g, 'nozzle_left', exhaust);
    addForma(g, 'nozzle_right', exhaust);
    addForma(g, 'gun_left', dark);
    addForma(g, 'gun_right', dark);
    addForma(g, 'gun_tip_left', laser);
    addForma(g, 'gun_tip_right', laser);
    // Eight fixed hardpoints: fitted missiles appear/disappear without replacing
    // the ship, so pilot orientation, damage rig and net nameplates stay intact.
    var racks = [];
    var mountGeo = new THREE.BoxGeometry(0.12, 0.14, 0.7);
    var tipGeo = new THREE.ConeGeometry(0.125, 0.26, 10);
    for (i = 0; i < 8; i++) {
      side = i % 2 ? 1 : -1;
      x = side * (0.9 + Math.floor(i / 2) * 0.49);
      pod = new THREE.Group();
      pod.position.set(x, -0.28, 0.49 + Math.floor(i / 2) * 0.13);
      addPart(pod, mountGeo, dark, 0, 0.1, 0);
      // Forma missiles export already aligned with Z, so they join the pod
      // without the +90° X remap that addForma applies to hull parts.
      addPart(pod, formaGeometry('rocket_1'), missileMat, 0.88, 0.05, -0.58);
      tip = addPart(pod, tipGeo, metal(0xffa957, 0.42, 0.65), 0, -0.01, -0.53, -Math.PI / 2);
      tip.name = 'warhead';
      g.add(pod);
      racks.push(pod);
    }
    var armor = [], armorGeo = plateGeometry([[0.67, -0.16], [1.43, 0.34], [2.31, 1.23], [1.28, 1.12], [0.7, 0.84]], 0.065);
    var armorRibGeo = new THREE.BoxGeometry(0.28, 0.18, 1.0);
    for (side = -1; side <= 1; side += 2) {
      for (i = 0; i < 2; i++) {
        var plate = addPart(g, i ? armorRibGeo : armorGeo,
          armorMat, side * (i ? 0.4 : 0), i ? 0.42 : 0.18, i ? 0.78 : 0);
        if (!i && side < 0) plate.scale.x = -1;
        plate.visible = false;
        armor.push(plate);
      }
    }
    var coils = [], coilGeo = new THREE.BoxGeometry(0.27, 0.035, 0.075);
    for (side = -1; side <= 1; side += 2) {
      for (i = 0; i < 3; i++) {
        var coil = addPart(g, coilGeo, laser,
          side * 1.36, 0.105, -0.42 + i * 0.18);
        coil.visible = false;
        coils.push(coil);
      }
    }
    var boosters = [];
    var boosterGeo = new THREE.CylinderGeometry(0.17, 0.21, 0.78, 12);
    var boosterRingGeo = new THREE.TorusGeometry(0.18, 0.045, 6, 12);
    for (side = -1; side <= 1; side += 2) {
      var boosterPod = new THREE.Group();
      boosterPod.position.set(side * 1.45, -0.15, 1.58);
      addPart(boosterPod, boosterGeo, nacelle, 0, 0, 0, Math.PI / 2);
      addPart(boosterPod, boosterRingGeo, exhaust, 0, 0, 0.41);
      boosterPod.visible = false;
      g.add(boosterPod);
      boosters.push(boosterPod);
    }
    g.userData.racks = racks;
    g.userData.armor = armor;
    g.userData.coils = coils;
    g.userData.boosters = boosters;
    g.userData.wingMaterial = wing;
    g.userData.hullMaterial = hull;
    g.userData.laserMaterial = laser;
    g.userData.engines = [
      engineGlow(g, -0.81, -0.05, 2.34, 1.25, C.cyan),
      engineGlow(g, 0.81, -0.05, 2.34, 1.25, C.cyan)
    ];
    g.userData.radius = 2.6;
    updatePlayerLoadout(g, { speed: 0, damage: 0, recharge: 0, maxHealth: 0 }, R.missileAmmo, R.missileMax);
    return g;
  }

  function updatePlayerLoadout(node, ranks, ammo, capacity) {
    if (!node || !node.userData.racks) return;
    var data = node.userData, i, count = Math.max(1, Math.min(8, capacity || 1));
    var armor = Math.max(0, ranks.maxHealth || 0), fire = Math.max(0, ranks.recharge || 0);
    var power = Math.max(0, ranks.speed || 0), damage = Math.max(0, ranks.damage || 0);
    for (i = 0; i < data.racks.length; i++) {
      data.racks[i].visible = i < count && i < Math.max(0, ammo);
    }
    for (i = 0; i < data.armor.length; i++) data.armor[i].visible = armor > Math.floor(i / 2);
    for (i = 0; i < data.coils.length; i++) data.coils[i].visible = fire > i % 3;
    for (i = 0; i < data.boosters.length; i++) data.boosters[i].visible = power >= 2;
    for (i = 0; i < data.engines.length; i++) data.engines[i].material.color.setHex(power >= 3 ? 0xffb965 : C.cyan);
    // Anodized treatment changes with rank, not with missing hull pips; scars
    // and flame remain driven separately by the existing battle-damage rig.
    data.wingMaterial.color.setHex(armor >= 3 ? 0x9ca5bd : armor ? 0x667b97 : 0x35485f);
    data.hullMaterial.color.setHex(armor >= 3 ? 0xc5cdda : armor ? 0x94a9bb : 0x728da7);
    data.laserMaterial.color.setHex(damage >= 3 || fire >= 4 ? 0xffc971 : 0x4becff);
    data.loadout = { rockets: Math.min(count, ammo), capacity: count, armor: armor, recharge: fire, speed: power, damage: damage };
  }

  function buildRaider(scale) {
    var g = new THREE.Group();
    var hull = metal(0x5b5070, 0.42, 0.6);
    var dark = metal(0x2a2334, 0.58, 0.55);
    var accent = neonMat(C.magenta);
    var accentDim = neonMat(0x8d1f4d);
    addPart(g, new THREE.BoxGeometry(0.8, 0.52, 2.2), hull, 0, 0, 0);
    addPart(g, new THREE.ConeGeometry(0.44, 1.9, 4), hull, 0, 0, -1.9, -Math.PI / 2, 0, Math.PI / 4);
    addPart(g, plateGeometry([[0.3, 1.15], [2.25, -0.55], [2.25, 0.45], [0.3, 0.55]], 0.1), hull, 0, 0, 0);
    addPart(g, plateGeometry([[-0.3, 1.15], [-2.25, -0.55], [-2.25, 0.45], [-0.3, 0.55]], 0.1), hull, 0, 0, 0);
    addPart(g, plateGeometry([[0.32, 1.18], [2.25, -0.5], [2.25, -0.3], [0.32, 0.8]], 0.05), accent, 0, 0.08, 0);
    addPart(g, plateGeometry([[-0.32, 1.18], [-2.25, -0.5], [-2.25, -0.3], [-0.32, 0.8]], 0.05), accent, 0, 0.08, 0);
    addPart(g, plateGeometry([[0, 0.1], [0.85, 0.35], [0.85, 1.5], [0, 1.7]], 0.08), dark, 0, 0.24, 0);
    addPart(g, new THREE.CylinderGeometry(0.19, 0.23, 0.6, 8), dark, 0, 0, 1.35, Math.PI / 2, 0, 0);
    addPart(g, new THREE.SphereGeometry(0.3, 10, 8), neonMat(0xff2f6b), 0, 0.02, -0.8);
    g.userData.engines = [engineGlow(g, 0, 0, 1.72, 1.7, C.magenta)];
    g.scale.setScalar(scale || 1);
    g.userData.radius = 2.2 * (scale || 1);
    return g;
  }

  function buildAce(scale) {
    var g = new THREE.Group();
    var hull = metal(0x6b6047, 0.36, 0.68);
    var dark = metal(0x302a1c, 0.5, 0.6);
    var accent = neonMat(C.amber);
    addPart(g, new THREE.BoxGeometry(0.66, 0.44, 2.8), hull, 0, 0, 0);
    addPart(g, new THREE.ConeGeometry(0.38, 2.2, 3), hull, 0, 0, -2.2, -Math.PI / 2, 0, Math.PI / 6);
    addPart(g, plateGeometry([[0.28, 1.25], [2.35, -0.7], [2.35, 0.35], [0.28, 0.6]], 0.08), hull, 0, 0, 0);
    addPart(g, plateGeometry([[-0.28, 1.25], [-2.35, -0.7], [-2.35, 0.35], [-0.28, 0.6]], 0.08), hull, 0, 0, 0);
    addPart(g, plateGeometry([[0.28, 1.13], [2.3, -0.56], [2.3, -0.36], [0.28, 0.78]], 0.04), accent, 0, 0.06, 0);
    addPart(g, plateGeometry([[-0.28, 1.13], [-2.3, -0.56], [-2.3, -0.36], [-0.28, 0.78]], 0.04), accent, 0, 0.06, 0);
    addPart(g, plateGeometry([[0, 0.3], [0.7, 0.5], [0.7, 1.4], [0, 1.55]], 0.07), dark, 0, 0.2, 0);
    addPart(g, new THREE.CylinderGeometry(0.16, 0.19, 0.55, 8), dark, -0.4, 0, 1.5, Math.PI / 2, 0, 0);
    addPart(g, new THREE.CylinderGeometry(0.16, 0.19, 0.55, 8), dark, 0.4, 0, 1.5, Math.PI / 2, 0, 0);
    g.userData.engines = [engineGlow(g, -0.4, 0, 1.78, 1.8, C.amber), engineGlow(g, 0.4, 0, 1.78, 1.8, C.amber)];
    g.scale.setScalar(scale || 1);
    g.userData.radius = 2.0 * (scale || 1);
    return g;
  }

  function buildBomber(scale) {
    var g = new THREE.Group();
    var hull = metal(0x605a6c, 0.48, 0.64);
    var dark = metal(0x2b2533, 0.58, 0.58);
    var accent = neonMat(C.orange);
    addPart(g, new THREE.BoxGeometry(2.0, 1.1, 3.2), hull, 0, 0, 0);
    addPart(g, new THREE.BoxGeometry(1.2, 0.5, 2.2), hull, 0, 0.72, 0.2);
    addPart(g, new THREE.ConeGeometry(0.9, 1.6, 4), hull, 0, 0, -2.35, -Math.PI / 2, 0, Math.PI / 4);
    addPart(g, new THREE.BoxGeometry(4.2, 0.5, 1.1), dark, 0, -0.1, 0.9);
    addPart(g, new THREE.BoxGeometry(4.3, 0.13, 0.3), accent, 0, -0.12, 0.95);
    addPart(g, new THREE.BoxGeometry(0.7, 0.7, 0.7), dark, -1.6, -0.15, 1.2);
    addPart(g, new THREE.BoxGeometry(0.7, 0.7, 0.7), dark, 1.6, -0.15, 1.2);
    addPart(g, new THREE.SphereGeometry(0.55, 12, 10), neonMat(0xff5a1f), 0, 0.1, -1.15);
    g.userData.engines = [engineGlow(g, -1.6, 0, 1.7, 2.2, C.orange), engineGlow(g, 1.6, 0, 1.7, 2.2, C.orange)];
    g.scale.setScalar(scale || 1);
    g.userData.radius = 3.4 * (scale || 1);
    return g;
  }

  function buildBoss(scale) {
    var g = new THREE.Group();
    var hull = metal(0x514c5e, 0.44, 0.68);
    var dark = metal(0x282430, 0.56, 0.62);
    var red = neonMat(C.red);
    addPart(g, new THREE.BoxGeometry(7.2, 2.6, 18), hull, 0, 0, 0);
    addPart(g, new THREE.BoxGeometry(9.6, 1.3, 11), hull, 0, -1.4, 1.5);
    addPart(g, new THREE.BoxGeometry(4.2, 1.5, 5), dark, 0, 1.9, -3.5);
    addPart(g, new THREE.ConeGeometry(1.9, 6.5, 4), hull, 0, 0, -12.4, -Math.PI / 2, 0, Math.PI / 4);
    addPart(g, new THREE.BoxGeometry(1.1, 0.4, 15), red, 0, 1.42, 0.2);
    addPart(g, new THREE.BoxGeometry(0.5, 1.4, 12), red, -4.9, 0, 1.2);
    addPart(g, new THREE.BoxGeometry(0.5, 1.4, 12), red, 4.9, 0, 1.2);
    addPart(g, new THREE.SphereGeometry(2.0, 16, 12), neonMat(0xff2233), 0, 0.1, -8.4);
    for (var s = -1; s <= 1; s += 2) {
      addPart(g, new THREE.CylinderGeometry(1.0, 1.2, 1.0, 10), dark, s * 3.4, 1.9, 1.5);
      addPart(g, new THREE.CylinderGeometry(0.4, 0.4, 2.6, 8), dark, s * 3.4, 2.4, -0.4, 0, 0, 0);
      addPart(g, new THREE.BoxGeometry(1.4, 1.2, 4.4), dark, s * 5.2, 0.4, 5.4);
    }
    addPart(g, new THREE.BoxGeometry(11, 0.35, 2.2), dark, 0, 0.5, 8.6);
    g.userData.engines = [
      engineGlow(g, -2.6, 0, 9.2, 3.2, 0x5ec8ff),
      engineGlow(g, 0, 0, 9.6, 4.0, 0x8fe8ff),
      engineGlow(g, 2.6, 0, 9.2, 3.2, 0x5ec8ff)
    ];
    g.scale.setScalar(scale || 1);
    g.userData.radius = 9.5 * (scale || 1);
    return g;
  }
  var BUILDERS = { player: buildPlayer, raider: buildRaider, ace: buildAce, bomber: buildBomber, boss: buildBoss };

  /* ------------------------------------------------------------- 7. EFFECTS POOL */
  var MAX_PARTICLES = 520;
  var partGeo = new THREE.PlaneGeometry(1, 1);
  var partMat = new THREE.MeshBasicMaterial({
    map: GLOW_TEX, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending,
    depthWrite: false, toneMapped: false, side: THREE.DoubleSide
  });
  var partMesh = new THREE.InstancedMesh(partGeo, partMat, MAX_PARTICLES);
  partMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  partMesh.frustumCulled = false;
  scene.add(partMesh);
  var particles = [];
  var partCursor = 0;
  for (var pi = 0; pi < MAX_PARTICLES; pi++) particles.push({ life: 0, max: 1, pos: new THREE.Vector3(), vel: new THREE.Vector3(), size: 0.4, drag: 1, color: new THREE.Color(0xffffff), spin: 0 });
  var partDummy = new THREE.Object3D();
  var whiteColor = new THREE.Color(1, 1, 1);
  for (var pc = 0; pc < MAX_PARTICLES; pc++) partMesh.setColorAt(pc, whiteColor);
  partMesh.instanceColor.needsUpdate = true;

  function spawnParticle(x, y, z, vx, vy, vz, life, size, color, drag) {
    var p = particles[partCursor];
    partCursor = (partCursor + 1) % MAX_PARTICLES;
    p.pos.set(x, y, z);
    p.vel.set(vx, vy, vz);
    p.life = p.max = life;
    p.size = size;
    p.drag = drag === undefined ? 1.6 : drag;
    p.color.setHex(color);
    p.spin = Math.random() * 6;
  }

  var ringGeo = new THREE.RingGeometry(0.62, 1, 40);
  var rings = [];
  for (var ri = 0; ri < 10; ri++) {
    var rm = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({
      color: 0xffffff, transparent: true, opacity: 0, side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false
    }));
    rm.visible = false;
    rm.frustumCulled = false;
    scene.add(rm);
    rings.push({ mesh: rm, life: 0, max: 1, size: 10, color: new THREE.Color() });
  }
  var ringCursor = 0;
  function spawnRing(pos, color, size, life) {
    var r = rings[ringCursor];
    ringCursor = (ringCursor + 1) % rings.length;
    r.mesh.position.copy(pos);
    r.mesh.visible = true;
    r.life = r.max = life || 0.55;
    r.size = size;
    r.color.setHex(color);
    r.mesh.material.color.copy(r.color);
    r.mesh.scale.setScalar(size * 0.15);
  }

  var shake = 0;
  function explode(pos, color, size, sound) {
    var count = Math.min(30, 10 + Math.round(size * 2.6));
    for (var i = 0; i < count; i++) {
      var dir = new THREE.Vector3(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).normalize();
      var sp = rnd(4, 16) * (0.5 + size * 0.07);
      spawnParticle(pos.x + dir.x * size * 0.2, pos.y + dir.y * size * 0.2, pos.z + dir.z * size * 0.2,
        dir.x * sp, dir.y * sp, dir.z * sp, rnd(0.4, 0.95), rnd(0.75, 1.9) * (0.7 + size * 0.05),
        i % 4 === 0 ? 0xfff4d8 : (i % 3 === 0 ? C.orange : color), 1.9);
    }
    spawnRing(pos, color, size * 2.4, 0.5);
    spawnRing(pos, 0xfff0c8, size * 1.15, 0.32);
    var dist = pos.distanceTo(player.pos);
    if (dist < 150) shake = Math.min(1.2, shake + (1 - dist / 150) * (0.22 + size * 0.02));
    if (sound !== false) sfxBoom(size);
  }

  /* ------------------------------------------------------ 7b. PLAYER DAMAGE FX */
  /* Battle damage follows the hull: scorched plates at the "damaged" band,
   * smoke at the "smoke" band and open flames at the "fire" band. The attached
   * rig carries the visible scars and flame licks; the puff pools carry smoke
   * and embers in world space so they trail and fade behind the ship. */
  var damageRig = null;
  var damageState = 0;               // 0 clean · 1 damaged · 2 smoking · 3 burning
  var smokePuffs = [], smokeCursor = 0, smokeClock = 0;
  var firePuffs = [], fireCursor = 0, fireClock = 0, emberClock = 0;

  function attachDamageRig(node) {
    var rig = new THREE.Group();
    rig.visible = false;
    var scorch = new THREE.MeshBasicMaterial({ color: 0x08090b, transparent: true, opacity: 0.92, depthWrite: false });
    var char = new THREE.MeshBasicMaterial({ color: 0x24120a, transparent: true, opacity: 0.9, depthWrite: false });
    var crack = new THREE.MeshBasicMaterial({ color: 0xff7a2a, transparent: true, opacity: 0.9, toneMapped: false });
    function scar(geo, mat, x, y, z, rx, ry, rz) {
      var m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.rotation.set(rx || 0, ry || 0, rz || 0);
      rig.add(m);
      return m;
    }
    // scorched wing roots, hull scars and a peeled plate hanging off the wing
    scar(new THREE.BoxGeometry(1.35, 0.035, 0.8), scorch, 1.55, 0.165, -0.45, 0, 0.18, 0);
    scar(new THREE.BoxGeometry(0.9, 0.035, 0.55), scorch, -1.85, 0.165, -0.55, 0, -0.24, 0);
    scar(new THREE.BoxGeometry(0.52, 0.035, 0.9), char, 0.12, 0.355, 0.4, 0, 0.05, 0);
    scar(new THREE.BoxGeometry(0.42, 0.035, 0.34), char, 0.32, 0.355, -0.2, 0, 0.5, 0);
    scar(new THREE.BoxGeometry(0.7, 0.03, 0.3), scorch, 2.25, 0.2, -0.7, 0.12, 0.35, 0.4);
    // glowing fractures make the scorched state legible at combat distance
    scar(new THREE.BoxGeometry(0.95, 0.03, 0.05), crack, 1.5, 0.185, -0.22, 0, 0.24, 0);
    scar(new THREE.BoxGeometry(0.7, 0.03, 0.045), crack, -1.6, 0.185, -0.42, 0, -0.2, 0);
    scar(new THREE.BoxGeometry(0.05, 0.03, 0.62), crack, 0.08, 0.375, 0.28, 0, 0, 0);
    // emergency sparks at the breaches
    var sparks = [];
    for (var i = 0; i < 2; i++) {
      var sp = new THREE.Sprite(new THREE.SpriteMaterial({
        map: GLOW_TEX, color: 0xffb04a, transparent: true, opacity: 0.9,
        depthWrite: false, blending: THREE.AdditiveBlending, fog: false
      }));
      sp.position.set(i ? -1.15 : 1.35, 0.32, i ? 0.5 : 0.15);
      sp.scale.setScalar(0.42);
      rig.add(sp);
      sparks.push(sp);
    }
    // steady breach glow: even a lightly damaged hull shows hot wounds
    var embers = [];
    for (var b = 0; b < 2; b++) {
      var em = new THREE.Sprite(new THREE.SpriteMaterial({
        map: GLOW_TEX, color: b ? 0xff5a2a : 0xff9640, transparent: true, opacity: 0.4,
        depthWrite: false, blending: THREE.AdditiveBlending, fog: false
      }));
      em.position.set(b ? -1.15 : 1.35, 0.33, b ? 0.5 : 0.15);
      em.scale.setScalar(0.72);
      rig.add(em);
      embers.push(em);
    }
    // persistent flame licks, only shown while burning
    var flames = [];
    for (var f = 0; f < 2; f++) {
      var fl = new THREE.Sprite(new THREE.SpriteMaterial({
        map: GLOW_TEX, color: f ? 0xffd166 : 0xff7a1e, transparent: true, opacity: 0.9,
        depthWrite: false, blending: THREE.AdditiveBlending, fog: false
      }));
      fl.position.set(f ? -0.95 : 0.85, 0.34, f ? 0.3 : 0.55);
      fl.scale.setScalar(f ? 1.0 : 1.35);
      fl.visible = false;
      rig.add(fl);
      flames.push(fl);
    }
    rig.userData.sparks = sparks;
    rig.userData.embers = embers;
    rig.userData.flames = flames;
    node.add(rig);
    damageRig = rig;
  }

  function makePuffs(count, color, additive, baseSize, grow, fade) {
    var pool = [];
    for (var i = 0; i < count; i++) {
      var mat = new THREE.SpriteMaterial({
        map: GLOW_TEX, color: color, transparent: true, opacity: 0,
        depthWrite: false, fog: false,
        blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending
      });
      var sp = new THREE.Sprite(mat);
      sp.visible = false;
      scene.add(sp);
      pool.push({ node: sp, life: 0, max: 1, size: baseSize, grow: grow, fade: fade });
    }
    return pool;
  }
  smokePuffs = makePuffs(22, 0x7c828c, false, 1.4, 4.4, 0.62);
  firePuffs = makePuffs(18, 0xff8a2a, true, 1.0, 2.4, 0.95);

  var dmgPos = new THREE.Vector3(), dmgVel = new THREE.Vector3();
  function damagePoint(x, y, z, out) {
    out.set(x, y, z).applyQuaternion(updateRenderQuat()).add(player.pos);
    return out;
  }
  function emitSmoke(x, y, z) {
    var p = smokePuffs[smokeCursor];
    smokeCursor = (smokeCursor + 1) % smokePuffs.length;
    damagePoint(x, y, z, p.node.position);
    p.vel = p.vel || new THREE.Vector3();
    p.vel.set(rnd(-1.2, 1.2), rnd(1.4, 3.4), rnd(3.4, 8.0)).applyQuaternion(updateRenderQuat());
    p.vel.addScaledVector(player.vel, 0.35);
    p.life = p.max = rnd(0.9, 1.6);
    p.size = rnd(0.9, 1.4);
    p.grow = rnd(3.4, 4.8);
    p.node.material.color.setHex(Math.random() < 0.4 ? 0x9aa0aa : 0x6e7480);
    p.node.material.opacity = p.fade;
    p.node.visible = true;
  }
  function emitFire(x, y, z) {
    var p = firePuffs[fireCursor];
    fireCursor = (fireCursor + 1) % firePuffs.length;
    damagePoint(x, y, z, p.node.position);
    p.vel = p.vel || new THREE.Vector3();
    p.vel.set(rnd(-1.8, 1.8), rnd(1.0, 3.2), rnd(2.5, 6.5)).applyQuaternion(updateRenderQuat());
    p.vel.addScaledVector(player.vel, 0.45);
    p.life = p.max = rnd(0.28, 0.55);
    p.size = rnd(0.6, 0.95);
    p.grow = rnd(1.8, 3.0);
    p.node.material.color.setHex(Math.random() < 0.4 ? 0xffd166 : 0xff5a1e);
    p.node.material.opacity = p.fade;
    p.node.visible = true;
  }
  function emitEmber(x, y, z) {
    damagePoint(x, y, z, dmgPos);
    dmgVel.set(rnd(-4, 4), rnd(1, 6), rnd(2, 8)).applyQuaternion(updateRenderQuat());
    spawnParticle(dmgPos.x, dmgPos.y, dmgPos.z, dmgVel.x, dmgVel.y, dmgVel.z,
      rnd(0.25, 0.6), rnd(0.25, 0.5), Math.random() < 0.5 ? 0xffd166 : 0xff7a1e, 2.2);
  }
  function updatePuffPool(pool, dt) {
    for (var i = 0; i < pool.length; i++) {
      var p = pool[i];
      if (p.life <= 0) { if (p.node.visible) p.node.visible = false; continue; }
      p.life -= dt;
      if (p.life <= 0) { p.node.visible = false; continue; }
      var k = 1 - p.life / p.max;
      p.node.position.addScaledVector(p.vel, dt);
      p.node.visible = true;
      p.node.scale.setScalar(p.size + (p.grow - p.size) * k);
      p.node.material.opacity = (1 - k) * p.fade;
    }
  }

  function updatePlayerDamage(dt, t) {
    var ratio = hearts / Math.max(1, maxHearts());
    var dx = R.damageFx;
    var state = ratio <= dx.fire ? 3 : ratio <= dx.smoke ? 2 : ratio <= dx.damaged ? 1 : 0;
    damageState = state;
    var showRig = state > 0 && phase !== 'lost';
    if (damageRig) {
      damageRig.visible = showRig;
      var sparks = damageRig.userData.sparks;
      for (var i = 0; i < sparks.length; i++) {
        if (showRig) {
          sparks[i].visible = Math.random() < (state >= 3 ? 0.55 : state >= 2 ? 0.4 : 0.28);
          sparks[i].material.opacity = 0.45 + Math.random() * 0.5;
          sparks[i].scale.setScalar(0.3 + Math.random() * 0.35);
        } else {
          sparks[i].visible = false;
        }
      }
      var flames = damageRig.userData.flames;
      var embers = damageRig.userData.embers;
      for (var b = 0; b < embers.length; b++) {
        embers[b].visible = showRig;
        if (showRig) {
          var es = 0.72 + Math.sin(t * 9 + b * 2.4) * 0.14 + Math.random() * 0.12;
          if (state >= 2) es += 0.18;
          embers[b].scale.setScalar(es);
          embers[b].material.opacity = (state >= 2 ? 0.5 : 0.34) + Math.random() * 0.22;
        }
      }
      for (var f = 0; f < flames.length; f++) {
        flames[f].visible = state >= 3;
        if (state >= 3) {
          var fs = 0.9 + Math.sin(t * 23 + f * 2.1) * 0.25 + Math.random() * 0.18;
          flames[f].scale.setScalar((f ? 1.0 : 1.35) * fs);
          flames[f].material.opacity = 0.55 + Math.random() * 0.35;
        }
      }
    }
    // failing engine glows: amber at light damage, sputtering orange when hurt
    var engines = player.node && player.node.userData.engines;
    if (engines && state > 0) {
      for (var e = 0; e < engines.length; e++) {
        engines[e].material.color.setHex(state >= 2 ? 0xff5a2e : 0xffb050);
        engines[e].material.opacity *= state >= 3 ? (0.35 + Math.random() * 0.35) : 0.75;
      }
    }
    var active = phase === 'playing' || phase === 'dock';
    if (active && state >= 2) {
      smokeClock += dt;
      while (smokeClock > 0.085) {
        smokeClock -= 0.085;
        if (Math.random() < 0.5) emitSmoke(1.25, 0.35, 0.15);
        else emitSmoke(-0.85, 0.3, 1.05);
      }
    } else {
      smokeClock = 0;
    }
    if (active && state >= 3) {
      fireClock += dt;
      while (fireClock > 0.045) {
        fireClock -= 0.045;
        emitFire(0.9, 0.35, 0.55);
        emitFire(-0.95, 0.3, 0.3);
      }
      emberClock += dt;
      while (emberClock > 0.16) {
        emberClock -= 0.16;
        emitEmber(Math.random() < 0.5 ? 0.9 : -0.95, 0.35, 0.45);
      }
    } else {
      fireClock = 0;
      emberClock = 0;
    }
    updatePuffPool(smokePuffs, dt);
    updatePuffPool(firePuffs, dt);
  }

  /* ------------------------------------------------------------------ 8. AUDIO */
  var audio = null, muted = false, engineGain = null, engineOsc = null;
  function initAudio() {
    if (audio) return;
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      audio = new AC();
      var master = audio.createGain();
      master.gain.value = 0.42;
      master.connect(audio.destination);
      audio.vlMaster = master;
      engineOsc = audio.createOscillator();
      engineOsc.type = 'sawtooth';
      engineOsc.frequency.value = 46;
      var engFilter = audio.createBiquadFilter();
      engFilter.type = 'lowpass';
      engFilter.frequency.value = 220;
      engineGain = audio.createGain();
      engineGain.gain.value = 0.0;
      engineOsc.connect(engFilter).connect(engineGain).connect(master);
      engineOsc.start();
    } catch (e) { audio = null; }
  }
  function blip(freq, dur, type, vol, slideTo) {
    if (!audio || muted) return;
    try {
      var now = audio.currentTime;
      var osc = audio.createOscillator(), gain = audio.createGain();
      osc.type = type || 'sine';
      osc.frequency.setValueAtTime(freq, now);
      if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), now + dur);
      gain.gain.setValueAtTime(vol || 0.06, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      osc.connect(gain).connect(audio.vlMaster);
      osc.start(now);
      osc.stop(now + dur + 0.03);
    } catch (e) { /* optional */ }
  }
  function noiseBurst(dur, vol, filterFreq, sweep) {
    if (!audio || muted) return;
    try {
      var now = audio.currentTime;
      var len = Math.floor(audio.sampleRate * dur);
      var buf = audio.createBuffer(1, len, audio.sampleRate);
      var data = buf.getChannelData(0);
      for (var i = 0; i < len; i++) {
        var decay = Math.pow(1 - i / len, 2.2);
        data[i] = (Math.random() * 2 - 1) * decay;
      }
      var src = audio.createBufferSource();
      src.buffer = buf;
      var filter = audio.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(filterFreq || 1400, now);
      if (sweep) filter.frequency.exponentialRampToValueAtTime(Math.max(80, sweep), now + dur);
      var gain = audio.createGain();
      gain.gain.value = vol || 0.2;
      src.connect(filter).connect(gain).connect(audio.vlMaster);
      src.start(now);
    } catch (e) { /* optional */ }
  }
  function sfxLaser() { blip(1500, 0.1, 'square', 0.035, 320); }
  function sfxEnemyShot() { blip(720, 0.08, 'sawtooth', 0.02, 240); }
  function sfxBoom(size) { noiseBurst(clamp(0.25 + size * 0.04, 0.25, 0.9), clamp(0.12 + size * 0.02, 0.1, 0.4), 900 + size * 90, 90); }
  function sfxHit() { blip(320, 0.06, 'square', 0.03, 180); }
  function sfxMissile() { blip(220, 0.4, 'sawtooth', 0.05, 880); noiseBurst(0.3, 0.08, 800, 300); }
  function sfxRepair() {
    // warm welding chime: two stacked fifths, nothing like the missile chirp
    blip(660, 0.13, 'sine', 0.055, 990);
    setTimeout(function () { blip(990, 0.18, 'sine', 0.05, 1320); }, 90);
  }
  function sfxOverhaul() {
    // drydock bloom: major arpeggio over a short weld shimmer
    blip(523, 0.12, 'sine', 0.055, 659);
    setTimeout(function () { blip(659, 0.12, 'sine', 0.05, 784); }, 95);
    setTimeout(function () { blip(784, 0.22, 'triangle', 0.05, 1046); }, 190);
    noiseBurst(0.25, 0.04, 2600, 1400);
  }
  function sfxLockTick(progress) {
    // rising sonar clicks while the seeker is getting a solution
    blip(620 + progress * 760, 0.045, 'square', 0.02);
  }
  function sfxLocked() {
    blip(1250, 0.07, 'square', 0.05);
    setTimeout(function () { blip(1750, 0.18, 'sine', 0.05); }, 80);
    setTimeout(function () { blip(2100, 0.1, 'sine', 0.03); }, 190);
  }
  function sfxLockLost() { blip(430, 0.2, 'sawtooth', 0.045, 190); }
  function sfxNoLock() { blip(180, 0.16, 'sawtooth', 0.05, 90); noiseBurst(0.18, 0.06, 500, 140); }
  function sfxLevel() { blip(520, 0.18, 'triangle', 0.07, 780); setTimeout(function () { blip(780, 0.22, 'triangle', 0.07, 1040); }, 130); }
  function sfxDamage() { noiseBurst(0.22, 0.22, 500, 120); blip(120, 0.3, 'sawtooth', 0.09, 60); }

  /* -------------------------------------------------------------------- 9. HUD */
  var style = document.createElement('style');
  style.textContent = [
    '#vl-hud{position:fixed;inset:0;pointer-events:none;user-select:none;-webkit-user-select:none;',
    'color:#dff6ff;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,"PingFang SC",monospace;',
    'font-size:clamp(9px,1.28vmin,15px);letter-spacing:.10em;z-index:5;text-shadow:0 1px 6px rgba(0,0,0,.6)}',
    '#vl-hud .panel{position:absolute;padding:.7em .95em;border:1px solid rgba(94,242,255,.24);border-radius:10px;',
    'background:linear-gradient(180deg,rgba(8,22,44,.55),rgba(3,8,20,.3));',
    'box-shadow:inset 0 0 26px rgba(40,170,255,.10),0 4px 26px rgba(0,0,0,.35);backdrop-filter:blur(3px)}',
    '#vl-hud .label{color:#5ef2ff;opacity:.62;font-size:.78em;letter-spacing:.26em;text-transform:uppercase}',
    '#vl-hud .num{font-weight:800;line-height:1.02;color:#f0fdff;text-shadow:0 0 14px rgba(94,242,255,.55)}',
    '#vl-hud .tl{left:clamp(10px,1.6vmin,22px);top:clamp(10px,1.6vmin,22px);min-width:11em}',
    '#vl-hud .tl .num{font-size:2.5em;letter-spacing:.04em}',
    '#vl-hud .row{display:flex;gap:.8em;align-items:baseline;margin-top:.32em}',
    '#vl-hud .row .k{color:#7fe9ff;opacity:.55;font-size:.8em}',
    '#vl-hud .row #vl-pilot-name{max-width:9em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;',
    'font-weight:800;color:#eafcff;letter-spacing:.06em}',
    '#vl-hud .tr{right:clamp(10px,1.6vmin,22px);top:clamp(10px,1.6vmin,22px);padding:.6em}',
    '#vl-hud canvas#vl-radar{display:block;width:9.2em;height:9.2em}',
    '#vl-hud .bl{left:clamp(10px,1.6vmin,22px);bottom:clamp(10px,1.6vmin,22px);min-width:13em}',
    '#vl-hud .pips{display:flex;gap:.3em;margin-top:.35em}',
    '#vl-hud .pip{width:1.55em;height:.62em;border-radius:2px;background:linear-gradient(180deg,#8ef7ff,#24b6d8);',
    'box-shadow:0 0 10px rgba(90,240,255,.65)}',
    '#vl-hud .pip.off{background:rgba(120,170,210,.16);box-shadow:none}',
    '#vl-hud .pip.fix{animation:vlfix .7s ease-out}',
    '@keyframes vlfix{0%{transform:scale(1);box-shadow:0 0 0 rgba(120,255,190,0)}35%{transform:scaleY(1.5);background:linear-gradient(180deg,#e6fff1,#4dffa8);box-shadow:0 0 20px rgba(120,255,180,1)}100%{transform:scale(1)}}',
    '#vl-hud .bar{position:relative;height:.62em;margin-top:.35em;border-radius:2px;background:rgba(120,170,210,.16);overflow:hidden}',
    '#vl-hud .bar i{position:absolute;inset:0;width:100%;transform-origin:left center;',
    'background:linear-gradient(90deg,#2ad7ff,#8bffe8);box-shadow:0 0 12px rgba(90,240,255,.8)}',
    '#vl-hud .bar.hot i{background:linear-gradient(90deg,#ffb03a,#ff5a3c)}',
    '#vl-hud .br{right:clamp(10px,1.6vmin,22px);bottom:clamp(10px,1.6vmin,22px);min-width:9em;text-align:right}',
    '#vl-hud .msl{display:flex;gap:.32em;justify-content:flex-end;margin-top:.4em}',
    '#vl-hud #vl-missiles i{width:.44em;height:1.6em;border-radius:2px;background:linear-gradient(180deg,#ffd36a,#ff7a3c);',
    'box-shadow:0 0 9px rgba(255,160,80,.65);transition:opacity .15s}',
    '#vl-hud #vl-missiles i.off{background:rgba(255,200,140,.15);box-shadow:none}',
    '#vl-hud #vl-combo{margin-top:.45em;color:#ffd166;font-weight:800;opacity:0;transition:opacity .2s}',
    '#vl-hud #vl-reticle{position:absolute;left:50%;top:50%;width:2.6em;height:2.6em;margin:-1.3em 0 0 -1.3em;opacity:.85;transition:opacity .1s}',
    '#vl-hud #vl-reticle:before,#vl-hud #vl-reticle:after{content:"";position:absolute;background:rgba(150,245,255,.75);box-shadow:0 0 8px rgba(94,242,255,.8)}',
    '#vl-hud #vl-reticle:before{left:50%;top:0;width:1px;height:.62em;margin-left:-.5px}',
    '#vl-hud #vl-reticle:after{left:50%;bottom:0;width:1px;height:.62em;margin-left:-.5px}',
    '#vl-hud #vl-reticle .h{position:absolute;top:50%;height:1px;width:.62em;margin-top:-.5px;background:rgba(150,245,255,.75)}',
    '#vl-hud #vl-reticle .h.l{left:0}#vl-hud #vl-reticle .h.r{right:0}',
    '#vl-hud #vl-reticle .dot{position:absolute;left:50%;top:50%;width:3px;height:3px;margin:-1.5px;border-radius:50%;background:#eafeff;box-shadow:0 0 10px #5ef2ff}',
    '#vl-hud #vl-reticle.locked:before,#vl-hud #vl-reticle.locked:after,#vl-hud #vl-reticle.locked .h{background:rgba(255,110,170,.95);box-shadow:0 0 10px rgba(255,80,160,.9)}',
    '#vl-hud #vl-reticle.hit{transform:scale(1.35)}',
    '#vl-hud #vl-bracket{position:absolute;left:0;top:0;width:3.4em;height:3.4em;margin:-50% 0 0 -50%;',
    'border:1px solid rgba(255,110,170,.9);border-radius:3px;opacity:0;transition:opacity .12s;',
    'box-shadow:0 0 14px rgba(255,80,160,.5),inset 0 0 14px rgba(255,80,160,.25)}',
    '#vl-hud #vl-bracket span{position:absolute;left:50%;top:100%;transform:translateX(-50%);margin-top:.25em;',
    'font-size:.72em;color:#ff9cc6;white-space:nowrap}',
    '#vl-hud #vl-bracket.tracking{border-color:rgba(255,196,110,.75);border-style:dashed;',
    'box-shadow:0 0 12px rgba(255,180,90,.3)}',
    '#vl-hud #vl-bracket.locked{border-color:#ff5fa8;border-style:solid;',
    'box-shadow:0 0 22px rgba(255,60,140,.75),inset 0 0 18px rgba(255,60,140,.28)}',
    '#vl-hud #vl-bracket i{position:absolute;left:-1px;bottom:-6px;height:2px;width:0;border-radius:1px;',
    'background:linear-gradient(90deg,#ffc25c,#ff5fa8);box-shadow:0 0 8px rgba(255,120,170,.8)}',
    '#vl-hud #vl-lock{margin-top:.45em;font-size:.78em;letter-spacing:.16em;color:#6f8199;transition:color .15s}',
    '#vl-hud #vl-lock.tracking{color:#ffc25c}',
    '#vl-hud #vl-lock.locked{color:#ff5fa8;font-weight:800;text-shadow:0 0 14px rgba(255,80,160,.9)}',
    '#vl-hud #vl-lock.nolock{color:#ff6b6b;font-weight:700}',
    '#vl-hud #vl-markers{position:absolute;inset:0}',
    '#vl-hud #vl-chevrons{position:absolute;inset:0}',
    '#vl-hud .chev{position:absolute;left:0;top:0;width:0;height:0;opacity:0;transition:opacity .15s}',
    '#vl-hud .chev i{position:absolute;left:-9px;top:-8px;width:0;height:0;',
    'border-left:17px solid rgba(255,120,180,.9);border-top:8px solid transparent;border-bottom:8px solid transparent;',
    'filter:drop-shadow(0 0 6px rgba(255,60,140,.8))}',
    '#vl-hud .chev.near i{border-left-width:21px;border-top-width:10px;border-bottom-width:10px;left:-11px;top:-10px;',
    'border-left-color:#ff6aa8;filter:drop-shadow(0 0 10px rgba(255,60,140,1))}',
    '#vl-hud .chev.ace i{border-left-color:rgba(255,196,110,.92)}',
    '#vl-hud .chev.bomber i{border-left-color:rgba(255,150,80,.95)}',
    '#vl-hud .chev.boss i{border-left-color:#ff4a5c;border-left-width:24px;border-top-width:11px;border-bottom-width:11px;left:-12px;top:-11px}',
    '#vl-hud .chev b{position:absolute;left:0;top:0;transform:translate(-50%,-50%);font-size:.68em;',
    'font-weight:700;color:#ffc2da;white-space:nowrap;text-shadow:0 0 8px rgba(255,60,140,.8)}',
    '#vl-hud .chev.ace b{color:#ffd9a0}',
    '#vl-hud .chev.bomber b{color:#ffc39a}',
    '#vl-hud .chev.boss b{color:#ff9aa7}',
    '#vl-hud #vl-lockcone{position:absolute;left:50%;top:50%;border-radius:50%;',
    'border:1px dashed rgba(255,196,110,.32);opacity:0;transition:opacity .2s;pointer-events:none}',
    /* Aim-ahead pip: the spot to put the crosshair on so a straight bolt
     * meets a moving hostile. A dashed line ties it to the hostile itself. */
    '#vl-hud #vl-lead{position:absolute;left:0;top:0;width:1.8em;height:1.8em;margin:-.9em 0 0 -.9em;',
    'border:1px solid rgba(255,214,120,.95);border-radius:2px;opacity:0;transition:opacity .12s;',
    'box-shadow:0 0 12px rgba(255,190,90,.45),inset 0 0 10px rgba(255,190,90,.2);pointer-events:none}',
    '#vl-hud #vl-lead:before,#vl-hud #vl-lead:after{content:"";position:absolute;background:rgba(255,222,140,.95);',
    'box-shadow:0 0 6px rgba(255,200,110,.8)}',
    '#vl-hud #vl-lead:before{left:50%;top:-.5em;width:1px;height:.45em;margin-left:-.5px}',
    '#vl-hud #vl-lead:after{left:-.5em;top:50%;width:.45em;height:1px;margin-top:-.5px}',
    '#vl-hud #vl-lead b{position:absolute;left:50%;top:100%;transform:translateX(-50%);margin-top:.2em;',
    'font-size:.66em;font-weight:700;color:#ffd98a;white-space:nowrap;text-shadow:0 0 8px rgba(255,190,90,.8)}',
    '#vl-hud #vl-leadline{position:absolute;left:0;top:0;height:1px;width:0;opacity:0;',
    'transform-origin:0 50%;pointer-events:none;',
    'background:repeating-linear-gradient(90deg,rgba(255,214,120,.75) 0 5px,transparent 5px 10px)}',
    '#vl-hud #vl-lockcone.on{opacity:1}',
    '#vl-hud #vl-lockcone.locked{border-color:rgba(255,95,168,.55);border-style:solid;',
    'box-shadow:0 0 26px rgba(255,70,150,.18) inset,0 0 18px rgba(255,70,150,.14)}',
    '#vl-hud .thr i{position:absolute;top:0;bottom:0;left:0;width:0;background:linear-gradient(90deg,#2ad7ff,#8bffe8);',
    'box-shadow:0 0 12px rgba(90,240,255,.7)}',
    '#vl-hud .thr i.red{left:80%;background:linear-gradient(90deg,#ff8a3c,#ff3b30);',
    'box-shadow:0 0 14px rgba(255,70,40,.9)}',
    '#vl-hud .thr u{position:absolute;left:80%;top:-3px;bottom:-3px;width:1px;background:rgba(255,255,255,.45)}',
    /* Centre-screen thrust column: the big, unmissable read-out of how hard
     * the ship is accelerating, right next to the reticle. */
    '#vl-hud #vl-thrMid{position:absolute;left:50%;top:50%;transform:translateY(-50%);',
    'margin-left:clamp(72px,15vmin,180px);display:flex;flex-direction:column;align-items:center;gap:.45em;',
    'pointer-events:none;z-index:2}',
    '#vl-hud #vl-thrMid .tm-val{font-weight:800;font-size:clamp(12px,1.9vmin,20px);letter-spacing:.08em;',
    'color:#9ff4ff;text-shadow:0 0 16px rgba(94,242,255,.85);white-space:nowrap}',
    '#vl-hud #vl-thrMid .tm-track{position:relative;width:clamp(10px,1.7vmin,18px);height:clamp(96px,21vmin,190px);',
    'border-radius:4px;background:rgba(8,26,54,.6);border:1px solid rgba(94,242,255,.5);',
    'box-shadow:0 0 22px rgba(40,160,255,.28),inset 0 0 14px rgba(0,0,0,.55);overflow:hidden}',
    '#vl-hud #vl-thrMid .tm-track i{position:absolute;left:0;right:0;bottom:0;height:0;',
    'background:linear-gradient(0deg,#2ad7ff,#8bffe8);box-shadow:0 0 14px rgba(90,240,255,.85)}',
    '#vl-hud #vl-thrMid .tm-track i.red{bottom:80%;background:linear-gradient(0deg,#ff8a3c,#ff3b30);',
    'box-shadow:0 0 18px rgba(255,70,40,.95)}',
    '#vl-hud #vl-thrMid .tm-track u{position:absolute;left:0;right:0;bottom:80%;height:1px;background:rgba(255,255,255,.55)}',
    '#vl-hud #vl-thrMid .tm-lab{font-size:clamp(8px,1.05vmin,12px);letter-spacing:.26em;color:#7fe9ff;opacity:.9;',
    'text-shadow:0 0 10px rgba(94,242,255,.5);white-space:nowrap}',
    '#vl-hud #vl-thrMid .tm-dirs{display:flex;gap:.55em;font-size:clamp(9px,1.35vmin,15px);color:rgba(120,200,240,.3)}',
    '#vl-hud #vl-thrMid .tm-dirs span.on{color:#8bffe8;text-shadow:0 0 14px rgba(139,255,232,.95)}',
    '#vl-hud #vl-thrMid.accel .tm-track{border-color:rgba(139,255,232,.95);',
    'box-shadow:0 0 34px rgba(90,240,255,.6),inset 0 0 14px rgba(0,0,0,.45)}',
    '#vl-hud.touch #vl-thrMid{margin-left:clamp(60px,13vmin,150px)}',
    '#vl-hud #vl-toast{position:absolute;left:50%;top:63%;transform:translateX(-50%);font-weight:800;',
    'letter-spacing:.24em;white-space:nowrap;opacity:0;transition:opacity .2s}',
    '#vl-hud #vl-markers{position:absolute;inset:0}',
    '#vl-hud .mk{position:absolute;left:0;top:0;width:1.6em;height:1.6em;margin:-.8em 0 0 -.8em;',
    'border:1px solid rgba(255,110,170,.5);border-radius:2px;opacity:0;transition:opacity .18s}',
    '#vl-hud .mk b{position:absolute;left:50%;top:100%;transform:translateX(-50%);margin-top:.1em;',
    'font-size:.6em;font-weight:600;color:rgba(255,165,200,.8);white-space:nowrap}',
    '#vl-hud .mk.ace{border-color:rgba(255,200,110,.6)}',
    '#vl-hud .mk.ace b{color:rgba(255,215,150,.85)}',
    '#vl-hud .mk.bomber{border-color:rgba(255,140,80,.65)}',
    '#vl-hud .mk.bomber b{color:rgba(255,185,140,.9)}',
    '#vl-hud .mk.boss{width:2.8em;height:2.8em;margin:-1.4em 0 0 -1.4em;border-color:rgba(255,70,90,.85);',
    'box-shadow:0 0 16px rgba(255,50,80,.45)}',
    '#vl-hud .mk.boss b{color:#ff9aa7}',
    '#vl-hud #vl-boss{position:absolute;left:50%;top:clamp(10px,1.6vmin,22px);transform:translateX(-50%);width:min(46vw,520px);display:none;text-align:center}',
    '#vl-hud #vl-boss .label{color:#ff6b7a;letter-spacing:.32em}',
    '#vl-hud #vl-missiles{display:flex;gap:.32em;justify-content:flex-end}',
    '#vl-hud #vl-boss .bar{height:.7em;margin-top:.4em;background:rgba(255,80,100,.14);border:1px solid rgba(255,90,110,.35)}',
    '#vl-hud #vl-boss .bar i{background:linear-gradient(90deg,#ff2b46,#ff8a4a);box-shadow:0 0 14px rgba(255,60,90,.8)}',
    '#vl-hud #vl-banner{position:absolute;left:0;right:0;top:24%;text-align:center;opacity:0;transform:translateY(8px);',
    'transition:opacity .35s,transform .35s}',
    '#vl-hud #vl-banner.on{opacity:1;transform:translateY(0)}',
    '#vl-hud #vl-banner b{display:block;font-size:3.6em;letter-spacing:.34em;color:#eafcff;',
    'text-shadow:0 0 26px rgba(94,242,255,.7),0 0 70px rgba(94,242,255,.25)}',
    '#vl-hud #vl-banner em{display:block;margin-top:.4em;font-style:normal;font-size:1em;letter-spacing:.3em;color:#7fe9ff;opacity:.8}',
    '#vl-hud #vl-damage{position:absolute;inset:0;opacity:0;transition:opacity .22s;',
    'background:radial-gradient(ellipse at center,rgba(255,0,40,0) 42%,rgba(255,20,50,.5) 100%)}',
    '#vl-hud #vl-vignette{position:absolute;inset:0;background:radial-gradient(ellipse at center,rgba(0,0,0,0) 52%,rgba(2,4,12,.72) 100%)}',
    '#vl-hud #vl-scan{position:absolute;inset:0;opacity:.16;background:repeating-linear-gradient(0deg,rgba(120,220,255,.10) 0 1px,rgba(0,0,0,0) 1px 3px)}',
    '#vl-hud #vl-card{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);text-align:center;width:min(88vw,620px);',
    'padding:1.9em 1.6em;border-radius:18px;background:linear-gradient(180deg,rgba(6,16,36,.9),rgba(3,7,18,.86));',
    'border:1px solid rgba(94,242,255,.3);box-shadow:0 0 60px rgba(30,140,255,.22),inset 0 0 60px rgba(30,120,255,.08);',
    'backdrop-filter:blur(6px);transition:opacity .3s}',
    '#vl-hud #vl-card h1{margin:0;font-size:clamp(26px,5.2vmin,60px);letter-spacing:.30em;color:#f2feff;',
    'text-shadow:0 0 30px rgba(94,242,255,.65),0 0 80px rgba(94,242,255,.25);font-weight:800}',
    '#vl-hud #vl-card h2{margin:.35em 0 0;font-weight:600;font-size:1.05em;letter-spacing:.42em;color:#ff7ab8;opacity:.9}',
    '#vl-hud #vl-card p{margin:.9em 0 0;line-height:1.75;color:#b8dcf2;opacity:.94;font-size:.98em}',
    '#vl-hud #vl-card .keys{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.35em 1.1em;margin:1.1em 0 0;text-align:left;font-size:.9em;color:#93c6e0}',
    '#vl-hud #vl-card .keys b{display:inline-block;min-width:4.4em;color:#9ff4ff}',
    '#vl-hud #vl-card .go{margin-top:1.3em;font-weight:800;letter-spacing:.24em;color:#ffd166;animation:vlpulse 1.6s ease-in-out infinite}',
    '#vl-hud #vl-card .go2{margin-top:.9em;font-size:.95em;color:#8fd8f0}',
    '@keyframes vlpulse{0%,100%{opacity:.55}50%{opacity:1}}',
    '#vl-hud #vl-touch{position:absolute;inset:0;display:none}',
    '#vl-hud #vl-touch.on{display:block}',
    '#vl-hud #vl-joy{position:absolute;width:96px;height:96px;margin:-48px 0 0 -48px;border-radius:50%;',
    'border:2px solid rgba(120,230,255,.4);background:rgba(80,200,255,.08);display:none}',
    '#vl-hud #vl-joy i{position:absolute;left:50%;top:50%;width:42px;height:42px;margin:-21px 0 0 -21px;border-radius:50%;',
    'background:rgba(150,240,255,.55);box-shadow:0 0 18px rgba(94,242,255,.7)}',
    '#vl-hud .btn{position:absolute;pointer-events:auto;touch-action:none;border-radius:50%;display:flex;',
    'align-items:center;justify-content:center;font-weight:800;letter-spacing:.08em;',
    'border:2px solid rgba(255,120,180,.55);background:rgba(255,60,130,.16);color:#ffd7e6;',
    'text-shadow:0 0 10px rgba(255,90,150,.8);box-shadow:0 0 22px rgba(255,60,120,.25)}',
    '#vl-hud .btn:active,#vl-hud .btn.down{background:rgba(255,90,150,.4);box-shadow:0 0 30px rgba(255,80,150,.6)}',
    '#vl-hud #vl-fire{right:5.5vmin;bottom:11vmin;width:clamp(64px,10vmin,104px);height:clamp(64px,10vmin,104px);font-size:clamp(10px,1.4vmin,15px)}',
    '#vl-hud #vl-msl{right:calc(5.5vmin + clamp(72px,11.4vmin,120px));bottom:6vmin;width:clamp(48px,7.4vmin,78px);height:clamp(48px,7.4vmin,78px);',
    'border-color:rgba(255,200,110,.6);background:rgba(255,150,40,.14);color:#ffe3b0;font-size:clamp(9px,1.2vmin,13px)}',
    '#vl-hud #vl-thr-up,#vl-hud #vl-thr-down{width:clamp(46px,7vmin,68px);height:clamp(46px,7vmin,68px);',
    'border-color:rgba(120,220,255,.55);background:rgba(50,170,255,.14);color:#cdefff;',
    'text-shadow:0 0 10px rgba(90,220,255,.8);font-size:clamp(8px,1.05vmin,12px)}',
    '#vl-hud #vl-thr-up{left:5.5vmin;bottom:30vmin}',
    '#vl-hud #vl-spectate{position:absolute;left:50%;bottom:3vmin;transform:translateX(-50%);display:none;gap:2vmin;pointer-events:auto}',
    '#vl-hud #vl-spectate.on{display:flex}',
    '#vl-hud #vl-spectate .sp{width:clamp(54px,8vmin,84px);height:clamp(54px,8vmin,84px);border-radius:50%;',
    'touch-action:none;background:rgba(6,16,32,.72);border:1px solid rgba(94,242,255,.45);color:#9ff4ff;',
    'font:inherit;font-size:clamp(14px,2vmin,22px);pointer-events:auto;cursor:pointer}',
    '#vl-hud #vl-spectate .sp:active{background:rgba(40,180,255,.35)}',
    '#vl-hud #vl-watch{position:absolute;left:50%;bottom:2.4vmin;transform:translateX(-50%);display:none;',
    'align-items:center;gap:0.7em;pointer-events:auto;padding:0.45em 0.8em;border-radius:999px;',
    'background:rgba(4,12,26,.72);border:1px solid rgba(94,242,255,.3);color:#9ff4ff;',
    'font-size:clamp(8px,1.1vmin,13px);letter-spacing:0.16em;font-weight:800}',
    '#vl-hud #vl-watch.on{display:flex}',
    '#vl-hud #vl-watch b{color:#eafcff}',
    '#vl-hud #vl-watch button{pointer-events:auto;touch-action:none;background:rgba(6,16,32,.7);',
    'border:1px solid rgba(94,242,255,.4);border-radius:6px;color:#9ff4ff;font:inherit;font-size:1.05em;',
    'padding:0.1em 0.5em;cursor:pointer}',
    '#vl-hud #vl-watch button:active{background:rgba(40,180,255,.35)}',
    '#vl-hud #vl-thr-down{left:calc(5.5vmin + clamp(54px,8.4vmin,82px));bottom:30vmin}',
    '#vl-hud #vl-hint{position:absolute;left:50%;bottom:1.2vmin;transform:translateX(-50%);color:#7fb9d6;opacity:.5;font-size:.86em;white-space:nowrap}',
    '#vl-hud .credits{color:#ffd166;font-weight:800;text-shadow:0 0 12px rgba(255,190,80,.55)}',
    /* Starship Dock — the between-sector refit screen. */
    '#vl-hud #vl-dock{position:absolute;inset:0;display:none;align-items:center;justify-content:center;padding:2vmin;',
    'pointer-events:none;z-index:9;background:radial-gradient(ellipse at center,rgba(4,12,28,.55),rgba(1,3,10,.86));',
    'backdrop-filter:blur(4px)}',
    '#vl-hud #vl-dock.on{display:flex;pointer-events:auto}',
    '#vl-hud #vl-dock .dock-panel{width:min(94vw,980px);max-height:94vh;overflow:auto;padding:clamp(14px,2.2vmin,26px);',
    'border:1px solid rgba(94,242,255,.38);border-radius:16px;background:linear-gradient(180deg,rgba(7,20,42,.96),rgba(2,6,16,.95));',
    'box-shadow:0 0 70px rgba(30,150,255,.28),inset 0 0 60px rgba(30,120,255,.07);text-align:left}',
    '#vl-hud #vl-dock .dock-head{display:flex;align-items:flex-start;justify-content:space-between;gap:1em}',
    '#vl-hud #vl-dock .dock-kicker{font-size:.78em;letter-spacing:.38em;color:#5ef2ff;opacity:.7}',
    '#vl-hud #vl-dock .dock-head h2{margin:.18em 0 0;font-size:clamp(20px,3.4vmin,34px);letter-spacing:.16em;color:#f2feff;',
    'font-weight:800;text-shadow:0 0 26px rgba(94,242,255,.45)}',
    '#vl-hud #vl-dock .dock-purse{flex:0 0 auto;padding:.55em .9em;border:1px solid rgba(255,209,102,.4);border-radius:10px;',
    'background:rgba(90,62,10,.22);text-align:right}',
    '#vl-hud #vl-dock .dock-purse span{display:block;font-size:.68em;letter-spacing:.26em;color:#ffd166;opacity:.7}',
    '#vl-hud #vl-dock .dock-purse b{font-size:1.65em;color:#ffd166;text-shadow:0 0 16px rgba(255,190,80,.6)}',
    '#vl-hud #vl-dock .dock-sub{margin:.75em 0 1em;font-size:.86em;letter-spacing:.12em;color:#9fc4dc;opacity:.9}',
    '#vl-hud #vl-dock .dock-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.65em}',
    '#vl-hud #vl-dock .dock-item{display:flex;flex-direction:column;gap:.26em;text-align:left;padding:.75em .85em;border-radius:10px;',
    'border:1px solid rgba(94,242,255,.26);background:linear-gradient(180deg,rgba(16,42,78,.6),rgba(5,14,30,.55));',
    'color:#dff6ff;font:inherit;letter-spacing:.05em;cursor:pointer;pointer-events:auto;transition:border-color .12s,transform .12s,background .12s}',
    '#vl-hud #vl-dock .dock-item:hover:not(:disabled){border-color:rgba(94,242,255,.85);background:linear-gradient(180deg,rgba(24,60,108,.72),rgba(8,20,42,.65));transform:translateY(-1px)}',
    '#vl-hud #vl-dock .dock-item:disabled{cursor:default;opacity:.46}',
    '#vl-hud #vl-dock .dock-item.maxed{border-color:rgba(109,255,176,.45);opacity:.7}',
    '#vl-hud #vl-dock .di-head{display:flex;justify-content:space-between;gap:.6em;align-items:baseline}',
    '#vl-hud #vl-dock .di-name{font-weight:800;letter-spacing:.14em;color:#eafcff;font-size:1.02em}',
    '#vl-hud #vl-dock .di-rank{font-size:.72em;letter-spacing:.14em;color:#7fe9ff;opacity:.85;white-space:nowrap}',
    '#vl-hud #vl-dock .di-desc{font-size:.8em;line-height:1.45;color:#9fc4dc}',
    '#vl-hud #vl-dock .di-price{font-weight:800;color:#ffd166;letter-spacing:.1em;text-shadow:0 0 12px rgba(255,190,80,.5)}',
    '#vl-hud #vl-dock .dock-item.locked .di-price{color:#ff8095}',
    '#vl-hud #vl-dock .dock-foot{display:flex;align-items:center;gap:1em;margin-top:1em;flex-wrap:wrap}',
    '#vl-hud #vl-dock #vl-dock-launch{pointer-events:auto;cursor:pointer;padding:.85em 1.6em;border-radius:10px;font:inherit;',
    'font-weight:800;letter-spacing:.2em;color:#062033;background:linear-gradient(180deg,#8bffe8,#2ad7ff);border:0;',
    'box-shadow:0 0 26px rgba(90,240,255,.55)}',
    '#vl-hud #vl-dock #vl-dock-launch:hover{filter:brightness(1.1)}',
    '#vl-hud #vl-dock .dock-hint{font-size:.8em;letter-spacing:.16em;color:#7fb9d6;opacity:.7}',
    '@media (max-width:640px){#vl-hud #vl-dock .dock-grid{grid-template-columns:1fr}',
    '#vl-hud #vl-dock .dock-head h2{font-size:18px}#vl-hud #vl-dock .dock-purse b{font-size:1.3em}}',
    /* "Sector clear — ready to dock" prompt: stays out of the way while the
     * pilot sweeps the field for leftover pods. */
    '#vl-hud #vl-ready{position:absolute;left:50%;bottom:7vmin;transform:translateX(-50%);display:none;z-index:7;pointer-events:none;',
    'text-align:center}',
    '#vl-hud #vl-ready.on{display:block;pointer-events:auto}',
    '#vl-hud #vl-dock-btn{display:block;pointer-events:auto;cursor:pointer;margin:0 auto;padding:.7em 1.4em;border-radius:12px;',
    'font:inherit;color:#eafcff;letter-spacing:.14em;border:1px solid rgba(94,242,255,.55);',
    'background:linear-gradient(180deg,rgba(14,44,84,.86),rgba(5,14,30,.82));',
    'box-shadow:0 0 26px rgba(40,170,255,.35),inset 0 0 22px rgba(40,170,255,.10);',
    'animation:vlpulse 1.8s ease-in-out infinite}',
    '#vl-hud #vl-dock-btn:hover{border-color:rgba(94,242,255,.95);box-shadow:0 0 36px rgba(40,190,255,.55)}',
    '#vl-hud #vl-dock-btn b{display:block;font-size:1.15em;font-weight:800;letter-spacing:.28em;color:#9ff4ff;',
    'text-shadow:0 0 16px rgba(94,242,255,.7)}',
    '#vl-hud #vl-dock-btn span{display:block;margin-top:.35em;font-size:.78em;letter-spacing:.18em;color:#b8dcf2;opacity:.85}',
    '#vl-hud #vl-dock-btn i{display:block;margin-top:.45em;font-style:normal;font-size:.82em;font-weight:800;',
    'letter-spacing:.2em;color:#ffd166}',
    /* Main menu — the first screen a pilot sees. Three doors: single player,
     * multiplayer and the settings panel. */
    '#vl-hud #vl-menu{position:absolute;inset:0;display:none;align-items:center;justify-content:center;z-index:10;',
    'pointer-events:auto;background:radial-gradient(ellipse at center,rgba(4,12,28,.42),rgba(1,3,10,.78));',
    'backdrop-filter:blur(2px)}',
    '#vl-hud #vl-menu.on{display:flex}',
    '#vl-hud #vl-menu .menu-panel{width:min(92vw,600px);max-height:94vh;overflow:auto;padding:clamp(16px,3vmin,34px);',
    'border:1px solid rgba(94,242,255,.34);border-radius:18px;',
    'background:linear-gradient(180deg,rgba(7,20,42,.95),rgba(2,6,16,.93));',
    'box-shadow:0 0 70px rgba(30,150,255,.25),inset 0 0 60px rgba(30,120,255,.07);text-align:center}',
    '#vl-hud #vl-menu .menu-kicker{font-size:.72em;letter-spacing:.5em;color:#5ef2ff;opacity:.75}',
    '#vl-hud #vl-menu h1{margin:.3em 0 0;font-size:clamp(22px,4.4vmin,50px);letter-spacing:.28em;color:#f2feff;font-weight:800;',
    'text-shadow:0 0 30px rgba(94,242,255,.6),0 0 80px rgba(94,242,255,.22)}',
    '#vl-hud #vl-menu .menu-list{display:flex;flex-direction:column;gap:.5em;margin:1.2em 0 0}',
    '#vl-hud #vl-menu .menu-item{pointer-events:auto;cursor:pointer;padding:.8em 1.2em;border-radius:12px;font:inherit;',
    'font-weight:800;letter-spacing:.22em;color:#dff6ff;border:1px solid rgba(94,242,255,.32);',
    'background:linear-gradient(180deg,rgba(14,44,84,.68),rgba(5,14,30,.64));',
    'transition:border-color .12s,transform .12s,background .12s}',
    '#vl-hud #vl-menu .menu-item:hover,#vl-hud #vl-menu .menu-item.sel{border-color:rgba(94,242,255,.95);',
    'background:linear-gradient(180deg,rgba(28,86,150,.82),rgba(8,22,46,.74));transform:translateY(-1px);',
    'box-shadow:0 0 26px rgba(40,180,255,.35);color:#eafcff;text-shadow:0 0 14px rgba(94,242,255,.65)}',
    '#vl-hud #vl-menu .menu-sub{display:none;margin-top:1.1em;text-align:left}',
    '#vl-hud #vl-menu .menu-sub.on{display:block}',
    '#vl-hud #vl-menu .menu-row{display:flex;align-items:center;justify-content:space-between;gap:1em;padding:.7em .9em;',
    'border:1px solid rgba(94,242,255,.25);border-radius:10px;background:rgba(10,28,56,.5);cursor:pointer;pointer-events:auto}',
    '#vl-hud #vl-menu .menu-row.sel{border-color:rgba(94,242,255,.9);box-shadow:0 0 22px rgba(40,180,255,.30)}',
    '#vl-hud #vl-menu .opt-name{font-weight:800;letter-spacing:.12em;color:#eafcff}',
    '#vl-hud #vl-menu .opt-desc{display:block;margin-top:.35em;font-weight:400;letter-spacing:.04em;font-size:.78em;',
    'color:#8fb8d2;line-height:1.5}',
    '#vl-hud #vl-menu .opt-state{flex:0 0 auto;min-width:4.6em;padding:.32em .6em;border-radius:8px;text-align:center;',
    'font-weight:800;letter-spacing:.16em;color:#062033;background:linear-gradient(180deg,#8bffe8,#2ad7ff)}',
    '#vl-hud #vl-menu .opt-state.off{color:#cfe6f5;background:rgba(120,170,210,.20)}',
    '#vl-hud #vl-menu #vl-opt-name-state{max-width:11em;font-size:.8em;overflow:hidden;',
    'text-overflow:ellipsis;white-space:nowrap}',
    '#vl-hud #vl-menu .name-edit{display:none;margin-top:.6em;gap:.5em;align-items:center}',
    '#vl-hud #vl-menu .name-edit.on{display:flex}',
    '#vl-hud #vl-menu .name-edit input{flex:1 1 auto;min-width:0;padding:.62em .8em;border-radius:10px;font:inherit;',
    'font-weight:800;letter-spacing:.16em;color:#062033;border:1px solid rgba(94,242,255,.75);outline:none;',
    'background:linear-gradient(180deg,#8bffe8,#2ad7ff);text-align:center}',
    '#vl-hud #vl-menu .name-edit input:focus{box-shadow:0 0 24px rgba(40,190,255,.6)}',
    '#vl-hud #vl-menu .name-edit button{padding:.62em 1em;border-radius:10px;font:inherit;font-weight:800;letter-spacing:.16em;',
    'cursor:pointer;pointer-events:auto;color:#dff6ff;border:1px solid rgba(94,242,255,.45);',
    'background:linear-gradient(180deg,rgba(14,44,84,.7),rgba(5,14,30,.66))}',
    '#vl-hud #vl-menu .name-edit button:hover{border-color:rgba(94,242,255,.95);box-shadow:0 0 22px rgba(40,180,255,.35)}',
    '#vl-hud #vl-menu .name-hint{margin:.5em 0 0;font-size:.76em;letter-spacing:.1em;color:#9fc4dc;text-align:left}',
    '#vl-hud #vl-menu .menu-note{margin:.9em 0 0;font-size:.82em;line-height:1.6;color:#9fc4dc;text-align:left}',
    '#vl-hud #vl-menu .menu-note b{color:#9ff4ff}',
    '#vl-hud #vl-menu .menu-status{margin:0;padding:.7em .9em;border-radius:10px;border:1px solid rgba(94,242,255,.25);',
    'background:rgba(8,24,48,.6);font-size:.88em;color:#b8dcf2;letter-spacing:.06em;text-align:left}',
    '#vl-hud #vl-menu .menu-link{color:#9ff4ff;text-decoration:none;border-bottom:1px dashed rgba(159,244,255,.5)}',
    '#vl-hud #vl-menu .menu-foot{margin:1.2em 0 0;font-size:.78em;letter-spacing:.14em;color:#7fb9d6;opacity:.85}',
    '#vl-hud #vl-menu .menu-foot b{color:#ffd166}',
    '#vl-hud #vl-menu .keys{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.3em 1.1em;',
    'margin:.9em 0 0;text-align:left;font-size:.78em;color:#93c6e0}',
    '#vl-hud #vl-menu .keys b{display:inline-block;min-width:4.2em;color:#9ff4ff}',
    /* Small button on the pause / game-over cards: back to the main menu. */
    '#vl-hud #vl-card .card-btn{display:inline-block;margin-top:.9em;padding:.55em 1.2em;border-radius:10px;font:inherit;',
    'font-weight:800;letter-spacing:.18em;cursor:pointer;pointer-events:auto;color:#dff6ff;',
    'border:1px solid rgba(94,242,255,.4);background:linear-gradient(180deg,rgba(14,44,84,.7),rgba(5,14,30,.66))}',
    '#vl-hud #vl-card .card-btn:hover{border-color:rgba(94,242,255,.95);box-shadow:0 0 22px rgba(40,180,255,.35)}',
    '#vl-hud.touch .br{bottom:calc(11.4vmin + clamp(64px,10vmin,104px) + 10px)}',
    '#vl-hud.touch #vl-ready{bottom:24vmin}',
    '#vl-hud.touch #vl-hint{display:none}',
    '@media (max-width:1000px){#vl-hud #vl-hint{display:none}#vl-hud .tl{min-width:9em}}',
    '@media (max-width:620px){#vl-hud .bl{min-width:10em}}'
  ].join('');
  document.head.appendChild(style);

  var hud = document.createElement('div');
  hud.id = 'vl-hud';
  hud.innerHTML =
    '<div id="vl-vignette"></div><div id="vl-scan"></div><div id="vl-damage"></div>' +
    '<div class="panel tl"><div class="label" id="vl-sector-label">Sector</div><div class="num" id="vl-sector">01</div>' +
    '<div class="row"><span class="k" id="vl-hostiles-label">HOSTILES</span><span id="vl-hostiles">3</span></div>' +
    '<div class="row"><span class="k">SCORE</span><span id="vl-score">0</span></div>' +
    '<div class="row"><span class="k">PILOT</span><span id="vl-pilot-name">PILOT</span></div>' +
    '<div class="row"><span class="k">CREDITS</span><span class="credits" id="vl-credits">$0</span></div>' +
    '<div class="row"><span class="k">HDG</span><span id="vl-hdg">000°</span></div></div>' +
    '<div class="panel tr"><canvas id="vl-radar" width="184" height="184"></canvas></div>' +
    '<div class="panel bl"><div class="label">Hull integrity</div><div class="pips" id="vl-hull"></div>' +
    '<div class="label" style="margin-top:.6em">Weapon energy</div><div class="bar" id="vl-energyBar"><i id="vl-energy"></i></div>' +
    '<div class="label" style="margin-top:.6em">Thrust <span id="vl-thrVal" style="color:#9ff4ff">100%</span></div>' +
    '<div class="bar thr" id="vl-thrBar"><i id="vl-thrBase"></i><i id="vl-thrRed" class="red"></i><u></u></div></div>' +
    '<div class="panel br"><div class="label">Missiles</div><div class="msl" id="vl-missiles"></div>' +
    '<div id="vl-lock">NO LOCK</div><div id="vl-combo"></div></div>' +    '<div id="vl-boss"><div class="label">Dreadnought</div><div class="bar"><i id="vl-bossbar"></i></div></div>' +
    '<div id="vl-reticle"><i class="h l"></i><i class="h r"></i><i class="dot"></i></div>' +
    '<div id="vl-thrMid"><div class="tm-val" id="vl-thrMidVal">100%</div>' +
    '<div class="tm-track"><i id="vl-thrMidBase"></i><i id="vl-thrMidRed" class="red"></i><u></u></div>' +
    '<div class="tm-lab">THRUST</div>' +
    '<div class="tm-dirs"><span id="vl-thrMidUp">▲</span><span id="vl-thrMidDn">▼</span></div></div>' +
    '<div id="vl-markers"></div>' +
    '<div id="vl-leadline"></div>' +
    '<div id="vl-lead"><b></b></div>' +
    '<div id="vl-chevrons"></div>' +
    '<div id="vl-lockcone"></div>' +
    '<div id="vl-toast"></div>' +
    '<div id="vl-bracket"><span id="vl-bracket-text"></span><i id="vl-bracket-fill"></i></div>' +
    '<div id="vl-banner"><b></b><em></em></div>' +
    '<div id="vl-touch"><div id="vl-joy"><i></i></div>' +
    '<div class="btn" id="vl-thr-up">THR+</div><div class="btn" id="vl-thr-down">THR-</div>' +
    '<div class="btn" id="vl-fire">FIRE</div><div class="btn" id="vl-msl">MSL</div>' +
    '<div id="vl-spectate"><button type="button" class="sp" id="vl-sp-prev">◀</button>' +
    '<button type="button" class="sp" id="vl-sp-next">▶</button></div></div>' +
    '<div id="vl-watch"><span id="vl-watch-label"></span>' +
    '<button type="button" id="vl-watch-prev">◀</button>' +
    '<button type="button" id="vl-watch-next">▶</button></div>' +
    '<div id="vl-hint">W/S thrust · ↑/↓ pitch (inverted, loops) · A/D yaw · Q/E or ←/→ roll · SHIFT boost · SPACE lasers · F missiles · P pause</div>' +
    '<div id="vl-ready"><button type="button" id="vl-dock-btn">' +
    '<b>SECTOR CLEAR</b><span>PRESS ENTER OR TAP TO OPEN</span><i>★ STARSHIP DOCK ★</i></button></div>' +
    '<div id="vl-dock"><div class="dock-panel">' +
    '<div class="dock-head"><div><div class="dock-kicker">STARSHIP DOCK</div><h2>REFIT THE VANGUARD</h2></div>' +
    '<div class="dock-purse"><span>CREDITS</span><b id="vl-dock-funds">$0</b></div></div>' +
    '<div class="dock-sub" id="vl-dock-sub">SECTOR 01 CLEARED · SPEND CREDITS, THEN LAUNCH</div>' +
    '<div class="dock-grid" id="vl-dock-items"></div>' +
    '<div class="dock-foot"><button type="button" id="vl-dock-launch">LAUNCH NEXT SECTOR ▶</button>' +
    '<span class="dock-hint">1–7 buy · ENTER launch</span></div>' +
    '</div></div>' +
    '<div id="vl-menu"><div class="menu-panel">' +
    '<div class="menu-kicker">VOID LANCE</div><h1 id="vl-menu-title">MAIN MENU</h1>' +
    '<div class="menu-list" id="vl-menu-list">' +
    '<button type="button" class="menu-item" data-row="single">SINGLE PLAYER</button>' +
    '<button type="button" class="menu-item" data-row="multi">MULTIPLAYER</button>' +
    '<button type="button" class="menu-item" data-row="settings">SETTINGS</button>' +
    '</div>' +
    '<div class="menu-sub" id="vl-menu-settings">' +
    '<div class="menu-row" data-row="pitch"><span class="opt-name">INVERT VERTICAL CONTROL' +
    '<span class="opt-desc">Flips the ↑ / ↓ pitch axis. Pitch is inverted by default (↑ pushes the nose down); ' +
    'turn this on and ↑ pulls the nose up instead.</span></span>' +
    '<span class="opt-state off" id="vl-opt-pitch-state">OFF</span></div>' +
    '<div class="menu-row" data-row="name"><span class="opt-name">PLAYER NAME' +
    '<span class="opt-desc">The name on your ship\'s nameplate and on the sector leaderboard. ' +
    'Up to 16 characters. Remembered on this device.</span></span>' +
    '<span class="opt-state" id="vl-opt-name-state">PILOT</span></div>' +
    '<div class="name-edit" id="vl-name-edit">' +
    '<input type="text" id="vl-opt-name-input" maxlength="16" autocomplete="off" spellcheck="false" ' +
    'aria-label="Player name" placeholder="YOUR NAME">' +
    '<button type="button" id="vl-opt-name-save">SAVE</button>' +
    '<button type="button" id="vl-opt-name-random">RANDOM</button></div>' +
    '<p class="name-hint" id="vl-name-hint" style="display:none">ENTER saves the name · ESC cancels.</p>' +
    '<p class="menu-note">Your choice is remembered on this device.</p>' +
    '<div class="keys"><span><b>W / S</b> thrust up / down</span><span><b>↑ / ↓</b> pitch</span>' +
    '<span><b>A / D</b> yaw</span><span><b>← / →</b> roll</span>' +
    '<span><b>Q / E</b> roll</span><span><b>SHIFT</b> full boost</span>' +
    '<span><b>SPACE</b> lasers</span><span><b>F</b> missiles</span>' +
    '<span><b>P</b> pause</span><span><b>M</b> mute</span></div>' +
    '<p class="menu-note"><b>Green hull patches</b> weld a heart back on · <b>amber pods</b> reload a missile · ' +
    '<b>cyan shards</b> score. A hull on its last pip always gets a patch. Every point of score pays one credit — ' +
    'clear a sector and the <b>Starship Dock</b> opens for a refit.</p>' +
    '<div class="menu-list"><button type="button" class="menu-item" data-row="back">BACK</button></div>' +
    '</div>' +
    '<div class="menu-sub" id="vl-menu-multi">' +
    '<div class="menu-status" id="vl-menu-multi-status">MULTIPLAYER SECTOR</div>' +
    '<p class="menu-note">The multiplayer sector lives on <a class="menu-link" id="vl-menu-multi-link" ' +
    'href="https://starships.yourdev.net" target="_blank" rel="noopener">starships.yourdev.net</a>. ' +
    'Pilots share one arena, refit between rounds and settle it in a free-for-all.</p>' +
    '<div class="menu-list"><button type="button" class="menu-item" data-row="open-multi">OPEN THE SECTOR ↗</button>' +
    '<button type="button" class="menu-item" data-row="back">BACK</button></div>' +
    '</div>' +
    '<div class="menu-foot" id="vl-menu-foot"></div>' +
    '</div></div>' +
    '<div id="vl-card"></div>';
  document.body.appendChild(hud);
  function $(id) { return document.getElementById(id); }
  var card = $('vl-card'), banner = $('vl-banner'), bannerTitle = banner.querySelector('b'), bannerSub = banner.querySelector('em');
  var sectorEl = $('vl-sector'), hostilesEl = $('vl-hostiles'), scoreEl = $('vl-score'), hdgEl = $('vl-hdg');
  var sectorLabelEl = $('vl-sector-label'), hostilesLabelEl = $('vl-hostiles-label');
  var creditsEl = $('vl-credits');
  var dockWrap = $('vl-dock'), dockItemsEl = $('vl-dock-items'), dockFundsEl = $('vl-dock-funds');
  var dockSubEl = $('vl-dock-sub'), dockLaunchBtn = $('vl-dock-launch');
  var dockReadyWrap = $('vl-ready'), dockBtn = $('vl-dock-btn');
  var dockBtnSpan = dockBtn.querySelector('span');   // the prompt line: countdown text lives here
  var DOCK_PROMPT = 'PRESS ENTER OR TAP TO OPEN';
  var menuWrap = $('vl-menu'), menuListEl = $('vl-menu-list'), menuSettingsEl = $('vl-menu-settings');
  var menuMultiEl = $('vl-menu-multi'), menuMultiStatusEl = $('vl-menu-multi-status');
  var menuMultiLinkEl = $('vl-menu-multi-link'), menuFootEl = $('vl-menu-foot');
  var menuTitleEl = $('vl-menu-title');
  var optPitchEl = null, optPitchStateEl = $('vl-opt-pitch-state');
  var optNameEl = null, optNameStateEl = $('vl-opt-name-state');
  var nameEditEl = $('vl-name-edit'), nameInputEl = $('vl-opt-name-input');
  var nameSaveBtn = $('vl-opt-name-save'), nameRandomBtn = $('vl-opt-name-random');
  var nameHintEl = $('vl-name-hint');
  var pilotNameEl = $('vl-pilot-name');
  var tmpHdg = new THREE.Vector3();
  var headingEl = 0;
  var hullEl = $('vl-hull'), energyEl = $('vl-energy'), energyBar = $('vl-energyBar');
  var missilesEl = $('vl-missiles'), comboEl = $('vl-combo');
  var lockEl = $('vl-lock'), bracketFill = $('vl-bracket-fill');
  var toastEl = $('vl-toast');
  var arrowCam = new THREE.Vector3(), camInvQ = new THREE.Quaternion();
  var chevronWrap = $('vl-chevrons'), lockConeEl = $('vl-lockcone');
  var chevronPool = [];
  for (var cvi = 0; cvi < 10; cvi++) {
    var chv = document.createElement('div');
    chv.className = 'chev';
    var chArrow = document.createElement('i');
    var chLabel = document.createElement('b');
    chv.appendChild(chArrow); chv.appendChild(chLabel);
    chevronWrap.appendChild(chv);
    chevronPool.push({ el: chv, arrow: chArrow, label: chLabel });
  }
  var thrBase = $('vl-thrBase'), thrRed = $('vl-thrRed'), thrVal = $('vl-thrVal');
  var thrMid = $('vl-thrMid'), thrMidVal = $('vl-thrMidVal');
  var thrMidBase = $('vl-thrMidBase'), thrMidRed = $('vl-thrMidRed');
  var thrMidUp = $('vl-thrMidUp'), thrMidDn = $('vl-thrMidDn');
  var bossWrap = $('vl-boss'), bossBar = $('vl-bossbar');
  var reticle = $('vl-reticle'), bracket = $('vl-bracket'), bracketText = $('vl-bracket-text');
  var leadEl = $('vl-lead'), leadText = leadEl.querySelector('b'), leadLineEl = $('vl-leadline');
  var markersEl = $('vl-markers');
  var markerPool = [];
  for (var mki = 0; mki < 10; mki++) {
    var mkEl = document.createElement('div');
    mkEl.className = 'mk';
    var mkLabel = document.createElement('b');
    mkEl.appendChild(mkLabel);
    markersEl.appendChild(mkEl);
    markerPool.push(mkEl);
  }
  var projV = new THREE.Vector3();
  var tmpH = new THREE.Vector3();
  var damageEl = $('vl-damage'), touchWrap = $('vl-touch'), joy = $('vl-joy'), joyKnob = joy.querySelector('i');
  var fireBtn = $('vl-fire'), mslBtn = $('vl-msl');
  var spectateWrap = $('vl-spectate'), spPrev = $('vl-sp-prev'), spNext = $('vl-sp-next');
  var watchWrap = $('vl-watch'), watchLabel = $('vl-watch-label');
  var watchPrev = $('vl-watch-prev'), watchNext = $('vl-watch-next');
  var thrUpBtn = $('vl-thr-up'), thrDownBtn = $('vl-thr-down');
  var radarCanvas = $('vl-radar'), radarCtx = radarCanvas.getContext('2d');
  var radarDpr = Math.min(2, window.devicePixelRatio || 1);
  radarCanvas.width = 184 * radarDpr; radarCanvas.height = 184 * radarDpr;
  radarCtx.scale(radarDpr, radarDpr);

  var hudCache = {};
  function setText(el, key, value) {
    if (hudCache[key] === value) return;
    hudCache[key] = value;
    el.textContent = value;
  }

  /* ------------------------------------------------------------- 10. GAME STATE */
  var phase = 'title', paused = false, score = 0, best = 0, level = 1, combo = 0, comboBest = 1;
  var hearts = R.hearts, energy = R.energyMax, missiles = R.missileAmmo;
  var waveCleared = false, waveTimer = 0, dockReady = false, startedAt = 0, elapsed = 0, fps = 60;
  /* Auto-dock countdown: seconds left before the Starship Dock opens itself
   * after a sector is cleared. dockAutoTick is the last whole second shown
   * on the prompt, so the label is rewritten only when it actually changes. */
  var dockAutoLeft = 0, dockAutoTick = -1;
  var invulnerable = 0, shakeBase = 0, bannerTimer = 0, damageTimer = 0, hitTimer = 0;
  var healFlash = 0, healPips = 0;   // green pulse on the hull pips after a repair
  var missileCooldown = 0;
  var aimTarget = null;              // hostile nearest the nose (aim-ahead pip)
  var leadTarget = null;             // hostile the aim-ahead pip is drawn for
  var leadPoint = new THREE.Vector3();// where to shoot to intercept it
  var leadOffset = 0;                // metres ahead of the hostile's current spot
  var lockProgress = 0;              // 0..1 seeker solution
  var lockState = 'idle';            // idle | tracking | locked
  var lockBeepCd = 0, noLockFlash = 0;
  var bossRef = null;
  var deathCause = 'THE VOID CLAIMS ANOTHER';
  /* Starship Dock economy. Score pays credits 1:1; every purchase is a run
   * upgrade that resets only when the hull is lost. */
  var dollars = 0;
  var upgrades = { speed: 0, damage: 0, recharge: 0, missiles: 0, maxHealth: 0 };
  var dockAutoAt = 0, dockAutoBought = false;
  try { best = Number(window.localStorage.getItem('dsh-game-studio:void-lance:best')) || 0; } catch (e) { best = 0; }

  function maxHearts() { return R.hearts + upgrades.maxHealth; }
  function maxMissiles() { return R.missileMax + upgrades.missiles; }
  function speedMult() {
    if (ONLINE) return 1 + ((netUpgrades && netUpgrades.speed) || 0) * R.dock.speedStep;
    return 1 + upgrades.speed * R.dock.speedStep;
  }
  function damageMult() { return 1 + upgrades.damage * R.dock.damageStep; }
  function gunInterval() {
    return Math.max(0.03, R.fireInterval * Math.pow(1 - R.dock.rechargeStep, upgrades.recharge));
  }
  function gunRegen() { return R.energyRegen * (1 + upgrades.recharge * R.dock.rechargeStep); }
  function dockPrice(base, step, rank) { return Math.round(base + step * rank); }
  /* The dock is a between-sector menu, not a pause: report it as "playing" so
   * host playtests keep driving the autopilot, and expose atDock separately. */
  function publicPhase() { return phase === 'dock' ? 'playing' : phase; }

  /* Low sectors fly slow so a new pilot can breathe; speed ramps with sector. */
  function cruiseSpeed() {
    if (ONLINE) return R.playerSpeed * speedMult();
    return R.playerSpeed * speedMult() * (0.70 + Math.min(0.30, (level - 1) * 0.038));
  }
  function boostSpeed() {
    if (ONLINE) return R.boostSpeed * speedMult();
    return cruiseSpeed() + (R.boostSpeed - R.playerSpeed) * speedMult();
  }
  var THR_MAX = 1.25;          // 1.00 = full cruise, above that is the boost band
  var throttle = 1;            // what the pilot has dialled in
  var thrustHeld = 0;          // touch buttons
  function speedForThrottle(t) {
    var cruise = cruiseSpeed();
    if (t <= 1) return Math.max(0, t) * cruise;
    return cruise + clamp((t - 1) / (THR_MAX - 1), 0, 1) * (boostSpeed() - cruise);
  }

  var player = {
    pos: new THREE.Vector3(0, 0, 0),
    quat: new THREE.Quaternion(),
    bank: 0,          // render-only roll into turns
    speed: cruiseSpeed(),
    throttle: 0,      // online simulation state; offline uses the throttle var
    vel: new THREE.Vector3(),
    node: null,
    radius: 2.6,
    fireCd: 0,
    muzzle: 0
  };
  player.node = buildPlayer();
  attachDamageRig(player.node);
  scene.add(player.node);

  var enemies = [];
  var bolts = [];       // {pos, vel, life, friendly, dmg, length, color}
  var seekers = [];     // homing missiles (player + boss)
  var lockTarget = null;             // the ship being tracked or locked
  var lockFwd = new THREE.Vector3(), lockTo = new THREE.Vector3();
  var autoInput = { yaw: 0, pitch: 0, fire: false, missile: false };

  /* Online-only state. The server owns the ship, but the local client runs the
   * same flight step to keep input latency at zero; snapshots acknowledge the
   * last input sequence and the unacknowledged tail is replayed. */
  var netStarted = false, netSeenVersion = 0, netSeq = 0, netLastAck = -1;
  var netAccum = 0, netPending = [], netRemote = Object.create(null), netPlayerId = 0;
  var netLastPhase = '', netRoundSeen = 0;
  var netDead = false, netSpectateId = 0, netSpectateName = '';
  var netSpectateList = [], netQueued = false, netSpectateAttached = false;
  var netHull = 0, netMaxHull = 100;
  var netUpgrades = { speed: 0, damage: 0, recharge: 0, missiles: 0, maxHealth: 0 };
  var netMaxMissiles = R.missileMax || 4;
  var netLockTargetId = null, netFireFxCd = 0, netMissileRequest = false;
  var netMissiles = [];

  /* --------------------------------------------------------- 10b. PICKUPS */
  var pickups = [];
  var pickupTimer = 7;
  var toastTimer = 0, toastMsg = '', toastColor = '#ffd166';

  function showToast(text, color) {
    toastMsg = text;
    toastColor = color || '#ffd166';
    toastTimer = 1.5;
  }

  /* Which pod drops next. Repair pods only show up while the hull has a hole
   * in it, and they get more likely the worse the damage. A pilot down to the
   * last pip is always given a patch pod to chase, and a badly torn hull has a
   * small chance of a drydock kit that rebuilds the whole ship. */
  function rollPickupType() {
    var missing = Math.max(0, maxHearts() - hearts);
    if (missing <= 0) return Math.random() < 0.58 ? 'missile' : 'score';
    var patches = 0, drydocks = 0;
    for (var i = 0; i < pickups.length; i++) {
      if (pickups[i].type === 'repair') patches += 1;
      else if (pickups[i].type === 'overhaul') drydocks += 1;
    }
    // one drydock kit at a time; only worth dropping on a badly torn hull
    if (missing >= 2 && !drydocks) {
      if (Math.random() < R.overhaulChance * (1 + 0.4 * (missing - 2))) return 'overhaul';
    }
    // last pip and nothing on the field will fix it: guarantee a patch
    if (hearts <= 1 && !patches && !drydocks) return 'repair';
    var want = 0.32 + 0.10 * (missing - 1);
    if (hearts <= 1) want = Math.max(want, 0.62);
    if (patches) want *= 0.35;
    if (Math.random() < want) return 'repair';
    return Math.random() < 0.58 ? 'missile' : 'score';
  }

  function healPodOnField() {
    for (var i = 0; i < pickups.length; i++) {
      if (pickups[i].type === 'repair' || pickups[i].type === 'overhaul') return true;
    }
    return false;
  }

  function spawnPickup(forceType) {
    var type = forceType || rollPickupType();
    var dir = FORWARD.clone().applyQuaternion(player.quat);
    dir.x += rnd(-0.5, 0.5);
    dir.y += rnd(-0.28, 0.28);
    dir.z += rnd(-0.5, 0.5);
    dir.normalize();
    var pos = player.pos.clone().addScaledVector(dir, rnd(70, 120));
    var node = new THREE.Group();
    var tint = type === 'missile' ? 0xffb347 : type === 'repair' ? 0x6dffb0
      : type === 'overhaul' ? 0xa6ffd4 : 0x5ef2ff;
    if (type === 'missile') {
      var body = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.26, 1.5, 8), neonMat(0xffd28a));
      body.rotation.x = Math.PI / 2;
      node.add(body);
      var nose = new THREE.Mesh(new THREE.ConeGeometry(0.3, 0.7, 8), neonMat(0xfff2cc));
      nose.rotation.x = -Math.PI / 2;
      nose.position.z = -1.05;
      node.add(nose);
      for (var f = -1; f <= 1; f += 2) {
        var fin = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.72, 0.55), neonMat(0xff8a3c));
        fin.position.set(f * 0.3, 0, 0.55);
        node.add(fin);
      }
    } else if (type === 'repair') {
      // a hexagonal weld patch with a green cross — reads as "fix the hull"
      var patch = new THREE.Mesh(new THREE.CylinderGeometry(1.12, 1.12, 0.26, 6), metal(0x15473a, 0.38, 0.82));
      patch.rotation.x = Math.PI / 2;
      node.add(patch);
      node.add(new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.5, 0.34), neonMat(0x8dffc2)));
      node.add(new THREE.Mesh(new THREE.BoxGeometry(0.5, 1.85, 0.34), neonMat(0x8dffc2)));
      node.add(new THREE.Mesh(new THREE.TorusGeometry(1.5, 0.06, 6, 30), neonMat(0x3fffc4)));
    } else if (type === 'overhaul') {
      // drydock kit — bigger, gold-trimmed repair rig that rebuilds the hull
      node.add(new THREE.Mesh(new THREE.BoxGeometry(1.05, 1.05, 0.95), metal(0x1d5c46, 0.32, 0.85)));
      node.add(new THREE.Mesh(new THREE.BoxGeometry(2.7, 0.64, 0.42), neonMat(0xd8ffe8)));
      node.add(new THREE.Mesh(new THREE.BoxGeometry(0.64, 2.7, 0.42), neonMat(0xd8ffe8)));
      node.add(new THREE.Mesh(new THREE.TorusGeometry(2.0, 0.09, 6, 40), neonMat(0xffd166)));
      var gyro = new THREE.Mesh(new THREE.TorusGeometry(1.62, 0.06, 6, 34), neonMat(0x6dffb0));
      gyro.rotation.y = Math.PI / 2;
      node.add(gyro);
      for (var sr = 0; sr < 4; sr++) {
        var stud = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, 0.3), neonMat(0xffe6a3));
        var sa = sr * Math.PI / 2 + Math.PI / 4;
        stud.position.set(Math.cos(sa) * 2.0, Math.sin(sa) * 2.0, 0);
        node.add(stud);
      }
    } else {
      node.add(new THREE.Mesh(new THREE.OctahedronGeometry(0.85, 0), neonMat(0x9ffbff)));
      var ring = new THREE.Mesh(new THREE.TorusGeometry(1.25, 0.06, 6, 22), neonMat(0x5ef2ff));
      ring.rotation.x = Math.PI / 2;
      node.add(ring);
    }
    var glow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: GLOW_TEX, color: tint, transparent: true, opacity: 0.85,
      depthWrite: false, blending: THREE.AdditiveBlending, fog: false
    }));
    var glowBase = type === 'overhaul' ? 11 : 7.5;
    glow.scale.setScalar(glowBase);
    node.add(glow);
    node.position.copy(pos);
    scene.add(node);
    pickups.push({
      type: type, pos: pos, node: node, glow: glow,
      glowBase: glowBase, grab: type === 'overhaul' ? 9 : 7,
      spin: rnd(0, 6.28), life: 42,
      drift: new THREE.Vector3(rnd(-2.5, 2.5), rnd(-1.5, 1.5), rnd(-2.5, 2.5))
    });
  }

  function removePickup(index) {
    var p = pickups[index];
    if (!p) return;
    scene.remove(p.node);
    disposeTree(p.node);
    pickups.splice(index, 1);
  }

  function collectPickup(p) {
    var at = p.pos.clone();
    var tint = p.type === 'repair' ? 0x6dffb0 : p.type === 'overhaul' ? 0xa6ffd4
      : p.type === 'missile' ? 0xffb347 : 0x5ef2ff;
    if (p.type === 'missile') {
      missiles = Math.min(maxMissiles(), missiles + 1);
      showToast('MISSILE +1', '#ffd28a');
      blip(980, 0.09, 'triangle', 0.06, 1320);
    } else if (p.type === 'repair') {
      var mend = Math.min(R.repairHeal, maxHearts() - hearts);
      if (mend > 0) {
        hearts += mend;
        healFlash = 0.8; healPips = mend;
        showToast(mend > 1 ? 'HULL +' + mend : 'HULL REPAIRED', '#8dffc2');
        sfxRepair();
      } else {
        // picked up after a sector-clear patch already closed the breach
        score += 250;
        addCredits(250);
        showToast('HULL INTACT · +250', '#8dffc2');
        blip(720, 0.1, 'sine', 0.06, 1080);
      }
      post({ type: 'state', phase: publicPhase(), score: score, hearts: hearts, dollars: dollars });
    } else if (p.type === 'overhaul') {
      var rebuilt = maxHearts() - hearts;
      if (rebuilt > 0) {
        hearts = maxHearts();
        healFlash = 1.1; healPips = rebuilt;
        showToast('HULL FULLY RESTORED', '#c9ffda');
        sfxOverhaul();
      } else {
        score += 500;
        addCredits(500);
        showToast('HULL INTACT · +500', '#c9ffda');
        blip(720, 0.1, 'sine', 0.06, 1080);
      }
      post({ type: 'state', phase: publicPhase(), score: score, hearts: hearts, dollars: dollars });
    } else {
      score += 250;
      addCredits(250);
      showToast('SCORE +250', '#9ffbff');
      blip(720, 0.1, 'sine', 0.06, 1080);
      post({ type: 'state', phase: publicPhase(), score: score, dollars: dollars });
    }
    for (var i = 0; i < 12; i++) {
      spawnParticle(at.x, at.y, at.z, rnd(-7, 7), rnd(-7, 7), rnd(-7, 7), rnd(0.25, 0.55), rnd(0.4, 0.8), tint, 2.2);
    }
    spawnRing(at, tint, 6, 0.4);
    if (p.type === 'overhaul') {
      spawnRing(at, 0xffd166, 12, 0.75);
      for (var k = 0; k < 10; k++) {
        spawnParticle(at.x, at.y, at.z, rnd(-10, 10), rnd(-10, 10), rnd(-10, 10), rnd(0.4, 0.9), rnd(0.6, 1.2), k % 2 ? 0xffd166 : 0x6dffb0, 1.8);
      }
    }
  }

  function updatePickups(dt, t) {
    for (var i = pickups.length - 1; i >= 0; i--) {
      var p = pickups[i];
      p.life -= dt;
      p.pos.addScaledVector(p.drift, dt);
      p.node.position.copy(p.pos);
      p.node.rotation.y += dt * (p.type === 'overhaul' ? 2.2 : 1.7);
      p.node.rotation.x = Math.sin(t * 1.2 + p.spin) * 0.35;
      p.glow.scale.setScalar((p.glowBase || 7.5) * (0.85 + Math.sin(t * 5 + p.spin) * 0.15));
      if (p.pos.distanceTo(player.pos) < (p.grab || 7)) {
        collectPickup(p);
        removePickup(i);
        continue;
      }
      if (p.life <= 0) removePickup(i);
    }
  }
  var autoFireTimer = 0;

  var MAX_BOLTS = 180;
  var LASER_TEX = canvasTexture(64, 256, function (g, w, h) {
    var grd = g.createLinearGradient(0, 0, w, 0);
    grd.addColorStop(0, 'rgba(255,255,255,0)');
    grd.addColorStop(0.34, 'rgba(255,255,255,0.5)');
    grd.addColorStop(0.5, 'rgba(255,255,255,1)');
    grd.addColorStop(0.66, 'rgba(255,255,255,0.5)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd; g.fillRect(0, 0, w, h);
    g.globalCompositeOperation = 'destination-in';
    var v = g.createLinearGradient(0, 0, 0, h);
    v.addColorStop(0, 'rgba(0,0,0,0)');
    v.addColorStop(0.16, 'rgba(0,0,0,1)');
    v.addColorStop(0.84, 'rgba(0,0,0,1)');
    v.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = v; g.fillRect(0, 0, w, h);
  });
  var boltGeo = new THREE.PlaneGeometry(1, 1);
  var boltMat = new THREE.MeshBasicMaterial({
    map: LASER_TEX, transparent: true, blending: THREE.AdditiveBlending,
    depthWrite: false, toneMapped: false, side: THREE.DoubleSide
  });
  var boltMesh = new THREE.InstancedMesh(boltGeo, boltMat, MAX_BOLTS);
  boltMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  boltMesh.frustumCulled = false;
  scene.add(boltMesh);
  var boltDummy = new THREE.Object3D();
  var boltWhite = new THREE.Color(1, 1, 1);
  for (var bi = 0; bi < MAX_BOLTS; bi++) boltMesh.setColorAt(bi, boltWhite);
  boltMesh.instanceColor.needsUpdate = true;

  function setBolt(x, y, z, dir, length, width, color) {
    boltDummy.position.set(x, y, z);
    boltDummy.quaternion.setFromUnitVectors(FORWARD, dir);
    boltDummy.scale.set(width, width, length);
    boltDummy.updateMatrix();
    return boltDummy.matrix;
  }

  /* --------------------------------------------------------------- 11. LEVELS */

  /* Difficulty curve for hostiles. Sector 1 is deliberately soft — a new pilot
   * is still learning yaw/pitch and the energy magazine — and every stat then
   * climbs sector by sector. `spread` and `lead` are the intelligence dials:
   * early ships fire at where the player *is* and miss wide, later ships lead
   * the shot and tighten up. All inputs are rules, so re-tuning never means
   * touching code. */
  function difficultyFor(levelNum) {
    var ramp = Math.max(0, levelNum - 1);
    function grow(start, step, max) { return Math.min(max, start + ramp * step); }
    function shrink(start, step, min) { return Math.max(min, start - ramp * step); }
    return {
      hp: grow(R.enemyHpStart, R.enemyHpStep, R.enemyHpMax),
      speed: grow(R.enemySpeedStart, R.enemySpeedStep, R.enemySpeedMax),
      turn: grow(R.enemyTurnStart, R.enemyTurnStep, R.enemyTurnMax),
      fire: shrink(R.enemyFireStart, R.enemyFireStep, R.enemyFireMin),
      spread: shrink(R.enemySpreadStart, R.enemySpreadStep, R.enemySpreadMin),
      lead: grow(R.enemyLeadStart, R.enemyLeadStep, R.enemyLeadMax),
      bolt: grow(R.enemyBoltStart, R.enemyBoltStep, R.enemyBoltMax),
      attack: grow(R.enemyAttackStart, R.enemyAttackStep, R.enemyAttackMax),
      breakOff: shrink(R.enemyBreakStart, R.enemyBreakStep, R.enemyBreakMin),
      seeker: shrink(R.enemySeekerStart, R.enemySeekerStep, R.enemySeekerMin),
      // extra shots per burst every third sector — early ships fire singles
      burst: Math.floor(ramp / 3)
    };
  }

  var TYPES = {
    raider: { hp: 16, speed: 37, turn: 1.9, fireEvery: 2.0, range: 120, score: 100, radius: 2.2, color: C.magenta },
    ace: { hp: 24, speed: 44, turn: 2.5, fireEvery: 1.5, range: 140, score: 160, radius: 2.0, color: C.amber },
    bomber: { hp: 55, speed: 31, turn: 1.1, fireEvery: 2.8, range: 130, score: 260, radius: 3.4, color: C.orange },
    boss: { hp: 200, speed: 29, turn: 0.85, fireEvery: 3.0, range: 240, score: 1500, radius: 9.5, color: C.red }
  };

  function spawnEnemy(type, levelNum, at) {
    var def = TYPES[type];
    var d = difficultyFor(levelNum);
    var node = BUILDERS[type](type === 'boss' ? 1 : 1);
    node.quaternion.identity();
    scene.add(node);
    var e = {
      type: type,
      node: node,
      diff: d,
      pos: at.clone(),
      quat: new THREE.Quaternion(),
      hp: Math.round(def.hp * d.hp),
      maxHp: Math.round(def.hp * d.hp),
      speed: def.speed * d.speed,
      turn: def.turn * d.turn,
      fireEvery: def.fireEvery * d.fire,
      fireCd: rnd(0.6, 2.0),
      range: def.range,
      score: def.score,
      radius: def.radius,
      accent: def.color,
      warp: 0.7,
      mode: 'approach',
      // a green pilot takes longer to settle onto an attack run
      modeTimer: rnd(0.8, 2.4) * (1.9 - d.lead),
      burstLeft: 0,
      burstCd: rnd(0.4, 1.4),
      seekerCd: d.seeker + 2,
      burst: (type === 'bomber' ? 2 : type === 'ace' ? 2 : 1) + d.burst,
      side: Math.random() < 0.5 ? -1 : 1,
      lane: rnd(0, 1),
      vertical: rnd(-16, 16),
      wobble: rnd(0, 6.28),
      dead: false,
      fireFlash: 0,
      // last frame's velocity, so the HUD can work out where to shoot ahead
      vel: new THREE.Vector3()
    };
    e.quat.setFromRotationMatrix(tmpM.lookAt(e.pos, player.pos, UP));
    node.quaternion.copy(e.quat);
    node.position.copy(e.pos);
    var strobe = new THREE.Sprite(new THREE.SpriteMaterial({
      map: GLOW_TEX, color: def.color, transparent: true, opacity: 0.85,
      depthWrite: false, blending: THREE.AdditiveBlending, fog: false
    }));
    strobe.scale.setScalar(type === 'boss' ? 13 : 7.4);
    strobe.position.set(0, type === 'boss' ? 0 : 0.2, type === 'boss' ? -6 : 0.4);
    node.add(strobe);
    e.strobe = strobe;
    enemies.push(e);
    if (type === 'boss') {
      bossRef = e;
      bossWrap.style.display = 'block';
    }
    // warp-in flash
    for (var i = 0; i < 12; i++) {
      spawnParticle(e.pos.x, e.pos.y, e.pos.z, rnd(-6, 6), rnd(-6, 6), rnd(-6, 6), rnd(0.3, 0.7), 0.5, def.color, 1.4);
    }
    spawnRing(e.pos, def.color, def.radius * 2.6, 0.4);
    return e;
  }

  function spawnPoint(ahead) {
    var dist = ahead || rnd(150, 215);
    var v = FORWARD.clone().applyQuaternion(player.quat);
    v.x += rnd(-0.55, 0.55);
    v.y += rnd(-0.3, 0.3);
    v.z += rnd(-0.55, 0.55);
    v.normalize().multiplyScalar(dist);
    return player.pos.clone().add(v);
  }

  function spawnWave(levelNum) {
    if (ONLINE) return;
    var boss = levelNum % R.bossEvery === 0;
    var count;
    if (boss) {
      count = 1 + Math.floor((levelNum - 5) / 5);
    } else {
      // one fewer hostile than before in the opening sectors
      count = Math.min(R.enemyCountBase + Math.floor(levelNum * R.enemyCountStep), R.enemyCountMax);
    }
    for (var i = 0; i < count; i++) {
      var type = 'raider';
      if (!boss) {
        if (levelNum >= 3 && i === count - 1) type = 'bomber';
        else if (levelNum >= 2 && i % 3 === 2) type = 'ace';
      }
      var at = spawnPoint(boss && i === 0 ? 200 : rnd(150, 215));
      spawnEnemy(boss && i === 0 ? 'boss' : type, levelNum, at);
    }
    waveCleared = false;
    waveTimer = 0;
    if (boss) showBanner('SECTOR ' + pad(levelNum), 'DREADNOUGHT INBOUND');
    else showBanner('SECTOR ' + pad(levelNum), levelNum === 1 ? 'ENGAGE' : count + ' HOSTILES');
    sfxLevel();
  }
  function pad(n) { return n < 10 ? '0' + n : String(n); }

  function showBanner(title, sub) {
    bannerTitle.textContent = title;
    bannerSub.textContent = sub || '';
    banner.classList.add('on');
    bannerTimer = 2.2;
  }

  /* --------------------------------------------------------------- 12. SCORING */
  /* Score is also the wallet: every point banked pays a dock credit (1:1 by
   * default). The two are tracked separately so spending never lowers score. */
  function addCredits(amount) {
    dollars += Math.max(0, Math.round(amount * R.dock.creditsPerScore));
  }
  function addScore(base) {
    combo += 1;
    var mult = 1 + Math.min(combo - 1, 12) * 0.12;
    var award = Math.round(base * mult);
    score += award;
    addCredits(award);
    comboBest = Math.max(comboBest, combo);
    if (combo >= 2) {
      comboEl.textContent = 'x' + mult.toFixed(1) + ' COMBO';
      comboEl.style.opacity = '1';
    }
    post({ type: 'state', phase: publicPhase(), score: score, dollars: dollars });
  }
  function breakCombo() {
    combo = 0;
    comboEl.style.opacity = '0';
  }

  /* ---------------------------------------------------------------- 13. PHASES */
  function updateCard() {
    // Keeps the menu in sync with the phase: it owns the title screen and
    // stands down the moment a run starts.
    renderMenu();
    if (menuOpen()) {
      card.style.display = 'none';
      return;
    }
    if (phase === 'title') {
      // Only reachable when the menu stood down for a deep link (?play=multi):
      // the pilot already asked for the multiplayer sector, so just stand by.
      card.style.display = 'block';
      card.innerHTML = '<h1>' + TITLE.toUpperCase() + '</h1><h2>ONLINE</h2>' +
        '<p>Joining the multiplayer sector…</p>' +
        '<div class="go">STANDBY</div>';
    } else if (phase === 'lost') {
      card.style.display = 'block';
      card.innerHTML = '<h1 style="color:#ff8095;text-shadow:0 0 30px rgba(255,60,90,.7)">HULL BREACH</h1>' +
        '<h2>' + deathCause + '</h2>' +
        '<p>Reached sector <b style="color:#9ff4ff">' + pad(level) + '</b> · score <b style="color:#ffd166">' + score + '</b><br>' +
        'Best score ' + best + ' · best combo x' + (1 + Math.min(comboBest - 1, 12) * 0.12).toFixed(1) + '</p>' +
        '<div class="go">PRESS ENTER OR TAP TO RELAUNCH</div>' +
        '<div><button type="button" class="card-btn" data-card-action="menu">MAIN MENU</button></div>';
    } else if (phase === 'paused') {
      card.style.display = 'block';
      card.innerHTML = '<h1 style="font-size:clamp(20px,3.6vmin,42px)">PAUSED</h1>' +
        '<p>Press P to resume.</p><div class="go">SECTOR ' + pad(level) + '</div>' +
        '<div><button type="button" class="card-btn" data-card-action="menu">MAIN MENU</button></div>';
    } else {
      card.style.display = 'none';
    }
  }

  function start() {
    if (ONLINE) return;
    initAudio();
    phase = 'playing';
    paused = false;
    upgrades = { speed: 0, damage: 0, recharge: 0, missiles: 0, maxHealth: 0 };
    dollars = 0;
    score = 0; level = 1; combo = 0; comboBest = 1; hearts = maxHearts();
    energy = R.energyMax; missiles = R.missileAmmo;
    elapsed = 0; invulnerable = 1.2; shake = 0; waveCleared = false; waveTimer = 0;
    damageTimer = 0; hitTimer = 0; lockTarget = null; lockProgress = 0; lockState = 'idle'; aimTarget = null; leadTarget = null; noLockFlash = 0;
    startedAt = performance.now();
    autoInput.yaw = 0; autoInput.pitch = 0; autoInput.fire = false;
    player.pos.set(0, 0, 0);
    player.bank = 0;
    player.quat.identity();
    deathCause = 'THE VOID CLAIMS ANOTHER';
    while (pickups.length) removePickup(pickups.length - 1);
    pickupTimer = 7;
    clearSpawnBubble();
    player.speed = cruiseSpeed();
    throttle = 1;
    comboEl.style.opacity = '0';
    clearEntities();
    bossWrap.style.display = 'none';
    dockWrap.classList.remove('on');
    dockReadyWrap.classList.remove('on');
    dockReady = false;
    rebuildHullPips();
    rebuildMissilePips();
    renderDock();
    updateCard();
    spawnWave(1);
    post({ type: 'state', phase: phase, score: score, hearts: hearts, dollars: dollars });
  }

  /* --------------------------------------------------------- ONLINE CLIENT */
  /* The server owns the ship, but the local client steps the same shared flight
   * model immediately and reconciles when a snapshot acknowledges input. */
  function snapCameraToPlayer() {
    var q = updateRenderQuat();
    var fwd = tmpA.copy(FORWARD).applyQuaternion(q);
    var up = tmpB.copy(UP).applyQuaternion(q);
    camPos.copy(player.pos).addScaledVector(fwd, -13.2).addScaledVector(up, 3.4);
    camLook.copy(player.pos).addScaledVector(fwd, 15).addScaledVector(up, 1.3);
    camUp.copy(up);
    camera.position.copy(camPos);
    camera.up.copy(camUp);
    camera.lookAt(camLook);
  }

  function onlineStats() {
    var sp = 1 + (netUpgrades.speed || 0) * R.dock.speedStep;
    return {
      cruise: R.playerSpeed * sp,
      boost: R.boostSpeed * sp,
      maxThrottle: THR_MAX,
      throttleRate: R.throttleRate,
      yawRate: R.yawRate,
      pitchRate: R.pitchRate
    };
  }

  function netGunInterval() {
    return Math.max(0.03, R.fireInterval * Math.pow(1 - R.dock.rechargeStep, netUpgrades.recharge || 0));
  }

  function applyNetState(you, resetPrediction) {
    if (!you || !you.pos || !you.quat) return;
    player.pos.set(you.pos[0], you.pos[1], you.pos[2]);
    player.quat.set(you.quat[0], you.quat[1], you.quat[2], you.quat[3]);
    player.speed = typeof you.speed === 'number' ? you.speed : 0;
    player.throttle = typeof you.throttle === 'number' ? you.throttle : 0;
    throttle = player.throttle;
    if (resetPrediction) {
      player.vel.set(0, 0, 0);
      netPending.length = 0;
    }
  }

  /* The pilot picked SINGLE PLAYER from the main menu while the page also owns
   * a multiplayer socket. Drop the link (the server frees the pilot on close)
   * and let the offline game take over. */
  function goOffline() {
    if (!ONLINE) return;
    ONLINE = false;
    netWanted = false;
    netStarted = false;
    netDead = false;
    netQueued = false;
    netPending.length = 0;
    netRemote = Object.create(null);
    clearNetProjectiles();
    clearRemoteShips();
    if (NET && NET.leave) NET.leave();
    R.radarRange = BASE_RADAR_RANGE;
    setOnlineOverlay(false);
  }

  function startOnline() {
    netStarted = true;
    netPlayerId = NET.id;
    netRoundSeen = NET.round;
    phase = 'playing';
    paused = false;
    level = 1;
    score = 0; dollars = 0; hearts = maxHearts();
    energy = R.energyMax; missiles = R.missileAmmo;
    combo = 0; comboBest = 1; elapsed = 0; startedAt = performance.now();
    invulnerable = 0; shake = 0; damageTimer = 0; hitTimer = 0;
    lockTarget = null; lockProgress = 0; lockState = 'idle'; aimTarget = null; leadTarget = null; noLockFlash = 0;
    netPending.length = 0; netLastAck = -1; netAccum = 0; netSeenVersion = 0; netSeq = 0;
    netLastPhase = '';
    netDead = false; netQueued = false; netSpectateId = 0; netSpectateName = '';
    netSpectateList = [];
    netLockTargetId = null; netFireFxCd = 0; netMissileRequest = false;
    clearNetProjectiles();
    clearRemoteShips();
    for (var i = 0; i < enemies.length; i++) {
      scene.remove(enemies[i].node);
      disposeTree(enemies[i].node);
    }
    enemies.length = 0;
    bossRef = null;
    bossWrap.style.display = 'none';
    dockWrap.classList.remove('on');
    dockReadyWrap.classList.remove('on');
    dockReady = false;
    player.node.visible = true;
    player.bank = 0;
    player.throttle = 0;
    throttle = 0;
    R.radarRange = (R.online && R.online.radarRange) || 900;
    applyNetState(NET.you, true);
    applyNetVitals(NET.you);
    snapCameraToPlayer();
    rebuildHullPips();
    rebuildMissilePips();
    renderDock();
    updateCard();
    post({ type: 'state', phase: 'playing', score: score, hearts: hearts, dollars: 0 });
  }

  function applyNetVitals(you) {
    if (!you) return;
    if (typeof you.hull === 'number') {
      netHull = you.hull;
      netMaxHull = you.maxHull || netMaxHull || 100;
      hearts = clamp(Math.ceil((netHull / Math.max(1, netMaxHull)) * maxHearts()), 0, maxHearts());
    }
    if (you.upgrades) netUpgrades = you.upgrades;
    if (typeof you.energy === 'number') energy = you.energy;
    if (typeof you.missiles === 'number') missiles = you.missiles;
    if (typeof you.wallet === 'number') dollars = you.wallet;
    if (typeof you.maxMissiles === 'number' && you.maxMissiles !== netMaxMissiles) {
      netMaxMissiles = you.maxMissiles;
      rebuildMissilePips();
    }
    if (typeof you.score === 'number') score = you.score;
    if (you.lock && typeof you.lock === 'object') {
      var prevLock = lockState;
      netLockTargetId = you.lock.targetId || null;
      lockProgress = you.lock.progress || 0;
      lockState = you.lock.state || 'idle';
      if (lockState === 'locked' && prevLock !== 'locked') sfxLocked();
      else if (prevLock === 'locked' && lockState !== 'locked') sfxLockLost();
    } else {
      netLockTargetId = null;
      lockProgress = 0;
      lockState = 'idle';
    }
    if (you.alive === false) {
      hearts = 0;
      netLockTargetId = null;
      lockProgress = 0;
      lockState = 'idle';
    }
  }

  function resolveNetLock() {
    lockTarget = netLockTargetId ? netRemote[netLockTargetId] : null;
    if (lockTarget && !lockTarget.node.visible) lockTarget = null;
  }

  function readOnlineInput() {
    var thrust = ((keys.thrustUp ? 1 : 0) - (keys.thrustDown ? 1 : 0)) + thrustHeld;
    // Same vertical-axis flip as the offline game: the server just applies the
    // pitch it is sent, so flipping it here flips it for both pilots.
    var pitchAxis = ((keys.down ? 1 : 0) - (keys.up ? 1 : 0)) - joyVec.y;
    if (settings.invertPitch) pitchAxis = -pitchAxis;
    var pitch = clamp(pitchAxis, -1, 1);
    var yaw = clamp(((keys.left ? 1 : 0) - (keys.right ? 1 : 0)) - joyVec.x, -1, 1);
    var roll = clamp((keys.rollLeft ? 1 : 0) - (keys.rollRight ? 1 : 0), -1, 1);
    var missile = netMissileRequest;
    netMissileRequest = false;
    return {
      thrust: clamp(thrust, -1, 1),
      boost: !!keys.boost,
      pitch: pitch,
      yaw: yaw,
      roll: roll,
      fire: !!(keys.fire || fireHeld),
      missile: missile
    };
  }

  function reconcileOnline() {
    var you = NET.you;
    if (!you || !you.pos) return;
    netSeenVersion = NET.youVersion;
    // While watching, the server's copy of "you" sits at the spawn point with
    // no ship; reconciling to it would drag the spectate camera back there.
    if (netDead || netQueued) return;
    if (typeof you.ack === 'number' && you.ack < netLastAck) return;
    if (typeof you.ack === 'number') netLastAck = you.ack;
    while (netPending.length && netPending[0].seq <= you.ack) netPending.shift();
    var ox = player.pos.x, oy = player.pos.y, oz = player.pos.z;
    applyNetState(you, false);
    for (var i = 0; i < netPending.length; i++) {
      VLFlight.stepShip(player, netPending[i].input, 1 / 60, onlineStats());
    }
    throttle = player.throttle;
    applyNetVitals(you);
    if (Math.hypot(player.pos.x - ox, player.pos.y - oy, player.pos.z - oz) > 45) snapCameraToPlayer();
  }

  function resetOnlineRound() {
    netDead = false;
    netSpectateId = 0;
    netSpectateName = '';
    netLastAck = -1;
    netSeenVersion = 0;
    netPending.length = 0;
    netAccum = 0;
    netLastPhase = '';
    netLockTargetId = null;
    lockState = 'idle';
    lockProgress = 0;
    player.node.visible = true;
    player.vel.set(0, 0, 0);
    player.bank = 0;
    clearNetProjectiles();
    applyNetState(NET.you, true);
    applyNetVitals(NET.you);
    snapCameraToPlayer();
  }

  function updateOnline(dt, now) {
    if (!NET) return;
    if (!netStarted) {
      // The pilot has to ask for the sector from the main menu (or arrive on a
      // ?play=multi deep link) — the socket alone does not start the fight.
      if (netWanted && NET.status === 'ready' && NET.you) startOnline();
      return;
    }
    if (NET.status !== 'ready') return;

    if (NET.id && NET.id !== netPlayerId) {
      // Reconnected as a fresh server-side player. The new ship has its own
      // input sequence, so reset reconciliation instead of waiting for an ack
      // that will never catch up to the old session.
      netPlayerId = NET.id;
      netRoundSeen = NET.round;
      resetOnlineRound();
    }
    if (NET.round !== netRoundSeen) {
      netRoundSeen = NET.round;
      resetOnlineRound();
    }
    if (NET.youVersion !== netSeenVersion) reconcileOnline();

    // A late joiner waits in the queue until the next freeze. Keep the ship
    // hidden and let the spectate camera show the live round meanwhile.
    var queuedNow = !!(NET.you && NET.you.queued) && NET.phase !== 'freeze';
    if (queuedNow !== netQueued) {
      netQueued = queuedNow;
      player.node.visible = !netQueued && !netDead;
      netSpectateAttached = false;
      if (netQueued) {
        netSpectateId = 0;
        netSpectateName = '';
        NET.spectateName = '';
        showBanner('NEXT ROUND', 'QUEUED · WATCHING THE FIGHT');
      } else if (!netDead) {
        NET.spectateIndex = 0;
        NET.spectateCount = 0;
      }
    }

    var events = NET.drainEvents();
    for (var ei = 0; ei < events.length; ei++) handleNetEvent(events[ei]);
    if (NET.phase === 'live' && NET.you && NET.you.alive === false && !netDead && !netQueued) onLocalDeath(null);

    netFireFxCd = Math.max(0, netFireFxCd - dt);
    noLockFlash = Math.max(0, noLockFlash - dt);

    if (NET.phase === 'freeze') {
      netAccum = 0;
      player.speed = 0;
      player.throttle = 0;
      throttle = 0;
      player.bank = VLFlight.damp(player.bank, 0, 2, dt);
    } else if (NET.phase === 'live') {
      if (netDead || netQueued) {
        netAccum = 0;
      } else {
        netAccum = Math.min(netAccum + dt, 0.2);
        var fixed = 1 / 60;
        var guard = 0;
        while (netAccum >= fixed && guard < 12) {
          var input = readOnlineInput();
          netSeq += 1;
          netPending.push({ seq: netSeq, input: input });
          if (input.missile) {
            if (lockState === 'locked') sfxMissile();
            else { sfxNoLock(); noLockFlash = 0.7; }
          }
          VLFlight.stepShip(player, input, fixed, onlineStats());
          throttle = player.throttle;
          if (input.fire && netFireFxCd <= 0 && energy >= R.energyCost) {
            netFireFxCd = netGunInterval();
            energy = Math.max(0, energy - R.energyCost);
            sfxLaser();
            var mf = tmpA.copy(FORWARD).applyQuaternion(player.quat);
            spawnParticle(player.pos.x + mf.x * 2.4, player.pos.y + mf.y * 2.4, player.pos.z + mf.z * 2.4,
              mf.x * 12, mf.y * 12, mf.z * 12, 0.12, 0.7, C.ice, 4);
          }
          NET.sendInput(netSeq, input);
          netAccum -= fixed;
          guard += 1;
        }
        elapsed += dt;
        if (netPending.length > 600) netPending.splice(0, netPending.length - 600);
      }
    } else if (NET.phase === 'round_over') {
      netAccum = 0;
      elapsed += dt;
    }

    updateNetBolts(dt);
    updateNetMissiles(dt);
    updateRemoteShips();
    if (spectating()) updateSpectate(dt);
    resolveNetLock();

    if (NET.phase !== netLastPhase) {
      netLastPhase = NET.phase;
      if (NET.phase === 'live') {
        if (netQueued) showBanner('NEXT ROUND', 'QUEUED · WATCHING');
        else if (netDead) showBanner('SPECTATING', netSpectateName || 'THE SURVIVORS');
        else showBanner('FIGHT', 'ROUND ' + NET.round);
      } else if (NET.phase === 'freeze') {
        showBanner('ROUND ' + NET.round, 'FREEZE');
      } else if (NET.phase === 'round_over') {
        if (NET.winnerId === NET.id) showBanner('VICTORY', 'ROUND ' + NET.round);
        else if (NET.draw) showBanner('ROUND OVER', 'DRAW');
        else showBanner('ROUND OVER', (NET.winnerName || 'WINNER') + ' WINS');
      }
    }
  }

  /* Spectating is on both when the player is dead and while a late joiner is
   * queued for the next freeze: either way they watch the live ships. */
  function spectating() {
    return ONLINE && (netDead || netQueued);
  }

  function spectateTargets() {
    var list = [];
    for (var id in netRemote) {
      var remote = netRemote[id];
      if (remote && remote.node.visible) list.push(Number(id));
    }
    list.sort(function (a, b) { return a - b; });
    return list;
  }

  function spectateIndex() {
    for (var i = 0; i < netSpectateList.length; i++) {
      if (netSpectateList[i] === netSpectateId) return i;
    }
    return -1;
  }

  /* Pick the next/previous alive ship. Wraps around, so two survivors cycle
   * rather than dead-ending. */
  function cycleSpectate(dir) {
    var list = spectateTargets();
    if (!list.length) return false;
    var index = -1;
    for (var i = 0; i < list.length; i++) if (list[i] === netSpectateId) index = i;
    if (index < 0) index = 0;
    else index = (index + (dir >= 0 ? 1 : -1) + list.length) % list.length;
    netSpectateId = list[index];
    var target = netRemote[netSpectateId];
    if (target) attachSpectate(target);
    return true;
  }

  /* Cut straight to the new ship instead of sweeping the camera across the
   * arena: a long glide reads as a bug when the ships are 400 units apart. */
  function attachSpectate(target) {
    if (!target) return;
    player.pos.copy(target.pos);
    player.quat.copy(target.quat);
    player.speed = target.speed || 0;
    player.throttle = 0;
    throttle = 0;
    player.bank = 0;
    snapCameraToPlayer();
    netSpectateName = target.name || 'PILOT';
    NET.spectateName = netSpectateName;
    netSpectateAttached = true;
  }

  function updateSpectate(dt) {
    if (!spectating()) return;
    netSpectateList = spectateTargets();
    var target = netRemote[netSpectateId];
    if (!target || !target.node.visible) {
      netSpectateId = netSpectateList.length ? netSpectateList[0] : 0;
      target = netRemote[netSpectateId];
      netSpectateAttached = false;
    }
    if (target && !netSpectateAttached) attachSpectate(target);
    if (spectateWrap) {
      var padClass = touchWrap.classList.contains('on') ? 'on' : '';
      if (spectateWrap.className !== padClass) spectateWrap.className = padClass;
    }
    var wrap = $('vl-watch');
    if (!target) {
      if (wrap) wrap.className = netQueued ? 'on queued' : '';
      if (watchLabel) setText(watchLabel, 'watchLabel', netQueued ? 'NEXT ROUND · WAITING FOR A SHIP' : 'SPECTATING · NO SHIPS LEFT');
      return;
    }
    // A chase cam, not a hard attach: after the initial cut the ship is
    // followed with a little lag so boosts and turns read as motion.
    var followRate = 1 - Math.exp(-9 * dt);
    player.pos.lerp(target.pos, followRate);
    player.quat.slerp(target.quat, followRate);
    player.speed = target.speed || 0;
    player.throttle = 0;
    throttle = 0;
    player.bank = 0;
    netSpectateName = target.name || 'PILOT';
    NET.spectateName = netSpectateName;
    NET.spectateIndex = Math.max(0, spectateIndex());
    NET.spectateCount = netSpectateList.length;
    if (wrap) {
      var cls = 'on' + (netQueued ? ' queued' : '');
      if (wrap.className !== cls) wrap.className = cls;
    }
    if (watchLabel) {
      var prefix = netQueued ? 'NEXT ROUND · WATCHING ' : 'SPECTATING ';
      setText(watchLabel, 'watchLabel', prefix + netSpectateName.toUpperCase() +
        ' (' + (Math.max(0, spectateIndex()) + 1) + '/' + netSpectateList.length + ')');
    }
  }

  function onLocalDeath(ev) {
    if (netDead) return;
    netDead = true;
    netSpectateAttached = false;
    netSpectateId = ev && ev.killerId ? ev.killerId : 0;
    netSpectateName = ev && ev.killerName ? ev.killerName : '';
    NET.spectateName = netSpectateName;
    netHull = 0;
    hearts = 0;
    player.node.visible = false;
    player.vel.set(0, 0, 0);
    lockState = 'idle';
    lockTarget = null;
    damageTimer = 0.5;
    shake = Math.max(shake, 1.1);
    var at = ev && ev.at ? new THREE.Vector3(ev.at[0], ev.at[1], ev.at[2]) : player.pos.clone();
    explode(at, C.cyan, 12);
    sfxBoom(12);
    showBanner('SHIP DOWN', ev && ev.killerName ? 'BY ' + ev.killerName : 'THE VOID');
  }

  function handleNetEvent(ev) {
    if (!ev || !ev.kind) return;
    if (ev.kind === 'shot') {
      if (ev.weapon === 'missile') {
        spawnNetMissile(ev);
      } else {
        var pos = new THREE.Vector3(ev.pos[0], ev.pos[1], ev.pos[2]);
        var dir = new THREE.Vector3(ev.dir[0], ev.dir[1], ev.dir[2]);
        if (dir.lengthSq() < 1e-6) dir.set(0, 0, -1);
        dir.normalize();
        var speed = ev.speed || 400;
        bolts.push({
          pos: pos, vel: dir.multiplyScalar(speed), life: 1.7,
          friendly: ev.ownerId === NET.id, dmg: 0, length: 9, width: 1.15,
          color: ev.ownerId === NET.id ? 0x8ef7ff : 0xff6a8a, shotId: ev.id
        });
      }
      return;
    }
    if (ev.kind === 'hit') {
      if (ev.at) {
        spawnParticle(ev.at[0], ev.at[1], ev.at[2], rnd(-5, 5), rnd(-5, 5), rnd(-5, 5), 0.3, 0.5, 0xffe0a0, 2);
      }
      removeNetShot(ev.shotId);
      if (ev.byId === NET.id) hitTimer = 0.18;
      if (ev.targetId === NET.id) {
        netHull = ev.hull;
        netMaxHull = netMaxHull || 100;
        hearts = clamp(Math.ceil((netHull / Math.max(1, netMaxHull)) * maxHearts()), 0, maxHearts());
        damageTimer = 0.45;
        shake = Math.min(1.2, shake + 0.45);
        sfxDamage();
      } else {
        sfxHit();
      }
      return;
    }
    if (ev.kind === 'kill') {
      if (ev.victimId === NET.id) {
        onLocalDeath(ev);
      } else {
        if (ev.at) {
          var at = new THREE.Vector3(ev.at[0], ev.at[1], ev.at[2]);
          explode(at, C.magenta, 8);
        }
        sfxBoom(10);
        if (netRemote[ev.victimId]) netRemote[ev.victimId].node.visible = false;
      }
      if (ev.killerId === NET.id) showToast('TARGET DESTROYED +$' + (ev.reward || 0), '#ffd166');
      try {
        window.dispatchEvent(new CustomEvent('vl-kill', { detail: ev }));
      } catch (e) { /* older embedded browsers */ }
    }
    if (ev.kind === 'sudden') {
      showToast('SUDDEN DEATH · ARENA CLOSING', '#ff5f8d');
      sfxLevel();
      try {
        window.dispatchEvent(new CustomEvent('vl-sudden', { detail: ev }));
      } catch (e) { /* older embedded browsers */ }
    }
  }

  function updateNetBolts(dt) {
    for (var i = bolts.length - 1; i >= 0; i--) {
      var b = bolts[i];
      b.pos.addScaledVector(b.vel, dt);
      b.life -= dt;
      if (b.life <= 0) bolts.splice(i, 1);
    }
  }

  function spawnNetMissile(ev) {
    var pos = new THREE.Vector3(ev.pos[0], ev.pos[1], ev.pos[2]);
    var dir = new THREE.Vector3(ev.dir[0], ev.dir[1], ev.dir[2]);
    if (dir.lengthSq() < 1e-6) dir.set(0, 0, -1);
    dir.normalize();
    var node = new THREE.Group();
    var body = new THREE.Mesh(new THREE.ConeGeometry(0.22, 1.5, 8), neonMat(0xfff0b0));
    body.rotation.x = -Math.PI / 2;
    node.add(body);
    var glow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: GLOW_TEX, color: 0xffb352, transparent: true, opacity: 0.95,
      depthWrite: false, blending: THREE.AdditiveBlending
    }));
    glow.scale.setScalar(2.4);
    glow.position.z = 0.7;
    node.add(glow);
    node.position.copy(pos);
    scene.add(node);
    netMissiles.push({
      id: ev.id, node: node, pos: pos,
      vel: dir.clone().multiplyScalar(ev.speed || 118),
      targetId: ev.targetId, life: 6, speed: ev.speed || 118, turn: 3.6, glow: glow
    });
  }

  function updateNetMissiles(dt) {
    for (var i = netMissiles.length - 1; i >= 0; i--) {
      var m = netMissiles[i];
      var target = netRemote[m.targetId];
      if (target && target.node.visible) {
        var dx = target.pos.x - m.pos.x, dy = target.pos.y - m.pos.y, dz = target.pos.z - m.pos.z;
        var dist = Math.hypot(dx, dy, dz);
        if (dist > 1e-4) {
          var speed = m.vel.length() || m.speed;
          var vx = m.vel.x / speed, vy = m.vel.y / speed, vz = m.vel.z / speed;
          var desiredX = dx / dist, desiredY = dy / dist, desiredZ = dz / dist;
          var dot = clamp(vx * desiredX + vy * desiredY + vz * desiredZ, -1, 1);
          var angle = Math.acos(dot);
          var maxTurn = m.turn * dt;
          if (angle > 1e-4) {
            var t = Math.min(1, maxTurn / angle);
            vx += (desiredX - vx) * t; vy += (desiredY - vy) * t; vz += (desiredZ - vz) * t;
            var vl = Math.hypot(vx, vy, vz) || 1;
            m.vel.set(vx / vl * speed, vy / vl * speed, vz / vl * speed);
          }
        }
      }
      m.pos.addScaledVector(m.vel, dt);
      m.life -= dt;
      m.node.position.copy(m.pos);
      if (m.glow) m.glow.material.opacity = 0.7 + 0.3 * Math.sin(performance.now() / 70);
      if (m.life <= 0) {
        scene.remove(m.node);
        disposeTree(m.node);
        netMissiles.splice(i, 1);
      }
    }
  }

  function removeNetShot(shotId) {
    if (!shotId) return;
    for (var i = netMissiles.length - 1; i >= 0; i--) {
      if (netMissiles[i].id === shotId) {
        scene.remove(netMissiles[i].node);
        disposeTree(netMissiles[i].node);
        netMissiles.splice(i, 1);
        return;
      }
    }
    for (var b = bolts.length - 1; b >= 0; b--) {
      if (bolts[b].shotId === shotId) { bolts.splice(b, 1); return; }
    }
  }

  function clearNetProjectiles() {
    bolts.length = 0;
    for (var i = 0; i < netMissiles.length; i++) {
      scene.remove(netMissiles[i].node);
      disposeTree(netMissiles[i].node);
    }
    netMissiles.length = 0;
  }

  function addNameplate(node, name, color) {
    var c = document.createElement('canvas');
    c.width = 256; c.height = 64;
    var g = c.getContext('2d');
    g.clearRect(0, 0, 256, 64);
    g.font = '700 30px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = '#' + color.getHexString();
    g.shadowColor = g.fillStyle;
    g.shadowBlur = 12;
    g.fillText(String(name || 'PILOT').slice(0, 12).toUpperCase(), 128, 34);
    var tex = new THREE.CanvasTexture(c);
    tex.minFilter = THREE.LinearFilter;
    var mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false });
    var sprite = new THREE.Sprite(mat);
    sprite.position.set(0, 5.2, 0);
    sprite.scale.set(24, 6, 1);
    node.add(sprite);
    node.userData.nameplate = sprite;
    node.userData.nameplateTex = tex;
  }

  /* The nameplate is a canvas texture, so a rename means drawing it again. */
  function refreshNameplate(e) {
    var node = e.node;
    var oldPlate = node.userData.nameplate;
    if (oldPlate) {
      node.remove(oldPlate);
      if (oldPlate.material.map) oldPlate.material.map.dispose();
      oldPlate.material.dispose();
      node.userData.nameplate = null;
    }
    addNameplate(node, (e.isBot ? 'BOT ' : '') + (e.name || 'PILOT'), new THREE.Color(e.accent));
  }

  function updateRemoteShips() {
    var states = NET.sampleRemote(performance.now());
    var seen = {};
    for (var key in states) {
      var s = states[key];
      seen[key] = true;
      var e = netRemote[key];
      if (!e) {
        var node = buildPlayer();
        scene.add(node);
        var id = Number(key);
        var tint = new THREE.Color().setHSL((((id * 0.37) % 1) + 1) % 1, 0.85, 0.62);
        var eng = node.userData.engines || [];
        for (var gi = 0; gi < eng.length; gi++) {
          if (eng[gi].material && eng[gi].material.color) eng[gi].material.color.copy(tint);
        }
        addNameplate(node, (s.isBot ? 'BOT ' : '') + (s.name || 'PILOT'), tint);
        e = {
          type: 'player', name: s.name || 'PILOT', plateName: s.name || 'PILOT', isBot: !!s.isBot, node: node,
          pos: new THREE.Vector3(), quat: new THREE.Quaternion(),
          hp: 100, maxHp: 100, radius: 2.6, accent: tint.getHex(),
          warp: 0, dead: false, speed: 0, strobe: null
        };
        enemies.push(e);
        netRemote[key] = e;
      }
      e.name = s.name || e.name;
      if (e.isBot !== !!s.isBot) {
        e.isBot = !!s.isBot;
        refreshNameplate(e);
      } else if (s.name && s.name !== e.plateName) {
        // The pilot renamed themselves: the nameplate has to follow.
        e.plateName = s.name;
        refreshNameplate(e);
      }
      e.pos.set(s.pos[0], s.pos[1], s.pos[2]);
      e.quat.set(s.quat[0], s.quat[1], s.quat[2], s.quat[3]);
      e.speed = s.speed || 0;
      e.dead = !s.alive;
      e.node.visible = !!s.alive;
      var plate = e.node.userData.nameplate;
      if (plate) {
        var d = camera.position.distanceTo(e.pos);
        var sc = clamp(d * 0.05, 9, 60);
        plate.scale.set(sc, sc * 0.24, 1);
      }
    }
    for (var key2 in netRemote) {
      if (seen[key2]) continue;
      removeRemoteShip(netRemote[key2]);
      delete netRemote[key2];
    }
  }

  function removeRemoteShip(e) {
    scene.remove(e.node);
    if (e.node.userData.nameplateTex) e.node.userData.nameplateTex.dispose();
    disposeTree(e.node);
    var idx = enemies.indexOf(e);
    if (idx >= 0) enemies.splice(idx, 1);
  }

  function clearRemoteShips() {
    for (var key in netRemote) removeRemoteShip(netRemote[key]);
    netRemote = Object.create(null);
  }

  function clearEntities() {
    for (var i = 0; i < enemies.length; i++) {
      scene.remove(enemies[i].node);
      disposeTree(enemies[i].node);
    }
    enemies.length = 0;
    bossRef = null;
    bolts.length = 0;
    for (var s = 0; s < seekers.length; s++) { scene.remove(seekers[s].node); disposeTree(seekers[s].node); }
    seekers.length = 0;
    while (pickups.length) removePickup(pickups.length - 1);
    for (var p = 0; p < particles.length; p++) particles[p].life = 0;
    for (var r = 0; r < rings.length; r++) { rings[r].life = 0; rings[r].mesh.visible = false; }
  }
  function disposeTree(node) {
    node.traverse(function (child) {
      if (child.geometry && child.geometry !== rockGeo && child.geometry !== partGeo &&
          !child.geometry.userData.formaShared) child.geometry.dispose();
    });
  }

  function gameOver() {
    if (ONLINE) return;
    phase = 'lost';
    if (score > best) {
      best = score;
      try { window.localStorage.setItem('dsh-game-studio:void-lance:best', String(best)); } catch (e) { /* sandboxed */ }
    }
    explode(player.pos, C.cyan, 8);
    player.node.visible = false;
    bossWrap.style.display = 'none';
    dockWrap.classList.remove('on');
    dockReadyWrap.classList.remove('on');
    dockReady = false;
    updateCard();
    post({ type: 'state', phase: phase, score: score });
  }

  function togglePause() {
    if (ONLINE) return;
    if (phase === 'playing') {
      phase = 'paused';
      dockReadyWrap.classList.remove('on');
      updateCard();
    } else if (phase === 'paused') {
      phase = 'playing';
      if (dockReady) dockReadyWrap.classList.add('on');
      updateCard();
    }
  }

  /* ---------------------------------------------------- 13b. STARSHIP DOCK */
  /* Between sectors the run parks at the dock. Score paid credits 1:1, so a
   * clean sector buys a rank or two; nothing here touches score or the wave. */
  var DOCK_ORDER = ['speed', 'damage', 'recharge', 'missiles', 'maxHealth', 'repair', 'rockets'];

  function dockCard(id, name, desc, rank, foot, disabled, maxed) {
    var cls = 'dock-item' + (maxed ? ' maxed' : disabled ? ' locked' : '');
    return '<button type="button" class="' + cls + '" data-buy="' + id + '"' +
      (disabled ? ' disabled' : '') + '>' +
      '<span class="di-head"><span class="di-name">' + name + '</span>' +
      '<span class="di-rank">' + rank + '</span></span>' +
      '<span class="di-desc">' + desc + '</span>' +
      '<span class="di-price">' + foot + '</span></button>';
  }

  function renderDock() {
    if (!dockItemsEl) return;
    var d = R.dock, html = '', atMax, price;
    // Speed
    atMax = upgrades.speed >= d.speedMax;
    price = dockPrice(d.speedCost, d.speedCostStep, upgrades.speed);
    html += dockCard('speed', 'ENGINE TUNE', '+' + Math.round(d.speedStep * 100) + '% top speed and afterburner',
      'RANK ' + upgrades.speed + '/' + d.speedMax, atMax ? 'MAXED' : '$' + price, atMax || dollars < price, atMax);
    // Gun damage
    atMax = upgrades.damage >= d.damageMax;
    price = dockPrice(d.damageCost, d.damageCostStep, upgrades.damage);
    html += dockCard('damage', 'GUN DAMAGE', '+' + Math.round(d.damageStep * 100) + '% laser damage',
      'RANK ' + upgrades.damage + '/' + d.damageMax, atMax ? 'MAXED' : '$' + price, atMax || dollars < price, atMax);
    // Gun recharge
    atMax = upgrades.recharge >= d.rechargeMax;
    price = dockPrice(d.rechargeCost, d.rechargeCostStep, upgrades.recharge);
    html += dockCard('recharge', 'GUN RECHARGE', '+' + Math.round(d.rechargeStep * 100) + '% fire rate and energy regen',
      'RANK ' + upgrades.recharge + '/' + d.rechargeMax, atMax ? 'MAXED' : '$' + price, atMax || dollars < price, atMax);
    // Missile bays
    atMax = upgrades.missiles >= d.missileMax;
    price = dockPrice(d.missileCost, d.missileCostStep, upgrades.missiles);
    html += dockCard('missiles', 'MISSILE BAYS', '+' + Math.round(d.missileStep) + ' maximum missile',
      'CAP ' + maxMissiles(), atMax ? 'MAXED' : '$' + price, atMax || dollars < price, atMax);
    // Max hull
    atMax = upgrades.maxHealth >= d.maxHealthMax;
    price = dockPrice(d.maxHealthCost, d.maxHealthCostStep, upgrades.maxHealth);
    html += dockCard('maxHealth', 'MAX HEALTH', '+' + Math.round(d.maxHealthStep) + ' maximum hull pip',
      'HULL ' + maxHearts(), atMax ? 'MAXED' : '$' + price, atMax || dollars < price, atMax);
    // Repair current hull
    atMax = hearts >= maxHearts();
    price = d.repairCost;
    html += dockCard('repair', 'HULL REPAIR', 'Weld ' + d.repairHeal + ' hull pip back on',
      'HULL ' + hearts + '/' + maxHearts(), atMax ? 'HULL FULL' : '$' + price, atMax || dollars < price, false);
    // Rockets
    atMax = missiles >= maxMissiles();
    price = d.rocketCost;
    html += dockCard('rockets', 'BUY ROCKETS', '+' + d.rocketPack + ' missile in the bay',
      'LOADED ' + missiles + '/' + maxMissiles(), atMax ? 'BAYS FULL' : '$' + price, atMax || dollars < price, false);
    dockItemsEl.innerHTML = html;
    dockFundsEl.textContent = '$' + dollars;
    dockSubEl.textContent = 'SECTOR ' + pad(level) + ' CLEARED · NEXT: SECTOR ' + pad(level + 1) +
      ' · SPEND CREDITS OR LAUNCH';
    dockLaunchBtn.textContent = 'LAUNCH SECTOR ' + pad(level + 1) + ' ▶';
  }

  function buyDockItem(id) {
    var d = R.dock, cost = 0, bought = false;
    if (id === 'speed' && upgrades.speed < d.speedMax) {
      cost = dockPrice(d.speedCost, d.speedCostStep, upgrades.speed);
      if (dollars >= cost) { dollars -= cost; upgrades.speed += 1; bought = true; }
    } else if (id === 'damage' && upgrades.damage < d.damageMax) {
      cost = dockPrice(d.damageCost, d.damageCostStep, upgrades.damage);
      if (dollars >= cost) { dollars -= cost; upgrades.damage += 1; bought = true; }
    } else if (id === 'recharge' && upgrades.recharge < d.rechargeMax) {
      cost = dockPrice(d.rechargeCost, d.rechargeCostStep, upgrades.recharge);
      if (dollars >= cost) { dollars -= cost; upgrades.recharge += 1; bought = true; }
    } else if (id === 'missiles' && upgrades.missiles < d.missileMax) {
      cost = dockPrice(d.missileCost, d.missileCostStep, upgrades.missiles);
      if (dollars >= cost) {
        dollars -= cost;
        upgrades.missiles += Math.max(1, Math.round(d.missileStep));
        rebuildMissilePips();
        bought = true;
      }
    } else if (id === 'maxHealth' && upgrades.maxHealth < d.maxHealthMax) {
      cost = dockPrice(d.maxHealthCost, d.maxHealthCostStep, upgrades.maxHealth);
      if (dollars >= cost) {
        dollars -= cost;
        upgrades.maxHealth += Math.max(1, Math.round(d.maxHealthStep));
        hearts = Math.min(maxHearts(), hearts + 1);
        rebuildHullPips();
        bought = true;
      }
    } else if (id === 'repair') {
      cost = d.repairCost;
      if (hearts < maxHearts() && dollars >= cost) {
        dollars -= cost;
        hearts = Math.min(maxHearts(), hearts + Math.max(1, Math.round(d.repairHeal)));
        healFlash = 0.7; healPips = 1;
        bought = true;
      }
    } else if (id === 'rockets') {
      cost = d.rocketCost;
      if (missiles < maxMissiles() && dollars >= cost) {
        dollars -= cost;
        missiles = Math.min(maxMissiles(), missiles + Math.max(1, Math.round(d.rocketPack)));
        bought = true;
      }
    }
    if (bought) {
      blip(720, 0.1, 'triangle', 0.06, 1240);
      setTimeout(function () { blip(1180, 0.16, 'sine', 0.055, 1560); }, 70);
      renderDock();
    } else {
      blip(180, 0.09, 'square', 0.03, 140);
    }
    return bought;
  }

  function openDock(force) {
    if (ONLINE) return false;
    if (phase !== 'playing') return false;
    if (!dockReady && !force) return false;
    dockReady = false;
    dockAutoLeft = 0;
    dockAutoTick = -1;
    dockBtnSpan.textContent = DOCK_PROMPT;
    dockReadyWrap.classList.remove('on');
    phase = 'dock';
    paused = false;
    waveCleared = false;
    waveTimer = 0;
    autoInput.yaw = 0; autoInput.pitch = 0; autoInput.fire = false;
    dockAutoAt = performance.now() + 1600;
    dockAutoBought = false;
    renderDock();
    dockWrap.classList.add('on');
    updateCard();
    post({ type: 'state', phase: publicPhase(), score: score, hearts: hearts, dollars: dollars });
    return true;
  }

  function launchFromDock() {
    if (ONLINE) return false;
    if (phase !== 'dock') return false;
    dockWrap.classList.remove('on');
    dockReadyWrap.classList.remove('on');
    dockReady = false;
    level += 1;
    waveCleared = false;
    waveTimer = 0;
    phase = 'playing';
    invulnerable = 1.2;
    bossWrap.style.display = 'none';
    spawnWave(level);
    updateCard();
    post({ type: 'state', phase: phase, score: score, hearts: hearts, dollars: dollars });
    return true;
  }

  /* The studio autopilot spends its cheapest upgrade, then launches — enough
   * to prove the dock works in a headless run without stalling the wave. */
  function autopilotDockBuy() {
    if (dockAutoBought) return;
    dockAutoBought = true;
    for (var i = 0; i < DOCK_ORDER.length; i++) {
      if (DOCK_ORDER[i] !== 'repair' && DOCK_ORDER[i] !== 'rockets') {
        if (buyDockItem(DOCK_ORDER[i])) return;
      }
    }
  }

  dockItemsEl.addEventListener('click', function (event) {
    var node = event.target;
    while (node && node !== dockItemsEl) {
      if (node.getAttribute && node.getAttribute('data-buy')) {
        buyDockItem(node.getAttribute('data-buy'));
        return;
      }
      node = node.parentNode;
    }
  });
  dockLaunchBtn.addEventListener('click', function (event) {
    event.preventDefault();
    launchFromDock();
  });
  dockBtn.addEventListener('click', function (event) {
    event.preventDefault();
    openDock();
  });

  /* ----------------------------------------------------------- 13c. MAIN MENU */
  /* The first screen a pilot sees. It replaces the old title card: three doors
   * (single player, multiplayer, settings) and a settings panel that holds the
   * pilot preferences. The menu lives inside the title phase, so the studio
   * contract (phase 'title') is unchanged. */
  var MENU_SERVER = (R.online && R.online.serverUrl) || 'https://starships.yourdev.net';
  var BASE_RADAR_RANGE = R.radarRange;   // the online room widens it; restore on the way back
  var SETTINGS_KEY = 'dsh-game-studio:void-lance:settings';
  var DEFAULT_NAME = '';        // no callsign chosen yet: the room assigns one
  var settings = { invertPitch: false, playerName: DEFAULT_NAME };
  var menuScreen = 'main';      // main | settings | multi
  var menuIndex = 0;            // highlighted row of the current screen
  var menuSuppressed = false;   // deep link (?play=multi): skip straight to the join
  var menuOverlay = false;     // the settings stand on top of a running round
  var netWanted = false;        // the pilot asked for the multiplayer sector
  var multiNavigating = false;  // already handed the page over to the server
  var multiBlocked = false;     // the sector client is not served from this page

  /* The pilot name is free text, so it is trimmed and stripped of anything the
   * sector server would refuse (control characters and angle brackets). */
  function sanitizeName(value) {
    var text = String(value == null ? '' : value).replace(/[\u0000-\u001f<>]/g, '').replace(/\s+/g, ' ').trim();
    if (text.length > 16) text = text.slice(0, 16);
    return text;
  }

  function loadSettings() {
    try {
      var raw = window.localStorage.getItem(SETTINGS_KEY);
      if (!raw) return;
      var parsed = JSON.parse(raw);
      if (parsed && typeof parsed.invertPitch === 'boolean') settings.invertPitch = parsed.invertPitch;
      if (parsed && typeof parsed.playerName === 'string') {
        // An empty string means "no callsign chosen": the room assigns one.
        settings.playerName = sanitizeName(parsed.playerName);
      }
    } catch (e) { /* sandboxed hosts throw */ }
  }
  function saveSettings() {
    try { window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (e) { /* sandboxed */ }
  }

  /* The pilot name is also the sector client's join name: it is written to the
   * online storage key so the next join (and the next page load) uses it, and
   * a live room is told about the change right away. */
  function applyPlayerName() {
    var name = settings.playerName;
    try {
      if (name) window.localStorage.setItem('vl-online-name', name);
      else window.localStorage.removeItem('vl-online-name');
    } catch (e) { /* sandboxed */ }
    if (window.VL_NET) {
      if (typeof window.VL_NET.setName === 'function') window.VL_NET.setName(name);
      else if (window.VL_NET.name !== name) window.VL_NET.name = name;
    }
  }

  function menuOpen() { return menuOverlay || (phase === 'title' && !menuSuppressed); }

  /* The settings can also be opened over a running online round (the pilot
   * wants to change their callsign while the sector fights on). The overlay
   * stands on top of the game, the round keeps running, and BACK returns to
   * it. */
  function openSettingsOverlay() {
    menuOverlay = true;
    menuScreen = 'settings';
    menuIndex = 0;
    setOnlineOverlay(false);
    renderMenu();
  }

  function closeMenuOverlay() {
    menuOverlay = false;
    menuScreen = 'main';
    menuIndex = 0;
    setOnlineOverlay(true);
    renderMenu();
  }

  /* The online shell draws its own status bar, refit window and ready button.
   * While the main menu is up they would sit on top of it, so they only come
   * back once the pilot has asked for the sector. */
  function setOnlineOverlay(visible) {
    var overlay = document.getElementById('vl-online');
    if (overlay) overlay.style.display = visible ? '' : 'none';
  }

  /* Is the sector client served from the page we are already on? Then there is
   * nowhere to hop to: this build has no transport, and reloading ourselves
   * would only loop. */
  function samePage(url) {
    var here = String(window.location.href).split('#')[0].split('?')[0].replace(/\/+$/, '');
    var there = String(url).split('#')[0].split('?')[0].replace(/\/+$/, '');
    return here === there;
  }

  /* The rows the pilot can move through on the current screen. */
  function menuRows() {
    if (menuScreen === 'settings') return ['pitch', 'name', 'back'];
    if (menuScreen === 'multi') return ['open-multi', 'back'];
    return ['single', 'multi', 'settings'];
  }

  function renderMenu() {
    if (!menuWrap) return;
    var open = menuOpen();
    menuWrap.style.display = open ? 'flex' : 'none';
    menuWrap.classList.toggle('on', open);
    if (!open) return;
    menuSettingsEl.classList.toggle('on', menuScreen === 'settings');
    menuMultiEl.classList.toggle('on', menuScreen === 'multi');
    // A sub-screen replaces the main list so there is only one thing to read.
    menuListEl.style.display = menuScreen === 'main' ? '' : 'none';
    if (menuTitleEl) {
      var heading = menuScreen === 'settings' ? 'SETTINGS' : (menuScreen === 'multi' ? 'MULTIPLAYER' : 'MAIN MENU');
      if (menuTitleEl.textContent !== heading) menuTitleEl.textContent = heading;
    }
    var rows = menuRows();
    if (menuIndex >= rows.length) menuIndex = 0;
    var active = rows[menuIndex];
    var items = menuWrap.querySelectorAll('.menu-item');
    for (var i = 0; i < items.length; i++) {
      items[i].classList.toggle('sel', items[i].getAttribute('data-row') === active);
    }
    if (optPitchEl) optPitchEl.classList.toggle('sel', menuScreen === 'settings' && active === 'pitch');
    optPitchStateEl.textContent = settings.invertPitch ? 'ON' : 'OFF';
    optPitchStateEl.classList.toggle('off', !settings.invertPitch);
    if (optNameEl) optNameEl.classList.toggle('sel', menuScreen === 'settings' && active === 'name');
    if (optNameStateEl) optNameStateEl.textContent = settings.playerName || 'AUTO';
    menuFootEl.innerHTML = 'BEST <b>' + best + '</b> · ' + (settings.playerName || 'AUTO') + ' · ' +
      (settings.invertPitch ? 'PITCH FLIPPED' : 'PITCH NORMAL') + ' · M MUTE';
    if (menuScreen === 'multi') updateMultiStatus();
  }

  function updateMultiStatus() {
    if (!menuMultiStatusEl) return;
    var text;
    if (multiBlocked) {
      text = 'MULTIPLAYER IS NOT SERVED FROM THIS PAGE · this is the single-player build, ' +
        'so it cannot open a link to the sector. The multiplayer client has to be deployed ' +
        'at ' + MENU_SERVER.replace(/^https?:\/\//, '') + '.';
    } else if (!NET) {
      text = multiNavigating
        ? 'OPENING THE MULTIPLAYER SECTOR…'
        : 'THE MULTIPLAYER SECTOR IS HOSTED AT ' + MENU_SERVER.replace(/^https?:\/\//, '');
    } else if (NET.status === 'error') {
      text = 'CONNECTION FAILED · ' + (NET.statusDetail || 'SERVER UNREACHABLE');
    } else if (NET.status === 'ready') {
      text = NET.you && NET.you.queued
        ? 'QUEUED FOR THE NEXT ROUND'
        : 'LINK ESTABLISHED · ' + (NET.humans || 1) + ' PILOT' + ((NET.humans || 1) === 1 ? '' : 'S') + ' IN THE SECTOR';
    } else {
      text = 'CONNECTING TO THE MULTIPLAYER SECTOR…';
    }
    if (menuMultiStatusEl.textContent !== text) menuMultiStatusEl.textContent = text;
  }

  function toggleInvertPitch() {
    settings.invertPitch = !settings.invertPitch;
    saveSettings();
    updateHintText();
    blip(settings.invertPitch ? 980 : 520, 0.12, 'triangle', 0.05, 1400);
    renderMenu();
  }

  /* --- the pilot name editor -------------------------------------------
   * The name is edited in a real text field, so it works with a keyboard, a
   * phone keyboard and a mouse. The field lives outside the menu rows, so a
   * click in it never trips the row handler. */
  function nameEditorOpen() { return !!(nameEditEl && nameEditEl.classList.contains('on')); }

  function openNameEditor() {
    if (!nameEditEl) return;
    nameEditEl.classList.add('on');
    if (nameHintEl) nameHintEl.style.display = '';
    if (nameInputEl) {
      nameInputEl.value = settings.playerName;
      nameInputEl.focus();
      try { nameInputEl.setSelectionRange(0, nameInputEl.value.length); } catch (e) { /* older browsers */ }
    }
    blip(760, 0.1, 'triangle', 0.04, 1200);
    renderMenu();
  }

  function closeNameEditor() {
    if (nameEditEl) nameEditEl.classList.remove('on');
    if (nameHintEl) nameHintEl.style.display = 'none';
    renderMenu();
  }

  /* Commit the typed name. An empty field clears the callsign and lets the
   * room assign the default one again. */
  function commitName() {
    var text = sanitizeName(nameInputEl ? nameInputEl.value : '');
    settings.playerName = text;
    saveSettings();
    applyPlayerName();
    closeNameEditor();
    blip(940, 0.12, 'triangle', 0.05, 1500);
  }

  function randomName() {
    var pool = ['NOVA', 'RAVEN', 'ECHO', 'VECTOR', 'ONYX', 'ZENITH', 'HALO', 'DRIFT', 'AURORA', 'QUARTZ'];
    var pick = pool[Math.floor(Math.random() * pool.length)] + '-' +
      String(Math.floor(Math.random() * 900) + 100);
    if (nameInputEl) nameInputEl.value = pick;
    blip(660, 0.1, 'triangle', 0.04, 1200);
  }

  /* The bottom hint line has to tell the truth about the pitch axis. */
  function updateHintText() {
    var el = $('vl-hint');
    if (!el) return;
    el.textContent = 'W/S thrust · ' + (settings.invertPitch ? '↑/↓ pitch (flipped: ↑ noses up)' : '↑/↓ pitch (inverted, loops)') +
      ' · A/D yaw · Q/E or ←/→ roll · SHIFT boost · SPACE lasers · F missiles · P pause';
  }

  /* The lead pip only means something once the pilot has seen it move ahead
   * of a crossing hostile, so the first sector says so out loud. */
  var leadTipShown = false;
  function showLeadTip() {
    if (leadTipShown) return;
    leadTipShown = true;
    showToast('AMBER BOX = SHOOT AHEAD OF A CROSSING SHIP', '#ffc25c');
  }

  /* Single player: the offline run. In the online shell the pilot is already
   * holding a socket, so drop the link first and fly the offline game. */
  function startSinglePlayer() {
    if (ONLINE) goOffline();
    netWanted = false;
    menuScreen = 'main';
    menuIndex = 0;
    initAudio();
    start();
  }

  /* Multiplayer. The online shell already owns the transport, so the join is
   * just a flag. The offline build cannot open a socket (the studio CSP
   * forbids it), so it hands the page over to the hosted sector instead. */
  function joinMultiplayer() {
    menuScreen = 'multi';
    menuIndex = 0;
    if (ONLINE) {
      netWanted = true;
      if (NET && NET.rejoin) NET.rejoin();
      setOnlineOverlay(true);
      updateMultiStatus();
      renderMenu();
      return;
    }
    var url = MENU_SERVER.replace(/\/+$/, '') + '/?play=multi';
    if (menuMultiLinkEl) menuMultiLinkEl.setAttribute('href', url);
    if (samePage(url)) {
      // The sector address is this very page and this page has no transport:
      // the multiplayer client is simply not deployed here. Say that instead
      // of reloading the same document forever.
      multiBlocked = true;
      multiNavigating = false;
      updateMultiStatus();
      renderMenu();
      return;
    }
    multiBlocked = false;
    multiNavigating = true;
    updateMultiStatus();
    renderMenu();
    // Give the panel one frame to paint the status line before the hop.
    window.setTimeout(function () {
      if (!multiNavigating) return;
      try { window.location.href = url; } catch (e) { /* blocked host */ }
    }, 250);
  }

  /* Last resort when the sector client is not reachable from this page: open
   * it in a separate tab so the pilot can get there by hand. */
  function openSectorTab() {
    var url = MENU_SERVER.replace(/\/+$/, '') + '/?play=multi';
    try { window.open(url, '_blank', 'noopener'); } catch (e) { /* popup blocked */ }
  }

  function openSettings() {
    menuScreen = 'settings';
    menuIndex = 0;
    renderMenu();
  }

  function activateMenuRow(row) {
    if (row === 'single') { startSinglePlayer(); return; }
    if (row === 'multi') { joinMultiplayer(); return; }
    if (row === 'settings') { openSettings(); return; }
    if (row === 'pitch') { toggleInvertPitch(); return; }
    if (row === 'name') { openNameEditor(); return; }
    if (row === 'open-multi') { openSectorTab(); return; }
    if (row === 'back') {
      if (menuOverlay) { closeMenuOverlay(); return; }
      closeNameEditor();
      menuScreen = 'main'; menuIndex = 0; multiNavigating = false; renderMenu();
      return;
    }
  }

  function menuKey(event) {
    var code = event.code;
    /* While the name field has focus it owns the keyboard: typing must not
     * navigate the menu, ENTER saves and ESC cancels. */
    if (event.target && (event.target.tagName === 'INPUT' || event.target.tagName === 'TEXTAREA')) {
      if (code === 'Enter' || code === 'NumpadEnter') { commitName(); event.preventDefault(); }
      else if (code === 'Escape') { closeNameEditor(); event.preventDefault(); }
      return;
    }
    if (code === 'Escape') {
      if (nameEditorOpen()) { closeNameEditor(); event.preventDefault(); return; }
      if (menuOverlay) { closeMenuOverlay(); event.preventDefault(); return; }
      if (menuScreen !== 'main') { closeNameEditor(); menuScreen = 'main'; menuIndex = 0; renderMenu(); }
      event.preventDefault();
      return;
    }
    var rows = menuRows();
    if (code === 'ArrowUp' || code === 'KeyW') {
      menuIndex = (menuIndex - 1 + rows.length) % rows.length;
      renderMenu();
      event.preventDefault();
      return;
    }
    if (code === 'ArrowDown' || code === 'KeyS') {
      menuIndex = (menuIndex + 1) % rows.length;
      renderMenu();
      event.preventDefault();
      return;
    }
    if (code === 'Enter' || code === 'NumpadEnter' || code === 'Space') {
      activateMenuRow(rows[menuIndex]);
      event.preventDefault();
      return;
    }
    var digit = /^(?:Digit|Numpad)([1-9])$/.exec(code);
    if (digit) {
      var index = parseInt(digit[1], 10) - 1;
      if (index < rows.length) {
        menuIndex = index;
        activateMenuRow(rows[index]);
      }
      event.preventDefault();
    }
  }

  /* Back to the main menu from the pause / game-over cards. */
  function openMainMenu() {
    if (ONLINE) goOffline();
    netWanted = false;
    phase = 'title';
    paused = false;
    menuScreen = 'main';
    menuIndex = 0;
    multiNavigating = false;
    dockWrap.classList.remove('on');
    dockReadyWrap.classList.remove('on');
    dockReady = false;
    updateCard();
    post({ type: 'state', phase: publicPhase(), score: score, hearts: hearts, dollars: dollars });
  }

  /* Menu wiring: clicks and taps on the panel, plus the card buttons. */
  if (menuWrap) {
    optPitchEl = menuSettingsEl.querySelector('[data-row="pitch"]');
    optNameEl = menuSettingsEl.querySelector('[data-row="name"]');
    menuWrap.addEventListener('click', function (event) {
      var node = event.target;
      while (node && node !== menuWrap) {
        if (node.getAttribute && node.getAttribute('data-row')) {
          event.preventDefault();
          event.stopPropagation();
          var row = node.getAttribute('data-row');
          var rows = menuRows();
          for (var i = 0; i < rows.length; i++) if (rows[i] === row) menuIndex = i;
          activateMenuRow(row);
          return;
        }
        node = node.parentNode;
      }
    });
  }
  /* The name field: SAVE commits, RANDOM fills a callsign, and a change event
   * (the pilot tabbed away) commits too, so a phone never loses the name. */
  if (nameSaveBtn) {
    nameSaveBtn.addEventListener('click', function (event) {
      event.preventDefault();
      event.stopPropagation();
      commitName();
    });
  }
  if (nameRandomBtn) {
    nameRandomBtn.addEventListener('click', function (event) {
      event.preventDefault();
      event.stopPropagation();
      randomName();
      if (nameInputEl) nameInputEl.focus();
    });
  }
  if (nameInputEl) {
    nameInputEl.addEventListener('change', function () {
      if (nameEditorOpen()) commitName();
    });
    nameInputEl.addEventListener('blur', function () {
      if (nameEditorOpen()) commitName();
    });
  }
  card.addEventListener('click', function (event) {
    var node = event.target;
    while (node && node !== card) {
      if (node.getAttribute && node.getAttribute('data-card-action')) {
        event.preventDefault();
        event.stopPropagation();
        if (node.getAttribute('data-card-action') === 'menu') openMainMenu();
        return;
      }
      node = node.parentNode;
    }
  });
  loadSettings();
  applyPlayerName();
  updateHintText();

  /* ----------------------------------------------------------------- 14. INPUT */
  var keys = {};
  var KEYMAP = {
    KeyW: 'thrustUp', KeyS: 'thrustDown',
    ArrowUp: 'up', ArrowDown: 'down',
    KeyA: 'left', KeyD: 'right',
    KeyQ: 'rollLeft', ArrowLeft: 'rollLeft',
    KeyE: 'rollRight', ArrowRight: 'rollRight',
    ShiftLeft: 'boost', ShiftRight: 'boost', Space: 'fire'
  };
  window.addEventListener('keydown', function (event) {
    var tag = event.target && event.target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') {
      // A text field owns the keyboard: only the menu gets to see the keys,
      // and it ignores everything but ENTER and ESC.
      if (menuOpen()) menuKey(event);
      return;
    }
    if (event.code === 'KeyM') { muted = !muted; return; }
    if (menuOpen()) {
      // The main menu owns the keyboard while it is up: no thrust, no restart.
      menuKey(event);
      return;
    }
    if (ONLINE && spectating()) {
      // While watching, the roll keys are free: use them to cycle ships.
      if (event.code === 'ArrowLeft' || event.code === 'KeyA') {
        cycleSpectate(-1);
        event.preventDefault();
        return;
      }
      if (event.code === 'ArrowRight' || event.code === 'KeyD') {
        cycleSpectate(1);
        event.preventDefault();
        return;
      }
    }
    if (ONLINE) {
      if (event.code === 'Enter' || event.code === 'NumpadEnter') {
        if (NET.status === 'ready' && NET.phase === 'freeze') {
          NET.ready();
          event.preventDefault();
          return;
        }
      }
      if (event.code === 'KeyP' || event.code === 'Escape') {
        event.preventDefault();
        return;
      }
    }
    if (event.code === 'KeyP' || event.code === 'Escape') {
      if (phase === 'playing' || phase === 'paused') { togglePause(); event.preventDefault(); }
      return;
    }
    if (phase === 'dock') {
      if (event.code === 'Enter' || event.code === 'NumpadEnter' || event.code === 'Space') launchFromDock();
      else {
        var dm = /^(?:Digit|Numpad)([1-7])$/.exec(event.code);
        if (dm) buyDockItem(DOCK_ORDER[parseInt(dm[1], 10) - 1]);
      }
      event.preventDefault();
      return;
    }
    if (phase === 'playing' && dockReady && (event.code === 'Enter' || event.code === 'NumpadEnter')) {
      openDock();
      event.preventDefault();
      return;
    }
    if (event.code === 'KeyF' || event.code === 'KeyX') {
      if (ONLINE) {
        if (phase === 'playing' && NET.phase === 'live' && !netDead && !netQueued) netMissileRequest = true;
      } else if (phase === 'playing') {
        launchMissile();
      }
      return;
    }
    if (KEYMAP[event.code]) {
      keys[KEYMAP[event.code]] = true;
      initAudio();
      event.preventDefault();
      return;
    }
    if (phase !== 'playing' && phase !== 'paused' && canRestart()) start();
    else if (phase === 'playing') initAudio();
  }, true);
  window.addEventListener('keyup', function (event) { if (KEYMAP[event.code]) keys[KEYMAP[event.code]] = false; }, true);
  window.addEventListener('blur', function () { keys = {}; endTouch(); });

  // touch / joystick
  var touchMode = (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) || 'ontouchstart' in window;
  if (touchMode) { touchWrap.classList.add('on'); hud.classList.add('touch'); }
  var joyPointer = null, joyOrigin = { x: 0, y: 0 }, joyVec = { x: 0, y: 0 };
  var fireHeld = false;

  function beginTouchUI() {
    if (!touchWrap.classList.contains('on')) {
      touchWrap.classList.add('on');
      hud.classList.add('touch');
    }
  }
  canvas.addEventListener('pointerdown', function (event) {
    initAudio();
    try { canvas.focus(); window.focus(); } catch (e) { /* focus is best effort */ }
    if (event.pointerType !== 'mouse') beginTouchUI();
    if (phase !== 'playing') {
      // The main menu has its own buttons; a stray tap must not launch a run.
      if (menuOpen()) return;
      if (canRestart()) start();
      return;
    }
    if (ONLINE && NET.phase !== 'live') return;
    if (event.pointerType === 'mouse') { keys.fire = true; return; }
    if (joyPointer === null && event.clientX < window.innerWidth * 0.55) {
      joyPointer = event.pointerId;
      joyOrigin.x = event.clientX;
      joyOrigin.y = event.clientY;
      joyVec.x = 0; joyVec.y = 0;
      joy.style.display = 'block';
      joy.style.left = event.clientX + 'px';
      joy.style.top = event.clientY + 'px';
      joyKnob.style.transform = 'translate(0px,0px)';
      try { canvas.setPointerCapture(event.pointerId); } catch (e) { /* not captured */ }
    }
  });
  canvas.addEventListener('pointermove', function (event) {
    if (event.pointerId !== joyPointer) return;
    var dx = event.clientX - joyOrigin.x, dy = event.clientY - joyOrigin.y;
    var len = Math.hypot(dx, dy), max = 52;
    if (len > max) { dx = dx / len * max; dy = dy / len * max; }
    joyVec.x = dx / max; joyVec.y = dy / max;
    joyKnob.style.transform = 'translate(' + dx.toFixed(0) + 'px,' + dy.toFixed(0) + 'px)';
  });
  function endTouch(event) {
    if (event && event.pointerId !== undefined && event.pointerId !== joyPointer) return;
    joyPointer = null;
    joyVec.x = 0; joyVec.y = 0;
    joy.style.display = 'none';
  }
  canvas.addEventListener('pointerup', function (event) { if (event.pointerType === 'mouse') keys.fire = false; endTouch(event); });
  canvas.addEventListener('pointercancel', function (event) { keys.fire = false; endTouch(event); });
  canvas.addEventListener('contextmenu', function (event) { event.preventDefault(); });

  fireBtn.addEventListener('pointerdown', function (event) {
    event.preventDefault(); event.stopPropagation();
    fireHeld = true; fireBtn.classList.add('down');
    initAudio();
    if (phase !== 'playing' && !menuOpen() && canRestart()) start();
  });
  fireBtn.addEventListener('pointerup', function (event) { event.stopPropagation(); fireHeld = false; fireBtn.classList.remove('down'); });
  fireBtn.addEventListener('pointercancel', function () { fireHeld = false; fireBtn.classList.remove('down'); });
  mslBtn.addEventListener('pointerdown', function (event) {
    event.preventDefault(); event.stopPropagation();
    initAudio();
    if (ONLINE) {
      if (NET.phase === 'live' && !netDead && !netQueued) netMissileRequest = true;
    } else if (phase === 'playing') {
      launchMissile();
    } else if (canRestart() && !menuOpen()) {
      start();
    }
  });
  mslBtn.addEventListener('pointerup', function (event) { event.stopPropagation(); });
  thrUpBtn.addEventListener('pointerdown', function (event) {
    event.preventDefault(); event.stopPropagation();
    thrustHeld = 1; thrUpBtn.classList.add('down'); initAudio();
    if (phase !== 'playing' && !menuOpen() && canRestart()) start();
  });
  function wireSpectateButtons(prev, next) {
    if (prev) {
      prev.addEventListener('pointerdown', function (event) {
        event.preventDefault(); event.stopPropagation();
        cycleSpectate(-1); initAudio();
      });
      prev.addEventListener('pointerup', function (event) { event.stopPropagation(); });
    }
    if (next) {
      next.addEventListener('pointerdown', function (event) {
        event.preventDefault(); event.stopPropagation();
        cycleSpectate(1); initAudio();
      });
      next.addEventListener('pointerup', function (event) { event.stopPropagation(); });
    }
  }
  wireSpectateButtons(spPrev, spNext);
  wireSpectateButtons(watchPrev, watchNext);

  thrDownBtn.addEventListener('pointerdown', function (event) {
    event.preventDefault(); event.stopPropagation();
    thrustHeld = -1; thrDownBtn.classList.add('down'); initAudio();
    if (phase !== 'playing' && !menuOpen() && canRestart()) start();
  });
  function endThrust(event) {
    if (event) event.stopPropagation();
    thrustHeld = 0;
    thrUpBtn.classList.remove('down');
    thrDownBtn.classList.remove('down');
  }
  thrUpBtn.addEventListener('pointerup', endThrust);
  thrDownBtn.addEventListener('pointerup', endThrust);
  thrUpBtn.addEventListener('pointercancel', endThrust);
  thrDownBtn.addEventListener('pointercancel', endThrust);
  function canRestart() { return performance.now() - startedAt > 450; }

  /* ----------------------------------------------------------- 15. SHIP ACTIONS */
  /* Flight model: the ship rotates about its own axes, so pitching never
   * clamps — hold W and you loop right over the top. */
  var AXIS_X = new THREE.Vector3(1, 0, 0);
  var AXIS_Y = new THREE.Vector3(0, 1, 0);
  var AXIS_Z = new THREE.Vector3(0, 0, 1);
  var stepQ = new THREE.Quaternion();
  var bankQ = new THREE.Quaternion();
  var renderQuat = new THREE.Quaternion();
  function updateRenderQuat() {
    bankQ.setFromAxisAngle(AXIS_Z, player.bank);
    renderQuat.copy(player.quat).multiply(bankQ);
    return renderQuat;
  }
  function rotateLocal(axis, angle) {
    if (!angle) return;
    stepQ.setFromAxisAngle(axis, angle);
    player.quat.multiply(stepQ);
    player.quat.normalize();
  }
  function shipForward(out) { return out.copy(FORWARD).applyQuaternion(updateRenderQuat()); }
  /* Lasers fire straight down the crosshair — no target snapping, unlike the
   * seekers, which home. The pilot has to put the pip on the hostile; the
   * aim-ahead pip in the HUD shows where to put it for a moving ship. */
  var LASER_SPEED = 400;
  function fireLaser() {
    if (energy < R.energyCost) return;
    energy -= R.energyCost;
    var q = player.quat;
    var fwd = tmpA.copy(FORWARD).applyQuaternion(q);
    var right = tmpB.copy(RIGHT).applyQuaternion(q);
    player.muzzle = (player.muzzle + 1) % 2;
    var side = player.muzzle === 0 ? -1 : 1;
    var origin = tmpC.copy(player.pos).addScaledVector(right, side * 1.0).addScaledVector(fwd, 2.4);
    // The crosshair *is* the camera's optical axis, so shoot along it. The
    // bolt is spent where the pilot is shooting — the aim-ahead pip when
    // there is one — so it dies on the crosshair instead of sailing past it.
    tmpD.set(0, 0, -1).applyQuaternion(camera.quaternion);
    var converge = 100;
    if (aimTarget) {
      var aimDist = aimTarget.pos.distanceTo(player.pos);
      if (aimDist > 20 && aimDist < 400) {
        converge = aimDist;
        if (leadTarget === aimTarget) {
          var pipDist = leadPoint.distanceTo(player.pos);
          if (pipDist > 20 && pipDist < 400) converge = pipDist;
        }
      }
    }
    var shotDir = tmpE.copy(camClean).addScaledVector(tmpD, converge).sub(origin).normalize();
    bolts.push({
      pos: origin.clone(), vel: shotDir.clone().multiplyScalar(LASER_SPEED),
      // The bolt is spent when it reaches the crosshair: it dies at the
      // convergence point instead of sailing past it and crossing the other
      // barrel's bolt on the way out.
      life: converge / LASER_SPEED + 0.015,
      friendly: true, dmg: R.laserDamage * damageMult(), length: 9, width: 1.15, color: 0x8ef7ff
    });
    spawnParticle(origin.x, origin.y, origin.z, fwd.x * 12, fwd.y * 12, fwd.z * 12, 0.12, 0.7, C.ice, 4);
    sfxLaser();
  }
  /* The classic lead point: where the hostile will be when a bolt fired now
   * arrives. Solves |target(t) - muzzle| = laserSpeed * t by iteration. */
  function leadPointFor(target, out) {
    var vel = target.vel || ZERO_VEL;
    var t = target.pos.distanceTo(player.pos) / LASER_SPEED;
    for (var i = 0; i < 4; i++) {
      out.copy(target.pos).addScaledVector(vel, t);
      t = out.distanceTo(player.pos) / LASER_SPEED;
    }
    return out.copy(target.pos).addScaledVector(vel, t);
  }
  function launchMissile() {
    if (ONLINE) return;
    if (missiles <= 0 || missileCooldown > 0) return;
    missiles -= 1;
    missileCooldown = 0.28;
    var q = player.quat;
    var fwd = tmpA.copy(FORWARD).applyQuaternion(q);
    var up = tmpB.copy(UP).applyQuaternion(q);
    // Fire from the next populated underside hardpoint instead of the centerline.
    var rackIndex = Math.max(0, Math.min(7, missiles)); // missiles was decremented above
    var side = rackIndex % 2 ? 1 : -1;
    var right = RIGHT.clone().applyQuaternion(q);
    var origin = tmpC.copy(player.pos).addScaledVector(fwd, 0.49 + Math.floor(rackIndex / 2) * 0.13)
      .addScaledVector(up, -0.28).addScaledVector(right, side * (0.9 + Math.floor(rackIndex / 2) * 0.49));
    var node = new THREE.Group();
    var body = new THREE.Mesh(new THREE.ConeGeometry(0.22, 1.5, 8), neonMat(0xfff0b0));
    body.rotation.x = -Math.PI / 2;
    node.add(body);
    var glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: GLOW_TEX, color: 0xffb352, transparent: true, opacity: 0.95, depthWrite: false, blending: THREE.AdditiveBlending }));
    glow.scale.setScalar(2.4);
    glow.position.z = 0.7;
    node.add(glow);
    node.position.copy(origin);
    scene.add(node);
    var guided = lockState === 'locked' ? lockTarget : null;
    seekers.push({
      node: node, pos: origin.clone(),
      vel: fwd.clone().multiplyScalar(player.speed + 26),
      target: guided, friendly: true, life: 6,
      speed: 118, turn: 3.6, dmg: R.missileDamage, glow: glow,
      guided: !!guided
    });
    if (guided) sfxMissile();
    else { sfxNoLock(); noLockFlash = 0.7; }
  }

  /* ------------------------------------------------------------- 16. COLLISIONS */
  function closestOnSegment(p0, p1, center, out) {
    var dx = p1.x - p0.x, dy = p1.y - p0.y, dz = p1.z - p0.z;
    var len2 = dx * dx + dy * dy + dz * dz;
    var t = len2 > 0 ? ((center.x - p0.x) * dx + (center.y - p0.y) * dy + (center.z - p0.z) * dz) / len2 : 0;
    t = clamp(t, 0, 1);
    out.set(p0.x + dx * t, p0.y + dy * t, p0.z + dz * t);
    return out.distanceToSquared(center);
  }

  function damageEnemy(e, dmg, atPos) {
    if (e.dead) return;
    e.hp -= dmg;
    if (atPos) {
      spawnParticle(atPos.x, atPos.y, atPos.z, rnd(-5, 5), rnd(-5, 5), rnd(-5, 5), 0.3, 0.5, 0xffe0a0, 2);
    }
    if (e.hp <= 0) killEnemy(e);
    else sfxHit();
  }

  function killEnemy(e) {
    if (e.dead) return;
    e.dead = true;
    explode(e.pos, e.accent, e.type === 'boss' ? 14 : e.radius + 1.6);
    scene.remove(e.node);
    disposeTree(e.node);
    var idx = enemies.indexOf(e);
    if (idx >= 0) enemies.splice(idx, 1);
    addScore(e.score);
    if (e.type === 'boss') {
      bossRef = null;
      bossWrap.style.display = 'none';
      shake = Math.max(shake, 0.85);
      for (var b = 0; b < 5; b++) {
        var off = new THREE.Vector3(rnd(-8, 8), rnd(-4, 4), rnd(-8, 8));
        setTimeout(function (o) { return function () { explode(e.pos.clone().add(o), C.orange, 6); }; }(off), 120 + b * 110);
      }
    } else {
      missiles = Math.min(maxMissiles(), missiles + 1);
    }
  }

  function hurtPlayer(dmg) {
    if (invulnerable > 0 || phase !== 'playing') return;
    hearts -= 1;
    invulnerable = 1.35;
    damageTimer = 0.45;
    breakCombo();
    shake = Math.min(1.2, shake + 0.55);
    sfxDamage();
    if (hearts <= 0) { hearts = 0; gameOver(); }
  }

  /* ---------------------------------------------------------------- 17. UPDATE */
  function update(dt, now) {
    var t = now / 1000;
    missileCooldown = Math.max(0, missileCooldown - dt);
    invulnerable = Math.max(0, invulnerable - dt);
    shake = Math.max(0, shake - dt * 2.2);
    damageTimer = Math.max(0, damageTimer - dt);
    hitTimer = Math.max(0, hitTimer - dt);
    healFlash = Math.max(0, healFlash - dt);

    if (ONLINE) {
      updateOnline(dt, now);
    } else if (phase === 'playing' && !paused) {
      elapsed += dt;
      // ---- steering
      // inverted pitch: W / ↑ pushes the nose down, S / ↓ pulls it up
      // ---- throttle: W / S dial it, Shift burns straight to max
      var thrustIn = ((keys.thrustUp ? 1 : 0) - (keys.thrustDown ? 1 : 0)) + thrustHeld;
      if (thrustIn) throttle = clamp(throttle + clamp(thrustIn, -1, 1) * R.throttleRate * dt, 0, THR_MAX);
      if (keys.boost) throttle = THR_MAX;

      var kp = (keys.down ? 1 : 0) - (keys.up ? 1 : 0);
      var ky = (keys.left ? 1 : 0) - (keys.right ? 1 : 0);
      var kr = (keys.rollLeft ? 1 : 0) - (keys.rollRight ? 1 : 0);
      // The vertical axis (keys + touch stick) is inverted by design; the
      // settings panel can flip it back for pilots who want ↑ to nose up.
      var pitchAxis = kp - joyVec.y;
      if (settings.invertPitch) pitchAxis = -pitchAxis;
      var pitchIn = clamp(pitchAxis + autoInput.pitch, -1, 1);
      var yawIn = clamp(ky + autoInput.yaw - joyVec.x, -1, 1);
      autoInput.pitch *= 0.82;
      autoInput.yaw *= 0.82;

      if (kr) {
        rotateLocal(AXIS_Z, kr * 2.1 * dt);
        player.bank = damp(player.bank, kr * 0.35, 6, dt);
      } else {
        // bank into the turn, the way a wing would
        player.bank = damp(player.bank, yawIn * 0.82, 5.5, dt);
      }
      rotateLocal(AXIS_Y, yawIn * R.yawRate * dt);
      rotateLocal(AXIS_X, pitchIn * R.pitchRate * dt);
      updateRenderQuat();

      player.speed = damp(player.speed, speedForThrottle(throttle), 3.2, dt);
      var fwd = tmpA.copy(FORWARD).applyQuaternion(player.quat);
      player.vel.copy(fwd).multiplyScalar(player.speed);
      player.pos.addScaledVector(player.vel, dt);

      // ---- weapons
      player.fireCd -= dt;
      energy = Math.min(R.energyMax, energy + gunRegen() * dt);
      var firing = keys.fire || fireHeld || autoInput.fire;
      if (firing && player.fireCd <= 0) {
        player.fireCd = gunInterval();
        fireLaser();
      }

      // ---- missile seeker lock-on
      updateTargeting(dt);

      // ---- enemy AI
      for (var i = enemies.length - 1; i >= 0; i--) updateEnemy(enemies[i], dt, t);

      // ---- aim-ahead pip: where to shoot to hit a moving hostile
      updateLeadPip();
      if (waveCleared === false && enemies.length === 0 && phase === 'playing') {
        waveCleared = true;
        waveTimer = 2.6;
        var hullBefore = hearts;
        hearts = Math.min(maxHearts(), hearts + 1);
        if ((level + 1) % R.bossEvery === 0) hearts = Math.max(hearts, Math.min(maxHearts(), 4));
        if (hearts > hullBefore) { healFlash = 0.8; healPips = hearts - hullBefore; }
        energy = R.energyMax;
        missiles = Math.min(maxMissiles(), missiles + 1);
        showBanner('SECTOR CLEAR', 'HULL PATCHED · ENERGY RESTORED');
        addScore(220);
        sfxLevel();
      }
      if (waveCleared) {
        waveTimer -= dt;
        // Hold the field open: the pilot can still sweep for pods before
        // choosing to dock. Nothing advances until the prompt is used.
        if (waveTimer <= 0 && !dockReady) {
          dockReady = true;
          dockAutoLeft = R.dockAutoDelay;
          dockAutoTick = -1;
          dockReadyWrap.classList.add('on');
        }
      }
      /* The dock opens itself after the countdown. The prompt still works
       * meanwhile: pressing ENTER or tapping opens it right away and cancels
       * the timer. */
      if (dockReady && phase === 'playing' && !ONLINE) {
        if (R.dockAutoDelay <= 0) {
          openDock();
        } else {
          dockAutoLeft -= dt;
          var tick = Math.ceil(dockAutoLeft);
          if (tick !== dockAutoTick) {
            dockAutoTick = tick;
            dockBtnSpan.textContent = tick > 0 ? 'DOCK OPENS IN ' + tick + 's' : DOCK_PROMPT;
          }
          if (dockAutoLeft <= 0) openDock();
        }
      }

      // ---- pickups drift in (a damaged hull gets pods a little more often)
      pickupTimer -= dt;
      if (pickupTimer <= 0) {
        pickupTimer = hearts <= 2 ? rnd(7, 11) : rnd(9, 15);
        // last pip beats the pod cap: three junk pods must never starve a patch
        if (pickups.length < 3 || (hearts <= 1 && !healPodOnField())) spawnPickup();
      }
      updatePickups(dt, t);

      // ---- bolts
      updateBolts(dt);
      updateSeekers(dt);
      checkAsteroidImpact();
    } else if (phase === 'dock') {
      // Docked: hold station and let the Vanguard idle-turn under the refit UI.
      player.speed = 0;
      rotateLocal(AXIS_Y, dt * 0.10);
      player.bank = damp(player.bank, Math.sin(t * 0.4) * 0.12, 2, dt);
      updateRenderQuat();
    } else if (phase === 'title') {
      // Slow cinematic drift behind the title card.
      rotateLocal(AXIS_Y, dt * 0.06);
      rotateLocal(AXIS_X, Math.sin(t * 0.5) * dt * 0.12);
      player.bank = damp(player.bank, Math.sin(t * 0.35) * 0.16, 2, dt);
      player.pos.z -= dt * 5;
      updateRenderQuat();
    }

    // ---- player node
    // keep the ship on screen while the hit-invulnerability runs; the damage
    // vignette and engine flare carry the feedback instead of blinking out
    player.node.visible = phase !== 'lost' && !(ONLINE && (netDead || netQueued));
    player.node.position.copy(player.pos);
    player.node.quaternion.copy(updateRenderQuat());
    var eng = player.node.userData.engines;
    var equipped = ONLINE ? netUpgrades : upgrades;
    var capacity = ONLINE ? netMaxMissiles : maxMissiles();
    var loadout = player.node.userData.loadout;
    if (!loadout || loadout.rockets !== Math.min(8, missiles) || loadout.capacity !== Math.min(8, capacity) ||
        loadout.armor !== (equipped.maxHealth || 0) || loadout.recharge !== (equipped.recharge || 0) ||
        loadout.speed !== (equipped.speed || 0) || loadout.damage !== (equipped.damage || 0)) {
      updatePlayerLoadout(player.node, equipped, missiles, capacity);
    }
    var flicker = 0.9 + Math.sin(t * 26) * 0.12 + Math.random() * 0.06;
    var boostK = (player.speed - cruiseSpeed()) / Math.max(1, boostSpeed() - cruiseSpeed());
    for (var ei = 0; ei < eng.length; ei++) {
      eng[ei].scale.setScalar((1.35 + boostK * 1.15) * flicker);
      eng[ei].material.opacity = 0.78 + boostK * 0.2;
      eng[ei].material.color.setHex(invulnerable > 0 ? 0xff5a7a : (equipped.speed >= 3 ? 0xffb965 : C.cyan));
    }
    updatePlayerDamage(dt, t);
    if (engineGain) engineGain.gain.value = muted ? 0 : (0.035 + boostK * 0.04);

    // ---- enemy visuals
    for (var vi = 0; vi < enemies.length; vi++) {
      var en = enemies[vi];
      if (en.warp > 0) {
        en.warp = Math.max(0, en.warp - dt);
        var k = 1 - en.warp / 0.85;
        en.node.scale.setScalar(0.25 + 0.75 * k);
      } else if (en.node.scale.x !== 1) {
        en.node.scale.setScalar(1);
      }
      en.node.position.copy(en.pos);
      en.node.quaternion.copy(en.quat);
      var eglow = en.node.userData.engines;
      for (var gi = 0; gi < eglow.length; gi++) eglow[gi].scale.setScalar((en.type === 'boss' ? 3.2 : 1.15) * (0.9 + Math.sin(t * 18 + gi) * 0.1));
      if (en.strobe) {
        var st = 0.55 + 0.45 * Math.sin(t * 6 + en.wobble);
        en.strobe.material.opacity = 0.45 + st * 0.5;
        en.strobe.scale.setScalar((en.type === 'boss' ? 14 : 7.8) * (0.85 + st * 0.3));
      }
    }

    // ---- particles
    updateParticles(dt);
    // ---- rings
    for (var rr = 0; rr < rings.length; rr++) {
      var ring = rings[rr];
      if (ring.life <= 0) { ring.mesh.visible = false; continue; }
      ring.life -= dt;
      var rk = 1 - Math.max(0, ring.life) / ring.max;
      ring.mesh.visible = true;
      ring.mesh.quaternion.copy(camera.quaternion);
      ring.mesh.scale.setScalar(ring.size * (0.15 + rk * 0.95));
      ring.mesh.material.opacity = Math.pow(1 - rk, 1.6) * 0.9;
    }
    // ---- seekers visuals handled in updateSeekers

    // ---- world dressing
    backdrop.position.copy(camera.position);
    if (artSphere) artSphere.rotation.y += dt * 0.004;
    planet.rotation.y += dt * 0.004;
    updateRocks(dt);
    updateDust(dt);

    // ---- lights follow the action
    keyLight.position.set(camera.position.x + 90, camera.position.y + 120, camera.position.z + 30);
    keyLight.target.position.copy(camera.position);
    keyLight.target.updateMatrixWorld();
    rimLight.position.set(camera.position.x - 120, camera.position.y + 10, camera.position.z - 90);
    rimLight.target.position.copy(camera.position);
    rimLight.target.updateMatrixWorld();
    fillLight.position.set(camera.position.x + 40, camera.position.y - 110, camera.position.z);
    fillLight.target.position.copy(camera.position);
    fillLight.target.updateMatrixWorld();

    // ---- banner
    if (bannerTimer > 0) {
      bannerTimer -= dt;
      if (bannerTimer <= 0) banner.classList.remove('on');
    }
  }

  /* Seeker lock-on: hold a hostile close to the reticle for lockTime seconds.
   * Leaving the tracking cone bleeds the solution away; the missile only homes
   * once the lock is solid, otherwise it flies straight off the rails. */
  function updateTargeting(dt) {
    var acq = Math.cos(R.lockCone * Math.PI / 180);
    var keep = Math.cos(R.lockKeepCone * Math.PI / 180);
    lockFwd.copy(FORWARD).applyQuaternion(updateRenderQuat());

    // The hostile nearest the crosshair: the aim-ahead pip is drawn for it,
    // and it sets the range the guns converge on.
    aimTarget = null;
    var bestAim = 0.9;
    tmpD.set(0, 0, -1).applyQuaternion(camera.quaternion);
    for (var a = 0; a < enemies.length; a++) {
      var ea = enemies[a];
      if (ea.warp > 0.25) continue;
      lockTo.copy(ea.pos).sub(player.pos);
      var da = lockTo.length();
      if (da > 340) continue;
      var dota = lockTo.divideScalar(da).dot(tmpD);
      if (dota > bestAim) { bestAim = dota; aimTarget = ea; }
    }

    // keep or drop the current focus
    var focusDot = -1, focusDist = 0, focusValid = false;
    if (lockTarget) {
      if (enemies.indexOf(lockTarget) < 0 || lockTarget.dead) {
        lockTarget = null;
      } else {
        lockTo.copy(lockTarget.pos).sub(player.pos);
        focusDist = lockTo.length();
        focusDot = lockTo.divideScalar(focusDist).dot(lockFwd);
        focusValid = focusDist < 480 && lockTarget.warp <= 0.3;
        if (!focusValid) lockTarget = null;
      }
    }

    if (!lockTarget) {
      if (lockState === 'locked') sfxLockLost();
      lockState = 'idle';
      lockProgress = 0;
    } else if (focusDot > acq) {
      if (lockState !== 'locked') {
        lockProgress = Math.min(1, lockProgress + dt / Math.max(0.3, R.lockTime));
        if (lockProgress >= 1) { lockState = 'locked'; sfxLocked(); }
        else lockState = 'tracking';
      }
    } else if (focusDot > keep) {
      // drifting off the reticle: the solution starts to decay
      lockProgress = Math.max(0, lockProgress - dt * (lockState === 'locked' ? 0.45 : 0.7));
      if (lockProgress <= 0) {
        if (lockState === 'locked') sfxLockLost();
        lockState = 'idle';
        lockTarget = null;
      }
    } else {
      lockProgress -= dt * 1.6;
      if (lockProgress <= 0) {
        if (lockState === 'locked') sfxLockLost();
        lockProgress = 0;
        lockState = 'idle';
        lockTarget = null;
      }
    }

    // pick up a fresh target when the seeker is idle
    if (!lockTarget) {
      var cand = null, candScore = Infinity;
      for (var i = 0; i < enemies.length; i++) {
        var e = enemies[i];
        if (e.warp > 0.3) continue;
        lockTo.copy(e.pos).sub(player.pos);
        var d = lockTo.length();
        if (d > 480) continue;
        var dot = lockTo.divideScalar(d).dot(lockFwd);
        if (dot < acq) continue;
        var score = (1 - dot) * 120 + d * 0.02;
        if (score < candScore) { candScore = score; cand = e; }
      }
      if (cand) {
        lockTarget = cand;
        lockProgress = 0;
        lockState = 'tracking';
        lockBeepCd = 0;
      }
    }

    // seeker audio: rising clicks while tracking, a quiet heartbeat when locked
    lockBeepCd -= dt;
    if (lockState === 'tracking' && lockBeepCd <= 0) {
      lockBeepCd = 0.21;
      sfxLockTick(lockProgress);
    } else if (lockState === 'locked' && lockBeepCd <= 0) {
      lockBeepCd = 0.9;
      blip(1520, 0.035, 'sine', 0.012);
    }
    noLockFlash = Math.max(0, noLockFlash - dt);
  }

  /* Aim-ahead pip. The lasers fly straight down the crosshair, so a hostile
   * that is crossing has to be led: the pip marks the spot the bolt has to
   * pass through to meet it. It follows the hostile nearest the crosshair —
   * the one the pilot is pointing at — and a dashed line ties it back to the
   * hostile's current position. */
  function updateLeadPip() {
    var target = aimTarget;
    if (!target || target.dead || target.warp > 0.25) {
      leadTarget = null;
      leadOffset = 0;
      return;
    }
    leadPointFor(target, leadPoint);
    leadTarget = target;
    leadOffset = leadPoint.distanceTo(target.pos);
    if (level <= 1 && leadOffset > 4) showLeadTip();
  }

  function updateEnemy(e, dt, t) {
    var d = e.diff;
    var toPlayer = new THREE.Vector3().subVectors(player.pos, e.pos);
    var dist = Math.max(0.001, toPlayer.length());
    var aimNow = toPlayer.clone().divideScalar(dist);
    var pfwd = FORWARD.clone().applyQuaternion(player.quat);
    var pright = RIGHT.clone().applyQuaternion(player.quat);
    // lead the shot a little so fast targets are still threatened
    var bulletSpeed = d.bolt;
    var leadAt = player.pos.clone().addScaledVector(player.vel, dist / bulletSpeed * d.lead);
    var aim = leadAt.sub(e.pos).normalize();

    var waypoint = null, speedMul = 1, aimWeight = 0, turnMul = 1;

    if (e.type === 'boss') {
      // The dreadnought holds the field like a fortress and hammers away.
      if (!e.home) e.home = e.pos.clone();
      waypoint = e.home.clone().add(new THREE.Vector3(0, Math.sin(t * 0.55) * 4, 0));
      speedMul = 0;
      aimWeight = 1;
      turnMul = 0.8;
      // if the player runs, the dreadnought folds space to re-engage
      if (dist > 430) {
        var warpTo = player.pos.clone().addScaledVector(FORWARD.clone().applyQuaternion(player.quat), 210).add(new THREE.Vector3(0, 18, 0));
        e.pos.copy(warpTo);
        e.home = warpTo.clone();
        spawnRing(e.pos, C.red, 46, 0.8);
        explode(e.pos, C.red, 6, false);
        showBanner('DREADNOUGHT', 'RE-ENGAGING');
      }
    } else {
      e.modeTimer -= dt;
      if (e.mode === 'approach') {
        // swing around to the player's forward arc, offset to one side
        waypoint = player.pos.clone()
          .addScaledVector(pfwd, 58 + e.lane * 26)
          .addScaledVector(pright, e.side * (24 + e.lane * 26))
          .add(new THREE.Vector3(0, e.vertical + Math.sin(t * 0.8 + e.wobble) * 5, 0));
        speedMul = 1.34; aimWeight = 0.2; turnMul = 0.95;
        if (e.modeTimer <= 0 && dist < 130) {
          e.mode = 'attack'; e.modeTimer = d.attack;
          e.burstLeft = e.burst; e.burstCd = 0.3;
        }
      } else if (e.mode === 'attack') {
        waypoint = player.pos.clone();
        speedMul = e.type === 'bomber' ? 0.66 : 0.52;
        aimWeight = 1; turnMul = 1.45;
        if (e.modeTimer <= 0 || dist < 22) { e.mode = 'break'; e.modeTimer = d.breakOff; }
      } else {
        // break off: peel away, climb, come around again
        var away = toPlayer.clone().divideScalar(dist).multiplyScalar(-1);
        waypoint = player.pos.clone()
          .addScaledVector(away, 150)
          .addScaledVector(pright, e.side * 70)
          .add(new THREE.Vector3(0, 45 + e.vertical, 0));
        speedMul = 1.5; aimWeight = 0; turnMul = 0.9;
        if (e.modeTimer <= 0 || (enemies.length <= 2 && e.modeTimer < 1.1)) {
          e.mode = 'approach';
          // green pilots take a wide, slow loop before re-engaging
          e.modeTimer = rnd(0.6, 1.4) * (1.8 - d.lead);
        }
      }
    }

    var steer = waypoint.clone().sub(e.pos);
    if (steer.lengthSq() < 0.001) steer.copy(aim);
    steer.normalize();
    var dir = steer.multiplyScalar(1 - aimWeight).add(aim.clone().multiplyScalar(aimWeight));
    if (dir.lengthSq() < 1e-5) dir.copy(aim);
    dir.normalize();

    // ram avoidance
    if (dist < 16 && e.type !== 'boss') {
      dir.addScaledVector(aimNow, -1.5).normalize();
    }

    e.quat.slerp(quatLookAt(e.pos, e.pos.clone().add(dir), UP), clamp(e.turn * turnMul * dt, 0, 1));
    var efwd = FORWARD.clone().applyQuaternion(e.quat);

    var desiredSpeed = e.speed * speedMul;
    if (dist > 135 && e.mode !== 'break' && e.type !== 'boss') desiredSpeed *= 1.3;
    if (e.warp > 0) desiredSpeed = 0;
    e.vel.copy(efwd).multiplyScalar(desiredSpeed);
    e.pos.addScaledVector(efwd, desiredSpeed * dt);

    // keep fighters inside a sane envelope around the player
    if (e.type !== 'boss') {
      var fromPlayer = e.pos.clone().sub(player.pos);
      if (fromPlayer.length() > 340) {
        e.pos.copy(player.pos).add(fromPlayer.normalize().multiplyScalar(300));
      }
    }

    // firing
    if (e.warp <= 0 && phase === 'playing') {
      var aimDot = efwd.dot(aim);
      if (e.type === 'boss') {
        e.burstCd -= dt;
        e.seekerCd -= dt;
        if (e.burstCd <= 0 && aimDot > 0.9) {
          e.burstCd = e.fireEvery * rnd(0.9, 1.3);
          enemyFire(e, efwd, dist);
        }
      } else if (e.mode === 'attack') {
        e.burstCd -= dt;
        if (e.burstLeft > 0 && e.burstCd <= 0 && aimDot > 0.93 && dist < e.range) {
          enemyFire(e, efwd, dist);
          e.burstLeft -= 1;
          e.burstCd = e.fireEvery * 0.44;
        }
      }
    }

    // collision with the player — damage once per contact, never per frame
    var sep = e.pos.distanceTo(player.pos);
    var minSep = e.radius + 2.6;
    if (sep < minSep && phase === 'playing') {
      var push = player.pos.clone().sub(e.pos);
      if (push.lengthSq() < 1e-4) push.set(0, 0, 1);
      push.normalize();
      player.pos.addScaledVector(push, minSep - sep + 0.15);
      if (invulnerable <= 0) {
        hurtPlayer(1);
        damageEnemy(e, 20, e.pos);
        shake = Math.min(1.2, shake + 0.5);
      }
    }
    e.node.position.copy(e.pos);
  }

  function quatLookAt(from, to, up) {
    tmpM.lookAt(from, to, up);
    return tmpQ2.setFromRotationMatrix(tmpM);
  }

  function enemyFire(e, fwd, dist) {
    var d = e.diff;
    var speed = d.bolt;
    // `spread` is the accuracy dial: sector 1 hostiles spray, veterans aim
    var spread = (e.type === 'boss' ? 0.11 : 0.085) * d.spread;
    var shots = 1;
    if (e.type === 'ace') shots = 2;
    if (e.type === 'bomber') shots = 3;
    if (e.type === 'boss') shots = 3;
    var q = e.quat;
    var right = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
    var up = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
    var origin = e.pos.clone().addScaledVector(fwd, e.radius + 1.2);
    for (var i = 0; i < shots; i++) {
      var lateral = (i - (shots - 1) / 2) * (e.type === 'boss' ? 5.8 : 1.2);
      var from = origin.clone().addScaledVector(right, lateral);
      // aim at the player with a lead and a little spread
      var leadT = dist / speed;
      var aimAt = player.pos.clone().addScaledVector(player.vel, leadT * d.lead);
      var dir = aimAt.sub(from).normalize();
      dir.addScaledVector(right, rnd(-spread, spread)).addScaledVector(up, rnd(-spread, spread)).normalize();
      bolts.push({
        pos: from, vel: dir.multiplyScalar(speed),
        life: 4.4, friendly: false, dmg: 1,
        length: e.type === 'boss' ? 7.5 : 5.0, width: e.type === 'boss' ? 1.6 : 0.95,
        color: e.type === 'boss' ? C.red : (e.type === 'ace' ? C.amber : C.magenta)
      });
    }
    e.fireFlash = 0.12;
    spawnParticle(origin.x, origin.y, origin.z, fwd.x * 4, fwd.y * 4, fwd.z * 4, 0.18, 0.8, e.accent, 3);
    sfxEnemyShot();
    if (e.type === 'boss' && (e.seekerCd || 0) <= 0) { bossLaunchSeeker(e, fwd); e.seekerCd = d.seeker; }
  }

  function bossLaunchSeeker(e, fwd) {
    var d = e.diff;
    var node = new THREE.Group();
    var body = new THREE.Mesh(new THREE.ConeGeometry(0.5, 2.4, 8), neonMat(0xff3040));
    body.rotation.x = -Math.PI / 2;
    node.add(body);
    var glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: GLOW_TEX, color: 0xff5a5a, transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending }));
    glow.scale.setScalar(3.2);
    node.add(glow);
    var origin = e.pos.clone().addScaledVector(fwd, e.radius + 2);
    node.position.copy(origin);
    scene.add(node);
    seekers.push({
      node: node, pos: origin, vel: fwd.clone().multiplyScalar(40),
      target: null, friendly: false, life: 8,
      // early dreadnoughts lob a sluggish, dodgeable seeker; later ones hunt
      speed: 54 + 12 * d.lead, turn: 0.62 + 0.33 * d.lead, dmg: 1, glow: glow
    });
  }

  function updateBolts(dt) {
    var prev = new THREE.Vector3();
    for (var i = bolts.length - 1; i >= 0; i--) {
      var b = bolts[i];
      prev.copy(b.pos);
      b.pos.addScaledVector(b.vel, dt);
      b.life -= dt;
      var hit = false;
      if (b.friendly) {
        for (var e = 0; e < enemies.length; e++) {
          var en = enemies[e];
          if (en.warp > 0.25) continue;
          // The bolt has to pass through the hull, not through the space the
          // hull occupies in the abstract: a fraction of the hull radius
          // keeps the shot honest against what the pilot can actually see.
          var hr = en.radius * R.laserHitScale;
          if (closestOnSegment(prev, b.pos, en.pos, tmpC) < hr * hr) {
            damageEnemy(en, b.dmg, b.pos);
            hit = true;
            break;
          }
        }
      } else {
        if (closestOnSegment(prev, b.pos, player.pos, tmpC) < 3.0 * 3.0) {
          hurtPlayer(b.dmg);
          hit = true;
        }
      }
      if (hit || b.life <= 0) {
        if (hit) {
          for (var p = 0; p < 3; p++) spawnParticle(b.pos.x, b.pos.y, b.pos.z, rnd(-8, 8), rnd(-8, 8), rnd(-8, 8), rnd(0.12, 0.3), 0.4, b.color, 2);
        }
        bolts.splice(i, 1);
      }
    }
  }

  function updateSeekers(dt) {
    for (var i = seekers.length - 1; i >= 0; i--) {
      var s = seekers[i];
      s.life -= dt;
      if (s.target && (s.target.dead || enemies.indexOf(s.target) < 0)) s.target = null;
      var goal;
      if (s.target) goal = s.target.pos;
      else if (!s.friendly) goal = player.pos;
      else goal = null;
      var dir = tmpA.copy(s.vel).normalize();
      if (goal) {
        var want = tmpB.copy(goal).sub(s.pos).normalize();
        var maxTurn = s.turn * dt;
        var dot = clamp(dir.dot(want), -1, 1);
        var angle = Math.acos(dot);
        if (angle > maxTurn) {
          // rotate toward the target direction
          var axis = tmpC.copy(dir).cross(want).normalize();
          if (axis.lengthSq() > 1e-6) {
            dir.applyAxisAngle(axis, maxTurn).normalize();
          }
        } else dir.copy(want);
      }
      s.vel.copy(dir).multiplyScalar(s.speed);
      s.pos.addScaledVector(s.vel, dt);
      s.node.position.copy(s.pos);
      s.node.quaternion.setFromUnitVectors(FORWARD, dir);
      s.glow.scale.setScalar(2.4 + Math.sin(s.life * 30) * 0.5);
      if (Math.random() < 0.85) {
        spawnParticle(s.pos.x, s.pos.y, s.pos.z, -dir.x * 6 + rnd(-2, 2), -dir.y * 6 + rnd(-2, 2), -dir.z * 6 + rnd(-2, 2), rnd(0.2, 0.5), 0.42, s.friendly ? C.orange : C.red, 1.4);
      }
      var boom = false;
      if (s.friendly) {
        for (var e2 = 0; e2 < enemies.length; e2++) {
          var en2 = enemies[e2];
          if (en2.warp > 0.2) continue;
          if (s.pos.distanceTo(en2.pos) < en2.radius + 3.4) { boom = true; break; }
        }
      } else if (s.pos.distanceTo(player.pos) < 3.6) {
        boom = true;
      }
      if (boom || s.life <= 0) {
        if (boom) {
          explode(s.pos, s.friendly ? C.orange : C.red, s.friendly ? 5.4 : 3.4);
          if (s.friendly) {
            var victims = enemies.slice();
            for (var e3 = 0; e3 < victims.length; e3++) {
              var en3 = victims[e3];
              var dist3 = en3.pos.distanceTo(s.pos);
              if (dist3 < 15) damageEnemy(en3, s.dmg * (1 - dist3 / 20), en3.pos);
            }
          } else {
            hurtPlayer(s.dmg);
          }
        }
        scene.remove(s.node);
        disposeTree(s.node);
        seekers.splice(i, 1);
      }
    }
  }

  function updateParticles(dt) {
    var count = 0;
    for (var i = 0; i < particles.length; i++) {
      var p = particles[i];
      if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) continue;
      p.vel.multiplyScalar(Math.max(0, 1 - p.drag * dt));
      p.pos.addScaledVector(p.vel, dt);
      var k = p.life / p.max;
      partDummy.position.copy(p.pos);
      partDummy.quaternion.copy(camera.quaternion);
      partDummy.rotateZ(p.spin + p.life * 3);
      partDummy.scale.setScalar(p.size * (0.35 + 0.85 * k));
      partDummy.updateMatrix();
      partMesh.setMatrixAt(count, partDummy.matrix);
      partMesh.setColorAt(count, p.color);
      count++;
    }
    partMesh.count = count;
    partMesh.instanceMatrix.needsUpdate = true;
    if (partMesh.instanceColor) partMesh.instanceColor.needsUpdate = true;
  }

  function clearSpawnBubble() {
    for (var i = 0; i < ASTEROIDS; i++) {
      var r = rockData[i];
      if (r.pos.distanceTo(player.pos) < 130) {
        var ang = Math.random() * Math.PI * 2;
        r.pos.set(player.pos.x + Math.cos(ang) * rnd(220, 620),
          player.pos.y + rnd(-200, 200),
          player.pos.z + Math.sin(ang) * rnd(220, 620));
      }
    }
  }

  function checkAsteroidImpact() {
    if (phase !== 'playing' || invulnerable > 0) return;
    for (var i = 0; i < ASTEROIDS; i++) {
      var r = rockData[i];
      var dx = r.pos.x - player.pos.x;
      var dy = r.pos.y - player.pos.y;
      var dz = r.pos.z - player.pos.z;
      var hit = r.scale * 0.8 + 1.9;
      if (dx * dx + dy * dy + dz * dz < hit * hit) { crashIntoRock(r); return; }
    }
  }

  function crashIntoRock(rock) {
    hearts = 0;
    deathCause = 'ASTEROID IMPACT';
    var at = player.pos.clone();
    explode(at, 0xffb060, 10, false);
    explode(at, C.orange, 6, false);
    shake = 1.4;
    sfxBoom(14);
    noiseBurst(0.7, 0.32, 700, 70);
    gameOver();
  }

  function updateRocks(dt) {
    for (var i = 0; i < ASTEROIDS; i++) {
      var r = rockData[i];
      r.rot.x += r.spin * dt;
      r.rot.y += r.spin * 0.7 * dt;
      // recycle any rock that drifts far behind the player
      var d = r.pos.distanceTo(player.pos);
      if (d > 900) {
        var ang = Math.random() * Math.PI * 2;
        r.pos.set(player.pos.x + Math.cos(ang) * rnd(320, 760), player.pos.y + rnd(-260, 260), player.pos.z + Math.sin(ang) * rnd(320, 760));
      }
      rockDummy.position.copy(r.pos);
      rockDummy.rotation.copy(r.rot);
      rockDummy.scale.setScalar(r.scale);
      rockDummy.updateMatrix();
      rocks.setMatrixAt(i, rockDummy.matrix);
    }
    rocks.instanceMatrix.needsUpdate = true;
  }

  function updateDust(dt) {
    var arr = dustGeo.attributes.position.array;
    var fwd = tmpA.copy(FORWARD).applyQuaternion(player.quat);
    var back = player.vel.length() * dt * 1.35;
    for (var i = 0; i < DUST; i++) {
      var ix = i * 3;
      arr[ix] -= fwd.x * back;
      arr[ix + 1] -= fwd.y * back;
      arr[ix + 2] -= fwd.z * back;
      var dx = arr[ix] - player.pos.x, dy = arr[ix + 1] - player.pos.y, dz = arr[ix + 2] - player.pos.z;
      if (dx * dx + dy * dy + dz * dz > 210 * 210) {
        var ang = Math.random() * Math.PI * 2;
        arr[ix] = player.pos.x + fwd.x * 140 + Math.cos(ang) * rnd(20, 130);
        arr[ix + 1] = player.pos.y + fwd.y * 140 + rnd(-60, 60);
        arr[ix + 2] = player.pos.z + fwd.z * 140 + Math.sin(ang) * rnd(20, 130);
      }
    }
    dustGeo.attributes.position.needsUpdate = true;
    dust.material.opacity = 0.3 + clamp((player.speed - cruiseSpeed()) / 20, 0, 1) * 0.35;
  }

  /* ---------------------------------------------------------------- 18. CAMERA */
  /* Seeded just behind the ship; placeCamera lerps these to the chase pose. */
  var camPos = new THREE.Vector3(0, 6, 18);
  var camLook = new THREE.Vector3(0, 0, -20);
  var camUp = new THREE.Vector3(0, 1, 0);
  var camFov = 64;
  /* Camera position without the hit shake: the guns aim down the optical axis
   * of this pose, so a shaking camera must not shake the aim. */
  var camClean = new THREE.Vector3(0, 6, 18);

  function placeCamera(dt, now) {
    var q = updateRenderQuat();
    var fwd = tmpA.copy(FORWARD).applyQuaternion(q);
    var shipUp = tmpB.copy(UP).applyQuaternion(q);
    // The camera rides the ship's own up axis, so loops and rolls stay coherent.
    var upAxis = shipUp;

    var boostK = clamp((player.speed - cruiseSpeed()) / Math.max(1, boostSpeed() - cruiseSpeed()), 0, 1);
    var dist = 13.2 - boostK * 1.4;
    var height = 3.4;
    var lookAhead = 15, lookUp = 1.3;
    if (phase === 'title') { dist = 17; height = 5.4; lookAhead = 30; lookUp = 7.2; }
    if (phase === 'dock') { dist = 16.5; height = 5.0; lookAhead = 24; lookUp = 5.6; }
    var desired = fwd.clone().multiplyScalar(-dist).addScaledVector(upAxis, height).add(player.pos);
    var lookAt = player.pos.clone().addScaledVector(fwd, lookAhead).addScaledVector(upAxis, lookUp);

    var follow = phase === 'title' ? 2.6 : (phase === 'lost' ? 2.0 : 11);
    camPos.lerp(desired, 1 - Math.exp(-follow * dt));
    camLook.lerp(lookAt, 1 - Math.exp(-(follow + 2) * dt));
    camUp.lerp(upAxis, 1 - Math.exp(-9 * dt));
    if (camUp.lengthSq() < 1e-4) camUp.copy(upAxis);
    camUp.normalize();

    var sh = shake + (phase === 'lost' ? 0.4 : 0);
    camera.position.copy(camPos);
    camClean.copy(camPos);
    if (sh > 0.001) {
      camera.position.x += (Math.random() - 0.5) * sh * 1.6;
      camera.position.y += (Math.random() - 0.5) * sh * 1.6;
      camera.position.z += (Math.random() - 0.5) * sh * 1.6;
    }
    camera.up.copy(camUp);
    camera.lookAt(camLook);
    if (phase === 'title') {
      camera.position.add(new THREE.Vector3(Math.sin(now / 4000) * 1.5, Math.cos(now / 5200) * 1.2, 0));
    }
    var targetFov = 64 + boostK * 9;
    camFov = damp(camFov, targetFov, 4, dt);
    if (Math.abs(camera.fov - camFov) > 0.01) {
      camera.fov = camFov;
      camera.updateProjectionMatrix();
    }
  }

  /* ------------------------------------------------------------------- 19. HUD */
  var hullPips = [];
  function rebuildHullPips() {
    hullEl.innerHTML = '';
    hullPips.length = 0;
    for (var i = 0; i < maxHearts(); i++) {
      var pip = document.createElement('i');
      pip.className = 'pip';
      pip.__cls = 'pip';
      hullEl.appendChild(pip);
      hullPips.push(pip);
    }
  }
  function rebuildMissilePips() {
    missilesEl.innerHTML = '';
    var cap = ONLINE ? netMaxMissiles : maxMissiles();
    for (var m = 0; m < cap; m++) {
      var mi = document.createElement('i');
      mi.className = m < missiles ? '' : 'off';
      missilesEl.appendChild(mi);
    }
  }
  function buildHudStatics() {
    rebuildHullPips();
    rebuildMissilePips();
  }
  buildHudStatics();

  function renderHud(dt, now) {
    // The multiplayer panel reports the live link, so refresh it every frame
    // while the menu is up.
    if (menuOpen() && menuScreen === 'multi') updateMultiStatus();
    setText(sectorLabelEl, 'sectorLabel', ONLINE ? 'ROUND' : 'SECTOR');
    setText(hostilesLabelEl, 'hostilesLabel', ONLINE ? 'ALIVE' : 'HOSTILES');
    setText(sectorEl, 'sector', ONLINE ? pad(NET.round || level || 1) : pad(level));
    setText(hostilesEl, 'hostiles', ONLINE ? String(NET.alive || 0) : String(enemies.length));
    setText(scoreEl, 'score', String(score));
    setText(creditsEl, 'credits', '$' + dollars);
    if (pilotNameEl) {
      // Without a callsign of their own the room assigns one, so fall back to
      // the name the sector knows us by.
      var pilotLabel = settings.playerName || (ONLINE && NET ? NET.name : '') || 'PILOT';
      setText(pilotNameEl, 'pilotName', String(pilotLabel).toUpperCase());
    }
    // horizontal heading — makes yaw input readable in empty space
    var sf = shipForward(tmpHdg);
    if (Math.hypot(sf.x, sf.z) > 0.15) {
      var heading = (Math.atan2(sf.x, -sf.z) * 180 / Math.PI + 360) % 360;
      headingEl = Math.round(heading) % 360;
      setText(hdgEl, 'hdg', (headingEl < 100 ? (headingEl < 10 ? '00' : '0') : '') + headingEl + '°');
    }
    hullEl.style.opacity = phase === 'lost' ? '0.35' : '1';
    for (var i = 0; i < hullPips.length; i++) {
      var on = i < hearts;
      var healing = healFlash > 0 && on && i >= hearts - healPips;
      var cls = 'pip' + (on ? '' : ' off') + (healing ? ' fix' : '');
      if (hullPips[i].__cls !== cls) { hullPips[i].__cls = cls; hullPips[i].className = cls; }
    }
    energyEl.style.transform = 'scaleX(' + clamp(energy / R.energyMax, 0, 1).toFixed(3) + ')';
    energyBar.className = 'bar' + (energy < R.energyCost * 4 ? ' hot' : '');
    var kids = missilesEl.children;
    for (var m = 0; m < kids.length; m++) {
      var should = m < missiles;
      if (kids[m].__on !== should) { kids[m].__on = should; kids[m].className = should ? '' : 'off'; }
      kids[m].style.opacity = m < missiles ? '1' : '0.5';
    }
    if (bossRef && enemies.indexOf(bossRef) >= 0) {
      bossWrap.style.display = 'block';
      bossBar.style.transform = 'scaleX(' + clamp(bossRef.hp / bossRef.maxHp, 0, 1).toFixed(3) + ')';
      bossBar.style.transformOrigin = 'left center';
    } else {
      bossWrap.style.display = 'none';
    }
    damageEl.style.opacity = String(clamp(damageTimer * 2.4, 0, 0.95));
    reticle.classList.toggle('locked', lockState === 'locked');
    reticle.classList.toggle('hit', hitTimer > 0.02);
    // seeker status line
    var lockLabel, lockClass;
    if (noLockFlash > 0) { lockLabel = 'NO LOCK'; lockClass = 'nolock'; }
    else if (lockState === 'locked') { lockLabel = 'MISSILE LOCK'; lockClass = 'locked'; }
    else if (lockState === 'tracking') { lockLabel = 'LOCKING ' + Math.round(lockProgress * 100) + '%'; lockClass = 'tracking'; }
    else { lockLabel = 'NO LOCK'; lockClass = ''; }
    if (lockEl.__cls !== lockClass) { lockEl.__cls = lockClass; lockEl.className = lockClass; }
    setText(lockEl, 'lock', lockLabel);
    // target bracket, with the solution filling underneath
    if (lockTarget) {
      tmpA.copy(lockTarget.pos).project(camera);
      if (tmpA.z < 1) {
        var sx = (tmpA.x * 0.5 + 0.5) * window.innerWidth;
        var sy = (-tmpA.y * 0.5 + 0.5) * window.innerHeight;
        // The box frames the hull it marks, so it grows and shrinks with the
        // target instead of hovering at a fixed size the pilot cannot trust.
        var bpx = (window.innerHeight / 2) / Math.tan(camera.fov * Math.PI / 360);
        var bdist = Math.max(1, lockTarget.pos.distanceTo(player.pos));
        var brad = Math.atan(lockTarget.radius / bdist) * bpx;
        var bsize = clamp(brad * 2 + 8, 18, 200);
        if (bracket.__w !== bsize) {
          bracket.__w = bsize;
          bracket.style.width = bsize + 'px';
          bracket.style.height = bsize + 'px';
        }
        bracket.style.opacity = '1';
        bracket.style.transform = 'translate(' + sx.toFixed(0) + 'px,' + sy.toFixed(0) + 'px)';
        if (bracket.__cls !== lockState) { bracket.__cls = lockState; bracket.className = lockState; }
        var pct = Math.round(lockProgress * 100);
        if (bracketFill.__pct !== pct) { bracketFill.__pct = pct; bracketFill.style.width = pct + '%'; }
        var blabel = (lockState === 'locked' ? 'LOCK · ' : '') + Math.round(lockTarget.pos.distanceTo(player.pos)) + 'm';
        if (bracketText.__t !== blabel) { bracketText.__t = blabel; bracketText.textContent = blabel; }
      } else {
        bracket.style.opacity = '0';
      }
    } else {
      bracket.style.opacity = '0';
    }
    // aim-ahead pip: the spot the crosshair has to cover to hit a moving
    // hostile, with a dashed line back to where that hostile is right now
    if (leadTarget) {
      projV.copy(leadPoint).project(camera);
      if (projV.z < 1) {
        var lx = (projV.x * 0.5 + 0.5) * window.innerWidth;
        var ly = (-projV.y * 0.5 + 0.5) * window.innerHeight;
        leadEl.style.opacity = '1';
        leadEl.style.transform = 'translate(' + lx.toFixed(0) + 'px,' + ly.toFixed(0) + 'px)';
        var llabel = 'LEAD ' + Math.round(leadOffset) + 'm';
        if (leadText.__t !== llabel) { leadText.__t = llabel; leadText.textContent = llabel; }
        projV.copy(leadTarget.pos).project(camera);
        if (projV.z < 1) {
          var tx = (projV.x * 0.5 + 0.5) * window.innerWidth;
          var ty = (-projV.y * 0.5 + 0.5) * window.innerHeight;
          var ldx = lx - tx, ldy = ly - ty;
          var llen = Math.sqrt(ldx * ldx + ldy * ldy);
          if (llen > 6) {
            leadLineEl.style.opacity = '1';
            leadLineEl.style.width = llen.toFixed(0) + 'px';
            leadLineEl.style.transform = 'translate(' + tx.toFixed(0) + 'px,' + ty.toFixed(0) + 'px) rotate(' +
              (Math.atan2(ldy, ldx) * 180 / Math.PI).toFixed(1) + 'deg)';
          } else {
            leadLineEl.style.opacity = '0';
          }
        } else {
          leadLineEl.style.opacity = '0';
        }
      } else {
        leadEl.style.opacity = '0';
        leadLineEl.style.opacity = '0';
      }
    } else {
      leadEl.style.opacity = '0';
      leadLineEl.style.opacity = '0';
    }
    // hostile target markers
    var used = 0;
    var vw = window.innerWidth, vh = window.innerHeight;
    for (var ei2 = 0; ei2 < enemies.length && used < markerPool.length; ei2++) {
      var en2 = enemies[ei2];
      if (en2 === lockTarget) continue;
      projV.copy(en2.pos).project(camera);
      if (projV.z > 1) continue;
      var sx2 = (projV.x * 0.5 + 0.5) * vw, sy2 = (-projV.y * 0.5 + 0.5) * vh;
      if (sx2 < -30 || sx2 > vw + 30 || sy2 < -30 || sy2 > vh + 30) continue;
      var mk = markerPool[used++];
      var cls = 'mk' + (en2.type === 'boss' ? ' boss' : en2.type === 'ace' ? ' ace' : en2.type === 'bomber' ? ' bomber' : '');
      if (mk.__cls !== cls) { mk.__cls = cls; mk.className = cls; }
      var label = Math.round(en2.pos.distanceTo(player.pos)) + 'm';
      if (mk.__label !== label) { mk.__label = label; mk.firstChild.textContent = label; }
      mk.style.opacity = '1';
      mk.style.transform = 'translate(' + sx2.toFixed(0) + 'px,' + sy2.toFixed(0) + 'px)';
      mk.__used = true;
    }
    for (var mm = used; mm < markerPool.length; mm++) {
      if (markerPool[mm].style.opacity !== '0') markerPool[mm].style.opacity = '0';
    }
    updateChevrons();
    updateLockCone();
    updateThrustBar();
    toastTimer = Math.max(0, toastTimer - dt);
    toastEl.style.opacity = toastTimer > 0 ? String(clamp(toastTimer * 1.6, 0, 1)) : '0';
    toastEl.style.color = toastColor;
    if (toastEl.__msg !== toastMsg) { toastEl.__msg = toastMsg; toastEl.textContent = toastMsg; }
    drawRadar();
  }

  /* Edge chevrons: one per off-screen hostile, so the whole flight is readable.
   * Hostiles inside the frame keep their normal target marker. */
  function updateChevrons() {
    var used = 0;
    if (phase === 'playing' || phase === 'paused') {
      var w = window.innerWidth, h = window.innerHeight;
      var hw = w / 2 - 62, hh = h / 2 - 62;
      var order = [];
      for (var i = 0; i < enemies.length; i++) {
        order.push({ e: enemies[i], d: enemies[i].pos.distanceTo(player.pos) });
      }
      order.sort(function (a, b) { return a.d - b.d; });
      camInvQ.copy(camera.quaternion).invert();
      for (var k = 0; k < order.length && used < chevronPool.length; k++) {
        var en = order[k].e;
        projV.copy(en.pos).project(camera);
        if (projV.z < 1 && Math.abs(projV.x) < 0.93 && Math.abs(projV.y) < 0.9) continue;
        arrowCam.copy(en.pos).sub(camera.position).applyQuaternion(camInvQ);
        var dx, dy;
        if (arrowCam.z < -0.5) {
          dx = arrowCam.x / -arrowCam.z;
          dy = -arrowCam.y / -arrowCam.z;
        } else {
          dx = arrowCam.x >= 0 ? 1 : -1;
          dy = 0;
        }
        var len = Math.hypot(dx, dy);
        if (len < 0.0001) { dx = 0; dy = -1; len = 1; }
        dx /= len; dy /= len;
        var tt = Math.min(hw / Math.max(0.0001, Math.abs(dx)), hh / Math.max(0.0001, Math.abs(dy)));
        var px = w / 2 + dx * tt, py = h / 2 + dy * tt;
        var slot = chevronPool[used++];
        var cls = 'chev' + (k === 0 ? ' near' : '') +
          (en.type === 'boss' ? ' boss' : en.type === 'ace' ? ' ace' : en.type === 'bomber' ? ' bomber' : '');
        if (slot.el.__cls !== cls) { slot.el.__cls = cls; slot.el.className = cls; }
        slot.el.style.opacity = '1';
        slot.el.style.transform = 'translate(' + px.toFixed(0) + 'px,' + py.toFixed(0) + 'px)';
        slot.arrow.style.transform = 'rotate(' + (Math.atan2(dy, dx) * 180 / Math.PI).toFixed(0) + 'deg)';
        slot.label.style.transform = 'translate(calc(-50% + ' + (-dx * 32).toFixed(0) + 'px), calc(-50% + ' + (-dy * 32).toFixed(0) + 'px))';
        var lbl = Math.round(order[k].d) + 'm';
        if (slot.label.__t !== lbl) { slot.label.__t = lbl; slot.label.textContent = lbl; }
      }
    }
    for (var m = used; m < chevronPool.length; m++) {
      if (chevronPool[m].el.style.opacity !== '0') chevronPool[m].el.style.opacity = '0';
    }
  }

  /* The seeker's tracking cone, drawn at true angular size around the reticle. */
  function updateLockCone() {
    if (phase !== 'playing' && phase !== 'paused') { lockConeEl.classList.remove('on'); return; }
    lockConeEl.classList.add('on');
    var half = R.lockCone * Math.PI / 180;
    var fovHalf = camera.fov * Math.PI / 360;
    var radius = Math.tan(half) / Math.tan(fovHalf) * (window.innerHeight / 2);
    if (lockConeEl.__r !== radius) {
      lockConeEl.__r = radius;
      lockConeEl.style.width = (radius * 2).toFixed(1) + 'px';
      lockConeEl.style.height = (radius * 2).toFixed(1) + 'px';
      lockConeEl.style.marginLeft = (-radius).toFixed(1) + 'px';
      lockConeEl.style.marginTop = (-radius).toFixed(1) + 'px';
    }
    lockConeEl.classList.toggle('locked', lockState === 'locked');
  }

  function updateThrustBar() {
    var pct = clamp(throttle / THR_MAX, 0, 1);
    var basePct = Math.min(pct, 0.8);
    if (thrBase.__w !== basePct) { thrBase.__w = basePct; thrBase.style.width = (basePct * 100).toFixed(1) + '%'; }
    var redPct = Math.max(0, pct - 0.8);
    if (thrRed.__w !== redPct) { thrRed.__w = redPct; thrRed.style.width = (redPct * 100).toFixed(1) + '%'; }
    var label = throttle > 1.01 ? 'BOOST' : Math.round(throttle * 100) + '%';
    if (thrVal.__t !== label) {
      thrVal.__t = label;
      thrVal.textContent = label;
      thrVal.style.color = throttle > 1.01 ? '#ff6a4d' : '#9ff4ff';
    }
    // The centre-screen column repeats the same numbers vertically so the
    // pilot can read the acceleration without looking away from the reticle.
    var midBase = Math.min(throttle, 1) / THR_MAX * 100;
    if (thrMidBase.__h !== midBase) { thrMidBase.__h = midBase; thrMidBase.style.height = midBase.toFixed(1) + '%'; }
    var midRed = Math.max(0, throttle - 1) / THR_MAX * 100;
    if (thrMidRed.__h !== midRed) { thrMidRed.__h = midRed; thrMidRed.style.height = midRed.toFixed(1) + '%'; }
    if (thrMidVal.__t !== label) {
      thrMidVal.__t = label;
      thrMidVal.textContent = label;
      thrMidVal.style.color = throttle > 1.01 ? '#ff6a4d' : '#9ff4ff';
    }
    // W / S lights the matching arrow so the pilot sees which way the
    // throttle is being pushed (keyboard or the touch THR+ / THR- buttons).
    var dir = ((keys.thrustUp ? 1 : 0) - (keys.thrustDown ? 1 : 0)) + thrustHeld;
    if (thrMid.__d !== dir) {
      thrMid.__d = dir;
      thrMidUp.classList.toggle('on', dir > 0);
      thrMidDn.classList.toggle('on', dir < 0);
      thrMid.classList.toggle('accel', dir !== 0);
    }
  }

  function drawRadar() {
    var w = 184, c = w / 2, range = R.radarRange;
    var ctx = radarCtx;
    ctx.clearRect(0, 0, w, w);
    ctx.save();
    ctx.beginPath(); ctx.arc(c, c, c - 5, 0, 6.2832); ctx.clip();
    // grid
    ctx.strokeStyle = 'rgba(94,242,255,0.16)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(c, c, c * 0.66, 0, 6.2832); ctx.stroke();
    ctx.beginPath(); ctx.arc(c, c, c * 0.33, 0, 6.2832); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(c, 8); ctx.lineTo(c, w - 8); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(8, c); ctx.lineTo(w - 8, c); ctx.stroke();
    // sweep
    var t = performance.now() / 1000;
    var ang = (t * 1.5) % 6.2832;
    var grd = ctx.createRadialGradient(c, c, 0, c, c, c);
    grd.addColorStop(0, 'rgba(94,242,255,0.20)');
    grd.addColorStop(1, 'rgba(94,242,255,0)');
    ctx.fillStyle = grd;
    ctx.beginPath(); ctx.moveTo(c, c); ctx.arc(c, c, c, ang - 0.5, ang); ctx.closePath(); ctx.fill();
    // contacts
    var head = shipForward(tmpH);
    var fwdX = head.x, fwdZ = head.z;
    var flat = Math.hypot(fwdX, fwdZ);
    if (flat < 0.12) { fwdX = 0; fwdZ = -1; flat = 1; }
    fwdX /= flat; fwdZ /= flat;
    /* Radar left/right must agree with the screen, not with the world horizon:
     * when the Vanguard rolls inverted, a target on the right of the view is on
     * the ship's left, so use the camera's true right axis for the radar's u
     * instead of deriving it from the flattened heading. v stays heading-up so
     * contacts behind still read at the bottom of the disc. */
    camera.updateMatrixWorld();
    var camM = camera.matrixWorld.elements;
    var crx = camM[0], cry = camM[1], crz = camM[2];
    for (var i = 0; i < enemies.length; i++) {
      var rdx = enemies[i].pos.x - player.pos.x;
      var rdy = enemies[i].pos.y - player.pos.y;
      var rdz = enemies[i].pos.z - player.pos.z;
      var u = (rdx * crx + rdy * cry + rdz * crz) / range;
      var v = (rdx * fwdX + rdz * fwdZ) / range;
      if (u * u + v * v > 1.05) continue;
      var px = c + u * (c - 10), py = c - v * (c - 10);
      var col = enemies[i].type === 'boss' ? '#ff3b4d' : (enemies[i].type === 'ace' ? '#ffc25c' : '#ff4fa3');
      ctx.fillStyle = col;
      var rad = enemies[i].type === 'boss' ? 4.2 : 2.6;
      ctx.shadowColor = col; ctx.shadowBlur = 8;
      ctx.beginPath(); ctx.arc(px, py, rad, 0, 6.2832); ctx.fill();
    }
    // supply pods: green = hull patch, amber = missile, cyan = score shard
    for (var pi = 0; pi < pickups.length; pi++) {
      var pk = pickups[pi];
      var prdx = pk.pos.x - player.pos.x;
      var prdy = pk.pos.y - player.pos.y;
      var prdz = pk.pos.z - player.pos.z;
      var pu = (prdx * crx + prdy * cry + prdz * crz) / range;
      var pv = (prdx * fwdX + prdz * fwdZ) / range;
      if (pu * pu + pv * pv > 1.05) continue;
      var ppx = c + pu * (c - 10), ppy = c - pv * (c - 10);
      var pcol = pk.type === 'repair' ? '#6dffb0' : pk.type === 'overhaul' ? '#eafff4'
        : (pk.type === 'missile' ? '#ffc25c' : '#7fe9ff');
      var pdim = pk.type === 'repair' ? 0.78 + 0.22 * Math.sin(t * 6 + pk.spin)
        : pk.type === 'overhaul' ? 0.82 + 0.18 * Math.sin(t * 3.4 + pk.spin) : 1;
      var pr = pk.type === 'overhaul' ? 4.8 : 3.4;
      ctx.fillStyle = pcol;
      ctx.shadowColor = pk.type === 'overhaul' ? '#ffd166' : pcol;
      ctx.shadowBlur = 8 * pdim;
      ctx.beginPath();
      ctx.moveTo(ppx, ppy - pr); ctx.lineTo(ppx + pr, ppy);
      ctx.lineTo(ppx, ppy + pr); ctx.lineTo(ppx - pr, ppy);
      ctx.closePath(); ctx.fill();
    }
    ctx.shadowBlur = 0;
    // player
    ctx.fillStyle = '#9ff4ff';
    ctx.beginPath(); ctx.moveTo(c, c - 7); ctx.lineTo(c - 5, c + 6); ctx.lineTo(c, c + 3); ctx.lineTo(c + 5, c + 6); ctx.closePath(); ctx.fill();
    ctx.restore();
    // ring rim
    ctx.strokeStyle = 'rgba(94,242,255,0.4)';
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(c, c, c - 5, 0, 6.2832); ctx.stroke();
  }

  /* ------------------------------------------------------------------ 20. LOOP */
  function resize() {
    var width = window.innerWidth || 1, heightPx = window.innerHeight || 1;
    renderer.setSize(width, heightPx, false);
    camera.aspect = width / heightPx;
    camera.updateProjectionMatrix();
  }
  window.addEventListener('resize', resize);
  resize();

  var last = performance.now();
  function frame(now) {
    var dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
    last = now;
    if (dt > 0) fps = lerp(fps, 1 / dt, 0.05);
    try {
      update(dt, now);
      placeCamera(dt, now);
      renderBolts();
      renderHud(dt, now);
      renderer.render(scene, camera);
    } catch (error) {
      reportError(error && error.message || error);
      throw error;
    }
    requestAnimationFrame(frame);
  }

  var boltN = new THREE.Vector3(), boltU = new THREE.Vector3(), boltX = new THREE.Vector3();
  var boltBasis = new THREE.Matrix4();
  function renderBolts() {
    var count = 0;
    for (var i = 0; i < bolts.length && count < MAX_BOLTS; i++) {
      var b = bolts[i];
      // billboard toward the camera with the long axis along the bolt's flight
      boltN.copy(b.pos).sub(camera.position);
      if (boltN.lengthSq() < 1e-6) boltN.set(0, 0, 1);
      boltN.normalize();
      boltU.copy(b.vel).normalize();
      boltU.addScaledVector(boltN, -boltU.dot(boltN));
      if (boltU.lengthSq() < 1e-6) boltU.set(0, 1, 0);
      boltU.normalize();
      boltX.crossVectors(boltU, boltN).normalize();
      boltBasis.makeBasis(boltX, boltU, boltN);
      // The streak trails behind the bolt: its nose is the bolt itself, so the
      // shot reads as one straight line reaching the target rather than a
      // glowing bar that appears to touch the hull before it does.
      boltDummy.position.copy(b.pos).addScaledVector(boltU, -b.length * 0.5);
      boltDummy.quaternion.setFromRotationMatrix(boltBasis);
      boltDummy.scale.set(b.width, b.length, 1);
      boltDummy.updateMatrix();
      boltMesh.setMatrixAt(count, boltDummy.matrix);
      boltMesh.setColorAt(count, tmpColor.setHex(b.color));
      count++;
    }
    boltMesh.count = count;
    boltMesh.instanceMatrix.needsUpdate = true;
    if (boltMesh.instanceColor) boltMesh.instanceColor.needsUpdate = true;
  }
  var tmpColor = new THREE.Color();

  /* --------------------------------------------------------- 21. CONTRACT EXPORTS */
  function heroOnScreen() {
    var v = player.pos.clone().project(camera);
    return Math.abs(v.x) <= 1.05 && Math.abs(v.y) <= 1.05 && v.z < 1;
  }

  window.__gameState = function () {
    return {
      phase: publicPhase(), paused: paused, score: score, best: best,
      level: level, combo: combo, hearts: hearts,
      dollars: dollars,
      maxHearts: maxHearts(), maxMissiles: maxMissiles(),
      atDock: phase === 'dock', dockReady: dockReady, damageState: damageState,
      upgrades: {
        speed: upgrades.speed, damage: upgrades.damage, recharge: upgrades.recharge,
        missiles: upgrades.missiles, maxHealth: upgrades.maxHealth
      },
      energy: Math.round(energy), missiles: missiles,
      throttle: Math.round(throttle * 100) / 100,
      speed: Math.round(player.speed * 10) / 10,
      time: Math.round(elapsed * 10) / 10,
      hero: { x: Math.round(player.pos.x * 10) / 10, y: Math.round(player.pos.z * 10) / 10 },
      heroAlt: Math.round(player.pos.y * 10) / 10,
      pickups: pickups.map(function (pk) { return { x: Math.round(pk.pos.x), y: Math.round(pk.pos.z), type: pk.type }; }),
      enemies: enemies.map(function (e) {
        return { x: Math.round(e.pos.x * 10) / 10, y: Math.round(e.pos.z * 10) / 10, type: e.type, hp: Math.max(0, Math.round(e.hp)) };
      }),
      up: (function () {
        var u = UP.clone().applyQuaternion(updateRenderQuat());
        return { x: Math.round(u.x * 100) / 100, y: Math.round(u.y * 100) / 100, z: Math.round(u.z * 100) / 100 };
      })(),
      lock: {
        state: lockState,
        progress: Math.round(lockProgress * 100) / 100,
        target: lockTarget ? lockTarget.type : null
      },
      seeker: seekers.filter(function (sk) { return sk.friendly; }).map(function (sk) {
        return { guided: !!sk.guided, hasTarget: !!sk.target };
      }),
      fps: Math.round(fps), renderer: 'webgl', heroMode: 'flight',
      online: ONLINE,
      hull: ONLINE ? netHull : hearts,
      maxHull: ONLINE ? netMaxHull : maxHearts(),
      onlineDead: ONLINE ? netDead : false,
      onlineQueued: ONLINE ? netQueued : false,
      spectating: ONLINE ? spectating() : false,
      spectateName: ONLINE ? netSpectateName : '',
      spectateIndex: ONLINE ? NET.spectateIndex || 0 : 0,
      spectateCount: ONLINE ? NET.spectateCount || 0 : 0,
      spectateName: ONLINE ? netSpectateName : '',
      winnerName: ONLINE && NET ? (NET.winnerName || '') : '',
      camera: ONLINE ? [camera.position.x, camera.position.y, camera.position.z] : null,
      remotes: ONLINE ? (function () {
        var out = [];
        for (var rid in netRemote) {
          var re = netRemote[rid];
          var sp = re.pos.clone().project(camera);
          out.push({
            id: Number(rid), visible: re.node.visible, parent: !!re.node.parent,
            name: re.name || '',
            pos: [re.pos.x, re.pos.y, re.pos.z],
            node: [re.node.position.x, re.node.position.y, re.node.position.z],
            screen: [sp.x, sp.y, sp.z]
          });
        }
        return out;
      })() : [],
      net: ONLINE && NET ? {
        status: NET.status,
        phase: NET.phase,
        round: NET.round,
        players: NET.alive,
        id: NET.id,
        ack: netLastAck,
        pending: netPending.length,
        dead: netDead,
        winnerId: NET.winnerId,
        winnerName: NET.winnerName || '',
        draw: !!NET.draw
      } : null,
      world: { w: R.radarRange * 2, h: R.radarRange * 2, size: R.radarRange * 2 },
      heroOnScreen: heroOnScreen()
    };
  };

  // Small QA hook: jump straight to a sector (handy for checking bosses).
  window.__vl = {
    /* The online shell opens the settings panel with these two, so a pilot can
     * change their callsign while the sector is running. */
    openSettings: openSettingsOverlay,
    closeSettings: closeMenuOverlay,
    /* Online QA: watch a specific ship or cycle the spectate camera without a
     * keyboard, so the camera and label can be checked deterministically. */
    cycleSpectate: function (dir) {
      if (!ONLINE || !spectating()) return null;
      cycleSpectate(dir || 1);
      return {
        id: netSpectateId,
        name: netSpectateName,
        index: Math.max(0, spectateIndex()),
        count: netSpectateList.length
      };
    },
    spectateList: function () {
      if (!ONLINE) return [];
      return spectateTargets();
    },
    setLevel: function (n) {
      if (phase !== 'playing') return false;
      level = Math.max(1, Math.floor(n) || 1);
      for (var i = 0; i < enemies.length; i++) scene.remove(enemies[i].node);
      enemies.length = 0;
      bossRef = null;
      bossWrap.style.display = 'none';
      waveCleared = false; waveTimer = 0;
      spawnWave(level);
      return true;
    },
    pickup: function (type) {
      spawnPickup(type === 'repair' || type === 'overhaul' || type === 'missile' || type === 'score' ? type : undefined);
      var p = pickups[pickups.length - 1];
      if (p) p.pos.copy(player.pos).addScaledVector(FORWARD.clone().applyQuaternion(player.quat), 18);
      return true;
    },
    hull: function (n) {
      if (phase !== 'playing') return false;
      hearts = clamp(Math.floor(n) || 1, 1, maxHearts());
      healFlash = 0; healPips = 0;
      return hearts;
    },
    dock: function () { return openDock(true); },
    credits: function (n) {
      if (typeof n === 'number' && isFinite(n)) dollars = Math.max(0, Math.floor(n));
      return dollars;
    },
    buy: function (id) { return buyDockItem(String(id || '')); },
    launch: function () { return launchFromDock(); },
    roll: function () { return rollPickupType(); },
    rockAhead: function (dist) {
      var r = rockData[0];
      r.scale = 12;
      r.pos.copy(player.pos).addScaledVector(FORWARD.clone().applyQuaternion(player.quat), dist || 60);
      return true;
    },
    clearWave: function () {
      for (var i = 0; i < enemies.length; i++) scene.remove(enemies[i].node);
      enemies.length = 0;
      bossRef = null;
      return true;
    }
  };

  // Studio autopilot hook: steer at the nearest hostile, hold fire when lined up.
  var tmpLead = new THREE.Vector3(), tmpLeadDir = new THREE.Vector3(), tmpCamAxis = new THREE.Vector3();
  window.__autoplay = function (state) {
    if (!state || ONLINE) return;
    if (phase === 'title') {
      if (canRestart()) start();
      return;
    }
    if (phase === 'dock') {
      autoInput.yaw = 0; autoInput.pitch = 0; autoInput.fire = false;
      autopilotDockBuy();
      if (performance.now() >= dockAutoAt) launchFromDock();
      return;
    }
    if (phase !== 'playing') return;
    if (dockReady) {
      // The field is clear and the dock prompt is up: bank the refit.
      autoInput.yaw = 0; autoInput.pitch = 0; autoInput.fire = false;
      openDock();
      return;
    }
    var target = null, bestScore = Infinity;
    for (var i = 0; i < enemies.length; i++) {
      var e = enemies[i];
      if (e.warp > 0.25) continue;
      var d = e.pos.distanceTo(player.pos);
      var to = tmpA.copy(e.pos).sub(player.pos).normalize();
      var fwd = tmpB.copy(FORWARD).applyQuaternion(player.quat);
      var dot = to.dot(fwd);
      var s = (1 - dot) * 500 + d * 0.35;
      if (s < bestScore) { bestScore = s; target = e; }
    }
    if (!target) {
      autoInput.yaw = 0; autoInput.pitch = 0; autoInput.fire = false;
      return;
    }
    // Lead the shot the way a gunner does: aim at the spot the hostile will
    // be when the bolt gets there, not at where it is now.
    leadPointFor(target, tmpLead);
    tmpLeadDir.copy(tmpLead).sub(player.pos).normalize();
    var inv = player.quat.clone().invert();
    var dir = tmpA.copy(tmpLeadDir).applyQuaternion(inv);
    var aligned = dir.z < 0 ? Math.hypot(dir.x, dir.y) : 2;
    autoInput.yaw = clamp(-dir.x * 5.5, -1, 1);
    autoInput.pitch = clamp(dir.y * 5.5, -1, 1);
    var range = player.pos.distanceTo(target.pos);
    throttle = range > 95 ? 1.15 : (range < 32 ? 0.78 : 1);
    // target behind the tail: pick a side and swing around instead of stalling
    if (dir.z > 0 && Math.hypot(dir.x, dir.y) < 0.35) autoInput.yaw = dir.x >= 0 ? -0.9 : 0.9;
    // The guns fly straight down the crosshair, and the crosshair is the
    // camera's axis — which lags the nose in a turn. So the trigger waits
    // until the *camera* is on the pip, not just the ship.
    tmpCamAxis.set(0, 0, -1).applyQuaternion(camera.quaternion);
    var camOn = tmpLeadDir.dot(tmpCamAxis) > 0.996;
    autoInput.fire = aligned < 0.16 && camOn;
    if (aligned < 0.15 && missiles > 0 && lockState === 'locked' && Math.random() < 0.3) launchMissile();
  };

  /* 22. CHARACTER RENDERS — close-ups of every ship drawn in code. */
  var slotRenderer = null;
  function renderSlots(size) {
    size = size || 256;
    if (!slotRenderer) {
      var c = document.createElement('canvas');
      slotRenderer = new THREE.WebGLRenderer({ canvas: c, antialias: true, alpha: true, preserveDrawingBuffer: true });
      slotRenderer.setClearColor(0x000000, 0);
      slotRenderer.toneMapping = renderer.toneMapping;
      slotRenderer.toneMappingExposure = renderer.toneMappingExposure;
    }
    slotRenderer.setPixelRatio(1);
    slotRenderer.setSize(size, size, false);
    var out = {};
    Object.keys(BUILDERS).forEach(function (kind) {
      var stage = new THREE.Scene();
      stage.add(new THREE.AmbientLight(0x6f86c8, 1.2));
      stage.add(new THREE.HemisphereLight(0xa8dcff, 0x3a1430, 1.1));
      var keyLight2 = new THREE.DirectionalLight(0xfff0dc, 3.1);
      keyLight2.position.set(-5, 7, -3);
      stage.add(keyLight2);
      var rim2 = new THREE.DirectionalLight(0x58e6ff, 3.0);
      rim2.position.set(5, 2, 6);
      stage.add(rim2);
      var fill2 = new THREE.DirectionalLight(0xff6aa8, 1.4);
      fill2.position.set(2, -6, 2);
      stage.add(fill2);
      var model = BUILDERS[kind]();
      model.rotation.set(0.06, kind === 'player' ? 0.42 : -0.42, 0);
      stage.add(model);
      var box = new THREE.Box3().setFromObject(model);
      var center = box.getCenter(new THREE.Vector3());
      var extent = box.getSize(new THREE.Vector3());
      var cam = new THREE.PerspectiveCamera(30, 1, 0.1, 900);
      var distance = Math.max(extent.x, extent.y, extent.z) / (2 * Math.tan(15 * Math.PI / 180)) * 1.15;
      cam.position.copy(center).add(new THREE.Vector3(0.78, 0.42, -1).normalize().multiplyScalar(distance));
      cam.lookAt(center);
      slotRenderer.render(stage, cam);
      out[kind] = slotRenderer.domElement.toDataURL('image/png');
      model.traverse(function (node) { if (node.geometry && !node.geometry.userData.formaShared) node.geometry.dispose(); });
    });
    return out;
  }
  window.__renderSlots = renderSlots;
  setTimeout(function () {
    try {
      var renders = renderSlots(256);
      post({ type: 'renders', renders: renders, slots: Object.keys(renders) });
    } catch (error) { reportError('character renders failed: ' + (error && error.message || error)); }
  }, 420);

  /* 23. BOOT */
  /* Deep link: the offline build sends the pilot to the hosted sector with
   * ?play=multi, so that page skips the menu and joins the round straight
   * away. Without the parameter the menu is what a pilot sees first. */
  (function () {
    var search = window.location ? (window.location.search || '') : '';
    var hash = window.location ? (window.location.hash || '') : '';
    if (!/[?&]play=multi(&|$)/.test(search) && hash !== '#multi') return;
    netWanted = true;
    if (ONLINE) {
      menuSuppressed = true;
    } else {
      joinMultiplayer();
    }
  })();
  if (ONLINE && menuOpen()) setOnlineOverlay(false);
  updateCard();
  requestAnimationFrame(frame);
})();
