// Binary .bloxdschem encoder ported from the MIT-licensed Souls-equal/Bloxd_Map_Editor
// schem_converter-core.js / schem_splitter.js format: Avro-style lengths and RLE per 32^3 chunk.
import { blockDefs } from './assets.js';
const CHUNK=32,VOLUME=CHUNK**3,MAX_CHUNKS=160;
function uvarint(value,out){let n=Math.floor(value);while(n>=128){out.push((n&127)|128);n=Math.floor(n/128)}out.push(n&127)}
function zigzag(value,out){const n=Math.trunc(value);uvarint(n<0?(-n)*2-1:n*2,out)}
function rle(values){const out=[];let i=0;while(i<values.length){const id=values[i];let run=1;while(i+run<values.length&&values[i+run]===id&&run<0x7fffffff)run++;uvarint(run,out);uvarint(id,out);i+=run}return out}
export function createBloxdschem(entries,{name='Blockworks world'}={}){
  const cells=[];for(const [key,type] of entries){const[x,y,z]=String(key).split(',').map(Number);if(![x,y,z].every(Number.isFinite))continue;const def=blockDefs[type];if(!def?.available||!Number.isFinite(def.gameId)||def.gameId<=0)throw Error(`Block "${type}" has no Bloxd schematic block ID.`);cells.push({x,y,z,id:def.gameId})}
  if(!cells.length)throw Error('There are no blocks to export.');
  const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];for(const c of cells){const p=[c.x,c.y,c.z];for(let i=0;i<3;i++){min[i]=Math.min(min[i],p[i]);max[i]=Math.max(max[i],p[i])}}
  const dims=max.map((v,i)=>v-min[i]+1),nChunks=dims.map(v=>Math.ceil(v/CHUNK)),total=nChunks[0]*nChunks[1]*nChunks[2];if(total>MAX_CHUNKS)throw Error(`This world needs ${total} Bloxd chunks; the website .bloxdschem format supports up to ${MAX_CHUNKS} per file.`);
  const chunks=new Map();for(const c of cells){const x=c.x-min[0],y=c.y-min[1],z=c.z-min[2],cx=Math.floor(x/CHUNK),cy=Math.floor(y/CHUNK),cz=Math.floor(z/CHUNK),key=`${cx},${cy},${cz}`;let data=chunks.get(key);if(!data){data=new Uint32Array(VOLUME);chunks.set(key,data)}data[(x%CHUNK)*1024+(y%CHUNK)*32+(z%CHUNK)]=c.id}
  const out=[0,0,0,0],nameBytes=[...new TextEncoder().encode(String(name).slice(0,256))];zigzag(nameBytes.length,out);out.push(...nameBytes);zigzag(0,out);zigzag(0,out);zigzag(0,out);for(const d of dims)zigzag(d,out);zigzag(total,out);
  const emptyRle=rle(new Uint32Array(VOLUME));
  for(let cx=0;cx<nChunks[0];cx++)for(let cy=0;cy<nChunks[1];cy++)for(let cz=0;cz<nChunks[2];cz++){
    zigzag(cx,out);zigzag(cy,out);zigzag(cz,out);const data=chunks.get(`${cx},${cy},${cz}`);const packed=data?rle(data):emptyRle;zigzag(packed.length,out);for(const byte of packed)out.push(byte)
  }
  zigzag(0,out);return new Uint8Array(out);
}
