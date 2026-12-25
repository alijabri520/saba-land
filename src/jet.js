/* SABA LAND — the private jet (Gulfstream-style, 749 KB, meshopt).
 * Nose points -Z, wheels on y = 0, so it drops into the world without a rotation fix.
 * Named nodes we animate: door_airstair, gear_main_L/R, gear_nose, fan_L, fan_R.
 * A 296 KB LOD takes over past 150 m.
 */
import * as THREE from '../lib/three.module.js';

const FULL = 'assets/jet/jet_g650.glb';
const LOD = 'assets/jet/jet_lod.glb';

let jet = null, lodModel = null, parts = {};
let doorOpen = 0, doorTarget = 0, fanSpin = 0, gear = 0, gearTarget = 0;

export function initJet(getLoader, parent, origin) {
  const loader = getLoader();
  if (!loader) return null;
  const x = origin.x + 46, z = origin.z - 62, rotY = -0.9;
  // a plain apron so the aircraft is not parked on bare sand
  const pad = new THREE.Mesh(new THREE.BoxGeometry(34, 0.12, 46),
    new THREE.MeshStandardMaterial({ color: 0x9fa3a6, roughness: 0.95, metalness: 0.02 }));
  pad.position.set(x, 0.06, z);
  pad.rotation.y = rotY;
  pad.receiveShadow = true;
  if (parent) parent.add(pad);

  loader.load(FULL, (g) => {
    const o = g.scene;
    o.name = 'jet_g650';
    o.position.set(x, 0.12, z);
    o.rotation.y = rotY;
    o.traverse((m) => {
      if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; }
      const n = (m.name || '').toLowerCase();
      if (n.includes('door_airstair') || n === 'door_airstair') parts.door = m;
      else if (n.startsWith('gear_')) (parts.gear = parts.gear || []).push(m);
      else if (n === 'fan_l' || n === 'fan_r') (parts.fans = parts.fans || []).push(m);
      else if (n.startsWith('aileron') || n === 'rudder') (parts.ctrl = parts.ctrl || []).push(m);
    });
    if (parent) parent.add(o);
    jet = o;
    window.__jet = o;
    window.__jetParts = Object.keys(parts);
  }, undefined, (e) => { window.__jetErr = 'full: ' + ((e && e.message) || e); });

  loader.load(LOD, (g) => {
    const o = g.scene;
    o.name = 'jet_lod';
    o.position.set(x, 0.12, z);
    o.rotation.y = rotY;
    o.visible = false;
    o.traverse((m) => { if (m.isMesh) { m.castShadow = false; m.frustumCulled = false; } });
    if (parent) parent.add(o);
    lodModel = o;
  }, undefined, () => {});

  window.__jetHome = { x, z, rotY };
  window.__jetDoor = (open) => { doorTarget = open ? 1 : 0; };
  window.__jetGear = (up) => { gearTarget = up ? 1 : 0; };
  return { x, z, rotY };
}

/* per-frame: LOD swap, door travel, fan spin, gear travel */
export function updateJet(dt, camera, player) {
  if (!jet) return;
  const d = camera ? camera.position.distanceTo(jet.position) : 0;
  if (lodModel) {
    const far = d > 150;
    lodModel.visible = far;
    jet.visible = !far;
  }
  doorOpen += Math.sign(doorTarget - doorOpen) * Math.min(Math.abs(doorTarget - doorOpen), dt * 0.8);
  if (parts.door) {
    // the airstair swings down: 75 degrees of travel
    parts.door.rotation.x = -doorOpen * (75 * Math.PI / 180);
  }
  fanSpin += dt * (jet.visible ? 14 : 6);
  if (parts.fans) for (const f of parts.fans) f.rotation.z = fanSpin;
  gear += Math.sign(gearTarget - gear) * Math.min(Math.abs(gearTarget - gear), dt * 0.5);
  if (parts.gear) for (const g of parts.gear) g.position.y = gear * 0.55;
  window.__jetState = { door: +doorOpen.toFixed(2), gear: +gear.toFixed(2), dist: +d.toFixed(0), lod: !!(lodModel && lodModel.visible) };
}
