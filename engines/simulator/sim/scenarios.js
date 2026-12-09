// Realistic player/game actions (chaining exact Bloxd callbacks + prevent* handling)
// and declarative automated scenario runner (sim_run_test_suite).
import { BloxdWorld } from './world.js';
import { loadWorldCode, runCodeBlock } from './sandbox.js';

export const PLAYER_ACTION_TYPES = [
  'join', 'leave', 'move', 'jump', 'crouch', 'look', 'chat', 'command',
  'click', 'click_up', 'alt_action', 'place_block', 'break_block',
  'attack_player', 'attack_mob', 'attack_mesh', 'shoot_bow', 'toggle_door',
  'drop_item', 'pickup_item',
  'select_slot', 'open_chest', 'craft', 'buy_shop_item', 'finish_qte',
  'press_button', 'release_button', 'enter_vehicle', 'exit_vehicle',
  'respawn', 'ui_response', 'emote', 'fish', 'claim_task', 'periodic_save', 'close',
];

export function performPlayerAction(world, opts = {}) {
  const { action, playerId = 'p1' } = opts;
  const p = world.players.get(playerId);
  const startChat = world.chatMessages.length;
  const startLog = world.logs.length;
  const startWarn = world.warnings.length;
  const startErr = world.errors.length;
  let outcome = null;
  let prevented = false;

  const needPlayer = () => {
    if (!p) throw new Error(`Player "${playerId}" is not in world "${world.name}". Active: [${[...world.players.keys()].join(', ')}]`);
    return p;
  };

  switch (action) {
    case 'join': {
      if (p) throw new Error(`Player "${playerId}" is already in world.`);
      const added = world.addPlayer({
        id: playerId,
        name: opts.name || `Player_${playerId}`,
        dbId: opts.dbId,
        pos: opts.pos || [0, 0, 0],
        facing: opts.facing || [0, 0, 1],
        gamemode: opts.gamemode || 'survival',
        mobile: opts.mobile,
        party: opts.party,
        fromReset: opts.fromReset,
      }, true);
      outcome = { joined: added.id, dbId: added.dbId, pos: added.pos };
      break;
    }
    case 'leave': {
      needPlayer();
      world.removePlayer(playerId, !!opts.serverIsShuttingDown);
      outcome = { left: playerId };
      break;
    }
    case 'move': {
      const pl = needPlayer();
      const target = opts.pos || [pl.pos[0], pl.pos[1], pl.pos[2]];
      world.rawApi.setPosition(playerId, target[0], target[1], target[2]);
      if (opts.facing) world.rawApi.setCameraDirection(playerId, opts.facing);
      outcome = { pos: pl.pos.slice(), isOnGround: pl.physicsState.isOnGround };
      break;
    }
    case 'look': {
      const pl = needPlayer();
      world.rawApi.setCameraDirection(playerId, opts.facing || [0, 0, 1]);
      outcome = { facing: pl.facing.slice(), target: world.rawApi.getPlayerTargetInfo(playerId) };
      break;
    }
    case 'jump': {
      const pl = needPlayer();
      const jumpMult = pl.clientOptions.jumpAmount ?? 1;
      pl.vel[1] = 8.5 * jumpMult;
      pl.physicsState.isOnGround = false;
      world.fireCallback('onPlayerJump', [playerId]);
      outcome = { vel: pl.vel.slice() };
      break;
    }
    case 'crouch': {
      const pl = needPlayer();
      pl.crouching = opts.crouching !== undefined ? !!opts.crouching : !pl.crouching;
      outcome = { crouching: pl.crouching };
      break;
    }
    case 'chat': {
      needPlayer();
      const message = String(opts.message ?? '');
      const channel = opts.channel ?? null;
      const r = world.fireCallback('onPlayerChat', [playerId, message, channel]);
      if (r === false) {
        prevented = true;
      } else {
        world.chatMessages.push({ tick: world.tickCount, from: playerId, to: '*', message, callbackResult: r });
      }
      outcome = { callbackResult: r, prevented };
      break;
    }
    case 'command': {
      needPlayer();
      const cmd = String(opts.command ?? '').replace(/^\//, '');
      const handled = world.fireCallback('playerCommand', [playerId, cmd]);
      outcome = { command: cmd, handled: !!handled };
      break;
    }
    case 'click': {
      needPlayer();
      const r = world.fireCallback('onPlayerClick', [playerId, !!opts.wasAltClick]);
      outcome = { callbackResult: r };
      break;
    }
    case 'click_up': {
      needPlayer();
      const r = world.fireCallback('onPlayerClickUp', [playerId, !!opts.wasAltClick]);
      outcome = { callbackResult: r };
      break;
    }
    case 'alt_action': {
      needPlayer();
      const [ax, ay, az] = opts.pos || [0, 0, 0];
      const targetBlock = world.getBlockAt(Math.floor(ax), Math.floor(ay), Math.floor(az));
      const targetEId = opts.targetId || null;
      const att = world.fireCallback('onPlayerAttemptAltAction', [playerId, ax, ay, az, targetBlock, targetEId]);
      if (att === 'preventAction') {
        prevented = true;
        outcome = { callbackResult: att, prevented: true };
      } else {
        const res = world.fireCallback('onPlayerAltAction', [playerId, ax, ay, az, targetBlock, targetEId]);
        const toggled = (ax !== null && ay !== null && az !== null) ? world.toggleBlockOpenState(ax, ay, az) : null;
        outcome = { callbackResult: res, prevented: false, ...(toggled ? { doorToggled: toggled } : {}) };
      }
      break;
    }
    case 'toggle_door': {
      needPlayer();
      const [dx, dy, dz] = (opts.pos || [0, 0, 0]).map(Math.floor);
      const toggled = world.toggleBlockOpenState(dx, dy, dz);
      if (!toggled) throw new Error(`Block at [${dx},${dy},${dz}] ("${world.getBlockAt(dx, dy, dz)}") is not a door, trapdoor, or gate.`);
      outcome = toggled;
      break;
    }
    case 'shoot_bow': {
      const pl = needPlayer();
      const charge = Math.max(0.05, Math.min(1, opts.charge ?? 1.0));
      const itemName = opts.withItem || 'Bow';
      const usedMs = Math.round(charge * 1000);
      world.fireCallback('onPlayerFinishChargingItem', [playerId, true, itemName, usedMs]);
      const dir = opts.facing || pl.facing || [0, 0, 1];
      const len = Math.hypot(dir[0], dir[1], dir[2]) || 1;
      // Nonlinear charge velocity curve: 8 m/s (tap) -> 28 m/s (full draw), damage 4 -> 22
      const curve = charge * (2 - charge * 0.5) / 1.5;
      const speed = Number((8 + 20 * curve).toFixed(2));
      const dmg = Math.round(4 + 18 * charge);
      const spawnPos = [pl.pos[0] + (dir[0] / len) * 0.6, pl.pos[1] + 1.4, pl.pos[2] + (dir[2] / len) * 0.6];
      const vel = [(dir[0] / len) * speed, (dir[1] / len) * speed, (dir[2] / len) * speed];
      const tId = world.rawApi.attemptCreateThrowable('Arrow', spawnPos, vel, playerId);
      const th = tId ? world.throwables.get(tId) : null;
      if (th) { th.customDamage = dmg; th.spawnTick = world.tickCount; }
      outcome = { throwableId: tId, charge, speed, damage: dmg, pos: spawnPos, vel };
      break;
    }
    case 'place_block':
    case 'break_block': {
      needPlayer();
      const [bx, by, bz] = (opts.pos || [0, 0, 0]).map(Math.floor);
      const fromBlock = world.getBlockAt(bx, by, bz);
      const toBlock = action === 'break_block' ? 'Air' : String(opts.blockName || 'Stone');
      if (!world._canPlayerChangeBlock(playerId, bx, by, bz, action === 'break_block' ? fromBlock : toBlock)) {
        prevented = true;
        outcome = { prevented: true, reason: 'Blocked by player block-change permissions / canChange=false', block: fromBlock };
        break;
      }
      const droppedItem = action === 'break_block' && fromBlock !== 'Air' ? fromBlock : null;
      const att = world.fireCallback('onPlayerAttemptChangeBlock', [playerId, bx, by, bz, fromBlock, toBlock, droppedItem, {}, {}]);
      if (att === 'preventChange') {
        prevented = true;
        outcome = { prevented: true, callbackResult: att, block: fromBlock };
        break;
      }
      world.setBlockAt(bx, by, bz, toBlock);
      const dropsPrevented = att === 'preventDrop';
      const ch = world.fireCallback('onPlayerChangeBlock', [playerId, bx, by, bz, fromBlock, toBlock, droppedItem, {}, {}, dropsPrevented]);
      if (ch === 'preventChange') {
        world.setBlockAt(bx, by, bz, fromBlock);
        prevented = true;
      }
      outcome = { pos: [bx, by, bz], fromBlock, toBlock: world.getBlockAt(bx, by, bz), callbackResult: ch, prevented };
      break;
    }
    case 'attack_player':
    case 'attack_mob': {
      const pl = needPlayer();
      const targetId = opts.targetId;
      world.fireCallback('onPlayerAttack', [playerId]);
      const held = pl.inventory[pl.selectedSlot];
      const usedItem = opts.withItem ?? held?.name ?? '';
      const isCrit = opts.isCrit === true || (!pl.physicsState?.isOnGround && pl.vel[1] < -0.5 && !pl.physicsState?.isInWater);
      const baseComputed = opts.damage !== undefined ? opts.damage : world.computeWeaponDamage(playerId, targetId, usedItem);
      const computedDmg = (opts.damage === undefined && isCrit) ? Math.round(baseComputed * 1.5) : baseComputed;
      const damaged = world._applyDamageInternal({
        eId: playerId,
        hitEId: targetId,
        attemptedDmgAmt: computedDmg,
        withItem: usedItem,
        bodyPartHit: opts.bodyPartHit ?? 'TorsoNode',
        attackDir: opts.attackDir ?? pl.facing,
        damageCause: opts.damageCause ?? 'Melee',
        isTrueDamage: !!opts.isTrueDamage,
      });
      const victim = world.entities.get(targetId);
      outcome = { damaged, isCrit, attemptedDamage: computedDmg, prevented: !damaged, targetHealth: victim?.health ?? 0, targetAlive: !!victim?.alive };
      prevented = !damaged;
      break;
    }
    case 'attack_mesh': {
      needPlayer();
      const targetId = opts.targetId;
      const dmg = opts.damage ?? 10;
      const r = world.fireCallback('onPlayerDamagingMeshEntity', [playerId, targetId, dmg, opts.withItem || '']);
      if (opts.breakMesh && r !== 'preventDamage' && world.meshes.has(targetId)) {
        world.fireCallback('onPlayerBreakMeshEntity', [playerId, targetId]);
        world.rawApi.deleteMeshEntity(targetId);
      }
      outcome = { targetId, callbackResult: r, stillExists: world.meshes.has(targetId) };
      break;
    }
    case 'drop_item': {
      const pl = needPlayer();
      const slot = opts.slot ?? pl.selectedSlot;
      const item = pl.inventory[slot];
      if (!item) { outcome = { dropped: false, reason: `Slot ${slot} is empty.` }; break; }
      const amt = Math.min(item.amount, opts.amount ?? item.amount);
      const r = world.fireCallback('onPlayerDropItem', [playerId, pl.pos[0], pl.pos[1], pl.pos[2], item.name, amt, slot]);
      if (r === 'preventDrop') {
        prevented = true;
        outcome = { dropped: false, prevented: true, callbackResult: r };
        break;
      }
      item.amount -= amt;
      if (item.amount <= 0) pl.inventory[slot] = null;
      let dropId = null;
      if (r !== 'allowButNoDroppedItemCreated') {
        dropId = world.rawApi.createItemDrop(pl.pos[0], pl.pos[1], pl.pos[2], item.name, amt, false, item.attributes);
      }
      world.fireCallback('onInventoryUpdated', [playerId]);
      outcome = { dropped: true, itemName: item.name, amount: amt, dropId, callbackResult: r };
      break;
    }
    case 'pickup_item': {
      const pl = needPlayer();
      const drop = world.itemDrops.get(opts.targetId);
      if (!drop) { outcome = { pickedUp: false, reason: `Drop "${opts.targetId}" not found.` }; break; }
      if (world.cantPickUp.get(playerId)?.has(drop.itemName)) {
        prevented = true;
        outcome = { pickedUp: false, prevented: true, reason: 'Blocked by setCantPickUpItem' };
        break;
      }
      const added = world.rawApi.giveItem(playerId, drop.itemName, drop.amount, drop.attributes);
      if (added > 0) {
        world.fireCallback('onPlayerPickedUpItem', [playerId, drop.itemName, added, drop.id]);
        if (added >= drop.amount) world.rawApi.deleteItemDrop(drop.id);
        else drop.amount -= added;
      }
      outcome = { pickedUp: added > 0, amount: added, itemName: drop.itemName };
      break;
    }
    case 'select_slot': {
      needPlayer();
      world.rawApi.setSelectedInventorySlotI(playerId, opts.slot ?? 0);
      outcome = { selectedSlot: world.rawApi.getSelectedInventorySlotI(playerId) };
      break;
    }
    case 'open_chest': {
      needPlayer();
      const [cx, cy, cz] = (opts.pos || [0, 0, 0]).map(Math.floor);
      const isMoon = !!opts.isMoonstone;
      const att = world.fireCallback('onPlayerAttemptOpenChest', [playerId, cx, cy, cz, isMoon]);
      if (att === 'preventOpen') {
        prevented = true;
        outcome = { opened: false, prevented: true };
      } else {
        p.openChestPos = [cx, cy, cz];
        world.fireCallback('onPlayerOpenedChest', [playerId, cx, cy, cz, isMoon]);
        outcome = { opened: true, pos: [cx, cy, cz], isMoonstone: isMoon };
      }
      break;
    }
    case 'craft': {
      needPlayer();
      const itemName = String(opts.itemName || 'Stone');
      const amt = opts.amount ?? 1;
      const att = world.fireCallback('onPlayerAttemptCraft', [playerId, itemName, amt]);
      if (att === 'preventCraft') {
        prevented = true;
        outcome = { crafted: false, prevented: true };
      } else {
        world.rawApi.giveItem(playerId, itemName, amt);
        world.fireCallback('onPlayerCraft', [playerId, itemName, amt]);
        outcome = { crafted: true, itemName, amount: amt };
      }
      break;
    }
    case 'buy_shop_item': {
      needPlayer();
      const r = world.fireCallback('onPlayerBoughtShopItem', [playerId, opts.categoryKey || 'default', opts.itemKey || 'item', opts.info || {}]);
      outcome = { callbackResult: r };
      break;
    }
    case 'finish_qte': {
      const pl = needPlayer();
      const qteId = opts.qteId || [...pl.activeQtes.keys()][0];
      const succeeded = opts.succeeded !== false;
      if (qteId) pl.activeQtes.delete(qteId);
      const r = world.fireCallback('onPlayerFinishQTE', [playerId, qteId || null, succeeded]);
      outcome = { qteId, succeeded, callbackResult: r };
      break;
    }
    case 'press_button': {
      needPlayer();
      outcome = { callbackResult: world.fireCallback('onPlayerPressedButton', [playerId, opts.buttonId || 'btn']) };
      break;
    }
    case 'release_button': {
      needPlayer();
      outcome = { callbackResult: world.fireCallback('onPlayerReleasedButton', [playerId, opts.buttonId || 'btn']) };
      break;
    }
    case 'enter_vehicle': {
      needPlayer();
      const ok = world.rawApi.setPlayerVehicle(playerId, opts.targetId, opts.seatIdx);
      outcome = { entered: ok, vehicleId: opts.targetId };
      break;
    }
    case 'exit_vehicle': {
      needPlayer();
      outcome = { exited: world.rawApi.exitPlayerVehicle(playerId) };
      break;
    }
    case 'respawn': {
      const pl = needPlayer();
      world.rawApi.forceRespawn(playerId, opts.pos);
      outcome = { pos: pl.pos.slice(), health: pl.health, alive: pl.alive };
      break;
    }
    case 'ui_response': {
      const pl = needPlayer();
      const reqId = opts.requestId || [...pl.uiRequests.keys()][0];
      if (reqId) pl.uiRequests.delete(reqId);
      outcome = { callbackResult: world.fireCallback('onUiRequestResponded', [playerId, reqId, opts.response]) };
      break;
    }
    case 'emote': {
      needPlayer();
      outcome = { callbackResult: world.fireCallback('onPlayerPlayedEmote', [playerId, opts.emote || 'wave']) };
      break;
    }
    case 'fish': {
      needPlayer();
      const att = world.fireCallback('onPlayerAttemptFish', [playerId]);
      if (att === 'preventFish') {
        prevented = true;
        outcome = { prevented: true, callbackResult: att };
      } else if (opts.succeeded === false) {
        outcome = { caught: false, callbackResult: world.fireCallback('onPlayerFailedFishCatch', [playerId]) };
      } else {
        const catchItem = opts.itemName || 'Raw Fish';
        const r = world.fireCallback('onPlayerSucceededFishCatch', [playerId, catchItem]);
        if (r !== 'preventItemGrant') world.rawApi.giveItem(playerId, catchItem, 1);
        outcome = { caught: true, itemName: catchItem, callbackResult: r };
      }
      break;
    }
    case 'claim_task': {
      needPlayer();
      outcome = { callbackResult: world.fireCallback('onTaskClaimed', [playerId, opts.taskId || 'task_1']) };
      break;
    }
    case 'periodic_save': {
      outcome = { callbackResult: world.fireCallback('doPeriodicSave', []) };
      break;
    }
    case 'close': {
      outcome = { callbackResult: world.fireCallback('onClose', [!!opts.serverIsShuttingDown]) };
      break;
    }
    default:
      throw new Error(`Unknown action "${action}". Valid actions: ${PLAYER_ACTION_TYPES.join(', ')}`);
  }

  return {
    action,
    playerId,
    prevented,
    outcome,
    newChatMessages: world.chatMessages.slice(startChat),
    newLogs: world.logs.slice(startLog),
    newWarnings: world.warnings.slice(startWarn),
    newErrors: world.errors.slice(startErr),
  };
}

/** Run an end-to-end declarative test scenario in a fresh (or supplied) BloxdWorld. */
export function runTestSuite(spec = {}) {
  const world = new BloxdWorld({
    worldName: spec.worldName || 'test-suite',
    terrain: spec.terrain || 'flat',
    validationMode: spec.validationMode || 'warn',
    players: spec.players,
    schematics: spec.schematics,
    ownerDbId: spec.ownerDbId,
  });

  const stepResults = [];
  let lastCallbackReturn = undefined;
  let lastBlockResult = undefined;

  if (spec.worldCode || spec.files) {
    const loadRes = loadWorldCode(world, {
      code: spec.worldCode,
      files: spec.files,
      entryFile: spec.entryFile,
      isTypeScript: spec.isTypeScript,
    });
    stepResults.push({ step: 'loadWorldCode', ok: loadRes.ok, registeredCallbacks: loadRes.registeredCallbacks, runtimeError: loadRes.runtimeError });
  }

  for (let i = 0; i < (spec.steps || []).length; i++) {
    const st = spec.steps[i];
    try {
      if (st.type === 'code_block' || st.type === 'board') {
        const r = runCodeBlock(world, { ...st, mode: st.type === 'board' ? 'board' : 'block' });
        lastBlockResult = r.result;
        stepResults.push({ index: i, type: st.type, ok: r.ok, result: r.result, runtimeError: r.runtimeError });
      } else if (st.type === 'tick') {
        const count = Math.max(1, Math.min(10000, st.ticks ?? Math.ceil((st.ms ?? world.tickMs) / world.tickMs)));
        const stepMs = st.stepMs ?? world.tickMs;
        for (let k = 0; k < count; k++) world.stepTick(stepMs);
        stepResults.push({ index: i, type: 'tick', ok: true, ticks: count, totalTicks: world.tickCount, elapsedMs: world.elapsedMs });
      } else if (st.type === 'action') {
        const r = performPlayerAction(world, st);
        lastCallbackReturn = r.outcome?.callbackResult;
        stepResults.push({ index: i, type: 'action', action: st.action, ok: r.newErrors.length === 0, prevented: r.prevented, outcome: r.outcome });
      } else if (st.type === 'callback') {
        lastCallbackReturn = world.fireCallback(st.name, st.args || []);
        stepResults.push({ index: i, type: 'callback', name: st.name, ok: true, returned: lastCallbackReturn });
      } else {
        stepResults.push({ index: i, type: st.type, ok: false, error: `Unknown step type "${st.type}"` });
      }
    } catch (err) {
      stepResults.push({ index: i, type: st.type, ok: false, error: err?.message || String(err) });
    }
  }

  const assertions = [];
  for (const a of spec.assertions || []) {
    const res = evaluateAssertion(world, a, { lastCallbackReturn, lastBlockResult });
    assertions.push(res);
  }

  const passedAssertions = assertions.filter((x) => x.passed).length;
  const allStepsOk = stepResults.every((s) => s.ok);
  const passed = allStepsOk && passedAssertions === assertions.length && (spec.failOnErrors === false || world.errors.length === 0);

  return {
    passed,
    summary: world.getSummary(),
    meshVisibility: world.meshes.size ? world.getMeshVisibilityReport() : undefined,
    passedAssertions,
    totalAssertions: assertions.length,
    assertions,
    stepResults,
    logs: world.logs,
    chatMessages: world.chatMessages,
    warnings: world.warnings,
    errors: world.errors,
    world, // stripped before JSON output by tool wrapper
  };
}

function evaluateAssertion(world, a, ctx) {
  const pid = a.playerId || 'p1';
  switch (a.type) {
    case 'no_errors':
      return { type: a.type, passed: world.errors.length === 0, actual: world.errors.length, expected: 0 };
    case 'no_warnings':
      return { type: a.type, passed: world.warnings.length === 0, actual: world.warnings.length, expected: 0 };
    case 'health': {
      const actual = world.rawApi.getHealth(a.entityId || pid);
      return { type: a.type, passed: actual === a.expected, actual, expected: a.expected };
    }
    case 'alive': {
      const actual = world.rawApi.isAlive(a.entityId || pid);
      return { type: a.type, passed: actual === a.expected, actual, expected: a.expected };
    }
    case 'block': {
      const actual = world.getBlockAt(a.pos[0], a.pos[1], a.pos[2]);
      return { type: a.type, pos: a.pos, passed: actual === a.expected, actual, expected: a.expected };
    }
    case 'has_item': {
      const count = world.rawApi.getInventoryItemAmount(pid, a.itemName);
      const passed = a.minAmount !== undefined ? count >= a.minAmount : (a.expected !== undefined ? count === a.expected : count > 0);
      return { type: a.type, itemName: a.itemName, passed, actual: count, expected: a.expected ?? (a.minAmount !== undefined ? `>=${a.minAmount}` : '>0') };
    }
    case 'mesh_count': {
      const actual = world.meshes.size;
      const passed = a.max !== undefined ? actual <= a.max : actual === a.expected;
      return { type: a.type, passed, actual, expected: a.max !== undefined ? `<=${a.max}` : a.expected };
    }
    case 'no_culled_meshes': {
      const rep = world.getMeshVisibilityReport(pid);
      return { type: a.type, passed: rep.totalCulledForPlayer === 0, actual: rep.totalCulledForPlayer, expected: 0 };
    }
    case 'chat_contains': {
      const needle = String(a.text || '');
      const hit = world.chatMessages.some((m) => JSON.stringify(m.message).includes(needle));
      return { type: a.type, passed: hit, expected: needle };
    }
    case 'log_contains': {
      const needle = String(a.text || '');
      const hit = world.logs.some((l) => l.text.includes(needle));
      return { type: a.type, passed: hit, expected: needle };
    }
    case 'client_option': {
      const actual = world.rawApi.getClientOption(pid, a.option);
      return { type: a.type, option: a.option, passed: JSON.stringify(actual) === JSON.stringify(a.expected), actual, expected: a.expected };
    }
    case 'currency': {
      const actual = world.rawApi.getCurrencyAmount(pid, a.currency);
      return { type: a.type, currency: a.currency, passed: actual === a.expected, actual, expected: a.expected };
    }
    case 'lobby_db': {
      const actual = world.rawApi.getLobbyDbValue(a.key);
      return { type: a.type, key: a.key, passed: JSON.stringify(actual) === JSON.stringify(a.expected), actual, expected: a.expected };
    }
    case 'player_db': {
      const actual = world.rawApi.getPlayerDbValue(pid, a.key);
      return { type: a.type, key: a.key, passed: JSON.stringify(actual) === JSON.stringify(a.expected), actual, expected: a.expected };
    }
    case 'callback_returned': {
      return { type: a.type, passed: JSON.stringify(ctx.lastCallbackReturn) === JSON.stringify(a.expected), actual: ctx.lastCallbackReturn, expected: a.expected };
    }
    case 'block_result': {
      return { type: a.type, passed: JSON.stringify(ctx.lastBlockResult) === JSON.stringify(a.expected), actual: ctx.lastBlockResult, expected: a.expected };
    }
    case 'position_near': {
      const actual = world.rawApi.getPosition(a.entityId || pid);
      const tol = a.tolerance ?? 0.25;
      const d = actual ? Math.hypot(actual[0] - a.expected[0], actual[1] - a.expected[1], actual[2] - a.expected[2]) : Infinity;
      return { type: a.type, passed: d <= tol, actual, expected: a.expected, distance: Number(d.toFixed(4)) };
    }
    default:
      return { type: a.type, passed: false, error: `Unknown assertion type "${a.type}".` };
  }
}
