// nethersub v3 hides
;(typeof JEIEvents_hideItems_moved == 'function' ? JEIEvents_hideItems_moved : () => {})(e => {
  e.hide("create_new_age:overcharged_iron")
  e.hide("create_new_age:overcharged_gold")
  e.hide("create_new_age:overcharged_diamond")
  e.hide("create_new_age:overcharged_iron_sheet")
  e.hide("create_new_age:overcharged_golden_sheet")
  e.hide("mekanism:dirty_netherite_scrap")
  e.hide("tconstruct:molten_debris_bucket")
  e.hide("tconstruct:molten_netherite_bucket")
})
JEIEvents.hideFluids(e => {
  e.hide("tconstruct:molten_debris")
  e.hide("tconstruct:molten_netherite")
})
