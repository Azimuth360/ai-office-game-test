// Loads the final .web.glb files in headless Chrome with the game's own vendored three.js and GLTFLoader (read only from main-check),
// FR_MAIN is the path of a checkout of the game. It drives Tuggs with V1's solvePose and applyPose, and saves screenshots. FR_MAIN=... TMPDIR=... node browser-check.mjs ASSET_DIR OUT_DIR
import { createServer } from 'node:http'; import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'; import { spawn } from 'node:child_process'; import { extname, normalize } from 'node:path';
const R = process.env.FR_MAIN; const [G, O] = process.argv.slice(2); mkdirSync(O, { recursive: true });
const FILES = ['bomb-tier1', 'bomb-tier2', 'bomb-tier3', 'mossgear-floor', 'mossgear-wall', 'crate', 'mossgear-pillar', 'tuggs'];
const map = /<script type="importmap">.*?<\/script>/.exec(readFileSync(R + '/index.html', 'utf8'))[0];
const page = `<!doctype html><meta charset=utf-8>${map}<script type=module>
const errs=[]; addEventListener('unhandledrejection',e=>errs.push(String(e.reason))); const ce=console.error; console.error=(...a)=>{errs.push(a.join(' '));ce(...a)}; const cw=console.warn; console.warn=(...a)=>{errs.push('warn '+a.join(' '));cw(...a)};
let retries=0; const send=async(p,b)=>{for(let k=0;;k++){try{return await fetch(p,{method:'POST',body:b})}catch(e){if(k>=4)throw e;retries++;await new Promise(r=>setTimeout(r,200))}}};
try{
const THREE=await import('three'); const {GLTFLoader}=await import('./vendor/three/examples/jsm/loaders/GLTFLoader.js'); const {clone}=await import('./vendor/three/examples/jsm/utils/SkeletonUtils.js');
const T=await import('./src/art/characters/tuggs.js'); const rig=await import('./src/art/characters/rig.js'); const B=await import('./src/art/bombs.js');
const W=1280,H=720; const gl=new THREE.WebGLRenderer({antialias:true,preserveDrawingBuffer:true}); gl.setSize(W,H,false); gl.shadowMap.enabled=true;
const out={rev:THREE.REVISION,files:{},checks:{}}; const A={};
await Promise.all(${JSON.stringify(FILES)}.map(async f=>{const g=await new GLTFLoader().parseAsync(await (await fetch('./assets/'+f+'.web.glb')).arrayBuffer(),''); A[f]=g.scene;}));
for(const f in A){const box=new THREE.Box3().setFromObject(A[f],true); const names=[]; let tex=0,tris=0,ms=0; A[f].traverse(o=>{if(o.name)names.push(o.name); if(o.isMesh){ms++;o.castShadow=o.receiveShadow=true;tris+=o.geometry.index.count/3;for(const k of ['map','normalMap','roughnessMap','metalnessMap','aoMap','emissiveMap'])if(o.material[k]?.image?.width)tex++;}}); out.files[f]={meshes:ms,tris,names,mapsPerMesh:tex/ms,size:box.getSize(new THREE.Vector3()).toArray().map(v=>+v.toFixed(3))};}
// Palette from the mask, as the game would do at load.
function tuggs2(p){const s=clone(A.tuggs); const sk=s.getObjectByName('SK_Tuggs'); const pal=T.PALETTES[p]; const b=new THREE.Color(pal.body),t=new THREE.Color(pal.trim); const g=sk.geometry.clone(); const c=g.getAttribute('color'); const a=new Float32Array(c.count*3);
 for(let i=0;i<c.count;i++){const r=c.getX(i),q=c.getY(i),z=c.getZ(i); a[i*3]=r*b.r+q*t.r+z;a[i*3+1]=r*b.g+q*t.g+z;a[i*3+2]=r*b.b+q*t.b+z;} g.setAttribute('color',new THREE.BufferAttribute(a,3)); sk.geometry=g; sk.material=sk.material.clone(); sk.material.vertexColors=true; sk.frustumCulled=false;
 const joints={}; for(const n of Object.keys(rig.JOINTS)){const o=s.getObjectByName(n); if(!o)throw new Error('no joint '+n); o.rotation.order='YXZ'; joints[n]=o;} return {root:s,joints,model:{joints:Object.fromEntries(Object.entries(joints).map(([n,o])=>[n,o.position.toArray()]))}};}
const v1m=p=>rig.buildModel(T.spec(p)); const mats={painted:new THREE.MeshStandardMaterial({vertexColors:true,roughness:.55}),metal:new THREE.MeshStandardMaterial({vertexColors:true,roughness:.35,metalness:.6})};
function tuggs1(p){return rig.createRig(v1m(p),mats);}
{const m=v1m(0),a=tuggs2(0); out.checks.jointError=Math.max(...Object.keys(rig.JOINTS).filter(n=>n!=='fr_char_root').map(n=>new THREE.Vector3(...m.joints[n]).distanceTo(new THREE.Vector3(...a.model.joints[n])))); a.root.updateMatrixWorld(true); out.checks.carryAnchor=a.joints.pivot_carry_anchor.getWorldPosition(new THREE.Vector3()).toArray().map(v=>+v.toFixed(4));}
function world(env){const s=new THREE.Scene(); s.background=new THREE.Color('#8ED4FF'); s.add(new THREE.HemisphereLight('#8ED4FF','#3D6E48',env?.6:1.15)); const k=new THREE.DirectionalLight('#FFF2D6',2.2); k.position.set(9,16,7); k.castShadow=true; k.shadow.mapSize.set(2048,2048); Object.assign(k.shadow.camera,{left:-9,right:9,top:9,bottom:-9}); s.add(k);
 if(env){const e=new THREE.Scene(); const sph=new THREE.SphereGeometry(10,24,12); const col=new Float32Array(sph.attributes.position.count*3); const sky=new THREE.Color('#D6ECFF'),gr=new THREE.Color('#5E7F62'); for(let i=0;i<col.length/3;i++){const c=gr.clone().lerp(sky,THREE.MathUtils.smoothstep(sph.attributes.position.getY(i)/10,-.25,.4)); c.toArray(col,i*3);} sph.setAttribute('color',new THREE.BufferAttribute(col,3)); e.add(new THREE.Mesh(sph,new THREE.MeshBasicMaterial({vertexColors:true,side:THREE.BackSide}))); const w=new THREE.Mesh(new THREE.SphereGeometry(2.2,12,8),new THREE.MeshBasicMaterial({color:new THREE.Color(9,8.4,7)})); w.position.set(4,7,3); e.add(w); s.environment=new THREE.PMREMGenerator(gl).fromScene(e,.03).texture; s.environmentIntensity=.6;} return s;}
const put=(s,o,x,y,z,yaw=0)=>{o.position.set(x,y,z);o.rotation.y=yaw;s.add(o);return o}; const part=(f,n)=>{const o=A[f].getObjectByName(n).clone();return o};
const cam=(t,d,p,fov=35)=>{const c=new THREE.PerspectiveCamera(fov,W/H,.1,100);const a=p*Math.PI/180;c.position.set(t[0],t[1]+Math.sin(a)*d,t[2]+Math.cos(a)*d);c.lookAt(...t);return c};
const shoot=async(n,s,c)=>{gl.render(s,c);out.checks[n]={calls:gl.info.render.calls,tris:gl.info.render.triangles};const d=gl.domElement.toDataURL('image/png').split(',')[1]; for(let i=0;i<d.length;i+=60000) await send('/png/'+n+'/'+(i+60000>=d.length?'end':'part'),d.slice(i,i+60000));};
function arena(env){const s=world(env); const inst=(f,ps)=>{const m=A[f].getObjectByProperty('isMesh',true); const i=new THREE.InstancedMesh(m.geometry,m.material,ps.length); i.castShadow=f!=='mossgear-floor';i.receiveShadow=true; ps.forEach((p,k)=>{i.setMatrixAt(k,new THREE.Matrix4().makeTranslation(...p)); if(f==='mossgear-floor'){const a=new THREE.Color('#4FAF5B'),b=new THREE.Color('#449C50'); i.setColorAt(k,((p[0]+p[2])/2)&1?new THREE.Color(b.r/a.r,b.g/a.g,b.b/a.b):new THREE.Color(1,1,1));}}); s.add(i);};
 const fl=[];for(let x=-6;x<6;x+=2)for(let z=-4;z<4;z+=2)fl.push([x,-.1,z]); inst('mossgear-floor',fl); inst('mossgear-wall',[-6,-4,-2,0,2,4].map(x=>[x,0,-6]));
 put(s,part('crate','SM_Crate_Wood'),-1.2,.5,-1.4);put(s,part('crate','SM_Crate_Wood_Dmg1'),-2.6,.5,-1.4);put(s,A['mossgear-pillar'].clone(),2.6,1.5,-2.4);
 const b=(t,x,z)=>{const o=A['bomb-tier'+t].clone();o.getObjectByName('pivot_remote').visible=false;put(s,o,x,[0,.32,.5,.75][t],z)};b(1,1.4,-.4);b(2,1,-3);b(3,-3.6,-3.2);
 const t=tuggs2(0);put(s,t.root,.2,0,-1.2,.25);const u=tuggs2(1);put(s,u.root,-1,1.5,-4.8,-.3);return s;}
await shoot('arena-v1-lights',arena(false),cam([-.2,.5,-2.3],9.8,50)); await shoot('arena-environment-light',arena(true),cam([-.2,.5,-2.3],9.8,50));
// V1 on the left of each pair, V2 on the right; the same poses from V1's own code.
{const s=world(true); s.add(Object.assign(new THREE.Mesh(new THREE.PlaneGeometry(40,40).rotateX(-Math.PI/2),new THREE.MeshStandardMaterial({color:'#7B8790',roughness:.95})),{receiveShadow:true}));
 const P={charId:'tuggs',id:0,facing:{x:0,z:1},vel:{x:0,y:0,z:0},grounded:true}; const poses=[{...P},{...P,vel:{x:0,y:0,z:6},action:'run'},{...P,action:'stunned',stunTicks:20},{...P,carryingId:3,action:'pump',pumpTicks:40}];
 poses.forEach((p,i)=>{const pose=rig.solvePose(p,{seconds:.31}); const a=tuggs1(0),b=tuggs2(0); for(const [r,dx] of [[a,-.55],[b,.55]]){rig.applyPose(r,pose);r.root.position.set((i-1.5)*2.35+dx,0,0);r.root.rotation.y=.35;r.root.traverse(o=>{if(o.isMesh)o.castShadow=true});s.add(r.root);} let bad=0;b.root.updateMatrixWorld(true);b.root.traverse(o=>{if(!o.matrixWorld.elements.every(Number.isFinite))bad++}); out.checks['pose'+i]={bad,action:p.action??'idle'};});
 await shoot('tuggs-v1-v2-poses',s,cam([0,.5,0],11.5,14,26));}
out.retries=retries; out.errs=errs; out.outside=performance.getEntriesByType('resource').map(r=>r.name).filter(n=>!n.startsWith(location.origin)&&!n.startsWith('blob:'+location.origin)); await send('/report',JSON.stringify(out));
}catch(e){await send('/report',JSON.stringify({error:String(e.stack),errs}));}
</script>`;
const mime = { '.js': 'text/javascript', '.json': 'application/json' }; let child; const missing = []; const pngs = {};
const s = createServer((q, a) => {
  if (q.method === 'POST') { let b = ''; q.on('data', (d) => b += d); q.on('end', () => { a.end(); if (q.url.startsWith('/png/')) { const [, , n, k] = q.url.split('/'); pngs[n] = (pngs[n] ?? '') + b; if (k === 'end') writeFileSync(`${O}/threejs-${n}.png`, Buffer.from(pngs[n], 'base64')); return; }
    writeFileSync(O + '/browser-check.json', b); const r = JSON.parse(b); console.log(JSON.stringify({ error: r.error, checks: r.checks, errs: r.errs, outside: r.outside, retries: r.retries })); for (const [k, v] of Object.entries(r.files ?? {})) console.log(k, v.meshes, v.tris, 'maps', v.mapsPerMesh, v.size.join(' x '), v.names.length, 'names');console.log('missing', missing); clearTimeout(t); child.kill('SIGTERM'); s.close(); s.closeAllConnections(); }); return; }
  if (q.url === '/') { a.setHeader('content-type', 'text/html'); return a.end(page); }
  const u = normalize(q.url.split('?')[0]); try { const d = readFileSync(u.startsWith('/assets/') ? G + u.slice(7) : R + u); a.setHeader('content-type', mime[extname(u)] ?? 'application/octet-stream'); a.end(d); } catch { missing.push(u); a.statusCode = 404; a.end(); }
});
s.keepAliveTimeout = 0; // software rendering blocks the page for seconds
const prof = process.env.TMPDIR + '/prof' + Date.now(); mkdirSync(prof, { recursive: true });
s.listen(0, '127.0.0.1', () => { child = spawn('google-chrome', ['--headless=new', '--no-sandbox', '--no-first-run', '--disable-dev-shm-usage', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--user-data-dir=' + prof, `http://127.0.0.1:${s.address().port}/`], { stdio: 'ignore', env: { ...process.env, HOME: prof } }); });
const t = setTimeout(() => { console.log('TIMEOUT', missing); child.kill('SIGKILL'); process.exit(3); }, 90000);
