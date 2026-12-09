// Authentic QuickJS-style Bloxd.io VM Sandbox supporting:
// - Single & multi-file World Code (.js, .ts, .d.ts) with ES import/export, @bloxd, @plugins/*
// - Code Blocks (let/const isolated per click; var & globalThis persist; Result: capture; adjacent block chaining)
// - Code Boards ("press to code" first line check)
// - Blocked browser/Node globals (no fetch, window, document, setTimeout without @plugins/helpers, require, process)
import vm from 'node:vm';
import { transform } from 'sucrase';
import { CALLBACK_NAMES, LIMITS } from '../spec/index.js';
import { createPluginRegistry } from './plugins.js';
import { lintBloxdCode } from './validator.js';

function createBaseSandbox(world) {
  const blocked = (name, hint = '') => {
    const fn = () => {
      throw new ReferenceError(`${name} is not available in Bloxd.io QuickJS sandbox.${hint ? ' ' + hint : ''}`);
    };
    return fn;
  };

  const sandbox = {
    api: world.api,
    myId: null,
    playerId: null,
    thisPos: [0, 0, 0],
    console: {
      log: (...args) => world._recordLog(args, 'console.log'),
      warn: (...args) => world._recordLog(['[warn]', ...args], 'console.warn'),
      error: (...args) => world._recordLog(['[error]', ...args], 'console.error'),
      info: (...args) => world._recordLog(args, 'console.info'),
    },
    // Explicitly shadow disallowed globals so leaks cannot happen
    setTimeout: undefined,
    setInterval: undefined,
    clearTimeout: undefined,
    clearInterval: undefined,
    fetch: undefined,
    XMLHttpRequest: undefined,
    WebSocket: undefined,
    window: undefined,
    document: undefined,
    localStorage: undefined,
    sessionStorage: undefined,
    process: undefined,
    Buffer: undefined,
    require: undefined,
    global: undefined,
    queueMicrotask: blocked('queueMicrotask', 'Bloxd QuickJS has no async event loop.'),
  };
  const ctx = vm.createContext(sandbox, {
    name: `bloxd-${world.name}`,
    codeGeneration: { strings: false, wasm: false },
  });
  return ctx;
}

function normalizeVirtualPath(p) {
  let s = String(p).replace(/\\/g, '/').replace(/^\.\//, '');
  if (!s.startsWith('/')) s = '/' + s;
  return s;
}

function resolveRelativeImport(fromFile, spec, fileMap) {
  const baseDir = fromFile.slice(0, fromFile.lastIndexOf('/') + 1);
  const parts = (baseDir + spec).split('/');
  const resolved = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') resolved.pop();
    else resolved.push(part);
  }
  const candidate = '/' + resolved.join('/');
  const tries = [candidate, `${candidate}.ts`, `${candidate}.js`, `${candidate}/index.ts`, `${candidate}/index.js`];
  for (const t of tries) {
    if (fileMap.has(t)) return t;
  }
  throw new Error(`Cannot resolve import "${spec}" from "${fromFile}". Files available: ${[...fileMap.keys()].join(', ')}`);
}

function transpileCode(code, { isTypeScript = false, isModule = false } = {}) {
  const transforms = [];
  if (isTypeScript) transforms.push('typescript');
  if (isModule) transforms.push('imports');
  if (!transforms.length) return code;
  return transform(code, {
    transforms,
    disableESTransforms: true,
    keepUnusedImports: true,
  }).code;
}

/**
 * Load single-file or multi-file World Code into a BloxdWorld and register callbacks.
 * @param {BloxdWorld} world
 * @param {object} opts { code?, files?, entryFile?, isTypeScript?, timeoutMs? }
 */
export function loadWorldCode(world, opts = {}) {
  const timeoutMs = opts.timeoutMs ?? 1500;
  const rawFiles = new Map();

  if (opts.files && typeof opts.files === 'object') {
    for (const [k, v] of Object.entries(opts.files)) {
      rawFiles.set(normalizeVirtualPath(k), String(v));
    }
  } else if (typeof opts.code === 'string') {
    const ext = opts.isTypeScript ? 'ts' : 'js';
    rawFiles.set(`/index.${ext}`, opts.code);
  } else {
    throw new Error('Provide either `code` or `files` map.');
  }

  let entry = opts.entryFile ? normalizeVirtualPath(opts.entryFile) : null;
  if (!entry) {
    for (const c of ['/index.ts', '/index.js']) {
      if (rawFiles.has(c)) { entry = c; break; }
    }
    if (!entry) entry = [...rawFiles.keys()].find((f) => !f.endsWith('.d.ts')) || [...rawFiles.keys()][0];
  }
  if (!rawFiles.has(entry)) {
    throw new Error(`Entry file "${entry}" not found in files: ${[...rawFiles.keys()].join(', ')}`);
  }

  // Static lint across all non-.d.ts files + total char check
  let totalChars = 0;
  const lintWarnings = [];
  const lintErrors = [];
  for (const [fname, src] of rawFiles.entries()) {
    totalChars += src.length;
    if (fname.endsWith('.d.ts')) continue;
    const lr = lintBloxdCode(src, { mode: 'world', isTypeScript: fname.endsWith('.ts') || !!opts.isTypeScript });
    for (const e of lr.errors) lintErrors.push(`${fname}: ${e}`);
    for (const w of lr.warnings) lintWarnings.push(`${fname}: ${w}`);
  }
  if (totalChars > LIMITS.worldCodeChars) {
    lintErrors.push(`Combined project code is ${totalChars} chars (Bloxd World Code limit: ${LIMITS.worldCodeChars}).`);
  }

  // Reset callbacks & world context cleanly
  world.clearCallbacks();
  world.loadedPlugins.clear();
  world.loadedFiles = rawFiles;
  const ctx = createBaseSandbox(world);
  world.worldCodeContext = ctx;
  const plugins = createPluginRegistry(world);

  // Pre-seed callback slots as undefined globals on context
  for (const cb of CALLBACK_NAMES) {
    ctx[cb] = undefined;
  }

  const startWarnIdx = world.warnings.length;
  const startErrIdx = world.errors.length;
  const startLogIdx = world.logs.length;
  let runtimeError = null;

  const moduleCache = new Map();
  const hasModuleSyntax = (src) => /^\s*(?:import|export)\b/m.test(src);

  const runModule = (filePath, isEntry = false) => {
    if (moduleCache.has(filePath)) return moduleCache.get(filePath).exports;
    if (filePath.endsWith('.d.ts')) return {};

    const src = rawFiles.get(filePath);
    const isTs = filePath.endsWith('.ts') || !!opts.isTypeScript;
    const useMod = hasModuleSyntax(src) || rawFiles.size > 1;
    const modRec = { exports: {} };
    moduleCache.set(filePath, modRec);

    const localRequire = (spec) => {
      if (spec === '@bloxd' || spec.startsWith('@plugins/')) {
        return plugins.load(spec);
      }
      if (spec.startsWith('./') || spec.startsWith('../') || spec.startsWith('/')) {
        const target = resolveRelativeImport(filePath, spec, rawFiles);
        return runModule(target, false);
      }
      throw new Error(`Unsupported import "${spec}" in Bloxd World Code. Only relative files, "@bloxd", and "@plugins/*" are allowed.`);
    };

    const js = transpileCode(src, { isTypeScript: isTs, isModule: useMod });

    if (useMod && !isEntry) {
      // Isolated helper module
      const wrapped = `(function(exports, require, module) {\n${js}\n})`;
      const fn = vm.runInContext(wrapped, ctx, { filename: filePath, timeout: timeoutMs });
      fn(modRec.exports, localRequire, modRec);
      return modRec.exports;
    }

    if (useMod && isEntry) {
      // Entry module: expose `require`/`exports`/`module` briefly AND capture top-level `function onXxx()` / `onXxx = ...` declarations onto globalThis!
      const cbCapture = CALLBACK_NAMES
        .map((cb) => `if (typeof ${cb} === "function") globalThis[${JSON.stringify(cb)}] = ${cb};`)
        .join('\n');
      const wrapped = `(function(exports, require, module) {\n${js}\n;\n${cbCapture}\n})`;
      const fn = vm.runInContext(wrapped, ctx, { filename: filePath, timeout: timeoutMs });
      fn(modRec.exports, localRequire, modRec);
      return modRec.exports;
    }

    // Classic single-file World Code (top-level `function tick()` and `tick = () => {}` both land directly on ctx!)
    vm.runInContext(js, ctx, { filename: filePath, timeout: timeoutMs });
    return modRec.exports;
  };

  world._execDeadlineMs = Date.now() + timeoutMs;
  try {
    runModule(entry, true);
    // Sync all defined callback functions into world.userCallbacks
    for (const cb of CALLBACK_NAMES) {
      if (typeof ctx[cb] === 'function') {
        world.setUserCallback(cb, ctx[cb]);
      }
    }
  } catch (err) {
    runtimeError = err?.stack ? formatVmError(err) : String(err);
    world._recordError(`World Code load error: ${runtimeError}`, 'world_code');
  } finally {
    world._execDeadlineMs = Infinity;
  }

  return {
    ok: runtimeError === null && world.errors.length === startErrIdx,
    entryFile: entry,
    fileCount: rawFiles.size,
    totalChars,
    worldCodeLimit: LIMITS.worldCodeChars,
    registeredCallbacks: [...world.userCallbacks.keys()].sort(),
    loadedPlugins: [...world.loadedPlugins].sort(),
    runtimeError,
    lintErrors,
    lintWarnings,
    logs: world.logs.slice(startLogIdx),
    warnings: world.warnings.slice(startWarnIdx),
    errors: world.errors.slice(startErrIdx),
  };
}

/**
 * Execute a Bloxd Code Block or "press to code" Board click!
 * - `let`/`const` are scoped per run (do not persist across clicks)
 * - `var` & `globalThis.*` persist across clicks (authentic Bloxd QuickJS quirk!)
 * - Returns the completion value of the last statement as `result` ("Result: ...")
 * - Optionally triggers adjacent blocks (`adjacentBlocks: [{ pos, code, mode }]`)
 */
export function runCodeBlock(world, opts = {}) {
  const mode = opts.mode || 'block'; // 'block' | 'board'
  const timeoutMs = opts.timeoutMs ?? 1500;
  const rawCode = String(opts.code ?? '');
  const pos = Array.isArray(opts.pos) ? opts.pos.slice(0, 3).map(Number) : [0, 0, 0];
  const playerId = opts.playerId !== undefined
    ? opts.playerId
    : (world.players.size ? [...world.players.keys()][0] : null);

  if (playerId && opts.facing && world.players.has(playerId)) {
    world.rawApi.setCameraDirection(playerId, opts.facing);
  }

  const lint = lintBloxdCode(rawCode, { mode, isTypeScript: !!opts.isTypeScript });

  // Strip optional leading "press to code" line for block/board
  let body = rawCode;
  if (/^\s*press to code\s*(\r?\n|$)/i.test(body)) {
    body = body.replace(/^\s*press to code\s*(\r?\n|$)/i, '');
  }
  if (opts.isTypeScript) {
    body = transpileCode(body, { isTypeScript: true, isModule: false });
  }

  // Reuse persistent Code Block context (shares globals/vars across clicks, or shares World Code ctx if loaded!)
  const ctx = world.worldCodeContext || world.codeBlockContext || (world.codeBlockContext = createBaseSandbox(world));
  const prevMyId = ctx.myId;
  const prevPlayerId = ctx.playerId;
  const prevPos = ctx.thisPos;
  ctx.myId = playerId;
  ctx.playerId = playerId;
  ctx.thisPos = pos.slice();

  const startWarnIdx = world.warnings.length;
  const startErrIdx = world.errors.length;
  const startLogIdx = world.logs.length;
  const startChatIdx = world.chatMessages.length;
  const startSoundIdx = world.soundsPlayed.length;
  const startPartIdx = world.particlesPlayed.length;
  const prevMeshCount = world.meshes.size;
  const prevBlockCount = world.blocks.size;

  let result = undefined;
  let runtimeError = null;
  const t0 = Date.now();
  world._execDeadlineMs = t0 + timeoutMs;

  try {
    // Wrap inside a block `{ ... }` so `let`/`const` stay isolated per click
    // while `var` hoists to globalThis AND vm returns the last expression's completion value!
    const wrapped = `{\n${body}\n}`;
    result = vm.runInContext(wrapped, ctx, { filename: `${mode}@${pos.join(',')}.js`, timeout: timeoutMs });
  } catch (err) {
    runtimeError = formatVmError(err);
    world._recordError(`${mode === 'board' ? 'Board' : 'Code Block'} error: ${runtimeError}`, mode);
  } finally {
    world._execDeadlineMs = Infinity;
    ctx.myId = prevMyId;
    ctx.playerId = prevPlayerId;
    ctx.thisPos = prevPos;
  }

  // Re-sync callbacks if World Code was loaded and the block updated a global callback
  if (world.worldCodeContext) {
    for (const cb of CALLBACK_NAMES) {
      if (typeof ctx[cb] === 'function') world.setUserCallback(cb, ctx[cb]);
    }
  }

  // Trigger any adjacent chained code blocks/boards (orthogonal neighbors)
  const adjacentResults = [];
  if (Array.isArray(opts.adjacentBlocks)) {
    for (const adj of opts.adjacentBlocks) {
      adjacentResults.push(runCodeBlock(world, {
        code: adj.code,
        mode: adj.mode || 'block',
        pos: adj.pos || pos,
        playerId,
        isTypeScript: adj.isTypeScript,
        timeoutMs,
      }));
    }
  }

  const durationMs = Date.now() - t0;
  return {
    ok: runtimeError === null && world.errors.length === startErrIdx,
    mode,
    playerId,
    thisPos: pos,
    durationMs,
    chars: rawCode.length,
    lines: rawCode.split(/\r?\n/).length,
    fitsLimit: lint.errors.filter((e) => /exceeds Bloxd limit/.test(e)).length === 0,
    result: serializeResult(result),
    runtimeError,
    lintErrors: lint.errors,
    lintWarnings: lint.warnings,
    delta: {
      meshesCreated: world.meshes.size - prevMeshCount,
      modifiedBlocksDelta: world.blocks.size - prevBlockCount,
    },
    logs: world.logs.slice(startLogIdx),
    chatMessages: world.chatMessages.slice(startChatIdx),
    soundsPlayed: world.soundsPlayed.slice(startSoundIdx),
    particlesPlayed: world.particlesPlayed.slice(startPartIdx),
    warnings: world.warnings.slice(startWarnIdx),
    errors: world.errors.slice(startErrIdx),
    ...(adjacentResults.length ? { adjacentResults } : {}),
  };
}

function serializeResult(v) {
  if (v === undefined) return undefined;
  if (v === null || typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string') return v;
  try { return JSON.parse(JSON.stringify(v)); } catch { return String(v); }
}

function formatVmError(err) {
  if (!err) return 'Unknown error';
  const lines = String(err.stack || err.message || err).split('\n');
  // Keep top message + up to 4 relevant sandbox frames
  const relevant = [lines[0]];
  for (let i = 1; i < lines.length && relevant.length < 5; i++) {
    if (lines[i].includes('node:vm') || lines[i].includes('sandbox.js')) break;
    relevant.push(lines[i].trim());
  }
  return relevant.join(' | ');
}
