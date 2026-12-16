// priority: 70
// Reizor loads scripts in directory order on Linux: keep the colony's own load order bridge > hearth > know > mine > orders > planner > shrinecamps
// RZ bridge (structures thread, 2026-12-01): lets Claude look at / edit Milk's open single-player world through files.
// Inert unless BOTH: the server is integrated (single-player / LAN, not dedicated) AND rz_bridge/ENABLED exists.
// (Test only: rz_bridge/ALLOW_DEDICATED also lets a dedicated server run it.)  Enable/disable live with /reload.
// Requests: rz_bridge/in.json  {"requests": [{"id": "r1", "op": "get_block", "x": 0, "y": 64, "z": 0}, ...]}
// Results:  rz_bridge/out.json {"processed": [ids], "results": {"r1": {...}}}  (last 200 kept)
// Ops: get_block{x,y,z} | scan_region{x1,y1,z1,x2,y2,z2} (<= 64^3) | set_block{x,y,z,block,state?,nbt?} |
//      fill{x1..z2,block,state?,mode?} | run_command{command} | players | save_structure{name,x,y,z,sx,sy,sz}
// Every op is in try/catch: a bad request returns {"error": ...} and never touches anything else. Optional "dim" per request.
var RZB_DIR = 'rz_bridge/'
let rzbOn = null, rzbDone = {}, rzbOrder = [], rzbResults = {}

function rzbFlag(name) { try { return JsonIO.read(RZB_DIR + name) != null } catch (e) { return false } }

function rzbEnabled(server) {
  if (rzbOn != null) return rzbOn
  rzbOn = false
  try {
    var rzbDed = server.isDedicated()
    if (rzbFlag('ENABLED') && (!rzbDed || rzbFlag('ALLOW_DEDICATED'))) rzbOn = true
    console.info('[rzbridge] ' + (rzbOn ? 'ENABLED' : 'inert') + ' (dedicated=' + rzbDed + ')')
    if (rzbOn) {
      var prev = JsonIO.read(RZB_DIR + 'out.json')
      if (prev && prev.processed) prev.processed.forEach(id => { rzbDone[String(id)] = true; rzbOrder.push(String(id)) })
      if (prev && prev.results) Object.keys(prev.results).forEach(k => { rzbResults[k] = prev.results[k] })
    }
  } catch (e) { console.error('[rzbridge] enable check failed: ' + e); rzbOn = false }
  return rzbOn
}

function rzbLevel(server, req) { return req.dim ? server.getLevel(String(req.dim)) : server.overworld() }

function rzbStateStr(block, state) {
  let s = String(block)
  if (state) { var ks = Object.keys(state); if (ks.length) s += '[' + ks.map(k => k + '=' + state[k]).join(',') + ']' }
  return s
}

function rzbBlockInfo(level, x, y, z) {
  var b = level.getBlock(x, y, z)
  var out = { id: String(b.id), props: {} }
  var props = b.properties
  if (props) Object.keys(props).forEach(k => { out.props[k] = String(props[k]) })
  try { var nbt = b.entityData; if (nbt) out.nbt = String(nbt) } catch (e) {}
  return out
}

function rzbOp(server, req) {
  var op = String(req.op)
  if (op == 'players') {
    return { players: server.players.map(p => ({ name: String(p.username), x: p.x, y: p.y, z: p.z, dim: String(p.level.dimension) })) }
  }
  if (op == 'run_command') {
    return { result: server.runCommandSilent(String(req.command)) }
  }
  var level = rzbLevel(server, req)
  if (op == 'get_block') return rzbBlockInfo(level, req.x, req.y, req.z)
  if (op == 'scan_region' || op == 'fill' || op == 'save_structure') {
    var x1 = Math.min(req.x1, req.x2), x2 = Math.max(req.x1, req.x2), y1 = Math.min(req.y1, req.y2), y2 = Math.max(req.y1, req.y2)
    var z1 = Math.min(req.z1, req.z2), z2 = Math.max(req.z1, req.z2)
    if (op == 'scan_region') {
      if ((x2 - x1 + 1) > 64 || (y2 - y1 + 1) > 64 || (z2 - z1 + 1) > 64) return { error: 'region over 64^3' }
      var palette = [], index = {}, blocks = []
      for (let y = y1; y <= y2; y++) for (let z = z1; z <= z2; z++) for (let x = x1; x <= x2; x++) {
        var b = level.getBlock(x, y, z)
        var id = String(b.id)
        if (id == 'minecraft:air' || id == 'minecraft:cave_air' || id == 'minecraft:void_air') continue
        var info = rzbBlockInfo(level, x, y, z)
        var key = rzbStateStr(info.id, info.props)
        if (index[key] == null) { index[key] = palette.length; palette.push(key) }
        var e = [x, y, z, index[key]]
        if (info.nbt) e.push(info.nbt)
        blocks.push(e)
      }
      return { from: [x1, y1, z1], to: [x2, y2, z2], palette: palette, blocks: blocks }
    }
    if (op == 'fill') {
      var cmd = 'fill ' + [x1, y1, z1, x2, y2, z2].join(' ') + ' ' + rzbStateStr(req.block, req.state) + (req.mode ? ' ' + req.mode : '')
      return { command: cmd, result: server.runCommandSilent(cmd) }
    }
  }
  if (op == 'set_block') {
    var cmd = 'setblock ' + [req.x, req.y, req.z].join(' ') + ' ' + rzbStateStr(req.block, req.state) + (req.nbt ? String(req.nbt) : '')
    return { command: cmd, result: server.runCommandSilent(cmd) }
  }
  if (op == 'save_structure') {
    // Same as a structure block in Save mode: generated/<ns>/structures/<path>.nbt, structure voids ignored.
    var $RL = Java.loadClass('net.minecraft.resources.ResourceLocation')
    var $BlockPos = Java.loadClass('net.minecraft.core.BlockPos')
    var $Vec3i = Java.loadClass('net.minecraft.core.Vec3i')
    var $Blocks = Java.loadClass('net.minecraft.world.level.block.Blocks')
    var mgr = server.getStructureManager()
    var rl = new $RL(String(req.name))
    var tpl = mgr.getOrCreate(rl)
    tpl.fillFromWorld(level, new $BlockPos(req.x, req.y, req.z), new $Vec3i(req.sx, req.sy, req.sz), false, $Blocks.STRUCTURE_VOID)
    return { saved: mgr.save(rl), name: String(rl) }
  }
  return { error: 'unknown op ' + op }
}

ServerEvents.tick(event => {
  var server = event.server
  if (server.tickCount % 10 != 0) return
  if (!rzbEnabled(server)) return
  let inp = null
  try { inp = JsonIO.read(RZB_DIR + 'in.json') } catch (e) { return }
  if (!inp || !inp.requests) return
  let changed = false
  inp.requests.forEach(req => {
    var id = String(req.id)
    if (rzbDone[id]) return
    rzbDone[id] = true; rzbOrder.push(id); changed = true
    let res
    try { res = rzbOp(server, req) } catch (e) { res = { error: String(e) } }
    rzbResults[id] = res
    console.info('[rzbridge] ' + id + ' ' + req.op + (res && res.error ? ' ERROR ' + res.error : ' ok'))
  })
  if (!changed) return
  while (rzbOrder.length > 200) { var old = rzbOrder.shift(); delete rzbResults[old] }
  try { JsonIO.write(RZB_DIR + 'out.json', { processed: rzbOrder, results: rzbResults }) } catch (e) { console.error('[rzbridge] write failed ' + e) }
})
