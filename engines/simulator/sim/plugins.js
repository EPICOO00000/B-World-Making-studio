// Clean-room implementations of Bloxd.io's 4 official first-party @plugins/* modules:
// - @plugins/helpers
// - @plugins/dialogue
// - @plugins/debug
// - @plugins/sessionBasedGame
// Plugin callbacks run BEFORE user callbacks (matching real Bloxd semantics).
import { LIMITS } from '../spec/index.js';

export function createPluginRegistry(world) {
  const loaded = new Map();

  function load(modName) {
    if (loaded.has(modName)) return loaded.get(modName);

    if (modName === '@plugins/helpers') {
      let nextTimerId = 1;
      const timers = new Map(); // id -> { fn, atMs, intervalMs }
      world.registerPluginCallback('tick', () => {
        const now = world.timeMs;
        for (const [id, t] of [...timers.entries()]) {
          if (now >= t.atMs) {
            if (t.intervalMs !== null) {
              t.atMs = now + Math.max(1, t.intervalMs);
            } else {
              timers.delete(id);
            }
            try {
              t.fn();
            } catch (err) {
              world._recordError(`@plugins/helpers timer #${id} threw: ${err?.message || err}`, 'plugin:helpers');
            }
          }
        }
      });
      const mod = {
        setTimeout(fn, delayMs = 0) {
          if (typeof fn !== 'function') throw new TypeError('setTimeout requires a callback function.');
          const id = nextTimerId++;
          timers.set(id, { fn, atMs: world.timeMs + Math.max(0, Number(delayMs) || 0), intervalMs: null });
          return id;
        },
        setInterval(fn, intervalMs = 50) {
          if (typeof fn !== 'function') throw new TypeError('setInterval requires a callback function.');
          const id = nextTimerId++;
          const step = Math.max(1, Number(intervalMs) || 50);
          timers.set(id, { fn, atMs: world.timeMs + step, intervalMs: step });
          return id;
        },
        clearTimeout(id) { timers.delete(id); },
        clearInterval(id) { timers.delete(id); },
        forceLoadChunk(x, y, z) {
          const cs = LIMITS.chunkSize;
          const [bx, by, bz] = Array.isArray(x) ? x : [x, y, z];
          const ck = `${Math.floor(bx / cs)},${Math.floor(by / cs)},${Math.floor(bz / cs)}`;
          world.loadedChunks.add(ck);
          world.fireCallback('onChunkLoaded', [Math.floor(bx / cs) * cs, Math.floor(by / cs) * cs, Math.floor(bz / cs) * cs]);
        },
        randomInt(min, max) {
          const lo = Math.ceil(min), hi = Math.floor(max);
          return Math.floor(Math.random() * (hi - lo + 1)) + lo;
        },
        shuffleArray(arr) {
          const copy = arr.slice();
          for (let i = copy.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [copy[i], copy[j]] = [copy[j], copy[i]];
          }
          return copy;
        },
        getRandomItem(arr) {
          if (!arr || !arr.length) return undefined;
          return arr[Math.floor(Math.random() * arr.length)];
        },
      };
      loaded.set(modName, mod);
      world.loadedPlugins.add(modName);
      return mod;
    }

    if (modName === '@plugins/dialogue') {
      const helpers = load('@plugins/helpers');
      const activeTimers = new Map();
      const mod = {
        sayDialogue(playerId, line, opts = {}) {
          const prev = activeTimers.get(playerId);
          if (prev !== undefined) helpers.clearTimeout(prev);
          const payload = {
            line: String(line),
            ...(opts.speakerName ? { speakerName: opts.speakerName } : {}),
            ...(opts.voice !== undefined ? { voice: opts.voice } : {}),
            _seq: world.timeMs,
          };
          world.api.setClientOption(playerId, 'dialogue', payload);
          const dur = opts.durationMs ?? 6000;
          if (dur > 0) {
            const tid = helpers.setTimeout(() => {
              activeTimers.delete(playerId);
              if (world.players.has(playerId)) world.api.setClientOption(playerId, 'dialogue', null);
            }, dur);
            activeTimers.set(playerId, tid);
          }
        },
        clearDialogue(playerId) {
          const prev = activeTimers.get(playerId);
          if (prev !== undefined) { helpers.clearTimeout(prev); activeTimers.delete(playerId); }
          if (world.players.has(playerId)) world.api.setClientOption(playerId, 'dialogue', null);
        },
      };
      loaded.set(modName, mod);
      world.loadedPlugins.add(modName);
      return mod;
    }

    if (modName === '@plugins/debug') {
      const mod = {
        debugLog(...args) {
          world._recordLog(['[DEBUG]', ...args], 'plugin:debug');
        },
      };
      loaded.set(modName, mod);
      world.loadedPlugins.add(modName);
      return mod;
    }

    if (modName === '@plugins/sessionBasedGame') {
      load('@plugins/helpers');
      // Per 17 Nov 2026 changelog, sessionBasedGame disables joinsWaitForAds automatically
      world.joinsWaitForAds = false;

      class SessionBasedPlayer {
        constructor(id) {
          this.id = id;
          this.team = null;
          this.isSpectator = false;
          this.data = {};
        }
      }

      const mod = {
        SessionBasedPlayer,
        createGame(config = {}) {
          const playersMap = new Map();
          const state = {
            phase: 'lobby', // 'lobby' | 'countdown' | 'playing' | 'ended'
            round: 0,
            selectedMap: Array.isArray(config.maps) && config.maps.length ? config.maps[0] : null,
            teams: config.teams || [],
            config,
            players: playersMap,
            winner: null,
            getPlayer(pid) { return playersMap.get(pid) || null; },
            getActivePlayers() { return [...playersMap.values()].filter((p) => !p.isSpectator); },
            startGame() {
              state.phase = 'playing';
              state.round++;
              if (typeof config.onGameStart === 'function') config.onGameStart(state);
            },
            endGame(winner = null) {
              state.phase = 'ended';
              state.winner = winner;
              if (typeof config.onGameEnd === 'function') config.onGameEnd(winner, state);
            },
            resetToLobby() {
              state.phase = 'lobby';
              state.winner = null;
              for (const sp of playersMap.values()) { sp.isSpectator = false; }
              if (typeof config.onLobbyStart === 'function') config.onLobbyStart(state);
            },
          };

          const PlayerCls = config.PlayerClass || SessionBasedPlayer;
          const attach = (pid) => {
            if (playersMap.has(pid)) return;
            const sp = new PlayerCls(pid);
            if (Array.isArray(config.teams) && config.teams.length) {
              const t = config.teams[(playersMap.size) % config.teams.length];
              sp.team = typeof t === 'string' ? t : (t.id || t.name || null);
            }
            playersMap.set(pid, sp);
            if (typeof config.onPlayerJoin === 'function') config.onPlayerJoin(sp, state);
          };

          for (const pid of world.players.keys()) attach(pid);
          world.registerPluginCallback('onPlayerJoin', (pid) => attach(pid));
          world.registerPluginCallback('onPlayerLeave', (pid) => {
            const sp = playersMap.get(pid);
            playersMap.delete(pid);
            if (sp && typeof config.onPlayerLeave === 'function') config.onPlayerLeave(sp, state);
          });
          world.registerPluginCallback('tick', (ms) => {
            if (typeof config.onTick === 'function') config.onTick(ms, state);
          });

          return state;
        },
      };
      loaded.set(modName, mod);
      world.loadedPlugins.add(modName);
      return mod;
    }

    if (modName === '@bloxd') {
      // Type-only module; empty runtime export
      const mod = {};
      loaded.set(modName, mod);
      return mod;
    }

    throw new Error(`Cannot find module "${modName}". Built-in plugins: @plugins/helpers, @plugins/dialogue, @plugins/debug, @plugins/sessionBasedGame.`);
  }

  return { load };
}
