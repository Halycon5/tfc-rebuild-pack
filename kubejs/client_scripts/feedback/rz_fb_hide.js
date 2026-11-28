// Playtest feedback (Milk 2026-11-28): no rats (Testosterone's rat never spawns; its fur and egg hidden)
;(typeof JEIEvents_hideItems_moved == 'function' ? JEIEvents_hideItems_moved : () => {})(e => { ['testosterone:stupid_rat_spawn_egg', 'testosterone:rat_fur'].forEach(i => e.hide(i)) })
