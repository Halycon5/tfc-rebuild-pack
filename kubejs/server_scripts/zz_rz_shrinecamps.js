// priority: 10
// Reizor loads scripts in directory order on Linux: keep the colony's own load order bridge > hearth > know > mine > orders > planner > shrinecamps
// RZ shrine camps (2026-12-15, "Get everything ready to play in survival"). Milk: "raising a hearth from a shrine is the intended method."
//
// A player's way into the kitsune colony, with no command: build a Shrine Heart, raise a Kit and evolve her into a Hearth.
// A Hearth of yours with no work of her own (just raised, or told to rest) who is within 64 blocks of one of your shrines
// joins the camp at that shrine. The camp is an ordinary colony board (zz_rz_hearth.js): she surveys, picks a role,
// provisions herself from nothing, and takes your orders (right-click menu, chat, /kit). A Hearth with a job of her own keeps it.
//
// One camp per shrine: board 'camp_<x>_<z>', file rz_teach/<board>.json; the list of camps is rz_teach/camps.json so
// they come back after a restart. Names are unique on the server, so "Akane, come here" means one kitsune.
// Loads after zz_rz_hearth.js / zz_rz_orders.js (alphabetical) and only calls them from ticks.

var RZSC_LIST = 'rz_teach/camps.json'
var RZSC_REACH = 64          // how near a shrine she must be to join its camp
var RZSC_NAMES = ['Akane', 'Yuzu', 'Kohaku', 'Shiro', 'Hotaru', 'Tsukimi', 'Kaede', 'Sora', 'Momiji', 'Hinata', 'Rin', 'Nagi',
  'Ayame', 'Chiyo', 'Fuyu', 'Hana', 'Haru', 'Ichika', 'Kiku', 'Kuzu', 'Mai', 'Mio', 'Natsu', 'Nozomi', 'Sakura', 'Sayo', 'Suzu',
  'Tama', 'Tomoe', 'Ume', 'Yoi', 'Yuki', 'Aki', 'Hikari', 'Kurenai', 'Mizore', 'Shion', 'Tsubaki', 'Asagi', 'Benio']
var rzscReady = false

function rzscWorld(server) {
  try { var Lr = Java.loadClass('net.minecraft.world.level.storage.LevelResource'); return String(server.getWorldPath(Lr.ROOT).toAbsolutePath().normalize().getFileName()) } catch (e) { }
  try { return String(server.getWorldData().getLevelName()) } catch (e) { return 'world' }
}
function rzscList() { var d = JsonIO.read(RZSC_LIST); return d && d.camps ? rzcPlain(rzpNorm(d)) : { camps: {} } }
function rzscRegister(name, spec) { rzcRegister(name, { file: spec.file, names: RZSC_NAMES }) }

function rzscInit(server) {   // the camps of this world come back after a restart or /reload
  rzscReady = true
  var L = rzscList(), wn = rzscWorld(server), n = 0
  Object.keys(L.camps).forEach(b => { var s = L.camps[b]; if (s.world && String(s.world) != wn) return; rzscRegister(b, s); n++ })
  console.info('[rzcamp] ' + n + ' shrine camp(s) in ' + wn)
}

function rzscTaken() {   // every kitsune name already on a board, lower case
  var t = {}
  Object.keys(rzcBoards).forEach(bn => { try { rzcWith(bn, () => { var c = rzcGet(); if (c && c.members) Object.keys(c.members).forEach(i => t[String(c.members[i].name).toLowerCase()] = 1) }) } catch (e) { } })
  return t
}
function rzscName(h) {
  var t = rzscTaken(), own = null
  try { if (h.hasCustomName()) own = String(h.getCustomName().getString()).trim() } catch (e) { }
  if (own && /^[A-Za-z]+$/.test(own) && !t[own.toLowerCase()]) return own     // a name you gave her with a name tag stays
  for (let i = 0; i < RZSC_NAMES.length; i++) if (!t[RZSC_NAMES[i].toLowerCase()]) return RZSC_NAMES[i]
  for (let n = 2; ; n++) for (let i = 0; i < RZSC_NAMES.length; i++) if (!t[(RZSC_NAMES[i] + n).toLowerCase()]) return RZSC_NAMES[i] + n
}

function rzscShrineFor(server, h) {   // the owner's nearest shrine in this world within reach, or null
  var CD = Java.loadClass('milk.rzshrine.CivData'), civ = CD.get(server).civOf(h.bond.owner)
  if (!civ) return null
  var best = null, bd = RZSC_REACH * RZSC_REACH, dim = String(h.level.dimension)
  civ.shrines.forEach(s => {
    if (String(s.dim) != dim) return
    var p = s.blockPos(), d = Math.pow(p.x + 0.5 - h.getX(), 2) + Math.pow(p.z + 0.5 - h.getZ(), 2)
    if (d <= bd) { bd = d; best = { x: Number(p.x), y: Number(p.y), z: Number(p.z) } }
  })
  return best
}

function rzscCamp(server, sh, owner) {   // the camp at this shrine: registered and founded (no kitsune spawned)
  var name = 'camp_' + sh.x + '_' + sh.z, L = rzscList()
  if (!L.camps[name]) { L.camps[name] = { file: 'rz_teach/' + name + '.json', world: rzscWorld(server), owner: String(owner), shrine: sh }; JsonIO.write(RZSC_LIST, rzcPlain(L)) }
  if (!rzcBoards[name] || rzcBoards[name].file != L.camps[name].file) rzscRegister(name, L.camps[name])
  var c = rzcWith(name, () => rzcGet())
  if (!c) {
    rzcWith(name, () => {
      c = rzcFound(server, sh.x, sh.y, sh.z, 0, null)   // camp on dry ground beside the shrine, places laid out as for any colony
      c.world = rzscWorld(server); c.owner = String(owner); c.shrine = sh
      rzcNote(server, 'camp opened at the shrine at ' + [sh.x, sh.y, sh.z])
      rzcSave()
    })
  }
  return name
}

function rzscJoin(server, h) {
  var sh = rzscShrineFor(server, h); if (!sh) return false
  var id = String(h.uuid), owner = h.bond.owner, bn = rzscCamp(server, sh, owner)
  rzcWith(bn, () => {
    var c = rzcGet(), nm = rzscName(h)
    try { h.setCustomName(Text.of(nm)); h.setCustomNameVisible(true) } catch (e) { }
    h.job = 'direct'                                    // the camp runs her now (her panel shows Orders)
    h.anchor = new $HBlockPos(Math.floor(h.getX()), Math.floor(h.getY()), Math.floor(h.getZ()))
    h.setPersistenceRequired()
    c.members[id] = { name: nm, role: null, why: '', doing: 'arriving', since: server.tickCount, hunger: 80 + Math.floor(Math.random() * 20), fails: {}, req: null, done: 0 }
    rzcChooseRole(server, id)
    rzcNote(server, nm + ' joined the camp')
    rzcSave()
    var p = server.getPlayerList().getPlayer(owner)
    if (p) p.tell(Text.of(nm + ' has joined your camp at the shrine (' + sh.x + ', ' + sh.z + '). Right-click her for orders, or say "' + nm + ', help".').lightPurple())
    console.info('[rzcamp] ' + nm + ' (' + id + ') joined ' + bn)
  })
  return true
}

function rzscConsider(server, h) {   // -> 'joined' or why not
  if (!h.isAlive() || h.bond.owner == null) return 'no owner'
  if (h.bond.dormant) return 'dormant'
  var job = String(h.job || '')
  if (job != '' && job != 'none' && job != 'direct') return 'has work: ' + job   // she has work of her own
  if (rzcBoardOf(String(h.uuid)) != null) return 'already in a camp'
  return rzscJoin(server, h) ? 'joined' : 'no shrine of hers within ' + RZSC_REACH
}

function rzscScan(server) {
  var HE = Java.loadClass('milk.rzshrine.HearthEntity'), lv = server.overworld(), seen = {}
  server.getPlayerList().getPlayers().forEach(p => {
    if (p.level != lv) return
    var box = new $HAABB(p.getX() - 128, p.getY() - 96, p.getZ() - 128, p.getX() + 128, p.getY() + 96, p.getZ() + 128)
    lv.getEntitiesOfClass(HE, box).forEach(h => {
      var id = String(h.uuid); if (seen[id]) return; seen[id] = 1
      try { rzscConsider(server, h) } catch (e) { console.error('[rzcamp] ' + id + ': ' + e) }
    })
  })
}

ServerEvents.tick(event => {
  var server = event.server
  if (server.tickCount % 200 != 37) return
  if (typeof rzcBoards == 'undefined' || typeof rzcFound != 'function') return
  try { if (!rzscReady) rzscInit(server); rzscScan(server) } catch (e) { console.error('[rzcamp] scan: ' + e) }
})
