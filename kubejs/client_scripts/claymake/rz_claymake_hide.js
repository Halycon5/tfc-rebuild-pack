// Seared mortar replaces Tinkers grout (parked/claymake-src/gen_claymake.py)
;(typeof JEIEvents_hideItems_moved == 'function' ? JEIEvents_hideItems_moved : () => {})(e => {
  ['tconstruct:grout'].forEach(i => e.hide(i))
})
