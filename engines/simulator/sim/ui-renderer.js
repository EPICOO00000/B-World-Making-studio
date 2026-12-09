// Clean-room Pure-JS Bloxd.io Player HUD / UI / Dialogue / Shop Mockup Renderer (MIT License).
// Renders an authentic PNG screenshot of what a specific player sees on their screen:
// live 3D world backdrop, middleTextUpper/Lower, RightInfoText, currencies, killfeed,
// chat feed, active QTE progress bar, @plugins/dialogue box + voice badge, customButtons,
// health/shield bars, 9-slot hotbar + highlightedHotbarSlots, and optional shop modal!
import { collectRenderScene, computeBounds, renderPanel, encodeRgbPng } from './renderer.js';

// Compact 5x7 uppercase + lowercase-folded bitmap font
const FONT_5X7 = {
  ' ': [0,0,0,0,0,0,0],
  'A': [14,17,17,31,17,17,17], 'B': [30,17,17,30,17,17,30], 'C': [14,17,16,16,16,17,14],
  'D': [28,18,17,17,17,18,28], 'E': [31,16,16,30,16,16,31], 'F': [31,16,16,30,16,16,16],
  'G': [14,17,16,23,17,17,15], 'H': [17,17,17,31,17,17,17], 'I': [14,4,4,4,4,4,14],
  'J': [7,2,2,2,18,18,12],     'K': [17,18,20,24,20,18,17], 'L': [16,16,16,16,16,16,31],
  'M': [17,27,21,21,17,17,17], 'N': [17,25,21,19,17,17,17], 'O': [14,17,17,17,17,17,14],
  'P': [30,17,17,30,16,16,16], 'Q': [14,17,17,17,21,18,13], 'R': [30,17,17,30,20,18,17],
  'S': [15,16,16,14,1,1,30],   'T': [31,4,4,4,4,4,4],       'U': [17,17,17,17,17,17,14],
  'V': [17,17,17,17,17,10,4],  'W': [17,17,17,21,21,27,17], 'X': [17,17,10,4,10,17,17],
  'Y': [17,17,10,4,4,4,4],     'Z': [31,1,2,4,8,16,31],
  '0': [14,17,19,21,25,17,14], '1': [4,12,4,4,4,4,14],      '2': [14,17,1,6,8,16,31],
  '3': [30,1,1,14,1,1,30],     '4': [2,6,10,18,31,2,2],     '5': [31,16,30,1,1,17,14],
  '6': [14,16,30,17,17,17,14], '7': [31,1,2,4,8,8,8],       '8': [14,17,17,14,17,17,14],
  '9': [14,17,17,15,1,1,14],
  '.': [0,0,0,0,0,12,12],      ',': [0,0,0,0,0,4,8],        ':': [0,12,12,0,12,12,0],
  ';': [0,12,12,0,12,4,8],     '!': [4,4,4,4,4,0,4],        '?': [14,17,2,4,4,0,4],
  '-': [0,0,0,31,0,0,0],       '_': [0,0,0,0,0,0,31],       '+': [0,4,4,31,4,4,0],
  '=': [0,0,31,0,31,0,0],      '/': [1,2,2,4,8,8,16],       '\\':[16,8,8,4,2,2,1],
  '(': [2,4,8,8,8,4,2],        ')': [8,4,2,2,2,4,8],        '[': [14,8,8,8,8,8,14],
  ']': [14,2,2,2,2,2,14],      '{': [6,4,8,16,8,4,6],       '}': [12,4,2,1,2,4,12],
  '<': [2,4,8,16,8,4,2],       '>': [8,4,2,1,2,4,8],        '|': [4,4,4,4,4,4,4],
  '*': [0,21,14,31,14,21,0],   '#': [10,31,10,10,31,10,0],  '$': [4,15,20,14,5,30,4],
  '%': [25,25,2,4,8,19,19],    '&': [12,18,20,8,21,18,13],  '@': [14,17,23,21,23,16,14],
  '\'':[4,4,8,0,0,0,0],       '"': [10,10,0,0,0,0,0],      '~': [0,8,21,2,0,0,0],
  '^': [4,10,17,0,0,0,0],      '•': [0,0,14,14,14,0,0],
};

const NAMED_COLORS = {
  white: [255,255,255], black: [20,20,25], red: [248,96,96], crimson: [220,56,76],
  green: [82,226,128], lime: [132,248,96], blue: [96,172,255], cyan: [64,238,248],
  aqua: [72,242,242], yellow: [255,226,82], gold: [250,196,60], orange: [255,154,60],
  purple: [198,122,255], violet: [188,128,255], magenta: [248,96,210], pink: [255,148,196],
  gray: [168,180,198], grey: [168,180,198], silver: [210,220,232], lightgreen: [148,242,162],
  lightblue: [146,208,255], skyblue: [135,206,250],
};

function parseCssColor(raw, fallback = [242, 246, 255]) {
  if (!raw || typeof raw !== 'string') return fallback;
  const s = raw.trim().toLowerCase();
  if (NAMED_COLORS[s]) return NAMED_COLORS[s];
  const hex = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/);
  if (hex) {
    const h = hex[1];
    if (h.length === 3) return [parseInt(h[0]+h[0],16), parseInt(h[1]+h[1],16), parseInt(h[2]+h[2],16)];
    return [parseInt(h.slice(0,2),16), parseInt(h.slice(2,4),16), parseInt(h.slice(4,6),16)];
  }
  const rgb = s.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  if (rgb) return [Math.min(255,+rgb[1]), Math.min(255,+rgb[2]), Math.min(255,+rgb[3])];
  return fallback;
}

/** Flatten Bloxd CustomTextStyling (string or array of string / { str, icon, style }) into colored runs. */
export function flattenStyledText(val, defaultColor = [244, 248, 255]) {
  if (val === null || val === undefined || val === '') return [];
  if (typeof val === 'string' || typeof val === 'number') {
    return [{ text: String(val), color: defaultColor }];
  }
  if (Array.isArray(val)) {
    const runs = [];
    for (const part of val) {
      if (typeof part === 'string' || typeof part === 'number') {
        runs.push({ text: String(part), color: defaultColor });
      } else if (part && typeof part === 'object') {
        const col = parseCssColor(part.style?.color, defaultColor);
        if (part.icon) runs.push({ text: `[${String(part.icon).toUpperCase().slice(0, 6)}]`, color: col });
        if (part.str !== undefined) runs.push({ text: String(part.str), color: col });
      }
    }
    return runs;
  }
  if (typeof val === 'object' && val.str !== undefined) {
    return [{ text: String(val.str), color: parseCssColor(val.style?.color, defaultColor) }];
  }
  return [{ text: String(val), color: defaultColor }];
}

function makeCanvas(W, H) {
  const buf = new Uint8Array(W * H * 3);
  const blendPixel = (x, y, r, g, b, a = 1) => {
    const ix = Math.floor(x), iy = Math.floor(y);
    if (ix < 0 || iy < 0 || ix >= W || iy >= H) return;
    const o = (iy * W + ix) * 3;
    if (a >= 0.999) {
      buf[o] = r; buf[o + 1] = g; buf[o + 2] = b;
    } else if (a > 0) {
      const ia = 1 - a;
      buf[o] = Math.round(buf[o] * ia + r * a);
      buf[o + 1] = Math.round(buf[o + 1] * ia + g * a);
      buf[o + 2] = Math.round(buf[o + 2] * ia + b * a);
    }
  };
  const fillRect = (x, y, w, h, col, a = 1) => {
    const x0 = Math.max(0, Math.floor(x)), y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(W, Math.floor(x + w)), y1 = Math.min(H, Math.floor(y + h));
    for (let yy = y0; yy < y1; yy++) {
      for (let xx = x0; xx < x1; xx++) blendPixel(xx, yy, col[0], col[1], col[2], a);
    }
  };
  const strokeRect = (x, y, w, h, col, a = 1, thick = 1) => {
    fillRect(x, y, w, thick, col, a);
    fillRect(x, y + h - thick, w, thick, col, a);
    fillRect(x, y, thick, h, col, a);
    fillRect(x + w - thick, y, thick, h, col, a);
  };
  const drawText = (str, x, y, col = [245, 248, 255], scale = 1, shadow = true) => {
    const txt = String(str || '').toUpperCase();
    const adv = 6 * scale;
    let cx = Math.floor(x);
    const cy = Math.floor(y);
    for (let i = 0; i < txt.length; i++) {
      const glyph = FONT_5X7[txt[i]] || FONT_5X7['?'];
      for (let r = 0; r < 7; r++) {
        const row = glyph[r];
        for (let c = 0; c < 5; c++) {
          if (row & (1 << (4 - c))) {
            if (shadow) fillRect(cx + c * scale + scale, cy + r * scale + scale, scale, scale, [8, 12, 20], 0.72);
            fillRect(cx + c * scale, cy + r * scale, scale, scale, col, 1);
          }
        }
      }
      cx += adv;
    }
    return cx - Math.floor(x);
  };
  const measureText = (str, scale = 1) => Math.max(0, String(str || '').length * 6 * scale - scale);
  const drawRunsCentered = (runs, centerX, y, scale = 1, maxWidth = W - 40) => {
    const full = runs.map((r) => r.text).join('');
    const maxChars = Math.max(4, Math.floor(maxWidth / (6 * scale)));
    let remaining = maxChars;
    const clipped = [];
    for (const r of runs) {
      if (remaining <= 0) break;
      const chunk = r.text.slice(0, remaining);
      remaining -= chunk.length;
      clipped.push({ text: chunk, color: r.color });
    }
    const totW = measureText(full.slice(0, maxChars), scale);
    let cx = Math.floor(centerX - totW / 2);
    for (const r of clipped) {
      cx += drawText(r.text, cx, y, r.color, scale, true);
    }
  };
  const drawRunsLeft = (runs, x, y, scale = 1, maxWidth = 300) => {
    const maxChars = Math.max(4, Math.floor(maxWidth / (6 * scale)));
    let remaining = maxChars;
    let cx = Math.floor(x);
    for (const r of runs) {
      if (remaining <= 0) break;
      const chunk = r.text.slice(0, remaining);
      remaining -= chunk.length;
      cx += drawText(chunk, cx, y, r.color, scale, true);
    }
  };
  return { buf, fillRect, strokeRect, drawText, measureText, drawRunsCentered, drawRunsLeft };
}

function wrapLines(text, maxChars) {
  const out = [];
  for (const para of String(text || '').split(/\r?\n/)) {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) { out.push(''); continue; }
    let line = '';
    for (const w of words) {
      const cand = line ? `${line} ${w}` : w;
      if (cand.length <= maxChars) line = cand;
      else {
        if (line) out.push(line);
        line = w.slice(0, maxChars);
      }
    }
    if (line) out.push(line);
  }
  return out;
}

/**
 * Render an authentic pure-JS PNG screenshot of the player's HUD / UI / Dialogue / Shop screen.
 */
export function renderPlayerUiPng(world, opts = {}) {
  const playerId = opts.playerId || [...world.players.keys()][0] || 'p1';
  const player = world.players.get(playerId);
  if (!player) throw new Error(`Player "${playerId}" not found in world "${world.name}".`);

  const mobile = opts.device === 'mobile' || (opts.device === undefined && !!player.mobile);
  const W = Math.max(320, Math.min(1280, Math.floor(opts.width ?? (mobile ? 460 : 880))));
  const H = Math.max(240, Math.min(960, Math.floor(opts.height ?? (mobile ? 760 : 500))));
  const showShop = !!opts.showShop;
  const shopCategory = opts.shopCategory || null;
  const includeBackdrop = opts.includeBackdrop !== false;

  const cv = makeCanvas(W, H);
  const drawnWidgets = [];

  // 1. Sky + live 3D world backdrop!
  const sky = parseCssColor(player.clientOptions?.skyBox?.tint || '', null);
  for (let y = 0; y < H; y++) {
    const t = y / H;
    const r = Math.round((sky ? sky[0] * 0.4 : 26) * (1 - t) + (t > 0.62 ? 32 : 66) * t);
    const g = Math.round((sky ? sky[1] * 0.5 : 44) * (1 - t) + (t > 0.62 ? 52 : 108) * t);
    const b = Math.round((sky ? sky[2] * 0.6 : 78) * (1 - t) + (t > 0.62 ? 42 : 148) * t);
    cv.fillRect(0, y, W, 1, [r, g, b], 1);
  }
  if (includeBackdrop && (world.meshes.size > 0 || world.blocks.size > 0 || world.mobs.size > 0)) {
    const sc = collectRenderScene(world, { includeMeshes: true, includeBlocks: true, includeEntities: true, includeParticles: true, showPlayers: false });
    const bounds = computeBounds(sc.boxes, sc.particles);
    if (bounds.count > 0 || sc.particles.length > 0) {
      const pBuf = renderPanel(sc, bounds, { title: '', yawDeg: -26, pitchDeg: 14, width: W, height: H, zoom: 0.9 });
      for (let i = 0; i < cv.buf.length; i++) {
        cv.buf[i] = Math.round(pBuf[i] * 0.85 + cv.buf[i] * 0.15);
      }
      drawnWidgets.push('3d_backdrop');
    }
  }

  // Top status bar chip (player name, gamemode, tick, coordinates)
  cv.fillRect(10, 10, mobile ? 250 : 320, 24, [10, 15, 25], 0.72);
  cv.strokeRect(10, 10, mobile ? 250 : 320, 24, [56, 236, 244], 0.45);
  const posStr = player.pos.map((n) => n.toFixed(1)).join(',');
  cv.drawText(`${player.name} [${player.gamemode}] ${posStr}`, 18, 18, [205, 228, 255], 1);

  // Subtle center crosshair
  if (!showShop) {
    const cx = Math.floor(W / 2), cy = Math.floor(H / 2);
    cv.fillRect(cx - 7, cy - 1, 15, 2, [255, 255, 255], 0.75);
    cv.fillRect(cx - 1, cy - 7, 2, 15, [255, 255, 255], 0.75);
  }

  const co = player.clientOptions || {};

  // 2. middleTextUpper & middleTextLower
  const midUpper = co.middleTextUpper;
  const midLower = co.middleTextLower;
  if (midUpper && (!Array.isArray(midUpper) || midUpper.length)) {
    const runs = flattenStyledText(midUpper, [255, 238, 130]);
    const boxW = Math.min(W - 40, Math.max(180, runs.map((r) => r.text).join('').length * 12 + 28));
    cv.fillRect(W / 2 - boxW / 2, 54, boxW, 30, [10, 14, 24], 0.68);
    cv.strokeRect(W / 2 - boxW / 2, 54, boxW, 30, [250, 196, 60], 0.5);
    cv.drawRunsCentered(runs, W / 2, 62, 2, boxW - 16);
    drawnWidgets.push('middleTextUpper');
  }
  if (midLower && (!Array.isArray(midLower) || midLower.length)) {
    const runs = flattenStyledText(midLower, [225, 240, 255]);
    const boxW = Math.min(W - 40, Math.max(160, runs.map((r) => r.text).join('').length * 6 + 24));
    cv.fillRect(W / 2 - boxW / 2, 90, boxW, 20, [10, 14, 24], 0.6);
    cv.drawRunsCentered(runs, W / 2, 96, 1, boxW - 12);
    drawnWidgets.push('middleTextLower');
  }

  // 3. Currencies & RightInfoText sidebar
  const pCurr = world.playerCurrencies?.get(playerId) || {};
  const currEntries = Object.entries(pCurr).filter(([, v]) => v && v.amount !== undefined);
  const rightRaw = co.RightInfoText;
  const rightRuns = flattenStyledText(rightRaw, [235, 244, 255]);
  const rightLines = rightRuns.length
    ? wrapLines(rightRuns.map((r) => r.text).join(''), mobile ? 22 : 28).slice(0, 10)
    : [];

  let rightY = 12;
  const sideW = mobile ? 165 : 210;
  if (currEntries.length) {
    const ch = 12 + currEntries.length * 16;
    cv.fillRect(W - sideW - 10, rightY, sideW, ch, [12, 18, 30], 0.78);
    cv.strokeRect(W - sideW - 10, rightY, sideW, ch, [250, 196, 60], 0.6);
    currEntries.forEach(([cid, rec], idx) => {
      const def = world.currencies?.get(cid);
      const label = (rec.name || def?.name || cid).slice(0, 12);
      cv.drawText(`${label}: ${rec.amount}`, W - sideW - 2, rightY + 7 + idx * 16, [255, 218, 86], 1);
    });
    rightY += ch + 8;
    drawnWidgets.push('currencies');
  }

  if (rightLines.length) {
    const rh = 14 + rightLines.length * 12;
    cv.fillRect(W - sideW - 10, rightY, sideW, rh, [10, 16, 28], 0.72);
    cv.strokeRect(W - sideW - 10, rightY, sideW, rh, [100, 148, 210], 0.45);
    rightLines.forEach((ln, idx) => {
      cv.drawText(ln, W - sideW - 2, rightY + 8 + idx * 12, [232, 242, 255], 1);
    });
    rightY += rh + 8;
    drawnWidgets.push('RightInfoText');
  }

  // 4. Killfeed
  const kills = (world.killfeed || []).slice(-4);
  if (kills.length) {
    const kh = 10 + kills.length * 13;
    cv.fillRect(W - sideW - 10, rightY, sideW, kh, [28, 12, 18], 0.68);
    kills.forEach((k, idx) => {
      const txt = `${k.attacker || '?'} > ${k.victim || '?'}`.slice(0, mobile ? 24 : 31);
      cv.drawText(txt, W - sideW - 2, rightY + 6 + idx * 13, [255, 138, 148], 1);
    });
    drawnWidgets.push('killfeed');
  }

  // 5. Active QTE progress bar (center-upper)
  const qtes = [...(player.activeQtes?.values() || [])];
  if (qtes.length) {
    const q = qtes[0];
    const qw = Math.min(W - 60, 280), qh = 34;
    const qx = Math.floor(W / 2 - qw / 2), qy = Math.floor(H * 0.36);
    cv.fillRect(qx, qy, qw, qh, [12, 18, 30], 0.88);
    cv.strokeRect(qx, qy, qw, qh, [56, 236, 244], 0.9, 2);
    cv.drawText(`QTE: ${q.type || 'ACTION'}`, qx + 8, qy + 5, [56, 236, 244], 1);
    const pct = Math.max(0, Math.min(1, q.progress ?? 0.5));
    cv.fillRect(qx + 8, qy + 18, qw - 16, 10, [32, 42, 62], 1);
    cv.fillRect(qx + 8 + (qw - 16) * 0.62, qy + 18, (qw - 16) * 0.16, 10, [74, 222, 128], 0.55);
    cv.fillRect(qx + 8, qy + 18, Math.round((qw - 16) * pct), 10, [56, 236, 244], 1);
    drawnWidgets.push('qte');
  }

  // 6. Custom buttons (right-bottom or left-middle)
  const buttons = Array.isArray(co.customButtons) ? co.customButtons : [];
  if (buttons.length) {
    const bw = 128, bh = 24;
    let bx = W - bw - 14;
    let by = H - 118 - buttons.length * (bh + 6);
    buttons.slice(0, 6).forEach((btn, i) => {
      const label = String(btn.label || btn.text || btn.id || `BTN ${i + 1}`).slice(0, 18);
      const y = Math.max(rightY + 10, by + i * (bh + 6));
      cv.fillRect(bx, y, bw, bh, [26, 48, 78], 0.88);
      cv.strokeRect(bx, y, bw, bh, [96, 196, 255], 0.85, 1);
      const tw = cv.measureText(label, 1);
      cv.drawText(label, bx + (bw - tw) / 2, y + 8, [235, 248, 255], 1);
    });
    drawnWidgets.push('customButtons');
  }

  // 7. Chat box (bottom-left above hotbar)
  const chatMsgs = (world.chatMessages || []).filter((m) => !m.targetPlayerId || m.targetPlayerId === playerId).slice(-5);
  if (chatMsgs.length) {
    const cw = mobile ? Math.min(W - 24, 260) : 330;
    const ch = 12 + chatMsgs.length * 13;
    const cy = H - (mobile ? 180 : 122) - ch;
    cv.fillRect(10, cy, cw, ch, [8, 12, 20], 0.68);
    cv.strokeRect(10, cy, cw, ch, [120, 140, 170], 0.35);
    chatMsgs.forEach((m, idx) => {
      const runs = flattenStyledText(m.message ?? m.text ?? '', [232, 240, 252]);
      if (m.senderName) runs.unshift({ text: `${m.senderName}: `, color: [130, 212, 255] });
      cv.drawRunsLeft(runs, 16, cy + 6 + idx * 13, 1, cw - 12);
    });
    drawnWidgets.push('chat');
  }

  // 8. @plugins/dialogue box (bottom-center above health/hotbar!)
  const dlg = co.dialogue;
  if (dlg && dlg.line) {
    const dw = Math.min(W - 28, 520);
    const lines = wrapLines(dlg.line, Math.floor((dw - 28) / 6)).slice(0, 4);
    const dh = 34 + lines.length * 13;
    const dx = Math.floor(W / 2 - dw / 2);
    const dy = H - 108 - dh;
    cv.fillRect(dx, dy, dw, dh, [12, 16, 28], 0.92);
    cv.strokeRect(dx, dy, dw, dh, [245, 186, 66], 0.95, 2);
    const speaker = String(dlg.speakerName || 'NPC').slice(0, 24);
    cv.fillRect(dx + 10, dy - 10, Math.max(70, cv.measureText(speaker, 1) + 18), 18, [245, 186, 66], 1);
    cv.drawText(speaker, dx + 19, dy - 5, [18, 22, 32], 1, false);
    if (dlg.voice) {
      const vLabel = `VOICE: ${dlg.voice}`;
      const vw = cv.measureText(vLabel, 1) + 12;
      cv.fillRect(dx + dw - vw - 10, dy + 6, vw, 14, [34, 48, 74], 0.95);
      cv.drawText(vLabel, dx + dw - vw - 4, dy + 10, [156, 222, 255], 1, false);
    }
    lines.forEach((ln, idx) => {
      cv.drawText(ln, dx + 14, dy + 22 + idx * 13, [244, 248, 255], 1);
    });
    drawnWidgets.push('dialogue');
  }

  // 9. Health, Shield, and 9-slot Hotbar (bottom-center)
  const slotSz = mobile ? 40 : 48;
  const gap = 4;
  const slots = 9;
  const barW = slots * slotSz + (slots - 1) * gap;
  const barX = Math.floor(W / 2 - barW / 2);
  const barY = H - slotSz - 14;

  const maxHp = Math.max(1, co.maxHealth ?? player.maxHealth ?? 100);
  const hp = Math.max(0, Math.min(maxHp, player.health ?? 100));
  const shield = Math.max(0, player.shield ?? 0);
  const statW = Math.floor((barW - 10) / 2);

  // Health bar
  cv.fillRect(barX, barY - 22, statW, 14, [24, 14, 18], 0.85);
  cv.fillRect(barX + 2, barY - 20, Math.round((statW - 4) * (hp / maxHp)), 10, [232, 62, 82], 1);
  cv.strokeRect(barX, barY - 22, statW, 14, [255, 132, 146], 0.6);
  cv.drawText(`HP ${Math.round(hp)}/${Math.round(maxHp)}`, barX + 6, barY - 19, [255, 248, 248], 1);

  // Shield bar
  const shX = barX + statW + 10;
  const maxSh = Math.max(100, co.maxShield ?? 100);
  cv.fillRect(shX, barY - 22, statW, 14, [14, 22, 34], 0.85);
  cv.fillRect(shX + 2, barY - 20, Math.round((statW - 4) * Math.min(1, shield / maxSh)), 10, [64, 196, 255], 1);
  cv.strokeRect(shX, barY - 22, statW, 14, [130, 218, 255], 0.6);
  cv.drawText(`SH ${Math.round(shield)}/${Math.round(maxSh)}`, shX + 6, barY - 19, [240, 250, 255], 1);
  drawnWidgets.push('vitals');

  const hiSlots = new Set(Array.isArray(co.highlightedHotbarSlots) ? co.highlightedHotbarSlots : []);
  for (let s = 0; s < slots; s++) {
    const sx = barX + s * (slotSz + gap);
    const isSel = (player.selectedSlot ?? 0) === s;
    const isHi = hiSlots.has(s);
    cv.fillRect(sx, barY, slotSz, slotSz, isSel ? [34, 52, 78] : [14, 20, 32], 0.86);
    cv.strokeRect(
      sx, barY, slotSz, slotSz,
      isHi ? [255, 214, 62] : isSel ? [255, 255, 255] : [92, 114, 148],
      isSel || isHi ? 1 : 0.6,
      isSel || isHi ? 2 : 1,
    );
    cv.drawText(String(s + 1), sx + 3, barY + 3, [146, 168, 198], 1, false);
    const item = player.inventory?.[s];
    if (item && item.name) {
      const abbr = item.name.split(/\s+/).map((w) => w[0]).join('').slice(0, 4).toUpperCase();
      const shortNm = item.name.slice(0, mobile ? 5 : 6);
      const tw = cv.measureText(abbr, 1);
      cv.fillRect(sx + 8, barY + 12, slotSz - 16, slotSz - 24, [72, 138, 196], 0.45);
      cv.drawText(abbr, sx + (slotSz - tw) / 2, barY + Math.floor(slotSz / 2) - 4, [242, 250, 255], 1);
      cv.drawText(shortNm, sx + 3, barY + slotSz - 10, [186, 208, 232], 1, false);
      if ((item.amount ?? 1) > 1) {
        const amt = String(item.amount);
        cv.drawText(amt, sx + slotSz - cv.measureText(amt, 1) - 3, barY + 3, [255, 232, 102], 1);
      }
    }
  }
  drawnWidgets.push('hotbar');

  // 10. Optional Shop Modal Overlay
  if (showShop) {
    const mw = Math.min(W - 44, 560), mh = Math.min(H - 120, 300);
    const mx = Math.floor(W / 2 - mw / 2), my = Math.floor(H / 2 - mh / 2) - 18;
    cv.fillRect(0, 0, W, H, [4, 6, 12], 0.45);
    cv.fillRect(mx, my, mw, mh, [16, 24, 38], 0.96);
    cv.strokeRect(mx, my, mw, mh, [56, 236, 244], 0.9, 2);
    cv.fillRect(mx, my, mw, 32, [24, 38, 60], 1);
    cv.drawText('LOBBY SHOP', mx + 14, my + 10, [56, 236, 244], 2);

    const cats = [...(world.shopCategories?.keys() || [])];
    const items = [...(world.shopItems?.entries() || [])]
      .filter(([k, it]) => !shopCategory || k.startsWith(`${shopCategory}:`) || it.categoryKey === shopCategory)
      .slice(0, 8);

    // Category tabs
    let tx = mx + 12;
    (cats.length ? cats.slice(0, 5) : ['ALL']).forEach((c, idx) => {
      const lbl = c.slice(0, 11);
      const tw = cv.measureText(lbl, 1) + 14;
      const active = shopCategory ? c === shopCategory : idx === 0;
      cv.fillRect(tx, my + 40, tw, 18, active ? [30, 82, 104] : [22, 32, 50], 1);
      cv.strokeRect(tx, my + 40, tw, 18, active ? [56, 236, 244] : [68, 92, 128], 0.8);
      cv.drawText(lbl, tx + 7, my + 46, active ? [255, 255, 255] : [170, 192, 222], 1, false);
      tx += tw + 6;
    });

    if (!items.length) {
      cv.drawText('NO SHOP ITEMS CONFIGURED YET', mx + 20, my + 90, [156, 178, 208], 1);
    } else {
      const cols = mobile ? 2 : 4;
      const cw = Math.floor((mw - 24 - (cols - 1) * 8) / cols);
      const ch = 92;
      items.forEach(([key, it], idx) => {
        const col = idx % cols, row = Math.floor(idx / cols);
        const cx = mx + 12 + col * (cw + 8);
        const cy = my + 68 + row * (ch + 8);
        if (cy + ch > my + mh - 8) return;
        const title = String(it.customTitle || it.itemName || key.split(':').pop()).slice(0, Math.floor((cw - 10) / 6));
        const costStr = it.buyButtonText || (it.cost !== undefined ? `${it.cost} ${it.costItem || it.currencyId || ''}`.trim() : 'FREE');
        cv.fillRect(cx, cy, cw, ch, [22, 32, 50], 1);
        cv.strokeRect(cx, cy, cw, ch, [88, 126, 178], 0.75);
        cv.fillRect(cx + 8, cy + 8, cw - 16, 36, [34, 52, 82], 1);
        cv.drawText(title, cx + 8, cy + 50, [242, 248, 255], 1, false);
        cv.fillRect(cx + 8, cy + 68, cw - 16, 16, [34, 118, 72], 1);
        cv.drawText(String(costStr).slice(0, Math.floor((cw - 20) / 6)), cx + 12, cy + 73, [235, 255, 238], 1, false);
      });
    }
    drawnWidgets.push('shop_modal');
  }

  const png = encodeRgbPng(cv.buf, W, H);
  return {
    png,
    width: W,
    height: H,
    device: mobile ? 'mobile' : 'desktop',
    playerId,
    playerName: player.name,
    drawnWidgets,
    bytes: png.length,
  };
}
