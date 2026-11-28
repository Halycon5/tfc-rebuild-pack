// playtest_create (staged in parked/playtest_create-src, 2026-11-28): Milk's playtest feedback, Create share.
// Belts/hoses on hemp/jute cloth, no stonecutter for industrial iron or Pantographs & Wires, clay-knapped gutters.
ServerEvents.recipes(e => {
  const CHISEL = '#tfc:chisels'
  const chiselCut = (input, result, count, id) => e.custom({
    type: 'tfc:damage_inputs_shapeless_crafting',
    recipe: { type: 'minecraft:crafting_shapeless', ingredients: [Ingredient.of(input).toJson(), { tag: 'tfc:chisels' }], result: { item: result, count: count } }
  }).id('playtest_create:' + id)

  // ---- 1. Belts and hoses: hemp/jute cloth instead of dried kelp ----
  e.replaceInput({ id: 'techaddons:createmoreconveyor/curved_conveyor' }, 'minecraft:dried_kelp', '#forge:fabric_hemp')   // curved conveyor: burlap/hemp fabric
  e.replaceInput({ id: 'tfmg:crafting/kinetics/concrete_hose' }, 'minecraft:dried_kelp_block', '#forge:fabric_hemp')   // concrete hose: canvas hose
  e.shaped('create:belt_connector', ['DDD', 'DDD'], { D: '#forge:fabric_hemp' }).id('playtest_create:belt_connector_burlap')   // belt: burlap as well as leather

  // ---- 2. Industrial iron: no stonecutter ----
  ;[
    'create:industrial_iron_block_from_ingots_iron_stonecutting',
    'createdeco:industrial_iron_facade_from_stonecutting', 'createdeco:industrial_iron_mesh_fence_from_stonecutting',
    'createdeco:industrial_iron_catwalk_from_stonecutting', 'createdeco:industrial_iron_catwalk_stairs_from_stonecutting',
    'createdeco:industrial_iron_catwalk_railing_from_stonecutting', 'createdeco:industrial_iron_ladder_from_stonecutting',
    'createdeco:industrial_iron_bars_from_stonecutting', 'createdeco:industrial_iron_bars_overlay_from_stonecutting',
    'createdeco:industrial_iron_support_wedge_from_stonecutting', 'createdeco:industrial_iron_hull_from_stonecutting',
    'railways:conductor_vent_from_industrial_iron_block_stonecutting'
  ].forEach(id => e.remove({ id: id }))
  // the ones that had no other recipe
  e.shaped('8x createdeco:industrial_iron_facade', ['pp', 'pp'], { p: '#createdeco:internal/plates/industrial_iron_plates' }).id('playtest_create:industrial_iron_facade')
  e.shaped('6x createdeco:industrial_iron_ladder', ['b b', 'bbb', 'b b'], { b: 'createdeco:industrial_iron_bars' }).id('playtest_create:industrial_iron_ladder')
  e.shaped('8x railways:conductor_vent', ['bbb', 'bIb', 'bbb'], { b: 'createdeco:industrial_iron_bars', I: 'create:industrial_iron_block' }).id('playtest_create:conductor_vent')

  // ---- 3. Pantographs & Wires: chisel cuts instead of the stonecutter ----
  e.remove({ id: 'pantographsandwires:cutting/iron_strip' })
  chiselCut('#forge:sheets/wrought_iron', 'pantographsandwires:iron_strip', 2, 'iron_strip')
  ;['', '_exposed', '_weathered', '_oxidized'].forEach(s => ['', 'waxed_'].forEach(w => {
    e.remove({ id: `pantographsandwires:cutting/${w}concrete_post${s}` })
    chiselCut(`pantographsandwires:${w}concrete_pillar${s}`, `pantographsandwires:${w}concrete_post${s}`, 2, `${w}concrete_post${s}`)
    e.remove({ id: `pantographsandwires:cutting/${w}power_line_bracket${s}` })
    chiselCut(`pantographsandwires:${w}h_beam_mast${s}`, `pantographsandwires:${w}power_line_bracket${s}`, 2, `${w}power_line_bracket${s}`)
  }))
  e.remove({ id: 'pantographsandwires:cutting/power_line_bracket_galvanized' })
  chiselCut('pantographsandwires:h_beam_mast_galvanized', 'pantographsandwires:power_line_bracket_galvanized', 2, 'power_line_bracket_galvanized')
  // graphite decor (gemsrealm compat): chisel graphite ingots; table cloth was cut from copper by mistake
  const GR = 'gemsrealm:c/pantographsandwires/'
  ;[['graphite_ladder', 'graphite_ladder_from_ingots'], ['graphite_tiles', 'graphite_tiles_from_ingots'], ['graphite_scaffolding', 'graphite_scaffolding_from_ingots'],
    ['graphite_shingles', 'graphite_shingles_from_ingots'], ['graphite_table_cloth', 'graphite__table_cloth_from_ingots']].forEach(([item, rid]) => {
    e.remove({ id: GR + 'stonecutting/' + rid })
    chiselCut('#forge:ingots/graphite', GR + item, 2, 'graphite/' + item)
  })

  // ---- 4. Clay things: TFC clay knapping, not crafting-table clay balls ----
  e.remove({ id: 'mcw_tfc_aio:roofs/gutter' })
  e.custom({ type: 'tfc:knapping', knapping_type: 'tfc:clay', pattern: ['XXXXX', 'XXXXX', 'X   X', 'XXXXX', 'XXXXX'],
    result: { item: 'mcw_tfc_aio:rain_gutter', count: 4 } }).id('playtest_create:clay_knapping/rain_gutter')
  e.remove({ id: 'techaddons:molten_metals/unfired_ceramic_ingot_mold' })
  e.custom({ type: 'tfc:knapping', knapping_type: 'tfc:clay', pattern: ['XXXXX', 'X   X', 'X   X', 'XXXXX', 'XXXXX'],
    result: { item: 'molten_metals:unfired_ceramic_ingot_mold' } }).id('playtest_create:clay_knapping/molten_metals_ingot_mold')
})
