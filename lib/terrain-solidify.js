// Close vertical voids, fill enclosed X/Z gaps, and give procedural ground a five-block stone core.
const GROUND=/(grass|dirt|stone|sand|gravel|basalt|terracotta|concrete)/i;
const WATER=/water|lava/i;
function median(values){values.sort((a,b)=>a-b);return values[Math.floor(values.length/2)]}
export function mesaLayerAt(x,y,z,layers){if(!layers?.length)return'stone';const wobble=Math.sin((x+z)*.19)*1.25+Math.sin((x-z)*.11)*.8;const band=Math.floor((y+wobble)/5);return layers[((band%layers.length)+layers.length)%layers.length]}
export function solidifyTerrain(map,{surface=null,stone='stone',floorY=-8,fillBlock=null}={}){
  if(surface instanceof Map&&surface.size){let added=0,filledColumns=0;for(const [key,top] of surface){const[x,z]=key.split(',').map(Number);if(!Number.isFinite(x)||!Number.isFinite(z)||!Number.isFinite(top))continue;let filled=false;for(let y=Math.min(floorY,Math.floor(top));y<=Math.floor(top);y++){const k=`${x},${y},${z}`;if(!map.has(k)){map.set(k,(fillBlock?.(x,y,z,top))||stone);added++;filled=true}}if(filled)filledColumns++}return{map,columns:surface.size,added,filledColumns}}
  const columns=new Map(),water=new Map();
  for(const [key,type] of map){const[x,y,z]=key.split(',').map(Number);if(![x,y,z].every(Number.isFinite))continue;const k=`${x},${z}`;if(GROUND.test(String(type))){const col=columns.get(k);if(col){col.min=Math.min(col.min,y);col.max=Math.max(col.max,y)}else columns.set(k,{x,z,min:y,max:y})}else if(WATER.test(String(type))){water.set(k,Math.min(water.get(k)??Infinity,y))}}
  if(!columns.size)return{map,columns:0,added:0,filledColumns:0};
  let minX=Infinity,maxX=-Infinity,minZ=Infinity,maxZ=-Infinity;for(const c of columns.values()){minX=Math.min(minX,c.x);maxX=Math.max(maxX,c.x);minZ=Math.min(minZ,c.z);maxZ=Math.max(maxZ,c.z)}
  let added=0;
  // First make every existing land column vertically continuous and extend its stone foundation.
  for(const c of columns.values())for(let y=Math.min(floorY,c.min);y<=c.max;y++){const k=`${c.x},${y},${c.z}`;if(!map.has(k)){map.set(k,stone);added++}}
  // Flood-fill void columns from the terrain bounds. Any remaining void is an enclosed core gap,
  // not an open ocean edge/river mouth, so fill its interior under the surrounding terrain surface.
  const width=maxX-minX+1,depthZ=maxZ-minZ+1,total=width*depthZ,outside=new Uint8Array(total),queue=new Int32Array(total);let head=0,tail=0;
  const index=(x,z)=>(x-minX)*depthZ+(z-minZ),enqueue=(x,z)=>{if(x<minX||x>maxX||z<minZ||z>maxZ)return;const i=index(x,z);if(outside[i]||columns.has(`${x},${z}`))return;outside[i]=1;queue[tail++]=i};
  for(let x=minX;x<=maxX;x++){enqueue(x,minZ);enqueue(x,maxZ)}for(let z=minZ;z<=maxZ;z++){enqueue(minX,z);enqueue(maxX,z)}
  while(head<tail){const i=queue[head++],x=minX+Math.floor(i/depthZ),z=minZ+i%depthZ;enqueue(x+1,z);enqueue(x-1,z);enqueue(x,z+1);enqueue(x,z-1)}
  let filledColumns=0;
  for(let x=minX;x<=maxX;x++)for(let z=minZ;z<=maxZ;z++){if(columns.has(`${x},${z}`)||outside[index(x,z)])continue;const nearby=[];for(let dx=-2;dx<=2;dx++)for(let dz=-2;dz<=2;dz++){if(!dx&&!dz)continue;const c=columns.get(`${x+dx},${z+dz}`);if(c&&Math.hypot(dx,dz)<=2.25)nearby.push(c)}if(nearby.length<3)continue;
    const floor=Math.min(floorY,median(nearby.map(c=>c.min)));let ceiling=median(nearby.map(c=>c.max));const waterY=water.get(`${x},${z}`);if(Number.isFinite(waterY))ceiling=Math.min(ceiling,waterY-1);if(ceiling<floor)continue;filledColumns++;
    for(let y=floor;y<=ceiling;y++){const k=`${x},${y},${z}`;if(!map.has(k)){map.set(k,stone);added++}}
  }
  return{map,columns:columns.size,added,filledColumns};
}
