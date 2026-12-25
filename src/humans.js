/* SABA LAND — real rigged humans.
 * Source: https://models.codelove.in/library/q-animated-characters/ (CC0, ~200 KB each).
 * Every figure is a skinned GLB with a 26-bone rig and 11 clips
 * (Idle, Walk, Walk_Carry, Punch, Shoot_OneHanded, SitDown, StandUp, Victory, Defeat, PickUp, RecieveHit).
 * Clones go through SkeletonUtils.clone so each copy owns its own skeleton, and each copy gets its own
 * AnimationMixer. No box, no capsule stand-in: if a slug fails to load, the caller gets null and says so.
 */
import * as THREE from '../lib/three.module.js';
import { clone as skeletonClone } from '../lib/utils/SkeletonUtils.js';

const DIR = 'assets/people/';
const TARGET_H = 1.78;          // metres, average adult

let loaderGetter = null;
export function initHumans(getLoader) { loaderGetter = getLoader; }

const cache = new Map();        // slug -> rec
const waiting = new Map();      // slug -> [cb]

export const HUMAN_SLUGS = [
  'man-in-t-shirt', 'man-base-character', 'business-woman', 'teacher', 'judge', 'female-soldier',
  'female-mechanic', 'female-pilot', 'hiker', 'fisherman', 'boxer', 'jungle-explorer', 'guitarist',
  'elderly-woman',
];


/* A glTF scene's raw node scales are not a reliable height (the CC0 rigs put 100x on the armature),
 * and Box3.setFromObject on a skinned mesh only sees the bind-pose geometry. Measure the POSED
 * skinned bounding box instead, then fall back to the bones. */
function measure(scene) {
  scene.updateMatrixWorld(true);
  const box = new THREE.Box3();
  const tmp = new THREE.Box3();
  scene.traverse((o) => {
    if (o.isSkinnedMesh) {
      try {
        o.computeBoundingBox();
        if (o.boundingBox) { tmp.copy(o.boundingBox).applyMatrix4(o.matrixWorld); box.union(tmp); }
      } catch (e) {}
    } else if (o.isMesh && o.geometry) {
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      if (o.geometry.boundingBox) { tmp.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld); box.union(tmp); }
    }
  });
  let h = box.max.y - box.min.y;
  let minY = box.min.y;
  if (!isFinite(h) || h < 0.02) {
    let lo = 1e9, hi = -1e9;
    const v = new THREE.Vector3();
    scene.traverse((o) => { if (o.isBone) { o.getWorldPosition(v); lo = Math.min(lo, v.y); hi = Math.max(hi, v.y); } });
    if (hi > lo) { minY = lo; h = (hi - lo) / 0.87; }
  }
  if (!isFinite(h) || h < 0.02) { h = 1.78; minY = 0; }
  return { h, minY };
}


/* Some rigs ship walk + run and nothing else (the Grab3D Mixamo packs). A missing idle would leave the
 * figure frozen in its bind pose, so freeze the first frame of the walk cycle into a standing clip. */
function staticPose(src) {
  const c = src.clone();
  c.name = 'idle_static';
  c.tracks = src.tracks.map((t) => {
    const size = t.getValueSize();
    const first = Array.from(t.values.slice(0, size));
    const times = new Float32Array([0, 0.5]);
    const vals = new Float32Array(size * 2);
    vals.set(first, 0);
    vals.set(first, size);
    return new t.constructor(t.name, times, vals);
  });
  c.resetDuration();
  return c;
}

function findClip(clips, test, fallback) {
  const c = clips.find((k) => test(k.name || ''));
  return c || fallback || null;
}

export function loadHuman(slug, cb) {
  const hit = cache.get(slug);
  if (hit) { cb(hit); return; }
  const q = waiting.get(slug);
  if (q) { q.push(cb); return; }
  waiting.set(slug, [cb]);
  const L = loaderGetter && loaderGetter();
  if (!L) { window.__charErr = 'no loader'; waiting.delete(slug); cb(null); return; }
  L.load(DIR + slug + '.glb', (gltf) => {
    const scene = gltf.scene;
    const clips = gltf.animations || [];
    const m = measure(scene);
    const h = m.h;
    const rec = {
      slug, scene, clips, h, minY: m.minY, scale: TARGET_H / h,
      idle: findClip(clips, (n) => /idle/i.test(n), null),
      walk: findClip(clips, (n) => /walk/i.test(n) && !/carry/i.test(n)) || findClip(clips, (n) => /walk/i.test(n), clips[0]),
      shoot: findClip(clips, (n) => /shoot/i.test(n)),
      punch: findClip(clips, (n) => /punch/i.test(n)),
      sit: findClip(clips, (n) => /sitdown/i.test(n)),
      wave: findClip(clips, (n) => /victory|wave/i.test(n)),
    };
    if (!rec.idle && rec.walk) rec.idle = staticPose(rec.walk);   // Mixamo packs ship walk/run only
    if (!rec.idle) rec.idle = rec.walk;
    cache.set(slug, rec);
    window.__charReady = (window.__charReady || 0) + 1;
    window.__charNames = window.__charNames || {};
    window.__charNames[slug] = clips.map((c) => c.name);
    const q2 = waiting.get(slug) || [];
    waiting.delete(slug);
    q2.forEach((f) => f(rec));
  }, undefined, (e) => {
    window.__charErr = slug + ': ' + String((e && e.message) || e);
    const q2 = waiting.get(slug) || [];
    waiting.delete(slug);
    q2.forEach((f) => f(null));
  });
}

/* shirt / trousers tinting so a crowd is not twelve identical copies */
const SHIRT_WORDS = /shirt|cloth|jacket|main|torso|uniform/i;
const PANT_WORDS = /pant|jean|trouser|short|leg/i;
const KEEP_WORDS = /skin|face|hair|eye|eye|helmet|belt|shoe|detail|metal/i;

function cloneMats(obj, opt) {
  const seen = new Map();
  obj.traverse((m) => {
    if (!m.isMesh) return;
    m.castShadow = false;
    m.receiveShadow = false;
    m.frustumCulled = false;          // skinned bounds are computed from the bind pose; keep them always drawn
    const one = (src) => {
      if (!src) return src;
      if (seen.has(src)) return seen.get(src);
      const c = src.clone();
      const nm = (src.name || '') + ' ' + (c.name || '');
      // a metalness near 1 with no environment map renders black, which is what made the skin read as
      // a black mask; cloth and skin are dielectric, so only real metal parts keep metalness
      const metal = /metal|helmet|badge|buckle/i.test(nm);
      c.roughness = metal ? 0.45 : 0.82;
      c.metalness = metal ? 0.75 : 0.0;
      c.flatShading = false;
      if (c.map) c.map.anisotropy = 8;
      // the CC0 library's skin swatches are very dark (0x41382f); lift them so a face reads as a
      // face under the game's daylight instead of a black mask
      if (!c.map && /skin|face/i.test(nm) && c.color) c.color.multiplyScalar(2.9);
      if (opt.shirt && SHIRT_WORDS.test(nm) && !KEEP_WORDS.test(nm)) c.color.setHex(opt.shirt);
      if (opt.pants && PANT_WORDS.test(nm) && !KEEP_WORDS.test(nm)) c.color.setHex(opt.pants);
      if (opt.all) c.color.setHex(opt.all);
      // hard override: the library ships its skin as a near-black grey (0x313131 on casual-male),
      // which is why the face and limbs read as a mask. Set the tone explicitly by material name.
      const bare = (c.name || '').trim();
      if (/^skin$/i.test(bare)) c.color.setHex(0xd8a87e);
      else if (/^face$/i.test(bare)) c.color.setHex(0xe8e2d8);
      seen.set(src, c);
      return c;
    };
    m.material = Array.isArray(m.material) ? m.material.map(one) : one(m.material);
  });
}

/* cb(root, mixer, actions) — root is a Group whose origin is between the feet. */
export function humanInstance(slug, opts, cb) {
  opts = opts || {};
  loadHuman(slug, (rec) => {
    if (!rec) { if (cb) cb(null, null, null); return; }
    const inner = skeletonClone(rec.scene);
    const want = opts.height || TARGET_H;
    // Height calibration from the SKELETON, not from Box3: these rigs carry a 100x armature scale and
    // their skinned bounds come back inflated, but the bone layout is exact. The Head bone sits at
    // ~0.86 of a humanoid's total height, and the lowest bone is the ankle, so this closes the loop.
    let boneHeadY = 0, boneMinY = 0, ok = false;
    try {
      inner.scale.setScalar(1);
      inner.position.y = 0;
      inner.updateMatrixWorld(true);
      const v = new THREE.Vector3();
      let hi = -1e9, lo = 1e9;
      inner.traverse((o) => {
        if (!o.isBone) return;
        o.getWorldPosition(v);
        const nm = (o.name || '');
        if (/^head$/i.test(nm)) boneHeadY = v.y;
        if (v.y < lo) lo = v.y;
        if (v.y > hi) hi = v.y;
      });
      boneMinY = lo;
      if (boneHeadY > 0 && hi > lo) ok = true;
    } catch (e) {}
    let sc;
    if (ok) {
      const modelH = Math.max(0.2, (boneHeadY - boneMinY) / 0.86);
      sc = want / modelH;
      inner.scale.setScalar(sc);
      inner.position.y = -boneMinY * sc;
    } else {
      sc = rec.scale * (want / TARGET_H);
      inner.scale.setScalar(sc);
      inner.position.y = -rec.minY * sc;
    }
    inner.rotation.y = Math.PI + (opts.rotY || 0);   // these rigs face +Z; the game's forward is -Z
    // plant the soles on the ground: the lowest BONE is an ankle or a toe, never the sole, so measure the
    // skinned bounds once at the final scale and drop the figure by its own min.y
    try {
      inner.updateMatrixWorld(true);
      const bb = new THREE.Box3(), tb = new THREE.Box3();
      let lo = 1e9;
      inner.traverse((o) => {
        if (!o.isSkinnedMesh) return;
        o.computeBoundingBox();
        if (!o.boundingBox) return;
        tb.copy(o.boundingBox).applyMatrix4(o.matrixWorld);
        if (tb.min.y < lo) lo = tb.min.y;
      });
      if (isFinite(lo) && Math.abs(lo) < 1.2) inner.position.y -= lo;
    } catch (e) {}
    cloneMats(inner, opts);
    const root = new THREE.Group();
    root.name = 'human:' + slug;
    root.add(inner);
    root.userData.slug = slug;
    root.userData.height = want;
    const mixer = new THREE.AnimationMixer(inner);
    const actions = {};
    for (const [k, clip] of Object.entries({ idle: rec.idle, walk: rec.walk, shoot: rec.shoot, punch: rec.punch, sit: rec.sit, wave: rec.wave })) {
      if (clip) actions[k] = mixer.clipAction(clip);
    }
    root.userData.mixer = mixer;
    root.userData.actions = actions;
    root.userData.rec = rec;
    if (actions.idle) { actions.idle.play(); actions.idle.setEffectiveWeight(1); }
    if (actions.walk) { actions.walk.play(); actions.walk.setEffectiveWeight(0); }
    if (cb) cb(root, mixer, actions);
  });
}

/* walk <-> idle blend driven by ground speed; call once per frame per figure */
export function humanGait(root, dt, speed, natural) {
  const a = root && root.userData && root.userData.actions;
  if (!a || !a.walk || !a.idle) return;
  const sp = Math.abs(speed || 0);
  const moving = sp > 0.12;
  const w = a.walk.getEffectiveWeight() + ((moving ? 1 : 0) - a.walk.getEffectiveWeight()) * Math.min(1, dt * 9);
  a.walk.setEffectiveWeight(w);
  a.idle.setEffectiveWeight(1 - w);
  a.walk.timeScale = Math.max(0.25, sp / (natural || 1.55)) * (speed < 0 ? -1 : 1);
}


/* ---- two-handed weapon hold ---------------------------------------------------------------
 * The Grab3D/Mixamo packs ship walk + run only, so the weapon carry pose is layered on top of the
 * playing clip: the mixer writes each bone's quaternion every frame, then this premultiplies the
 * hold offsets onto the arm bones. Nothing is baked, so walking, running and standing all keep the
 * weapon in both hands. */
const _v0 = new THREE.Vector3(), _v1 = new THREE.Vector3();
const _qp = new THREE.Quaternion(), _qd = new THREE.Quaternion(), _ql = new THREE.Quaternion();

/* point a bone at a world direction, whatever its rest axes are */
function aimBone(bone, dirWorld) {
  if (!bone || !bone.parent) return;
  let child = null;
  for (const c of bone.children) if (c.isBone) { child = c; break; }
  if (!child) return;
  bone.updateWorldMatrix(true, false);
  child.updateWorldMatrix(true, false);
  bone.getWorldPosition(_v0);
  child.getWorldPosition(_v1);
  _v1.sub(_v0);
  if (_v1.lengthSq() < 1e-8) return;
  _v1.normalize();
  _qd.setFromUnitVectors(_v1, dirWorld.clone().normalize());
  bone.parent.getWorldQuaternion(_qp);
  _ql.copy(_qp).invert().multiply(_qd).multiply(_qp);   // world delta -> parent space
  bone.quaternion.premultiply(_ql);
  bone.updateMatrixWorld(true);
}

export function humanBones(root) {
  if (root.userData.bones) return root.userData.bones;
  const map = {};
  root.traverse((o) => { if (o.isBone) map[o.name] = o; });
  root.userData.bones = map;
  return map;
}

export function humanApplyHold(root) {
  if (!root || !root.userData || !root.userData.hold) return;
  const b = humanBones(root);
  const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(root.quaternion);
  const rgt = new THREE.Vector3(1, 0, 0).applyQuaternion(root.quaternion);
  const up = new THREE.Vector3(0, 1, 0);
  // right arm: forward and a little in, forearm straight ahead -> the pistol grip sits at the chest
  aimBone(b.RightArm, fwd.clone().multiplyScalar(0.34).addScaledVector(up, -0.90).addScaledVector(rgt, -0.14));
  aimBone(b.RightForeArm, fwd.clone().multiplyScalar(0.78).addScaledVector(up, 0.58).addScaledVector(rgt, -0.05));
  // left arm: down and across the chest, then the forearm points at the weapon so the hand lands on the handguard
  aimBone(b.LeftArm, fwd.clone().multiplyScalar(0.30).addScaledVector(up, -0.92).addScaledVector(rgt, -0.24));
  const mount = root.userData.gunMount;
  if (mount) {
    mount.updateWorldMatrix(true, false);
    const gp = new THREE.Vector3();
    mount.getWorldPosition(gp);
    gp.addScaledVector(fwd, 0.34);          // aim at the handguard, not at the trigger hand
    gp.addScaledVector(up, -0.02);
    const lp = new THREE.Vector3();
    b.LeftForeArm.getWorldPosition(lp);
    aimBone(b.LeftForeArm, gp.sub(lp));
  } else {
    aimBone(b.LeftForeArm, fwd.clone().multiplyScalar(0.86).addScaledVector(up, 0.26).addScaledVector(rgt, -0.34));
  }
}


/* standing posture for figures that are not walking: arms hanging by the sides, head level.
 * The Grab3D idle is the walk clip's first frame, which leaves one arm swung forward. */
export function humanRelax(root) {
  if (!root || !root.userData || root.userData.hold) return;
  const b = humanBones(root);
  const down = new THREE.Vector3(0, -1, 0);
  const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(root.quaternion);
  const rgt = new THREE.Vector3(1, 0, 0).applyQuaternion(root.quaternion);
  aimBone(b.RightArm, down.clone().addScaledVector(fwd, 0.06).addScaledVector(rgt, 0.10));
  aimBone(b.RightForeArm, down.clone().addScaledVector(fwd, 0.12));
  aimBone(b.LeftArm, down.clone().addScaledVector(fwd, 0.06).addScaledVector(rgt, -0.10));
  aimBone(b.LeftForeArm, down.clone().addScaledVector(fwd, 0.12));
  if (b.Head) b.Head.quaternion.set(0, 0, 0, 1);   // level the head; the neck keeps the body's lean
}

export function humanHold(root, on) {
  if (!root || !root.userData) return;
  root.userData.hold = !!on;
  if (on) { root.updateMatrixWorld(true); humanApplyHold(root); root.updateMatrixWorld(true); }
}

export function humanMixer(root) { return root && root.userData ? root.userData.mixer : null; }
