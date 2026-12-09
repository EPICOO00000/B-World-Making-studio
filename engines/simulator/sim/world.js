// Complete stateful Bloxd.io World Simulator implementing all 254 official api.* methods,
// 85 callbacks with prevent* interception & fallback values, 32x32x32 chunks, DDA raycasting,
// 46-slot inventories, chests, mobs, vehicles, mesh caps (400/100/100 + 25x90 physics cap),
// Box bottom-center Y anchor & negated YXZ radians, physics, effects, shops, QTEs, DBs & trace.
import {
  SPEC,
  LIMITS,
  BLOCK_NAME_TO_ID,
  BLOCK_ID_TO_NAME,
  isBlockSolid,
  resolveSoundMatches,
  buildClientOptionDefaults,
  buildEntitySettingDefaults,
  fuzzySuggest,
  API_METHOD_NAMES,
} from '../spec/index.js';
import { validateApiCall } from './validator.js';

const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const key3 = (x, y, z) => `${Math.floor(x)},${Math.floor(y)},${Math.floor(z)}`;
const dist3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const norm3 = (v) => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};

function isUnstackable(itemName) {
  return /Pickaxe|Axe|Sword|Spade|Shovel|Hoe|Bow|Helmet|Chestplate|Gauntlets|Leggings|Boots|Gun|TAR-21|AK-47|M16|M1911|MP40|AWP|VSR|FMR|Double Barrel|Striker-12|Glider|Fishing Rod|Shield|Bucket/i.test(String(itemName || ''));
}

function defaultMaxStack(itemName) {
  return isUnstackable(itemName) ? 1 : 999;
}

function makeItem(name, amount = 1, attributes = {}) {
  return {
    name: String(name),
    amount: Math.max(1, Math.floor(amount)),
    attributes: attributes && typeof attributes === 'object' ? clone(attributes) : {},
  };
}

function attrsMatch(a, b) {
  return JSON.stringify(a || {}) === JSON.stringify(b || {});
}

export class BloxdWorld {
  constructor(opts = {}) {
    this.name = opts.worldName || 'default';
    this.lobbyName = opts.lobbyName || 'sim-lobby-1';
    this.lobbyType = opts.lobbyType || 'custom';
    this.isPublicLobby = opts.isPublicLobby ?? false;
    this.ownerDbId = opts.ownerDbId ?? 'db_owner_1';
    this.maxPlayers = opts.maxPlayers ?? 32;
    this.variation = opts.variation ?? 'default';
    this.joinsWaitForAds = opts.joinsWaitForAds ?? true;
    this.terrain = opts.terrain || 'flat'; // 'flat' | 'void'
    this.validationMode = opts.validationMode || 'warn'; // 'strict' | 'warn' | 'lenient'
    this.tickMs = opts.tickMs ?? LIMITS.defaultTickMs; // 50ms = 20 TPS
    this.optimisationsEnabled = true;

    this.timeMs = opts.startTimeMs ?? 1_700_000_000_000;
    this.elapsedMs = 0;
    this.tickCount = 0;
    this._execDeadlineMs = Infinity;
    this._nextEntityNum = 1;
    this._nextHerdNum = 1;
    this._nextQteNum = 1;
    this._nextUiReqNum = 1;
    this._physicsCapWarned = false;

    // World voxel storage (sparse map over base terrain)
    this.blocks = new Map(); // "x,y,z" -> blockName
    this.blockData = new Map(); // "x,y,z" -> any object
    this.loadedChunks = new Set(['0,0,0', '-1,0,0', '0,0,-1', '-1,0,-1', '0,-1,0', '-1,-1,0', '0,-1,-1', '-1,-1,-1']);
    this.schematics = new Map(); // name -> { dims: [x,y,z], blocks: Map/obj, blockData: obj }
    this.codeBlocks = new Map(); // "x,y,z" -> { code, mode }

    // Entities (unified registry)
    this.entities = new Map(); // eId -> entity record
    this.players = new Map(); // playerId -> player record
    this.dbIdToPlayerId = new Map();
    this.mobs = new Map(); // mobId -> mob record
    this.mobDbIds = new Set();
    this.mobHerds = new Map(); // herdId -> Set<mobId>
    this.defaultMobSettings = new Map(); // mobType -> Map<setting, value>
    this.vehicles = new Map(); // vehicleId -> vehicle record
    this.meshes = new Map(); // meshId -> mesh record
    this.throwables = new Map(); // throwableId -> throwable record
    this.audioEntities = new Map(); // audioId -> audio record
    this.itemDrops = new Map(); // dropId -> item drop record

    // Containers & Recipes & Item stats
    this.standardChests = new Map(); // "x,y,z" -> Array(36)
    this.moonstoneChests = new Map(); // playerDbId -> Array(36)
    this.itemStats = new Map(); // `${scope}:${itemName}:${stat}` -> value
    this.craftingRecipes = new Map(); // `${scope}:${itemName}` -> recipes array

    // Permissions & Walk-through rules
    this.canChangePerms = new Map(); // playerId -> { blocks: Map, rects: Array, types: Map }
    this.cantPickUp = new Map(); // playerId -> Set<itemName>
    this.walkThroughRects = new Map(); // playerId -> Array<{ min, max, type }>
    this.walkThroughTypes = new Map(); // playerId -> Map<blockName, type>

    // Other-entity settings
    this.otherEntitySettings = new Map(); // `${viewerId}->${targetId}` -> Map<setting, val>
    this.targetForEveryoneRules = new Map(); // targetId -> Map<setting, val> (includeNewJoiners)
    this.everyoneForPlayerRules = new Map(); // viewerId -> Map<setting, val> (includeNewJoiners)

    // Shops & Currencies
    this.shopCategories = new Map(); // categoryKey -> config
    this.playerShopCategories = new Map(); // `${pid}:${cat}` -> config
    this.shopItems = new Map(); // `${cat}:${itemKey}` -> config
    this.playerShopItems = new Map(); // `${pid}:${cat}:${itemKey}` -> config
    this.currencies = new Map(); // currencyKey -> config
    this.playerCurrencies = new Map(); // `${pid}:${currencyKey}` -> number

    // Matchmaking queue & Analytics
    this.matchmakingQueue = new Map(); // playerId -> { target, variation, queuedAt }
    this.analyticsEvents = [];
    this.analyticsPositions = [];

    // Persistent DBs
    this.lobbyDb = new Map();
    this.playerDb = new Map(); // playerDbId -> Map<key, value>

    // Callbacks (plugin chain runs before user handler; user return wins if !== undefined!)
    this.pluginCallbacks = new Map(); // cbName -> Array<fn>
    this.userCallbacks = new Map(); // cbName -> fn
    this.callbackFallbacks = new Map(); // cbName -> value

    // Persistent Code Block global state (`var` & `globalThis` linger across clicks like real Bloxd!)
    this.codeBlockContext = null;
    this.worldCodeContext = null;
    this.loadedFiles = new Map();
    this.loadedPlugins = new Set();

    // Event Logs, Trace & Diagnostics
    this.logs = [];
    this.chatMessages = [];
    this.killfeed = [];
    this.soundsPlayed = [];
    this.particlesPlayed = [];
    this.uiEvents = [];
    this.warnings = [];
    this.errors = [];
    this.trace = [];
    this.snapshots = new Map();
    this.replayLog = [];
    this.traceEnabled = opts.traceEnabled ?? true;
    this.maxTrace = opts.maxTrace ?? 2000;

    // Register initial schematics if passed
    if (Array.isArray(opts.schematics)) {
      for (const sc of opts.schematics.slice(0, LIMITS.maxProjectSchematics)) {
        this.registerSchematic(sc.name, sc.dims || [16, 16, 16], sc.blocks || {}, sc.blockData || {});
      }
    }

    // Build complete rawApi & validating Proxy
    this.rawApi = this._buildRawApi();
    this.api = this._buildApiProxy();

    // Spawn initial players (default 1 player "p1" unless explicitly empty array!)
    const initPlayers = opts.players !== undefined
      ? opts.players
      : [{ id: 'p1', name: 'Player1', pos: [0, 0, 0], facing: [0, 0, 1] }];
    for (const p of initPlayers) {
      this.addPlayer(p, false); // before world code loads
    }
  }

  _genId(prefix = 'e') {
    return `${prefix}_${this._nextEntityNum++}`;
  }

  _recordWarning(msg, source = 'api') {
    const entry = { tick: this.tickCount, timeMs: this.timeMs, source, message: msg };
    this.warnings.push(entry);
    return entry;
  }

  _recordError(msg, source = 'api') {
    const entry = { tick: this.tickCount, timeMs: this.timeMs, source, message: msg };
    this.errors.push(entry);
    return entry;
  }

  _recordLog(args, source = 'log') {
    const formatted = args.map((a) => {
      if (typeof a === 'string') return a;
      try { return JSON.stringify(a); } catch { return String(a); }
    }).join(' ');
    this.logs.push({ tick: this.tickCount, timeMs: this.timeMs, source, text: formatted });
  }

  _recordTrace(method, args, result, error = null) {
    if (!this.traceEnabled) return;
    if (this.trace.length >= this.maxTrace) this.trace.shift();
    this.trace.push({
      tick: this.tickCount,
      method,
      args: safePreview(args),
      ...(error ? { error } : { result: safePreview(result) }),
    });
  }

  _capPhysicsDim(width, height, contextLabel) {
    let w = width;
    let h = height;
    let capped = false;
    if (typeof w === 'number' && w > LIMITS.maxPhysicsBodyWidth) {
      w = LIMITS.maxPhysicsBodyWidth;
      capped = true;
    }
    if (typeof h === 'number' && h > LIMITS.maxPhysicsBodyHeight) {
      h = LIMITS.maxPhysicsBodyHeight;
      capped = true;
    }
    if (capped && !this._physicsCapWarned) {
      this._physicsCapWarned = true;
      this._recordWarning(
        `${contextLabel}: physics body capped to max ${LIMITS.maxPhysicsBodyWidth}w × ${LIMITS.maxPhysicsBodyHeight}h (Bloxd 15 Nov 2026 limit).`,
        'physics',
      );
    }
    return [w, h];
  }

  registerSchematic(name, dims = [16, 16, 16], blocks = {}, blockData = {}) {
    if (!this.schematics.has(name) && this.schematics.size >= LIMITS.maxProjectSchematics) {
      this._recordWarning(`Project supports at most ${LIMITS.maxProjectSchematics} schematics (cannot add "${name}").`, 'schematic');
      return false;
    }
    this.schematics.set(name, {
      name,
      dims: [dims[0] | 0, dims[1] | 0, dims[2] | 0],
      blocks: clone(blocks),
      blockData: clone(blockData),
    });
    return true;
  }

  // ---- Block helpers ----
  _baseBlockAt(x, y, z) {
    if (this.terrain === 'void') return 'Air';
    const iy = Math.floor(y);
    if (iy === -1) return 'Grass Block';
    if (iy >= -4 && iy <= -2) return 'Dirt';
    if (iy < -4 && iy >= -64) return 'Stone';
    return 'Air';
  }

  getBlockAt(x, y, z) {
    const k = key3(x, y, z);
    if (this.blocks.has(k)) return this.blocks.get(k);
    return this._baseBlockAt(x, y, z);
  }

  setBlockAt(x, y, z, blockName) {
    const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
    const k = `${ix},${iy},${iz}`;
    const prev = this.getBlockAt(ix, iy, iz);
    if (blockName === this._baseBlockAt(ix, iy, iz)) this.blocks.delete(k);
    else this.blocks.set(k, String(blockName));
    // Ensure containing chunk is marked loaded
    const cs = LIMITS.chunkSize;
    this.loadedChunks.add(`${Math.floor(ix / cs)},${Math.floor(iy / cs)},${Math.floor(iz / cs)}`);
    return prev;
  }

  _canPlayerChangeBlock(playerId, x, y, z, blockName) {
    const p = this.players.get(playerId);
    if (!p) return false;
    const perms = this.canChangePerms.get(playerId);
    const k = key3(x, y, z);
    if (perms) {
      if (perms.blocks.has(k)) return perms.blocks.get(k);
      for (let i = perms.rects.length - 1; i >= 0; i--) {
        const r = perms.rects[i];
        if (x >= r.min[0] && x <= r.max[0] && y >= r.min[1] && y <= r.max[1] && z >= r.min[2] && z <= r.max[2]) {
          return r.allow;
        }
      }
      if (blockName && perms.types.has(blockName)) return perms.types.get(blockName);
    }
    return p.clientOptions.canChange !== false;
  }

  // ---- Player lifecycle ----
  addPlayer(opts = {}, fireJoinCallback = true) {
    const id = opts.id || this._genId('p');
    const name = opts.name || `Player_${id}`;
    const dbId = opts.dbId || `db_${id}`;
    const pos = Array.isArray(opts.pos) ? opts.pos.slice(0, 3).map(Number) : [0, 0, 0];
    const facing = norm3(Array.isArray(opts.facing) ? opts.facing.slice(0, 3).map(Number) : [0, 0, 1]);
    const clientOptions = buildClientOptionDefaults();
    if (opts.clientOptions) Object.assign(clientOptions, clone(opts.clientOptions));

    const player = {
      id,
      type: 'Player',
      name,
      dbId,
      pos,
      vel: [0, 0, 0],
      rot: [0, Math.atan2(facing[0], facing[2]), 0],
      heading: Math.atan2(facing[0], facing[2]),
      facing,
      cameraZoom: 1,
      health: opts.health ?? clientOptions.initialHealth ?? 100,
      shield: opts.shield ?? clientOptions.initialShield ?? 0,
      alive: true,
      gamemode: opts.gamemode || 'survival',
      pose: 'standing',
      crouching: false,
      mobile: !!opts.mobile,
      loggedIn: opts.loggedIn ?? true,
      customTexturePack: !!opts.customTexturePack,
      party: opts.party || null,
      inGame: true,
      scale: 1,
      physicsScale: 1,
      meshNodeScales: {},
      skins: {},
      cosmetics: opts.cosmetics || {},
      opacity: 1,
      killstreak: 0,
      totalAura: 0,
      auraLevel: 0,
      preventNextFallDamage: false,
      inVehicleId: null,
      vehicleSeatIdx: -1,
      openChestPos: null,
      selectedSlot: 0,
      inventory: new Array(LIMITS.inventorySlots).fill(null),
      effects: new Map(), // name -> { level, endTimeMs, icon }
      activeQtes: new Map(), // qteId -> record
      uiRequests: new Map(), // reqId -> record
      middleBar: null,
      directionArrow: null,
      followingEntities: new Map(), // eId -> { offset, followsPlayerRotation }
      nodeAttachments: new Map(), // node -> attachment
      animations: [],
      standingOnBlocks: new Set(),
      physicsState: {
        isOnGround: isBlockSolid(this.getBlockAt(pos[0], Math.floor(pos[1] - 0.05), pos[2])),
        isInWater: this.getBlockAt(pos[0], pos[1], pos[2]) === 'Water',
        tier: 'normal',
        mass: 1,
        friction: 1,
        gravity: 1,
        collisionBoxOffset: [0, 0, 0],
      },
      clientOptions,
    };

    this.entities.set(id, player);
    this.players.set(id, player);
    this.dbIdToPlayerId.set(dbId, id);
    if (!this.moonstoneChests.has(dbId)) {
      this.moonstoneChests.set(dbId, new Array(LIMITS.chestSlots).fill(null));
    }

    // Apply saved includeNewJoiners entity-setting rules
    for (const [targetId, map] of this.targetForEveryoneRules.entries()) {
      const pair = this._getOtherSettingMap(id, targetId);
      for (const [k, v] of map.entries()) pair.set(k, v);
    }
    for (const [viewerId, map] of this.everyoneForPlayerRules.entries()) {
      if (viewerId === id) continue;
      const pair = this._getOtherSettingMap(viewerId, id);
      for (const [k, v] of map.entries()) pair.set(k, v);
    }

    if (fireJoinCallback) {
      this.fireCallback('onPlayerJoin', [id, !!opts.fromReset]);
    }
    return player;
  }

  removePlayer(playerId, serverIsShuttingDown = false) {
    const p = this.players.get(playerId);
    if (!p) return false;
    this.fireCallback('onPlayerLeave', [playerId, serverIsShuttingDown]);
    if (p.inVehicleId) this._detachPlayerFromVehicle(p);
    p.inGame = false;
    this.players.delete(playerId);
    this.entities.delete(playerId);
    this.dbIdToPlayerId.delete(p.dbId);
    this.matchmakingQueue.delete(playerId);
    this.fireCallback('onEntityDeleted', [playerId]);
    return true;
  }

  _getOtherSettingMap(viewerId, targetId) {
    const k = `${viewerId}->${targetId}`;
    let m = this.otherEntitySettings.get(k);
    if (!m) { m = new Map(); this.otherEntitySettings.set(k, m); }
    return m;
  }

  _getChestSlots(x, y, z) {
    const k = key3(x, y, z);
    let arr = this.standardChests.get(k);
    if (!arr) { arr = new Array(LIMITS.chestSlots).fill(null); this.standardChests.set(k, arr); }
    return arr;
  }

  _detachPlayerFromVehicle(player) {
    const v = this.vehicles.get(player.inVehicleId);
    const prevId = player.inVehicleId;
    if (v && player.vehicleSeatIdx >= 0 && v.seats[player.vehicleSeatIdx] === player.id) {
      v.seats[player.vehicleSeatIdx] = null;
    }
    player.inVehicleId = null;
    player.vehicleSeatIdx = -1;
    player.pose = 'standing';
    if (prevId) this.fireCallback('onPlayerExitedVehicle', [player.id, prevId]);
  }

  // ---- Mesh caps & per-player 100/kind visibility ----
  countNonPhysicsMeshes() {
    let n = this.audioEntities.size;
    for (const m of this.meshes.values()) if (!m.doPhysics) n++;
    return n;
  }

  countPhysicsMeshes() {
    let n = this.throwables.size;
    for (const m of this.meshes.values()) if (m.doPhysics) n++;
    return n;
  }

  getMeshVisibilityReport(playerId = null) {
    const refPos = playerId && this.players.has(playerId)
      ? this.players.get(playerId).pos
      : [0, 0, 0];
    const byKind = new Map();
    for (const m of this.meshes.values()) {
      const kind = m.meshType === 'BloxdBlock' ? `BloxdBlock:${m.opts.blockName || 'Stone'}` : m.meshType;
      if (!byKind.has(kind)) byKind.set(kind, []);
      byKind.get(kind).push({ id: m.id, dist: dist3(refPos, m.pos) });
    }
    const kinds = {};
    let totalCulled = 0;
    for (const [kind, list] of byKind.entries()) {
      list.sort((a, b) => a.dist - b.dist);
      const culled = Math.max(0, list.length - LIMITS.maxVisibleMeshesPerKindPerPlayer);
      totalCulled += culled;
      kinds[kind] = {
        total: list.length,
        visible: list.length - culled,
        culled,
        limit: LIMITS.maxVisibleMeshesPerKindPerPlayer,
        ...(culled > 0 ? { culledIds: list.slice(LIMITS.maxVisibleMeshesPerKindPerPlayer).map((x) => x.id) } : {}),
      };
    }
    return {
      nonPhysicsUsed: this.countNonPhysicsMeshes(),
      nonPhysicsLimit: LIMITS.maxNonPhysicsMeshesAndAudio,
      physicsUsed: this.countPhysicsMeshes(),
      physicsLimit: LIMITS.maxPhysicsMeshesAndThrowables,
      totalMeshes: this.meshes.size,
      totalAudio: this.audioEntities.size,
      totalThrowables: this.throwables.size,
      totalCulledForPlayer: totalCulled,
      byKind: kinds,
    };
  }

  // ---- Callback Dispatcher (plugins first, user handler second, fallback on throw!) ----
  registerPluginCallback(name, fn) {
    if (typeof fn !== 'function') return;
    const arr = this.pluginCallbacks.get(name) || [];
    arr.push(fn);
    this.pluginCallbacks.set(name, arr);
  }

  setUserCallback(name, fn) {
    if (typeof fn === 'function') this.userCallbacks.set(name, fn);
    else this.userCallbacks.delete(name);
  }

  clearCallbacks() {
    this.pluginCallbacks.clear();
    this.userCallbacks.clear();
  }

  fireCallback(name, args = []) {
    const plugFns = this.pluginCallbacks.get(name) || [];
    const userFn = this.userCallbacks.get(name);
    if (!plugFns.length && !userFn) return undefined;

    let result = undefined;
    for (const fn of plugFns) {
      try {
        const r = fn(...args);
        if (r !== undefined) result = r;
      } catch (err) {
        this._recordError(`Plugin callback ${name} threw: ${err?.message || err}`, `callback:${name}`);
      }
    }
    if (userFn) {
      try {
        const r = userFn(...args);
        if (r !== undefined) result = r; // user return overrides plugin return
      } catch (err) {
        this._recordError(`Callback ${name} threw: ${err?.stack?.split('\n')[0] || err?.message || err}`, `callback:${name}`);
        if (this.callbackFallbacks.has(name)) {
          return this.callbackFallbacks.get(name);
        }
      }
    }
    return result;
  }

  // ---- Physics & Time stepping ----
  stepTick(ms = this.tickMs) {
    const dt = ms / 1000;
    this.tickCount++;
    this.timeMs += ms;
    this.elapsedMs += ms;

    // 1. Update players (velocity, gravity, landing, standing-on blocks, potion effects, QTE drain)
    for (const p of this.players.values()) {
      if (!p.alive || p.inVehicleId) continue;

      const blockAtFeet = this.getBlockAt(p.pos[0], p.pos[1], p.pos[2]);
      const blockAtHead = this.getBlockAt(p.pos[0], p.pos[1] + 1.0, p.pos[2]);
      const baseFeet = String(blockAtFeet || 'Air').split('|')[0];
      const baseHead = String(blockAtHead || 'Air').split('|')[0];
      const inWater = /water/i.test(baseFeet) || /water/i.test(baseHead);
      const inLava = /lava/i.test(baseFeet) || /lava/i.test(baseHead);
      const onLadder = /\b(ladder|vine|vines)\b/i.test(baseFeet) || /\b(ladder|vine|vines)\b/i.test(baseHead);

      p.physicsState.isInWater = inWater;
      p.physicsState.isInLava = inLava;
      p.physicsState.isOnLadder = onLadder;

      const grav = -28 * (p.clientOptions.gravityMultiplier ?? 1) * (p.physicsState.gravity ?? 1);
      const wasOnGround = p.physicsState.isOnGround;
      const prevVy = p.vel[1];

      if (onLadder) {
        // Ladder / vine climbing cancels gravity and gently clamps vertical velocity
        p.vel[1] *= Math.pow(0.12, dt);
        if (Math.abs(p.vel[1]) < 0.05) p.vel[1] = 0;
        p.vel[0] *= Math.pow(0.2, dt);
        p.vel[2] *= Math.pow(0.2, dt);
      } else if (inWater) {
        // Water buoyancy & swim drag (soft sink at surface, buoyant push upward when submerged)
        const buoyancy = /water/i.test(baseHead) ? 6.5 : -2.2;
        p.vel[1] += buoyancy * dt;
        p.vel[0] *= Math.pow(0.18, dt);
        p.vel[1] *= Math.pow(0.22, dt);
        p.vel[2] *= Math.pow(0.18, dt);
        p.vel[1] = Math.max(-4.5, Math.min(4.5, p.vel[1]));
      } else if (inLava) {
        // Heavy viscous drag in lava
        p.vel[1] += grav * 0.25 * dt;
        p.vel[0] *= Math.pow(0.08, dt);
        p.vel[1] *= Math.pow(0.12, dt);
        p.vel[2] *= Math.pow(0.08, dt);
      } else if (!wasOnGround || p.vel[1] > 0) {
        p.vel[1] += grav * dt;
      }

      const nextX = p.pos[0] + p.vel[0] * dt;
      const nextZ = p.pos[2] + p.vel[2] * dt;
      // Slab / stair automatic 0.5-block step-up when moving horizontally
      const aheadBlock = this.getBlockAt(nextX, Math.floor(p.pos[1]), nextZ);
      const isStepBlock = (bn) => /\b(slab|stairs?|half)\b/i.test(String(bn || '').split('|')[0]) && !/\|top\b/i.test(String(bn || ''));
      if (isStepBlock(aheadBlock) && (Math.abs(p.vel[0]) > 0.1 || Math.abs(p.vel[2]) > 0.1)) {
        const targetStepY = Math.floor(p.pos[1]) + 0.5;
        if (p.pos[1] < targetStepY && targetStepY - p.pos[1] <= 0.6) {
          p.pos[1] = targetStepY;
        }
      }

      p.pos[0] = nextX;
      p.pos[1] += p.vel[1] * dt;
      p.pos[2] = nextZ;

      // Ground check at foot block (slabs have 0.5 surface height unless |meta|top)
      const footY = Math.floor(p.pos[1] - 0.001);
      const underBlock = this.getBlockAt(p.pos[0], footY, p.pos[2]);
      const footBlockNow = this.getBlockAt(p.pos[0], Math.floor(p.pos[1]), p.pos[2]);
      const slabSurface = isStepBlock(footBlockNow) ? Math.floor(p.pos[1]) + 0.5 : (isStepBlock(underBlock) ? footY + 0.5 : footY + 1);
      const standingSolid = isStepBlock(footBlockNow) || (isBlockSolid(underBlock) && !/water|lava/i.test(String(underBlock || '')));

      if (standingSolid && p.vel[1] <= 0 && p.pos[1] <= slabSurface) {
        p.pos[1] = slabSurface;
        p.vel[1] = 0;
        p.physicsState.isOnGround = true;
        // Horizontal ground damping
        p.vel[0] *= Math.pow(0.05, dt);
        p.vel[2] *= Math.pow(0.05, dt);
        if (Math.abs(p.vel[0]) < 1e-4) p.vel[0] = 0;
        if (Math.abs(p.vel[2]) < 1e-4) p.vel[2] = 0;

        // Fall damage when landing hard from velocity < -14 (negated by water or ladder!)
        if (!wasOnGround && !inWater && !onLadder && prevVy < -14) {
          if (p.preventNextFallDamage) {
            p.preventNextFallDamage = false;
          } else if (p.gamemode === 'survival' && p.clientOptions.canTakeFallDamage !== false) {
            const dmg = Math.round((Math.abs(prevVy) - 13) * 3);
            if (dmg > 0) {
              this._applyDamageInternal({
                eId: p.id,
                hitEId: p.id,
                attemptedDmgAmt: dmg,
                withItem: '',
                damageCause: 'Fall',
                isTrueDamage: false,
              });
            }
          }
        }
      } else {
        p.physicsState.isOnGround = false;
      }

      // Periodic lava tick damage (every 10 ticks = 500ms at 20 TPS)
      if (inLava && p.gamemode === 'survival' && p.alive && (this.tickCount - (p._lastLavaTick ?? -100)) >= 10) {
        p._lastLavaTick = this.tickCount;
        this._applyDamageInternal({
          eId: p.id,
          hitEId: p.id,
          attemptedDmgAmt: 12,
          withItem: 'Lava',
          damageCause: 'Lava',
          isTrueDamage: false,
        });
      }

      p.physicsState.isInWater = /water/i.test(String(this.getBlockAt(p.pos[0], p.pos[1], p.pos[2]) || ''));

      // Standing-on block callbacks
      const curStand = new Set();
      if (p.physicsState.isOnGround) {
        const coords = this.rawApi.getBlockCoordinatesPlayerStandingOn(p.id);
        for (const [bx, by, bz] of coords) {
          const bk = `${bx},${by},${bz}`;
          curStand.add(bk);
          const bname = this.getBlockAt(bx, by, bz);
          if (!p.standingOnBlocks.has(bk)) {
            this.fireCallback('onBlockStandStart', [p.id, bx, by, bz, bname]);
          }
          this.fireCallback('onBlockStand', [p.id, bx, by, bz, bname]);
        }
      }
      for (const old of p.standingOnBlocks) {
        if (!curStand.has(old)) {
          const [bx, by, bz] = old.split(',').map(Number);
          this.fireCallback('onBlockStandStop', [p.id, bx, by, bz, this.getBlockAt(bx, by, bz)]);
        }
      }
      p.standingOnBlocks = curStand;

      // Expire potion effects
      for (const [effName, eff] of [...p.effects.entries()]) {
        if (eff.endTimeMs !== null && this.timeMs >= eff.endTimeMs) {
          p.effects.delete(effName);
        }
      }

      // Tick progressBar QTE drain
      for (const [qId, q] of [...p.activeQtes.entries()]) {
        if (q.params?.type === 'progressBar') {
          const drain = q.params.parameters?.progressDecreasePerTick ?? 0.075;
          q.progress = Math.max(0, q.progress - drain);
          if (q.progress <= 0 && q.params.parameters?.canFail) {
            p.activeQtes.delete(qId);
            this.fireCallback('onPlayerFinishQTE', [p.id, qId, false]);
          }
        }
      }
    }

    // 2. Step throwables (parabolic gravity + block collision + entity hit & AoE explosion!)
    for (const [tId, th] of [...this.throwables.entries()]) {
      th.vel[1] += -18 * dt;
      th.pos[0] += th.vel[0] * dt;
      th.pos[1] += th.vel[1] * dt;
      th.pos[2] += th.vel[2] * dt;
      const isExplosive = /fireball|tnt|bomb|grenade/i.test(th.name || '');

      // Check player / mob direct hit
      let hitTarget = null;
      for (const e of this.entities.values()) {
        if ((e.type !== 'Player' && e.type !== 'Mob') || !e.alive) continue;
        if (e.id === th.throwerId && (this.tickCount - (th.spawnTick || 0)) < 4) continue;
        const d = Math.hypot(e.pos[0] - th.pos[0], (e.pos[1] + 0.9) - th.pos[1], e.pos[2] - th.pos[2]);
        if (d <= 0.95) { hitTarget = e; break; }
      }

      const b = this.getBlockAt(th.pos[0], th.pos[1], th.pos[2]);
      if (hitTarget || isBlockSolid(b)) {
        if (hitTarget) {
          const baseDmg = th.customDamage !== undefined
            ? th.customDamage
            : /arrow/i.test(th.name || '') ? 18 : isExplosive ? 28 : /snowball|egg|pebble/i.test(th.name || '') ? 2 : 10;
          this._applyDamageInternal({
            eId: th.throwerId,
            hitEId: hitTarget.id,
            attemptedDmgAmt: baseDmg,
            withItem: th.name || '',
            attackDir: th.vel,
            damageCause: isExplosive ? 'Explosion' : 'Projectile',
          });
        } else {
          this.fireCallback('onPlayerThrowableHitTerrain', [th.throwerId, th.name, tId]);
        }
        if (isExplosive) {
          const radius = 4.0;
          for (const e of this.entities.values()) {
            if ((e.type !== 'Player' && e.type !== 'Mob') || !e.alive || e.id === hitTarget?.id) continue;
            const d = dist3(e.pos, th.pos);
            if (d <= radius) {
              const falloff = Math.max(0.2, 1 - d / radius);
              this._applyDamageInternal({
                eId: th.throwerId,
                hitEId: e.id,
                attemptedDmgAmt: Math.round(24 * falloff),
                withItem: th.name || '',
                attackDir: [e.pos[0] - th.pos[0], 0.4, e.pos[2] - th.pos[2]],
                damageCause: 'Explosion',
              });
            }
          }
        }
        this.throwables.delete(tId);
        this.entities.delete(tId);
        this.fireCallback('onEntityDeleted', [tId]);
      }
    }

    // 2b. Step Mob AI (idle / wander / follow / chase / aggro / flee, respecting hold: true)
    for (const m of this.mobs.values()) {
      if (!m.alive) continue;
      // Simple gravity grounding for mobs
      const belowMob = this.getBlockAt(m.pos[0], m.pos[1] - 0.05, m.pos[2]);
      if (!isBlockSolid(belowMob)) {
        m.vel[1] += -24 * dt;
        m.pos[1] += m.vel[1] * dt;
        const groundY = Math.floor(m.pos[1]);
        if (isBlockSolid(this.getBlockAt(m.pos[0], groundY, m.pos[2]))) {
          m.pos[1] = groundY + 1;
          m.vel[1] = 0;
        }
      } else {
        m.vel[1] = 0;
      }

      const ai = m.aiState;
      const stateName = typeof ai === 'string' ? ai : (ai?.state || 'idle');
      const speed = Number(m.settings.get('walkingSpeed') ?? m.settings.get('runningSpeed') ?? 3.2);
      const aggroRad = Number(m.settings.get('hostilityRadius') ?? 10);
      const isHostile = /zombie|draugr|skeleton|knight|golem|wolf|bear|gorilla|cave/i.test(m.mobType || '')
        || m.settings.get('attackDamage') > 0;

      // Nearest alive survival player
      let nearest = null, nearestD = Infinity;
      for (const p of this.players.values()) {
        if (!p.alive || p.gamemode === 'creative' || p.gamemode === 'spectator') continue;
        const d = dist3(m.pos, p.pos);
        if (d < nearestD) { nearestD = d; nearest = p; }
      }

      if (stateName === 'idle' && ai?.hold) continue;
      if ((stateName === 'chase' || stateName === 'follow' || stateName === 'attack' || (isHostile && stateName === 'idle' && !ai?.hold && nearest && nearestD <= aggroRad)) && nearest) {
        const dx = nearest.pos[0] - m.pos[0];
        const dz = nearest.pos[2] - m.pos[2];
        const len = Math.hypot(dx, dz);
        if (len > 1.35) {
          const step = Math.min(len - 1.2, speed * dt);
          m.pos[0] += (dx / len) * step;
          m.pos[2] += (dz / len) * step;
          m.heading = Math.atan2(dx, dz);
        } else if (isHostile && stateName !== 'follow') {
          const cdMs = Number(m.settings.get('attackInterval') ?? 1000);
          if (this.timeMs - (m._lastAttackMs || 0) >= cdMs) {
            m._lastAttackMs = this.timeMs;
            const dmg = Number(m.settings.get('attackDamage') ?? 12);
            this._applyDamageInternal({
              eId: m.id,
              hitEId: nearest.id,
              attemptedDmgAmt: dmg,
              withItem: '',
              attackDir: [dx, 0.25, dz],
              damageCause: 'Melee',
            });
          }
        }
      } else if (stateName === 'flee' && nearest && nearestD < 14) {
        const dx = m.pos[0] - nearest.pos[0];
        const dz = m.pos[2] - nearest.pos[2];
        const len = Math.hypot(dx, dz) || 1;
        m.pos[0] += (dx / len) * speed * 1.2 * dt;
        m.pos[2] += (dz / len) * speed * 1.2 * dt;
        m.heading = Math.atan2(dx, dz);
      } else if (stateName === 'wander') {
        const ang = (m.heading || 0) + Math.sin(this.tickCount * 0.08 + m.pos[0]) * 0.06;
        m.heading = ang;
        m.pos[0] += Math.sin(ang) * speed * 0.35 * dt;
        m.pos[2] += Math.cos(ang) * speed * 0.35 * dt;
      }
    }

    // 2c. Step Vehicle physics (+ {BlockName}CanAutoStep 1-block climb + seated rider sync!)
    for (const v of this.vehicles.values()) {
      const vx = v.vel?.[0] || 0, vy = v.vel?.[1] || 0, vz = v.vel?.[2] || 0;
      if (Math.abs(vx) > 0.01 || Math.abs(vz) > 0.01) {
        const nx = v.pos[0] + vx * dt;
        const nz = v.pos[2] + vz * dt;
        const frontBlock = this.getBlockAt(nx, v.pos[1], nz);
        if (isBlockSolid(frontBlock)) {
          const rootName = frontBlock.split('|')[0];
          const canStep = v.settings.get(`${rootName}CanAutoStep`) === true
            || v.settings.get('canAutoStep') === true;
          const aboveClear = !isBlockSolid(this.getBlockAt(nx, v.pos[1] + 1, nz));
          if (canStep && aboveClear) {
            v.pos[0] = nx; v.pos[1] += 1; v.pos[2] = nz;
          } else {
            v.vel[0] = 0; v.vel[2] = 0;
          }
        } else {
          v.pos[0] = nx; v.pos[2] = nz;
        }
        v.vel[0] *= 0.92;
        v.vel[2] *= 0.92;
      }
      const belowV = this.getBlockAt(v.pos[0], v.pos[1] - 0.05, v.pos[2]);
      if (!isBlockSolid(belowV)) {
        v.vel[1] = vy - 24 * dt;
        v.pos[1] += v.vel[1] * dt;
        const gy = Math.floor(v.pos[1]);
        if (isBlockSolid(this.getBlockAt(v.pos[0], gy, v.pos[2]))) {
          v.pos[1] = gy + 1; v.vel[1] = 0;
        }
      } else {
        v.vel[1] = 0;
      }
      // Keep seated players aligned with vehicle
      for (const riderId of v.seats || []) {
        if (!riderId) continue;
        const rp = this.players.get(riderId);
        if (rp) { rp.pos[0] = v.pos[0]; rp.pos[1] = v.pos[1] + 0.5; rp.pos[2] = v.pos[2]; }
      }
    }

    // 3. Fire plugin + user tick(ms) callback!
    return this.fireCallback('tick', [ms]);
  }

  // ---- Accurate Bloxd weapon / armor / enchantment damage calculator ----
  computeWeaponDamage(attackerId, victimId, itemName = '') {
    const TABLE = {
      'Wood Sword': 16, 'Stone Sword': 21, 'Iron Sword': 26, 'Gold Sword': 24,
      'Diamond Sword': 32, 'Moonstone Sword': 38, 'Knight Sword': 34,
      'Wood Axe': 14, 'Stone Axe': 18, 'Iron Axe': 22, 'Gold Axe': 20,
      'Diamond Axe': 27, 'Moonstone Axe': 32,
      'Wood Pickaxe': 10, 'Stone Pickaxe': 13, 'Iron Pickaxe': 16, 'Diamond Pickaxe': 20,
      'Stick': 6, '': 8,
    };
    let dmg = TABLE[itemName] ?? (/sword/i.test(itemName) ? 24 : /axe/i.test(itemName) ? 20 : 10);
    // Sharpness enchantment bonus from held item
    const atk = this.players.get(attackerId);
    const held = atk?.inventory?.[atk.selectedSlot];
    const ench = held?.attributes?.enchantments;
    if (ench && typeof ench === 'object') {
      const sharp = Number(ench.Damage ?? ench.Sharpness ?? ench.damage ?? 0);
      if (sharp > 0) dmg += sharp * 3;
    }
    // Armor & Protection reduction on victim (slots 42..45 or any equipped armor named items in slots 36..45)
    const vic = this.players.get(victimId);
    if (vic) {
      let armorPts = 0;
      let protPts = 0;
      for (let i = 36; i < Math.min(46, vic.inventory.length); i++) {
        const it = vic.inventory[i];
        if (!it?.name) continue;
        if (/Helmet|Chestplate|Gauntlets|Leggings|Boots/i.test(it.name)) {
          if (/Moonstone/i.test(it.name)) armorPts += 0.14;
          else if (/Diamond/i.test(it.name)) armorPts += 0.12;
          else if (/Iron/i.test(it.name)) armorPts += 0.09;
          else if (/Gold/i.test(it.name)) armorPts += 0.08;
          else if (/Wood|Leather/i.test(it.name)) armorPts += 0.05;
          const ve = it.attributes?.enchantments;
          if (ve) protPts += Number(ve.Protection ?? ve.protection ?? 0) * 0.025;
        }
      }
      const mult = Math.max(0.2, 1 - Math.min(0.8, armorPts + protPts));
      dmg = Math.max(1, Math.round(dmg * mult));
    }
    return dmg;
  }

  // ---- Serializable World Snapshots (checkpoint / restore) ----
  /** Toggle |meta|open state on a door, trapdoor, or fence gate block. */
  toggleBlockOpenState(x, y, z) {
    const bx = Math.floor(x), by = Math.floor(y), bz = Math.floor(z);
    const cur = this.getBlockAt(bx, by, bz);
    if (!cur || !/\b(door|trapdoor|gate)\b/i.test(cur.split('|')[0])) return null;
    const parts = cur.split('|');
    const base = parts[0];
    const hasMeta = parts[1] === 'meta';
    const tags = hasMeta ? parts.slice(2) : [];
    const openIdx = tags.indexOf('open');
    let isOpen;
    if (openIdx >= 0) {
      tags.splice(openIdx, 1);
      isOpen = false;
    } else {
      tags.push('open');
      isOpen = true;
    }
    const next = tags.length ? `${base}|meta|${tags.join('|')}` : base;
    this.setBlockAt(bx, by, bz, next);
    return { pos: [bx, by, bz], before: cur, after: next, isOpen };
  }

  exportSnapshot(label = 'checkpoint') {
    const serMap = (m) => [...m.entries()].map(([k, v]) => [k, clone(v)]);
    const serNestedMap = (m) => [...m.entries()].map(([k, sub]) => [k, [...sub.entries()].map(([sk, sv]) => [sk, clone(sv)])]);
    const serPlayers = [...this.players.entries()].map(([k, p]) => [k, {
      ...clone({ ...p, effects: undefined, standingOnBlocks: undefined, activeQtes: undefined, uiRequests: undefined }),
      effects: serMap(p.effects),
      standingOnBlocks: [...p.standingOnBlocks],
      activeQtes: serMap(p.activeQtes),
      uiRequests: serMap(p.uiRequests),
    }]);
    const serMobs = [...this.mobs.entries()].map(([k, m]) => [k, {
      ...clone({ ...m, settings: undefined, effects: undefined }),
      settings: serMap(m.settings),
      effects: m.effects ? serMap(m.effects) : [],
    }]);
    const serVehicles = [...this.vehicles.entries()].map(([k, v]) => [k, {
      ...clone({ ...v, settings: undefined }),
      settings: serMap(v.settings),
    }]);
    return {
      version: 1,
      label,
      worldName: this.name,
      terrain: this.terrain,
      tickCount: this.tickCount,
      elapsedMs: this.elapsedMs,
      timeMs: this.timeMs,
      nextId: this.nextId,
      blocks: serMap(this.blocks),
      blockData: serMap(this.blockData),
      loadedChunks: [...this.loadedChunks],
      players: serPlayers,
      mobs: serMobs,
      vehicles: serVehicles,
      meshes: serMap(this.meshes),
      itemDrops: serMap(this.itemDrops),
      throwables: serMap(this.throwables),
      audioEntities: serMap(this.audioEntities),
      standardChests: serMap(this.standardChests),
      moonstoneChests: serMap(this.moonstoneChests),
      currencies: serMap(this.currencies),
      playerCurrencies: serMap(this.playerCurrencies),
      lobbyDb: serMap(this.lobbyDb),
      playerDb: serNestedMap(this.playerDb),
      otherEntitySettings: serNestedMap(this.otherEntitySettings),
      shopCategories: serMap(this.shopCategories),
      shopItems: serMap(this.shopItems),
      chatMessages: clone(this.chatMessages),
      logs: clone(this.logs),
      killfeed: clone(this.killfeed),
      soundsPlayed: clone(this.soundsPlayed),
      particlesPlayed: clone(this.particlesPlayed),
    };
  }

  importSnapshot(snap) {
    if (!snap || snap.version !== 1) throw new Error('Invalid snapshot payload.');
    this.tickCount = snap.tickCount;
    this.elapsedMs = snap.elapsedMs;
    this.timeMs = snap.timeMs;
    this.nextId = snap.nextId;
    this.blocks = new Map(clone(snap.blocks));
    this.blockData = new Map(clone(snap.blockData));
    this.loadedChunks = new Set(snap.loadedChunks);
    this.entities.clear();
    this.players.clear();
    for (const [k, raw] of snap.players) {
      const p = {
        ...clone(raw),
        effects: new Map(clone(raw.effects || [])),
        standingOnBlocks: new Set(raw.standingOnBlocks || []),
        activeQtes: new Map(clone(raw.activeQtes || [])),
        uiRequests: new Map(clone(raw.uiRequests || [])),
      };
      this.players.set(k, p);
      this.entities.set(k, p);
    }
    this.mobs.clear();
    for (const [k, raw] of snap.mobs) {
      const m = { ...clone(raw), settings: new Map(clone(raw.settings || [])), effects: new Map(clone(raw.effects || [])) };
      this.mobs.set(k, m);
      this.entities.set(k, m);
    }
    this.vehicles.clear();
    for (const [k, raw] of snap.vehicles) {
      const v = { ...clone(raw), settings: new Map(clone(raw.settings || [])) };
      this.vehicles.set(k, v);
      this.entities.set(k, v);
    }
    this.meshes = new Map(clone(snap.meshes));
    for (const [k, m] of this.meshes) this.entities.set(k, m);
    this.itemDrops = new Map(clone(snap.itemDrops));
    for (const [k, d] of this.itemDrops) this.entities.set(k, d);
    this.throwables = new Map(clone(snap.throwables));
    for (const [k, t] of this.throwables) this.entities.set(k, t);
    this.audioEntities = new Map(clone(snap.audioEntities));
    for (const [k, a] of this.audioEntities) this.entities.set(k, a);
    this.standardChests = new Map(clone(snap.standardChests));
    this.moonstoneChests = new Map(clone(snap.moonstoneChests));
    this.currencies = new Map(clone(snap.currencies));
    this.playerCurrencies = new Map(clone(snap.playerCurrencies));
    this.lobbyDb = new Map(clone(snap.lobbyDb));
    this.playerDb = new Map(snap.playerDb.map(([k, sub]) => [k, new Map(clone(sub))]));
    this.otherEntitySettings = new Map(snap.otherEntitySettings.map(([k, sub]) => [k, new Map(clone(sub))]));
    this.shopCategories = new Map(clone(snap.shopCategories));
    this.shopItems = new Map(clone(snap.shopItems));
    this.chatMessages = clone(snap.chatMessages);
    this.logs = clone(snap.logs);
    this.killfeed = clone(snap.killfeed);
    this.soundsPlayed = clone(snap.soundsPlayed);
    this.particlesPlayed = clone(snap.particlesPlayed);
  }

  // ---- Combat engine ----
  _applyDamageInternal(opts) {
    const attacker = this.entities.get(opts.eId);
    const victim = this.entities.get(opts.hitEId);
    if (!victim || victim.alive === false) return false;
    if (victim.type === 'Player' && victim.gamemode === 'creative') return false;

    const explicitCanAttack = this.otherEntitySettings.get(`${opts.eId}->${opts.hitEId}`)?.get('canAttack');
    const otherCanAttack = opts.ignoreOtherEntitySettingCanAttack || opts.eId === opts.hitEId
      ? true
      : (explicitCanAttack !== undefined ? explicitCanAttack !== false : true);
    if (!otherCanAttack) return false;

    let dmg = Number(opts.attemptedDmgAmt) || 0;
    const withItem = opts.withItem ?? '';
    const bodyPart = opts.bodyPartHit ?? 'TorsoNode';
    const damageInfo = { cause: opts.damageCause ?? null };

    // Fire appropriate damaging callback with exact official Bloxd parameter lists (incl. damagerDbId & 16 Oct 2026 damageInfo)
    let cbRes;
    if (attacker?.type === 'Player' && victim.type === 'Player' && attacker.id !== victim.id) {
      cbRes = this.fireCallback('onPlayerDamagingOtherPlayer', [attacker.id, victim.id, dmg, withItem, bodyPart, attacker.dbId, damageInfo]);
    } else if (attacker?.type === 'Player' && victim.type === 'Mob') {
      cbRes = this.fireCallback('onPlayerDamagingMob', [attacker.id, victim.id, dmg, withItem, attacker.dbId, damageInfo]);
    } else if (attacker?.type === 'Mob' && victim.type === 'Player') {
      cbRes = this.fireCallback('onMobDamagingPlayer', [attacker.id, victim.id, dmg, withItem, damageInfo]);
    } else if (attacker?.type === 'Mob' && victim.type === 'Mob') {
      cbRes = this.fireCallback('onMobDamagingOtherMob', [attacker.id, victim.id, dmg, withItem, damageInfo]);
    }

    if (cbRes === 'preventDamage') return false;
    if (typeof cbRes === 'number' && Number.isFinite(cbRes)) dmg = cbRes;
    if (dmg <= 0) return false;

    // Knockback — exact Bloxd signature: onPlayerReceivingKnockback(attackingId, knockedPlayer, withItem)
    if (Array.isArray(opts.attackDir) && victim.type === 'Player') {
      const hm = opts.horizontalKbMultiplier ?? 1;
      const vm = opts.verticalKbMultiplier ?? 1;
      let kbScale = 1;
      const kbRes = this.fireCallback('onPlayerReceivingKnockback', [opts.eId, victim.id, withItem]);
      if (typeof kbRes === 'number') kbScale = kbRes;
      const dir = norm3(opts.attackDir);
      victim.vel[0] += dir[0] * 6 * hm * kbScale;
      victim.vel[1] += (opts.reduceVerticalKbVelocity === false ? dir[1] * 6 : 4) * vm * kbScale;
      victim.vel[2] += dir[2] * 6 * hm * kbScale;
    }

    // Shield absorption unless true damage
    let remaining = dmg;
    if (!opts.isTrueDamage && typeof victim.shield === 'number' && victim.shield > 0) {
      const absorbed = Math.min(victim.shield, remaining);
      victim.shield -= absorbed;
      remaining -= absorbed;
    }

    const nextHp = victim.health - remaining;
    if (nextHp <= 0) {
      if (victim.type === 'Player') {
        const stop = this.fireCallback('onAttemptKillPlayer', [victim.id, opts.eId, withItem]);
        if (stop === 'preventDeath') {
          victim.health = 1;
          return true;
        }
      }
      victim.health = 0;
      victim.alive = false;
      this._handleDeath(victim, attacker, withItem);
    } else {
      victim.health = nextHp;
    }
    return true;
  }

  _handleDeath(victim, attacker, withItem = '') {
    this.killfeed.push({
      tick: this.tickCount,
      killer: attacker ? { eId: attacker.id, name: attacker.name } : null,
      victim: { eId: victim.id, name: victim.name },
      withItem,
    });
    if (victim.type === 'Player') {
      victim.killstreak = 0;
      let res;
      if (attacker?.type === 'Player') {
        if (attacker.id !== victim.id) attacker.killstreak++;
        res = this.fireCallback('onPlayerKilledOtherPlayer', [attacker.id, victim.id, [0, 0, 0], withItem]);
      } else if (attacker?.type === 'Mob') {
        res = this.fireCallback('onMobKilledPlayer', [attacker.id, victim.id]);
      }
      if (res !== 'keepInventory' && victim.clientOptions.keepInventory !== true) {
        victim.inventory.fill(null);
      }
      if (victim.clientOptions.autoRespawn) {
        this.rawApi.forceRespawn(victim.id);
      }
    } else if (victim.type === 'Mob') {
      if (attacker?.type === 'Player') {
        this.fireCallback('onPlayerKilledMob', [attacker.id, victim.id, withItem]);
      } else if (attacker?.type === 'Mob') {
        this.fireCallback('onMobKilledOtherMob', [attacker.id, victim.id]);
      }
      this.mobs.delete(victim.id);
      this.entities.delete(victim.id);
      if (victim.mobDbId) this.mobDbIds.delete(victim.mobDbId);
      this.fireCallback('onMobDespawned', [victim.id]);
      this.fireCallback('onEntityDeleted', [victim.id]);
    }
  }

  // ---- Raycast (3D voxel stepping DDA) ----
  _raycastBlock(origin, dir, maxDist = 128) {
    const d = norm3(dir);
    let x = Math.floor(origin[0]), y = Math.floor(origin[1]), z = Math.floor(origin[2]);
    const stepX = d[0] >= 0 ? 1 : -1;
    const stepY = d[1] >= 0 ? 1 : -1;
    const stepZ = d[2] >= 0 ? 1 : -1;
    const tDeltaX = d[0] === 0 ? Infinity : Math.abs(1 / d[0]);
    const tDeltaY = d[1] === 0 ? Infinity : Math.abs(1 / d[1]);
    const tDeltaZ = d[2] === 0 ? Infinity : Math.abs(1 / d[2]);
    let tMaxX = d[0] === 0 ? Infinity : ((stepX > 0 ? x + 1 - origin[0] : origin[0] - x) * tDeltaX);
    let tMaxY = d[1] === 0 ? Infinity : ((stepY > 0 ? y + 1 - origin[1] : origin[1] - y) * tDeltaY);
    let tMaxZ = d[2] === 0 ? Infinity : ((stepZ > 0 ? z + 1 - origin[2] : origin[2] - z) * tDeltaZ);
    let normal = [0, 0, 0];
    let t = 0;

    for (let i = 0; i < maxDist * 3; i++) {
      if (t > maxDist) break;
      if (i > 0) {
        const b = this.getBlockAt(x, y, z);
        if (b !== 'Air') {
          return {
            position: [x, y, z],
            normal,
            adjacent: [x + normal[0], y + normal[1], z + normal[2]],
            block: b,
            distance: t,
          };
        }
      }
      if (tMaxX < tMaxY) {
        if (tMaxX < tMaxZ) { x += stepX; t = tMaxX; tMaxX += tDeltaX; normal = [-stepX, 0, 0]; }
        else { z += stepZ; t = tMaxZ; tMaxZ += tDeltaZ; normal = [0, 0, -stepZ]; }
      } else {
        if (tMaxY < tMaxZ) { y += stepY; t = tMaxY; tMaxY += tDeltaY; normal = [0, -stepY, 0]; }
        else { z += stepZ; t = tMaxZ; tMaxZ += tDeltaZ; normal = [0, 0, -stepZ]; }
      }
    }
    return { position: null, normal: null, adjacent: null, block: null, distance: null };
  }

  // ---- Inventory container shared helpers ----
  _giveIntoSlots(slots, maxSearchSlots, itemName, amount = 1, attributes = {}) {
    let rem = Math.max(0, Math.floor(amount ?? 1));
    if (rem === 0) return 0;
    const stackMax = defaultMaxStack(itemName);
    let added = 0;
    // Stack into existing matching slots first
    if (stackMax > 1) {
      for (let i = 0; i < maxSearchSlots && rem > 0; i++) {
        const s = slots[i];
        if (s && s.name === itemName && attrsMatch(s.attributes, attributes) && s.amount < stackMax) {
          const take = Math.min(rem, stackMax - s.amount);
          s.amount += take;
          rem -= take;
          added += take;
        }
      }
    }
    // Fill empty slots
    for (let i = 0; i < maxSearchSlots && rem > 0; i++) {
      if (!slots[i]) {
        const take = Math.min(rem, stackMax);
        slots[i] = makeItem(itemName, take, attributes);
        rem -= take;
        added += take;
      }
    }
    return added;
  }

  _removeFromSlots(slots, itemName, amount = 1) {
    let rem = Math.max(0, Math.floor(amount ?? 1));
    let removed = 0;
    for (let i = 0; i < slots.length && rem > 0; i++) {
      const s = slots[i];
      if (s && s.name === itemName) {
        const take = Math.min(rem, s.amount);
        s.amount -= take;
        rem -= take;
        removed += take;
        if (s.amount <= 0) slots[i] = null;
      }
    }
    return removed;
  }

  _countInSlots(slots, itemName) {
    let total = 0;
    for (const s of slots) if (s && s.name === itemName) total += s.amount;
    return total;
  }

  // ---- All 254 official Bloxd API methods ----
  _buildRawApi() {
    const w = this;
    const unpackXyz = (a, b, c) => (Array.isArray(a) ? [a[0], a[1], a[2]] : [a, b, c]);
    const ensurePerms = (pid) => {
      let pr = w.canChangePerms.get(pid);
      if (!pr) { pr = { blocks: new Map(), rects: [], types: new Map() }; w.canChangePerms.set(pid, pr); }
      return pr;
    };
    const dbKeyForPlayer = (pidOrDb) => (w.players.has(pidOrDb) ? w.players.get(pidOrDb).dbId : String(pidOrDb));

    return {
      // Property
      get ownerDbId() { return w.ownerDbId; },

      // --- Logging & Misc ---
      log(...args) { w._recordLog(args, 'api.log'); },
      setOptimisations(enabled) { w.optimisationsEnabled = !!enabled; },
      now() { return w.timeMs; },
      isNearInterrupt() { return Date.now() >= w._execDeadlineMs - 50; },
      setCallbackValueFallback(callbackName, value) { w.callbackFallbacks.set(callbackName, value); },

      // --- Lobby / Meta / Variation / Matchmaking / Analytics ---
      getLobbyName() { return w.lobbyName; },
      getLobbyType() { return w.lobbyType; },
      isPublicLobby() { return w.isPublicLobby; },
      setMaxPlayers(softMaxPlayers, maxPlayers) {
        w.softMaxPlayers = Math.max(1, Math.floor(softMaxPlayers));
        w.maxPlayers = Math.max(1, Math.floor(maxPlayers ?? softMaxPlayers));
      },
      setJoinsWaitForAds(wait) { w.joinsWaitForAds = !!wait; },
      getVariation() { return w.variation; },
      matchmakePlayer(playerId, targetGame, opts) {
        w.matchmakingQueue.set(playerId, { target: targetGame, opts: clone(opts), queuedAt: w.timeMs });
      },
      matchmakeToVariation(playerId, varname = 'default') {
        w.matchmakingQueue.set(playerId, { target: w.lobbyName, variation: varname, queuedAt: w.timeMs });
      },
      getQueuedStatus(playerId) { return clone(w.matchmakingQueue.get(playerId) || null); },
      removeFromQueue(playerId) { return w.matchmakingQueue.delete(playerId); },
      registerAnalyticsEvent(playerId, eventName, data) {
        w.analyticsEvents.push({ tick: w.tickCount, playerId, eventName, data: clone(data) });
      },
      registerAnalyticsPlayerPosition(playerId, label, pos) {
        const p = w.players.get(playerId);
        w.analyticsPositions.push({ tick: w.tickCount, playerId, label, pos: clone(pos || p?.pos || [0, 0, 0]) });
      },

      // --- Players & Identity ---
      getPlayerIds() { return [...w.players.keys()]; },
      getNumPlayers() { return w.players.size; },
      playerIsInGame(playerId) { return w.players.has(playerId); },
      playerIsLoggedIn(playerId) { return !!w.players.get(playerId)?.loggedIn; },
      isMobile(playerId) { return !!w.players.get(playerId)?.mobile; },
      isUsingCustomGameTexturePack(playerId) { return !!w.players.get(playerId)?.customTexturePack; },
      getPlayerPartyWhenJoined(playerId) { return clone(w.players.get(playerId)?.party || null); },
      getPlayerDbId(playerId) { return w.players.get(playerId)?.dbId ?? null; },
      getPlayerIdFromDbId(dbId) { return w.dbIdToPlayerId.get(dbId) ?? null; },
      getPlayerId(playerName) {
        for (const p of w.players.values()) if (p.name === playerName) return p.id;
        return null;
      },
      kickPlayer(playerId, reason = '') {
        w._recordLog([`Kicked ${playerId}: ${reason}`], 'kick');
        return w.removePlayer(playerId, false);
      },
      getPlayerGamemode(playerId) { return w.players.get(playerId)?.gamemode ?? 'survival'; },
      setPlayerGamemode(playerId, gamemode) {
        const p = w.players.get(playerId);
        if (p) p.gamemode = String(gamemode).toLowerCase();
      },
      getPlayerCosmetic(playerId, slot) { return w.players.get(playerId)?.cosmetics?.[slot] ?? null; },
      changePlayerIntoSkin(playerId, part, skinName) {
        const p = w.players.get(playerId);
        if (p) p.skins[part] = skinName;
      },
      removeAppliedSkin(playerId) {
        const p = w.players.get(playerId);
        if (p) p.skins = {};
      },
      setPlayerPose(playerId, pose) {
        const p = w.players.get(playerId);
        if (p) p.pose = pose;
      },
      setPlayerOpacity(playerId, opacity) {
        const p = w.players.get(playerId);
        if (p) p.opacity = opacity;
        w.rawApi.setTargetedPlayerSettingForEveryone(playerId, 'opacity', opacity, true);
      },
      setPlayerOpacityForOnePlayer(viewerId, targetId, opacity) {
        w.rawApi.setOtherEntitySetting(viewerId, targetId, 'opacity', opacity);
      },
      scalePlayerMeshNodes(playerId, scalingMap) {
        const p = w.players.get(playerId);
        if (p && scalingMap && typeof scalingMap === 'object') {
          Object.assign(p.meshNodeScales, clone(scalingMap));
        }
      },
      getLifeformScale(eId) { return w.entities.get(eId)?.scale ?? 1; },
      setLifeformScale(eId, scale) {
        const e = w.entities.get(eId);
        if (!e) return;
        e.scale = Number(scale);
        if (e.type === 'Player' && e.scale > LIMITS.maxPlayerPhysicsScale) {
          e.physicsScale = LIMITS.maxPlayerPhysicsScale;
          w._capPhysicsDim(LIMITS.maxPhysicsBodyWidth + 1, 1, 'api.setLifeformScale');
        } else {
          e.physicsScale = e.scale;
        }
      },
      animateEntity(entityId, animation, initialTimeFraction = 0, speed = 1) {
        const e = w.entities.get(entityId);
        if (e) {
          e.animations = e.animations || [];
          e.animations.push({ tick: w.tickCount, animation: clone(animation), initialTimeFraction, speed });
        }
      },

      // --- Entity Transforms, Physics & Camera ---
      checkValid(eId) { return w.entities.has(eId); },
      getEntityType(eId) { return w.entities.get(eId)?.type ?? null; },
      getEntityName(eId) { return w.entities.get(eId)?.name ?? null; },
      deleteEntity(eId) {
        const e = w.entities.get(eId);
        if (!e) return false;
        if (e.type === 'Player') return w.removePlayer(eId, false);
        w.mobs.delete(eId);
        w.vehicles.delete(eId);
        w.meshes.delete(eId);
        w.throwables.delete(eId);
        w.audioEntities.delete(eId);
        w.itemDrops.delete(eId);
        w.entities.delete(eId);
        if (e.mobDbId) w.mobDbIds.delete(e.mobDbId);
        w.fireCallback('onEntityDeleted', [eId]);
        return true;
      },
      getPosition(eId) {
        const e = w.entities.get(eId);
        return e ? e.pos.slice() : null;
      },
      setPosition(eId, x, y, z) {
        const e = w.entities.get(eId);
        if (!e) return;
        const [nx, ny, nz] = unpackXyz(x, y, z);
        e.pos = [Number(nx), Number(ny), Number(nz)];
        if (e.type === 'Player') {
          e.physicsState.isOnGround = isBlockSolid(w.getBlockAt(e.pos[0], Math.floor(e.pos[1] - 0.001), e.pos[2]));
        }
      },
      getVelocity(eId) {
        const e = w.entities.get(eId);
        return e ? (e.vel || [0, 0, 0]).slice() : null;
      },
      setVelocity(eId, x, y, z) {
        const e = w.entities.get(eId);
        if (!e) return;
        const [vx, vy, vz] = unpackXyz(x, y, z);
        e.vel = [Number(vx), Number(vy), Number(vz)];
      },
      applyImpulse(eId, x, y, z) {
        const e = w.entities.get(eId);
        if (!e) return;
        e.vel = e.vel || [0, 0, 0];
        e.vel[0] += Number(x);
        e.vel[1] += Number(y);
        e.vel[2] += Number(z);
        if (e.type === 'Player' && y > 0) e.physicsState.isOnGround = false;
      },
      getEntityHeading(eId) { return w.entities.get(eId)?.heading ?? 0; },
      setEntityHeading(eId, heading) {
        const e = w.entities.get(eId);
        if (e) e.heading = Number(heading);
      },
      getEntityRotation(eId) {
        const e = w.entities.get(eId);
        return e ? (e.rot || [0, 0, 0]).slice() : [0, 0, 0];
      },
      setEntityRotation(eId, rx, ry, rz) {
        const e = w.entities.get(eId);
        if (e) e.rot = [Number(rx), Number(ry), Number(rz)];
      },
      getEntitiesInRect(minPos, maxPos) {
        const lo = [Math.min(minPos[0], maxPos[0]), Math.min(minPos[1], maxPos[1]), Math.min(minPos[2], maxPos[2])];
        const hi = [Math.max(minPos[0], maxPos[0]), Math.max(minPos[1], maxPos[1]), Math.max(minPos[2], maxPos[2])];
        const out = [];
        for (const e of w.entities.values()) {
          const [x, y, z] = e.pos;
          if (x >= lo[0] && x <= hi[0] && y >= lo[1] && y <= hi[1] && z >= lo[2] && z <= hi[2]) out.push(e.id);
        }
        return out;
      },
      isInsideRect(pos, minPos, maxPos, includeEnd = true) {
        const lo = [Math.min(minPos[0], maxPos[0]), Math.min(minPos[1], maxPos[1]), Math.min(minPos[2], maxPos[2])];
        const hi = [Math.max(minPos[0], maxPos[0]), Math.max(minPos[1], maxPos[1]), Math.max(minPos[2], maxPos[2])];
        return includeEnd
          ? (pos[0] >= lo[0] && pos[0] <= hi[0] && pos[1] >= lo[1] && pos[1] <= hi[1] && pos[2] >= lo[2] && pos[2] <= hi[2])
          : (pos[0] > lo[0] && pos[0] < hi[0] && pos[1] > lo[1] && pos[1] < hi[1] && pos[2] > lo[2] && pos[2] < hi[2]);
      },
      getUnitCoordinatesLifeformWithin(eId) {
        const e = w.entities.get(eId);
        if (!e) return [];
        const [x, y, z] = e.pos;
        const r = 0.3 * (e.physicsScale || 1);
        const h = 1.8 * (e.physicsScale || 1);
        const coords = [];
        for (let ix = Math.floor(x - r); ix <= Math.floor(x + r); ix++) {
          for (let iy = Math.floor(y); iy <= Math.floor(y + h - 0.01); iy++) {
            for (let iz = Math.floor(z - r); iz <= Math.floor(z + r); iz++) {
              coords.push([ix, iy, iz]);
            }
          }
        }
        return coords;
      },
      getBlockCoordinatesPlayerStandingOn(playerId) {
        const p = w.players.get(playerId);
        if (!p) return [];
        const [x, y, z] = p.pos;
        const by = Math.floor(y - 0.05);
        const out = [];
        for (let ix = Math.floor(x - 0.3); ix <= Math.floor(x + 0.3); ix++) {
          for (let iz = Math.floor(z - 0.3); iz <= Math.floor(z + 0.3); iz++) {
            if (isBlockSolid(w.getBlockAt(ix, by, iz))) out.push([ix, by, iz]);
          }
        }
        return out;
      },
      getBlockTypesPlayerStandingOn(playerId) {
        return w.rawApi.getBlockCoordinatesPlayerStandingOn(playerId).map(([x, y, z]) => w.getBlockAt(x, y, z));
      },
      isPlayerCrouching(playerId) { return !!w.players.get(playerId)?.crouching; },
      preventFallDamageNextGrounding(playerId) {
        const p = w.players.get(playerId);
        if (p) p.preventNextFallDamage = true;
      },
      getPlayerPhysicsState(playerId) { return clone(w.players.get(playerId)?.physicsState || null); },
      setPlayerPhysicsState(playerId, patch) {
        const p = w.players.get(playerId);
        if (!p || !patch || typeof patch !== 'object') return;
        const next = clone(patch);
        if (Array.isArray(next.collisionBoxOffset)) {
          const [cw, ch] = w._capPhysicsDim(Math.abs(next.collisionBoxOffset[0]), Math.abs(next.collisionBoxOffset[1]), 'api.setPlayerPhysicsState');
          next.collisionBoxOffset[0] = Math.sign(next.collisionBoxOffset[0]) * cw;
          next.collisionBoxOffset[1] = Math.sign(next.collisionBoxOffset[1]) * ch;
        }
        Object.assign(p.physicsState, next);
      },
      getPlayerFacingInfo(playerId) {
        const p = w.players.get(playerId);
        const dir = p ? p.facing.slice() : [0, 0, 1];
        const camPos = p ? [p.pos[0], p.pos[1] + (p.crouching ? 1.3 : 1.62), p.pos[2]] : [0, 1.62, 0];
        return {
          dir,
          camPos,
          angleDir: {
            theta: Math.atan2(dir[0], dir[2]),
            phi: Math.asin(clamp(dir[1], -1, 1)),
          },
        };
      },
      getPlayerTargetInfo(playerId) {
        const p = w.players.get(playerId);
        if (!p) return null;
        const fi = w.rawApi.getPlayerFacingInfo(playerId);
        const reach = p.clientOptions.blockReach ?? 7;
        const hit = w._raycastBlock(fi.camPos, fi.dir, reach);
        return hit.position ? { ...hit, entityId: null } : null;
      },
      setCameraDirection(playerId, dir) {
        const p = w.players.get(playerId);
        if (p && Array.isArray(dir) && dir.length === 3) {
          p.facing = norm3(dir);
          p.heading = Math.atan2(p.facing[0], p.facing[2]);
        }
      },
      setCameraZoom(playerId, zoom) {
        const p = w.players.get(playerId);
        if (p) p.cameraZoom = Number(zoom);
      },
      shakePlayerCamera(playerId, intensity, durationMs) {
        w.uiEvents.push({ tick: w.tickCount, type: 'cameraShake', playerId, intensity, durationMs });
      },
      addFollowingEntityToPlayer(playerId, eId, offset = [0, 0, 0], followsPlayerRotation = false) {
        const p = w.entities.get(playerId);
        if (p) {
          p.followingEntities = p.followingEntities || new Map();
          p.followingEntities.set(eId, { offset: clone(offset), followsPlayerRotation: !!followsPlayerRotation });
        }
      },
      removeFollowingEntityFromPlayer(playerId, eId) {
        w.entities.get(playerId)?.followingEntities?.delete(eId);
      },
      calcExplosionForce(explosionPos, targetPos, power = 1, radius = 8) {
        const dx = targetPos[0] - explosionPos[0];
        const dy = targetPos[1] - explosionPos[1];
        const dz = targetPos[2] - explosionPos[2];
        const d = Math.hypot(dx, dy, dz);
        if (d === 0) return [0, power, 0];
        if (d > radius) return [0, 0, 0];
        const falloff = (1 - d / radius) * power;
        return [(dx / d) * falloff, (dy / d) * falloff + falloff * 0.25, (dz / d) * falloff];
      },

      // --- Health, Shield, Damage, Combat, Killstreaks & Aura ---
      getHealth(eId) { return w.entities.get(eId)?.health ?? null; },
      setHealth(eId, newHealth, changeByEId, increaseMaxIfNeeded = false) {
        const e = w.entities.get(eId);
        if (!e) return false;
        const maxH = e.type === 'Player' ? (e.clientOptions.maxHealth ?? 100) : (e.maxHealth ?? 100);
        if (increaseMaxIfNeeded && newHealth > maxH) {
          if (e.type === 'Player') e.clientOptions.maxHealth = newHealth;
          else e.maxHealth = newHealth;
        }
        e.health = Math.max(0, Math.min(newHealth, increaseMaxIfNeeded ? newHealth : maxH));
        if (e.health === 0 && e.alive) {
          e.alive = false;
          w._handleDeath(e, changeByEId ? w.entities.get(changeByEId) : null, '');
        } else if (e.health > 0) {
          e.alive = true;
        }
        return true;
      },
      applyHealthChange(eId, delta, whoDidIt, increaseMaxIfNeeded = false) {
        const e = w.entities.get(eId);
        if (!e) return 0;
        const prev = e.health;
        w.rawApi.setHealth(eId, prev + Number(delta), whoDidIt, increaseMaxIfNeeded);
        return e.health - prev;
      },
      getShieldAmount(eId) { return w.entities.get(eId)?.shield ?? 0; },
      setShieldAmount(eId, amount) {
        const e = w.entities.get(eId);
        if (!e) return;
        const maxS = e.type === 'Player' ? (e.clientOptions.maxShield ?? 100) : 100;
        e.shield = clamp(Number(amount), 0, maxS);
      },
      isAlive(eId) { return !!w.entities.get(eId)?.alive; },
      killLifeform(eId, whoDidIt) {
        const e = w.entities.get(eId);
        if (!e || !e.alive) return;
        const killer = typeof whoDidIt === 'string' ? w.entities.get(whoDidIt) : null;
        if (e.type === 'Player') {
          const stop = w.fireCallback('onAttemptKillPlayer', [e.id, killer?.id ?? e.id, '']);
          if (stop === 'preventDeath') return;
        }
        e.health = 0;
        e.alive = false;
        w._handleDeath(e, killer, '');
      },
      forceRespawn(playerId, pos) {
        const p = w.players.get(playerId);
        if (!p) return;
        let spawn = Array.isArray(pos) ? pos.slice(0, 3) : null;
        if (!spawn) {
          const r = w.fireCallback('onRespawnRequest', [playerId]);
          if (Array.isArray(r) && r.length === 3) spawn = r.slice(0, 3);
        }
        p.pos = spawn || [0, 0, 0];
        p.vel = [0, 0, 0];
        p.alive = true;
        p.health = p.clientOptions.initialHealth ?? p.clientOptions.maxHealth ?? 100;
        p.shield = p.clientOptions.initialShield ?? 0;
        p.effects.clear();
      },
      attemptApplyDamage(opts) { return w._applyDamageInternal(opts || {}); },
      applyMeleeHit(eId, hitEId, attackDir, bodyPartHit, opts = {}) {
        const p = w.players.get(eId);
        const held = p ? p.inventory[p.selectedSlot] : null;
        return w._applyDamageInternal({
          eId,
          hitEId,
          attemptedDmgAmt: opts?.damage ?? 15,
          withItem: held?.name ?? '',
          attackDir,
          bodyPartHit,
          damageCause: 'Melee',
          ...(opts || {}),
        });
      },
      getCurrentKillstreak(playerId) { return w.players.get(playerId)?.killstreak ?? 0; },
      clearKillstreak(playerId) { const p = w.players.get(playerId); if (p) p.killstreak = 0; },
      addCustomKillfeedMessage(killer, victim, withItem = '') {
        w.killfeed.push({ tick: w.tickCount, custom: true, killer: clone(killer), victim: clone(victim), withItem });
      },
      getAuraInfo(playerId) {
        const p = w.players.get(playerId);
        const per = p?.clientOptions.auraPerLevel ?? 100;
        const total = p?.totalAura ?? 0;
        return { level: p?.auraLevel ?? 0, totalAura: total, auraInLevel: total % per, auraPerLevel: per };
      },
      applyAuraChange(playerId, delta) {
        const p = w.players.get(playerId);
        if (!p) return;
        p.totalAura = Math.max(0, p.totalAura + Number(delta));
        const per = p.clientOptions.auraPerLevel ?? 100;
        p.auraLevel = Math.floor(p.totalAura / per);
      },
      setAuraLevel(playerId, level) {
        const p = w.players.get(playerId);
        if (!p) return;
        const per = p.clientOptions.auraPerLevel ?? 100;
        p.auraLevel = Math.max(0, Math.floor(level));
        p.totalAura = p.auraLevel * per;
      },
      setTotalAura(playerId, total) {
        const p = w.players.get(playerId);
        if (!p) return;
        const per = p.clientOptions.auraPerLevel ?? 100;
        p.totalAura = Math.max(0, Number(total));
        p.auraLevel = Math.floor(p.totalAura / per);
      },

      // --- Blocks, Chunks, Schematics, Raycast & Permissions ---
      getBlock(x, y, z) {
        const [bx, by, bz] = unpackXyz(x, y, z);
        return w.getBlockAt(bx, by, bz);
      },
      getBlockId(x, y, z) {
        const [bx, by, bz] = unpackXyz(x, y, z);
        const nm = w.getBlockAt(bx, by, bz).split('|')[0];
        return BLOCK_NAME_TO_ID.get(nm) ?? 0;
      },
      blockNameToBlockId(blockName, allowInvalidBlock = false) {
        if (typeof blockName !== 'string') return allowInvalidBlock ? null : (() => { throw new Error('Invalid block name'); })();
        const root = blockName.split('|')[0];
        if (BLOCK_NAME_TO_ID.has(root)) return BLOCK_NAME_TO_ID.get(root);
        if (allowInvalidBlock) return null;
        return null;
      },
      blockIdToBlockName(id) {
        return BLOCK_ID_TO_NAME.get(id) ?? null;
      },
      getMetaInfo(name) {
        const str = String(name || '');
        const parts = str.split('|');
        return { root: parts[0], raw: str, metaParts: parts.slice(1), codes: SPEC.assets.blockMetaMap[parts[0]] || [] };
      },
      getBlockSolidity(x, y, z) {
        const [bx, by, bz] = unpackXyz(x, y, z);
        return isBlockSolid(w.getBlockAt(bx, by, bz));
      },
      getBlockData(x, y, z) {
        const [bx, by, bz] = unpackXyz(x, y, z);
        return clone(w.blockData.get(key3(bx, by, bz)) ?? null);
      },
      setBlockData(x, y, z, data) {
        let bx, by, bz, payload;
        if (Array.isArray(x)) { [bx, by, bz] = x; payload = y; }
        else { bx = x; by = y; bz = z; payload = data; }
        const k = key3(bx, by, bz);
        if (payload == null) w.blockData.delete(k);
        else w.blockData.set(k, clone(payload));
      },
      setBlock(x, y, z, blockName) {
        if (Array.isArray(x)) w.setBlockAt(x[0], x[1], x[2], y);
        else w.setBlockAt(x, y, z, blockName);
      },
      setBlockRect(pos1, pos2, blockName) {
        const x0 = Math.floor(Math.min(pos1[0], pos2[0])), x1 = Math.floor(Math.max(pos1[0], pos2[0]));
        const y0 = Math.floor(Math.min(pos1[1], pos2[1])), y1 = Math.floor(Math.max(pos1[1], pos2[1]));
        const z0 = Math.floor(Math.min(pos1[2], pos2[2])), z1 = Math.floor(Math.max(pos1[2], pos2[2]));
        const count = (x1 - x0 + 1) * (y1 - y0 + 1) * (z1 - z0 + 1);
        if (count > 250_000) {
          w._recordWarning(`setBlockRect covers ${count} blocks — capping simulation fill to avoid OOM.`, 'blocks');
          return;
        }
        for (let x = x0; x <= x1; x++) {
          for (let y = y0; y <= y1; y++) {
            for (let z = z0; z <= z1; z++) w.setBlockAt(x, y, z, blockName);
          }
        }
      },
      setBlockWalls(pos1, pos2, blockName, hasFloor = false, hasCeiling = false) {
        const x0 = Math.floor(Math.min(pos1[0], pos2[0])), x1 = Math.floor(Math.max(pos1[0], pos2[0]));
        const y0 = Math.floor(Math.min(pos1[1], pos2[1])), y1 = Math.floor(Math.max(pos1[1], pos2[1]));
        const z0 = Math.floor(Math.min(pos1[2], pos2[2])), z1 = Math.floor(Math.max(pos1[2], pos2[2]));
        for (let x = x0; x <= x1; x++) {
          for (let y = y0; y <= y1; y++) {
            for (let z = z0; z <= z1; z++) {
              const isWall = x === x0 || x === x1 || z === z0 || z === z1;
              const isFloor = hasFloor && y === y0;
              const isCeil = hasCeiling && y === y1;
              if (isWall || isFloor || isCeil) w.setBlockAt(x, y, z, blockName);
            }
          }
        }
      },
      attemptWorldChangeBlock(x, y, z, blockName, initiatorEId, extraInfo) {
        let bx, by, bz, bname, init, extra;
        if (Array.isArray(x)) { [bx, by, bz] = x; bname = y; init = z; extra = blockName; }
        else { bx = x; by = y; bz = z; bname = blockName; init = initiatorEId; extra = extraInfo; }
        bx = Math.floor(bx); by = Math.floor(by); bz = Math.floor(bz);
        const fromBlock = w.getBlockAt(bx, by, bz);
        const att = w.fireCallback('onWorldAttemptChangeBlock', [bx, by, bz, bname, init ?? null, extra]);
        if (att === 'preventChange') return 'preventChange';
        w.setBlockAt(bx, by, bz, bname);
        const ch = w.fireCallback('onWorldChangeBlock', [bx, by, bz, fromBlock, bname, init ?? null, extra]);
        if (ch === 'preventChange') {
          w.setBlockAt(bx, by, bz, fromBlock);
          return 'preventChange';
        }
        return ch ?? undefined;
      },
      blockCoordToChunkId(pos) {
        const cs = LIMITS.chunkSize;
        const [x, y, z] = Array.isArray(pos) ? pos : [pos, arguments[1] ?? 0, arguments[2] ?? 0];
        return `${Math.floor(x / cs)}|${Math.floor(y / cs)}|${Math.floor(z / cs)}`;
      },
      chunkIdToBotLeftCoord(chunkId) {
        const cs = LIMITS.chunkSize;
        const [cx, cy, cz] = String(chunkId).split(/[|,]/).map(Number);
        return [cx * cs, cy * cs, cz * cs];
      },
      getEmptyChunk() {
        return { size: LIMITS.chunkSize, blocks: {} };
      },
      isBlockInLoadedChunk(x, y, z) {
        const [bx, by, bz] = unpackXyz(x, y, z);
        const cs = LIMITS.chunkSize;
        return w.loadedChunks.has(`${Math.floor(bx / cs)},${Math.floor(by / cs)},${Math.floor(bz / cs)}`);
      },
      copyChunk(fromPos, toPos) {
        const cs = LIMITS.chunkSize;
        const fx0 = Math.floor(fromPos[0] / cs) * cs, fy0 = Math.floor(fromPos[1] / cs) * cs, fz0 = Math.floor(fromPos[2] / cs) * cs;
        const tx0 = Math.floor(toPos[0] / cs) * cs, ty0 = Math.floor(toPos[1] / cs) * cs, tz0 = Math.floor(toPos[2] / cs) * cs;
        // Clear target chunk overrides & copy source overrides
        for (const k of [...w.blocks.keys()]) {
          const [x, y, z] = k.split(',').map(Number);
          if (x >= tx0 && x < tx0 + cs && y >= ty0 && y < ty0 + cs && z >= tz0 && z < tz0 + cs) w.blocks.delete(k);
        }
        const snap = [...w.blocks.entries()];
        for (const [k, bn] of snap) {
          const [x, y, z] = k.split(',').map(Number);
          if (x >= fx0 && x < fx0 + cs && y >= fy0 && y < fy0 + cs && z >= fz0 && z < fz0 + cs) {
            w.setBlockAt(tx0 + (x - fx0), ty0 + (y - fy0), tz0 + (z - fz0), bn);
          }
        }
      },
      getSchematicDimensions(name) {
        const sc = w.schematics.get(name);
        return sc ? sc.dims.slice() : null;
      },
      setChunkAsSchematic(schematicPath, srcCoords, destCoords) {
        const sc = w.schematics.get(schematicPath);
        if (!sc) {
          w._recordWarning(`api.setChunkAsSchematic: schematic "${schematicPath}" not registered in simulator.`, 'schematic');
          return;
        }
        const cs = LIMITS.chunkSize;
        const sx0 = Math.floor(srcCoords[0] / cs) * cs;
        const sy0 = Math.floor(srcCoords[1] / cs) * cs;
        const sz0 = Math.floor(srcCoords[2] / cs) * cs;
        const tx0 = Math.floor(destCoords[0] / cs) * cs;
        const ty0 = Math.floor(destCoords[1] / cs) * cs;
        const tz0 = Math.floor(destCoords[2] / cs) * cs;
        for (const [k, bn] of Object.entries(sc.blocks || {})) {
          const [x, y, z] = k.split(',').map(Number);
          if (x >= sx0 && x < sx0 + cs && y >= sy0 && y < sy0 + cs && z >= sz0 && z < sz0 + cs) {
            w.setBlockAt(tx0 + (x - sx0), ty0 + (y - sy0), tz0 + (z - sz0), bn);
          }
        }
        for (const [k, bd] of Object.entries(sc.blockData || {})) {
          const [x, y, z] = k.split(',').map(Number);
          if (x >= sx0 && x < sx0 + cs && y >= sy0 && y < sy0 + cs && z >= sz0 && z < sz0 + cs) {
            w.blockData.set(key3(tx0 + (x - sx0), ty0 + (y - sy0), tz0 + (z - sz0)), clone(bd));
          }
        }
      },
      raycastForBlock(fromPos, dirVec) { return w._raycastBlock(fromPos, dirVec, 128); },

      // Block permissions
      setCanChangeBlock(pid, x, y, z) { const [bx, by, bz] = unpackXyz(x, y, z); ensurePerms(pid).blocks.set(key3(bx, by, bz), true); },
      setCantChangeBlock(pid, x, y, z) { const [bx, by, bz] = unpackXyz(x, y, z); ensurePerms(pid).blocks.set(key3(bx, by, bz), false); },
      resetCanChangeBlock(pid, x, y, z) { const [bx, by, bz] = unpackXyz(x, y, z); ensurePerms(pid).blocks.delete(key3(bx, by, bz)); },
      setCanChangeBlockRect(pid, p1, p2) {
        ensurePerms(pid).rects.push({
          min: [Math.min(p1[0], p2[0]), Math.min(p1[1], p2[1]), Math.min(p1[2], p2[2])],
          max: [Math.max(p1[0], p2[0]), Math.max(p1[1], p2[1]), Math.max(p1[2], p2[2])],
          allow: true,
        });
      },
      setCantChangeBlockRect(pid, p1, p2) {
        ensurePerms(pid).rects.push({
          min: [Math.min(p1[0], p2[0]), Math.min(p1[1], p2[1]), Math.min(p1[2], p2[2])],
          max: [Math.max(p1[0], p2[0]), Math.max(p1[1], p2[1]), Math.max(p1[2], p2[2])],
          allow: false,
        });
      },
      resetCanChangeBlockRect(pid, p1, p2) {
        const pr = ensurePerms(pid);
        const lo = [Math.min(p1[0], p2[0]), Math.min(p1[1], p2[1]), Math.min(p1[2], p2[2])];
        const hi = [Math.max(p1[0], p2[0]), Math.max(p1[1], p2[1]), Math.max(p1[2], p2[2])];
        pr.rects = pr.rects.filter((r) => JSON.stringify(r.min) !== JSON.stringify(lo) || JSON.stringify(r.max) !== JSON.stringify(hi));
      },
      setCanChangeBlockType(pid, blockName) { ensurePerms(pid).types.set(blockName, true); },
      setCantChangeBlockType(pid, blockName) { ensurePerms(pid).types.set(blockName, false); },
      resetCanChangeBlockType(pid, blockName) { ensurePerms(pid).types.delete(blockName); },
      setWalkThroughRect(pid, minPos, maxPos, walkThroughType) {
        const arr = w.walkThroughRects.get(pid) || [];
        arr.push({ min: clone(minPos), max: clone(maxPos), type: walkThroughType });
        w.walkThroughRects.set(pid, arr);
      },
      setWalkThroughType(pid, blockName, walkThroughType) {
        let m = w.walkThroughTypes.get(pid);
        if (!m) { m = new Map(); w.walkThroughTypes.set(pid, m); }
        m.set(blockName, walkThroughType);
      },

      // --- Inventories, Items, Drops, Enchantments, Recipes & Chests ---
      giveItem(pid, itemName, itemAmount = 1, attributes = {}) {
        const p = w.players.get(pid);
        if (!p) return 0;
        const added = w._giveIntoSlots(p.inventory, 36, itemName, itemAmount ?? 1, attributes);
        if (added > 0) w.fireCallback('onInventoryUpdated', [pid]);
        return added;
      },
      setItemSlot(pid, idx, itemName, itemAmount = 1, attributes = {}) {
        const p = w.players.get(pid);
        if (!p || idx < 0 || idx >= LIMITS.inventorySlots) return;
        p.inventory[idx] = (!itemName || itemName === 'Air' || (itemAmount !== undefined && itemAmount <= 0))
          ? null
          : makeItem(itemName, itemAmount ?? 1, attributes);
        w.fireCallback('onInventoryUpdated', [pid]);
      },
      getItemSlot(pid, idx) {
        const p = w.players.get(pid);
        return p && idx >= 0 && idx < LIMITS.inventorySlots ? clone(p.inventory[idx]) : null;
      },
      getHeldItem(pid) {
        const p = w.players.get(pid);
        return p ? clone(p.inventory[p.selectedSlot]) : null;
      },
      getSelectedInventorySlotI(pid) { return w.players.get(pid)?.selectedSlot ?? 0; },
      setSelectedInventorySlotI(pid, idx) {
        const p = w.players.get(pid);
        if (!p) return;
        const prev = p.selectedSlot;
        p.selectedSlot = clamp(Math.floor(idx), 0, LIMITS.hotbarSlots - 1);
        if (prev !== p.selectedSlot) w.fireCallback('onPlayerSelectInventorySlot', [pid, p.selectedSlot]);
      },
      removeItemName(pid, itemName, amount) {
        const p = w.players.get(pid);
        if (!p) return 0;
        const rem = w._removeFromSlots(p.inventory, itemName, amount);
        if (rem > 0) w.fireCallback('onInventoryUpdated', [pid]);
        return rem;
      },
      clearInventory(pid) {
        const p = w.players.get(pid);
        if (!p) return;
        p.inventory.fill(null);
        w.fireCallback('onInventoryUpdated', [pid]);
      },
      hasItem(pid, itemName) {
        const p = w.players.get(pid);
        return p ? p.inventory.some((s) => s && s.name === itemName) : false;
      },
      findItem(pid, itemName) {
        const p = w.players.get(pid);
        if (!p) return -1;
        return p.inventory.findIndex((s) => s && s.name === itemName);
      },
      getInventoryItemAmount(pid, itemName) {
        const p = w.players.get(pid);
        return p ? w._countInSlots(p.inventory, itemName) : 0;
      },
      getInventoryFreeSlotCount(pid) {
        const p = w.players.get(pid);
        if (!p) return 0;
        let free = 0;
        for (let i = 0; i < 36; i++) if (!p.inventory[i]) free++;
        return free;
      },
      inventoryIsFull(pid) { return w.rawApi.getInventoryFreeSlotCount(pid) === 0; },
      setItemAmount(itemId, newAmount) {
        const d = w.itemDrops.get(itemId);
        if (!d) return;
        const n = Math.floor(Number(newAmount));
        if (n <= 0) w.rawApi.deleteItemDrop(itemId);
        else d.amount = n;
      },
      getItemAmount(itemId) { return w.itemDrops.get(itemId)?.amount ?? 0; },
      setCantPickUpItem(pid, itemName) {
        let s = w.cantPickUp.get(pid);
        if (!s) { s = new Set(); w.cantPickUp.set(pid, s); }
        s.add(itemName);
      },
      resetCanPickUpItem(pid, itemName) { w.cantPickUp.get(pid)?.delete(itemName); },
      createItemDrop(x, y, z, itemName, amount = 1, mergeItems = false, attributes = {}, timeTillDespawn = 300000) {
        if (mergeItems) {
          for (const d of w.itemDrops.values()) {
            if (d.itemName === itemName && dist3(d.pos, [x, y, z]) < 2 && attrsMatch(d.attributes, attributes)) {
              d.amount += amount;
              return d.id;
            }
          }
        }
        const id = w._genId('drop');
        const rec = { id, type: 'Item', name: itemName, itemName, amount, attributes: clone(attributes), pos: [x, y, z], vel: [0, 0, 0], despawnAt: w.timeMs + timeTillDespawn };
        w.entities.set(id, rec);
        w.itemDrops.set(id, rec);
        w.fireCallback('onItemDropCreated', [id, itemName, amount, [x, y, z]]);
        return id;
      },
      deleteItemDrop(eId) { return w.itemDrops.has(eId) ? w.rawApi.deleteEntity(eId) : false; },
      deleteAllItems() {
        for (const id of [...w.itemDrops.keys()]) w.rawApi.deleteEntity(id);
      },
      getItemDropName(eId) { return w.itemDrops.get(eId)?.itemName ?? null; },
      getItemIDsOverlappingWithPlayer(pid) {
        const p = w.players.get(pid);
        if (!p) return [];
        const out = [];
        for (const d of w.itemDrops.values()) {
          if (dist3(p.pos, d.pos) <= 1.5) out.push(d.id);
        }
        return out;
      },
      createEnchantmentAttributesForItem(itemName, enchantmentLevel) {
        return { enchantmentTier: enchantmentLevel, itemName, enchantments: {} };
      },
      getInitialItemMetadata(itemName) {
        return {
          name: itemName,
          maxStackSize: defaultMaxStack(itemName),
          ...(SPEC.meta.gunDefaultStats[itemName] ? { gunStats: clone(SPEC.meta.gunDefaultStats[itemName]) } : {}),
        };
      },
      getItemStat(pid, itemName, stat) {
        if (pid && w.itemStats.has(`${pid}:${itemName}:${stat}`)) return w.itemStats.get(`${pid}:${itemName}:${stat}`);
        if (w.itemStats.has(`global:${itemName}:${stat}`)) return w.itemStats.get(`global:${itemName}:${stat}`);
        return SPEC.meta.gunDefaultStats[itemName]?.[stat] ?? null;
      },
      setItemStat(pid, itemName, stat, value) {
        w.itemStats.set(`${pid || 'global'}:${itemName}:${stat}`, value);
      },
      editItemCraftingRecipes(pid, itemName, recipes) {
        w.craftingRecipes.set(`${pid || 'global'}:${itemName}`, clone(recipes));
      },
      removeItemCraftingRecipes(pid, itemName) {
        if (itemName) w.craftingRecipes.set(`${pid || 'global'}:${itemName}`, []);
        else {
          for (const k of [...w.craftingRecipes.keys()]) {
            if (k.startsWith(`${pid || 'global'}:`)) w.craftingRecipes.delete(k);
          }
        }
      },
      resetItemCraftingRecipes(pid, itemName) {
        if (itemName) w.craftingRecipes.delete(`${pid || 'global'}:${itemName}`);
        else {
          for (const k of [...w.craftingRecipes.keys()]) {
            if (k.startsWith(`${pid || 'global'}:`)) w.craftingRecipes.delete(k);
          }
        }
      },
      getCraftingRecipesForPlayer(playerId) {
        const pid = playerId;
        const out = {};
        for (const [k, v] of w.craftingRecipes.entries()) {
          if (k.startsWith('global:') || k.startsWith(`${pid}:`)) out[k.split(':').slice(1).join(':')] = clone(v);
        }
        return out;
      },

      // Standard & Moonstone Chests
      canOpenStandardChest(pid, x, y, z) {
        const [bx, by, bz] = unpackXyz(x, y, z);
        const res = w.fireCallback('onPlayerAttemptOpenChest', [pid, bx, by, bz, false]);
        return res !== 'preventOpen';
      },
      openChestForPlayer(pid, pos) {
        const p = w.players.get(pid);
        if (!p) return;
        p.openChestPos = Array.isArray(pos) ? pos.slice(0, 3) : [pos, arguments[2] ?? 0, arguments[3] ?? 0];
        w.fireCallback('onPlayerOpenedChest', [pid, p.openChestPos[0], p.openChestPos[1], p.openChestPos[2], false]);
      },
      closeChestForPlayer(pid) {
        const p = w.players.get(pid);
        if (p) p.openChestPos = null;
      },
      getStandardChestItems(pos) { return clone(w._getChestSlots(pos[0], pos[1], pos[2])); },
      getStandardChestItemSlot(pos, idx) { return clone(w._getChestSlots(pos[0], pos[1], pos[2])[idx] ?? null); },
      setStandardChestItemSlot(pos, idx, itemName, amount = 1, pid, attributes = {}) {
        const slots = w._getChestSlots(pos[0], pos[1], pos[2]);
        if (idx < 0 || idx >= LIMITS.chestSlots) return;
        slots[idx] = (!itemName || itemName === 'Air' || amount <= 0) ? null : makeItem(itemName, amount, attributes);
        w.fireCallback('onChestUpdated', [pos[0], pos[1], pos[2], pid ?? null]);
      },
      giveStandardChestItem(pos, itemName, amount = 1, pid, attributes = {}) {
        const slots = w._getChestSlots(pos[0], pos[1], pos[2]);
        const added = w._giveIntoSlots(slots, LIMITS.chestSlots, itemName, amount, attributes);
        if (added > 0) w.fireCallback('onChestUpdated', [pos[0], pos[1], pos[2], pid ?? null]);
        return added;
      },
      removeItemNameFromStandardChest(pos, itemName, amount = 1, pid) {
        const slots = w._getChestSlots(pos[0], pos[1], pos[2]);
        const rem = w._removeFromSlots(slots, itemName, amount);
        if (rem > 0) w.fireCallback('onChestUpdated', [pos[0], pos[1], pos[2], pid ?? null]);
        return rem;
      },
      getStandardChestItemAmount(pos, itemName) { return w._countInSlots(w._getChestSlots(pos[0], pos[1], pos[2]), itemName); },
      getStandardChestFreeSlotCount(pos) { return w._getChestSlots(pos[0], pos[1], pos[2]).filter((x) => !x).length; },
      findStandardChestItem(pos, itemName) { return w._getChestSlots(pos[0], pos[1], pos[2]).findIndex((s) => s && s.name === itemName); },
      getMoonstoneChestItems(pid) {
        const db = dbKeyForPlayer(pid);
        if (!w.moonstoneChests.has(db)) w.moonstoneChests.set(db, new Array(LIMITS.chestSlots).fill(null));
        return clone(w.moonstoneChests.get(db));
      },
      getMoonstoneChestItemSlot(pid, idx) { return w.rawApi.getMoonstoneChestItems(pid)[idx] ?? null; },
      setMoonstoneChestItemSlot(pid, idx, itemName, amount = 1, metadata = {}) {
        const db = dbKeyForPlayer(pid);
        if (!w.moonstoneChests.has(db)) w.moonstoneChests.set(db, new Array(LIMITS.chestSlots).fill(null));
        const slots = w.moonstoneChests.get(db);
        if (idx < 0 || idx >= LIMITS.chestSlots) return;
        slots[idx] = (!itemName || itemName === 'Air' || amount <= 0) ? null : makeItem(itemName, amount, metadata);
      },

      // --- Potion Effects ---
      applyEffect(eId, effectName, durationMs, customEffectInfo = {}) {
        const e = w.entities.get(eId);
        if (!e) return;
        e.effects = e.effects || new Map();
        const level = customEffectInfo?.inbuiltLevel ?? customEffectInfo?.level ?? 1;
        if (e.type === 'Player') {
          const r = w.fireCallback('onPlayerPotionEffect', [e.id, effectName, durationMs, level]);
          if (r === 'preventEffect') return;
        }
        e.effects.set(effectName, {
          name: effectName,
          level,
          durationMs,
          endTimeMs: durationMs === null ? null : w.timeMs + Number(durationMs),
          info: clone(customEffectInfo),
        });
      },
      removeEffect(eId, effectName) { w.entities.get(eId)?.effects?.delete(effectName); },
      hasEffect(lifeformId, name, atOrAboveLevel = 1) {
        const eff = w.entities.get(lifeformId)?.effects?.get(name);
        if (!eff) return false;
        return (eff.level ?? 1) >= (atOrAboveLevel ?? 1);
      },
      getEffectLevel(eId, effectName) { return w.entities.get(eId)?.effects?.get(effectName)?.level ?? 0; },
      getEffects(eId) {
        const m = w.entities.get(eId)?.effects;
        return m ? [...m.keys()] : [];
      },

      // --- Mobs ---
      attemptSpawnMob(mobType, x, y, z, opts = {}) {
        if (opts?.mobDbId && w.mobDbIds.has(opts.mobDbId)) return null;
        if (opts?.spawnerId) {
          if (w.fireCallback('onPlayerAttemptSpawnMob', [opts.spawnerId, mobType, x, y, z]) === 'preventSpawn') return null;
        } else {
          if (w.fireCallback('onWorldAttemptSpawnMob', [mobType, x, y, z]) === 'preventSpawn') return null;
        }
        const phys = opts?.physicsOpts ? clone(opts.physicsOpts) : null;
        if (phys) {
          const [cw, ch] = w._capPhysicsDim(phys.width, phys.height, 'api.attemptSpawnMob');
          if (cw !== undefined) phys.width = cw;
          if (ch !== undefined) phys.height = ch;
        }
        const id = w._genId('mob');
        const settings = new Map(w.defaultMobSettings.get(mobType) || []);
        const maxH = settings.get('maxHealth') ?? 100;
        const mob = {
          id,
          type: 'Mob',
          mobType,
          name: opts?.name || mobType,
          mobDbId: opts?.mobDbId || null,
          herdId: opts?.mobHerdId || null,
          pos: [Number(x), Number(y), Number(z)],
          vel: [0, 0, 0],
          rot: [0, 0, 0],
          heading: 0,
          health: settings.get('initialHealth') ?? maxH,
          maxHealth: maxH,
          shield: 0,
          alive: true,
          scale: 1,
          physicsScale: 1,
          physicsOpts: phys,
          aiState: { state: 'idle', params: {}, hold: false },
          hostileTo: new Map(),
          settings,
          effects: new Map(),
          nodeAttachments: new Map(),
          animations: [],
        };
        w.entities.set(id, mob);
        w.mobs.set(id, mob);
        if (mob.mobDbId) w.mobDbIds.add(mob.mobDbId);
        if (mob.herdId) {
          if (!w.mobHerds.has(mob.herdId)) w.mobHerds.set(mob.herdId, new Set());
          w.mobHerds.get(mob.herdId).add(id);
        }
        if (opts?.spawnerId) w.fireCallback('onPlayerSpawnMob', [opts.spawnerId, id, mobType, x, y, z]);
        else w.fireCallback('onWorldSpawnMob', [id, mobType, x, y, z]);
        return id;
      },
      despawnMob(mobId) {
        const m = w.mobs.get(mobId);
        if (!m) return false;
        if (w.fireCallback('onWorldAttemptDespawnMob', [mobId]) === 'preventDespawn') return false;
        w.mobs.delete(mobId);
        w.entities.delete(mobId);
        if (m.mobDbId) w.mobDbIds.delete(m.mobDbId);
        w.fireCallback('onMobDespawned', [mobId]);
        w.fireCallback('onEntityDeleted', [mobId]);
        return true;
      },
      getMobIds() { return [...w.mobs.keys()]; },
      getNumMobs() { return w.mobs.size; },
      getMobDbId(mobId) { return w.mobs.get(mobId)?.mobDbId ?? null; },
      getMobSetting(mobId, setting) {
        const m = w.mobs.get(mobId);
        if (!m) return null;
        if (m.settings.has(setting)) return clone(m.settings.get(setting));
        return w.rawApi.getDefaultMobSetting(m.mobType, setting);
      },
      setMobSetting(mobId, setting, value) {
        const m = w.mobs.get(mobId);
        if (!m) return;
        const prev = m.settings.get(setting);
        m.settings.set(setting, clone(value));
        if (setting === 'maxHealth' && typeof value === 'number') m.maxHealth = value;
        w.fireCallback('onMobSettingUpdated', [mobId, setting, prev, value]);
      },
      getDefaultMobSetting(mobType, setting) {
        return clone(w.defaultMobSettings.get(mobType)?.get(setting) ?? SPEC.mobSettings[setting]?.default ?? null);
      },
      setDefaultMobSetting(mobType, setting, value) {
        let map = w.defaultMobSettings.get(mobType);
        if (!map) { map = new Map(); w.defaultMobSettings.set(mobType, map); }
        map.set(setting, clone(value));
      },
      getMobAiState(mobId) { return clone(w.mobs.get(mobId)?.aiState ?? null); },
      setMobAiState(mobId, state, params = {}, opts = {}) {
        const m = w.mobs.get(mobId);
        if (m) m.aiState = { state, params: clone(params), hold: !!opts?.hold };
      },
      createMobHerd() {
        const id = `herd_${w._nextHerdNum++}`;
        w.mobHerds.set(id, new Set());
        return id;
      },
      passifyHostility(mobId, targetId) {
        const m = w.mobs.get(mobId);
        if (m) m.hostileTo.set(targetId || '*', false);
      },

      // --- Vehicles ---
      attemptSpawnVehicle(vehicleType, x, y, z, opts = {}) {
        if (opts?.spawnerId) {
          if (w.fireCallback('onPlayerAttemptSpawnVehicle', [opts.spawnerId, vehicleType, x, y, z]) === 'preventSpawn') return null;
        } else {
          if (w.fireCallback('onWorldAttemptSpawnVehicle', [vehicleType, x, y, z]) === 'preventSpawn') return null;
        }
        const id = w._genId('veh');
        const seatCount = /Off Roader|Monster Truck|Hovercraft|Boat/i.test(vehicleType) ? 2 : 1;
        const v = {
          id,
          type: 'Vehicle',
          vehicleType,
          name: opts?.name || vehicleType,
          pos: [Number(x), Number(y), Number(z)],
          vel: [0, 0, 0],
          rot: [0, 0, 0],
          heading: 0,
          seats: new Array(seatCount).fill(null),
          settings: new Map(),
        };
        w.entities.set(id, v);
        w.vehicles.set(id, v);
        if (opts?.spawnerId) w.fireCallback('onPlayerSpawnVehicle', [opts.spawnerId, id, vehicleType, x, y, z]);
        else w.fireCallback('onWorldSpawnVehicle', [id, vehicleType, x, y, z]);
        return id;
      },
      despawnVehicle(vehicleId) {
        const v = w.vehicles.get(vehicleId);
        if (!v) return false;
        for (const pid of v.seats) {
          if (pid && w.players.has(pid)) w._detachPlayerFromVehicle(w.players.get(pid));
        }
        w.vehicles.delete(vehicleId);
        w.entities.delete(vehicleId);
        w.fireCallback('onVehicleDespawned', [vehicleId]);
        w.fireCallback('onEntityDeleted', [vehicleId]);
        return true;
      },
      getVehicleSeats(vehicleId) { return clone(w.vehicles.get(vehicleId)?.seats ?? []); },
      getVehicleSetting(vehicleEId, setting, returnDefaultIfNotOverridden = true) {
        const v = w.vehicles.get(vehicleEId);
        if (v?.settings.has(setting)) return clone(v.settings.get(setting));
        return returnDefaultIfNotOverridden ? clone(SPEC.vehicleSettings[setting]?.default ?? null) : undefined;
      },
      setVehicleSetting(vehicleId, setting, value) {
        const v = w.vehicles.get(vehicleId);
        if (!v) return;
        let val = value;
        if (setting === 'width') [val] = w._capPhysicsDim(val, undefined, 'api.setVehicleSetting');
        if (setting === 'height') [, val] = w._capPhysicsDim(undefined, val, 'api.setVehicleSetting');
        v.settings.set(setting, clone(val));
      },
      setPlayerVehicle(playerId, vehicleId, seatIdx) {
        const p = w.players.get(playerId);
        const v = w.vehicles.get(vehicleId);
        if (!p || !v) return false;
        if (p.inVehicleId) w._detachPlayerFromVehicle(p);
        const slot = seatIdx !== undefined ? seatIdx : v.seats.findIndex((s) => s === null);
        if (slot < 0 || slot >= v.seats.length || v.seats[slot] !== null) return false;
        v.seats[slot] = playerId;
        p.inVehicleId = vehicleId;
        p.vehicleSeatIdx = slot;
        p.pose = 'driving';
        w.fireCallback('onPlayerEnteredVehicle', [playerId, vehicleId, slot]);
        return true;
      },
      exitPlayerVehicle(playerId) {
        const p = w.players.get(playerId);
        if (!p || !p.inVehicleId) return false;
        w._detachPlayerFromVehicle(p);
        return true;
      },

      // --- Mesh Entities, Throwables & Audio Entities (exact 400 / 100 / 100 caps!) ---
      attemptCreateMeshEntity(meshType, opts = {}, name = '', physicsOptions = null, initiatorId = null) {
        const doPhysics = !!physicsOptions?.doPhysics;
        if (doPhysics && w.countPhysicsMeshes() >= LIMITS.maxPhysicsMeshesAndThrowables) {
          w._recordWarning(`attemptCreateMeshEntity returned null: reached ${LIMITS.maxPhysicsMeshesAndThrowables} physics mesh/throwable limit.`, 'mesh');
          return null;
        }
        if (!doPhysics && w.countNonPhysicsMeshes() >= LIMITS.maxNonPhysicsMeshesAndAudio) {
          w._recordWarning(`attemptCreateMeshEntity returned null: reached ${LIMITS.maxNonPhysicsMeshesAndAudio} non-physics mesh/audio limit.`, 'mesh');
          return null;
        }
        const phys = physicsOptions ? clone(physicsOptions) : null;
        if (phys) {
          const [cw, ch] = w._capPhysicsDim(phys.width, phys.height, 'api.attemptCreateMeshEntity');
          if (cw !== undefined) phys.width = cw;
          if (ch !== undefined) phys.height = ch;
        }
        const id = w._genId('mesh');
        const rec = {
          id,
          type: 'Mesh',
          meshType,
          name: name || '',
          opts: clone(opts || {}),
          doPhysics,
          physicsOptions: phys,
          initiatorId,
          pos: [0, 0, 0],
          vel: [0, 0, 0],
          rot: [0, 0, 0],
          heading: 0,
          particleSystems: null,
          nodeAttachments: new Map(),
          animations: [],
        };
        w.entities.set(id, rec);
        w.meshes.set(id, rec);
        w.fireCallback('onCreateBloxdMeshEntity', [id, meshType, initiatorId]);
        return id;
      },
      updateMeshEntity(eId, meshType, opts) {
        const m = w.meshes.get(eId);
        if (!m) return;
        m.meshType = meshType;
        m.opts = clone(opts || {});
      },
      deleteMeshEntity(eId) { return w.meshes.has(eId) ? w.rawApi.deleteEntity(eId) : false; },
      updateMeshParticleSystems(updates) {
        if (!updates || typeof updates !== 'object') return;
        for (const [eId, nodeMap] of Object.entries(updates)) {
          const m = w.meshes.get(eId);
          if (m) m.particleSystems = { ...(m.particleSystems || {}), ...clone(nodeMap) };
        }
      },
      updateEntityNodeMeshAttachment(eId, node, meshType, opts, offset, rotation) {
        const e = w.entities.get(eId);
        if (!e) return;
        e.nodeAttachments = e.nodeAttachments || new Map();
        if (!meshType) e.nodeAttachments.delete(node);
        else e.nodeAttachments.set(node, { meshType, opts: clone(opts), offset: clone(offset), rotation: clone(rotation) });
      },
      attemptCreateThrowable(throwerId, itemName, pos, vel, opts = {}) {
        if (w.countPhysicsMeshes() >= LIMITS.maxPhysicsMeshesAndThrowables) return null;
        const id = w._genId('thr');
        const rec = {
          id,
          type: 'Throwable',
          name: itemName,
          throwerId,
          pos: Array.isArray(pos) ? pos.slice(0, 3) : [0, 0, 0],
          vel: Array.isArray(vel) ? vel.slice(0, 3) : [0, 0, 0],
          rot: [0, 0, 0],
          opts: clone(opts),
        };
        w.entities.set(id, rec);
        w.throwables.set(id, rec);
        w.fireCallback('onPlayerUsedThrowable', [throwerId, itemName, id]);
        return id;
      },
      deleteThrowable(eId) { return w.throwables.has(eId) ? w.rawApi.deleteEntity(eId) : false; },
      attemptCreateAudioEntity(soundName, opts = {}) {
        if (w.countNonPhysicsMeshes() >= LIMITS.maxNonPhysicsMeshesAndAudio) return null;
        const id = w._genId('aud');
        const rec = { id, type: 'Audio', name: soundName, soundName, opts: clone(opts), pos: clone(opts?.pos || [0, 0, 0]), vel: [0, 0, 0], rot: [0, 0, 0] };
        w.entities.set(id, rec);
        w.audioEntities.set(id, rec);
        return id;
      },
      updateAudioEntity(eId, opts) {
        const a = w.audioEntities.get(eId);
        if (a) Object.assign(a.opts, clone(opts || {}));
      },
      deleteAudioEntity(eId) { return w.audioEntities.has(eId) ? w.rawApi.deleteEntity(eId) : false; },

      // --- Client Options & Other-Entity Settings ---
      setClientOption(pid, option, value) {
        const p = w.players.get(pid);
        if (!p) return;
        const prev = p.clientOptions[option];
        if (JSON.stringify(prev) === JSON.stringify(value)) return;
        p.clientOptions[option] = clone(value);
        w.fireCallback('onClientOptionUpdated', [pid, option, prev, clone(value)]);
      },
      getClientOption(pid, option) {
        const p = w.players.get(pid);
        return p ? clone(p.clientOptions[option] ?? null) : null;
      },
      setClientOptions(pid, optionsObj) {
        if (!optionsObj || typeof optionsObj !== 'object') return;
        for (const [k, v] of Object.entries(optionsObj)) w.rawApi.setClientOption(pid, k, v);
      },
      setClientOptionToDefault(pid, option) {
        const defs = buildClientOptionDefaults();
        w.rawApi.setClientOption(pid, option, defs[option] ?? null);
      },
      setOtherEntitySetting(viewerId, targetId, setting, value) {
        w._getOtherSettingMap(viewerId, targetId).set(setting, clone(value));
      },
      setOtherEntitySettings(viewerId, targetId, settingsObj) {
        if (!settingsObj || typeof settingsObj !== 'object') return;
        const m = w._getOtherSettingMap(viewerId, targetId);
        for (const [k, v] of Object.entries(settingsObj)) m.set(k, clone(v));
      },
      getOtherEntitySetting(viewerId, targetId, setting) {
        const m = w.otherEntitySettings.get(`${viewerId}->${targetId}`);
        if (m && m.has(setting)) return clone(m.get(setting));
        return buildEntitySettingDefaults()[setting] ?? null;
      },
      setOtherEntitySettingToDefault(viewerId, targetId, setting) {
        w.otherEntitySettings.get(`${viewerId}->${targetId}`)?.delete(setting);
      },
      setTargetedPlayerSettingForEveryone(targetId, setting, value, includeNewJoiners = false) {
        for (const pid of w.players.keys()) {
          w._getOtherSettingMap(pid, targetId).set(setting, clone(value));
        }
        if (includeNewJoiners) {
          let r = w.targetForEveryoneRules.get(targetId);
          if (!r) { r = new Map(); w.targetForEveryoneRules.set(targetId, r); }
          r.set(setting, clone(value));
        }
      },
      setEveryoneSettingForPlayer(viewerId, setting, value, includeNewJoiners = false) {
        for (const e of w.entities.values()) {
          if (e.id === viewerId) continue;
          if (e.type === 'Player' || e.type === 'Mob' || (e.type === 'Mesh' && e.meshType === 'Person')) {
            w._getOtherSettingMap(viewerId, e.id).set(setting, clone(value));
          }
        }
        if (includeNewJoiners) {
          let r = w.everyoneForPlayerRules.get(viewerId);
          if (!r) { r = new Map(); w.everyoneForPlayerRules.set(viewerId, r); }
          r.set(setting, clone(value));
        }
      },

      // --- Chat, HUD, UI Requests, QTEs, Audio & Particles ---
      sendMessage(pid, message, style) {
        w.chatMessages.push({ tick: w.tickCount, to: pid, message: clone(message), style: clone(style) });
      },
      broadcastMessage(message, style) {
        w.chatMessages.push({ tick: w.tickCount, to: '*', message: clone(message), style: clone(style) });
      },
      sendFlyingMiddleMessage(pid, message, distanceFromAction, durationMs) {
        w.uiEvents.push({ tick: w.tickCount, type: 'flyingMiddle', pid, message: clone(message), distanceFromAction, durationMs });
      },
      queueMiddleTextUpper(pid, message, durationMs) {
        w.uiEvents.push({ tick: w.tickCount, type: 'middleUpper', pid, message: clone(message), durationMs });
      },
      queueMiddleTextLower(pid, message, durationMs) {
        w.uiEvents.push({ tick: w.tickCount, type: 'middleLower', pid, message: clone(message), durationMs });
      },
      queueCrosshairText(pid, message, durationMs) {
        w.uiEvents.push({ tick: w.tickCount, type: 'crosshairText', pid, message: clone(message), durationMs });
      },
      sendTopRightHelper(pid, icon, text, opts) {
        w.uiEvents.push({ tick: w.tickCount, type: 'topRightHelper', pid, icon, text: clone(text), opts: clone(opts) });
      },
      sendHitmarker(pid, opts) {
        w.uiEvents.push({ tick: w.tickCount, type: 'hitmarker', pid, opts: clone(opts) });
      },
      initiateMiddleScreenBar(pid, opts) {
        const p = w.players.get(pid);
        if (p) p.middleBar = { ...clone(opts || {}), progress: 0 };
      },
      progressBarUpdate(pid, fraction, opts) {
        const p = w.players.get(pid);
        if (p) p.middleBar = { ...(p.middleBar || {}), progress: fraction, ...(opts ? clone(opts) : {}) };
      },
      removeMiddleScreenBar(pid) {
        const p = w.players.get(pid);
        if (p) p.middleBar = null;
      },
      setDirectionArrow(pid, targetPos, opts) {
        const p = w.players.get(pid);
        if (p) p.directionArrow = { targetPos: clone(targetPos), opts: clone(opts) };
      },
      clearDirectionArrow(playerId, id = null) {
        const p = w.players.get(playerId);
        if (!p) return;
        if (id === null || p.directionArrow?.id === id) p.directionArrow = null;
      },
      addUiRequest(pid, req) {
        const p = w.players.get(pid);
        const id = req?.id || `ui_${w._nextUiReqNum++}`;
        if (p) p.uiRequests.set(id, { id, kind: 'request', ...clone(req) });
        w.uiEvents.push({ tick: w.tickCount, type: 'addUiRequest', pid, id, req: clone(req) });
        return id;
      },
      addUiRequestPopup(pid, req) {
        const p = w.players.get(pid);
        const id = req?.id || `popup_${w._nextUiReqNum++}`;
        if (p) p.uiRequests.set(id, { id, kind: 'popup', ...clone(req) });
        w.uiEvents.push({ tick: w.tickCount, type: 'addUiRequestPopup', pid, id, req: clone(req) });
        return id;
      },
      deleteUiRequest(pid, id) { return !!w.players.get(pid)?.uiRequests.delete(id); },
      addQTE(pid, qteParams) {
        const p = w.players.get(pid);
        const id = `qte_${w._nextQteNum++}`;
        if (p) {
          p.activeQtes.set(id, {
            id,
            params: clone(qteParams),
            progress: qteParams?.parameters?.progressStartValue ?? 30,
            startedAt: w.timeMs,
          });
        }
        return id;
      },
      deleteQTE(pid, qteId) {
        const p = w.players.get(pid);
        if (!p) return false;
        if (qteId) return p.activeQtes.delete(qteId);
        p.activeQtes.clear();
        return true;
      },
      hasActiveQTE(playerId) {
        const p = w.players.get(playerId);
        return p ? p.activeQtes.size > 0 : false;
      },
      playSound(pid, soundName, volume = 1, rate = 1, posSettings) {
        const matches = resolveSoundMatches(soundName);
        const resolved = matches.length ? matches[0] : soundName;
        w.soundsPlayed.push({ tick: w.tickCount, to: pid, soundName, resolved, volume, rate, posSettings: clone(posSettings) });
      },
      broadcastSound(soundName, volume = 1, rate = 1, posSettings, exceptPlayerId) {
        const matches = resolveSoundMatches(soundName);
        const resolved = matches.length ? matches[0] : soundName;
        w.soundsPlayed.push({ tick: w.tickCount, to: '*', except: exceptPlayerId ?? null, soundName, resolved, volume, rate, posSettings: clone(posSettings) });
      },
      playClientPredictedSound(pid, soundName, volume = 1, rate = 1, posSettings) {
        w.rawApi.playSound(pid, soundName, volume, rate, posSettings);
      },
      playParticleEffect(opts, onlyForPlayerId) {
        w.particlesPlayed.push({ tick: w.tickCount, to: onlyForPlayerId ?? '*', opts: clone(opts) });
      },

      // --- Shops & Currencies ---
      configureShopCategory(categoryKey, config) { w.shopCategories.set(categoryKey, clone(config)); },
      configureShopCategoryForPlayer(pid, categoryKey, config) { w.playerShopCategories.set(`${pid}:${categoryKey}`, clone(config)); },
      createShopItem(categoryKey, itemKey, item) { w.shopItems.set(`${categoryKey}:${itemKey}`, clone(item)); },
      createShopItemForPlayer(pid, categoryKey, itemKey, item) { w.playerShopItems.set(`${pid}:${categoryKey}:${itemKey}`, clone(item)); },
      updateShopItem(categoryKey, itemKey, patch) {
        const k = `${categoryKey}:${itemKey}`;
        w.shopItems.set(k, { ...(w.shopItems.get(k) || {}), ...clone(patch) });
      },
      updateShopItemForPlayer(pid, categoryKey, itemKey, patch) {
        const k = `${pid}:${categoryKey}:${itemKey}`;
        w.playerShopItems.set(k, { ...(w.playerShopItems.get(k) || w.shopItems.get(`${categoryKey}:${itemKey}`) || {}), ...clone(patch) });
      },
      deleteShopItem(categoryKey, itemKey) { return w.shopItems.delete(`${categoryKey}:${itemKey}`); },
      resetShopItemForPlayer(pid, categoryKey, itemKey) {
        if (itemKey) w.playerShopItems.delete(`${pid}:${categoryKey}:${itemKey}`);
        else {
          for (const k of [...w.playerShopItems.keys()]) {
            if (k.startsWith(`${pid}:${categoryKey}:`)) w.playerShopItems.delete(k);
          }
        }
      },
      openShop(pid, categoryKey) {
        w.uiEvents.push({ tick: w.tickCount, type: 'openShop', pid, categoryKey: categoryKey ?? null });
        w.fireCallback('onPlayerToggledShopMenu', [pid, true]);
      },
      sendOverShopInfo(pid, info) { w.uiEvents.push({ tick: w.tickCount, type: 'shopInfo', pid, info: clone(info) }); },
      showShopTutorial(pid) { w.uiEvents.push({ tick: w.tickCount, type: 'shopTutorial', pid }); },
      setCurrency(playerId, currencyId, info = {}) {
        const k = `${playerId}:${currencyId}`;
        w.currencies.set(k, clone(info || {}));
        if (!w.playerCurrencies.has(k)) {
          w.playerCurrencies.set(k, Number(info?.initialAmount ?? 0));
        }
      },
      deleteCurrency(playerId, currencyId) {
        const k = `${playerId}:${currencyId}`;
        w.currencies.delete(k);
        w.playerCurrencies.delete(k);
      },
      getCurrencyAmount(playerId, currencyId) {
        const k = `${playerId}:${currencyId}`;
        return w.playerCurrencies.has(k) ? w.playerCurrencies.get(k) : null;
      },
      setCurrencyAmount(playerId, currencyId, amount, subtext) {
        const k = `${playerId}:${currencyId}`;
        w.playerCurrencies.set(k, Number(amount));
        if (subtext !== undefined) {
          w.uiEvents.push({ tick: w.tickCount, type: 'currencySubtext', playerId, currencyId, subtext });
        }
      },
      giveCurrencyAmount(playerId, currencyId, amount) {
        const k = `${playerId}:${currencyId}`;
        const cur = w.playerCurrencies.get(k) ?? 0;
        w.playerCurrencies.set(k, cur + Number(amount));
      },

      // --- Persistent Lobby DB & Player DB ---
      getLobbyDbValue(key) { return clone(w.lobbyDb.has(key) ? w.lobbyDb.get(key) : null); },
      setLobbyDbValue(key, val) {
        if (val === undefined) w.lobbyDb.delete(key);
        else w.lobbyDb.set(key, clone(val));
      },
      deleteLobbyDbValue(key) { return w.lobbyDb.delete(key); },
      deleteAllLobbyDbValues() { w.lobbyDb.clear(); },
      getPlayerDbValue(pidOrDb, key) {
        const db = w.playerDb.get(dbKeyForPlayer(pidOrDb));
        return db && db.has(key) ? clone(db.get(key)) : null;
      },
      setPlayerDbValue(pidOrDb, key, val) {
        const id = dbKeyForPlayer(pidOrDb);
        let db = w.playerDb.get(id);
        if (!db) { db = new Map(); w.playerDb.set(id, db); }
        if (val === undefined) db.delete(key);
        else db.set(key, clone(val));
      },
      deletePlayerDbValue(pidOrDb, key) { return !!w.playerDb.get(dbKeyForPlayer(pidOrDb))?.delete(key); },
      deleteAllPlayerDbValues(pidOrDb) { w.playerDb.get(dbKeyForPlayer(pidOrDb))?.clear(); },
    };
  }

  _buildApiProxy() {
    const w = this;
    const raw = this.rawApi;
    const cache = new Map();

    return new Proxy(raw, {
      get(target, prop) {
        if (typeof prop !== 'string') return Reflect.get(target, prop);
        if (prop === 'ownerDbId') return w.ownerDbId;

        // Deprecated alias bridge with warning
        if (prop in SPEC.meta.deprecatedDbAliases) {
          const replacement = SPEC.meta.deprecatedDbAliases[prop];
          return (...args) => {
            w._recordWarning(`api.${prop}() is deprecated casing — use api.${replacement}() instead.`);
            return w.api[replacement](...args);
          };
        }

        if (!(prop in target)) {
          if (prop === 'then' || prop === 'toJSON' || prop === 'valueOf' || prop === 'toString' || prop === 'constructor') {
            return undefined;
          }
          const sugg = fuzzySuggest(prop, API_METHOD_NAMES, 4);
          return () => {
            const msg = `api.${prop} is not a function.${sugg.length ? ` Did you mean: ${sugg.join(', ')}?` : ''}`;
            w._recordError(`TypeError: ${msg}`, 'api');
            throw new TypeError(msg);
          };
        }

        if (cache.has(prop)) return cache.get(prop);
        const wrapped = (...args) => {
          if (w.validationMode !== 'lenient') {
            const { errors, warnings } = validateApiCall(prop, args, w);
            for (const wn of warnings) w._recordWarning(wn, `api.${prop}`);
            if (errors.length) {
              for (const er of errors) w._recordError(er, `api.${prop}`);
              if (w.validationMode === 'strict') {
                const err = new TypeError(errors[0]);
                w._recordTrace(prop, args, undefined, errors[0]);
                throw err;
              }
            }
          }
          try {
            const res = target[prop].apply(target, args);
            w._recordTrace(prop, args, res);
            return res;
          } catch (err) {
            w._recordError(`api.${prop} runtime error: ${err?.message || err}`, `api.${prop}`);
            w._recordTrace(prop, args, undefined, String(err?.message || err));
            throw err;
          }
        };
        cache.set(prop, wrapped);
        return wrapped;
      },
      ownKeys() {
        return ['ownerDbId', ...Object.keys(raw).filter((k) => k !== 'ownerDbId')];
      },
      getOwnPropertyDescriptor(target, prop) {
        if (prop in target) return { enumerable: true, configurable: true, value: this.get(target, prop) };
        return undefined;
      },
    });
  }

  // ---- Snapshot helpers ----
  getSummary() {
    return {
      worldName: this.name,
      lobbyName: this.lobbyName,
      terrain: this.terrain,
      validationMode: this.validationMode,
      tickCount: this.tickCount,
      elapsedMs: this.elapsedMs,
      timeMs: this.timeMs,
      players: this.players.size,
      mobs: this.mobs.size,
      vehicles: this.vehicles.size,
      meshes: this.meshes.size,
      throwables: this.throwables.size,
      audioEntities: this.audioEntities.size,
      itemDrops: this.itemDrops.size,
      modifiedBlocks: this.blocks.size,
      blockDataEntries: this.blockData.size,
      registeredSchematics: [...this.schematics.keys()],
      registeredCallbacks: [...this.userCallbacks.keys()].sort(),
      loadedPlugins: [...this.loadedPlugins].sort(),
      logs: this.logs.length,
      chatMessages: this.chatMessages.length,
      soundsPlayed: this.soundsPlayed.length,
      particlesPlayed: this.particlesPlayed.length,
      warnings: this.warnings.length,
      errors: this.errors.length,
    };
  }
}

function safePreview(v, depth = 0) {
  if (v === null || v === undefined || typeof v === 'number' || typeof v === 'boolean') return v;
  if (typeof v === 'string') return v.length > 100 ? v.slice(0, 100) + '…' : v;
  if (depth >= 2) return Array.isArray(v) ? `[Array(${v.length})]` : '{Object}';
  if (Array.isArray(v)) {
    return v.length > 8 ? [...v.slice(0, 8).map((x) => safePreview(x, depth + 1)), `…+${v.length - 8}`] : v.map((x) => safePreview(x, depth + 1));
  }
  if (typeof v === 'object') {
    const out = {};
    const keys = Object.keys(v);
    for (const k of keys.slice(0, 8)) out[k] = safePreview(v[k], depth + 1);
    if (keys.length > 8) out._more = keys.length - 8;
    return out;
  }
  return String(v);
}
