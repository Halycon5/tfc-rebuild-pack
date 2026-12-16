// priority: 40
// Reizor loads scripts in directory order on Linux: keep the colony's own load order bridge > hearth > know > mine > orders > planner > shrinecamps
// RZ Mine (colony owner thread, 2026-12-11). Milk: "if i tell them to go mining i want them to actually take some tools,
// go look for the thing i want them to mine, and responsibly build a mindshaft and manage it themself."
//
//     Hikari, mine copper            Hikari, mine copper here            Hikari, dig a mine here
//
// The working is cut to Milk's own gallery (rz_teach/principles.json, measured from her pieces in parked/teach-src/library):
//   - a mine stays INITIAL (the cramped pioneer cut) until it finds ore (establish_on_ore)
//   - INITIAL STAIRS (gallery1_-270_-372): a 1-wide walkway, 3 tall, dropping 1 for every 1 along. Every 3 steps a frame:
//     on each side a post in a niche at the first step (2 high) and one at the third (3 high), their tops level, and a beam along the
//     wall between them. Only beams hold ground (4 sideways, 2 up and down): each frame's beams hold the next three steps.
//   - before EVERY cut she asks TFC itself whether the block that would lose its footing is held (Support.isSupported).
//     If it is not, she does not cut: she says where and why.
//   - and before every cut in rock she asks TFC whether any rock within a collapse's reach of that cut could start one (a cave
//     roof, mostly: rzmLooseNear). Beams only keep a collapse from starting; one that starts takes held ground with it. Where
//     the answer is yes that way ends: a tunnel or side cut stops short, ore stays in the wall, a stair is left.
//   - ON ORE the stair levels off into an INITIAL TUNNEL (width, frame_spacing): 3 wide and 3 tall inside, a frame every 2 blocks
//     (a post against each wall, a beam across under the roof). It runs straight on through the vein. Ore that shows in the walls
//     and roof is taken where TFC says the ground over it is held; ore that is not safe to take stays in the wall. The ore goes
//     home when her pack fills. She never cuts a block that has water or lava against it.
//
//   - SIDE CUTS (2026-12-11; her 'junction' and 'turn' pieces): when the tunnel has run dry she counts the ore she found beside it
//     (beyond what the walls gave) at each place she stood. Where three or more pieces lie in a cut's way she opens a side cut
//     there: the same framed 3-wide tunnel, at right angles, its mouth between two of the main tunnel's frames and its own first
//     frame in the mouth. It runs while it meets ore, like the tunnel. Not done yet: the corners of the crossing are not cut back.
//
// Nothing here is a script of moves. The mine is a design (where every cut, post and beam belongs); each second she looks
// at the real blocks, finds the first thing that is not yet as designed, and does that one thing. So a wall that slumps in,
// a post that went missing or a restart in the middle all mend themselves: that is also how she keeps the mine up later.
//
// Reads zz_rz_hearth.js (actions, colony board) and zz_rz_orders.js (the order driver, her voice). Loads between them.

var RZO_VERBS = (typeof RZO_VERBS != 'undefined' && RZO_VERBS) || {}
var RZO_PATTERNS = (typeof RZO_PATTERNS != 'undefined' && RZO_PATTERNS) || []
var RZO_HELP = (typeof RZO_HELP != 'undefined' && RZO_HELP) || []

var RZM = { SENSE: 5, MAX_UNITS: 22, FRAME_SUPPORTS: 32, MAX_HEAD: 16, MAX_SIDE: 8, MAX_SIDES: 6, SIDE_MIN: 3, BENCH_KEEP: 3 }   // supports: 32 at a time (four rounds, eight logs): at 12 she walked to the trees after every frame
var RZM_OREITEM = '^tfc:ore/(poor_|normal_|rich_)'       // what the vein gives
var RZM_HAUL = '^(?!.*/(pickaxe|shovel|axe|saw)/)(?!tfc:wood/support/)'   // a trip home empties her pack of all but her tools, supports and logs (she carried loose rock about and went home with 4 pieces of ore)
var RZM_KEEP = /\/(pickaxe|shovel|axe|saw)\/|wood\/support\/|^tfc:ore\//   // never set down while she makes something for the mine
var RZM_SUPPORT = '^[a-z_0-9]+:wood/support/'            // the support item, any wood, any mod
var RZM_ORES = {   // what she is asked for -> TFC ore names
  copper: 'native_copper|malachite|tetrahedrite', tin: 'cassiterite', iron: 'hematite|magnetite|limonite', gold: 'native_gold',
  silver: 'native_silver', zinc: 'sphalerite', bismuth: 'bismuthinite', nickel: 'garnierite', coal: 'bituminous_coal|lignite',
  sulfur: 'sulfur', saltpeter: 'saltpeter', graphite: 'graphite', cinnabar: 'cinnabar', gypsum: 'gypsum', borax: 'borax', kaolinite: 'kaolinite'
}
var $RZMSupport = Java.loadClass('net.dries007.tfc.util.Support')
var $RZMCollapse = null
try { $RZMCollapse = Java.loadClass('net.dries007.tfc.common.recipes.CollapseRecipe') } catch (e) { console.info('[rzmine] CollapseRecipe could not be loaded, so loose rock near a cut is not looked for: ' + e) }

function rzmOre(word) {   // 'copper', 'native copper', 'malachite ore' -> { label, names }
  var w = String(word || '').toLowerCase().replace(/\b(ore|ores|some|the|for|a|vein|of)\b/g, ' ').replace(/\s+/g, ' ').trim()
  if (!w) return null
  if (RZM_ORES[w]) return { label: w, names: RZM_ORES[w] }
  var u = w.replace(/ /g, '_'), hit = null
  Object.keys(RZM_ORES).forEach(k => { if (RZM_ORES[k].split('|').indexOf(u) >= 0) hit = { label: w, names: u } })
  return hit
}
function rzmOreRe(names) { return new RegExp('^tfc:ore/(?:poor_|normal_|rich_)?(?:' + names + ')/') }

// ---- the design: where everything belongs ----
// top = the surface block the stair starts in (column 0). along = m.dir, cross = to her right. Column t sits t along.
// Unit u = columns 3u..3u+2, P = top.y - 1 - 3u. Floor blocks at P, P-1, P-2; she walks one above them.
function rzmAxes(m) { var a = RZH_STEP[m.dir]; return { ax: a[0], az: a[2], cx: -a[2], cz: a[0] } }
function rzmCell(m, t, cross, y) { var v = rzmAxes(m); return { x: m.top.x + t * v.ax + cross * v.cx, y: y, z: m.top.z + t * v.az + cross * v.cz } }
function rzmP(m, u) { return m.top.y - 1 - 3 * u }
function rzmFeet(m, t) {   // the y she stands at in column t
  if (t < 0) return m.top.y + 1
  if (m.level && t > 3 * m.level.u + 2) return rzmP(m, m.level.u) - 1   // the tunnel is level with the stair's last step
  return rzmP(m, Math.floor(t / 3)) - (t % 3) + 1
}
function rzmDirOf(dx, dz) { var n = null; Object.keys(RZH_STEP).forEach(k => { var a = RZH_STEP[k]; if (a[0] == dx && a[1] == 0 && a[2] == dz) n = k }); return n }
// Tunnel unit v = the two columns 3U+3+2v and the one after, floor F = the floor of the stair's last step. The frame stands in the first.
function rzmHeadUnit(m, v) {
  var U = m.level.u, F = rzmP(m, U) - 2, t0 = 3 * U + 3 + 2 * v, ax = rzmAxes(m), els = []
  var col = (t, st) => { [0, 1, -1].forEach(s => { for (let y = F + 3; y >= F + 1; y--) els.push({ k: 'air', c: rzmCell(m, t, s, y), stand: st, what: 'the tunnel' }) }) }
  col(t0, t0 - 1)
  ;[1, -1].forEach(s => els.push({ k: 'post', cells: [F + 1, F + 2, F + 3].map(y => rzmCell(m, t0, s, y)), stand: t0 - 1, lean: 0, what: 'a tunnel post' }))
  els.push({ k: 'beam', c: rzmCell(m, t0, 0, F + 3), digStand: t0 - 1, stand: t0 - 1, against: rzmDirOf(ax.cx, ax.cz), what: 'the roof beam' })
  col(t0 + 1, t0)
  ;[t0, t0 + 1].forEach(t => {   // ore showing in the faces
    ;[2, -2].forEach(s => { for (let y = F + 3; y >= F + 1; y--) els.push({ k: 'ore', c: rzmCell(m, t, s, y), stand: t, what: 'ore in the wall' }) })
    ;[0, 1, -1].forEach(s => els.push({ k: 'ore', c: rzmCell(m, t, s, F + 4), stand: t, what: 'ore in the roof' }))
    if (t != t0) [1, -1].forEach(s => els.push({ k: 'ore', c: rzmCell(m, t, s, F), stand: t, what: 'ore in the floor' }))   // beside the walking line, never under a post
  })
  return els
}
// THE FLOOR (2026-12-11, Milk: "The low supports allow you to mine down because they're considered supporting the rocks below it,
// two blocks deep."). Her three-level test mine the same evening: 51 pieces lay in the second level's floor and one block under it
// (the vein was a flat sheet and the tunnel ran along its top), and the third level, six blocks down, passed under all of them dry.
// So when a tunnel and its side cuts are out, the floor is taken from above, two deep, before any lower level is thought of:
//   - only in the open columns between frames (never the floor a post stands on, nor the frame's own column: a rib of rock stays
//     under every frame);
//   - a low beam goes across the tunnel first, between the two posts of the frame beyond the column (rzmBenchEls .beam): it holds
//     the floor and the block under it for four blocks round;
//   - then the column: floor ore, the ore under it, and the ore under the foot of each wall. Plain rock is cut only where it
//     hides ore ('way'), so every piece she takes has a face she can see, as a player would have to;
//   - from the far end back toward the stair, standing one column nearer each time, so she never crosses what she has dug.
// The nearest BENCH_KEEP frames of the main tunnel keep their floor whole: the foot of the stair, and the head of a lower one.
function rzmBenchEls(wm, v) {
  var U = wm.level.u, F = rzmP(wm, U) - 2, tc = 3 * U + 3 + 2 * v + 1, ax = rzmAxes(wm), st = tc - 1, cut = []
  var C = (s, y) => rzmCell(wm, tc, s, y)
  ;[0, 1, -1].forEach(s => { var hides = [C(s, F - 1)]; if (s) { hides.push(C(2 * s, F)); hides.push(C(2 * s, F - 1)) }
    cut.push({ k: 'ore', c: C(s, F), stand: st, what: 'ore in the floor' })
    cut.push({ k: 'way', c: C(s, F), hides: hides, stand: st, what: 'the floor over ore' })
    cut.push({ k: 'ore', c: C(s, F - 1), stand: st, what: 'ore under the floor' }) })
  ;[2, -2].forEach(s => {
    cut.push({ k: 'ore', c: C(s, F), stand: st, what: 'ore under the foot of the wall' })
    cut.push({ k: 'way', c: C(s, F), hides: [C(s, F - 1)], stand: st, what: 'the rock over ore under the wall' })
    cut.push({ k: 'ore', c: C(s, F - 1), stand: st, what: 'ore under the foot of the wall' }) })
  return { cut: cut, beam: { c: rzmCell(wm, tc + 1, 0, F + 1), posts: [rzmCell(wm, tc + 1, 1, F + 1), rzmCell(wm, tc + 1, -1, F + 1)], stand: tc, against: rzmDirOf(ax.cx, ax.cz) } }
}
function rzmBenchNext(lv, m) {   // the next thing to do to the floor, or null when the floor has given what it can
  if (!m.level || m.level.end == null) return null
  var U = m.level.u, ds = m.drifts || [], works = []
  for (let i = 0; i < ds.length; i++) if (ds[i].end != null && Number(ds[i].end) >= 1) works.push({ wm: rzmSub(m, ds[i]), end: Number(ds[i].end), vmin: 1, drift: i })
  works.push({ wm: m, end: Number(m.level.end), vmin: RZM.BENCH_KEEP, drift: null })
  for (let wi = 0; wi < works.length; wi++) { var W = works[wi]
    for (let v = W.end; v >= W.vmin; v--) {
      var key = (W.drift == null ? 'm' : 'd' + W.drift) + ':' + v
      if (m.benchSkip && m.benchSkip[key]) continue
      var B = rzmBenchEls(W.wm, v), r = rzmEls(lv, W.wm, B.cut, U)
      if (!r) continue
      if (v < W.end && rzmKind(lv, B.beam.c) == 'air' && rzmKind(lv, B.beam.posts[0]) == 'post' && rzmKind(lv, B.beam.posts[1]) == 'post')
        r = { act: 'beam', c: B.beam.c, stand: B.beam.stand, against: B.beam.against, u: U, what: 'a low beam across the tunnel' }
      r.bench = key; r.head = v; if (W.drift != null) r.drift = W.drift
      return r
    } }
  return null
}
// A side cut is laid out as a small mine of its own (rzmSub), so everything that lays out, reads and frames a tunnel serves it as
// it stands: its columns 3, 4, ... are the cut, column 1 is the middle of the main tunnel where it leaves. Her walking line into
// it is the main mine's (down the stair, along the tunnel) and then round the corner.
function rzmSub(m, d) {
  var L = m.level, F = rzmP(m, L.u) - 2, pt = 3 * L.u + 3 + 2 * d.v + 1, v = rzmAxes(m)
  m.left = m.left || {}
  return { top: rzmCell(m, pt, -d.s, F + 3), dir: rzmDirOf(d.s * v.cx, d.s * v.cz), level: { u: 0 }, names: m.names, left: m.left, ore: m.ore, par: m, pt: pt }
}
// A LOWER LEVEL (2026-12-11) is a mine of its own that is entered through the one above it (m.via = that mine's id, m.pt = the
// column of its tunnel where a doorway leaves, m.ls = which way). It lies in a lane three blocks to one side of the upper working
// (the furthest at which the upper tunnel's beams still hold the rock over both of its walls):
// a doorway through the tunnel wall in a column that has no frame, a landing, and from it the same framed stair as any other,
// running beside the upper tunnel (forward or back, whichever way the ore under the level lies), at least six blocks down, and
// then the same tunnel and side cuts. The upper tunnel is left whole: nothing is cut in its floor.
var rzmAll = null   // the mines of the board in hand (set by rzmMine): a lower level finds the level above it here
function rzmPar(m) { return m.par || (m.via && rzmAll ? rzmAll[m.via] || null : null) }
function rzmRoot(m) { for (let i = 0; i < 6; i++) { var q = rzmPar(m); if (!q) break; m = q } return m }
function rzmJ(m) { return m.j != null ? Number(m.j) : 1 }   // the step of her walking line that is the parent's column m.pt
function rzmLo(m) { var q = rzmPar(m); return q ? rzmLo(q) - Number(m.pt) + rzmJ(m) : -1 }   // the step of her walking line that lies outside, behind the mine's mouth
function rzmWalk(m, t) {   // the cell her feet are in at step t of the walking line
  var q = rzmPar(m)
  if (q) { var j = rzmJ(m)
    if (t < j) return rzmWalk(q, Number(m.pt) + t - j)
    if (!m.down) return rzmCell(m, t, 0, m.top.y - 2)
    if (t < -1) return rzmCell(m, -1, (t + 1) * Number(m.ls), m.top.y + 1) }   // through the doorway, from the tunnel to the landing
  return rzmCell(m, t, 0, rzmFeet(m, t))
}
function rzmLinkEls(m) {   // the doorway and the landing of a lower level: two high, held by the upper tunnel's frames
  var els = [], y0 = m.top.y + 1
  for (let t = rzmJ(m) + 2; t <= -1; t++) [y0 + 1, y0].forEach(y => els.push({ k: 'air', c: rzmCell(m, -1, (t + 1) * Number(m.ls), y), stand: t - 1, what: 'the way through to the lower stair' }))
  return els
}
// The temporary low beam of a lower stair (Milk's low support): at the tunnel's floor level, in the strip of the upper tunnel on
// the stair's side, between the two tunnel posts that stand beside the stair's first and third step. It lies along the wall, off
// the walking line and clear of the doorway. A beam holds four blocks out and two down: the rock at floor level over every niche,
// post hole and beam slot of the stair's first frame. -> { c, posts: [a, b] }
function rzmLowBeam(m) {
  var cr = -2 * Number(m.ls), y = m.top.y + 1
  return { c: rzmCell(m, 1, cr, y), posts: [rzmCell(m, 0, cr, y), rzmCell(m, 2, cr, y)] }
}
function rzmHeadEnd(m, v) { return rzmCell(m, 3 * m.level.u + 3 + 2 * v + 1, 0, rzmP(m, m.level.u)) }   // head height at the far end of tunnel unit v
function rzmUnit(m, u) {   // everything unit u needs, in the order it is safe to make it
  var P = rzmP(m, u), t0 = 3 * u, els = [], head = !!m.down && u == 0 && !m.low
  for (let k = 0; k < 3; k++) for (let y = P - k + 3; y >= P - k + 1; y--) els.push({ k: 'air', c: rzmCell(m, t0 + k, 0, y), stand: t0 + k - 1, what: 'the walkway' })
  // 2026-12-11, first lower stair: she would not cut its first post hole, and rightly: a beam holds rock four blocks to each side and
  // two below it, and the tunnel's beams sit three above its floor, so nothing holds the rock at floor level where a stair that starts
  // underground wants its posts. (A stair from the surface starts in earth, and every later frame is held by the one before.) So a
  // lower stair begins with a frame of its own over its third step: posts five high and a beam across, two blocks lower than the
  // tunnel's. Everything the first three steps need is within that beam's hold.
  // Milk the same evening: "Look at my old temporary supports examples. You can use them to mine or the shape, then break them and
  // place the actual intended supports. ... The low supports allow you to mine down because they're considered supporting the rocks
  // below it, two blocks deep." Her flat pieces (gallery1 'Temporary Supports') are posts one high with a beam between them at floor
  // level. So where the tunnel's own posts stand beside the head of the stair (m.low, see rzmLowBeam), the head frame above is not
  // built at all: one low beam goes between two of those posts, the ordinary first frame is cut under it, and it comes out again.
  if (head) { var hv = rzmAxes(m)
    els.push({ k: 'air', c: rzmCell(m, 2, 0, P + 2), stand: 2, what: 'the slot for the head beam' })
    ;[1, -1].forEach(s => els.push({ k: 'post', cells: [P - 2, P - 1, P, P + 1, P + 2].map(y => rzmCell(m, 2, s, y)), stand: 2, lean: 0, what: 'a head post' }))
    els.push({ k: 'beam', c: rzmCell(m, 2, 0, P + 2), digStand: 2, stand: 2, against: rzmDirOf(hv.cx, hv.cz), what: 'the head beam' })
  }
  ;[1, -1].forEach(s => {
    els.push({ k: 'air', c: rzmCell(m, t0, s, P + 1), stand: t0, what: 'a post niche' })
    els.push({ k: 'post', cells: [P - 1, P].map(y => rzmCell(m, t0, s, y)), stand: t0, lean: s, what: 'the upper post' })   // Milk's piece has it 3 high; the third block down is past a player's reach from the step (4.7 > 4.5), so hers is 2
    if (!head) els.push({ k: 'post', cells: [P - 2, P - 1, P].map(y => rzmCell(m, t0 + 2, s, y)), stand: t0 + 2, lean: 0, what: 'the lower post' })
    els.push({ k: 'beam', c: rzmCell(m, t0 + 1, s, P), digStand: t0 + 1, stand: t0 + 2, against: RZH_OPP[m.dir], what: 'the wall beam' })
  })
  // ore showing in the stair's own walls and roof (never where a niche, a post or a beam belongs)
  for (let k = 0; k < 3; k++) {
    ;[1, -1].forEach(s => { for (let y = P - k + 3; y >= P - k + 1; y--) { if (k == 0 ? y <= P + 1 : y <= P) continue; els.push({ k: 'ore', c: rzmCell(m, t0 + k, s, y), stand: t0 + k, what: 'ore in the stair wall' }) } })
    els.push({ k: 'ore', c: rzmCell(m, t0 + k, 0, P - k + 4), stand: t0 + k, what: 'ore in the stair roof' })
  }
  return els
}

// ---- reading the world ----
function rzmPos(c) { return new $HBlockPos(c.x, c.y, c.z) }
function rzmKind(lv, c) {   // air | post | beam | fluid | soft (a plant, a twig, snow) | solid
  var p = rzmPos(c), st = lv.getBlockState(p)
  if (st.isAir()) return 'air'
  var id = rzhBid(st.getBlock())
  if (/support/.test(id)) return /horizontal/.test(id) ? 'beam' : 'post'
  if (/^minecraft:(water|lava)$|^tfc:fluid\//.test(id)) return 'fluid'
  if (/torch/.test(id)) return 'air'
  try { if (st.getCollisionShape(lv, p).isEmpty()) return 'soft' } catch (e) { }
  return 'solid'
}
function rzmTag(lv, c, tag) { try { return lv.getBlock(c.x, c.y, c.z).hasTag(tag) } catch (e) { return false } }
function rzmLoose(lv, c) { return rzmTag(lv, c, 'tfc:can_collapse') || rzmTag(lv, c, 'tfc:can_start_collapse') || rzmTag(lv, c, 'tfc:can_landslide') }
function rzmRoofOk(lv, c) {   // what rests on this cell must be held by a beam, or be nothing that falls
  var up = { x: c.x, y: c.y + 1, z: c.z }, k = rzmKind(lv, up)
  if (k != 'solid') return true
  if (!rzmLoose(lv, up)) return true
  try { return !!$RZMSupport.isSupported(lv, rzmPos(up)) } catch (e) { return false }
}
// 2026-12-12, read out of TerraFirmaCraft itself (CollapseRecipe.tryTriggerCollapse and startCollapse). When raw rock or ore is
// broken, one time in ten the game looks through a box round it (up to 4 each way, 2 up and down) for rock that no beam holds
// and that has no whole block under it, and starts a collapse there. A collapse once started is 3 to 18 blocks wide and does NOT
// stop at beams: it takes held roof with it, and breaks posts that are in its way. So beams keep a collapse from starting, and
// nothing more. Her own workings leave no such rock (tests/veins.js looks at every cut), but the roof of a cave that was there
// before her is exactly that, and until now she only asked about the one block straight over her cut: in made-up ground with
// caves, 2,675 of 54,667 cuts were made within that reach of a cave roof. Now she asks the game the same question it will ask
// itself, with its own two tests, before every cut in rock, and does not cut where the answer is a block that could start one.
// -> that block, or null
function rzmLooseNear(lv, c) {
  if (!$RZMCollapse || !rzmTag(lv, c, 'tfc:can_trigger_collapse')) return null
  try {
    var it = $RZMSupport.findUnsupportedPositions(lv, new $HBlockPos(c.x - 4, c.y - 2, c.z - 4), new $HBlockPos(c.x + 4, c.y + 2, c.z + 4)).iterator()
    while (it.hasNext()) { var p = it.next(); if ($RZMCollapse.canStartCollapse(lv, p)) return { x: Number(p.getX()), y: Number(p.getY()), z: Number(p.getZ()) } }
  } catch (e) { if (!RZM.looseErr) { RZM.looseErr = 1; console.info('[rzmine] the look for loose rock near a cut failed (said once): ' + e) } }
  return null
}
function rzmSafeCut(lv, c) { return rzmRoofOk(lv, c) && !rzmLooseNear(lv, c) }   // may this cell be opened? (ore and the rock that hides it: what may not be cut stays)
function rzmTool(lv, c) {   // what she holds to cut this block: pickaxe | shovel | axe | null (bare hands do)
  if (rzmTag(lv, c, 'minecraft:mineable/pickaxe')) return 'pickaxe'
  if (rzmTag(lv, c, 'minecraft:mineable/shovel')) return 'shovel'
  if (rzmTag(lv, c, 'minecraft:mineable/axe')) return 'axe'
  return null
}

// How a cell may be opened. Held from above (or nothing loose above): cut it. Loose ground above with open air over that (the mine
// mouth, a bank): take the loose ground off from the top first, the way anyone would. Loose ground under a roof with no beam: never.
function rzmHeld(lv, c) { try { return !!$RZMSupport.isSupported(lv, rzmPos(c)) } catch (e) { return false } }
function rzmWet(lv, c) {   // water or lava against this block (beside it or on it)? -> where, or null
  var n = [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0]]
  for (let i = 0; i < n.length; i++) { var q = { x: c.x + n[i][0], y: c.y + n[i][1], z: c.z + n[i][2] }; if (rzmKind(lv, q) == 'fluid') return q }
  return null
}
function rzmCut(lv, c, stand, u, what) {
  var wet = rzmWet(lv, c); if (wet) return { act: 'flood', c: wet, u: u }
  if (rzmRoofOk(lv, c)) { var ln = rzmLooseNear(lv, c); return ln ? { act: 'unsafe', c: c, u: u, what: what, near: ln } : { act: 'dig', c: c, stand: stand, u: u, what: what } }
  var top = c.y + 1
  for (let i = 0; i < 4; i++) {
    var up = { x: c.x, y: top + 1, z: c.z }, k = rzmKind(lv, up)
    if (k == 'fluid') break
    if (k != 'solid') { var tc = { x: c.x, y: top, z: c.z }, ln2 = rzmLooseNear(lv, tc); return ln2 ? { act: 'unsafe', c: tc, u: u, what: what, near: ln2 } : { act: 'dig', c: tc, stand: stand, u: u, what: 'the loose ground over ' + what } }
    if (!rzmLoose(lv, up) || rzmHeld(lv, up)) break
    top++
  }
  return { act: 'unsafe', c: c, u: u, what: what }
}
// 2026-12-12: a hollow under the way. A stair's third step broke through the roof of a cave: the step she had to stand on was
// air, and "I can't get to my place" ended the order. Rock that falls cannot be laid as a floor over a hollow, so the way ends
// where its floor does, as it does at water: a tunnel or side cut stops short and the mine goes on; a stair has to be left.
// -> the first cell of these columns' floor that is not there, or null
function rzmVoid(lv, m, t0, t1, F) {
  for (let t = t0; t <= t1; t++) { var c = rzmCell(m, t, 0, F != null ? F : rzmFeet(m, t) - 1); if (rzmKind(lv, c) == 'air') return c }
  return null
}
// The first thing in the mine that is not yet as designed. -> { act: 'dig'|'post'|'beam'|'sense'|'deep'|'flood'|'unsafe'|'void', ... }
function rzmNext(lv, m) {
  var U = m.level ? m.level.u : (m.maxU != null ? Number(m.maxU) : RZM.MAX_UNITS - 1)
  if (!m.level && !m.down && !m.found && m.capU != null) U = Math.min(U, Number(m.capU))   // a first stair that has met no ore: no further than 14 blocks past the sign
  if (m.down) { var r0 = rzmEls(lv, m, rzmLinkEls(m), 0); if (r0) return r0
    if (m.low) {   // the low beam goes in before the first frame is cut, and comes out when that frame stands
      var lb = rzmLowBeam(m), lk = rzmKind(lv, lb.c), fr = rzmEls(lv, m, rzmUnit(m, 0).filter(e => e.k != 'ore'), 0)
      if (fr && lk == 'air') return { act: 'beam', c: lb.c, stand: rzmJ(m), against: RZH_OPP[m.dir], u: 0, what: 'a temporary low beam', temp: true }
      if (!fr && lk == 'beam') return { act: 'dig', c: lb.c, stand: rzmJ(m), u: 0, what: 'the temporary low beam', untemp: true }
    } }
  for (let u = 0; u <= U; u++) {
    if (m.sensed == null || u > m.sensed) { var vd = rzmVoid(lv, m, 3 * u, 3 * u + 2, null); if (vd) return { act: 'void', c: vd, u: u } }   // only a frame still being made: one that stands has its floor
    var r = rzmEls(lv, m, rzmUnit(m, u), u); if (r) return r
    if (m.sensed == null || u > m.sensed) return { act: 'sense', u: u }   // a finished unit: look for the ore from its foot
  }
  if (!m.level) return { act: 'deep' }
  var L = m.level
  for (let v = 0; v < RZM.MAX_HEAD; v++) {   // the tunnel through the ore
    if (L.end != null && v > L.end) break
    if (L.end == null && (L.sensed == null || v > L.sensed)) { var vd2 = rzmVoid(lv, m, 3 * U + 3 + 2 * v, 3 * U + 4 + 2 * v, rzmP(m, U) - 2); if (vd2) return { act: 'void', c: vd2, u: U, head: v } }
    var r2 = rzmEls(lv, m, rzmHeadUnit(m, v), U); if (r2) { r2.head = v; return r2 }
    if (L.sensed == null || v > L.sensed) return { act: 'sense', v: v }
  }
  var ds = m.drifts || []
  for (let i = 0; i < ds.length; i++) {   // the side cuts, each a tunnel of its own
    var d = ds[i], sub = rzmSub(m, d)
    for (let v = 0; v < RZM.MAX_SIDE; v++) {
      if (d.end != null && v > d.end) break
      if (d.end == null && (d.sensed == null || v > d.sensed)) { var vd3 = rzmVoid(lv, sub, 3 + 2 * v, 4 + 2 * v, rzmP(sub, 0) - 2); if (vd3) return { act: 'void', c: vd3, u: U, head: v, drift: i } }
      var r3 = rzmEls(lv, sub, rzmHeadUnit(sub, v), U); if (r3) { r3.head = v; r3.drift = i; return r3 }
      if (d.sensed == null || v > d.sensed) return { act: 'sense', v: v, drift: i }
    }
  }
  if (!m.sideDone) return { act: 'side' }
  var bq = rzmBenchNext(lv, m); if (bq) return bq
  return { act: 'out' }
}
// Where the next side cut belongs: the place along the tunnel where the most ore lies in a cut's way (what she found from where
// she stood at the end of each tunnel frame, beyond what the walls gave). -> { v, s, n } or null when nothing is worth a cut.
function rzmSidePlan(lv, m) {
  var L = m.level; if (!L || L.end == null || L.end < 0) return null
  var ds = m.drifts || []; if (ds.length >= RZM.MAX_SIDES) return null
  var F = rzmP(m, L.u) - 2, ax = rzmAxes(m), best = null
  // 2026-12-12 (found with the made-up world, tests/minetest.js): in a thick body she opened side cuts to both sides near the foot
  // of the stair, took the floor, and then reported the level worked out with 288 pieces known under it: the stair to a lower
  // level leaves through the tunnel wall by its first frame and needs the first four frames' wall whole on that side, and the
  // side cuts had taken both. So when she knows of ore under the level worth a second one, one side of the first four frames is
  // kept for the way down (the side whose cuts there would give less), and the side cuts go everywhere else.
  var dpth = 0, qd = m; while (rzmPar(qd) && dpth < 6) { dpth++; qd = rzmPar(qd) }
  if (m.keep == null && dpth < 2) {
    var lowN = 0; try { lowN = rzmLowOre(lv, m).length } catch (e) { }
    if (lowN >= 12) {
      var free = [1, -1].filter(sd => !ds.some(d => Number(d.s) == sd && Number(d.v) <= 3))
      if (free.length == 1) m.keep = free[0]
      else if (free.length == 2) { var near = { r: 0, l: 0 }
        for (let v = 0; v <= Math.min(3, L.end); v++) { var e1 = rzmHeadEnd(m, v)
          rzmSense(lv, m, 0, e1).forEach(q => { var al = Math.abs((q.x - e1.x) * ax.ax + (q.z - e1.z) * ax.az), cr = (q.x - e1.x) * ax.cx + (q.z - e1.z) * ax.cz
            if (Math.abs(cr) < 3 || al > 2 || q.y < F + 1 || q.y > F + 4) return; if (cr > 0) near.r++; else near.l++ }) }
        m.keep = near.r <= near.l ? 1 : -1 }
      else m.keep = 0   // both sides already cut: nothing left to keep
    }
  }
  for (let v = 0; v <= L.end; v++) {
    var e = rzmHeadEnd(m, v), cnt = { r: 0, l: 0 }
    rzmSense(lv, m, 0, e).forEach(q => { var al = Math.abs((q.x - e.x) * ax.ax + (q.z - e.z) * ax.az), cr = (q.x - e.x) * ax.cx + (q.z - e.z) * ax.cz
      if (Math.abs(cr) < 3 || al > 2 || q.y < F + 1 || q.y > F + 4 || (al == 2 && q.y > F + 3)) return   // what the cut itself, its walls and its roof would give
      if (m.left && m.left[q.x + ',' + q.y + ',' + q.z]) return
      if (cr > 0) cnt.r++; else cnt.l++ })
    ;[1, -1].forEach(sd => { var n = sd > 0 ? cnt.r : cnt.l
      if (n < RZM.SIDE_MIN) return
      if (m.keep && Number(m.keep) == sd && v <= 3) return   // kept for the stair to a lower level
      for (let i = 0; i < ds.length; i++) if (Number(ds[i].s) == sd && Math.abs(Number(ds[i].v) - v) < 2) return   // a pillar stays between two cuts
      if (!best || n > best.n) best = { v: v, s: sd, n: n } })
  }
  return best
}
// The supports standing in the working, counted where the design puts them (the running count missed those she set a moment late).
function rzmSupportsIn(lv, m) {
  var n = 0, U = m.level ? m.level.u : Math.max(0, (m.units || 1) - 1), tally = els => els.forEach(el => {
    if (el.k == 'post') el.cells.forEach(c => { if (rzmKind(lv, c) == 'post') n++ })
    if (el.k == 'beam' && rzmKind(lv, el.c) == 'beam') n++ })
  for (let u = 0; u <= U; u++) tally(rzmUnit(m, u))
  if (m.level) { for (let v = 0; v <= (m.level.end == null ? -1 : Number(m.level.end)); v++) tally(rzmHeadUnit(m, v))
    var ds = m.drifts || []
    for (let i = 0; i < ds.length; i++) { var sub = rzmSub(m, ds[i]); for (let v = 0; v <= (ds[i].end == null ? -1 : Number(ds[i].end)); v++) tally(rzmHeadUnit(sub, v)) } }
  return n
}
// What she knows is still in the rock round the working when she leaves it: in the walls where she would not cut, above the
// level, below it, and beside it.
function rzmRemain(lv, m) {
  var L = m.level, out = { left: 0, above: 0, below: 0, beside: 0, floor: 0 }; if (!L) return out
  var F = rzmP(m, L.u) - 2, pts = [], seen = {}, ds = m.drifts || []
  for (let v = 0; v <= (L.end == null ? -1 : L.end); v++) pts.push(rzmHeadEnd(m, v))
  for (let i = 0; i < ds.length; i++) { var sub = rzmSub(m, ds[i]); for (let v = 0; v <= (ds[i].end == null ? -1 : Number(ds[i].end)); v++) pts.push(rzmHeadEnd(sub, v)) }
  pts.forEach(p => rzmSense(lv, m, 0, p).forEach(q => { var k = q.x + ',' + q.y + ',' + q.z; if (seen[k]) return; seen[k] = 1
    if (m.left && m.left[k]) out.left++; else if (q.y > F + 4) out.above++; else if (q.y < F - 1) out.below++; else if (q.y < F + 1) out.floor++; else out.beside++ }))
  return out
}
function rzmEls(lv, m, els, u) {   // the first of these that is not yet as designed -> what to do about it, or null
  var ore = null
  {
    for (let i = 0; i < els.length; i++) {
      var el = els[i]
      if (el.k == 'ore') {   // taken only where it is safe; what is not stays in the wall, and she does not ask again
        var ok = el.c.x + ',' + el.c.y + ',' + el.c.z
        if (m.left && m.left[ok]) continue
        ore = ore || rzmOreRe(m.names)
        if (!ore.test(rzpBlockId(lv, el.c.x, el.c.y, el.c.z))) continue
        if (rzmWet(lv, el.c) || !rzmSafeCut(lv, el.c)) { (m.left = m.left || {})[ok] = 1; continue }
        return { act: 'dig', c: el.c, stand: el.stand, u: u, what: el.what, ore: true }
      }
      if (el.k == 'way') {   // plain rock, cut only where it hides ore she means to take; where it may not be cut, that ore stays
        if (rzmKind(lv, el.c) != 'solid') continue
        ore = ore || rzmOreRe(m.names)
        if (ore.test(rzpBlockId(lv, el.c.x, el.c.y, el.c.z))) continue
        var hid = el.hides.filter(q => !(m.left && m.left[q.x + ',' + q.y + ',' + q.z]) && ore.test(rzpBlockId(lv, q.x, q.y, q.z)))
        if (!hid.length) continue
        if (rzmWet(lv, el.c) || !rzmSafeCut(lv, el.c)) { m.left = m.left || {}; hid.forEach(q => { m.left[q.x + ',' + q.y + ',' + q.z] = 1 }); continue }
        return { act: 'dig', c: el.c, stand: el.stand, u: u, what: el.what, way: hid }
      }
      if (el.k == 'air') {
        var kd = rzmKind(lv, el.c)
        if (kd == 'air') continue
        if (kd == 'fluid') return { act: 'flood', c: el.c, u: u }
        if (kd == 'post' || kd == 'beam') continue   // a support standing in the walkway is not hers to cut blind
        return rzmCut(lv, el.c, el.stand, u, el.what)
      }
      if (el.k == 'post') {
        for (let j = el.cells.length - 1; j >= 0; j--) {   // the hole, from the top down
          var kp = rzmKind(lv, el.cells[j])
          if (kp == 'post' || kp == 'air') continue
          if (kp == 'fluid') return { act: 'flood', c: el.cells[j], u: u }
          if (kp == 'beam') return { act: 'dig', c: el.cells[j], stand: el.stand, u: u, what: 'a beam where a post belongs' }
          return rzmCut(lv, el.cells[j], el.stand, u, 'the hole for ' + el.what)
        }
        for (let j = 0; j < el.cells.length; j++) if (rzmKind(lv, el.cells[j]) == 'air') return { act: 'post', c: el.cells[j], stand: el.stand, lean: el.lean, u: u, what: el.what }
        continue
      }
      if (el.k == 'beam') {
        var kb = rzmKind(lv, el.c)
        if (kb == 'beam') continue
        if (kb == 'fluid') return { act: 'flood', c: el.c, u: u }
        if (kb == 'post') return { act: 'dig', c: el.c, stand: el.digStand, u: u, what: 'a post that took where the beam belongs' }
        if (kb != 'air') return rzmCut(lv, el.c, el.digStand, u, 'the slot for ' + el.what)
        return { act: 'beam', c: el.c, stand: el.stand, against: el.against, u: u, what: el.what }
      }
    }
  }
  return null
}
function rzmSense(lv, m, u, at) {   // ore she can find from the foot of unit u (or from `at`): within RZM.SENSE blocks, through the rock (see the header of this file)
  var foot = at || rzmCell(m, 3 * u + 2, 0, rzmP(m, u) - 1), R = RZM.SENSE, re = rzmOreRe(m.names), hits = [], smemo = {}
  for (let dx = -R; dx <= R; dx++) for (let dy = -R; dy <= R; dy++) for (let dz = -R; dz <= R; dz++) {
    var x = foot.x + dx, y = foot.y + dy, z = foot.z + dz
    if (!rzhSecHas(lv, x, y, z, re, smemo)) continue
    var id = rzpBlockId(lv, x, y, z)
    if (re.test(id)) hits.push({ x: x, y: y, z: z, id: id, d: Math.sqrt(dx * dx + dy * dy + dz * dz) })
  }
  hits.sort((a, b) => a.d - b.d)
  return hits
}

// ---- choosing the site ----
function rzmSurface(lv, x, z, y0) {   // y of the top solid ground block at x,z near y0 (plants, twigs and trees are not ground), or null
  for (let y = y0 + 8; y >= y0 - 12; y--) {
    var c = { x: x, y: y, z: z }, k = rzmKind(lv, c)
    if (k == 'fluid') return null
    if (k != 'solid') continue
    var id = rzpBlockId(lv, x, y, z)
    if (/log|leaves|branch|wood\/|plant|roots/.test(id)) return null
    return y
  }
  return null
}
// 2026-12-12: a stair begun over a shallow cave. Its third step broke through the cave's roof, she dropped in, and there was no
// floor to stand on to set the next post. The ground a stair's first frames are cut from has to be whole: no hollow in the cut
// or in the two blocks under where she will walk.
function rzmHollowUnder(lv, m0, units) {
  for (let t = 0; t < 3 * units; t++) for (let cr = -1; cr <= 1; cr++) {
    var feet = rzmFeet(m0, t), q0 = rzmCell(m0, t, cr, 0), s = rzmSurface(lv, q0.x, q0.z, m0.top.y); if (s == null) continue
    for (let y = feet - 2; y <= Math.min(feet + 3, s - 1); y++) { var k = rzmKind(lv, { x: q0.x, y: y, z: q0.z }); if (k == 'air' || k == 'fluid') return true }
  }
  return false
}
// The best start near `at`: the direction whose ground runs most level for 9 blocks, clear of water and trees.
// back: how far behind `at` the stair starts, so that it runs toward `at` and is `back` blocks deep right under it. Small pieces of ore
// on the ground lie over their vein, and the vein is some way down (6 to 20 blocks in the test world): a stair sunk ON the sign walks
// away from under it as it drops, a stair begun a little way off passes right beneath.
// avoid: hollows that have already stopped a stair here ([[x, y, z], ...]). A start whose stair would come within the same reach
// of one of them (rzmLineMeets) is not offered again: that stair would be stopped by the same rock.
function rzmLineMeets(m0, avoid) {
  if (!avoid || !avoid.length) return false
  var v = rzmAxes(m0)
  for (let i = 0; i < avoid.length; i++) { var p = avoid[i], rx = Number(p[0]) - m0.top.x, rz = Number(p[2]) - m0.top.z
    var al = rx * v.ax + rz * v.az, cr = Math.abs(rx * v.cx + rz * v.cz)
    if (cr > 5) continue   // the walkway and its post niches are 3 wide, and a cut reaches 4 to each side
    for (let t = Math.max(0, al - 4); t <= al + 4; t++) { var dy = Number(p[1]) - (m0.top.y - t); if (dy >= -4 && dy <= 4) return true }
  }
  return false
}
function rzmSite(lv, at, back, skip, avoid) {
  var best = null
  Object.keys({ north: 1, south: 1, east: 1, west: 1 }).forEach(dir => {
    if (skip && skip[dir]) return
    for (let off = 0; off <= 4; off += 2) {
      var a = RZH_STEP[dir], sx = at.x - (back || 0) * a[0] + (dir == 'north' || dir == 'south' ? off : 0), sz = at.z - (back || 0) * a[2] + (dir == 'east' || dir == 'west' ? off : 0)
      var S = rzmSurface(lv, sx, sz, at.y); if (S == null) continue
      var m0 = { top: { x: sx, y: S, z: sz }, dir: dir }, bad = 0, ok = true
      for (let t = -2; t <= 8 && ok; t++) for (let cr = -1; cr <= 1 && ok; cr++) {
        var q = rzmCell(m0, t, cr, 0), s2 = rzmSurface(lv, q.x, q.z, S)
        if (s2 == null) ok = false; else bad += Math.abs(s2 - S)
      }
      if (!ok || rzmHollowUnder(lv, m0, 4) || rzmLineMeets(m0, avoid)) continue
      if (!best || bad < best.bad) best = { top: m0.top, dir: dir, bad: bad }
    }
  })
  return best
}

// 2026-12-11, the eighth run from empty hands: a vein of over 500 pieces lay 2 to 18 blocks west of her stair all the way down. At
// every landing she felt 20 to 29 pieces of it, none ahead of her and none under her line, and she went on down and on in a straight
// line past it: 72 minutes, 74 supports, no ore. Small pieces on the ground only say roughly where a vein lies; the ore she feels
// through the rock says exactly. When all of it lies off to one side of her line she leaves that stair and sinks a new one beside
// it, the same way round or the other, set over toward the ore and begun far enough back to be at the ore's depth when it comes
// level with it. -> { top, dir, aim, back } or null when no level, dry ground serves.
function rzmReaim(lv, m, tC, crC, yC, sd) {
  var best = null
  for (let extra = 4; extra <= 8 && !best; extra += 2) {
    var shift = sd * Math.max(7, Math.round(Math.abs(crC)) + extra)
    ;[m.dir, RZH_OPP[m.dir]].forEach(dir => {
      var over = rzmCell(m, Math.round(tC), shift, m.top.y), S0 = rzmSurface(lv, over.x, over.z, m.top.y); if (S0 == null) return
      var back = Math.max(4, Math.min(20, S0 - Math.round(yC))), a = RZH_STEP[dir]
      var sx = over.x - back * a[0], sz = over.z - back * a[2], S = rzmSurface(lv, sx, sz, S0); if (S == null) return
      var m0 = { top: { x: sx, y: S, z: sz }, dir: dir }, bad = 0, ok = true
      for (let t = -2; t <= 8 && ok; t++) for (let cr = -1; cr <= 1 && ok; cr++) { var q = rzmCell(m0, t, cr, 0), s2 = rzmSurface(lv, q.x, q.z, S); if (s2 == null) ok = false; else bad += Math.abs(s2 - S) }
      if (ok && !rzmHollowUnder(lv, m0, 4) && (!best || bad < best.bad)) best = { top: m0.top, dir: dir, bad: bad, back: back, aim: { x: over.x, y: Math.round(yC), z: over.z } }
    })
  }
  return best
}
// 2026-12-12, the fourteenth unattended run: six pieces lay under her own stair, behind her and deeper than the stair would ever
// come. She counted them as ore below, went on down to reach them, never met them again, and was 35 blocks deep two hours later.
// A stair cannot turn back under itself. She leaves it and comes at that ore from the side: a new stair at right angles to the
// old line, begun far enough off to be down at the ore's depth three blocks before it, so the tunnel from its foot runs through
// the ore and passes under the old stair with whole rock between. -> { top, dir, aim } or null when no level, dry ground serves.
function rzmReaimAcross(lv, m, at) {
  var v = rzmAxes(m), best = null
  ;[0, 2, -2].forEach(off => {   // straight at the middle of it for choice; two blocks along the old line either way still runs the tunnel through it
    ;[1, -1].forEach(sd => {
      var dir = rzmDirOf(-sd * v.cx, -sd * v.cz); if (!dir) return   // from side sd, heading back toward the old line
      var ax0 = at.x + off * v.ax, az0 = at.z + off * v.az
      var S0 = rzmSurface(lv, ax0 + sd * v.cx * 10, az0 + sd * v.cz * 10, m.top.y); if (S0 == null) return
      var n = Math.max(4, Math.min(26, S0 - (at.y - 1))) + 3
      var sx = ax0 + sd * v.cx * n, sz = az0 + sd * v.cz * n, S = rzmSurface(lv, sx, sz, S0); if (S == null) return
      var m0 = { top: { x: sx, y: S, z: sz }, dir: dir }, bad = 0, ok = true
      // 2026-12-12: a top set in a gully, with banks of loose earth three high either side: she could not get back up to her own top step
      for (let t = -2; t <= 8 && ok; t++) for (let cr = -2; cr <= 2 && ok; cr++) { var q = rzmCell(m0, t, cr, 0), s2 = rzmSurface(lv, q.x, q.z, S); if (s2 == null || Math.abs(s2 - S) > 2) ok = false; else bad += Math.abs(s2 - S) }
      bad += 3 * Math.abs(off)
      if (ok && !rzmHollowUnder(lv, m0, 4) && (!best || bad < best.bad)) best = { top: m0.top, dir: dir, bad: bad, aim: { x: ax0, y: at.y, z: az0 } }
    }) })
  return best
}
function rzmAim(lv, at, names) {   // the middle of the small ore pieces she can see lying round `at`: the best guess at where the vein lies
  var re = new RegExp('^tfc:ore/small_(?:' + names + ')$'), R = 24, sx = 0, sz = 0, n = 0, memo = {}
  for (let dx = -R; dx <= R; dx++) for (let dz = -R; dz <= R; dz++) {
    var x = at.x + dx, z = at.z + dz
    if (!lv.isLoaded(new $HBlockPos(x, at.y, z))) continue
    for (let y = at.y + 10; y >= at.y - 10; y--) { if (!rzhSecHas(lv, x, y, z, re, memo)) { y = (y >> 4) * 16; continue } if (re.test(rzpBlockId(lv, x, y, z))) { sx += x; sz += z; n++; break } }
  }
  return n ? { x: Math.round(sx / n), y: at.y, z: Math.round(sz / n), n: n } : { x: at.x, y: at.y, z: at.z, n: 0 }
}
function rzmSign(c, h, names) {   // the nearest place where she saw small pieces of this ore on the ground (zz_rz_know.js keeps them), or null
  var best = null, bd = 1e18, ok = String(names).split('|'), spent = []
  Object.keys(c.mines || {}).forEach(k => { var q = c.mines[k]; if (q.state == 'worked out' || q.state == 'abandoned') spent.push(q.top) })
  Object.keys(c.signs || {}).forEach(ore => { if (ok.indexOf(String(ore)) < 0) return
    c.signs[ore].forEach(e => { if (spent.some(t => Math.abs(t.x - e.x) + Math.abs(t.z - e.z) < 64)) return   // the same vein as a mine that is done
      var d = Math.pow(e.x - h.getX(), 2) + Math.pow(e.z - h.getZ(), 2); if (d < bd) { bd = d; best = { x: Number(e.x), y: Number(e.y), z: Number(e.z), ore: String(ore) } } }) })
  return best
}

// ---- the work ----
// Is there ore under this level worth a second one, and where does its stair leave? She counts what she found under the floor from
// every place she stood (tunnel and side cuts). The lower tunnel starts seven blocks along from the doorway, so the doorway goes
// where that puts the tunnel under the most of it: at the tunnel's far end with the stair coming back, or at its near end going on.
// -> { rec, n, back, side } or { why }
function rzmLowOre(lv, m) {   // the ore she knows of under this level, deeper than the floor work takes: [{ al, cr }] along and across the mine's line
  var L = m.level, U = Number(L.u), F = rzmP(m, U) - 2, end = Number(L.end), v = rzmAxes(m), ds = m.drifts || [], pts = [], seen = {}, low = []
  for (let u = Math.max(0, U - 2); u <= U; u++) pts.push(rzmCell(m, 3 * u + 2, 0, rzmP(m, u) - 1))   // what she found from the last landings of the stair counts too
  for (let i = 0; i <= end; i++) pts.push(rzmHeadEnd(m, i))
  for (let i = 0; i < ds.length; i++) { var sub = rzmSub(m, ds[i]); for (let k = 0; k <= (ds[i].end == null ? -1 : Number(ds[i].end)); k++) pts.push(rzmHeadEnd(sub, k)) }
  pts.forEach(p => rzmSense(lv, m, 0, p).forEach(q => { var kk = q.x + ',' + q.y + ',' + q.z; if (seen[kk]) return; seen[kk] = 1
    if (q.y >= F - 1 || (m.left && m.left[kk])) return   // the floor and the block under it are taken from above, under low beams (THE FLOOR); a level six down passes beneath them (2026-12-11: a third level cut for 51 pieces, 50 of them in those two rows, came up dry)
    low.push({ al: (q.x - m.top.x) * v.ax + (q.z - m.top.z) * v.az, cr: (q.x - m.top.x) * v.cx + (q.z - m.top.z) * v.cz }) }))
  return low
}
// want: the pieces she still needs for what she is making (0 when she mines for its own sake). 2026-12-15: she found 11 pieces of
// copper 4 under a level that met none, needed 16, and left them for a sign she knew nothing about: known ore under her feet that is
// half or more of what she still needs is worth a stair down, as a player would dig down to it.
function rzmLower(lv, c, m, by, now, want) {
  var L = m.level; if (!L || L.end == null || Number(L.end) < 0) return { why: 'there is no tunnel to leave from' }
  var depth = 0, q0 = m; while (q0 && q0.via) { depth++; q0 = c.mines[q0.via] }
  if (depth >= 2) return { why: 'three levels is as deep as I take one working' }
  var U = Number(L.u), F = rzmP(m, U) - 2, t0 = 3 * U + 3, end = Number(L.end), v = rzmAxes(m), ds = m.drifts || [], low = rzmLowOre(lv, m)
  var lowMin = want > 0 ? Math.min(12, Math.max(4, Math.ceil(want / 2))) : 12
  if (low.length < lowMin) return { why: low.length ? 'only ' + low.length + ' pieces lie under it that I know of' : null, n: low.length }
  var nR = low.filter(q => q.cr > 0).length, nL = low.filter(q => q.cr < 0).length, pref = nR >= nL ? 1 : -1
  var ptA = t0 + 1, ptB = t0 + 2 * end + 1
  var nA = low.filter(q => q.al >= ptA + 5).length, nB = low.filter(q => q.al <= ptB - 5).length   // within her reach of the lower tunnel's first frame, and on from there
  var plans = (nB >= nA ? [[true, ptB], [false, ptA]] : [[false, ptA], [true, ptB]]), pick = null
  if (m.benched) plans = plans.filter(pl => !pl[0])   // the far end lies beyond the floor she took: the stair down leaves from the near end
  plans.forEach(pl => { [pref, -pref].forEach(sd => { if (pick) return
    var lo = pl[0] ? pl[1] - 4 : pl[1] - 1, hi = pl[0] ? pl[1] + 1 : pl[1] + 5   // the columns where the stair is still shallow: no side cut of the upper level may lie there
    if (ds.some(d => Number(d.s) == sd && t0 + 2 * Number(d.v) + 2 >= lo && t0 + 2 * Number(d.v) <= hi)) return
    pick = { back: pl[0], pt: pl[1], sd: sd } }) })
  if (!pick) return { why: 'the side cuts leave no sound rock beside the tunnel for a stair down', n: low.length }
  var top = rzmCell(m, pick.pt + (pick.back ? -1 : 1), 3 * pick.sd, F), n = depth + 2
  var rec = { id: String(rzmRootId(c, m)) + '_L' + n, ore: m.ore, names: m.names, top: top, dir: pick.back ? RZH_OPP[m.dir] : m.dir, state: 'digging', by: by, started: now, units: 0, sensed: null, cuts: 0, supports: 0, log: [],
              via: String(m.id), pt: pick.pt, j: -4, ls: pick.back ? -pick.sd : pick.sd, down: 1, minU: 1, maxU: 5 }
  try { var lb = rzmLowBeam(rec); if (rzmKind(lv, lb.posts[0]) == 'post' && rzmKind(lv, lb.posts[1]) == 'post' && rzmKind(lv, lb.c) == 'air') rec.low = 1 } catch (e) { }
  return { rec: rec, n: low.length, back: pick.back, side: rzmDirOf(pick.sd * v.cx, pick.sd * v.cz), under: pick.back ? nB : nA }
}
function rzmRootId(c, m) { for (let i = 0; i < 6 && m.via && c.mines[m.via]; i++) m = c.mines[m.via]; return m.id }
// 2026-12-11: 26 pieces of ore took six walks home. A vein gives three grades of a mineral, each its own place in her pack; with two
// places free she went home at the third grade, three to five pieces a trip. Once she carries a part-full stack of all three grades
// the next piece has a stack to go on, so one free place is reserve enough (a gem, another mineral), and she goes home when that
// is taken too.
function rzmRoomNeed(h) {
  if (rzpFree(h) < 2) rzhTidy(h)
  var kinds = {}, rx = new RegExp(RZM_OREITEM)
  for (let i = 0; i < h.pack.getContainerSize(); i++) { var st = h.pack.getItem(i); if (!st.isEmpty() && rx.test(rzhId(st)) && st.getCount() < st.getMaxStackSize()) kinds[rzhId(st)] = 1 }
  return Object.keys(kinds).length >= 3 ? 1 : 2
}
function rzmMine(ctx) { rzmAll = ctx.c.mines || null; return ctx.c.mines ? ctx.c.mines[ctx.o.args.mine] : null }
function rzmDepth(m, u) { return 3 * (u + 1) }
function rzmNote(ctx, m, s) { var lg = []; (m.log || []).forEach(x => lg.push(String(x))); lg.push(Math.round(ctx.server.tickCount / 20) + 's ' + ctx.k.name + ': ' + s); while (lg.length > 40) lg.shift(); m.log = lg }
function rzmOnStep(m, h, upto) {   // the step of the mine's walking line she stands on now, or null when she is not in the mine at all
  var best = null, bd = 9
  for (let t = rzmLo(m); t <= upto; t++) { var q = rzmWalk(m, t); if (Math.abs(h.getY() - q.y) > 1.6) continue
    var d = Math.pow(h.getX() - (q.x + 0.5), 2) + Math.pow(h.getZ() - (q.z + 0.5), 2); if (d < bd) { bd = d; best = t } }
  return bd <= 2.6 ? best : null
}
function rzmStand(ctx, m, t, lean) {   // is she standing in column t (leaning toward a side)? if not, walk there. -> true when in place
  var h = ctx.h, o = ctx.o, lo = rzmLo(m), q = rzmWalk(m, t), v = rzmAxes(m)
  if (t <= lo) { var gs = rzmSurface(ctx.lv, q.x, q.z, rzmRoot(m).top.y); if (gs != null) q.y = gs + 1 }   // behind the first step the ground is whatever it is
  var px = q.x + 0.5 + (lean || 0) * v.cx * 0.3, pz = q.z + 0.5 + (lean || 0) * v.cz * 0.3
  var d = Math.sqrt(Math.pow(h.getX() - px, 2) + Math.pow(h.getZ() - pz, 2)), dy = Math.abs(h.getY() - q.y)
  if (d < 0.22 && dy < 0.6) { o.walkN = 0; o.walkBest = null; return true }
  // 2026-12-11: back from hauling ore home she walked to the spot on the grass ABOVE step 14 and stood there (a walk across the land
  // ends over the place, not in it). A mine is entered by its mouth and walked down: so the way left is counted along the stair.
  var near = d < 1.6 && dy < 1.3, s = near ? t : rzmOnStep(m, h, Math.max(t, lo + 1) + 8), mouth = rzmWalk(m, lo + 1)
  var par = rzmPar(m)
  if (par && !near && s == null) {   // further along the main tunnel than where this cut leaves it: back along the tunnel to the corner
    var ps = rzmOnStep(par, h, Number(m.pt) + 2 * RZM.MAX_HEAD + 4)
    if (ps != null && ps > m.pt) { rzmStand(ctx, par, Number(m.pt), 0); return false }
  }
  var dm = Math.sqrt(Math.pow(h.getX() - (mouth.x + 0.5), 2) + Math.pow(h.getZ() - (mouth.z + 0.5), 2))
  var left = near ? d + dy : s != null ? 2 + Math.abs(t - s) : 100 + dm
  if (o.walkBest == null || left < o.walkBest - 0.4) { o.walkBest = left; o.walkN = 0 }   // still getting closer: no hurry
  o.walkN = (o.walkN || 0) + 1
  // 2026-12-11, twice in one evening a miner stopped with "I can't get to my place": one at her new stair site, twelve blocks off up
  // a river bank, one in a doorway two clear blocks from where she had to stand. Twelve seconds without getting nearer was all the
  // patience there was, and nothing else was tried. Out on the land the way may be long round, so she gets longer and the
  // far-walk (which finds its own way) takes over when the plain walk does not move her; in the mine, a few level blocks that the
  // path-walk will not take her over are stepped straight, as a player would.
  o.walkLim = (s == null && !near) ? 150 : 40
  if (o.walkN > o.walkLim) { try { console.log('[rzstand] ' + ctx.k.name + ': not getting to step ' + t + ' of ' + m.id + ' at ' + [q.x, q.y, q.z] + ': she is at ' + [h.getX().toFixed(1), h.getY().toFixed(1), h.getZ().toFixed(1)] + ', on step ' + s + ', left ' + Number(left).toFixed(1) + ', best ' + o.walkBest + ', nav done ' + h.getNavigation().isDone()) } catch (e) { } o.walkBest = null; return false }
  var nav = h.getNavigation()
  if (!near && s != null && o.walkN > 12 && d < 3.6 && dy < 1.3) { nav.stop(); try { h.getMoveControl().setWantedPosition(px, q.y, pz, 0.6) } catch (e) { } return false }
  if (near) { try { h.getMoveControl().setWantedPosition(px, q.y, pz, 0.6) } catch (e) { nav.moveTo(px, q.y, pz, 0.6) } }   // a step or a lean: straight there
  else if (o.walkN % 6 == 1) {
    if (s == null) {   // not in the mine: to its mouth first
      if (dm > 24 || o.walkN > 12) { try { rzhAct(ctx.server, { a: 'journey', h: ctx.id, x: mouth.x, y: mouth.y, z: mouth.z }) } catch (e) { } } else nav.moveTo(mouth.x + 0.5, mouth.y, mouth.z + 0.5, 1.0)
    } else {   // in it: along the walking line, a few steps at a time (a far-off spot deep under her is no path to a walker)
      var nt = Math.abs(t - s) <= 6 ? t : s + (t > s ? 6 : -6), w = rzmWalk(m, nt)
      if (nt == t) nav.moveTo(px, q.y, pz, 1.0); else nav.moveTo(w.x + 0.5, w.y, w.z + 0.5, 1.0)
    }
  }
  return false
}
function rzmHold(ctx, tool) {   // -> true if she now holds (or does not need) the tool
  if (!tool) return true
  var re = tool == 'pickaxe' ? '~/pickaxe/' : tool == 'shovel' ? '~/shovel/' : '~/axe/'
  try { rzhAct(ctx.server, { a: 'hold', h: ctx.id, item: re }); return true } catch (e) { return false }
}
function rzmFailed(o, c, why) {   // count a failure at a cell; -> how many now
  var k = c.x + ',' + c.y + ',' + c.z; o.cellFails = o.cellFails || {}; o.cellFails[k] = (o.cellFails[k] || 0) + 1; o.lastWhy = String(why); return o.cellFails[k]
}

// One step of mining: look, find the first thing not as designed, do it. -> a driver result (zz_rz_orders.js)
function rzmWork(ctx, m) {
  var lv = ctx.lv, h = ctx.h, o = ctx.o, server = ctx.server, id = ctx.id
  if (o.digging) {   // the cut she started last time: sweep up what fell from it
    var dc = o.digging; o.digging = null
    try { rzhAct(server, { a: 'pickup', h: id, r: 4, item: '^tfc:(ore/|gem/|powder/)|^[a-z_0-9]+:wood/support/' }) } catch (e) { }   // not the loose rock: it filled her pack in one stair. Supports, yes: a temporary beam comes back to her
    if (rzmKind(lv, dc) == 'solid' && !o.dugOnce) { }   // something fell into the cut: the next look finds it
  }
  var task = rzmNext(lv, m)
  o.task = task.act + (task.c ? ' ' + [task.c.x, task.c.y, task.c.z].join(',') : '')
  if (task.act == 'deep' && m.down) return { giveup: 'the stair went ' + rzmDepth(m, Number(m.maxU)) + ' blocks under the level above and met no more ' + m.ore }
  if (task.act == 'deep') { var dd = rzmDepth(m, Math.max(0, Number(m.units || 1) - 1))
    return { done: 'I went ' + dd + ' blocks down and found no ' + m.ore + '. I\'m stopping here: the stair is sound, the ' + m.ore + ' is somewhere else.', dud: 'the stair went ' + dd + ' blocks down and met no ' + m.ore } }
  if (task.act == 'out') return { out: true }
  var dr = task.drift != null ? m.drifts[task.drift] : null, wm = dr ? rzmSub(m, dr) : m
  if (task.act == 'side') {   // the tunnel is out: is there ore beside it worth a cut?
    var sp = rzmSidePlan(lv, m)
    if (!sp) { m.sideDone = true; return { wait: 2 } }
    var dl = []; (m.drifts || []).forEach(x => dl.push(x)); dl.push({ v: sp.v, s: sp.s, n: sp.n, sensed: null, dry: 0, end: null }); m.drifts = dl
    var sdir = rzmSub(m, sp).dir, stp = 3 * m.level.u + 3 + 2 * sp.v + 1
    rzmNote(ctx, m, 'side cut ' + dl.length + ' to the ' + sdir + ' from step ' + stp + ': ' + sp.n + ' ore in its way')
    ctx.say((dl.length == 1 ? 'The tunnel has given what it can. ' : '') + 'There is more ' + m.ore + ' beside it: ' + sp.n + ' pieces I know of to the ' + sdir + ', ' + (stp - 3 * m.level.u - 2) + ' blocks along. I\'ll open a framed side cut to them.')
    return { wait: 3 }
  }
  if (task.bench && !m.benchSaid) { m.benchSaid = 1; rzmNote(ctx, m, 'the floor: ore in it and under it, taken from above under low beams')
    ctx.say('There is ' + m.ore + ' in the floor of this level and just under it. I\'ll take it from above, two blocks deep, the way Milk showed me: a low beam across the tunnel first, then the floor in front of it, working back toward the stair so I never cross what I\'ve dug.') }
  if (task.act == 'void') {
    var vc = [task.c.x, task.c.y, task.c.z]
    rzmNote(ctx, m, 'a hollow under the way at ' + vc + (dr ? ', in side cut ' + (task.drift + 1) : m.level ? ', ahead of the tunnel' : ', under the stair'))
    if (dr) { dr.end = task.head - 1; dr.hollow = vc; return { wait: 2 } }
    if (m.level && task.head != null) { m.level.end = task.head - 1; m.level.hollow = vc; return { wait: 2 } }
    if (m.down) return { giveup: 'it broke into a hollow at ' + vc.join(' ') + ', and there is no floor to carry the stair on' }
    return { blocked: 'the stair has broken into a hollow ' + (rzmRoot(m).top.y - task.c.y) + ' blocks down (' + vc.join(' ') + '), and there is no floor to carry it on',
             dud: 'the stair broke into a hollow ' + (rzmRoot(m).top.y - task.c.y) + ' blocks down, with no floor to carry it on', hollow: vc }
  }
  if (dr && task.what) task.what = String(task.what).replace('the tunnel', 'the side cut').replace('a tunnel post', 'a side cut post')
  if (task.act == 'unsafe' && task.near) {   // rock that could start a collapse, within the game's reach of this cut (rzmLooseNear): the way ends short of it
    var nr = [task.near.x, task.near.y, task.near.z], cutAt = [task.c.x, task.c.y, task.c.z], dn = rzmRoot(m).top.y - task.c.y
    rzmNote(ctx, m, 'loose rock over a hollow at ' + nr + ', within reach of the cut at ' + cutAt + (dr ? ', in side cut ' + (task.drift + 1) : m.level && task.head != null ? ', at the tunnel head' : ', in the stair'))
    if (dr && task.head != null && !task.bench) { dr.end = task.head - 1; dr.loose = nr; return { wait: 2 } }
    if (m.level && task.head != null && !task.bench) { m.level.end = task.head - 1; m.level.loose = nr; return { wait: 2 } }
    if (m.down && !m.level) return { giveup: 'rock hangs loose over a hollow at ' + nr.join(' ') + ', within reach of its next cut, and a fall that starts there does not stop at beams' }
    return { blocked: 'there is rock hanging loose over a hollow at ' + nr.join(' ') + ', ' + dn + ' blocks down and within reach of my next cut. A fall that starts there does not stop at beams, so I will not cut this near it',
             dud: !m.level && !m.down ? 'the stair came within reach of rock hanging loose over a hollow, ' + dn + ' blocks down, and a fall that starts there does not stop at beams' : null, hollow: nr }
  }
  if (dr && (task.act == 'flood' || task.act == 'unsafe')) {   // a side cut ends short of water, and short of ground no beam holds: the mine goes on
    rzmNote(ctx, m, (task.act == 'flood' ? 'water' : 'ground not held') + ' in side cut ' + (task.drift + 1) + ' at ' + [task.c.x, task.c.y, task.c.z])
    dr.end = task.head - 1; if (task.act == 'flood') dr.wet = [task.c.x, task.c.y, task.c.z]; else dr.unheld = [task.c.x, task.c.y, task.c.z]
    return { wait: 2 }
  }
  if (task.act == 'flood' && m.level && task.head != null) {   // water ahead of the tunnel: the tunnel ends short of it, the mine goes on being a mine
    rzmNote(ctx, m, 'water ahead of the tunnel at ' + [task.c.x, task.c.y, task.c.z]); m.level.end = task.head - 1; m.level.wet = [task.c.x, task.c.y, task.c.z]; return { wait: 2 }
  }
  if (m.down && !m.level && (task.act == 'flood' || task.act == 'unsafe')) {   // the stair to a lower level ends here: the level above stands as it is
    rzmNote(ctx, m, (task.act == 'flood' ? 'water at ' : 'not held: ') + [task.c.x, task.c.y, task.c.z])
    return { giveup: task.act == 'flood' ? 'there is water in its way at ' + [task.c.x, task.c.y, task.c.z].join(' ') + ', and I won\'t cut into water' : 'the ground over ' + [task.c.x, task.c.y, task.c.z].join(' ') + ' is not held by any beam, so I won\'t cut under it' }
  }
  if (task.act == 'flood') { rzmNote(ctx, m, 'water at ' + [task.c.x, task.c.y, task.c.z]); return { blocked: 'there is water in the way ' + (rzmRoot(m).top.y - task.c.y) + ' blocks down (' + [task.c.x, task.c.y, task.c.z].join(' ') + '). I won\'t cut into it', dud: !m.level && !m.down ? 'there is water in the way of the stair ' + (rzmRoot(m).top.y - task.c.y) + ' blocks down, and I will not cut into water' : null } }
  if (task.act == 'unsafe') { rzmNote(ctx, m, 'not held: ' + [task.c.x, task.c.y, task.c.z]); return { blocked: 'the ground over ' + [task.c.x, task.c.y, task.c.z].join(' ') + ' (' + task.what + ') is not held by any beam, so I won\'t cut under it', dud: !m.level && !m.down ? 'the ground over the stair at ' + [task.c.x, task.c.y, task.c.z].join(' ') + ' is not held by any beam, and I will not cut under it' : null } }
  if (task.act == 'sense' && task.v != null) {   // the end of a tunnel unit: is there ore she can get by going on?
    var L = dr || m.level, F = rzmP(m, m.level.u) - 2, v2 = rzmAxes(wm), e0 = rzmHeadEnd(wm, task.v)
    // 2026-12-12 (found with the made-up world, tests/minetest.js): a tunnel stopped four blocks long with ore in its floor two
    // blocks further on. Only ore in the walls and roof counted as a reason to go on; what the next frames take out of the floor
    // beside her feet, and what the low beams take from the floor and under it afterwards, did not. Now it counts whatever the
    // next three frames and their floor work are laid out to take: the design itself is asked, so the two cannot drift apart.
    var later = {}, vTop = (dr ? RZM.MAX_SIDE : RZM.MAX_HEAD) - 1, vKeep = dr ? 1 : RZM.BENCH_KEEP
    for (let vq = task.v + 1; vq <= Math.min(task.v + 3, vTop); vq++) {
      rzmHeadUnit(wm, vq).forEach(el => { if (el.k == 'ore') later[el.c.x + ',' + el.c.y + ',' + el.c.z] = 1 })
      if (vq >= vKeep) rzmBenchEls(wm, vq).cut.forEach(el => { if (el.k == 'ore') later[el.c.x + ',' + el.c.y + ',' + el.c.z] = 1 })
    }
    var all = rzmSense(lv, m, 0, e0), on = all.filter(q => { var al = (q.x - e0.x) * v2.ax + (q.z - e0.z) * v2.az, cr = (q.x - e0.x) * v2.cx + (q.z - e0.z) * v2.cz; return (al > 0 && Math.abs(cr) <= 2 && q.y >= F + 1 && q.y <= F + 4) || !!later[q.x + ',' + q.y + ',' + q.z] })
    L.sensed = task.v; L.len = 2 * (task.v + 1); L.near = all.length
    L.dry = on.length ? 0 : (Number(L.dry) || 0) + 1
    if (L.dry >= 2 || task.v >= (dr ? RZM.MAX_SIDE : RZM.MAX_HEAD) - 1) L.end = task.v
    rzmNote(ctx, m, (dr ? 'side cut ' + (task.drift + 1) + ' ' : 'tunnel ') + L.len + ' long: ' + on.length + ' ore ahead in reach, ' + all.length + ' near')
    return { wait: 3 }
  }
  if (task.act == 'sense') {
    var hits = rzmSense(lv, m, task.u); m.sensed = task.u; m.units = task.u + 1
    if (!hits.length && m.found && !m.down && task.u >= Number(m.found.unit) + 2) {   // 2026-12-12: she had found ore and then met none for 30 blocks more
      rzmNote(ctx, m, 'no ore for two frames past where I found it: the stair stops here, ' + rzmDepth(m, task.u) + ' deep')
      m.level = { u: task.u, sensed: null, dry: 0, end: null }
      return { found: true, lost: true }
    }
    if (!hits.length) { ctx.m.doing = 'mining for ' + m.ore + ': ' + (m.down ? 'lower ' : '') + 'stair ' + rzmDepth(m, task.u) + ' deep, no ore yet'; return { wait: 5 } }
    if (!m.found) rzmNote(ctx, m, 'found ' + hits[0].id + ' x' + hits.length + ' from unit ' + task.u)
    m.found = { x: hits[0].x, y: hits[0].y, z: hits[0].z, id: hits[0].id, n: hits.length, unit: task.u }; m.state = 'found'
    // Where the stair levels off (first test, 2026-12-11: she levelled at the first piece she sensed, 6 down, with 73 blocks of ore just
    // under the floor and none in the tunnel's way). She counts what a tunnel from here would meet (ahead, within 2 either side, floor to
    // roof) against what lies under the floor: while there is ore below, and the tunnel's share is thin, the stair goes on down
    // through the vein (taking what shows in its walls). It levels off on a rich band, or at the bottom of the ore.
    var F0 = rzmP(m, task.u) - 2, v3 = rzmAxes(m), ft = rzmCell(m, 3 * task.u + 2, 0, F0 + 1), onb = 0, below = 0
    hits.forEach(q => { var al = (q.x - ft.x) * v3.ax + (q.z - ft.z) * v3.az, cr = (q.x - ft.x) * v3.cx + (q.z - ft.z) * v3.cz
      if (q.y <= F0) below++; else if (al > 0 && Math.abs(cr) <= 2 && q.y <= F0 + 4) onb++ })
    // 2026-12-12: ore below is a reason to go on down only where going on comes to it. A level k frames further down starts 3k
    // blocks on and 3k lower: a piece is in its reach when it lies ahead of that foot, no deeper than the block under that floor.
    // Anything else at or under this floor she has passed: it lies behind her or under the stair, and every step takes her further
    // from it. Of the passed pieces, those with five blocks of rock or more between them and the stair can be come at from the side.
    var past = [], deepPast = []
    hits.forEach(q => { if (q.y > F0) return
      var al = (q.x - ft.x) * v3.ax + (q.z - ft.z) * v3.az, cr = (q.x - ft.x) * v3.cx + (q.z - ft.z) * v3.cz, dy = F0 - q.y, can = false
      if (Math.abs(cr) <= 1 && al >= 1 && dy >= al - 3 && dy <= al) can = true   // the stair itself cuts through it
      for (let k = 1; !can && 3 * k + 1 <= al; k++) if (dy <= 3 * k + 1) can = true
      if (can) return
      past.push(q); if (al > 0 || dy - al >= 5) deepPast.push(q) })
    var reachN = below - past.length   // below itself is weighed as it always was: a thick body under her takes the stair down as before
    rzmNote(ctx, m, 'stair ' + rzmDepth(m, task.u) + ' deep: ' + hits.length + ' ore near, ' + onb + ' in a tunnel\'s way, ' + below + ' below' + (past.length ? ', ' + past.length + ' of them passed (behind me or under the stair)' : ''))
    var line = 0, sR = 0, sL = 0, sal = 0, scr = 0, sy = 0
    hits.forEach(q => { var al = (q.x - ft.x) * v3.ax + (q.z - ft.z) * v3.az, cr = (q.x - ft.x) * v3.cx + (q.z - ft.z) * v3.cz
      if (Math.abs(cr) <= 2 && al >= 0) line++; if (cr > 0) sR++; else if (cr < 0) sL++; sal += al; scr += cr; sy += q.y })
    if (!m.down && line == 0 && hits.length >= 6 && Math.max(sR, sL) >= 0.8 * hits.length && (o.args.reaims || 0) < 2) {
      var sd = sR >= sL ? 1 : -1, nh = hits.length, re = rzmReaim(lv, m, 3 * task.u + 2 + sal / nh, scr / nh, sy / nh, sd)
      rzmNote(ctx, m, 'all ' + nh + ' pieces lie off to the ' + rzmDirOf(sd * v3.cx, sd * v3.cz) + ', none ahead or under the line' + (re ? ': a new stair at ' + [re.top.x, re.top.z] + ' going ' + re.dir : ': no ground for a new stair, going on'))
      if (re) return { aside: re, n: nh, side: rzmDirOf(sd * v3.cx, sd * v3.cz) }
    }
    // 2026-12-12 (made-up veins, tests/veins.js): a flat vein of 539 pieces lay behind and under her stair, whose foot was at its
    // far edge. Fourteen pieces were still in reach of going down, so she went down for them, came out under the vein, and the
    // order ended with 7 pieces. "None in reach" was too strict: when what she has passed is five times what going on would
    // come to, the vein is behind her, and she comes at it from the side.
    if (!m.down && onb < 3 && deepPast.length >= 4 && deepPast.length >= 5 * Math.max(0, reachN) && (o.args.reaims || 0) < 2) {
      var px = 0, py = 0, pz = 0; deepPast.forEach(q => { px += q.x; py += q.y; pz += q.z })
      var pn = deepPast.length, pat = { x: Math.round(px / pn), y: Math.round(py / pn), z: Math.round(pz / pn) }, ra = rzmReaimAcross(lv, m, pat)
      rzmNote(ctx, m, pn + ' pieces passed, round ' + [pat.x, pat.y, pat.z] + (ra ? ': a new stair at ' + [ra.top.x, ra.top.z] + ' going ' + ra.dir + ', to come at them from the side' : ': no ground for a stair from the side, levelling here'))
      if (ra) return { aside: ra, n: pn, across: true, down: rzmRoot(m).top.y - pat.y, reach: Math.max(0, reachN) }
    }
    // 2026-12-11: a thick body (184 pieces near, 21 in a tunnel's way, 106 still below at 12 deep) kept her stepping down past good ore:
    // a dozen pieces in the tunnel's way is a level worth running, whatever lies deeper
    // a lower level lies at least six blocks under the one above, so three blocks of rock stay between them
    if (m.down && task.u < (m.minU != null ? Number(m.minU) : 1)) { ctx.m.doing = 'mining for ' + m.ore + ': taking the lower stair down'; return { deeper: true } }
    if (reachN > 0 && !(onb >= 12 || (onb >= 3 && below <= 2 * onb)) && task.u < (m.maxU != null ? Number(m.maxU) : RZM.MAX_UNITS - 1)) {
      ctx.m.doing = 'mining for ' + m.ore + ': ore close below, taking the stair down to it'; return { deeper: true }
    }
    m.level = { u: task.u, sensed: null, dry: 0, end: null }
    return { found: true }
  }
  // tools and timber before the walk
  if (task.act == 'dig') {
    var tool = rzmKind(lv, task.c) == 'soft' ? null : rzmTool(lv, task.c)
    if (tool && !rzmHold(ctx, tool)) {   // she makes what she lacks (zz_rz_know.js); earth can be cut by hand if a shovel will not come
      if (tool == 'pickaxe') return { need: 'pickaxe' }
      if (tool == 'shovel' && !o.noShovel) return { need: 'shovel' }
    }
  } else if (rzpCount(h, RZM_SUPPORT) < 1) return { need: 'supports' }
  // 2026-12-12: loose earth slid into the top step of a new stair while she stood two steps down. To cut it she had to stand ON
  // that step, could not, and the order ended with the block three blocks from her hands. A cut she cannot get to her place for
  // is made from where she stands when it is within her reach, as anyone would.
  var inPlace = rzmStand(ctx, wm, task.stand, task.lean)
  if (!inPlace && task.act == 'dig' && (o.walkN || 0) > (o.walkLim || 40)
      && Math.sqrt(Math.pow(h.getX() - (task.c.x + 0.5), 2) + Math.pow(h.getY() + 1.5 - (task.c.y + 0.5), 2) + Math.pow(h.getZ() - (task.c.z + 0.5), 2)) <= 4.2) {
    o.walkN = 0; inPlace = true; rzmNote(ctx, m, 'cut ' + [task.c.x, task.c.y, task.c.z] + ' from where I stood: I could not get to step ' + task.stand)
  }
  if (!inPlace) {
    if ((o.walkN || 0) > (o.walkLim || 40)) { o.walkN = 0; return { blocked: 'I can\'t get to my place in the ' + (dr ? 'side cut' : 'stair') + ' (step ' + task.stand + ') to work on ' + task.what } }
    ctx.m.doing = 'mining for ' + m.ore + ': going to ' + (dr ? 'the side cut, step ' + (task.stand - 2) : m.down && task.stand < 0 ? 'the doorway to the lower stair' : (m.down ? 'the lower stair, step ' : 'step ') + task.stand)
    return { wait: 6 }
  }
  h.getNavigation().stop()
  if (task.act == 'dig') {
    var r
    try { r = rzhAct(server, { a: 'dig', h: id, x: task.c.x, y: task.c.y, z: task.c.z }) } catch (e) { r = { error: String(e) } }
    if (r && r.error && task.ore) { (m.left = m.left || {})[task.c.x + ',' + task.c.y + ',' + task.c.z] = 1; return { wait: 3 } }   // ore she cannot get at stays where it is
    if (r && r.error && task.way) { m.left = m.left || {}; task.way.forEach(q => { m.left[q.x + ',' + q.y + ',' + q.z] = 1 }); return { wait: 3 } }
    if (r && r.error) { if (rzmFailed(o, task.c, r.error) >= 3) return { blocked: 'I can\'t cut ' + [task.c.x, task.c.y, task.c.z].join(' ') + ' (' + r.error + ')' }; return { wait: 10 } }
    o.digging = task.c
    if (task.untemp) { m.supports = Math.max(0, (m.supports || 0) - 1); rzmNote(ctx, m, 'temporary low beam taken out: the stair\'s first frame stands')
      ctx.say('The stair\'s own frame stands, so the low beam comes out again.'); ctx.m.doing = 'mining for ' + m.ore + ': taking the temporary low beam out again'; return { wait: 3 } }
    m.cuts = (m.cuts || 0) + 1; if (task.ore) m.oreCuts = (m.oreCuts || 0) + 1
    if (task.bench) { m.benchCuts = (m.benchCuts || 0) + 1; if (task.drift == null) m.benched = 1 }
    ctx.m.doing = 'mining for ' + m.ore + ': cutting ' + task.what + ', ' + (rzmRoot(m).top.y - task.c.y) + ' down'
    return { wait: 3 }
  }
  var req = { a: 'place', h: id, x: task.c.x, y: task.c.y, z: task.c.z, item: '~' + RZM_SUPPORT, against: task.act == 'post' ? 'down' : task.against }, pr
  try { pr = rzhAct(server, req) } catch (e) { pr = { error: String(e) } }
  var now = rzmKind(lv, task.c), want = task.act == 'post' ? 'post' : 'beam'
  if (now == want && task.temp && !m.lowSaid) { m.lowSaid = 1; rzmNote(ctx, m, 'temporary low beam at ' + [task.c.x, task.c.y, task.c.z])
    ctx.say('Nothing holds the rock at floor level where this stair starts. I\'ve laid a low beam between two of the tunnel\'s posts, the way Milk showed me: it holds the ground two blocks under it. I\'ll cut the stair\'s first frame beneath it, then take it out again.') }
  if (now == want) { m.supports = (m.supports || 0) + 1; ctx.m.doing = 'mining for ' + m.ore + ': setting ' + task.what + ', ' + (rzmRoot(m).top.y - task.c.y) + ' down'; return { wait: 4 } }
  var why = pr && pr.error ? pr.error : 'it came out as ' + now
  if (task.bench) { if (rzmFailed(o, task.c, why) >= 3) { (m.benchSkip = m.benchSkip || {})[task.bench] = 1; rzmNote(ctx, m, 'a low beam would not go in at ' + [task.c.x, task.c.y, task.c.z] + ' (' + why + '): that part of the floor stays') } return { wait: 6 } }
  if (task.temp && rzmFailed(o, task.c, why) >= 3) { m.low = 0; rzmNote(ctx, m, 'the low beam would not go in (' + why + '): a head frame instead'); return { wait: 2 } }
  // 2026-12-15, Job 5: a lower post at 989 55 979 had nothing solid under it to stand on, and the whole mine order ended there, with
  // seven other places known where copper lay. A player who cannot make a place safe leaves it and digs at the next one (rzmDud: two
  // such places in one order, then she says so). Not when she was told to dig here.
  if (rzmFailed(o, task.c, why) >= 4) { var nset = 'I can\'t set ' + task.what + ' at ' + [task.c.x, task.c.y, task.c.z].join(' ') + ' (' + why + ')'
    if (rzmDud(ctx, m, nset)) return { wait: 3 }
    return { blocked: nset } }
  return { wait: 10 }
}

// ---- the order ----
RZO_PATTERNS.push(
  [/^(?:go )?(?:mine|mining|dig)(?: for| up| out| some| the| me)* (?!a |the |an )([a-z_ ]+?)( here| there| right here)?$/, 'mine', m => ({ what: m[1], here: !!m[2] })],
  [/^(?:dig|start|make|build|sink)(?: me| us)? (?:a |the |an )?(?:mine|mineshaft|mindshaft|mine shaft|shaft)( here| there| right here)?(?: for (.+))?$/, 'mine', m => ({ what: m[2] || 'copper', here: true })],
  [/^(?:go )?(?:mine|mining)( here| there)?$/, 'mine', m => ({ what: 'copper', here: !!m[1] })]
)
RZO_HELP.push('mine copper here')

RZO_VERBS.mine = {
  check: ctx => {
    var a = ctx.o.args, ore = rzmOre(a.what)
    if (!ore) return 'I don\'t know an ore called "' + a.what + '". I know: ' + Object.keys(RZM_ORES).join(', ') + '.'
    a.ore = ore.label; a.names = ore.names
    var c = ctx.c; c.mines = c.mines || {}
    var mine = null
    Object.keys(c.mines).forEach(k => { var q = c.mines[k]; if (String(q.ore) == ore.label && q.state != 'abandoned' && (q.state != 'worked out' || (q.level && q.level.near && !q.sideDone)) && !(a.here && ctx.o.at && Math.abs(q.top.x - ctx.o.at.x) + Math.abs(q.top.z - ctx.o.at.z) > 24)) mine = q })
    if (mine) { a.mine = String(mine.id); a.resumed = true; return null }
    var at = null, why = ''
    if (a.here && ctx.o.at) { at = ctx.o.at; why = 'where you stand' }
    if (!at) { var kre = new RegExp('^ore nugget: (' + ore.names + ')$'), bd = 1e18
      Object.keys(c.known || {}).forEach(kk => { if (!kre.test(kk)) return; var q = c.known[kk], d = Math.pow(q.x - ctx.h.getX(), 2) + Math.pow(q.z - ctx.h.getZ(), 2); if (d < bd) { bd = d; at = { x: Number(q.x), y: Number(q.y), z: Number(q.z) }; why = 'where ' + kk.replace('ore nugget: ', '').replace(/_/g, ' ') + ' nuggets lie on the ground' } }) }
    if (!at) { var sg = rzmSign(c, ctx.h, ore.names); if (sg) { at = sg; why = 'where ' + sg.ore.replace(/_/g, ' ') + ' lay on the ground' } }
    if (!at) { a.search = true; return null }   // nowhere known: she goes and looks for it (small pieces on the ground mark a vein)
    if (!(a.here && ctx.o.at)) { a.far = at; a.why = why; return null }   // she chooses the spot when she stands there and can see how the pieces lie
    var site = rzmSite(ctx.lv, at)
    if (!site) return 'I can\'t find level, dry ground for a stair near ' + [at.x, at.z].join(' ') + '.'
    a.site = site; a.why = why
    return null
  },
  start: ctx => {
    var a = ctx.o.args, c = ctx.c
    if (a.resumed) { ctx.say('Back to the ' + a.ore + ' mine.'); return }
    if (a.search) { ctx.say('I\'ll mine ' + a.ore + '. I don\'t know where any lies yet, so first I\'ll look for small pieces of it on the ground: they mark a vein underneath.'); return }
    ctx.say('I\'ll mine ' + a.ore + ': a stair down ' + a.why + '. I\'ll frame it as I go and tell you what I find.')
  },
  step: (ctx, res) => {
    var o = ctx.o, a = o.args, c = ctx.c, h = ctx.h, lv = ctx.lv
    // her kit first: a pickaxe. One from the stores if there is one; else she makes it herself, from nothing if she must (zz_rz_know.js)
    if (!o.kit) {
      if (rzpCount(h, '/pickaxe/') < 1) {
        var pk = rzcWith(ctx.board, () => rzcFindIn0(ctx.server, '/pickaxe/'))
        if (pk && (o.pickTries || 0) < 2) { o.pickTries = (o.pickTries || 0) + 1; return { run: 'col_fetch', vars: { at: { x: pk.x, y: pk.y, z: pk.z }, item: '~/pickaxe/', n: 1 }, doing: 'fetching a pickaxe for the mine' } }
        if (!o.saidPick) { o.saidPick = true; ctx.say('I have no pickaxe, and rock needs one. I\'ll make one first.') }
        var np = rzkToward(ctx, res, (o.pickSt = o.pickSt || {}), rzkWantRe(RZK_NAMES.pickaxe, 'pickaxe'), 'pickaxe', 1, 'getting ready to mine ' + a.ore + ': a pickaxe', RZM_KEEP)
        if (!np.have) return np
      }
      o.kit = true; o.fails = 0; o.stage = null
    }
    // where: a place she knows of, or she walks the land round home until she sees a sign of it
    if (!a.mine && !a.site && !a.far) {
      var sg = rzmSign(c, h, a.names)
      if (sg) { a.far = { x: sg.x, y: sg.y, z: sg.z }; a.why = 'where ' + sg.ore.replace(/_/g, ' ') + ' lay on the ground'; ctx.say('There was ' + sg.ore.replace(/_/g, ' ') + ' on the ground at ' + [sg.x, sg.z].join(' ') + '. I\'ll sink the stair there.') }
      else {
        var cell = rzkNextCell(c, h)
        // 2026-12-12 (made-up ground with caves): she took 41 pieces on her way down, had to leave the place for loose rock, and
        // ended the order saying the ground "gave no copper" with the 41 still in her pack. What she got goes home and is said.
        if (!cell && a.dudAt) { var carry = rzpCount(h, RZM_OREITEM)
          if (carry > 0 && !o.endHaul) { o.endHaul = 1; a.got = (a.got || 0) + carry; var hm0 = c.places && c.places.home ? c.places.home : c.center
            return { run: 'k_stash', vars: { home: hm0, item: '~' + RZM_HAUL }, doing: 'carrying ' + carry + ' pieces of ' + a.ore + ' ore home' } }
          if ((a.got || 0) > 0) return { done: 'I got ' + a.got + ' pieces of ' + a.ore + ' ore from the ground at ' + a.dudAt + ' and could reach no more of it there: ' + (a.dudWhy || 'the way was stopped') + '. ' + (carry > 0 ? 'I still carry ' + carry + ' of them. ' : 'They are at home. ') + 'I walked all the land within ' + RZK.RINGS * RZK.GRID + ' blocks of home and saw no other sign of ' + a.ore + ' on the ground.' } }
        if (!cell) return { blocked: (a.dudAt ? 'The ground I tried at ' + a.dudAt + ' gave no ' + a.ore + ', and ' : '') + 'I walked all the land within ' + RZK.RINGS * RZK.GRID + ' blocks of home and saw no ' + (a.dudAt ? 'other ' : '') + 'sign of ' + a.ore + ' on the ground. Stand where I should dig and say "' + ctx.k.name + ', mine ' + a.ore + ' here"' }
        ;(c.explored = c.explored || {})[cell.key] = ctx.server.tickCount
        return { run: 'k_explore', vars: { to: cell }, doing: 'looking for signs of ' + a.ore + ' on the ground' }
      }
    }
    // the site, once she can see it
    if (!a.mine) {
      if (!a.site) {
        if (rzoDist(h, a.far) > 6 && (o.n || 0) < 6) { o.n = (o.n || 0) + 1; return { run: 'ord_goto', vars: { to: a.far }, doing: 'walking to where the ' + a.ore + ' was seen' } }
        var aim = rzmAim(lv, a.far, a.names)
        a.site = rzmSite(lv, aim, 8) || rzmSite(lv, aim, 4) || rzmSite(lv, aim, 0) || rzmSite(lv, a.far, 0)
        // 2026-12-12, unattended run seventeen: pickaxe made in 29 minutes, then the one sign she walked to had no level, dry
        // ground right at it and the whole order ended there. A player looks a little to each side, and failing that goes
        // on to the next sign. She tries ten blocks to each side; then she strikes the sign off and looks on.
        // 2026-12-12, run twenty-six: a cap of three struck signs ended the order at the fourth, on broken hill country, with land
        // still unwalked. A player keeps looking: struck signs are never gone back to, and the search ends when the land is walked.
        if (!a.site && !a.here) { var wd = [[10, 0], [-10, 0], [0, 10], [0, -10]]
          for (let wi = 0; wi < wd.length && !a.site; wi++) { var p2 = { x: aim.x + wd[wi][0], y: aim.y, z: aim.z + wd[wi][1] }; a.site = rzmSite(lv, p2, 8) || rzmSite(lv, p2, 4) } }
        if (!a.site && !a.here) {
          a.noSite = (a.noSite || 0) + 1
          var stub = rzmNewMine(a.ore, a.names, { top: { x: a.far.x, y: a.far.y, z: a.far.z }, dir: 'north' }, null, false, o.by, ctx.server.tickCount)
          stub.id = 'nosite_' + stub.id; stub.state = 'abandoned'; stub.log = ['no level, dry ground for a stair here or ten blocks to any side']
          c.mines = c.mines || {}; c.mines[stub.id] = stub
          ctx.say('I can find no level, dry ground for a stair at ' + [a.far.x, a.far.z].join(' ') + ', nor ten blocks to any side of it. I will leave that sign and look for another.')
          a.far = null; a.why = null; o.n = 0
          return { wait: 2 }
        }
        if (!a.site) return { blocked: 'I can\'t find level, dry ground for a stair near ' + [a.far.x, a.far.z].join(' ') }
        a.aim = { x: aim.x, y: aim.y, z: aim.z, n: aim.n }
        ctx.say((aim.n > 1 ? 'I can see ' + aim.n + ' pieces of it lying here. ' : '') + 'I\'ll start the stair at ' + [a.site.top.x, a.site.top.z].join(' ') + ' and run it ' + a.site.dir + ', so it passes under the middle of them.')
      }
      var nrec = rzmNewMine(a.ore, a.names, a.site, a.here ? null : a.aim, !(a.reaims > 0), o.by, ctx.server.tickCount), mid = nrec.id
      c.mines = c.mines || {}
      c.mines[mid] = nrec
      a.mine = mid
      try { rzcWith(ctx.board, () => rzcNote(ctx.server, ctx.k.name + ' starts a ' + a.ore + ' mine at ' + [a.site.top.x, a.site.top.y, a.site.top.z] + ' going ' + a.site.dir)) } catch (e) { }
    }
    var m = rzmMine(ctx); if (!m) return { blocked: 'I lost track of the mine' }
    ctx.workAt = m.top ? { x: Number(m.top.x), z: Number(m.top.z) } : null   // what she sets down while she works here stays here when camp is far (rzkToward)
    // supports for the frames: from the stores if the colony keeps any, else she makes them (a saw and logs, and the saw too if she must)
    // 2026-12-11, lower level: out of supports at the end of a side cut with her pack full of ore, she tried to make supports first.
    // Eight new supports had nowhere to go, seven tries, and the order ended. The ore goes home before anything is made for the mine.
    if (o.needSupports && !o.haul && rzpFree(h) < 2) { var ore0 = rzpCount(h, RZM_OREITEM)
      if (ore0 > 0) { o.haul = true; o.haulN = 0; m.home = (m.home || 0) + ore0; a.got = (a.got || 0) + ore0
        ctx.say('I\'m out of supports and my pack is full: ' + ore0 + ' pieces of ore. They go home first, then I make more supports.') } }
    if (o.needSupports && !o.haul) {
      var r = null
      if (!o.ownSupports) { var t = rzoThing(ctx.server, ctx.board, 'support'); r = rzoAcquire(ctx, t, RZM.FRAME_SUPPORTS, res); if (r.blocked != null) { o.ownSupports = true; o.stage = null; r = null; res = null } }
      if (!r) r = rzkToward(ctx, res, (o.supSt = o.supSt || {}), rzkWantRe(RZM_SUPPORT, 'supports'), 'supports', RZM.FRAME_SUPPORTS, 'mining for ' + a.ore + ': supports for the next frame', RZM_KEEP)
      if (r.have) { o.needSupports = false; o.supHauled = 0; o.fails = 0; o.stage = null; o.fetchFails = 0; o.wayAt = 0; o.supSt = null }
      else if (r.blocked != null && /no room in her pack|pack full/.test(String(r.blocked)) && !o.supHauled && (rzpCount(h, RZM_OREITEM) > 0 || rzpCount(h, RZM_HAUL) > 0)) {   // no room for them: what she carries for home goes home, once, and she tries again
        var ore1 = rzpCount(h, RZM_OREITEM); o.supHauled = 1; o.haul = true; o.haulN = 0; o.supSt = null; m.home = (m.home || 0) + ore1; a.got = (a.got || 0) + ore1
        ctx.say('No room in my pack for new supports. I\'ll take home what I carry and try again.'); return { wait: 2 } }
      else if (r.blocked != null) return { blocked: 'I have no supports left for the next frame, and ' + String(r.blocked).replace(/^I /, 'I ') + '. The stair is framed down to ' + (m.supports ? rzmDepth(m, Math.max(0, (m.units || 1) - 1)) : 0) + ' blocks' }
      else return r
    }
    if (o.needTool) {   // a tool she found she lacks (or wore out): made the way any order makes things
      var tl = String(o.needTool), nt = rzkToward(ctx, res, (o.toolSt = o.toolSt || {}), rzkWantRe(RZK_NAMES[tl], tl), tl, 1, 'mining for ' + a.ore + ': a ' + tl, RZM_KEEP)
      if (nt.have) { o.needTool = null; o.toolSt = null; o.stage = null }
      else if (nt.blocked != null && tl == 'shovel') { o.noShovel = true; o.needTool = null; o.toolSt = null }
      else return nt
    }
    // the ore goes home when her pack is nearly full, and at the end
    // 2026-12-11: with four stacks of spare logs and a clod of earth in her pack, the ore she cut in the tunnel had nowhere to go: it
    // lay on the tunnel floor and was gone before the order ended. A pack with no room goes home whether or not there is ore in it
    // yet, and spare logs stay at home with the rest.
    var hm = c.places && c.places.home ? c.places.home : c.center, oreN = rzpCount(h, RZM_OREITEM), spareN = rzpCount(h, RZM_HAUL)
    if (o.haul) {
      if (oreN < 1 && (spareN < 1 || (o.haulN || 0) >= 1)) { o.haul = false; o.stage = null; o.packStuck = rzpFree(h) < 2 ? spareN : null
        if (a.enough && (a.got || 0) >= Number(a.enough)) return { done: 'I have brought home ' + a.got + ' pieces of ' + a.ore + ' ore: enough for what I am making. The mine is not worked out, there is more in it.' } }   // mining for a making (zz_rz_know.js rzkMineIt)
      else if ((o.haulN || 0) >= 3) return { blocked: 'I could not set the ore down at home (' + [hm.x, hm.z].join(' ') + '). I still carry ' + oreN + ' pieces' }
      else {
        // from a lower level the way out is the way in: back through the doorway and up the stair, on her own feet, before the walk home
        var mh = rzmMine(ctx)
        if (mh && mh.via && !o.haulUp && rzmOnStep(mh, h, 3 * RZM.MAX_UNITS + 2 * RZM.MAX_HEAD + 8) != null) {
          if (rzmStand(ctx, mh, rzmLo(mh), 0) || (o.walkN || 0) > (o.walkLim || 40)) { o.haulUp = true; o.walkN = 0; o.walkBest = null } else { ctx.m.doing = 'mining for ' + a.ore + ': carrying the ore up out of the mine'; return { wait: 6 } } }
        o.haulUp = false
        o.haulN = (o.haulN || 0) + 1; return { run: 'k_stash', vars: { home: hm, item: '~' + RZM_HAUL }, doing: oreN > 0 ? 'carrying ' + oreN + ' pieces of ' + a.ore + ' ore home' : 'carrying home what the mine does not need, to make room for ore' } }
    }
    if (rzpFree(h) < rzmRoomNeed(h) && (oreN > 0 || (spareN > 0 && o.packStuck != spareN))) { o.haul = true; o.haulN = 0; m.home = (m.home || 0) + oreN; a.got = (a.got || 0) + oreN
      ctx.say(oreN > 0 ? 'My pack is full: ' + oreN + ' pieces of ore. I\'ll take them home and come back.' : 'My pack is full and none of it is ore. I\'ll set it down at home and come back.'); return { wait: 2 } }
    var w = rzmWork(ctx, m)
    if (w.need == 'pickaxe' || w.need == 'shovel') { o.needTool = w.need; o.said2 = o.said2 || {}; if (!o.said2[w.need]) { o.said2[w.need] = 1; ctx.say('I have no ' + w.need + ' for this. I\'ll make one.') } return { wait: 2 } }
    if (w.aside) {
      a.reaims = (a.reaims || 0) + 1; a.first = a.first || [m.top.x, m.top.z]; m.state = 'abandoned'
      if (w.across) ctx.say('I found ' + a.ore + ' ' + w.down + ' blocks down: ' + w.n + ' pieces' + (w.reach > 0 ? ' behind me or under this stair, deeper than it will ever come, and only ' + w.reach + ' that going on down would come to. ' : ', all of them behind me or under this stair, deeper than it will ever come. Going on down would only leave them further behind. ') + 'I will leave this stair and sink a new one at ' + [w.aside.top.x, w.aside.top.z].join(' ') + ', running ' + w.aside.dir + ', to come at them from the side.')
      else ctx.say('The ' + a.ore + ' lies off to the ' + w.side + ' of this stair: ' + w.n + ' pieces within my reach, none of them ahead of me or under my line. This stair would pass it by. I\'ll leave it and sink a new one at ' + [w.aside.top.x, w.aside.top.z].join(' ') + ', running ' + w.aside.dir + ', to come down into the ore.')
      a.site = { top: w.aside.top, dir: w.aside.dir }; a.mine = null; o.digging = null; o.task = null; o.cameUp = false; o.fails = 0
      return { wait: 2 }
    }
    if (w.deeper) return { wait: 5 }
    if (w.giveup && m.via && c.mines[m.via]) {   // the stair to a lower level could not be finished: back to the level above, which reports
      var pm = c.mines[m.via]; m.state = 'abandoned'; pm.lowerWhy = String(w.giveup); pm.home = (Number(pm.home) || 0) + (Number(m.home) || 0); a.mine = String(pm.id); o.digging = null; o.task = null; o.fails = 0
      ctx.say('I can\'t take the stair down to the lower ore: ' + w.giveup + '. I\'ll leave it there.')
      return { wait: 2 }
    }
    if (w.out) {
      if (oreN > 0) { o.haul = true; o.haulN = 0; m.home = (m.home || 0) + oreN; a.got = (a.got || 0) + oreN; return { wait: 2 } }
      // 2026-12-11: twice she reported a level worked out with a hundred and more pieces under it and no way down to them
      if (!m.lowerTried) { m.lowerTried = true
        var lw = rzmLower(lv, c, m, o.by, ctx.server.tickCount, a.enough ? Math.max(0, Number(a.enough) - (Number(a.got) || 0)) : 0)
        if (lw.rec) {
          c.mines[lw.rec.id] = lw.rec; m.state = 'worked out'; m.lower = lw.rec.id; a.mine = lw.rec.id; o.digging = null; o.task = null; o.fails = 0; o.cameUp = false
          rzmNote(ctx, m, 'lower level ' + lw.rec.id + ': ' + lw.n + ' ore under this one, doorway at step ' + lw.rec.pt + ' to the ' + lw.side + ', stair ' + (lw.back ? 'coming back' : 'going on') + ' beside the tunnel')
          ctx.say('This level has given what it can, and there is more ' + a.ore + ' under it: ' + lw.n + ' pieces I know of. I\'ll open a doorway in the tunnel wall to the ' + lw.side + ' and cut a second stair down beside the working, ' + (lw.back ? 'coming back under the way I came' : 'going on past the tunnel') + ', to a lower level.')
          return { wait: 3 }
        }
        if (lw.why) { m.lowerWhy = lw.why; rzmNote(ctx, m, 'no lower level: ' + lw.why) }
      }
      if (!o.cameUp) {   // out of the mine before she reports: nobody is left standing at the end of a tunnel
        if (rzmStand(ctx, m, rzmLo(m), 0) || (o.walkN || 0) > (o.walkLim || 40)) { o.cameUp = true; o.walkN = 0; o.walkBest = null } else { ctx.m.doing = 'mining for ' + m.ore + ': coming up out of the mine'; return { wait: 6 } } }
      var L = m.level || {}; m.state = 'worked out'
      var dls = [], dwet = 0, dloose = 0; (m.drifts || []).forEach(x => { if (Number(x.end) >= 0) dls.push(2 * (Number(x.end) + 1)); if (x.wet) dwet++; if (x.loose) dloose++ })
      var rem = rzmRemain(lv, m), rparts = []
      try { m.supports = Math.max(Number(m.supports) || 0, rzmSupportsIn(lv, m)) } catch (e) { }
      if (rem.left) rparts.push(rem.left + ' in the walls where the ground over them is not held')
      if (rem.beside) rparts.push(rem.beside + ' beside the working that no cut reaches')
      if (rem.above) rparts.push(rem.above + ' above this level')
      if (rem.floor) rparts.push(rem.floor + ' in the floor and just under it, beside the tunnels where I cannot take it from above')
      if (rem.below) rparts.push(rem.below + ' deeper below')
      var lvls = [], qm = m; while (qm) { lvls.unshift(qm); qm = qm.via ? c.mines[qm.via] : null }
      var homeAll = 0, supAll = 0; lvls.forEach(x => { homeAll += Number(x.home) || 0; supAll += Number(x.supports) || 0 })
      var head = lvls.length > 1 ? 'I brought home ' + homeAll + ' pieces of ore: ' + lvls.map((x, i) => (Number(x.home) || 0) + ' from the ' + ['first', 'second', 'third'][i] + ' level').join(', ') + '. The ' + ['first', 'second', 'third'][lvls.length - 1] + ' level lies ' + rzmDepth(m, L.u || 0) + ' blocks under the one above; its tunnel is ' + (L.len || 0) + ' long'
        : 'I brought home ' + (m.home || 0) + ' pieces of ore. ' + (a.first ? 'My first stair, at ' + a.first.join(' ') + ', passed the ore by and I left it. ' : '') + 'The stair is ' + rzmDepth(m, L.u || 0) + ' deep, the tunnel ' + (L.len || 0) + ' long'
      if (homeAll == 0 && rzmDud(ctx, m, 'the stair and its tunnel met no ' + a.ore + ' I could take')) return { wait: 3 }
      var supSay = lvls.length > 1 ? supAll : (m.supports || 0)   // said, not written back: written back, every new report added the levels above again (208, then 252)
      return { done: 'Done: the ' + a.ore + ' I can reach from this working is out. ' + head
        + (dls.length ? ', with ' + dls.length + ' side cut' + (dls.length > 1 ? 's' : '') + ' (' + dls.join(', ') + ' long)' : '') + ', and ' + supSay + ' supports in all.'
        + (L.wet ? ' I stopped the tunnel short of water at ' + L.wet.join(' ') + '.' : '') + (L.hollow ? ' I stopped the tunnel short of a hollow in the rock.' : '') + (L.loose ? ' I stopped the tunnel short of rock that hangs loose over a hollow: a cut too near it could bring it down.' : '') + (dloose ? ' ' + dloose + ' side cut' + (dloose > 1 ? 's' : '') + ' stopped short of loose rock.' : '') + (dwet ? ' ' + dwet + ' side cut' + (dwet > 1 ? 's' : '') + ' stopped short of water.' : '')
        + (rparts.length ? ' Still in the rock that I know of: ' + rparts.join(', ') + '.' : '')
        + (m.lowerWhy && rem.below ? ' I cut no stair down to what lies below: ' + m.lowerWhy + '.' : '')
        + (a.dudAt ? ' Before this I tried at ' + a.dudAt + (a.dudGot ? ', which gave ' + a.dudGot + ' pieces before I had to leave it.' : ', and that gave nothing.') : '') }
    }
    if (w.need == 'supports') { o.needSupports = true; if (!o.saidSupports) { o.saidSupports = true; ctx.say('I\'m out of supports. Getting more before I cut any further.') } return { wait: 2 } }
    if (w.found) {
      var f = m.found, down = rzmRoot(m).top.y - f.y
      if (w.lost) ctx.say('I found ' + rzoShort(f.id).replace(/ x\d+$/, '') + ' ' + down + ' blocks down and have met no more of it in the two frames since. The stair stops here, ' + rzmDepth(m, m.level.u) + ' deep, and I will run a short tunnel to see what lies round it.')
      else if (m.down) ctx.say('The lower stair is ' + rzmDepth(m, f.unit) + ' blocks under the level above, ' + (rzmRoot(m).top.y - (rzmP(m, Number(f.unit)) - 2)) + ' down in all, with ' + rzoShort(f.id).replace(/ x\d+$/, '') + ' round it. From here I\'ll run the lower tunnel.')
      else ctx.say('Found ' + rzoShort(f.id).replace(/ x\d+$/, '') + ', ' + down + ' blocks down. The stair is ' + rzmDepth(m, f.unit) + ' deep. From here I\'ll run a framed tunnel through it and take what shows.')
      return { wait: 3 }
    }
    if (w.dud) {
      if (w.hollow) { var hs = [w.hollow[0], w.hollow[1], w.hollow[2]].join(','); if ((';' + String(a.hollows || '') + ';').indexOf(';' + hs + ';') < 0) a.hollows = (a.hollows ? String(a.hollows) + ';' : '') + hs }   // kept as text: a list on the board comes back from a save as something else
      if (!a.here && ((a.duds || 0) < 2 || (a.deep === true ? 1 : Number(a.deep) || 0) < 2) && !o.cameUp) {   // up out of the stair first
        if (rzmStand(ctx, m, rzmLo(m), 0) || (o.walkN || 0) > (o.walkLim || 40)) { o.cameUp = true; o.walkN = 0; o.walkBest = null } else { ctx.m.doing = 'mining for ' + m.ore + ': coming up out of the mine'; return { wait: 6 } } }
      if (rzmDud(ctx, m, String(w.dud))) return { wait: 3 }
    }
    return w
  }
}
// 2026-12-12 (made-up veins, tests/veins.js): 14 of 80 orders ended with nothing over a real vein. The stair passes 8 blocks under
// the sign and goes on down at one in one, so 22 blocks down it is 14 blocks past the sign: a vein that lies 22 and more under its
// sign is never met, and the stair went on to 66 for nothing. Two things follow. A first stair that has met no ore stops once it
// is 14 blocks past the sign (m.capU; ore met lifts it). And before the place is given up she sinks ONE more stair under the same
// sign, begun 20 back so it passes 20 deep right under it and is 34 deep 14 past: not heading back along the first stair's line
// (the two would meet 14 down), any other way round they cross with 12 blocks of rock between.
function rzmNewMine(ore, names, site, aim, first, by, now) {
  var rec = { id: ore + '_' + site.top.x + '_' + site.top.z, ore: ore, names: names, top: site.top, dir: site.dir, state: 'digging', by: by, started: now, units: 0, sensed: null, cuts: 0, supports: 0, log: [] }
  if (aim) { var v0 = RZH_STEP[site.dir], bk = Math.max(0, (Number(aim.x) - site.top.x) * v0[0] + (Number(aim.z) - site.top.z) * v0[2])
    rec.aim = { x: Number(aim.x), y: Number(aim.y != null ? aim.y : site.top.y), z: Number(aim.z) }; rec.back = bk
    if (first) rec.capU = Math.min(RZM.MAX_UNITS - 1, Math.ceil((bk + 14) / 3) - 1) }
  return rec
}
// The same night, with caves and water in the made-up ground: where the deeper stair itself ran into water or a cave before it
// had looked, the place was given up over a vein that another heading would have reached. So a deeper stair that is stopped
// (not one that went its whole way and met nothing) is tried once more on another heading: never back along a line already cut.
// The count and the headings used are kept on the order (a.deep, a.deepSkip). `root` is the stair that has just given nothing.
function rzmNextPass(lv, a, root, why) {   // -> { top, dir } for one more stair under the same sign, or null
  if (!root.aim) return null
  var n = a.deep === true ? 1 : (Number(a.deep) || 0)
  if (n >= 2 || (n == 1 && /met no /.test(String(why)))) return null
  var skip = {}; String(a.deepSkip || '').split(',').forEach(d => { if (d) skip[d] = 1 })
  if (n == 0) skip[RZH_OPP[root.dir]] = 1
  var at = { x: Number(root.aim.x), y: Number(root.aim.y), z: Number(root.aim.z) }
  var avoid = String(a.hollows || '').split(';').filter(x => x).map(x => x.split(',').map(Number))
  var dp = rzmSite(lv, at, 20, skip, avoid) || rzmSite(lv, at, 16, skip, avoid); if (!dp) return null
  skip[dp.dir] = 1; skip[RZH_OPP[dp.dir]] = 1; a.deepSkip = Object.keys(skip).join(','); a.deep = n + 1
  return dp
}
// 2026-12-12: a place that gives nothing was the end of the order: a stair to the bottom with no ore, water in its way, a dry
// level. She was asked for ore, and she knows how to look for it, so she leaves that place (it is not tried again) and goes to the
// next sign she knows, or walks the land for one. Two such places in one order; the third time she says so and stops. Not when
// she was told to dig HERE. -> true when she moves on (the caller waits a moment and the order's step picks the next place).
function rzmDud(ctx, m, why) {
  var o = ctx.o, a = o.args
  if (a.here) return false
  var root = m; while (root.via && ctx.c.mines[root.via]) root = ctx.c.mines[root.via]
  var wasDeep = (a.deep === true ? 1 : Number(a.deep) || 0) > 0, dp = rzmNextPass(ctx.lv, a, root, why)
  if (dp && wasDeep) {
    if (m.state != 'worked out') m.state = 'abandoned'
    rzmNote(ctx, m, 'the deeper stair was stopped (' + why + '): once more at ' + [dp.top.x, dp.top.z] + ' going ' + dp.dir)
    ctx.say('The deeper stair was stopped before it had looked: ' + why + '. I will try it once more from another side, at ' + [dp.top.x, dp.top.z].join(' ') + ', running ' + dp.dir + '.')
    a.site = { top: dp.top, dir: dp.dir }; a.mine = null; a.reaims = 0
    o.digging = null; o.task = null; o.cameUp = false; o.fails = 0; o.n = 0; o.haul = false
    return true
  }
  if (dp) {
    if (m.state != 'worked out') m.state = 'abandoned'
    rzmNote(ctx, m, 'nothing here (' + why + '): a second stair at ' + [dp.top.x, dp.top.z] + ' going ' + dp.dir + ', to pass 20 under the sign')
    ctx.say('This stair has given me nothing: ' + why + '. ' + (/met no /.test(String(why)) ? 'It passed ' + Math.round(Number(root.back) || 8) + ' blocks under where the ' + a.ore + ' lay on the ground, and a vein can lie deeper than that.' : 'It was stopped before it had looked under where the ' + a.ore + ' lay on the ground.') + ' I will sink one more stair at ' + [dp.top.x, dp.top.z].join(' ') + ', running ' + dp.dir + ', that passes 20 blocks under the same spot.')
    a.site = { top: dp.top, dir: dp.dir }; a.mine = null; a.reaims = 0
    o.digging = null; o.task = null; o.cameUp = false; o.fails = 0; o.n = 0; o.haul = false
    return true
  }
  if ((a.duds || 0) >= 2) return false
  a.deep = 0; a.deepSkip = null; a.aim = null
  a.duds = (a.duds || 0) + 1; a.dudAt = (a.dudAt ? String(a.dudAt) + ' and at ' : '') + m.top.x + ' ' + m.top.z
  if (m.state != 'worked out') m.state = 'abandoned'
  var hereGot = (a.got || 0) + rzpCount(ctx.h, RZM_OREITEM); a.dudGot = hereGot; a.dudWhy = String(why)
  rzmNote(ctx, m, 'this place gave ' + (hereGot || 'nothing') + ' (' + why + '): leaving it for another')
  ctx.say((hereGot > 0 ? 'This place has given me ' + hereGot + ' pieces and I can reach no more of it: ' : 'This place has given me nothing: ') + why + '. I will leave it and look for ' + a.ore + ' somewhere else.')
  a.mine = null; a.site = null; a.far = null; a.first = null; a.reaims = 0; a.why = null
  o.digging = null; o.task = null; o.cameUp = false; o.fails = 0; o.n = 0; o.haul = false
  return true
}

// ---- looking at mines from outside (tests, and later the board) ----
if (typeof rzmBaseOp == 'undefined') {
  var rzmBaseOp = rzbOp
  rzbOp = function (server, req) {
    if (String(req.op) != 'mines') return rzmBaseOp(server, req)
    var out = []
    Object.keys(rzcBoards).forEach(bn => { try { rzcWith(bn, () => { var c = rzcGet(); if (!c || !c.mines) return; var lv = server.overworld()
      Object.keys(c.mines).forEach(k => { var m = c.mines[k], nx = null; try { nx = rzmNext(lv, m) } catch (e) { nx = { error: String(e) } }
        out.push({ board: bn, mine: JSON.parse(JSON.stringify(m)), next: nx }) }) }) } catch (e) { out.push({ board: bn, error: String(e) }) } })
    return { mines: out }
  }
}
console.info('[rzmine] mining loaded: ' + Object.keys(RZM_ORES).length + ' ores known')
