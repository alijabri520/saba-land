// Road graph + A* over the real OSM street network.
// Used by the mini-map route line and by the province-to-province trip planner.

export function buildNavGraph(roads, opts = {}) {
  const cell = opts.snap || 2.5;
  const nodes = [];
  const adj = [];
  const map = new Map();
  const key = (x, z) => Math.round(x / cell) + ',' + Math.round(z / cell);
  const addNode = (x, z) => {
    const k = key(x, z);
    let i = map.get(k);
    if (i === undefined) { i = nodes.length; nodes.push({ x, z }); adj.push([]); map.set(k, i); }
    return i;
  };
  let edges = 0;
  for (const r of roads) {
    if (r.dirt || r.w < 4 || !r.pts || r.pts.length < 2) continue;
    let prev = -1;
    for (const p of r.pts) {
      const i = addNode(p[0], p[1]);
      if (prev >= 0 && prev !== i) {
        const a = nodes[prev], b = nodes[i];
        const d = Math.hypot(a.x - b.x, a.z - b.z);
        if (d > 0.4 && d < 500) { adj[prev].push([i, d]); adj[i].push([prev, d]); edges++; }
      }
      prev = i;
    }
  }
  // Weld nodes that sit within `weld` metres of each other. OSM ways that meet at a
  // junction keep separate nodes per way, so without this the graph is a pile of islands
  // and A* answers "no route" inside a single street network.
  const weld = opts.weld || 7;
  const parent = new Int32Array(nodes.length).map((_, i) => i);
  const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  const uni = (a, b) => { a = find(a); b = find(b); if (a !== b) parent[b] = a; };
  const wcell = weld;
  const buckets = new Map();
  for (let i = 0; i < nodes.length; i++) {
    const k = Math.floor(nodes[i].x / wcell) + ',' + Math.floor(nodes[i].z / wcell);
    if (!buckets.has(k)) buckets.set(k, []);
    buckets.get(k).push(i);
  }
  for (let i = 0; i < nodes.length; i++) {
    const gx = Math.floor(nodes[i].x / wcell), gz = Math.floor(nodes[i].z / wcell);
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      const list = buckets.get((gx + dx) + ',' + (gz + dz));
      if (!list) continue;
      for (const j of list) {
        if (j <= i) continue;
        if (Math.hypot(nodes[j].x - nodes[i].x, nodes[j].z - nodes[i].z) <= weld) uni(i, j);
      }
    }
  }
  const adj2 = adj.map(() => []);
  for (let u = 0; u < adj.length; u++) {
    const ru = find(u);
    for (const [v, d] of adj[u]) {
      const rv = find(v);
      if (ru === rv) continue;
      adj2[ru].push([rv, d]);
      adj2[rv].push([ru, d]);
    }
  }
  const roots = new Map();
  const rep = [];
  for (let i = 0; i < nodes.length; i++) {
    const r = find(i);
    if (!roots.has(r)) { roots.set(r, { x: nodes[i].x, z: nodes[i].z, i: r }); rep[r] = 1; }
  }
  return { nodes, adj: adj2, map, key, cell, edges, rootOf: find, roots };
}

export function nearestNode(g, x, z, maxR = 60) {
  let best = -1, bd = maxR * maxR;
  for (let i = 0; i < g.nodes.length; i++) {
    const n = g.nodes[i];
    const d = (n.x - x) * (n.x - x) + (n.z - z) * (n.z - z);
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}

function heap() {
  const a = [];
  return {
    size: () => a.length,
    push: (item) => {
      a.push(item);
      let i = a.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (a[p][0] <= a[i][0]) break;
        [a[p], a[i]] = [a[i], a[p]]; i = p;
      }
    },
    pop: () => {
      const top = a[0], last = a.pop();
      if (a.length) {
        a[0] = last;
        let i = 0;
        for (;;) {
          const l = i * 2 + 1, r = l + 1;
          let s = i;
          if (l < a.length && a[l][0] < a[s][0]) s = l;
          if (r < a.length && a[r][0] < a[s][0]) s = r;
          if (s === i) break;
          [a[s], a[i]] = [a[i], a[s]]; i = s;
        }
      }
      return top;
    },
  };
}

// Returns { pts:[{x,z}], dist } or null when the two ends are not connected.
export function route(g, ax, az, bx, bz) {
  const ns = nearestNode(g, ax, az);
  const nt = nearestNode(g, bx, bz);
  if (ns < 0 || nt < 0) return null;
  const s = g.rootOf ? g.rootOf(ns) : ns;
  const t = g.rootOf ? g.rootOf(nt) : nt;
  if (s === t) return { pts: [{ x: g.nodes[s].x, z: g.nodes[s].z }], dist: 0, from: g.nodes[s], to: g.nodes[t] };
  const n = g.nodes.length;
  const dist = new Float64Array(n).fill(Infinity);
  const prev = new Int32Array(n).fill(-1);
  const done = new Uint8Array(n);
  const tx = g.nodes[t].x, tz = g.nodes[t].z;
  const h = (i) => Math.hypot(g.nodes[i].x - tx, g.nodes[i].z - tz);
  const open = heap();
  dist[s] = 0;
  open.push([h(s), s]);
  let guard = 0;
  while (open.size() && guard++ < 400000) {
    const [, u] = open.pop();
    if (done[u]) continue;
    done[u] = 1;
    if (u === t) break;
    const nb = g.adj[u];
    for (let k = 0; k < nb.length; k++) {
      const v = nb[k][0], w = nb[k][1];
      const nd = dist[u] + w;
      if (nd < dist[v]) { dist[v] = nd; prev[v] = u; open.push([nd + h(v), v]); }
    }
  }
  if (dist[t] === Infinity) return null;
  const pts = [];
  let c = t;
  while (c >= 0) { pts.push({ x: g.nodes[c].x, z: g.nodes[c].z }); c = prev[c]; }
  pts.reverse();
  return { pts, dist: dist[t], from: { x: g.nodes[s].x, z: g.nodes[s].z }, to: { x: g.nodes[t].x, z: g.nodes[t].z } };
}
