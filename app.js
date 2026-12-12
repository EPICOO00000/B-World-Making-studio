import * as THREE from './vendor/three.module.js';
import { OrbitControls } from './vendor/OrbitControls.js';
import { loadAssets, blockDefs, blockIcon, resolveBlock, updateAssetAnimations } from './lib/assets.js';
import { VoxelWorld } from './lib/world.js';
import { generateTerrain } from './lib/terrain-gen.js';
import { readSchematicFile } from './lib/schematics.js';
import { waterUniforms } from './lib/water.js';
import { renderDistanceUniform } from './lib/render-dist.js';
import { createBloxdschem } from './lib/bloxdschem-write.js';

const viewport=document.querySelector('#viewport');
const paletteNames=['grass','dirt','stone','sand','water','planks','oaklog','leaves','snow','cobble','goldore','brick'];
const styles=[['hills','〰','Rolling hills'],['mountains','▲','Mountains'],['islands','◒','Islands'],['canyon','⌁','Canyon river'],['volcano','♨','Volcano'],['mesas','▤','Stepped mesas'],['dunes','∿','Sand dunes'],['pillars','♟','Stone pillars'],['craters','◉','Crater field']];
let scene,camera,renderer,controls,raycaster,mouse,gridHelper,world,selected='grass',style='hills',generationId=0;

function status(text){const el=document.querySelector('.loading');if(el)el.textContent=text;}
function resize(){if(!renderer)return;const r=viewport.getBoundingClientRect();if(!r.width||!r.height)return;camera.aspect=r.width/r.height;camera.updateProjectionMatrix();renderer.setSize(r.width,r.height)}
function initializeScene(){
  scene=new THREE.Scene();scene.background=new THREE.Color('#e8ece6');scene.fog=new THREE.Fog('#e8ece6',45,140);
  camera=new THREE.PerspectiveCamera(38,1,.1,300);camera.position.set(34,30,38);
  renderer=new THREE.WebGLRenderer({antialias:true,alpha:false});renderer.setPixelRatio(Math.min(devicePixelRatio,2));renderer.outputColorSpace=THREE.SRGBColorSpace;viewport.appendChild(renderer.domElement);
  controls=new OrbitControls(camera,renderer.domElement);controls.enableDamping=true;controls.target.set(0,4,0);controls.maxPolarAngle=Math.PI*.49;controls.minDistance=8;controls.maxDistance=600;
  scene.add(new THREE.HemisphereLight(0xffffff,0x9fa99c,2));const sun=new THREE.DirectionalLight(0xffffff,2.3);sun.position.set(-24,44,26);scene.add(sun);
  gridHelper=new THREE.GridHelper(120,120,0xaab4a9,0xd6dcd4);gridHelper.position.y=-.52;scene.add(gridHelper);
  const ground=new THREE.Mesh(new THREE.PlaneGeometry(300,300),new THREE.MeshStandardMaterial({color:0xe8ece6,roughness:1}));ground.rotation.x=-Math.PI/2;ground.position.y=-.55;scene.add(ground);
  raycaster=new THREE.Raycaster();mouse=new THREE.Vector2();renderer.domElement.addEventListener('pointerdown',placeAtPointer);renderer.domElement.addEventListener('pointermove',showCoords);window.addEventListener('resize',resize);resize();
  let last=performance.now();function animate(now){requestAnimationFrame(animate);const dt=Math.min(.1,(now-last)/1000);last=now;controls.update();updateAssetAnimations(now/1000);waterUniforms.uTime.value+=dt;renderDistanceUniform.value=125;renderer.render(scene,camera)}requestAnimationFrame(animate);
}
function currentPalette(){return paletteNames.map(id=>{const key=resolveBlock(id);return key&&blockDefs[key]?.available?{id:key,label:blockDefs[key].label||key,icon:blockIcon(key)}:null}).filter(Boolean)}
function buildPalette(){const blocks=currentPalette();document.querySelector('#palette').innerHTML=blocks.map((b,i)=>`<button class="block-option ${b.id===selected||(!blocks.some(x=>x.id===selected)&&i===0)?'active':''}" data-id="${b.id}"><span class="swatch" style="background-image:url('${b.icon}')"></span>${b.label}</button>`).join('');if(!blocks.some(x=>x.id===selected))selected=blocks[0]?.id||'grass';document.querySelector('#blockCount').textContent=`${blocks.length} blocks`;document.querySelectorAll('.block-option').forEach(b=>b.onclick=()=>{selected=b.dataset.id;document.querySelectorAll('.block-option').forEach(x=>x.classList.toggle('active',x===b))})}
function addWorldToScene(){if(world?.group?.parent)scene.remove(world.group);world.rebuild();scene.add(world.group);updateCount()}
function updateCount(){if(!world)return;document.querySelector('#blockTotal').textContent=`${world.count.toLocaleString()} BLOCKS`}
function updateWorldName(name){document.querySelector('#worldLabel').textContent=name.toUpperCase()}
function generate(){if(!world)return;const task=++generationId;const size=Math.max(24,Number(document.querySelector('#size').value));const seed=document.querySelector('#seed').value;status('Generating terrain…');requestAnimationFrame(()=>{try{const result=generateTerrain({seed,size,style,biome:'temperate',trees:true,vines:true});if(task!==generationId)return;world.map=result.map;addWorldToScene();updateWorldName(styles.find(s=>s[0]===style)?.[2]||'Generated');controls.target.set(0,4,0);const view=size*2.05;camera.position.set(view*.72,view*.68,view*.72);camera.far=Math.max(300,size*12);camera.updateProjectionMatrix();scene.fog.near=size*.75;scene.fog.far=size*3.7;document.querySelector('.loading')?.remove()}catch(e){status(`Generation failed: ${e.message}`);console.error(e)}})}
function pointFromEvent(e){const r=renderer.domElement.getBoundingClientRect();mouse.set((e.clientX-r.left)/r.width*2-1,-(e.clientY-r.top)/r.height*2+1);raycaster.setFromCamera(mouse,camera);return raycaster.intersectObjects(world.meshes,false)[0]}
function placeAtPointer(e){if(e.button!==0||e.target!==renderer.domElement)return;const hit=pointFromEvent(e);if(!hit)return;const mesh=hit.object;if(mesh.userData.block==='water'||!Number.isInteger(hit.instanceId))return;const p=mesh.userData.cells[hit.instanceId],n=hit.face.normal;const normal=n.clone().transformDirection(mesh.matrixWorld);const x=Math.round(p[0]+normal.x),y=Math.round(p[1]+normal.y),z=Math.round(p[2]+normal.z);if(world.get(x,y,z))return;world.set(x,y,z,selected);addWorldToScene()}
function showCoords(e){if(e.buttons)return;const h=pointFromEvent(e);if(h?.instanceId!=null){const p=h.object.userData.cells[h.instanceId];document.querySelector('#coords').innerHTML=`X ${p[0]} &nbsp; Y ${p[1]} &nbsp; Z ${p[2]}`}}
function selectTab(id){document.querySelectorAll('.tab').forEach(b=>b.classList.toggle('active',b.dataset.tab===id));['build','generate','import'].forEach(x=>document.querySelector(`#${x}Panel`).hidden=x!==id)}
function bindUI(){
  document.querySelectorAll('.tab').forEach(b=>b.onclick=()=>selectTab(b.dataset.tab));
  document.querySelector('#runCode').onclick=simulateCode;
  document.querySelector('#styles').innerHTML=styles.map(([id,icon,label],i)=>`<button class="style-option ${i===0?'selected':''}" data-style="${id}"><span>${icon}</span>${label}</button>`).join('');
  document.querySelectorAll('.style-option').forEach(b=>b.onclick=()=>{style=b.dataset.style;document.querySelectorAll('.style-option').forEach(x=>x.classList.toggle('selected',x===b));generate()});
  document.querySelector('#generateBtn').onclick=generate;document.querySelector('#size').oninput=e=>document.querySelector('#sizeValue').textContent=`${e.target.value} × ${e.target.value}`;
  document.querySelector('#randomSeed').onclick=()=>{document.querySelector('#seed').value='WORLD-'+Math.floor(Math.random()*99999);generate()};
  document.querySelector('#clearBtn').onclick=()=>{if(!world)return;generationId++;world.map.clear();addWorldToScene();updateWorldName('Sandbox')};
  document.querySelector('#gridToggle').onclick=e=>{gridHelper.visible=!gridHelper.visible;e.currentTarget.classList.toggle('selected',gridHelper.visible)};
  document.querySelector('#resetView').onclick=()=>{camera.position.set(34,30,38);controls.target.set(0,4,0)};
  const zone=document.querySelector('#dropzone'),input=document.querySelector('#fileInput');zone.ondragover=e=>{e.preventDefault();zone.style.borderColor='#78933f'};zone.ondrop=e=>{e.preventDefault();loadSchematic(e.dataTransfer.files[0])};input.onchange=()=>loadSchematic(input.files[0]);
  document.querySelector('#downloadSample').onclick=()=>downloadJSON({blocks:[{x:0,y:0,z:0,type:'grass'},{x:1,y:0,z:0,type:'dirt'},{x:0,y:1,z:0,type:'stone'}]},'sample-schematic.json');
  document.querySelector('#exportBtn').onclick=()=>{try{downloadBytes(createBloxdschem(world.map,{name:'Blockworks world'}),'my-world.bloxdschem')}catch(e){appendSimLog(`Schematic export failed: ${e.message}`,'error');selectTab('code')}};
}
function downloadBytes(bytes,name){const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([bytes],{type:'application/octet-stream'}));a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)}
function downloadJSON(data,name){const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)}
async function loadSchematic(file){if(!file)return;const label=document.querySelector('#importStatus');try{label.textContent=`Reading ${file.name}…`;const bytes=new Uint8Array(await file.arrayBuffer());const result=readSchematicFile(file.name,bytes);if(result.error)throw Error(result.error);world.map=result.sch.cells;addWorldToScene();updateWorldName(result.sch.name||'Imported schematic');label.textContent=`Imported ${world.count.toLocaleString()} blocks from ${file.name}${result.sch.unmapped?.length?`; skipped ${result.sch.unmapped.length} unknown block types`:''}.`;selectTab('import')}catch(e){label.textContent=`Could not import: ${e.message}`}}
function appendSimLog(text,kind=''){const line=document.createElement('div');if(kind)line.className=kind;line.textContent=text;document.querySelector('#simLog').append(line)}
function matchBlock(name){const direct=resolveBlock(name);if(direct&&blockDefs[direct]?.available)return direct;const n=String(name).toLowerCase().replace(/[_-]/g,' ').replace(/ block$/,'');for(const [id,d] of Object.entries(blockDefs)){if(d?.available&&String(d.label||d.name||id).toLowerCase().replace(/ block$/,'')===n)return id}return null}
async function simulateCode(){const button=document.querySelector('#runCode'),panel=document.querySelector('#simLog');button.disabled=true;button.textContent='Simulating…';panel.replaceChildren();appendSimLog('Checking code with bundled Bloxd simulator…');try{const response=await fetch('/api/simulate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code:document.querySelector('#codeInput').value})});const result=await response.json();if(!response.ok)throw Error(result.error||`HTTP ${response.status}`);if(result.lint?.warnings?.length)result.lint.warnings.forEach(w=>appendSimLog(`Warning: ${w}`,'warn'));if(result.lint?.errors?.length)result.lint.errors.forEach(e=>appendSimLog(`Lint error: ${e}`,'error'));let applied=0;for(const b of result.blocks||[]){const k=`${b.x},${b.y},${b.z}`;if(/^(air|empty)$/i.test(String(b.block))){world.map.delete(k);applied++;continue}const id=matchBlock(b.block);if(!id){appendSimLog(`Unrendered block ${b.block} at ${k} (not in visual catalog).`,'warn');continue}world.map.set(k,id);applied++}if(applied){addWorldToScene();updateWorldName('Code simulation');controls.target.set(0,Math.max(3,...(result.blocks||[]).map(b=>b.y)),0)}for(const entry of result.logs||[])appendSimLog(`[${entry.source}] ${entry.text}`,'ok');for(const entry of result.warnings||[])appendSimLog(`Warning: ${entry.message}`,'warn');for(const entry of result.errors||[])appendSimLog(`Error: ${entry.message}`,'error');appendSimLog(`Completed: ${applied} block cells applied; ${result.summary?.tickCount??0} ticks.`,result.ok?'ok':'warn')}catch(e){appendSimLog(`Simulator error: ${e.message}`,'error')}finally{button.disabled=false;button.textContent='▶ Simulate code'}}
async function boot(){bindUI();try{status('Loading Bloxd block textures and models…');await loadAssets(p=>status(`Loading block catalog and textures… ${Math.round(p*100)}%`));world=new VoxelWorld();initializeScene();buildPalette();generate()}catch(e){status(`Studio startup failed: ${e.message}`);console.error(e)}}
boot();
