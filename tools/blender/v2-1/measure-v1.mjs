// cd main-check && FR_MAIN=$PWD node --import ./tools/three-loader.mjs measure-v1.mjs   (reads V1, writes nothing)
const MAIN = process.env.FR_MAIN;
const { getArena } = await import(MAIN + '/src/arenas/index.js');
const { CHECKER_CELL, TRIM_SIZE, SKIRT_DEPTH, createCheckerGeometry } = await import(MAIN + '/src/render/arena-mesh.js');
const { createBombKit } = await import(MAIN + '/src/art/bombs.js');
const { buildModel } = await import(MAIN + '/src/art/characters/rig.js');
const { spec } = await import(MAIN + '/src/art/characters/tuggs.js');
import * as THREE from 'three';
const a=getArena('mossgear'); console.log('checker',CHECKER_CELL,'trim',TRIM_SIZE,'skirt',SKIRT_DEPTH);
for(const s of a.solids){const w=s.max.x-s.min.x,h=s.max.y-s.min.y,d=s.max.z-s.min.z;console.log(s.id,s.kind,s.destructible?.class??s.cover??'',[w,h,d].map(v=>+v.toFixed(3)).join('x'),'cells',Math.ceil(w/2-1e-9),Math.ceil(d/2-1e-9),'cell',(w/Math.ceil(w/2-1e-9)).toFixed(3),(d/Math.ceil(d/2-1e-9)).toFixed(3),'minY',s.min.y, Object.keys(s).filter(k=>!['id','min','max','kind'].includes(k)).map(k=>k+'='+JSON.stringify(s[k])).join(' '));}
console.log('crates',a.crates.length,JSON.stringify(a.crates[0]),'pos fractions',[...new Set(a.crates.flatMap(c=>[c.pos.x%1,c.pos.z%1]).map(v=>v.toFixed(2)))].join(' '));
for(const t of [1,2,3]){const k=createBombKit('standard',t);const b=new THREE.Box3();let tri=0;for(const p of k.parts){p.geometry.computeBoundingBox();b.union(p.geometry.boundingBox);tri+=(p.geometry.index?.count??p.geometry.attributes.position.count)/3;}console.log('bomb',t,k.parts.map(p=>p.name).join(','),tri,JSON.stringify(b));}
const m=buildModel(spec(0));console.log('tuggs',JSON.stringify(m.size),m.triangles,JSON.stringify(m.joints),m.meshes.map(x=>x.name).join(','));
