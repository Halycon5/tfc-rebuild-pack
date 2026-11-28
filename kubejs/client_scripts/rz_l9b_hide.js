// Layer 9b: furnace-type backpack upgrades (no furnaces in TFC)
;(typeof JEIEvents_hideItems_moved == 'function' ? JEIEvents_hideItems_moved : () => {})(e => {
  e.hide('sophisticatedbackpacks:auto_blasting_upgrade')
  e.hide('sophisticatedbackpacks:auto_smelting_upgrade')
  e.hide('sophisticatedbackpacks:auto_smoking_upgrade')
  e.hide('sophisticatedbackpacks:blasting_upgrade')
  e.hide('sophisticatedbackpacks:smelting_upgrade')
  e.hide('sophisticatedbackpacks:smoking_upgrade')
})
