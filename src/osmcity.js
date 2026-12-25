// Real OSM city builder for SABA LAND.
// Turns an extract cut (see osm/cities.py) into roads, street-front buildings,
// block infill, colliders on a spatial grid, fuel stations and traffic paths.
import * as THREE from '../lib/three.module.js';

// Carriageway width by OSM class, in metres, used when the way carries no width/lanes
// tag. These are Main's figures: primary 12, secondary 10, residential 7, service 4,
// footway 2 - a street has to look like a street, not a dirt track.
const WIDTH = {
  motorway: 15, motorway_link: 8, trunk: 13, trunk_link: 8, primary: 12, primary_link: 8,
  secondary: 10, secondary_link: 7, tertiary: 9, tertiary_link: 6,
  unclassified: 6.5, residential: 7, living_street: 5.5, service: 4,
  track: 3.5, path: 2, footway: 2, pedestrian: 4, cycleway: 2,
};

function densify(pts, step) {
  const out = [pts[0]];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.max(1, Math.ceil(L / step));
    for (let k = 1; k <= n; k++) out.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]);
  }
  return out;
}

function ribbonGeo(pts, w, y, uvScale, off = 0, trim = 0, holes = null) {
  const pos = [], idx = [], uv = [];
  let run = 0;
  // `trim` drops the first and last `trim` metres of the ribbon. Kerbs use it so they do
  // not run straight through a junction - those crossing strips read as pale rods lying
  // diagonally across the street.
  const cum = [0];
  for (let i = 0; i < pts.length - 1; i++) {
    cum.push(cum[i] + Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]));
  }
  const total = cum[cum.length - 1];
  for (let i = 0; i < pts.length - 1; i++) {
    const ax = pts[i][0], az = pts[i][1], bx = pts[i + 1][0], bz = pts[i + 1][1];
    const dx = bx - ax, dz = bz - az;
    const L = Math.hypot(dx, dz) || 1e-6;
    if (trim) {
      const mid = cum[i] + L / 2;
      if (mid < trim || total - mid < trim) { run += L; continue; }
    }
    if (holes) {
      // holes is a predicate (x, z) -> boolean, backed by a spatial grid: the city has
      // thousands of shared nodes, so a linear scan per road segment would stall the build.
      if (holes((ax + bx) / 2, (az + bz) / 2)) { run += L; continue; }
    }
    const unx = -dz / L, unz = dx / L;
    const nx = unx * (w / 2 + off), nz = unz * (w / 2 + off);
    const mx = unx * (-w / 2 + off), mz = unz * (-w / 2 + off);
    const b = pos.length / 3;
    pos.push(ax + nx, y, az + nz, ax + mx, y, az + mz, bx + nx, y, bz + nz, bx + mx, y, bz + mz);
    const v0 = run / uvScale, v1 = (run + L) / uvScale;
    uv.push(0, v0, 1, v0, 0, v1, 1, v1);
    idx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);   // upward normal: roads were lit from below
    run += L;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// ---------------------------------------------------------------------------
// data: {name, center, radius_m, roads:[[cls,[[dx,dy],...],name]],
//        buildings:[[h_dm,[[dx,dy],...]],...], fuel:[[dx,dy,name,brand]], places:[...]}
// coords are decimetres; we work in metres.
// ---------------------------------------------------------------------------
/* vertical strip along a road edge: the visible 15 cm face of the kerb */
function verticalRibbon(pts, off, h, trim, holes) {
  const pos = [], idx = [];
  const cum = [0];
  for (let i = 0; i < pts.length - 1; i++) cum.push(cum[i] + Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]));
  const total = cum[cum.length - 1];
  let v = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const ax = pts[i][0], az = pts[i][1], bx = pts[i + 1][0], bz = pts[i + 1][1];
    const dx = bx - ax, dz = bz - az;
    const L = Math.hypot(dx, dz) || 1e-6;
    if (trim) { const mid = cum[i] + L / 2; if (mid < trim || total - mid < trim) continue; }
    if (holes && holes((ax + bx) / 2, (az + bz) / 2)) continue;
    const unx = -dz / L, unz = dx / L;
    const nx = unx * off, nz = unz * off;
    const b = pos.length / 3;
    pos.push(ax + nx, 0, az + nz, ax + nx, h, az + nz, bx + nx, h, bz + nz, bx + nx, 0, bz + nz);
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    v += L;
  }
  if (!pos.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const uv = [];
  for (let i = 0; i < pos.length / 3; i++) uv.push((i >> 2) * 2, (i % 4 === 1 || i % 4 === 2) ? 1 : 0);
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));   // mergeAll reads attributes.uv.array
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export function buildOSMCity(data, opt = {}) {
  const night = !!opt.night;
  const D = 0.1;
  const playR = opt.playRadius || 1500;
  const frontageMat = opt.facadeMat;
  const roofMat = opt.roofMat;
  const roadMat = opt.roadMat;
  const kerbMat = opt.kerbMat;
  const groundMat = opt.groundMat;

  let treeCount = 0;
  const root = new THREE.Group();
  root.name = 'osmCity';

  // ---------------- roads ----------------
  const asphalt = [];
  const dirt = [];
  const kerbs = [];
  const inRoads = [];
  const near = (pts) => pts.some((p) => Math.hypot(p[0], p[1]) < playR);
  // Junction nodes (endpoints shared by two or more ways). Kerbs are cut away inside these
  // circles so no pale kerb strip runs straight across the middle of a crossing.
  const JUNCTIONS = [];
  let cutKerb = () => false, cutMark = () => false;
  {
    // Every OSM node shared by two or more ways is a junction, not just the way's endpoints:
    // a main road that runs straight through a cross street shares a node in the middle of
    // its point list, and that is where the painted centre line has to stop.
    const nm = new Map();
    let wi = 0;
    for (const [cls, raw] of data.roads) {
      if (raw.length < 2) continue;
      const w = WIDTH[cls] || 5;
      wi++;
      for (const p of raw) {
        const k = Math.round(p[0] * 2) + ',' + Math.round(p[1] * 2);
        const e = nm.get(k);
        if (!e) { nm.set(k, { x: p[0] * D, z: p[1] * D, wmax: w, wmin: w, n: 1, way: wi }); continue; }
        if (w > e.wmax) e.wmax = w;
        if (w < e.wmin) e.wmin = w;
        if (e.way !== wi) e.n = 2;
      }
    }
    const grid = (list, rad) => {
      const cell = 12, g = new Map();
      for (const j of list) {
        const cx = Math.floor(j.x / cell), cz = Math.floor(j.z / cell);
        const k = cx + ',' + cz;
        let a = g.get(k); if (!a) g.set(k, a = []);
        a.push(j);
      }
      return (x, z) => {
        const cx = Math.floor(x / cell), cz = Math.floor(z / cell);
        for (let i = -1; i <= 1; i++) for (let jj = -1; jj <= 1; jj++) {
          const a = g.get((cx + i) + ',' + (cz + jj)); if (!a) continue;
          for (const e of a) { const dx = e.x - x, dz = e.z - z, r = rad(e); if (dx * dx + dz * dz < r * r) return true; }
        }
        return false;
      };
    };
    for (const e of nm.values()) {
      if (e.n < 2) continue;
      if (Math.hypot(e.x, e.z) > playR + 60) continue;
      JUNCTIONS.push({ x: e.x, z: e.z, r: e.wmax * 0.5 + 3.0, rk: e.wmin * 0.5 + 2.0, wmax: e.wmax });
    }
    cutKerb = grid(JUNCTIONS, (e) => e.rk);
    cutMark = grid(JUNCTIONS, (e) => e.r);
  }
  for (const [cls, raw, rdName] of data.roads) {
    const pts = raw.map((p) => [p[0] * D, p[1] * D]);
    if (pts.length < 2 || !near(pts)) continue;
    const w = WIDTH[cls] || 5;
    const isDirt = cls === 'track' || cls === 'path' || cls === 'footway' || cls === 'pedestrian' || cls === 'steps' || cls === 'cycleway';
    inRoads.push({ pts, w, cls, dirt: isDirt, name: rdName || '' });
    (isDirt ? dirt : asphalt).push(ribbonGeo(pts, w, 0.05, 6));   // above the ground plane, no z-fighting
  }
  // ---- other-road proximity grid ----
  // OSM extract here is not always noded: two ways can cross geometrically without sharing a
  // node, so the junction circles miss them and the painted centre line ran straight across
  // the crossing. Test against the other roads' centre lines instead.
  inRoads.forEach((r, i) => { r.ri = i; });
  const RG = (() => {
    const cell = 16, g = new Map(), segs = [];
    for (const r of inRoads) {
      for (let i = 0; i < r.pts.length - 1; i++) {
        const a = r.pts[i], b = r.pts[i + 1];
        const sg = { x1: a[0], z1: a[1], x2: b[0], z2: b[1], hw: r.w / 2, ri: r.ri };
        segs.push(sg);
        const pad = sg.hw + 3;
        const x0 = Math.floor((Math.min(a[0], b[0]) - pad) / cell), x1 = Math.floor((Math.max(a[0], b[0]) + pad) / cell);
        const z0 = Math.floor((Math.min(a[1], b[1]) - pad) / cell), z1 = Math.floor((Math.max(a[1], b[1]) + pad) / cell);
        for (let cx = x0; cx <= x1; cx++) for (let cz = z0; cz <= z1; cz++) {
          const k = cx + ',' + cz; let arr = g.get(k); if (!arr) g.set(k, arr = []); arr.push(sg);
        }
      }
    }
    const d2seg = (px, pz, s) => {
      const dx = s.x2 - s.x1, dz = s.z2 - s.z1;
      const L2 = dx * dx + dz * dz || 1e-9;
      let t = ((px - s.x1) * dx + (pz - s.z1) * dz) / L2;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const qx = s.x1 + t * dx, qz = s.z1 + t * dz;
      return (px - qx) * (px - qx) + (pz - qz) * (pz - qz);
    };
    return {
      nearOther(px, pz, ownRi, pad) {
        const arr = g.get(Math.floor(px / cell) + ',' + Math.floor(pz / cell));
        if (!arr) return false;
        for (const s of arr) {
          if (s.ri === ownRi) continue;
          const r = s.hw + pad;
          if (d2seg(px, pz, s) < r * r) return true;
        }
        return false;
      },
    };
  })();
  // ---- kerbs: cut at junctions and wherever a side road joins ----
  for (const r of inRoads) {
    if (r.dirt || r.w < 7) continue;
    let len = 0;
    for (let i = 0; i < r.pts.length - 1; i++) len += Math.hypot(r.pts[i + 1][0] - r.pts[i][0], r.pts[i + 1][1] - r.pts[i][1]);
    if (len <= 34) continue;   // too short to keep a run after the cuts: no isolated pale dashes
    const kcut = (x, z) => cutKerb(x, z) || RG.nearOther(x, z, r.ri, 0.9);
    const kp = densify(r.pts, 3);
    kerbs.push(ribbonGeo(kp, 0.34, 0.15, 2, r.w / 2 + 0.19, 4, kcut));
    kerbs.push(ribbonGeo(kp, 0.34, 0.15, 2, -(r.w / 2 + 0.19), 4, kcut));
  }
  // ---- raised sidewalks: a 2.5 m paved footway behind each kerb, 15 cm above the asphalt.
  // Without it the ground beside the road was bare sand, which read as a dirt track.
  const sidewalkGeos = [], curbFaces = [];
  for (const r of inRoads) {
    if (r.dirt || r.w < 7) continue;
    let len = 0;
    for (let i = 0; i < r.pts.length - 1; i++) len += Math.hypot(r.pts[i + 1][0] - r.pts[i][0], r.pts[i + 1][1] - r.pts[i][1]);
    if (len <= 34) continue;
    const kcut = (x, z) => cutKerb(x, z) || RG.nearOther(x, z, r.ri, 0.9);
    const kp = densify(r.pts, 3);
    for (const sgn of [1, -1]) {
      sidewalkGeos.push(ribbonGeo(kp, 2.5, 0.15, 2.5, sgn * (r.w / 2 + 0.19 + 1.25), 4, kcut));
      curbFaces.push(verticalRibbon(kp, sgn * (r.w / 2 + 0.19), 0.15, 4, kcut));
    }
  }

  // ---------------- road markings ----------------
  // Double yellow centre line and a white edge line on each side, laid just above the
  // asphalt so they never z-fight. OSM gives no lane data here, so this is the one lane
  // layout every Yemeni main road has.
  const yellowMarks = [], whiteMarks = [];
  for (const r of inRoads) {
    if (r.dirt || r.w < 7) continue;
    // markings stop at the junction and resume after it: no painted X across a crossing
    const cut = (x, z) => cutMark(x, z) || RG.nearOther(x, z, r.ri, 1.2);
    const dp = densify(r.pts, 4);   // fine enough that the cut lands on the real crossing
    yellowMarks.push(ribbonGeo(dp, 0.13, 0.068, 3, 0.19, 0, cut));
    yellowMarks.push(ribbonGeo(dp, 0.13, 0.068, 3, -0.19, 0, cut));
    whiteMarks.push(ribbonGeo(dp, 0.11, 0.068, 3, r.w / 2 - 0.45, 0, cut));
    whiteMarks.push(ribbonGeo(dp, 0.11, 0.068, 3, -(r.w / 2 - 0.45), 0, cut));
  }
  const mkMerged = (geos, mat, y) => {
    if (!geos.length) return null;
    const merged = mergeAll(geos);
    const m = new THREE.Mesh(merged, mat); m.name = opt.name || 'osmChunk';
    m.receiveShadow = true;
    m.frustumCulled = false;
    root.add(m);
    return m;
  };
  const roadMesh = mkMerged(asphalt, roadMat);
  const markMatY = new THREE.MeshStandardMaterial({ color: 0xe8c53a, roughness: 0.85, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2 });
  const markMatW = new THREE.MeshStandardMaterial({ color: 0xe9ece8, roughness: 0.85, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2 });
  const yMesh = mkMerged(yellowMarks, markMatY); if (yMesh) { yMesh.name = 'osmMarkY'; yMesh.receiveShadow = false; }
  const wMesh = mkMerged(whiteMarks, markMatW); if (wMesh) { wMesh.name = 'osmMarkW'; wMesh.receiveShadow = false; } if (roadMesh) roadMesh.name = 'osmAsphalt';
  const dirtMatAuto = opt.dirtMat || new THREE.MeshStandardMaterial({ color: 0xb3a184, roughness: 0.98, metalness: 0 });
  const dirtMesh = mkMerged(dirt, dirtMatAuto); if (dirtMesh) dirtMesh.name = 'osmDirt';
  const kerbMesh = mkMerged(kerbs, kerbMat); if (kerbMesh) kerbMesh.name = 'osmKerbs';
  const sidewalkMat = opt.pavingMat || new THREE.MeshStandardMaterial({ color: 0xb9b2a6, roughness: 0.94, metalness: 0 });
  const sidewalkMesh = mkMerged(sidewalkGeos, sidewalkMat); if (sidewalkMesh) { sidewalkMesh.name = 'osmSidewalks'; sidewalkMesh.receiveShadow = true; }
  if (curbFaces.length) {
    const cf = new THREE.Mesh(mergeAll(curbFaces.filter(Boolean)), sidewalkMat);
    cf.name = 'osmCurbFaces'; cf.receiveShadow = true; cf.frustumCulled = false; root.add(cf);
  }

  // ---------------- road sample grid (keeps buildings off the carriageway) ----------------
  const GC = 8;
  const grid = new Map();
  const gkey = (x, z) => (Math.round(x / GC) + ',' + Math.round(z / GC));
  for (const r of inRoads) {
    for (let i = 0; i < r.pts.length - 1; i++) {
      const [ax, az] = r.pts[i], [bx, bz] = r.pts[i + 1];
      const L = Math.hypot(bx - ax, bz - az);
      const n = Math.max(1, Math.ceil(L / 3));
      for (let k = 0; k <= n; k++) {
        const t = k / n, x = ax + (bx - ax) * t, z = az + (bz - az) * t;
        const kk = gkey(x, z);
        let a = grid.get(kk);
        if (!a) grid.set(kk, a = []);
        a.push([x, z, r.w / 2, (bx - ax) / (L || 1), (bz - az) / (L || 1)]);
      }
    }
  }
  const clearance = (x, z, need) => {
    const gx = Math.round(x / GC), gz = Math.round(z / GC);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const a = grid.get((gx + i) + ',' + (gz + j));
      if (!a) continue;
      for (let k = 0; k < a.length; k++) {
        const p = a[k];
        if (Math.hypot(p[0] - x, p[1] - z) < p[2] + need) return false;
      }
    }
    return true;
  };
  const nearestRoad = (x, z) => {
    let best = null, bd = 1e9;
    for (let rad = 0; rad <= 3 && !best; rad++) {
      const gx = Math.round(x / GC), gz = Math.round(z / GC);
      for (let i = -rad; i <= rad; i++) for (let j = -rad; j <= rad; j++) {
        const a = grid.get((gx + i) + ',' + (gz + j));
        if (!a) continue;
        for (let k = 0; k < a.length; k++) {
          const p = a[k];
          const d = Math.hypot(p[0] - x, p[1] - z);
          if (d < bd) { bd = d; best = p; }
        }
      }
    }
    return best;
  };

  // ---------------- buildings ----------------
  let seed = opt.seed || 1337;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const boxes = [];
  const occ = new Map();
  const occKey = (x, z) => (Math.round(x / 4) + ',' + Math.round(z / 4));
  const occupied = (x, z, rad) => {
    const gx = Math.round(x / 4), gz = Math.round(z / 4);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const a = occ.get((gx + i) + ',' + (gz + j));
      if (!a) continue;
      for (let k = 0; k < a.length; k++) if (Math.hypot(a[k][0] - x, a[k][1] - z) < a[k][2] + rad) return true;
    }
    return false;
  };
  const occupy = (x, z, rad) => {
    const k = occKey(x, z);
    let a = occ.get(k);
    if (!a) occ.set(k, a = []);
    a.push([x, z, rad]);
  };
  const PALETTE = [
    [0.87, 0.79, 0.62], [0.93, 0.91, 0.85], [0.71, 0.69, 0.65], [0.72, 0.80, 0.85],
    [0.79, 0.61, 0.43], [0.66, 0.73, 0.64], [0.84, 0.72, 0.55], [0.60, 0.55, 0.50],
    [0.88, 0.84, 0.72], [0.55, 0.62, 0.70],
  ];
  const heightAt = (x, z, main) => {
    const r = Math.hypot(x, z);
    const floors = main
      ? 3 + Math.floor(rnd() * 3)
      : 2 + Math.floor(rnd() * 3) + (r < 400 ? 1 : 0);
    return floors * (2.9 + rnd() * 0.6) + 0.4;
  };
  const styleFor = (x, z) => {
    const h = Math.abs(Math.sin(x * 12.9898 + z * 78.233) * 43758.5453) % 1;
    const t = PALETTE[Math.floor(h * PALETTE.length) % PALETTE.length];
    const k = 0.92 + h * 0.14;
    const si = Math.floor(h * 97) % 4;
    return { tint: [t[0] * k, t[1] * k, t[2] * k], glass: false, mash: h > 0.72 && h <= 0.90, styleIdx: si };
  };

  // real footprints where OSM has them (landmarks: mosques, schools, the odd house)
  let realN = 0;
  const props = { tanks: 0, acs: 0, dishes: 0 };
  const rgrid = [];
  // Footprints in OSM touch and nest: a bounding box built from one polygon can land on top of its
  // neighbour. Every placed box is registered here and a new one is dropped if it would cut into it,
  // so no building ever pierces another.
  const occCells = new Map();
  const OCELL = 12;
  const rectFree = (x0, z0, x1, z1) => {
    const cx0 = Math.floor(x0 / OCELL), cx1 = Math.floor(x1 / OCELL);
    const cz0 = Math.floor(z0 / OCELL), cz1 = Math.floor(z1 / OCELL);
    for (let cx = cx0; cx <= cx1; cx++) for (let cz = cz0; cz <= cz1; cz++) {
      const arr = occCells.get(cx + ',' + cz);
      if (!arr) continue;
      for (const r of arr) if (x0 < r[2] - 0.2 && x1 > r[0] + 0.2 && z0 < r[3] - 0.2 && z1 > r[1] + 0.2) return false;
    }
    return true;
  };
  const rectAdd = (x0, z0, x1, z1) => {
    const cx0 = Math.floor(x0 / OCELL), cx1 = Math.floor(x1 / OCELL);
    const cz0 = Math.floor(z0 / OCELL), cz1 = Math.floor(z1 / OCELL);
    for (let cx = cx0; cx <= cx1; cx++) for (let cz = cz0; cz <= cz1; cz++) {
      const k = cx + ',' + cz;
      let arr = occCells.get(k);
      if (!arr) { arr = []; occCells.set(k, arr); }
      arr.push([x0, z0, x1, z1]);
    }
  };
  // ---- road corridor grid: real footprints get cut back to the kerb line ----
  // OSM footprints were mapped to the OSM street centreline; we draw the road at its real
  // width, so a 12 m primary eats into the houses beside it. Every footprint is clipped
  // against the corridor (half width + 2 m footway) and dropped if too little is left.
  const RSEG = 32;
  const rseg = new Map();
  const segKey = (x, z) => Math.round(x / RSEG) + ',' + Math.round(z / RSEG);
  for (const r of inRoads) {
    for (let i = 0; i < r.pts.length - 1; i++) {
      const ax = r.pts[i][0], az = r.pts[i][1], bx = r.pts[i + 1][0], bz = r.pts[i + 1][1];
      const half = r.w / 2 + 2.0;
      const x0 = Math.min(ax, bx) - half, x1 = Math.max(ax, bx) + half;
      const z0 = Math.min(az, bz) - half, z1 = Math.max(az, bz) + half;
      for (let gx = Math.round(x0 / RSEG); gx <= Math.round(x1 / RSEG); gx++) {
        for (let gz = Math.round(z0 / RSEG); gz <= Math.round(z1 / RSEG); gz++) {
          const k = gx + ',' + gz;
          let a = rseg.get(k); if (!a) rseg.set(k, a = []);
          a.push([ax, az, bx, bz, half]);
        }
      }
    }
  }
  for (const [hDm, raw] of data.buildings) {
    const poly = raw.map((p) => [p[0] * D, p[1] * D]);
    if (poly.length < 3) continue;
    let cx = 0, cz = 0, minx = 1e9, maxx = -1e9, minz = 1e9, maxz = -1e9;
    for (const p of poly) {
      cx += p[0]; cz += p[1];
      minx = Math.min(minx, p[0]); maxx = Math.max(maxx, p[0]);
      minz = Math.min(minz, p[1]); maxz = Math.max(maxz, p[1]);
    }
    cx /= poly.length; cz /= poly.length;
    if (Math.hypot(cx, cz) > playR) continue;
    let w = maxx - minx, d = maxz - minz;
    if (w < 3 || d < 3) continue;
    // clip the footprint back off every road corridor it runs into
    {
      const area0 = w * d;
      let x0 = minx, x1 = maxx, z0 = minz, z1 = maxz;
      const seen = new Set();
      for (let gx = Math.round((x0 - 14) / RSEG); gx <= Math.round((x1 + 14) / RSEG); gx++) {
        for (let gz = Math.round((z0 - 14) / RSEG); gz <= Math.round((z1 + 14) / RSEG); gz++) {
          const a = rseg.get(gx + ',' + gz);
          if (!a) continue;
          for (const sg of a) {
            const id = sg[0] + '|' + sg[1] + '|' + sg[2] + '|' + sg[3];
            if (seen.has(id)) continue; seen.add(id);
            const [ax, az, bx, bz, half] = sg;
            const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1e-6;
            let t = ((cx - ax) * dx + (cz - az) * dz) / L2;
            t = t < 0 ? 0 : (t > 1 ? 1 : t);
            const qx = ax + dx * t, qz = az + dz * t;
            const alongX = Math.abs(dx) >= Math.abs(dz);
            const segX0 = Math.min(ax, bx) - 1, segX1 = Math.max(ax, bx) + 1;
            const segZ0 = Math.min(az, bz) - 1, segZ1 = Math.max(az, bz) + 1;
            if (x1 <= segX0 || x0 >= segX1 || z1 <= segZ0 || z0 >= segZ1) continue;
            if (alongX) {
              const lo = qz - half, hi = qz + half;
              if (z1 <= lo || z0 >= hi) continue;
              if (cz >= qz) z0 = Math.max(z0, hi); else z1 = Math.min(z1, lo);
            } else {
              const lo = qx - half, hi = qx + half;
              if (x1 <= lo || x0 >= hi) continue;
              if (cx >= qx) x0 = Math.max(x0, hi); else x1 = Math.min(x1, lo);
            }
          }
        }
      }
      const nw = x1 - x0, nd = z1 - z0;
      if (nw < 3 || nd < 3) continue;          // nothing usable left
      if (nw * nd < area0 * 0.30) continue;    // a sliver is worse than no building
      cx = (x0 + x1) / 2; cz = (z0 + z1) / 2; w = nw; d = nd;
    }
    if (!rectFree(cx - w / 2, cz - d / 2, cx + w / 2, cz + d / 2)) continue;
    rectAdd(cx - w / 2, cz - d / 2, cx + w / 2, cz + d / 2);
    if (occupied(cx, cz, Math.min(w, d) * 0.4)) continue;
    occupy(cx, cz, Math.min(w, d) * 0.4);
    const st3 = styleFor(cx, cz);
    // ground-floor shops only where the building actually faces a real street
    const nr = nearestRoad(cx, cz);
    const gap = nr ? Math.hypot(nr[0] - cx, nr[1] - cz) - nr[2] : 1e9;
    const shopFront = !!nr && gap < 11 && nr[2] >= 4.5;
    const euro = true;   // Ali: every city is European — no Yemeni blocks anywhere
    const tint = euro
      ? [0.90 + rnd() * 0.07, 0.86 + rnd() * 0.07, 0.76 + rnd() * 0.08]
      : st3.tint;
    boxes.push({ x: cx, z: cz, ang: 0, w, d, h: Math.max(3.2, hDm * D), tint, euro, glass: false, mash: euro ? false : st3.mash,
      shop: shopFront, road: shopFront ? [nr[0], nr[1]] : null, real: true,
      uo: Math.floor(rnd() * 24) * 1.7, vo: Math.floor(rnd() * 3) * 0.5 });
    realN++;
    rgrid.push([cx, cz]);
  }
  // Density grid over the REAL footprints: we only allow generated frontage where OSM
  // already shows a built-up block, so no house ever appears on empty ground.
  const RCELL = 40;
  const rg = new Map();
  for (const [x, z] of rgrid) {
    const k = Math.round(x / RCELL) + ',' + Math.round(z / RCELL);
    let a = rg.get(k); if (!a) rg.set(k, a = []); a.push([x, z]);
  }
  const realNear = (x, z, rad) => {
    const gx = Math.round(x / RCELL), gz = Math.round(z / RCELL);
    const rr = rad * rad;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const a = rg.get((gx + i) + ',' + (gz + j));
      if (!a) continue;
      for (let k = 0; k < a.length; k++) { const dx = a[k][0] - x, dz = a[k][1] - z; if (dx * dx + dz * dz < rr) return true; }
    }
    return false;
  };

  // Generated street frontage is OFF: Ali wants buildings ONLY where OSM has them.
  // Everything below is the real OSM footprint pass (run first, so it owns the ground).
  // Block infill is OFF: Ali wants buildings only where OSM has them, and the grid was
  // inventing a dense medina over empty ground (rural provinces came out full of houses).
  const PITCH = 13.5;
  for (let x = -playR; false && x <= playR; x += PITCH) {
    for (let z = -playR; z <= playR; z += PITCH) {
      if (Math.hypot(x, z) > playR) continue;
      const jx = x + (rnd() - 0.5) * 5.5, jz = z + (rnd() - 0.5) * 5.5;
      if (!clearance(jx, jz, 2.2)) continue;
      const bw = 8 + rnd() * 5.5, bd = 8 + rnd() * 5.5;
      const rad = Math.min(bw, bd) / 2 * 0.86;
      if (occupied(jx, jz, rad)) continue;
      occupy(jx, jz, rad);
      const nr = nearestRoad(jx, jz);
      const ang = nr ? Math.atan2(nr[4], nr[3]) + (rnd() < 0.5 ? 0 : Math.PI / 2) : rnd() * 3.14;
      const st2 = styleFor(jx, jz);
      boxes.push({ x: jx, z: jz, ang, w: bw, d: bd, h: heightAt(jx, jz, false), tint: st2.tint, glass: st2.glass, mash: st2.mash, styleIdx: st2.styleIdx,
        shop: nr && rnd() < 0.30, road: nr ? [nr[0], nr[1]] : null });
    }
  }
  // ---------------- roof tanks, AC units, satellite dishes ----------------
  // Yemeni rooftops are never bare: a black or white plastic tank, a dish, and the odd
  // split-unit AC on the facade. Cheap instanced props, but they read as "lived in".
  {
    const tankM = [], acM = [], dishM = [];
    const m4b = new THREE.Matrix4(), qb = new THREE.Quaternion(), sb = new THREE.Vector3(), pb = new THREE.Vector3();
    let i = 0;
    for (const b of boxes) {
      if (Math.hypot(b.x, b.z) > playR) continue;
      i++;
      const top = b.h;
      if (i % 3 !== 0) {   // most roofs get a tank
        const n = 1 + (i % 2);
        for (let k = 0; k < n; k++) {
          const ox = b.x + (rnd() - 0.5) * b.w * 0.55;
          const oz = b.z + (rnd() - 0.5) * b.d * 0.55;
          pb.set(ox, top + 0.45, oz);
          sb.set(1, 1, 1);
          m4b.compose(pb, qb, sb);
          tankM.push(m4b.clone());
        }
      }
      if (i % 4 === 0) {   // satellite dish on the roof edge
        pb.set(b.x + (rnd() - 0.5) * b.w * 0.7, top + 0.3, b.z + (rnd() - 0.5) * b.d * 0.7);
        sb.set(1, 1, 1);
        m4b.compose(pb, qb, sb);
        dishM.push(m4b.clone());
      }
      if (i % 5 === 0 && b.h > 5) {  // AC on the street facade
        const side = (i % 2) ? 1 : -1;
        pb.set(b.x + side * (b.w / 2 + 0.28), 3.1 + (i % 3) * 0.9, b.z + (rnd() - 0.5) * b.d * 0.5);
        sb.set(1, 1, 1);
        m4b.compose(pb, qb, sb);
        acM.push(m4b.clone());
      }
    }
    const addInst = (geo, mat, list, name) => {
      if (!list.length) return null;
      const im = new THREE.InstancedMesh(geo, mat, list.length);
      for (let k = 0; k < list.length; k++) im.setMatrixAt(k, list[k]);
      im.instanceMatrix.needsUpdate = true;
      im.name = name; im.frustumCulled = false;
      im.castShadow = true; im.receiveShadow = true;
      root.add(im);
      return im;
    };
    const tankGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.9, 8);
    const tankMat = new THREE.MeshStandardMaterial({ color: 0x1d1f22, roughness: 0.75, metalness: 0.1 });
    addInst(tankGeo, tankMat, tankM, 'osmRoofTanks');
    const acGeo = new THREE.BoxGeometry(0.62, 0.44, 0.34);
    const acMat = new THREE.MeshStandardMaterial({ color: 0xd9dde2, roughness: 0.6, metalness: 0.2 });
    addInst(acGeo, acMat, acM, 'osmAcUnits');
    const dishGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.06, 10);
    dishGeo.rotateZ(Math.PI / 2.6);
    const dishMat = new THREE.MeshStandardMaterial({ color: 0xbfc4c9, roughness: 0.5, metalness: 0.35 });
    addInst(dishGeo, dishMat, dishM, 'osmDishes');
    props.tanks = tankM.length; props.acs = acM.length; props.dishes = dishM.length;
  }
  // ---------------- roadside trees ----------------
  // Only on the wide roads, and only where no building already sits. Yemeni main roads
  // are lined with acacia/neem; a bare grey corridor reads as a race track.
  {
    const trunks = [], crowns = [];
    let n = 0;
    for (const r of inRoads) {
      if (r.dirt || r.w < 6.5) continue;
      let run = 0, side = 1;
      for (let i = 0; i < r.pts.length - 1 && n < 2400; i++) {
        const ax = r.pts[i][0], az = r.pts[i][1], bx = r.pts[i + 1][0], bz = r.pts[i + 1][1];
        const L = Math.hypot(bx - ax, bz - az) || 1e-6;
        const dx = (bx - ax) / L, dz = (bz - az) / L;
        for (let t = run; t < run + L; t += 13) {
          const px = ax + dx * (t - run) - dz * side * (r.w / 2 + 1.6);
          const pz = az + dz * (t - run) + dx * side * (r.w / 2 + 1.6);
          side = -side;
          if (Math.hypot(px, pz) > playR) continue;
          if (clearance(px, pz, 1.0)) continue;
          const h = 3.4 + rnd() * 2.6;
          trunks.push([px, pz, h]);
          crowns.push([px, pz, h]);
          n++;
        }
        run += L;
      }
    }
    if (trunks.length) {
      const tGeo = new THREE.CylinderGeometry(0.13, 0.2, 2.6, 6);
      const tMat = new THREE.MeshStandardMaterial({ color: 0x6b5540, roughness: 0.95 });
      const tInst = new THREE.InstancedMesh(tGeo, tMat, trunks.length);
      // a neem/acacia crown: three overlapping smooth blobs, not a flat-shaded cone
      const cGeo = new THREE.IcosahedronGeometry(1.55, 1);
      const cMat = new THREE.MeshStandardMaterial({ color: 0x3f5f33, roughness: 0.92, metalness: 0 });
      const cInst = new THREE.InstancedMesh(cGeo, cMat, crowns.length * 3);
      const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(1, 1, 1), pos = new THREE.Vector3();
      for (let i = 0; i < trunks.length; i++) {
        const [x, z, h] = trunks[i];
        pos.set(x, 1.3, z); sc.set(1, 1, 1);
        m4.compose(pos, q, sc); tInst.setMatrixAt(i, m4);
        const s2 = 0.95 + (i % 5) * 0.1;
        pos.set(x, 2.4 + h * 0.55, z); sc.set(s2 * 1.15, s2, s2 * 1.15);
        m4.compose(pos, q, sc); cInst.setMatrixAt(i * 3, m4);
        pos.set(x + 0.75, 2.15 + h * 0.5, z - 0.5); sc.set(s2 * 0.8, s2 * 0.75, s2 * 0.8);
        m4.compose(pos, q, sc); cInst.setMatrixAt(i * 3 + 1, m4);
        pos.set(x - 0.6, 2.3 + h * 0.62, z + 0.45); sc.set(s2 * 0.72, s2 * 0.7, s2 * 0.72);
        m4.compose(pos, q, sc); cInst.setMatrixAt(i * 3 + 2, m4);
      }
      tInst.instanceMatrix.needsUpdate = true;
      cInst.instanceMatrix.needsUpdate = true;
      tInst.name = 'osmTreeTrunks'; cInst.name = 'osmTreeCrowns';
      tInst.frustumCulled = false; cInst.frustumCulled = false;
      root.add(tInst); root.add(cInst);
      treeCount = trunks.length;
    }
  }
  // ---- junction patches: the ribbons butt together at the shared node, so the corners of
  // every crossing were left unpaved and the sandy ground showed through. Lay an asphalt
  // disc under each junction, sized to the widest way meeting there.
  for (const j of JUNCTIONS) {
    if (j.wmax < 4) continue;
    const disc = new THREE.CircleGeometry(Math.min(j.wmax * 0.72 + 1.6, 16), 12);
    disc.rotateX(-Math.PI / 2);
    disc.translate(j.x, 0.049, j.z);
    asphalt.push(disc);
  }

  // ---- merged geometry, chunked so the renderer can cull by distance ----
  const CH = 100;
  const chunks = new Map();
  const tmpCol = new THREE.Color();
  const UV_TILE = 6.0;    // facade texture covers 6 m horizontally (finer stone courses at street level)
  const UV_VTILE = 7.0;   // ...and 7 m vertically (two floors)
  function pushBox(arr, b) {
    const hw = b.w / 2, hd = b.d / 2, h = b.h;
    const ca = Math.cos(b.ang), sa = Math.sin(b.ang);
    const P = (lx, lz) => [b.x + lx * ca - lz * sa, b.z + lx * sa + lz * ca];
    const c00 = P(-hw, -hd), c10 = P(hw, -hd), c11 = P(hw, hd), c01 = P(-hw, hd);
    const t = b.tint || [0.80, 0.66, 0.50];
    tmpCol.setRGB(t[0], t[1], t[2]);
    const sides = [[c00, c10], [c10, c11], [c11, c01], [c01, c00]];
    let run = 0;
    for (const [p1, p2] of sides) {
      const L = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
      const i0 = arr.pos.length / 3;
      arr.pos.push(p1[0], 0, p1[1], p2[0], 0, p2[1], p2[0], h, p2[1], p1[0], h, p1[1]);
      // per-building offset so neighbouring facades never line up into one mirrored pattern
      const uo = b.uo || 0, vo = b.vo || 0;
      // whole texture tiles only, in both directions: a facade never shows half a window at its
      // edge and never cuts the door row
      const tiles = Math.max(1, Math.round(L / UV_TILE));
      const vTiles = Math.max(1, Math.round(h / UV_VTILE));
      const u0 = uo / UV_TILE, u1 = u0 + tiles, v1 = vo + vTiles;
      arr.uv.push(u0, vo, u1, vo, u1, v1, u0, v1);
      for (let t = 0; t < 4; t++) arr.col.push(tmpCol.r, tmpCol.g, tmpCol.b);
      arr.idx.push(i0, i0 + 2, i0 + 1, i0, i0 + 3, i0 + 2);   // outward winding: (p1,p2,up) is CW, so flip
      run += L;
    }
    // roofs go to their own buffer with an untextured concrete material; sampling a
    // single texel of the facade map used to come out near-black and read as a dark
    // band along every roofline.
    if (b.euro && h >= 4.5) {
      // European pitched roof: two tiled slopes meeting at a ridge, plus the two gable ends.
      const alongX = hw >= hd;
      const rh = Math.max(1.5, Math.min(b.w, b.d) * 0.34);
      const RA = alongX ? P(-hw, 0) : P(0, -hd);
      const RB = alongX ? P(hw, 0) : P(0, hd);
      const EA0 = alongX ? P(-hw, hd) : P(hw, -hd);
      const EA1 = alongX ? P(hw, hd) : P(hw, hd);
      const EB0 = alongX ? P(hw, -hd) : P(-hw, hd);
      const EB1 = alongX ? P(-hw, -hd) : P(-hw, -hd);
      const ea = euroArr.pos.length / 3;
      const tri = (a, b2, c) => { euroArr.pos.push(a[0], a[1], a[2], b2[0], b2[1], b2[2], c[0], c[1], c[2]); euroArr.idx.push(ea + euroArr.n, ea + euroArr.n + 1, ea + euroArr.n + 2); euroArr.n += 3; };
      const H = (q, y) => [q[0], y, q[1]];
      // slope over the +side eave, then the -side eave
      tri(H(EA0, h), H(EA1, h), H(RB, h + rh));
      tri(H(EA0, h), H(RB, h + rh), H(RA, h + rh));
      tri(H(EB0, h), H(EB1, h), H(RA, h + rh));
      tri(H(EB0, h), H(RA, h + rh), H(RB, h + rh));
      // gable ends closing the triangle under the ridge
      tri(H(EA0, h), H(EB0, h), H(RA, h + rh));
      tri(H(EB1, h), H(EA1, h), H(RB, h + rh));
    } else {
      const r0 = roofArr.pos.length / 3;
      for (const p of [c00, c10, c11, c01]) roofArr.pos.push(p[0], h, p[1]);
      roofArr.idx.push(r0, r0 + 1, r0 + 2, r0, r0 + 2, r0 + 3);   // upward normal
    }
  }
  const roofArr = { pos: [], idx: [] };
  const euroArr = { pos: [], idx: [], n: 0 };
  const glassArr = { pos: [], col: [], uv: [], idx: [] };
  const euroChunks = new Map();
  for (const b of boxes) {
    if (b.glass) { pushBox(glassArr, b); continue; }
    const k = Math.floor(b.x / CH) + ',' + Math.floor(b.z / CH);
    const map = ((b.euro || b.shop) && opt.euroMat) ? euroChunks : chunks;
    let arr = map.get(k);
    if (!arr) map.set(k, arr = { pos: [], col: [], uv: [], idx: [] });
    pushBox(arr, b);
  }
  const buildGroup = new THREE.Group();
  buildGroup.name = 'osmBuildings';
  if (roofArr.pos.length) {
    const rg = new THREE.BufferGeometry();
    rg.setAttribute('position', new THREE.Float32BufferAttribute(roofArr.pos, 3));
    rg.setIndex(roofArr.idx);
    rg.computeVertexNormals();
    rg.computeBoundingSphere();
    const rm = new THREE.Mesh(rg, roofMat || frontageMat); rm.name = 'osmRoofs';
    rm.name = 'osmRoofs';
    rm.receiveShadow = true;
    buildGroup.add(rm);
  }
  if (euroArr.pos.length) {
    const eg = new THREE.BufferGeometry();
    eg.setAttribute('position', new THREE.Float32BufferAttribute(euroArr.pos, 3));
    eg.setIndex(euroArr.idx);
    eg.computeVertexNormals();
    eg.computeBoundingSphere();
    const em = new THREE.MeshStandardMaterial({ color: 0x9a4433, roughness: 0.92, metalness: 0.0, side: THREE.DoubleSide });
    const emesh = new THREE.Mesh(eg, em); emesh.name = 'osmEuroRoofs';
    emesh.receiveShadow = true; emesh.castShadow = false;
    buildGroup.add(emesh);
  }
  const chunkMeshes = [];
  for (const [key, arr] of chunks) {
    const kp = key.split(',');
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(arr.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(arr.col, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(arr.uv, 2));
    g.setIndex(arr.idx);
    g.computeVertexNormals();
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, frontageMat); m.name = 'osmFrontage';
    m.receiveShadow = true;
    m.castShadow = false;
    m.userData.cx = (+kp[0] + 0.5) * CH;
    m.userData.cz = (+kp[1] + 0.5) * CH;
    chunkMeshes.push(m);
    buildGroup.add(m);
  }
  if (opt.euroMat) {
    for (const [key, arr] of euroChunks) {
      const kp = key.split(',');
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(arr.pos, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(arr.col, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(arr.uv, 2));
      g.setIndex(arr.idx);
      g.computeVertexNormals();
      g.computeBoundingSphere();
      const m = new THREE.Mesh(g, opt.euroMat); m.name = 'osmEuroFrontage';
      m.receiveShadow = true; m.castShadow = false;
      m.userData.cx = (+kp[0] + 0.5) * CH;
      m.userData.cz = (+kp[1] + 0.5) * CH;
      chunkMeshes.push(m);
      buildGroup.add(m);
    }
  }
  root.add(buildGroup);
  if (glassArr.pos.length && opt.glassMat) {
    const gg = new THREE.BufferGeometry();
    gg.setAttribute('position', new THREE.Float32BufferAttribute(glassArr.pos, 3));
    gg.setAttribute('color', new THREE.Float32BufferAttribute(glassArr.col, 3));
    gg.setAttribute('uv', new THREE.Float32BufferAttribute(glassArr.uv, 2));
    gg.setIndex(glassArr.idx);
    gg.computeVertexNormals();
    gg.computeBoundingSphere();
    const gm = new THREE.Mesh(gg, opt.glassMat);
    gm.frustumCulled = false;
    root.add(gm);
  }

  // ---------------- shop fronts: sign, awning, glass band ----------------
  const shopGeo = { pos: [], uv: [], idx: [], col: [] };
  const awnGeo = { pos: [], uv: [], idx: [], col: [] };
  const AWN_COLS = [[0.72, 0.20, 0.18], [0.16, 0.34, 0.52], [0.85, 0.72, 0.24], [0.22, 0.45, 0.30], [0.55, 0.28, 0.48]];
  let signCount = 0;
  for (const b of boxes) {
    if (!b.shop || !b.road) continue;
    const hw = b.w / 2, hd = b.d / 2;
    const ca = Math.cos(b.ang), sa = Math.sin(b.ang);
    const P = (lx, lz) => [b.x + lx * ca - lz * sa, b.z + lx * sa + lz * ca];
    const sides = [[P(-hw, -hd), P(hw, -hd)], [P(hw, -hd), P(hw, hd)], [P(hw, hd), P(-hw, hd)], [P(-hw, hd), P(-hw, -hd)]];
    let best = null, bd = 1e9;
    for (const sd of sides) {
      const mx = (sd[0][0] + sd[1][0]) / 2, mz = (sd[0][1] + sd[1][1]) / 2;
      const d = Math.hypot(mx - b.road[0], mz - b.road[1]);
      if (d < bd) { bd = d; best = sd; }
    }
    if (!best || bd > 16) continue;
    const [A, B] = best;
    const L = Math.hypot(B[0] - A[0], B[1] - A[1]);
    if (L < 3.2 || b.h < 4.4) continue;   // no shop sign on a building too short for one
    let nxo = (A[1] - B[1]), nzo = -(A[0] - B[0]);
    const nl = Math.hypot(nxo, nzo) || 1; nxo /= nl; nzo /= nl;
    // point the normal away from the building centre
    const mx = (A[0] + B[0]) / 2 - b.x, mz = (A[1] + B[1]) / 2 - b.z;
    if (nxo * mx + nzo * mz < 0) { nxo = -nxo; nzo = -nzo; }
    const ins = L * 0.10;
    const ux2 = (B[0] - A[0]) / L, uz2 = (B[1] - A[1]) / L;
    const a0 = [A[0] + ux2 * ins, A[1] + uz2 * ins];
    const b0 = [B[0] - ux2 * ins, B[1] - uz2 * ins];
    const off = 0.14;
    const cell = Math.floor(Math.abs(Math.sin(b.x * 3.1 + b.z * 7.7) * 10000)) % 16;
    const cu = (cell % 4) / 4, cv = Math.floor(cell / 4) / 4;
    const u0 = cu + 0.06 / 4, u1 = cu + 0.94 / 4, v0 = 1 - cv - 0.92 / 4, v1 = 1 - cv - 0.08 / 4;
    // sign board 2.55 - 3.85 m
    const y0 = 2.55, y1 = 3.85;
    let i0 = shopGeo.pos.length / 3;
    shopGeo.pos.push(
      a0[0] + nxo * off, y0, a0[1] + nzo * off, b0[0] + nxo * off, y0, b0[1] + nzo * off,
      b0[0] + nxo * off, y1, b0[1] + nzo * off, a0[0] + nxo * off, y1, a0[1] + nzo * off);
    shopGeo.uv.push(u0, v0, u1, v0, u1, v1, u0, v1);
    shopGeo.idx.push(i0, i0 + 1, i0 + 2, i0, i0 + 2, i0 + 3);
    signCount++;
    // awning below the sign
    const ac = AWN_COLS[Math.floor(Math.abs(Math.sin(b.z * 5.3)) * 100) % AWN_COLS.length];
    const ay0 = 2.42, ay1 = 2.55, dep = 1.25;
    i0 = awnGeo.pos.length / 3;
    awnGeo.pos.push(
      a0[0] + nxo * off, ay1, a0[1] + nzo * off, b0[0] + nxo * off, ay1, b0[1] + nzo * off,
      b0[0] + nxo * (off + dep), ay0, b0[1] + nzo * (off + dep), a0[0] + nxo * (off + dep), ay0, a0[1] + nzo * (off + dep));
    for (let q = 0; q < 4; q++) awnGeo.col.push(ac[0], ac[1], ac[2]);
    awnGeo.uv.push(0, 0, 1, 0, 1, 1, 0, 1);
    awnGeo.idx.push(i0, i0 + 1, i0 + 2, i0, i0 + 2, i0 + 3);
    // projecting balcony slab higher up the facade
    const by = 4.4 + Math.random() * 2.2;
    if (L > 4 && Math.random() < 0.55 && b.h > by + 0.9) {
      const bdep = 0.9;
      const bc = [0.86, 0.84, 0.78];
      i0 = awnGeo.pos.length / 3;
      awnGeo.pos.push(
        a0[0] + nxo * off, by, a0[1] + nzo * off, b0[0] + nxo * off, by, b0[1] + nzo * off,
        b0[0] + nxo * (off + bdep), by - 0.12, b0[1] + nzo * (off + bdep), a0[0] + nxo * (off + bdep), by - 0.12, a0[1] + nzo * (off + bdep));
      for (let q = 0; q < 4; q++) awnGeo.col.push(bc[0], bc[1], bc[2]);
      awnGeo.uv.push(0, 0, 1, 0, 1, 1, 0, 1);
      awnGeo.idx.push(i0, i0 + 1, i0 + 2, i0, i0 + 2, i0 + 3);
    }
  }
  let signMesh = null;
  if (signCount && opt.signMat) {
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.Float32BufferAttribute(shopGeo.pos, 3));
    sg.setAttribute('uv', new THREE.Float32BufferAttribute(shopGeo.uv, 2));
    sg.setIndex(shopGeo.idx);
    sg.computeVertexNormals();
    sg.computeBoundingSphere();
    signMesh = new THREE.Mesh(sg, opt.signMat); signMesh.name = 'osmSigns';
    signMesh.frustumCulled = false;
    root.add(signMesh);
    const ag = new THREE.BufferGeometry();
    ag.setAttribute('position', new THREE.Float32BufferAttribute(awnGeo.pos, 3));
    ag.setAttribute('color', new THREE.Float32BufferAttribute(awnGeo.col, 3));
    ag.setAttribute('uv', new THREE.Float32BufferAttribute(awnGeo.uv, 2));
    ag.setIndex(awnGeo.idx);
    ag.computeVertexNormals();
    ag.computeBoundingSphere();
    const am = new THREE.Mesh(ag, opt.awningMat || frontageMat); am.name = 'osmAwnings';
    am.frustumCulled = false;
    root.add(am);
  }

  // ---------------- roof water tanks (the Yemeni skyline) ----------------
  const tankList = [];
  for (let i = 0; i < boxes.length; i += 7) {
    const b = boxes[i];
    if (b.glass || Math.hypot(b.x, b.z) > playR * 0.75) continue;
    tankList.push(b);
  }
  if (tankList.length) {
    const tankGeo = new THREE.CylinderGeometry(0.62, 0.62, 1.15, 5, 1, false);
    const tankMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.72, metalness: 0.08 });
    const tanks = new THREE.InstancedMesh(tankGeo, tankMat, tankList.length);
    const tm = new THREE.Matrix4();
    const tcol = new THREE.Color();
    const TANK_COLS = [0x2f5d8a, 0x1f2933, 0xd9d6cc, 0x3d6b4a, 0x8a4a2f];
    for (let i = 0; i < tankList.length; i++) {
      const b = tankList[i];
      const ox = (Math.abs(Math.sin(b.z * 9.1)) - 0.5) * b.w * 0.45;
      const oz = (Math.abs(Math.cos(b.x * 7.3)) - 0.5) * b.d * 0.45;
      tm.makeTranslation(b.x + ox, b.h + 0.58, b.z + oz);
      tanks.setMatrixAt(i, tm);
      tcol.setHex(TANK_COLS[i % TANK_COLS.length]);
      tanks.setColorAt(i, tcol);
    }
    tanks.instanceMatrix.needsUpdate = true;
    if (tanks.instanceColor) tanks.instanceColor.needsUpdate = true;
    tanks.frustumCulled = false;
    root.add(tanks);
  }

  // distance culling: hide building chunks that are far away
  const updateLOD = (camX, camZ, far = 320) => {
    for (let i = 0; i < chunkMeshes.length; i++) {
      const m = chunkMeshes[i];
      const d = Math.hypot(m.userData.cx - camX, m.userData.cz - camZ);
      m.visible = d < far + CH * 0.75;
    }
  };

  // ---------------- colliders on a grid ----------------
  const CELL = 24;
  const cgrid = new Map();
  const ckey = (x, z) => (Math.floor(x / CELL) + ',' + Math.floor(z / CELL));
  for (const b of boxes) {
    const hw = Math.abs(b.w / 2 * Math.cos(b.ang)) + Math.abs(b.d / 2 * Math.sin(b.ang));
    const hd = Math.abs(b.w / 2 * Math.sin(b.ang)) + Math.abs(b.d / 2 * Math.cos(b.ang));
    const box = { minX: b.x - hw, maxX: b.x + hw, minZ: b.z - hd, maxZ: b.z + hd };
    for (let gx = Math.floor(box.minX / CELL); gx <= Math.floor(box.maxX / CELL); gx++) {
      for (let gz = Math.floor(box.minZ / CELL); gz <= Math.floor(box.maxZ / CELL); gz++) {
        const k = gx + ',' + gz;
        let a = cgrid.get(k);
        if (!a) cgrid.set(k, a = []);
        a.push(box);
      }
    }
  }
  const hitAt = (x, z, r) => {
    const gx = Math.floor(x / CELL), gz = Math.floor(z / CELL);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const a = cgrid.get((gx + i) + ',' + (gz + j));
      if (!a) continue;
      for (let k = 0; k < a.length; k++) {
        const b = a[k];
        if (x + r > b.minX && x - r < b.maxX && z + r > b.minZ && z - r < b.maxZ) return b;
      }
    }
    return null;
  };

  // ---------------- fuel stations ----------------
  const fuelStations = [];
  const canopyMat = opt.canopyMat || new THREE.MeshStandardMaterial({ color: 0xe0b83a, roughness: 0.7 });
  const pillarMat = opt.pillarMat || new THREE.MeshStandardMaterial({ color: 0xdcdcdc, roughness: 0.6 });
  const pumpMat = opt.pumpMat || new THREE.MeshStandardMaterial({ color: 0xcf2f2f, roughness: 0.55 });
  for (const f of data.fuel) {
    const x = f[0] * D, z = f[1] * D;
    if (Math.hypot(x, z) > playR + 400) continue;
    const g = new THREE.Group();
    const slab = new THREE.Mesh(new THREE.BoxGeometry(16, 0.16, 12), opt.slabMat || canopyMat);
    slab.position.set(x, 0.08, z); g.add(slab);
    const can = new THREE.Mesh(new THREE.BoxGeometry(13, 0.5, 9), canopyMat);
    can.position.set(x, 4.6, z); g.add(can);
    for (const [px, pz] of [[-5, -3], [5, -3], [-5, 3], [5, 3]]) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(0.5, 4.4, 0.5), pillarMat);
      p.position.set(x + px, 2.2, z + pz); g.add(p);
    }
    for (const [px, pz] of [[-2.6, 0], [2.6, 0]]) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(0.9, 1.6, 0.7), pumpMat);
      p.position.set(x + px, 0.8, z + pz); g.add(p);
    }
    root.add(g);
    fuelStations.push({ x, z, name: f[2] || 'محطة وقود', brand: f[3] || '' });
  }

  // ---------------- traffic paths: the widest roads through the play area ----------------
  const roadPaths = inRoads
    .filter((r) => !r.dirt && r.w >= 7 && r.pts.length >= 2)
    .map((r) => ({ pts: r.pts, w: r.w, len: r.pts.reduce((s, p, i) => i ? s + Math.hypot(p[0] - r.pts[i - 1][0], p[1] - r.pts[i - 1][1]) : 0, 0) }))
    .filter((r) => r.len > 60)
    .sort((a, b) => b.len - a.len)
    .slice(0, 40);

  // ---------------- spawn on the widest road nearest the centre ----------------
  let spawn = { x: 0, z: 0, heading: 0 };
  const best = roadPaths.slice().sort((a, b) => {
    const ma = a.pts[Math.floor(a.pts.length / 2)], mb = b.pts[Math.floor(b.pts.length / 2)];
    return (Math.hypot(ma[0], ma[1]) - a.w * 6) - (Math.hypot(mb[0], mb[1]) - b.w * 6);
  })[0];
  if (best) {
    const mid = best.pts[Math.floor(best.pts.length / 2)];
    const nxt = best.pts[Math.min(best.pts.length - 1, Math.floor(best.pts.length / 2) + 1)];
    spawn = { x: mid[0], z: mid[1], heading: Math.atan2(-(nxt[0] - mid[0]), -(nxt[1] - mid[1])) };
  }

  // ---------------- ground ----------------
  if (groundMat) {
    const gGeo = new THREE.PlaneGeometry(playR * 6, playR * 6);
    gGeo.setAttribute('uv1', gGeo.attributes.uv);
    const gm = new THREE.Mesh(gGeo, groundMat); gm.name = 'osmGround';
    gm.rotation.x = -Math.PI / 2;
    gm.position.y = -0.03;
    gm.receiveShadow = true;
    root.add(gm);
  }

  // ---------------- street name signs (green plate on a pole) ----------------
  let streetSigns = 0;
  {
    const names = [];
    const seen = new Set();
    for (const r of inRoads) {
      if (r.dirt || !r.name || r.w < 7) continue;
      const n = r.name.trim();
      if (!n || seen.has(n)) continue;
      seen.add(n); names.push(n);
      if (names.length >= 64) break;
    }
    if (names.length) {
      const COLS = 4, ROWS = 16, CW = 256, CH = 64;
      const cv = document.createElement('canvas');
      cv.width = COLS * CW; cv.height = ROWS * CH;
      const g2 = cv.getContext('2d');
      for (let i = 0; i < names.length; i++) {
        const cx0 = (i % COLS) * CW, cy0 = Math.floor(i / COLS) * CH;
        g2.fillStyle = '#0d6b3f'; g2.fillRect(cx0, cy0, CW, CH);
        g2.strokeStyle = '#f2f5f2'; g2.lineWidth = 4; g2.strokeRect(cx0 + 3, cy0 + 3, CW - 6, CH - 6);
        g2.fillStyle = '#ffffff';
        g2.font = 'bold 30px "SF Arabic", "Segoe UI", Tahoma, sans-serif';
        g2.textAlign = 'center'; g2.textBaseline = 'middle';
        g2.fillText(names[i].slice(0, 22), cx0 + CW / 2, cy0 + CH / 2 + 1, CW - 22);
      }
      const tex = new THREE.CanvasTexture(cv);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;
      const pos = [], uv = [], idx = [], polePos = [], poleIdx = [];
      let v = 0, pv = 0;
      const nameIdx = new Map(names.map((n, i) => [n, i]));
      for (const r of inRoads) {
        if (r.dirt || !r.name || r.w < 7) continue;
        const ni = nameIdx.get(r.name.trim());
        if (ni === undefined) continue;
        const col = ni % COLS, row = Math.floor(ni / COLS);
        const u0 = col / COLS, u1 = (col + 1) / COLS;
        const v1 = 1 - row / ROWS, v0 = 1 - (row + 1) / ROWS;
        let run = 0;
        for (let i = 0; i < r.pts.length - 1; i++) {
          const ax = r.pts[i][0], az = r.pts[i][1], bx = r.pts[i + 1][0], bz = r.pts[i + 1][1];
          const L = Math.hypot(bx - ax, bz - az) || 1e-6;
          for (let t = run; t < run + L; t += 170) {
            const k = (t - run) / L;
            const px = ax + (bx - ax) * k, pz = az + (bz - az) * k;
            if (Math.hypot(px, pz) > playR) continue;
            const dx = (bx - ax) / L, dz = (bz - az) / L;
            const nx2 = -dz, nz2 = dx;
            const ox = px + nx2 * (r.w / 2 + 1.0), oz = pz + nz2 * (r.w / 2 + 1.0);
            if (occupied(ox, oz, 1.2)) continue;
            const W = 2.6, H = 0.65, base = 2.05;
            // pole
            const pw = 0.09;
            polePos.push(ox - pw, 0, oz - pw, ox + pw, 0, oz + pw, ox + pw, base, oz + pw, ox - pw, base, oz - pw);
            poleIdx.push(pv, pv + 1, pv + 2, pv, pv + 2, pv + 3); pv += 4;
            // plate, facing across the road
            const tx = dx, tz = dz;
            const c1 = [ox - tx * W / 2, base, oz - tz * W / 2];
            const c2 = [ox + tx * W / 2, base, oz + tz * W / 2];
            const c3 = [ox + tx * W / 2, base + H, oz + tz * W / 2];
            const c4 = [ox - tx * W / 2, base + H, oz - tz * W / 2];
            pos.push(...c1, ...c2, ...c3, ...c4);
            uv.push(u1, v0, u0, v0, u0, v1, u1, v1);
            idx.push(v, v + 1, v + 2, v, v + 2, v + 3); v += 4;
            streetSigns++;
          }
          run += L;
        }
      }
      if (streetSigns) {
        const pg = new THREE.BufferGeometry();
        pg.setAttribute('position', new THREE.Float32BufferAttribute(polePos, 3));
        pg.setIndex(poleIdx); pg.computeVertexNormals();
        const poleMesh = new THREE.Mesh(pg, new THREE.MeshStandardMaterial({ color: 0x8d949c, roughness: 0.7, metalness: 0.4 }));
        poleMesh.name = 'osmStreetSignPoles'; poleMesh.frustumCulled = false; root.add(poleMesh);
        const sg2 = new THREE.BufferGeometry();
        sg2.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        sg2.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
        sg2.setIndex(idx); sg2.computeVertexNormals();
        const plate = new THREE.Mesh(sg2, new THREE.MeshStandardMaterial({ map: tex, side: THREE.DoubleSide, roughness: 0.8, toneMapped: false }));
        plate.name = 'osmStreetSigns'; plate.frustumCulled = false; root.add(plate);
      }
    }
  }
  return {
    root, roadMesh, dirtMesh, kerbMesh, buildGroup,
    colliders: { hitAt, grid: cgrid, cell: CELL, count: boxes.length },
    fuelStations, roadPaths, spawn, playR, roads: inRoads,
    updateLOD, signs: signCount, streetSigns, tanks: props.tanks, acs: props.acs, dishes: props.dishes, boxes,
    stats: { trees: treeCount, roads: inRoads.length, buildings: boxes.length, realBuildings: realN, streetSigns, chunks: chunks.size, fuel: fuelStations.length, signs: signCount },
  };
}

function mergeAll(geos) {
  // minimal merge of position/uv/index geometries
  let vCount = 0, iCount = 0;
  for (const g of geos) { vCount += g.attributes.position.count; iCount += g.index.count; }
  const pos = new Float32Array(vCount * 3);
  const uv = new Float32Array(vCount * 2);
  const idx = vCount > 65535 ? new Uint32Array(iCount) : new Uint16Array(iCount);
  let vo = 0, io = 0;
  for (const g of geos) {
    const p = g.attributes.position.array, u = g.attributes.uv.array, ix = g.index.array;
    pos.set(p, vo * 3);
    uv.set(u, vo * 2);
    for (let k = 0; k < ix.length; k++) idx[io + k] = ix[k] + vo;
    vo += g.attributes.position.count;
    io += ix.length;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  out.computeVertexNormals();
  out.computeBoundingSphere();
  return out;
}
