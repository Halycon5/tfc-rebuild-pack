// Vanilla hostiles out, Sculk Horde + Spore in (Milk 2026-11-29). Staged from parked/hostiles-src (README there).
// - Every vanilla hostile spawn is cancelled (natural, spawner, egg, command). Big Globe's cave spawn lists are emptied in data
//   too, so the monster cap goes to Spore's infected instead of being burned on cancelled attempts.
// - A dungeon spawner that tries to spawn one is rewritten once to an infected counterpart, so dungeons stay dangerous.
// - Sculk Horde has no damage/health config: its mobs are scaled here when they first join (health x0.6, damage x0.5).
//   Spore is scaled by its own config (Global Damage/Health Modifier).
// - Drops nothing else gives (rotten flesh, spider eye, ender pearl, mob heads) move onto the infected.

const RZH_VANILLA = ['minecraft:zombie', 'minecraft:zombie_villager', 'minecraft:husk', 'minecraft:drowned', 'minecraft:skeleton',
  'minecraft:stray', 'minecraft:wither_skeleton', 'minecraft:creeper', 'minecraft:spider', 'minecraft:cave_spider',
  'minecraft:enderman', 'minecraft:witch', 'minecraft:slime', 'minecraft:phantom', 'minecraft:silverfish', 'minecraft:endermite',
  'minecraft:giant', 'thaumcraft:brainy_zombie']
const RZH_SPAWNER_SWAP = {
  'minecraft:zombie': 'spore:inf_human', 'minecraft:zombie_villager': 'spore:inf_villager', 'minecraft:husk': 'spore:inf_husk',
  'minecraft:drowned': 'spore:inf_drowned', 'minecraft:witch': 'spore:inf_witch', 'minecraft:skeleton': 'spore:inf_pillager',
  'minecraft:stray': 'spore:inf_pillager', 'thaumcraft:brainy_zombie': 'spore:inf_human'
}
const RZH_SPAWNER_DEFAULT = 'spore:inf_human'
const RZH_SCULK_HEALTH = 0.6
const RZH_SCULK_DAMAGE = 0.5
const RZH_ATTR = Java.loadClass('net.minecraft.world.entity.ai.attributes.Attributes')

function rzhFixSpawner(level, pos, type) {
  // the cancelled mob came from a spawner within 4 blocks (vanilla spawn range) -> rewrite that spawner, once
  for (let dx = -4; dx <= 4; dx++) for (let dy = -2; dy <= 2; dy++) for (let dz = -4; dz <= 4; dz++) {
    let b = level.getBlock(pos.x + dx, pos.y + dy, pos.z + dz)
    if (String(b.id) != 'minecraft:spawner') continue
    let nbt = b.entityData
    if (!nbt) continue
    let cur = String(nbt.getCompound('SpawnData').getCompound('entity').getString('id'))
    if (RZH_VANILLA.indexOf(cur) < 0) continue
    let to = RZH_SPAWNER_SWAP[cur] || RZH_SPAWNER_DEFAULT
    b.mergeEntityData({ SpawnData: { entity: { id: to } }, SpawnPotentials: [{ weight: 1, data: { entity: { id: to } } }] })
    console.info(`[rz_hostiles] spawner at ${b.x} ${b.y} ${b.z}: ${cur} -> ${to}`)
  }
}

EntityEvents.spawned(e => {
  let ent = e.entity
  let type = String(ent.type)
  if (RZH_VANILLA.indexOf(type) >= 0) {
    e.cancel()
    try { rzhFixSpawner(e.level, ent.blockPosition(), type) } catch (err) { console.warn('[rz_hostiles] spawner swap failed: ' + err) }
    return
  }
  if (type.startsWith('sculkhorde:') && ent.isLiving() && !ent.persistentData.getBoolean('rz_scaled')) {
    ent.persistentData.putBoolean('rz_scaled', true)
    try {
      let hp = ent.getAttribute(RZH_ATTR.MAX_HEALTH)
      if (hp) { hp.setBaseValue(hp.getBaseValue() * RZH_SCULK_HEALTH); ent.setHealth(ent.getMaxHealth()) }
      let dmg = ent.getAttribute(RZH_ATTR.ATTACK_DAMAGE)
      if (dmg) dmg.setBaseValue(dmg.getBaseValue() * RZH_SCULK_DAMAGE)
    } catch (err) { console.warn('[rz_hostiles] sculk scaling failed for ' + type + ': ' + err) }
  }
})

// [entity id or prefix*, item, chance, min, max]
const RZH_DROPS = [
  ['spore:inf_*', 'minecraft:rotten_flesh', 0.6, 1, 2],
  ['sculkhorde:sculk_zombie', 'minecraft:rotten_flesh', 0.5, 1, 2],
  ['spore:inf_human', 'minecraft:zombie_head', 0.02, 1, 1],
  ['spore:inf_pillager', 'minecraft:skeleton_skull', 0.03, 1, 1],
  ['sculkhorde:sculk_skeleton', 'minecraft:skeleton_skull', 0.05, 1, 1],
  ['sculkhorde:sculk_creeper', 'minecraft:creeper_head', 0.05, 1, 1],
  ['sculkhorde:sculk_creeper', 'minecraft:gunpowder', 0.5, 1, 2],
  ['spore:spitter', 'minecraft:spider_eye', 0.35, 1, 1],
  ['spore:scamper', 'minecraft:spider_eye', 0.25, 1, 1],
  ['spore:leaper', 'minecraft:spider_eye', 0.25, 1, 1],
  ['sculkhorde:sculk_mite', 'minecraft:spider_eye', 0.1, 1, 1],
  ['sculkhorde:sculk_spitter', 'minecraft:spider_eye', 0.3, 1, 1],
  ['sculkhorde:sculk_enderman', 'minecraft:ender_pearl', 1.0, 1, 2],
  ['spore:stalker', 'minecraft:ender_pearl', 0.25, 1, 1],
  ['spore:howler', 'minecraft:ender_pearl', 0.2, 1, 1],
  ['spore:specter', 'minecraft:ender_pearl', 0.5, 1, 1],
  ['spore:inf_evoker', 'minecraft:ender_pearl', 0.3, 1, 1],
  ['spore:inf_witch', 'minecraft:ender_pearl', 0.1, 1, 1]
]
function rzhMatch(rule, type) { return rule.endsWith('*') ? type.startsWith(rule.substring(0, rule.length - 1)) : rule == type }

EntityEvents.death(e => {
  let type = String(e.entity.type)
  if (!type.startsWith('spore:') && !type.startsWith('sculkhorde:')) return
  let src = e.source && e.source.player
  if (!src) return                                   // player kills only, like vanilla's rare drops
  RZH_DROPS.forEach(r => {
    if (!rzhMatch(r[0], type) || Math.random() >= r[2]) return
    let n = r[3] + Math.floor(Math.random() * (r[4] - r[3] + 1))
    e.entity.block.popItem(Item.of(r[1], n))
  })
})

ServerEvents.loaded(e => { e.server.runCommandSilent('gamerule doInsomnia false') })   // no phantoms
