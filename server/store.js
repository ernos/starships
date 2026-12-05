'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const VERSION = 1;
const MAX_PROFILES = 10000;
const DEFAULT_UPGRADES = { speed: 0, damage: 0, recharge: 0, missiles: 0, maxHealth: 0 };

function emptyProfile() {
  return {
    name: '',
    wallet: 0,
    upgrades: Object.assign({}, DEFAULT_UPGRADES),
    wins: 0,
    bestScore: 0,
    totalScore: 0,
    kills: 0,
    deaths: 0,
    assists: 0,
    damage: 0,
    rounds: 0,
    updatedAt: 0
  };
}

function copy(value) {
  return value ? JSON.parse(JSON.stringify(value)) : value;
}

function tokenKey(token) {
  return crypto.createHash('sha256').update(String(token || '')).digest('hex');
}

/* Small durable store for wallets, upgrades and lifetime stats.
 *
 * The renderer/room is still in-memory; this module only persists the pieces
 * that must survive a process restart. Writes are atomic (tmp + rename) and
 * debounced, with a synchronous flush on shutdown. */
function createStore(file, options) {
  const storeFile = path.resolve(file);
  const opts = options || {};
  const debounceMs = typeof opts.debounceMs === 'number' ? opts.debounceMs : 250;
  const data = { version: VERSION, profiles: {} };
  let timer = null;
  let closed = false;

  function load() {
    try {
      if (!fs.existsSync(storeFile)) return;
      const raw = JSON.parse(fs.readFileSync(storeFile, 'utf8'));
      if (!raw || typeof raw !== 'object' || !raw.profiles || typeof raw.profiles !== 'object') {
        throw new Error('invalid store shape');
      }
      data.version = raw.version || VERSION;
      data.profiles = raw.profiles;
    } catch (error) {
      console.error('[store] could not load ' + storeFile + ': ' + error.message);
      try {
        if (fs.existsSync(storeFile)) {
          fs.renameSync(storeFile, storeFile + '.corrupt-' + Date.now());
        }
      } catch (renameError) { /* best effort */ }
      data.profiles = {};
    }
  }

  function writeNow() {
    if (closed) return;
    try {
      fs.mkdirSync(path.dirname(storeFile), { recursive: true });
      const tmp = storeFile + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmp, storeFile);
    } catch (error) {
      console.error('[store] could not write ' + storeFile + ': ' + error.message);
    }
  }

  function schedule() {
    if (closed) return;
    if (timer) return;
    timer = setTimeout(function () {
      timer = null;
      writeNow();
    }, debounceMs);
    if (timer.unref) timer.unref();
  }

  function flush() {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    writeNow();
  }

  function close() {
    flush();
    closed = true;
  }

  function getProfile(token) {
    if (!token) return null;
    const key = tokenKey(token);
    const profile = data.profiles[key];
    return profile ? copy(profile) : null;
  }

  function saveProfile(token, patch) {
    if (!token) return null;
    const key = tokenKey(token);
    let profile = data.profiles[key];
    if (!profile) {
      profile = emptyProfile();
      data.profiles[key] = profile;
      // Bound the store at a generous size; evict the least recently seen.
      const keys = Object.keys(data.profiles);
      if (keys.length > MAX_PROFILES) {
        keys.sort((a, b) => (data.profiles[a].updatedAt || 0) - (data.profiles[b].updatedAt || 0));
        for (let i = 0; i < keys.length - MAX_PROFILES; i++) delete data.profiles[keys[i]];
      }
    }
    if (typeof patch.name === 'string' && patch.name) profile.name = patch.name;
    if (typeof patch.wallet === 'number' && isFinite(patch.wallet)) profile.wallet = Math.max(0, Math.round(patch.wallet));
    if (patch.upgrades && typeof patch.upgrades === 'object') {
      profile.upgrades = {
        speed: Number(patch.upgrades.speed) || 0,
        damage: Number(patch.upgrades.damage) || 0,
        recharge: Number(patch.upgrades.recharge) || 0,
        missiles: Number(patch.upgrades.missiles) || 0,
        maxHealth: Number(patch.upgrades.maxHealth) || 0
      };
    }
    if (typeof patch.wins === 'number' && isFinite(patch.wins)) profile.wins = Math.max(0, Math.round(patch.wins));
    profile.updatedAt = Date.now();
    schedule();
    return copy(profile);
  }

  function recordRound(token, stats) {
    if (!token) return null;
    const key = tokenKey(token);
    let profile = data.profiles[key];
    if (!profile) {
      profile = emptyProfile();
      data.profiles[key] = profile;
    }
    const score = Math.max(0, Math.round(Number(stats && stats.score) || 0));
    profile.rounds = (profile.rounds || 0) + 1;
    profile.bestScore = Math.max(profile.bestScore || 0, score);
    profile.totalScore = (profile.totalScore || 0) + score;
    profile.kills = (profile.kills || 0) + Math.max(0, Math.round(Number(stats && stats.kills) || 0));
    profile.deaths = (profile.deaths || 0) + Math.max(0, Math.round(Number(stats && stats.deaths) || 0));
    profile.assists = (profile.assists || 0) + Math.max(0, Math.round(Number(stats && stats.assists) || 0));
    profile.damage = (profile.damage || 0) + Math.max(0, Math.round(Number(stats && stats.damage) || 0));
    if (stats && stats.won) profile.wins = (profile.wins || 0) + 1;
    profile.updatedAt = Date.now();
    schedule();
    return copy(profile);
  }

  function leaderboard(limit) {
    const max = Math.max(1, Math.min(100, limit || 10));
    return Object.keys(data.profiles)
      .map((key) => data.profiles[key])
      .filter((profile) => profile && (profile.rounds || 0) > 0)
      .sort((a, b) => {
        if ((b.bestScore || 0) !== (a.bestScore || 0)) return (b.bestScore || 0) - (a.bestScore || 0);
        if ((b.wins || 0) !== (a.wins || 0)) return (b.wins || 0) - (a.wins || 0);
        if ((b.kills || 0) !== (a.kills || 0)) return (b.kills || 0) - (a.kills || 0);
        return String(a.name || '').localeCompare(String(b.name || ''));
      })
      .slice(0, max)
      .map((profile) => ({
        name: profile.name || 'PILOT',
        bestScore: profile.bestScore || 0,
        totalScore: profile.totalScore || 0,
        kills: profile.kills || 0,
        wins: profile.wins || 0,
        rounds: profile.rounds || 0
      }));
  }

  function health() {
    return {
      path: storeFile,
      profiles: Object.keys(data.profiles).length,
      hasTimer: !!timer
    };
  }

  load();

  return {
    getProfile: getProfile,
    saveProfile: saveProfile,
    recordRound: recordRound,
    leaderboard: leaderboard,
    flush: flush,
    close: close,
    health: health,
    file: storeFile
  };
}

module.exports = { createStore, tokenKey };
