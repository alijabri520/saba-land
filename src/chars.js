/* SABA LAND — Mixamo character pack (lite GLBs, unified bone names).
 *
 * Every file in assets/characters/ carries the same rig contract:
 *   - bone names without the exporter's numeric suffix: mixamorig:RightHand, mixamorig:Head, ...
 *   - 8 clips: Idle_2_fbx (the real standing pose), Rifle_Idle, Rifle_Aiming_Idle, Rifle_Walk,
 *     Reloading, Firing_Rifle, Aiming_Gun_fbx, Block_With_Rifle_fbx
 *   - materials authored without the plastic sheen (metalness 0, roughness 0.85 enforced here too)
 *
 * The roles, display names and target heights come from assets/characters/characters.json; no file
 * name is hard-coded in game code.
 */
import * as THREE from '../lib/three.module.js';
import { clone as skeletonClone } from '../lib/utils/SkeletonUtils.js';

const DIR = 'assets/characters/';
const DEFAULT_CLIP = 'Idle_2_fbx';

let loaderGetter = null;
let manifest = null;
const manifestWaiters = [];
const cache = new Map();      // id -> { scene, clips, height }
const metaIndex = new Map();  // id -> manifest entry (characters + pedestrians)

export function initChars(getLoader) {
  loaderGetter = getLoader;
  fetch(DIR + 'characters.json').then((r) => r.json()).then((j) => {
    manifest = j;
    metaIndex.clear();
    for (const c of (j.characters || [])) metaIndex.set(c.id, c);
    for (const c of (j.pedestrians || [])) metaIndex.set(c.id, c);   // v1.7 puts the 17 street shapes here
    while (manifestWaiters.length) manifestWaiters.shift()(manifest);
  }).catch((e) => { window.__charsManifestErr = String(e); manifest = { characters: [] }; while (manifestWaiters.length) manifestWaiters.shift()(manifest); });
}

export function charsReady(cb) {
  if (manifest) cb(manifest); else manifestWaiters.push(cb);
}

export function charMeta(id) { return metaIndex.get(id) || null; }

/* the 17 street shapes from characters.json v1.7 (men, children, women, two elders) */
export function charPeds() { return (manifest && manifest.pedestrians) || []; }

export function charIds(role) {
  const list = (manifest && manifest.characters) || [];
  return list.filter((c) => !role || c.role === role).map((c) => c.id);
}

/* ---- material pass: kill the plastic sheen ---------------------------------------------- */
function matte(root) {
  const seen = new Set();
  root.traverse((m) => {
    if (!m.isMesh) return;
    const fix = (mat) => {
      if (!mat || seen.has(mat)) return mat;
      seen.add(mat);
      mat.metalness = 0;
      mat.roughness = 0.85;
      mat.metalnessMap = null;          // the exporter's metallicRoughness map is what made it shine
      mat.roughnessMap = null;
      if ('envMapIntensity' in mat) mat.envMapIntensity = 0.35;
      mat.needsUpdate = true;
      return mat;
    };
    m.material = Array.isArray(m.material) ? m.material.map(fix) : fix(m.material);
    m.castShadow = true;
    m.receiveShadow = true;
  });
}

/* ---- load + cache one file --------------------------------------------------------------- */
function loadChar(id, cb) {
  const meta = charMeta(id);
  if (!meta) { console.warn('chars: unknown id', id); cb(null); return; }
  const hit = cache.get(id);
  if (hit) { cb(hit); return; }
  const loader = loaderGetter && loaderGetter();
  if (!loader) { cb(null); return; }
  loader.load(DIR + meta.file.replace(/^lite\//, ''), (gltf) => {
    const clips = {};
    for (const c of gltf.animations || []) clips[c.name] = c;
    const rec = { scene: gltf.scene, clips, meta };
    cache.set(id, rec);
    cb(rec);
  }, undefined, (e) => { window.__charsLoadErr = id + ': ' + e; console.warn('chars load failed', id, e); cb(null); });
}

/* Mixamo rigs keep the armature at 0.01 scale; measure from the skeleton so the height is exact.
 * The Head bone sits at ~0.86 of total height, the lowest bone is an ankle/toe. */
function fitHeight(inner, want) {
  inner.updateMatrixWorld(true);
  const v = new THREE.Vector3();
  let head = 0, lo = 1e9;
  inner.traverse((o) => {
    if (!o.isBone) return;
    o.getWorldPosition(v);
    if (/head$/i.test(o.name.replace(/^mixamorig:?/i, ''))) head = v.y;
    if (v.y < lo) lo = v.y;
  });
  let sc = 1;
  if (head > 0.05 && lo < head) {
    const modelH = (head - lo) / 0.86;
    sc = want / modelH;
  } else {
    const bb = new THREE.Box3().setFromObject(inner);
    const h = bb.getSize(v).y || 1;
    sc = want / h;
    lo = bb.min.y;
  }
  inner.scale.setScalar(sc);
  inner.position.y = -lo * sc;
  // plant the soles: skinned bounds at the final scale, the lowest bone is never the sole
  inner.updateMatrixWorld(true);
  let sole = 1e9;
  const tb = new THREE.Box3();
  inner.traverse((o) => {
    if (!o.isSkinnedMesh) return;
    o.computeBoundingBox();
    if (!o.boundingBox) return;
    tb.copy(o.boundingBox).applyMatrix4(o.matrixWorld);
    if (tb.min.y < sole) sole = tb.min.y;
  });
  if (isFinite(sole) && Math.abs(sole) < 1.5) inner.position.y -= sole;
  return sc;
}

export function charBone(root, suffix) {
  let found = null;
  const re = new RegExp(suffix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$', 'i');
  root.traverse((o) => {
    if (found || !o.isBone) return;
    const n = o.name.replace(/^mixamorig\d*:?/i, '');
    if (re.test(n)) found = o;
  });
  return found;
}

/* cb(root, mixer, actions) — root is a Group whose origin is between the feet.
 * opts: { height, rotY, clip } */
export function charInstance(id, opts, cb) {
  opts = opts || {};
  charsReady(() => loadChar(id, (rec) => {
    if (!rec) { if (cb) cb(null, null, null); return; }
    const inner = skeletonClone(rec.scene);
    const want = opts.height || (rec.meta && rec.meta.height_m) || 1.72;
    const sc = fitHeight(inner, want);
    inner.rotation.y = (opts.rotY || 0);
    matte(inner);
    const root = new THREE.Group();
    root.name = 'char:' + id;
    root.add(inner);
    root.userData.id = id;
    root.userData.meta = rec.meta;
    root.userData.height = want;
    root.userData.scaleApplied = sc;
    const mixer = new THREE.AnimationMixer(inner);
    const actions = {};
    for (const [name, clip] of Object.entries(rec.clips)) actions[name] = mixer.clipAction(clip);
    const metaClip = (rec.meta && rec.meta.default_clip) || DEFAULT_CLIP;
    const first = actions[opts.clip || metaClip] || actions[metaClip] || actions[DEFAULT_CLIP] || Object.values(actions)[0];
    if (first) { first.play(); first.setEffectiveWeight(1); }
    root.userData.mixer = mixer;
    root.userData.actions = actions;
    root.userData.current = opts.clip || DEFAULT_CLIP;
    if (cb) cb(root, mixer, actions);
  }));
}

export function charPlay(root, name, fade) {
  const a = root && root.userData && root.userData.actions;
  if (!a || !a[name] || root.userData.current === name) return false;
  const prev = a[root.userData.current];
  const next = a[name];
  next.reset();
  next.setEffectiveWeight(1);
  next.play();
  if (prev && fade !== 0) prev.crossFadeTo(next, fade || 0.25, false);
  else if (prev) prev.stop();
  root.userData.current = name;
  return true;
}

/* Attach a weapon to the right hand bone. The bone carries the rig's 0.01 armature scale, so the
 * mount divides it out and the weapon ends up in metres. Returns the mount group. */
export function charAttachHand(root, obj, opts) {
  opts = opts || {};
  const bone = charBone(root, opts.bone || 'RightHand');
  if (!bone) { window.__charHandErr = 'no right hand bone'; return null; }
  root.updateMatrixWorld(true);
  const ws = new THREE.Vector3();
  bone.getWorldScale(ws);
  const mount = new THREE.Group();
  mount.name = 'handMount';
  mount.scale.setScalar(1 / Math.max(1e-4, ws.x));
  mount.add(obj);
  if (opts.position) mount.position.copy(opts.position);
  if (opts.rotation) mount.rotation.set(opts.rotation.x || 0, opts.rotation.y || 0, opts.rotation.z || 0);
  bone.add(mount);
  root.userData.handMount = mount;
  root.userData.handBone = bone.name;
  return mount;
}

/* world-space bounding box of everything the figure is holding, for the "is the gun inside the
 * body" check the parent asked for: returns the overlap volume ratio. */
export function charGunClearance(root, obj) {
  root.updateMatrixWorld(true);
  const body = new THREE.Box3();
  const tmp = new THREE.Box3();
  root.traverse((o) => {
    if (o.isSkinnedMesh) { o.computeBoundingBox(); if (o.boundingBox) { tmp.copy(o.boundingBox).applyMatrix4(o.matrixWorld); body.union(tmp); } }
  });
  const gun = new THREE.Box3().setFromObject(obj);
  const inter = body.clone().intersect(gun);
  const gv = gun.getSize(new THREE.Vector3());
  const iv = inter.isEmpty() ? new THREE.Vector3() : inter.getSize(new THREE.Vector3());
  const gVol = Math.max(1e-6, gv.x * gv.y * gv.z);
  return { overlap: (iv.x * iv.y * iv.z) / gVol, gunSize: gv.toArray(), bodyMin: body.min.toArray(), bodyMax: body.max.toArray() };
}

export function charMixer(root) { return root && root.userData ? root.userData.mixer : null; }

/* ---- rifle grip measured from the hand bones ---------------------------------------------
 * Guessing Euler angles is what left the rifle standing vertical in front of the chest. This
 * measures the model's own barrel axis (longest span, muzzle = thin end) and then builds the
 * mount rotation from a basis: barrel -> "forward and down", gun's own up -> world up.
 * drop = how much of the barrel direction is downward (0.7 ≈ 35°, 1.1 ≈ 48°, 1.5 ≈ 56°). */
function _gunPoints(gun) {
  const pts = [];
  const v = new THREE.Vector3();
  gun.updateWorldMatrix(true, true);
  gun.traverse((o) => {
    if (!o.isMesh || !o.geometry || !o.geometry.attributes || !o.geometry.attributes.position) return;
    const pa = o.geometry.attributes.position;
    const step = Math.max(1, Math.floor(pa.count / 300));
    for (let i = 0; i < pa.count; i += step) { v.fromBufferAttribute(pa, i); o.localToWorld(v); pts.push(v.clone()); }
  });
  return pts;
}

/* barrel direction in the gun's own local space, pointing at the muzzle */
export function gunBarrelLocal(gun) {
  const pts = _gunPoints(gun);
  if (pts.length < 20) return new THREE.Vector3(0, 0, 1);
  const c = new THREE.Vector3();
  pts.forEach((q) => c.add(q));
  c.multiplyScalar(1 / pts.length);
  // principal axis: try the three axes, keep the one with the widest span
  let best = new THREE.Vector3(0, 0, 1), span = -1;
  for (const a of [[1,0,0],[0,1,0],[0,0,1]]) {
    const ax = new THREE.Vector3(a[0], a[1], a[2]);
    let lo = 1e9, hi = -1e9;
    pts.forEach((q) => { const d = q.clone().sub(c).dot(ax); if (d < lo) lo = d; if (d > hi) hi = d; });
    if (hi - lo > span) { span = hi - lo; best = ax; }
  }
  // muzzle is the thin end: compare mean radius near both ends
  let fw = 0, fn = 0, bw = 0, bn = 0;
  pts.forEach((q) => {
    const r = q.clone().sub(c);
    const d = r.dot(best);
    const rad = r.addScaledVector(best, -d).length();
    if (d > span * 0.3) { fw += rad; fn++; } else if (d < -span * 0.3) { bw += rad; bn++; }
  });
  const front = fn ? fw / fn : 1, back = bn ? bw / bn : 0;
  if (front > back) best.multiplyScalar(-1);          // fat end is at +axis, so the muzzle is -axis
  return best.normalize();
}

export function charGripGun(root, gun, mount, hand, opts) {
  opts = opts || {};
  const drop = opts.drop == null ? 1.1 : opts.drop;
  if (!mount || !hand) return null;
  root.updateMatrixWorld(true);
  const a = gunBarrelLocal(gun);
  // gun-local basis: z' = barrel, x' = up x barrel, y' = barrel x x'
  const upL = new THREE.Vector3(0, 1, 0);
  const xL = new THREE.Vector3().crossVectors(upL, a).normalize();
  if (xL.lengthSq() < 1e-6) xL.set(1, 0, 0);
  const yL = new THREE.Vector3().crossVectors(a, xL).normalize();
  const mLocal = new THREE.Matrix4().makeBasis(xL, yL, a);
  // wanted world basis: barrel forward and down, gun up as close to world up as possible
  const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(root.quaternion).setY(0).normalize();
  const D = fwd.clone().addScaledVector(new THREE.Vector3(0, -1, 0), drop).normalize();
  const xW = new THREE.Vector3().crossVectors(upL, D).normalize();
  const yW = new THREE.Vector3().crossVectors(D, xW).normalize();
  const mWorld = new THREE.Matrix4().makeBasis(xW, yW, D);
  const q = new THREE.Quaternion().setFromRotationMatrix(mWorld.multiply(mLocal.clone().transpose()));
  const qHand = hand.getWorldQuaternion(new THREE.Quaternion());
  mount.quaternion.copy(qHand.invert().multiply(q));
  // the pistol grip sits behind the weapon's centre, so slide the model back along its barrel
  const ws = new THREE.Vector3();
  hand.getWorldScale(ws);
  // one mount-local unit is (mount.scale * hand world scale) metres, so divide by the product —
  // dividing by the bone scale alone threw the rifle metres away from the hand
  const worldPerUnit = Math.max(1e-4, Math.abs(mount.scale.x) * Math.abs(ws.x));
  const back = 0.16 / worldPerUnit;   // the pistol grip sits BEHIND the model's centre, so the centre goes forward of the palm
  mount.position.copy(a.clone().multiplyScalar(back));
  mount.updateWorldMatrix(true, true);
  // verification numbers
  const muzzleDir = a.clone().applyQuaternion(mount.getWorldQuaternion(new THREE.Quaternion()));
  window.__gripDot = +muzzleDir.dot(D).toFixed(3);
  window.__gripDrop = drop;
  const fore = charBone(root, 'RightForeArm');
  if (fore) {
    const p0 = fore.getWorldPosition(new THREE.Vector3());
    const p1 = hand.getWorldPosition(new THREE.Vector3());
    const arm = p1.clone().sub(p0).normalize();
    window.__gripAngle = +(Math.acos(Math.max(-1, Math.min(1, arm.dot(muzzleDir)))) * 180 / Math.PI).toFixed(1);
  }
  return { drop, dot: window.__gripDot, angle: window.__gripAngle };
}
