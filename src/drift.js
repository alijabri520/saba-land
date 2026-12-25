/* SABA LAND - drift system (التفحيط)
   Tyre smoke, skid marks that stay on the asphalt, drift scoring, drift spots with a
   watching crowd, and three challenge types. One draw call each for smoke, marks and crowd.
*/
import * as THREE from '../lib/three.module.js';
import { mergeGeometries } from '../lib/utils/BufferGeometryUtils.js';

const MAX_SMOKE = 220;
const MAX_MARKS = 640;
const MARK_LIFE = 42;          // seconds a skid mark stays before it has faded into the asphalt
const ROAD_GREY = new THREE.Color(0x5a5a5d);
const MARK_DARK = new THREE.Color(0x14141a);

function softDisc(size = 64) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(size / 2, size / 2, 1, size / 2, size / 2, size / 2);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.45, 'rgba(255,255,255,0.55)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd; g.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function markTexture() {
  const c = document.createElement('canvas');
  c.width = 32; c.height = 64;
  const g = c.getContext('2d');
  g.clearRect(0, 0, 32, 64);
  const grd = g.createLinearGradient(0, 0, 32, 0);
  grd.addColorStop(0, 'rgba(255,255,255,0)');
  grd.addColorStop(0.5, 'rgba(255,255,255,1)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd; g.fillRect(0, 0, 32, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const SHIRTS = [0xd9d3c5, 0x3f5a78, 0x8a3b32, 0x4c6b3f, 0x6b5540, 0x2f3138, 0xb08b4a, 0x7b4a6a];

function makeCrowdGeometry(rnd) {
  const parts = [];
  const n = 7;
  for (let i = 0; i < n; i++) {
    const ang = (i / n) * Math.PI * 2 + rnd() * 0.5;
    const rad = 8.5 + rnd() * 5;
    const x = Math.cos(ang) * rad, z = Math.sin(ang) * rad;
    const yaw = Math.atan2(-x, -z);
    const col = new THREE.Color(SHIRTS[Math.floor(rnd() * SHIRTS.length)]);
    const legCol = new THREE.Color(0x2a2b30);
    const skin = new THREE.Color(0x8d6448);
    const add = (geo, px, py, pz, c) => {
      const g2 = geo.clone();
      g2.rotateY(yaw);
      g2.translate(x + px, py, z + pz);
      const n2 = g2.attributes.position.count;
      const ca = new Float32Array(n2 * 3);
      for (let k = 0; k < n2; k++) { ca[k * 3] = c.r; ca[k * 3 + 1] = c.g; ca[k * 3 + 2] = c.b; }
      g2.setAttribute('color', new THREE.BufferAttribute(ca, 3));
      if (!g2.attributes.uv) g2.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n2 * 2), 2));
      parts.push(g2);
    };
    add(new THREE.BoxGeometry(0.34, 0.78, 0.24), 0, 0.39, 0, legCol);
    add(new THREE.BoxGeometry(0.44, 0.62, 0.28), 0, 1.09, 0, col);
    add(new THREE.SphereGeometry(0.125, 8, 6), 0, 1.52, 0, skin);
    add(new THREE.BoxGeometry(0.10, 0.42, 0.10), -0.27, 1.12, 0, skin);
    add(new THREE.BoxGeometry(0.10, 0.42, 0.10), 0.27, 1.12, 0, skin);
  }
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return merged;
}

function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ------------------------------------------------------------------ */

export function createDriftFX(scene, opt = {}) {
  const cheer = opt.cheer || null;
  const onReward = opt.onReward || null;
  const parentEl = opt.hudEl || document.getElementById('hud') || document.body;

  /* ---------- smoke ---------- */
  const smokeTex = softDisc();
  const smokePos = new Float32Array(MAX_SMOKE * 3);
  const smokeSize = new Float32Array(MAX_SMOKE);
  const smokeAlpha = new Float32Array(MAX_SMOKE);
  const smokeVel = new Float32Array(MAX_SMOKE * 3);
  const smokeLife = new Float32Array(MAX_SMOKE);
  const smokeMax = new Float32Array(MAX_SMOKE);
  const smokeGeo = new THREE.BufferGeometry();
  smokeGeo.setAttribute('position', new THREE.BufferAttribute(smokePos, 3));
  smokeGeo.setAttribute('aSize', new THREE.BufferAttribute(smokeSize, 1));
  smokeGeo.setAttribute('aAlpha', new THREE.BufferAttribute(smokeAlpha, 1));
  const smokeMat = new THREE.ShaderMaterial({
    uniforms: { uTex: { value: smokeTex }, uTint: { value: new THREE.Color(0xd8d4c9) } },
    vertexShader: `
      attribute float aSize; attribute float aAlpha; varying float vA;
      void main(){ vA = aAlpha; vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = aSize * (260.0 / max(1.0, -mv.z)); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `
      uniform sampler2D uTex; uniform vec3 uTint; varying float vA;
      void main(){ vec4 t = texture2D(uTex, gl_PointCoord);
        if (t.a * vA < 0.01) discard;
        gl_FragColor = vec4(uTint, t.a * vA); }`,
    transparent: true, depthWrite: false, depthTest: true,
  });
  const smoke = new THREE.Points(smokeGeo, smokeMat);
  smoke.frustumCulled = false;
  smoke.renderOrder = 4;
  scene.add(smoke);
  let smokeHead = 0;

  /* ---------- skid marks ---------- */
  const markGeo = new THREE.PlaneGeometry(1, 1);
  markGeo.rotateX(-Math.PI / 2);
  const markMat = new THREE.MeshBasicMaterial({
    map: markTexture(), transparent: true, opacity: 0.85, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6,
  });
  const marks = new THREE.InstancedMesh(markGeo, markMat, MAX_MARKS);
  marks.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  marks.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_MARKS * 3).fill(1), 3);
  marks.instanceColor.setUsage(THREE.DynamicDrawUsage);
  marks.frustumCulled = false;
  marks.renderOrder = 2;
  scene.add(marks);
  const markAge = new Float32Array(MAX_MARKS).fill(1e9);
  const dummy = new THREE.Object3D();
  const hidden = new THREE.Matrix4().makeScale(0, 0, 0);
  for (let i = 0; i < MAX_MARKS; i++) { marks.setMatrixAt(i, hidden); marks.setColorAt(i, ROAD_GREY); }
  marks.instanceMatrix.needsUpdate = true;
  marks.instanceColor.needsUpdate = true;
  let markHead = 0;
  const tmpCol = new THREE.Color();

  /* ---------- crowd + flashes per spot ---------- */
  const spots = [];
  const crowdMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const flashGeo = new THREE.BufferGeometry();
  const flashPos = new Float32Array(64 * 3);
  const flashAlpha = new Float32Array(64);
  const flashTimer = new Float32Array(64);
  flashGeo.setAttribute('position', new THREE.BufferAttribute(flashPos, 3));
  flashGeo.setAttribute('aSize', new THREE.BufferAttribute(new Float32Array(64).fill(9), 1));
  flashGeo.setAttribute('aAlpha', new THREE.BufferAttribute(flashAlpha, 1));
  const flashMat = new THREE.ShaderMaterial({
    uniforms: { uTex: { value: smokeTex } },
    vertexShader: `attribute float aSize; attribute float aAlpha; varying float vA;
      void main(){ vA = aAlpha; vec4 mv = modelViewMatrix * vec4(position,1.0);
        gl_PointSize = aSize * (260.0 / max(1.0, -mv.z)); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform sampler2D uTex; varying float vA;
      void main(){ vec4 t = texture2D(uTex, gl_PointCoord); gl_FragColor = vec4(1.0,0.98,0.9, t.a * vA); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const flashes = new THREE.Points(flashGeo, flashMat);
  flashes.frustumCulled = false;
  flashes.renderOrder = 5;
  scene.add(flashes);

  function addSpot(s) {
    const spot = { x: s.x, z: s.z, r: s.r || 26, name: s.name || 'نقطة تفحيط', kind: s.kind || 'time', crowd: null, cheerT: 0 };
    const rnd = mulberry(Math.floor(Math.abs(s.x * 7 + s.z * 13)) + 11);
    const geo = makeCrowdGeometry(rnd);
    const m = new THREE.Mesh(geo, crowdMat);
    m.position.set(s.x, 0, s.z);
    m.castShadow = false; m.receiveShadow = false;
    scene.add(m);
    spot.crowd = m;
    spot.crowdBaseY = 0;
    spots.push(spot);
    return spot;
  }

  /* ---------- HUD ---------- */
  const style = document.createElement('style');
  style.textContent = `
  #driftMeter{position:absolute;left:50%;bottom:118px;transform:translateX(-50%);width:190px;
    background:rgba(12,12,14,.55);border:1px solid rgba(226,190,110,.45);border-radius:10px;
    padding:6px 9px;opacity:0;transition:opacity .18s;font-family:inherit;direction:rtl}
  #driftMeter.on{opacity:1}
  #driftMeter b{display:block;font-size:11px;color:#e2be6e;margin-bottom:4px;letter-spacing:.3px}
  #driftBarWrap{height:6px;background:rgba(255,255,255,.13);border-radius:4px;overflow:hidden}
  #driftBar{height:100%;width:0%;background:linear-gradient(90deg,#e2be6e,#f3e2b6);transition:width .08s}
  #driftScore{font-size:15px;color:#fff;margin-top:4px;font-variant-numeric:tabular-nums}
  #driftCard{position:absolute;left:50%;top:64px;transform:translateX(-50%);min-width:212px;
    background:rgba(10,10,12,.72);border:1px solid rgba(226,190,110,.5);border-radius:12px;
    padding:9px 14px;text-align:center;color:#fff;direction:rtl;display:none;font-family:inherit}
  #driftCard.on{display:block}
  #driftCard .t{font-size:12px;color:#e2be6e;margin-bottom:3px}
  #driftCard .g{font-size:14px;font-weight:700}
  #driftCard .p{font-size:11px;color:#cfcabb;margin-top:3px}
  #driftCard .res{font-size:20px;color:#f3e2b6;margin:2px 0}
  #driftCard .hint{font-size:10px;color:#9d9a90;margin-top:4px}
  #tyreHeat{position:absolute;right:12px;bottom:210px;width:44px;height:5px;background:rgba(255,255,255,.14);
    border-radius:3px;overflow:hidden;opacity:0;transition:opacity .3s}
  #tyreHeat.on{opacity:1}
  #tyreHeatBar{height:100%;width:0%;background:#e2be6e}
  `;
  document.head.appendChild(style);

  const meter = document.createElement('div');
  meter.id = 'driftMeter';
  meter.innerHTML = '<b>تفحيط</b><div id="driftBarWrap"><div id="driftBar"></div></div><div id="driftScore">0</div>';
  parentEl.appendChild(meter);
  const bar = meter.querySelector('#driftBar');
  const scoreEl = meter.querySelector('#driftScore');

  const card = document.createElement('div');
  card.id = 'driftCard';
  card.innerHTML = '<div class="t"></div><div class="g"></div><div class="p"></div><div class="res"></div><div class="hint"></div>';
  parentEl.appendChild(card);

  const heat = document.createElement('div');
  heat.id = 'tyreHeat';
  heat.innerHTML = '<div id="tyreHeatBar"></div>';
  parentEl.appendChild(heat);
  const heatBar = heat.querySelector('#tyreHeatBar');

  /* ---------- state ---------- */
  let score = 0, combo = 0, comboT = 0;
  let challenge = null;
  let resultT = 0;
  let prevX = null, prevZ = null, prevYaw = 0;
  let headingVel = 0;
  let cheerCool = 0;

  function setCard(title, goal, prog, res, hint, on) {
    card.querySelector('.t').textContent = title || '';
    card.querySelector('.g').textContent = goal || '';
    card.querySelector('.p').textContent = prog || '';
    card.querySelector('.res').textContent = res || '';
    card.querySelector('.hint').textContent = hint || '';
    card.classList.toggle('on', !!on);
  }

  function startChallenge(spot) {
    challenge = { spot, kind: spot.kind, t: 0, driftT: 0, circles: 0, inZone: 0, done: false, score: 0 };
    if (spot.kind === 'time') { challenge.goal = 8; }
    else if (spot.kind === 'donut') { challenge.goal = 2.5; }
    else { challenge.goal = 6; }
  }

  function finishChallenge() {
    const c = challenge;
    if (!c) return;
    const sc = Math.round(c.score);
    const stars = sc >= 900 ? 3 : sc >= 500 ? 2 : 1;
    const starsTxt = '★'.repeat(stars) + '☆'.repeat(3 - stars);
    let label = c.kind === 'time' ? 'زمن التفحيط' : c.kind === 'donut' ? 'الدوران (دونات)' : 'الدقة';
    setCard('خلص التحدي — ' + c.spot.name, starsTxt, label, sc + ' نقطة',
      stars >= 2 ? 'ممتاز يا علي! اضغط تفحيط مرة ثانية للتحدي' : 'محاولة حلوة — جرّب مرة ثانية', true);
    resultT = 5.5;
    if (onReward) onReward(stars * 40);
    if (cheer) cheer(1);
    c.spot.cheerT = 3;
    challenge = null;
  }

  function emitSmoke(x, y, z, amount) {
    const i = smokeHead;
    smokeHead = (smokeHead + 1) % MAX_SMOKE;
    smokePos[i * 3] = x + (Math.random() - 0.5) * 0.35;
    smokePos[i * 3 + 1] = y;
    smokePos[i * 3 + 2] = z + (Math.random() - 0.5) * 0.35;
    smokeVel[i * 3] = (Math.random() - 0.5) * 1.5;
    smokeVel[i * 3 + 1] = 0.9 + Math.random() * 1.4;
    smokeVel[i * 3 + 2] = (Math.random() - 0.5) * 1.5;
    smokeLife[i] = 0;
    smokeMax[i] = 1.5 + Math.random() * 1.3;
    smokeSize[i] = 0.9 + amount * 1.9 + Math.random() * 0.6;
    smokeAlpha[i] = 0.0;
  }

  function dropMark(x, z, dirAngle, width, len) {
    const i = markHead;
    markHead = (markHead + 1) % MAX_MARKS;
    dummy.position.set(x, 0.022, z);
    dummy.rotation.set(0, dirAngle, 0);
    dummy.scale.set(width, 1, len);
    dummy.updateMatrix();
    marks.setMatrixAt(i, dummy.matrix);
    markAge[i] = 0;
    marks.setColorAt(i, MARK_DARK);
    marks.instanceMatrix.needsUpdate = true;
    marks.instanceColor.needsUpdate = true;
  }

  /* ---------- update ---------- */
  function update(dt, car) {
    const { x, z, yaw, drift, speed, hand, gas } = car;
    const vx = prevX === null ? 0 : (x - prevX) / Math.max(dt, 1e-3);
    const vz = prevZ === null ? 0 : (z - prevZ) / Math.max(dt, 1e-3);
    const vlen = Math.hypot(vx, vz);
    const velAng = vlen > 0.4 ? Math.atan2(-vx, -vz) : yaw;
    const dYaw = yaw - prevYaw;
    headingVel = dt > 0 ? dYaw / dt : 0;
    prevX = x; prevZ = z; prevYaw = yaw;

    const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    const rx = Math.cos(yaw), rz = -Math.sin(yaw);
    const rearX = x - fx * 1.35, rearZ = z - fz * 1.35;
    const leftX = rearX - rx * 0.78, leftZ = rearZ - rz * 0.78;
    const rightX = rearX + rx * 0.78, rightZ = rearZ + rz * 0.78;

    const drifting = drift > 0.22 && vlen > 3.0;

    /* smoke */
    if (drifting) {
      const n = Math.min(3, 1 + Math.floor(drift * 3));
      for (let k = 0; k < n; k++) {
        emitSmoke(leftX, 0.22, leftZ, drift);
        emitSmoke(rightX, 0.22, rightZ, drift);
      }
    }
    if (hand && vlen > 2) {
      emitSmoke(leftX, 0.18, leftZ, 0.7);
      emitSmoke(rightX, 0.18, rightZ, 0.7);
    }
    for (let i = 0; i < MAX_SMOKE; i++) {
      if (smokeLife[i] >= smokeMax[i]) { smokeAlpha[i] = 0; continue; }
      smokeLife[i] += dt;
      const k = smokeLife[i] / smokeMax[i];
      smokePos[i * 3] += smokeVel[i * 3] * dt;
      smokePos[i * 3 + 1] += smokeVel[i * 3 + 1] * dt;
      smokePos[i * 3 + 2] += smokeVel[i * 3 + 2] * dt;
      smokeVel[i * 3] *= 0.96; smokeVel[i * 3 + 2] *= 0.96;
      smokeVel[i * 3 + 1] *= 0.985;
      smokeSize[i] += dt * 2.6;
      smokeAlpha[i] = k < 0.18 ? (k / 0.18) * 0.55 : 0.55 * (1 - (k - 0.18) / 0.82);
    }
    smokeGeo.attributes.position.needsUpdate = true;
    smokeGeo.attributes.aSize.needsUpdate = true;
    smokeGeo.attributes.aAlpha.needsUpdate = true;

    /* skid marks */
    if (drifting) {
      const w = 0.20 + drift * 0.12;
      const l = Math.max(0.5, vlen * dt * 1.25);
      dropMark(leftX, leftZ, velAng, w, l);
      dropMark(rightX, rightZ, velAng, w, l);
    }
    let markDirty = false;
    for (let i = 0; i < MAX_MARKS; i++) {
      if (markAge[i] > MARK_LIFE) continue;
      markAge[i] += dt;
      const k = Math.min(1, markAge[i] / MARK_LIFE);
      tmpCol.copy(MARK_DARK).lerp(ROAD_GREY, k * k);
      marks.setColorAt(i, tmpCol);
      if (k >= 1) marks.setMatrixAt(i, hidden);
      markDirty = true;
    }
    if (markDirty) { marks.instanceColor.needsUpdate = true; marks.instanceMatrix.needsUpdate = true; }

    /* score */
    if (drifting) {
      comboT += dt;
      combo = Math.min(5, 1 + comboT * 0.35);
      score += dt * 60 * drift * combo;
      meter.classList.add('on');
      bar.style.width = Math.min(100, drift * 100) + '%';
      scoreEl.textContent = Math.round(score);
    } else {
      comboT = Math.max(0, comboT - dt * 1.6);
      if (comboT <= 0) { score = 0; meter.classList.remove('on'); }
      else { bar.style.width = '0%'; }
    }

    /* tyre heat */
    const th = car.tyreHeat || 0;
    heat.classList.toggle('on', th > 0.05);
    heatBar.style.width = Math.round(th * 100) + '%';
    heatBar.style.background = th > 0.85 ? '#e0592f' : th > 0.6 ? '#e2be6e' : '#8fbf7a';

    /* spots: crowd, challenges */
    let inSpot = null;
    for (const sp of spots) {
      const d = Math.hypot(x - sp.x, z - sp.z);
      if (d < sp.r) inSpot = sp;
      const near = d < sp.r + 22;
      if (sp.crowd) {
        sp.crowd.visible = d < 220;
        if (sp.crowd.visible) {
          sp.crowd.rotation.y += (Math.atan2(x - sp.x, z - sp.z) - sp.crowd.rotation.y) * Math.min(1, dt * 1.2);
          const excited = d < sp.r && (drifting || hand);
          sp.cheerT = Math.max(0, sp.cheerT - dt);
          const bob = excited ? Math.abs(Math.sin(performance.now() / 110)) * 0.09 : Math.sin(performance.now() / 520) * 0.012;
          sp.crowd.position.y = bob;
          if (excited && cheerCool <= 0) { if (cheer) cheer(0.5); cheerCool = 1.6; }
        }
      }
      if (near && drifting && !challenge && resultT <= 0) startChallenge(sp);
    }
    cheerCool = Math.max(0, cheerCool - dt);

    /* camera flashes from the crowd */
    if (inSpot && (drifting || hand)) {
      for (let i = 0; i < 64; i++) {
        flashTimer[i] -= dt;
        if (flashTimer[i] <= 0 && Math.random() < dt * 2.2) {
          const a = Math.random() * Math.PI * 2, r = 8 + Math.random() * 6;
          flashPos[i * 3] = inSpot.x + Math.cos(a) * r;
          flashPos[i * 3 + 1] = 1.55;
          flashPos[i * 3 + 2] = inSpot.z + Math.sin(a) * r;
          flashTimer[i] = 1.4 + Math.random() * 2.5;
          flashAlpha[i] = 1;
        }
        flashAlpha[i] = Math.max(0, flashAlpha[i] - dt * 3.2);
      }
      flashGeo.attributes.position.needsUpdate = true;
      flashGeo.attributes.aAlpha.needsUpdate = true;
    } else {
      for (let i = 0; i < 64; i++) flashAlpha[i] = 0;
      flashGeo.attributes.aAlpha.needsUpdate = true;
    }

    /* challenge progress */
    if (challenge) {
      const c = challenge;
      c.t += dt;
      const d = Math.hypot(x - c.spot.x, z - c.spot.z);
      if (drifting) c.driftT += dt;
      c.circles += Math.abs(headingVel) * dt / (Math.PI * 2);
      if (c.kind === 'precision' && d < 15 && drifting) c.inZone += dt;
      c.score = c.kind === 'time' ? c.driftT * 100 + c.circles * 120
        : c.kind === 'donut' ? c.circles * 380 + c.driftT * 40
          : c.inZone * 150 + c.driftT * 60;

      let prog = '';
      if (c.kind === 'time') prog = `${c.driftT.toFixed(1)} / ${c.goal} ثانية`;
      else if (c.kind === 'donut') prog = `${c.circles.toFixed(2)} / ${c.goal} دورة`;
      else prog = `${c.inZone.toFixed(1)} / ${c.goal} ثانية داخل الدائرة`;
      const title = c.kind === 'time' ? 'تحدي الزمن' : c.kind === 'donut' ? 'تحدي الدونات' : 'تحدي الدقة';
      setCard(title + ' — ' + c.spot.name, c.kind === 'time' ? 'دوّر بدون ما توقف' : c.kind === 'donut' ? 'لفّ دوائر كاملة' : 'خلّ السيارة داخل الدائرة',
        prog, '', Math.round(c.score) + ' نقطة', true);

      const done = c.kind === 'time' ? c.driftT >= c.goal : c.kind === 'donut' ? c.circles >= c.goal : c.inZone >= c.goal;
      if (done) finishChallenge();
      else if (c.t > 75) { setCard('انتهى الوقت', '', '', '', 'اضغط تفحيط وجرّب مرة ثانية', true); resultT = 3; challenge = null; }
    } else if (resultT > 0) {
      resultT -= dt;
      if (resultT <= 0) card.classList.remove('on');
    }
  }

  function dispose() {
    scene.remove(smoke); scene.remove(marks); scene.remove(flashes);
    smokeGeo.dispose(); smokeMat.dispose(); markGeo.dispose(); markMat.dispose();
    marks.dispose(); flashGeo.dispose(); flashMat.dispose(); crowdMat.dispose();
    for (const sp of spots) { if (sp.crowd) { scene.remove(sp.crowd); sp.crowd.geometry.dispose(); } }
    spots.length = 0;
    meter.remove(); card.remove(); heat.remove();
    if (style.parentNode) style.parentNode.removeChild(style);
  }

  return { addSpot, update, dispose, get spots() { return spots; }, get score() { return score; },
    get challenge() { return challenge; } };
}
