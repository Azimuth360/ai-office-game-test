// Checks the V2-2 .web.glb files against the game's own code in Node: V1 poses, tells, palettes, Dob's mirrored head, and the boss parts.
// node --import REPO/tools/three-loader.mjs check-v1-compat.mjs REPO DIR
import * as THREE from 'three';
import { readFileSync } from 'node:fs';
const [repo, dir] = process.argv.slice(2); const at = (p) => import(`file://${repo}/${p}`);
const { parseGlb, inspectGlb } = await at('src/render/assets/index.js');
const { CHARACTERS } = await at('src/art/characters/index.js');
const { JOINTS, PROPORTIONS, applyPose, buildModel, createRig, roundness, secondsOf, solvePose } = await at('src/art/characters/rig.js');
const { buildBoss } = await at('src/art/bosses/index.js');
const webp = () => ({ name: 'EXT_texture_webp', loadTexture: () => Promise.resolve(new THREE.DataTexture(new Uint8Array(4).fill(255), 1, 1)) });
const read = async (id) => { const d = readFileSync(`${dir}/${id}.web.glb`); const b = d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength); inspectGlb(b); return (await parseGlb(b, { plugins: [webp] })).scene; };
let bad = 0; const need = (ok, what) => { if (!ok) { bad += 1; console.log('  FAIL', what); } };
const far = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));
/** Share of triangles whose winding, as three.js will treat it, agrees with their normals after the full transform. */
function facing(mesh) {
  mesh.updateWorldMatrix(true, false); const g = mesh.geometry; const p = g.getAttribute('position'); const n = g.getAttribute('normal'); const ix = g.index;
  const flip = mesh.matrixWorld.determinant() < 0 ? -1 : 1; const nm = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld); let good = 0; const v = [0, 1, 2].map(() => new THREE.Vector3()); const q = new THREE.Vector3(); const e = new THREE.Vector3();
  for (let i = 0; i < ix.count; i += 3) { q.set(0, 0, 0); for (let k = 0; k < 3; k++) { v[k].fromBufferAttribute(p, ix.getX(i + k)).applyMatrix4(mesh.matrixWorld); q.add(e.fromBufferAttribute(n, ix.getX(i + k)).applyMatrix3(nm)); } const c = v[1].clone().sub(v[0]).cross(v[2].clone().sub(v[0])).multiplyScalar(flip); if (c.dot(q) > 0) good += 1; }
  return good / (ix.count / 3);
}
for (const id of ['pipla', 'mox', 'dob', 'fenn', 'gildy']) {
  const T = id[0].toUpperCase() + id.slice(1); const src = await read(id); const scene = src.clone(true); const names = new Map(); scene.traverse((n) => { if (n.name) names.set(n.name, n); });
  const skin = names.get(`SK_${T}`); need(skin?.isSkinnedMesh, 'skinned mesh'); const srcSkin = src.getObjectByName(`SK_${T}`);
  const bones = srcSkin.skeleton.bones.map((b) => names.get(b.name)); skin.bind(new THREE.Skeleton(bones, srcSkin.skeleton.boneInverses), srcSkin.bindMatrix);
  const model = buildModel(CHARACTERS[id].spec(0)); const joints = {}; const rest = {}; let off = 0;
  for (const j of Object.keys(JOINTS)) { joints[j] = names.get(j); joints[j].rotation.order = 'YXZ'; rest[j] = joints[j].position.toArray(); off = Math.max(off, far(rest[j], model.joints[j] ?? [0, 0, 0])); need((joints[j].parent.name === JOINTS[j]) || JOINTS[j] === null, `${j} parent`); }
  need(off < 1e-6, `joints off by ${off}`);
  const v1 = createRig(model, { painted: new THREE.MeshStandardMaterial(), metal: new THREE.MeshStandardMaterial() });
  const v2 = { model: { charId: id, joints: rest, size: { x: PROPORTIONS[id].width, y: PROPORTIONS[id].height, z: 0 } }, joints, root: scene };
  const P = { id: 0, charId: id, action: 'idle', actionTicks: 4, carryingId: null, pumpTicks: 0, stunTicks: 0, invulnTicks: 0, overchargeTicks: 0, vel: { x: 0, y: 0, z: 0 }, facing: { x: 0, z: 1 }, grounded: true };
  const states = { idle: {}, run: { action: 'run', vel: { x: 1, y: 0, z: 5 } }, stunned: { action: 'stunned', stunTicks: 6 }, hurt: { invulnTicks: 40 }, pump: { action: 'pump', carryingId: 9, pumpTicks: 40 }, carry: { action: 'grab', carryingId: 9 }, ko: { action: 'ko' } };
  let worst = 0; let boxOff = 0; const canopy = names.get('SM_Dob_Canopy'); const notes = [];
  for (const [name, over] of Object.entries(states)) for (const still of [false, true]) for (const tick of [7, 101, 230]) {
    const pose = solvePose({ ...P, ...over }, { seconds: secondsOf(tick, 0.5), reducedMotion: still, bomb: null });
    for (const r of [v1, v2]) { applyPose(r, pose); CHARACTERS[id].tell(r, pose, still); }
    v1.root.updateMatrixWorld(true); scene.updateMatrixWorld(true);
    for (const j of Object.keys(JOINTS)) worst = Math.max(worst, far(v1.joints[j].matrixWorld.elements, joints[j].matrixWorld.elements));
    const a = new THREE.Box3(); const b = new THREE.Box3(); const v = new THREE.Vector3();
    v1.root.traverse((m) => { if (m.isMesh) for (let i = 0; i < m.geometry.attributes.position.count; i++) a.expandByPoint(v.fromBufferAttribute(m.geometry.attributes.position, i).applyMatrix4(m.matrixWorld)); });
    for (let i = 0; i < skin.geometry.attributes.position.count; i++) { skin.getVertexPosition(i, v); b.expandByPoint(v.applyMatrix4(skin.matrixWorld)); }
    if (canopy) for (let i = 0; i < canopy.geometry.attributes.position.count; i++) b.expandByPoint(v.fromBufferAttribute(canopy.geometry.attributes.position, i).applyMatrix4(canopy.matrixWorld));
    boxOff = Math.max(boxOff, far([...a.min, a.max.x, a.max.y].slice(0, 2).concat([a.max.x, a.max.y]), [b.min.x, b.min.y, b.max.x, b.max.y]));
    if (canopy && !still && tick === 101 && (name === 'idle' || name === 'stunned')) { const d = canopy.matrixWorld.determinant(); const f = facing(canopy); notes.push(`${name}: canopy det ${d.toFixed(2)}, facing ${(f * 100).toFixed(1)}%`); need(name === 'stunned' ? d < 0 : d > 0, `${name} det ${d}`); need(f > 0.995, `${name} canopy facing ${f}`); }
  }
  need(worst < 1e-5, `pose matrices differ by ${worst}`);
  if (canopy) { need(!canopy.isSkinnedMesh && canopy.parent === joints.pivot_head && far(canopy.position.toArray(), [0, 0, 0]) < 1e-6 && canopy.material.name === 'M_Dob', 'canopy rigid on the joint'); }
  // The head outline, with V1's own measure, and the palette masks.
  const heads = []; if (canopy) heads.push(canopy.geometry); else { const g = skin.geometry; const hi = srcSkin.skeleton.bones.findIndex((b) => b.name === 'pivot_head'); const arr = []; for (let i = 0; i < g.attributes.position.count; i++) if (g.attributes.skinIndex.getX(i) === hi) arr.push(g.attributes.position.getX(i), g.attributes.position.getY(i), g.attributes.position.getZ(i)); const h = new THREE.BufferGeometry(); h.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3)); heads.push(h); }
  const ball = roundness(heads); need(ball < 0.8, `head roundness ${ball}`);
  const mask = { red: 0, green: 0, blue: 0, black: 0, other: 0 }; for (const m of [skin, canopy].filter(Boolean)) { const c = m.geometry.getAttribute('color'); need(c && c.count === m.geometry.attributes.position.count, 'mask'); for (let i = 0; i < c.count; i++) { const k = [c.getX(i), c.getY(i), c.getZ(i)].map((x) => Math.round(x * 1000) / 1000).join(); mask[{ '1,0,0': 'red', '0,1,0': 'green', '0,0,1': 'blue', '0,0,0': 'black' }[k] ?? 'other'] += 1; } }
  need(mask.other === 0 && mask.red && mask.green && mask.blue, 'mask colours');
  console.log(id, `joints off ${(off * 1000).toFixed(6)} mm, pose off ${(worst * 1000).toFixed(6)} mm, outline vs V1 within ${(boxOff * 100).toFixed(1)} cm, head roundness ${ball.toFixed(3)}, skin facing ${(facing(skin) * 100).toFixed(1)}%, mask ${JSON.stringify(mask)}`, notes.join('; '));
}
for (const id of ['overwick', 'grandwick']) {
  const T = id[0].toUpperCase() + id.slice(1); const s = await read(id); const m = buildBoss(id); let off = 0; let faces = 1; s.updateMatrixWorld(true); m.root.updateMatrixWorld(true); const mats = new Set();
  m.stages.forEach((st, k) => { const i = k + 1; const hov = m.hoverMeshes[k]; const body = st.root.children.find((c) => c.userData.part === 'body');
    for (const [q, v1] of [['Body', body], ['EyeOpen', st.eyeOpen[0]], ['EyeClosed', st.eyeClosed[0]], ['Cap', st.normalCaps[0]], ['HoverCap', hov]]) { const v2 = s.getObjectByName(`SM_${T}_S${i}_${q}`); need(v2?.isMesh, `${q} ${i}`); mats.add(v2.material); off = Math.max(off, far(v2.getWorldPosition(new THREE.Vector3()).toArray(), v1.getWorldPosition(new THREE.Vector3()).toArray())); faces = Math.min(faces, facing(v2)); }
    need(s.getObjectByName(`SM_${T}_S${i}_Cap`).geometry === s.getObjectByName(`SM_${T}_S${i}_HoverCap`).geometry, 'cap geometry is shared');
    st.exposedRoot.children.filter((c) => c !== hov).forEach((f) => { const n = `pivot_flame${f.name.includes('flameA') ? '_A' : f.name.includes('flameB') ? '_B' : ''}_${i}`; const p = s.getObjectByName(n); need(p, n); off = Math.max(off, far(p.getWorldPosition(new THREE.Vector3()).toArray(), f.getWorldPosition(new THREE.Vector3()).toArray())); }); });
  need(off < 1e-6, `parts off by ${off}`); need(mats.size === 1, `${mats.size} materials`); need(faces > 0.99, `facing ${faces}`);
  console.log(id, `15 parts and all flame pivots within ${(off * 1000).toFixed(6)} mm of V1, one material, facing at least ${(faces * 100).toFixed(1)}%`);
}
console.log('COMPAT FAILURES', bad); process.exitCode = bad ? 1 : 0;
