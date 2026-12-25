/* SABA LAND — cars standing in the palace forecourt, and the jet apron markings.
 * Ali asked why the yard and the aircraft stand were empty: a world has to look lived in.
 */
import * as THREE from '../lib/three.module.js';
import * as VEH from './vehicles30.js';

const WANT = ['sedan-shibam', 'suv-marib', 'pickup-amran', 'coupe-aden', 'flagship-luxury-saloon', 'executive-sedan'];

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
      const veh = VEH.createVehicle(pick[i].id, { lod: true });
      veh.group.position.set(x, 0, z);
      // parked nose-in towards the gate, each a few degrees off
      veh.group.rotation.y = Math.atan2(-nx, -nz) + (i % 2 ? 0.12 : -0.09);
      world.add(veh.group);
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
    bar.position.set(home.x + 14 + off, 0.14, home.z + 4);
    g.add(bar);
  }
  const cross = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.03, 0.9), white);
  cross.position.set(home.x + 14, 0.14, home.z + 4);
  g.add(cross);
  // a dashed lead-in line down the apron edge
  for (let i = 0; i < 12; i++) {
    const d = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.03, 2.4), yellow);
    d.position.set(home.x - 12, 0.14, home.z - 20 + i * 4);
    g.add(d);
  }
  world.add(g);
  window.__apronMarked = true;
}
