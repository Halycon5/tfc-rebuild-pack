// priority: 20
// Reizor loads scripts in directory order on Linux: keep the colony's own load order bridge > hearth > know > mine > orders > planner > shrinecamps
// RZ Planner, kitsune side (Milk 2026-12-08). Source: parked/planner-src (README.md). Needs the rzplanner mod, which writes:
//   rz_plans/<name>.json      the plan as drawn (ink line marks, or the old planner map)
//   rz_plans/<name>.bp.json   its blocks as designed blueprint cells in world coordinates (origin 0 0 0), bottom up, + needs;
//                             0.4.0: "project", per cell "f" (which mark), "marked" (per mark: when it was made, ms)
//   rz_plans/assign.json      {"modes": {"Akane": "own"|"player"|"project:<p>"}, "supply": {x,y,z,dim}, "order": [plan names],
//                              "projects": {"<p>": {"paused": false, "supply": {x,y,z,dim}}}}
// Milk: "Manual control means being able to toggle whether they continue working on their own projects autonomously, or on the
// player's projects and blueprints." Materials: what she carries, the project's supply chest (else the main one), the colony
// stores, then the triage list gathers what can be gathered.
// Projects (blueprints Job 13, 2026-12-15): a kitsune on a project builds only its plans. A mark is left alone for a few seconds
// after it was made (you may still be dragging the next one). Two kitsune on one project take different marks. When the project
// has nothing left she waits by it a minute for more, then does her own work until there is more. Pausing the project, erasing
// what she is building, or taking her off it stops the build at once. Order: "<name>, work on project <p>" / "work on your own".
//
// Nothing in zz_rz_hearth.js is edited: this file wraps rzcDecide, rzcTriage and rzhAct (loaded after it), and adds its
// one skill through RZP_EXTRA_SKILLS. A kitsune on "own" (the default) is untouched.

var RZPL = 'rz_plans/'
var RZPL_FRESH = 4000   // ms: a mark is left alone this long after it was made
var RZPL_WAIT = 1200    // ticks: an assigned kitsune waits this long by a finished project for more marks
var rzplMemo = { t: -1, a: null, bps: {}, bpsAt: -1 }
var rzplNeeds = {}   // block/item id -> how many the active plans still lack (no one has any): fed to the triage list

if (typeof RZP_EXTRA_SKILLS != 'undefined' && RZP_EXTRA_SKILLS.indexOf(RZPL + 'planner_skills.json') < 0) RZP_EXTRA_SKILLS.push(RZPL + 'planner_skills.json')

function rzplAssign(server) {
  if (rzplMemo.t != server.tickCount) { rzplMemo.t = server.tickCount; try { rzplMemo.a = rzpNorm(JsonIO.read(RZPL + 'assign.json')) || {} } catch (e) { rzplMemo.a = {} } }
  return rzplMemo.a
}
function rzplMode(server, name) {   // 'own', 'player' (all your plans) or 'project:<p>'
  var a = rzplAssign(server), v = String((a.modes && a.modes[name]) || 'own')
  return v == 'player' || v.indexOf('project:') == 0 ? v : 'own'
}
function rzplProjOf(bp) { return String((bp && bp.project) || 'main') }
function rzplPaused(a, p) { return !!(a.projects && a.projects[p] && a.projects[p].paused) }
function rzplSupply(a, p) { return (a.projects && a.projects[p] && a.projects[p].supply) || a.supply || null }

function rzplPlans(server) {   // the active plans' blueprints, in Milk's order; re-read at most every 2 s
  if (server.tickCount - rzplMemo.bpsAt < 40 && rzplMemo.list) return rzplMemo.list
  var a = rzplAssign(server), out = []
  ;(a.order || []).forEach(n => {
    var bp = null; try { bp = rzpNorm(JsonIO.read(RZPL + n + '.bp.json')) } catch (e) { }
    if (bp && bp.active !== false && (!bp.dim || bp.dim == 'minecraft:overworld') && bp.cells && bp.cells.length) out.push({ name: String(n), bp: bp, project: rzplProjOf(bp) })
  })
  rzplMemo.list = out; rzplMemo.bpsAt = server.tickCount
  return out
}
function rzplFor(server, mode) {   // the plans this kitsune works: all your plans, or one project's; never a paused project's
  var a = rzplAssign(server), proj = mode.indexOf('project:') == 0 ? mode.substring(8) : null
  return rzplPlans(server).filter(p => !rzplPaused(a, p.project) && (!proj || p.project == proj))
}

function rzplCell(r) {
  return { x: r.dx, y: r.dy, z: r.dz, opts: rzhStrs(r.blocks), items: rzhStrs(r.items), item: null, role: r.role, what: r.role || null, makes: null,
           facing: r.facing || null, half: r.half || null, axis: r.axis || null, against: null, optional: false, f: r.f == null ? null : Number(r.f), rzpl: true }
}
function rzplFresh(bp, r) {   // made in the last few seconds: you may still be marking it
  if (r.f == null || !bp.marked) return false
  var at = Number(bp.marked[Number(r.f)] || 0)
  return at > 0 && at > Date.now() - RZPL_FRESH
}

function rzplLeft(server, p) {   // the plan's cells not built yet, and how many more wait because they were only just marked
  var lv = server.overworld(), out = [], fresh = 0
  p.bp.cells.forEach(r => { var c = rzplCell(r); if (rzhBuildDone(lv, c)) return; if (rzplFresh(p.bp, r)) fresh++; else out.push(c) })
  out.fresh = fresh
  return out
}

function rzplCarries(h, id) { return rzpCount(h, '^' + id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$') > 0 }

function rzplChestHas(server, at, re) {   // the supply chest Milk marked: does it hold any of these?
  try {
    var be = server.overworld().getBlockEntity(new $HBlockPos(at.x, at.y, at.z))
    if (!be || !be.getContainerSize) return false
    for (let i = 0; i < be.getContainerSize(); i++) { var st = be.getItem(i); if (!st.isEmpty() && re.test(String(st.getItem().id || st.id))) return true }
  } catch (e) { }
  return false
}

function rzplJobBp(j) {   // 'rzplan.<name>' or 'rzplan.<name>@<mark>' -> {name, f}
  var s = String((j && j.bp) || '')
  if (s.indexOf('rzplan.') != 0) return null
  s = s.substring(7); var at = s.indexOf('@')
  return at < 0 ? { name: s, f: null } : { name: s.substring(0, at), f: Number(s.substring(at + 1)) }
}
var RZPL_OVER = ['done', 'error', 'stopped', 'arrived', 'stuck']

// ---- deciding: a kitsune on "your plans" or on a project ----
var rzplBaseDecide = rzcDecide
rzcDecide = function (server, id, h, m) {
  var mode = rzplMode(server, m.name)
  if (mode == 'own' || m.hunger < 35 || (typeof rzoActive == 'function' && rzoActive(m))) return rzplBaseDecide(server, id, h, m)   // hungry: eat first, as always; an order comes first too
  var a = rzplAssign(server), proj = mode.indexOf('project:') == 0 ? mode.substring(8) : null
  if (proj && rzplPaused(a, proj)) { m.planNote = 'project ' + proj + ' is paused'; return rzplBaseDecide(server, id, h, m) }
  var plans = rzplFor(server, mode), left = null, plan = null, fresh = 0
  for (let i = 0; i < plans.length; i++) { var l = rzplLeft(server, plans[i]); fresh += l.fresh; if (l.length && !left) { left = l; plan = plans[i] } }
  if (!left) {
    if (proj) {   // the project ran out of marks: wait by it a minute (you are probably marking the next bit), then her own work
      var w = m.rzplWait
      if (!w || w.p != proj) w = m.rzplWait = { p: proj, until: server.tickCount + RZPL_WAIT }
      if (fresh || server.tickCount < w.until) {
        m.doing = fresh ? 'waiting a moment: you are still marking ' + proj : 'waiting by ' + proj + ' for more marks'
        m.idleUntil = server.tickCount + 40; return
      }
      m.planNote = 'project ' + proj + ' has nothing left to build: her own work until you mark more'
      return rzplBaseDecide(server, id, h, m)
    }
    m.planNote = 'your plans are all built'; return rzplBaseDecide(server, id, h, m)   // nothing of yours to build: her own work meanwhile
  }
  m.rzplWait = null
  // what the plan still needs, by id
  var need = {}
  left.forEach(c => { var k = String(c.items[0] || c.opts[0]); need[k] = (need[k] || 0) + 1 })
  var ids = Object.keys(need)
  // 1. she carries some of it: build the nearest unbuilt mark she can fill (lowest first), one another kitsune is not on if she can
  var mine = left.filter(c => rzplCarries(h, String(c.items[0] || c.opts[0])))
  if (mine.length && (m.fails['plan_build'] || 0) < 3) {
    var taken = {}
    if (typeof rzhJobs != 'undefined') Object.keys(rzhJobs).forEach(oid => {
      var j = rzhJobs[oid], b = rzplJobBp(j)
      if (oid != id && b && b.name == plan.name && b.f != null && RZPL_OVER.indexOf(String(j.state)) < 0) taken[b.f] = true
    })
    // a mark she just tried and could place nothing of (nothing under it yet, say) waits 2 minutes, so she doesn't try it every beat
    var last = typeof rzhJobs != 'undefined' ? rzhJobs[id] : null, lb = rzplJobBp(last), skip = m.rzplSkip || {}
    if (lb && lb.name == plan.name && lb.f != null && String(last.state) == 'done' && !last.placed && !last.rzplSeen) { last.rzplSeen = true; skip[lb.f] = server.tickCount + 2400; m.rzplSkip = skip }
    var ok = mine.filter(c => c.f == null || !(skip[c.f] > server.tickCount)); if (ok.length) mine = ok
    var low = Math.min.apply(null, mine.map(c => c.y))   // another kitsune's mark is left to her, unless it is all that lies lowest
    var free = mine.filter(c => c.f == null || !taken[c.f]); if (free.length && Math.min.apply(null, free.map(c => c.y)) <= low) mine = free
    mine.sort((p, q) => p.y - q.y || (Math.pow(p.x - h.getX(), 2) + Math.pow(p.z - h.getZ(), 2)) - (Math.pow(q.x - h.getX(), 2) + Math.pow(q.z - h.getZ(), 2)))
    var c0 = mine[0], bpName = 'rzplan.' + plan.name + (c0.f != null ? '@' + c0.f : '')
    rzcStart(server, h, m, 'col_plan_build', { bp: bpName, at: { x: c0.x, y: c0.y, z: c0.z } },
      'building ' + (plan.project != 'main' ? 'project ' + plan.project + ', ' : 'your plan ') + plan.name + ' (' + left.length + ' blocks left)')
    m.cur = 'plan_build'; return
  }
  // 2. fetch it: the project's supply chest (else the main one) first, then any colony store
  var re = ids.map(k => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), rx = new RegExp('^(' + re + ')$'), sup = rzplSupply(a, plan.project)
  var from = sup && rzplChestHas(server, sup, rx) ? { x: sup.x, y: sup.y, z: sup.z } : null
  var where = from ? 'your supply chest' : 'the store'
  if (!from) { var f2 = rzcFindIn(server, '^(' + re + ')$', /placed_item|chest|vessel|barrel/); if (f2) from = { x: f2.x, y: f2.y, z: f2.z } }
  if (from && (m.fails['plan_fetch'] || 0) < 3) {
    rzcStart(server, h, m, 'col_fetch', { at: from, item: '~^(' + re + ')$', n: 32 }, 'fetching blocks for your plan ' + plan.name + ' from ' + where)
    m.cur = 'plan_fetch'; return
  }
  // 3. nobody has any: put it on the triage list (gatherable things get gathered; the rest waits for your chest) and help there
  ids.forEach(k => { rzplNeeds[k] = need[k] })
  m.planNote = 'your plan ' + plan.name + ' is waiting on: ' + ids.slice(0, 4).join(', ') + (ids.length > 4 ? ' ...' : '')
  return rzplBaseDecide(server, id, h, m)
}

// ---- the triage list: the plans' missing blocks raise the colony material they are made of ----
var rzplBaseTriage = rzcTriage
rzcTriage = function (server) {
  var out = rzplBaseTriage(server)
  if (!out || out._rzpl || !Object.keys(rzplNeeds).length) return out
  var mats = rzcRoles(server).materials || {}
  Object.keys(rzplNeeds).forEach(id => {
    var hit = null
    Object.keys(mats).forEach(k => { if (!hit && mats[k].item && new RegExp(mats[k].item).test(id)) hit = k })
    var e = hit ? out.filter(n => n.k == hit)[0] : null
    if (e) {
      if ((e.blockedRoles || []).indexOf('your plans') < 0) { e.blockedRoles = (e.blockedRoles || []).concat(['your plans']); e.urg = Math.round((e.urg + 1) * 100) / 100; e.score = Math.round(e.imp * e.urg * 100) / 100 }
    } else if (!hit) {
      out.push({ k: 'plan:' + id, tier: 'need', have: 0, target: rzplNeeds[id], score: 0, way: null, helpers: [], blockedRoles: ['your plans'],
                 why: 'no kitsune can gather ' + id + ': put some in your supply chest' })
    }
  })
  out.sort((p, q) => q.score - p.score)
  out._rzpl = true
  return out
}

// ---- "build" of a plan: the cells come from rz_plans/<name>.bp.json (only the ones not built yet, near her, that she carries,
// not just marked; with @<mark>, only that mark's) ----
var rzplBaseAct = rzhAct
rzhAct = function (server, req) {
  if (String(req.a) == 'build' && String(req.bp || '').indexOf('rzplan.') == 0) {
    if (typeof rzhJobs == 'undefined') throw 'rzplanner: the Hearth job table (rzhJobs) is not visible from this script'
    var b = rzplJobBp(req), nm = b.name, h = rzhGet(server, req), id = String(h.uuid)
    var bp = rzpNorm(JsonIO.read(RZPL + nm + '.bp.json'))
    if (!bp || !bp.cells) throw 'no plan ' + nm + ' in rz_plans'
    if (rzplPaused(rzplAssign(server), rzplProjOf(bp))) throw 'project ' + rzplProjOf(bp) + ' is paused'
    var lv = server.overworld(), cells = [], pend = {}
    bp.cells.forEach(r => {
      if (b.f != null && Number(r.f) != b.f) return
      if (rzplFresh(bp, r)) return
      var c = rzplCell(r)
      if (rzhBuildDone(lv, c)) return
      if (Math.pow(c.x - h.getX(), 2) + Math.pow(c.z - h.getZ(), 2) > 24 * 24) return
      if (!rzplCarries(h, String(c.items[0] || c.opts[0]))) return
      c.n = cells.length; cells.push(c); pend[c.x + ',' + c.y + ',' + c.z] = true
    })
    cells.sort((p, q) => p.y - q.y || p.n - q.n)
    if (!cells.length) throw 'nothing of ' + nm + ' near her that she has blocks for'
    rzhJobs[id] = { kind: 'build', bp: String(req.bp), upgrade: false, baseY: 0, cells: cells, pend: pend, i: 0, placed: 0, fails: 0, skipped: [], t: 0, limit: req.limit || 300, last: [h.getX(), h.getZ()], still: 0,
                    state: 'working', seq: server.tickCount * 100 + (++rzhSeq % 100), started: server.tickCount }
    return { job: { kind: 'build', seq: rzhJobs[id].seq, cells: cells.length } }
  }
  if (String(req.a) == 'colony' && String(req.item || '') == 'plans') {   // H.h('colony', item='plans'): what the planner side sees
    var a = rzplAssign(server)
    return { modes: a.modes || {}, supply: a.supply || null, projects: a.projects || {}, needs: rzplNeeds,
             plans: rzplPlans(server).map(p => { var l = rzplLeft(server, p); return { name: p.name, project: p.project, cells: p.bp.cells.length, left: l.length, fresh: l.fresh, needs: p.bp.needs, problems: p.bp.problems } }) }
  }
  return rzplBaseAct(server, req)
}

// ---- a build stops at once when its project is paused, what she is building is erased, or she is taken off it ----
function rzplStop(server, id, j, why) {
  j.state = 'stopped'
  var h = rzcEnt(server, id)
  try { if (h) rzhJobEnd(server, h.level, h, j, 'stopped: ' + why) } catch (e) { }
  try { var pl = rzpPlans[id]; if (pl && pl.state == 'running') pl.state = 'stopped' } catch (e) { }
  try { if (h) h.getNavigation().stop() } catch (e) { }
  if (typeof rzoMembers == 'function') rzoMembers(server).forEach(k => {   // not a failure: she takes up whatever comes next
    if (k.id != id) return
    k.m.cur = null; k.m.idleUntil = 0; k.m.last = 'plan build stopped: ' + why
    try { rzcWith(k.board, () => rzcSave()) } catch (e) { }
  })
  console.info('[rzplanner] ' + id.substring(0, 8) + ' build stopped: ' + why)
}
ServerEvents.tick(event => {
  var server = event.server, t = server.tickCount
  if (t % 20 != 7 || typeof rzhJobs == 'undefined') return
  try {
    var mine = Object.keys(rzhJobs).filter(id => { var j = rzhJobs[id]; return j && j.kind == 'build' && rzplJobBp(j) && RZPL_OVER.indexOf(String(j.state)) < 0 })
    if (!mine.length) return
    var a = rzplAssign(server), bps = {}, names = null
    mine.forEach(id => {
      var j = rzhJobs[id], b = rzplJobBp(j), why = null
      if (!(b.name in bps)) { var bp0 = null; try { bp0 = rzpNorm(JsonIO.read(RZPL + b.name + '.bp.json')) } catch (e) { } bps[b.name] = bp0 }
      var bp = bps[b.name], p = rzplProjOf(bp)
      if (!bp || !bp.cells) why = 'the plan ' + b.name + ' is gone'
      else if (bp.active === false) why = 'the plan ' + b.name + ' was paused'
      else if (rzplPaused(a, p)) why = 'project ' + p + ' was paused'
      else {
        if (!names) { names = {}; if (typeof rzoMembers == 'function') rzoMembers(server).forEach(k => { names[k.id] = k.name }) }
        var mode = names[id] ? rzplMode(server, names[id]) : null
        if (mode && mode != 'player' && mode != 'project:' + p) why = mode == 'own' ? 'she was sent back to her own work' : 'she was moved to ' + mode.substring(8)
        else {
          var ks = {}; bp.cells.forEach(r => { ks[r.dx + ',' + r.dy + ',' + r.dz] = true })
          var rest = (j.cells || []).slice(j.i || 0).filter(c => c.rzpl)
          if (rest.some(c => !ks[c.x + ',' + c.y + ',' + c.z])) why = 'you erased what she was building'
        }
      }
      if (why) rzplStop(server, id, j, why)
    })
  } catch (e) { console.error('[rzplanner] tick: ' + e) }
})

// ---- orders: "<name>, work on project <p>" / "work on your plans" / "work on your own" ----
if (typeof RZO_PATTERNS != 'undefined' && typeof RZO_VERBS != 'undefined') {
  RZO_PATTERNS.unshift(
    [/^(?:(?:go )?back to |do |work on |get on with )(?:your|her) own(?: work| things| stuff| projects?)?$|^(?:leave|stop working on|quit) the project$/, 'project', m => ({ mode: 'own' })],
    [/^(?:work on|build|help (?:me )?(?:with|build)) (?:my|our|the player'?s) plans$/, 'project', m => ({ mode: 'player' })],
    [/^(?:work on|help (?:me )?(?:with|build|on)|build|join)(?: the)? project ([a-z0-9_ -]+)$|^(?:work on|help (?:me )?with|build|join)(?: the)? ([a-z0-9_ -]+?) project$/, 'project', m => ({ project: (m[1] || m[2]).trim() })]
  )
  if (typeof RZO_HELP != 'undefined') RZO_HELP.push('work on project house', 'work on your own')
  RZO_VERBS.project = {
    now: ctx => {
      var St = Java.loadClass('milk.rzplanner.Store'), Sv = Java.loadClass('milk.rzplanner.Server'), args = ctx.o.args, mode, say
      if (args.mode == 'own') { mode = 'own'; say = 'Back to my own work.' }
      else if (args.mode == 'player') { mode = 'player'; say = 'I\'ll work on all your plans.' }
      else {
        var p = String(St.safe(args.project)), known = []
        St.projectNames().forEach(n => known.push(String(n)))
        if (known.indexOf(p) < 0) { ctx.say('I don\'t know a project called ' + p + '. Your projects: ' + known.join(', ') + '.'); return }
        mode = 'project:' + p; say = 'I\'ll work on ' + p + '.' + (rzplPaused(rzplAssign(ctx.server), p) ? ' It is paused, so I\'ll wait until you start it.' : '')
      }
      St.setMode(ctx.k.name, mode)
      rzplMemo.t = -1; ctx.m.rzplWait = null
      try { Sv.changed(ctx.k.name + ': ' + (mode == 'own' ? 'her own work' : mode == 'player' ? 'all your plans' : mode.substring(8))) } catch (e) { }
      ctx.say(say)   // a build that is not hers any more stops on the next check (the tick above); anything else she finishes
    }
  }
}
