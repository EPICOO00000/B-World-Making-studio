#!/usr/bin/env node
// Clean spec extractor: converts official bloxd.io/docs/llms-full.txt snapshot into
// machine-readable src/spec/bloxd-spec.json + types/bloxd.d.ts.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const INPUT = process.argv[2] || '/tmp/bloxd_llms_full.txt';

const raw = fs.readFileSync(INPUT, 'utf8');
const lines = raw.split(/\r?\n/);

function section(startHeading, endHeading = null) {
  const i0 = lines.findIndex((l) => l === `# ${startHeading}`);
  if (i0 < 0) throw new Error(`Missing heading: # ${startHeading}`);
  const i1 = endHeading
    ? lines.findIndex((l, idx) => idx > i0 && l === `# ${endHeading}`)
    : lines.length;
  return lines.slice(i0, i1 < 0 ? lines.length : i1);
}

function splitH2(secLines) {
  const text = secLines.join('\n');
  return text.split(/\n(?=## )/).slice(1).map((block) => {
    const bLines = block.split('\n');
    return { name: bLines[0].slice(3).trim(), body: bLines.slice(1).join('\n'), lines: bLines.slice(1) };
  });
}

function unescapePipe(s) {
  return s.replace(/\\\|/g, '|').trim();
}

function splitMarkdownRow(row) {
  // Split on unescaped '|'
  const trimmed = row.trim().replace(/^\|/, '').replace(/\|$/, '');
  const cells = [];
  let cur = '';
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed[i] === '\\' && trimmed[i + 1] === '|') {
      cur += '|';
      i++;
    } else if (trimmed[i] === '|') {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += trimmed[i];
    }
  }
  cells.push(cur.trim());
  return cells;
}

function stripBackticks(s) {
  let t = s.trim();
  if (t.startsWith('`') && t.endsWith('`') && t.length >= 2) t = t.slice(1, -1).trim();
  return t;
}

function firstSentence(text, maxLen = 180) {
  const clean = text
    .replace(/```[\s\S]*?```/g, '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#') && !l.startsWith('|'))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (clean.length <= maxLen) return clean;
  return clean.slice(0, maxLen - 1).trimEnd() + '…';
}

function parseParamTable(bLines) {
  const idx = bLines.findIndex((l) => l.trim() === '### Parameters:');
  if (idx < 0) return [];
  const params = [];
  let inTable = false;
  for (let i = idx + 1; i < bLines.length; i++) {
    const l = bLines[i].trim();
    if (l.startsWith('### ')) break;
    if (!l) {
      if (inTable) break;
      continue;
    }
    if (l.startsWith('| Parameter')) { inTable = true; continue; }
    if (inTable && /^\|[\s-|]+\|$/.test(l)) continue;
    if (inTable && l.startsWith('|')) {
      const cells = splitMarkdownRow(l);
      if (cells.length >= 2) {
        let pname = cells[0].replace(/^`|`$/g, '').trim();
        const ptype = stripBackticks(unescapePipe(cells[1]));
        const pdesc = (cells[2] || '').trim();
        const isDestructured = pname.startsWith('{') && pname.endsWith('}');
        let fields = null;
        if (isDestructured) {
          fields = pname.slice(1, -1).split(',')
            .map((x) => x.trim())
            .filter(Boolean)
            .map((x) => {
              const [k, def] = x.split('=').map((y) => y.trim());
              return { name: k, optional: def !== undefined, defaultExpr: def ?? null };
            });
          pname = 'opts';
        }
        const optional = /\boptional\b|\bif omitted\b|\bdefault\b|\bdefaults to\b|\bwhen omitted\b|\bleave out\b|\bnot passed\b|\bshouldn't be passed\b/i.test(pdesc)
          || /\bundefined\b/.test(ptype)
          || pname.endsWith('?');
        params.push({
          name: pname.replace(/\?$/, ''),
          type: ptype || 'any',
          optional,
          ...(isDestructured ? { destructured: true, fields } : {}),
          ...(pdesc ? { note: pdesc.slice(0, 220) } : {}),
        });
      }
    }
  }
  return params;
}

function parseReturns(bLines) {
  const idx = bLines.findIndex((l) => l.trim() === '### Returns:');
  if (idx < 0) return { type: 'void', note: '' };
  const retLines = [];
  for (let i = idx + 1; i < bLines.length; i++) {
    const l = bLines[i].trim();
    if (l.startsWith('### ')) break;
    if (l) retLines.push(l);
  }
  if (!retLines.length) return { type: 'void', note: '' };
  const type = stripBackticks(unescapePipe(retLines[0]));
  const note = retLines.slice(1).join(' ').slice(0, 180);
  return { type: type || 'void', note };
}

// 1. Parse API Reference (252 documented methods)
const apiMethods = {};
for (const entry of splitH2(section('API Reference', 'Callbacks'))) {
  const params = parseParamTable(entry.lines);
  const ret = parseReturns(entry.lines);
  const introEnd = entry.lines.findIndex((l) => l.startsWith('### '));
  const intro = entry.lines.slice(0, introEnd < 0 ? entry.lines.length : introEnd).join('\n');
  apiMethods[entry.name] = {
    name: entry.name,
    params,
    returns: ret.type,
    ...(ret.note ? { returnNote: ret.note } : {}),
    summary: firstSentence(intro, 180),
  };
}

// Add official non-table runtime helpers documented in Getting Started / setBlock
apiMethods.log = {
  name: 'log',
  params: [{ name: 'args', type: 'any', optional: true, rest: true, note: 'Values to log to chat (same as console.log).' }],
  returns: 'void',
  summary: 'Print values to chat as a Log: message (alias of console.log).',
};
apiMethods.setOptimisations = {
  name: 'setOptimisations',
  params: [{ name: 'enabled', type: 'boolean', optional: false, note: 'Enable or disable batch setBlock optimisation.' }],
  returns: 'void',
  summary: 'Toggle bulk setBlock optimisation mode.',
};

// Apply known trailing optionality accurately based on real Bloxd.io API signatures
// (because official Markdown doc tables omit `?` markers on many optional trailing args!)
const MIN_ARGS_OVERRIDES = {
  addFollowingEntityToPlayer: 2,
  addUiRequest: 2,
  addUiRequestPopup: 2,
  animateEntity: 2,
  applyAuraChange: 2,
  applyEffect: 4,
  applyHealthChange: 2,
  applyImpulse: 4,
  applyMeleeHit: 4,
  attemptApplyDamage: 1,
  attemptCreateAudioEntity: 2,
  attemptCreateMeshEntity: 2,
  attemptCreateThrowable: 4,
  attemptSpawnMob: 4,
  attemptSpawnVehicle: 4,
  attemptWorldChangeBlock: 2,
  broadcastMessage: 1,
  broadcastSound: 3,
  calcExplosionForce: 3,
  clearInventory: 1,
  configureShopCategory: 2,
  configureShopCategoryForPlayer: 3,
  createEnchantmentAttributesForItem: 2,
  createItemDrop: 4,
  createMobHerd: 0,
  createShopItem: 3,
  createShopItemForPlayer: 4,
  deleteShopItem: 2,
  deleteUiRequest: 2,
  editItemCraftingRecipes: 3,
  findItem: 2,
  findStandardChestItem: 2,
  forceRespawn: 1,
  getBlock: 1,
  getBlockData: 1,
  getBlockId: 1,
  getBlockSolidity: 1,
  getCraftingRecipesForPlayer: 1,
  getEntitiesInRect: 2,
  getEntityHeading: 1,
  getItemStat: 3,
  getPlayerDbValue: 2,
  getPlayerIdFromDbId: 1,
  giveCurrencyAmount: 3,
  giveItem: 2,
  giveStandardChestItem: 2,
  hasItem: 2,
  initiateMiddleScreenBar: 2,
  isBlockInLoadedChunk: 1,
  kickPlayer: 1,
  killLifeform: 1,
  matchmakePlayer: 2,
  matchmakeToVariation: 2,
  openChestForPlayer: 2,
  openShop: 1,
  passifyHostility: 2,
  playClientPredictedSound: 3,
  playParticleEffect: 1,
  playSound: 3,
  progressBarUpdate: 2,
  queueCrosshairText: 2,
  queueMiddleTextLower: 2,
  queueMiddleTextUpper: 2,
  raycastForBlock: 2,
  registerAnalyticsEvent: 2,
  registerAnalyticsPlayerPosition: 2,
  removeAppliedSkin: 1,
  removeEffect: 2,
  removeFollowingEntityFromPlayer: 2,
  removeItemCraftingRecipes: 1,
  removeItemName: 3,
  removeItemNameFromStandardChest: 3,
  removeMiddleScreenBar: 1,
  resetCanChangeBlock: 2,
  resetCanChangeBlockRect: 3,
  resetCanChangeBlockType: 2,
  resetCanPickUpItem: 2,
  resetItemCraftingRecipes: 1,
  resetShopItemForPlayer: 2,
  scalePlayerMeshNodes: 2,
  sendFlyingMiddleMessage: 2,
  sendHitmarker: 1,
  sendMessage: 2,
  sendOverShopInfo: 1,
  sendTopRightHelper: 2,
  setBlock: 2,
  setBlockData: 2,
  setBlockRect: 3,
  setBlockWalls: 3,
  setCameraDirection: 2,
  setCameraZoom: 2,
  setCanChangeBlock: 2,
  setCanChangeBlockRect: 3,
  setCanChangeBlockType: 2,
  setCantChangeBlock: 2,
  setCantChangeBlockRect: 3,
  setCantChangeBlockType: 2,
  setCantPickUpItem: 2,
  setChunkAsSchematic: 3,
  setClientOption: 3,
  setClientOptions: 2,
  setClientOptionToDefault: 2,
  setCurrency: 2,
  setCurrencyAmount: 3,
  setDefaultMobSetting: 3,
  setDirectionArrow: 2,
  setEntityHeading: 2,
  setEntityRotation: 4,
  setEveryoneSettingForPlayer: 3,
  setHealth: 2,
  setItemAmount: 3,
  setItemSlot: 3,
  setItemStat: 4,
  setLifeformScale: 2,
  setLobbyDbValue: 2,
  setMobAiState: 2,
  setMobSetting: 3,
  setMoonstoneChestItemSlot: 3,
  setOtherEntitySetting: 4,
  setOtherEntitySettings: 3,
  setOtherEntitySettingToDefault: 3,
  setPlayerDbValue: 3,
  setPlayerGamemode: 2,
  setPlayerOpacity: 2,
  setPlayerOpacityForOnePlayer: 3,
  setPlayerPhysicsState: 2,
  setPlayerPose: 2,
  setPlayerVehicle: 2,
  setPosition: 2,
  setSelectedInventorySlotI: 2,
  setShieldAmount: 2,
  setStandardChestItemSlot: 3,
  setTargetedPlayerSettingForEveryone: 3,
  setTotalAura: 2,
  setVehicleSetting: 3,
  setVelocity: 2,
  setWalkThroughRect: 4,
  setWalkThroughType: 3,
  shakePlayerCamera: 2,
  showShopTutorial: 1,
  updateAudioEntity: 2,
  updateEntityNodeMeshAttachment: 2,
  updateMeshEntity: 3,
  updateMeshParticleSystems: 2,
  updateShopItem: 3,
  updateShopItemForPlayer: 4,
};

for (const [name, meta] of Object.entries(apiMethods)) {
  if (name in MIN_ARGS_OVERRIDES) {
    const min = Math.min(MIN_ARGS_OVERRIDES[name], meta.params.length);
    meta.minArgs = min;
    meta.params.forEach((p, idx) => {
      if (idx >= min) p.optional = true;
    });
  } else {
    let min = 0;
    for (let i = 0; i < meta.params.length; i++) {
      if (!meta.params[i].optional && !meta.params[i].rest) min = i + 1;
    }
    meta.minArgs = min;
  }
  meta.maxArgs = meta.params.some((p) => p.rest) ? Infinity : meta.params.length;
}

// 2. Parse Callbacks (85 callbacks)
const callbacks = {};
for (const entry of splitH2(section('Callbacks', 'Client Options'))) {
  const params = parseParamTable(entry.lines);
  const ret = parseReturns(entry.lines);
  const introEnd = entry.lines.findIndex((l) => l.startsWith('### '));
  const intro = entry.lines.slice(0, introEnd < 0 ? entry.lines.length : introEnd).join('\n');
  const controlStrings = [...ret.type.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  callbacks[entry.name] = {
    name: entry.name,
    params,
    returns: ret.type,
    ...(controlStrings.length ? { controlStrings } : {}),
    summary: firstSentence(intro, 180),
  };
}

// Helper for settings sections (Client Options, Entity Settings, Mob Settings, Vehicle Settings)
function parseSettingsSection(secLines, skipNames = new Set()) {
  const out = {};
  for (const entry of splitH2(secLines)) {
    if (skipNames.has(entry.name)) continue;
    const typeMatch = entry.body.match(/\*\*Type:\*\*\s*`([^`]+)`/);
    const defMatch = entry.body.match(/\*\*Default:\*\*\s*`([^`]+)`/);
    let defaultVal = undefined;
    let defaultRaw = defMatch ? defMatch[1].trim() : null;
    if (defaultRaw !== null) {
      if (defaultRaw === 'true') defaultVal = true;
      else if (defaultRaw === 'false') defaultVal = false;
      else if (defaultRaw === 'null') defaultVal = null;
      else if (defaultRaw === 'undefined') defaultVal = null;
      else if (/^-?\d+(\.\d+)?$/.test(defaultRaw)) defaultVal = Number(defaultRaw);
      else if ((defaultRaw.startsWith('"') && defaultRaw.endsWith('"')) || (defaultRaw.startsWith("'") && defaultRaw.endsWith("'"))) {
        defaultVal = defaultRaw.slice(1, -1);
      } else {
        try { defaultVal = JSON.parse(defaultRaw); } catch { defaultVal = defaultRaw; }
      }
    }
    const cleanBody = entry.body
      .replace(/\*\*Type:\*\*.*$/m, '')
      .replace(/\*\*Default:\*\*.*$/m, '');
    out[entry.name] = {
      name: entry.name,
      type: typeMatch ? unescapePipe(typeMatch[1]) : 'any',
      ...(defaultRaw !== null ? { defaultRaw, default: defaultVal } : {}),
      summary: firstSentence(cleanBody, 160),
    };
  }
  return out;
}

const clientOptions = parseSettingsSection(section('Client Options', 'Types'));
const entitySettings = parseSettingsSection(section('Entity Settings', 'Mob Settings'));
const mobSettings = parseSettingsSection(section('Mob Settings', 'Vehicle Settings'));
const vehicleSec = section('Vehicle Settings', 'Mesh Entities');
const vehicleSettings = parseSettingsSection(vehicleSec, new Set(['Vehicle Catalogue', 'Types Glossary']));

// Parse vehicle catalogue names
const vehicleNames = [];
const catBlock = splitH2(vehicleSec).find((e) => e.name === 'Vehicle Catalogue');
if (catBlock) {
  for (const l of catBlock.lines) {
    if (l.startsWith('| `')) {
      const firstCell = splitMarkdownRow(l)[0];
      for (const m of firstCell.matchAll(/`([^`]+)`/g)) {
        if (!vehicleNames.includes(m[1])) vehicleNames.push(m[1]);
      }
    }
  }
}

// 3. Parse Types (41 types)
const types = {};
for (const entry of splitH2(section('Types', 'Entity Settings'))) {
  const codeBlocks = [...entry.body.matchAll(/```ts\n([\s\S]*?)```/g)].map((m) => m[1].trim());
  types[entry.name] = {
    name: entry.name,
    definition: codeBlocks.join('\n\n') || '',
  };
}

// 4. Parse Particles (14 textures + 121 presets)
const particleTextures = [];
const particlePresets = [];
let seenParticleExample = false;
for (const l of section('Particles', 'Sounds & Music')) {
  if (l.startsWith('Here\'s the code') || l.startsWith('## ')) seenParticleExample = true;
  const m = l.trim().match(/^`([A-Za-z0-9_-]+)`$/);
  if (m) {
    if (!seenParticleExample) particleTextures.push(m[1]);
    else particlePresets.push(m[1]);
  }
}

// 5. Parse Sounds (457) & Songs (49)
const sndLines = section('Sounds & Music', 'Icons');
const musicIdx = sndLines.findIndex((l) => l.startsWith('## Music'));
const soundEffects = [];
const soundCategories = {};
let curCat = 'misc';
for (const l of sndLines.slice(0, musicIdx)) {
  if (l.startsWith('#### ')) {
    curCat = l.slice(5).trim();
    soundCategories[curCat] = soundCategories[curCat] || [];
  } else {
    const m = l.trim().match(/^`([A-Za-z0-9_ -]+)`$/);
    if (m && curCat !== 'misc') {
      soundEffects.push(m[1]);
      soundCategories[curCat].push(m[1]);
    }
  }
}
const songs = [];
for (const l of sndLines.slice(musicIdx)) {
  if (l.startsWith('| `')) {
    const cells = splitMarkdownRow(l);
    const title = stripBackticks(cells[0]);
    const duration = (cells[1] || '').trim();
    if (title) songs.push({ name: title, duration });
  }
}

// 6. Parse Icons (Ingame 96, FA 276, Brand 11)
const iconSec = section('Icons', 'Skins & Poses');
function extractCodeList(blockLines) {
  const items = [];
  let inCode = false;
  for (const l of blockLines) {
    if (l.trim().startsWith('```')) { inCode = !inCode; continue; }
    if (inCode && l.trim()) items.push(l.trim());
  }
  return items;
}
const iconBlocks = splitH2(iconSec);
const ingameIcons = extractCodeList((iconBlocks.find((b) => b.name.startsWith('Ingame')) || { lines: [] }).lines);
const fontAwesomeIcons = extractCodeList((iconBlocks.find((b) => b.name.startsWith('Font Awesome')) || { lines: [] }).lines);
const brandIcons = extractCodeList((iconBlocks.find((b) => b.name.startsWith('Brand')) || { lines: [] }).lines);

// 7. Parse Skins & Poses
function extractPlainCodeList(blockLines) {
  const items = [];
  let state = 'none'; // 'none' | 'plain' | 'skip'
  for (const l of blockLines) {
    const t = l.trim();
    if (state === 'none' && t.startsWith('```')) {
      state = t === '```' ? 'plain' : 'skip';
      continue;
    }
    if (state !== 'none' && t.startsWith('```')) {
      state = 'none';
      continue;
    }
    if (state === 'plain' && t) items.push(t);
  }
  return items;
}
const skinBlocks = splitH2(section('Skins & Poses', 'Block Names'));
const poses = extractPlainCodeList((skinBlocks.find((b) => b.name.startsWith('Poses')) || { lines: [] }).lines);
const npcSkins = extractPlainCodeList((skinBlocks.find((b) => b.name.startsWith('NPC Skins')) || { lines: [] }).lines);
const skinParts = {};
for (const partName of ['Skin', 'Hat', 'Head', 'Eyebrows', 'Eyes', 'Back', 'Body', 'Legs', 'Shoes', 'Hands']) {
  const b = skinBlocks.find((x) => x.name.startsWith(`${partName} (`));
  if (b) {
    const m = b.body.match(/`([^`]+)`/);
    skinParts[partName.toLowerCase()] = m ? m[1].split(',').map((s) => s.trim()).filter(Boolean) : [];
  }
}

// 8. Parse Block Names + Meta Variant codes
const blLines = section('Block Names', 'Item Names');
const blocks = {};
let startedBlocks = false;
for (const l of blLines) {
  const t = l.trim();
  if (!t) continue;
  if (t === 'Dirt [GR]') startedBlocks = true;
  if (!startedBlocks) continue;
  if (t.startsWith('#') || t.startsWith('---')) continue;
  const m = t.match(/^(.+?)\s+\[([A-Z, ]+)\]$/);
  if (m) {
    blocks[m[1].trim()] = m[2].split(',').map((c) => c.trim()).filter(Boolean);
  } else {
    blocks[t] = [];
  }
}
// Ensure 'Air' is always block ID 0!
const blockNames = ['Air', ...Object.keys(blocks).filter((n) => n !== 'Air')];
if (!blocks.Air) blocks.Air = [];

// 9. Parse Item Names
const itemLines = section('Item Names');
const itemNames = [];
for (const l of itemLines.slice(1)) {
  const t = l.trim();
  if (!t || t.startsWith('#') || t.startsWith('---')) continue;
  itemNames.push(t);
}

// Extract Mob Types from docs if present
const mobTypeMatches = new Set([
  'Pig', 'Cow', 'Sheep', 'Horse', 'Cave Golem', 'Draugr Zombie', 'Draugr Skeleton',
  'Frost Golem', 'Frost Zombie', 'Frost Skeleton', 'Draugr Knight', 'Wolf', 'Bear',
  'Deer', 'Stag', 'Gold Watermelon Stag', 'Gorilla', 'Cat', 'Dog', 'Fennec Fox',
  'Wildcat', 'Magma Golem', 'Draugr Warper', 'Draugr Reaver', 'Wraith', 'Stalker',
  'Crone', 'Spirit Bear', 'Spirit Wolf', 'Spirit Stag', 'Spirit Gorilla',
  'NPC', 'Custom',
]);
for (const m of raw.matchAll(/attemptSpawnMob\s*\(\s*["']([^"']+)["']/g)) {
  mobTypeMatches.add(m[1]);
}

// Extract Effect names
const effectNames = [
  'Damage', 'Damage Reduction', 'Speed', 'Jump Boost', 'Poisoned', 'Slowness', 'Weakness',
  'Health Regen', 'Haste', 'Double Jump', 'Heat Resistance', 'Frozen', 'Hydrated',
  'Invisible', 'Blindness', 'Night Vision', 'Glowing', 'Bounciness', 'Air Walk',
  'Wall Climbing', 'Thorns', 'Feather Falling', 'Lifesteal', 'Bunny Hop', 'Pickpocketer',
  'X-Ray Vision', 'Mining Yield', 'VoidJump', 'Healing Pulse', 'Brain Rot', 'Irradiated',
  'Poopy', 'Thief', 'Rested Damage', 'Rested Haste', 'Rested Speed', 'Rested Farming Yield',
  'Rested Aura',
];

const spec = {
  meta: {
    source: 'https://bloxd.io/docs/llms-full.txt',
    snapshotDate: '2026-11-24',
    generatedAt: new Date().toISOString().slice(0, 10),
    limits: {
      codeBlockChars: 16000,
      codeBlockLines: 500,
      worldCodeChars: 64000,
      maxNonPhysicsMeshesAndAudio: 400,
      maxPhysicsMeshesAndThrowables: 100,
      maxVisibleMeshesPerKindPerPlayer: 100,
      maxPhysicsBodyWidth: 25,
      maxPhysicsBodyHeight: 90,
      maxPlayerPhysicsScale: 50,
      maxAnimateEntityArgChars: 1700,
      maxProjectSchematics: 5,
      chunkSize: 32,
      defaultTickMs: 50,
      inventorySlots: 46,
      hotbarSlots: 10,
      chestSlots: 36,
    },
    deprecatedDbAliases: {
      getDBValue: 'getPlayerDbValue',
      setDBValue: 'setPlayerDbValue',
      getLobbyDBValue: 'getLobbyDbValue',
      setLobbyDBValue: 'setLobbyDbValue',
      deleteLobbyDBValue: 'deleteLobbyDbValue',
      deleteAllLobbyDBValues: 'deleteAllLobbyDbValues',
      deletePlayerDBValue: 'deletePlayerDbValue',
      deleteAllPlayerDBValues: 'deleteAllPlayerDBValues',
      getCurrency: 'getCurrencyAmount',
    },
    damageCauses: ['Melee', 'Projectile', 'Gun', 'Explosion', 'Spikes', 'Fall', 'Stomp', 'Thorns', 'Effect'],
    meshTypes: ['Box', 'BloxdBlock', 'Person', 'Leaderboard', 'ParticleEmitter'],
    qteTypes: ['progressBar', 'timedClick', 'gravityBar', 'precisionBar', 'rhythmClick'],
    dialogueVoices: ['soft', 'regular', 'dark', 'high-pitched', 'gruff', 'lively', 'posh', 'mechanical'],
    gamemodes: ['survival', 'creative', 'adventure', 'spectator'],
    mobTypes: [...mobTypeMatches].sort(),
    effectNames,
    plugins: {
      '@plugins/helpers': ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'forceLoadChunk', 'randomInt', 'shuffleArray', 'getRandomItem'],
      '@plugins/dialogue': ['sayDialogue', 'clearDialogue'],
      '@plugins/debug': ['debugLog'],
      '@plugins/sessionBasedGame': ['createGame', 'SessionBasedPlayer'],
    },
    blockMetaCodes: {
      R: 'rotation: |meta|rot1..rot4',
      O: 'open/closed: |open or |closed (with R)',
      H: 'halfblockPlacement: |top, |bot, or |side (with R; stairs have no |side)',
      G: 'growing: |Growing',
      TB: 'treeBase: |TreeBase|<WoodType>',
      TC: 'treeCanopy: |TreeCanopy',
      B: 'books: |books1..books6 (with R)',
      FG: 'freshlyGrown: |FreshlyGrown',
      RT: 'roots: |Roots',
      LV: 'lava: |Lava',
      TP: 'top: |Top',
      GR: 'grassRoots: |GrassRoots',
      BK: 'breaking: |Breaking',
      FL: 'flashing: |Flashing',
      SC: 'stairsCorner: |innerLeft, |innerRight, |outerLeft, or |outerRight (with R and H)',
    },
    gunDefaultStats: {
      'TAR-21': { fireRate: 128, cadenceMs: 128, magSize: 30, damage: 22 },
      'Double Barrel': { fireRate: 150, cadenceMs: 150, magSize: 2, damage: 14 },
      'Striker-12': { fireRate: 185, cadenceMs: 185, magSize: 12, damage: 11 },
      'VSR': { fireRate: 450, cadenceMs: 450, magSize: 5, damage: 75 },
      'FMR': { fireRate: 450, cadenceMs: 450, magSize: 10, damage: 48 },
      'M1911': { fireRate: 250, cadenceMs: 250, magSize: 8, damage: 24 },
      'AK-47': { fireRate: 110, cadenceMs: 110, magSize: 30, damage: 25 },
      'M16': { fireRate: 100, cadenceMs: 100, magSize: 30, damage: 21 },
      'MP40': { fireRate: 95, cadenceMs: 95, magSize: 32, damage: 17 },
      'AWP': { fireRate: 1100, cadenceMs: 1100, magSize: 5, damage: 95 },
    },
  },
  apiMethods,
  callbacks,
  clientOptions,
  entitySettings,
  mobSettings,
  vehicleSettings,
  vehicleNames,
  types,
  assets: {
    particleTextures,
    particlePresets,
    soundEffects,
    soundCategories,
    songs,
    ingameIcons,
    fontAwesomeIcons,
    brandIcons,
    poses,
    npcSkins,
    skinParts,
    blockNames,
    blockMetaMap: blocks,
    itemNames,
  },
};

fs.mkdirSync(path.join(ROOT, 'src', 'spec'), { recursive: true });
fs.mkdirSync(path.join(ROOT, 'types'), { recursive: true });
const specPath = path.join(ROOT, 'src', 'spec', 'bloxd-spec.json');
fs.writeFileSync(specPath, JSON.stringify(spec), 'utf8');

// Generate clean types/bloxd.d.ts for @bloxd, @plugins/*, global api, and callbacks!
const sanitizeTsType = (t) => {
  if (!t) return 'any';
  const cleaned = t.replace(/\r?\n/g, ' ').replace(/\s+/g, ' ').trim();
  // Keep simple, valid TS expressions; fall back to comments if doc had weird prose/generics
  if (/[:;]/.test(cleaned) && !cleaned.startsWith('{')) return 'any';
  if (cleaned.includes('QTEClientParameters<T>') || cleaned.includes('MeshEntityOpts[MeshType]') || cleaned.includes('MobSpawnOpts<TMobType>')) return 'any';
  if (cleaned === 'TMobType' || cleaned === 'PlayerAttemptDamageOtherPlayerOpts') return 'any';
  return cleaned;
};

const dts = [
  '// Auto-generated Bloxd.io Code API TypeScript Declarations (snapshot 2026-11-24)',
  '// Generated by bloxd-sim-mcp from https://bloxd.io/docs/llms-full.txt',
  '',
  'declare module "@bloxd" {',
  '  export type EntityId = string;',
  '  export type PlayerId = string;',
  '  export type MobId = string;',
  '  export type LifeformId = string;',
  '  export type PlayerDbId = string;',
  '  export type MobDbId = string;',
  '  export type BlockName = string;',
  '  export type BlockId = number;',
  '  export type BlockNameOrId = BlockName | BlockId;',
  '  export type ItemName = string;',
  '  export type MeshType = "Box" | "BloxdBlock" | "Person" | "Leaderboard" | "ParticleEmitter";',
  '  export type DamageCause = "Melee" | "Projectile" | "Gun" | "Explosion" | "Spikes" | "Fall" | "Stomp" | "Thorns" | "Effect";',
  '  export type PlayerPose = ' + poses.map((p) => JSON.stringify(p)).join(' | ') + ';',
  '  export type ParticleTexture = ' + particleTextures.map((p) => JSON.stringify(p)).join(' | ') + ';',
  '  export type DialogueVoicePreset = ' + spec.meta.dialogueVoices.map((v) => JSON.stringify(v)).join(' | ') + ';',
  '  export type QteType = ' + spec.meta.qteTypes.map((q) => JSON.stringify(q)).join(' | ') + ';',
  '  export type IngameIconName = ' + ingameIcons.map((i) => JSON.stringify(i)).join(' | ') + ';',
  '  export type SkinPart = "skin" | "hat" | "head" | "eyebrows" | "eyes" | "back" | "body" | "legs" | "shoes" | "hands";',
  '  export type NpcSkin = ' + npcSkins.map((s) => JSON.stringify(s)).join(' | ') + ';',
  '  export type ClientOptionName = ' + Object.keys(clientOptions).map((k) => JSON.stringify(k)).join(' | ') + ';',
  '  export type OtherEntitySettingName = ' + Object.keys(entitySettings).map((k) => JSON.stringify(k)).join(' | ') + ';',
  '  export type MobSettingName = ' + Object.keys(mobSettings).map((k) => JSON.stringify(k)).join(' | ') + ';',
  '  export type VehicleSettingName = ' + Object.keys(vehicleSettings).map((k) => JSON.stringify(k)).join(' | ') + ' | `${string}CanAutoStep`;',
  '  export type Gamemode = "survival" | "creative" | "adventure" | "spectator";',
  '  export type Vec3 = [number, number, number];',
  '  export interface BloxdApi {',
  '    readonly ownerDbId: string | null;',
  ...Object.values(apiMethods).map((m) => {
    const pList = m.params.map((p, idx) => {
      const safeName = /^[A-Za-z_$][\w$]*$/.test(p.name) ? p.name : `arg${idx}`;
      if (p.rest) return `...${safeName}: any[]`;
      const isOpt = p.optional || idx >= m.minArgs;
      return `${safeName}${isOpt ? '?' : ''}: any`;
    }).join(', ');
    return `    /** ${m.summary.replace(/\*\//g, '* /')} */\n    ${m.name}(${pList}): any;`;
  }),
  '  }',
  '}',
  '',
  'declare module "@plugins/helpers" {',
  '  export function setTimeout(fn: () => void, delayMs: number): number;',
  '  export function setInterval(fn: () => void, intervalMs: number): number;',
  '  export function clearTimeout(id: number): void;',
  '  export function clearInterval(id: number): void;',
  '  export function forceLoadChunk(x: number, y: number, z: number): void;',
  '  export function randomInt(min: number, max: number): number;',
  '  export function shuffleArray<T>(arr: T[]): T[];',
  '  export function getRandomItem<T>(arr: readonly T[]): T | undefined;',
  '}',
  '',
  'declare module "@plugins/dialogue" {',
  '  export function sayDialogue(playerId: string, line: string, opts?: { speakerName?: string; voice?: string | Record<string, any>; durationMs?: number }): void;',
  '  export function clearDialogue(playerId: string): void;',
  '}',
  '',
  'declare module "@plugins/debug" {',
  '  export function debugLog(...args: any[]): void;',
  '}',
  '',
  'declare module "@plugins/sessionBasedGame" {',
  '  export class SessionBasedPlayer { id: string; team: string | null; isSpectator: boolean; constructor(id: string); }',
  '  export function createGame(config: Record<string, any>): Record<string, any>;',
  '}',
  '',
  'declare const api: import("@bloxd").BloxdApi;',
  'declare const myId: string | null;',
  'declare const playerId: string | null;',
  'declare const thisPos: [number, number, number];',
  '',
  '// World Code Callbacks (85)',
  ...Object.values(callbacks).map((cb) => {
    const pList = cb.params.map((p, idx) => {
      const safeName = /^[A-Za-z_$][\w$]*$/.test(p.name) ? p.name : `arg${idx}`;
      return `${safeName}?: any`;
    }).join(', ');
    return `declare var ${cb.name}: ((${pList}) => any) | undefined;`;
  }),
  '',
].join('\n');

fs.writeFileSync(path.join(ROOT, 'types', 'bloxd.d.ts'), dts, 'utf8');

console.log('=== bloxd-spec.json GENERATED ===');
console.log({
  apiMethods: Object.keys(apiMethods).length,
  callbacks: Object.keys(callbacks).length,
  clientOptions: Object.keys(clientOptions).length,
  entitySettings: Object.keys(entitySettings).length,
  mobSettings: Object.keys(mobSettings).length,
  vehicleSettings: Object.keys(vehicleSettings).length,
  vehicleNames: vehicleNames.length,
  types: Object.keys(types).length,
  particleTextures: particleTextures.length,
  soundEffects: soundEffects.length,
  songs: songs.length,
  ingameIcons: ingameIcons.length,
  fontAwesomeIcons: fontAwesomeIcons.length,
  brandIcons: brandIcons.length,
  poses: poses.length,
  npcSkins: npcSkins.length,
  skinPartGroups: Object.fromEntries(Object.entries(skinParts).map(([k, v]) => [k, v.length])),
  blockNames: blockNames.length,
  itemNames: itemNames.length,
  specBytes: fs.statSync(specPath).size,
});
