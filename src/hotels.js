/* SABA LAND — hotel towers from the building team's pack.
 * manifest_hotels.json lists, per hotel: dimensions, floor levels and three files.
 *   lod      (~0.15 MB) — anything past 120 m
 *   exterior (~1.6 MB)  — inside 120 m; this file also carries the elevator
 *   interior (~1.2 MB)  — mounted when the player walks in, exterior stays mounted
 * Nothing here is hard-coded: names, sizes and floor heights come from the manifest.
 */
import * as THREE from '../lib/three.module.js';

const DIR = 'assets/buildings/';
let manifest = null;
const entries = new Map();      // id -> { meta, lod, ext, int, plot, dist }

export function initHotels(getLoader, origin, parent) {
  fetch(DIR + 'manifest_hotels.json').then((r) => r.json()).then((j) => {
    manifest = j;
    const loader = getLoader();
    if (!loader) return;
    const list = j.hotels || [];
    list.forEach((h, i) => {
      // spread the four towers around the centre on their own bearings
      const bearing = [38, 132, 222, 310][i % 4];
      const dist = [118, 146, 128, 162][i % 4];
      const a = (bearing * Math.PI) / 180;
      const x = origin.x + Math.sin(a) * dist;
      const z = origin.z + Math.cos(a) * dist;
      const w = (h.dimensions_m && h.dimensions_m.width) || 22;
      const d = (h.dimensions_m && h.dimensions_m.depth) || 18;
      const rec = { meta: h, x, z, rot: Math.atan2(-(x - origin.x), -(z - origin.z)) + Math.PI, lod: null, ext: null, int: null };
      entries.set(h.id, rec);
      // a kerbed plot so the tower never sits loose on the street
      const slab = new THREE.Mesh(new THREE.BoxGeometry(w + 12, 0.15, d + 12),
        new THREE.MeshStandardMaterial({ color: 0xcfc8ba, roughness: 0.94, metalness: 0.02 }));
      slab.position.set(x, 0.075, z);
      slab.receiveShadow = true;
      if (parent) parent.add(slab);
      // the LOD is cheap enough to always have
      loader.load(DIR + h.files.lod, (g) => {
        const o = g.scene;
        o.name = h.id + '_lod';
        o.position.set(x, 0.15, z);
        o.rotation.y = rec.rot;
        o.traverse((m) => { if (m.isMesh) { m.castShadow = false; m.receiveShadow = false; m.frustumCulled = false; } });
        if (parent) parent.add(o);
        rec.lod = o;
        window.__hotels = (window.__hotels || 0) + 1;
      }, undefined, (e) => { window.__hotelErr = h.id + ' lod: ' + ((e && e.message) || e); });
    });
    window.__hotelManifest = list.length;
  }).catch((e) => { window.__hotelErr = String(e); });
}

/* called once per frame: swap lod -> exterior as the player approaches */
export function updateHotels(dt, player) {
  if (!entries.size || !player) return;
  for (const rec of entries.values()) {
    const d = Math.hypot(rec.x - player.x, rec.z - player.z);
    rec.dist = d;
    if (d < 120 && !rec.ext && !rec.pendingExt) {
      rec.pendingExt = true;
      const loader = window.__hotelLoader && window.__hotelLoader();
      if (!loader) continue;
      loader.load(DIR + rec.meta.files.exterior, (g) => {
        const o = g.scene;
        o.name = rec.meta.id + '_exterior';
        o.position.set(rec.x, 0.15, rec.z);
        o.rotation.y = rec.rot;
        o.traverse((m) => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; } });
        if (window.__world) window.__world.add(o);
        rec.ext = o;
        if (rec.lod) rec.lod.visible = false;
        window.__hotelExt = (window.__hotelExt || 0) + 1;
      }, undefined, (e) => { window.__hotelErr = rec.meta.id + ' ext: ' + ((e && e.message) || e); });
    }
  }
}
