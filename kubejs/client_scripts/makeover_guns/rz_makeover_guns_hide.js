// Makeover guns: PM bullet heads that nothing makes or uses
;(typeof JEIEvents_hideItems_moved == 'function' ? JEIEvents_hideItems_moved : () => {})(e => {
  e.hide('prma:small_iron_head')
  e.hide('prma:long_iron_head')
  e.hide('prma:small_brass_head')
  e.hide('prma:medium_brass_head')
  e.hide('prma:long_brass_head')
})
