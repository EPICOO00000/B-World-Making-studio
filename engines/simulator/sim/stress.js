// Clean-room Multiplayer Bot Stress Tester for Bloxd.io worlds (MIT License).
// Spawns N concurrent simulated bot players executing seeded realistic lobby churn
// (join, move, jump, chat, click, alt_action, place/break blocks, combat, shop buys, leave waves)
// and detects onPlayerLeave memory leaks, tick-budget spikes, 100-mesh culling drops & errors.
import { performance } from 'node:perf_hooks';
import { performPlayerAction } from './scenarios.js';

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function measureWorldFootprint(world) {
  return {
    players: world.players.size,
    meshes: world.meshes.size,
    mobs: world.mobs.size,
    vehicles: world.vehicles.size,
    itemDrops: world.itemDrops.size,
    throwables: world.throwables.size,
    audio: world.audioEntities?.size ?? 0,
    blocksModified: world.blocks.size,
    lobbyDbKeys: world.lobbyDb.size,
    playerDbEntries: world.playerDb.size,
    entitySettingPairs: world.otherEntitySettings.size,
    currencies: world.playerCurrencies.size,
  };
}

export function runBotStressTest(world, opts = {}) {
  const botCount = Math.max(2, Math.min(80, Math.floor(opts.bots ?? 16)));
  const ticks = Math.max(5, Math.min(2000, Math.floor(opts.ticks ?? 80)));
  const actionsPerTick = Math.max(1, Math.min(50, Math.floor(opts.actionsPerTick ?? Math.min(botCount, 8))));
  const stepMs = opts.stepMs ?? world.tickMs ?? 50;
  const seed = Number.isFinite(opts.seed) ? Math.floor(opts.seed) : 1337;
  const churnRate = Math.max(0, Math.min(0.5, opts.churnRate ?? 0.08));
  const arenaRadius = Math.max(4, Math.min(120, opts.arenaRadius ?? 20));
  const leaveAtEnd = opts.leaveAtEnd !== false;
  const restoreAfter = !!opts.restoreAfter;
  const allowedActions = Array.isArray(opts.actions) && opts.actions.length
    ? opts.actions
    : ['move', 'jump', 'chat', 'click', 'alt_action', 'place_block', 'break_block', 'attack_player', 'buy_shop_item', 'command'];

  const rng = mulberry32(seed);
  const pick = (arr) => arr[Math.floor(rng() * arr.length)];
  const snap = restoreAfter ? world.exportSnapshot('stress-before') : null;

  const baseline = measureWorldFootprint(world);
  const errStart = world.errors.length;
  const warnStart = world.warnings.length;
  const traceStart = world.trace.length;

  const botIds = [];
  const activeBots = new Set();
  const actionCounts = Object.create(null);
  let preventedCount = 0;
  let totalActions = 0;
  let waveSerial = 0;

  const sampleChats = ['gg', 'hi!', 'wait for me', 'nice hit', 'shop pls', 'lag?', 'let us go!', 'trade?'];
  const sampleCmds = ['help', 'spawn', 'stats', 'shop', 'kit'];
  const sampleBlocks = ['Stone', 'Dirt', 'Maple Wood Planks', 'Gold Block'];

  const bump = (k) => { actionCounts[k] = (actionCounts[k] || 0) + 1; };

  // Wave 1: Spawn all initial bots
  for (let i = 0; i < botCount; i++) {
    const id = `bot_${++waveSerial}`;
    const angle = (i / botCount) * Math.PI * 2;
    const dist = 2 + rng() * (arenaRadius * 0.6);
    const pos = [Number((Math.cos(angle) * dist).toFixed(2)), 0, Number((Math.sin(angle) * dist).toFixed(2))];
    performPlayerAction(world, { action: 'join', playerId: id, name: `Bot${waveSerial}`, dbId: `db_${id}`, pos });
    botIds.push(id);
    activeBots.add(id);
    bump('join');
    totalActions++;
  }

  const tickTimes = [];
  let peakPlayers = world.players.size;
  let peakMeshes = world.meshes.size;
  let peakCulledForAnyBot = 0;
  let peakMobs = world.mobs.size;
  let peakDrops = world.itemDrops.size;
  let overBudgetTicks = 0;
  const sampleFirstError = [];

  for (let t = 0; t < ticks; t++) {
    const t0 = performance.now();

    // Perform randomized concurrent bot actions
    const liveList = [...activeBots].filter((id) => world.players.has(id));
    for (let a = 0; a < actionsPerTick && liveList.length > 0; a++) {
      // Occasional disconnect/reconnect churn
      if (rng() < churnRate && liveList.length > 1) {
        const dropIdx = Math.floor(rng() * liveList.length);
        const dropId = liveList[dropIdx];
        liveList.splice(dropIdx, 1);
        if (world.players.has(dropId)) {
          performPlayerAction(world, { action: 'leave', playerId: dropId });
          activeBots.delete(dropId);
          bump('leave');
          totalActions++;
        }
        const newId = `bot_${++waveSerial}`;
        const pos = [Number(((rng() - 0.5) * arenaRadius).toFixed(2)), 0, Number(((rng() - 0.5) * arenaRadius).toFixed(2))];
        performPlayerAction(world, { action: 'join', playerId: newId, name: `Bot${waveSerial}`, dbId: `db_${newId}`, pos });
        activeBots.add(newId);
        liveList.push(newId);
        bump('join');
        totalActions++;
        continue;
      }

      const pid = pick(liveList);
      const pl = world.players.get(pid);
      if (!pl) continue;
      const act = pick(allowedActions);
      let res = null;
      try {
        switch (act) {
          case 'move': {
            const nx = Math.max(-arenaRadius, Math.min(arenaRadius, pl.pos[0] + (rng() - 0.5) * 4));
            const nz = Math.max(-arenaRadius, Math.min(arenaRadius, pl.pos[2] + (rng() - 0.5) * 4));
            res = performPlayerAction(world, { action: 'move', playerId: pid, pos: [nx, pl.pos[1], nz] });
            break;
          }
          case 'jump':
            res = performPlayerAction(world, { action: 'jump', playerId: pid });
            break;
          case 'chat':
            res = performPlayerAction(world, { action: 'chat', playerId: pid, message: pick(sampleChats) });
            break;
          case 'command':
            res = performPlayerAction(world, { action: 'command', playerId: pid, command: pick(sampleCmds) });
            break;
          case 'click':
            res = performPlayerAction(world, { action: 'click', playerId: pid });
            break;
          case 'alt_action':
            res = performPlayerAction(world, { action: 'alt_action', playerId: pid });
            break;
          case 'place_block': {
            const bx = Math.round(pl.pos[0] + (rng() - 0.5) * 4);
            const bz = Math.round(pl.pos[2] + (rng() - 0.5) * 4);
            res = performPlayerAction(world, { action: 'place_block', playerId: pid, pos: [bx, 0, bz], blockName: pick(sampleBlocks) });
            break;
          }
          case 'break_block': {
            const bx = Math.round(pl.pos[0] + (rng() - 0.5) * 4);
            const bz = Math.round(pl.pos[2] + (rng() - 0.5) * 4);
            res = performPlayerAction(world, { action: 'break_block', playerId: pid, pos: [bx, 0, bz] });
            break;
          }
          case 'attack_player': {
            const targets = liveList.filter((x) => x !== pid && world.players.get(x)?.alive !== false);
            if (targets.length) {
              res = performPlayerAction(world, { action: 'attack_player', playerId: pid, targetId: pick(targets) });
            } else {
              res = performPlayerAction(world, { action: 'click', playerId: pid });
            }
            break;
          }
          case 'buy_shop_item': {
            const items = [...world.shopItems.entries()];
            if (items.length) {
              const [fullKey, item] = pick(items);
              const [catKey, itemKey] = fullKey.includes(':') ? fullKey.split(':') : [item.categoryKey || 'default', fullKey];
              res = performPlayerAction(world, { action: 'buy_shop_item', playerId: pid, categoryKey: catKey, itemKey });
            } else {
              res = performPlayerAction(world, { action: 'jump', playerId: pid });
            }
            break;
          }
          default:
            res = performPlayerAction(world, { action: 'click', playerId: pid });
        }
        if (res?.prevented) preventedCount++;
      } catch (e) {
        if (sampleFirstError.length < 10) sampleFirstError.push(`tick ${t} ${pid}/${act}: ${e.message}`);
      }
      bump(act);
      totalActions++;
    }

    world.stepTick(stepMs);
    const dtWall = performance.now() - t0;
    tickTimes.push(dtWall);
    if (dtWall > 50) overBudgetTicks++;

    if (world.players.size > peakPlayers) peakPlayers = world.players.size;
    if (world.meshes.size > peakMeshes) peakMeshes = world.meshes.size;
    if (world.mobs.size > peakMobs) peakMobs = world.mobs.size;
    if (world.itemDrops.size > peakDrops) peakDrops = world.itemDrops.size;

    // Sample worst-case 100-mesh culling every 10 ticks
    if (world.meshes.size > 100 && t % 10 === 0) {
      const sampleBot = [...activeBots][0];
      if (sampleBot && world.players.has(sampleBot)) {
        const vis = world.getMeshVisibilityReport(sampleBot);
        if (vis.totalCulledForPlayer > peakCulledForAnyBot) peakCulledForAnyBot = vis.totalCulledForPlayer;
      }
    }
  }

  const peakFootprint = measureWorldFootprint(world);

  // Disconnect all spawned bots to detect onPlayerLeave cleanup leaks!
  if (leaveAtEnd) {
    for (const id of [...activeBots]) {
      if (world.players.has(id)) {
        performPlayerAction(world, { action: 'leave', playerId: id });
        bump('leave');
        totalActions++;
      }
      activeBots.delete(id);
    }
    world.stepTick(stepMs);
  }

  const afterLeave = measureWorldFootprint(world);
  const newErrors = world.errors.slice(errStart);
  const newWarnings = world.warnings.slice(warnStart);
  const totalApiCalls = world.trace.length - traceStart;

  const sorted = [...tickTimes].sort((a, b) => a - b);
  const sum = tickTimes.reduce((acc, v) => acc + v, 0);
  const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0;
  const avg = tickTimes.length ? sum / tickTimes.length : 0;
  const max = sorted[sorted.length - 1] ?? 0;
  const min = sorted[0] ?? 0;

  const r3 = (n) => Number(n.toFixed(3));
  const leakSuspects = [];
  if (leaveAtEnd) {
    const meshGrowth = afterLeave.meshes - baseline.meshes;
    const mobGrowth = afterLeave.mobs - baseline.mobs;
    const dropGrowth = afterLeave.itemDrops - baseline.itemDrops;
    const esGrowth = afterLeave.entitySettingPairs - baseline.entitySettingPairs;
    const lobbyDbGrowth = afterLeave.lobbyDbKeys - baseline.lobbyDbKeys;
    if (meshGrowth >= Math.max(4, Math.floor(botCount * 0.5))) {
      leakSuspects.push(`+${meshGrowth} mesh entities remained after all ${waveSerial} bots left (possible missing api.deleteEntity in onPlayerLeave).`);
    }
    if (mobGrowth >= Math.max(3, Math.floor(botCount * 0.4))) {
      leakSuspects.push(`+${mobGrowth} mobs remained after bots left.`);
    }
    if (dropGrowth >= 20) {
      leakSuspects.push(`+${dropGrowth} uncollected item drops piled up.`);
    }
    if (esGrowth >= botCount) {
      leakSuspects.push(`+${esGrowth} otherEntitySettings pair overrides remained after bots left.`);
    }
    if (lobbyDbGrowth >= botCount) {
      leakSuspects.push(`+${lobbyDbGrowth} lobbyDb keys accumulated from bot churn (consider api.setPlayerDbValue instead of unbounded lobbyDb keys).`);
    }
  }

  const advisories = [];
  if (newErrors.length > 0) advisories.push(`${newErrors.length} runtime error(s) triggered under concurrent bot load.`);
  if (overBudgetTicks > 0) advisories.push(`${overBudgetTicks}/${ticks} ticks exceeded Bloxd's 50ms (20 TPS) frame budget.`);
  if (peakCulledForAnyBot > 0) advisories.push(`Up to ${peakCulledForAnyBot} mesh entities were culled past the 100-per-kind per-player cap.`);
  if (peakMeshes > 320) advisories.push(`Peak mesh count (${peakMeshes}) approached the 400 non-physics world cap.`);
  if (leakSuspects.length) advisories.push(...leakSuspects);
  if (!advisories.length) advisories.push('Clean stress test: zero errors, zero leak signals, and healthy tick latency under concurrent load.');

  let rating = 'healthy';
  if (newErrors.length > 0 || overBudgetTicks > Math.ceil(ticks * 0.25) || p95 > 50) rating = 'critical';
  else if (newWarnings.length > 10 || leakSuspects.length > 0 || peakCulledForAnyBot > 0 || p95 > 25) rating = 'warning';

  if (snap) world.importSnapshot(snap);

  return {
    rating,
    seed,
    botsInitial: botCount,
    totalBotsSpawned: waveSerial,
    ticksSimulated: ticks,
    totalActions,
    preventedActions: preventedCount,
    actionCounts,
    totalApiCalls,
    avgApiCallsPerTick: r3(totalApiCalls / Math.max(1, ticks)),
    wallTimeMs: {
      total: r3(sum),
      min: r3(min),
      avg: r3(avg),
      p95: r3(p95),
      max: r3(max),
      overBudgetTicks,
    },
    peaks: {
      players: peakPlayers,
      meshes: peakMeshes,
      mobs: peakMobs,
      itemDrops: peakDrops,
      culledMeshesForPlayer: peakCulledForAnyBot,
    },
    footprint: { baseline, peak: peakFootprint, afterLeave },
    leakSuspects,
    newErrorCount: newErrors.length,
    newWarningCount: newWarnings.length,
    sampleErrors: [...sampleFirstError, ...newErrors.slice(0, 10).map((e) => e.message || String(e))].slice(0, 10),
    sampleWarnings: newWarnings.slice(0, 8).map((w) => w.message || String(w)),
    restoredAfter: !!snap,
    advisories,
  };
}
