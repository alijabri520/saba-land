/* SABA LAND — real building models.
 * The four hotel towers ship as GLB (1 unit = 1 m, ground at y = 0, front axis -Z). Each gets its
 * own plot: a paved forecourt slab plus the tower, placed on a bearing around the city centre so
 * no two of them share a street.
 */
import * as THREE from '../lib/three.module.js';

export const HOTELS = [
  { id: 'hotel1', file: 'assets/buildings/hotel1.glb', name: 'الجبري بلازا', w: 22, d: 18, h: 39.4, bearing: 38, dist: 118 },
  { id: 'hotel2', file: 'assets/buildings/hotel2.glb', name: 'دار الحجر', w: 26, d: 16, h: 29.8, bearing: 132, dist: 146 },
  { id: 'hotel3', file: 'assets/buildings/hotel3.glb', name: 'بوابة تعز', w: 20, d: 20, h: 33.0, bearing: 222, dist: 128 },
  { id: 'hotel4', file: 'assets/buildings/hotel4.glb', name: 'المشطوف', w: 24, d: 22, h: 26.6, bearing: 310, dist: 162 },
];

/* cb(entry, object) when a tower is standing */
export function placeHotels(getLoader, origin, parent, cb) {
  const loader = getLoader();
  if (!loader) return [];
  const placed = [];
  const queue = [];
  const slabMat = new THREE.MeshStandardMaterial({ color: 0xcfc8ba, roughness: 0.94, metalness: 0.02 });
  for (const h of HOTELS) {
    const a = (h.bearing * Math.PI) / 180;
    const x = origin.x + Math.sin(a) * h.dist;
    const z = origin.z + Math.cos(a) * h.dist;
    // forecourt: 6 m of paving around the footprint, 15 cm high like a kerbed plot
    const slab = new THREE.Mesh(new THREE.BoxGeometry(h.w + 12, 0.15, h.d + 12), slabMat);
    slab.position.set(x, 0.075, z);
    slab.receiveShadow = true;
    slab.name = 'plot:' + h.id;
    if (parent) parent.add(slab);
    placed.push(slab);
    // 11 MB per tower: never on the critical path. One at a time, after the city is up.
    const start = () => loader.load(h.file, (gltf) => {
      const o = gltf.scene;
      o.name = h.id;
      o.position.set(x, 0.15, z);
      o.rotation.y = Math.atan2(-(x - origin.x), -(z - origin.z)) + Math.PI;  // front (-Z) faces the centre
      o.traverse((m) => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; } });
      if (parent) parent.add(o);
      window.__hotels = (window.__hotels || 0) + 1;
      if (!window.__firstHotel) window.__firstHotel = o;
      if (cb) cb(h, o);
    }, undefined, (e) => { window.__hotelErr = h.id + ': ' + ((e && e.message) || e); });
    queue.push(start);
  }
  // drain the queue two seconds apart so the city stays interactive while the towers stream in
  let qi = 0;
  const pump = () => {
    if (qi >= queue.length) return;
    queue[qi++]();
    setTimeout(pump, 2000);
  };
  setTimeout(pump, 1500);
  return placed;
}
