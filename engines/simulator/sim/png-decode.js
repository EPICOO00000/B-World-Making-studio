// Pure-JS PNG Decoder + Palette Extractor + Greedy-Merged <100-Box Mesh Starter (MIT License).
// Supports 8-bit Grayscale (0), RGB (2), Indexed PLTE (3), Gray+Alpha (4), RGBA (6),
// all 5 PNG scanline filters (None, Sub, Up, Average, Paeth). Zero native dependencies!
import zlib from 'node:zlib';

const PNG_SIG = [137, 80, 78, 71, 13, 10, 26, 10];

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

export function decodePng(buf) {
  const data = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  for (let i = 0; i < 8; i++) {
    if (data[i] !== PNG_SIG[i]) throw new Error('Input is not a valid PNG image.');
  }

  let width = 0, height = 0, bitDepth = 0, colorType = 0, interlace = 0;
  let palette = null;
  let trns = null;
  const idatChunks = [];

  let off = 8;
  while (off + 12 <= data.length) {
    const len = data.readUInt32BE(off);
    const type = data.toString('ascii', off + 4, off + 8);
    const payload = data.subarray(off + 8, off + 8 + len);
    off += 12 + len;
    if (type === 'IHDR') {
      width = payload.readUInt32BE(0);
      height = payload.readUInt32BE(4);
      bitDepth = payload[8];
      colorType = payload[9];
      interlace = payload[12];
      if (interlace !== 0) throw new Error('Interlaced Adam7 PNGs are not supported; save as standard non-interlaced PNG.');
      if (bitDepth !== 8 && bitDepth !== 16) throw new Error(`Unsupported PNG bit depth ${bitDepth} (supported: 8 or 16).`);
    } else if (type === 'PLTE') {
      palette = payload;
    } else if (type === 'tRNS') {
      trns = payload;
    } else if (type === 'IDAT') {
      idatChunks.push(payload);
    } else if (type === 'IEND') {
      break;
    }
  }

  if (!width || !height || !idatChunks.length) throw new Error('Corrupt or incomplete PNG (missing IHDR/IDAT).');

  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType];
  if (!channels) throw new Error(`Unsupported PNG color type ${colorType}.`);
  const bpc = bitDepth === 16 ? 2 : 1;
  const bpp = channels * bpc;
  const stride = width * bpp;

  const inflated = zlib.inflateSync(Buffer.concat(idatChunks));
  const raw = new Uint8Array(width * height * bpp);

  for (let y = 0; y < height; y++) {
    const filter = inflated[y * (stride + 1)];
    const srcStart = y * (stride + 1) + 1;
    const dstStart = y * stride;
    for (let x = 0; x < stride; x++) {
      const byte = inflated[srcStart + x];
      const a = x >= bpp ? raw[dstStart + x - bpp] : 0;
      const b = y > 0 ? raw[dstStart - stride + x] : 0;
      const c = (x >= bpp && y > 0) ? raw[dstStart - stride + x - bpp] : 0;
      let val;
      if (filter === 0) val = byte;
      else if (filter === 1) val = (byte + a) & 0xFF;
      else if (filter === 2) val = (byte + b) & 0xFF;
      else if (filter === 3) val = (byte + ((a + b) >> 1)) & 0xFF;
      else if (filter === 4) val = (byte + paeth(a, b, c)) & 0xFF;
      else throw new Error(`Unknown PNG filter type ${filter} on row ${y}.`);
      raw[dstStart + x] = val;
    }
  }

  // Convert to RGBA8
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const so = i * bpp;
    const o = i * 4;
    if (colorType === 6) {
      rgba[o] = raw[so]; rgba[o + 1] = raw[so + bpc]; rgba[o + 2] = raw[so + 2 * bpc]; rgba[o + 3] = raw[so + 3 * bpc];
    } else if (colorType === 2) {
      rgba[o] = raw[so]; rgba[o + 1] = raw[so + bpc]; rgba[o + 2] = raw[so + 2 * bpc]; rgba[o + 3] = 255;
    } else if (colorType === 0) {
      const g = raw[so];
      rgba[o] = g; rgba[o + 1] = g; rgba[o + 2] = g; rgba[o + 3] = 255;
    } else if (colorType === 4) {
      const g = raw[so];
      rgba[o] = g; rgba[o + 1] = g; rgba[o + 2] = g; rgba[o + 3] = raw[so + bpc];
    } else if (colorType === 3) {
      const pi = raw[so];
      rgba[o] = palette ? palette[pi * 3] : 0;
      rgba[o + 1] = palette ? palette[pi * 3 + 1] : 0;
      rgba[o + 2] = palette ? palette[pi * 3 + 2] : 0;
      rgba[o + 3] = trns && pi < trns.length ? trns[pi] : 255;
    }
  }
  return { width, height, rgba };
}

function rgbDistSq(a, b) {
  return (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
}

/** Deterministic k-means palette extractor returning sorted dominant Bloxd diffuse+emissive colors. */
export function extractDominantPalette(rgba, width, height, { colors = 8, glow = 0.45, ignoreBackground = true } = {}) {
  const k = Math.max(2, Math.min(24, Math.floor(colors)));
  const bg = detectBorderColor(rgba, width, height);
  const samples = [];
  const step = Math.max(1, Math.floor(Math.sqrt((width * height) / 4000)));
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const o = (y * width + x) * 4;
      if (rgba[o + 3] < 96) continue;
      const c = [rgba[o], rgba[o + 1], rgba[o + 2]];
      if (ignoreBackground && bg && rgbDistSq(c, bg) < 900) continue;
      samples.push(c);
    }
  }
  if (!samples.length) {
    // Fallback without bg removal
    for (let i = 0; i < width * height; i += step * step) {
      samples.push([rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]]);
    }
  }
  if (!samples.length) return [];

  // Deterministic farthest-point seed initialization
  const centers = [samples[0].slice()];
  while (centers.length < k && centers.length < samples.length) {
    let best = samples[0], bestD = -1;
    for (let i = 0; i < samples.length; i++) {
      let minD = Infinity;
      for (const c of centers) {
        const d = rgbDistSq(samples[i], c);
        if (d < minD) minD = d;
      }
      if (minD > bestD) { bestD = minD; best = samples[i]; }
    }
    if (bestD === 0) break;
    centers.push(best.slice());
  }

  const counts = new Int32Array(centers.length);
  for (let iter = 0; iter < 10; iter++) {
    const sums = centers.map(() => [0, 0, 0]);
    counts.fill(0);
    for (const s of samples) {
      let bi = 0, bd = Infinity;
      for (let ci = 0; ci < centers.length; ci++) {
        const d = rgbDistSq(s, centers[ci]);
        if (d < bd) { bd = d; bi = ci; }
      }
      sums[bi][0] += s[0]; sums[bi][1] += s[1]; sums[bi][2] += s[2];
      counts[bi]++;
    }
    for (let ci = 0; ci < centers.length; ci++) {
      if (counts[ci] > 0) {
        centers[ci][0] = Math.round(sums[ci][0] / counts[ci]);
        centers[ci][1] = Math.round(sums[ci][1] / counts[ci]);
        centers[ci][2] = Math.round(sums[ci][2] / counts[ci]);
      }
    }
  }

  const total = samples.length || 1;
  return centers
    .map((rgb, i) => ({
      diffuseColor: rgb,
      emissiveColor: [Math.floor(rgb[0] * glow), Math.floor(rgb[1] * glow), Math.floor(rgb[2] * glow)],
      hex: '#' + rgb.map((v) => v.toString(16).padStart(2, '0')).join(''),
      share: Number(((counts[i] / total) * 100).toFixed(1)),
      count: counts[i],
    }))
    .filter((p) => p.count > 0)
    .sort((a, b) => b.count - a.count);
}

function detectBorderColor(rgba, width, height) {
  const corners = [
    [0, 0], [width - 1, 0], [0, height - 1], [width - 1, height - 1],
    [Math.floor(width / 2), 0], [0, Math.floor(height / 2)],
  ];
  const opaque = [];
  for (const [x, y] of corners) {
    const o = (y * width + x) * 4;
    if (rgba[o + 3] >= 200) opaque.push([rgba[o], rgba[o + 1], rgba[o + 2]]);
  }
  if (opaque.length < 3) return null; // transparent background already!
  // Check if at least 3 border points share near-identical color
  const ref = opaque[0];
  const near = opaque.filter((c) => rgbDistSq(c, ref) < 900);
  if (near.length >= 3) {
    return [
      Math.round(near.reduce((s, c) => s + c[0], 0) / near.length),
      Math.round(near.reduce((s, c) => s + c[1], 0) / near.length),
      Math.round(near.reduce((s, c) => s + c[2], 0) / near.length),
    ];
  }
  return null;
}

/**
 * Downsample PNG, quantize onto palette, greedy-merge 2D rectangles into <= maxBoxes Bloxd Box parts!
 * Optional layered-relief (`relief: true`) varies depth by luminance for a 2.5D stylized look.
 */
export function imageToBoxes(rgba, width, height, {
  gridSize = 18,
  maxBoxes = 95,
  colors = 8,
  totalHeight = 4.0,
  depth = 0.45,
  relief = true,
  glow = 0.45,
  ignoreBackground = true,
} = {}) {
  const palette = extractDominantPalette(rgba, width, height, { colors, glow, ignoreBackground });
  if (!palette.length) return { palette: [], boxes: [], gridW: 0, gridH: 0 };

  const bg = ignoreBackground ? detectBorderColor(rgba, width, height) : null;
  const aspect = width / height;
  const runMerge = (gMax) => {
    const gw = aspect >= 1 ? gMax : Math.max(4, Math.round(gMax * aspect));
    const gh = aspect >= 1 ? Math.max(4, Math.round(gMax / aspect)) : gMax;
    const grid = Array.from({ length: gh }, () => new Int16Array(gw).fill(-1));

    for (let gy = 0; gy < gh; gy++) {
      const sy = Math.min(height - 1, Math.floor(((gy + 0.5) / gh) * height));
      for (let gx = 0; gx < gw; gx++) {
        const sx = Math.min(width - 1, Math.floor(((gx + 0.5) / gw) * width));
        const o = (sy * width + sx) * 4;
        if (rgba[o + 3] < 96) continue;
        const c = [rgba[o], rgba[o + 1], rgba[o + 2]];
        if (bg && rgbDistSq(c, bg) < 900) continue;
        let bi = 0, bd = Infinity;
        for (let pi = 0; pi < palette.length; pi++) {
          const d = rgbDistSq(c, palette[pi].diffuseColor);
          if (d < bd) { bd = d; bi = pi; }
        }
        grid[gy][gx] = bi;
      }
    }

    // 2D greedy maximal rectangle merging per palette index
    const used = Array.from({ length: gh }, () => new Uint8Array(gw));
    const rects = [];
    for (let y = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++) {
        const pi = grid[y][x];
        if (pi < 0 || used[y][x]) continue;
        let rw = 1;
        while (x + rw < gw && !used[y][x + rw] && grid[y][x + rw] === pi) rw++;
        let rh = 1;
        outer: while (y + rh < gh) {
          for (let k = 0; k < rw; k++) {
            if (used[y + rh][x + k] || grid[y + rh][x + k] !== pi) break outer;
          }
          rh++;
        }
        for (let dy = 0; dy < rh; dy++) {
          for (let dx = 0; dx < rw; dx++) used[y + dy][x + dx] = 1;
        }
        rects.push({ x, y, rw, rh, pi });
      }
    }
    return { gw, gh, rects };
  };

  // Automatically shrink grid slightly if merged rects exceed maxBoxes!
  let attempt = runMerge(Math.max(4, Math.min(36, Math.floor(gridSize))));
  for (let g = Math.floor(gridSize) - 2; attempt.rects.length > maxBoxes && g >= 6; g -= 2) {
    attempt = runMerge(g);
  }
  // If still slightly above maxBoxes, keep largest-area rectangles first
  let rects = attempt.rects;
  if (rects.length > maxBoxes) {
    rects = rects.slice().sort((a, b) => (b.rw * b.rh) - (a.rw * a.rh)).slice(0, maxBoxes);
  }

  // Trim bottom padding so statue rests cleanly on y = 0!
  const maxYRow = rects.length ? Math.max(...rects.map((r) => r.y + r.rh)) : attempt.gh;
  const minYRow = rects.length ? Math.min(...rects.map((r) => r.y)) : 0;
  const spanRows = Math.max(1, maxYRow - minYRow);
  const cell = totalHeight / spanRows;
  const r3 = (n) => Math.round(n * 1000) / 1000;

  const boxes = rects.map((rc, i) => {
    const pal = palette[rc.pi];
    const [r, g, b] = pal.diffuseColor;
    const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    const bw = r3(rc.rw * cell);
    const bh = r3(rc.rh * cell);
    const bd = r3(relief ? depth * (0.72 + 0.58 * lum) : depth);
    const cx = r3(((rc.x + rc.rw / 2) - attempt.gw / 2) * cell);
    const cy = r3(((maxYRow - (rc.y + rc.rh / 2))) * cell); // center Y; grounded minY = 0
    return {
      name: `px_${i}`,
      pos: [cx, cy, 0],
      size: [bw, bh, bd],
      rotDeg: [0, 0, 0],
      color: pal.diffuseColor,
      emissive: pal.emissiveColor,
      paletteIndex: rc.pi,
    };
  });

  return { palette, boxes, gridW: attempt.gw, gridH: attempt.gh, glow };
}

/** Generate a compact, verified-pivot Bloxd Code Block spawning the boxes with optional glow. */
export function boxesToCodeBlock(boxes, { glow = 0.45, distAhead = 5, label = 'Image Mesh' } = {}) {
  const r3 = (n) => Number(n.toFixed(3));
  const palette = [];
  const pMap = new Map();
  const rows = boxes.map((b) => {
    const ck = b.color.join(',');
    let ci = pMap.get(ck);
    if (ci === undefined) { ci = palette.length; pMap.set(ck, ci); palette.push(b.color); }
    const [rx, ry, rz] = b.rotDeg || [0, 0, 0];
    const row = [r3(b.pos[0]), r3(b.pos[1]), r3(b.pos[2]), r3(b.size[0]), r3(b.size[1]), r3(b.size[2]), ci];
    if (rx || ry || rz) row.push(r3(rx), r3(ry), r3(rz));
    return row;
  });

  const lines = [
    `// ${label} (${boxes.length} Box) — verified Bloxd bottom-center (y-h/2) + negated YXZ rad`,
    `const G=${r3(glow)},p=api.getPosition(myId),f=api.getPlayerFacingInfo(myId).dir;`,
    `let fx=f[0],fz=f[2],fl=Math.hypot(fx,fz)||1;fx/=fl;fz/=fl;`,
    `const ox=p[0]+fx*${distAhead},oy=Math.floor(p[1]),oz=p[2]+fz*${distAhead},yaw=Math.atan2(fx,fz);`,
    `const C=${JSON.stringify(palette)};`,
    `const P=[`,
    ...rows.map((r) => `  ${JSON.stringify(r)},`),
    `];`,
    `const D=Math.PI/180;`,
    `for(const q of P){const c=C[q[6]],o={width:q[3],height:q[4],depth:q[5],diffuseColor:c};if(G>0)o.emissiveColor=[c[0]*G|0,c[1]*G|0,c[2]*G|0];const e=api.attemptCreateMeshEntity("Box",o);if(!e)continue;const sx=q[0],sy=q[1]-q[4]/2,sz=q[2],cy=Math.cos(yaw),sny=Math.sin(yaw);api.setPosition(e,ox+sx*cy+sz*sny,oy+sy,oz-sx*sny+sz*cy);api.setEntityRotation(e,-(q[7]||0)*D,-yaw-(q[8]||0)*D,-(q[9]||0)*D);}`,
    `"Spawned "+P.length+" Box (${label})"`,
  ];
  return lines.join('\n');
}
