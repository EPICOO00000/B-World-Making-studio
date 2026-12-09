// Token-safe Pure-JS Bloxd Code Minifier & Adjacent Code-Block Auto-Splitter (MIT License).
// Strips comments & redundant whitespace while strictly preserving string literals,
// template literals, and regex literals. Splits oversized Code Blocks (>16k chars / >500 lines)
// at top-level statement boundaries, promoting top-level `let`/`const` to `var` so chained
// adjacent Code Blocks share state in Bloxd's QuickJS sandbox!
import { transform } from 'sucrase';
import { LIMITS } from '../spec/index.js';

/** Strip single-line // and multi-line /* *\/ comments safely without touching strings/regexes. */
export function stripCommentsSafe(src) {
  let out = '';
  const n = src.length;
  let i = 0;
  let prevSig = ''; // last non-whitespace char outside comments

  while (i < n) {
    const ch = src[i];
    const next = src[i + 1];

    // String literal (' or ")
    if (ch === '"' || ch === "'") {
      const q = ch;
      out += ch; i++;
      while (i < n) {
        const c = src[i];
        out += c; i++;
        if (c === '\\' && i < n) { out += src[i]; i++; }
        else if (c === q) break;
      }
      prevSig = q;
      continue;
    }

    // Template literal (`...`)
    if (ch === '`') {
      out += ch; i++;
      let exprDepth = 0;
      while (i < n) {
        const c = src[i];
        if (c === '\\' && i + 1 < n) { out += c + src[i + 1]; i += 2; continue; }
        if (c === '$' && src[i + 1] === '{') { exprDepth++; out += '${'; i += 2; continue; }
        if (c === '}' && exprDepth > 0) { exprDepth--; out += '}'; i++; continue; }
        out += c; i++;
        if (c === '`' && exprDepth === 0) break;
      }
      prevSig = '`';
      continue;
    }

    // Line comment //
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < n && src[i] !== '\n') i++;
      continue;
    }

    // Block comment /* ... */
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) i++;
      i += 2;
      out += ' ';
      continue;
    }

    // Regex literal heuristic
    if (ch === '/' && '=(:,;!&|?[{}\n+-*%^~<>'.includes(prevSig || '=')) {
      out += ch; i++;
      let inClass = false;
      while (i < n) {
        const c = src[i];
        out += c; i++;
        if (c === '\\' && i < n) { out += src[i]; i++; continue; }
        if (c === '[') inClass = true;
        else if (c === ']') inClass = false;
        else if (c === '/' && !inClass) break;
        else if (c === '\n') break;
      }
      prevSig = '/';
      continue;
    }

    out += ch;
    if (!/\s/.test(ch)) prevSig = ch;
    i++;
  }
  return out;
}

/** Compact whitespace safely (preserves newlines after tokens that could trigger ASI unless semicolons exist). */
export function minifyBloxdJs(code, { isTypeScript = false, compactLines = true, keepComments = false } = {}) {
  let src = String(code || '');
  if (isTypeScript) {
    src = transform(src, { transforms: ['typescript'], disableESTransforms: true }).code;
  }
  if (!keepComments) src = stripCommentsSafe(src);

  // Split into lines, trim indent & drop blank lines while keeping template literals intact
  const rawLines = [];
  let cur = '';
  let inStr = null;
  let inTpl = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === '\\' && (inStr || inTpl) && i + 1 < src.length) { cur += c + src[i + 1]; i++; continue; }
    if (!inTpl && (c === '"' || c === "'")) {
      if (inStr === c) inStr = null;
      else if (!inStr) inStr = c;
      cur += c; continue;
    }
    if (!inStr && c === '`') { inTpl = !inTpl; cur += c; continue; }
    if (c === '\r') continue;
    if (c === '\n' && !inTpl) {
      const t = cur.trim();
      if (t) rawLines.push(t);
      cur = '';
      continue;
    }
    cur += c;
  }
  if (cur.trim()) rawLines.push(cur.trim());

  // Shrink runs of spaces outside string/template/regex on each line
  const shrunk = rawLines.map((line) => shrinkLineSpaces(line));
  if (!compactLines) return shrunk.join('\n');

  // Safely join consecutive lines ending in explicit punctuation (; , { [ ( + - && || ? :) up to target line length
  const packed = [];
  let buf = '';
  const MAX_LINE = 1800;
  for (const ln of shrunk) {
    if (!buf) { buf = ln; continue; }
    const last = buf[buf.length - 1];
    const first = ln[0];
    const safeJoin = (
      ';,{[(:?'.includes(last)
      || (buf.endsWith('&&') || buf.endsWith('||'))
      || '}]):,'.includes(first)
    ) && !buf.includes('`') && !ln.includes('`');
    if (safeJoin && buf.length + ln.length <= MAX_LINE) {
      const needSpace = /[A-Za-z0-9_$]/.test(last) && /[A-Za-z0-9_$]/.test(first);
      buf += (needSpace ? ' ' : '') + ln;
    } else {
      packed.push(buf);
      buf = ln;
    }
  }
  if (buf) packed.push(buf);
  return packed.join('\n');
}

function shrinkLineSpaces(line) {
  let out = '';
  let inStr = null;
  let inTpl = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '\\' && (inStr || inTpl) && i + 1 < line.length) { out += c + line[i + 1]; i++; continue; }
    if (!inTpl && (c === '"' || c === "'")) {
      if (inStr === c) inStr = null;
      else if (!inStr) inStr = c;
      out += c; continue;
    }
    if (!inStr && c === '`') { inTpl = !inTpl; out += c; continue; }
    if (inStr || inTpl) { out += c; continue; }
    if (c === ' ' || c === '\t') {
      while (i + 1 < line.length && (line[i + 1] === ' ' || line[i + 1] === '\t')) i++;
      const prev = out[out.length - 1] || '';
      const next = line[i + 1] || '';
      // Avoid merging ++ or -- or identifiers
      const keep = (
        (/[A-Za-z0-9_$]/.test(prev) && /[A-Za-z0-9_$]/.test(next))
        || (prev === '+' && next === '+')
        || (prev === '-' && next === '-')
        || (prev === '/' && next === '/')
        || (prev === 'return' || prev === 'typeof')
      );
      if (keep) out += ' ';
      continue;
    }
    out += c;
  }
  return out;
}

/** Split JS into top-level statements (respecting {}, (), [], strings, template literals). */
function splitTopLevelStatements(src) {
  const stmts = [];
  let cur = '';
  let brace = 0, paren = 0, bracket = 0;
  let inStr = null, inTpl = false;

  const flush = () => {
    const t = cur.trim();
    if (t) stmts.push(t);
    cur = '';
  };

  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === '\\' && (inStr || inTpl) && i + 1 < src.length) { cur += c + src[i + 1]; i++; continue; }
    if (!inTpl && (c === '"' || c === "'")) {
      if (inStr === c) inStr = null;
      else if (!inStr) inStr = c;
      cur += c; continue;
    }
    if (!inStr && c === '`') { inTpl = !inTpl; cur += c; continue; }
    if (inStr || inTpl) { cur += c; continue; }

    if (c === '{') brace++;
    else if (c === '}') {
      brace = Math.max(0, brace - 1);
      cur += c;
      if (brace === 0 && paren === 0 && bracket === 0) {
        // Only split after '}' if next non-space isn't else/catch/finally/while/;/,/./)
        const rest = src.slice(i + 1).trimStart();
        if (!/^(?:else|catch|finally|while|[;,.)\]])/.test(rest)) flush();
      }
      continue;
    }
    else if (c === '(') paren++;
    else if (c === ')') paren = Math.max(0, paren - 1);
    else if (c === '[') bracket++;
    else if (c === ']') bracket = Math.max(0, bracket - 1);

    cur += c;
    if (c === ';' && brace === 0 && paren === 0 && bracket === 0) {
      flush();
    } else if (c === '\n' && brace === 0 && paren === 0 && bracket === 0) {
      const t = cur.trim();
      if (t && !/[,\-+*/=&|?:({[]$/.test(t)) {
        const rest = src.slice(i + 1).trimStart();
        if (rest && !/^[.?:\-+*/=&|,)\]}]/.test(rest)) flush();
      }
    }
  }
  flush();
  return stmts;
}

/**
 * Minify & optionally auto-split Bloxd Code Block or World Code into chained adjacent blocks.
 */
export function packBloxdCode(code, {
  mode = 'block',
  isTypeScript = false,
  maxChars = null,
  maxLines = null,
  autoSplit = true,
  promoteSharedVars = true,
  keepComments = false,
} = {}) {
  const limitChars = maxChars ?? (mode === 'world' ? LIMITS.worldCodeChars : LIMITS.codeBlockChars);
  const limitLines = maxLines ?? (mode === 'world' ? 100000 : LIMITS.codeBlockLines);

  const originalChars = String(code || '').length;
  const originalLines = String(code || '').split(/\r?\n/).length;
  const packed = minifyBloxdJs(code, { isTypeScript, compactLines: true, keepComments });
  const packedLines = packed.split(/\r?\n/).length;

  const fitsSingle = packed.length <= limitChars && packedLines <= limitLines;
  if (fitsSingle || !autoSplit || mode === 'world') {
    return {
      mode,
      originalChars,
      originalLines,
      packedChars: packed.length,
      packedLines,
      savedChars: originalChars - packed.length,
      savedPct: originalChars > 0 ? Number((((originalChars - packed.length) / originalChars) * 100).toFixed(1)) : 0,
      limits: { maxChars: limitChars, maxLines: limitLines },
      fitsSingle,
      splitCount: 1,
      code: packed,
      blocks: [{ index: 0, offset: [0, 0, 0], chars: packed.length, lines: packedLines, code: packed }],
    };
  }

  // Split into adjacent Code Blocks at top-level statement boundaries!
  let stmts = splitTopLevelStatements(packed);
  if (promoteSharedVars) {
    // Top-level `const x = ...` / `let x = ...` become `var x = ...` so later blocks in the chain see them!
    stmts = stmts.map((s) => s.replace(/^(?:const|let)\s+/, 'var '));
  }

  const chunks = [];
  let cur = '';
  const lineCount = (s) => (s ? s.split('\n').length : 0);
  const effectiveMax = Math.max(80, limitChars - 54);
  const effectiveLines = Math.max(2, limitLines - 1);

  for (const st of stmts) {
    const candidate = cur ? `${cur}\n${st}` : st;
    if (candidate.length <= effectiveMax && lineCount(candidate) <= effectiveLines) {
      cur = candidate;
    } else {
      if (cur) chunks.push(cur);
      cur = st;
    }
  }
  if (cur) chunks.push(cur);

  const blocks = chunks.map((chunk, idx) => {
    const header = `// Part ${idx + 1}/${chunks.length} — place adjacent along +X`;
    const body = `${header}\n${chunk}`;
    return {
      index: idx,
      offset: [idx, 0, 0],
      chars: body.length,
      lines: body.split('\n').length,
      fitsLimit: body.length <= limitChars && body.split('\n').length <= limitLines,
      code: body,
    };
  });

  return {
    mode,
    originalChars,
    originalLines,
    packedChars: packed.length,
    packedLines,
    savedChars: originalChars - packed.length,
    savedPct: originalChars > 0 ? Number((((originalChars - packed.length) / originalChars) * 100).toFixed(1)) : 0,
    limits: { maxChars: limitChars, maxLines: limitLines },
    fitsSingle: false,
    promotedVars: promoteSharedVars,
    splitCount: blocks.length,
    allPartsFit: blocks.every((b) => b.fitsLimit),
    blocks,
    instructions: `Place ${blocks.length} Code Blocks touching in a row along +X (offsets [0,0,0]..[${blocks.length - 1},0,0]). Paste Part 1..${blocks.length} in order and click Part 1 to chain-run them.`,
  };
}
