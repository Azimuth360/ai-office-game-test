// V2-2 check in headless Chrome: the final .web.glb files through the game's own GLTFLoader, cache, renderer and pose code (a scratch copy with prototype wiring).
// FR_MAIN=<game copy with the files in assets/v2> TMPDIR=... node browser-check22.mjs OUT_DIR poses|bosses|overwick|grandwick
import { createServer } from 'node:http'; import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'; import { spawn } from 'node:child_process'; import { extname, normalize } from 'node:path';
const R = process.env.FR_MAIN; const [O, MODE] = process.argv.slice(2); mkdirSync(O, { recursive: true });
const map = /<script type="importmap">.*?<\/script>/s.exec(readFileSync(R + '/index.html', 'utf8'))[0];
const page = `<!doctype html><meta charset=utf-8>${map}<script type=module>
const MODE='${MODE}'; const errs=[]; addEventListener('unhandledrejection',e=>errs.push(String(e.reason))); for(const k of ['error','warn']){const f=console[k]; console[k]=(...a)=>{errs.push(k+' '+a.join(' '));f(...a)}}
const send=async(p,b)=>{for(let k=0;;k++){try{return await fetch(p,{method:'POST',body:b})}catch(e){if(k>=4)throw e;await new Promise(r=>setTimeout(r,200))}}};
try{
const THREE=await import('three'); const rig=await import('/src/art/characters/rig.js'); const {CHARACTERS}=await import('/src/art/characters/index.js');
const {createBrowserAssets,assetsOf}=await import('/src/render/assets/index.js'); const {createRenderer}=await import('/src/render/index.js'); const {readCharacter,paintMask,createCharacterRig}=await import('/src/render/views/character-art.js');
const {createScene}=await import('/src/render/scene.js'); const {createEnvironment}=await import('/src/render/environment.js');
const out={mode:MODE,rev:THREE.REVISION,checks:{}}; const W=1600,H=MODE==='poses'?1250:900;
const png=async(n,c)=>{const d=c.toDataURL('image/png').split(',')[1]; for(let i=0;i<d.length;i+=60000) await send('/png/'+n+'/'+(i+60000>=d.length?'end':'part'),d.slice(i,i+60000));};
const cache=createBrowserAssets({warn:m=>errs.push(m)}); const st=await cache.preload(); cache.latch(); out.status={state:st.state,loaded:st.loaded,failed:st.failed};
const world=()=>{const gl=new THREE.WebGLRenderer({antialias:true,preserveDrawingBuffer:true}); gl.setSize(W,H,false); gl.shadowMap.enabled=true; gl.shadowMap.type=THREE.PCFSoftShadowMap;
 const s=new THREE.Scene(); s.background=new THREE.Color('#8ED4FF'); s.add(new THREE.HemisphereLight('#8ED4FF','#3D6E48',0.4)); const k=new THREE.DirectionalLight('#FFF2D6',2.2); k.position.set(9,16,12); k.castShadow=true; k.shadow.mapSize.set(2048,2048); k.shadow.normalBias=0.03; Object.assign(k.shadow.camera,{left:-11,right:11,top:11,bottom:-11}); s.add(k);
 const e=createEnvironment(gl); s.environment=e?.texture??e; s.environmentIntensity=0.3; const f=new THREE.Mesh(new THREE.PlaneGeometry(60,60).rotateX(-Math.PI/2),new THREE.MeshStandardMaterial({color:'#7B8790',roughness:.95})); f.receiveShadow=true; s.add(f); return {gl,s};};
const cam=(t,d,p,fov=30)=>{const c=new THREE.PerspectiveCamera(fov,W/H,.1,100);const a=p*Math.PI/180;c.position.set(t[0],t[1]+Math.sin(a)*d,t[2]+Math.cos(a)*d);c.lookAt(...t);return c};
if(MODE==='poses'){
 const {gl,s}=world(); const mats={painted:new THREE.MeshStandardMaterial({vertexColors:true,roughness:.55}),metal:new THREE.MeshStandardMaterial({vertexColors:true,roughness:.35,metalness:.6})};
 const P={id:0,facing:{x:0,z:1},vel:{x:0,y:0,z:0},grounded:true}; const poses=[{},{vel:{x:0,y:0,z:6},action:'run'},{action:'stunned',stunTicks:20},{carryingId:3,action:'pump',pumpTicks:40},{action:'hurt',actionTicks:6}];
 for(const [row,id] of ['pipla','mox','dob','fenn','gildy'].entries()){ const src=readCharacter(cache,id); if(!src)throw new Error('cannot read '+id); const mod=await import('/src/art/characters/'+id+'.js');
  poses.forEach((o,i)=>{const p={...P,charId:id,...o}; const pose=rig.solvePose(p,{seconds:.31}); const pal=i; const tones=Object.values(mod.PALETTES[pal]);
   const a=rig.createRig(rig.buildModel(mod.spec(pal)),mats); const m=src.skin.material.clone(); m.vertexColors=true; const m2=src.rigid?m.clone():null; const b=createCharacterRig(src,paintMask(src.skin,tones),m,src.rigid?paintMask(src.rigid,tones):null,m2);
   for(const [r,dx] of [[a,-.56],[b,.56]]){rig.applyPose(r,pose); CHARACTERS[id].tell?.(r,pose,false); r.root.position.set((i-2)*2.45+dx,0,(row-2)*2.2); r.root.rotation.y=.3; r.root.traverse(q=>{if(q.isMesh)q.castShadow=true}); s.add(r.root);}
   b.root.updateMatrixWorld(true); let bad=0; b.root.traverse(q=>{if(!q.matrixWorld.elements.every(Number.isFinite))bad++}); if(bad)out.checks[id+i]={bad}; if(id==='dob')out.checks['dob canopy det '+(p.action??'idle')]=+b.root.getObjectByName('SM_Dob_Canopy').matrixWorld.determinant().toFixed(3);});}
 gl.render(s,cam([0,.4,.4],26,36)); out.checks.poses={calls:gl.info.render.calls,tris:gl.info.render.triangles}; await png('poses',gl.domElement);
}
if(MODE==='bosses'){
 const {buildBoss}=await import('/src/art/bosses/index.js'); const {dressBoss}=await import('/src/render/views/boss-art.js'); const {gl,s}=world(); s.userData.frAssets=cache; let row=0;
 for(const id of ['overwick','grandwick']){ for(const v2 of [false,true]) for(const st of [1,2,3]){ const m=buildBoss(id); if(v2&&!dressBoss(m,s,()=>{}))throw new Error('not dressed '+id); const ex=st===2;
   for(const e of m.stages){e.root.visible=e.index===st; e.root.traverse(n=>{if(!n.isMesh)return; let q=n; let inEx=false; while(q){if(q===e.exposedRoot)inEx=true;q=q.parent;} n.castShadow=!inEx; n.visible=inEx?ex:(e.normalCaps??[]).includes(n)?!ex:(e.eyeOpen??[]).includes(n)?st!==3:(e.eyeClosed??[]).includes(n)?st===3:true;});}
   for(const f of m.floorMeshes??[])f.visible=ex&&f.userData?.exposedOnly===true; m.root.position.set((v2?1.9:-8.9)+(st-1)*3.5,0,row?3.4:-3.4); m.root.rotation.y=.2; s.add(m.root);} row++; }
 gl.render(s,cam([0,1.2,0],27,24)); out.checks.bosses={calls:gl.info.render.calls,tris:gl.info.render.triangles}; await png('bosses',gl.domElement);
}
if(MODE==='overwick'||MODE==='grandwick'){
 const {getArena}=await import('/src/arenas/index.js'); const F=await import('/tests/render/helpers/fixtures.js'); const arena=getArena(MODE==='overwick'?'wickwell':'clockloft');
 for(const v2 of [false,true]){ const c=document.createElement('canvas'); let gl=null; const r=createRenderer({canvas:c,assets:v2?cache:null,glFactory:o=>gl=new THREE.WebGLRenderer({...o,preserveDrawingBuffer:true})}); r.resize(W,H,1); r.loadArena(arena);
  const state=F.makeRichState(F.makeConfig(arena)); state.bombs=[];state.blasts=[];state.pickups=[]; const ids=['tuggs','pipla','mox','dob','fenn','gildy'];
  for(const p of state.players){const on=p.id<6; Object.assign(p,{active:on,alive:on,kind:on?'human':'off',charId:ids[p.id]??'tuggs',palette:p.id%5,carryingId:null,pumpTicks:0,action:'idle',actionTicks:0,stunTicks:0,invulnTicks:0,overchargeTicks:0,vel:{x:0,y:0,z:0},facing:{x:0,z:1},grounded:true,pos:{x:(p.id-2.5)*1.7-(MODE==='overwick'?2.6:0),y:0,z:13}});}
  Object.assign(state.players[3],{action:'stunned',stunTicks:20,actionTicks:4});
  state.boss={bossId:MODE,pos:{x:MODE==='overwick'?4.6:0,y:0,z:MODE==='overwick'?12.6:9.6},vel:{x:0,y:0,z:0},facing:{x:0,z:1},hp:12,maxHp:12,stage:MODE==='overwick'?1:2,phase:MODE==='overwick'?'hunt':'exposed',phaseTicks:20,attack:null,targetPos:null};
  for(let i=0;i<40;i++) r.render({prev:state,curr:state,alpha:1,events:[],dtMs:i<39?0:16});
  out.checks[MODE+(v2?' v2':' v1')]={calls:gl.info.render.calls,tris:gl.info.render.triangles,tex:gl.info.memory.textures,skinned:(()=>{let n=0;r.scene.traverseVisible(o=>{if(o.isSkinnedMesh)n++});return n})()}; await png('game-'+MODE+(v2?'-v2':'-v1'),c); r.dispose(); out.checks['left '+(v2?'v2':'v1')]=r.tracker.counts(); }
}
out.errs=errs; out.outside=performance.getEntriesByType('resource').map(r=>r.name).filter(n=>!n.startsWith(location.origin)&&!n.startsWith('blob:'+location.origin)); await send('/report',JSON.stringify(out));
}catch(e){await send('/report',JSON.stringify({error:String(e.stack),errs}));}
</script>`;
const mime = { '.js': 'text/javascript', '.json': 'application/json' }; let child; const missing = []; const pngs = {};
const s = createServer((q, a) => {
  if (q.method === 'POST') { let b = ''; q.on('data', (d) => b += d); q.on('end', () => { a.end(); if (q.url.startsWith('/png/')) { const [, , n, k] = q.url.split('/'); pngs[n] = (pngs[n] ?? '') + b; if (k === 'end') writeFileSync(`${O}/threejs-${n}.png`, Buffer.from(pngs[n], 'base64')); return; }
    writeFileSync(`${O}/browser-check-${MODE}.json`, b); console.log(MODE, b, 'missing', missing); clearTimeout(t); child.kill('SIGTERM'); s.close(); s.closeAllConnections(); }); return; }
  if (q.url === '/') { a.setHeader('content-type', 'text/html'); return a.end(page); }
  const u = normalize(q.url.split('?')[0]); try { const d = readFileSync(R + u); a.setHeader('content-type', mime[extname(u)] ?? 'application/octet-stream'); a.end(d); } catch { missing.push(u); a.statusCode = 404; a.end(); }
});
s.keepAliveTimeout = 0;
const prof = process.env.TMPDIR + '/prof-' + MODE + Date.now(); mkdirSync(prof, { recursive: true });
s.listen(0, '127.0.0.1', () => { child = spawn('google-chrome', ['--headless=new', '--no-sandbox', '--no-first-run', '--disable-dev-shm-usage', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--user-data-dir=' + prof, `http://127.0.0.1:${s.address().port}/`], { stdio: 'ignore', env: { ...process.env, HOME: prof } }); });
const t = setTimeout(() => { console.log(MODE, 'TIMEOUT', missing); child.kill('SIGKILL'); process.exit(3); }, 110000);
