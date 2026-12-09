// CPU / Tick Budget Profiler for Bloxd.io World Code (MIT License).
// Measures per-tick wall time (min/avg/p95/max vs 50ms budget), API call hotspots,
// setBlock spam rates, peak entity/mesh/audio/throwable counts, and interrupt warnings.
import { performance } from 'node:perf_hooks';
import { LIMITS } from '../spec/index.js';

export function profileWorldTicks(world, opts = {}) {
  const ticks = Math.max(1, Math.min(2000, Math.floor(opts.ticks ?? 200)));
  const stepMs = opts.stepMs ?? world.tickMs ?? 50;
  const topN = Math.max(3, Math.min(30, Math.floor(opts.topApis ?? 12)));

  const prevTraceLen = world.trace.length;
  const prevErrLen = world.errors.length;
  const prevWarnLen = world.warnings.length;

  const tickTimesMs = [];
  const apiCounts = new Map();
  let peakNonPhys = 0;
  let peakPhys = 0;
  let peakEntities = 0;
  let peakSetBlockPerTick = 0;
  let totalSetBlocks = 0;
  let totalApiCalls = 0;
  let maxCallsOneTick = 0;

  // Wrap _recordTrace temporarily so we count even beyond the rolling trace buffer!
  const origRecordTrace = world._recordTrace.bind(world);
  let curTickCalls = 0;
  let curTickBlocks = 0;
  world._recordTrace = (method, args, result, error) => {
    curTickCalls++;
    totalApiCalls++;
    apiCounts.set(method, (apiCounts.get(method) || 0) + 1);
    if (method === 'setBlock' || method === 'setBlockRect' || method === 'setBlockWalls') {
      curTickBlocks++;
      totalSetBlocks++;
    }
    return origRecordTrace(method, args, result, error);
  };

  try {
    for (let i = 0; i < ticks; i++) {
      curTickCalls = 0;
      curTickBlocks = 0;
      const t0 = performance.now();
      world.stepTick(stepMs);
      const dt = performance.now() - t0;
      tickTimesMs.push(dt);

      if (curTickCalls > maxCallsOneTick) maxCallsOneTick = curTickCalls;
      if (curTickBlocks > peakSetBlockPerTick) peakSetBlockPerTick = curTickBlocks;
      const np = world.countNonPhysicsMeshes();
      const ph = world.countPhysicsMeshes();
      if (np > peakNonPhys) peakNonPhys = np;
      if (ph > peakPhys) peakPhys = ph;
      if (world.entities.size > peakEntities) peakEntities = world.entities.size;
    }
  } finally {
    world._recordTrace = origRecordTrace;
  }

  const sorted = tickTimesMs.slice().sort((a, b) => a - b);
  const sum = tickTimesMs.reduce((a, b) => a + b, 0);
  const avgMs = sum / sorted.length;
  const p95Ms = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
  const maxMs = sorted[sorted.length - 1];
  const minMs = sorted[0];
  const r3 = (n) => Number(n.toFixed(3));

  const hotspots = [...apiCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, topN)
    .map(([method, calls]) => ({
      method: `api.${method}`,
      totalCalls: calls,
      avgPerTick: r3(calls / ticks),
    }));

  const advisories = [];
  if (p95Ms > 25) advisories.push(`HIGH TICK TIME: p95=${r3(p95Ms)}ms exceeds 50% of Bloxd's 50ms (20 TPS) tick budget — risk of QuickJS interrupt!`);
  if (maxCallsOneTick > 250) advisories.push(`HIGH API CALL DENSITY: peak ${maxCallsOneTick} api.* calls in a single tick — consider caching reads or throttling every N ticks.`);
  if (peakSetBlockPerTick > 50) advisories.push(`BLOCK WRITE SPAM: peak ${peakSetBlockPerTick} block mutations/tick — batch with api.setBlockRect() or stagger across ticks.`);
  if (peakNonPhys >= LIMITS.maxNonPhysicsMeshesAndAudio * 0.9) advisories.push(`MESH CAP NEAR LIMIT: peak ${peakNonPhys}/${LIMITS.maxNonPhysicsMeshesAndAudio} non-physics meshes/audio.`);
  if (peakPhys >= LIMITS.maxPhysicsMeshesAndThrowables * 0.9) advisories.push(`PHYSICS CAP NEAR LIMIT: peak ${peakPhys}/${LIMITS.maxPhysicsMeshesAndThrowables} physics meshes/throwables.`);
  const newErrors = world.errors.length - prevErrLen;
  if (newErrors > 0) advisories.push(`${newErrors} runtime error(s) occurred during profiling.`);
  if (!advisories.length) advisories.push('Healthy tick budget: no hotspots or limit risks detected.');

  const rating = (newErrors > 0 || p95Ms > 25 || maxCallsOneTick > 500)
    ? 'risky'
    : (p95Ms > 10 || maxCallsOneTick > 150 || peakSetBlockPerTick > 25)
      ? 'moderate'
      : 'healthy';

  return {
    rating,
    ticksProfiled: ticks,
    simulatedSeconds: r3((ticks * stepMs) / 1000),
    tickBudgetMs: 50,
    wallTimeMs: {
      total: r3(sum),
      min: r3(minMs),
      avg: r3(avgMs),
      p95: r3(p95Ms),
      max: r3(maxMs),
    },
    apiActivity: {
      totalCalls: totalApiCalls,
      avgCallsPerTick: r3(totalApiCalls / ticks),
      peakCallsInOneTick: maxCallsOneTick,
      totalBlockWrites: totalSetBlocks,
      peakBlockWritesPerTick: peakSetBlockPerTick,
      hotspots,
    },
    peaks: {
      entities: peakEntities,
      nonPhysicsMeshesAndAudio: peakNonPhys,
      nonPhysicsLimit: LIMITS.maxNonPhysicsMeshesAndAudio,
      physicsMeshesAndThrowables: peakPhys,
      physicsLimit: LIMITS.maxPhysicsMeshesAndThrowables,
    },
    newErrors,
    newWarnings: world.warnings.length - prevWarnLen,
    traceEntriesAdded: world.trace.length - prevTraceLen,
    advisories,
  };
}
