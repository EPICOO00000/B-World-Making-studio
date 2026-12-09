// Exact Bloxd.io runtime argument/type/asset validator AND static code linter.
import {
  SPEC,
  LIMITS,
  API_METHOD_NAMES,
  API_METHOD_SET,
  CALLBACK_NAMES,
  CALLBACK_SET,
  CLIENT_OPTION_SET,
  ENTITY_SETTING_SET,
  MOB_SETTING_SET,
  VEHICLE_NAME_SET,
  MESH_TYPE_SET,
  QTE_TYPE_SET,
  VOICE_PRESET_SET,
  DAMAGE_CAUSE_SET,
  GAMEMODE_SET,
  POSE_SET,
  NPC_SKIN_SET,
  SKIN_PART_SET,
  SKIN_PART_VALUES,
  PARTICLE_TEXTURE_SET,
  PARTICLE_PRESET_SET,
  SONG_SET,
  ALL_GIVEABLE_SET,
  ITEM_NAMES,
  BLOCK_NAMES,
  isBlockAnimated,
  validateBlockName,
  resolveSoundMatches,
  isValidVehicleSetting,
  isValidPlainCssColor,
  validateCustomTextStyling,
  fuzzySuggest,
} from '../spec/index.js';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isVec3 = (v) => Array.isArray(v) && v.length === 3 && v.every(isNum);
const isNumArr = (v) => Array.isArray(v) && v.every(isNum);

/** Check a value against a Bloxd doc type expression (returns null if OK, or mismatch message). */
export function checkValueType(value, typeExpr, allowOptional = false) {
  if (value === undefined) {
    return allowOptional ? null : `missing required value (expected ${typeExpr})`;
  }
  const t = String(typeExpr || 'any').trim();
  if (!t || t === 'any' || t === 'unknown' || t === 'void') return null;

  // Split top-level union on '|'
  const unionParts = splitTopLevelUnion(t);
  if (unionParts.length > 1) {
    let specificErr = null;
    for (const part of unionParts) {
      const err = checkValueType(value, part, allowOptional);
      if (err === null) return null;
      if (part.trim() === 'CustomTextStyling' && Array.isArray(value)) specificErr = err;
    }
    return specificErr || `expected ${t}, got ${describeValue(value)}`;
  }

  if (t === 'null') return value === null ? null : `expected null, got ${describeValue(value)}`;
  if (t === 'undefined') return value === undefined ? null : `expected undefined, got ${describeValue(value)}`;
  if (t === 'boolean' || t === 'bool') return typeof value === 'boolean' ? null : `expected boolean, got ${describeValue(value)}`;
  if (t === 'number' || t === 'BlockId' || t === 'ItemId') {
    if (typeof value !== 'number') return `expected number, got ${describeValue(value)}`;
    if (!Number.isFinite(value)) return `expected finite number, got ${value}`;
    return null;
  }
  if (
    t === 'string' || t === 'EntityId' || t === 'PlayerId' || t === 'MobId'
    || t === 'LifeformId' || t === 'PlayerDbId' || t === 'MobDbId'
    || t === 'BlockName' || t === 'ItemName' || t === 'TMobType' || t === 'MobType'
    || t === 'VehicleType' || t === 'MeshType' || t === 'PassedOption' || t === 'Setting'
    || t === 'TimestampString' || t === 'IngameIconName'
    || t === 'ClientOption' || t === 'CosmeticName' || t === 'CosmeticType'
    || t === 'EntityNamedNode' || t === 'ExplosionType' || t === 'K'
    || t === 'LifeformBodyPart' || t === 'MeshEntityVehicleType' || t === 'PlayerPose'
    || t === 'QTERequestId' || t === 'QueuedCommandId' || t === 'ShopCategoryKey'
    || t === 'ShopItemKey' || t === 'TMobSetting' || t === 'TSetting' || t === 'TState'
    || t === 'ThrowableItem' || t === 'UiRequestId' || t === 'UserCallbacks'
    || t === 'WalkThroughType' || t === 'WorldGamemode'
  ) {
    return typeof value === 'string' ? null : `expected ${t} (string), got ${describeValue(value)}`;
  }
  // Key-indexed & generic value types (exact type depends on sibling key param, checked in semantic rules)
  if (
    t === 'ClientOptions[PassedOption]'
    || t === 'OtherEntitySettings[Setting]'
    || t === 'AnyMetadataItem[K]'
    || t === 'SettableVehicleSettingValue<TSetting>'
    || t.startsWith('MobSettings<')
    || t.startsWith('MobAiStateParams<')
  ) {
    return null;
  }
  if (t === 'RecipesForItem') {
    return Array.isArray(value) ? null : `expected ${t} (array), got ${describeValue(value)}`;
  }
  if (t === 'BlockNameOrId') {
    return (typeof value === 'string' || isNum(value)) ? null : `expected BlockName | BlockId, got ${describeValue(value)}`;
  }
  // String literal like "preventDamage" or 'Air'
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    const lit = t.slice(1, -1);
    return value === lit ? null : `expected ${t}, got ${describeValue(value)}`;
  }
  // Tuple [number, number, number]
  if (t.startsWith('[') && t.endsWith(']')) {
    if (!Array.isArray(value)) return `expected tuple ${t}, got ${describeValue(value)}`;
    const elems = splitTopLevelComma(t.slice(1, -1));
    if (elems.length > 0 && value.length !== elems.length) {
      return `expected ${elems.length}-element tuple ${t}, got array of length ${value.length}`;
    }
    for (let i = 0; i < elems.length; i++) {
      const err = checkValueType(value[i], elems[i], false);
      if (err) return `tuple[${i}]: ${err}`;
    }
    return null;
  }
  // Array T[]
  if (t.endsWith('[]')) {
    if (!Array.isArray(value)) return `expected ${t}, got ${describeValue(value)}`;
    const inner = t.slice(0, -2).trim();
    if (inner === 'number' && !isNumArr(value)) return `expected number[], got non-finite/non-number element`;
    if (inner === 'string' && !value.every((x) => typeof x === 'string')) return `expected string[], got non-string element`;
    return null;
  }
  if (t === 'CustomTextStyling') {
    const errs = validateCustomTextStyling(value);
    return errs.length ? errs[0] : null;
  }
  if (t.startsWith('{') || /^[A-Z]/.test(t)) {
    if (t.startsWith('Array<')) return Array.isArray(value) ? null : `expected ${t}, got ${describeValue(value)}`;
    if (value === null) return `expected object (${t}), got null (in Bloxd omit optional args instead of passing null unless documented)`;
    return typeof value === 'object' ? null : `expected object (${t}), got ${describeValue(value)}`;
  }
  return null;
}

function splitTopLevelUnion(expr) {
  const parts = [];
  let depth = 0, cur = '', inStr = null;
  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i];
    if (inStr) { cur += ch; if (ch === inStr && expr[i - 1] !== '\\') inStr = null; continue; }
    if (ch === '"' || ch === "'") { inStr = ch; cur += ch; continue; }
    if ('([{<'.includes(ch)) depth++;
    else if (')]}>'.includes(ch)) depth = Math.max(0, depth - 1);
    if (ch === '|' && depth === 0) {
      if (cur.trim()) parts.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

function splitTopLevelComma(expr) {
  const parts = [];
  let depth = 0, cur = '';
  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i];
    if ('([{<'.includes(ch)) depth++;
    else if (')]}>'.includes(ch)) depth = Math.max(0, depth - 1);
    if (ch === ',' && depth === 0) {
      if (cur.trim()) parts.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

export function describeValue(v) {
  if (v === null) return 'null';
  if (v === undefined) return 'undefined';
  if (Array.isArray(v)) return `Array(${v.length})`;
  if (typeof v === 'string') return JSON.stringify(v.length > 32 ? v.slice(0, 32) + '…' : v);
  if (typeof v === 'number') return String(v);
  return typeof v;
}

/**
 * Validate an api.<method>(...args) call against bloxd-spec.json AND semantic Bloxd rules.
 * Returns { errors: string[], warnings: string[] }.
 */
export function validateApiCall(method, args, world = null) {
  const errors = [];
  const warnings = [];
  const meta = SPEC.apiMethods[method];
  if (!meta) {
    const sugg = fuzzySuggest(method, API_METHOD_NAMES, 4);
    errors.push(`Unknown api.${method}().${sugg.length ? ` Did you mean: ${sugg.join(', ')}?` : ''}`);
    return { errors, warnings };
  }

  // Arity checks (accounting for explicit array-or-xyz overloads!)
  const isArrayXyz = (
    (['getBlock', 'getBlockId', 'getBlockData', 'getBlockSolidity', 'isBlockInLoadedChunk'].includes(method) && Array.isArray(args[0]))
    || (['setBlock', 'setBlockData'].includes(method) && Array.isArray(args[0]))
    || (['setPosition', 'setVelocity'].includes(method) && Array.isArray(args[1]))
  );

  if (args.length < meta.minArgs) {
    errors.push(`api.${method}() expects at least ${meta.minArgs} argument(s), got ${args.length}. Signature: (${meta.params.map((p) => p.name + (p.optional ? '?' : '')).join(', ')})`);
  } else if (args.length > meta.maxArgs && meta.maxArgs !== Infinity) {
    warnings.push(`api.${method}() takes at most ${meta.maxArgs} argument(s), got ${args.length} (extra args are ignored in Bloxd).`);
  }

  if (!isArrayXyz) {
    for (let i = 0; i < Math.min(args.length, meta.params.length); i++) {
      const p = meta.params[i];
      if (p.rest) break;
      const isOpt = p.optional || i >= meta.minArgs;
      // Skip strict type errors on special overloaded positions where docs mix types loosely
      if (p.destructured) {
        if (!args[i] || typeof args[i] !== 'object' || Array.isArray(args[i])) {
          errors.push(`api.${method}() argument 1 must be an options object.`);
        } else {
          for (const f of p.fields || []) {
            if (!f.optional && args[i][f.name] === undefined) {
              errors.push(`api.${method}(): missing required field "${f.name}" in options object.`);
            }
          }
        }
        continue;
      }
      const err = checkValueType(args[i], p.type, isOpt);
      if (err) {
        // Nullable quirk note
        if (args[i] === null && isOpt) {
          warnings.push(`api.${method}() param "${p.name}": passed null for optional param (${p.type}). Real Bloxd often requires omitting the arg or passing undefined.`);
        } else {
          errors.push(`api.${method}() param "${p.name}" (#${i + 1}): ${err}`);
        }
      }
    }
  }

  // Rich semantic & asset checks (exact real Bloxd behavior!)
  switch (method) {
    case 'setBlock': {
      let x, y, z, bname;
      if (Array.isArray(args[0])) {
        if (!isVec3(args[0])) errors.push('api.setBlock([x,y,z], blockName): first arg must be a 3-number array.');
        bname = args[1];
        if (args.length > 2) warnings.push('api.setBlock([x,y,z], blockName): extra args after blockName should not be passed.');
      } else {
        if (args.length < 4) errors.push('api.setBlock(x, y, z, blockName): requires 4 args when not using [x,y,z].');
        [x, y, z, bname] = args;
        if (args.length >= 3 && (!isNum(x) || !isNum(y) || !isNum(z))) errors.push('api.setBlock: x, y, z must be finite numbers.');
      }
      if (typeof bname === 'string') {
        const res = validateBlockName(bname);
        if (!res.valid) warnings.push(`api.setBlock: ${res.reason}${res.suggestions?.length ? ` Suggestions: ${res.suggestions.join(', ')}` : ''}`);
      }
      break;
    }
    case 'getBlock':
    case 'getBlockId':
    case 'getBlockData':
    case 'getBlockSolidity':
    case 'isBlockInLoadedChunk': {
      if (Array.isArray(args[0])) {
        if (!isVec3(args[0])) errors.push(`api.${method}([x,y,z]): must be a 3-number array.`);
        if (args.length > 1) warnings.push(`api.${method}([x,y,z]): omit y and z when passing an array.`);
      } else if (args.length < 3) {
        errors.push(`api.${method}(x, y, z): expected 3 coords or [x,y,z].`);
      }
      break;
    }
    case 'setBlockRect':
    case 'setBlockWalls': {
      if (args[0] !== undefined && !isVec3(args[0])) errors.push(`api.${method}: pos1 must be [x, y, z].`);
      if (args[1] !== undefined && !isVec3(args[1])) errors.push(`api.${method}: pos2 must be [x, y, z].`);
      if (typeof args[2] === 'string') {
        const res = validateBlockName(args[2]);
        if (!res.valid) warnings.push(`api.${method}: ${res.reason}${res.suggestions?.length ? ` Suggestions: ${res.suggestions.join(', ')}` : ''}`);
      }
      break;
    }
    case 'attemptWorldChangeBlock': {
      const bname = Array.isArray(args[0]) ? args[1] : args[3];
      if (typeof bname === 'string') {
        const res = validateBlockName(bname);
        if (!res.valid) warnings.push(`api.attemptWorldChangeBlock: ${res.reason}`);
      }
      break;
    }
    case 'setPosition':
    case 'setVelocity': {
      if (Array.isArray(args[1])) {
        if (!isVec3(args[1])) errors.push(`api.${method}(eId, [x,y,z]): position/velocity array must have 3 finite numbers.`);
        if (args.length > 2) warnings.push(`api.${method}(eId, [x,y,z]): omit y and z when passing an array.`);
      } else if (args.length < 4) {
        errors.push(`api.${method}(eId, x, y, z): expected 3 numbers or [x,y,z].`);
      }
      break;
    }
    case 'setEntityRotation': {
      const [, rx, ry, rz] = args;
      if ([rx, ry, rz].some((v) => isNum(v) && Math.abs(v) > Math.PI * 2 + 0.05)) {
        warnings.push(
          `api.setEntityRotation(${args[0]}, ${rx}, ${ry}, ${rz}): angle > 2π detected! Real Bloxd takes NEGATED intrinsic YXZ RADIANS (0..2π), NOT degrees!`,
        );
      }
      break;
    }
    case 'attemptCreateMeshEntity':
    case 'updateMeshEntity': {
      const type = method === 'attemptCreateMeshEntity' ? args[0] : args[1];
      const opts = method === 'attemptCreateMeshEntity' ? args[1] : args[2];
      if (typeof type === 'string' && !MESH_TYPE_SET.has(type)) {
        errors.push(`api.${method}: invalid MeshType "${type}". Valid types: ${SPEC.meta.meshTypes.join(', ')}.`);
      }
      if (opts && typeof opts === 'object') {
        if (type === 'Box') {
          for (const dim of ['width', 'height', 'depth']) {
            if (method === 'attemptCreateMeshEntity' && !isNum(opts[dim])) {
              errors.push(`api.attemptCreateMeshEntity("Box"): opts.${dim} must be a finite number.`);
            } else if (opts[dim] !== undefined && opts[dim] <= 0) {
              warnings.push(`api.${method}("Box"): opts.${dim}=${opts[dim]} should be > 0.`);
            }
          }
          for (const cf of ['diffuseColor', 'emissiveColor']) {
            if (opts[cf] !== undefined) {
              if (!isVec3(opts[cf])) {
                errors.push(`api.${method}("Box"): opts.${cf} must be [r, g, b] numbers (0..255).`);
              } else if (opts[cf].some((v) => v < 0 || v > 255)) {
                warnings.push(`api.${method}("Box"): opts.${cf}=${JSON.stringify(opts[cf])} has channel outside 0..255.`);
              } else if (opts[cf].every((v) => v > 0 && v <= 1) && opts[cf].some((v) => v < 1)) {
                warnings.push(`api.${method}("Box"): opts.${cf} looks normalized (0..1); Bloxd Box colors use 0..255!`);
              }
            }
          }
          if (opts.texture) {
            const vr = validateBlockName(opts.texture);
            if (!vr.valid) warnings.push(`api.${method}("Box"): opts.texture ${vr.reason}`);
            if (opts.animateTexture && !isBlockAnimated(opts.texture)) {
              warnings.push(`api.${method}("Box"): animateTexture=true requires an animated block texture (e.g. "Lava", "Red Portal").`);
            }
          }
        } else if (type === 'BloxdBlock') {
          if (typeof opts.blockName === 'string') {
            const vr = validateBlockName(opts.blockName);
            if (!vr.valid) warnings.push(`api.${method}("BloxdBlock"): ${vr.reason}`);
          }
        } else if (type === 'Person') {
          if (opts.pose && !POSE_SET.has(opts.pose)) {
            warnings.push(`api.${method}("Person"): unknown pose "${opts.pose}". Valid: ${SPEC.assets.poses.join(', ')}.`);
          }
        }
      }
      if (method === 'attemptCreateMeshEntity' && args[3] && typeof args[3] === 'object') {
        const po = args[3];
        if (isNum(po.width) && po.width > LIMITS.maxPhysicsBodyWidth) {
          warnings.push(`Physics body width ${po.width} exceeds max ${LIMITS.maxPhysicsBodyWidth} (capped per 15 Nov 2026 rule).`);
        }
        if (isNum(po.height) && po.height > LIMITS.maxPhysicsBodyHeight) {
          warnings.push(`Physics body height ${po.height} exceeds max ${LIMITS.maxPhysicsBodyHeight} (capped per 15 Nov 2026 rule).`);
        }
      }
      break;
    }
    case 'animateEntity': {
      const anim = args[1];
      if (anim && typeof anim === 'object') {
        const len = JSON.stringify(anim).length;
        if (len > LIMITS.maxAnimateEntityArgChars) {
          warnings.push(`api.animateEntity: serialized animation is ${len} chars, exceeding safe single-call limit (${LIMITS.maxAnimateEntityArgChars} chars). Split into sequential clips.`);
        }
      }
      break;
    }
    case 'setClientOption':
    case 'getClientOption':
    case 'setClientOptionToDefault': {
      const opt = args[1];
      if (typeof opt === 'string' && !CLIENT_OPTION_SET.has(opt)) {
        const sugg = fuzzySuggest(opt, Object.keys(SPEC.clientOptions), 4);
        warnings.push(`api.${method}: unknown client option "${opt}".${sugg.length ? ` Did you mean: ${sugg.join(', ')}?` : ''}`);
      }
      if (method === 'setClientOption') {
        if (opt === 'music' && args[2] !== null && typeof args[2] === 'string' && !SONG_SET.has(args[2])) {
          const sugg = fuzzySuggest(args[2], SPEC.assets.songs.map((s) => s.name), 3);
          warnings.push(`api.setClientOption("music"): unknown song "${args[2]}".${sugg.length ? ` Suggestions: ${sugg.join(', ')}` : ''}`);
        }
        if (opt === 'dialogue' && args[2] && typeof args[2] === 'object' && typeof args[2].voice === 'string') {
          if (!VOICE_PRESET_SET.has(args[2].voice)) {
            warnings.push(`api.setClientOption("dialogue"): unknown voice preset "${args[2].voice}". Valid: ${SPEC.meta.dialogueVoices.join(', ')}.`);
          }
        }
        if (opt === 'gameCamera' && args[2] && typeof args[2] === 'object') {
          const modes = ['default', 'fixed', 'follow', 'path', 'frame'];
          if (args[2].mode && !modes.includes(args[2].mode)) {
            errors.push(`api.setClientOption("gameCamera"): invalid mode "${args[2].mode}". Valid: ${modes.join(', ')}.`);
          }
        }
      }
      break;
    }
    case 'setClientOptions': {
      if (args[1] && typeof args[1] === 'object') {
        for (const k of Object.keys(args[1])) {
          if (!CLIENT_OPTION_SET.has(k)) {
            const sugg = fuzzySuggest(k, Object.keys(SPEC.clientOptions), 3);
            warnings.push(`api.setClientOptions: unknown client option "${k}".${sugg.length ? ` Did you mean: ${sugg.join(', ')}?` : ''}`);
          }
        }
      }
      break;
    }
    case 'setOtherEntitySetting':
    case 'getOtherEntitySetting':
    case 'setOtherEntitySettingToDefault': {
      const k = args[2];
      if (typeof k === 'string' && !ENTITY_SETTING_SET.has(k)) {
        const sugg = fuzzySuggest(k, Object.keys(SPEC.entitySettings), 3);
        warnings.push(`api.${method}: unknown entity setting "${k}".${sugg.length ? ` Did you mean: ${sugg.join(', ')}?` : ''}`);
      }
      break;
    }
    case 'setEveryoneSettingForPlayer':
    case 'setTargetedPlayerSettingForEveryone': {
      const k = args[1];
      if (typeof k === 'string' && !ENTITY_SETTING_SET.has(k)) {
        const sugg = fuzzySuggest(k, Object.keys(SPEC.entitySettings), 3);
        warnings.push(`api.${method}: unknown entity setting "${k}".${sugg.length ? ` Did you mean: ${sugg.join(', ')}?` : ''}`);
      }
      break;
    }
    case 'setMobSetting':
    case 'getMobSetting':
    case 'setDefaultMobSetting':
    case 'getDefaultMobSetting': {
      const k = args[1];
      if (typeof k === 'string' && !MOB_SETTING_SET.has(k)) {
        const sugg = fuzzySuggest(k, Object.keys(SPEC.mobSettings), 3);
        warnings.push(`api.${method}: unknown mob setting "${k}".${sugg.length ? ` Did you mean: ${sugg.join(', ')}?` : ''}`);
      }
      break;
    }
    case 'setVehicleSetting':
    case 'getVehicleSetting': {
      const k = args[1];
      if (typeof k === 'string' && !isValidVehicleSetting(k)) {
        const sugg = fuzzySuggest(k, Object.keys(SPEC.vehicleSettings), 3);
        warnings.push(`api.${method}: unknown vehicle setting "${k}".${sugg.length ? ` Did you mean: ${sugg.join(', ')}?` : ''}`);
      }
      break;
    }
    case 'attemptSpawnVehicle': {
      if (typeof args[0] === 'string' && !VEHICLE_NAME_SET.has(args[0])) {
        const sugg = fuzzySuggest(args[0], SPEC.vehicleNames, 4);
        warnings.push(`api.attemptSpawnVehicle: unknown vehicle "${args[0]}".${sugg.length ? ` Suggestions: ${sugg.join(', ')}` : ''}`);
      }
      break;
    }
    case 'giveItem':
    case 'setItemSlot':
    case 'removeItemName':
    case 'hasItem':
    case 'findItem':
    case 'getInventoryItemAmount':
    case 'createItemDrop': {
      const itemIdx = method === 'setItemSlot' ? 2 : method === 'createItemDrop' ? 3 : 1;
      const nm = args[itemIdx];
      if (typeof nm === 'string' && nm !== '' && nm !== 'Air' && !ALL_GIVEABLE_SET.has(nm) && !validateBlockName(nm).valid) {
        const sugg = fuzzySuggest(nm, [...ITEM_NAMES, ...BLOCK_NAMES], 4);
        warnings.push(`api.${method}: unknown item/block "${nm}".${sugg.length ? ` Did you mean: ${sugg.join(', ')}?` : ''}`);
      }
      break;
    }
    case 'playSound':
    case 'broadcastSound':
    case 'playClientPredictedSound': {
      const sIdx = method === 'broadcastSound' ? 0 : 1;
      const vIdx = sIdx + 1;
      const rIdx = sIdx + 2;
      if (typeof args[sIdx] === 'string') {
        const matches = resolveSoundMatches(args[sIdx]);
        if (!matches.length) {
          const sugg = fuzzySuggest(args[sIdx], SPEC.assets.soundEffects, 4);
          warnings.push(`api.${method}: unknown sound/prefix "${args[sIdx]}".${sugg.length ? ` Suggestions: ${sugg.join(', ')}` : ''}`);
        }
      }
      if (isNum(args[vIdx]) && (args[vIdx] < 0 || args[vIdx] > 1)) {
        warnings.push(`api.${method}: volume=${args[vIdx]} outside recommended 0..1 range.`);
      }
      if (isNum(args[rIdx]) && (args[rIdx] < 0.5 || args[rIdx] > 4)) {
        warnings.push(`api.${method}: rate=${args[rIdx]} outside documented 0.5..4 range.`);
      }
      break;
    }
    case 'playParticleEffect': {
      const o = args[0];
      if (o && typeof o === 'object') {
        if (typeof o.texture === 'string' && !PARTICLE_TEXTURE_SET.has(o.texture) && !PARTICLE_PRESET_SET.has(o.texture)) {
          warnings.push(`api.playParticleEffect: unknown texture "${o.texture}". Valid textures: ${SPEC.assets.particleTextures.join(', ')}.`);
        }
      }
      break;
    }
    case 'setPlayerPose': {
      if (typeof args[1] === 'string' && !POSE_SET.has(args[1])) {
        warnings.push(`api.setPlayerPose: unknown pose "${args[1]}". Valid poses: ${SPEC.assets.poses.join(', ')}.`);
      }
      break;
    }
    case 'changePlayerIntoSkin': {
      const [, part, skinName] = args;
      if (typeof part === 'string' && !SKIN_PART_SET.has(part)) {
        warnings.push(`api.changePlayerIntoSkin: unknown skin part "${part}". Valid: ${Object.keys(SPEC.assets.skinParts).join(', ')}.`);
      } else if (typeof part === 'string' && typeof skinName === 'string') {
        const validSet = SKIN_PART_VALUES[part];
        const okNpc = part === 'head' && NPC_SKIN_SET.has(skinName);
        if (validSet && !validSet.has(skinName) && !okNpc) {
          warnings.push(`api.changePlayerIntoSkin: unknown "${part}" skin "${skinName}".`);
        }
      }
      break;
    }
    case 'setPlayerGamemode': {
      if (typeof args[1] === 'string' && !GAMEMODE_SET.has(args[1].toLowerCase())) {
        warnings.push(`api.setPlayerGamemode: unknown gamemode "${args[1]}". Valid: ${SPEC.meta.gamemodes.join(', ')}.`);
      }
      break;
    }
    case 'addQTE': {
      const qp = args[1];
      if (qp && typeof qp === 'object' && qp.type && !QTE_TYPE_SET.has(qp.type)) {
        errors.push(`api.addQTE: invalid QTE type "${qp.type}". Valid: ${SPEC.meta.qteTypes.join(', ')}.`);
      }
      break;
    }
    case 'sendMessage':
    case 'broadcastMessage': {
      const msgIdx = method === 'sendMessage' ? 1 : 0;
      const styIdx = msgIdx + 1;
      const alreadyReportedCss = errors.some((e) => e.includes('CustomTextStyling'));
      if (!alreadyReportedCss) {
        for (const e of validateCustomTextStyling(args[msgIdx])) errors.push(`api.${method}: ${e}`);
      }
      const st = args[styIdx];
      if (st && typeof st === 'object') {
        if (st.color !== undefined && !isValidPlainCssColor(st.color)) {
          errors.push(`api.${method}: style.color "${st.color}" is not a valid plain CSS colour.`);
        }
        if (typeof args[msgIdx] !== 'string') {
          warnings.push(`api.${method}: style argument is ignored when message is a CustomTextStyling array.`);
        }
      }
      break;
    }
    case 'attemptApplyDamage': {
      const o = args[0];
      if (o && typeof o === 'object' && o.damageCause != null && !DAMAGE_CAUSE_SET.has(o.damageCause)) {
        warnings.push(`api.attemptApplyDamage: unknown damageCause "${o.damageCause}". Valid: ${SPEC.meta.damageCauses.join(', ')}.`);
      }
      break;
    }
    case 'setCallbackValueFallback': {
      if (typeof args[0] === 'string' && !CALLBACK_SET.has(args[0])) {
        const sugg = fuzzySuggest(args[0], CALLBACK_NAMES, 4);
        warnings.push(`api.setCallbackValueFallback: unknown callback "${args[0]}".${sugg.length ? ` Did you mean: ${sugg.join(', ')}?` : ''}`);
      }
      break;
    }
    default:
      break;
  }

  // Helpful entity-existence check when world is passed
  if (world && args[0] !== undefined && meta.params[0]) {
    const p0t = meta.params[0].type;
    if ((p0t === 'PlayerId') && typeof args[0] === 'string' && !world.players.has(args[0]) && !['playerIsInGame', 'playerIsLoggedIn', 'checkValid', 'getPlayerDbValue', 'setPlayerDbValue', 'deletePlayerDbValue', 'deleteAllPlayerDbValues'].includes(method)) {
      warnings.push(`api.${method}: playerId "${args[0]}" is not currently in the simulated world (active: [${[...world.players.keys()].join(', ')}]).`);
    }
    if ((p0t === 'MobId') && typeof args[0] === 'string' && !world.mobs.has(args[0]) && method !== 'checkValid') {
      warnings.push(`api.${method}: mobId "${args[0]}" is not an active mob.`);
    }
  }

  return { errors, warnings };
}

/** Static linter for Bloxd JS / TS code (no execution required). */
export function lintBloxdCode(code, { mode = 'world', isTypeScript = false } = {}) {
  const errors = [];
  const warnings = [];
  const info = [];
  const lines = String(code).split(/\r?\n/);
  const chars = String(code).length;

  // 1. Editor size limits
  if (mode === 'block') {
    if (chars > LIMITS.codeBlockChars) {
      errors.push(`Code Block size ${chars} chars exceeds Bloxd limit of ${LIMITS.codeBlockChars} chars.`);
    }
    if (lines.length > LIMITS.codeBlockLines) {
      errors.push(`Code Block has ${lines.length} lines, exceeding Bloxd limit of ${LIMITS.codeBlockLines} lines.`);
    }
    if (/^\s*press to code\s*$/i.test(lines[0] || '')) {
      info.push('Code Blocks do not need a "press to code" first line (Bloxd strips it automatically).');
    }
  } else if (mode === 'board') {
    if (!/^\s*press to code\s*$/i.test(lines[0] || '')) {
      errors.push('A Code Board must start with "press to code" on its own first line.');
    }
    if (chars > 600) {
      warnings.push(`Board text is ${chars} chars — Bloxd boards only hold short snippets; prefer a Code Block for longer code.`);
    }
  } else {
    if (chars > LIMITS.worldCodeChars) {
      errors.push(`World Code size ${chars} chars exceeds Bloxd limit of ${LIMITS.worldCodeChars} chars.`);
    }
  }

  // Strip comments & single/double strings carefully for identifier scanning
  const stripped = stripCommentsAndStrings(code);
  const importsHelpers = /from\s+["']@plugins\/helpers["']/.test(code);

  // 2. Disallowed QuickJS / non-Bloxd globals & async APIs
  const forbidden = [
    ['window', 'Browser global `window` does not exist in Bloxd QuickJS.'],
    ['document', 'Browser global `document` does not exist in Bloxd QuickJS.'],
    ['fetch', 'Network `fetch()` is blocked in Bloxd QuickJS.'],
    ['XMLHttpRequest', 'Network `XMLHttpRequest` is blocked in Bloxd QuickJS.'],
    ['WebSocket', 'Network `WebSocket` is blocked in Bloxd QuickJS.'],
    ['localStorage', 'Use api.setPlayerDbValue / api.setLobbyDbValue instead of localStorage.'],
    ['process', 'Node.js `process` does not exist in Bloxd QuickJS.'],
    ['require', 'CommonJS `require()` does not exist in Bloxd; use ES `import` in multi-file World Code.'],
    ['Buffer', 'Node.js `Buffer` does not exist in Bloxd QuickJS.'],
  ];
  for (const [ident, msg] of forbidden) {
    if (new RegExp(`(?<![.\\w$])${ident}(?![\\w$])`).test(stripped)) {
      errors.push(msg);
    }
  }
  for (const timer of ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval']) {
    if (new RegExp(`(?<![.\\w$])${timer}\\s*\\(`).test(stripped) && !importsHelpers) {
      errors.push(`\`${timer}()\` does not exist natively in Bloxd QuickJS! Import it with: import { ${timer} } from "@plugins/helpers" (World Code only) or track elapsed ms in tick(ms).`);
    }
  }
  if (/\basync\s+(function|\(|\w+\s*=>)/.test(stripped) || /\bawait\b/.test(stripped)) {
    warnings.push('Async/await has no event loop in Bloxd QuickJS. Use tick(ms) or generator functions (function*) instead.');
  }

  // 3. Check all api.<name> references
  const seenApi = new Set();
  for (const m of stripped.matchAll(/\bapi\.([A-Za-z_$][\w$]*)\b/g)) {
    const nm = m[1];
    if (nm === 'ownerDbId' || seenApi.has(nm)) continue;
    seenApi.add(nm);
    if (nm in SPEC.meta.deprecatedDbAliases) {
      warnings.push(`api.${nm} is a deprecated/renamed casing — use api.${SPEC.meta.deprecatedDbAliases[nm]} instead.`);
    } else if (!API_METHOD_SET.has(nm)) {
      const sugg = fuzzySuggest(nm, API_METHOD_NAMES, 4);
      errors.push(`Unknown API method \`api.${nm}\`.${sugg.length ? ` Did you mean: ${sugg.join(', ')}?` : ''}`);
    }
  }

  // 4. Detect suspicious callback typos in World Code (`onPlayerFoo = ...` or `function onPlayerFoo`)
  if (mode === 'world') {
    for (const m of stripped.matchAll(/(?:^|[;\n])\s*(?:function\s+)?(on[A-Z][\w$]*)\s*(?:\(|=)/g)) {
      const cb = m[1];
      if (!CALLBACK_SET.has(cb)) {
        const sugg = fuzzySuggest(cb, CALLBACK_NAMES, 3);
        warnings.push(`"${cb}" looks like a callback but is not one of the 85 official Bloxd callbacks.${sugg.length ? ` Did you mean: ${sugg.join(', ')}?` : ''}`);
      }
    }
  } else {
    if (/\btick\s*=|\bfunction\s+tick\s*\(/.test(stripped)) {
      warnings.push('Defining `tick` inside a Code Block will NOT run every frame — put callbacks in World Code (F8).');
    }
  }

  // 5. Literal degree check in setEntityRotation(e, x, y, z)
  for (const m of code.matchAll(/\bapi\.setEntityRotation\s*\([^,]+,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/g)) {
    const vals = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (vals.some((v) => Math.abs(v) > Math.PI * 2 + 0.05)) {
      warnings.push(`api.setEntityRotation(..., ${vals.join(', ')}) looks like DEGREES! Bloxd expects negated intrinsic YXZ RADIANS (0..2π).`);
    }
  }

  // 6. Check literal url(...) in CustomTextStyling colours
  if (/colou?r\s*:\s*["'][^"']*url\s*\(/i.test(code)) {
    errors.push('CSS url() inside text style colour/color is refused by Bloxd (since 2 Nov 2026). Use plain CSS colours.');
  }

  // 7. Check @plugins/* imports
  for (const m of code.matchAll(/from\s+["'](@plugins\/[^"']+)["']/g)) {
    const mod = m[1];
    if (!(mod in SPEC.meta.plugins)) {
      errors.push(`Unknown first-party plugin "${mod}". Available: ${Object.keys(SPEC.meta.plugins).join(', ')}.`);
    }
  }

  // 8. Check literal client option names
  for (const m of code.matchAll(/\bapi\.(?:set|get)ClientOption(?:ToDefault)?\s*\([^,]+,\s*["']([^"']+)["']/g)) {
    if (!CLIENT_OPTION_SET.has(m[1])) {
      const sugg = fuzzySuggest(m[1], Object.keys(SPEC.clientOptions), 3);
      warnings.push(`Unknown client option "${m[1]}".${sugg.length ? ` Did you mean: ${sugg.join(', ')}?` : ''}`);
    }
  }

  // 9. Check literal syntax error check (for pure JS; TS is stripped by sandbox)
  if (!isTypeScript && mode !== 'world') {
    const body = mode === 'board' ? lines.slice(1).join('\n') : code.replace(/^\s*press to code\s*\r?\n/i, '');
    try {
      new Function('api', 'myId', 'playerId', 'thisPos', body);
    } catch (e) {
      errors.push(`SyntaxError: ${e.message}`);
    }
  }

  return {
    ok: errors.length === 0,
    mode,
    chars,
    lines: lines.length,
    charLimit: mode === 'world' ? LIMITS.worldCodeChars : LIMITS.codeBlockChars,
    lineLimit: mode === 'block' ? LIMITS.codeBlockLines : null,
    apiMethodsUsed: [...seenApi].sort(),
    errors,
    warnings,
    info,
  };
}

function stripCommentsAndStrings(src) {
  let out = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i], next = src[i + 1];
    if (c === '/' && next === '/') {
      while (i < n && src[i] !== '\n') i++;
      out += '\n';
    } else if (c === '/' && next === '*') {
      i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) {
        if (src[i] === '\n') out += '\n';
        i++;
      }
      i += 2;
    } else if (c === '"' || c === "'" || c === '`') {
      const q = c;
      out += ' ';
      i++;
      while (i < n && src[i] !== q) {
        if (src[i] === '\\') i += 2;
        else { if (src[i] === '\n') out += '\n'; i++; }
      }
      i++;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}
