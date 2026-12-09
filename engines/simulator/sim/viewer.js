// Clean-room Interactive Offline 3D Orbit Viewer HTML generator (MIT License).
// Produces ONE self-contained .html file (zero CDN/network dependencies, works in sandboxed iframes!)
// with Canvas 2D painter's-algorithm Z-sorted 3D projection, drag-to-orbit, scroll-zoom, shift-pan,
// tick/animation frame scrubber, wireframe hitbox toggle, label toggle, auto-spin, lighting modes,
// and click-a-part mesh inspector showing verified Bloxd pos/rot/size/diffuseColor/emissiveColor!
import { collectRenderScene, computeBounds } from './renderer.js';

function packBox(b, idMap) {
  return {
    id: b.entityId || null,
    cx: Number(b.cx.toFixed(4)),
    cy: Number(b.cy.toFixed(4)),
    cz: Number(b.cz.toFixed(4)),
    w: Number(b.w.toFixed(4)),
    h: Number(b.h.toFixed(4)),
    d: Number(b.d.toFixed(4)),
    rx: Number((b.rx || 0).toFixed(4)),
    ry: Number((b.ry || 0).toFixed(4)),
    rz: Number((b.rz || 0).toFixed(4)),
    c: b.col || [180, 190, 205],
    e: b.em || [0, 0, 0],
    meta: b.meta || (b.entityId ? idMap.get(b.entityId) : null) || null,
  };
}

function captureFrame(world, opts) {
  const idMap = new Map();
  for (const [id, m] of world.meshes.entries()) {
    idMap.set(id, {
      id,
      kind: 'Mesh',
      meshType: m.meshType,
      name: m.name || '',
      setPos: m.pos.map((n) => Number(n.toFixed(4))),
      setRot: m.rot.map((n) => Number(n.toFixed(4))),
      setRotDeg: m.rot.map((n) => Number(((n * 180) / Math.PI).toFixed(1))),
      size: [m.opts?.width ?? 1, m.opts?.height ?? 1, m.opts?.depth ?? 1].map((n) => Number(n.toFixed(4))),
      diffuseColor: m.opts?.diffuseColor || null,
      emissiveColor: m.opts?.emissiveColor || null,
      blockName: m.opts?.blockName || null,
      pose: m.opts?.pose || null,
      doPhysics: !!m.doPhysics,
    });
  }

  const sc = collectRenderScene(world, {
    includeMeshes: opts.includeMeshes !== false,
    includeBlocks: opts.includeBlocks !== false,
    includeEntities: opts.includeEntities !== false,
    includeParticles: opts.includeParticles !== false,
    showPlayers: !!opts.showPlayers,
    showHitboxes: true, // always capture so user can toggle interactively!
    showLabels: true,
  });

  // Attach metadata to boxes by matching mesh positions/sizes if entityId isn't stamped
  const meshArr = [...world.meshes.values()];
  const boxes = sc.boxes.map((b) => {
    let meta = null;
    if (!b.entityId) {
      for (const m of meshArr) {
        if (m.meshType === 'Box' || m.meshType === 'BloxdBlock') {
          const mh = m.opts?.height ?? 1;
          if (
            Math.abs(b.cx - m.pos[0]) < 1e-3 &&
            Math.abs(b.cy - (m.pos[1] + mh / 2)) < 1e-3 &&
            Math.abs(b.cz - m.pos[2]) < 1e-3 &&
            Math.abs(b.w - (m.opts?.width ?? 1)) < 1e-3
          ) {
            meta = idMap.get(m.id);
            break;
          }
        }
      }
    }
    return packBox({ ...b, meta }, idMap);
  });

  const particles = (sc.particles || []).map((p) => {
    const px = p.pos ? p.pos[0] : (p.x ?? 0);
    const py = p.pos ? p.pos[1] : (p.y ?? 0);
    const pz = p.pos ? p.pos[2] : (p.z ?? 0);
    return {
      x: Number(px.toFixed(3)),
      y: Number(py.toFixed(3)),
      z: Number(pz.toFixed(3)),
      r: Number((p.size ?? 0.14).toFixed(3)),
      c: p.col || [255, 220, 90],
    };
  });

  const hitboxes = (sc.hitboxes || []).map((hb) => ({
    cx: Number((hb.cx ?? 0).toFixed(3)),
    cy: Number((hb.cy ?? 0).toFixed(3)),
    cz: Number((hb.cz ?? 0).toFixed(3)),
    w: Number((hb.w ?? 1).toFixed(3)),
    h: Number((hb.h ?? 1).toFixed(3)),
    d: Number((hb.d ?? 1).toFixed(3)),
    c: hb.col || [56, 236, 244],
  }));

  const labels = (sc.labels || []).map((lb) => {
    const lx = lb.pos ? lb.pos[0] : (lb.x ?? 0);
    const ly = lb.pos ? lb.pos[1] : (lb.y ?? 0);
    const lz = lb.pos ? lb.pos[2] : (lb.z ?? 0);
    return {
      x: Number(lx.toFixed(3)),
      y: Number(ly.toFixed(3)),
      z: Number(lz.toFixed(3)),
      t: String(lb.text || '').slice(0, 64),
      c: lb.col || [240, 248, 255],
    };
  });

  const bounds = computeBounds(sc.boxes, sc.particles);
  return {
    tick: world.tickCount,
    elapsedMs: world.elapsedMs,
    boxes,
    particles,
    hitboxes,
    labels,
    bounds,
  };
}

/**
 * Build a completely self-contained offline HTML 3D orbit viewer for a simulated Bloxd world.
 * Captures 1 static frame by default, or `frames` tick-stepped animation frames when `ticksPerFrame > 0`.
 */
export function buildOrbitViewerHtml(world, opts = {}) {
  const title = String(opts.title || `Bloxd 3D Viewer — ${world.name}`).slice(0, 100);
  const frameCount = Math.max(1, Math.min(60, Math.floor(opts.frames ?? 1)));
  const ticksPerFrame = Math.max(0, Math.min(200, Math.floor(opts.ticksPerFrame ?? 0)));
  const stepMs = opts.stepMs ?? world.tickMs ?? 50;
  const restoreAfter = opts.restoreAfter !== false;
  const snap = (frameCount > 1 && ticksPerFrame > 0 && restoreAfter) ? world.exportSnapshot('viewer-temp') : null;

  const frames = [];
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

  for (let i = 0; i < frameCount; i++) {
    if (i > 0 && ticksPerFrame > 0) {
      for (let t = 0; t < ticksPerFrame; t++) world.stepTick(stepMs);
    }
    const f = captureFrame(world, opts);
    if (f.bounds.count > 0 || f.particles.length > 0) {
      minX = Math.min(minX, f.bounds.min[0]);
      minY = Math.min(minY, f.bounds.min[1]);
      minZ = Math.min(minZ, f.bounds.min[2]);
      maxX = Math.max(maxX, f.bounds.max[0]);
      maxY = Math.max(maxY, f.bounds.max[1]);
      maxZ = Math.max(maxZ, f.bounds.max[2]);
    }
    frames.push(f);
  }

  if (snap) world.importSnapshot(snap);

  if (!Number.isFinite(minX)) {
    minX = -2; minY = 0; minZ = -2; maxX = 2; maxY = 2; maxZ = 2;
  }
  const globalBounds = {
    min: [Number(minX.toFixed(3)), Number(minY.toFixed(3)), Number(minZ.toFixed(3))],
    max: [Number(maxX.toFixed(3)), Number(maxY.toFixed(3)), Number(maxZ.toFixed(3))],
    center: [
      Number(((minX + maxX) / 2).toFixed(3)),
      Number(((minY + maxY) / 2).toFixed(3)),
      Number(((minZ + maxZ) / 2).toFixed(3)),
    ],
    radius: Number((Math.max(1, Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) * 0.5)).toFixed(3)),
  };

  const payload = {
    title,
    worldName: world.name,
    fps: Math.max(2, Math.min(30, Math.round(1000 / Math.max(40, (ticksPerFrame || 2) * stepMs)))),
    initialYaw: opts.yawDeg ?? -32,
    initialPitch: opts.pitchDeg ?? 18,
    showHitboxes: !!opts.showHitboxes,
    showLabels: opts.showLabels !== false,
    autoSpin: !!opts.autoSpin,
    meshVisibility: world.meshes.size ? world.getMeshVisibilityReport() : null,
    globalBounds,
    frames: frames.map(({ bounds: _b, ...rest }) => rest),
  };

  // Safe JSON embedding (escape </script> and line separators)
  const safeJson = JSON.stringify(payload)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');

  const safeTitle = title.replace(/[<>&"]/g, (ch) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[ch]));

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${safeTitle}</title>
<style>
  :root { --bg:#0d121d; --panel:#141c2c; --border:#24314a; --fg:#e5eefc; --muted:#8fa4c6; --accent:#38ecf4; --accent2:#f59e0b; }
  * { box-sizing:border-box; margin:0; padding:0; }
  html,body { height:100%; background:var(--bg); color:var(--fg); font:13px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif; overflow:hidden; user-select:none; }
  #app { display:grid; grid-template-columns:1fr 290px; grid-template-rows:46px 1fr 48px; height:100%; }
  #app.collapsed { grid-template-columns:1fr 0px; }
  header { grid-column:1/-1; display:flex; align-items:center; gap:10px; padding:0 14px; background:var(--panel); border-bottom:1px solid var(--border); }
  header h1 { font-size:14px; font-weight:700; letter-spacing:.2px; color:#fff; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .pill { font-size:11px; padding:2px 8px; border-radius:999px; background:#1d2a42; border:1px solid var(--border); color:var(--accent); white-space:nowrap; }
  .spacer { flex:1; }
  button, select { background:#1c273d; color:var(--fg); border:1px solid var(--border); border-radius:6px; padding:5px 9px; font-size:12px; cursor:pointer; }
  button:hover { background:#253452; border-color:#3a5078; }
  button.active { background:#133d4b; border-color:var(--accent); color:var(--accent); }
  #viewport { position:relative; overflow:hidden; background:radial-gradient(circle at 50% 25%, #1a2438 0%, #0b1019 100%); }
  canvas { display:block; width:100%; height:100%; cursor:grab; }
  canvas.dragging { cursor:grabbing; }
  #hud-hint { position:absolute; left:12px; bottom:10px; font-size:11px; color:var(--muted); background:rgba(11,16,25,.72); padding:4px 8px; border-radius:6px; border:1px solid rgba(56,236,244,.15); pointer-events:none; }
  #cam-preset { position:absolute; left:12px; top:10px; display:flex; gap:5px; flex-wrap:wrap; }
  #cam-preset button { padding:3px 7px; font-size:11px; background:rgba(20,28,44,.82); }
  aside { background:var(--panel); border-left:1px solid var(--border); padding:12px; overflow-y:auto; font-size:12px; }
  aside h2 { font-size:11px; text-transform:uppercase; letter-spacing:.8px; color:var(--muted); margin:12px 0 6px; }
  aside h2:first-child { margin-top:0; }
  .kv { display:grid; grid-template-columns:92px 1fr; gap:4px 8px; font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:11px; }
  .kv .k { color:var(--muted); }
  .kv .v { color:#f0f6ff; word-break:break-all; }
  .swatch { display:inline-block; width:11px; height:11px; border-radius:3px; border:1px solid #fff4; vertical-align:-2px; margin-right:5px; }
  .card { background:#0f1624; border:1px solid var(--border); border-radius:8px; padding:10px; }
  footer { grid-column:1/-1; display:flex; align-items:center; gap:10px; padding:0 14px; background:var(--panel); border-top:1px solid var(--border); }
  input[type="range"] { flex:1; accent-color:var(--accent); }
  .mono { font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:11px; color:var(--muted); }
  @media (max-width:760px) { #app { grid-template-columns:1fr; } aside { display:none; } }
</style>
</head>
<body>
<div id="app">
  <header>
    <h1>${safeTitle}</h1>
    <span class="pill" id="stat-pill">0 boxes</span>
    <span class="pill" id="cap-pill" style="display:none"></span>
    <div class="spacer"></div>
    <button id="btn-spin">Auto-Spin</button>
    <button id="btn-grid" class="active">Grid</button>
    <button id="btn-hitbox">Hitboxes</button>
    <button id="btn-labels" class="active">Labels</button>
    <button id="btn-edges">Edges</button>
    <button id="btn-proj" title="Toggle perspective / orthographic">Persp</button>
    <select id="sel-theme" title="Backdrop">
      <option value="night">Night Studio</option>
      <option value="day">Bloxd Day</option>
      <option value="void">Pure Dark</option>
    </select>
    <button id="btn-reset">Reset</button>
  </header>
  <div id="viewport">
    <canvas id="c"></canvas>
    <div id="cam-preset">
      <button data-yaw="0" data-pitch="6">Front</button>
      <button data-yaw="-32" data-pitch="18">3/4</button>
      <button data-yaw="-90" data-pitch="6">Side</button>
      <button data-yaw="180" data-pitch="6">Back</button>
      <button data-yaw="-35" data-pitch="68">Top</button>
    </div>
    <div id="hud-hint">Drag: Orbit &middot; Shift+Drag / Right-Drag: Pan &middot; Wheel: Zoom &middot; Click part: Inspect</div>
  </div>
  <aside>
    <h2>Scene Summary</h2>
    <div class="card kv" id="scene-info"></div>
    <h2>Selected Part</h2>
    <div class="card" id="part-info"><span style="color:var(--muted)">Click any Box / mesh part in the 3D viewport to inspect its exact Bloxd.io <code>setPosition</code> (bottom-center <code>y - h/2</code>), negated <code>YXZ</code> rotation, size, and colors.</span></div>
    <h2>Part List (<span id="part-count">0</span>)</h2>
    <div class="card" id="part-list" style="max-height:240px;overflow-y:auto;padding:4px"></div>
  </aside>
  <footer>
    <button id="btn-play">&#9654; Play</button>
    <input id="scrubber" type="range" min="0" max="0" value="0" />
    <span class="mono" id="frame-label">Frame 1/1 &middot; tick 0</span>
    <span class="mono" id="cam-label">yaw -32&deg; pitch 18&deg;</span>
  </footer>
</div>
<script>
const DATA = ${safeJson};
const canvas = document.getElementById('c');
const ctx = canvas.getContext('2d');
const state = {
  yaw: DATA.initialYaw,
  pitch: DATA.initialPitch,
  zoom: 1.0,
  panX: 0,
  panY: 0,
  persp: true,
  grid: true,
  hitbox: !!DATA.showHitboxes,
  labels: DATA.showLabels !== false,
  edges: false,
  autoSpin: !!DATA.autoSpin,
  theme: 'night',
  frameIdx: 0,
  playing: DATA.frames.length > 1,
  selectedIdx: -1,
  lastTickTs: 0,
};

const FACES = [
  { idx:[0,1,2,3], n:[0,0,-1] },
  { idx:[5,4,7,6], n:[0,0,1] },
  { idx:[4,0,3,7], n:[-1,0,0] },
  { idx:[1,5,6,2], n:[1,0,0] },
  { idx:[3,2,6,7], n:[0,1,0] },
  { idx:[4,5,1,0], n:[0,-1,0] },
];
const EDGES = [[0,1],[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4],[0,4],[1,5],[2,6],[3,7]];
const LIGHT = (() => { const v=[0.42,0.78,0.46]; const l=Math.hypot(...v); return v.map(x=>x/l); })();
let lastPolys = [];

function rotYXZ(x,y,z,rx,ry,rz){
  const cz=Math.cos(rz), sz=Math.sin(rz);
  const cx=Math.cos(rx), sx=Math.sin(rx);
  const cy=Math.cos(ry), sy=Math.sin(ry);
  const x1=x*cz-y*sz, y1=x*sz+y*cz, z1=z;
  const y2=y1*cx-z1*sx, z2=y1*sx+z1*cx;
  return [x1*cy+z2*sy, y2, -x1*sy+z2*cy];
}

function makeCam(W,H){
  const g = DATA.globalBounds;
  const yr = state.yaw * Math.PI / 180;
  const pr = state.pitch * Math.PI / 180;
  const cy=Math.cos(yr), sy=Math.sin(yr), cp=Math.cos(pr), sp=Math.sin(pr);
  const dist = Math.max(3, g.radius * 3.1);
  const scale = Math.min(W, H) * 0.42 * state.zoom / Math.max(0.8, g.radius);
  return {
    project(wx,wy,wz){
      const dx=wx-g.center[0], dy=wy-g.center[1], dz=wz-g.center[2];
      const rx = dx*cy - dz*sy;
      const rz = dx*sy + dz*cy;
      const ry = dy*cp - rz*sp;
      const cz = dy*sp + rz*cp;
      const depth = dist - cz;
      const f = state.persp ? (dist / Math.max(0.25, depth)) : 1;
      return [W*0.5 + state.panX + rx*scale*f, H*0.52 + state.panY - ry*scale*f, depth, f];
    }
  };
}

function boxVerts(b){
  const hw=b.w/2, hh=b.h/2, hd=b.d/2;
  const raw=[[-hw,-hh,-hd],[hw,-hh,-hd],[hw,hh,-hd],[-hw,hh,-hd],[-hw,-hh,hd],[hw,-hh,hd],[hw,hh,hd],[-hw,hh,hd]];
  const hasRot = b.rx||b.ry||b.rz;
  return raw.map(([x,y,z])=>{
    const r = hasRot ? rotYXZ(x,y,z,b.rx,b.ry,b.rz) : [x,y,z];
    return [b.cx+r[0], b.cy+r[1], b.cz+r[2]];
  });
}

function shade(col, em, n, sel){
  const dot = Math.max(0, n[0]*LIGHT[0] + n[1]*LIGHT[1] + n[2]*LIGHT[2]);
  const amb = 0.46 + 0.54 * dot;
  let r = Math.min(255, Math.round(col[0]*amb + (em[0]||0)*0.75));
  let g = Math.min(255, Math.round(col[1]*amb + (em[1]||0)*0.75));
  let b = Math.min(255, Math.round(col[2]*amb + (em[2]||0)*0.75));
  if (sel) { r=Math.min(255,r+48); g=Math.min(255,g+72); b=Math.min(255,b+85); }
  return 'rgb('+r+','+g+','+b+')';
}

function draw(){
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  const W = Math.max(100, Math.round(rect.width)), H = Math.max(100, Math.round(rect.height));
  if (canvas.width !== W*dpr || canvas.height !== H*dpr){ canvas.width=W*dpr; canvas.height=H*dpr; }
  ctx.setTransform(dpr,0,0,dpr,0,0);

  if (state.theme === 'day'){
    const gr = ctx.createLinearGradient(0,0,0,H);
    gr.addColorStop(0,'#6cb4ee'); gr.addColorStop(0.65,'#c7e4fb'); gr.addColorStop(1,'#88b577');
    ctx.fillStyle = gr; ctx.fillRect(0,0,W,H);
  } else if (state.theme === 'void'){
    ctx.fillStyle = '#07090e'; ctx.fillRect(0,0,W,H);
  } else {
    ctx.clearRect(0,0,W,H);
  }

  const cam = makeCam(W,H);
  const f = DATA.frames[state.frameIdx] || DATA.frames[0];
  const g = DATA.globalBounds;

  // Floor grid at y=0
  if (state.grid){
    const span = Math.max(4, Math.ceil(g.radius * 1.4));
    const gx0 = Math.floor(g.center[0] - span), gx1 = Math.ceil(g.center[0] + span);
    const gz0 = Math.floor(g.center[2] - span), gz1 = Math.ceil(g.center[2] + span);
    const step = span > 20 ? 4 : span > 10 ? 2 : 1;
    ctx.lineWidth = 1;
    ctx.strokeStyle = state.theme === 'day' ? 'rgba(20,40,60,0.18)' : 'rgba(92,132,186,0.22)';
    ctx.beginPath();
    for (let x=gx0; x<=gx1; x+=step){
      const a=cam.project(x,0,gz0), b=cam.project(x,0,gz1);
      ctx.moveTo(a[0],a[1]); ctx.lineTo(b[0],b[1]);
    }
    for (let z=gz0; z<=gz1; z+=step){
      const a=cam.project(gx0,0,z), b=cam.project(gx1,0,z);
      ctx.moveTo(a[0],a[1]); ctx.lineTo(b[0],b[1]);
    }
    ctx.stroke();
    // Origin XYZ gizmo
    const o = cam.project(0,0.01,0);
    for (const [end,col] of [[[1.5,0.01,0],'#ff5e6c'],[[0,1.5,0],'#4ade80'],[[0,0.01,1.5],'#38bdf8']]){
      const p=cam.project(...end);
      ctx.strokeStyle=col; ctx.lineWidth=2; ctx.beginPath(); ctx.moveTo(o[0],o[1]); ctx.lineTo(p[0],p[1]); ctx.stroke();
    }
  }

  const drawItems = [];
  f.boxes.forEach((b, bi) => {
    const verts = boxVerts(b);
    const proj = verts.map(v => cam.project(v[0],v[1],v[2]));
    const sel = bi === state.selectedIdx;
    for (const face of FACES){
      const p0=proj[face.idx[0]], p1=proj[face.idx[1]], p2=proj[face.idx[2]], p3=proj[face.idx[3]];
      if (p0[2]<=0.2 || p1[2]<=0.2 || p2[2]<=0.2 || p3[2]<=0.2) continue;
      // Screen-space backface cull
      const cross = (p1[0]-p0[0])*(p2[1]-p0[1]) - (p1[1]-p0[1])*(p2[0]-p0[0]);
      if (cross >= 0) continue;
      const rn = (b.rx||b.ry||b.rz) ? rotYXZ(face.n[0],face.n[1],face.n[2],b.rx,b.ry,b.rz) : face.n;
      const avgZ = (p0[2]+p1[2]+p2[2]+p3[2])*0.25;
      drawItems.push({ kind:'face', z:avgZ, pts:[p0,p1,p2,p3], fill:shade(b.c,b.e,rn,sel), sel, bi });
    }
  });

  for (const pt of f.particles){
    const p = cam.project(pt.x,pt.y,pt.z);
    if (p[2] > 0.2) drawItems.push({ kind:'pt', z:p[2], p, r:Math.max(2, pt.r*22*state.zoom*p[3]), c:pt.c });
  }

  drawItems.sort((a,b) => b.z - a.z);
  lastPolys = [];
  for (const it of drawItems){
    if (it.kind === 'face'){
      ctx.beginPath();
      ctx.moveTo(it.pts[0][0], it.pts[0][1]);
      ctx.lineTo(it.pts[1][0], it.pts[1][1]);
      ctx.lineTo(it.pts[2][0], it.pts[2][1]);
      ctx.lineTo(it.pts[3][0], it.pts[3][1]);
      ctx.closePath();
      ctx.fillStyle = it.fill;
      ctx.fill();
      if (state.edges || it.sel){
        ctx.lineWidth = it.sel ? 1.8 : 0.6;
        ctx.strokeStyle = it.sel ? '#38ecf4' : 'rgba(0,0,0,0.35)';
        ctx.stroke();
      }
      lastPolys.push(it);
    } else {
      ctx.beginPath();
      ctx.arc(it.p[0], it.p[1], it.r, 0, Math.PI*2);
      ctx.fillStyle = 'rgba('+it.c[0]+','+it.c[1]+','+it.c[2]+',0.85)';
      ctx.fill();
    }
  }

  if (state.hitbox){
    ctx.lineWidth = 1.2;
    for (const hb of f.hitboxes){
      const v = boxVerts({ ...hb, rx:0, ry:0, rz:0 }).map(p => cam.project(p[0],p[1],p[2]));
      ctx.strokeStyle = 'rgb('+hb.c[0]+','+hb.c[1]+','+hb.c[2]+')';
      ctx.beginPath();
      for (const [a,b] of EDGES){ ctx.moveTo(v[a][0],v[a][1]); ctx.lineTo(v[b][0],v[b][1]); }
      ctx.stroke();
    }
  }

  if (state.labels){
    ctx.font = 'bold 11px ui-monospace,monospace';
    ctx.textAlign = 'center';
    for (const lb of f.labels){
      const p = cam.project(lb.x,lb.y,lb.z);
      if (p[2] <= 0.2) continue;
      const w = ctx.measureText(lb.t).width + 10;
      ctx.fillStyle = 'rgba(9,14,24,0.78)';
      ctx.fillRect(p[0]-w/2, p[1]-16, w, 16);
      ctx.fillStyle = 'rgb('+lb.c[0]+','+lb.c[1]+','+lb.c[2]+')';
      ctx.fillText(lb.t, p[0], p[1]-4);
    }
  }

  document.getElementById('cam-label').textContent = 'yaw '+Math.round(state.yaw)+'° pitch '+Math.round(state.pitch)+'° zoom '+state.zoom.toFixed(2)+'x';
  document.getElementById('frame-label').textContent = 'Frame '+(state.frameIdx+1)+'/'+DATA.frames.length+' · tick '+f.tick+' ('+f.elapsedMs+'ms)';
  document.getElementById('stat-pill').textContent = f.boxes.length+' boxes'+(f.particles.length?' · '+f.particles.length+' pts':'');
}

function pointInQuad(px,py,pts){
  let pos=0, neg=0;
  for (let i=0;i<4;i++){
    const a=pts[i], b=pts[(i+1)%4];
    const c=(b[0]-a[0])*(py-a[1])-(b[1]-a[1])*(px-a[0]);
    if (c>0) pos++; else if (c<0) neg++;
  }
  return pos===0 || neg===0;
}

function selectBox(bi){
  state.selectedIdx = bi;
  const el = document.getElementById('part-info');
  const f = DATA.frames[state.frameIdx] || DATA.frames[0];
  if (bi < 0 || !f.boxes[bi]){
    el.innerHTML = '<span style="color:var(--muted)">No part selected.</span>';
    draw(); return;
  }
  const b = f.boxes[bi];
  const m = b.meta;
  const sw = (rgb) => rgb ? '<span class="swatch" style="background:rgb('+rgb.join(',')+')"></span>['+rgb.join(', ')+']' : 'none';
  const rows = [
    ['Index', '#'+bi + (m ? ' ('+m.id+')' : '')],
    ['Type', m ? m.meshType + (m.name ? ' · '+m.name : '') : 'Voxel / Rig Box'],
    ['Center', '['+b.cx+', '+b.cy+', '+b.cz+']'],
    ['Bloxd pos', '['+(m?m.setPos.join(', '):[b.cx,(b.cy-b.h/2).toFixed(4),b.cz].join(', '))+']'],
    ['Size (W,H,D)', '['+b.w+', '+b.h+', '+b.d+']'],
    ['Bloxd rot', m ? '['+m.setRot.join(', ')+'] rad' : '['+(-b.rx).toFixed(4)+', '+(-b.ry).toFixed(4)+', '+(-b.rz).toFixed(4)+'] rad'],
    ['Diffuse', sw(b.c)],
    ['Emissive', sw(b.e)],
  ];
  if (m && m.blockName) rows.push(['Block', m.blockName]);
  if (m && m.pose) rows.push(['Pose', m.pose]);
  el.innerHTML = '<div class="kv">'+rows.map(([k,v])=>'<div class="k">'+k+'</div><div class="v">'+v+'</div>').join('')+'</div>';
  draw();
}

function populateSidebar(){
  const g = DATA.globalBounds;
  const f = DATA.frames[0];
  const vis = DATA.meshVisibility;
  const info = [
    ['World', DATA.worldName],
    ['Frames', String(DATA.frames.length)],
    ['Boxes', String(f.boxes.length)],
    ['Particles', String(f.particles.length)],
    ['Min XYZ', '['+g.min.join(', ')+']'],
    ['Max XYZ', '['+g.max.join(', ')+']'],
    ['Height', (g.max[1]-g.min[1]).toFixed(3)+' blk'],
  ];
  if (vis){
    info.push(['Non-Phys', vis.nonPhysicsUsed+'/'+vis.nonPhysicsLimit]);
    info.push(['Culled', String(vis.totalCulledForPlayer)]);
    const cp = document.getElementById('cap-pill');
    cp.style.display='inline-block';
    cp.textContent = vis.totalCulledForPlayer > 0 ? 'CULLED: '+vis.totalCulledForPlayer : '0 culled ✓';
    if (vis.totalCulledForPlayer > 0) cp.style.color = '#fb7185';
  }
  document.getElementById('scene-info').innerHTML = info.map(([k,v])=>'<div class="k">'+k+'</div><div class="v">'+v+'</div>').join('');
  document.getElementById('part-count').textContent = String(f.boxes.length);
  const pl = document.getElementById('part-list');
  const limit = Math.min(f.boxes.length, 250);
  pl.innerHTML = f.boxes.slice(0,limit).map((b,i)=>'<div data-i="'+i+'" style="padding:3px 6px;border-radius:4px;cursor:pointer;font-size:11px;display:flex;align-items:center;gap:6px"><span class="swatch" style="background:rgb('+b.c.join(',')+')"></span><span>#'+i+' '+(b.meta?(b.meta.name||b.meta.id):'Box')+'</span><span style="margin-left:auto;color:var(--muted)">'+b.w+'×'+b.h+'</span></div>').join('') + (f.boxes.length>limit?'<div style="padding:4px;color:var(--muted);font-size:11px">...and '+(f.boxes.length-limit)+' more</div>':'');
  pl.onclick = (ev) => { const row = ev.target.closest('[data-i]'); if (row) selectBox(Number(row.dataset.i)); };
}

// Pointer controls
let drag = null, moved = false;
canvas.addEventListener('pointerdown', (e) => {
  canvas.setPointerCapture(e.pointerId);
  canvas.classList.add('dragging');
  drag = { x:e.clientX, y:e.clientY, yaw:state.yaw, pitch:state.pitch, panX:state.panX, panY:state.panY, pan:e.shiftKey||e.button===2 };
  moved = false;
});
canvas.addEventListener('pointermove', (e) => {
  if (!drag) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  if (Math.hypot(dx,dy) > 3) moved = true;
  if (drag.pan){ state.panX = drag.panX + dx; state.panY = drag.panY + dy; }
  else { state.yaw = drag.yaw + dx * 0.55; state.pitch = Math.max(-88, Math.min(88, drag.pitch + dy * 0.45)); }
  draw();
});
canvas.addEventListener('pointerup', (e) => {
  canvas.classList.remove('dragging');
  if (drag && !moved){
    const r = canvas.getBoundingClientRect();
    const px = e.clientX - r.left, py = e.clientY - r.top;
    let hit = -1;
    for (let i=lastPolys.length-1; i>=0; i--){
      if (pointInQuad(px,py,lastPolys[i].pts)){ hit = lastPolys[i].bi; break; }
    }
    selectBox(hit);
  }
  drag = null;
});
canvas.addEventListener('contextmenu', e => e.preventDefault());
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  state.zoom = Math.max(0.2, Math.min(8, state.zoom * (e.deltaY > 0 ? 0.9 : 1.11)));
  draw();
}, { passive:false });

// Toolbar buttons
const bindToggle = (id, key) => {
  const b = document.getElementById(id);
  const sync = () => b.classList.toggle('active', !!state[key]);
  sync();
  b.onclick = () => { state[key] = !state[key]; sync(); draw(); };
};
bindToggle('btn-spin','autoSpin');
bindToggle('btn-grid','grid');
bindToggle('btn-hitbox','hitbox');
bindToggle('btn-labels','labels');
bindToggle('btn-edges','edges');
document.getElementById('btn-proj').onclick = (e) => { state.persp=!state.persp; e.target.textContent=state.persp?'Persp':'Ortho'; draw(); };
document.getElementById('sel-theme').onchange = (e) => { state.theme=e.target.value; draw(); };
document.getElementById('btn-reset').onclick = () => { state.yaw=DATA.initialYaw; state.pitch=DATA.initialPitch; state.zoom=1; state.panX=0; state.panY=0; selectBox(-1); };
document.querySelectorAll('#cam-preset button').forEach(b => b.onclick = () => { state.yaw=Number(b.dataset.yaw); state.pitch=Number(b.dataset.pitch); draw(); });

const scrub = document.getElementById('scrubber');
scrub.max = String(Math.max(0, DATA.frames.length - 1));
scrub.oninput = () => { state.frameIdx = Number(scrub.value); state.playing = false; document.getElementById('btn-play').innerHTML='&#9654; Play'; draw(); };
const btnPlay = document.getElementById('btn-play');
btnPlay.style.display = DATA.frames.length > 1 ? 'inline-block' : 'none';
btnPlay.onclick = () => { state.playing = !state.playing; btnPlay.innerHTML = state.playing ? '&#10074;&#10074; Pause' : '&#9654; Play'; };
if (state.playing) btnPlay.innerHTML = '&#10074;&#10074; Pause';

function loop(ts){
  let dirty = false;
  if (state.autoSpin && !drag){ state.yaw -= 0.45; dirty = true; }
  if (state.playing && DATA.frames.length > 1 && ts - state.lastTickTs > (1000 / DATA.fps)){
    state.lastTickTs = ts;
    state.frameIdx = (state.frameIdx + 1) % DATA.frames.length;
    scrub.value = String(state.frameIdx);
    dirty = true;
  }
  if (dirty) draw();
  requestAnimationFrame(loop);
}

window.addEventListener('resize', draw);
populateSidebar();
draw();
requestAnimationFrame(loop);
</script>
</body>
</html>`;

  return {
    html,
    bytes: Buffer.byteLength(html, 'utf8'),
    frames: frames.length,
    boxesInFirstFrame: frames[0]?.boxes.length ?? 0,
    particlesInFirstFrame: frames[0]?.particles.length ?? 0,
    hitboxesInFirstFrame: frames[0]?.hitboxes.length ?? 0,
    labelsInFirstFrame: frames[0]?.labels.length ?? 0,
    bounds: globalBounds,
  };
}
