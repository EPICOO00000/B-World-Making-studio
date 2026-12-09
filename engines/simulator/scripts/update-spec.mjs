#!/usr/bin/env node
// Live Bloxd.io Docs Spec Updater + Changelog Diff Generator (MIT License).
// Usage:
//   node scripts/update-spec.mjs                        # Fetches https://bloxd.io/docs/llms-full.txt & updates spec + diff
//   node scripts/update-spec.mjs --file path/to/doc.txt # Use a local llms-full.txt snapshot (offline)
//   node scripts/update-spec.mjs --dry-run              # Show changelog diff without overwriting files
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(SCRIPT_DIR, '..');
const PARSER = path.join(SCRIPT_DIR, 'parse-spec.mjs');
const SPEC_PATH = fs.existsSync(path.join(ROOT, 'src', 'spec', 'bloxd-spec.json'))
  ? path.join(ROOT, 'src', 'spec', 'bloxd-spec.json')
  : path.join(ROOT, 'spec', 'bloxd-spec.json');
const DTS_PATH = fs.existsSync(path.join(ROOT, 'types', 'bloxd.d.ts'))
  ? path.join(ROOT, 'types', 'bloxd.d.ts')
  : path.join(ROOT, 'types', 'bloxd.d.ts');

const DOCS_URL = 'https://bloxd.io/docs/llms-full.txt';
const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const fileIdx = args.indexOf('--file');
const localFile = fileIdx >= 0 ? args[fileIdx + 1] : null;

function diffSets(oldArr, newArr) {
  const o = new Set(oldArr);
  const n = new Set(newArr);
  return {
    added: [...n].filter((x) => !o.has(x)).sort(),
    removed: [...o].filter((x) => !n.has(x)).sort(),
    oldCount: o.size,
    newCount: n.size,
  };
}

export function computeSpecDiff(oldSpec, newSpec) {
  const categories = {
    apiMethods: diffSets(Object.keys(oldSpec.apiMethods || {}), Object.keys(newSpec.apiMethods || {})),
    callbacks: diffSets(Object.keys(oldSpec.callbacks || {}), Object.keys(newSpec.callbacks || {})),
    clientOptions: diffSets(Object.keys(oldSpec.clientOptions || {}), Object.keys(newSpec.clientOptions || {})),
    entitySettings: diffSets(Object.keys(oldSpec.entitySettings || {}), Object.keys(newSpec.entitySettings || {})),
    mobSettings: diffSets(Object.keys(oldSpec.mobSettings || {}), Object.keys(newSpec.mobSettings || {})),
    vehicleSettings: diffSets(Object.keys(oldSpec.vehicleSettings || {}), Object.keys(newSpec.vehicleSettings || {})),
    vehicleNames: diffSets(oldSpec.vehicleNames || [], newSpec.vehicleNames || []),
    blockNames: diffSets(oldSpec.assets?.blockNames || [], newSpec.assets?.blockNames || []),
    itemNames: diffSets(oldSpec.assets?.itemNames || [], newSpec.assets?.itemNames || []),
    soundEffects: diffSets(oldSpec.assets?.soundEffects || [], newSpec.assets?.soundEffects || []),
    songs: diffSets((oldSpec.assets?.songs || []).map((s) => s.name), (newSpec.assets?.songs || []).map((s) => s.name)),
    particleTextures: diffSets(oldSpec.assets?.particleTextures || [], newSpec.assets?.particleTextures || []),
    particlePresets: diffSets(oldSpec.assets?.particlePresets || [], newSpec.assets?.particlePresets || []),
  };

  // Detect changed signatures on kept api.* methods
  const changedSignatures = [];
  for (const name of Object.keys(newSpec.apiMethods || {})) {
    if (!oldSpec.apiMethods?.[name]) continue;
    const oSig = (oldSpec.apiMethods[name].params || []).map((p) => `${p.name}:${p.type}`).join(',');
    const nSig = (newSpec.apiMethods[name].params || []).map((p) => `${p.name}:${p.type}`).join(',');
    if (oSig !== nSig || oldSpec.apiMethods[name].returns !== newSpec.apiMethods[name].returns) {
      changedSignatures.push({ name, before: `(${oSig}) => ${oldSpec.apiMethods[name].returns}`, after: `(${nSig}) => ${newSpec.apiMethods[name].returns}` });
    }
  }

  const hasChanges = changedSignatures.length > 0
    || Object.values(categories).some((c) => c.added.length > 0 || c.removed.length > 0);

  return {
    previousSnapshot: oldSpec.meta?.snapshotDate || 'unknown',
    newSnapshot: newSpec.meta?.snapshotDate || 'unknown',
    hasChanges,
    categories,
    changedSignatures,
  };
}

async function main() {
  const oldSpec = fs.existsSync(SPEC_PATH) ? JSON.parse(fs.readFileSync(SPEC_PATH, 'utf8')) : {};
  const oldSpecRaw = fs.existsSync(SPEC_PATH) ? fs.readFileSync(SPEC_PATH) : null;
  const oldDtsRaw = fs.existsSync(DTS_PATH) ? fs.readFileSync(DTS_PATH) : null;

  let docPath = localFile ? path.resolve(localFile) : null;
  let tempDoc = null;
  if (!docPath) {
    console.log(`Fetching ${DOCS_URL} ...`);
    const resp = await fetch(DOCS_URL);
    if (!resp.ok) throw new Error(`HTTP ${resp.status} fetching ${DOCS_URL}`);
    const text = await resp.text();
    tempDoc = path.join(os.tmpdir(), `bloxd-llms-full-${Date.now()}.txt`);
    fs.writeFileSync(tempDoc, text, 'utf8');
    docPath = tempDoc;
    console.log(`Downloaded ${text.length.toLocaleString()} bytes -> ${docPath}`);
  } else if (!fs.existsSync(docPath)) {
    throw new Error(`Local docs file not found: ${docPath}`);
  }

  try {
    const run = spawnSync(process.execPath, [PARSER, docPath], { cwd: ROOT, encoding: 'utf8' });
    if (run.status !== 0) {
      throw new Error(`parse-spec.mjs failed (exit ${run.status}):\n${run.stderr || run.stdout}`);
    }
    const newSpec = JSON.parse(fs.readFileSync(SPEC_PATH, 'utf8'));
    const diff = computeSpecDiff(oldSpec, newSpec);

    if (dryRun) {
      if (oldSpecRaw) fs.writeFileSync(SPEC_PATH, oldSpecRaw);
      if (oldDtsRaw) fs.writeFileSync(DTS_PATH, oldDtsRaw);
    }

    console.log(`\n=== Bloxd.io Spec Diff (${diff.previousSnapshot} -> ${diff.newSnapshot}) ${dryRun ? '[DRY RUN]' : '[UPDATED]'} ===`);
    if (!diff.hasChanges) {
      console.log('No API, callback, setting, or asset changes detected — already up to date!');
    } else {
      for (const [cat, d] of Object.entries(diff.categories)) {
        if (!d.added.length && !d.removed.length) continue;
        console.log(`- ${cat}: ${d.oldCount} -> ${d.newCount} (+${d.added.length} / -${d.removed.length})`);
        if (d.added.length) console.log(`    + added: ${d.added.slice(0, 15).join(', ')}${d.added.length > 15 ? ` ... (+${d.added.length - 15} more)` : ''}`);
        if (d.removed.length) console.log(`    - removed: ${d.removed.slice(0, 15).join(', ')}${d.removed.length > 15 ? ` ... (+${d.removed.length - 15} more)` : ''}`);
      }
      if (diff.changedSignatures.length) {
        console.log(`- changedSignatures (${diff.changedSignatures.length}):`);
        for (const c of diff.changedSignatures.slice(0, 15)) {
          console.log(`    ~ ${c.name}: ${c.before}  ==>  ${c.after}`);
        }
      }
    }
    if (args.includes('--json')) console.log(JSON.stringify(diff, null, 2));
  } finally {
    if (tempDoc && fs.existsSync(tempDoc)) fs.unlinkSync(tempDoc);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => { console.error(err?.message || err); process.exit(1); });
}
