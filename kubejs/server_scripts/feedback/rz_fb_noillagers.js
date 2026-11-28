// Milk 2026-11-28: no illagers, no vanilla villagers, no wandering traders - they don't fit the pack.
// Structures are switched off in feedback1 data; this catches every other source (structure pieces that place them, spawners,
// eggs from other mods, zombie-villager cures, raids, patrols, trader spawns).
const RZ_NO_SPAWN = ['minecraft:pillager', 'minecraft:vindicator', 'minecraft:evoker', 'minecraft:illusioner', 'minecraft:ravager',
  'minecraft:vex', 'minecraft:villager', 'minecraft:wandering_trader', 'minecraft:trader_llama',
  'minecraft:guardian', 'minecraft:elder_guardian']   // + guardians (Milk 2026-11-28)
EntityEvents.spawned(e => { if (RZ_NO_SPAWN.indexOf(String(e.entity.type)) >= 0) e.cancel() })
ServerEvents.loaded(e => {
  ;['gamerule disableRaids true', 'gamerule doPatrolSpawning false', 'gamerule doTraderSpawning false'].forEach(c => e.server.runCommandSilent(c))
})
