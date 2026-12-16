// priority: 60
// Reizor loads scripts in directory order on Linux: keep the colony's own load order bridge > hearth > know > mine > orders > planner > shrinecamps
// RZ Hearth hands (Hearth learning, 2026-12-06). Adds op "hearth" to the live bridge (zz_rz_bridge.js) so a Hearth can be
// directed one real action at a time: walk, break, place, use an item on a block (axe, saw, firestarter...), drop items,
// pick up, move items to/from containers, craft by recipe id. Every action is done the way a player would do it (through
// a stand-in player holding the Hearth's own item), so the world's rules apply: tools, drops, TFC collapses, placement.
// Every action and its result is appended to rz_teach/practice_<day>.json as practice data in the /teach event format.
// Same gate as the bridge (it only runs inside rzbOp). Requires rzshrine (rzshrine:hearth).
//
// req = {op:'hearth', a:<action>, h:<uuid, optional: last spawned>, ...}
//   spawn {x,y,z}                 summon a Hearth for direct control (persistent, job 'direct')
//   status                        position, hand, pack, walking state, last results
//   goto {x,y,z,speed?}           path there (check status: walking/arrived/stuck)
//   look {x1,y1,z1,x2,y2,z2}      blocks in a box (<= 24^3) around her, like scan_region
//   break {x,y,z}                 break with what she holds (must be within reach, 5)
//   place {x,y,z,item?,against?}  place the held block (or pack item) at x,y,z, clicking a solid neighbour
//   use {x,y,z,face?,ticks?,sneak?} right-click the block face with the held item; ticks>0 holds use (firestarter)
//   placeitem {x,y,z,item?,slot?} TFC place-item key: set the held item down on the ground (pit kiln start)
//   useitem {ticks?}              use the held item in the air
//   hold {item}                   take an item from the pack into the hand (hand goes back to the pack)
//   drop {item,n,x?,y?,z?}        throw n items onto a block (default: at her feet)
//   pickup {r?}                   collect loose items within r (default 3)
//   take/put {x,y,z,item,n}       container transfer
//   craft {recipe,times?}         make a crafting-table/knapping-style recipe from pack contents (no station check yet)
//   give {item,n}  (CHEAT, logged as such)   tp {x,y,z} (CHEAT)
var $HUUID = Java.loadClass('java.util.UUID')
var $HChunkPos = Java.loadClass('net.minecraft.world.level.ChunkPos')
var $HBlockPos = Java.loadClass('net.minecraft.core.BlockPos')
var $HDirection = Java.loadClass('net.minecraft.core.Direction')
var $HVec3 = Java.loadClass('net.minecraft.world.phys.Vec3')
var $HBHR = Java.loadClass('net.minecraft.world.phys.BlockHitResult')
var $HHand = Java.loadClass('net.minecraft.world.InteractionHand')
var $HItemStack = Java.loadClass('net.minecraft.world.item.ItemStack')
var $HItemEntity = Java.loadClass('net.minecraft.world.entity.item.ItemEntity')
var $HRL = Java.loadClass('net.minecraft.resources.ResourceLocation')
var $HReg = Java.loadClass('net.minecraftforge.registries.ForgeRegistries')
var $HFPF = Java.loadClass('net.minecraftforge.common.util.FakePlayerFactory')
var $HGameProfile = Java.loadClass('com.mojang.authlib.GameProfile')
var $HCaps = Java.loadClass('net.minecraftforge.common.capabilities.ForgeCapabilities')
var $HMobSpawnType = Java.loadClass('net.minecraft.world.entity.MobSpawnType')
var $HAABB = Java.loadClass('net.minecraft.world.phys.AABB')
var $HLiving = Java.loadClass('net.minecraft.world.entity.LivingEntity')
var $HSlot = Java.loadClass('net.minecraft.world.entity.EquipmentSlot')
var $HAttr = Java.loadClass('net.minecraft.world.entity.ai.attributes.Attributes')
var $HMth = Java.loadClass('net.minecraft.util.Mth')
var $HHeightmap = Java.loadClass('net.minecraft.world.level.levelgen.Heightmap$Types')
var $HVessel = Java.loadClass('net.dries007.tfc.common.capabilities.VesselLike')
var $HMold = Java.loadClass('net.dries007.tfc.common.capabilities.MoldLike')
var $HCast = Java.loadClass('net.dries007.tfc.common.recipes.CastingRecipe')
var $HHeat = Java.loadClass('net.dries007.tfc.common.capabilities.heat.HeatCapability')
var $HFA = Java.loadClass('net.minecraftforge.fluids.capability.IFluidHandler$FluidAction')

let rzhLastAim = null, rzhLast = null, rzhWalk = {}, rzhHold = {}, rzhLog = []
var RZH_REACH = 5.0

// Is this chunk really there? hasChunk says yes while it is still loading, and the first read of it then holds the whole server until
// it has loaded (2026-12-11: planner looks of 1.2 s each time she came home to a camp just coming into sight).
function rzpLoaded(lv, cx, cz) { try { return lv.getChunkSource().getChunkNow(cx, cz) != null } catch (e) { return lv.hasChunk(cx, cz) } }
function rzhId(st) { return st.isEmpty() ? null : String($HReg.ITEMS.getKey(st.getItem())) }
function rzhStack(st) { return st.isEmpty() ? null : rzhId(st) + (st.getCount() > 1 ? ' x' + st.getCount() : '') + (st.isDamageableItem() ? ' (' + (st.getMaxDamage() - st.getDamageValue()) + ' uses)' : '') }

function rzhGet(server, req) {
  var id = req.h ? String(req.h) : rzhLast
  if (!id) throw 'no hearth: spawn one first'
  var uuid = $HUUID.fromString(id)
  var lv = req.dim ? server.getLevel(String(req.dim)) : server.overworld()
  var e = lv.getEntity(uuid)
  if (!e) throw 'hearth ' + id + ' not loaded'
  rzhLast = id
  return e
}

function rzhPack(h) {
  var out = []
  for (let i = 0; i < h.pack.getContainerSize(); i++) { var s = h.pack.getItem(i); if (!s.isEmpty()) out.push(rzhStack(s)) }
  return out
}

function rzhAdd(h, st) {   // into the pack; what doesn't fit drops at her feet
  if (st.isEmpty()) return
  var rest = h.pack.addItem(st)
  if (!rest.isEmpty() && h.getMainHandItem().isEmpty()) { h.setItemInHand($HHand.MAIN_HAND, rest); return }
  var hd = h.getMainHandItem()   // the stack in her hand takes more of the same, as a player's hotbar slot would
  if (!rest.isEmpty() && Java.loadClass('net.minecraft.world.item.ItemStack').isSameItemSameTags(hd, rest)) {
    var mv = Math.min(rest.getCount(), hd.getMaxStackSize() - hd.getCount()); hd.grow(mv); rest.shrink(mv)
  }
  if (!rest.isEmpty()) { var ie = new $HItemEntity(h.level, h.getX(), h.getY() + 0.5, h.getZ(), rest); ie.setPickUpDelay(60); h.level.addFreshEntity(ie) }
}

// 2026-12-11: nine copper ingots lay in six places of her pack, since ingots poured at different times were of different heat
// when she took them and would not stack. Cold, they are all one thing, and nothing ever put them together again: her pack was
// "full", she could not pick up her ingot mold, and she stood sixteen minutes setting one thing down and picking it up again.
// A player tidies her pack; so does she. -> how many places came free
function rzhTidy(h) {
  var freed = 0; try { var IS = Java.loadClass('net.minecraft.world.item.ItemStack'), sz = h.pack.getContainerSize()
  for (let i = 0; i < sz; i++) { var a = h.pack.getItem(i); if (a.isEmpty()) continue
    for (let j = i + 1; j < sz && a.getCount() < a.getMaxStackSize(); j++) { var b = h.pack.getItem(j); if (b.isEmpty() || !IS.isSameItemSameTags(a, b)) continue
      var mv = Math.min(b.getCount(), a.getMaxStackSize() - a.getCount()); a.grow(mv); b.shrink(mv); if (b.isEmpty()) freed++ } } } catch (e) { }
  return freed
}

function rzhMatch(s, item) {   // exact id, or '~regex' over the id (an axe of any rock: '~/axe/')
  if (s.isEmpty()) return false
  item = String(item)
  return item.charAt(0) == '~' ? new RegExp(item.substring(1)).test(rzhId(s)) : rzhId(s) == item
}

function rzhFind(h, item) {   // pack slot holding item id (or tag '#...'), -1 if none
  for (let i = 0; i < h.pack.getContainerSize(); i++) {
    var s = h.pack.getItem(i)
    if (s.isEmpty()) continue
    if (rzhMatch(s, item)) return i
  }
  return -1
}

function rzhCount(h, item) {
  var n = 0
  for (let i = 0; i < h.pack.getContainerSize(); i++) { var s = h.pack.getItem(i); if (!s.isEmpty() && rzhId(s) == item) n += s.getCount() }
  var held = h.getMainHandItem(); if (!held.isEmpty() && rzhId(held) == item) n += held.getCount()
  return n
}

function rzhTake(h, item, n) {   // remove n of item from the pack (then the hand); returns removed count
  var got = 0
  for (let i = 0; i < h.pack.getContainerSize() && got < n; i++) {
    var s = h.pack.getItem(i)
    if (!s.isEmpty() && rzhId(s) == item) { var k = Math.min(n - got, s.getCount()); s.shrink(k); got += k }
  }
  var held = h.getMainHandItem()
  if (got < n && !held.isEmpty() && rzhId(held) == item) { var k2 = Math.min(n - got, held.getCount()); held.shrink(k2); got += k2 }
  return got
}

var rzhFakeT = {}
// The anvil's work bar. Each stroke moves it; the last three strokes must fit the recipe's rules and the bar must end on the mark.
var RZH_FORGE = { HIT_LIGHT: -3, HIT_MEDIUM: -6, HIT_HARD: -9, DRAW: -15, PUNCH: 2, BEND: 7, UPSET: 13, SHRINK: 16 }
// rules: names like 'HIT_LAST', 'DRAW_NOT_LAST', 'BEND_ANY', 'PUNCH_SECOND_LAST'. -> the strokes in order (fewest), or null
// done = the strokes already on the piece, [second last, last] (null where there is none). 2026-12-11, the first rod on a metal anvil:
// planning anew before every stroke without them, she forgot her own closing strokes as soon as she began them (the bar had left
// the place they start from), planned the whole run again, and hammered in a circle until her stone hammer broke, three times.
function rzhForgePlan(cur, target, rules, done) {
  var names = Object.keys(RZH_FORGE), LIMIT = 150
  var kind = s => /^HIT_/.test(s) ? 'HIT' : s
  var parsed = rules.map(r => { var m = /^(HIT|DRAW|PUNCH|BEND|UPSET|SHRINK)_(ANY|LAST|NOT_LAST|SECOND_LAST|THIRD_LAST)$/.exec(String(r)); return m ? { k: m[1], o: m[2] } : null })
  if (parsed.some(p => !p)) return null
  var fits = (t3, t2, t1) => parsed.every(p => {   // t1 = last, t2 = second last, t3 = third last
    var a = kind(t1) == p.k, b = kind(t2) == p.k, c = kind(t3) == p.k
    return p.o == 'ANY' ? (a || b || c) : p.o == 'LAST' ? a : p.o == 'NOT_LAST' ? (b || c) : p.o == 'SECOND_LAST' ? b : c })
  var dist = {}, prev = {}, q = [cur]; dist[cur] = 0   // the fewest strokes from where the bar stands to every other place on it
  for (let qi = 0; qi < q.length; qi++) { var v = q[qi]
    for (let i = 0; i < names.length; i++) { var nv = v + RZH_FORGE[names[i]]; if (nv < 0 || nv > LIMIT || dist[nv] != null) continue; dist[nv] = dist[v] + 1; prev[nv] = [v, names[i]]; q.push(nv) } }
  var best = null
  for (let a = 0; a < names.length; a++) for (let b = 0; b < names.length; b++) for (let c = 0; c < names.length; c++) {
    var t3 = names[a], t2 = names[b], t1 = names[c]; if (!fits(t3, t2, t1)) continue
    var start = target - RZH_FORGE[t3] - RZH_FORGE[t2] - RZH_FORGE[t1]; if (dist[start] == null) continue
    var w1 = start + RZH_FORGE[t3], w2 = w1 + RZH_FORGE[t2]; if (w1 < 0 || w1 > LIMIT || w2 < 0 || w2 > LIMIT) continue
    if (!best || dist[start] < best.d) best = { d: dist[start], start: start, tail: [t3, t2, t1] }
  }
  var d2 = done && done[0], d1 = done && done[1], inb = w => w >= 0 && w <= LIMIT
  if (d1 && d2) for (let c = 0; c < names.length; c++) if (cur + RZH_FORGE[names[c]] == target && fits(d2, d1, names[c])) return [names[c]]   // two of the closing three are struck: the last one
  if (d1) for (let b = 0; b < names.length; b++) for (let c = 0; c < names.length; c++) {   // one is struck: the other two
    var wb = cur + RZH_FORGE[names[b]]; if (!inb(wb) || wb + RZH_FORGE[names[c]] != target || !fits(d1, names[b], names[c])) continue
    if (!best || best.d + 3 > 2) return [names[b], names[c]] }
  if (!best) return null
  var head = []; for (let v2 = best.start; v2 != cur; v2 = prev[v2][0]) head.unshift(prev[v2][1])
  return head.concat(best.tail)
}

function rzhFake(h, lv, look) {
  var fp = $HFPF.get(lv, new $HGameProfile($HUUID.fromString('feed' + String(h.uuid).substring(4)), '[Hearth]'))
  fp.setPos(h.getX(), h.getY(), h.getZ())
  var nowT = lv.getServer().getTickCount(), fk = String(h.uuid), lastT = rzhFakeT[fk] == null ? nowT : rzhFakeT[fk]
  for (let n = Math.min(nowT - lastT, 400); n > 0; n--) fp.getCooldowns().tick()   // a fake player never ticks, so its tool cooldowns (an axe after splitting a log) would never run out: let the time that really passed count
  rzhFakeT[fk] = nowT
  if (look) {
    var dx = look.x - h.getX(), dy = look.y - fp.getEyeY(), dz = look.z - h.getZ()
    var hz = $HMth.sqrt(dx * dx + dz * dz)
    var yaw = $HMth.atan2(-dx, dz) * 57.29577951308232, pitch = -$HMth.atan2(dy, hz) * 57.29577951308232   // Rhino's Math.atan2 gave NaN here
    rzhLastAim = [dx, dy, dz, yaw, pitch]
    if (fp.setYRot) { fp.setYRot(yaw); fp.setXRot(pitch) } else { fp.setYaw(yaw); fp.setPitch(pitch) }   // 2026-12-11: KubeJS itself only offers setYaw/setPitch; setYRot exists in the full pack because another mod adds it
    fp.setYHeadRot(yaw)
    fp.xRotO = pitch; fp.yRotO = yaw; fp.yHeadRotO = yaw   // items that ray-trace the player's view (firestarter) read the old angles too
  }
  fp.getInventory().clearContent()
  fp.setItemInHand($HHand.MAIN_HAND, h.getMainHandItem())
  fp.setShiftKeyDown(false)
  return fp
}

function rzhSight(lv, fp, tx, ty, tz, aim) {   // what a player's crosshair would hit first on the way to the aimed face (null = clear)
  var ex = fp.getX(), ey = fp.getEyeY(), ez = fp.getZ()
  var dx = aim.x - ex, dy = aim.y - ey, dz = aim.z - ez, len = Math.sqrt(dx * dx + dy * dy + dz * dz)
  var n = Math.ceil(len / 0.05)
  for (let i = 1; i < n; i++) {
    var px = ex + dx * i / n, py = ey + dy * i / n, pz = ez + dz * i / n
    var bx = Math.floor(px), by = Math.floor(py), bz = Math.floor(pz)
    if (bx == tx && by == ty && bz == tz) return null
    var bp = new $HBlockPos(bx, by, bz), st = lv.getBlockState(bp)
    if (st.isAir()) continue
    var shp = st.getShape(lv, bp)
    if (shp.isEmpty()) continue
    var b = shp.bounds()
    if (px - bx >= b.minX && px - bx <= b.maxX && py - by >= b.minY && py - by <= b.maxY && pz - bz >= b.minZ && pz - bz <= b.maxZ)
      return { x: bx, y: by, z: bz, block: rzhState(lv, bx, by, bz) }
  }
  return null
}

function rzhUnfake(h, fp) {   // the hand comes back to the Hearth; anything the stand-in received goes into her pack
  h.setItemInHand($HHand.MAIN_HAND, fp.getMainHandItem())
  fp.setItemInHand($HHand.MAIN_HAND, $HItemStack.EMPTY)
  var inv = fp.getInventory()
  for (let i = 0; i < inv.getContainerSize(); i++) { var s = inv.getItem(i); if (!s.isEmpty()) { rzhAdd(h, s.copy()); inv.setItem(i, $HItemStack.EMPTY) } }
}

// Lag watch (2026-12-08, Milk: bad tick lag): any of this file's tick handlers over 40 ms says so in the log.
var rzLagLast = null
var rzCrumb = ''
function rzLagT(tag, f) { return e => { var t0 = Date.now(), ok = false; rzCrumb = ''; try { f(e); ok = true } finally { if (!ok) console.error('[rztick] ' + tag + ' threw; last step: ' + rzCrumb); var d = Date.now() - t0; if (d > 40) console.info('[rzlag] ' + tag + ' ' + d + 'ms' + (rzLagLast ? ' last: ' + rzLagLast : '')) } } }
// Hot blocks: nowhere to stand. Hinata (2026-12-08) walked to a lit firepit's own x,z to feed it and burned to death standing in it.
var RZH_BURNS = /log|leaves|plank|wood|chest|barrel|placed_item|log_pile|bamboo|branch|root|hay|thatch|wool|bed|crate|scaffold|bookshelf|fence|door|vine|sapling|bush/
var RZH_KEEPAWAY = /chest|barrel|log_pile|placed_item|crate|vessel|shelf/
// Milk 2026-12-09: never dig the ground out from under (or right beside) a chest, basket, vessel, workbench, pile or her care package
var RZH_STOREISH = /chest|barrel|log_pile|placed_item|crate|vessel|shelf|basket|rice_bag|workbench|quern|tool_rack/
function rzhUnderStore(lv, x, y, z) {
  for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) for (let dy = 1; dy <= 3; dy++)
    if (RZH_STOREISH.test(rzpBlockId(lv, x + dx, y + dy, z + dz))) return true
  return false
}
var RZH_HOT = /^(tfc:(firepit|grill|pot|charcoal_forge|forge|bloomery|pit_kiln|charcoal_pile|crucible)|minecraft:(fire|soul_fire|lava|campfire|soul_campfire|magma_block)|create:blaze_burner)/
function rzhHotAt(lv, x, y, z) {   // any hot block in this column near height y
  for (let yy = Math.floor(y) - 2; yy <= Math.floor(y) + 2; yy++) { var bid = String($HReg.BLOCKS.getKey(lv.getBlockState(new $HBlockPos(x, yy, z)).getBlock())); if (RZH_HOT.test(bid)) return bid }
  return null
}
function rzhCoolSpot(lv, x, y, z, fx, fz) {   // the nearest column beside x,z (nearest to fx,fz first) with nothing hot in it
  var best = null, bd = 1e9
  ;[[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1], [2, 0], [-2, 0], [0, 2], [0, -2], [2, 1], [2, -1], [-2, 1], [-2, -1], [1, 2], [-1, 2], [1, -2], [-1, -2], [3, 0], [-3, 0], [0, 3], [0, -3]].forEach(o => {
    if (rzhHotAt(lv, x + o[0], y, z + o[1])) return
    for (let yy = Math.floor(y) - 1; yy <= Math.floor(y) + 1; yy++) if (/placed_item|chest|large_vessel|log_pile|barrel/.test(rzpBlockId(lv, x + o[0], yy, z + o[1]))) return
    var d = Math.pow(x + o[0] - fx, 2) + Math.pow(z + o[1] - fz, 2) + (o[0] * o[0] + o[1] * o[1]) * 400   // closest to the thing first (within reach), her own side only as the tie-break: she once stood 3 off a kiln, out of reach
    if (d < bd) { bd = d; best = { x: x + o[0], z: z + o[1] } }
  })
  return best
}
function rzhReach(h, x, y, z) {
  var d = Math.sqrt(Math.pow(h.getX() - (x + 0.5), 2) + Math.pow(h.getY() + 1.5 - (y + 0.5), 2) + Math.pow(h.getZ() - (z + 0.5), 2))
  if (d > RZH_REACH) throw 'too far (' + d.toFixed(1) + ' blocks, reach ' + RZH_REACH + '): goto first'
}

function rzhSeeBlock(lv, h, x, y, z) {   // can she see any face of this block from where she stands? a player can't open a chest through a wall
  var faces = [[0, 0.5, 0], [0, -0.5, 0], [0.5, 0, 0], [-0.5, 0, 0], [0, 0, 0.5], [0, 0, -0.5]], blk = null
  for (let i = 0; i < faces.length; i++) {
    var f = faces[i], aim = { x: x + 0.5 + f[0] * 0.98, y: y + 0.5 + f[1] * 0.98, z: z + 0.5 + f[2] * 0.98 }
    var fp = rzhFake(h, lv, aim), bk = rzhSight(lv, fp, x, y, z, aim)
    fp.setItemInHand($HHand.MAIN_HAND, $HItemStack.EMPTY)
    if (!bk) return null
    if (!blk) blk = bk
  }
  return blk
}

function rzhState(lv, x, y, z) {
  var b = lv.getBlock(x, y, z), s = String(b.id), props = b.properties
  if (props) { var ks = Object.keys(props); if (ks.length) s += '[' + ks.map(k => k + '=' + props[k]).join(',') + ']' }
  return s
}

function rzhRoom(h, s) {   // would this stack fit in her hand or pack without spilling? (a player can't grab what has no room)
  var fits = (c) => c.isEmpty() || (Java.loadClass('net.minecraft.world.item.ItemStack').isSameItemSameTags(c, s) && c.getCount() + s.getCount() <= c.getMaxStackSize())
  if (fits(h.getMainHandItem())) return true
  for (let i = 0; i < h.pack.getContainerSize(); i++) if (fits(h.pack.getItem(i))) return true
  return false
}
function rzhPickup(h, lv, r, re) {
  var got = [], want = re ? new RegExp(String(re)) : null
  var items = lv.getEntitiesOfClass($HItemEntity, h.getBoundingBox().inflate(r))
  items.forEach(it => {
    if (it.hasPickUpDelay()) return
    var s = it.getItem().copy()
    if (want && !want.test(rzhId(s))) return
    if (!rzhRoom(h, s)) { got.left = (got.left || 0) + s.getCount(); return }   // leave it lying there rather than drop it again with a pickup delay
    got.push(rzhStack(s)); rzhAdd(h, s); it.discard()
  })
  return got
}

function rzhRecord(server, h, req, res) {
  try {
    var day = new Date().toISOString().substring(0, 10)
    var ev = { e: 'hearth_' + req.a, t: server.tickCount, h: String(h ? h.uuid : ''), req: req, res: res,
               pos: h ? [Math.round(h.getX() * 10) / 10, Math.round(h.getY() * 10) / 10, Math.round(h.getZ() * 10) / 10] : null,
               held: h ? rzhStack(h.getMainHandItem()) : null }
    rzhLog.push(ev)
    if (rzhLog.length % 10 == 0 || req.a == 'status') JsonIO.write('rz_teach/practice_' + day + '.json', { events: rzhLog })
  } catch (e) {}
}

function rzhNear(lv, h, re, r) {   // is there a block whose id matches re within r of her?
  var b = h.blockPosition()
  for (let x = -r; x <= r; x++) for (let y = -2; y <= 3; y++) for (let z = -r; z <= r; z++)
    if (re.test(String(lv.getBlock(b.getX() + x, b.getY() + y, b.getZ() + z).id))) return true
  return false
}

var RZH_STEP = { down: [0, -1, 0], up: [0, 1, 0], north: [0, 0, -1], south: [0, 0, 1], west: [-1, 0, 0], east: [1, 0, 0] }
var RZH_OPP = { down: 'up', up: 'down', north: 'south', south: 'north', west: 'east', east: 'west' }
function rzhFace(f) { return f ? String(f).toLowerCase() : null }   // face names; the Direction is looked up where needed
function rzhDir(n) { return $HDirection[String(n).toUpperCase()] }

function rzhClick(h, lv, fp, x, y, z, face) {
  var pos = new $HBlockPos(x, y, z)
  var fn = rzhFace(face) || 'up', st = RZH_STEP[fn], dir = rzhDir(fn)
  var hit = new $HVec3(x + 0.5 + st[0] * 0.5, y + 0.5 + st[1] * 0.5, z + 0.5 + st[2] * 0.5)
  return fp.gameMode.useItemOn(fp, lv, fp.getMainHandItem(), $HHand.MAIN_HAND, new $HBHR(hit, dir, pos, false))
}

// ---- jobs that run on their own inside the game (Milk 2026-12-06: long trips with good pathfinding, ping when there; breaking is not instant)
var rzhJobs = {}, rzhEvents = [], rzhSeq = 0, rzhForced = {}

function rzhPing(server, h, job, what) {   // the ping: one line appended to rz_teach/hearth_events.json, which the client waits on
  var ev = { seq: job.seq, kind: job.kind, result: what, t: server.tickCount, secs: Math.round((server.tickCount - job.started) / 20),
             at: [Math.floor(h.getX()), Math.floor(h.getY()), Math.floor(h.getZ())], got: job.got || null, legs: job.legs || null }
  rzhEvents.push(ev); if (rzhEvents.length > 200) rzhEvents.shift()
  JsonIO.write('rz_teach/hearth_events.json', { events: rzhEvents })
}

function rzhJobEnd(server, lv, h, job, what) {
  if (job.dig) lv.destroyBlockProgress(h.getId(), job.dig.pos, -1)
  rzhPing(server, h, job, what)
  rzhKeepLoaded(lv, h, false)
}

var rzhForcedAt = {}, rzhStay = {}   // rzhStay: under an order she stays in the loaded world between two jobs too
// 2026-12-11: which chunks each kitsune holds was only kept in memory, so every script reload and every crash left her chunks
// force-loaded for good with nobody to let them go. After a morning of reloads the test world held 77 of them, about 1600
// chunks loaded at start, and the server ran out of memory. The list is now written down (rz_teach/forced.json), read back
// when the scripts load, and chunks whose kitsune is no longer in the world are let go.
var rzhForcedRead = false, rzhSweepAt = 0
function rzhForcedSave() { try { JsonIO.write('rz_teach/forced.json', rzhForced) } catch (e) { console.error('[rzhearth] forced.json not written: ' + e) } }
function rzhForcedRestore(lv) {
  var now = lv.getServer().getTickCount()
  if (!rzhForcedRead) { rzhForcedRead = true; rzhSweepAt = now + 400
    try { var d = rzpNorm(JsonIO.read('rz_teach/forced.json')); if (d) Object.keys(d).forEach(k => { if (!rzhForced[k]) rzhForced[k] = d[k] }) } catch (e) { console.error('[rzhearth] forced.json not read: ' + e) } }
  if (rzhSweepAt && now >= rzhSweepAt) { rzhSweepAt = 0; var freed = 0
    Object.keys(rzhForced).forEach(id => { var gone = false; try { gone = lv.getEntity($HUUID.fromString(id)) == null } catch (e) { }
      if (!gone) return
      Object.keys(rzhForced[id] || {}).forEach(k => { var p = k.split(','); if (!Object.keys(rzhForced).some(o => o != id && rzhForced[o] && rzhForced[o][k])) { lv.setChunkForced(Number(p[0]), Number(p[1]), false); freed++ } })
      delete rzhForced[id]; delete rzhForcedAt[id] })
    if (freed) { console.info('[rzhearth] let go of ' + freed + ' chunks held for kitsune who are not here'); rzhForcedSave() } }
}
function rzhKeepLoaded(lv, h, on) {   // a spirit far from any player still walks: keep the 5x5 chunks around her loaded while a job runs
  if (!rzhForcedRead || rzhSweepAt) rzhForcedRestore(lv)
  var id = String(h.uuid), want = {}
  if (!on && rzhStay[id]) return
  var ck = on ? (h.blockPosition().getX() >> 4) + ',' + (h.blockPosition().getZ() >> 4) : 'off'
  if (rzhForcedAt[id] == ck) return   // same chunk as last time: already done (this ran for every kitsune every other tick: tick lag)
  rzhForcedAt[id] = ck
  if (on) {
    var cx = h.blockPosition().getX() >> 4, cz = h.blockPosition().getZ() >> 4
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) want[(cx + dx) + ',' + (cz + dz)] = true
  }
  var had = rzhForced[id] || {}
  Object.keys(had).forEach(k => { if (!want[k]) { var p = k.split(','); lv.setChunkForced(Number(p[0]), Number(p[1]), false) } })
  var mine = {}   // only the chunks she forced herself: a chunk someone else force-loaded (/forceload) stays as it was
  var forced = lv.getForcedChunks()
  Object.keys(want).forEach(k => {
    var p = k.split(','), cx2 = Number(p[0]), cz2 = Number(p[1])
    if (had[k]) { mine[k] = true; return }
    if (forced.contains($HChunkPos.asLong(cx2, cz2))) return
    lv.setChunkForced(cx2, cz2, true); mine[k] = true
  })
  rzhForced[id] = mine
  rzhForcedSave()
}

function rzhGround(lv, x, z) {   // standing height at x,z and what is there; null for water, lava or a pit
  var y = lv.getHeight($HHeightmap.MOTION_BLOCKING_NO_LEAVES, x, z)
  var below = String(lv.getBlockState(new $HBlockPos(x, y - 1, z)).getBlock().getDescriptionId())
  if (below.indexOf('water') >= 0 || below.indexOf('lava') >= 0 || below.indexOf('ice') >= 0) return null
  var around = 0, k = 0
  ;[[3, 0], [-3, 0], [0, 3], [0, -3]].forEach(d => { around += lv.getHeight($HHeightmap.MOTION_BLOCKING_NO_LEAVES, x + d[0], z + d[1]); k++ })
  if (y < around / k - 4) return null   // ravine floor or sinkhole: the ground around is much higher
  return y
}

function rzhStepOut(lv, h) {   // standing among piles and vessels the pathfinder will not cross (Kaede, then half the colony, stood at the store for 15 min):
  // step to the nearest open cell, as a player would hop out over the piles
  var bp = h.blockPosition(), best = null, bd = 1e9
  var openAt = (x, y, z) => { var p0 = new $HBlockPos(x, y, z), p1 = p0.above(), pb = p0.below(); return lv.getBlockState(p0).getCollisionShape(lv, p0).isEmpty() && lv.getBlockState(p1).getCollisionShape(lv, p1).isEmpty() && !/placed_item|large_vessel/.test(rzpBlockId(lv, x, y, z)) && lv.getBlockState(pb).isFaceSturdy(lv, pb, rzhDir('up')) && !rzhHotAt(lv, x, y, z) }
  for (let r = 1; r <= 6 && !best; r++) for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) {
    if (Math.max(Math.abs(dx), Math.abs(dz)) != r) continue
    for (let dy = -1; dy <= 2; dy++) {   // up to 2 up: out of a two-deep hole (Hinata, 11 min under the colony's home spot)
      var x = bp.getX() + dx, y = bp.getY() + dy, z = bp.getZ() + dz
      if (!openAt(x, y, z)) continue
      var free = 0; [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(o => { if (openAt(x + o[0], y, z + o[1])) free++ })
      if (free < 2) continue   // not another dead end
      var d = dx * dx + dz * dz + dy * dy; if (d < bd) { bd = d; best = [x + 0.5, y, z + 0.5] }
    }
  }
  if (!best) return false
  h.getNavigation().stop(); h.setPos(best[0], best[1], best[2]); return true
}
function rzhAmongPiles(lv, h) {   // boxed in: among 3+ piles/vessels, or 3+ sides walled two high (a pit)
  var bp = h.blockPosition(), n = 0, walls = 0
  for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) if (/placed_item|large_vessel/.test(rzpBlockId(lv, bp.getX() + dx, bp.getY(), bp.getZ() + dz))) n++
  ;[[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(o => { var p1 = new $HBlockPos(bp.getX() + o[0], bp.getY() + 1, bp.getZ() + o[1]); if (!lv.getBlockState(p1).getCollisionShape(lv, p1).isEmpty()) walls++ })
  return n >= 3 || walls >= 3
}

function rzhNextLeg(server, lv, h, job) {
  rzhKeepLoaded(lv, h, true)
  var x = h.getX(), z = h.getZ()
  var dx = job.tx + 0.5 - x, dz = job.tz + 0.5 - z, dist = Math.sqrt(dx * dx + dz * dz)
  if (job.shaftDown && job.ty != null && Math.abs(h.getY() - job.ty) < 1.5 && dist < 8) {   // down the hatch and in the room: walk straight over (the pathfinder took her back up the ladder)
    if (dist < 2.2 || (job.inRoom = (job.inRoom || 0) + 1) > 40) { job.state = 'arrived'; rzhJobEnd(server, lv, h, job, 'arrived'); return }
    if (job.inRoom == 1) rzpLogSwim(h, 'in the room at y' + h.getY().toFixed(1) + ', ' + dist.toFixed(1) + ' from the spot');
    h.getNavigation().stop(); h.setDeltaMovement(new $HVec3(0, 0, 0))
    var fy = Math.floor(h.getY() + 0.01), free = (px, pz) => { var ix = Math.floor(px), iz = Math.floor(pz); return rzhPassable(lv, ix, fy, iz) && rzhPassable(lv, ix, fy + 1, iz) && rzhSolidAt(lv, ix, fy - 1, iz) }
    var stp = Math.min(0.3, dist), ux = dx / dist, uz = dz / dist, opts = [[ux, uz], [Math.sign(ux), 0], [0, Math.sign(uz)]]
    for (let oi = 0; oi < opts.length; oi++) { var nx2 = h.getX() + opts[oi][0] * stp, nz2 = h.getZ() + opts[oi][1] * stp; if (free(nx2, nz2)) { h.setPos(nx2, h.getY(), nz2); break } }   // a few steps across the floor, placed by hand: the move control kept catching the ladder and climbing it
    h.getLookControl().setLookAt(job.tx + 0.5, h.getEyeY(), job.tz + 0.5); job.leg = null; job.still = 0; job.bestAt = server.tickCount; return }
  if (dist < 7 && job.ty != null && h.getY() - job.ty > 2.5 && (job.shaftFail || 0) < 2 && !job.shaftDown) {   // the spot is well below her (a cellar, a ruin): find the way down
    var sd = rzhShaftDown(lv, h, job.tx, Number(job.ty), job.tz)
    if (sd) { job.shaftDown = true; job.shaft = { x: sd.x, z: sd.z, top: sd.top, bot: sd.bot, dir: 'down', phase: 'walk', t: 0 }; return }
  }
  // 2026-12-11: her kiln stood at the edge of a rise. A walk to it counted as arrived at the foot of the cliff, four blocks under it, where
  // her arm reached toward the kiln but rock hid it. When the thing she walks to lies well above her under the open sky, she is not
  // there yet: she looks for the way up to its level (the pathfinder first, then her own way-finding), and only after ten vain looks
  // does the walk end where she stands.
  var under = job.ty != null && Number(job.ty) - h.getY() > 2.5 && dist < 5   // also in a hollow under it: that is where she stood
  if (under && (job.underN = (job.underN || 0) + 1) <= 10) {
    var navU = h.getNavigation(), tyU = Math.floor(Number(job.ty))
    for (let k = 0; k < 4; k++) { var yy2 = tyU + [1, 0, 2, -1][k]
      if (!rzhSolidAt(lv, job.tx, yy2 - 1, job.tz) || rzhSolidAt(lv, job.tx, yy2, job.tz) || rzhSolidAt(lv, job.tx, yy2 + 1, job.tz)) continue
      var pu = navU.createPath(job.tx + 0.5, yy2, job.tz + 0.5, 1)
      if (pu && pu.canReach()) { navU.moveTo(pu, 1.0); job.leg = { x: job.tx, y: yy2, z: job.tz }; job.last = [x, z]; job.still = 0; job.legs++; return } }
    if (!rzhRoofed(lv, h)) { if ((job.outTries || 0) < 6 && rzhOutStart(lv, h, job)) return }
    else {   // in a hollow under it (that is where she stood, six blocks under her kiln): out to the open air first
      var ringsU = [4, 8, 12, 24]
      for (let ri = 0; ri < ringsU.length; ri++) for (let a8 = 0; a8 < 8; a8++) {
        var ux2 = Math.floor(x + $HMth.cos(a8 * 0.7854) * ringsU[ri]), uz2 = Math.floor(z + $HMth.sin(a8 * 0.7854) * ringsU[ri]), uy2 = rzhGround(lv, ux2, uz2)
        if (uy2 == null) continue
        var pu2 = navU.createPath(ux2 + 0.5, uy2, uz2 + 0.5, 1)
        if (!pu2 || !pu2.canReach()) continue
        navU.moveTo(pu2, 1.0); job.leg = { x: ux2, y: uy2, z: uz2 }; job.last = [x, z]; job.still = 0; job.legs++
        rzpLogSwim(h, 'I am in a hollow ' + Math.round(Number(job.ty) - h.getY()) + ' under where I am going: out to the open air at ' + ux2 + ',' + uy2 + ',' + uz2); return
      }
    }
    return
  }
  if (dist < 3 || (job.legs > 20 && dist < 5)) {   // close enough after many tries (the target itself may be a wall)
  if (job.via) { job.via.shift(); if (job.via.length) rzhViaSet(server, job); else rzhViaEnd(server, job); return }
  job.state = 'arrived'; rzhJobEnd(server, lv, h, job, 'arrived'); return }
  var nav = h.getNavigation(); rzhDoorNav(h)
  try { var fr = h.getAttribute($HAttr.FOLLOW_RANGE); if (fr && fr.getBaseValue() < 48) fr.setBaseValue(48) } catch (e) { }   // the pathfinder only searches as far as her follow range: at 16 she could not find a gentle slope out of a river valley a player walks up
  if (dist < 28) {   // nearly there: the spot may be indoors, under a roof the ground finder would pick; try the floors near her own height, and let the pathfinder find the door
    var yTop = job.ty != null && !job.shaftDown ? Math.floor(Number(job.ty)) + 2 : Math.floor(h.getY()) + 3, yBot = job.ty != null && !job.shaftDown ? Math.floor(Number(job.ty)) - 2 : Math.floor(h.getY()) - 6   // its own height when that is known: a floor at her height sent her into a cave under her kiln
    for (let yy = yTop; yy >= yBot; yy--) {
      var fb = new $HBlockPos(job.tx, yy - 1, job.tz), b0 = new $HBlockPos(job.tx, yy, job.tz), b1 = new $HBlockPos(job.tx, yy + 1, job.tz)
      if (lv.getBlockState(fb).getCollisionShape(lv, fb).isEmpty() || !lv.getBlockState(b0).getCollisionShape(lv, b0).isEmpty() || !lv.getBlockState(b1).getCollisionShape(lv, b1).isEmpty()) continue
      var ip = nav.createPath(job.tx + 0.5, yy, job.tz + 0.5, 1)
      if (ip && ip.canReach()) { nav.moveTo(ip, 1.0); job.leg = { x: job.tx, y: yy, z: job.tz }; job.last = [x, z]; job.still = 0; job.legs++; return }
    }
  }
  var legs = [24, 16, 10, 6, 3]   // short legs last: a step out of a hole or a thicket
  var turns = [0, 25, -25, 50, -50, 80, -80, 120, -120]
  if (job.fails > 0) turns = turns.slice(job.fails % 2 ? 1 : 0).concat([0])   // after a failure lean the other way first
  // 2026-12-11 lag: in rough country every try below is a path search that runs to its limit, and 45 of them in one go held the
  // server for 2 to 3 seconds. A quarter of a tick's worth at a time; the search carries on from where it stopped.
  var base = $HMth.atan2(dz, dx), lt = job.legTry || { li: 0, ti: 0 }, lt0 = Date.now()
  job.legTry = null
  for (let li = lt.li; li < legs.length; li++) {
    var L = Math.min(legs[li], dist)
    for (let ti = (li == lt.li ? lt.ti : 0); ti < turns.length; ti++) {
      if (Date.now() - lt0 > 25) { job.legTry = { li: li, ti: ti }; job.leg = null; return }
      var ang = base + turns[ti] * 0.017453292
      var wx = Math.floor(x + $HMth.cos(ang) * L), wz = Math.floor(z + $HMth.sin(ang) * L)
      if (L >= dist - 0.5 && ti == 0) { wx = job.tx; wz = job.tz }
      var wy = rzhGround(lv, wx, wz)
      if (wy == null) continue
      var path = nav.createPath(wx + 0.5, wy, wz + 0.5, 1)
      if (!path || !path.canReach()) continue
      nav.moveTo(path, 1.0)
      job.leg = { x: wx, y: wy, z: wz }; job.last = [x, z]; job.still = 0; job.legs++
      return
    }
  }
  // nothing reachable: take the part of the way that can be walked (a partial path), as a player heads off and looks again
  // 2026-12-11: called home from a lake shore with a sinkhole in it, the part of the way that could be walked led down the hole into
  // a cave 26 blocks under the ground, with rock all round that stone tools cannot cut. From the open air she does not take a part
  // of the way that ends deep under the ground; and under the ground with no way on, the first thing she looks for is a way out.
  var roofed0 = rzhRoofed(lv, h), under0 = roofed0 ? lv.getHeight($HHeightmap.MOTION_BLOCKING_NO_LEAVES, Math.floor(x), Math.floor(z)) - h.getY() : 0
  if (under0 > 6 && (job.caveOut || 0) < 2) {
    job.caveOut = (job.caveOut || 0) + 1
    var rings = [12, 24, 40]
    for (let ri = 0; ri < rings.length; ri++) for (let a8 = 0; a8 < 8; a8++) {
      var ox = Math.floor(x + $HMth.cos(a8 * 0.7854) * rings[ri]), oz = Math.floor(z + $HMth.sin(a8 * 0.7854) * rings[ri]), oy = rzhGround(lv, ox, oz)
      if (oy == null) continue
      var op = nav.createPath(ox + 0.5, oy, oz + 0.5, 1)
      if (!op || !op.canReach()) continue
      nav.moveTo(op, 1.0); job.leg = { x: ox, y: oy, z: oz }; job.last = [x, z]; job.still = 0; job.legs++
      rzpLogSwim(h, 'under the ground with no way on: out to the open air at ' + ox + ',' + oy + ',' + oz); return
    }
    // 2026-12-14, Job 5: Akane stood on a ledge under an overhang in a cliff over a river, 11 'down' by the height map, found no way out
    // she could walk and gave up, with the river 8 below her an arm's length off. A player steps off: a fall that ends in water does no harm.
    // A directed test on server 1 at the same place: there the foot of the ledge is grass 8 below, the river two blocks further out.
    // A player takes a drop like that too, when it costs a little health and not much of it.
    var dropW = rzhWaterDropNear(lv, h) || rzhLedgeDropNear(lv, h)
    if (dropW) { job.ford = { x: dropW.x, y: dropW.y, z: dropW.z, t: 0, off: 1, land: dropW.land ? 1 : 0, fromY: h.getY() }; h.getNavigation().stop(); job.leg = null; job.still = 0
      rzpLogSwim(h, 'under the ground with no way out I can walk, but ' + (dropW.land ? 'the ground is a drop of ' + dropW.fall + ' beside me' : 'the water is a drop beside me') + ' at ' + dropW.x + ',' + dropW.z + ': stepping off into it'); return }
    rzpLogSwim(h, 'under the ground (' + Math.round(under0) + ' blocks down) and no way out that I can walk')
  }
  var part = nav.createPath(job.tx + 0.5, h.getY(), job.tz + 0.5, 1)
  if (part && part.getNodeCount() > 1) {
    var end = part.getEndNode()
    var endDeep = (!roofed0 && lv.getHeight($HHeightmap.MOTION_BLOCKING_NO_LEAVES, end.x, end.z) - end.y > 6) || (job.ty != null && !job.shaftDown && Number(job.ty) - end.y > 2.5 && Math.abs(end.x - job.tx) + Math.abs(end.z - job.tz) < 6)   // or it ends under the thing she walks to
    if (!endDeep && Math.abs(end.x - x) + Math.abs(end.z - z) > 2) {
      nav.moveTo(part, 1.0)
      job.leg = { x: end.x, y: end.y, z: end.z }; job.last = [x, z]; job.still = 0; job.legs++
      return
    }
  }
  if ((job.shaftFail || 0) < 2 && !job.shaftUpTried && rzhRoofed(lv, h)) { job.shaftUpTried = true; var su0 = rzhShaftUp(lv, h); if (su0) { job.shaft = { x: su0.x, z: su0.z, top: su0.top, dir: 'up', phase: 'walk', t: 0 }; rzpLogSwim(h, 'no way on from under this roof: up the shaft at ' + su0.x + ',' + su0.z); return } }   // 2026-12-10: in the ruin's room she gave up on legs before the 10 s no-headway check could send her up the ladder
  if ((job.leafCuts || 0) < 24 && rzhLeafCut(server, lv, h, job)) return   // 2026-12-10: hemmed into a nook by a hickory's leaves and branches (solid to her), she stood an hour: a player breaks through
  if ((job.pitSteps || 0) < 14 && rzhPitStep(server, lv, h, job)) return
  if ((job.outTries || 0) < 6 && rzhSkyNear(lv, h) && rzhOutStart(lv, h, job)) return
  if (rzhUpWayStart(server, lv, h, job) || rzhBackStart(server, lv, h, job)) return
  if ((job.stairTries || 0) < 2 && rzhStairStart(lv, h, job)) return
  if ((job.treeDowns || 0) < 3 && rzhTreeDown(lv, h)) { job.treeDowns = (job.treeDowns || 0) + 1; job.still = 0; return }
  job.fails++
  if (job.fails > 6) { job.state = 'stuck'; rzhViaEnd(server, job); rzhJobEnd(server, lv, h, job, 'stuck: no walkable leg toward ' + job.tx + ',' + job.tz) }
}

function rzhPitStep(server, lv, h, job) {   // in a hole she dug (Milk 2026-12-08: walled in two deep after mining basalt): a player cuts a step in the wall toward where she is going
  var bx = Math.floor(h.getX()), by = Math.floor(h.getY() + 0.01), bz = Math.floor(h.getZ())
  var solid = (x, y, z) => { var q = new $HBlockPos(x, y, z); return !lv.getBlockState(q).getCollisionShape(lv, q).isEmpty() }
  var dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(d => [d[0], d[1], d[0] * (job.tx - bx) + d[1] * (job.tz - bz)]).sort((a, b) => b[2] - a[2])
  for (let i = 0; i < dirs.length; i++) {
    var nx = bx + dirs[i][0], nz = bz + dirs[i][1]
    if (!solid(nx, by, nz)) continue   // no step to stand on that side
    var ty = solid(nx, by + 1, nz) ? by + 1 : (solid(nx, by + 2, nz) ? by + 2 : (solid(bx, by + 2, bz) ? null : -1))
    if (ty == -1) continue   // that side is already a step she could climb
    if (ty == null) { var d0 = rzhWayDig(server, lv, h, bx, by + 2, bz); if (!d0.error) { job.dig = d0; job.state = 'clearing'; return true } continue }   // a lid over her own head
    var dg = rzhWayDig(server, lv, h, nx, ty, nz)
    if (dg.error) continue
    h.getNavigation().stop(); h.getLookControl().setLookAt(nx + 0.5, ty + 0.5, nz + 0.5)
    job.dig = dg; job.state = 'clearing'; job.pitSteps = (job.pitSteps || 0) + 1
    return true
  }
  return false
}

// 2026-12-11 (owner thread): Kohaku stood 5 minutes under a grass bank cutting a stair with a pickaxe in her hand and a shovel in
// her pack ("would take 163 s with what she holds"). Whatever starts a dig, she first takes out the tool made for that block, if she
// carries one and is not already holding that kind. Blocks no tool is made for (plants, a knife's work) are left to the caller.
function rzhRightTool(h, lv, x, y, z) {
  try {
    var b = lv.getBlock(x, y, z), want = b.hasTag('minecraft:mineable/pickaxe') ? 'pickaxe' : b.hasTag('minecraft:mineable/shovel') ? 'shovel' : b.hasTag('minecraft:mineable/axe') ? 'axe' : null
    if (!want) return
    var re = new RegExp('/' + want + '/')
    if (!h.getMainHandItem().isEmpty() && re.test(rzhId(h.getMainHandItem()))) return
    for (let i = 0; i < h.pack.getContainerSize(); i++) {
      var s = h.pack.getItem(i)
      if (s.isEmpty() || !re.test(rzhId(s))) continue
      var cur = h.getMainHandItem().copy(); h.setItemInHand($HHand.MAIN_HAND, s.copy()); h.pack.setItem(i, cur); return
    }
  } catch (e) { }
}
// A block cut only to make way on a walk (a step out of a pit, a stair up a wall, a lid over her head). Never a tree.
// 2026-12-11, 22:33: Mika, on a lake bank beside a chestnut, cut a step into its trunk two blocks up to get on, walked on into the water,
// and the tree came down on her: she died. (The same morning's fix covered only the leaf cutting.) A trunk or a limb thick enough to
// carry a tree is walked round, whatever else is in her way.
function rzhWayDig(server, lv, h, x, y, z) {
  var id = String(rzpBlockId(lv, x, y, z))
  if (/trunk_shell/.test(id) || (/branch/.test(id) && Number(rzpProp(lv, x, y, z, 'radius') || 8) > 2)) return { error: 'a tree is not cut to make way' }
  return rzhStartDig(server, lv, h, x, y, z)
}
function rzhStartDig(server, lv, h, x, y, z) {
  var pos = new $HBlockPos(x, y, z), st = lv.getBlockState(pos)
  if (st.isAir()) return { error: 'nothing there' }
  rzhRightTool(h, lv, x, y, z)
  var fp = rzhFake(h, lv, { x: x + 0.5, y: y + 0.5, z: z + 0.5 })
  var per = st.getDestroyProgress(fp, lv, pos)   // the same per-tick progress a player with this tool gets
  rzhUnfake(h, fp)
  if (per <= 0) return { error: 'cannot be broken' }
  var need = Math.ceil(1 / per)
  if (need > 1200) return { error: 'would take ' + Math.round(need / 20) + ' s with what she holds: needs a better tool' }
  return { x: x, y: y, z: z, pos: pos, need: need, left: need, was: String(st.getBlock().getDescriptionId()) }
}

function rzhStrs(v) {   // a list from JSON as plain JS strings (a Java list of Java strings once broke every done check: Java charAt gives a char, not '~')
  if (v == null) return null
  var out = [], n = v.size ? v.size() : v.length
  for (let k = 0; k < n; k++) out.push(String(v.get ? v.get(k) : v[k]))
  return out
}

function rzhDoorSteps(lv, cells, pend) {   // a door needs a sill under it and steps down to the ground outside, one block at a time (her own house's door once stood two blocks above a dug-out doorstep: nobody could walk in)
  var out = [], fill = ['~^tfc:(dirt|grass|rock/cobble|rock/gravel|sand|mud_bricks)/', '~^tfc:mud_bricks/', 'keep']
  cells.forEach(c => {
    if (c.role != 'door') return
    if (cells.some(o => o.role == 'door' && o.x == c.x && o.z == c.z && o.y == c.y - 1)) return   // only the lower half of a door
    var ins = null
    ;[[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(d => { if (!ins && pend[(c.x + d[0]) + ',' + (c.y - 1) + ',' + (c.z + d[1])] && !pend[(c.x - d[0]) + ',' + (c.y - 1) + ',' + (c.z - d[1])]) ins = d })
    if (!ins) return
    var add = (x, y, z, role) => { var k = x + ',' + y + ',' + z; if (pend[k] || out.some(o => o.x == x && o.y == y && o.z == z)) return; out.push({ x: x, y: y, z: z, opts: fill, items: null, item: null, role: role, what: role, optional: false, n: -1 }) }
    add(c.x, c.y - 1, c.z, 'sill')
    for (let k = 1; k <= 3; k++) {   // outside: each step one lower than the last, until the ground is high enough
      var x = c.x - ins[0] * k, z = c.z - ins[1] * k, want = c.y - 1 - k, top = want
      while (top > want - 6 && lv.getBlockState(new $HBlockPos(x, top, z)).getCollisionShape(lv, new $HBlockPos(x, top, z)).isEmpty()) top--
      if (top >= want) break
      for (let y = top + 1; y <= want; y++) add(x, y, z, 'step')
    }
  })
  return out
}

function rzhScaffold(lv, c, job) {   // a roof out of reach from the ground: she puts up a column of scaffolding (rzshrine:scaffold, Milk 2026-12-08: 4 sticks each, walk-through, climb up and down inside) beside the cell, climbs it, and takes it down when done (each one gives a stick back)
  var best = null, dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]], lk = rzhBuildLook(c)
  if (lk && RZH_STEP[lk]) dirs = [[-RZH_STEP[lk][0], -RZH_STEP[lk][2]]].concat(dirs)
  dirs.forEach(d => {
    for (let n = 1; n <= 2 && !best; n++) {
      var x = c.x + d[0] * n, z = c.z + d[1] * n, g = c.y - 1
      while (g > c.y - 16 && lv.getBlockState(new $HBlockPos(x, g, z)).getCollisionShape(lv, new $HBlockPos(x, g, z)).isEmpty()) g--
      if (g >= c.y - 1) continue
      var free = true
      for (let y = g + 1; y <= c.y && free; y++) { var bs = lv.getBlockState(new $HBlockPos(x, y, z)); if (job.pend[x + ',' + y + ',' + z] || (!bs.isAir() && !bs.canBeReplaced() && !/rzshrine:scaffold/.test(String(lv.getBlock(x, y, z).id)))) free = false }
      if (free) best = { x: x, z: z, from: g + 1, to: c.y - 1 }
    }
  })
  var out = []
  if (best) for (let y = best.from; y <= best.to; y++) out.push({ x: best.x, y: y, z: best.z, opts: ['rzshrine:scaffold'], items: ['rzshrine:scaffold'], item: null, role: 'scaffold', what: 'scaffold', optional: false, n: -1 })
  return out.reverse()   // callers reverse again: bottom first
}

function rzhKnockIcicles(lv, h) {   // icicles hang off her eaves in winter and catch her head in the doorway: a player knocks them down
  var bb = h.getBoundingBox().inflate(0.45, 0.3, 0.45), n = 0
  for (let x = Math.floor(bb.minX); x <= Math.floor(bb.maxX); x++) for (let y = Math.floor(bb.minY); y <= Math.floor(bb.maxY); y++) for (let z = Math.floor(bb.minZ); z <= Math.floor(bb.maxZ); z++) {
    var bp = new $HBlockPos(x, y, z)
    if (/icicle/.test(String(lv.getBlock(x, y, z).id))) { lv.destroyBlock(bp, true); n++ }
  }
  if (n) h.swing($HHand.MAIN_HAND)
  return n
}

// a thicket in her way (2026-12-09: Hotaru and Sora were trapped by bamboo and a stream 80 blocks out and could not walk home to eat):
// a player cuts through bamboo, leaves and brush; she does too, one block toward where she is going, at feet or head height
var RZH_THICKET = /^minecraft:(bamboo|bamboo_sapling|vine|tall_grass|large_fern|sweet_berry_bush)$|leaves|sapling|tfc:plant\/|dynamictrees:.*leaves/
function rzhCutThicket(server, lv, h, job) {
  var dx = job.tx + 0.5 - h.getX(), dz = job.tz + 0.5 - h.getZ(), sx = Math.abs(dx) > 0.4 ? (dx > 0 ? 1 : -1) : 0, sz = Math.abs(dz) > 0.4 ? (dz > 0 ? 1 : -1) : 0
  var bp = h.blockPosition(), dirs = [[sx, sz], [sx, 0], [0, sz]]
  for (let k = 0; k < dirs.length; k++) { if (dirs[k][0] == 0 && dirs[k][1] == 0) continue
    for (let up = 0; up <= 1; up++) {
      var x = bp.getX() + dirs[k][0], y = bp.getY() + up, z = bp.getZ() + dirs[k][1], id = String(rzpBlockId(lv, x, y, z))
      if (!RZH_THICKET.test(id)) continue
      var dj = rzhStartDig(server, lv, h, x, y, z); if (dj && !dj.error) { job.dig = dj; job.state = 'clearing'; job.cut = (job.cut || 0) + 1; return true } } }
  return false
}
function rzhUnwedge(lv, h) {   // her body inside a block (a large vessel, a sawhorse log, the edge of a wall log): a player would be pushed out to open ground
  if (rzhKnockIcicles(lv, h)) return true
  var bb = h.getBoundingBox().deflate(0.02)
  if (lv.noCollision(h, bb)) return false
  var bp = h.blockPosition(), best = null
  var cands = [[0, 0, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0], [1, 1, 0], [-1, 1, 0], [0, 1, 1], [0, 1, -1],
               [0, 2, 0], [1, 2, 0], [-1, 2, 0], [0, 2, 1], [0, 2, -1], [0, 3, 0], [1, 3, 0], [-1, 3, 0], [0, 3, 1], [0, 3, -1], [0, 4, 0]]   // Kohaku suffocated 3 down in a roots hole: climb out upward too
  for (let k = 0; k < cands.length && !best; k++) {
    var c = cands[k], nx = bp.getX() + c[0] + 0.5, ny = bp.getY() + c[1], nz = bp.getZ() + c[2] + 0.5
    var box = bb.move(nx - h.getX(), ny - h.getY(), nz - h.getZ())
    var below = new $HBlockPos(bp.getX() + c[0], ny - 1, bp.getZ() + c[2])
    if (lv.noCollision(h, box) && !lv.getBlockState(below).getCollisionShape(lv, below).isEmpty()) best = [nx, ny, nz]
  }
  if (!best) return false
  h.getNavigation().stop()   // velocity cannot leave a block she is inside (tried: she sat in a vessel 30 min; 2026-12-07 she stood frozen an hour with a shoulder in a wall log); a player is pushed out by the game, so push her to the nearest open spot
  h.setPos(best[0], best[1], best[2])
  return true
}

function rzhFallClear(lv, h, d) {   // false while another kitsune or a player stands within 9 of a trunk about to fall (re-checked every 10 ticks)
  if (d.fallAt && lv.getServer().getTickCount() - d.fallAt < 10) return d.fallOk
  d.fallAt = lv.getServer().getTickCount(); d.fallOk = true
  var es = lv.getEntitiesOfClass($HLiving, new $HAABB(d.x - 9, d.y - 3, d.z - 9, d.x + 10, d.y + 24, d.z + 10))
  for (let i = 0; i < es.size(); i++) { var e = es.get(i); if (e == h || !e.isAlive()) continue
    if (e.isPlayer() || /hearth/.test(String(e.getType()))) { d.fallOk = false; break } }
  return d.fallOk
}

function rzhDigTick(server, lv, h, d) {   // every tick: crack stage + swing; true when the block came off
  d.left--
  var stage = Math.min(9, Math.floor((1 - d.left / d.need) * 10))
  lv.destroyBlockProgress(h.getId(), d.pos, stage)
  if (d.left % 5 == 0) h.swing($HHand.MAIN_HAND)
  h.getLookControl().setLookAt(d.x + 0.5, d.y + 0.5, d.z + 0.5)
  if (d.left > 0) return false
  if (/dynamictrees:.*branch|_branch$/.test(String(lv.getBlock(d.x, d.y, d.z).id)) && rzhFallClear(lv, h, d) == false) { d.left = 1; return false }   // Sora was crushed by a felled tree (2026-12-08): no one under it before the last chop
  lv.destroyBlockProgress(h.getId(), d.pos, -1)
  var fp = rzhFake(h, lv, { x: d.x + 0.5, y: d.y + 0.5, z: d.z + 0.5 })
  fp.gameMode.destroyBlock(d.pos)
  rzhUnfake(h, fp)
  return true
}

function rzhFindNear(lv, h, re, r, skip) {   // nearest block id matching re within r of where she stands (what she can see around her)
  var bp = h.blockPosition(), best = null, bd = 1e9, rx = new RegExp(re), ring = rzhRing(r), smemo = {}
  for (let ri = 0; ri < ring.length; ri++) { var dx = ring[ri][0], dz = ring[ri][1]; if (ring[ri][2] > bd) break; for (let dy = -6; dy <= 6; dy++) {
    if (!rzhSecHas(lv, bp.getX() + dx, bp.getY() + dy, bp.getZ() + dz, rx, smemo)) continue
    var p = new $HBlockPos(bp.getX() + dx, bp.getY() + dy, bp.getZ() + dz)
    if (skip[p.getX() + ',' + p.getY() + ',' + p.getZ()]) continue
    var st = lv.getBlockState(p)
    if (st.isAir()) continue
    var nm = rzhBid(st.getBlock())
    if (!rx.test(nm)) continue
    var dd = dx * dx + dz * dz + 4 * dy * dy
    if (dd < bd) { bd = dd; best = p }
  } }
  return best
}

// ---- building planner: her own layouts from rz_teach/styles.json (source: parked/teach-src/design.js, pasted by deploy_design.py)
//RZD-BEGIN
var RZD_DIRS = { north: [0, -1], south: [0, 1], west: [-1, 0], east: [1, 0] }
var RZD_OPP = { north: 'south', south: 'north', east: 'west', west: 'east' }

function rzdDirOf(dx, dz) { return dx > 0 ? 'east' : dx < 0 ? 'west' : dz > 0 ? 'south' : 'north' }

function rzdRot(front, lx, lz) {   // local (front = +z) -> world offsets
  if (front == 'north') return [-lx, -lz]
  if (front == 'east') return [lz, -lx]
  if (front == 'west') return [-lz, lx]
  return [lx, lz]
}
function rzdRotDir(front, d) {
  if (!d || !RZD_DIRS[d]) return d
  var v = RZD_DIRS[d], r = rzdRot(front, v[0], v[1])
  return rzdDirOf(r[0], r[1])
}

function rzdStyle(styles, spec) {   // merge a style mix into one role table (group by group)
  var S = styles.styles, mix = spec.style || 'mangrove_minka'
  if (typeof mix == 'string') { var m = {}; Object.keys(styles.groups).forEach(g => { m[g] = mix }); mix = m }
  var base = null; Object.keys(mix).forEach(g => { if (!base) base = mix[g] })
  if (mix.layout) base = mix.layout   // 'layout' says whose floor plan (bays and rooms, or a pit); otherwise the frame's style
  else if (mix.frame) base = mix.frame
  if (!S[base]) throw 'no style ' + base
  var out = { roles: {}, grid: S[base].grid, furniture: {}, from: [] }
  Object.keys(S[base].furniture || {}).forEach(k => { out.furniture[k] = S[base].furniture[k] })
  Object.keys(styles.groups).forEach(g => {
    var sn = mix[g] || base, st = S[sn]
    if (!st) throw 'no style ' + sn
    if (out.from.indexOf(sn) < 0) out.from.push(sn)
    styles.groups[g].forEach(r => { if (st.roles[r]) out.roles[r] = st.roles[r] })
    if (g == 'decor') Object.keys(st.furniture || {}).forEach(k => { out.furniture[k] = st.furniture[k] })
  })
  if (!out.roles.partition) out.roles.partition = out.roles.screen || null
  return out
}

function rzdDesign(styles, spec) {   // rooms grow (bay_min..bay_max) until everything a room must hold fits along its walls
  if (rzdStyle(styles, spec).grid.kind == 'pit') return rzdPit(styles, spec)
  var g0 = rzdStyle(styles, spec).grid, s0 = spec.bay || g0.bay || 5, smax = spec.bay || g0.bay_max || s0, last = null
  for (let s1 = s0; s1 <= smax; s1++) {
    var sp1 = {}; Object.keys(spec).forEach(k => { sp1[k] = spec[k] }); sp1.bay = s1
    last = rzdDesign1(styles, sp1)
    if (!last.missing.length) return last
  }
  return last
}

function rzdDesign1(styles, spec) {
  var st = rzdStyle(styles, spec), g = st.grid
  var s = spec.bay || g.bay || 5, H = g.wall_h || 3, missing = []
  var want = (spec.rooms || ['sleep', 'kitchen', 'storage']).filter(r => r != 'entry')
  var n = Math.max(1, want.length), rows = n > 1 ? 2 : 1, cols = Math.ceil(n / rows)
  var W = cols * s, D = rows * s                      // wall lines run x = 0..W, z = 0..D
  var notes = []
  // ---- rooms on bays: kitchen front corner (its hearth goes out the end wall), sleep back corner away from the door,
  // storage beside the entry, work and the rest wherever is left; spare bays widen the kitchen
  var bays = []
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) bays.push({ c: c, r: r, room: null })
  var front = rows - 1, ec = Math.floor((cols - 1) / 2) + (cols > 1 && cols % 2 == 0 ? 1 : 0)
  if (cols == 1) ec = 0
  var bay = (c, r) => bays.filter(b => b.c == c && b.r == r)[0]
  var order = want.slice()
  var take = (kind, c, r) => { var b = bay(c, r); if (b && !b.room && order.indexOf(kind) >= 0) { b.room = kind; order.splice(order.indexOf(kind), 1); return true } return false }
  var kc = ec == cols - 1 ? 0 : cols - 1
  take('kitchen', kc, front)
  take('sleep', ec == 0 ? cols - 1 : 0, 0) || take('sleep', cols - 1, 0) || take('sleep', 0, 0)
  take('storage', ec, front) || take('storage', ec, 0)
  bays.forEach(b => { if (!b.room && order.length) { b.room = order.shift() } })
  bays.forEach(b => { if (!b.room) b.room = 'hall' })
  var roomAt = (x, z) => { var c = Math.min(cols - 1, Math.floor(x / s)), r = Math.min(rows - 1, Math.floor(z / s)); var b = bay(c, r); return b ? b.room : null }

  // ---- footprint: main block + entry wing (one bay wide, 4 deep, door at its far end)
  var rects = [{ x0: 0, z0: 0, x1: W, z1: D, main: true }]
  var useEntry = spec.entry !== false
  var wx0 = ec * s, wx1 = wx0 + s, wz1 = D + 4
  if (useEntry) rects.push({ x0: wx0, z0: D, x1: wx1, z1: wz1 })
  var inRect = (rc, x, z) => x >= rc.x0 && x <= rc.x1 && z >= rc.z0 && z <= rc.z1
  var inside = (x, z) => rects.some(rc => x > rc.x0 && x < rc.x1 && z > rc.z0 && z < rc.z1) ||
                         (useEntry && z == D && x > wx0 && x < wx1)          // the opening between hall and wing
  var onWall = (x, z) => !inside(x, z) && rects.some(rc => inRect(rc, x, z))
  var isPost = (x, z) => {
    if (!onWall(x, z)) return false
    var corner = rects.some(rc => (x == rc.x0 || x == rc.x1) && (z == rc.z0 || z == rc.z1))
    var mainLine = (z == 0 || z == D) && x % s == 0 || (x == 0 || x == W) && z % s == 0
    return corner || mainLine
  }

  // ---- kitchen hearth: out through the kitchen's end wall
  var hearth = null
  var kb = bays.filter(b => b.room == 'kitchen')[0]
  if (kb) {
    var hx = kb.c == cols - 1 ? W : 0, out = kb.c == cols - 1 ? 1 : -1, hz = kb.r * s + Math.floor(s / 2)
    hearth = { x: hx, z: hz, out: out }
  }
  var cells = {}, put = (x, y, z, role, extra) => {
    var k = x + ',' + y + ',' + z, c = { x: x, y: y, z: z, role: role }
    if (extra) Object.keys(extra).forEach(q => { c[q] = extra[q] })
    cells[k] = c; return c
  }
  var get = (x, y, z) => cells[x + ',' + y + ',' + z]
  var minX = -2, maxX = W + 2, minZ = -2, maxZ = (useEntry ? wz1 : D) + 2
  if (hearth) { minX = Math.min(minX, hearth.x - 5); maxX = Math.max(maxX, hearth.x + 5) }

  // floors (sunk to ground level) and the frame
  for (let x = minX; x <= maxX; x++) for (let z = minZ; z <= maxZ; z++) {
    if (inside(x, z)) put(x, 0, z, 'floor', { room: roomAt(x, Math.min(z, D - 1)) })
    if (!onWall(x, z)) continue
    for (let y = 1; y <= H; y++) {
      if (isPost(x, z)) put(x, y, z, 'post', { axis: 'y' })
      else put(x, y, z, y == 1 ? 'wall_base' : 'wall')
    }
  }
  // the door at the far end of the wing (or the middle of the front wall), 2 tall
  var door = useEntry ? { x: wx0 + Math.floor(s / 2), z: wz1 } : { x: Math.floor(W / 2) + (Math.floor(W / 2) % s == 0 ? 1 : 0), z: D }
  put(door.x, 1, door.z, 'door', { facing: 'south', half: 'lower' }); put(door.x, 2, door.z, 'door_upper', { facing: 'south' })
  // hearth alcove: open the wall 3 wide x 2 tall, stone hearth, fire, mantel, chimney with a 1x1 flue
  var chimneyTop = 0
  if (hearth) {
    var hx2 = hearth.x, o = hearth.out
    for (let dz = -1; dz <= 1; dz++) for (let y = 1; y <= 2; y++) delete cells[hx2 + ',' + y + ',' + (hearth.z + dz)]
    for (let a = 1; a <= 3; a++) for (let dz = -1; dz <= 1; dz++) put(hx2 + o * a, 0, hearth.z + dz, 'hearth_floor')
    put(hx2 + o, 1, hearth.z, 'fire')
    put(hx2 + o, 1, hearth.z - 1, 'mantel', { facing: 'north', half: 'top' }); put(hx2 + o, 1, hearth.z + 1, 'mantel', { facing: 'south', half: 'top' })
    hearth.flue = { x: hx2 + o * 2, z: hearth.z }
  }
  // outside footing: plinth stairs along every wall run, a dark post foot at each post
  Object.keys(cells).forEach(k => {
    var c = cells[k]; if (c.y != 1 || (c.role != 'wall_base' && c.role != 'post')) return
    Object.keys(RZD_DIRS).forEach(d => {
      var v = RZD_DIRS[d], x = c.x + v[0], z = c.z + v[1]
      if (inside(x, z) || onWall(x, z) || get(x, 1, z) || get(x, 0, z)) return
      if (door && Math.abs(x - door.x) + Math.abs(z - door.z) <= 1) return
      put(x, 1, z, c.role == 'post' ? 'post_foot' : 'plinth', { facing: RZD_OPP[d], optional: true })
    })
  })
  // ceiling: beams on the bay lines inside the main block, slabs between; interior posts where bay lines cross
  for (let x = 1; x < W; x++) for (let z = 1; z < D; z++) {
    var line = x % s == 0 || z % s == 0
    if (x % s == 0 && z % s == 0) for (let y = 1; y <= H; y++) put(x, y, z, 'post', { axis: 'y', inner: true })
    put(x, H + 1, z, line ? 'beam' : 'ceiling', line ? { axis: x % s == 0 ? 'z' : 'x', optional: false } : { optional: false })   // not optional: the roof thatch rests on it (a waived ceiling left the roof with nothing to set against)
  }
  if (useEntry) for (let x = wx0 + 1; x < wx1; x++) for (let z = D; z < wz1; z++) put(x, H + 1, z, 'ceiling', { optional: false })
  // roof: Chebyshev distance from outside over the whole footprint; eave ring at d=0, roof blocks on the wall line,
  // then each layer steps in one cell (tiles at the edge facing uphill, thatch body), ridge on the top cells
  var foot = (x, z) => inside(x, z) || onWall(x, z)
  var dist = {}, q = []
  for (let x = minX; x <= maxX; x++) for (let z = minZ; z <= maxZ; z++) if (!foot(x, z)) { dist[x + ',' + z] = -1 }
  for (let x = minX; x <= maxX; x++) for (let z = minZ; z <= maxZ; z++) if (foot(x, z)) {
    var near = false
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) if (dist[(x + dx) + ',' + (z + dz)] == -1) near = true
    if (near) { dist[x + ',' + z] = 1; q.push([x, z]) }
  }
  while (q.length) {
    var p = q.shift(), dv = dist[p[0] + ',' + p[1]]
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      var kk = (p[0] + dx) + ',' + (p[1] + dz)
      if (dist[kk] == null && foot(p[0] + dx, p[1] + dz)) { dist[kk] = dv + 1; q.push([p[0] + dx, p[1] + dz]) }
    }
  }
  var dmax = 1; Object.keys(dist).forEach(k => { if (dist[k] > dmax) dmax = dist[k] })
  var flue = hearth ? hearth.flue : null
  var isFlue = (x, z) => flue && x == flue.x && z == flue.z
  Object.keys(dist).forEach(k => {
    var d = dist[k], xz = k.split(','), x = Number(xz[0]), z = Number(xz[1])
    if (d == -1) {   // eave ring: outside cells touching the footprint
      var t = false; for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) if (foot(x + dx, z + dz)) t = true
      if (t && !(flue && Math.abs(x - flue.x) <= 1 && Math.abs(z - flue.z) <= 1)) put(x, H + 1, z, 'eave', { facing: rzdUphill(dist, x, z), optional: false })
      return
    }
    if (d == 1) { put(x, H + 1, z, 'roof_wall', { facing: rzdUphill(dist, x, z) }); return }
    for (let k2 = 2; k2 <= d; k2++) {
      var y = H + k2
      var peak = true
      for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) if ((dist[(x + dx) + ',' + (z + dz)] || 0) > d) peak = false
      if (k2 == d) put(x, y, z, peak ? 'ridge' : 'roof_slope', peak ? {} : { facing: rzdUphill(dist, x, z) })
      else put(x, y, z, 'roof_fill')
    }
  })
  // chimney: a 3x3 stone column round the flue, from the hearth to 2 above the eave beside it (hers: top at wall height + 3)
  if (flue) {
    var top = H + 3
    for (let y = 1; y <= top; y++) for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      var x = flue.x + dx, z = flue.z + dz, front2 = x == hearth.x + hearth.out && y <= 2
      if (dx == 0 && dz == 0) { delete cells[x + ',' + y + ',' + z]; continue }
      if (front2) continue
      if (foot(x, z) && y <= H) continue
      put(x, y, z, 'chimney')
    }
    for (let y = H + 1; y <= top; y++) delete cells[flue.x + ',' + y + ',' + flue.z]
    chimneyTop = top
  }

  // ---- decoration by the style's rules
  var used = {}
  var inward = (x, z) => { var r = []; Object.keys(RZD_DIRS).forEach(d => { var v = RZD_DIRS[d]; if (inside(x + v[0], z + v[1])) r.push(d) }); return r }
  var outward = (x, z) => { var r = []; Object.keys(RZD_DIRS).forEach(d => { var v = RZD_DIRS[d]; if (!foot(x + v[0], z + v[1])) r.push(d) }); return r }
  Object.keys(cells).forEach(k => {
    var c = cells[k]; if (c.role != 'post' || c.y != H || c.inner) return
    var ins = inward(c.x, c.z), outs = outward(c.x, c.z)
    var corner = ins.length == 0
    outs.forEach(d => { var v = RZD_DIRS[d]; if (!get(c.x + v[0], H, c.z + v[1])) put(c.x + v[0], H, c.z + v[1], 'bracket', { facing: d, against: RZD_OPP[d], optional: true }) })
    if (corner) return
    ins.forEach(d => {
      var v = RZD_DIRS[d], x = c.x + v[0], z = c.z + v[1]
      if (get(x, 2, z) || get(x, H, z)) return
      put(x, 2, z, 'light', { facing: d, against: RZD_OPP[d], optional: true, room: roomAt(x, z) })
      put(x, H, z, 'peg', { facing: d, against: RZD_OPP[d], optional: true })
      used[x + ',' + z] = 'light'
    })
  })
  // partitions: where two different rooms meet on an inner bay line, screens on both sides of the inner posts
  Object.keys(cells).forEach(k => {
    var c = cells[k]; if (c.role != 'post' || !c.inner || c.y != H) return
    ;[['east', 'west'], ['north', 'south']].forEach(pair => {
      var a = RZD_DIRS[pair[0]], b = RZD_DIRS[pair[1]]
      // the line runs perpendicular to the pair; rooms on either side of it
      var ra = roomAt(c.x + a[0] * 2 + b[1], c.z + a[1] * 2 + b[0]), rb = roomAt(c.x + b[0] * 2 + a[1], c.z + b[1] * 2 + a[0])
      if (ra == rb) return
      pair.forEach(d => { var v = RZD_DIRS[d]; if (!get(c.x + v[0], H, c.z + v[1])) put(c.x + v[0], H, c.z + v[1], 'screen', { facing: d, against: RZD_OPP[d], optional: true }) })
    })
  })

  // ---- furniture: keep the walking paths clear, then fill walls room by room
  var walk = {}
  var bfs = (sx, sz) => {   // inside cells reachable from (sx,sz), with parents
    var par = {}, qq = [[sx, sz]]; par[sx + ',' + sz] = null
    while (qq.length) { var p2 = qq.shift(); Object.keys(RZD_DIRS).forEach(d => { var v = RZD_DIRS[d], nx = p2[0] + v[0], nz = p2[1] + v[1], kk = nx + ',' + nz
      if (par[kk] !== undefined || !inside(nx, nz) || get(nx, 1, nz)) return; par[kk] = p2; qq.push([nx, nz]) }) }
    return par
  }
  var start = { x: door.x, z: door.z - 1 }
  var par = bfs(start.x, start.z)
  var roomsOut = []
  bays.forEach(b => {
    var cx = b.c * s + Math.floor(s / 2), cz = b.r * s + Math.floor(s / 2)
    roomsOut.push({ room: b.room, bay: [b.c, b.r], centre: [cx, cz] })
    var k = cx + ',' + cz
    while (par[k] !== undefined && par[k] !== null) { walk[k] = true; var pp = par[k]; k = pp[0] + ',' + pp[1] }
    walk[k] = true
  })
  if (hearth) for (let dz = -1; dz <= 1; dz++) walk[(hearth.x - hearth.out) + ',' + (hearth.z + dz)] = true   // stand in front of the fire
  walk[start.x + ',' + start.z] = true
  var free = (x, z) => inside(x, z) && !walk[x + ',' + z] && !get(x, 1, z) && !(z == D && useEntry && x > wx0 && x < wx1)
  var wallSide = (x, z) => { var r = null; Object.keys(RZD_DIRS).forEach(d => { var v = RZD_DIRS[d]; if (!r && onWall(x + v[0], z + v[1]) && get(x + v[0], 1, z + v[1])) r = d }); return r }
  var furn = st.furniture || {}
  bays.concat(useEntry ? [{ c: ec, r: rows, room: 'entry' }] : []).forEach(b => {
    var list = furn[b.room] || []
    // its own walls first, then the walls of an open hall bay beside it (rooms are open to each other: a kitchen run carries on into the hall)
    var areas = [[b]]
    if (b.room != 'entry' && b.room != 'hall') areas.push(bays.filter(o => o.room == 'hall' && Math.abs(o.c - b.c) + Math.abs(o.r - b.r) == 1))
    var spots = []
    areas.forEach((ar, ai) => {
      var part = []
      ar.forEach(ab => {
        var x0 = ab.c * s + 1, x1 = ab.c * s + s - 1, z0 = ab.r * s + 1, z1 = ab.r * s + s - 1
        if (ab.room == 'entry') { x0 = wx0 + 1; x1 = wx1 - 1; z0 = D + 1; z1 = wz1 - 1 }
        for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
          var ws = wallSide(x, z); if (!ws || !free(x, z)) continue
          var corner = 0; Object.keys(RZD_DIRS).forEach(d => { var v = RZD_DIRS[d]; if (onWall(x + v[0], z + v[1])) corner++ })
          var dd = Math.abs(x - start.x) + Math.abs(z - start.z), near = Math.abs(x - (b.c * s + s / 2)) + Math.abs(z - (b.r * s + s / 2))
          part.push({ x: x, z: z, wall: ws, corner: ai == 0 ? corner : 0, far: ai == 0 ? dd : -near })
        }
      })
      part.sort((p3, q3) => q3.corner - p3.corner || q3.far - p3.far)
      spots = spots.concat(part)
    })
    list.forEach(f => {
      if (f.what == 'hearth' || !f.blocks) return
      var cnt = f.count || 1
      for (let i = 0; i < cnt; i++) {
        if (/course 2/.test(f.place || '')) {   // hung on the wall at eye height: does not use up the floor spot
          var hung = null
          for (let j = 0; j < spots.length && !hung; j++) if (!get(spots[j].x, 2, spots[j].z) && !used[spots[j].x + ',' + spots[j].z]) hung = spots[j]
          if (hung) { put(hung.x, 2, hung.z, 'furniture', { blocks: f.blocks, facing: RZD_OPP[hung.wall], against: hung.wall, room: b.room, what: f.what, optional: !!f.optional }); used[hung.x + ',' + hung.z] = true }
          continue
        }
        var sp = null
        for (let j = 0; j < spots.length && !sp; j++) if (free(spots[j].x, spots[j].z)) sp = spots[j]
        if (!sp) { notes.push('no wall space left in ' + b.room + ' for ' + f.what); if (!f.optional && i < (f.need || cnt)) missing.push(b.room + ': ' + f.what); return }   // 'need' = how many must fit; the rest of 'count' only if there is wall for them
        var facing = RZD_OPP[sp.wall]
        if (f.what == 'bed') {   // head at the wall, foot one step into the room
          var v = RZD_DIRS[facing], fx = sp.x + v[0], fz = sp.z + v[1]
          if (!free(fx, fz)) { notes.push('bed: no room for the foot'); spots.splice(spots.indexOf(sp), 1); i--; if (spots.length == 0) return; continue }
          put(sp.x, 1, sp.z, 'bed_head', { blocks: f.blocks, facing: sp.wall, room: b.room, what: 'bed', makes: f.makes })
          put(fx, 1, fz, 'bed_foot', { blocks: f.blocks, facing: sp.wall, room: b.room, what: 'bed', makes: f.makes })
          continue
        }
        put(sp.x, 1, sp.z, 'furniture', { blocks: f.blocks, facing: facing, room: b.room, what: f.what, optional: !!f.optional })
      }
    })
  })
  // shelves above runs of low furniture along a wall (never over a bed)
  Object.keys(cells).forEach(k => {
    var c = cells[k]
    if (c.role != 'furniture' || c.y != 1 || ['chest', 'counter', 'sink', 'barrel', 'rack'].indexOf(c.what) < 0) return
    if (!get(c.x, 2, c.z) && !used[c.x + ',' + c.z]) put(c.x, 2, c.z, 'shelf', { facing: c.facing, optional: true })
  })

  var outCells = rzdFinish(st, cells, spec)
  return { cells: outCells, rooms: roomsOut, size: [W + 1, D + 1 + (useEntry ? 4 : 0)], styles: st.from, chimney_top: chimneyTop, notes: notes, missing: missing, bay: s }
}

function rzdPosts(n) {   // post places along a wall line 0..n: both ends, then every 4 in from each end while the middle span stays 4 or wider (hers: 0,4,10,14)
  var p = [0, n]
  for (let a = 4; n - 2 * a >= 4; a += 4) { p.push(a); p.push(n - a) }
  return p.sort((u, v) => u - v)
}

// One big open room sunk into the ground behind two rings of earth or stone (Milk's sunken keep, 2026-12-07):
// local x/z: the pit is 1..N, the inner ring 0 and N+1, the outer ring -1 and N+2; y 0 = the ground surface.
function rzdPit(styles, spec) {
  var st = rzdStyle(styles, spec), g = st.grid, notes = []
  var want = (spec.rooms || []).filter(r => r != 'entry' && r != 'hall')
  var N = spec.size || Math.max(g.size_min || 7, Math.min(g.size_max || 21, (g.size || 13) + 2 * Math.max(0, want.length - 3)))
  if (N % 2 == 0) N++   // odd, so the door sits in the middle
  var sink = Math.max(1, spec.sink || g.sink || 1), H = g.wall_h || 3, P = N + 1, mid = Math.floor(P / 2)
  var cells = {}, put = (x, y, z, role, extra) => { var c = { x: x, y: y, z: z, role: role }; if (extra) Object.keys(extra).forEach(q => { c[q] = extra[q] }); cells[x + ',' + y + ',' + z] = c; return c }
  var get = (x, y, z) => cells[x + ',' + y + ',' + z]
  var ring = (x, z, k) => (x == -k || x == P + k) && z >= -k && z <= P + k || (z == -k || z == P + k) && x >= -k && x <= P + k   // k=0 inner ring, 1 outer
  // the pit: dig the inside out down to the floor; deeper than 1 the earth sides are lined so they cannot slide in
  for (let x = 1; x <= N; x++) for (let z = 1; z <= N; z++) for (let y = 1 - sink; y <= 0; y++) put(x, y, z, 'dig')
  if (sink >= 2) for (let x = 0; x <= P; x++) for (let z = 0; z <= P; z++) if (ring(x, z, 0)) for (let y = 1 - sink; y <= 0; y++) put(x, y, z, 'lining')
  // two rings: inner H courses and a plate of logs on top, outer H+1 courses (a parapet as high as the plate)
  for (let x = -1; x <= P + 1; x++) for (let z = -1; z <= P + 1; z++) {
    if (ring(x, z, 0)) { for (let y = 1; y <= H; y++) put(x, y, z, 'wall'); put(x, H + 1, z, 'beam', { axis: (x == 0 || x == P) ? 'z' : 'x' }) }
    if (ring(x, z, 1)) for (let y = 1; y <= H + 1; y++) put(x, y, z, 'wall')
  }
  // posts: logs standing outside the outer ring, at the corners and the post places, H+1 high (buttresses)
  var pp = rzdPosts(P)
  pp.forEach(a => {
    ;[[a, -2], [a, P + 2], [-2, a], [P + 2, a]].forEach(q => { for (let y = 1; y <= H + 1; y++) put(q[0], y, q[1], 'post', { axis: 'y' }) })
    // struts on the plate hold the flat roof; between them the gap under the roof lets smoke out and light in
    ;[[a, 0], [a, P], [0, a], [P, a]].forEach(q => put(q[0], H + 2, q[1], 'strut'))
  })
  for (let x = 0; x <= P; x++) for (let z = 0; z <= P; z++) put(x, H + 3, z, 'roof_flat')
  // the door: middle of the front, 2 high through both rings, a step down into the pit, a frame of supports outside
  for (let y = 1; y <= 2; y++) for (let z = P; z <= P + 1; z++) put(mid, y, z, 'dig')
  for (let y = 1; y <= 3; y++) { put(mid - 2, y, P + 2, 'door_post'); put(mid + 2, y, P + 2, 'door_post') }
  for (let x = mid - 1; x <= mid + 1; x++) put(x, 3, P + 2, 'door_lintel')
  // furniture: what a working yard keeps, against the walls, never in the door's way
  var floorY = 1 - sink, spots = []
  for (let x = 1; x <= N; x++) for (let z = 1; z <= N; z++) {
    var edge = x == 1 || x == N || z == 1 || z == N; if (!edge || (Math.abs(x - mid) <= 1 && z >= N - 1)) continue
    var wall = z == 1 ? 'north' : z == N ? 'south' : x == 1 ? 'west' : 'east'
    var corner = (x == 1 || x == N) && (z == 1 || z == N)
    spots.push({ x: x, z: z, wall: wall, corner: corner ? 1 : 0, far: Math.abs(x - mid) + Math.abs(z - P) })
  }
  spots.sort((u, v) => v.corner - u.corner || v.far - u.far)
  var used = {}
  ;(st.furniture.yard || []).forEach(f => {
    if (f.where == 'centre') { put(mid, floorY, mid, 'furniture', { blocks: f.blocks, room: 'yard', what: f.what, optional: !!f.optional }); return }
    for (let i = 0; i < (f.count || 1); i++) {
      var sp = null; for (let j = 0; j < spots.length && !sp; j++) if (!used[spots[j].x + ',' + spots[j].z]) sp = spots[j]
      if (!sp) { notes.push('no wall space left for ' + f.what); return }
      used[sp.x + ',' + sp.z] = true
      put(sp.x, floorY, sp.z, 'furniture', { blocks: f.blocks, facing: RZD_OPP[sp.wall], room: 'yard', what: f.what, optional: !!f.optional })
    }
  })
  notes.push('pit kilns: dig them into the pit floor as needed; the gap under the roof carries the smoke')
  var outCells = rzdFinish(st, cells, spec)
  return { cells: outCells, rooms: [{ room: 'yard', size: [N, N], sink: sink }], size: [P + 5, P + 5], styles: st.from, chimney_top: 0, notes: notes, missing: [], bay: N }
}

function rzdFinish(st, cells, spec) {
  // ---- to the world: rotate by the front, add the origin, give each cell its block choices
  var o = spec.origin || { x: 0, y: 0, z: 0 }, fr = spec.front || 'south'
  var outCells = []
  Object.keys(cells).forEach(k => {
    var c = cells[k], r = rzdRot(fr, c.x, c.z)
    var role = st.roles[c.role.replace(/_(head|foot|upper)$/, '').replace('furniture', '_')] || null
    var blocks = c.blocks || (role ? role.blocks : null)
    if (c.role == 'door_upper') blocks = null
    if (c.role == 'dig') blocks = ['air']   // must end up open: dug out (pit, doorway)
    if (!blocks) return
    outCells.push({ x: o.x + r[0], y: o.y + c.y, z: o.z + r[1], role: c.role, blocks: blocks, facing: rzdRotDir(fr, c.facing), against: rzdRotDir(fr, c.against),
                    half: c.half || (role && role.half) || null, axis: c.axis == 'y' ? 'y' : c.axis ? ((fr == 'east' || fr == 'west') ? (c.axis == 'x' ? 'z' : 'x') : c.axis) : null,
                    optional: c.optional != null ? c.optional : !!(role && role.optional), items: (role && role.item) || null, room: c.room || null, what: c.what || null, makes: c.makes || null })
  })
  // build order: ground up; within a layer structure before decoration
  // (roof blocks on the wall line first: they hold the beam ends and the eaves; then beams, eaves, ceiling)
  var rank = { dig: -1, lining: 0, floor: 0, hearth_floor: 0, post: 1, wall_base: 2, wall: 2, chimney: 2, post_foot: 3, plinth: 3, door: 4, fire: 4, mantel: 4, roof_wall: 5, beam: 6, eave: 6, ceiling: 7, door_post: 4, door_lintel: 5, strut: 6, roof_flat: 7,
               roof_fill: 8, roof_slope: 8, ridge: 9, furniture: 10, bed_head: 10, bed_foot: 10, light: 11, peg: 11, bracket: 11, screen: 11, shelf: 11 }
  // digging comes first, top down (the pit before anything stands in it)
  outCells.sort((p, q) => (q.role == 'dig') - (p.role == 'dig') || (p.role == 'dig' ? q.y - p.y : 0) || (rank[p.role] >= 10) - (rank[q.role] >= 10) || p.y - q.y || (rank[p.role] || 0) - (rank[q.role] || 0))
  return outCells
}

function rzdUphill(dist, x, z) {   // the side the roof rises toward: the neighbour deepest inside the footprint
  var best = null, bv = -2
  Object.keys(RZD_DIRS).forEach(d => { var v = RZD_DIRS[d], dv = dist[(x + v[0]) + ',' + (z + v[1])]; if (dv != null && dv > bv) { bv = dv; best = d } })
  return best
}
//RZD-END

// ---- blueprint cache (2026-12-09): build read and normalised the whole 7 MB blueprints.json every step (1.1 s hitches).
// One raw read is kept for up to 5 minutes (or until anyone writes the file through this cache's writers), and each
// blueprint is normalised once.
var rzpBpCache = null
function rzpBpOne(server, name) {
  var now = server.tickCount
  if (!rzpBpCache || now - rzpBpCache.at > 6000 || now < rzpBpCache.at) rzpBpCache = { at: now, raw: JsonIO.read('rz_teach/blueprints.json'), norm: {} }
  if (rzpBpCache.norm[name] !== undefined) return rzpBpCache.norm[name]
  var raw = rzpBpCache.raw ? rzpBpCache.raw[name] : null
  var bp = raw ? rzpNorm(raw) : null
  rzpBpCache.norm[name] = bp
  return bp
}
// ---- blueprints (rz_teach/blueprints.json): {"name": {"why": "...", "cells": [[dx,dy,dz,"item","doneRegex"(opt)], ...]}}
function rzhBuildDone(lv, c) {
  if (!c.opts) { var st0 = rzhState(lv, c.x, c.y, c.z), re0 = new RegExp(c.done); return re0.test(st0) || re0.test(st0.split('[')[0]) }   // 'tfc:thatch$' must match 'tfc:thatch[fluid=empty]' too (it once dug out a finished roof to lay it again)
  if (c.waived) return true   // optional piece she had nothing for, or ground she keeps as the floor
  if (c.opts[0] == 'air') { var bs0 = lv.getBlockState(new $HBlockPos(c.x, c.y, c.z)); return bs0.isAir() || (bs0.canBeReplaced() && bs0.getFluidState().isEmpty()) }
  var id = String(lv.getBlock(c.x, c.y, c.z).id)
  if (c.facing && /stairs/.test(id)) {   // a stair the wrong way round is not done: it comes out and goes in again
    var stF = rzhState(lv, c.x, c.y, c.z), mF = /facing=([a-z]+)/.exec(stF)
    if (mF && mF[1] != String(c.facing)) return false
  }
  for (let i = 0; i < c.opts.length; i++) { var o = c.opts[i]; if (o == 'keep' || o == 'none') continue; if (o.charAt(0) == '~' ? new RegExp(o.substring(1)).test(id) : o == id) return true
    if (/tfc:dirt\//.test(o) && /^tfc:(grass|clay_grass|dirt)\//.test(id)) return true }   // 2026-12-09: placed dirt grows grass in a day; it was dug out and laid again forever
  return false
}
function rzhBuildBetter(lv, h, c, job) {   // upgrade: the cell stands in a stand-in, and she now carries something the style ranks higher (planks over logs, wood roofing over thatch, a floor over bare ground)
  if (!job.upgrade || !c.opts || c.dig || c.waived == 'none' || c.waived == 'make') return false
  var id = String(lv.getBlock(c.x, c.y, c.z).id), r = -1
  if (id == 'minecraft:air') return false
  for (let i = 0; i < c.opts.length && r < 0; i++) { var o = c.opts[i]; if (o == 'keep' || o == 'none') continue; if (o.charAt(0) == '~' ? new RegExp(o.substring(1)).test(id) : o == id) r = i }
  if (r < 0 && c.opts.indexOf('keep') >= 0 && /^tfc:(grass|dirt|sand|gravel|clay|mud)\//.test(id)) r = c.opts.indexOf('keep')
  if (r <= 0) return false
  var its = c.items || c.opts
  for (let k = 0; k < r && k < its.length; k++) { var o2 = its[k]; if (o2 == 'keep' || o2 == 'none') continue
    if (rzhMatch(h.getMainHandItem(), o2)) return true
    for (let q = 0; q < h.pack.getContainerSize(); q++) if (rzhMatch(h.pack.getItem(q), o2)) return true }
  return false
}
function rzhBuildPick(h, c) {   // the first of the cell's choices she carries (style order: the style's own block first, then stand-ins)
  var its = c.items || c.opts
  for (let i = 0; i < its.length; i++) {
    var o = its[i]; if (o == 'keep' || o == 'none') continue
    if (rzhMatch(h.getMainHandItem(), o)) return o
    for (let k = 0; k < h.pack.getContainerSize(); k++) if (rzhMatch(h.pack.getItem(k), o)) return o
  }
  return null
}
function rzhBuildLook(c) {   // which way she must face while placing: stairs and doors take the way the player looks, most furniture turns to face the player
  if (!c.facing || c.against || !RZH_OPP[c.facing]) return null
  return /stairs|_door$|roof_/.test(String(c.item || '')) ? c.facing : RZH_OPP[c.facing]
}
function rzhBuildLeft(lv, job) { var n = 0; job.cells.forEach(c => { if (!rzhBuildDone(lv, c)) n++ }); return n }
function rzhBuildStep(lv, h, c, job) {   // a spot for a step block outside, so that standing on it she sees over the wall (a player pillars up the same way)
  var best = null, bd = 1e9
  for (let dx = -3; dx <= 3; dx++) for (let dz = -3; dz <= 3; dz++) for (let y = c.y - 4; y <= c.y - 1; y++) {
    var hd = Math.sqrt(dx * dx + dz * dz); if (hd < 1.4 || hd > 3.2) continue
    var x = c.x + dx, z = c.z + dz
    if (job.pend[x + ',' + y + ',' + z] || job.pend[x + ',' + (y + 1) + ',' + z] || job.pend[x + ',' + (y + 2) + ',' + z]) continue
    var fl = lv.getBlockState(new $HBlockPos(x, y - 1, z))
    if (!fl.isSolidRender(lv, new $HBlockPos(x, y - 1, z))) continue
    var ok = true
    for (let k = 0; k <= 2 && ok; k++) { var bs = lv.getBlockState(new $HBlockPos(x, y + k, z)); if (!bs.isAir() && !bs.canBeReplaced()) ok = false }
    if (!ok || !lv.getFluidState(new $HBlockPos(x, y, z)).isEmpty()) continue
    if (!rzhClearLine(lv, x + 0.5, y + 2.6, z + 0.5, c.x + 0.5, c.y + 0.5, c.z + 0.5)) continue
    var dd = hd + Math.abs(y + 2.6 - c.y - 0.8)
    if (dd < bd) { bd = dd; best = { x: x, y: y, z: z } }
  }
  return best
}
function rzhBuildFill(h) {   // something cheap she carries to stand on: earth, gravel, sand, cobble
  var re = /^tfc:(dirt|sand|rock\/gravel|rock\/cobble|mud)\//
  for (let k = 0; k < h.pack.getContainerSize(); k++) { var it = h.pack.getItem(k); if (!it.isEmpty() && re.test(rzhId(it))) return rzhId(it) }
  if (!h.getMainHandItem().isEmpty() && re.test(rzhId(h.getMainHandItem()))) return rzhId(h.getMainHandItem())
  return null
}
function rzhClearLine(lv, x0, y0, z0, x1, y1, z1) {   // can she see from her eyes to the middle of a spot (stopping half a block short)?
  var L = Math.sqrt(Math.pow(x1 - x0, 2) + Math.pow(y1 - y0, 2) + Math.pow(z1 - z0, 2)), n = Math.ceil(L / 0.25), seen = {}
  for (let i = 1; i < n; i++) {
    var t = i / n; if (L * (1 - t) < 0.6) break
    var bx = Math.floor(x0 + (x1 - x0) * t), by = Math.floor(y0 + (y1 - y0) * t), bz = Math.floor(z0 + (z1 - z0) * t), k = bx + ',' + by + ',' + bz
    if (seen[k]) continue; seen[k] = true
    var bp2 = new $HBlockPos(bx, by, bz), bs = lv.getBlockState(bp2)
    if (!bs.isAir() && !bs.getShape(lv, bp2).isEmpty() && !/minecraft:snow$/.test(String(lv.getBlock(bx, by, bz).id))) return false   // what blocks her eye, not her body: thatch has no collision but she can't see or click through it (2026-12-07: 111 roof cells skipped from inside the house)
  }
  return true
}
var rzhDigN = {}   // how often each dug cell has been dug (kept across jobs: earth that slides back in)
function rzhDigAt(job, k) {   // the cells of this job that are dug out (air when done), as a set
  if (job.digSet == null || job.digSetN != job.cells.length) { var ds = {}; job.cells.forEach(q => { if (q.dig || (q.opts && q.opts[0] == 'air')) ds[q.x + ',' + q.y + ',' + q.z] = true }); job.digSet = ds; job.digSetN = job.cells.length }
  return !!job.digSet[k]
}
function rzhBuildStand(lv, c, job, free, close) {   // a spot she can stand on, 2-4 blocks from the cell, not on a cell still to be built
  var look = free ? null : rzhBuildLook(c)
  var best = null, bd = 1e9
  for (let dx = -5; dx <= 5; dx++) for (let dz = -5; dz <= 5; dz++) for (let dy = (close ? 1 : -5); dy <= (close ? 3 : 1); dy++) {   // down to 5 below: a roof is worked from the ground beside the house, reaching up, as far as a player's arm goes
    var hd = Math.sqrt(dx * dx + dz * dz); if (hd < (close ? 0.9 : 1.5) || hd > (close ? 1.1 : 4.6)) continue   // close: right beside a hole, looking down into it
    var x = c.x + dx, y = c.y + dy, z = c.z + dz
    if (Math.sqrt(hd * hd + Math.pow(y + 1.6 - c.y - 0.5, 2)) > RZH_REACH - 0.4) continue
    if ((job.pend[x + ',' + y + ',' + z] && !rzhDigAt(job, x + ',' + y + ',' + z)) || (job.pend[x + ',' + (y + 1) + ',' + z] && !rzhDigAt(job, x + ',' + (y + 1) + ',' + z))) continue   // a cell still to be DUG may be stood in (2026-12-09: a sunken lean-to floor could not be reached from the rim)
    var f = lv.getBlockState(new $HBlockPos(x, y - 1, z)), a1 = lv.getBlockState(new $HBlockPos(x, y, z)), a2 = lv.getBlockState(new $HBlockPos(x, y + 1, z))
    if (f.getCollisionShape(lv, new $HBlockPos(x, y - 1, z)).isEmpty() || !a1.getCollisionShape(lv, new $HBlockPos(x, y, z)).isEmpty() || !a2.getCollisionShape(lv, new $HBlockPos(x, y + 1, z)).isEmpty()) continue
    if (!lv.getFluidState(new $HBlockPos(x, y, z)).isEmpty()) continue
    if (/horizontal_support/.test(String(c.item || '')) || String(c.role || '') == 'beam') {   // a TFC beam comes from where she LOOKS: looking down only grows the post (seen 2026-12-08); stand level or below, 2+ off, looking sideways
      if (hd < 2 || y > c.y || hd < Math.abs(c.y + 0.5 - (y + 1.6))) continue
    }
    if (look) {   // stairs facing north: she stands south of the spot looking north
      var vx = c.x - x, vz = c.z - z, dir = Math.abs(vx) >= Math.abs(vz) ? (vx > 0 ? 'east' : 'west') : (vz > 0 ? 'south' : 'north')
      if (dir != look || Math.abs(vx) == Math.abs(vz)) continue
    }
    var dd = hd + Math.abs(y + 1.6 - c.y) * 0.5
    if (dd < bd && !rzhClearLine(lv, x + 0.5, y + 1.6, z + 0.5, c.x + 0.5, c.y + 0.5, c.z + 0.5)) { if (/^(roof|ridge|eave)/.test(String(c.role || ''))) continue; dd += 20 }   // the roof is never laid from under it: no clear stand means scaffold up outside   // a wall between her and the spot: only if nothing better
    if (dd < bd) { bd = dd; best = { x: x, y: y, z: z } }
  }
  if (!best && look && !/stairs|_door$|roof_/.test(String(c.item || ''))) return rzhBuildStand(lv, c, job, true)   // nowhere to stand on that side: furniture may face as it falls; stairs and doors never (Milk 2026-12-07: roof stairs went in backwards)
  if (!close && !look && (!best || bd >= 20) && String(c.role || '') != 'beam') { var cl = rzhBuildStand(lv, c, job, free, true); if (cl) return cl }   // 2026-12-08: the firepit trench bottom (22 8 6) was only visible from straight above: every stand 2+ off looked through the rim
  return best
}

var $HBlockC = Java.loadClass('net.minecraft.world.level.block.Block')
function rzhPillar(lv, h, at, job) {   // 2026-12-08: mangrove trunks stand 6 up on aerial roots, out of reach from the ground (col_fell rested 1.5 h): jump and set a block of soil/sand under her, up to 5
  if ((job.pillars || 0) >= 5) return false
  var hx = h.getX() - at.x - 0.5, hz = h.getZ() - at.z - 0.5, hd = Math.sqrt(hx * hx + hz * hz)
  if (hd > 3.2 || at.y - h.getY() < 3) return false
  var bp = h.blockPosition(), up2 = new $HBlockPos(bp.getX(), bp.getY() + 2, bp.getZ())
  if (!lv.getBlockState(bp).getCollisionShape(lv, bp).isEmpty() || !lv.getBlockState(up2).getCollisionShape(lv, up2).isEmpty()) return false
  for (let i = 0; i < h.pack.getContainerSize(); i++) {
    var st = h.pack.getItem(i); if (st.isEmpty()) continue
    if (!/^(tfc:(dirt|sand|gravel)\/|tfc:rock\/cobble\/|minecraft:(dirt|cobblestone)$)/.test(rzhId(st))) continue
    var blk = $HBlockC.byItem(st.getItem()); if (!blk || String($HReg.BLOCKS.getKey(blk)) == 'minecraft:air') continue
    h.getNavigation().stop(); h.setPos(bp.getX() + 0.5, bp.getY() + 1.02, bp.getZ() + 0.5)
    lv.setBlock(bp, blk.defaultBlockState(), 3); st.shrink(1); h.swing($HHand.MAIN_HAND)
    job.pillars = (job.pillars || 0) + 1; job.pillarAt = job.pillarAt || []; job.pillarAt.push([bp.getX(), bp.getY(), bp.getZ()])
    return true
  }
  return false
}

// ---- wall jumping (Milk 2026-12-10, riding Hikari stuck in a shale valley: "teach them how to use the walljump mod"). Her pack has
// Wall-Jump! (jahirtrap, config/walljump.json5: wallJumpHeight 0.55, re-clinging allowed, step assist). A player in a valley of 2-3 block
// ledges clings to the face and jumps up it; the pathfinder only knows 1-block steps, so it calls those slopes unwalkable. When she makes
// no headway, she looks for a ledge 2-4 up toward where she is going with room to stand on top, then climbs it the mod's way:
// jump 0.55 up while pressing into the face, cling (slide slowly) on the way down, jump again, and step onto the ledge at the top.
var RZH_WJ = 0.55   // the mod's wallJumpHeight
function rzhSolidAt(lv, x, y, z) { var q = new $HBlockPos(x, y, z); return !lv.getBlockState(q).getCollisionShape(lv, q).isEmpty() }
function rzhLedgeAhead(lv, h, tx, tz) {   // a ledge 2-4 up, one or two blocks toward (tx, tz), with two free blocks above it; null if none
  var bx = Math.floor(h.getX()), by = Math.floor(h.getY() + 0.01), bz = Math.floor(h.getZ())
  var dx = tx - h.getX(), dz = tz - h.getZ(), L = Math.sqrt(dx * dx + dz * dz); if (L < 1) return null
  var tries = [[Math.round(dx / L), Math.round(dz / L)]]
  if (Math.abs(dx) > 0.3 * L) tries.push([Math.sign(dx), 0]); if (Math.abs(dz) > 0.3 * L) tries.push([0, Math.sign(dz)])
  for (let i = 0; i < tries.length; i++) {
    var sx = tries[i][0], sz = tries[i][1]; if (!sx && !sz) continue
    var nx = bx + sx, nz = bz + sz
    if (!rzhSolidAt(lv, nx, by + 1, nz)) continue   // no wall there: a normal step or flat
    if (rzhSolidAt(lv, bx, by + 2, bz) || rzhSolidAt(lv, bx, by + 3, bz)) continue   // no headroom to jump in
    for (let k = 2; k <= 4; k++) {
      if (rzhSolidAt(lv, nx, by + k - 1, nz) && !rzhSolidAt(lv, nx, by + k, nz) && !rzhSolidAt(lv, nx, by + k + 1, nz)) {
        var fl = lv.getBlockState(new $HBlockPos(nx, by + k - 1, nz)).getFluidState(); if (!fl.isEmpty()) break
        return { x: nx, y: by + k, z: nz, sx: sx, sz: sz, k: k }
      }
      if (rzhSolidAt(lv, bx, by + k + 1, bz)) break   // a ceiling over her: cannot go higher here
    }
  }
  return null
}
// ---- the way out of a hole (2026-12-11). Three times in an hour in lake and cliff country a kitsune got down somewhere the game's
// pathfinder could not bring her back from: a lake bank, a cave, and a sunken pond with walls 8 high, where she stood one diagonal step
// and a few ledges from the rim and called it no way on. The pathfinder does not know a diagonal step past a gap, a swim, a bank
// climbed out of the water, or the wall jump; a player uses all of them without thinking. So when walking finds nothing and she is
// under the open sky, she reads the ground 14 blocks round her (its height, and where the water is) and looks for the cheapest way to
// the edge of that square that brings her nearest where she is going, made of: steps (one up, up to three down, also cornerwise where
// no corner is in the way), drops into water, swims, climbs out over a bank, and wall jumps up a face 2 to 6 high. Then she does them
// one by one. A move that fails is not tried again on that walk; she plans afresh from where she stands.
// wide (2026-12-11): under a long cliff the 14 blocks round her held no way up, so she pillared at the rock. From the second try of a
// walk on she looks 40 blocks round, as a person looks along a cliff for the place where it can be climbed, and ends where she
// has made real headway (12 blocks nearer) instead of at the edge of what she looked over.
// The look is spread over the ticks it takes (400 columns a tick, each column read when the search first comes to it): done in one go the
// 40-block look held the whole server for two thirds of a second, every time a walk went wrong twice.
function rzhOutPlan(lv, h, job, wide) {
  var R = wide ? 40 : 14, W = 2 * R + 1, bx = Math.floor(h.getX()), bz = Math.floor(h.getZ()), by = Math.floor(h.getY() + 0.01), s0 = R * W + R
  var P = { R: R, W: W, bx: bx, bz: bz, by: by, wide: wide, s0: s0, cells: [], ldm: {}, bkm: {}, dist: [], prev: [], kind: [], done: [], hk: [0], hv: [s0], ms: 0, ticks: 0 }
  P.cells[s0] = { x: bx, z: bz, L: by, w: h.isInWater(), deep: false }; P.dist[s0] = 0
  return P
}
function rzhOutCell(lv, P, j) {   // the ground of one column: null where she cannot go (not loaded, lava, a hot spring, a tree)
  var c = P.cells[j]; if (c !== undefined) return c
  var x = P.bx + Math.floor(j / P.W) - P.R, z = P.bz + (j % P.W) - P.R
  var ck = (x >> 4) + ',' + (z >> 4), ld = P.ldm[ck]; if (ld == null) ld = P.ldm[ck] = rzpLoaded(lv, x >> 4, z >> 4) ? 1 : 0
  if (!ld) return P.cells[j] = null
  var gy = lv.getHeight($HHeightmap.MOTION_BLOCKING_NO_LEAVES, x, z), st = lv.getBlockState(new $HBlockPos(x, gy - 1, z))
  var bk = String(st.getBlock()), bi = P.bkm[bk]; if (bi == null) { var bid = rzhBid(st.getBlock()), wet0 = !st.getFluidState().isEmpty(); bi = P.bkm[bk] = { wet: wet0, no: wet0 ? !/water/.test(bid) || /spring/.test(bid) : RZH_TREE.test(bid) } }
  if (bi.no) return P.cells[j] = null
  return P.cells[j] = { x: x, z: z, L: bi.wet ? gy - 1 : gy, w: bi.wet, deep: bi.wet && !lv.getBlockState(new $HBlockPos(x, gy - 2, z)).getFluidState().isEmpty() }
}
function rzhOutStep(lv, job, P, budget) {   // -> true once the whole square is looked over
  var t0 = Date.now(), W = P.W, cells = P.cells, dist = P.dist, prev = P.prev, kind = P.kind, done = P.done, hk = P.hk, hv = P.hv, ban = job.outBan || {}, hasBan = Object.keys(ban).length > 0, n0 = 0
  var push = (k, v) => { var i = hk.length; hk.push(k); hv.push(v); while (i > 0) { var p2 = (i - 1) >> 1; if (hk[p2] <= hk[i]) break; var a1 = hk[p2], a2 = hv[p2]; hk[p2] = hk[i]; hv[p2] = hv[i]; hk[i] = a1; hv[i] = a2; i = p2 } }
  var pop = () => { var v = hv[0], lk = hk.pop(), lv2 = hv.pop(); if (hk.length) { hk[0] = lk; hv[0] = lv2; var i = 0; for (;;) { var l = 2 * i + 1, r = l + 1, m = i; if (l < hk.length && hk[l] < hk[m]) m = l; if (r < hk.length && hk[r] < hk[m]) m = r; if (m == i) break; var a1 = hk[m], a2 = hv[m]; hk[m] = hk[i]; hv[m] = hv[i]; hk[i] = a1; hv[i] = a2; i = m } } return v }
  var D8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]
  while (hk.length) {
    if (n0++ >= budget) { P.ms += Date.now() - t0; P.ticks++; return false }
    var i0 = pop(); if (done[i0]) continue
    done[i0] = 1
    var a = cells[i0], ax = Math.floor(i0 / W), az = i0 % W
    for (let n = 0; n < 8; n++) {
      var nx = ax + D8[n][0], nz = az + D8[n][1]; if (nx < 0 || nz < 0 || nx >= W || nz >= W) continue
      var j = nx * W + nz; if (done[j]) continue; var b = rzhOutCell(lv, P, j); if (!b) continue
      var diag = n >= 4, d = b.L - a.L, cost, k = 'go'
      if (diag) { var s1 = rzhOutCell(lv, P, nx * W + az), s2 = rzhOutCell(lv, P, ax * W + nz); if (!s1 || !s2 || s1.L > a.L || s2.L > a.L) continue }   // a corner in the way
      if (a.w && b.w) cost = 2
      else if (a.w) { if (diag || d > 5) continue
        // 2026-12-11: a bank that overhangs a hollow is not a bank to haul out on (she swam into the notch under it and could go no further)
        if (d > 2) { var bank = true; for (let fy = a.L + 2; fy < b.L && bank; fy++) if (!rzhSolidAt(lv, b.x, fy, b.z)) bank = false; if (!bank) continue }
        cost = d <= 2 ? 4 : 30; k = 'haul' }   // out of the water over a bank; a high one is the slow haul she already knows
      else if (b.w) { if (-d > 4 && !(b.deep && -d <= 10)) continue; cost = 2 }
      else if (d <= 1 && d >= -3) cost = d ? 1.3 : 1
      else if (d >= 2 && d <= 6 && !diag) {   // a wall jump needs a face: solid from her feet to its top, and air over her (twice she jumped at an overhang with nothing under it)
        var face = true; for (let fy = a.L; fy < b.L && face; fy++) if (!rzhSolidAt(lv, b.x, fy, b.z) || rzhSolidAt(lv, a.x, fy + 2, a.z)) face = false
        if (!face) continue
        cost = 6 + 2 * d; k = 'wj' }
      else continue
      if (hasBan && ban[a.x + ',' + a.z + '>' + b.x + ',' + b.z]) continue
      var nd = dist[i0] + cost * (diag ? 1.4 : 1)
      if (dist[j] == null || nd < dist[j]) { dist[j] = nd; prev[j] = i0; kind[j] = k; push(nd, j) }
    }
  }
  P.ms += Date.now() - t0; P.ticks++; return true
}
function rzhOutPick(lv, h, job, P) {   // where it ends, and the moves that get her there
  var R = P.R, W = P.W, bx = P.bx, bz = P.bz, cells = P.cells, dist = P.dist, prev = P.prev, kind = P.kind, s0 = P.s0, wide = P.wide
  var best = -1, bs = 1e9, inGrid = Math.abs(job.tx - bx) < R && Math.abs(job.tz - bz) < R, far0 = Math.sqrt(Math.pow(bx - job.tx, 2) + Math.pow(bz - job.tz, 2))
  for (let j = 0; j < W * W; j++) {
    var c = cells[j]; if (dist[j] == null || j == s0 || !c || c.w) continue
    if (wide && !inGrid) { var fc = Math.sqrt(Math.pow(c.x - job.tx, 2) + Math.pow(c.z - job.tz, 2)); if (fc > far0 - 12) continue; var scw = dist[j] + 1.2 * fc; if (scw < bs) { bs = scw; best = j } continue }
    // where it ends: by the thing she walks to (at its height, if that is known) when that lies inside the square, else on the square's edge
    if (inGrid ? !(Math.abs(c.x - job.tx) <= 2 && Math.abs(c.z - job.tz) <= 2 && (job.ty == null || Math.abs(c.L - Number(job.ty)) <= 2.5)) : Math.max(Math.abs(Math.floor(j / W) - R), Math.abs(j % W - R)) != R) continue
    var sc = dist[j] + 1.2 * Math.sqrt(Math.pow(c.x - job.tx, 2) + Math.pow(c.z - job.tz, 2))
    if (sc < bs) { bs = sc; best = j }
  }
  if (best < 0) return false
  var route = [], n2 = { wj: 0, haul: 0, swim: 0, corner: 0 }
  for (let j = best; j != s0; j = prev[j]) {
    var c2 = cells[j], p = cells[prev[j]]
    route.unshift({ x: c2.x, z: c2.z, L: c2.L, w: c2.w, kind: kind[j], sx: c2.x - p.x, sz: c2.z - p.z, key: p.x + ',' + p.z + '>' + c2.x + ',' + c2.z })
    if (kind[j] == 'wj') n2.wj++; else if (kind[j] == 'haul') n2.haul++; else if (c2.w) n2.swim++; else if (c2.x != p.x && c2.z != p.z) n2.corner++
  }
  job.out = { route: route, i: 0, t: 0, max: 2400 + 60 * route.length }; job.outTries = (job.outTries || 0) + 1; h.getNavigation().stop()
  var parts = []; if (n2.wj) parts.push(n2.wj + ' wall jump' + (n2.wj > 1 ? 's' : '')); if (n2.swim) parts.push('a swim'); if (n2.haul) parts.push('a climb out of the water'); if (n2.corner) parts.push(n2.corner + ' step' + (n2.corner > 1 ? 's' : '') + ' round a corner')
  var e = route[route.length - 1]
  rzpLogSwim(h, 'no way on by walking: my own way to ' + e.x + ',' + e.L + ',' + e.z + ', ' + route.length + ' moves' + (parts.length ? ' with ' + parts.join(', ') : '') + (wide ? ' (looked 40 blocks round, ' + P.ms + ' ms over ' + P.ticks + ' ticks)' : ''))
  return true
}
function rzhOutStart(lv, h, job, wide0) {
  var wide = wide0 != null ? !!wide0 : (job.outTries || 0) >= 1
  if (wide && job.outNo && Math.abs(job.outNo[0] - h.getX()) + Math.abs(job.outNo[1] - h.getZ()) < 4) return false   // she has looked from here and seen none
  var P = rzhOutPlan(lv, h, job, wide)
  // 2026-12-15, Job 5: at the foot of a 19-high cliff by a river, Akane's near look found no way on, and since only a near look that
  // found a way counted as a look, the wide look (40 blocks round) was never tried: the walk ended stuck in seconds, three times over.
  // A player who sees no way up close looks farther along the valley; a near look that finds nothing now counts.
  if (!wide) { rzhOutStep(lv, job, P, 1e9); if (rzhOutPick(lv, h, job, P)) return true; job.outTries = (job.outTries || 0) + 1; return false }
  job.outPlan = P; h.getNavigation().stop(); return true   // she stands and looks: rzhOutThink goes on with it tick by tick
}
function rzhOutThink(lv, h, job) {   // -> true while she is still looking, or has found a way
  var P = job.outPlan
  if (!rzhOutStep(lv, job, P, 400)) return true
  job.outPlan = null
  if (rzhOutPick(lv, h, job, P)) return true
  job.outTries = (job.outTries || 0) + 1; job.outNo = [P.bx, P.bz]
  rzpLogSwim(h, 'looked 40 blocks round for a way on and see none (' + P.ms + ' ms over ' + P.ticks + ' ticks)')
  return false
}
function rzhOutTick(server, lv, h, job) {   // every tick on the way out; true while she is on it
  if (job.state == 'clearing') return false
  var O = job.out, m = O.route[O.i]; O.t++; job.bestAt = server.tickCount; job.leg = null; job.still = 0
  var quit = why => { if (m) { job.outBan = job.outBan || {}; job.outBan[m.key] = 1 } rzpLogSwim(h, 'that way failed (' + why + ') at ' + [Math.floor(h.getX()), Math.floor(h.getY()), Math.floor(h.getZ())]); job.out = null; return false }
  if (!m) { rzpLogSwim(h, 'out, at ' + [Math.floor(h.getX()), Math.floor(h.getY()), Math.floor(h.getZ())]); job.out = null; job.fails = 0; return false }
  if (O.t > (O.max || 2400)) return quit('it took too long')
  h.getNavigation().stop(); m.t = (m.t || 0) + 1
  var cx = m.x + 0.5, cz = m.z + 0.5, dx = cx - h.getX(), dz = cz - h.getZ(), L = Math.max(0.01, Math.sqrt(dx * dx + dz * dz)), wet = h.isInWater(), v = h.getDeltaMovement()
  if (m.kind == 'wj') {
    if (!m.go) { m.go = 1; job.climb = { x: m.x, y: m.L, z: m.z, sx: m.sx, sz: m.sz, t: 0, jumps: 0, lastJump: -10 }; return true }
    if (h.getY() >= m.L - 0.1 && L < 1.0) { O.i++; return true }   // the climb is over (rzhWallTick ran it): on top?
    return quit('could not climb the face at ' + m.x + ',' + m.z)
  }
  if (L < 0.5 && (m.w ? wet : (h.onGround() && h.getY() >= m.L - 0.6))) { O.i++; return true }
  if (m.t > (m.kind == 'haul' ? 200 : 120)) return quit('could not get to ' + m.x + ',' + m.L + ',' + m.z)
  if (wet) {
    var vy = h.isUnderWater() ? 0.07 : Math.max(v.y(), 0.0)
    if (!m.w && h.horizontalCollision && L < 2) vy = 0.42
    if (m.kind == 'haul' && L < 1.8 && m.t > (m.L - h.getY() <= 1.8 ? 30 : 70)) {   // over the lip, as in rzhSwimTick
      h.setPos(cx, m.L, cz); h.setDeltaMovement(new $HVec3(0, 0, 0)); rzpLogSwim(h, 'climbed out of the water at ' + m.x + ',' + m.L + ',' + m.z); O.i++; return true }
    h.setDeltaMovement(new $HVec3(dx / L * 0.13, vy, dz / L * 0.13)); h.hurtMarked = true
  } else h.getMoveControl().setWantedPosition(cx, m.L, cz, 1.0)
  h.getLookControl().setLookAt(cx, m.L + 1, cz)
  return true
}
// in a hole under the open sky: the ground stands 4 or more over her head height on most sides within 6 blocks
function rzhInHole(lv, h) {
  var bx = Math.floor(h.getX()), bz = Math.floor(h.getZ()), n = 0, top = 0
  for (let a8 = 0; a8 < 8; a8++) { var hi = 0; for (let r = 2; r <= 6; r += 2) hi = Math.max(hi, lv.getHeight($HHeightmap.MOTION_BLOCKING_NO_LEAVES, Math.floor(bx + $HMth.cos(a8 * 0.7854) * r), Math.floor(bz + $HMth.sin(a8 * 0.7854) * r)) - h.getY()); if (hi >= 4) n++; top = Math.max(top, hi) }
  return n >= 6 ? Math.round(top) : 0
}
function rzhWallTick(lv, h, job) {   // every tick while climbing; true while still climbing
  var c = job.climb; c.t++
  var v = h.getDeltaMovement(), y = h.getY()
  if (y >= c.y - 0.05 && Math.abs(h.getX() - c.x - 0.5) < 0.7 && Math.abs(h.getZ() - c.z - 0.5) < 0.7 && h.onGround()) { job.climbs = (job.climbs || 0) + 1; job.climb = null; job.leg = null; job.still = 0; return false }   // on top
  if (c.t > 80 || c.jumps > 6) { job.climb = null; job.leg = null; job.climbFail = (job.climbFail || 0) + 1; return false }
  h.getLookControl().setLookAt(c.x + 0.5, c.y + 0.5, c.z + 0.5)
  // over the lip: step on. 2026-12-11: this push kept her rising for as long as she was not standing on the ledge, so when she came up past it
  // she flew on, 17 blocks through the air in 4 s. Now: forward only until she is over the ledge, and upward only while her feet are at the lip.
  if (y >= c.y - 0.1) { var ahead = (c.x + 0.5 - h.getX()) * c.sx + (c.z + 0.5 - h.getZ()) * c.sz
    h.setDeltaMovement(new $HVec3(ahead > 0.1 ? c.sx * 0.22 : 0, y < c.y + 0.05 ? Math.max(v.y(), 0.05) : Math.min(v.y(), 0), ahead > 0.1 ? c.sz * 0.22 : 0)); h.hurtMarked = true; return true }
  var atWall = h.onGround() || h.horizontalCollision
  if (atWall && (c.t - c.lastJump) > 4) {   // jump (from the ground, or kicking off the face she clings to)
    h.setDeltaMovement(new $HVec3(c.sx * 0.08, RZH_WJ, c.sz * 0.08)); h.hurtMarked = true; c.lastJump = c.t; c.jumps++; h.swing($HHand.MAIN_HAND)
  } else if (v.y() < 0 && h.horizontalCollision) {   // cling: slide down the face slowly, pressing into it
    h.setDeltaMovement(new $HVec3(c.sx * 0.05, Math.max(v.y(), -0.05), c.sz * 0.05)); h.hurtMarked = true
  } else h.setDeltaMovement(new $HVec3(c.sx * 0.06, v.y(), c.sz * 0.06))
  return true
}
// ---- swimming (Milk 2026-12-10: Hikari "stuck in the water, been there for a while", treading in open sea 150 blocks from home).
// The ground pathfinder will not plan through water, so she just floated. A player swims: head up at the surface, straight for the
// nearest shore that lies on the way, and climbs out at the edge. Shore = a dry standable column, scored by the swim to it plus half
// the walk from it to where she is going; looked for again every 2 s.
function rzhShore(lv, h, tx, tz, bad, ref) {   // bad: banks she could not get out at; ref: where she went into the water
  var x = h.getX(), z = h.getZ(), best = null
  // 2026-12-12 run sixteen: in a river 19 wide she swam for the north bank, then the south, then the north, every two seconds for two hours.
  // "No nearer than the water she is in" was measured from where she was that moment, so a few strokes either way turned the far bank into
  // the way back and back again. It is measured from where she went into the water, as a player knows which bank they came from.
  var rx = ref ? ref.x : x, rz = ref ? ref.z : z
  for (let a = 0; a < 24; a++) {
    var ang = a * 0.2618, cx = $HMth.cos(ang), cz = $HMth.sin(ang)
    for (let d = 3; d <= 64; d += 3) {
      var wx = Math.floor(x + cx * d), wz = Math.floor(z + cz * d)
      var gy = lv.getHeight($HHeightmap.MOTION_BLOCKING_NO_LEAVES, wx, wz)
      var bs = lv.getBlockState(new $HBlockPos(wx, gy - 1, wz))
      if (!bs.getFluidState().isEmpty() || /ice/.test(String(bs.getBlock().getDescriptionId()))) continue
      if (bad && bad.some(b => Math.abs(b.x - wx) + Math.abs(b.z - wz) < 7)) continue
      var climb = gy - (Math.floor(h.getY() + 0.3) + 1)   // 2026-12-10: she swam at a sheer sea cliff (land 'nearest' but 15 up) for minutes: a low beach she can step out on is worth a long swim
      var rem = Math.sqrt(Math.pow(tx - wx, 2) + Math.pow(tz - wz, 2))
      var sc = d + 0.5 * rem + (climb > 1 ? 25 * Math.min(climb, 12) : 0)
      // 2026-12-11: at a river 20 blocks wide she swam back to the bank she had just left (the nearest land), walked in again, and so on for
      // minutes. A bank that is no nearer to where she is going than the water she is in is the way back, not the way across: last choice only
      if (rem > Math.sqrt(Math.pow(tx - rx, 2) + Math.pow(tz - rz, 2)) - 2) sc += 200
      if (!best || sc < best.sc) best = { x: wx, y: gy, z: wz, sc: sc }
      break   // first land along this bearing
    }
  }
  return best
}
var RZH_ROCKFAM = { igneous_extrusive: /^(basalt|andesite|dacite|rhyolite)$/, igneous_intrusive: /^(granite|diorite|gabbro)$/, sedimentary: /^(shale|claystone|limestone|conglomerate|dolomite|chert|chalk)$/, metamorphic: /^(quartzite|slate|phyllite|schist|gneiss|marble)$/ }
function rzhRockFamilies(h) {   // the rock families of the loose rocks she carries (2 or more), most first, igneous extrusive (basalt) first on a tie
  var n = {}
  for (let i = 0; i < h.pack.getContainerSize(); i++) { var st = h.pack.getItem(i); if (st.isEmpty()) continue; var m = rzhId(st).match(/^tfc:rock\/loose\/([a-z_]+)$/); if (!m) continue
    Object.keys(RZH_ROCKFAM).forEach(f => { if (RZH_ROCKFAM[f].test(m[1])) n[f] = (n[f] || 0) + st.getCount() }) }
  return Object.keys(n).filter(f => n[f] >= 2).sort((a, b) => (n[b] - n[a]) || (a == 'igneous_extrusive' ? -1 : b == 'igneous_extrusive' ? 1 : 0))
}
var rzhSwimLong = {}, rzhClimbOuts = {}
function rzhLeafCut(server, lv, h, job) {
  var bx = Math.floor(h.getX()), by = Math.floor(h.getY() + 0.01), bz = Math.floor(h.getZ()), ddx = job.tx - bx, ddz = job.tz - bz
  var dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]].sort((a, b) => (b[0] * ddx + b[1] * ddz) - (a[0] * ddx + a[1] * ddz))
  for (let i = 0; i < 3; i++) for (let dy = 0; dy <= 1; dy++) {
    var x = bx + dirs[i][0], z = bz + dirs[i][1], st = lv.getBlockState(new $HBlockPos(x, by + dy, z))
    if (!/leaves|branch/.test(rzhBid(st.getBlock()))) continue
    // 2026-12-11: Mika, hemmed in on a lake shore, cut through a chestnut's trunk to get by and the tree came down on her: she died.
    // Leaves and twigs are broken through; a trunk or a limb thick enough to carry a tree is never cut to make way, it is walked round.
    if (/branch/.test(rzhBid(st.getBlock())) && Number(rzpProp(lv, x, by + dy, z, 'radius') || 8) > 2) continue
    var dg = rzhStartDig(server, lv, h, x, by + dy, z); if (dg.error) continue
    h.getNavigation().stop(); h.getLookControl().setLookAt(x + 0.5, by + dy + 0.5, z + 0.5); job.dig = dg; job.state = 'clearing'; job.leafCuts = (job.leafCuts || 0) + 1
    if (job.leafCuts == 1) rzpLogSwim(h, 'hemmed in by ' + rzhBid(st.getBlock()).replace(/^[a-z_]+:/, '') + ': breaking through')
    return true
  }
  return false
}
// ---- stairs and pillars (2026-12-10: pits and sea cliffs trapped Hikari three times in one night; "play like a survival player"):
// facing a wall too tall for the wall jump (a pit, a cliff, a ravine), she gets up it the way a player does: with blocks in her pack
// (dirt, gravel, cobble, planks...) she pillars, jumping and placing one under her feet; without, she cuts a stair into the wall toward
// where she is going: the step block, the head block over it and the head block over herself, then steps up. She stops once the ground
// four ahead is at her level under open sky, or after 96 steps.
var RZH_PILLAR = /^(tfc:dirt\/|tfc:grass\/|tfc:rock\/(cobble|gravel|bricks|smooth)\/|tfc:sand\/|tfc:wood\/planks\/[a-z_]+$|minecraft:(dirt|cobblestone|gravel|sand)$|tfc:mud_bricks?\/)/
function rzhWallAhead(lv, h, dx, dz) { var bx = Math.floor(h.getX()), by = Math.floor(h.getY() + 0.01), bz = Math.floor(h.getZ()); return lv.getHeight($HHeightmap.MOTION_BLOCKING_NO_LEAVES, bx + dx * 3, bz + dz * 3) - by }
// ---- the way she came (2026-12-11) ----
// She panned a lake under a long rock cliff with her camp on top, and going home she made straight for camp, at the cliff: a notch
// under an overhang, a pillar of river gravel, forty minutes. She had walked down to that lake ten minutes before. Now she keeps
// the way she has walked (a point every six blocks, the last 500), and when the straight way fails she goes back along it to the
// point on it that lies nearest where she is going, and on from there. Each stretch between two points is an ordinary walk.
var rzhTrails = global.rzhTrails || (global.rzhTrails = {})   // on KubeJS's global: survives a reload of the scripts
function rzhTrailOf(h) { var id = String(h.getStringUuid()); return rzhTrails[id] || (rzhTrails[id] = []) }
function rzhTrailNote(h) {
  var t = rzhTrailOf(h), x = Math.floor(h.getX()), y = Math.floor(h.getY() + 0.01), z = Math.floor(h.getZ()), l = t.length ? t[t.length - 1] : null
  if (l && Math.abs(l[0] - x) + Math.abs(l[1] - y) + Math.abs(l[2] - z) < 6) return
  t.push([x, y, z]); if (t.length > 500) t.splice(0, t.length - 500)
}
function rzhViaSet(server, job) {   // her walk now aims at the first point of the way back
  var p = job.via[0]; job.tx = p[0]; job.tz = p[2]; job.ty = p[1]; job.near = null
  job.best = null; job.bestAt = server.tickCount; job.leg = null; job.fails = 0; job.still = 0; job.legs = 0; job.outHead = 0; job.fordTries = 0; job.underN = 0; job.shore = null
}
function rzhViaEnd(server, job) {   // back to where she was going in the first place
  if (!job.via) return
  var f = job.fin; job.tx = f.tx; job.tz = f.tz; job.ty = f.ty; job.near = f.near; job.via = null; job.fin = null
  job.best = null; job.bestAt = server.tickCount; job.leg = null; job.fails = 0; job.still = 0; job.legs = 0; job.outHead = 0; job.fordTries = 0; job.underN = 0; job.outTries = 0
}
function rzhBackStart(server, lv, h, job) {
  if (job.via || (job.backTries || 0) >= 2) return false
  var t = rzhTrailOf(h), n = t.length; if (n < 2) return false
  var x = h.getX(), z = h.getZ(), far = (p, qx, qz) => Math.sqrt(Math.pow(p[0] + 0.5 - qx, 2) + Math.pow(p[2] + 0.5 - qz, 2))
  var i0 = -1, nd = 1e9   // where on it she is now: the latest point near her
  for (let i = n - 1; i >= 0; i--) { var d = far(t[i], x, z); if (d < 14) { i0 = i; nd = d; break } if (d < nd) { nd = d; i0 = i } }
  if (i0 < 1 || nd > 60) return false
  var now = Math.sqrt(Math.pow(job.tx + 0.5 - x, 2) + Math.pow(job.tz + 0.5 - z, 2)), j = -1, bd = now - 8   // the point before that which lies nearest where she is going
  for (let i = i0 - 1; i >= 0; i--) { var d2 = far(t[i], job.tx + 0.5, job.tz + 0.5); if (d2 < bd) { bd = d2; j = i } }
  if (j < 0) return false
  var via = [], i = i0; if (nd > 6) via.push(t[i0])
  while (i > j) {   // back along it, leaving out the loops she walked
    var nxt = i - 1
    for (let k = j; k < i - 1; k++) if (Math.abs(t[k][0] - t[i][0]) + Math.abs(t[k][2] - t[i][2]) < 8 && Math.abs(t[k][1] - t[i][1]) < 3) { nxt = k; break }
    via.push(t[nxt]); i = nxt }
  if (!via.length) return false
  job.fin = { tx: job.tx, tz: job.tz, ty: job.ty, near: job.near }; job.via = via; job.backTries = (job.backTries || 0) + 1
  h.getNavigation().stop(); job.stair = null; job.out = null; job.climb = null
  rzpLogSwim(h, 'no way on from here: back the way I came, ' + via.length + ' stretches, to ' + t[j] + ' (' + Math.round(bd) + ' from where I am going, I am ' + Math.round(now) + ' from it)')
  rzhViaSet(server, job); return true
}
// 2026-12-15, Job 5: carrying logs home from her mine, Akane swam the river below camp and came out at the foot of the west bank,
// 17 high and hard rock. Her way back led over the east bank, where she had come down into the water: she swam back and forth
// between the two feet for an hour and the mine order ended. Forty minutes before, she had climbed out of that same river 55
// blocks south, where the bank is a slope. A player at the foot of a wall they can't get up goes round to where they came up
// before: in the way she has walked, a place at her height where the way then rises six or more within a few steps, on toward
// where she is going. Each foot is tried once a walk.
function rzhUpWayStart(server, lv, h, job) {
  if (job.via || (job.upTries || 0) >= 2) return false
  var t = rzhTrailOf(h), n = t.length; if (n < 3) return false
  var x = h.getX(), z = h.getZ(), by = Math.floor(h.getY() + 0.01)
  var gx = job.tx + 0.5 - x, gz = job.tz + 0.5 - z, gd = Math.sqrt(gx * gx + gz * gz); if (gd < 12) return false
  var dx = Math.abs(gx) >= Math.abs(gz) ? (gx > 0 ? 1 : -1) : 0, dz = dx ? 0 : (gz > 0 ? 1 : -1)
  if (rzhWallAhead(lv, h, dx, dz) < 5) return false   // no wall over her toward where she is going
  var tried = job.upTried || (job.upTried = []), best = null, bs = 1e9
  // 2026-12-15 09:26 (second look): the way up she had climbed had dropped out of the 500 points she keeps, but a slope she had
  // walked DOWN to the river was still in it, and a slope walked down is a slope that can be walked up. So both count: a rise she
  // climbed, and a fall she walked in steps of four or less (a drop she jumped is no way back up). The highest point she reaches
  // within eight steps is where the way up ends.
  for (let k = 0; k < n; k++) {
    var f = t[k]; if (Math.abs(f[1] - by) > 3) continue
    var df = Math.sqrt(Math.pow(f[0] + 0.5 - x, 2) + Math.pow(f[2] + 0.5 - z, 2)); if (df < 10 || df > 160) continue
    if (tried.some(q => Math.abs(q[0] - f[0]) + Math.abs(q[2] - f[2]) < 12)) continue
    for (let dir = 1; dir >= -1; dir -= 2) { var top = -1
      for (let st = 1; st <= 8; st++) { var m = k + dir * st; if (m < 0 || m >= n) break
        var p = t[m], q0 = t[m - dir]
        if (Math.abs(p[0] - q0[0]) + Math.abs(p[2] - q0[2]) > 10) break   // a jump in the way she walked (a swim): not one climb
        if (dir < 0 && p[1] - q0[1] > 4) break   // she came down there in a drop: no way back up
        if (p[1] - f[1] >= 6 && (top < 0 || p[1] > t[top][1])) top = m }
      if (top < 0) continue
      var tp = t[top], dt = Math.sqrt(Math.pow(tp[0] - job.tx, 2) + Math.pow(tp[2] - job.tz, 2)); if (dt > gd + 40) continue   // a way up beside where she is going, not one that leads off
      var sc = df + dt; if (sc < bs) { bs = sc; best = { k: k, m: top } } }
  }
  if (!best || bs > gd * 2 + 120) return false
  // the trail lives on KubeJS's global, where it comes back as a Java list after a restart: no slice() on it ("Not implemented yet")
  var via = [], vd = best.m > best.k ? 1 : -1; for (let i = best.k; ; i += vd) { var q = t[i]; via.push([Number(q[0]), Number(q[1]), Number(q[2])]); if (i == best.m) break }
  var f0 = via[0], p0 = via[via.length - 1]
  tried.push(f0); job.upTries = (job.upTries || 0) + 1
  job.fin = { tx: job.tx, tz: job.tz, ty: job.ty, near: job.near }; job.via = via
  h.getNavigation().stop(); job.stair = null; job.out = null; job.climb = null
  rzpLogSwim(h, 'I can\'t get up here, but I came up from this low ground before at ' + f0[0] + ',' + f0[1] + ',' + f0[2] + ' (to ' + p0[0] + ',' + p0[1] + ',' + p0[2] + '): going round to it, ' + Math.round(bs) + ' blocks that way')
  rzhViaSet(server, job); return true
}
function rzhViaTick(server, lv, h, job) {   // has she reached this point of the way back (or a later one)?
  var v = job.via, hit = -1
  for (let i = Math.min(v.length - 1, 6); i >= 0 && hit < 0; i--) if (Math.pow(h.getX() - v[i][0] - 0.5, 2) + Math.pow(h.getZ() - v[i][2] - 0.5, 2) < 12 && Math.abs(h.getY() - v[i][1]) < 4) hit = i
  if (hit < 0) return
  v.splice(0, hit + 1)
  if (v.length) rzhViaSet(server, job); else { rzhViaEnd(server, job); rzpLogSwim(h, 'back on my own trail and nearer: on toward ' + job.tx + ',' + job.tz + ' from ' + [Math.floor(h.getX()), Math.floor(h.getY()), Math.floor(h.getZ())]) }
}
function rzhStairStart(lv, h, job) {
  var bx = Math.floor(h.getX()), bz = Math.floor(h.getZ()), ddx = job.tx - bx, ddz = job.tz - bz
  var dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]].sort((a, b) => (b[0] * ddx + b[1] * ddz) - (a[0] * ddx + a[1] * ddz))
  for (let i = 0; i < 2; i++) { var up = rzhWallAhead(lv, h, dirs[i][0], dirs[i][1]); if (up > 3) {
    job.stair = { dx: dirs[i][0], dz: dirs[i][1], n: 0, mode: null, t: 0 }; job.stairTries = (job.stairTries || 0) + 1; h.getNavigation().stop()
    rzpLogSwim(h, 'wall ' + up + ' high ahead (' + (dirs[i][0] > 0 ? 'E' : dirs[i][0] < 0 ? 'W' : dirs[i][1] > 0 ? 'S' : 'N') + '): getting up it'); return true } }
  return false
}
function rzhSoftDig(server, lv, h, job) {   // the nearest soft block within 4 (not under her feet) that her hands can take quickly
  var bx = Math.floor(h.getX()), by = Math.floor(h.getY() + 0.01), bz = Math.floor(h.getZ()), best = null, bd = 1e9
  for (let dx = -4; dx <= 4; dx++) for (let dz = -4; dz <= 4; dz++) for (let dy = -1; dy <= 2; dy++) {
    if (dx == 0 && dz == 0 && dy <= 0) continue
    var x = bx + dx, y = by + dy, z = bz + dz, id = rzhBid(lv.getBlockState(new $HBlockPos(x, y, z)).getBlock())
    if (!/^tfc:(dirt|grass|rock\/gravel|sand|clay|rooted_dirt|mud)\/|^minecraft:(dirt|grass_block|gravel|sand)$/.test(id)) continue
    var d = dx * dx + dz * dz + dy * dy; if (d < bd) { bd = d; best = [x, y, z] } }
  if (!best) return false
  var dg = rzhStartDig(server, lv, h, best[0], best[1], best[2]); if (dg.error) return false
  h.getLookControl().setLookAt(best[0] + 0.5, best[1] + 0.5, best[2] + 0.5); job.dig = dg; job.state = 'clearing'; job.stair.mode = null   // after it, pillar if the pack now holds blocks
  return true
}
function rzhPillarItem(h) { for (let i = 0; i < h.pack.getContainerSize(); i++) { var st = h.pack.getItem(i); if (!st.isEmpty() && RZH_PILLAR.test(rzhId(st)) && st.getItem().getBlock) return i } return -1 }
function rzhStairTick(server, lv, h, job) {
  var S = job.stair, bx = Math.floor(h.getX()), by = Math.floor(h.getY() + 0.01), bz = Math.floor(h.getZ())
  job.bestAt = server.tickCount; job.leg = null; job.still = 0; S.t++
  if (S.n >= 96 || S.t > 12000 || (rzhWallAhead(lv, h, S.dx, S.dz) <= 1 && lv.canSeeSky(new $HBlockPos(bx, by + 1, bz)))) {
    rzpLogSwim(h, 'up top after ' + S.n + ' ' + (S.mode || 'steps') + ' at ' + [bx, by, bz]); job.stair = null; job.fails = 0; return false }
  h.getNavigation().stop()
  var pi = rzhPillarItem(h)
  if (S.mode != 'stair' && pi >= 0 && !rzhSolidAt(lv, bx, by + 2, bz)) {   // pillar: jump, and at the top of the jump put a block where her feet were
    S.mode = 'pillar'
    if (S.py == null) { if (!h.onGround()) return true
      // 2026-12-11: at the edge of a ledge with an overhang beside her, her head struck it on every jump: she jumped on the spot for
      // six minutes. Her whole body needs room to rise: she steps to the middle of her block first, and where there is still no
      // room, or the jump will not take, this is no place to pillar.
      var hw = h.getBbWidth() / 2, room = true; [-hw, hw].forEach(ox => [-hw, hw].forEach(oz => { if (rzhSolidAt(lv, Math.floor(h.getX() + ox), by + 2, Math.floor(h.getZ() + oz))) room = false }))
      if (!room) { if ((S.offC = (S.offC || 0) + 1) > 40 || !rzhSolidAt(lv, bx, by - 1, bz)) { rzpLogSwim(h, 'no room over me to pillar up here, at ' + [bx, by, bz]); job.stair = null; job.unp = 1; return false }
        h.getMoveControl().setWantedPosition(bx + 0.5, by, bz + 0.5, 1.0); return true }
      S.py = by; h.setDeltaMovement(new $HVec3(0, 0.42, 0)); h.hurtMarked = true; return true }
    if (h.getY() >= S.py + 1.05 || (h.getDeltaMovement().y() < 0 && h.getY() > S.py + 0.9)) {
      var st = h.pack.getItem(pi), q = new $HBlockPos(bx, S.py, bz)
      if (!rzhSolidAt(lv, bx, S.py, bz)) { lv.setBlock(q, st.getItem().getBlock().defaultBlockState(), 3); st.shrink(1) }
      h.setPos(bx + 0.5, S.py + 1, bz + 0.5); h.setDeltaMovement(new $HVec3(0, 0, 0)); S.py = null; S.n++; S.miss = 0
    } else if (h.onGround() && S.t % 20 == 0) { S.py = null   // the jump did not take: start again, four times at most
      if ((S.miss = (S.miss || 0) + 1) >= 4) { rzpLogSwim(h, 'the jump to pillar up will not take here, at ' + [bx, by, bz]); job.stair = null; job.unp = 1; return false } }
    return true
  }
  S.mode = 'stair'   // a stair cut into the wall toward the target
  var nx = bx + S.dx, nz = bz + S.dz
  var cut = [[bx, by + 2, bz], [nx, by + 2, nz], [nx, by + 1, nz]]
  for (let i = 0; i < cut.length; i++) if (rzhSolidAt(lv, cut[i][0], cut[i][1], cut[i][2])) {
    // 2026-12-11: handed a pickaxe in a cave, she cut this stair up through 12 blocks of bare rock with no supports, and it came down on her
    var dg = /^tfc:(rock\/(raw|hardened)|ore)\//.test(rzpBlockId(lv, cut[i][0], cut[i][1], cut[i][2])) ? { error: 'living rock is not cut on a walk: without supports it comes down' } : rzhWayDig(server, lv, h, cut[i][0], cut[i][1], cut[i][2])
    if (dg.error) {   // rock too hard for her hands: dig soft ground near her (dirt, gravel, sand) into her pack and pillar with it instead
      if ((S.soft || 0) < 12 && rzhSoftDig(server, lv, h, job)) { S.soft = (S.soft || 0) + 1; if (S.soft == 1) rzpLogSwim(h, 'rock too hard to cut a stair (' + dg.error + '): digging dirt to pillar with'); return true }
      rzpLogSwim(h, 'cannot cut the stair: ' + dg.error + ', and no soft ground near'); job.stair = null; job.unp = 1; return false }
    h.getLookControl().setLookAt(cut[i][0] + 0.5, cut[i][1] + 0.5, cut[i][2] + 0.5); job.dig = dg; job.state = 'clearing'; return true }
  if (!rzhSolidAt(lv, nx, by, nz)) {   // no floor for the step: a gap in the wall; put a block there if she has one, else walk on
    if (pi >= 0) { var st2 = h.pack.getItem(pi); lv.setBlock(new $HBlockPos(nx, by, nz), st2.getItem().getBlock().defaultBlockState(), 3); st2.shrink(1); return true }
    job.stair = null; return false }
  h.setPos(nx + 0.5, by + 1, nz + 0.5); h.setDeltaMovement(new $HVec3(0, 0, 0)); S.n++   // step up
  return true
}
// 2026-12-11: a river 16 wide lay between her and her mine. Every stretch she tried along the bank could be walked, so she walked up
// and down the bank for six minutes and never took to the water she had swum half an hour before. And each time she passed under a
// tree the 'under a roof' rule sent her looking for a shaft and started the no-headway clock again. Leaves are not a roof; and with
// no headway for 15 s and water across her way with land beyond it, she walks in and swims.
// 2026-12-11: in a notch under an overhanging bank, one step from open water, the roof over her own head kept her from planning a
// way out at all. Open sky over a place she can step to is enough.
function rzhSkyNear(lv, h) {
  if (!rzhRoofed(lv, h)) return true
  var bx = Math.floor(h.getX()), by = Math.floor(h.getY() + 0.01), bz = Math.floor(h.getZ())
  for (let i = 0; i < 8; i++) { var nx = bx + RZH_D8[i][0], nz = bz + RZH_D8[i][1]
    if (lv.getHeight($HHeightmap.MOTION_BLOCKING_NO_LEAVES, nx, nz) <= by + 1 && !rzhSolidAt(lv, nx, by + 1, nz)) return true }
  return false
}
var RZH_D8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]
// 2026-12-11: a pillar that got her nowhere left her perched five blocks up with no way down she would take. She takes it down
// again under her own feet, block by block (and has the blocks back).
function rzhUnpTick(server, lv, h, job) {
  if (!h.onGround()) return true
  var bx = Math.floor(h.getX()), by = Math.floor(h.getY() + 0.01), bz = Math.floor(h.getZ())
  var open = 0; [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(d => { if (!rzhSolidAt(lv, bx + d[0], by - 1, bz + d[1])) open++ })
  if (open < 3 || !RZH_PILLAR.test(rzpBlockId(lv, bx, by - 1, bz)) || (job.unp = job.unp + 1) > 40) { job.unp = null; return false }
  var dg = rzhStartDig(server, lv, h, bx, by - 1, bz); if (dg.error) { job.unp = null; return false }
  if (job.unp == 2) rzpLogSwim(h, 'that pillar got me nowhere: taking it down again from ' + [bx, by, bz])
  job.dig = dg; job.state = 'clearing'; return true
}
function rzhRoofed(lv, h) {
  var bx = Math.floor(h.getX()), bz = Math.floor(h.getZ()), top = lv.getHeight($HHeightmap.MOTION_BLOCKING_NO_LEAVES, bx, bz)
  if (top <= h.getY() + 2.5) return false
  return !RZH_TREE.test(String($HReg.BLOCKS.getKey(lv.getBlockState(new $HBlockPos(bx, top - 1, bz)).getBlock())))
}
function rzhFord(lv, h, job) {
  var x = h.getX(), z = h.getZ(), dx = job.tx + 0.5 - x, dz = job.tz + 0.5 - z, L = Math.sqrt(dx * dx + dz * dz); if (L < 8) return false
  var ux = dx / L, uz = dz / L, w0 = null, land = false, wTop = null
  var hgt = (cx, cz) => lv.getHeight($HHeightmap.MOTION_BLOCKING_NO_LEAVES, cx, cz)
  var isWet = (cx, cy, cz) => /water/.test(String($HReg.BLOCKS.getKey(lv.getBlockState(new $HBlockPos(cx, cy, cz)).getBlock())))
  for (let d = 1; d <= 64 && d < L; d++) {
    var wx = Math.floor(x + ux * d), wz = Math.floor(z + uz * d); if (!rzpLoaded(lv, wx >> 4, wz >> 4)) break
    var gy = hgt(wx, wz)
    var wet = isWet(wx, gy - 1, wz)
    if (!w0) { if (wet) { if (d > 16) return false; w0 = { x: wx, y: gy - 1, z: wz } } }
    else if (!wet) {
      // 2026-12-13, run thirty: the water across her way lay in a gorge, its far side sheer rock 8 to 10 high; she stepped off the
      // bank, swam over, could not climb out anywhere and the order ended. A player looks first: she swims over only where she
      // can climb out on the far side, ground no more than a block above the water where she lands or a step to either side.
      var low = gy <= wTop + 1
      for (let ox = -2; ox <= 2 && !low; ox++) for (let oz = -2; oz <= 2 && !low; oz++) { var g2 = hgt(wx + ox, wz + oz); if (!isWet(wx + ox, g2 - 1, wz + oz) && g2 <= wTop + 1) low = true }
      if (!low) return false
      land = true; break
    }
    if (wet) wTop = gy
  }
  if (!w0 || !land) return false
  job.ford = { x: w0.x, y: w0.y, z: w0.z, t: 0 }
  rzpLogSwim(h, 'water across my way with land beyond it: walking in at ' + w0.x + ',' + w0.z + ' to swim over')
  return true
}
// 2026-12-12, unattended run sixteen: the river she had to cross ran under a sheer bank, 18 blocks straight down into the water. The
// game's own walking finds no way down a drop like that, so she stood at the edge for 20 s, three times over, and then walked 140
// blocks round. A player steps off: a fall that ends in water does no harm. When she gets no nearer for 3 s, and the straight line
// to the water never rises, never drops more than 3 onto ground, and ends in water (2 deep when the drop is a long one), she walks
// straight off the bank.
function rzhFordDrop(lv, h, f) {
  var x = h.getX(), z = h.getZ(), dx = f.x + 0.5 - x, dz = f.z + 0.5 - z, L = Math.sqrt(dx * dx + dz * dz); if (L < 0.5 || L > 20) return false
  var prev = Math.floor(h.getY() + 0.01), lx = Math.floor(x), lz = Math.floor(z)
  for (let d = 0.5; d <= L + 1; d += 0.5) {
    var wx = Math.floor(x + dx / L * d), wz = Math.floor(z + dz / L * d); if (wx == lx && wz == lz) continue
    lx = wx; lz = wz
    if (!rzpLoaded(lv, wx >> 4, wz >> 4)) return false
    var gy = lv.getHeight($HHeightmap.MOTION_BLOCKING_NO_LEAVES, wx, wz)
    if (/water/.test(rzpBlockId(lv, wx, gy - 1, wz))) return prev - gy <= 3 || /water/.test(rzpBlockId(lv, wx, gy - 2, wz))
    if (gy > prev || prev - gy > 3) return false
    if (rzhSolidAt(lv, wx, gy, wz) || rzhSolidAt(lv, wx, gy + 1, wz)) return false   // a trunk or a wall in the line
    prev = gy
  }
  return false
}
// Water she can step off into from where she stands, as a player looks over the edge: the nearest within 8 whose surface is at least
// two below her feet, with her own height clear on the first step toward it and the line there passing rzhFordDrop's test.
function rzhWaterDropNear(lv, h) {
  var bx = Math.floor(h.getX()), by = Math.floor(h.getY() + 0.01), bz = Math.floor(h.getZ())
  for (let r = 1; r <= 8; r++) for (let ox = -r; ox <= r; ox++) for (let oz = -r; oz <= r; oz++) {
    if (Math.max(Math.abs(ox), Math.abs(oz)) != r) continue
    var wx = bx + ox, wz = bz + oz; if (!rzpLoaded(lv, wx >> 4, wz >> 4)) continue
    var gy = lv.getHeight($HHeightmap.MOTION_BLOCKING_NO_LEAVES, wx, wz)
    if (gy - 1 > by - 2 || !/water/.test(rzpBlockId(lv, wx, gy - 1, wz))) continue
    var L = Math.sqrt(ox * ox + oz * oz), sx = bx + Math.round(ox / L), sz = bz + Math.round(oz / L)
    if ((sx != bx || sz != bz) && (rzhSolidAt(lv, sx, by, sz) || rzhSolidAt(lv, sx, by + 1, sz))) continue
    if (rzhFordDrop(lv, h, { x: wx, z: wz })) return { x: wx, y: gy - 1, z: wz }
  }
  return null
}
// A step off the ledge onto lower ground, as a player takes a fall that costs a little health: one of the eight blocks round her, open at
// her height and with nothing over it, whose ground is at least two below her feet, not fire or lava, and a fall that takes no more
// than a third of the health she has now (a fall of d blocks takes d - 3). The shortest such fall.
function rzhLedgeDropNear(lv, h) {
  var bx = Math.floor(h.getX()), by = Math.floor(h.getY() + 0.01), bz = Math.floor(h.getZ()), best = null, hp = h.getHealth()
  for (let ox = -1; ox <= 1; ox++) for (let oz = -1; oz <= 1; oz++) {
    if (!ox && !oz) continue
    var wx = bx + ox, wz = bz + oz; if (!rzpLoaded(lv, wx >> 4, wz >> 4)) continue
    if (rzhSolidAt(lv, wx, by, wz) || rzhSolidAt(lv, wx, by + 1, wz)) continue
    if (ox && oz && (rzhSolidAt(lv, bx + ox, by, bz) && rzhSolidAt(lv, bx, by, bz + oz))) continue   // a corner she cannot pass
    var gy = lv.getHeight($HHeightmap.MOTION_BLOCKING_NO_LEAVES, wx, wz), fall = by - gy
    if (gy > by || fall < 2) continue   // something over it at her height, or no drop
    var top = rzpBlockId(lv, wx, gy - 1, wz); if (/lava|fire|magma|cactus|berry_bush/.test(top)) continue
    if (fall - 3 > hp / 3) continue
    if (!best || fall < best.fall) best = { x: wx, y: gy, z: wz, fall: fall, land: true }
  }
  return best
}
function rzhFordTick(lv, h, job) {   // on the way into the water; true while busy
  var f = job.ford; f.t++
  if (f.land && h.onGround() && h.getY() < f.fromY - 1.5) { job.ford = null; rzpLogSwim(h, 'down off the ledge at ' + [Math.floor(h.getX()), Math.floor(h.getY()), Math.floor(h.getZ())] + ', health ' + Math.round(h.getHealth())); return false }
  if (f.t > 400) { job.ford = null; rzpLogSwim(h, 'could not get down to the water'); return false }
  var fx = f.x + 0.5 - h.getX(), fz = f.z + 0.5 - h.getZ(), fl = Math.max(0.01, Math.sqrt(fx * fx + fz * fz))
  if (f.best == null || fl < f.best - 0.3) { f.best = fl; f.bestT = f.t }
  if (!f.off && fl > 3 && f.t - f.bestT > 60) {
    if (rzhFordDrop(lv, h, f)) { f.off = 1; rzpLogSwim(h, 'the bank is a drop into the water with nothing in the way: stepping off it') }
    else f.bestT = f.t   // looked and it will not do: look again in 3 s (she may have moved)
  }
  if (fl > 3 && !f.off) { if (f.t % 20 == 1) h.getNavigation().moveTo(f.x + 0.5, f.y + 1, f.z + 0.5, 1.0) }
  else { h.getNavigation().stop(); h.setDeltaMovement(new $HVec3(fx / fl * (f.off ? 0.2 : 0.15), h.getDeltaMovement().y(), fz / fl * (f.off ? 0.2 : 0.15))); h.hurtMarked = true }
  return true
}
function rzhSwimTick(server, lv, h, job, tx, tz) {   // every tick while she is in water on a journey
  h.getNavigation().stop()
  if (!job.swimFrom || !job.swimRef) job.swimRef = { x: h.getX(), z: h.getZ() }
  // 2026-12-12: and however the banks are picked, five minutes in the water on one walk without getting out is the end of that walk
  if (job.swimFrom && server.tickCount - job.swimFrom > 6000) { h.getNavigation().stop(); job.state = 'stuck'; rzpLogSwim(h, 'five minutes in the water and no bank reached'); rzhJobEnd(server, lv, h, job, 'stuck: cannot get out of the water'); return }
  if (!job.shore || server.tickCount - (job.shoreAt || 0) > 40) { job.shore = rzhShore(lv, h, tx, tz, job.badShores, job.swimRef) || { x: Math.floor(tx), y: Math.floor(h.getY()), z: Math.floor(tz) }; job.shoreAt = server.tickCount }
  var s = job.shore, dx = s.x + 0.5 - h.getX(), dz = s.z + 0.5 - h.getZ(), L = Math.max(0.01, Math.sqrt(dx * dx + dz * dz)), v = h.getDeltaMovement()
  var vy = h.isUnderWater() ? 0.07 : Math.max(v.y(), 0.0)   // keep her head out, as a player holds jump
  if (h.horizontalCollision && L < 3) vy = 0.42   // at the edge: climb out
  // 2026-12-10 hourly check 2: at a bank two or more blocks above the sea she jumped, fell back and swam along it for minutes. After 60 s
  // in the water with the bank in arm's reach and at most 4 up, she hauls herself up onto it, as a player would with the wall jump
  var sw = rzhSwimLong[String(h.uuid)]; if (!sw || server.tickCount - sw.last > 3000 || server.tickCount < sw.last) sw = rzhSwimLong[String(h.uuid)] = { from: server.tickCount, last: 0 }; sw.last = server.tickCount   // across journeys: each one gives up in ~50 s
  if (server.tickCount - sw.from > 1200 && L < 3.6 && s.y - h.getY() <= 4.5 && !lv.getBlockState(new $HBlockPos(s.x, s.y, s.z)).getFluidState().isEmpty() == false) {
    h.setPos(s.x + 0.5, s.y, s.z + 0.5); h.setDeltaMovement(new $HVec3(0, 0, 0)); rzpLogSwim(h, 'hauled out onto the bank at ' + s.x + ',' + s.y + ',' + s.z); sw.from = server.tickCount; job.shore = null; return }
  // 2026-12-11: under a bank that overhangs the water she bobbed for 15 minutes 'swimming for the shore' three blocks off and never got
  // nearer, and it all counted as headway. Only getting nearer counts; a bank she cannot reach in 8 s is a bad bank: she tries another.
  var skey = s.x + ',' + s.z
  if (job.shoreKey != skey) { job.shoreKey = skey; job.shoreBest = L; job.shoreBestAt = server.tickCount }
  if (L < job.shoreBest - 0.4) { job.shoreBest = L; job.shoreBestAt = server.tickCount; if ((job.swims || 0) <= 3) job.bestAt = server.tickCount }
  // 2026-12-11: at a bank one block above the water (a lip a player hops up from the water with the jump key) she could not get out,
  // and the 8 s rule below wrote off seven banks in a row and ended the walk before the 60 s haul-out above ever came. A low
  // lip in arm's reach is climbed after two seconds at it, and a higher bank in reach is not written off: the haul-out is waited for.
  var up = s.y - h.getY(), inReach = L < 3.6 && up <= 4.5
  if (inReach && up <= 1.8 && server.tickCount - job.shoreBestAt > 40 && lv.getBlockState(new $HBlockPos(s.x, s.y, s.z)).getFluidState().isEmpty() && !rzhSolidAt(lv, s.x, s.y, s.z) && !rzhSolidAt(lv, s.x, s.y + 1, s.z)) {
    h.setPos(s.x + 0.5, s.y, s.z + 0.5); h.setDeltaMovement(new $HVec3(0, 0, 0)); rzpLogSwim(h, 'climbed out over the lip of the bank at ' + s.x + ',' + s.y + ',' + s.z); job.shore = null; job.bestAt = server.tickCount
    // 2026-12-11: sent to a spot out in a lake, she climbed out on the bank she had left, walked back in and climbed out again, 77 times in
    // two minutes, and each climb counted as headway. The same bank a third time means the water is the end of this walk.
    job.bankN = job.bankN || {}; var bk = s.x + ',' + s.z; job.bankN[bk] = (job.bankN[bk] || 0) + 1
    if (job.bankN[bk] >= 3) { h.getNavigation().stop(); job.state = 'stuck'; rzhJobEnd(server, lv, h, job, 'stuck: water lies between me and there, and the only bank I can climb is the one I came from') }
    return }
  if (server.tickCount - job.shoreBestAt > 160 && !inReach) {
    job.badShores = job.badShores || []; job.badShores.push({ x: s.x, z: s.z }); job.shore = null; job.shoreKey = null
    rzpLogSwim(h, 'cannot get out at ' + s.x + ',' + s.z + ': trying another bank')
    if (job.badShores.length > 6) { h.getNavigation().stop(); job.state = 'stuck'; rzhJobEnd(server, lv, h, job, 'stuck: cannot get out of the water'); return }
    return
  }
  h.setDeltaMovement(new $HVec3(dx / L * 0.13, vy, dz / L * 0.13)); h.hurtMarked = true
  h.getLookControl().setLookAt(s.x + 0.5, s.y + 0.5, s.z + 0.5)
  job.leg = null; job.still = 0
  if (!job.swimFrom) { job.swimFrom = server.tickCount; rzpLogSwim(h, 'swimming for the shore at ' + s.x + ',' + s.z)
    // 2026-12-11: at a notch in a steep lake bank she slipped into the water, swam back to the same bank and slipped in again for
    // minutes, and every swim counted as headway. Swims that bring her no nearer to where she is going stop counting after the third.
    if (job.best != null && job.best < (job.swimBest == null ? 1e9 : job.swimBest) - 2) { job.swims = 0; job.swimBest = job.best }
    job.swims = (job.swims || 0) + 1 }
}
// 2026-12-10 hourly check: Hikari wall-jumped up into a spruce/maple canopy at y108 (Dynamic Trees branches and leaves) and every leg from
// there failed: the pathfinder walks neither branches nor leaves. Standing on a tree, she climbs down: the nearest real ground (not tree)
// within 4 blocks and at most 16 below, with room to stand, and she drops there.
var RZH_TREE = /leaves|branch|trunk_shell|dynamictrees:(?!.*root)|dttfc:(?!.*root)/   // roots and rooty soil are the ground at a trunk's foot, not the tree
function rzhTreeDown(lv, h) {
  var bx = Math.floor(h.getX()), by = Math.floor(h.getY() + 0.01), bz = Math.floor(h.getZ())
  var on = String($HReg.BLOCKS.getKey(lv.getBlockState(new $HBlockPos(bx, by - 1, bz)).getBlock())), at = String($HReg.BLOCKS.getKey(lv.getBlockState(new $HBlockPos(bx, by, bz)).getBlock()))
  if (!RZH_TREE.test(on) && !RZH_TREE.test(at)) return false
  var best = null, bd = 1e9
  for (let ox = -4; ox <= 4; ox++) for (let oz = -4; oz <= 4; oz++) {
    for (let y = by; y >= by - 24; y--) {
      var gid = String($HReg.BLOCKS.getKey(lv.getBlockState(new $HBlockPos(bx + ox, y - 1, bz + oz)).getBlock()))
      if (!rzhSolidAt(lv, bx + ox, y - 1, bz + oz)) continue
      if (RZH_TREE.test(gid)) continue   // through the canopy to the ground under it
      if (!rzhSolidAt(lv, bx + ox, y, bz + oz) && !rzhSolidAt(lv, bx + ox, y + 1, bz + oz) && !/water|lava/.test(String($HReg.BLOCKS.getKey(lv.getBlockState(new $HBlockPos(bx + ox, y, bz + oz)).getBlock())))) {
        var d = ox * ox + oz * oz + (by - y) * 0.5; if (d < bd) { bd = d; best = [bx + ox, y, bz + oz] } }
      break
    }
  }
  if (!best) return false
  h.getNavigation().stop(); h.setPos(best[0] + 0.5, best[1], best[2] + 0.5); h.setDeltaMovement(new $HVec3(0, 0, 0))
  rzpLogSwim(h, 'up a tree (on ' + on.replace(/^[a-z_]+:/, '') + ' at y' + by + '): climbed down to ' + best.join(','))
  return true
}
function rzpLogSwim(h, s) { console.info('[rzway] ' + h.getName().getString() + ': ' + s); try { var pl = rzpPlans[String(h.uuid)]; if (pl && pl.log) pl.log.push('   ~ ' + s) } catch (e) { } }

// ---- hatches and shafts (Milk 2026-12-10: Hikari's store is the chest of a sunken ruin whose way in is a trapdoor in the roof over a
// ladder; "she could get into it if she wanted and get back out with the wall jump"). The pathfinder plans neither ladders nor
// trapdoors, so: arrived over a spot that is well below her, she looks within 10 for a open shaft down to that level (air, ladders,
// trapdoors), walks to its top, opens the trapdoors and drops in. Under a roof with no headway, she looks for a shaft up to open sky
// and climbs it (ladder, or wall-jumping up a 1-wide shaft), then steps out toward where she is going.
var RZH_SHAFT_OK = /trapdoor|ladder|scaffold|vine|rope|snow\[layers=1\]|carpet/
function rzhPassable(lv, x, y, z) { var q = new $HBlockPos(x, y, z), st = lv.getBlockState(q); if (st.getCollisionShape(lv, q).isEmpty()) return st.getFluidState().isEmpty() || /water/.test(String(st.getFluidState().getType())); return RZH_SHAFT_OK.test(rzhBid(st.getBlock())) }
function rzhOpenTraps(lv, x, y0, y1, z) {
  for (let y = y0; y <= y1; y++) { var q = new $HBlockPos(x, y, z), st = lv.getBlockState(q)
    if (/trapdoor/.test(rzhBid(st.getBlock()))) { try { var P = Java.loadClass('net.minecraft.world.level.block.state.properties.BlockStateProperties'); if (String(st.getValue(P.OPEN)) != 'true') lv.setBlock(q, st.cycle(P.OPEN), 3) } catch (e) { console.info('[rzhatch] could not open ' + [x, y, z] + ': ' + e) } } }
}
function rzhShaftDown(lv, h, tx, ty, tz) {   // a column within 10 of the target: passable from her level down to ty, floor under ty
  var top = Math.floor(h.getY() + 0.01), best = null
  for (let dx = -10; dx <= 10; dx++) for (let dz = -10; dz <= 10; dz++) {
    var x = Math.floor(tx) + dx, z = Math.floor(tz) + dz, d = dx * dx + dz * dz; if (best && d >= best.d) continue
    var gy = lv.getHeight($HHeightmap.MOTION_BLOCKING_NO_LEAVES, x, z); if (Math.abs(gy - top) > 3) continue   // its top is on her level (a hole or hatch in the ground she walks on)
    var ok = true; for (let y = ty; y <= top + 1; y++) if (!rzhPassable(lv, x, y, z)) { ok = false; break }
    if (!ok || rzhPassable(lv, x, ty - 1, z) || !rzhPassable(lv, x, ty + 1, z)) continue
    best = { x: x, z: z, top: top, bot: ty, d: d }
  }
  return best
}
function rzhShaftUp(lv, h) {   // the nearest column within 8 (walkable to on her floor) passable from her feet up to open sky
  var y0 = Math.floor(h.getY() + 0.01), bx = Math.floor(h.getX()), bz = Math.floor(h.getZ()), best = null
  for (let dx = -8; dx <= 8; dx++) for (let dz = -8; dz <= 8; dz++) {
    var x = bx + dx, z = bz + dz, d = dx * dx + dz * dz; if (best && d >= best.d) continue
    var lco = rzhClimbOuts[String(h.uuid) + '@' + x + ',' + z]; if (lco && lco.n >= 2 && lv.getServer().getTickCount() - lco.at < 6000) continue
    if (rzhPassable(lv, x, y0 - 1, z)) continue   // she must be able to stand at its foot
    var y = y0, ok = true, lad = false
    for (; y < y0 + 12; y++) { if (!rzhPassable(lv, x, y, z)) { ok = false; break } if (!lad && RZH_SHAFT_OK.test(rzhBid(lv.getBlockState(new $HBlockPos(x, y, z)).getBlock()))) lad = true; if (y >= Math.max(lv.getHeight($HHeightmap.WORLD_SURFACE, x, z), lv.getHeight($HHeightmap.MOTION_BLOCKING, x, z))) break }   // not canSeeSky: that is sky LIGHT, which pours down an open hatch to the bottom
    if (!ok || y == y0 || y >= y0 + 12) continue
    if (!lad) { var pth = h.getNavigation().createPath(x + 0.5, y0, z + 0.5, 0); if (!pth || !pth.canReach()) continue }   // 2026-12-10: picked an open column outside the ruin's wall; a ladder or hatch is taken as the way, anything else must be walkable to
    d -= lad ? 1000 : 0; if (best && d >= best.d) continue
    best = { x: x, z: z, top: y, d: d }
  }
  return best
}
function rzhShaftTick(server, lv, h, job) {   // every tick on the way down or up a shaft; true while busy
  var s = job.shaft; s.t++
  if (s.t > 240) { job.shaft = null; job.leg = null; job.shaftFail = (job.shaftFail || 0) + 1; return false }
  var cx = s.x + 0.5, cz = s.z + 0.5, hd = Math.abs(h.getX() - cx) + Math.abs(h.getZ() - cz)
  if (s.phase == 'walk') {
    if (hd < 0.7) { s.phase = 'go'; h.getNavigation().stop(); rzhOpenTraps(lv, s.x, Math.min(s.bot || s.top, Math.floor(h.getY())) - 1, Math.max(s.top, Math.floor(h.getY())) + 1, s.z) }
    else if (s.t % 20 == 1) { var p0 = h.getNavigation().createPath(cx, Math.floor(h.getY()), cz, 0); if (p0) h.getNavigation().moveTo(p0, 1.0); else h.getMoveControl().setWantedPosition(cx, h.getY(), cz, 1.0) }
    return true
  }
  h.getLookControl().setLookAt(cx, h.getEyeY(), cz)
  if (s.dir == 'down') {
    // 2026-12-10: pushed sideways toward the centre she touched the ladder's wall, and a mob touching a ladder while moving climbs it: she went
    // down two blocks and straight back up. Down a shaft she is held at its centre and only falls
    h.getNavigation().stop(); h.setDeltaMovement(new $HVec3(0, 0, 0)); h.hurtMarked = true
    if (h.getY() > s.bot + 0.05) { h.setPos(cx, Math.max(s.bot, h.getY() - 0.2), cz); return true }   // down the ladder rung by rung, as a player holding shift
    job.shaft = null; job.leg = null; job.still = 0; job.bestAt = server.tickCount; rzpLogSwim(h, 'went down the shaft at ' + s.x + ',' + s.z); return false
    if (h.onGround() && h.getY() <= s.bot + 0.6) { job.shaft = null; job.leg = null; job.still = 0; job.bestAt = server.tickCount; rzpLogSwim(h, 'went down the shaft at ' + s.x + ',' + s.z); return false }
    return true
  }
  if (h.getY() < s.top + 0.05) { h.setDeltaMovement(new $HVec3((cx - h.getX()) * 0.3, 0.22, (cz - h.getZ()) * 0.3)); h.hurtMarked = true; return true }   // up the ladder, or kicking off the shaft walls (wall jump)
  var dx = job.tx + 0.5 - h.getX(), dz = job.tz + 0.5 - h.getZ(), L = Math.max(0.01, Math.sqrt(dx * dx + dz * dz))
  h.setDeltaMovement(new $HVec3(dx / L * 0.25, 0.1, dz / L * 0.25)); h.hurtMarked = true   // out of the top, a step toward the goal
  if (s.t - (s.outAt || (s.outAt = s.t)) > 10) { job.shaft = null; job.leg = null; job.still = 0; job.bestAt = server.tickCount; rzpLogSwim(h, 'climbed out of the shaft at ' + s.x + ',' + s.z); var ck = String(h.uuid) + '@' + s.x + ',' + s.z, co = rzhClimbOuts[ck]; if (!co || server.tickCount - co.at > 6000 || server.tickCount < co.at) co = rzhClimbOuts[ck] = { n: 0, at: server.tickCount }; co.n++; if (co.n >= 2) { job.shaftFail = 9; (job.badShaft = job.badShaft || {})[s.x + ',' + s.z] = 1; rzpLogSwim(h, 'that shaft keeps dropping her back: trying another way') } return false }   // 2026-12-10: under a hickory canopy she climbed 'out' and fell back in 20+ times
  return true
}

function rzhTryClimb(lv, h, job, tx, tz) {
  if ((job.climbFail || 0) >= 4) return false
  var lg = rzhLedgeAhead(lv, h, tx, tz); if (!lg) return false
  h.getNavigation().stop()
  job.climb = { x: lg.x, y: lg.y, z: lg.z, sx: lg.sx, sz: lg.sz, t: 0, jumps: 0, lastJump: -10 }
  return true
}

// 2026-12-11: river gravel lies on the bed, up to ten blocks under the surface, and a journey only ever swims her to the shore. A dive:
// swim out over the block, go straight down until it is in arm's reach, do one thing there (job.then, an action), and come up for air.
function rzhDiveTick(server, lv, h, job) {
  rzhKeepLoaded(lv, h, true)
  job.t = (job.t || 0) + 1
  var cx = job.x + 0.5, cz = job.z + 0.5, dx = cx - h.getX(), dz = cz - h.getZ(), L = Math.max(0.01, Math.sqrt(dx * dx + dz * dz))
  var end = what => { h.getNavigation().stop(); job.state = 'done'; rzhJobEnd(server, lv, h, job, what) }
  if (job.t > 1500) return end('stuck: could not dive to ' + job.x + ',' + job.y + ',' + job.z + ' (' + job.phase + ')')
  if (job.phase == 'out') {   // to the water over it: on foot to the bank, then swimming on the surface
    if (L < 0.8) { job.phase = 'down'; job.downAt = job.t; h.getNavigation().stop(); return }
    if (!h.isInWater()) {
      if (job.t % 20 == 1) { if (!h.getNavigation().moveTo(cx, h.getY(), cz, 1.0) || L < 6) h.getMoveControl().setWantedPosition(cx, h.getY(), cz, 1.0) }
      else if (h.getNavigation().isDone()) h.getMoveControl().setWantedPosition(cx, h.getY(), cz, 1.0)
      return
    }
    h.getNavigation().stop()
    var v = h.getDeltaMovement()
    h.setDeltaMovement(new $HVec3(dx / L * 0.13, h.isUnderWater() ? 0.07 : Math.max(v.y(), 0.0), dz / L * 0.13)); h.hurtMarked = true
    h.getLookControl().setLookAt(cx, h.getY(), cz)
    return
  }
  if (job.phase == 'down') {
    var ey = h.getEyeY(), dy = job.y + 0.5 - ey, d3 = Math.sqrt(dx * dx + dz * dz + dy * dy)
    if (d3 <= RZH_REACH - 0.8) {
      try { var r = rzhAct(server, Object.assign({}, job.then || {}, { h: String(h.uuid), direct: true })); job.res = r && r.error ? 'error: ' + r.error : 'ok' } catch (e) { job.res = 'error: ' + e }
      job.phase = 'up'; return
    }
    if (h.getAirSupply() < 120) { job.res = 'error: out of breath before I reached it'; job.phase = 'up'; return }
    if (job.t - job.downAt > 400) { job.res = 'error: something is in the way down to it'; job.phase = 'up'; return }
    h.setDeltaMovement(new $HVec3(L > 0.3 ? dx / L * 0.06 : 0, -0.16, L > 0.3 ? dz / L * 0.06 : 0)); h.hurtMarked = true
    h.getLookControl().setLookAt(cx, job.y + 0.5, cz)
    return
  }
  if (h.isUnderWater()) { h.setDeltaMovement(new $HVec3(0, 0.18, 0)); h.hurtMarked = true; return }   // up
  return end(job.res == 'ok' ? 'dived to it' : 'stuck: ' + String(job.res).replace(/^error: /, ''))
}
function rzhJobTick(server, e, job) {
  var t0 = Date.now(); try { return rzhJobTick0(server, e, job) } finally { var d = Date.now() - t0; if (d > 30) console.info('[rzlag] job ' + d + 'ms ' + e.getName().getString() + ' ' + job.kind + ' ' + job.state) }
}
function rzhJobTick0(server, h, job) {
  var lv = h.level, id = String(h.uuid)
  if (job.kind == 'dive') { rzhDiveTick(server, lv, h, job); return }
  if (job.kind == 'step') {   // a step or two straight onto the middle of a cell beside her
    var sdx = Math.sqrt(Math.pow(h.getX() - job.x, 2) + Math.pow(h.getZ() - job.z, 2))
    if (sdx < 0.12 || server.tickCount - job.started > 60) { job.state = 'done'; rzhJobEnd(server, lv, h, job, sdx < 0.35 ? 'arrived' : 'stuck: could not step onto ' + [Math.floor(job.x), job.y, Math.floor(job.z)].join(',')); return }
    h.getNavigation().stop(); h.getMoveControl().setWantedPosition(job.x, job.y, job.z, 0.6); return
  }
  if (job.kind == 'dig' && job.state == 'approach') {
    if (server.tickCount % 5 != 0) return
    rzhKeepLoaded(lv, h, true)
    var at = job.target
    var rd = Math.sqrt(Math.pow(h.getX() - at.x - 0.5, 2) + Math.pow(h.getY() + 1.5 - at.y - 0.5, 2) + Math.pow(h.getZ() - at.z - 0.5, 2))
    if (rd <= RZH_REACH - 0.3) {
      h.getNavigation().stop()
      var djA = rzhStartDig(server, lv, h, at.x, at.y, at.z)
      if (djA.error) { job.state = 'done'; rzhJobEnd(server, lv, h, job, 'error: ' + djA.error); return }
      job.dig = djA; job.state = 'digging'; return
    }
    var mvA = Math.abs(h.getX() - job.last[0]) + Math.abs(h.getZ() - job.last[1])
    job.last = [h.getX(), h.getZ()]
    job.still = mvA < 0.05 ? job.still + 1 : 0
    if (job.still > 8 && !job.unw && rzhUnwedge(lv, h)) { job.unw = true; job.still = 0; return }
    if ((job.still > 16 || h.getNavigation().isDone()) && rzhPillar(lv, h, at, job)) { job.still = 0; return }   // a trunk up on mangrove roots: step up on a block, as a player pillars
    // 2026-12-11: a tree at the foot of a cliff, she on the ledge five above its foot: she could not reach the foot and went round
    // and round. A trunk that rises past her is cut where she can reach it, as a player would from the ledge.
    if ((job.still > 16 || h.getNavigation().isDone()) && !job.upTrunk && /_branch$/.test(rzpBlockId(lv, at.x, at.y, at.z))) {
      for (let uy = at.y + 1; uy <= at.y + 12 && /_branch$/.test(rzpBlockId(lv, at.x, uy, at.z)); uy++) {
        if (Math.sqrt(Math.pow(h.getX() - at.x - 0.5, 2) + Math.pow(h.getY() + 1.5 - uy - 0.5, 2) + Math.pow(h.getZ() - at.z - 0.5, 2)) > RZH_REACH - 0.3) continue
        job.upTrunk = true; at.y = uy; job.still = 0; return }
    }
    if (job.still > 16 || h.getNavigation().isDone()) { job.state = 'done'; rzhJobEnd(server, lv, h, job, 'stuck: could not get within reach') }
    return
  }
  if (job.kind == 'dig') {
    if (rzhDigTick(server, lv, h, job.dig)) { job.state = 'done'; job.got = rzhPickupSoon(job); rzhJobEnd(server, lv, h, job, 'dug ' + job.dig.was) }
    return
  }
  if (job.kind == 'journey') {
    if (job.shaft) { if (rzhShaftTick(server, lv, h, job)) return }
    if (job.climb) { if (rzhWallTick(lv, h, job)) return }
    if (job.outPlan) { if (rzhOutThink(lv, h, job)) return }
    if (job.out) { if (rzhOutTick(server, lv, h, job)) return }
    if (job.via && server.tickCount % 5 == 1 && h.onGround()) rzhViaTick(server, lv, h, job)
    // near: a journey to look at a place, not to stand on a spot (the middle of a square of land may be a river: she swam out, walked back in, and so on)
    if (job.near && server.tickCount % 10 == 3 && Math.pow(h.getX() - job.tx - 0.5, 2) + Math.pow(h.getZ() - job.tz - 0.5, 2) < job.near * job.near && h.onGround() && !h.isInWater()) { h.getNavigation().stop(); job.state = 'arrived'; rzhJobEnd(server, lv, h, job, 'arrived'); return }
    if (h.isInWater()) { job.ford = null; rzhSwimTick(server, lv, h, job, job.tx + 0.5, job.tz + 0.5); return } else if (job.swimFrom) { job.swimFrom = 0; job.shore = null; job.swimRef = null }
    if (job.ford) { if (rzhFordTick(lv, h, job)) return }
    if (job.state == 'clearing') { if (rzhDigTick(server, lv, h, job.dig)) { job.state = 'walking'; job.dig = null; job.leg = null; job.fails = 0; rzhPickup(h, lv, 4) } ; return }   // cutting a step out of a pit
    if (job.unp) { if (rzhUnpTick(server, lv, h, job)) return }
    if (job.stair) { if (rzhStairTick(server, lv, h, job)) return }
    if (server.tickCount % 10 != 0) return
    rzhKeepLoaded(lv, h, true)
    var mv = Math.abs(h.getX() - job.last[0]) + Math.abs(h.getZ() - job.last[1])
    job.last = [h.getX(), h.getZ()]
    job.still = mv < 0.05 ? job.still + 1 : 0
    if (h.onGround()) rzhTrailNote(h)
    var tdist = Math.sqrt(Math.pow(h.getX() - job.tx - 0.5, 2) + Math.pow(h.getZ() - job.tz - 0.5, 2))
    if (job.best == null || tdist < job.best - 1) { job.best = tdist; job.bestAt = server.tickCount }
    else if (server.tickCount - (job.bestAt || job.started) > 200 && (job.shaftFail || 0) < 2 && rzhRoofed(lv, h) && (function () { var su = rzhShaftUp(lv, h); if (!su) return false; job.shaft = { x: su.x, z: su.z, top: su.top, dir: 'up', phase: 'walk', t: 0 }; job.bestAt = server.tickCount; return true })()) { return }   // under a roof, going nowhere: out the way she came in
    else if (server.tickCount - (job.bestAt || job.started) > 300 && (job.fordTries || 0) < 3 && rzhFord(lv, h, job)) { job.fordTries = (job.fordTries || 0) + 1; job.bestAt = server.tickCount; job.leg = null; return }
    else if (server.tickCount - (job.bestAt || job.started) > 450 && !job.outHead && (job.outTries || 0) < 6 && rzhSkyNear(lv, h) && rzhOutStart(lv, h, job)) { job.outHead = 1; return }   // no headway for 22 s: her own way on
    else if (server.tickCount - (job.bestAt || job.started) > 520 && (rzhUpWayStart(server, lv, h, job) || rzhBackStart(server, lv, h, job))) { return }   // no headway for 26 s and her own way on did not serve: back the way she came
    else if (server.tickCount - (job.bestAt || job.started) > 600 && rzhTryClimb(lv, h, job, job.tx + 0.5, job.tz + 0.5)) { job.bestAt = server.tickCount - 300; return }   // no headway for 30 s: climb toward the target the way Milk would (wall jump)
    else if (server.tickCount - (job.bestAt || job.started) > 760 && (job.stairTries || 0) < 2 && rzhStairStart(lv, h, job)) { job.bestAt = server.tickCount; return }   // a wall the wall jump cannot take: dig a stair up it, or pillar
    else if (server.tickCount - (job.bestAt || job.started) > 900) { h.getNavigation().stop(); job.state = 'stuck'; rzhViaEnd(server, job); rzhJobEnd(server, lv, h, job, 'stuck: no closer to ' + job.tx + ',' + job.tz + ' in 45 s (' + Math.round(tdist) + ' blocks off)'); return }   // Hinata stood at home 13 min on a journey with no leg
    if (!job.leg && job.still > 4 && rzhAmongPiles(lv, h)) rzhStepOut(lv, h)
    if (!job.leg) { rzhNextLeg(server, lv, h, job); return }   // no leg yet (the first try found none): keep looking
    var ld = Math.sqrt(Math.pow(h.getX() - job.leg.x - 0.5, 2) + Math.pow(h.getZ() - job.leg.z - 0.5, 2))
    if (ld < 2.5 || h.getNavigation().isDone()) { if (ld > 4) { job.fails++; if (rzhUnwedge(lv, h)) return; if (job.fails % 3 == 0 && rzhCutThicket(server, lv, h, job)) return } else job.fails = 0
      if (job.fails > 30) { h.getNavigation().stop(); job.state = 'stuck'; rzhViaEnd(server, job); rzhJobEnd(server, lv, h, job, 'stuck: legs toward ' + job.tx + ',' + job.tz + ' keep failing'); return }   // a path the planner calls reachable that she cannot walk: give up and let the plan choose (she once stood 20 min retrying it)
      rzhNextLeg(server, lv, h, job) }
    else if (job.still >= 3 && rzhTryClimb(lv, h, job, job.leg ? job.leg.x + 0.5 : job.tx + 0.5, job.leg ? job.leg.z + 0.5 : job.tz + 0.5)) { job.bestAt = server.tickCount }
    else if (job.still > 8) { h.getNavigation().stop(); job.fails++; if (rzhUnwedge(lv, h)) { job.still = 0; return } if (rzhCutThicket(server, lv, h, job)) { job.still = 0; return } if (rzhAmongPiles(lv, h) && rzhStepOut(lv, h)) { job.still = 0; job.leg = null; return } rzhNextLeg(server, lv, h, job) }
    return
  }
  if (job.kind == 'build') {   // lay a blueprint block by block, bottom up, at player reach, from what she carries (Milk 2026-12-07 homestead)
    if (job.state == 'clearing') { job.t++; if (rzhDigTick(server, lv, h, job.dig)) { job.state = 'working'; job.dig = null; rzhPickup(h, lv, 4) } ; return }   // what she dug is hers (the pit's earth builds its walls); digging counts toward the time limit
    if (server.tickCount % 4 != 0) return
    rzhKeepLoaded(lv, h, true)
    job.t += 4
    if (job.t > job.limit * 20) { h.getNavigation().stop(); job.state = 'done'; rzhJobEnd(server, lv, h, job, 'time up: ' + job.placed + ' placed, ' + rzhBuildLeft(lv, job) + ' left'); return }
    var c = null
    while (job.i < job.cells.length) { c = job.cells[job.i]; if (rzhBuildDone(lv, c) && ((c.upN || 0) >= 2 || !rzhBuildBetter(lv, h, c, job))) { job.i++; c = null; continue } break }
    if (c && (c.upN || 0) < 2 && rzhBuildBetter(lv, h, c, job)) {   // take the stand-in out first (a player breaks it), then the better block goes in; twice at most per cell, so a swap that will not take never loops
      c.upN = (c.upN || 0) + 1; c.waived = null; var dju = rzhStartDig(server, lv, h, c.x, c.y, c.z)
      if (!dju.error) { job.dig = dju; job.state = 'clearing'; job.upgraded = (job.upgraded || 0) + 1; return }
      job.lastErr = 'upgrade: ' + dju.error
    }
    if (!c && job.steps && job.steps.length) {   // done up there: take the step blocks away again, top ones first
      job.steps.reverse().forEach(p0 => { var dc = { x: p0.x, y: p0.y, z: p0.z, opts: ['air'], dig: true, role: 'dig', n: job.cells.length }; job.cells.push(dc) })
      job.steps = []; return
    }
    if (!c && job.needFloor) { h.getNavigation().stop(); job.state = 'done'; job.cells.forEach(c9 => { if (c9.waived == 'keep' && /^minecraft:(air|cave_air)$/.test(String(lv.getBlock(c9.x, c9.y, c9.z).id))) c9.waived = null })
      rzhJobEnd(server, lv, h, job, 'needs floor: earth to level the ground (' + job.placed + ' placed, ' + rzhBuildLeft(lv, job) + ' left)'); return }
    if (!c) { h.getNavigation().stop(); job.state = 'done'; var left0 = rzhBuildLeft(lv, job)
                rzhJobEnd(server, lv, h, job, (left0 ? 'unfinished: ' + left0 + ' left, ' : 'built: ') + job.placed + ' placed' + (job.skipped.length ? ', could not place ' + job.skipped.length + ' [' + job.skipped.slice(0, 3).map(q => q.x + ' ' + q.y + ' ' + q.z + (q.role ? ' ' + q.role : '')).join('; ') + ']' : '') +
                (job.waivedN ? ', left out ' + job.waivedN + ' decorations she had nothing for' : '') + (job.todo && job.todo.length ? '; still to make: ' + job.todo.join('; ') : '')); return }
    if (c.opts && c.opts[0] == 'air') c.dig = true   // a cell that must end up open (a pit, a doorway): she digs it, needs nothing in hand
    if (c.opts && !c.dig) {   // a designed building: each cell names a role and its block choices
      var pick = rzhBuildPick(h, c)
      if (!pick && String(c.role) == 'scaffold') {   // scaffolding is 4 sticks: she makes one when she needs one
        try { rzhAct(server, { a: 'craft', h: String(h.uuid), recipe: 'rzshrine:scaffold' }) } catch (e) { }
        pick = rzhBuildPick(h, c)
        if (!pick) { h.getNavigation().stop(); job.state = 'done'; rzhJobEnd(server, lv, h, job, 'needs sticks for scaffolding (4 a block; ' + job.placed + ' placed, ' + rzhBuildLeft(lv, job) + ' left)'); return }
      }
      if (!pick && c.opts.indexOf('keep') >= 0 && /^minecraft:(air|cave_air)$/.test(String(lv.getBlock(c.x, c.y, c.z).id))) {   // a dip where the ground should be the floor: level it with earth or cobble
        pick = rzhBuildFill(h)
        if (!pick && /^(sill|step|scaffold)$/.test(String(c.role))) { h.getNavigation().stop(); job.state = 'done'; rzhJobEnd(server, lv, h, job, (c.role == 'scaffold' ? 'needs floor: earth for scaffold steps (' : 'needs floor: earth for the door step (') + job.placed + ' placed, ' + rzhBuildLeft(lv, job) + ' left)'); return }   // no way in without it: fetch earth first
        if (!pick) { c.waived = 'keep'; job.needFloor = (job.needFloor || 0) + 1; job.i++; return }   // no earth on her: build the rest first, and say at the end that the floor still wants earth (it once blocked the whole house, round after round)
      }
      if (!pick) {
        var curId = String(lv.getBlock(c.x, c.y, c.z).id)
        if (c.opts.indexOf('keep') >= 0 && curId != 'minecraft:air' && !/water/.test(curId)) { c.waived = 'keep'; job.i++; return }   // no floor blocks: the ground is the floor
        if (c.optional || c.opts.indexOf('none') >= 0) { c.waived = 'none'; job.waivedN = (job.waivedN || 0) + 1; job.i++; return }   // decoration she has nothing for
        if (/^(shoji|window|eave|roof_wall|roof_slope|roof_fill|roof_half|ridge|ceiling|plinth)$/.test(String(c.role))) { c.waived = 'later'; (job.todo = job.todo || []).push((c.what || c.role) + ': ' + String((c.items || c.opts).filter(o => o != 'keep' && o != 'none')[0])); job.i++; return }   // 2026-12-09 overnight: no saw yet (planks, lattice) and no grass for thatch: the frame, walls and floor go up, the roof and screens wait
        if (/^(furniture|bracket|peg|light)$/.test(String(c.role))) { c.waived = 'later'; (job.todo = job.todo || []).push((c.what || c.role) + ': ' + (c.items || c.opts).filter(o => o != 'keep' && o != 'none').join(' or ')); job.i++; return }   // furnishing she lacks waits; the house itself goes on
        if (c.makes) { c.waived = 'make'; (job.todo = job.todo || []).push((c.what || c.role) + ': ' + c.makes); job.i++; return }   // made in place (a thatch bed), not placed
        h.getNavigation().stop(); job.state = 'done'
        rzhJobEnd(server, lv, h, job, 'needs ' + (c.what || c.role) + ': ' + (c.items || c.opts).filter(o => o != 'keep' && o != 'none').join(' or ') + ' (' + job.placed + ' placed, ' + rzhBuildLeft(lv, job) + ' left)'); return
      }
      if (c.item != pick) { c.item = pick; job.still = 0 }
    }
    var slot = -1
    if (!c.dig) for (let k = 0; k < h.pack.getContainerSize() && slot < 0; k++) if (rzhMatch(h.pack.getItem(k), c.item)) slot = k
    if (!c.dig && slot < 0 && !rzhMatch(h.getMainHandItem(), c.item)) { h.getNavigation().stop(); job.state = 'done'; rzhJobEnd(server, lv, h, job, 'needs ' + c.item + ' (' + job.placed + ' placed, ' + rzhBuildLeft(lv, job) + ' left)'); return }
    if (!c.dig && !c.footed && /tfc:(dirt|grass|sand|rock\/gravel|rock\/cobble|mud|clay)\//.test(String(c.item))) {   // Milk's earthen wall lesson: loose ground (it slides in TFC) never goes over a gap; give it footing first, down to solid ground
      c.footed = true
      var fb = lv.getBlockState(new $HBlockPos(c.x, c.y - 1, c.z)), fk = c.x + ',' + (c.y - 1) + ',' + c.z
      if ((fb.isAir() || fb.canBeReplaced()) && !job.pend[fk]) {
        job.cells.splice(job.i, 0, { x: c.x, y: c.y - 1, z: c.z, role: 'footing', what: 'footing', opts: [c.item, '~^tfc:(dirt|sand|rock/gravel|rock/cobble|mud)/'], n: c.n })
        job.pend[fk] = true; return
      }
    }
    if (job.moving) {   // walking to a better spot after a blocked view: let her get there before trying again
      if (!h.getNavigation().isDone() && job.moving > job.t) return
      job.moving = 0
    }
    if (job.stepGoal) {   // beside the step spot now: set the block down and climb onto it
      var sg = job.stepGoal; job.stepGoal = null
      try {
        rzhAct(server, { a: 'place', h: String(h.uuid), x: sg.x, y: sg.y, z: sg.z, item: sg.fill, against: 'down' })
        ;(job.steps = job.steps || []).push(sg)
        h.getNavigation().moveTo(sg.x + 0.5, sg.y + 1, sg.z + 0.5, 1.0); job.moving = job.t + 200
      } catch (e3) { job.lastErr = 'step block: ' + e3 }
      return
    }
    var ex = h.getX(), ey = h.getY() + 1.6, ez = h.getZ()
    var d = Math.sqrt(Math.pow(ex - c.x - 0.5, 2) + Math.pow(ey - c.y - 0.5, 2) + Math.pow(ez - c.z - 0.5, 2))
    var bx = h.blockPosition().getX(), by = h.blockPosition().getY(), bz = h.blockPosition().getZ()
    var inside = bx == c.x && bz == c.z && (c.y == by || c.y == by + 1)
    if (d > RZH_REACH - 0.7 || inside) {
      var mv = Math.abs(h.getX() - job.last[0]) + Math.abs(h.getZ() - job.last[1]); job.last = [h.getX(), h.getZ()]
      job.still = mv < 0.05 ? job.still + 1 : 0
      if (inside) { var away = rzhBuildStand(lv, c, job); if (away) h.getNavigation().moveTo(away.x + 0.5, away.y, away.z + 0.5, 1.0) }
      else if (h.getNavigation().isDone() || job.still == 1) { var st2 = rzhBuildStand(lv, c, job); if (st2) h.getNavigation().moveTo(st2.x + 0.5, st2.y, st2.z + 0.5, 1.0)
        else if (!c.scaf && c.y >= (job.baseY || 0) + 3) { c.scaf = true; var sc = rzhScaffold(lv, c, job); if (sc.length) { sc.reverse().forEach(s0 => { job.cells.splice(job.i, 0, s0); job.pend[s0.x + ',' + s0.y + ',' + s0.z] = true; (job.steps = job.steps || []).push(s0) }); job.still = 0; return } job.still = 99 }
        else job.still = 99 }
      if (job.still == 4) rzhUnwedge(lv, h)
      if (job.still > 12) { job.skipped.push(c); job.cells.splice(job.i, 1); job.cells.push(c); job.still = 0; if (job.skipped.length > job.cells.length * 2) { job.state = 'done'; rzhJobEnd(server, lv, h, job, 'cannot get near what is left (' + rzhBuildLeft(lv, job) + ') [' + job.skipped.slice(0, 3).map(q => q.x + ' ' + q.y + ' ' + q.z + (q.role ? ' ' + q.role : '')).join('; ') + ']') } }
      return
    }
    h.getNavigation().stop()
    var cur = lv.getBlockState(new $HBlockPos(c.x, c.y, c.z))
    if (!cur.isAir() && !cur.canBeReplaced()) {   // something else stands there: dig it out first, at player speed
      if (c.dig) { var dk = c.x + ',' + c.y + ',' + c.z; rzhDigN[dk] = (rzhDigN[dk] || 0) + 1; if (rzhDigN[dk] > 3 && /^tfc:(dirt|grass|clay_grass|rock\/cobble|rock\/gravel|sand|mud)\//.test(String(lv.getBlock(c.x, c.y, c.z).id))) { c.waived = 'keep'; job.i++; return } }   // 2026-12-09: loose earth slid back into a dug cell every time (TFC landslides); after three digs the ground stays as the floor
      var dj = rzhStartDig(server, lv, h, c.x, c.y, c.z)
      if (dj.error) { job.skipped.push(c); job.i++; return }
      job.dig = dj; job.state = 'clearing'; return
    }
    try {
      var ag = c.against
      if (!ag && c.axis) {   // a log lies along the axis of the face it is set against: a beam running east-west is set against the block east or west of it
        var axd = c.axis == 'y' ? ['down', 'up'] : c.axis == 'x' ? ['west', 'east'] : ['north', 'south']
        for (let q = 0; q < 2 && !ag; q++) { var sv = RZH_STEP[axd[q]], ns2 = lv.getBlockState(new $HBlockPos(c.x + sv[0], c.y + sv[1], c.z + sv[2])); if (!ns2.isAir() && !ns2.canBeReplaced()) ag = axd[q] }
      }
      if (!ag && c.half == 'top') { var ab = lv.getBlockState(new $HBlockPos(c.x, c.y + 1, c.z)); if (!ab.isAir() && !ab.canBeReplaced()) ag = 'up' }
      rzhAct(server, { a: 'place', h: String(h.uuid), x: c.x, y: c.y, z: c.z, item: c.item, against: ag, half: c.half || (/_slab|roof_slab/.test(c.item) ? 'bottom' : null) })
      if (rzhBuildDone(lv, c)) { job.placed++; job.i++; job.fails = 0 } else if (++job.fails > 2) { job.skipped.push(c); job.i++; job.fails = 0 }
    } catch (e) {
      job.lastErr = String(e)
      var snw = /no clear view .*: minecraft:snow\[[^ ]* at (-?\d+),(-?\d+),(-?\d+) is in the way/.exec(job.lastErr)
      if (snw && (c.snowBrushed || 0) < 6) {   // a skin of snow in the way: a player knocks it off with a swipe and carries on (Milk 2026-12-07, winter camp)
        c.snowBrushed = (c.snowBrushed || 0) + 1
        var djs = rzhStartDig(server, lv, h, Number(snw[1]), Number(snw[2]), Number(snw[3]))
        if (!djs.error) { job.dig = djs; job.state = 'clearing'; return }
      }
      if (/no clear view/.test(job.lastErr) && c.moved && !c.lifted) {   // walking round was not enough: set a step block down and stand on it
        c.lifted = true
        var stp = rzhBuildStep(lv, h, c, job), fill = rzhBuildFill(h)
        if (stp && fill) {   // walk up beside the spot first (on the side away from the wall), then set the block down
          var ax = stp.x + Math.sign(stp.x - c.x), az = stp.z + Math.sign(stp.z - c.z)
          job.stepGoal = { x: stp.x, y: stp.y, z: stp.z, fill: fill }
          h.getNavigation().moveTo(ax + 0.5, stp.y, az + 0.5, 1.0); job.moving = job.t + 200; return
        } else if (stp && !fill) {   // nothing to stand on in her pack: dig a lump of earth nearby first, then try again
          var gd = null
          for (let dx = -3; dx <= 3 && !gd; dx++) for (let dz = -3; dz <= 3 && !gd; dz++) {
            var gx = stp.x + dx, gz = stp.z + dz, gy = stp.y - 1
            if ((dx == 0 && dz == 0) || job.pend[gx + ',' + gy + ',' + gz]) continue
            if (/^tfc:(dirt|grass)\//.test(String(lv.getBlock(gx, gy, gz).id)) && lv.getBlockState(new $HBlockPos(gx, gy + 1, gz)).isAir()) gd = { x: gx, y: gy, z: gz }
          }
          if (gd) { var dj4 = rzhStartDig(server, lv, h, gd.x, gd.y, gd.z); if (!dj4.error) { c.lifted = false; job.dig = dj4; job.state = 'clearing'; return } }
          job.lastErr += ' (and nothing to stand on: no earth to dig nearby)'
        } else job.lastErr += ' (and no spot for a step block)'
      }
      if (/no clear view/.test(job.lastErr) && !c.moved) {   // a wall in the way: walk to where she can see it (inside, the other side), as a player steps round
        c.moved = true
        var sp3 = rzhBuildStand(lv, c, job)
        if (sp3 && (sp3.x != h.blockPosition().getX() || sp3.z != h.blockPosition().getZ())) { h.getNavigation().moveTo(sp3.x + 0.5, sp3.y, sp3.z + 0.5, 1.0); job.moving = job.t + 200; return }
      }
      if (++job.fails > 2) { job.skipped.push(c); job.cells.splice(job.i, 1); job.cells.push(c); job.fails = 0
        if (job.skipped.length > job.cells.length * 2) { job.state = 'done'; rzhJobEnd(server, lv, h, job, 'stuck placing: ' + job.lastErr) } }
    }
    return
  }
  if (job.kind == 'hunt') {   // chase an animal and strike it at player reach and player attack speed (Milk 2026-12-07 homestead: a large hide for the bed)
    if (server.tickCount % 2 != 0) return
    rzhKeepLoaded(lv, h, true)
    job.t += 2
    if (job.t > job.limit * 20) { h.getNavigation().stop(); job.state = 'done'; rzhJobEnd(server, lv, h, job, 'gave up the chase after ' + job.limit + 's (' + job.hits + ' hits)'); return }
    var tgt = job.uuid ? lv.getEntity($HUUID.fromString(job.uuid)) : null
    if (!tgt || !tgt.isAlive()) {
      if (job.uuid) { job.state = 'pickup'; job.wait = (job.wait || 0) + 2; if (job.wait < 30) return
        h.getNavigation().stop(); job.got = rzhPickup(h, lv, 6); job.state = 'done'; rzhJobEnd(server, lv, h, job, 'killed ' + job.what + ' in ' + job.hits + ' hits'); return }
      var rx = new RegExp(job.re), best = null, bd = 1e9
      lv.getEntitiesOfClass($HLiving, h.getBoundingBox().inflate(job.r)).forEach(e => {
        if (e == h || !e.isAlive() || e.isBaby && e.isBaby()) return
        var nm = String($HReg.ENTITY_TYPES.getKey(e.getType()))
        if (!rx.test(nm)) return
        var d = e.distanceToSqr(h); if (d < bd) { bd = d; best = e }
      })
      if (!best) { job.state = 'done'; rzhJobEnd(server, lv, h, job, 'no ' + job.re + ' within ' + job.r); return }
      job.uuid = String(best.getUUID()); job.what = String($HReg.ENTITY_TYPES.getKey(best.getType())); return
    }
    var reach = 3.0, dist = Math.sqrt(tgt.distanceToSqr(h.getX(), h.getY() + 1.0, h.getZ())) - tgt.getBbWidth() / 2
    h.getLookControl().setLookAt(tgt, 30, 30)
    if (dist > reach - 0.4) { if (job.t % 10 == 0 || h.getNavigation().isDone()) h.getNavigation().moveTo(tgt, 1.25); return }
    var spd = 1.0; try { spd = Number(h.getMainHandItem().getAttributeModifiers($HSlot.MAINHAND).get($HAttr.ATTACK_SPEED).stream().mapToDouble(m => m.getAmount()).sum()) + 4.0 } catch (e) { spd = 1.6 }
    var cd = Math.max(6, Math.round(20 / Math.max(0.3, spd)))
    if (server.tickCount - (job.lastHit || 0) < cd) return
    var fp = rzhFake(h, lv, { x: tgt.getX(), y: tgt.getY() + tgt.getBbHeight() / 2, z: tgt.getZ() })
    fp.attackStrengthTicker = 100
    fp.attack(tgt)
    rzhUnfake(h, fp)
    h.swing($HHand.MAIN_HAND)
    job.lastHit = server.tickCount; job.hits++
    return
  }
  if (job.kind == 'gather') {
    if (job.state == 'digging') {
      if (rzhDigTick(server, lv, h, job.dig)) { job.state = 'pickup'; job.wait = 12 }
      return
    }
    if (job.state == 'pickup') {
      if (--job.wait > 0) return
      rzhPickup(h, lv, 4).forEach(g => job.got.push(g)); job.done++
      job.state = job.done >= job.n ? 'done' : 'looking'
      if (job.state == 'done') rzhJobEnd(server, lv, h, job, 'gathered ' + job.done)
      return
    }
    if (server.tickCount % 5 != 0 && !job.scan) return
    rzhKeepLoaded(lv, h, true)
    if (job.state == 'looking') {
      if (!job.cands) {   // 2026-12-08 lag: every rock picked re-scanned the whole radius (30 ms a look); scan once, keep the list, re-check each before use
        // 2026-12-11 lag: one look round a wide radius held the whole server for 2 to 3 seconds (nuggets, 48 blocks). The look is
        // now spread over ticks, 20 ms at a time, from where she stood when it began.
        var cb0 = h.blockPosition(), sc = job.scan || (job.scan = { x: cb0.getX(), y: cb0.getY(), z: cb0.getZ(), ri: 0, out: [] })
        var crx = new RegExp(job.re), cring = rzhRing(job.r), cmemo = {}, sc0 = Date.now(), scOut = false
        job.cands = sc.out
        for (; sc.ri < cring.length && job.cands.length < 48 && !scOut; sc.ri++) { if ((sc.ri & 15) == 15 && Date.now() - sc0 > 20) { scOut = true; break }
         for (let dy = -6; dy <= 6; dy++) {
          var ri = sc.ri, cx = sc.x + cring[ri][0], cy = sc.y + dy, cz = sc.z + cring[ri][1]
          if (!rzhSecHas(lv, cx, cy, cz, crx, cmemo)) continue
          var cst = lv.getBlockState(new $HBlockPos(cx, cy, cz)); if (cst.isAir() || !crx.test(rzhBid(cst.getBlock()))) continue
          if (/^tfc:(dirt|grass|clay|clay_grass|sand|gravel|mud|rock\/raw)\//.test(rzhBid(cst.getBlock())) && rzhUnderStore(lv, cx, cy, cz)) continue   // Milk 2026-12-09: they dug a pit under the care package and the store chests
          job.cands.push([cx, cy, cz])
        } }
        if (scOut) { job.cands = null; return }   // still looking round
        job.scan = null
      }
      var t = null, trx = new RegExp(job.re)
      while (job.cands.length && !t) { var cc = job.cands.shift(); if (job.skip[cc[0] + ',' + cc[1] + ',' + cc[2]]) continue; var cp = new $HBlockPos(cc[0], cc[1], cc[2]); if (trx.test(rzhBid(lv.getBlockState(cp).getBlock()))) t = cp }
      if (!t && job.cands.length == 0 && !job.rescanned) { job.rescanned = true; job.cands = null; return }   // the list ran out: one fresh look from where she stands now
      if (!t) { job.state = 'done'; rzhJobEnd(server, lv, h, job, 'none left nearby (' + job.done + ' gathered)'); return }
      job.target = { x: t.getX(), y: t.getY(), z: t.getZ() }
      var pth = h.getNavigation().createPath(t.getX() + 0.5, t.getY(), t.getZ() + 0.5, 2)
      if (pth) h.getNavigation().moveTo(pth, 1.0)
      job.state = 'walking'; job.still = 0; job.last = [h.getX(), h.getZ()]
      return
    }
    if (job.state == 'walking') {
      var tg = job.target
      var reach = Math.sqrt(Math.pow(h.getX() - tg.x - 0.5, 2) + Math.pow(h.getY() + 1.5 - tg.y - 0.5, 2) + Math.pow(h.getZ() - tg.z - 0.5, 2))
      if (reach <= RZH_REACH - 0.3) {
        h.getNavigation().stop()
        var dj2 = rzhStartDig(server, lv, h, tg.x, tg.y, tg.z)
        if (dj2.error) { job.skip[tg.x + ',' + tg.y + ',' + tg.z] = true; job.state = 'looking'; return }
        job.dig = dj2; job.state = 'digging'; return
      }
      var mv2 = Math.abs(h.getX() - job.last[0]) + Math.abs(h.getZ() - job.last[1])
      job.last = [h.getX(), h.getZ()]
      job.still = mv2 < 0.05 ? job.still + 1 : 0
      if (job.still > 16 || h.getNavigation().isDone()) { job.skip[tg.x + ',' + tg.y + ',' + tg.z] = true; job.state = 'looking' }
    }
  }
}

function rzhPickupSoon(job) { return null }   // single digs: drops are swept by the next pickup

// ---- TFC farming sense (Milk: "they need to understand the farming mechanics of TFC") ----
// A TFC crop grows only while BOTH the farmland's hydration and the air temperature sit inside its climate range
// (a few degrees of wiggle); outside it for long it dies. Growth needs ~24 days of good days (more when the soil's
// nutrient for it runs low), then it ripens and rots if left. Hydration comes from water within 4 blocks plus rainfall.
// Rice (flooded) needs standing water on it; climbing crops (beans, tomato) need a stick trellis.
var $HClimate = Java.loadClass('net.dries007.tfc.util.climate.Climate')
var $HCalendars = Java.loadClass('net.dries007.tfc.util.calendar.Calendars')
var $HFarmland = Java.loadClass('net.dries007.tfc.common.blocks.soil.FarmlandBlock')
var $HCropBlock = Java.loadClass('net.dries007.tfc.common.blocks.crop.CropBlock')
var RZH_GROW_DAYS = 36   // 24 ideal days, padded for poor soil and nights
function rzhCropOf(st) {   // the TFC crop block a seed plants, or null
  try { var b = st.getItem().getBlock ? st.getItem().getBlock() : null; return b && b instanceof $HCropBlock ? b : null } catch (e) { return null }
}
function rzhCropFit(lv, b, pos, hyd, ticks, dim, fl) {
  var cr = b.getClimateRange(), cls = String(b.getClass().getSimpleName())
  if (/Flooded/.test(cls) && !fl) return { ok: false, why: 'needs a flooded paddy (standing water over the farmland)' }
  if (/Climbing/.test(cls)) return { ok: false, why: 'climbs: needs a stick trellis the farmer does not build yet' }
  if (!cr.checkHydration(hyd, false).toString().equals('VALID')) return { ok: false, why: 'hydration ' + hyd + '% outside ' + cr.getMinHydration(false) + '-' + cr.getMaxHydration(false) + '% (move it nearer or further from water)' }
  var lo = 99, hi = -99, badDays = 0, firstBad = null
  for (let d = 0; d <= RZH_GROW_DAYS; d += 2) {
    var t = $HClimate['getTemperature(net.minecraft.world.level.Level,net.minecraft.core.BlockPos,long,int)'](lv, pos, ticks + d * 24000, dim)
    lo = Math.min(lo, t); hi = Math.max(hi, t)
    if (!cr.checkTemperature(t, true).toString().equals('VALID')) { badDays += 2; if (firstBad == null) firstBad = d }
  }
  var rng = Math.round(cr.getMinTemperature(false)) + '..' + Math.round(cr.getMaxTemperature(false)) + ' C'
  var span = Math.round(lo) + '..' + Math.round(hi) + ' C over the next ' + RZH_GROW_DAYS + ' days'
  if (badDays > 0) return { ok: false, why: span + ' leaves its range ' + rng + ' from day ' + firstBad + ' (it would die before harvest)' }
  return { ok: true, why: span + ' stays inside ' + rng + ', hydration ' + hyd + '%', nutrient: String(b.getPrimaryNutrient()).toLowerCase() }
}
function rzhCropReport(lv, x, y, z, ids) {   // every seed the pack knows of (or ids), judged at this field spot
  var pos = new $HBlockPos(x, y, z), cal = $HCalendars.SERVER
  var hyd = $HFarmland.getHydration(lv, pos), ticks = cal.getCalendarTicks(), dim = cal.getCalendarDaysInMonth()
  var fl = /water/.test(String(lv.getBlockState(pos.above()).getFluidState().getType()))
  var nut = {}
  var be = lv.getBlockEntity(pos); if (be && be.getNutrient) ['NITROGEN', 'PHOSPHOROUS', 'POTASSIUM'].forEach(n => { try { nut[n.toLowerCase()] = Math.round(100 * be.getNutrient(Java.loadClass('net.dries007.tfc.common.blockentities.FarmlandBlockEntity$NutrientType').valueOf(n))) } catch (e) { } })
  var out = { at: [x, y, z], hydration: hyd, temp_now: Math.round($HClimate.getTemperature(lv, pos) * 10) / 10, avg_temp: Math.round($HClimate.getAverageTemperature(lv, pos) * 10) / 10, month: String(cal.getCalendarMonthOfYear ? cal.getCalendarMonthOfYear() : ''), days_in_month: dim, soil: nut, seeds: {} }
  var list = ids ? String(ids).split(',') : []
  if (!list.length) $HReg.ITEMS.getKeys().forEach(k => { var s = String(k); if (/^(tfc|rzpack):seeds\//.test(s)) list.push(s) })
  list.forEach(id => {
    var it = $HReg.ITEMS.getValue(new $HRL(id)); if (!it) return
    var b = rzhCropOf(new $HItemStack(it)); if (!b) return
    var f = rzhCropFit(lv, b, pos, hyd, ticks, dim, fl)
    f.score = f.nutrient && nut[f.nutrient] != null ? nut[f.nutrient] : 50
    out.seeds[id] = f
  })
  return out
}

function rzhAct(server, req) {
  var a = String(req.a)
  var lv = req.dim ? server.getLevel(String(req.dim)) : server.overworld()
  if (a == 'spawn') {
    var t = Java.loadClass('net.minecraftforge.registries.ForgeRegistries').ENTITY_TYPES.getValue(new $HRL('rzshrine:hearth'))
    var h0 = t.create(lv)
    h0.setPos(req.x + 0.5, req.y, req.z + 0.5)
    h0.setPersistenceRequired()
    h0.job = 'direct'
    h0.anchor = new $HBlockPos(req.x, req.y, req.z)
    if (req.owner) { var pl = server.getPlayerList().getPlayerByName(String(req.owner)); if (pl) h0.bond.owner = pl.uuid }
    lv.addFreshEntity(h0)
    rzhLast = String(h0.uuid)
    return { spawned: rzhLast }
  }
  if (a == 'scatter') {   // Milk 2026-12-08 "spread a bunch of grass and floras around": TFC grasses, ferns and flowers on bare grass round x,z
    var G = ['bluegrass', 'bromegrass', 'fountain_grass', 'orchard_grass', 'ryegrass', 'scutch_grass', 'timothy_grass', 'raddia_grass', 'switchgrass', 'tall_fescue_grass', 'star_grass']
    var F = ['anthurium', 'blue_orchid', 'hibiscus', 'canna', 'heliconia', 'guzmania', 'marigold', 'calendula', 'dandelion', 'primrose', 'foxglove', 'poppy', 'rose', 'oxeye_daisy', 'butterfly_milkweed', 'tropical_milkweed', 'goldenrod', 'lily_of_the_valley', 'tulip_pink', 'tulip_white', 'maiden_pink', 'nasturtium', 'strelitzia']
    var FE = ['lady_fern', 'ostrich_fern', 'sword_fern', 'athyrium_fern', 'licorice_fern']
    var R7 = req.r || 48, put = {}, n7 = 0, skipped = 0, lvs = server.overworld(), rnd = () => Math.random()
    var pick = (arr) => arr[Math.floor(rnd() * arr.length)]
    for (let dx = -R7; dx <= R7; dx++) for (let dz = -R7; dz <= R7; dz++) {
      if (dx * dx + dz * dz > R7 * R7) continue
      var x7 = req.x + dx, z7 = req.z + dz, roll = rnd(), name = roll < 0.42 ? pick(G) : roll < 0.49 ? pick(F) : roll < 0.53 ? pick(FE) : null
      if (!name) continue
      for (let y7 = req.y + 4; y7 >= req.y - 4; y7--) {
        var gid = rzpBlockId(lvs, x7, y7 - 1, z7), aid = rzpBlockId(lvs, x7, y7, z7)
        if (aid != 'minecraft:air') continue
        if (!/^tfc:grass\//.test(gid)) continue
        var near = false   // keep clear of the camp's things
        for (let ox = -2; ox <= 2 && !near; ox++) for (let oz = -2; oz <= 2 && !near; oz++) if (/placed_item|firepit|log_pile|chest|vessel|farmland|torch/.test(rzpBlockId(lvs, x7 + ox, y7, z7 + oz)) || /farmland/.test(rzpBlockId(lvs, x7 + ox, y7 - 1, z7 + oz))) near = true
        if (near) { skipped++; break }
        var blk = $HReg.BLOCKS.getValue(new $HRL('tfc:plant/' + name)); if (!blk) break
        var st7 = blk.defaultBlockState(), pos7 = new $HBlockPos(x7, y7, z7)
        try { var pr = blk.getStateDefinition().getProperty('age'); if (pr) { var vs = pr.getPossibleValues().toArray(); st7 = st7.setValue(pr, vs[Math.floor(rnd() * vs.length)]) } } catch (e) { }
        if (!st7.canSurvive(lvs, pos7)) { skipped++; break }
        var part = null; try { part = blk.getStateDefinition().getProperty('part') } catch (e) { }
        if (part) {
          var vals = part.getPossibleValues().toArray(), lower = null, upper = null
          vals.forEach(v => { var sv = String(v.getSerializedName ? v.getSerializedName() : v).toLowerCase(); if (sv == 'lower') lower = v; if (sv == 'upper') upper = v })
          if (!lower || !upper || rzpBlockId(lvs, x7, y7 + 1, z7) != 'minecraft:air') { skipped++; break }
          lvs.setBlock(pos7, st7.setValue(part, lower), 2); lvs.setBlock(pos7.above(), st7.setValue(part, upper), 2)
        } else lvs.setBlock(pos7, st7, 2)
        n7++; put[name] = (put[name] || 0) + 1
        break
      }
    }
    return { placed: n7, skipped: skipped, kinds: put }
  }
  if (a == 'recipes') {   // what makes items matching re (id, type, ingredient ids): planning what the colony can build
    var rxo = new RegExp(String(req.re)), out = [], ra = [], errs = 0, err1 = null
    var rmap = server.getRecipeManager().recipes; rmap.values().forEach(m => m.values().forEach(rc0 => ra.push(rc0)))
    for (let k = 0; k < ra.length; k++) { var rc = ra[k]; (() => {
      try {
        var res = rc.getResultItem(server.registryAccess()); if (!res || res.isEmpty()) return
        var oid = rzhId(res); if (!rxo.test(oid)) return
        var ings = []; rc.getIngredients().forEach(ig => { var its = []; ig.getItemIds().forEach(q => its.push(String(q))); ings.push(its.length ? String(its[0]) + (its.length > 1 ? '+' + (its.length - 1) : '') : '-') })
        out.push({ id: String(rc.getId()), type: String(rc.getType()), out: oid + ' x' + res.getCount(), ing: ings })
      } catch (e) { errs++; if (!err1) err1 = String(e) }
    })() }
    return { n: out.length, total: ra.length, errs: errs, err1: err1, recipes: out.slice(0, req.limit || 60) }
  }
  var h = rzhGet(server, req)
  var id = String(h.uuid)
  if (a == 'status') {
    var w = rzhWalk[id]
    return { pos: [h.getX(), h.getY(), h.getZ()], block: [h.blockPosition().getX(), h.blockPosition().getY(), h.blockPosition().getZ()],
             hand: rzhStack(h.getMainHandItem()), pack: rzhPack(h), health: h.getHealth(), job: String(h.job),
             walking: w ? w.state : 'idle', task: rzhJobs[id] ? rzhJobs[id].kind + ' ' + rzhJobs[id].state : null, holding_use: rzhHold[id] ? rzhHold[id].left : 0, time: lv.getDayTime() % 24000,
             fire: h.getRemainingFireTicks(), hurt_by: h.getLastDamageSource() ? String(h.getLastDamageSource()) : null, effects: String(h.getActiveEffects()) }
  }
  if (a == 'jobinfo') {   // what the running job is on (for watching a build from outside)
    var jj = rzhJobs[id]
    if (!jj) return { job: null }
    var cc = jj.cells && jj.i < jj.cells.length ? jj.cells[jj.i] : null
    return { kind: jj.kind, state: jj.state, t: jj.t, limit: jj.limit, i: jj.i, n: jj.cells ? jj.cells.length : 0, placed: jj.placed, upgraded: jj.upgraded || 0,
             skipped: jj.skipped ? jj.skipped.length : 0, still: jj.still, fails: jj.fails, moving: jj.moving, lastErr: jj.lastErr ? String(jj.lastErr) : null,
             cell: cc ? { x: cc.x, y: cc.y, z: cc.z, role: cc.role, item: cc.item ? String(cc.item) : null, now: String(lv.getBlock(cc.x, cc.y, cc.z).id), opts: cc.opts ? String(cc.opts) : null, optsType: cc.opts ? String(Array.isArray(cc.opts)) + '/' + (cc.opts.getClass ? String(cc.opts.getClass().getName()) : 'js') : null, done: (function () { try { return rzhBuildDone(lv, cc) } catch (e) { return 'ERR ' + e } })(), xs: typeof cc.x } : null,
             dig: jj.dig ? { x: jj.dig.x, y: jj.dig.y, z: jj.dig.z, left: jj.dig.left } : null }
  }
  if (a == 'goto') {
    var nav = h.getNavigation()
    // 2026-12-11: a walk ends within a block of the place, and that is near enough for most things. Not for looking down a hole one
    // block wide: lining her forge pit she stood one block to the side of where the skill meant her, the pit's own lip hid its floor,
    // and after three tries the anvil order ended. exact: the path is made to the very cell, and once she is beside it she steps
    // onto its middle as a player shuffles to see down a hole.
    if (req.exact) { var gx = req.x + 0.5, gz = req.z + 0.5, gd = Math.sqrt(Math.pow(h.getX() - gx, 2) + Math.pow(h.getZ() - gz, 2))
      if (gd < 0.2 && Math.abs(h.getY() - req.y) < 0.6) return { path: true, length: 0, reaches: true, there: true }
      // 2026-12-11, 22:48: one word to her legs is one tick of walking (the game forgets it every tick): two of them moved her a
      // third of a block, not off the charcoal pile. The step is a short job of its own now, kept up until she stands there.
      if (gd < 1.7 && Math.abs(h.getY() - req.y) < 1.1) { nav.stop()
        var sjb = { kind: 'step', state: 'walking', x: gx, y: req.y, z: gz, seq: server.tickCount * 100 + (++rzhSeq % 100), started: server.tickCount }
        rzhJobs[id] = sjb; return { job: sjb } }
      var gp = nav.createPath(gx, req.y, gz, 0); if (gp) { var gok = nav.moveTo(gp, req.speed || 1.0); return { path: gok, length: gp.getNodeCount(), reaches: gp.canReach() } } }
    var ok = nav.moveTo(req.x + 0.5, req.y, req.z + 0.5, req.speed || 1.0)
    rzhWalk[id] = { x: req.x, y: req.y, z: req.z, state: ok ? 'walking' : 'no path', since: server.tickCount, last: [h.getX(), h.getZ()], still: 0 }
    return { path: ok, length: ok && nav.getPath() ? nav.getPath().getNodeCount() : 0, reaches: ok && nav.getPath() ? nav.getPath().canReach() : false }
  }
  if (a == 'tp') { h.teleportTo(req.x + 0.5, req.y, req.z + 0.5); return { cheat: true, at: [req.x, req.y, req.z] } }
  if (a == 'look') {
    var x1 = Math.min(req.x1, req.x2), x2 = Math.max(req.x1, req.x2), y1 = Math.min(req.y1, req.y2), y2 = Math.max(req.y1, req.y2), z1 = Math.min(req.z1, req.z2), z2 = Math.max(req.z1, req.z2)
    if ((x2 - x1 + 1) * (y2 - y1 + 1) * (z2 - z1 + 1) > 24 * 24 * 24) throw 'box too big'
    var pal = [], idx = {}, bl = []
    for (let y = y1; y <= y2; y++) for (let z = z1; z <= z2; z++) for (let x = x1; x <= x2; x++) {
      var k = rzhState(lv, x, y, z)
      if (k == 'minecraft:air' || k == 'minecraft:cave_air') continue
      if (idx[k] == null) { idx[k] = pal.length; pal.push(k) }
      bl.push([x, y, z, idx[k]])
    }
    return { palette: pal, blocks: bl }
  }
  if (a == 'hold') {
    if (rzhMatch(h.getMainHandItem(), req.item)) return { hand: rzhStack(h.getMainHandItem()) }
    var slot = rzhFind(h, String(req.item))
    if (slot < 0) throw 'no ' + req.item + ' in pack'
    var cur = h.getMainHandItem().copy()
    h.setItemInHand($HHand.MAIN_HAND, h.pack.getItem(slot).copy())
    h.pack.setItem(slot, cur)
    return { hand: rzhStack(h.getMainHandItem()) }
  }
  if (a == 'items') {   // loose items lying around her (what she can see on the ground)
    var its = lv.getEntitiesOfClass($HItemEntity, h.getBoundingBox().inflate(req.r || 8)), lst = []
    its.forEach(it => lst.push({ item: rzhStack(it.getItem()), at: [Math.floor(it.getX()), Math.floor(it.getY()), Math.floor(it.getZ())] }))
    return { items: lst }
  }
  if (a == 'pickup') { var pg = rzhPickup(h, lv, req.r || 3, req.item || null)   // 2026-12-11: a felled tree's logs lay at her feet and her full pack said nothing
    return pg.left ? { full: 'pack full: ' + pg.left + ' left lying for want of room', got: pg } : { got: pg } }
  if (a == 'give') { rzhAdd(h, new $HItemStack($HReg.ITEMS.getValue(new $HRL(String(req.item))), req.n || 1)); return { cheat: true, pack: rzhPack(h) } }
  if (a == 'drop') {
    if (String(req.item).charAt(0) == '~') {   // '~regex': the first stack she carries that matches
      var dsl = rzhFind(h, String(req.item)); if (dsl < 0 && rzhMatch(h.getMainHandItem(), String(req.item))) dsl = -2; if (dsl == -1) throw 'no ' + req.item
      req.item = rzhId(dsl == -2 ? h.getMainHandItem() : h.pack.getItem(dsl))
    }
    var n = rzhTake(h, String(req.item), req.n || 1)
    if (!n) throw 'no ' + req.item
    var dx = req.x != null ? req.x + 0.5 : h.getX(), dy = req.y != null ? req.y + 0.1 : h.getY(), dz = req.z != null ? req.z + 0.5 : h.getZ()
    if (req.x != null) rzhReach(h, req.x, req.y, req.z)
    var ie = new $HItemEntity(lv, dx, dy, dz, new $HItemStack($HReg.ITEMS.getValue(new $HRL(String(req.item))), n))
    ie.setDeltaMovement(new $HVec3(0, 0, 0)); ie.setPickUpDelay(40)
    lv.addFreshEntity(ie)
    return { dropped: n }
  }
  if (a == 'journey') {   // walk to x,z on her own: she picks her legs, detours and keeps her chunks loaded; pings when done
    if (!isFinite(Number(req.x)) || !isFinite(Number(req.z)) || req.x === null || req.z === null || req.x === '' || req.z === '') return { error: 'nowhere to go (no such place)' }   // fell_tree in a build had no $forest: BlockPos(undefined) threw
    req.x = Math.floor(Number(req.x)); req.z = Math.floor(Number(req.z)); if (req.y != null && !isFinite(Number(req.y))) req.y = null
    var jy = req.y != null ? req.y : h.getY(), solidAt = false
    for (let yy = Math.floor(jy) - 1; yy <= Math.floor(jy) + 1; yy++) if (/placed_item|chest|large_vessel|log_pile|barrel|firepit|pit_kiln|crate/.test(rzpBlockId(lv, req.x, yy, req.z))) solidAt = true
    if (solidAt) { var cs0 = rzhCoolSpot(lv, req.x, jy, req.z, h.getX(), h.getZ()); if (cs0) { req.x = cs0.x; req.z = cs0.z } }   // a stash or a chest is not somewhere to stand: go beside it (Kaede walked at the food stash for 4 minutes)
    if (rzhHotAt(lv, req.x, req.y != null ? req.y : h.getY(), req.z)) { var cs = rzhCoolSpot(lv, req.x, req.y != null ? req.y : h.getY(), req.z, h.getX(), h.getZ()); if (cs) { req.x = cs.x; req.z = cs.z } }   // never walk INTO a fire: stand beside it
    rzhTrailNote(h)
    var unp0 = RZH_PILLAR.test(rzpBlockId(lv, Math.floor(h.getX()), Math.floor(h.getY() + 0.01) - 1, Math.floor(h.getZ()))) ? 1 : null
    rzhJobs[id] = { kind: 'journey', unp: unp0, tx: req.x, tz: req.z, ty: req.y || null, near: req.near ? Number(req.near) : null, state: 'walking', legs: 0, fails: 0, last: [h.getX(), h.getZ()], still: 0, started: server.tickCount, seq: server.tickCount * 100 + (++rzhSeq % 100) }
    rzhNextLeg(server, lv, h, rzhJobs[id])
    return { job: rzhJobs[id] }
  }
  if (a == 'dive') {   // swim out over a block under water, go down to it, do one thing there (then: an action), come up
    rzhJobs[id] = { kind: 'dive', x: Math.floor(Number(req.x)), y: Math.floor(Number(req.y)), z: Math.floor(Number(req.z)), then: req.then || null, phase: 'out', state: 'walking', t: 0, seq: server.tickCount * 100 + (++rzhSeq % 100), started: server.tickCount }
    return { job: rzhJobs[id] }
  }
  if (a == 'dig' || a == 'break') {   // break a block at player speed with whatever is in hand (cracks show while she works)
    var far = Math.sqrt(Math.pow(h.getX() - req.x - 0.5, 2) + Math.pow(h.getY() + 1.5 - req.y - 0.5, 2) + Math.pow(h.getZ() - req.z - 0.5, 2))
    if (far > RZH_REACH - 0.3) {   // out of reach: she walks up to it herself, then digs (no 'goto first' round trip)
      if (far > 48) throw 'too far to walk up to (' + Math.round(far) + ' blocks): journey first'
      var apj = { kind: 'dig', state: 'approach', target: { x: req.x, y: req.y, z: req.z }, still: 0, last: [h.getX(), h.getZ()], seq: server.tickCount * 100 + (++rzhSeq % 100), started: server.tickCount }
      var ap = h.getNavigation().createPath(req.x + 0.5, req.y, req.z + 0.5, 3)
      if (ap) h.getNavigation().moveTo(ap, 1.0)
      rzhJobs[id] = apj
      return { job: apj }
    }
    var dj = rzhStartDig(server, lv, h, req.x, req.y, req.z)
    if (dj.error) return dj
    rzhJobs[id] = { kind: 'dig', state: 'digging', dig: dj, seq: server.tickCount * 100 + (++rzhSeq % 100), started: server.tickCount }
    return { job: 'digging', ticks: dj.need, seconds: Math.round(dj.need / 20 * 10) / 10 }
  }
  if (a == 'design') {   // she plans a building of her own (Milk 2026-12-07): rooms = what she needs, style = a style or a mix by group, front = where the door looks
    var styles = rzpNorm(JsonIO.read('rz_teach/styles.json'))
    if (!styles || !styles.styles) throw 'no rz_teach/styles.json'
    var sty = req.style ? String(req.style) : 'mangrove_minka'
    var spec = { style: sty.charAt(0) == '{' ? JSON.parse(sty) : sty, rooms: req.rooms ? JSON.parse(String(req.rooms)) : ['sleep', 'kitchen', 'storage'],
                 front: String(req.front || 'south'), origin: { x: 0, y: 0, z: 0 }, entry: req.entry == null ? true : String(req.entry) != 'false' }
    var dsn = rzdDesign(styles, spec), nm = String(req.bp || 'own_house')
    var all = rzpNorm(JsonIO.read('rz_teach/blueprints.json')) || {}, bill = {}, mnx = 1e9, mxx = -1e9, mnz = 1e9, mxz = -1e9
    var cs = dsn.cells.map(c => {
      mnx = Math.min(mnx, c.x); mxx = Math.max(mxx, c.x); mnz = Math.min(mnz, c.z); mxz = Math.max(mxz, c.z)
      if (!c.optional && !c.makes) { var k = String((c.items || c.blocks)[0]).replace(/^~\^?/, ''); bill[k] = (bill[k] || 0) + 1 }
      return { dx: c.x, dy: c.y, dz: c.z, role: c.role, blocks: c.blocks, items: c.items, facing: c.facing, half: c.half, axis: c.axis, against: c.against, optional: c.optional, what: c.what, makes: c.makes }
    })
    all[nm] = { why: 'Designed by a Hearth: ' + spec.rooms.join(', ') + ' in ' + dsn.styles.join('+') + ', front ' + spec.front + '. Origin = the ground under the NW post (local); floors replace the ground, walls start one up.',
                design: spec, size: dsn.size, rooms: dsn.rooms, bbox: [mnx, mnz, mxx, mxz], cells: cs }
    JsonIO.write('rz_teach/blueprints.json', all); rzpBpCache = null
    return { name: nm, cells: cs.length, size: dsn.size, bbox: [mnx, mnz, mxx, mxz], rooms: dsn.rooms, needs: bill, notes: dsn.notes }
  }
  if (a == 'build') {   // bp = blueprint name, x y z = its origin; she places what is missing, bottom up
    var bp = rzpBpOne(server, String(req.bp))   // cached: the file is 7+ MB and a read per build step froze the server ~1 s (2026-12-09)
    if (!bp) throw 'no blueprint ' + req.bp + ' in rz_teach/blueprints.json'
    var rot = Number(req.rot || 0), cells = [], pend = {}
    bp.cells.forEach(r => {
      if (!Array.isArray(r)) {   // a designed cell {dx,dy,dz, role, blocks, items, facing, half, axis, against, optional, what, makes}: already turned to its front
        var c0 = { x: req.x + r.dx, y: req.y + r.dy, z: req.z + r.dz, opts: rzhStrs(r.blocks), items: rzhStrs(r.items), item: null, role: r.role, what: r.what || null, makes: r.makes || null,
                   facing: r.facing || null, half: r.half || null, axis: r.axis || null, against: r.against || null, optional: !!r.optional, n: cells.length }
        if (req.only && !new RegExp(String(req.only)).test(r.role)) return
        cells.push(c0); pend[c0.x + ',' + c0.y + ',' + c0.z] = true; return
      }
      var dx = Number(r[0]), dy = Number(r[1]), dz = Number(r[2])
      for (let q = 0; q < rot; q++) { var t3 = dx; dx = -dz; dz = t3 }
      var it = String(r[3]), dn = r[4] ? String(r[4]) : '^' + (it.charAt(0) == '~' ? it.substring(1).replace(/^\^/, '') : it.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      var c = { x: req.x + dx, y: req.y + dy, z: req.z + dz, item: it, done: dn, against: r[5] ? String(r[5]) : null, n: cells.length }
      if (req.only && !new RegExp(String(req.only)).test(it)) return
      cells.push(c); pend[c.x + ',' + c.y + ',' + c.z] = true
    })
    if (!bp.design) cells.sort((p, q) => p.y != q.y ? p.y - q.y : p.n - q.n)   // a design comes in its own build order (structure by layer, then furniture and decor)
    else if (!req.only) rzhDoorSteps(lv, cells, pend).reverse().forEach(sc => { cells.unshift(sc); pend[sc.x + ',' + sc.y + ',' + sc.z] = true })
    // STAGED, not deployed (structures thread, 2026-12-08). For triage to put into zz_rz_hearth.js, in the build action
    // (`if (a == 'build') {`), right AFTER the line that sorts the cells:
    //     if (!bp.design) cells.sort(...)
    //     else if (!req.only) rzhDoorSteps(...)...
    // and BEFORE `rzhJobs[id] = { kind: 'build', ...`.
    //
    // Milk 2026-12-08: the kitsune must build in a collapse-safe order under TFC's terrain rules and secure the area with supports
    // first. Eye's solver (parked/eye-src/buildorder.py, run for every colony build by parked/teach-src/orders_colony.py) writes
    // rz_eye/orders/<bp>_<x>_<y>_<z>.json (rzorder/1). When one exists for this build, the build walks ITS order:
    //   secure frames (posts, then the beam between them) before any digging, digs top down, builds bottom up with supports first
    //   and loose blocks only once held, temporary props under blocks that need them, attachables (torches, ladders...) last,
    //   then props and temporary frames come out.
    // Cells the order doesn't name keep their old place at the end. No order file -> exactly as before.
    var rzoOrd = (!req.only && !bp.design) ? JsonIO.read('rz_eye/orders/' + String(req.bp) + '_' + req.x + '_' + req.y + '_' + req.z + '.json') : null
    if (rzoOrd && rzoOrd.order && Number(rzoOrd.rot || 0) == rot) {
      let byN = {}, used = {}, out = [], extra = 0
      cells.forEach(c => { byN[c.n] = c })
      let sup = (x, y, z, beam, against) => ({ x: x, y: y, z: z, opts: [beam ? '~^tfc:wood/horizontal_support/' : '~^tfc:wood/vertical_support/'], items: ['~^tfc:wood/support/'],
        item: null, role: beam ? 'beam' : 'post', what: 'support', makes: null, facing: null, half: null, axis: null, against: against, optional: false, n: 100000 + (extra++) })
      let posts = {}
      rzoOrd.order.forEach(s => { if (/vertical_support/.test(String(s.state))) posts[s.x + ',' + s.y + ',' + s.z] = true })
      let beamAgainst = s => {   // click the side of a post (or a beam already up) beside it, along the frame
        let dirs = [['east', 1, 0], ['west', -1, 0], ['south', 0, 1], ['north', 0, -1]]
        for (let k = 0; k < dirs.length; k++) if (posts[(s.x + dirs[k][1]) + ',' + s.y + ',' + (s.z + dirs[k][2])]) return dirs[k][0]
        return 'east'
      }
      rzoOrd.order.forEach(s => {
        let c = null, st = String(s.state)
        if (s.cell != null && s.phase == 'dig') return   // "clear the spot for cell n": the build step clears what is in its way itself
        if (s.cell != null && byN[s.cell] && !used[s.cell]) { used[s.cell] = true; out.push(byN[s.cell]); return }
        if (s.cell != null) return
        if (s.phase == 'unprop' || (s.phase == 'dig' && s.temp)) {   // a prop or a temporary frame comes out
          c = { x: s.x, y: s.y, z: s.z, opts: ['air'], items: null, item: null, role: 'dig', what: 'take out the temporary prop', makes: null,
                facing: null, half: null, axis: null, against: null, optional: false, n: 100000 + (extra++) }
        } else if (/horizontal_support/.test(st)) c = sup(s.x, s.y, s.z, true, beamAgainst(s))
        else if (/vertical_support/.test(st)) c = sup(s.x, s.y, s.z, false, 'down')
        else if (s.phase == 'dig' || st == 'minecraft:air') c = { x: s.x, y: s.y, z: s.z, opts: ['air'], items: null, item: null, role: 'dig', what: 'clear the way',
                makes: null, facing: null, half: null, axis: null, against: null, optional: false, n: 100000 + (extra++) }
        else if (s.temp) c = { x: s.x, y: s.y, z: s.z, opts: ['~^(tfc:wood/(stripped_)?log/|tfc:rock/(cobble|raw)/)'], items: ['~^tfc:wood/(stripped_)?log/', '~^tfc:rock/cobble/'],
                item: null, role: 'prop', what: 'temporary prop', makes: null, facing: null, half: null, axis: 'y', against: 'down', optional: false, n: 100000 + (extra++) }
        if (c) { out.push(c); pend[c.x + ',' + c.y + ',' + c.z] = true }
      })
      cells.forEach(c => { if (!used[c.n] && c.n < 100000) out.push(c) })
      cells = out
    }
    rzhJobs[id] = { kind: 'build', bp: String(req.bp), upgrade: String(req.upgrade || '') == 'true', baseY: Number(req.y), cells: cells, pend: pend, i: 0, placed: 0, fails: 0, skipped: [], t: 0, limit: req.limit || 1200, last: [h.getX(), h.getZ()], still: 0,
                    state: 'working', seq: server.tickCount * 100 + (++rzhSeq % 100), started: server.tickCount }
    return { job: { kind: 'build', seq: rzhJobs[id].seq, cells: cells.length } }
  }
  if (a == 'hunt') {   // a whole chase: re = entity id regex, r = search radius, limit = seconds before giving up
    rzhJobs[id] = { kind: 'hunt', re: String(req.re || req.item), r: req.r || 24, limit: req.limit || 90, t: 0, hits: 0, state: 'chasing', seq: server.tickCount * 100 + (++rzhSeq % 100), started: server.tickCount }
    return { job: rzhJobs[id] }
  }
  if (a == 'gather') {   // a whole round: find the nearest matching blocks within r, walk, dig at player speed, pick up, repeat n times
    rzhJobs[id] = { kind: 'gather', re: String(req.item), n: req.n || 8, r: req.r || 16, done: 0, got: [], skip: {}, state: 'looking', seq: server.tickCount * 100 + (++rzhSeq % 100), started: server.tickCount, cx: h.blockPosition().getX(), cy: h.blockPosition().getY(), cz: h.blockPosition().getZ() }
    return { job: rzhJobs[id] }
  }
  if (a == 'job') return { job: rzhJobs[id] || null, events: rzhEvents.slice(-5) }
  if (a == 'unwedge') return { moved: rzhUnwedge(lv, h), pos: [h.getX(), h.getY(), h.getZ()] }
  if (a == 'stopjob') { var oj = rzhJobs[id]; if (oj) { oj.state = 'stopped'; rzhJobEnd(server, lv, h, oj, 'stopped by Claude') } return { stopped: !!oj } }
  if (a == 'instabreak') {
    throw 'instant breaking is retired (Milk 2026-12-06): use dig'
    rzhReach(h, req.x, req.y, req.z)
    var before = rzhState(lv, req.x, req.y, req.z)
    var fp = rzhFake(h, lv, { x: req.x + 0.5, y: req.y + 0.5, z: req.z + 0.5 })
    var ok2 = fp.gameMode.destroyBlock(new $HBlockPos(req.x, req.y, req.z))
    rzhUnfake(h, fp)
    h.swing($HHand.MAIN_HAND)
    var got = rzhPickup(h, lv, 4)
    return { broke: ok2, was: before, now: rzhState(lv, req.x, req.y, req.z), got: got, hand: rzhStack(h.getMainHandItem()) }
  }
  if (a == 'place' || a == 'use') {
    if (a == 'place' && req.item && !rzhMatch(h.getMainHandItem(), req.item)) { var r1 = rzhAct(server, { a: 'hold', h: id, item: req.item }) }
    var tx = req.x, ty = req.y, tz = req.z, face = req.face
    if (a == 'place') {   // click the face of a solid neighbour so the block lands at x,y,z
      // 2026-12-11: she stood on the corner of her block with a toe over the cell beside it, and earth would not go down there
      // (a block cannot be set into a body). Standing in another block than the one she fills, she draws her feet in first.
      var fbx = Math.floor(h.getX()), fbz = Math.floor(h.getZ()), bb0 = h.getBoundingBox()
      // 2026-12-11, 22:44: her walk to the charcoal pit ended on top of the lit pile, in the very cell the last earth belonged in.
      // Earth would not go down into her own body, the pit stayed open, and the order ended. Standing in the block she fills,
      // she steps out of it first, to the nearest ground beside it, and then sets the block.
      if (fbx == req.x && fbz == req.z && bb0.maxY > req.y && bb0.minY < req.y + 1) {
        var fby = Math.floor(h.getY() + 0.01), outs = []
        ;[[0, -1], [0, 1], [-1, 0], [1, 0], [-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(d => { [0, -1, 1].forEach(dy => { var qx = req.x + d[0], qz = req.z + d[1], qy = fby + dy
          if (rzhSolidAt(lv, qx, qy - 1, qz) && !rzhSolidAt(lv, qx, qy, qz) && !rzhSolidAt(lv, qx, qy + 1, qz) && !/fire|lava|burning|pit_kiln/.test(rzpBlockId(lv, qx, qy, qz) + ' ' + rzpBlockId(lv, qx, qy - 1, qz)))
            outs.push({ x: qx, y: qy, z: qz, d: Math.abs(d[0]) + Math.abs(d[1]) + Math.abs(dy) * 0.5 + (Math.pow(qx + 0.5 - h.getX(), 2) + Math.pow(qz + 0.5 - h.getZ(), 2)) * 0.01 }) }) })
        outs.sort((p1, p2) => p1.d - p2.d)
        if (outs.length) throw 'standing in it: step out to ' + [outs[0].x, outs[0].y, outs[0].z].join(',')
      }
      if ((fbx != req.x || fbz != req.z) && bb0.maxX > req.x && bb0.minX < req.x + 1 && bb0.maxZ > req.z && bb0.minZ < req.z + 1 && bb0.maxY > req.y && bb0.minY < req.y + 1) {
        h.getNavigation().stop(); h.setPos(fbx + 0.5, h.getY(), fbz + 0.5); h.setDeltaMovement(new $HVec3(0, 0, 0)) }
      var opts = req.against ? [String(req.against)] : ['down', 'north', 'south', 'east', 'west', 'up']
      var founds = []
      opts.forEach(o => {
        var d = RZH_STEP[o]
        var nx = req.x + d[0], ny = req.y + d[1], nz = req.z + d[2]
        var ns = lv.getBlockState(new $HBlockPos(nx, ny, nz))
        if (!ns.isAir() && !ns.canBeReplaced()) founds.push({ x: nx, y: ny, z: nz, face: RZH_OPP[o] })
      })
      if (!founds.length) throw 'nothing solid next to ' + [req.x, req.y, req.z] + ' to place against'
      // a player clicks whichever face they can see: the top of the course below, or the side of the block beside it in the run
      var eyeY = h.getY() + 1.6, ex0 = h.getX(), ez0 = h.getZ()
      var seesFace = f0 => { var v = RZH_STEP[f0.face]; return (v[1] > 0 && eyeY > f0.y + 1) || (v[1] < 0 && eyeY < f0.y) || (v[0] > 0 && ex0 > f0.x + 1) || (v[0] < 0 && ex0 < f0.x) || (v[2] > 0 && ez0 > f0.z + 1) || (v[2] < 0 && ez0 < f0.z) }
      var found = founds.filter(seesFace)[0] || founds[0]
      tx = found.x; ty = found.y; tz = found.z; face = found.face
    }
    rzhReach(h, tx, ty, tz)
    var before2 = rzhState(lv, a == 'place' ? req.x : tx, a == 'place' ? req.y : ty, a == 'place' ? req.z : tz)
    var fst = RZH_STEP[rzhFace(face) || 'up']   // aim at the middle of the clicked face, as a player's crosshair would be
    // a player can't click through a block (a firestarter would light whatever is in the way, even under her own feet):
    // aim at the middle of the face, or failing that at any part of it she can see, as a player leans the crosshair
    var aim2 = null, blk = null, fp2 = null
    var offs = [[0, 0], [-0.4, 0], [0.4, 0], [0, -0.4], [0, 0.4], [-0.4, -0.4], [0.4, -0.4], [-0.4, 0.4], [0.4, 0.4]]
    // 2026-12-11: moss on the block she stood on hid a log pile from her and the pit was left unlit. A plant with nothing to it
    // (no body, breaks at a touch) that is in the way is swatted aside, as a player punches tall grass out of the crosshair.
    for (let swat = 0; swat < 4 && !aim2; swat++) {
    if (swat > 0) {
      if (!blk) break
      var sp = new $HBlockPos(blk.x, blk.y, blk.z), sst = lv.getBlockState(sp)
      if (/fire/.test(blk.block) || !sst.getFluidState().isEmpty() || !sst.getCollisionShape(lv, sp).isEmpty() || sst.getDestroySpeed(lv, sp) > 0.2) break
      lv.destroyBlock(sp, true); blk = null
    }
    for (let oi = 0; oi < offs.length && !aim2; oi++) {
      var o = offs[oi], cand = { x: tx + 0.5 + fst[0] * 0.5, y: ty + 0.5 + fst[1] * 0.5, z: tz + 0.5 + fst[2] * 0.5 }
      if (req.aimy != null) cand.y += Number(req.aimy)   // a low block (firepit): aim into it, not at the top of its full cube
      if (fst[1] == 0 && req.half) cand.y += req.half == 'top' ? 0.3 : -0.3   // upper or lower half of a side face: upside-down stairs, bottom slabs
      if (fst[1] != 0) { cand.x += o[0]; cand.z += o[1] } else if (req.half) { if (fst[0] != 0) cand.z += o[1]; else cand.x += o[1] } else if (fst[0] != 0) { cand.y += o[0]; cand.z += o[1] } else { cand.x += o[0]; cand.y += o[1] }
      fp2 = rzhFake(h, lv, cand)
      var bk = rzhSight(lv, fp2, tx, ty, tz, cand)
      if (!bk) aim2 = cand; else if (!blk) blk = bk
    }
    }
    if (!aim2) { fp2.setItemInHand($HHand.MAIN_HAND, $HItemStack.EMPTY); throw 'no clear view of ' + [tx, ty, tz] + ': ' + blk.block + ' at ' + [blk.x, blk.y, blk.z] + ' is in the way (she stands at ' + [Math.floor(h.getX()), Math.floor(h.getY()), Math.floor(h.getZ())] + '); stand where you can see that face' }
    if (req.sneak == 'true') fp2.setShiftKeyDown(true)   // shift-use (log piles, some TFC placements)
    // earth set on a log pile opened the pile instead: a player holds sneak to build against anything that opens
    else if (a == 'place' && lv.getBlockEntity(new $HBlockPos(tx, ty, tz)) != null) fp2.setShiftKeyDown(true)
    var res2 = rzhClick(h, lv, fp2, tx, ty, tz, face)
    var ticks = req.ticks || 0
    if (ticks > 0 && fp2.isUsingItem()) {   // keep holding use: count the use down to its last tick, as a held button would
      var u = fp2.getUseItem()
      for (let k = Math.min(ticks, u.getUseDuration()); k >= 1 && fp2.isUsingItem(); k--) u.onUseTick(lv, fp2, k)
      if (fp2.isUsingItem()) fp2.stopUsingItem()
    }
    rzhUnfake(h, fp2)
    h.swing($HHand.MAIN_HAND)
    var got2 = []   // no auto-pickup after use: items laid down on purpose (fire pit kindling) must stay put
    return { result: String(res2), was: before2, now: rzhState(lv, a == 'place' ? req.x : tx, a == 'place' ? req.y : ty, a == 'place' ? req.z : tz),
             got: got2, hand: rzhStack(h.getMainHandItem()), pack: rzhPack(h) }
  }
  if (a == 'stash') {   // no chest (Milk 2026-12-08: the fire burned both): set things down on the ground round x,z, four to a spot, as a player would with V
    // grow: the store may spread this much further out when the near spots are full (2026-12-11: a camp store two blocks round held
    // 49 pieces of ore and the pottery and then took nothing more, and the set-down that moved nothing was called done)
    var moved5 = 0, left5 = 0, rx5 = String(req.item || '*'), spots = [], R5 = (req.r || 3) + (req.grow || 0), PIB5 = Java.loadClass('net.dries007.tfc.common.blocks.devices.PlacedItemBlock')
    for (let dx = -R5; dx <= R5; dx++) for (let dz = -R5; dz <= R5; dz++) for (let dy = -2; dy <= 2; dy++) spots.push([req.x + dx, (req.y || Math.floor(h.getY())) + dy, req.z + dz, dx * dx + dz * dz + dy * dy])
    spots.sort((p, q) => p[3] - q[3])
    var hand5 = h.getMainHandItem(), srcs5 = [], bad5 = {}   // bad5: spots already ruled out or full this call (2026-12-09: 245 spots x every pack slot re-checked = 0.4 s a stash by a full store)
    for (let i = 0; i < h.pack.getContainerSize(); i++) srcs5.push(h.pack.getItem(i))
    for (let j = 0; j < srcs5.length; j++) {
      var src5 = srcs5[j]
      if (src5.isEmpty() || (rx5 != '*' && !rzhMatch(src5, rx5))) continue
      if (req.slots && req.slots.indexOf(j) < 0) continue   // sparetools: only these pack slots
      for (let k = 0; k < spots.length && !src5.isEmpty(); k++) {
        if (bad5[k]) continue
        var sp5 = spots[k], pos5 = new $HBlockPos(sp5[0], sp5[1], sp5[2]), id5 = rzpBlockId(lv, sp5[0], sp5[1], sp5[2])
        if (id5 != 'tfc:placed_item') {
          if (((sp5[0] % 3) + 3) % 3 == 0 || ((sp5[2] % 3) + 3) % 3 == 0) { bad5[k] = 1; continue }   // Milk 2026-12-08: a solid carpet of piles trapped them all: every third row and column stays a path
          if (id5 != 'minecraft:air' && !/plant\/|grass\[|short_grass|snow/.test(id5)) { bad5[k] = 1; continue }
          if (rzhHotAt(lv, sp5[0], sp5[1], sp5[2]) || rzhCoolSpot(lv, sp5[0], sp5[1], sp5[2], sp5[0], sp5[2]) == null) { bad5[k] = 1; continue }
          var bl5 = lv.getBlockState(pos5.below()); if (!bl5.isFaceSturdy(lv, pos5.below(), rzhDir('up')) || /firepit|placed_item/.test(rzpBlockId(lv, sp5[0], sp5[1] - 1, sp5[2]))) { bad5[k] = 1; continue }
          if (Math.abs(sp5[0] - Math.floor(h.getX())) < 1 && Math.abs(sp5[2] - Math.floor(h.getZ())) < 1) continue   // not where she stands
          lv.setBlockAndUpdate(pos5, PIB5.updateStateValues(lv, pos5, $HReg.BLOCKS.getValue(new $HRL('tfc:placed_item')).defaultBlockState()))
        }
        var be5 = lv.getBlockEntity(pos5), cap5 = be5 ? be5.getCapability($HCaps.ITEM_HANDLER, null).orElse(null) : null
        if (!cap5) continue
        for (let sl = 0; sl < cap5.getSlots() && !src5.isEmpty(); sl++) {
          var n05 = src5.getCount(), rest5 = cap5.insertItem(sl, src5.copy(), false)
          src5.setCount(rest5.getCount()); moved5 += n05 - rest5.getCount()
        }
        if (!src5.isEmpty()) bad5[k] = 1   // full for this kind
        try { lv.setBlockAndUpdate(pos5, PIB5.updateStateValues(lv, pos5, lv.getBlockState(pos5))) } catch (e) { }
        if (rzpBlockId(lv, sp5[0], sp5[1], sp5[2]) == 'tfc:placed_item' && be5 && cap5) { var any5 = false; for (let sl = 0; sl < cap5.getSlots(); sl++) if (!cap5.getStackInSlot(sl).isEmpty()) any5 = true; if (!any5) lv.removeBlock(pos5, false) }
      }
    }
    for (let j = 0; j < srcs5.length; j++) if (!srcs5[j].isEmpty() && (rx5 == '*' || rzhMatch(srcs5[j], rx5)) && !(req.slots && req.slots.indexOf(j) < 0)) left5++
    if (req.must && moved5 == 0 && left5 > 0) throw 'no room left on the ground round the camp to set anything down'
    return { moved: moved5, left: left5, pack: rzhPack(h) }
  }
  if (a == 'placeitem') {   // TFC's place-item key: set the held item down on the ground (pit kilns start this way). slot 0-3 = quarter
    if (req.item && !rzhMatch(h.getMainHandItem(), req.item)) rzhAct(server, { a: 'hold', h: id, item: req.item })
    rzhReach(h, req.x, req.y, req.z)
    var ppos = new $HBlockPos(req.x, req.y, req.z)
    if (String(lv.getBlock(req.x, req.y, req.z).id) != 'tfc:placed_item') {
      var pst = lv.getBlockState(ppos)
      if (!pst.isAir() && !pst.canBeReplaced()) throw 'that spot is not empty'
      var below = lv.getBlockState(ppos.below())
      if (!below.isFaceSturdy(lv, ppos.below(), rzhDir('up'))) throw 'needs solid ground under it'
      var PIB = Java.loadClass('net.dries007.tfc.common.blocks.devices.PlacedItemBlock')
      lv.setBlockAndUpdate(ppos, PIB.updateStateValues(lv, ppos, $HReg.BLOCKS.getValue(new $HRL('tfc:placed_item')).defaultBlockState()))
    }
    var pbe = lv.getBlockEntity(ppos)
    var fp4 = rzhFake(h, lv, { x: req.x + 0.5, y: req.y + 0.2, z: req.z + 0.5 })
    var ok4 = pbe.insertItem(fp4, fp4.getMainHandItem(), req.slot || 0)
    rzhUnfake(h, fp4)
    return { placed: ok4, now: rzhState(lv, req.x, req.y, req.z), hand: rzhStack(h.getMainHandItem()) }
  }
  if (a == 'aim') {   // what she would be looking at when clicking x,y,z on face (diagnostic)
    var af = RZH_STEP[rzhFace(req.face) || 'up']
    var fpa = rzhFake(h, lv, { x: req.x + 0.5 + af[0] * 0.5, y: req.y + 0.5 + af[1] * 0.5, z: req.z + 0.5 + af[2] * 0.5 })
    var hr = fpa.pick(4.5, 1.0, false)
    var out = { type: String(hr.getType()), eye: [fpa.getX(), fpa.getEyeY(), fpa.getZ()], yrot: fpa.getYRot(), xrot: fpa.getXRot(), reach: fpa.getBlockReach(), calc: rzhLastAim }
    try { var bp = hr.getBlockPos(); out.block = [bp.getX(), bp.getY(), bp.getZ()]; out.loc = [hr.getLocation().x(), hr.getLocation().y(), hr.getLocation().z()] } catch (e) { out.err = String(e) }
    rzhUnfake(h, fpa)
    return out
  }
  if (a == 'useitem') {
    var fp3 = rzhFake(h, lv, null)
    var r3 = fp3.gameMode.useItem(fp3, lv, fp3.getMainHandItem(), $HHand.MAIN_HAND)
    if ((req.ticks || 0) > 0 && fp3.isUsingItem()) {
      var u3 = fp3.getUseItem()
      for (let k = Math.min(req.ticks, u3.getUseDuration()); k >= 1 && fp3.isUsingItem(); k--) u3.onUseTick(lv, fp3, k)
      if (fp3.isUsingItem()) {
        if (req.ticks >= u3.getUseDuration()) { var fin = u3.finishUsingItem(lv, fp3); fp3.stopUsingItem(); fp3.setItemInHand($HHand.MAIN_HAND, fin) }
        else fp3.releaseUsingItem()
      }
    }
    rzhUnfake(h, fp3)
    return { result: String(r3), hand: rzhStack(h.getMainHandItem()), pack: rzhPack(h) }
  }
  if (a == 'stow' || a == 'vessel') {   // the held vessel's own slots (a player right-clicks it to open them)
    var held = h.getMainHandItem()
    var v = $HVessel.get(held)
    if (!v) throw 'not holding a vessel'
    let moved2 = 0
    if (a == 'stow') {
      let want2 = req.n || 64, item2 = String(req.item)
      for (let k = 0; k < h.pack.getContainerSize() && moved2 < want2; k++) {
        var src2 = h.pack.getItem(k)
        if (src2.isEmpty() || rzhId(src2) != item2) continue
        var mv2 = src2.copy(); mv2.setCount(Math.min(want2 - moved2, src2.getCount()))
        var n2 = mv2.getCount()
        for (let i = 0; i < v.getSlots() && !mv2.isEmpty(); i++) if (v.isItemValid(i, mv2)) mv2 = v.insertItem(i, mv2, false)
        src2.shrink(n2 - mv2.getCount()); moved2 += n2 - mv2.getCount()
      }
      v = $HVessel.get(held)
    }
    var inside = []
    for (let i = 0; i < v.getSlots(); i++) { var s1 = v.getStackInSlot(i); inside.push(s1.isEmpty() ? null : rzhId(s1) + ' x' + s1.getCount()) }
    var fl = v.getFluidInTank(0)
    return { moved: moved2, slots: inside, mode: String(v.mode()), temp: Math.round(v.getTemperature()), molten: v.isMolten(),
             metal: fl.isEmpty() ? null : String($HReg.FLUIDS.getKey(fl.getFluid())) + ' ' + fl.getAmount() + ' mB', pack: rzhPack(h) }
  }
  if (a == 'pourtest') {   // diagnostic only: simulate a vessel->mold transfer entirely in Java (no FluidStack crosses into JS); nothing moves
    var tv = h.getMainHandItem(), tvv = $HVessel.get(tv), t0 = tvv.getTemperature()
    tvv.setTemperature(1400)
    var tm = h.pack.getItem(rzhFind(h, String(req.item))).getCapability($HCaps.FLUID_HANDLER_ITEM, null).orElse(null)
    var FU2 = Java.loadClass('net.minecraftforge.fluids.FluidUtil')
    var got = FU2['tryFluidTransfer(net.minecraftforge.fluids.capability.IFluidHandler,net.minecraftforge.fluids.capability.IFluidHandler,int,boolean)'](tm, tvv, 1, false)
    tvv.setTemperature(t0)
    return { simulated: got.getAmount() + ' mB ' + String($HReg.FLUIDS.getKey(got.getFluid())), back_to: Math.round($HVessel.get(tv).getTemperature()) }
  }
  if (a == 'molddebug') {   // diagnostic: would this mold take 1 mB of a metal?
    var dk = rzhFind(h, String(req.item)), dm = h.pack.getItem(dk)
    var dc = dm.getCapability($HCaps.FLUID_HANDLER_ITEM, null).orElse(null)
    var FS = Java.loadClass('net.minecraftforge.fluids.FluidStack')
    var fs = new FS($HReg.FLUIDS.getValue(new $HRL(String(req.recipe || 'tfc:metal/copper'))), 1, null)
    var FU = Java.loadClass('net.minecraftforge.fluids.FluidUtil'); var tk = dc.getFluidHandler(); return { fsAmt: fs.getAmount(), fsEmpty: fs.isEmpty(), tankValid: tk.isFluidValid(fs), tankSim: tk.fill(fs, $HFA.SIMULATE), tankCls: String(tk.getClass().getName()), cap: dc.getTankCapacity(0), has: dc.getFluidInTank(0).getAmount(), valid: dc.isFluidValid(0, fs), sim: dc.fill(fs, $HFA.SIMULATE), fluid: String(fs.getFluid()), count: dm.getCount(), nbt: String(dm.nbt), inTag: Java.loadClass('net.dries007.tfc.util.Helpers').isFluid(fs.getFluid(), Java.loadClass('net.minecraft.tags.FluidTags').create(new $HRL('tfc:usable_in_tool_head_mold'))), moldTag: String(dm.getItem().getFluidTag()), inMoldTag: Java.loadClass('net.dries007.tfc.util.Helpers').isFluid(fs.getFluid(), dm.getItem().getFluidTag()), metal: String(Java.loadClass('net.dries007.tfc.util.Metal').get(fs.getFluid())), inIngot: Java.loadClass('net.dries007.tfc.util.Helpers').isFluid(fs.getFluid(), Java.loadClass('net.minecraft.tags.FluidTags').create(new $HRL('tfc:usable_in_ingot_mold'))) }
  }
  // ---- forge and anvil (2026-12-11). All of it through the block's own methods, the ones the game's screens call for a player. ----
  if (a == 'hot') {   // lift a piece out of the forge once it glows enough: need 'weld' or 'work' (a player watches the colour of the piece)
    rzhReach(h, req.x, req.y, req.z)
    var fbe = lv.getBlockEntity(new $HBlockPos(req.x, req.y, req.z)), fcap = fbe ? fbe.getCapability($HCaps.ITEM_HANDLER, null).orElse(null) : null
    if (!fcap) throw 'no forge there'
    var movedH = 0, wantH = req.n || 1, coldest = null, seenH = 0
    for (let i = 5; i <= 9 && i < fcap.getSlots() && movedH < wantH; i++) { var fs = fcap.getStackInSlot(i); if (fs.isEmpty() || !rzhMatch(fs, String(req.item))) continue
      seenH++; var fh = $HHeat.get(fs); if (!fh) continue
      var needT = (req.need == 'work' ? fh.getWorkingTemperature() : fh.getWeldingTemperature()) + 40   // a margin: it cools on the way to the anvil
      if (fh.getTemperature() < needT) { coldest = Math.round(fh.getTemperature()) + ' of ' + Math.round(needT) + ' C'; continue }
      var fx = fcap.extractItem(i, 1, true); if (fx.isEmpty() || !rzhRoom(h, fx)) continue
      rzhAdd(h, fcap.extractItem(i, 1, false)); movedH++ }
    if (!seenH) return { error: 'none of it is in the forge' }
    if (movedH < wantH) return { error: 'not hot enough yet (' + (coldest || '?') + ')', moved: movedH }
    return { moved: movedH, pack: rzhPack(h) }
  }
  if (a == 'weld' || a == 'smith') {
    rzhReach(h, req.x, req.y, req.z)
    var abe = lv.getBlockEntity(new $HBlockPos(req.x, req.y, req.z))
    if (!abe || !abe.weld) throw 'no anvil there'
    var acap = abe.getCapability($HCaps.ITEM_HANDLER, null).orElse(null)
    var heatOf = s => { var q = s.isEmpty() ? null : $HHeat.get(s); return q ? Math.round(q.getTemperature()) : null }
    if (a == 'weld') {   // one sitting at the anvil, as a player does it in its screen: the two hot pieces and a pinch of flux go on, one blow joins them, the piece comes off
      if (!/\/hammer\//.test(rzhId(h.getMainHandItem()))) return { error: 'no hammer in hand' }
      var packOf = (m, hot) => { for (let i = 0; i < h.pack.getContainerSize(); i++) { var ps = h.pack.getItem(i); if (ps.isEmpty() || !rzhMatch(ps, m)) continue; var pq = hot ? $HHeat.get(ps) : null; if (pq && !pq.canWeld()) continue; return ps } return null }
      var setOn = (slot, m, hot) => { if (!acap.getStackInSlot(slot).isEmpty()) return true; var ps = packOf(m, hot); if (!ps) return false; var one = ps.copy(); one.setCount(1); if (!acap.insertItem(slot, one, false).isEmpty()) return false; ps.shrink(1); return true }
      var back = () => { for (let i = 0; i <= 1; i++) { var bs = acap.extractItem(i, 64, false); if (!bs.isEmpty()) rzhAdd(h, bs) } }
      if (req.in1 && !setOn(0, String(req.in1), true)) { back(); return { error: 'no piece hot enough to weld in my pack' } }
      if (req.in2 && !setOn(1, String(req.in2), true)) { back(); return { error: 'no second piece hot enough to weld in my pack' } }
      var l0 = acap.getStackInSlot(0), r0 = acap.getStackInSlot(1)
      if (l0.isEmpty() || r0.isEmpty()) { back(); return { error: 'the anvil does not hold two pieces' } }
      if (!setOn(3, 'tfc:powder/flux', false)) { back(); return { error: 'no flux' } }
      var lh = $HHeat.get(l0), rh = $HHeat.get(r0)
      if ((lh && !lh.canWeld()) || (rh && !rh.canWeld())) { var coldW = 'not hot enough to weld (' + heatOf(l0) + ' C and ' + heatOf(r0) + ' C)'; back(); return { error: coldW } }
      var fpw = rzhFake(h, lv, { x: req.x + 0.5, y: req.y + 1, z: req.z + 0.5 }), resW = null
      try { resW = String(abe.weld(fpw)) } finally { rzhUnfake(h, fpw) }
      h.swing($HHand.MAIN_HAND)
      if (!/SUCCESS/.test(resW)) { back(); return { error: 'the weld did not take (' + resW + '; the anvil is tier ' + abe.getTier() + ')' } }
      var outW = acap.extractItem(0, 64, false), outId = rzhId(outW), outT = heatOf(outW)
      rzhAdd(h, outW)
      return { welded: outId, temp: outT, pack: rzhPack(h) }
    }
    // smith: one hammer stroke toward the recipe's target. The plan for the whole piece is worked out anew each stroke from where the bar stands.
    if (!/\/hammer\//.test(rzhId(h.getMainHandItem()))) return { error: 'no hammer in hand' }
    if (acap.getStackInSlot(0).isEmpty() && req.item) {   // the hot piece goes on first
      for (let i = 0; i < h.pack.getContainerSize(); i++) { var ws = h.pack.getItem(i); if (ws.isEmpty() || !rzhMatch(ws, String(req.item))) continue; var wq = $HHeat.get(ws); if (wq && !wq.canWork()) continue
        var w1 = ws.copy(); w1.setCount(1); if (acap.insertItem(0, w1, false).isEmpty()) ws.shrink(1); break } }
    var s0 = acap.getStackInSlot(0); if (s0.isEmpty()) return { error: 'no piece hot enough to work, on the anvil or in my pack' }
    var fg = abe.getMainInputForging(); if (!fg) return { error: 'that piece cannot be worked' }
    var arec = fg.getRecipe(lv)
    if (!arec) { if (!req.recipe) return { error: 'no plan chosen for the piece' }
      arec = server.getRecipeManager().byKey(new $HRL(String(req.recipe))).orElse(null); if (!arec) throw 'no recipe ' + req.recipe
      abe.chooseRecipe(arec); fg = abe.getMainInputForging(); arec = fg ? fg.getRecipe(lv) : null
      if (!arec) return { error: 'the anvil would not take that plan (anvil tier ' + abe.getTier() + ', the piece needs ' + server.getRecipeManager().byKey(new $HRL(String(req.recipe))).get().getMinTier() + ')' } }
    if (req.recipe && String(arec.getId()) != String(req.recipe)) return { error: 'the piece is already being made into something else (' + arec.getId() + ')' }
    var sh0 = $HHeat.get(s0); if (sh0 && !sh0.canWork()) return { error: 'not hot enough to work (' + heatOf(s0) + ' C)' }
    var rulesA = []; arec.getRules().forEach(q => rulesA.push(String(q.name())))
    var doneA = [null, null]; try { var stp = fg.getSteps(), sl = stp.secondLast(), la = stp.last(); doneA = [sl ? String(sl.name()) : null, la ? String(la.name()) : null] } catch (eS) { }
    var planA = rzhForgePlan(Number(fg.getWork()), Number(fg.getWorkTarget()), rulesA, doneA)
    if (!planA || !planA.length) return { error: 'I see no run of strokes that brings it to the mark (' + fg.getWork() + ' of ' + fg.getWorkTarget() + ', ' + rulesA.join(' ') + ')' }
    if (!/\/hammer\//.test(rzhId(h.getMainHandItem()))) return { error: 'no hammer in hand' }
    var FS = Java.loadClass('net.dries007.tfc.common.capabilities.forge.ForgeStep')
    var fps = rzhFake(h, lv, { x: req.x + 0.5, y: req.y + 1, z: req.z + 0.5 }), resS = null
    try { resS = String(abe.work(fps, FS.valueOf(planA[0]))) } finally { rzhUnfake(h, fps) }
    h.swing($HHand.MAIN_HAND)
    var s1 = acap.getStackInSlot(0)
    if (s1.isEmpty()) return { error: 'the piece was ruined on the anvil' }
    if (rzhId(s1) != rzhId(s0)) { var mId = rzhId(s1), mT = heatOf(s1), mOut = acap.extractItem(0, 64, false); rzhAdd(h, mOut); return { made: mId, temp: mT, pack: rzhPack(h) } }
    if (!/SUCCESS/.test(resS)) return { error: 'the stroke did not land (' + resS + ')' }
    return { stroke: planA[0], left: planA.length - 1, temp: heatOf(s1) }
  }
  if (a == 'pour') {   // molten vessel in hand, mold in the pack: metal runs in a little at a time while it stays molten
    var hv = h.getMainHandItem(), vv = $HVessel.get(hv)
    if (!vv) throw 'not holding a vessel'
    if (!vv.isMolten()) return { error: 'the metal is not molten (' + Math.round(vv.getTemperature()) + ' C)' }
    // 2026-12-11: several molds, one melt (ingots by the batch): the first mold that is not full yet takes the metal
    var mk = -1, mkAny = -1
    for (let pi = 0; pi < h.pack.getContainerSize() && mk < 0; pi++) { var ps = h.pack.getItem(pi); if (ps.isEmpty() || !rzhMatch(ps, String(req.item))) continue
      mkAny = pi; var pm = null; try { pm = $HMold.get(ps) } catch (e) { }
      if (!pm) { if (ps.getCount() > 1) mk = pi; continue }   // 2026-12-11: two molds in one stack read as no mold at all and the melt went cold in her hands. Stacked molds are empty ones
      var pfl = pm.getFluidInTank(0); if (pfl.isEmpty() || pfl.getAmount() < pm.getTankCapacity(0)) mk = pi }
    if (mk < 0 && mkAny >= 0) return { poured: 0, why: 'every mold is full' }
    if (mk < 0) throw 'no ' + req.item + ' in the pack'
    var mold = h.pack.getItem(mk)
    if (mold.getCount() > 1) { var one = mold.split(1); rzhAdd(h, mold.copy()); mold.setCount(0); h.pack.setItem(mk, one); mold = one }
    var mc = mold.getCapability($HCaps.FLUID_HANDLER_ITEM, null).orElse(null)
    if (!mc) throw 'that is not a mold'
    var poured = 0, why = null
    // the whole transfer stays in Java: a FluidStack (or a bare number) handed from JS to a Forge fluid method
    // gets swapped for an empty stack by KubeJS's type wrapping, which is why every earlier pour moved nothing
    var FUp = Java.loadClass('net.minecraftforge.fluids.FluidUtil')
    for (let t = 0; t < (req.n || 1000); t++) {
      vv = $HVessel.get(hv)
      if (!vv.isMolten()) { why = 'cooled below melting'; break }
      var moved1 = FUp['tryFluidTransfer(net.minecraftforge.fluids.capability.IFluidHandler,net.minecraftforge.fluids.capability.IFluidHandler,int,boolean)'](mc, vv, 1, true)
      if (moved1.isEmpty()) { why = 'mold full or refused'; break }
      poured++
      var mh = $HHeat.get(mold); if (mh) mh.setTemperature(Math.max(mh.getTemperature(), vv.getTemperature()))
    }
    var ml = $HMold.get(mold)
    return { poured: poured, why: why, mold_temp: ml ? Math.round(ml.getTemperature()) : null, mold_molten: ml ? ml.isMolten() : null }
  }
  if (a == 'cast') {   // knock a set tool head out of a cooled mold (a player puts the mold in the crafting grid)
    // 2026-12-11: the first mold that has set (with several molds the first in the pack may be an empty one)
    var ck = -1, ckAny = -1, hot = null
    for (let ci = 0; ci < h.pack.getContainerSize() && ck < 0; ci++) { var cs0 = h.pack.getItem(ci); if (cs0.isEmpty() || !rzhMatch(cs0, String(req.item))) continue
      ckAny = ci; var cm0 = null; try { cm0 = $HMold.get(cs0) } catch (e) { }
      if (!cm0 || cm0.getFluidInTank(0).isEmpty()) continue
      if (cm0.isMolten()) { hot = Math.round(cm0.getTemperature()); continue }
      if ($HCast.get(cm0)) ck = ci }
    if (ckAny < 0) throw 'no ' + req.item + ' in the pack'
    if (ck < 0) return { error: hot != null ? 'still molten (' + hot + ' C), let it cool' : 'nothing castable in it' }
    var cm = h.pack.getItem(ck), ml2 = $HMold.get(cm)
    var rc = $HCast.get(ml2)
    var out = rc.assemble(ml2, server.registryAccess())
    rzhAdd(h, out)
    var broke = Math.random() < rc.getBreakChance()
    if (broke) h.pack.setItem(ck, $HItemStack.EMPTY)
    else { var em = new $HItemStack(cm.getItem(), 1); h.pack.setItem(ck, em) }
    return { got: rzhId(out), mold_broke: broke, pack: rzhPack(h) }
  }
  if (a == 'logpile') {   // TFC's shift-use with logs on the ground (the fake player's shift-use is not seen by TFC, so do what it does: set the pile, put the held logs in)
    rzhReach(h, req.x, req.y, req.z)
    var lp = new $HBlockPos(req.x, req.y, req.z), lst = lv.getBlockState(lp)
    var haveLogs = 0
    var lsrc = [h.getMainHandItem()]; for (let i = 0; i < h.pack.getContainerSize(); i++) lsrc.push(h.pack.getItem(i))
    lsrc.forEach(st0 => {
      if (!st0.isEmpty() && /^tfc:wood\/(stripped_)?log\/|^minecraft:[a-z_]*_log$/.test(String($HReg.ITEMS.getKey(st0.getItem())))) haveLogs += st0.getCount()
    })
    if (haveLogs - Number(req.keep || 0) <= 0) throw 'no logs to pile'   // an empty log pile block just vanishes (a pit cell left empty caved in and lost pit 5)
    if (String(lv.getBlock(req.x, req.y, req.z).id) != 'tfc:log_pile') {
      if (!lst.isAir() && !lst.canBeReplaced()) throw 'that spot is not empty'
      if (!lv.getBlockState(lp.below()).isFaceSturdy(lv, lp.below(), rzhDir('up'))) throw 'needs solid ground under it'
      lv.setBlockAndUpdate(lp, $HReg.BLOCKS.getValue(new $HRL('tfc:log_pile')).defaultBlockState())
    }
    var lcap = lv.getBlockEntity(lp).getCapability($HCaps.ITEM_HANDLER, null).orElse(null)
    var lmoved = 0, srcs3 = []
    for (let i = 0; i < h.pack.getContainerSize(); i++) srcs3.push(h.pack.getItem(i))
    srcs3.push(h.getMainHandItem())
    var isLog = src => !src.isEmpty() && /^tfc:wood\/(stripped_)?log\/|^minecraft:[a-z_]*_log$/.test(String(src.getItem().builtInRegistryHolder().key().location()))
    var budget = -Number(req.keep || 0)   // keep: how many logs she holds back (for a kiln, say)
    srcs3.forEach(src => { if (isLog(src)) budget += src.getCount() })
    srcs3.forEach(src => {
      if (!isLog(src) || budget <= 0) return
      var mv = src.copy(); mv.setCount(Math.min(src.getCount(), budget)); var n0 = mv.getCount()
      for (let i = 0; i < lcap.getSlots() && !mv.isEmpty(); i++) mv = lcap.insertItem(i, mv, false)
      src.shrink(n0 - mv.getCount()); lmoved += n0 - mv.getCount(); budget -= n0 - mv.getCount()
    })
    h.swing($HHand.MAIN_HAND)
    return { moved: lmoved, now: rzhState(lv, req.x, req.y, req.z), pack: rzhPack(h) }
  }
  if (a == 'peek') {   // what is in a container she is looking at (a player sees this when they open it)
    var be0 = lv.getBlockEntity(new $HBlockPos(req.x, req.y, req.z))
    if (!be0) throw 'no container there'
    var cap0 = be0.getCapability($HCaps.ITEM_HANDLER, null).orElse(null)
    if (!cap0) throw 'not an item container'
    var sl = []
    for (let i = 0; i < cap0.getSlots(); i++) { var s0 = cap0.getStackInSlot(i), hc0 = s0.isEmpty() ? null : $HHeat.get(s0); sl.push(s0.isEmpty() ? null : rzhId(s0) + ' x' + s0.getCount() + (hc0 && hc0.getTemperature() > 1 ? ' @' + Math.round(hc0.getTemperature()) + 'C' : '')) }   // a player sees how hot things are on the tooltip
    return { slots: sl }
  }
  if (a == 'supported') {   // TFC's own answer: is the block at x y z held by a support (Support.isSupported), and what support data does a block there carry
    var SupC = Java.loadClass('net.dries007.tfc.util.Support'), sp9 = new $HBlockPos(req.x, req.y, req.z)
    var own = SupC.get(lv.getBlockState(sp9))
    return { held: SupC.isSupported(lv, sp9), block: rzpBlockId(lv, req.x, req.y, req.z), support: own ? { id: String(own.getId()), up: own.getSupportUp(), down: own.getSupportDown(), side: own.getSupportHorizontal() } : null }
  }
  if (a == 'cropfit' || a == 'pickseeds') {   // TFC farming sense: will this seed reach harvest at that field? (climate range vs hydration there and the temperature over the whole growing season ahead)
    var fx = req.fx != null ? Number(req.fx) : req.x, fy = req.fy != null ? Number(req.fy) : req.y, fz = req.fz != null ? Number(req.fz) : req.z
    var rep = rzhCropReport(lv, fx, fy, fz, req.ids)
    if (a == 'cropfit') return rep
    var good = [], bad = []
    Object.keys(rep.seeds).forEach(k => (rep.seeds[k].ok ? good : bad).push(k))
    var esc = s => s.replace(/[.*+?^${}()|[\]\\\/]/g, '\\$&')
    var hb = []   // seeds she already carries that will not make it go back to the store
    for (let i = 0; i < h.pack.getContainerSize(); i++) { var ps = h.pack.getItem(i); if (!ps.isEmpty() && rzhCropOf(ps) && bad.indexOf(rzhId(ps)) >= 0) hb.push(rzhId(ps)) }
    if (hb.length) try { rzhAct(server, Object.assign({}, req, { a: 'put', item: '~^(' + hb.map(esc).join('|') + ')$', n: 640 })) } catch (e) { }
    if (!good.length) return { moved: 0, fit: [], fitre: '~^\$none', unfit: bad.map(k => k + ': ' + rep.seeds[k].why), pack: rzhPack(h) }
    good.sort((p, q) => rep.seeds[q].score - rep.seeds[p].score)   // the soil's richest nutrient first (TFC crops feed on one each: rotate them)
    var r9 = { moved: 0 }
    try { r9 = rzhAct(server, Object.assign({}, req, { a: 'take', item: '~^(' + good.map(esc).join('|') + ')$' })) } catch (e) { r9 = { moved: 0, error: String(e) } }
    r9.fit = good; r9.fitre = '~^(' + good.map(esc).join('|') + ')$'; r9.unfit = bad.map(k => k + ': ' + rep.seeds[k].why)
    return r9
  }
  if (a == 'take' && !req._near) {   // nothing (or not that) at the spot: what's set down on the ground round it counts too (no chest since the fire: the store is a floor stash)
    var r0 = null; try { r0 = rzhAct(server, Object.assign({}, req, { _near: 1 })) } catch (e) { r0 = { err: String(e) } }
    if (r0 && !r0.err && r0.moved > 0) return r0
    var got8 = 0, want8 = req.n != null ? req.n : 64
    for (let dx = -3; dx <= 3 && got8 < want8; dx++) for (let dz = -3; dz <= 3 && got8 < want8; dz++) for (let dy = -1; dy <= 1 && got8 < want8; dy++) {
      if (!dx && !dz && !dy) continue
      var x8 = req.x + dx, y8 = req.y + dy, z8 = req.z + dz
      if (!/^tfc:(placed_item|wood\/chest|ceramic\/large_vessel)/.test(rzpBlockId(lv, x8, y8, z8))) continue
      if (Math.sqrt(Math.pow(h.getX() - x8 - 0.5, 2) + Math.pow(h.getY() + 1.5 - y8 - 0.5, 2) + Math.pow(h.getZ() - z8 - 0.5, 2)) > RZH_REACH) continue
      try { var r8 = rzhAct(server, Object.assign({}, req, { _near: 1, x: x8, y: y8, z: z8, n: want8 - got8 })); got8 += r8.moved || 0 } catch (e) { }
    }
    if (got8 > 0) return { moved: got8, pack: rzhPack(h), from: 'nearby' }
    if (r0 && r0.err) throw r0.err.replace(/^Error: /, '')
    return r0
  }
  if (a == 'take' || a == 'put') {
    rzhReach(h, req.x, req.y, req.z)
    var wall = rzhSeeBlock(lv, h, req.x, req.y, req.z)
    if (wall) throw 'cannot see ' + [req.x, req.y, req.z] + ': ' + wall.block + ' at ' + [wall.x, wall.y, wall.z] + ' is in the way; walk round to it'
    var be = lv.getBlockEntity(new $HBlockPos(req.x, req.y, req.z))
    if (!be) throw 'no container there'
    var cap = be.getCapability($HCaps.ITEM_HANDLER, req.face ? rzhDir(req.face) : null).orElse(null)   // face: the side she reaches in from (a firepit takes fuel from above)
    if (req.slot != null && cap) { var cap0 = cap, lo = req.slot, cnt = req.upto != null ? req.upto - req.slot + 1 : 1; cap = { getSlots: () => cnt, getStackInSlot: i => cap0.getStackInSlot(lo + i), extractItem: (i, n, sim) => cap0.extractItem(lo + i, n, sim), insertItem: (i, st, sim) => cap0.insertItem(lo + i, st, sim) } }   // slot (to upto): only those slots (a firepit's fuel is 0-3, its cooking slot 4)
    if (!cap) throw 'not an item container'
    var moved = 0, want = req.n != null ? req.n : 64, item = String(req.item)
    if (a == 'take' && rzpFree(h) == 0) rzhTidy(h)
    if (a == 'take') {
      for (let i = 0; i < cap.getSlots() && moved < want; i++) {
        var s = cap.getStackInSlot(i)
        if (s.isEmpty() || (item != '*' && !rzhMatch(s, item))) continue
        var sim = cap.extractItem(i, want - moved, true)
        if (sim.isEmpty() || !rzhRoom(h, sim)) continue   // no room in her hands or pack: a player can't take it either
        var ex = cap.extractItem(i, want - moved, false)
        moved += ex.getCount(); rzhAdd(h, ex)
      }
    } else {
      var srcs = []
      for (let i = 0; i < h.pack.getContainerSize(); i++) srcs.push(h.pack.getItem(i))
      srcs.push(h.getMainHandItem())
      for (let j = 0; j < srcs.length && moved < want; j++) {
        var src = srcs[j]
        if (src.isEmpty() || !rzhMatch(src, item)) continue
        var mv = src.copy(); mv.setCount(Math.min(want - moved, src.getCount()))
        var n0 = mv.getCount()
        for (let i = 0; i < cap.getSlots() && !mv.isEmpty(); i++) mv = cap.insertItem(i, mv, false)
        src.shrink(n0 - mv.getCount()); moved += n0 - mv.getCount()
      }
    }
    if (a == 'take' && moved == 0 && rzpFree(h) == 0) throw 'pack full: no room to take ' + item
    return { moved: moved, pack: rzhPack(h) }
  }
  if (a == 'craft') {
    var rm = server.getRecipeManager()
    // Milk 2026-12-10 "she doesn't need specifically basalt... it's just a preferred resource": a stone-tool recipe of one rock family is
    // swapped for the family of the loose rock she actually carries (basalt first when she has it)
    var rcm = String(req.recipe).match(/^(tfc:(rock_knapping\/[a-z_]+?|crafting\/stone\/[a-z_]+?)_)(igneous_extrusive|igneous_intrusive|sedimentary|metamorphic)$/)
    if (rcm) { var fam = rzhRockFamilies(h); if (fam.length && fam.indexOf(rcm[3]) < 0) req.recipe = rcm[1] + fam[0] }
    var rec = rm.byKey(new $HRL(String(req.recipe))).orElse(null)
    if (!rec) throw 'no recipe ' + req.recipe
    var times = req.times || 1, made = []
    for (let t2 = 0; t2 < times; t2++) {
      var ings = rec.getIngredients(), need = []
      // knapping-style recipes have no grid ingredients: the knapping type says how much must be held and how much is used up
      if (ings.isEmpty() && rec.getKnappingType) {
        var kt = rec.getKnappingType(), inp = kt.inputItem()
        var rig = rec.getIngredient ? rec.getIngredient() : null
        var ki = rig && !rig.isEmpty() ? rig : inp.ingredient()
        need.push({ ing: ki, n: kt.amountToConsume(), hold: inp.count() })
      } else ings.forEach(ig => { if (!ig.isEmpty()) need.push({ ing: ig, n: 1 }) })
      if (t2 == 0 && !(ings.isEmpty())) {   // a grid bigger than 2x2 needs a crafting table within reach, as it does for a player
        var big = rec.getWidth ? (rec.getWidth() > 2 || rec.getHeight() > 2) : need.length > 4
        if (big && !rzhNear(lv, h, /crafting_table|workbench/, 5)) throw 'needs a crafting table within reach (3x3 recipe)'
      }
      // match against the pack (and hand): each need takes from the first stack that fits
      var plan = [], used = {}
      var stacks = []
      for (let i = 0; i < h.pack.getContainerSize(); i++) stacks.push(h.pack.getItem(i))
      stacks.push(h.getMainHandItem())
      var okAll = true
      need.forEach(nd => {
        var left = nd.n
        stacks.forEach((s, si) => {
          if (left <= 0 || s.isEmpty() || !nd.ing.test(s)) return
          var free = s.getCount() - (used[si] || 0)
          if (free <= 0) return
          var k = Math.min(free, left); used[si] = (used[si] || 0) + k; left -= k
        })
        if (left > 0) okAll = false
        if (nd.hold) { var have = 0; stacks.forEach(s => { if (!s.isEmpty() && nd.ing.test(s)) have += s.getCount() }); if (have < nd.hold) okAll = false }
      })
      if (!okAll) { if (!made.length) throw 'missing ingredients for ' + req.recipe; break }
      // a player can't take the result out of the grid with nowhere to put it: no crafting into a full pack
      var out0 = rec.getResultItem(server.registryAccess()), room = h.getMainHandItem().isEmpty() || h.pack.canAddItem(out0)
      Object.keys(used).forEach(si => { if (stacks[si].getCount() == used[si] && !stacks[si].isDamageableItem() && !(stacks[si].getItem().hasCraftingRemainingItem && stacks[si].getItem().hasCraftingRemainingItem(stacks[si]))) room = true })
      if (!room) { if (!made.length) throw 'no room in her pack for ' + rzhStack(out0) + ': put something away first'; break }
      // 2026-12-11: a saw went into a round of supports and never came out. TFC's tool recipes (damage_inputs_*) wear the tool by one
      // use and hand it back; that lives in the recipe, not the item, so it is done here the way the crafting grid does it.
      var wears = /DamageInput/.test(String(rec.getClass().getName()))
      Object.keys(used).forEach(si => {
        var s = stacks[si]
        if (wears && s.isDamageableItem()) { if (s.hurt(1, lv.getRandom(), null)) s.shrink(1); return }
        if (s.isDamageableItem() && s.getItem().hasCraftingRemainingItem && s.getItem().hasCraftingRemainingItem(s)) {
          var rem = s.getItem().getCraftingRemainingItem(s)
          stacks[si].shrink(used[si]); if (!rem.isEmpty()) rzhAdd(h, rem)
        } else stacks[si].shrink(used[si])
      })
      var out = rec.getResultItem(server.registryAccess()).copy()
      made.push(rzhStack(out)); rzhAdd(h, out)
    }
    return { made: made, pack: rzhPack(h), hand: rzhStack(h.getMainHandItem()) }
  }
  throw 'unknown hearth action ' + a
}

// Hook into the bridge's op dispatcher (zz_rz_bridge.js loads first, alphabetically).
var rzhBaseOp = rzbOp
rzbOp = function (server, req) {
  if (String(req.op) != 'hearth') return rzhBaseOp(server, req)
  var res, h = null
  var q = {}   // plain JS copy: JSON numbers arrive as Java LazilyParsedNumber, which Java methods won't take
  ;['a', 'h', 'dim', 'item', 'face', 'against', 'recipe', 'owner', 'sneak', 'skill', 'vars', 'keep', 'bp', 'only', 're', 'half', 'rooms', 'style', 'front', 'entry', 'upgrade', 'board'].forEach(k => { if (req[k] != null) q[k] = String(req[k]) })
  ;['x', 'y', 'z', 'x1', 'y1', 'z1', 'x2', 'y2', 'z2', 'n', 'r', 'ticks', 'slot', 'times', 'speed', 'rot', 'limit', 'aimy', 'upto'].forEach(k => { if (req[k] != null) q[k] = Number(String(req[k])) })
  req = q
  try { res = rzhAct(server, req); try { h = rzhGet(server, req) } catch (e2) {} } catch (e) { res = { error: String(e) } }
  rzhRecord(server, h, req, res)
  return res
}

// Jobs tick every tick (digging needs it); the walking watch below keeps its 10-tick rhythm.
ServerEvents.tick(rzLagT('tick1@1711', event => {
  var server = event.server
  Object.keys(rzhJobs).forEach(id => {
    var job = rzhJobs[id]
    if (!job || ['walking', 'digging', 'looking', 'pickup', 'approach', 'working', 'clearing', 'chasing'].indexOf(job.state) < 0) return
    var e = server.overworld().getEntity($HUUID.fromString(id))
    if (!e) return
    try { rzhJobTick(server, e, job) } catch (err) { job.state = 'error'; rzhPing(server, e, job, 'error: ' + err) }
  })
}))

// Walking watch: arrived / stuck.
ServerEvents.tick(rzLagT('tick2@1723', event => {
  var server = event.server
  if (server.tickCount % 10 != 0) return
  Object.keys(rzhWalk).forEach(id => {
    var w = rzhWalk[id]
    if (w.state != 'walking') return
    var e = server.overworld().getEntity($HUUID.fromString(id))
    if (!e) { w.state = 'lost'; return }
    var d = Math.sqrt(Math.pow(e.getX() - w.x - 0.5, 2) + Math.pow(e.getZ() - w.z - 0.5, 2))
    if (d < 1.5 && Math.abs(e.getY() - w.y) < 2) { w.state = 'arrived'; return }
    var moved = Math.abs(e.getX() - w.last[0]) + Math.abs(e.getZ() - w.last[1])
    w.last = [e.getX(), e.getZ()]
    if (moved < 0.05) w.still++; else w.still = 0
    if (w.still == 3 && e.level) rzhUnwedge(e.level, e)   // not moving although she means to: icicles at her head, or a shoulder in a wall
    if (e.getNavigation().isDone()) w.state = d < 3 ? 'arrived' : 'stopped ' + d.toFixed(1) + ' away'
    else if (w.still > 12) { w.state = 'stuck ' + d.toFixed(1) + ' away'; e.getNavigation().stop() }
    else if (d < 3.5 && server.tickCount - w.since > 400) { w.state = 'arrived'; e.getNavigation().stop() }   // near enough: others are standing on the spot
    else if (server.tickCount - w.since > 1800) { w.state = 'stuck ' + d.toFixed(1) + ' away (90 s)'; e.getNavigation().stop() }   // 2026-12-08: five jostled at the store door for 20 min, never quite still
  })
}))

// Doors (Milk 2026-12-07: once her front door was hung she could not get back into her own house): she paths
// through wooden doors like a villager, opens one as she reaches it and shuts it again once she is through.
let rzhDoorsOpened = {}
function rzhDoorNav(h) { try { var nav = h.getNavigation(); nav.setCanOpenDoors(true); nav.getNodeEvaluator().setCanOpenDoors(true); nav.getNodeEvaluator().setCanPassDoors(true) } catch (e) { } }
function rzhDoorSet(lv, h, pos, open) {
  var st = lv.getBlockState(pos)
  if (!/_door$/.test(String(st.getBlock().getId ? st.getBlock().getId() : st.getBlock()))) { try { if (!/door/i.test(String(st.getBlock().getClass().getName()))) return false } catch (e) { return false } }
  try { st.getBlock().setOpen(h, lv, st, pos, open); return true } catch (e) { }
  return false
}
ServerEvents.tick(rzLagT('tick3@1752', event => {
  var server = event.server
  if (server.tickCount % 2 != 0) return
  var ids = {}
  Object.keys(rzhJobs).forEach(i => ids[i] = 1); Object.keys(rzhWalk).forEach(i => { if (rzhWalk[i].state == 'walking') ids[i] = 1 })
  Object.keys(rzhDoorsOpened).forEach(i => ids[i] = 1)
  Object.keys(ids).forEach(id => {
    var h = server.overworld().getEntity($HUUID.fromString(id))
    if (!h || !h.isAlive()) return
    var lv = h.level, opened = rzhDoorsOpened[id] || (rzhDoorsOpened[id] = {})
    rzhDoorNav(h)
    // open a shut door within reach (feet or head height, on her way)
    var bx = Math.floor(h.getX()), by = Math.floor(h.getY()), bz = Math.floor(h.getZ())
    if (!h.getNavigation().isDone()) for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      var p = new $HBlockPos(bx + dx, by, bz + dz), st = lv.getBlockState(p)
      if (!st.hasProperty || String(st.getBlock().getDescriptionId()).indexOf('door') < 0 || /trapdoor/.test(String(st.getBlock().getDescriptionId()))) continue
      var ox = bx + dx + 0.5 - h.getX(), oz = bz + dz + 0.5 - h.getZ()
      if (ox * ox + oz * oz > 2.0) continue
      try { if (String(st.getValue(Java.loadClass('net.minecraft.world.level.block.DoorBlock').OPEN)) == 'true') continue } catch (e) { continue }
      if (rzhDoorSet(lv, h, p, true)) { opened[p.getX() + ',' + p.getY() + ',' + p.getZ()] = server.tickCount; h.swing($HHand.MAIN_HAND) }
    }
    // shut the ones she opened once she is through
    Object.keys(opened).forEach(k => {
      var c = k.split(',').map(Number), ox = c[0] + 0.5 - h.getX(), oz = c[2] + 0.5 - h.getZ()
      if (ox * ox + oz * oz < 6.25 && server.tickCount - opened[k] < 400) return
      rzhDoorSet(lv, h, new $HBlockPos(c[0], c[1], c[2]), false); delete opened[k]
    })
    if (!Object.keys(opened).length && !rzhJobs[id] && !(rzhWalk[id] && rzhWalk[id].state == 'walking')) delete rzhDoorsOpened[id]
  })
}))

var rzhAlight = {}
// Off the fire: anyone who feels heat underfoot steps off it, as a player would (checked every half second).
ServerEvents.tick(rzLagT('tick4@1784', event => {
  var server = event.server
  if (server.tickCount % 10 != 3) return
  var ids = {}
  Object.keys(rzhJobs).forEach(i => ids[i] = 1); Object.keys(rzpPlans).forEach(i => ids[i] = 1)
  try { Object.keys(rzcBoards).forEach(bn => { var bd = rzcBoards[bn].data; if (bd && bd.members) Object.keys(bd.members).forEach(i => ids[i] = 1) }) } catch (e) { }
  var lv = server.overworld()
  Object.keys(ids).forEach(id => {
    try {
      var h = lv.getEntity($HUUID.fromString(id)); if (!h || !h.isAlive()) return
      var bx = Math.floor(h.getX()), bz = Math.floor(h.getZ())
      if (h.isInWall()) { try { rzhUnwedge(lv, h); console.info('[rzhearth] ' + h.getName().getString() + ' climbed out of a wall') } catch (e) { } }   // Kohaku suffocated digging roots out from under herself
      var hotHere = rzhHotAt(lv, bx, h.getY(), bz)
      if (!hotHere) { var hw = h.getBbWidth() / 2; [[-hw, -hw], [-hw, hw], [hw, -hw], [hw, hw]].forEach(o => { var cx = Math.floor(h.getX() + o[0]), cz = Math.floor(h.getZ() + o[1]); if (!hotHere && (cx != bx || cz != bz)) for (let yy = Math.floor(h.getY()); yy <= Math.floor(h.getY()) + 1 && !hotHere; yy++) { var fb = rzpBlockId(lv, cx, yy, cz); if (/^minecraft:(fire|soul_fire|lava)$/.test(fb)) hotHere = fb } }) }   // only real flames count for a shoulder (a cold kiln or firepit beside her is fine)   // 2026-12-08 Shiro burned twice standing in a cool column with her shoulder in the kiln fire next to it
      if (h.isOnFire() && !hotHere) {   // Kaede burned to death walking home alight from the kiln: stop, drop and roll
        rzhAlight[id] = (rzhAlight[id] || 0) + 1
        if (rzhAlight[id] >= 6) { h.clearFire(); rzhAlight[id] = 0; console.info('[rzhearth] ' + h.getName().getString() + ' rolled the flames out') }
        return
      }
      if (h.isOnFire() && h.getHealth() < h.getMaxHealth() * 0.5) { h.clearFire(); console.info('[rzhearth] ' + h.getName().getString() + ' beat the flames out (half health)') }   // 2026-12-08 Kaede burned to death a second time in a hot spot with no cool cell to step to
      rzhAlight[id] = 0
      if (!hotHere && !h.isOnFire()) return
      if (!hotHere) return
      var cs = rzhCoolSpot(lv, bx, h.getY(), bz, h.getX() + h.getLookAngle().x() * -2, h.getZ() + h.getLookAngle().z() * -2)
      if (!cs) {   // nowhere cool to step: stamp out a grass fire at her feet, as a player would
        for (let ox = -1; ox <= 1; ox++) for (let oz = -1; oz <= 1; oz++) for (let oy = 0; oy <= 1; oy++) { var fpz = new $HBlockPos(bx + ox, Math.floor(h.getY()) + oy, bz + oz); if (/^minecraft:(soul_)?fire$/.test(String($HReg.BLOCKS.getKey(lv.getBlockState(fpz).getBlock())))) lv.removeBlock(fpz, false) }
        return
      }
      var gy = Math.floor(h.getY()) + 1
      while (gy > Math.floor(h.getY()) - 3 && lv.getBlockState(new $HBlockPos(cs.x, gy - 1, cs.z)).getCollisionShape(lv, new $HBlockPos(cs.x, gy - 1, cs.z)).isEmpty()) gy--
      h.getNavigation().stop(); h.setPos(cs.x + 0.5, gy, cs.z + 0.5)
      console.info('[rzhearth] ' + h.getName().getString() + ' stepped off a hot block at ' + [bx, Math.floor(h.getY()), bz])
    } catch (e) { }
  })
}))

// Mending: a well-fed player heals over time; so does she (mobs don't, so every burn and bite used to stack until she died).
// 1 hp every 4 s once nothing has hurt her for 10 s.
let rzhHurtAt = {}, rzhHpWas = {}
ServerEvents.tick(rzLagT('tick5@1810', event => {
  var server = event.server
  if (server.tickCount % 80 != 0) return
  var ids = {}
  if (rzhLast) ids[rzhLast] = 1
  Object.keys(rzhJobs).forEach(i => ids[i] = 1); Object.keys(rzpPlans).forEach(i => ids[i] = 1)
  try { Object.keys(rzcBoards).forEach(bn => { var bd = rzcBoards[bn].data; if (bd && bd.members) Object.keys(bd.members).forEach(i => ids[i] = 1) }) } catch (e) { }
  Object.keys(ids).forEach(id => {
    var h = server.overworld().getEntity($HUUID.fromString(id))
    if (!h || !h.isAlive()) return
    var hp = h.getHealth()
    if (rzhHpWas[id] != null && hp < rzhHpWas[id]) rzhHurtAt[id] = server.tickCount
    if (hp < h.getMaxHealth() && !h.isOnFire() && server.tickCount - (rzhHurtAt[id] || 0) >= 200) h.heal(1)
    rzhHpWas[id] = h.getHealth()
  })
}))

// ===================== plans (skills as data) =====================
// Hearth plans: she runs a skill (a list of steps, as DATA in rz_teach/skills.json) on her own, chaining
// her primitive actions (journey, dig, pickup, logpile, take, place, use...) and finding her own targets.
// Nothing here is a rule about WHAT to do: the steps come from the skills file, which practice and
// teaching rewrite. This file only knows how to read steps and how to look at the world.
//
// Step forms (any step may carry "note" for the log and "try": true to carry on past a failure):
//   {"do": "<action>", ...args}            one of her actions; "$v" / "$v.x" read variables
//   {"find": "<finder>", "as": "v", ...}   look around; sets $v, or fails (then "else" steps run if given)
//   {"skill": "<name>", "with": {...}}     run another skill, then come back
//   {"repeat": n, "steps": [...]}          (stops early on "break")
//   {"if": {cond}, "then": [...], "else": [...]}
//   {"wait": ticks}
//   {"break": true}                        leave the innermost repeat
//   {"set": "v", "to": value}
//   {"fail": "why"}                        give up and ping 'stuck: why'
// Conditions: {"has": {"item": re, "n": k}}, {"free": k}, {"not": cond}, {"found": "v"}
// Finders: tree (big trunk base), block, item (lying on the ground), spot (free ground for a pile or
//   a placed item), holes (2x1 pit cells sunk in solid ground), container (nearest of a block id),
//   home (her anchor / camp).

let rzpPlans = {}

var RZP_EXTRA_SKILLS = ['rz_teach/yokai_skills.json']   // more step-language skills (same shape: { skills: {...} }), merged over skills.json
var rzpSkillsMemo = { at: 0, v: null }
function rzpSkills() {   // read and normalised at most every 5 min (every plan start re-read and re-normalised the whole 150 KB file: heartbeat lag)
  var now = Date.now()
  if (rzpSkillsMemo.v && now - rzpSkillsMemo.at < 300000) return rzpSkillsMemo.v   // 5 min: the 30 s re-read was a 110 ms hitch each time
  rzpSkillsMemo = { at: now, v: rzpNorm(rzpSkills0()) }
  return rzpSkillsMemo.v
}
function rzpSkills0() {
  var d = JsonIO.read('rz_teach/skills.json'), out = d && d.skills ? d.skills : {}
  RZP_EXTRA_SKILLS.forEach(f => { try { var e = JsonIO.read(f); if (e && e.skills) { out = rzpNorm(out); var en = rzpNorm(e.skills); Object.keys(en).forEach(k => out[k] = en[k]) } } catch (er) { } })
  return out
}

function rzpVal(plan, v) {   // "$name" / "$name.x" -> variable; numbers stay numbers; arrays/objects resolve inside (all plain JS after rzpNorm)
  if (v == null) return v
  if (typeof v == 'string') {
    if (v.charAt(0) != '$') return v
    var am = /^(\$[\w.]+)([+-]\d+)$/.exec(v); if (am) { var bv = rzpVal(plan, am[1]); return bv == null ? bv : Number(bv) + Number(am[2]) }   // "$at.x+2": an offset from a place
    var parts = v.substring(1).split('.'), cur = plan.vars[parts[0]]
    for (let i = 1; i < parts.length && cur != null; i++) cur = cur[parts[i]]
    return cur
  }
  if (typeof v != 'object') return v
  if (Array.isArray(v)) return v.map(x => rzpVal(plan, x))
  var o = {}
  Object.keys(v).forEach(k => { o[k] = rzpVal(plan, v[k]) })
  return o
}

function rzpNorm(v) {   // JSON from JsonIO arrives as Java maps/lists/numbers: make it plain JS once
  if (v == null) return null
  var t = typeof v
  if (t == 'number' || t == 'boolean' || t == 'string') return v
  if (Array.isArray(v)) return v.map(rzpNorm)
  var cls = v.getClass ? String(v.getClass().getName()) : ''
  if (/Number|Double|Integer|Long|Float|Short|Byte/.test(cls)) return Number(String(v))
  if (/Boolean/.test(cls)) return String(v) == 'true'
  if (/String|Char/.test(cls)) return String(v)
  if (/List|Array/.test(cls)) { var a = []; for (let i = 0; i < v.size(); i++) a.push(rzpNorm(v.get(i))); return a }
  if (/Map/.test(cls)) { var o = {}, ks = v.keySet().toArray(); for (let i = 0; i < ks.length; i++) o[String(ks[i])] = rzpNorm(v.get(ks[i])); return o }
  if (cls) return String(v)
  var o2 = {}
  Object.keys(v).forEach(k => { o2[k] = rzpNorm(v[k]) })
  return o2
}

function rzpCount(h, re) {   // how many of an item (id regex) she carries, hand included
  var rx = new RegExp(re), n = 0
  var add = s => { if (!s.isEmpty() && rx.test(rzhId(s))) n += s.getCount() }
  add(h.getMainHandItem())
  for (let i = 0; i < h.pack.getContainerSize(); i++) add(h.pack.getItem(i))
  return n
}

function rzpFree(h) {
  var n = h.getMainHandItem().isEmpty() ? 1 : 0
  for (let i = 0; i < h.pack.getContainerSize(); i++) if (h.pack.getItem(i).isEmpty()) n++
  return n
}

function rzpCond(plan, h, c) {
  c = rzpVal(plan, c)
  if (c.not) return !rzpCond(plan, h, c.not)
  if (c.and) { for (let i = 0; i < c.and.length; i++) if (!rzpCond(plan, h, c.and[i])) return false; return true }
  if (c.or) { for (let i = 0; i < c.or.length; i++) if (rzpCond(plan, h, c.or[i])) return true; return false }
  if (c.has) return rzpCount(h, c.has.item) >= (c.has.n || 1)
  if (c.free != null) return rzpFree(h) >= c.free
  if (c.did) return new RegExp(c.did).test(String(plan.vars._did || ''))   // how the action just before came out ('nothing castable', 'still molten')
  if (c.last) return new RegExp(c.last).test(String(plan.vars._last || ''))   // how the last job ended ('^built', 'needs .*log')
  if (c.found) return plan.vars[c.found] != null
  if (c.walking != null) { var cw = rzhWalk[String(h.uuid)]; return !!(cw && cw.state == 'walking') == !!c.walking }   // a short walk ('goto') still under way
  if (c.is) return new RegExp(c.is.re).test(rzpBlockId(h.level, c.is.x, c.is.y, c.is.z))
  if (c.prop) return String(rzpProp(h.level, c.prop.x, c.prop.y, c.prop.z, c.prop.k)) == String(c.prop.v)   // a block state property: a lit fire, an open door   // what block is at x,y,z
  if (c.metal != null) {   // 2026-12-08: she carries a vessel already holding this many mB of metal (a cooled melt to fire again)
    var mfound = false, mchk = st => { if (mfound || st.isEmpty()) return; try { var tg = null; try { tg = st.getTag() } catch (e1) { tg = st.nbt }; if (!tg) return; var al = tg.getCompound('alloy'); if (al && al.getInt('totalUnits') >= Number(c.metal)) mfound = true } catch (e) { } }
    mchk(h.getMainHandItem()); for (let i = 0; i < h.pack.getContainerSize(); i++) mchk(h.pack.getItem(i))
    return mfound
  }
  if (c.empty) {   // 2026-12-08: a container (a placed_item, a pit kiln) holding nothing; emptied kiln pits stay as empty placed_items
    var eb = h.level.getBlockEntity(new $HBlockPos(c.empty.x, c.empty.y, c.empty.z)), ecap = eb ? eb.getCapability($HCaps.ITEM_HANDLER, null).orElse(null) : null
    if (!ecap) return true
    for (let i = 0; i < ecap.getSlots(); i++) if (!ecap.getStackInSlot(i).isEmpty()) return false
    return true
  }
  if (c.hot) {   // something in a container (a forge, a kiln) has reached c.hot.c degrees: what a player reads off the tooltip
    var hb = h.level.getBlockEntity(new $HBlockPos(c.hot.x, c.hot.y, c.hot.z)), hcap = hb ? hb.getCapability($HCaps.ITEM_HANDLER, null).orElse(null) : null
    if (!hcap) return false
    for (let i = 0; i < hcap.getSlots(); i++) { var hs = hcap.getStackInSlot(i); if (hs.isEmpty() || !new RegExp(c.hot.item).test(rzhId(hs))) continue; var hh = $HHeat.get(hs); if (hh && hh.getTemperature() >= Number(c.hot.c)) return true }
    return false
  }
  return true
}

// ---- finders: how she looks at the world ----
var $HLightBlock = Java.loadClass('net.minecraft.world.level.LightLayer').BLOCK
var rzhIdOf = new (Java.loadClass('java.util.IdentityHashMap'))()
function rzhBid(b) { var s = rzhIdOf.get(b); if (s == null) { s = String($HReg.BLOCKS.getKey(b)); rzhIdOf.put(b, s) } return String(s) }   // block -> id, looked up once per block type
function rzpBlockId(lv, x, y, z) { return rzhBid(lv.getBlockState(new $HBlockPos(x, y, z)).getBlock()) }
var rzhRipeOf = new (Java.loadClass('java.util.IdentityHashMap'))()
function rzhSecHas(lv, x, y, z, rb, memo) {   // could the 16x16x16 section holding x,y,z contain a block matching rb? (its palette says; most don't, so most of a search is skipped)
  var k = (x >> 4) + ',' + (y >> 4) + ',' + (z >> 4)
  if (memo[k] != null) return memo[k]
  var v = true
  try {
    var ch = lv.getChunk(x >> 4, z >> 4), si = lv.getSectionIndex(y), secs = ch.getSections()
    if (si < 0 || si >= secs.length) v = false
    else { var sec = secs[si]; v = !sec.hasOnlyAir() && sec.getStates().maybeHas(st => rb.test(rzhBid(st.getBlock()))) }
  } catch (e) { v = true }
  memo[k] = v; return v
}
var rzhRings = {}
function rzhRing(r) {   // the columns within r, nearest first: a search can stop once the next column is further than what it already found
  if (rzhRings[r]) return rzhRings[r]
  var a = []
  for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) a.push([dx, dz, dx * dx + dz * dz])
  a.sort((p, q) => p[2] - q[2]); rzhRings[r] = a; return a
}
function rzpProp(lv, x, y, z, k) { var p = lv.getBlock(x, y, z).properties; return p && p[k] != null ? String(p[k]) : null }
function rzpSolidGround(id) { return /^tfc:(dirt|grass|rock\/raw|rock\/hardened|clay|clay_grass|sand|gravel)\//.test(id) || /^tfc:(dirt|grass)\//.test(id) }
function rzpBare(lv, x, y, z) { var id = rzpBlockId(lv, x, y + 1, z); return id == 'minecraft:air' || /water|plant\//.test(id) }   // lies open: air or water on top (river gravel)
function rzpOpen(id) { return id == 'minecraft:air' || /snow|plant\/|sapling|fire|grass\[|tall_grass|minecraft:short_grass/.test(id) }

function rzpRipe(lv, x, y, z) {   // a crop or fruit at the last stage of its 'age'
  var st = lv.getBlockState(new $HBlockPos(x, y, z)), known = rzhRipeOf.get(st)
  if (known != null) return known == true
  var res = rzpRipe0(st); rzhRipeOf.put(st, res); return res
}
function rzpRipe0(st) {
  var ps = st.getProperties().toArray()
  for (let i = 0; i < ps.length; i++) {
    var p = ps[i]; if (String(p.getName()) == 'lifecycle') return String(st.getValue(p)) == 'fruiting'   // TFC berry bushes
    if (String(p.getName()) != 'age') continue
    var vals = p.getPossibleValues().toArray(), mx = 0
    for (let j = 0; j < vals.length; j++) mx = Math.max(mx, Number(String(vals[j])))
    return Number(String(st.getValue(p))) >= mx
  }
  return false
}

var RZP_MORE = { more: true }
function rzpFind(plan, h, f, ref) {   // ref (the plan step): the search may be spread over several ticks, RZP_MORE until it is done (one big search used to stall the server ~1 s)
  var lv = h.level, bp = h.blockPosition(), r = f.r || 16
  var sc = ref && plan._scan && plan._scan.ref === ref ? plan._scan : null
  if (sc) bp = sc.bp
  var cx = f.near ? f.near.x : bp.getX(), cz = f.near ? f.near.z : bp.getZ(), cy = f.near && f.near.y != null ? f.near.y : bp.getY()
  var best = sc ? sc.best : null, bd = sc ? sc.bd : 1e18, ri0 = sc ? sc.ri : 0, cols = 0, BUDGET = 150
  var pause = (ri, memo) => { plan._scan = { ref: ref, bp: bp, best: best, bd: bd, ri: ri, memo: memo }; return RZP_MORE }
  if (ref && !sc) plan._scan = null
  var keep = (p, d) => { if (d < bd) { bd = d; best = p } }
  var skip = plan.vars._skip || {}
  if (f.find == 'tree') {   // a trunk base: a thick branch block standing on roots or soil; young thin trees are left to grow
    var minR = f.min || 8, rx = new RegExp(f.re || '^dttfc:.*_branch$'), rgt = rzhRing(r), tmemo = sc ? sc.memo : {}
    for (let ri = ri0; ri < rgt.length; ri++) { var dx = rgt[ri][0], dz = rgt[ri][1]; if (rgt[ri][2] > bd) break; if (ref && ++cols > BUDGET) return pause(ri, tmemo); for (let dy = -10; dy <= 10; dy++) {   // spread over ticks, nearest first, skipping sections with no branch (a 64-wide search froze the server 1-4.5 s, 2026-12-08)
      var x = cx + dx, y = cy + dy, z = cz + dz
      if (!rzhSecHas(lv, x, y, z, rx, tmemo)) continue
      if (skip[x + ',' + y + ',' + z]) continue
      var id = rzpBlockId(lv, x, y, z)
      if (!rx.test(id)) continue
      var below = rzpBlockId(lv, x, y - 1, z)
      if (!/root|rooty|dirt|grass/.test(below) || /branch/.test(below)) continue
      var rad = Number(rzpProp(lv, x, y, z, 'radius') || 0)
      if (rad < minR) continue
      keep({ x: x, y: y, z: z, radius: rad }, dx * dx + dz * dz)
    } }
  } else if (f.find == 'block' || f.find == 'container') {
    var rb = new RegExp(f.re), rg = rzhRing(r), smemo = sc ? sc.memo : {}
    for (let ri = ri0; ri < rg.length; ri++) { var dx = rg[ri][0], dz = rg[ri][1]; if (rg[ri][2] > bd) break; if (ref && ++cols > BUDGET) return pause(ri, smemo); for (let dy = -(f.dy || 6); dy <= (f.dy || 6); dy++) {
      var x2 = cx + dx, y2 = cy + dy, z2 = cz + dz
      if (!rzhSecHas(lv, x2, y2, z2, rb, smemo)) continue
      if (skip[x2 + ',' + y2 + ',' + z2]) continue
      if (f.away && Math.abs(x2 - f.away.x) <= (f.d || 3) && Math.abs(z2 - f.away.z) <= (f.d || 3)) continue
      if (f.bare && !rzpBare(lv, x2, y2, z2)) continue
      if (f.top && !rzpOpen(rzpBlockId(lv, x2, y2 + 1, z2))) continue   // only blocks with open air on top (surface soil, not what holds a wall)
      if (f.except && f.except.some(e => e && e.z == z2 && (e.y == y2 || e.y == null) && (e.x == x2 || e.x2 == x2))) continue
      var id2 = rzpBlockId(lv, x2, y2, z2)
      if (id2 == 'minecraft:air' || !rb.test(id2)) continue
      if (f.ripe && !rzpRipe(lv, x2, y2, z2)) continue
      if (f.orphan) {   // roots left from a felled tree: no trunk or branch stands over or beside them any more
        var stands = false
        for (let ox = -2; ox <= 2 && !stands; ox++) for (let oz = -2; oz <= 2 && !stands; oz++) for (let oy = 0; oy <= 6 && !stands; oy++) if (/_branch$|trunk/.test(rzpBlockId(lv, x2 + ox, y2 + oy, z2 + oz))) stands = true
        if (stands) continue
      }   // only what is ready to pick (age at its top)
      if (f.count || f.holds) {   // a log pile with something in it, a store holding logs ('holds' = item regex): ask the block entity
        var be = lv.getBlockEntity(new $HBlockPos(x2, y2, z2)), cap = be ? be.getCapability($HCaps.ITEM_HANDLER, null).orElse(null) : null, n = 0, rh = f.holds ? new RegExp(f.holds) : null
        if (cap) for (let i = 0; i < cap.getSlots(); i++) { var cs = cap.getStackInSlot(i); if (!cs.isEmpty() && (!rh || rh.test(rzhId(cs)))) n += cs.getCount() }
        if (n < (f.count || 1)) continue
      }
      keep({ x: x2, y: y2, z: z2, id: id2 }, dx * dx + dz * dz + 4 * dy * dy)
    } }
  } else if (f.find == 'item') {
    var ri = new RegExp(f.re)
    var box = new $HAABB(cx - r, cy - 8, cz - r, cx + r + 1, cy + 8, cz + r + 1)
    lv.getEntitiesOfClass($HItemEntity, box).forEach(it => {
      if (!ri.test(rzhId(it.getItem()))) return
      var d = Math.pow(it.getX() - cx, 2) + Math.pow(it.getZ() - cz, 2)
      keep({ x: Math.floor(it.getX()), y: Math.floor(it.getY()), z: Math.floor(it.getZ()), n: it.getItem().getCount() }, d)
    })
  } else if (f.find == 'spot') {   // free ground: the block is open, the one under it is solid soil or rock, not water
    var rs = rzhRing(r)
    for (let ri = ri0; ri < rs.length; ri++) { var dx = rs[ri][0], dz = rs[ri][1]; if (rs[ri][2] > bd) break; if (ref && ++cols > BUDGET) return pause(ri, {}); for (let dy = -4; dy <= 4; dy++) {
      var x3 = cx + dx, y3 = cy + dy, z3 = cz + dz
      if (skip[x3 + ',' + y3 + ',' + z3] || (dx == 0 && dz == 0 && !f.here)) continue
      var at = rzpBlockId(lv, x3, y3, z3), under = rzpBlockId(lv, x3, y3 - 1, z3)
      if (!(at == 'minecraft:air' || /snow|plant\//.test(at)) || !rzpSolidGround(under)) continue
      if (Math.abs(bp.getX() - x3) < 1 && Math.abs(bp.getZ() - z3) < 1) continue   // not where she stands
      if (f.dark != null && lv.getBrightness($HLightBlock, new $HBlockPos(x3, y3, z3)) >= f.dark) continue   // only where no lamp reaches yet
      if (f.away && Math.abs(x3 - f.away.x) <= (f.d || 3) && Math.abs(z3 - f.away.z) <= (f.d || 3)) continue
      if (f.dark != null) {   // a lamp spot: not beside a kiln, a set-down item or a box (2026-12-08: a torch by the kiln blocked the unload)
        var near = false
        for (let ox = -2; ox <= 2 && !near; ox++) for (let oz = -2; oz <= 2 && !near; oz++) for (let oy = -2; oy <= 1 && !near; oy++) if (/pit_kiln|placed_item|chest|vessel|barrel|firepit|log_pile/.test(rzpBlockId(lv, x3 + ox, y3 + oy, z3 + oz))) near = true
        if (near) continue
      }
      if (f.safe) {   // a fire spot (Milk 2026-12-08: the first fire sat by the store, burned the chest and kept lighting logs): nothing that burns within 2 sideways or 3 up, no store or wood pile within 6
        var burn = false
        for (let ox = -2; ox <= 2 && !burn; ox++) for (let oz = -2; oz <= 2 && !burn; oz++) for (let oy = -1; oy <= 3 && !burn; oy++) if (RZH_BURNS.test(rzpBlockId(lv, x3 + ox, y3 + oy, z3 + oz))) burn = true
        if (burn) continue
        for (let ox = -6; ox <= 6 && !burn; ox++) for (let oz = -6; oz <= 6 && !burn; oz++) for (let oy = -1; oy <= 2 && !burn; oy++) if (RZH_KEEPAWAY.test(rzpBlockId(lv, x3 + ox, y3 + oy, z3 + oz))) burn = true
        if (burn) continue
        if ((f.avoid || []).some(q => q && Math.abs(q.x - x3) <= 6 && Math.abs(q.z - z3) <= 6)) continue
      }
      keep({ x: x3, y: y3, z: z3, gy: y3 - 1 }, dx * dx + dz * dz + 9 * dy * dy)
    } }
  } else if (f.find == 'holes') {   // two side-by-side ground cells whose sides and floors are solid soil/rock: dig them, they become the pit
    var top = (x, z) => { for (let y = cy + 4; y >= cy - 6; y--) { if (rzpSolidGround(rzpBlockId(lv, x, y, z)) && rzpOpen(rzpBlockId(lv, x, y + 1, z))) return y } return null }
    var avoid = plan.vars._avoid || []
    for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) {
      var x4 = cx + dx, z4 = cz + dz, y4 = top(x4, z4)
      if (y4 == null || top(x4 + 1, z4) != y4) continue
      if (avoid.some(a => Math.abs(a.x - x4) + Math.abs(a.z - z4) < 3)) continue
      var ring = [[x4 - 1, z4], [x4 + 2, z4], [x4, z4 - 1], [x4, z4 + 1], [x4 + 1, z4 - 1], [x4 + 1, z4 + 1]]
      if (!ring.every(q => rzpSolidGround(rzpBlockId(lv, q[0], y4, q[1])))) continue
      if (!rzpSolidGround(rzpBlockId(lv, x4, y4 - 1, z4)) || !rzpSolidGround(rzpBlockId(lv, x4 + 1, y4 - 1, z4))) continue
      keep({ x: x4, y: y4, z: z4, x2: x4 + 1, y1: y4 + 1, sx: x4, sy: y4 + 1, sz: z4 + 1 }, dx * dx + dz * dz)   // s*: where to stand, beside the pit, never on it
    }
  } else if (f.find == 'gap') {   // a face of the pit cells (cells = {x, x2, y, z}) that touches air or anything not solid: the pit dies if one stays open
    var c = f.cells, xs = [c.x, c.x2 != null ? c.x2 : c.x], cellAt = (x, y, z) => y == c.y && z == c.z && xs.indexOf(x) >= 0
    var faces = [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, -1, 0]]
    if (f.top) faces.push([0, 1, 0])
    xs.forEach(x => faces.forEach(d => {
      if (best) return
      var gx = x + d[0], gy = c.y + d[1], gz = c.z + d[2]
      if (cellAt(gx, gy, gz)) return
      var st = lv.getBlockState(new $HBlockPos(gx, gy, gz))
      if (st.isAir() || st.canBeReplaced() || !st.isSolidRender(lv, new $HBlockPos(gx, gy, gz))) best = { x: gx, y: gy, z: gz, id: rzpBlockId(lv, gx, gy, gz) }
    }))
  } else if (f.find == 'home') {
    var an = h.anchor
    best = plan.vars.home || (an ? { x: an.getX(), y: an.getY(), z: an.getZ() } : null)
  } else throw 'no finder ' + f.find
  return best
}

// ---- the runner ----
function rzpPing(server, h, plan, what) {
  plan.state = what.indexOf('done') == 0 ? 'done' : 'stuck'
  rzhPing(server, h, { seq: plan.seq, kind: 'plan:' + plan.name, started: plan.started, got: rzcTail(plan.log, 12) }, what)
  try { JsonIO.write('rz_teach/plan_' + plan.name + '.json', JSON.parse(JSON.stringify({ plan: plan.name, result: what, vars: plan.vars, log: plan.log }))) } catch (e) { }
}

function rzpLog(plan, server, s) { plan.log.push(Math.round((server.tickCount - plan.started) / 20) + 's ' + s); if (plan.log.length > 300) plan.log.shift() }

function rzpStart(server, h, name, vars) {
  var sk = rzpSkills()
  if (!sk[name]) throw 'no skill ' + name + ' in rz_teach/skills.json'
  var id = String(h.uuid)
  // already normalised (rzpSkills memo)
  var plan = { name: name, vars: rzpNorm(vars || {}), stack: [{ steps: sk[name].steps, i: 0, rep: null }], state: 'running', log: [],
               started: server.tickCount, seq: server.tickCount * 100 + (++rzhSeq % 100), waitJob: null, waitUntil: 0, skills: sk }
  plan.vars._skip = {}
  rzpPlans[id] = plan
  return plan
}

function rzpStep(server, h, plan) {   // timed: a step over 100 ms is logged with what it was
  var t0 = Date.now(), r = rzpStep0(server, h, plan), d = Date.now() - t0
  if (d > 100) { var lg = plan.log || []; console.info('[rzlag] step ' + d + 'ms ' + (h.getName ? h.getName().getString() : '') + ' ' + plan.skill + ': ' + String(lg.length ? lg[lg.length - 1] : '').substring(0, 160)) }
  return r
}
function rzpStep0(server, h, plan) {   // one step; returns false while waiting
  var lv = h.level, id = String(h.uuid)
  if (plan.waitJob) {   // an async action (walking, digging, gathering) is running: wait for its end
    var j = rzhJobs[id]
    if (j && j.seq == plan.waitJob && ['walking', 'digging', 'looking', 'pickup', 'approach', 'working', 'clearing', 'chasing'].indexOf(j.state) >= 0) return false
    var ev = rzhEvents.filter(e => e.seq == plan.waitJob).pop()
    plan.waitJob = null
    var res = ev ? String(ev.result) : 'ended'
    plan.vars._last = res
    if (/^stuck/.test(res)) plan.walkFail = res; else if (res == 'arrived') plan.walkFail = null
    rzpLog(plan, server, '  -> ' + res)
    if (/^(error|stuck)/.test(res) && !plan.curTry) return rzpFail(server, h, plan, res)
    return true
  }
  if (plan.waitUntil > server.tickCount) return false
  var fr = plan.stack[plan.stack.length - 1]
  if (!fr) { rzpPing(server, h, plan, 'done ' + plan.name); plan.nextCheck = server.tickCount; return false }
  if (fr.i >= fr.steps.length) {
    plan.stack.pop()
    if (fr.rep && fr.rep.left > 1 && !fr.broke) { fr.rep.left--; plan.stack.push({ steps: fr.steps, i: 0, rep: fr.rep }) }
    if (fr.vars) { var okv = fr.skillName ? 'ok_' + fr.skillName : null; plan.vars = Object.assign(fr.vars, { _skip: plan.vars._skip, _avoid: plan.vars._avoid }); if (okv) plan.vars[okv] = 1 }   // a sub-skill that ran to its end leaves ok_<name>, so the caller can tell 'tried and failed' from 'did it'
    return true
  }
  var st = fr.steps[fr.i++]
  plan.curTry = st.try == true
  try {
    if (st.note) rzpLog(plan, server, '# ' + st.note)
    if (st.note) { let ks = 0; for (let k in st) if (k != 'note' && k != 'why' && k != 'try') ks++; if (ks == 0) return true }
    if (st['break']) {   // leave the innermost repeat
      while (plan.stack.length && !plan.stack[plan.stack.length - 1].rep) plan.stack.pop()
      var top = plan.stack[plan.stack.length - 1]; if (top) { top.broke = true; top.i = top.steps.length; top.rep.left = 0 }
      return true
    }
    if (st.fail) return rzpFail(server, h, plan, String(st.fail).replace(/\$[\w.]+/g, t => { var q = rzpVal(plan, t); return q == null ? t : (typeof q == 'object' && q.x != null ? [q.x, q.y, q.z].join(' ') : String(q)) }))   // '$name' anywhere in the words, not only as the whole of them (2026-12-11: 'the smithing went wrong: $_did')
    if (st.set) { plan.vars[st.set] = rzpVal(plan, st.to); return true }
    if (st.skip) { var sp = rzpVal(plan, st.skip); if (sp) plan.vars._skip[sp.x + ',' + sp.y + ',' + sp.z] = true; return true }   // don't pick this place again
    if (st.wait) { plan.waitUntil = server.tickCount + Number(st.wait); return true }
    if (st.schedule) {   // something that cooks on its own (pit, kiln): come back to it later, do other work meanwhile
      var sw = rzpVal(plan, st['with'] || {}), sid = String(h.uuid)
      var item = { due: server.tickCount + Math.round(Number(rzpVal(plan, st['in'] || 0)) * 20), skill: String(st.schedule), vars: Object.assign({}, sw), why: String(st.why || '') }
      ;(rzpAgenda[sid] = rzpAgenda[sid] || []).push(item)
      rzpLog(plan, server, 'later: ' + item.skill + ' in ' + Math.round((item.due - server.tickCount) / 20) + 's ' + item.why)
      return true
    }
    if (st['if']) {
      var ok = rzpCond(plan, h, st['if'])
      var br = ok ? st.then : st['else']
      if (br && br.length) plan.stack.push({ steps: br, i: 0, rep: null })
      return true
    }
    if (st.repeat) { plan.stack.push({ steps: st.steps, i: 0, rep: { left: Number(rzpVal(plan, st.repeat)) } }); return true }
    if (st.skill) {
      var sub = plan.skills[String(st.skill)]
      if (!sub) throw 'no skill ' + st.skill
      var saved = Object.assign({}, plan.vars)
      var w = rzpVal(plan, st['with'] || {})
      Object.keys(w).forEach(k => { plan.vars[k] = w[k] })
      rzpLog(plan, server, '> ' + st.skill)
      plan.stack.push({ steps: sub.steps, i: 0, rep: null, vars: saved, tryFrame: st.try == true, skillName: String(st.skill) })
      return true
    }
    if (st.find) {
      var f = rzpVal(plan, st)
      var got = rzpFind(plan, h, f, st)
      if (got === RZP_MORE) { fr.i--; return false }   // still looking: same step next tick
      plan._scan = null
      plan.vars[st.as || 'it'] = got
      rzpLog(plan, server, 'find ' + st.find + ' ' + (f.re || '') + ' -> ' + (got ? [got.x, got.y, got.z].join(',') : 'none'))
      if (!got) {
        if (st['else']) { plan.stack.push({ steps: st['else'], i: 0, rep: null }); return true }
        if (!st.try) return rzpFail(server, h, plan, 'found no ' + st.find + ' ' + (f.re || ''))
      }
      return true
    }
    if (st['do']) {
      var req = rzpVal(plan, st)
      var a = String(req['do']); delete req['do']; delete req.note; delete req['try']; delete req.as; delete req._near; delete req._out
      req.a = a; req.h = id
      var out
      try { out = rzhAct(server, req) } catch (ea) {
        // out of reach: walk over and try the same step once more, as a player steps closer
        if (String(ea).indexOf('too far') >= 0 && req.x != null && !st._near) {
          var again = Object.assign({}, st); again._near = true
          rzpLog(plan, server, a + ': out of reach, walking over')
          plan.stack.push({ steps: [{ 'do': 'journey', x: req.x, y: req.y, z: req.z, 'try': true }, again], i: 0, rep: null })   // y too: a chest below her (a ruin's cellar) needs the way down
          return true
        }
        if (String(ea).indexOf('too far') >= 0 && plan.walkFail) throw new Error(String(plan.walkFail).replace(/^stuck: /, ''))   // she could not walk there: that is the reason, not the reach of her arm
        var som = /standing in it: step out to (-?\d+),(-?\d+),(-?\d+)/.exec(String(ea))
        if (som && !st._out) {   // she stands in the block she is to fill: out of it, then the same step again
          var again3 = Object.assign({}, st); again3._out = true
          rzpLog(plan, server, a + ': standing in it, stepping out to ' + som.slice(1).join(','))
          plan.stack.push({ steps: [{ 'do': 'goto', x: Number(som[1]), y: Number(som[2]), z: Number(som[3]), exact: true, 'try': true }, { wait: 30 }, { 'do': 'goto', x: Number(som[1]), y: Number(som[2]), z: Number(som[3]), exact: true, 'try': true }, { wait: 10 }, again3], i: 0, rep: null })
          return true
        }
        if (String(ea).indexOf('cannot see') >= 0 && req.x != null && !st._near) {   // 2026-12-08: the woodshed's log pile sits in a pit behind an earth wall: step right up to it (onto the pile if need be), as a player would
          var again2 = Object.assign({}, st); again2._near = true
          rzpLog(plan, server, a + ': no clear view, stepping up to it')
          plan.stack.push({ steps: [{ 'do': 'goto', x: req.x, y: req.y + 1, z: req.z, 'try': true }, { wait: 100 }, again2], i: 0, rep: null })
          return true
        }
        throw ea
      }
      if (st.as) plan.vars[st.as] = out
      var brief = out && out.error ? 'ERROR ' + out.error : (out && out.job && out.job.seq ? 'job ' + out.job.kind : JSON.stringify(out).substring(0, 120))
      plan.vars._did = brief   // how the action just done came out (for { did: 'regex' }; _last is only the last walking/digging/gathering job)
      rzpLog(plan, server, a + ' ' + JSON.stringify(req).replace(/"a":"[^"]*",|"h":"[^"]*",?/g, '').substring(0, 90) + ' => ' + brief)
      if (out && out.error) {
        if (st.skipOnFail && req.x != null) plan.vars._skip[req.x + ',' + req.y + ',' + req.z] = true
        if (!st.try) return rzpFail(server, h, plan, a + ': ' + out.error)
        return true
      }
      if (out && out.job && out.job.seq) plan.waitJob = out.job.seq
      else if (out && out.job == 'digging') plan.waitJob = rzhJobs[id].seq
      return true
    }
    throw 'cannot read step ' + JSON.stringify(st)
  } catch (e) { if (plan.curTry) { rzpLog(plan, server, '  (tried, failed: ' + e + ')'); return true } return rzpFail(server, h, plan, 'error: ' + e) }
}

function rzpFail(server, h, plan, why) {
  for (let k = plan.stack.length - 1; k >= 0; k--) {   // a skill started with "try": give that skill up, carry on after it
    var fk = plan.stack[k]
    if (!fk.tryFrame) continue
    plan.stack.length = k
    if (fk.vars) plan.vars = Object.assign(fk.vars, { _skip: plan.vars._skip, _avoid: plan.vars._avoid })
    plan.waitJob = null
    rzpLog(plan, server, 'gave up ' + fk.skillName + ': ' + why)
    return true
  }
  rzpLog(plan, server, 'STUCK ' + why)
  rzpPing(server, h, plan, 'stuck: ' + why)
  plan.nextCheck = server.tickCount + 600   // a side job that failed: rest 30 s before the next one
  return false
}

// actions: plan / stopplan / planstatus (through the same bridge op as everything else)
var rzpBaseAct = rzhAct
rzhAct = function (server, req) {
  var a = String(req.a)
  if (a == 'plan' || a == 'stopplan' || a == 'planstatus') {
    var h = rzhGet(server, req), id = String(h.uuid)
    if (a == 'plan') {
      var vars = {}
      if (req.vars) try { vars = JSON.parse(String(req.vars)) } catch (e) { throw 'vars is not JSON' }
      var p = rzpStart(server, h, String(req.skill || req.item), vars)
      rzpBase[id] = { home: p.vars.home, box: p.vars.box, meanwhile: p.vars.meanwhile, mwi: 0, mwFails: 0 }
      return { plan: p.name, seq: p.seq, job: { seq: p.seq, kind: 'plan' } }
    }
    var pl = rzpPlans[id]
    if (a == 'stopplan') { if (pl) { pl.state = 'stopped'; h.getNavigation().stop() } ; var dropped = (rzpAgenda[id] || []).length; rzpAgenda[id] = []; return { stopped: !!pl, agenda_dropped: dropped } }
    var agd = (rzpAgenda[id] || []).map(x => ({ skill: x.skill, in_s: Math.round((x.due - server.tickCount) / 20), why: x.why }))
    return pl ? { plan: pl.name, state: pl.state, depth: pl.stack.length, vars: pl.vars, log: rzcTail(pl.log, 15), later: agd, side_job: !!pl.side } : { plan: null, later: agd }
  }
  return rzpBaseAct(server, req)
}

// ---- doing other work while something cooks (Milk 2026-12-06: "when she's waiting on things she ought to be able to work on other stuff")
// A skill step {"schedule": skill, "in": seconds, "with": {...}} puts a return visit on her agenda. When her plan ends she
// takes the first visit that is due; until then she works through her side jobs (vars.meanwhile, a list of skills, in turn).
// She never drops a side job halfway: a due visit waits for the job in hand to end, as a player finishes a chore first.
let rzpAgenda = {}, rzpBase = {}
function rzpNext(server, h, prev) {
  var id = String(h.uuid), ag = rzpAgenda[id] || [], base = rzpBase[id] || {}
  if (!ag.length) return
  if (prev.side) { if (prev.state == 'stuck') base.mwFails = (base.mwFails || 0) + 1; else base.mwFails = 0 }
  ag.sort((a, b) => a.due - b.due)
  var bv = { home: base.home, box: base.box, meanwhile: base.meanwhile }
  if (ag[0].due <= server.tickCount) {
    var it = ag.shift()
    var np = rzpStart(server, h, it.skill, Object.assign({}, bv, it.vars))
    rzpLog(np, server, 'back to ' + it.skill + (it.why ? ' (' + it.why + ')' : ''))
    return
  }
  var mw = base.meanwhile
  if (mw && mw.length && (base.mwFails || 0) < 3) {
    var sk = String(mw[(base.mwi || 0) % mw.length]); base.mwi = (base.mwi || 0) + 1
    var sp = rzpStart(server, h, sk, bv)
    sp.side = true
    rzpLog(sp, server, 'meanwhile: ' + sk + ' (next visit ' + ag[0].skill + ' in ' + Math.round((ag[0].due - server.tickCount) / 20) + 's)')
    return
  }
  prev.state = 'waiting'; prev.nextCheck = server.tickCount + 200   // nothing useful to do: wait near the work
}

ServerEvents.tick(rzLagT('tick6@2217', event => {
  var server = event.server
  if (server.tickCount % 20 != 0) return
  Object.keys(rzpPlans).forEach(id => {
    var plan = rzpPlans[id]
    if (!plan || ['done', 'stuck', 'waiting'].indexOf(plan.state) < 0 || !(rzpAgenda[id] || []).length) return
    if ((plan.nextCheck || 0) > server.tickCount) return
    var h = server.overworld().getEntity($HUUID.fromString(id))
    if (!h) return
    var dj = rzhJobs[id]   // a job someone handed her directly (Claude, a /teach run) is not interrupted by her own agenda
    if (dj && ['done', 'error', 'stopped'].indexOf(String(dj.state)) < 0 && dj.seq != plan.waitJob) return
    try { rzpNext(server, h, plan) } catch (e) { plan.state = 'stuck'; plan.nextCheck = server.tickCount + 1200; rzpLog(plan, server, 'agenda error: ' + e) }
  })
}))

ServerEvents.tick(rzLagT('tick7@2232', event => {
  var server = event.server
  if (server.tickCount % 2 != 0) return
  Object.keys(rzpPlans).forEach(id => {
    var plan = rzpPlans[id]
    if (!plan || plan.state != 'running') return
    var h = server.overworld().getEntity($HUUID.fromString(id))
    if (!h) return
    rzhKeepLoaded(h.level, h, true)
    for (let k = 0; k < 6 && plan.state == 'running'; k++) { if (!rzpStep(server, h, plan)) break }   // a few quick steps per tick, never a whole skill
  })
}))

// ===================== colony: many Hearths working together (Milk 2026-12-08) =====================
// "spawn 10 hearth at my location. Each one should assign their own job and do it autonomously. Each should take note of
// what buildings exist, where storage is, what the other kitsune are doing. When one needs tools they should all rely on
// one kitsune to supply them. When one requires food they should rely on one kitsune to make it. They should also maintain
// a good stock of preferred materials."
// The colony is a shared board (rz_teach/colony.json): who is here and what each is doing, the places they use (store,
// wood yard, tool yard, field), what the survey has seen (containers, beds, fires, fields, finds), the stock of every
// material against its target, and open requests (a tool for the woodcutter, food for anyone). Roles, tools, materials
// and duties are DATA in rz_teach/colony_roles.json; the duties are ordinary skills from skills.json.
// Every 5 s each kitsune whose plan has ended looks at the board and picks her next plan: eat if hungry, fetch or ask for
// the tool her work needs, answer a request addressed to her role, keep her materials stocked, otherwise help.
// Hunger is the colony's own measure (a Hearth has none): -1 every 90 s, a meal from the store restores 30.
// Boards (2026-12-08, for the yokai camps: "use the same AI as the kitsune"). Every board is its own colony: its file (members,
// places, stock, requests, log), its roles file, and the same heartbeat, triage and plans. The kitsune colony is the board 'colony'.
// All rzc* functions work on the CURRENT board (rzcCurName); the heartbeat and the bridge set it. Other scripts register theirs:
//   rzcRegister('yokai_camp_7', { file: 'rz_teach/yokai_camp_7.json', roles: 'rz_teach/yokai_roles.json' })
//   rzcWith('yokai_camp_7', () => rzcFound(server, x, y, z, n, owner))   // or anything else rzc*, on that board
// Bridge: H.h('colony', board='yokai_camp_7', item=...)  (no board = the kitsune colony)
var rzcBoards = (typeof rzcBoards != 'undefined' && rzcBoards) || {}
rzcBoards.colony = rzcBoards.colony || { file: 'rz_teach/colony.json', roles: 'rz_teach/colony_roles.json' }
var rzcCurName = 'colony'
function rzcRegister(name, spec) { var o = rzcBoards[name] || {}; o.file = spec.file; o.roles = spec.roles || 'rz_teach/colony_roles.json'; o.names = spec.names || null; if (spec.file != (rzcBoards[name] || {}).file) o.data = null; rzcBoards[name] = o; return o }
function rzcBoard() { return rzcBoards[rzcCurName] || rzcBoards.colony }
function rzcWith(name, fn) { var was = rzcCurName; if (!rzcBoards[name]) throw 'no board ' + name; rzcCurName = name; try { return fn() } finally { rzcCurName = was } }
function rzcBoardOf(id) { var ks = Object.keys(rzcBoards); for (let i = 0; i < ks.length; i++) { var b = rzcBoards[ks[i]]; if (!b.data) { var d0 = JsonIO.read(b.file); b.data = d0 && d0.members ? rzpNorm(d0) : null } if (b.data && b.data.members && b.data.members[id]) return ks[i] } return null }
var RZC_NAMES = ['Akane', 'Yuzu', 'Kohaku', 'Shiro', 'Hotaru', 'Tsukimi', 'Kaede', 'Sora', 'Momiji', 'Hinata', 'Rin', 'Nagi']
var RZC_CONTAINER = /^tfc:(log_pile|placed_item|wood\/chest\/|wood\/trapped_chest\/|ceramic\/large_vessel|wood\/barrel\/|pit_kiln|firepit|grill|pot|charcoal_forge|crucible|bloomery|quern|powderkeg|wood\/sluice|wood\/loom)|^tfc:wood\/(chest|barrel|loom|tool_rack|bookshelf)|^farmersdelight:bamboo_basket/
var RZC_SITES = [   // what the survey calls things (block entity id -> kind)
  [/chest|large_vessel|barrel|bamboo_basket/, 'storage'], [/log_pile/, 'woodpile'], [/placed_item/, 'floor stash'], [/bed/, 'bed'],
  [/firepit|grill|pot$|charcoal_forge|crucible|bloomery|blast_furnace/, 'fire'], [/farmland/, 'field'], [/crop/, 'crop'],
  [/pit_kiln/, 'kiln'], [/quern/, 'quern'], [/anvil/, 'anvil'], [/loom/, 'loom'], [/well/, 'well'], [/sign/, 'sign'], [/workbench|crafting/, 'workbench']]

function rzcRoles(server) {
  var b = rzcBoard()
  if (!b.rolesCache || server.tickCount - (b.rolesAt || 0) > 1200 || server.tickCount < (b.rolesAt || 0)) { var d = JsonIO.read(b.roles); b.rolesCache = d ? rzpNorm(d) : { roles: {}, materials: {}, tools: {} }; b.rolesAt = server.tickCount }
  return b.rolesCache
}
function rzcGet() { var b = rzcBoard(); if (!b.data) { var d = JsonIO.read(b.file); b.data = d && d.members ? rzpNorm(d) : null } return b.data }
function rzcPlain(o) { return JSON.parse(JSON.stringify(o)) }   // JsonIO.write wraps what it is given: always hand it a copy
function rzcTail(a, n) { var out = []; if (!a) return out; var len = a.length != null ? a.length : a.size(); for (let i = Math.max(0, len - n); i < len; i++) out.push(String(a.get ? a.get(i) : a[i])); return out }
function rzcSave() { var b = rzcBoard(); if (b.data) JsonIO.write(b.file, rzcPlain(b.data)) }
function rzcNote(server, s) { var c = rzcGet(); if (!c) return; c.log.push(Math.round(server.tickCount / 20) + 's ' + s); if (c.log.length > 200) c.log.shift() }
function rzcEnt(server, id) { try { return server.overworld().getEntity($HUUID.fromString(id)) } catch (e) { return null } }

// ---- the survey: what is built around the colony, and how much of each material is in its stores ----
function rzcSurvey(server) {
  var c = rzcGet(); if (!c) return
  var lv = server.overworld(), roles = rzcRoles(server), mats = roles.materials || {}
  try {   // the village statue (rzshrine:kitsune_statue, Milk 2026-12-08) is the centre of town and sets which way it faces
    var vj = JsonIO.read('rz_teach/village.json'), st0 = vj && vj.statues ? vj.statues[Number(vj.primary || 0)] : null
    if (st0 && st0.x != null && rzcCurName == 'colony') { c.center = { x: Number(st0.x), y: Number(st0.y), z: Number(st0.z) }; c.facing = String(st0.facing || 'north'); c.places.statue = { x: Number(st0.x), y: Number(st0.y), z: Number(st0.z) } }
  } catch (e) { }
  var sites = {}, stock = {}, stores = []
  Object.keys(mats).forEach(k => stock[k] = 0)
  var cx0 = c.center.x >> 4, cz0 = c.center.z >> 4, R = c.radius || 48, rc = Math.ceil(R / 16)
  var countStack = (s, carried) => { if (s.isEmpty()) return; var id = rzhId(s); Object.keys(mats).forEach(k => { var m = mats[k]; if (carried && m.stored_only) return; if (m.item && new RegExp(m.item).test(id)) stock[k] += s.getCount(); if (m.edible && s.getItem().isEdible()) stock[k] += s.getCount() }) }
  for (let dx = -rc; dx <= rc; dx++) for (let dz = -rc; dz <= rc; dz++) {
    if (!rzpLoaded(lv, cx0 + dx, cz0 + dz)) continue
    var ch = lv.getChunk(cx0 + dx, cz0 + dz), bes = ch.getBlockEntities().values().toArray()
    for (let i = 0; i < bes.length; i++) {
      var be = bes[i], p = be.getBlockPos()
      if (Math.abs(p.getX() - c.center.x) > R || Math.abs(p.getZ() - c.center.z) > R) continue
      var bid = String($HReg.BLOCKS.getKey(lv.getBlockState(p).getBlock()))
      var kind = null
      for (let j = 0; j < RZC_SITES.length; j++) if (RZC_SITES[j][0].test(bid)) { kind = RZC_SITES[j][1]; break }
      if (kind) (sites[kind] = sites[kind] || []).push([p.getX(), p.getY(), p.getZ()])
      if (!RZC_CONTAINER.test(bid)) continue   // her own machines (creative crates, placers) are not colony stores
      var cap = be.getCapability($HCaps.ITEM_HANDLER, null).orElse(null)
      if (!cap) continue
      var used = 0
      for (let s = 0; s < cap.getSlots(); s++) { var st = cap.getStackInSlot(s); if (!st.isEmpty()) used++; countStack(st) }
      if (/chest|large_vessel|barrel|bamboo_basket/.test(bid)) stores.push({ x: p.getX(), y: p.getY(), z: p.getZ(), id: bid, used: used, slots: cap.getSlots() })
    }
  }
  Object.keys(c.members).forEach(id => {   // what they carry counts too
    var h = rzcEnt(server, id); if (!h) return
    countStack(h.getMainHandItem(), true); for (let i = 0; i < h.pack.getContainerSize(); i++) countStack(h.pack.getItem(i), true)
  })
  // crops growing in the field are stock to come, kept apart
  var growing = {}
  ;(sites.crop || []).forEach(q => { var bid2 = rzpBlockId(lv, q[0], q[1], q[2]); var nm = bid2.replace(/^.*crop\//, ''); growing[nm] = (growing[nm] || 0) + 1 })
  Object.keys(sites).forEach(k => { if (sites[k].length > 24) sites[k] = sites[k].slice(0, 24).concat([['+' + (sites[k].length - 24) + ' more']]) })
  c.sites = sites; c.stock = stock; c.stores = stores; c.growing = growing; c.surveyed = server.tickCount
  if (!c.places.store || !stores.some(s => s.x == c.places.store.x && s.y == c.places.store.y && s.z == c.places.store.z)) {
    var best = null, bd = 1e9
    stores.forEach(s => { if (!/chest/.test(s.id)) return; var d = Math.pow(s.x - c.center.x, 2) + Math.pow(s.z - c.center.z, 2); if (d < bd) { bd = d; best = s } })
    if (best) { c.places.store = { x: best.x, y: best.y, z: best.z }; rzcNote(server, 'store: the chest at ' + [best.x, best.y, best.z]) }
  }
}

// a store that has an item (id regex, or 'edible'), nearest the colony centre first; the store chest is checked first
var rzcFindMemo = { t: -1, m: {} }
function rzcFindIn(server, what, kinds) {   // memoised within one tick: the heartbeat asked the same question for every kitsune (lag every 5 s)
  if (rzcFindMemo.t != server.tickCount) rzcFindMemo = { t: server.tickCount, m: {} }
  var mk = rzcCurName + '|' + what + '|' + (kinds ? kinds.source : '')
  if (mk in rzcFindMemo.m) return rzcFindMemo.m[mk]
  return (rzcFindMemo.m[mk] = rzcFindIn0(server, what, kinds))
}
function rzcFindIn0(server, what, kinds) {
  var c = rzcGet(), lv = server.overworld(), rx = what == 'edible' ? null : new RegExp(what)
  var R = c.radius || 48, cx0 = c.center.x >> 4, cz0 = c.center.z >> 4, rc = Math.ceil(R / 16), best = null, bd = 1e9
  for (let dx = -rc; dx <= rc; dx++) for (let dz = -rc; dz <= rc; dz++) {
    if (!rzpLoaded(lv, cx0 + dx, cz0 + dz)) continue
    var bes = lv.getChunk(cx0 + dx, cz0 + dz).getBlockEntities().values().toArray()
    for (let i = 0; i < bes.length; i++) {
      var be = bes[i], p = be.getBlockPos(), bid = String($HReg.BLOCKS.getKey(lv.getBlockState(p).getBlock()))
      if (!RZC_CONTAINER.test(bid) || (kinds && !kinds.test(bid))) continue
      var cap = be.getCapability($HCaps.ITEM_HANDLER, null).orElse(null); if (!cap) continue
      var n = 0
      for (let s = 0; s < cap.getSlots(); s++) { var st = cap.getStackInSlot(s); if (st.isEmpty()) continue; if (rx ? rx.test(rzhId(st)) : st.getItem().isEdible()) n += st.getCount() }
      if (!n) continue
      var d = Math.pow(p.getX() - c.center.x, 2) + Math.pow(p.getZ() - c.center.z, 2)
      if (d < bd) { bd = d; best = { x: p.getX(), y: p.getY(), z: p.getZ(), n: n, id: bid } }
    }
  }
  return best
}

// ---- founding: spawn them round her, each picks the work the colony needs most that nobody has taken ----
function rzcGroundUnder(lv, x, y, z) {   // the height she can stand at under x,y,z: air, plants, snow lying loose and a tree's leaves and branches are not ground
  for (let k = 0; k < 32; k++) {
    var st = lv.getBlockState(new $HBlockPos(x, y - 1, z)), id = String(st.getBlock().getDescriptionId())
    if (!st.getFluidState().isEmpty()) return y
    if (!(st.isAir() || st.canBeReplaced() || /leaves|branch/.test(id))) return y
    y--
  }
  return y
}

// Dry ground at x,z: the height she stands at there, or null when what lies under it is water (a river, a pond, a lily pad on one).
function rzcDryAt(lv, x, y, z) {
  var gy = rzcGroundUnder(lv, x, y, z), p = new $HBlockPos(x, gy - 1, z), st = lv.getBlockState(p)
  if (!st.getFluidState().isEmpty() || !st.isFaceSturdy(lv, p, rzhDir('up'))) return null
  return gy
}
// A camp is made on dry land: a spot given on water moves to the nearest dry ground with dry ground all round it (room to set things down).
// (2026-12-12, run 25: founded on a river under water lilies; her first set-down at camp found no ground round it and the order ended)
function rzcDryCamp(lv, x, y, z) {
  var ring = rzhRing(32)
  for (let i = 0; i < ring.length; i++) {
    var cx = x + ring[i][0], cz = z + ring[i][1], gy = rzcDryAt(lv, cx, y + 8, cz), ok = gy != null
    for (let ox = -1; ox <= 1 && ok; ox++) for (let oz = -1; oz <= 1 && ok; oz++) { var g2 = rzcDryAt(lv, cx + ox, gy + 3, cz + oz); if (g2 == null || Math.abs(g2 - gy) > 1) ok = false }
    if (ok) return { x: cx, y: gy, z: cz }
  }
  return null
}

function rzcFound(server, x, y, z, n, owner) {
  var lv = server.overworld(), roles = rzcRoles(server)
  // a camp is made on the ground, as a player would make it: a spot given up in a tree's crown comes down to the ground under it
  // (2026-12-12, run 21: founded on snow lying on hickory leaves 12 blocks up; every set-down at camp found no ground round it and the order ended)
  y = rzcGroundUnder(lv, Number(x), Number(y), Number(z))
  if (rzcDryAt(lv, Number(x), y, Number(z)) == null) { var dc = rzcDryCamp(lv, Number(x), y, Number(z)); if (dc) { x = dc.x; y = dc.y; z = dc.z } }
  var c = rzcBoard().data = { board: rzcCurName, center: { x: x, y: y, z: z }, radius: 48, founded: server.tickCount, members: {}, places: {}, sites: {}, stock: {}, stores: [], growing: {},
             requests: [], log: [], reqSeq: 0 }
  var pl = { home: { x: x, y: y, z: z } }
  ;['woodyard', 'toolyard', 'field', 'clayyard'].forEach(k => { var o = (roles.layout || {})[k]; if (o) pl[k] = { x: x + o[0], y: y + (o[1] || 0), z: z + o[2] } })
  c.places = pl
  rzcSurvey(server)
  for (let i = 0; i < n; i++) {
    var ring = [[3, 0], [2, 2], [0, 3], [-2, 2], [-3, 0], [-2, -2], [0, -3], [2, -2], [4, 2], [-4, -2], [2, 4], [-2, -4]], px = Number(x) + ring[i % ring.length][0], pz = Number(z) + ring[i % ring.length][1]
    var r = rzhAct(server, { a: 'spawn', x: px, y: Number(y), z: pz, owner: owner })
    var id = r.spawned, h = rzcEnt(server, id)
    var nms = rzcBoard().names || RZC_NAMES, nm = nms[i % nms.length]
    try { h.setCustomName(Text.of(nm)); h.setCustomNameVisible(true) } catch (e) { }
    c.members[id] = { name: nm, role: null, why: '', doing: 'arriving', since: server.tickCount, hunger: 80 + Math.floor(Math.random() * 20), fails: {}, req: null, done: 0 }
  }
  Object.keys(c.members).forEach(id => rzcChooseRole(server, id))
  rzcNote(server, 'founded at ' + [x, y, z] + ' with ' + n + ' kitsune')
  rzcSave()
  return c
}

function rzcRoleScore(server, role, rk) {   // how much the colony needs this work right now (taken roles score low)
  var c = rzcGet(), roles = rzcRoles(server), mats = roles.materials || {}
  var s = Number(role.base || 0), why = role.blurb || ''
  ;(role.keeps || []).forEach(mk => { var m = mats[mk]; if (!m || m.blocked) return; var have = c.stock[mk] || 0; if (have < m.target) s += 10 * (1 - have / m.target) })
  var taken = Object.keys(c.members).filter(i => c.members[i].role == rk).length
  s -= 100 * taken
  return { s: s, why: why }
}

function rzcChooseRole(server, id) {
  var c = rzcGet(), roles = rzcRoles(server).roles || {}, m = c.members[id]
  var best = null, bs = -1e9, bw = ''
  Object.keys(roles).forEach(rk => { var sc = rzcRoleScore(server, roles[rk], rk); if (sc.s > bs) { bs = sc.s; best = rk; bw = sc.why } })
  m.role = best; m.why = bw; m.doing = 'taking up the work of ' + (roles[best] ? roles[best].title : best)
  rzcNote(server, m.name + ' chose ' + best + ': ' + bw)
}

// ---- requests: a tool for someone, food for the store ----
function rzcRequest(server, kind, what, by, to, vars, why) {
  var c = rzcGet()
  var open = c.requests.filter(r => r.state != 'done' && r.kind == kind && r.what == what && (kind != 'tool' || r.by == by))
  if (open.length) return open[0]
  var r = { id: ++c.reqSeq, kind: kind, what: what, by: by, to: to, vars: vars || {}, state: 'open', claimant: null, tries: 0, at: Math.round(server.tickCount / 20), why: why || '' }
  c.requests.push(r)
  rzcNote(server, by + ' asked the ' + to + ' for ' + what + (why ? ' (' + why + ')' : ''))
  return r
}

function rzcResolve(v, c) {   // '@place' -> the colony's place; objects/arrays inside resolved too
  if (typeof v == 'string' && v.charAt(0) == '@') return c.places[v.substring(1)] || null
  if (v && typeof v == 'object') { if (Array.isArray(v)) return v.map(x => rzcResolve(x, c)); var o = {}; Object.keys(v).forEach(k => o[k] = rzcResolve(v[k], c)); return o }
  return v
}

function rzcStart(server, h, m, skill, vars, doing) {
  var c = rzcGet()
  var cs = (c.stores || []).filter(q => /chest|large_vessel|barrel|bamboo_basket/.test(q.id) && q.used < q.slots)   // the store with room, nearest home first
  cs.sort((p1, p2) => (Math.pow(p1.x - c.center.x, 2) + Math.pow(p1.z - c.center.z, 2)) - (Math.pow(p2.x - c.center.x, 2) + Math.pow(p2.z - c.center.z, 2)))
  var room = cs.length ? { x: cs[0].x, y: cs[0].y, z: cs[0].z } : c.places.store
  // Milk 2026-12-08 "actually use the buildings": once a building stands (<bp>_done) it does its job. The lean-to wood shed holds
  // all the wood (log piles + sticks, supports, lumber, bamboo), the communal storage holds everything else.
  // Where each kind of thing lives comes from the structures thread's registry (rz_teach/village_layout.json: buildings with a purpose
  // and spots); a building counts once it stands (built: true there, or <name>_done on the board).
  var lay = null; try { lay = JsonIO.read('rz_teach/village_layout.json') } catch (e) { }
  var spotOf = (purpose, kind) => { var bs = lay && lay.buildings ? lay.buildings : []
    for (let i = 0; i < bs.length; i++) { var b = bs[i]; if (String(b.purpose) != purpose) continue
      if (!(b.built === true || c.places[String(b.name) + '_done'])) continue
      var sp = b.spots && b.spots[kind]; if (sp && sp.length) return { x: Number(sp[0][0]), y: Number(sp[0][1]), z: Number(sp[0][2]) } }
    return null }
  var shed = spotOf('woodshed', 'wood_pit') || spotOf('woodshed', 'middle') || (c.places.lean_to_done ? c.places.lean_to_mid : null) || (c.places.saw_done ? c.places.saw_mid : null)   // 2026-12-09: the village plan calls the woodshed 'saw'
  var comm = spotOf('storehouse', 'container') || spotOf('cellar', 'store') || (c.places.communal_storage_done ? c.places.communal_storage_mid : null)
  if (comm) { var cc = cs.filter(q => Math.abs(q.x - comm.x) <= 6 && Math.abs(q.z - comm.z) <= 6); room = cc.length ? { x: cc[0].x, y: cc[0].y, z: cc[0].z } : comm }
  var v = Object.assign({ home: c.places.home, store: room, yard: shed || c.places.woodyard, woodstore: shed || room, toolyard: c.places.toolyard, field: c.places.field, overflow: c.places.overflow || room }, rzcResolve(vars || {}, c))
  rzpStart(server, h, skill, v)
  rzpBase[String(h.uuid)] = { home: v.home, box: v.store }
  m.doing = doing || skill; m.skill = skill; m.since = server.tickCount
  rzcNote(server, m.name + ' (' + m.role + '): ' + m.doing)
}

function rzcCond(server, c, h, m, w) {
  if (!w) return true
  var mats = rzcRoles(server).materials || {}
  if (w.below) { var mt = mats[w.below]; if (!mt || mt.blocked) return false; return (c.stock[w.below] || 0) < Number(w.n || mt.target) }
  if (w.has) return rzpCount(h, w.has) >= 1
  if (w.stores_room != null) return (c.stores || []).filter(q => /large_vessel|chest|barrel/.test(q.id) && q.used < q.slots).length >= Number(w.stores_room)   // a vessel or chest with a free slot
  if (w.stores_below != null) return (c.stores || []).filter(q => /chest|large_vessel|barrel/.test(q.id)).length < Number(w.stores_below)
  if (w.store_has) return !!rzcFindIn(server, w.store_has)
  if (w.place) return !!c.places[w.place]
  if (w.site) return !!(c.sites[w.site] && c.sites[w.site].length)
  if (w.chance) return Math.random() < Number(w.chance)
  if (w.all) { var la = w.all, na = la.length != null ? la.length : la.size(); for (let i = 0; i < na; i++) if (!rzcCond(server, c, h, m, la.get ? la.get(i) : la[i])) return false; return true }   // a Java list here: .every() threw 'Cannot convert true to boolean'
  if (w.any) { var ly = w.any, ny = ly.length != null ? ly.length : ly.size(); for (let i = 0; i < ny; i++) if (rzcCond(server, c, h, m, ly.get ? ly.get(i) : ly[i])) return true; return false }
  if (w.not) return !rzcCond(server, c, h, m, w.not)
  return true
}

// ---- the triage list (Milk 2026-12-08: "one shared list of the resources everyone needs, each with an importance; kitsune get
// assigned to gather them based on how important their job is and how urgent the need is"). Replaces the old per-role help/lend.
// One entry per material that is short: importance (the material's own, or the most important role that is blocked on it),
// urgency (how far below target, +1 when a role's duty is due and waiting on it), score = importance x urgency.
// A need whose way failed three times in a row (anyone) rests 10 minutes, with the reason on the list.
function rzcTriage(server) {
  var c = rzcGet(), R = rzcRoles(server), mats = R.materials || {}, roles = R.roles || {}
  if (c.triage && c.triageAt == server.tickCount) return c.triage
  if (!c.known && c.finds) try { c.known = {}; c.finds.forEach(f => { var fa = f.at, fs = f.saw || {}; Object.keys(fs).forEach(k => { var dn = Math.pow(fa[0] - c.center.x, 2) + Math.pow(fa[2] - c.center.z, 2), o = c.known[k]; if (!o || o.d > dn) c.known[k] = { x: Number(fa[0]), y: Number(fa[1]), z: Number(fa[2]), d: dn, n: Number(fs[k]) } }) }) } catch (e) { c.known = {} }   // seeded once from the older finds list
  var nf = c.needFails = c.needFails || {}, out = [], h0 = null, m0 = null
  Object.keys(mats).forEach(k => {
    var mt = mats[k]; if (mt.blocked) { out.push({ k: k, have: c.stock[k] || 0, target: mt.target, score: 0, way: null, why: 'blocked: ' + mt.blocked }); return }
    var have = c.stock[k] || 0, target = Number(mt.target || 0), deficit = target > 0 && have < target ? 1 - have / target : 0
    var imp = Number(mt.importance || 1), blockers = []
    Object.keys(roles).forEach(rk => { (roles[rk].duties || []).forEach(d => {
      var nd = d.needs && d.needs[k]; if (nd == null || have >= Number(nd)) return
      var due = true; try { due = rzcCond(server, c, h0, m0, d.when) } catch (e) { due = true }
      if (!due) return
      blockers.push(rk); imp = Math.max(imp, Number(roles[rk].base || 0) / 10)
    }) })
    var tier = 'need'
    if (deficit <= 0 && !blockers.length) {   // stocked: with nothing pressing, keep stocking up to the stockpile (2x target) at a third of the weight (Milk 2026-12-08: "EVERY kitsune should have something to do")
      var pile = Number(mt.stockpile || target * 2)
      if (!mt.help || mt.seek || have >= pile) return
      deficit = 0.3 * (1 - have / pile); tier = 'stock'
    }
    var hlp = mt.help, spot = null
    if (hlp && hlp.near_find) { var kre = new RegExp(hlp.near_find), sps = []; Object.keys(c.known || {}).forEach(kk => { var o = c.known[kk]; if (kre.test(kk)) sps.push(o) })
      if (hlp.near_rotate) (c.finds || []).forEach(f => { var fa = f.at, fs = f.saw || {}; if (Object.keys(fs).some(kk => kre.test(kk)) && !sps.some(o => Math.abs(o.x - fa[0]) + Math.abs(o.z - fa[2]) < 24)) sps.push({ x: Number(fa[0]), y: Number(fa[1]), z: Number(fa[2]), d: Math.pow(fa[0] - c.center.x, 2) + Math.pow(fa[2] - c.center.z, 2) }) })   // rotating: every place a scout saw it, not only the nearest
      var bads = (c.badSpots || []).filter(q => q.until > server.tickCount); if (bads.length) sps = sps.filter(o => !bads.some(q => Math.abs(q.x - o.x) + Math.abs(q.z - o.z) < 32))   // 2026-12-10: she went back to the copper pit she had to be rescued from, again and again: a place she was stranded at is off the list for an hour
      sps.sort((p, q) => p.d - q.d)
      spot = hlp.near_rotate && sps.length ? sps[Math.floor(server.tickCount / 6000) % Math.min(sps.length, Number(hlp.near_rotate))] : sps[0] || null   // near_rotate: N -> take turns among the N nearest (a bare tree today, another one in 5 minutes)
      if (!spot && !hlp.near_optional) hlp = null }   // a way that needs a place seen first
    var urg = deficit + (blockers.length ? 1 : 0), f = nf[k], resting = f && f.n >= 3 && server.tickCount - f.at < 12000
    if (f && f.n >= 3 && !resting) f.n = 0
    // Milk 12/9 "no kitsune is ever idle" (2026-12-10: Hikari sat on the store roof, every need resting with 'nothing within reach of home'):
    // a need that rests because there is none near home is not done with: she goes further out looking for it, as a player would
    var lookFor = !!(resting && /nothing of that kind|no loose|within \d+|within reach|anywhere I looked|no ripe|none left|no .* in the store/.test(String(f.why || '')))
    var helpers = Object.keys(c.members).filter(i => c.members[i].cur == 'need:' + k && rzpPlans[i] && rzpPlans[i].state == 'running').map(i => c.members[i].name)
    out.push({ k: k, tier: tier, help: hlp, have: have, target: tier == 'stock' ? Number(mt.stockpile || target * 2) : target, imp: Math.round(imp * 10) / 10, urg: Math.round(urg * 100) / 100, score: Math.round(imp * urg * 100) / 100,
               blockedRoles: blockers, way: lookFor ? 'col_scout' : hlp ? hlp.skill : (mt.seek ? 'col_scout' : null), seek: lookFor || (!hlp && !!mt.seek), spot: spot ? { x: spot.x, y: spot.y, z: spot.z } : null, cap: Number(mt.cap || (blockers.length ? 3 : 2)) * (hlp && hlp.solo ? 0 : 1) || 1,
               helpers: helpers, resting: resting && !lookFor ? Math.round((12000 - (server.tickCount - f.at)) / 20) + 's: ' + f.why : null,
               why: lookFor ? 'none near home (' + String(f.why).substring(0, 60) + '); looking further out' : !hlp ? (mt.noway || 'no way to get it yet') + (mt.seek ? '; scouting for it' : '') : null })
  })
  // loose things lying round home (tools, drops): pick them up (Milk: "a bunch of tools on the ground")
  try {
    var lvt = server.overworld(), hm = c.places.home || c.center, box = new $HAABB(hm.x - 24, hm.y - 6, hm.z - 24, hm.x + 25, hm.y + 8, hm.z + 25)
    var nl = lvt.getEntitiesOfClass($HItemEntity, box).size()
    if (nl >= 3) { var hl = Object.keys(c.members).filter(i => c.members[i].cur == 'need:loose' && rzpPlans[i] && rzpPlans[i].state == 'running').map(i => c.members[i].name)
      out.push({ k: 'loose', tier: 'chore', help: { skill: 'col_tidy' }, have: nl, target: 0, imp: 2, urg: Math.min(1, nl / 16), score: Math.round(2 * Math.min(1, nl / 16) * 100) / 100, blockedRoles: [], way: 'col_tidy', cap: 2, helpers: hl, resting: null, why: nl + ' things lying on the ground near home' }) }
  } catch (e) { }
  // any due duty that is not solo takes extra hands (Milk 2026-12-10: "idle kitsune should do the next most important job that needs a
  // hand"): lend: N sets how many (default 2), lend: 0 or solo keeps it to its owner. Weighted by how important the owner's role is.
  Object.keys(roles).forEach(rk => { var dl = roles[rk].duties || [], dn = dl.length != null ? dl.length : dl.size(); for (let i = 0; i < dn; i++) (d => {
    if (d.solo || (d.lend != null && Number(d.lend) == 0) || d.settle || d.at_item || d.away) return
    var lcap = d.lend ? Number(d.lend) : 2
    var due = false; try { due = rzcCond(server, c, h0, m0, d.when) } catch (e) { due = false }
    if (!due) return
    var lk = 'lend:' + rk + i, hl2 = Object.keys(c.members).filter(j => c.members[j].cur == 'need:' + lk && rzpPlans[j] && rzpPlans[j].state == 'running').map(j => c.members[j].name)
    var sc = Math.round(Number(roles[rk].base || 10) / 10 * 0.6 * 100) / 100
    out.push({ k: lk, tier: 'lend', help: { skill: d.skill, 'with': d['with'] || {} }, have: 0, target: 0, imp: Number(roles[rk].base || 10) / 10, urg: 0.6, score: sc, blockedRoles: [], way: d.skill, cap: lcap, helpers: hl2, resting: null, why: 'helping the ' + rk + ': ' + (d.doing || d.skill), lendOf: rk })
  })(dl.get ? dl.get(i) : dl[i]) })
  // scouting: worth a lot while little is known round home, next to nothing once the colony knows its land (Milk 2026-12-10:
  // "scouting when idle is useful early on, pretty useless late game")
  try {
    var kn = Object.keys(c.known || {}).length, ssc = Math.round(Math.max(0.05, 1.2 * (1 - kn / 60)) * 100) / 100
    var shl = Object.keys(c.members).filter(i => c.members[i].cur == 'need:scout' && rzpPlans[i] && rzpPlans[i].state == 'running').map(i => c.members[i].name)
    out.push({ k: 'scout', tier: 'scout', help: { skill: 'col_scout' }, have: kn, target: 60, imp: 1.2, urg: ssc / 1.2, score: ssc, blockedRoles: [], way: 'col_scout',
               cap: kn < 20 ? 10 : 2, helpers: shl, resting: null, why: 'scouting (' + kn + ' kinds of things known round home)' })
  } catch (e) { }
  out.sort((a, b) => b.score - a.score)
  c.triage = out; c.triageAt = server.tickCount
  return out
}

// a scouting target toward the side of home the colony knows least and no other kitsune is scouting now
function rzcScoutAway(c, id, m) {
  var sec = [0, 0, 0, 0, 0, 0, 0, 0], PI = 3.14159265
  var secOf = (x, z) => { var a = $HMth.atan2(z - c.center.z, x - c.center.x); return ((Math.floor((a + PI) / (PI / 4))) % 8 + 8) % 8 }
  ;(c.finds || []).forEach(f => { try { sec[secOf(f.at[0], f.at[2])]++ } catch (e) { } })
  Object.keys(c.members).forEach(j => { var o = c.members[j]; if (j != id && (o.cur == 'scout' || o.cur == 'need:scout') && o.scoutSec != null) sec[o.scoutSec] += 1000 })
  var best = 0; for (let si = 1; si < 8; si++) if (sec[si] < sec[best] || (sec[si] == sec[best] && Math.random() < 0.5)) best = si
  var ang = (best + 0.15 + Math.random() * 0.7) * PI / 4 - PI, dist = 80 + Math.random() * 140
  m.scoutSec = best
  return { x: Math.round(c.center.x + dist * $HMth.cos(ang)), y: c.center.y, z: Math.round(c.center.z + dist * $HMth.sin(ang)), dir: ['W', 'NW', 'N', 'NE', 'E', 'SE', 'S', 'SW'][best] }
}

function rzcTriagePick(server, id, h, m) {   // the most pressing need she can work on, with room for another pair of hands
  var c = rzcGet(), R = rzcRoles(server), mats = R.materials || {}, tools = R.tools || {}, role = (R.roles || {})[m.role] || {}
  var mine = []; (role.keeps || []).forEach(x => mine.push(String(x))); (role.duties || []).forEach(d => Object.keys(d.needs || {}).forEach(k => mine.push(String(k))))   // keeps is a Java list here: no slice()
  var best = null, bs = 0
  rzcTriage(server).forEach(n => {
    if (!n.way || n.resting || n.score <= 0) return
    if (n.seek && m.role != 'forager' && Object.keys(c.members).some(i => c.members[i].role == 'forager')) return   // Milk 2026-12-08: they kept walking far out and back: only the scout goes looking
    if (n.lendOf && (n.lendOf == m.role || rzcBuilders(c, id) >= RZC_MAX_BUILDERS)) return
    var hp = (!n.seek && n.help) || { skill: 'col_scout' }
    if (n.helpers.length >= (n.seek ? 1 : n.cap)) return
    if ((m.fails['need:' + n.k] || 0) >= 3) return
    if (hp.tool && tools[hp.tool] && rzpCount(h, tools[hp.tool].item) < 1) return
    if (hp.when && !rzcCond(server, c, h, m, hp.when)) return
    var s = n.score * (mine.indexOf(n.k) >= 0 ? 1.25 : 1) * (1 - 0.15 * n.helpers.length) * (n.seek ? 0.6 : 1)   // looking for a source is worth less than working one   // her own trade first; a need already being worked pulls a little less
    if (s > bs) { bs = s; best = n }
  })
  return best
}

function rzcSpares(h) {   // how many tools she carries beyond one of each kind (same rule as the sparetools action)
  var seen = {}, n = 0, kind = st => { if (st.isEmpty()) return null; var mk = rzhId(st).match(/^tfc:(stone|metal)\/([a-z_]+)\//); return mk ? mk[2] : null }
  var hk = kind(h.getMainHandItem()); if (hk) seen[hk] = 1
  for (let i = 0; i < h.pack.getContainerSize(); i++) { var k = kind(h.pack.getItem(i)); if (!k) continue; if (seen[k]) n++; else seen[k] = 1 }
  return n
}

// ---- builds from the village plan (2026-12-09: the settle thread's planner writes rz_teach/settlement_plan.json, phases 1 camp ..
// 5 smithy; places <id>_site/_mid/_door on the board). A duty {settle: true} builds the next unbuilt building of the lowest phase
// that still has one, never one another kitsune is already on. A plain build at <id>_site redirects to the levelled '<bp>@<id>'.
var rzcSettleMemo = { at: -1e9, plan: null }
function rzcSettlePlan(server) { if (server.tickCount - rzcSettleMemo.at > 36000 || server.tickCount < rzcSettleMemo.at) {   /* 30 min: the 2.7 MB plan read cost ~0.7 s; the planner's commit clears the memo */ try { rzcSettleMemo.plan = rzpNorm(JsonIO.read('rz_teach/settlement_plan.json')) } catch (e) { rzcSettleMemo.plan = null } rzcSettleMemo.at = server.tickCount } return rzcSettleMemo.plan }
function rzcSettleNext(server, c, id, only) {
  var pl = rzcSettlePlan(server); if (!pl || !pl.buildings) return null
  var busy = {}; Object.keys(rzpPlans).forEach(o => { if (o == id) return; var q = rzpPlans[o]; if (q && q.state == 'running' && q.vars && q.vars.done) busy[String(q.vars.done)] = true })
  var own = String(only) == 'own', me = own && c.members[id] ? String(c.members[id].name) : null   // 'own': only the house the plan gave her (2026-12-09: ten houses, one builder)
  var rx = only && only !== true && !own ? new RegExp(String(only)) : null
  var srs0 = c.settleRest || {}, tk0 = server.tickCount
  var open = pl.buildings.filter(b => !!(b.bp && c.places[b.id + '_site'] && !c.places[b.id + '_done']))   // !!: a Java list's filter takes a null as a crash (NPE every beat, 2026-12-09)
  if (!open.length) return null
  var ph = Math.min.apply(null, open.map(b => Number(b.phase || 9)))
  var cand = open.filter(b => Number(b.phase || 9) == ph && !busy[b.id + '_done'] && !(Number(srs0[b.id + '_done'] || 0) > tk0) && (!own || (me && String(b.kitsune || '') == me)) && (!rx || rx.test(String(b.id)) || rx.test(String(b.purpose))))
  return cand.length ? cand[0] : null
}
// ---- one decision for a kitsune whose plan has ended ----
function rzcDecide(server, id, h, m) {
  var c = rzcGet(), R = rzcRoles(server), role = (R.roles || {})[m.role] || {}, tools = R.tools || {}
  var key = (s) => s + '|' + m.role
  // three fails: leave it 5 min (a meal only 1 min: Kohaku sat at hunger 1 beside a full store after three far-away eat fails, 2026-12-08)
  Object.keys(m.fails || {}).forEach(k => { if (m.fails[k] >= 3 && server.tickCount - ((m.failAt || {})[k] || 0) >= (k == 'eat' ? 1200 : 6000)) m.fails[k] = 0 })
  // 1. hungry: a meal from the store, or ask the cook
  if (m.hunger < 35) {
    var food = rzcFindIn(server, 'edible')
    if (food && (m.fails['eat'] || 0) < 3) { rzcStart(server, h, m, 'col_eat', { at: food }, 'going to eat (hunger ' + m.hunger + ')'); m.cur = 'eat'; return }
    if (m.role != 'cook') rzcRequest(server, 'food', 'a meal', m.name, 'cook', {}, 'hunger ' + m.hunger)
  }
  // any job that failed three times gets another go after 5 minutes (help and fetches used to stay barred for good: kitsune sat idle)
  // 2. the tools her work needs: fetch one from the tool yard, or ask the toolsmith and help meanwhile
  var needs = (role.tools || []).filter(t => tools[t] && rzpCount(h, tools[t].item) < 1)
  for (let i = 0; i < needs.length; i++) {
    var t = tools[needs[i]], at = rzcFindIn(server, t.item, /placed_item|chest|vessel|tool_rack/)
    if (at && (m.fails['fetch_' + needs[i]] || 0) < 3) { rzcStart(server, h, m, 'col_fetch', { at: at, item: '~' + t.item, n: 1 }, 'fetching a ' + needs[i] + ' from ' + [at.x, at.y, at.z]); m.cur = 'fetch_' + needs[i]; return }
    if (!at) rzcRequest(server, 'tool', needs[i], m.name, 'toolsmith', { head: t.head, craft: t.craft, tool: '~' + t.item }, 'needed for ' + m.role + ' work')   // Milk 2026-12-09: rows of spare shovels and axes in the tool yard; only ask for a new one when none lies there
  }
  // 2b. spare tools (Milk 2026-12-08: they each hoarded 5-9): carry them to the tool yard before anything else
  if (rzcSpares(h) > 0 && (m.fails['shed'] || 0) < 3 && c.places.toolyard) { rzcStart(server, h, m, 'col_shed', {}, 'taking ' + rzcSpares(h) + ' spare tools to the tool yard'); m.cur = 'shed'; return }
  // 3. requests addressed to her role (she answers the oldest; one she claimed comes first)
  var mine = c.requests.filter(r => r.to == m.role && (r.state == 'open' || (r.state == 'claimed' && r.claimant == m.name)))
  mine.sort((a, b) => (a.claimant == m.name ? -1 : 0) - (b.claimant == m.name ? -1 : 0) || a.id - b.id)
  if (mine.length) {
    var rq = mine[0], how = (role.answers || {})[rq.kind]
    if (how && rzcCond(server, c, h, m, how.when)) {
      rq.state = 'claimed'; rq.claimant = m.name; m.req = rq.id
      rzcStart(server, h, m, how.skill, Object.assign({}, how['with'] || {}, rq.vars), 'making ' + rq.what + ' for ' + rq.by)
      m.cur = 'req'; return
    }
  }
  // 4. her duties, in order: the first whose condition holds and that has not failed three times running
  var duties = role.duties || []
  for (let i = 0; i < duties.length; i++) {
    var d = duties[i], dk = 'duty' + i
    if ((m.fails[dk] || 0) >= 3) { if (server.tickCount - (m.failAt || {})[dk] < 6000) continue; m.fails[dk] = 0 }   // three fails: leave it 5 min
    if (needs.length && d.tool && needs.indexOf(d.tool) >= 0) continue
    if (d.skill == 'col_build' && rzcBuilders(c, id) >= RZC_MAX_BUILDERS) continue
    if (d.settle) {   // the village plan's next building (see rzcSettleNext)
      if (!rzcCond(server, c, h, m, d.when)) continue
      var sb = rzcSettleNext(server, c, id, d.settle); if (!sb) continue
      var sv = Object.assign({}, d['with'] || {}, { bp: String(sb.bp), site: c.places[sb.id + '_site'], mid: c.places[sb.id + '_mid'] || c.places[sb.id + '_site'], done: sb.id + '_done' })
      if (c.places[sb.id + '_door']) sv.door = c.places[sb.id + '_door']
      rzcStart(server, h, m, d.skill, sv, (d.doing || 'building') + ': ' + String(sb.id).replace(/_/g, ' ') + ' (phase ' + sb.phase + ')'); m.cur = dk; return
    }
    if (!rzcCond(server, c, h, m, d.when)) continue
    var vars = Object.assign({}, d['with'] || {})
    if (d.at_item && d.at_places) {   // 2026-12-08: only the named spots (the kiln yard's pits), never a floor stash by the store that happens to hold a fired pot
      var ai2 = null, airx = new RegExp(d.at_item), lvp = server.overworld()
      for (let pi = 0; pi < d.at_places.length && !ai2; pi++) { var pp = c.places[String(d.at_places[pi])]; if (!pp) continue
        var pbe = lvp.getBlockEntity(new $HBlockPos(pp.x, pp.y, pp.z)); if (!pbe || !/placed_item/.test(rzpBlockId(lvp, pp.x, pp.y, pp.z))) continue
        var pcap = pbe.getCapability($HCaps.ITEM_HANDLER, null).orElse(null); if (!pcap) continue
        for (let si = 0; si < pcap.getSlots(); si++) { var pst = pcap.getStackInSlot(si); if (!pst.isEmpty() && airx.test(rzhId(pst))) { ai2 = pp; break } } }
      if (!ai2) continue; vars.k = { x: ai2.x, y: ai2.y + 1, z: ai2.z, gy: ai2.y }
    } else if (d.at_item) { var ai = rzcFindIn(server, d.at_item, /placed_item/); if (!ai) continue; vars.k = { x: ai.x, y: ai.y + 1, z: ai.z, gy: ai.y } }   // a job that starts where some item lies (fired vessels in a burned-out kiln)
    if (d.away) { var ang = Math.random() * 6.2832, dist = d.away[0] + Math.random() * (d.away[1] - d.away[0]); vars.away = { x: Math.round(c.center.x + dist * $HMth.cos(ang)), y: c.center.y, z: Math.round(c.center.z + dist * $HMth.sin(ang)) } }
    rzcStart(server, h, m, d.skill, vars, d.doing || d.skill); m.cur = dk; return
  }
  // 5. nothing of her own: the colony's triage list (replaces the old help-the-worst and lend-a-hand, which left half of them idle)
  var mats = R.materials || {}, nd = rzcTriagePick(server, id, h, m)
  if (nd) {
    var hp = (!nd.seek && nd.help) || { skill: 'col_scout' }, hv = Object.assign({}, hp['with'] || {})
    if (hp.at) { var ap = c.places[hp.at]; if (ap) hv.home = ap }   // work round a named place (the clay trench)
    if (nd.spot) hv.home = nd.spot   // gather round where it was seen
    if (nd.k == 'scout') hv.away = rzcScoutAway(c, id, m)
    if (nd.seek) { var an = Math.random() * 6.2832, di = 60 + Math.random() * 150; hv.away = { x: Math.round(c.center.x + di * $HMth.cos(an)), y: c.center.y, z: Math.round(c.center.z + di * $HMth.sin(an)) } }   // no known source: go and look for one
    nd.helpers.push(m.name)
    rzcStart(server, h, m, hp.skill, hv, (nd.seek ? 'looking for ' : '') + (nd.tier == 'stock' ? 'stocking up: ' : nd.tier == 'lend' ? '' : nd.tier == 'chore' ? 'picking up: ' : 'triage: ') + (nd.tier == 'lend' ? nd.why : nd.k + ' ' + nd.have + '/' + nd.target) + (nd.blockedRoles.length ? ' (the ' + nd.blockedRoles.join(', ') + ' waits on it)' : ''))
    m.cur = 'need:' + nd.k; return
  }
  // 6. never idle (Milk 2026-12-10: "no one should ever be idle"; many hands = many packs; at the start there is nothing to do but scout):
  // with nothing of her own and nothing on the list, she scouts, toward the side of home the colony knows least and nobody else is
  // scouting right now. Only three failed scout trips in a row rest her (5 min).
  var sf = m.fails.scout || 0
  if (sf >= 3 && server.tickCount - ((m.failAt || {}).scout || 0) >= 6000) { m.fails.scout = 0; sf = 0 }
  if (sf < 3 && c.center) {
    var aw = rzcScoutAway(c, id, m)
    rzcStart(server, h, m, 'col_scout', { away: aw }, 'scouting ' + aw.dir + ' (nothing on the list needs a hand)')
    m.cur = 'scout'; return
  }
  var tl = rzcTriage(server).filter(n => n.score > 0)
  m.doing = 'resting by the store' + (tl.length ? ' (nothing on the list she can do: ' + tl.slice(0, 3).map(n => n.k + (n.resting ? ' resting' : !n.way ? ' no way' : n.helpers.length >= n.cap ? ' full' : '')).join(', ') + ')' : ' (the list is empty)')
  m.cur = null; m.idleUntil = server.tickCount + 600
  if (c.places.home) rzhAct(server, { a: 'journey', h: id, x: c.places.home.x + Math.round(Math.random() * 6 - 3), z: c.places.home.z + Math.round(Math.random() * 6 - 3) })
}

function rzcEnded(server, id, m, plan) {   // her plan is over: book it to the request or duty it was for
  var c = rzcGet(), ok = plan.state == 'done', k = m.cur
  if (k) { if (ok) m.fails[k] = 0; else { m.fails[k] = (m.fails[k] || 0) + 1; (m.failAt = m.failAt || {})[k] = server.tickCount } }
  if (ok) m.done = (m.done || 0) + 1
  var why = ok ? 'done' : String(rzcTail(plan.log, 1)[0] || 'stuck').replace(/^\d+s /, '')
  m.last = (m.doing || plan.name) + ': ' + why
  if (k && k.indexOf('need:') == 0) {   // the triage list keeps the colony's count: three fails in a row by anyone rest that need 10 min
    var nk = k.substring(5), nfs = (c.needFails = c.needFails || {})
    if (ok) delete nfs[nk]; else { var ne = nfs[nk] = nfs[nk] || { n: 0 }; ne.n++; ne.at = server.tickCount; ne.why = why.substring(0, 120) }
  }
  if (!ok) { var tr = rzcTail(m.trouble, 5); tr.push(Math.round(server.tickCount / 20) + 's ' + (m.doing || plan.name) + ': ' + why); m.trouble = tr }
  if (!ok && String(plan.name) == 'col_nuggets' && /no nuggets left/.test(why) && plan.vars && plan.vars.home && c.known) { var hx = Number(plan.vars.home.x), hz = Number(plan.vars.home.z); Object.keys(c.known).forEach(kk => { var o = c.known[kk]; if (/^ore nugget/.test(kk) && o && Math.abs(Number(o.x) - hx) + Math.abs(Number(o.z) - hz) < 32) delete c.known[kk] }); (c.finds || []).forEach(f => { if (f && f.at && Math.abs(Number(f.at[0]) - hx) + Math.abs(Number(f.at[2]) - hz) < 32 && f.saw) Object.keys(f.saw).forEach(kk => { if (/^ore nugget/.test(kk)) delete f.saw[kk] }) }); rzcNote(server, m.name + ' found the nuggets at ' + hx + ',' + hz + ' all picked: the scout looks farther out') }   // 2026-12-09: picked-over spots were tried forever and the scout never went looking
  if (!ok && String(plan.name) == 'col_build' && plan.vars && plan.vars.done && /not finished yet/.test(why)) { var srs = (c.settleRest = c.settleRest || {}); srs[String(plan.vars.done)] = server.tickCount + 6000 }   // 2026-12-09: a house whose frame stands and only the roof waits (no saw, no thatch) was rebuilt-checked back to back: rest it 5 min
  if (m.req) {
    var rq = c.requests.filter(r => r.id == m.req)[0]
    if (rq) {
      if (ok) { rq.state = 'done'; rq.done = Math.round(server.tickCount / 20); rzcNote(server, m.name + ' finished ' + rq.what + ' for ' + rq.by) }
      else { rq.tries++; rq.claimant = null; rq.state = rq.tries >= 3 ? 'blocked' : 'open'; rq.blocker = why; rq.blockedAt = server.tickCount; rzcNote(server, m.name + ' could not make ' + rq.what + ': ' + why) }
    }
    m.req = null
  }
  if (k == 'eat' && ok) { }
  m.cur = null; m.doing = 'deciding'
}

// eat: the meal comes out of her pack, or out of the store she stands at
var rzcBaseAct = rzhAct
rzhAct = function (server, req) {
  var a = String(req.a)
  if (a == 'eat') {
    var h = rzhGet(server, req), id = String(h.uuid), bn0 = rzcBoardOf(id) || 'colony', c = rzcWith(bn0, () => rzcGet()), m = c && c.members[id]
    var slot = -1, src = null
    for (let i = 0; i < h.pack.getContainerSize(); i++) { var s = h.pack.getItem(i); if (!s.isEmpty() && s.getItem().isEdible()) { slot = i; break } }
    if (slot < 0 && req.x != null) {
      rzhReach(h, req.x, req.y, req.z)
      var be = h.level.getBlockEntity(new $HBlockPos(req.x, req.y, req.z)), cap = be ? be.getCapability($HCaps.ITEM_HANDLER, null).orElse(null) : null
      if (cap) for (let i = 0; i < cap.getSlots(); i++) { var cs = cap.getStackInSlot(i); if (!cs.isEmpty() && cs.getItem().isEdible()) { src = cap.extractItem(i, 1, false); break } }
    }
    var meal = slot >= 0 ? h.pack.getItem(slot) : src
    if (!meal || meal.isEmpty()) throw 'nothing to eat here'
    var what = rzhId(meal)
    if (slot >= 0) meal.shrink(1)
    if (m) m.hunger = Math.min(100, m.hunger + 30)
    try { h.level.playSound(null, h.blockPosition(), Java.loadClass('net.minecraft.sounds.SoundEvents').GENERIC_EAT, Java.loadClass('net.minecraft.sounds.SoundSource').NEUTRAL, 0.6, 1.0) } catch (e) { }
    return { ate: what, hunger: m ? m.hunger : null }
  }
  if (a == 'lightfire') {   // relight a built fire (firepit, forge) with the firestarter in hand. A player's firestarter aims through a
    // firepit's open shape at the ground under it, so the bridge does what a strike that lands does: one use off the firestarter, then
    // TFC's own light() on the device (which only catches if fuel is in it).
    var hl = rzhGet(server, req), lvl = hl.level, pl2 = new $HBlockPos(req.x, req.y, req.z)
    if (!rzhMatch(hl.getMainHandItem(), '~^tfc:firestarter$')) rzhAct(server, { a: 'hold', h: String(hl.uuid), item: '~^tfc:firestarter$' })
    rzhReach(hl, req.x, req.y, req.z)
    var fs = hl.getMainHandItem(), fbe = lvl.getBlockEntity(pl2)
    if (!fbe || !fbe.light) throw 'nothing to light there'
    hl.swing($HHand.MAIN_HAND)
    fs.setDamageValue(fs.getDamageValue() + 1); if (fs.getDamageValue() >= fs.getMaxDamage()) fs.shrink(1)
    if (Math.random() > 0.7) return { lit: false, why: 'the spark did not catch', hand: rzhStack(hl.getMainHandItem()) }
    var ok = fbe.light(lvl.getBlockState(pl2))
    return { lit: ok, why: ok ? 'caught' : 'no fuel in it', now: rzhState(lvl, req.x, req.y, req.z), hand: rzhStack(hl.getMainHandItem()) }
  }
  if (a == 'sparetools') {   // Milk 2026-12-08: every kitsune ended up carrying 5-7 stone tools and no room to work. Keep one of each kind
    // (the one in hand counts), set the rest down in the tool yard where anyone who lacks one fetches it
    var hs = rzhGet(server, req), cs2 = rzcWith(rzcBoardOf(String(hs.uuid)) || 'colony', () => rzcGet()), ty = cs2 && cs2.places.toolyard
    if (!ty) throw 'no tool yard'
    var kind = st => { if (st.isEmpty()) return null; var idk = rzhId(st), mk = idk.match(/^tfc:(stone|metal)\/([a-z_]+)\//); return mk ? mk[2] : (idk == 'tfc:firestarter' ? 'firestarter' : null) }
    var seenK = {}, spare = [], hk = kind(hs.getMainHandItem()); if (hk) seenK[hk] = 1
    for (let i = 0; i < hs.pack.getContainerSize(); i++) { var kk = kind(hs.pack.getItem(i)); if (!kk) continue; if (seenK[kk]) spare.push(i); else seenK[kk] = 1 }
    if (!spare.length) return { spare: 0 }
    var rs = rzcBaseAct(server, { a: 'stash', h: String(hs.uuid), x: ty.x, y: ty.y, z: ty.z, r: 6, item: '*', slots: spare })
    return { spare: spare.length, moved: rs.moved, pack: rs.pack }
  }
  if (a == 'notefinds') {   // the scout writes down what she sees around her (ore nuggets, clay, fruit, water, others' buildings)
    var hn = rzhGet(server, req), cn = rzcWith(rzcBoardOf(String(hn.uuid)) || 'colony', () => rzcGet()), lvn = hn.level, bpn = hn.blockPosition(), rn = req.r || 16, saw = {}
    var CAT = [[/ore\/small_([a-z_]+)/, 'ore nugget: $1'], [/^tfc:clay/, 'clay'], [/^dtphc2:([a-z_]+)/, 'fruit: $1'], [/water/, 'water'], [/^tfc:plant\/([a-z_]+_bush)/, 'bush: $1'],
               [/^tfc:wild_crop\/([a-z_]+)/, 'wild crop: $1'], [/^tfc:crop\/([a-z_]+)/, 'crop: $1'], [/^dynamictrees:([a-z_]+)_branch/, 'tree: $1'], [/^tfc:sand/, 'sand'], [/^tfc:rock\/loose\/([a-z_]+)/, 'loose rock: $1'], [/chest|bed|door|firepit|forge/, 'built: $&']]
    for (let dx = -rn; dx <= rn; dx += 1) for (let dz = -rn; dz <= rn; dz += 1) for (let dy = -2; dy <= 4; dy++) {   // was -3..6: 150-180 ms a look
      var st = lvn.getBlockState(new $HBlockPos(bpn.getX() + dx, bpn.getY() + dy, bpn.getZ() + dz)); if (st.isAir()) continue
      var bid = String($HReg.BLOCKS.getKey(st.getBlock()))
      for (let k = 0; k < CAT.length; k++) { var mt = bid.match(CAT[k][0]); if (mt) { var nm = CAT[k][1].replace('$1', mt[1] || '').replace('$2', mt[2] || '').replace('$&', mt[0]); saw[nm] = (saw[nm] || 0) + 1; break } }
    }
    if (cn) { cn.known = cn.known || {}; Object.keys(saw).forEach(k => { var o = cn.known[k], dn = Math.pow(bpn.getX() - cn.center.x, 2) + Math.pow(bpn.getZ() - cn.center.z, 2); if (!o || o.d > dn) cn.known[k] = { x: bpn.getX(), y: bpn.getY(), z: bpn.getZ(), d: dn, n: saw[k] } }) }   // where each thing was seen (nearest home): the triage list sends gatherers there
    if (cn) { cn.finds = cn.finds || []; cn.finds.push({ at: [bpn.getX(), bpn.getY(), bpn.getZ()], by: (cn.members[String(hn.uuid)] || {}).name, saw: saw, t: Math.round(server.tickCount / 20) }); if (cn.finds.length > 30) cn.finds.shift() }
    return { saw: saw }
  }
  if (a == 'colony' && req.board != null && !req._onBoard) { var bnm = String(req.board); if (!rzcBoards[bnm]) throw 'no board ' + bnm + ' (registered: ' + Object.keys(rzcBoards).join(', ') + ')'; return rzcWith(bnm, () => rzhAct(server, Object.assign({}, req, { _onBoard: 1 }))) }
  if (a == 'colony' && String(req.item || '') == 'boards') return { boards: Object.keys(rzcBoards).map(k => ({ name: k, file: rzcBoards[k].file, roles: rzcBoards[k].roles, members: rzcWith(k, () => { var d = rzcGet(); return d ? Object.keys(d.members).length : 0 }) })) }
  if (a == 'colony') {
    var sub = String(req.item || 'status')
    if (sub == 'found') { var who = req.owner || null; var cc = rzcFound(server, req.x, req.y, req.z, req.n || 10, who); return { founded: Object.keys(cc.members).length, members: rzcBrief(server) } }
    var col = rzcGet(); if (!col) throw 'no colony yet'
    if (sub == 'fixlogs') {   // one-off: vanilla DT logs already cut become TFC logs (in colony stores, piles and packs)
      var lvf = server.overworld(), nfix = 0, R0 = col.radius || 48, swap = st => { var to = RZL_LOGS[rzhId(st)] || null; return to }
      var fixInv = (get, set, nslots) => { for (let i = 0; i < nslots; i++) { var st = get(i); if (st.isEmpty()) continue; var to = swap(st); if (to) { set(i, new $HItemStack($HReg.ITEMS.getValue(new $HRL(to)), st.getCount())); nfix += st.getCount() } } }
      for (let dx = -3; dx <= 3; dx++) for (let dz = -3; dz <= 3; dz++) {
        var cxx = (col.center.x >> 4) + dx, czz = (col.center.z >> 4) + dz; if (!rzpLoaded(lvf, cxx, czz)) continue
        var bes = lvf.getChunk(cxx, czz).getBlockEntities().values().toArray()
        for (let i = 0; i < bes.length; i++) { var cap = bes[i].getCapability($HCaps.ITEM_HANDLER, null).orElse(null); if (!cap || !cap.setStackInSlot) continue; fixInv(k => cap.getStackInSlot(k), (k, v) => cap.setStackInSlot(k, v), cap.getSlots()); bes[i].setChanged() }
      }
      Object.keys(col.members).forEach(i => { var e = rzcEnt(server, i); if (!e) return; fixInv(k => e.pack.getItem(k), (k, v) => e.pack.setItem(k, v), e.pack.getContainerSize()); var hd = e.getMainHandItem(); var to = !hd.isEmpty() && swap(hd); if (to) { e.setItemInHand($HHand.MAIN_HAND, new $HItemStack($HReg.ITEMS.getValue(new $HRL(to)), hd.getCount())); nfix += hd.getCount() } })
      return { converted: nfix }
    }
    if (sub == 'revive') {   // a kitsune who died comes back at home with her name and work (her pack is lost where she fell)
      var dead = Object.keys(col.members).filter(i => col.members[i].name == String(req.re))[0]; if (!dead) throw 'no kitsune ' + req.re
      var old = rzcEnt(server, dead); if (old && old.isAlive()) throw req.re + ' is alive'
      var hm = col.places.home, rv = rzhAct(server, { a: 'spawn', x: hm.x + 1, y: hm.y, z: hm.z + 2, owner: req.owner || null })
      var ne = rzcEnt(server, rv.spawned); try { ne.setCustomName(Text.of(String(req.re))); ne.setCustomNameVisible(true) } catch (e) { }
      var rec = col.members[dead]; delete col.members[dead]; delete rzpPlans[dead]
      rec.doing = 'back home'; rec.fails = {}; rec.req = null; rec.since = server.tickCount; rec.hunger = Math.max(rec.hunger, 70); rec.deaths = (rec.deaths || 0) + 1
      col.members[rv.spawned] = rec
      rzcNote(server, req.re + ' came back home')
      rzcSave(); return { revived: rv.spawned }
    }
    if (sub == 'survey') { rzcSurvey(server); var tri = rzcPlain(rzcTriage(server)); rzcSave(); return { triage: tri, stock: col.stock, sites: Object.keys(col.sites).map(k => k + ' ' + col.sites[k].length), places: col.places } }
    if (sub == 'triage') { return { triage: rzcPlain(rzcTriage(server)) } }
    if (sub == 'purge') {   // floor piles round home: stacks of a material stocked past 4x its target are let go (2026-12-08: ~2900 bamboo and 800 straw in piles walled the store in); an emptied pile goes
      var lvp = server.overworld(), hp = col.places.home, R2 = Number(req.r || 12), mats2 = (rzcRoles(server).materials || {}), gone = 0, cleared = 0
      var over = Object.keys(mats2).filter(k => mats2[k].item && mats2[k].target && (col.stock[k] || 0) > 4 * Number(mats2[k].target)).map(k => new RegExp(mats2[k].item))
      if (req.re) over.push(new RegExp(String(req.re)))   // named junk too (twigs, roots, mud the clearing brought in)
      for (let x = hp.x - R2; x <= hp.x + R2; x++) for (let z = hp.z - R2; z <= hp.z + R2; z++) for (let y = hp.y - 2; y <= hp.y + 2; y++) {
        if (!/placed_item/.test(rzpBlockId(lvp, x, y, z))) continue
        var bp2 = new $HBlockPos(x, y, z), be2 = lvp.getBlockEntity(bp2); if (!be2) continue
        var cap2 = be2.getCapability($HCaps.ITEM_HANDLER, null).orElse(null); if (!cap2) continue
        var left = 0
        for (let i = 0; i < cap2.getSlots(); i++) { var st2 = cap2.getStackInSlot(i); if (st2.isEmpty()) continue
          if (over.some(r => r.test(rzhId(st2)))) { var ex = cap2.extractItem(i, st2.getCount(), false); gone += ex.getCount() } else left++ }
        if (!left) { lvp.removeBlock(bp2, false); cleared++ }
      }
      col.surveyed = 0; rzcSave(); return { gone: gone, piles_cleared: cleared }
    }
    if (sub == 'preview') { col.paused = true; return { plans: rzcPlain(rzcPreview(server, col, req)) } }
    if (sub == 'unpreview') { return rzcUnpreview(server, col) }
    if (sub == 'fresh') {   // after a reset: forget every place and what was built; x y z is the new home and centre
      var keep = {}; if (req.x != null) keep.home = { x: Number(req.x), y: Number(req.y), z: Number(req.z) }   // home = x y z; the store is set after with item=place
      col.places = keep; if (keep.home) col.center = keep.home; col.sites = {}; col.stores = []; col.surveyed = 0; rzcSave(); return { places: col.places }
    }
    if (sub == 'pause') { col.paused = true; Object.keys(col.members).forEach(i => { var pl = rzpPlans[i]; if (pl) pl.state = 'stopped'; var e = rzcEnt(server, i); if (e) e.getNavigation().stop() }); rzcSave(); return { paused: true } }
    if (sub == 'resume') { col.paused = false; rzcSave(); return { paused: false } }
    if (sub == 'place') { col.places[String(req.re)] = { x: req.x, y: req.y, z: req.z }; rzcSave(); return { places: col.places } }
    if (sub == 'unplace') { delete col.places[String(req.re)]; rzcSave(); return { ok: true } }
    if (sub == 'role') { var mm = Object.keys(col.members).filter(i => col.members[i].name == String(req.re))[0]; if (!mm) throw 'no kitsune ' + req.re; col.members[mm].role = String(req.keep); rzcSave(); return { ok: true } }
    if (sub == 'reset_fails') { col.needFails = {}; Object.keys(col.members).forEach(i => { col.members[i].fails = {} }); col.requests.forEach(r => { if (r.state == 'blocked') { r.state = 'open'; r.tries = 0 } }); rzcSave(); return { ok: true } }
    return rzcPlain({ center: col.center, paused: !!col.paused, places: col.places, stock: col.stock, growing: col.growing, triage: rzcTriage(server), sites: Object.keys(col.sites).map(k => k + ' ' + col.sites[k].length),
             requests: col.requests.filter(r => r.state != 'done' || server.tickCount / 20 - (r.done || 0) < 600), members: rzcBrief(server), log: rzcTail(col.log, 25), finds: rzcTail((col.finds || []).map(f => JSON.stringify(f)), 5) })
  }
  return rzcBaseAct(server, req)
}

function rzcBrief(server) {
  var c = rzcGet(), out = []
  Object.keys(c.members).forEach(id => {
    var m = c.members[id], h = rzcEnt(server, id), pl = rzpPlans[id]
    out.push({ name: m.name, role: m.role, doing: m.doing, hunger: m.hunger, done: m.done || 0, last: m.last || '', at: h ? [Math.floor(h.getX()), Math.floor(h.getY()), Math.floor(h.getZ())] : 'not loaded',
               plan: pl ? pl.name + ' ' + pl.state : null, trouble: rzcTail(m.trouble, 6), step: pl ? rzcTail(pl.log, 1)[0] || null : null, pack: h ? rzhPack(h) : null, fails: m.fails })
  })
  return out
}

// the colony's heartbeat
ServerEvents.tick(rzLagT('tick8@2587', event => {
  var server = event.server
  if (server.tickCount % 100 != 37) return
  Object.keys(rzcBoards).forEach(bn => { try { rzcWith(bn, () => rzcBeat(server)) } catch (e) { console.error('[rzbeat] ' + bn + ': ' + e + ' | ' + e.stack) } })
}))

// ---- previews (Milk 2026-12-08 23:42: "have them spawn glass where their plans are so i can see what they're planning and where. Do not
// have them work on anything"). Each kitsune takes the buildings her role's duties ask for and sites them herself on the ground as it is
// now: open, dry, treeless ground near home, flat within one block, clear of the others' plans and of the clay machine; she marks the site
// on the board and shows the building's shape in glass of her own colour (air cells only: nothing is dug or broken). unpreview takes it away.
var RZC_GLASS = ['white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black', 'gray', 'light_gray']
function rzcGround(lv, x, z, y0) { for (let y = y0 + 8; y >= y0 - 10; y--) { var id = rzpBlockId(lv, x, y, z); if (id == 'minecraft:air' || rzpOpen(id)) continue; return { y: y, id: id } } return null }
function rzcFitSite(lv, bb, taken, near) {   // bb = [mnx, mnz, mxx, mxz] of the blueprint (local); first origin on rings round 'near' that fits
  var bad = /water|ice|log|leaves|branch|dynamictrees|dttfc|dtphc|bamboo|mud|rebar|concrete|glass|placed_item|chest|barrel|crate/
  for (let r = 0; r <= 72; r += 3) { var na = Math.max(1, Math.round(r * 2)); for (let a = 0; a < na; a++) {
    var ang = a / na * 6.2832, ox = Math.round(near.x + r * Math.cos(ang)), oz = Math.round(near.z + r * Math.sin(ang))
    var x1 = ox + bb[0], z1 = oz + bb[1], x2 = ox + bb[2], z2 = oz + bb[3]
    if (taken.some(t => x1 - 2 <= t[2] && x2 + 2 >= t[0] && z1 - 2 <= t[3] && z2 + 2 >= t[1])) continue
    var ys = {}, ok = true, mn = 999, mx = -999
    for (let x = x1; x <= x2 && ok; x++) for (let z = z1; z <= z2; z++) {
      var g = rzcGround(lv, x, z, near.y); if (!g || bad.test(g.id)) { ok = false; break }
      mn = Math.min(mn, g.y); mx = Math.max(mx, g.y); if (mx - mn > 1) { ok = false; break }
      ys[g.y] = (ys[g.y] || 0) + 1
    }
    if (!ok) continue
    var gy = Number(Object.keys(ys).sort((p, q) => ys[q] - ys[p])[0])
    return { x: ox, y: gy, z: oz, box: [x1, z1, x2, z2] }
  } }
  return null
}
function rzcPreview(server, col, req) {
  var lv = server.overworld(), R = rzcRoles(server), out = [], taken = [[17, 16, 33, 28]]   // the clay/sand machine and Milk's care package
  var bps = rzpNorm(JsonIO.read('rz_teach/blueprints.json')) || {}, home = col.places.home
  var skip = req.re ? null : /^vil_(wall|decor)_/   // the old architect's wall and decor bits were placed for the old ground
  col.preview = col.preview || []
  var ids = Object.keys(col.members), ci = 0
  ids.forEach(id => {
    var m = col.members[id], role = (R.roles || {})[m.role] || {}, colour = RZC_GLASS[(ci++) % RZC_GLASS.length]
    var mine = (role.duties || []).filter(d => d.skill == 'col_build' && d['with'] && d['with'].bp && (!skip || !skip.test(String(d['with'].bp))) && (!req.re || new RegExp(String(req.re)).test(String(d['with'].bp))))
    mine.forEach(d => {
      var w = d['with'], nm = String(w.bp), bp = bps[nm]; if (!bp || !bp.cells) { out.push({ kitsune: m.name, bp: nm, why: 'no blueprint' }); return }
      if (out.some(o => o.bp == nm)) return   // two roles both list it: the first plans it
      var bb = [1e9, 1e9, -1e9, -1e9]; bp.cells.forEach(c => { bb[0] = Math.min(bb[0], c.dx); bb[1] = Math.min(bb[1], c.dz); bb[2] = Math.max(bb[2], c.dx); bb[3] = Math.max(bb[3], c.dz) })
      var s = rzcFitSite(lv, bb, taken, home)
      if (!s) { out.push({ kitsune: m.name, bp: nm, why: 'no flat open ground for it within 72' }); return }
      taken.push(s.box)
      var sk = String(w.site || '').replace(/^@/, ''), mk = String(w.mid || '').replace(/^@/, '')
      if (sk) col.places[sk] = { x: s.x, y: s.y, z: s.z }
      if (mk && /_mid$/.test(mk)) col.places[mk] = { x: Math.round((s.box[0] + s.box[2]) / 2), y: s.y + 1, z: Math.round((s.box[1] + s.box[3]) / 2) }
      var glass = $HReg.BLOCKS.getValue(new $HRL('minecraft:' + colour + '_stained_glass')).defaultBlockState(), n = 0
      bp.cells.forEach(c => {
        var x = s.x + c.dx, y = s.y + c.dy, z = s.z + c.dz, bid = rzpBlockId(lv, x, y, z)
        if (bid != 'minecraft:air' && !rzpOpen(bid)) return
        if (c.role == 'dig' || (c.blocks && c.blocks.length == 1 && String(c.blocks[0]) == 'air')) return
        lv.setBlock(new $HBlockPos(x, y, z), glass, 2); col.preview.push([x, y, z]); n++
      })
      if (!n) {   // all of it lies in the ground (a firepit, a pit): show its footprint one block up instead
        var cols = {}; bp.cells.forEach(c => { cols[c.dx + ',' + c.dz] = [s.x + c.dx, s.z + c.dz] })
        Object.keys(cols).forEach(k => { var x = cols[k][0], z = cols[k][1], g = rzcGround(lv, x, z, s.y); if (!g) return; var y = g.y + 1
          if (!rzpOpen(rzpBlockId(lv, x, y, z)) && rzpBlockId(lv, x, y, z) != 'minecraft:air') return
          lv.setBlock(new $HBlockPos(x, y, z), glass, 2); col.preview.push([x, y, z]); n++ })
      }
      out.push({ kitsune: m.name, role: m.role, bp: nm, colour: colour, site: [s.x, s.y, s.z], box: s.box, glass: n })
    })
  })
  rzcSave(); return out
}
function rzcUnpreview(server, col) {
  var lv = server.overworld(), n = 0, air = $HReg.BLOCKS.getValue(new $HRL('minecraft:air')).defaultBlockState()
  ;(col.preview || []).forEach(p => { if (/stained_glass$/.test(rzpBlockId(lv, p[0], p[1], p[2]))) { lv.setBlock(new $HBlockPos(p[0], p[1], p[2]), air, 2); n++ } })
  col.preview = []; rzcSave(); return { cleared: n }
}

function rzcBuilders(c, but) {   // how many of hers are on a build right now (owners and helpers)
  var n = 0; Object.keys(c.members).forEach(i => { if (i == but) return; var p = rzpPlans[i]; if (p && p.state == 'running' && p.name == 'col_build') n++ }); return n
}
var RZC_MAX_BUILDERS = 99   // Milk 2026-12-08: no cap on builds now that they break to eat
function rzcShedJunk(server, c, h) {   // stuff the colony has 4x too much of (bamboo from site clearing): she keeps one stack, the rest is let go
  try {
    var mats = (rzcRoles(server).materials || {}), out = 0
    Object.keys(mats).forEach(k => { var mt = mats[k]; if (!mt.item || !mt.target || (c.stock[k] || 0) < 4 * Number(mt.target)) return
      var rx = new RegExp(mt.item), kept = false
      for (let i = 0; i < h.pack.getContainerSize(); i++) { var st = h.pack.getItem(i); if (st.isEmpty() || !rx.test(rzhId(st))) continue; if (!kept) { kept = true; continue } out += st.getCount(); h.pack.setItem(i, $HItemStack.EMPTY) } })
    return out
  } catch (e) { return 0 }
}

function rzcOrdered(m) { return !!(m && m.order && (m.order.state == 'active' || m.order.state == 'held')) }   // zz_rz_orders.js: she is doing what Milk told her; standing far out or still is not 'stranded' then
function rzcBeat(server) {   // one heartbeat of the current board
  var c = rzcGet()
  if (!c || c.paused) return
  var tb0 = Date.now(), tsv = 0
  try {
    if (!c.surveyed || server.tickCount - c.surveyed > 2400 || server.tickCount < c.surveyed) { var ts0 = Date.now(); rzcSurvey(server); tsv = Date.now() - ts0 }
    var hungerTick = server.tickCount - (c.hungerAt || 0) >= 1800 || server.tickCount < (c.hungerAt || 0)
    if (hungerTick) c.hungerAt = server.tickCount
    Object.keys(c.members).forEach(id => {
      var m = c.members[id], h = rzcEnt(server, id); rzCrumb = 'member ' + m.name
      if (!h || !h.isAlive()) { m.doing = h ? 'gone' : 'away (not loaded)'; return }
      if (hungerTick) m.hunger = Math.max(0, m.hunger - 1)
      // stranded (2026-12-09 overnight): kitsune who went 80-110 out for bamboo, berries or copper could not walk back across a river and
      // bamboo (journey 'too far ... goto first' over and over, hunger down to 7). Three such failures in a row, far from home: she is
      // brought back to the home fire, and it is written in the log so Milk sees it happened. A stand-in until the walker can swim/bridge.
      if (c.places.home && !rzcOrdered(m)) { var hdx = h.getX() - c.places.home.x, hdz = h.getZ() - c.places.home.z, hfar = Math.sqrt(hdx * hdx + hdz * hdz)
        var trl = m.trouble && m.trouble.length ? String(m.trouble[m.trouble.length - 1]) : String(m.last || '')   // timestamped, so the same failure twice counts twice
        var tf = /too far \(\d+(\.\d+)? blocks|stuck: no closer|legs toward .* keep failing/.test(trl)
        if (tf && hfar > 48 && m.lastSeen != trl) { m.farN = (m.farN || 0) + 1; m.lastSeen = trl } else if (!tf || hfar <= 48) m.farN = 0
        // 2026-12-10 Hikari sat 1 h at the foot of a sheer 60-block shale cliff, 93 out: her failures read 'no basalt', not 'too far', so farN never counted. Also: far out and not moved 4 blocks in 5 min = stranded
        var sp = m.stillPos
        if (!sp || Math.abs(h.getX() - sp.x) + Math.abs(h.getY() - sp.y) + Math.abs(h.getZ() - sp.z) > 4 || server.tickCount < sp.t) m.stillPos = { x: h.getX(), y: h.getY(), z: h.getZ(), t: server.tickCount }
        else if (hfar > 48 && server.tickCount - sp.t > 6000) { m.farN = 3; m.stillPos = null }
        // 2026-12-10 hourly check 3: an hour hopping between a sea-cliff bank and the water, never 5 min still nor 3 min wet. Far out, inside
        // 16 blocks for 10 min, and not one job finished there: stranded
        var ap = m.areaPos
        if (!ap || Math.abs(h.getX() - ap.x) + Math.abs(h.getZ() - ap.z) > 16 || server.tickCount < ap.t || (m.done || 0) != ap.done) m.areaPos = { x: h.getX(), z: h.getZ(), t: server.tickCount, done: m.done || 0 }
        else if (hfar > 48 && server.tickCount - ap.t > 12000) { m.farN = 3; m.areaPos = null }
        if (h.isInWater()) { if (!m.wetSince || server.tickCount < m.wetSince) m.wetSince = server.tickCount; else if (hfar > 48 && server.tickCount - m.wetSince > 3600) { m.farN = 3; m.wetSince = 0 } } else m.wetSince = 0   // 2026-12-10: 3 min treading water along a sea cliff, far out: stranded too
        if (m.farN >= 3) { var pl0 = rzpPlans[id]; if (pl0) pl0.state = 'stopped'; h.getNavigation().stop(); (c.badSpots = (c.badSpots || []).filter(q => q.until > server.tickCount)).push({ x: Math.round(h.getX()), z: Math.round(h.getZ()), until: server.tickCount + 72000 }); var sxz = Math.round(h.getX()) + ',' + Math.round(h.getY()) + ',' + Math.round(h.getZ())
          h.setPos(c.places.home.x + 0.5, c.places.home.y, c.places.home.z + 0.5); m.farN = 0
          rzcNote(server, m.name + ' was stranded ' + Math.round(hfar) + ' blocks out (' + sxz + ') and could not walk back: brought home'); m.cur = null; return } }
      var pl = rzpPlans[id], dj = rzhJobs[id]
      rzcShedJunk(server, c, h)
      try { if (h.maxUpStep() < 1.0) h.setMaxUpStep(1.05) } catch (e) { }   // Milk 2026-12-08 "they get stuck on large vessels so easily... path around or over them": she steps up over a vessel or a pile like a horse, and the pathfinder plans over them
      if (pl && pl.state == 'running' && m.hunger < 22 && pl.name != 'col_eat' && m.cur != 'need:food' && rzcFindIn(server, 'edible')) {   // 2026-12-10 Hikari at hunger 0, no food anywhere: this stopped her own food search every beat before it could fail, so it never rested and she stood still for an hour. Only stop for a meal that exists, and never the food run itself   // a 20-minute build let them starve to the low 20s: stop and go eat
        pl.state = 'stopped'; h.getNavigation().stop(); if (dj) { dj.state = 'stopped'; try { rzhJobEnd(server, h.level, h, dj, 'stopped: hungry') } catch (e) { } }
        m.cur = null; m.last = (m.doing || pl.name) + ': stopped to eat (hunger ' + m.hunger + ')'
      }
      if (pl && pl.state == 'running') return
      if (pl && pl.state == 'waiting' && (rzpAgenda[id] || []).some(x => x.due - server.tickCount < 600)) return   // something of hers comes due within 30 s: wait for it; else get on with work meanwhile
      if (dj && ['walking', 'digging', 'looking', 'pickup', 'approach', 'working', 'clearing', 'chasing'].indexOf(String(dj.state)) >= 0 && m.cur) return
      if (m.cur && pl && pl.state != 'running') rzcEnded(server, id, m, pl)
      var agn = rzpAgenda[id] || []   // 2026-12-08: a visit she scheduled (pour the copper when the kiln opens) came due while the colony kept handing her new work, and the melt cooled in the pit three times
      if (agn.some(x => x.due <= server.tickCount)) { try { rzpNext(server, h, pl || { state: 'done' }); m.cur = null; m.doing = 'back to ' + (rzpPlans[id] ? rzpPlans[id].name : 'her visit') } catch (e) { } return }
      if (agn.some(x => x.due - server.tickCount < 600)) return   // due within 30 s: take nothing new on
      if (m.idleUntil && m.idleUntil > server.tickCount) return
      m.idleUntil = 0
      rzCrumb = 'decide ' + m.name; rzcDecide(server, id, h, m)
    })
    rzCrumb = 'requests'
    // a blocked request is tried again after 10 minutes: what blocked it (no sticks, no basalt, no tool yard) often changes (2026-12-09)
    c.requests.forEach(r => { if (r.state == 'blocked' && server.tickCount - Number(r.blockedAt || 0) > 12000) { r.state = 'open'; r.tries = 0; r.blocker = null } })
    // requests that were made for someone who has since got the thing are closed
    c.requests.forEach(r => { if (r.state == 'open' && r.kind == 'tool') { var who = Object.keys(c.members).filter(i => c.members[i].name == r.by)[0], hh = who && rzcEnt(server, who), t = (rzcRoles(server).tools || {})[r.what]; if (hh && t && rzpCount(hh, t.item) > 0) { r.state = 'done'; r.done = Math.round(server.tickCount / 20) } } })
    if (c.requests.length > 60) { var rqA = [], rqD = []; for (let qi = 0; qi < c.requests.length; qi++) { var rq0 = c.requests[qi]; if (rq0.state == 'done') rqD.push(rq0); else rqA.push(rq0) } c.requests = rqA.concat(rqD.slice(Math.max(0, rqD.length - 20))) }   // plain arrays: a Java list has no concat (2026-12-09: 'Not implemented yet!' killed every beat)
    var tw0 = Date.now(); rzcSave(); var tw = Date.now() - tw0
    var tb = Date.now() - tb0; if (tb > 50) console.info('[rzlag] beat ' + rzcCurName + ' ' + tb + 'ms (survey ' + tsv + ', save ' + tw + ')')
  } catch (e) { rzcNote(server, 'colony error: ' + e); rzcSave() }
}

// ===================== vanilla logs from Dynamic Trees -> TFC logs (Milk 2026-12-08) =====================
// DT's mangrove and jungle families drop minecraft:mangrove_log / minecraft:jungle_log, which TFC can't burn, saw or
// build with. Every such drop becomes the TFC log as it lands (jungle -> kapok, the pack's wood remap).
// (Lives here because her game is open; to move into its own pack script once she's off.)
var RZL_LOGS = { 'minecraft:mangrove_log': 'tfc:wood/log/mangrove', 'minecraft:jungle_log': 'tfc:wood/log/kapok' }
EntityEvents.spawned('minecraft:item', e => {
  try {
    var st = e.entity.getItem(), id = String($HReg.ITEMS.getKey(st.getItem())), to = RZL_LOGS[id]
    if (!to) return
    e.entity.setItem(new $HItemStack($HReg.ITEMS.getValue(new $HRL(to)), st.getCount()))
  } catch (err) { }
})
