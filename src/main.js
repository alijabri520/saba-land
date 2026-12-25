import * as THREE from '../lib/three.module.js';
import { GLTFLoader } from '../lib/loaders/GLTFLoader.js';
import { DRACOLoader } from '../lib/loaders/DRACOLoader.js';
import { KTX2Loader } from '../lib/loaders/KTX2Loader.js';
import { MeshoptDecoder } from '../lib/libs/meshopt_decoder.module.js';
import { RGBELoader } from '../lib/loaders/RGBELoader.js';
import { mergeGeometries } from '../lib/utils/BufferGeometryUtils.js';
import { initHumans, humanInstance, loadHuman, humanGait, humanHold, humanApplyHold, humanRelax, HUMAN_SLUGS } from './humans.js';
import { initChars, charInstance, charPlay, charBone, charGunClearance, charGripGun, charPeds, charMeta } from './chars.js';
import { initDialogue, dialogueTick } from './dialogue.js';
import { initHotels, updateHotels } from './hotels.js';
import { initJet, updateJet } from './jet.js';
import * as VEH from './vehicles30.js';
import { initTouch } from './touch.js';
import { parkPalaceCars, paintApron } from './parkcars.js';
const liveMixers = [];        // mixers for figures that are not street peds (palace guards, hosts)
window.__liveMixers = liveMixers;
import { buildOSMCity } from './osmcity.js';
import { makeState, stepCar, DEFAULT_PARAMS, speedKmh } from './carphys.js';
import { createDriftFX } from './drift.js';
import { buildNavGraph, route as navRoute } from './nav.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const SHOT = params.has('shot');
const Y = new THREE.Vector3(0, 1, 0);

/* ---------------- renderer / scene ---------------- */
const canvas = $('gl');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.localClippingEnabled = true;
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.0)); // start low, the auto-quality raises it if the phone can hold 45+
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.95;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;    // soft sun shadows, tight frustum around the player
renderer.shadowMap.autoUpdate = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(55, 1, 0.08, 300);   // fog hides the cut; 1400 m of draw distance killed the phone
const MAX_ANISO = renderer.capabilities.getMaxAnisotropy();

const world = new THREE.Group();
scene.add(world);

const sun = new THREE.DirectionalLight(0xfff0dd, 3);
sun.castShadow = true;
sun.shadow.mapSize.set(512, 512);   // one sun, small map: a mid-range Mali cannot afford more
sun.shadow.camera.left = -40; sun.shadow.camera.right = 40;
sun.shadow.camera.top = 40; sun.shadow.camera.bottom = -40;
sun.shadow.camera.near = 1; sun.shadow.camera.far = 260;
sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.04;
scene.add(sun); scene.add(sun.target);
const fill = new THREE.DirectionalLight(0x9fb4d0, 0.4);
fill.position.set(40, 30, 30);
scene.add(fill);
// sky/ground ambient so faces turned away from the sun are not pitch black
const hemiAmb = new THREE.HemisphereLight(0xbcd6f0, 0x6b6152, 1.15);
scene.add(hemiAmb);

/* ---------------- textures ---------------- */
const TL = new THREE.TextureLoader();
// photo textures from ambientcg (CC0), tiled in real-world units
const TEX = (f, rx, ry) => {
  const t = TL.load('assets/tex/' + f);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(rx === undefined ? 1 : rx, ry === undefined ? 1 : ry);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
};
const texCache = new Map();
function loadTex(path, { srgb = false, repeat = null } = {}) {
  const key = path + '|' + (repeat ? repeat.join(',') : '');
  if (texCache.has(key)) return texCache.get(key);
  const t = TL.load(path);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = Math.min(8, MAX_ANISO);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.repeat.set(repeat[0], repeat[1]);
  texCache.set(key, t);
  return t;
}
const hdrCache = new Map();
function loadHDR(path) {
  if (!hdrCache.has(path)) {
    hdrCache.set(path, new Promise((res) => {
      if (/\.jpe?g$/i.test(path)) {
        // a 2048x1024 JPEG sky is 120 KB against 1.4 MB for the HDR, and the difference is
        // invisible behind the tone mapper. Same equirect mapping, so nothing downstream changes.
        TL.load(path, (t) => {
          t.mapping = THREE.EquirectangularReflectionMapping;
          t.colorSpace = THREE.SRGBColorSpace;
          res(t);
        }, undefined, () => res(null));
        return;
      }
      new RGBELoader().load(path, (t) => { t.mapping = THREE.EquirectangularReflectionMapping; res(t); }, undefined, () => res(null));
    }));
  }
  return hdrCache.get(path);
}

const CAR_MODEL = {
  ferrari: 'q-car', 'family-sedan': 'q-car', shabah: 'q-car', suv: 'q-suv', lexus: 'q-suv', hilux: 'q-suv', shas: 'q-suv', supercar: 'k-hatchback-sports', 'muscle-car': 'k-sedan', 'rally-car': 'k-hatchback-sports',
  shas: 'k-delivery', hilux: 'k-delivery', lexus: 'k-suv', shabah: 'k-sedan',
  'pickup-truck': 'pickup-truck', hilux: 'pickup-truck', 'family-sedan': 'k-sedan', suv: 'k-suv', taxi: 'k-taxi',
  'city-taxi': 'k-taxi', van: 'k-van', 'city-bus': 'k-van', truck: 'k-truck',
  'cement-mixer-truck': 'k-garbage-truck', 'classic-coupe': 'k-hatchback-sports',
};
const KENNEY_WHEEL = { FL: 'wheel-front-left', FR: 'wheel-front-right', RL: 'wheel-back-left', RR: 'wheel-back-right' };
function findWheel(car, tag) {
  const direct = car.getObjectByName('wheel_' + tag) || car.getObjectByName('wheel_' + tag.toLowerCase())
    || car.getObjectByName(KENNEY_WHEEL[tag]);
  if (direct) return direct;
  const want = { FL: /front.?left.?wheel/i, FR: /front.?right.?wheel/i, RL: /back.?left.?wheel|rear.?left.?wheel/i, RR: /back.?right.?wheel|rear.?right.?wheel/i }[tag];
  let found = null;
  car.traverse((o) => { if (!found && want.test(o.name || '')) found = o; });
  return found;
}
const CAR_LEN = { 'cruiser-motorcycle': 2.35, 'sport-motorcycle': 2.1, 'city-bus': 10.0, 'cement-mixer-truck': 7.2,
  'q-car': 4.5, 'q-suv': 4.8, 'k-sedan': 4.55, 'k-taxi': 4.55, 'k-hatchback-sports': 4.2, 'k-suv': 4.75, 'k-van': 5.1,
  'pickup-truck': 5.3, hilux: 5.3, 'k-delivery': 5.0, 'k-truck': 6.4, 'k-truck-flat': 6.4, 'k-garbage-truck': 7.0, 'k-firetruck': 7.2, 'k-police': 4.7, 'k-ambulance': 5.2 };
function carLenOf(slug) { return CAR_LEN[slug] || 4.65; }
function carModelOf(slug) { return CAR_MODEL[slug] || slug; }
const NO_COCKPIT = ['cruiser-motorcycle', 'sport-motorcycle', 'city-bus', 'cement-mixer-truck'];
function hasCockpit(slug) { return NO_COCKPIT.indexOf(slug) < 0; }

/* ---------------- levels ---------------- */
const LEVELS = [
  {
    id: 'city', speedLimit: 60, name: 'مدينة نهار', desc: 'شوارع وتقاطعات ومبانٍ — اجمع القطع', tag: 'اجمع ١٠ قطع',
    sky: 'assets/sky-day.jpg', env: 'assets/sky-day.jpg',
    envI: 0.85, bgI: 1.0, exposure: 0.86, sunColor: 0xfff2e2, sunI: 2.3, sunPos: [-70, 95, -55],
    fog: [0xcfd6dc, 380, 1500], night: false, city: true,
    objective: { type: 'collect', target: 10, limit: 0 },
  },
  {
    id: 'coast', speedLimit: 120, name: 'طريق ساحلي', desc: 'غروب على طريق طويل — سباق ضد الوقت', tag: '٣ نقاط في ١٠٠ث',
    sky: 'assets/belfast_sunset.jpg', env: 'assets/belfast_sunset.jpg',
    envI: 1.15, bgI: 1.05, exposure: 0.98, sunColor: 0xffb173, sunI: 2.4, sunPos: [-30, 26, -34],
    fog: [0xbfa184, 250, 900], night: false, city: false,
    objective: { type: 'time', target: 3, limit: 100 },
  },
  {
    id: 'night', speedLimit: 60, name: 'مدينة ليل', desc: 'شوارع مضاءة — اجمع القطع قبل الوقت', tag: '١٢ قطعة في ١٢٠ث',
    sky: 'assets/qwantani_night.jpg', env: 'assets/qwantani_night.jpg',
    envI: 0.85, bgI: 0.38, exposure: 1.2, sunColor: 0x9fb8ff, sunI: 0.55, sunPos: [-40, 80, 30],
    fog: [0x0d1420, 120, 620], night: true, city: true,
    objective: { type: 'collect', target: 12, limit: 120 },
  },
];

/* ---------------- game state ---------------- */
const state = {
  levelIndex: 0, players: 1, turn: 1, phase: 'menu',
  speed: 0, steer: 0, heading: 0, pos: new THREE.Vector3(0, 0, 0),
  gear: 'N', cam: 'cockpit', mode: 'car',
  score: 0, progress: 0, timeLeft: 0, timeLimit: 0,
  scores: [0, 0], startPos: new THREE.Vector3(), startHeading: 0,
};
let colliders = [];
let osmCollide = null;      // spatial grid from the real OSM city
const garageCols = [];      // garage walls/pillars: checked every car step, they are not in the OSM grid
let osmCity = null;         // everything buildOSMCity returned
let osmPedsReal = false;
let poles = [];
window.__state = state;
window.__input = null;
// ---- SABA module registry: the vehicles and weapons teams hand over standalone files.
// I own index.html and this file; they never touch it. A module calls
// window.SABA.registerVehicles(mod) / registerWeapons(mod) once it is loaded, and may
// implement mod.init(api) to build its content. api is read lazily, so a module can be
// loaded before or after the world is built.
window.SABA = window.SABA || { mods: {}, ready: false };
window.SABA.api = {
  THREE,
  get scene() { return scene; },
  get camera() { return camera; },
  get renderer() { return renderer; },
  get carRoot() { return carRoot; },
  get state() { return state; },
  get city() { return (typeof osmCity !== 'undefined') ? osmCity : null; },
  get playerHouse() { return window.__playerHouse || null; },
  // modules add their own solid boxes here; the car physics checks this array every step
  solid(x0, z0, x1, z1, y0, y1) { garageCols.push({ x0, z0, x1, z1, y0: y0 === undefined ? 0 : y0, y1: y1 === undefined ? 3 : y1 }); },
  groundY(x, z) { try { return window.__gy ? window.__gy(x, z) : 0; } catch (e) { return 0; } },
  toast(msg) { try { toast(String(msg)); } catch (e) {} }
};
window.SABA.registerVehicles = (mod) => {
  window.SABA.mods.vehicles = mod;
  try { if (mod && typeof mod.init === 'function') mod.init(window.SABA.api); } catch (e) { window.__vehErr = String(e); }
  return true;
};
window.SABA.registerWeapons = (mod) => {
  window.SABA.mods.weapons = mod;
  try { if (mod && typeof mod.init === 'function') mod.init(window.SABA.api); } catch (e) { window.__wepErr = String(e); }
  return true;
};
window.__sabaMods = () => ({ vehicles: !!window.SABA.mods.vehicles, weapons: !!window.SABA.mods.weapons, vehErr: window.__vehErr || null, wepErr: window.__wepErr || null });

window.__tp = (x, z, h) => { state.pos.set(x, 0, z); if (h !== undefined) state.heading = h; state.speed = 0; try { carRoot.position.x = x; carRoot.position.z = z; carRoot.rotation.y = state.heading; updateCamera(0.016, true); } catch (e) {} return [x, z]; };

// walk-mode teleport: the only honest way to test the house entry is to put the character on the
// doorstep and let the walk loop carry him in (window.__goWalkAt(x, z))
window.__goWalkAt = (x, z, h) => {
  try {
    state.mode = 'walk';
    state.speed = 0;
    if (h !== undefined) walkerHeading = h;
    if (!walkerObj) { try { spawnWalker(); } catch (e) {} }
    try { window.__input = input; } catch (e) {}
    if (walkerObj) { walkerObj.position.set(x, 0, z); walkerObj.visible = true; }
    updateCamera(0.016, true);
    return [x, z, state.mode];
  } catch (e) { return String(e); }
};
window.__knockPole = (p, dx, dz) => knockPole(p, dx, dz);
window.__wpos = () => (walkerObj ? walkerObj.position.toArray().map((n) => +n.toFixed(2)) : null);
window.__gy = (x, z) => garageGroundY(x, z);
window.__drive = (gas, brake) => { input.gas = !!gas; input.brake = !!brake; window.__input = input; return [input.gas, input.brake]; };
try { window.__input = input; } catch (e) {}
let traffic = [];
let coinMesh = null, coinData = [];
let currentMission = 0; // index into MISSIONS, set when a level starts
let checkpointObjs = [];
let activeCheckpoint = 0;
let worldBounds = 170;
let cityLimit = 1e6;   // hard wall radius for the current level (city sets it)
let currentLevel = LEVELS[0];
const levelCache = new Map();

/* ---------------- HUD helpers ---------------- */
const speedEl = $('speed'), gearEl = $('gear'), needleEl = $('needle'), wheelEl = $('wheel');
const objTextEl = $('objText'), toastEl = $('toast');
let toastTimer = 0;
function toast(msg, ms = 1400) {
  toastEl.textContent = msg;
  toastEl.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('on'), ms);
}
// no missions: the objective bar and the mission list are gone, the activities stay optional
if (objTextEl && objTextEl.parentElement) objTextEl.parentElement.style.display = 'none';
function setObjectiveText(t) { if (objTextEl) objTextEl.textContent = ''; }

/* ---------------- car ---------------- */
const carRoot = new THREE.Group();
scene.add(carRoot);
const wheelPivots = [];
let steerWheelNode = null;
let steerPivotWheel = null;
const steerAxis = new THREE.Vector3(0, 0, 1);
let wiperNode = null;
let carModel = null;
let headlightL = null, headlightR = null;
let mirrorMesh = null;
const mirrorRT = new THREE.WebGLRenderTarget(64, 36, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
const mirrorCam = new THREE.PerspectiveCamera(42, 64 / 36, 0.1, 400);
let mirrorMat = null;
// when the reflection is off the mirror still reads as glass, never as a black hole
const mirrorFallbackMat = new THREE.MeshPhysicalMaterial({ color: 0xc6d9e6, roughness: 0.12, metalness: 0.45, transparent: true, opacity: 0.62, envMapIntensity: 1.5, side: THREE.DoubleSide });
let mirrorAcc = 0, mirrorOff = true;   // the mirror re-renders the whole scene: off until the device proves it can afford it (fps > 48)
const gearBox = { gear: 1, rpm: 900 };
const GEAR_UP = [0, 45, 80, 115, 150, 185, 9999];

function disposeCar() {
  while (carRoot.children.length) {
    const c = carRoot.children[0];
    carRoot.remove(c);
    c.traverse && c.traverse((o) => { if (o.geometry && o.geometry.dispose) o.geometry.dispose(); });
  }
  peds.length = 0;
  wheelPivots.length = 0;
  steerWheelNode = null;
  steerPivotWheel = null;
  mirrorMesh = null;
  carModel = null;
  wiperNode = null;
}


/* shared finishing pass for every car, GLB or built from boxes */
function finalizeCar(car, resolve) {
  // cheap blob shadow under the car instead of a shadow map
  try {
    const bc = document.createElement('canvas'); bc.width = bc.height = 128;
    const bg = bc.getContext('2d');
    const grd = bg.createRadialGradient(64, 64, 6, 64, 64, 62);
    grd.addColorStop(0, 'rgba(0,0,0,0.55)'); grd.addColorStop(0.65, 'rgba(0,0,0,0.28)'); grd.addColorStop(1, 'rgba(0,0,0,0)');
    bg.fillStyle = grd; bg.fillRect(0, 0, 128, 128);
    const bt = new THREE.CanvasTexture(bc);
    const blob = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 5.2), new THREE.MeshBasicMaterial({ map: bt, transparent: true, depthWrite: false, opacity: 0.9 }));
    blob.rotation.x = -Math.PI / 2; blob.position.y = 0.03; blob.renderOrder = 1;
    carRoot.add(blob);
    carBlob = blob;
  } catch (e) {}
  carModel = car;
  car.updateWorldMatrix(true, true);
  for (const tag of ['FL', 'FR', 'RL', 'RR']) {
    const node = findWheel(car, tag);
    if (!node) continue;
    const c = new THREE.Box3().setFromObject(node).getCenter(new THREE.Vector3());
    const local = carRoot.worldToLocal(c.clone());
    const steerPivot = new THREE.Group();
    steerPivot.position.copy(local);
    carRoot.add(steerPivot);
    const spinPivot = new THREE.Group();
    steerPivot.add(spinPivot);
    spinPivot.attach(node);
    wheelPivots.push({ steerPivot, spinPivot, front: tag[0] === 'F' });
  }
  steerWheelNode = car.getObjectByName('steering_wheel') || car.getObjectByName('steeringwheel') || null;
  if (steerWheelNode) {
    carRoot.updateMatrixWorld(true);
    const wb = new THREE.Box3().setFromObject(steerWheelNode);
    const wc = wb.getCenter(new THREE.Vector3());
    const ws = wb.getSize(new THREE.Vector3());
    if (ws.x <= ws.y && ws.x <= ws.z) steerAxis.set(1, 0, 0);
    else if (ws.y <= ws.x && ws.y <= ws.z) steerAxis.set(0, 1, 0);
    else steerAxis.set(0, 0, 1);
    steerPivotWheel = new THREE.Group();
    steerPivotWheel.position.copy(carRoot.worldToLocal(wc.clone()));
    carRoot.add(steerPivotWheel);
    steerPivotWheel.attach(steerWheelNode);
  }
  try { buildSimpleInterior(); } catch (e) {}
  anchorCockpit();
  scene.updateMatrixWorld(true);
  resolve();
}

/* ---------------- the player's pickup: a real Mitsubishi L200 model ----------------
   The old body was built from boxes and read as a cardboard crate from outside and inside
   alike. This uses the CC-BY 3.0 "Mitsubishi L200" model by Muhammad Reyhan (via poly.pizza),
   turned nose-first into -Z, scaled to the pickup's real footprint (5.15 m long, ~1.89 m roof),
   and its four wheel meshes are re-parented under wheel_FL/FR/RL/RR so the existing spin and
   steer pivots drive them. Materials are rebuilt: clearcoated paint, real glass, rubber tyres,
   chrome rims, lit lamps. The hand-built cab interior stays inside the model's shell. */
let isPickupCar = false;
let pickupCabShift = 0;                       // cab offset vs the old box cab, set on load
let pickupGeom = { frontAxleZ: -1.74, rearAxleZ: 1.32, len: 5.15, roofY: 1.89 };
function buildPickupCar(slug) {
  return new Promise((resolve) => {
    isPickupCar = true;
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    loader.load('assets/cars/l200.glb', (gltf) => {
      const car = gltf.scene;
      car.name = 'pickup-truck';
      // the model ships nose toward +Z; every car here drives nose-first into -Z
      car.rotation.y = Math.PI;
      car.updateWorldMatrix(true, true);
      let bb = new THREE.Box3().setFromObject(car);
      let sz = bb.getSize(new THREE.Vector3());
      car.scale.setScalar(5.15 / Math.max(sz.z, 0.001));
      car.updateWorldMatrix(true, true);
      bb = new THREE.Box3().setFromObject(car);
      const ctr = bb.getCenter(new THREE.Vector3());
      car.position.x -= ctr.x;
      car.position.z -= ctr.z;
      car.position.y -= bb.min.y;
      car.updateWorldMatrix(true, true);

      // --- materials ---
      const PAINT = new THREE.MeshPhysicalMaterial({ color: 0xe8eae4, roughness: 0.26, metalness: 0.86, clearcoat: 1.0, clearcoatRoughness: 0.05, envMapIntensity: 1.7 });
      const TRIM = new THREE.MeshStandardMaterial({ color: 0x2c3036, roughness: 0.62, metalness: 0.35, envMapIntensity: 1.0 });
      const CHROME = new THREE.MeshStandardMaterial({ color: 0xc6cbd0, roughness: 0.16, metalness: 1.0, envMapIntensity: 1.8 });
      const GLASS = new THREE.MeshPhysicalMaterial({ color: 0x9fb6c6, roughness: 0.04, metalness: 0.0, transparent: true, opacity: 0.30, depthWrite: false, envMapIntensity: 1.6, side: THREE.DoubleSide });
      const TYRE = new THREE.MeshStandardMaterial({ color: 0x131416, roughness: 0.95, metalness: 0.02 });
      const RIM = new THREE.MeshStandardMaterial({ color: 0xa9aeb4, roughness: 0.28, metalness: 0.92, envMapIntensity: 1.6 });
      const LAMP = new THREE.MeshStandardMaterial({ color: 0xf7f2e2, roughness: 0.18, metalness: 0.1, emissive: 0xfff0cc, emissiveIntensity: 0.30 });
      const TAIL = new THREE.MeshStandardMaterial({ color: 0xa11c17, roughness: 0.30, metalness: 0.2, emissive: 0x8c0f0c, emissiveIntensity: 0.40 });
      const bodyMat = {
        M_0136_Charcoal: PAINT, M_0135_DarkGray: TRIM, Color_M08: TRIM, Color_L05: GLASS,
        Color_M06: CHROME, M_0132_LightGray: TRIM, M_0134_DimGray: CHROME, Color_M00: CHROME,
        M_0010_Snow: CHROME, M_0130_Gainsboro: LAMP, FrontColor: LAMP, Color_A05: TAIL,
        Color_D05: LAMP, Color_M02: TRIM, M_0137_Black: TRIM
      };
      const wheelMat = { Color_M08: TYRE, Color_M06: RIM, M_0137_Black: RIM, M_0132_LightGray: RIM };

      // --- split the four wheels out so the pivots can spin and steer them ---
      const kids = [];
      car.traverse((o) => { if (o.isMesh) kids.push(o); });
      const wheels = [];
      for (const m of kids) {
        const b = new THREE.Box3().setFromObject(m);
        const s2 = b.getSize(new THREE.Vector3());
        if (s2.y > 0.50 && s2.y < 1.10 && s2.z < 1.10 && s2.x < 0.60) wheels.push({ m, b });
      }
      carRoot.updateMatrixWorld(true);
      for (const w of wheels) {
        const c = w.b.getCenter(new THREE.Vector3());
        const tag = (c.z < 0 ? 'F' : 'R') + (c.x < 0 ? 'L' : 'R');
        w.m.name = 'wheel_' + tag;
        w.m.userData.__wheel = true;
      }
      const wheelSet = new Set(wheels.map((w) => w.m));
      car.traverse((o) => {
        if (!o.isMesh) return;
        o.castShadow = true;
        o.receiveShadow = true;
        o.frustumCulled = false;
        o.userData.__keep = true;          // the cockpit clip must not slice the body open
        const nm = (o.material && o.material.name) || '';
        const isW = wheelSet.has(o);
        o.material = isW ? (wheelMat[nm] || TYRE) : (bodyMat[nm] || TRIM);
      });

      // --- where the axles and roof actually landed, so the cab and the eye can follow ---
      carRoot.add(car);
      carRoot.updateMatrixWorld(true);
      const wc = {};
      for (const t of ['FL', 'FR', 'RL', 'RR']) {
        const o = car.getObjectByName('wheel_' + t);
        if (o) wc[t] = carRoot.worldToLocal(new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3()));
      }
      if (wc.FL && wc.FR) pickupGeom.frontAxleZ = (wc.FL.z + wc.FR.z) / 2;
      if (wc.RL && wc.RR) pickupGeom.rearAxleZ = (wc.RL.z + wc.RR.z) / 2;
      const topBB = new THREE.Box3().setFromObject(car);
      pickupGeom.roofY = topBB.max.y;
      pickupCabShift = -0.02;   // the hand-built cab already lines up with the model's windscreen
      finalizeCar(car, resolve);
    }, undefined, (err) => { console.warn('pickup load failed', err && err.message); resolve(); });
  });
}

function buildTevyCar(slug) {
  // The pickup has no usable CC0 model, so it is built from boxes at real proportions.
  if (slug === 'pickup-truck' || slug === 'hilux') return buildPickupCar(slug);
  return new Promise((resolve) => {
    const draco = new DRACOLoader().setDecoderPath('./lib/draco/');
    const ktx2 = new KTX2Loader().setTranscoderPath('./lib/basis/').detectSupport(renderer);
    new GLTFLoader().setDRACOLoader(draco).setKTX2Loader(ktx2).setMeshoptDecoder(MeshoptDecoder).load('assets/cars/' + carModelOf(slug) + '.glb', (gltf) => {
      const car = gltf.scene;
      car.updateWorldMatrix(true, true);
      const bb0 = new THREE.Box3().setFromObject(car);
      const size0 = new THREE.Vector3(); bb0.getSize(size0);
      const c0 = new THREE.Vector3(); bb0.getCenter(c0);
      const wheelC = (n) => { const o = car.getObjectByName(n); return o ? new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3()) : null; };
      const fl = wheelC('wheel_FL') || wheelC('wheel_fl') || wheelC('wheel-front-left');
      const bl = wheelC('wheel_RL') || wheelC('wheel_rl') || wheelC('wheel-back-left');
      const longAxis = size0.x >= size0.z ? 'x' : 'z';
      if (longAxis === 'x') car.rotation.y = Math.PI / 2;
      else if (fl && fl.z > c0.z) car.rotation.y = Math.PI;
      else if (fl && bl && Math.abs(fl.z - bl.z) < 0.01 && fl.x > c0.x) car.rotation.y = -Math.PI / 2;
      car.updateWorldMatrix(true, true);
      const bb1 = new THREE.Box3().setFromObject(car);
      const size1 = new THREE.Vector3(); bb1.getSize(size1);
      const s = (carLenOf(slug) - 0.15) / Math.max(size1.x, size1.z);
      car.scale.setScalar(s);
      car.updateWorldMatrix(true, true);
      const bb2 = new THREE.Box3().setFromObject(car);
      car.position.y -= bb2.min.y;
      car.traverse((o) => {
        if (!o.isMesh) return;
        o.castShadow = false;
        o.receiveShadow = true;
        o.frustumCulled = false;
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) {
          if (!m) continue;
          m.envMapIntensity = 1.1;
          const n = (m.name || '').toLowerCase();
          if (/window|glass|windshield/.test(n)) {
            m.transparent = true; m.opacity = 0.35; m.roughness = 0.08; m.metalness = 0.0;
            m.color && m.color.set(0x8fa6b8); m.depthWrite = false;
          } else if (/headlight|head_light|light_front/.test(n)) {
            m.emissive = new THREE.Color(0xfff2cc); m.emissiveIntensity = 0.35; m.roughness = 0.2;
          } else if (/taillight|tail_light|light_back|brake/.test(n)) {
            m.emissive = new THREE.Color(0xff3322); m.emissiveIntensity = 0.45; m.roughness = 0.3;
          } else if (/black|tyre|tire|grey|gray/.test(n)) {
            m.roughness = 0.75; m.metalness = 0.05;
          } else {
            m.roughness = 0.35; m.metalness = 0.22;
          }
        }
      });
      car.traverse((o) => {
        if (!o.isMesh) return;
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) {
          if (!m || !m.name) continue;
          if (/interior_light/i.test(m.name)) {
            m.color.set(0x33363a); m.roughness = 0.92; m.metalness = 0.0; m.emissive && m.emissive.set(0x000000);
          }
        }
      });
      carRoot.add(car);
      try { buildSimpleInterior(); } catch (e) {}
      car.traverse((o) => {
        if (!o.isMesh) return;
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) {
          if (m && m.name && /interior|leather|carpet|seat/i.test(m.name)) { carInteriorMeshes.push(o); break; }
        }
      });
      finalizeCar(car, resolve);
    }, undefined, (err) => { console.warn('car load failed', slug, err && err.message); resolve(); });
  });
}

/* ---------------- door cut: some models (the Ferrari) ship as one body mesh ---------------- */
/* Pull the triangles of the driver door (plus its window) out of the shell into their own node,
   so the door can actually swing open. The cut is a box in car space; the seam is invisible while
   the door is shut because the two halves are the original geometry. */
function splitCarDoor(car) {
  if (!car || car.getObjectByName('door_FL')) return null;
  car.updateWorldMatrix(true, true);
  const bb = new THREE.Box3().setFromObject(car);
  const size = new THREE.Vector3(); bb.getSize(size);
  const ctr = new THREE.Vector3(); bb.getCenter(ctr);
  if (!size.x || !size.z) return null;
  const longX = size.x >= size.z;
  const L = longX ? 'x' : 'z', W = longX ? 'z' : 'x';
  const len = longX ? size.x : size.z, hgt = size.y;
  const centerOf = (name) => {
    const o = car.getObjectByName(name);
    return o ? new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3()) : null;
  };
  const head = centerOf('lights'), tail = centerOf('lights_red'), wheel = centerOf('steering_wheel');
  const frontSign = (head && tail) ? (Math.sign(head[L] - tail[L]) || 1) : 1;
  const sideSign = wheel ? (Math.sign(wheel[W] - ctr[W]) || -1) : -1;
  const front = ctr[L] + frontSign * len / 2;
  // door sits behind the front wheel arch: 0.24 to 0.60 of the car length back from the nose
  const a1 = front - frontSign * 0.24 * len, a2 = front - frontSign * 0.60 * len;
  const box = new THREE.Box3();
  box.min[L] = Math.min(a1, a2); box.max[L] = Math.max(a1, a2);
  box.min.y = bb.min.y + 0.30 * hgt; box.max.y = bb.min.y + 0.76 * hgt;
  if (sideSign > 0) { box.min[W] = ctr[W]; box.max[W] = bb.max[W] + 0.01; }
  else { box.min[W] = bb.min[W] - 0.01; box.max[W] = ctr[W]; }
  const hinge = new THREE.Vector3();
  hinge[L] = front - frontSign * 0.26 * len;
  hinge.y = bb.min.y + 0.52 * hgt;
  hinge[W] = sideSign > 0 ? bb.max[W] - 0.09 : bb.min[W] + 0.09;

  const carInv = new THREE.Matrix4().copy(car.matrixWorld).invert();
  const pivot = new THREE.Group();
  pivot.name = 'door_FL';
  pivot.userData.rest = 0;
  pivot.userData.openSign = sideSign > 0 ? 1 : -1;   // rear edge swings outward, away from the cabin
  pivot.position.copy(hinge);
  const hingeInv = new THREE.Matrix4().makeTranslation(hinge.x, hinge.y, hinge.z).invert();
  let taken = 0;
  const meshes = [];
  car.traverse((o) => { if (o.isMesh && o.geometry && (o.name === 'body' || o.name === 'glass')) meshes.push(o); });
  for (const mesh of meshes) {
    const g = mesh.geometry;
    const pos = g.attributes.position;
    if (!pos) continue;
    const idx = g.index;
    const rel = new THREE.Matrix4().multiplyMatrices(carInv, mesh.matrixWorld);
    const v = new THREE.Vector3();
    const triN = Math.floor((idx ? idx.count : pos.count) / 3);
    const keep = [], take = [];
    for (let t = 0; t < triN; t++) {
      const ia = idx ? idx.getX(t * 3) : t * 3;
      const ib = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
      const ic = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
      v.set((pos.getX(ia) + pos.getX(ib) + pos.getX(ic)) / 3,
            (pos.getY(ia) + pos.getY(ib) + pos.getY(ic)) / 3,
            (pos.getZ(ia) + pos.getZ(ib) + pos.getZ(ic)) / 3);
      v.applyMatrix4(rel);
      if (box.containsPoint(v)) take.push(ia, ib, ic); else keep.push(ia, ib, ic);
    }
    if (!take.length) continue;
    const dg = new THREE.BufferGeometry();
    for (const k in g.attributes) dg.setAttribute(k, g.attributes[k]);
    dg.setIndex(take);
    dg.computeBoundingSphere();
    g.setIndex(keep);
    g.computeBoundingSphere();
    const doorMat = mesh.material && mesh.material.clone ? mesh.material.clone() : mesh.material;
    if (doorMat && doorMat.side !== undefined) doorMat.side = THREE.DoubleSide;
    const dm = new THREE.Mesh(dg, doorMat);
    dm.castShadow = false;
    dm.receiveShadow = true;
    dm.frustumCulled = false;
    dm.matrixAutoUpdate = false;
    dm.matrix.multiplyMatrices(hingeInv, rel);
    pivot.add(dm);
    taken += take.length / 3;
  }
  if (!taken) return null;
  // inner door card: the shell is a single-sided skin, so without this the open door looks hollow
  {
    const cardMat = new THREE.MeshStandardMaterial({ color: 0x1b1e22, roughness: 0.86, metalness: 0.08, side: THREE.DoubleSide });
    const spanL = box.max[L] - box.min[L];
    const spanY = box.max.y - box.min.y;
    const cw = longX ? spanL : 0.05;   // thin across the car, long along the door
    const cd = longX ? 0.05 : spanL;
    const card = new THREE.Mesh(new THREE.BoxGeometry(cw, spanY * 0.94, cd), cardMat);
    const ctr2 = new THREE.Vector3();
    ctr2[L] = (box.min[L] + box.max[L]) / 2;
    ctr2.y = (box.min.y + box.max.y) / 2;
    ctr2[W] = sideSign * (Math.abs(sideSign > 0 ? box.max[W] : box.min[W]) - 0.14);
    card.position.copy(ctr2).sub(hinge);
    card.castShadow = false;
    card.receiveShadow = true;
    pivot.add(card);
  }
  car.add(pivot);
  window.__doorCut = { tris: taken, side: sideSign, box: [box.min.toArray().map((n) => +n.toFixed(2)), box.max.toArray().map((n) => +n.toFixed(2))] };
  return pivot;
}


/* ---------------- simple car interior (cockpit only, < 5k tris) ---------------- */
let interiorGroup = null, gaugeCanvas = null, gaugeCtx = null, gaugeTex = null, gaugeT = 0, intSteer = null;

/* The pickup's own cabin, laid out in real car-space metres (cab 1.8 m wide, floor 0.92 m,
   roof 1.86 m) instead of a scaled-down hatchback interior. Every part is __keep so the
   cockpit clip plane and the shell-hide rule leave it alone. */
function buildPickupInterior() {
  if (interiorGroup || !carRoot) return;
  const g = new THREE.Group();
  g.name = 'carInterior';
  const dashMat = new THREE.MeshStandardMaterial({ color: 0x24262a, roughness: 0.88, metalness: 0.04 });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0x3a3d42, roughness: 0.8 });
  const doorMat = new THREE.MeshStandardMaterial({ color: 0x8b8478, roughness: 0.9 });
  const headMat = new THREE.MeshStandardMaterial({ map: TEX('leather.jpg', 4, 4), color: 0xd9d6ce, roughness: 0.98 });
  const chromeM2 = new THREE.MeshStandardMaterial({ color: 0xb8bdc2, roughness: 0.22, metalness: 0.92 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x1f2126, roughness: 0.6 });
  const seatMat = new THREE.MeshStandardMaterial({ map: TEX('leather.jpg', 2, 2), color: 0x6a4a38, roughness: 0.72, metalness: 0.04 });
  const bx = (w, h, d, x, y, z, mat) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z); m.frustumCulled = false; g.add(m); return m;
  };
  // dash across the full cab width, with the binnacle in front of the driver
  bx(1.66, 0.28, 0.42, 0, 1.05, -1.06, dashMat);
  bx(1.66, 0.05, 0.36, 0, 1.20, -1.04, trimMat);
  const hood = bx(0.50, 0.035, 0.18, -0.42, 1.34, -0.86, dashMat); hood.rotation.x = -0.30;
  // gauge cluster: the live canvas
  gaugeCanvas = document.createElement('canvas');
  gaugeCanvas.width = 512; gaugeCanvas.height = 160;
  gaugeCtx = gaugeCanvas.getContext('2d');
  gaugeTex = new THREE.CanvasTexture(gaugeCanvas);
  gaugeTex.colorSpace = THREE.SRGBColorSpace;
  const cluster = new THREE.Mesh(new THREE.PlaneGeometry(0.36, 0.112),
    new THREE.MeshBasicMaterial({ map: gaugeTex, toneMapped: false }));
  const bezel = bx(0.44, 0.185, 0.06, -0.42, 1.24, -0.845, new THREE.MeshStandardMaterial({ color: 0x101114, roughness: 0.95 }));
  bezel.rotation.x = -0.24;
  cluster.position.set(-0.42, 1.24, -0.80);
  cluster.rotation.x = -0.24;
  cluster.frustumCulled = false;
  g.add(cluster);
  // centre console: radio, vents, switches
  bx(0.30, 0.24, 0.60, 0.06, 0.98, -0.70, dashMat);
  const radio = bx(0.24, 0.10, 0.03, 0.06, 1.05, -0.42, darkMat);
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.14, 0.05),
    new THREE.MeshBasicMaterial({ color: 0x1d3a2a, toneMapped: false }));
  screen.position.set(0.06, 1.06, -0.405); screen.frustumCulled = false; g.add(screen);
  for (const vx of [-0.06, 0.18]) bx(0.10, 0.06, 0.02, vx, 1.12, -0.88, darkMat);
  bx(0.28, 0.17, 0.03, 0.06, 1.17, -0.90, chromeM2);
  const screenGlass = new THREE.Mesh(new THREE.PlaneGeometry(0.245, 0.135),
    new THREE.MeshBasicMaterial({ color: 0x0a1016, toneMapped: false }));
  screenGlass.position.set(0.06, 1.17, -0.884); screenGlass.frustumCulled = false; g.add(screenGlass);
  const screenMap = new THREE.Mesh(new THREE.PlaneGeometry(0.215, 0.115),
    new THREE.MeshBasicMaterial({ color: 0x1b3a4a, toneMapped: false }));
  screenMap.position.set(0.06, 1.17, -0.882); screenMap.frustumCulled = false; g.add(screenMap);
  for (let i = 0; i < 3; i++) bx(0.04, 0.02, 0.02, -0.02 + i * 0.07, 1.01, -0.40, trimMat);
  // three-spoke wheel
  const wheelG = new THREE.Group();
  wheelG.position.set(-0.42, 1.02, -0.74);
  wheelG.rotation.x = -0.28;
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.022, 8, 22), darkMat);
  rim.frustumCulled = false; wheelG.add(rim);
  for (let i = 0; i < 3; i++) {
    const sp = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.18, 0.022), darkMat);
    sp.position.y = -0.085; sp.rotation.z = (i - 1) * 2.0; sp.frustumCulled = false; wheelG.add(sp);
  }
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.035, 12), trimMat);
  hub.rotation.x = Math.PI / 2; hub.frustumCulled = false; wheelG.add(hub);
  // hands on the wheel at ten and two: palm, four fingers curled over the rim, a thumb on the
  // inside, and a forearm running off the bottom of the frame. All parented to the wheel, so they
  // turn with it, which is what makes the shot read as driving.
  const skinMat = new THREE.MeshStandardMaterial({ color: 0xa9784f, roughness: 0.95, metalness: 0.0 });
  const sleeveMat = new THREE.MeshStandardMaterial({ color: 0x8f8b7c, roughness: 0.95 });
  for (const sx of [-1, 1]) {
    const a = sx < 0 ? Math.PI * 0.72 : Math.PI * 0.28;
    const hx = Math.cos(a) * 0.19, hy = Math.sin(a) * 0.19;
    const tang = a + Math.PI / 2;
    const palm = new THREE.Mesh(new THREE.CapsuleGeometry(0.030, 0.055, 4, 10), skinMat);
    palm.position.set(hx * 0.93, hy * 0.93, 0.030);
    palm.rotation.z = tang; palm.scale.set(1.15, 1.0, 0.85); palm.frustumCulled = false; wheelG.add(palm);
    for (let f = 0; f < 4; f++) {
      const off = (f - 1.5) * 0.021;
      const fx = hx + Math.cos(tang) * off, fy = hy + Math.sin(tang) * off;
      const fing = new THREE.Mesh(new THREE.CapsuleGeometry(0.0105, 0.052, 3, 8), skinMat);
      fing.position.set(fx * 0.985, fy * 0.985, 0.036);
      fing.rotation.z = tang; fing.rotation.x = -0.5; fing.frustumCulled = false; wheelG.add(fing);
      const tip = new THREE.Mesh(new THREE.CapsuleGeometry(0.0095, 0.026, 3, 8), skinMat);
      tip.position.set(fx * 0.90, fy * 0.90, 0.050);
      tip.rotation.z = tang; tip.rotation.x = -1.15; tip.frustumCulled = false; wheelG.add(tip);
    }
    const thumb = new THREE.Mesh(new THREE.CapsuleGeometry(0.0125, 0.058, 3, 8), skinMat);
    thumb.position.set(hx * 0.80, hy * 0.80 + sx * 0.012, 0.052);
    thumb.rotation.z = tang - sx * 0.9; thumb.rotation.x = -0.35; thumb.frustumCulled = false; wheelG.add(thumb);
    const wrist = new THREE.Mesh(new THREE.CapsuleGeometry(0.036, 0.075, 4, 10), skinMat);
    wrist.position.set(hx * 0.80, hy * 0.62, 0.010);
    wrist.rotation.z = sx * 0.30; wrist.rotation.x = -0.45; wrist.frustumCulled = false; wheelG.add(wrist);
    const sleeve = new THREE.Mesh(new THREE.CapsuleGeometry(0.055, 0.40, 5, 10), sleeveMat);
    sleeve.position.set(hx * 0.86, hy * 0.16, -0.10);
    sleeve.rotation.z = sx * 0.34; sleeve.rotation.x = -0.62; sleeve.frustumCulled = false; wheelG.add(sleeve);
    const cuff = new THREE.Mesh(new THREE.CapsuleGeometry(0.050, 0.05, 4, 10), sleeveMat);
    cuff.position.set(hx * 0.82, hy * 0.46, -0.035);
    cuff.rotation.z = sx * 0.32; cuff.rotation.x = -0.5; cuff.frustumCulled = false; wheelG.add(cuff);
  }
  g.add(wheelG);
  intSteer = wheelG;
  // manual box: gear stick, transfer lever, handbrake, three pedals
  const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.02, 0.34, 8), darkMat);
  stick.position.set(0.06, 1.06, -0.50); stick.rotation.x = 0.20; stick.frustumCulled = false; g.add(stick);
  const knob = new THREE.Mesh(new THREE.SphereGeometry(0.038, 10, 8), trimMat);
  knob.position.set(0.06, 1.23, -0.47); knob.frustumCulled = false; g.add(knob);
  const tr = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.017, 0.24, 8), darkMat);
  tr.position.set(0.24, 1.00, -0.50); tr.rotation.x = 0.24; tr.frustumCulled = false; g.add(tr);
  const brake = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.28), darkMat);
  brake.position.set(-0.08, 0.96, -0.46); brake.rotation.x = -0.30; brake.frustumCulled = false; g.add(brake);
  for (const px of [-0.62, -0.46, -0.30]) bx(0.08, 0.13, 0.02, px, 0.62, -0.94, darkMat);
  // seats with headrests
  for (const sx of [-0.42, 0.42]) {
    bx(0.48, 0.14, 0.48, sx, 1.02, -0.20, seatMat);
    const back = bx(0.48, 0.62, 0.14, sx, 1.32, 0.06, seatMat); back.rotation.x = 0.14;
    bx(0.26, 0.18, 0.12, sx, 1.66, 0.10, seatMat);
  }
  // door cards: armrest, handle, window switch
  for (const sx of [1, -1]) {
    bx(0.06, 0.46, 1.10, sx * 0.86, 1.02, -0.52, doorMat);
    bx(0.10, 0.05, 0.26, sx * 0.80, 1.06, -0.30, darkMat);
    bx(0.05, 0.04, 0.14, sx * 0.82, 1.22, -0.30, darkMat);
  }
  // headliner, visors, rear-view mirror
  bx(1.60, 0.02, 1.15, 0, 1.80, -0.58, headMat);
  for (const sx of [-0.42, 0.42]) bx(0.34, 0.02, 0.18, sx, 1.71, -1.14, headMat);
  bx(0.28, 0.10, 0.035, 0, 1.60, -1.17, darkMat);            // mirror housing
  mirrorMat = new THREE.MeshBasicMaterial({ map: mirrorRT.texture, toneMapped: false });
  const mirror = new THREE.Mesh(new THREE.PlaneGeometry(0.24, 0.078), mirrorMat);
  mirror.position.set(0, 1.60, -1.188); mirror.frustumCulled = false;
  mirror.userData.__keep = true; g.add(mirror);
  mirrorMesh = mirror;                                     // the live reflection goes here
  g.traverse((o) => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = false; o.frustumCulled = false; o.userData.__keep = true; } });
  g.position.z += pickupCabShift;
  carRoot.add(g);
  interiorGroup = g;
  drawGauges(0, 0, 1);
}

function buildSimpleInterior() {
  if (interiorGroup || !carRoot) return;
  if (isPickupCar) { buildPickupInterior(); return; }
  const g = new THREE.Group();
  g.name = 'carInterior';
  const dashMat = new THREE.MeshStandardMaterial({ color: 0x45484f, roughness: 0.8, metalness: 0.05 });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0x6b5a49, roughness: 0.7 });
  const seatMat = new THREE.MeshStandardMaterial({ color: 0x554438, roughness: 0.95 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x25272c, roughness: 0.6 });

  // dashboard across the front of the cabin
  const dash = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.24, 0.40), dashMat);
  dash.position.set(-0.10, 0.86, -0.50);   // shifted right so the radar and wheel own the left third
  g.add(dash);
  const dashTop = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.04, 0.20), trimMat);
  dashTop.position.set(-0.10, 0.955, -0.50);
  g.add(dashTop);
  // centre console
  const cons = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.30, 0.55), darkMat);
  cons.position.set(0, 0.72, -0.12);
  g.add(cons);
  // gauge cluster facing the driver
  gaugeCanvas = document.createElement('canvas');
  gaugeCanvas.width = 512; gaugeCanvas.height = 160;
  gaugeCtx = gaugeCanvas.getContext('2d');
  gaugeTex = new THREE.CanvasTexture(gaugeCanvas);
  gaugeTex.colorSpace = THREE.SRGBColorSpace;
  const cluster = new THREE.Mesh(new THREE.PlaneGeometry(0.46, 0.145),
    new THREE.MeshBasicMaterial({ map: gaugeTex, toneMapped: false }));
  cluster.position.set(-0.26, 0.99, -0.34);
  cluster.rotation.x = -0.26;
  g.add(cluster);

  // steering wheel (rotates with the steering input)
  const wheelG = new THREE.Group();
  wheelG.position.set(-0.34, 0.90, -0.18);
  wheelG.rotation.x = -0.40;
  wheelG.scale.setScalar(0.86);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.165, 0.019, 8, 22), darkMat);
  wheelG.add(rim);
  for (let i = 0; i < 3; i++) {
    const sp = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.16, 0.02), darkMat);
    sp.position.y = -0.075;
    sp.rotation.z = (i - 1) * 2.0;
    wheelG.add(sp);
  }
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.03, 10), trimMat);
  hub.rotation.x = Math.PI / 2;
  wheelG.add(hub);
  // hands on the wheel
  const handMat = new THREE.MeshStandardMaterial({ color: 0x8d6448, roughness: 0.8 });
  for (const sx of [-0.13, 0.13]) {
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.033, 8, 6), handMat);
    hand.position.set(sx, sx > 0 ? 0.02 : -0.02, 0.03);
    hand.scale.set(1.2, 1.0, 0.8);
    wheelG.add(hand);
  }
  g.add(wheelG);
  intSteer = wheelG;

  // seats + door cards
  for (const sx of [-0.34, 0.34]) {
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.12, 0.44), seatMat);
    base.position.set(sx, 0.52, 0.24);
    g.add(base);
    const back = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.52, 0.12), seatMat);
    back.position.set(sx, 0.78, 0.46);
    back.rotation.x = 0.16;
    g.add(back);
  }
  for (const sx of [-0.79, 0.79]) {
    const door = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.42, 0.95), trimMat);
    door.position.set(sx, 0.72, 0.10);
    g.add(door);
  }
  // rear-view mirror, hung from a header bar so it does not float in mid-air
  // no decorative rear-view mirror: every version of it read as a black bar floating in
  // the middle of the view. The functional mirror mesh is drawn separately.

  // manual gearbox: stick + transfer lever + handbrake, and the clutch pedal in the footwell
  const stickMat = new THREE.MeshStandardMaterial({ color: 0x1d1f24, roughness: 0.55, metalness: 0.3 });
  const manual = (save.transmission || (isPickupCar ? 'manual' : 'auto')) === 'manual';
  if (manual) {
    const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.018, 0.30, 8), stickMat);
    stick.position.set(0.02, 0.86, -0.02); stick.rotation.x = 0.18; g.add(stick);
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.035, 10, 8), trimMat);
    knob.position.set(0.02, 1.02, 0.01); g.add(knob);
    const transfer = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.016, 0.22, 8), stickMat);
    transfer.position.set(0.17, 0.82, -0.02); transfer.rotation.x = 0.22; g.add(transfer);
    const tk = new THREE.Mesh(new THREE.SphereGeometry(0.028, 8, 6), stickMat);
    tk.position.set(0.17, 0.93, 0.02); g.add(tk);
    const brake = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.045, 0.26), stickMat);
    brake.position.set(-0.14, 0.80, 0.02); brake.rotation.x = -0.30; g.add(brake);
    for (const px of [-0.42, -0.28, -0.14]) {   // clutch, brake, throttle
      const ped = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.12, 0.02), stickMat);
      ped.position.set(px, 0.44, -0.30); ped.rotation.x = -0.35; g.add(ped);
    }
  } else {
    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.02, 0.16), stickMat);
    plate.position.set(0.06, 0.92, -0.10); g.add(plate);
  }
  // sun visors + headliner + a small rear-view mirror tucked up against the header
  for (const sx of [-0.22, 0.22]) {
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.015, 0.16), trimMat);
    visor.position.set(sx, 1.02, -0.40); visor.rotation.x = -0.25; g.add(visor);
  }
  const liner = new THREE.Mesh(new THREE.BoxGeometry(0.80, 0.02, 0.70), trimMat);
  liner.position.set(0, 1.06, -0.05); g.add(liner);
  const rvm = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.055, 0.02), darkMat);
  rvm.position.set(0, 1.00, -0.44); g.add(rvm);

  g.traverse((o) => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = false; o.frustumCulled = false; o.userData.__keep = true; } });
  if (isPickupCar) {           // the cab is 1.8 m wide and 1.86 m tall, not a hatchback's
    g.scale.set(1.85, 1.0, 1.05);
    g.position.set(0, 0.10, -0.45);
  }
  carRoot.add(g);
  interiorGroup = g;
  drawGauges(0, 0, 1);
}

function drawGauges(kmh, rpm, fuel) {
  if (!gaugeCtx) return;
  const c = gaugeCtx, W = 512, H = 160;
  c.clearRect(0, 0, W, H);
  c.fillStyle = '#0d0e11';
  c.fillRect(0, 0, W, H);
  const dial = (cx, cy, r, frac, label, val, red) => {
    c.beginPath(); c.arc(cx, cy, r, Math.PI * 0.75, Math.PI * 2.25); c.lineWidth = 8;
    c.strokeStyle = '#23262c'; c.stroke();
    c.beginPath(); c.arc(cx, cy, r, Math.PI * 0.75, Math.PI * (0.75 + 1.5 * Math.min(1, frac)));
    c.lineWidth = 8; c.strokeStyle = red ? '#d64b3a' : '#e2be6e'; c.stroke();
    c.fillStyle = '#f4efe2'; c.font = '700 30px Cairo, sans-serif'; c.textAlign = 'center';
    c.fillText(val, cx, cy + 10);
    c.fillStyle = '#8d8a80'; c.font = '600 15px Cairo, sans-serif';
    c.fillText(label, cx, cy + 34);
  };
  dial(80, 78, 52, kmh / 180, 'كم/س', Math.round(kmh), false);
  dial(256, 78, 52, rpm / 7000, 'دورة', Math.round(rpm), rpm > 5500);
  dial(432, 78, 52, fuel, 'وقود', Math.round(fuel * 100) + '%', fuel < 0.2);
  gaugeTex.needsUpdate = true;
}

function buildCar(slug) {
  if (slug) return buildTevyCar(slug);   // every car is a light CC0 model now (Kenney Car Kit, ~2-3k tris)
  return buildTevyCar('k-sedan');
  return new Promise((resolve) => {
    const draco = new DRACOLoader().setDecoderPath('./lib/draco/');
    new GLTFLoader().setDRACOLoader(draco).load('assets/ferrari.glb', (gltf) => {
      const car = gltf.scene.children[0] || gltf.scene;
      car.updateWorldMatrix(true, true);
      const bb = new THREE.Box3().setFromObject(car);
      const size = new THREE.Vector3(); bb.getSize(size);
      const longAxis = size.x >= size.z ? 'x' : 'z';
      const centerOf = (name) => {
        const o = car.getObjectByName(name);
        return o ? new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3()) : null;
      };
      const tail = centerOf('lights_red'), head = centerOf('lights');
      const ai = longAxis === 'x' ? 0 : 2;
      let frontSign = 1;
      if (tail && head) frontSign = Math.sign(head.getComponent(ai) - tail.getComponent(ai)) || 1;
      if (longAxis === 'x') car.rotation.y = frontSign > 0 ? Math.PI / 2 : -Math.PI / 2;
      else if (frontSign > 0) car.rotation.y = Math.PI;

      const s = 4.53 / Math.max(size.x, size.z);
      car.scale.setScalar(s);

      const bodyOrig = car.getObjectByName('body');
      const bodyColor = bodyOrig && bodyOrig.material && bodyOrig.material.color
        ? bodyOrig.material.color.clone() : new THREE.Color(0xa5121a);
      bodyColor.multiplyScalar(0.82);
      bodyColor.set(save.paint || '#b3121b').multiplyScalar(0.62);
      const bodyMat = new THREE.MeshPhysicalMaterial({
        color: bodyColor, metalness: 1.0, roughness: 0.5,
        clearcoat: 1.0, clearcoatRoughness: 0.03, envMapIntensity: 1.1,
      });
      const glassMat = new THREE.MeshPhysicalMaterial({
        color: 0xffffff, metalness: 0.1, roughness: 0.07,
        transmission: 1.0, transparent: true, ior: 1.5, envMapIntensity: 0.45,
      });
      const detailMat = new THREE.MeshStandardMaterial({ color: 0x8b8f94, metalness: 1.0, roughness: 0.4 });
      if (bodyOrig) bodyOrig.material = bodyMat;
      const glass = car.getObjectByName('glass');
      if (glass) glass.material = glassMat;
      for (const n of ['rim_fl', 'rim_fr', 'rim_rl', 'rim_rr']) {
        const o = car.getObjectByName(n);
        if (o) o.material = detailMat;
      }
      car.traverse((o) => {
        if (!o.isMesh) return;
        o.castShadow = false;
        o.receiveShadow = true;
        o.frustumCulled = false;
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) {
          if (m && m.name === 'Taillight_Glass') {
            m.color.setHex(0x240302);
            m.emissive = new THREE.Color(0xd81208);
            m.emissiveIntensity = 1.1;
            m.roughness = 0.28; m.metalness = 0.0;
          }
        }
      });
      for (const n of ['body', 'trim', 'carbon_fibre_trim', 'carbon fibre']) {
        const o = car.getObjectByName(n);
        if (o) o.traverse((c) => { if (c.isMesh) c.castShadow = true; });
      }
      try { splitCarDoor(car); } catch (e) { console.warn('door cut failed', e); }
      carRoot.add(car);
      try { buildSimpleInterior(); } catch (e) {}
      car.traverse((o) => {
        if (!o.isMesh) return;
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) {
          if (m && m.name && /interior|leather|carpet|seat/i.test(m.name)) { carInteriorMeshes.push(o); break; }
        }
      });
      // cheap blob shadow under the car instead of a shadow map
      try {
        const bc = document.createElement('canvas'); bc.width = bc.height = 128;
        const bg = bc.getContext('2d');
        const grd = bg.createRadialGradient(64, 64, 6, 64, 64, 62);
        grd.addColorStop(0, 'rgba(0,0,0,0.55)'); grd.addColorStop(0.65, 'rgba(0,0,0,0.28)'); grd.addColorStop(1, 'rgba(0,0,0,0)');
        bg.fillStyle = grd; bg.fillRect(0, 0, 128, 128);
        const bt = new THREE.CanvasTexture(bc);
        const blob = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 5.2), new THREE.MeshBasicMaterial({ map: bt, transparent: true, depthWrite: false, opacity: 0.9 }));
        blob.rotation.x = -Math.PI / 2; blob.position.y = 0.03; blob.renderOrder = 1;
        carRoot.add(blob);
        carBlob = blob;
      } catch (e) {}
      carModel = car;

      mirrorMesh = new THREE.Mesh(
        new THREE.PlaneGeometry(0.215, 0.062),
        new THREE.MeshBasicMaterial({ map: mirrorRT.texture, toneMapped: false })
      );
      mirrorMesh.position.set(-0.02, 1.085, -0.19);
      carRoot.add(mirrorMesh);

      const ao = TL.load('assets/ferrari_ao.png');
      const shadowPlane = new THREE.Mesh(
        new THREE.PlaneGeometry(size.x * s, size.z * s),
        new THREE.MeshBasicMaterial({ map: ao, blending: THREE.MultiplyBlending, toneMapped: false, transparent: true, depthWrite: false, opacity: 0.5 })
      );
      shadowPlane.rotation.x = -Math.PI / 2;
      shadowPlane.position.y = 0.012;
      shadowPlane.renderOrder = 2;
      carRoot.add(shadowPlane);

      scene.updateMatrixWorld(true);
      for (const n of ['wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr']) {
        const node = car.getObjectByName(n);
        if (!node) continue;
        const c = new THREE.Box3().setFromObject(node).getCenter(new THREE.Vector3());
        const local = carRoot.worldToLocal(c.clone());
        const steerPivot = new THREE.Group();
        steerPivot.position.copy(local);
        carRoot.add(steerPivot);
        const spinPivot = new THREE.Group();
        steerPivot.add(spinPivot);
        spinPivot.attach(node);
        wheelPivots.push({ steerPivot, spinPivot, front: n.indexOf('fl') > 0 || n.indexOf('fr') > 0 });
      }
      steerWheelNode = car.getObjectByName('steering_wheel') || null;
      if (steerWheelNode) {
        carRoot.updateMatrixWorld(true);
        const wb = new THREE.Box3().setFromObject(steerWheelNode);
        const wc = wb.getCenter(new THREE.Vector3());
        const ws = wb.getSize(new THREE.Vector3());
        // the wheel's plane normal = its thinnest axis, in car space
        if (ws.x <= ws.y && ws.x <= ws.z) steerAxis.set(1, 0, 0);
        else if (ws.y <= ws.x && ws.y <= ws.z) steerAxis.set(0, 1, 0);
        else steerAxis.set(0, 0, 1);
        steerPivotWheel = new THREE.Group();
        steerPivotWheel.position.copy(carRoot.worldToLocal(wc.clone()));
        carRoot.add(steerPivotWheel);
        steerPivotWheel.attach(steerWheelNode);
      }
      anchorCockpit();
      wiperNode = car.getObjectByName('wipers') || null;

      const mkHead = (x) => {
        const sp = new THREE.SpotLight(0xfff2d8, 0, 70, 0.42, 0.45, 1.2);
        sp.position.set(x, 0.72, -1.9);
        sp.target.position.set(x * 2.2, 0.1, -26);
        carRoot.add(sp); carRoot.add(sp.target);
        return sp;
      };
      headlightL = mkHead(-0.7);
      headlightR = mkHead(0.7);

      const bb2 = new THREE.Box3().setFromObject(carRoot);
      carRoot.position.y -= bb2.min.y;
      resolve();
    }, undefined, () => resolve());
  });
}

/* ---------------- geometry helpers ---------------- */
function facadeTexture(night) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 512;
  const g = c.getContext('2d');
  g.fillStyle = night ? '#141a24' : '#cfc9bd';
  g.fillRect(0, 0, 512, 512);
  for (let x = 0; x < 512; x += 128) {
    g.fillStyle = 'rgba(0,0,0,0.10)';
    g.fillRect(x, 0, 4, 512);
  }
  for (let y = 0; y < 512; y += 128) {
    g.fillStyle = 'rgba(0,0,0,0.07)';
    g.fillRect(0, y, 512, 3);
  }
  for (let ry = 0; ry < 4; ry++) {
    for (let rx = 0; rx < 4; rx++) {
      const x = 22 + rx * 124, y = 26 + ry * 124;
      const lit = Math.random() < (night ? 0.55 : 0.16);
      g.fillStyle = night ? (lit ? '#ffd79a' : '#0b1220') : (lit ? '#9fb6c6' : '#2b3540');
      g.fillRect(x, y, 84, 74);
      g.strokeStyle = night ? 'rgba(255,255,255,0.10)' : 'rgba(255,255,255,0.35)';
      g.lineWidth = 3;
      g.strokeRect(x, y, 84, 74);
      g.fillStyle = night ? 'rgba(0,0,0,0.55)' : 'rgba(0,0,0,0.30)';
      g.fillRect(x + 40, y, 4, 74);
      g.fillRect(x, y + 34, 84, 4);
      g.fillStyle = 'rgba(0,0,0,0.25)';
      g.fillRect(x - 6, y + 76, 96, 7);
    }
  }
  const gy = 430;
  g.fillStyle = night ? '#0a0f16' : '#3a4048';
  g.fillRect(0, gy, 512, 82);
  for (let k = 0; k < 4; k++) {
    const x = 14 + k * 124;
    const open = Math.random() < 0.55;
    g.fillStyle = open ? (night ? '#ffcf8a' : '#8fa6b5') : '#20262e';
    g.fillRect(x, gy + 12, 96, 58);
    g.strokeStyle = 'rgba(255,255,255,0.25)';
    g.lineWidth = 3;
    g.strokeRect(x, gy + 12, 96, 58);
  }
  // light concrete patch in the bottom-right corner: roofs sample this uv so they never render black
  g.fillStyle = '#b9b3a6';
  g.fillRect(496, 496, 16, 16);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = Math.min(4, MAX_ANISO);
  return t;
}

/* Sana'a old-city facade: mud-brick tower with white gypsum trim and qamariya windows */
function sanaaFacadeAtlas(night) {
  const c = document.createElement('canvas');
  c.width = 1024; c.height = 1024;
  const g = c.getContext('2d');
  // Each province draws from the same eight hand-drawn facade variants, but picks the
  // ones that match its own stone: Sana'a mud-brick towers, Taiz grey stone with gypsum
  // bands, the coastal cities whitewashed plaster, Ibb stone under white lime.
  const FACADE_ORDER = {
    sanaa: [0, 1, 2, 4], taiz: [6, 6, 1, 5], aden: [1, 6, 3, 5],
    ibb: [6, 1, 4, 5], hodeidah: [1, 5, 6, 1], mukalla: [1, 6, 5, 3],
  };
  const order = FACADE_ORDER[CITY_SLUG] || [0, 1, 2, 4];
  for (let i = 0; i < 4; i++) {
    const t = sanaaFacade(night, order[i]);
    const img = t.image || t;
    try { g.drawImage(img, (i % 2) * 512, Math.floor(i / 2) * 512); } catch (e) {}
  }
  const at = new THREE.CanvasTexture(c);
  at.colorSpace = THREE.SRGBColorSpace;
  at.wrapS = at.wrapT = THREE.ClampToEdgeWrapping;
  at.anisotropy = Math.min(8, MAX_ANISO);
  return at;
}

const WALL_IMGS = [];
(function preloadWalls() {
  for (const f of ['rough_plaster_brick_02', 'clay_plaster', 'old_stone_wall', 'brown_planks_03']) {
    const im = new Image();
    im.crossOrigin = 'anonymous';
    im.src = 'assets/tex/' + f + '.jpg';
    WALL_IMGS.push(im);
  }
})();

function sanaaFacade(night, v = 0) {
  const V = ((v % 8) + 8) % 8;
  const c = document.createElement('canvas');
  c.width = 512; c.height = 512;
  const g = c.getContext('2d');
  const WALL_D = ['#2b2319', '#2a2620', '#242424', '#1e2732', '#2b2319', '#2a2420', '#2b2620', '#23201c'][V];
  const WALL_L = ['#9c7a55', '#cdc0a6', '#a8a49c', '#8fa3b8', '#b98d5e', '#d9ccb3', '#a89a86', '#8d6f4e'][V];
  const photo = WALL_IMGS[v % WALL_IMGS.length];
  if (photo && photo.complete && photo.naturalWidth) {
    g.drawImage(photo, 0, 0, 512, 512);
    g.globalAlpha = night ? 0.58 : 0.20;   // lighter wash: the 0.34 tint was flattening the stone into pale grey
    g.fillStyle = night ? WALL_D : WALL_L;
    g.fillRect(0, 0, 512, 512);
    g.globalAlpha = 1;
  } else {
    g.fillStyle = night ? WALL_D : WALL_L;
    g.fillRect(0, 0, 512, 512);
  }
  const MUD = (V === 0 || V === 4 || V === 5 || V === 7);
  if (MUD) {
    const rows = 24, rh = 512 / rows;
    for (let r = 0; r < rows; r++) {
      const y = r * rh;
      g.fillStyle = r % 2 ? 'rgba(0,0,0,0.05)' : 'rgba(255,255,255,0.03)';
      g.fillRect(0, y, 512, rh);
      g.fillStyle = 'rgba(0,0,0,0.15)';
      g.fillRect(0, y + rh - 1.4, 512, 1.4);
      for (let x = (r % 2) * 21; x < 512; x += 42) {
        g.fillStyle = 'rgba(0,0,0,0.09)';
        g.fillRect(x, y, 1.3, rh);
      }
    }
  } else {
    for (let i = 0; i < 240; i++) {
      g.fillStyle = 'rgba(0,0,0,' + (0.02 + Math.random() * 0.06) + ')';
      const w = 20 + Math.random() * 90, h = 8 + Math.random() * 60;
      g.fillRect(Math.random() * 512, Math.random() * 512, w, h);
    }
    for (let i = 0; i < 1800; i++) {
      g.fillStyle = Math.random() < 0.5 ? 'rgba(0,0,0,0.05)' : 'rgba(255,255,255,0.05)';
      g.fillRect(Math.random() * 512, Math.random() * 512, 2, 2);
    }
  }
  const WHITE = night ? '#9a968a' : (V === 1 || V === 5 ? '#efe9dc' : '#f2ece0');
  const GLASS_DARK = night ? '#0d1117' : '#232a33';
  const LIT = '#ffcf8a';
  const modern = (V === 2 || V === 3);
  for (let fl = 0; fl < 2; fl++) {
    const top = fl * 256;
    if (!modern) {
      g.fillStyle = WHITE;
      g.fillRect(0, top + 238, 512, 17);
      g.fillStyle = 'rgba(255,255,255,0.55)';
      g.fillRect(0, top + 120, 512, 5);
      if (fl === 1) {
        const dx = 200 + Math.floor(Math.random() * 3) * 40;
        g.fillStyle = '#4a3020';
        g.fillRect(dx, 512 - 116, 96, 116);
        g.fillStyle = 'rgba(255,255,255,0.85)';
        g.fillRect(dx - 8, 512 - 124, 112, 10);
        g.strokeStyle = 'rgba(0,0,0,0.35)'; g.lineWidth = 3;
        for (let i = 1; i < 4; i++) { g.beginPath(); g.moveTo(dx + i * 24, 512 - 116); g.lineTo(dx + i * 24, 512); g.stroke(); }
      }
      for (let x = 0; x < 512; x += 32) {
        g.beginPath();
        g.moveTo(x, top + 251); g.lineTo(x + 16, top + 263); g.lineTo(x + 32, top + 251);
        g.lineWidth = 5; g.strokeStyle = WHITE; g.stroke();
      }
    } else {
      g.fillStyle = 'rgba(0,0,0,0.18)';
      g.fillRect(0, top + 244, 512, 10);
    }
    const nWin = modern ? 3 : 2;
    for (let k = 0; k < nWin; k++) {
      const cx = modern ? 88 + k * 168 : 128 + k * 256;
      const cy = top + 128;
      const lit = night && Math.random() < 0.35;
      const glass = lit ? '#ffcf8a' : (night ? '#141b26' : '#31404f');
      if (modern) {
        const w = 108, h = 150;
        g.fillStyle = V === 3 ? '#16232e' : 'rgba(0,0,0,0.12)';
        g.fillRect(cx - w / 2 - 8, cy - h / 2 - 8, w + 16, h + 16);
        g.fillStyle = glass;
        g.fillRect(cx - w / 2, cy - h / 2, w, h);
        if (!lit && Math.random() < 0.45) {
          g.fillStyle = 'rgba(215,205,185,0.55)';
          g.fillRect(cx - w / 2, cy - h / 2, w, h * (0.3 + Math.random() * 0.45));
        }
        g.strokeStyle = 'rgba(255,255,255,0.35)'; g.lineWidth = 3;
        g.beginPath(); g.moveTo(cx, cy - h / 2); g.lineTo(cx, cy + h / 2); g.stroke();
        if (Math.random() < 0.4) {
          g.fillStyle = night ? '#3a3a3a' : '#cfcfc8';
          g.fillRect(cx + w / 2 - 34, cy + h / 2 + 6, 30, 20);
          g.fillStyle = 'rgba(0,0,0,0.35)';
          g.fillRect(cx + w / 2 - 32, cy + h / 2 + 10, 26, 3);
        }
      } else {
        const R = 66;
        g.fillStyle = WHITE;
        g.beginPath(); g.arc(cx, cy, R + 22, Math.PI, 0); g.fill();
        g.fillRect(cx - R - 22, cy, (R + 22) * 2, 68);
        g.fillStyle = 'rgba(0,0,0,0.10)';
        g.fillRect(cx - R - 22, cy + 60, (R + 22) * 2, 6);
        g.fillStyle = glass;
        g.beginPath(); g.arc(cx, cy, R, Math.PI, 0); g.fill();
        g.fillRect(cx - R, cy, R * 2, 48);
        g.strokeStyle = WHITE; g.lineWidth = 3.2;
        for (let a = 0; a <= 6; a++) {
          const ang = Math.PI + (a / 6) * Math.PI;
          g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + Math.cos(ang) * R, cy + Math.sin(ang) * R); g.stroke();
        }
        // the Yemeni window: the arch is split in two by a full centre mullion, with a lattice
        // filling each half instead of the old bare arch
        g.strokeStyle = WHITE; g.lineWidth = 4.5;
        g.beginPath(); g.moveTo(cx, cy - R + 2); g.lineTo(cx, cy + 52); g.stroke();
        g.lineWidth = 3.0;
        g.beginPath(); g.moveTo(cx - R + 8, cy + 14); g.lineTo(cx + R - 8, cy + 14); g.stroke();
        g.lineWidth = 1.8;
        for (const sgn of [-1, 1]) {
          for (let i = 1; i <= 2; i++) {
            const x = cx + sgn * (R * i / 3);
            const dy = Math.sqrt(Math.max(0, R * R - (x - cx) * (x - cx)));
            g.beginPath(); g.moveTo(x, cy - dy + 5); g.lineTo(x, cy + 52); g.stroke();
          }
          for (const yy of [cy - R * 0.45, cy - R * 0.15]) {
            const half = Math.sqrt(Math.max(0, R * R - (yy - cy) * (yy - cy)));
            g.beginPath(); g.moveTo(cx, yy); g.lineTo(cx + sgn * half, yy); g.stroke();
          }
        }
        g.fillStyle = WHITE;
        g.fillRect(cx - R - 14, cy + 52, (R + 14) * 2, 8);
        if (!lit && Math.random() < 0.35) {
          g.fillStyle = 'rgba(210,198,175,0.5)';
          g.beginPath(); g.arc(cx, cy, R * 0.8, Math.PI, 0); g.fill();
        }
        if (Math.random() < 0.3) {
          g.fillStyle = night ? '#333' : '#d8d2c4';
          g.fillRect(cx + R + 22, cy + 60, 26, 18);
        }
      }
    }
    if (V === 5 && fl === 0) {
      g.fillStyle = night ? '#241a12' : '#6b4a2a';
      g.fillRect(28, top + 196, 456, 46);
      g.fillStyle = 'rgba(0,0,0,0.45)';
      for (let x = 36; x < 480; x += 14) g.fillRect(x, top + 200, 5, 38);
    }
  }
  // light concrete patch (bottom-right): roofs sample this uv so they never render black
  g.fillStyle = '#b9b3a6';
  g.fillRect(492, 492, 20, 20);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = Math.min(4, MAX_ANISO);
  return t;
}


// painted kerb: alternating yellow/black hazard bands, as on Yemeni main streets
function kerbStripeTexture(night) {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 32;
  const g = c.getContext('2d');
  g.fillStyle = night ? '#6b5a1c' : '#e8c227';
  g.fillRect(0, 0, 128, 32);
  g.fillStyle = night ? '#141414' : '#1c1c1c';
  for (let i = 0; i < 4; i++) g.fillRect(i * 32 + 16, 0, 16, 32);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(6, 1);
  t.anisotropy = Math.min(4, MAX_ANISO);
  return t;
}

function shopSign(text, bg) {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = bg || '#f3ecdd';
  g.fillRect(0, 0, 256, 64);
  g.strokeStyle = 'rgba(0,0,0,0.22)'; g.lineWidth = 4; g.strokeRect(2, 2, 252, 60);
  g.fillStyle = '#2b2318';
  g.font = 'bold 34px "SF Arabic", "Segoe UI", Tahoma, sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, 128, 34);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = Math.min(4, MAX_ANISO);
  return t;
}

function boxGeoUV(w, h, d, tile = 10) {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv;
  const faces = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let f = 0; f < 6; f++) {
    const fw = faces[f][0] / tile, fh = faces[f][1] / tile;
    for (let i = 0; i < 4; i++) {
      const k = f * 4 + i;
      uv.setXY(k, uv.getX(k) * fw, uv.getY(k) * fh);
    }
  }
  uv.needsUpdate = true;
  return g;
}

/* ---------------- world builders ---------------- */
/* ---------------- provinces: every Yemeni city we ship OSM data for ----------------
   ?city=<slug> picks one; anything else falls back to Sana'a. All six use the Yemeni
   facade language (arched windows, qamariya, white bands), and each keeps the real
   OSM streets and building footprints from data/cities/<slug>.json. */
const CITY_SLUGS = ['sanaa', 'taiz', 'aden', 'ibb', 'hodeidah', 'mukalla',
  'dhamar', 'hajjah', 'saada', 'bayda', 'jawf', 'marib', 'shabwa', 'abyan', 'lahj',
  'dhale', 'mahwit', 'raymah', 'amran', 'socotra', 'mahra'];
const CITY_NAMES = {
  sanaa: 'صنعاء', taiz: 'تعز', aden: 'عدن', ibb: 'إب', hodeidah: 'الحديدة', mukalla: 'المكلا',
  dhamar: 'ذمار', hajjah: 'حجة', saada: 'صعدة', bayda: 'البيضاء', jawf: 'الجوف', marib: 'مأرب',
  shabwa: 'شبوة', abyan: 'أبين', lahj: 'لحج', dhale: 'الضالع', mahwit: 'المحويت', raymah: 'ريمة',
  amran: 'عمران', socotra: 'سقطرى', mahra: 'المهرة',
};
const _cityQ = new URLSearchParams(location.search).get('city');
const CITY_SLUG = CITY_SLUGS.indexOf(_cityQ) >= 0 ? _cityQ : 'sanaa';
if (typeof window !== 'undefined' && !window.APEX_CITY_SLUG) window.APEX_CITY_SLUG = CITY_SLUG;
const YEMEN_CITY = CITY_SLUGS.indexOf(CITY_SLUG) >= 0;
const CELL = 80, STREET = YEMEN_CITY ? 11 : 16, GRID = 5, BLOCK = CELL - STREET;
const STREETS = [-2, -1, 0, 1, 2].map((i) => i * CELL);

function disposeWorld() {
  world.traverse((o) => {
    if (o.isMesh || o.isInstancedMesh) {
      if (o.geometry) o.geometry.dispose();
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) if (m && m.dispose) m.dispose();
    }
  });
  world.clear();
  colliders = [];
  if (driftFX) { driftFX.dispose(); driftFX = null; }
  carP = null;
  osmCollide = null; osmCity = null;
  traffic = [];
  coinData = [];
  coinMesh = null;
  checkpointObjs = [];
  activeCheckpoint = 0;
}

function makeTrafficGeoms() {
  const body = new THREE.BoxGeometry(1.8, 0.58, 4.0); body.translate(0, 0.6, 0);
  const cab = new THREE.BoxGeometry(1.58, 0.5, 1.9); cab.translate(0, 1.08, -0.12);
  const bodyGeo = mergeGeometries([body, cab]);
  const ws = [];
  for (const p of [[-0.88, 1.32], [0.88, 1.32], [-0.88, -1.32], [0.88, -1.32]]) {
    const w = new THREE.CylinderGeometry(0.32, 0.32, 0.24, 10);
    w.rotateZ(Math.PI / 2);
    w.translate(p[0], 0.32, p[1]);
    ws.push(w);
  }
  return { bodyGeo, wheelGeo: mergeGeometries(ws) };
}

function shopSignColored(text, bg, fg) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = bg;
  g.fillRect(0, 0, 512, 128);
  g.strokeStyle = 'rgba(0,0,0,0.35)'; g.lineWidth = 6; g.strokeRect(3, 3, 506, 122);
  g.fillStyle = fg;
  g.font = 'bold 62px "SF Arabic", "Segoe UI", Tahoma, sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, 256, 68, 470);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = Math.min(8, MAX_ANISO);
  return t;
}

function basaltTexture(night) {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = night ? '#241f1a' : '#3b342c';
  g.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const jx = (Math.random() - 0.5) * 4, jy = (Math.random() - 0.5) * 4;
      const v = 0.75 + Math.random() * 0.5;
      const r = Math.round((night ? 52 : 88) * v), gg = Math.round((night ? 46 : 80) * v), b = Math.round((night ? 40 : 70) * v);
      g.fillStyle = 'rgb(' + r + ',' + gg + ',' + b + ')';
      g.fillRect(x * 16 + jx + 1, y * 16 + jy + 1, 14, 14);
      g.fillStyle = 'rgba(255,255,255,' + (0.03 + Math.random() * 0.05) + ')';
      g.fillRect(x * 16 + jx + 2, y * 16 + jy + 2, 11, 2);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = Math.min(8, MAX_ANISO);
  return t;
}

function concreteTexture(night) {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = night ? '#3d434c' : '#8f8c85';
  g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 3000; i++) {
    g.fillStyle = Math.random() < 0.5 ? 'rgba(0,0,0,0.07)' : 'rgba(255,255,255,0.06)';
    g.fillRect(Math.random() * 256, Math.random() * 256, 2, 2);
  }
  g.strokeStyle = night ? 'rgba(0,0,0,0.5)' : 'rgba(0,0,0,0.20)';
  g.lineWidth = 3;
  for (let i = 0; i <= 256; i += 64) {
    g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 256); g.stroke();
    g.beginPath(); g.moveTo(0, i); g.lineTo(256, i); g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(8, 8);
  t.anisotropy = Math.min(4, MAX_ANISO);
  return t;
}

function buildCity(level) {
  const night = !!level.night;
  worldBounds = 168;

  const groundGeo = new THREE.PlaneGeometry(1400, 1400);
  groundGeo.setAttribute('uv1', groundGeo.attributes.uv);
  const groundMat = new THREE.MeshStandardMaterial({
    map: loadTex('tex-opt/asphalt_color.jpg', { srgb: true, repeat: [170, 170] }),
    normalMap: loadTex('tex-opt/asphalt_normal.jpg', { repeat: [170, 170] }),
    roughnessMap: loadTex('tex-opt/asphalt_rough.jpg', { repeat: [170, 170] }),
    color: night ? 0x4a463f : (YEMEN_CITY ? 0x4f4840 : 0x6f6b62),
    roughness: 0.97, metalness: 0.0,
    normalScale: new THREE.Vector2(0.45, 0.45), envMapIntensity: 0.35,
  });
  const ground = new THREE.Mesh(groundGeo, groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  world.add(ground);

  // sidewalk blocks
  const SIDE = 0.18;
  const blockGeo = new THREE.BoxGeometry(BLOCK, SIDE, BLOCK);
  const blockTex = YEMEN_CITY ? basaltTexture(night) : concreteTexture(night);
  if (YEMEN_CITY) blockTex.repeat.set(24, 24);
  const blockMat = new THREE.MeshStandardMaterial({ map: blockTex, color: night ? 0x8f959e : (YEMEN_CITY ? 0x8a8175 : 0xbdbab2), roughness: 1.0, metalness: 0, envMapIntensity: 0.25 });
  const blocks = new THREE.InstancedMesh(blockGeo, blockMat, 16);
  blocks.receiveShadow = true;
  const m4 = new THREE.Matrix4();
  const q0 = new THREE.Quaternion();
  const one = new THREE.Vector3(1, 1, 1);
  let bi = 0;
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      const x = STREETS[i] + CELL / 2, z = STREETS[j] + CELL / 2;
      m4.compose(new THREE.Vector3(x, SIDE / 2, z), q0, one);
      blocks.setMatrixAt(bi++, m4);
    }
  }
  world.add(blocks);

  // buildings — Sana'a old city: tall narrow mud-brick towers, white gypsum trim, flat roofs
  const facade = YEMEN_CITY ? sanaaFacade(night, 0) : facadeTexture(night);
  const facadeMats = YEMEN_CITY ? [0, 1, 2, 3, 4, 5, 6, 7].map((v) => {
    const tex = sanaaFacade(night, v);
    return new THREE.MeshStandardMaterial({
      map: tex, roughness: v === 3 ? 0.45 : 0.93, metalness: v === 3 ? 0.35 : 0.02,
      emissiveMap: night ? tex : null,
      emissive: new THREE.Color(night ? 0xffffff : 0x000000),
      emissiveIntensity: night ? 0.9 : 0.0,
      envMapIntensity: night ? 0.4 : (v === 3 ? 1.1 : 0.6),
    });
  }) : null;
  const bMat = new THREE.MeshStandardMaterial({
    map: facade, roughness: 0.93, metalness: 0.02,
    emissiveMap: night ? facade : null,
    emissive: new THREE.Color(night ? 0xffffff : 0x000000),
    emissiveIntensity: night ? 0.9 : 0.0,
    envMapIntensity: night ? 0.4 : 0.6,
  });
  const roofMat = new THREE.MeshStandardMaterial({ color: night ? 0x6f6a5e : 0xefe9dc, roughness: 0.9, metalness: 0.02 });
  const prefabs = YEMEN_CITY
    ? [[18, 20, 18], [18, 24, 18], [18, 28, 18], [18, 33, 18], [18, 38, 18], [18, 43, 18], [18, 47, 18], [18, 26, 18]]
    : [[18, 22, 18], [20, 36, 20], [24, 50, 24], [16, 66, 16], [26, 15, 26]];
  const placement = prefabs.map(() => []);
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      if (YEMEN_CITY && i === 1 && j === 1) continue;   // mosque + minaret
      if (YEMEN_CITY && i === 0 && j === 1) continue;   // souq plaza
      const bx = STREETS[i] + CELL / 2, bz = STREETS[j] + CELL / 2;
      if (YEMEN_CITY) {
        // dense fabric: 3x3 towers per block, 18 m footprints on a 23 m pitch = 5 m alleys
        const PITCH = 22;   // 18 m towers on a 22 m pitch = 4 m alleys
        for (let a = -1; a <= 1; a++) {
          for (let b = -1; b <= 1; b++) {
            const p = ((i * 7 + j * 11 + (a + 1) * 3 + (b + 1) * 5) % prefabs.length + prefabs.length) % prefabs.length;
            placement[p].push([bx + a * PITCH, bz + b * PITCH]);
          }
        }
        continue;
      }
      const spots = [[-14, -14], [14, 14], [-14, 14], [14, -14]];
      const n = 2 + ((i + j) % 2);
      for (let k = 0; k < n; k++) {
        const p = (i * 3 + j * 5 + k) % prefabs.length;
        const sp = spots[(i + j + k) % spots.length];
        placement[p].push([bx + sp[0], bz + sp[1]]);
      }
    }
  }
  prefabs.forEach((pf, idx) => {
    const list = placement[idx];
    if (!list.length) return;
    const geo = boxGeoUV(pf[0], pf[1], pf[2], YEMEN_CITY ? 10 : 14);
    const bmat = YEMEN_CITY && facadeMats ? facadeMats[idx % facadeMats.length] : bMat;
    const inst = new THREE.InstancedMesh(geo, bmat, list.length);
    inst.castShadow = false;
    inst.receiveShadow = true;
    // white roof parapet: the signature line of a Sana'a tower
    const roofGeo = new THREE.BoxGeometry(pf[0] + 0.6, 0.55, pf[2] + 0.6);
    const roofs = new THREE.InstancedMesh(roofGeo, roofMat, list.length);
    roofs.receiveShadow = true;
    const tint = new THREE.Color();
    list.forEach((pos, i) => {
      const k = 0.82 + Math.random() * 0.3;
      tint.setRGB(k, k * (0.97 + Math.random() * 0.05), k * (0.93 + Math.random() * 0.1));
      inst.setColorAt(i, tint);
      m4.compose(new THREE.Vector3(pos[0], SIDE + pf[1] / 2, pos[1]), q0, one);
      inst.setMatrixAt(i, m4);
      m4.compose(new THREE.Vector3(pos[0], SIDE + pf[1] + 0.27, pos[1]), q0, one);
      roofs.setMatrixAt(i, m4);
      colliders.push({
        minX: pos[0] - pf[0] / 2, maxX: pos[0] + pf[0] / 2,
        minZ: pos[1] - pf[2] / 2, maxZ: pos[1] + pf[2] / 2,
      });
    });
    world.add(inst);
    world.add(roofs);
  });

  // ---- coloured Arabic shop signs on the street-facing facades ----
  {
    const SIGNS = [
      ['أسواق عمان', '#b8231f', '#ffffff'],
      ['مطعم البخاري', '#146b3a', '#ffffff'],
      ['صيدلية', '#0f5aa8', '#ffffff'],
      ['شركة النور', '#1c2a5e', '#f5d76e'],
      ['مول صنعاء', '#c0392b', '#ffffff'],
      ['بقالة الأمانة', '#1e8449', '#ffffff'],
      ['موبايلات النخبة', '#2c3e80', '#ffffff'],
      ['صرافة الحوش', '#7d3c98', '#ffffff'],
      ['حلاق الأناقة', '#b9770e', '#ffffff'],
      ['مخبز التنور', '#a04000', '#ffffff'],
      ['أقمشة يمنية', '#117a65', '#ffffff'],
      ['عسل جبلي', '#8e6b1f', '#ffffff'],
      ['مطعم الشيباني', '#922b21', '#ffffff'],
      ['كهرباء وسباكة', '#1b4f72', '#ffffff'],
    ];
    const signMats = SIGNS.map(([t, bg, fg]) => {
      const tex = shopSignColored(t, bg, fg);
      return new THREE.MeshStandardMaterial({ map: tex, roughness: 0.55, metalness: 0.08, side: THREE.DoubleSide, emissive: night ? 0xffffff : 0x000000, emissiveMap: night ? tex : null, emissiveIntensity: night ? 0.55 : 0 });
    });
    const backer = new THREE.MeshStandardMaterial({ color: 0x9a8f7d, roughness: 0.85 });   // painted wood, was near-black
    const souqX = STREETS[0] + CELL / 2, souqZ = STREETS[1] + CELL / 2;
    let si = 0;
    for (let idx = 0; idx < prefabs.length && si < 150; idx++) {
      const pf = prefabs[idx];
      for (const pos of placement[idx]) {
        if (si >= 150) break;
        if (YEMEN_CITY && Math.abs(pos[0] - souqX) < 40 && Math.abs(pos[1] - souqZ) < 40) continue;
        const cx = Math.floor(pos[0] / CELL) * CELL + CELL / 2;
        const cz = Math.floor(pos[1] / CELL) * CELL + CELL / 2;
        const dx = pos[0] - cx, dz = pos[1] - cz;
        const useX = Math.abs(dx) >= Math.abs(dz);
        const faceW = useX ? pf[2] : pf[0];
        const sw = Math.min(faceW * 0.5, 5.0);   // was up to 7.5 m: a single purple board filled a third of the screen
        const sh = Math.max(1.5, sw * 0.24);
        const y = 2.7 + (si % 3) * 1.15;
        const board = new THREE.Mesh(new THREE.PlaneGeometry(sw, sh), signMats[si % signMats.length]);
        const face = useX ? (dx >= 0 ? 1 : -1) : (dz >= 0 ? 1 : -1);
        if (useX) {
          board.position.set(pos[0] + face * (pf[0] / 2 + 0.09), y, pos[1]);
          board.rotation.y = face > 0 ? Math.PI / 2 : -Math.PI / 2;
        } else {
          board.position.set(pos[0], y, pos[1] + face * (pf[2] / 2 + 0.09));
          board.rotation.y = face > 0 ? 0 : Math.PI;
        }
        world.add(board);
        const bk = new THREE.Mesh(new THREE.BoxGeometry(sw + 0.2, sh + 0.18, 0.07), backer);
        bk.position.copy(board.position);
        bk.rotation.copy(board.rotation);
        bk.translateZ(-0.09);
        world.add(bk);
        if (sw > 4.6) {
          const b2 = new THREE.Mesh(new THREE.PlaneGeometry(sw * 0.62, sh * 0.9), signMats[(si + 5) % signMats.length]);
          b2.position.copy(board.position);
          b2.rotation.copy(board.rotation);
          b2.translateY(sh + 0.55);
          b2.translateX(sw * 0.18);
          world.add(b2);
        }
        // projecting vertical boards removed: seen edge-on they read as thin bright rods
        // across the sky, and their backers as dark bars over the rooflines.
        si++;
      }
    }
  }

  // ---- yellow/black kerb band along every block edge ----
  {
    const c = document.createElement('canvas'); c.width = 64; c.height = 8;
    const g2 = c.getContext('2d');
    for (let i = 0; i < 8; i++) { g2.fillStyle = i % 2 ? '#1b1b1b' : '#d3ad18'; g2.fillRect(i * 8, 0, 8, 8); }
    const kt = new THREE.CanvasTexture(c); kt.colorSpace = THREE.SRGBColorSpace;
    kt.wrapS = THREE.RepeatWrapping; kt.repeat.set(12, 1);
    const km = new THREE.MeshStandardMaterial({ map: kt, roughness: 0.85, metalness: 0.05 });
    const kGeo = new THREE.BoxGeometry(BLOCK, 0.26, 0.34);
    const kerb = new THREE.InstancedMesh(kGeo, km, 64);
    let ki = 0;
    for (let i = 0; i < 4; i++) {
      for (let j = 0; j < 4; j++) {
        const x = STREETS[i] + CELL / 2, z = STREETS[j] + CELL / 2;
        const half = BLOCK / 2;
        for (const e of [[0, -half, 0], [0, half, 0], [-half, 0, Math.PI / 2], [half, 0, Math.PI / 2]]) {
          const qk = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, e[2], 0));
          m4.compose(new THREE.Vector3(x + e[0], 0.3, z + e[1]), qk, one);
          kerb.setMatrixAt(ki++, m4);
        }
      }
    }
    kerb.count = ki;
    world.add(kerb);
  }

  // ---- street trees ----
  {
    const trunkGeo = new THREE.CylinderGeometry(0.16, 0.24, 3.4, 6);
    const trunkMat = new THREE.MeshStandardMaterial({ color: night ? 0x2b2118 : 0x5b4632, roughness: 0.95 });
    const leafGeo = new THREE.IcosahedronGeometry(1.9, 1);
    const leafMat = new THREE.MeshStandardMaterial({ color: night ? 0x1f2d18 : 0x3f6b32, roughness: 0.9, flatShading: true });
    const spotsT = [];
    for (const s2 of STREETS) {
      for (let t = -156; t <= 156; t += 24) {
        spotsT.push([s2 - STREET / 2 + 1.9, t + (t % 48 === 0 ? 6 : 0)]);
        spotsT.push([t + (t % 48 === 0 ? 6 : 0), s2 + STREET / 2 - 1.9]);
      }
    }
    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, spotsT.length);
    const leaves = new THREE.InstancedMesh(leafGeo, leafMat, spotsT.length * 2);
    const qt = new THREE.Quaternion();
    const sc = new THREE.Vector3();
    spotsT.forEach((sp, i) => {
      m4.compose(new THREE.Vector3(sp[0], 1.7, sp[1]), qt, one);
      trunks.setMatrixAt(i, m4);
      const k = 0.8 + ((i * 37) % 10) / 22;
      sc.set(k, k * (0.9 + ((i * 13) % 7) / 20), k);
      m4.compose(new THREE.Vector3(sp[0], 3.9 + k * 0.5, sp[1]), qt, sc);
      leaves.setMatrixAt(i * 2, m4);
      sc.multiplyScalar(0.72);
      m4.compose(new THREE.Vector3(sp[0] + 0.5, 4.6 + k * 0.6, sp[1] - 0.4), qt, sc);
      leaves.setMatrixAt(i * 2 + 1, m4);
      colliders.push({ minX: sp[0] - 0.35, maxX: sp[0] + 0.35, minZ: sp[1] - 0.35, maxZ: sp[1] + 0.35 });
    });
    world.add(trunks); world.add(leaves);
  }

  // ---- worn asphalt: grime patches on the road ----
  {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g2 = c.getContext('2d');
    g2.clearRect(0, 0, 128, 128);
    for (let i = 0; i < 26; i++) {
      const a = 0.05 + Math.random() * 0.16;
      g2.fillStyle = 'rgba(18,16,14,' + a + ')';
      g2.beginPath();
      g2.ellipse(64 + (Math.random() - 0.5) * 70, 64 + (Math.random() - 0.5) * 70, 10 + Math.random() * 26, 6 + Math.random() * 16, Math.random() * 3, 0, Math.PI * 2);
      g2.fill();
    }
    const pt = new THREE.CanvasTexture(c);
    pt.colorSpace = THREE.SRGBColorSpace;
    const pGeo = new THREE.PlaneGeometry(9, 9);
    pGeo.rotateX(-Math.PI / 2);
    const pMat = new THREE.MeshStandardMaterial({ map: pt, transparent: true, opacity: 0.85, roughness: 1, depthWrite: false });
    const NP = 260;
    const patches = new THREE.InstancedMesh(pGeo, pMat, NP);
    const qp = new THREE.Quaternion();
    for (let i = 0; i < NP; i++) {
      const along = (i % 2) === 0;
      const line = STREETS[i % STREETS.length];
      const t = -156 + ((i * 37) % 312);
      const off = ((i * 53) % 14) - 7;
      const x = along ? line + off : t;
      const z = along ? t : line + off;
      qp.setFromEuler(new THREE.Euler(0, Math.random() * Math.PI, 0));
      m4.compose(new THREE.Vector3(x, 0.021, z), qp, one);
      patches.setMatrixAt(i, m4);
    }
    world.add(patches);
  }

  // ---- power poles with sagging wires along every street ----
  {
    const POLE_H = 9.6;   // taller poles: wires ride 8.5-9 m up, clear of the cockpit sight line
    const poleGeo = new THREE.CylinderGeometry(0.13, 0.17, POLE_H, 6);
    const poleMat = new THREE.MeshStandardMaterial({ color: night ? 0x2a2a2a : 0x9a958c, roughness: 0.9 });
    const armGeo = new THREE.BoxGeometry(2.2, 0.12, 0.12);
    const spots = [];
    for (const s of STREETS) {
      for (const t of [-152, -128, -104, -80, -56, -32, -8, 16, 40, 64, 88, 112, 136, 160]) {
        spots.push([s - STREET / 2 + 1.2, t, 0]);
        spots.push([t, s + STREET / 2 - 1.2, 1]);
      }
    }
    const poles = new THREE.InstancedMesh(poleGeo, poleMat, spots.length);
    const arms = new THREE.InstancedMesh(armGeo, poleMat, spots.length);
    const qq = new THREE.Quaternion();
    spots.forEach((sp, i) => {
      m4.compose(new THREE.Vector3(sp[0], POLE_H / 2, sp[1]), qq, one);
      poles.setMatrixAt(i, m4);
      m4.compose(new THREE.Vector3(sp[0], POLE_H - 0.5, sp[1]), qq, one);
      arms.setMatrixAt(i, m4);
    });
    world.add(poles); world.add(arms);
    // wires: 3 strands between neighbouring poles on the same run
    const verts = [];
    for (const s of STREETS) {
      for (const side of [-1, 1]) {
        const runX = [];
        const runZ = [];
        for (const t of [-152, -128, -104, -80, -56, -32, -8, 16, 40, 64, 88, 112, 136, 160]) {
          runX.push([s + side * (STREET / 2 - 1.2), t]);
          runZ.push([t, s - side * (STREET / 2 - 1.2)]);
        }
        for (const run of [runX, runZ]) {
          for (let i = 0; i < run.length - 1; i++) {
            if (i % 2) continue;   // half the spans: the web was too busy to read as sky
            for (const off of [-0.7, 0.7]) {
              const a = run[i], b = run[i + 1];
              const N = 6;
              for (let k = 0; k < N; k++) {
                const t0 = k / N, t1 = (k + 1) / N;
                const p0 = [a[0] + (b[0] - a[0]) * t0 + off * (a[1] === b[1] ? 1 : 0), POLE_H - 0.5 - Math.sin(t0 * Math.PI) * 0.9, a[1] + (b[1] - a[1]) * t0];
                const p1 = [a[0] + (b[0] - a[0]) * t1 + off * (a[1] === b[1] ? 1 : 0), POLE_H - 0.5 - Math.sin(t1 * Math.PI) * 0.9, a[1] + (b[1] - a[1]) * t1];
                verts.push(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2]);
              }
            }
          }
        }
      }
    }
    const wg = new THREE.BufferGeometry();
    wg.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    const wires = new THREE.LineSegments(wg, new THREE.LineBasicMaterial({ color: 0x1f1f1f, transparent: true, opacity: 0.85 }));
    world.add(wires);
  }

  // ---- mosque + minaret (landmark of the old city) ----
  if (YEMEN_CITY) {
    const wash = new THREE.MeshStandardMaterial({ color: night ? 0x9a958a : 0xf2ede2, roughness: 0.9, metalness: 0.02 });
    const mud = new THREE.MeshStandardMaterial({ color: night ? 0x3a2f22 : 0xa9855e, roughness: 0.95, metalness: 0.01 });
    const MC = new THREE.Vector3(STREETS[1] + CELL / 2, 0, STREETS[1] + CELL / 2);
    const add = (geo, mat, x, y, z) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(MC.x + x, y, MC.z + z);
      m.receiveShadow = true;
      world.add(m);
      return m;
    };
    add(new THREE.BoxGeometry(34, 0.35, 34), wash, 0, 0.2, 0);                    // courtyard paving
    add(new THREE.BoxGeometry(24, 7.5, 16), mud, 0, 4.0, 4);                      // prayer hall
    add(new THREE.BoxGeometry(24.6, 0.5, 16.6), wash, 0, 7.9, 4);                 // roof trim
    const dome = add(new THREE.SphereGeometry(6.2, 20, 14, 0, Math.PI * 2, 0, Math.PI / 2), wash, 0, 8.1, 4);
    dome.scale.set(1, 0.85, 1);
    // minaret
    add(new THREE.CylinderGeometry(3.1, 3.6, 4.5, 12), mud, -12, 2.3, -10);
    add(new THREE.CylinderGeometry(2.0, 2.4, 18, 12), mud, -12, 13.5, -10);
    add(new THREE.CylinderGeometry(2.55, 2.55, 0.5, 12), wash, -12, 22.7, -10);   // balcony
    add(new THREE.CylinderGeometry(1.45, 1.7, 6.5, 12), wash, -12, 26.2, -10);
    add(new THREE.CylinderGeometry(1.9, 1.9, 0.4, 12), wash, -12, 29.6, -10);
    const tip = add(new THREE.ConeGeometry(1.5, 4.2, 12), wash, -12, 31.9, -10);
    tip.material = wash;
    const finial = add(new THREE.SphereGeometry(0.42, 10, 8), new THREE.MeshStandardMaterial({ color: 0xc9a227, metalness: 0.9, roughness: 0.3 }), -12, 34.3, -10);
    finial.castShadow = false;
    colliders.push({ minX: MC.x - 12, maxX: MC.x + 12, minZ: MC.z - 4, maxZ: MC.z + 12 });
    colliders.push({ minX: MC.x - 15, maxX: MC.x - 9, minZ: MC.z - 13, maxZ: MC.z - 7 });
  }

  // ---- souq: narrow market lane, stalls hugging the walls, shop boards, wooden doors ----
  let SOUQ_C = null;
  if (YEMEN_CITY) {
    const SC = new THREE.Vector3(STREETS[0] + CELL / 2, 0, STREETS[1] + CELL / 2);
    SOUQ_C = SC.clone();
    window.__souqC = { x: SC.x, z: SC.z, lane: 3.6 };
    const LANE = 3.6;                      // half-width of the open lane (7.2 m between houses)
    const canopyTex = (() => {
      const c = document.createElement('canvas'); c.width = 64; c.height = 64;
      const g = c.getContext('2d');
      for (let i = 0; i < 8; i++) { g.fillStyle = i % 2 ? '#9c7a4e' : '#f0e7d4'; g.fillRect(i * 8, 0, 8, 64); }
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
      t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(3, 1);
      return t;
    })();
    const canopyMat = new THREE.MeshStandardMaterial({ map: canopyTex, roughness: 0.85, side: THREE.DoubleSide });
    const stallMat = new THREE.MeshStandardMaterial({ color: 0x6d5232, roughness: 0.9 });
    const doorTex = (() => {
      const c = document.createElement('canvas'); c.width = 64; c.height = 128;
      const g = c.getContext('2d');
      g.fillStyle = '#5a3a20'; g.fillRect(0, 0, 64, 128);
      g.fillStyle = 'rgba(0,0,0,0.35)';
      for (let i = 0; i < 4; i++) g.fillRect(6 + i * 14, 4, 3, 120);
      g.strokeStyle = '#2f1d10'; g.lineWidth = 6; g.strokeRect(3, 3, 58, 122);
      g.fillStyle = '#c9a227'; g.fillRect(40, 62, 6, 6);
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
      return t;
    })();
    const doorMat = new THREE.MeshStandardMaterial({ map: doorTex, roughness: 0.85 });
    // houses framing the lane, 18 x 16, tight to the lane so it reads as an alley
    for (let sgn = -1; sgn <= 1; sgn += 2) {
      for (let r = 0; r < 3; r++) {
        const hz = SC.z - 22 + r * 22;
        const hx = SC.x + sgn * (LANE + 9);
        const hh = 23 + ((r + (sgn > 0 ? 1 : 0)) % 3) * 7;
        const g = boxGeoUV(18, hh, 18, 10);
        const m = new THREE.Mesh(g, bMat);
        m.position.set(hx, SIDE + hh / 2, hz);
        m.receiveShadow = true;
        world.add(m);
        const roof = new THREE.Mesh(new THREE.BoxGeometry(18.6, 0.55, 18.6), roofMat);
        roof.position.set(hx, SIDE + hh + 0.27, hz);
        world.add(roof);
        colliders.push({ minX: hx - 9, maxX: hx + 9, minZ: hz - 9, maxZ: hz + 9 });
        // wooden door + shop board on the lane wall
        const faceX = SC.x + sgn * (LANE + 0.06);
        const door = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 2.6), doorMat);
        door.position.set(faceX, 1.3 + SIDE, hz + 3.2);
        door.rotation.y = sgn > 0 ? -Math.PI / 2 : Math.PI / 2;
        world.add(door);
        const nm = ['بقالة العم صالح', 'عطارة صنعاء', 'مطعم الشيباني', 'مخبز التنور', 'قهوة القمرية', 'أدوات منزلية', 'صرافة', 'حدادة', 'تمور وادي'][(r + (sgn > 0 ? 3 : 0)) % 9];
        const tex = shopSign(nm, (r % 2) ? '#f3ecdd' : '#e8d9b8');
        const sm = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.8, emissive: night ? 0xffffff : 0x000000, emissiveMap: night ? tex : null, emissiveIntensity: night ? 0.35 : 0 });
        const board = new THREE.Mesh(new THREE.PlaneGeometry(3.3, 0.85), sm);
        board.position.set(faceX, 2.72 + SIDE, hz - 2.6);
        board.rotation.y = sgn > 0 ? -Math.PI / 2 : Math.PI / 2;
        world.add(board);
      }
    }
    // stalls down both sides: wooden crates, produce, cloth, a table here and there
    const NST = 12;
    const stallGeo = new THREE.BoxGeometry(1.6, 0.85, 2.4);
    const canGeo = new THREE.BoxGeometry(2.7, 0.1, 3.2);
    const stalls = new THREE.InstancedMesh(stallGeo, stallMat, NST);
    const cans = new THREE.InstancedMesh(canGeo, canopyMat, NST);
    stalls.receiveShadow = true; cans.receiveShadow = true;
    const crateGeo = new THREE.BoxGeometry(1, 1, 1);
    const crateMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.88 });
    const crates = new THREE.InstancedMesh(crateGeo, crateMat, NST * 7);
    const q = new THREE.Quaternion();
    const tintG = new THREE.Color();
    const SIGN_NAMES2 = ['بقالة العم صالح', 'عطارة صنعاء', 'مطعم الشيباني', 'مخبز التنور', 'قهوة القمرية', 'أدوات منزلية', 'صرافة الحوش', 'حدادة', 'تمور وادي', 'أقمشة يمنية', 'فواكه طازجة', 'عسل جبلي'];
    const boardCache = SIGN_NAMES2.map((nm, i) => shopSign(nm, i % 3 === 0 ? '#e8d9b8' : '#f3ecdd'));
    let ci = 0;
    for (let i = 0; i < NST; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const row = Math.floor(i / 2);
      const sx = SC.x + side * (LANE - 0.85);
      const sz = SC.z - 19 + row * 7.6;
      m4.compose(new THREE.Vector3(sx, 0.58 + SIDE, sz), q, one);
      stalls.setMatrixAt(i, m4);
      m4.compose(new THREE.Vector3(sx - side * 0.45, 2.35 + SIDE, sz), q, one);
      cans.setMatrixAt(i, m4);
      // crates on the counter, varied sizes and colours (wood, oranges, greens, cloth)
      const nCr = 4 + (i % 3);
      for (let k = 0; k < nCr; k++) {
        const cw = 0.28 + Math.random() * 0.3, ch = 0.22 + Math.random() * 0.22, cd = 0.28 + Math.random() * 0.3;
        const px = sx + (Math.random() - 0.5) * 0.7;
        const pz = sz - 0.85 + (k / Math.max(1, nCr - 1)) * 1.7 + (Math.random() - 0.5) * 0.18;
        m4.compose(new THREE.Vector3(px, 1.0 + SIDE + ch / 2, pz), q, new THREE.Vector3(cw, ch, cd));
        crates.setMatrixAt(ci, m4);
        const pick = Math.random();
        if (pick < 0.34) tintG.setHSL(0.08, 0.55, 0.3);          // wood / baskets
        else if (pick < 0.58) tintG.setHSL(0.06, 0.9, 0.42);      // oranges
        else if (pick < 0.78) tintG.setHSL(0.27, 0.6, 0.26);      // greens
        else if (pick < 0.9) tintG.setHSL(0.12, 0.45, 0.45);       // sacks
        else tintG.setHSL(Math.random(), 0.5, 0.3);             // cloth bolts
        crates.setColorAt(ci++, tintG);
      }
      // banner strip on the canopy front edge, readable from the lane
      const btex = boardCache[i % boardCache.length];
      const bmat = new THREE.MeshStandardMaterial({ map: btex, roughness: 0.8, emissive: night ? 0xffffff : 0x000000, emissiveMap: night ? btex : null, emissiveIntensity: night ? 0.35 : 0 });
      const banner = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 0.62), bmat);
      banner.position.set(sx - side * 1.85, 2.32 + SIDE, sz);
      banner.rotation.y = side > 0 ? -Math.PI / 2 : Math.PI / 2;
      world.add(banner);
      // and a bigger board on the wall above the canopy
      const wb = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 0.85), bmat);
      wb.position.set(SC.x + side * (LANE + 0.06), 2.95 + SIDE, sz);
      wb.rotation.y = side > 0 ? -Math.PI / 2 : Math.PI / 2;
      world.add(wb);
      colliders.push({ minX: sx - 1.0, maxX: sx + 1.0, minZ: sz - 1.5, maxZ: sz + 1.5 });
    }
    world.add(stalls); world.add(cans); world.add(crates);
  }

  // lane dashes on every street
  const dashGeo = new THREE.PlaneGeometry(0.18, 3.2);
  dashGeo.rotateX(-Math.PI / 2);
  const dashMat = new THREE.MeshStandardMaterial({ color: night ? 0x8d8d84 : 0xc9c3b2, roughness: 0.8, metalness: 0 });
  const dashes = [];
  for (const s of STREETS) {
    for (let t = -160; t <= 160; t += 10) {
      dashes.push([s, t, 0]);
      dashes.push([t, s, 1]);
    }
  }
  const dashInst = new THREE.InstancedMesh(dashGeo, dashMat, dashes.length);
  dashes.forEach((d, i) => {
    const rot = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, d[2] ? Math.PI / 2 : 0, 0));
    m4.compose(new THREE.Vector3(d[0], 0.02, d[1]), rot, one);
    dashInst.setMatrixAt(i, m4);
  });
  world.add(dashInst);

  // ---- city edge: solid perimeter wall (nobody drives or walks out) + landmark tower ----
  {
    const EDGE = 160;
    const WH = 3.1, WT = 1.0, SEG = 6;
    const wallTex = concreteTexture(night);
    wallTex.repeat.set(2, 1.4);
    const wallMat = new THREE.MeshStandardMaterial({ color: night ? 0x6a707a : 0xd9d6cf, map: wallTex, roughness: 0.94, metalness: 0.05, envMapIntensity: 0.3 });
    const capMat = new THREE.MeshStandardMaterial({ color: night ? 0x9aa0a8 : 0xece9e2, roughness: 0.6, metalness: 0.25 });
    const wallGeo = new THREE.BoxGeometry(SEG + 0.08, WH, WT);
    const capGeo = new THREE.BoxGeometry(SEG + 0.14, 0.2, WT + 0.26);
    const list = [];
    for (let x = -EDGE; x <= EDGE; x += SEG) { list.push([x, -EDGE, 0]); list.push([x, EDGE, 0]); }
    for (let z = -EDGE + SEG; z <= EDGE - SEG; z += SEG) { list.push([-EDGE, z, 1]); list.push([EDGE, z, 1]); }
    const walls = new THREE.InstancedMesh(wallGeo, wallMat, list.length);
    const caps = new THREE.InstancedMesh(capGeo, capMat, list.length);
    walls.receiveShadow = true; caps.receiveShadow = true;
    const rq = new THREE.Quaternion();
    list.forEach((b, i) => {
      rq.setFromEuler(new THREE.Euler(0, b[2] ? Math.PI / 2 : 0, 0));
      m4.compose(new THREE.Vector3(b[0], WH / 2, b[1]), rq, one);
      walls.setMatrixAt(i, m4);
      m4.compose(new THREE.Vector3(b[0], WH + 0.1, b[1]), rq, one);
      caps.setMatrixAt(i, m4);
    });
    world.add(walls); world.add(caps);
    // corner posts so the four walls read as one closed ring
    const postGeo = new THREE.BoxGeometry(2.6, WH + 1.4, 2.6);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const p = new THREE.Mesh(postGeo, wallMat);
      p.position.set(sx * EDGE, (WH + 1.4) / 2, sz * EDGE);
      p.receiveShadow = true;
      world.add(p);
    }
    // the wall is the limit: stop the car a car-width short of the concrete
    cityLimit = EDGE - WT / 2 - 1.5;

    const twTex = facadeTexture(night);
    twTex.repeat.set(3, 9);
    const tower = new THREE.Mesh(new THREE.BoxGeometry(24, 110, 24),
      new THREE.MeshStandardMaterial({ map: twTex, roughness: 0.68, metalness: 0.2, envMapIntensity: 0.55 }));
    tower.position.set(-120, 55, -120);
    tower.castShadow = true;
    world.add(tower);
    const crown = new THREE.Mesh(new THREE.ConeGeometry(15, 22, 4),
      new THREE.MeshStandardMaterial({ color: 0xc9a227, metalness: 0.9, roughness: 0.25, envMapIntensity: 0.9 }));
    crown.position.set(-120, 121, -120);
    crown.rotation.y = Math.PI / 4;
    world.add(crown);
    const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.9, 26, 8),
      new THREE.MeshStandardMaterial({ color: 0xe8c14a, metalness: 1.0, roughness: 0.2, envMapIntensity: 1.0 }));
    spire.position.set(-120, 145, -120);
    world.add(spire);
  }

  // crosswalks at intersections
  const cwGeo = new THREE.PlaneGeometry(0.55, 3.4);
  cwGeo.rotateX(-Math.PI / 2);
  const cwList = [];
  for (const sx of STREETS) {
    for (const sz of STREETS) {
      for (let k = -4; k <= 4; k++) {
        cwList.push([sx + k * 1.55, sz + 9.6, 0]);
        cwList.push([sx + k * 1.55, sz - 9.6, 0]);
        cwList.push([sx + 9.6, sz + k * 1.55, 1]);
        cwList.push([sx - 9.6, sz + k * 1.55, 1]);
      }
    }
  }
  const cwInst = new THREE.InstancedMesh(cwGeo, dashMat, cwList.length);
  cwList.forEach((c, i) => {
    const rot = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, c[2] ? Math.PI / 2 : 0, 0));
    m4.compose(new THREE.Vector3(c[0], 0.022, c[1]), rot, one);
    cwInst.setMatrixAt(i, m4);
  });
  world.add(cwInst);

  // traffic lights at intersections
  const poleParts = [];
  const pole = new THREE.CylinderGeometry(0.09, 0.11, 3.4, 6); pole.translate(0, 1.7, 0);
  const head = new THREE.BoxGeometry(0.34, 0.86, 0.26); head.translate(0, 3.4, 0);
  poleParts.push(pole, head);
  const poleGeo = mergeGeometries(poleParts);
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x2a2d33, roughness: 0.6, metalness: 0.5 });
  const lampGeo = new THREE.SphereGeometry(0.1, 8, 6);
  const lampMats = [
    new THREE.MeshStandardMaterial({ color: 0x441010, emissive: 0xff2200, emissiveIntensity: 0.15 }),
    new THREE.MeshStandardMaterial({ color: 0x443a10, emissive: 0xffbb00, emissiveIntensity: 0.1 }),
    new THREE.MeshStandardMaterial({ color: 0x0e3a14, emissive: 0x22ff44, emissiveIntensity: 1.2 }),
  ];
  const cross = [];
  for (const sx of STREETS) for (const sz of STREETS) cross.push([sx + 9, sz + 9]);
  const poleInst = new THREE.InstancedMesh(poleGeo, poleMat, cross.length);
  const lampInsts = lampMats.map((m) => new THREE.InstancedMesh(lampGeo, m, cross.length));
  cross.forEach((c, i) => {
    m4.compose(new THREE.Vector3(c[0], 0.18, c[1]), q0, one);
    poleInst.setMatrixAt(i, m4);
    [3.72, 3.4, 3.08].forEach((y, k) => {
      m4.compose(new THREE.Vector3(c[0] + 0.18, y, c[1]), q0, one);
      lampInsts[k].setMatrixAt(i, m4);
    });
  });
  world.add(poleInst);
  lampInsts.forEach((l) => world.add(l));
  poles = cross.map((c, i) => ({ x: c[0], z: c[1], idx: i, inst: poleInst, lamps: lampInsts, fallen: false }));
  window.__poles = poles;

  // street lamps (more visible at night)
  const lampPole = new THREE.CylinderGeometry(0.08, 0.1, 7, 6); lampPole.translate(0, 3.5, 0);
  const armGeo = new THREE.BoxGeometry(1.6, 0.1, 0.1); armGeo.translate(0.8, 7, 0);
  const lampGeo2 = mergeGeometries([lampPole, armGeo]);
  const lampInst2 = new THREE.InstancedMesh(lampGeo2, new THREE.MeshStandardMaterial({ color: 0x33363c, roughness: 0.7, metalness: 0.4 }), 40);
  const bulbInst = new THREE.InstancedMesh(
    new THREE.SphereGeometry(0.22, 8, 6),
    new THREE.MeshStandardMaterial({ color: 0xfff0c0, emissive: 0xffdca0, emissiveIntensity: night ? 2.2 : 0.15 }),
    40
  );
  let li = 0;
  for (const s of STREETS) {
    for (let t = -120; t <= 120; t += 80) {
      m4.compose(new THREE.Vector3(s + 7.4, 0.18, t), q0, one);
      lampInst2.setMatrixAt(li, m4);
      m4.compose(new THREE.Vector3(s + 8.9, 7.0, t), q0, one);
      bulbInst.setMatrixAt(li, m4);
      li++;
    }
  }
  world.add(lampInst2);
  world.add(bulbInst);

  // traffic
  const { bodyGeo, wheelGeo } = makeTrafficGeoms();
  const colors = [0xdfe3e6, 0x2c3e66, 0x8a1f1f, 0x1f4d33, 0xd8c48a, 0x555a60, 0xe0e0e0, 0x33414f];
  for (let i = 0; i < 8; i++) {
    const g = new THREE.Group();
    const bm = new THREE.MeshStandardMaterial({ color: colors[i % colors.length], metalness: 0.6, roughness: 0.35 });
    const wm = new THREE.MeshStandardMaterial({ color: 0x14161a, roughness: 0.9, metalness: 0 });
    const b = new THREE.Mesh(bodyGeo, bm);
    const w = new THREE.Mesh(wheelGeo, wm);
    b.castShadow = true;
    g.add(b); g.add(w);
    const alongZ = i % 2 === 0;
    const lane = (i % 4 < 2 ? 1 : -1) * 4;
    const streetIdx = (i * 2) % STREETS.length;
    const pos = alongZ
      ? new THREE.Vector3(STREETS[streetIdx] + lane, 0, -150 + (i * 37) % 300)
      : new THREE.Vector3(-150 + (i * 53) % 300, 0, STREETS[streetIdx] + lane);
    g.position.copy(pos);
    g.rotation.y = alongZ ? (lane > 0 ? 0 : Math.PI) : (lane > 0 ? -Math.PI / 2 : Math.PI / 2);
    world.add(g);
    g.userData.boxParts = [b, w];
    traffic.push({ mesh: g, alongZ, dir: alongZ ? (lane > 0 ? -1 : 1) : (lane > 0 ? 1 : -1), speed: 7 + (i % 4) * 2.5 });
  }
  // real models instead of the grey boxes: three cheap cars cloned over the traffic slots
  const TRAFFIC_SLUGS = ['hilux', 'pickup-truck', 'classic-coupe', 'city-taxi', 'delivery-van'];
  const tl = pedLoader();
  TRAFFIC_SLUGS.forEach((slug, k) => {
    tl.load('assets/cars/' + carModelOf(slug) + '.glb', (gltf) => {
      const src = gltf.scene;
      src.updateWorldMatrix(true, true);
      let bb = new THREE.Box3().setFromObject(src);
      const sz = new THREE.Vector3(); bb.getSize(sz);
      if (sz.x > sz.z) src.rotation.y = -Math.PI / 2;
      src.updateWorldMatrix(true, true);
      bb = new THREE.Box3().setFromObject(src); bb.getSize(sz);
      src.scale.setScalar(carLenOf(slug) / Math.max(sz.x, sz.z));
      src.updateWorldMatrix(true, true);
      bb = new THREE.Box3().setFromObject(src);
      const cc = new THREE.Vector3(); bb.getCenter(cc);
      src.position.x -= cc.x; src.position.z -= cc.z; src.position.y -= bb.min.y;
      for (let i = k; i < traffic.length; i += TRAFFIC_SLUGS.length) {
        const clone = src.clone(true);
        clone.traverse((o) => { if (o.isMesh) { o.castShadow = false; o.frustumCulled = true; } });
        const parts = traffic[i].mesh.userData.boxParts || [];
        for (const part of parts) part.visible = false;
        traffic[i].mesh.add(clone);
      }
    }, undefined, () => {});
  });
}

function createCoins(positions) {
  const geo = new THREE.TorusGeometry(0.55, 0.17, 8, 16);
  const mat = new THREE.MeshStandardMaterial({
    color: 0x35e0ff, metalness: 0.4, roughness: 0.35,
    emissive: 0x1189a8, emissiveIntensity: 1.3,
  });
  coinMesh = new THREE.InstancedMesh(geo, mat, positions.length);
  coinMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  coinData = positions.map((p) => ({ pos: p, alive: true }));
  coinMesh.visible = false;      // no floating markers in the world: the radar shows them
  world.add(coinMesh);
}

function createCheckpoints(positions) {
  positions.forEach((p, i) => {
    const g = new THREE.Group();
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(3.2, 0.22, 8, 24),
      new THREE.MeshStandardMaterial({ color: 0x33e0ff, emissive: 0x22c8ff, emissiveIntensity: 2.0, roughness: 0.3 })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.6;
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(2.9, 2.9, 14, 18, 1, true),
      new THREE.MeshBasicMaterial({ color: 0x36d8ff, transparent: true, opacity: 0.12, side: THREE.DoubleSide, depthWrite: false })
    );
    beam.position.y = 7;
    ring.visible = false; beam.visible = false;   // nothing drawn on the asphalt
    g.add(ring); g.add(beam);
    g.position.copy(p);
    g.visible = i === 0;
    world.add(g);
    checkpointObjs.push(g);
  });
}


/* ---------------- real OSM city (SABA LAND) ---------------- */
let pendingSpawn = null;
let carInteriorMeshes = [];
let carUpperMeshes = [];
// cockpit cutaway: a horizontal clip plane at belt height, following the car, cuts the roof and
// pillars away so the eye can see out. The hood (below the plane) stays visible.
const cockpitClipPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0.86);
let cockpitClipOn = null, cockpitClipModel = null;
function setCarClip(on) {
  if (!carModel) return;
  if (on === cockpitClipOn && carModel === cockpitClipModel) return;
  cockpitClipOn = on; cockpitClipModel = carModel;
  carModel.traverse((o) => {
    if (!o.isMesh) return;
    // the built pickup keeps its own shell: clipping at 0.86 m cut the cab, roof and windscreen
    // off in the cockpit camera, which is the default view, so it rendered as a flat platform
    if (o.userData && o.userData.__keep) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats) {
      if (!m) continue;
      if (!m.userData.__basePlanes) m.userData.__basePlanes = m.clippingPlanes || null;
      m.clippingPlanes = on ? [cockpitClipPlane] : m.userData.__basePlanes;
      m.clipShadows = false;
      m.needsUpdate = true;
    }
  });
}
// headlights and tail lamps: the player car model has no usable lamp nodes, so build them
// once per car and drive their intensity from the lights switch.
let carLightsBuilt = false, tailMats = [];
function ensureCarLights() {
  if (carLightsBuilt || !carModel) return;
  carLightsBuilt = true;
  const mk = (sx) => {
    const sp = new THREE.SpotLight(0xfff2cc, 0, 70, 0.62, 0.42, 1.2);
    sp.position.set(sx, 0.74, -1.9);
    sp.target.position.set(sx * 1.5, -0.2, -22);
    carRoot.add(sp);
    carRoot.add(sp.target);
    return sp;
  };
  if (!headlightL) headlightL = mk(-0.62);
  if (!headlightR) headlightR = mk(0.62);
  const glow = (sx, color, y, z, w) => {
    const m = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0, depthWrite: false });
    const q = new THREE.Mesh(new THREE.PlaneGeometry(w, w * 0.5), m);
    q.position.set(sx, y, z);
    q.rotation.y = Math.PI;
    carRoot.add(q);
    tailMats.push(m);
  };
  glow(-0.62, 0xfff6d8, 0.74, -2.02, 0.34);
  glow(0.62, 0xfff6d8, 0.74, -2.02, 0.34);
  glow(-0.66, 0xff2a1a, 0.80, 2.06, 0.30);
  glow(0.66, 0xff2a1a, 0.80, 2.06, 0.30);
}
function collectCarUpper() {
  if (!carModel || carUpperMeshes.length) return;
  carRoot.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(carRoot.matrixWorld).invert();
  carModel.traverse((o) => {
    if (!o.isMesh) return;
    try {
      const b = new THREE.Box3().setFromObject(o).applyMatrix4(inv);
      if (b.min.y > 0.84) carUpperMeshes.push(o);
    } catch (e) {}
  });
}
let carBlob = null;

function pathCum(pts) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  return cum;
}
function pathAt(pts, cum, d, out) {
  const total = cum[cum.length - 1];
  let x = ((d % total) + total) % total;
  let i = 1;
  while (i < cum.length - 1 && cum[i] < x) i++;
  const seg = cum[i] - cum[i - 1] || 1e-6;
  const t = (x - cum[i - 1]) / seg;
  const a = pts[i - 1], b = pts[i];
  out.x = a[0] + (b[0] - a[0]) * t;
  out.z = a[1] + (b[1] - a[1]) * t;
  out.dx = (b[0] - a[0]) / seg;
  out.dz = (b[1] - a[1]) / seg;
  return out;
}

window.__hideCol = function (hex) {
  let n = 0;
  scene.traverse((o) => {
    if (o.isMesh && o.material && o.material.color && o.material.color.getHex() === hex) { o.visible = false; n++; }
  });
  return n;
};
// ---------------- mini-map (200 m around the car, heading up) ----------------
let mmCanvas = null, mmCtx = null, mmGrid = null, mmRoute = null, mmT = 0;
function buildMiniMap() {
  if (mmCanvas) return;
  const roads = (osmCity && osmCity.roads) || [];
  if (!roads.length) return;
  mmCanvas = document.createElement('canvas');
  mmCanvas.id = 'hudMap';
  mmCanvas.width = 320; mmCanvas.height = 320;
  
  document.body.appendChild(mmCanvas);
  mmCtx = mmCanvas.getContext('2d');
  const cell = 60, grid = new Map();
  for (let i = 0; i < roads.length; i++) {
    const r = roads[i];
    for (let k = 0; k < r.pts.length; k++) {
      const key = Math.floor(r.pts[k][0] / cell) + ',' + Math.floor(r.pts[k][1] / cell);
      let set = grid.get(key);
      if (!set) { set = new Set(); grid.set(key, set); }
      set.add(i);
    }
  }
  mmGrid = { grid, cell, roads };
}
function drawMiniMap(dt) {
  mmT += dt;
  if (!mmCtx || mmT < 0.1) return;
  mmT = 0;
  const c = mmCtx, W = 320, half = W / 2, R = 200, scale = (half - 8) / R;
  const px = carRoot.position.x, pz = carRoot.position.z, hd = state.heading || 0;
  c.clearRect(0, 0, W, W);
  c.save();
  c.beginPath(); c.arc(half, half, half - 3, 0, Math.PI * 2); c.clip();
  c.fillStyle = 'rgba(20,23,26,0.78)'; c.fillRect(0, 0, W, W);
  c.translate(half, half); c.rotate(hd);
  const seen = new Set();
  const span = Math.ceil(R / mmGrid.cell) + 1;
  const gx = Math.floor(px / mmGrid.cell), gz = Math.floor(pz / mmGrid.cell);
  c.lineCap = 'round'; c.lineJoin = 'round';
  for (let dx = -span; dx <= span; dx++) {
    for (let dz = -span; dz <= span; dz++) {
      const set = mmGrid.grid.get((gx + dx) + ',' + (gz + dz));
      if (!set) continue;
      for (const i of set) {
        if (seen.has(i)) continue;
        seen.add(i);
        const r = mmGrid.roads[i];
        c.beginPath();
        for (let k = 0; k < r.pts.length; k++) {
          const x = (r.pts[k][0] - px) * scale, z = (r.pts[k][1] - pz) * scale;
          if (k === 0) c.moveTo(x, z); else c.lineTo(x, z);
        }
        c.strokeStyle = r.w >= 10 ? 'rgba(205,209,214,0.92)' : 'rgba(148,153,160,0.8)';
        c.lineWidth = Math.max(1.6, r.w * scale * 0.85);
        c.stroke();
      }
    }
  }
  if (mmRoute && mmRoute.pts && mmRoute.pts.length > 1) {
    c.beginPath();
    for (let k = 0; k < mmRoute.pts.length; k++) {
      const p = mmRoute.pts[k];
      const x = (p.x - px) * scale, z = (p.z - pz) * scale;
      if (k === 0) c.moveTo(x, z); else c.lineTo(x, z);
    }
    c.strokeStyle = 'rgba(216,178,58,0.95)'; c.lineWidth = 5; c.stroke();
    const last = mmRoute.pts[mmRoute.pts.length - 1];
    c.beginPath();
    c.arc((last.x - px) * scale, (last.z - pz) * scale, 6, 0, Math.PI * 2);
    c.fillStyle = '#d8b23a'; c.fill();
  }
  c.restore();
  // car marker
  c.save();
  c.translate(half, half);
  c.beginPath(); c.moveTo(0, -9); c.lineTo(6.5, 7.5); c.lineTo(0, 4); c.lineTo(-6.5, 7.5); c.closePath();
  c.fillStyle = '#ffd75e'; c.strokeStyle = 'rgba(0,0,0,0.85)'; c.lineWidth = 2.6; c.fill(); c.stroke();
  c.restore();
  // north marker on the rim
  const nx = half + Math.sin(hd) * (half - 14), ny = half - Math.cos(hd) * (half - 14);
  c.beginPath(); c.arc(nx, ny, 9, 0, Math.PI * 2);
  c.fillStyle = 'rgba(10,12,14,0.8)'; c.fill();
  c.fillStyle = '#d8b23a'; c.font = 'bold 12px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillText('N', nx, ny + 1);
}
window.__setRoute = function (x, z) {
  try {
    buildMiniMap();
    if (!window.__navRoute) return 'no-nav';
    const p = carRoot.position;
    const r = window.__navRoute(p.x, p.z, x, z);
    if (r && r.pts) { mmRoute = { pts: r.pts, dist: r.dist }; return { dist: r.dist, points: r.pts.length }; }
    // __navRoute returns a summary only; rebuild the full path here
    return r;
  } catch (e) { return String(e); }
};

/* ---------------- GTA corner HUD ---------------- */
const gtaState = { health: 100, armor: 0, wanted: 0 };
function paintGtaHud() {
  const mb = $('moneyBox');
  if (mb && typeof save !== 'undefined' && save) mb.textContent = (save.money || 0).toLocaleString('en-US') + ' ر.ي';
  const hp = $('hpFill'), ar = $('arFill');
  if (hp) hp.style.width = Math.max(0, Math.min(100, gtaState.health)) + '%';
  if (ar) ar.style.width = Math.max(0, Math.min(100, gtaState.armor)) + '%';
  const w = $('wanted');
  if (w) {
    if (gtaState.wanted > 0) {
      w.classList.remove('hidden');
      let html = '';
      for (let i = 1; i <= 5; i++) html += '<span class="st' + (i <= gtaState.wanted ? ' on' : '') + '">&#9733;</span>';
      w.innerHTML = html;
    } else w.classList.add('hidden');
  }
}

/* contact shadow: cheap dark blob under the car so it stops floating */
(function makeContactShadow() {
  try {
    const cv = document.createElement('canvas'); cv.width = cv.height = 128;
    const cx = cv.getContext('2d');
    const g = cx.createRadialGradient(64, 64, 6, 64, 64, 62);
    g.addColorStop(0, 'rgba(0,0,0,0.55)');
    g.addColorStop(0.55, 'rgba(0,0,0,0.30)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    cx.fillStyle = g; cx.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(cv);
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, opacity: 0.9 });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(5.4, 2.6), mat);
    m.rotation.x = -Math.PI / 2;
    m.renderOrder = 2;
    m.name = 'carContactShadow';
    scene.add(m);
    window.__contactShadow = m;
  } catch (e) {}
})();
window.__gtaHud = () => ({ ...gtaState, money: (typeof save !== 'undefined' && save) ? save.money : null });
window.__carRoot = carRoot;
window.__hudState = () => ({ engineOn, lightsOn, driveDir, beltOn, wiperOn, night: !!window.__isNight,
  head: headlightL ? headlightL.intensity : -1, gear: ($('gear') || {}).textContent });
window.__hideName = function (...names) {
  let n = 0;
  scene.traverse((o) => { if (o.isMesh && names.includes(o.name)) { o.visible = false; n++; } });
  return n;
};
window.__onlyName = function (...names) {
  let n = 0;
  scene.traverse((o) => { if (o.isMesh && o.name && o.name.startsWith('osm') && !names.includes(o.name)) { o.visible = false; n++; } });
  return n;
};
window.__objReport = function () {
  const m = new Map();
  scene.traverse((o) => {
    if (!o.isMesh && !o.isLine) return;
    const mt = Array.isArray(o.material) ? o.material[0] : o.material;
    const k = (o.name || o.type) + '|' + (mt && mt.type) + '|' + (mt && mt.color ? mt.color.getHexString() : '-');
    m.set(k, (m.get(k) || 0) + 1);
  });
  return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 25);
};
window.__pickAt = function (nx, ny) {
  const rc = new THREE.Raycaster();
  rc.setFromCamera(new THREE.Vector2(nx, ny), camera);
  const hits = rc.intersectObjects(scene.children, true).filter((h) => h.object.visible);
  if (!hits.length) return 'nothing';
  const h = hits[0];
  const m = Array.isArray(h.object.material) ? h.object.material[0] : h.object.material;
  let p = h.object, chain = [];
  while (p && chain.length < 4) { chain.push(p.name || p.type); p = p.parent; }
  const _g = h.object.geometry, _c = _g.attributes.color, _u = _g.attributes.uv, _f = h.face;
  const _dbg = _f ? { n: [_f.normal.x.toFixed(2), _f.normal.y.toFixed(2), _f.normal.z.toFixed(2)],
    cols: [_f.a, _f.b, _f.c].map((i) => _c ? [+_c.getX(i).toFixed(2), +_c.getY(i).toFixed(2), +_c.getZ(i).toFixed(2)] : null),
    uvs: [_f.a, _f.b, _f.c].map((i) => _u ? [+_u.getX(i).toFixed(2), +_u.getY(i).toFixed(2)] : null) } : null;
  return {
    dbg: _dbg,
    d: +h.distance.toFixed(1), y: +h.point.y.toFixed(2),
    chain: chain.join('<'), mat: m && (m.name || m.type),
    col: m && m.color ? m.color.getHexString() : '-',
    map: m && m.map ? (m.map.image ? 'img' : 'NOIMG') : 'nomap',
    side: m ? m.side : '-',
  };
};

window.__matReport = function () {
  const seen = new Map();
  scene.traverse((o) => {
    if (!o.isMesh && !o.isInstancedMesh) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats) {
      if (!m) continue;
      const key = (m.name || m.type) + '|' + (m.color ? m.color.getHexString() : '-') + '|' + (m.map ? (m.map.image ? 'img' : 'NOIMG') : 'nomap');
      seen.set(key, (seen.get(key) || 0) + 1);
    }
  });
  return [...seen.entries()].sort((a, b) => b[1] - a[1]).slice(0, 24).map(([k, n]) => k + ' x' + n);
};

window.__triReport = function () {
  const label = (o) => {
    let p = o;
    while (p) {
      if (p.name) {
        if (p.name === 'osmBuildings') return 'buildings';
        if (p.name === 'osmCity') return o.material && o.material.map && o.material.map.name === 'sign' ? 'signs' : 'roads/ground';
        if (/traffic|car|vehicle/i.test(p.name)) return 'vehicles';
        if (/ped|npc|walker/i.test(p.name)) return 'peds';
        return p.name;
      }
      p = p.parent;
    }
    return 'unnamed';
  };
  const tri = (o) => {
    const g = o.geometry; if (!g) return 0;
    const n = g.index ? g.index.count / 3 : (g.attributes.position ? g.attributes.position.count / 3 : 0);
    return Math.round(n * (o.isInstancedMesh ? o.count : 1));
  };
  const groups = {};
  let total = 0, visible = 0, visMeshes = 0, allMeshes = 0;
  scene.traverse((o) => {
    if (!o.isMesh && !o.isInstancedMesh) return;
    const t = tri(o);
    if (!t) return;
    const k = label(o);
    if (!groups[k]) groups[k] = { tris: 0, vis: 0, meshes: 0 };
    groups[k].tris += t; groups[k].meshes++;
    total += t; allMeshes++;
    let vis = true, p = o;
    while (p) { if (!p.visible) { vis = false; break; } p = p.parent; }
    if (vis) { groups[k].vis += t; visible += t; visMeshes++; }
  });
  const rows = Object.entries(groups).sort((a, b) => b[1].vis - a[1].vis).slice(0, 14)
    .map(([k, v]) => k + ': vis ' + v.vis + ' / all ' + v.tris + ' (' + v.meshes + ' meshes)');
  return { total, visible, allMeshes, visMeshes, calls: renderer.info.render.calls, drawn: renderer.info.render.triangles, rows };
};


/* mode-based HUD: car controls only in the car, walk controls only on foot */
const modeStyle = document.createElement('style');
modeStyle.textContent = `
body.mode-walk #btnHand, body.mode-walk #btnWiper, body.mode-walk #btnTrans, body.mode-walk #btnBelt,
body.mode-walk #speedo { opacity:0 !important; pointer-events:none !important; }
body.mode-car #btnRun, body.mode-car #btnSneak, body.mode-car #btnProne, body.mode-car #btnDoor,
body.mode-car #footActions { opacity:0 !important; pointer-events:none !important; }
#btnHand, #btnWiper, #btnTrans, #btnBelt, #speedo, #btnRun, #btnSneak, #btnProne, #btnDoor, #footActions {
  transition: opacity .2s ease;
}
`;
document.head.appendChild(modeStyle);
function applyModeHud() {
  const want = state.mode === 'walk' ? 'mode-walk' : 'mode-car';
  if (document.body.classList.contains(want)) return;
  document.body.classList.remove('mode-walk', 'mode-car');
  document.body.classList.add(want);
}

function roadTexture(night) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 512;
  const g = c.getContext('2d');
  g.fillStyle = night ? '#2e2e33' : '#3a3a3d';
  g.fillRect(0, 0, 512, 512);
  const img = g.getImageData(0, 0, 512, 512);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (Math.random() - 0.5) * 26;
    d[i] += n; d[i + 1] += n; d[i + 2] += n;
  }
  g.putImageData(img, 0, 0);
  for (let i = 0; i < 9; i++) {
    const w = 40 + Math.random() * 150, h = 30 + Math.random() * 120;
    const x = Math.random() * 512, y = Math.random() * 512;
    g.fillStyle = Math.random() < 0.5 ? 'rgba(20,20,22,0.55)' : 'rgba(78,78,84,0.35)';
    g.beginPath(); g.roundRect(x, y, w, h, 6); g.fill();
  }
  g.strokeStyle = 'rgba(14,14,16,0.7)'; g.lineWidth = 1.6;
  for (let i = 0; i < 14; i++) {
    let x = Math.random() * 512, y = Math.random() * 512;
    g.beginPath(); g.moveTo(x, y);
    for (let k = 0; k < 5; k++) { x += (Math.random() - 0.5) * 46; y += Math.random() * 34; g.lineTo(x, y); }
    g.stroke();
  }
  g.fillStyle = 'rgba(226,226,220,0.55)';
  g.fillRect(12, 0, 6, 512); g.fillRect(494, 0, 6, 512);
  g.fillStyle = 'rgba(236,232,214,0.62)';
  for (let y = 0; y < 512; y += 128) g.fillRect(252, y, 8, 64);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = Math.min(8, MAX_ANISO);
  return t;
}

function kerbTexture(night) {
  const c = document.createElement('canvas');
  c.width = 32; c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = night ? '#c9a63a' : '#e0bb45'; g.fillRect(0, 0, 32, 64);
  g.fillStyle = night ? '#1b1b1e' : '#232326';
  g.fillRect(0, 0, 32, 32);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const SHOP_NAMES = ['مطعم الشام', 'بقالة الأمانة', 'صيدلية النور', 'ورشة الحداد', 'مخبز التنور', 'موبايلات السلام',
  'قات الصباح', 'ملابس الأمل', 'كوفي سبأ', 'بترول اليمن', 'حلاق الأناقة', 'عسل حضرموت',
  'مياه زلال', 'قطع غيار', 'مكتبة الفكر', 'مكيفات البرد'];
function shopSignAtlas() {
  const cols = 4, rows = 4, cw = 256, ch = 96;
  const c = document.createElement('canvas');
  c.width = cw * cols; c.height = ch * rows;
  const g = c.getContext('2d');
  const bgs = ['#1d5f4a', '#8c2f2f', '#1b3a6b', '#c9992a', '#3c3c40', '#5a2d6b', '#0f6b6b', '#a3421c'];
  for (let i = 0; i < 16; i++) {
    const x = (i % cols) * cw, y = Math.floor(i / cols) * ch;
    g.fillStyle = bgs[i % bgs.length];
    g.fillRect(x, y, cw, ch);
    g.strokeStyle = 'rgba(255,255,255,0.6)'; g.lineWidth = 5; g.strokeRect(x + 5, y + 5, cw - 10, ch - 10);
    g.fillStyle = '#fdf7e3';
    g.font = '700 46px Cairo, "Noto Naskh Arabic", sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(SHOP_NAMES[i], x + cw / 2, y + ch / 2 + 3);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = Math.min(8, MAX_ANISO);
  return t;
}

async function buildCityReal(level) {
  const night = !!level.night;
  const slug = window.APEX_CITY_SLUG || 'sanaa';
  let data = null;
  try {
    const r = await fetch('data/cities/' + slug + '.json');
    if (r.ok) data = await r.json();
  } catch (e) { data = null; }
  if (!data) return false;

  const playR = 1400;
  worldBounds = playR; cityLimit = playR;

  const gGeo = new THREE.PlaneGeometry(playR * 8, playR * 8);
  gGeo.setAttribute('uv1', gGeo.attributes.uv);
  // bare earth per province: pale sandy loam in the highlands, hotter ochre on the two
  // coasts, greener soil in Ibb. Still NO map - a dark map multiplies the colour to black.
  // ground between buildings is paved stone in every Yemeni city centre, not open sand -
  // Ali read the sand gaps as a dirt street. Paved tones, still warm, still per-province.
  const GROUND_DAY = { sanaa: 0x948d80, taiz: 0x928c80, aden: 0x9d9384, ibb: 0x8e897c, hodeidah: 0x9b9385, mukalla: 0x998f80,
    dhamar: 0x918b7e, hajjah: 0x948d7f, saada: 0x968e7f, bayda: 0x928c80, jawf: 0x9c9384, marib: 0x9d9486,
    shabwa: 0x9c9385, abyan: 0x988f82, lahj: 0x948d80, dhale: 0x908a7d, mahwit: 0x8c867a, raymah: 0x8c867a,
    amran: 0x938c7e, socotra: 0xa09584, mahra: 0x9b9285 };
  const GROUND_NIGHT = { sanaa: 0x4e4a43, taiz: 0x4f4b44, aden: 0x585247, ibb: 0x474438, hodeidah: 0x565046, mukalla: 0x54504a };
  const groundMat = new THREE.MeshStandardMaterial({
    color: night ? (GROUND_NIGHT[CITY_SLUG] || 0x5a5045) : (GROUND_DAY[CITY_SLUG] || 0xa89684),
    roughness: 0.99, metalness: 0.0,
    normalScale: new THREE.Vector2(0.4, 0.4), envMapIntensity: 0.3, side: THREE.DoubleSide,
  });
  // OSM facades take one texture for the whole city: pick the variant that matches the
  // province's own stone. 0/4 mud-brick (Sana'a), 6 grey stone with gypsum bands (Taiz,
  // Ibb), 1/5 whitewashed plaster (Aden, Hodeidah, Mukalla).
  const FACADE_V = { sanaa: 0, taiz: 6, aden: 1, ibb: 6, hodeidah: 1, mukalla: 1,
    dhamar: 6, hajjah: 4, saada: 5, bayda: 4, jawf: 4, marib: 5, shabwa: 4, abyan: 1,
    lahj: 6, dhale: 6, mahwit: 4, raymah: 6, amran: 5, socotra: 1, mahra: 1 };
  const fTex = sanaaFacade(night, FACADE_V[CITY_SLUG] || 0);
  const facadeMat = new THREE.MeshStandardMaterial({
    map: fTex, vertexColors: true, roughness: 0.94, metalness: 0.02,
    emissiveMap: night ? fTex : null,
    emissive: new THREE.Color(night ? 0xffffff : 0x000000),
    emissiveIntensity: night ? 0.6 : 0,
    envMapIntensity: 0.45,
  });
  const roadTex = roadTexture(night);
  const asphaltTex = TEX('asphalt.jpg', 1, 1);
  const roadMat = new THREE.MeshStandardMaterial({ map: asphaltTex, color: night ? 0x4a4f56 : 0xb9bcc0, roughness: 0.92, metalness: 0.04, side: THREE.DoubleSide });   // dark asphalt base: a white colour let the sandy ground show through
  const dirtTex = TEX('dirt.jpg', 3, 3);
  const dirtMat = new THREE.MeshStandardMaterial({ map: dirtTex, color: night ? 0x6a5a48 : 0xd8cdb8, roughness: 1.0, side: THREE.DoubleSide });
  const kerbMat = new THREE.MeshStandardMaterial({ map: kerbStripeTexture(night), color: 0xffffff, roughness: 0.9, side: THREE.DoubleSide });
  const canopyMat = new THREE.MeshStandardMaterial({ color: 0xd8b23a, roughness: 0.7 });
  const pillarMat = new THREE.MeshStandardMaterial({ color: 0xd9d9d9, roughness: 0.6 });
  const pumpMat = new THREE.MeshStandardMaterial({ color: 0xc62f2f, roughness: 0.55 });

  const glassMat = new THREE.MeshStandardMaterial({ color: night ? 0x4a5b68 : 0x7d94a6, metalness: 0.55, roughness: 0.16, envMapIntensity: 1.25 });
  const signMat = new THREE.MeshBasicMaterial({ map: shopSignAtlas(), side: THREE.DoubleSide, toneMapped: false });
  const awningMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });   // unlit: undersides were rendering black
  // ---- European facade: cream plaster, white-framed sash windows, wooden shutters.
  // One canvas texture (6 m x 7 m = two floors) drawn once, so every euro building gets
  // windows and shutters without a single extra triangle.
  const euroMat = (() => {
    const c = document.createElement('canvas'); c.width = 256; c.height = 256;
    const g = c.getContext('2d');
    g.fillStyle = night ? '#8d8676' : '#efe6d2'; g.fillRect(0, 0, 256, 256);
    // plaster grain
    for (let i = 0; i < 2600; i++) {
      const v = 200 + Math.floor(Math.random() * 55);
      g.fillStyle = 'rgba(' + v + ',' + (v - 6) + ',' + (v - 20) + ',0.28)';
      g.fillRect(Math.random() * 256, Math.random() * 256, 2 + Math.random() * 3, 2 + Math.random() * 3);
    }
    // plinth
    g.fillStyle = night ? '#5d5850' : '#cfc5ae'; g.fillRect(0, 236, 256, 20);
    const win = (x, y, w, h) => {
      g.fillStyle = '#f7f5ee'; g.fillRect(x - 4, y - 4, w + 8, h + 8);       // frame
      g.fillStyle = night ? '#1d2730' : '#33454f'; g.fillRect(x, y, w, h);   // glass
      g.fillStyle = '#f7f5ee'; g.fillRect(x + w / 2 - 1.5, y, 3, h);          // mullions
      g.fillRect(x, y + h / 2 - 1.5, w, 3);
      // shutters
      const sw = Math.round(w * 0.42);
      for (const sx of [x - 4 - sw, x + w + 4]) {
        g.fillStyle = night ? '#2f3a30' : '#5d7a5f'; g.fillRect(sx, y - 4, sw, h + 8);
        g.fillStyle = night ? '#243026' : '#4a6350';
        for (let k = 2; k < h + 4; k += 5) g.fillRect(sx + 2, y - 4 + k, sw - 4, 2);
      }
    };
    for (const cy of [46, 140]) for (const cx of [40, 168]) win(cx, cy, 48, 62);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 4;
    if ('colorSpace' in t) t.colorSpace = THREE.SRGBColorSpace;
    return new THREE.MeshStandardMaterial({ map: t, vertexColors: true, roughness: 0.92, metalness: 0.0 });
  })();
  const pavingMat = new THREE.MeshStandardMaterial({
    map: TEX('paving.jpg', 1, 1), color: 0xd9d3c6, roughness: 0.93, metalness: 0.02,
  });
  const res = buildOSMCity(data, {
    night, playRadius: playR, facadeMat, roadMat, dirtMat, kerbMat, groundMat, pavingMat,
    canopyMat, pillarMat, pumpMat, slabMat: kerbMat, seed: 7,
    glassMat, signMat, awningMat, euroMat,
  });
  world.add(res.root);
  // shadows: buildings cast, ground receives, so the city stops looking flat
  res.root.traverse((o) => {
    if (!o.isMesh) return;
    if (o.name === 'osmGround' || o.name === 'osmAsphalt' || o.name === 'osmDirt') { o.receiveShadow = true; return; }
    o.castShadow = true; o.receiveShadow = true;
  });
  osmCity = res;
  window.__shops = (res.boxes || []).filter((b) => b.shop).map((b) => [b.x, b.z]);
  try { buildHouseDoor(); } catch (e) {}
  osmCollide = res.colliders;
  // navigation graph over the real street network (built lazily on first use)
  let navGraph = null;
  window.__navRoute = (ax, az, bx, bz) => {
    try {
      if (!navGraph) navGraph = buildNavGraph(osmCity.roads || []);
      const r = navRoute(navGraph, ax, az, bx, bz);
      if (!r) return { error: 'no-route', nodes: navGraph.nodes.length, edges: navGraph.edges };
      return { dist: Math.round(r.dist), points: r.pts.length, nodes: navGraph.nodes.length, edges: navGraph.edges,
               from: r.from, to: r.to, head: r.pts.slice(0, 4) };
    } catch (e) { return { error: String(e && e.message || e) }; }
  };
  window.__osm = { stats: res.stats, spawn: res.spawn, fuel: res.fuelStations.length };
  window.__fuelStations = res.fuelStations;
  pendingSpawn = res.spawn;

  // real hotel towers (GLB) on their own plots around the centre
  // ---- airfield: a flat, building-free apron so the jet is not parked in a street ----
  const AIR = { x: res.spawn.x + 330, z: res.spawn.z - 300, w: 200, d: 160 };
  window.__airfield = AIR;
  window.__vehLoader = () => pedLoader();
  try {
    const pad = new THREE.Mesh(new THREE.PlaneGeometry(AIR.w, AIR.d),
      new THREE.MeshStandardMaterial({ color: 0x8f9a86, roughness: 0.97, metalness: 0 }));
    pad.rotation.x = -Math.PI / 2;
    pad.position.set(AIR.x, 0.02, AIR.z);
    pad.receiveShadow = true;
    world.add(pad);
    let hidden = 0;
    if (res.buildGroup) {
      res.buildGroup.children.slice().forEach((c) => {
        const cx = c.userData && c.userData.cx, cz = c.userData && c.userData.cz;
        if (cx === undefined || cz === undefined) return;
        if (Math.abs(cx - AIR.x) < AIR.w / 2 + 20 && Math.abs(cz - AIR.z) < AIR.d / 2 + 20) { c.visible = false; hidden++; }
      });
    }
    window.__airfieldCleared = hidden;
  } catch (e) { window.__airErr = String(e); }
  try { initJet(() => pedLoader(), world, { x: AIR.x, z: AIR.z }); } catch (e) { window.__jetErr = String(e); }

  // hotels are 11 MB each: off by default until their plots are verified against the OSM footprints
  if (/[?&]hotels=1/.test(location.search)) {
    try { window.__hotelLoader = () => pedLoader(); window.__vehLoader = () => pedLoader(); window.__world = world; initHotels(() => pedLoader(), { x: res.spawn.x, z: res.spawn.z }, world); } catch (e) { window.__hotelErr = String(e); }
  }
  buildTrafficReal(res.roadPaths);
  // the real vehicle pack streams in after the city is up: 8 traffic models, nothing before
  setTimeout(() => {
    VEH.ensureTrafficNow().then(() => {
      const ids = VEH.TRAFFIC_MODELS;
      let n = 0;
      for (let i = 0; i < traffic.length && n < 8; i += Math.max(1, Math.floor(traffic.length / 8))) {
        const t = traffic[i];
        if (!t || !t.mesh) continue;
        try {
          // TRAFFIC_MODELS now lists real vehicle-def ids; fall back to a model match for older builds
          const wantId = ids[n % ids.length];
          const def = (VEH.VEHICLE_DEFS || []).find((d) => d.id === wantId) || (VEH.VEHICLE_DEFS || []).find((d) => d.model === wantId);
          if (!def) { window.__vehErr = 'no def for ' + wantId; continue; }
          const veh = VEH.createVehicle(def.id, { lod: true });
          veh.group.position.copy(t.mesh.position);
          veh.group.rotation.y = t.mesh.rotation.y;
          t.mesh.visible = false;                 // hide the placeholder body, keep its motion
          world.add(veh.group);
          t.veh = veh;
          n++;
        } catch (e) { window.__vehErr = String(e); }
      }
      window.__vehTraffic = n;
    }).catch((e) => { window.__vehErr = String(e); });
  }, 3000);
  createDriftSpots(res.roadPaths, data, res.spawn);
  return true;
}

function roadNameNear(data, x, z) {
  if (!data || !data.roads) return null;
  let best = null, bd = 1e9;
  for (const r of data.roads) {
    const nm = r[2];
    if (!nm) continue;
    const pts = r[1];
    for (let i = 0; i < pts.length; i += 2) {
      const d = Math.hypot(pts[i][0] * 0.1 - x, pts[i][1] * 0.1 - z);
      if (d < bd) { bd = d; best = nm; }
    }
  }
  return bd < 80 ? best : null;
}

function createDriftSpots(paths, data, spawn) {
  if (driftFX) { driftFX.dispose(); driftFX = null; }
  driftFX = createDriftFX(scene, {
    cheer: cheerSound,
    onReward: (n) => { try { window.__driftReward && window.__driftReward(n); } catch (e) {} toast('+' + n + ' نقطة تفحيط'); },
  });
  const kinds = ['time', 'donut', 'precision'];
  let list = [];
  if (paths && paths.length) {
    list = paths.map((p) => {
      const m = p.pts[Math.floor(p.pts.length / 2)];
      return { x: m[0], z: m[1], d: Math.hypot(m[0] - (spawn ? spawn.x : 0), m[1] - (spawn ? spawn.z : 0)) };
    }).filter((c) => c.d > 140).sort((a, b) => a.d - b.d);
  }
  if (!list.length) {
    const bx = spawn ? spawn.x : 0, bz = spawn ? spawn.z : 0;
    list = [{ x: bx + 160, z: bz - 60, d: 170 }, { x: bx - 220, z: bz + 180, d: 280 }, { x: bx + 40, z: bz + 330, d: 330 }];
  }
  const picks = [0.2, 0.5, 0.8].map((f) => list[Math.min(list.length - 1, Math.floor(f * list.length))]);
  picks.forEach((c, i) => {
    const nm = data ? roadNameNear(data, c.x, c.z) : null;
    const name = nm ? (/^شارع/.test(nm) ? nm : 'شارع ' + nm) : 'ساحة التفحيط ' + (i + 1);
    driftFX.addSpot({ x: c.x, z: c.z, r: 30, name, kind: kinds[i % 3] });
  });
}

// Street traffic is Quaternius only - no Kenney model ever drives past the player.
// Two shells, varied by paint colour and a small scale jitter, keeps the draw call
// count flat while the street stops looking like toy blocks.
const TRAFFIC_MODELS = ['q-car', 'q-suv'];
const TRAFFIC_COLORS = [0xffffff, 0xf2f2ee, 0xffd2cc, 0xd8e4ff, 0xd6efd8, 0xfff0c2, 0xe6e0d4,
  0xffc9b0, 0xc9e8ea, 0xefe3f2, 0xf6dfa8, 0xdcdcdc];

let trafficBlobs = null;
function makeTrafficBlobs(n) {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 2, 32, 32, 31);
  grd.addColorStop(0, 'rgba(0,0,0,0.55)'); grd.addColorStop(0.7, 'rgba(0,0,0,0.25)'); grd.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  const geo = new THREE.PlaneGeometry(2.4, 5.2);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, opacity: 0.85 });
  const im = new THREE.InstancedMesh(geo, mat, n);
  im.frustumCulled = false; im.renderOrder = 1;
  world.add(im);
  return im;
}

function buildTrafficReal(paths) {
  if (!paths || !paths.length) return;
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const n = Math.min(42, paths.length * 3);
  const cache = new Map();
  trafficBlobs = makeTrafficBlobs(n);
  for (let i = 0; i < n; i++) {
    const path = paths[i % paths.length];
    const modelName = TRAFFIC_MODELS[(i * 3 + (i >> 2)) % TRAFFIC_MODELS.length];
    const cum = pathCum(path.pts);
    const lane = (i % 2 === 0 ? 1 : -1) * Math.min(3.4, path.w * 0.26);
    const holder = new THREE.Group();
    world.add(holder);
    const car = {
      mesh: holder, path: path.pts, cum, d: Math.random() * cum[cum.length - 1],
      dir: i % 2 === 0 ? 1 : -1, speed: 6 + (i % 4) * 2.2, lane,
    };
    car.sample = { x: 0, z: 0, dx: 0, dz: 0 };
    car.blobIndex = i;
    traffic.push(car);
    const tint = TRAFFIC_COLORS[i % TRAFFIC_COLORS.length];
    const apply = (gltf) => {
      const src = gltf.scene;
      src.updateWorldMatrix(true, true);
      const geos = [];
      let map = null;
      src.traverse((m) => {
        if (!m.isMesh) return;
        if (!map && m.material && m.material.map) map = m.material.map;
        const g = m.geometry.clone();
        g.applyMatrix4(m.matrixWorld);
        geos.push(g);
      });
      if (!geos.length) return;
      let merged;
      try { merged = mergeGeometries(geos, false); } catch (e) { merged = geos[0]; }
      geos.forEach((g) => { if (g !== merged) g.dispose(); });
      merged.computeBoundingBox();
      const bb = merged.boundingBox;
      const size = new THREE.Vector3(); bb.getSize(size);
      const len = Math.max(size.x, size.z);
      const targetLen = CAR_LEN[modelName] || 4.6;
      const sc = targetLen / Math.max(0.01, len);
      const mesh = new THREE.Mesh(merged, new THREE.MeshStandardMaterial({
        map, color: tint, metalness: 0.35, roughness: 0.45, envMapIntensity: 0.8,
      }));
      mesh.scale.setScalar(sc);
      mesh.position.y = -bb.min.y * sc;
      mesh.rotation.y = size.x > size.z ? Math.PI / 2 : 0;
      mesh.castShadow = false; mesh.receiveShadow = false;
      holder.add(mesh);
    };
    if (cache.has(modelName)) apply(cache.get(modelName));
    else loader.load('assets/cars/' + modelName + '.glb', (g) => { cache.set(modelName, g); apply(g); });
  }
}

/* ---- street crowd: manifest-driven, streamed by distance -------------------------------
 * 30 skinned figures at ~1.9 MB each is 57 MB, which a phone cannot take in one go. The crowd
 * therefore loads in waves: the nearest figures first, the rest only when the player comes within
 * 160 m of where they belong. Far figures also stop animating every frame. */
const pendingPeds = [];
let pedStreamT = 0;
const PED_NEAR = 160;        // metres: spawn a pending figure when the player gets this close
const PED_FAR = 150;         // metres: past this a figure stops updating every frame
const PED_CULL = 260;        // metres: past this the mesh is hidden

function pedDesc(i, list, paths, sp) {
  let k = Math.floor(Math.random() * list.length);
  if (k === i % list.length) k = (k + 1) % list.length;
  const meta = list[k];
  const path = paths[i % paths.length];
  const cum = pathCum(path.pts);
  let base = 0, bd = 1e9;
  for (let j = 0; j < path.pts.length; j++) {
    const dd = Math.hypot(path.pts[j][0] - sp.x, path.pts[j][1] - sp.z);
    if (dd < bd) { bd = dd; base = cum[j] || 0; }
  }
  const span = Math.max(0, (cum[cum.length - 1] || 0) - 60);
  const startD = Math.min(span, Math.max(0, base - 26 + Math.random() * 52));
  const s2 = pathAt(path.pts, cum, startD, { x: 0, z: 0, dx: 0, dz: 0 });
  return {
    meta, path: path.pts, cum, startD, standing: i % 4 === 3,
    lane: (i % 2 ? 1 : -1) * (path.w / 2 + 1.45),   // centre of the 2.5 m footway behind the kerb
    dir: Math.random() < 0.5 ? 1 : -1,
    speed: 0.8 + Math.random() * 0.6,
    x: s2.x, z: s2.z,
  };
}

function spawnOnePed(desc) {
  const meta = desc.meta;
  charInstance(meta.id, { height: (meta.height_m || 1.7) * (0.98 + Math.random() * 0.04) }, (o, mixer, actions) => {
    if (!o) return;
    const walkClip = meta.walk_clip || 'Walking';
    const walk = (actions && (actions[walkClip] || actions['Walking'] || actions['walk'])) || null;
    const idle = (actions && (actions[meta.default_clip || 'Idle_2_fbx'] || actions['Idle_2_fbx'] || actions['Idle'])) || null;
    const ped = {
      obj: o, path: desc.standing ? null : desc.path, cum: desc.cum, d: desc.startD,
      dir: desc.dir, lane: desc.lane, speed: desc.standing ? 0 : desc.speed,
      mixer, gun: null, sample: { x: 0, z: 0, dx: 0, dz: 0 },
      id: meta.id, standing: desc.standing, walk, idle,
    };
    if (walk) walk.timeScale = Math.max(0.55, ped.speed / 1.38);
    if (desc.standing) {
      o.position.set(desc.x + (-1) * desc.lane, 0, desc.z);
      o.rotation.y = Math.random() * Math.PI * 2;
      if (walk) walk.setEffectiveWeight(0);
      if (idle) idle.play();
    } else {
      // place the figure on its path now, otherwise it sits at the world origin until the first update
      const s0 = pathAt(desc.path, desc.cum, desc.startD, { x: 0, z: 0, dx: 0, dz: 0 });
      o.position.set(s0.x + (-s0.dz) * desc.lane, 0, s0.z + s0.dx * desc.lane);
      o.rotation.y = Math.atan2(s0.dx * desc.dir, s0.dz * desc.dir);
    }
    world.add(o);
    peds.push(ped);
    window.__pedPack = (window.__pedPack || 0) + 1;
    if (!walk) window.__pedClipMiss = (window.__pedClipMiss || 0) + 1;
  });
}

function spawnPedsReal(n) {
  if (!osmCity || !osmCity.roadPaths.length) { spawnPeds(n); return; }
  const list = charPeds();
  if (!list.length) { spawnPeds(n); return; }
  const sp = osmCity.spawn || { x: 0, z: 0 };
  const dist0 = (p) => (p && p.pts && p.pts[0] ? Math.hypot(p.pts[0][0] - sp.x, p.pts[0][1] - sp.z) : 1e9);
  const paths = osmCity.roadPaths.filter((p) => p && p.pts && p.pts.length > 1)
    .sort((a, b) => dist0(a) - dist0(b)).slice(0, 10);
  const descs = [];
  for (let i = 0; i < n; i++) descs.push(pedDesc(i, list, paths, sp));
  const first = Math.min(descs.length, 6);             // wave one: six nearest (~4.5 MB), the rest streams in
  for (let i = 0; i < first; i++) setTimeout(() => spawnOnePed(descs[i]), i * 260);
  for (let i = first; i < descs.length; i++) pendingPeds.push(descs[i]);   // the rest streams in
  window.__pedPending = pendingPeds.length;
}

/* load pending figures as the player approaches them, two at a time */
function streamPeds(dt) {
  if (!pendingPeds.length || !walkerObj) return;
  pedStreamT -= dt;
  if (pedStreamT > 0) return;
  pedStreamT = 0.5;
  const px = walkerObj.position.x, pz = walkerObj.position.z;
  let budget = 2;
  for (let i = pendingPeds.length - 1; i >= 0 && budget > 0; i--) {
    const d = pendingPeds[i];
    if (Math.hypot(d.x - px, d.z - pz) > PED_NEAR) continue;
    pendingPeds.splice(i, 1);
    spawnOnePed(d);
    budget--;
  }
  window.__pedPending = pendingPeds.length;
}

function buildCoast(level) {
  worldBounds = 900;
  cityLimit = 1e6;
  const night = !!level.night;

  const sandGeo = new THREE.PlaneGeometry(3000, 3000);
  sandGeo.setAttribute('uv1', sandGeo.attributes.uv);
  const sandMat = new THREE.MeshStandardMaterial({
    map: loadTex('tex-opt/sand_color.jpg', { srgb: true, repeat: [220, 220] }),
    normalMap: loadTex('tex-opt/sand_normal.jpg', { repeat: [220, 220] }),
    roughnessMap: loadTex('tex-opt/sand_rough.jpg', { repeat: [220, 220] }),
    color: 0xcdb492, roughness: 1.0, metalness: 0.0,
    normalScale: new THREE.Vector2(0.5, 0.5), envMapIntensity: 0.8,
  });
  const sand = new THREE.Mesh(sandGeo, sandMat);
  sand.rotation.x = -Math.PI / 2;
  sand.receiveShadow = true;
  world.add(sand);

  const apronGeo = new THREE.PlaneGeometry(23, 2400);
  apronGeo.setAttribute('uv1', apronGeo.attributes.uv);
  const apron = new THREE.Mesh(apronGeo, new THREE.MeshStandardMaterial({
    map: loadTex('tex-opt/asphalt_color.jpg', { srgb: true, repeat: [8, 420] }),
    normalMap: loadTex('tex-opt/asphalt_normal.jpg', { repeat: [8, 420] }),
    roughnessMap: loadTex('tex-opt/asphalt_rough.jpg', { repeat: [8, 420] }),
    color: 0x9d9484, roughness: 0.97, metalness: 0.0,
    normalScale: new THREE.Vector2(0.6, 0.6), envMapIntensity: 0.7,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
  }));
  apron.rotation.x = -Math.PI / 2;
  apron.position.y = 0.002;
  apron.receiveShadow = true;
  world.add(apron);

  const ROAD_W = 13.4;
  const roadGeo = new THREE.PlaneGeometry(ROAD_W, 2400);
  roadGeo.setAttribute('uv1', roadGeo.attributes.uv);
  const road = new THREE.Mesh(roadGeo, new THREE.MeshStandardMaterial({
    map: loadTex('tex-opt/road_color.jpg', { srgb: true, repeat: [2, 320] }),
    normalMap: loadTex('tex-opt/road_normal.jpg', { repeat: [2, 320] }),
    roughnessMap: loadTex('tex-opt/road_rough.jpg', { repeat: [2, 320] }),
    color: 0xa39d92, roughness: 0.9, metalness: 0.0,
    normalScale: new THREE.Vector2(0.45, 0.45), envMapIntensity: 0.75,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  }));
  road.rotation.x = -Math.PI / 2;
  road.position.y = 0.004;
  road.receiveShadow = true;
  world.add(road);

  const paint = new THREE.MeshStandardMaterial({ color: 0xb3ac9b, roughness: 0.72, metalness: 0.0, envMapIntensity: 0.6 });
  for (const x of [-ROAD_W / 2 + 0.55, ROAD_W / 2 - 0.55]) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 2400), paint);
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, 0.008, 0);
    world.add(m);
  }
  const dashGeo = new THREE.PlaneGeometry(0.15, 5.2);
  dashGeo.rotateX(-Math.PI / 2);
  const nDash = 220;
  const dashInst = new THREE.InstancedMesh(dashGeo, paint, nDash);
  const m4 = new THREE.Matrix4(), q0 = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1);
  for (let i = 0; i < nDash; i++) {
    m4.compose(new THREE.Vector3(0, 0.009, -1200 + 11 + i * 11), q0, one);
    dashInst.setMatrixAt(i, m4);
  }
  world.add(dashInst);

  const postGeo = new THREE.BoxGeometry(0.09, 0.8, 0.09);
  const postMat = new THREE.MeshStandardMaterial({ color: 0xa8a094, roughness: 0.8 });
  const posts = new THREE.InstancedMesh(postGeo, postMat, 160);
  let pi = 0;
  for (let i = 0; i < 80; i++) {
    const z = -1200 + 20 + i * 30;
    for (const x of [-ROAD_W / 2 - 4.6, ROAD_W / 2 + 4.6]) {
      m4.compose(new THREE.Vector3(x, 0.4, z), q0, one);
      posts.setMatrixAt(pi++, m4);
    }
  }
  world.add(posts);

  // distant ridge
  const R = 900, SEG = 120;
  const rGeo = new THREE.CylinderGeometry(R, R, 1, SEG, 1, true);
  const pos = rGeo.attributes.position;
  const h1 = (a) => Math.sin(a * 3.1) * 0.5 + Math.sin(a * 7.7 + 1.3) * 0.3 + Math.sin(a * 13.3 + 2.1) * 0.2;
  const h2 = (a) => Math.sin(a * 2.2 + 0.7) * 0.6 + Math.sin(a * 5.9 + 2.4) * 0.4;
  for (let i = 0; i < pos.count; i++) {
    const a = Math.atan2(pos.getZ(i), pos.getX(i));
    if (pos.getY(i) > 0) {
      const amp = 40 + 34 * h2(a);
      pos.setY(i, amp + amp * 0.55 * h1(a));
    } else pos.setY(i, -3);
  }
  rGeo.computeVertexNormals();
  world.add(new THREE.Mesh(rGeo, new THREE.MeshBasicMaterial({ color: 0x8b7a6b, side: THREE.BackSide, fog: true })));
}

/* ---------------- objective setup ---------------- */
function cityCoinPositions(n) {
  const out = [];
  let guard = 0;
  while (out.length < n && guard++ < 500) {
    const alongZ = Math.random() < 0.5;
    const s = STREETS[Math.floor(Math.random() * STREETS.length)];
    const t = -150 + Math.random() * 300;
    const lane = (Math.random() < 0.5 ? -1 : 1) * 4;
    out.push(alongZ ? new THREE.Vector3(s + lane, 1.2, t) : new THREE.Vector3(t, 1.2, s + lane));
  }
  return out;
}

function coastCheckpoints() {
  return [
    new THREE.Vector3(0, 0, -260),
    new THREE.Vector3(0, 0, -620),
    new THREE.Vector3(0, 0, -980),
  ];
}

function updateObjectiveHud() {
  const o = currentLevel.objective;
  if (o.type === 'collect') {
    setObjectiveText('القطع: ' + state.progress + '/' + o.target + (state.timeLimit ? '  •  ' + Math.ceil(state.timeLeft) + 'ث' : ''));
  } else {
    setObjectiveText('النقاط: ' + state.progress + '/' + o.target + '  •  ' + Math.ceil(state.timeLeft) + 'ث');
  }
}

async function applyLevel(index) {
  const lvl = LEVELS[index];
  currentLevel = lvl;
  state.levelIndex = index;
  if (pendingMission !== null) {
    currentMission = pendingMission;
    const mm = MISSIONS[pendingMission];
    if (mm) currentLevel = Object.assign({}, lvl, { objective: { type: mm.objective.type, target: mm.objective.target, limit: mm.objective.limit } });
    pendingMission = null;
  } else {
    currentMission = Math.max(0, Math.min(MISSIONS.length - 1, index));
  }
  disposeWorld();

  const [sky, env] = await Promise.all([loadHDR(lvl.sky), loadHDR(lvl.env)]);
  if (sky) {
    scene.background = sky;
    scene.backgroundIntensity = lvl.bgI;
    scene.backgroundBlurriness = 0.05;
  }
  if (env) {
    scene.environment = env;
    scene.environmentIntensity = lvl.envI;
  }
  renderer.toneMappingExposure = lvl.exposure;
  scene.fog = new THREE.Fog(lvl.fog[0], lvl.fog[1], lvl.fog[2]);
  if (!lvl.night) {
    scene.background = new THREE.Color(0x9dc4e8);
    if ('backgroundIntensity' in scene) scene.backgroundIntensity = 1;
    scene.fog = new THREE.Fog(0xa9cbe9, 55, 265);   // starts where the eye stops caring, ends just before the far plane
    if (sky) {
      try {
        sky.mapping = THREE.EquirectangularReflectionMapping;
        const dome = new THREE.Mesh(new THREE.SphereGeometry(260, 32, 16),
          new THREE.MeshBasicMaterial({ map: sky, side: THREE.BackSide, depthWrite: false, toneMapped: false }));
        dome.name = 'skyDome';
        dome.frustumCulled = false;
        world.add(dome);
      } catch (e) {}
    }
  }
  sun.color.setHex(lvl.sunColor);
  sun.intensity = lvl.sunI;
  sun.position.set(lvl.sunPos[0] * 1.6, lvl.sunPos[1] * 0.55, lvl.sunPos[2] * 1.2);
  fill.intensity = lvl.night ? 0.12 : 0.4;
  window.__isNight = !!lvl.night;
  lightsOn = null;
  if ($('btnLights')) $('btnLights').classList.toggle('on', !!lvl.night);
  if (headlightL) {
    const on = lightsOn === null ? lvl.night : lightsOn;
    headlightL.intensity = on ? (lvl.night ? 140 : 55) : 0;
    headlightR.intensity = on ? (lvl.night ? 140 : 55) : 0;
  }

  if (lvl.city) {
    const real = await buildCityReal(lvl);
    if (real) {
      const pm = /[?&]peds=(\d+)/.exec(location.search);
      if (!/[?&]nopeds/.test(location.search)) spawnPedsReal(pm ? Math.max(1, Math.min(40, +pm[1])) : 30);
    }
    else { buildCity(lvl); spawnPeds(14); if (YEMEN_CITY) spawnSouqPeds(); }
  } else buildCoast(lvl);

  const o = lvl.objective;
  state.progress = 0;
  state.timeLimit = o.limit || 0;
  state.timeLeft = o.limit || 0;
  if (o.type === 'collect') createCoins(cityCoinPositions(o.target));
  else createCheckpoints(coastCheckpoints());

  $('limit').querySelector('span').textContent = String(lvl.speedLimit || 60);
  try {
    spawnWalker();
    if (walkerObj) {
      walkerObj.visible = state.mode === 'walk';
      walkerObj.position.copy(state.startPos);
      walkerObj.position.y = 0;
      walkerHeading = state.startHeading;
      walkerObj.rotation.y = walkerHeading;
    }
  } catch (e) {}
  if (pendingSpawn) {
    state.startPos.set(pendingSpawn.x, 0, pendingSpawn.z);
    state.startHeading = pendingSpawn.heading;
    pendingSpawn = null;
  } else {
    state.startPos.set(0, 0, lvl.city ? 120 : 0);
    state.startHeading = 0;
  }
  resetCar();
  updateObjectiveHud();
}

/* ---------------- input ---------------- */
const input = { left: false, right: false, brake: false, hand: false, gas: false, steerDirect: null };

function bindHold(node, on, off) {
  const down = (e) => { e.preventDefault(); node.classList.add('on'); on(); };
  const up = (e) => { if (e) e.preventDefault(); node.classList.remove('on'); off(); };
  node.addEventListener('pointerdown', down);
  node.addEventListener('pointerup', up);
  node.addEventListener('pointercancel', up);
  node.addEventListener('pointerleave', up);
}
bindHold($('btnLeft'), () => input.left = true, () => input.left = false);
if ($('pedalGas')) bindHold($('pedalGas'), () => input.gas = true, () => input.gas = false);
if ($('pedalBrake')) bindHold($('pedalBrake'), () => input.brake = true, () => input.brake = false);
bindHold($('btnRight'), () => input.right = true, () => input.right = false);
bindHold($('btnHand'),
  () => { input.hand = true; $('btnHand').classList.add('danger'); },
  () => { input.hand = false; $('btnHand').classList.remove('danger'); });
$('btnCam').addEventListener('click', () => {
  if (!hasCockpit(save.car)) { state.cam = 'chase'; syncCamUI(); toast('هذي المركبة بدون كاميرا داخلية'); return; }
  state.cam = state.cam === 'chase' ? 'cockpit' : 'chase';
  syncCamUI();
  toast(state.cam === 'chase' ? 'كاميرا خارجية' : 'كاميرا من الداخل');
});
$('btnStop').addEventListener('click', () => openSettings());
$('btnPhone').addEventListener('click', () => openSettings());

let wiperOn = false;
$('btnWiper').addEventListener('click', () => {
  wiperOn = !wiperOn;
  $('btnWiper').classList.toggle('on', wiperOn);
  $('wiperfx').classList.toggle('on', wiperOn);
  const fx = $('wiperfx');
  if (wiperOn && !fx.firstChild) {
    const b = document.createElement('div');
    b.className = 'blade';
    fx.appendChild(b);
  }
  toast(wiperOn ? 'الماسح شغال' : 'الماسح طافي');
});

let beltOn = false;
let engineOn = true;          // ignition; the red key in the centre toggles it while stopped
let lightsOn = null;          // null = follow the level (on at night)
let driveDir = 1;             // 1 = D forward, -1 = R reverse
$('btnBelt').addEventListener('click', () => {
  beltOn = !beltOn;
  $('btnBelt').classList.toggle('on', beltOn);
  $('btnBelt').classList.remove('warn');
  toast(beltOn ? 'الحزام مربوط' : 'الحزام مفتوح');
});

if ($('btnEngine')) $('btnEngine').addEventListener('click', () => {
  engineOn = !engineOn;
  $('btnEngine').classList.toggle('on', engineOn);
  toast(engineOn ? 'المحرك شغال' : 'المحرك طافي');
  if (!engineOn) { input.gas = false; }
});
if ($('btnLights')) $('btnLights').addEventListener('click', () => {
  lightsOn = !(lightsOn === null ? !!window.__isNight : lightsOn);
  $('btnLights').classList.toggle('on', !!lightsOn);
  toast(lightsOn ? 'الأنوار شغالة' : 'الأنوار طافية');
});
if ($('btnStar')) $('btnStar').addEventListener('click', () => {
  try {
    const marks = JSON.parse(localStorage.getItem('saba.marks') || '[]');
    marks.push({ city: CITY_SLUG, x: +state.pos.x.toFixed(1), z: +state.pos.z.toFixed(1), at: Date.now() });
    localStorage.setItem('saba.marks', JSON.stringify(marks.slice(-40)));
  } catch (e) {}
  toast('انحفظ الموقع');
  $('btnStar').classList.add('on');
  setTimeout(() => $('btnStar').classList.remove('on'), 700);
});
if ($('gear')) $('gear').textContent = 'D';
function setDriveDir(d) {
  driveDir = d;
  if ($('btnGearD')) $('btnGearD').classList.toggle('on', d > 0);
  if ($('btnGearR')) $('btnGearR').classList.toggle('on', d < 0);
  if ($('gear')) $('gear').textContent = d > 0 ? 'D' : 'R';
  toast(d > 0 ? 'تقدّم' : 'رجوع');
}
if ($('btnGearD')) $('btnGearD').addEventListener('click', () => { if (Math.abs(state.speed) < 1.2) setDriveDir(1); else toast('خفّف السرعة أول'); });
if ($('btnGearR')) $('btnGearR').addEventListener('click', () => { if (Math.abs(state.speed) < 1.2) setDriveDir(-1); else toast('خفّف السرعة أول'); });

$('btnMap').addEventListener('click', () => {
  const m = $('minimap');
  m.classList.toggle('hidden');
  $('btnMap').classList.toggle('on', !m.classList.contains('hidden'));
  if (!m.classList.contains('hidden')) drawMap();
});

// steering wheel: drag to turn
const wheelNode = $('wheel');
let wheelDrag = null;
function wheelAngle(e) {
  const r = wheelNode.getBoundingClientRect();
  return Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2));
}
wheelNode.addEventListener('pointerdown', (e) => {
  wheelDrag = { a0: wheelAngle(e), base: state.steer };
  try { wheelNode.setPointerCapture(e.pointerId); } catch (err) {}
  e.preventDefault();
});
wheelNode.addEventListener('pointermove', (e) => {
  if (!wheelDrag) return;
  let d = wheelAngle(e) - wheelDrag.a0;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  const st = Math.max(-1, Math.min(1, wheelDrag.base + d * 1.25));
  input.steerDirect = st;
  e.preventDefault();
});
const endWheel = () => { wheelDrag = null; input.steerDirect = null; };
wheelNode.addEventListener('pointerup', endWheel);
wheelNode.addEventListener('pointercancel', endWheel);

let swipe = null;
canvas.addEventListener('pointerdown', (e) => { swipe = e.clientX; initAudio(); });
canvas.addEventListener('pointermove', (e) => {
  if (swipe === null) return;
  const dx = e.clientX - swipe;
  if (Math.abs(dx) > 8) { input.right = dx > 0; input.left = dx < 0; }
});
canvas.addEventListener('pointerup', () => { swipe = null; input.left = input.right = false; });

window.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowLeft' || e.key === 'a') input.left = true;
  if (e.key === 'ArrowRight' || e.key === 'd') input.right = true;
  if (e.key === 'ArrowDown' || e.key === ' ' || e.key === 's') input.brake = true;
  if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') input.gas = true;
  if (e.key === 'c') state.cam = state.cam === 'chase' ? 'cockpit' : 'chase';
});
window.addEventListener('keyup', (e) => {
  if (e.key === 'ArrowLeft' || e.key === 'a') input.left = false;
  if (e.key === 'ArrowRight' || e.key === 'd') input.right = false;
  if (e.key === 'ArrowDown' || e.key === ' ' || e.key === 's') input.brake = false;
  if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') input.gas = false;
});

/* ---------------- audio (all synthesized) ---------------- */
let actx = null, engOsc = null, engOsc2 = null, engGain = null, engFilt = null;
let noiseBuf = null, squealSrc = null, squealGain = null, squealFilt = null;
let lastSteerSign = 0, lastTick = 0;

function makeNoise(ctx) {
  const b = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 1.2), ctx.sampleRate);
  const d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return b;
}


/* ---------------- Yemeni street voices: one dialect per governorate ---------------- */
const DIALECT_BY_CITY = {
  sanaa: 'sanaani', amran: 'sanaani', dhamar: 'sanaani', saada: 'sanaani', marib: 'sanaani', jawf: 'sanaani', raymah: 'sanaani',
  taiz: 'taizi',
  ibb: 'ibbi',
  hodeidah: 'tihami', hajjah: 'tihami', mahwit: 'tihami',
  aden: 'adeni', lahij: 'adeni', abyan: 'adeni', dale: 'adeni', bayda: 'adeni', shabwah: 'adeni',
  mukalla: 'hadhrami', mahra: 'hadhrami', socotra: 'hadhrami',
};
let voiceDialect = DIALECT_BY_CITY[CITY_SLUG] || 'sanaani';
let voiceListener = null, voiceReady = false;
const voiceBuffers = {};
const voiceEmitters = [];
let voiceNextAt = 0, voiceCooldown = 0;
const voiceRecent = [];      // the last five clips played, so a line never repeats straight away
const voiceLastAt = {};      // clip -> seconds when it last played
const VOICE_CONTEXTS = ['greet'];
// Ali's own recordings: the real street voice. Each clip is filed under what it says.
const VOICE_SETS = {
  greet: ['uv-01', 'uv-02'],                                    // سلام عليكم / وعليكم السلام
  market: ['uv-03', 'uv-04', 'uv-05', 'uv-06', 'uv-10', 'uv-11'], // السوق، تعال، بكم، نزّل، شاي، قات
  warn: ['uv-08'],                                              // انتبه على نفسك
  bye: ['uv-09', 'uv-19'],                                      // بكرة / مع السلامة
  thanks: ['uv-07', 'uv-17'],                                   // الله يعطيك العافية / يرحم والديك
};
const VOICE_GENERIC = ['salam', 'vendor', 'market', 'price', 'thanks', 'warn', 'tea', 'later'];
// 34 crowd voices: 12 women (f), 11 men and elders (m), 11 children (c). A pedestrian keeps one
// category for life, so a body never swaps from a child's voice to an old man's.
const VOICE_CROWD = ['f01','f02','f03','f04','f05','f06','f07','f08','f09','f10','f11','f12',
  'm01-oldman','m02-man40','m03-man50','m04-young','m05-young','m06-young','m07-young','m08-young',
  'm09-young','m10-young','m11-young',
  'c01-boy','c02-girl','c03-boy','c04-girl','c05-boy','c06-girl','c07-boy','c08-girl','c09-boy','c10-girl','c11-girl'];

// One clip, tried against a list of paths in order: the user's own recordings win over the generated ones.
function loadOneVoice(key, urls, done) {
  const L = new THREE.AudioLoader();
  let i = 0;
  const next = () => {
    if (i >= urls.length) { done(); return; }
    L.load(urls[i++], (buf) => { voiceBuffers[key] = buf; done(); }, undefined, next);
  };
  next();
}
function loadDialectVoices() {
  if (!voiceListener) return;
  let left = VOICE_CONTEXTS.length + VOICE_GENERIC.length;
  const done = () => { if (--left <= 0) voiceReady = true; };
  for (const ctx of VOICE_CONTEXTS) {
    loadOneVoice(voiceDialect + ':' + ctx, [
      'voices/user/npc-' + voiceDialect + '-' + ctx + '.mp3',
      'assets/voice/dial/npc-dial-' + voiceDialect + '-' + ctx + '.mp3',
    ], done);
  }
  for (const n of VOICE_GENERIC) loadOneVoice('gen:' + n, ['assets/voice/npc-' + n + '.mp3'], done);
  for (const n of VOICE_CROWD) { left++; loadOneVoice('crowd:' + n, ['assets/voices/npc/npc-' + n + '.mp3'], done); }
  for (const ctx of Object.keys(VOICE_SETS)) {
    for (const f of VOICE_SETS[ctx]) {
      left++;
      loadOneVoice('user:' + ctx + ':' + f, ['voices/user/' + f + '.mp3'], done);
    }
  }
}
window.__setDialect = (k) => { voiceDialect = k; voiceReady = false; loadDialectVoices(); return k; };
window.__voiceState = () => ({ dialect: voiceDialect, ready: voiceReady, clips: Object.keys(voiceBuffers), recent: voiceRecent.slice() });
function initStreetVoice() {
  if (voiceListener || typeof THREE.AudioListener === 'undefined') return;
  try {
    voiceListener = new THREE.AudioListener();
    camera.add(voiceListener);
    loadDialectVoices();
  } catch (e) {}
}
// NPC speech is removed by the owner's instruction: pedestrians never carry or play a voice.
// Weapon sounds are unaffected.
const NPC_VOICES = false;
function attachVoiceToPed(ped) {
  if (!NPC_VOICES) return;
  if (!voiceListener || !ped || !ped.obj) return;
  if (!ped.voiceCat) { const r = Math.random(); ped.voiceCat = r < 0.34 ? 'f' : (r < 0.78 ? 'm' : 'c'); }
  try {
    const a = new THREE.PositionalAudio(voiceListener);
    a.setRefDistance(4); a.setMaxDistance(17); a.setRolloffFactor(1.6); a.setVolume(0.9);
    ped.obj.add(a);
    voiceEmitters.push({ audio: a, ped });
  } catch (e) {}
}
function pickVoiceKey(now, cat) {
  const crowd = Object.keys(voiceBuffers).filter((k) => k.indexOf('crowd:' + (cat || '')) === 0);
  const human = Object.keys(voiceBuffers).filter((k) => k.indexOf('user:') === 0);
  if (crowd.length) { const k2 = pickFrom(crowd, now); if (k2) return k2; }
  const local = Object.keys(voiceBuffers).filter((k) => k.indexOf(voiceDialect + ':') === 0);
  const pool = human.length ? human : (local.length ? local : Object.keys(voiceBuffers));
  if (!pool.length) return null;
  return pickFrom(pool, now);
}
function pickFrom(pool, now) {
  if (!pool || !pool.length) return null;
  const fresh = pool.filter((k) => !(voiceRecent.indexOf(k) >= 0 && now - (voiceLastAt[k] || 0) < 60));
  const use = fresh.length ? fresh : pool;
  const k = use[Math.floor(Math.random() * use.length)];
  voiceRecent.push(k); if (voiceRecent.length > 5) voiceRecent.shift();
  voiceLastAt[k] = now;
  return k;
}
function updateStreetVoice(now, px, pz) {
  // A passer-by only speaks when the player walks up close. No chatter while they walk:
  // the street used to talk over itself and sounded like a crowd of madmen.
  if (!voiceReady || !voiceEmitters.length) return;
  if (voiceCooldown > 0) return;
  let pick = null, best = 4.0;
  for (const e of voiceEmitters) {
    const o = e.ped.obj;
    if (!o || !o.parent || e.audio.isPlaying) continue;
    if (now < (e.nextAt || 0)) continue;
    const d = Math.hypot(o.position.x - px, o.position.z - pz);
    if (d > 12) continue;
    if (d < best) { best = d; pick = e; }
  }
  if (!pick) return;
  const k = pickVoiceKey(now, pick.ped && pick.ped.voiceCat);
  if (!k) return;
  try {
    pick.audio.setBuffer(voiceBuffers[k]);
    pick.audio.setPlaybackRate(0.94 + Math.random() * 0.12);
    pick.audio.play();
    try { if (pick.audio.source && pick.audio.source.detune) pick.audio.source.detune.value = Math.random() * 160 - 80; } catch (e) {}
  } catch (e) {}
  pick.nextAt = now + 20 + Math.random() * 10;
  voiceCooldown = 3;
}

function initAudio() {
  initStreetVoice();
  if (actx) { if (actx.state === 'suspended') actx.resume(); return; }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  actx = new AC();
  noiseBuf = makeNoise(actx);

  engOsc = actx.createOscillator(); engOsc.type = 'sawtooth';
  engOsc2 = actx.createOscillator(); engOsc2.type = 'square';
  engFilt = actx.createBiquadFilter(); engFilt.type = 'lowpass'; engFilt.frequency.value = 800; engFilt.Q.value = 5;
  engGain = actx.createGain(); engGain.gain.value = 0.0001;
  engOsc.connect(engFilt); engOsc2.connect(engFilt);
  engFilt.connect(engGain); engGain.connect(actx.destination);
  engOsc.start(); engOsc2.start();

  squealSrc = actx.createBufferSource(); squealSrc.buffer = noiseBuf; squealSrc.loop = true;
  squealFilt = actx.createBiquadFilter(); squealFilt.type = 'bandpass'; squealFilt.frequency.value = 1500; squealFilt.Q.value = 7;
  squealGain = actx.createGain(); squealGain.gain.value = 0.0001;
  squealSrc.connect(squealFilt); squealFilt.connect(squealGain); squealGain.connect(actx.destination);
  squealSrc.start();
}

function updateAudio() {
  if (!actx || !engOsc) return;
  const now = actx.currentTime;
  const vol = soundOn ? 1 : 0.0001;
  const sp = Math.abs(state.speed);
  const kmh = sp * 3.6;
  const rpm = gearBox.rpm;
  const inGear = Math.min(1, Math.max(0, (rpm - 800) / 6200));
  const f = 40 + inGear * 118 + gearBox.gear * 4;
  engOsc.frequency.setTargetAtTime(f, now, 0.05);
  engOsc2.frequency.setTargetAtTime(f * 0.5, now, 0.05);
  engFilt.frequency.setTargetAtTime(500 + inGear * 900, now, 0.08);
  engGain.gain.setTargetAtTime((0.012 + Math.min(sp, 55) / 55 * 0.05) * vol, now, 0.1);

  const slip = carP ? carP.drift : 0;
  squealGain.gain.setTargetAtTime(Math.min(0.115, slip * 0.13) * vol, now, 0.06);
  squealFilt.frequency.setTargetAtTime(1020 + slip * 1250, now, 0.10);
  if (carP && carP.wheelSpin > 0.05 && soundOn) {
    engGain.gain.setTargetAtTime((0.012 + Math.min(sp, 55) / 55 * 0.05 + carP.wheelSpin * 0.018) * vol, now, 0.1);
  }

  const sgn = Math.sign(state.steer);
  if (sgn !== lastSteerSign && Math.abs(state.steer) > 0.12 && now - lastTick > 0.18) {
    lastSteerSign = sgn; lastTick = now; steerTick();
  }
}

function noiseHit(type, freq, gainPeak, dur) {
  if (!actx || !soundOn) return;
  const src = actx.createBufferSource(); src.buffer = noiseBuf;
  const f = actx.createBiquadFilter(); f.type = type; f.frequency.value = freq;
  const g = actx.createGain();
  g.gain.setValueAtTime(gainPeak, actx.currentTime);
  g.gain.exponentialRampToValueAtTime(0.0001, actx.currentTime + dur);
  src.connect(f); f.connect(g); g.connect(actx.destination);
  src.start(); src.stop(actx.currentTime + dur + 0.02);
}

function steerTick() { noiseHit('highpass', 2700, 0.045, 0.05); }
let shiftUntil = 0;
window.__shift = (ms) => { shiftUntil = performance.now() + (ms || 700); shiftSound(); return true; };
function shiftSound() {
  if (!actx || !soundOn) return;
  noiseHit('lowpass', 900, 0.09, 0.09);
  const o = actx.createOscillator(); o.type = 'square';
  o.frequency.setValueAtTime(180, actx.currentTime);
  o.frequency.exponentialRampToValueAtTime(90, actx.currentTime + 0.12);
  const g = actx.createGain();
  g.gain.setValueAtTime(0.05, actx.currentTime);
  g.gain.exponentialRampToValueAtTime(0.0001, actx.currentTime + 0.14);
  o.connect(g); g.connect(actx.destination);
  o.start(); o.stop(actx.currentTime + 0.16);
}
function crash() { noiseHit('lowpass', 420, 0.3, 0.3); }
function cheerSound(level = 0.5) {
  if (!actx || !soundOn) return;
  const n = 2 + Math.floor(level * 4);
  for (let i = 0; i < n; i++) {
    const t = actx.currentTime + i * (0.07 + Math.random() * 0.09);
    const src = actx.createBufferSource(); src.buffer = noiseBuf;
    const f = actx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1500 + Math.random() * 1800; f.Q.value = 1.6;
    const g = actx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.05 * level + 0.012, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);
    src.connect(f); f.connect(g); g.connect(actx.destination);
    src.start(t); src.stop(t + 0.08);
  }
}

function beep(freq = 880, dur = 0.12) {
  if (!actx || !soundOn) return;
  const o = actx.createOscillator(); o.type = 'triangle'; o.frequency.value = freq;
  const g = actx.createGain();
  g.gain.setValueAtTime(0.0001, actx.currentTime);
  g.gain.exponentialRampToValueAtTime(0.14, actx.currentTime + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, actx.currentTime + dur);
  o.connect(g); g.connect(actx.destination);
  o.start(); o.stop(actx.currentTime + dur + 0.02);
}

/* ---------------- car reset / physics ---------------- */
let carBaseY = 0;
function resetCar() {
  state.speed = 0; state.steer = 0;
  state.heading = state.startHeading;
  state.pos.copy(state.startPos);
  carRoot.position.x = state.pos.x;
  carRoot.position.z = state.pos.z;
  carRoot.position.y = carBaseY;
  carRoot.rotation.y = state.heading;
  input.left = input.right = input.brake = false;
}

const MAX_SPEED = 58, ACCEL = 9.5, BRAKE_DECEL = 20;

function knockPole(p, dx, dz) {
  p.fallen = true;
  const len = Math.hypot(dx, dz) || 1;
  const ux = dx / len, uz = dz / len;
  const axis = new THREE.Vector3(-uz, 0, ux).normalize();
  const q = new THREE.Quaternion().setFromAxisAngle(axis, Math.PI / 2.3);
  const m = new THREE.Matrix4();
  m.compose(new THREE.Vector3(p.x + ux * 1.5, 0.18, p.z + uz * 1.5), q, new THREE.Vector3(1, 1, 1));
  p.inst.setMatrixAt(p.idx, m);
  p.inst.instanceMatrix.needsUpdate = true;
  for (let k = 0; k < p.lamps.length; k++) {
    const lm = new THREE.Matrix4();
    lm.compose(new THREE.Vector3(p.x + ux * 3.1, 0.12, p.z + uz * 3.1), new THREE.Quaternion(), new THREE.Vector3(1, 1, 1));
    p.lamps[k].setMatrixAt(p.idx, lm);
    p.lamps[k].instanceMatrix.needsUpdate = true;
  }
  state.damage = Math.min(1, (state.damage || 0) + 0.06);
  window.__state = state; window.__knockPole = knockPole;
  if (typeof beep === 'function') beep(120, 0.18, 'square');
}
let carP = null;
let driftFX = null;

function stepPhysics(dt) {
  if (!carP) carP = makeState(state.pos.x, state.pos.z, state.heading);
  // after a teleport, a level change or getting back in the car: resync the physics pose
  if (Math.hypot(carP.x - state.pos.x, carP.z - state.pos.z) > 1.2) {
    carP.x = state.pos.x; carP.z = state.pos.z; carP.yaw = state.heading;
    carP.vLong = state.speed; carP.vLat = 0; carP.yawRate = 0;
  }
  const playing = state.phase === 'playing';
  const steerIn = input.steerDirect !== null
    ? -input.steerDirect
    : ((input.left ? 1 : 0) - (input.right ? 1 : 0));
  const inp = {
    gas: playing && !!input.gas && engineOn && driveDir > 0,
    brake: !!input.brake || (playing && !!input.gas && driveDir < 0 && carP.vLong > 0.2),
    hand: !!input.hand,
    steer: steerIn,
  };
  const P = carP.tyreDamage > 0.04
    ? Object.assign({}, DEFAULT_PARAMS, { gripNormal: DEFAULT_PARAMS.gripNormal * (1 - 0.35 * carP.tyreDamage) })
    : DEFAULT_PARAMS;
  stepCar(carP, inp, dt, P);
  // reverse gear: gas backs the car up to a walking pace, no faster
  if (driveDir < 0 && playing && input.gas) {
    carP.vLong = Math.max(-5, carP.vLong - 3.4 * dt);
  } else if (driveDir > 0 && carP.vLong < 0) {
    carP.vLong = Math.min(0, carP.vLong + 6 * dt);
  }

  if (transMode === 'manual') {
    const cap = Math.min(MAX_SPEED, GEAR_TOPS[manualGear] || MAX_SPEED);
    if (carP.vLong > cap) carP.vLong = cap;
  }
  state.steer = -carP.steer / DEFAULT_PARAMS.steerMax;

  const nx = carP.x, nz = carP.z;
  for (let pi = 0; pi < poles.length; pi++) {
    const p = poles[pi];
    if (p.fallen) continue;
    const dx = nx - p.x, dz = nz - p.z;
    if (dx * dx + dz * dz < 3.2) knockPole(p, dx, dz);
  }
  const R = 1.3;
  let blocked = false;
  if (osmCollide) {
    blocked = !!osmCollide.hitAt(nx, nz, R);
  }
  if (!blocked) {
    for (let i = 0; i < garageCols.length; i++) {
      const b = garageCols[i];
      if (nx + R > b.minX && nx - R < b.maxX && nz + R > b.minZ && nz - R < b.maxZ) { blocked = true; break; }
    }
  }
  if (!blocked && !osmCollide) {
    for (let i = 0; i < colliders.length; i++) {
      const b = colliders[i];
      if (nx + R > b.minX && nx - R < b.maxX && nz + R > b.minZ && nz - R < b.maxZ) { blocked = true; break; }
    }
  }
  if (blocked) {
    const hitSpeed = Math.abs(carP.vLong);
    carP.x = state.pos.x; carP.z = state.pos.z;
    carP.vLong = -carP.vLong * 0.16;
    carP.vLat *= -0.25;
    carP.yawRate *= 0.35;
    carP.drift *= 0.4;
    if (hitSpeed < 0.6) { carP.vLong = 0; carP.vLat = 0; }
    if (!state.hitAt || performance.now() - state.hitAt > 500) { state.hitAt = performance.now(); crash(); impactShake = 0.05; }
  }
  const lim = Math.min(worldBounds, cityLimit);
  const cx = Math.max(-lim, Math.min(lim, carP.x));
  const cz = Math.max(-lim, Math.min(lim, carP.z));
  if (cx !== carP.x || cz !== carP.z) {
    carP.x = cx; carP.z = cz;
    if (Math.abs(carP.vLong) > 7 && (!state.hitAt || performance.now() - state.hitAt > 600)) {
      state.hitAt = performance.now(); crash(); impactShake = 0.06;
    }
    carP.vLong *= -0.12;
    carP.vLat *= -0.2;
    if (Math.abs(carP.vLong) < 0.6) carP.vLong = 0;
  }

  state.pos.x = carP.x;
  state.pos.z = carP.z;
  state.heading = carP.yaw;
  state.speed = carP.vLong;
  carRoot.position.x = carP.x;
  carRoot.position.z = carP.z;
  carRoot.rotation.y = carP.yaw;
  carRoot.position.y = carBaseY + garageGroundY(carP.x, carP.z);
}

// headless proof hook: run the real physics N frames with the throttle held, and trace the pose
window.__stepCar = (n, dt) => {
  const D = dt || 1 / 60;
  input.gas = true; input.brake = false; engineOn = true; state.phase = 'playing';
  const tr = [];
  for (let i = 0; i < (n || 200); i++) {
    stepPhysics(D);
    if (i % 20 === 0) tr.push([i, +state.pos.x.toFixed(2), +state.pos.z.toFixed(2), +carRoot.position.y.toFixed(2), +state.speed.toFixed(2)]);
  }
  tr.push([n, +state.pos.x.toFixed(2), +state.pos.z.toFixed(2), +carRoot.position.y.toFixed(2), +state.speed.toFixed(2)]);
  input.gas = false;
  return tr;
};

function animateCar(dt) {
  const spin = state.speed * dt / 0.34;
  for (const w of wheelPivots) {
    w.spinPivot.rotation.x -= spin;
    if (w.front) w.steerPivot.rotation.y = -state.steer * 0.32;
  }
  if (steerPivotWheel) {
    steerPivotWheel.quaternion.setFromAxisAngle(steerAxis, -state.steer * 1.7);
  }
  if (wiperNode) {
    if (wiperNode.userData.baseX === undefined) wiperNode.userData.baseX = wiperNode.rotation.x;
    const target = wiperOn ? Math.sin(performance.now() / 260) * 0.9 : 0;
    wiperNode.rotation.x = wiperNode.userData.baseX + target;
  }
}

/* ---------------- traffic / coins / objective ---------------- */
const _blobM = new THREE.Matrix4(), _blobQ = new THREE.Quaternion(), _blobP = new THREE.Vector3(), _blobS = new THREE.Vector3(1, 1, 1), _blobAxis = new THREE.Vector3(0, 1, 0);
function updateTraffic(dt) {
  let blobDirty = false;
  for (const t of traffic) {
    if (t.path) {
      t.d += t.dir * t.speed * dt;
      const s2 = pathAt(t.path, t.cum, t.d, t.sample);
      const lx = -s2.dz * t.lane, lz = s2.dx * t.lane;
      t.mesh.position.set(s2.x + lx, 0, s2.z + lz);
      const yaw = Math.atan2(s2.dx * t.dir, s2.dz * t.dir);
      t.mesh.rotation.y = yaw;
      if (trafficBlobs && t.blobIndex !== undefined) {
        _blobP.set(t.mesh.position.x, 0.035, t.mesh.position.z);
        _blobQ.setFromAxisAngle(_blobAxis, yaw);
        _blobM.compose(_blobP, _blobQ, _blobS);
        trafficBlobs.setMatrixAt(t.blobIndex, _blobM);
        blobDirty = true;
      }
      continue;
    }
    if (t.alongZ) {
      t.mesh.position.z += t.dir * t.speed * dt;
      if (t.mesh.position.z > 154) t.mesh.position.z = -154;
      if (t.mesh.position.z < -154) t.mesh.position.z = 154;
    } else {
      t.mesh.position.x += t.dir * t.speed * dt;
      if (t.mesh.position.x > 154) t.mesh.position.x = -154;
      if (t.mesh.position.x < -154) t.mesh.position.x = 154;
    }
  }
}

let coinTime = 0;
function updateCoins(dt) {
  if (!coinMesh) return;
  coinTime += dt;
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  const e = new THREE.Euler();
  coinData.forEach((c, i) => {
    if (!c.alive) { s.set(0, 0, 0); q.identity(); m.compose(c.pos, q, s); }
    else {
      e.set(0, coinTime * 2.2 + i, 0);
      q.setFromEuler(e);
      s.set(1, 1, 1);
      m.compose(new THREE.Vector3(c.pos.x, c.pos.y + Math.sin(coinTime * 2 + i) * 0.16, c.pos.z), q, s);
    }
    coinMesh.setMatrixAt(i, m);
  });
  coinMesh.instanceMatrix.needsUpdate = true;
}

function checkObjective() {
  const o = currentLevel.objective;
  if (o.type === 'collect' && coinMesh) {
    for (const c of coinData) {
      if (!c.alive) continue;
      const dx = c.pos.x - state.pos.x, dz = c.pos.z - state.pos.z;
      if (dx * dx + dz * dz < 10) {
        c.alive = false;
        state.progress++;
        beep(1040, 0.1);
        updateObjectiveHud();
        if (state.progress >= o.target) { finishLevel(true); return; }
      }
    }
  } else {
    const cp = checkpointObjs[activeCheckpoint];
    if (cp) {
      const dx = cp.position.x - state.pos.x, dz = cp.position.z - state.pos.z;
      if (dx * dx + dz * dz < 36) {
        cp.visible = false;
        activeCheckpoint++;
        state.progress++;
        beep(980, 0.14);
        if (checkpointObjs[activeCheckpoint]) checkpointObjs[activeCheckpoint].visible = true;
        updateObjectiveHud();
        if (state.progress >= o.target) { finishLevel(true); return; }
      }
    }
  }
}

/* ---------------- gearbox / mirror ---------------- */
function updateGearbox(dt) {
  const kmh = Math.abs(state.speed) * 3.6;
  let g = 1;
  for (let i = 1; i < GEAR_UP.length - 1; i++) if (kmh >= GEAR_UP[i]) g = i + 1;
  if (state.speed < -0.4) g = 0;
  if (g !== gearBox.gear) {
    if (g > 0 && gearBox.gear > 0) { shiftSound(); shiftUntil = performance.now() + 520; }
    gearBox.gear = g;
  }
  const lo = g > 0 ? GEAR_UP[g - 1] : 0;
  const hi = g > 0 ? GEAR_UP[g] : 60;
  const t = Math.max(0, Math.min(1, (kmh - lo) / (hi - lo)));
  const target = 900 + t * 5600;
  gearBox.rpm += (target - gearBox.rpm) * Math.min(1, dt * 5);
  if (gearBox.rpm < 800) gearBox.rpm = 800;
}

function renderMirror() {
  if (!mirrorMesh) return;
  const t0 = performance.now();
  const wp = mirrorMesh.getWorldPosition(new THREE.Vector3());
  const backDir = new THREE.Vector3(0, 0, 1).applyAxisAngle(Y, state.heading).normalize();
  const eye = wp.clone().addScaledVector(backDir, 1.85);   // outside the cab: inside it the mirror only saw the back wall
  eye.y = wp.y + 0.12;
  const look = wp.clone().addScaledVector(backDir, 26);
  look.y = wp.y - 3.1;
  mirrorCam.position.copy(eye);
  mirrorCam.far = 2000;
  mirrorCam.updateProjectionMatrix();
  mirrorCam.lookAt(look);
  mirrorMesh.visible = false;
  const prev = renderer.getRenderTarget();
  const prevClear = renderer.getClearColor(new THREE.Color()).clone();
  const prevAlpha = renderer.getClearAlpha();
  renderer.setRenderTarget(mirrorRT);
  renderer.setClearColor(0x11161d, 1);
  renderer.clear();
  const shadowWas = renderer.shadowMap.enabled;
  renderer.shadowMap.enabled = false;            // the reflection does not need shadows
  if ($('hud')) $('hud').style.visibility = 'hidden';
  renderer.render(scene, mirrorCam);
  renderer.shadowMap.enabled = shadowWas;
  if ($('hud')) $('hud').style.visibility = '';
  renderer.setRenderTarget(prev);
  renderer.setClearColor(prevClear, prevAlpha);
  mirrorMesh.visible = true;
  if (performance.now() - t0 > 40) mirrorOff = true;   // too slow here: fall back to the glass material
}

/* ---------------- camera ---------------- */
const camPos = new THREE.Vector3(0, 3, 10);
const camLook = new THREE.Vector3();
// driver's eye height: ~1.2 m over the road, just behind the wheel, looking over the dash
const cockpitEye = new THREE.Vector3(-0.34, 1.34, 0.10);
const cockpitLook = new THREE.Vector3(-0.34, 0.87, -16);
const wheelWorld = new THREE.Vector3(-0.34, 0.95, 0.0);
function anchorCockpit() {
  if (isPickupCar) {
    cockpitEye.set(-0.42, 1.41, -0.12 + pickupCabShift);
    cockpitLook.set(-0.42, 1.06, -9 + pickupCabShift);
    window.__cab = { shift: pickupCabShift, geom: pickupGeom, eye: cockpitEye.toArray() };
    window.__eye = cockpitEye; window.__look = cockpitLook;
    return;
  }
  if (!steerWheelNode) return;
  carRoot.updateWorldMatrix(true, true);
  steerWheelNode.getWorldPosition(wheelWorld);
  // driver's eye: ~1.2 m above the road, 30 cm behind the wheel, looking over the dash
  if (isPickupCar) {
    cockpitEye.set(-0.42, 1.42, -0.52);
    cockpitLook.set(-0.42, 1.12, -9);
  } else {
    cockpitEye.set(wheelWorld.x + 0.01, wheelWorld.y + 0.35, wheelWorld.z + 0.28);
    cockpitLook.set(wheelWorld.x + 0.01, wheelWorld.y + 0.20, wheelWorld.z - 9);
  }
}
const camRay = new THREE.Raycaster();
function updateCamera(dt, snap) {
  if (window.__freecam) {
    const f = window.__freecam;
    camera.position.set(f[0], f[1], f[2]);
    camera.lookAt(f[3], f[4], f[5]);
    const want = fovFor(camera.aspect, f[6] || 68);
    if (camera.fov !== want) { camera.fov = want; camera.updateProjectionMatrix(); }
    return;
  }
  if (window.__topCamOn) {
    const p = carRoot.position;
    camera.position.set(p.x, window.__topCamH || 180, p.z + 0.01);
    camera.lookAt(p.x, 0, p.z);
    camera.up.set(0, 0, -1);
    return;
  }
  window.__camDbg = { m: state.mode, w: !!walkerObj };
  if (state.mode === 'walk' && walkerObj) {
    const fwd = new THREE.Vector3(-Math.sin(walkerHeading), 0, -Math.cos(walkerHeading));
    const desired = walkerObj.position.clone().addScaledVector(fwd, -3.6);
    desired.y = 2.05;
    // inside a room 3.6 m of boom would put the camera in the wall: pull it in along the line
    try {
      const head = walkerObj.position.clone(); head.y = 1.45;
      const dir = desired.clone().sub(head); const dist = dir.length();
      if (dist > 0.2) {
        dir.normalize();
        camRay.set(head, dir); camRay.far = dist;
        const hits = houseInterior ? camRay.intersectObject(houseInterior, true) : [];
        if (hits.length) desired.copy(head).addScaledVector(dir, Math.max(0.5, hits[0].distance - 0.22));
      }
    } catch (e) {}
    const look = walkerObj.position.clone().addScaledVector(fwd, 5);
    look.y = 1.45;
    if (snap || camPos.distanceTo(desired) > 6 || camLook.distanceTo(look) > 12) { camPos.copy(desired); camLook.copy(look); }
    else { camPos.lerp(desired, Math.min(1, dt * 6)); camLook.lerp(look, Math.min(1, dt * 8)); }
    camera.position.copy(camPos);
    camera.lookAt(camLook);
    if (camera.fov !== fovFor(camera.aspect, 74)) { camera.fov = fovFor(camera.aspect, 74); camera.updateProjectionMatrix(); }
    return;
  }
  carRoot.updateMatrixWorld();
  if (state.cam === 'cockpit') {
    const eye = carRoot.localToWorld(cockpitEye.clone());
    const look = carRoot.localToWorld(cockpitLook.clone());
    camera.position.copy(eye);
    camera.lookAt(look);
    const sp = Math.abs(state.speed);
    const amp = Math.min(0.012, sp / 60 * 0.012) + impactShake;
    if (amp > 0.0005) {
      camera.position.x += (Math.random() - 0.5) * amp;
      camera.position.y += (Math.random() - 0.5) * amp * 0.8;
      camera.rotation.z += (Math.random() - 0.5) * amp * 0.5;
    }
    if (impactShake > 0) impactShake = Math.max(0, impactShake - dt * 0.05);
    if (camera.fov !== fovFor(camera.aspect, 68)) { camera.fov = fovFor(camera.aspect, 68); camera.updateProjectionMatrix(); }
    if (wheelEl) wheelEl.style.display = 'none';   // the 3D wheel is the one in frame now
    document.body.classList.add('cockpit');
  } else {
    const kC = Math.max(0.55, Math.min(2.3, carLenOf(save.car) / 4.65));
    const off = new THREE.Vector3(0, 1.5 * kC, 5.9 * kC).applyAxisAngle(Y, state.heading);
    const desired = new THREE.Vector3(state.pos.x, carBaseY, state.pos.z).add(off);
    const fwd = new THREE.Vector3(0, 0, -1).applyAxisAngle(Y, state.heading);
    const lookAt = new THREE.Vector3(state.pos.x, carBaseY + 0.95 * kC, state.pos.z).addScaledVector(fwd, 6 * kC);
    // Narrow Yemeni alleys: if a building sits between the car and the camera, walk the
    // camera in along that line until it is clear. hitAt() is a grid lookup, a few per frame.
    if (osmCollide && osmCollide.hitAt) {
      const cx = state.pos.x, cz = state.pos.z;
      for (let i = 1; i <= 6; i++) {
        const t = i / 6;
        if (osmCollide.hitAt(cx + (desired.x - cx) * t, cz + (desired.z - cz) * t, 0.34)) {
          const tt = Math.max(0.45, (i - 1) / 6);
          // coming in also lifts the camera, so the car does not fill the whole screen
          const lift = (1 - tt) * 1.5;
          desired.set(cx + (desired.x - cx) * tt, carBaseY + (desired.y - carBaseY) * tt + lift, cz + (desired.z - cz) * tt);
          break;
        }
      }
    }
    if (snap) { camPos.copy(desired); camLook.copy(lookAt); }
    else { camPos.lerp(desired, Math.min(1, dt * 6)); camLook.lerp(lookAt, Math.min(1, dt * 8)); }
    camera.position.copy(camPos);
    camera.lookAt(camLook);
    if (camera.fov !== fovFor(camera.aspect, 92)) { camera.fov = fovFor(camera.aspect, 92); camera.updateProjectionMatrix(); }
    if (wheelEl && wheelEl.style.display === 'none') wheelEl.style.display = '';
    document.body.classList.remove('cockpit');
  }
}


/* ---------------- the player's house: hall, sitting room, kitchen, bedroom, garage ----------------
   Ali's reference: white walls, blue-grey floors, a kitchen with pendant lights, a bedroom, and a garage
   with a blue epoxy floor and the player's cars parked inside. Built inside the OSM building that already
   carries the street door, so the house stands where the map says a building stands. */
let houseInterior = null, houseStairs = null, garageDoor = null, garageDoorT = 0, garageDoorTarget = 0;
const houseWalls = [];          // local-space wall boxes: the player cannot walk through them
const PARKED_DRIVE = true;      // walk up to a car standing in the garage and take it
const parkedCars = [];          // cars standing in the player's garage: you can take either one out
let pendingParked = null, borrowedFrom = null;
function buildPlayerHouse(px, pz, nx, nz, bw, bd) {
  const g = new THREE.Group();
  g.name = 'playerHouse';
  const W = 12, D = 17;
  const cx = px - nx * (D / 2), cz = pz - nz * (D / 2);
  g.position.set(cx, 0, cz);
  g.rotation.y = Math.atan2(nx, nz);
  const H = 3.05;
  const plaster = new THREE.MeshStandardMaterial({ color: 0xe9e6df, roughness: 0.94 });
  const carpet = new THREE.MeshStandardMaterial({ color: 0x9a7a58, roughness: 0.98 });
  const blueFloor = new THREE.MeshStandardMaterial({ color: 0x2f6fb5, roughness: 0.42, metalness: 0.08 });
  const tileFloor = new THREE.MeshStandardMaterial({ color: 0xbfc4c9, roughness: 0.6 });
  const woodM = new THREE.MeshStandardMaterial({ color: 0x7a5433, roughness: 0.72 });
  const darkM = new THREE.MeshStandardMaterial({ color: 0x2a2c30, roughness: 0.6, metalness: 0.3 });
  const steelM = new THREE.MeshStandardMaterial({ color: 0x9aa0a6, roughness: 0.45, metalness: 0.85 });
  const redM = new THREE.MeshStandardMaterial({ color: 0xb3241d, roughness: 0.5, metalness: 0.35 });
  const clothM = new THREE.MeshStandardMaterial({ color: 0x8d6f4e, roughness: 0.95 });
  const whiteM = new THREE.MeshStandardMaterial({ color: 0xf2efe8, roughness: 0.95 });
  const stoneM = new THREE.MeshStandardMaterial({ color: 0x8d7457, roughness: 0.95, metalness: 0.02 });
  // the same stone courses the city buildings wear, sized in real metres per wall
  // one shared stone texture: the palace and the garage both asked for it and the browser
  // downloaded the same 880 KB file twice. Clones share the image, so only one request goes out.
  let _stoneBase = null;
  const stoneTex = (w, h) => {
    if (!_stoneBase) {
      _stoneBase = TL.load('assets/tex/old_stone_wall.jpg');
      _stoneBase.wrapS = _stoneBase.wrapT = THREE.RepeatWrapping;
      _stoneBase.colorSpace = THREE.SRGBColorSpace;
      _stoneBase.anisotropy = Math.min(4, MAX_ANISO);
    }
    const t = _stoneBase.clone();
    t.needsUpdate = true;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(Math.max(1, w / 2.4), Math.max(1, h / 2.4));
    return new THREE.MeshStandardMaterial({ map: t, color: 0xd6c3a8, roughness: 0.95, metalness: 0.02, envMapIntensity: 0.5 });
  };
  const glassM = new THREE.MeshStandardMaterial({ color: 0x18202c, roughness: 0.22, metalness: 0.4, envMapIntensity: 1.0 });
  const winAt = (x, y, z, ry, w = 1.05, h = 1.35) => {
    const grp = new THREE.Group();
    grp.position.set(x, y, z); grp.rotation.y = ry;
    const pane = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.06), glassM); grp.add(pane);
    const bar = (gw, gh, gx, gy) => { const m = new THREE.Mesh(new THREE.BoxGeometry(gw, gh, 0.1), whiteM); m.position.set(gx, gy, 0.03); grp.add(m); };
    bar(w + 0.18, 0.09, 0, h / 2 + 0.045);
    bar(w + 0.18, 0.09, 0, -h / 2 - 0.045);
    bar(0.09, h, -w / 2 - 0.045, 0);
    bar(0.09, h, w / 2 + 0.045, 0);
    bar(0.07, h, 0, 0);
    bar(w, 0.06, 0, h * 0.12);
    bar(w, 0.06, 0, -h * 0.22);
    bar(w + 0.3, 0.12, 0, -h / 2 - 0.12);
    g.add(grp); return grp;
  };
  const add = (geo, mat, x, y, z, name) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z); m.receiveShadow = true; m.castShadow = true; m.frustumCulled = false;
    if (name) m.name = name;
    g.add(m); return m;
  };
  const box = (w, h, d, x, y, z, mat, name) => add(new THREE.BoxGeometry(w, h, d), mat, x, y, z, name);
  const wall = (w, d, x, z, along, gapW) => {
    if (gapW <= 0) { box(w, H, d, x, H / 2, z, plaster); return; }
    if (along === 'x') {
      const half = (w - gapW) / 2;
      box(half, H, d, x - (gapW / 2 + half / 2), H / 2, z, plaster);
      box(half, H, d, x + (gapW / 2 + half / 2), H / 2, z, plaster);
      box(gapW, H - 2.25, d, x, 2.25 + (H - 2.25) / 2, z, plaster);
    } else {
      const half = (d - gapW) / 2;
      box(w, H, half, x, H / 2, z - (gapW / 2 + half / 2), plaster);
      box(w, H, half, x, H / 2, z + (gapW / 2 + half / 2), plaster);
      box(w, H - 2.25, gapW, x, 2.25 + (H - 2.25) / 2, z, plaster);
    }
  };
  // ---- interior plan, local coords: x runs along the street, +z is the street ----
  const GX0 = -W / 2, GX1 = -1.15;                 // garage occupies the front-left
  const GZ0 = 0.4, GZ1 = D / 2;
  const gdX = (GX0 + GX1) / 2, gdW2 = 4.2;         // the big garage opening, on the street
  const doorW = 1.7, doorX = 1.8;                  // the wooden house door, on the street
  const MX = -0.9, MZ = -3.2;                      // kitchen|bedroom and sitting|back dividers
  // a plinth under the whole house: it sits proud of the street paint and nothing shows through
  const F0 = 0.14;
  box(W + 0.5, F0, D + 0.5, 0, F0 / 2, 0, new THREE.MeshStandardMaterial({ color: 0x9c948a, roughness: 0.92 }), 'foundation');
  box(GX1 - GX0, 0.08, GZ1 - GZ0, gdX, F0 + 0.04, (GZ0 + GZ1) / 2, blueFloor);
  box(W / 2 - GX1, 0.07, GZ1 - GZ0, (GX1 + W / 2) / 2, F0 + 0.035, (GZ0 + GZ1) / 2, tileFloor);
  box(W, 0.06, GZ0 - MZ, 0, F0 + 0.03, (GZ0 + MZ) / 2, carpet);
  box(MX + W / 2, 0.07, -MZ - W / 2, (MX - W / 2) / 2, F0 + 0.035, (MZ - D / 2) / 2, tileFloor);
  box(W / 2 - MX, 0.06, -MZ - W / 2, (MX + W / 2) / 2, F0 + 0.03, (MZ - D / 2) / 2, carpet);
  box(W + 0.4, 0.12, D + 0.4, 0, H, 0, plaster);
  // ---- street wall: a wooden door and a 4.2 m garage opening, plain stone between them ----
  const segs = [];
  {
    const xs = [-W / 2, gdX - gdW2 / 2, gdX + gdW2 / 2, doorX - doorW / 2, doorX + doorW / 2, W / 2];
    for (let i = 0; i < xs.length; i += 2) segs.push([xs[i], xs[i + 1]]);
  }
  for (const [x0, x1] of segs) {
    if (x1 - x0 < 0.05) continue;
    box(x1 - x0, H, 0.2, (x0 + x1) / 2, H / 2, D / 2, stoneTex(x1 - x0, H));
  }
  box(gdW2, H - 2.7, 0.2, gdX, 2.7 + (H - 2.7) / 2, D / 2, stoneTex(gdW2, H - 2.7));
  box(gdW2, 2.7, 0.2, gdX, 1.35, D / 2, stoneTex(gdW2, 2.7));   // no door here: the garage is under the house
  box(doorW, H - 2.35, 0.2, doorX, 2.35 + (H - 2.35) / 2, D / 2, stoneTex(doorW, H - 2.35));
  box(W, H, 0.2, 0, H / 2, -D / 2, stoneTex(W, H));
  box(0.2, H, D, -W / 2, H / 2, 0, stoneTex(D, H));
  box(0.2, H, D, W / 2, H / 2, 0, stoneTex(D, H));
  // plaster on the inside of the perimeter walls: the stone stays on the street
  {
    const pz = D / 2 - 0.11, pzB = -D / 2 + 0.11;
    for (const [x0, x1] of segs) {
      if (x1 - x0 < 0.05) continue;
      box(x1 - x0, H, 0.02, (x0 + x1) / 2, H / 2, pz, plaster);
    }
    box(gdW2, H - 2.7, 0.02, gdX, 2.7 + (H - 2.7) / 2, pz, plaster);
    box(doorW, H - 2.35, 0.02, doorX, 2.35 + (H - 2.35) / 2, pz, plaster);
    const pl = (w, h, x, y, z, ry) => {
      const pln = new THREE.Mesh(new THREE.PlaneGeometry(w, h), plaster);
      pln.position.set(x, y, z); pln.rotation.y = ry; pln.receiveShadow = true; pln.frustumCulled = false;
      g.add(pln);
    };
    pl(W, H, 0, H / 2, pzB, 0);
    pl(D, H, -W / 2 + 0.11, H / 2, 0, Math.PI / 2);
    pl(D, H, W / 2 - 0.11, H / 2, 0, -Math.PI / 2);
  }
  winAt(-0.2, 1.62, D / 2 + 0.14, 0);
  winAt(3.45, 1.62, D / 2 + 0.14, 0);
  winAt(4.95, 1.62, D / 2 + 0.14, 0);
  winAt(-W / 2 - 0.14, 1.62, 3.4, -Math.PI / 2);
  winAt(-W / 2 - 0.14, 1.62, 5.2, -Math.PI / 2);
  // ---- upper floor: same stone, the Yemeni window band, white cornice, roof tank ----
  const UP = 3.15, TOP = 6.25;
  box(W, TOP - UP, 0.2, 0, (UP + TOP) / 2, D / 2, stoneM);
  box(W, TOP - UP, 0.2, 0, (UP + TOP) / 2, -D / 2, stoneM);
  box(0.2, TOP - UP, D, -W / 2, (UP + TOP) / 2, 0, stoneM);
  box(0.2, TOP - UP, D, W / 2, (UP + TOP) / 2, 0, stoneM);
  box(W + 0.5, 0.28, D + 0.5, 0, TOP, 0, whiteM, 'cornice');
  box(W + 0.2, 0.1, D + 0.2, 0, TOP + 0.18, 0, whiteM);
  const tankM = new THREE.MeshStandardMaterial({ color: 0xd9d4c6, roughness: 0.75, metalness: 0.15 });
  const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.75, 1.1, 12), tankM);
  tank.position.set(W * 0.22, TOP + 0.72, -D * 0.2); tank.castShadow = true; g.add(tank);
  const tankBase = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.14, 1.7), whiteM);
  tankBase.position.set(W * 0.22, TOP + 0.24, -D * 0.2); g.add(tankBase);
  const facadeTex = (rep) => {
    const t = sanaaFacade(false, 1);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(rep, 1);
    t.anisotropy = Math.min(4, MAX_ANISO);
    return t;
  };
  const faceMat = (rep) => new THREE.MeshStandardMaterial({ map: facadeTex(rep), roughness: 0.93, metalness: 0.02, envMapIntensity: 0.6 });
  const facePlane = (w, h, x, y, z, ry, rep) => {
    const p = new THREE.Mesh(new THREE.PlaneGeometry(w, h), faceMat(rep));
    p.position.set(x, y, z); p.rotation.y = ry; p.frustumCulled = false; p.receiveShadow = true;
    g.add(p); return p;
  };
  facePlane(W, TOP - UP, 0, (UP + TOP) / 2, D / 2 + 0.11, 0, Math.max(1, Math.round(W / 6)));
  facePlane(D, TOP - UP, -W / 2 - 0.11, (UP + TOP) / 2, 0, -Math.PI / 2, Math.max(1, Math.round(D / 6)));
  facePlane(D, TOP - UP, W / 2 + 0.11, (UP + TOP) / 2, 0, Math.PI / 2, Math.max(1, Math.round(D / 6)));
  facePlane(W, TOP - UP, 0, (UP + TOP) / 2, -D / 2 - 0.11, Math.PI, Math.max(1, Math.round(W / 6)));
  // garage back wall (sitting room -> garage), the garage side wall, and the hall / sitting divider
  wall(GX1 - GX0, 0.14, gdX, GZ0, 'x', 1.1);
  wall(0.14, GZ1 - GZ0, GX1, (GZ0 + GZ1) / 2, 'z', 0);
  wall(W / 2 - GX1, 0.14, (GX1 + W / 2) / 2, GZ0, 'x', 1.5);
  // sitting room -> kitchen (left) and -> bedroom (right)
  box(1.85, H, 0.14, -4.825, H / 2, MZ, plaster);
  box(4.70, H, 0.14, -0.35, H / 2, MZ, plaster);
  box(2.55, H, 0.14, 4.475, H / 2, MZ, plaster);
  wall(0.14, MZ - (-D / 2), MX, (MZ + -D / 2) / 2, 'z', 0);
  const furnStart = g.children.length;   // everything below stands on the raised floor
  // ---- sitting room: sofa on the west wall, rug, table, tv ----
  box(2.8, 0.02, 1.9, -1.2, 0.06, -1.3, clothM, 'rug');
  // a real three-seat sofa: base, back, two arms, three seat cushions and two back cushions
  const seatM = new THREE.MeshStandardMaterial({ color: 0x6f5a44, roughness: 0.96 });
  const cushM = new THREE.MeshStandardMaterial({ color: 0x8a7154, roughness: 0.98 });
  box(2.5, 0.16, 0.85, -4.5, 0.30, -1.3, seatM, 'sofaBase');
  box(2.5, 0.62, 0.20, -5.42, 0.66, -1.3, seatM, 'sofaBack');
  box(0.20, 0.46, 0.85, -3.35, 0.44, -1.3, seatM, 'sofaArmR');
  box(0.20, 0.46, 0.85, -5.65, 0.44, -1.3, seatM, 'sofaArmL');
  for (const dz of [-0.72, 0, 0.72]) {
    box(0.74, 0.14, 0.72, -4.5 + dz, 0.45, -1.24, cushM, 'cushion');
    box(0.72, 0.34, 0.13, -4.5 + dz, 0.66, -1.46, cushM, 'backcushion');
  }
  box(1.35, 0.06, 0.78, -1.2, 0.52, -1.4, woodM, 'tableTop');
  for (const [dx, dz] of [[-0.58, -0.30], [0.58, -0.30], [-0.58, 0.30], [0.58, 0.30]]) {
    box(0.07, 0.50, 0.07, -1.2 + dx, 0.25, -1.4 + dz, woodM, 'tableLeg');
  }
  box(1.9, 0.5, 0.42, 1.2, 0.28, -2.9, darkM, 'tvstand');
  // ---- kitchen: counter on the west wall, island, pendants ----
  box(0.62, 0.9, 3.4, -5.42, 0.45, -5.6, darkM, 'counter');
  box(0.66, 0.06, 3.44, -5.42, 0.93, -5.6, steelM);
  box(1.6, 0.9, 0.85, -3.0, 0.45, -4.9, darkM, 'island');
  box(1.7, 0.06, 0.92, -3.0, 0.93, -4.9, steelM);
  for (const dx of [-0.4, 0.4]) {
    add(new THREE.CylinderGeometry(0.15, 0.21, 0.2, 10), darkM, -3.0 + dx, 2.05, -4.9);
    const lamp = new THREE.PointLight(0xffd9a0, 0.9, 7, 1.8);
    lamp.position.set(-3.0 + dx, 1.9, -4.9); g.add(lamp);
  }
  // ---- bedroom ----
  box(1.95, 0.26, 2.2, 3.4, 0.20, -6.0, woodM, 'bedFrame');
  box(1.85, 0.22, 2.05, 3.4, 0.42, -6.0, whiteM, 'mattress');
  box(1.95, 0.72, 0.12, 3.4, 0.50, -7.06, woodM, 'headboard');
  box(0.72, 0.14, 0.40, 3.0, 0.60, -6.75, whiteM, 'pillow');
  box(0.72, 0.14, 0.40, 3.8, 0.60, -6.75, whiteM, 'pillow');
  box(1.85, 0.10, 0.85, 3.4, 0.58, -5.55, clothM, 'blanket');
  box(0.5, 0.5, 0.5, 1.95, 0.25, -7.0, woodM, 'nightstand');
  const bedLamp = new THREE.PointLight(0xffd9a0, 0.7, 6, 1.8);
  bedLamp.position.set(1.95, 0.95, -7.0); g.add(bedLamp);
  // ---- garage: metal shelves, red tool chest, two cars nose-out ----
  box(0.5, 0.06, 2.2, GX0 + 0.3, 1.5, 1.9, steelM, 'shelf1');
  box(0.5, 0.06, 2.2, GX0 + 0.3, 1.0, 1.9, steelM, 'shelf2');
  box(0.55, 1.0, 0.9, GX0 + 0.35, 0.5, 3.4, redM, 'toolchest');
  for (let i = furnStart; i < g.children.length; i++) g.children[i].position.y += F0;
  const gdW = gdW2, gdH = 2.7;
  const gdPivot = new THREE.Group();
  gdPivot.position.set(gdX - gdW / 2, 0, D / 2 + 0.12);
  g.add(gdPivot);
  const gdLeaf = new THREE.Mesh(new THREE.BoxGeometry(gdW, gdH, 0.12), steelM);
  gdLeaf.position.set(gdW / 2, gdH / 2, 0);
  gdLeaf.castShadow = true; gdLeaf.frustumCulled = false;
  gdPivot.add(gdLeaf);
  for (let i = 0; i < 11; i++) {
    const slat = new THREE.Mesh(new THREE.BoxGeometry(gdW - 0.06, 0.045, 0.04), new THREE.MeshStandardMaterial({ color: 0x7d848b, roughness: 0.5, metalness: 0.7 }));
    slat.position.set(gdW / 2, 0.16 + i * (gdH - 0.3) / 10, 0.07);
    gdPivot.add(slat);
  }
  garageDoor = gdPivot;
  const mainLamp = new THREE.PointLight(0xffe2b8, 1.5, 18, 1.6);
  mainLamp.position.set(2.3, H - 0.35, 4.6); g.add(mainLamp);
  const sitLamp = new THREE.PointLight(0xffe2b8, 1.2, 14, 1.6);
  sitLamp.position.set(-1.2, H - 0.35, -1.3); g.add(sitLamp);
  const garLamp = new THREE.PointLight(0xeaf2ff, 1.3, 14, 1.6);
  garLamp.position.set(gdX, H - 0.35, 4.4); g.add(garLamp);
  add(new THREE.SphereGeometry(0.1, 8, 6), new THREE.MeshBasicMaterial({ color: 0xfff2d8 }), 2.3, H - 0.28, 4.6);
  add(new THREE.SphereGeometry(0.1, 8, 6), new THREE.MeshBasicMaterial({ color: 0xfff2d8 }), -1.2, H - 0.28, -1.3);
  add(new THREE.SphereGeometry(0.1, 8, 6), new THREE.MeshBasicMaterial({ color: 0xf2f7ff }), gdX, H - 0.28, 4.4);
  // ---- the walled front yard: the garage opens onto it, and its gate faces the street ----
  const YD = 6.5, YW = 12.0, yz0 = D / 2, yz1 = D / 2 + YD, yH = 2.2, yT = 0.26;
  box(YW * 2, 0.08, YD, 0, 0.06, (yz0 + yz1) / 2, new THREE.MeshStandardMaterial({ color: 0xa8a49c, roughness: 0.95 }), 'yardFloor');
  {
    const gateW = 4.4, gx = gdX;
    const segsF = [[-YW, gx - gateW / 2], [gx + gateW / 2, YW]];
    for (const [x0, x1] of segsF) box(x1 - x0, yH, yT, (x0 + x1) / 2, yH / 2, yz1, stoneTex(x1 - x0, yH), 'yardWall');
    box(YW * 2, 0.12, yT + 0.1, 0, yH, yz1, whiteM, 'yardCap');
    for (const sx of [-1, 1]) {
      box(yT, yH, YD, sx * YW, yH / 2, (yz0 + yz1) / 2, stoneTex(YD, yH), 'yardWall');
      box(yT + 0.1, 0.12, YD, sx * YW, yH, (yz0 + yz1) / 2, whiteM, 'yardCap');
    }
    const gateM = new THREE.MeshStandardMaterial({ color: 0x3d4b57, roughness: 0.5, metalness: 0.6 });
    for (const side of [-1, 1]) {
      const hinge = new THREE.Group();
      hinge.position.set(gx + side * gateW / 2, 0, yz1 - 0.2);
      hinge.rotation.y = side * 1.35;
      g.add(hinge);
      const leaf = new THREE.Mesh(new THREE.BoxGeometry(gateW / 2 - 0.06, yH - 0.2, 0.07), gateM);
      leaf.position.set(-side * (gateW / 4), (yH - 0.2) / 2, 0);
      leaf.castShadow = true; leaf.frustumCulled = false;
      hinge.add(leaf);
      for (let i = 0; i < 5; i++) {
        const bar = new THREE.Mesh(new THREE.BoxGeometry(0.05, yH - 0.3, 0.05), gateM);
        bar.position.set(-side * (0.25 + i * 0.42), (yH - 0.2) / 2, 0.05);
        hinge.add(bar);
      }
    }
  }
  // ---- sunken garage under the house: a 3.5 m deep pit, a 15% drivable ramp, marked spots ----
  const PIT = { x0: -19.5, x1: 6.5, z0: -16, z1: 2, floor: -3.5, ceil: -0.5 };
  const RAMP = { x0: -19.5, x1: -13.5, zTop: 20, zBot: -2.5 };
  {
    const conc = new THREE.MeshStandardMaterial({ color: 0x9b9a96, roughness: 0.95 });
    const concD = new THREE.MeshStandardMaterial({ color: 0x86857f, roughness: 0.95 });
    const floorM = new THREE.MeshStandardMaterial({ color: 0x4a5a6b, roughness: 0.55, metalness: 0.1 });
    const pw = PIT.x1 - PIT.x0, pd = PIT.z1 - PIT.z0, pcx = (PIT.x0 + PIT.x1) / 2, pcz = (PIT.z0 + PIT.z1) / 2;
    box(pw, 0.4, pd, pcx, PIT.floor - 0.2, pcz, floorM, 'garageFloor');
    // pit walls (0.35 thick), full depth
    box(pw, 3.5, 0.35, pcx, PIT.floor / 2, PIT.z0 - 0.17, conc, 'pitWall');
    box(pw, 3.5, 0.35, pcx, PIT.floor / 2, PIT.z1 + 0.17, conc, 'pitWall');
    box(0.35, 3.5, pd, PIT.x0 - 0.17, PIT.floor / 2, pcz, conc, 'pitWall');
    box(0.35, 3.5, pd, PIT.x1 + 0.17, PIT.floor / 2, pcz, conc, 'pitWall');
    // ceiling slab, with the ramp mouth left open
    const cz0 = PIT.z0, cz1 = PIT.z1, cx0 = PIT.x0, cx1 = PIT.x1;
    const mouthZ0 = RAMP.zBot, mouthZ1 = PIT.z1;
    box(RAMP.x0 - cx0, 0.4, cz1 - cz0, (cx0 + RAMP.x0) / 2, PIT.ceil - 0.2, (cz0 + cz1) / 2, concD, 'garageCeil');
    box(cx1 - RAMP.x1, 0.4, cz1 - cz0, (RAMP.x1 + cx1) / 2, PIT.ceil - 0.2, (cz0 + cz1) / 2, concD, 'garageCeil');
    box(RAMP.x1 - RAMP.x0, 0.4, mouthZ0 - cz0, (RAMP.x0 + RAMP.x1) / 2, PIT.ceil - 0.2, (cz0 + mouthZ0) / 2, concD, 'garageCeil');
    // pillars
    for (const px2 of [-11, -4, 3]) for (const pz2 of [-12, -6, 0]) {
      box(0.5, 3.0, 0.5, px2, PIT.floor + 1.5, pz2, concD, 'pillar');
    }
    // the ramp: 6 m wide, 3.5 m drop over 22.5 m, with a wall on each side
    const rl = RAMP.zTop - RAMP.zBot, drop = 3.5, ang = Math.atan2(drop, rl);
    const ramp = new THREE.Mesh(new THREE.BoxGeometry(RAMP.x1 - RAMP.x0, 0.3, Math.hypot(rl, drop)), conc);
    ramp.position.set((RAMP.x0 + RAMP.x1) / 2, -drop / 2 - 0.05, (RAMP.zTop + RAMP.zBot) / 2);
    ramp.rotation.x = -ang;
    ramp.receiveShadow = true; ramp.frustumCulled = false; ramp.name = 'garageRamp';
    g.add(ramp);
    for (const sx of [RAMP.x0 - 0.17, RAMP.x1 + 0.17]) {
      const w = new THREE.Mesh(new THREE.BoxGeometry(0.35, 3.9, Math.hypot(rl, drop)), concD);
      w.position.set(sx, -drop / 2 + 1.5, (RAMP.zTop + RAMP.zBot) / 2);
      w.rotation.x = -ang; w.frustumCulled = false; g.add(w);
    }
    // painted spots: trucks (6), bikes (12), cars (10)
    const spot = (x, z, w, d, col) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.85 }));
      m.rotation.x = -Math.PI / 2; m.position.set(x, PIT.floor + 0.02, z); m.frustumCulled = false; g.add(m); return m;
    };
    for (let i = 0; i < 6; i++) spot(-16 + i * 4.0, -13.4, 3.4, 4.6, 0xd8a63a);      // trucks, back row
    for (let i = 0; i < 10; i++) spot(-15.5 + i * 2.4, -8.6, 2.2, 4.4, 0x3fa7d6);     // cars, middle
    for (let i = 0; i < 12; i++) spot(-15.0 + i * 1.7, -4.2, 1.1, 2.3, 0x54c07a);     // bikes, front
    // ceiling lights
    for (const lx of [-13, -3, 3]) {
      const lamp = new THREE.PointLight(0xdfe9ff, 1.1, 16, 1.7);
      lamp.position.set(lx, PIT.ceil - 0.5, -7); g.add(lamp);
      const bulb = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.08, 0.3), new THREE.MeshBasicMaterial({ color: 0xf2f7ff }));
      bulb.position.set(lx, PIT.ceil - 0.45, -7); g.add(bulb);
    }
  }
  // cut the city's ground plane over the pit and the ramp, or the flat ground would roof them
  try {
    let gm = null;
    world.traverse((o) => { if (o.name === 'osmGround' && o.isMesh) gm = o; });
    if (gm && gm.material && !gm.material.userData.cut) {
      const pts = [[PIT.x0, PIT.z0], [PIT.x1, PIT.z0], [PIT.x0, PIT.z1], [PIT.x1, PIT.z1],
                   [RAMP.x0, RAMP.zTop], [RAMP.x1, RAMP.zTop]];
      let mnX = 1e9, mxX = -1e9, mnZ = 1e9, mxZ = -1e9;
      for (const pt of pts) {
        const w = window.__houseWorld(pt[0], pt[1]);
        mnX = Math.min(mnX, w[0]); mxX = Math.max(mxX, w[0]);
        mnZ = Math.min(mnZ, w[1]); mxZ = Math.max(mxZ, w[1]);
      }
      const mat = gm.material;
      mat.userData.cut = true;
      mat.onBeforeCompile = (sh) => {
        sh.uniforms.uCut = { value: new THREE.Vector4(mnX, mxX, mnZ, mxZ) };
        sh.vertexShader = 'varying vec3 vCutPos;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vCutPos = (modelMatrix * vec4(position,1.0)).xyz;');
        sh.fragmentShader = 'uniform vec4 uCut;\nvarying vec3 vCutPos;\n' + sh.fragmentShader.replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\n if (vCutPos.x > uCut.x && vCutPos.x < uCut.y && vCutPos.z > uCut.z && vCutPos.z < uCut.w) discard;');
      };
      mat.needsUpdate = true;
    }
  } catch (e) {}
  world.add(g);
  houseInterior = g;
  houseWalls.length = 0;
  for (const ch of g.children) {
    const pm = ch.geometry && ch.geometry.parameters;
    if (!pm || !ch.isMesh) continue;
    if (!(pm.height >= 2.0)) continue;                       // walls and the yard wall
    if (!(pm.width < 0.45 || pm.depth < 0.45)) continue;     // thin in one direction
    houseWalls.push({
      x0: ch.position.x - pm.width / 2, x1: ch.position.x + pm.width / 2,
      z0: ch.position.z - pm.depth / 2, z1: ch.position.z + pm.depth / 2,
    });
  }
  window.__playerHouse = { x: cx, z: cz, nx, nz, W, D, door: [px, pz], rot: g.rotation.y, floorY: F0 + 0.07, pit: PIT, ramp: RAMP };
  // local (x, z) inside the house -> world, so tests and shots can aim at a room
  window.__houseWalls = houseWalls;
  window.__houseCollide = (x, z, r) => houseCollide(x, z, r === undefined ? 0.34 : r);
  window.__houseWorld = (lx, lz) => {
    const th = g.rotation.y, c = Math.cos(th), sn = Math.sin(th);
    return [cx + lx * c + lz * sn, cz - lx * sn + lz * c];
  };
  window.__houseLocal = (wx, wz) => {
    const th = g.rotation.y, c = Math.cos(th), sn = Math.sin(th);
    const dx = wx - cx, dz = wz - cz;
    return [dx * c - dz * sn, dx * sn + dz * c];
  };
  try {
    const gl = new GLTFLoader();
    ['family-sedan', 'terrano'].forEach((slug, i) => {
      gl.load('assets/cars/' + slug + '.glb', (gg) => {
        const o = gg.scene;
        const bb = new THREE.Box3().setFromObject(o);
        const sz = bb.getSize(new THREE.Vector3());
        o.scale.setScalar(4.4 / Math.max(sz.x, sz.z, 0.001));
        o.updateMatrixWorld(true);
        const b2 = new THREE.Box3().setFromObject(o);
        o.position.y -= b2.min.y;
        o.position.y += F0;
        o.rotation.y = Math.PI;
        o.position.x += gdX + (i ? 1.15 : -1.15);
        o.position.z += 4.5;
        o.userData.baseY = o.position.y;
        o.userData.parked = { heading: Math.PI + g.rotation.y };
        parkedCars.push(o);
        o.traverse((n) => {
          if (!n.isMesh) return;
          n.castShadow = true; n.receiveShadow = true; n.frustumCulled = false;
          // the kit paints cars in bright toy colours: repaint the body a showroom grey so a car
          // does not vanish into the blue garage floor
          const mm = n.material;
          if (mm && mm.color && !mm.map && !mm.transparent) {
            const c = mm.color, mx = Math.max(c.r, c.g, c.b), mn = Math.min(c.r, c.g, c.b);
            if (mx - mn > 0.12 && mx > 0.18) { n.material = mm.clone(); n.material.color.setHex(i ? 0xd9dde0 : 0x9fa8b0); }
          }
        });
        g.add(o);
      }, undefined, () => {});
    });
  } catch (e) {}
  window.__takeParked = (i) => { const p = parkedCars[i || 0]; if (!p) return 'none'; takeParkedCar(p); return 'ok'; };
window.__parked = () => parkedCars.map((p) => { const v = parkedWorld(p); return [p.visible, +v.x.toFixed(2), +v.z.toFixed(2)]; });
window.__openGarage = (v) => { garageDoorTarget = v === undefined ? 1 : (v ? 1 : 0); return garageDoorTarget; };
}


/* ---------------- the player's villa: stone, white, wood and glass over a sunken garage ---------------- */
function buildVilla(px, pz, nx, nz) {
  const g = new THREE.Group();
  g.name = 'playerHouse';
  const W = 34, D = 26;   // palace frontage: wide enough for a proper entrance and two wings
  const cx = px - nx * (D / 2), cz = pz - nz * (D / 2);
  g.position.set(cx, 0, cz);
  g.rotation.y = Math.atan2(nx, nz);
  const rot = g.rotation.y;
  const add = (geo, mat, x, y, z, name) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false;
    if (name) m.name = name;
    g.add(m); return m;
  };
  const box = (w, h, d, x, y, z, mat, name) => add(new THREE.BoxGeometry(w, h, d), mat, x, y, z, name);
  const stoneTex = (w, h, tex, tint) => {
    const t = TL.load('assets/tex/' + (tex || 'clay_plaster.jpg'));
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(Math.max(1, w / 3.2), Math.max(1, h / 3.2));
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = Math.min(4, MAX_ANISO);
    return new THREE.MeshStandardMaterial({ map: t, color: tint === undefined ? 0xffffff : tint, roughness: 0.9, metalness: 0.02, envMapIntensity: 0.6 });
  };
  const whiteM = new THREE.MeshStandardMaterial({ color: 0xf4f1ea, roughness: 0.85 });
  const woodM = new THREE.MeshStandardMaterial({ color: 0x6d4a2c, roughness: 0.55, metalness: 0.08 });
  const glassM = new THREE.MeshStandardMaterial({ color: 0x9dbdd4, roughness: 0.08, metalness: 0.25, envMapIntensity: 1.7 });
  const frameM = new THREE.MeshStandardMaterial({ color: 0x33383d, roughness: 0.5, metalness: 0.6 });
  const grassM = new THREE.MeshStandardMaterial({ color: 0x4f7a3a, roughness: 0.95 });
  const pathM = new THREE.MeshStandardMaterial({ color: 0xbdb3a2, roughness: 0.9 });
  // ivory stone with a real ashlar texture: a flat colour read as plain grey concrete on screen
  const stoneM = (() => {
    // the repo's stone/plaster photos are dark (clay_plaster averages 114,89,59), so a map multiplied by a
    // cream tint still reads brown. A clean ivory plaster with a little grain is what Ali asked for.
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const cx2 = c.getContext('2d');
    cx2.fillStyle = '#f6efe0';
    cx2.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 2600; i++) {
      const a = 0.02 + Math.random() * 0.05;
      cx2.fillStyle = Math.random() < 0.5 ? 'rgba(255,255,255,' + a + ')' : 'rgba(150,138,118,' + a + ')';
      cx2.fillRect(Math.random() * 128, Math.random() * 128, 2, 2);
    }
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(7, 4);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = Math.min(4, MAX_ANISO);
    return new THREE.MeshStandardMaterial({ map: t, color: 0xffffff, roughness: 0.92, metalness: 0.02, envMapIntensity: 0.9, emissive: 0x37332c, emissiveIntensity: 1.0 });
  })();
  const baseTex = (w, h) => stoneTex(w, h, 'old_stone_wall.jpg', 0xf0e8d8);

  // ---- sunken garage: pit, 15% ramp from the asphalt, ceiling, pillars ----
  const PIT = { x0: -14, x1: 12, z0: -14, z1: 4, floor: -3.5, ceil: -0.5 };
  const RAMP = { x0: -14, x1: -8, zTop: 25, zBot: -4 };   // 3.5 m over 29 m = 12%
  {
    const conc = new THREE.MeshStandardMaterial({ color: 0x9b9a96, roughness: 0.95 });
    const concD = new THREE.MeshStandardMaterial({ color: 0x86857f, roughness: 0.95 });
    const floorM = new THREE.MeshStandardMaterial({ color: 0x1f5fa8, roughness: 0.12, metalness: 0.05, envMapIntensity: 1.3 });
    const pw = PIT.x1 - PIT.x0, pd = PIT.z1 - PIT.z0, pcx = (PIT.x0 + PIT.x1) / 2, pcz = (PIT.z0 + PIT.z1) / 2;
    box(pw, 0.4, pd, pcx, PIT.floor - 0.2, pcz, floorM, 'garageFloor');
    box(pw, 3.5, 0.35, pcx, PIT.floor / 2, PIT.z0 - 0.17, conc, 'pitWall');
    box(PIT.x1 - RAMP.x1, 3.5, 0.35, (RAMP.x1 + PIT.x1) / 2, PIT.floor / 2, PIT.z1 + 0.17, conc, 'pitWall');  // stops at the ramp mouth
    box(0.35, 3.5, pd, PIT.x0 - 0.17, PIT.floor / 2, pcz, conc, 'pitWall');
    box(0.35, 3.5, pd, PIT.x1 + 0.17, PIT.floor / 2, pcz, conc, 'pitWall');
    const ceilM = new THREE.MeshStandardMaterial({ color: 0xe9ebee, roughness: 0.92, metalness: 0 });
    const pillarM = new THREE.MeshStandardMaterial({ color: 0xdedbd4, roughness: 0.7, metalness: 0.05 });
    box(RAMP.x0 - PIT.x0, 0.4, pd, (PIT.x0 + RAMP.x0) / 2, PIT.ceil - 0.2, pcz, ceilM, 'garageCeil');
    box(PIT.x1 - RAMP.x1, 0.4, pd, (RAMP.x1 + PIT.x1) / 2, PIT.ceil - 0.2, pcz, ceilM, 'garageCeil');
    box(RAMP.x1 - RAMP.x0, 0.4, RAMP.zBot - PIT.z0, (RAMP.x0 + RAMP.x1) / 2, PIT.ceil - 0.2, (PIT.z0 + RAMP.zBot) / 2, ceilM, 'garageCeil');
    for (const px2 of [-6, 2, 10]) for (const pz2 of [-10, -4, 2]) box(0.5, 3.0, 0.5, px2, PIT.floor + 1.5, pz2, pillarM, 'pillar');
    // colliders so the car cannot drive through the garage: pit walls, ramp walls, pillars, back wall
    try {
      const thC = g.rotation.y, ccC = Math.cos(thC), ssC = Math.sin(thC);
      const hw = (lx, lz) => [g.position.x + lx * ccC + lz * ssC, g.position.z - lx * ssC + lz * ccC];
      const addCol = (lx0, lx1, lz0, lz1) => {
        const pts = [[lx0, lz0], [lx1, lz0], [lx0, lz1], [lx1, lz1]].map((q) => hw(q[0], q[1]));
        const mnX = Math.min(pts[0][0], pts[1][0], pts[2][0], pts[3][0]);
        const mxX = Math.max(pts[0][0], pts[1][0], pts[2][0], pts[3][0]);
        const mnZ = Math.min(pts[0][1], pts[1][1], pts[2][1], pts[3][1]);
        const mxZ = Math.max(pts[0][1], pts[1][1], pts[2][1], pts[3][1]);
        const bx = { minX: mnX, maxX: mxX, minZ: mnZ, maxZ: mxZ };
        colliders.push(bx);
        garageCols.push(bx);
        // the car's collision reads the OSM spatial grid, not the flat colliders array, so the
        // garage boxes have to go into that grid too or the car drives straight through them
        if (osmCollide && osmCollide.grid && osmCollide.grid.get) {
          const CELL2 = osmCollide.cell || 24;
          for (let gx = Math.floor(bx.minX / CELL2); gx <= Math.floor(bx.maxX / CELL2); gx++) {
            for (let gz = Math.floor(bx.minZ / CELL2); gz <= Math.floor(bx.maxZ / CELL2); gz++) {
              const kk = gx + ',' + gz;
              let arr = osmCollide.grid.get(kk);
              if (!arr) osmCollide.grid.set(kk, arr = []);
              arr.push(bx);
            }
          }
        }
      };
      const wallCol = (lx0, lx1, lz0, lz1, step) => {
        if ((lx1 - lx0) >= (lz1 - lz0)) {
          for (let x = lx0; x < lx1; x += step) addCol(x, Math.min(lx1, x + step), lz0, lz1);
        } else {
          for (let z = lz0; z < lz1; z += step) addCol(lx0, lx1, z, Math.min(lz1, z + step));
        }
      };
      wallCol(PIT.x0 - 0.35, PIT.x1 + 0.35, PIT.z0 - 0.35, PIT.z0, 2.5);
      wallCol(PIT.x0 - 0.35, PIT.x0, PIT.z0, PIT.z1 + 0.35, 2.5);
      wallCol(PIT.x1, PIT.x1 + 0.35, PIT.z0, PIT.z1 + 0.35, 2.5);
      wallCol(RAMP.x1, PIT.x1 + 0.35, PIT.z1, PIT.z1 + 0.35, 2.5);
      wallCol(RAMP.x0 - 0.35, RAMP.x0, RAMP.zBot, RAMP.zTop, 2.5);
      wallCol(RAMP.x1, RAMP.x1 + 0.35, RAMP.zBot, RAMP.zTop, 2.5);
      wallCol(-11.6, 3.2, PIT.z0 + 0.15, PIT.z0 + 0.95, 2.5);
      for (const px2 of [-6, 2, 10]) for (const pz2 of [-10, -4, 2]) addCol(px2 - 0.28, px2 + 0.28, pz2 - 0.28, pz2 + 0.28);
      window.__garageCols = colliders.length;
    } catch (e) { window.__garageColErr = String(e); }
    const rl = RAMP.zTop - RAMP.zBot, drop = 3.5, ang = Math.atan2(drop, rl);
    const ramp = new THREE.Mesh(new THREE.BoxGeometry(RAMP.x1 - RAMP.x0, 0.3, Math.hypot(rl, drop)), conc);
    ramp.position.set((RAMP.x0 + RAMP.x1) / 2, -drop / 2 - 0.05, (RAMP.zTop + RAMP.zBot) / 2);
    ramp.rotation.x = -ang; ramp.receiveShadow = true; ramp.frustumCulled = false; ramp.name = 'garageRamp';
    g.add(ramp);
    const N = 14, segL = rl / N;
    for (let i = 0; i < N; i++) {
      const zc = RAMP.zTop - (i + 0.5) * segL;
      const yTop = -drop * Math.max(0, Math.min(1, (RAMP.zTop - zc) / rl));
      const hgt = Math.max(0.12, -yTop + 0.35);
      for (const sx of [RAMP.x0 - 0.17, RAMP.x1 + 0.17]) {
        const w2 = new THREE.Mesh(new THREE.BoxGeometry(0.35, hgt, segL + 0.05), concD);
        w2.position.set(sx, yTop + hgt / 2, zc); w2.frustumCulled = false; g.add(w2);
      }
    }
    const spot = (x, z, w2, d2, col) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w2, d2), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.8 }));
      m.rotation.x = -Math.PI / 2; m.position.set(x, PIT.floor + 0.02, z); m.frustumCulled = false; g.add(m); return m;
    };
    // thin white bay lines on a plain glossy floor, the way the reference garage looks
    for (let i = 0; i <= 10; i++) spot(-10.2 + i * 2.4, -6.2, 0.07, 4.4, 0xf2f5f8);
    for (let i = 0; i <= 6; i++) spot(-11.5 + i * 4.0, -11.2, 0.07, 4.2, 0xf2f5f8);
    for (let i = 0; i <= 12; i++) spot(-9.35 + i * 1.7, -1.6, 0.06, 2.2, 0xf2f5f8);
    spot(1.0, -8.4, 24.0, 0.07, 0xf2f5f8);
    spot(1.0, -4.0, 24.0, 0.07, 0xf2f5f8);
    const bulbM = new THREE.MeshBasicMaterial({ color: 0xffffff });
    for (const lx of [-9, -3, 3, 9]) for (const lz of [-10, -3]) {
      const lamp = new THREE.PointLight(0xeaf1ff, 1.9, 18, 1.5);
      lamp.position.set(lx, PIT.ceil - 0.55, lz); g.add(lamp);
      const bulb = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.06, 0.4), bulbM);
      bulb.position.set(lx, PIT.ceil - 0.42, lz); g.add(bulb);
    }
    const cabM = new THREE.MeshStandardMaterial({ color: 0x9aa1a8, roughness: 0.45, metalness: 0.55 });
    const cabM2 = new THREE.MeshStandardMaterial({ color: 0x868d94, roughness: 0.45, metalness: 0.55 });
    const redM = new THREE.MeshStandardMaterial({ color: 0xb52a20, roughness: 0.4, metalness: 0.35 });
    const steelM = new THREE.MeshStandardMaterial({ color: 0x3a3f45, roughness: 0.5, metalness: 0.6 });
    const woodW = new THREE.MeshStandardMaterial({ color: 0x9c7444, roughness: 0.8 });
    const bz = PIT.z0 + 0.55;
    for (let i = 0; i < 3; i++) {
      box(1.7, 2.05, 0.55, -10.6 + i * 1.85, PIT.floor + 1.02, bz, i % 2 ? cabM2 : cabM, 'cabinet');
      box(0.05, 0.5, 0.05, -10.6 + i * 1.85, PIT.floor + 1.7, bz + 0.3, steelM, 'cabHandle');
      box(0.05, 0.5, 0.05, -10.6 + i * 1.85, PIT.floor + 1.0, bz + 0.3, steelM, 'cabHandle');
    }
    box(1.15, 1.25, 0.55, -5.3, PIT.floor + 0.72, bz, redM, 'toolChest');
    for (let i = 0; i < 4; i++) box(0.95, 0.04, 0.03, -5.3, PIT.floor + 0.35 + i * 0.26, bz + 0.29, steelM, 'drawer');
    for (const wx of [-5.75, -4.85]) for (const wz of [bz - 0.2, bz + 0.2]) {
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.07, 10), steelM);
      wheel.rotation.z = Math.PI / 2; wheel.position.set(wx, PIT.floor + 0.09, wz); g.add(wheel);
    }
    box(2.6, 0.12, 0.85, -1.6, PIT.floor + 0.92, bz, woodW, 'benchTop');
    for (const lx2 of [-2.7, -0.5]) for (const lz2 of [bz - 0.3, bz + 0.3]) box(0.1, 0.9, 0.1, lx2, PIT.floor + 0.45, lz2, steelM, 'benchLeg');
    box(2.5, 0.08, 0.75, -1.6, PIT.floor + 0.3, bz, steelM, 'benchShelf');
    const pegM = new THREE.MeshStandardMaterial({ color: 0xd6d9dc, roughness: 0.85 });
    box(2.6, 1.25, 0.06, 1.9, PIT.floor + 1.95, bz - 0.22, pegM, 'pegboard');
    for (let i = 0; i < 9; i++) box(0.05, 0.34 + (i % 3) * 0.08, 0.04, 0.85 + i * 0.26, PIT.floor + 2.05, bz - 0.19, steelM, 'tool');
    for (let i = 0; i < 4; i++) box(0.34, 0.05, 0.04, 1.0 + i * 0.4, PIT.floor + 1.55, bz - 0.19, steelM, 'wrench');
  }

  // ---- the villa: three floors of light stone, white bands, wood and glass ----
  const H = 3.4, FLOORS = 3, TOP = H * FLOORS;
  box(W + 0.6, 0.5, D + 0.6, 0, 0.25, 0, baseTex(W, 0.5), 'plinth');
  for (let f = 0; f < FLOORS; f++) {
    const y0 = f * H;
    box(W, H - 0.35, D, 0, y0 + (H - 0.35) / 2 + 0.35, 0, stoneM, 'villaWall');
    box(W + 0.35, 0.35, D + 0.35, 0, y0 + H - 0.17, 0, whiteM, 'band');
  }
  box(W + 0.5, 0.9, D + 0.5, 0, TOP + 0.45, 0, whiteM, 'parapet');
  box(W * 0.35, 2.2, D * 0.3, W * 0.22, TOP + 1.1, -D * 0.2, whiteM, 'roofTower');
  const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.85, 1.3, 12), whiteM);
  tank.position.set(-W * 0.28, TOP + 1.55, -D * 0.3); tank.castShadow = true; g.add(tank);

  // a proper palace entrance: a wide flight of steps up to a portico with four columns
  const fz0 = D / 2;
  for (let st = 0; st < 5; st++) {
    box(15 - st * 0.6, 0.14, 0.55, 0, 0.07 + st * 0.14, fz0 + 2.6 - st * 0.55, whiteM, 'palaceStep');
  }
  box(16.5, 0.35, 3.4, 0, 0.7, fz0 + 2.9, whiteM, 'porticoSlab');
  for (const cxp of [-7.4, -2.6, 2.6, 7.4]) {
    box(0.7, 3.4, 0.7, cxp, 0.85 + 1.7, fz0 + 3.1, whiteM, 'porticoColumn');
    box(0.95, 0.16, 0.95, cxp, 0.85, fz0 + 3.1, whiteM, 'porticoBase');
  }
  box(17.2, 0.5, 4.0, 0, 4.55, fz0 + 3.0, whiteM, 'porticoRoof');
  box(17.6, 0.22, 4.4, 0, 4.85, fz0 + 3.0, whiteM, 'porticoCornice');
  // street face: a 2.2 m arched wooden door between two columns, big glass either side
  const fz = D / 2;
  const doorX = 0, doorW = 2.4, doorH = 3.0;
  box(doorW + 0.6, doorH + 0.5, 0.22, doorX, (doorH + 0.5) / 2 + 0.2, fz + 0.02, whiteM, 'doorFrame');
  box(doorW, doorH, 0.16, doorX, doorH / 2 + 0.2, fz + 0.14, woodM, 'villaDoor');
  const arch = new THREE.Mesh(new THREE.CylinderGeometry(doorW / 2 + 0.3, doorW / 2 + 0.3, 0.22, 18, 1, false, 0, Math.PI), whiteM);
  arch.rotation.x = Math.PI / 2; arch.rotation.z = Math.PI;
  arch.position.set(doorX, doorH + 0.2, fz + 0.02); arch.frustumCulled = false; g.add(arch);
  for (const sx of [-1, 1]) {
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.3, 3.2, 12), whiteM);
    col.position.set(sx * (doorW / 2 + 0.75), 1.6, fz + 0.35); col.castShadow = true; g.add(col);
    box(0.8, 0.22, 0.8, sx * (doorW / 2 + 0.75), 3.3, fz + 0.35, whiteM, 'cap');
    box(0.8, 0.22, 0.8, sx * (doorW / 2 + 0.75), 0.11, fz + 0.35, whiteM, 'base');
  }
  const win = (x, y, z, w2, h2, ry) => {
    const grp = new THREE.Group();
    grp.position.set(x, y, z); grp.rotation.y = ry || 0;
    const pane = new THREE.Mesh(new THREE.BoxGeometry(w2, h2, 0.08), glassM); grp.add(pane);
    const t = 0.1;
    for (const [gw, gh, gx, gy] of [[w2 + 2 * t, t, 0, h2 / 2 + t / 2], [w2 + 2 * t, t, 0, -h2 / 2 - t / 2],
      [t, h2, -w2 / 2 - t / 2, 0], [t, h2, w2 / 2 + t / 2, 0], [0.07, h2, 0, 0]]) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(gw, gh, 0.12), frameM);
      b.position.set(gx, gy, 0.03); grp.add(b);
    }
    g.add(grp); return grp;
  };
  win(-5.0, 1.9, fz + 0.1, 3.2, 2.2);
  win(5.0, 1.9, fz + 0.1, 3.2, 2.2);
  // first floor: balcony with glass doors, second floor: three big windows
  box(6.2, 0.28, 2.2, 0, H + 0.14, fz + 1.1, whiteM, 'balcony');
  box(6.2, 0.9, 0.12, 0, H + 0.9, fz + 2.15, whiteM, 'balconyRail');
  for (let i = 0; i < 11; i++) box(0.06, 0.9, 0.06, -3.0 + i * 0.6, H + 0.9, fz + 2.15, whiteM, 'baluster');
  win(-1.5, H + 1.7, fz + 0.1, 2.4, 2.3);
  win(1.5, H + 1.7, fz + 0.1, 2.4, 2.3);
  win(-5.2, H + 1.8, fz + 0.1, 2.2, 1.8);
  win(5.2, H + 1.8, fz + 0.1, 2.2, 1.8);
  for (const wx of [-5.0, 0, 5.0]) win(wx, 2 * H + 1.8, fz + 0.1, 2.6, 2.0);
  win(-W / 2 - 0.1, 1.9, 2.0, 2.6, 2.0, -Math.PI / 2);
  win(-W / 2 - 0.1, H + 1.8, -2.0, 2.6, 2.0, -Math.PI / 2);
  win(W / 2 + 0.1, 1.9, 2.0, 2.6, 2.0, Math.PI / 2);
  win(W / 2 + 0.1, H + 1.8, -2.0, 2.6, 2.0, Math.PI / 2);
  // Ali: "the palace has only six windows" — a real palace is walled in windows on every face and floor
  {
    const winY = [1.95, H + 1.85, 2 * H + 1.85];
    const frontCols = [];
    for (let x = -W / 2 + 2.4; x <= W / 2 - 2.4; x += 2.9) { if (Math.abs(x) < 4.2) continue; frontCols.push(x); }
    for (const y of winY) {
      for (const x of frontCols) {
        box(1.5, 2.6, 0.14, x, y, fz + 0.04, whiteM, 'winSurround');
        win(x, y, fz + 0.14, 0.95, 2.15);
        box(1.5, 2.6, 0.14, x, y, -fz - 0.04, whiteM, 'winSurround');
        win(x, y, -fz - 0.14, 0.95, 2.15, Math.PI);
      }
    }
    const sideCols = [];
    for (let z = -D / 2 + 2.6; z <= D / 2 - 2.6; z += 3.0) sideCols.push(z);
    for (const y of winY) {
      for (const z of sideCols) {
        box(0.14, 2.6, 1.5, -W / 2 - 0.04, y, z, whiteM, 'winSurround');
        win(-W / 2 - 0.14, y, z, 0.95, 2.15, -Math.PI / 2);
        box(0.14, 2.6, 1.5, W / 2 + 0.04, y, z, whiteM, 'winSurround');
        win(W / 2 + 0.14, y, z, 0.95, 2.15, Math.PI / 2);
      }
    }
    window.__palaceWindows = frontCols.length * winY.length * 2 + sideCols.length * winY.length * 2;
  }
  // Ali: a palace needs two lower wings and corner towers, not one long office block
  {
    const wingW = 13, wingD = D * 0.82, wingH = H * 2;
    const roofWing = new THREE.MeshStandardMaterial({ color: 0x9aa3ac, roughness: 0.68, metalness: 0.08 });
    for (const sx of [-1, 1]) {
      const wx = sx * (W / 2 + wingW / 2 - 0.6);
      box(wingW, wingH, wingD, wx, wingH / 2, 0, stoneM, 'wing');
      box(wingW + 0.5, 0.34, wingD + 0.5, wx, wingH - 0.17, 0, whiteM, 'wingBand');
      box(wingW + 0.6, 0.7, wingD + 0.6, wx, wingH + 0.35, 0, whiteM, 'wingParapet');
      // hip roof over the wing
      const wr = new THREE.Mesh(new THREE.ConeGeometry(Math.max(wingW, wingD) * 0.62, 2.4, 4), roofWing);
      wr.rotation.y = Math.PI / 4;
      wr.position.set(wx, wingH + 1.5, 0);
      wr.scale.set(1, 1, wingD / Math.max(wingW, wingD));
      wr.castShadow = true; wr.frustumCulled = false; g.add(wr);
      for (let wz = -wingD / 2 + 2.6; wz <= wingD / 2 - 2.6; wz += 3.0) {
        box(1.5, 2.6, 0.14, wx, H + 1.85, wz + 0, whiteM, 'wingSurround');
        win(wx, H + 1.85, wz, 0.95, 2.15);
      }
    }
    // corner towers, square, one floor higher than the body
    for (const sx of [-1, 1]) {
      const tx2 = sx * (W / 2 - 0.4), tz2 = D / 2 - 0.4, th2 = TOP + 2.4, tw2 = 5.2;
      box(tw2, th2, tw2, tx2, th2 / 2, tz2, stoneM, 'cornerTower');
      box(tw2 + 0.5, 0.32, tw2 + 0.5, tx2, th2 - 0.16, tz2, whiteM, 'towerBand');
      box(tw2 + 0.6, 0.6, tw2 + 0.6, tx2, th2 + 0.3, tz2, whiteM, 'towerParapet');
      const tr = new THREE.Mesh(new THREE.ConeGeometry(tw2 * 0.78, 3.4, 4), roofWing);
      tr.rotation.y = Math.PI / 4;
      tr.position.set(tx2, th2 + 2.3, tz2);
      tr.castShadow = true; tr.frustumCulled = false; g.add(tr);
      win(tx2, th2 - 2.2, tz2 + tw2 / 2 + 0.08, 0.9, 1.9);
      win(tx2, H + 1.85, tz2 + tw2 / 2 + 0.08, 0.9, 1.9);
    }
    window.__palaceWings = 2;
  }
  // ---- ivory + gold detailing and the centre tower (Ali: wider, ivory stone, gold trim) ----
  {
    const goldM = new THREE.MeshStandardMaterial({ color: 0xc9a227, roughness: 0.3, metalness: 0.9 });
    const ivory = whiteM;
    for (const yy of [H + 0.02, 2 * H + 0.02]) box(W + 0.5, 0.14, 0.34, 0, yy, fz + 0.10, goldM, 'goldBand');
    box(W + 0.5, 0.14, 0.34, 0, 3 * H - 0.1, fz + 0.10, goldM, 'goldBand');
    for (const sx of [-1, 1]) box(0.9, 0.18, 0.9, sx * (doorW / 2 + 0.75), 3.42, fz + 0.35, goldM, 'goldCap');
    // centre tower: a taller bay over the entrance, gold cornice, low dome
    const tw = 6.4, td = 4.6, th = 3 * H + 3.2;
    box(tw, th, td, 0, th / 2, fz - td / 2 + 0.1, ivory, 'tower');
    box(tw + 0.6, 0.2, td + 0.6, 0, th + 0.1, fz - td / 2 + 0.1, goldM, 'towerCornice');
    box(tw - 1.0, 1.0, td - 1.0, 0, th + 0.7, fz - td / 2 + 0.1, ivory, 'towerAttic');
    const roofM = new THREE.MeshStandardMaterial({ color: 0x9aa3ac, roughness: 0.68, metalness: 0.08 });
    const pyr = new THREE.Mesh(new THREE.ConeGeometry((tw + 0.5) * 0.66, 3.1, 4), roofM);
    pyr.rotation.y = Math.PI / 4;
    pyr.position.set(0, th + 1.3 + 1.55, fz - td / 2 + 0.1);
    pyr.castShadow = true; pyr.frustumCulled = false; g.add(pyr);
    box(0.34, 0.8, 0.34, 0, th + 3.3, fz - td / 2 + 0.1, whiteM, 'finial');
    // tall window in the tower face + gold frame
    win(0, 2 * H + 1.9, fz + 0.12, 2.2, 3.0);
    box(2.6, 0.12, 0.2, 0, 2 * H + 3.45, fz + 0.14, goldM, 'goldLintel');
    window.__towerH = th;
  }

  // ---- walled garden: stone yard, grass, path, palm, gate with lamps ----
  const YX0 = -17, YX1 = 34, YD = 20, yz0 = D / 2, yz1 = D / 2 + YD, yH = 2.6;
  const YC = (YX0 + YX1) / 2, YWID = YX1 - YX0;
  const cobbleTex = (() => {
    const cv = document.createElement('canvas'); cv.width = cv.height = 256;
    const cx2 = cv.getContext('2d');
    cx2.fillStyle = '#6f675c'; cx2.fillRect(0, 0, 256, 256);
    const cols = ['#a89c8c', '#9b9082', '#b3a795', '#8f8578', '#a29788', '#bdb2a0'];
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        const w = 26 + Math.random() * 6, h = 24 + Math.random() * 5;
        const x0 = col * 32 + (row % 2 ? 8 : 0) + Math.random() * 3;
        const y0 = row * 32 + Math.random() * 3;
        cx2.fillStyle = cols[(row * 8 + col) % cols.length];
        cx2.beginPath();
        if (cx2.roundRect) cx2.roundRect(x0, y0, w, h, 4); else cx2.rect(x0, y0, w, h);
        cx2.fill();
        cx2.strokeStyle = 'rgba(60,54,46,0.55)'; cx2.lineWidth = 1.4; cx2.stroke();
      }
    }
    const t2 = new THREE.CanvasTexture(cv);
    t2.wrapS = t2.wrapT = THREE.RepeatWrapping; t2.repeat.set(10, 7); t2.anisotropy = 4;
    return t2;
  })();
  const cobbleM = new THREE.MeshStandardMaterial({ map: cobbleTex, roughness: 0.82, metalness: 0.02 });
  box(YWID, 0.08, YD, YC, 0.06, (yz0 + yz1) / 2, cobbleM, 'yardFloor');
  box(5.5, 0.06, YD - 4, YX0 + 3.5, 0.1, (yz0 + yz1) / 2, grassM, 'lawn');
  // ---- central fountain in the paved forecourt: stone basin, water, upper bowl, jet ----
  {
    const FX = 10, FZ = (yz0 + yz1) / 2 + 3;
    const stoneM = new THREE.MeshStandardMaterial({ color: 0xe4ddcd, roughness: 0.9, metalness: 0.02 });
    const stoneD = new THREE.MeshStandardMaterial({ color: 0xc9c0ad, roughness: 0.92 });
    const goldM = new THREE.MeshStandardMaterial({ color: 0xc9a227, roughness: 0.32, metalness: 0.85 });
    const waterM = new THREE.MeshStandardMaterial({ color: 0x3f7f96, roughness: 0.12, metalness: 0.25, transparent: true, opacity: 0.86 });
    const add2 = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; g.add(m); return m; };
    add2(new THREE.CylinderGeometry(2.5, 2.65, 0.18, 24), stoneD, FX, 0.09, FZ);      // step
    add2(new THREE.CylinderGeometry(2.15, 2.25, 0.62, 24), stoneM, FX, 0.42, FZ);     // basin wall
    add2(new THREE.CylinderGeometry(1.95, 1.95, 0.10, 24), waterM, FX, 0.66, FZ);     // water surface
    add2(new THREE.CylinderGeometry(0.34, 0.46, 1.05, 12), stoneM, FX, 1.15, FZ);     // pedestal
    add2(new THREE.CylinderGeometry(1.05, 0.55, 0.26, 16), stoneM, FX, 1.76, FZ);     // upper bowl
    add2(new THREE.CylinderGeometry(0.97, 0.97, 0.06, 16), waterM, FX, 1.90, FZ);
    add2(new THREE.CylinderGeometry(0.09, 0.09, 0.7, 8), stoneM, FX, 2.25, FZ);       // jet stem
    add2(new THREE.TorusGeometry(0.22, 0.035, 6, 16), goldM, FX, 1.94, FZ).rotation.x = Math.PI / 2;
    window.__fountain = [FX, FZ];
    try { garageCols.push({ x0: FX - 2.7, z0: FZ - 2.7, x1: FX + 2.7, z1: FZ + 2.7, y0: 0, y1: 1.9 }); } catch (e) {}
  }

  box(5.5, 0.06, YD - 4, YX1 - 3.5, 0.1, (yz0 + yz1) / 2, grassM, 'lawn');
  box(2.6, 0.05, YD, doorX, 0.12, (yz0 + yz1) / 2, pathM, 'path');
  {
    const gateW = 5.4, gx = -1.0;
    for (const [x0, x1] of [[YX0, gx - gateW / 2], [gx + gateW / 2, YX1]]) {
      box(x1 - x0, yH, 0.3, (x0 + x1) / 2, yH / 2, yz1, baseTex(x1 - x0, yH), 'yardWall');
      box(x1 - x0, 0.14, 0.42, (x0 + x1) / 2, yH, yz1, whiteM, 'yardCap');
    }
    for (const sx of [YX0, YX1]) {
      box(0.3, yH, YD, sx, yH / 2, (yz0 + yz1) / 2, baseTex(YD, yH), 'yardWall');
      box(0.42, 0.14, YD, sx, yH, (yz0 + yz1) / 2, whiteM, 'yardCap');
    }
    for (const sx of [-1, 1]) {
      box(0.9, 3.0, 0.9, gx + sx * (gateW / 2 + 0.45), 1.5, yz1, baseTex(0.9, 3.0), 'gatePost');
      box(1.05, 0.18, 1.05, gx + sx * (gateW / 2 + 0.45), 3.05, yz1, whiteM, 'gateCap');
      const gl = new THREE.PointLight(0xffd9a0, 0.9, 12, 1.6);
      gl.position.set(gx + sx * (gateW / 2 + 0.45), 2.7, yz1 + 0.6); g.add(gl);
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 6), new THREE.MeshBasicMaterial({ color: 0xfff0cc }));
      bulb.position.set(gx + sx * (gateW / 2 + 0.45), 2.75, yz1 + 0.55); g.add(bulb);
    }
    const gateM = new THREE.MeshStandardMaterial({ color: 0x2f3a44, roughness: 0.45, metalness: 0.65 });
    for (const side of [-1, 1]) {
      const hinge = new THREE.Group();
      hinge.position.set(gx + side * gateW / 2, 0, yz1 - 0.25);
      hinge.rotation.y = side * 1.25;
      g.add(hinge);
      const leaf = new THREE.Mesh(new THREE.BoxGeometry(gateW / 2 - 0.08, yH - 0.15, 0.08), gateM);
      leaf.position.set(-side * (gateW / 4), (yH - 0.15) / 2, 0); leaf.castShadow = true; leaf.frustumCulled = false;
      hinge.add(leaf);
      for (let i = 0; i < 6; i++) {
        const bar = new THREE.Mesh(new THREE.BoxGeometry(0.05, yH - 0.25, 0.05), gateM);
        bar.position.set(-side * (0.3 + i * 0.44), (yH - 0.15) / 2, 0.06); hinge.add(bar);
      }
    }
    // a palm and two shrubs
    const trunkM = new THREE.MeshStandardMaterial({ color: 0x6b5334, roughness: 0.95 });
    const leafM = new THREE.MeshStandardMaterial({ color: 0x2f6b32, roughness: 0.9 });
    const palm = new THREE.Group();
    palm.position.set(-4.0, 0.1, yz1 - 4.2);
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.34, 4.2, 8), trunkM);
    trunk.position.y = 2.1; trunk.castShadow = true; palm.add(trunk);
    for (let i = 0; i < 8; i++) {
      const fr = new THREE.Mesh(new THREE.ConeGeometry(0.5, 2.6, 5), leafM);
      const a = (i / 8) * Math.PI * 2;
      fr.position.set(Math.cos(a) * 1.1, 4.3, Math.sin(a) * 1.1);
      fr.rotation.set(Math.PI / 2.6 * Math.cos(a), 0, -Math.PI / 2.6 * Math.sin(a));
      palm.add(fr);
    }
    // palm not added: it read as a trunkless green shape in the door shot
    // g.add(palm);
    for (const [sx, sz] of [[12.5, yz1 - 4.0], [15.5, yz1 - 6.5]]) {
      const sh = new THREE.Mesh(new THREE.SphereGeometry(0.75, 10, 8), leafM);
      sh.position.set(sx, 0.6, sz); sh.scale.y = 0.75; sh.castShadow = true; g.add(sh);
    }
  }

  world.add(g);
  houseInterior = g;
  houseWalls.length = 0;
  for (const ch of g.children) {
    const pm = ch.geometry && ch.geometry.parameters;
    if (!ch.isMesh || !pm) continue;
    if (!(pm.height >= 2.0)) continue;
    if (!(pm.width < 0.45 || pm.depth < 0.45)) continue;
    houseWalls.push({
      x0: ch.position.x - pm.width / 2, x1: ch.position.x + pm.width / 2,
      z0: ch.position.z - pm.depth / 2, z1: ch.position.z + pm.depth / 2,
    });
  }
  window.__playerHouse = { x: cx, z: cz, nx, nz, W, D, door: [px, pz], rot, floorY: 0.1, pit: PIT, ramp: RAMP };
  window.__houseWalls = houseWalls;
  window.__houseCollide = (x, z, r) => houseCollide(x, z, r === undefined ? 0.34 : r);
  window.__houseWorld = (lx, lz) => {
    const c = Math.cos(rot), sn = Math.sin(rot);
    return [cx + lx * c + lz * sn, cz - lx * sn + lz * c];
  };
  window.__houseLocal = (wx, wz) => {
    const c = Math.cos(rot), sn = Math.sin(rot);
    const dx = wx - cx, dz = wz - cz;
    return [dx * c - dz * sn, dx * sn + dz * c];
  };
  // clear the plot: nothing from the city data (trees, poles) stands on the villa's land
  try {
    const inst = [];
    world.traverse((o) => { if (o.isInstancedMesh) inst.push(o); });
    const m = new THREE.Matrix4(), pos = new THREE.Vector3(), q = new THREE.Quaternion(), sc2 = new THREE.Vector3();
    const tiny = new THREE.Vector3(0.0001, 0.0001, 0.0001);
    for (const tm of inst) {
      let touched = false;
      for (let i = 0; i < tm.count; i++) {
        tm.getMatrixAt(i, m);
        m.decompose(pos, q, sc2);
        if (sc2.x < 0.01) continue;
        const l = window.__houseLocal(pos.x, pos.z);
        if (Math.abs(l[0]) < 21 && l[1] > -23 && l[1] < 27) {
          m.compose(pos, q, tiny);
          tm.setMatrixAt(i, m);
          touched = true;
        }
      }
      if (touched) tm.instanceMatrix.needsUpdate = true;
    }
    for (let i = colliders.length - 1; i >= 0; i--) {
      const c = colliders[i];
      const l = window.__houseLocal((c.minX + c.maxX) / 2, (c.minZ + c.maxZ) / 2);
      if (Math.abs(l[0]) < 21 && l[1] > -23 && l[1] < 27) colliders.splice(i, 1);
    }
  } catch (e) { window.__clearErr = String(e); }
  window.__openGarage = () => 0;
  window.__openHouseDoor = () => 0;
  // cut every city surface (ground, asphalt, lane markings, kerbs) over the pit and the ramp,
  // in the villa's own local frame so only the plot is opened, not the street outside it
  try {
    const SURF = ['osmGround', 'osmAsphalt', 'osmMarkY', 'osmMarkW', 'osmDirt', 'osmKerbs'];
    const surfs = [];
    world.traverse((o) => { if (o.isMesh && o.material && SURF.indexOf(o.name) >= 0) surfs.push(o); });
    const c0 = Math.cos(rot), s0 = Math.sin(rot);
    for (const gm of surfs) {
      const mat = gm.material;
      if (mat.userData.cut) continue;
      mat.userData.cut = true;
      mat.onBeforeCompile = (sh) => {
        sh.uniforms.uO = { value: new THREE.Vector2(cx, cz) };
        sh.uniforms.uR = { value: new THREE.Vector2(c0, s0) };
        sh.uniforms.uA = { value: new THREE.Vector4(PIT.x0, PIT.x1, PIT.z0, PIT.z1) };
        sh.uniforms.uB = { value: new THREE.Vector4(RAMP.x0, RAMP.x1, RAMP.zBot, RAMP.zTop) };
        sh.uniforms.uC = { value: new THREE.Vector4(-7, 19, 9, 18.6) };  // the walled yard
        sh.vertexShader = 'varying vec3 vCutPos;\n' + sh.vertexShader.replace('#include <begin_vertex>',
          '#include <begin_vertex>\n vCutPos = (modelMatrix * vec4(position,1.0)).xyz;');
        sh.fragmentShader = 'uniform vec2 uO;\nuniform vec2 uR;\nuniform vec4 uA;\nuniform vec4 uB;\nuniform vec4 uC;\nvarying vec3 vCutPos;\n' +
          sh.fragmentShader.replace('#include <clipping_planes_fragment>',
            '#include <clipping_planes_fragment>\n' +
            ' vec2 dC = vCutPos.xz - uO;\n' +
            ' vec2 lC = vec2(dC.x * uR.x - dC.y * uR.y, dC.x * uR.y + dC.y * uR.x);\n' +
            ' bool inA = (lC.x > uA.x && lC.x < uA.y && lC.y > uA.z && lC.y < uA.w);\n' +
            ' bool inB = (lC.x > uB.x && lC.x < uB.y && lC.y > uB.z && lC.y < uB.w);\n' +
            ' bool inC = (lC.x > uC.x && lC.x < uC.y && lC.y > uC.z && lC.y < uC.w);\n' +
            ' if (inA || inB || inC) discard;');
      };
      mat.needsUpdate = true;
    }
    window.__cutCount = surfs.length;
  } catch (e) {}
  // two cars standing in the garage bays, so the garage is not an empty shell
  try {
    const draco2 = new DRACOLoader().setDecoderPath('./lib/draco/');
    const ktx2b = new KTX2Loader().setTranscoderPath('./lib/basis/').detectSupport(renderer);
    const gl2 = new GLTFLoader().setDRACOLoader(draco2).setKTX2Loader(ktx2b).setMeshoptDecoder(MeshoptDecoder);
    [['family-sedan', -2.2, 0xffffff], ['family-sedan', 2.4, 0x7d2b28]].forEach(([slug, lx, tint]) => {
      gl2.load('assets/cars/' + slug + '.glb', (gg) => {
        const o = gg.scene;
        const bb = new THREE.Box3().setFromObject(o);
        const sz = bb.getSize(new THREE.Vector3());
        o.scale.setScalar(4.4 / Math.max(sz.x, sz.z, 0.001));
        o.updateMatrixWorld(true);
        const b2 = new THREE.Box3().setFromObject(o);
        o.position.y -= b2.min.y;
        o.position.y += PIT.floor + 0.06;
        o.position.x += lx;
        o.position.z += -6.5;
        o.rotation.y = 0;
        o.traverse((n) => {
          if (!n.isMesh) return;
          n.castShadow = true; n.receiveShadow = true; n.frustumCulled = false;
          if (tint !== 0xffffff && n.material && n.material.color && !n.material.map) {
            n.material = n.material.clone(); n.material.color.setHex(tint);
          }
        });
        g.add(o);
        parkedCars.push(o);
        window.__garageCars = (window.__garageCars || 0) + 1;
      }, undefined, (e) => { window.__garageCarErr = String(e && e.message || e); });
    });
  } catch (e) { window.__garageCarErr = String(e); }
  // ---- palace security: black-suited guards in the yard and black SUVs on their own bays ----
  try {
    const suitM = new THREE.MeshStandardMaterial({ color: 0x14161a, roughness: 0.62, metalness: 0.08 });
    const shirtM = new THREE.MeshStandardMaterial({ color: 0xe9e6df, roughness: 0.75 });
    window.__guards = [];
    const guardSlugs = ['female-soldier', 'man-base-character', 'female-soldier'];
    let guardIdx = 0;
    const guardAt = (lx, lz, rot2) => {
      // a real rigged guard in a black suit (suit-male), helmeted soldier on two posts — no boxes
      charInstance('guard_swat', { height: 1.80, clip: 'Rifle_Idle' }, (o, mixer, actions) => {
        if (!o) { window.__guardErr = 'guard failed'; return; }
        o.position.set(lx, 0.08, lz); o.rotation.y = rot2;
        o.userData.guard = true;
        g.add(o);
        window.__guards.push(o);
        window.__guardsReady = (window.__guardsReady || 0) + 1;
        if (mixer) liveMixers.push(mixer);
        const gidle = actions && (actions['Rifle_Idle'] || actions['Idle_2_fbx']);
        if (gidle) gidle.play();
        // the guard carries the same rifle model as the player, in the right hand bone
        const gg = attachGun(o);
        o.userData.gun = gg;
        window.__guardGun = (window.__guardGun || 0) + 1;
      });
      return null;
    };
    // Ali: the guards should stand OUTSIDE, in front of the main gate where the player sees them from the street
    const yzFront = (typeof yz1 === 'number' ? yz1 : D / 2 + YD) + 3.4;
    guardAt(-3.4, yzFront, Math.PI); guardAt(3.4, yzFront, Math.PI);
    guardAt(-6.5, D / 2 + 3.4, Math.PI); guardAt(6.5, D / 2 + 3.4, Math.PI);
    guardAt(-15.5, 8, Math.PI / 2); guardAt(31.5, 8, -Math.PI / 2);
    guardAt(-15.5, 16, Math.PI / 2); guardAt(31.5, 16, -Math.PI / 2);
    window.__guardCount = 8;
  const blacken = (m) => {
    const c = m.clone();
    c.map = null; c.color.setHex(0x0d0f12);
    c.roughness = 0.26; c.metalness = 0.6;
    if (c.emissive) c.emissive.setHex(0x000000);
    return c;
  };
    const d3 = new DRACOLoader().setDecoderPath('./lib/draco/');
    const k3 = new KTX2Loader().setTranscoderPath('./lib/basis/').detectSupport(renderer);
    const gl3 = new GLTFLoader().setDRACOLoader(d3).setKTX2Loader(k3).setMeshoptDecoder(MeshoptDecoder);
    [[30, 4], [30, 11], [30, 18], [22, 24]].forEach(([sx2, sz2]) => {
      gl3.load('assets/cars/k-suv.glb', (gg3) => {
        const o3 = gg3.scene;
        const bb3 = new THREE.Box3().setFromObject(o3);
        const sz3 = bb3.getSize(new THREE.Vector3());
        o3.scale.setScalar(5.0 / Math.max(sz3.x, sz3.z, 0.001));
        o3.updateMatrixWorld(true);
        const b3 = new THREE.Box3().setFromObject(o3);
        o3.position.y -= b3.min.y;
        o3.position.set(sx2, 0.08, sz2);
        o3.rotation.y = Math.PI / 2;
        o3.traverse((n) => {
          if (!n.isMesh) return;
          n.castShadow = true; n.frustumCulled = false;
          if (n.material && n.material.color) {
            const mats = Array.isArray(n.material) ? n.material : [n.material];
            n.material = Array.isArray(n.material) ? mats.map(blacken) : blacken(mats[0]);
          }
        });
        g.add(o3);
        window.__secCars = (window.__secCars || 0) + 1;
      }, undefined, () => {});
    });
  } catch (e) { window.__guardErr = String(e); }
  // the garage cars are takeable: walk up to one and press the interact key, or call __takeParked(i)
  window.__takeParked = (i) => { const q = parkedCars[i || 0]; if (!q) return 'none'; const ok = takeParkedCar(q); return ok ? 'ok' : 'fail'; };
  window.__parked = () => parkedCars.map((q) => { const v = parkedWorld(q); return [q.visible, +v.x.toFixed(2), +v.z.toFixed(2)]; });
}

/* ---------------- a real house door on the nearest street-facing building ---------------- */
let houseDoor = null, houseDoorPivot = null, houseDoorAngle = 0, houseDoorTarget = 0, houseDoorAt = null;
function buildHouseDoor() {
  const B = (osmCity && osmCity.boxes) || [];
  const sp = (osmCity && osmCity.spawn) || { x: 0, z: 0 };
  // The player's house needs its own plot: a solid OSM box cannot be entered without a hole, so the
  // house goes on the nearest empty parcel to the spawn that no footprint and no road claims.
  let best = null;
  const SIZES = [104, 88, 74, 62, 52, 44];
  for (const SZ of SIZES) {
  for (let r = 14; r < 220 && !best; r += 6) {
    for (let a = 0; a < 24 && !best; a++) {
      const ang = (a / 24) * Math.PI * 2;
      const x = sp.x + Math.cos(ang) * r, z = sp.z + Math.sin(ang) * r;
      const W = SZ, D = SZ;
      let ok = true;
      for (const b of B) {
        if (Math.abs(b.x - x) < (b.w + W) / 2 + 1.5 && Math.abs(b.z - z) < (b.d + D) / 2 + 1.5) { ok = false; break; }
      }
      if (!ok) continue;
      const roads = (osmCity && osmCity.roadPaths) || [];
      let near = null, nd = 1e9, onRoad = false;
      let segDist = 1e9, segDir = null, segPt = null;
      for (const rp of roads) {
        const P2 = rp.pts;
        for (let i = 0; i < P2.length; i++) {
          const pt = P2[i];
          const dd = Math.hypot(pt[0] - x, pt[1] - z);
          if (dd < nd) { nd = dd; near = pt; }
          if (Math.abs(pt[0] - x) < W / 2 + 3.0 && Math.abs(pt[1] - z) < D / 2 + 3.0) { onRoad = true; break; }
          if (i > 0) {
            const a2 = P2[i - 1], b2 = pt;
            const vx2 = b2[0] - a2[0], vz2 = b2[1] - a2[1];
            const L2 = vx2 * vx2 + vz2 * vz2 || 1;
            let t2 = ((x - a2[0]) * vx2 + (z - a2[1]) * vz2) / L2;
            t2 = Math.max(0, Math.min(1, t2));
            const qx = a2[0] + vx2 * t2, qz = a2[1] + vz2 * t2;
            const ds = Math.hypot(x - qx, z - qz);
            if (ds < segDist) { segDist = ds; segDir = [vx2, vz2]; segPt = [qx, qz]; }
          }
        }
        if (onRoad) break;
      }
      if (onRoad) continue;
      if (!near || nd > 40 || nd < 24) continue;
      let nx, nz;
      if (segDir && segPt) {
        const L = Math.hypot(segDir[0], segDir[1]) || 1;
        nx = -segDir[1] / L; nz = segDir[0] / L;
        if ((segPt[0] - x) * nx + (segPt[1] - z) * nz < 0) { nx = -nx; nz = -nz; }
      } else {
        nx = (near[0] - x) / (nd || 1); nz = (near[1] - z) / (nd || 1);
      }
      best = { x, z, w: W, d: D, road: segPt || [near[0], near[1]], nx, nz };
    }
  }
  if (best) break;
  }
  if (!best) return;
  const nx = best.nx, nz = best.nz;
  // the house sits 6.5 m back from its front wall, so the garage opens onto the yard, not the street
  const px = best.x + nx * (best.d / 2 - 20), pz = best.z + nz * (best.d / 2 - 20);
  // a side drive from the main street to the gate and the garage ramp, with a full kerb run
  // that drops to road level across the ramp mouth so a car can drive over it
  try {
    const rd = best.road;
    const hw = (lx, lz) => [px + lx * nz + lz * nx, pz - lx * nx + lz * nz];  // villa local -> world
    const E = hw(-4, 17.5);
    const dx2 = rd[0] - E[0], dz2 = rd[1] - E[1];
    const dl = Math.hypot(dx2, dz2) || 1;
    const ux = dx2 / dl, uz = dz2 / dl;
    const px2 = -uz, pz2 = ux;
    const ang2 = Math.atan2(ux, uz);
    const W2 = 22, len = dl + 7;
    const asphaltM = new THREE.MeshStandardMaterial({ color: 0x3b3f45, roughness: 0.92, metalness: 0.02 });
    const drive = new THREE.Mesh(new THREE.BoxGeometry(W2, 0.12, len), asphaltM);
    drive.position.set(E[0] + ux * (len / 2 - 3), 0.06, E[1] + uz * (len / 2 - 3));
    drive.rotation.y = ang2; drive.receiveShadow = true; drive.frustumCulled = false;
    drive.name = 'sideDrive'; world.add(drive);
    const kerbM = new THREE.MeshStandardMaterial({ color: 0xc9c4ba, roughness: 0.9 });
    const dropM = new THREE.MeshStandardMaterial({ color: 0xb9b4aa, roughness: 0.95 });
    const M = hw(-11, 25);
    const SEG = 1.6;
    for (const side of [-1, 1]) {
      const ox = E[0] + px2 * side * (W2 / 2 - 0.3), oz = E[1] + pz2 * side * (W2 / 2 - 0.3);
      for (let t = -3; t < len - 3; t += SEG) {
        const cx2 = ox + ux * (t + SEG / 2), cz2 = oz + uz * (t + SEG / 2);
        const nearRamp = Math.hypot(cx2 - M[0], cz2 - M[1]) < 5.5;
        const h = nearRamp ? 0.05 : 0.19;
        const k = new THREE.Mesh(new THREE.BoxGeometry(0.38, h, SEG + 0.02), nearRamp ? dropM : kerbM);
        k.position.set(cx2, h / 2 + 0.02, cz2);
        k.rotation.y = ang2; k.frustumCulled = false; world.add(k);
      }
    }
    window.__driveInfo = { len: +len.toFixed(1), w: W2 };
  } catch (e) { window.__driveErr = String(e); }
  const g = new THREE.Group();
  g.position.set(px + nx * 0.07, 0, pz + nz * 0.07);
  g.rotation.y = Math.atan2(nx, nz);
  const woodM = new THREE.MeshStandardMaterial({ color: 0x6b4a2f, roughness: 0.62, metalness: 0.12 });
  const frameM = new THREE.MeshStandardMaterial({ color: 0x4a3527, roughness: 0.8 });
  const frame = new THREE.Mesh(new THREE.BoxGeometry(1.30, 2.32, 0.12), frameM);
  frame.position.set(0, 1.16, 0); frame.castShadow = true; frame.receiveShadow = true; g.add(frame);
  const pivot = new THREE.Group();
  pivot.position.set(-0.56, 0, 0.075);
  g.add(pivot);
  const leaf = new THREE.Mesh(new THREE.BoxGeometry(1.06, 2.14, 0.06), woodM);
  leaf.position.set(0.53, 1.07, 0); leaf.castShadow = true; leaf.receiveShadow = true; pivot.add(leaf);
  for (const py of [0.55, 1.55]) {
    const band = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.06, 0.075), frameM);
    band.position.set(0.53, py, 0); pivot.add(band);
  }
  const knob = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 6),
    new THREE.MeshStandardMaterial({ color: 0xc9a24a, metalness: 0.9, roughness: 0.3 }));
  knob.position.set(0.99, 1.05, 0.07); pivot.add(knob);
  world.add(g);
  houseDoor = g; houseDoorPivot = pivot;
  try { buildVilla(px, pz, nx, nz); } catch (e) { window.__villaErr = String((e && e.stack) || e); console.error('villa', e); }

  houseDoorAt = new THREE.Vector3(px + nx * 0.9, 0, pz + nz * 0.9);
  window.__houseDoor = { x: houseDoorAt.x, z: houseDoorAt.z, nx, nz, w: best.w, d: best.d };
  window.__openHouseDoor = (v) => { houseDoorTarget = v === undefined ? 1 : v; return houseDoorTarget; };
}
// keep the walker out of the house walls: push him out of any wall box he entered
function houseCollide(x, z, r) {
  const h = window.__playerHouse;
  if (!h || !houseWalls.length || !window.__houseLocal) return [x, z];
  let l = window.__houseLocal(x, z);
  let lx = l[0], lz = l[1];
  if (Math.abs(lx) > h.W / 2 + 1.2 || Math.abs(lz) > h.D / 2 + 1.2) return [x, z];
  for (const c of houseWalls) {
    const hw = (c.x1 - c.x0) / 2 + r, hd = (c.z1 - c.z0) / 2 + r;
    const cx = (c.x0 + c.x1) / 2, cz = (c.z0 + c.z1) / 2;
    const dx = lx - cx, dz = lz - cz;
    if (Math.abs(dx) < hw && Math.abs(dz) < hd) {
      const px = hw - Math.abs(dx), pz = hd - Math.abs(dz);
      if (px < pz) lx = cx + (dx < 0 ? -hw : hw);
      else lz = cz + (dz < 0 ? -hd : hd);
    }
  }
  const th = h.rot, c2 = Math.cos(th), s2 = Math.sin(th);
  return [h.x + lx * c2 + lz * s2, h.z - lx * s2 + lz * c2];
}
// world-space ground height: 0 on the street, sloping down the ramp, -3.5 in the garage
function garageGroundY(x, z) {
  const h = window.__playerHouse;
  if (!h || !window.__houseLocal || !h.pit) return 0;
  const l = window.__houseLocal(x, z);
  const lx = l[0], lz = l[1], P = h.pit, R = h.ramp;
  if (lx > R.x0 && lx < R.x1 && lz > R.zBot && lz < R.zTop) {
    const t = Math.max(0, Math.min(1, (R.zTop - lz) / (R.zTop - R.zBot)));
    return -3.5 * t + 0.09 * t;
  }
  if (lx > P.x0 && lx < P.x1 && lz > P.z0 && lz < P.z1) return P.floor + 0.09;
  // anywhere under the villa is garage floor: without this the car pops up to street level the
  // moment its centre crosses the pit edge, which reads as the wall not stopping it
  if (Math.abs(lx) < h.W / 2 + 1.5 && Math.abs(lz) < h.D / 2 + 1.5) return P.floor + 0.09;
  return 0;
}
function houseFloorAt(x, z) {
  const h = window.__playerHouse;
  if (!h || !window.__houseLocal) return 0;
  const l = window.__houseLocal(x, z);
  if (Math.abs(l[0]) < h.W / 2 && Math.abs(l[1]) < h.D / 2) return h.floorY || 0;
  return 0;
}
function houseDoorDist() {
  if (!houseDoorAt || !walkerObj) return 99;
  return Math.hypot(walkerObj.position.x - houseDoorAt.x, walkerObj.position.z - houseDoorAt.z);
}
function toggleHouseDoor() { houseDoorTarget = houseDoorTarget > 0.5 ? 0 : 1; }
function updateHouseDoor(dt) {
  if (garageDoor) {
    garageDoorT += (garageDoorTarget - garageDoorT) * Math.min(1, dt * 4);
    garageDoor.rotation.y = -garageDoorT * 1.55;
  }
  if (!houseDoorPivot) return;
  houseDoorAngle += (houseDoorTarget - houseDoorAngle) * Math.min(1, dt * 7);
  houseDoorPivot.rotation.y = -houseDoorAngle * 1.66;
}

/* ---------------- HUD ---------------- */
const ticksEl = $('ticks');
const NEEDLE_MIN = -120, NEEDLE_MAX = 120, SPEED_MAX = 280;
for (let v = 0; v <= SPEED_MAX; v += 20) {
  const a = (NEEDLE_MIN + (v / SPEED_MAX) * (NEEDLE_MAX - NEEDLE_MIN)) * Math.PI / 180;
  const major = v % 40 === 0;
  const r1 = 96, r2 = major ? 84 : 89;
  const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
  line.setAttribute('x1', 110 + Math.sin(a) * r1);
  line.setAttribute('y1', 118 - Math.cos(a) * r1);
  line.setAttribute('x2', 110 + Math.sin(a) * r2);
  line.setAttribute('y2', 118 - Math.cos(a) * r2);
  line.setAttribute('stroke', major ? 'rgba(255,255,255,.85)' : 'rgba(255,255,255,.45)');
  line.setAttribute('stroke-width', major ? '2.6' : '1.6');
  line.setAttribute('stroke-linecap', 'round');
  ticksEl.appendChild(line);
}

let hudAcc = 0;
/* transmission: automatic by default, manual on demand */
let transMode = 'auto';
let manualGear = 1;
const GEAR_TOPS = [0, 13, 24, 36, 50, 68];
function setTrans(mode) {
  transMode = mode;
  save.trans = mode;
  persist();
  const b = $('btnTrans');
  if (b) { b.textContent = mode === 'manual' ? 'يدوي' : 'أوتوماتيك'; b.classList.toggle('manual', mode === 'manual'); }
  const up = $('gearUp'), dn = $('gearDown');
  if (up) up.classList.toggle('hidden', mode !== 'manual');
  if (dn) dn.classList.toggle('hidden', mode !== 'manual');
  if (mode === 'auto') manualGear = 1;
  state.gear = '';
}
function shiftGear(d) {
  if (transMode !== 'manual') return;
  manualGear = Math.max(1, Math.min(5, manualGear + d));
  beep(d > 0 ? 660 : 520, 0.05);
  state.gear = '';
  updateHud(0.1);
}
if ($('btnTrans')) $('btnTrans').addEventListener('click', () => setTrans(transMode === 'manual' ? 'auto' : 'manual'));
if ($('gearUp')) $('gearUp').addEventListener('click', () => shiftGear(1));
if ($('gearDown')) $('gearDown').addEventListener('click', () => shiftGear(-1));
setTimeout(() => setTrans(save && save.trans === 'manual' ? 'manual' : 'auto'), 0);
function updateHud(dt) {
  hudAcc += dt;
  if (!updateHud._t || performance.now() - updateHud._t > 250) { updateHud._t = performance.now(); try { paintGtaHud(); } catch (e) {} }
  if (hudAcc < 0.05) return;
  hudAcc = 0;
  const kmh = Math.abs(state.speed) * 3.6;
  speedEl.textContent = String(Math.round(kmh));
  const a = NEEDLE_MIN + Math.min(kmh, SPEED_MAX) / SPEED_MAX * (NEEDLE_MAX - NEEDLE_MIN);
  if (needleEl) needleEl.setAttribute('transform', 'rotate(' + a + ' 110 118)');
  const g = transMode === 'manual'
    ? String(manualGear)
    : (state.speed < -0.4 ? 'R' : (state.speed < 0.4 ? 'N' : 'D'));
  if (g !== state.gear) {
    state.gear = g;
    gearEl.textContent = g;
    const gb = document.getElementById('gearBox');
    if (gb) gb.classList.toggle('rev', g === 'R');
  }
  wheelEl.style.transform = 'rotate(' + (state.steer * 125) + 'deg)';
  const lim = currentLevel.speedLimit || 60;
  if (kmh > lim + 2) limitEl.classList.add('over'); else limitEl.classList.remove('over');
  if (!beltOn && kmh > 15) $('btnBelt').classList.add('warn'); else $('btnBelt').classList.remove('warn');

  // rpm arc inside the dial + wiper overlay in cockpit only
  const cockpit = state.cam === 'cockpit';
  const rpm = gearBox.rpm;
  const frac = Math.max(0, Math.min(1, rpm / 7200));
  if (rpmArc) {
    rpmArc.style.strokeDashoffset = String(433.5 * (1 - frac));
    rpmArc.style.stroke = rpm > 6700 ? '#ff453a' : (rpm > 5500 ? '#ffb340' : '#57d0ff');
  }
  rpmTextEl.textContent = String(Math.round(rpm / 100) * 100);
  $('wiperfx').classList.toggle('on', wiperOn && cockpit);
}

/* ---------------- menu ---------------- */
const CARS = [
  { slug: 'ferrari', name: 'فيراري 458', cls: 'سوبركار', cat: 'رياضية', price: 0 },
  { slug: 'supercar', name: 'سوبركار', cls: 'سوبركار', cat: 'رياضية', price: 9000 },
  { slug: 'muscle-car', name: 'عضلات', cls: 'رياضية', cat: 'رياضية', price: 7000 },
  { slug: 'rally-car', name: 'رالي', cls: 'رياضية', cat: 'رياضية', price: 7500 },
  { slug: 'shabah', name: 'شبح', cls: 'سيدان فاخر', cat: 'فاخرة', price: 5600 },
  { slug: 'lexus', name: 'لكزس', cls: 'SUV فاخر', cat: 'فاخرة', price: 5200 },
  { slug: 'classic-coupe', name: 'كلاسيك كوبيه', cls: 'كلاسيك', cat: 'كلاسيك', price: 4800 },
  { slug: 'shas', name: 'شاص', cls: 'بيك أب', cat: 'بيك أب', price: 3800 },
  { slug: 'hilux', name: 'هيلكس', cls: 'بيك أب', cat: 'بيك أب', price: 0 },
  { slug: 'police-car', name: 'دورية', cls: 'خاصة', cat: 'خاصة', price: 6000 },
  { slug: 'delivery-van', name: 'فان توصيل', cls: 'نقل', cat: 'نقل', price: 3200 },
  { slug: 'city-bus', name: 'باص مدينة', cls: 'نقل', cat: 'شاحنات', price: 6200 },
  { slug: 'cement-mixer-truck', name: 'شاحنة خلاطة', cls: 'شاحنة', cat: 'شاحنات', price: 7400 },
  { slug: 'cruiser-motorcycle', name: 'دراجة كروزر', cls: 'دراجة', cat: 'دراجات', price: 2800 },
  { slug: 'sport-motorcycle', name: 'دراجة رياضية', cls: 'دراجة', cat: 'دراجات', price: 3400 },
  { slug: 'city-taxi', name: 'تاكسي', cls: 'سيدان', cat: 'سيدان', price: 2000 },
  { slug: 'hatchback', name: 'هاتشباك', cls: 'صغيرة', cat: 'صغيرة', price: 1500 },
];
const TAB_OF = { 'دراجات': 'bikes', 'شاحنات': 'trucks', 'نقل': 'trucks' };
function tabOf(car) { return TAB_OF[car.cat] || 'cars'; }
let bayTab = 'cars';
const SAVE_KEY = 'apex.save.v1';
function loadSave() {
  let s = null;
  try { s = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null'); } catch (e) { s = null; }
  if (!s || typeof s !== 'object') s = {};
  const out = {
    money: typeof s.money === 'number' && s.money >= 5000 ? s.money : 25000,
    owned: Array.isArray(s.owned) && s.owned.length ? s.owned : ['ferrari', 'hilux'],
    car: typeof s.car === 'string' ? s.car : 'hilux',
    stars: typeof s.stars === 'number' ? s.stars : 0,
    weapon: typeof s.weapon === 'string' ? s.weapon : 'pistol',
    char: typeof s.char === 'string' ? s.char : 'casual-walker',
    mpName: typeof s.mpName === 'string' ? s.mpName : '',
    weapons: (s.weapons && typeof s.weapons === 'object') ? s.weapons : { pistol: { owned: true } },
  };
  // every section (cars / bikes / trucks) must have at least one vehicle to drive from the start
  const byTab = {};
  for (const c of CARS) { const t = tabOf(c); (byTab[t] = byTab[t] || []).push(c); }
  for (const t in byTab) {
    if (byTab[t].some((c) => out.owned.indexOf(c.slug) >= 0)) continue;
    const pick = byTab[t].slice().sort((a, b) => a.price - b.price)[0];
    if (pick) out.owned.push(pick.slug);
  }
  return out;
}
let save = loadSave();
let carDirty = false;
function persist() { try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch (e) {} }
function money(n) { save.money = Math.max(0, save.money + n); persist(); renderGarage(); }
function carLabel() { const c = CARS.find((x) => x.slug === save.car); return c ? c.name : 'فيراري 458'; }


/* ---------------- missions: generated list with progressive unlocks ----------------
   Additive only: the menu does not read this yet (wired next run). Templates are the
   three hand-made levels, so missions reuse their scenes and no asset is added. */
const MISSION_TEMPLATES = [
  { id: 'city',  scene: 'city',  base: { type: 'collect', target: 10, limit: 0 },   reward: 350,  step: 4 },
  { id: 'coast', scene: 'coast', base: { type: 'time', target: 3, limit: 100 },     reward: 500,  step: 1 },
  { id: 'night', scene: 'night', base: { type: 'collect', target: 12, limit: 120 }, reward: 600,  step: 4 },
];
const MISSION_COUNT = 60;

function buildMissions() {
  const out = [];
  for (let i = 0; i < MISSION_COUNT; i++) {
    const t = MISSION_TEMPLATES[i % MISSION_TEMPLATES.length];
    const round = Math.floor(i / MISSION_TEMPLATES.length);
    const target = t.base.target + round * t.step;
    const limit = t.base.limit ? Math.max(t.base.limit - round * 6, Math.round(t.base.limit * 0.55)) : 0;
    const tpl = LEVELS.find((l) => l.id === t.scene) || { name: t.id };
    out.push({
      index: i,
      id: t.id + '-' + (round + 1),
      template: t.id,
      scene: t.scene,
      name: (i + 1) + '. ' + tpl.name,
      icon: t.id === 'coast' ? '🌅' : (t.id === 'night' ? '🌙' : '🏙️'),
      objective: { type: t.base.type, target: target, limit: limit },
      reward: t.reward + round * 200,
    });
  }
  return out;
}
const MISSIONS = buildMissions();

if (!save.done || typeof save.done !== 'object') save.done = {};
function missionDone(i) { return !!(MISSIONS[i] && save.done[MISSIONS[i].id]); }
function missionUnlocked(i) { return i === 0 || missionDone(i - 1); }
function payMission(i) {
  const m = MISSIONS[i];
  if (!m) return 0;
  if (!missionDone(i)) save.done[m.id] = true; // completing it also unlocks the next one
  save.money = Math.max(0, save.money + m.reward);
  persist();
  try { renderGarage(); } catch (e) {}
  return m.reward;
}
function missionComplete(i) {
  const m = MISSIONS[i];
  if (!m || missionDone(i)) return;
  save.done[m.id] = true;
  money(m.reward);
  persist();
}
window.__missions = () => MISSIONS.map((m, i) => ({ i: i, id: m.id, name: m.name, obj: m.objective, reward: m.reward, done: missionDone(i), open: missionUnlocked(i) }));


/* ---------------- missions screen (paged) ---------------- */
let missionPage = 0;
const MISSIONS_PER_PAGE = 6;
let pendingMission = null;

function missionObjectiveText(m) {
  const o = m.objective;
  if (o.type === 'collect') return 'اجمع ' + o.target + ' قطعة' + (o.limit ? ' في ' + o.limit + 'ث' : '');
  return 'وصل ' + o.target + ' نقاط' + (o.limit ? ' في ' + o.limit + 'ث' : '');
}
function renderMissions() {
  const grid = $('missionGrid');
  if (!grid) return;
  grid.innerHTML = '';
  const start = missionPage * MISSIONS_PER_PAGE;
  const firstOpen = MISSIONS.findIndex((m, i) => missionUnlocked(i) && !missionDone(i));
  for (let i = start; i < Math.min(start + MISSIONS_PER_PAGE, MISSIONS.length); i++) {
    const m = MISSIONS[i];
    const done = missionDone(i);
    const open = missionUnlocked(i);
    const b = document.createElement('button');
    b.className = 'mcell' + (done ? ' done' : '') + (!open ? ' locked' : '') + (i === firstOpen ? ' next' : '');
    b.innerHTML = '<div class="mt"><span class="mi">' + (m.icon || '🎯') + '</span>' + m.name + (done ? ' ✓' : (!open ? ' 🔒' : '')) + '</div>'
      + '<div class="mo">' + missionObjectiveText(m) + '</div>'
      + '<div class="mr">' + m.reward + ' ر.ي</div>';
    if (open) b.addEventListener('click', () => startMission(i));
    grid.appendChild(b);
  }
  const totalPages = Math.ceil(MISSIONS.length / MISSIONS_PER_PAGE);
  const doneCount = MISSIONS.filter((m, i) => missionDone(i)).length;
  if ($('mPage')) $('mPage').textContent = (missionPage + 1) + ' / ' + totalPages;
  if ($('missionProgress')) $('missionProgress').textContent = doneCount + ' / ' + MISSIONS.length + ' مكتملة';
  if ($('mPrev')) $('mPrev').classList.toggle('hidden', missionPage === 0);
  if ($('mNext')) $('mNext').classList.toggle('hidden', missionPage >= totalPages - 1);
}
function openMissions() { missionPage = 0; $('missions').classList.remove('hidden'); renderMissions(); }
async function startMission(i) {
  const m = MISSIONS[i];
  if (!m) return;
  pendingMission = i;
  state.levelIndex = Math.max(0, LEVELS.findIndex((l) => l.id === m.template));
  $('missions').classList.add('hidden');
  await startGame();
}
if ($('btnMissions')) $('btnMissions').addEventListener('click', () => { $('menu').classList.add('hidden'); openMissions(); });

/* ---------------- provinces screen ---------------- */
const PROV_INFO = {
  sanaa:    { n: 'صنعاء',   d: 'العاصمة · بيوت برجية وقمرية' },
  taiz:     { n: 'تعز',     d: 'المدينة القديمة · أزقة ضيقة' },
  aden:     { n: 'عدن',     d: 'الساحل · كورنيش وبيوت بحرية' },
  ibb:      { n: 'إب',      d: 'المرتفعات الخضراء' },
  hodeidah: { n: 'الحديدة', d: 'سهل تهامة · حر ورطوبة' },
  mukalla:  { n: 'المكلا',  d: 'حضرموت · ساحل وبحر' },
  dhamar:   { n: 'ذمار',    d: 'هضبة زراعية' },
  hajjah:   { n: 'حجة',     d: 'تهامة الشمالية' },
  saada:    { n: 'صعدة',    d: 'الشمال · جبال' },
  bayda:    { n: 'البيضاء', d: 'الوسط · مرتفعات' },
  jawf:     { n: 'الجوف',   d: 'الصحراء الشمالية' },
  marib:    { n: 'مأرب',    d: 'وادي سبأ والسد' },
  shabwa:   { n: 'شبوة',    d: 'الجنوب الشرقي' },
  abyan:    { n: 'أبين',    d: 'زنحبار والساحل' },
  lahj:     { n: 'لحج',     d: 'الحواشب' },
  dhale:    { n: 'الضالع',  d: 'الجنوب · جبال' },
  mahwit:   { n: 'المحويت', d: 'جبال غربية' },
  raymah:   { n: 'ريمة',    d: 'الجبال الوسطى' },
  amran:    { n: 'عمران',   d: 'شمال صنعاء' },
  socotra:  { n: 'سقطرى',   d: 'الجزيرة · محيط' },
  mahra:    { n: 'المهرة',  d: 'الشرق · الغيضة' },
};
function renderProvinces() {
  const g = $('provGrid');
  if (!g) return;
  g.innerHTML = CITY_SLUGS.map((slug) => {
    const info = PROV_INFO[slug] || { n: slug, d: '' };
    const on = slug === CITY_SLUG ? ' on' : '';
    return '<button class="provcard' + on + '" data-slug="' + slug + '">'
      + '<span class="pn">' + info.n + '</span><span class="pd">' + info.d + '</span></button>';
  }).join('');
  g.querySelectorAll('.provcard').forEach((b) => {
    b.addEventListener('click', () => {
      const slug = b.getAttribute('data-slug');
      if (slug === CITY_SLUG) { $('provinces').classList.add('hidden'); $('menu').classList.remove('hidden'); return; }
      const q = new URLSearchParams(location.search);
      q.set('city', slug);
      location.search = q.toString();   // reload into the chosen city
    });
  });
}
if ($('btnProvinces')) $('btnProvinces').addEventListener('click', () => {
  renderProvinces();
  $('menu').classList.add('hidden');
  $('provinces').classList.remove('hidden');
});
if ($('btnProvBack')) $('btnProvBack').addEventListener('click', () => {
  $('provinces').classList.add('hidden');
  $('menu').classList.remove('hidden');
});

if ($('mClose')) $('mClose').addEventListener('click', () => { $('missions').classList.add('hidden'); $('menu').classList.remove('hidden'); });
if ($('mNext')) $('mNext').addEventListener('click', () => { missionPage++; renderMissions(); });
if ($('mPrev')) $('mPrev').addEventListener('click', () => { missionPage = Math.max(0, missionPage - 1); renderMissions(); });

/* ---------------- 3D showroom garage ---------------- */
const PAINTS = [
  ['#f2f2f2', 'أبيض'], ['#111418', 'أسود'], ['#b3121b', 'أحمر'], ['#1b4fa8', 'أزرق'],
  ['#767b80', 'رمادي'], ['#c9a227', 'ذهبي'], ['#1f6b3a', 'أخضر'], ['#e0741c', 'برتقالي'],
];
const RIMS = [['#c9ccd1', 'فضي'], ['#c9a227', 'ذهبي'], ['#15181c', 'أسود']];
if (!save.paint) save.paint = '#b3121b';
if (!save.rim) save.rim = '#c9ccd1';

function applyLook(root) {
  root.traverse((o) => {
    if (!o.isMesh) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats) {
      if (!m || !m.name) continue;
      if (/^paint/i.test(m.name)) {
        m.color.set(save.paint);
        if (m.metalness !== undefined) { m.metalness = Math.max(m.metalness, 0.4); m.roughness = Math.min(m.roughness, 0.42); }
        if (m.clearcoat !== undefined) { m.clearcoat = 1; m.clearcoatRoughness = 0.04; }
      } else if (/^rim_paint/i.test(m.name)) {
        m.color.set(save.rim); m.metalness = 0.95; m.roughness = 0.24;
      } else if (/^rim_machined/i.test(m.name)) {
        m.color.set(0xdadde2); m.metalness = 1.0; m.roughness = 0.2;
      }
    }
  });
}

const EDITION = (typeof window !== 'undefined' && window.APEX_EDITION) || 'ali';
const PERSONAL = EDITION !== 'public';

const BAY_GAP = 3.95;
const bayX = (i) => (i - (CARS.length - 1) / 2) * BAY_GAP;
let srIdx = Math.max(0, CARS.findIndex((c) => c.slug === save.car));
if (PERSONAL) {
  // keep the player's default car in the middle of the parking row
  const mid = Math.floor(CARS.length / 2);
  const shift = mid - srIdx;
  if (shift) {
    const rot = CARS.slice();
    for (let i = 0; i < CARS.length; i++) CARS[i] = rot[(i - shift + CARS.length * 2) % CARS.length];
    srIdx = mid;
  }
}
let SR = null, srActive = false, srModel = null, srLoading = false, srToken = 0, srIdle = 0, srReady = false;

function initSR() {
  if (SR) return SR;
  const canvas = document.getElementById('showroom');
  const r = new THREE.WebGLRenderer({ canvas: canvas, antialias: true });
  r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
  r.outputColorSpace = THREE.SRGBColorSpace;
  r.toneMapping = THREE.ACESFilmicToneMapping;
  r.toneMappingExposure = 0.95;
  r.shadowMap.enabled = true;
  r.shadowMap.type = THREE.PCFSoftShadowMap;
  const sc = new THREE.Scene();
  sc.background = new THREE.Color(0x05070b);
  sc.fog = new THREE.Fog(0x05070b, 16, 34);
  const cam = new THREE.PerspectiveCamera(36, 16 / 9, 0.1, 200);

  const floor = new THREE.Mesh(new THREE.CircleGeometry(30, 72),
    new THREE.MeshStandardMaterial({ color: 0x05070a, metalness: 0.55, roughness: 0.45, envMapIntensity: 0.3 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  sc.add(floor);

  const disc = new THREE.Mesh(new THREE.CircleGeometry(4.6, 72),
    new THREE.MeshStandardMaterial({ color: 0x0a0d12, metalness: 0.92, roughness: 0.2, envMapIntensity: 0.55 }));
  disc.rotation.x = -Math.PI / 2;
  disc.position.y = 0.012;
  disc.receiveShadow = true;
  sc.add(disc);

  const ring = new THREE.Mesh(new THREE.RingGeometry(4.6, 4.72, 96),
    new THREE.MeshBasicMaterial({ color: 0xc9a227, transparent: true, opacity: 0.55, side: THREE.DoubleSide }));
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.014;
  sc.add(ring);

  // back wall with posters (rotated to face the default camera)
  const wallG = new THREE.Group();
  wallG.rotation.y = PERSONAL ? 0 : 0.8;
  sc.add(wallG);
  const wallMat = new THREE.MeshStandardMaterial({ color: PERSONAL ? 0xe4e4e0 : 0x14181f, metalness: 0.1, roughness: 0.85 });
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(58, 4.8), wallMat);
  wall.position.set(0, 2.35, -11.8);
  wallG.add(wall);
  const texL = new THREE.TextureLoader();
  const poster = (url, w, h, x, y, z, rotY) => {
    const g = new THREE.Group();
    const frame = new THREE.Mesh(new THREE.PlaneGeometry(w + 0.22, h + 0.22),
      new THREE.MeshStandardMaterial({ color: 0xc9a227, metalness: 0.9, roughness: 0.35, emissive: 0x3a2c07, emissiveIntensity: 0.6 }));
    g.add(frame);
    const img = new THREE.Mesh(new THREE.PlaneGeometry(w, h),
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.75, metalness: 0.0, emissive: 0xffffff, emissiveIntensity: 0.18 }));
    img.position.z = 0.012;
    texL.load(url, (t) => {
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 8;
      t.minFilter = THREE.LinearMipmapLinearFilter;
      t.generateMipmaps = true;
      img.material.map = t;
      img.material.emissiveIntensity = 0.26;
      img.material.needsUpdate = true;
    });
    g.add(img);
    g.position.set(x, y, z);
    g.rotation.y = rotY || 0;
    wallG.add(g);
    if (!PERSONAL || Math.abs(z + 11.8) < 0.3) {
      const spot = new THREE.SpotLight(0xfff0d0, 26, 12, 0.5, 0.7, 1.6);
      spot.position.set(x, y + 3.4, z + 2.6);
      spot.target.position.set(x, y, z);
      wallG.add(spot); wallG.add(spot.target);
    }
    return g;
  };
  // wall layout: [url, width, height, x] - centre poster is the hero (9:16)
  const BASE_Y = PERSONAL ? 0.62 : 2.3;
  const buildPosters = () => {
  if (PERSONAL) {
    // photo wall behind the bays: the approved family poster is the hero
    poster('assets/ui/poster-c.jpg', 1.16, 1.74, -2.55, BASE_Y + 0.87, -11.8, 0);
    poster('assets/ui/poster-family.jpg', 2.2, 3.3, 0, BASE_Y + 1.65, -11.8, 0);
    poster('assets/ui/poster-g2.jpg', 1.16, 1.54, 2.55, BASE_Y + 0.77, -11.8, 0);
    // left wall
    poster('assets/ui/poster-g3.jpg', 1.16, 1.54, -23.85, 2.35, -6.6, Math.PI / 2);
    poster('assets/ui/poster-b.jpg', 1.12, 1.98, -23.85, 2.45, -1.2, Math.PI / 2);
    // right wall
    poster('assets/ui/poster-g1.jpg', 1.16, 1.54, 23.85, 2.35, -6.6, -Math.PI / 2);
    poster('assets/ui/poster-a.jpg', 1.12, 1.98, 23.85, 2.45, -1.2, -Math.PI / 2);
  } else {
    poster('assets/ui/poster-title.jpg', 2.6, 2.0, -3.2, BASE_Y, -11.6, 0);
    poster('assets/ui/poster-title.jpg', 2.6, 2.0, 3.2, BASE_Y, -11.6, 0);
  }
  };
  setTimeout(buildPosters, 700);
  // gold APEX lettering on the wall
  const signC = document.createElement('canvas');
  signC.width = 1024; signC.height = 256;
  const gx = signC.getContext('2d');
  const grd = gx.createLinearGradient(0, 0, 0, 256);
  grd.addColorStop(0, '#fff2c4'); grd.addColorStop(0.5, '#d9b545'); grd.addColorStop(1, '#8a6c15');
  gx.fillStyle = grd; gx.font = 'bold 150px system-ui, sans-serif';
  gx.textAlign = 'center'; gx.textBaseline = 'middle';
  gx.letterSpacing = '22px';
  gx.fillText('SABA LAND', 512, 130);
  const signTex = new THREE.CanvasTexture(signC);
  signTex.colorSpace = THREE.SRGBColorSpace;
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(5.4, 1.35),
    new THREE.MeshBasicMaterial({ map: signTex, transparent: true, opacity: 0.9 }));
  sign.position.set(0, 4.35, -11.7);
  wallG.add(sign);

  if (PERSONAL) {
    // ---- real indoor parking garage ----
    const concMat = new THREE.MeshStandardMaterial({ color: 0xe9e9e4, metalness: 0.05, roughness: 0.8 });
    const concDark = new THREE.MeshStandardMaterial({ color: 0xd7d9d6, metalness: 0.08, roughness: 0.85 });
    const goldMat = new THREE.MeshStandardMaterial({ color: 0xc9a227, metalness: 0.95, roughness: 0.3, emissive: 0x2a1f05, emissiveIntensity: 0.5 });

    // concrete floor look
    ring.visible = false;
    disc.material.color.set(0xdadcd8);
    disc.material.metalness = 0.12;
    disc.material.roughness = 0.55;
    floor.material.color.set(0xd2d5d2);
    floor.material.metalness = 0.1;
    floor.material.roughness = 0.5;
    disc.material.color.set(0xd6d8d4);
    disc.material.metalness = 0.18;
    disc.material.roughness = 0.42;

    // painted parking bays + numbers overlay
    const pc = document.createElement('canvas');
    pc.width = 2048; pc.height = 1024;
    const px = pc.getContext('2d');
    px.clearRect(0, 0, 2048, 1024);
    const W2P = (x) => (x + 30) * (2048 / 60);
    const Z2P = (z) => (z + 13) * (1024 / 26);
    for (let i = 0; i < 5000; i++) {
      px.fillStyle = 'rgba(' + (150 + Math.random() * 60 | 0) + ',' + (152 + Math.random() * 60 | 0) + ',' + (150 + Math.random() * 60 | 0) + ',0.35)';
      const s2 = 2 + Math.random() * 9;
      px.fillRect(Math.random() * 2048, Math.random() * 1024, s2, s2);
    }
    const line = (x1, y1, x2, y2, col, w) => {
      px.strokeStyle = col; px.lineWidth = w; px.lineCap = 'butt';
      px.beginPath(); px.moveTo(x1, y1); px.lineTo(x2, y2); px.stroke();
    };
    const yFar = Z2P(-10.3), yNear = Z2P(-4.5);
    for (let i = 0; i < CARS.length; i++) {
      const cx = W2P(bayX(i));
      const hw = W2P(bayX(i) + 1.85) - cx;
      line(cx - hw, yFar, cx - hw, yNear, 'rgba(70,74,80,0.85)', 7);
      line(cx + hw, yFar, cx + hw, yNear, 'rgba(70,74,80,0.85)', 7);
      line(cx - hw, yNear, cx + hw, yNear, 'rgba(70,74,80,0.8)', 7);
      px.fillStyle = 'rgba(235,190,60,0.8)';
      px.font = 'bold 62px system-ui, sans-serif';
      px.textAlign = 'center';
      px.fillText(String(i + 1), cx, yNear + 74);
    }
    line(W2P(-29), Z2P(1.2), W2P(29), Z2P(1.2), 'rgba(235,190,60,0.35)', 6);
    for (let i = 0; i < 6; i++) {
      const bx = W2P(-26 + i * 10.4);
      line(bx, Z2P(1.6), bx, Z2P(8.4), 'rgba(90,94,100,0.35)', 6);
    }
    const paintTex = new THREE.CanvasTexture(pc);
    paintTex.colorSpace = THREE.SRGBColorSpace;
    const paint = new THREE.Mesh(new THREE.PlaneGeometry(60, 26),
      new THREE.MeshBasicMaterial({ map: paintTex, transparent: true, opacity: 0.9, depthWrite: false }));
    paint.rotation.x = -Math.PI / 2;
    paint.position.y = 0.02;
    wallG.add(paint);

    // low ceiling + neon strips
    const ceil = new THREE.Mesh(new THREE.PlaneGeometry(64, 46), concDark);
    ceil.position.set(0, 4.7, 5);
    ceil.rotation.x = Math.PI / 2;
    wallG.add(ceil);
    const tubeMat = new THREE.MeshBasicMaterial({ color: 0xf4f7ff });
    for (let i = 0; i < 3; i++) {
      for (let k = -4; k <= 4; k++) {
        const tube = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.09, 0.34), tubeMat);
        tube.position.set(k * 6.4, 4.6, -8.4 + i * 5.2);
        wallG.add(tube);
        const hous = new THREE.Mesh(new THREE.BoxGeometry(5.0, 0.16, 0.5), concDark);
        hous.position.set(k * 6.4, 4.68, -8.4 + i * 5.2);
        wallG.add(hous);
      }
    }
    for (const k of [-2, 0, 2]) {
      for (const zz of [-7.6, 0.6]) {
        const pl = new THREE.PointLight(0xeaf2ff, 34, 18, 2);
        pl.position.set(k * 9.5, 4.1, zz);
        wallG.add(pl);
      }
    }

    // concrete columns with painted numbers
    const numTex = (n) => {
      const c = document.createElement('canvas');
      c.width = 128; c.height = 128;
      const g2 = c.getContext('2d');
      g2.fillStyle = '#2a2c30'; g2.fillRect(0, 0, 128, 128);
      g2.fillStyle = '#e8e2c8'; g2.font = 'bold 92px system-ui, sans-serif';
      g2.textAlign = 'center'; g2.textBaseline = 'middle';
      g2.fillText(String(n), 64, 70);
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      return t;
    };
    const colPos = []; for (const cx of [-21.5, -13.2, 13.2, 21.5]) { colPos.push([cx, -3.9]); colPos.push([cx, 3.4]); }
    let ci = 0;
    for (const cp of colPos) {
      ci++;
      const col = new THREE.Mesh(new THREE.BoxGeometry(0.72, 4.7, 0.72), concMat);
      col.position.set(cp[0], 2.35, cp[1]);
      col.castShadow = true; col.receiveShadow = true;
      wallG.add(col);
      const base = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.28, 0.9), concDark);
      base.position.set(cp[0], 0.14, cp[1]);
      wallG.add(base);
      const band = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.16, 0.8), goldMat);
      band.position.set(cp[0], 1.05, cp[1]);
      wallG.add(band);
      const np = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.5),
        new THREE.MeshBasicMaterial({ map: numTex(ci), transparent: false }));
      np.position.set(cp[0] + (cp[0] < 0 ? 0.37 : -0.37), 2.35, cp[1]);
      np.rotation.y = cp[0] < 0 ? Math.PI / 2 : -Math.PI / 2;
      wallG.add(np);
    }

    // side + back walls, ramp opening on the right
    for (const sx of [-1, 1]) {
      const w = new THREE.Mesh(new THREE.PlaneGeometry(21.5, 4.8), concMat);
      w.position.set(sx * 11.2, 2.35, -1.2);
      w.rotation.y = -sx * Math.PI / 2;
      w.receiveShadow = true;
      wallG.add(w);
    }
    const bw = new THREE.Mesh(new THREE.PlaneGeometry(58, 4.8), concDark);
    bw.position.set(0, 2.35, 25);
    bw.rotation.y = Math.PI;
    wallG.add(bw);

    // ramp down at the back-right: dark opening + sloped slab + arrows
    const openG = new THREE.Mesh(new THREE.PlaneGeometry(5.4, 3.2),
      new THREE.MeshBasicMaterial({ color: 0x05070a }));
    openG.position.set(5.4, 1.6, 9.55);
    openG.rotation.y = Math.PI;
    wallG.add(openG);
    const ramp = new THREE.Mesh(new THREE.PlaneGeometry(5.2, 6.4), concMat);
    ramp.position.set(5.4, 0.02, 6.6);
    ramp.rotation.x = -Math.PI / 2 + 0.12;
    ramp.receiveShadow = true;
    wallG.add(ramp);
    for (let i = 0; i < 3; i++) {
      const ar = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 0.7),
        new THREE.MeshBasicMaterial({ color: 0xd8b23a, transparent: true, opacity: 0.75 }));
      ar.position.set(5.4, 0.09 - i * 0.12, 5.4 + i * 1.5);
      ar.rotation.x = -Math.PI / 2 + 0.12;
      wallG.add(ar);
    }
    // ceiling sign over the ramp
    const signC2 = document.createElement('canvas');
    signC2.width = 512; signC2.height = 160;
    const s2 = signC2.getContext('2d');
    s2.fillStyle = '#0d1013'; s2.fillRect(0, 0, 512, 160);
    s2.fillStyle = '#e8c65c'; s2.font = 'bold 74px system-ui, sans-serif';
    s2.textAlign = 'center'; s2.textBaseline = 'middle';
    s2.fillText('منحدر الخروج', 256, 86);
    const signTex2 = new THREE.CanvasTexture(signC2);
    signTex2.colorSpace = THREE.SRGBColorSpace;
    const exitSign = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 0.8),
      new THREE.MeshBasicMaterial({ map: signTex2 }));
    exitSign.position.set(5.4, 3.5, 9.5);
    exitSign.rotation.y = Math.PI;
    wallG.add(exitSign);

    // ---- a row of parking bays, one car per bay ----
    const bayGroup = new THREE.Group();
    window.__bayGroup = bayGroup;
    wallG.add(bayGroup);
    const baySigns = [];
    window.__baySigns = baySigns;
    const mkSign = (i) => {
      const c = document.createElement('canvas');
      c.width = 512; c.height = 160;
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2.7, 0.82),
        new THREE.MeshBasicMaterial({ map: tex, transparent: true }));
      mesh.position.set(bayX(i), 2.85, -11.2);
      wallG.add(mesh);
      baySigns[i] = { c: c, tex: tex, mesh: mesh };
      return mesh;
    };
    for (let i = 0; i < CARS.length; i++) mkSign(i);
    window.__paintBaySigns = () => {
      for (let i = 0; i < CARS.length; i++) {
        const S2 = baySigns[i]; if (!S2) continue;
        const c2 = CARS[i];
        const owned = save.owned.indexOf(c2.slug) >= 0;
        const active = save.car === c2.slug;
        const g2 = S2.c.getContext('2d');
        g2.clearRect(0, 0, 512, 160);
        g2.fillStyle = active ? 'rgba(24,20,10,0.92)' : 'rgba(14,15,18,0.88)';
        g2.fillRect(0, 0, 512, 160);
        g2.strokeStyle = active ? '#e8c14a' : 'rgba(200,200,200,0.45)';
        g2.lineWidth = active ? 8 : 4;
        g2.strokeRect(4, 4, 504, 152);
        g2.textAlign = 'center';
        g2.fillStyle = active ? '#f4d97a' : '#e9e9e9';
        g2.font = 'bold 52px system-ui, sans-serif';
        g2.fillText(c2.name.length > 22 ? c2.name.slice(0, 21) + '…' : c2.name, 256, 70);
        g2.fillStyle = active ? '#c9a227' : (owned ? '#8fd18f' : '#c9a227');
        g2.font = 'bold 40px system-ui, sans-serif';
        g2.fillText(active ? 'مختارة ✓' : owned ? 'مملوكة' : c2.price.toLocaleString('en-US') + ' ر.ي', 256, 126);
        S2.tex.needsUpdate = true;
      }
    };
    window.__paintBaySigns();

    const dracoP = new DRACOLoader().setDecoderPath('./lib/draco/');
    const ktx2P = new KTX2Loader().setTranscoderPath('./lib/basis/').detectSupport(r);
    const gLoader = new GLTFLoader().setDRACOLoader(dracoP).setKTX2Loader(ktx2P).setMeshoptDecoder(MeshoptDecoder);
    const parkCols = [0x9aa0a6, 0x1d2b45, 0x5a5f66, 0xb8bcc2, 0x2f5e3f, 0x6b1f22, 0x2a2c30, 0xd8d2c4];
    // lazy: only the bays near the selected car are loaded
    const parkLoaded = {};
    window.__parkLoaded = parkLoaded;
    const loadBayCar = (i) => {
      const carDef = CARS[i];
      if (!carDef || i === srIdx || parkLoaded[i]) return;
      if (tabOf(carDef) !== bayTab) return;
      parkLoaded[i] = 'loading';
      const url = carDef.slug === 'ferrari' ? 'assets/ferrari.glb' : 'assets/cars/' + carModelOf(carDef.slug) + '.glb';
      gLoader.load(url, (gltf) => {
        // the tab may have changed while this model was downloading
        if (tabOf(CARS[i]) !== bayTab) { delete parkLoaded[i]; return; }
        const pc2 = gltf.scene;
        pc2.updateWorldMatrix(true, true);
        const b = new THREE.Box3().setFromObject(pc2);
        const sz = new THREE.Vector3(); b.getSize(sz);
        if (sz.x > sz.z) pc2.rotation.y = -Math.PI / 2;
        pc2.updateWorldMatrix(true, true);
        const b2 = new THREE.Box3().setFromObject(pc2);
        const s2v = new THREE.Vector3(); b2.getSize(s2v);
        pc2.scale.setScalar((carLenOf(CARS[i].slug) - 0.1) / Math.max(s2v.x, s2v.z));
        pc2.updateWorldMatrix(true, true);
        const b3 = new THREE.Box3().setFromObject(pc2);
        const c3 = new THREE.Vector3(); b3.getCenter(c3);
        pc2.position.x -= c3.x; pc2.position.z -= c3.z; pc2.position.y -= b3.min.y;
        const holder = new THREE.Group();
        holder.add(pc2);
        holder.position.set(bayX(i), 0, -7.4);
        const parkCol = parkCols[i % parkCols.length];
        pc2.traverse((o) => {
          if (!o.isMesh) return;
          o.castShadow = false; o.receiveShadow = false;
          const mm = Array.isArray(o.material) ? o.material : [o.material];
          for (const m of mm) {
            if (!m || !m.name) continue;
            if (/^paint/i.test(m.name)) m.color.set(parkCol);
            else if (/^rim_paint/i.test(m.name)) { m.color.set(0x8d9298); m.metalness = 0.9; m.roughness = 0.3; }
          }
        });
        bayGroup.add(holder);
        parkLoaded[i] = holder;
      }, undefined, () => { delete parkLoaded[i]; });
    };
    window.__ensureBays = (center) => {
      if (params.get('nobays') === '1') { window.__parkedReady = true; return; }
      // the whole active tab, not just the neighbours: every car is on the floor from the first second
      const want = [];
      for (let i = 0; i < CARS.length; i++) {
        if (tabOf(CARS[i]) === bayTab) want.push(i);
      }
      for (const k of Object.keys(parkLoaded)) {
        const i = +k, h = parkLoaded[i];
        if (want.indexOf(i) < 0 && h && h !== 'loading') {
          bayGroup.remove(h);
          h.traverse((o) => { if (o.geometry && o.geometry.dispose) o.geometry.dispose(); });
          delete parkLoaded[i];
        }
      }
      for (const i of want) loadBayCar(i);
      window.__parkedReady = true;
    };
    window.__ensureBays(srIdx);
  }
  const hemi = new THREE.HemisphereLight(0x9fb6ff, 0x14161a, PERSONAL ? 1.0 : 0.45);
  sc.add(hemi);

  const key = new THREE.SpotLight(0xfff3dd, PERSONAL ? 170 : 340, 26, 0.7, 0.45, 1.6);
  key.position.set(PERSONAL ? 2.4 : 4.5, PERSONAL ? 4.3 : 9.5, PERSONAL ? 1.6 : 5.5);
  if (PERSONAL) { sc.add(key.target); window.__keyLight = key; }
  key.castShadow = true;
  key.shadow.mapSize.set(PERSONAL ? 512 : 1024, PERSONAL ? 512 : 1024);
  key.shadow.bias = -0.0009;
  key.shadow.camera.near = 1;
  key.shadow.camera.far = 34;
  sc.add(key);

  const fill = new THREE.SpotLight(0x9ec6ff, PERSONAL ? 80 : 130, 24, 0.85, 0.6, 1.5);
  fill.position.set(-6, PERSONAL ? 4.2 : 6.5, -3.5);
  sc.add(fill);
  if (PERSONAL) { sc.add(fill.target); window.__fillLight = fill; }

  const rimL = new THREE.PointLight(0xc9a227, 40, 16, 2);
  rimL.position.set(-3.4, 1.5, 4.6);
  sc.add(rimL);
  const rimR = new THREE.PointLight(0x6fa8ff, 30, 16, 2);
  rimR.position.set(3.6, 1.2, -4.4);
  sc.add(rimR);

  const pm = new THREE.PMREMGenerator(r);
  pm.compileEquirectangularShader();
  TL.load('assets/sky-day.jpg', (t) => {
    t.mapping = THREE.EquirectangularReflectionMapping;
    t.colorSpace = THREE.SRGBColorSpace;
    const env = pm.fromEquirectangular(t).texture;
    sc.environment = env;
    t.dispose();
    pm.dispose();
  }, undefined, () => {});

  const WIDE = params.get('wide') === '1';
  SR = { r: r, sc: sc, cam: cam, theta: WIDE ? 0 : 0.5, phi: WIDE ? 0.05 : 0.3,
    dist: WIDE ? 30 : 9.8, target: new THREE.Vector3(WIDE ? 0 : bayX(srIdx), WIDE ? 1.5 : 0.55, -7.4) };
  SR.wide = WIDE;
  if (WIDE) { cam.fov = 58; cam.updateProjectionMatrix(); }
  bindSRInput(canvas);
  return SR;
}

function moveGaragePlayer() {
  if (garagePlayer) { garagePlayer.position.x = bayX(srIdx) + 1.75; garagePlayer.position.z = -7.4; }
}

const TAB_DIST = { cars: 9.8, bikes: 10.6, trucks: 13.2 };
function srTabDist(tab) { return TAB_DIST[tab] || 9.8; }

function applyTab(tab) {
  bayTab = tab;
  const inTab = (i) => tabOf(CARS[i]) === tab;
  const signs = window.__baySigns || [];
  for (let i = 0; i < CARS.length; i++) {
    const s2 = signs[i];
    if (s2 && s2.mesh) s2.mesh.visible = inTab(i);
    const p2 = (window.__parkLoaded || {})[i];
    if (p2 && p2.isObject3D) p2.visible = inTab(i);
  }
  if (!inTab(srIdx)) {
    const first = CARS.findIndex((cc, ii) => inTab(ii));
    if (first >= 0) srIdx = first;
  }
  if (window.__ensureBays) window.__ensureBays(srIdx);
  renderGarage();
  // force the showroom model to the car of the new tab (it used to keep the old one on the floor)
  try { srLoadedSlug = null; srLoad(CARS[srIdx].slug); } catch (e) {}
  // snap the camera to the new tab's bay so the section opens on its own vehicle
  try {
    if (SR && SR.target) {
      SR.target.x = SR.wide ? 0 : bayX(srIdx);
      SR.target.z = -7.4;
      if (!SR.wide) SR.dist = srTabDist(tab);
    }
  } catch (e) {}
  moveGaragePlayer();
  document.querySelectorAll('.srtab').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
}

function openGarageScreen() {
  try {
    openGarageScreenInner();
  } catch (err) {
    const b = document.getElementById('errbox');
    if (b) { b.style.display = 'block'; b.textContent = 'خطأ في الجراج: ' + (err && err.message ? err.message : err); }
    console.error('garage open failed', err);
  }
}

function openGarageScreenInner() {
  srIdx = Math.max(0, CARS.findIndex((x) => x.slug === save.car));
  try { renderer.setPixelRatio(Math.min(1.35, window.devicePixelRatio || 1)); resize(); } catch (e) {}
  window.__garagePlayerReady = false;
  setTimeout(() => { try { spawnGaragePlayer(); } catch (e) {} }, 160);
  bayTab = tabOf(CARS[srIdx] || CARS[0]);
  try { if (SR && !SR.wide) SR.dist = srTabDist(bayTab); } catch (e) {}
  $('menu').classList.add('hidden');
  $('settings').classList.add('hidden');
  $('garage').classList.remove('hidden');
  srActive = true;
  initSR();
  srResize();
  renderGarage();
  srLoad(CARS[srIdx].slug);
  requestAnimationFrame(srFrame);
}

function closeGarageScreen() {
  srActive = false;
  $('garage').classList.add('hidden');
  $('menu').classList.remove('hidden');
}

function srResize() {
  if (!SR) return;
  const c = SR.r.domElement;
  const w = c.clientWidth || c.parentElement.clientWidth || 640;
  const h = c.clientHeight || c.parentElement.clientHeight || 360;
  SR.r.setSize(w, h, false);
  SR.cam.aspect = w / h;
  SR.cam.updateProjectionMatrix();
}

function srFrame() {
  if (!srActive || !SR) return;
  const S = SR;
  const cw = S.r.domElement.width || 1, chh = S.r.domElement.height || 1;
  if (Math.abs(S.cam.aspect - cw / chh) > 0.01) { S.cam.aspect = cw / chh; S.cam.updateProjectionMatrix(); }
  const wantFov = S.wide ? 58 : 36;
  if (S.cam.fov !== wantFov) { S.cam.fov = wantFov; S.cam.updateProjectionMatrix(); }
  window.__srInfo = () => ({ calls: S.r.info.render.calls, tris: S.r.info.render.triangles, tex: S.r.info.memory.textures, geo: S.r.info.memory.geometries, bays: window.__parkLoaded ? Object.keys(window.__parkLoaded).length : -1 });
  window.__camInfo = () => ({ pos: S.cam.position.toArray().map(v => +v.toFixed(2)), fov: S.cam.fov, aspect: +S.cam.aspect.toFixed(2), tgt: S.target.toArray().map(v => +v.toFixed(2)), dist: S.dist });
  const d = S.dist, ph = S.phi, th = S.theta;
  S.cam.position.set(
    S.target.x + d * Math.cos(ph) * Math.sin(th),
    S.target.y + d * Math.sin(ph),
    S.target.z + d * Math.cos(ph) * Math.cos(th));
  S.cam.lookAt(S.target);
  if (srModel && srIdle > 3.0 && !srDragNow) { S.theta += 0.0022; }
  const tx = S.wide ? 0 : bayX(srIdx);
  S.target.x += (tx - S.target.x) * 0.1;
  S.target.z += (-7.4 - S.target.z) * 0.1;
  const kl = window.__keyLight, fl = window.__fillLight;
  if (kl) {
    kl.position.x += (S.target.x + 1.8 - kl.position.x) * 0.1;
    kl.position.z += (-3.4 - kl.position.z) * 0.1;
    kl.target.position.set(S.target.x, 0.4, -7.4);
    kl.target.updateMatrixWorld();
  }
  if (fl) {
    fl.position.x += (S.target.x - 4.5 - fl.position.x) * 0.1;
    fl.target.position.set(S.target.x, 0.4, -7.4);
    fl.target.updateMatrixWorld();
  }
  const nowMs = (typeof performance !== 'undefined' ? performance.now() : Date.now());
  if (!S._last || nowMs - S._last > 30) { S._last = nowMs; S.r.render(S.sc, S.cam); }
  srIdle += 0.016;
  requestAnimationFrame(srFrame);
}

let srDragNow = false;
function bindSRInput(canvas) {
  let px = 0, py = 0, downT = 0, downX = 0, pinch = 0;
  const touches = {};
  const pos = (e) => (e.touches ? e.touches[0] : e);
  canvas.addEventListener('pointerdown', (e) => {
    srDragNow = true; srIdle = 0; px = e.clientX; py = e.clientY; downT = Date.now(); downX = e.clientX;
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!srDragNow) return;
    const dx = e.clientX - px, dy = e.clientY - py;
    px = e.clientX; py = e.clientY;
    SR.theta -= dx * 0.008;
    SR.phi = Math.max(-0.05, Math.min(0.95, SR.phi + dy * 0.005));
    srIdle = 0;
  });
  const up = (e) => {
    if (!srDragNow) return;
    srDragNow = false;
    const dt = Date.now() - downT, dx = (e.clientX || 0) - downX;
    if (dt < 320 && Math.abs(dx) > 90 && Math.abs(dx) > Math.abs(e.clientY ? 0 : 0)) srStep(dx < 0 ? 1 : -1);
  };
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', () => { srDragNow = false; });
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    SR.dist = Math.max(4.4, Math.min(11.5, SR.dist + Math.sign(e.deltaY) * 0.5));
    srIdle = 0;
  }, { passive: false });
  canvas.addEventListener('touchstart', (e) => {
    if (e.touches.length === 2) {
      pinch = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
      srDragNow = false;
    }
  }, { passive: true });
  canvas.addEventListener('touchmove', (e) => {
    if (e.touches.length === 2 && pinch) {
      const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
      SR.dist = Math.max(4.4, Math.min(11.5, SR.dist * (pinch / Math.max(1, d))));
      pinch = d; srIdle = 0;
      e.preventDefault();
    }
  }, { passive: false });
  canvas.addEventListener('touchend', () => { pinch = 0; });
}

function srClear() {
  if (!SR || !srModel) return;
  SR.sc.remove(srModel);
  srModel.traverse((o) => { if (o.geometry && o.geometry.dispose) o.geometry.dispose(); });
  srModel = null;
}

function srLoad(slug) {
  const S = initSR();
  srClear();
  srLoading = true;
  srReady = false;
  const my = ++srToken;
  const done = (gltf) => {
    if (my !== srToken) return;
    srLoading = false;
    if (!gltf) return;
    const car = gltf.scene;
    car.updateWorldMatrix(true, true);
    const bb = new THREE.Box3().setFromObject(car);
    const size = new THREE.Vector3(); bb.getSize(size);
    if (size.x > size.z) car.rotation.y = -Math.PI / 2;
    car.updateWorldMatrix(true, true);
    const bb2 = new THREE.Box3().setFromObject(car);
    const s2 = new THREE.Vector3(); bb2.getSize(s2);
    car.scale.setScalar(carLenOf(slug) / Math.max(s2.x, s2.z));
    car.updateWorldMatrix(true, true);
    const bb3 = new THREE.Box3().setFromObject(car);
    const c3 = new THREE.Vector3(); bb3.getCenter(c3);
    car.position.x -= c3.x;
    car.position.z -= c3.z;
    car.position.y -= bb3.min.y;
    car.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) { if (m) m.envMapIntensity = 1.15; }
    });
    applyLook(car);
    if (slug === 'ferrari') { try { splitCarDoor(car); } catch (e) {} }
    car.position.x += bayX(srIdx);
    car.position.z = -7.4;
    S.sc.add(car);
    srModel = car;
    srReady = true;
    window.__garageReady = true;
  };
  const draco = new DRACOLoader().setDecoderPath('./lib/draco/');
  if (slug === 'ferrari') {
    new GLTFLoader().setDRACOLoader(draco).load('assets/ferrari.glb', done, undefined, () => done(null));
  } else {
    const ktx2 = new KTX2Loader().setTranscoderPath('./lib/basis/').detectSupport(S.r);
    new GLTFLoader().setDRACOLoader(draco).setKTX2Loader(ktx2).setMeshoptDecoder(MeshoptDecoder)
      .load('assets/cars/' + carModelOf(slug) + '.glb', done, undefined, () => done(null));
  }
}

function srCurrent() { return CARS[Math.max(0, Math.min(CARS.length - 1, srIdx))]; }

function selectBay(idx) {
  srIdx = Math.max(0, Math.min(CARS.length - 1, idx));
  if (window.__ensureBays) window.__ensureBays(srIdx);
  renderGarage();
  moveGaragePlayer();
  beep(660, 0.05);
}

function srStep(dir) {
  srIdx = (srIdx + dir + CARS.length) % CARS.length;
  if (window.__ensureBays) window.__ensureBays(srIdx);
  renderGarage();
  moveGaragePlayer();
  beep(dir > 0 ? 700 : 560, 0.05);
}

if ($('btnRepair')) $('btnRepair').addEventListener('click', () => {
  const dmg = state.damage || 0;
  if (dmg <= 0) { toast('ما فيه ضرر'); return; }
  const cost = Math.round(150 + dmg * 600);
  if (save.money < cost) { toast('ما يكفي — يحتاج ' + cost + ' ر.ي'); beep(180, 0.1); return; }
  save.money -= cost;
  state.damage = 0;
  persist();
  renderGarage();
  toast('تم إصلاح السيارة');
  beep(880, 0.08);
});
if ($('btnGarage')) $('btnGarage').addEventListener('click', openGarageScreen);
if ($('btnGarageBack')) $('btnGarageBack').addEventListener('click', closeGarageScreen);

function renderGarage() {
  if (window.__paintBaySigns) window.__paintBaySigns();
  const rb = $('btnRepair');
  if (rb) {
    const d = Math.round((state.damage || 0) * 100);
    rb.textContent = d > 0 ? 'إصلاح ' + d + '% · ' + Math.round(150 + (state.damage || 0) * 600) + ' ر.ي' : 'السيارة سليمة';
    rb.classList.toggle('is-damaged', d > 0);
  }
  $('wallet').textContent = save.money.toLocaleString('en-US') + ' ر.ي';
  const c = srCurrent();
  $('srCarName').textContent = c.name;
  $('srCarClass').textContent = c.cls;
  const owned = save.owned.indexOf(c.slug) >= 0;
  const active = save.car === c.slug;
  const act = $('srAction');
  act.className = 'sr-action' + (active ? ' is-active' : owned ? '' : ' is-buy');
  act.textContent = active ? 'مختارة ✓' : owned ? 'اختيار' : c.price.toLocaleString('en-US') + ' ر.ي';
  act.dataset.slug = c.slug;

  const pw = $('paints');
  pw.innerHTML = '';
  for (const p of PAINTS) {
    const b = document.createElement('button');
    b.className = 'pdot' + (save.paint === p[0] ? ' on' : '');
    b.style.background = p[0];
    b.title = p[1];
    b.dataset.paint = p[0];
    pw.appendChild(b);
  }
  for (const p of RIMS) {
    const b = document.createElement('button');
    b.className = 'pdot rim' + (save.rim === p[0] ? ' on' : '');
    b.style.background = 'conic-gradient(#666 0 25%,' + p[0] + ' 0 50%,#666 0 75%,' + p[0] + ' 0)';
    b.title = 'جنوط ' + p[1];
    b.dataset.rim = p[0];
    pw.appendChild(b);
  }

  if (!srActive) return;
  if (srModel && srCurrent().slug === srLoadedSlug) { applyLook(srModel); return; }
  if (srLoading && srCurrent().slug === srLoadingSlug) return;
  srLoadingSlug = srCurrent().slug;
  srLoad(srCurrent().slug);
  srLoadedSlug = srCurrent().slug;
}
let srLoadedSlug = null, srLoadingSlug = null;

$('paints').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.paint) { save.paint = b.dataset.paint; }
  else if (b.dataset.rim) { save.rim = b.dataset.rim; }
  else return;
  persist(); renderGarage(); beep(520, 0.04);
});

$('srAction').addEventListener('click', () => {
  const c = srCurrent();
  const owned = save.owned.indexOf(c.slug) >= 0;
  if (save.car === c.slug) { beep(300, 0.05); return; }
  if (!owned) {
    if (save.money < c.price) { toast('ما يكفي'); beep(180, 0.1); return; }
    save.money -= c.price;
    save.owned.push(c.slug);
    beep(880, 0.09); toast('مبروك، صارت لك');
  } else { beep(660, 0.06); }
  save.car = c.slug;
  carDirty = true;
  persist(); renderGarage();
});
$('srPrev').addEventListener('click', () => srStep(-1));
$('srNext').addEventListener('click', () => srStep(1));

const thumbs = [
  'url(assets/thumbs/city.jpg) center/cover no-repeat',
  'url(assets/thumbs/coast.jpg) center/cover no-repeat',
  'url(assets/thumbs/night.jpg) center/cover no-repeat',
];
const levelsEl = $('levels');
LEVELS.forEach((lvl, i) => {
  const d = document.createElement('div');
  d.className = 'lvl' + (i === 0 ? ' on' : '');
  d.dataset.i = String(i);
  d.innerHTML =
    '<div class="thumb" style="background:' + thumbs[i] + '"></div>' +
    '<div class="nm">' + lvl.name + '</div>' +
    '<div class="ds">' + lvl.desc + '</div>' +
    '<div class="tag">' + lvl.tag + '</div>';
  d.addEventListener('click', () => {
    state.levelIndex = i;
    [...levelsEl.children].forEach((c) => c.classList.remove('on'));
    d.classList.add('on');
    beep(660, 0.06);
  });
  levelsEl.appendChild(d);
});

$('players').addEventListener('click', (e) => {
  const b = e.target.closest('.seg-btn');
  if (!b) return;
  state.players = parseInt(b.dataset.p, 10);
  [...$('players').children].forEach((c) => c.classList.remove('on'));
  b.classList.add('on');
});

/* ---------------- flow ---------------- */
async function startGame() {
  $('menu').classList.add('hidden');
  $('garage').classList.add('hidden');
  $('result').classList.add('hidden');
  $('handoff').classList.add('hidden');
  $('hud').classList.remove('hidden');
  state.phase = 'loading';
  state.turn = 1;
  state.scores = [0, 0];
  initAudio();
  if (carDirty) { disposeCar(); await buildCar(save.car); carBaseY = carRoot.position.y; carDirty = false; }
  await applyLevel(state.levelIndex);
  state.phase = 'playing';
  updateCamera(0, true);
  updateObjectiveHud();
  toast(currentLevel.name);
}

function openMenu() {
  state.phase = 'menu';
  $('hud').classList.add('hidden');
  $('result').classList.add('hidden');
  $('handoff').classList.add('hidden');
  $('menu').classList.remove('hidden');
  if (engGain) engGain.gain.setTargetAtTime(0.0001, actx.currentTime, 0.1);
}

function showResults(success) {
  const o = currentLevel.objective;
  let sub;
  if (state.players === 2) {
    const a = state.scores[0], b = state.scores[1];
    sub = 'اللاعب ١: ' + a + '  •  اللاعب ٢: ' + b + (a === b ? '  — تعادل' : '  — الفائز: اللاعب ' + (a > b ? '١' : '٢'));
  } else {
    sub = (success ? 'نتيجتك: ' : 'وصلت: ') + state.progress + ' / ' + o.target;
  }
  $('resTitle').textContent = success ? 'خلصت!' : 'انتهى الوقت';
  $('resSub').textContent = sub;
  if (state.players === 1) {
    // money comes from finishing the mission, not from what you picked up on the road
    const earn = success ? payMission(currentMission) : 0;
    if (earn > 0) $('resSub').textContent = sub + '\n+' + earn + ' ر.ي';
  }
  $('result').classList.remove('hidden');
  state.phase = 'results';
  beep(success ? 1200 : 220, 0.2);
}

function finishLevel(success) {
  if (state.phase !== 'playing') return;
  state.phase = 'done';
  state.scores[state.turn - 1] = state.progress;
  if (state.players === 2 && state.turn === 1) {
    $('handTitle').textContent = 'دور اللاعب ٢';
    $('handSub').textContent = 'اللاعب ١ وصل لـ ' + state.progress + '. مرّر الجوال واضغط جاهز';
    $('handoff').classList.remove('hidden');
  } else {
    showResults(success);
  }
}

$('btnStart').addEventListener('click', () => { initAudio(); startGame(); });
$('btnAgain').addEventListener('click', () => { startGame(); });
$('btnMenu').addEventListener('click', () => { openMenu(); });
$('btnHandoff').addEventListener('click', async () => {
  $('handoff').classList.add('hidden');
  state.turn = 2;
  state.phase = 'loading';
  await applyLevel(state.levelIndex);
  state.phase = 'playing';
  updateCamera(0, true);
  updateObjectiveHud();
  toast('دور اللاعب ٢');
});

const limitEl = $('limit');
const rpmArc = $('rpmArc');
const rpmTextEl = $('rpmText');
let impactShake = 0;
function syncCamUI() {
  const b = $('setCam');
  if (b) b.textContent = state.cam === 'chase' ? 'خارجية' : 'داخلية';
}
function openSettings() {
  if (state.phase === 'playing' || state.phase === 'paused') state.phase = 'paused';
  $('settings').classList.remove('hidden');
}
function closeSettings() {
  $('settings').classList.add('hidden');
  if (state.phase === 'paused') state.phase = 'playing';
}
$('btnResume').addEventListener('click', () => closeSettings());
$('btnToMenu').addEventListener('click', () => { $('settings').classList.add('hidden'); openMenu(); });
$('setSound').addEventListener('click', (e) => {
  soundOn = !soundOn;
  e.currentTarget.textContent = soundOn ? 'شغال' : 'صامت';
  e.currentTarget.classList.toggle('on', soundOn);
});
$('setCam').addEventListener('click', () => {
  if (!hasCockpit(save.car)) { state.cam = 'chase'; syncCamUI(); toast('هذي المركبة بدون كاميرا داخلية'); return; }
  state.cam = state.cam === 'chase' ? 'cockpit' : 'chase';
  syncCamUI();
});
$('setQuality').addEventListener('click', (e) => {
  qualityMode = (qualityMode + 1) % 3;
  const names = ['تلقائي', 'عالية', 'خفيفة'];
  e.currentTarget.textContent = names[qualityMode];
  if (qualityMode === 1) { renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2)); resize(); }
  if (qualityMode === 2) { renderer.setPixelRatio(1); resize(); }
  if (qualityMode === 0) { renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75)); resize(); }
});
let soundOn = true, qualityMode = 0;

/* ---- steering modes: wheel / buttons / tilt ---- */
let controlMode = 0;
const CONTROL_NAMES = ['دركسون', 'أزرار', 'إمالة'];
function applyControlMode() {
  const wheel = $('wheel');
  const arrows = document.querySelector('.arrows');
  if (wheel) wheel.style.display = (controlMode === 1 || controlMode === 2) ? 'none' : '';
  if (arrows) arrows.style.display = controlMode === 1 ? 'flex' : controlMode === 2 ? 'none' : '';
  const b = $('setControl');
  if (b) { b.textContent = CONTROL_NAMES[controlMode]; b.classList.toggle('on', controlMode === 1); }
  if (controlMode !== 2) input.steerDirect = null;
  save.control = controlMode;
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch (e) {}
}
if ($('setControl')) $('setControl').addEventListener('click', () => {
  controlMode = (controlMode + 1) % 3;
  applyControlMode();
  if (controlMode === 2 && window.DeviceOrientationEvent && typeof DeviceOrientationEvent.requestPermission === 'function') {
    DeviceOrientationEvent.requestPermission().catch(() => {});
  }
});
window.addEventListener('deviceorientation', (e) => {
  if (controlMode !== 2) return;
  const g = (e.gamma === null || e.gamma === undefined) ? 0 : e.gamma;
  input.steerDirect = Math.max(-1, Math.min(1, g / 24));
});
if (typeof save.control === 'number') { controlMode = save.control % 3; }
setTimeout(applyControlMode, 0);
const fpsEl = $('fps');
$('setFps').addEventListener('click', (e) => {
  showFps = !showFps;
  e.currentTarget.textContent = showFps ? 'ظاهر' : 'مخفي';
  e.currentTarget.classList.toggle('on', showFps);
  fpsEl.classList.toggle('hidden', !showFps);
});



/* ---------------- visible driver in the cabin ---------------- */
let driverBody = null;
function buildDriver() {
  if (!carRoot || driverBody) return;
  const g = new THREE.Group();
  const skin = new THREE.MeshStandardMaterial({ color: 0xc79a76, roughness: 0.75, metalness: 0.0 });
  // hands only: arms, shoulders and head never enter the cockpit frame
  const hands = [];
  for (const side of [-1, 1]) {
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.028, 12, 10), skin);
    hand.scale.set(0.95, 0.55, 1.55);     // flat palm that wraps the rim instead of a ball
    g.add(hand);
    hands.push(hand);
  }
  const shiftHand = new THREE.Mesh(new THREE.SphereGeometry(0.030, 12, 10), skin);
  shiftHand.scale.set(0.95, 0.8, 1.4);
  shiftHand.visible = false;
  g.add(shiftHand);
  g.userData.shiftHand = shiftHand;
  g.userData.hands = hands;
  g.userData.arms = [];
  world.add(g);
  driverBody = g;
  g.traverse((o) => { if (o.isMesh) { o.castShadow = false; o.frustumCulled = false; } });
}
const _drvV = new THREE.Vector3(), _drvDir = new THREE.Vector3(), _drvUp = new THREE.Vector3(0, 1, 0);
function syncDriverVisibility() {
  if (!driverBody) return;
  const on = (state.cam === 'cockpit' && state.mode === 'car');
  driverBody.visible = on;
  if (!on) return;
  // the rig rides with the camera; the hands are then placed on the real wheel rim each frame
  driverBody.position.copy(camera.position);
  driverBody.quaternion.copy(camera.quaternion);
  const ud = driverBody.userData;
  if (!ud.hands || ud.hands.length < 2) return;
  camera.updateMatrixWorld();
  let px = 0, py = -0.55, pz = -0.42;
  if (steerPivotWheel) {
    steerPivotWheel.getWorldPosition(_drvV);
    _drvV.applyMatrix4(new THREE.Matrix4().copy(camera.matrixWorld).invert());
    px = _drvV.x; py = _drvV.y; pz = _drvV.z;
  }
  const R = 0.155;
  const ang = -state.steer * 1.7;   // same angle the wheel itself turns by
  for (let i = 0; i < 2; i++) {
    const side = i === 0 ? -1 : 1;
    const bx = side * R * 0.95, by = R * 0.30;
    const hx = px + bx * Math.cos(ang) - by * Math.sin(ang);
    const hy = py + bx * Math.sin(ang) + by * Math.cos(ang);
    const hand = ud.hands[i];
    hand.position.set(hx, hy, pz + 0.006);   // in the wheel plane, so it grips the rim
    hand.rotation.z = ang;                // the hand turns with the rim
  }
  // the gear hand: drops onto the shifter for a moment on every shift
  if (ud.shiftHand) {
    const left = shiftUntil - performance.now();
    if (left > 0) {
      ud.shiftHand.visible = true;
      const t = 1 - Math.min(1, left / 520);
      const reach = Math.sin(Math.min(1, t * 1.6) * Math.PI * 0.5);
      ud.shiftHand.position.set(0.145 * reach, -0.44 + 0.05 * Math.sin(t * Math.PI), -0.30 - 0.04 * reach);
      ud.shiftHand.rotation.z = 0.25 * (1 - t);
    } else {
      ud.shiftHand.visible = false;
    }
  }
}
window.__input = input;

/* ---------------- weather: clear / cloudy / rain, cycles on its own ---------------- */
const WEATHER = { mode: 'clear', t: 0, next: 95 + Math.random() * 60, rain: null, rainCount: 1600 };
function buildRain() {
  if (WEATHER.rain) return;
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(WEATHER.rainCount * 3);
  for (let i = 0; i < WEATHER.rainCount; i++) {
    pos[i * 3] = (Math.random() - 0.5) * 60;
    pos[i * 3 + 1] = Math.random() * 22;
    pos[i * 3 + 2] = (Math.random() - 0.5) * 60;
  }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const mat = new THREE.PointsMaterial({ color: 0xd6e6f7, size: 0.34, transparent: true, opacity: 0.75, depthWrite: false, sizeAttenuation: true });
  WEATHER.rain = new THREE.Points(geo, mat);
  WEATHER.rain.frustumCulled = false;
  WEATHER.rain.visible = false;
  world.add(WEATHER.rain);
}
function applyWeather(mode, instant) {
  WEATHER.mode = mode;
  if (mode === 'rain') buildRain();
  if (WEATHER.rain) WEATHER.rain.visible = mode === 'rain';
  const lvl = currentLevel || {};
  const dim = mode === 'rain' ? 0.45 : (mode === 'cloudy' ? 0.78 : 1);
  try {
    if (scene.backgroundIntensity !== undefined) scene.backgroundIntensity = (lvl.bgI || 1) * dim;
    renderer.toneMappingExposure = (lvl.exposure || 0.9) * (mode === 'rain' ? 0.72 : (mode === 'cloudy' ? 0.9 : 1));
    if (scene.fog) {
      scene.fog.near = (lvl.fog ? lvl.fog[1] : 200) * (mode === 'rain' ? 0.45 : 1);
      scene.fog.far = (lvl.fog ? lvl.fog[2] : 900) * (mode === 'rain' ? 0.6 : 1);
    }
    if (typeof sun !== 'undefined' && sun) sun.intensity = (lvl.sunI || 2) * (mode === 'rain' ? 0.45 : (mode === 'cloudy' ? 0.8 : 1));
  } catch (e) {}
  if (!instant) toast(mode === 'rain' ? 'بدأ المطر' : (mode === 'cloudy' ? 'غائم' : 'صحو'));
}
function updateWeather(dt) {
  if (!currentLevel || !currentLevel.city) return;
  WEATHER.t += dt;
  if (WEATHER.rain && WEATHER.rain.visible) {
    const pos = WEATHER.rain.geometry.attributes.position;
    const arr = pos.array;
    const cx = state.pos.x, cz = state.pos.z;
    for (let i = 0; i < WEATHER.rainCount; i++) {
      arr[i * 3 + 1] -= (20 + (i % 7) * 2.2) * dt;
      if (arr[i * 3 + 1] < 0) {
        arr[i * 3 + 1] = 20 + Math.random() * 4;
        arr[i * 3] = cx + (Math.random() - 0.5) * 60;
        arr[i * 3 + 2] = cz + (Math.random() - 0.5) * 60;
      }
    }
    pos.needsUpdate = true;
  }
  if (WEATHER.t >= WEATHER.next) {
    WEATHER.t = 0;
    WEATHER.next = 95 + Math.random() * 60;
    const order = ['clear', 'cloudy', 'rain'];
    const i = order.indexOf(WEATHER.mode);
    applyWeather(order[(i + 1) % order.length]);
  }
}

/* ---------------- minimap ---------------- */
const mapCanvas = $('mapCanvas');
const mctx = mapCanvas.getContext('2d');
function drawMap() {
  const W = mapCanvas.width, H = mapCanvas.height;
  const RANGE = 260;
  const k = W / RANGE;
  const cx = state.pos.x, cz = state.pos.z;
  mctx.clearRect(0, 0, W, H);
  mctx.fillStyle = 'rgba(9,11,16,0.55)';
  mctx.fillRect(0, 0, W, H);
  const toX = (x) => (x - cx) * k + W / 2;
  const toY = (z) => (z - cz) * k + H / 2;
  if (currentLevel.city) {
    mctx.strokeStyle = 'rgba(150,160,175,0.5)';
    mctx.lineWidth = Math.max(3, 16 * k);
    for (const st of STREETS) {
      mctx.beginPath(); mctx.moveTo(toX(st), 0); mctx.lineTo(toX(st), H); mctx.stroke();
      mctx.beginPath(); mctx.moveTo(0, toY(st)); mctx.lineTo(W, toY(st)); mctx.stroke();
    }
  } else {
    mctx.strokeStyle = 'rgba(150,160,175,0.5)';
    mctx.lineWidth = Math.max(4, 14 * k);
    mctx.beginPath(); mctx.moveTo(toX(0), 0); mctx.lineTo(toX(0), H); mctx.stroke();
  }
  // traffic
  mctx.fillStyle = 'rgba(230,235,245,0.75)';
  for (const t of traffic) {
    mctx.beginPath(); mctx.arc(toX(t.mesh.position.x), toY(t.mesh.position.z), 2.6, 0, Math.PI * 2); mctx.fill();
  }
  // coins / checkpoints
  if (coinMesh) {
    mctx.fillStyle = '#ffcf3d';
    for (const c of coinData) {
      if (!c.alive) continue;
      mctx.beginPath(); mctx.arc(toX(c.pos.x), toY(c.pos.z), 3.4, 0, Math.PI * 2); mctx.fill();
    }
  }
  mctx.fillStyle = '#3fd8ff';
  for (const cp of checkpointObjs) {
    if (!cp.visible) continue;
    mctx.beginPath(); mctx.arc(toX(cp.position.x), toY(cp.position.z), 4.6, 0, Math.PI * 2); mctx.fill();
  }
  // car
  mctx.save();
  mctx.translate(W / 2, H / 2);
  mctx.rotate(-state.heading);
  mctx.fillStyle = '#ff3b30';
  mctx.beginPath();
  mctx.moveTo(0, -9); mctx.lineTo(6, 7); mctx.lineTo(0, 4); mctx.lineTo(-6, 7);
  mctx.closePath(); mctx.fill();
  mctx.restore();
}

/* ---------------- loop ---------------- */
function fovFor(aspect, baseH) {
  // keep a constant HORIZONTAL field of view so wide phones don't distort or shrink the view
  const hHalf = Math.tan(baseH * Math.PI / 360);
  const v = 2 * Math.atan(hHalf / Math.max(0.6, aspect)) * 180 / Math.PI;
  return Math.max(34, Math.min(78, v));
}

function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

let last = performance.now();
let frames = 0, fpsAcc = 0, fpsN = 0, qualityDropped = false;
let showFps = false, fpsShown = 0, fpsDispAcc = 0, fpsDispN = 0;
let hudTimer = 0, mapAcc = 0;


/* ---------------- diesel: pull up at a real OSM station, fill the tank, pay ----------------
   The first job in the life loop that closes: drive in, the button appears, the tank fills,
   the money goes down, and both survive a reload (save.fuelL / save.money). */
const FUEL_PRICE = { diesel: 233, petrol: 290 };   // Yemeni rials per litre
let fuelBtn = null, fuelNear = null;
function buildFuelJob() {
  if (fuelBtn) return;
  const b = document.createElement('button');
  b.id = 'btnFuel';
  b.textContent = '⛽ تعبئة';
  b.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);bottom:120px;z-index:60;' +
    'padding:13px 26px;border-radius:16px;border:0;background:#177a3d;color:#fff;' +
    'font:700 17px system-ui,-apple-system,sans-serif;display:none;box-shadow:0 6px 18px rgba(0,0,0,.45);';
  b.addEventListener('click', fillFuel);
  document.body.appendChild(b);
  fuelBtn = b;
}
function nearestFuelStation() {
  const list = window.__fuelStations || [];
  if (!list.length || !carRoot) return null;
  let best = null, bd = 1e9;
  for (const f of list) {
    const d = Math.hypot(f.x - carRoot.position.x, f.z - carRoot.position.z);
    if (d < bd) { bd = d; best = f; }
  }
  return best ? { st: best, d: bd } : null;
}
function updateFuelUI() {
  buildFuelJob();
  const n = state.mode === 'car' ? nearestFuelStation() : null;
  fuelNear = n && n.d < 18 ? n : null;
  if (!fuelBtn) return;
  if (!fuelNear) { if (fuelBtn.style.display !== 'none') fuelBtn.style.display = 'none'; return; }
  const miss = Math.max(0, (state.tankL || 80) - (state.fuelL || 0));
  const price = FUEL_PRICE[state.fuelType] || 2.5;
  fuelBtn.textContent = miss < 0.5 ? '⛽ التنك مليان'
    : '⛽ ' + (state.fuelType === 'diesel' ? 'ديزل' : 'بنزين') + ' ' + Math.round(miss) + ' ل · ' + Math.round(miss * price) + ' ر.ي';
  fuelBtn.style.display = 'block';
}
function fillFuel() {
  if (!fuelNear) { toast('قرّب من المحطة'); return; }
  if (state.tankL === undefined) { state.tankL = isPickupCar ? 80 : 65; state.fuelL = state.tankL * 0.85; state.fuelType = isPickupCar ? 'diesel' : 'petrol'; }
  const miss = Math.max(0, state.tankL - state.fuelL);
  if (miss < 0.5) { toast('التنك مليان'); return; }
  const price = FUEL_PRICE[state.fuelType] || 2.5;
  const canBuy = Math.floor(save.money / price);
  if (canBuy < 1) { toast('ما يكفي — يحتاج ' + Math.ceil(miss * price) + ' ر.ي'); beep(180, 0.1); return; }
  const litres = Math.min(miss, canBuy);
  const cost = Math.round(litres * price);
  save.money -= cost;
  state.fuelL = Math.min(state.tankL, state.fuelL + litres);
  save.fuelL = state.fuelL;
  save.tankL = state.tankL;
  persist();
  paintGtaHud();
  if ($('wallet')) $('wallet').textContent = save.money.toLocaleString('en-US') + ' ر.ي';
  toast('تعبئة ' + Math.round(litres) + ' ل ' + (state.fuelType === 'diesel' ? 'ديزل' : 'بنزين') + ' — ' + cost + ' ر.ي');
  beep(660, 0.09);
  updateFuelUI();
}
window.__fuelJob = () => ({
  near: fuelNear ? { name: fuelNear.st.name, d: +fuelNear.d.toFixed(1) } : null,
  litres: state.fuelL === undefined ? null : +state.fuelL.toFixed(1),
  tank: state.tankL, type: state.fuelType, price: FUEL_PRICE[state.fuelType],
  money: save.money, saved: save.fuelL
});
window.__fuelUpdate = updateFuelUI;


/* ---------------- delivery job: a real OSM shop's order, driven to a real address, paid ----------------
   Closes end to end: the pickup point is a shop that exists in the city data, the drop is a real
   building, and the reward lands in the same save the HUD reads. */
const JOB = { phase: 'none', from: null, to: null, reward: 0 };
let jobBtn = null, jobInfo = null;
function buildJobUI() {
  if (jobBtn) return;
  const b = document.createElement('button');
  b.id = 'btnJob';
  b.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);bottom:176px;z-index:60;' +
    'padding:13px 24px;border-radius:16px;border:0;background:#1b5fa8;color:#fff;' +
    'font:700 17px system-ui,-apple-system,sans-serif;display:none;box-shadow:0 6px 18px rgba(0,0,0,.45);';
  b.addEventListener('click', jobAction);
  document.body.appendChild(b);
  jobBtn = b;
  const i = document.createElement('div');
  i.id = 'jobInfo';
  i.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);top:62px;z-index:55;padding:7px 14px;' +
    'border-radius:12px;background:rgba(0,0,0,.55);color:#fff;font:600 14px system-ui;display:none;direction:rtl;';
  document.body.appendChild(i);
  jobInfo = i;
}
function newJob() {
  const shops = window.__shops || [];
  const B = (osmCity && osmCity.boxes) || [];
  if (!shops.length || !B.length || !carRoot) return;
  const p = carRoot.position;
  let from = null, bd = 1e9;
  for (const s of shops) {
    const d = Math.hypot(s[0] - p.x, s[1] - p.z);
    if (d > 35 && d < 280 && d < bd) { bd = d; from = s; }
  }
  if (!from) from = shops[0];
  let to = null, best = -1;
  for (const b of B) {
    if (!b || b.w < 5 || b.d < 5) continue;
    const d = Math.hypot(b.x - from[0], b.z - from[1]);
    if (d > 180 && d < 700 && d > best) { best = d; to = b; }
  }
  if (!to) to = B[0];
  JOB.from = { x: from[0], z: from[1] };
  JOB.to = { x: to.x, z: to.z };
  JOB.phase = 'pickup';
  JOB.reward = 3500 + Math.round(Math.max(0, best) * 2.2);   // 3,500-5,000 YER a run
}
function jobAction() {
  if (!carRoot || !JOB.from) return;
  const p = carRoot.position;
  if (JOB.phase === 'pickup') {
    if (Math.hypot(JOB.from.x - p.x, JOB.from.z - p.z) > 16) { toast('قرّب من الدكان'); return; }
    JOB.phase = 'drop';
    toast('خُذت الطلب — وصّله للعنوان');
    beep(720, 0.08);
  } else if (JOB.phase === 'drop') {
    if (Math.hypot(JOB.to.x - p.x, JOB.to.z - p.z) > 18) { toast('قرّب من البيت'); return; }
    save.money += JOB.reward;
    persist();
    paintGtaHud();
    if ($('wallet')) $('wallet').textContent = save.money.toLocaleString('en-US') + ' ر.ي';
    toast('وصلت الطلب — ' + JOB.reward + ' ر.ي');
    beep(880, 0.12);
    JOB.phase = 'none';
    JOB.readyAt = performance.now() + 2200;
    if (jobInfo) { jobInfo.style.display = 'none'; jobInfo.textContent = ''; }
    if (jobBtn) jobBtn.style.display = 'none';
  }
}
function updateJobUI() {
  buildJobUI();
  if (!carRoot || !jobBtn) return;
  if (JOB.phase === 'none') {
    if (jobInfo) { jobInfo.style.display = 'none'; jobInfo.textContent = ''; }
    if (jobBtn) jobBtn.style.display = 'none';
    if (performance.now() < (JOB.readyAt || 0)) return;
    newJob();
  }
  if (jobInfo) { jobInfo.style.display = 'none'; jobInfo.textContent = ''; }
  if (jobBtn) jobBtn.style.display = 'none';
  if (true) return;
  if (JOB.phase === 'none' || !JOB.from || !JOB.to) { jobBtn.style.display = 'none'; if (jobInfo) jobInfo.style.display = 'none'; return; }
  const p = carRoot.position;
  const tgt = JOB.phase === 'pickup' ? JOB.from : JOB.to;
  const d = Math.hypot(tgt.x - p.x, tgt.z - p.z);
  if (jobInfo) {
    jobInfo.style.display = 'block';
    jobInfo.textContent = (JOB.phase === 'pickup' ? 'خُذ الطلب من الدكان · ' : 'وصّل الطلب · ') + Math.round(d) + ' م · ' + JOB.reward + ' ر.ي';
  }
  if (d < 18 && state.mode === 'car') {
    jobBtn.style.display = 'block';
    jobBtn.textContent = JOB.phase === 'pickup' ? '📦 خُذ الطلب' : '📦 وصّل الطلب';
  } else jobBtn.style.display = 'none';
}
window.__job = () => ({
  phase: JOB.phase, reward: JOB.reward, money: save.money,
  from: JOB.from, to: JOB.to,
  dFrom: JOB.from && carRoot ? +Math.hypot(JOB.from.x - carRoot.position.x, JOB.from.z - carRoot.position.z).toFixed(1) : null,
  dTo: JOB.to && carRoot ? +Math.hypot(JOB.to.x - carRoot.position.x, JOB.to.z - carRoot.position.z).toFixed(1) : null
});
window.__jobUpdate = updateJobUI;


/* ---------------- water tanker: fill, drive, deliver, get paid ----------------
   Ali's own loop: a customer needs water, you fill the tanker, drive to the house, empty it, take the money.
   The fill point is the nearest real OSM fuel station (the city data has no water feature to anchor yet);
   the drop is a real building. */
const WATER = { phase: 'none', litres: 0, cap: 1000, from: null, to: null, reward: 0, cost: 450 };
let waterBtn = null;
function buildWaterUI() {
  if (waterBtn) return;
  const b = document.createElement('button');
  b.id = 'btnWater';
  b.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);bottom:232px;z-index:60;' +
    'padding:13px 24px;border-radius:16px;border:0;background:#166f8c;color:#fff;' +
    'font:700 17px system-ui,-apple-system,sans-serif;display:none;box-shadow:0 6px 18px rgba(0,0,0,.45);';
  b.addEventListener('click', waterAction);
  document.body.appendChild(b);
  waterBtn = b;
}
function newWaterRun() {
  const stations = window.__fuelStations || [];
  const B = (osmCity && osmCity.boxes) || [];
  if (!stations.length || !B.length || !carRoot) return;
  const p = carRoot.position;
  let from = stations[0], bd = 1e9;
  for (const s of stations) { const d = Math.hypot(s.x - p.x, s.z - p.z); if (d < bd) { bd = d; from = s; } }
  let to = null, best = -1;
  for (const b of B) {
    if (!b || b.w < 6 || b.d < 6) continue;
    const d = Math.hypot(b.x - from.x, b.z - from.z);
    if (d > 220 && d < 650 && d > best) { best = d; to = b; }
  }
  if (!to) return;
  WATER.from = { x: from.x, z: from.z };
  WATER.to = { x: to.x, z: to.z };
  WATER.reward = 2000 + Math.round(Math.max(0, best) * 2.0);
  WATER.phase = 'fill';
  WATER.litres = 0;
}
function waterAction() {
  if (!carRoot || !WATER.from) return;
  const p = carRoot.position;
  if (WATER.phase === 'fill') {
    if (Math.hypot(WATER.from.x - p.x, WATER.from.z - p.z) > 18) { toast('قرّب من نقطة التعبئة'); return; }
    if (save.money < WATER.cost) { toast('ما يكفي — التعبئة ' + WATER.cost + ' ر.ي'); beep(180, 0.1); return; }
    save.money -= WATER.cost;
    WATER.litres = WATER.cap;
    WATER.phase = 'deliver';
    persist(); paintGtaHud();
    if ($('wallet')) $('wallet').textContent = save.money.toLocaleString('en-US') + ' ر.ي';
    toast('الوايت امتلأ ١٠٠٠ لتر — ' + WATER.cost + ' ر.ي. وصّله للبيت');
    beep(700, 0.09);
  } else if (WATER.phase === 'deliver') {
    if (Math.hypot(WATER.to.x - p.x, WATER.to.z - p.z) > 20) { toast('قرّب من البيت'); return; }
    save.money += WATER.reward;
    persist(); paintGtaHud();
    if ($('wallet')) $('wallet').textContent = save.money.toLocaleString('en-US') + ' ر.ي';
    toast('وصلت الماء — ' + WATER.reward + ' ر.ي');
    beep(880, 0.12);
    WATER.phase = 'none';
    WATER.litres = 0;
    WATER.readyAt = performance.now() + 2200;
    if (waterBtn) { waterBtn.style.display = 'none'; waterBtn.textContent = ''; }
  }
}
function updateWaterUI() {
  buildWaterUI();
  if (!carRoot || !waterBtn) return;
  if (WATER.phase === 'none') {
    waterBtn.style.display = 'none';
    if (performance.now() < (WATER.readyAt || 0)) return;
    newWaterRun();
  }
  if (WATER.phase === 'none' || !WATER.from) { waterBtn.style.display = 'none'; return; }
  const p = carRoot.position;
  const tgt = WATER.phase === 'fill' ? WATER.from : WATER.to;
  const d = Math.hypot(tgt.x - p.x, tgt.z - p.z);
  if (d < 20 && state.mode === 'car') {
    waterBtn.style.display = 'block';
    waterBtn.textContent = WATER.phase === 'fill'
      ? '💧 عبّي الوايت · ' + WATER.cost + ' ر.ي'
      : '💧 وصّل الماء · ' + WATER.reward + ' ر.ي';
  } else waterBtn.style.display = 'none';
}
window.__water = () => ({
  phase: WATER.phase, litres: WATER.litres, reward: WATER.reward, cost: WATER.cost, money: save.money,
  dFrom: WATER.from && carRoot ? +Math.hypot(WATER.from.x - carRoot.position.x, WATER.from.z - carRoot.position.z).toFixed(1) : null,
  dTo: WATER.to && carRoot ? +Math.hypot(WATER.to.x - carRoot.position.x, WATER.to.z - carRoot.position.z).toFixed(1) : null,
  from: WATER.from, to: WATER.to
});
window.__waterUpdate = updateWaterUI;


/* ---------------- shop: buy bread, water, qat, food — money down, stock up ---------------- */
const GOODS = [
  { id: 'bread', name: 'خبز', price: 300 },
  { id: 'water', name: 'ماء', price: 200 },
  { id: 'qat', name: 'قات', price: 1000 },
  { id: 'food', name: 'أكل', price: 700 }
];
let shopBtn = null, shopAt = null;
function buildShopUI() {
  if (shopBtn) return;
  const b = document.createElement('button');
  b.id = 'btnShop';
  b.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);bottom:288px;z-index:60;' +
    'padding:13px 24px;border-radius:16px;border:0;background:#8a5a12;color:#fff;' +
    'font:700 17px system-ui,-apple-system,sans-serif;display:none;box-shadow:0 6px 18px rgba(0,0,0,.45);';
  b.addEventListener('click', shopBuy);
  document.body.appendChild(b);
  shopBtn = b;
}
function nearestShopPoint() {
  const shops = window.__shops || [];
  if (!shops.length || !carRoot) return null;
  const p = carRoot.position;
  let best = null, bd = 1e9;
  for (const s of shops) { const d = Math.hypot(s[0] - p.x, s[1] - p.z); if (d < bd) { bd = d; best = s; } }
  return best ? { x: best[0], z: best[1], d: bd } : null;
}
function updateShopUI() {
  buildShopUI();
  if (!shopBtn) return;
  const n = state.mode === 'car' ? nearestShopPoint() : null;
  shopAt = n && n.d < 16 ? n : null;
  if (!shopAt) { if (shopBtn.style.display !== 'none') shopBtn.style.display = 'none'; return; }
  const g = GOODS[(Math.abs(Math.round(shopAt.x + shopAt.z)) % GOODS.length)];
  shopBtn.dataset.good = g.id;
  shopBtn.textContent = '🛒 ' + g.name + ' · ' + g.price + ' ر.ي';
  shopBtn.style.display = 'block';
}
function shopBuy() {
  if (!shopAt) return;
  const g = GOODS.find((x) => x.id === shopBtn.dataset.good) || GOODS[0];
  if (save.money < g.price) { toast('ما يكفي — ' + g.name + ' ' + g.price + ' ر.ي'); beep(180, 0.1); return; }
  save.money -= g.price;
  save.inv = save.inv || {};
  save.inv[g.id] = (save.inv[g.id] || 0) + 1;
  persist(); paintGtaHud();
  if ($('wallet')) $('wallet').textContent = save.money.toLocaleString('en-US') + ' ر.ي';
  toast('اشتريت ' + g.name + ' — عندك ' + save.inv[g.id]);
  beep(620, 0.08);
}
window.__shop = () => ({ near: shopAt ? +shopAt.d.toFixed(1) : null, money: save.money, inv: save.inv || {}, good: shopBtn ? shopBtn.dataset.good : null });
window.__shopUpdate = updateShopUI;

// A new service worker takes over at once, but the open tab keeps running the old main.js.
// Without this reload every report about a fixed bug is about the previous build.
if (navigator.serviceWorker) navigator.serviceWorker.addEventListener('controllerchange', () => location.reload());

const FPS_ON = /[?&]fps=1/.test(location.search);
const fpsBox = FPS_ON ? (() => {
  const d = document.createElement('div');
  d.style.cssText = 'position:fixed;top:8px;left:8px;z-index:99;font:12px/1.4 monospace;color:#0f0;background:rgba(0,0,0,.6);padding:6px 8px;border-radius:6px;white-space:pre';
  document.body.appendChild(d);
  return d;
})() : null;
let fpsT = 0, fpsFrames = 0;

function loop(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  frames++;
  window.__frames = frames;
  if (fpsBox) {
    fpsFrames++; fpsT += dt;
    if (fpsT >= 0.5) {
      const info = renderer.info.render;
      fpsBox.textContent = 'fps ' + Math.round(fpsFrames / fpsT) +
        '\ncalls ' + info.calls + '\ntris ' + (info.triangles / 1000).toFixed(0) + 'k' +
        '\npx ' + renderer.getPixelRatio() +
        (performance.memory ? '\njs ' + Math.round(performance.memory.usedJSHeapSize / 1048576) + 'MB' : '');
      window.__perf = { fps: Math.round(fpsFrames / fpsT), calls: info.calls, tris: info.triangles, px: renderer.getPixelRatio() };
      fpsFrames = 0; fpsT = 0;
    }
  }

  if (state.mode === 'walk') { updateWalker(dt); state.speed *= 0.85; } else { stepPhysics(dt); }
  updateHouseDoor(dt);
  updateGearbox(dt);
  animateCar(dt);
  if (state.cam === 'cockpit' && mirrorMesh) {
    mirrorAcc += dt;
    if (mirrorAcc > 3) { mirrorAcc = 0; renderMirror(); }
    if (mirrorMat) mirrorMesh.material = mirrorMat;
  }
  updateTraffic(dt);
  if (trafficBlobs && trafficBlobs.instanceMatrix) trafficBlobs.instanceMatrix.needsUpdate = true;
  updateCoins(dt);
  updatePeds(dt);
  if (driftFX) {
    driftFX.update(dt, carP
      ? { x: carP.x, z: carP.z, yaw: carP.yaw, drift: carP.drift, speed: Math.hypot(carP.vLong, carP.vLat),
          hand: !!input.hand, gas: !!input.gas, tyreHeat: carP.tyreHeat }
      : { x: state.pos.x, z: state.pos.z, yaw: state.heading, drift: 0, speed: 0, hand: false, gas: false, tyreHeat: 0 });
  }
  updateDoor(dt);
  mpSend(dt);
  updateWeather(dt);
  if (!driverBody && carRoot && state.mode === 'car') { try { buildDriver(); } catch (e) {} }
  syncDriverVisibility();
  if (garagePlayerMixer) garagePlayerMixer.update(dt);
  if (state.phase === 'playing') {
    checkObjective();
    if (state.timeLimit > 0) {
      state.timeLeft -= dt;
      hudTimer += dt;
      if (hudTimer > 0.15) { hudTimer = 0; updateObjectiveHud(); }
      if (state.timeLeft <= 0) { state.timeLeft = 0; finishLevel(false); }
    }
  }
  // fuel: litres in the tank, slow burn (see FUEL below), never drains while parked
  if (state.fuelL === undefined) {
    state.tankL = isPickupCar ? 80 : 65;
    state.fuelType = isPickupCar ? 'diesel' : 'petrol';
    state.fuelL = typeof save.fuelL === 'number' ? Math.min(state.tankL, Math.max(0, save.fuelL)) : state.tankL * 0.85;
  }
  {
    const kmh = Math.abs(state.speed) * 3.6;
    const lPer100 = state.fuelType === 'diesel' ? 10.5 : 8.5;
    if (kmh > 0.5) state.fuelL -= (Math.abs(state.speed) * dt) * (lPer100 / 100000);
    else state.fuelL -= dt * 0.00005;          // idling: a rounding error, not a punishment
    if (state.fuelL < 0) state.fuelL = 0;
    state.fuel = state.fuelL / state.tankL;
    updateFuelUI();
    updateJobUI();
    updateWaterUI();
    updateShopUI();
  }
  const wantInterior = state.cam === 'cockpit';
  if (interiorGroup) {
    if (interiorGroup.visible !== wantInterior) interiorGroup.visible = wantInterior;
    if (intSteer) intSteer.rotation.z = state.steer * 2.2;
    gaugeT += dt;
    if (wantInterior && gaugeT > 0.22) {
      gaugeT = 0;
      drawGauges(Math.abs(state.speed) * 3.6, gearBox ? gearBox.rpm : 900, state.fuel === undefined ? 0.85 : state.fuel);
    }
  }
  if (carInteriorMeshes.length) {
    for (let i = 0; i < carInteriorMeshes.length; i++) {
      const m = carInteriorMeshes[i];
      if (m.userData.__hidden !== !wantInterior) { m.visible = wantInterior; m.userData.__hidden = !wantInterior; }
    }
  }
  cockpitClipPlane.constant = carRoot.position.y + 0.86;
  setCarClip(wantInterior);
  ensureCarLights();
  // In cockpit the exterior shell is hidden outright: the Kenney shell has its own dark
  // interior panel at 1.5 m that no clip plane catches, and it read as a black bar across
  // the middle of the screen. Wheels and mirrors live on carRoot, so they stay.
  if (carRoot && carRoot.userData.__shellHidden !== wantInterior) {
    carRoot.traverse((o) => {
      if (!o.isMesh || o.userData.__keep) return;
      const b = new THREE.Box3().setFromObject(o);
      if (wantInterior && b.max.y - carRoot.position.y > 1.40) { o.visible = false; o.userData.__h = 1; }
      else if (!wantInterior && o.userData.__h) { o.visible = true; o.userData.__h = 0; }
    });
    carRoot.userData.__shellHidden = wantInterior;
  }
  updateCamera(dt, false);
  if (state.phase === 'playing') { buildMiniMap(); drawMiniMap(dt); }
  if (headlightL) {
    const on = lightsOn === null ? !!window.__isNight : !!lightsOn;
    const lv = on ? (window.__isNight ? 150 : 60) : 0;
    headlightL.intensity = lv; if (headlightR) headlightR.intensity = lv;
    for (let i = 0; i < tailMats.length; i++) tailMats[i].opacity = on ? (i < 2 ? 0.75 : 0.85) : 0;
  }
  if ($('btnEngine')) {
    const stopped = state.mode === 'car' && Math.abs(state.speed) < 0.7;
    const wantShow = stopped && state.phase === 'playing';
    if ($('btnEngine').classList.contains('hidden') === wantShow) $('btnEngine').classList.toggle('hidden', !wantShow);
  }
  if (window.__eyeCam) {
    const e = window.__eyeCam;
    camera.position.set(e.x, e.y, e.z);
    camera.lookAt(e.tx, e.ty, e.tz);
  }
  if (osmCity && osmCity.updateLOD) osmCity.updateLOD(camera.position.x, camera.position.z, 320);
  {  // keep the shadow frustum on the player and the sun direction constant
    const p = (typeof carRoot !== 'undefined' && carRoot) ? carRoot.position : camera.position;
    sun.target.position.set(p.x, 0, p.z);
    sun.position.set(p.x + 55, 95, p.z + 38);
    sun.target.updateMatrixWorld();
  }
  if (window.__contactShadow) {
    const p = (typeof carRoot !== 'undefined' && carRoot) ? carRoot.position : camera.position;
    window.__contactShadow.position.set(p.x, 0.03, p.z);
    window.__contactShadow.rotation.z = -(state.heading || 0);
  }
  updateHud(dt);
  applyModeHud();
  mapAcc += dt;
  if (mapAcc > 0.18 && $('hudMap')) { mapAcc = 0; drawMap(); }
  window.__gtaAcc = (window.__gtaAcc || 0) + dt;
  if (window.__gtaAcc > 0.25) { window.__gtaAcc = 0; paintGtaHud(); }
  updateAudio();
  if (voiceCooldown > 0) voiceCooldown -= dt;
  updateStreetVoice(performance.now() / 1000, camera.position.x, camera.position.z);
  renderer.render(scene, camera);

  // fps readout
  fpsDispAcc += dt; fpsDispN++;
  if (fpsDispAcc > 0.5) {
    fpsShown = Math.round(fpsDispN / fpsDispAcc);
    fpsDispAcc = 0; fpsDispN = 0;
    if (showFps) { fpsEl.textContent = fpsShown + ' FPS'; }
    if (!window.__autoQ) window.__autoQ = { acc: 0, n: 0, level: 0, warm: 0, hi: 0 };
    const aq = window.__autoQ;
    aq.warm += dt;
    if (aq.warm > 12) { // skip shader compile / texture upload warm-up
      aq.acc += 1 / Math.max(0.001, dt); aq.n++;
      if (aq.n >= 60) {
        const avg = aq.acc / aq.n;
        aq.acc = 0; aq.n = 0;
        const caps = [0.8, 1.0, 1.25, 1.5];
        if (avg < 27 && aq.level > 0) {
          aq.level--; aq.hi = 0;
          renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, caps[aq.level]));
          if (aq.level >= 1) renderer.shadowMap.enabled = false;   // no shadow pass: the Tecno pays for every shadow triangle twice
          resize();
          toast('خفّضت الجودة عشان السرعة');
        } else if (avg > 45) {
          aq.hi++;
          if (aq.hi >= 4 && aq.level < 3) { // 4 windows ≈ 10 s above 45 fps
            aq.level++; aq.hi = 0;
            renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, caps[aq.level]));
            resize();
          }
        } else { aq.hi = 0; }
      }
    }
  }

  // adaptive quality for weaker phones
  fpsAcc += dt; fpsN++;
  if (!qualityDropped && fpsAcc > 2.5) {
    const fps = fpsN / fpsAcc;
    if (fps < 45) { qualityDropped = true; renderer.setPixelRatio(1); resize(); }
    if (fps < 32) { mirrorOff = true; } else if (fps > 48) { mirrorOff = false; }
    fpsAcc = 0; fpsN = 0;
  }
  if (srActive) { requestAnimationFrame(loop); return; }
  requestAnimationFrame(loop);
}


/* ---------------- pedestrians, on-foot mode, weapon ---------------- */
/* every pedestrian is one of the 14 CC0 rigged humans in assets/people (models.codelove.in) */
const PED_FILES = [
  'man-in-t-shirt', 'business-woman', 'teacher', 'hiker', 'female-mechanic',
  'man-base-character', 'judge', 'female-pilot', 'female-soldier', 'fisherman',
  'boxer', 'jungle-explorer', 'guitarist', 'elderly-woman',
];
// shirt / trouser tints so the crowd is not twelve copies of one man
const PED_LOOKS = [
  {}, { shirt: 0x2f4155 }, { shirt: 0x7a2f2a, pants: 0x2b2f38 }, { shirt: 0x1f3a4d },
  { shirt: 0xb5a642, pants: 0x35322c }, { shirt: 0x3f6b4a }, { shirt: 0x8d3b3b, pants: 0x23262b },
  { shirt: 0xdad6cc }, { shirt: 0x54506b }, { shirt: 0xc2c6cc, pants: 0x1f2229 },
];
function heroPath(slug) {
  // the player is a real rigged human from the CC0 character library, never a block figure
  return 'assets/people/' + (slug || 'casual-male') + '.glb';
}
const CHARS = [
  ['citizen_brian', 'شاب بتيشيرت'],
  ['citizen_james', 'شاب بهودي'],
  ['citizen_josh', 'مواطن بقميص'],
  ['worker_pete', 'عامل ورشة'],
  ['lawyer_joe', 'محامي'],
  ['clerk_martha', 'موظفة'],
];
let garagePlayer = null, garagePlayerMixer = null;
function spawnGaragePlayer() {
  if (garagePlayer) {
    try { world.remove(garagePlayer); } catch (e) {}
    try { if (SR && SR.sc) SR.sc.remove(garagePlayer); } catch (e) {}
    garagePlayer = null; garagePlayerMixer = null;
  }
  const file = charMeta(save.char) ? save.char : 'citizen_brian';
  charInstance(file, { clip: 'Idle_2_fbx' }, (o, mixer, actions) => {
    if (!o) return;
    o.position.set(bayX(srIdx) + 1.75, 0, -7.4);
    o.rotation.y = -Math.PI / 2;
    // the garage has its own scene (SR.sc); adding to `world` put the player in the city instead
    const gTarget = (SR && SR.sc) ? SR.sc : world;
    gTarget.add(o);
    garagePlayer = o;
    garagePlayerMixer = mixer;
    if (actions && actions.idle) actions.idle.play();
    window.__garagePlayerReady = true;
  });
}

function renderCharPicker() {
  const row = $('charRow');
  if (!row) return;
  row.innerHTML = '';
  for (const ch of CHARS) {
    const b = document.createElement('button');
    b.className = 'charbtn' + ((save.char || 'casual-walker') === ch[0] ? ' on' : '');
    b.textContent = ch[1];
    b.addEventListener('click', () => {
      save.char = ch[0];
      persist();
      renderCharPicker();
      spawnGaragePlayer();
      beep(720, 0.06);
      toast('شخصيتك: ' + ch[1]);
    });
    row.appendChild(b);
  }
}
const peds = [];
window.__pedArr = peds;
let walkerObj = null, walkerMixer = null, walkerAction = null, walkerGun = null;
let walkerIdle = null, walkerWalk = null, walkerWave = null;
let footSeq = null;         // scripted walk out of / into the car
let footMode = 'walk';      // walk | run | sneak | prone
const FOOT_SPEED = { walk: 1.6, run: 4.6, sneak: 1.1, prone: 0.8 };   // walk was 3.3 m/s: twice a human walk, which is what made the feet slide
function setFootMode(m) {
  footMode = m;
  for (const [id, mode] of [['btnRun', 'run'], ['btnSneak', 'sneak'], ['btnProne', 'prone']]) {
    const b = $(id);
    if (b) b.classList.toggle('on', m === mode);
  }
  if (!walkerObj) return;
  // procedural pose: the models only ship idle/walk/wave clips
  if (m === 'prone') {
    walkerObj.rotation.x = -Math.PI / 2;
    walkerObj.position.y = 0.32;
  } else if (m === 'sneak') {
    walkerObj.rotation.x = 0;
    walkerObj.scale.y = 0.78;
    walkerObj.position.y = 0;
  } else {
    walkerObj.rotation.x = 0;
    walkerObj.scale.y = 1;
    walkerObj.position.y = 0;
  }
  if (m !== 'prone' && m !== 'sneak') { walkerObj.rotation.x = 0; walkerObj.scale.y = 1; }
}
let autoEnterArmed = false; // true once the player has stepped away from the car
let walkerHeading = 0, walkerSpeed = 0;
let doorNode = null, doorAngle = 0, doorTarget = 0;
let flashMesh = null, flashT = 0;

let pedLoaderInst = null;
function pedLoader() {
  if (pedLoaderInst) return pedLoaderInst;
  const ktx2 = new KTX2Loader().setTranscoderPath('./lib/basis/').detectSupport(renderer);
  const draco = new DRACOLoader().setDecoderPath('./lib/draco/');
  pedLoaderInst = new GLTFLoader().setDRACOLoader(draco).setKTX2Loader(ktx2).setMeshoptDecoder(MeshoptDecoder);
  return pedLoaderInst;
}
initHumans(() => pedLoader());
initChars(() => pedLoader());
initDialogue();
initTouch();                    // on a phone the game had no way to walk at all               // NPC lines come from assets/dialogue.json, one bundle per job   // Mixamo lite pack: player + guards (real rifle clips, fingers, no plastic sheen)

/* ---------------- weapons: inventory, upgrades, models ---------------- */
const WEAPONS = [
  { id: 'pistol', name: 'مسدس', price: 0, dmg: 16, cd: 0.34, mag: 12, auto: false },
  { id: 'smg', name: 'رشاش', price: 2400, dmg: 13, cd: 0.09, mag: 30, auto: true },
  { id: 'rifle', name: 'بندقية', price: 3800, dmg: 32, cd: 0.15, mag: 20, auto: true },
  { id: 'sniper', name: 'قناصة', price: 6500, dmg: 80, cd: 0.85, mag: 5, auto: false },
];
const UP_KEYS = [['dmg', 'ضرر'], ['rof', 'سرعة'], ['mag', 'مخزن']];
const UP_MAX = 5;
function wDef(id) { return WEAPONS.find((w) => w.id === id) || WEAPONS[0]; }
function wSave(id) {
  if (!save.weapons) save.weapons = { pistol: { owned: true } };
  if (!save.weapons[id]) save.weapons[id] = { owned: false };
  return save.weapons[id];
}
function wOwned(id) { return !!wSave(id).owned; }
function wLvl(id, k) { const w = wSave(id); return w[k] || 0; }
function wStats(id) {
  const b = wDef(id);
  return {
    name: b.name, auto: b.auto,
    dmg: Math.round(b.dmg * (1 + 0.18 * wLvl(id, 'dmg'))),
    cd: b.cd / (1 + 0.12 * wLvl(id, 'rof')),
    mag: b.mag + 3 * wLvl(id, 'mag'),
  };
}
function upCost(id, k) { return Math.round(300 * Math.pow(1.65, wLvl(id, k))); }
let wAmmo = 12, wNextShot = 0, wReloading = 0;
function makeWeapon(id) {
  const g = new THREE.Group();
  const dark = new THREE.MeshStandardMaterial({ color: 0x191c1f, roughness: 0.48, metalness: 0.82 });
  const wood = new THREE.MeshStandardMaterial({ color: 0x4a3524, roughness: 0.82, metalness: 0.08 });
  const steel = new THREE.MeshStandardMaterial({ color: 0x2b2f34, roughness: 0.35, metalness: 0.95 });
  const add = (geo, mat, x, y, z, rx) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    if (rx) m.rotation.x = rx;
    m.castShadow = true;
    g.add(m);
    return m;
  };
  if (id === 'pistol') {
    add(new THREE.BoxGeometry(0.045, 0.075, 0.22), dark, 0, 0.01, 0.06);
    add(new THREE.CylinderGeometry(0.012, 0.012, 0.1, 8), steel, 0, 0.02, 0.19, Math.PI / 2);
    add(new THREE.BoxGeometry(0.038, 0.13, 0.05), dark, 0, -0.075, -0.02, -0.2);
  } else if (id === 'smg') {
    add(new THREE.BoxGeometry(0.05, 0.085, 0.34), dark, 0, 0.01, 0.06);
    add(new THREE.CylinderGeometry(0.014, 0.014, 0.16, 8), steel, 0, 0.02, 0.29, Math.PI / 2);
    add(new THREE.BoxGeometry(0.04, 0.2, 0.07), dark, 0, -0.12, 0.02, 0.1);
    add(new THREE.BoxGeometry(0.035, 0.11, 0.05), dark, 0, -0.07, -0.09, -0.2);
    add(new THREE.BoxGeometry(0.03, 0.04, 0.2), steel, 0, 0.065, 0.02);
  } else if (id === 'ak') {
    const wood2 = new THREE.MeshStandardMaterial({ color: 0x6b4322, roughness: 0.62, metalness: 0.05 });
    const steel2 = new THREE.MeshStandardMaterial({ color: 0x22262b, roughness: 0.38, metalness: 0.9 });
    add(new THREE.BoxGeometry(0.052, 0.075, 0.30), dark, 0, 0.005, 0.02);          // receiver
    add(new THREE.BoxGeometry(0.030, 0.030, 0.12), steel2, 0, 0.005, 0.20);        // receiver front
    add(new THREE.CylinderGeometry(0.012, 0.012, 0.30, 10), steel2, 0, 0.012, 0.40, Math.PI / 2);  // barrel
    add(new THREE.CylinderGeometry(0.016, 0.016, 0.20, 10), steel2, 0, 0.048, 0.24, Math.PI / 2);  // gas tube
    add(new THREE.BoxGeometry(0.048, 0.052, 0.18), wood2, 0, -0.002, 0.26);        // wooden handguard
    add(new THREE.BoxGeometry(0.030, 0.038, 0.16), wood2, 0, 0.046, 0.22);         // upper handguard
    add(new THREE.BoxGeometry(0.040, 0.16, 0.055), steel2, 0, -0.10, 0.035, 0.18); // magazine (curved)
    add(new THREE.BoxGeometry(0.038, 0.10, 0.05), steel2, 0, -0.14, 0.005, 0.42);  // magazine lower
    add(new THREE.BoxGeometry(0.034, 0.105, 0.048), wood2, 0, -0.075, -0.10, -0.28); // pistol grip
    add(new THREE.BoxGeometry(0.042, 0.062, 0.26), wood2, 0, -0.01, -0.22);        // stock
    add(new THREE.BoxGeometry(0.012, 0.045, 0.012), steel2, 0, 0.062, 0.545);      // front sight
    add(new THREE.CylinderGeometry(0.014, 0.014, 0.06, 8), steel2, 0, 0.012, 0.56, Math.PI / 2);  // muzzle
    add(new THREE.BoxGeometry(0.010, 0.010, 0.16), steel2, 0, 0.072, -0.02);       // top rail
  } else if (id === 'sniper') {
    add(new THREE.BoxGeometry(0.05, 0.08, 0.5), dark, 0, 0.01, 0.1);
    add(new THREE.CylinderGeometry(0.013, 0.013, 0.55, 8), steel, 0, 0.02, 0.58, Math.PI / 2);
    const scope = add(new THREE.CylinderGeometry(0.028, 0.028, 0.3, 10), steel, 0, 0.085, 0.12, Math.PI / 2);
    scope.material = new THREE.MeshStandardMaterial({ color: 0x14171a, roughness: 0.3, metalness: 0.9 });
    add(new THREE.BoxGeometry(0.05, 0.075, 0.26), wood, 0, -0.01, -0.24);
    add(new THREE.BoxGeometry(0.035, 0.12, 0.055), wood, 0, -0.085, -0.08, -0.22);
    add(new THREE.BoxGeometry(0.045, 0.16, 0.07), dark, 0, -0.11, 0.06, 0.1);
  } else {
    add(new THREE.BoxGeometry(0.055, 0.09, 0.5), dark, 0, 0.01, 0.1);
    add(new THREE.CylinderGeometry(0.016, 0.016, 0.4, 8), steel, 0, 0.02, 0.5, Math.PI / 2);
    add(new THREE.BoxGeometry(0.045, 0.16, 0.09), dark, 0, -0.11, 0, 0.18);
    add(new THREE.BoxGeometry(0.05, 0.075, 0.24), wood, 0, -0.005, -0.21);
    add(new THREE.BoxGeometry(0.04, 0.12, 0.055), wood, 0, -0.085, -0.07, -0.22);
  }
  return g;
}

function handNode(root) {
  // the CC0 rigs name the right hand bone "Fist.R"; three.js rigs use Hand_R / mixamorig:RightHand
  const pats = [/^fist\.?r$/i, /hand[_.]?r$/i, /right[_.]?hand/i, /hand.*r(ight)?/i];
  for (const re of pats) {
    let hit = null;
    root.traverse((o) => {
      if (hit) return;
      const nm = (o.name || '').replace(/^.*:/, '');
      if (re.test(nm)) hit = o;
    });
    if (hit) return hit;
  }
  return null;
}

let akModel = null, akState = 0, akQueue = [];
function loadAK(cb) {
  if (akState === 2) { cb(akModel); return; }
  if (cb) akQueue.push(cb);
  if (akState === 1) return;
  akState = 1;
  const d4 = new DRACOLoader().setDecoderPath('./lib/draco/');
  const k4 = new KTX2Loader().setTranscoderPath('./lib/basis/').detectSupport(renderer);
  const gl4 = new GLTFLoader().setDRACOLoader(d4).setKTX2Loader(k4).setMeshoptDecoder(MeshoptDecoder);
  gl4.load('assets/weapons/ak47.glb', (g) => {
    const o = g.scene;
    let bb = new THREE.Box3().setFromObject(o);
    let sz = bb.getSize(new THREE.Vector3());
    const longest = Math.max(sz.x, sz.y, sz.z) || 1;
    o.scale.setScalar(0.90 / longest);          // a real AK-47 is 0.88 m long
    o.updateMatrixWorld(true);
    const b2 = new THREE.Box3().setFromObject(o);
    const c2 = b2.getCenter(new THREE.Vector3());
    o.position.sub(c2);                          // centre it on the mount
    o.traverse((m) => { if (m.isMesh) { m.frustumCulled = false; m.castShadow = false; } });
    akModel = o; akState = 2;
    window.__akReady = true;
    const q = akQueue; akQueue = [];
    q.forEach((f) => f(o));
  }, undefined, (e) => { akState = 3; window.__akErr = String((e && e.message) || e); akQueue = []; });
}

/* Point the weapon's barrel along the character's forward without guessing a single angle.
 * The model's own barrel axis is unknown, so try all six candidate axes, measure how much of the
 * weapon's bounding box ends up lying along "forward", and keep the winner. The result is verified
 * with a dot product that is printed to window.__gunDot. */
const GUN_AXES = [[0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1], [1, 0, 0], [-1, 0, 0]];
function alignWeapon(mount, hand, model, root) {
  const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(root.quaternion).setY(0).normalize();
  const pq = new THREE.Quaternion();
  hand.getWorldQuaternion(pq);
  const pqInv = pq.clone().invert();
  let best = null;
  const tmpQ = new THREE.Quaternion();
  for (const a of GUN_AXES) {
    const axis = new THREE.Vector3(a[0], a[1], a[2]);
    tmpQ.setFromUnitVectors(axis, fwd);
    mount.quaternion.copy(pqInv).multiply(tmpQ);
    mount.updateWorldMatrix(true, true);
    const bb = new THREE.Box3().setFromObject(model);
    const sz = bb.getSize(new THREE.Vector3());
    const along = Math.abs(sz.x * fwd.x) + Math.abs(sz.y * fwd.y) + Math.abs(sz.z * fwd.z);
    if (!best || along > best.along) best = { a, along, sz: [sz.x, sz.y, sz.z] };
  }
  // the winning axis still has two directions; the muzzle is the THIN end, so measure the model's
  // cross-section at both ends and flip if the fat end (the stock) is the one pointing forward
  const rgt = new THREE.Vector3(1, 0, 0).applyQuaternion(root.quaternion).setY(0).normalize();
  const apply = (ax) => {
    const axis = new THREE.Vector3(ax[0], ax[1], ax[2]);
    tmpQ.setFromUnitVectors(axis, fwd);
    const tilt = new THREE.Quaternion().setFromAxisAngle(rgt, 0.14);
    mount.quaternion.copy(pqInv).multiply(tilt).multiply(tmpQ);
    mount.updateWorldMatrix(true, true);
  };
  apply(best.a);
  let muzzleAhead = true;
  try {
    const pts = [];
    const v = new THREE.Vector3();
    model.traverse((o) => {
      if (!o.isMesh || !o.geometry || !o.geometry.attributes.position) return;
      const pa = o.geometry.attributes.position;
      const step = Math.max(1, Math.floor(pa.count / 400));
      for (let i = 0; i < pa.count; i += step) { v.fromBufferAttribute(pa, i).applyMatrix4(o.matrixWorld); pts.push(v.clone()); }
    });
    if (pts.length > 40) {
      let lo = 1e9, hi = -1e9;
      for (const q of pts) { const d = q.dot(fwd); if (d < lo) lo = d; if (d > hi) hi = d; }
      const span = hi - lo || 1;
      let frontW = 0, frontN = 0, backW = 0, backN = 0;
      const c = new THREE.Vector3();
      const origin = new THREE.Vector3();
      mount.getWorldPosition(origin);
      for (const q of pts) {
        const d = (q.dot(fwd) - lo) / span;
        c.copy(q).sub(origin);
        c.addScaledVector(fwd, -c.dot(fwd));      // distance from the weapon's own axis line
        const rad = c.length();
        if (d > 0.82) { frontW += rad; frontN++; } else if (d < 0.18) { backW += rad; backN++; }
      }
      const front = frontN ? frontW / frontN : 1;
      const back = backN ? backW / backN : 0;
      muzzleAhead = front <= back;
      window.__gunEnds = [+front.toFixed(3), +back.toFixed(3)];
    }
  } catch (e) { window.__gunEndErr = String(e); }
  if (!muzzleAhead) { best.a = [-best.a[0], -best.a[1], -best.a[2]]; apply(best.a); }
  // Ali: "the weapon is inside the body" — carry it 24 cm in front of the palm so neither the stock
  // nor the receiver can intersect the torso
  try {
    const ws2 = new THREE.Vector3();
    hand.getWorldScale(ws2);
    const localFwd = fwd.clone().applyQuaternion(pqInv).multiplyScalar(0.24 / Math.max(0.02, ws2.x));
    mount.position.copy(localFwd);
  } catch (e) {}
  mount.updateWorldMatrix(true, true);
  const barrel = new THREE.Vector3(best.a[0], best.a[1], best.a[2]).applyQuaternion(mount.getWorldQuaternion(new THREE.Quaternion()));
  window.__gunDot = +barrel.dot(fwd).toFixed(3);
  window.__gunAxis = best.a.join(',');
  window.__gunBox = best.sz.map((n) => +n.toFixed(2));
  return best;
}

function attachGun(root) {
  const hand = handNode(root);
  const gun = new THREE.Group();          // stable handle: the model inside can be swapped
  gun.name = 'heldWeapon';
  gun.add(makeWeapon('ak'));              // procedural AK while the GLB streams in
  if (!hand) {
    root.add(gun);
    gun.position.set(0.26, 1.08, 0.16);
    return gun;
  }
  root.updateMatrixWorld(true);
  const ws = new THREE.Vector3();
  hand.getWorldScale(ws);
  const k = 1 / Math.max(0.02, ws.x);
  const mount = new THREE.Group();
  mount.scale.setScalar(k);
  mount.name = 'gunMount';
  mount.add(gun);
  hand.add(mount);
  window.__gunMount = mount;
  window.__gunBone = hand.name;
  root.userData.gunMount = mount;
  const isChar = !!(root.userData && root.userData.id);
  const grip = () => {
    if (!isChar) { alignWeapon(mount, hand, gun, root); return; }
    const dp = (() => { const m = /[?&]grip=([0-9.]+)/.exec(location.search); return m ? parseFloat(m[1]) : 1.1; })();
    charGripGun(root, gun, mount, hand, { drop: dp });
    window.__regrip = (d) => charGripGun(root, gun, mount, hand, { drop: d });   // retune the grip live
  };
  grip();                                   // orient the procedural stand-in first
  loadAK((model) => {
    gun.clear();
    gun.add(model);
    // closed-loop size fix: whatever the rig's bone scale turns out to be, the rifle must render 0.90 m
    try {
      mount.updateWorldMatrix(true, true);
      const bb = new THREE.Box3().setFromObject(gun);
      const sz = bb.getSize(new THREE.Vector3());
      const longest = Math.max(sz.x, sz.y, sz.z) || 1;
      if (longest > 0.01) mount.scale.multiplyScalar(0.90 / longest);
    } catch (e) { window.__gunSizeErr = String(e); }
    grip();
    window.__gunModel = 'ak47.glb';
  });
  return gun;
}

function spawnPed(i) {
  const plist = charPeds();
  const file = plist.length ? plist[i % plist.length].id : null;
  if (!file) return;
  charInstance(file, { clip: 'Walking' }, (o, mixer, actions) => {
    if (!o) return;
    const axis = (i % 2 === 0) ? 'x' : 'z';
    const line = STREETS[i % STREETS.length];
    const off = ((i % 4) < 2 ? -1 : 1) * (8.2 + (i % 3) * 0.7);
    const dir = Math.random() < 0.5 ? 1 : -1;
    const t = -46 + (i % 12) * 8 + Math.random() * 3;
    const ped = { obj: o, axis, line, off, dir, speed: 1.05 + Math.random() * 0.6, mixer, gun: null };
    if (i >= 24) {
      // cluster around the city-centre start so pedestrians are always in view
      const a = (i - 24) * (Math.PI * 2 / 8) + 0.35;
      o.position.set(Math.sin(a) * 10.5, 0, Math.cos(a) * 10.5);
      o.rotation.y = a + Math.PI;
      ped.axis = 'z'; ped.line = 0; ped.off = 0;
    } else if (axis === 'x') { o.position.set(t, 0, line + off); o.rotation.y = dir > 0 ? Math.PI / 2 : -Math.PI / 2; }
    else { o.position.set(line + off, 0, t); o.rotation.y = dir > 0 ? 0 : Math.PI; }
    const w = actions && actions['Walking'];
    if (w) { ped.walk = w; w.timeScale = ped.speed / 1.35; }
    world.add(o);
    peds.push(ped);
  });
}
function spawnPeds(n) { for (let i = 0; i < n; i++) spawnPed(i); }
function spawnSouqPeds() {
  const C = window.__souqC;
  if (!C) return;
  for (let i = 0; i < 6; i++) {
    const plist = charPeds();
    if (!plist.length) return;
    const file = plist[(i + 2) % plist.length].id;
    charInstance(file, { clip: 'Walking' }, (o, mixer, actions) => {
      if (!o) return;
      const dir = i % 2 === 0 ? 1 : -1;
      const lane = C.lane - 1.9;
      o.position.set(C.x + (i % 2 === 0 ? -lane : lane), 0, C.z - 18 + i * 7);
      o.rotation.y = dir > 0 ? 0 : Math.PI;
      const ped = { obj: o, axis: 'z', line: C.x, off: 0, dir, speed: 0.9 + Math.random() * 0.5, mixer, gun: null, lane: { min: C.z - 22, max: C.z + 22 } };
      const w = actions && actions['Walking'];
      if (w) { ped.walk = w; w.timeScale = ped.speed / 1.35; }
      world.add(o);
      peds.push(ped);
    });
  }
}

window.__stepPeds = (dt, n) => { for (let i = 0; i < (n || 1); i++) updatePeds(dt || 0.05); return peds.length; };
function updatePeds(dt) {
  const px = walkerObj ? walkerObj.position.x : 0, pz = walkerObj ? walkerObj.position.z : 0;
  for (const p of peds) {
    if (p.standing) { if (p.mixer) p.mixer.update(dt); continue; }   // people waiting at the kerb do not walk
    const d = p.speed * p.dir * dt;
    // far figures cost nothing: hidden past PED_CULL, and their mixer only ticks every 4th frame
    const dist = Math.hypot(p.obj.position.x - px, p.obj.position.z - pz);
    p.obj.visible = dist < PED_CULL;
    if (dist > PED_FAR) { p._farTick = ((p._farTick || 0) + 1) % 4; if (p._farTick) continue; }
    if (p.path) {
      // turn around at the ends: pathAt wraps modulo the path length, which teleported a figure
      // from one end of the map to the other the moment it reached the last point
      const total = p.cum[p.cum.length - 1] || 0;
      if (p.d > total - 2) p.dir = -1; else if (p.d < 2) p.dir = 1;
      p.d += p.dir * p.speed * dt;
      const s2 = pathAt(p.path, p.cum, p.d, p.sample);
      const lx = -s2.dz * p.lane, lz = s2.dx * p.lane;
      p.obj.position.set(s2.x + lx, 0, s2.z + lz);
      p.obj.rotation.y = Math.atan2(s2.dx * p.dir, s2.dz * p.dir);
      if (p.mixer) p.mixer.update(dt);
      continue;
    }
    if (p.lane) {
      p.obj.position.z += d;
      if (p.obj.position.z > p.lane.max) { p.dir = -1; p.obj.rotation.y = Math.PI; }
      else if (p.obj.position.z < p.lane.min) { p.dir = 1; p.obj.rotation.y = 0; }
      if (p.mixer) p.mixer.update(dt);
      continue;
    }
    if (p.axis === 'x') {
      p.obj.position.x += d;
      if (p.obj.position.x > 158) p.obj.position.x = -158;
      else if (p.obj.position.x < -158) p.obj.position.x = 158;
    } else {
      p.obj.position.z += d;
      if (p.obj.position.z > 158) p.obj.position.z = -158;
      else if (p.obj.position.z < -158) p.obj.position.z = 158;
    }
    if (p.mixer) p.mixer.update(dt);
  }
  streamPeds(dt);
  if (walkerObj && window.__hotelManifest) updateHotels(dt, walkerObj.position);
  updateJet(dt, camera, walkerObj && walkerObj.position);
  if (!window.__parkedDone && window.__playerHouse && window.__jetHome) {
    window.__parkedDone = 1;
    parkPalaceCars(world);            // the yard was empty: four cars standing in front of the gate
    paintApron(world, window.__jetHome);
  }
  for (const t of traffic) {
    if (!t.veh) continue;
    t.veh.group.position.copy(t.mesh.position);
    t.veh.group.rotation.y = t.mesh.rotation.y;
    VEH.updateVehicle(t.veh, dt, t.speed || 6, 0);
  }
  if (walkerMixer) walkerMixer.update(dt);
  for (let i = 0; i < liveMixers.length; i++) liveMixers[i].update(dt);   // guards and hosts were left in a T-pose: nothing ever advanced their mixers
  dialogueTick(dt, performance.now());
  if (walkerObj) humanApplyHold(walkerObj);
  // palace guards stand still: relax their arms and level the head once per frame
  if (window.__guards && window.__guards.length) {
    for (const gd of window.__guards) { if (!gd.userData || !gd.userData.id) humanRelax(gd); }   // Mixamo guards pose from their own clips
  }
  if (wReloading > 0) {
    wReloading -= dt;
    if (wReloading <= 0) { wAmmo = wStats(save.weapon).mag; }
  }
  if (tracerT > 0) {
    tracerT -= dt;
    if (tracerMesh && tracerT <= 0) tracerMesh.visible = false;
  }
  if (flashT > 0) {
    flashT -= dt;
    if (flashMesh) {
      flashMesh.visible = flashT > 0;
      flashMesh.scale.setScalar(0.12 + Math.max(0, 0.35 - flashT) * 1.2);
    }
  }
}

let walkerLimbs = null, walkPhase = 0;

function buildPlaceholderWalker() {
  if (walkerObj) return walkerObj;
  const M = (c, r = 0.85, m = 0) => new THREE.MeshStandardMaterial({ color: c, roughness: r, metalness: m });
  const skinM = M(0x8d6448, 0.8);
  const thobeM = M(0xf4efe3, 0.96);
  const jacketM = M(0x2f4155, 0.92);      // tee sleeve
  const trouserM = M(0x33465e, 0.94);     // jeans
  const maawazM = M(0x1f3a4d, 0.92);
  const sashM = M(0x7a2f2a, 0.85);
  const shoeM = M(0x14151a, 0.7);
  const shmaghM = M(0xe9e3d4, 0.95);
  const agalM = M(0x14161a, 0.5, 0.35);
  const janM = M(0xb9a24a, 0.35, 0.75);

  const g = new THREE.Group();
  const add = (parent, geo, mat, x, y, z) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = false; m.receiveShadow = false; m.frustumCulled = false;
    parent.add(m);
    return m;
  };

  // modern everyday clothes (Ali: no Yemeni dress on anyone): t-shirt, jacket, jeans, sneakers
  const shirtM2 = M(0x2f4155, 0.92);      // navy tee
  const jeansM = M(0x33465e, 0.94);
  const beltM = M(0x17181c, 0.8);
  add(g, new THREE.CapsuleGeometry(0.185, 0.50, 4, 12), shirtM2, 0, 1.18, 0);          // chest
  add(g, new THREE.CylinderGeometry(0.20, 0.185, 0.22, 14), shirtM2, 0, 0.94, 0);       // waist of the tee
  add(g, new THREE.CylinderGeometry(0.196, 0.196, 0.06, 14), beltM, 0, 0.86, 0);        // belt
  add(g, new THREE.CylinderGeometry(0.20, 0.175, 0.30, 14), jeansM, 0, 0.70, 0);        // hips
  // neck + head + short hair
  add(g, new THREE.CylinderGeometry(0.055, 0.06, 0.10, 10), skinM, 0, 1.50, 0);
  add(g, new THREE.SphereGeometry(0.125, 14, 12), skinM, 0, 1.62, 0);
  const hair = add(g, new THREE.SphereGeometry(0.132, 14, 12), M(0x1a1512, 0.95), 0, 1.645, 0.006);
  hair.scale.set(1.02, 0.78, 1.02);
  // a simple face so he never reads as a blank bottle: eyes, brows, nose
  const eyeM = M(0x120f0d, 0.5);
  for (const sx of [-1, 1]) {
    add(g, new THREE.SphereGeometry(0.019, 8, 6), eyeM, sx * 0.045, 1.635, 0.115);
    add(g, new THREE.BoxGeometry(0.05, 0.012, 0.012), M(0x241b15, 0.9), sx * 0.045, 1.672, 0.112);
  }
  add(g, new THREE.BoxGeometry(0.028, 0.045, 0.03), skinM, 0, 1.605, 0.122);
  add(g, new THREE.BoxGeometry(0.07, 0.014, 0.012), M(0x6b4a3a, 0.85), 0, 1.552, 0.118);

  // arms with elbow, hands
  const arms = [];
  for (const sx of [-1, 1]) {
    const shoulder = new THREE.Group();
    shoulder.position.set(sx * 0.215, 1.42, 0);
    g.add(shoulder);
    add(shoulder, new THREE.CapsuleGeometry(0.058, 0.24, 3, 8), jacketM, 0, -0.14, 0);
    const elbow = new THREE.Group();
    elbow.position.set(0, -0.30, 0);
    shoulder.add(elbow);
    add(elbow, new THREE.CapsuleGeometry(0.05, 0.22, 3, 8), jacketM, 0, -0.13, 0);
    add(elbow, new THREE.SphereGeometry(0.052, 8, 6), skinM, 0, -0.27, 0);
    arms.push({ shoulder, elbow, side: sx });
  }

  // legs with knee, shoes
  const legs = [];
  for (const sx of [-1, 1]) {
    const hip = new THREE.Group();
    hip.position.set(sx * 0.095, 0.92, 0);
    g.add(hip);
    add(hip, new THREE.CapsuleGeometry(0.085, 0.30, 3, 8), trouserM, 0, -0.19, 0);
    const knee = new THREE.Group();
    knee.position.set(0, -0.40, 0);
    hip.add(knee);
    add(knee, new THREE.CapsuleGeometry(0.072, 0.28, 3, 8), trouserM, 0, -0.17, 0);
    add(knee, new THREE.BoxGeometry(0.105, 0.07, 0.26), shoeM, 0, -0.34, -0.05);
    legs.push({ hip, knee, side: sx });
  }

  walkerLimbs = { arms, legs };
  walkerObj = g;
  window.__walker = g;
  walkerHeading = state.heading;
  const left = new THREE.Vector3(Math.cos(state.heading), 0, -Math.sin(state.heading));
  g.position.copy(state.pos).addScaledVector(left, 1.6);
  g.position.y = 0;
  g.rotation.y = walkerHeading;
  world.add(g);
  return g;
}

function animateWalkerLimbs(dt, speed) {
  if (!walkerLimbs || !walkerObj) return;
  const moving = Math.abs(speed) > 0.15;
  walkPhase += dt * (moving ? Math.min(9, 3.2 + Math.abs(speed) * 1.4) : 0);
  const amp = moving ? Math.min(0.75, 0.32 + Math.abs(speed) * 0.07) : 0;
  const ease = Math.min(1, dt * 10);
  for (const a of walkerLimbs.arms) {
    const target = Math.sin(walkPhase + (a.side > 0 ? Math.PI : 0)) * amp * 0.75;
    a.shoulder.rotation.x += (target - a.shoulder.rotation.x) * ease;
    a.elbow.rotation.x += ((moving ? 0.25 : 0.05) - a.elbow.rotation.x) * ease;
  }
  for (const l of walkerLimbs.legs) {
    const target = Math.sin(walkPhase + (l.side > 0 ? Math.PI : 0)) * amp;
    l.hip.rotation.x += (target - l.hip.rotation.x) * ease;
    const bend = moving ? Math.max(0, -Math.sin(walkPhase + (l.side > 0 ? Math.PI : 0))) * amp * 1.1 : 0;
    l.knee.rotation.x += (bend - l.knee.rotation.x) * ease;
  }
}

const PLAYER_SLUG = 'man-in-t-shirt';   // Grab3D rig, still used for the pedestrians that walk
const PLAYER_ID = 'citizen_brian';      // Ali's character from the Mixamo lite pack: white tee, jeans, scarf
let onWalkerReady = null;
function spawnWalker() {
  if (walkerObj) return walkerObj;
  charInstance(PLAYER_ID, { height: 1.72, clip: 'Idle_2_fbx' }, (root, mixer, actions) => {
    if (!root) { window.__walkerErr = window.__charErr || 'player failed'; return; }
    walkerLimbs = null;                     // the rig animates itself; the hand-built limbs are gone for good
    walkerHeading = state.heading;
    const left = new THREE.Vector3(Math.cos(state.heading), 0, -Math.sin(state.heading));
    root.position.copy(state.pos).addScaledVector(left, 1.6);
    root.position.y = 0;
    root.rotation.y = walkerHeading;
    world.add(root);
    walkerObj = root;
    window.__walker = root;
    walkerMixer = mixer;
    walkerWalk = actions['Walking'] || actions['Rifle_Walk'] || null;
    walkerIdle = actions['Idle_2_fbx'] || null;
    walkerWave = actions['Idle_2_fbx'] || null;
    walkerAction = walkerWalk;
    if (walkerWalk) { walkerWalk.play(); walkerWalk.setEffectiveWeight(0); }
    if (walkerIdle) { walkerIdle.play(); walkerIdle.setEffectiveWeight(1); }
    window.__walkerClips = Object.keys(actions);
    window.__walkerHeight = root.userData.height;
    walkerGun = attachGun(root);
    walkerGun.visible = false;          // Ali walks the city unarmed; the weapon shows up when he draws it
    window.__playerGun = walkerGun;
    window.__playerArmed = false;
    const fm = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 6),
      new THREE.MeshBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0.9 }));
    fm.visible = false;
    walkerGun.add(fm);
    fm.position.set(0, 0.02, 0.72);
    flashMesh = fm;
    if (onWalkerReady) onWalkerReady(root);
  });
  return walkerObj;
}

function parkedWorld(p) {
  const v = new THREE.Vector3();
  p.getWorldPosition(v);
  return v;
}
function nearestParked(maxD) {
  if (!walkerObj || !parkedCars.length) return null;
  let best = null, bd = maxD === undefined ? 3.6 : maxD;
  for (const p of parkedCars) {
    if (!p.visible || !p.parent) continue;
    const v = parkedWorld(p);
    const d = Math.hypot(walkerObj.position.x - v.x, walkerObj.position.z - v.z);
    if (d < bd) { bd = d; best = p; }
  }
  return best;
}
// take a car out of the garage: the drivable car moves to its spot and wears its body
function takeParkedCar(p) {
  if (!p) return false;
  const v = parkedWorld(p);
  const hd = p.rotation.y + (p.parent ? p.parent.rotation.y : 0);
  const old = carModel;
  if (old && old !== p) { carRoot.remove(old); old.visible = false; }
  p.removeFromParent();
  p.position.set(0, p.userData.baseY || 0, 0);
  p.rotation.set(0, Math.PI, 0);   // GLB cars face +z, the game's forward is -z
  carRoot.add(p);
  // the old body's wheels, mirrors and shadow are separate children of carRoot: hide them too
  for (const c of carRoot.children) if (c !== p) c.visible = false;
  p.visible = true;
  carModel = p;
  borrowedFrom = p;
  state.pos.set(v.x, 0, v.z);
  state.heading = hd;
  state.speed = 0;
  carRoot.position.set(v.x, 0, v.z);
  carRoot.rotation.y = hd;
  return true;
}
function walkerCarDist() {
  if (!walkerObj) return 99;
  const c = carRoot ? carRoot.position : state.pos;
  let d = Math.hypot(walkerObj.position.x - c.x, walkerObj.position.z - c.z);
  const p = nearestParked(99);
  if (p) {
    const v = parkedWorld(p);
    d = Math.min(d, Math.hypot(walkerObj.position.x - v.x, walkerObj.position.z - v.z));
  }
  return d;
}

function finishEnter() {
  if (pendingParked) { takeParkedCar(pendingParked); pendingParked = null; }
  if ($('btnDoor')) $('btnDoor').classList.add('hidden');
  if ($('footActions')) $('footActions').classList.add('hidden');
  footMode = 'walk';
  footSeq = null;
  walkerSpeed = 0;
  autoEnterArmed = false;
  state.mode = 'car';
  openDoor(false);
  if (walkerObj) {
    world.remove(walkerObj);
    walkerObj = null; walkerMixer = null; walkerAction = null;
    walkerIdle = null; walkerWalk = null; walkerWave = null;
    walkerGun = null; flashMesh = null;
  }
  if ($('btnExit')) $('btnExit').classList.remove('on');
  if ($('exitLabel')) $('exitLabel').textContent = 'نزول';
  syncWeaponHud();
  toast('ركبت السيارة');
}

function startEnter() {
  if (!walkerObj || footSeq) return;
  const pk = PARKED_DRIVE ? nearestParked(3.6) : null;
  if (pk) {
    const v = parkedWorld(pk);
    const dCar = carRoot ? Math.hypot(walkerObj.position.x - carRoot.position.x, walkerObj.position.z - carRoot.position.z) : 99;
    if (Math.hypot(walkerObj.position.x - v.x, walkerObj.position.z - v.z) < dCar) {
      pendingParked = pk;
      openDoor(true);
      if ($('btnDoor')) $('btnDoor').classList.add('hidden');
      footSeq = { type: 'in', t: 0, target: new THREE.Vector3(v.x, 0, v.z), speed: 1.7 };
      return;
    }
  }
  const door = new THREE.Vector3();
  openDoor(true); // resolves doorNode lazily for models that have door nodes
  if (doorNode) doorNode.getWorldPosition(door);
  else if (carRoot) {
    // models without door nodes: use the driver side (left of the car) instead of the centre
    carRoot.getWorldPosition(door);
    const left = new THREE.Vector3(Math.cos(state.heading), 0, -Math.sin(state.heading));
    door.addScaledVector(left, 1.15);
  } else door.copy(state.pos);
  door.y = 0;
  if ($('btnDoor')) $('btnDoor').classList.add('hidden');
  openDoor(true);
  footSeq = { type: 'in', t: 0, target: door, speed: 1.7 };
}

function updateWalker(dt) {
  if (!walkerObj) return;
  if (footSeq) {
    footSeq.t += dt;
    if (footSeq.type === 'out') {
      walkerObj.position.addScaledVector(footSeq.dir, footSeq.speed * dt);
      walkerSpeed = footSeq.speed;
      if (footSeq.t >= footSeq.dur) { footSeq = null; walkerSpeed = 0; }
    } else {
      const d = footSeq.target.clone().sub(walkerObj.position);
      d.y = 0;
      const dist = d.length();
      if (dist < 0.34 || footSeq.t > 4.5) { finishEnter(); return; }
      d.normalize();
      walkerObj.position.addScaledVector(d, footSeq.speed * dt);
      walkerHeading = Math.atan2(-d.x, -d.z);
      walkerSpeed = footSeq.speed;
    }
    walkerObj.position.y = 0;
    walkerObj.rotation.y = walkerHeading;
    walkerObj.position.x = Math.max(-cityLimit, Math.min(cityLimit, walkerObj.position.x));
    walkerObj.position.z = Math.max(-cityLimit, Math.min(cityLimit, walkerObj.position.z));
  } else {
    let turn = 0;
    if (input.left) turn += 1;
    if (input.right) turn -= 1;
    if (input.steerDirect !== null && Math.abs(input.steerDirect) > 0.15) turn += -input.steerDirect;
    walkerHeading += turn * 2.1 * dt;
    let target = 0;
    const base = FOOT_SPEED[footMode] || 3.3;
    if (input.gas) target = base;
    else if (input.brake) target = -Math.min(1.6, base * 0.5);
    walkerSpeed += (target - walkerSpeed) * Math.min(1, dt * 6);
    const fwd = new THREE.Vector3(-Math.sin(walkerHeading), 0, -Math.cos(walkerHeading));
    walkerObj.position.addScaledVector(fwd, walkerSpeed * dt);
    walkerObj.position.y = (footMode === 'prone' ? 0.32 : 0) + houseFloorAt(walkerObj.position.x, walkerObj.position.z);
    const cc = houseCollide(walkerObj.position.x, walkerObj.position.z, 0.34);
    walkerObj.position.x = cc[0]; walkerObj.position.z = cc[1];
    walkerObj.rotation.y = walkerHeading;
    walkerObj.position.x = Math.max(-cityLimit, Math.min(cityLimit, walkerObj.position.x));
    walkerObj.position.z = Math.max(-cityLimit, Math.min(cityLimit, walkerObj.position.z));
    // show the door button only while you are near the car
    if ($('btnDoor') && !footSeq && walkerObj) {
      $('btnDoor').classList.toggle('hidden', walkerCarDist() > 4.2 && houseDoorDist() > 3.4);
    }
  }
  const sp = Math.abs(walkerSpeed);
  animateWalkerLimbs(dt, walkerSpeed);
  if (walkerWalk && walkerIdle) {
    const moving = sp > 0.12 || !!footSeq;
    const want = moving ? 1 : 0;
    const w = walkerWalk.getEffectiveWeight() + (want - walkerWalk.getEffectiveWeight()) * Math.min(1, dt * 9);
    walkerWalk.setEffectiveWeight(w);
    walkerIdle.setEffectiveWeight(1 - w);
    // stride matched to the ground speed so the feet do not slide
    walkerWalk.timeScale = Math.max(0.30, sp / 1.55) * (walkerSpeed < 0 ? -1 : 1);   // 1.55 m/s is the clip's natural stride
  }
}

const DOOR_NAMES = ['door_FL', 'door_L', 'door_FR', 'door_R'];
function openDoor(open) {
  if (!doorNode && carModel) {
    for (const nm of DOOR_NAMES) {
      const o = carModel.getObjectByName(nm);
      if (o) { doorNode = o; doorNode.userData.rest = doorNode.rotation.y; break; }
    }
    if (!doorNode) {
      carModel.traverse((o) => {
        if (doorNode) return;
        if (/^door_(FL|L)$/i.test(o.name || '')) { doorNode = o; doorNode.userData.rest = doorNode.rotation.y; }
      });
    }
    if (doorNode) window.__doorFound = doorNode.name;
  }
  doorTarget = open ? 1 : 0;
}
function updateDoor(dt) {
  if (!doorNode) return;
  doorAngle += (doorTarget - doorAngle) * Math.min(1, dt * 7);
  const rest = doorNode.userData.rest || 0;
  doorNode.rotation.y = rest + doorAngle * 0.95 * (doorNode.userData.openSign || 1);
}
window.__srView = (theta, dist, phi) => {
  if (!SR) return false;
  SR.theta = theta; SR.dist = dist || 7; SR.phi = phi === undefined ? 0.22 : phi; srIdle = 0;
  return true;
};
window.__srDoorInfo = () => {
  const d = srModel && srModel.getObjectByName('door_FL');
  return { hasSr: !!srModel, door: !!d, cut: window.__doorCut || null, rot: d ? +d.rotation.y.toFixed(2) : null,
    kids: srModel ? srModel.children.length : -1, inGame: !!(carModel && carModel.getObjectByName('door_FL')) };
};
window.__srDoor = (a) => {
  const d = srModel && srModel.getObjectByName('door_FL');
  if (!d) return false;
  d.rotation.y = (d.userData.rest || 0) + a * (d.userData.openSign || 1);
  return true;
};

function toggleExit() {
  if (state.phase !== 'playing') { toast('ابدأ اللعب أول'); return; }
  if (state.mode !== 'walk') {
    if (Math.abs(state.speed) > 2.4) { toast('وقّف السيارة أول'); return; }
    state.mode = 'walk';
    openDoor(true);
    if (!walkerObj) buildPlaceholderWalker();
    if (walkerObj) {
      walkerObj.visible = true;
      walkerObj.position.copy(state.pos).addScaledVector(new THREE.Vector3(Math.cos(state.heading), 0, -Math.sin(state.heading)), 1.6);
      walkerObj.position.y = 0;
      walkerHeading = state.heading;
      walkerObj.rotation.y = walkerHeading;
    }
    // step out of the door: the character walks a couple of metres away from the car
    const left = new THREE.Vector3(Math.cos(state.heading), 0, -Math.sin(state.heading));
    footSeq = { type: 'out', t: 0, dur: 0.85, dir: left, speed: 1.5 };
    autoEnterArmed = false;
    $('btnExit').classList.add('on');
    if ($('exitLabel')) $('exitLabel').textContent = 'ركوب';
    wAmmo = wStats(save.weapon).mag;
    wReloading = 0;
    syncWeaponHud();
    if ($('btnDoor')) $('btnDoor').classList.remove('hidden');
    if ($('footActions')) $('footActions').classList.remove('hidden');
    setTimeout(() => setFootMode('walk'), 0);
    toast('نزلت من السيارة');
  } else if (footSeq && footSeq.type === 'in') {
    // already walking to the door
  } else {
    startEnter();
  }
}

let tracerMesh = null, tracerT = 0;
function fireWeapon() {
  if (state.mode !== 'walk' || !walkerObj) { toast('انزل من السيارة أول'); return; }
  const st = wStats(save.weapon);
  const now = performance.now() / 1000;
  if (wReloading > 0) return;
  if (now < wNextShot) return;
  if (wAmmo <= 0) { wReloading = 1.2; toast('تعبئة...'); return; }
  wNextShot = now + st.cd;
  wAmmo--;
  if (flashMesh) { flashMesh.visible = true; flashT = 0.14; }
  beep(110 + Math.random() * 40, 0.07);
  if (st.dmg > 50) setTimeout(() => beep(70, 0.16), 30);
  const from = new THREE.Vector3();
  (walkerGun || walkerObj).getWorldPosition(from);
  const geo = new THREE.CylinderGeometry(0.035, 0.035, 30, 5);
  geo.rotateX(Math.PI / 2);
  geo.translate(0, 0, -15);
  if (!tracerMesh) {
    tracerMesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xffe6a3, transparent: true, opacity: 0.5 }));
    tracerMesh.frustumCulled = false;
    world.add(tracerMesh);
  }
  tracerMesh.position.copy(from);
  tracerMesh.rotation.y = walkerHeading;
  tracerMesh.visible = true;
  tracerT = 0.07;
  if (wAmmo <= 0) wReloading = 1.2;
}
function syncWeaponHud() {
  const b = $('btnFire');
  if (b) b.classList.toggle('hidden', state.mode !== 'walk');
}

/* ---------------- radio / music ---------------- */
const RADIO_TRACKS = ['assets/music/darj-sana.mp3', 'assets/music/btayhi-sana.mp3'];
const radio = { el: null, i: 0, on: false, custom: '' };
function radioEl() {
  if (!radio.el) {
    radio.el = new Audio();
    radio.el.loop = true;
    radio.el.volume = 0.6;
    radio.el.addEventListener('error', () => { toast('ما قدر يشغّل الملف'); });
  }
  return radio.el;
}
function radioSync() {
  const b = $('btnRadio');
  if (b) b.classList.toggle('on', radio.on);
  const t = $('setMusic');
  if (t) { t.textContent = radio.on ? 'شغالة' : 'مطفية'; t.classList.toggle('on', radio.on); }
  const n = $('musicName');
  if (n) n.textContent = radio.custom ? 'من جوالك' : (radio.i === 0 ? 'درج سنة' : 'بيتهي سنة');
}
function radioPlay() {
  const el = radioEl();
  const src = radio.custom || RADIO_TRACKS[radio.i];
  if (el.src.indexOf(src) < 0) el.src = src;
  el.play().then(() => { radio.on = true; radioSync(); }).catch(() => { toast('اضغط مرة ثانية للتشغيل'); });
}
function radioToggle() {
  const el = radioEl();
  if (radio.on) { el.pause(); radio.on = false; } else { radioPlay(); }
  radioSync();
}
function radioNext() {
  radio.custom = '';
  radio.i = (radio.i + 1) % RADIO_TRACKS.length;
  const el = radioEl();
  const wasOn = radio.on;
  el.pause(); el.src = RADIO_TRACKS[radio.i];
  if (wasOn) radioPlay();
  radioSync();
  toast('المقطع: ' + (radio.i === 0 ? 'درج سنة' : 'بيتهي سنة'));
}
$('btnRadio').addEventListener('click', radioToggle);
$('btnRadio').addEventListener('dblclick', radioNext);
if ($('setMusic')) $('setMusic').addEventListener('click', radioToggle);
if ($('setMusicNext')) $('setMusicNext').addEventListener('click', radioNext);
if ($('setMusicFile')) $('setMusicFile').addEventListener('click', () => { if ($('musicFile')) $('musicFile').click(); });
if ($('musicFile')) $('musicFile').addEventListener('change', (e) => {
  const f = e.target.files && e.target.files[0];
  if (!f) return;
  radio.custom = URL.createObjectURL(f);
  const el = radioEl();
  el.pause(); el.src = radio.custom;
  radioPlay();
  radioSync();
  toast('شغّلت: ' + f.name);
});
radioSync();

/* ---------------- weapon list + armoury ---------------- */
function equipWeapon(id) {
  if (!wOwned(id)) { toast('ما تملكه — اشتريه من المستودع'); return; }
  save.weapon = id;
  wAmmo = wStats(id).mag;
  wReloading = 0;
  persist();
  if (walkerGun && walkerObj) {
    walkerObj.remove(walkerGun);
    walkerGun = attachGun(walkerObj);
    const fm = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 6),
      new THREE.MeshBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0.9 }));
    fm.visible = false;
    walkerGun.add(fm);
    fm.position.set(0, 0.02, 0.72);
    flashMesh = fm;
  }
  toast('سلاحك: ' + wDef(id).name);
  renderWeaponList();
}
function renderWeaponList() {
  const box = $('wlItems');
  if (!box) return;
  box.innerHTML = '';
  for (const w of WEAPONS) {
    if (!wOwned(w.id)) continue;
    const st = wStats(w.id);
    const row = document.createElement('button');
    row.className = 'wrow' + (save.weapon === w.id ? ' on' : '');
    row.innerHTML = '<div><div class="wn">' + st.name + '</div><div class="ws">ضرر ' + st.dmg +
      ' · مخزن ' + st.mag + '</div></div><div class="wa">' + (save.weapon === w.id ? 'مختار' : 'اختيار') + '</div>';
    row.addEventListener('click', () => { equipWeapon(w.id); $('weaponList').classList.add('hidden'); });
    box.appendChild(row);
  }
}
function openWeaponList() {
  openWpnWheel();
}
function renderShop() {
  const box = $('shopList');
  if (!box) return;
  if ($('shopMoney')) $('shopMoney').textContent = save.money.toLocaleString('en-US') + ' ر.ي';
  box.innerHTML = '';
  for (const w of WEAPONS) {
    const owned = wOwned(w.id);
    const st = wStats(w.id);
    const card = document.createElement('div');
    card.className = 'shopcard' + (owned ? ' owned' : '');
    card.innerHTML = '<div><div class="shopname">' + w.name + '</div><div class="shopmeta">' +
      (owned ? ('ضرر ' + st.dmg + ' · إطلاق ' + st.cd.toFixed(2) + 'ث · مخزن ' + st.mag) : 'غير مملوك') + '</div></div>';
    const buy = document.createElement('button');
    if (owned) {
      buy.className = 'shopbuy off';
      buy.textContent = 'مملوك';
      buy.disabled = true;
    } else {
      buy.className = 'shopbuy';
      buy.textContent = w.price.toLocaleString('en-US') + ' ر.ي';
      buy.addEventListener('click', () => {
        if (save.money < w.price) { toast('ما يكفي — يحتاج ' + w.price); beep(180, 0.1); return; }
        save.money -= w.price;
        wSave(w.id).owned = true;
        persist();
        beep(880, 0.08);
        toast('شريت ' + w.name);
        renderShop();
        renderGarage();
      });
    }
    card.appendChild(buy);
    if (owned) {
      const ups = document.createElement('div');
      ups.className = 'ups';
      for (const uk of UP_KEYS) {
        const k = uk[0], label = uk[1];
        const lvl = wLvl(w.id, k);
        const b = document.createElement('button');
        const maxed = lvl >= UP_MAX;
        b.className = 'up' + (maxed ? ' max' : '');
        b.innerHTML = label + ' <b>' + lvl + '/' + UP_MAX + '</b>' + (maxed ? '' : ' · ' + upCost(w.id, k) + ' ر.ي');
        if (!maxed) {
          b.addEventListener('click', () => {
            const cost = upCost(w.id, k);
            if (save.money < cost) { toast('ما يكفي — يحتاج ' + cost); beep(180, 0.1); return; }
            save.money -= cost;
            wSave(w.id)[k] = lvl + 1;
            persist();
            beep(920, 0.07);
            renderShop();
            renderGarage();
          });
        }
        ups.appendChild(b);
      }
      card.appendChild(ups);
    }
    box.appendChild(card);
  }
}
function openShop() { openArmory(); }
if ($('btnFire')) {
  let fireTimer = null;
  $('btnFire').addEventListener('pointerdown', (e) => {
    e.preventDefault();
    fireWeapon();
    const st = wStats(save.weapon);
    if (st.auto) fireTimer = setInterval(fireWeapon, Math.max(60, st.cd * 1000));
  });
  const stop = () => { if (fireTimer) { clearInterval(fireTimer); fireTimer = null; } };
  $('btnFire').addEventListener('pointerup', stop);
  $('btnFire').addEventListener('pointercancel', stop);
  $('btnFire').addEventListener('pointerleave', stop);
}

document.querySelectorAll('.srtab').forEach((b) => {
  b.addEventListener('click', () => { applyTab(b.dataset.tab); beep(640, 0.05); });
});

$('btnExit').addEventListener('click', toggleExit);
function cycleWeapon() {
  const owned = WEAPONS.filter((w) => save.weapons && save.weapons[w.id] && save.weapons[w.id].owned !== false);
  const list = owned.length ? owned : [WEAPONS[0]];
  const idx = list.findIndex((w) => w.id === save.weapon);
  const next = list[(idx + 1) % list.length];
  save.weapon = next.id;
  persist();
  wAmmo = wStats(save.weapon).mag;
  wReloading = 0;
  if (state.mode === 'walk' && walkerObj) {
    if (walkerGun) walkerObj.remove(walkerGun);
    walkerGun = attachGun(walkerObj);
  }
  syncWeaponHud();
  beep(760, 0.05);
  toast('السلاح: ' + next.name);
}
if ($('btnWeapon')) {
  $('btnWeapon').addEventListener('click', () => { toggleWpnWheel(); });
}


/* ---------------- sections: garage / armory / characters ---------------- */
let armSel = 'pistol';
const armThumb = {}, charThumbCache = {};
let thumbQ2 = Promise.resolve();

// render any Object3D into a JPEG data URL (own RT + lights, disposed right away)
function objectThumb(obj, w, h, camPos, camTgt, fit) {
  const rt = new THREE.WebGLRenderTarget(w, h, { colorSpace: THREE.SRGBColorSpace });
  const sc = new THREE.Scene();
  sc.background = new THREE.Color(0x1c222b);
  sc.add(new THREE.HemisphereLight(0xeef6ff, 0x4a4e57, 3.0));
  const d1 = new THREE.DirectionalLight(0xffffff, 3.6); d1.position.set(3, 5, 4); sc.add(d1);
  const d2 = new THREE.DirectionalLight(0xbdd4ff, 2.0); d2.position.set(-4, 2.5, -3); sc.add(d2);
  const d3 = new THREE.DirectionalLight(0xffe6b8, 1.5); d3.position.set(0, 1, -5); sc.add(d3);
  const d4 = new THREE.DirectionalLight(0xffffff, 1.4); d4.position.set(-2, -3, 2); sc.add(d4);
  obj.updateWorldMatrix(true, true);
  const bb = new THREE.Box3().setFromObject(obj);
  const size = new THREE.Vector3(); bb.getSize(size);
  const c = new THREE.Vector3(); bb.getCenter(c);
  const maxd = Math.max(size.x, size.y, size.z) || 1;
  obj.position.set(-c.x, -c.y, -c.z);
  const holder = new THREE.Group();
  holder.add(obj);
  holder.scale.setScalar((fit || 1.0) / maxd);
  sc.add(holder);
  const cam = new THREE.PerspectiveCamera(30, w / h, 0.02, 200);
  cam.position.set(camPos[0], camPos[1], camPos[2]);
  cam.lookAt(camTgt[0], camTgt[1], camTgt[2]);
  const prev = renderer.getRenderTarget();
  renderer.setRenderTarget(rt);
  renderer.render(sc, cam);
  const buf = new Uint8Array(w * h * 4);
  renderer.readRenderTargetPixels(rt, 0, 0, w, h, buf);
  renderer.setRenderTarget(prev);
  rt.dispose();
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const cx = cv.getContext('2d');
  const img = cx.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    const src = (h - 1 - y) * w * 4;
    img.data.set(buf.subarray(src, src + w * 4), y * w * 4);
  }
  cx.putImageData(img, 0, 0);
  return cv.toDataURL('image/jpeg', 0.85);
}

function weaponThumb(id) {
  if (armThumb[id]) return Promise.resolve(armThumb[id]);
  const run = () => new Promise((res) => {
    try {
      const g = makeWeapon(id);
      g.rotation.y = -Math.PI / 2 + 0.62;
      g.rotation.x = 0.05;
      const url = objectThumb(g, 240, 135, [0.32, 0.34, 1.6], [0, 0, 0], 1.08);
      armThumb[id] = url;
      res(url);
    } catch (e) { res(''); }
  });
  thumbQ2 = thumbQ2.then(run, run);
  return thumbQ2;
}

function charThumb(slug) {
  if (charThumbCache[slug]) return Promise.resolve(charThumbCache[slug]);
  const run = () => new Promise((res) => {
    const L = pedLoader();
    L.load(heroPath(slug), (gltf) => {
      try {
        const o = gltf.scene;
        o.rotation.y = 0;
        const url = objectThumb(o, 168, 224, [0.16, 0.12, 3.05], [0, 0, 0], 1.4);
        charThumbCache[slug] = url;
        res(url);
      } catch (e) { res(''); }
    }, undefined, () => res(''));
  });
  thumbQ2 = thumbQ2.then(run, run);
  return thumbQ2;
}

function money2(n) { return n.toLocaleString('en-US') + ' ر.ي'; }

function renderArmory() {
  const grid = $('armGrid');
  if (!grid) return;
  if ($('armoryMoney')) $('armoryMoney').textContent = money2(save.money);
  grid.innerHTML = '';
  for (const w of WEAPONS) {
    const owned = wOwned(w.id);
    const st = wStats(w.id);
    const card = document.createElement('button');
    card.className = 'armcard' + (armSel === w.id ? ' on' : '');
    card.innerHTML = '<div class="armthumb"></div><div class="armname">' + st.name + '</div>' +
      '<div class="armtag' + (owned ? '' : ' lock') + '">' +
      (save.weapon === w.id ? 'مختار ✓' : owned ? 'مملوك' : w.price.toLocaleString('en-US') + ' ر.ي') + '</div>';
    card.addEventListener('click', () => { armSel = w.id; renderArmory(); beep(660, 0.05); });
    grid.appendChild(card);
    const th = card.querySelector('.armthumb');
    weaponThumb(w.id).then((u2) => { if (u2 && th) th.style.backgroundImage = 'url(' + u2 + ')'; });
  }
  renderArmDetail();
}

function renderArmDetail() {
  const box = $('armDetail');
  if (!box) return;
  const w = wDef(armSel);
  const st = wStats(armSel);
  const owned = wOwned(armSel);
  box.innerHTML = '<div class="armdn">' + st.name + '</div>' +
    '<div class="armstats">' +
    '<span>ضرر <b>' + st.dmg + '</b></span>' +
    '<span>إطلاق <b>' + st.cd.toFixed(2) + 'ث</b></span>' +
    '<span>مخزن <b>' + st.mag + '</b></span>' +
    '<span>نوع <b>' + (st.auto ? 'آلي' : 'ضغطة') + '</b></span>' +
    '</div>';
  const btn = document.createElement('button');
  if (!owned) {
    btn.className = 'armbtn buy';
    btn.textContent = 'شراء · ' + w.price.toLocaleString('en-US') + ' ر.ي';
    btn.addEventListener('click', () => {
      if (save.money < w.price) { toast('ما يكفي — يحتاج ' + w.price); beep(180, 0.1); return; }
      save.money -= w.price;
      wSave(w.id).owned = true;
      persist();
      beep(880, 0.08);
      toast('شريت ' + w.name);
      renderArmory();
      renderGarage();
    });
  } else if (save.weapon !== armSel) {
    btn.className = 'armbtn';
    btn.textContent = 'تجهيز السلاح';
    btn.addEventListener('click', () => { equipWeapon(armSel); renderArmory(); });
  } else {
    btn.className = 'armbtn off';
    btn.textContent = 'مختار ✓';
  }
  box.appendChild(btn);
  if (owned) {
    const ups = document.createElement('div');
    ups.className = 'armups';
    for (const uk of UP_KEYS) {
      const k = uk[0], label = uk[1];
      const lvl = wLvl(armSel, k);
      const b = document.createElement('button');
      const maxed = lvl >= UP_MAX;
      b.className = 'armup' + (maxed ? ' max' : '');
      b.innerHTML = '<span>' + label + ' <b>' + lvl + '/' + UP_MAX + '</b></span><span>' +
        (maxed ? 'أقصى' : upCost(armSel, k).toLocaleString('en-US')) + '</span>';
      if (!maxed) {
        b.addEventListener('click', () => {
          const cost = upCost(armSel, k);
          if (save.money < cost) { toast('ما يكفي — يحتاج ' + cost); beep(180, 0.1); return; }
          save.money -= cost;
          wSave(armSel)[k] = lvl + 1;
          persist();
          beep(920, 0.07);
          renderArmory();
          renderGarage();
        });
      }
      ups.appendChild(b);
    }
    box.appendChild(ups);
  }
}

function openArmory() {
  srActive = false;
  $('garage').classList.add('hidden');
  $('menu').classList.add('hidden');
  $('chars').classList.add('hidden');
  $('armory').classList.remove('hidden');
  armSel = save.weapon || 'pistol';
  renderArmory();
}

function renderChars() {
  const grid = $('charsGrid');
  if (!grid) return;
  grid.innerHTML = '';
  for (const ch of CHARS) {
    const on = (save.char || 'casual-walker') === ch[0];
    const card = document.createElement('button');
    card.className = 'charcard' + (on ? ' on' : '');
    card.innerHTML = '<div class="charthumb"></div><div class="charname">' + ch[1] + '</div>' +
      '<div class="chartag">' + (on ? 'مختار ✓' : 'اختيار') + '</div>';
    card.addEventListener('click', () => {
      save.char = ch[0];
      persist();
      renderChars();
      try { spawnGaragePlayer(); } catch (e) {}
      beep(720, 0.06);
      toast('شخصيتك: ' + ch[1]);
    });
    grid.appendChild(card);
    const th = card.querySelector('.charthumb');
    charThumb(ch[0]).then((u2) => { if (u2 && th) th.style.backgroundImage = 'url(' + u2 + ')'; });
  }
}

function openChars() {
  srActive = false;
  $('garage').classList.add('hidden');
  $('menu').classList.add('hidden');
  $('armory').classList.add('hidden');
  $('chars').classList.remove('hidden');
  renderChars();
}

function showSection(sec) {
  if (sec === 'garage') { $('armory').classList.add('hidden'); $('chars').classList.add('hidden'); openGarageScreen(); return; }
  if (sec === 'armory') { openArmory(); return; }
  if (sec === 'chars') { openChars(); return; }
  srActive = false;
  $('garage').classList.add('hidden');
  $('armory').classList.add('hidden');
  $('chars').classList.add('hidden');
  $('menu').classList.remove('hidden');
}

document.querySelectorAll('.secbtn').forEach((b) => {
  b.addEventListener('click', () => { showSection(b.dataset.sec); beep(620, 0.05); });
});
if ($('btnArmory')) $('btnArmory').addEventListener('click', () => showSection('armory'));
if ($('btnChars')) $('btnChars').addEventListener('click', () => showSection('chars'));
if ($('armoryBack')) $('armoryBack').addEventListener('click', () => showSection('menu'));
if ($('charsBack')) $('charsBack').addEventListener('click', () => showSection('menu'));

/* ---------------- weapon wheel (icons in a circle, centre opens the armory) ---------------- */
let wpnWheelOpen = false;
function renderWpnWheel() {
  document.querySelectorAll('#wpnWheel .wpn').forEach((b) => {
    const id = b.dataset.w;
    b.classList.toggle('on', save.weapon === id);
    b.classList.toggle('lock', !wOwned(id));
  });
}
function openWpnWheel() {
  const w = $('wpnWheel');
  if (!w) return;
  renderWpnWheel();
  const hub = $('btnWeapon');
  if (hub) {
    const r = hub.getBoundingClientRect();
    // hang the wheel under the button row so it never gets clipped at the top edge
    w.style.left = (r.left + r.width / 2) + 'px';
    w.style.top = (r.bottom + 14 + 76) + 'px';
  }
  w.classList.remove('hidden');
  wpnWheelOpen = true;
  if ($('btnWeapon')) $('btnWeapon').classList.add('on');
}
function closeWpnWheel() {
  const w = $('wpnWheel');
  if (w) w.classList.add('hidden');
  wpnWheelOpen = false;
  if ($('btnWeapon')) $('btnWeapon').classList.remove('on');
}
function toggleWpnWheel() { if (wpnWheelOpen) closeWpnWheel(); else openWpnWheel(); }

document.querySelectorAll('#wpnWheel .wpn').forEach((b) => {
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    const id = b.dataset.w;
    if (!wOwned(id)) { toast('ما عندك ' + wDef(id).name + ' — شله من المستودع'); beep(200, 0.09); return; }
    equipWeapon(id);
    renderWpnWheel();
    closeWpnWheel();
  });
});
if ($('wpnStore')) {
  $('wpnStore').addEventListener('click', (e) => {
    e.stopPropagation();
    closeWpnWheel();
    showSection('armory');
  });
}
document.addEventListener('pointerdown', (e) => {
  if (!wpnWheelOpen) return;
  const w = $('wpnWheel');
  const hub = $('btnWeapon');
  if (w && w.contains(e.target)) return;
  if (hub && hub.contains(e.target)) return;
  closeWpnWheel();
}, true);

/* ---------------- car gallery (3x4, rendered thumbnails) ---------------- */
let gThumbRT = null, gThumbScene = null, gThumbCam = null;
const THUMB_W = 200, THUMB_H = 134;
function initThumb() {
  if (gThumbRT) return;
  gThumbRT = new THREE.WebGLRenderTarget(THUMB_W, THUMB_H, { colorSpace: THREE.SRGBColorSpace });
  gThumbScene = new THREE.Scene();
  gThumbScene.add(new THREE.HemisphereLight(0xdff0ff, 0x30302a, 1.7));
  const d1 = new THREE.DirectionalLight(0xffffff, 2.3); d1.position.set(4, 6, 5); gThumbScene.add(d1);
  const d2 = new THREE.DirectionalLight(0xaecbff, 0.9); d2.position.set(-5, 3, -4); gThumbScene.add(d2);
  gThumbCam = new THREE.PerspectiveCamera(32, THUMB_W / THUMB_H, 0.1, 300);
}
function renderThumb(car, slug) {
  initThumb();
  car.updateWorldMatrix(true, true);
  let bb = new THREE.Box3().setFromObject(car);
  const sz = new THREE.Vector3(); bb.getSize(sz);
  if (sz.x > sz.z) car.rotation.y = -Math.PI / 2;
  car.updateWorldMatrix(true, true);
  bb = new THREE.Box3().setFromObject(car); bb.getSize(sz);
  const len = carLenOf(slug);
  car.scale.setScalar(len / Math.max(sz.x, sz.z));
  car.updateWorldMatrix(true, true);
  bb = new THREE.Box3().setFromObject(car);
  const c = new THREE.Vector3(); bb.getCenter(c);
  car.position.x -= c.x; car.position.z -= c.z; car.position.y -= bb.min.y;
  car.traverse((o) => { if (o.isMesh) o.frustumCulled = false; });
  gThumbScene.add(car);
  gThumbCam.position.set(len * 1.05, len * 0.66, len * 1.45);
  gThumbCam.lookAt(0, len * 0.25, 0);
  const prevTarget = renderer.getRenderTarget();
  renderer.setRenderTarget(gThumbRT);
  renderer.render(gThumbScene, gThumbCam);
  const buf = new Uint8Array(THUMB_W * THUMB_H * 4);
  renderer.readRenderTargetPixels(gThumbRT, 0, 0, THUMB_W, THUMB_H, buf);
  renderer.setRenderTarget(prevTarget);
  gThumbScene.remove(car);
  const cv = document.createElement('canvas');
  cv.width = THUMB_W; cv.height = THUMB_H;
  const cx = cv.getContext('2d');
  const img = cx.createImageData(THUMB_W, THUMB_H);
  for (let y = 0; y < THUMB_H; y++) {
    const src = (THUMB_H - 1 - y) * THUMB_W * 4;
    img.data.set(buf.subarray(src, src + THUMB_W * 4), y * THUMB_W * 4);
  }
  cx.putImageData(img, 0, 0);
  return cv.toDataURL('image/jpeg', 0.82);
}
const thumbCache = {};
let thumbQueue = Promise.resolve();
function thumbFor(slug) {
  if (thumbCache[slug]) return Promise.resolve(thumbCache[slug]);
  const run = () => new Promise((resolve) => {
    initThumb();
    const L = pedLoader();
    const url = slug === 'ferrari' ? 'assets/ferrari.glb' : 'assets/cars/' + carModelOf(slug) + '.glb';
    L.load(url, (gltf) => {
      try {
        const data = renderThumb(gltf.scene, slug);
        thumbCache[slug] = data;
        resolve(data);
      } catch (e) { resolve(''); }
    }, undefined, () => resolve(''));
  });
  thumbQueue = thumbQueue.then(run, run);
  return thumbQueue;
}
function openGallery() {
  window.__galReady = false;
  let galLeft = CARS.length;
  const box = $('gallery');
  box.classList.remove('hidden');
  const grid = $('galGrid');
  grid.innerHTML = '';
  const galLimit = parseInt((new URLSearchParams(location.search)).get('galn') || '99', 10);
  let galShown = 0;
  for (const c of CARS) {
    const owned = save.owned.indexOf(c.slug) >= 0;
    const active = save.car === c.slug;
    const card = document.createElement('button');
    card.className = 'galcard' + (active ? ' active' : '');
    card.innerHTML = '<div class="galthumb"></div><div class="galname">' + c.name + '</div>' +
      '<div class="galcls">' + c.cls + '</div>' +
      '<div class="galprice' + (owned ? ' owned' : '') + '">' +
      (active ? 'مختارة ✓' : owned ? 'مملوكة' : c.price.toLocaleString('en-US') + ' ر.ي') + '</div>';
    card.addEventListener('click', () => {
      const idx = CARS.findIndex((x) => x.slug === c.slug);
      if (idx >= 0 && typeof selectBay === 'function') selectBay(idx);
      $('gallery').classList.add('hidden');
    });
    grid.appendChild(card);
    if (galShown++ >= galLimit) { if (--galLeft <= 0) window.__galReady = true; continue; }
    thumbFor(c.slug).then((u2) => {
      const th = card.querySelector('.galthumb');
      if (u2 && th) th.style.backgroundImage = 'url(' + u2 + ')';
      if (--galLeft <= 0) window.__galReady = true;
    });
  }
}
$('btnGallery').addEventListener('click', openGallery);
$('galClose').addEventListener('click', () => $('gallery').classList.add('hidden'));


/* ---------------- multiplayer (LAN) ---------------- */
const MP = {
  ws: null, on: false, room: '', name: '', id: Math.random().toString(36).slice(2, 8),
  host: '', players: new Map(), last: 0, fake: false,
  native: !!(window.MPNative && window.MPNative.available && window.MPNative.available()),
};

/* debug only: pretend the Android bridge exists, backed by a real WebSocket.
   Lets the desktop browser exercise the exact MPNative code path (base64 -> onMpMsg). */
function mpInstallNativeShim() {
  let sock = null;
  const enc = (t) => {
    const bytes = new TextEncoder().encode(t);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  };
  const open = (ip, room, name, car, ch) => {
    try {
      sock = new WebSocket('ws://' + ip + ':8765/mp');
      sock.onopen = () => sock.send(JSON.stringify({ t: 'join', room: room, name: name, car: car, char: ch }));
      sock.onmessage = (ev) => window.onMpMsg(enc(ev.data));
      sock.onerror = () => {};
      return true;
    } catch (e) { return false; }
  };
  window.MPNative = {
    available: () => true,
    host: (room, name, car, ch) => { open('127.0.0.1', room, name, car, ch); return '127.0.0.1'; },
    join: (ip, room, name, car, ch) => open(ip, room, name, car, ch),
    send: (t) => { try { if (sock) sock.send(t); } catch (e) {} },
    leave: () => { try { if (sock) sock.close(); } catch (e) {} },
    ip: () => '127.0.0.1',
    running: () => !!sock,
  };
}

function mpName() { return MP.name || 'لاعب'; }
function mpTag(text) {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = 'rgba(10,12,16,0.72)';
  g.roundRect ? g.roundRect(0, 0, 256, 64, 16) : g.fillRect(0, 0, 256, 64);
  g.fill();
  g.font = 'bold 34px system-ui, sans-serif';
  g.fillStyle = '#ffe9a8';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text.slice(0, 12), 128, 34);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false }));
  sp.scale.set(2.6, 0.65, 1);
  return sp;
}
function mpAddPlayer(id, info) {
  if (MP.players.has(id)) return MP.players.get(id);
  const holder = new THREE.Group();
  const tag = mpTag(info.name || 'لاعب');
  tag.position.set(0, 2.35, 0);
  holder.add(tag);
  world.add(holder);
  const rec = { holder, tag, car: null, char: null, name: info.name || 'لاعب', carSlug: info.car, charSlug: info.char };
  MP.players.set(id, rec);
  // load the remote player's car
  const L = pedLoader();
  const url = info.car === 'ferrari' ? 'assets/ferrari.glb' : 'assets/cars/' + carModelOf(info.car) + '.glb';
  L.load(url, (gltf) => {
    const c = gltf.scene;
    c.updateWorldMatrix(true, true);
    let bb = new THREE.Box3().setFromObject(c);
    const sz = new THREE.Vector3(); bb.getSize(sz);
    if (sz.x > sz.z) c.rotation.y = -Math.PI / 2;
    c.updateWorldMatrix(true, true);
    bb = new THREE.Box3().setFromObject(c); bb.getSize(sz);
    c.scale.setScalar(carLenOf(info.car) / Math.max(sz.x, sz.z));
    c.updateWorldMatrix(true, true);
    bb = new THREE.Box3().setFromObject(c);
    const cc = new THREE.Vector3(); bb.getCenter(cc);
    c.position.x -= cc.x; c.position.z -= cc.z; c.position.y -= bb.min.y;
    c.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; } });
    holder.add(c);
    rec.car = c;
  }, undefined, () => {});
  return rec;
}
function mpRemovePlayer(id) {
  const rec = MP.players.get(id);
  if (!rec) return;
  world.remove(rec.holder);
  MP.players.delete(id);
}
function mpApply(id, st) {
  const rec = MP.players.get(id) || mpAddPlayer(id, st);
  rec.holder.position.set(st.x, 0, st.z);
  rec.holder.rotation.y = st.h;
  if (st.name && st.name !== rec.name) { rec.name = st.name; rec.tag.material.map.dispose(); rec.tag.material.map = mpTag(st.name).material.map; rec.tag.material.needsUpdate = true; }
}
function mpHandle(m) {
  if (!m || !m.t) return;
  if (m.t === 's' && m.id !== MP.id) mpApply(m.id, m);
  else if (m.t === 'join' && m.id !== MP.id) mpApply(m.id, m);
  else if (m.t === 'leave') mpRemovePlayer(m.id);
  else if (m.t === 'list' && Array.isArray(m.players)) {
    for (const p of m.players) if (p.id !== MP.id) mpApply(p.id, p);
  } else if (m.t === 'full') { toast('الغرفة كاملة (٨ لاعبين)'); }
}
window.onMpMsg = function (b64) {
  try {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    mpHandle(JSON.parse(new TextDecoder().decode(bytes)));
  } catch (e) {}
};

function mpHost(room, name) {
  if (!MP.native) { toast('الاستضافة تعمل داخل التطبيق فقط'); return; }
  MP.name = name; MP.room = room;
  const ip = window.MPNative.host(room, name, save.car, save.char);
  if (!ip) { toast('ما قدر يشغّل السيرفر'); return; }
  MP.on = true;
  const share = $('mpShare');
  if (share) {
    share.classList.remove('hidden');
    share.innerHTML = 'اعطِ أصحابك هذا العنوان: <b>' + ip + '</b><br>ورمز الغرفة: <b>' + room + '</b>';
  }
  mpSyncUI();
  toast('أنت المستضيف · ' + ip);
}

function mpConnect(host, room, name) {
  MP.name = name || mpName();
  MP.room = room || '1';
  MP.host = host;
  if (MP.native) {
    const ok = window.MPNative.join(host, MP.room, MP.name, save.car, save.char);
    MP.on = !!ok;
    if (!ok) toast('تعذر الاتصال — تأكد من نفس الشبكة');
    else toast('متصل بالغرفة ' + MP.room);
    mpSyncUI();
    return;
  }
  try { MP.ws && MP.ws.close(); } catch (e) {}
  const url = 'ws://' + host + ':8765/mp';
  let ws;
  try { ws = new WebSocket(url); } catch (e) { toast('ما قدر يتصل'); return; }
  MP.ws = ws;
  ws.onopen = () => {
    MP.on = true;
    ws.send(JSON.stringify({ t: 'join', room: MP.room, name: MP.name, car: save.car, char: save.char }));
    mpSyncUI();
    toast('متصل بالغرفة ' + MP.room);
  };
  ws.onmessage = (ev) => {
    let m = null;
    try { m = JSON.parse(ev.data); } catch (e) { return; }
    mpHandle(m);
  };
  ws.onclose = () => { MP.on = false; mpSyncUI(); };
  ws.onerror = () => { toast('تعذر الاتصال — تأكد من نفس الشبكة'); };
}
function mpDisconnect() {
  if (MP.native) { try { window.MPNative.leave(); } catch (e) {} }
  try { MP.ws && MP.ws.close(); } catch (e) {}
  MP.on = false;
  for (const id of Array.from(MP.players.keys())) mpRemovePlayer(id);
  mpSyncUI();
}
function mpSend(dt) {
  if (!MP.on) return;
  MP.last += dt;
  if (MP.last < 0.12) return;
  MP.last = 0;
  const msg = { t: 's', id: MP.id, x: +state.pos.x.toFixed(2), z: +state.pos.z.toFixed(2), h: +state.heading.toFixed(3), name: mpName(), car: save.car, char: save.char };
  const text = JSON.stringify(msg);
  try {
    if (MP.native) window.MPNative.send(text);
    else if (MP.ws) MP.ws.send(text);
  } catch (e) {}
}
function mpSyncUI() {
  const st = $('mpStatus');
  if (st) st.textContent = MP.on ? ('متصل · الغرفة ' + MP.room + ' · ' + (MP.players.size + 1) + ' لاعب') : 'غير متصل';
  const b = $('btnMP');
  if (b) b.classList.toggle('on', MP.on);
}
let mpPrevPhase = null, mpCameFromMenu = false;
function mpClearInputs() {
  input.gas = false; input.brake = false; input.left = false; input.right = false;
  input.hand = false; input.steerDirect = null;
  if (typeof setFootMode === 'function' && state.mode === 'walk') { /* keep the pose */ }
}
function mpCloseScreen() {
  $('mp').classList.add('hidden');
  mpClearInputs();
  if (mpCameFromMenu) { $('menu').classList.remove('hidden'); mpCameFromMenu = false; }
  else if (mpPrevPhase === 'playing') { state.phase = 'playing'; try { updateCamera(0, true); } catch (e) {} }
  mpPrevPhase = null;
}
function mpOpen() {
  mpPrevPhase = state.phase;
  if (state.phase === 'playing') state.phase = 'paused';
  mpClearInputs();
  if ($('mpName') && !$('mpName').value) $('mpName').value = save.mpName || 'لاعب';
  if ($('mpRoom') && !$('mpRoom').value) $('mpRoom').value = '1234';
  $('mp').classList.remove('hidden');
  mpSyncUI();
}
if ($('btnDoor')) $('btnDoor').addEventListener('click', () => { if (state.mode === 'walk') { if (houseDoorDist() < 3.4) toggleHouseDoor(); else startEnter(); } });
if ($('btnRun')) $('btnRun').addEventListener('click', () => setFootMode(footMode === 'run' ? 'walk' : 'run'));
if ($('btnSneak')) $('btnSneak').addEventListener('click', () => setFootMode(footMode === 'sneak' ? 'walk' : 'sneak'));
if ($('btnProne')) $('btnProne').addEventListener('click', () => setFootMode(footMode === 'prone' ? 'walk' : 'prone'));
if ($('btnMP')) $('btnMP').addEventListener('click', mpOpen);
if ($('btnMPMenu')) $('btnMPMenu').addEventListener('click', () => { $('menu').classList.add('hidden'); mpCameFromMenu = true; mpOpen(); });
if ($('mpClose')) $('mpClose').addEventListener('click', mpCloseScreen);
if ($('mpLeave')) $('mpLeave').addEventListener('click', () => { mpDisconnect(); toast('خرجت من الغرفة'); });
if ($('mpHost')) $('mpHost').addEventListener('click', () => {
  const room = ($('mpRoom') && $('mpRoom').value.trim()) || '1234';
  const nm = ($('mpName') && $('mpName').value.trim()) || 'لاعب';
  save.mpName = nm; persist();
  mpHost(room, nm);
});
if ($('mpJoin')) $('mpJoin').addEventListener('click', () => {
  const host = ($('mpHost') && $('mpHost').value.trim()) || location.hostname || '127.0.0.1';
  const room = ($('mpRoom') && $('mpRoom').value.trim()) || '1234';
  const nm = ($('mpName') && $('mpName').value.trim()) || 'لاعب';
  save.mpName = nm;
  persist();
  mpConnect(host, room, nm);
});

/* ---------------- boot ---------------- */
window.addEventListener('error', (e) => {
  const b = document.getElementById('errbox');
  if (b) { b.style.display = 'block'; b.textContent = 'خطأ: ' + (e.message || e.error); }
});
window.addEventListener('unhandledrejection', (e) => {
  const b = document.getElementById('errbox');
  if (b) { b.style.display = 'block'; b.textContent = 'خطأ: ' + (e.reason && e.reason.message ? e.reason.message : e.reason); }
});

async function boot() {
  if (params.get('car')) { save.car = params.get('car'); if (save.owned.indexOf(save.car) < 0) save.owned.push(save.car); }
  await buildCar(save.car);
  carBaseY = carRoot.position.y;
  if (params.get('screen') === 'garage') {
    if (params.get('tab')) {
      bayTab = params.get('tab');
      const firstOfTab = CARS.findIndex((cc, ii) => tabOf(CARS[ii]) === bayTab);
      if (firstOfTab >= 0) srIdx = firstOfTab;
    }
    openGarageScreen();
    if (params.get('tab')) setTimeout(() => applyTab(params.get('tab')), 1200);
  }
  if (SHOT) {
    const id = params.get('level') || 'city';
    const li = Math.max(0, LEVELS.findIndex((l) => l.id === id));
    state.levelIndex = li;
    await applyLevel(li);
    state.cam = params.get('cam') === 'chase' ? 'chase' : 'cockpit';
    if (params.get('cam') === 'top') {
      window.__topCamOn = true;
      window.__topCam = setInterval(() => {
        try {
          const p = carRoot.position;
          camera.position.set(p.x, 180, p.z + 1);
          camera.lookAt(p.x, 0, p.z);
          camera.updateProjectionMatrix();
        } catch (e) {}
      }, 16);
    }
    if (!params.get('foot')) { state.mode = 'car'; if (walkerObj) { try { world.remove(walkerObj); } catch (e) {} walkerObj = null; } }
    if (!hasCockpit(save.car)) state.cam = 'chase';
    if (params.get('foot') === '1') {
      const t = setInterval(() => {
        if (state.phase !== 'playing') return;
        if (state.mode !== 'walk') { try { toggleExit(); } catch (e) {} }
        else if (!walkerObj) { try { spawnWalker(); } catch (e) {} }
        if (window.__walker) clearInterval(t);
      }, 600);
      setTimeout(() => clearInterval(t), 25000);
    }
    if (params.get('map') === '1') { drawMap(); }
    if (params.get('gallery') === '1') { setTimeout(openGallery, 400); }
    if (params.get('shop') === '1') { setTimeout(openShop, 500); }
    if (params.get('door') === '1') { setTimeout(() => { const a = parseFloat(params.get('doora') || '1.1'); window.__srDoor && window.__srDoor(a); }, 3400); }
    if (params.get('section') === 'armory') { setTimeout(() => showSection('armory'), 900); }
    if (params.get('section') === 'chars') { setTimeout(() => showSection('chars'), 900); }
    if (params.get('wheel') === '1') { setTimeout(() => { if ($('hud')) $('hud').classList.remove('hidden'); openWpnWheel(); }, 1400); }
    if (params.get('mpnative') === '1') { mpInstallNativeShim(); MP.native = true; }
    if (params.get('menu') === '1') { setTimeout(openMenu, 400); }
    if (params.get('walkmove') === '1') { setTimeout(() => { input.gas = true; }, 900); }
    if (params.get('weather')) { setTimeout(() => applyWeather(params.get('weather'), true), 500); }
    if (params.get('footmode')) { setTimeout(() => setFootMode(params.get('footmode')), 1200); }
    if (params.get('missions') === '1') { setTimeout(openMissions, 400); }
    if (params.get('startmission')) { setTimeout(() => { startMission(parseInt(params.get('startmission'), 10) || 0); }, 600); }
    if (params.get('testmission') === '1') {
      setTimeout(async () => {
        const before = save.money;
        const wasDone = missionDone(0), nextWasOpen = missionUnlocked(1);
        await startMission(0);
        setTimeout(() => {
          state.progress = currentLevel.objective.target;
          finishLevel(true);
          setTimeout(() => {
            console.log('MT ' + JSON.stringify({
              before: before, after: save.money, delta: save.money - before,
              reward: MISSIONS[0].reward, wasDone: wasDone, nowDone: missionDone(0),
              nextWasOpen: nextWasOpen, nextNowOpen: missionUnlocked(1), mission: currentMission,
            }));
          }, 400);
        }, 1500);
      }, 700);
    }
    if (params.get('mp') === '1') { setTimeout(mpOpen, 500); }
    if (params.get('mpjoin') === '1') {
      setTimeout(() => { save.mpName = 'علي'; mpConnect('127.0.0.1', '1234', 'علي'); }, 400);
    }
    if (params.get('mpfake') === '1') {
      setTimeout(() => {
        mpApply('fake1', { x: state.pos.x + 6, z: state.pos.z - 12, h: 0.4, name: 'سالم', car: 'shabah', char: 'hiker' });
        mpApply('fake2', { x: state.pos.x - 7, z: state.pos.z - 18, h: -0.5, name: 'نايف', car: 'shas', char: 'casual-walker' });
        MP.on = true; MP.room = '1234'; mpSyncUI();
      }, 1200);
    }
    if (params.get('wlist') === '1') { setTimeout(() => { state.speed = 0; toggleExit(); setTimeout(openWeaponList, 1200); }, 700); }
    if (params.get('walk') === '1') { state.speed = 0; setTimeout(() => { state.speed = 0; toggleExit(); }, 900); }
    if (params.get('noui') === '1') { const h = document.getElementById('hud'); if (h) { h.style.display = 'none'; } }
    state.phase = 'playing';
    const sp = parseFloat(params.get('speed') || '45');
    state.speed = sp / 3.6;
    if (params.get('steer')) { state.steer = parseFloat(params.get('steer')); input.steerDirect = state.steer; }
    const p = params.get('pos');
    if (p) {
      const parts = p.split(',').map(Number);
      state.pos.set(parts[0], 0, parts[1]);
      state.heading = parts[2] || 0;
      carRoot.position.x = parts[0]; carRoot.position.z = parts[1];
      carRoot.rotation.y = state.heading;
    }
    $('menu').classList.add('hidden');
    $('hud').classList.remove('hidden');
    updateCamera(0, true);
  } else {
    await applyLevel(0);
    openMenu();
  }
  $('boot').classList.add('gone');
  requestAnimationFrame(loop);
  if (state.cam === 'cockpit') { updateCamera(0, true); renderMirror(); }
  setTimeout(() => { window.__ready = true; }, 600);
  const sp = document.getElementById('splash');
  if (sp && !params.has('nosp')) {
    window.__splashDone = false;
    setTimeout(() => { sp.classList.add('gone'); setTimeout(() => { sp.style.display = 'none'; window.__splashDone = true; }, 700); }, parseInt(params.get('spms') || '2200', 10));
  } else if (sp) { sp.style.display = 'none'; window.__splashDone = true; }
}

window.__diag = () => ({
  driver: (() => { try { return 'built=' + !!driverBody + ' vis=' + (driverBody ? driverBody.visible : '-') + ' cam=' + state.cam + ' car=' + !!carRoot; } catch (e) { return 'ERR ' + e.message; } })(),
  door: (() => { try { const el = document.getElementById('btnDoor'); return 'd=' + (walkerObj ? walkerCarDist().toFixed(2) : 'no-walker') + ' el=' + (!!el) + ' cls=' + (el ? el.className : '-'); } catch (e) { return 'ERR ' + e.message; } })(),
  frames, phase: state.phase, level: currentLevel.id, cam: state.cam,
  speed: +state.speed.toFixed(1), progress: state.progress,
  calls: renderer.info.render.calls, tris: renderer.info.render.triangles,
  colliders: colliders.length, coins: coinData.length, wheels: wheelPivots.length,
  car: !!carModel, pixelRatio: renderer.getPixelRatio(),
  mode: state.mode, door: window.__doorFound || null, doorRot: doorNode ? +doorNode.rotation.y.toFixed(3) : null, peds: peds.length,
  wheelW: [+wheelWorld.x.toFixed(2), +wheelWorld.y.toFixed(2), +wheelWorld.z.toFixed(2)],
  steer: +state.steer.toFixed(2),
  wpos: (() => { if (!steerWheelNode) return null; carRoot.updateMatrixWorld(true); const p = steerWheelNode.getWorldPosition(new THREE.Vector3()); return [+p.x.toFixed(3), +p.y.toFixed(3), +p.z.toFixed(3)]; })(),
  eye: [+cockpitEye.x.toFixed(2), +cockpitEye.y.toFixed(2), +cockpitEye.z.toFixed(2)],
});

boot();
