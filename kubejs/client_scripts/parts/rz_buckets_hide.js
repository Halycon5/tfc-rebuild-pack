// Vanilla buckets out (parts thread, 2026-12-14): see server_scripts/zz_rz_buckets.js. TFC's wooden/metal buckets replace them.
// After changing: node parked/jeifast-src/gen.js (folds this into #rzpack:jei_hidden; the Unused tab lists them).
;(typeof JEIEvents_hideItems_moved == 'function' ? JEIEvents_hideItems_moved : () => {})(e => {
  e.hide('minecraft:bucket')
  e.hide('minecraft:water_bucket')
  e.hide('minecraft:lava_bucket')
  e.hide('minecraft:milk_bucket')
  e.hide('minecraft:powder_snow_bucket')
  e.hide('minecraft:cod_bucket')
  e.hide('minecraft:salmon_bucket')
  e.hide('minecraft:pufferfish_bucket')
  e.hide('minecraft:tropical_fish_bucket')
  e.hide('minecraft:axolotl_bucket')
  e.hide('minecraft:tadpole_bucket')
})
