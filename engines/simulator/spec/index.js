// Loads generated bloxd-spec.json and exposes fast lookup indexes, fuzzy search,
// block meta-variant validation, and plain CSS color validation (2 Nov 2026 rule).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SPEC_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), 'bloxd-spec.json');
export const SPEC = JSON.parse(fs.readFileSync(SPEC_PATH, 'utf8'));

export const LIMITS = SPEC.meta.limits;
export const API_METHOD_NAMES = Object.keys(SPEC.apiMethods);
export const API_METHOD_SET = new Set(API_METHOD_NAMES);
export const CALLBACK_NAMES = Object.keys(SPEC.callbacks);
export const CALLBACK_SET = new Set(CALLBACK_NAMES);
export const CLIENT_OPTION_SET = new Set(Object.keys(SPEC.clientOptions));
export const ENTITY_SETTING_SET = new Set(Object.keys(SPEC.entitySettings));
export const MOB_SETTING_SET = new Set(Object.keys(SPEC.mobSettings));
export const VEHICLE_SETTING_SET = new Set(Object.keys(SPEC.vehicleSettings));
export const VEHICLE_NAME_SET = new Set(SPEC.vehicleNames);
export const MESH_TYPE_SET = new Set(SPEC.meta.meshTypes);
export const QTE_TYPE_SET = new Set(SPEC.meta.qteTypes);
export const VOICE_PRESET_SET = new Set(SPEC.meta.dialogueVoices);
export const DAMAGE_CAUSE_SET = new Set(SPEC.meta.damageCauses);
export const GAMEMODE_SET = new Set(SPEC.meta.gamemodes);
export const MOB_TYPE_SET = new Set(SPEC.meta.mobTypes);
export const EFFECT_NAME_SET = new Set(SPEC.meta.effectNames);

export const BLOCK_NAMES = SPEC.assets.blockNames;
export const BLOCK_SET = new Set(BLOCK_NAMES);
export const BLOCK_META_MAP = SPEC.assets.blockMetaMap;
export const BLOCK_NAME_TO_ID = new Map(BLOCK_NAMES.map((name, i) => [name, i]));
export const BLOCK_ID_TO_NAME = new Map(BLOCK_NAMES.map((name, i) => [i, name]));

export const ITEM_NAMES = SPEC.assets.itemNames;
export const ITEM_SET = new Set(ITEM_NAMES);
export const ALL_GIVEABLE_SET = new Set([...ITEM_NAMES, ...BLOCK_NAMES.filter((b) => b !== 'Air')]);

export const SOUND_SET = new Set(SPEC.assets.soundEffects);
export const SONG_SET = new Set(SPEC.assets.songs.map((s) => s.name));
export const PARTICLE_TEXTURE_SET = new Set(SPEC.assets.particleTextures);
export const PARTICLE_PRESET_SET = new Set(SPEC.assets.particlePresets || []);
export const INGAME_ICON_SET = new Set(SPEC.assets.ingameIcons);
export const FA_ICON_SET = new Set(SPEC.assets.fontAwesomeIcons);
export const BRAND_ICON_SET = new Set(SPEC.assets.brandIcons);
export const POSE_SET = new Set(SPEC.assets.poses);
export const NPC_SKIN_SET = new Set(SPEC.assets.npcSkins);
export const SKIN_PART_SET = new Set(Object.keys(SPEC.assets.skinParts));
export const SKIN_PART_VALUES = Object.fromEntries(
  Object.entries(SPEC.assets.skinParts).map(([k, arr]) => [k, new Set(arr)]),
);

// Non-solid blocks for realistic getBlockSolidity / raycast / ground standing checks
const NON_SOLID_PATTERNS = [
  /^Air$/i,
  /^Water$/i,
  /^Lava$/i,
  /Portal$/i,
  /^Tall Grass/i,
  /^Fern$/i,
  /^Flower/i,
  /Dandelion|Poppy|Tulip|Daisy|Orchid|Allium|Rose|Bluet|Lily|Peony|Sunflower/i,
  /Sapling$/i,
  /Mushroom$/i,
  /^Torch/i,
  /Vine/i,
  /Ladder$/i,
  /Cobweb$/i,
  /Carpet$/i,
  /Wheat|Carrots|Potatoes|Cotton|Rice|Cranberr|Sugar Cane|Melon Stem|Pumpkin Stem/i,
  /Sign$|Board$/i,
  /Button$|Lever$|Pressure Plate$/i,
  /Fire$/i,
  /Rail$/i,
  /Snow Layer/i,
];

export function isBlockSolid(blockName) {
  if (!blockName || blockName === 'Air') return false;
  const root = String(blockName).split('|')[0];
  if (/\|open$/.test(String(blockName))) return false;
  return !NON_SOLID_PATTERNS.some((rx) => rx.test(root));
}

export function isBlockAnimated(blockName) {
  const root = String(blockName || '').split('|')[0];
  return /Lava|Water|Portal|Fire|Magma|Flashing/i.test(root) || /\|Flashing$/i.test(String(blockName || ''));
}

// Deterministic pleasant RGB preview color for any Bloxd block name (used in 3D renderer)
const NAMED_BLOCK_COLORS = {
  'Grass Block': [96, 168, 72],
  'Dirt': [134, 96, 67],
  'Messy Dirt': [120, 86, 58],
  'Stone': [132, 134, 138],
  'Cobblestone': [114, 114, 118],
  'Messy Stone': [110, 112, 116],
  'Smooth Stone': [156, 158, 162],
  'Sand': [222, 208, 156],
  'Red Sand': [196, 108, 56],
  'Gravel': [136, 131, 128],
  'Clay': [158, 164, 178],
  'Snow': [242, 246, 250],
  'Ice': [144, 198, 246],
  'Water': [54, 124, 214],
  'Lava': [236, 98, 28],
  'Block of Gold': [238, 198, 58],
  'Block of Iron': [214, 216, 220],
  'Block of Diamond': [82, 224, 218],
  'Block of Emerald': [46, 204, 102],
  'Block of Moonstone': [122, 168, 246],
  'Block of Coal': [34, 34, 38],
  'Obsidian': [42, 30, 58],
  'Bedrock': [52, 52, 56],
  'Glass': [196, 228, 240],
  'Bricks': [168, 86, 68],
  'Chest': [166, 118, 56],
  'Moonstone Chest': [94, 122, 188],
  'Code Block': [78, 194, 168],
};

export function blockColorRgb(blockName) {
  const root = String(blockName || 'Stone').split('|')[0];
  if (NAMED_BLOCK_COLORS[root]) return NAMED_BLOCK_COLORS[root];
  if (/White/i.test(root)) return [236, 236, 236];
  if (/Black/i.test(root)) return [36, 36, 42];
  if (/Light Gray/i.test(root)) return [176, 176, 180];
  if (/Gray|Grey/i.test(root)) return [102, 104, 110];
  if (/Red/i.test(root)) return [192, 56, 56];
  if (/Orange/i.test(root)) return [224, 128, 44];
  if (/Yellow/i.test(root)) return [232, 206, 62];
  if (/Lime/i.test(root)) return [118, 204, 52];
  if (/Green|Leaves|Moss/i.test(root)) return [68, 142, 62];
  if (/Cyan/i.test(root)) return [48, 164, 178];
  if (/Light Blue/i.test(root)) return [106, 178, 228];
  if (/Blue/i.test(root)) return [56, 88, 188];
  if (/Purple/i.test(root)) return [134, 68, 178];
  if (/Magenta/i.test(root)) return [196, 72, 168];
  if (/Pink/i.test(root)) return [232, 138, 174];
  if (/Brown|Log|Planks|Wood|Oak|Maple|Pine|Cedar|Jungle|Plum/i.test(root)) return [156, 112, 68];
  if (/Aspen|Birch/i.test(root)) return [208, 192, 146];
  if (/Gold/i.test(root)) return [232, 192, 60];
  if (/Diamond/i.test(root)) return [84, 218, 212];
  if (/Iron|Quartz|Marble/i.test(root)) return [214, 214, 218];
  // Stable hash fallback
  let h = 2166136261;
  for (let i = 0; i < root.length; i++) h = Math.imul(h ^ root.charCodeAt(i), 16777619);
  return [90 + ((h >>> 0) % 130), 90 + ((h >>> 8) % 130), 90 + ((h >>> 16) % 130)];
}

/** Validate root block name or official meta-variant string (e.g. "Maple Door|meta|rot2|open"). */
export function validateBlockName(name) {
  if (typeof name !== 'string' || !name.length) {
    return { valid: false, reason: 'Block name must be a non-empty string.' };
  }
  if (BLOCK_SET.has(name)) return { valid: true, root: name, variant: null };
  if (!name.includes('|')) {
    return {
      valid: false,
      reason: `Unknown block name "${name}".`,
      suggestions: fuzzySuggest(name, BLOCK_NAMES, 5),
    };
  }
  const parts = name.split('|');
  const root = parts[0];
  if (!BLOCK_SET.has(root)) {
    return {
      valid: false,
      reason: `Unknown root block "${root}" in "${name}".`,
      suggestions: fuzzySuggest(root, BLOCK_NAMES, 5),
    };
  }
  const codes = new Set(BLOCK_META_MAP[root] || []);
  const rest = parts.slice(1);
  if (rest[0] === 'Growing') return codes.has('G') ? { valid: true, root, variant: 'Growing' } : { valid: false, reason: `"${root}" does not support |Growing (codes: [${[...codes].join(', ')}]).` };
  if (rest[0] === 'TreeCanopy') return codes.has('TC') ? { valid: true, root, variant: 'TreeCanopy' } : { valid: false, reason: `"${root}" does not support |TreeCanopy.` };
  if (rest[0] === 'TreeBase' && rest.length === 2) return codes.has('TB') ? { valid: true, root, variant: rest.join('|') } : { valid: false, reason: `"${root}" does not support |TreeBase.` };
  if (rest[0] === 'FreshlyGrown') return codes.has('FG') ? { valid: true, root, variant: 'FreshlyGrown' } : { valid: false, reason: `"${root}" does not support |FreshlyGrown.` };
  if (rest[0] === 'Roots') return codes.has('RT') ? { valid: true, root, variant: 'Roots' } : { valid: false, reason: `"${root}" does not support |Roots.` };
  if (rest[0] === 'Lava') return codes.has('LV') ? { valid: true, root, variant: 'Lava' } : { valid: false, reason: `"${root}" does not support |Lava.` };
  if (rest[0] === 'Top') return codes.has('TP') ? { valid: true, root, variant: 'Top' } : { valid: false, reason: `"${root}" does not support |Top.` };
  if (rest[0] === 'GrassRoots') return codes.has('GR') ? { valid: true, root, variant: 'GrassRoots' } : { valid: false, reason: `"${root}" does not support |GrassRoots.` };
  if (rest[0] === 'Breaking') return codes.has('BK') ? { valid: true, root, variant: 'Breaking' } : { valid: false, reason: `"${root}" does not support |Breaking.` };
  if (rest[0] === 'Flashing') return codes.has('FL') ? { valid: true, root, variant: 'Flashing' } : { valid: false, reason: `"${root}" does not support |Flashing.` };
  if (rest[0] === 'meta') {
    for (const seg of rest.slice(1)) {
      if (/^rot[1-4]$/.test(seg)) {
        if (codes.size && !codes.has('R')) return { valid: false, reason: `"${root}" does not declare rotation [R].` };
      } else if (seg === 'open' || seg === 'closed') {
        if (codes.size && !codes.has('O')) return { valid: false, reason: `"${root}" does not declare open/closed [O].` };
      } else if (seg === 'top' || seg === 'bot' || seg === 'side') {
        if (codes.size && !codes.has('H')) return { valid: false, reason: `"${root}" does not declare halfblock [H].` };
        if (seg === 'side' && /Stairs/i.test(root)) return { valid: false, reason: `Stairs ("${root}") do not support |side.` };
      } else if (/^books[1-6]$/.test(seg)) {
        if (codes.size && !codes.has('B')) return { valid: false, reason: `"${root}" does not declare books [B].` };
      } else if (['innerLeft', 'innerRight', 'outerLeft', 'outerRight'].includes(seg)) {
        if (codes.size && !codes.has('SC')) return { valid: false, reason: `"${root}" does not declare stairsCorner [SC].` };
      } else {
        return { valid: false, reason: `Unrecognized meta segment "|${seg}" on "${name}".` };
      }
    }
    return { valid: true, root, variant: rest.join('|') };
  }
  return { valid: false, reason: `Invalid block meta suffix in "${name}". Supported codes for "${root}": [${[...codes].join(', ')}].` };
}

/** Resolve sound name or numeric-suffix prefix (e.g. "grass" matches "grass1", "grass2", ...). */
export function resolveSoundMatches(name) {
  if (typeof name !== 'string' || !name.length) return [];
  if (SOUND_SET.has(name)) return [name];
  return SPEC.assets.soundEffects.filter((s) => s.startsWith(name));
}

/** Validate vehicle setting key (38 named keys + "{BlockName}CanAutoStep"). */
export function isValidVehicleSetting(key) {
  if (VEHICLE_SETTING_SET.has(key)) return true;
  if (typeof key === 'string' && key.endsWith('CanAutoStep') && key.length > 11) {
    const block = key.slice(0, -11);
    return BLOCK_SET.has(block);
  }
  return false;
}

/** Plain CSS colour validator enforcing Bloxd's 2 Nov 2026 rule (rejects url(), var(), calc(), etc.). */
const HEX_COLOR_RX = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const NAMED_COLOR_RX = /^[a-zA-Z]{3,24}$/;
const FUNC_COLOR_RX = /^(rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(\s*[0-9.,%\sdegturnrad+-/]+\)$/i;

export function isValidPlainCssColor(value, allowStop = false) {
  if (typeof value !== 'string') return false;
  let v = value.trim();
  if (!v) return false;
  if (/url\s*\(|expression\s*\(|var\s*\(|calc\s*\(|javascript:/i.test(v)) return false;
  if (allowStop) {
    // Strip optional trailing stop position like "red 30%" or "#ff0000 50%"
    v = v.replace(/\s+\d+(\.\d+)?(%|px)?$/, '').trim();
  }
  return HEX_COLOR_RX.test(v) || NAMED_COLOR_RX.test(v) || FUNC_COLOR_RX.test(v);
}

/** Validate CustomTextStyling array or string; returns array of error strings. */
export function validateCustomTextStyling(msg) {
  const errs = [];
  if (typeof msg === 'string') return errs;
  if (!Array.isArray(msg)) {
    errs.push('Expected string or CustomTextStyling array.');
    return errs;
  }
  msg.forEach((part, idx) => {
    if (typeof part === 'string') return;
    if (!part || typeof part !== 'object') {
      errs.push(`CustomTextStyling[${idx}] must be a string or object.`);
      return;
    }
    const st = part.style;
    if (st && typeof st === 'object') {
      if (st.color !== undefined && !isValidPlainCssColor(st.color)) {
        errs.push(`CustomTextStyling[${idx}].style.color "${st.color}" is not a valid plain CSS colour (rejected since 2 Nov 2026).`);
      }
      if (st.colour !== undefined && !isValidPlainCssColor(st.colour)) {
        errs.push(`CustomTextStyling[${idx}].style.colour "${st.colour}" is not a valid plain CSS colour (rejected since 2 Nov 2026).`);
      }
    }
    if (part.backgroundColour !== undefined && !isValidPlainCssColor(part.backgroundColour)) {
      errs.push(`CustomTextStyling[${idx}].backgroundColour "${part.backgroundColour}" is not a valid plain CSS colour.`);
    }
    if (Array.isArray(part.colours)) {
      for (const c of part.colours) {
        if (!isValidPlainCssColor(c, true)) {
          errs.push(`CustomTextStyling[${idx}].colours entry "${c}" is not a valid plain CSS colour/stop.`);
        }
      }
    }
  });
  return errs;
}

/** Fast bounded Levenshtein distance for helpful "Did you mean?" suggestions. */
function editDistance(a, b) {
  const la = a.length, lb = b.length;
  if (Math.abs(la - lb) > 10) return Math.abs(la - lb) + 10;
  let prev = new Array(lb + 1);
  let cur = new Array(lb + 1);
  for (let j = 0; j <= lb; j++) prev[j] = j;
  for (let i = 1; i <= la; i++) {
    cur[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= lb; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, cur] = [cur, prev];
  }
  return prev[lb];
}

export function fuzzySuggest(query, candidates, limit = 5) {
  if (!query || typeof query !== 'string') return [];
  const q = query.toLowerCase();
  const scored = [];
  for (const c of candidates) {
    const cl = c.toLowerCase();
    let score;
    if (cl === q) score = 0;
    else if (cl.startsWith(q)) score = 0.5 + (cl.length - q.length) * 0.01;
    else if (cl.includes(q)) score = 1.5 + (cl.length - q.length) * 0.01;
    else {
      const d = editDistance(q, cl);
      if (d > Math.max(4, Math.floor(q.length * 0.55))) continue;
      score = 2 + d;
    }
    scored.push([score, c]);
  }
  scored.sort((a, b) => a[0] - b[0] || a[1].localeCompare(b[1]));
  return scored.slice(0, limit).map((x) => x[1]);
}

export function buildClientOptionDefaults() {
  const out = {};
  for (const [k, info] of Object.entries(SPEC.clientOptions)) {
    if ('default' in info) {
      out[k] = typeof info.default === 'object' && info.default !== null
        ? JSON.parse(JSON.stringify(info.default))
        : info.default;
    } else {
      out[k] = null;
    }
  }
  // Common sensible fallbacks when docs omit literal default
  if (out.maxHealth == null) out.maxHealth = 100;
  if (out.initialHealth == null) out.initialHealth = 100;
  if (out.maxShield == null) out.maxShield = 100;
  if (out.initialShield == null) out.initialShield = 0;
  if (out.speedMultiplier == null) out.speedMultiplier = 1;
  if (out.gravityMultiplier == null) out.gravityMultiplier = 1;
  if (out.jumpAmount == null) out.jumpAmount = 1;
  if (out.airJumpCount == null) out.airJumpCount = 0;
  if (out.canChange == null) out.canChange = true;
  if (out.canEditCode == null) out.canEditCode = false;
  if (out.music === undefined) out.music = null;
  if (out.dialogue === undefined) out.dialogue = null;
  if (out.gameCamera === undefined) out.gameCamera = { mode: 'default' };
  if (out.highlightedHotbarSlots == null) out.highlightedHotbarSlots = [];
  return out;
}

export function buildEntitySettingDefaults() {
  const out = {};
  for (const [k, info] of Object.entries(SPEC.entitySettings)) {
    out[k] = 'default' in info
      ? (typeof info.default === 'object' && info.default !== null ? JSON.parse(JSON.stringify(info.default)) : info.default)
      : null;
  }
  if (out.canSee == null) out.canSee = true;
  if (out.opacity == null) out.opacity = 1;
  if (out.canAttack == null) out.canAttack = true;
  if (out.lockHeadToBody == null) out.lockHeadToBody = false;
  if (out.interactable == null) out.interactable = false;
  return out;
}
