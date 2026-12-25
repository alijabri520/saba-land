/* SABA LAND — cars standing in the palace forecourt, and the jet apron markings.
 * Ali asked why the yard and the aircraft stand were empty: a world has to look lived in.
 */
import * as THREE from '../lib/three.module.js';
import * as VEH from './vehicles30.js';
import { mergeGeometries } from '../lib/utils/BufferGeometryUtils.js';

const WANT = ['sedan-shibam', 'suv-marib', 'pickup-amran', 'coupe-aden', 'flagship-luxury-saloon', 'executive-sedan'];

/* merge every mesh under a group into a single mesh per material, in world space */
function bakeToOneMesh(group) {
  try {
    group.updateMatrixWorld(true);
    const byMat = new Map();
    group.traverse((o) => {
      if (!o.isMesh || !o.geometry) return;
      const g = o.geometry.clone();
      g.applyMatrix4(o.matrixWorld);
      const key = o.material && o.material.uuid ? o.material.uuid : 'default';
      if (!byMat.has(key)) byMat.set(key, { mat: o.material, geos: [] });
      byMat.get(key).geos.push(g);
    });
    if (!byMat.size) return;
    const merged = new THREE.Group();
    merged.name = group.name + ':baked';
    for (const { mat, geos } of byMat.values()) {
      const mg = geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
      if (!mg) continue;
      const m = new THREE.Mesh(mg, mat);
      m.castShadow = true; m.receiveShadow = true;
      merged.add(m);
    }
    merged.position.copy(group.position);
    merged.rotation.copy(group.rotation);
    merged.scale.copy(group.scale);
    // the baked geometry already carries the group transform, so undo it on the parent
    merged.children.forEach((c) => { c.position.sub(group.position); });
    if (group.parent) { group.parent.add(merged); group.parent.remove(group); }
    window.__parkBaked = (window.__parkBaked || 0) + 1;
  } catch (e) { window.__parkBakeErr = String(e); }
}

/* A parked car is scenery: load the LOD GLB and drop it in place, untouched. The vehicle module
 * splits wheels into pivots for driving, which left the parts scattered on a car that never moves. */
let MANIFEST = null;
function manifest() {
  if (MANIFEST) return Promise.resolve(MANIFEST);
  return fetch('assets/vehicles/MANIFEST.json').then((r) => r.json()).then((j) => (MANIFEST = j)).catch(() => null);
}
function placeStatic(def, world, x, z, rotY) {
  const loader = window.__vehLoader && window.__vehLoader();
  if (!loader || !def) return;
  manifest().then((m) => {
    const entry = (m && m.vehicles || []).find((v) => v.id === def.id);
    const file = (entry && entry.file) || (def.file);
    if (!file) { window.__parkErr = 'no file for ' + def.id; return; }
    loader.load(file, (g) => {
      const o = g.scene;
      o.position.set(x, 0, z);
      o.rotation.y = rotY;
      const bb = new THREE.Box3().setFromObject(o);
      const size = bb.getSize(new THREE.Vector3());
      if (size.z > 0.1 && (size.z < 3 || size.z > 7)) {       // normalise to a real car length
        const k = 4.6 / Math.max(size.z, size.x);
        o.scale.setScalar(k);
        o.updateMatrixWorld(true);
        bb.setFromObject(o);
      }
      o.position.y -= bb.min.y;
      // Some LOD files keep a few parts on their own pivot at the origin, which reads as wheels
      // hanging in mid-air. Drop any part whose centre sits far from the body.
      const centre = bb.getCenter(new THREE.Vector3());
      const size2 = bb.getSize(new THREE.Vector3());
      const limit = Math.max(size2.x, size2.z) * 0.75 + 1.0;
      o.traverse((q) => {
        if (!q.isMesh) return;
        q.castShadow = true; q.receiveShadow = true;
        const b2 = new THREE.Box3().setFromObject(q);
        if (b2.isEmpty()) return;
        const c2 = b2.getCenter(new THREE.Vector3());
        if (c2.distanceTo(centre) > limit) { q.visible = false; window.__parkDropped = (window.__parkDropped || 0) + 1; }
      });
      world.add(o);
      window.__parkLoaded = (window.__parkLoaded || 0) + 1;
    }, undefined, (e) => { window.__parkErr = String((e && e.message) || e); });
  });
}

export function parkPalaceCars(world) {
  const h = window.__playerHouse;
  if (!h || !world) return 0;
  const defs = (VEH.VEHICLE_DEFS || []);
  const pick = [];
  for (const id of WANT) { const d = defs.find((x) => x.id === id); if (d) pick.push(d); }
  for (const d of defs) { if (pick.length >= 4) break; if (!pick.includes(d)) pick.push(d); }
  const nx = h.nx, nz = h.nz;              // outward normal of the gate
  const tx = -nz, tz = nx;                 // along the facade
  let n = 0;
  for (let i = 0; i < Math.min(4, pick.length); i++) {
    const side = (i - 1.5) * 5.2;
    const out = 7.5 + (i % 2) * 1.4;       // two rows, so it does not read as a perfect line
    const x = h.door[0] + nx * out + tx * side;
    const z = h.door[1] + nz * out + tz * side;
    try {
      placeStatic(pick[i], world, x, z, Math.atan2(-nx, -nz) + (i % 2 ? 0.12 : -0.09));
      window.__parkedCars = (window.__parkedCars || 0) + 1;
      n++;
    } catch (e) { window.__parkErr = String(e); }
  }
  return n;
}

/* painted markings so the aircraft stand reads as an aircraft stand */
export function paintApron(world, home) {
  if (!world || !home) return;
  const white = new THREE.MeshStandardMaterial({ color: 0xe9ece8, roughness: 0.9, metalness: 0 });
  const yellow = new THREE.MeshStandardMaterial({ color: 0xe8c53a, roughness: 0.9, metalness: 0 });
  const g = new THREE.Group();
  g.name = 'apronMarkings';
  // the H: two bars and a cross bar, 9 m long
  for (const off of [-2.2, 2.2]) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.03, 9), white);
    bar.position.set(home.x + off, 0.13, home.z + 9);
    g.add(bar);
  }
  const cross = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.03, 0.9), white);
  cross.position.set(home.x, 0.13, home.z + 9);
  g.add(cross);
  // a dashed lead-in line down the apron edge
  for (let i = 0; i < 12; i++) {
    const d = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.03, 2.4), yellow);
    d.position.set(home.x - 16, 0.13, home.z - 26 + i * 4);
    g.add(d);
  }
  world.add(g);
  window.__apronMarked = true;
}
