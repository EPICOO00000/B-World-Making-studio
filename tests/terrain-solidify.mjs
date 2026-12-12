import assert from 'node:assert/strict';
import { solidifyTerrain } from '../lib/terrain-solidify.js';
const map=new Map([['0,0,0','stone'],['0,2,0','grass'],['1,1,0','sand'],['3,4,0','leaves']]);
const result=solidifyTerrain(map,{stone:'stone',depth:5});
assert.equal(result.columns,2);assert.equal(result.added,18);
for(let y=-8;y<=2;y++)assert(map.has(`0,${y},0`));
assert.equal(map.get('0,1,0'),'stone');
for(let y=-8;y<=1;y++)assert(map.has(`1,${y},0`));
assert.equal(map.has('3,-1,0'),false);
const ring=new Map();for(let x=0;x<3;x++)for(let z=0;z<3;z++)if(x!==1||z!==1){ring.set(`${x},0,${z}`,'stone');ring.set(`${x},1,${z}`,'grass')}
const enclosed=solidifyTerrain(ring,{stone:'stone',depth:5});assert.equal(enclosed.filledColumns,1);for(let y=-8;y<=1;y++)assert(ring.has(`1,${y},1`));
console.log('Terrain core fill smoke test passed.');
