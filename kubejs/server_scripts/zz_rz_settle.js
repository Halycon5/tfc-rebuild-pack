// Merged settlement planner (overnight 2026-12-08/09): base planner with the build, scout and farm edits, then the four modules.
// The kitsune's own settlement planner, v2 (Milk 2026-12-09: "I want a system where they actually sprawl out and give themselves
// space for big functional buildings, and plan them out along roads with logistics in mind, then near the center have all their
// houses and important central buildings, like storages and kitchens, be mostly together"). v1 (2026-12-08) is zz_rz_settle.v1.js.
// Same rules as parked/settle-src/settle.py, the offline twin that checks them against the save files first. The rules are data:
// rz_teach/settlement.json. Loads after zz_rz_hearth.js (uses rzcGet, rzcWith, rzpBlockId, rzpNorm, rzhAct, $H* classes).
// What it does, in order:
//   survey  - ground height per column, under the trees too, and what covers it, 150 blocks round home
//   scout   - where to settle: open level ground scored by how near fresh water, the crop valley, wood and stone are
//   trunks  - roads from the square out to fresh water, the valley and the river; crossing forest costs more (felling)
//   lots    - the program in order: central buildings, a house for every kitsune, then the work buildings out along the roads;
//             every building faces a road one verge back: a road that is there, or a spur it lays to the nearest road
//   gate    - the torii over the busiest road where it enters the central block
//   phases  - each building and road carries the phase it is built in (settlement.json "phases")
// Commands are at the bottom (colony settle / settle_preview / settle_show / settle_clear / settle_status).

var RZS_TREE = /leaves|log|branch|roots|dynamictrees|dttfc|dtphc|^minecraft:(bamboo|vine|bamboo_sapling|bee_nest)$/
var RZS_GROUND = /^(tfc:(grass|dirt|clay_grass|clay|sand|rooted_dirt|grass_path)\/|minecraft:mud$|tfc:rock\/(raw|gravel)\/|rzpack:wild_crop\/)/
var RZS_OPENID = { 'minecraft:air': 1, 'minecraft:cave_air': 1, 'minecraft:short_grass': 1, 'minecraft:tall_grass': 1, 'minecraft:snow': 1 }
var RZS_OPENPRE = /^(tfc:plant\/|tfc:rock\/loose\/|tfc:wood\/twig\/|tfc:groundcover\/|tfc:wood\/fallen_leaves\/|tfc:ore\/small_|tfc:wild_crop\/|tfc:seaweed|tfc:dead_|minecraft:torch)|carpet|stained_glass/
var RZS_DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]], RZS_DN = ['north', 'east', 'south', 'west']
var RZS_WALLISH = { wall: 1, post: 1, wall_base: 1, door: 1, gate: 1, plinth: 1 }
var RZS_INF = 1000000000, RZS_TOPY = 70

function rzsArr(n, v) { var a = new Array(n); for (let i = 0; i < n; i++) a[i] = v; return a }
function rzsSgn(v) { return v > 0 ? 1 : v < 0 ? -1 : 0 }
function rzsRot(dx, dz, r) { for (let q = 0; q < ((r % 4) + 4) % 4; q++) { var t = dx; dx = -dz; dz = t } return [dx, dz] }
function rzsRotD(d, r) { var k = RZS_DN.indexOf(String(d)); return k < 0 ? d : RZS_DN[(k + r) % 4] }
function rzsList(L) {   // a plain JS array copy, by index: lists read back from the board are Java lists, which pass Array.isArray in KubeJS but have no slice/reverse
  var a = []; if (L == null) return a; var n = L.length != null ? Number(L.length) : Number(L.size())
  for (let i = 0; i < n; i++) { var p = L[i], q = []; var m = p.length != null ? Number(p.length) : Number(p.size()); for (let k = 0; k < m; k++) q.push(k < 3 ? Number(p[k]) : String(p[k])); a.push(q) }
  return a
}
function rzsOpen(id) { return !!RZS_OPENID[id] || RZS_OPENPRE.test(id) }
function rzsR3(s) { return Math.floor(s * 1000 + 0.5) / 1000 }   // rounded, so settle.py and the game break ties the same way

// ---- the job. KubeJS's Rhino runs this about 40 times slower than a browser would, so every long loop is a task that runs in
// slices of a few milliseconds per tick: the game never stalls, the kitsune just take a few minutes to scout and plan.
// A queue item is a stage (a function; it may return more items, which run before the rest) or a task:
//   rzsLoop(n, fn) calls fn(i) for i = 0..n-1;  rzsWhile(fn) calls fn() until it returns true.
var RZS_BUDGET = 15   // ms of planning per server tick
function rzsLoop(n, fn) { return { loop: true, n: n, i: 0, fn: fn } }
function rzsWhile(fn) { return { loop: true, n: -1, fn: fn } }
function rzsStep(J, deadline) {   // true when the queue is empty
  while (J.q.length) {
    var it = J.q[0]
    if (it == null) { J.q.shift(); continue }
    if (!it.loop) { J.q.shift(); var more = it() || []; J.q = more.concat(J.q); J.stages++; if (Date.now() > deadline) return false; continue }
    if (it.n < 0) { while (!it.fn()) { if (Date.now() > deadline) return false } }
    else { while (it.i < it.n) { it.fn(it.i++); if (Date.now() > deadline && it.i < it.n) return false } }
    J.q.shift(); if (Date.now() > deadline) return false
  }
  return true
}

// grid helpers as tasks (S.n x S.n, flat index i * n + j)
function rzsDilateT(S, m, r, out) {   // out := m grown by r in all 8 directions (square): along columns, then along rows
  var n = S.n, mid = new Array(n * n)
  if (r <= 0) return [rzsLoop(n * n, k => { out[k] = !!m[k] })]
  return [rzsLoop(n, j => { var cn = 0
      for (let i = 0; i < Math.min(n, r); i++) if (m[i * n + j]) cn++
      for (let i = 0; i < n; i++) { if (i + r < n && m[(i + r) * n + j]) cn++; if (i - r - 1 >= 0 && m[(i - r - 1) * n + j]) cn--; mid[i * n + j] = cn > 0 } }),
    rzsLoop(n, i => { var cnt = 0
      for (let j = 0; j < Math.min(n, r); j++) if (mid[i * n + j]) cnt++
      for (let j = 0; j < n; j++) { if (j + r < n && mid[i * n + j + r]) cnt++; if (j - r - 1 >= 0 && mid[i * n + j - r - 1]) cnt--; out[i * n + j] = cnt > 0 } })]
}
var RZS_CH = 128   // cells per step of a grid loop
function rzsCellsT(N, fn, ch) { ch = ch || RZS_CH; return rzsLoop(Math.ceil(N / ch), q => { var e = Math.min(N, (q + 1) * ch); for (let k = q * ch; k < e; k++) fn(k) }) }
function rzsPrefixT(S, val, P) {   // P := 2D running sum of val(k), (n+1) x (n+1); cell by cell in row order
  var n = S.n, w = n + 1, row = 0
  for (let j = 0; j < w; j++) P[j] = 0
  return [rzsCellsT(n * n, k => { var i = Math.floor(k / n), j = k % n; if (j == 0) { row = 0; P[(i + 1) * w] = 0 }
    row += val(k); P[(i + 1) * w + j + 1] = P[i * w + j + 1] + row })]
}
function rzsSum(S, P, i1, j1, i2, j2) { var w = S.n + 1; return P[(i2 + 1) * w + j2 + 1] - P[i1 * w + j2 + 1] - P[(i2 + 1) * w + j1] + P[i1 * w + j1] }
function rzsMapT(S, out, fn) { return [rzsCellsT(S.n * S.n, k => { out[k] = fn(k) })] }
function rzsBfsT(S, src, pass, D) {   // D := 4-way steps from the nearest source over passable cells (RZS_INF where none reach)
  var n = S.n, q = [], h = 0
  return [rzsCellsT(n * n, k => { if (src[k]) { D[k] = 0; q.push(k) } else D[k] = RZS_INF }),
    rzsWhile(() => { for (let c = 0; c < 100 && h < q.length; c++) { var k = q[h++], i = Math.floor(k / n), j = k % n, d = D[k] + 1
        for (let e = 0; e < 4; e++) { var a = i + RZS_DIRS[e][0], b = j + RZS_DIRS[e][1]; if (a < 0 || b < 0 || a >= n || b >= n) continue
          var kk = a * n + b; if (pass[kk] && D[kk] > d) { D[kk] = d; q.push(kk) } } }
      return h >= q.length })]
}
function rzsDt1(f, n) {   // 1D squared distance transform (Felzenszwalb and Huttenlocher), same as settle.py _dt1
  var d = new Array(n), v = new Array(n), z = new Array(n + 1), k = 0, s = 0; v[0] = 0; z[0] = -1e30; z[1] = 1e30
  for (let q = 1; q < n; q++) {
    for (;;) { s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); if (s <= z[k]) { k--; continue } break }
    k++; v[k] = q; z[k] = s; z[k + 1] = 1e30 }
  k = 0
  for (let q = 0; q < n; q++) { while (z[k + 1] < q) k++; d[q] = (q - v[k]) * (q - v[k]) + f[v[k]] }
  return d
}
function rzsEdtT(S, src, out) {   // out := straight-line distance to the nearest source cell (rows, then columns); 1e6 where none
  var n = S.n, g = new Array(n)
  return [rzsLoop(n, i => { var row = new Array(n); for (let j = 0; j < n; j++) row[j] = src[i * n + j] ? 0 : 1e20; g[i] = rzsDt1(row, n) }),
    rzsLoop(n, j => { var col = new Array(n); for (let i = 0; i < n; i++) col[i] = g[i][j]; var dd = rzsDt1(col, n)
      for (let i = 0; i < n; i++) out[i * n + j] = dd[i] < 1e19 ? Math.sqrt(dd[i]) : 1e6 })]
}

// ---- roads: Dijkstra over (cell, heading), 4-way steps; a step costs 1 + climb + felling, a turn costs extra. A task; calls done(path or null).
// Ties break on (cost, i, j, heading) like Python's heapq, so the game and settle.py lay the same road.
function rzsRouteT(S, walk, start, goals, turn, tree, done) {
  var n = S.n, heap = [], dist = {}, prev = {}, pops = 0
  var lt = (p, q) => p[0] < q[0] || (p[0] == q[0] && (p[1] < q[1] || (p[1] == q[1] && (p[2] < q[2] || (p[2] == q[2] && p[3] < q[3])))))
  var push = e => { heap.push(e); var i = heap.length - 1; while (i > 0) { var p = (i - 1) >> 1; if (!lt(heap[i], heap[p])) break; var t = heap[p]; heap[p] = heap[i]; heap[i] = t; i = p } }
  var pop = () => { var top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; var i = 0; for (;;) { var l = 2 * i + 1, r = l + 1, m = i
      if (l < heap.length && lt(heap[l], heap[m])) m = l; if (r < heap.length && lt(heap[r], heap[m])) m = r; if (m == i) break; var t = heap[m]; heap[m] = heap[i]; heap[i] = t; i = m } } return top }
  var key = (i, j, hd) => (i * n + j) * 5 + hd + 1
  dist[key(start[0], start[1], -1)] = 0; push([0, start[0], start[1], -1])
  return rzsWhile(() => {
    for (let q = 0; q < 40; q++) {
      if (!heap.length || pops++ > 600000) { done(null); return true }
      var e = pop(), d = e[0], i = e[1], j = e[2], hd = e[3]
      if ((dist[key(i, j, hd)] == null ? 1e18 : dist[key(i, j, hd)]) < d) continue
      if (goals[i * n + j]) { var path = [[i, j]], s = key(i, j, hd); while (prev[s] != null) { s = prev[s]; var c = Math.floor(s / 5); path.push([Math.floor(c / n), c % n]) } done(path.reverse()); return true }
      for (let k = 0; k < 4; k++) {
        var a = i + RZS_DIRS[k][0], b = j + RZS_DIRS[k][1]; if (a < 0 || b < 0 || a >= n || b >= n || !(walk[a * n + b] || goals[a * n + b])) continue
        var rise = Math.abs(S.h[a * n + b] - S.h[i * n + j]), nd = d + 1 + 4 * rise + 150 * rise * rise + (hd != -1 && hd != k ? turn : 0) + (S.tree[a * n + b] ? tree : 0), kk = key(a, b, k)
        if (dist[kk] == null || nd < dist[kk]) { dist[kk] = nd; prev[kk] = key(i, j, hd); push([nd, a, b, k]) }
      }
    }
    return false })
}

// ---- the plan as a job: rzsPlanJob(server) -> J; rzsStep(J, deadline) until it returns true; then J.P is the plan
function rzsPlanJob(server) {
  var J = { q: [], stages: 0, t0: Date.now(), P: null, phase: 'survey' }
  var c = rzcGet(), rules = rzpNorm(JsonIO.read('rz_teach/settlement.json'))
  if (!rules) throw 'no rz_teach/settlement.json'
  RZS_TOPY = Number(rules.survey_top || 70)
  var home = c.places.home, lv = server.overworld(), RR = Number(rules.survey_r), n = 2 * RR + 1, NN = n * n
  var S = J.S = { n: n, x0: home.x - RR, z0: home.z - RR, h: new Array(NN), kind: new Array(NN), id: new Array(NN), gid: new Array(NN), reserved: new Array(NN), tree: new Array(NN), land: new Array(NN), open: new Array(NN) }
  var st = rules.street, pr = Number(rules.plaza.r), lot = rules.lot, verge = Number(lot.verge), maxstep = Number(lot.max_step), coreR = Number(rules.core_r)
  var res = {}, dist = {}, pl = null, problems = [], todo = [], placed = [], roads = []
  var net = rzsArr(NN, false), owner = rzsArr(NN, -1), taken = rzsArr(NN, false), walk = new Array(NN)
  var A = new Array(NN), B = new Array(NN), C = new Array(NN), ND = new Array(NN), blocked = new Array(NN)
  var W1 = (n + 1) * (n + 1), PB = new Array(W1), PT = new Array(W1), PH = new Array(W1), PH2 = new Array(W1)
  var bps = null, lay = null
  // scout workstream (zz_rz_settle_scout.js): the planner's context for the scouting, lot and wall stages
  var resD = {}
  var K = J.K = { J: J, c: c, rules: rules, S: S, home: home, lv: lv, RR: RR, st: st, pr: pr, lot: lot, verge: verge, maxstep: maxstep, coreR: coreR,
    res: res, dist: dist, problems: problems, placed: placed, roads: roads, net: net, owner: owner, taken: taken, walk: walk,
    B: B, C: C, ND: ND, PT: PT, PH: PH, PH2: PH2, W1: W1, resD: resD, resDT: r => resDT(r), walkCut: (a, b, c2, d) => rzsWalkCut(a, b, c2, d),
    addRoad: (p, nm, ph, rt, to) => addRoad(p, nm, ph, rt, to), rootOf: k => rootOf(k), gateOld: t => rzsGate(t), pl: null, settle: null }
  J.q.push(() => { J.phase = 'scouting'; return rzssScoutT(K) })   // walks legs from home, then moves the survey window onto the spot
  // 1. survey: down each column from the top to the first block that is not open air or plants (top), then past trees (ground)
  J.q.push(rzsLoop(Math.ceil(NN / 16), q => { for (let k = q * 16; k < Math.min(NN, q * 16 + 16); k++) {
    var i = Math.floor(k / n), j = k % n, x = S.x0 + i, z = S.z0 + j, ty = null, tid = null, gy = null, gid = null
    for (let y = Math.min(RZS_TOPY, lv.getHeight($HHeightmap.WORLD_SURFACE, x, z) - 1); y >= 0; y--) { var id = rzpBlockId(lv, x, y, z); if (rzsOpen(id)) continue
      if (ty == null) { ty = y; tid = id } if (!RZS_TREE.test(id)) { gy = y; gid = id; break } }
    S.reserved[k] = false
    if (ty == null) { S.kind[k] = 'void'; S.h[k] = -999; S.id[k] = ''; S.gid[k] = ''; continue }
    if (gy == null) { gy = ty; gid = tid }
    S.id[k] = tid; S.gid[k] = gid
    if (/water/.test(tid) || /:ice$/.test(tid)) { S.kind[k] = 'water'; S.h[k] = ty }
    else if (RZS_TREE.test(tid)) { S.kind[k] = RZS_GROUND.test(gid) ? 'tree' : /water/.test(gid) ? 'water' : 'built'; S.h[k] = gy }
    else { S.kind[k] = RZS_GROUND.test(tid) ? 'ground' : 'built'; S.h[k] = ty } } }))
  J.q.push(() => {
    ;(rules.reserved || []).forEach(rv => { var b = rv.box
      for (let x = b[0]; x <= b[2]; x++) for (let z = b[1]; z <= b[3]; z++) { var i = x - S.x0, j = z - S.z0; if (i >= 0 && j >= 0 && i < n && j < n) S.reserved[i * n + j] = true } })
    return rzsMapT(S, S.tree, k => S.kind[k] == 'tree').concat(rzsMapT(S, S.land, k => S.kind[k] == 'ground' || S.kind[k] == 'tree'), rzsMapT(S, S.open, k => S.kind[k] == 'ground'))
  })
  // 2. resources and how far every cell is from each
  J.q.push(() => { J.phase = 'scout'; return Object.keys(rules.resources).map(name => () => {
    var a = rules.resources[name], m = new Array(NN), mt = String(a.match), out = []
    if (mt == '@tree') out.push(rzsMapT(S, m, k => S.tree[k])[0])
    else if (mt == '@highest') { var hb = [-1, -999]
      out.push(rzsCellsT(NN, k => { m[k] = false; if (S.land[k] && S.h[k] > hb[1]) { hb[1] = S.h[k]; hb[0] = k } }))
      out.push(() => { var i = Math.floor(hb[0] / n), j = hb[0] % n
        for (let a2 = Math.max(0, i - 3); a2 <= Math.min(n - 1, i + 3); a2++) for (let b2 = Math.max(0, j - 3); b2 <= Math.min(n - 1, j + 3); b2++) m[a2 * n + b2] = S.land[a2 * n + b2] }) }
    else { var rx = new RegExp(mt); out.push(rzsMapT(S, m, k => rx.test(S.id[k]) || rx.test(S.gid[k] || ''))[0]) }
    if (name == 'forest') out.push(() => { var P = new Array(W1), keep = rzsArr(NN, false)
      return rzsPrefixT(S, k => m[k] ? 1 : 0, P).concat([rzsLoop(Math.ceil(n / 8), ti => { var i = ti * 8
        for (let j = 0; j < n; j += 8) {
          var a1 = Math.max(0, i - 4), b1 = Math.max(0, j - 4), a2 = Math.min(n - 1, i + 11), b2 = Math.min(n - 1, j + 11)
          if (rzsSum(S, P, a1, b1, a2, b2) >= 60) for (let p = i; p < Math.min(n, i + 8); p++) for (let q = j; q < Math.min(n, j + 8); q++) keep[p * n + q] = true } }),
        rzsCellsT(NN, k => { m[k] = m[k] && keep[k] })]) })
    var any = [false]
    out.push(rzsCellsT(NN, k => { if (m[k]) any[0] = true }))
    out.push(() => { if (!any[0]) return; res[name] = m; dist[name] = new Array(NN); return rzsEdtT(S, m, dist[name]) })
    return out }) })
  // 3. scout: the square goes on open level ground (within 1) off the reserved boxes (+2), scored by what is within reach
  J.q.push(() => rzsDilateT(S, S.reserved, 2, A).concat(rzsPrefixT(S, k => (S.open[k] && !A[k]) ? 0 : 1, PB)))
  J.q.push(() => { var w = rzssPlazaWeights(K), cen = rzssCentre(K), hi = cen.x - S.x0, hj = cen.z - S.z0, best = [Infinity, -1, -1], keys = Object.keys(w).filter(k => k != 'why')
    var m2 = n - 2 * pr
    return [rzsCellsT(m2 * m2, q => { var ci = Math.floor(q / m2) + pr, cj = q % m2 + pr
      { if (rzsSum(S, PB, ci - pr, cj - pr, ci + pr, cj + pr)) return
        var mx = -1e9, mn = 1e9; for (let a = ci - pr; a <= ci + pr; a++) for (let b = cj - pr; b <= cj + pr; b++) { var hh = S.h[a * n + b]; if (hh > mx) mx = hh; if (hh < mn) mn = hh }
        if (mx - mn > 1) return
        var s = Number(w.home || 0) * Math.sqrt((ci - hi) * (ci - hi) + (cj - hj) * (cj - hj))
        keys.forEach(k => { if (dist[k]) s = s + Number(w[k]) * dist[k][ci * n + cj] })
        if (s < best[0]) best = [s, ci, cj] } }, 32), () => { if (best[1] < 0) throw 'no open level square to settle on'; pl = [best[1], best[2]]; K.pl = pl }] })
  // the camp fire in the square, the square in the road network
  J.q.push(() => rzssLoadBpsT(rules, (b, l) => { bps = b; lay = l }))   // in steps, only the blueprints the program names (zz_rz_settle_scout.js)
  J.q.push(() => {
    todo = rzsProgram(rules, c, bps, lay)
    for (let i = pl[0] - pr; i <= pl[0] + pr; i++) for (let j = pl[1] - pr; j <= pl[1] + pr; j++) net[i * n + j] = true
    var fire = todo.filter(t => t.purpose == 'centre_fire')[0]
    if (fire) { var gt = rzsTurned(fire.g, 0), bb = gt.bb, oi = pl[0] - Math.floor((bb[0] + bb[2]) / 2), oj = pl[1] - Math.floor((bb[1] + bb[3]) / 2), X = oi + S.x0, Z = oj + S.z0, y = S.h[pl[0] * n + pl[1]]
      placed.push({ id: fire.id, bp: fire.bp, purpose: 'centre_fire', phase: fire.phase, kitsune: null, site: { x: X, y: y, z: Z }, rot: 0, front: gt.front, door: null,
        mid: { x: X + Math.floor((bb[0] + bb[2]) / 2), y: y + 1, z: Z + Math.floor((bb[1] + bb[3]) / 2) }, box: [X + bb[0], Z + bb[1], X + bb[2], Z + bb[3]],
        pad: { y: y, earth: 0, level: [] }, fell: 0, path: [], road: null, score: 0, c: pl, why: String(rules.purposes.centre_fire.why || '') }) }
    if (typeof rzbGenStages == 'function') return rzbGenStages(todo)   // zz_rz_settle_build.js: one stage per generated building, before the lots
  })
  function resDT(r) { if (resD[r]) return []; resD[r] = new Array(NN); return rzsDilateT(S, S.reserved, r, resD[r]) }   // the reserved boxes grown by r, made once
  function walkableT(out) {   // land, off the reserved boxes (+ half a road + 1), not on or next to a lot (kept up as lots are taken: rzsWalkCut)
    var r = 1 + Math.floor(Number(st.width) / 2)
    return resDT(r).concat([() => rzsDilateT(S, taken, 1, B).concat(rzsMapT(S, out, k => S.land[k] && !resD[r][k] && !B[k]))])
  }
  function rzsWalkCut(i1, j1, i2, j2) { for (let i = Math.max(0, i1 - 1); i <= Math.min(n - 1, i2 + 1); i++) for (let j = Math.max(0, j1 - 1); j <= Math.min(n - 1, j2 + 1); j++) walk[i * n + j] = false }
  function addRoad(path, name, phase, root, to) {
    var rid = roads.length, r = Math.floor(Number(st.width) / 2)
    path.forEach(q => { for (let a = Math.max(0, q[0] - r); a <= Math.min(n - 1, q[0] + r); a++) for (let b = Math.max(0, q[1] - r); b <= Math.min(n - 1, q[1] + r); b++) { var k = a * n + b; if (!net[k]) { net[k] = true; owner[k] = rid } } })
    roads.push({ name: name, phase: phase, root: root == null ? rid : root, to: to, path: path, serves: 0 }); return rid
  }
  var rootOf = k => owner[k] < 0 ? null : roads[owner[k]].root
  // 4. trunks: the roads out to what they need every day, nearest first; each from its shore to the network so far
  J.q.push(() => { J.phase = 'roads'; return walkableT(walk).concat([() => {
    var names = []; for (let q = 0; q < rules.trunks.length; q++) names.push(String(rules.trunks[q]))   // a plain loop: .map().slice().sort() on it came back empty in game
    names.sort((p, q) => (dist[p] ? dist[p][pl[0] * n + pl[1]] : 1e9) - (dist[q] ? dist[q][pl[0] * n + pl[1]] : 1e9))
    return names.filter(nm => res[nm]).map(nm => () => { var bk = [-1, Infinity]
      return rzsDilateT(S, res[nm], 2, C).concat([rzsCellsT(NN, k => { if (C[k] && walk[k] && !net[k]) { var i = Math.floor(k / n), j = k % n, d = Math.sqrt((i - pl[0]) * (i - pl[0]) + (j - pl[1]) * (j - pl[1])); if (d < bk[1]) { bk[1] = d; bk[0] = k } } }), () => {
      var bk0 = bk[0]; if (bk0 < 0) { problems.push('no shore at ' + nm); return }
      return [rzsRouteT(S, walk, [Math.floor(bk0 / n), bk0 % n], net, Number(st.turn), Number(st.tree), p => {
        if (!p) { problems.push('no road to ' + nm); return } addRoad(p.reverse(), 'trunk_' + nm, 2, null, nm) })] }]) })
  }]) })
  // 5. lots, in the program's order
  J.q.push(() => { J.phase = 'lots'; return rzsPrefixT(S, k => S.tree[k] ? 1 : 0, PT).concat(rzsPrefixT(S, k => S.h[k], PH), rzsPrefixT(S, k => S.h[k] * S.h[k], PH2),
    todo.filter(t => t.purpose != 'centre_fire' && t.purpose != 'gate').map(t => () => rzssLotT(K, t))) })
  function rzsLotT(t) {
    var pu = (rules.purposes || {})[t.purpose] || {}, g = t.g, gap = pu.gap != null ? Number(pu.gap) : Number(lot.gap), ring = pu.ring || [0, 999], best = null
    var NEAR = Object.keys(pu.near || {}).map(k => [k, Number(pu.near[k]), k == 'plaza' || dist[k] ? null : placed.filter(p => p.purpose == k).map(p => p.c)])
    var FAR = []; Object.keys(pu.far || {}).forEach(k => placed.filter(p => p.purpose == k).forEach(p => FAR.push([Number(pu.far[k]), p.c])))
    var tasks = resDT(gap).concat(rzsDilateT(S, taken, gap, B), rzsDilateT(S, net, verge, C),
      [() => rzsPrefixT(S, k => (!S.land[k] || resD[gap][k] || B[k] || C[k]) ? 1 : 0, PB)], [() => rzsBfsT(S, net, walk, ND)])
    ;[0, 1, 2, 3].forEach(r => {   // a function per turn: Rhino's for-let does not give each pass its own r for the closures below
      var gt = rzsTurned(g, r), bb = gt.bb, w = bb[2] - bb[0], d = bb[3] - bb[1], area = (w + 1) * (d + 1)
      if (w + 1 >= n || d + 1 >= n) return
      var k0 = RZS_DN.indexOf(gt.front), dx = RZS_DIRS[k0][0], dz = RZS_DIRS[k0][1], door = gt.door
      var e = [door[1] - bb[1], bb[2] - door[0], bb[3] - door[1], door[0] - bb[0]][k0], fdi = -bb[0] + door[0] + dx * (e + verge + 1), fdj = -bb[1] + door[1] + dz * (e + verge + 1)
      // only lots whose middle can sit in the ring: a box round the square
      var lo1 = Math.max(0, Math.floor(pl[0] - ring[1] - w / 2) - 1), hi1 = Math.min(n - 1 - w, Math.ceil(pl[0] + ring[1] - w / 2) + 1)
      var lo2 = Math.max(0, Math.floor(pl[1] - ring[1] - d / 2) - 1), hi2 = Math.min(n - 1 - d, Math.ceil(pl[1] + ring[1] - d / 2) + 1)
      var heap = []
      var lt = (p, q) => p[0] < q[0] || (p[0] == q[0] && p[1] < q[1])
      var push = it => { heap.push(it); var i = heap.length - 1; while (i > 0) { var p = (i - 1) >> 1; if (!lt(heap[i], heap[p])) break; var tt = heap[p]; heap[p] = heap[i]; heap[i] = tt; i = p } }
      var pop = () => { var top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; var i = 0; for (;;) { var l = 2 * i + 1, rr = l + 1, m = i
          if (l < heap.length && lt(heap[l], heap[m])) m = l; if (rr < heap.length && lt(heap[rr], heap[m])) m = rr; if (m == i) break; var tt = heap[m]; heap[m] = heap[i]; heap[i] = tt; i = m } } return top }
      var nj = Math.max(0, hi2 - lo2 + 1), nq = Math.ceil(nj / 16)   // 16 lots a step, row by row
      tasks.push(rzsLoop(Math.max(0, hi1 - lo1 + 1) * nq, q => { var i1 = lo1 + Math.floor(q / nq), j0 = lo2 + (q % nq) * 16
        for (let j1 = j0; j1 <= Math.min(hi2, j0 + 15); j1++) {
          var cx = i1 + w / 2, cz = j1 + d / 2, rp = Math.sqrt((cx - pl[0]) * (cx - pl[0]) + (cz - pl[1]) * (cz - pl[1]))
          if (rp < ring[0] || rp > ring[1]) continue
          if (rzsSum(S, PB, i1, j1, i1 + w, j1 + d)) continue
          var fi = i1 + fdi, fj = j1 + fdj; if (fi < 0 || fj < 0 || fi >= n || fj >= n) continue
          var nd = ND[fi * n + fj]; if (nd >= RZS_INF) continue
          var ci = Math.min(n - 1, Math.max(0, Math.floor(cx + 0.5))), cj = Math.min(n - 1, Math.max(0, Math.floor(cz + 0.5))), s = 0
          for (let a = 0; a < NEAR.length; a++) { var nk = NEAR[a][0], wt = NEAR[a][1]
            if (nk == 'plaza') s += wt * rp
            else if (dist[nk]) s += wt * dist[nk][ci * n + cj]
            else { var ps = NEAR[a][2]; if (ps.length) { var md = 1e18; for (let b = 0; b < ps.length; b++) { var dd = Math.sqrt((cx - ps[b][0]) * (cx - ps[b][0]) + (cz - ps[b][1]) * (cz - ps[b][1])); if (dd < md) md = dd } s += wt * md } } }
          for (let a = 0; a < FAR.length; a++) { var p = FAR[a][1], df = Math.sqrt((cx - p[0]) * (cx - p[0]) + (cz - p[1]) * (cz - p[1])); s += 30 * Math.max(0, FAR[a][0] - df) }
          s += Number(lot.tree_cost) * rzsSum(S, PT, i1, j1, i1 + w, j1 + d)
          var mh = rzsSum(S, PH, i1, j1, i1 + w, j1 + d) / area, spread = Math.sqrt(Math.max(0, rzsSum(S, PH2, i1, j1, i1 + w, j1 + d) / area - mh * mh))
          s += Number(lot.earth_cost) * spread * area
          s += Number(lot.spur_cost) * nd
          s = rzsR3(s)
          if (best && s >= best[0]) continue
          push([s, i1 * (n - d) + j1, i1, j1, fi, fj]) } }))
      tasks.push(rzsWhile(() => {   // best first: the exact pad must hold
        for (let c2 = 0; c2 < 4; c2++) {
          if (!heap.length) return true
          var it = pop(); if (best && it[0] >= best[0]) return true
          var i1 = it[2], j1 = it[3], hs = []
          for (let i = i1; i <= i1 + w; i++) for (let j = j1; j <= j1 + d; j++) hs.push(S.h[i * n + j])
          var so = hs.slice().sort((p, q) => p - q), y = so.length % 2 ? so[(so.length - 1) / 2] : Math.floor((so[so.length / 2 - 1] + so[so.length / 2]) / 2), mx = 0, ea = 0
          hs.forEach(v => { mx = Math.max(mx, Math.abs(v - y)); ea += Math.abs(v - y) })
          if (mx <= maxstep) { best = [it[0], i1 - bb[0], j1 - bb[1], r, [y, ea], gt, [it[4], it[5]]]; return true } }
        return false }))
    })
    tasks.push(() => {
      if (!best) { problems.push(t.id + ' (' + t.purpose + '): no lot in its ring that a road can reach'); return }
      var oi = best[1], oj = best[2], r = best[3], py = best[4][0], gt = best[5], bb = gt.bb, front = best[6]
      for (let i = oi + bb[0]; i <= oi + bb[2]; i++) for (let j = oj + bb[1]; j <= oj + bb[3]; j++) taken[i * n + j] = true
      rzsWalkCut(oi + bb[0], oj + bb[1], oi + bb[2], oj + bb[3])
      var k0 = RZS_DN.indexOf(gt.front), dx = RZS_DIRS[k0][0], dz = RZS_DIRS[k0][1], di = oi + gt.door[0], dj = oj + gt.door[1], walkP = [], a = di + dx, b = dj + dz
      while (!(a == front[0] && b == front[1]) && a >= 0 && b >= 0 && a < n && b < n) { if (!taken[a * n + b]) walkP.push([a + S.x0, b + S.z0, S.h[a * n + b]]); a += dx; b += dz }
      var X = oi + S.x0, Z = oj + S.z0, level = [], fell = 0
      for (let i = oi + bb[0]; i <= oi + bb[2]; i++) for (let j = oj + bb[1]; j <= oj + bb[3]; j++) { if (S.h[i * n + j] != py) level.push([i + S.x0, j + S.z0, S.h[i * n + j]]); if (S.tree[i * n + j]) fell++ }
      var B0 = { id: t.id, bp: t.bp, purpose: t.purpose, phase: t.phase, kitsune: t.kitsune, site: { x: X, y: py, z: Z }, rot: r, front: gt.front, door: [di + S.x0, py + 1, dj + S.z0],
                 mid: { x: X + Math.floor((bb[0] + bb[2]) / 2), y: py + 1, z: Z + Math.floor((bb[1] + bb[3]) / 2) }, box: [X + bb[0], Z + bb[1], X + bb[2], Z + bb[3]],
                 pad: { y: py, earth: best[4][1], level: level }, fell: fell, path: walkP, road: null, score: Math.round(best[0] * 10) / 10,
                 c: [oi + (bb[0] + bb[2]) / 2, oj + (bb[1] + bb[3]) / 2], why: String(pu.why || '') }
      placed.push(B0)
      var fk = front[0] * n + front[1]
      if (net[fk]) { var root = rootOf(fk); if (root != null) roads[root].serves++; return }
      return [rzsRouteT(S, walk, front, net, Number(st.turn), Number(st.tree), p => {
          if (!p) { problems.push(t.id + ': spur failed'); return }
          var root = rootOf(p[p.length - 1][0] * n + p[p.length - 1][1])
          var rid = addRoad(p.reverse(), 'road_' + t.id, t.road_phase, root, t.id); B0.road = roads[rid].name
          if (root != null) roads[root].serves++ })]
    })
    return tasks
  }
  function rzsGate(t) {   // over the trunk that serves the most buildings, where it crosses the edge of the central block, facing out along it
    var g = t.g, trunks = roads.filter((r, k) => r.root == k && /^trunk/.test(r.name)).map((r, k) => [r, k]).sort((p, q) => q[0].serves - p[0].serves || p[1] - q[1]).map(p => p[0])
    for (let ti = 0; ti < trunks.length; ti++) { var tr = trunks[ti], p = tr.path
      for (let k = 1; k < p.length - 1; k++) {
        if (Math.sqrt((p[k][0] - pl[0]) * (p[k][0] - pl[0]) + (p[k][1] - pl[1]) * (p[k][1] - pl[1])) < coreR) continue
        var di = rzsSgn(p[k + 1][0] - p[k - 1][0]), dj = rzsSgn(p[k + 1][1] - p[k - 1][1]); if (di && dj) continue
        var kd = 0; for (let e = 0; e < 4; e++) if (RZS_DIRS[e][0] == di && RZS_DIRS[e][1] == dj) kd = e
        for (let r = 0; r < 4; r++) { var gt = rzsTurned(g, r); if (!gt.front || RZS_DN.indexOf(gt.front) % 2 != kd % 2) continue
          var bb = gt.bb, mx = Math.floor((bb[0] + bb[2]) / 2), mz = Math.floor((bb[1] + bb[3]) / 2), oi = p[k][0] - mx, oj = p[k][1] - mz, ok = true
          gt.base.forEach(q => { var a = oi + q[0], b = oj + q[1]; if (!ok) return; if (a < 0 || b < 0 || a >= n || b >= n || !S.land[a * n + b] || taken[a * n + b]) ok = false })
          if (!ok) continue
          var X = oi + S.x0, Z = oj + S.z0, y = S.h[p[k][0] * n + p[k][1]]
          gt.base.forEach(q => { taken[(oi + q[0]) * n + oj + q[1]] = true })
          placed.push({ id: t.id, bp: t.bp, purpose: 'gate', phase: t.phase, kitsune: null, site: { x: X, y: y, z: Z }, rot: r, front: gt.front, door: null,
            mid: { x: X + mx, y: y + 1, z: Z + mz }, box: [X + bb[0], Z + bb[1], X + bb[2], Z + bb[3]], pad: { y: y, earth: 0, level: [] }, fell: 0, path: [], road: tr.name,
            score: 0, c: [oi + mx, oj + mz], why: String(rules.purposes.gate.why || '') + ' (the road to ' + tr.to + ')' })
          return }
        break } }
    problems.push('gate: no trunk crosses the edge of the central block')
  }
  // 5b. fields and the aqueduct (zz_rz_settle_farm.js)
  J.q.push(() => { J.ctx = { S: S, net: net, owner: owner, taken: taken, walk: walk, roads: roads, placed: placed, problems: problems, res: res, dist: dist, rules: rules, pl: pl, addRoad: addRoad, walkCut: rzsWalkCut, rootOf: rootOf }
    return typeof rzsFarmStage == 'function' ? rzsFarmStage(J) : null })
  // 5c. the wall round the lots, yards and fields, then the torii at its main gate (zz_rz_settle_scout.js)
  J.q.push(() => { J.phase = 'wall'; return [() => rzssWallPassT(K, J)].concat(todo.filter(t => t.purpose == 'gate').map(t => () => rzssToriiT(K, t))) })
  // 6. the plan
  var rs = {}, X = p => [p[0] + S.x0, p[1] + S.z0]
  J.q.push(() => Object.keys(res).map(k => { var m = res[k], bk = [-1, Infinity]
    return [rzsCellsT(NN, kk => { if (m[kk]) { var i = Math.floor(kk / n), j = kk % n, d = Math.sqrt((i - pl[0]) * (i - pl[0]) + (j - pl[1]) * (j - pl[1])); if (d < bk[1]) { bk[1] = d; bk[0] = kk } } }),
      () => { rs[k] = X([Math.floor(bk[0] / n), bk[0] % n]) }] }).reduce((p, q) => p.concat(q), []))
  var kinds = {}
  J.q.push(rzsCellsT(NN, k => { kinds[S.kind[k]] = (kinds[S.kind[k]] || 0) + 1 }))
  J.q.push(() => {
    J.dbg = { kinds: kinds, resources: Object.keys(res), x0: S.x0, z0: S.z0 }
    J.P = { format: 2, made: Math.round(server.tickCount / 20), home: home, plaza: { at: X(pl), r: pr, y: S.h[pl[0] * n + pl[1]] }, core_r: coreR, phases: rules.phases, resources: rs,
            roads: roads.map(rd => ({ name: rd.name, phase: rd.phase, to: rd.to, width: Number(st.width), path: rd.path.map(q => X(q).concat([S.h[q[0] * n + q[1]]])) })),
            buildings: placed.map(b => { var o = Object.assign({}, b); delete o.c; delete o.fr; return o }),   // the wall pieces join in the last stage (rzssWallFinalT)
            scouting: K.scout, wall: null, window: [S.x0, S.z0, S.x0 + n - 1, S.z0 + n - 1], problems: problems, farm: J.farm || null, ms: Date.now() - J.t0 }
  })
  return J
}

// ---- the program: what to build, for whom, in which phase (settlement.json "program"; "per": "kitsune" = one each)
function rzsProgram(rules, c, bps, lay) {
  var out = [], names = Object.keys(c.members).map(id => String(c.members[id].name))
  rules.program.forEach(p => {
    var per = p.per == 'kitsune', cnt = per ? names.length : Number(p.count || 1)
    for (let k = 0; k < cnt; k++) {
      var g = null, bp = null, gen = null
      if (p.zone) g = rzsZoneGeometry(Number(p.zone[0]), Number(p.zone[1]))
      else if (p.gen) { gen = rzbProgramArgs(p, k, c); bp = gen.name }   // zz_rz_settle_build.js: made in its own stage (rzbGenStages), g filled there
      else { bp = Array.isArray(p.bp) ? String(p.bp[k % p.bp.length]) : String(p.bp)
        var b = bps[bp]; if (!b || !b.cells || !b.cells.length || Array.isArray(b.cells[0])) continue
        g = rzsGeometry(bp, b, lay) }
      out.push({ id: String(p.id) + (per ? '_' + names[k].toLowerCase() : cnt > 1 ? '_' + (k + 1) : ''), purpose: String(p.purpose), bp: bp, g: g,
                 phase: Number(p.phase), road_phase: Number(p.road_phase != null ? p.road_phase : p.phase), kitsune: per ? names[k] : null, gen: gen })
    }
  })
  return out
}

// ---- blueprints: footprint, ground footprint, door and front (the side the door is on)
function rzsGeometry(name, bp, lay) {
  var cells = bp.cells, seen = {}, foot = [], bb = [1e9, 1e9, -1e9, -1e9]
  cells.forEach(c => { var k = c.dx + ',' + c.dz; if (seen[k]) return; seen[k] = 1; foot.push([c.dx, c.dz])
    bb[0] = Math.min(bb[0], c.dx); bb[1] = Math.min(bb[1], c.dz); bb[2] = Math.max(bb[2], c.dx); bb[3] = Math.max(bb[3], c.dz) })
  var L = null; ((lay && lay.buildings) || []).forEach(b => { if (String(b.name) == name) L = b })
  var door = null, front = bp.front ? String(bp.front) : null
  var dc = cells.filter(c => c.role == 'door')
  if (dc.length) door = [dc[0].dx, dc[0].dz]
  else if (L && L.spots && L.spots.door && L.site) { var d = L.spots.door[0]; door = [d[0] - L.site[0], d[2] - L.site[2]] }
  if (L && L.front && RZS_DN.indexOf(String(L.front)) >= 0 && !front) front = String(L.front)
  if (door && Math.min(door[0] - bb[0], bb[2] - door[0], door[1] - bb[1], bb[3] - door[1]) > 1) door = null   // a hatch in the middle
  var walls = {}; cells.forEach(c => { if (RZS_WALLISH[c.role] && (c.dy == 1 || c.dy == 2)) walls[c.dx + ',' + c.dz] = [c.dx, c.dz] })
  var W = Object.keys(walls).map(k => walls[k])
  if (!door && RZS_DN.indexOf(front) >= 0 && W.length) {
    var k = RZS_DN.indexOf(front), ew = k == 1 || k == 3
    var side = ew ? (k == 1 ? Math.max.apply(null, W.map(w => w[0])) : Math.min.apply(null, W.map(w => w[0]))) : (k == 2 ? Math.max.apply(null, W.map(w => w[1])) : Math.min.apply(null, W.map(w => w[1])))
    var line = W.filter(w => (ew ? w[0] : w[1]) == side).map(w => ew ? w[1] : w[0]), lo = ew ? bb[1] : bb[0], hi = ew ? bb[3] : bb[2], mid = (lo + hi) / 2, g = null
    for (let v = lo; v <= hi; v++) if (line.indexOf(v) < 0 && (g == null || Math.abs(v - mid) < Math.abs(g - mid))) g = v
    if (g == null) g = Math.floor(mid)
    door = ew ? [side, g] : [g, side]
  }
  if (!door && RZS_DN.indexOf(front) >= 0 && !W.length) {
    var mx = Math.floor((bb[0] + bb[2]) / 2), mz = Math.floor((bb[1] + bb[3]) / 2)
    door = [[mx, bb[1]], [bb[2], mz], [mx, bb[3]], [bb[0], mz]][RZS_DN.indexOf(front)]
  }
  if (door) { var dd = [door[1] - bb[1], bb[2] - door[0], bb[3] - door[1], door[0] - bb[0]], m = 0; for (let q = 1; q < 4; q++) if (dd[q] < dd[m]) m = q; front = RZS_DN[m] }
  else {   // no door and no front: the long side faces the road, door mid-side
    front = bb[2] - bb[0] >= bb[3] - bb[1] ? 'north' : 'west'
    door = front == 'north' ? [Math.floor((bb[0] + bb[2]) / 2), bb[1]] : [bb[0], Math.floor((bb[1] + bb[3]) / 2)] }
  var low = 1e9; cells.forEach(c => { if (c.role != 'dig') low = Math.min(low, c.dy) })
  var bs = {}, base = []; cells.forEach(c => { if (c.role != 'dig' && c.dy <= Math.max(low, 1)) { var kk = c.dx + ',' + c.dz; if (!bs[kk]) { bs[kk] = 1; base.push([c.dx, c.dz]) } } })
  return { foot: foot, base: base, bb: bb, door: door, front: front }
}
function rzsZoneGeometry(w, d) { var foot = []; for (let x = 0; x < w; x++) for (let z = 0; z < d; z++) foot.push([x, z]); return { foot: foot, base: foot, bb: [0, 0, w - 1, d - 1], door: [Math.floor(w / 2), 0], front: 'north' } }
function rzsTurned(g, r) {
  var foot = g.foot.map(p => rzsRot(p[0], p[1], r)), bb = [1e9, 1e9, -1e9, -1e9]
  foot.forEach(p => { bb[0] = Math.min(bb[0], p[0]); bb[1] = Math.min(bb[1], p[1]); bb[2] = Math.max(bb[2], p[0]); bb[3] = Math.max(bb[3], p[1]) })
  return { foot: foot, base: g.base.map(p => rzsRot(p[0], p[1], r)), bb: bb, door: g.door ? rzsRot(g.door[0], g.door[1], r) : null, front: g.front ? rzsRotD(g.front, r) : null }
}
function rzsTurnCells(cells, r) {
  var ax = { x: 'z', z: 'x', y: 'y' }
  return cells.map(c0 => { var c = Object.assign({}, c0), p = rzsRot(c.dx, c.dz, r); c.dx = p[0]; c.dz = p[1]
    if (RZS_DN.indexOf(String(c.facing)) >= 0) c.facing = rzsRotD(String(c.facing), r)
    if (RZS_DN.indexOf(String(c.against)) >= 0) c.against = rzsRotD(String(c.against), r)
    if (c.axis && ax[String(c.axis)] && r % 2) c.axis = ax[String(c.axis)]
    return c })
}

// ---- marking it on the board (<id>_site, _mid, _door) and writing the turned, levelled blueprints the build action uses (<bp>@<id>)
function rzsCommit(server, P) {
  var c = rzcGet(), all = rzpNorm(JsonIO.read('rz_teach/blueprints.json')) || {}
  Object.keys(all).forEach(k => { if (all[k] && all[k].settle) delete all[k] })   // the last plan's copies
  ;((P.wall && P.wall.pieces) || []).forEach(pc => { if (!pc.cells) return
    all[pc.bp] = { why: 'The village wall (' + pc.wall_type + ', phase ' + pc.phase + '): a stretch of the perimeter the kitsune laid round their lots and yards (zz_rz_settle_scout.js). Origin = the lowest ground under its line, at the NW corner of its box.',
                   kind: 'wall', size: [pc.box[2] - pc.box[0] + 1, pc.box[3] - pc.box[1] + 1], cells: pc.cells, settle: { id: pc.id, wall: true, phase: pc.phase } }
    pc.cells = pc.cells.length })
  if (typeof rzbCommitGen == 'function') rzbCommitGen(all)   // zz_rz_settle_build.js: the last plan's generated blueprints out, this plan's in
  P.buildings.forEach(b => {
    c.places[b.id + '_site'] = { x: b.site.x, y: b.site.y, z: b.site.z }
    c.places[b.id + '_mid'] = { x: b.mid.x, y: b.mid.y, z: b.mid.z }
    if (b.door) c.places[b.id + '_door'] = { x: b.door[0], y: b.door[1], z: b.door[2] }
    if (!b.bp || !all[b.bp]) return
    var bp = all[b.bp], cells = rzsTurnCells(bp.cells, b.rot), pad = []
    b.pad.level.forEach(q => { var dx = q[0] - b.site.x, dz = q[1] - b.site.z
      if (q[2] > b.pad.y) for (let y = q[2]; y > b.pad.y; y--) pad.push({ dx: dx, dy: y - b.site.y, dz: dz, role: 'dig', what: 'level the pad', blocks: ['air'], items: null, facing: null, half: null, axis: null, against: null, optional: false, makes: null })
      else for (let y = q[2] + 1; y <= b.pad.y; y++) pad.push({ dx: dx, dy: y - b.site.y, dz: dz, role: 'floor', what: 'level the pad: earth', blocks: ['~^tfc:(dirt|grass)/'], items: ['~^tfc:dirt/'], facing: null, half: null, axis: null, against: 'down', optional: false, makes: null }) })
    var v = Object.assign({}, bp); v.cells = pad.concat(cells); v.settle = { id: b.id, from: b.bp, rot: b.rot, phase: b.phase, site: b.site, front: b.front, door: b.door, kitsune: b.kitsune, why: b.why }
    if (v.front) v.front = b.front
    all[b.bp + '@' + b.id] = v
  })
  (JsonIO.write('rz_teach/blueprints.json', all), rzpBpCache = null)
  JsonIO.write('rz_teach/settlement_plan.json', rzcPlain(P)); if (typeof rzcSettleMemo != 'undefined') rzcSettleMemo.at = -1e9
  rzcSave()
}

// ---- preview: glass for the buildings (a kitsune's colour on their house), brown glass for posts and beams, carpets on the ground:
// brown roads, orange square, yellow door paths, a gray outline round the quarry and a black one round the mine
var RZS_PCOL = { storehouse: 'yellow', kitchen: 'orange', cellar: 'purple', kiln_yard: 'red', smithy: 'gray', woodshed: 'green', charcoal: 'black', farm: 'lime', gate: 'red', centre_fire: 'orange' }
function rzsPreview(server, P) {
  var c = rzcGet(), lv = server.overworld(), bps = rzpNorm(JsonIO.read('rz_teach/blueprints.json')) || {}
  c.settlePreview = rzsList(c.settlePreview)
  var st = id => $HReg.BLOCKS.getValue(new $HRL(id)).defaultBlockState()
  var put = (x, y, z, s) => { var pos = new $HBlockPos(x, y, z), bid = rzpBlockId(lv, x, y, z); if (bid != 'minecraft:air' && !rzpOpen(bid)) return 0
    lv.setBlock(pos, s, 2); c.settlePreview.push(bid == 'minecraft:air' ? [x, y, z] : [x, y, z, bid]); return 1 }   // a plant it covers comes back on clear
  var ids = Object.keys(c.members), colour = {}; ids.forEach((id, k) => colour[c.members[id].name] = RZC_GLASS[k % RZC_GLASS.length])
  var frame = st('minecraft:brown_stained_glass'), out = [], seen = {}
  var lay = (x, z, y, s) => { var k = x + ',' + z; if (seen[k]) return; seen[k] = 1; put(x, y + 1, z, s) }
  P.buildings.forEach(b => {
    var col = b.kitsune ? colour[b.kitsune] : RZS_PCOL[b.purpose] || 'white', n = 0
    if (!b.bp) {   // a work area (quarry, mine): its outline in carpet on the ground
      var cs = st('minecraft:' + (b.purpose == 'mine' ? 'black' : 'gray') + '_carpet')
      for (let x = b.box[0]; x <= b.box[2]; x++) for (let z = b.box[1]; z <= b.box[3]; z++) if (x == b.box[0] || x == b.box[2] || z == b.box[1] || z == b.box[3]) { lay(x, z, lv.getHeight($HHeightmap.MOTION_BLOCKING_NO_LEAVES, x, z) - 1, cs); n++ }
      out.push({ id: b.id, purpose: b.purpose, phase: b.phase, box: b.box, outline: n }); return }
    var v = bps[b.bp + '@' + b.id] || bps[b.bp]; if (!v) return
    var gl = st('minecraft:' + col + '_stained_glass')
    v.cells.forEach(q => { if (q.role == 'dig' || q.role == 'door' || (q.blocks && q.blocks.length == 1 && String(q.blocks[0]) == 'air')) return
      var sup = /support/.test(String((q.blocks || [])[0])) || q.role == 'post' || q.role == 'beam'
      n += put(b.site.x + q.dx, b.site.y + q.dy, b.site.z + q.dz, sup ? frame : gl) })
    if (!n) v.cells.forEach(q => { n += put(b.site.x + q.dx, b.pad.y + 1, b.site.z + q.dz, gl) })   // all below ground (a pit): its footprint, one up
    out.push({ id: b.id, bp: b.bp, kitsune: b.kitsune, phase: b.phase, colour: col, front: b.front, site: [b.site.x, b.site.y, b.site.z], glass: n })
  })
  var road = st('minecraft:brown_carpet'), path = st('minecraft:yellow_carpet'), sq = st('minecraft:orange_carpet')
  var pr = P.plaza.r; for (let x = P.plaza.at[0] - pr; x <= P.plaza.at[0] + pr; x++) for (let z = P.plaza.at[1] - pr; z <= P.plaza.at[1] + pr; z++) lay(x, z, P.plaza.y, sq)
  P.buildings.forEach(b => b.path.forEach(q => lay(q[0], q[1], q[2], path)))
  P.roads.forEach(s => { var r = Math.floor(s.width / 2); s.path.forEach(q => { for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) lay(q[0] + a, q[1] + b, q[2], road) }) })
  rzcSave(); return out
}
function rzsUnpreview(server) {
  var c = rzcGet(), lv = server.overworld(), n = 0, air = $HReg.BLOCKS.getValue(new $HRL('minecraft:air')).defaultBlockState()
  rzsList(c.settlePreview).reverse().forEach(p => { if (/stained_glass$|_carpet$/.test(rzpBlockId(lv, p[0], p[1], p[2]))) {
    var back = air; if (p[3]) { try { back = $HReg.BLOCKS.getValue(new $HRL(String(p[3]))).defaultBlockState() } catch (e) { } }
    lv.setBlock(new $HBlockPos(p[0], p[1], p[2]), back, 2); n++ } })
  c.settlePreview = []; rzcSave(); return { cleared: n }
}

// ---- running it: a background job, a few ms a tick (see RZS_BUDGET); the colony sub-ops start it and read it
var rzsJob = null, rzsLast = null
function rzsSummary(P) {
  return { ms: P.ms, plaza: P.plaza, roads: P.roads.map(s => s.name + ' (phase ' + s.phase + ') ' + s.path.length), problems: P.problems,
           buildings: P.buildings.map(b => b.id + ' (' + b.purpose + ', phase ' + b.phase + ') rot ' + b.rot + ' door ' + b.front + ' at ' + b.site.x + ',' + b.site.y + ',' + b.site.z + ' earth ' + b.pad.earth + ' fell ' + b.fell) }
}
ServerEvents.tick(event => {
  if (!rzsJob) return
  var J = rzsJob, server = event.server
  try {
    rzcWith(J.board, () => {
      if (!rzsStep(J, Date.now() + RZS_BUDGET)) return
      rzsJob = null
      rzsCommit(server, J.P)
      var sum = rzsSummary(J.P); sum.stages = J.stages; sum.dbg = J.dbg; sum.wall_s = Math.round((Date.now() - J.t0) / 100) / 10
      if (J.preview) { var c = rzcGet(); c.paused = true; rzsUnpreview(server); sum.preview = rzsPreview(server, J.P) }
      rzcNote(server, 'the kitsune laid out the settlement: ' + J.P.buildings.length + ' buildings on ' + J.P.roads.length + ' roads' + (J.P.problems.length ? ' (' + J.P.problems.length + ' problems)' : ''))
      rzsLast = sum
    })
  } catch (e) { rzsJob = null; rzsLast = { error: String(e), line: e.lineNumber, stack: String(e.stack), phase: J.phase }; console.error('[rzsettle] ' + e + ' line ' + e.lineNumber + ' stack ' + e.stack) }
})

// ---- hooks: the colony sub-ops, and builds of a planned building use its turned, levelled copy
//   colony settle          scout and plan in the background (a few minutes), then mark the sites and write the turned blueprints
//   colony settle_preview  the same, then show it in glass and carpet (pauses the colony; nothing is dug or built)
//   colony settle_show     show the last plan again without planning anew;  colony settle_clear  take the preview away
//   colony settle_status   how far the planning is, or the last result
var rzsBaseAct = rzhAct
rzhAct = function (server, req) {
  var a = String(req.a), it = String(req.item || '')
  if (a == 'colony' && /^settle/.test(it)) {
    var c = rzcGet(); if (!c) throw 'no colony'
    if (it == 'settle_clear') return rzsUnpreview(server)
    if (it == 'settle_status') return rzsJob ? { running: true, phase: rzsJob.phase, stages_done: rzsJob.stages, left: rzsJob.q.length, s: Math.round((Date.now() - rzsJob.t0) / 1000) } : (rzsLast || { idle: true })
    if (it == 'settle_show') { var P0 = rzpNorm(JsonIO.read('rz_teach/settlement_plan.json')); if (!P0) throw 'no plan yet: colony settle first'; c.paused = true
      var step = 'unpreview'; try { rzsUnpreview(server); step = 'preview'; return { preview: rzsPreview(server, P0) } } catch (e) { return { error: String(e), step: step, stack: String(e.stack || '') } } }
    if (it == 'settle' || it == 'settle_preview') {
      if (rzsJob) return { busy: true, phase: rzsJob.phase, stages_done: rzsJob.stages }
      rzsJob = rzsPlanJob(server); rzsJob.preview = it == 'settle_preview'; rzsJob.board = rzcCurName; rzsLast = null
      return { started: true, why: 'the kitsune are scouting and laying out the settlement, a few ms a tick; colony settle_status shows how far' }
    }
  }
  if (a == 'build' && req.bp && String(req.bp).indexOf('@') < 0) {
    var P2 = null; try { P2 = typeof rzcSettlePlan == 'function' ? rzcSettlePlan(server) : rzpNorm(JsonIO.read('rz_teach/settlement_plan.json')) } catch (e) { }   // memo: a 2.7 MB read per build call was 0.75 s
    var hit = P2 && P2.buildings ? P2.buildings.filter(b => b.bp == String(req.bp) && b.site.x == Number(req.x) && b.site.y == Number(req.y) && b.site.z == Number(req.z))[0] : null
    if (hit) { var r2 = Object.assign({}, req); r2.bp = String(req.bp) + '@' + hit.id; return rzsBaseAct(server, r2) }
  }
  return rzsBaseAct(server, req)
}

// ======================================================================== zz_rz_settle_build.js (build workstream, unchanged)
// Modular buildings for the kitsune (Milk 2026-12-09, overnight 'build' workstream). The JS twin of
// parked/overnight/build/generator.py: same data (rz_teach/build_modules.json = modules.json), same steps, same cells
// (test_parity.js checks it on 100+ lots). Loads after zz_rz_settle.js (file name order). Pure data in, cells out: no
// Minecraft calls, so it runs the same under node.
// Rhino-safe: no spread, destructuring, template strings, default parameters, Set or Map; every closure made in a loop
// is made by a function per pass; every sort is total (ties broken by coordinates), so engine sort order never matters.
//
//   rzbGenerate(purpose, w, d, style, seed, extras) -> blueprint {cells, front, door, size, spots, gen, spec, why, notes}
//   rzbJob(purpose, w, d, style, seed, extras, done) -> queue items (rzsStep's shapes) that make the same blueprint in small
//                                                     steps (~0.2 ms in node at most, so ~10 ms in Rhino) and pass it to done
//   rzbFootprintFor(purpose, need) -> [w, d]       the lot it wants (front = the d side), so the lot planner asks first
//   rzbGeometry(purpose, w, d, style, seed, extras) -> {foot, base, bb, door, front, bp}   rzsGeometry's shape, all at once (tools)
var RZB_DIRS = ['north', 'east', 'south', 'west']
var RZB_DV = { north: [0, -1], east: [1, 0], south: [0, 1], west: [-1, 0] }
var RZB_OPP = { north: 'south', south: 'north', east: 'west', west: 'east' }
var RZB_M = null
var RZB_UPPER = { wall: 1, wall_base: 1, window: 1, post: 1, gable: 1, rail: 1, lintel: 1, shoji: 1 }
var RZB_RANK = { dig: -1, floor: 0, hearth_floor: 0, engawa: 0, fire: 1, post: 1, sup_post: 1, wall_base: 2, wall: 2, lintel: 2,
  shoji: 3, window: 3, door: 3, plinth: 3, sup_beam: 4, beam: 4, floor_upper: 5, ceiling: 5, stairs: 5, rail: 6,
  roof_wall: 6, eave: 6, roof_cap: 6, roof_flat: 6, gable: 7, roof_fill: 7, roof_slope: 8, roof_half: 8, ridge: 9,
  furniture: 10, bed_head: 10, bed_foot: 10, light: 11 }

function rzbMods() {
  if (RZB_M) return RZB_M
  if (typeof RZB_MODULES != 'undefined' && RZB_MODULES) RZB_M = RZB_MODULES
  else RZB_M = rzpNorm(JsonIO.read('rz_teach/build_modules.json'))
  if (!RZB_M) throw 'no rz_teach/build_modules.json'
  return RZB_M
}
function rzbK(x, z) { return x + ',' + z }
function rzbK3(x, y, z) { return x + ',' + y + ',' + z }
function rzbCmpXZ(p, q) { return p[0] - q[0] || p[1] - q[1] }
function rzbHas(o, k) { return Object.prototype.hasOwnProperty.call(o, k) }
function rzbKeysXZ(S) { var a = []; Object.keys(S).forEach(k => { var t = k.split(','); a.push([Number(t[0]), Number(t[1])]) }); a.sort(rzbCmpXZ); return a }
function rzbCopy(o) { var c = {}; if (o) Object.keys(o).forEach(k => { c[k] = o[k] }); return c }
function rzbList(L) { var a = []; if (L == null) return a; var n = L.length != null ? Number(L.length) : Number(L.size()); for (let i = 0; i < n; i++) a.push(L[i]); return a }

// ---- deterministic randomness: MINSTD, exact in doubles, the same numbers as generator.py's Rng
function rzbRng(seed) {
  var h = 7, s = String(seed)
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 2147483647
  var R = { s: h || 1 }
  R.next = function () { R.s = (R.s * 48271) % 2147483647; return R.s / 2147483647 }
  R.pick = function (a) { return a[Math.floor(R.next() * a.length)] }
  return R
}
function rzbCount(v, need) {
  if (rzbIsArr(v)) return Math.ceil(Number(v[0]) * Number(need[String(v[1])] || 0) - 1e-9) + Number(v[2])
  return Number(v || 0)
}

// ---- what the colony needs -> how big
function rzbNeeds(purpose, ex) {
  var g = (k, d) => ex[k] != null ? Number(ex[k]) : d
  var n = { occupants: g('occupants', 1), members: g('members', 10), pits: g('pits', 5), piles: g('piles', 3) }
  var slots = 0, stock = ex.stock
  if (stock) Object.keys(stock).sort().forEach(k => { slots += Math.ceil(Number(stock[k]) / 32) })
  else slots = g('slots', 48)
  n.slots = slots
  n.vessels = g('vessels', Math.max(2, Math.ceil(slots / 9 * 0.7)))
  n.chests = g('chests', Math.max(1, Math.ceil(slots * 0.3 / 18)))
  n.shelves = g('shelves', 2 + Math.floor(n.vessels / 4))
  return n
}
function rzbPlanKind(purpose, ex, seed) {   // purposes.<p>.plans: extras.plan; a trade's workshop; else a pick seeded by extras.vary or the seed
  if (ex.plan) return String(ex.plan)
  var P = rzbMods().purposes[purpose].plans
  if (!P) return 'rect'
  if (ex.role != null && rzbList(P.trades).indexOf(String(ex.role)) >= 0) return 'workshop'
  return rzbRng('plan|' + String(ex.vary != null ? ex.vary : seed)).pick(rzbList(P.pick))
}
function rzbFootprintFor(purpose, need) {   // need.vary (e.g. the building's name): 0-2 wider, 0-1 deeper, so neighbours differ
  var wd = rzbFootprint0(purpose, need), nd = need || {}
  var pk = (nd.vary != null || nd.plan || nd.role != null) ? rzbPlanKind(purpose, rzbCopy(nd), '') : 'rect'
  if (pk == 'workshop') wd = [wd[0] + 4, wd[1]]
  else if (pk == 'L_engawa') wd = [Math.max(wd[0], 12), Math.max(wd[1], 11)]
  else if (pk == 'loft') wd = [Math.max(10, wd[0] - 1), Math.max(8, wd[1] - 1)]
  if (need && need.vary != null) { var R = rzbRng('vary|' + String(need.vary)); wd = [wd[0] + Math.floor(R.next() * 3), wd[1] + Math.floor(R.next() * 2)] }
  return wd
}
function rzbFootprint0(purpose, need) {
  var ex = rzbCopy(need), n = rzbNeeds(purpose, ex)
  if (purpose == 'house') { var o = n.occupants, iw = 4 + Math.min(o, 4), idp = 4 + (o > 1 ? 1 : 0) + (o > 3 ? 1 : 0); return [iw + 2 + 2 + 1, idp + 2 + 2] }
  if (purpose == 'storehouse') { var spots = n.vessels + n.chests, side = 3; while (2 * (side + side) - 6 < spots && side < 9) side++; return [side + 4, side + 1 + 4] }
  if (purpose == 'kitchen') { var m = n.members; return [Math.max(5, 4 + Math.ceil(m / 4) + 1) + 4, Math.max(4, 3 + Math.ceil(m / 5)) + 4] }
  if (purpose == 'smithy') return [10, 9]
  if (purpose == 'kiln_shed') { var p = n.pits, cols = Math.min(p, 5), rows = Math.ceil(p / cols); return [2 * cols + 3, 2 * rows + 2 + 5] }
  if (purpose == 'woodshed') return [7 + Math.min(4, n.piles), 7]
  if (purpose == 'cellar' || purpose == 'shrine') return [7, 7]
  return [9, 9]
}

// ---- the spec
function rzbStyleTable(style, roleTouch) {
  var M = rzbMods(), st = rzbIsStyleObj(style) ? rzbCopy(style) : rzbCopy(M.styles[String(style)])
  if (roleTouch && M.touch.style && M.touch.style[roleTouch]) { var t = M.touch.style[roleTouch]; Object.keys(t).forEach(k => { st[k] = t[k] }) }
  var roles = {}
  ;['frame', 'walls', 'floor', 'roof', 'hearth', 'decor'].forEach(g => { var kit = M.kits[st[g] || st.frame]; rzbList(M.groups[g]).forEach(r => { if (kit[r]) roles[r] = kit[r] }) })
  return [st, roles, st.upper ? M.kits[st.upper] : null]
}

function rzbPlan(purpose, W, D, style, seed, extras) {
  var M = rzbMods(), ex = rzbCopy(extras), P = M.purposes[purpose]
  var R = rzbRng(String(seed) + '|' + purpose + '|' + W + 'x' + D)
  if (!style && P.styles) style = rzbRng('style|' + String(seed)).pick(rzbList(P.styles))   // a street of houses in a few looks
  var stt = rzbStyleTable(style || P.style, ex.role), st = stt[0], roles = stt[1], up = stt[2]
  var need = rzbNeeds(purpose, ex), h = Number(M.grid.wall_h)
  var small = W < 7 || D < 7, e = small ? 0 : (P.eave != null ? Number(P.eave) : 1)
  var m = { north: e, east: e, south: e, west: e }
  var feats = rzbCopy(P.features); if (ex.features) Object.keys(ex.features).forEach(k => { feats[k] = ex.features[k] })
  var eng = null
  var pk = (P.plans && !ex.shape) ? rzbPlanKind(purpose, ex, seed) : 'rect'
  if (feats.engawa && pk != 'loft' && W - 2 * e - 2 - Number(feats.engawa) >= 5 && D - 2 * e >= 6) { eng = { side: R.pick(['east', 'west']), depth: Number(feats.engawa) }; m[eng.side] += eng.depth }
  var x0 = m.west, x1 = W - 1 - m.east, z0 = m.north, z1 = D - 1 - m.south, iw = x1 - x0 - 1, idp = z1 - z0 - 1
  var shape = ex.shape || P.shape || 'rect'
  if ((pk == 'workshop' || pk == 'L_engawa' || pk == 'loft') && shape == 'auto') shape = { workshop: 'workshop', L_engawa: 'L', loft: 'rect' }[pk]
  if (shape == 'auto') {
    shape = 'rect'
    if (purpose == 'house' && need.occupants >= 3 && iw >= 7 && idp >= 7 && !eng) shape = R.pick(['L', 'L', 'T'])
    if (purpose == 'kitchen' && iw >= 11 && idp >= 8) shape = 'T'
    if (purpose == 'storehouse' && iw >= 11 && idp >= 9) shape = R.pick(['L', 'U'])
  }
  if (shape != 'rect' && eng) { m[eng.side] -= eng.depth; eng = null; x0 = m.west; x1 = W - 1 - m.east }
  var wings = rzbWingsOf(shape, x0, z0, x1, z1, R)
  if (shape == 'workshop' && wings.length == 1) shape = 'rect'
  var deck = {}, nDeck = 0
  if (pk == 'L_engawa' && shape == 'L' && wings.length == 2) {   // the inner corner of the L: a veranda deck round the little court
    var dep = Number(feats.engawa_inner != null ? feats.engawa_inner : 2), Fu = {}
    wings.forEach(w => { for (let x = w.x0; x <= w.x1; x++) for (let z = w.z0; z <= w.z1; z++) Fu[rzbK(x, z)] = true })
    for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
      if (Fu[rzbK(x, z)]) continue
      var near = false
      for (let dx = -dep; dx <= dep && !near; dx++) for (let dz = -dep; dz <= dep && !near; dz++) if (Fu[rzbK(x + dx, z + dz)]) near = true
      if (near) { deck[rzbK(x, z)] = true; nDeck++ }
    }
  }
  var stn = Number(ex.storeys || 0)
  if (!stn) {
    stn = 1
    if (purpose == 'storehouse' && rzbPerimeterSpots(wings) < need.vessels + need.chests && iw >= h + 3 && idp >= 4) stn = 2
    if (purpose == 'house' && need.occupants > 2 && iw * idp < 6 * need.occupants + 12 && iw >= h + 3 && idp >= 4) stn = 2
    if (pk == 'loft' && shape == 'rect' && iw >= h + 3 && idp >= 4) stn = 2
  }
  var kinds = rzbList(P.roof)
  wings.forEach((w, i) => {
    if (w.roof == 'none') { w.storeys = 1; return }
    w.storeys = i == 0 ? stn : 1
    var k = kinds.length > 1 ? R.pick(kinds) : kinds[0]
    var wi = w.x1 - w.x0 - 1, di = w.z1 - w.z0 - 1
    if (k == 'irimoya' && Math.min(wi, di) < 5) k = 'hip'
    if (k == 'hip' && Math.min(wi, di) < 3) k = 'gable'
    var lit = i == 0 && (feats.firepits || (feats.irori && Math.min(w.x1 - w.x0, w.z1 - w.z0) >= 6))
    if (feats.smoke_hole && k == 'hip' && lit) k = Math.min(wi, di) >= 5 ? 'irimoya' : 'gable'
    w.roof = w.roof || k
    w.ridge = (w.x1 - w.x0) >= (w.z1 - w.z0) ? 'x' : 'z'
    if (w.roof == 'shed') { w.ridge = 'x'; if (w.fall == null) w.fall = 'south' }
  })
  var tl = (M.touch[ex.role || ''] && typeof M.touch[ex.role || ''] == 'object' && M.touch[ex.role].length != null) ? rzbList(M.touch[ex.role]) : []
  var furn = rzbList(P.furniture).map(f => rzbCopy(f)).concat(tl.map(f => { var c = rzbCopy(f); c.trade = true; return c }))
  return { purpose: purpose, W: W, D: D, front: ex.front || 'south', style: st, roles: roles, upper_roles: up, h: h, bay: Number(M.grid.bay_max), wings: wings,
           margins: m, eave: e, engawa: eng, walls: P.walls, features: feats, furniture: furn, plan: (pk != 'L_engawa' || nDeck) ? pk : 'rect', deck: deck, nDeck: nDeck, need: need, R: R, seed: String(seed),
           extras: ex, why: P.why, style_name: (style != null && !rzbIsStyleObj(style)) ? String(style) : String(P.style), shape: shape, notes: [], posts: {}, door: null, reserved: {}, spots_extra: {}, stair_cells: {} }
}

function rzbWingsOf(shape, x0, z0, x1, z1, R) {
  var W = x1 - x0, D = z1 - z0, zs, ww
  if (shape == 'L' && W >= 8 && D >= 8) {
    zs = z0 + Math.max(4, Math.floor(D / 2)); ww = Math.max(4, Math.floor(W / 2) - 1)
    var side = R.pick(['west', 'east']), wx0 = side == 'west' ? x0 : x1 - ww, wx1 = side == 'west' ? x0 + ww : x1
    return [{ x0: x0, z0: zs, x1: x1, z1: z1, name: 'main' }, { x0: wx0, z0: z0, x1: wx1, z1: zs, name: 'wing_' + side }]
  }
  if (shape == 'T' && W >= 10 && D >= 8) {
    zs = z0 + Math.max(4, Math.floor(D / 2)); ww = Math.max(4, Math.floor(W / 3) & ~1)
    var mx = x0 + Math.floor((W - ww) / 2)
    return [{ x0: x0, z0: zs, x1: x1, z1: z1, name: 'main' }, { x0: mx, z0: z0, x1: mx + ww, z1: zs, name: 'wing_back' }]
  }
  if (shape == 'U' && W >= 12 && D >= 8) {
    zs = z0 + Math.max(4, Math.floor(D / 2)); ww = Math.max(4, Math.floor(W / 3))
    return [{ x0: x0, z0: zs, x1: x1, z1: z1, name: 'main' }, { x0: x0, z0: z0, x1: x0 + ww, z1: zs, name: 'wing_west' }, { x0: x1 - ww, z0: z0, x1: x1, z1: zs, name: 'wing_east' }]
  }
  if (shape == 'courtyard' && W >= 12 && D >= 12) {
    var t = 4
    return [{ x0: x0, z0: z1 - t, x1: x1, z1: z1, name: 'main' }, { x0: x0, z0: z0, x1: x1, z1: z0 + t, name: 'back' },
            { x0: x0, z0: z0 + t, x1: x0 + t, z1: z1 - t, name: 'west' }, { x0: x1 - t, z0: z0 + t, x1: x1, z1: z1 - t, name: 'east' }]
  }
  if (shape == 'workshop' && W >= 10 && D >= 5) {   // the house, and a lean-to workshop against one side (its own shed roof, open front)
    var sd = R.pick(['east', 'west']), wsz = 4, zw = z0, wl = { front: 'open', side: 'half', back: 'solid' }
    if (sd == 'east') return [{ x0: x0, z0: z0, x1: x1 - wsz, z1: z1, name: 'main' },
      { x0: x1 - wsz, z0: zw, x1: x1, z1: z1, name: 'workshop', roof: 'shed', fall: 'east', workshop: true, partition: true, walls: wl }]
    return [{ x0: x0 + wsz, z0: z0, x1: x1, z1: z1, name: 'main' },
      { x0: x0, z0: zw, x1: x0 + wsz, z1: z1, name: 'workshop', roof: 'shed', fall: 'west', workshop: true, partition: true, walls: wl }]
  }
  if (shape == 'yard') {
    zs = z0 + Math.min(3, Math.max(2, Math.floor(D / 3)))
    return [{ x0: x0, z0: z0, x1: x1, z1: zs, name: 'shed' }, { x0: x0, z0: zs, x1: x1, z1: z1, name: 'yard', roof: 'none', open: true }]
  }
  return [{ x0: x0, z0: z0, x1: x1, z1: z1, name: 'main' }]
}
function rzbPerimeterSpots(wings) { var w = wings[0]; return 2 * ((w.x1 - w.x0 - 1) + (w.z1 - w.z0 - 1)) - 6 }

// ---- footprints per storey
function rzbFoot(spec, k) {   // memo per storey: the wings are fixed once planned (callers never change it)
  var Fm = spec._F || (spec._F = {}); if (Fm[k]) return Fm[k]
  var F = Fm[k] = {}
  spec.wings.forEach(w => { if (w.open || !(w.storeys > k)) return; for (let x = w.x0; x <= w.x1; x++) for (let z = w.z0; z <= w.z1; z++) F[rzbK(x, z)] = true })
  return F
}
function rzbOnWall(F, x, z) {
  if (!F[rzbK(x, z)]) return false
  for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) if (!F[rzbK(x + dx, z + dz)]) return true
  return false
}
function rzbRuns(spec, F) {   // straight wall runs round the footprint's edge, by the side they face; posts at their ends and every <= bay
  var B = rzbXZ(F).filter(p => rzbOnWall(F, p[0], p[1])), Bs = {}, out = []
  B.sort(rzbCmpXZ); B.forEach(p => { Bs[rzbK(p[0], p[1])] = true })
  RZB_DIRS.forEach(d => { rzbRunsDir(spec, F, B, Bs, d, out) })
  return out
}
function rzbRunsItems(spec, F, out) {   // the same in steps (out, an array, is filled)
  var B = [], Bs = {}
  return [rzbEach(rzbXZ(F), 32, p => { if (rzbOnWall(F, p[0], p[1])) B.push(p) }),
          () => { B.sort(rzbCmpXZ); B.forEach(p => { Bs[rzbK(p[0], p[1])] = true }) },
          rzbLoopItem(4, i => rzbRunsDir(spec, F, B, Bs, RZB_DIRS[i], out))]
}
function rzbRunsDir(spec, F, B, Bs, d, out) {
  var dx = RZB_DV[d][0], dz = RZB_DV[d][1], seen = {}, along = (d == 'north' || d == 'south') ? [1, 0] : [0, 1]
  var cand = B.filter(p => !F[rzbK(p[0] + dx, p[1] + dz)])
  var concave = q => Bs[rzbK(q[0], q[1])] && !RZB_DIRS.some(k => !F[rzbK(q[0] + RZB_DV[k][0], q[1] + RZB_DV[k][1])])
  cand.forEach(p => {
    if (seen[rzbK(p[0], p[1])]) return
    var pa = [p[0] - along[0], p[1] - along[1]]
    if (seen[rzbK(pa[0], pa[1])] || (Bs[rzbK(pa[0], pa[1])] && !F[rzbK(pa[0] + dx, pa[1] + dz)])) return
    var cells = [p], q = [p[0] + along[0], p[1] + along[1]]
    while (Bs[rzbK(q[0], q[1])] && !F[rzbK(q[0] + dx, q[1] + dz)]) { cells.push(q); q = [q[0] + along[0], q[1] + along[1]] }
    cells.forEach(c => { seen[rzbK(c[0], c[1])] = true })
    var a = [cells[0][0] - along[0], cells[0][1] - along[1]]
    if (concave(a)) cells.unshift(a)
    if (concave(q)) cells.push(q)
    var n = cells.length - 1, nb = Math.max(1, Math.ceil(n / spec.bay)), ps = {}
    ps[0] = true; ps[n] = true
    for (let i = 1; i < nb; i++) ps[Math.floor(i * n / nb + 0.5)] = true
    var posts = Object.keys(ps).map(v => Number(v)).sort((u, v) => u - v)
    out.push({ dir: d, cells: cells, posts: posts })
  })
}

// ---- building it
function rzbCells() {
  var V = { c: {} }
  V.put = function (x, y, z, role, kw) { var c = { dx: x, dy: y, dz: z, role: role }; if (kw) Object.keys(kw).forEach(k => { c[k] = kw[k] }); V.c[rzbK3(x, y, z)] = c; return c }
  V.get = function (x, y, z) { return V.c[rzbK3(x, y, z)] || null }
  V.rm = function (x, y, z) { delete V.c[rzbK3(x, y, z)] }
  V.keys = function () { var a = []; Object.keys(V.c).forEach(k => { var c = V.c[k]; a.push([c.dx, c.dy, c.dz]) }); a.sort((p, q) => p[1] - q[1] || p[0] - q[0] || p[2] - q[2]); return a }
  return V
}
function rzbBaseY(spec, k) { return k * (spec.h + 1) }
function rzbRoleDef(spec, role, y) {
  var up = spec.upper_roles
  if (up && y > spec.h + 1 && RZB_UPPER[role]) return up[role] || null
  return spec.roles[role] || null
}
function rzbMaxStoreys(spec) { var m = 0; spec.wings.forEach(w => { if (w.storeys > m) m = w.storeys }); return m }

function rzbBayWing(spec, seg) {   // the wing with its own wall rules (a workshop) this bay belongs to, else null
  var p = seg[Math.floor(seg.length / 2)]
  for (let i = 1; i < spec.wings.length; i++) { var w = spec.wings[i]; if (w.walls && rzbInWing(w, p[0], p[1]) && !rzbInWing(spec.wings[0], p[0], p[1])) return w }
  return null
}
function rzbPartitions(V, spec, F) {   // a wall between the house and a partition wing (the workshop), a 2-high opening in its middle
  var h = spec.h, m = spec.wings[0]
  for (let i = 1; i < spec.wings.length; i++) {
    var w = spec.wings[i]; if (!w.partition) continue
    var xs = w.x0 == m.x1 ? m.x1 : m.x0, line = []
    for (let z = w.z0; z <= w.z1; z++) if (F[rzbK(xs, z)] && !rzbOnWall(F, xs, z)) line.push([xs, z])
    if (!line.length) continue
    var slide = rzbSlidesDef(rzbRoleDef(spec, 'wall', 2)) || rzbSlidesDef(rzbRoleDef(spec, 'wall_base', 1)), mid = line[Math.floor(line.length / 2)]
    line.forEach(p => {
      var isMid = p[0] == mid[0] && p[1] == mid[1]
      for (let y = 1; y <= h; y++) {
        if (isMid && y <= 2) continue
        if (isMid && y == 3 && slide) { V.put(p[0], y, p[1], 'lintel', { axis: 'z' }); continue }
        V.put(p[0], y, p[1], y == 1 ? 'wall_base' : 'wall', { what: 'partition' })
      }
    })
  }
}
function rzbIsDoorBay(spec, r, bi) {
  if (r.dir != 'south') return false
  var zl = -1e9; spec.wings.forEach(w => { if (!w.open && w.z1 > zl) zl = w.z1 })
  if (r.cells[0][1] != zl) return false
  var cx = (spec.W - 1) / 2, best = null, bb = null
  for (let i = 0; i < r.posts.length - 1; i++) {
    var a = r.posts[i], b = r.posts[i + 1]; if (b - a < 2) continue
    if (rzbBayWing(spec, r.cells.slice(a + 1, b))) continue
    var s = Math.abs((r.cells[a][0] + r.cells[b][0]) / 2 - cx)
    if (best == null || s < best - 1e-9) { best = s; bb = i }
  }
  return bb == bi
}
function rzbBayModule(rule, bi, off) { var parts = rule.split('_'); if (parts[0] == 'door') parts = parts.length > 1 ? parts.slice(1) : ['solid']; return parts[(bi + off) % parts.length] }
function rzbSlidesDef(r) { if (!r) return false; var o = String(r.blocks[0]); return new RegExp(rzbMods().slides).test(o) && !/_(slab|stairs|wall)/.test(o) }
function rzbWallBay(V, spec, seg, d, mod, yb, k) {
  var h = spec.h, slide = rzbSlidesDef(rzbRoleDef(spec, 'wall', yb + 2)) || rzbSlidesDef(rzbRoleDef(spec, 'wall_base', yb + 1)), n = seg.length
  var ax = (d == 'north' || d == 'south') ? 'x' : 'z'
  if (mod == 'open') { if (k > 0) seg.forEach(p => { V.put(p[0], yb + 1, p[1], 'rail', { facing: d }) }); return }
  if (mod == 'half') { seg.forEach(p => { V.put(p[0], yb + 1, p[1], k == 0 ? 'wall_base' : 'wall') }); return }
  var mid = n % 2 ? [Math.floor(n / 2)] : [n / 2 - 1, n / 2]
  if (mod == 'door') {
    var i = Math.floor(n / 2)
    seg.forEach((p, j) => {
      for (let y = yb + 1; y <= yb + h; y++) {
        if (j == i && y <= yb + 2) { if (y == yb + 1) { V.put(p[0], y, p[1], 'door', { facing: d, half: 'lower' }); spec.door = [p[0], y, p[1], d] } continue }
        if (j == i && y == yb + 3 && slide) { V.put(p[0], y, p[1], 'lintel', { axis: ax }); continue }
        if (slide && Math.abs(j - i) == 1 && y <= yb + 2) { V.put(p[0], y, p[1], 'post', { axis: 'y', what: 'door jamb' }); continue }
        V.put(p[0], y, p[1], y == yb + 1 && k == 0 ? 'wall_base' : 'wall')
      }
    })
    return
  }
  var win = {}
  if (mod == 'window' && n >= 1) { if (n >= 3) mid.forEach(j => { win[j] = true }); else for (let j = 0; j < n; j++) win[j] = true }
  if (mod == 'window' && n >= 5) { win = {}; for (let j = 1; j < n - 1; j++) win[j] = true }
  seg.forEach((p, j) => {
    for (let y = yb + 1; y <= yb + h; y++) {
      var c = y - yb
      if (mod == 'shoji' && c <= 2) { V.put(p[0], y, p[1], 'shoji', { facing: d }); continue }
      if (mod == 'window' && win[j] && c == 2) { V.put(p[0], y, p[1], 'window', { facing: d }); continue }
      if (mod == 'window' && win[j] && c == 3 && slide) { V.put(p[0], y, p[1], 'lintel', { axis: ax }); continue }
      V.put(p[0], y, p[1], c == 1 && k == 0 ? 'wall_base' : 'wall')
    }
  })
}
function rzbDoorAnywhere(V, spec, R, yb) {
  var best = null, zl = -1e9; spec.wings.forEach(w => { if (!w.open && w.z1 > zl) zl = w.z1 })
  R.forEach(r => {
    if (r.dir != 'south' || r.cells[0][1] != zl) return
    for (let i = 1; i < r.cells.length - 1; i++) { var p = r.cells[i]; if (V.get(p[0], yb + 1, p[1])) continue
      var s = Math.abs(p[0] - (spec.W - 1) / 2); if (best == null || s < best[0] - 1e-9) best = [s, p[0], p[1]] }
  })
  if (best && !V.get(best[1], yb + 1, best[2])) { V.put(best[1], yb + 1, best[2], 'door', { blocks: ['air'], what: 'way in (open front)', facing: 'south' }); spec.door = [best[1], yb + 1, best[2], 'south'] }
}
function rzbOpenYardDoor(V, spec) {
  if (spec.door) return
  var zl = -1e9; spec.wings.forEach(w => { if (w.z1 > zl) zl = w.z1 })
  var x = Math.floor((spec.W - 1) / 2)
  V.put(x, 1, zl, 'door', { blocks: ['air'], what: 'way in (open front)', facing: 'south' }); spec.door = [x, 1, zl, 'south']
}
function rzbStairsStage(J, k) {   // a straight run of h+1 steps up one storey in the main wing, the first row (back first) it fits in
  return () => {
    var spec = J.spec, V = J.V, w = spec.wings[0], h = spec.h, yb = rzbBaseY(spec, k), Fk = rzbFoot(spec, k), Fn = rzbFoot(spec, k + 1)
    var ins = (F, x, z) => !!F[rzbK(x, z)] && !rzbOnWall(F, x, z)
    var bad = { post: 1, sup_post: 1, sup_beam: 1, fire: 1, hearth_floor: 1 }
    var clear = (x, z) => { for (let y = yb; y <= yb + h + 1; y++) { var c = V.get(x, y, z); if (c && bad[c.role]) return false } return ins(Fk, x, z) && ins(Fn, x, z) }
    var S = { pick: null }
    return [rzbLoopItem(Math.max(0, w.z1 - w.z0 - 1), i => { if (!S.pick) S.pick = rzbStairsRow(w, k, h, w.z0 + 1 + i, clear, ins, Fk) }),
            () => rzbStairsPut(spec, V, k, h, yb, S.pick)]
  }
}
function rzbStairsRow(w, k, h, z, clear, ins, Fk) {
  var dirs = k % 2 == 0 ? [1, -1] : [-1, 1]
  for (let di = 0; di < 2; di++) {
    var sx = dirs[di], xa = sx > 0 ? w.x0 + 1 : w.x1 - 1, end = xa + sx * (w.x1 - w.x0)
    for (let x0 = xa; sx > 0 ? x0 < end : x0 > end; x0 += sx) {
      var ok = true; for (let i = 0; i <= h; i++) if (!clear(x0 + sx * i, z)) ok = false
      if ((ok && ins(Fk, x0 - sx, z)) || (ok && ins(Fk, x0, z + 1))) return [z, sx, x0]
    }
  }
  return null
}
function rzbStairsPut(spec, V, k, h, yb, pick) {
  if (!pick) { spec.notes.push('no room for the stairs up to storey ' + (k + 2)); return }
  var z = pick[0], sx = pick[1], x0 = pick[2], cells = []
  for (let i = 0; i <= h; i++) {
    var x = x0 + sx * i
    for (let y = yb + 1; y <= yb + h; y++) V.rm(x, y, z)
    if (i >= 1 && i <= h - 1) V.rm(x, yb + h + 1, z)
    V.put(x, yb + 1 + i, z, 'stairs', { facing: sx > 0 ? 'east' : 'west', what: 'stairs up' })
    cells.push([x, z])
  }
  spec.stair_cells[k] = cells.concat([[x0 - sx, z], [x0 + sx * (h + 1), z]])
  ;(spec.spots_extra.stairs = spec.spots_extra.stairs || []).push([x0, yb + 1, z])
}

// ---- the roof: one height field over all the wings
function rzbWingTop(spec, w) { return rzbBaseY(spec, w.storeys - 1) + spec.h + 1 }
function rzbFallOf(w, x, z) {   // a shed roof's run, and how far (x, z) is up it from its low side
  var f = w.fall || 'south'
  if (f == 'east') return [w.x1 - w.x0, w.x1 - x]
  if (f == 'west') return [w.x1 - w.x0, x - w.x0]
  if (f == 'north') return [w.z1 - w.z0, z - w.z0]
  return [w.z1 - w.z0, w.z1 - z]
}
function rzbInWing(w, x, z) { return w.x0 <= x && x <= w.x1 && w.z0 <= z && z <= w.z1 }
function rzbRoofColumn(V, spec, S, owner, Fall, wallsAt, hole, x, z) {
  var kk = rzbK(x, z), y = S[kk], w = spec.wings[owner[kk]], L = rzbWingTop(spec, w), kind = w.roof
  if (hole && Math.abs(x - hole[0]) <= hole[2] && Math.abs(z - hole[1]) <= hole[2]) return
  var ns = RZB_DIRS.map(d => { var q = rzbK(x + RZB_DV[d][0], z + RZB_DV[d][1]); return rzbHas(S, q) ? S[q] : null })
  var insideOrWall = !!Fall[kk] && rzbInWing(w, x, z)
  var onLine = rzbHas(wallsAt, kk) && rzbInWing(w, x, z) && wallsAt[kk] == w.storeys - 1
  if (y < L) { V.put(x, y, z, 'eave', { half: 'top', what: 'engawa roof' }); return }
  if (kind == 'flat') { V.put(x, y, z, (onLine || !insideOrWall) ? 'roof_cap' : 'roof_flat'); return }
  var hi = ns.filter(n => n != null), higher = []
  RZB_DIRS.forEach((d, i) => { if (ns[i] != null && ns[i] > y) higher.push(d) })
  var role
  if (kind == 'shed') role = 'roof_half'
  else if (y == L && !insideOrWall) role = 'eave'
  else if (y == L) role = 'roof_wall'
  else if (!higher.length) role = 'ridge'
  else role = 'roof_slope'
  var up = null
  if (higher.length) {
    var best = -1e9; higher.forEach(d => { var v = S[rzbK(x + RZB_DV[d][0], z + RZB_DV[d][1])]; if (v > best) best = v })
    up = higher.filter(d => S[rzbK(x + RZB_DV[d][0], z + RZB_DV[d][1])] == best)[0]
  }
  if (role == 'roof_half') { var fo = rzbFallOf(w, x, z), t2 = Math.max(0, Math.min(fo[0], fo[1])); V.put(x, y, z, role, { half: t2 % 2 ? 'top' : 'bottom' }) }
  else if (role == 'eave' || role == 'ridge') V.put(x, y, z, role, { half: role == 'eave' ? 'bottom' : null, facing: up })
  else V.put(x, y, z, role, { facing: up })
  if (!insideOrWall) return
  var lo = hi.length ? Math.min.apply(null, hi) : y
  lo = Math.max(lo, L)
  if (onLine) { for (let yy = L; yy < y; yy++) V.put(x, yy, z, 'gable'); return }
  for (let yy = lo; yy < y; yy++) {
    var c0 = V.get(x, yy, z)
    if (c0 && (c0.role == 'ceiling' || c0.role == 'beam' || c0.role == 'floor_upper')) continue
    V.put(x, yy, z, yy == lo ? 'roof_fill' : 'gable')
  }
}

// ---- features
function rzbDeck(V, spec, spots) {   // planks flush with the floor round the court, posts on the outer edge at ends, corners and every 4
  var h = spec.h, D = spec.deck, F0 = rzbFoot(spec, 0), all = rzbKeysXZ(D)
  all.forEach(p => { V.put(p[0], 0, p[1], 'engawa', { what: 'engawa deck' }) })
  var outer = all.filter(p => RZB_DIRS.some(d => { var q = rzbK(p[0] + RZB_DV[d][0], p[1] + RZB_DV[d][1]); return !D[q] && !F0[q] })), Os = {}
  outer.forEach(p => { Os[rzbK(p[0], p[1])] = true })
  outer.forEach(p => {
    var nb = RZB_DIRS.filter(d => Os[rzbK(p[0] + RZB_DV[d][0], p[1] + RZB_DV[d][1])])
    var straight = nb.length == 2 && RZB_OPP[nb[0]] == nb[1]
    if (straight && (((p[0] + p[1]) % 4) + 4) % 4) return
    for (let y = 1; y < h; y++) V.put(p[0], y, p[1], 'post', { axis: 'y', what: 'engawa post' })
  })
  if (outer.length) { var o = outer[Math.floor(outer.length / 2)]; spots.engawa = [[o[0], 1, o[1]]] }
}
function rzbRunOf(V, spec, cand, free, inWalk, wallDir, y, f, fd) {
  var n = rzbCount(f.count != null ? f.count : 3, spec.need), best = null
  cand.forEach(p => {
    if (!free(p[0], p[1]) || inWalk(p)) return
    wallDir(p[0], p[1]).forEach(d => {
      var along = (d == 'north' || d == 'south') ? [1, 0] : [0, 1], row = [p], q = [p[0] + along[0], p[1] + along[1]]
      while (row.length < n && free(q[0], q[1]) && !inWalk(q) && wallDir(q[0], q[1]).indexOf(d) >= 0) { row.push(q); q = [q[0] + along[0], q[1] + along[1]] }
      if (best == null || row.length > best[0].length) best = [row, d]
    })
  })
  if (!best) return null
  best[0].forEach(q => { V.put(q[0], y, q[1], 'furniture', { what: String(f.what), blocks: fd.blocks, facing: RZB_OPP[best[1]], optional: fd.optional != null ? !!fd.optional : true }) })
  spec.spots_extra.counter = (spec.spots_extra.counter || []).concat(best[0].map(q => [q[0], y, q[1]]))
  return best[0][0]
}

// ---- the job: generation as a queue of small steps, so the game never waits on it for more than a few ms at a time.
// An item is a stage (a function; it may return more items, which run before the rest) or a loop { loop, n, i, fn } that
// calls fn(i) for i = 0..n-1, one call per step: the same shapes zz_rz_settle.js's rzsStep runs, a deadline checked between
// steps. rzbGenerate runs them all at once (node, offline, commands); rzbJob hands them to the planner's queue.
function rzbLoopItem(n, fn) { return { loop: true, n: n, i: 0, fn: fn } }
function rzbEach(list, ch, fn) { return rzbLoopItem(Math.ceil(list.length / ch), q => { var e = Math.min(list.length, (q + 1) * ch); for (let i = q * ch; i < e; i++) fn(list[i], i) }) }
function rzbRunAll(items, tick) {   // tick (profiling only): tick() -> a start mark, tick(mark, kind) records one step
  var q = items.slice()
  while (q.length) {
    var it = q.shift(); if (it == null) continue
    if (!it.loop) { var t0 = tick ? tick() : 0, more = it() || []; if (tick) tick(t0, 'stage', it); q = more.concat(q); continue }
    while (it.i < it.n) { var t1 = tick ? tick() : 0; it.fn(it.i++); if (tick) tick(t1, 'loop', it) }
  }
}
function rzbXZ(S) { var a = []; Object.keys(S).forEach(k => { var t = k.split(','); a.push([Number(t[0]), Number(t[1])]) }); return a }   // unsorted: only where order does not matter
function rzbAny(S) { for (var k in S) return true; return false }

function rzbJob(purpose, lotW, lotD, style, seed, extras, done) {
  var J = {}
  return [() => {
    var ex = rzbCopy(extras), front = ex.front || 'south'
    var W = (front == 'north' || front == 'south') ? lotW : lotD, D = (front == 'north' || front == 'south') ? lotD : lotW
    J.ex = ex; J.front = front; J.purpose = purpose; J.lotW = lotW; J.lotD = lotD; J.style = style; J.seed = seed
    J.spec = rzbPlan(purpose, W, D, style, seed, ex); J.V = rzbCells()
    return rzbBuildItems(J).concat([() => rzbFinishItems(J, done)])
  }]
}
function rzbGenerate(purpose, lotW, lotD, style, seed, extras) { var bp = null; rzbRunAll(rzbJob(purpose, lotW, lotD, style, seed, extras, b => { bp = b })); return bp }

function rzbBuildItems(J) {
  var spec = J.spec, V = J.V, nst = rzbMaxStoreys(spec), items = []
  items.push(() => {
    var F0 = rzbFoot(spec, 0)
    J.hasOpen = spec.wings.some(w => w.open)
    return [rzbEach(rzbXZ(F0), 32, p => { if (!rzbOnWall(F0, p[0], p[1])) V.put(p[0], 0, p[1], 'floor') }),
            () => { spec.wings.forEach(w => { if (!w.open) return; for (let x = w.x0; x <= w.x1; x++) for (let z = w.z0; z <= w.z1; z++) if (!F0[rzbK(x, z)]) V.put(x, 0, z, 'floor', { what: 'yard floor' }) }) }]
  })
  for (let k = 0; k < nst; k++) items.push(rzbStoreyStage(J, k))
  items.push(() => { rzbOpenYardDoor(V, spec) })
  if (spec.wings[0].storeys >= 2) for (let k = 0; k < spec.wings[0].storeys - 1; k++) items.push(rzbStairsStage(J, k))
  items.push(() => rzbRoofItems(J))
  items.push(() => rzbFeatureItems(J))
  items.push(() => rzbPlinthItems(J))
  items.push(() => rzbFurnishItems(J))
  items.push(() => { rzbLights(V, spec) })
  items.push(() => rzbSafeItems(J, 0))
  return items
}

// ---- per storey: columns, walls run by run, the door, the partition, the ceiling
function rzbStoreyStage(J, k) {
  return () => {
    var spec = J.spec, V = J.V, F = rzbFoot(spec, k); if (!rzbAny(F)) return []
    var h = spec.h, yb = rzbBaseY(spec, k), R = [], posts = {}, doorDone = [false]
    return rzbRunsItems(spec, F, R).concat([() => {
      R.forEach(r => { r.posts.forEach(i => { posts[rzbK(r.cells[i][0], r.cells[i][1])] = true }) })
      spec.posts[k] = posts
      rzbXZ(posts).forEach(p => { for (let y = yb + 1; y <= yb + h; y++) V.put(p[0], y, p[1], 'post', { axis: 'y' }) })
      return [rzbLoopItem(R.length, i => rzbStoreyRun(spec, V, k, yb, R[i], doorDone)),
              () => { if (k == 0 && !doorDone[0] && !J.hasOpen) rzbDoorAnywhere(V, spec, R, yb); if (k == 0) rzbPartitions(V, spec, F) },
              () => rzbCeilingItems(J, F, k, R)]
    }])
  }
}
function rzbStoreyRun(spec, V, k, yb, r, doorDone) {
  var face = r.dir == 'south' ? 'front' : r.dir == 'north' ? 'back' : 'side'
  if (k > 0) face = 'upper'
  var rule = String(spec.walls[face]), off = spec.R.next() < 0.5 ? 0 : 1
  for (let bi = 0; bi < r.posts.length - 1; bi++) {
    var a = r.posts[bi], b = r.posts[bi + 1], seg = r.cells.slice(a + 1, b)
    if (!seg.length) continue
    var ow = rzbBayWing(spec, seg)
    var mod = rzbBayModule(ow ? String(ow.walls[face] != null ? ow.walls[face] : rule) : rule, bi, off)
    if (k == 0 && face == 'front' && rule.indexOf('door') == 0 && !doorDone[0] && rzbIsDoorBay(spec, r, bi)) { mod = 'door'; doorDone[0] = true }
    if (spec.engawa && r.dir == spec.engawa.side && k == 0) mod = 'shoji'
    if (k == 0 && spec.nDeck && seg.some(p => spec.deck[rzbK(p[0] + RZB_DV[r.dir][0], p[1] + RZB_DV[r.dir][1])])) mod = 'shoji'
    rzbWallBay(V, spec, seg, r.dir, mod, yb, k)
  }
}
function rzbCeilingItems(J, F, k, R) {
  var spec = J.spec, V = J.V, h = spec.h, yb = rzbBaseY(spec, k), L = yb + h + 1, mode = spec.style.ceiling || 'beams', xs = {}, zs = {}
  R.forEach(r => { for (let i = 1; i < r.posts.length - 1; i++) { var c = r.cells[r.posts[i]]; if (r.dir == 'north' || r.dir == 'south') xs[c[0]] = true; else zs[c[1]] = true } })
  var Fn = rzbFoot(spec, k + 1)
  if (k > 0 && spec.upper_roles) mode = 'beams'
  var items = [rzbEach(rzbXZ(F), 24, p => {
    var x = p[0], z = p[1], above = !!Fn[rzbK(x, z)]
    if (rzbOnWall(F, x, z)) { if (above) V.put(x, L, z, 'beam', { what: 'girt under the wall above' }); return }
    if (above && rzbOnWall(Fn, x, z)) { V.put(x, L, z, 'beam', { what: 'girt under the wall above' }); return }
    if (mode == 'none' && !above) return
    if (mode == 'beams' && (xs[x] || zs[z])) { V.put(x, L, z, 'beam', { axis: xs[x] ? 'z' : 'x' }); return }
    V.put(x, L, z, above ? 'floor_upper' : 'ceiling')
  })]
  if (mode == 'support_ring') {   // her ring of TFC supports one in from the walls: posts at the ring's run ends, beams between
    var Fi = {}, ring = [], sp = {}
    items.push(rzbEach(rzbXZ(F), 32, p => { if (!rzbOnWall(F, p[0], p[1])) Fi[rzbK(p[0], p[1])] = true }))
    items.push(() => [rzbEach(rzbXZ(Fi), 32, p => { if (rzbOnWall(Fi, p[0], p[1])) ring.push(p) })])
    var RF = []
    items.push(() => rzbAny(Fi) ? rzbRunsItems(spec, Fi, RF) : [])
    items.push(() => { RF.forEach(r => { r.posts.forEach(i => { sp[rzbK(r.cells[i][0], r.cells[i][1])] = true }) }) })
    items.push(() => [rzbEach(ring, 16, p => {
      if (sp[rzbK(p[0], p[1])]) { for (let y = yb + 1; y <= yb + h; y++) V.put(p[0], y, p[1], 'sup_post', { what: 'support post (frame)' }) }
      else V.put(p[0], yb + h, p[1], 'sup_beam', { what: 'support beam (frame)' })
    })])
  }
  return items
}

// ---- the roof: one height field over all the wings, a column at a time
function rzbRoofItems(J) {
  var spec = J.spec, V = J.V, m = spec.margins, eng = spec.engawa, S = {}, owner = {}, items = []
  var mnx = 1e9, mxx = -1e9, mnz = 1e9, mxz = -1e9
  spec.wings.forEach(v => { mnx = Math.min(mnx, v.x0); mxx = Math.max(mxx, v.x1); mnz = Math.min(mnz, v.z0); mxz = Math.max(mxz, v.z1) })
  spec.wings.forEach((w, wi) => {
    var kind = w.roof; if (kind == null || kind == 'none') return
    var L = rzbWingTop(spec, w)
    var reach = (v, side) => (eng && side == eng.side) ? v : Math.min(v, spec.eave)
    var ew = reach(w.x0 == mnx ? m.west : 1, 'west'), ee = reach(w.x1 == mxx ? m.east : 1, 'east'), en = reach(w.z0 == mnz ? m.north : 1, 'north'), es = reach(w.z1 == mxz ? m.south : 1, 'south')
    items.push(rzbLoopItem(w.x1 + ee - (w.x0 - ew) + 1, ix => rzbRoofField(spec, S, owner, w, wi, kind, L, w.x0 - ew + ix, w.z0 - en, w.z1 + es)))
  })
  items.push(() => {
    if (spec.nDeck) { var L0 = rzbWingTop(spec, spec.wings[0]); rzbKeysXZ(spec.deck).forEach(p => { S[rzbK(p[0], p[1])] = L0 - 1; owner[rzbK(p[0], p[1])] = 0 }) }
    if (!rzbAny(S)) return []
    var Fall = rzbFoot(spec, 0), wallsAt = {}, nst = rzbMaxStoreys(spec), hole = spec.sky || null, sub = []
    for (let k = 0; k < nst; k++) sub.push(rzbWallsAtStage(spec, k, wallsAt))
    sub.push(() => [rzbEach(rzbXZ(S), 12, p => rzbRoofColumn(V, spec, S, owner, Fall, wallsAt, hole, p[0], p[1])), () => { spec.S = S }])
    return sub
  })
  return items
}
function rzbWallsAtStage(spec, k, wallsAt) { return () => { var Fk = rzbFoot(spec, k); return [rzbEach(rzbXZ(Fk), 32, p => { if (rzbOnWall(Fk, p[0], p[1])) wallsAt[rzbK(p[0], p[1])] = k })] } }
function rzbRoofField(spec, S, owner, w, wi, kind, L, x, za, zb) {   // one column of a wing's roof surface (S keeps the highest)
  var eng = spec.engawa
  for (let z = za; z <= zb; z++) {
    if (wi > 0 && w.workshop && rzbInWing(spec.wings[0], x, z)) continue
    var a = x - w.x0, b = w.x1 - x, c = z - w.z0, d = w.z1 - z, t = 0
    if (kind == 'flat') t = 0
    else if (kind == 'hip') t = Math.min(a, b, c, d)
    else if (kind == 'gable') t = w.ridge == 'x' ? Math.min(c, d) : Math.min(a, b)
    else if (kind == 'irimoya') { var tg = w.ridge == 'x' ? Math.min(c, d) : Math.min(a, b), ends = w.ridge == 'x' ? Math.min(a, b) : Math.min(c, d); t = ends >= 2 ? tg : Math.min(tg, Math.max(ends, 0)) }
    else if (kind == 'shed') { var fd = rzbFallOf(w, x, z); t = Math.floor(Math.max(0, Math.min(fd[0], fd[1])) / 2) }
    t = Math.max(0, t)
    var y = L + t
    if (eng && ((eng.side == 'east' && x > w.x1) || (eng.side == 'west' && x < w.x0)) && w === spec.wings[0]) y = L - 1
    var kk = rzbK(x, z)
    if (!rzbHas(S, kk) || y > S[kk]) { S[kk] = y; owner[kk] = wi }
  }
}

// ---- features
function rzbFeatureItems(J) {
  var spec = J.spec, V = J.V, f = spec.features, h = spec.h, w = spec.wings[0], F0 = rzbFoot(spec, 0), inside = {}, spots = spec.spots_extra, res = spec.reserved
  var cx = Math.floor((w.x0 + w.x1) / 2), cz = Math.floor((w.z0 + w.z1) / 2)
  J.inside0 = inside
  var items = [rzbEach(rzbXZ(F0), 32, p => { if (!rzbOnWall(F0, p[0], p[1])) inside[rzbK(p[0], p[1])] = true })]
  items.push(() => {   // fires: an irori in the middle, or firepits in a row
    var fires = []
    if (f.irori && Math.min(w.x1 - w.x0, w.z1 - w.z0) >= 6) fires.push([cx, cz])
    var nf = 0
    if (f.firepits) {
      var fp = f.firepits
      nf = rzbIsArr(fp) ? Math.max(1, Math.ceil(Number(spec.need[String(fp[1])] || 0) / Number(fp[2]))) : Number(fp)
      nf = Math.min(nf, Math.max(1, Math.floor((w.x1 - w.x0 - 1) / 5)))
    }
    if (nf) { var iw = w.x1 - w.x0 - 1; for (let i = 0; i < nf; i++) fires.push([w.x0 + 1 + Math.floor((i + 0.5) * iw / nf), cz]) }
    fires.forEach(p => {
      var x = p[0], z = p[1]; if (!inside[rzbK(x, z)]) return
      for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) if (inside[rzbK(x + dx, z + dz)]) V.put(x + dx, 0, z + dz, 'hearth_floor', { what: 'hearth stones' })
      V.put(x, 0, z, 'fire', { what: 'firepit', makes: (spec.roles.fire || {}).makes || null })
      ;(spots.firepit = spots.firepit || []).push([x, 1, z])
      for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) res[rzbK(x + dx, z + dz)] = true
      if (f.smoke_hole) { var c = V.get(x, rzbBaseY(spec, 0) + h + 1, z); if (c && c.role == 'ceiling') V.rm(x, rzbBaseY(spec, 0) + h + 1, z) }
    })
    if (!(f.smoke_hole && spec.S)) return []
    var tops = {}   // the smoke vent: the top of every gable end opens as a lattice
    return [rzbEach(Object.keys(V.c), 48, kk => { var c = V.c[kk]; if (!c || c.role != 'gable') return; var q = rzbK(c.dx, c.dz); if (!rzbHas(tops, q) || c.dy > tops[q]) tops[q] = c.dy }),
            () => { var ks = Object.keys(tops); if (!ks.length) return; var ymax = -1e9; ks.forEach(q => { if (tops[q] > ymax) ymax = tops[q] })
                    rzbXZ(tops).forEach(p => { var y = tops[rzbK(p[0], p[1])]; if (y >= ymax) V.put(p[0], y, p[1], 'window', { what: 'smoke vent', facing: null }) }) }]
  })
  if (f.forge) items.push(() => {
    var fx = cx, fz = (w.z1 - w.z0) >= 6 ? w.z0 + 2 : cz
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) if (inside[rzbK(fx + dx, fz + dz)]) V.put(fx + dx, 0, fz + dz, 'hearth_floor', { what: 'forge stones' })
    spots.forge = [[fx, 1, fz]]
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) res[rzbK(fx + dx, fz + dz)] = true
    var r = Number(f.open_sky || 1), cut = { ceiling: 1, beam: 1, roof_slope: 1, roof_fill: 1, ridge: 1, roof_wall: 1, gable: 1, roof_half: 1, roof_flat: 1 }
    return [rzbEach(Object.keys(V.c), 48, kk => { var c = V.c[kk]; if (c && Math.abs(c.dx - fx) <= r && Math.abs(c.dz - fz) <= r && c.dy > h && cut[c.role]) delete V.c[kk] })]
  })
  items.push(() => {
    if (f.kiln_pits) {
      var yard = spec.wings.filter(v => v.open)[0] || w, n = rzbCount(f.kiln_pits, spec.need), cand = []
      for (let z = yard.z0 + 1; z < yard.z1; z += 2) for (let x = yard.x0 + 1; x < yard.x1; x += 2) cand.push([x, z])
      var ym = (yard.x0 + yard.x1) / 2, zm = (yard.z0 + yard.z1) / 2
      cand.sort((p, q) => (Math.abs(p[0] - ym) + Math.abs(p[1] - zm)) - (Math.abs(q[0] - ym) + Math.abs(q[1] - zm)) || p[1] - q[1] || p[0] - q[0])
      cand.slice(0, n).forEach(p => { V.put(p[0], 0, p[1], 'dig', { blocks: ['air'], what: 'pit kiln hole' }); (spots.kiln_pit = spots.kiln_pit || []).push([p[0], 0, p[1]]) })
    }
    if (f.sawpit) {
      var sz = w.z0 + 2
      for (let dx = -1; dx <= 1; dx++) if (inside[rzbK(cx + dx, sz)]) V.put(cx + dx, 0, sz, 'dig', { blocks: ['air'], what: 'sawpit' })
      spots.sawpit = [[cx, 0, sz]]
      for (let dx = -1; dx <= 1; dx++) res[rzbK(cx + dx, sz)] = true
      spots.chopping = [[cx, 1, sz + 2]]
    }
  })
  items.push(() => {
    var eng = spec.engawa
    if (eng) {
      var sx = eng.side == 'east' ? 1 : -1, xw = sx > 0 ? w.x1 : w.x0, pz = {}
      rzbRuns(spec, F0).forEach(r => { if (r.dir == eng.side) r.posts.forEach(i => { pz[r.cells[i][1]] = true }) })
      for (let i = 1; i <= eng.depth; i++) for (let z = w.z0; z <= w.z1; z++) V.put(xw + sx * i, 0, z, 'engawa', { what: 'engawa deck' })
      Object.keys(pz).map(v => Number(v)).sort((u, v) => u - v).forEach(z => { for (let y = 1; y < h; y++) V.put(xw + sx * eng.depth, y, z, 'post', { axis: 'y', what: 'engawa post' }) })
      spots.engawa = [[xw + sx, 1, Math.floor((w.z0 + w.z1) / 2)]]
    }
    if (spec.nDeck) rzbDeck(V, spec, spots)
  })
  if (f.shrine) items.push(() => {
    spots.shrine = [[cx, 1, w.z0 + 1]]
    for (let dx = -1; dx <= 1; dx++) res[rzbK(cx + dx, w.z0 + 1)] = true
    rzbXZ(inside).forEach(p => { V.put(p[0], 0, p[1], 'hearth_floor', { what: 'stone floor' }) })
  })
  return items
}

// ---- plinth stones along the outside of the wall foot (in x, z order: where two walls reach one cell, the first wins)
function rzbPlinthItems(J) {
  var spec = J.spec, V = J.V
  if (spec.style.base != 'plinth' || !spec.roles.plinth) return []
  var F0 = rzbFoot(spec, 0), B = []
  return [rzbEach(rzbXZ(F0), 32, p => { if (rzbOnWall(F0, p[0], p[1])) B.push(p) }),
          () => { B.sort(rzbCmpXZ); return [rzbEach(B, 16, p => rzbPlinthAt(spec, V, F0, p[0], p[1]))] }]
}
function rzbPlinthAt(spec, V, F0, x, z) {
  var c = V.get(x, 1, z); if (!c || (c.role != 'wall_base' && c.role != 'post')) return
  RZB_DIRS.forEach(d => {
    var q = [x + RZB_DV[d][0], z + RZB_DV[d][1]]
    if (F0[rzbK(q[0], q[1])] || V.get(q[0], 1, q[1]) || V.get(q[0], 0, q[1])) return
    if (!(q[0] >= 0 && q[0] < spec.W && q[1] >= 0 && q[1] < spec.D)) return
    if (spec.door && Math.abs(q[0] - spec.door[0]) + Math.abs(q[1] - spec.door[2]) <= 1) return
    V.put(q[0], 1, q[1], 'plinth', { facing: RZB_OPP[d], optional: true })
  })
}

// ---- furniture, built into the rooms: one piece per step
function rzbFurnishItems(J) {
  var spec = J.spec, nst = rzbMaxStoreys(spec), want = []
  var rank = { bed: 0, run: 1, near_forge: 2, corner: 3, wall: 4, between_columns: 5, hung: 6 }
  spec.furniture.forEach(f => { var n = rzbCount(f.count != null ? f.count : 1, spec.need), nd = rzbCount(f.need != null ? f.need : 0, spec.need); if (f.place == 'run') n = 1; for (let i = 0; i < n; i++) want.push([f, i < nd]) })
  want = want.map((p, i) => [p[0], p[1], i])
  want.sort((p, q) => { var a = rank[p[0].place || 'wall'], b = rank[q[0].place || 'wall']; a = a == null ? 9 : a; b = b == null ? 9 : b; return a - b || p[2] - q[2] })   // stable
  J.want = want
  var items = []
  for (let k = 0; k < nst; k++) items.push(rzbFurnishStoreyStage(J, k))
  items.push(() => { J.want.forEach(p => { spec.notes.push('no room for ' + p[0].what + (p[1] ? ' (needed!)' : '')) }) })
  return items
}
function rzbFurnishStoreyStage(J, k) {
  return () => {
    var spec = J.spec, V = J.V, F = rzbFoot(spec, k); if (!rzbAny(F)) return []
    var yb = rzbBaseY(spec, k), y = yb + 1, reserved = spec.reserved
    var C = { k: k, yb: yb, y: y, inside: {}, walk: {}, wd: {}, start: null, left: [] }
    var SOL = { wall: 1, wall_base: 1, post: 1, sup_post: 1, shoji: 1, lintel: 1 }
    C.solid = (x, z) => { var c = V.get(x, y, z); return !!c && !!SOL[c.role] }
    C.free = (x, z) => { if (!C.inside[rzbK(x, z)] || V.get(x, y, z) || V.get(x, y + 1, z) || reserved[rzbK(x, z)]) return false; var b = V.get(x, yb, z); return !(b && (b.role == 'dig' || b.role == 'fire')) }
    C.wallDir = (x, z) => { var kk = rzbK(x, z); if (!rzbHas(C.wd, kk)) C.wd[kk] = RZB_DIRS.filter(d => C.solid(x + RZB_DV[d][0], z + RZB_DV[d][1])); return C.wd[kk] }   // walls do not move while furnishing
    C.inWalk = p => !!C.walk[rzbK(p[0], p[1])]
    return [rzbEach(rzbXZ(F), 32, p => { if (!rzbOnWall(F, p[0], p[1])) C.inside[rzbK(p[0], p[1])] = true }),
      () => {
        if (k == 0) spec.wings.forEach(wv => { if (!wv.open) return; for (let x = wv.x0; x <= wv.x1; x++) for (let z = wv.z0; z <= wv.z1; z++) if (!F[rzbK(x, z)]) C.inside[rzbK(x, z)] = true })
        var door = spec.door
        if (k == 0 && door) C.start = [door[0] - RZB_DV[door[3]][0], door[2] - RZB_DV[door[3]][1]]
        else if (k > 0 && spec.stair_cells[k - 1]) { var sc = spec.stair_cells[k - 1]; C.start = sc[sc.length - 2] }
        if (!(C.start && C.inside[rzbK(C.start[0], C.start[1])])) return []
        C.par = {}; C.q = [C.start]; C.qi = 0; C.par[rzbK(C.start[0], C.start[1])] = null
        var n = 0; for (var kk in C.inside) n++
        return [rzbLoopItem(Math.ceil((n + 1) / 16), () => rzbFurnishBfs(C, 16)), () => rzbFurnishWalk(spec, C)]
      },
      () => {
        Object.keys(spec.stair_cells).forEach(kk => { spec.stair_cells[kk].forEach(p => { reserved[rzbK(p[0], p[1])] = true }) })
        var ins = rzbXZ(C.inside)
        return [rzbEach(ins, 24, p => { C.wallDir(p[0], p[1]) }), () => {
          var st = C.start, cand = ins.filter(p => C.wd[rzbK(p[0], p[1])].length)
          var key = {}; cand.forEach(p => { key[rzbK(p[0], p[1])] = [C.wd[rzbK(p[0], p[1])].length, st ? Math.abs(p[0] - st[0]) + Math.abs(p[1] - st[1]) : 0] })
          cand.sort((p, q) => { var a = key[rzbK(p[0], p[1])], b = key[rzbK(q[0], q[1])]; return b[0] - a[0] || b[1] - a[1] || p[0] - q[0] || p[1] - q[1] })
          C.cand = cand
          var shop = spec.wings.filter(w => w.workshop)[0] || null
          C.candShop = shop ? cand.filter(p => rzbInWing(shop, p[0], p[1]) && !rzbInWing(spec.wings[0], p[0], p[1])).concat(cand) : cand
          return [rzbEach(J.want, 1, it => rzbFurnishOne(J, C, it)), () => { J.want = C.left }]
        }]
      }]
  }
}
function rzbFurnishBfs(C, n) {   // the walking path: breadth-first from the door (or the stairs) over the floor, n cells a step
  for (let s = 0; s < n && C.qi < C.q.length; s++) {
    var p = C.q[C.qi]; C.qi++
    for (let di = 0; di < 4; di++) { var d = RZB_DIRS[di], n2 = [p[0] + RZB_DV[d][0], p[1] + RZB_DV[d][1]], k2 = rzbK(n2[0], n2[1])
      if (rzbHas(C.par, k2) || !C.inside[k2] || C.solid(n2[0], n2[1])) continue
      C.par[k2] = p; C.q.push(n2) }
  }
}
function rzbFurnishWalk(spec, C) {   // the path from the door to the middle of every wing stays clear
  var k = C.k, par = C.par, walk = C.walk, start = C.start
  spec.wings.forEach(wv => {
    if (wv.storeys <= k && !(k == 0 && wv.open)) return
    var tgt = [Math.floor((wv.x0 + wv.x1) / 2), Math.floor((wv.z0 + wv.z1) / 2)]
    if (!rzbHas(par, rzbK(tgt[0], tgt[1]))) {
      var near = rzbXZ(par); if (!near.length) return
      var best = null; near.forEach(a => { var s = Math.abs(a[0] - tgt[0]) + Math.abs(a[1] - tgt[1]); if (best == null || s < best[0] || (s == best[0] && (a[0] < best[1][0] || (a[0] == best[1][0] && a[1] < best[1][1])))) best = [s, a] })
      tgt = best[1]
    }
    var pp = tgt; while (pp != null) { walk[rzbK(pp[0], pp[1])] = true; pp = par[rzbK(pp[0], pp[1])] }
  })
  walk[rzbK(start[0], start[1])] = true
  RZB_DIRS.forEach(d => { walk[rzbK(start[0] + RZB_DV[d][0], start[1] + RZB_DV[d][1])] = true })
}
function rzbFurnishOne(J, C, it) {
  var spec = J.spec, V = J.V, M = rzbMods(), spots = spec.spots_extra, k = C.k, y = C.y, cand = C.cand, free = C.free, inWalk = C.inWalk, wallDir = C.wallDir
  var f = it[0], needed = it[1], what = String(f.what), place = String(f.place || 'wall'), fd = M.furniture[what], got = null
  if (k > 0 && (what == 'bed' || what == 'counter' || what == 'anvil' || what == 'quern' || what == 'workbench')) { C.left.push(it); return }
  if (place == 'bed') {
    for (let i = 0; i < cand.length && !got; i++) { var p = cand[i]
      if (!free(p[0], p[1]) || inWalk(p)) continue
      var ws = wallDir(p[0], p[1]), fdir = RZB_OPP[ws[0]], q2 = [p[0] + RZB_DV[fdir][0], p[1] + RZB_DV[fdir][1]]
      if (!free(q2[0], q2[1]) || inWalk(q2)) continue
      V.put(p[0], y, p[1], 'bed_head', { what: 'bed', blocks: fd.blocks, facing: ws[0], makes: fd.makes || null, optional: !needed })
      V.put(q2[0], y, q2[1], 'bed_foot', { what: 'bed', blocks: fd.blocks, facing: ws[0], makes: fd.makes || null, optional: !needed })
      got = p; (spots.bed = spots.bed || []).push([p[0], y, p[1]]) }
  } else if (place == 'run') {
    got = rzbRunOf(V, spec, cand, free, inWalk, wallDir, y, f, fd)
  } else if (place == 'hung') {
    var hc = f.trade ? C.candShop : cand
    for (let i = 0; i < hc.length && !got; i++) { var p = hc[i]
      if ((inWalk(p) && k == 0) || V.get(p[0], y + 1, p[1])) continue
      var lowc = V.get(p[0], y, p[1])
      if (lowc && (lowc.role == 'bed_head' || lowc.role == 'bed_foot')) continue
      if (!lowc && inWalk(p)) continue
      var ws = wallDir(p[0], p[1])
      V.put(p[0], y + 1, p[1], 'furniture', { what: what, blocks: fd.blocks, facing: RZB_OPP[ws[0]], against: ws[0], optional: (fd.optional != null ? !!fd.optional : true) && !needed })
      got = p }
  } else {
    var pool = f.trade ? C.candShop : cand
    if (place == 'between_columns') pool = cand.filter(p => !RZB_DIRS.some(d => { var c = V.get(p[0] + RZB_DV[d][0], y, p[1] + RZB_DV[d][1]); return c && (c.role == 'post' || c.role == 'sup_post') })).concat(cand)
    if (place == 'near_forge' && spots.forge) {
      var fx = spots.forge[0][0], fz = spots.forge[0][2]
      pool = rzbXZ(C.inside).filter(p => Math.max(Math.abs(p[0] - fx), Math.abs(p[1] - fz)) == 2)
      pool.sort((a, b) => (Math.abs(a[0] - fx) + Math.abs(a[1] - fz)) - (Math.abs(b[0] - fx) + Math.abs(b[1] - fz)) || a[0] - b[0] || a[1] - b[1])
    }
    if (place == 'corner') pool = pool.filter(p => wallDir(p[0], p[1]).length >= 2).concat(pool)
    for (let i = 0; i < pool.length && !got; i++) { var p = pool[i]
      if (!free(p[0], p[1]) || inWalk(p)) continue
      var ws = wallDir(p[0], p[1]); if (!ws.length) ws = ['north']
      V.put(p[0], y, p[1], 'furniture', { what: what, blocks: fd.blocks, facing: RZB_OPP[ws[0]], makes: fd.makes || null, optional: !!fd.optional && !needed })
      got = p }
  }
  if (got) {
    var key = (what == 'chest' || what == 'vessel' || what == 'barrel') ? 'container' : what
    if (place != 'bed' && place != 'run') (spots[key] = spots[key] || []).push([got[0], y + (place == 'hung' ? 1 : 0), got[1]])
  } else C.left.push(it)
}
function rzbLights(V, spec) {
  if (!spec.features.lights || !spec.roles.light) return
  Object.keys(spec.posts).map(v => Number(v)).sort((u, v) => u - v).forEach(k => {
    var F = rzbFoot(spec, k), y = rzbBaseY(spec, k) + 2
    rzbKeysXZ(spec.posts[k]).forEach((p, i) => {
      if (i % 2) return
      for (let di = 0; di < 4; di++) { var d = RZB_DIRS[di], q = [p[0] + RZB_DV[d][0], p[1] + RZB_DV[d][1]]
        if (!F[rzbK(q[0], q[1])] || rzbOnWall(F, q[0], q[1]) || V.get(q[0], y, q[1])) continue
        var b = V.get(q[0], y - 1, q[1]); if (b && (b.role == 'bed_head' || b.role == 'bed_foot' || b.role == 'stairs')) continue
        var a = V.get(q[0], y + 1, q[1]); if (a && a.role == 'stairs') continue
        V.put(q[0], y, q[1], 'light', { facing: d, against: RZB_OPP[d], optional: true }); break }
    })
  })
}

// ---- physics: earth never stands over a gap or by an opening (buildorder.py is the full check, offline)
var RZB_SR = { wall: 1, wall_base: 1, post: 1, lintel: 1, beam: 1, sup_post: 1, sup_beam: 1, floor: 1, floor_upper: 1, hearth_floor: 1, roof_wall: 1,
               roof_fill: 1, gable: 1, roof_flat: 1, chimney: 1, engawa: 1, roof_cap: 1 }
function rzbSafeSolid(V, x, y, z) { if (y < 0) return true; var c = V.get(x, y, z); if (!c) return y == 0; if ((c.blocks && c.blocks.length == 1 && c.blocks[0] == 'air') || c.role == 'dig') return false; return !!RZB_SR[c.role] }
function rzbSafeItems(J, it) {   // up to 3 rounds: find the earth that would slide, turn it to timber
  return [() => {
    var V = J.V, spec = J.spec, keys = Object.keys(V.c), bad = []
    return [rzbEach(keys, 24, kk => { var c = V.c[kk]; if (c && rzbSafeBad(spec, V, c)) bad.push([c.dx, c.dy, c.dz]) }), () => {
      bad.forEach(p => { var c = V.get(p[0], p[1], p[2]); V.put(p[0], p[1], p[2], 'lintel', { axis: 'y', what: 'timber where earth would slide (was ' + c.role + ')' }) })
      return bad.length && it < 2 ? rzbSafeItems(J, it + 1) : []
    }]
  }]
}
function rzbSafeBad(spec, V, c) {
  var x = c.dx, y = c.dy, z = c.dz
  if (y <= 0 || c.blocks || !rzbSlidesDef(rzbRoleDef(spec, c.role, y))) return false
  if (!rzbSafeSolid(V, x, y - 1, z)) return true
  if (rzbSafeSolid(V, x, y + 1, z)) return false
  var sides = 0; RZB_DIRS.forEach(d => { if (rzbSafeSolid(V, x + RZB_DV[d][0], y, z + RZB_DV[d][1])) sides++ })
  if (sides >= 2) return false
  if (RZB_DIRS.every(d => rzbSafeSolid(V, x + RZB_DV[d][0], y, z + RZB_DV[d][1]) || rzbSafeSolid(V, x + RZB_DV[d][0], y - 1, z + RZB_DV[d][1]))) return false
  return true
}

// ---- out: blocks, turned to the front, in build order (no comparison sort: cells go into a grid by turned x, z, then into
// buckets by build order key (digs deepest first, then by height and rank, furniture last), and the buckets are joined)
function rzbRotDir(d, k) { var i = RZB_DIRS.indexOf(d); return i < 0 ? d : RZB_DIRS[(i + k) % 4] }
function rzbFinishItems(J, done) {
  var spec = J.spec, V = J.V, k = ((RZB_DIRS.indexOf(spec.front) - 2) % 4 + 4) % 4, W = spec.W, D = spec.D, out = [], G = {}, B = {}, lim = [1e9, 1e9, -1e9, -1e9], res = {}
  var turn = (x, z) => { for (let i = 0; i < k; i++) { var t = i % 2 == 0 ? [D - 1 - z, x] : [W - 1 - z, x]; x = t[0]; z = t[1] } return [x, z] }
  return [() => [rzbEach(Object.keys(V.c), 16, kk => { var o = rzbOutCell(spec, V.c[kk], k, turn); if (!o) return; out.push(o)
                   lim[0] = Math.min(lim[0], o[0].dx); lim[1] = Math.min(lim[1], o[0].dz); lim[2] = Math.max(lim[2], o[0].dx); lim[3] = Math.max(lim[3], o[0].dz) })],
          () => [rzbEach(out, 48, e => { var g = rzbK(e[0].dx, e[0].dz); (G[g] = G[g] || []).push(e) })],
          () => [rzbLoopItem(Math.max(0, lim[2] - lim[0] + 1), i => { var x = lim[0] + i
                   for (let z = lim[1]; z <= lim[3]; z++) { var L = G[rzbK(x, z)]; if (L) L.forEach(e => { var b = String(e[1]); (B[b] = B[b] || []).push(e[0]) }) } })],
          () => { var cells = []; Object.keys(B).map(v => Number(v)).sort((a, b) => a - b).forEach(p => { B[String(p)].forEach(o => { cells.push(o) }) }); res.cells = cells },
          () => {
            var tp = p => { var t = turn(p[0], p[2]); return [t[0], p[1], t[1]] }, spots = {}
            Object.keys(spec.spots_extra).sort().forEach(key => { spots[key] = spec.spots_extra[key].map(tp) })
            if (spec.door) spots.door = [tp(spec.door)]
            var w0 = spec.wings[0]
            spots.middle = [tp([Math.floor((w0.x0 + w0.x1) / 2), 1, Math.floor((w0.z0 + w0.z1) / 2)])]
            var cells = res.cells
            if (typeof rzSupportsFor == 'function') { try { var s2 = rzSupportsFor(cells); if (s2 && s2.length) cells = s2 } catch (e) { spec.notes.push('supports hook: ' + e) } }   // the supports workstream's frames, if it is loaded
            var nst = rzbMaxStoreys(spec), roofs = {}
            spec.wings.forEach(w => { roofs[String(w.roof)] = true })
            done({ why: spec.why + '. Generated (zz_rz_settle_build.js) from modules: ' + spec.shape + ', ' + Object.keys(roofs).sort().join('/') + ' roof, ' + nst + ' storey' + (nst > 1 ? 's' : '') + '; style ' + spec.style_name + '.',
                   kind: J.purpose, purpose: J.purpose, front: J.front, size: k % 2 == 0 ? [W, D] : [D, W], door: spots.door ? spots.door[0] : null, spots: spots,
                   gen: { purpose: J.purpose, w: J.lotW, d: J.lotD, style: J.style || null, seed: String(J.seed), extras: J.ex },
                   spec: { shape: spec.shape, plan: spec.plan, wings: spec.wings, eave: spec.eave, engawa: spec.engawa, storeys: nst }, notes: spec.notes, cells: cells })
          }]
}
function rzbOutCell(spec, c, k, turn) {   // -> [cell, build order key] or null (a role the kit has no block for)
  if (!c) return null
  var role = c.role, y = c.dy
  var rd = (role == 'furniture' || role == 'bed_head' || role == 'bed_foot') ? null : rzbRoleDef(spec, role, y)
  var blocks = c.blocks || (rd ? rd.blocks : null)
  if (role == 'dig') blocks = ['air']
  if (!blocks) return null
  var o = { dx: c.dx, dy: y, dz: c.dz, role: role, what: c.what || role.replace(/_/g, ' '), blocks: rzbList(blocks).map(v => String(v)),
            items: c.items || (rd && rd.items ? rzbList(rd.items).map(v => String(v)) : null), facing: c.facing || null, axis: c.axis || (rd && rd.axis ? rd.axis : null),
            half: c.half || (rd && rd.half ? rd.half : null), against: c.against || null,
            optional: c.optional != null ? !!c.optional : !!(rd && rd.optional), makes: c.makes || (rd && rd.makes ? rd.makes : null) }
  if (role == 'beam' && o.axis == 'along') o.axis = null
  var t = turn(o.dx, o.dz); o.dx = t[0]; o.dz = t[1]; o.facing = rzbRotDir(o.facing, k); o.against = rzbRotDir(o.against, k)
  if (k % 2 && (o.axis == 'x' || o.axis == 'z')) o.axis = o.axis == 'x' ? 'z' : 'x'
  var rk = rzbHas(RZB_RANK, role) ? RZB_RANK[role] : 5, dig = role == 'dig'
  var key = ((((dig ? 0 : 1) * 200 + (dig ? -y : 0) + 100) * 2 + (rk >= 10 ? 1 : 0)) * 200 + y + 100) * 40 + rk + 10
  return [o, key]
}

// For the lot planner: the footprint, ground footprint, door and front of what rzbGenerate would make, from the plan alone
// (the whole lot is the footprint; the door sits on the front edge). Same answer rzsGeometry gives for the full blueprint.
function rzbGeometry(purpose, w, d, style, seed, extras) {
  var bp = rzbGenerate(purpose, w, d, style, seed, extras)
  var foot = [], seen = {}, bb = [1e9, 1e9, -1e9, -1e9]
  bp.cells.forEach(c => { var k = c.dx + ',' + c.dz; if (seen[k]) return; seen[k] = 1; foot.push([c.dx, c.dz]); bb[0] = Math.min(bb[0], c.dx); bb[1] = Math.min(bb[1], c.dz); bb[2] = Math.max(bb[2], c.dx); bb[3] = Math.max(bb[3], c.dz) })
  var base = []; seen = {}
  bp.cells.forEach(c => { if (c.role != 'dig' && c.dy <= 1) { var k = c.dx + ',' + c.dz; if (!seen[k]) { seen[k] = 1; base.push([c.dx, c.dz]) } } })
  return { foot: foot, base: base, bb: bb, door: bp.door ? [bp.door[0], bp.door[2]] : null, front: bp.front, bp: bp }
}

// ---- the settlement planner's side (zz_rz_settle.js calls these; see INTEGRATION.md)
// A program entry {"id": "house", "gen": "house", "per": "kitsune", "phase": 2, "style": null, "lot": null, "extras": {}} makes a
// blueprint per kitsune, sized by rzbFootprintFor from what it is for (her role, the colony's size, the stock targets).
var RZB_GEN = {}   // name -> the blueprint generated for the plan being made; rzbCommitGen writes them to blueprints.json
function rzbProgramArgs(p, k, c) {
  var ids = Object.keys(c.members), per = p.per == 'kitsune', mid = per ? ids[k] : null, ex = rzbCopy(p.extras)
  if (ex.members == null) ex.members = ids.length
  if (mid != null) { if (ex.occupants == null) ex.occupants = 1; var m = c.members[mid]; if (m && m.role != null && ex.role == null) ex.role = String(m.role) }
  if (String(p.gen) == 'storehouse' && ex.stock == null && ex.slots == null) {   // as many vessels and chests as the stock targets fill
    var R = null; try { R = rzpNorm(JsonIO.read('rz_teach/colony_roles.json')) } catch (e) { }
    if (R && R.materials) { ex.stock = {}; Object.keys(R.materials).sort().forEach(mk => { var t = Number(R.materials[mk].target || 0); if (t > 0) ex.stock[mk] = t }) }
  }
  var home = c.places && c.places.home ? c.places.home.x + ',' + c.places.home.z : ''
  var name = 'gen_' + String(p.id) + (per ? '_' + String(c.members[mid].name).toLowerCase() : Number(p.count || 1) > 1 ? '_' + (k + 1) : '')
  if (ex.vary == null && per) ex.vary = name
  var lot = p.lot ? [Number(p.lot[0]), Number(p.lot[1])] : rzbFootprintFor(String(p.gen), ex)
  return { name: name, purpose: String(p.gen), w: lot[0], d: lot[1], style: p.style ? String(p.style) : null, seed: name + '@' + home, extras: ex }
}
function rzbGenStages(todo) {   // a stage per generated building; it expands into the building's own small steps (rzbJob)
  RZB_GEN = {}
  return todo.filter(t => t.gen).map(t => rzbGenStage(t))
}
function rzbGenStage(t) {
  return () => {
    var a = t.gen, got = {}
    return rzbJob(a.purpose, a.w, a.d, a.style, a.seed, a.extras, bp => { got.bp = bp }).concat([() => {
      var bp = got.bp
      bp.generated = { purpose: a.purpose, w: a.w, d: a.d, style: a.style, seed: a.seed, extras: a.extras }
      RZB_GEN[a.name] = bp
    }, () => { t.g = rzsGeometry(a.name, got.bp, null) }])
  }
}
function rzbCommitGen(all) {   // the last plan's generated blueprints out, this plan's in (the turned copies <name>@<id> are made from them)
  Object.keys(all).forEach(k => { if (all[k] && all[k].generated) delete all[k] })
  Object.keys(RZB_GEN).forEach(k => { all[k] = RZB_GEN[k] })
}
if (typeof module != 'undefined') module.exports = { rzbJob: rzbJob, rzbRunAll: rzbRunAll, rzbProgramArgs: rzbProgramArgs, rzbGenStages: rzbGenStages, rzbCommitGen: rzbCommitGen, rzbGenerate: rzbGenerate, rzbFootprintFor: rzbFootprintFor, rzbGeometry: rzbGeometry, rzbRng: rzbRng }

// Rhino: strings read from JSON can be Java strings, which are typeof 'object' and have a length() method: never take them for a style or a list
function rzbIsStyleObj(v) { return v != null && typeof v == 'object' && v.frame != null }
function rzbIsArr(v) { return Array.isArray(v) || (v != null && typeof v == 'object' && typeof v.length == 'number') }

// ======================================================================== zz_rz_settle_farm.js (farm workstream, unchanged)
// The kitsune's fields and the aqueduct that waters them: a stage of the settlement planner (zz_rz_settle.js), loaded after it.
// Overnight farm workstream, 2026-12-09. Replaces the program entry 'farm' (four copies of the fixed 12x12 field2_fence).
// Offline it runs under node (parked/overnight/farm/node_farm.js) on the save-file surface; farm_check.py re-checks the result
// against TFC's own rules, independently of this code.
//
// The rules it uses, read from the jars (TerraFirmaCraft 3.2.28, kubejs_tfc 1.3.5) and the save files:
//  * Hydration (FarmlandBlock.getHydration + findMinCostWater): water directly above the farmland gives 100. Otherwise TFC looks
//    for fresh water (tag tfc:hydrating = #tfc:any_fresh_water) in the 9x9 square round the farmland (|dx|,|dz| <= 4) at the
//    farmland's own height (cost = max(|dx|,|dz|)) and one below it (cost + 2), takes the cheapest, and gives
//      hydration = clamp(int(60 * rainfall / 500) + 20 * (5 - cost), 0, 100)       (no water within reach: cost 5, rain only)
//    An aqueduct counts: it is a fluid-logged block whose fluid state is water. So a ditch of aqueducts flush with the field
//    gives 80 / 60 / 40 / 20 (+ rain) to farmland 1 / 2 / 3 / 4 blocks away.
//  * Crops (CropHelpers.growthTickStep, every 2 days): growth per tick = 1/(24 days) x uniform(0.9, 1.1), plus half the primary
//    nutrient it eats (it eats 1/(12 days) a tick): 24 days to ripen on spent soil, 12 on full soil. It only grows while the
//    farmland's hydration and the temperature sit in its climate range (data/*/tfc/climate_ranges/crop/*.json).
//    Eating a nutrient gives each of the other two 1/6 of it back (IFarmland.consumeNutrientAndResupplyOthers); nothing else
//    restores soil (there is no fallow regrowth in 3.2.28: a resting strip needs compost). Harvest: tfc:crop_yield_uniform,
//    0 .. uniform(6, 10) by the crop's yield (the same for kubejs_tfc crops). cropGrowthModifier = cropExpiryModifier = 1.0.
//  * Aqueducts (AqueductBlock): a block opens toward each aqueduct beside it at the same height; one with exactly one aqueduct
//    neighbour also opens straight out the far side. An empty one fills from an open side holding a source or falling water
//    (level 8) or a full aqueduct that is not fed from it, and it empties again when its feed goes. So a run fed at one open end
//    from the tarn carries water its whole length with no sources added (Milk's 128 blocks on test island A: tfc:rock/aqueduct/
//    basalt, all y100, dirt under every one, fed by the pond through the run's straight open end at z159). The far open end
//    spills, so every line ends against a brick cap. Water steps down only at a fall: on a straight stretch the upper run ends,
//    one cell is left open with a floor, the lower run starts beyond it facing the same way.
//  * Hump bridge where a road crosses (her build at x212 z236-238): cobble beside the channel, rope bridge stairs at y+1 one
//    out from the cobble, a 3-wide rope bridge deck at y+2 over the channel, for every row of the road.
//
// Hooks: rzsPlanJob must expose J.ctx and run rzsFarmStage before "6. the plan" (see INTEGRATION.md). rzsCommit and
// rzsPreview are wrapped below; rzpFind gets a 'farmcell' finder for col_field.

var RZF_DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]], RZF_DN = ['north', 'east', 'south', 'west']
var RZF_INF = 1e18
var RZF_POP = 30, RZF_POPB = 35, RZF_POPA = 10, RZF_CH = 64, RZF_GROW = 25   // per-call budgets: heap pops (reach, backward, A*), cells, field growth steps
var RZF_DEF = {
  food: { per_member_day: 0.444, extra_mouths: 1, margin: 2.0 },
  crop: { yield: 5, grow_days: 18, season: 0.6 },
  hydration: { rain_part: 0, target: 40 },
  rotation: ['nitrogen', 'phosphorous', 'potassium'], fallow: 1,
  path_every: 2, level_band: 1, max_fields: 3, min_field: 24, max_field: 200, reserve: 0.5,
  seed: { aq: 0.3, fields: 3.0, plaza: 0.3 },
  aqueduct: { block: 'tfc:rock/aqueduct/basalt', brick: 'tfc:rock/bricks/basalt', cobble: 'tfc:rock/cobble/basalt',
              deck: 'mcw_tfc_aio:bridges/mangrove_bridges/rope_mangrove_bridge', stair: 'mcw_tfc_aio:bridges/mangrove_bridges/mangrove_rope_bridge_stair',
              drop: 60, cut: 3, raise: 0.5, arch: 8, tree: 10, bridge: 8, near: [2, 6], off_road: 6, far: 0.6, far_cap: 12, arch_every: 4, segment: 24, pops: 400000 },
  phase: 2, aq_phase: 2
}
function rzfMerge(a, b) { var o = {}; Object.keys(a).forEach(k => { var v = b != null && b[k] != null ? b[k] : a[k]; o[k] = (a[k] && typeof a[k] == 'object' && !Array.isArray(a[k]) && v && typeof v == 'object' && !Array.isArray(v)) ? rzfMerge(a[k], v) : v }); return o }

// ---- how much field: food per day over what a crop block gives per day, plus the resting strips
function rzfNeed(F, members) {
  var day = (members + Number(F.food.extra_mouths)) * Number(F.food.per_member_day) * Number(F.food.margin)
  var perBlock = Number(F.crop.yield) * Number(F.crop.season) / Number(F.crop.grow_days)
  var crop = Math.ceil(day / perBlock), G = F.rotation.length, rest = Number(F.fallow)
  return { food_day: Math.round(day * 1000) / 1000, per_block_day: Math.round(perBlock * 1000) / 1000, crop_cells: crop, farmland: Math.ceil(crop * (G + rest) / G) }
}
// hydration at Chebyshev distance d from a ditch at the field's height (TFC FarmlandBlock), and how far a ditch reaches for the target
function rzfHyd(F, d) { var c = d >= 1 && d <= 4 ? d : 5; return Math.max(0, Math.min(100, Number(F.hydration.rain_part) + 20 * (5 - c))) }
function rzfReach(F) { var R = 0; for (let d = 1; d <= 4; d++) if (rzfHyd(F, d) >= Number(F.hydration.target)) R = d; return Math.max(1, R) }

// a binary heap on arrays compared element by element (ties break the same way in node and Rhino)
function rzfHeap() {
  var h = [], lt = (p, q) => { for (let i = 0; i < p.length; i++) { if (p[i] < q[i]) return true; if (p[i] > q[i]) return false } return false }
  return { size: () => h.length,
    push: e => { h.push(e); var i = h.length - 1; while (i > 0) { var p = (i - 1) >> 1; if (!lt(h[i], h[p])) break; var t = h[p]; h[p] = h[i]; h[i] = t; i = p } },
    pop: () => { var top = h[0], last = h.pop(); if (h.length) { h[0] = last; var i = 0; for (;;) { var l = 2 * i + 1, r = l + 1, m = i
        if (l < h.length && lt(h[l], h[m])) m = l; if (r < h.length && lt(h[r], h[m])) m = r; if (m == i) break; var t = h[m]; h[m] = h[i]; h[i] = t; i = m } } return top } }
}

// ---- the stage. J.ctx (from rzsPlanJob): S, net, owner, taken, walk, roads, placed, problems, res, dist, rules, pl, addRoad, walkCut
function rzsFarmStage(J) {
  var X = J.ctx; if (!X) { return }
  var S = X.S, n = S.n, NN = n * n, rules = X.rules, F = rzfMerge(RZF_DEF, rules.farm || {}), A = F.aqueduct
  var c = rzcGet(), members = Object.keys(c.members).length, need = rzfNeed(F, members), R = rzfReach(F)
  var scale = Number(c.farmScale || 1); need.scale = scale; need.farmland = Math.ceil(need.farmland * scale)
  var out = J.farm = { need: need, reach: R, hydration: [1, 2, 3, 4].map(d => rzfHyd(F, d)), fields: [], aqueduct: null, problems: [], made: 'rzfarm/1' }
  var water = X.res.water, lots = rzsArr(NN, false), fieldAt = rzsArr(NN, -1), ring = rzsArr(NN, false)
  var resD = new Array(NN), lotD = new Array(NN), netD = new Array(NN), treeD = new Array(NN), watD = new Array(NN), DR = new Array(NN), ND = new Array(NN)
  var arable = new Array(NN), build = new Array(NN), AQ = new Array(NN), LV = new Array(NN), PV = new Array(NN)
  var intake = [], lake = 0, line = null, lineAt = {}
  if (!water) { out.problems.push('no fresh water in the survey: no aqueduct, no fields'); return }
  var t = []
  t.push(rzsCellsT(NN, k => { lots[k] = X.taken[k] }))
  t.push(rzsLoop(X.placed.length, ix => { var bx = X.placed[ix].box; if (!bx) return   // every placed box too: a torii stands over its road, off the taken mask
    for (let x = Math.max(bx[0], S.x0); x <= Math.min(bx[2], S.x0 + n - 1); x++) for (let z = Math.max(bx[1], S.z0); z <= Math.min(bx[3], S.z0 + n - 1); z++) lots[(x - S.x0) * n + (z - S.z0)] = true }))
  t = t.concat(rzsDilateT(S, S.reserved, 2, resD), rzsDilateT(S, lots, 1, lotD), rzsDilateT(S, X.net, 1, netD), rzsDilateT(S, S.tree, 1, treeD), rzsDilateT(S, water, 1, watD))
  t.push(() => rzsBfsT(S, X.net, rzsArr(NN, true), DR))   // steps to the nearest road, over anything: the aqueduct keeps 2-6 off a road
  t.push(() => rzsBfsT(S, X.net, X.walk, ND))             // steps a spur road would take (the gate goes where the road is nearest)
  t.push(rzsCellsT(NN, k => {
    var id = String(S.id[k] || '')
    arable[k] = S.kind[k] == 'ground' && /^(tfc:(grass|dirt|clay_grass)\/|rzpack:wild_crop\/)/.test(id) && !resD[k] && !lotD[k] && !netD[k] && !treeD[k] && !watD[k]
    build[k] = S.land[k] && !S.reserved[k] && !X.net[k] && !lots[k] && !water[k]
  }))
  // the tarn: its surface height, and the shore cells an intake can start from (the first aqueduct beside a water cell, the
  // next one straight on, so the run's open end faces the water)
  var ys = []
  t.push(rzsCellsT(NN, k => { if (water[k]) ys.push(S.h[k]) }))
  t.push(() => { ys.sort((p, q) => p - q); lake = ys[Math.floor(ys.length / 2)] })
  t.push(rzsCellsT(NN, k => { if (!water[k] || S.h[k] != lake) return
      var i = Math.floor(k / n), j = k % n
      for (let e = 0; e < 4; e++) { var a = i + RZF_DIRS[e][0], b = j + RZF_DIRS[e][1], a2 = a + RZF_DIRS[e][0], b2 = b + RZF_DIRS[e][1]
        if (a2 < 0 || b2 < 0 || a2 >= n || b2 >= n) continue
        var k1 = a * n + b, k2 = a2 * n + b2
        if (!(rzfAqOk(k1) || X.net[k1]) || !(rzfAqOk(k2) || X.net[k2]) || S.h[k1] > lake + 1 || S.h[k2] > lake + 1 || S.h[k1] < lake - 1 || S.h[k2] < lake - 1) continue
        intake.push([k, k1, k2, e]) } }, RZF_CH))
  t.push(() => { out.lake = { y: lake, intakes: intake.length }
    if (!intake.length) out.problems.push('no shore where an aqueduct can leave the tarn straight') })
  // reach map: the cheapest way the water could get to every cell (one label a cell, the level carried along; falls follow the ground)
  t.push(rzsCellsT(NN, k => { AQ[k] = RZF_INF; LV[k] = -999 }))
  t.push(() => { var H = rzfHeap(); intake.forEach(it => { var k = it[2], cst = 2 + rzfCellCost(it[1], lake) + rzfCellCost(it[2], lake); if (cst < AQ[k]) { AQ[k] = cst; LV[k] = lake; H.push([cst, k]) } })
    return [rzsWhile(() => { for (let q = 0; q < RZF_POP; q++) { if (!H.size()) return true
      var e = H.pop(), d = e[0], k = e[1]; if (d > AQ[k]) continue
      var i = Math.floor(k / n), j = k % n, y = LV[k]
      for (let f = 0; f < 4; f++) { var a = i + RZF_DIRS[f][0], b = j + RZF_DIRS[f][1]; if (a < 0 || b < 0 || a >= n || b >= n) continue
        var kk = a * n + b; if (!rzfAqOk(kk) && !X.net[kk]) continue
        var g = S.h[kk]; if (g > y + 1) continue
        var ny = g < y - 1 ? g : y, nd = d + 1 + A.drop * (y - ny) + rzfCellCost(kk, ny)
        if (nd < AQ[kk] || (nd == AQ[kk] && ny > LV[kk])) { AQ[kk] = nd; LV[kk] = ny; H.push([nd, kk]) } } }
      return false })] })
  // fields: the best seed, grown to the need; again from a new seed while short (each new field gets its own branch)
  t.push(() => { out.ms_reach = Date.now() - J.t0; return rzfNextField() })
  var seedH = null, nextNo = 1, round = 0, tries = 0, dropT = []
  function rzfNextField() {
    var have = 0; out.fields.forEach(f => have += f.farmland)
    if (have >= 0.9 * need.farmland || out.fields.length >= Number(F.max_fields)) return [() => rzfAqueduct()]
    if (!seedH) {   // every cell a field could start from, best first (scored once; the heap pops in [score, cell] order)
      seedH = rzfHeap(); var pli = X.pl[0], plj = X.pl[1], fd = X.dist.fields, rg = ((rules.purposes || {}).farm || {}).ring || [0, 1e9]
      return [rzsCellsT(NN, k => {
        if (!arable[k] || AQ[k] >= RZF_INF || LV[k] < S.h[k]) return
        var i = Math.floor(k / n), j = k % n, rp = Math.sqrt((i - pli) * (i - pli) + (j - plj) * (j - plj)); if (rp < Number(rg[0]) || rp > Number(rg[1])) return
        var s = Number(F.seed.aq) * (AQ[k] - Number(A.drop) * (lake - LV[k])) + Number(F.seed.fields) * (fd ? fd[k] : 0) + Number(F.seed.plaza) * rp
        seedH.push([rzsR3(s), k]) }, RZF_CH), () => rzfNextField()]
    }
    tries = 0
    return [() => rzfTry(have)]
  }
  function rzfTry(have) {   // the next good seed, grown in steps; too small a pocket is dropped and the next seed tried (40 at most)
    var want = Math.min(Number(F.max_field), Math.max(need.farmland - have, Number(F.min_field)))   // one field no bigger than a farmer tends
    for (let c = 0; c < 200; c++) {
      if (!seedH.size() || tries >= 40) {
        out.problems.push('no arable ground the water can reach for field ' + nextNo + ' (' + (need.farmland - have) + ' farmland short)')
        return [() => rzfAqueduct()] }
      var k0 = seedH.pop()[1]; if (!arable[k0] || fieldAt[k0] >= 0 || ring[k0]) continue
      tries++
      return rzfGrowT(k0, want, nextNo, f => {
        if (!f || f.farmland < Number(F.min_field)) { arable[k0] = false; if (f) f.cells.forEach(k => { arable[k] = false }); return [() => rzfTry(have)] }
        nextNo++; out.fields.push(f); f.cells.forEach(k => { fieldAt[k] = f.no }); f.ringCells.forEach(k => { ring[k] = true })
        return [() => rzfGate(f), () => rzfNextField()] })
    }
    return [() => rzfTry(have)]
  }
  // grow one field from its seed: a header ditch through the seed toward the tarn, ditch rows across it every 2R+1 (with a path
  // row between every path_every-th pair), cells taken nearest first along the ditches until the farmland is there
  function rzfGrowT(k0, want, no, done) {
    var i0 = Math.floor(k0 / n), j0 = k0 % n, L = S.h[k0], band = Number(F.level_band)
    var ti = Math.floor(intake[0][1] / n), tj = intake[0][1] % n, bi = 1e9
    intake.forEach(it => { var a = Math.floor(it[1] / n), b = it[1] % n, d = (a - i0) * (a - i0) + (b - j0) * (b - j0); if (d < bi) { bi = d; ti = a; tj = b } })
    var hz = Math.abs(tj - j0) >= Math.abs(ti - i0)   // header along z (rows run east-west) when the tarn lies more north/south
    var su = hz ? (tj < j0 ? -1 : 1) : (ti < i0 ? -1 : 1)
    var at = (u, v) => { var i = hz ? i0 + u : i0 + v, j = hz ? j0 + v : j0 + u; return (i < 0 || j < 0 || i >= n || j >= n) ? -1 : i * n + j }
    // the region: arable ground joined to the seed, within the level band
    var reg = {}, q = [k0], h = 0; reg[k0] = true
    var pe, pat, T, row, okLine, H, seen, ditch, cell, farm, key, cheb
    return [rzsWhile(() => { for (let c = 0; c < RZF_GROW * 3; c++) { if (!(h < q.length && q.length < 6 * want + 400)) return true
      var k = q[h++], i = Math.floor(k / n), j = k % n
      for (let e = 0; e < 4; e++) { var a = i + RZF_DIRS[e][0], b = j + RZF_DIRS[e][1]; if (a < 0 || b < 0 || a >= n || b >= n) continue
        var kk = a * n + b; if (reg[kk] || !arable[kk] || fieldAt[kk] >= 0 || ring[kk] || Math.abs(S.h[kk] - L) > band) continue; reg[kk] = true; q.push(kk) } }
      return false }), () => {
    pe = Math.max(1, Number(F.path_every)); pat = []   // across the ditches: D F..F D F..F P F..F (a path mid-gap in every pe-th gap)
    for (let g = 0; g < pe; g++) { pat.push('D'); for (let r = 0; r < 2 * R + (g == pe - 1 ? 1 : 0); r++) pat.push(g == pe - 1 && r == R ? 'P' : 'F') }
    T = pat.length
    row = v => pat[((v % T) + T) % T]
    okLine = (u, v, du, dv) => { var k = at(u, v), kn = at(u + du, v + dv); return k >= 0 && reg[k] && kn >= 0 && (reg[kn] || build[kn]) }
    H = rzfHeap(); seen = {}; ditch = {}; cell = {}; farm = 0
    key = (u, v) => u + ',' + v
    cheb = (u, v) => Math.max(Math.abs(u), Math.abs(v))
    if (!okLine(0, 0, 0, -su)) return done(null)
    H.push([0, at(0, 0), 0, 0]); seen[key(0, 0)] = true
    return [rzsWhile(() => { for (let c = 0; c < RZF_GROW; c++) { if (!(H.size() && farm < want)) return true
      var e = H.pop(), u = e[2], v = e[3]; ditch[key(u, v)] = { u: u, v: v, k: at(u, v), used: false }
      if (u != 0) { for (let dv = -R - 1; dv <= R + 1; dv++) { var vv = v + dv, rt = row(vv); if (rt == 'D' || (rt == 'P') != (Math.abs(dv) == R + 1)) continue
          var kk = at(u, vv); if (kk < 0 || !reg[kk] || cell[key(u, vv)]) continue
          cell[key(u, vv)] = { u: u, v: vv, k: kk, t: rt, d: Math.abs(dv), dv: v }; if (rt == 'F') farm++; ditch[key(u, v)].used = true } }
      var nx = u == 0 ? [[0, 1], [0, -1]].concat(row(v) == 'D' ? [[1, 0], [-1, 0]] : []) : [[u > 0 ? 1 : -1, 0]]
      for (let m = 0; m < nx.length; m++) { var u2 = u + nx[m][0], v2 = v + nx[m][1]; if (seen[key(u2, v2)]) continue
        var du = nx[m][0], dv2 = nx[m][1]; if (!okLine(u2, v2, du, dv2)) continue
        seen[key(u2, v2)] = true; H.push([cheb(u2, v2), at(u2, v2), u2, v2]) }
    }
      return false }), () => rzfGrowTail()] }]
    function rzfGrowTail() {
    // trim: ditch rows end at their last used cell; the header spans the rows that hold cells, and must be whole
    var vs = Object.keys(cell).map(s => cell[s].v); if (!vs.length) return done(null)
    var vlo = Math.min.apply(null, vs), vhi = Math.max.apply(null, vs)
    for (let v = 0; v >= vlo; v--) if (!ditch[key(0, v)]) { vlo = v + 1; break }
    for (let v = 0; v <= vhi; v++) if (!ditch[key(0, v)]) { vhi = v - 1; break }
    var keep = {}, cap = []
    for (let v = vlo; v <= vhi; v++) keep[key(0, v)] = ditch[key(0, v)]
    Object.keys(ditch).forEach(s => { var d = ditch[s]; if (d.u == 0 || d.v < vlo || d.v > vhi || row(d.v) != 'D') return
      var sg = d.u > 0 ? 1 : -1, last = 0
      Object.keys(ditch).forEach(s2 => { var d2 = ditch[s2]; if (d2.v == d.v && d2.used && d2.u * sg > 0) last = Math.max(last, Math.abs(d2.u)) })
      if (Math.abs(d.u) <= last) keep[s] = d })
    Object.keys(cell).forEach(s => { var cl = cell[s]; if (cl.v < vlo || cl.v > vhi || !keep[key(cl.u, cl.dv)]) delete cell[s] })
    // the line ends: every ditch row's outer end and the header's downstream end get a brick cap; the upstream end is the inlet
    Object.keys(keep).forEach(s => { var d = keep[s]; if (d.u == 0) return; var sg = d.u > 0 ? 1 : -1; if (!keep[key(d.u + sg, d.v)]) cap.push(at(d.u + sg, d.v)) })
    var vUp = su < 0 ? vlo : vhi, vDn = su < 0 ? vhi : vlo
    // the inlet is the header's end toward the tarn, if the water can come at it straight from outside (not through a lot, a
    // reserve or another field); else the other end; else this seed is no field
    var feeds = (v, sg) => { var kin = at(0, v + sg), kout = at(0, v + 2 * sg); return kin >= 0 && kout >= 0 && build[kin] && (rzfAqOk(kout) || X.net[kout]) && AQ[kout] < RZF_INF && LV[kout] >= L }
    if (!feeds(vUp, su)) { if (!feeds(vDn, -su)) return done(null); var tv = vUp; vUp = vDn; vDn = tv; su = -su }
    var inlet = at(0, vUp + su)
    cap.push(at(0, vDn - su))
    return [() => {   // second step: the cells, the strips, the ring
    var cells = [], farmland = [], paths = [], ditches = [], strips = {}
    Object.keys(keep).forEach(s => { cells.push(keep[s].k); ditches.push(keep[s]) })
    Object.keys(cell).forEach(s => { var cl = cell[s]; cells.push(cl.k); if (cl.t == 'P') { paths.push(cl.k); return }
      farmland.push(cl.k); var sk = cl.dv + '|' + (cl.v > cl.dv ? 1 : -1) + '|' + (cl.u > 0 ? 1 : -1)
      if (!strips[sk]) strips[sk] = { ditch_v: cl.dv, side: cl.v > cl.dv ? 1 : -1, hand: cl.u > 0 ? 1 : -1, cells: [] }
      strips[sk].cells.push([cl.k, cl.d]) })
    cells.sort((p, q2) => p - q2)
    var inF = {}; cells.forEach(k => inF[k] = true)
    var ringCells = [], rs = {}
    cells.forEach(k => { var i = Math.floor(k / n), j = k % n; for (let a = i - 1; a <= i + 1; a++) for (let b = j - 1; b <= j + 1; b++) { if (a < 0 || b < 0 || a >= n || b >= n) continue
      var kk = a * n + b; if (!inF[kk] && !rs[kk]) { rs[kk] = true; ringCells.push(kk) } } })
    ringCells.sort((p, q2) => p - q2)
    // strips in a fixed order, each with its turn in the rotation (crop by nutrient, then resting)
    var sl = [], dk = [], G = F.rotation.length + Number(F.fallow)   // plain loops and a separate sort (Rhino lost .map().sort() chains)
    Object.keys(strips).forEach(s => sl.push(strips[s])); sl.sort((p, q2) => p.ditch_v - q2.ditch_v || p.side - q2.side || p.hand - q2.hand)
    ditches.forEach(d => dk.push(d.k)); dk.sort((p, q2) => p - q2)
    sl.forEach((st, ix) => { st.id = 's' + (ix + 1); st.turn = ix % G; st.cells.sort((p, q2) => p[0] - q2[0]) })
    return done({ no: no, id: 'farm_' + no, seed: k0, level: L, header_z: hz, upstream: su, inlet: inlet, inletDir: hz ? (su < 0 ? 2 : 0) : (su < 0 ? 1 : 3),
             cells: cells, farmland: farmland.length, farmCells: farmland, paths: paths, ditches: dk, caps: cap, ringCells: ringCells, strips: sl, gate: -1 })
    }]
    }
  }
  // the gate: the ring cell a spur road reaches soonest (path row ends first), and the spur road to it
  function rzfGate(f) {
    var paths = {}; f.paths.forEach(k => paths[k] = true)
    var capd = {}; f.caps.forEach(k => capd[k] = true)
    var best = [RZF_INF, -1, -1]
    f.ringCells.forEach(k => { if (capd[k] || k == f.inlet || !build[k]) return
      var i = Math.floor(k / n), j = k % n, pe = false, out1 = -1, out2 = -1, inner = 0
      for (let e = 0; e < 4; e++) { var a = i + RZF_DIRS[e][0], b = j + RZF_DIRS[e][1]; if (a < 0 || b < 0 || a >= n || b >= n) continue
        var kk = a * n + b; if (paths[kk]) pe = true; if (fieldAt[kk] == f.no) inner++
        else if (!ring[kk] && X.walk[kk]) { var a2 = a + RZF_DIRS[e][0], b2 = b + RZF_DIRS[e][1]
          if (a2 >= 0 && b2 >= 0 && a2 < n && b2 < n && X.walk[a2 * n + b2] && !ring[a2 * n + b2] && fieldAt[a2 * n + b2] < 0) { out1 = kk; out2 = a2 * n + b2 } } }
      if (!inner || out1 < 0) return
      var s = Math.min(ND[out1], ND[out2]) + (pe ? 0 : 3); if (s >= RZS_INF) return
      if (s < best[0]) best = [s, k, out1, out2] })
    if (best[1] < 0) { out.problems.push(f.id + ': no ring cell a road can reach for the gate'); return }
    f.gate = best[1]; f.gateOut = best[2]
    // the field and its fence are now taken: no road or later lot crosses them
    f.walk0 = []; f.cells.concat(f.ringCells).forEach(k => { f.walk0.push([k, X.taken[k], X.walk[k]]); X.taken[k] = true; X.walk[k] = false })
    if (X.net[best[2]]) return
    // a road is paved 3 wide about its line: the line keeps 2 off the fence and ends 2 straight out from the gate
    var walk2 = new Array(NN)
    return [rzsCellsT(NN, k => { walk2[k] = X.walk[k] }), () => {
    f.ringCells.forEach(k => { var i = Math.floor(k / n), j = k % n
      for (let a = i - 1; a <= i + 1; a++) for (let b = j - 1; b <= j + 1; b++) if (a >= 0 && b >= 0 && a < n && b < n) walk2[a * n + b] = false })
    walk2[best[3]] = true
    return [rzsRouteT(S, walk2, [Math.floor(best[3] / n), best[3] % n], X.net, Number(rules.street.turn), Number(rules.street.tree), p => {
      if (!p) { out.problems.push(f.id + ': spur road to the gate failed'); return }
      var root = X.rootOf ? X.rootOf(p[p.length - 1][0] * n + p[p.length - 1][1]) : null
      f.rid = X.addRoad(p.reverse(), 'road_' + f.id, Number(F.phase), root, f.id); f.road = 'road_' + f.id }),
      () => rzsDilateT(S, X.net, 1, netD).concat([() => rzsBfsT(S, X.net, rzsArr(NN, true), DR)])] }]   // the new spur joins the road masks
  }
  // cell costs on the aqueduct's way: cutting, arches, felling, keeping 2-6 off a road, crossing one on a hump bridge
  function rzfAqOk(k) { return S.land[k] && !S.reserved[k] && !resD[k] && !lotD[k] && fieldAt[k] < 0 && !ring[k] && !water[k] }
  function rzfBase(k) {   // what a cell costs whatever the water level: felling, the road (crossed on a bridge, else kept 2-6 off)
    var cst = 0
    if (S.tree[k]) cst += Number(A.tree)
    if (X.net[k]) cst += Number(A.bridge)
    else { var d = DR[k]; if (d < Number(A.near[0])) cst += Number(A.off_road); else if (d > Number(A.near[1])) cst += Math.min(Number(A.far_cap), Number(A.far) * (d - Number(A.near[1]))) }
    return cst
  }
  function rzfCellCost(k, y) {   // plus cutting into ground 1 above the water, a brick under it 1 below, arches deeper
    var g = S.h[k], cst = rzfBase(k)
    if (g == y + 1) cst += Number(A.cut); else if (g == y - 1) cst += Number(A.raise); else if (g < y - 1) cst += Number(A.arch) * (y - g - 1)
    return cst
  }
  // ---- the exact line: A* over (cell, water level, heading). Level only holds or falls, and only at a fall on a straight stretch
  // (upper run in line, gap, two lower cells in line); turns are free; never a tunnel; roads crossed straight and flush.
  function rzfSearch(srcs, goal, goalY, goalDir, occ, done) {
    var dist = {}, prev = {}, H = rzfHeap(), pops = 0, maxp = Number(A.pops), ymin = goalY, B = new Array(NN)
    var hf = (k, y) => B[k] + Number(A.drop) * (y - goalY)   // admissible: the cheapest 2D way to the inlet plus the fall it must make
    var sk = (k, y, d) => ((k * 64 + (y - ymin + 8)) * 4 + d)
    var ok = k => (rzfAqOk(k) || X.net[k] || k == goal) && !occ[k]
    var HB = rzfHeap()
    // first, backwards from the inlet over the level-free costs: the heuristic that keeps the search in its corridor
    var back = [rzsCellsT(NN, k => { B[k] = RZF_INF }), () => { B[goal] = 0; HB.push([0, goal]) },
      rzsWhile(() => { for (let it = 0; it < RZF_POPB; it++) { if (!HB.size()) return true
        var e = HB.pop(), d0 = e[0], k = e[1]; if (d0 > B[k]) continue
        var i = Math.floor(k / n), j = k % n, w = 1 + rzfBase(k)
        for (let f = 0; f < 4; f++) { var a = i + RZF_DIRS[f][0], b = j + RZF_DIRS[f][1]; if (a < 0 || b < 0 || a >= n || b >= n) continue
          var kk = a * n + b; if (!ok(kk) && !srcs.some(s0 => s0[0] == kk)) continue
          if (d0 + w < B[kk]) { B[kk] = d0 + w; HB.push([d0 + w, kk]) } } }
        return false })]
    var start = () => { srcs.forEach(s0 => { var k = s0[0], y = s0[1], d = s0[2], g0 = s0[3], key = sk(k, y, d); if (B[k] >= RZF_INF) return; if (dist[key] != null && dist[key] <= g0) return
      dist[key] = g0; prev[key] = s0[4] ? { pre: s0[4] } : null; H.push([g0 + hf(k, y), g0, k, y, d]) }) }
    return back.concat([start, rzfAstar()])
    function rzfAstar() {
    return rzsWhile(() => { for (let it = 0; it < RZF_POPA; it++) {
      if (!H.size() || pops++ > maxp) { done(null); return true }
      var e = H.pop(), gc = e[1], k = e[2], y = e[3], d = e[4], key = sk(k, y, d); if (gc > dist[key]) continue
      if (k == goal && y == goalY && (goalDir < 0 || d == goalDir)) { var path = [], s = key
        while (s != null) { var kk = Math.floor(s / 4), cel = Math.floor(kk / 64); path.push([cel, kk % 64 + ymin - 8, s % 4, prev[s] && prev[s].gap != null ? prev[s].gap : null])
          var pv = prev[s]; if (pv && pv.pre) { pv.pre.slice().reverse().forEach(pp => path.push(pp)); break } s = pv ? pv.from : null }
        done(path.reverse()); return true }
      var i = Math.floor(k / n), j = k % n
      for (let f = 0; f < 4; f++) { if (f == (d + 2) % 4) continue
        if (X.net[k] && f != d) continue   // a road is crossed straight
        var a = i + RZF_DIRS[f][0], b = j + RZF_DIRS[f][1]; if (a < 0 || b < 0 || a >= n || b >= n) continue
        var k2 = a * n + b; if (!ok(k2)) continue
        var g = S.h[k2]; if (g > y + 1) continue
        if (X.net[k2] && (g < y - 1 || f != d)) continue   // Milk: the ROAD goes over the aqueduct on a hump bridge, so a crossing is always allowed (straight, at a cost)
        rzfRelax(H, dist, prev, sk, hf, key, gc + 1 + rzfCellCost(k2, y), k2, y, f, null)
      }
      // a fall: only straight on (the run so far came in heading d), gap q, lower cells r and s in line
      var qa = i + RZF_DIRS[d][0], qb = j + RZF_DIRS[d][1], ra = qa + RZF_DIRS[d][0], rb = qb + RZF_DIRS[d][1], sa = ra + RZF_DIRS[d][0], sb = rb + RZF_DIRS[d][1]
      if (y > goalY && !X.net[k] && sa >= 0 && sb >= 0 && sa < n && sb < n && qa >= 0 && qb >= 0 && qa < n && qb < n) {
        var kq = qa * n + qb, kr = ra * n + rb, ks = sa * n + sb
        if (rzfAqOk(kq) && !occ[kq] && ok(kr) && ok(ks) && !X.net[kq] && !X.net[kr] && !X.net[ks] && S.h[kq] <= y + 1) {
          var opts = [y - 1, Math.min(S.h[kr], S.h[ks]), Math.max(S.h[kr], S.h[ks]) - 1]
          for (let o = 0; o < opts.length; o++) { var y2 = Math.max(goalY, opts[o]); if (y2 >= y || S.h[kr] > y2 + 1 || S.h[ks] > y2 + 1) continue
            if (opts.indexOf(y2) < o) continue
            var cst = gc + 3 + Number(A.drop) * (y - y2) + rzfBase(kq) + rzfCellCost(kr, y2) + rzfCellCost(ks, y2) + 0.5 * Math.max(0, S.h[kq] - y2)
            rzfRelax(H, dist, prev, sk, hf, key, cst, ks, y2, d, [kq, kr, y]) } }
      } }
      return false })
    }
  }
  function rzfRelax(H, dist, prev, sk, hf, from, cst, k, y, d, gap) {
    var key = sk(k, y, d), hv = hf(k, y); if (hv >= RZF_INF) return; if (dist[key] != null && dist[key] <= cst) return
    dist[key] = cst; prev[key] = { from: from, gap: gap }; H.push([cst + hv, cst, k, y, d])
  }
  // ---- the aqueduct: a trunk from the tarn to the first field's inlet, then a branch to each further field from the cheapest
  // point on the line built so far (a cell with two line neighbours in the middle of a level run)
  function rzfAqueduct() {
    var fs = out.fields.filter(f => f.inlet >= 0); if (!fs.length || !intake.length) { out.fields.forEach(f => { f.dropped = true }); return [() => rzfSettle()] }   // no water, no field
    line = { cells: [], gaps: [], runs: [] }; lineAt = {}
    var occ = {}, tasks = []
    fs.forEach(f => { f.cells.forEach(k => occ[k] = true); f.ringCells.forEach(k => { if (k != f.inlet) occ[k] = true }) })
    fs.forEach((f, fi) => { var srcs = [], occ2 = null   // in steps: where it can start, what it must not touch, then the search
      tasks.push(() => {
      if (fi == 0) { intake.forEach(it => srcs.push([it[2], lake, it[3], 2 + rzfCellCost(it[1], lake) + rzfCellCost(it[2], lake), [[it[1], lake, it[3], null]]])); return }
      return [rzsLoop(line.cells.length, ix => { var lc = line.cells[ix], k = lc[0], y = lc[1]; if (lc[3] != null || lc.fallStart || lc.branchFrom) return
          var nb = 0, i = Math.floor(k / n), j = k % n
          for (let e = 0; e < 4; e++) { var a = i + RZF_DIRS[e][0], b = j + RZF_DIRS[e][1]; if (a >= 0 && b >= 0 && a < n && b < n && lineAt[(a * n + b) + ':' + y]) nb++ }
          if (nb != 2 || y < f.level || X.net[k]) return
          for (let e = 0; e < 4; e++) { var a = i + RZF_DIRS[e][0], b = j + RZF_DIRS[e][1]; if (a < 0 || b < 0 || a >= n || b >= n) continue
            var kk = a * n + b; if (occ[kk] || !rzfAqOk(kk) || S.h[kk] > y + 1 || rzfTouches(kk, y, k)) continue
            srcs.push([kk, y, e, 1 + rzfCellCost(kk, y), [[k, y, e, null, 'junction']]]) } })] })
      tasks.push(() => {
      if (!srcs.length) { out.problems.push(f.id + ': dropped, no place on the line to branch from (' + f.farmland + ' farmland)'); f.dropped = true; return }
      occ2 = Object.assign({}, occ); delete occ2[f.inlet]
      return [rzsLoop(line.cells.length, ix => { var lc = line.cells[ix]; occ2[lc[0]] = true; if (lc[3] != null) { occ2[lc[3][0]] = true } })] })
      tasks.push(() => { if (!srcs.length) return
      return rzfSearch(srcs, f.inlet, f.level, f.inletDir, occ2, p => {
        if (!p) { out.problems.push(f.id + ': dropped, no aqueduct route from the ' + (fi ? 'line' : 'tarn') + ' to its inlet at its level (' + f.farmland + ' farmland)'); f.dropped = true; return }
        var name = fi == 0 ? 'trunk' : 'branch_' + f.id
        var startIx = line.cells.length
        p.forEach((pc, ix) => { if (pc[4] == 'junction') { line.cells.forEach(lc => { if (lc[0] == pc[0]) lc.branchFrom = true }); return }
          var lc = [pc[0], pc[1], pc[2], pc[3]]; lc.run = name; lc.ix = ix; line.cells.push(lc); lineAt[pc[0] + ':' + pc[1]] = true
          if (pc[3] != null) { line.gaps.push({ gap: pc[3][0], from_y: pc[3][2], to_y: pc[1], dir: pc[2], run: name }); lineAt[pc[3][1] + ':' + pc[1]] = true } })
        // a fall's middle cell r is laid too (the search jumped over it)
        var add = []; line.cells.slice(startIx).forEach(lc => { if (lc[3] != null) { var r = [lc[3][1], lc[1], lc[2], null]; r.run = name; r.fallStart = true; add.push([lc, r]) } })
        add.forEach(pr => { var at = line.cells.indexOf(pr[0]); line.cells.splice(at, 0, pr[1]) })
        f.aqueduct = name
      }) })
    })
    tasks.push(() => rzfSettle())
    return tasks
  }
  // never an unwatered field: a field the channel cannot reach is dropped (its ground, fence and spur road given back) and the
  // shortfall is planted from the next seed, then the whole line is routed again; at most 3 rounds
  function rzfSettle() {
    var bad = [], keep = []; out.fields.forEach(f => { if (f.dropped) bad.push(f); else keep.push(f) })
    if (!bad.length) return [() => rzfFinish()]
    dropT = []; bad.forEach(f => rzfDrop(f)); out.fields = keep; round++
    var t2 = dropT.concat(rzsDilateT(S, X.net, 1, netD), [() => rzsBfsT(S, X.net, rzsArr(NN, true), DR), () => rzsBfsT(S, X.net, X.walk, ND)])
    if (round > 3) { if (round == 4) out.problems.push('gave up replacing dropped fields after 3 rounds'); return t2.concat([() => rzfAqueduct()]) }
    return t2.concat([() => rzfNextField()])
  }
  function rzfDrop(f) {
    f.cells.forEach(k => { fieldAt[k] = -1; arable[k] = false }); f.ringCells.forEach(k => { ring[k] = false })
    if (f.walk0) f.walk0.forEach(w => { X.taken[w[0]] = w[1]; X.walk[w[0]] = w[2] })
    if (f.rid == null) return
    var rid = f.rid   // its spur road: unpaint it, and the roads after it move down one
    dropT.push(rzsCellsT(NN, k => { var o = X.owner[k]; if (o == rid) { X.net[k] = false; X.owner[k] = -1 } else if (o > rid) X.owner[k] = o - 1 }))
    X.roads.splice(rid, 1)
    for (let q = 0; q < X.roads.length; q++) { var rt = X.roads[q].root; if (rt == rid) X.roads[q].root = q; else if (rt > rid) X.roads[q].root = rt - 1 }
    out.fields.forEach(g => { if (g.rid != null && g.rid > rid) g.rid-- })
    f.rid = null; f.road = null
  }
  function rzfTouches(k, y, except) {   // would an aqueduct here join the line somewhere other than where it branches?
    var i = Math.floor(k / n), j = k % n
    for (let e = 0; e < 4; e++) { var a = i + RZF_DIRS[e][0], b = j + RZF_DIRS[e][1]; if (a < 0 || b < 0 || a >= n || b >= n) continue
      var kk = a * n + b; if (kk != except && lineAt[kk + ':' + y]) return true }
    return false
  }
  // ---- the result in world coordinates, the blueprints' cells, and what it all needs
  function rzfFinish() {
    out.ms_done = Date.now() - J.t0
    var W = k => [Math.floor(k / n) + S.x0, k % n + S.z0], st = []   // in steps: a field a step, a stretch of the line a step
    out.fields.forEach(f => st.push(() => {
      f.cells.forEach(k => { X.taken[k] = true })
      var bb = [1e9, 1e9, -1e9, -1e9]; f.cells.concat(f.ringCells).forEach(k => { var w = W(k); bb[0] = Math.min(bb[0], w[0]); bb[1] = Math.min(bb[1], w[1]); bb[2] = Math.max(bb[2], w[0]); bb[3] = Math.max(bb[3], w[1]) })
      f.box = bb; f.site = { x: bb[0], y: f.level, z: bb[1] }
    }, () => { f.cellsBp = rzfFieldCells(f, W) }))
    if (line) st.push(() => {
      // segments for building: from the far end back toward the tarn, the intake last, so no water runs before the line is whole
      var segs = [], cur = null, run = null
      line.cells.forEach((lc, ix) => { if (!cur || cur.run != lc.run || cur.cells.length >= Number(A.segment) || lc.fallStart) { cur = { run: lc.run, cells: [] }; segs.push(cur) } cur.cells.push(lc) })
      line.segs = segs.reverse()
    })
    if (line) st.push(() => {
      line.bridges = []
      line.cells.forEach((lc, ix) => { if (X.net[lc[0]]) line.bridges.push(lc) })
      out.aqueduct = { lake_y: lake, length: line.cells.length, falls: line.gaps.length, bridges: line.bridges.length,
        crossings: line.bridges.map(lc => { var w = W(lc[0]); return { x: w[0], y: lc[1], z: w[1], channel: RZF_DN[lc[2]], road: X.owner[lc[0]] >= 0 ? X.roads[X.owner[lc[0]]].name : null } }),   // road cells reserved for a hump bridge: the road layer goes over, never paves the channel
        levels: [line.cells.length ? line.cells[0][1] : null, line.cells.length ? line.cells[line.cells.length - 1][1] : null],
        cells: line.cells.map(lc => { var w = W(lc[0]); return [w[0], lc[1], w[1], lc.run] }),
        gaps: line.gaps.map(g => { var w = W(g.gap); return { at: [w[0], w[1]], from_y: g.from_y, to_y: g.to_y, dir: RZF_DN[g.dir], run: g.run } }),
        segments: [] }
      var sgt = []; line.segs.forEach((sg, ix) => sgt.push(() => { var cs = rzfLineCells(sg.cells, W)
        out.aqueduct.segments.push({ id: 'aqueduct_' + (ix + 1), run: sg.run, from: W(sg.cells[0][0]), to: W(sg.cells[sg.cells.length - 1][0]), cells: cs }) }))
      return sgt
    })
    st.push(() => rzfFinish2(W))
    return st
  }
  function rzfFinish2(W) {
    // the plan's buildings (the settle duty builds them in this order: fields, then the line from the field end back to the tarn)
    var st = []
    out.fields.forEach(f => st.push(() => {
      var mid = W(f.farmCells.length ? f.farmCells[Math.floor(f.farmCells.length / 2)] : f.cells[0])   // a farmland cell in the field (the seed can be trimmed off)
      X.placed.push({ id: f.id, bp: 'rz_field@' + f.id, purpose: 'farm', phase: Number(F.phase), kitsune: null, site: f.site, rot: 0, front: null,
        door: null,
        mid: { x: mid[0], y: f.level + 1, z: mid[1] }, box: f.box, pad: { y: f.level, earth: 0, level: [] }, fell: 0, path: [], road: f.road || null, score: 0,
        c: [Math.floor(f.seed / n), f.seed % n], why: 'a field sized to feed ' + (members + Number(F.food.extra_mouths)) + ' (' + f.farmland + ' farmland), watered by ditches off the aqueduct' })
      if (f.gate >= 0) { var gw = W(f.gate); X.placed[X.placed.length - 1].door = [gw[0], S.h[f.gate] + 1, gw[1]] }
    }))
    if (out.aqueduct) out.aqueduct.segments.forEach(sg => st.push(() => {
      var c0 = sg.cells.filter(q => q.role == 'aqueduct'), m = c0.length ? c0[Math.floor(c0.length / 2)] : sg.cells[0]
      var bb = [1e9, 1e9, -1e9, -1e9]; sg.cells.forEach(q => { bb[0] = Math.min(bb[0], q.x); bb[1] = Math.min(bb[1], q.z); bb[2] = Math.max(bb[2], q.x); bb[3] = Math.max(bb[3], q.z) })
      sg.site = { x: bb[0], y: m.y, z: bb[1] }; sg.box = bb
      X.placed.push({ id: sg.id, bp: 'rz_aqueduct@' + sg.id, purpose: 'aqueduct', phase: Number(F.aq_phase), kitsune: null, site: sg.site, rot: 0, front: null, door: null,
        mid: { x: m.x, y: m.y + 1, z: m.z }, box: bb, pad: { y: m.y, earth: 0, level: [] }, fell: 0, path: [], road: null, score: 0, c: [m.x - S.x0, m.z - S.z0],
        why: 'the aqueduct (' + sg.run + '), built from the field end back toward the tarn' })
    }))
    st.push(() => rzfFinishNeeds(W))
    return st
  }
  function rzfFinishNeeds(W) {
    // what it needs (for the stores and the mason)
    var cnt = {}; var add = (id, k) => { cnt[id] = (cnt[id] || 0) + (k || 1) }
    out.fields.forEach(f => f.cellsBp.forEach(q => { if (q.items && q.items.length) add(String(q.items[0])) }))
    if (out.aqueduct) out.aqueduct.segments.forEach(sg => sg.cells.forEach(q => { if (q.items && q.items.length) add(String(q.items[0])) }))
    out.needs = cnt
    // the plain data the farmer and the skills read (world coordinates), a field a step
    var plain = [], st = []
    out.fields.forEach(f => st.push(() => { plain.push({ id: f.id, level: f.level, box: f.box, site: f.site, farmland: f.farmland, header: f.header_z ? 'z' : 'x', upstream: f.upstream,
      inlet: f.inlet >= 0 ? W(f.inlet) : null, gate: f.gate >= 0 ? W(f.gate) : null, road: f.road || null, aqueduct: f.aqueduct || null,
      ditches: f.ditches.map(W), caps: f.caps.map(W), paths: f.paths.map(W), fence: f.ringCells.filter(k => k != f.inlet && k != f.gate).map(W),
      strips: f.strips.map(st => ({ id: st.id, turn: st.turn, cells: st.cells.map(q => W(q[0]).concat([q[1]])),
        hydration: [rzfHyd(F, Math.max.apply(null, st.cells.map(q => q[1]))), rzfHyd(F, Math.min.apply(null, st.cells.map(q => q[1])))] })),
      rotation: F.rotation.concat(rzsArr(Number(F.fallow), 'fallow')),
      cells: f.cellsBp }) }))
    st.push(() => { out.fields = plain; rzfFinish3() })
    return st
  }
  function rzfFinish3() {
    out.expand = { rule: 'when the colony is short of food (c.farmScale > 1, see INTEGRATION.md), the next plan grows the field along its own ditches first (same level, nearest first), then starts a new field on a branch from the cheapest point of the line', scale: scale }
    out.problems.forEach(p => X.problems.push('farm: ' + p))
  }
  // ---- blueprint cells for a field: level the ground, ditches and caps, fence and gate (farmland and paths are the farmer's: col_field)
  function rzfFieldCells(f, W) {
    var out2 = [], L = f.level, o = f.site
    var put = (k, y, role, what, blocks, items, extra) => { var w = W(k), c0 = { dx: w[0] - o.x, dy: y - o.y, dz: w[1] - o.z, role: role, what: what, blocks: blocks, items: items, facing: null, half: null, axis: null, against: role == 'floor' ? 'down' : null, optional: false, makes: null }
      if (extra) Object.keys(extra).forEach(q => c0[q] = extra[q]); out2.push(c0) }
    var dit = {}; f.ditches.forEach(k => dit[k] = true)
    f.cells.forEach(k => { var g = S.h[k]
      for (let y = g; y > L; y--) put(k, y, 'dig', 'level the field', ['air'], null)
      for (let y = g + 1; y <= L; y++) if (!(dit[k] && y == L)) put(k, y, 'floor', 'level the field: earth', ['~^tfc:(dirt|grass|farmland)/'], ['~^tfc:dirt/']) })
    f.ditches.forEach(k => put(k, L, 'furniture', 'ditch: aqueduct', [A.block], [A.block]))
    f.caps.forEach(k => { var g = S.h[k]; for (let y = g + 1; y < L; y++) put(k, y, 'floor', 'cap footing', [A.brick, '~^tfc:rock/(raw|bricks)/'], [A.brick]); put(k, L, 'wall', 'cap: the ditch ends here', [A.brick], [A.brick]) })
    var capd = {}; f.caps.forEach(k => capd[k] = true)
    f.ringCells.forEach(k => { if (k == f.inlet) return
      var y = capd[k] ? L : S.h[k]
      if (capd[k]) for (let yy = S.h[k]; yy > L + 1; yy--) put(k, yy, 'dig', 'level the cap', ['air'], null)
      if (k == f.gate) { put(k, y + 1, 'door', 'gate (where the road comes in)', ['~fence_gate|^minecraft:air$'], ['~^tfc:wood/fence_gate/'], { optional: true }); return }
      put(k, y + 1, 'wall', 'rope_fence', ['farmersdelight:rope_fence'], ['farmersdelight:rope_fence']) })
    return out2
  }
  // ---- blueprint cells for a stretch of the line: the aqueduct, what has to be cut or dug, bricks under it, falls, bridges
  function rzfLineCells(cs, W) {
    var o2 = [], ix = {}
    var put = (k, y, role, what, blocks, items, extra) => { var w = W(k), c0 = { x: w[0], y: y, z: w[1], role: role, what: what, blocks: blocks, items: items, facing: null, half: null, axis: null, against: role == 'floor' ? 'down' : null, optional: false, makes: null }
      if (extra) Object.keys(extra).forEach(q => c0[q] = extra[q]); o2.push(c0) }
    var brickCol = (k, y0, y1, what) => { for (let y = y0; y <= y1; y++) put(k, y, 'floor', what, [A.brick, '~^tfc:rock/(raw|bricks|hardened)/'], [A.brick]) }
    var run = 0
    cs.forEach((lc, z) => { var k = lc[0], y = lc[1], g = S.h[k]
      if (X.net[k]) {   // a road crosses here: her hump bridge, across the road's width (the road runs across the channel)
        var d = lc[2], pd = (d + 1) % 4, i = Math.floor(k / n), j = k % n
        put(k, y, 'aqueduct', 'aqueduct under the hump bridge', [A.block], [A.block])
        ;[-1, 1].forEach(sg => { var a = i + sg * RZF_DIRS[pd][0], b = j + sg * RZF_DIRS[pd][1], a2 = a + sg * RZF_DIRS[pd][0], b2 = b + sg * RZF_DIRS[pd][1]
          var kc = a * n + b, ks2 = a2 * n + b2, sf = RZF_DN[(pd + (sg > 0 ? 3 : 1)) % 4]
          put(kc, y, 'wall', 'hump bridge: cobble beside the channel', [A.cobble, '~^tfc:rock/(cobble|bricks|raw)/'], [A.cobble])
          put(kc, y + 2, 'floor', 'hump bridge deck', [A.deck], [A.deck], { optional: true, facing: RZF_DN[d] })
          put(ks2, y + 1, 'floor', 'hump bridge stair', [A.stair], [A.stair], { optional: true, facing: sf }) })
        put(k, y + 2, 'floor', 'hump bridge deck', [A.deck], [A.deck], { optional: true, facing: RZF_DN[d] })
        return }
      for (let yy = g; yy > y; yy--) put(k, yy, 'dig', 'cut for the channel', ['air'], null)
      if (S.tree[k]) for (let yy = Math.max(g, y) + 1; yy <= Math.max(g, y) + 3; yy++) put(k, yy, 'dig', 'clear roots over the channel', ['air'], null)
      if (g < y - 1) { brickCol(k, y - 1, y - 1, 'arch deck under the aqueduct'); run++; if (run % Number(A.arch_every) == 1) brickCol(k, g + 1, y - 2, 'arch pier') }
      else run = 0
      put(k, y, 'aqueduct', lc.fallStart ? 'aqueduct: first of a lower run (its open end faces the fall)' : 'aqueduct', [A.block], [A.block])
      if (lc[3] != null) {   // the fall just upstream of this pair: the gap q, open from the upper level down to this one, with a floor and side walls
        var kq = lc[3][0], yu = lc[3][2], gq = S.h[kq], dq = lc[2], iq = Math.floor(kq / n), jq = kq % n
        for (let yy = Math.max(gq, yu); yy >= y; yy--) put(kq, yy, 'dig', 'the fall: open from y' + yu + ' down to y' + y, ['air'], null)
        if (gq < y - 1) brickCol(kq, gq + 1, y - 1, 'floor of the fall')
        ;[(dq + 1) % 4, (dq + 3) % 4].forEach(sd => { var a = iq + RZF_DIRS[sd][0], b = jq + RZF_DIRS[sd][1]; if (a < 0 || b < 0 || a >= n || b >= n) return
          var kw = a * n + b, gw = S.h[kw]; if (gw < yu) brickCol(kw, Math.max(gw + 1, y), yu, 'side wall of the fall') })
        var ib = iq - RZF_DIRS[dq][0], jb = jq - RZF_DIRS[dq][1], kb = ib * n + jb   // under the upper run's end, the spill's back wall
        if (S.h[kb] < yu - 1) brickCol(kb, Math.max(S.h[kb] + 1, y), yu - 1, 'back wall of the fall')
      }
    })
    // the intake goes in last of all (its cell is the line's first)
    return o2
  }
  return t
}

// ---- writing the blueprints (after the base commit has written the buildings' places)
var rzfBaseCommit = rzsCommit
rzsCommit = function (server, P) {
  if (!P.farm) return rzfBaseCommit(server, P)
  // no second read: keep the blueprints object the base commit already normalised (its first rzpNorm in the commit, the one
  // with blueprints in it), add only the farm's keys to it, and write it once more
  var norm = rzpNorm, all = null
  rzpNorm = function (v) { var o = norm(v); if (all == null && o && typeof o == 'object' && !Array.isArray(o)) { var ks = Object.keys(o)
    for (let q = 0; q < ks.length; q++) if (o[ks[q]] && o[ks[q]].cells) { all = o; break } } return o }
  try { rzfBaseCommit(server, P) } finally { rzpNorm = norm }
  if (all == null) all = rzpNorm(JsonIO.read('rz_teach/blueprints.json')) || {}   // not seen (another wrapper changed the commit): read it after all
  ;(P.farm.fields || []).forEach(f => { all['rz_field@' + f.id] = { why: 'a field sized from the colony\'s need, watered by aqueduct ditches (zz_rz_settle_farm.js)', label: 'Field ' + f.id, kind: 'field',
    cells: f.cells, settle: { id: f.id, from: 'rz_field', rot: 0, phase: 2, site: f.site, why: 'farm stage' } } })
  if (P.farm.aqueduct) P.farm.aqueduct.segments.forEach(sg => { var o = sg.site
    all['rz_aqueduct@' + sg.id] = { why: 'a stretch of the aqueduct from the tarn (zz_rz_settle_farm.js)', label: 'Aqueduct ' + sg.id, kind: 'aqueduct',
      cells: sg.cells.map(q => ({ dx: q.x - o.x, dy: q.y - o.y, dz: q.z - o.z, role: q.role == 'aqueduct' ? 'furniture' : q.role, what: q.what, blocks: q.blocks, items: q.items,
        facing: q.facing, half: null, axis: null, against: q.against, optional: !!q.optional, makes: null })),
      settle: { id: sg.id, from: 'rz_aqueduct', rot: 0, phase: 2, site: o, why: 'farm stage' } } })
  (JsonIO.write('rz_teach/blueprints.json', all), rzpBpCache = null)
}
// ---- preview: lime carpet farmland, cyan ditches and line, light blue falls, brown paths, white fence ring, red gate
var rzfBasePreview = rzsPreview
rzsPreview = function (server, P) {
  var res = rzfBasePreview(server, P)
  if (!P.farm) return res
  var c = rzcGet(), lv = server.overworld(), st = id => $HReg.BLOCKS.getValue(new $HRL(id)).defaultBlockState(), seen = {}
  c.settlePreview = rzsList(c.settlePreview)
  var lay = (x, y, z, col) => { var k = x + ',' + z; if (seen[k]) return; seen[k] = 1; var pos = new $HBlockPos(x, y + 1, z), bid = rzpBlockId(lv, x, y + 1, z)
    if (bid != 'minecraft:air' && !rzpOpen(bid)) return; lv.setBlock(pos, st('minecraft:' + col + '_carpet'), 2); c.settlePreview.push(bid == 'minecraft:air' ? [x, y + 1, z] : [x, y + 1, z, bid]) }
  P.farm.fields.forEach(f => {
    if (f.gate) lay(f.gate[0], f.level, f.gate[1], 'red')
    f.ditches.forEach(q => lay(q[0], f.level, q[1], 'cyan')); f.paths.forEach(q => lay(q[0], f.level, q[1], 'brown'))
    f.strips.forEach(s => s.cells.forEach(q => lay(q[0], f.level, q[1], s.turn >= 3 ? 'yellow' : 'lime')))
    f.caps.forEach(q => lay(q[0], f.level, q[1], 'gray')); f.fence.forEach(q => lay(q[0], lv.getHeight($HHeightmap.MOTION_BLOCKING_NO_LEAVES, q[0], q[1]) - 1, q[1], 'white')) })
  if (P.farm.aqueduct) { P.farm.aqueduct.cells.forEach(q => lay(q[0], q[1], q[2], 'cyan')); P.farm.aqueduct.gaps.forEach(g => lay(g.at[0], g.to_y, g.at[1], 'light_blue')) }
  rzcSave(); return res
}
// ---- finder for the farmer's skills: {"find": "farmcell", "field": "farm_1", "kind": "till|sow|path", "strip": "s3"?, "as": "g"}
// the nearest cell of that kind in the field (from settlement_plan.json) still waiting: till = grass/dirt with open air over it,
// sow = farmland with open air over it, path = grass/dirt to turn into a path. Skipped cells ($_skip) are left out.
var rzfBaseFind = rzpFind
rzpFind = function (plan, h, f, ref) {
  if (f.find != 'farmcell') return rzfBaseFind(plan, h, f, ref)
  var P = null; try { P = typeof rzcSettlePlan == 'function' ? rzcSettlePlan(h.getServer()) : rzpNorm(JsonIO.read('rz_teach/settlement_plan.json')) } catch (e) { }
  // field: 'farm_2', or anything holding it ('rz_field@farm_2', 'farm_2_done'); none = every field already built (its _done place set)
  var c0 = rzcGet(), want = f.field ? String(f.field).match(/farm_\d+/) : null, fls = []
  if (P && P.farm) P.farm.fields.forEach(q => { if (want ? q.id == want[0] : !!(c0.places || {})[q.id + '_done']) fls.push(q) })
  if (!fls.length) return null
  var lv = h.level, skip = plan.vars._skip || {}, kind = String(f.kind || 'till'), best = null, bd = 1e18, hx = h.getX(), hz = h.getZ()
  var cyc = Number(c0.farmCycle || 0), cand = []
  fls.forEach(fl => {
    var turn = t => fl.rotation[(t + cyc) % fl.rotation.length]
    if (kind == 'path') fl.paths.forEach(q => cand.push([q[0], fl.level, q[1], null, fl, null]))
    else fl.strips.forEach(s => { if (f.strip && String(f.strip) != s.id) return; if (turn(s.turn) == 'fallow' && kind == 'sow') return; s.cells.forEach(q => cand.push([q[0], fl.level, q[1], s, fl, turn(s.turn)])) }) })
  cand.forEach(q => { if (skip[q[0] + ',' + q[1] + ',' + q[2]]) return
    var id = rzpBlockId(lv, q[0], q[1], q[2]), up = rzpBlockId(lv, q[0], q[1] + 1, q[2])
    var ok = kind == 'sow' ? /^tfc:farmland\//.test(id) && rzpOpen(up) : /^tfc:(grass|dirt)\//.test(id) && rzpOpen(up)
    if (!ok) return
    var d = (q[0] - hx) * (q[0] - hx) + (q[2] - hz) * (q[2] - hz); if (d < bd) { bd = d; best = q } })
  if (!best) return null
  var s = best[3]
  return { x: best[0], y: best[1], z: best[2], field: best[4].id, strip: s ? s.id : null, nutrient: best[5], dry: s ? s.hydration[0] : null, wet: s ? s.hydration[1] : null }
}

// ======================================================================== zz_rz_settle_roads.js (roads workstream, unchanged)
// Organic roads for the kitsune's settlement planner (overnight roads workstream, 2026-12-09). Loads after zz_rz_settle.js
// (file-name order) and zz_rz_hearth.js. Offline twin: parked/overnight/roads/ways.py (same rules, step for step; the node
// harness node_roads.js checks that both lay the same roads on surface.json). Rules: settlement.json "ways".
//
// 1. Routing. rzsRouteT is replaced by Milk's island-2 router (parked/teach-src/road_route.py, library/routing.md): 8-way A*
//    (Dijkstra to the goal mask), a step costs len*(1+150*grade^2)+4*|rise|, x10 over 1:3, the grade read off a 5x5 blur of the
//    ground, felling adds street.tree per block. Same signature, so the planner's trunks and spurs both use it.
// 2. Roads pass (a stage after the plan): traffic per piece of road from the trips a day between the plan's buildings, tiers
//    from traffic (trodden path, country road, paved; city and dynasty later), Chaikin-softened centre lines banded to the
//    tier's width and laid flush, T and Y junctions with a fillet, door paths that curve into the road toward the plaza, slab
//    steps where the ground rises 1, then greebling: torch posts so no road cell falls below its tier's light (spawn-safe at
//    least), alternating sides; lanterns framing the plaza and the gate; a marker at each junction; rope fence along fields.
//    Out: J.P.ways (summary) and rz_teach/settlement_roads.json (every cell, per segment), written with the plan.
// 3. The kitsune lay them: actions road_next / road_cell / road_done and the duty condition {road_due: true}, used by the
//    col_road skill (skills_col_road.json). Nobody routes for them: the plan is theirs, the skill reads the world as it goes.
// KubeJS Rhino: no for-let closures, Java lists copied by index, long loops as rzsLoop / rzsWhile tasks (zz_rz_settle.js).

var RZW_SQ2 = Math.sqrt(2.0)
var RZW_D8 = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]]
var RZW_D4 = [[0, -1], [1, 0], [0, 1], [-1, 0]], RZW_DN = ['north', 'east', 'south', 'west']
var RZW_R = { grade: 150, climb: 4, steep: 0.34, steep_x: 10, blur: 2, pops: 600000 }   // settlement.json ways.router overrides at plan start
var RZW_M32 = 4294967296

function rzwK(x, z) { return x + ',' + z }
function rzwHeap(lt) {   // a binary heap on arrays; lt(p, q) is the order (the same tuple order as Python's heapq)
  var a = []
  return { a: a, push: e => { a.push(e); var i = a.length - 1; while (i > 0) { var p = (i - 1) >> 1; if (!lt(a[i], a[p])) break; var t = a[p]; a[p] = a[i]; a[i] = t; i = p } },
    pop: () => { var top = a[0], last = a.pop(); if (a.length) { a[0] = last; var i = 0; for (;;) { var l = 2 * i + 1, r = l + 1, m = i
        if (l < a.length && lt(a[l], a[m])) m = l; if (r < a.length && lt(a[r], a[m])) m = r; if (m == i) break; var t = a[m]; a[m] = a[i]; a[i] = t; i = m } } return top },
    size: () => a.length }
}
var rzwLt3 = (p, q) => p[0] < q[0] || (p[0] == q[0] && (p[1] < q[1] || (p[1] == q[1] && p[2] < q[2])))

// ---------------------------------------------------------------- 1. the router (replaces rzsRouteT)
rzsRouteT = function (S, walk, start, goals, turn, tree, done) {
  var n = S.n, NN = n * n, R = RZW_R, r = Number(R.blur), stage = S.hb ? 2 : 0, row = 0, RS = null, RC = null, HB = null
  var G = Number(R.grade), CL = Number(R.climb), ST = Number(R.steep), SX = Number(R.steep_x), LIM = Number(R.pops)
  var dist = null, prev = null, heap = null, pops = 0
  return rzsWhile(() => {
    if (stage == 0) {   // the blur, once per survey: window sums along j, then along i (integer sums / integer counts, as ways.py)
      if (!RS) { RS = new Array(NN); RC = new Array(NN) }
      for (let q = 0; q < 100 && row < NN; q++, row++) { var i = Math.floor(row / n), j = row % n, s = 0, c = 0   // `row` counts cells here, 100 a call
        for (let b = Math.max(0, j - r); b <= Math.min(n - 1, j + r); b++) { var k = i * n + b; if (S.kind[k] != 'void') { s += S.h[k]; c++ } }
        RS[i * n + j] = s; RC[i * n + j] = c }
      if (row >= NN) { stage = 1; row = 0; HB = new Array(NN) }
      return false
    }
    if (stage == 1) {
      for (let q = 0; q < 100 && row < NN; q++, row++) { var i2 = Math.floor(row / n), j2 = row % n, s2 = 0, c2 = 0
        for (let a = Math.max(0, i2 - r); a <= Math.min(n - 1, i2 + r); a++) { s2 += RS[a * n + j2]; c2 += RC[a * n + j2] }
        HB[i2 * n + j2] = c2 > 0 ? s2 / c2 : -999.0 }
      if (row >= NN) { S.hb = HB; RS = null; RC = null; stage = 2 }
      return false
    }
    if (stage == 2) { dist = {}; prev = {}; heap = rzwHeap(rzwLt3); dist[start[0] * n + start[1]] = 0.0; heap.push([0.0, start[0], start[1]]); stage = 3 }
    var hb = S.hb
    for (let q = 0; q < 25; q++) {
      if (!heap.size() || pops++ > LIM) { done(null); return true }
      var e = heap.pop(), d = e[0], i = e[1], j = e[2], k = i * n + j
      if ((dist[k] == null ? 1e18 : dist[k]) < d) continue
      if (goals[k]) { var path = [[i, j]]; while (prev[k] != null) { k = prev[k]; path.push([Math.floor(k / n), k % n]) } done(path.reverse()); return true }
      for (let m = 0; m < 8; m++) {
        var a2 = i + RZW_D8[m][0], b2 = j + RZW_D8[m][1]; if (a2 < 0 || b2 < 0 || a2 >= n || b2 >= n) continue
        var kk = a2 * n + b2; if (!(walk[kk] || goals[kk])) continue
        var step = RZW_D8[m][0] && RZW_D8[m][1] ? RZW_SQ2 : 1.0, dh = Math.abs(hb[kk] - hb[k]), gr = dh / step
        var cst = step * (1 + G * gr * gr) + CL * dh
        if (gr > ST) cst = cst * SX
        if (tree && S.tree[kk]) cst = cst + tree * step
        var nd = d + cst
        if (dist[kk] == null || nd < dist[kk]) { dist[kk] = nd; prev[kk] = k; heap.push([nd, a2, b2]) }
      }
    }
    return false })
}

// ---------------------------------------------------------------- shared helpers (ways.py has the same)
function rzwChaikin(pts, passes, every) {
  if (pts.length < 3) return pts.map(p => [Number(p[0]), Number(p[1])])
  var p = []; for (let k = 0; k < pts.length; k += every) p.push([Number(pts[k][0]), Number(pts[k][1])])
  var last = pts[pts.length - 1]; if (p[p.length - 1][0] != last[0] || p[p.length - 1][1] != last[1]) p.push([Number(last[0]), Number(last[1])])
  for (let ps = 0; ps < passes; ps++) { var q = [p[0]]
    for (let k = 0; k < p.length - 1; k++) { var x0 = p[k][0], z0 = p[k][1], x1 = p[k + 1][0], z1 = p[k + 1][1]
      q.push([0.75 * x0 + 0.25 * x1, 0.75 * z0 + 0.25 * z1]); q.push([0.25 * x0 + 0.75 * x1, 0.25 * z0 + 0.75 * z1]) }
    q.push(p[p.length - 1]); p = q }
  return p
}
function rzwBand(x0, z0, x1, z1, r, acc) {   // acc = {seen:{}, list:[]}: the cells within r of the segment, in order found
  var L = Math.max(1, Math.floor(Math.sqrt((x1 - x0) * (x1 - x0) + (z1 - z0) * (z1 - z0)) * 3))
  for (let k = 0; k <= L; k++) { var x = x0 + (x1 - x0) * k / L, z = z0 + (z1 - z0) * k / L
    for (let ix = Math.floor(x - r) - 1; ix < Math.floor(x + r) + 2; ix++) for (let iz = Math.floor(z - r) - 1; iz < Math.floor(z + r) + 2; iz++) {
      if (Math.sqrt((ix - x) * (ix - x) + (iz - z) * (iz - z)) <= r) { var kk = ix + ',' + iz; if (!acc.seen[kk]) { acc.seen[kk] = 1; acc.list.push([ix, iz]) } } } }
  return acc
}
function rzwMod(v) { return ((v % RZW_M32) + RZW_M32) % RZW_M32 }
function rzwH32(x, z, s) {
  var v = rzwMod(x * 374761 + z * 668265 + s * 979531)
  v = (v ^ Math.floor(v / 8192)) >>> 0
  v = rzwMod(v * 40503)
  v = (v ^ Math.floor(v / 65536)) >>> 0
  return v / RZW_M32
}
function rzwNoise(x, z) {
  var gx = Math.floor(x / 3), gz = Math.floor(z / 3), fx = (x - 3 * gx) / 3.0, fz = (z - 3 * gz) / 3.0
  var a = rzwH32(gx, gz, 1), b = rzwH32(gx + 1, gz, 1), c = rzwH32(gx, gz + 1, 1), d = rzwH32(gx + 1, gz + 1, 1)
  var v = a * (1 - fx) * (1 - fz) + b * fx * (1 - fz) + c * (1 - fx) * fz + d * fx * fz
  return v + 0.25 * rzwH32(x, z, 7)
}
var rzwCmpXZ = (p, q) => p[0] - q[0] || p[1] - q[1]
function rzwCmpCell(p, q) { return p[0] - q[0] || p[1] - q[1] || p[2] - q[2] || (p[3] < q[3] ? -1 : p[3] > q[3] ? 1 : 0) }

// ---------------------------------------------------------------- 2. the roads pass: rzwWaysT(J, rules) -> tasks; sets J.P.ways, J.W
// slicing (Rhino runs ~40x slower than node, and a tick has 15 ms): every item of the pass below stays well under 0.4 ms in node.
// rzwRun: a loop of n, `per` at a time; rzwSeq: a list of closures, one per item (built when the stage before has finished)
function rzwRun(n, per, fn) { var L = rzsLoop(Math.ceil(n / per), c => { var e = Math.min(n, (c + 1) * per); for (let i = c * per; i < e; i++) fn(i) }); L.src = fn; return L }   // src: what profilers name it by
function rzwSeq(items) { var L = rzsLoop(items.length, i => items[i]()); L.items = items; return L }
function rzwDrain(items) {   // runs tasks at once (offline tests only)
  var q = items.slice()
  while (q.length) { var it = q.shift(); if (it == null) continue
    if (!it.loop) { q = (it() || []).concat(q); continue }
    if (it.n < 0) { while (!it.fn()) { } } else { while (it.i < it.n) it.fn(it.i++) } }
}
function rzwWaysT(J, rules) {
  var Wr = rules.ways, S = J.S, P = J.P, n = S.n, x0 = S.x0, z0 = S.z0
  var tiers = Wr.tiers, tname = tiers.map(t => String(t.tier)), mt = tname.indexOf(String(Wr.max_tier || 'paved')), maxt = mt >= 0 ? mt : tiers.length - 1
  var out = { format: 1, segments: [], problems: [], stats: {} }
  var roads = P.roads, B = P.buildings
  var inside = (x, z) => x - x0 >= 0 && x - x0 < n && z - z0 >= 0 && z - z0 < n
  var H = (x, z) => S.h[(x - x0) * n + (z - z0)], KD = (x, z) => String(S.kind[(x - x0) * n + (z - z0)])
  var land = (x, z) => inside(x, z) && (KD(x, z) == 'ground' || KD(x, z) == 'tree')
  // the aqueduct (zz_rz_settle_farm.js plans it before the roads): its columns are the cells it really takes (channel, falls, piers,
  // the hump bridges), never the boxes round its stretches. A way never lies on the channel or widens onto its edge; it goes over
  // only on a hump bridge, planned (the farm's crossings) or, where a road meets the channel anywhere else, one the ways add here.
  var AQ = null, taken = {}
  var onPath = {}, bridgeCol = {}   // road centre-line cells (may run along the channel's edge); columns a way crosses on a hump bridge
  var aqOk = (x, z) => { if (!AQ) return true; var k = rzwK(x, z); if (bridgeCol[k]) return true; if (AQ.col[k]) return false; return !AQ.edge[k] || !!onPath[k] }
  var free = (x, z) => land(x, z) && !taken[rzwK(x, z)] && !S.reserved[(x - x0) * n + (z - z0)] && aqOk(x, z)
  var px = Number(P.plaza.at[0]), pz = Number(P.plaza.at[1]), pr = Number(P.plaza.r), plaza = [], plazaset = {}
  var node = {}, nodeList = [], paths = [], attach = [], parent = [], adj = {}, ends = { plaza: [[px, pz]] }, byname = {}, load = {}
  var segs = [], segof = {}, owner = {}, ownerList = [], dpl = {}, doors = [], used = {}, lit = {}, LV = Number(Wr.materials.light.level || 14)
  var MW = Wr.meander || {}, keepPts = []
  var addNode = (c, o) => { var k = rzwK(c[0], c[1]); if (node[k] == null) { node[k] = o; nodeList.push(c) } }
  var nearestNode = (x, z) => { var best = null, bd = 0; for (let i = 0; i < nodeList.length; i++) { var c = nodeList[i], d = (c[0] - x) * (c[0] - x) + (c[1] - z) * (c[1] - z); if (best == null || d < bd) { bd = d; best = c } } return best }
  var link = (a, b, w) => { var ka = rzwK(a[0], a[1]), kb = rzwK(b[0], b[1]); (adj[ka] = adj[ka] || []).push([b, w]); (adj[kb] = adj[kb] || []).push([a, w]) }
  var tierOf = v => { var t = 0; for (let k = 0; k < tiers.length; k++) if (v >= Number(tiers[k].min)) t = k; return Math.min(t, maxt) }
  var claim = (c, s) => { if (!free(c[0], c[1])) return; var k = rzwK(c[0], c[1]), o = owner[k]; if (o == null) ownerList.push(c); if (o == null || s.ti > o.ti) owner[k] = s }
  var tasks = []
  // 0. what is taken: the lots' boxes, the aqueduct's columns, the plaza
  tasks.push(() => {
    for (let x = px - pr; x <= px + pr; x++) for (let z = pz - pr; z <= pz + pr; z++) { plaza.push([x, z]); plazaset[rzwK(x, z)] = 1 }
    B.forEach(b => { if (b.door) keepPts.push([Number(b.door[0]), Number(b.door[2])]) }); B.forEach(b => { if (b.purpose == 'gate') keepPts.push([Number(b.mid.x), Number(b.mid.z)]) })
    return [rzwRun(B.length, 1, bi => { var b = B[bi]; if (b.purpose == 'aqueduct' || b.purpose == 'aqueduct_cell') return
      for (let x = b.box[0]; x <= b.box[2]; x++) for (let z = b.box[1]; z <= b.box[3]; z++) taken[rzwK(x, z)] = 1 })].concat(rzwAqT(J, P, v => { AQ = v }))
  })
  // 1. the network
  tasks.push(() => {
    plaza.forEach(c => addNode(c, -1))
    return [rzwRun(roads.length, 1, ri => { var p = [], rp = roads[ri].path; for (let i = 0; i < rp.length; i++) p.push([Number(rp[i][0]), Number(rp[i][1])])
        paths.push(p); byname[String(roads[ri].name)] = ri; attach.push(null); parent.push(null); p.forEach(c => { onPath[rzwK(c[0], c[1])] = 1 }) }),
      () => AQ ? rzwAqBridgesT(AQ, paths, roads, bridgeCol, out) : null,
      () => [rzsLoop(paths.length, ri => { var p = paths[ri]; if (!p.length) return
        var f = p[0]
        if (plazaset[rzwK(f[0], f[1])]) { attach[ri] = f; parent[ri] = -1 }
        else { var best = null, bd = 0, bo = null
          for (let i = 0; i < nodeList.length; i++) { var c = nodeList[i], d = (c[0] - f[0]) * (c[0] - f[0]) + (c[1] - f[1]) * (c[1] - f[1]); if (best == null || d < bd) { bd = d; best = c; bo = node[rzwK(c[0], c[1])] } }
          if (best) { attach[ri] = best; parent[ri] = bo } }
        p.forEach(c => addNode(c, ri)) }),
        () => [rzwRun(nodeList.length, 24, i => { var c = nodeList[i]; for (let m = 0; m < 8; m++) { var nb = [c[0] + RZW_D8[m][0], c[1] + RZW_D8[m][1]]
            if (node[rzwK(nb[0], nb[1])] != null && (nb[0] > c[0] || (nb[0] == c[0] && nb[1] > c[1]))) link(c, nb, RZW_D8[m][0] && RZW_D8[m][1] ? RZW_SQ2 : 1.0) } }),
          () => { for (let ri = 0; ri < paths.length; ri++) { var p = paths[ri], a = attach[ri]
            if (p.length && a && !(a[0] == p[0][0] && a[1] == p[0][1]) && Math.max(Math.abs(a[0] - p[0][0]), Math.abs(a[1] - p[0][1])) > 1)
              link(a, p[0], Math.sqrt((a[0] - p[0][0]) * (a[0] - p[0][0]) + (a[1] - p[0][1]) * (a[1] - p[0][1]))) } }]]]
  })
  // 2. endpoints, 3. traffic: each trip walked over the network (a bounded number of heap pops per call)
  tasks.push(() => [rzwRun(B.length, 1, bi => { var b = B[bi], pu = String(b.purpose), c = null
      if (pu == 'gate' || pu == 'aqueduct_cell') return
      if (pu == 'centre_fire') c = [px, pz]
      else if (b.road && byname[String(b.road)] != null && paths[byname[String(b.road)]].length) { var pp = paths[byname[String(b.road)]]; c = pp[pp.length - 1] }
      else if (b.door) c = nearestNode(Number(b.door[0]), Number(b.door[2]))
      else c = nearestNode(Number(b.mid.x), Number(b.mid.z))
      if (!c) return
      ;(ends[pu] = ends[pu] || []).push(c) }),
    () => {
      Object.keys(P.resources || {}).forEach(k => { var at = P.resources[k], tr = byname['trunk_' + k]
        if (tr != null && paths[tr].length) (ends[k] = ends[k] || []).push(paths[tr][paths[tr].length - 1])
        else if (k == 'forest') (ends[k] = ends[k] || []).push(nearestNode(Number(at[0]), Number(at[1]))) })
      var trips = Wr.trips, nt = 0, pairs = []
      for (let ti = 0; ti < trips.length; ti++) { var t = trips[ti], a = String(t[0]), bk = String(t[1]), cnt = Number(t[2]), tl = ends[bk] || [], tg = {}
        if (!tl.length) continue
        tl.forEach(c => { tg[rzwK(c[0], c[1])] = 1 })
        ;(ends[a] || []).forEach(s => { nt += cnt; pairs.push([s, tg, cnt]) }) }
      out.stats.trips = nt
      var pi = 0, W0 = null
      return [rzsWhile(() => {
        for (let budget = 0; budget < 25;) {
          if (pi >= pairs.length) return true
          if (!W0) { var src = pairs[pi][0]; W0 = { dist: {}, prev: {}, hp: rzwHeap(rzwLt3) }; W0.dist[rzwK(src[0], src[1])] = 0.0; W0.hp.push([0.0, src[0], src[1]]) }
          if (!W0.hp.size()) { W0 = null; pi++; continue }
          budget++
          var e = W0.hp.pop(), d = e[0], kc = rzwK(e[1], e[2])
          if ((W0.dist[kc] == null ? 1e18 : W0.dist[kc]) < d) continue
          if (pairs[pi][1][kc]) { var cnt2 = pairs[pi][2], k = kc; load[k] = (load[k] || 0) + cnt2
            while (W0.prev[k]) { var pc = W0.prev[k]; k = rzwK(pc[0], pc[1]); load[k] = (load[k] || 0) + cnt2 }
            W0 = null; pi++; continue }
          var nb = adj[kc] || []
          for (let i = 0; i < nb.length; i++) { var c = nb[i][0], kn = rzwK(c[0], c[1]), nd = d + nb[i][1]
            if (W0.dist[kn] == null || nd < W0.dist[kn]) { W0.dist[kn] = nd; W0.prev[kn] = [e[1], e[2]]; W0.hp.push([nd, c[0], c[1]]) } } }
        return false })]
    }])
  // 4. segments: runs of one tier along each road
  tasks.push(() => {
    var L = Number(Wr.smooth_runs || 6)
    var items = []
    var one = ri => { var p = paths[ri], m = p.length, R = {}; if (!m) return
      items.push(() => { R.lv = p.map(c => load[rzwK(c[0], c[1])] || 0); R.t0 = R.lv.map(tierOf) })
      R.t = []
      var win = a => items.push(() => { var t0 = R.t0, t = R.t; for (let i = a; i < Math.min(m, a + 40); i++) { var mx = -1; for (let q = Math.max(0, i - Math.floor(L / 2)); q < Math.min(m, i + Math.floor(L / 2) + 1); q++) mx = Math.max(mx, t0[q]); t.push(mx) } })
      for (let a = 0; a < m; a += 40) win(a)
      items.push(() => runsOf(ri, p, m, R.lv, R.t)) }
    var runsOf = (ri, p, m, lv, t) => { var runs = []
      for (let i = 0; i < m; i++) { if (runs.length && runs[runs.length - 1][0] == t[i]) runs[runs.length - 1][2] = i; else runs.push([t[i], i, i]) }
      var k = 0
      while (k < runs.length) {
        if (runs.length > 1 && runs[k][2] - runs[k][1] + 1 < L) {
          if (k > 0) { runs[k - 1][2] = runs[k][2]; runs.splice(k, 1); continue }
          runs[1][1] = runs[0][1]; runs.splice(0, 1); continue }
        k++ }
      k = 1
      while (k < runs.length) { if (runs[k][0] == runs[k - 1][0]) { runs[k - 1][2] = runs[k][2]; runs.splice(k, 1) } else k++ }
      for (let q = 0; q < runs.length; q++) { var ti = runs[q][0], i1 = runs[q][1], i2 = runs[q][2], mxl = 0, ty = tiers[ti]
        for (let i = i1; i <= i2; i++) mxl = Math.max(mxl, lv[i])
        var w = String(ty.tier) == 'trodden' ? Number(ty.width) + (ty.wide && mxl >= Number(ty.wide_at != null ? ty.wide_at : 1e9) ? 1 : 0) : Number(ty.width)
        var sg = { name: String(roads[ri].name) + (runs.length == 1 ? '' : '_' + (q + 1)), road: String(roads[ri].name), ri: ri, i1: i1, i2: i2, tier: String(ty.tier), ti: ti, width: w,
                   load: mxl, phase: Number(roads[ri].phase), to: roads[ri].to == null ? null : String(roads[ri].to), cells: {}, cellList: [], greeble: [] }
        segs.push(sg); for (let i = i1; i <= i2; i++) segof[ri + ':' + i] = sg } }
    return paths.map((p0, ri) => () => { items = []; one(ri); return [rzwSeq(items)] })   // each road builds its items when its turn comes
  })
  // 5. bands, junctions, the plaza. Milk's lesson: gentle curves, not long dead-straight runs: out in the open (away from doors,
  // junctions and the gate, on trodden and country stretches) the centre line sways up to amp either side, one wave per `wave`
  // blocks, faded in over `ramp`. No trig (the same doubles as ways.py): each half wave is a parabola. Halved, then dropped,
  // where the sway would leave free ground. Sliced: which cells are fixed, then each try of the sway, a couple dozen cells a call.
  var mdr = (ri, p, M, items) => {   // M.out: the line the band follows, filled by the items
    var m = p.length, amp = Number(MW.amp || 0), ramp = Number(MW.ramp != null ? MW.ramp : 6), clear = Number(MW.clear != null ? MW.clear : 5), wave = Number(MW.wave || 28)
    var mtiers = MW.tiers ? MW.tiers.map(v => String(v)) : ['trodden', 'country']
    M.out = p.map(c => [c[0], c[1]])
    if (amp <= 0 || m < 2 * ramp + 4) return
    var atts = [], fixed = [], env = [], amps = [amp, amp / 2.0], T = { ai: 0, done: false }
    items.push(() => { for (let rj = 0; rj < paths.length; rj++) if (parent[rj] == ri && attach[rj]) atts.push(attach[rj]); atts = atts.concat(keepPts) })
    var fixChunk = a => items.push(() => { for (let i = a; i < Math.min(m, a + 24); i++) { var c = p[i], fx = i < ramp || i >= m - ramp || mtiers.indexOf(segof[ri + ':' + i].tier) < 0
        if (!fx) for (let k = 0; k < atts.length; k++) { var d = atts[k]; if ((c[0] - d[0]) * (c[0] - d[0]) + (c[1] - d[1]) * (c[1] - d[1]) <= clear * clear) { fx = true; break } }
        fixed.push(fx) } })
    for (let a = 0; a < m; a += 24) fixChunk(a)
    items.push(() => { var last = -1000000
      for (let i = 0; i < m; i++) { if (fixed[i]) last = i; env.push(i - last) }
      last = 1000000
      for (let i = m - 1; i >= 0; i--) { if (fixed[i]) last = i; env[i] = Math.min(env[i], last - i, ramp) / ramp } })
    var tryStart = ai => items.push(() => { if (T.done) return; T.ai = ai; T.o = []; T.s = 0.0; T.ok = true })
    var tryChunk = (ai, a) => items.push(() => { if (T.done || T.ai != ai) return; var am = amps[ai]
      for (let i = a; i < Math.min(m, a + 24); i++) {
        if (i > 0) T.s += Math.sqrt((p[i][0] - p[i - 1][0]) * (p[i][0] - p[i - 1][0]) + (p[i][1] - p[i - 1][1]) * (p[i][1] - p[i - 1][1]))
        var b0 = p[Math.max(0, i - 2)], e0 = p[Math.min(m - 1, i + 2)], vx = e0[0] - b0[0], vz = e0[1] - b0[1], vl = Math.sqrt(vx * vx + vz * vz) || 1.0
        var u = T.s / wave; u = u - Math.floor(u); var wv = u < 0.5 ? 16 * u * (0.5 - u) : -16 * (u - 0.5) * (1 - u)
        var off = am * env[i] * wv, x = p[i][0] - vz / vl * off, z = p[i][1] + vx / vl * off
        T.o.push([x, z])
        if (env[i] > 0 && T.ok) { var rx = Math.floor(x + 0.5), rz = Math.floor(z + 0.5), hw = Math.floor(segof[ri + ':' + i].width / 2)
          for (let ex = -hw; ex <= hw; ex++) for (let ez = -hw; ez <= hw; ez++) if (!free(rx + ex, rz + ez)) T.ok = false } } })
    var tryEnd = () => items.push(() => { if (T.done) return; if (T.ok) { M.out = T.o; T.done = true } })
    for (let ai = 0; ai < 2; ai++) { tryStart(ai); for (let a = 0; a < m; a += 24) tryChunk(ai, a); tryEnd() }
  }
  tasks.push(() => {
    var Ms = []
    var one = (ri, its) => { var p = paths[ri], M = {}; Ms.push(M); if (!p.length) return; mdr(ri, p, M, its) }
    return paths.map((p0, ri) => () => { var its = []; one(ri, its); return [rzwSeq(its)] }).concat([() => {
      var work = [], idxr = [], Q = []
      return [rzwRun(paths.length, 1, ri => { var p = paths[ri]; Q.push(null); if (!p.length) return
        var a = attach[ri]; Q[ri] = rzwChaikin((a && !(a[0] == p[0][0] && a[1] == p[0][1]) ? [a] : []).concat(Ms[ri].out), 2, 2); idxr[ri] = 0
        for (let k = 0; k < Q[ri].length - 1; k++) work.push([ri, k]); work.push([ri, -1]) }), () => [rzwRun(work.length, 4, wi => { var ri = work[wi][0], k = work[wi][1], p = paths[ri], q = Q[ri], a = attach[ri]
        if (k >= 0) {
          var mx = (q[k][0] + q[k + 1][0]) / 2, mz = (q[k][1] + q[k + 1][1]) / 2, bi = -1, bd = 0, idx = idxr[ri]
          for (let i = Math.max(0, idx - 3); i < Math.min(p.length, idx + 9); i++) { var d = (p[i][0] - mx) * (p[i][0] - mx) + (p[i][1] - mz) * (p[i][1] - mz); if (bi < 0 || d < bd) { bd = d; bi = i } }
          idxr[ri] = bi; var s = segof[ri + ':' + bi]
          rzwBand(q[k][0], q[k][1], q[k + 1][0], q[k + 1][1], (s.width - 1) / 2.0 + 0.35, { seen: {}, list: [] }).list.forEach(c => claim(c, s))
          return }
        if (parent[ri] != null && parent[ri] >= 0 && a && !(a[0] == p[0][0] && a[1] == p[0][1])) {
          var ps = null, pp = paths[parent[ri]]
          for (let si = 0; si < segs.length && !ps; si++) { var s2 = segs[si]; if (s2.ri != parent[ri]) continue
            for (let i = s2.i1; i <= s2.i2; i++) if (pp[i][0] == a[0] && pp[i][1] == a[1]) { ps = s2; break } }
          if (ps) { var dd = ps.width / 2.0 + 0.5, fp = null
            for (let k2 = 0; k2 < q.length; k2++) if (Math.sqrt((q[k2][0] - a[0]) * (q[k2][0] - a[0]) + (q[k2][1] - a[1]) * (q[k2][1] - a[1])) >= dd) { fp = q[k2]; break }
            if (fp) { var rf = (segof[ri + ':0'].width - 1) / 2.0 + 1.35; rzwBand(fp[0], fp[1], fp[0], fp[1], rf, { seen: {}, list: [] }).list.forEach(c => claim(c, ps)) } } } }),
        () => {
          var pt = 0; for (let ri = 0; ri < paths.length; ri++) if (parent[ri] == -1) pt = Math.max(pt, segof[ri + ':0'].ti)
          var pl = 0; plaza.forEach(c => { pl = Math.max(pl, load[rzwK(c[0], c[1])] || 0) })
          var psq = { name: 'plaza', road: null, ri: -1, tier: String(tiers[pt].tier), ti: pt, width: 2 * pr + 1, load: pl, phase: 3, to: 'plaza', cells: {}, cellList: [], greeble: [] }
          plaza.forEach(c => { if (free(c[0], c[1])) { var k = rzwK(c[0], c[1]); if (owner[k] == null) ownerList.push(c); owner[k] = psq } })
          segs.push(psq); J.W_psq = psq
          var rows = {}, xs = []   // the cells to their segments in x, z order (a row at a time, no sort of the whole list)
          return [rzwRun(ownerList.length, 64, i => { var c = ownerList[i], r = rows[c[0]]; if (!r) { r = rows[c[0]] = []; xs.push(c[0]) } r.push(c) }),
            () => { xs.sort((p1, q1) => p1 - q1)
              return [rzwRun(xs.length, 3, xi => { rows[xs[xi]].sort((p1, q1) => p1[1] - q1[1]).forEach(c => { var s = owner[rzwK(c[0], c[1])]; s.cells[rzwK(c[0], c[1])] = 1; s.cellList.push(c) }) })] }]
        }]]
    }])
  })
  // 6. door paths
  tasks.push(() => {
    var srcs = plaza.filter(c => node[rzwK(c[0], c[1])] != null), hp = rzwHeap(rzwLt3)
    srcs.forEach(c => { dpl[rzwK(c[0], c[1])] = 0.0; hp.push([0.0, c[0], c[1]]) })
    var DW = Wr.door || {}, lead = Number(DW.lead != null ? DW.lead : 2), up = Number(DW.join_up != null ? DW.join_up : 3)
    return [rzsWhile(() => { for (let q = 0; q < 30; q++) { if (!hp.size()) return true
        var e = hp.pop(), d = e[0], kc = rzwK(e[1], e[2]); if ((dpl[kc] == null ? 1e18 : dpl[kc]) < d) continue
        var nb = adj[kc] || []; for (let i = 0; i < nb.length; i++) { var c = nb[i][0], kn = rzwK(c[0], c[1]); if (dpl[kn] == null || d + nb[i][1] < dpl[kn]) { dpl[kn] = d + nb[i][1]; hp.push([d + nb[i][1], c[0], c[1]]) } } }
      return false }),
      () => { var items = []
      var one = b => { var D = {}
        items.push(() => {   // where the door path meets the road: the node about join_up blocks on toward the plaza
          var fd = RZW_D4[RZW_DN.indexOf(String(b.front))], bp = b.path || []
          D.dx = fd[0]; D.dz = fd[1]; D.bx = Number(b.door[0]); D.bz = Number(b.door[2]); D.nps = bp.length; D.straight = []
          for (let i = 0; i < D.nps; i++) D.straight.push([Number(bp[i][0]), Number(bp[i][1])])
          D.cells = null; D.end = null
          if (b.road) return
          var fr = [D.bx + D.dx * (D.nps + 1), D.bz + D.dz * (D.nps + 1)], m = nearestNode(fr[0], fr[1]); D.end = m; D.m = m })
        var scan = a => items.push(() => { var m = D.m; if (b.road || !m || dpl[rzwK(m[0], m[1])] == null) return
          var dm = dpl[rzwK(m[0], m[1])]
          for (let i = a; i < Math.min(nodeList.length, a + 300); i++) { var c = nodeList[i], ee = Math.sqrt((c[0] - m[0]) * (c[0] - m[0]) + (c[1] - m[1]) * (c[1] - m[1])), dc = dpl[rzwK(c[0], c[1])]
            if (ee > up + 1.5 || (dc == null ? 1e18 : dc) >= dm - 0.5) continue
            var key = [Math.abs(ee - up), dc, c[0], c[1]], bkey = D.bkey
            if (!bkey || key[0] < bkey[0] || (key[0] == bkey[0] && (key[1] < bkey[1] || (key[1] == bkey[1] && (key[2] < bkey[2] || (key[2] == bkey[2] && key[3] < bkey[3])))))) { D.bkey = key; D.best = c } } })
        for (let a = 0; a < nodeList.length; a += 300) scan(a)
        items.push(() => { if (D.best) D.end = D.best })
        items.push(() => { var dx = D.dx, dz = D.dz, bx = D.bx, bz = D.bz, end = D.end, cells = null
          if (!b.road && end) {
            var ld = Math.min(lead, D.nps + 1), q = rzwChaikin([[bx + dx, bz + dz], [bx + dx * ld, bz + dz * ld], end], 2, 1), acc = { seen: {}, list: [] }
            for (let k = 0; k < q.length - 1; k++) rzwBand(q[k][0], q[k][1], q[k + 1][0], q[k + 1][1], 0.55, acc)
            cells = acc.list.filter(c => owner[rzwK(c[0], c[1])] == null)
            if (cells.some(c => !free(c[0], c[1]))) cells = null }
          if (cells == null) cells = D.straight.filter(c => free(c[0], c[1]) && owner[rzwK(c[0], c[1])] == null)
          if (!cells.length) return
          var s = { name: 'door_' + b.id, road: null, ri: -2, tier: 'trodden', ti: 0, width: 1, load: 0, phase: Number(b.phase), to: String(b.id), needs: b.id + '_done', cells: {}, cellList: [], greeble: [] }
          cells.forEach(c => { var k = rzwK(c[0], c[1]); if (owner[k] == null) { owner[k] = s; s.cells[k] = 1; s.cellList.push(c) } })
          segs.push(s); doors.push(s) }) }
      return B.filter(b => !(!b.door || !b.front || b.purpose == 'gate' || b.purpose == 'centre_fire')).map(b => () => { items = []; one(b); return [rzwSeq(items)] }) }]
  })
  // 7. surface and steps (per segment: its order and mix, then its cells a few dozen at a time)
  tasks.push(() => {
    var items = []
    var one = s => { var T = {}, N = s.cellList.length
      items.push(() => { T.cs = s.cellList.slice().sort(rzwCmpXZ); T.mix = tiers[s.ti].mix; s.mat = {}; s.bridge = []; s.surface = []; s.steps = []; T.srt = [] })
      var noise = a => items.push(() => { if (!(T.mix.cobble != null && Number(T.mix.cobble) < 1)) return
        for (let i = a; i < Math.min(N, a + 32); i++) { var c = T.cs[i]; T.srt.push([rzwNoise(c[0], c[1]), c[0], c[1]]) } })
      for (let a = 0; a < N; a += 32) noise(a)
      items.push(() => { var mix = T.mix, mat = s.mat
        if (mix.cobble != null && Number(mix.cobble) < 1) {
          var srt = T.srt.sort((p, q) => p[0] - q[0] || p[1] - q[1] || p[2] - q[2]), nc = Math.floor(Number(mix.cobble) * srt.length + 0.5)
          for (let k = 0; k < srt.length; k++) mat[rzwK(srt[k][1], srt[k][2])] = k < nc ? 'cobble' : 'path'
        } else { var only = mix.cobble != null ? 'cobble' : mix.sett != null ? 'sett' : mix.flag != null ? 'flag' : 'path'; T.cs.forEach(c => { mat[rzwK(c[0], c[1])] = only }) } })
      var cells = a => items.push(() => { var mat = s.mat
        for (let i = a; i < Math.min(N, a + 32); i++) { var c = T.cs[i], bc = bridgeCol[rzwK(c[0], c[1])]
          if (bc) { bc.forEach(q => s.bridge.push(q)); continue }
          var y = H(c[0], c[1]), mm = mat[rzwK(c[0], c[1])]
          s.surface.push([c[0], y, c[1], mm])
          if (mm == 'sett' || mm == 'flag') continue
          for (let q = 0; q < 4; q++) { var a2 = c[0] + RZW_D4[q][0], b2 = c[1] + RZW_D4[q][1]; if (owner[rzwK(a2, b2)] != null && !bridgeCol[rzwK(a2, b2)] && H(a2, b2) == y + 1) { s.steps.push([c[0], y + 1, c[1], 'step']); break } } } })
      for (let a = 0; a < N; a += 32) cells(a)
      items.push(() => { s.bridge.sort(rzwCmpCell) }) }
    return segs.map(s => () => { items = []; one(s); return [rzwSeq(items)] })
  })
  // 8. greebling
  var lightAt = (q, c) => LV - (Math.abs(q[0] - c[0]) + Math.abs(q[1] - c[1]) + Math.abs(H(q[0], q[1]) + 2 - (H(c[0], c[1]) + 1)))
  var addLight = q => { var hq = H(q[0], q[1]) + 2   // lightAt for every cell in reach, written out
    for (let dx = -LV; dx <= LV; dx++) { var ax = Math.abs(dx); for (let dz = -LV + ax; dz <= LV - ax; dz++) { var cx = q[0] + dx, cz = q[1] + dz, k = rzwK(cx, cz)
      if (owner[k] != null) { var v = LV - (ax + Math.abs(dz) + Math.abs(hq - (H(cx, cz) + 1))); if (v > (lit[k] || 0)) lit[k] = v } } } }
  var vergeOk = c => free(c[0], c[1]) && owner[rzwK(c[0], c[1])] == null && !used[rzwK(c[0], c[1])] && KD(c[0], c[1]) == 'ground' &&
    !(AQ && (AQ.col[rzwK(c[0], c[1])] || AQ.edge[rzwK(c[0], c[1])] || bridgeCol[rzwK(c[0], c[1])]))   // greebles off the aqueduct, its edge and its bridges
  var nearFree = (tx, tz, r) => { var best = null, bk = null
    for (let x = Math.floor(tx) - r; x < Math.floor(tx) + r + 2; x++) for (let z = Math.floor(tz) - r; z < Math.floor(tz) + r + 2; z++) {
      if (!vergeOk([x, z])) continue; var d = (x - tx) * (x - tx) + (z - tz) * (z - tz)
      if (!bk || d < bk[0] || (d == bk[0] && (x < bk[1] || (x == bk[1] && z < bk[2])))) { bk = [d, x, z]; best = [x, z] } }
    return best }
  var use = c => { used[rzwK(c[0], c[1])] = 1 }
  // torch posts, one segment after the other (the busiest first): where each band cell sits along the road, the verge cells a post
  // could stand on, then the band cells in order, a few a call, each lit by the best post if it is still too dark
  var torch = (s, items) => {
    var T = {}, band = null, N = s.cellList.length, p = s.ri >= 0 ? paths[s.ri] : [[px, pz]], target = Number(tiers[s.ti].light)
    var arc = c => { var bi = 0, bd = null; for (let i = 0; i < p.length; i++) { var d = (p[i][0] - c[0]) * (p[i][0] - c[0]) + (p[i][1] - c[1]) * (p[i][1] - c[1]); if (bd == null || d < bd) { bd = d; bi = i } } return bi }
    var side = (c, i) => { var a = p[Math.max(0, i - 1)], e = p[Math.min(p.length - 1, i + 1)], cr = (e[0] - a[0]) * (c[1] - p[i][1]) - (e[1] - a[1]) * (c[0] - p[i][0]); return cr >= 0 ? 1 : -1 }
    T.bk = []; T.cand = []; T.candA = {}; T.hopeless = 0; T.want = 1
    items.push(() => { band = s.cellList.slice().sort(rzwCmpXZ) })
    // the band cells bucketed by where they sit along the road: the band is in x, z order, so each bucket is too, and the buckets in
    // turn are the band sorted by (arc, x, z) without a sort
    var per = Math.max(1, Math.min(64, Math.floor(600 / Math.max(1, p.length))))
    var arcs = a => items.push(() => { for (let i = a; i < Math.min(N, a + per); i++) { var c = band[i], ai = arc(c); (T.bk[ai] = T.bk[ai] || []).push(c) } })
    for (let a = 0; a < N; a += per) arcs(a)
    var per2 = Math.max(1, Math.min(8, Math.floor(per / 4)))
    var cands = a => items.push(() => { for (let i = a; i < Math.min(N, a + per2); i++) { var c = band[i]
      for (let m = 0; m < 8; m++) { var v = [c[0] + RZW_D8[m][0], c[1] + RZW_D8[m][1]], kv = rzwK(v[0], v[1]); if (T.candA[kv] == null && vergeOk(v)) { T.candA[kv] = arc(v); T.cand.push(v) } } } })
    for (let a = 0; a < N; a += per2) cands(a)
    items.push(() => { T.unc = []; for (let ai = 0; ai < T.bk.length; ai++) { var bq = T.bk[ai]; if (bq) for (let i = 0; i < bq.length; i++) T.unc.push(bq[i]) } })
    var light = a => items.push(() => { for (let i = a; i < Math.min(N, a + 1); i++) { var u = T.unc[i], cand = T.cand, candA = T.candA
        if ((lit[rzwK(u[0], u[1])] || 0) >= target) continue
        var ok = cand.filter(q => !used[rzwK(q[0], q[1])] && lightAt(q, u) >= target)
        if (!ok.length) { T.hopeless++; continue }
        var pref = ok.filter(q => side(q, candA[rzwK(q[0], q[1])]) == T.want); if (!pref.length) pref = ok
        var q = null; pref.forEach(c => { if (!q) { q = c; return } var ac = candA[rzwK(c[0], c[1])], aq = candA[rzwK(q[0], q[1])]
          if (ac > aq || (ac == aq && (c[0] < q[0] || (c[0] == q[0] && c[1] < q[1])))) q = c })
        use(q); addLight(q); T.want = -side(q, candA[rzwK(q[0], q[1])])
        var y = H(q[0], q[1]); s.greeble.push([q[0], y + 1, q[1], 'post']); s.greeble.push([q[0], y + 2, q[1], 'light']) } })
    for (let a = 0; a < N; a += 1) light(a)
    items.push(() => { if (T.hopeless) out.problems.push(s.name + ': ' + T.hopeless + ' road cells no post can light to ' + target) })
  }
  tasks.push(() => {
    var psq = J.W_psq, items = []
    var corner = sv => items.push(() => { var c = nearFree(px + sv[0] * (pr + 1), pz + sv[1] * (pr + 1), 1)
      if (c) { use(c); addLight(c); psq.greeble.push([c[0], H(c[0], c[1]) + 1, c[1], 'lantern']) } })
    ;[[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(corner)
    var gate = b => { var G = {}
      items.push(() => {
        var ri = byname[String(b.road)], p = paths[ri], mx = Number(b.mid.x), mz = Number(b.mid.z), bi = 0, bd = null
        for (let i = 0; i < p.length; i++) { var d = (p[i][0] - mx) * (p[i][0] - mx) + (p[i][1] - mz) * (p[i][1] - mz); if (bd == null || d < bd) { bd = d; bi = i } }
        var a = p[Math.max(0, bi - 2)], e = p[Math.min(p.length - 1, bi + 2)]
        var da = dpl[rzwK(a[0], a[1])], de = dpl[rzwK(e[0], e[1])]; if ((da == null ? 1e18 : da) > (de == null ? 1e18 : de)) { var t = a; a = e; e = t }
        var vx = a[0] - e[0], vz = a[1] - e[1], vl = Math.sqrt(vx * vx + vz * vz) || 1.0; vx = vx / vl; vz = vz / vl
        G.depth = Math.max(b.box[2] - b.box[0], b.box[3] - b.box[1]) / 2.0 + 1.5; G.s = segof[ri + ':' + bi]; G.w = G.s.width / 2.0 + 1.0; G.vx = vx; G.vz = vz; G.mx = mx; G.mz = mz })
      var side = sd => items.push(() => { var c = nearFree(G.mx + G.vx * G.depth - G.vz * G.w * sd, G.mz + G.vz * G.depth + G.vx * G.w * sd, 2)
        if (c) { use(c); addLight(c); G.s.greeble.push([c[0], H(c[0], c[1]) + 1, c[1], 'lantern']) } })
      side(1); side(-1) }
    B.forEach(b => { if (b.purpose == 'gate' && b.road && byname[String(b.road)] != null) gate(b) })
    return [rzwSeq(items), () => {
      var order = segs.slice().sort((p, q) => q.load - p.load || (p.name < q.name ? -1 : p.name > q.name ? 1 : 0))
      return order.filter(s => !((s.ri < 0 && s.name != 'plaza') || !s.cellList.length)).map(s => () => { var its = []; torch(s, its); return [rzwSeq(its)] }) }]
  })
  tasks.push(() => {
    var farms = B.filter(b => b.purpose == 'farm').map(b => b.box), fb = Wr.fence_by_field || [2, 4], lo = Number(fb[0]), hi = Number(fb[1]), doorcells = {}, items = []
    var marker = ri => items.push(() => { var p = paths[ri]; if (!p.length || parent[ri] == null || parent[ri] < 0 || p.length < Number(Wr.marker_min || 8)) return
      var a = attach[ri], p2 = p[Math.min(2, p.length - 1)], c = nearFree(a[0] + 0.5 * (p2[0] - a[0]), a[1] + 0.5 * (p2[1] - a[1]), 2)
      if (c) { use(c); segof[ri + ':0'].greeble.push([c[0], H(c[0], c[1]) + 1, c[1], 'marker']) } })
    for (let ri = 0; ri < paths.length; ri++) marker(ri)
    items.push(() => { doors.forEach(s => s.cellList.forEach(c => { doorcells[rzwK(c[0], c[1])] = 1 })) })
    // rope fence along fields: verge cells 2 to 4 from a field, none within 2 of anything already standing or of a door path
    var rope = s => { var T = { rope: [], rs: {} }, N = s.cellList.length
      items.push(() => { T.cs = s.cellList.slice().sort(rzwCmpXZ) })
      var chunk = a => items.push(() => { for (let i = a; i < Math.min(N, a + 3); i++) { var c = T.cs[i]
        for (let m = 0; m < 8; m++) { var v = [c[0] + RZW_D8[m][0], c[1] + RZW_D8[m][1]], kv = rzwK(v[0], v[1])
          if (T.rs[kv] || !vergeOk(v)) continue
          var dbox = 99; farms.forEach(bx => { dbox = Math.min(dbox, Math.max(bx[0] - v[0], v[0] - bx[2], bx[1] - v[1], v[1] - bx[3])) })
          if (!(lo <= dbox && dbox <= hi)) continue
          var near = false; for (let ex = -2; ex <= 2 && !near; ex++) for (let ez = -2; ez <= 2; ez++) if (used[rzwK(v[0] + ex, v[1] + ez)] || doorcells[rzwK(v[0] + ex, v[1] + ez)]) { near = true; break }
          if (near) continue
          T.rope.push(v); T.rs[kv] = 1 } } })
      for (let a = 0; a < N; a += 3) chunk(a)
      items.push(() => { T.rope.filter(v => { for (let m = 0; m < 8; m++) if (T.rs[rzwK(v[0] + RZW_D8[m][0], v[1] + RZW_D8[m][1])]) return true; return false })
        .forEach(v => { use(v); s.greeble.push([v[0], H(v[0], v[1]) + 1, v[1], 'rope']) }) }) }
    var head = items
    return [rzwSeq(head)].concat(segs.filter(s => s.ri >= 0).map(s => () => { items = []; rope(s); return [rzwSeq(items)] }))
  })
  // 9. out
  tasks.push(() => {
    var st = { segments: segs.length, cells: ownerList.length + doors.reduce((a, s) => a + s.cellList.length, 0), posts: 0, lanterns: 0, markers: 0, rope: 0, steps: 0, tiers: {} }, items = []
    tname.forEach(t => { st.tiers[t] = 0 })
    var one = s => { var T = { trees: 0 }, N = s.cellList.length
      var trees = a => items.push(() => { for (let i = a; i < Math.min(N, a + 96); i++) { var c = s.cellList[i]; if (KD(c[0], c[1]) == 'tree') T.trees++ } })
      for (let a = 0; a < N; a += 96) trees(a)
      items.push(() => { var p = s.ri >= 0 ? paths[s.ri] : null
        s.greeble.sort(rzwCmpCell)
        s.greeble.forEach(q => { if (q[3] == 'post') st.posts++; else if (q[3] == 'lantern') st.lanterns++; else if (q[3] == 'marker') st.markers++; else if (q[3] == 'rope') st.rope++ })
        st.steps += s.steps.length; st.tiers[s.tier] += s.cellList.length
        var e = { name: s.name, road: s.road, tier: s.tier, width: s.width, load: s.load, phase: s.phase, to: s.to, from: p ? [p[s.i1][0], p[s.i1][1]] : null, end: p ? [p[s.i2][0], p[s.i2][1]] : null,
                  trees: T.trees, cells: s.surface.concat(s.steps, s.greeble) }
        if (s.needs) e.needs = s.needs
        if (s.bridge && s.bridge.length) e.bridge = s.bridge   // [x, y, z, deck|stair|cobble|channel, planned]: the aqueduct's hump bridge (built from its blueprint, or the ways' own where unplanned)
        out.segments.push(e) }) }
    return segs.map(s => () => { items = []; one(s); return [rzwSeq(items)] }).concat([() => { items = []
    items.push(() => { Object.keys(st).forEach(k => { out.stats[k] = st[k] }) })
    if (AQ) {   // the check: no way cell on an aqueduct column but a bridge; channel cells beside a way (alongside is fine, a crossing must be a bridge)
      var C = { under: 0, beside: {}, nb: 0, where: [] }
      var chk = (si, a) => items.push(() => { var e = out.segments[si], cs = e.cells
        for (let i = a; i < Math.min(cs.length, a + 48); i++) { var q = cs[i], k = rzwK(q[0], q[2]), gr = /^(light|post|lantern|marker|rope)$/.test(String(q[3])), bad = AQ.col[k] || (gr && AQ.edge[k])
          if (bad) { C.under++; if (C.where.length < 6) C.where.push(e.name + ' ' + q[3] + ' ' + q[0] + ',' + q[2]) }
          if (gr) continue
          for (let d = 0; d < 4; d++) { var kk = rzwK(q[0] + RZW_D4[d][0], q[2] + RZW_D4[d][1]); if (AQ.chan[kk] && !AQ.hump[kk] && !bridgeCol[kk] && !C.beside[kk]) { C.beside[kk] = 1; C.nb++ } } } })
      var chkSeg = (s, si) => { var nc = s.surface.length + s.steps.length + s.greeble.length; for (let a = 0; a < nc; a += 48) chk(si, a) }
      segs.forEach(chkSeg)
      items.push(() => { out.aqueduct = { columns: AQ.cells, way_cells_on_aqueduct: C.under, channel_beside_way: C.nb, bridges: out.bridges || [] }
        out.stats.bridges = (out.bridges || []).length
        if (C.under) out.problems.push('aqueduct: ' + C.under + ' way cells on the aqueduct or posts on its edge: ' + C.where.join('; ')) })
    }
    // the load map in x, z order (rows, as the cells above)
    var keys = null, rows = {}, xs = [], LD = []
    items.push(() => { keys = Object.keys(load) })
    return [rzwSeq(items), () => [rzwRun(keys.length, 64, i => { var a = keys[i].split(','), x = Number(a[0]), r = rows[x]; if (!r) { r = rows[x] = []; xs.push(x) } r.push([x, Number(a[1]), load[keys[i]]]) }),
      () => { xs.sort((p1, q1) => p1 - q1); return [rzwRun(xs.length, 4, xi => { rows[xs[xi]].sort((p1, q1) => p1[1] - q1[1]).forEach(e => LD.push(e)) })] },
      () => {
        out.load = LD
        J.W = out; rzwLastW = { P: P, W: out }
        P.ways = { stats: out.stats, problems: out.problems, segments: out.segments.map(s => ({ name: s.name, tier: s.tier, width: s.width, load: s.load, phase: s.phase, to: s.to, needs: s.needs || null, cells: s.cells.length })) }
      }]] }])
  })
  return tasks
}

// ---- the aqueduct as the ways see it: col = every column its blueprints touch (channel, falls, piers, hump bridges), chan = the
// channel, hump = the hump bridges' columns with their cells, edge = a cell beside the channel (no widening, no posts), y = channel level
function rzwAqCell(AQ, q) { var k = rzwK(Number(q.x), Number(q.z)), what = String(q.what || '')
  if (!AQ.col[k]) AQ.cells++; AQ.col[k] = 1
  if (q.role == 'aqueduct') { AQ.chan[k] = 1; AQ.y[k] = Number(q.y) }
  if (/hump/.test(what)) { var kind = /deck/.test(what) ? 'deck' : /stair/.test(what) ? 'stair' : /cobble/.test(what) ? 'cobble' : 'channel'
    ;(AQ.hump[k] = AQ.hump[k] || []).push([Number(q.x), Number(q.y), Number(q.z), kind, true]) } }
function rzwAqEdge(AQ, k) { var a = k.split(',').map(v => Number(v))
  for (let d = 0; d < 4; d++) { var kk = rzwK(a[0] + RZW_D4[d][0], a[1] + RZW_D4[d][1]); if (!AQ.col[kk]) AQ.edge[kk] = 1 } }
function rzwAqT(J, P, set) {   // tasks; set(AQ) at once (the tasks fill it), nothing when there is no aqueduct
  var F = (J && J.farm) || (P && P.farm), A = F && F.aqueduct; if (!A || !A.segments) return []
  var AQ = { col: {}, chan: {}, hump: {}, edge: {}, y: {}, dir: {}, cells: 0 }, flat = [], keys = null
  set(AQ)
  return [() => { A.segments.forEach(sg => (sg.cells || []).forEach(q => flat.push(q)))
    return [rzwRun(flat.length, 32, i => rzwAqCell(AQ, flat[i])), () => { keys = Object.keys(AQ.chan); return [rzwRun(keys.length, 32, i => rzwAqEdge(AQ, keys[i]))] }] }]
}
function rzwAq(J, P) { var AQ = null; rzwDrain(rzwAqT(J, P, v => { AQ = v })); return AQ }   // at once (tests)
// the bridges: every planned hump column is a bridge column (the way goes over it); where a road's centre line crosses the channel
// anywhere else, the ways add a hump bridge the same shape (Milk's: rope bridge stairs up at each side at +1, a 3-block deck at +2
// over the channel, cobble beside the channel under the deck) and report it
function rzwAqBridgesT(AQ, paths, roads, bridgeCol, out) {
  return [() => { out.bridges = []; Object.keys(AQ.hump).sort().forEach(k => { bridgeCol[k] = AQ.hump[k].slice().sort(rzwCmpCell) }) },
    rzwRun(paths.length, 1, ri => { var p = paths[ri]
      for (let i = 0; i < p.length; i++) { var c = p[i], k = rzwK(c[0], c[1]); if (!AQ.col[k] || bridgeCol[k]) continue
        if (!AQ.chan[k]) { out.problems.push('aqueduct: ' + roads[ri].name + ' runs over the aqueduct works at ' + c[0] + ',' + c[1] + ' (a fall or a pier): no way laid there'); continue }
        var y = AQ.y[k], alongX = !!(AQ.chan[rzwK(c[0] - 1, c[1])] || AQ.chan[rzwK(c[0] + 1, c[1])]), alongZ = !!(AQ.chan[rzwK(c[0], c[1] - 1)] || AQ.chan[rzwK(c[0], c[1] + 1)])
        var pd = alongX && !alongZ ? [0, 1] : [1, 0], cells = [[c[0], y, c[1], 'channel', false], [c[0], y + 2, c[1], 'deck', false]]   // across the channel
        ;[-1, 1].forEach(sg => { var a = [c[0] + sg * pd[0], c[1] + sg * pd[1]], b = [c[0] + 2 * sg * pd[0], c[1] + 2 * sg * pd[1]]
          cells.push([a[0], y, a[1], 'cobble', false]); cells.push([a[0], y + 2, a[1], 'deck', false]); cells.push([b[0], y + 1, b[1], 'stair', false]) })
        cells.forEach(q => { var kq = rzwK(q[0], q[2]); if (AQ.col[kq] && !AQ.chan[kq] && !bridgeCol[kq] && q[3] != 'channel') return; (bridgeCol[kq] = bridgeCol[kq] || []).push(q) })
        out.bridges.push({ road: String(roads[ri].name), at: [c[0], y, c[1]], planned: false })
        out.problems.push('aqueduct: ' + roads[ri].name + ' crosses the channel at ' + c[0] + ',' + c[1] + ' where no bridge was planned: a hump bridge added (ways)') } }),
    () => { Object.keys(AQ.hump).forEach(k => { if (AQ.chan[k]) { var a = k.split(',').map(v => Number(v)); out.bridges.push({ road: null, at: [a[0], AQ.y[k], a[1]], planned: true }) } }) }]
}
function rzwAqBridges(AQ, paths, roads, bridgeCol, out) { rzwDrain(rzwAqBridgesT(AQ, paths, roads, bridgeCol, out)) }   // at once (tests)

// the pass runs as the last stage of every plan; the router's weights come from settlement.json
var rzwBasePlanJob = rzsPlanJob
rzsPlanJob = function (server) {
  var rules = rzpNorm(JsonIO.read('rz_teach/settlement.json')) || {}
  if (rules.ways && rules.ways.router) Object.keys(rules.ways.router).forEach(k => { RZW_R[k] = Number(rules.ways.router[k]) })
  var J = rzwBasePlanJob(server)
  if (rules.ways) J.q.push(() => { J.phase = 'ways'; if (!J.P) return; return rzwWaysT(J, rules) })
  return J
}
var rzwLastW = null   // the roads of the plan just made (the tick handler clears rzsJob before it commits)
var rzwBaseCommit = rzsCommit
rzsCommit = function (server, P) {
  rzwBaseCommit(server, P)
  if (rzwLastW && rzwLastW.P === P) { var W = rzwLastW.W; W.made = P.made; W.plaza = P.plaza; JsonIO.write('rz_teach/settlement_roads.json', W); rzwNet = null; rzwLastW = null }
}

// ---- preview: the new roads in carpet (brown trodden, light gray country, gray paved, cyan door paths), yellow carpet = torch
// post, orange = lantern, magenta = marker, white = rope fence, black = slab step. Replaces the planner's square brown bands.
var RZW_PCOL = { trodden: 'brown', country: 'light_gray', paved: 'gray', city: 'black', dynasty: 'black' }
var rzwBasePreview = rzsPreview
rzsPreview = function (server, P) {
  var W = rzwRoads(true); if (!W) return rzwBasePreview(server, P)
  var P2 = Object.assign({}, P); P2.roads = []; P2.buildings = P.buildings.map(b => { var o = Object.assign({}, b); o.path = []; return o })
  var res = rzwBasePreview(server, P2)
  var c = rzcGet(), lv = server.overworld(), st = id => $HReg.BLOCKS.getValue(new $HRL(id)).defaultBlockState(), n = 0
  c.settlePreview = rzsList(c.settlePreview)
  var put = (x, y, z, s) => { var bid = rzpBlockId(lv, x, y, z); if (bid != 'minecraft:air' && !rzpOpen(bid)) return; lv.setBlock(new $HBlockPos(x, y, z), s, 2); c.settlePreview.push(bid == 'minecraft:air' ? [x, y, z] : [x, y, z, bid]); n++ }
  var GC = { post: 'yellow', lantern: 'orange', marker: 'magenta', rope: 'white', step: 'black' }
  W.segments.forEach(s => { var col = s.name.indexOf('door_') == 0 ? 'cyan' : RZW_PCOL[s.tier] || 'brown', cs = st('minecraft:' + col + '_carpet')
    var cl = rzsList(s.cells)
    cl.forEach(q => { var op = String(q[3]); if (GC[op]) put(q[0], q[1], q[2], st('minecraft:' + GC[op] + '_carpet')) })   // steps and greebles first (same height as the surface carpets)
    cl.forEach(q => { var op = String(q[3])
      if (op == 'path' || op == 'cobble' || op == 'sett' || op == 'flag') put(q[0], q[1] + 1, q[2], op == 'path' && s.tier == 'country' ? st('minecraft:brown_carpet') : cs) }) })
  rzcSave(); res.push({ roads: W.segments.length, carpets: n }); return res
}

// ---------------------------------------------------------------- 3. the kitsune lay them
// The board keeps c.roads = { <segment>: { laid, dressed, by, at } }. A segment is due when its phase has come (the lowest phase
// with an unbuilt planned building, as rzcSettleNext) and, for a door path, its building stands. col_road calls:
//   road_next            -> the segment she should lay now (claims it), or null
//   road_cell op=<op>    -> the nearest cell of that segment still to do for that op, or null (reads the world; skips $_skip)
//   road_done            -> how much is left; marks laid / dressed on the board, frees the claim
var rzwNet = null, rzwNetAt = -1e9
function rzwRoads(force) {
  if (force || !rzwNet) { try { rzwNet = rzpNorm(JsonIO.read('rz_teach/settlement_roads.json')) } catch (e) { rzwNet = null } }
  return rzwNet
}
function rzwSeg(name) { var W = rzwRoads(); if (!W) return null; for (let i = 0; i < W.segments.length; i++) if (String(W.segments[i].name) == String(name)) return W.segments[i]; return null }
function rzwPhaseNow(server, c) {
  var pl = typeof rzcSettlePlan == 'function' ? rzcSettlePlan(server) : null; if (!pl || !pl.buildings) return 99
  var open = pl.buildings.filter(b => !!(b.bp && c.places[b.id + '_site'] && !c.places[b.id + '_done']))
  return open.length ? Math.min.apply(null, open.map(b => Number(b.phase || 9))) : 99
}
function rzwClaimOk(c, s, id) {   // free, or hers, or the claimant is no longer on a col_road run
  var st = (c.roads || {})[s.name]; if (!st || !st.by || st.byId == id) return true
  var q = rzpPlans[st.byId]; return !(q && q.state == 'running' && q.name == 'col_road')
}
function rzwDue(server, c, id, stockOnly) {
  var W = rzwRoads(); if (!W) return null
  var ph = rzwPhaseNow(server, c), roads = c.roads || {}, best = null
  W.segments.forEach(s => {
    var st = roads[s.name] || {}
    if (Number(s.phase) > ph || !rzsList(s.cells).length) return   // a lot road swallowed whole by a busier band has nothing of its own
    if (s.needs && !c.places[String(s.needs)]) return
    if (st.laid && (st.dressed || !((c.stock || {}).torches > 0))) return
    if (st.restUntil && Number(st.restUntil) > server.tickCount) return
    if (!rzwClaimOk(c, s, id)) return
    var key = [st.laid ? 1 : 0, Number(s.phase), -Number(s.load), String(s.name)]
    if (!best || key[0] < best[0][0] || (key[0] == best[0][0] && (key[1] < best[0][1] || (key[1] == best[0][1] && (key[2] < best[0][2] || (key[2] == best[0][2] && key[3] < best[0][3])))))) best = [key, s] })
  return best ? best[1] : null
}
var RZW_CLEAR = /^(minecraft:(bamboo|bamboo_sapling|vine|tall_grass|short_grass|grass|fern|large_fern|snow)|tfc:plant\/|tfc:wild_crop\/|rzpack:wild_crop\/|dynamictrees:|dttfc:|dtphc2?:|tfc:wood\/(twig|fallen_leaves|leaves)\/|tfc:groundcover\/|tfc:rock\/loose\/|yuushya:vine|farmersdelight:wild_)/
var RZW_TRUNK = /^(dynamictrees|dttfc|dtphc2?):.*_branch$/
var RZW_SOIL = /^tfc:(grass|dirt|clay_grass|rooted_dirt)\//
var RZW_DONE = { path: /^(tfc:grass_path\/|rnr:)/, cobble: /^rnr:rock\/cobbled_road\//, step: /_slab/, post: /fence|_log$|log\/|pagoda_lantern|sign_post/, light: /torch|pagoda_lantern/,
                 lantern: /pagoda_lantern/, marker: /fence|log|sign_post/, rope: /rope_fence/ }
function rzwCellTodo(lv, s, q, op) {   // is this cell's op still to do? returns a target {x,y,z,...} or null
  var x = Number(q[0]), y = Number(q[1]), z = Number(q[2]), kind = String(q[3]), id = rzpBlockId(lv, x, y, z)
  if (op == 'path') { if (kind != 'path' && kind != 'cobble') return null
    if (!RZW_SOIL.test(id)) return null   // already a path (or road), or not soil she can shovel: leave it
    var above = rzpBlockId(lv, x, y + 1, z); if (!(above == 'minecraft:air' || /snow$|short_grass|tall_grass/.test(above))) return null
    return { x: x, y: y, z: z } }
  if (op == 'cobble') { if (kind != 'cobble' || RZW_DONE.cobble.test(id)) return null
    if (!(RZW_SOIL.test(id) || /^tfc:grass_path\/|^rnr:(tamped_|base_course)/.test(id))) return null
    return { x: x, y: y, z: z, stage: /^rnr:base_course/.test(id) ? 'rock' : /^rnr:tamped_/.test(id) ? 'course' : 'tamp' } }
  if (op == 'clear') { if (kind != 'path' && kind != 'cobble' && kind != 'sett' && kind != 'flag') return null
    for (let dy = 1; dy <= 2; dy++) { var b = rzpBlockId(lv, x, y + dy, z); if (b == 'minecraft:air' || !RZW_CLEAR.test(b) || /snow$/.test(b)) continue
      if (RZW_TRUNK.test(b) && Number(rzpProp(lv, x, y + dy, z, 'radius') || 0) >= 4) continue   // a grown trunk is felled (op fell), a sapling-thin one just cut
      return { x: x, y: y + dy, z: z, block: b } }
    return null }
  if (op == 'fell') { if (kind != 'path' && kind != 'cobble' && kind != 'sett' && kind != 'flag') return null
    for (let dy = 1; dy <= 8; dy++) { var t = rzpBlockId(lv, x, y + dy, z); if (!RZW_TRUNK.test(t)) continue
      var rad = Number(rzpProp(lv, x, y + dy, z, 'radius') || 0); if (rad < 4) return null   // col_fell's own minimum
      return { x: x, y: y + dy, z: z, home: { x: x, y: y + 1, z: z }, re: '^' + t.replace(/([.*+?^${}()|[\]\\\/])/g, '\\$1') + '$' } }
    return null }
  var open = b0 => b0 == 'minecraft:air' || rzpOpen(b0)
  if (op == 'lantern') { if (kind != 'lantern' || !open(id)) return null; return { x: x, y: y, z: z } }   // a stone lantern, when she has one
  if (op == 'post') { if ((kind != 'post' && kind != 'lantern' && kind != 'marker') || !open(id)) return null; return { x: x, y: y, z: z } }   // a fence post or a log on end
  if (op == 'light') {   // a torch on top of a post that stands: 'light' cells, and the top of a lantern cell that got a post
    var ty = kind == 'light' ? y : kind == 'lantern' ? y + 1 : null; if (ty == null) return null
    var below = rzpBlockId(lv, x, ty - 1, z), at = rzpBlockId(lv, x, ty, z)
    if (!RZW_DONE.post.test(below) || /pagoda_lantern/.test(below) || RZW_DONE.light.test(at) || !open(at)) return null
    return { x: x, y: ty, z: z } }
  if (op == 'step' || op == 'rope') { if (kind != op || RZW_DONE[op].test(id) || !open(id)) return null; return { x: x, y: y, z: z } }
  return null
}
function rzwCells(lv, s, op, skip, h) {   // the nearest to-do cell of the segment for op
  var cs = rzsList(s.cells), best = null, bd = 1e18, hx = h ? h.getX() : 0, hz = h ? h.getZ() : 0, left = 0
  for (let i = 0; i < cs.length; i++) { var t = rzwCellTodo(lv, s, cs[i], op); if (!t) continue
    if (skip && skip[t.x + ',' + t.y + ',' + t.z]) continue
    left++; var d = (t.x + 0.5 - hx) * (t.x + 0.5 - hx) + (t.z + 0.5 - hz) * (t.z + 0.5 - hz); if (d < bd) { bd = d; best = t } }
  if (best) best.left = left
  return best
}
var rzwBaseAct = rzhAct
rzhAct = function (server, req) {
  var a = String(req.a)
  if (a == 'road_next' || a == 'road_cell' || a == 'road_done') {
    var c = rzcGet(), h = rzhGet(server, req), id = String(h.uuid), m = c.members[id], lv = h.level
    c.roads = c.roads || {}
    if (a == 'road_next') { var s = rzwDue(server, c, id); if (!s) return null
      var st = c.roads[s.name] = c.roads[s.name] || {}; st.by = m ? String(m.name) : id; st.byId = id; st.at = server.tickCount
      var mid = rzsList(s.cells)[Math.floor(rzsList(s.cells).length / 2)] || [0, 0, 0]
      return { name: String(s.name), tier: String(s.tier), phase: Number(s.phase), laid: !!st.laid, x: Number(mid[0]), y: Number(mid[1]) + 1, z: Number(mid[2]) } }
    var sg = rzwSeg(req.seg); if (!sg) return { error: 'no road segment ' + req.seg }
    if (a == 'road_cell') return rzwCells(lv, sg, String(req.rop || req.op), req.skip || null, h)   // rop: a plan step's own 'op' clashed with the bridge's op (2026-12-09: no path was ever shovelled)
    var left = {}; ['fell', 'clear', 'path', 'cobble', 'step', 'post', 'light', 'rope'].forEach(op => { var t = rzwCells(lv, sg, op, null, null); left[op] = t ? t.left : 0 })
    var st2 = c.roads[sg.name] = c.roads[sg.name] || {}
    var same = st2.left && ['fell', 'clear', 'path', 'post', 'light'].every(k => Number(st2.left[k]) == Number(left[k]))
    st2.idle = same ? Number(st2.idle || 0) + 1 : 0; if (st2.idle >= 2) { st2.restUntil = server.tickCount + 12000; st2.idle = 0 }   // 2026-12-09: a piece whose last few cells she cannot reach was retried every 5 s forever: rest it 10 min
    st2.laid = left.fell + left.clear + left.path == 0
    st2.dressed = st2.laid && left.post + left.light == 0
    st2.left = left; st2.by = null; st2.byId = null; st2.at = server.tickCount
    rzcSave()
    return { name: String(sg.name), laid: st2.laid, dressed: st2.dressed, left: left }
  }
  return rzwBaseAct(server, req)
}
// the duty condition {road_due: true}: a road segment waits for her (see rzwDue)
if (typeof rzcCond == 'function') {
  var rzwBaseCond = rzcCond
  rzcCond = function (server, c, h, m, w) {
    if (w && w.road_due) { var id = null; Object.keys(c.members).forEach(k => { if (c.members[k] === m) id = k }); return !!rzwDue(server, c, id) }
    return rzwBaseCond(server, c, h, m, w)
  }
}

// ======================================================================== zz_rz_settle_scout.js (scout workstream)
// The kitsune's settlement planner, three stages that replace parts of zz_rz_settle.js (overnight 2026-12-08, scout workstream).
// Loads after zz_rz_settle.js (uses rzsLoop, rzsWhile, rzsCellsT, rzsDilateT, rzsPrefixT, rzsSum, rzsBfsT, rzsTurned, rzsRouteT, rzsOpen,
// RZS_* from it, and rzpBlockId, $HHeightmap from the hearth). Offline twin: parked/overnight/scout/settle_scout.py.
//   1. scouting   rzssScoutT(K)   Milk: "Think about the kitsune out in the wild. They will be scouting an area and looking for a place to
//                 set up. Most of the time they're looking for a few things. And when they spend a lot of time without finding even one,
//                 they'll likely just settle wherever they end up. Elsewise they'll try to settle near fresh water, or where a preferred
//                 resource is." They walk legs of 30-40 blocks from where they stand, look round each stop (settlement.json "scouting"),
//                 settle when a stop has enough of what they want; every empty leg lowers the bar; after max_legs they settle where they
//                 are. Then the survey window is moved onto the spot they chose (S.x0/S.z0), so the planner surveys only that area.
//                 rzssPlazaWeights(K) says how the square is picked inside that window.
//   2. lots       rzssLotT(K, t)  room as a need: each lot claims a yard sized from its building (purposes.<p>.yard), the gap grows with
//                 distance from the square, the old rings are soft preferences, and lots are scored by trip cost over the roads to
//                 what the building uses (purposes.<p>.uses), not by straight-line distance to the square.
//   3. wall       rzssWallT(K)    the perimeter wall round the claimed lots and yards, smoothed, laid along least resistance; gates
//                 where roads cross; wall types by phase (settlement.json "wall"), emitted as buildable pieces (P.wall.pieces).
//                 rzssToriiT(K,t) puts the torii just inside the main gate.
// K is the planner's context (made in rzsPlanJob, see INTEGRATION.md): S, rules, c, lv, home, RR, net, owner, taken, walk, placed, roads,
// res, dist, problems, ND, B, C, PT, PH, PH2, W1, resD, resDT, walkCut, addRoad, rootOf, pl, st, lot, verge, maxstep, pr.

// Slicing: Rhino runs this about 40x slower than node, and rzsStep checks the clock only between queue items, so every item (a stage,
// one fn(i) of an rzsLoop, one call of an rzsWhile body) does a bounded amount of work: about 0.1-0.3 ms in node, a few ms in Rhino.
var RZSS_POPS = 60     // heap / bucket pops per call (trip-cost fields)
var RZSS_WPOPS = 15    // Dijkstra pops per call (wall segments)
var RZSS_FLOOD = 100   // flood-fill cells per call (inside/outside the wall)
var RZSS_CH = 48       // cells per call in the wall builder and the checks
// an array of N copies of v, 1024 a call (rzsArr over a whole window is ~1 ms of node in one go) -> done(array)
function rzssArrT(N, v, done) { var a = []; return [rzsLoop(Math.ceil(N / 1024), b => { for (let k = 0; k < 1024 && b * 1024 + k < N; k++) a.push(v) }), () => { done(a) }] }
// a list as chunked loop items: fn(x, k) for each element, ch elements per call
function rzssEachT(list, fn, ch) { ch = ch || RZSS_CH; return rzsLoop(Math.ceil(list.length / ch), q => { var e = Math.min(list.length, (q + 1) * ch); for (let k = q * ch; k < e; k++) fn(list[k], k) }) }
// rows of boxes as loop items: fn(x, z) for every cell of each [x1, z1, x2, z2], one row of one box per call
function rzssBoxesT(boxes, fn) { var rows = []; boxes.forEach(b => { for (let x = b[0]; x <= b[2]; x++) rows.push([x, b[1], b[3]]) })
  return rzssEachT(rows, r => { for (let z = r[1]; z <= r[2]; z++) fn(r[0], z) }, 1) }
// rzpNorm in bounded steps (the blueprints file is ~220k nodes: in one go that is seconds of Rhino). Same result, same key order.
function rzssNormT(v, done, per) {
  per = per || 150; var root = { v: null }, st = [[v, root, 'v']]
  return rzsWhile(() => { for (let c = 0; c < per; c++) { if (!st.length) { done(root.v); return true }
      var e = st.pop(); e[1][e[2]] = rzssNorm1(e[0], st) }
    return false })
}
function rzssNorm1(x, st) {   // one node: a leaf's value, or its container (keys in order) with the children left on the stack
  if (x == null) return null
  var t = typeof x; if (t == 'number' || t == 'boolean' || t == 'string') return x
  if (Array.isArray(x)) { var a = new Array(x.length); for (let i = x.length - 1; i >= 0; i--) st.push([x[i], a, i]); return a }
  var cls = x.getClass ? String(x.getClass().getName()) : ''
  if (/Number|Double|Integer|Long|Float|Short|Byte/.test(cls)) return Number(String(x))
  if (/Boolean/.test(cls)) return String(x) == 'true'
  if (/String|Char/.test(cls)) return String(x)
  if (/List|Array/.test(cls)) { var m = Number(x.size()), b = new Array(m); for (let i = m - 1; i >= 0; i--) st.push([x.get(i), b, i]); return b }
  if (/Map/.test(cls)) { var o = {}, ks = x.keySet().toArray(), kv = []; for (let i = 0; i < ks.length; i++) { o[String(ks[i])] = null; kv.push([String(ks[i]), ks[i]]) }
    for (let i = kv.length - 1; i >= 0; i--) st.push([x.get(kv[i][1]), o, kv[i][0]]); return o }
  if (cls) return String(x)
  var o2 = {}, ks2 = Object.keys(x); ks2.forEach(k => { o2[k] = null }); for (let i = ks2.length - 1; i >= 0; i--) st.push([x[ks2[i]], o2, ks2[i]]); return o2
}
// the planner's blueprint load: only the blueprints the program names (rzsProgram reads no others), each normalized in steps
function rzssLoadBpsT(rules, done) {
  var raw = JsonIO.read('rz_teach/blueprints.json'), bps = {}, lay = null, names = [], seen = {}
  var get = (m, k) => m == null ? null : (m.getClass && typeof m.get == 'function') ? m.get(k) : m[k]
  ;(rules.program || []).forEach(p => { if (p.bp == null || p.zone) return; (Array.isArray(p.bp) ? p.bp : [p.bp]).forEach(b => { b = String(b); if (!seen[b]) { seen[b] = 1; names.push(b) } }) })
  var out = []
  names.forEach(nm => out.push(() => { var v = get(raw, nm); if (v == null) return; return [rzssNormT(v, x => { bps[nm] = x })] }))
  out.push(() => { var L = null; try { L = JsonIO.read('rz_teach/village_layout.json') } catch (e) { } if (L == null) return; return [rzssNormT(L, x => { lay = x })] })
  names.forEach(nm => out.push(() => { var b = bps[nm]; if (!b || !b.cells || !b.cells.length || Array.isArray(b.cells[0])) return   // the footprints, in steps
    return rzssGeometryT(nm, b, lay, g => { RZSS_GEO[nm] = { bp: b, lay: lay, g: g } }) }))
  out.push(() => { done(bps, lay) })
  RZSS_GEO = {}
  return out
}
// rzsGeometry (zz_rz_settle.js) in steps over the cells, the same result; rzsProgram then takes it from RZSS_GEO
var RZSS_GEO = {}
function rzssGeometryT(name, bp, lay, done) {
  var cells = bp.cells, seen = {}, foot = [], bb = [1e9, 1e9, -1e9, -1e9], dc = [], walls = {}, low = 1e9, bs = {}, base = [], L = null, door = null, front = null
  return [rzssEachT(cells, c => { var k = c.dx + ',' + c.dz
      if (!seen[k]) { seen[k] = 1; foot.push([c.dx, c.dz]); bb[0] = Math.min(bb[0], c.dx); bb[1] = Math.min(bb[1], c.dz); bb[2] = Math.max(bb[2], c.dx); bb[3] = Math.max(bb[3], c.dz) }
      if (c.role == 'door') dc.push(c)
      if (RZS_WALLISH[c.role] && (c.dy == 1 || c.dy == 2)) walls[k] = [c.dx, c.dz]
      if (c.role != 'dig') low = Math.min(low, c.dy) }, 64),
    () => { ((lay && lay.buildings) || []).forEach(b => { if (String(b.name) == name) L = b })
      front = bp.front ? String(bp.front) : null
      if (dc.length) door = [dc[0].dx, dc[0].dz]
      else if (L && L.spots && L.spots.door && L.site) { var d = L.spots.door[0]; door = [d[0] - L.site[0], d[2] - L.site[2]] }
      if (L && L.front && RZS_DN.indexOf(String(L.front)) >= 0 && !front) front = String(L.front)
      if (door && Math.min(door[0] - bb[0], bb[2] - door[0], door[1] - bb[1], bb[3] - door[1]) > 1) door = null   // a hatch in the middle
      var W = Object.keys(walls).map(k => walls[k])
      if (!door && RZS_DN.indexOf(front) >= 0 && W.length) {
        var k = RZS_DN.indexOf(front), ew = k == 1 || k == 3
        var side = ew ? (k == 1 ? Math.max.apply(null, W.map(w => w[0])) : Math.min.apply(null, W.map(w => w[0]))) : (k == 2 ? Math.max.apply(null, W.map(w => w[1])) : Math.min.apply(null, W.map(w => w[1])))
        var line = W.filter(w => (ew ? w[0] : w[1]) == side).map(w => ew ? w[1] : w[0]), lo = ew ? bb[1] : bb[0], hi = ew ? bb[3] : bb[2], mid = (lo + hi) / 2, g = null
        for (let v = lo; v <= hi; v++) if (line.indexOf(v) < 0 && (g == null || Math.abs(v - mid) < Math.abs(g - mid))) g = v
        if (g == null) g = Math.floor(mid)
        door = ew ? [side, g] : [g, side]
      }
      if (!door && RZS_DN.indexOf(front) >= 0 && !W.length) {
        var mx = Math.floor((bb[0] + bb[2]) / 2), mz = Math.floor((bb[1] + bb[3]) / 2)
        door = [[mx, bb[1]], [bb[2], mz], [mx, bb[3]], [bb[0], mz]][RZS_DN.indexOf(front)]
      }
      if (door) { var dd = [door[1] - bb[1], bb[2] - door[0], bb[3] - door[1], door[0] - bb[0]], m = 0; for (let q = 1; q < 4; q++) if (dd[q] < dd[m]) m = q; front = RZS_DN[m] }
      else {   // no door and no front: the long side faces the road, door mid-side
        front = bb[2] - bb[0] >= bb[3] - bb[1] ? 'north' : 'west'
        door = front == 'north' ? [Math.floor((bb[0] + bb[2]) / 2), bb[1]] : [bb[0], Math.floor((bb[1] + bb[3]) / 2)] }
      return [rzssEachT(cells, c => { if (c.role != 'dig' && c.dy <= Math.max(low, 1)) { var kk = c.dx + ',' + c.dz; if (!bs[kk]) { bs[kk] = 1; base.push([c.dx, c.dz]) } } }, 64),
        () => { done({ foot: foot, base: base, bb: bb, door: door, front: front }) }] }]
}
if (typeof rzsGeometry == 'function') {
  var rzssBaseGeometry = rzsGeometry
  rzsGeometry = function (name, bp, lay) {   // a footprint made in steps by rzssLoadBpsT (same blueprint, same layout) is used, as a copy
    var e = RZSS_GEO[name]
    if (e && e.bp === bp && e.lay === lay) { var g = e.g; return { foot: g.foot.slice(), base: g.base.slice(), bb: g.bb.slice(), door: g.door ? g.door.slice() : null, front: g.front } }
    return rzssBaseGeometry(name, bp, lay)
  }
}

var RZSS_PEB = /^tfc:(ore\/small_|rock\/loose\/)/
// ---- trig in plain arithmetic: KubeJS's Rhino gives NaN for Math.cos / Math.sin / Math.atan2 (seen 2026-12-09 in the scout rays;
// zz_rz_hearth.js notes the same for atan2). Same results in node and in game, to about 1e-15.
var RZS_PI = 3.141592653589793   // Math.PI is NaN in KubeJS's Rhino too
function rzsSin(x) {
  var TWO_PI = 6.283185307179586, PI = 3.141592653589793
  x = x - TWO_PI * Math.floor(x / TWO_PI); if (x > PI) x = x - TWO_PI           // -pi .. pi
  if (x > PI / 2) x = PI - x; else if (x < -PI / 2) x = -PI - x                  // -pi/2 .. pi/2
  var x2 = x * x, term = x, sum = x
  for (var k = 1; k < 12; k++) { term = -term * x2 / ((2 * k) * (2 * k + 1)); sum = sum + term }
  return sum
}
function rzsCos(x) { return rzsSin(x + 1.5707963267948966) }
function rzsAtan(x) {   // |x| <= 1 after reduction
  var neg = x < 0; if (neg) x = -x
  var inv = x > 1; if (inv) x = 1 / x
  var red = x > 0.2679491924311227; if (red) x = (x * 1.7320508075688772 - 1) / (x + 1.7320508075688772)   // atan x = pi/6 + atan((x*sqrt3-1)/(x+sqrt3))
  var x2 = x * x, term = x, sum = x
  for (var k = 1; k < 30; k++) { term = -term * x2; sum = sum + term / (2 * k + 1) }
  if (red) sum = sum + 0.5235987755982988
  if (inv) sum = 1.5707963267948966 - sum
  return neg ? -sum : sum
}
function rzsAtan2(y, x) {
  var PI = 3.141592653589793
  if (x > 0) return rzsAtan(y / x)
  if (x < 0) return y >= 0 ? rzsAtan(y / x) + PI : rzsAtan(y / x) - PI
  return y > 0 ? PI / 2 : y < 0 ? -PI / 2 : 0
}
function rzssNum(v, d) { if (v == null) return d; var n = Number(v); if (!(n === n)) n = parseFloat(String(v)); return n === n ? n : d }   // Rhino: Java numbers from the board can come back NaN through Number()
function rzssHash(a, b, c) {   // deterministic, the same in settle_scout.py: (h * 31 + v) mod 2^31-1 stays exact in doubles
  var h = 2166136261 % 2147483647, vs = [a, b, c]
  for (let q = 0; q < 3; q++) h = (h * 31 + (Math.floor(Math.abs(vs[q])) % 1000003) + 7) % 2147483647
  return h
}

// ---- one column, read the way the survey reads it (top block, ground under trees), plus a pebble or ore piece lying on it
function rzssColumn(lv, x, z) {
  var ty = null, tid = null, gy = null, gid = null, peb = null
  for (let y = Math.min(RZS_TOPY, lv.getHeight($HHeightmap.WORLD_SURFACE, x, z) - 1); y >= 0; y--) {
    var id = String(rzpBlockId(lv, x, y, z))
    if (rzsOpen(id)) { if (peb == null && RZSS_PEB.test(id)) peb = id; continue }
    if (ty == null) { ty = y; tid = id }
    if (!RZS_TREE.test(id)) { gy = y; gid = id; break } }
  if (ty == null) return { kind: 'void', h: -999, tid: '', gid: '', peb: '' }
  if (gy == null) { gy = ty; gid = tid }
  var kind, h
  if (/water/.test(tid) || /:ice$/.test(tid)) { kind = 'water'; h = ty }
  else if (RZS_TREE.test(tid)) { kind = RZS_GROUND.test(gid) ? 'tree' : /water/.test(gid) ? 'water' : 'built'; h = gy }
  else { kind = RZS_GROUND.test(tid) ? 'ground' : 'built'; h = ty }
  return { kind: kind, h: h, tid: tid, gid: gid, peb: peb || '' }
}
function rzssWants(rules) {   // [[name, want, regex, known regex or null]], in settlement.json order
  var W = (rules.scouting || {}).wants || {}, out = []
  Object.keys(W).forEach(k => { var w = W[k]; out.push([k, w, new RegExp(String(w.match)), w.known ? new RegExp(String(w.known)) : null]) })
  return out
}
function rzssMatch(wt, col) {   // where: top (what you see), ground (under the trees), peb (lying loose), any
  var wh = String(wt[1].where || 'any'), rx = wt[2]
  if (wh == 'top') return rx.test(col.tid)
  if (wh == 'ground') return rx.test(col.gid)
  if (wh == 'peb') return col.peb != '' && rx.test(col.peb)
  return rx.test(col.tid) || rx.test(col.gid) || (col.peb != '' && rx.test(col.peb))
}
function rzssInReserved(rules, x, z, m) {
  var R = rules.reserved || []
  for (let q = 0; q < R.length; q++) { var b = R[q].box; if (x >= b[0] - m && x <= b[2] + m && z >= b[1] - m && z <= b[3] + m) return true }
  return false
}

// ---- 1. scouting on the move
function rzssScoutT(K) {
  var rules = K.rules, SC = rules.scouting || {}, lv = K.lv, c = K.c, home = K.home
  var leg = SC.leg || [30, 40], stopR = rzssNum(SC.stop_r, 22), stride = rzssNum(SC.stride, 2), glR = rzssNum(SC.glimpse_r, 48)
  var maxLegs = rzssNum(SC.max_legs, 6), bar0 = rzssNum(SC.bar, 5), drop = rzssNum(SC.bar_drop, 0.6), several = rzssNum(SC.several, 3)
  var lureR = rzssNum(SC.lure_r, 180), novW = rzssNum(SC.novelty, 2), jit = rzssNum(SC.jitter, 0.3), roamR = rzssNum(SC.roam_r, 160)
  var seed = rzssNum(c.founded, 0), WANT = rzssWants(rules), glW = rzssNum(SC.glimpse_w, 8)
  var R = K.scout = { start: [Number(home.x), Number(home.z)], stops: [], seen: {}, glimpsed: [], settle: null, legs: 0, columns: 0 }
  // what the colony already knows (c.known: the nearest of each thing seen, c.finds: what a forager saw from a spot): glimpses to steer by
  var kn = c.known || {}
  Object.keys(kn).forEach(key => { var e = kn[key]; WANT.forEach(wt => { if (wt[3] && wt[3].test(String(key))) R.glimpsed.push([Number(e.x), Number(e.z), wt[0], 'known']) }) })
  var fi = c.finds || [], nf = fi.length != null ? Number(fi.length) : 0
  for (let q = 0; q < nf; q++) { var f = fi[q], saw = f.saw || {}
    Object.keys(saw).forEach(key => { WANT.forEach(wt => { if (wt[3] && wt[3].test(String(key))) R.glimpsed.push([Number(f.at[0]), Number(f.at[2]), wt[0], 'found']) }) }) }
  var disc = []   // the look round a stop: every stride-th column within stop_r
  var m = Math.floor(stopR / stride)
  for (let a = -m; a <= m; a++) for (let b = -m; b <= m; b++) if ((a * a + b * b) * stride * stride <= stopR * stopR) disc.push([a * stride, b * stride])
  var rays = []   // the glimpse: `rays` directions, every 4 blocks from the edge of the look out to glimpse_r (only what shows on top)
  var nr = rzssNum(SC.rays, 24)
  for (var rh = 0; rh < nr; rh++) { var ra = rh * 2 * RZS_PI / nr; for (var rd = stopR + 4; rd <= glR; rd = rd + 4) rays.push([Math.round(rd * rzsCos(ra)), Math.round(rd * rzsSin(ra))]) }   // plain vars: Rhino gave NaN for the let pair here
  var pos = [Number(home.x), Number(home.z)], cur = null
  function look() {   // a stop: the look (counts per want) and the glimpse; then decide
    cur = { x: pos[0], z: pos[1], n: {}, g: {}, sx: {}, sz: {}, land: 0, cols: 0 }
    WANT.forEach(wt => { cur.n[wt[0]] = 0; cur.g[wt[0]] = 0; cur.sx[wt[0]] = 0; cur.sz[wt[0]] = 0 })
    return [rzsLoop(Math.ceil(disc.length / 8), q => { for (let k = q * 8; k < Math.min(disc.length, q * 8 + 8); k++) {
        var x = pos[0] + disc[k][0], z = pos[1] + disc[k][1], col = rzssColumn(lv, x, z); cur.cols++; R.columns++
        if (col.kind == 'ground' || col.kind == 'tree') cur.land++
        for (let w = 0; w < WANT.length; w++) if (rzssMatch(WANT[w], col)) { var nm = WANT[w][0]; cur.n[nm] += stride * stride; cur.sx[nm] += x; cur.sz[nm] += z } } }),
      rzsLoop(Math.ceil(rays.length / 8), q => { for (let k = q * 8; k < Math.min(rays.length, q * 8 + 8); k++) {
        var x = pos[0] + rays[k][0], z = pos[1] + rays[k][1], col = rzssColumn(lv, x, z); R.columns++
        for (let w = 0; w < WANT.length; w++) { var wh = String(WANT[w][1].where || 'any')
          if ((wh == 'top' || wh == 'any') && WANT[w][2].test(col.tid)) { R.glimpsed.push([x, z, WANT[w][0], 'glimpse']); cur.g[WANT[w][0]]++ } } } }),
      decide]
  }
  function decide() {
    var sat = [], score = 0, bar = rzssR(bar0 - drop * R.stops.length)
    WANT.forEach(wt => { var nm = wt[0], need = rzssNum(wt[1].need, 1), cnt = cur.n[nm]
      if (cnt > 0) { if (!R.seen[nm]) R.seen[nm] = []; R.seen[nm].push([Math.round(cur.sx[nm] * stride * stride / cnt), Math.round(cur.sz[nm] * stride * stride / cnt), cnt]) }
      cnt += glW * cur.g[nm]   // what is in sight from the stop counts too, each glimpse for glimpse_w columns
      for (let q = 0; q < R.glimpsed.length; q++) { var gq = R.glimpsed[q]   // and what they already know lies within the look
        if (gq[2] == nm && gq[3] != 'glimpse' && (gq[0] - cur.x) * (gq[0] - cur.x) + (gq[1] - cur.z) * (gq[1] - cur.z) <= stopR * stopR) { cnt += need; break } }
      score += rzssNum(wt[1].w, 1) * Math.min(1, cnt / need); if (cnt >= need) sat.push(nm) })
    score = rzssR(score)
    var water = sat.indexOf(String(SC.water || 'fresh_water')) >= 0, ok = score >= bar && ((water && sat.length >= 2) || sat.length >= several)
    var stop = { x: cur.x, z: cur.z, score: score, bar: bar, sat: sat, land: rzssR(cur.land / Math.max(1, cur.cols)) }
    R.stops.push(stop)
    if (ok || R.stops.length > maxLegs) {
      R.settle = { x: cur.x, z: cur.z, forced: !ok, why: ok ? 'found ' + sat.join(', ') + ' (score ' + score + ', bar ' + bar + ')' : 'walked ' + maxLegs + ' legs without finding enough: settling where they are' }
      return [settle] }
    // the next leg: away from where they have been, toward what they glimpsed and still want, on land, not too far from home
    var l0 = rzssNum(leg[0], 30), l1 = rzssNum(leg[1], 40)
    var L = l0 + rzssHash(seed, R.stops.length, 0) % (l1 - l0 + 1), best = null
    var want = {}; WANT.forEach(wt => { if (sat.indexOf(wt[0]) < 0) want[wt[0]] = rzssNum(wt[1].w, 1) })
    return [rzsLoop(16, h => {
      var x = pos[0] + Math.round(L * rzsCos(h * RZS_PI / 8)), z = pos[1] + Math.round(L * rzsSin(h * RZS_PI / 8)), col = rzssColumn(lv, x, z); R.columns++
      if (col.kind == 'void') return
      var md = 1e9; R.stops.forEach(s => { var d = Math.sqrt((s.x - x) * (s.x - x) + (s.z - z) * (s.z - z)); if (d < md) md = d })
      var s = novW * Math.min(1, md / (2 * stopR)), lure = {}
      R.glimpsed.forEach(g => { if (want[g[2]] == null) return; var d = Math.sqrt((g[0] - x) * (g[0] - x) + (g[1] - z) * (g[1] - z)), v = Math.max(0, 1 - d / lureR); if (!(lure[g[2]] >= v)) lure[g[2]] = v })
      Object.keys(want).forEach(k => { if (lure[k]) s += want[k] * lure[k] })
      if (col.kind != 'ground' && col.kind != 'tree') s -= 2
      if (rzssInReserved(rules, x, z, 4)) s -= 5
      var dh = Math.sqrt((x - R.start[0]) * (x - R.start[0]) + (z - R.start[1]) * (z - R.start[1])); if (dh > roamR) s -= (dh - roamR) / 25
      s += jit * (rzssHash(seed, R.stops.length, h + 1) % 1000) / 1000
      s = rzssR(s)
      if (!best || s > best[0]) best = [s, x, z, h] }),
      () => { if (!best) { R.settle = { x: cur.x, z: cur.z, forced: true, why: 'nowhere left to walk' }; return [settle] }
        stop.next = [best[1], best[2]]; stop.heading = best[3] * 22.5; pos = [best[1], best[2]]; R.legs++; return look() }]
  }
  function settle() {   // the survey window moves onto the spot they chose
    K.settle = R.settle; K.S.x0 = R.settle.x - K.RR; K.S.z0 = R.settle.z - K.RR
    R.window = [K.S.x0, K.S.z0, K.S.x0 + K.S.n - 1, K.S.z0 + K.S.n - 1]
  }
  return look()
}
function rzssR(v) { return Math.floor(v * 1000 + 0.5) / 1000 }
// the square: near the spot they stopped (and, when they settled for what they found, near water, fields, wood, stone);
// when they settled because they were tired of walking, just the nearest open level patch
function rzssPlazaWeights(K) {   // 'home' here means the spot where they stopped
  var w = K.rules.scout || {}, SC = K.rules.scouting || {}
  if (K.settle && K.settle.forced) return { home: 1 }
  var o = {}; Object.keys(w).forEach(k => { o[k] = w[k] }); o.home = Math.max(Number(w.home || 0), rzssNum(SC.stay, 1.5)); return o
}
function rzssCentre(K) { return K.settle ? { x: K.settle.x, z: K.settle.z } : K.home }

// ---- 2. lots: room as a need
function rzssYardExt(pu, gt) {   // [north, east, south, west] extra rows the yard adds round the building box, in the turned frame
  var y = pu.yard, ext = [0, 0, 0, 0]; if (!y) return ext
  var bb = gt.bb, W = bb[2] - bb[0] + 1, D = bb[3] - bb[1] + 1, area = W * D, fr = Number(y.frac || 0.5), cap = rzssNum(y.max, 8)
  var k0 = RZS_DN.indexOf(gt.front), side = String(y.side || 'back')
  var along = k => (k % 2 == 0) ? W : D   // a yard on the north/south side runs along the width
  var depth = k => Math.max(1, Math.min(cap, Math.ceil(fr * area / along(k))))
  if (side == 'all') { var m = Math.max(1, Math.min(cap, Math.ceil((-(W + D) + Math.sqrt((W + D) * (W + D) + 4 * fr * area)) / 4))); return [m, m, m, m] }
  var k = side == 'front' ? k0 : side == 'side' ? (k0 + 1) % 4 : (k0 + 2) % 4
  ext[k] = depth(k); return ext
}
// trip cost to a target over the roads: a road step costs 2, a step off road 5 (walking it, and the road it would need), climbing 3 a block
// (half-blocks: /2 for blocks). Made once per target (Dial's buckets, in slices); after that only brought up to date: new road cells and new
// buildings of the target purpose are relaxed outward from (exact for cheaper roads; ground lots took since is not taken back out).
function rzssStepCost(K, k, kk) { var rise = Math.min(3, Math.abs(K.S.h[kk] - K.S.h[k])); return (K.net[kk] ? 2 : 5) + 3 * rise }
function rzssFieldT(K, target) {
  var S = K.S, n = S.n, NN = n * n, F = K.F || (K.F = {}), INF = RZS_INF
  var srcB = K.placed.filter(p => p.purpose == target && p.fr), isRes = !!K.res[target], f = F[target]
  if (target != 'plaza' && !isRes && !srcB.length) return []
  var pass = k => K.walk[k] || K.net[k]
  if (f && f.rn == K.roads.length && f.sn == srcB.length) return []
  if (f) {   // up to date: relax from what changed, a binary heap ordered (cost, cell)
    var seeds = [], seen = {}, rw = Math.floor(Number(K.st.width) / 2), a = f.a, rn0 = f.rn, sn0 = f.sn, newRoads = []
    for (let rid = rn0; rid < K.roads.length; rid++) newRoads.push(rid)
    f.rn = K.roads.length; f.sn = srcB.length; f.upd = (f.upd || 0) + 1
    var seedRoads = rzssNestedT(newRoads, rid => K.roads[rid].path, (q, rid) => {   // the new road cells, 4 path cells a call
      for (let i = Math.max(0, q[0] - rw); i <= Math.min(n - 1, q[0] + rw); i++) for (let j = Math.max(0, q[1] - rw); j <= Math.min(n - 1, q[1] + rw); j++) {
        var k = i * n + j; if (K.owner[k] != rid || seen[k]) continue; seen[k] = 1; var best = a[k]
        for (let e = 0; e < 4; e++) { var ii = i + RZS_DIRS[e][0], jj = j + RZS_DIRS[e][1]; if (ii < 0 || jj < 0 || ii >= n || jj >= n) continue
          var kk = ii * n + jj; if (a[kk] < INF && a[kk] + rzssStepCost(K, kk, k) < best) best = a[kk] + rzssStepCost(K, kk, k) }
        if (best < a[k]) { a[k] = best; seeds.push([best, k]) } } }, 4)
    var heap = []
    var lt = (p, q) => p[0] < q[0] || (p[0] == q[0] && p[1] < q[1])
    var push = it => { heap.push(it); var i = heap.length - 1; while (i > 0) { var p = (i - 1) >> 1; if (!lt(heap[i], heap[p])) break; var tt = heap[p]; heap[p] = heap[i]; heap[i] = tt; i = p } }
    var pop = () => { var top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; var i = 0; for (;;) { var l = 2 * i + 1, rr = l + 1, m = i
        if (l < heap.length && lt(heap[l], heap[m])) m = l; if (rr < heap.length && lt(heap[rr], heap[m])) m = rr; if (m == i) break; var tt = heap[m]; heap[m] = heap[i]; heap[i] = tt; i = m } } return top }
    return [seedRoads, () => { for (let q = sn0; q < srcB.length; q++) { var k = srcB[q].fr[0] * n + srcB[q].fr[1]; if (a[k] != 0) { a[k] = 0; seeds.push([0, k]) } } },
      () => [rzssEachT(seeds, push, 64)], rzsWhile(() => { for (let c2 = 0; c2 < RZSS_POPS; c2++) { if (!heap.length) return true
        var it = pop(), d = it[0], k = it[1]; if (a[k] != d) continue; var i = Math.floor(k / n), j = k % n
        for (let e = 0; e < 4; e++) { var ii = i + RZS_DIRS[e][0], jj = j + RZS_DIRS[e][1]; if (ii < 0 || jj < 0 || ii >= n || jj >= n) continue
          var kk = ii * n + jj; if (!pass(kk)) continue; var nd = d + rzssStepCost(K, k, kk); if (nd < a[kk]) { a[kk] = nd; push([nd, kk]) } } }
      return false })]
  }
  var a = new Array(NN), nb = 15, bk = [], cur = [0], left = [0], cap = 10 * n
  F[target] = { a: a, rn: K.roads.length, sn: srcB.length, upd: 0 }
  for (let q = 0; q < nb; q++) bk.push([])
  var seedT = []
  if (target == 'plaza') { var pr = K.pr; for (let i = K.pl[0] - pr; i <= K.pl[0] + pr; i++) for (let j = K.pl[1] - pr; j <= K.pl[1] + pr; j++) seedT.push(i * n + j) }
  else if (!isRes) srcB.forEach(p => seedT.push(p.fr[0] * n + p.fr[1]))
  var out = [rzsCellsT(NN, k => { a[k] = INF })]
  if (isRes) { var M = K.res[target], D1 = new Array(NN)
    out = out.concat(rzsDilateT(S, M, 1, D1), [rzsCellsT(NN, k => { if (D1[k] && pass(k)) { a[k] = 0; bk[0].push(k); left[0]++ } })]) }
  else out.push(() => { seedT.forEach(k => { if (k >= 0 && k < NN && a[k] != 0) { a[k] = 0; bk[0].push(k); left[0]++ } }) })
  out.push(rzsWhile(() => {
    for (let c2 = 0; c2 < RZSS_POPS; c2++) {
      if (left[0] <= 0 || cur[0] > cap) return true
      var B0 = bk[cur[0] % nb]; if (!B0.length) { cur[0]++; continue }
      var k = B0.pop(); left[0]--; if (a[k] != cur[0]) continue
      var i = Math.floor(k / n), j = k % n
      for (let e = 0; e < 4; e++) { var ii = i + RZS_DIRS[e][0], jj = j + RZS_DIRS[e][1]; if (ii < 0 || jj < 0 || ii >= n || jj >= n) continue
        var kk = ii * n + jj; if (!pass(kk)) continue
        var nd = cur[0] + rzssStepCost(K, k, kk)
        if (nd < a[kk]) { a[kk] = nd; bk[nd % nb].push(kk); left[0]++ } } }
    return false }))
  return out
}
// a generated house that finds no lot at its plan is made again at a smaller plan (settlement.json lot.fallback_plans, default rect
// then loft; zz_rz_settle_build.js extras.plan), and its lot looked for again: smaller houses rather than none
function rzssFallbackPlan(K, t) {
  if (!t.gen || typeof rzbGenStage != 'function' || typeof rzbPlanKind != 'function' || typeof rzbFootprintFor != 'function') return null
  var a = t.gen, pu = (rzbMods().purposes || {})[a.purpose]; if (!pu || !pu.plans) return null
  var chain = (K.lot.fallback_plans || ['rect', 'loft']).map(v => String(v)), cur = String(rzbPlanKind(a.purpose, a.extras, a.seed)), at = chain.indexOf(cur)
  var next = chain.filter((p, i) => i > at && p != cur)[0]; if (!next) return null
  var ex = rzbCopy(a.extras); ex.plan = next; var wd = rzbFootprintFor(a.purpose, ex)
  t.fellBack = (t.fellBack || [cur]).concat([next]); t.gen = Object.assign({}, a, { w: wd[0], d: wd[1], extras: ex })
  return [rzbGenStage(t), () => rzssLotT(K, t)]
}
function rzssLotT(K, t) {
  var S = K.S, n = S.n, rules = K.rules, lot = K.lot, pl = K.pl, verge = K.verge, maxstep = K.maxstep
  var pu = (rules.purposes || {})[t.purpose] || {}, g = t.g || rzsZoneGeometry(Number(t.size[0]), Number(t.size[1]))
  var gap0 = pu.gap != null ? Number(pu.gap) : Number(lot.gap), rg = Number(lot.gap)
  var pref = pu.pref || pu.ring || [0, 999], ringCost = rzssNum(lot.ring_cost, 3), horizon = rzssNum(lot.horizon, 40)
  var gapEvery = rzssNum(lot.gap_every, 20), gapMax = rzssNum(lot.gap_grow_max, 4), best = null
  var USES = Object.keys(pu.uses || {}).map(k => [String(k), Number(pu.uses[k])])
  var NEAR = Object.keys(pu.near || {}).map(k => [k, Number(pu.near[k]), k == 'plaza' || K.dist[k] ? null : K.placed.filter(p => p.purpose == k).map(p => p.c)])
  var FAR = []; Object.keys(pu.far || {}).forEach(k => K.placed.filter(p => p.purpose == k).forEach(p => FAR.push([Number(pu.far[k]), p.c])))
  var PL = K.PL || (K.PL = new Array(K.W1)), PK = K.PK || (K.PK = new Array(K.W1))
  var tasks = [() => K.resDT(rg), () => rzsDilateT(S, K.net, verge, K.C)].concat(
    [() => rzsPrefixT(S, k => (!S.land[k] || K.resD[rg][k] || K.C[k]) ? 1 : 0, PL)], [() => rzsPrefixT(S, k => K.taken[k] ? 1 : 0, PK)],
    [() => rzsBfsT(S, K.net, K.walk, K.ND)])
  USES.forEach(u => tasks.push(() => rzssFieldT(K, u[0])))
  var R = pref[1] + horizon
  var turnT = r => { var tt = []   // a stage per turn (a function per turn too: Rhino's for-let shares one r between closures)
    var gt = rzsTurned(g, r), bb = gt.bb, w = bb[2] - bb[0], d = bb[3] - bb[1], area = (w + 1) * (d + 1)
    var ext = rzssYardExt(pu, gt), eN = ext[0], eE = ext[1], eS = ext[2], eW = ext[3]
    if (w + 1 + eE + eW >= n || d + 1 + eN + eS >= n) return tt
    var k0 = RZS_DN.indexOf(gt.front), dx = RZS_DIRS[k0][0], dz = RZS_DIRS[k0][1], door = gt.door, ef = ext[k0]
    var e = [door[1] - bb[1], bb[2] - door[0], bb[3] - door[1], door[0] - bb[0]][k0]
    var fdi = -bb[0] + door[0] + dx * (e + ef + verge + 1), fdj = -bb[1] + door[1] + dz * (e + ef + verge + 1)
    var lo1 = Math.max(eW, Math.floor(pl[0] - R - w / 2) - 1), hi1 = Math.min(n - 1 - w - eE, Math.ceil(pl[0] + R - w / 2) + 1)
    var lo2 = Math.max(eN, Math.floor(pl[1] - R - d / 2) - 1), hi2 = Math.min(n - 1 - d - eS, Math.ceil(pl[1] + R - d / 2) + 1)
    // the shortlist: the best (score, place) seen so far, cut back to KEEP whenever it doubles; only what beats its worst gets in
    var buf = [], thr = null, KEEP = rzssNum(lot.shortlist, 200)
    var lt = (p, q) => p[0] < q[0] || (p[0] == q[0] && p[1] < q[1])
    var cmp = (p, q) => lt(p, q) ? -1 : lt(q, p) ? 1 : 0
    var push = it => { if (thr && !lt(it, thr)) return; buf.push(it); if (buf.length >= 2 * KEEP) { buf.sort(cmp); buf.length = KEEP; thr = buf[KEEP - 1] } }
    var sd = pref[1] > rzssNum(lot.fine_r, 40) ? 2 : 1   // big outlying lots are looked for every 2 blocks
    var ni = Math.max(0, Math.ceil((hi1 - lo1 + 1) / sd)), nj = Math.max(0, Math.ceil((hi2 - lo2 + 1) / sd)), nq = Math.ceil(nj / 16)
    var rows = [], ic = pl[0] - w / 2; for (let q = 0; q < ni; q++) rows.push(lo1 + q * sd)   // rows from the square outward: the shortlist tightens sooner
    rows.sort((p, q) => Math.abs(p - ic) - Math.abs(q - ic) || p - q)
    tt.push(rzsLoop(ni * nq, q => { var i1 = rows[Math.floor(q / nq)], j0 = lo2 + (q % nq) * 16 * sd
      for (let j1 = j0; j1 <= Math.min(hi2, j0 + 15 * sd); j1 += sd) {
        var cx = i1 + w / 2, cz = j1 + d / 2, rp = Math.sqrt((cx - pl[0]) * (cx - pl[0]) + (cz - pl[1]) * (cz - pl[1]))
        if (rp > R) continue
        var li1 = i1 - eW, lj1 = j1 - eN, li2 = i1 + w + eE, lj2 = j1 + d + eS
        if (rzsSum(S, PL, li1, lj1, li2, lj2)) continue
        var gg = gap0 + Math.min(gapMax, Math.floor(rp / gapEvery))   // the gap grows out from the square: a dense core, looser outskirts
        if (rzsSum(S, PK, Math.max(0, li1 - gg), Math.max(0, lj1 - gg), Math.min(n - 1, li2 + gg), Math.min(n - 1, lj2 + gg))) continue
        var fi = i1 + fdi, fj = j1 + fdj; if (fi < 0 || fj < 0 || fi >= n || fj >= n) continue
        var nd = K.ND[fi * n + fj]; if (nd >= RZS_INF) continue
        var ci = Math.min(n - 1, Math.max(0, Math.floor(cx + 0.5))), cj = Math.min(n - 1, Math.max(0, Math.floor(cz + 0.5))), s = 0
        // every term is >= 0, so a partial sum is a lower bound: what already loses to the shortlist or the best turn is dropped early
        if (rp < pref[0]) s += ringCost * (pref[0] - rp); else if (rp > pref[1]) s += ringCost * (rp - pref[1])
        s += Number(lot.spur_cost) * nd
        var lb = rzssR(s); if ((thr && lb > thr[0]) || (best && lb >= best[0])) continue
        for (let a = 0; a < USES.length; a++) { var FF = K.F[USES[a][0]]; if (!FF || !FF.a) continue
          var v = FF.a[fi * n + fj]; s += USES[a][1] * (v >= RZS_INF ? 500 : v / 2) }
        lb = rzssR(s); if ((thr && lb > thr[0]) || (best && lb >= best[0])) continue
        for (let a = 0; a < NEAR.length; a++) { var nk = NEAR[a][0], wt = NEAR[a][1]
          if (nk == 'plaza') s += wt * rp
          else if (K.dist[nk]) s += wt * K.dist[nk][ci * n + cj]
          else { var ps = NEAR[a][2]; if (ps.length) { var md = 1e18; for (let b = 0; b < ps.length; b++) { var dd = Math.sqrt((cx - ps[b][0]) * (cx - ps[b][0]) + (cz - ps[b][1]) * (cz - ps[b][1])); if (dd < md) md = dd } s += wt * md } } }
        for (let a = 0; a < FAR.length; a++) { var p = FAR[a][1], df = Math.sqrt((cx - p[0]) * (cx - p[0]) + (cz - p[1]) * (cz - p[1])); s += 30 * Math.max(0, FAR[a][0] - df) }
        var tb = rzsSum(S, K.PT, i1, j1, i1 + w, j1 + d), tl = rzsSum(S, K.PT, li1, lj1, li2, lj2)
        s += Number(lot.tree_cost) * (tb + 0.5 * (tl - tb))
        var mh = rzsSum(S, K.PH, i1, j1, i1 + w, j1 + d) / area, spread = Math.sqrt(Math.max(0, rzsSum(S, K.PH2, i1, j1, i1 + w, j1 + d) / area - mh * mh))
        s += Number(lot.earth_cost) * spread * area
        s = rzssR(s)
        if (best && s >= best[0]) continue
        push([s, i1 * n + j1, i1, j1, fi, fj]) } }))
    var at = [0]
    tt.push(() => { buf.sort(cmp) })
    tt.push(rzsWhile(() => {   // best first: the exact pad must hold
      for (let c2 = 0; c2 < 4; c2++) {
        if (at[0] >= buf.length) return true
        var it = buf[at[0]++]; if (best && it[0] >= best[0]) return true
        var i1 = it[2], j1 = it[3], hs = []
        for (let i = i1; i <= i1 + w; i++) for (let j = j1; j <= j1 + d; j++) hs.push(S.h[i * n + j])
        hs.sort((p, q) => p - q)   // a plain JS array made here, so sort is safe in Rhino
        var y = hs.length % 2 ? hs[(hs.length - 1) / 2] : Math.floor((hs[hs.length / 2 - 1] + hs[hs.length / 2]) / 2), mx = 0, ea = 0
        hs.forEach(v => { mx = Math.max(mx, Math.abs(v - y)); ea += Math.abs(v - y) })
        if (mx <= maxstep) { best = [it[0], i1 - bb[0], j1 - bb[1], r, [y, ea], gt, [it[4], it[5]], ext]; return true } }
      return false }))
    return tt }
  ;[0, 1, 2, 3].forEach(r => tasks.push(() => turnT(r)))
  tasks.push(() => {
    if (!best) { var fb = rzssFallbackPlan(K, t); if (fb) return fb
      K.problems.push(t.id + ' (' + t.purpose + '): no lot a road can reach' + (t.fellBack ? ' (plans tried: ' + t.fellBack.join(', ') + ')' : '')); return }
    var oi = best[1], oj = best[2], r = best[3], py = best[4][0], gt = best[5], bb = gt.bb, front = best[6], ext = best[7]
    var b1 = oi + bb[0], c1 = oj + bb[1], b2 = oi + bb[2], c2 = oj + bb[3], L1 = b1 - ext[3], M1 = c1 - ext[0], L2 = b2 + ext[1], M2 = c2 + ext[2]
    for (let i = L1; i <= L2; i++) for (let j = M1; j <= M2; j++) K.taken[i * n + j] = true
    K.walkCut(L1, M1, L2, M2)
    var k0 = RZS_DN.indexOf(gt.front), dx = RZS_DIRS[k0][0], dz = RZS_DIRS[k0][1], di = oi + gt.door[0], dj = oj + gt.door[1], walkP = [], a = di + dx, b = dj + dz
    while (!(a == front[0] && b == front[1]) && a >= 0 && b >= 0 && a < n && b < n) { if (!K.taken[a * n + b]) walkP.push([a + S.x0, b + S.z0, S.h[a * n + b]]); a += dx; b += dz }
    var X = oi + S.x0, Z = oj + S.z0, level = [], fell = 0
    for (let i = b1; i <= b2; i++) for (let j = c1; j <= c2; j++) { if (S.h[i * n + j] != py) level.push([i + S.x0, j + S.z0, S.h[i * n + j]]); if (S.tree[i * n + j]) fell++ }
    var yk = (pu.yard && pu.yard.kind) ? String(pu.yard.kind) : pu.yard ? 'yard' : null, yard = null
    if (yk) { var yb = [L1, M1, L2, M2]; if (ext[0]) yb = [b1, M1, b2, c1 - 1]; else if (ext[1]) yb = [b2 + 1, c1, L2, c2]; else if (ext[2]) yb = [b1, c2 + 1, b2, M2]; else if (ext[3]) yb = [L1, c1, b1 - 1, c2]
      yard = { kind: yk, box: [yb[0] + S.x0, yb[1] + S.z0, yb[2] + S.x0, yb[3] + S.z0], ring: !!(ext[0] && ext[1] && ext[2] && ext[3]) } }
    var B0 = { id: t.id, bp: t.bp, purpose: t.purpose, phase: t.phase, kitsune: t.kitsune, site: { x: X, y: py, z: Z }, rot: r, front: gt.front, door: [di + S.x0, py + 1, dj + S.z0],
               mid: { x: X + Math.floor((bb[0] + bb[2]) / 2), y: py + 1, z: Z + Math.floor((bb[1] + bb[3]) / 2) }, box: [b1 + S.x0, c1 + S.z0, b2 + S.x0, c2 + S.z0],
               lot: [L1 + S.x0, M1 + S.z0, L2 + S.x0, M2 + S.z0], yard: yard,
               pad: { y: py, earth: best[4][1], level: level }, fell: fell, path: walkP, road: null, score: Math.round(best[0] * 10) / 10,
               c: [oi + (bb[0] + bb[2]) / 2, oj + (bb[1] + bb[3]) / 2], fr: [front[0], front[1]], why: String(pu.why || '') + (t.fellBack ? ' (no lot fits the ' + t.fellBack[0] + ' plan: built as ' + t.fellBack[t.fellBack.length - 1] + ')' : '') }
    if (t.fellBack) B0.plan = t.fellBack[t.fellBack.length - 1]
    K.placed.push(B0)
    var fk = front[0] * n + front[1]
    if (K.net[fk]) { var root = K.rootOf(fk); if (root != null) K.roads[root].serves++; return }
    return [rzsRouteT(S, K.walk, front, K.net, Number(K.st.turn), Number(K.st.tree), p => {
        if (!p) { K.problems.push(t.id + ': spur failed'); return }
        var root = K.rootOf(p[p.length - 1][0] * n + p[p.length - 1][1])
        var rid = K.addRoad(p.reverse(), 'road_' + t.id, t.road_phase, root, t.id); B0.road = K.roads[rid].name
        if (root != null) K.roads[root].serves++ })]
  })
  return tasks
}

// ---- 3. the perimeter wall
// The line: the claimed lots and yards (not the far work sites) seen from the square in bins of angle; each bin's farthest claimed cell,
// widened by its neighbours and a margin, smoothed, gives an anchor; anchors are joined by least-resistance routes (climbing, felling,
// running along a road and turning all cost; water and claimed ground are out). Gates go where roads cross the line.
function rzssWallT(K) {
  var S = K.S, n = S.n, NN = n * n, rules = K.rules, WR = rules.wall || {}, pl = K.pl
  var outside = WR.outside || ['quarry', 'charcoal', 'mine'], maxR = rzssNum(WR.max_r, 90), margin = rzssNum(WR.margin, 4), nb = rzssNum(WR.bins, 40)
  var band = rzssNum(WR.band, 6), turn = rzssNum(WR.turn, 4)
  var W = K.wall = { line: [], gates: [], types: [], pieces: [], problems: [], length: 0 }
  var inc = K.placed.filter(b => outside.indexOf(b.purpose) < 0 && b.purpose != 'gate' && b.lot !== undefined || b.purpose == 'centre_fire' || (b.purpose == 'farm' && b.lot === undefined && outside.indexOf('farm') < 0))
  inc = inc.filter(b => { var bx = b.lot || b.box, cx = (bx[0] + bx[2]) / 2 - S.x0, cz = (bx[1] + bx[3]) / 2 - S.z0; return Math.sqrt((cx - pl[0]) * (cx - pl[0]) + (cz - pl[1]) * (cz - pl[1])) <= maxR })
  W.encloses = inc.map(b => b.id)
  var rad = rzsArr(nb, -1), CL = new Array(NN), anchors = [], loop = [], segs = []
  var binOf = (di, dj) => { var a = rzsAtan2(dj, di); return Math.min(nb - 1, Math.floor((a + RZS_PI) / (2 * RZS_PI) * nb)) }
  var claim = (i, j) => { var di = i - pl[0], dj = j - pl[1], b = binOf(di, dj), r = Math.sqrt(di * di + dj * dj); if (r > rad[b]) rad[b] = r }
  // what is claimed (a bin keeps its farthest cell, so the order does not matter), as boxes in window cells, a row a call
  var boxes = inc.map(b => { var bx = b.lot || b.box; return [bx[0] - S.x0, bx[1] - S.z0, bx[2] - S.x0, bx[3] - S.z0] })
  boxes.push([pl[0] - K.pr, pl[1] - K.pr, pl[0] + K.pr, pl[1] + K.pr])
  if (K.toriiRoad) K.placed.forEach(b => { if (b.purpose != 'gate') return   // the second laying keeps the torii that stands, inside
    boxes.push([b.box[0] - 1 - S.x0, b.box[1] - 1 - S.z0, b.box[2] + 1 - S.x0, b.box[3] + 1 - S.z0]) })
  K.roads.forEach(r => { if (!/^trunk/.test(r.name) || !r.path.length) return   // the far end of a trunk (the water's edge) comes inside too, when near
    var e = r.path[r.path.length - 1]; if (Math.sqrt((e[0] - pl[0]) * (e[0] - pl[0]) + (e[1] - pl[1]) * (e[1] - pl[1])) > maxR) return
    boxes.push([e[0] - 3, e[1] - 3, e[0] + 3, e[1] + 3]) })
  var tasks = [rzssBoxesT(boxes, claim), rzssEachT(K.extra || [], c => claim(c[0], c[1])), () => rzsDilateT(S, K.taken, 1, CL)].concat(rzssScratchT(K))
  tasks.push(() => {   // anchors
    var raw = rad.slice(), have = raw.filter(v => v >= 0).length; if (!have) { W.problems.push('nothing to wall in'); return }
    for (let b = 0; b < nb; b++) if (raw[b] < 0) { var lo = null, hi = null   // an empty bin takes the smaller of its nearest filled neighbours
      for (let s = 1; s < nb && (lo == null || hi == null); s++) { if (lo == null && rad[(b - s + nb) % nb] >= 0) lo = rad[(b - s + nb) % nb]; if (hi == null && rad[(b + s) % nb] >= 0) hi = rad[(b + s) % nb] }
      raw[b] = Math.min(lo, hi) }
    var wide = []; for (let b = 0; b < nb; b++) wide.push(Math.max(raw[(b - 1 + nb) % nb], raw[b], raw[(b + 1) % nb]) + margin)
    for (let b = 0; b < nb; b++) { var sm = (wide[(b - 1 + nb) % nb] + 2 * wide[b] + wide[(b + 1) % nb]) / 4, rr = Math.max(sm, raw[b] + margin)
      var a = (b + 0.5) / nb * 2 * RZS_PI - RZS_PI, ca = rzsCos(a), sa = rzsSin(a), got = null
      for (let s = 0; s <= 12 && !got; s++) { var cand = [rr + s, rr - s]   // the nearest cell on the ray that a wall can stand on, outward first
        for (let q = 0; q < 2 && !got; q++) { var i = Math.round(pl[0] + cand[q] * ca), j = Math.round(pl[1] + cand[q] * sa)
          if (cand[q] > raw[b] && i >= 0 && j >= 0 && i < n && j < n && S.land[i * n + j] && !CL[i * n + j]) got = [i, j] } }
      if (got && (!anchors.length || anchors[anchors.length - 1][0] != got[0] || anchors[anchors.length - 1][1] != got[1])) anchors.push(got) }
    if (anchors.length > 1 && anchors[0][0] == anchors[anchors.length - 1][0] && anchors[0][1] == anchors[anchors.length - 1][1]) anchors.pop()
    W.anchors = anchors.map(p => [p[0] + S.x0, p[1] + S.z0])
    return anchors.map((p, k) => () => { var q = anchors[(k + 1) % anchors.length]   // a wider band if the first finds no way; straight if none does
      return [rzssWallSegT(K, p, q, band, turn, CL, seg => { segs[k] = seg }),
        () => segs[k] ? [] : [rzssWallSegT(K, p, q, band * 3, turn, CL, seg => { segs[k] = seg })],
        () => segs[k] ? [] : [rzssWallSegT(K, p, q, 2 * K.S.n, turn, CL, seg => { segs[k] = seg })],
        () => { if (!segs[k]) { segs[k] = rzssLine(p, q); W.problems.push('wall: anchor ' + k + ' joined straight, no way round') } }] })
  })
  tasks.push(() => {   // the loop: segments joined (each without its end, which starts the next), doubled-back stretches cut out.
    // Where the last segment runs back over the first one's start, the cut would eat the whole loop: so the join is tried from three
    // starting anchors and the longest loop that closes (its last cell next to its first) is kept.
    var A = anchors.length, best = null
    var finish = lp => { if (lp.length > 2 && lp[lp.length - 1] == lp[0]) lp.pop()
      var f = lp[0], l = lp[lp.length - 1], closes = lp.length > 3 && Math.abs(Math.floor(f / n) - Math.floor(l / n)) + Math.abs(f % n - l % n) == 1
      if (!best || (closes && !best[1]) || (closes == best[1] && lp.length > best[0].length)) best = [lp, closes] }
    var join = o => { var lp = [], idx = {}, kk = 0, q = 0   // one starting anchor: 64 segment cells a call
      return rzsWhile(() => { for (let c2 = 0; c2 < 64; c2++) {
          if (kk >= A) { finish(lp); return true }
          var sg = segs[(kk + o) % A]; if (q >= sg.length - 1) { kk++; q = 0; continue }
          var c = sg[q][0] * n + sg[q][1]; q++
          if (idx[c] != null) { var cut = idx[c]; for (let z = cut + 1; z < lp.length; z++) delete idx[lp[z]]; lp.length = cut + 1; continue }
          idx[c] = lp.length; lp.push(c) }
        return false }) }
    return [0, Math.floor(A / 3), Math.floor(2 * A / 3)].map(o => join(o)).concat([() => {
      best[0].forEach(c => loop.push(c))
      W.length = loop.length
      return [() => rzssWallCheckT(K, loop, inc), () => rzssWallBuild(K, loop)] }])
  })
  return tasks
}
function rzssLine(a, b) {   // 4-connected straight cells from a to b (x steps first on a diagonal)
  var out = [[a[0], a[1]]], i = a[0], j = a[1], di = b[0] - a[0], dj = b[1] - a[1], N = Math.max(Math.abs(di), Math.abs(dj))
  for (let s = 1; s <= N; s++) { var ti = a[0] + Math.round(di * s / N), tj = a[1] + Math.round(dj * s / N)
    if (ti != i) { i = ti; out.push([i, j]) } if (tj != j) { j = tj; out.push([i, j]) } }
  return out
}
function rzssScratchT(K) {   // K.WS: the wall search's dist / prev / stamp over n*n*5 states, made once, in pages of 1024 grown by push
  if (K.WS) return []   // (pages: no one call copies a big array as it grows; push keeps them dense in Rhino too)
  var N = K.S.n * K.S.n * 5, NP = Math.ceil(N / 1024), d = [], p = [], st = []
  return [rzsLoop(NP, q => { var a = [], b = [], c = []; for (let k = 0; k < 1024; k++) { a.push(0); b.push(-1); c.push(0) } d.push(a); p.push(b); st.push(c) }),
    () => { K.WS = { d: d, p: p, st: st, id: 0 } }]
}
function rzssWallSegT(K, a, b, band, turn, CL, done) {   // Dijkstra over (cell, heading) in a band round the straight line a-b
  var S = K.S, n = S.n, WR = K.rules.wall || {}, roadCost = rzssNum(WR.road_cost, 4), treeCost = rzssNum(WR.tree_cost, 1)
  var vx = b[0] - a[0], vz = b[1] - a[1], L2 = vx * vx + vz * vz
  var ok = (i, j) => { if (i < 0 || j < 0 || i >= n || j >= n) return false; var k = i * n + j
    if (!(i == b[0] && j == b[1]) && (CL[k] || (K.block && K.block[k]) || !(S.land[k] || K.net[k] || (K.aq && K.aq[k])))) return false
    var t = L2 ? Math.max(0, Math.min(1, ((i - a[0]) * vx + (j - a[1]) * vz) / L2)) : 0, px = a[0] + t * vx - i, pz = a[1] + t * vz - j
    return px * px + pz * pz <= band * band }
  // dist and prev live in K.WS (arrays over every (cell, heading), stamped per search): a plain object here would grow to tens of
  // thousands of keys and rehash inside one call (tens of ms in node, a second or more in Rhino)
  var heap = [], ws = K.WS, id = ++ws.id, pops = 0
  var getD = s2 => ws.st[s2 >> 10][s2 & 1023] === id ? ws.d[s2 >> 10][s2 & 1023] : null, getP = s2 => ws.p[s2 >> 10][s2 & 1023]
  var setD = (s2, v, pv) => { var pg = s2 >> 10, o = s2 & 1023; ws.st[pg][o] = id; ws.d[pg][o] = v; ws.p[pg][o] = pv }
  var lt = (p, q) => p[0] < q[0] || (p[0] == q[0] && (p[1] < q[1] || (p[1] == q[1] && (p[2] < q[2] || (p[2] == q[2] && p[3] < q[3])))))
  var push = e => { heap.push(e); var i = heap.length - 1; while (i > 0) { var p = (i - 1) >> 1; if (!lt(heap[i], heap[p])) break; var t = heap[p]; heap[p] = heap[i]; heap[i] = t; i = p } }
  var pop = () => { var top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; var i = 0; for (;;) { var l = 2 * i + 1, r = l + 1, m = i
      if (l < heap.length && lt(heap[l], heap[m])) m = l; if (r < heap.length && lt(heap[r], heap[m])) m = r; if (m == i) break; var t = heap[m]; heap[m] = heap[i]; heap[i] = t; i = m } } return top }
  var key = (i, j, hd) => (i * n + j) * 5 + hd + 1
  setD(key(a[0], a[1], -1), 0, -1); push([0, a[0], a[1], -1])
  return rzsWhile(() => {
    for (let q = 0; q < RZSS_WPOPS; q++) {
      if (!heap.length || pops++ > 200000) { done(null); return true }
      var e = pop(), d = e[0], i = e[1], j = e[2], hd = e[3]
      var dk = getD(key(i, j, hd)); if ((dk == null ? 1e18 : dk) < d) continue
      if (i == b[0] && j == b[1]) { var path = [[i, j]], s = key(i, j, hd); while (getP(s) >= 0) { s = getP(s); var c = Math.floor(s / 5); path.push([Math.floor(c / n), c % n]) } done(path.reverse()); return true }
      for (let k = 0; k < 4; k++) { var ii = i + RZS_DIRS[k][0], jj = j + RZS_DIRS[k][1]; if (!ok(ii, jj)) continue
        var kk = ii * n + jj, rise = Math.abs(S.h[kk] - S.h[i * n + j])
        var nd = d + 1 + 2 * rise + 30 * rise * rise + (hd != -1 && hd != k ? turn : 0) + (S.tree[kk] ? treeCost : 0) + (K.net[kk] || (K.aq && K.aq[kk]) ? roadCost : 0), k2 = key(ii, jj, k)
        var d2 = getD(k2); if (d2 == null || nd < d2) { setD(k2, nd, key(i, j, hd)); push([nd, ii, jj, k]) } } }
    return false })
}
function rzssWallCheckT(K, loop, inc) {   // every enclosed lot must be cut off from the edge of the window by the line
  var S = K.S, n = S.n, NN = n * n, on = {}, out = [], q = [], h = 0, W = K.wall
  return [rzssEachT(loop, c => { on[c] = 1 }, 256), rzsLoop(Math.ceil(NN / 1024), b => { for (let k = 0; k < 1024 && b * 1024 + k < NN; k++) out.push(false) }),
    () => { for (let i = 0; i < n; i++) [i * n, i * n + n - 1, i, (n - 1) * n + i].forEach(k => { if (!on[k] && !out[k]) { out[k] = true; q.push(k) } }) },
    rzsWhile(() => { for (let c = 0; c < RZSS_FLOOD && h < q.length; c++) { var k = q[h++], i = Math.floor(k / n), j = k % n
      for (let e = 0; e < 4; e++) { var a = i + RZS_DIRS[e][0], b = j + RZS_DIRS[e][1]; if (a < 0 || b < 0 || a >= n || b >= n) continue
        var kk = a * n + b; if (!out[kk] && !on[kk]) { out[kk] = true; q.push(kk) } } }
      return h >= q.length }),
    () => { var leak = []
      inc.forEach(b => { var bx = b.lot || b.box, cx = Math.floor((bx[0] + bx[2]) / 2) - S.x0, cz = Math.floor((bx[1] + bx[3]) / 2) - S.z0
        if (cx >= 0 && cz >= 0 && cx < n && cz < n && out[cx * n + cz]) leak.push(b.id) })
      if (out[K.pl[0] * n + K.pl[1]]) leak.push('the square')
      W.out = out; W.closed = !leak.length; if (leak.length) W.problems.push('wall: not closed round ' + leak.join(', ')) }]
}
// the cells each wall type lays along the line, and the pieces a builder takes one at a time. In steps: the line, the gates, then per
// type the frame plan, the cells (8 line cells a call), the frame and reach checks, the pieces.
function rzssWallBuild(K, loop) {
  var S = K.S, n = S.n, W = K.wall, WR = K.rules.wall || {}, L = loop.length, X = k => [Math.floor(k / n) + S.x0, k % n + S.z0]
  if (!L) return
  var G = { L: L, X: X, loop: loop }
  G.dirAt = q => { var a = loop[(q - 1 + L) % L], b = loop[(q + 1) % L]; return [rzsSgn(Math.floor(b / n) - Math.floor(a / n)), rzsSgn(b % n - a % n)] }
  G.bend = q => { var a = loop[(q - 1 + L) % L], b = loop[(q + 1) % L], c = loop[q]   // the line turns here
    return (Math.floor(b / n) - Math.floor(c / n)) != (Math.floor(c / n) - Math.floor(a / n)) || (b % n - c % n) != (c % n - a % n) }
  W.line = new Array(L)
  return [rzssEachT(loop, (k, q) => { W.line[q] = X(k).concat([S.h[k]]) }, 64), () => {
    // gates: each run of line cells on a road or over the aqueduct (a water gate: an opening the channel runs through)
    var open = k => K.net[k] || (K.aq && K.aq[k])
    var runs = [], q0 = 0; while (q0 < L && open(loop[q0])) q0++   // start off road so a run is never split by the wrap
    if (q0 < L) for (let s = 1; s <= L; s++) { var q = (q0 + s) % L
      if (open(loop[q])) { var prevIn = open(loop[(q - 1 + L) % L]); if (!prevIn) runs.push([q]); else runs[runs.length - 1].push(q) } }
    // a road that meets the line aslant or at a corner opens only one cell of it: a gate is at least 2 wide, so the line gives way beside it
    var inRun = {}; runs.forEach(rn => rn.forEach(q => { inRun[q] = 1 }))
    runs.forEach(rn => { var guard = 0
      while (rn.length < 2 && guard++ < 2) { var a = (rn[rn.length - 1] + 1) % L, b = (rn[0] - 1 + L) % L
        if (!inRun[a] && !inRun[(a + 1) % L]) { rn.push(a); inRun[a] = 1 } else if (!inRun[b] && !inRun[(b - 1 + L) % L]) { rn.unshift(b); inRun[b] = 1 } } })
    return [() => rzssGatesT(K, G, runs, q0)] }]
}
function rzssGatesT(K, G, runs, q0) {
    var S = K.S, W = K.wall, WR = K.rules.wall || {}, L = G.L, loop = G.loop, X = G.X
    var main = -1, mainKey = null
    runs.forEach((rn, gi) => { var cnt = {}, wet = 0; rn.forEach(q => { var o = K.owner[loop[q]]; if (K.net[loop[q]] && o >= 0) cnt[o] = (cnt[o] || 0) + 1; if (K.aq && K.aq[loop[q]]) wet++ })
      var rid = -1; Object.keys(cnt).forEach(o => { if (rid < 0 || cnt[o] > cnt[rid] || (cnt[o] == cnt[rid] && Number(o) < rid)) rid = Number(o) })
      var rd = rid >= 0 ? K.roads[rid] : null, root = rd ? K.roads[rd.root] : null, mid = loop[rn[Math.floor(rn.length / 2)]]
      var gate = { at: X(mid).concat([S.h[mid]]), cells: rn.map(q => X(loop[q])), width: rn.length, road: rd ? rd.name : null, trunk: root ? root.name : null, to: rd ? rd.to : null, main: false, q: rn, rid: rid }
      if (wet) gate.water = wet
      if (K.wayAt) { var ld = 0, tr = null; rn.forEach(q => { var wa = K.wayAt[loop[q]]; if (wa) { ld = Math.max(ld, wa[1]); if (!tr) tr = wa[0] } }); gate.load = ld; gate.tier = tr }
      if (rn.length > Number(K.st.width) + 3 && !wet) W.problems.push('wall: runs ' + rn.length + ' blocks along ' + gate.road + ' at ' + gate.at)
      if (rd && !(wet && !cnt[rid])) {
        var key = K.toriiRoad ? [gate.road == K.toriiRoad ? 2 : gate.trunk == K.toriiRoad ? 1 : 0, rd === root ? 1 : 0, rn.length] : [root && /^trunk/.test(root.name) ? root.serves : -1, rd === root ? 1 : 0, rn.length]
        gate.mainKey = key
        if (!mainKey || key[0] > mainKey[0] || (key[0] == mainKey[0] && (key[1] > mainKey[1] || (key[1] == mainKey[1] && key[2] > mainKey[2])))) { mainKey = key; main = gi } }
      W.gates.push(gate) })
    if (main >= 0) W.gates[main].main = true
    var gateQ = {}, cheek = {}; W.gates.forEach((g, gi) => { g.q.forEach(q => { gateQ[q] = gi }); cheek[(g.q[0] - 1 + L) % L] = gi; cheek[(g.q[g.q.length - 1] + 1) % L] = gi })
    Object.assign(G, { q0: q0, gateQ: gateQ, cheek: cheek, span: rzssNum(WR.post_every, 5), chunk: rzssNum(WR.piece, 16) })
    var types = WR.types || [{ type: 'palisade', phase: 3 }, { type: 'earth_bank', phase: 4 }, { type: 'basalt', phase: 5 }]
    return types.map(ty => () => rzssWallTypeT(K, G, ty)).concat([() => { W.gates.forEach(g => { delete g.q; delete g.rid }) }])
}
function rzssWallTypeT(K, G, ty) {
  var S = K.S, n = S.n, W = K.wall, L = G.L, loop = G.loop, X = G.X, q0 = G.q0, gateQ = G.gateQ, cheek = G.cheek, span = G.span, chunk = G.chunk
  var T = String(ty.type), ph = Number(ty.phase), cells = [], at = {}, cnt = { lone: 0, logs: 0, posts: 0, beams: 0, nobeam: 0, unheld: 0, bad_frames: 0 }
  var put = (q, x, y, z, c) => { var k = x + ',' + y + ',' + z; if (at[k]) return; at[k] = 1; c.x = x; c.y = y; c.z = z; c.q = q; cells.push(c) }
  var cell = (role, blocks, what, extra) => Object.assign({ role: role, blocks: blocks, what: what, items: null, facing: null, half: null, axis: null, against: null, optional: false, makes: null }, extra || {})
  var LOG = ['tfc:wood/stripped_log/mangrove', '~^tfc:wood/(stripped_)?(log|wood)/'], DIRT = ['~^tfc:(dirt|grass|rooted_dirt)/']
  var POST = ['~^tfc:wood/vertical_support/'], BEAM = ['~^tfc:wood/horizontal_support/'], BR = ['tfc:rock/bricks/basalt', '~^tfc:rock/bricks/[a-z_]+$']
  // the frame line (earth bank): posts at bends and gate cheeks and at most `span` apart; between two posts the beam runs straight
  // and level at the highest ground of the span + 3, the posts stand up to it, and the earth fills up to the beam
  var post = {}, spanY = {}, postTop = {}, logCol = {}, onLine = {}, ps = []
  var out = [rzssEachT(loop, k => { onLine[k] = 1 }, 256)]
  if (T == 'earth_bank') out.push(() => {
      var last = -1
      for (let s = 0; s < L; s++) { var q = (q0 + s) % L; if (gateQ[q] != null) { last = -1; continue }
        if (cheek[q] != null || G.bend(q) || last < 0 || s - last >= span) { post[q] = 1; last = s } } },
    () => { for (let s = 0; s < L; s++) { var q = (q0 + s) % L; if (gateQ[q] == null && gateQ[(q + 1) % L] != null) post[q] = 1 } },   // a run ends on a post
    () => { for (let s = 0; s < L; s++) if (post[(q0 + s) % L]) ps.push(s)
      return [rzssEachT(ps, (s1, a) => { var s2 = a + 1 < ps.length ? ps[a + 1] : ps[0] + L, gap = false, Y = -1e9
        if (s2 - s1 < 2) return
        for (let s = s1; s <= s2; s++) { var q = (q0 + s) % L; if (gateQ[q] != null) gap = true; Y = Math.max(Y, S.h[loop[q]] + 3) }
        if (gap) return
        for (let s = s1 + 1; s < s2; s++) spanY[(q0 + s) % L] = Y
        ;[(q0 + s1) % L, (q0 + s2) % L].forEach(q => { postTop[q] = Math.max(postTop[q] || -1e9, Y) }) }, 8)]
    }, () => {
      Object.keys(post).forEach(qs => { if (postTop[qs] == null) postTop[qs] = S.h[loop[Number(qs)]] + 3 })
      // Milk's rule: frames only, never a lone post. A post with no beam on either side (between two bends, or a bend by a gate) is
      // no frame: there the bank gives way to a column of logs on end (her palisade), which needs no support and holds no earth.
      Object.keys(post).forEach(qs => { var q = Number(qs); if (spanY[(q - 1 + L) % L] == null && spanY[(q + 1) % L] == null) { delete post[q]; logCol[q] = 1 } })
    })
  var lay = q => {
    var k = loop[q], p = X(k), y = S.h[k], dv = G.dirAt(q), side = [-dv[1], dv[0]], g = gateQ[q]
    if (g != null) {   // the opening: the road goes through; leaves only on side gates and only as an optional extra
      if (!W.gates[g].main && !W.gates[g].water && T != 'earth_bank') put(q, p[0], y + 1, p[1], cell('furniture', [T == 'basalt' ? 'mcw_tfc_aio:fences/mangrove_fences/mangrove_highley_gate' : 'farmersdelight:rope_fence_gate'], 'wall gate', { optional: true }))
      return }
    if (T == 'palisade') {   // her birch palisade: logs on end 3 high, the gate posts 4 high with a rope fence lintel
      var hgt = cheek[q] != null ? 4 : 3
      for (let dy = 1; dy <= hgt; dy++) put(q, p[0], y + dy, p[1], cell(cheek[q] != null ? 'post' : 'wall', LOG, 'palisade', { axis: 'y' }))
    } else if (T == 'basalt') {   // her basalt wall topped with a mangrove stockade; brick footing; brick pillars at the gates
      put(q, p[0], y, p[1], cell('wall_base', BR, 'wall footing'))
      if (cheek[q] != null) { for (let dy = 1; dy <= 3; dy++) put(q, p[0], y + dy, p[1], cell('post', BR, 'gate pillar')) }
      else { put(q, p[0], y + 1, p[1], cell('wall', ['tfc:rock/bricks/basalt_wall', '~^tfc:rock/bricks/[a-z_]+_wall$'], 'basalt wall'))
        put(q, p[0], y + 2, p[1], cell('wall', ['mcw_tfc_aio:fences/mangrove_fences/mangrove_stockade_fence', '~stockade_fence$'], 'stockade')) }
    } else if (T == 'earth_bank') {   // her earthen wall: a bank 3 wide, held by a frame along its middle (posts, beams on top)
      var Y = post[q] ? postTop[q] : spanY[q], kd = 1
      for (let e2 = 0; e2 < 4; e2++) if (RZS_DIRS[e2][0] == dv[0] && RZS_DIRS[e2][1] == dv[1]) kd = e2
      if (logCol[q]) { cnt.logs++; for (let yy = y + 1; yy <= y + 3; yy++) put(q, p[0], yy, p[1], cell('wall', LOG, 'bank log column (no frame fits here)', { axis: 'y' })) }
      else if (post[q]) { cnt.posts++; for (let yy = y + 1; yy <= Y; yy++) put(q, p[0], yy, p[1], cell('post', POST, 'bank frame post', { against: 'down', items: ['~^tfc:wood/support/'] })) }
      else if (Y == null) { cnt.nobeam++; Y = y + 3 }
      else { for (let yy = y + 1; yy < Y; yy++) put(q, p[0], yy, p[1], cell('wall', DIRT, 'earth bank', { items: ['~^tfc:dirt/'] }))
        cnt.beams++; put(q, p[0], Y, p[1], cell('beam', BEAM, 'bank frame beam', { against: RZS_DN[kd], items: ['~^tfc:wood/support/'] })) }
      if (logCol[q]) return
      for (let sd = -1; sd <= 1; sd += 2) { var si = Math.floor(k / n) + sd * side[0], sj = k % n + sd * side[1]
        if (si < 0 || sj < 0 || si >= n || sj >= n) continue; var sk = si * n + sj
        if (K.net[sk] || K.taken[sk] || !S.land[sk] || onLine[sk] || (K.block && K.block[sk]) || (K.aq && K.aq[sk])) continue
        var sy = S.h[sk]; for (let yy = sy + 1; yy < Math.max(Y, sy + 3); yy++) put(q, si + S.x0, yy, sj + S.z0, cell('wall', DIRT, 'earth bank side', { items: ['~^tfc:dirt/'] })) }
    }
  }
  out.push(rzsLoop(Math.ceil(L / 8), c8 => { for (let q = c8 * 8; q < Math.min(L, c8 * 8 + 8); q++) lay(q) }))
  if (T == 'palisade') out.push(() => { W.gates.forEach(g => { if (g.main || g.water) return   // the lintel over a side gate: rope fence between the 4-high posts
    var hy = 0; [(g.q[0] - 1 + L) % L, (g.q[g.q.length - 1] + 1) % L].forEach(q => { hy = Math.max(hy, S.h[loop[q]]) })
    g.q.forEach(q => { var p = X(loop[q]); put(q, p[0], hy + 4, p[1], cell('wall', ['farmersdelight:rope_fence'], 'gate lintel', { optional: true })) }) }) })
  if (T == 'earth_bank') {
    var hasPost = (q, Y) => { var p2 = X(loop[q]); return post[q] && at[p2[0] + ',' + Y + ',' + p2[1]] && at[p2[0] + ',' + (S.h[loop[q]] + 1) + ',' + p2[1]] }
    var sup = [], byCol = {}, drop = {}
    var hW = (x, z) => { var i = x - S.x0, j = z - S.z0; return (i < 0 || j < 0 || i >= n || j >= n) ? -1e9 : S.h[i * n + j] }
    out.push(() => { Object.keys(post).forEach(qs => { var q = Number(qs)   // a lone post: no beam on either side of it along the line
        if (spanY[(q - 1 + L) % L] == null && spanY[(q + 1) % L] == null) cnt.lone++ })
      return [rzssEachT(Object.keys(spanY), qs => { var q = Number(qs), Y = spanY[q], a = q, b = q, ln = 1   // walk the beam to its two ends
        while (spanY[(a - 1 + L) % L] == Y && !post[(a - 1 + L) % L] && ln < L) { a = (a - 1 + L) % L; ln++ }
        while (spanY[(b + 1) % L] == Y && !post[(b + 1) % L] && ln < L) { b = (b + 1) % L; ln++ }
        if (!hasPost((a - 1 + L) % L, Y) || !hasPost((b + 1) % L, Y) || ln > span - 1) cnt.bad_frames++ }, 16)] },
      () => { if (cnt.lone || cnt.bad_frames) W.problems.push('wall: earth bank frames broken (' + cnt.lone + ' lone posts, ' + cnt.bad_frames + ' beam cells without a post at both ends)')
        // TFC: every bank block must be within a support's reach (post: 1 sideways, 3 up/down; beam: 4 sideways, 2 up/down), checked block by block
        return [rzssEachT(cells, c => { if (c.role == 'post' || c.role == 'beam') sup.push(c) }, 256)] },
      () => [rzssEachT(sup, s => { var r = s.role == 'post' ? 1 : 4; for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) { var kk = (s.x + a) + ',' + (s.z + b); (byCol[kk] = byCol[kk] || []).push(s) } }, 2)],
      // earth no support reaches stays only where it cannot slide: every side at the level below it is ground or bank. Else it is left out.
      () => [rzssEachT(cells, c => { if (c.role != 'wall' || !/^earth bank/.test(c.what)) return
        var ok = (byCol[c.x + ',' + c.z] || []).some(s => { var up = s.role == 'post' ? 3 : 2, dyy = c.y - s.y; return dyy >= -up && dyy <= up })
        if (ok) return
        var safe = hW(c.x, c.z) >= c.y - 1 && RZS_DIRS.every(d => hW(c.x + d[0], c.z + d[1]) >= c.y - 1 || at[(c.x + d[0]) + ',' + (c.y - 1) + ',' + (c.z + d[1])])
        if (safe) { cnt.unheld++; c.what = 'earth bank: rests on the ground, boxed in below, out of the frame reach' } else drop[c.x + ',' + c.y + ',' + c.z] = 1 }, 24)],
      () => { var kept = []; cnt.dropped = Object.keys(drop).length
        return [rzssEachT(cells, c => { if (!drop[c.x + ',' + c.y + ',' + c.z]) kept.push(c) }, 256), () => { cells = kept }] })
  }
  // pieces: the line in stretches of `chunk` cells, gates kept whole
  var byQ = {}, tyOut = null
  out.push(() => [rzssEachT(cells, c => { (byQ[c.q] = byQ[c.q] || []).push(c) }, 128)], () => {
    var groups = [], curG = null
    for (let s = 0; s < L; s++) { var q = (q0 + s) % L
      if (!curG || (curG.length >= chunk && gateQ[q] == null)) { curG = []; groups.push(curG) }
      curG.push(q) }
    tyOut = { type: T, phase: ph, cells: cells.length, frames: T == 'earth_bank' ? cnt : undefined, pieces: [] }
    return [rzssEachT(groups, (gq, gi) => { var cs = []; gq.forEach(q => { (byQ[q] || []).forEach(c => cs.push(c)) }); if (!cs.length) return
      var x1 = 1e9, z1 = 1e9, x2 = -1e9, z2 = -1e9, gy = 1e9
      gq.forEach(q => { var p = X(loop[q]); x1 = Math.min(x1, p[0]); z1 = Math.min(z1, p[1]); x2 = Math.max(x2, p[0]); z2 = Math.max(z2, p[1]); gy = Math.min(gy, S.h[loop[q]]) })
      cs.forEach(c => { x1 = Math.min(x1, c.x); z1 = Math.min(z1, c.z); x2 = Math.max(x2, c.x); z2 = Math.max(z2, c.z) })
      var id = 'wall_' + T + '_' + (gi < 10 ? '0' : '') + gi, mq = loop[gq[Math.floor(gq.length / 2)]], mp = X(mq)
      var rel = cs.map(c => { var o = {}; Object.keys(c).forEach(kk => { if (['x', 'y', 'z', 'q'].indexOf(kk) < 0) o[kk] = c[kk] }); o.dx = c.x - x1; o.dy = c.y - gy; o.dz = c.z - z1; return o })
      var pc = { id: id, bp: 'settle_' + id, purpose: 'wall', wall_type: T, phase: ph, site: { x: x1, y: gy, z: z1 }, box: [x1, z1, x2, z2],
                 mid: { x: mp[0], y: S.h[mq] + 1, z: mp[1] }, line: gq.length, cells: rel }
      tyOut.pieces.push(id); W.pieces.push(pc) }, 1)] },
    () => { W.types.push(tyOut) })
  return out
}
// the torii: on the road of the main gate, just inside the wall, facing out along the road
function rzssToriiT(K, t) {   // the main gate's road first; if no room there, the next gate by the same order becomes the main gate
  var S = K.S, n = S.n, W = K.wall || {}, g = t.g
  var lineAt = {}, done = false
  var cands = (W.gates || []).filter(x => x.mainKey).sort((a, b) => { for (let i = 0; i < 3; i++) if (a.mainKey[i] != b.mainKey[i]) return b.mainKey[i] - a.mainKey[i]; return 0 })
  if (!cands.length) { K.problems.push('torii: no road crosses the wall; placed by the old rule'); return rzsGateOld(K, t) }
  var tryGate = mg => {
    var rd = K.roads.filter(r => r.name == mg.road)[0]; if (!rd) return false
    var p = rd.path, gi = mg.at[0] - S.x0, gj = mg.at[1] - S.z0, kc = -1, bd = 1e9
    for (let k = 0; k < p.length; k++) { var d = Math.abs(p[k][0] - gi) + Math.abs(p[k][1] - gj); if (d < bd) { bd = d; kc = k } }
    var inward = (k => { var a = p[Math.max(0, k - 3)], b = p[Math.min(p.length - 1, k + 3)]   // which way along the path is the square
      var da = Math.abs(a[0] - K.pl[0]) + Math.abs(a[1] - K.pl[1]), db = Math.abs(b[0] - K.pl[0]) + Math.abs(b[1] - K.pl[1]); return da < db ? -1 : 1 })(kc)
    for (let s = 3; s <= 16; s++) { var k = kc + inward * s; if (k < 2 || k >= p.length - 2) break
      // the road must run along an axis here (an 8-way road may wander by a block over five)
      var ex = p[k + 2][0] - p[k - 2][0], ez = p[k + 2][1] - p[k - 2][1], di = 0, dj = 0
      if (Math.abs(ex) >= 3 && Math.abs(ez) <= 1) di = rzsSgn(ex); else if (Math.abs(ez) >= 3 && Math.abs(ex) <= 1) dj = rzsSgn(ez); else continue
      if (W.out && W.out[p[k][0] * n + p[k][1]]) break   // walked out of the wall: not this road
      var kd = 0; for (let e = 0; e < 4; e++) if (RZS_DIRS[e][0] == di && RZS_DIRS[e][1] == dj) kd = e
      for (let r = 0; r < 4; r++) { var gt = rzsTurned(g, r); if (!gt.front || RZS_DN.indexOf(gt.front) % 2 != kd % 2) continue
        var bb = gt.bb, mx = Math.floor((bb[0] + bb[2]) / 2), mz = Math.floor((bb[1] + bb[3]) / 2), oi = p[k][0] - mx, oj = p[k][1] - mz, ok = true
        gt.base.forEach(q => { var a = oi + q[0], b = oj + q[1]; if (!ok) return; if (a < 0 || b < 0 || a >= n || b >= n || !S.land[a * n + b] || K.taken[a * n + b] || lineAt[a * n + b] || (K.aq && K.aq[a * n + b])) ok = false })
        if (!ok) continue
        var X = oi + S.x0, Z = oj + S.z0, y = S.h[p[k][0] * n + p[k][1]]
        gt.base.forEach(q => { K.taken[(oi + q[0]) * n + oj + q[1]] = true })
        K.placed.push({ id: t.id, bp: t.bp, purpose: 'gate', phase: t.phase, kitsune: null, site: { x: X, y: y, z: Z }, rot: r, front: gt.front, door: null,
          mid: { x: X + mx, y: y + 1, z: Z + mz }, box: [X + bb[0], Z + bb[1], X + bb[2], Z + bb[3]], pad: { y: y, earth: 0, level: [] }, fell: 0, path: [], road: rd.name,
          score: 0, c: [oi + mx, oj + mz], why: String((K.rules.purposes.gate || {}).why || '') + ' (the main gate, on the road to ' + mg.to + ')' })
        mg.torii = t.id; return true } }
    return false }
  return [rzssEachT(W.line || [], p => { lineAt[(p[0] - S.x0) * n + (p[1] - S.z0)] = 1 }, 128)]   // then a gate a step, in key order
    .concat(cands.map(cg => () => { if (!done && tryGate(cg)) { done = true; W.gates.forEach(x => { x.main = x === cg }) } }),
      [() => { if (!done) K.problems.push('torii: no room just inside any gate') }])
}
function rzsGateOld(K, t) { if (typeof K.gateOld == 'function') return K.gateOld(t) }

// ---- after the roads pass (zz_rz_settle_roads.js): the wall is laid again on the final roads, so every gate is where a laid road
// crosses the line, with the road's tier and traffic; road furniture (posts, lanterns, markers, rope) is kept off the line, and the
// aqueduct (zz_rz_settle_farm.js) goes through the wall only at a water gate. A road the line crosses twice (out and back in) is
// taken inside and the line laid once more. Then the wall pieces join the plan's buildings. Without the roads module the first wall
// stands as it is (still checked against the aqueduct).
// a nested list as one task: fn(e, x, oi, ii) for every inner element e of every outer x, ch elements a call
function rzssNestedT(outer, inner, fn, ch) {
  ch = ch || 64; var oi = 0, ii = 0, cur = null
  return rzsWhile(() => { for (let c = 0; c < ch; c++) {
      if (oi >= outer.length) return true
      if (cur == null) cur = inner(outer[oi], oi) || []
      if (ii >= cur.length) { oi++; ii = 0; cur = null; continue }
      fn(cur[ii], outer[oi], oi, ii); ii++ }
    return false })
}
function rzssAqMaskT(K, J, done) {   // every column the aqueduct's blueprints touch: channel, falls, hump bridges, footings -> done(mask or null)
  var A = J.farm && J.farm.aqueduct; if (!A) { done(null); return [] }
  var S = K.S, n = S.n, M = { aq: null, hump: null, chan: null, cells: 0 }
  return rzssArrT(n * n, false, a => { M.aq = a }).concat(rzssArrT(n * n, false, a => { M.hump = a }), rzssArrT(n * n, false, a => { M.chan = a }), [
    rzssNestedT(A.segments || [], sg => sg.cells, q => { var i = Number(q.x) - S.x0, j = Number(q.z) - S.z0; if (i < 0 || j < 0 || i >= n || j >= n) return
      var k = i * n + j; if (!M.aq[k]) M.cells++; M.aq[k] = true; if (/hump/.test(String(q.what || ''))) M.hump[k] = true; if (q.role == 'aqueduct' || /aqueduct/.test(String((q.blocks || [])[0] || ''))) M.chan[k] = true }),
    () => { done(M) }])
}
// one laying of the wall: the line, then, if a road is crossed twice (out and back in), its stretch outside comes in and the line is
// laid once more. The aqueduct (when the farm module planned one) is crossed only at a water gate.
function rzssWallPassT(K, J) {
  var redo = () => {
    var W = K.wall, S = K.S, n = S.n, by = {}, extra = []; if (!W || !W.out || (K.redone || 0) >= 2) return
    W.gates.forEach(g => { if (g.road && !g.water) by[g.road] = (by[g.road] || 0) + 1; if (g.water) by[' aqueduct'] = (by[' aqueduct'] || 0) + 1 })
    var twice = Object.keys(by).filter(r => by[r] > 1); if (!twice.length) return
    var reach = rzssNum((K.rules.wall || {}).max_r, 90) + rzssNum((K.rules.wall || {}).retake_r, 20), wet = twice.indexOf(' aqueduct') >= 0
    return [rzsLoop(n, i => { for (let j = 0; j < n; j++) { var k = i * n + j; if (!W.out[k]) continue   // a row a call
        var hit = (wet && K.aq && K.aq[k]) || (K.net[k] && K.owner[k] >= 0 && twice.indexOf(K.roads[K.owner[k]].name) >= 0)
        if (hit && Math.sqrt((i - K.pl[0]) * (i - K.pl[0]) + (j - K.pl[1]) * (j - K.pl[1])) <= reach) extra.push([i, j]) } }),
      () => { K.redone = (K.redone || 0) + 1; if (!extra.length) return
        K.extra = (K.extra || []).concat(extra); K.twice = (K.twice || []).concat(twice)
        return [() => rzssWallT(K), redo] }]
  }
  var pre = J && J.farm && !K.aq ? rzssAqMaskT(K, J, M => { if (M) K.aq = M.aq }) : []
  return pre.concat([() => rzssWallT(K), redo])
}
function rzssWallFinalT(K, J) {
  var P = J.P, S = K.S, n = S.n, NN = n * n, first = K.wall, AQ = null, Kf = null, W = null, ck = null, out = null
  var tor = K.placed.filter(b => b.purpose == 'gate')[0]
  var tasks = rzssAqMaskT(K, J, M => { AQ = M })
  var net = null, owner = null, block = null, wayAt = {}, byName = {}, load = {}, nets = 0, blocks = 0
  tasks.push(() => { Kf = Object.assign({}, K, { aq: AQ ? AQ.aq : null, toriiRoad: tor ? tor.road : null, redone: 0, extra: null, twice: null })
    if (!(J.W && J.W.segments)) return
    var FURN = /^(post|lantern|marker|rope)$/, SKIP = /^(light|step)$/
    K.roads.forEach((r, i) => { byName[r.name] = i })
    return rzssArrT(NN, false, a => { net = a }).concat(rzssArrT(NN, -1, a => { owner = a }), rzssArrT(NN, false, a => { block = a }), [
      rzssEachT(J.W.load || [], e => { load[(e[0] - S.x0) * n + (e[1] - S.z0)] = Number(e[2]) }, 128),
      () => { for (let i = K.pl[0] - K.pr; i <= K.pl[0] + K.pr; i++) for (let j = K.pl[1] - K.pr; j <= K.pl[1] + K.pr; j++) if (i >= 0 && j >= 0 && i < n && j < n) net[i * n + j] = true },
      rzssNestedT(J.W.segments, sg => sg.cells, (e, sg) => { var rid = sg.road != null && byName[String(sg.road)] != null ? byName[String(sg.road)] : -1
        var i = Number(e[0]) - S.x0, j = Number(e[2]) - S.z0, kind = String(e[3]); if (i < 0 || j < 0 || i >= n || j >= n) return
        var k = i * n + j
        if (FURN.test(kind)) { if (!block[k]) blocks++; block[k] = true }
        else if (!SKIP.test(kind)) { if (!net[k]) nets++; net[k] = true; if (owner[k] < 0) owner[k] = rid; if (!wayAt[k]) wayAt[k] = [String(sg.tier), load[k] || 0] } }),
      () => { Object.assign(Kf, { net: net, owner: owner, block: block, wayAt: wayAt }) }])
  })
  tasks.push(() => { if (Kf.net !== K.net) return rzssWallPassT(Kf, J); Kf.wall = first })
  var line = {}, gc = {}
  tasks.push(() => {
    W = K.wall = Kf.wall; if (!W) return
    if (W !== first) W.first = { length: first.length, gates: first.gates.map(g => g.road + ' w' + g.width + (g.main ? ' main' : '')) }
    if (Kf.twice) W.retaken = { roads: Kf.twice, cells: Kf.extra.length }
    if (K.twice) W.retaken_first = { roads: K.twice, cells: K.extra.length }
    W.gates.forEach(g => { var sw = null; if (J.W && g.road) J.W.segments.forEach(sg => { if (sg.road == g.road && sw == null) sw = Number(sg.width) })
      g.road_width = sw; if (sw != null && g.width > sw + 3) W.problems.push('wall: gate on ' + g.road + ' is ' + g.width + ' wide for a road ' + sw + ' wide (crosses aslant)')
      if (g.width < 2 && !g.water) W.problems.push('wall: gate on ' + g.road + ' is only ' + g.width + ' wide') })
    out = W.out
    return [rzssEachT(W.line, p => { line[(p[0] - S.x0) * n + (p[1] - S.z0)] = 1 }, 128), () => { W.gates.forEach(g => g.cells.forEach(c => { gc[(c[0] - S.x0) * n + (c[1] - S.z0)] = 1 })) }]
  })
  var stray = 0, furn = 0, dry = 0
  tasks.push(() => { if (W) return [rzssEachT(Object.keys(line), k => { if (Kf.net[k] && !gc[k]) stray++; if (Kf.block && Kf.block[k]) furn++; if (AQ && AQ.aq[k] && !gc[k]) dry++ }, 128)] })
  tasks.push(() => { if (!W) return
    ck = W.check = { road_cells: nets || null, furniture: blocks || null, stray: stray, furniture_on_line: furn, aqueduct_through_wall: dry, busiest: null, torii: null, fields: [], aqueduct: null, bridges: null }
    if (stray) W.problems.push('wall: ' + stray + ' road cells on the line outside a gate')
    if (furn) W.problems.push('wall: ' + furn + ' road posts or lanterns on the line')
    if (dry) W.problems.push('wall: the aqueduct crosses the line at ' + dry + ' cells without an opening')
    var mg = W.gates.filter(g => g.main)[0]
    var busy = W.gates.filter(g => g.load != null).sort((a, b) => b.load - a.load)[0]; if (busy) ck.busiest = busy.road + ' (load ' + busy.load + ', ' + busy.tier + ')'
    if (tor) { var ti = tor.c[0], tj = tor.c[1], inside = out ? !out[ti * n + tj] : null
      ck.torii = { road: tor.road, inside: inside, on_main: !!(mg && (mg.road == tor.road || mg.trunk == tor.road)) }
      if (mg) mg.torii = tor.id
      if (inside === false) W.problems.push('torii stands outside the wall')
      if (!ck.torii.on_main) W.problems.push('torii is on ' + tor.road + ', the main gate on ' + (mg ? mg.road : 'none')) }
    // a field outside the wall needs a gate on its road (or on the trunk that road hangs off)
    K.placed.filter(b => b.purpose == 'farm').forEach(b => { var i = Number(b.mid.x) - S.x0, j = Number(b.mid.z) - S.z0, ins = out && i >= 0 && j >= 0 && i < n && j < n ? !out[i * n + j] : null
      var rd = K.roads.filter(r => r.name == b.road)[0], root = rd ? K.roads[rd.root] : null, g = null
      if (ins === false) { W.gates.forEach(gg => { if (!g && (gg.road == b.road || (root && (gg.trunk == root.name || gg.road == root.name)))) g = gg })
        if (!g) W.problems.push('wall: ' + b.id + ' lies outside with no gate on its road ' + b.road) }
      ck.fields.push({ id: b.id, inside: ins, road: b.road || null, gate: g ? g.road + ' @' + g.at : null }) })
    if (!AQ) return
    var inLot = [0], wg = W.gates.filter(g => g.water), boxes = []
    K.placed.forEach(b => { if (b.purpose == 'aqueduct' || b.purpose == 'farm' || b.purpose == 'gate' || b.purpose == 'centre_fire') return
      boxes.push([b.box[0] - S.x0, b.box[1] - S.z0, b.box[2] - S.x0, b.box[3] - S.z0]) })
    var out2 = [rzssBoxesT(boxes, (i, j) => { if (i >= 0 && j >= 0 && i < n && j < n && AQ.chan[i * n + j]) inLot[0]++ }), () => {
      ck.aqueduct = { cells: AQ.cells, water_gates: wg.map(g => g.at.join(',') + ' w' + g.width), in_buildings: inLot[0] }
      if (inLot[0]) W.problems.push('aqueduct: ' + inLot[0] + ' channel cells inside a building box') }]
    if (J.W && J.W.segments) {   // the roads layer: nothing laid on a hump bridge or the channel; where a road meets the channel, a bridge
      var cut = 0, off = 0, offAt = {}, keeps = []
      out2.push(rzssNestedT(J.W.segments, sg => sg.cells, (e, sg, si, ci) => { if (ci == 0) keeps[si] = []
          var i = Number(e[0]) - S.x0, j = Number(e[2]) - S.z0, k = i * n + j
          if (i >= 0 && j >= 0 && i < n && j < n && AQ.aq[k]) { cut++; return } keeps[si].push(e)
          if (/^(light|step|post|lantern|marker|rope)$/.test(String(e[3]))) return
          for (let d = 0; d < 4; d++) { var a = i + RZS_DIRS[d][0], b = j + RZS_DIRS[d][1]; if (a < 0 || b < 0 || a >= n || b >= n) continue
            var kk = a * n + b; if (AQ.chan[kk] && !AQ.hump[kk] && !offAt[kk]) { offAt[kk] = 1; off++ } } }),
        () => { J.W.segments.forEach((sg, si) => { if (keeps[si] && keeps[si].length != sg.cells.length) sg.cells = keeps[si] })
          if (P.ways) P.ways.segments.forEach((ps, ix) => { if (J.W.segments[ix]) ps.cells = J.W.segments[ix].cells.length })
          ck.bridges = { road_cells_removed: cut, channel_beside_road_no_bridge: off }
          if (off) W.problems.push('aqueduct: ' + off + ' channel cells run beside a laid road with no bridge there (check by eye: alongside is fine, a crossing is not)') })
    }
    return out2
  })
  tasks.push(() => {
    var W = K.wall; if (!W) return
    delete W.out; (W.gates || []).forEach(g => { delete g.mainKey })
    // only the first wall type is built (settlement.json wall.build, default palisade): the hearth's col_build takes every planned
    // building in phase order, so the later types on the same line would be raised on top of it. Those stay plan data
    // (P.wall.upgrades) until a tear-down-and-replace rule exists.
    var WR = K.rules.wall || {}, build = (WR.build || ['palisade']).map(v => String(v)), up = []
    W.upgrades = { why: 'later wall types on the same line: plan data only, not buildings, until the hearth can tear the built wall down and replace it', types: [] }
    W.types.forEach(ty => { if (build.indexOf(ty.type) < 0) W.upgrades.types.push({ type: ty.type, phase: ty.phase, cells: ty.cells, frames: ty.frames, pieces: [] }) })
    W.pieces = (W.pieces || []).filter(pc => { if (build.indexOf(pc.wall_type) >= 0) return true
      W.upgrades.types.filter(u => u.type == pc.wall_type).forEach(u => u.pieces.push(pc)); return false })
    W.types.forEach(ty => { ty.built = build.indexOf(ty.type) >= 0 })
    return [rzssEachT(W.pieces || [], pc => P.buildings.push({ id: pc.id, bp: pc.bp, purpose: 'wall', wall_type: pc.wall_type, phase: pc.phase, kitsune: null, site: pc.site, rot: 0, front: null, door: null,
      mid: pc.mid, box: pc.box, pad: { y: pc.site.y, earth: 0, level: [] }, fell: 0, path: [], road: null, score: 0, why: 'the village wall (' + pc.wall_type + '), ' + pc.line + ' blocks of it' }), 16),
      () => { P.wall = W; P.problems = P.problems.concat(W.problems || []) }]
  })
  return tasks
}
var rzssBasePlanJob = rzsPlanJob   // loads after zz_rz_settle_roads.js and _farm.js (file-name order), so this stage runs after the roads pass
rzsPlanJob = function (server) {
  var J = rzssBasePlanJob(server)
  J.q.push(() => { J.phase = 'wall_final'; if (!J.P || !J.K) return; return rzssWallFinalT(J.K, J) })
  return J
}
// the roads pass sees the aqueduct as the cells it really takes (channel, falls, hump bridges), not as the boxes round its stretches:
// a box would cut every road that passes near the line, and the hump bridge cells must stay the bridge's. The cells go in as runs
// (1 wide, along x or along z, whichever makes fewer), each a pseudo-building the roads pass keeps off.
if (typeof rzwWaysT == 'function') {
  var rzssBaseWays = rzwWaysT
  rzwWaysT = function (J, rules) {
    var P = J.P; if (!(J.K && J.farm && J.farm.aqueduct)) return rzssBaseWays(J, rules)
    var K = J.K, S = K.S, n = S.n, M = null, alongZ = [], alongX = [], B = null
    var cut = (list, a, b1, b2, z) => list.push(z ? [a, b1, a, b2] : [b1, a, b2, a])
    return rzssAqMaskT(K, J, m => { M = m }).concat([
      rzsLoop(n, i => { var st = -1; for (let j = 0; j <= n; j++) { var on = j < n && M.aq[i * n + j]; if (on && st < 0) st = j; else if (!on && st >= 0) { cut(alongZ, i, st, j - 1, true); st = -1 } } }),
      rzsLoop(n, j => { var st = -1; for (let i = 0; i <= n; i++) { var on = i < n && M.aq[i * n + j]; if (on && st < 0) st = i; else if (!on && st >= 0) { cut(alongX, j, st, i - 1, false); st = -1 } } }),
      () => { B = P.buildings.filter(b => b.purpose != 'aqueduct') },
      () => [rzssEachT(alongZ.length <= alongX.length ? alongZ : alongX, r => { var x1 = r[0] + S.x0, z1 = r[1] + S.z0, x2 = r[2] + S.x0, z2 = r[3] + S.z0
          B.push({ id: 'aqueduct_cell', purpose: 'aqueduct_cell', phase: 99, box: [x1, z1, x2, z2], mid: { x: Math.floor((x1 + x2) / 2), y: 0, z: Math.floor((z1 + z2) / 2) }, door: null, road: null, front: null }) }, 32)],
      () => { var real = P.buildings; P.buildings = B; var t = rzssBaseWays(J, rules); P.buildings = real; return t }])
  }
}
