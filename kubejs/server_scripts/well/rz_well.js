// Fresh-water well (Milk's ask 2026-11-28; source parked/well-src).
// Rivers can be salty, so a small cobble + wood structure gives a fresh water source anywhere.
//
// Shape (center column C, one axis N-S or E-W):
//   y+3  beam:  B B B        three wood blocks over the shaft (planks, slabs, stairs, logs, support beams)
//   y+2  posts: P . P        a wooden post on two opposite sides (logs, fences, support beams)
//   y+1  posts: P . P
//   y    ring:  8 cobblestone (any rock) around the center; the center is open and has a floor under it
// When it is complete the center fills with fresh water (minecraft:water), and it refills itself, so buckets,
// jugs, barrels and drinking by hand all work and the well never runs dry. Break any piece and it stops.
// Block tags: rzpack:well/stone, rzpack:well/post, rzpack:well/beam. Preview: Field Almanac > Survival > The Well.

const RZW_KEY = 'rz_wells'
const RZW_REFRESH = 40 // ticks between refill passes
let rzwCache = null

function rzwLoad(server) {
  if (rzwCache == null) {
    let s = server.persistentData.getString(RZW_KEY)
    rzwCache = []
    if (s && s.length > 0) { try { rzwCache = JSON.parse(s) } catch (e) { rzwCache = [] } }
  }
  return rzwCache
}
function rzwSave(server) { server.persistentData.putString(RZW_KEY, JSON.stringify(rzwCache)) }

function rzwId(level, x, y, z) { return String(level.getBlock(x, y, z).id) }
function rzwTag(level, x, y, z, tag) { return level.getBlock(x, y, z).hasTag(tag) }

const RZW_OPEN = {
  'minecraft:air': 1, 'minecraft:cave_air': 1, 'minecraft:water': 1,
  'tfc:salt_water': 1, 'tfc:river_water': 1, 'tfc:spring_water': 1
}

// Returns true when (cx,cy,cz) is the center of a complete well.
function rzwIsWell(level, cx, cy, cz) {
  if (!RZW_OPEN[rzwId(level, cx, cy, cz)]) return false
  let floor = level.getBlock(cx, cy - 1, cz)
  if (RZW_OPEN[String(floor.id)]) return false
  for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
    if (dx == 0 && dz == 0) continue
    if (!rzwTag(level, cx + dx, cy, cz + dz, 'rzpack:well/stone')) return false
  }
  // axis 0: posts north/south (beam runs along z); axis 1: posts east/west (beam along x)
  for (let axis = 0; axis < 2; axis++) {
    let ax = axis == 1 ? 1 : 0, az = axis == 0 ? 1 : 0
    let ok = true
    for (let s = -1; s <= 1 && ok; s += 2) {
      for (let h = 1; h <= 2 && ok; h++) {
        if (!rzwTag(level, cx + ax * s, cy + h, cz + az * s, 'rzpack:well/post')) ok = false
      }
    }
    for (let s = -1; s <= 1 && ok; s++) {
      if (!rzwTag(level, cx + ax * s, cy + 3, cz + az * s, 'rzpack:well/beam')) ok = false
    }
    if (ok) return true
  }
  return false
}

function rzwIsSource(level, x, y, z) {
  let b = level.getBlock(x, y, z)
  return String(b.id) == 'minecraft:water' && String(b.properties.get('level')) == '0'
}

function rzwFill(level, x, y, z) {
  if (!rzwIsSource(level, x, y, z)) level.getBlock(x, y, z).set('minecraft:water')
}

function rzwDim(level) { return String(level.dimension) }

function rzwKnown(server, dim, x, y, z) {
  let list = rzwLoad(server)
  for (let i = 0; i < list.length; i++) {
    let w = list[i]
    if (w.d == dim && w.x == x && w.y == y && w.z == z) return true
  }
  return false
}

// Look for a well this block could belong to, and register + fill any that is now complete.
function rzwScanAround(server, level, x, y, z, player) {
  let dim = rzwDim(level)
  for (let dy = 0; dy <= 3; dy++) for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
    let cx = x + dx, cy = y - dy, cz = z + dz
    if (rzwKnown(server, dim, cx, cy, cz)) continue
    if (!rzwIsWell(level, cx, cy, cz)) continue
    rzwLoad(server).push({ d: dim, x: cx, y: cy, z: cz })
    rzwSave(server)
    rzwFill(level, cx, cy, cz)
    server.runCommandSilent('execute in ' + dim + ' run playsound minecraft:item.bucket.empty block @a ' + cx + ' ' + cy + ' ' + cz + ' 1 0.8')
    if (player) player.setStatusMessage(Text.aqua('The well fills with fresh water.'))
  }
}

BlockEvents.placed(event => {
  let b = event.block
  if (!(b.hasTag('rzpack:well/stone') || b.hasTag('rzpack:well/post') || b.hasTag('rzpack:well/beam'))) return
  let level = event.level, server = event.level.server, player = event.player
  let x = b.x, y = b.y, z = b.z
  // the placed state is in the world already, but wait a tick so multi-block placements settle
  server.scheduleInTicks(1, () => rzwScanAround(server, level, x, y, z, player))
})

// Clearing the shaft (digging the center out) can complete a well too.
BlockEvents.broken(event => {
  let b = event.block
  let level = event.level, server = event.level.server, player = event.player
  let x = b.x, y = b.y, z = b.z
  // only the center (the shaft) matters here: breaking a ring/post/beam block can never complete a well
  server.scheduleInTicks(1, () => {
    if (rzwIsWell(level, x, y, z) && !rzwKnown(server, rzwDim(level), x, y, z)) rzwScanAround(server, level, x, y, z, player)
  })
})

// Refill pass: keeps each loaded well's center a water source; drops wells whose structure is gone.
ServerEvents.tick(event => {
  let server = event.server
  if (server.tickCount % RZW_REFRESH != 0) return
  let list = rzwLoad(server)
  if (list.length == 0) return
  let levels = {}
  server.allLevels.forEach(l => { levels[rzwDim(l)] = l })
  let changed = false
  let BlockPos = Java.loadClass('net.minecraft.core.BlockPos')
  let keep = []
  for (let i = 0; i < list.length; i++) {
    let w = list[i]
    let level = levels[w.d]
    if (!level) { keep.push(w); continue }
    if (!level.isLoaded(new BlockPos(w.x, w.y, w.z)) || !level.isLoaded(new BlockPos(w.x + 1, w.y, w.z + 1)) || !level.isLoaded(new BlockPos(w.x - 1, w.y, w.z - 1))) { keep.push(w); continue }
    if (rzwIsWell(level, w.x, w.y, w.z)) {
      keep.push(w)
      rzwFill(level, w.x, w.y, w.z)
    } else changed = true
  }
  if (changed) { rzwCache = keep; rzwSave(server) }
})
