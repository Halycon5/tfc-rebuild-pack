// The yokai mind (Milk 2026-12-16): "The yokai should have the intelligence of the kitsune, and should be lead by an AI that
// constantly schemes against me and makes plans. Every shrine they make, makes another agent. ... all sonnet agents, then when
// they agree to plan something, they hand the plan off to a fable overlord to execute it."
//
// Bodies and camps already run on the Hearth AI (zz_rz_yokai.js): that is the kitsune's intelligence. This file is the seam
// between the faction and the council that thinks for it (parked/yokai-mind-src/yokai_mind.py, outside the game):
//   out: rz_teach/yokai_mind/situation.json  every 30 s - the faction as it stands, its shrines (one agent each), and what it
//        KNOWS: only what a body or a stone has seen with its own eyes (a player would not know where you are either).
//   in:  rz_teach/yokai_mind/orders.json     the overlord's orders, each run once. Orders are real work done by real bodies
//        with the faction's own stock and rules (costs, caps, hiding); nothing is conjured. An order that cannot run yet
//        waits up to a day, then is refused with the reason.
//   out: rz_teach/yokai_mind/results.json    what became of each order (the council reads it next time it meets).
// Own state: rz_teach/yokai_mind/memory.json (sightings, field shrine places, scouts, results).
// Orders: grow{camp} | expand{camp,x?,z?} | field_shrine{camp,x?,z?} | courier{camp,to,material,n?} | scout{camp,x,z} |
//         quiet{camp,minutes} | build{camp,blueprint,x?,z?}. Each may carry why (kept with the result).
// What they know (Milk 12/16: "aware of where I am, and the knowledge they ought to know"):
//   eyes    - bodies see 48 blocks, the stone and every field shrine 64: players and kitsune they see, with a trail
//   felt    - anyone standing on corrupted (kegare) ground is felt by the whole faction, wherever it is
//   haunts  - where each player sleeps (respawn point, else world spawn), only dimly: to the nearest 128 blocks. The
//             infection seeps in from the people living near the players, so it has always known roughly where they dwell
//             (rzyokai already sites camps on the far side of the nearest base); exact places they must see for themselves
//   known   - places they found and keep: the kitsune village, pure land their bodies stood at the edge of
//   terrain - the land they have walked: every 8x8 block cell within sight of a body, stone or field shrine is noted (ground
//             height, water / forest / open / rock / sand / snow, pure, corrupted) in rz_teach/yokai_mind/terrain.json. The
//             council's war map and terrain analysis (yokai_mind.py) are drawn from it, so they only know land they have seen.
// Structures: build{} puts a body on the kitsune's own col_build skill with a design from rz_teach/blueprints.json
// (the catalogue: every design that is not a placed copy), and keeps a body on it, try after try, until it is finished.
// Bridge: {op:'hearth', a:'yokai_mind', item:'status'}.

var YM_DIR = 'rz_teach/yokai_mind/'
var YM_SEE = 48, YM_STONE_SEE = 64, YM_VILLAGE_SEE = 96, YM_KEEP_SIGHT = 80, YM_ORDER_TTL = 24000, YM_HAUNT = 128, YM_BUILD_TRIES = 15

let ymS = null, ymSeq = 0, ymT = null, ymTDirty = false
var YM_CELL = 8

// ---- the land they have seen ----
function ymTerrain() { if (!ymT) { var d = JsonIO.read(YM_DIR + 'terrain.json'); ymT = d && d.cells ? rzpNorm(d) : { cell: YM_CELL, cells: {} } } return ymT }
function ymNoteLand(lv, at, r, day) {
  var T = ymTerrain().cells, i0 = Math.floor((at.x - r) / YM_CELL), i1 = Math.floor((at.x + r) / YM_CELL), j0 = Math.floor((at.z - r) / YM_CELL), j1 = Math.floor((at.z + r) / YM_CELL)
  for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
    var key = i + ',' + j, old = T[key]
    if (old && old[2] == day) continue
    var x = i * YM_CELL + 4, z = j * YM_CELL + 4
    if ((x - at.x) * (x - at.x) + (z - at.z) * (z - at.z) > r * r || !lv.hasChunk(x >> 4, z >> 4)) continue
    var gy = lv.getHeight($HHeightmap.MOTION_BLOCKING_NO_LEAVES, x, z), top = rzpBlockId(lv, x, gy - 1, z), canopy = lv.getHeight($HHeightmap.MOTION_BLOCKING, x, z) > gy + 2
    var kind = /water|fluid|lava/.test(top) ? 'w' : canopy ? 'f' : /snow|ice/.test(top) ? 'n' : /sand/.test(top) ? 's' : /rock|stone|gravel|cobble/.test(top) ? 'r' : 'g'
    try { if ($YD.pure(lv, x, gy, z)) kind += 'p' } catch (e) { }
    try { if ($YD.kegare(lv, x, gy - 1, z) > 0) kind += 'c' } catch (e) { }
    T[key] = [gy - 1, kind, day]; ymTDirty = true
  }
}

function ymGet() {
  if (!ymS) { var d = JsonIO.read(YM_DIR + 'memory.json'); ymS = d ? rzpNorm(d) : {} }
  ymS.sightings = ymS.sightings || []; ymS.fields = ymS.fields || []; ymS.scouts = ymS.scouts || []
  ymS.results = ymS.results || {}; ymS.done = ymS.done || []; ymS.waiting = ymS.waiting || {}
  ymS.haunts = ymS.haunts || {}; ymS.known = ymS.known || {}; ymS.builds = ymS.builds || []
  return ymS
}
function ymSave() { if (ymS) JsonIO.write(YM_DIR + 'memory.json', rzcPlain(ymS)) }
function ymDay(server) { return Math.floor(server.overworld().getDayTime() / YZ_DAY) }
function ymWhen(server) { var t = server.overworld().getDayTime(); return { day: Math.floor(t / YZ_DAY), hour: Math.floor(((t % YZ_DAY) / 1000 + 6) % 24) } }
function ymPos(e) { return { x: Math.floor(e.getX()), y: Math.floor(e.getY()), z: Math.floor(e.getZ()) } }
function ymD3(a, b) { return Math.sqrt(Math.pow(a.x - b.x, 2) + Math.pow(a.y - b.y, 2) + Math.pow(a.z - b.z, 2)) }

// ---- what they know: only what their own eyes saw ----
function ymSaw(server, who, kind, at, by, camp) {
  var m = ymGet(), w = ymWhen(server), now = server.tickCount
  var prev = m.sightings.filter(s => s.who == who && now - s.tick < 400)[0]
  if (kind == 'village') m.known['the kitsune village'] = { kind: 'village', at: at, day: w.day, by: by }
  if (prev) {
    prev.trail = prev.trail || []
    var lt = prev.trail[prev.trail.length - 1]
    if (!lt || Math.abs(lt[0] - at.x) + Math.abs(lt[2] - at.z) >= 8) { prev.trail.push([at.x, at.y, at.z]); if (prev.trail.length > 6) prev.trail.shift() }
    prev.at = at; prev.tick = now; prev.day = w.day; prev.hour = w.hour; prev.by = by; prev.camp = camp; return
  }
  m.sightings.push({ who: who, kind: kind, at: at, by: by, camp: camp, tick: now, day: w.day, hour: w.hour, trail: [[at.x, at.y, at.z]] })
  if (m.sightings.length > YM_KEEP_SIGHT) m.sightings.shift()
}

function ymLook(server) {
  var y = yzGet(), lv = server.overworld(), players = []
  server.getPlayerList().getPlayers().forEach(p => { var here = true; try { here = p.level() == lv } catch (e) { } if (here) players.push(p) })
  var col = null; try { col = rzcWith('colony', () => rzcGet()) } catch (e) { }
  var kits = []
  if (col && col.members) Object.keys(col.members).forEach(id => { var h = rzcEnt(server, id); if (h) kits.push({ name: col.members[id].name, at: ymPos(h) }) })
  Object.keys(y.camps).forEach(cid => {
    var k = y.camps[cid], c = yzOnBoard(cid, () => rzcGet()), eyes = [{ name: 'the stone', at: { x: k.x, y: k.y, z: k.z }, r: YM_STONE_SEE }]
    ymGet().fields.forEach(f => { if (f.camp == cid) eyes.push({ name: 'the field shrine at ' + [f.x, f.z], at: { x: f.x, y: f.y, z: f.z }, r: YM_STONE_SEE }) })
    Object.keys(c.members).forEach(id => {
      var h = rzcEnt(server, id); if (!h) return
      var at = ymPos(h); eyes.push({ name: c.members[id].name, at: at, r: YM_SEE })
      var cell = (at.x >> 6) + ',' + (at.z >> 6)
      try { if ($YD.pure(lv, at.x, at.y, at.z) && !ymGet().known['pure land ' + cell]) ymGet().known['pure land ' + cell] = { kind: 'pure_land', at: at, day: ymDay(server), by: c.members[id].name } } catch (e) { }
    })
    eyes.forEach(e => {
      ymNoteLand(lv, e.at, e.r, ymDay(server))
      players.forEach(p => { var at = ymPos(p); if (ymD3(at, e.at) < e.r) ymSaw(server, String(p.getName().getString()), 'player', at, e.name, cid) })
      kits.forEach(kt => { if (ymD3(kt.at, e.at) < e.r) ymSaw(server, kt.name, 'kitsune', kt.at, e.name, cid) })
      if (col && col.center && yzDist(col.center, e.at) < YM_VILLAGE_SEE) ymSaw(server, 'the kitsune village', 'village', { x: col.center.x, y: col.center.y || 0, z: col.center.z }, e.name, cid)
    })
  })
  // felt: whoever stands on corrupted ground, anywhere
  players.forEach(p => { var at = ymPos(p); try { if ($YD.kegare(lv, at.x, at.y - 1, at.z) > 0) ymSaw(server, String(p.getName().getString()), 'player', at, 'the corruption underfoot', null) } catch (e) { } })
  // haunts: where each player sleeps, to the nearest YM_HAUNT blocks
  if (server.tickCount % 1200 < 200) players.forEach(p => {
    var rp = null; try { rp = p.getRespawnPosition() } catch (e) { }
    if (!rp) try { rp = lv.getSharedSpawnPos() } catch (e) { }
    if (!rp) return
    var r = function (v) { return Math.round(v / YM_HAUNT) * YM_HAUNT }
    ymGet().haunts[String(p.getName().getString())] = { near: [r(rp.getX()), r(rp.getZ())], within: YM_HAUNT, day: ymDay(server) }
  })
}

// field shrines: zz_rz_yokai.js tells rzyokai where one stands but keeps no list; remember each as it is finished
var ymBaseFollowUps = yzFollowUps
yzFollowUps = function (server) {
  try {
    var y = yzGet(), m = ymGet(), lv = server.overworld()
    y.shrines.forEach(s => {
      var pl = rzpPlans[s.id], b = pl && pl.vars && pl.vars.built
      if (pl && pl.name == 'yk_field_shrine' && pl.state == 'done' && b && !/air$/.test(rzpBlockId(lv, b.x, b.y, b.z)) && !m.fields.some(f => f.x == b.x && f.y == b.y && f.z == b.z))
        m.fields.push({ camp: s.camp, x: b.x, y: b.y, z: b.z, day: ymDay(server) })
    })
  } catch (e) { console.warn('[yokai-mind] field shrine watch: ' + e) }
  return ymBaseFollowUps(server)
}

// the shrines that stand: each is one voice in the council (the camp's Tatari Stone, and every field shrine)
function ymShrines(server) {
  var y = yzGet(), m = ymGet(), lv = server.overworld(), out = []
  m.fields = m.fields.filter(f => {
    if (!y.camps[f.camp]) return false
    if (lv.hasChunk(f.x >> 4, f.z >> 4) && /air$/.test(rzpBlockId(lv, f.x, f.y, f.z))) return false   // broken
    return true
  })
  Object.keys(y.camps).forEach(cid => { var k = y.camps[cid]; out.push({ id: 'stone:' + cid, kind: 'tatari_stone', camp: cid, at: [k.x, k.y, k.z], founded: k.day }) })
  m.fields.forEach(f => out.push({ id: 'field:' + f.camp + ':' + f.x + ',' + f.y + ',' + f.z, kind: 'field_shrine', camp: f.camp, at: [f.x, f.y, f.z], founded: f.day }))
  return out
}

function ymSituation(server) {
  var y = yzGet(), m = ymGet(), lv = server.overworld(), w = ymWhen(server), now = server.tickCount
  var mats = {}; try { var anyCamp = Object.keys(y.camps)[0]; if (anyCamp) mats = yzOnBoard(anyCamp, () => rzcRoles(server)).materials || {} } catch (e) { }
  var out = {
    v: 1, written: Date.now(), tick: now, day: w.day, hour: w.hour, paused: !!y.paused, pendingArrival: y.pendingArrival || null,
    camps: {}, expeditions: y.expeditions.map(e => ({ from: e.from, to: [e.site.x, e.site.z] })), shrines: ymShrines(server),
    scouts: m.scouts.map(s => ({ camp: s.camp, who: s.name, to: [s.site.x, s.site.z], order: s.order })),
    sightings: m.sightings.map(s => ({ who: s.who, kind: s.kind, at: [s.at.x, s.at.y, s.at.z], trail: s.trail || [], seenBy: s.by, camp: s.camp, day: s.day, hour: s.hour, ago: s.tick <= now ? Math.round((now - s.tick) / 20) + 's' : 'before the world last slept' })),
    log: rzcTail(y.log, 25),
    haunts: m.haunts, known: m.known,
    builds: m.builds.map(b => ({ camp: b.camp, blueprint: b.bp, at: [b.site.x, b.site.z], tries: b.tries, order: b.order })),
    materials: Object.keys(mats),
    rules: { campCap: YZ_CAMP_CAP, popCap: YZ_POP_CAP, maxCamps: YZ_MAX_CAMPS, awakeBodies: YZ_AWAKE, keepAwayFromWatchers: YZ_FAR, quietWithin: YZ_QUIET,
      growCost: 'logs 4+3*pop, basalt 4+3*pop, sticks 2+pop (once a day at most)', expandCost: 'basalt 24, logs 16; camp of 4+; 150-800 blocks out',
      fieldShrine: 'camp of 3+; up to min(4, 1+pop/2) per camp; within 40 of the stone',
      build: 'a design from catalogue.json; within 48 of the stone, on ground level to 2 blocks; bodies gather what it needs; one build per camp at a time' },
    results: {}
  }
  Object.keys(y.camps).forEach(cid => {
    var k = y.camps[cid], c = yzOnBoard(cid, () => rzcGet())
    var fields = 0; try { fields = $YD.fields(lv, cid) } catch (e) { }
    out.camps[cid] = { at: [k.x, k.y, k.z], awake: !!k.awake, quiet: k.quietUntil > now, pop: Object.keys(c.members).length, fields: fields, stock: c.stock,
      built: Object.keys(c.places || {}).filter(p => /^ym_/.test(p)).map(p => p.replace(/^ym_/, '').replace(/_\d+$/, '')),
      members: Object.keys(c.members).map(id => { var mm = c.members[id]; return { name: mm.name, role: mm.role, doing: mm.doing, faction: mm.faction || null } }) }
  })
  var ids = Object.keys(m.results); ids.slice(Math.max(0, ids.length - 20)).forEach(i => out.results[i] = m.results[i])
  JsonIO.write(YM_DIR + 'situation.json', rzcPlain(out))
}

// ---- the design catalogue (the kitsune's own blueprints.json): every design, not the placed copies ----
let ymCat = null
function ymCatalogue() {
  if (ymCat) return ymCat
  ymCat = {}
  var all = rzpNorm(JsonIO.read('rz_teach/blueprints.json')) || {}
  Object.keys(all).forEach(id => {
    var b = all[id]
    if (/@/.test(id) || /_-?\d+(_-?\d+)?$/.test(id) || /test/.test(id) || !b || !b.cells || !b.cells.length) return   // a placed copy (name@place, name_12, name_-48_20) or a test
    var x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9
    b.cells.forEach(c => { x0 = Math.min(x0, c.dx); x1 = Math.max(x1, c.dx); z0 = Math.min(z0, c.dz); z1 = Math.max(z1, c.dz) })
    ymCat[id] = { label: b.label || String(b.why || id).split(/[.:(]/)[0].slice(0, 80), box: [x0, z0, x1, z1], cells: b.cells.length, needs: b.needs || null }
  })
  JsonIO.write(YM_DIR + 'catalogue.json', rzcPlain({ about: 'designs a camp can build (order build{camp, blueprint, x?, z?}); box = [dx0, dz0, dx1, dz1] from the origin', designs: ymCat }))
  return ymCat
}

function ymLevelEnough(lv, x0, z0, x1, z1) {   // ground within 2 blocks across the footprint, no water on top
  var hs = [], wet = false
  for (let x = x0; x <= x1; x += Math.max(1, Math.floor((x1 - x0) / 3))) for (let z = z0; z <= z1; z += Math.max(1, Math.floor((z1 - z0) / 3))) {
    var gy = lv.getHeight($HHeightmap.MOTION_BLOCKING_NO_LEAVES, x, z); hs.push(gy)
    if (/water/.test(rzpBlockId(lv, x, gy - 1, z))) wet = true
  }
  var lo = Math.min.apply(null, hs), hi = Math.max.apply(null, hs)
  return !wet && hi - lo <= 2 ? lo : null
}

// a site for a design near the stone: clear of the stone, the other builds and the field shrines; level enough
function ymBuildSite(lv, cid, d, want) {
  var k = yzGet().camps[cid], m = ymGet(), w = d.box[2] - d.box[0], dd = d.box[3] - d.box[1]
  var taken = m.builds.filter(b => b.camp == cid).map(b => b.box).concat(m.fields.filter(f => f.camp == cid).map(f => [f.x - 1, f.z - 1, f.x + 1, f.z + 1]))
  taken.push([k.x - 3, k.z - 3, k.x + 3, k.z + 3])
  var tries = want ? [want] : []
  if (!want) for (let r = 10; r <= 36; r += 6) for (let a = 0; a < 8; a++) tries.push({ x: Math.round(k.x + r * $HMth.cos(a * 0.785 + r)), z: Math.round(k.z + r * $HMth.sin(a * 0.785 + r)) })
  for (let i = 0; i < tries.length; i++) {
    var mx = tries[i].x, mz = tries[i].z, ox = mx - Math.floor(w / 2) - d.box[0], oz = mz - Math.floor(dd / 2) - d.box[1]
    var box = [ox + d.box[0] - 1, oz + d.box[1] - 1, ox + d.box[2] + 1, oz + d.box[3] + 1]
    if (taken.some(t => !(box[2] < t[0] || box[0] > t[2] || box[3] < t[1] || box[1] > t[3]))) continue
    if (yzDist({ x: mx, z: mz }, k) > 48) continue
    if (!lv.hasChunk(ox >> 4, oz >> 4)) continue
    var gy = ymLevelEnough(lv, box[0], box[1], box[2], box[3]); if (gy == null) continue
    return { site: { x: ox, y: gy - 1, z: oz }, mid: { x: mx, y: gy, z: mz }, box: box }
  }
  return null
}

function ymStartBuild(server, b) {   // put a free body on the build; -> true if one took it
  var w = yzPickWorker(server, b.camp); if (!w) return false
  yzAssign(server, b.camp, w, 'col_build', { bp: b.bp, site: b.site, mid: b.mid, done: b.done, cobble: 0, pit: null, forest: null }, 'building ' + b.label, 'build')
  b.worker = w; b.tries++; b.since = server.tickCount
  return true
}

// builds: done when the camp's board has the place col_build marks at the end; otherwise a body goes back to it
function ymBuilds(server) {
  var y = yzGet(), m = ymGet()
  m.builds = m.builds.filter(b => {
    if (!y.camps[b.camp]) { if (b.order) m.results[b.order] = { op: 'build', ok: false, msg: 'the camp fell', day: ymDay(server) }; return false }
    var c = yzOnBoard(b.camp, () => rzcGet())
    if (c.places && c.places[b.done]) { if (b.worker) yzFactionDone(server, b.camp, b.worker); if (b.order) m.results[b.order] = { op: 'build', ok: true, msg: b.label + ' stands at ' + [b.site.x, b.site.z] + ' (' + b.tries + ' tries)', day: ymDay(server) }; yzNote(server, b.camp + ': ' + b.label + ' is finished'); return false }
    var pl = b.worker && rzpPlans[b.worker]
    if (pl && pl.name == 'col_build' && pl.state == 'running') return true
    if (b.worker) { yzFactionDone(server, b.camp, b.worker); b.last = pl ? String(pl.state) + (pl.vars && pl.vars._last ? ': ' + pl.vars._last : '') : 'lost'; b.worker = null }
    if (b.tries >= YM_BUILD_TRIES) { if (b.order) m.results[b.order] = { op: 'build', ok: false, msg: 'gave up on ' + b.label + ' after ' + b.tries + ' tries (' + (b.last || '') + ')', day: ymDay(server) }; return false }
    if (y.camps[b.camp].awake && !(y.camps[b.camp].quietUntil > server.tickCount)) ymStartBuild(server, b)
    if (b.order) m.results[b.order] = { op: 'build', ok: null, msg: 'building ' + b.label + ', try ' + b.tries + (b.last ? ' (last: ' + b.last + ')' : ''), day: ymDay(server) }
    return true
  })
}

// ---- orders ----
function ymCamp(o) { var y = yzGet(), cid = String(o.camp || ''); if (!y.camps[cid]) throw 'there is no camp ' + cid; return cid }

var YM_ORDERS = {
  grow: (server, o) => {
    var cid = ymCamp(o), k = yzGet().camps[cid]
    if (yzPop(cid) >= YZ_CAMP_CAP) return { ok: false, msg: 'camp ' + cid + ' is full (' + YZ_CAMP_CAP + ')' }
    if (yzTotal() >= YZ_POP_CAP) return { ok: false, msg: 'the faction is at its cap (' + YZ_POP_CAP + ' bodies)' }
    k.lastGrow = -1e9
    return { ok: true, msg: 'the stone of ' + cid + ' will call a body as soon as it is awake and the stock pays' }
  },
  expand: (server, o) => {
    var y = yzGet(), cid = ymCamp(o), k = y.camps[cid], now = server.tickCount
    if (yzPop(cid) < 4) return { ok: false, msg: 'camp ' + cid + ' has fewer than 4 bodies' }
    if (Object.keys(y.camps).length + y.expeditions.length >= YZ_MAX_CAMPS) return { ok: false, msg: 'already ' + YZ_MAX_CAMPS + ' camps or expeditions' }
    if (y.expeditions.some(e => e.from == cid)) return { ok: false, msg: 'an expedition from ' + cid + ' is already out' }
    if (!k.awake) return { wait: 'camp ' + cid + ' is asleep' }
    var site = null
    if (o.x != null && o.z != null) {
      site = { x: Math.round(Number(o.x)), z: Math.round(Number(o.z)) }
      var d = yzDist(site, k)
      if (d < 150 || d > 800) return { ok: false, msg: 'the site is ' + Math.round(d) + ' blocks from the stone (150-800)' }
      if (!yzFarFromAll(server, site, YZ_FAR)) return { ok: false, msg: 'the site is within ' + YZ_FAR + ' of a player or the kitsune village: it would be seen' }
      if (Object.keys(y.camps).some(c2 => yzDist(y.camps[c2], site) < 160)) return { ok: false, msg: 'the site is within 160 of another camp' }
    } else site = yzPickSite(server, k, 250, 450)
    if (!site) return { wait: 'no hidden site found yet' }
    if (!yzPay(server, cid, { basalt: 24, logs: 16 })) return { wait: 'not enough stock (basalt 24, logs 16)' }
    var f = yzPickWorker(server, cid), sk = {}, fl = null
    if (f) { sk[f] = 1; fl = yzPickWorker(server, cid, sk) }
    var h = f && rzcEnt(server, f)
    if (!h) return { wait: 'no body free to carry the stone' }
    rzhAdd(h, new $HItemStack($HReg.ITEMS.getValue(new $HRL('rzyokai:tatari_stone')), 1))
    yzAssign(server, cid, f, 'yk_found', { site: { x: site.x, y: k.y, z: site.z } }, 'carrying a new stone to ' + [site.x, site.z], 'found')
    if (fl) yzAssign(server, cid, fl, 'yk_follow', { site: { x: site.x, y: k.y, z: site.z } }, 'following the stone to ' + [site.x, site.z], 'follow')
    y.expeditions.push({ from: cid, site: site, founder: f, follower: fl || null, started: now })
    k.lastExpand = now
    yzNote(server, cid + ': on the council\'s word, ' + f + ' sets out with a stone for ' + [site.x, site.z])
    return { ok: true, msg: 'a founder' + (fl ? ' and a follower' : '') + ' set out for ' + [site.x, site.z] }
  },
  field_shrine: (server, o) => {
    var y = yzGet(), cid = ymCamp(o), k = y.camps[cid], pop = yzPop(cid), lv = server.overworld()
    var fields = 0; try { fields = $YD.fields(lv, cid) } catch (e) { }
    if (pop < 3) return { ok: false, msg: 'camp ' + cid + ' has fewer than 3 bodies' }
    if (fields >= Math.min(4, 1 + Math.floor(pop / 2))) return { ok: false, msg: 'camp ' + cid + ' has as many field shrines as its bodies can keep (' + fields + ')' }
    if (y.shrines.some(s => s.camp == cid)) return { wait: 'a field shrine is already being raised' }
    if (!k.awake) return { wait: 'camp ' + cid + ' is asleep' }
    var at
    if (o.x != null && o.z != null) {
      at = { x: Math.round(Number(o.x)), y: k.y, z: Math.round(Number(o.z)) }
      if (yzDist(at, k) > 40) return { ok: false, msg: 'a field shrine must stand within 40 of the stone' }
    } else { var an = Math.random() * 6.2832, di = 14 + Math.random() * 10; at = { x: Math.round(k.x + di * $HMth.cos(an)), y: k.y, z: Math.round(k.z + di * $HMth.sin(an)) } }
    var w = yzPickWorker(server, cid)
    if (!w) return { wait: 'no body free' }
    yzAssign(server, cid, w, 'yk_field_shrine', { at: at }, 'raising a field shrine', 'shrine')
    y.shrines.push({ camp: cid, id: w, started: server.tickCount }); k.lastShrine = server.tickCount
    return { ok: true, msg: 'a body goes to raise a field shrine near ' + [at.x, at.z] }
  },
  courier: (server, o) => {
    var y = yzGet(), a = ymCamp(o), b = String(o.to || '')
    if (!y.camps[b] || b == a) return { ok: false, msg: 'there is no other camp ' + b }
    if (!y.camps[a].awake) return { wait: 'camp ' + a + ' is asleep' }
    var mats = yzOnBoard(a, () => rzcRoles(server)).materials || {}, mk = String(o.material || '')
    if (!mats[mk]) return { ok: false, msg: 'unknown material ' + mk + ' (known: ' + Object.keys(mats).join(', ') + ')' }
    var n = Math.max(1, Math.min(64, Number(o.n || 16)))
    if (!yzHas(a, mk, n)) return { ok: false, msg: 'camp ' + a + ' has fewer than ' + n + ' ' + mk }
    var from = yzOnBoard(a, () => rzcFindIn(server, mats[mk].item)), w = from && yzPickWorker(server, a)
    if (!w) return { wait: 'no body free, or the ' + mk + ' cannot be found in a store' }
    var cb = yzOnBoard(b, () => rzcGet()), to = cb.places.store || cb.places.home
    yzAssign(server, a, w, 'yk_courier', { from: from, to: to, item: '~' + mats[mk].item, itemre: mats[mk].item, n: n }, 'carrying ' + mk + ' to camp ' + b, 'courier')
    yzNote(server, a + ' -> ' + b + ': a courier with ' + n + ' ' + mk + ' (council)')
    return { ok: true, msg: 'a courier carries ' + n + ' ' + mk + ' from ' + a + ' to ' + b }
  },
  scout: (server, o) => {
    var y = yzGet(), m = ymGet(), cid = ymCamp(o), k = y.camps[cid]
    if (o.x == null || o.z == null) return { ok: false, msg: 'a scout needs x and z' }
    var site = { x: Math.round(Number(o.x)), y: k.y, z: Math.round(Number(o.z)) }
    if (yzDist(site, k) > 1500) return { ok: false, msg: 'too far for one walk (over 1500 blocks)' }
    if (m.scouts.some(s => s.camp == cid)) return { wait: 'a scout from ' + cid + ' is already out' }
    if (!k.awake) return { wait: 'camp ' + cid + ' is asleep' }
    var w = yzPickWorker(server, cid), h = w && rzcEnt(server, w)
    if (!h) return { wait: 'no body free' }
    yzAssign(server, cid, w, 'yk_scout', { site: site }, 'scouting ' + [site.x, site.z], 'scout')
    var name = yzOnBoard(cid, () => rzcGet().members[w].name)
    m.scouts.push({ camp: cid, id: w, name: name, site: site, started: server.tickCount, order: o.id })
    return { ok: true, msg: name + ' goes to look at ' + [site.x, site.z] }
  },
  build: (server, o) => {
    var cid = ymCamp(o), k = yzGet().camps[cid], m = ymGet(), lv = server.overworld(), id = String(o.blueprint || ''), d = ymCatalogue()[id]
    if (!d) return { ok: false, msg: 'no design ' + id + ' in catalogue.json' }
    if (m.builds.some(b => b.camp == cid)) return { wait: 'camp ' + cid + ' is already building' }
    if (!k.awake) return { wait: 'camp ' + cid + ' is asleep' }
    var want = o.x != null && o.z != null ? { x: Math.round(Number(o.x)), z: Math.round(Number(o.z)) } : null
    var at = ymBuildSite(lv, cid, d, want)
    if (!at) return want ? { ok: false, msg: 'no room for ' + id + ' at ' + [want.x, want.z] + ' (within 48 of the stone, level to 2 blocks, clear of other builds)' } : { wait: 'no level, free ground for ' + id + ' near the stone yet' }
    var n = (m.buildSeq = (m.buildSeq || 0) + 1)
    var b = { camp: cid, bp: id, label: d.label, site: at.site, mid: at.mid, box: at.box, done: 'ym_' + id + '_' + n, tries: 0, worker: null, order: o.id || null }
    m.builds.push(b)
    if (!ymStartBuild(server, b)) return { ok: null, msg: 'the site for ' + d.label + ' is chosen at ' + [at.site.x, at.site.z] + '; a body will start when one is free' }
    return { ok: null, msg: 'a body starts on ' + d.label + ' at ' + [at.site.x, at.site.z] }
  },
  quiet: (server, o) => {
    var cid = ymCamp(o), k = yzGet().camps[cid], mins = Math.max(1, Math.min(20, Number(o.minutes || 5)))
    k.quietUntil = Math.max(k.quietUntil || 0, server.tickCount + mins * 1200)
    return { ok: true, msg: 'camp ' + cid + ' keeps still for ' + mins + ' minutes' }
  }
}

// scouts that are home (or gave up): free them, and say what they saw while out
function ymScouts(server) {
  var m = ymGet()
  m.scouts = m.scouts.filter(s => {
    var pl = rzpPlans[s.id], on = pl && pl.name == 'yk_scout' && pl.state == 'running'
    if (on && server.tickCount - s.started < 2 * YZ_DAY) return true
    var saw = m.sightings.filter(x => x.by == s.name && x.tick >= s.started).map(x => x.who + ' at ' + [x.at.x, x.at.y, x.at.z])
    if (yzGet().camps[s.camp]) yzFactionDone(server, s.camp, s.id)
    if (s.order) m.results[s.order] = { op: 'scout', ok: true, msg: s.name + (pl && pl.state == 'done' ? ' came back' : ' gave up (' + (pl ? pl.state : 'lost') + ')') + '; saw: ' + (saw.length ? saw.join('; ') : 'no one'), day: ymDay(server) }
    return false
  })
}

function ymOrders(server) {
  var d = JsonIO.read(YM_DIR + 'orders.json'); if (!d) return
  d = rzpNorm(d); var m = ymGet(), list = d.orders || [], now = server.tickCount
  list.forEach(o => {
    var id = String(o.id || ''); if (!id || m.done.indexOf(id) >= 0) return
    var f = YM_ORDERS[String(o.op)], r
    try { r = f ? f(server, o) : { ok: false, msg: 'unknown order ' + o.op } } catch (e) { r = { ok: false, msg: String(e) } }
    if (r.wait) {
      var since = m.waiting[id] = m.waiting[id] || now
      if (now - since < YM_ORDER_TTL) { m.results[id] = { op: o.op, ok: null, msg: 'waiting: ' + r.wait, day: ymDay(server) }; return }
      r = { ok: false, msg: 'gave up after a day: ' + r.wait }
    }
    delete m.waiting[id]
    m.done.push(id); if (m.done.length > 300) m.done.shift()
    if (r.ok === null) m.results[id] = { op: o.op, ok: null, msg: r.msg, why: o.why || '', day: ymDay(server) }   // a build: ymBuilds reports the end
    else if (o.op != 'scout' || !r.ok) m.results[id] = { op: o.op, ok: !!r.ok, msg: r.msg, why: o.why || '', day: ymDay(server) }
    else m.results[id] = { op: 'scout', ok: null, msg: 'out: ' + r.msg, day: ymDay(server) }
    yzNote(server, 'council order ' + id + ' ' + o.op + ': ' + r.msg)
  })
  var ks = Object.keys(m.results); while (ks.length > 60) delete m.results[ks.shift()]
}

function ymTick(server) {
  if (!$YD) return
  try {
    ymLook(server)
    if (!yzGet().paused) { ymOrders(server); ymScouts(server); ymBuilds(server) }
    if (server.tickCount % 600 < 200) ymSituation(server)
    if (ymTDirty && server.tickCount % 6000 < 200) { JsonIO.write(YM_DIR + 'terrain.json', rzcPlain(ymTerrain())); ymTDirty = false }
    ymSave()
  } catch (e) { console.warn('[yokai-mind] ' + e) }
}

ServerEvents.loaded(event => { try { ymCat = null; ymCatalogue() } catch (e) { console.warn('[yokai-mind] catalogue: ' + e) } })
ServerEvents.tick(rzLagT('yokai-mind@200', event => { if (event.server.tickCount % 200 == 113) ymTick(event.server) }))

var ymBaseAct = rzhAct
rzhAct = function (server, req) {
  if (String(req.a) != 'yokai_mind') return ymBaseAct(server, req)
  var m = ymGet()
  return { shrines: ymShrines(server), sightings: m.sightings.slice(-10), haunts: m.haunts, known: m.known, scouts: m.scouts, builds: m.builds, waiting: m.waiting, results: m.results }
}
