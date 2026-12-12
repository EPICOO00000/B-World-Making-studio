import { blockDefs } from './assets.js';
const CHUNK=32,VOLUME=CHUNK**3;
function uvarint(value,out){let n=Number(value)>>>0;while(n>=128){out.push((n&127)|128);n>>>=7}out.push(n)}
function zigzag(value,out){const n=Math.trunc(value);uvarint(((n<<1)^(n>>31))>>>0,out)}
function rle(values){const out=[];let current=values[0],run=1;for(let i=1;i<=values.length;i++){const v=i<values.length?values[i]:-1;if(v===current&&run<0xffffffff){run++;continue}uvarint(run,out);uvarint(current,out);current=v;run=1}return out}
export function createBloxdschem(entries,{name='Blockworks world'}={}){
  const cells=[];for(const [key,type] of entries){const[x,y,z]=String(key).split(',').map(Number);if(![x,y,z].every(Number.isFinite))continue;const def=blockDefs[type];if(!def?.available||!Number.isFinite(def.gameId)||def.gameId<=0)throw Error(`Block "${type}" has no Bloxd schematic block ID.`);cells.push({x,y,z,id:def.gameId})}
  if(!cells.length)throw Error('There are no blocks to export.');
  const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];for(const c of cells){const p=[c.x,c.y,c.z];for(let i=0;i<3;i++){min[i]=Math.min(min[i],p[i]);max[i]=Math.max(max[i],p[i])}}
  const chunks=new Map();for(const c of cells){const x=c.x-min[0],y=c.y-min[1],z=c.z-min[2],cx=Math.floor(x/CHUNK),cy=Math.floor(y/CHUNK),cz=Math.floor(z/CHUNK),key=`${cx},${cy},${cz}`;let data=chunks.get(key);if(!data){data=new Uint32Array(VOLUME);chunks.set(key,data)}data[(x%CHUNK)*1024+(y%CHUNK)*32+(z%CHUNK)]=c.id}
  if(chunks.size>4096)throw Error('Schematic exceeds the 4,096-chunk .bloxdschem format limit.');
  const out=[0,0,0,0],nameBytes=new TextEncoder().encode(String(name).slice(0,256));zigzag(nameBytes.length,out);out.push(...nameBytes);for(const v of min)zigzag(v,out);for(let i=0;i<3;i++)zigzag(max[i]-min[i]+1,out);zigzag(chunks.size,out);
  for(const [key,data] of chunks){const [cx,cy,cz]=key.split(',').map(Number),packed=rle(data);zigzag(cx,out);zigzag(cy,out);zigzag(cz,out);zigzag(packed.length,out);for(const byte of packed)out.push(byte)}
  zigzag(0,out);return new Uint8Array(out);
}
