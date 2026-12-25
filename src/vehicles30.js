/**
 * ============================================================================
 *  أرض سبأ — وحدة المركبات (GLB)  |  vehicles30.js  |  v2.0.0
 * ============================================================================
 *  الوحدة تحمّل موديلات GLB حقيقية عند الطلب من assets/vehicles/، وتُعيد لكل
 *  مركبة: { group, wheels[], door, seat, box3 } مع تلوين وتنويع بالمعاملات.
 *
 *  متطلبات الاستيراد (importmap) في index.html:
 *    "three": "./three.module.js",
 *    "three/addons/": "./node_modules/three/examples/jsm/"   ← مطلوبة لـ GLTFLoader
 *
 *  الاستخدام:
 *    import { createVehicle, preloadVehicles, updateVehicle } from './vehicles30.js';
 *
 *    const veh = createVehicle('sedan-sanaa');   // يرجع فوراً (الملف يُحمَّل بالخلفية)
 *    scene.add(veh.group);
 *    await veh.ready;                            // ينتهي التحميل
 *    veh.setColor(0xb03a2e);                     // تلوين
 *
 *    // في حلقة اللعبة:
 *    updateVehicle(veh, dt, speed, steer);       // دوران العجلات + إشارات الشرطة
 *
 *  قاعدة الأمان: لو ملف الموديل ناقص أو فشل تحميله، المركبة تصير
 *  `missing = true` و`group.visible = false` — يعني ما تظهر للمستخدم أبداً.
 * ============================================================================
 */

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export const VEHICLE_API_VERSION = '2.0.0';

/* ==========================================================================
   1) قائمة الموديلات (manifest) — أضف/غيّر ملفاً هنا فقط
   ========================================================================== */

/**
 * كل مدخل: 
 *  id       معرّف الموديل المستخدم في تعريفات المركبات
 *  file     مسار GLB (نسبة إلى جذر الموقع)
 *  type     car | bike | bus
 *  length   الطول الحقيقي بالمتر (الوحدة تعاير المقياس عليه)
 *  wheels   أسماء عقد العجلات داخل الملف (تُكتشف تلقائياً لو فاضية)
 *  colorable هل نلوّن المادة الأساسية
 *  bodyMaterial اسم مادة الهيكل داخل الملف (مثال: 'body' أو 'paint') — التلوين يستهدفها
 *  license  الترخيص (يُنسخ في CREDITS.md)
 *  source   رابط المصدر
 */
export const MANIFEST = [
  {
    id: 'sedan', file: 'assets/vehicles/sedan_black.glb', type: 'car', length: 4.60,
    wheels: ['wheel-front-left', 'wheel-front-right', 'wheel-back-left', 'wheel-back-right'],
    colorable: true, license: 'TBD', source: 'TBD'
  },
  {
    id: 'suv', file: 'assets/vehicles/suv.glb', type: 'car', length: 4.85,
    wheels: ['wheel-front-left', 'wheel-front-right', 'wheel-back-left', 'wheel-back-right'],
    colorable: true, license: 'TBD', source: 'TBD'
  },
  {
    id: 'pickup', file: 'assets/vehicles/pickup.glb', type: 'car', length: 5.30,
    wheels: ['wheel-front-left', 'wheel-front-right', 'wheel-back-left', 'wheel-back-right'],
    colorable: true, license: 'TBD', source: 'TBD'
  },
  {
    id: 'van', file: 'assets/vehicles/van.glb', type: 'car', length: 5.10,
    wheels: ['wheel-front-left', 'wheel-front-right', 'wheel-back-left', 'wheel-back-right'],
    colorable: true, license: 'TBD', source: 'TBD'
  },
  {
    id: 'minibus', file: 'assets/vehicles/minibus.glb', type: 'bus', length: 6.20,
    wheels: ['wheel-front-left', 'wheel-front-right', 'wheel-back-left', 'wheel-back-right'],
    colorable: true, license: 'TBD', source: 'TBD'
  },
  {
    id: 'coupe', file: 'assets/vehicles/sedan_white.glb', type: 'car', length: 4.55,
    wheels: ['wheel-front-left', 'wheel-front-right', 'wheel-back-left', 'wheel-back-right'],
    colorable: true, license: 'TBD', source: 'TBD'
  },
  {
    id: 'bike', file: 'assets/vehicles/motorcycle.glb', type: 'bike', length: 2.10,
    wheels: ['wheel-front', 'wheel-back'], colorable: true, license: 'TBD', source: 'TBD'
  },
  {
    id: 'concept',
    files: ['assets/vehicles/car_concept_body.glb', 'assets/vehicles/car_concept_interior.glb'],
    type: 'car', length: 4.36,
    wheels: ['wheel-front-left', 'wheel-front-right', 'wheel-back-left', 'wheel-back-right'],
    colorable: true, bodyMaterial: 'Paint 1 Carmine',
    license: 'CC BY 4.0', source: 'https://github.com/KhronosGroup/glTF-Sample-Assets'
  }
];

/* ── أسطول vinish.dev (CC BY 4.0) — داخلية حقيقية، +Z أمام، عجلات وطارة عقد منفصلة ── */
const V3_MANIFEST = [
  { id: 'v3-executive-sedan', file: 'assets/vehicles/v3/executive-sedan.glb', type: 'car', length: 5.01,
    wheels: ['wheel_fl','wheel_fr','wheel_rl','wheel_rr'], colorable: false, v3: true,
    license: 'CC BY 4.0', source: 'https://vinish.dev/free-3d-models/realistic-cars' },
  { id: 'v3-sport-sedan', file: 'assets/vehicles/v3/sport-sedan.glb', type: 'car', length: 4.81,
    wheels: ['wheel_fl','wheel_fr','wheel_rl','wheel_rr'], colorable: false, v3: true,
    license: 'CC BY 4.0', source: 'https://vinish.dev/free-3d-models/realistic-cars' },
  { id: 'v3-hot-hatchback', file: 'assets/vehicles/v3/hot-hatchback.glb', type: 'car', length: 4.22,
    wheels: ['wheel_fl','wheel_fr','wheel_rl','wheel_rr'], colorable: false, v3: true,
    license: 'CC BY 4.0', source: 'https://vinish.dev/free-3d-models/realistic-cars' },
  { id: 'v3-retro-city-car', file: 'assets/vehicles/v3/retro-city-car.glb', type: 'car', length: 3.59,
    wheels: ['wheel_fl','wheel_fr','wheel_rl','wheel_rr'], colorable: false, v3: true,
    license: 'CC BY 4.0', source: 'https://vinish.dev/free-3d-models/realistic-cars' },
  { id: 'v3-luxury-suv', file: 'assets/vehicles/v3/luxury-suv.glb', type: 'car', length: 4.96,
    wheels: ['wheel_fl','wheel_fr','wheel_rl','wheel_rr'], colorable: false, v3: true,
    license: 'CC BY 4.0', source: 'https://vinish.dev/free-3d-models/realistic-cars' },
  { id: 'v3-electric-fastback', file: 'assets/vehicles/v3/electric-fastback.glb', type: 'car', length: 4.6,
    wheels: ['wheel_fl','wheel_fr','wheel_rl','wheel_rr'], colorable: false, v3: true,
    license: 'CC BY 4.0', source: 'https://vinish.dev/free-3d-models/realistic-cars' },
  { id: 'v3-grand-tourer', file: 'assets/vehicles/v3/grand-tourer.glb', type: 'car', length: 4.78,
    wheels: ['wheel_fl','wheel_fr','wheel_rl','wheel_rr'], colorable: false, v3: true,
    license: 'CC BY 4.0', source: 'https://vinish.dev/free-3d-models/realistic-cars' },
  { id: 'v3-muscle-coupe', file: 'assets/vehicles/v3/muscle-coupe.glb', type: 'car', length: 4.87,
    wheels: ['wheel_fl','wheel_fr','wheel_rl','wheel_rr'], colorable: false, v3: true,
    license: 'CC BY 4.0', source: 'https://vinish.dev/free-3d-models/realistic-cars' },
];
MANIFEST.push(...V3_MANIFEST);
MANIFEST.push(
  { id: 'bus-electric-bus', file: 'assets/vehicles/buses/electric-bus.glb', type: 'bus', length: 12.16,
    wheels: ['wheel_front_l','wheel_front_r','wheel_rear_l','wheel_rear_r'], colorable: false, v3: true, doors: true,
    license: 'CC BY 4.0', source: 'https://vinish.dev/free-3d-models/buses' },
  { id: 'bus-articulated-bus', file: 'assets/vehicles/buses/articulated-bus.glb', type: 'bus', length: 17.97,
    wheels: ['wheel_front_l','wheel_front_r','wheel_rear_l','wheel_rear_r','wheel_middle_l','wheel_middle_r'], colorable: false, v3: true, doors: true,
    license: 'CC BY 4.0', source: 'https://vinish.dev/free-3d-models/buses' },
  { id: 'bus-trolleybus', file: 'assets/vehicles/buses/trolleybus.glb', type: 'bus', length: 12.34,
    wheels: ['wheel_front_l','wheel_front_r','wheel_rear_l','wheel_rear_r'], colorable: false, v3: true, doors: true,
    license: 'CC BY 4.0', source: 'https://vinish.dev/free-3d-models/buses' },
  { id: 'bus-city-bus', file: 'assets/vehicles/buses/city-bus.glb', type: 'bus', length: 12.17,
    wheels: ['wheel_front_l','wheel_front_r','wheel_rear_l','wheel_rear_r'], colorable: false, v3: true,
    doors: true, license: 'CC BY 4.0', source: 'https://vinish.dev/free-3d-models/buses' },
  { id: 'bus-minibus', file: 'assets/vehicles/buses/minibus.glb', type: 'bus', length: 6.96,
    wheels: ['wheel_front_l','wheel_front_r','wheel_rear_l','wheel_rear_r'], colorable: false, v3: true,
    doors: true, license: 'CC BY 4.0', source: 'https://vinish.dev/free-3d-models/buses' },
  { id: 'bus-school-bus', file: 'assets/vehicles/buses/school-bus.glb', type: 'bus', length: 9.52,
    wheels: ['wheel_front_l','wheel_front_r','wheel_rear_l','wheel_rear_r'], colorable: false, v3: true,
    doors: true, license: 'CC BY 4.0', source: 'https://vinish.dev/free-3d-models/buses' },
  { id: 'bus-vintage-bus', file: 'assets/vehicles/buses/vintage-bus.glb', type: 'bus', length: 9.02,
    wheels: ['wheel_front_l','wheel_front_r','wheel_rear_l','wheel_rear_r'], colorable: false, v3: true,
    doors: true, license: 'CC BY 4.0', source: 'https://vinish.dev/free-3d-models/buses' },
  { id: 'bus-double-decker-bus', file: 'assets/vehicles/buses/double-decker-bus.glb', type: 'bus', length: 11.13,
    wheels: ['wheel_front_l','wheel_front_r','wheel_rear_l','wheel_rear_r'], colorable: false, v3: true,
    doors: true, license: 'CC BY 4.0', source: 'https://vinish.dev/free-3d-models/buses' },
  { id: 'truck-tractor', file: 'assets/vehicles/trucks/tractor-unit.glb', lodFile: 'assets/vehicles/trucks/tractor-unit-lod.glb', type: 'truck', length: 5.98,
    wheels: ['Wheel_1_Left','Wheel_1_Right','Wheel_2_Left','Wheel_2_Right'], colorable: true, v3: true,
    license: 'CC BY 4.0', source: 'https://vinish.dev/free-3d-models/trucks' },
  { id: 'truck-box', file: 'assets/vehicles/trucks/box-truck.glb', lodFile: 'assets/vehicles/trucks/box-truck-lod.glb', type: 'truck', length: 6.65,
    wheels: ['Wheel_1_Left','Wheel_1_Right','Wheel_2_Left','Wheel_2_Right'], colorable: true, v3: true, doors: true,
    license: 'CC BY 4.0', source: 'https://vinish.dev/free-3d-models/trucks' },
  { id: 'truck-tipper', file: 'assets/vehicles/trucks/tipper-truck.glb', lodFile: 'assets/vehicles/trucks/tipper-truck-lod.glb', type: 'truck', length: 8.08,
    wheels: ['Wheel_1_Left','Wheel_1_Right','Wheel_2_Left','Wheel_2_Right','Wheel_3_Left','Wheel_3_Right','Wheel_4_Left','Wheel_4_Right'], colorable: true, v3: true,
    license: 'CC BY 4.0', source: 'https://vinish.dev/free-3d-models/trucks' },
  { id: 'truck-flatbed', file: 'assets/vehicles/trucks/flatbed-truck.glb', lodFile: 'assets/vehicles/trucks/flatbed-truck-lod.glb', type: 'truck', length: 8.88,
    wheels: ['Wheel_1_Left','Wheel_1_Right','Wheel_2_Left','Wheel_2_Right','Wheel_3_Left','Wheel_3_Right'], colorable: true, v3: true,
    license: 'CC BY 4.0', source: 'https://vinish.dev/free-3d-models/trucks' },
  { id: 'tuktuk', file: 'assets/vehicles/tuktuk/thai-tuk-tuk.glb', type: 'tuktuk', length: 1.91,
    wheels: ['wheel_front','wheel_rear_l','wheel_rear_r'], colorable: true, v3: true, license: 'CC0', source: 'https://mint.gg/free-3d-models/thai-tuk-tuk',
    wheelSplit: [
      { name: 'wheel_front',  c: [0.00, -0.44,  0.74], r: 0.185 },
      { name: 'wheel_rear_l', c: [-0.36, -0.43, -0.51], r: 0.20 },
      { name: 'wheel_rear_r', c: [ 0.36, -0.43, -0.51], r: 0.20 }
    ] },
  { id: 'truck-longnose', file: 'assets/vehicles/trucks/long-nose-truck.glb', lodFile: 'assets/vehicles/trucks/long-nose-truck-lod.glb', type: 'truck', length: 7.75,
    wheels: ['Wheel_1_Left','Wheel_1_Right','Wheel_2_Left','Wheel_2_Right','Wheel_3_Left','Wheel_3_Right'], colorable: true, v3: true,
    license: 'CC BY 4.0', source: 'https://vinish.dev/free-3d-models/trucks' },
);

/* ── السيارات الفخمة الاثنتا عشرة (vinish premium) ───────────────────── */
const LUX_CARS = [
  ['flagship-luxury-saloon','سيدان رئاسي',      5.46,2.30,1.64, 250, 4.2, 200, 90],
  ['v12-grand-tourer','جران تورر V12',          4.78,2.08,1.33, 290, 4.8, 170, 80],
  ['apex-longtail-hypercar','هايبركار أبيركس',   5.16,2.07,1.13, 340, 5.6, 120, 70],
  ['vip-luxury-van','فان VIP',                  5.97,2.56,2.73, 180, 2.6, 220, 90],
  ['modern-luxury-convertible','كشف فخم حديث',   5.03,1.98,1.36, 280, 4.6, 160, 75],
  ['seventies-luxury-convertible','كشف فخم السبعينات', 6.08,2.18,1.30, 220, 3.6, 180, 95],
  ['grand-fin-convertible','كشف بذيل',           5.93,2.14,1.25, 240, 3.8, 175, 90],
  ['riviera-boat-tail-speedster','سبيدستر ريفييرا', 4.60,1.74,1.11, 300, 5.0, 140, 70],
  ['azure-v12-grand-spider','سبايدر V12',        4.65,1.97,1.17, 320, 5.2, 145, 75],
  ['desert-performance-pickup','بيك آب صحراوي',   5.72,2.29,2.08, 200, 3.0, 240, 110],
  ['luxury-crew-cab-pickup','بيك آب طاقم فخم',    5.72,2.29,1.94, 195, 2.9, 235, 105],
  ['electric-luxury-fastback','فاستباك كهربائية', 4.60,2.10,1.40, 250, 4.4, 190, 0],
];
for (const [f,nm,L,W,H,spd,acc,dur,fuel] of LUX_CARS) {
  MANIFEST.push({ id: 'lux-' + f, file: 'v3/' + f + '.glb', type: 'car', length: L, colorable: false,
    v3: true, doors: true, license: 'CC BY 4.0', source: 'https://vinish.dev/free-3d-models/premium-vehicles',
    wheels: (f === 'vip-luxury-van'
      ? ['wheel_front_l','wheel_front_r','wheel_rear_l','wheel_rear_r']
      : ['wheel_fl','wheel_fr','wheel_rl','wheel_rr']) });
}
MANIFEST.push({ id: 'v3-mid-engine-supercar', file: 'assets/vehicles/v3/mid-engine-supercar.glb', type: 'car', length: 4.6 });
const LOD_MAP = {"v3/apex-longtail-hypercar-lod.glb": "assets/vehicles/apex-longtail-hypercar-lod.glb", "v3/apex-longtail-hypercar.glb": "assets/vehicles/apex-longtail-hypercar-lod.glb", "apex-longtail-hypercar-lod.glb": "assets/vehicles/apex-longtail-hypercar-lod.glb", "apex-longtail-hypercar.glb": "assets/vehicles/apex-longtail-hypercar-lod.glb", "v3/armored-suv-lod.glb": "assets/vehicles/armored-suv-lod.glb", "v3/armored-suv.glb": "assets/vehicles/armored-suv-lod.glb", "armored-suv-lod.glb": "assets/vehicles/armored-suv-lod.glb", "armored-suv.glb": "assets/vehicles/armored-suv-lod.glb", "v3/azure-v12-grand-spider-lod.glb": "assets/vehicles/azure-v12-grand-spider-lod.glb", "v3/azure-v12-grand-spider.glb": "assets/vehicles/azure-v12-grand-spider-lod.glb", "azure-v12-grand-spider-lod.glb": "assets/vehicles/azure-v12-grand-spider-lod.glb", "azure-v12-grand-spider.glb": "assets/vehicles/azure-v12-grand-spider-lod.glb", "v3/boxy-off-roader-lod.glb": "assets/vehicles/boxy-off-roader-lod.glb", "v3/boxy-off-roader.glb": "assets/vehicles/boxy-off-roader-lod.glb", "boxy-off-roader-lod.glb": "assets/vehicles/boxy-off-roader-lod.glb", "boxy-off-roader.glb": "assets/vehicles/boxy-off-roader-lod.glb", "v3/desert-performance-pickup-lod.glb": "assets/vehicles/desert-performance-pickup-lod.glb", "v3/desert-performance-pickup.glb": "assets/vehicles/desert-performance-pickup-lod.glb", "desert-performance-pickup-lod.glb": "assets/vehicles/desert-performance-pickup-lod.glb", "desert-performance-pickup.glb": "assets/vehicles/desert-performance-pickup-lod.glb", "v3/electric-fastback-lod.glb": "assets/vehicles/electric-fastback-lod.glb", "v3/electric-fastback.glb": "assets/vehicles/electric-fastback-lod.glb", "electric-fastback-lod.glb": "assets/vehicles/electric-fastback-lod.glb", "electric-fastback.glb": "assets/vehicles/electric-fastback-lod.glb", "v3/electric-luxury-fastback-lod.glb": "assets/vehicles/electric-luxury-fastback-lod.glb", "v3/electric-luxury-fastback.glb": "assets/vehicles/electric-luxury-fastback-lod.glb", "electric-luxury-fastback-lod.glb": "assets/vehicles/electric-luxury-fastback-lod.glb", "electric-luxury-fastback.glb": "assets/vehicles/electric-luxury-fastback-lod.glb", "v3/executive-sedan-lod.glb": "assets/vehicles/executive-sedan-lod.glb", "v3/executive-sedan.glb": "assets/vehicles/executive-sedan-lod.glb", "executive-sedan-lod.glb": "assets/vehicles/executive-sedan-lod.glb", "executive-sedan.glb": "assets/vehicles/executive-sedan-lod.glb", "v3/flagship-luxury-saloon-lod.glb": "assets/vehicles/flagship-luxury-saloon-lod.glb", "v3/flagship-luxury-saloon.glb": "assets/vehicles/flagship-luxury-saloon-lod.glb", "flagship-luxury-saloon-lod.glb": "assets/vehicles/flagship-luxury-saloon-lod.glb", "flagship-luxury-saloon.glb": "assets/vehicles/flagship-luxury-saloon-lod.glb", "v3/grand-fin-convertible-lod.glb": "assets/vehicles/grand-fin-convertible-lod.glb", "v3/grand-fin-convertible.glb": "assets/vehicles/grand-fin-convertible-lod.glb", "grand-fin-convertible-lod.glb": "assets/vehicles/grand-fin-convertible-lod.glb", "grand-fin-convertible.glb": "assets/vehicles/grand-fin-convertible-lod.glb", "v3/grand-tourer-lod.glb": "assets/vehicles/grand-tourer-lod.glb", "v3/grand-tourer.glb": "assets/vehicles/grand-tourer-lod.glb", "grand-tourer-lod.glb": "assets/vehicles/grand-tourer-lod.glb", "grand-tourer.glb": "assets/vehicles/grand-tourer-lod.glb", "v3/hot-hatchback-lod.glb": "assets/vehicles/hot-hatchback-lod.glb", "v3/hot-hatchback.glb": "assets/vehicles/hot-hatchback-lod.glb", "hot-hatchback-lod.glb": "assets/vehicles/hot-hatchback-lod.glb", "hot-hatchback.glb": "assets/vehicles/hot-hatchback-lod.glb", "v3/luxury-crew-cab-pickup-lod.glb": "assets/vehicles/luxury-crew-cab-pickup-lod.glb", "v3/luxury-crew-cab-pickup.glb": "assets/vehicles/luxury-crew-cab-pickup-lod.glb", "luxury-crew-cab-pickup-lod.glb": "assets/vehicles/luxury-crew-cab-pickup-lod.glb", "luxury-crew-cab-pickup.glb": "assets/vehicles/luxury-crew-cab-pickup-lod.glb", "v3/luxury-limousine-lod.glb": "assets/vehicles/luxury-limousine-lod.glb", "v3/luxury-limousine.glb": "assets/vehicles/luxury-limousine-lod.glb", "luxury-limousine-lod.glb": "assets/vehicles/luxury-limousine-lod.glb", "luxury-limousine.glb": "assets/vehicles/luxury-limousine-lod.glb", "v3/luxury-suv-lod.glb": "assets/vehicles/luxury-suv-lod.glb", "v3/luxury-suv.glb": "assets/vehicles/luxury-suv-lod.glb", "luxury-suv-lod.glb": "assets/vehicles/luxury-suv-lod.glb", "luxury-suv.glb": "assets/vehicles/luxury-suv-lod.glb", "v3/mid-engine-supercar-lod.glb": "assets/vehicles/mid-engine-supercar-lod.glb", "v3/mid-engine-supercar.glb": "assets/vehicles/mid-engine-supercar-lod.glb", "mid-engine-supercar-lod.glb": "assets/vehicles/mid-engine-supercar-lod.glb", "mid-engine-supercar.glb": "assets/vehicles/mid-engine-supercar-lod.glb", "v3/modern-luxury-convertible-lod.glb": "assets/vehicles/modern-luxury-convertible-lod.glb", "v3/modern-luxury-convertible.glb": "assets/vehicles/modern-luxury-convertible-lod.glb", "modern-luxury-convertible-lod.glb": "assets/vehicles/modern-luxury-convertible-lod.glb", "modern-luxury-convertible.glb": "assets/vehicles/modern-luxury-convertible-lod.glb", "v3/muscle-coupe-lod.glb": "assets/vehicles/muscle-coupe-lod.glb", "v3/muscle-coupe.glb": "assets/vehicles/muscle-coupe-lod.glb", "muscle-coupe-lod.glb": "assets/vehicles/muscle-coupe-lod.glb", "muscle-coupe.glb": "assets/vehicles/muscle-coupe-lod.glb", "v3/rear-engine-sports-coupe-lod.glb": "assets/vehicles/rear-engine-sports-coupe-lod.glb", "v3/rear-engine-sports-coupe.glb": "assets/vehicles/rear-engine-sports-coupe-lod.glb", "rear-engine-sports-coupe-lod.glb": "assets/vehicles/rear-engine-sports-coupe-lod.glb", "rear-engine-sports-coupe.glb": "assets/vehicles/rear-engine-sports-coupe-lod.glb", "v3/retro-city-car-lod.glb": "assets/vehicles/retro-city-car-lod.glb", "v3/retro-city-car.glb": "assets/vehicles/retro-city-car-lod.glb", "retro-city-car-lod.glb": "assets/vehicles/retro-city-car-lod.glb", "retro-city-car.glb": "assets/vehicles/retro-city-car-lod.glb", "v3/riviera-boat-tail-speedster-lod.glb": "assets/vehicles/riviera-boat-tail-speedster-lod.glb", "v3/riviera-boat-tail-speedster.glb": "assets/vehicles/riviera-boat-tail-speedster-lod.glb", "riviera-boat-tail-speedster-lod.glb": "assets/vehicles/riviera-boat-tail-speedster-lod.glb", "riviera-boat-tail-speedster.glb": "assets/vehicles/riviera-boat-tail-speedster-lod.glb", "v3/seventies-luxury-convertible-lod.glb": "assets/vehicles/seventies-luxury-convertible-lod.glb", "v3/seventies-luxury-convertible.glb": "assets/vehicles/seventies-luxury-convertible-lod.glb", "seventies-luxury-convertible-lod.glb": "assets/vehicles/seventies-luxury-convertible-lod.glb", "seventies-luxury-convertible.glb": "assets/vehicles/seventies-luxury-convertible-lod.glb", "v3/sport-sedan-lod.glb": "assets/vehicles/sport-sedan-lod.glb", "v3/sport-sedan.glb": "assets/vehicles/sport-sedan-lod.glb", "sport-sedan-lod.glb": "assets/vehicles/sport-sedan-lod.glb", "sport-sedan.glb": "assets/vehicles/sport-sedan-lod.glb", "v3/v12-grand-tourer-lod.glb": "assets/vehicles/v12-grand-tourer-lod.glb", "v3/v12-grand-tourer.glb": "assets/vehicles/v12-grand-tourer-lod.glb", "v12-grand-tourer-lod.glb": "assets/vehicles/v12-grand-tourer-lod.glb", "v12-grand-tourer.glb": "assets/vehicles/v12-grand-tourer-lod.glb", "v3/vip-luxury-van-lod.glb": "assets/vehicles/vip-luxury-van-lod.glb", "v3/vip-luxury-van.glb": "assets/vehicles/vip-luxury-van-lod.glb", "vip-luxury-van-lod.glb": "assets/vehicles/vip-luxury-van-lod.glb", "vip-luxury-van.glb": "assets/vehicles/vip-luxury-van-lod.glb", "assets/vehicles/bike-lod.glb": "assets/vehicles/bike-lod.glb", "assets/vehicles/bike.glb": "assets/vehicles/bike-lod.glb", "bike-lod.glb": "assets/vehicles/bike-lod.glb", "bike.glb": "assets/vehicles/bike-lod.glb", "assets/vehicles/car_bus-lod.glb": "assets/vehicles/car_bus-lod.glb", "assets/vehicles/car_bus.glb": "assets/vehicles/car_bus-lod.glb", "car_bus-lod.glb": "assets/vehicles/car_bus-lod.glb", "car_bus.glb": "assets/vehicles/car_bus-lod.glb", "assets/vehicles/car_classic-lod.glb": "assets/vehicles/car_classic-lod.glb", "assets/vehicles/car_classic.glb": "assets/vehicles/car_classic-lod.glb", "car_classic-lod.glb": "assets/vehicles/car_classic-lod.glb", "car_classic.glb": "assets/vehicles/car_classic-lod.glb", "assets/vehicles/car_compact-lod.glb": "assets/vehicles/car_compact-lod.glb", "assets/vehicles/car_compact.glb": "assets/vehicles/car_compact-lod.glb", "car_compact-lod.glb": "assets/vehicles/car_compact-lod.glb", "car_compact.glb": "assets/vehicles/car_compact-lod.glb", "assets/vehicles/car_concept_body-lod.glb": "assets/vehicles/car_concept_body-lod.glb", "assets/vehicles/car_concept_body.glb": "assets/vehicles/car_concept_body-lod.glb", "car_concept_body-lod.glb": "assets/vehicles/car_concept_body-lod.glb", "car_concept_body.glb": "assets/vehicles/car_concept_body-lod.glb", "assets/vehicles/car_concept_interior-lod.glb": "assets/vehicles/car_concept_interior-lod.glb", "assets/vehicles/car_concept_interior.glb": "assets/vehicles/car_concept_interior-lod.glb", "car_concept_interior-lod.glb": "assets/vehicles/car_concept_interior-lod.glb", "car_concept_interior.glb": "assets/vehicles/car_concept_interior-lod.glb", "assets/vehicles/car_hatchback-lod.glb": "assets/vehicles/car_hatchback-lod.glb", "assets/vehicles/car_hatchback.glb": "assets/vehicles/car_hatchback-lod.glb", "car_hatchback-lod.glb": "assets/vehicles/car_hatchback-lod.glb", "car_hatchback.glb": "assets/vehicles/car_hatchback-lod.glb", "assets/vehicles/car_lorry-lod.glb": "assets/vehicles/car_lorry-lod.glb", "assets/vehicles/car_lorry.glb": "assets/vehicles/car_lorry-lod.glb", "car_lorry-lod.glb": "assets/vehicles/car_lorry-lod.glb", "car_lorry.glb": "assets/vehicles/car_lorry-lod.glb", "assets/vehicles/car_muscle-lod.glb": "assets/vehicles/car_muscle-lod.glb", "assets/vehicles/car_muscle.glb": "assets/vehicles/car_muscle-lod.glb", "car_muscle-lod.glb": "assets/vehicles/car_muscle-lod.glb", "car_muscle.glb": "assets/vehicles/car_muscle-lod.glb", "assets/vehicles/car_sedan_classic2-lod.glb": "assets/vehicles/car_sedan_classic2-lod.glb", "assets/vehicles/car_sedan_classic2.glb": "assets/vehicles/car_sedan_classic2-lod.glb", "car_sedan_classic2-lod.glb": "assets/vehicles/car_sedan_classic2-lod.glb", "car_sedan_classic2.glb": "assets/vehicles/car_sedan_classic2-lod.glb", "assets/vehicles/coupe-lod.glb": "assets/vehicles/coupe-lod.glb", "assets/vehicles/coupe.glb": "assets/vehicles/coupe-lod.glb", "coupe-lod.glb": "assets/vehicles/coupe-lod.glb", "coupe.glb": "assets/vehicles/coupe-lod.glb", "assets/vehicles/minibus-lod.glb": "assets/vehicles/minibus-lod.glb", "assets/vehicles/minibus.glb": "assets/vehicles/minibus-lod.glb", "minibus-lod.glb": "assets/vehicles/bus-minibus-lod.glb", "minibus.glb": "assets/vehicles/minibus-lod.glb", "assets/vehicles/minivan-lod.glb": "assets/vehicles/minivan-lod.glb", "assets/vehicles/minivan.glb": "assets/vehicles/minivan-lod.glb", "minivan-lod.glb": "assets/vehicles/minivan-lod.glb", "minivan.glb": "assets/vehicles/minivan-lod.glb", "assets/vehicles/motorcycle-lod.glb": "assets/vehicles/motorcycle-lod.glb", "assets/vehicles/motorcycle.glb": "assets/vehicles/motorcycle-lod.glb", "motorcycle-lod.glb": "assets/vehicles/motorcycle-lod.glb", "motorcycle.glb": "assets/vehicles/motorcycle-lod.glb", "assets/vehicles/pickup-lod.glb": "assets/vehicles/pickup-lod.glb", "assets/vehicles/pickup.glb": "assets/vehicles/pickup-lod.glb", "pickup-lod.glb": "assets/vehicles/pickup-lod.glb", "pickup.glb": "assets/vehicles/pickup-lod.glb", "assets/vehicles/pickup_lowrider-lod.glb": "assets/vehicles/pickup_lowrider-lod.glb", "assets/vehicles/pickup_lowrider.glb": "assets/vehicles/pickup_lowrider-lod.glb", "pickup_lowrider-lod.glb": "assets/vehicles/pickup_lowrider-lod.glb", "pickup_lowrider.glb": "assets/vehicles/pickup_lowrider-lod.glb", "assets/vehicles/pickup_vintage-lod.glb": "assets/vehicles/pickup_vintage-lod.glb", "assets/vehicles/pickup_vintage.glb": "assets/vehicles/pickup_vintage-lod.glb", "pickup_vintage-lod.glb": "assets/vehicles/pickup_vintage-lod.glb", "pickup_vintage.glb": "assets/vehicles/pickup_vintage-lod.glb", "assets/vehicles/police-lod.glb": "assets/vehicles/police-lod.glb", "assets/vehicles/police.glb": "assets/vehicles/police-lod.glb", "police-lod.glb": "assets/vehicles/police-lod.glb", "police.glb": "assets/vehicles/police-lod.glb", "assets/vehicles/sedan-lod.glb": "assets/vehicles/sedan-lod.glb", "assets/vehicles/sedan.glb": "assets/vehicles/sedan-lod.glb", "sedan-lod.glb": "assets/vehicles/sedan-lod.glb", "sedan.glb": "assets/vehicles/sedan-lod.glb", "assets/vehicles/sedan_black-lod.glb": "assets/vehicles/sedan_black-lod.glb", "assets/vehicles/sedan_black.glb": "assets/vehicles/sedan_black-lod.glb", "sedan_black-lod.glb": "assets/vehicles/sedan_black-lod.glb", "sedan_black.glb": "assets/vehicles/sedan_black-lod.glb", "assets/vehicles/sedan_white-lod.glb": "assets/vehicles/sedan_white-lod.glb", "assets/vehicles/sedan_white.glb": "assets/vehicles/sedan_white-lod.glb", "sedan_white-lod.glb": "assets/vehicles/sedan_white-lod.glb", "sedan_white.glb": "assets/vehicles/sedan_white-lod.glb", "assets/vehicles/suv-lod.glb": "assets/vehicles/suv-lod.glb", "assets/vehicles/suv.glb": "assets/vehicles/suv-lod.glb", "suv-lod.glb": "assets/vehicles/suv-lod.glb", "suv.glb": "assets/vehicles/suv-lod.glb", "assets/vehicles/taxi-lod.glb": "assets/vehicles/taxi-lod.glb", "assets/vehicles/taxi.glb": "assets/vehicles/taxi-lod.glb", "taxi-lod.glb": "assets/vehicles/taxi-lod.glb", "taxi.glb": "assets/vehicles/taxi-lod.glb", "assets/vehicles/van-lod.glb": "assets/vehicles/van-lod.glb", "assets/vehicles/van.glb": "assets/vehicles/van-lod.glb", "van-lod.glb": "assets/vehicles/van-lod.glb", "van.glb": "assets/vehicles/van-lod.glb", "assets/vehicles/van_black-lod.glb": "assets/vehicles/van_black-lod.glb", "assets/vehicles/van_black.glb": "assets/vehicles/van_black-lod.glb", "van_black-lod.glb": "assets/vehicles/van_black-lod.glb", "van_black.glb": "assets/vehicles/van_black-lod.glb", "assets/vehicles/trucks/box-truck-lod.glb": "assets/vehicles/box-truck-lod.glb", "assets/vehicles/trucks/box-truck.glb": "assets/vehicles/box-truck-lod.glb", "box-truck-lod.glb": "assets/vehicles/box-truck-lod.glb", "box-truck.glb": "assets/vehicles/box-truck-lod.glb", "assets/vehicles/trucks/flatbed-truck-lod.glb": "assets/vehicles/flatbed-truck-lod.glb", "assets/vehicles/trucks/flatbed-truck.glb": "assets/vehicles/flatbed-truck-lod.glb", "flatbed-truck-lod.glb": "assets/vehicles/flatbed-truck-lod.glb", "flatbed-truck.glb": "assets/vehicles/flatbed-truck-lod.glb", "assets/vehicles/trucks/long-nose-truck-lod.glb": "assets/vehicles/long-nose-truck-lod.glb", "assets/vehicles/trucks/long-nose-truck.glb": "assets/vehicles/long-nose-truck-lod.glb", "long-nose-truck-lod.glb": "assets/vehicles/long-nose-truck-lod.glb", "long-nose-truck.glb": "assets/vehicles/long-nose-truck-lod.glb", "assets/vehicles/trucks/tipper-truck-lod.glb": "assets/vehicles/tipper-truck-lod.glb", "assets/vehicles/trucks/tipper-truck.glb": "assets/vehicles/tipper-truck-lod.glb", "tipper-truck-lod.glb": "assets/vehicles/tipper-truck-lod.glb", "tipper-truck.glb": "assets/vehicles/tipper-truck-lod.glb", "assets/vehicles/trucks/tractor-unit-lod.glb": "assets/vehicles/tractor-unit-lod.glb", "assets/vehicles/trucks/tractor-unit.glb": "assets/vehicles/tractor-unit-lod.glb", "tractor-unit-lod.glb": "assets/vehicles/tractor-unit-lod.glb", "tractor-unit.glb": "assets/vehicles/tractor-unit-lod.glb", "assets/vehicles/buses/articulated-bus-lod.glb": "assets/vehicles/bus-articulated-bus-lod.glb", "assets/vehicles/buses/articulated-bus.glb": "assets/vehicles/bus-articulated-bus-lod.glb", "articulated-bus-lod.glb": "assets/vehicles/bus-articulated-bus-lod.glb", "assets/vehicles/buses/city-bus-lod.glb": "assets/vehicles/bus-city-bus-lod.glb", "assets/vehicles/buses/city-bus.glb": "assets/vehicles/bus-city-bus-lod.glb", "city-bus-lod.glb": "assets/vehicles/bus-city-bus-lod.glb", "assets/vehicles/buses/double-decker-bus-lod.glb": "assets/vehicles/bus-double-decker-bus-lod.glb", "assets/vehicles/buses/double-decker-bus.glb": "assets/vehicles/bus-double-decker-bus-lod.glb", "double-decker-bus-lod.glb": "assets/vehicles/bus-double-decker-bus-lod.glb", "assets/vehicles/buses/electric-bus-lod.glb": "assets/vehicles/bus-electric-bus-lod.glb", "assets/vehicles/buses/electric-bus.glb": "assets/vehicles/bus-electric-bus-lod.glb", "electric-bus-lod.glb": "assets/vehicles/bus-electric-bus-lod.glb", "assets/vehicles/buses/minibus-lod.glb": "assets/vehicles/bus-minibus-lod.glb", "assets/vehicles/buses/minibus.glb": "assets/vehicles/bus-minibus-lod.glb", "assets/vehicles/buses/school-bus-lod.glb": "assets/vehicles/bus-school-bus-lod.glb", "assets/vehicles/buses/school-bus.glb": "assets/vehicles/bus-school-bus-lod.glb", "school-bus-lod.glb": "assets/vehicles/bus-school-bus-lod.glb", "assets/vehicles/buses/trolleybus-lod.glb": "assets/vehicles/bus-trolleybus-lod.glb", "assets/vehicles/buses/trolleybus.glb": "assets/vehicles/bus-trolleybus-lod.glb", "trolleybus-lod.glb": "assets/vehicles/bus-trolleybus-lod.glb", "assets/vehicles/buses/vintage-bus-lod.glb": "assets/vehicles/bus-vintage-bus-lod.glb", "assets/vehicles/buses/vintage-bus.glb": "assets/vehicles/bus-vintage-bus-lod.glb", "vintage-bus-lod.glb": "assets/vehicles/bus-vintage-bus-lod.glb", "assets/vehicles/tuktuk/thai-tuk-tuk-lod.glb": "assets/vehicles/thai-tuk-tuk-lod.glb", "assets/vehicles/tuktuk/thai-tuk-tuk.glb": "assets/vehicles/thai-tuk-tuk-lod.glb", "thai-tuk-tuk-lod.glb": "assets/vehicles/thai-tuk-tuk-lod.glb", "thai-tuk-tuk.glb": "assets/vehicles/thai-tuk-tuk-lod.glb", "buses/articulated-bus-lod.glb": "assets/vehicles/bus-articulated-bus-lod.glb", "buses/city-bus-lod.glb": "assets/vehicles/bus-city-bus-lod.glb", "buses/double-decker-bus-lod.glb": "assets/vehicles/bus-double-decker-bus-lod.glb", "buses/electric-bus-lod.glb": "assets/vehicles/bus-electric-bus-lod.glb", "buses/minibus-lod.glb": "assets/vehicles/bus-minibus-lod.glb", "buses/school-bus-lod.glb": "assets/vehicles/bus-school-bus-lod.glb", "buses/trolleybus-lod.glb": "assets/vehicles/bus-trolleybus-lod.glb", "buses/vintage-bus-lod.glb": "assets/vehicles/bus-vintage-bus-lod.glb"};
for (const mm of MANIFEST) {
  if (!mm.file && Array.isArray(mm.files)) mm.file = mm.files[0];
  if (!mm.file) continue;
  const p = mm.file, bn = p.split('/').pop();
  const lf = LOD_MAP[p] || (/\/buses\//.test(p) ? LOD_MAP['buses/' + bn] : null) || LOD_MAP[bn];
  if (lf) mm.lodFile = lf;
}
const MODEL_BY_ID = new Map(MANIFEST.map(m => [m.id, m]));

/** المقاسات الحقيقية المستهدفة (متر) — يُعاير عليها الموديل بعد التحميل. */
export const REAL_SIZE = {
  sedan:    { L: 4.45, W: 1.84, H: 1.46 },
  coupe:    { L: 4.53, W: 1.85, H: 1.42 },
  suv:      { L: 4.80, W: 1.95, H: 1.95 },
  police:   { L: 4.90, W: 1.90, H: 1.50 },
  taxi:     { L: 4.00, W: 1.75, H: 1.60 },
  pickup:   { L: 5.40, W: 1.85, H: 1.85 },
  minibus:  { L: 4.30, W: 1.75, H: 1.95 },
  bike:     { L: 2.10, W: 0.80, H: 1.15 },
  concept:  { L: 4.36, W: 1.95, H: 1.32 }
};

/* ==========================================================================
   2) تعريفات المركبات (٣٠) — تنويع بالمعاملات على الموديلات
   ========================================================================== */

/**
 * color   لون الطلاء
 * kit     police | taxi | none
 * extras  { lightbar, taxiSign, bullbar, rack, cargo, badge, stripes }
 * lift    رفع التعليق بالمتر
 * wheelScale  تكبير الجنوط
 */
export const VEHICLE_DEFS = [
  // ── سيدان ────────────────────────────────────────────────────────────────
  { id: 'sedan-sanaa',   name: 'صنعاء كلاسيك',   model: 'sedan', maxSpeed: 175, accel: 3.3, durability: 100, fuel: 50, seats: 5, color: 0xcfc6b4 },
  { id: 'sedan-ibb',     name: 'إب سيدان',       model: 'sedan', maxSpeed: 165, accel: 3.0, durability: 95,  fuel: 45, seats: 5, color: 0xeceae2 },
  { id: 'sedan-shibam',  name: 'شبام فخم',       model: 'sedan', maxSpeed: 200, accel: 3.4, durability: 150, fuel: 95, seats: 5, color: 0x1d2430, wheelScale: 1.12, extras: { chrome: true } },

  // ── دفع رباعي ────────────────────────────────────────────────────────────
  { id: 'suv-marib',     name: 'مأرب SUV',       model: 'suv', maxSpeed: 190, accel: 3.2, durability: 140, fuel: 85, seats: 5, color: 0x39493e, extras: { rack: true } },
  { id: 'suv-bayda',     name: 'البيضاء SUV',    model: 'suv', maxSpeed: 180, accel: 3.0, durability: 135, fuel: 80, seats: 5, color: 0xd6d2c6, extras: { rack: true } },
  { id: 'suv-jawf',      name: 'الجوف صحراوي',   model: 'suv', maxSpeed: 195, accel: 3.3, durability: 145, fuel: 95, seats: 5, color: 0x7a6a4f, lift: 0.14, wheelScale: 1.18, extras: { lightbar: true, bullbar: true, rack: true, stripes: true } },
  { id: 'pickup-amran',  name: 'عمران بيك أب مغطى', model: 'pickup', maxSpeed: 155, accel: 2.5, durability: 128, fuel: 70, seats: 5, color: 0x8c6a3f, extras: { cargo: true } },

  // ── فان وحافلة صغيرة ─────────────────────────────────────────────────────
  { id: 'van-hadramout', name: 'حضرموت فان',     model: 'van', maxSpeed: 145, accel: 2.2, durability: 120, fuel: 70, seats: 7, color: 0xeceade },
  { id: 'van-seiyun',    name: 'سيئون فان عائلي', model: 'van', maxSpeed: 150, accel: 2.3, durability: 125, fuel: 75, seats: 7, color: 0xf2f0ea },
  { id: 'taxi-aden',     name: 'تاكسي عدن',       model: 'sedan', maxSpeed: 175, accel: 3.2, durability: 102, fuel: 52, seats: 5, color: 0xe8e2d4, kit: 'taxi' },
  { id: 'taxi-taiz',     name: 'تاكسي تعز',       model: 'sedan', maxSpeed: 165, accel: 3.0, durability: 96,  fuel: 48, seats: 5, color: 0x2f6f8f, kit: 'taxi' },

  // ── شرطة ─────────────────────────────────────────────────────────────────
  { id: 'police-sanaa',  name: 'شرطة صنعاء',     model: 'sedan', maxSpeed: 195, accel: 3.8, durability: 130, fuel: 60, seats: 5, color: 0xf4f5f6, kit: 'police', extras: { lightbar: true, badge: true } },
  { id: 'police-aden',   name: 'شرطة عدن',       model: 'sedan', maxSpeed: 198, accel: 3.9, durability: 132, fuel: 60, seats: 5, color: 0x1f3f7a, kit: 'police', extras: { lightbar: true, badge: true } },
  { id: 'police-suv',    name: 'شرطة النجدة',    model: 'suv', maxSpeed: 190, accel: 3.4, durability: 145, fuel: 80, seats: 5, color: 0xf4f5f6, kit: 'police', extras: { lightbar: true, badge: true, bullbar: true } },

  // ── كوبيه ورياضية ────────────────────────────────────────────────────────
  { id: 'coupe-aden',    name: 'عدن كوبيه',      model: 'coupe', maxSpeed: 210, accel: 4.6, durability: 90, fuel: 55, seats: 4, color: 0x9c2a24, extras: { stripes: true } },
  { id: 'coupe-mokha',   name: 'المخا رياضي',    model: 'coupe', maxSpeed: 230, accel: 5.0, durability: 85, fuel: 58, seats: 2, color: 0xd8a01f, wheelScale: 1.10, extras: { stripes: true } },

  { id: 'sedan-lahj',    name: 'لحج سيدان',      model: 'sedan', maxSpeed: 180, accel: 3.5, durability: 105, fuel: 52, seats: 5, color: 0x6b7a86 },
  { id: 'pickup-safer',  name: 'صافر بيك أب',    model: 'pickup', maxSpeed: 160, accel: 2.6, durability: 130, fuel: 75, seats: 5, color: 0xb9bcc0, extras: { bullbar: true } },
  { id: 'pickup-abyan',  name: 'أبين بيك أب غمارتين', model: 'pickup', maxSpeed: 165, accel: 2.7, durability: 135, fuel: 80, seats: 5, color: 0x9aa3a8, lift: 0.10, extras: { bullbar: true, rack: true } },
  { id: 'taxi-sanaa',    name: 'تاكسي صنعاء',     model: 'sedan', maxSpeed: 170, accel: 3.1, durability: 100, fuel: 50, seats: 5, color: 0xf2c230, kit: 'taxi' },
  { id: 'coupe-socotra', name: 'سقطرى كوبيه',    model: 'coupe', maxSpeed: 205, accel: 4.2, durability: 88, fuel: 55, seats: 4, color: 0x1f6f6a },
  { id: 'coupe-ferrari', name: 'الفيراري',       model: 'coupe', maxSpeed: 320, accel: 7.4, durability: 80, fuel: 78, seats: 2, color: 0xc1121f, wheelScale: 1.08 },

  { id: 'concept-red', name: 'أحمر سبأ', model: 'concept', maxSpeed: 310, accel: 6.8, durability: 85, fuel: 72, seats: 2, color: 0xc1121f },

  // ── دبابات (٨) ───────────────────────────────────────────────────────────
  { id: 'bike-street-sanaa', name: 'دباب صنعاء ستريت', model: 'bike', maxSpeed: 110, accel: 3.6, durability: 45, fuel: 14, seats: 2, color: 0x1f4d6b },
  { id: 'bike-sport-taiz',   name: 'دباب تعز ريس',     model: 'bike', maxSpeed: 165, accel: 5.4, durability: 40, fuel: 16, seats: 2, color: 0xc4342a },
  { id: 'bike-dirt-hadramout', name: 'دباب حضرموت صحراوي', model: 'bike', maxSpeed: 120, accel: 4.4, durability: 50, fuel: 12, seats: 1, color: 0xd8a01f },
  { id: 'bike-scooter-aden', name: 'دباب عدن سكوتر',   model: 'bike', maxSpeed: 85, accel: 2.6, durability: 40, fuel: 6, seats: 2, color: 0xf0efe9 },
  { id: 'bike-cruiser-ibb',  name: 'دباب إب كروزر',    model: 'bike', maxSpeed: 150, accel: 4.6, durability: 55, fuel: 18, seats: 2, color: 0x2a2d33 },
  { id: 'bike-sport-mokha',  name: 'دباب المخا رياضي', model: 'bike', maxSpeed: 190, accel: 6.2, durability: 38, fuel: 17, seats: 1, color: 0x1a1c20 },
  { id: 'bike-cargo-marib',  name: 'دباب مأرب حمولة',  model: 'bike', maxSpeed: 95, accel: 3.0, durability: 60, fuel: 12, seats: 1, color: 0x3a4a3f },
  { id: 'bike-safari-socotra', name: 'دباب سقطرى سفاري', model: 'bike', maxSpeed: 125, accel: 4.6, durability: 52, fuel: 14, seats: 2, color: 0x7a6a4f }
];

const V3_SIZE = {
  'v3-executive-sedan': { L: 5.01, W: 2.17, H: 1.5 },
  'v3-sport-sedan': { L: 4.81, W: 2.11, H: 1.45 },
  'v3-hot-hatchback': { L: 4.22, W: 2.1, H: 1.5 },
  'v3-retro-city-car': { L: 3.59, W: 1.93, H: 1.64 },
  'v3-luxury-suv': { L: 4.96, W: 2.35, H: 1.85 },
  'v3-electric-fastback': { L: 4.6, W: 2.1, H: 1.4 },
  'v3-grand-tourer': { L: 4.78, W: 2.08, H: 1.33 },
  'v3-muscle-coupe': { L: 4.87, W: 2.11, H: 1.37 },
};
Object.assign(REAL_SIZE, V3_SIZE);
Object.assign(REAL_SIZE, {
  'bus-electric-bus': { L: 12.16, W: 3.06, H: 3.26 },
  'bus-articulated-bus': { L: 17.97, W: 2.98, H: 3.19 },
  'bus-trolleybus': { L: 12.34, W: 3.05, H: 4.33 },
  'bus-city-bus': { L: 12.17, W: 2.98, H: 3.19 },
  'bus-minibus': { L: 6.96, W: 2.51, H: 2.9 },
  'bus-school-bus': { L: 9.52, W: 3.05, H: 3.14 },
  'bus-vintage-bus': { L: 9.02, W: 2.9, H: 3.21 },
  'bus-double-decker-bus': { L: 11.13, W: 2.95, H: 4.35 },
});
for (const [f,,L,W,H] of LUX_CARS) REAL_SIZE['lux-' + f] = { L, W, H };
// شاحنات vinish — مقاسات مقيسة من الملف نفسه (عرض × ارتفاع × طول)
Object.assign(REAL_SIZE, {
  'tuktuk':         { L: 1.91, W: 0.95, H: 1.35 },
  'truck-box':      { L: 6.65, W: 2.80, H: 3.31 },
  'truck-tipper':   { L: 8.08, W: 3.12, H: 3.21 },
  'truck-flatbed':  { L: 8.88, W: 3.12, H: 3.07 },
  'truck-tractor':  { L: 5.98, W: 3.12, H: 3.69 },
  'truck-longnose': { L: 7.75, W: 2.68, H: 3.65 }
});
const V3_DEFS = [
  { id: 'v3-executive-sedan', name: 'سيدان تنفيذي', model: 'v3-executive-sedan', maxSpeed: 190, accel: 3.4, durability: 110, fuel: 70, seats: 5 },
  { id: 'v3-sport-sedan', name: 'سيدان رياضي', model: 'v3-sport-sedan', maxSpeed: 205, accel: 3.6, durability: 105, fuel: 68, seats: 5 },
  { id: 'v3-hot-hatchback', name: 'هاتشباك', model: 'v3-hot-hatchback', maxSpeed: 180, accel: 3.2, durability: 90, fuel: 50, seats: 5 },
  { id: 'v3-retro-city-car', name: 'سيارة مدينة', model: 'v3-retro-city-car', maxSpeed: 150, accel: 2.6, durability: 80, fuel: 42, seats: 4 },
  { id: 'v3-luxury-suv', name: 'SUV فاخر', model: 'v3-luxury-suv', maxSpeed: 200, accel: 3.3, durability: 140, fuel: 85, seats: 5 },
  { id: 'v3-electric-fastback', name: 'فاستباك كهربائية', model: 'v3-electric-fastback', maxSpeed: 215, accel: 3.9, durability: 120, fuel: 100, seats: 5 },
  { id: 'v3-grand-tourer', name: 'GT', model: 'v3-grand-tourer', maxSpeed: 255, accel: 4.2, durability: 115, fuel: 80, seats: 2 },
  { id: 'v3-muscle-coupe', name: 'كوبيه عضلي', model: 'v3-muscle-coupe', maxSpeed: 240, accel: 4.4, durability: 105, fuel: 78, seats: 4 },
];
VEHICLE_DEFS.push(...V3_DEFS);
VEHICLE_DEFS.push(
  { id: 'bus-electric-bus', name: 'باص كهربائي', model: 'bus-electric-bus', maxSpeed: 70, accel: 1.5, durability: 210, fuel: 200, seats: 40 },
  { id: 'bus-articulated-bus', name: 'باص مفصلي', model: 'bus-articulated-bus', maxSpeed: 60, accel: 1.1, durability: 240, fuel: 260, seats: 60 },
  { id: 'bus-trolleybus', name: 'باص كهربائي معلّق', model: 'bus-trolleybus', maxSpeed: 55, accel: 1.2, durability: 190, fuel: 0, seats: 38 },
  { id: 'bus-city-bus', name: 'باص مدينة', model: 'bus-city-bus', maxSpeed: 60, accel: 1.2, durability: 200, fuel: 180, seats: 22 },
  { id: 'bus-minibus', name: 'ميني باص', model: 'bus-minibus', maxSpeed: 85, accel: 1.8, durability: 150, fuel: 90, seats: 22 },
  { id: 'bus-school-bus', name: 'باص مدرسة', model: 'bus-school-bus', maxSpeed: 60, accel: 1.2, durability: 200, fuel: 180, seats: 22 },
  { id: 'bus-vintage-bus', name: 'باص كلاسيكي', model: 'bus-vintage-bus', maxSpeed: 60, accel: 1.2, durability: 200, fuel: 180, seats: 22 },
  { id: 'bus-double-decker-bus', name: 'باص طابقين', model: 'bus-double-decker-bus', maxSpeed: 60, accel: 1.2, durability: 200, fuel: 180, seats: 45 },
);
VEHICLE_DEFS.push(
  // ── تاكسي (على السيدان التنفيذي)
  { id: 'taxi-yellow', name: 'تاكسي أصفر', model: 'v3-executive-sedan', maxSpeed: 190, accel: 3.2, durability: 120, fuel: 62, seats: 5, kit: 'taxi', variant: { paint: 0xf2c200, rims: 0x161616, flat: true } },
  { id: 'taxi-white',  name: 'تاكسي أبيض', model: 'v3-executive-sedan', maxSpeed: 190, accel: 3.2, durability: 120, fuel: 62, seats: 5, kit: 'taxi', variant: { paint: 0xf4f5f6, rims: 0x161616, flat: true } },
);
VEHICLE_DEFS.push(
  { id: 'lux-flagship-luxury-saloon', name: 'سيدان رئاسي', model: 'lux-flagship-luxury-saloon', maxSpeed: 250, accel: 4.2, durability: 200, fuel: 90, seats: 4 },
  { id: 'lux-v12-grand-tourer', name: 'جران تورر V12', model: 'lux-v12-grand-tourer', maxSpeed: 290, accel: 4.8, durability: 170, fuel: 80, seats: 4 },
  { id: 'lux-apex-longtail-hypercar', name: 'هايبركار أبيركس', model: 'lux-apex-longtail-hypercar', maxSpeed: 340, accel: 5.6, durability: 120, fuel: 70, seats: 4 },
  { id: 'lux-vip-luxury-van', name: 'فان VIP', model: 'lux-vip-luxury-van', maxSpeed: 180, accel: 2.6, durability: 220, fuel: 90, seats: 4 },
  { id: 'lux-modern-luxury-convertible', name: 'كشف فخم حديث', model: 'lux-modern-luxury-convertible', maxSpeed: 280, accel: 4.6, durability: 160, fuel: 75, seats: 4 },
  { id: 'lux-seventies-luxury-convertible', name: 'كشف فخم السبعينات', model: 'lux-seventies-luxury-convertible', maxSpeed: 220, accel: 3.6, durability: 180, fuel: 95, seats: 4 },
  { id: 'lux-grand-fin-convertible', name: 'كشف بذيل', model: 'lux-grand-fin-convertible', maxSpeed: 240, accel: 3.8, durability: 175, fuel: 90, seats: 4 },
  { id: 'lux-riviera-boat-tail-speedster', name: 'سبيدستر ريفييرا', model: 'lux-riviera-boat-tail-speedster', maxSpeed: 300, accel: 5.0, durability: 140, fuel: 70, seats: 4 },
  { id: 'lux-azure-v12-grand-spider', name: 'سبايدر V12', model: 'lux-azure-v12-grand-spider', maxSpeed: 320, accel: 5.2, durability: 145, fuel: 75, seats: 4 },
  { id: 'lux-desert-performance-pickup', name: 'بيك آب صحراوي', model: 'lux-desert-performance-pickup', maxSpeed: 200, accel: 3.0, durability: 240, fuel: 110, seats: 5 },
  { id: 'lux-luxury-crew-cab-pickup', name: 'بيك آب طاقم فخم', model: 'lux-luxury-crew-cab-pickup', maxSpeed: 195, accel: 2.9, durability: 235, fuel: 105, seats: 5 },
  { id: 'lux-electric-luxury-fastback', name: 'فاستباك كهربائية', model: 'lux-electric-luxury-fastback', maxSpeed: 250, accel: 4.4, durability: 190, fuel: 0, seats: 4 },
);
VEHICLE_DEFS.push(
  // ── شاحنات
  { id: 'tractor-semi', name: 'رأس تريلا + مقطورة', model: 'truck-tractor', maxSpeed: 110, accel: 1.6, durability: 260, fuel: 400, seats: 2, trailer: true },
  { id: 'truck-tractor', name: 'رأس تريلا', model: 'truck-tractor', maxSpeed: 110, accel: 1.6, durability: 240, fuel: 380, seats: 2 },
  { id: 'truck-box', name: 'شاحنة صندوق', model: 'truck-box', maxSpeed: 100, accel: 1.4, durability: 200, fuel: 240, seats: 2 },
  { id: 'truck-tipper', name: 'شاحنة قلاب', model: 'truck-tipper', maxSpeed: 90, accel: 1.2, durability: 220, fuel: 300, seats: 2 },
  { id: 'truck-flatbed', name: 'شاحنة سطحة', model: 'truck-flatbed', maxSpeed: 95, accel: 1.3, durability: 210, fuel: 280, seats: 2 },
  { id: 'tuktuk-sanaa',  name: 'تكتك صنعاء',    model: 'tuktuk', maxSpeed: 60, accel: 1.2, durability: 55, fuel: 12, seats: 3, hue: 355, satBoost: 0.85, lightScale: 0.72, decal: 1, decalBox: [0.455, 0.620, -0.62, -0.16] },
  { id: 'tuktuk-taiz',   name: 'تكتك تعز',      model: 'tuktuk', maxSpeed: 62, accel: 1.25, durability: 56, fuel: 12, seats: 3, hue: 50, satBoost: 1.35, lightScale: 1.06, decal: 2, decalBox: [0.455, 0.620, -0.62, -0.16] },
  { id: 'tuktuk-hodeida', name: 'تكتك الحديدة', model: 'tuktuk', maxSpeed: 58, accel: 1.15, durability: 54, fuel: 12, seats: 3, hue: 125, satBoost: 0.70, lightScale: 0.68, decal: 3, decalBox: [0.455, 0.620, -0.62, -0.16] },
  { id: 'truck-longnose', name: 'شاحنة طويلة المقدمة', model: 'truck-longnose', maxSpeed: 95, accel: 1.3, durability: 210, fuel: 280, seats: 2 },
);
VEHICLE_DEFS.push(
  // ── نسخ خاصة (قصر + حرس) — الشكل من أسطول vinish
  { id: 'lambo-yellow', name: 'لمبرجيني صفراء', model: 'v3-mid-engine-supercar', maxSpeed: 310, accel: 5.2, durability: 90, fuel: 95, seats: 2, variant: { paint: 0xf2b705, rims: 0x161616 } },
  { id: 'lambo-black',  name: 'لمبرجيني سوداء',  model: 'v3-mid-engine-supercar', maxSpeed: 310, accel: 5.2, durability: 90, fuel: 95, seats: 2, variant: { paint: 0x0d0f12, rims: 0x141414 } },
  { id: 'guard-black',  name: 'حرس — سوداء',    model: 'v3-executive-sedan',     maxSpeed: 200, accel: 3.5, durability: 130, fuel: 75, seats: 5, variant: { paint: 0x0a0b0d, glass: 'dark', rims: 0x141414 } },
  { id: 'armored-suv',  name: 'مدرّعة',          model: 'v3-luxury-suv',          maxSpeed: 165, accel: 2.8, durability: 220, fuel: 95, seats: 5, variant: { paint: 0x0b0d0f, glass: 'dark', rims: 0x161616, armor: true } },
);

const DEF_BY_ID = new Map(VEHICLE_DEFS.map(d => [d.id, d]));

/** مواقف حوش القصر — ٨ مواقف ثابتة (للمطور: صف واحد، المسافة ٣٫٤ م بين المواقف). */
for (const d of VEHICLE_DEFS) d.playerOnly = true;

/* حصرية اللاعب: كل مركبة في هذه الوحدة ملك اللاعب وحده.
   لا NPC يملكها ولا يسوقها — نظام المرور في المدينة ما يستعمل هذه المعرفات. */
export const PLAYER_ONLY = true;
export const PLAYER_ONLY_IDS = VEHICLE_DEFS.map(d => d.id);
export function isPlayerVehicle(id) { return DEF_BY_ID.has(id); }
export function getNpcVehicleIds() { return []; }

export const COURTYARD_PARKING = [
  { slot: 1, id: 'lambo-yellow', heading: 0 },
  { slot: 2, id: 'lambo-black',  heading: 0 },
  { slot: 3, id: 'guard-black',  heading: 0 },
  { slot: 4, id: 'guard-black',  heading: 0 },
  { slot: 5, id: 'armored-suv',  heading: 0 },
  { slot: 6, id: 'armored-suv',  heading: 0 },
  { slot: 7, id: 'armored-suv',  heading: 0 },
  { slot: 8, id: 'armored-suv',  heading: 0 }
];

/** أبواب المركبة (الباصات): تُجمع من عقد /Door/ وتُفتح بالزاوية المطلوبة. */
export function setDoorsOpen(veh, amount = 1) {
  if (!veh || !veh.doors) return 0;
  const a = Math.max(0, Math.min(1, amount));
  for (const d of veh.doors) {
    if (!d.rest) continue;
    if (d.slide) d.node.position.copy(d.rest).addScaledVector(d.slide, a);
    else if (d.axis) d.node.quaternion.copy(d.rest).multiply(new THREE.Quaternion().setFromAxisAngle(d.axis, a * d.maxAngle * d.sign));
  }
  return veh.doors.length;
}

/* ==========================================================================
   3) التحميل والكاش
   ========================================================================== */

const loader = new GLTFLoader();
const cache = new Map();       // modelId -> Promise<{scene, wheels}>
const stats = { loaded: 0, failed: [], tris: 0 };

function findWheelNodes(root, names) {
  const out = [];
  const wanted = (names || []).map(n => n.toLowerCase());
  root.traverse(o => {
    const n = (o.name || '').toLowerCase();
    if (!n) return;
    if (wanted.length ? wanted.includes(n) : /wheel|tyre|tire/.test(n)) out.push(o);
  });
  return out;
}


/**
 * يفصل العجلات من شبكة مدموجة واحدة حسب الجزر الهندسية.
 * spec: [{ name, c:[x,y,z], r }] — مركز كل عجلة ونصف قطر الالتقاط بالمتر (فضاء الموديل).
 * يعيد مصفوفة العقد الجديدة (كل واحدة pivot على مركز عجلتها).
 */
export function splitWheelsByIslands(root, spec) {
  const out = [];
  const meshes = [];
  root.traverse(o => { if (o.isMesh && o.geometry && o.geometry.index) meshes.push(o); });
  for (const mesh of meshes) {
    const geo = mesh.geometry, pos = geo.attributes.position, nor = geo.attributes.normal, uv = geo.attributes.uv;
    const idx = geo.index.array, n = pos.count;
    const parent = new Int32Array(n); for (let i = 0; i < n; i++) parent[i] = i;
    const find = a => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; };
    const uni = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) parent[ra] = rb; };
    for (let t = 0; t < idx.length; t += 3) { uni(idx[t], idx[t + 1]); uni(idx[t + 1], idx[t + 2]); }

    const comp = new Map();
    for (let t = 0; t < idx.length; t += 3) {
      const r = find(idx[t]);
      let c = comp.get(r);
      if (!c) { c = { tris: [], mn: [1e9, 1e9, 1e9], mx: [-1e9, -1e9, -1e9] }; comp.set(r, c); }
      c.tris.push(t);
      for (let k = 0; k < 3; k++) {
        const v = idx[t + k];
        for (let a = 0; a < 3; a++) { const val = pos.getComponent(v, a); if (val < c.mn[a]) c.mn[a] = val; if (val > c.mx[a]) c.mx[a] = val; }
      }
    }
    const groups = spec.map(s => ({ name: s.name, c: s.c, r: s.r, tris: [] }));
    const keep = [];
    for (const c of comp.values()) {
      const cx = (c.mn[0] + c.mx[0]) / 2, cy = (c.mn[1] + c.mx[1]) / 2, cz = (c.mn[2] + c.mx[2]) / 2;
      const diag = Math.hypot(c.mx[0] - c.mn[0], c.mx[1] - c.mn[1], c.mx[2] - c.mn[2]);
      let hit = null;
      if (diag < 0.52) for (const g of groups) {          // الجزيرة لازم تكون بحجم قطعة عجلة
        if (Math.hypot(cx - g.c[0], cy - g.c[1], cz - g.c[2]) < g.r) { hit = g; break; }
      }
      if (hit) hit.tris.push(...c.tris);
      else for (const t of c.tris) keep.push(idx[t], idx[t + 1], idx[t + 2]);
    }
    if (!groups.some(g => g.tris.length)) continue;

    // قصّ مثلثات العجلات من الجسم
    geo.setIndex(new THREE.BufferAttribute(new Uint32Array(keep), 1));

    for (const g of groups) {
      if (!g.tris.length) continue;
      const map = new Map(), npos = [], nnor = [], nuv = [], nidx = [];
      for (const t of g.tris) for (let k = 0; k < 3; k++) {
        const v = idx[t + k];
        let ni = map.get(v);
        if (ni === undefined) {
          ni = npos.length / 3; map.set(v, ni);
          npos.push(pos.getComponent(v, 0) - g.c[0], pos.getComponent(v, 1) - g.c[1], pos.getComponent(v, 2) - g.c[2]);
          if (nor) nnor.push(nor.getComponent(v, 0), nor.getComponent(v, 1), nor.getComponent(v, 2));
          if (uv) nuv.push(uv.getComponent(v, 0), uv.getComponent(v, 1));
        }
        nidx.push(ni);
      }
      const ng = new THREE.BufferGeometry();
      ng.setAttribute('position', new THREE.Float32BufferAttribute(npos, 3));
      if (nnor.length) ng.setAttribute('normal', new THREE.Float32BufferAttribute(nnor, 3));
      if (nuv.length) ng.setAttribute('uv', new THREE.Float32BufferAttribute(nuv, 2));
      ng.setIndex(nidx);
      const m = new THREE.Mesh(ng, mesh.material);
      m.castShadow = true; m.receiveShadow = true;
      const pivot = new THREE.Group();
      pivot.name = g.name;
      pivot.position.set(g.c[0], g.c[1], g.c[2]);
      pivot.add(m);                        // الرؤوس مخصومة من المركز، فالـpivot على مركز العجلة
      pivot.userData.prePivoted = true;
      mesh.parent.add(pivot);
      out.push(pivot);
    }
  }
  return out;
}



/**
 * نقشة يمنية بسيطة على جانب المركبة — شريط زخرفي (إفريز) يُقرأ من بعيد.
 * style: 1 معيّنات سبأ · 2 أقواس محراب · 3 أشرطة وأقراص
 */
export function patternTexture(style = 1) {
  const W = 512, H = 128;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  g.clearRect(0, 0, W, H);
  const gold = '#c9a227', cream = '#f3ecdd';
  g.lineJoin = 'round';
  g.lineCap = 'round';
  const rule = (y, h, col) => { g.fillStyle = col; g.fillRect(0, y, W, h); };
  const dia = (cx, cy, w, h, fill) => {
    g.beginPath(); g.moveTo(cx, cy - h); g.lineTo(cx + w, cy);
    g.lineTo(cx, cy + h); g.lineTo(cx - w, cy); g.closePath();
    g.fillStyle = fill; g.fill();
  };
  const xs = [92, 256, 420];

  const dark = 'rgba(28,22,8,0.55)';
  if (style === 1) {
    rule(8, 5, gold); rule(H - 13, 5, gold);
    for (const x of xs) {
      dia(x, 64, 46, 46, dark); dia(x, 64, 42, 42, gold);
      dia(x, 64, 26, 26, dark); dia(x, 64, 22, 22, cream);
      dia(x, 64, 12, 12, dark); dia(x, 64, 9, 9, gold);
    }
  } else if (style === 2) {
    rule(6, 4, gold); rule(H - 10, 4, gold);
    for (const x of [64, 192, 320, 448]) {
      dia(x, 64, 34, 34, dark); dia(x, 64, 30, 30, cream);
      dia(x, 64, 14, 14, dark); dia(x, 64, 11, 11, gold);
    }
  } else {
    rule(H - 10, 5, cream);
    for (const x of xs) {
      g.fillStyle = dark;  g.fillRect(x - 49, 37, 28, 72); g.fillRect(x + 31, 37, 18, 72);
      g.fillStyle = gold;  g.fillRect(x - 46, 40, 22, 66); g.fillRect(x + 34, 40, 12, 66);
      g.fillStyle = dark;  g.beginPath(); g.arc(x + 6, 64, 31, 0, Math.PI * 2); g.fill();
      g.fillStyle = cream; g.beginPath(); g.arc(x + 6, 64, 27, 0, Math.PI * 2); g.fill();
      g.fillStyle = dark;  g.beginPath(); g.arc(x + 6, 64, 17, 0, Math.PI * 2); g.fill();
      g.fillStyle = gold;  g.beginPath(); g.arc(x + 6, 64, 13, 0, Math.PI * 2); g.fill();
    }
  }

  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** سطح الجانب الحقيقي عند (y,z) — قياس بالشعاع، لا تخمين. */
function sideSurfaceX(veh, y, z, sx) {
  const rc = new THREE.Raycaster();
  rc.set(new THREE.Vector3(sx * 4, y, z), new THREE.Vector3(-sx, 0, 0));
  const hits = rc.intersectObject(veh.group, true);
  for (const h of hits) {
    if (h.object.name === 'SidePattern') continue;
    return h.point.x;
  }
  return null;
}

/**
 * يلصق شريط الزخرفة على جانبي المركبة بعمل «التصاق» فعلي: كل رأس يُسقط شعاعاً
 * على بدن المركبة ويجلس على سطحه + ٢ مم، فيتبع انحناء الجانب طولاً وارتفاعاً.
 * opts.box = [y0, y1, z0, z1] نطاق الشريط على البدن (متر، محلي).
 */
export function addSidePattern(veh, style = 1, opts = {}) {
  if (!veh || !veh.group) return null;
  const box = (veh.box3 && !veh.box3.isEmpty()) ? veh.box3 : new THREE.Box3().setFromObject(veh.group);
  const size = box.getSize(new THREE.Vector3());
  const b = opts.box || [size.y * 0.30, size.y * 0.46, -size.z * 0.32, size.z * 0.04];
  const [y0, y1, z0, z1] = b;
  const NX = 20, NY = 4;
  const tex = patternTexture(style);
  const made = [];

  for (const sx of [-1, 1]) {
    const xAt = [];
    for (let j = 0; j <= NY; j++) {
      for (let i = 0; i <= NX; i++) {
        const z = z0 + (z1 - z0) * (i / NX);
        const y = y0 + (y1 - y0) * (j / NY);
        xAt.push(sideSurfaceX(veh, y, z, sx));
      }
    }
    const last = xAt.find(v => v != null);
    if (last == null) continue;
    for (let k = 0; k < xAt.length; k++) {
      if (xAt[k] == null) {
        let near = null;
        for (let d = 1; d <= NX + NY && near == null; d++) {
          near = xAt[k - d] != null ? xAt[k - d] : (xAt[k + d] != null ? xAt[k + d] : null);
        }
        xAt[k] = near != null ? near : last;
      }
    }
    const pos = [], uv = [], idx = [];
    for (let j = 0; j <= NY; j++) {
      for (let i = 0; i <= NX; i++) {
        const k = j * (NX + 1) + i;
        const u = i / NX, v = j / NY;
        const z = z0 + (z1 - z0) * u;
        const y = y0 + (y1 - y0) * v;
        pos.push(xAt[k] + sx * 0.002, y, z);
        uv.push(u, v);
      }
    }
    for (let j = 0; j < NY; j++) {
      for (let i = 0; i < NX; i++) {
        const a = j * (NX + 1) + i, bb = a + 1, cc = a + NX + 1, d = cc + 1;
        if (sx > 0) idx.push(a, cc, bb, bb, cc, d);
        else        idx.push(a, bb, cc, bb, d, cc);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({
      map: tex, transparent: true, alphaTest: 0.35, roughness: 0.6, metalness: 0.2,
      side: THREE.DoubleSide, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4
    });
    const m = new THREE.Mesh(geo, mat);
    m.name = 'SidePattern';
    m.renderOrder = 3;
    veh.group.add(m);
    made.push(m);
  }
  veh.patterns = made;
  return made;
}

/**
 * تلوين مجسم مدموج له خريطة لون مخبوزة: نغيّر صبغة نطاق لوني واحد فقط
 * (مثلاً الأزرق) إلى اللون المطلوب، ويبقى القماش والكرسي والكروم كما هو.
 * hueTarget بالدرجات 0-360.
 */
export function tintFusedTexture(root, hueTarget, opts = {}) {
  const hueFrom = opts.hueFrom || [185, 260];      // نطاق الأزرق
  const satMin  = opts.satMin != null ? opts.satMin : 0.18;
  const satBoost = opts.satBoost != null ? opts.satBoost : 1.0;
  const lightScale = opts.lightScale != null ? opts.lightScale : 1.0;
  const done = new Set();
  root.traverse(o => {
    if (!o.isMesh || !o.material) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats) {
      if (!m.map || done.has(m.map.uuid)) continue;
      done.add(m.map.uuid);
      const img = m.map.image;
      if (!img) continue;
      const c = document.createElement('canvas');
      c.width = img.width || img.videoWidth; c.height = img.height || img.videoHeight;
      if (!c.width) continue;
      const g = c.getContext('2d');
      g.drawImage(img, 0, 0, c.width, c.height);
      const d = g.getImageData(0, 0, c.width, c.height), a = d.data;
      for (let i = 0; i < a.length; i += 4) {
        const r = a[i] / 255, gg = a[i + 1] / 255, b = a[i + 2] / 255;
        const mx = Math.max(r, gg, b), mn = Math.min(r, gg, b), l = (mx + mn) / 2;
        const dl = mx - mn;
        if (dl < 1e-4) continue;
        const sat = l > 0.5 ? dl / (2 - mx - mn) : dl / (mx + mn);
        if (sat < satMin) continue;
        let h;
        if (mx === r) h = ((gg - b) / dl) % 6;
        else if (mx === gg) h = (b - r) / dl + 2;
        else h = (r - gg) / dl + 4;
        h = (h * 60 + 360) % 360;
        if (h < hueFrom[0] || h > hueFrom[1]) continue;
        // نبدّل الصبغة ونحافظ على الإضاءة والتشبّع النسبي
        const ns = Math.min(1, sat * satBoost);
        const nl = Math.max(0, Math.min(1, l * lightScale));
        const C = (1 - Math.abs(2 * nl - 1)) * ns;
        const X = C * (1 - Math.abs(((hueTarget / 60) % 2) - 1));
        const m0 = nl - C / 2;
        let rr, g2, b2;
        const seg = Math.floor((hueTarget % 360) / 60);
        if (seg === 0) { rr = C; g2 = X; b2 = 0; }
        else if (seg === 1) { rr = X; g2 = C; b2 = 0; }
        else if (seg === 2) { rr = 0; g2 = C; b2 = X; }
        else if (seg === 3) { rr = 0; g2 = X; b2 = C; }
        else if (seg === 4) { rr = X; g2 = 0; b2 = C; }
        else { rr = C; g2 = 0; b2 = X; }
        a[i] = Math.round((rr + m0) * 255);
        a[i + 1] = Math.round((g2 + m0) * 255);
        a[i + 2] = Math.round((b2 + m0) * 255);
      }
      g.putImageData(d, 0, 0);
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.flipY = m.map.flipY;
      tex.wrapS = m.map.wrapS; tex.wrapT = m.map.wrapT;
      const nm = m.clone(); nm.map = tex;
      if (Array.isArray(o.material)) o.material[o.material.indexOf(m)] = nm; else o.material = nm;
    }
  });
  return root;
}

/** يحمّل موديلاً (ملف واحد أو عدة ملفات تُركّب معاً) ويعيد نسخة أصلية مع عقد العجلات. */
function loadModel(modelId, lod) {
  const key = modelId + (lod ? ':lod' : '');
  if (cache.has(key)) return cache.get(key);
  const m = MODEL_BY_ID.get(modelId);
  if (!m) return Promise.reject(new Error('موديل غير معروف: ' + modelId));
  const useLod = !!(lod && m.lodFile);
  const files = useLod ? [m.lodFile] : ((m.files && m.files.length) ? m.files : [m.file]);
  const loadOne = (f) => new Promise((res, rej) => loader.load(f, g => res(g.scene), undefined, rej));

  const p = Promise.all(files.map(loadOne)).then(scenes => {
    const root = new THREE.Group();
    root.name = 'model:' + m.id;
    for (const sc of scenes) root.add(sc);
    const spec = REAL_SIZE[m.id] || { L: m.length || 4.5, W: 1.85, H: 1.6 };
    let box = new THREE.Box3().setFromObject(root);
    let size = box.getSize(new THREE.Vector3());
    if (size.x > size.z) root.rotation.y = Math.PI / 2;
    root.updateMatrixWorld(true);
    box = new THREE.Box3().setFromObject(root);
    size = box.getSize(new THREE.Vector3());
    const base = root.scale.x || 1;
    root.scale.setScalar(base * (spec.L / (size.z || 1)));
    root.updateMatrixWorld(true);
    box = new THREE.Box3().setFromObject(root);
    size = box.getSize(new THREE.Vector3());
    if (size.y > spec.H) root.scale.y *= spec.H / size.y;
    if (size.x > spec.W * 1.2) root.scale.x *= (spec.W * 1.2) / size.x;
    root.updateMatrixWorld(true);
    box = new THREE.Box3().setFromObject(root);
    root.position.y -= box.min.y;
    const c = box.getCenter(new THREE.Vector3());
    root.position.x -= c.x;
    root.position.z -= c.z;
    if (m.wheelSplit) splitWheelsByIslands(root, m.wheelSplit);

    root.updateMatrixWorld(true);
    let tris = 0;
    root.traverse(o => { if (o.isMesh && o.geometry) tris += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3; });
    stats.loaded++; stats.tris += Math.round(tris);
    return { root, wheels: findWheelNodes(root, m.wheels), model: m, tris };
  });
  p.catch(err => { stats.failed.push(modelId); });
  cache.set(key, p);
  return p;
}

/** تحميل مسبق لمجموعة مركبات (اختياري — لتقليل التأخير). */
export function preloadVehicles(ids = []) {
  return Promise.all([...new Set(ids)].map(id => loadModel(id).catch(() => null)));
}

/* مرور المدينة — ٨ موديلات رخيصة فقط (~٢٫٩ ميجا) تنزل مرة وحدة.
   لا شيء آخر يدخل الشارع. مركبات اللاعب ما تُستعمل هنا أبداً. */
export const TRAFFIC_MODELS = ["sedan-sanaa", "van-hadramout", "pickup-amran", "coupe-aden", "suv-marib", "bike-street-sanaa", "bus-minibus"];
export function preloadTraffic() { return preloadVehicles(TRAFFIC_MODELS); }

/** تحميل نموذج مركبة عند الطلب (اختيار من المرآب). الخفيف أولاً. */
export function ensureVehicleModel(id, lod = true) {
  const def = DEF_BY_ID.get(id);
  if (!def) return Promise.reject(new Error('unknown vehicle: ' + id));
  return loadModel(def.model, lod);
}

export function getLoadStats() { return { ...stats, failed: [...stats.failed] }; }

/* ==========================================================================
   4) إنشاء مركبة
   ========================================================================== */

function makeBadgeTexture(color = '#c9a227') {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = color;
  g.beginPath();
  g.moveTo(64, 8); g.lineTo(118, 34); g.lineTo(104, 100); g.lineTo(64, 120); g.lineTo(24, 100); g.lineTo(10, 34);
  g.closePath(); g.fill();
  g.fillStyle = '#12212c';
  g.beginPath(); g.moveTo(64, 30); g.lineTo(80, 62); g.lineTo(64, 96); g.lineTo(48, 62); g.closePath(); g.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function makeSignTexture(text, w = 640, h = 256) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  g.fillStyle = '#f2c200'; g.fillRect(0, 0, w, h);
  const grd = g.createLinearGradient(0, 0, 0, h);
  grd.addColorStop(0, 'rgba(255,255,255,0.45)');
  grd.addColorStop(0.5, 'rgba(255,255,255,0)');
  grd.addColorStop(1, 'rgba(0,0,0,0.18)');
  g.fillStyle = grd; g.fillRect(0, 0, w, h);
  g.strokeStyle = '#1a1a1a'; g.lineWidth = 14; g.strokeRect(7, 7, w - 14, h - 14);
  g.fillStyle = '#141414';
  g.font = '700 150px "Noto Sans Arabic","Noto Naskh Arabic","DejaVu Sans",system-ui,sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, w / 2, h / 2 + 6);      // بلا maxWidth حتى لا يُضغط النص
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}


/**
 * ينشئ مركبة من معرّفها.
 * @returns {{id, def, group, wheels, door, seat, box3, ready, missing, setColor, update, dispose}}
 */
export function createVehicle(id, opts = {}) {
  const def = DEF_BY_ID.get(id) || (typeof id === 'object' ? id : null);
  if (!def) throw new Error('مركبة غير معروفة: ' + id);

  const group = new THREE.Group();
  group.name = 'vehicle:' + def.id;

  const veh = {
    id: def.id,
    def,
    group,
    wheels: [],          // { name, pivot, radius, steerable, driven }
    door: null,          // Vector3 موضع مقبض باب السائق
    seat: null,          // Vector3 موضع السائق
    box3: new THREE.Box3(),
    missing: false,
    ready: null,
    _mats: [],
    _flash: 0,
    _lights: []
  };

  const modelId = def.model;
  veh._isLOD = !!(opts.lod && (MODEL_BY_ID.get(modelId) || {}).lodFile);
  veh.ready = loadModel(modelId, opts.lod).then(loaded => {
    const root = loaded.root.clone(true);
    if (def.hue != null) tintFusedTexture(root, def.hue, { satBoost: def.satBoost, lightScale: def.lightScale });

    // مواد مستقلة لكل مركبة (حتى لا يتأثر الجميع بالتلوين)
    root.traverse(o => {
      if (!o.isMesh) return;
      o.castShadow = true;
      o.receiveShadow = false;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      o.material = Array.isArray(o.material)
        ? mats.map(m => { const c = m.clone(); veh._mats.push(c); return c; })
        : (() => { const c = mats[0].clone(); veh._mats.push(c); return c; })();
    });

    group.add(root);
    veh._bodyMat = detectBodyMaterial(root);

    // تطبيق الـvariant: لون الهيكل، زجاج داكن، جنوط سوداء
    const V = def.variant;
    if (V) {
      const done = new Set();
      for (const m of veh._mats) {
        if (done.has(m.uuid)) continue; done.add(m.uuid);
        const n = (m.name || '');
        if (V.paint != null && (/^paint/i.test(n) || (m === veh._bodyMat && !/glass|chrome|rim/i.test(n)))) {
          m.color = new THREE.Color(V.paint);
          m.metalness = V.flat ? 0.08 : 0.70;
          m.roughness = V.flat ? 0.42 : 0.28;
        }
        if (V.glass === 'dark' && /^glass/i.test(n)) {
          m.color = new THREE.Color(0x090c0f); m.opacity = 0.88; m.transparent = true; m.roughness = 0.05; m.metalness = 0.0;
        }
        if (V.rims != null && /rim|alloy|spoke/i.test(n)) {
          m.color = new THREE.Color(V.rims); m.metalness = 0.55; m.roughness = 0.42;
        }
        m.needsUpdate = true;
      }
    }

    // إعادة محور العجلات (pivot) حتى تدور حول محورها
    const box = new THREE.Box3().setFromObject(root);
    const size = box.getSize(new THREE.Vector3());
    const wheelNames = (loaded.wheels || []).map(w => w.name).filter(Boolean);
    for (const wn of wheelNames) {
      const w = root.getObjectByName(wn); if (!w) continue;
      if (w.userData && w.userData.prePivoted) {       // عجلة مفصولة بالجزر: محورها جاهز
        const lower0 = (w.name || '').toLowerCase();
        const wb0 = new THREE.Box3().setFromObject(w);
        const isFront0 = /front/.test(lower0);
        veh.wheels.push({ name: w.name, pivot: w, radius: Math.max(0.15, (wb0.max.y - wb0.min.y) / 2),
          steerable: isFront0, driven: !isFront0,
          side: (/left|_l$/.test(lower0)) ? 'left' : 'right' });
        continue;
      }
      const wp = new THREE.Vector3();
      w.getWorldPosition(wp);
      group.worldToLocal(wp);
      const pivot = new THREE.Group();
      pivot.position.copy(wp);
      group.add(pivot);
      w.parent.remove(w);
      w.position.set(0, 0, 0);
      pivot.add(w);
      const wb = new THREE.Box3().setFromObject(w);
      const radius = Math.max(0.15, (wb.max.y - wb.min.y) / 2);
      const lower = (w.name || '').toLowerCase();
      // أمامي: بالاسم (front / _fl / _fr) أو برقم المحور (الشاحنات: Wheel_1 هو الأمامي)
      const isFront = !/steering/.test(lower) &&
        (/front/.test(lower) || /_f[lr]$/.test(lower) || /^wheel_?1(_|$)/.test(lower));
      const steerable = isFront;
      const driven = !isFront;
      veh.wheels.push({ name: w.name, pivot, radius, steerable, driven,
        side: (/left/.test(lower) || /_l$/.test(lower)) ? 'left' : 'right' });
    }
    if (def.wheelScale) for (const w of veh.wheels) w.pivot.scale.setScalar(def.wheelScale);
    if (def.decal) addSidePattern(veh, def.decal, def.decalBox ? { box: def.decalBox } : {});
    if (veh.wheels.length) {
      const zs = veh.wheels.map(w => w.pivot.position.z);
      veh._wheelbase = Math.max(2.0, Math.max(...zs) - Math.min(...zs));
    }
    // أبواب قابلة للفتح (الباصات)
    veh.doors = [];
    const _mEntry = MODEL_BY_ID.get(modelId) || {};
    if (def.doors || _mEntry.doors || _mEntry.type === 'bus' || def.type === 'bus') {
      let i = 0;
      root.traverse(o => {
        const n = (o.name || '');
        if (!/^door|_door|sliding_door/i.test(n)) return;
        if (o.parent && veh.doors.some(d => d.node === o.parent)) return;
        const node = o.parent && /^door/i.test(o.parent.name || '') ? o.parent : o;
        veh.doors.push({ node, name: n, order: i++ });
      });
    }
    if (def.lift) group.position.y = def.lift;

    // الأبواب تنزلق جانبياً (لا تتأرجح في الرصيف)
    if (veh.doors.length) {
      group.updateMatrixWorld(true);
      const _c = new THREE.Vector3();
      for (const d of veh.doors) {
        d.rest = d.node.position.clone();
        const db = new THREE.Box3().setFromObject(d.node);
        const ds = db.getSize(new THREE.Vector3());
        // المحور الطويل الأفقي للباب = اتجاه انزلاقه بمحاذاة جانب المركبة
        const alongZ = ds.z >= ds.x;
        const width = alongZ ? ds.z : ds.x;
        const dir = alongZ ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0);
        // نصفا الباب المزدوج ينزلقان في اتجاهين متعاكسين
        const pair = /(a|b)$/i.exec(d.name);
        const sign = pair ? (pair[1].toLowerCase() === 'b' ? 1 : -1) : (d.order % 2 ? 1 : -1);
        db.getCenter(_c);
        const p0 = _c.clone();
        const p1 = _c.clone().add(dir.clone().multiplyScalar(sign * width * 0.98));
        const l0 = d.node.parent.worldToLocal(p0);
        const l1 = d.node.parent.worldToLocal(p1);
        d.slide = l1.sub(l0);
        d.side = Math.sign(db.getCenter(new THREE.Vector3()).x - group.position.x) || 1;
      }
    }

    // نقاط مرجعية
    veh.box3.copy(box);
    veh._size = size.clone();
    veh.door = new THREE.Vector3(size.x / 2 + 0.1, size.y * 0.55, size.z * 0.12);
    veh.seat = new THREE.Vector3(-size.x * 0.22, size.y * 0.55, size.z * 0.02);
    if (def.v3 || _mEntry.v3) {
      const swNode = root.getObjectByName('Steering_Wheel');
      if (swNode) {
        const wp2 = new THREE.Vector3(); swNode.getWorldPosition(wp2); group.worldToLocal(wp2);
        veh.steeringWheel = swNode;
        veh.seat.set(wp2.x, wp2.y + 0.33, wp2.z - 0.46);
        veh.wheelPos = wp2.clone();
        veh.door = new THREE.Vector3(wp2.x + 0.55, size.y * 0.5, wp2.z - 0.55);
      }
    }

    if (def.color) veh.setColor(def.color, def.tintAll ? { tintAll: true } : {});
    if (def.kit === 'police' || (def.extras && def.extras.lightbar)) addLightbar(veh, size);
    if (def.kit === 'taxi') addTaxiSign(veh, size);
    if (def.extras && def.extras.taxiDoors) addTaxiDoorPanels(veh, size, def.extras.taxiDoors);
    if (def.extras && def.extras.badge) addBadge(veh, size);
    if (def.extras && def.extras.bullbar) addBullbar(veh, size);
    if (def.extras && def.extras.rack) addRack(veh, size);
    if (def.extras && def.extras.cargo) addCargo(veh, size);
    if (def.extras && def.extras.stripes) addStripes(veh, size);

    return veh;
  }).catch(() => {
    veh.missing = true;
    group.visible = false;          // ما تظهر للمستخدم
    return veh;
  });

  // تلوين: يفضّل مادة الهيكل المسمّاة في الـmanifest (bodyMaterial).
  // بدونها: نلوّن المواد اللي بلا خريطة فقط، أو الكل مع { tintAll: true }.
  veh.setColor = (hex, opts = {}) => {
    const bm = (MODEL_BY_ID.get(modelId) || {}).bodyMaterial;
    for (const m of veh._mats) {
      if (!m.color) continue;
      if (bm) { if (m.name === bm) m.color.setHex(hex); continue; }
      if (m.map && !opts.tintAll) continue;
      m.color.setHex(hex);
    }
    return veh;
  };

  veh.update = (dt, speed = 0, steer = 0) => updateVehicle(veh, dt, speed, steer);
  veh.dispose = () => disposeVehicle(veh);
  return veh;
}

export function getVehicleDef(id) { return DEF_BY_ID.get(id) || null; }
export function listVehicles() {
  return VEHICLE_DEFS.map(d => ({ id: d.id, name: d.name, model: d.model, maxSpeed: d.maxSpeed,
    seats: d.seats || 2, kit: d.kit || null, cat: garageCategoryOf(d), playerOnly: true }));
}

/* ==========================================================================
   5) إضافات (شرطة / تاكسي / حديد / سلة)
   ========================================================================== */

function addLightbar(veh, size) {
  const g = new THREE.Group();
  const y = size.y + 0.06;
  const w = Math.min(0.34, size.x * 0.22);
  const base = new THREE.Mesh(
    new THREE.BoxGeometry(w * 2.1, 0.05, 0.20),
    new THREE.MeshStandardMaterial({ color: 0x22262b, metalness: 0.4, roughness: 0.5 })
  );
  base.position.set(0, y, -size.z * 0.05);
  g.add(base);
  const mk = (hex) => new THREE.Mesh(
    new THREE.CylinderGeometry(0.055, 0.055, 0.26, 10, 1, false),
    new THREE.MeshStandardMaterial({ color: hex, emissive: hex, emissiveIntensity: 1.6, roughness: 0.3 })
  );
  const red = mk(0xff2020), blue = mk(0x2050ff);
  red.rotation.z = Math.PI / 2; blue.rotation.z = Math.PI / 2;
  red.position.set(-w * 0.62, y + 0.03, -size.z * 0.05);
  blue.position.set(w * 0.62, y + 0.03, -size.z * 0.05);
  g.add(red, blue);
  veh.group.add(g);
  veh._lights.push(red.material, blue.material);
  veh.lightbar = { red, blue };
}


/** باب تاكسي أصفر: لوحان ملتصقان ببابَي المقدمة (يُسقط شعاع على سطح البدن) */
function addTaxiDoorPanels(veh, size, colorHex) {
  const root = veh.group;
  root.updateMatrixWorld(true);
  const bb = new THREE.Box3().setFromObject(root);
  const cx = (bb.min.x + bb.max.x) / 2, cz = (bb.min.z + bb.max.z) / 2;
  const inWheel = o => { let p = o; while (p) { if (/wheel|tyre|tire/i.test(p.name || '')) return true; p = p.parent; } return false; };
  const body = []; root.traverse(o => { if (o.isMesh && !inWheel(o)) body.push(o); });
  const rc = new THREE.Raycaster();
  const surf = (sx, y, z) => {
    rc.set(new THREE.Vector3(sx * 9, y, z), new THREE.Vector3(-sx, 0, 0));
    const h = rc.intersectObjects(body, false);
    return h.length ? Math.abs(h[0].point.x) : null;
  };
  let zF = cz + size.z * 0.30;
  const wf = root.getObjectByName('Wheel_FL') || root.getObjectByName('Wheel_FR');
  if (wf) { const v = new THREE.Vector3(); wf.getWorldPosition(v); root.worldToLocal(v); zF = v.z; }
  const w = Math.min(0.80, Math.max(0.60, Math.abs(zF - cz) * 0.58));
  const zc = zF - 0.30 - w / 2;             // باب المقدمة فقط، خلف قوس العجلة
  const h = size.y * 0.38, y0 = bb.min.y + size.y * 0.42;
  const mat = new THREE.MeshStandardMaterial({ color: colorHex, metalness: 0.55, roughness: 0.3 });
  for (const sx of [-1, 1]) {
    let best = 0, n = 0;
    for (const dz of [-w * 0.40, 0, w * 0.40]) for (const dy of [-h * 0.38, 0, h * 0.38]) {
      const v = surf(sx, y0 + dy, zc + dz); if (v != null) { best = Math.max(best, v); n++; }
    }
    if (!n || best <= 0) continue;
    const sh = new THREE.Shape(); const rr = 0.05, hw = w / 2, hh = h / 2;
    sh.moveTo(-hw + rr, -hh); sh.lineTo(hw - rr, -hh); sh.quadraticCurveTo(hw, -hh, hw, -hh + rr);
    sh.lineTo(hw, hh - rr); sh.quadraticCurveTo(hw, hh, hw - rr, hh);
    sh.lineTo(-hw + rr, hh); sh.quadraticCurveTo(-hw, hh, -hw, hh - rr);
    sh.lineTo(-hw, -hh + rr); sh.quadraticCurveTo(-hw, -hh, -hw + rr, -hh);
    const geo = new THREE.ExtrudeGeometry(sh, { depth: 0.006, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.004, bevelSegments: 1, curveSegments: 3 });
    const m = new THREE.Mesh(geo, mat); m.castShadow = true;
    m.position.set(sx * (best + 0.006), y0, zc);
    m.rotation.y = sx > 0 ? Math.PI / 2 : -Math.PI / 2;
    root.add(m);
  }
  veh.taxiDoorPanels = true;
}

function addTaxiSign(veh, size) {
  const tex = makeSignTexture('تاكسي');
  const lit  = new THREE.MeshStandardMaterial({ map: tex, emissive: 0xffffff, emissiveMap: tex,
    emissiveIntensity: 0.85, roughness: 0.45, metalness: 0.05 });
  const side = new THREE.MeshStandardMaterial({ color: 0x2a2b2e, roughness: 0.6, metalness: 0.2 });
  const zc = -size.z * 0.06, y = size.y + 0.13;
  const box = new THREE.Mesh(new THREE.BoxGeometry(0.70, 0.30, 0.20),
    [side, side, side, side, lit, lit]);        // النص على الوجه الأمامي والخلفي
  box.position.set(0, y, zc); box.castShadow = true;
  const base = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.06, 0.15), side);
  base.position.set(0, size.y + 0.005, zc);
  veh.group.add(box); veh.group.add(base);
  veh.taxiSign = box;
}


function addBadge(veh, size) {
  const tex = makeBadgeTexture();
  const mat = new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 0.5, metalness: 0.2 });
  for (const sx of [1, -1]) {
    const p = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.42), mat);
    p.position.set(sx * (size.x / 2 + 0.012), size.y * 0.5, 0.1);
    p.rotation.y = sx > 0 ? Math.PI / 2 : -Math.PI / 2;
    veh.group.add(p);
  }
}

function addBullbar(veh, size) {
  const mat = new THREE.MeshStandardMaterial({ color: 0x2a2e33, metalness: 0.7, roughness: 0.35 });
  const g = new THREE.Group();
  const z = size.z / 2 + 0.03;
  for (const sx of [1, -1]) {
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.6, 8), mat);
    bar.position.set(sx * size.x * 0.22, size.y * 0.32, z);
    g.add(bar);
  }
  for (const yy of [0.18, 0.42]) {
    const h = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, size.x * 0.5, 8), mat);
    h.rotation.z = Math.PI / 2;
    h.position.set(0, size.y * yy + 0.1, z);
    g.add(h);
  }
  veh.group.add(g);
}

function addRack(veh, size) {
  const mat = new THREE.MeshStandardMaterial({ color: 0x2a2e33, metalness: 0.5, roughness: 0.55 });
  const g = new THREE.Group();
  const y = size.y + 0.05;
  for (const sx of [1, -1]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, size.z * 0.6), mat);
    rail.position.set(sx * size.x * 0.32, y, -size.z * 0.05);
    g.add(rail);
  }
  for (let i = 0; i < 3; i++) {
    const c = new THREE.Mesh(new THREE.BoxGeometry(size.x * 0.68, 0.04, 0.05), mat);
    c.position.set(0, y, -size.z * 0.28 + i * size.z * 0.22);
    g.add(c);
  }
  veh.group.add(g);
}

function addCargo(veh, size) {
  const mat = new THREE.MeshStandardMaterial({ color: 0x4a4f55, metalness: 0.2, roughness: 0.8 });
  const box = new THREE.Mesh(new THREE.BoxGeometry(size.x * 0.9, 0.5, size.z * 0.35), mat);
  box.position.set(0, size.y * 0.55, -size.z * 0.3);
  veh.group.add(box);
}

function addStripes(veh, size) {
  const mat = new THREE.MeshStandardMaterial({ color: 0x111418, roughness: 0.5 });
  for (const sx of [1, -1]) {
    const s = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.012, size.z * 0.85), mat);
    s.position.set(sx * size.x * 0.13, size.y + 0.008, 0);
    veh.group.add(s);
  }
}

/* ==========================================================================
   6) التحديث والتحرير
   ========================================================================== */

export function updateVehicle(veh, dt, speed = 0, steer = 0) {
  if (!veh || veh.missing) return;
  for (const w of veh.wheels) {
    if (w.steerable) w.pivot.rotation.y = steer;
    w.pivot.rotation.x += (speed * dt) / (w.radius || 0.35);
  }
  // مفصل المقطورة — زاوية الالتفاف تتبع سرعة القطر (موديل أحادي المسار)
  if (veh.trailer) {
    const Larm = veh._trailerArm || 8.6;
    const wb = veh._wheelbase || 4.0;
    const omega = Math.abs(speed) > 0.05 ? (speed * Math.tan(steer)) / wb : 0;
    const phi = veh._art || 0;
    veh._art = Math.max(-0.62, Math.min(0.62, phi + (omega - (speed / Larm) * Math.sin(phi)) * dt));
    veh.trailer.rotation.y = -veh._art;
    for (const w of (veh.trailerWheels || [])) w.rotation.x += (speed * dt) / 0.52;
  }
  // إشارات الشرطة: وميض متبادل
  if (veh._lights.length >= 2) {
    veh._flash = (veh._flash || 0) + dt;
    const on = Math.floor(veh._flash * 4) % 2 === 0;
    veh._lights[0].emissiveIntensity = on ? 2.2 : 0.12;
    veh._lights[1].emissiveIntensity = on ? 0.12 : 2.2;
  }
}

export function disposeVehicle(veh) {
  if (!veh) return;
  veh.group.traverse(o => {
    if (o.isMesh) {
      if (o.geometry) o.geometry.dispose();
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) if (m) m.dispose();
    }
  });
}




/* ==========================================================================
   7) جراج التعديل — لون + صورة/كلام على الزجاج
   ========================================================================== */

/* ── اكتشاف مادة الهيكل تلقائياً ───────────────────────────────────────── */
const SKIP_MAT = /glass|zajaj|window|tire|tier|tyre|wheel|rim|chrome|light|stop|signal|lamp|plate|tir/i;

const BODY_NODE = /body|salon|door|hood|roof|kaput|kapot|tocus/i;
function detectBodyMaterial(root) {
  const score = new Map();
  root.traverse(o => {
    if (!o.isMesh || !o.material) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    let n = o.geometry && o.geometry.attributes.position ? o.geometry.attributes.position.count / 3 : 0;
    if (BODY_NODE.test(o.name || '')) n *= 12;
    for (const m of mats) {
      if (!m || SKIP_MAT.test(m.name || '')) continue;
      if (m.transparent && m.opacity < 0.9) continue;
      score.set(m, (score.get(m) || 0) + n);
    }
  });
  let best = null, bestN = -1;
  for (const [m, n] of score) if (n > bestN) { bestN = n; best = m; }
  return best;
}

/**
 * يلوّن هيكل المركبة فقط (لا زجاج ولا إطارات ولا كروم).
 * @param {object} veh كائن المركبة من createVehicle
 * @param {number|string} hex لون
 */
/** يحوّل خريطة المادة إلى ImageData مؤقتة للقراءة. */
function textureData(tex) {
  if (!tex || !tex.image) return null;
  if (tex.__sabaData) return tex.__sabaData;
  const img = tex.image;
  const w = Math.min(256, img.width || 256), h = Math.min(256, img.height || 256);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  try { g.drawImage(img, 0, 0, w, h); } catch (e) { return null; }
  let d = null;
  try { d = g.getImageData(0, 0, w, h); } catch (e) { return null; }
  tex.__sabaData = { data: d.data, w, h };
  return tex.__sabaData;
}

/** أكثر لون متكرر في منطقة UVs لشبكة معينة = لون طلاء الهيكل. */
export function meshDominantColor(mesh) {
  const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
  const td = textureData(mat && mat.map);
  if (!td) return null;
  const uv = mesh.geometry && mesh.geometry.attributes.uv;
  if (!uv) return null;
  const buckets = new Map();
  const step = Math.max(1, Math.floor(uv.count / 3000));
  for (let i = 0; i < uv.count; i += step) {
    let u = uv.getX(i), v = uv.getY(i);
    u = u - Math.floor(u); v = v - Math.floor(v);
    const x = Math.min(td.w - 1, Math.max(0, Math.floor(u * td.w)));
    const y = Math.min(td.h - 1, Math.max(0, Math.floor((1 - v) * td.h)));
    const k = (y * td.w + x) * 4;
    const r = td.data[k], g = td.data[k + 1], b = td.data[k + 2], a = td.data[k + 3];
    if (a < 200) continue;
    const key = (r >> 4) + ',' + (g >> 4) + ',' + (b >> 4);
    const cur = buckets.get(key) || { n: 0, r: 0, g: 0, b: 0 };
    cur.n++; cur.r += r; cur.g += g; cur.b += b;
    buckets.set(key, cur);
  }
  let best = null, bestN = 0;
  for (const v of buckets.values()) if (v.n > bestN) { bestN = v.n; best = v; }
  if (!best) return null;
  return new THREE.Color(best.r / best.n / 255, best.g / best.n / 255, best.b / best.n / 255);
}

/** يبحث عن شبكة الهيكل (الأكبر من حيث المساحة بين الشبكات المسمّاة body/door/...) */
export function findBodyMesh(root) {
  let best = null, bestN = -1;
  root.traverse(o => {
    if (!o.isMesh || !o.geometry) return;
    const n = o.geometry.attributes.position ? o.geometry.attributes.position.count : 0;
    const boost = BODY_NODE.test(o.name || '') ? 3 : 1;
    if (n * boost > bestN) { bestN = n * boost; best = o; }
  });
  return best;
}

/**
 * تلوين الهيكل بالشيدر: نطابق لون الهيكل الأصلي في خريطة البالتة ونستبدله،
 * مع الحفاظ على الإضاءة/الظلال عبر luminance. لا يمس الزجاج ولا الجنوط.
 */
export function applyPaint(veh, hex) {
  if (!veh || !veh.group) return veh;
  const newColor = new THREE.Color(hex);
  veh._paintNew = newColor;

  // نحدد شبكات الهيكل: الاسم body/door/hood... أو أكبر شبكة في الموديل

  veh.group.traverse(o => {
    if (!o.isMesh || !o.material || !o.geometry) return;
    const nm = o.name || '';
    const isBody = BODY_NODE.test(nm) && !/wheel|tire|tyre|rim|glass|win/i.test(nm);
    const g = o.geometry;
    if (!g.attributes.aPaint) {
      const n = g.attributes.position.count;
      const arr = new Float32Array(n);
      arr.fill(isBody ? 1 : 0);
      g.setAttribute('aPaint', new THREE.BufferAttribute(arr, 1));
    }
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats) {
      if (!m || !m.map || SKIP_MAT.test(m.name || '')) continue;
      m.userData.__sabaNew = veh._paintNew;
      m.onBeforeCompile = (shader) => {
        shader.uniforms.uNewColor = { value: m.userData.__sabaNew };
        shader.vertexShader = 'attribute float aPaint;\nvarying float vPaint;\n' +
          shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n  vPaint = aPaint;');
        shader.fragmentShader = 'uniform vec3 uNewColor;\nvarying float vPaint;\n' +
          shader.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
          {
            float lum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
            vec3 tinted = uNewColor * (0.45 + 1.05 * lum);
            diffuseColor.rgb = mix(diffuseColor.rgb, tinted, clamp(vPaint, 0.0, 1.0));
          }`);
      };
      m.customProgramCacheKey = () => 'sabaPaint2';
      m.needsUpdate = true;
    }
  });
  veh.color = hex;
  return veh;
}

/* ── صورة أو كلام على الزجاج ──────────────────────────────────────────── */

function coverTexture(tex, planeW, planeH) {
  const img = tex.image || {};
  const iw = img.width || 1, ih = img.height || 1;
  const targetAspect = planeW / planeH;
  const srcAspect = iw / ih;
  let rx = 1, ry = 1, ox = 0, oy = 0;
  if (srcAspect > targetAspect) {       // الصورة أعرض → نقص الجوانب
    rx = targetAspect / srcAspect;
    ox = (1 - rx) / 2;
  } else {                              // أطول → نقص فوق وتحت
    ry = srcAspect / targetAspect;
    oy = (1 - ry) / 2;
  }
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.repeat.set(rx, ry);
  tex.offset.set(ox, oy);
  tex.needsUpdate = true;
  return tex;
}

function textTexture(text, w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(256, Math.round(w * 256));
  c.height = Math.max(128, Math.round(h * 256));
  const g = c.getContext('2d');
  g.clearRect(0, 0, c.width, c.height);
  g.fillStyle = '#ffffff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const size = Math.min(c.height * 0.62, c.width / Math.max(1, text.length) * 1.7);
  g.font = '700 ' + Math.round(size) + 'px "Noto Sans Arabic", system-ui, sans-serif';
  g.fillText(text, c.width / 2, c.height / 2, c.width * 0.94);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/**
 * يحط صورة أو نص على زجاج المركبة.
 * @param {object} veh
 * @param {object} opts { image: HTMLImageElement|Texture|File, text: string, glass: 'windshield'|'rear'|'side'|'all', opacity: 0..1 }
 */
const GLASS_NAME = /glass|window|windshield|windscreen|zajaj|vetro|\bwin\b|win_|_win|vidrio|cristal/i;

/** يجمع شبكات الزجاج ويصنّفها: أمامي/خلفي/جانبي. */
function findGlass(veh) {
  const items = [];
  const probe = veh.group.clone(true);
  probe.position.set(0, 0, 0);
  probe.rotation.set(0, 0, 0);
  probe.updateMatrixWorld(true);
  probe.traverse(o => {
    if (!o.isMesh || !o.geometry) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    const nm = (o.name || '').toLowerCase();
    const named = GLASS_NAME.test(nm) || /win|glass/.test(nm) || mats.some(m => m && GLASS_NAME.test(m.name || ''));
    const transparent = mats.some(m => m && m.transparent && m.opacity < 0.98);
    if (!named && !transparent) return;
    const b = new THREE.Box3().setFromObject(o);
    const size = b.getSize(new THREE.Vector3());
    if (size.y < 0.12) return;                 // قطع صغيرة
    items.push({ box: b, size, center: b.getCenter(new THREE.Vector3()) });
  });
  return items;
}

/** يبني لوحة لاصقة على وجه واحد من صندوق الزجاج. */
function glassPlane(w, h, center, axis, sign, mat) {
  const geo = new THREE.PlaneGeometry(w, h);
  const m = new THREE.Mesh(geo, mat);
  const pos = center.clone();
  const off = 0.006;
  if (axis === 'z') {
    pos.z += sign * off;
    m.rotation.y = sign > 0 ? 0 : Math.PI;
  } else if (axis === 'x') {
    pos.x += sign * off;
    m.rotation.y = sign > 0 ? Math.PI / 2 : -Math.PI / 2;
  } else {
    pos.y += sign * off;
    m.rotation.x = -Math.PI / 2;
  }
  m.position.copy(pos);
  m.renderOrder = 6;
  return m;
}

/**
 * صورة أو نص على الزجاج — يتظبط على قد شبكة الزجاج بالضبط (cover، بدون تمدد).
 * @param {object} veh
 * @param {object} opts { image, text, glass:'windshield'|'rear'|'side'|'all', opacity }
 */
export function applyGlassDecal(veh, opts = {}) {
  if (!veh || !veh.group) return null;
  clearGlassDecal(veh);

  let tex = null;
  if (opts.image) {
    if (opts.image.isTexture) tex = opts.image;
    else if (typeof opts.image === 'object' && opts.image instanceof File) {
      const url = URL.createObjectURL(opts.image);
      tex = new THREE.TextureLoader().load(url);
    } else if (typeof opts.image === 'object' && opts.image.width) {
      tex = new THREE.Texture(opts.image);
      tex.needsUpdate = true;
    } else {
      tex = new THREE.TextureLoader().load(String(opts.image));
    }
    tex.colorSpace = THREE.SRGBColorSpace;
  } else if (opts.text) {
    tex = textTexture(opts.text, 2, 1);
  }
  if (!tex) return null;

  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    opacity: opts.opacity ?? 1,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    toneMapped: false
  });

  const found = findGlass(veh);
  const probe0 = veh.group.clone(true);
  probe0.position.set(0, 0, 0);
  probe0.rotation.set(0, 0, 0);
  probe0.updateMatrixWorld(true);
  const pb0 = new THREE.Box3().setFromObject(probe0);
  const sz0 = pb0.getSize(new THREE.Vector3());
  const cn0 = pb0.getCenter(new THREE.Vector3());
  const hh = sz0.y * 0.30;
  const synthetic = {
    windshield: { size: new THREE.Vector3(sz0.x * 0.78, hh, 0.02), center: new THREE.Vector3(cn0.x, pb0.max.y - hh * 0.55, pb0.max.z - sz0.z * 0.14), box: pb0 },
    rear:       { size: new THREE.Vector3(sz0.x * 0.78, hh, 0.02), center: new THREE.Vector3(cn0.x, pb0.max.y - hh * 0.55, pb0.min.z + sz0.z * 0.14), box: pb0 },
    sideL:      { size: new THREE.Vector3(0.02, hh * 0.85, sz0.z * 0.30), center: new THREE.Vector3(pb0.max.x - 0.02, pb0.max.y - hh * 0.55, cn0.z), box: pb0 },
    sideR:      { size: new THREE.Vector3(0.02, hh * 0.85, sz0.z * 0.30), center: new THREE.Vector3(pb0.min.x + 0.02, pb0.max.y - hh * 0.55, cn0.z), box: pb0 }
  };
  let glass = found;
  if (!glass.length) {
    const pb = new THREE.Box3().setFromObject(veh.group);
    const sz = pb.getSize(new THREE.Vector3());
    const cen = pb.getCenter(new THREE.Vector3());
    const h = sz.y * 0.34;
    glass = [
      { size: new THREE.Vector3(sz.x * 0.8, h, 0.02), center: new THREE.Vector3(cen.x, pb.max.y - h * 0.6, pb.max.z - sz.z * 0.12), box: pb },
      { size: new THREE.Vector3(sz.x * 0.8, h, 0.02), center: new THREE.Vector3(cen.x, pb.max.y - h * 0.6, pb.min.z + sz.z * 0.12), box: pb },
      { size: new THREE.Vector3(0.02, h * 0.8, sz.z * 0.34), center: new THREE.Vector3(pb.max.x - 0.01, pb.max.y - h * 0.6, cen.z), box: pb },
      { size: new THREE.Vector3(0.02, h * 0.8, sz.z * 0.34), center: new THREE.Vector3(pb.min.x + 0.01, pb.max.y - h * 0.6, cen.z), box: pb }
    ];
  }

  const box = new THREE.Box3().setFromObject(veh.group);
  const zMin = box.min.z, zMax = box.max.z;

  const group = new THREE.Group();
  group.name = 'glassDecal';
  const which = opts.glass || 'all';

  for (const g of glass) {
    const cz = g.center.z;
    const isFront = (cz - zMin) > (zMax - zMin) * 0.62;
    const isRear = (cz - zMin) < (zMax - zMin) * 0.38;
    const isSide = g.size.x < g.size.z * 0.6;         // رقيق على محور X = زجاج جانبي

    let use = false;
    if (which === 'all') use = true;
    else if (which === 'windshield') use = isFront && !isSide;
    else if (which === 'rear') use = isRear && !isSide;
    else if (which === 'side') use = isSide;
    if (!use) continue;

    // المحور الرقيق = اتجاه السطح
    let axis = 'z', sign = 1;
    if (g.size.x <= g.size.y && g.size.x <= g.size.z) { axis = 'x'; sign = g.center.x >= 0 ? 1 : -1; }
    else if (g.size.z <= g.size.x && g.size.z <= g.size.y) { axis = 'z'; sign = g.center.z >= 0 ? 1 : -1; }

    const w = axis === 'x' ? g.size.z : g.size.x;
    const h = g.size.y;
    if (w < 0.08 || h < 0.08) continue;
    group.add(glassPlane(w * 0.98, h * 0.94, g.center, axis, sign, mat));
  }
  if (!group.children.length) {
    const want = which === 'windshield' ? [synthetic.windshield]
      : which === 'rear' ? [synthetic.rear]
      : which === 'side' ? [synthetic.sideL, synthetic.sideR]
      : [synthetic.windshield, synthetic.rear, synthetic.sideL, synthetic.sideR];
    for (const g of want) {
      let axis = 'z', sign = 1;
      if (g.size.x <= g.size.y && g.size.x <= g.size.z) { axis = 'x'; sign = g.center.x >= 0 ? 1 : -1; }
      else if (g.size.z <= g.size.x && g.size.z <= g.size.y) { axis = 'z'; sign = g.center.z >= 0 ? 1 : -1; }
      const w = axis === 'x' ? g.size.z : g.size.x;
      const h = g.size.y;
      group.add(glassPlane(w * 0.96, h * 0.9, g.center, axis, sign, mat));
    }
  }
  if (!group.children.length) return null;

  for (const ch of group.children) {
    const p = ch.geometry.parameters;
    if (tex.image && tex.image.width) coverTexture(tex, p.width, p.height);
  }

  veh.group.add(group);
  veh._decal = group;
  return group;
}

export function clearGlassDecal(veh) {
  if (!veh || !veh._decal) return;
  veh.group.remove(veh._decal);
  veh._decal.traverse(o => {
    if (o.isMesh) {
      o.geometry.dispose();
      if (o.material) { if (o.material.map) o.material.map.dispose(); o.material.dispose(); }
    }
  });
  veh._decal = null;
}

/* ── الحفظ في المتصفح ─────────────────────────────────────────────────── */

const LS_KEY = 'saba.vehicleCustom.';

export function saveCustomization(vehId, data) {
  try { localStorage.setItem(LS_KEY + vehId, JSON.stringify(data)); return true; }
  catch (e) { return false; }
}

export function loadCustomization(vehId) {
  try { const s = localStorage.getItem(LS_KEY + vehId); return s ? JSON.parse(s) : null; }
  catch (e) { return null; }
}

export function clearCustomization(vehId) {
  try { localStorage.removeItem(LS_KEY + vehId); return true; } catch (e) { return false; }
}

/** يعيد التخصيص المحفوظ (لون + صورة/نص) على مركبة. */
export function restoreCustomization(veh) {
  const data = loadCustomization(veh.id);
  if (!data) return veh;
  if (data.color != null) applyPaint(veh, data.color);
  if (data.decal) applyGlassDecal(veh, data.decal);
  return veh;
}

/** ١٢ لون جاهز للجراج. */
export const PAINT_PRESETS = [
  '#f2f2f2', '#1c1c1c', '#c1121f', '#1f3f7a', '#2f6f8f', '#2f7d4f',
  '#d8a01f', '#e8e2d4', '#6b7a86', '#8c6a3f', '#5a2a6b', '#b9bcc0'
];



/* ==========================================================================
   8) الداخلية المقاسة — تُبنى على مقاسات نفس السيارة
   ========================================================================== */

const IN_GLASS = /glass|window|windshield|win_|zajaj/i;

function rr(w, h, d, r = 0.03) {
  // صندوق بحواف مدوّرة تقريبياً (شطفة علوية/سفلية)
  const g = new THREE.BoxGeometry(w, h, d);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    if (Math.abs(y) > h / 2 - 0.001) {
      pos.setX(i, pos.getX(i) * (1 - r));
      pos.setZ(i, pos.getZ(i) * (1 - r));
    }
  }
  pos.needsUpdate = true;
  g.computeVertexNormals();
  return g;
}

function screenCanvas() {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 320;
  const ctx = c.getContext('2d');
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return { c, ctx, tex };
}

function drawScreen(o, speed, rpm, fuel, gear) {
  const { ctx: g, c } = o;
  const W = c.width, H = c.height;
  g.fillStyle = '#07131a'; g.fillRect(0, 0, W, H);
  // خريطة مصغرة
  g.fillStyle = '#0e2b36'; g.fillRect(0, 0, W, H * 0.62);
  g.strokeStyle = '#1d4a5a'; g.lineWidth = 2;
  for (let i = 0; i < 8; i++) { g.beginPath(); g.moveTo(i * 70, 0); g.lineTo(i * 70 - 40, H * 0.62); g.stroke(); }
  for (let i = 0; i < 5; i++) { g.beginPath(); g.moveTo(0, i * 40); g.lineTo(W, i * 40 - 12); g.stroke(); }
  g.fillStyle = '#2fa8c8';
  g.beginPath(); g.arc(W * 0.5, H * 0.3, 10, 0, 6.3); g.fill();
  // شريط سفلي: سرعة + وقود + ناقل
  g.fillStyle = '#0b1c24'; g.fillRect(0, H * 0.62, W, H * 0.38);
  g.fillStyle = '#7fe3ff';
  g.font = '700 76px system-ui, sans-serif';
  g.textAlign = 'left'; g.textBaseline = 'middle';
  g.fillText(String(Math.round(speed)), 24, H * 0.81);
  g.font = '500 26px system-ui, sans-serif';
  g.fillStyle = '#4d7d8f';
  g.fillText('KM/H', 26 + g.measureText(String(Math.round(speed))).width * 2.6, H * 0.86);
  // وقود
  g.fillStyle = '#122b35'; g.fillRect(W - 190, H * 0.70, 160, 22);
  g.fillStyle = fuel > 0.25 ? '#4ade80' : '#ef4444';
  g.fillRect(W - 190, H * 0.70, 160 * Math.max(0, Math.min(1, fuel)), 22);
  g.fillStyle = '#9fd0ff'; g.font = '600 22px system-ui, sans-serif';
  g.fillText('FUEL', W - 188, H * 0.70 - 14);
  g.fillStyle = '#ffb64d'; g.font = '700 34px system-ui, sans-serif';
  g.textAlign = 'right';
  g.fillText(gear, W - 26, H * 0.81);
  o.tex.needsUpdate = true;
}

/**
 * يبني داخلية مقاسة على مقاسات المركبة نفسها.
 * @returns {THREE.Group} مجموعة الداخلية (مضافة داخل veh.group)
 */
const INTERIOR_RE = /salon|interior|cockpit|cabin|torpeda|dashboard|steer|seat/i;

/** يفحص الموديل ويحدد هل فيه داخلية حقيقية مبنية جوّاه. */
export function detectRealInterior(veh) {
  const found = [];
  if (!veh || !veh.group) return found;
  veh.group.traverse(o => {
    if (o.isMesh && INTERIOR_RE.test(o.name || '')) found.push(o);
  });
  return found;
}

/**
 * الداخلية الحقيقية: ما نبني أي شي برمجياً.
 * نستخدم طبلون ومقود ومقاعد الموديل نفسه، ونضيف فقط شاشة CanvasTexture على الطبلون.
 */
export function buildInterior(veh, opts = {}) {
  if (!veh || !veh.group) return null;
  if (veh.interior) return veh.interior;

  const real = detectRealInterior(veh);
  veh.hasInterior = real.length > 0;
  veh.interiorMeshes = real;
  if (!real.length) { veh.camera = null; return null; }

  // الجلد الأسود الغامق كان يطلع أسود مطفّي بالرندر: نرفعه لدرجة جلد بني دافئ
  const LEATHER = new THREE.Color(0x9a7350);
  for (const m of real) {
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    const cloned = mats.map((mt) => {
      if (!mt) return mt;
      const c2 = mt.clone();               // نسخة خاصة بالداخلية: لا نلمس طلاء الهيكل
      if (c2.color && !c2.map) {
        const c = c2.color;
        const lum = 0.299 * c.r + 0.587 * c.g + 0.114 * c.b;
        if (lum < 0.30) c.lerp(LEATHER, 0.66);
        c.multiplyScalar(1.18);
      }
      c2.roughness = 0.5;
      c2.metalness = 0.04;
      c2.needsUpdate = true;
      return c2;
    });
    m.material = Array.isArray(m.material) ? cloned : cloned[0];
  }
  const box = new THREE.Box3();
  for (const m of real) box.union(new THREE.Box3().setFromObject(m));
  const whole = new THREE.Box3().setFromObject(veh.group);

  const cfg = opts.seat || (veh.def && veh.def.seat) || null;
  const k = (whole.max.z - whole.min.z) / 4.45;
  const defSeat = { x: 0.38 * k, y: whole.min.y + 1.00 * k, z: whole.min.z + (whole.max.z - whole.min.z) * 0.505 };
  const eye = new THREE.Vector3(
    cfg && typeof cfg.x === 'number' ? cfg.x : defSeat.x,
    cfg && typeof cfg.y === 'number' ? cfg.y : defSeat.y,
    cfg && typeof cfg.z === 'number' ? cfg.z : defSeat.z
  );

  const g = new THREE.Group();
  g.name = 'interiorOverlay';

  // الشاشة حُذفت: ما تنضبط على الطبلون الحقيقي
  veh._screen = null;

  veh.group.add(g);
  veh.interior = g;
  veh.camera = {
    seat: eye.clone().add(new THREE.Vector3(0, -0.10, -0.05)),
    eye: eye.clone(),
    wheel: eye.clone().add(new THREE.Vector3(0, -0.28, 0.45)),
    cab: { real: true, W: box.max.x - box.min.x, L: box.max.z - box.min.z, H: box.max.y - box.min.y }
  };
  return g;
}

/** تحديث شاشة الداخلية (كل إطار). */
export function updateInterior(veh, speedKmh, rpm, fuel, gear) {
  const s = veh && veh._screen;
  if (!s) return;
  if (Math.abs((s.speed || 0) - speedKmh) < 1 && s.gear === gear) return;
  s.speed = speedKmh; s.rpm = rpm; s.fuel = fuel ?? s.fuel; s.gear = gear || s.gear;
  drawScreen(s.canvas, s.speed, s.rpm, s.fuel, s.gear);
}

/** يدخل المركبة: يحط الكاميرا في مقعد السائق. */
/** يخفي/يظهر شبكات هيكل السيارة (يبقي الزجاج). */
export function setBodyVisible(veh, visible) {
  if (!veh || !veh.group) return;
  if (!veh._hidden) veh._hidden = [];
  if (!visible) {
    veh._hidden = [];
    const keep = new Set();
    if (veh.interior) veh.interior.traverse(o => keep.add(o));
    for (const m of (veh.interiorMeshes || [])) keep.add(m);
    veh.group.traverse(o => {
      if (!o.isMesh || keep.has(o)) return;
      const nm = (o.name || '').toLowerCase();
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      const isGlass = /glass|window|win_|windshield/.test(nm) || mats.some(m => m && /glass|window/i.test(m.name || ''));
      if (isGlass) return;
      if (o.visible) { veh._hidden.push(o); o.visible = false; }
    });
  } else {
    for (const o of veh._hidden) o.visible = true;
    veh._hidden = [];
  }
}

/** يدخل المركبة: يخفي الهيكل، يبني الكابينة، ويحط الكاميرا في مقعد السائق. */
export function enterVehicle(veh, camera, yaw = 0) {
  if (!veh) return false;
  if (!veh.interior) buildInterior(veh);
  if (!veh.camera) return false;                 // ما فيه داخلية حقيقية — سيارة شارع فقط

  setBodyVisible(veh, false);

  const p = veh.camera.eye.clone();
  veh.group.localToWorld(p);
  camera.position.copy(p);
  if (camera.isPerspectiveCamera) {
    camera.near = 0.02;
    camera.updateProjectionMatrix();
  }
  camera.rotation.set(0, veh.group.rotation.y + Math.PI, 0, 'YXZ');

  if (!veh._cabinLight) {
    const l = new THREE.PointLight(0xffe8cc, 1.15, 4.0, 2);
    l.position.copy(veh.camera.eye).add(new THREE.Vector3(0, 0.30, 0.18));
    veh.group.add(l);
    veh._cabinLight = l;
  }
  veh._entered = true;
  return true;
}

export function exitVehicle(veh) {
  if (!veh) return;
  veh._entered = false;
  setBodyVisible(veh, true);
  if (veh._cabinLight) {
    veh.group.remove(veh._cabinLight);
    veh._cabinLight = null;
  }
}



/* ==========================================================================
   9) تحكم النظر داخل الكابينة (لمس + ماوس)
   ========================================================================== */

/**
 * سحب = لف النظر، قرصة = تقريب، عجلة الماوس = تقريب.
 * @returns {function} لإلغاء الربط
 */
export function attachInteriorControls(veh, camera, dom = document.body, opts = {}) {
  const state = {
    yaw: 0, pitch: 0, fov: camera.fov || 62,
    minFov: opts.minFov ?? 28, maxFov: opts.maxFov ?? 75,
    dragging: false, lastX: 0, lastY: 0, pinch: 0, active: false
  };
  veh._look = state;

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  const onDown = (e) => {
    state.dragging = true;
    state.lastX = e.clientX; state.lastY = e.clientY;
  };
  const onMove = (e) => {
    if (!state.dragging) return;
    const dx = e.clientX - state.lastX, dy = e.clientY - state.lastY;
    state.lastX = e.clientX; state.lastY = e.clientY;
    state.yaw -= dx * 0.005;
    state.pitch = clamp(state.pitch - dy * 0.005, -1.48, 1.48);   // ±85°
    applyLook(veh, camera, state);
  };
  const onUp = () => { state.dragging = false; };
  const onWheel = (e) => {
    state.fov = clamp(state.fov + e.deltaY * 0.03, state.minFov, state.maxFov);
    camera.fov = state.fov; camera.updateProjectionMatrix();
    e.preventDefault();
  };
  // لمس: إصبعين = قرصة
  const onTouchMove = (e) => {
    if (e.touches.length === 2) {
      const [a, b] = e.touches;
      const d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      if (state.pinch) {
        state.fov = clamp(state.fov + (state.pinch - d) * 0.12, state.minFov, state.maxFov);
        camera.fov = state.fov; camera.updateProjectionMatrix();
      }
      state.pinch = d;
      e.preventDefault();
    }
  };
  const onTouchEnd = () => { state.pinch = 0; };

  dom.addEventListener('pointerdown', onDown);
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  dom.addEventListener('wheel', onWheel, { passive: false });
  dom.addEventListener('touchmove', onTouchMove, { passive: false });
  dom.addEventListener('touchend', onTouchEnd);

  state.detach = () => {
    dom.removeEventListener('pointerdown', onDown);
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    dom.removeEventListener('wheel', onWheel);
    dom.removeEventListener('touchmove', onTouchMove);
    dom.removeEventListener('touchend', onTouchEnd);
  };
  return state;
}

/** يطبّق النظر الحالي على الكاميرا (نادها كل إطار). */
export function applyLook(veh, camera, state) {
  const st = state || veh._look;
  if (!st) return;
  camera.rotation.set(st.pitch, (veh.group ? veh.group.rotation.y : 0) + Math.PI + st.yaw, 0, 'YXZ');
}

/** نظرة سريعة تلف حول الكابينة. */
export function startLookAround(veh, camera, seconds = 6) {
  const st = veh._look;
  if (!st) return;
  st.auto = { t: 0, dur: seconds };
  const tick = () => {
    if (!st.auto) return;
    st.auto.t += 1 / 60;
    st.yaw = Math.sin((st.auto.t / st.auto.dur) * Math.PI * 2) * 1.1;
    st.pitch = Math.sin((st.auto.t / st.auto.dur) * Math.PI * 4) * 0.18;
    applyLook(veh, camera, st);
    if (st.auto.t < st.auto.dur) requestAnimationFrame(tick);
    else st.auto = null;
  };
  requestAnimationFrame(tick);
}

export default {
  VEHICLE_API_VERSION, MANIFEST, VEHICLE_DEFS,
  createVehicle, preloadVehicles, getLoadStats, getVehicleDef, listVehicles,
  updateVehicle, disposeVehicle, openGarage,
  applyPaint, applyGlassDecal, clearGlassDecal, saveCustomization, loadCustomization, clearCustomization, restoreCustomization, PAINT_PRESETS,
  buildInterior, updateInterior, enterVehicle, exitVehicle, setBodyVisible,
  attachInteriorControls, applyLook, startLookAround
};

/* ==========================================================================
   المقطورة — صندوق ١٣٫٦ م + ٣ محاور + ساق دعم + أنابيب هواء
   الأصل نقطة الارتكاز (kingpin): الجسم يمتد من z = +0.9 إلى -12.7
   ========================================================================== */
export function buildTrailer(opts = {}) {
  const L  = opts.length || 13.6;
  const W  = opts.width  || 2.55;
  const H  = opts.height || 2.72;
  const deckY = opts.deckY || 1.15;          // ارتفاع أرضية الصندوق
  const nose = 0.9;                           // مسافة مقدمة الصندوق أمام الارتكاز
  const g = new THREE.Group();
  g.name = 'Trailer';

  const mBody  = new THREE.MeshStandardMaterial({ color: 0xd9dad5, roughness: 0.72, metalness: 0.10 });
  const mRib   = new THREE.MeshStandardMaterial({ color: 0xc3c5c0, roughness: 0.66, metalness: 0.14 });
  const mFrame = new THREE.MeshStandardMaterial({ color: 0x15181b, roughness: 0.78, metalness: 0.28 });
  const mTyre  = new THREE.MeshStandardMaterial({ color: 0x0b0c0d, roughness: 0.96, metalness: 0.02 });
  const mRim   = new THREE.MeshStandardMaterial({ color: 0x2c3034, roughness: 0.42, metalness: 0.82 });
  const mAir   = new THREE.MeshStandardMaterial({ color: 0x1d4f8a, roughness: 0.55, metalness: 0.2 });
  const mRed   = new THREE.MeshStandardMaterial({ color: 0x8d2b25, roughness: 0.55, metalness: 0.2 });
  const mAlu   = new THREE.MeshStandardMaterial({ color: 0x9aa2a8, roughness: 0.38, metalness: 0.85 });

  const add = (geo, mat, x, y, z, cast = true) => {
    const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z);
    m.castShadow = cast; m.receiveShadow = true; g.add(m); return m;
  };

  const zNose = nose, zTail = nose - L;       // +0.9 … -12.7
  const zc = (zNose + zTail) / 2, yc = deckY + H / 2;

  // الصندوق
  const bodyBox = add(new THREE.BoxGeometry(W, H, L), mBody, 0, yc, zc);
  bodyBox.name = 'TrailerBody';
  // سقف مقوّس خفيف + حافة علوية
  add(new THREE.BoxGeometry(W + 0.03, 0.06, L + 0.03), mFrame, 0, deckY + H + 0.02, zc);
  // حافة سفلية (قاعدة)
  add(new THREE.BoxGeometry(W + 0.02, 0.12, L), mFrame, 0, deckY - 0.06, zc);

  // أضلاع جانبية (Instanced) — مموّجة صناعية
  {
    const step = 0.30, n = Math.floor((L - 0.4) / step);
    const ribGeo = new THREE.BoxGeometry(0.05, H * 0.93, 0.055);
    const inst = new THREE.InstancedMesh(ribGeo, mRib, n * 2);
    const mtx = new THREE.Matrix4(); let i = 0;
    for (const sx of [-1, 1]) for (let k = 0; k < n; k++) {
      const z = zTail + 0.25 + k * step;
      mtx.makeTranslation(sx * (W / 2 + 0.008), yc, z);
      inst.setMatrixAt(i++, mtx);
    }
    inst.castShadow = true; g.add(inst);
  }

  // شرائط عاكسة على الجانبين (أحمر/أبيض متبادل)
  {
    const mReflW = new THREE.MeshStandardMaterial({ color: 0xf2f2ee, roughness: 0.30, metalness: 0.10, emissive: 0x35352f, emissiveIntensity: 0.55 });
    const mReflR = new THREE.MeshStandardMaterial({ color: 0xa8241c, roughness: 0.34, metalness: 0.10, emissive: 0x400d08, emissiveIntensity: 0.65 });
    const segs = 14, segL = (L - 1.4) / segs;
    for (const sx of [-1, 1]) for (let k = 0; k < segs; k++) {
      const z = zTail + 0.7 + k * segL;
      add(new THREE.BoxGeometry(0.014, 0.10, segL - 0.045), (k % 2 ? mReflW : mReflR), sx * (W / 2 + 0.026), deckY + 0.33, z, false);
    }
  }

  // أنوار خلفية حمراء
  {
    const mTail = new THREE.MeshStandardMaterial({ color: 0x8f1a12, roughness: 0.32, metalness: 0.05, emissive: 0x5c0c06, emissiveIntensity: 1.3 });
    for (const sx of [-1, 1]) {
      add(new THREE.BoxGeometry(0.34, 0.14, 0.05), mTail, sx * (W / 2 - 0.28), deckY - 0.03, zTail - 0.03, false);
      add(new THREE.BoxGeometry(0.12, 0.14, 0.05), mTail, sx * (W / 2 - 0.62), deckY - 0.03, zTail - 0.03, false);
    }
  }

  // أعمدة الإطار الأمامي والخلفي
  for (const sx of [-1, 1]) {
    add(new THREE.BoxGeometry(0.07, H, 0.07), mFrame, sx * (W / 2), yc, zNose - 0.02);
    add(new THREE.BoxGeometry(0.07, H, 0.07), mFrame, sx * (W / 2), yc, zTail + 0.02);
  }

  // بابان خلفيان + مساكات وأقفال رأسية
  for (const sx of [-1, 1]) {
    const dw = W / 2 - 0.05, dh = H - 0.10;
    const door = add(new THREE.BoxGeometry(dw, dh, 0.05), mBody, sx * (W / 4 + 0.012), deckY + H / 2, zTail - 0.03);
    door.name = 'TrailerRearDoor';
    for (const bx of [-1, 1]) {
      const x = sx * (W / 4 + 0.012) + bx * (dw / 2 - 0.10);
      add(new THREE.CylinderGeometry(0.017, 0.017, dh * 0.96, 8), mAlu, x, deckY + H / 2, zTail - 0.07);
      add(new THREE.BoxGeometry(0.05, 0.11, 0.05), mAlu, x, deckY + H * 0.55, zTail - 0.10);
    }
    // مفصّلات
    for (const yy of [0.28, 0.72]) {
      add(new THREE.BoxGeometry(0.07, 0.12, 0.07), mAlu, sx * (W / 2 - 0.06), deckY + H * yy, zTail - 0.05);
    }
  }
  // قضيب إغلاق أفقي على البابين
  add(new THREE.CylinderGeometry(0.016, 0.016, W * 0.94, 8).rotateZ(Math.PI / 2), mAlu, 0, deckY + H * 0.62, zTail - 0.09);

  // حاجز سفلي خلفي (underride guard)
  for (const yy of [0.50, 0.70]) add(new THREE.CylinderGeometry(0.035, 0.035, W * 0.92, 10).rotateZ(Math.PI / 2), mFrame, 0, yy, zTail - 0.02);
  for (const sx of [-1, 1]) add(new THREE.BoxGeometry(0.07, 0.74, 0.07), mFrame, sx * W * 0.42, 0.50, zTail - 0.02);

  // شاسيه طولي
  for (const sx of [-1, 1]) add(new THREE.BoxGeometry(0.10, 0.24, L - 0.2), mFrame, sx * 0.52, deckY - 0.20, zc);

  // ٣ محاور + عجلات مزدوجة
  const axles = [], R = 0.52, TW = 0.29;
  const axleZ = [zTail + 2.05, zTail + 3.40, zTail + 4.75];
  for (const az of axleZ) {
    add(new THREE.CylinderGeometry(0.085, 0.085, W - 0.25, 12).rotateZ(Math.PI / 2), mFrame, 0, R, az);
    // تعليق ظاهر: سستة ورقية + كيس هواء + مخمد
    for (const sx of [-1, 1]) {
      add(new THREE.BoxGeometry(0.13, 0.055, 1.18), mFrame, sx * 0.60, R + 0.17, az);
      add(new THREE.CylinderGeometry(0.105, 0.105, 0.24, 10), mAir, sx * 0.88, R + 0.31, az);
      add(new THREE.CylinderGeometry(0.035, 0.035, 0.44, 8).rotateZ(0.38), mAlu, sx * 0.36, R + 0.26, az + 0.30);
    }
    for (const sx of [-1, 1]) for (const dx of [0.10, 0.44]) {
      const x = sx * (W / 2 - dx);
      const w = new THREE.Group(); w.position.set(x, R, az); w.name = 'TrailerWheel';
      const tyre = new THREE.Mesh(new THREE.CylinderGeometry(R, R, TW, 22).rotateZ(Math.PI / 2), mTyre);
      tyre.castShadow = true; w.add(tyre);
      const rim = new THREE.Mesh(new THREE.CylinderGeometry(R * 0.58, R * 0.58, TW * 1.02, 18).rotateZ(Math.PI / 2), mRim);
      w.add(rim);
      g.add(w); axles.push(w);
    }
  }
  // رفارف / ستائر طين خلف آخر محور
  for (const sx of [-1, 1]) add(new THREE.BoxGeometry(0.03, 0.42, 0.62), mFrame, sx * (W / 2 - 0.02), R - 0.05, zTail + 1.15);

  // ساق دعم (landing gear)
  for (const sx of [-1, 1]) {
    add(new THREE.BoxGeometry(0.13, 0.86, 0.13), mFrame, sx * 0.86, deckY - 0.53, zNose - 2.30);
    add(new THREE.BoxGeometry(0.30, 0.07, 0.34), mFrame, sx * 0.86, 0.06, zNose - 2.30);
    add(new THREE.CylinderGeometry(0.05, 0.05, 0.16, 8), mAlu, sx * 0.86, deckY - 0.10, zNose - 2.30);
  }
  add(new THREE.BoxGeometry(1.72, 0.07, 0.07), mFrame, 0, deckY - 0.62, zNose - 2.30);

  // صفيحة الارتكاز + المسمار
  add(new THREE.BoxGeometry(1.05, 0.05, 1.15), mFrame, 0, deckY - 0.13, 0);
  add(new THREE.CylinderGeometry(0.045, 0.045, 0.18, 10), mAlu, 0, deckY - 0.24, 0);

  // أنابيب الهواء (ملفوفة) — أحمر وأزرق
  const coil = (mat, x0, lift) => {
    const pts = [];
    for (let k = 0; k <= 24; k++) {
      const t = k / 24, ang = t * Math.PI * 4.2;
      pts.push(new THREE.Vector3(x0 + Math.sin(ang) * 0.055, deckY - 0.30 - t * 0.30 + lift, zNose + 0.10 + t * 0.55 + Math.cos(ang) * 0.055));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 64, 0.022, 7, false), mat);
    tube.castShadow = true; g.add(tube);
  };
  coil(mRed, -0.22, 0.02); coil(mAir, 0.22, 0.0);

  // عجل احتياطي/صندوق أدوات صغير على الجانب
  add(new THREE.BoxGeometry(0.05, 0.52, 0.78), mFrame, -(W / 2 + 0.02), deckY - 0.42, zNose - 4.2);

  g.userData.wheels = axles;
  g.userData.size = new THREE.Vector3(W, deckY + H, L);
  g.userData.axleZ = axleZ;
  return g;
}


/**
 * حاوية بضاعة داخل صندوق المقطورة — مخفية افتراضياً.
 * استخدم setTrailerCargo(veh, true) لإظهارها.
 */
export function buildTrailerCargo(opts = {}) {
  const W = opts.width || 2.55, H = opts.height || 2.72;
  const deckY = opts.deckY || 1.15, L = opts.length || 13.6;
  const zTail = (opts.nose || 0.9) - L, zNose = opts.nose || 0.9;
  const g = new THREE.Group(); g.name = 'cargo_boxes'; g.visible = false;

  const mCard = new THREE.MeshStandardMaterial({ color: 0xb08a5a, roughness: 0.92, metalness: 0.02 });
  const mCard2 = new THREE.MeshStandardMaterial({ color: 0x9c7748, roughness: 0.94, metalness: 0.02 });
  const mSack = new THREE.MeshStandardMaterial({ color: 0xa79a7d, roughness: 0.96, metalness: 0.0 });
  const mBarrel = new THREE.MeshStandardMaterial({ color: 0x3f5a6b, roughness: 0.55, metalness: 0.35 });
  const mPallet = new THREE.MeshStandardMaterial({ color: 0x8a6a42, roughness: 0.95, metalness: 0.0 });

  const add = (geo, mat, x, y, z, ry = 0) => {
    const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.y = ry;
    m.castShadow = true; m.receiveShadow = true; g.add(m); return m;
  };

  // منصّات خشبية + صناديق كرتون مرصوفة في ثلاث صفوف
  const palW = 1.0, palD = 1.2;
  const zStart = zTail + 1.0;
  const rows = Math.max(2, Math.floor((zNose - zTail - 2.4) / (palD + 0.25)));
  for (let r = 0; r < rows; r++) {
    const z = zStart + r * (palD + 0.25);
    for (const sx of [-1, 1]) {
      const x = sx * (W / 4 - 0.02);
      add(new THREE.BoxGeometry(palW, 0.13, palD), mPallet, x, deckY + 0.065, z);
      const layers = 2 + (r % 2);
      for (let ly = 0; ly < layers; ly++) {
        for (let k = 0; k < 2; k++) {
          const bw = 0.44 + (k ? 0.06 : 0), bh = 0.42, bd = 0.52;
          const y = deckY + 0.13 + bh / 2 + ly * (bh + 0.015);
          add(new THREE.BoxGeometry(bw, bh, bd), (ly + k) % 2 ? mCard : mCard2,
              x + (k ? 0.24 : -0.24), y, z + (ly % 2 ? 0.06 : -0.04), (ly ? 0.05 : -0.03));
        }
      }
    }
  }
  // أكياس رمل مرصوصة في آخر الصندوق
  for (let i = 0; i < 3; i++) for (let k = 0; k < 2; k++) {
    add(new THREE.BoxGeometry(0.52, 0.20, 0.78), mSack,
        (k ? 0.30 : -0.30), deckY + 0.10 + i * 0.21, zNose - 0.85, (i % 2 ? 0.12 : -0.08));
  }
  // برميلان
  add(new THREE.CylinderGeometry(0.29, 0.29, 0.88, 16), mBarrel, -0.55, deckY + 0.44, zTail + 0.55);
  add(new THREE.CylinderGeometry(0.29, 0.29, 0.88, 16), mBarrel, 0.10, deckY + 0.44, zTail + 0.42);
  return g;
}

/** إظهار/إخفاء بضاعة المقطورة */
export function setTrailerCargo(veh, on = true) {
  if (!veh || !veh.trailerCargo) return null;
  veh.trailerCargo.visible = !!on;
  return veh.trailerCargo;
}

/** يربط مقطورة برأس تريلا: الارتكاز فوق المحور الخلفي مباشرة */
export function attachTrailer(veh, opts = {}) {
  if (!veh || !veh.group) return null;
  const t = buildTrailer(opts);
  const bsz = veh.box3 ? veh.box3.getSize(new THREE.Vector3()) : (veh._size || new THREE.Vector3(2, 2, 6));
  let zRear = -bsz.z * 0.30;
  const rear = (veh.wheels || []).filter(w => /_rl$|_rr$|rear/i.test(w.name || ''));
  if (rear.length) {
    const node = rear[0].node || rear[0].object || rear[0].mesh;
    if (node) { const p = new THREE.Vector3(); node.getWorldPosition(p); veh.group.worldToLocal(p); zRear = p.z; }
    zRear = p.z;
  }
  t.position.set(0, 0, zRear + 0.42);
  veh.group.add(t);
  veh.trailer = t;
  veh.trailerWheels = t.userData.wheels;
  const cargo = buildTrailerCargo({ width: (t.userData.size ? t.userData.size.x : 2.55), length: (opts.length || 13.6) });
  t.add(cargo);
  veh.trailerCargo = cargo;
  const az = t.userData.axleZ || [];
  veh._trailerArm = az.length ? Math.abs((az[0] + az[az.length - 1]) / 2) : 8.6;
  veh._art = 0;
  return t;
}
/* ==========================================================================
   تكتك يمني — مبني بالكود: عجلة أمامية واحدة + عجلتين خلفيتين، تندة قماش
   المقاس: ٢٫٧ × ١٫٤ × ٢٫١ م (مع التندة)
   ========================================================================== */
export function buildTukTuk(opts = {}) {
  const bodyCol = opts.color != null ? opts.color : 0x1f5c3a;
  const g = new THREE.Group(); g.name = 'TukTuk';

  const mBody  = new THREE.MeshStandardMaterial({ color: bodyCol, metalness: 0.18, roughness: 0.60 });
  const mDark  = new THREE.MeshStandardMaterial({ color: 0x15181b, metalness: 0.55, roughness: 0.45 });
  const mChrome= new THREE.MeshStandardMaterial({ color: 0x9aa1a7, metalness: 0.90, roughness: 0.32 });
  const mTyre  = new THREE.MeshStandardMaterial({ color: 0x0c0d0e, roughness: 0.95, metalness: 0.02 });
  const mSeat  = new THREE.MeshStandardMaterial({ color: 0x33231a, roughness: 0.74, metalness: 0.02 });
  const mSeam  = new THREE.MeshStandardMaterial({ color: 0x3a2414, roughness: 0.7, metalness: 0.02 });
  const mCloth = new THREE.MeshStandardMaterial({ color: 0x24262a, roughness: 1.0, metalness: 0.0, side: THREE.DoubleSide });
  const mLamp  = new THREE.MeshStandardMaterial({ color: 0xf2ead2, roughness: 0.16, metalness: 0.1, emissive: 0x554b33, emissiveIntensity: 0.4 });
  const mPlate = new THREE.MeshStandardMaterial({ color: 0xf0d64a, roughness: 0.5, metalness: 0.2 });
  const mRed   = new THREE.MeshStandardMaterial({ color: 0x8e1f1a, roughness: 0.30, metalness: 0.1, emissive: 0x2a0705 });
  const mGlass = new THREE.MeshStandardMaterial({ color: 0xcfe0e6, roughness: 0.06, metalness: 0.0, transparent: true, opacity: 0.28, side: THREE.DoubleSide, depthWrite: false });
  const mRubber= new THREE.MeshStandardMaterial({ color: 0x121314, roughness: 0.95, metalness: 0.0 });
  const mAmber = new THREE.MeshStandardMaterial({ color: 0xc87514, roughness: 0.28, metalness: 0.1, emissive: 0x3a1c02 });

  // لوح بحدود مدوّرة (بدل الصندوق الحاد)
  const rrect = (w, h, d, r = 0.05, cs = 3) => {
    const sh = new THREE.Shape(); const x = -w/2, y = -h/2;
    sh.moveTo(x+r, y); sh.lineTo(x+w-r, y); sh.quadraticCurveTo(x+w, y, x+w, y+r);
    sh.lineTo(x+w, y+h-r); sh.quadraticCurveTo(x+w, y+h, x+w-r, y+h);
    sh.lineTo(x+r, y+h); sh.quadraticCurveTo(x, y+h, x, y+h-r);
    sh.lineTo(x, y+r); sh.quadraticCurveTo(x, y, x+r, y);
    const geo = new THREE.ExtrudeGeometry(sh, { depth: d, bevelEnabled: true, bevelThickness: 0.012,
      bevelSize: 0.012, bevelSegments: 1, curveSegments: cs });
    geo.translate(0, 0, -d/2);
    return geo;
  };
  const add = (geo, mat, x, y, z, rot) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z);
    if (rot) m.rotation.set(rot[0]||0, rot[1]||0, rot[2]||0); m.castShadow = true; m.receiveShadow = true; g.add(m); return m; };
  const panel = (w,h,d,mat,x,y,z,r=0.05,rot) => add(rrect(w,h,d,r), mat, x,y,z, rot);

  // الشاسيه
  panel(1.16, 0.10, 1.90, mDark, 0, 0.42, -0.35, 0.04);
  for (const sx of [-1,1]) panel(0.09, 0.13, 2.45, mDark, sx*0.36, 0.36, -0.05, 0.03);

  // المقدمة الانسيابية: ثلاث طبقات مدوّرة
  panel(0.74, 0.40, 0.60, mBody, 0, 0.64, 0.88, 0.10);
  panel(0.66, 0.30, 0.40, mBody, 0, 0.94, 0.80, 0.12);
  panel(0.60, 0.24, 0.30, mBody, 0, 0.52, 1.12, 0.10);
  // رفرف أمامي مقوّس حقيقي
  {
    const f = new THREE.Mesh(new THREE.TorusGeometry(0.33, 0.085, 10, 20, Math.PI * 1.15), mBody);
    f.position.set(0, 0.31, 1.10); f.rotation.y = Math.PI/2; f.rotation.z = -Math.PI * 0.08;
    f.castShadow = true; g.add(f);
    const f2 = new THREE.Mesh(new THREE.CylinderGeometry(0.335, 0.335, 0.11, 16, 1, true, 0, Math.PI * 1.15), mDark);
    f2.position.set(0, 0.31, 1.10); f2.rotation.y = Math.PI/2; f2.rotation.z = Math.PI/2 - Math.PI*0.08; g.add(f2);
  }
  // مصدّ أمامي حقيقي: أنبوب منحنٍ
  {
    const b = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.028, 8, 20, Math.PI), mChrome);
    b.position.set(0, 0.40, 1.20); b.rotation.x = Math.PI/2; b.rotation.z = Math.PI;
    b.castShadow = true; g.add(b);
    for (const sx of [-1,1]) add(new THREE.CylinderGeometry(0.024,0.024,0.20,8).rotateX(Math.PI/2), mChrome, sx*0.30, 0.40, 1.08);
  }

  // الجوانب: ألواح مدوّرة + شبك معدني
  for (const sx of [-1,1]) {
    panel(0.055, 0.50, 1.32, mBody, sx*0.585, 0.74, -0.34, 0.08);
    // شبك: قضبان أفقية ورأسية
    for (let i = 0; i < 4; i++)
      add(new THREE.CylinderGeometry(0.010,0.010,1.26,6).rotateX(Math.PI/2), mDark, sx*0.60, 0.62 + i*0.15, -0.34);
    for (let i = 0; i < 7; i++)
      add(new THREE.CylinderGeometry(0.009,0.009,0.46,6), mDark, sx*0.60, 0.85, -0.94 + i*0.20);
  }
  // غطاء خلفي يخفي المحور
  panel(1.18, 0.46, 0.30, mBody, 0, 0.56, -1.02, 0.08);
  panel(1.20, 0.34, 0.06, mBody, 0, 1.02, -1.12, 0.06);

  // المقاعد: سائق + كنبة بحشوة وخط خياطة
  panel(0.44, 0.10, 0.38, mSeat, 0, 0.71, 0.12, 0.05);
  panel(0.44, 0.32, 0.09, mSeat, 0, 0.87, -0.06, 0.05);
  panel(1.08, 0.13, 0.44, mSeat, 0, 0.72, -0.60, 0.06);
  panel(1.08, 0.44, 0.10, mSeat, 0, 0.95, -0.82, 0.06);
  for (const yy of [0.86, 1.02]) panel(1.02, 0.014, 0.012, mSeam, 0, yy, -0.765, 0.006);
  for (const zz of [-0.46, -0.74]) panel(1.02, 0.012, 0.012, mSeam, 0, 0.785, zz, 0.006);

  // قضبان جانبية + تندة
  for (const sx of [-1,1]) for (const zz of [0.32, -0.34, -0.96])
    add(new THREE.CylinderGeometry(0.019,0.019,0.46,8), mDark, sx*0.60, 1.20, zz);
  for (const sx of [-1,1]) add(new THREE.CylinderGeometry(0.017,0.017,1.34,8).rotateX(Math.PI/2), mDark, sx*0.60, 1.42, -0.34);
  {
    const w = 1.26, d = 1.72, y = 1.82, zc = -0.30;
    // تندة قماشية رقيقة مشدودة على ٤ أعمدة — بلا أهداب
    panel(w, d, 0.030, mCloth, 0, y, zc, 0.05, [Math.PI/2, 0, 0]);
    // حافة مشدودة حول التندة
    for (const sx of [-1,1]) add(new THREE.BoxGeometry(0.030,0.045,d), mDark, sx*(w/2-0.01), y-0.02, zc);
    for (const zz of [zc+d/2-0.01, zc-d/2+0.01]) add(new THREE.BoxGeometry(w,0.045,0.030), mDark, 0, y-0.02, zz);
    // أعمدة رفيعة
    for (const sx of [-1,1]) for (const zz of [zc+d/2-0.06, zc-d/2+0.06])
      add(new THREE.CylinderGeometry(0.017,0.017,0.42,8), mDark, sx*(w/2-0.04), y-0.24, zz);
  }

  // العجلات
  const wheel = (r, w2, x, y, z) => {
    const grp = new THREE.Group(); grp.position.set(x, y, z);
    const t = new THREE.Mesh(new THREE.CylinderGeometry(r, r, w2, 24).rotateZ(Math.PI/2), mTyre); t.castShadow = true; grp.add(t);
    // نقشة الإطار: أكتاف بارزة حول المحيط
    for (let i = 0; i < 18; i++) {
      const a = i * Math.PI * 2 / 18;
      const blk = new THREE.Mesh(new THREE.BoxGeometry(w2*0.98, 0.030, r*0.16), mTyre);
      blk.position.set(0, Math.cos(a)*(r-0.008), Math.sin(a)*(r-0.008));
      blk.rotation.x = -a; grp.add(blk);
      const side = new THREE.Mesh(new THREE.BoxGeometry(w2*0.06, 0.022, r*0.13), mTyre);
      side.position.set(w2*0.52, Math.cos(a)*(r-0.030), Math.sin(a)*(r-0.030));
      side.rotation.x = -a; grp.add(side);
    }
    grp.add(new THREE.Mesh(new THREE.CylinderGeometry(r*0.52, r*0.52, w2*1.04, 16).rotateZ(Math.PI/2), mChrome));
    for (let i = 0; i < 6; i++) { const sp = new THREE.Mesh(new THREE.BoxGeometry(w2*0.42, r*0.92, 0.012), mChrome);
      sp.rotation.x = i*Math.PI/6; grp.add(sp); }
    g.add(grp); return grp;
  };
  const wf = wheel(0.28, 0.10, 0, 0.30, 1.10);
  for (const sx of [-1,1]) add(new THREE.CylinderGeometry(0.019,0.019,0.60,8), mChrome, sx*0.072, 0.60, 1.08, [0.20,0,0]);
  panel(0.26, 0.05, 0.05, mChrome, 0, 0.90, 1.00, 0.02);
  add(new THREE.CylinderGeometry(0.015,0.015,0.50,8).rotateZ(Math.PI/2), mChrome, 0, 0.98, 0.95);
  for (const sx of [-1,1]) add(new THREE.CylinderGeometry(0.021,0.021,0.12,8).rotateZ(Math.PI/2), mDark, sx*0.25, 0.98, 0.95);
  add(new THREE.CylinderGeometry(0.082,0.082,0.06,16).rotateX(Math.PI/2), mLamp, 0, 0.98, 1.09);
  add(new THREE.CylinderGeometry(0.093,0.093,0.03,16).rotateX(Math.PI/2), mChrome, 0, 0.98, 1.06);
  // مرايا جانبية على ذراعين
  for (const sx of [-1,1]) {
    add(new THREE.CylinderGeometry(0.009,0.009,0.30,6), mDark, sx*0.44, 1.14, 0.72, [0,0,sx*0.55]);
    panel(0.11, 0.08, 0.02, mChrome, sx*0.56, 1.24, 0.72, 0.02);
  }
  const wrl = wheel(0.29, 0.12, -0.62, 0.31, -0.86);
  const wrr = wheel(0.29, 0.12,  0.62, 0.31, -0.86);
  add(new THREE.CylinderGeometry(0.045,0.045,1.18,10).rotateZ(Math.PI/2), mDark, 0, 0.31, -0.86);
  for (const sx of [-1,1]) {
    const f = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.07, 8, 16, Math.PI), mBody);
    f.position.set(sx*0.60, 0.33, -0.86); f.rotation.y = Math.PI/2; g.add(f);
  }

  // اللوحة والمصدّ الخلفي
  panel(0.44, 0.16, 0.02, mPlate, 0, 0.62, -1.14, 0.02);
  panel(1.08, 0.09, 0.07, mChrome, 0, 0.34, -1.12, 0.03);
  for (const sx of [-1,1]) add(new THREE.CylinderGeometry(0.044,0.044,0.07,12).rotateX(Math.PI/2), mRed, sx*0.43, 0.50, -1.13);

  // ===== تفاصيل واقعية =====
  // زجاج أمامي حقيقي بإطار مطاطي
  {
    const wg = new THREE.Mesh(new THREE.PlaneGeometry(0.86, 0.52), mGlass);
    wg.position.set(0, 1.22, 0.80); wg.rotation.x = -0.18; g.add(wg);
    for (const sx of [-1,1]) add(new THREE.CylinderGeometry(0.016,0.016,0.55,8), mRubber, sx*0.44, 1.22, 0.80, [0.18,0,0]);
    add(new THREE.CylinderGeometry(0.016,0.016,0.90,8).rotateZ(Math.PI/2), mRubber, 0, 1.47, 0.755);
    add(new THREE.CylinderGeometry(0.016,0.016,0.90,8).rotateZ(Math.PI/2), mRubber, 0, 0.97, 0.85);
    // مسّاحتان
    for (const sx of [-1,1]) {
      const wpn = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.012, 0.016), mRubber);
      wpn.position.set(sx*0.16, 1.06, 0.855); wpn.rotation.z = sx*0.16; wpn.rotation.x = -0.18; g.add(wpn);
    }
  }
  // إشارات برتقالية أمامية
  for (const sx of [-1,1]) add(new THREE.BoxGeometry(0.10,0.06,0.05), mAmber, sx*0.27, 0.78, 1.09, [0,0,sx*0.2]);
  // مقبض باب على الجانب
  for (const sx of [-1,1]) add(new THREE.BoxGeometry(0.10,0.028,0.035), mChrome, sx*0.612, 0.92, -0.10);
  // عادم صغير أسفل الخلف
  add(new THREE.CylinderGeometry(0.028,0.032,0.42,10).rotateX(Math.PI/2), mDark, 0.30, 0.22, -1.05);
  add(new THREE.CylinderGeometry(0.034,0.034,0.05,10).rotateX(Math.PI/2), mChrome, 0.30, 0.22, -1.26);
  // خطوط لحام/فواصل الألواح على الجوانب
  for (const sx of [-1,1]) for (const zz of [-0.70, 0.10]) add(new THREE.BoxGeometry(0.008,0.44,0.010), mDark, sx*0.612, 0.74, zz);

  g.userData = { wheels: [wf, wrl, wrr], size: new THREE.Vector3(1.4, 2.1, 2.72),
    seat: new THREE.Vector3(0, 0.78, 0.12), bar: new THREE.Vector3(0, 0.98, 0.95) };
  return g;
}


/* ==========================================================================
   ١٢) واجهة المرآب — اختيار مجاني بالكامل: بلا أسعار، بلا أقفال، بلا فلوس
   كل مركبات هذه الوحدة ملك اللاعب وحده؛ لا NPC يملكها ولا يسوقها.
   ========================================================================== */

export const GARAGE_CATEGORIES = [
  { id: 'all',    label: 'الكل' },
  { id: 'bike',   label: 'دراجات' },
  { id: 'car',    label: 'سيارات' },
  { id: 'lux',    label: 'فخمة' },
  { id: 'taxi',   label: 'تكاسي' },
  { id: 'police', label: 'شرطة' },
  { id: 'truck',  label: 'شاحنات' },
  { id: 'tuktuk', label: 'تكتك' }
];

/** تصنيف المركبة في المرآب. */
export function garageCategoryOf(def) {
  const id = def.id || '';
  const model = def.model || '';
  if (id.startsWith('lux-')) return 'lux';
  if (def.kit === 'police') return 'police';
  if (def.kit === 'taxi') return 'taxi';
  if (model.startsWith('truck-')) return 'truck';
  if (model === 'tuktuk') return 'tuktuk';
  if (/bike|scooter/i.test(model)) return 'bike';
  return 'car';
}

/** قائمة المرآب مجمّعة — كل عنصر بلا سعر. */
export function garageVehicles() {
  return VEHICLE_DEFS.map(d => ({
    id: d.id, name: d.name, model: d.model, cat: garageCategoryOf(d),
    maxSpeed: d.maxSpeed || 0, seats: d.seats || 2, color: d.color || 0xcccccc,
    playerOnly: true
  }));
}

const GARAGE_CSS = `
.sg-wrap{position:fixed;inset:0;z-index:9998;display:flex;flex-direction:column;
  font-family:system-ui,-apple-system,"Segoe UI",Tahoma,sans-serif;direction:rtl;
  background:rgba(10,13,17,.82);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);
  color:#eef1f4;opacity:0;transition:opacity .18s ease}
.sg-wrap.sg-in{opacity:1}
.sg-head{display:flex;align-items:center;gap:12px;padding:14px 16px 10px}
.sg-title{font-size:19px;font-weight:800;letter-spacing:.2px}
.sg-count{font-size:12px;color:#9fb0bf;font-weight:600}
.sg-x{margin-inline-start:auto;width:38px;height:38px;border-radius:12px;border:1px solid rgba(255,255,255,.14);
  background:rgba(255,255,255,.06);color:#eef1f4;font-size:19px;line-height:1;cursor:pointer}
.sg-x:active{transform:scale(.94)}
.sg-search{margin:0 16px 8px;display:flex}
.sg-search input{flex:1;background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.12);
  border-radius:12px;padding:10px 12px;color:#eef1f4;font:inherit;font-size:14px;outline:none}
.sg-tabs{display:flex;gap:8px;overflow-x:auto;padding:2px 16px 12px;scrollbar-width:none}
.sg-tabs::-webkit-scrollbar{display:none}
.sg-tab{flex:0 0 auto;padding:8px 14px;border-radius:999px;border:1px solid rgba(255,255,255,.13);
  background:rgba(255,255,255,.05);color:#cfd9e2;font:inherit;font-size:13px;font-weight:700;cursor:pointer;white-space:nowrap}
.sg-tab.on{background:#d8a01f;border-color:#d8a01f;color:#1a1405}
.sg-grid{flex:1;overflow-y:auto;display:grid;gap:10px;padding:0 16px 176px;
  grid-template-columns:repeat(auto-fill,minmax(148px,1fr));align-content:start}
.sg-card{position:relative;text-align:right;border-radius:16px;padding:12px 12px 10px;cursor:pointer;
  border:1px solid rgba(255,255,255,.10);background:linear-gradient(180deg,rgba(255,255,255,.08),rgba(255,255,255,.03));
  color:#eef1f4;font:inherit;transition:transform .12s ease,border-color .12s ease}
.sg-card:active{transform:scale(.97)}
.sg-card.on{border-color:#d8a01f;box-shadow:0 0 0 1px #d8a01f inset,0 6px 20px rgba(0,0,0,.35)}
.sg-sw{width:100%;height:44px;border-radius:11px;margin-bottom:9px;
  background-image:linear-gradient(135deg,rgba(255,255,255,.35),rgba(255,255,255,0) 55%)}
.sg-nm{font-size:13.5px;font-weight:800;line-height:1.25;min-height:34px}
.sg-chips{display:flex;gap:6px;margin-top:7px;flex-wrap:wrap}
.sg-chip{font-size:11px;font-weight:700;color:#b9c7d3;background:rgba(255,255,255,.07);
  border-radius:8px;padding:3px 7px}
.sg-cur{position:absolute;top:8px;left:8px;font-size:10px;font-weight:800;color:#1a1405;
  background:#d8a01f;border-radius:7px;padding:3px 6px}
.sg-foot{position:absolute;inset-inline:0;bottom:0;padding:12px 16px 16px;
  background:#0b0e12;border-top:1px solid rgba(255,255,255,.09);box-shadow:0 -14px 26px rgba(0,0,0,.45);
  display:flex;flex-direction:column;gap:10px}
.sg-det{display:flex;align-items:center;gap:10px}
.sg-det-nm{font-size:15px;font-weight:800}
.sg-det-sp{font-size:11.5px;color:#9fb0bf;font-weight:600;margin-top:2px}
.sg-paints{display:flex;gap:7px;overflow-x:auto;padding-bottom:2px;scrollbar-width:none}
.sg-paints::-webkit-scrollbar{display:none}
.sg-paint{flex:0 0 auto;width:30px;height:30px;border-radius:9px;cursor:pointer;
  border:2px solid rgba(255,255,255,.22)}
.sg-paint.on{border-color:#fff;box-shadow:0 0 0 2px #d8a01f}
.sg-go{width:100%;padding:14px;border-radius:14px;border:0;cursor:pointer;
  background:#d8a01f;color:#1a1405;font:inherit;font-size:16px;font-weight:900;letter-spacing:.2px}
.sg-go:active{transform:scale(.985)}
.sg-empty{grid-column:1/-1;text-align:center;color:#9fb0bf;font-size:13px;padding:40px 0}
`;

function sgEsc(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function sgHex(n) { return '#' + (n >>> 0).toString(16).padStart(6, '0').slice(-6); }

/**
 * واجهة المرآب: تفتح، تشوف المركبات، تختار، تركب — بلا أسعار ولا أقفال.
 * @param {object} opts
 *   currentId   المركبة الحالية (تُعلَّم بشارة)
 *   onSelect    (id, {paint}) => void   تُنادى عند «اركب»
 *   onClose     () => void
 *   mount       عنصر الأب (افتراضي document.body)
 */
export function openGarage(opts = {}) {
  if (typeof document === 'undefined') return null;
  const mount = opts.mount || document.body;
  const items = garageVehicles();
  let cat = opts.category || 'all';
  let q = '';
  let sel = (opts.currentId && items.some(v => v.id === opts.currentId)) ? opts.currentId : items[0].id;
  let paint = null;

  if (!document.getElementById('sg-style')) {
    const st = document.createElement('style');
    st.id = 'sg-style'; st.textContent = GARAGE_CSS;
    document.head.appendChild(st);
  }

  const wrap = document.createElement('div');
  wrap.className = 'sg-wrap';
  wrap.setAttribute('dir', 'rtl');
  wrap.innerHTML =
    '<div class="sg-head">' +
      '<div><div class="sg-title">المرآب</div>' +
      '<div class="sg-count">' + items.length + ' مركبة — كلها لك، مجاناً</div></div>' +
      '<button class="sg-x" aria-label="إغلاق">×</button>' +
    '</div>' +
    '<div class="sg-search"><input type="search" placeholder="ابحث باسم المركبة…"></div>' +
    '<div class="sg-tabs"></div>' +
    '<div class="sg-grid"></div>' +
    '<div class="sg-foot">' +
      '<div class="sg-det"><div><div class="sg-det-nm"></div><div class="sg-det-sp"></div></div></div>' +
      '<div class="sg-paints"></div>' +
      '<button class="sg-go">اركب</button>' +
    '</div>';
  mount.appendChild(wrap);

  const elTabs = wrap.querySelector('.sg-tabs');
  const elGrid = wrap.querySelector('.sg-grid');
  const elNm = wrap.querySelector('.sg-det-nm');
  const elSp = wrap.querySelector('.sg-det-sp');
  const elPaints = wrap.querySelector('.sg-paints');
  const elSearch = wrap.querySelector('input[type=search]');

  for (const c of GARAGE_CATEGORIES) {
    const b = document.createElement('button');
    b.className = 'sg-tab' + (c.id === cat ? ' on' : '');
    b.textContent = c.label;
    b.dataset.cat = c.id;
    b.onclick = () => {
      cat = c.id;
      elTabs.querySelectorAll('.sg-tab').forEach(t => t.classList.toggle('on', t.dataset.cat === cat));
      drawGrid();
    };
    elTabs.appendChild(b);
  }

  function visible() {
    return items.filter(v =>
      (cat === 'all' || v.cat === cat) &&
      (!q || v.name.indexOf(q) !== -1 || v.id.indexOf(q) !== -1));
  }

  function drawGrid() {
    const rows = visible();
    elGrid.innerHTML = '';
    if (!rows.length) {
      elGrid.innerHTML = '<div class="sg-empty">ما في مركبة بهذا الاسم</div>';
      return;
    }
    const frag = document.createDocumentFragment();
    for (const v of rows) {
      const b = document.createElement('button');
      b.className = 'sg-card' + (v.id === sel ? ' on' : '');
      b.dataset.id = v.id;
      b.innerHTML =
        (v.id === opts.currentId ? '<span class="sg-cur">الحالية</span>' : '') +
        '<div class="sg-sw" style="background-color:' + sgHex(v.color) + '"></div>' +
        '<div class="sg-nm">' + sgEsc(v.name) + '</div>' +
        '<div class="sg-chips"><span class="sg-chip">' + v.maxSpeed + ' كم/س</span>' +
        '<span class="sg-chip">' + v.seats + ' مقاعد</span></div>';
      b.onclick = () => {
        sel = v.id; paint = null;
        elGrid.querySelectorAll('.sg-card').forEach(c => c.classList.toggle('on', c.dataset.id === sel));
        drawDetail();
      };
      frag.appendChild(b);
    }
    elGrid.appendChild(frag);
  }

  function drawDetail() {
    const v = items.find(x => x.id === sel) || items[0];
    elNm.textContent = v.name;
    elSp.textContent = v.maxSpeed + ' كم/س · ' + v.seats + ' مقاعد';
    elPaints.innerHTML = '';
    const cur = paint || sgHex(v.color);
    for (const p of PAINT_PRESETS) {
      const d = document.createElement('div');
      d.className = 'sg-paint' + (p.toLowerCase() === String(cur).toLowerCase() ? ' on' : '');
      d.style.background = p;
      d.title = p;
      d.onclick = () => { paint = p; drawDetail(); };
      elPaints.appendChild(d);
    }
  }

  elSearch.addEventListener('input', () => { q = elSearch.value.trim(); drawGrid(); });
  wrap.querySelector('.sg-x').onclick = () => close();
  wrap.querySelector('.sg-go').onclick = () => {
    const v = items.find(x => x.id === sel);
    if (!v) return;
    if (typeof opts.onSelect === 'function') opts.onSelect(v.id, { paint: paint || null, name: v.name });
  };

  function close() {
    wrap.classList.remove('sg-in');
    setTimeout(() => { if (wrap.parentNode) wrap.parentNode.removeChild(wrap); }, 180);
    if (typeof opts.onClose === 'function') opts.onClose();
  }

  drawGrid();
  drawDetail();
  requestAnimationFrame(() => wrap.classList.add('sg-in'));

  return { element: wrap, close, select(id) { sel = id; drawGrid(); drawDetail(); } };
}


/* ==========================================================================
   ١٣) تبديل الـLOD — يبدأ بالمجسم الخفيف، والكامل عند الاقتراب
   ========================================================================== */

export const LOD_NEAR = 35;     // متر: أقرب من هذا نطلب المجسم الكامل

export function isLODVehicle(veh) { return !!(veh && veh._isLOD); }

export function shouldUpgradeLOD(veh, cameraPos, near = LOD_NEAR) {
  if (!veh || !veh._isLOD || veh._upgrading || !cameraPos) return false;
  return veh.group.position.distanceTo(cameraPos) <= near;
}

/** ينزّل المجسم الكامل ويبدّله مكان الخفيف في نفس الموضع. يعيد المركبة الكاملة. */
export async function upgradeVehicle(veh, opts = {}) {
  if (!veh || !veh._isLOD || veh._upgrading) return veh;
  veh._upgrading = true;
  let full;
  try {
    full = await createVehicle(veh.id, Object.assign({}, opts, { lod: false }));
    await full.ready;
  } catch (e) {
    veh._upgrading = false;
    return veh;
  }
  full.group.position.copy(veh.group.position);
  full.group.quaternion.copy(veh.group.quaternion);
  full.group.scale.copy(veh.group.scale);
  full.group.visible = veh.group.visible;
  if (typeof veh.color === 'number' && typeof full.setColor === 'function') full.setColor(veh.color);
  const parent = veh.group.parent;
  if (parent) { parent.add(full.group); parent.remove(veh.group); }
  veh.dispose();
  full._isLOD = false;
  full._upgraded = true;
  return full;
}

/** نداء واحد من حلقة اللعب: يفحص المسافة ويبدأ التبديل عند الاقتراب. */
export function updateLODStream(veh, cameraPos, opts = {}) {
  if (!shouldUpgradeLOD(veh, cameraPos, opts.near || LOD_NEAR)) return null;
  const p = upgradeVehicle(veh, opts.vehicleOpts || {});
  if (typeof opts.onSwap === 'function') p.then(f => opts.onSwap(f));
  return p;
}

/**
 * تحميل مرور المدينة **مؤجّل**: ما ينزل شي عند فتح اللعبة.
 * ينفّذ بعد ما المشهد يجهز + ٣ ثواني، أو في وقت الخمول، أو عند أول ظهور لمركبة NPC.
 */
export function scheduleTrafficLoad(opts = {}) {
  if (scheduleTrafficLoad._done) return scheduleTrafficLoad._p;
  const delay = opts.delay != null ? opts.delay : 3000;
  const run = () => {
    if (scheduleTrafficLoad._done) return;
    scheduleTrafficLoad._done = true;
    scheduleTrafficLoad._p = preloadTraffic();
  };
  if (opts.whenReady && typeof opts.whenReady.then === 'function') {
    opts.whenReady.then(() => setTimeout(run, delay));
  } else if (typeof requestIdleCallback === 'function') {
    setTimeout(() => requestIdleCallback(run, { timeout: 6000 }), delay);
  } else {
    setTimeout(run, delay);
  }
  return scheduleTrafficLoad._p;
}

/** نداء من حلقة اللعب عند أول مركبة NPC تبان — يسبق المؤقّت. */
export function ensureTrafficNow() {
  if (scheduleTrafficLoad._done) return scheduleTrafficLoad._p;
  scheduleTrafficLoad._done = true;
  scheduleTrafficLoad._p = preloadTraffic();
  return scheduleTrafficLoad._p;
}
