// Create Deco pass: the zinc sheet (TFC's stands in) and the netherite pieces (netherite is hidden pack-wide)
;(typeof JEIEvents_hideItems_moved == 'function' ? JEIEvents_hideItems_moved : () => {})(e => {
  e.hide('createdeco:zinc_sheet')
  e.hide('createdeco:netherite_sheet')
  e.hide('createdeco:netherite_nugget')
  e.hide('createdeco:netherite_coin')
  e.hide('createdeco:netherite_coinstack')
})
