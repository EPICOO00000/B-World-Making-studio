import { blockDefs, resolveBlock } from './assets.js';

const key=(x,y,z)=>`${x},${y},${z}`;
function seedNumber(seed){if(Number.isFinite(Number(seed)))return Number(seed)|0;let h=7;for(const c of String(seed))h=(Math.imul(h,31)+c.charCodeAt(0))|0;return h}
function hash(x,z,seed){let h=Math.imul(x|0,374761393)^Math.imul(z|0,668265263)^Math.imul(seed|0,144665);h=Math.imul(h^(h>>>13),1274126177);return((h^(h>>>16))>>>0)/4294967295;}
function heightAt(surface,x,z){const direct=surface.get(`${x},${z}`);if(Number.isFinite(direct))return direct;for(let r=1;r<=4;r++)for(let dx=-r;dx<=r;dx++)for(let dz=-r;dz<=r;dz++){const h=surface.get(`${x+dx},${z+dz}`);if(Number.isFinite(h))return h}return 0;}
export function applyCliffLine(map,surface,points,{seed=1,complex=true}={}){
 if(!Array.isArray(points)||points.length<2)return 0;
 seed=seedNumber(seed);
 const stone=resolveBlock('stone'),rockPalette=['stone','cobble','andesite','granite','tuff','gravel','dirt'].map(resolveBlock).filter((id,i,a)=>id&&blockDefs[id]?.available&&a.indexOf(id)===i);
 const vine=resolveBlock('vine')||resolveBlock('ivy')||resolveBlock('leaves');
 if(!stone||!blockDefs[stone]?.available)throw Error('Stone blocks are unavailable for cliff drawing.');
 if(!rockPalette.length)rockPalette.push(stone);
 const samples=[];
 for(let i=0;i<points.length-1;i++){
  const a=points[i],b=points[i+1],dx=b[0]-a[0],dz=b[1]-a[1],steps=Math.max(1,Math.ceil(Math.hypot(dx,dz)*1.5));
  for(let j=0;j<=steps;j++){const t=j/steps;samples.push({x:Math.round(a[0]+dx*t),z:Math.round(a[1]+dz*t),tx:dx,dzT:dz});}
 }
 const width=complex?2:1,baseHeight=complex?9:5,amplitude=complex?11:4;let written=0;
 for(let i=0;i<samples.length;i++){
  const s=samples[i],len=Math.hypot(s.tx,s.dzT)||1,nx=-s.dzT/len,nz=s.tx/len;
  const centerX=s.x,centerZ=s.z,base=Math.floor(heightAt(surface,centerX,centerZ));
  const wave=Math.sin(i*.37+seed*.013)*.5+Math.cos(i*.19-seed*.021)*.35;
  const height=Math.max(3,Math.round(baseHeight+amplitude*(.5+wave*.45)+(hash(centerX,centerZ,seed)-.5)*(complex?8:3)));
  for(let lateral=-width;lateral<=width;lateral++){
   const x=Math.round(centerX+nx*lateral),z=Math.round(centerZ+nz*lateral),edge=Math.abs(lateral)/(width+1);
   const columnHeight=Math.max(2,height-Math.floor(edge*(complex?5:2)));
   for(let y=base+1;y<=base+columnHeight;y++){
    const rough=hash(x+y*13,z-y*7,seed);
    if(complex&&y===base+columnHeight&&rough<.18)continue;
    const shade=rough<.13?'dirt':rough<.32?'cobble':rockPalette[Math.floor(rough*rockPalette.length)%rockPalette.length]||stone;
    map.set(key(x,y,z),shade);written++;
   }
   if(complex&&vine&&hash(x+11,z-5,seed)>.58){
    const vineLength=2+Math.floor(hash(x-7,z+19,seed)*8),startY=base+columnHeight-1;
    for(let k=0;k<vineLength;k++){
     const vy=startY-k;if(vy<=base)break;
     const vx=Math.round(x+nx*(width+1)),vz=Math.round(z+nz*(width+1));
     if(!map.has(key(vx,vy,vz))){map.set(key(vx,vy,vz),vine);written++;}
    }
   }
  }
 }
 return written;
}
