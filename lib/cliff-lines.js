import { blockDefs, resolveBlock } from './assets.js';

const key=(x,y,z)=>`${x},${y},${z}`;
function seedNumber(seed){if(Number.isFinite(Number(seed)))return Number(seed)|0;let h=7;for(const c of String(seed))h=(Math.imul(h,31)+c.charCodeAt(0))|0;return h}
function hash(x,z,seed){let h=Math.imul(x|0,374761393)^Math.imul(z|0,668265263)^Math.imul(seed|0,144665);h=Math.imul(h^(h>>>13),1274126177);return((h^(h>>>16))>>>0)/4294967295;}
function heightAt(surface,x,z){const direct=surface.get(`${x},${z}`);if(Number.isFinite(direct))return direct;for(let r=1;r<=4;r++)for(let dx=-r;dx<=r;dx++)for(let dz=-r;dz<=r;dz++){const h=surface.get(`${x+dx},${z+dz}`);if(Number.isFinite(h))return h}return 0;}
function pickRockVariant({stone,mossy,compressed,snowy,band,edge,shade,y,noise}){
 // Dense stone accumulates in the toe/core; lighter mossy and rough stone shade
 // sheltered faces. Snowy Messy Stone is reserved for naturally high tops.
 if(y>=28&&snowy&&band>.8&&noise>.35)return snowy;
 if(band<.32&&compressed.length&&noise<.84){const pressure=1-band;const tier=Math.min(compressed.length-1,Math.floor(pressure*compressed.length));return compressed[tier]}
 if(mossy&&shade&&noise<.52)return mossy;
 if(mossy&&edge>.72&&noise<.18)return mossy;
 return stone;
}
export function applyCliffLine(map,surface,points,{seed=1,complex=true}={}){
 if(!Array.isArray(points)||points.length<2)return 0;
 seed=seedNumber(seed);
 const stone=resolveBlock('stone');
 const mossy=resolveBlock('Mossy Messy Stone');
 const compressedNames=['Compressed Messy Stone','Extra Compressed Messy Stone','Super Compressed Messy Stone','Hyper Compressed Messy Stone','Ultra Compressed Messy Stone','Mega Compressed Messy Stone'];
 const compressed=compressedNames.map(resolveBlock).filter((id,i,a)=>id&&blockDefs[id]?.available&&a.indexOf(id)===i);
 const snowy=resolveBlock('Snowy Messy Stone');
 const vine=resolveBlock('vine')||resolveBlock('ivy')||resolveBlock('leaves');
 if(!stone||!blockDefs[stone]?.available)throw Error('Stone blocks are unavailable for cliff drawing.');
 const availableMossy=mossy&&blockDefs[mossy]?.available?mossy:null;
 const availableSnowy=snowy&&blockDefs[snowy]?.available?snowy:null;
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
  // Per-sample lean direction is stable, but varies along the path. Accumulating
  // a small offset as the wall rises makes irregular inward/outward overhangs.
  const leanSign=hash(centerX+91,centerZ-37,seed)<.5?-1:1;
  const leanRate=(complex?0.08:0.035)+hash(centerX-17,centerZ+43,seed)*(complex?0.15:0.09);
  const leanPhase=hash(centerX+5,centerZ+101,seed)*Math.PI*2;
  const shadeSide=(nx*.45+nz*-.4)<-.12;
  for(let lateral=-width;lateral<=width;lateral++){
   const edge=Math.abs(lateral)/(width+1);
   const columnHeight=Math.max(2,height-Math.floor(edge*(complex?5:2)));
   for(let y=base+1;y<=base+columnHeight;y++){
    const rise=y-base;
    const lean=Math.round(leanSign*leanRate*rise+Math.sin(rise*.43+leanPhase)*.32);
    const x=Math.round(centerX+nx*(lateral+lean)),z=Math.round(centerZ+nz*(lateral+lean));
    const rough=hash(x+y*13,z-y*7,seed),band=rise/columnHeight;
    const shade=pickRockVariant({stone,mossy:availableMossy,compressed,snowy:availableSnowy,band,edge,shade:shadeSide,y,noise:rough});
    map.set(key(x,y,z),shade);written++;
   }
   if(complex&&vine&&hash(centerX+lateral+11,centerZ-lateral-5,seed)>.58){
    const vineLength=2+Math.floor(hash(centerX-lateral-7,centerZ+lateral+19,seed)*8),startY=base+columnHeight-1;
    const lean=Math.round(leanSign*leanRate*columnHeight+Math.sin(columnHeight*.43+leanPhase)*.32);
    for(let k=0;k<vineLength;k++){
     const vy=startY-k;if(vy<=base)break;
     const vx=Math.round(centerX+nx*(lateral+lean+leanSign)),vz=Math.round(centerZ+nz*(lateral+lean+leanSign));
     if(!map.has(key(vx,vy,vz))){map.set(key(vx,vy,vz),vine);written++;}
    }
   }
  }
 }
 return written;
}
