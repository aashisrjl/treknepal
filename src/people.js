// Real, skinned people: Quaternius "Universal Base Characters" (CC0), packed by tools/pack_characters.py.
// The bodies come with photo-based skin, eyes and hair but no clothes or animation, so:
//  - clothes are shells grown from the body mesh itself (jacket, trousers, boots, gloves), skinned to the same
//    skeleton so they bend exactly with it;
//  - the skeleton is posed every frame from the same procedural gait the rest of the game uses
//    (animatePerson drives an invisible joint rig; poseBody copies it onto the bones).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { fetchAsset } from './assets.js';

const T = {}; // templates: he, she

export async function loadPeople() {
  const loader = new GLTFLoader();
  await Promise.all(['he', 'she'].map(async (who) => {
    try {
      const buf = await (await fetchAsset(`assets/chars/${who}.glb`)).arrayBuffer();
      const gltf = await loader.parseAsync(buf, '');
      T[who] = prepare(gltf.scene);
    } catch (e) { console.warn(`Character ${who} unavailable, using the built-in body.`, e); }
  }));
  return !!(T.he && T.she);
}
export const hasPeople = () => !!(T.he && T.she);

const HIP_Y = 0.92; // the game's rig has its hip joints here (metres, before a person's own scale)
const ARM = ['clavicle', 'upperarm', 'lowerarm', 'hand'];
const v3 = () => new THREE.Vector3(), q4 = () => new THREE.Quaternion();

function prepare(scene) {
  const holder = new THREE.Group();
  holder.add(scene);
  let body = null, hair = null; const extras = [];
  scene.traverse((o) => {
    if (!o.isSkinnedMesh) return;
    o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats) { m.metalness = 0; m.envMapIntensity = 0.7; if (m.name.includes('Hair')) { m.side = THREE.DoubleSide; m.alphaTest = 0.4; m.transparent = false; } }
    if (o.name === 'Hair') hair = o;
    else if (!body || o.geometry.attributes.position.count > body.geometry.attributes.position.count) { if (body) extras.push(body); body = o; }
    else extras.push(o);
  });
  const skin = body.material;
  skin.roughness = 1; // the roughness map carries it
  const bones = {}; body.skeleton.bones.forEach((b) => { bones[b.name] = b; });

  // scale to the game's proportions and face +z
  holder.updateMatrixWorld(true);
  const wp = (n) => bones[n].getWorldPosition(v3());
  const s = HIP_Y / wp('thigh_l').y;
  holder.scale.setScalar(s);
  holder.updateMatrixWorld(true);
  if (wp('ball_l').z < wp('foot_l').z) { holder.rotation.y = Math.PI; holder.updateMatrixWorld(true); }

  // rest data, all in the holder's parent space (= the person's body group)
  const order = []; scene.traverse((o) => { if (o.isBone) order.push(o); });
  const rest = new Map();
  for (const b of order) {
    rest.set(b, { W0: b.getWorldQuaternion(q4()), P: b.getWorldPosition(v3()), local: b.position.clone() });
  }
  const top = order[0];
  const topParentW = top.parent.getWorldQuaternion(q4());
  const pelvis = bones.pelvis;
  const pelvisParentInv = pelvis.parent.matrixWorld.clone().invert();

  // straighten the A-pose arms to hang down (the game's rig rests with arms at the sides)
  const straight = new Map();
  for (const side of ['l', 'r']) {
    const up = rest.get(bones['upperarm_' + side]).P, lo = rest.get(bones['lowerarm_' + side]).P;
    const dir = lo.clone().sub(up).normalize();
    const A = q4().setFromUnitVectors(dir, new THREE.Vector3(0, -1, 0));
    const sub = []; bones['upperarm_' + side].traverse((o) => { if (o.isBone) sub.push(o); });
    for (const b of sub) straight.set(b, A.clone().multiply(rest.get(b).W0));
  }

  // which side is the character's left: the game's rig puts arms[0]/legs[0] on -x
  const leftIsNeg = rest.get(bones.upperarm_l).P.x < 0;
  const idx = (side) => ((side === 'l') === leftIsNeg ? 0 : 1);

  // regions for clothes, by the bone each vertex follows most, in rest pose
  const g = body.geometry, pos = g.attributes.position, si = g.attributes.skinIndex, sw = g.attributes.skinWeight;
  const boneName = body.skeleton.bones.map((b) => b.name);
  const vReg = new Array(pos.count), vY = new Float32Array(pos.count), vZ = new Float32Array(pos.count);
  const tmp = v3();
  const footY = rest.get(bones.foot_l).P.y, neckY = rest.get(bones.neck_01).P.y, pelvY = rest.get(pelvis).P.y;
  const headPts = [];
  for (let i = 0; i < pos.count; i++) {
    let best = 0, bw = -1;
    for (let k = 0; k < 4; k++) { const w = sw.getComponent(i, k); if (w > bw) { bw = w; best = si.getComponent(i, k); } }
    const n = boneName[best];
    tmp.fromBufferAttribute(pos, i).applyMatrix4(body.matrixWorld);
    vY[i] = tmp.y; vZ[i] = tmp.z;
    vReg[i] = n;
    if (n === 'Head') headPts.push(tmp.clone());
  }
  const box = new THREE.Box3().setFromPoints(headPts);
  const headC = box.getCenter(v3()), headR = Math.max(box.max.x - box.min.x, box.max.z - box.min.z) / 2;
  const has = (n, list) => list.some((p) => n.startsWith(p));
  const inJacket = (i) => {
    const n = vReg[i];
    if (has(n, ['spine', 'clavicle', 'upperarm', 'lowerarm'])) return true;
    if (n === 'neck_01') return vY[i] < neckY + 0.03;
    if (n === 'pelvis' || n.startsWith('thigh')) return vY[i] > pelvY - 0.1;
    return false;
  };
  const inPants = (i) => { const n = vReg[i]; return n === 'pelvis' || has(n, ['thigh', 'calf']) || (n.startsWith('foot') && vY[i] > footY + 0.02); };
  const inBoots = (i) => { const n = vReg[i]; return has(n, ['foot', 'ball']) || (n.startsWith('calf') && vY[i] < footY + 0.17); };
  const inHands = (i) => has(vReg[i], ['hand', 'index', 'middle', 'ring', 'pinky', 'thumb']);
  const tri = (test) => {
    const ix = g.index.array, out = [];
    for (let t = 0; t < ix.length; t += 3) {
      const a = ix[t], b = ix[t + 1], c = ix[t + 2];
      if ((test(a) + test(b) + test(c)) >= 2) out.push(a, b, c);
    }
    return out;
  };
  const regions = { jacket: tri(inJacket), pants: tri(inPants), boots: tri(inBoots), hands: tri(inHands) };

  // chest depth, so packs and straps sit on the back and chest
  let backZ = 0, frontZ = 0;
  const chestY = rest.get(bones.spine_03).P.y;
  for (let i = 0; i < pos.count; i++) {
    if (vReg[i].startsWith('spine') && Math.abs(vY[i] - chestY) < 0.12) { backZ = Math.min(backZ, vZ[i]); frontZ = Math.max(frontZ, vZ[i]); }
  }
  const geoScale = new THREE.Vector3().setFromMatrixScale(body.matrixWorld).x; // metres per geometry unit

  return {
    holder, body, hair, extras, skin, bones, order, rest, straight, topParentW, pelvisParentInv, pelvis, idx,
    regions, geoScale, headC, headR, backZ, frontZ, shells: new Map(),
    joint: (n) => rest.get(bones[n]).P.clone(),
  };
}

// A shell of the body: chosen triangles pushed out along the normals by `off` metres.
function shellGeo(t, region, off, puff = 0) {
  const key = region + ':' + off + ':' + puff;
  if (t.shells.has(key)) return t.shells.get(key);
  const src = t.body.geometry, g = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'uv', 'skinIndex', 'skinWeight']) if (src.attributes[name]) g.setAttribute(name, src.attributes[name].clone());
  const p = g.attributes.position, n = g.attributes.normal, d = off / t.geoScale;
  for (let i = 0; i < p.count; i++) {
    // down jackets bulge in baffles: a little ripple in the offset
    const k = puff ? 1 + puff * Math.sin(p.getY(i) * t.geoScale * 52) : 1;
    p.setXYZ(i, p.getX(i) + n.getX(i) * d * k, p.getY(i) + n.getY(i) * d * k, p.getZ(i) + n.getZ(i) * d * k);
  }
  g.setIndex(t.regions[region]);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  t.shells.set(key, g);
  return g;
}

const _hair = new Map();
function hairMat(m, color) {
  const key = m.uuid + ':' + color;
  if (!_hair.has(key)) { const h = m.clone(); h.color.set(color); h.roughness = 0.6; _hair.set(key, h); }
  return _hair.get(key);
}

const _clothTex = new Map();
// The game's fabric textures were drawn for small parts; on a whole-body UV atlas they need tiling.
function tiled(mat, rep) {
  const key = mat.uuid + ':' + rep;
  if (_clothTex.has(key)) return _clothTex.get(key);
  const m = mat.clone();
  for (const k of ['map', 'normalMap', 'roughnessMap']) {
    if (m[k]) { m[k] = m[k].clone(); m[k].repeat.set(rep, rep); m[k].wrapS = m[k].wrapT = THREE.RepeatWrapping; m[k].needsUpdate = true; }
  }
  m.side = THREE.FrontSide;
  _clothTex.set(key, m);
  return m;
}

// Builds a dressed, skinned body. `clothes`: { jacket, jacketOff, puff, pants, boots, gloves } (materials).
export function makeBody(who, clothes) {
  const t = T[who];
  const root = SkeletonUtils.clone(t.holder);
  let body = null; const map = {};
  root.traverse((o) => {
    if (o.isSkinnedMesh && o.geometry === t.body.geometry) body = o;
    if (o.isBone) map[o.name] = o;
  });
  const add = (region, mat, off, puff) => {
    const m = new THREE.SkinnedMesh(shellGeo(t, region, off, puff), mat);
    m.bind(body.skeleton, body.bindMatrix);
    m.position.copy(body.position); m.quaternion.copy(body.quaternion); m.scale.copy(body.scale);
    m.castShadow = m.receiveShadow = true; m.frustumCulled = false;
    body.parent.add(m);
    return m;
  };
  add('pants', tiled(clothes.pants, 9), 0.008);
  add('boots', clothes.boots, 0.018);
  add('jacket', tiled(clothes.jacket, clothes.puff ? 7 : 9), clothes.jacketOff, clothes.puff || 0);
  if (clothes.gloves) add('hands', clothes.gloves, 0.004);
  if (clothes.hideHair) root.traverse((o) => { if (o.name === 'Hair') o.visible = false; });
  // the hair textures are grey, meant to be tinted: give each person their hair colour
  if (clothes.hairColor !== undefined) root.traverse((o) => {
    if (!o.isSkinnedMesh) return;
    const m = o.material;
    if (m && m.name && m.name.includes('Hair')) o.material = hairMat(m, clothes.hairColor);
  });
  const bones = t.order.map((b) => map[b.name]);
  return { root, t, bones, map };
}

// Copies the invisible rig's joint rotations onto the skeleton (see the header comment).
const _V = new Map(), _W = new Map(), _e = new THREE.Euler(), _q = q4(), _q2 = q4(), _p = v3();
export function poseBody(sb, p) {
  const t = sb.t, L = p.legs, A = p.arms;
  const D = (n) => {
    switch (n) {
      case 'pelvis': return p.hips.rotation;
      case 'spine_01': return p.spine.rotation;
      case 'spine_03': return p.chest.rotation;
      case 'neck_01': return p.neck.rotation;
      case 'thigh_l': return L[t.idx('l')].hip.rotation; case 'thigh_r': return L[t.idx('r')].hip.rotation;
      case 'calf_l': return L[t.idx('l')].knee.rotation; case 'calf_r': return L[t.idx('r')].knee.rotation;
      case 'foot_l': return L[t.idx('l')].ankle.rotation; case 'foot_r': return L[t.idx('r')].ankle.rotation;
      case 'upperarm_l': return A[t.idx('l')].sh.rotation; case 'upperarm_r': return A[t.idx('r')].sh.rotation;
      case 'lowerarm_l': return A[t.idx('l')].elbow.rotation; case 'lowerarm_r': return A[t.idx('r')].elbow.rotation;
      case 'hand_l': return A[t.idx('l')].wrist.rotation; case 'hand_r': return A[t.idx('r')].wrist.rotation;
      default: return null;
    }
  };
  for (let i = 0; i < t.order.length; i++) {
    const tb = t.order[i], b = sb.bones[i], r = t.rest.get(tb);
    const parentV = _V.get(tb.parent) || null;
    const V = (_V.get(tb) || q4());
    if (parentV) V.copy(parentV); else V.identity();
    const d = D(tb.name);
    if (d) V.multiply(_q.setFromEuler(_e.set(d.x, d.y, d.z, d.order)));
    _V.set(tb, V);
    const W = (_W.get(tb) || q4()).copy(V).multiply(t.straight.get(tb) || r.W0);
    _W.set(tb, W);
    const PW = _W.get(tb.parent) || t.topParentW;
    b.quaternion.copy(_q2.copy(PW).invert().multiply(W));
  }
  // pelvis bob and sway, in metres of the rig
  const pr = t.rest.get(t.pelvis);
  _p.set(pr.P.x + p.hips.position.x, pr.P.y + (p.hips.position.y - p.hipY), pr.P.z + p.hips.position.z).applyMatrix4(t.pelvisParentInv);
  sb.map.pelvis.position.copy(_p);
}

export const template = (who) => T[who];
