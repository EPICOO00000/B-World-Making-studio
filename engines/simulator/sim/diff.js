// Clean-room World Diff & Visual Pixel-Diff Engine for Bloxd.io Simulator (MIT License).
// Compares two snapshots (or live worlds) across blocks, meshes, players, mobs, vehicles,
// currencies, lobbyDb/playerDb, events, errors — plus generates a 3-panel pixel-diff PNG!
import { decodePng } from './png-decode.js';
import { encodeRgbPng } from './renderer.js';

function pairsToMap(arr) {
  return new Map(Array.isArray(arr) ? arr : []);
}

function vecDist(a = [0, 0, 0], b = [0, 0, 0]) {
  return Math.hypot((a[0] || 0) - (b[0] || 0), (a[1] || 0) - (b[1] || 0), (a[2] || 0) - (b[2] || 0));
}

function eqJson(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function diffSnapshots(snapA, snapB, opts = {}) {
  const maxSamples = Math.max(5, Math.min(200, opts.maxSamples ?? 30));
  const posEps = opts.posEpsilon ?? 1e-3;
  const r4 = (n) => Number(n.toFixed(4));

  // 1. Blocks diff
  const blocksA = pairsToMap(snapA.blocks);
  const blocksB = pairsToMap(snapB.blocks);
  const blocksAdded = [], blocksRemoved = [], blocksChanged = [];
  for (const [k, v] of blocksB.entries()) {
    if (!blocksA.has(k)) blocksAdded.push({ pos: k, block: v });
    else if (blocksA.get(k) !== v) blocksChanged.push({ pos: k, before: blocksA.get(k), after: v });
  }
  for (const [k, v] of blocksA.entries()) {
    if (!blocksB.has(k)) blocksRemoved.push({ pos: k, block: v });
  }

  // 2. Meshes diff (position/rotation drift & color/opt mutations)
  const meshesA = pairsToMap(snapA.meshes);
  const meshesB = pairsToMap(snapB.meshes);
  const meshesAdded = [], meshesRemoved = [], meshesMoved = [], meshesModified = [];
  let maxMeshDrift = 0;
  for (const [id, m] of meshesB.entries()) {
    if (!meshesA.has(id)) {
      meshesAdded.push({ id, meshType: m.meshType, name: m.name || '', pos: m.pos });
    } else {
      const prev = meshesA.get(id);
      const dPos = vecDist(prev.pos, m.pos);
      const dRot = vecDist(prev.rot, m.rot);
      if (dPos > posEps || dRot > posEps) {
        if (dPos > maxMeshDrift) maxMeshDrift = dPos;
        meshesMoved.push({ id, name: m.name || '', posDelta: r4(dPos), rotDelta: r4(dRot), beforePos: prev.pos, afterPos: m.pos });
      }
      if (!eqJson(prev.opts, m.opts)) {
        meshesModified.push({ id, name: m.name || '', meshType: m.meshType });
      }
    }
  }
  for (const [id, m] of meshesA.entries()) {
    if (!meshesB.has(id)) meshesRemoved.push({ id, meshType: m.meshType, name: m.name || '' });
  }

  // 3. Players diff (HP, shield, alive, pos drift, gamemode, inventory, clientOptions)
  const plA = pairsToMap(snapA.players);
  const plB = pairsToMap(snapB.players);
  const playersAdded = [], playersRemoved = [], playersChanged = [];
  for (const [id, p] of plB.entries()) {
    if (!plA.has(id)) {
      playersAdded.push({ id, name: p.name, pos: p.pos });
      continue;
    }
    const prev = plA.get(id);
    const delta = {};
    if (prev.health !== p.health) delta.health = { before: prev.health, after: p.health, diff: (p.health ?? 0) - (prev.health ?? 0) };
    if ((prev.shield ?? 0) !== (p.shield ?? 0)) delta.shield = { before: prev.shield ?? 0, after: p.shield ?? 0 };
    if (prev.alive !== p.alive) delta.alive = { before: prev.alive, after: p.alive };
    if (prev.gamemode !== p.gamemode) delta.gamemode = { before: prev.gamemode, after: p.gamemode };
    const dp = vecDist(prev.pos, p.pos);
    if (dp > posEps) delta.position = { before: prev.pos, after: p.pos, distance: r4(dp) };
    if (!eqJson(prev.inventory, p.inventory)) {
      const summarizeInv = (inv) => {
        const m = Object.create(null);
        for (const it of inv || []) if (it && it.name) m[it.name] = (m[it.name] || 0) + (it.amount ?? 1);
        return m;
      };
      const ia = summarizeInv(prev.inventory), ib = summarizeInv(p.inventory);
      const itemDiffs = {};
      for (const nm of new Set([...Object.keys(ia), ...Object.keys(ib)])) {
        if ((ia[nm] || 0) !== (ib[nm] || 0)) itemDiffs[nm] = { before: ia[nm] || 0, after: ib[nm] || 0, diff: (ib[nm] || 0) - (ia[nm] || 0) };
      }
      if (Object.keys(itemDiffs).length) delta.inventory = itemDiffs;
    }
    const optDiffs = {};
    const coA = prev.clientOptions || {}, coB = p.clientOptions || {};
    for (const k of new Set([...Object.keys(coA), ...Object.keys(coB)])) {
      if (!eqJson(coA[k], coB[k])) optDiffs[k] = { before: coA[k], after: coB[k] };
    }
    if (Object.keys(optDiffs).length) delta.clientOptions = optDiffs;
    if (Object.keys(delta).length) playersChanged.push({ id, name: p.name, changes: delta });
  }
  for (const [id, p] of plA.entries()) {
    if (!plB.has(id)) playersRemoved.push({ id, name: p.name });
  }

  // 4. Lobby DB diff
  const dbA = pairsToMap(snapA.lobbyDb);
  const dbB = pairsToMap(snapB.lobbyDb);
  const lobbyDbChanged = {};
  for (const k of new Set([...dbA.keys(), ...dbB.keys()])) {
    if (!eqJson(dbA.get(k), dbB.get(k))) lobbyDbChanged[k] = { before: dbA.get(k), after: dbB.get(k) };
  }

  // 5. Currencies diff
  const cA = pairsToMap(snapA.playerCurrencies);
  const cB = pairsToMap(snapB.playerCurrencies);
  const currencyChanges = {};
  for (const pid of new Set([...cA.keys(), ...cB.keys()])) {
    const ma = cA.get(pid) || {}, mb = cB.get(pid) || {};
    for (const cid of new Set([...Object.keys(ma), ...Object.keys(mb)])) {
      const va = ma[cid]?.amount ?? null, vb = mb[cid]?.amount ?? null;
      if (va !== vb) currencyChanges[`${pid}:${cid}`] = { before: va, after: vb, diff: (vb ?? 0) - (va ?? 0) };
    }
  }

  // 6. Mobs & Vehicles count/position diffs
  const mobsA = pairsToMap(snapA.mobs), mobsB = pairsToMap(snapB.mobs);
  const vehA = pairsToMap(snapA.vehicles), vehB = pairsToMap(snapB.vehicles);

  // 7. Logs / chat / errors / warnings counts if present on snapshot
  const chatA = snapA.chatMessages?.length ?? 0, chatB = snapB.chatMessages?.length ?? 0;
  const errA = snapA.errors?.length ?? 0, errB = snapB.errors?.length ?? 0;
  const warnA = snapA.warnings?.length ?? 0, warnB = snapB.warnings?.length ?? 0;
  const sndA = snapA.soundsPlayed?.length ?? 0, sndB = snapB.soundsPlayed?.length ?? 0;
  const ptA = snapA.particlesPlayed?.length ?? 0, ptB = snapB.particlesPlayed?.length ?? 0;

  const hasChanges = Boolean(
    blocksAdded.length || blocksRemoved.length || blocksChanged.length ||
    meshesAdded.length || meshesRemoved.length || meshesMoved.length || meshesModified.length ||
    playersAdded.length || playersRemoved.length || playersChanged.length ||
    Object.keys(lobbyDbChanged).length || Object.keys(currencyChanges).length ||
    mobsA.size !== mobsB.size || vehA.size !== vehB.size ||
    chatA !== chatB || errA !== errB || warnA !== warnB || sndA !== sndB || ptA !== ptB,
  );

  return {
    hasChanges,
    clock: {
      tickBefore: snapA.tickCount ?? 0,
      tickAfter: snapB.tickCount ?? 0,
      tickDelta: (snapB.tickCount ?? 0) - (snapA.tickCount ?? 0),
      elapsedMsDelta: (snapB.elapsedMs ?? 0) - (snapA.elapsedMs ?? 0),
    },
    blocks: {
      added: blocksAdded.length,
      removed: blocksRemoved.length,
      changed: blocksChanged.length,
      samples: {
        added: blocksAdded.slice(0, maxSamples),
        removed: blocksRemoved.slice(0, maxSamples),
        changed: blocksChanged.slice(0, maxSamples),
      },
    },
    meshes: {
      totalBefore: meshesA.size,
      totalAfter: meshesB.size,
      added: meshesAdded.length,
      removed: meshesRemoved.length,
      movedOrRotated: meshesMoved.length,
      optsModified: meshesModified.length,
      maxPositionDrift: r4(maxMeshDrift),
      samples: {
        added: meshesAdded.slice(0, maxSamples),
        removed: meshesRemoved.slice(0, maxSamples),
        moved: meshesMoved.slice(0, maxSamples),
      },
    },
    players: {
      added: playersAdded,
      removed: playersRemoved,
      changed: playersChanged,
    },
    entities: {
      mobs: { before: mobsA.size, after: mobsB.size, delta: mobsB.size - mobsA.size },
      vehicles: { before: vehA.size, after: vehB.size, delta: vehB.size - vehA.size },
      itemDrops: { before: (snapA.itemDrops || []).length, after: (snapB.itemDrops || []).length },
    },
    lobbyDbChanged,
    currencyChanges,
    events: {
      chatDelta: chatB - chatA,
      soundsDelta: sndB - sndA,
      particlesDelta: ptB - ptA,
      warningsDelta: warnB - warnA,
      errorsDelta: errB - errA,
      newChat: chatB > chatA ? (snapB.chatMessages || []).slice(chatA, chatA + 15) : [],
      newErrors: errB > errA ? (snapB.errors || []).slice(errA, errA + 15) : [],
    },
  };
}

/**
 * Pure-JS 3-panel visual pixel-diff PNG: BEFORE | AFTER | DIFF HEATMAP (changed pixels lit magenta/amber).
 */
export function renderPixelDiffPng(pngBufA, pngBufB, { threshold = 8 } = {}) {
  const a = decodePng(pngBufA);
  const b = decodePng(pngBufB);
  const W = Math.min(a.width, b.width);
  const H = Math.min(a.height, b.height);
  const totalPixels = W * H;
  const outW = W * 3 + 4;
  const out = new Uint8Array(outW * H * 3);

  let changedPixels = 0;
  let sumAbsDelta = 0;

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const ia = (y * a.width + x) * 4;
      const ib = (y * b.width + x) * 4;
      const ar = a.rgba[ia], ag = a.rgba[ia + 1], ab = a.rgba[ia + 2];
      const br = b.rgba[ib], bg = b.rgba[ib + 1], bb = b.rgba[ib + 2];

      // Panel 1: BEFORE
      const o1 = (y * outW + x) * 3;
      out[o1] = ar; out[o1 + 1] = ag; out[o1 + 2] = ab;

      // Panel 2: AFTER
      const o2 = (y * outW + (W + 2 + x)) * 3;
      out[o2] = br; out[o2 + 1] = bg; out[o2 + 2] = bb;

      // Panel 3: HEATMAP
      const d = Math.max(Math.abs(ar - br), Math.abs(ag - bg), Math.abs(ab - bb));
      sumAbsDelta += (Math.abs(ar - br) + Math.abs(ag - bg) + Math.abs(ab - bb)) / 3;
      const o3 = (y * outW + (W * 2 + 4 + x)) * 3;
      if (d > threshold) {
        changedPixels++;
        const boost = Math.min(1, d / 90);
        out[o3] = Math.round(180 + 75 * boost);
        out[o3 + 1] = Math.round(45 + 165 * Math.max(0, boost - 0.5) * 2);
        out[o3 + 2] = Math.round(215 * (1 - boost * 0.6));
      } else {
        const lum = Math.round((br * 0.299 + bg * 0.587 + bb * 0.114) * 0.35);
        out[o3] = lum; out[o3 + 1] = lum; out[o3 + 2] = Math.min(255, lum + 10);
      }
    }
    // 2px cyan/dark separators
    for (const sx of [W, W + 1, W * 2 + 2, W * 2 + 3]) {
      const os = (y * outW + sx) * 3;
      out[os] = 36; out[os + 1] = 54; out[os + 2] = 78;
    }
  }

  const png = encodeRgbPng(out, outW, H);
  return {
    png,
    width: outW,
    height: H,
    panelWidth: W,
    panelHeight: H,
    totalPixels,
    changedPixels,
    changedPct: totalPixels > 0 ? Number(((changedPixels / totalPixels) * 100).toFixed(2)) : 0,
    meanRgbDelta: totalPixels > 0 ? Number((sumAbsDelta / totalPixels).toFixed(2)) : 0,
  };
}
