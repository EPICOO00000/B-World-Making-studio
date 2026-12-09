// Minimal material-name adapter for the terrain generator from Bloxd-anim-studio.
// This studio uses a compact local voxel palette rather than the source editor's asset catalog.
const ids=['Grass Block','grass','Dirt','dirt','Stone','stone','Sand','sand','Water','water','Snow','snow','Gravel','gravel','Pine Log','Maple Log','Palm Log','log','Cactus','Obsidian','Lava','Pine Leaves','Maple Leaves','Palm Leaves','Sandstone','Brown Concrete','Black Concrete','White Concrete','Purple Concrete','Magenta Concrete','Blue Concrete','Gray Concrete','Dark Grey Concrete','Charcoal Block','Dirt Path','planks','Pink Sand','Basalt','Cyan Glass','White Glass','Lime Wool'];
export function resolveBlock(name){return ids.includes(name)?name:null;}
export const blockDefs=new Proxy(Object.create(null),{get(_target,key){return typeof key==='string'&&ids.includes(key)?{available:true}:undefined;}});
