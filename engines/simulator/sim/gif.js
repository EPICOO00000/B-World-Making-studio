// Pure-JS Animated GIF89a Encoder (zero native dependencies, MIT License).
// Uses a 6x6x6 RGB color cube (216 colors) + 32 grayscale ramp + 8 Bloxd UI accents = 256 colors,
// plus full variable-width GIF LZW compression with Clear/EOI codes and NETSCAPE2.0 looping.

function buildPalette() {
  const pal = new Uint8Array(256 * 3);
  let idx = 0;
  // 0..215: 6x6x6 uniform RGB cube
  for (let r = 0; r < 6; r++) {
    for (let g = 0; g < 6; g++) {
      for (let b = 0; b < 6; b++) {
        pal[idx * 3] = Math.round((r * 255) / 5);
        pal[idx * 3 + 1] = Math.round((g * 255) / 5);
        pal[idx * 3 + 2] = Math.round((b * 255) / 5);
        idx++;
      }
    }
  }
  // 216..247: 32 grayscale shades (smoother shading on stone/metal/mahoraga/porcelain)
  for (let i = 0; i < 32; i++) {
    const v = Math.round((i * 255) / 31);
    pal[idx * 3] = v; pal[idx * 3 + 1] = v; pal[idx * 3 + 2] = v;
    idx++;
  }
  // 248..255: UI backdrop & cyan/gold/emerald highlights
  const accents = [
    [22, 30, 44], [12, 18, 28], [44, 60, 80], [132, 232, 224],
    [64, 224, 208], [218, 175, 55], [34, 197, 94], [244, 88, 112],
  ];
  for (const [r, g, b] of accents) {
    pal[idx * 3] = r; pal[idx * 3 + 1] = g; pal[idx * 3 + 2] = b;
    idx++;
  }
  return pal;
}

const GLOBAL_PAL = buildPalette();

function quantizeRgbFrame(rgb, width, height) {
  const n = width * height;
  const out = new Uint8Array(n);
  // Pre-build quick exact-check cache for dark UI colors
  for (let i = 0; i < n; i++) {
    const r = rgb[i * 3], g = rgb[i * 3 + 1], b = rgb[i * 3 + 2];
    if (r === 22 && g === 30 && b === 44) { out[i] = 248; continue; }
    if (r === 12 && g === 18 && b === 28) { out[i] = 249; continue; }
    if (r === 44 && g === 60 && b === 80) { out[i] = 250; continue; }
    if (r === 132 && g === 232 && b === 224) { out[i] = 251; continue; }

    // Compare 6x6x6 cube candidate vs 32-step grayscale candidate
    const ri = Math.round((r * 5) / 255);
    const gi = Math.round((g * 5) / 255);
    const bi = Math.round((b * 5) / 255);
    const cIdx = ri * 36 + gi * 6 + bi;
    const dr = r - GLOBAL_PAL[cIdx * 3];
    const dg = g - GLOBAL_PAL[cIdx * 3 + 1];
    const db = b - GLOBAL_PAL[cIdx * 3 + 2];
    let bestIdx = cIdx;
    let bestDist = dr * dr + dg * dg + db * db;

    // Check grayscale if low chroma
    if (Math.max(r, g, b) - Math.min(r, g, b) < 28) {
      const lum = Math.round(((r + g + b) / 3) * 31 / 255);
      const gIdx = 216 + lum;
      const gv = GLOBAL_PAL[gIdx * 3];
      const gd = (r - gv) ** 2 + (g - gv) ** 2 + (b - gv) ** 2;
      if (gd < bestDist) { bestDist = gd; bestIdx = gIdx; }
    }
    out[i] = bestIdx;
  }
  return out;
}

// Variable-width GIF LZW encoder (minCodeSize = 8 -> Clear=256, EOI=257)
function lzwEncode(indices, minCodeSize = 8) {
  const clearCode = 1 << minCodeSize;
  const eoiCode = clearCode + 1;
  const maxCode = 4095;

  const bytes = [];
  let bitBuf = 0;
  let bitCount = 0;
  const emit = (code, size) => {
    bitBuf |= (code << bitCount);
    bitCount += size;
    while (bitCount >= 8) {
      bytes.push(bitBuf & 0xFF);
      bitBuf >>>= 8;
      bitCount -= 8;
    }
  };

  let table = new Map();
  let nextCode = eoiCode + 1;
  let codeSize = minCodeSize + 1;

  const reset = () => {
    table = new Map();
    nextCode = eoiCode + 1;
    codeSize = minCodeSize + 1;
  };

  emit(clearCode, codeSize);
  if (indices.length > 0) {
    let prefix = indices[0];
    for (let i = 1; i < indices.length; i++) {
      const k = indices[i];
      const key = (prefix << 8) | k;
      const hit = table.get(key);
      if (hit !== undefined) {
        prefix = hit;
      } else {
        emit(prefix, codeSize);
        if (nextCode <= maxCode) {
          table.set(key, nextCode++);
          if (nextCode > (1 << codeSize) && codeSize < 12) codeSize++;
        } else {
          emit(clearCode, codeSize);
          reset();
        }
        prefix = k;
      }
    }
    emit(prefix, codeSize);
  }
  emit(eoiCode, codeSize);
  if (bitCount > 0) bytes.push(bitBuf & 0xFF);

  // Split into GIF sub-blocks (max 255 bytes each) + terminator 0x00
  const chunks = [Buffer.from([minCodeSize])];
  for (let off = 0; off < bytes.length; off += 255) {
    const slice = bytes.slice(off, off + 255);
    chunks.push(Buffer.from([slice.length, ...slice]));
  }
  chunks.push(Buffer.from([0x00]));
  return Buffer.concat(chunks);
}

/**
 * Encode an array of RGB Uint8Array frames into a looping GIF89a Buffer.
 * @param {Uint8Array[]} frames Array of width*height*3 RGB buffers
 * @param {number} width
 * @param {number} height
 * @param {object} opts { delayMs = 120, loopCount = 0 } (0 = loop forever)
 */
export function encodeAnimatedGif(frames, width, height, { delayMs = 120, loopCount = 0 } = {}) {
  if (!frames.length) throw new Error('encodeAnimatedGif requires at least 1 frame.');
  const delayCs = Math.max(2, Math.min(65535, Math.round(delayMs / 10)));
  const parts = [];

  // Header + Logical Screen Descriptor (Global Color Table 256 colors: packed = 0xF7)
  const header = Buffer.alloc(13);
  header.write('GIF89a', 0, 6, 'ascii');
  header.writeUInt16LE(width, 6);
  header.writeUInt16LE(height, 8);
  header[10] = 0xF7; // GCT flag=1, color res=7 (8-bit), sort=0, size=7 (2^(7+1)=256)
  header[11] = 248;  // background color index (#161e2c)
  header[12] = 0;    // pixel aspect ratio
  parts.push(header, Buffer.from(GLOBAL_PAL));

  // NETSCAPE2.0 looping extension
  const loopExt = Buffer.alloc(19);
  loopExt[0] = 0x21; loopExt[1] = 0xFF; loopExt[2] = 0x0B;
  loopExt.write('NETSCAPE2.0', 3, 11, 'ascii');
  loopExt[14] = 0x03; loopExt[15] = 0x01;
  loopExt.writeUInt16LE(loopCount, 16);
  loopExt[18] = 0x00;
  parts.push(loopExt);

  for (const rgb of frames) {
    // Graphic Control Extension
    const gce = Buffer.alloc(8);
    gce[0] = 0x21; gce[1] = 0xF9; gce[2] = 0x04;
    gce[3] = 0x04; // disposal=1 (do not dispose), no transparency
    gce.writeUInt16LE(delayCs, 4);
    gce[6] = 0x00;
    gce[7] = 0x00;
    parts.push(gce);

    // Image Descriptor
    const desc = Buffer.alloc(10);
    desc[0] = 0x2C;
    desc.writeUInt16LE(0, 1);
    desc.writeUInt16LE(0, 3);
    desc.writeUInt16LE(width, 5);
    desc.writeUInt16LE(height, 7);
    desc[9] = 0x00;
    parts.push(desc);

    const indexed = quantizeRgbFrame(rgb, width, height);
    parts.push(lzwEncode(indexed, 8));
  }

  parts.push(Buffer.from([0x3B])); // GIF trailer
  return Buffer.concat(parts);
}
