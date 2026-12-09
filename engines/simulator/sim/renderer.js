// Pure-JS 3D Software Rasterizer + PNG/GIF Animation Renderer (zero native dependencies, MIT License).
// Renders:
// - Box meshes using REAL VERIFIED Bloxd.io bottom-center Y anchor (`center.y = setPos.y + height/2`)
//   and negated intrinsic YXZ radians (`-rx, -ry, -rz`)
// - BloxdBlock meshes, articulated 6-bone Person poses (standing/sitting/laying/crouching/gliding/zombie/driving)
// - Leaderboard / entity name-tag floating labels
// - Vehicles, item drops, throwables/projectiles, players, mobs, modified voxel blocks
// - Spawned particle bursts (`playParticleEffect`) & `ParticleEmitter` mesh entities
// - Optional `showHitboxes: true` wireframe physics collider overlay (incl. 25x90 clamped bodies!)
// - Animated GIF89a + multi-frame PNG contact sheet via `renderAnimationFrames()`
import zlib from 'node:zlib';
import { blockColorRgb } from '../spec/index.js';
import { encodeAnimatedGif } from './gif.js';

const FONT_5X7 = {
  A: [0x0E, 0x11, 0x11, 0x1F, 0x11, 0x11, 0x11],
  B: [0x1E, 0x11, 0x11, 0x1E, 0x11, 0x11, 0x1E],
  C: [0x0E, 0x11, 0x10, 0x10, 0x10, 0x11, 0x0E],
  D: [0x1E, 0x11, 0x11, 0x11, 0x11, 0x11, 0x1E],
  E: [0x1F, 0x10, 0x10, 0x1E, 0x10, 0x10, 0x1F],
  F: [0x1F, 0x10, 0x10, 0x1E, 0x10, 0x10, 0x10],
  G: [0x0E, 0x11, 0x10, 0x17, 0x11, 0x11, 0x0F],
  H: [0x11, 0x11, 0x11, 0x1F, 0x11, 0x11, 0x11],
  I: [0x0E, 0x04, 0x04, 0x04, 0x04, 0x04, 0x0E],
  J: [0x07, 0x02, 0x02, 0x02, 0x12, 0x12, 0x0C],
  K: [0x11, 0x12, 0x14, 0x18, 0x14, 0x12, 0x11],
  L: [0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x1F],
  M: [0x11, 0x1B, 0x15, 0x11, 0x11, 0x11, 0x11],
  N: [0x11, 0x19, 0x15, 0x13, 0x11, 0x11, 0x11],
  O: [0x0E, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0E],
  P: [0x1E, 0x11, 0x11, 0x1E, 0x10, 0x10, 0x10],
  Q: [0x0E, 0x11, 0x11, 0x11, 0x15, 0x12, 0x0D],
  R: [0x1E, 0x11, 0x11, 0x1E, 0x14, 0x12, 0x11],
  S: [0x0F, 0x10, 0x10, 0x0E, 0x01, 0x01, 0x1E],
  T: [0x1F, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04],
  U: [0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0E],
  V: [0x11, 0x11, 0x11, 0x11, 0x11, 0x0A, 0x04],
  W: [0x11, 0x11, 0x11, 0x11, 0x15, 0x1B, 0x11],
  X: [0x11, 0x11, 0x0A, 0x04, 0x0A, 0x11, 0x11],
  Y: [0x11, 0x11, 0x0A, 0x04, 0x04, 0x04, 0x04],
  Z: [0x1F, 0x01, 0x02, 0x04, 0x08, 0x10, 0x1F],
  0: [0x0E, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0E],
  1: [0x04, 0x0C, 0x04, 0x04, 0x04, 0x04, 0x0E],
  2: [0x0E, 0x11, 0x01, 0x06, 0x08, 0x10, 0x1F],
  3: [0x1E, 0x01, 0x01, 0x0E, 0x01, 0x01, 0x1E],
  4: [0x02, 0x06, 0x0A, 0x12, 0x1F, 0x02, 0x02],
  5: [0x1F, 0x10, 0x1E, 0x01, 0x01, 0x11, 0x0E],
  6: [0x0E, 0x10, 0x1E, 0x11, 0x11, 0x11, 0x0E],
  7: [0x1F, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08],
  8: [0x0E, 0x11, 0x11, 0x0E, 0x11, 0x11, 0x0E],
  9: [0x0E, 0x11, 0x11, 0x0F, 0x01, 0x02, 0x0C],
  '/': [0x01, 0x01, 0x02, 0x04, 0x08, 0x10, 0x10],
  '-': [0x00, 0x00, 0x00, 0x1F, 0x00, 0x00, 0x00],
  '+': [0x00, 0x04, 0x04, 0x1F, 0x04, 0x04, 0x00],
  ':': [0x00, 0x04, 0x00, 0x00, 0x00, 0x04, 0x00],
  '.': [0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x04],
  '!': [0x04, 0x04, 0x04, 0x04, 0x04, 0x00, 0x04],
  '_': [0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x1F],
  '=': [0x00, 0x00, 0x1F, 0x00, 0x1F, 0x00, 0x00],
  '(': [0x02, 0x04, 0x08, 0x08, 0x08, 0x04, 0x02],
  ')': [0x08, 0x04, 0x02, 0x02, 0x02, 0x04, 0x08],
  '[': [0x0E, 0x08, 0x08, 0x08, 0x08, 0x08, 0x0E],
  ']': [0x0E, 0x02, 0x02, 0x02, 0x02, 0x02, 0x0E],
  '#': [0x0A, 0x1F, 0x0A, 0x0A, 0x1F, 0x0A, 0x00],
  ' ': [0, 0, 0, 0, 0, 0, 0],
};

// Intrinsic YXZ rotation (matching real Bloxd after negating setEntityRotation args!)
function rotYXZ(v, rx, ry, rz) {
  const cx = Math.cos(rx), sx = Math.sin(rx);
  const cy = Math.cos(ry), sy = Math.sin(ry);
  const cz = Math.cos(rz), sz = Math.sin(rz);
  const x1 = v[0] * cz - v[1] * sz;
  const y1 = v[0] * sz + v[1] * cz;
  const z1 = v[2];
  const x2 = x1;
  const y2 = y1 * cx - z1 * sx;
  const z2 = y1 * sx + z1 * cx;
  return [x2 * cy + z2 * sy, y2, -x2 * sy + z2 * cy];
}

// 6 outward-facing CCW faces of unit cube indexed by bitmask corner (sx,sy,sz in {-1,1})
const FACES = [
  [0, 1, 3, 2], // -X
  [4, 6, 7, 5], // +X
  [0, 4, 5, 1], // -Y
  [2, 3, 7, 6], // +Y
  [0, 2, 6, 4], // -Z
  [1, 5, 7, 3], // +Z
];

const EDGES = [
  [0, 1], [1, 3], [3, 2], [2, 0],
  [4, 5], [5, 7], [7, 6], [6, 4],
  [0, 4], [1, 5], [2, 6], [3, 7],
];

// Articulated 6-bone humanoid box builder for Person meshes & players across all 7 Bloxd poses!
function pushHumanoidBoxes(boxes, basePos, scale, yaw, pose = 'standing', palette = null) {
  const s = Number(scale) || 1;
  const pal = palette || {
    skin: [232, 194, 158],
    shirt: [66, 165, 225],
    pants: [48, 72, 118],
    shoes: [38, 42, 52],
    em: [18, 30, 40],
  };
  const parts = [];
  const p = String(pose || 'standing').toLowerCase();
  if (p === 'sitting' || p === 'driving') {
    parts.push({ off: [0, 1.18, 0], dim: [0.46, 0.46, 0.46], rot: [0, 0, 0], col: pal.skin });
    parts.push({ off: [0, 0.65, 0], dim: [0.50, 0.60, 0.26], rot: [0, 0, 0], col: pal.shirt });
    parts.push({ off: [-0.36, 0.68, p === 'driving' ? 0.22 : 0.08], dim: [0.20, 0.56, 0.20], rot: [p === 'driving' ? -1.1 : -0.45, 0, 0], col: pal.shirt });
    parts.push({ off: [0.36, 0.68, p === 'driving' ? 0.22 : 0.08], dim: [0.20, 0.56, 0.20], rot: [p === 'driving' ? -1.1 : -0.45, 0, 0], col: pal.shirt });
    parts.push({ off: [-0.14, 0.26, 0.28], dim: [0.22, 0.22, 0.58], rot: [0, 0, 0], col: pal.pants });
    parts.push({ off: [0.14, 0.26, 0.28], dim: [0.22, 0.22, 0.58], rot: [0, 0, 0], col: pal.pants });
  } else if (p === 'laying' || p === 'sleeping') {
    parts.push({ off: [0, 0.22, -0.62], dim: [0.44, 0.44, 0.44], rot: [0, 0, 0], col: pal.skin });
    parts.push({ off: [0, 0.16, -0.05], dim: [0.50, 0.26, 0.68], rot: [0, 0, 0], col: pal.shirt });
    parts.push({ off: [-0.36, 0.15, -0.02], dim: [0.20, 0.20, 0.60], rot: [0, 0, 0], col: pal.shirt });
    parts.push({ off: [0.36, 0.15, -0.02], dim: [0.20, 0.20, 0.60], rot: [0, 0, 0], col: pal.shirt });
    parts.push({ off: [-0.14, 0.14, 0.58], dim: [0.22, 0.22, 0.62], rot: [0, 0, 0], col: pal.pants });
    parts.push({ off: [0.14, 0.14, 0.58], dim: [0.22, 0.22, 0.62], rot: [0, 0, 0], col: pal.pants });
  } else if (p === 'gliding') {
    parts.push({ off: [0, 0.90, 0.55], dim: [0.44, 0.44, 0.44], rot: [-0.3, 0, 0], col: pal.skin });
    parts.push({ off: [0, 0.78, 0], dim: [0.50, 0.28, 0.70], rot: [-0.25, 0, 0], col: pal.shirt });
    parts.push({ off: [-0.46, 0.80, -0.05], dim: [0.48, 0.16, 0.26], rot: [0, 0.2, 0.15], col: pal.shirt });
    parts.push({ off: [0.46, 0.80, -0.05], dim: [0.48, 0.16, 0.26], rot: [0, -0.2, -0.15], col: pal.shirt });
    parts.push({ off: [-0.14, 0.62, -0.60], dim: [0.22, 0.22, 0.62], rot: [-0.2, 0, 0], col: pal.pants });
    parts.push({ off: [0.14, 0.62, -0.60], dim: [0.22, 0.22, 0.62], rot: [-0.2, 0, 0], col: pal.pants });
  } else if (p === 'crouching') {
    parts.push({ off: [0, 1.32, 0.14], dim: [0.46, 0.46, 0.46], rot: [0.15, 0, 0], col: pal.skin });
    parts.push({ off: [0, 0.82, 0.04], dim: [0.50, 0.58, 0.26], rot: [0.42, 0, 0], col: pal.shirt });
    parts.push({ off: [-0.36, 0.78, 0.14], dim: [0.20, 0.56, 0.20], rot: [0.25, 0, 0], col: pal.shirt });
    parts.push({ off: [0.36, 0.78, 0.14], dim: [0.20, 0.56, 0.20], rot: [0.25, 0, 0], col: pal.shirt });
    parts.push({ off: [-0.14, 0.30, -0.04], dim: [0.22, 0.58, 0.22], rot: [-0.18, 0, 0], col: pal.pants });
    parts.push({ off: [0.14, 0.30, -0.04], dim: [0.22, 0.58, 0.22], rot: [-0.18, 0, 0], col: pal.pants });
  } else {
    const isZombie = p === 'zombie';
    const armRx = isZombie ? -1.45 : 0;
    const armZ = isZombie ? 0.28 : 0;
    const armY = isZombie ? 1.24 : 1.02;
    parts.push({ off: [0, 1.58, 0], dim: [0.46, 0.46, 0.46], rot: [0, 0, 0], col: pal.skin });
    parts.push({ off: [0, 1.02, 0], dim: [0.50, 0.66, 0.26], rot: [0, 0, 0], col: pal.shirt });
    parts.push({ off: [-0.36, armY, armZ], dim: [0.20, 0.62, 0.20], rot: [armRx, 0, 0], col: pal.shirt });
    parts.push({ off: [0.36, armY, armZ], dim: [0.20, 0.62, 0.20], rot: [armRx, 0, 0], col: pal.shirt });
    parts.push({ off: [-0.14, 0.34, 0], dim: [0.22, 0.68, 0.22], rot: [0, 0, 0], col: pal.pants });
    parts.push({ off: [0.14, 0.34, 0], dim: [0.22, 0.68, 0.22], rot: [0, 0, 0], col: pal.pants });
  }
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  for (const pt of parts) {
    const ox = pt.off[0] * s, oy = pt.off[1] * s, oz = pt.off[2] * s;
    boxes.push({
      cx: basePos[0] + ox * cy + oz * sy,
      cy: basePos[1] + oy,
      cz: basePos[2] - ox * sy + oz * cy,
      w: pt.dim[0] * s,
      h: pt.dim[1] * s,
      d: pt.dim[2] * s,
      rx: pt.rot[0],
      ry: yaw + pt.rot[1],
      rz: pt.rot[2],
      col: pt.col,
      em: pal.em,
    });
  }
}

function deterministicHash(seed) {
  let x = (seed | 0) ^ 0x9e3779b9;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

export function collectRenderScene(world, opts = {}) {
  const boxes = [];
  const particles = [];
  const hitboxes = [];
  const labels = [];
  const includeMeshes = opts.includeMeshes !== false;
  const includeBlocks = opts.includeBlocks !== false;
  const includeEntities = opts.includeEntities !== false;
  const includeParticles = opts.includeParticles !== false;
  const showHitboxes = !!opts.showHitboxes;
  const showLabels = opts.showLabels !== false;

  if (includeMeshes) {
    for (const m of world.meshes.values()) {
      const rx = -(m.rot?.[0] || 0);
      const ry = -(m.rot?.[1] || 0);
      const rz = -(m.rot?.[2] || 0);

      if (m.meshType === 'Box') {
        const w = Number(m.opts.width) || 1;
        const h = Number(m.opts.height) || 1;
        const d = Number(m.opts.depth) || 1;
        const off = Array.isArray(m.opts.meshOffset) ? m.opts.meshOffset : [0, 0, 0];
        const cx = m.pos[0] + (off[0] || 0);
        const cy = m.pos[1] + h / 2 + (off[1] || 0);
        const cz = m.pos[2] + (off[2] || 0);
        const col = Array.isArray(m.opts.diffuseColor)
          ? m.opts.diffuseColor
          : (m.opts.texture ? blockColorRgb(m.opts.texture) : [210, 214, 220]);
        const em = Array.isArray(m.opts.emissiveColor) ? m.opts.emissiveColor : [0, 0, 0];
        boxes.push({ cx, cy, cz, w, h, d, rx, ry, rz, col, em });
      } else if (m.meshType === 'BloxdBlock') {
        const s = m.opts.size;
        const [w, h, d] = Array.isArray(s) ? s : [Number(s) || 1, Number(s) || 1, Number(s) || 1];
        boxes.push({
          cx: m.pos[0], cy: m.pos[1] + h / 2, cz: m.pos[2],
          w, h, d, rx, ry, rz,
          col: blockColorRgb(m.opts.blockName || 'Stone'),
          em: [0, 0, 0],
        });
      } else if (m.meshType === 'Person') {
        pushHumanoidBoxes(boxes, m.pos, m.opts.size ?? 1, ry, m.opts.pose || 'standing');
        if (showLabels && m.name) labels.push({ pos: [m.pos[0], m.pos[1] + 2.1 * (Number(m.opts.size) || 1), m.pos[2]], text: m.name, col: [180, 240, 255] });
      } else if (m.meshType === 'Leaderboard') {
        boxes.push({ cx: m.pos[0], cy: m.pos[1] + 1.0, cz: m.pos[2], w: 2.2, h: 1.4, d: 0.12, rx, ry, rz, col: [28, 36, 52], em: [12, 18, 28] });
        if (showLabels) {
          const title = String(m.opts.title || m.name || 'LEADERBOARD').slice(0, 18);
          labels.push({ pos: [m.pos[0], m.pos[1] + 1.35, m.pos[2]], text: title, col: [255, 220, 110] });
        }
      } else if (m.meshType === 'ParticleEmitter' && includeParticles) {
        for (let k = 0; k < 10; k++) {
          const h1 = deterministicHash(world.tickCount * 31 + k * 7 + 1);
          const h2 = deterministicHash(world.tickCount * 31 + k * 7 + 2);
          const h3 = deterministicHash(world.tickCount * 31 + k * 7 + 3);
          particles.push({
            pos: [m.pos[0] + (h1 - 0.5) * 1.4, m.pos[1] + h2 * 1.8, m.pos[2] + (h3 - 0.5) * 1.4],
            size: 0.16,
            col: [120, 240, 255],
          });
        }
      }

      if (showHitboxes && m.doPhysics) {
        const pw = Number(m.physicsOptions?.width) || Number(m.opts.width) || 1;
        const ph = Number(m.physicsOptions?.height) || Number(m.opts.height) || 1;
        hitboxes.push({ cx: m.pos[0], cy: m.pos[1] + ph / 2, cz: m.pos[2], w: pw, h: ph, d: pw, col: [68, 240, 128] });
      }
    }
  }

  if (includeBlocks) {
    let added = 0;
    const maxBlocks = opts.maxBlocks ?? 800;
    for (const [k, bname] of world.blocks.entries()) {
      if (bname === 'Air' || added >= maxBlocks) continue;
      const [bx, by, bz] = k.split(',').map(Number);
      boxes.push({
        cx: bx + 0.5, cy: by + 0.5, cz: bz + 0.5,
        w: 1, h: 1, d: 1,
        rx: 0, ry: 0, rz: 0,
        col: blockColorRgb(bname),
        em: /Lava|Glow|Portal|Lamp|Torch|Neon|Crystal/i.test(bname) ? [90, 60, 25] : [0, 0, 0],
      });
      added++;
    }
  }

  if (includeEntities) {
    const pureMeshMode = world.meshes.size > 0 && world.blocks.size === 0 && world.mobs.size === 0 && world.vehicles.size === 0 && world.particlesPlayed.length === 0;
    for (const p of world.players.values()) {
      if (!opts.showPlayers && pureMeshMode) continue;
      const s = p.scale || 1;
      const pose = p.inVehicleId ? 'driving' : (p.crouching ? 'crouching' : (p.pose || 'standing'));
      pushHumanoidBoxes(boxes, p.pos, s, p.heading || 0, pose);
      if (showLabels && p.name) {
        labels.push({ pos: [p.pos[0], p.pos[1] + 2.08 * s, p.pos[2]], text: `${p.name} ${Math.round(p.health)}`, col: [140, 240, 255] });
      }
      if (showHitboxes) {
        const ps = p.physicsScale || s;
        hitboxes.push({ cx: p.pos[0], cy: p.pos[1] + 0.9 * ps, cz: p.pos[2], w: 0.6 * ps, h: 1.8 * ps, d: 0.6 * ps, col: [255, 224, 90] });
      }
    }
    for (const m of world.mobs.values()) {
      const s = m.scale || 1;
      const isZombie = /zombie|draugr|skeleton|knight/i.test(m.mobType || '');
      if (isZombie) {
        pushHumanoidBoxes(boxes, m.pos, s, m.heading || 0, 'zombie', {
          skin: [118, 168, 108], shirt: [76, 104, 128], pants: [54, 62, 74], shoes: [36, 36, 40], em: [12, 24, 14],
        });
      } else {
        boxes.push({ cx: m.pos[0], cy: m.pos[1] + 0.55 * s, cz: m.pos[2], w: 0.85 * s, h: 0.9 * s, d: 1.15 * s, rx: 0, ry: m.heading || 0, rz: 0, col: [218, 128, 76], em: [24, 12, 8] });
      }
      if (showLabels) {
        labels.push({ pos: [m.pos[0], m.pos[1] + (isZombie ? 2.05 : 1.3) * s, m.pos[2]], text: String(m.name || m.mobType).slice(0, 14), col: [255, 168, 120] });
      }
      if (showHitboxes) {
        hitboxes.push({ cx: m.pos[0], cy: m.pos[1] + 0.8 * s, cz: m.pos[2], w: 0.8 * s, h: 1.6 * s, d: 0.8 * s, col: [255, 110, 90] });
      }
    }
    for (const v of world.vehicles.values()) {
      const ry = v.rot?.[1] || 0;
      boxes.push({ cx: v.pos[0], cy: v.pos[1] + 0.55, cz: v.pos[2], w: 1.6, h: 0.65, d: 2.4, rx: 0, ry, rz: 0, col: [188, 72, 62], em: [28, 10, 10] });
      boxes.push({ cx: v.pos[0], cy: v.pos[1] + 1.02, cz: v.pos[2] - 0.1, w: 1.25, h: 0.38, d: 1.1, rx: 0, ry, rz: 0, col: [140, 210, 245], em: [20, 32, 40] });
      for (const [wx, wz] of [[-0.82, -0.78], [0.82, -0.78], [-0.82, 0.78], [0.82, 0.78]]) {
        boxes.push({ cx: v.pos[0] + wx, cy: v.pos[1] + 0.25, cz: v.pos[2] + wz, w: 0.26, h: 0.5, d: 0.5, rx: 0, ry, rz: 0, col: [36, 40, 48], em: [0, 0, 0] });
      }
      if (showLabels) labels.push({ pos: [v.pos[0], v.pos[1] + 1.5, v.pos[2]], text: String(v.vehicleType).slice(0, 14), col: [255, 220, 140] });
      if (showHitboxes) hitboxes.push({ cx: v.pos[0], cy: v.pos[1] + 0.65, cz: v.pos[2], w: 1.8, h: 1.3, d: 2.5, col: [100, 200, 255] });
    }
    for (const d of world.itemDrops.values()) {
      boxes.push({ cx: d.pos[0], cy: d.pos[1] + 0.28, cz: d.pos[2], w: 0.32, h: 0.32, d: 0.32, rx: 0.25, ry: (world.tickCount * 0.15) % 6.28, rz: 0.2, col: [255, 216, 72], em: [80, 62, 16] });
    }
    for (const th of world.throwables.values()) {
      const isFire = /fireball|tnt|bomb/i.test(th.name || '');
      particles.push({ pos: th.pos.slice(), size: isFire ? 0.34 : 0.22, col: isFire ? [255, 118, 40] : [230, 245, 255] });
    }
  }

  if (includeParticles && world.particlesPlayed.length) {
    const recent = world.particlesPlayed.slice(-30);
    for (let pi = 0; pi < recent.length; pi++) {
      const ev = recent[pi];
      const ageTicks = Math.max(0, world.tickCount - (ev.tick ?? world.tickCount));
      const o = ev.opts || {};
      const maxLifeTicks = Math.max(20, Math.round((Number(o.maxLifeTime) || 1.2) * 20));
      if (ageTicks > maxLifeTicks && opts.strictParticleAge) continue;
      const p1 = Array.isArray(o.pos1) ? o.pos1 : (Array.isArray(o.pos) ? o.pos : [0, 1, 0]);
      const p2 = Array.isArray(o.pos2) ? o.pos2 : p1;
      const d1 = Array.isArray(o.dir1) ? o.dir1 : [-0.5, 0.5, -0.5];
      const d2 = Array.isArray(o.dir2) ? o.dir2 : [0.5, 1.5, 0.5];
      const grad = Array.isArray(o.colorGradients) && o.colorGradients[0] ? o.colorGradients[0] : null;
      const cMin = grad?.minColor || [255, 210, 95, 1];
      const cMax = grad?.maxColor || cMin;
      const count = Math.min(28, Math.max(4, Number(o.manualEmitCount) || Number(o.emitRate) || 10));
      const tAge = ageTicks * 0.05;
      const grav = Array.isArray(o.gravity) ? o.gravity : [0, -2, 0];
      const sz = Math.max(0.08, Math.min(0.6, ((Number(o.minSize) || 0.2) + (Number(o.maxSize) || 0.3)) * 0.5));
      for (let k = 0; k < count; k++) {
        const s0 = pi * 97 + k * 13;
        const u = deterministicHash(s0 + 1), v = deterministicHash(s0 + 2), w = deterministicHash(s0 + 3);
        const du = deterministicHash(s0 + 4), dv = deterministicHash(s0 + 5), dw = deterministicHash(s0 + 6);
        const pwr = (Number(o.minEmitPower) || 1) + deterministicHash(s0 + 7) * ((Number(o.maxEmitPower) || 2) - (Number(o.minEmitPower) || 1));
        const px = p1[0] + (p2[0] - p1[0]) * u + (d1[0] + (d2[0] - d1[0]) * du) * pwr * tAge * 0.35 + 0.5 * grav[0] * tAge * tAge * 0.2;
        const py = p1[1] + (p2[1] - p1[1]) * v + (d1[1] + (d2[1] - d1[1]) * dv) * pwr * tAge * 0.35 + 0.5 * grav[1] * tAge * tAge * 0.2;
        const pz = p1[2] + (p2[2] - p1[2]) * w + (d1[2] + (d2[2] - d1[2]) * dw) * pwr * tAge * 0.35 + 0.5 * grav[2] * tAge * tAge * 0.2;
        const mix = deterministicHash(s0 + 8);
        particles.push({
          pos: [px, py, pz],
          size: sz,
          col: [
            Math.max(0, Math.min(255, Math.round(cMin[0] + (cMax[0] - cMin[0]) * mix))),
            Math.max(0, Math.min(255, Math.round(cMin[1] + (cMax[1] - cMin[1]) * mix))),
            Math.max(0, Math.min(255, Math.round(cMin[2] + (cMax[2] - cMin[2]) * mix))),
          ],
        });
      }
    }
  }

  return { boxes, particles, hitboxes, labels };
}

export function computeBounds(boxes, particles = []) {
  if (!boxes.length && !particles.length) {
    return { min: [-1, 0, -1], max: [1, 2, 1], center: [0, 1, 0], size: [2, 2, 2], count: 0 };
  }
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const b of boxes) {
    const hw = b.w / 2, hh = b.h / 2, hd = b.d / 2;
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const r = rotYXZ([sx * hw, sy * hh, sz * hd], b.rx, b.ry, b.rz);
          const px = b.cx + r[0], py = b.cy + r[1], pz = b.cz + r[2];
          if (px < minX) minX = px;
          if (px > maxX) maxX = px;
          if (py < minY) minY = py;
          if (py > maxY) maxY = py;
          if (pz < minZ) minZ = pz;
          if (pz > maxZ) maxZ = pz;
        }
      }
    }
  }
  for (const pt of particles) {
    const [px, py, pz] = pt.pos;
    if (px < minX) minX = px;
    if (px > maxX) maxX = px;
    if (py < minY) minY = py;
    if (py > maxY) maxY = py;
    if (pz < minZ) minZ = pz;
    if (pz > maxZ) maxZ = pz;
  }
  return {
    min: [round3(minX), round3(minY), round3(minZ)],
    max: [round3(maxX), round3(maxY), round3(maxZ)],
    center: [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2],
    size: [round3(maxX - minX), round3(maxY - minY), round3(maxZ - minZ)],
    count: boxes.length,
  };
}

const round3 = (n) => Math.round(n * 1000) / 1000;

function drawText(buf, W, H, x0, y0, text, rgb) {
  const up = String(text).toUpperCase();
  for (let ci = 0; ci < up.length; ci++) {
    const glyph = FONT_5X7[up[ci]] || FONT_5X7[' '];
    const gx = x0 + ci * 6;
    for (let row = 0; row < 7; row++) {
      const py = y0 + row;
      if (py < 0 || py >= H) continue;
      const bits = glyph[row];
      for (let col = 0; col < 5; col++) {
        if ((bits & (1 << (4 - col))) === 0) continue;
        const px = gx + col;
        if (px < 0 || px >= W) continue;
        const o = (py * W + px) * 3;
        buf[o] = rgb[0]; buf[o + 1] = rgb[1]; buf[o + 2] = rgb[2];
      }
    }
  }
}

function drawLine(buf, W, H, x0, y0, x1, y1, rgb) {
  let ix0 = Math.round(x0), iy0 = Math.round(y0);
  const ix1 = Math.round(x1), iy1 = Math.round(y1);
  const dx = Math.abs(ix1 - ix0), dy = Math.abs(iy1 - iy0);
  const sx = ix0 < ix1 ? 1 : -1, sy = iy0 < iy1 ? 1 : -1;
  let err = dx - dy;
  for (let steps = 0; steps < W + H + 4; steps++) {
    if (ix0 >= 0 && ix0 < W && iy0 >= 22 && iy0 < H) {
      const o = (iy0 * W + ix0) * 3;
      buf[o] = rgb[0]; buf[o + 1] = rgb[1]; buf[o + 2] = rgb[2];
    }
    if (ix0 === ix1 && iy0 === iy1) break;
    const e2 = err * 2;
    if (e2 > -dy) { err -= dy; ix0 += sx; }
    if (e2 < dx) { err += dx; iy0 += sy; }
  }
}

function fillTriZ(buf, zbuf, W, H, p0, p1, p2, rgb) {
  const minX = Math.max(0, Math.floor(Math.min(p0[0], p1[0], p2[0])));
  const maxX = Math.min(W - 1, Math.ceil(Math.max(p0[0], p1[0], p2[0])));
  const minY = Math.max(22, Math.floor(Math.min(p0[1], p1[1], p2[1])));
  const maxY = Math.min(H - 1, Math.ceil(Math.max(p0[1], p1[1], p2[1])));
  const denom = (p1[1] - p2[1]) * (p0[0] - p2[0]) + (p2[0] - p1[0]) * (p0[1] - p2[1]);
  if (Math.abs(denom) < 1e-6) return;
  const invD = 1 / denom;

  for (let y = minY; y <= maxY; y++) {
    const py = y + 0.5;
    for (let x = minX; x <= maxX; x++) {
      const px = x + 0.5;
      const w0 = ((p1[1] - p2[1]) * (px - p2[0]) + (p2[0] - p1[0]) * (py - p2[1])) * invD;
      const w1 = ((p2[1] - p0[1]) * (px - p2[0]) + (p0[0] - p2[0]) * (py - p2[1])) * invD;
      const w2 = 1 - w0 - w1;
      if (w0 < -1e-4 || w1 < -1e-4 || w2 < -1e-4) continue;
      const z = w0 * p0[2] + w1 * p1[2] + w2 * p2[2];
      const idx = y * W + x;
      if (z >= zbuf[idx]) {
        zbuf[idx] = z;
        const o = idx * 3;
        buf[o] = rgb[0]; buf[o + 1] = rgb[1]; buf[o + 2] = rgb[2];
      }
    }
  }
}

export function renderPanel(scene, bounds, { title, yawDeg, pitchDeg, width, height, zoom = 1 }) {
  const { boxes, particles = [], hitboxes = [], labels = [] } = Array.isArray(scene) ? { boxes: scene } : scene;
  const buf = new Uint8Array(width * height * 3);
  const zbuf = new Float32Array(width * height).fill(-1e9);

  for (let i = 0; i < width * height; i++) {
    buf[i * 3] = 22; buf[i * 3 + 1] = 30; buf[i * 3 + 2] = 44;
  }

  const [cx, cy, cz] = bounds.center;
  const maxSpan = Math.max(bounds.size[0], bounds.size[1], bounds.size[2], 1.5);
  const scale = (Math.min(width, height - 30) * 0.68 / maxSpan) * zoom;
  const yaw = (yawDeg * Math.PI) / 180;
  const pitch = (pitchDeg * Math.PI) / 180;
  const cY = Math.cos(yaw), sY = Math.sin(yaw);
  const cP = Math.cos(pitch), sP = Math.sin(pitch);

  const proj = (px, py, pz) => {
    const x = px - cx, y = py - cy, z = pz - cz;
    const x1 = x * cY - z * sY;
    const z1 = x * sY + z * cY;
    const y2 = y * cP - z1 * sP;
    const z2 = y * sP + z1 * cP;
    return [width * 0.5 + x1 * scale, 22 + (height - 22) * 0.52 - y2 * scale, z2];
  };

  // Floor grid at y = 0
  const gx0 = Math.round(cx), gz0 = Math.round(cz);
  const rad = Math.min(8, Math.max(3, Math.ceil(maxSpan * 0.65)));
  const gridCol = [44, 60, 80];
  for (let g = -rad; g <= rad; g++) {
    const a = proj(gx0 + g, 0, gz0 - rad), b = proj(gx0 + g, 0, gz0 + rad);
    drawLine(buf, width, height, a[0], a[1], b[0], b[1], gridCol);
    const c = proj(gx0 - rad, 0, gz0 + g), d = proj(gx0 + rad, 0, gz0 + g);
    drawLine(buf, width, height, c[0], c[1], d[0], d[1], gridCol);
  }

  const lx = 0.36, ly = 0.74, lz = 0.57;

  // Solid boxes with per-pixel Z-buffer
  for (const b of boxes) {
    const hw = b.w / 2, hh = b.h / 2, hd = b.d / 2;
    const wPts = [];
    const sPts = [];
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const r = rotYXZ([sx * hw, sy * hh, sz * hd], b.rx, b.ry, b.rz);
          const wx = b.cx + r[0], wy = b.cy + r[1], wz = b.cz + r[2];
          wPts.push([wx, wy, wz]);
          sPts.push(proj(wx, wy, wz));
        }
      }
    }
    for (const fc of FACES) {
      const p0 = wPts[fc[0]], p1 = wPts[fc[1]], p2 = wPts[fc[2]];
      const s0 = sPts[fc[0]], s1 = sPts[fc[1]], s2 = sPts[fc[2]], s3 = sPts[fc[3]];
      const cross2d = (s1[0] - s0[0]) * (s2[1] - s0[1]) - (s1[1] - s0[1]) * (s2[0] - s0[0]);
      if (cross2d > 0) continue;

      const ax = p1[0] - p0[0], ay = p1[1] - p0[1], az = p1[2] - p0[2];
      const bx = p2[0] - p0[0], by = p2[1] - p0[1], bz = p2[2] - p0[2];
      let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
      const nl = Math.hypot(nx, ny, nz) || 1;
      nx /= nl; ny /= nl; nz /= nl;
      const diff = Math.max(0, nx * lx + ny * ly + nz * lz);
      const shade = 0.42 + 0.36 * diff;
      const rgb = [
        Math.max(0, Math.min(255, Math.round(b.col[0] * shade + (b.em?.[0] || 0) * 0.62))),
        Math.max(0, Math.min(255, Math.round(b.col[1] * shade + (b.em?.[1] || 0) * 0.62))),
        Math.max(0, Math.min(255, Math.round(b.col[2] * shade + (b.em?.[2] || 0) * 0.62))),
      ];
      fillTriZ(buf, zbuf, width, height, s0, s1, s2, rgb);
      fillTriZ(buf, zbuf, width, height, s0, s2, s3, rgb);
    }
  }

  // Glowing particle quads (Z-tested additive/bright sprites)
  for (const pt of particles) {
    const sp = proj(pt.pos[0], pt.pos[1], pt.pos[2]);
    const rPx = Math.max(2, Math.min(10, Math.round(pt.size * scale * 0.45)));
    const x0 = Math.max(0, Math.floor(sp[0] - rPx));
    const x1 = Math.min(width - 1, Math.ceil(sp[0] + rPx));
    const y0 = Math.max(22, Math.floor(sp[1] - rPx));
    const y1 = Math.min(height - 1, Math.ceil(sp[1] + rPx));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const idx = y * width + x;
        if (sp[2] + 0.25 < zbuf[idx]) continue;
        const o = idx * 3;
        buf[o] = Math.min(255, Math.round(buf[o] * 0.3 + pt.col[0] * 0.85));
        buf[o + 1] = Math.min(255, Math.round(buf[o + 1] * 0.3 + pt.col[1] * 0.85));
        buf[o + 2] = Math.min(255, Math.round(buf[o + 2] * 0.3 + pt.col[2] * 0.85));
      }
    }
  }

  // Optional wireframe physics hitbox overlay
  for (const hb of hitboxes) {
    const hw = hb.w / 2, hh = hb.h / 2, hd = hb.d / 2;
    const pts = [];
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        for (const sz of [-1, 1]) {
          pts.push(proj(hb.cx + sx * hw, hb.cy + sy * hh, hb.cz + sz * hd));
        }
      }
    }
    for (const [a, b] of EDGES) {
      drawLine(buf, width, height, pts[a][0], pts[a][1], pts[b][0], pts[b][1], hb.col);
    }
  }

  // Floating name tags & Leaderboard headers
  for (const lb of labels) {
    const sp = proj(lb.pos[0], lb.pos[1], lb.pos[2]);
    const tw = lb.text.length * 6;
    const tx = Math.max(2, Math.min(width - tw - 2, Math.round(sp[0] - tw / 2)));
    const ty = Math.max(24, Math.min(height - 10, Math.round(sp[1] - 4)));
    for (let y = ty - 1; y <= ty + 7; y++) {
      if (y < 22 || y >= height) continue;
      for (let x = tx - 2; x <= tx + tw + 1; x++) {
        if (x < 0 || x >= width) continue;
        const o = (y * width + x) * 3;
        buf[o] = Math.round(buf[o] * 0.35);
        buf[o + 1] = Math.round(buf[o + 1] * 0.35);
        buf[o + 2] = Math.round(buf[o + 2] * 0.35);
      }
    }
    drawText(buf, width, height, tx, ty, lb.text, lb.col || [230, 245, 255]);
  }

  // Header bar + label
  for (let y = 0; y < 22; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 3;
      buf[o] = 12; buf[o + 1] = 18; buf[o + 2] = 28;
    }
  }
  drawText(buf, width, height, 8, 7, title, [132, 232, 224]);
  return buf;
}

// Pure-JS CRC32 + PNG encoder (RGB, 8-bit, zlib deflateSync)
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function pngChunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

export function encodeRgbPng(rgbBuf, width, height) {
  const stride = width * 3;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    Buffer.from(rgbBuf.buffer, rgbBuf.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const idat = zlib.deflateSync(raw, { level: 6 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Render a multi-angle PNG preview strip of the simulated Bloxd world. */
export function renderWorldPng(world, opts = {}) {
  const panelW = Math.max(120, Math.min(640, opts.panelWidth ?? 260));
  const panelH = Math.max(120, Math.min(640, opts.panelHeight ?? 320));
  const zoom = opts.zoom ?? 1;
  const scene = collectRenderScene(world, opts);
  const bounds = computeBounds(scene.boxes, scene.particles);

  const views = Array.isArray(opts.views) && opts.views.length
    ? opts.views
    : [
        { title: 'FRONT (+Z)', yawDeg: 0, pitchDeg: 6 },
        { title: '3/4 VIEW', yawDeg: -32, pitchDeg: 14 },
        { title: 'SIDE (+X)', yawDeg: -90, pitchDeg: 6 },
        { title: 'BACK (-Z)', yawDeg: 180, pitchDeg: 6 },
      ];

  const totalW = panelW * views.length;
  const strip = new Uint8Array(totalW * panelH * 3);
  views.forEach((v, vi) => {
    const pBuf = renderPanel(scene, bounds, {
      title: v.title || `VIEW ${vi + 1}`,
      yawDeg: v.yawDeg ?? v.yaw ?? 0,
      pitchDeg: v.pitchDeg ?? v.pitch ?? 8,
      width: panelW,
      height: panelH,
      zoom: v.zoom ?? zoom,
    });
    for (let y = 0; y < panelH; y++) {
      const srcOff = y * panelW * 3;
      const dstOff = (y * totalW + vi * panelW) * 3;
      strip.set(pBuf.subarray(srcOff, srcOff + panelW * 3), dstOff);
    }
    if (vi > 0) {
      for (let y = 0; y < panelH; y++) {
        const o = (y * totalW + vi * panelW) * 3;
        strip[o] = 10; strip[o + 1] = 14; strip[o + 2] = 22;
      }
    }
  });

  const png = encodeRgbPng(strip, totalW, panelH);
  return {
    png,
    width: totalW,
    height: panelH,
    bounds,
    renderedBoxes: scene.boxes.length,
    renderedParticles: scene.particles.length,
    renderedHitboxes: scene.hitboxes.length,
    renderedLabels: scene.labels.length,
    views: views.length,
  };
}

/**
 * Capture an animated GIF89a and/or multi-frame PNG contact sheet by stepping `tick(ms)`
 * and/or rotating the camera as a 360-degree turntable! Zero native dependencies.
 */
export function renderAnimationFrames(world, opts = {}) {
  const frameCount = Math.max(2, Math.min(24, Math.floor(opts.frames ?? 8)));
  const ticksPerFrame = Math.max(0, Math.min(200, Math.floor(opts.ticksPerFrame ?? 0)));
  const stepMs = opts.stepMs ?? world.tickMs ?? 50;
  const turntable = opts.turntable !== undefined ? !!opts.turntable : (ticksPerFrame === 0);
  const startYaw = opts.yawDeg ?? -25;
  const pitchDeg = opts.pitchDeg ?? 14;
  const frameW = Math.max(100, Math.min(400, Math.floor(opts.frameWidth ?? 180)));
  const frameH = Math.max(100, Math.min(400, Math.floor(opts.frameHeight ?? 200)));
  const zoom = opts.zoom ?? 1;
  const delayMs = Math.max(40, Math.min(2000, Math.floor(opts.delayMs ?? (ticksPerFrame > 0 ? Math.max(80, ticksPerFrame * stepMs) : 140))));
  const format = opts.format || 'both'; // 'sheet' | 'gif' | 'both'

  // Lock camera bounds to initial scene (or expand smoothly) so turntable doesn't wobble
  const capturedScenes = [];
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

  for (let fi = 0; fi < frameCount; fi++) {
    if (fi > 0 && ticksPerFrame > 0) {
      for (let t = 0; t < ticksPerFrame; t++) world.stepTick(stepMs);
    }
    const sc = collectRenderScene(world, opts);
    const b = computeBounds(sc.boxes, sc.particles);
    if (b.count > 0 || sc.particles.length > 0) {
      minX = Math.min(minX, b.min[0]); minY = Math.min(minY, b.min[1]); minZ = Math.min(minZ, b.min[2]);
      maxX = Math.max(maxX, b.max[0]); maxY = Math.max(maxY, b.max[1]); maxZ = Math.max(maxZ, b.max[2]);
    }
    capturedScenes.push({
      scene: sc,
      tick: world.tickCount,
      elapsedMs: world.elapsedMs,
      yawDeg: turntable ? startYaw - (fi * 360) / frameCount : startYaw,
    });
  }

  const sharedBounds = Number.isFinite(minX)
    ? {
        min: [round3(minX), round3(minY), round3(minZ)],
        max: [round3(maxX), round3(maxY), round3(maxZ)],
        center: [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2],
        size: [round3(maxX - minX), round3(maxY - minY), round3(maxZ - minZ)],
        count: capturedScenes[0]?.scene.boxes.length || 0,
      }
    : computeBounds([]);

  const rgbFrames = capturedScenes.map((c, fi) => {
    const label = ticksPerFrame > 0
      ? `F${fi + 1} T=${c.tick}`
      : `F${fi + 1} ${Math.round(((fi * 360) / frameCount))}D`;
    return renderPanel(c.scene, sharedBounds, {
      title: label,
      yawDeg: c.yawDeg,
      pitchDeg,
      width: frameW,
      height: frameH,
      zoom,
    });
  });

  let sheetPng = null;
  let sheetCols = 0, sheetRows = 0, sheetWidth = 0, sheetHeight = 0;
  if (format === 'sheet' || format === 'both') {
    sheetCols = Math.min(4, frameCount);
    sheetRows = Math.ceil(frameCount / sheetCols);
    sheetWidth = sheetCols * frameW;
    sheetHeight = sheetRows * frameH;
    const sheet = new Uint8Array(sheetWidth * sheetHeight * 3);
    for (let i = 0; i < sheetWidth * sheetHeight; i++) {
      sheet[i * 3] = 12; sheet[i * 3 + 1] = 18; sheet[i * 3 + 2] = 28;
    }
    rgbFrames.forEach((fr, fi) => {
      const col = fi % sheetCols;
      const row = Math.floor(fi / sheetCols);
      for (let y = 0; y < frameH; y++) {
        const src = y * frameW * 3;
        const dst = ((row * frameH + y) * sheetWidth + col * frameW) * 3;
        sheet.set(fr.subarray(src, src + frameW * 3), dst);
      }
    });
    sheetPng = encodeRgbPng(sheet, sheetWidth, sheetHeight);
  }

  let gif = null;
  if (format === 'gif' || format === 'both') {
    gif = encodeAnimatedGif(rgbFrames, frameW, frameH, { delayMs, loopCount: 0 });
  }

  return {
    frames: frameCount,
    ticksStepped: (frameCount - 1) * ticksPerFrame,
    turntable,
    frameWidth: frameW,
    frameHeight: frameH,
    delayMs,
    bounds: sharedBounds,
    sheetPng,
    sheetCols,
    sheetRows,
    sheetWidth,
    sheetHeight,
    gif,
  };
}
