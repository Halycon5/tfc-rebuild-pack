// Maids layer: shrine / altar / power-point / Touhou items and debug tools out of JEI (their recipes are removed server-side).
;(typeof JEIEvents_hideItems_moved == 'function' ? JEIEvents_hideItems_moved : () => {})(event => {
  event.hide(/^touhou_little_maid:(hakurei_gohei|sanae_gohei|power_point|broom|camera|photo|chisel|garage_kit|statue|altar|shrine|maid_beacon|scarecrow|computer|keyboard|chair_show|model_switcher|red_fox_scroll|white_fox_scroll|wireless_io|extinguisher|substitute_jizo|furnace_backpack|ender_chest_backpack|entity_id_copy|favorability_tool_add|favorability_tool_full|favorability_tool_reduce|owner_conversion_tool|monster_list|advancement_icon|entity_placeholder|fairy_spawn_egg|maid_spawn_egg|gomoku_board_state|cchess_board_state|wchess_board_state|tacz_gun_icon|life_point|point_item|smart_slab_init|smart_slab_has_maid)$/)
  event.hide(/^tfcmaid:farm_debug_wand$/)
})
