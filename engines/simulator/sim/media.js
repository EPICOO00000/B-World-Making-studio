// Clean-room Sound Jingle Sequencer & Branching Dialogue-Tree Compiler (MIT License).
// Validates sounds against Bloxd's 457 official Sound Effects (+ prefix matching) and
// voices against the 8 official @plugins/dialogue voices; performs graph cycle/dead-end checks!
import { SPEC, resolveSoundMatches, fuzzySuggest } from '../spec/index.js';

const OFFICIAL_SOUNDS = SPEC.assets.soundEffects || [];
const OFFICIAL_VOICES = SPEC.meta.dialogueVoices || ['soft', 'regular', 'dark', 'high-pitched', 'gruff', 'lively', 'posh', 'mechanical'];

/** Convert semitone offset (0 = base rate 1.0) to Bloxd playback rate clamped to [0.5, 4.0]. */
export function semitoneToRate(semi) {
  return Number(Math.max(0.5, Math.min(4.0, Math.pow(2, semi / 12))).toFixed(3));
}

export const SOUND_PRESETS = {
  fanfare: {
    bpm: 136,
    description: 'Bright brass & harp victory fanfare.',
    steps: [
      { beat: 0, sound: 'bd', volume: 0.7, rate: 1.0 },
      { beat: 0, sound: 'harp_pling', volume: 0.85, semitone: 0 },
      { beat: 0.5, sound: 'harp_pling', volume: 0.85, semitone: 4 },
      { beat: 1.0, sound: 'harp_pling', volume: 0.9, semitone: 7 },
      { beat: 1.5, sound: 'trumpetFlare', volume: 0.9, rate: 1.0 },
      { beat: 1.5, sound: 'harp_pling', volume: 1.0, semitone: 12 },
      { beat: 2.5, sound: 'magicAccent1', volume: 0.65, rate: 1.1 },
    ],
  },
  victory: {
    bpm: 128,
    description: 'Arena match win chime with crowd cheer & fireworks.',
    steps: [
      { beat: 0, sound: 'levelup', volume: 0.9, rate: 1.0 },
      { beat: 0.5, sound: 'harp_pling', volume: 0.85, semitone: 4 },
      { beat: 1.0, sound: 'harp_pling', volume: 0.9, semitone: 7 },
      { beat: 1.5, sound: 'harp_pling', volume: 1.0, semitone: 12 },
      { beat: 1.75, sound: 'crowdCheer', volume: 0.75, rate: 1.0 },
      { beat: 2.25, sound: 'firecracker1', volume: 0.6, rate: 1.0 },
      { beat: 3.0, sound: 'firecracker2', volume: 0.6, rate: 1.1 },
    ],
  },
  defeat: {
    bpm: 100,
    description: 'Descending low-drum & bell defeat sting.',
    steps: [
      { beat: 0, sound: 'lowDrum1', volume: 0.8, rate: 1.0 },
      { beat: 0, sound: 'harp_pling', volume: 0.75, semitone: 0 },
      { beat: 0.75, sound: 'harp_pling', volume: 0.7, semitone: -2 },
      { beat: 1.5, sound: 'harp_pling', volume: 0.65, semitone: -5 },
      { beat: 2.25, sound: 'ominousBellHit', volume: 0.8, rate: 0.75 },
    ],
  },
  level_up: {
    bpm: 150,
    description: 'Sparkling RPG level-up arpeggio.',
    steps: [
      { beat: 0, sound: 'exp_collect', volume: 0.7, rate: 1.0 },
      { beat: 0.5, sound: 'exp_collect', volume: 0.75, rate: 1.2 },
      { beat: 1.0, sound: 'exp_collect', volume: 0.8, rate: 1.45 },
      { beat: 1.5, sound: 'exp_levelup', volume: 0.95, rate: 1.0 },
      { beat: 1.75, sound: 'magicAccent2', volume: 0.6, rate: 1.15 },
    ],
  },
  shop_buy: {
    bpm: 160,
    description: 'Crisp coin drop + cash register purchase feedback.',
    steps: [
      { beat: 0, sound: 'coinsDrop', volume: 0.75, rate: 1.15 },
      { beat: 0.5, sound: 'cashRegister', volume: 0.85, rate: 1.0 },
      { beat: 1.0, sound: 'harp_pling', volume: 0.6, semitone: 12 },
    ],
  },
  countdown: {
    bpm: 60,
    description: '3-2-1-GO match start countdown cue.',
    steps: [
      { beat: 0, sound: 'game_start_countdown_01', volume: 0.9, rate: 1.0 },
      { beat: 1, sound: 'game_start_countdown_02', volume: 0.9, rate: 1.0 },
      { beat: 2, sound: 'game_start_countdown_03', volume: 0.9, rate: 1.0 },
      { beat: 3, sound: 'game_start_countdown_final', volume: 1.0, rate: 1.0 },
    ],
  },
  spooky_chime: {
    bpm: 84,
    description: 'Atmospheric horror tension riser & ominous bell.',
    steps: [
      { beat: 0, sound: 'suspenseRiser', volume: 0.7, rate: 0.9 },
      { beat: 1.5, sound: 'ominousBellHit', volume: 0.85, rate: 0.8 },
      { beat: 3.0, sound: 'cryptWhoosh', volume: 0.6, rate: 0.85 },
      { beat: 3.5, sound: 'horrorAccent1', volume: 0.75, rate: 1.0 },
    ],
  },
  boss_intro: {
    bpm: 112,
    description: 'Heavy war-drum buildup into dramatic trumpet entrance.',
    steps: [
      { beat: 0, sound: 'lowDrum1', volume: 0.85, rate: 0.85 },
      { beat: 0.5, sound: 'lowDrum2', volume: 0.85, rate: 0.9 },
      { beat: 1.0, sound: 'bigDrumSwish1', volume: 0.9, rate: 1.0 },
      { beat: 1.5, sound: 'lowDrum3', volume: 0.95, rate: 1.0 },
      { beat: 2.0, sound: 'ominousBellHit', volume: 0.9, rate: 0.9 },
      { beat: 2.25, sound: 'trumpetNote1', volume: 0.95, rate: 0.85 },
      { beat: 3.25, sound: 'trumpetFlare', volume: 1.0, rate: 1.0 },
    ],
  },
};

export const SOUND_PRESET_IDS = Object.keys(SOUND_PRESETS);

/**
 * Compile a rhythmic sound sequence into clean Bloxd TypeScript/JS using `@plugins/helpers` timers.
 */
export function composeSoundJingle(opts = {}) {
  const presetId = opts.preset || null;
  const preset = presetId ? SOUND_PRESETS[presetId] : null;
  if (presetId && !preset) {
    throw new Error(`Unknown sound preset "${presetId}". Available: ${SOUND_PRESET_IDS.join(', ')}`);
  }
  const rawSteps = Array.isArray(opts.steps) && opts.steps.length
    ? opts.steps
    : preset
      ? preset.steps
      : SOUND_PRESETS.fanfare.steps;

  const bpm = Math.max(30, Math.min(360, Number(opts.bpm ?? preset?.bpm ?? 120)));
  const msPerBeat = 60000 / bpm;
  const target = opts.target || 'broadcast'; // 'broadcast' | 'player' | 'positional'
  const fnName = String(opts.functionName || (presetId ? `play_${presetId}` : 'playJingle')).replace(/[^A-Za-z0-9_$]/g, '_');
  const loop = !!opts.loop;
  const isTypeScript = opts.isTypeScript !== false;
  const maxHearDist = opts.maxHearDist ?? 24;

  const validation = [];
  const invalidSounds = [];
  const compiled = rawSteps.map((st, idx) => {
    const name = String(st.sound || '').trim();
    const matches = resolveSoundMatches(name);
    const exact = OFFICIAL_SOUNDS.includes(name);
    if (!matches.length) {
      invalidSounds.push({ index: idx, sound: name, suggestions: fuzzySuggest(name, OFFICIAL_SOUNDS, 4) });
    }
    const delayMs = Math.max(0, Math.round(st.delayMs !== undefined ? st.delayMs : (st.beat ?? idx * 0.5) * msPerBeat));
    const volume = Number(Math.max(0, Math.min(1, st.volume ?? 0.85)).toFixed(2));
    const rate = st.rate !== undefined
      ? Number(Math.max(0.5, Math.min(4, st.rate)).toFixed(3))
      : st.semitone !== undefined
        ? semitoneToRate(st.semitone)
        : 1.0;
    validation.push({ index: idx, sound: name, valid: matches.length > 0, exactMatch: exact, prefixMatches: matches.length });
    return { delayMs, sound: name, volume, rate };
  }).sort((a, b) => a.delayMs - b.delayMs);

  const totalDurationMs = compiled.length ? compiled[compiled.length - 1].delayMs + Math.round(msPerBeat * 0.5) : 0;

  const lines = [];
  lines.push(`// Bloxd Sound Jingle: ${fnName} (${compiled.length} cue(s), ${bpm} BPM, ~${totalDurationMs}ms)`);
  if (isTypeScript && target === 'player') lines.push(`import type { PlayerId } from "@bloxd";`);
  lines.push(`import { setTimeout, clearTimeout } from "@plugins/helpers";`);
  lines.push('');
  lines.push(`const ${fnName.toUpperCase()}_CUES = [`);
  for (const c of compiled) {
    lines.push(`  { t: ${c.delayMs}, s: ${JSON.stringify(c.sound)}, v: ${c.volume}, r: ${c.rate} },`);
  }
  lines.push(`];`);
  lines.push('');

  const sig = target === 'player'
    ? (isTypeScript ? `(playerId: PlayerId)` : `(playerId)`)
    : target === 'positional'
      ? (isTypeScript ? `(pos: [number, number, number], maxDist = ${maxHearDist})` : `(pos, maxDist = ${maxHearDist})`)
      : `()`;

  lines.push(`function ${fnName}${sig} {`);
  lines.push(`  const timers${isTypeScript ? ': number[]' : ''} = [];`);
  lines.push(`  const schedule = () => {`);
  lines.push(`    for (const c of ${fnName.toUpperCase()}_CUES) {`);
  lines.push(`      const fire = () => {`);
  if (target === 'player') {
    lines.push(`        api.playSound(playerId, c.s, c.v, c.r);`);
  } else if (target === 'positional') {
    lines.push(`        api.broadcastSound(c.s, c.v, c.r, { playerIdOrPos: pos, maxHearDist: maxDist });`);
  } else {
    lines.push(`        api.broadcastSound(c.s, c.v, c.r);`);
  }
  lines.push(`      };`);
  lines.push(`      if (c.t === 0) fire();`);
  lines.push(`      else timers.push(setTimeout(fire, c.t));`);
  lines.push(`    }`);
  if (loop) {
    lines.push(`    timers.push(setTimeout(schedule, ${Math.max(100, totalDurationMs)}));`);
  }
  lines.push(`  };`);
  lines.push(`  schedule();`);
  lines.push(`  return () => { for (const id of timers) clearTimeout(id); };`);
  lines.push(`}`);

  if (opts.triggerCommand) {
    const cmd = String(opts.triggerCommand).replace(/^\/+/, '').trim();
    lines.push('');
    lines.push(`function playerCommand(playerId${isTypeScript ? ': PlayerId' : ''}, command${isTypeScript ? ': string' : ''}) {`);
    lines.push(`  if (command.trim().toLowerCase() === ${JSON.stringify(cmd.toLowerCase())}) {`);
    if (target === 'player') lines.push(`    ${fnName}(playerId);`);
    else if (target === 'positional') lines.push(`    ${fnName}(api.getPosition(playerId) as [number, number, number]);`);
    else lines.push(`    ${fnName}();`);
    lines.push(`    return true;`);
    lines.push(`  }`);
    lines.push(`}`);
  }

  const code = lines.join('\n');
  return {
    functionName: fnName,
    preset: presetId,
    bpm,
    target,
    loop,
    cueCount: compiled.length,
    totalDurationMs,
    allSoundsValid: invalidSounds.length === 0,
    invalidSounds,
    validation,
    chars: code.length,
    lines: code.split('\n').length,
    code,
  };
}

/**
 * Compile a branching NPC dialogue / quest conversation tree into strict-mode TypeScript
 * using `@plugins/dialogue` + `customButtons` + `playerCommand` fallbacks, plus graph diagnostics!
 */
export function buildDialogueTree(opts = {}) {
  const npcName = String(opts.npcName || 'Guide').slice(0, 40);
  const startNode = opts.startNode || opts.nodes?.[0]?.id || 'start';
  const defaultVoice = OFFICIAL_VOICES.includes(opts.defaultVoice) ? opts.defaultVoice : 'regular';
  const commandPrefix = String(opts.commandPrefix || 'talk').replace(/[^a-zA-Z0-9_]/g, '').toLowerCase() || 'talk';
  const spawnNpcAt = Array.isArray(opts.spawnNpcAt) && opts.spawnNpcAt.length === 3 ? opts.spawnNpcAt : null;
  const npcSkin = opts.npcSkin || 'knight';
  const isTypeScript = opts.isTypeScript !== false;
  const nodes = Array.isArray(opts.nodes) ? opts.nodes : [];
  if (!nodes.length) throw new Error('At least one dialogue node is required in `nodes`.');

  const nodeMap = new Map();
  const duplicateIds = [];
  const invalidVoices = [];

  for (const nd of nodes) {
    if (!nd || !nd.id) throw new Error('Every dialogue node must have a non-empty `id`.');
    if (nodeMap.has(nd.id)) duplicateIds.push(nd.id);
    nodeMap.set(nd.id, nd);
    if (nd.voice && !OFFICIAL_VOICES.includes(nd.voice)) {
      invalidVoices.push({ nodeId: nd.id, voice: nd.voice, allowed: OFFICIAL_VOICES });
    }
  }

  const missingTargets = [];
  const deadEnds = [];
  if (!nodeMap.has(startNode)) missingTargets.push({ from: '<startNode>', target: startNode });

  // BFS reachability
  const reachable = new Set();
  const queue = nodeMap.has(startNode) ? [startNode] : [];
  while (queue.length) {
    const cur = queue.shift();
    if (reachable.has(cur)) continue;
    reachable.add(cur);
    const nd = nodeMap.get(cur);
    const choices = Array.isArray(nd.choices) ? nd.choices : [];
    if (!choices.length && !nd.next && !nd.end) {
      deadEnds.push(cur);
    }
    if (nd.next) {
      if (!nodeMap.has(nd.next)) missingTargets.push({ from: cur, target: nd.next });
      else if (!reachable.has(nd.next)) queue.push(nd.next);
    }
    for (const ch of choices) {
      if (ch.next) {
        if (!nodeMap.has(ch.next)) missingTargets.push({ from: `${cur} ("${ch.label}")`, target: ch.next });
        else if (!reachable.has(ch.next)) queue.push(ch.next);
      }
    }
  }
  const unreachable = [...nodeMap.keys()].filter((id) => !reachable.has(id));

  // DFS cycle detection
  const cycles = [];
  const visiting = new Set();
  const visited = new Set();
  const dfs = (id, stack) => {
    if (!nodeMap.has(id)) return;
    if (visiting.has(id)) {
      const idx = stack.indexOf(id);
      cycles.push([...stack.slice(idx), id]);
      return;
    }
    if (visited.has(id)) return;
    visiting.add(id);
    const nd = nodeMap.get(id);
    const nexts = [...(nd.next ? [nd.next] : []), ...(nd.choices || []).map((c) => c.next).filter(Boolean)];
    for (const nx of nexts) dfs(nx, [...stack, id]);
    visiting.delete(id);
    visited.add(id);
  };
  if (nodeMap.has(startNode)) dfs(startNode, []);

  // Build normalized data table for runtime
  const runtimeNodes = {};
  for (const nd of nodes) {
    runtimeNodes[nd.id] = {
      speaker: nd.speaker || npcName,
      voice: OFFICIAL_VOICES.includes(nd.voice) ? nd.voice : defaultVoice,
      line: String(nd.line || ''),
      durationMs: nd.durationMs ?? (nd.choices?.length ? 20000 : 5000),
      next: nd.next || null,
      end: !!nd.end,
      giveItem: nd.giveItem || null,
      giveCurrency: nd.giveCurrency || null,
      sound: nd.sound || null,
      choices: (nd.choices || []).map((c, i) => ({
        id: `dlg_${commandPrefix}_${nd.id}_${i}`,
        label: String(c.label || `Option ${i + 1}`),
        next: c.next || null,
        giveItem: c.giveItem || null,
        giveCurrency: c.giveCurrency || null,
        takeCurrency: c.takeCurrency || null,
        sound: c.sound || null,
      })),
    };
  }

  const tPid = isTypeScript ? ': PlayerId' : '';
  const tStr = isTypeScript ? ': string' : '';
  const code = [
    `// Branching NPC Dialogue Tree: ${npcName} (${nodes.length} nodes)`,
    `// Trigger via /${commandPrefix}${spawnNpcAt ? ' or clicking the spawned NPC mesh' : ''}, pick choices via customButtons or /${commandPrefix} <number>`,
    ...(isTypeScript ? [`import type { PlayerId } from "@bloxd";`] : []),
    `import { sayDialogue, clearDialogue } from "@plugins/dialogue";`,
    `import { setTimeout } from "@plugins/helpers";`,
    ``,
    `const DLG_START = ${JSON.stringify(startNode)};`,
    `const DLG_CMD = ${JSON.stringify(commandPrefix)};`,
    `const DLG_NODES${isTypeScript ? ': Record<string, any>' : ''} = ${JSON.stringify(runtimeNodes, null, 2)};`,
    `const dlgActive = new Map${isTypeScript ? '<PlayerId, string>' : ''}();`,
    ...(spawnNpcAt ? [
      `const dlgNpcId = api.attemptCreateMeshEntity("Person", { pose: "standing", skin: ${JSON.stringify(npcSkin)} }, ${JSON.stringify(npcName)});`,
      `if (dlgNpcId) {`,
      `  api.setPosition(dlgNpcId, ${spawnNpcAt[0]}, ${spawnNpcAt[1]}, ${spawnNpcAt[2]});`,
      `}`,
    ] : []),
    ``,
    `function applyDialogueRewards(pid${tPid}, spec${isTypeScript ? ': any' : ''}) {`,
    `  if (spec.takeCurrency) {`,
    `    const cur = api.getCurrencyAmount(pid, spec.takeCurrency.id) ?? 0;`,
    `    if (cur < spec.takeCurrency.amount) {`,
    `      api.sendMessage(pid, "Not enough " + spec.takeCurrency.id + " (need " + spec.takeCurrency.amount + ").", { color: "red" });`,
    `      return false;`,
    `    }`,
    `    api.giveCurrencyAmount(pid, spec.takeCurrency.id, -spec.takeCurrency.amount);`,
    `  }`,
    `  if (spec.giveCurrency) {`,
    `    if (api.getCurrencyAmount(pid, spec.giveCurrency.id) === null) api.setCurrency(pid, spec.giveCurrency.id, { name: spec.giveCurrency.name || spec.giveCurrency.id });`,
    `    api.giveCurrencyAmount(pid, spec.giveCurrency.id, spec.giveCurrency.amount);`,
    `  }`,
    `  if (spec.giveItem) {`,
    `    api.giveItem(pid, spec.giveItem.name, spec.giveItem.amount || 1, {});`,
    `  }`,
    `  if (spec.sound) {`,
    `    api.playSound(pid, spec.sound, 0.85, 1.0);`,
    `  }`,
    `  return true;`,
    `}`,
    ``,
    `function showDialogueNode(pid${tPid}, nodeId${tStr}) {`,
    `  const nd = DLG_NODES[nodeId];`,
    `  if (!nd) { closeDialogue(pid); return; }`,
    `  dlgActive.set(pid, nodeId);`,
    `  applyDialogueRewards(pid, nd);`,
    `  sayDialogue(pid, nd.line, { speakerName: nd.speaker, voice: nd.voice, durationMs: nd.durationMs });`,
    `  if (nd.choices && nd.choices.length > 0) {`,
    `    api.setClientOption(pid, "customButtons", nd.choices.map((c${isTypeScript ? ': any' : ''}, i${isTypeScript ? ': number' : ''}) => ({ id: c.id, label: (i + 1) + ". " + c.label })));`,
    `    const hint = nd.choices.map((c${isTypeScript ? ': any' : ''}, i${isTypeScript ? ': number' : ''}) => "/" + DLG_CMD + " " + (i + 1) + " [" + c.label + "]").join("  |  ");`,
    `    api.sendMessage(pid, hint, { color: "gold" });`,
    `  } else {`,
    `    api.setClientOption(pid, "customButtons", []);`,
    `    if (nd.next) {`,
    `      setTimeout(() => { if (dlgActive.get(pid) === nodeId) showDialogueNode(pid, nd.next); }, nd.durationMs);`,
    `    } else {`,
    `      dlgActive.delete(pid);`,
    `    }`,
    `  }`,
    `}`,
    ``,
    `function closeDialogue(pid${tPid}) {`,
    `  dlgActive.delete(pid);`,
    `  clearDialogue(pid);`,
    `  api.setClientOption(pid, "customButtons", []);`,
    `}`,
    ``,
    `function pickDialogueChoice(pid${tPid}, index${isTypeScript ? ': number' : ''}) {`,
    `  const curId = dlgActive.get(pid);`,
    `  if (!curId) return false;`,
    `  const nd = DLG_NODES[curId];`,
    `  const ch = nd?.choices?.[index];`,
    `  if (!ch) return false;`,
    `  if (!applyDialogueRewards(pid, ch)) return true;`,
    `  if (ch.next) showDialogueNode(pid, ch.next);`,
    `  else closeDialogue(pid);`,
    `  return true;`,
    `}`,
    ``,
    `function playerCommand(pid${tPid}, cmd${tStr}) {`,
    `  const parts = cmd.trim().split(/\\s+/);`,
    `  if (parts[0].toLowerCase() !== DLG_CMD) return;`,
    `  if (!parts[1]) { showDialogueNode(pid, DLG_START); return true; }`,
    `  if (parts[1].toLowerCase() === "close") { closeDialogue(pid); return true; }`,
    `  const idx = parseInt(parts[1], 10) - 1;`,
    `  if (!isNaN(idx) && pickDialogueChoice(pid, idx)) return true;`,
    `  return true;`,
    `}`,
    ``,
    `function onPlayerLeave(pid${tPid}) {`,
    `  dlgActive.delete(pid);`,
    `}`,
  ].join('\n');

  const okGraph = duplicateIds.length === 0 && missingTargets.length === 0 && invalidVoices.length === 0;
  return {
    npcName,
    startNode,
    commandPrefix,
    nodeCount: nodes.length,
    reachableCount: reachable.size,
    diagnostics: {
      ok: okGraph,
      duplicateIds,
      invalidVoices,
      missingTargets,
      unreachableNodes: unreachable,
      nonTerminalDeadEnds: deadEnds,
      cycles,
    },
    chars: code.length,
    lines: code.split('\n').length,
    code,
  };
}
