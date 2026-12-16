// priority: 30
// Reizor loads scripts in directory order on Linux: keep the colony's own load order bridge > hearth > know > mine > orders > planner > shrinecamps
// RZ Orders (colony owner thread, 2026-12-11). Milk: "i want them to be capable and intelligent. but i also want them to be
// able to do basically anything i ask them to."
//
// Say a kitsune's name and what you want, in chat:
//     Hikari, come here        Hikari mine copper        Shiro, get me 8 sticks        everyone, stop
// or  /kit <name|all> <what you want>      and  /kit  alone lists who is here and what each was told.
//
// No language model reads this. An order is one of a fixed set of verbs (RZO_PATTERNS below; other scripts add their own,
// as zz_rz_mine.js adds "mine"), about a thing she knows by name (RZO_THINGS, the colony's materials, or an item id).
// An order outranks her colony duties, but not her life: she still eats. She says in chat when she starts, when she
// cannot go on (and why), and when she is done. After that she goes back to her own work.
//
// How it runs: an order sits on her record on the colony board (member.order), so it survives a restart. Once a second
// the driver looks at every kitsune with an order whose hands are free and asks the verb what to do next: run a skill
// (her ordinary plans from skills.json, started the same way the colony starts them), wait, or finish. A board that is
// paused still obeys orders. zz_rz_hearth.js's own decision (rzcDecide) stands back while an order is active.
//
// Reads zz_rz_hearth.js globals (rzcBoards, rzcWith, rzcGet, rzcStart, rzpPlans, rzhJobs, rzhAct ...). Loads after it.

var rzoSeq = 0, rzoAny = true
var RZO_GROUP = /^(everyone|everybody|all|kitsune|foxes|girls)$/
var RZO_VERBS = (typeof RZO_VERBS != 'undefined' && RZO_VERBS) || {}       // verb -> { step(ctx, res), now(ctx) (optional: answers at once) }
var RZO_PATTERNS = (typeof RZO_PATTERNS != 'undefined' && RZO_PATTERNS) || []   // [regex, verb, m => args]   first match wins
var RZO_HELP = (typeof RZO_HELP != 'undefined' && RZO_HELP) || []           // one short example per verb, for "help"

// ---- little skills of her own (steps in the same language as skills.json), merged into the skill list ----
var RZO_SKILLS = {
  ord_goto: { why: 'Order: walk to a place. Vars: to {x,y,z}.', steps: [{ 'do': 'journey', x: '$to.x', y: '$to.y', z: '$to.z' }] },
  ord_unload: { why: 'Order: put what she carries into the store (tools stay with her). Vars: store, item.', steps: [{ skill: 'col_deposit', 'with': { dest: '$store', item: '$item' } }] }
}
if (typeof rzoBaseSkills0 == 'undefined') {
  var rzoBaseSkills0 = rzpSkills0
  rzpSkills0 = function () { var out = rzoBaseSkills0(); Object.keys(RZO_SKILLS).forEach(k => { out[k] = RZO_SKILLS[k] }); return out }
  rzpSkillsMemo = { at: 0, v: null }
}

// ---- who can be given orders: the members of every kitsune board that lives in this world ----
function rzoWorldName(server) { try { return typeof rzrWorld == 'function' ? rzrWorld(server) : null } catch (e) { return null } }
function rzoMembers(server) {
  var out = [], wn = rzoWorldName(server)
  Object.keys(rzcBoards).forEach(bn => {
    if (/^yokai/.test(bn)) return   // the yokai keep their own counsel
    try {
      rzcWith(bn, () => {
        var c = rzcGet(); if (!c || !c.members) return
        var bw = c.world || (typeof RZR_BOARD_WORLD != 'undefined' ? RZR_BOARD_WORLD[bn] : null)
        if (bw && wn && String(bw) != String(wn)) return
        Object.keys(c.members).forEach(id => {
          var m = c.members[id], h = rzcEnt(server, id)
          out.push({ id: id, board: bn, m: m, name: String(m.name || id.substring(0, 6)), h: h && h.isAlive() ? h : null })
        })
      })
    } catch (e) { console.error('[rzorder] members of ' + bn + ': ' + e) }
  })
  return out
}
function rzoFind(server, id) { var a = rzoMembers(server); for (let i = 0; i < a.length; i++) if (a[i].id == id) return a[i]; return null }

// ---- her voice ----
function rzoHears(server, k, p) {   // who hears her: everyone in a private world; on a server her own person, whoever gave her the order, and anyone within 48 blocks
  try { if (!server.isDedicated()) return true } catch (e) { return true }
  var u = String(p.uuid)
  try { if (k.h && k.h.bond && k.h.bond.owner && String(k.h.bond.owner) == u) return true } catch (e) { }
  try { if (k.m && k.m.order && String(k.m.order.byId) == u) return true } catch (e) { }
  try { if (k.h && p.level == k.h.level && p.distanceToSqr(k.h) <= 48 * 48) return true } catch (e) { }
  return false
}
function rzoSay(server, k, text) {
  var s = String(text)
  try { var line = Text.of('<' + k.name + '> ').lightPurple().append(Text.of(s).white()); server.getPlayerList().getPlayers().forEach(p => { try { if (rzoHears(server, k, p)) p.tell(line) } catch (e) { } }) } catch (e) { }
  console.info('[rzorder] ' + k.name + ': ' + s)
  try { if (k.h) k.h.said = s } catch (e) { }   // her right-click panel shows her last words
  var said = []; (k.m.said || []).forEach(x => said.push(String(x))); said.push(Math.round(server.tickCount / 20) + 's ' + s); while (said.length > 8) said.shift(); k.m.said = said
  try { rzcWith(k.board, () => rzcNote(server, k.name + ' said: ' + s)) } catch (e) { }
}

// ---- words ----
function rzoSingular(w) { w = String(w); if (/ies$/.test(w)) return w.replace(/ies$/, 'y'); if (/(ch|sh|x)es$/.test(w)) return w.replace(/es$/, ''); if (/s$/.test(w) && !/ss$/.test(w)) return w.replace(/s$/, ''); return w }
function rzoCount(s) {   // "12 ", "a ", "some ", "a few " -> a number, or null for "as many as makes sense"
  if (s == null) return null
  s = String(s).trim()
  if (/^\d+$/.test(s)) return Math.max(1, Math.min(512, Number(s)))
  if (/^(a|an|one)$/.test(s)) return 1
  if (/^(a couple( of)?|two)$/.test(s)) return 2
  if (/^(a few|few|three)$/.test(s)) return 3
  if (/^(a stack( of)?)$/.test(s)) return 16
  return null
}
var RZO_NUM = '(\\d+|a few|a couple(?: of)?|a stack(?: of)?|an?|one|two|three|some|few|more|the|any)'

// Things she knows by name. item = item id regex (what counts as having it); mats = colony materials to get it the colony's
// way (first one this board has); gather = a plain way that works anywhere: blocks to break (re) with an optional tool.
// More words can be added without touching this file: rz_teach/order_words.json  { "things": { "<word>": { ... } } }
var RZO_THINGS = {
  stick: { item: '^minecraft:stick$', mats: ['sticks'], gather: { re: '^tfc:groundcover/stick$', r: 40, n: 8 }, each: 8 },
  twig: { same: 'stick' },
  log: { item: '^tfc:wood/log/|^minecraft:[a-z_]+_log$', mats: ['mangrove', 'birch', 'logs'], each: 8 },
  wood: { same: 'log' }, timber: { same: 'log' },
  rock: { item: '^tfc:rock/loose/', mats: ['basalt', 'rocks'], gather: { re: '^tfc:rock/loose/', r: 48, n: 12 }, each: 12 },
  stone: { same: 'rock' }, pebble: { same: 'rock' }, 'loose rock': { same: 'rock' }, 'loose stone': { same: 'rock' },
  clay: { item: '^minecraft:clay_ball$', mats: ['clay'], gather: { re: '^tfc:clay(_grass)?/', r: 40, n: 8, tool: 'shovel' }, each: 8 },
  sand: { item: '^tfc:sand/', mats: ['sand'], gather: { re: '^tfc:sand/', r: 40, n: 8, tool: 'shovel' }, each: 8 },
  dirt: { item: '^tfc:dirt/', gather: { re: '^tfc:(dirt|grass)/', r: 24, n: 8, tool: 'shovel', top: true }, each: 8 },
  gravel: { item: '^tfc:rock/gravel/', gather: { re: '^tfc:rock/gravel/', r: 40, n: 8, tool: 'shovel' }, each: 8 },
  straw: { item: '^tfc:straw$', mats: ['straw'], each: 16 },
  bamboo: { item: '^minecraft:bamboo$', mats: ['bamboo'], gather: { re: '^minecraft:bamboo$', r: 48, n: 16 }, each: 16 },
  berry: { item: '^tfc:food/.*berry', mats: ['berries'], each: 8 },
  food: { item: 'edible', mats: ['food'], each: 8 },
  torch: { item: '^tfc:torch$', mats: ['torches'], each: 8 },
  support: { item: '^tfc:wood/support/', mats: ['supports'], each: 8 },
  beam: { same: 'support' },
  copper: { item: '^tfc:ore/(small_|poor_|normal_|rich_)?(native_copper|malachite|tetrahedrite)$', mats: ['copper_ore'], ore: 'native_copper|malachite|tetrahedrite', each: 8 },
  'copper ore': { same: 'copper' }, nugget: { same: 'copper' },
  marble: { item: '^tfc:rock/(mossy_)?loose/marble$', mats: ['marble'], each: 8 },
  rice: { item: '^tfc:(food/rice|seeds/rice)', mats: ['rice'], each: 8 },
  tea: { item: 'tea', mats: ['tea'], each: 8 },
  rope: { item: '^farmersdelight:rope$|^tfc:jute_fiber$', each: 4 }
}
var rzoWordsAt = -1e9
function rzoThings(server) {   // the built-in words plus the data file's (re-read every 5 min)
  if (server.tickCount - rzoWordsAt > 6000 || server.tickCount < rzoWordsAt) {
    rzoWordsAt = server.tickCount
    try { var d = JsonIO.read('rz_teach/order_words.json'); if (d && d.things) { var t = rzpNorm(d.things); Object.keys(t).forEach(k => { RZO_THINGS[String(k).toLowerCase()] = t[k] }) } } catch (e) { }
  }
  return RZO_THINGS
}
function rzoThing(server, board, words) {   // -> { label, item, mats, gather, ore, each } or null
  var T = rzoThings(server), w = String(words || '').toLowerCase().replace(/[^a-z0-9_ :\/]/g, ' ').replace(/\s+/g, ' ').trim()
  w = w.replace(/^(some|the|any|more|of) /, '').replace(/ (please|pls|for me|to me)$/, '')
  if (!w) return null
  var tries = [w, rzoSingular(w), w.split(' ').map(rzoSingular).join(' ')]
  for (let i = 0; i < tries.length; i++) { var d = T[tries[i]]; if (d && d.same) d = T[d.same]; if (d) return Object.assign({ label: w }, d) }
  // a material of this colony, by its own name
  var mats = {}; try { mats = rzcWith(board, () => rzcRoles(server).materials || {}) } catch (e) { }
  for (let i = 0; i < tries.length; i++) { var mk = tries[i].replace(/ /g, '_'); for (let j = 0; j < 2; j++) { var key = j ? mk + 's' : mk; var mt = mats[key]; if (mt && (mt.item || mt.edible)) return { label: w, item: mt.edible ? 'edible' : String(mt.item), mats: [key], each: 8 } } }
  // an item id, or the item whose id holds every word ("native copper" -> tfc:ore/normal_native_copper is one of them: she takes any)
  if (/^[a-z0-9_]+:[a-z0-9_\/]+$/.test(w)) return { label: w, item: '^' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$', each: 8 }
  var parts = rzoSingular(w).split(' '), hits = 0, rx = parts.map(p => '(?=.*' + p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')').join('')
  try { var re = new RegExp('^' + rx), ks = $HReg.ITEMS.getKeys().toArray(); for (let i = 0; i < ks.length && hits < 1; i++) if (re.test(String(ks[i]))) hits++ } catch (e) { }
  if (hits) return { label: w, item: '^' + rx + '.*$', each: 8 }
  return null
}

// ---- reading an order ----
function rzoNorm(text) {
  var s = String(text).toLowerCase().replace(/[.!]+$/g, '').replace(/\s+/g, ' ').trim()
  var was = null
  while (was != s) { was = s; s = s.replace(/^(please|pls|hey|ok|okay|now|then|and|can you|could you|would you|will you|i want you to|i need you to|i'd like you to|you should|go and|go ahead and|just)[ ,]+/, '') }
  return s.replace(/[ ,]+(please|pls|for me|now|thanks|thank you)$/, '').trim()
}
function rzoParse(text) {
  var s = rzoNorm(text)
  for (let i = 0; i < RZO_PATTERNS.length; i++) { var p = RZO_PATTERNS[i], m = p[0].exec(s); if (m) return { verb: p[1], args: p[2] ? p[2](m) : {} } }
  return null
}

RZO_PATTERNS.push(
  [/^(stop|halt|wait|stay|hold on|hold|freeze|stand still|stay (here|there|put)|wait (here|there)|stop (that|it|what you'?re doing))$/, 'hold'],
  [/^(carry on|resume|continue|back to work|go back to work|get back to work|as you were|you can go|dismissed|never ?mind|cancel( that| it)?|forget it|that'?s all|off you go)$/, 'free'],
  [/^(come|come here|come to me|come over( here)?|to me|here|get over here|over here|come back)$/, 'come'],
  [/^follow( me)?$/, 'follow'],
  [/^((go|come|head|walk) )?(back )?home$|^go back$|^return home$/, 'home'],
  [/^(?:go|walk|head|move|run)(?: over)? to (-?\d+)[ ,]+(-?\d+)(?:[ ,]+(-?\d+))?$/, 'goto', m => (m[3] != null ? { x: Number(m[1]), y: Number(m[2]), z: Number(m[3]) } : { x: Number(m[1]), y: null, z: Number(m[2]) })],
  [/^(?:go|walk|head|move|run)(?: over)? to (?:the |your |our )?([a-z_ ]+)$/, 'goto', m => ({ place: m[1].trim().replace(/ /g, '_') })],
  [/^(status|report|sitrep|what are you doing|what'?s up|how are you|how'?s it going|what are you up to|what'?s wrong)\??$/, 'status'],
  [/^(pack|inventory|what do you have|what have you got|what are you carrying|show( me)? (your )?(pack|inventory))\??$/, 'pack'],
  [/^(help|what can you do|what do you know|orders)\??$/, 'help'],
  [/^eat( something| up)?$/, 'eat'],
  [/^(unload|empty your pack|store everything|put (it|that|everything|your things) away|deposit( everything)?|drop (it|that) (off|in the store))$/, 'unload'],
  [new RegExp('^(?:give|hand|pass)(?: me| over)*(?: all| your| the| all your| all the)? (?:' + RZO_NUM + ' )?(.+)$'), 'give', m => ({ n: rzoCount(m[1]), what: m[2] })],
  [/^drop (everything|it all|all of it|your pack)$/, 'give', m => ({ n: null, what: 'everything', here: true })],
  [new RegExp('^(?:get|fetch|bring|grab|find)(?: me| us)? (?:' + RZO_NUM + ' )?(.+?)(?: and bring (?:it|them)(?: to me| here| back)?)?$'), 'get', m => ({ n: rzoCount(m[1]), what: m[2] })],
  [new RegExp('^(?:chop|fell|cut)(?: down)? (?:' + RZO_NUM + ' )?(?:trees?|wood|logs?)$'), 'gather', m => ({ n: rzoCount(m[1]), what: 'log' })],
  [new RegExp('^(?:gather|collect|stock up on|stockpile|harvest|pick up|pick|forage(?: for)?) (?:' + RZO_NUM + ' )?(.+)$'), 'gather', m => ({ n: rzoCount(m[1]), what: m[2] })],
  [/^(?:be|become|work as|you'?re|you are)(?: the| a| an| our)? ([a-z_ ]+)$/, 'role', m => ({ role: m[1].trim().replace(/ /g, '_') })]
)
RZO_HELP.push('come here', 'follow me', 'stop', 'carry on', 'go home', 'go to 120 -340', 'status', 'pack', 'get me 8 sticks', 'gather clay', 'give me your rocks', 'unload', 'eat')

// ---- giving an order ----
function rzoActive(m) { return !!(m && m.order && (m.order.state == 'active' || m.order.state == 'held')) }
function rzoHalt(server, k) {   // put down what she is doing, without throwing anything away
  var pl = rzpPlans[k.id]; if (pl && pl.state == 'running') pl.state = 'stopped'
  var j = rzhJobs[k.id]
  if (j && ['done', 'error', 'stopped', 'arrived', 'stuck'].indexOf(String(j.state)) < 0) { j.state = 'stopped'; try { rzhJobEnd(server, k.h.level, k.h, j, 'stopped: a new order') } catch (e) { } }
  try { k.h.getNavigation().stop() } catch (e) { }
  if (k.m.req) {   // someone else can take the request she was on
    try { var c = rzcWith(k.board, () => rzcGet()), rq = c.requests.filter(r => r.id == k.m.req)[0]; if (rq && rq.state != 'done') { rq.claimant = null; rq.state = 'open' } } catch (e) { }
    k.m.req = null
  }
  k.m.cur = null; k.m.idleUntil = 0
}
function rzoMay(server, k, by) {   // who she listens to: anyone in a private world; on a server, operators and her own person
  if (!by || !by.player) return true
  try { if (!server.isDedicated()) return true } catch (e) { }
  try { if (by.player.hasPermissions(2)) return true } catch (e) { }
  try { if (k.h && k.h.bond && k.h.bond.owner && String(k.h.bond.owner) == String(by.player.uuid)) return true } catch (e) { }
  return false
}
function rzoBy(p) { return { name: String(p.getName().getString()), id: String(p.uuid), x: Math.floor(p.getX()), y: Math.floor(p.getY()), z: Math.floor(p.getZ()), player: p } }
function rzoPlayer(server, o) {   // the one who gave the order, if she is still about
  try { if (!o.byId) return null; var p = server.getPlayerList().getPlayer($HUUID.fromString(String(o.byId))); return p && p.isAlive() ? p : null } catch (e) { return null }
}
function rzoWhere(server, o) {   // where to bring things: to her if she is here, else where she stood when she asked
  var p = rzoPlayer(server, o)
  if (p) return { x: Math.floor(p.getX()), y: Math.floor(p.getY()), z: Math.floor(p.getZ()) }
  return o.at || null
}

function rzoGive(server, k, text, by, strict) {   // strict: an unknown order gets an answer; else it was probably not meant for her
  var pr = rzoParse(text)
  if (!pr) { if (strict) rzoSay(server, k, 'I don\'t know how to do that yet ("' + rzoNorm(text) + '"). Say "' + k.name + ', help" for what I know.'); return strict ? 'unknown' : null }
  if (!k.h) { return 'away' }
  if (!rzoMay(server, k, by)) { rzoSay(server, k, 'I only take orders from my own people.'); return 'refused' }
  var V = RZO_VERBS[pr.verb]
  if (!V) { rzoSay(server, k, 'I know what you mean, but I have not learned to ' + pr.verb + ' yet.'); return 'unlearned' }
  var o = { id: ++rzoSeq + '-' + server.tickCount, verb: pr.verb, args: pr.args || {}, text: rzoNorm(text), by: by ? by.name : 'Claude', byId: by && by.id ? by.id : null,
            at: by && by.x != null ? { x: by.x, y: by.y, z: by.z } : null, state: 'active', given: server.tickCount, n: 0 }
  var ctx = rzoCtx(server, k, o)
  if (V.now) { try { V.now(ctx) } catch (e) { rzoSay(server, k, 'Something went wrong: ' + e) } return 'answered' }   // a question: answered at once, her order stands
  if (V.check) { var no = null; try { no = V.check(ctx) } catch (e) { no = 'something went wrong (' + e + ')' } if (no) { rzoSay(server, k, no); return 'declined' } }
  rzoHalt(server, k)
  k.m.order = o; rzoAny = true
  if (V.start) { try { V.start(ctx) } catch (e) { console.error('[rzorder] start ' + pr.verb + ': ' + e) } }
  try { rzcWith(k.board, () => { rzcNote(server, k.name + ' was told by ' + o.by + ': ' + o.text); rzcSave() }) } catch (e) { }
  return 'taken'
}
function rzoCtx(server, k, o) {
  var c = rzcWith(k.board, () => rzcGet())
  return { server: server, k: k, id: k.id, h: k.h, m: k.m, o: o, c: c, board: k.board, lv: k.h ? k.h.level : server.overworld(),
           say: s => rzoSay(server, k, s), player: rzoPlayer(server, o) }
}
function rzoEnd(server, k, how) {   // the order is over: she goes back to her own work
  var o = k.m.order; if (!o) return
  k.m.last = 'order "' + o.text + '": ' + how
  delete k.m.order; delete rzhStay[k.id]
  try { if (k.h) rzhKeepLoaded(k.h.level, k.h, false) } catch (e) { }
  k.m.cur = null; k.m.idleUntil = 0; k.m.doing = 'deciding'; k.m.farN = 0; k.m.stillPos = null; k.m.areaPos = null
  try { rzcWith(k.board, () => { rzcNote(server, k.name + ' is done with the order "' + o.text + '": ' + how); rzcSave() }) } catch (e) { }
}

// Hearing a line of chat (or /kit): "<name>[,:] <order>" or "everyone, <order>". True if it was taken as an order.
function rzoHear(server, msg, by) {
  var mt = /^\s*@?([A-Za-z]+)\s*([,:])?\s+(.+)$/.exec(String(msg)); if (!mt) return false
  var who = mt[1].toLowerCase(), comma = !!mt[2], rest = mt[3]
  var all = rzoMembers(server), targets
  if (RZO_GROUP.test(who)) { if (!comma) return false; targets = all.filter(k => k.h) }
  else targets = all.filter(k => k.name.toLowerCase() == who)
  if (!targets.length) return false
  // on a server "everyone" means your own kitsune, and a name another player's kitsune also answers to means yours
  var mine = targets.filter(k => { try { return by && by.player && k.h && k.h.bond && k.h.bond.owner && String(k.h.bond.owner) == String(by.player.uuid) } catch (e) { return false } })
  if (mine.length) targets = mine
  else if (RZO_GROUP.test(who) && by && by.player) targets = targets.filter(k => rzoMay(server, k, by))
  if (!targets.length) return false
  if (!comma && !rzoParse(rest)) return false   // "Hikari is stuck again" is talk about her, not an order
  var took = false
  targets.forEach(k => {
    var r = rzoGive(server, k, rest, by, true)
    if (r == 'away' && by && by.player) { try { by.player.tell(Text.of(k.name + ' is too far away to hear you (not loaded).').gray()) } catch (e) { } }
    took = true
  })
  return took
}

// ---- the driver: once a second, every kitsune with an order and free hands takes its next step ----
function rzoBusy(id) {
  var pl = rzpPlans[id]; if (pl && pl.state == 'running') return true
  var j = rzhJobs[id]; if (j && ['walking', 'digging', 'looking', 'pickup', 'approach', 'working', 'clearing', 'chasing'].indexOf(String(j.state)) >= 0) return true
  return false
}
function rzoRun(ctx, skill, vars, doing) {   // start one of her plans for this order
  var server = ctx.server, k = ctx.k
  rzcWith(k.board, () => rzcStart(server, k.h, k.m, skill, vars || {}, doing || skill))
  var pl = rzpPlans[k.id]; ctx.o.planSeq = pl ? pl.seq : null
  k.m.cur = 'order'
}
function rzoRecall(server, k) {   // under an order but out of the loaded world (a restart, or the ground let go of her): load where she last stood
  var o = k.m.order; if (!o.at || server.tickCount % 100 != 11) return
  var lv = server.overworld(), cx = o.at[0] >> 4, cz = o.at[1] >> 4, key = cx + ',' + cz
  var mine = rzhForced[k.id] || {}   // (her own note that she holds the chunk is not proof: the world's list is)
  if (!lv.getForcedChunks().contains($HChunkPos.asLong(cx, cz))) { lv.setChunkForced(cx, cz, true); mine[key] = true; rzhForced[k.id] = mine; rzhForcedAt[k.id] = 'recall'; rzhForcedSave() }
}
// 2026-12-11: a kitsune stood sixteen minutes by her kiln, setting one thing down and picking it up again, twenty small jobs
// started and none of them getting anywhere, and nothing said so: I found it by chance. Work moves her or changes what she
// carries (a tool wears, a support is set, ore comes in). When twenty jobs and three minutes have gone by and she has been in
// no more than three states of place and pack, she is going round in circles, and she says so, with what she was at and what
// last went wrong. It ends nothing (the cure belongs to whatever went round); it makes the fault seen, in chat and in the log.
function rzoCircle(server, k, o, doing) {
  try {
    var h = k.h, t = server.tickCount, w = o.circ
    if (!w || t < w.t) w = o.circ = { t: t, n: 0, sigs: {} }
    var sig = [Math.floor(h.getX() / 4), Math.floor(h.getY() / 4), Math.floor(h.getZ() / 4)].join(',') + '|' + rzhPack(h).join(';')
    w.n++; w.sigs[sig] = 1
    if (Object.keys(w.sigs).length > 3) { o.circ = { t: t, n: 0, sigs: {}, saidAt: w.saidAt }; return }
    if (w.n >= 20 && t - w.t >= 3600 && (!w.saidAt || t < w.saidAt || t - w.saidAt > 12000)) {
      w.saidAt = t
      var mins = Math.round((t - w.t) / 1200)
      rzoSay(server, k, 'I have been going round in circles for ' + mins + ' minutes and getting nowhere: ' + String(doing || k.m.doing || o.text) + (o.lastWhy ? ' (' + o.lastWhy + ')' : '') + '.')
      console.warn('[rzstall] ' + k.name + ': ' + w.n + ' jobs in ' + mins + ' min with no change of place or pack: ' + String(doing || k.m.doing))
    }
  } catch (e) { }
}
function rzoDrive(server, k) {
  var m = k.m, o = m.order, id = k.id
  if (o && !k.h && o.state == 'active') { rzoRecall(server, k); return false }
  // 2026-12-11: someone cleared the world's force-loaded chunks (/forceload remove all) and she stood frozen for five minutes: loaded, but in
  // a part of the world that no longer moved, and her own notes said it was still held. Every 5 s she checks that the ground under her is alive.
  if (o && k.h && server.tickCount % 100 == 1) { try { if (!k.h.level.isPositionEntityTicking(k.h.blockPosition())) { rzhForcedAt[k.id] = null; rzhForced[k.id] = {}; rzhStay[k.id] = true; rzhKeepLoaded(k.h.level, k.h, true) } } catch (e) { } }
  if (!o || !k.h) return false
  // 2026-12-11: the server's tick count starts from nothing at every start, and these two times are kept in her notes across it.
  // After a restart a wait of ten seconds read as hours away: she stood with an order and no work. A time further off than any
  // wait she is ever given is a leftover and is dropped.
  if (o.waitUntil && o.waitUntil - server.tickCount > 1200) o.waitUntil = 0
  if (o.until && o.until - server.tickCount > 12000) o.until = server.tickCount + 600
  if (o.state == 'held') { if (o.until && server.tickCount > o.until) { if (o.verb == 'hold') rzoSay(server, k, 'Going back to my work.'); rzoEnd(server, k, 'released'); return true } return false }
  if (o.state != 'active') { delete m.order; return true }
  rzhStay[id] = true
  try { rzhKeepLoaded(k.h.level, k.h, true) } catch (e) { }   // she works where she was sent, even with nobody near
  o.at = [Math.floor(k.h.getX()), Math.floor(k.h.getZ())]
  if (rzoBusy(id)) return false
  if (o.waitUntil && server.tickCount < o.waitUntil) return false
  var c = rzcWith(k.board, () => rzcGet())
  // her life first: a meal when she is hungry and there is one
  if (m.hunger != null && m.hunger < 30 && o.verb != 'eat' && (m.fails && m.fails.eat || 0) < 3) {
    var food = rzcWith(k.board, () => rzcFindIn(server, 'edible'))
    if (food) { rzcWith(k.board, () => rzcStart(server, k.h, m, 'col_eat', { at: food }, 'going to eat (hunger ' + m.hunger + '), then back to the order')); m.cur = 'eat'; o.planSeq = null; return true }
  }
  // how the plan she ran for this order ended
  var res = null, pl = rzpPlans[id]
  if (o.planSeq && pl && pl.seq == o.planSeq) {
    res = pl.state == 'done' ? 'done' : pl.state == 'stopped' ? 'stopped' : 'stuck: ' + String(rzcTail(pl.log, 1)[0] || '').replace(/^\d+s /, '').replace(/^STUCK /, '')
    o.planSeq = null; m.cur = null
    if (res != 'done') o.lastWhy = res.replace(/^stuck: /, '')
  }
  var V = RZO_VERBS[o.verb], ctx = rzoCtx(server, k, o), out
  try { out = V.step(ctx, res) } catch (e) { console.error('[rzorder] ' + k.name + ' ' + o.verb + ': ' + e + (e && e.stack ? ' | ' + e.stack : '')); out = { blocked: 'something went wrong in my head (' + e + ')' } }
  if (!out) return false
  if (out.run) { rzoCircle(server, k, o, out.doing); try { rzoRun(ctx, out.run, out.vars, out.doing) } catch (e) { rzoSay(server, k, 'I can\'t: ' + e); rzoEnd(server, k, 'failed to start ' + out.run + ': ' + e) } return true }
  if (out.wait) { o.waitUntil = server.tickCount + Number(out.wait); if (out.doing && m.doing != out.doing) { m.doing = out.doing; return true } return false }
  if (out.done != null) {
    if (out.done) rzoSay(server, k, out.done)
    if (out.linger) { o.state = 'held'; o.until = server.tickCount + Number(out.linger); m.doing = 'waiting by ' + o.by; return true }
    rzoEnd(server, k, 'done'); return true
  }
  if (out.blocked != null) { rzoSay(server, k, 'I can\'t go on: ' + out.blocked); rzoEnd(server, k, 'blocked: ' + out.blocked); return true }
  return false
}
ServerEvents.tick(event => {
  var server = event.server
  var t = server.tickCount
  if (t % 5 != 1) return
  if (!rzoAny && t % 100 != 11) return   // nobody is under orders: only look again every 5 s (an order given meanwhile sets the flag itself)
  try {
    var dirty = {}, any = false
    rzoMembers(server).forEach(k => {
      if (k.h && (t % 20 == 1 || t % 100 == 11)) { try {   // what she is doing, on her right-click panel
        var rep = (k.m.order ? 'told "' + k.m.order.text + '": ' : '') + String(k.m.doing || '')
        if (String(k.h.job) == 'direct' && String(k.h.lastReport) != rep) k.h.lastReport = rep } catch (e) { } }
      if (!k.m.order) return
      any = true
      try { if (rzoDrive(server, k)) dirty[k.board] = true } catch (e) { console.error('[rzorder] drive ' + k.name + ': ' + e) }
      if (t % 200 == 11) dirty[k.board] = true   // long work (a mine) keeps its notes on the board even when nothing else saves it
    })
    rzoAny = any
    Object.keys(dirty).forEach(bn => { try { rzcWith(bn, () => rzcSave()) } catch (e) { } })
  } catch (e) { console.error('[rzorder] tick: ' + e) }
})

// the colony's own decision stands back while she has an order
if (typeof rzoBaseDecide == 'undefined') {
  var rzoBaseDecide = rzcDecide
  rzcDecide = function (server, id, h, m) { if (rzoActive(m)) return; return rzoBaseDecide(server, id, h, m) }
}

// ---- the verbs ----
function rzoDist(h, p) { return Math.sqrt(Math.pow(h.getX() - (p.x + 0.5), 2) + Math.pow(h.getZ() - (p.z + 0.5), 2)) }
function rzoList(a) { return a.length ? a.join(', ') : 'nothing' }
function rzoPackLine(h) { var p = rzhPack(h), hd = rzhStack(h.getMainHandItem()); return (hd ? 'in hand ' + rzoShort(hd) + '; ' : '') + (p.length ? p.map(rzoShort).join(', ') : 'an empty pack') }
function rzoShort(s) {   // 'tfc:rock/loose/dacite x3' or an id -> the item's own name, as the game shows it
  var mt = /^(\S+?)(?: x(\d+))?$/.exec(String(s)), id = mt ? mt[1] : String(s), n = mt && mt[2] ? ' x' + mt[2] : ''
  try { var it = $HReg.ITEMS.getValue(new $HRL(id)), nm = String(new $HItemStack(it).getHoverName().getString()); if (nm && !/^(item|block)\./.test(nm) && nm != 'Air') return nm.toLowerCase() + n } catch (e) { }
  return id.replace(/^[a-z_0-9]+:/, '').replace(/\//g, ' ').replace(/_/g, ' ') + n
}
function rzoN(n, id) { var nm = rzoShort(id); return n + ' ' + (n > 1 && !/s$/.test(nm) ? nm + 's' : nm) }

RZO_VERBS.hold = {
  start: ctx => { ctx.o.state = 'held'; ctx.o.until = ctx.server.tickCount + 6000; ctx.m.doing = 'waiting (told to stop by ' + ctx.o.by + ')'; ctx.say('Stopping. I\'ll wait here. Say "carry on" when I should go back to work.') },
  step: ctx => null
}
RZO_VERBS.free = {
  now: ctx => { var had = ctx.m.order; if (had) { rzoHalt(ctx.server, ctx.k); rzoEnd(ctx.server, ctx.k, 'released by ' + ctx.o.by) } ctx.say(had ? 'Back to my own work.' : 'I\'m at my own work already.') }
}
RZO_VERBS.come = {
  start: ctx => ctx.say('Coming.'),
  step: (ctx, res) => {
    var to = rzoWhere(ctx.server, ctx.o); if (!to) return { blocked: 'I don\'t know where you are' }
    if (rzoDist(ctx.h, to) < 4.5 && Math.abs(ctx.h.getY() - to.y) < 6) return { done: 'I\'m here.', linger: 2400 }
    if (ctx.o.n >= 6) return { blocked: 'I can\'t find a way to you' + (ctx.o.lastWhy ? ' (' + ctx.o.lastWhy + ')' : '') }
    ctx.o.n++
    return { run: 'ord_goto', vars: { to: to }, doing: 'coming to ' + ctx.o.by }
  }
}
RZO_VERBS.follow = {
  start: ctx => ctx.say('Right behind you.'),
  step: (ctx, res) => {
    var p = ctx.player; if (!p) return { done: 'I\'ve lost sight of you. Back to my work.' }
    var to = { x: Math.floor(p.getX()), y: Math.floor(p.getY()), z: Math.floor(p.getZ()) }
    if (rzoDist(ctx.h, to) < 5) { ctx.o.n = 0; ctx.m.doing = 'following ' + ctx.o.by; return { wait: 20 } }
    if (res && res != 'done') ctx.o.n++; else ctx.o.n = 0
    if (ctx.o.n >= 8) return { blocked: 'I can\'t keep up: no way to where you went' + (ctx.o.lastWhy ? ' (' + ctx.o.lastWhy + ')' : '') }
    return { run: 'ord_goto', vars: { to: to }, doing: 'following ' + ctx.o.by }
  }
}
RZO_VERBS.home = {
  start: ctx => ctx.say('Heading home.'),
  step: (ctx, res) => {
    var to = ctx.c.places && ctx.c.places.home ? ctx.c.places.home : ctx.c.center; if (!to) return { blocked: 'I have no home yet' }
    if (rzoDist(ctx.h, to) < 5) return { done: 'I\'m home.' }
    if (ctx.o.n >= 6) return { blocked: 'I can\'t find the way home' + (ctx.o.lastWhy ? ' (' + ctx.o.lastWhy + ')' : '') }
    ctx.o.n++
    return { run: 'ord_goto', vars: { to: to }, doing: 'going home' }
  }
}
RZO_VERBS['goto'] = {
  check: ctx => { var a = ctx.o.args; if (a.place && !(ctx.c.places && ctx.c.places[a.place])) return 'I don\'t know a place called "' + a.place.replace(/_/g, ' ') + '". I know: ' + rzoList(Object.keys(ctx.c.places || {}).filter(p => !/_(site|mid|door|done)$/.test(p)).slice(0, 14).map(p => p.replace(/_/g, ' '))) + '.'; return null },
  start: ctx => ctx.say('On my way' + (ctx.o.args.place ? ' to the ' + ctx.o.args.place.replace(/_/g, ' ') : '') + '.'),
  step: (ctx, res) => {
    var a = ctx.o.args, to = a.place ? ctx.c.places[a.place] : { x: a.x, y: a.y, z: a.z }
    if (rzoDist(ctx.h, to) < 3.5) return { done: 'I\'m there.', linger: 1200 }
    if (ctx.o.n >= 6) return { blocked: 'I can\'t get there' + (ctx.o.lastWhy ? ' (' + ctx.o.lastWhy + ')' : '') }
    ctx.o.n++
    return { run: 'ord_goto', vars: { to: to }, doing: 'walking to ' + (a.place || (to.x + ', ' + to.z)) }
  }
}
function rzoDoing(m) {   // her board line ("triage: basalt 3/64", "building her own house") in her own voice
  var d = String(m.doing || '').trim()
  if (!d || d == 'deciding') return 'between jobs, deciding what to do next'
  var t = /^triage: ([a-z_ ]+) (\d+)\/(\d+)/.exec(d)
  if (t) return 'helping stock up on ' + t[1].replace(/_/g, ' ') + ' (the stores have ' + t[2] + ' of the ' + t[3] + ' we want)'
  return d.replace(/\bher own\b/g, 'my own').replace(/\bher\b/g, 'my').replace(/\bherself\b/g, 'myself').replace(/\bshe is\b/g, 'I am').replace(/\bshe\b/g, 'I')
}
RZO_VERBS.status = {
  now: ctx => {
    var m = ctx.m, o = m.order
    var line = (o ? 'You told me to "' + o.text + '". ' : '') + 'I\'m ' + rzoDoing(m) + '.'
    if (m.last && !o) line += ' Before this: ' + String(m.last).replace(/^order /, 'your order ').replace(/^triage: ([a-z_ ]+) \d+\/\d+/, 'stocking up on $1').substring(0, 110).replace(/[. ]+$/, '') + '.'
    if (m.hunger != null) line += m.hunger < 35 ? ' I\'m hungry (' + m.hunger + '/100).' : ''
    line = line.replace(/STUCK /g, '')
    var tr = String(rzcTail(m.trouble, 1)[0] || '').replace(/^\d+s /, '').replace(/STUCK /g, '')
    if (tr && line.indexOf(tr.substring(0, 40)) < 0) line += ' Last trouble: ' + tr.substring(0, 100).replace(/[. ]+$/, '') + '.'
    ctx.say(line)
  }
}
RZO_VERBS.pack = { now: ctx => ctx.say('I have ' + rzoPackLine(ctx.h) + '.') }
RZO_VERBS.help = { now: ctx => ctx.say('You can tell me: ' + RZO_HELP.join(' · ') + '.') }
RZO_VERBS.eat = {
  step: (ctx, res) => {
    if (res == 'done') return { done: 'That\'s better.' }
    if (res) return { blocked: 'I couldn\'t eat (' + (ctx.o.lastWhy || res) + ')' }
    var food = rzcWith(ctx.board, () => rzcFindIn(ctx.server, 'edible')), has = false
    for (let i = 0; i < ctx.h.pack.getContainerSize(); i++) { var s = ctx.h.pack.getItem(i); if (!s.isEmpty() && s.getItem().isEdible()) has = true }
    if (has) { try { var r = rzhAct(ctx.server, { a: 'eat', h: ctx.id }); return { done: 'I ate ' + rzoShort(r.ate) + '.' } } catch (e) { } }
    if (!food) return { blocked: 'there is nothing to eat in my pack or the stores' }
    return { run: 'col_eat', vars: { at: food }, doing: 'going to eat' }
  }
}
RZO_VERBS.unload = {
  start: ctx => ctx.say('Putting my things away.'),
  step: (ctx, res) => {
    if (res == 'done') return { done: 'Done. I kept my tools.' }
    if (res) return { blocked: 'I couldn\'t put things away (' + (ctx.o.lastWhy || res) + ')' }
    if (!(ctx.c.places && ctx.c.places.store) && !(ctx.c.stores || []).length) return { blocked: 'we have no store to put things in' }
    return { run: 'ord_unload', vars: { item: '~^(?!tfc:(stone|metal)/)' }, doing: 'putting her things away' }
  }
}
RZO_VERBS.role = {
  now: ctx => {
    var roles = rzcWith(ctx.board, () => rzcRoles(ctx.server).roles || {}), want = ctx.o.args.role, hit = null
    Object.keys(roles).forEach(rk => { if (rk == want || String(roles[rk].title || '').toLowerCase().replace(/ /g, '_') == want || String(roles[rk].title || '').toLowerCase().split(/[ ,]/)[0] == want) hit = rk })
    if (!hit) { ctx.say('I don\'t know that work. The work here: ' + rzoList(Object.keys(roles)) + '.'); return }
    ctx.m.role = hit; ctx.m.why = 'told by ' + ctx.o.by
    try { rzcWith(ctx.board, () => { rzcNote(ctx.server, ctx.k.name + ' is now the ' + hit + ' (told by ' + ctx.o.by + ')'); rzcSave() }) } catch (e) { }
    ctx.say('I\'m the ' + String(roles[hit].title || hit).toLowerCase() + ' now.')
  }
}

// -- things: give, get, gather --
function rzoStacks(h, item) {   // [{id, n}] of what she carries that matches (hand included); item 'edible' = any food, '*' = everything but tools
  var out = {}, add = s => { if (s.isEmpty()) return; var id = rzhId(s), ok = item == '*' ? !/^tfc:(stone|metal)\/|firestarter/.test(id) : item == 'edible' ? s.getItem().isEdible() : new RegExp(item).test(id); if (ok) out[id] = (out[id] || 0) + s.getCount() }
  add(h.getMainHandItem()); for (let i = 0; i < h.pack.getContainerSize(); i++) add(h.pack.getItem(i))
  return Object.keys(out).map(id => ({ id: id, n: out[id] }))
}
function rzoHave(h, item) { var n = 0; rzoStacks(h, item).forEach(s => { n += s.n }); return n }
function rzoStoreCount(server, c, item) {   // how many of it lie in the colony's stores right now
  var lv = server.overworld(), rx = item == 'edible' ? null : new RegExp(item), R = c.radius || 48, cx0 = c.center.x >> 4, cz0 = c.center.z >> 4, rc = Math.ceil(R / 16), n = 0
  for (let dx = -rc; dx <= rc; dx++) for (let dz = -rc; dz <= rc; dz++) {
    if (!rzpLoaded(lv, cx0 + dx, cz0 + dz)) continue
    var bes = lv.getChunk(cx0 + dx, cz0 + dz).getBlockEntities().values().toArray()
    for (let i = 0; i < bes.length; i++) {
      var be = bes[i], p = be.getBlockPos(); if (!RZC_CONTAINER.test(String($HReg.BLOCKS.getKey(lv.getBlockState(p).getBlock())))) continue
      var cap = be.getCapability($HCaps.ITEM_HANDLER, null).orElse(null); if (!cap) continue
      for (let s = 0; s < cap.getSlots(); s++) { var st = cap.getStackInSlot(s); if (st.isEmpty()) continue; if (rx ? rx.test(rzhId(st)) : st.getItem().isEdible()) n += st.getCount() }
    }
  }
  return n
}
function rzoDrop(ctx, item, n) {   // set down up to n of what matches at her feet; -> ['8 stick', ...]
  var left = n == null ? 1e9 : n, out = []
  rzoStacks(ctx.h, item).forEach(s => {
    if (left <= 0) return
    var k = Math.min(left, s.n)
    try { var r = rzhAct(ctx.server, { a: 'drop', h: ctx.id, item: s.id, n: k }); if (r && r.dropped) { left -= Number(r.dropped); out.push(rzoN(Number(r.dropped), s.id)) } } catch (e) { }
  })
  return out
}
// The ways she can get more of a thing, best first: the colony's own way for that material (its help skill, at its place or
// where a scout saw it), then a plain gathering round where she stands. Each: { skill, vars, tool, doing }.
function rzoWays(ctx, t) {
  var server = ctx.server, c = ctx.c, R = rzcWith(ctx.board, () => rzcRoles(server)), mats = R.materials || {}, out = []
  ;(t.mats || []).forEach(mk => {
    var mt = mats[mk]; if (!mt || mt.blocked || !mt.help || !mt.help.skill) return
    var hp = mt.help, v = Object.assign({}, hp['with'] || {})
    if (hp.at) { var ap = c.places && c.places[hp.at]; if (!ap) return; v.home = ap }
    if (hp.near_find) { var kre = new RegExp(hp.near_find), best = null, bd = 1e18
      Object.keys(c.known || {}).forEach(kk => { if (!kre.test(kk)) return; var q = c.known[kk], d = Math.pow(q.x - ctx.h.getX(), 2) + Math.pow(q.z - ctx.h.getZ(), 2); if (d < bd) { bd = d; best = q } })
      if (best) v.home = { x: best.x, y: best.y, z: best.z }; else if (!hp.near_optional) return }
    out.push({ skill: String(hp.skill), vars: v, tool: hp.tool || null, doing: 'the colony\'s way (' + hp.skill + ')' })
  })
  if (t.gather) {
    var g = t.gather, here = { x: Math.floor(ctx.h.getX()), y: Math.floor(ctx.h.getY()), z: Math.floor(ctx.h.getZ()) }
    var gv = { re: g.re, item: '~' + (t.item == 'edible' ? '.' : t.item), n: g.n || 8, r: g.r || 40, home: here }
    var R2 = rzcWith(ctx.board, () => rzcRoles(server)), tl = g.tool && (R2.tools || {})[g.tool]
    if (tl) gv.tool = '~' + tl.item
    out.push({ skill: 'col_gather', vars: gv, tool: g.tool || null, doing: 'gathering round here' })
  }
  return out
}
function rzoToolStep(ctx, way) {   // null if she has the tool the way needs (or it needs none); else what to do about it
  if (!way.tool) return null
  var R = rzcWith(ctx.board, () => rzcRoles(ctx.server)), t = (R.tools || {})[way.tool]; if (!t) return null
  if (rzpCount(ctx.h, t.item) >= 1) return null
  var at = rzcWith(ctx.board, () => rzcFindIn(ctx.server, t.item, /placed_item|chest|vessel|tool_rack/))
  if (at && (ctx.o.toolTries || 0) < 2) { ctx.o.toolTries = (ctx.o.toolTries || 0) + 1; return { run: 'col_fetch', vars: { at: at, item: '~' + t.item, n: 1 }, doing: 'fetching a ' + way.tool + ' first' } }
  // none to be had: she makes one herself (knap a head from any loose rock, haft it on a stick), the way the toolsmith would
  if (t.head && t.craft && (ctx.o.toolMade || 0) < 2) {
    if (!ctx.o.toolMade) ctx.say('I need a ' + way.tool + ' for that and there is none to take. I\'ll make one first.')
    ctx.o.toolMade = (ctx.o.toolMade || 0) + 1; ctx.o.toolTries = 0
    return { run: 'col_make_tool', vars: { head: t.head, craft: t.craft, tool: '~' + t.item }, doing: 'making a ' + way.tool + ' first' }
  }
  return { noTool: way.tool }
}
// One step toward carrying `need` more of a thing: from a store, else by a way. -> a driver result, or { have: true }
function rzoAcquire(ctx, t, want, res) {
  var o = ctx.o, server = ctx.server, have = rzoHave(ctx.h, t.item)
  if (have >= want) return { have: true }
  if (res && res != 'done' && res != 'stopped') o.fails = (o.fails || 0) + 1
  if (res == 'done') o.fails = 0
  var st = rzcWith(ctx.board, () => rzcFindIn0(server, t.item))
  if (st && (o.fetchFails || 0) < 2) {
    if (o.stage == 'fetch' && res && res != 'done') o.fetchFails = (o.fetchFails || 0) + 1
    if ((o.fetchFails || 0) < 2) { o.stage = 'fetch'; return { run: 'col_fetch', vars: { at: { x: st.x, y: st.y, z: st.z }, item: t.item == 'edible' ? '~food/' : '~' + t.item, n: Math.min(want - have, st.n) }, doing: 'fetching ' + t.label + ' from the store' } }
  }
  if ((o.fails || 0) >= 3) return { blocked: 'I tried three times and could not get ' + t.label + (o.lastWhy ? ' (' + o.lastWhy + ')' : '') }
  var ways = rzoWays(ctx, t), noTool = null
  for (let i = (o.wayAt || 0); i < ways.length; i++) {
    var w = ways[i], ts = rzoToolStep(ctx, w)
    if (ts && ts.run) return ts
    if (ts && ts.noTool) { noTool = ts.noTool; continue }
    if (o.stage == 'way' && o.wayI == i && res && res != 'done' && res != 'stopped') { o.wayFails = (o.wayFails || 0) + 1; if (o.wayFails >= 2 && i + 1 < ways.length) { o.wayAt = i + 1; o.wayFails = 0; continue } }
    o.stage = 'way'; o.wayI = i
    return { run: w.skill, vars: w.vars, doing: 'getting ' + t.label + ': ' + w.doing }
  }
  if (noTool) return { blocked: 'I need a ' + noTool + ' to get ' + t.label + ' and there is none in the tool yard or the stores' }
  if (have > 0) return { have: true, short: true }
  return { blocked: st ? 'I could not take ' + t.label + ' out of the store' + (o.lastWhy ? ' (' + o.lastWhy + ')' : '') : 'there is no ' + t.label + ' in my pack or the stores, and I don\'t know a way to get more of it yet' }
}
function rzoThingCheck(ctx) {
  var a = ctx.o.args
  if (a.what == 'everything') { a.thing = { label: 'everything', item: '*' }; return null }
  var t = rzoThing(ctx.server, ctx.board, a.what)
  if (!t) return 'I don\'t know what "' + a.what + '" is.'
  a.thing = t
  return null
}
RZO_VERBS.give = {
  check: ctx => { var no = rzoThingCheck(ctx); if (no) return no; if (!rzoHave(ctx.h, ctx.o.args.thing.item)) return 'I\'m not carrying any ' + ctx.o.args.thing.label + '. I have ' + rzoPackLine(ctx.h) + '.'; return null },
  start: ctx => ctx.say(ctx.o.args.here ? 'Setting it all down.' : 'Bringing it over.'),
  step: (ctx, res) => {
    var a = ctx.o.args, to = a.here ? null : rzoWhere(ctx.server, ctx.o)
    if (to && rzoDist(ctx.h, to) > 3.5 && ctx.o.n < 5) { ctx.o.n++; return { run: 'ord_goto', vars: { to: to }, doing: 'bringing ' + a.thing.label + ' to ' + ctx.o.by } }
    var d = rzoDrop(ctx, a.thing.item, a.n)
    return d.length ? { done: 'Here: ' + d.join(', ') + '.', linger: a.here ? 0 : 600 } : { blocked: 'I had nothing of that left to give' }
  }
}
RZO_VERBS.get = {
  check: ctx => rzoThingCheck(ctx),
  start: ctx => { var a = ctx.o.args; a.n = a.n || 1; a.t0 = ctx.server.tickCount; ctx.say('I\'ll get ' + (a.n > 1 ? a.n + ' ' : '') + a.thing.label + '.') },
  step: (ctx, res) => {
    var a = ctx.o.args, t = a.thing
    if (ctx.o.stage != 'deliver') {
      var r = rzoAcquire(ctx, t, a.n, res)
      if (!r.have) return r
      ctx.o.stage = 'deliver'; ctx.o.n = 0; ctx.o.short = !!r.short; res = null
    }
    var to = rzoWhere(ctx.server, ctx.o)
    if (to && rzoDist(ctx.h, to) > 3.5 && ctx.o.n < 5) { ctx.o.n++; return { run: 'ord_goto', vars: { to: to }, doing: 'bringing ' + t.label + ' to ' + ctx.o.by } }
    var d = rzoDrop(ctx, t.item, a.n)
    if (!d.length) return { blocked: 'I lost the ' + t.label + ' on the way' }
    return { done: 'Here you are: ' + d.join(', ') + (ctx.o.short ? '. That is all I could get' + (ctx.o.lastWhy ? ' (' + ctx.o.lastWhy + ')' : '') : '') + '.', linger: 600 }
  }
}
RZO_VERBS.gather = {
  check: ctx => { var no = rzoThingCheck(ctx); if (no) return no; var t = ctx.o.args.thing; if (!rzoWays(ctx, t).length) return 'I know what ' + t.label + ' is, but not a way to gather it here yet.'; return null },
  start: ctx => { var a = ctx.o.args; a.n = a.n || a.thing.each || 8; a.base = rzoStoreCount(ctx.server, ctx.c, a.thing.item) + rzoHave(ctx.h, a.thing.item); ctx.say('Gathering ' + a.n + ' ' + a.thing.label + '.') },
  step: (ctx, res) => {
    var a = ctx.o.args, t = a.thing, o = ctx.o
    var now = rzoStoreCount(ctx.server, ctx.c, t.item) + rzoHave(ctx.h, t.item), got = now - a.base
    if (res && res != 'done' && res != 'stopped') o.fails = (o.fails || 0) + 1; else if (res == 'done') o.fails = 0
    if (got >= a.n || (o.fails || 0) >= 3 || o.stage == 'stow') {
      var carrying = rzoHave(ctx.h, t.item), hasStore = !!(ctx.c.places && ctx.c.places.store) || (ctx.c.stores || []).length > 0
      if (carrying > 0 && hasStore && o.stage != 'stow') { o.stage = 'stow'; return { run: 'ord_unload', vars: { item: t.item == 'edible' ? '~food/' : '~' + t.item }, doing: 'bringing the ' + t.label + ' to the store' } }
      if (got <= 0) return { blocked: 'I found no ' + t.label + (o.lastWhy ? ' (' + o.lastWhy + ')' : '') }
      return { done: (got >= a.n ? 'Done: ' : 'I only managed ') + got + ' ' + t.label + (carrying > 0 && !hasStore ? ', in my pack (we have no store).' : ', in the store.') + (got < a.n && o.lastWhy ? ' (' + o.lastWhy + ')' : '') }
    }
    var ways = rzoWays(ctx, t), noTool = null
    for (let i = (o.wayAt || 0); i < ways.length; i++) {
      var w = ways[i], ts = rzoToolStep(ctx, w)
      if (ts && ts.run) return ts
      if (ts && ts.noTool) { noTool = ts.noTool; continue }
      if (o.wayI == i && res && res != 'done' && res != 'stopped') { o.wayFails = (o.wayFails || 0) + 1; if (o.wayFails >= 2 && i + 1 < ways.length) { o.wayAt = i + 1; o.wayFails = 0; continue } }
      o.wayI = i
      if (w.vars.n != null) w.vars.n = Math.max(1, Math.min(Number(w.vars.n), a.n - got))   // a trip brings what is still missing, not the colony's usual load
      return { run: w.skill, vars: w.vars, doing: 'gathering ' + t.label + ' (' + got + '/' + a.n + '): ' + w.doing }
    }
    return { blocked: noTool ? 'I need a ' + noTool + ' to gather ' + t.label + ' and there is none in the tool yard or the stores' : 'I know no way to gather ' + t.label + ' here' }
  }
}

// ---- the bridge: orders from outside the game (tests), and a look at who was told what ----
var rzoBaseAct = (typeof rzoBaseAct != 'undefined' && rzoBaseAct) || rzhAct
rzhAct = function (server, req) {
  var a = String(req.a)
  if (a == 'order') {   // { to: name|'everyone', text, by?, x?, y?, z? }
    var by = { name: String(req.by || 'Claude'), id: null, x: req.x != null ? Number(req.x) : null, y: req.y != null ? Number(req.y) : null, z: req.z != null ? Number(req.z) : null, player: null }
    var who = String(req.to || '').toLowerCase(), all = rzoMembers(server), ts = RZO_GROUP.test(who) ? all.filter(k => k.h) : all.filter(k => k.name.toLowerCase() == who)
    if (!ts.length) throw 'no kitsune called ' + req.to + ' (here: ' + all.map(k => k.name).join(', ') + ')'
    return { results: ts.map(k => ({ to: k.name, result: rzoGive(server, k, String(req.text), by, true), order: k.m.order ? JSON.parse(JSON.stringify(k.m.order)) : null, said: rzcTail(k.m.said, 3) })) }
  }
  if (a == 'orders') return { kitsune: rzoMembers(server).map(k => ({ name: k.name, id: k.id, board: k.board, loaded: !!k.h, at: k.h ? [Math.floor(k.h.getX()), Math.floor(k.h.getY()), Math.floor(k.h.getZ())] : null, doing: String(k.m.doing || ''), order: k.m.order ? JSON.parse(JSON.stringify(k.m.order)) : null, said: rzcTail(k.m.said, 8), last: String(k.m.last || ''), plan: rzpPlans[k.id] ? rzpPlans[k.id].name + ' ' + rzpPlans[k.id].state : null })) }
  if (a == 'parseorder') return { norm: rzoNorm(String(req.text)), parsed: rzoParse(String(req.text)) }
  return rzoBaseAct(server, req)
}

// the bridge's own ops (its hearth op only passes the fields it knows): {op:'order', to, text, by?, x?, y?, z?} | {op:'orders'} | {op:'parseorder', text}
var rzoBaseOp = rzbOp
rzbOp = function (server, req) {
  var op = String(req.op)
  if (op != 'order' && op != 'orders' && op != 'parseorder') return rzoBaseOp(server, req)
  var q = { a: op }
  ;['to', 'text', 'by'].forEach(k => { if (req[k] != null) q[k] = String(req[k]) })
  ;['x', 'y', 'z'].forEach(k => { if (req[k] != null) q[k] = Number(String(req[k])) })
  try { return rzhAct(server, q) } catch (e) { return { error: String(e) } }
}

// ---- chat and /kit ----
PlayerEvents.chat(event => {
  try {
    var p = event.player
    if (rzoHear(p.server, String(event.message), rzoBy(p))) global.rzoHeard = { u: String(p.uuid), t: p.server.tickCount }   // zz_rz_ride.js: an order is not a ride note
  } catch (e) { console.error('[rzorder] chat: ' + e) }
})

function rzoCmdGive(src, who, text) {   // /kit <name or id> <order>
  var server = src.getServer(), p = null
  try { p = src.getPlayer() } catch (e) { p = null }
  var by = p ? rzoBy(p) : { name: 'the console', id: null, x: null, y: null, z: null, player: null }
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(String(who))) {   // her right-click panel names her by id; 0 = not an order (the panel then treats it as talk)
    var k = rzoMembers(server).filter(q => q.id == String(who))[0]
    if (!k || !rzoParse(text)) return 0
    rzoGive(server, k, text, by, true); return 1
  }
  if (!rzoHear(server, who + ', ' + text, by)) { try { src.sendSystemMessage(Text.of('[Kit] No kitsune called ' + who + ' here. /kit lists them.')) } catch (e) { } return 0 }
  return 1
}
ServerEvents.commandRegistry(event => {
  const { commands: Commands, arguments: Arguments } = event
  let ok = src => { try { return src.hasPermission(2) || !src.getServer().isDedicated() } catch (e) { return false } }
  let list = ctx => {
    var src = ctx.source, server = src.getServer(), a = rzoMembers(server)
    var tell = s => { try { src.sendSystemMessage(Text.of(s)) } catch (e) { console.info(s) } }
    if (!a.length) { tell('[Kit] No kitsune in this world yet.'); return 0 }
    tell('[Kit] Say a name and what you want, like "' + a[0].name + ', come here". ' + a.length + ' kitsune:')
    a.forEach(k => tell('  ' + k.name + (k.h ? '' : ' (far away)') + ' · ' + String(k.m.role || 'no trade') + ' · ' + (k.m.order ? 'ORDER "' + k.m.order.text + '" (' + k.m.order.state + '): ' : '') + String(k.m.doing || '').substring(0, 70)))
    return 1
  }
  let give = ctx => rzoCmdGive(ctx.source, Arguments.WORD.getResult(ctx, 'name'), Arguments.GREEDY_STRING.getResult(ctx, 'order'))   // looked up when it runs: a script reload changes it
  let tree = root => root.requires(src => ok(src)).executes(list)
    .then(Commands.argument('name', Arguments.WORD.create(event)).then(Commands.argument('order', Arguments.GREEDY_STRING.create(event)).executes(give)))
  event.register(tree(Commands.literal('kit')))
  event.register(tree(Commands.literal('kitsune')))
})
console.info('[rzorder] orders loaded: ' + Object.keys(RZO_VERBS).join(', '))
