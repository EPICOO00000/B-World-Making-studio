// Close vertical voids in generated ground columns and give each column a five-block stone core.
const GROUND=/(grass|dirt|stone|sand|gravel|basalt|terracotta|concrete)/i;
export function solidifyTerrain(map,{stone='stone',depth=5}={}){
  const columns=new Map();
  for(const [key,type] of map){if(!GROUND.test(String(type)))continue;const[x,y,z]=key.split(',').map(Number);if(![x,y,z].every(Number.isFinite))continue;const k=`${x},${z}`,col=columns.get(k);if(col){col.min=Math.min(col.min,y);col.max=Math.max(col.max,y)}else columns.set(k,{x,z,min:y,max:y})}
  let added=0;
  for(const col of columns.values())for(let y=col.min-depth;y<=col.max;y++){const k=`${col.x},${y},${col.z}`;if(!map.has(k)){map.set(k,stone);added++}}
  return{map,columns:columns.size,added};
}
