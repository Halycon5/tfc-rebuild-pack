// Layer 12 magic (generated): Apotheosis shelves whose recipes are registered in code. Nether/End/Deep Dark inputs -> Thaumcraft shards / WR crystals
ServerEvents.recipes(e => {
  const shelf = '#forge:bookshelves'
  const R = (id, out, pattern, key) => { e.remove({ id: id }); e.shaped(out, pattern, key).id(id) }
  R('apotheosis:hellshelf', 'apotheosis:hellshelf', ['BBB', 'SXS', 'BBB'], { B: 'tfc:fire_bricks', S: 'thaumcraft:shard_fire', X: shelf })
  R('apotheosis:seashelf', 'apotheosis:seashelf', ['BBB', 'SXS', 'BBB'], { B: '#tfc:rock/smooth', S: 'thaumcraft:shard_water', X: shelf })
  R('apotheosis:glowing_hellshelf', 'apotheosis:glowing_hellshelf', [' G ', 'GXG', ' G '], { G: 'minecraft:glowstone_dust', X: 'apotheosis:infused_hellshelf' })
  R('apotheosis:blazing_hellshelf', 'apotheosis:blazing_hellshelf', ['FFF', 'SXS', 'FFF'], { F: 'wizards_reborn:fire_crystal', S: 'thaumcraft:shard_fire', X: 'apotheosis:infused_hellshelf' })
  R('apotheosis:crystal_seashelf', 'apotheosis:crystal_seashelf', [' C ', 'CXC', ' C '], { C: 'wizards_reborn:water_crystal', X: 'apotheosis:infused_seashelf' })
  R('apotheosis:heart_seashelf', 'apotheosis:heart_seashelf', ['SCS', 'CXC', 'SCS'], { S: 'thaumcraft:shard_water', C: 'wizards_reborn:water_crystal', X: 'apotheosis:infused_seashelf' })
  R('apotheosis:pearl_endshelf', 'apotheosis:pearl_endshelf', ['PVP', 'VXV', 'PVP'], { P: 'minecraft:ender_pearl', V: 'wizards_reborn:void_crystal', X: 'apotheosis:endshelf' })
  R('apotheosis:draconic_endshelf', 'apotheosis:draconic_endshelf', ['VLV', 'VXV', 'VVV'], { V: 'wizards_reborn:void_crystal', L: 'wizards_reborn:arcanum_lens', X: 'apotheosis:endshelf' })
  R('apotheosis:beeshelf', 'apotheosis:beeshelf', ['HHH', 'BXB', 'HHH'], { H: 'firmalife:beeswax', B: 'firmalife:raw_honey', X: shelf })
  R('apotheosis:scrap_tome', 'apotheosis:scrap_tome', ['SBS', 'BBB', 'SBS'], { B: 'minecraft:book', S: '#forge:sheets/wrought_iron' })
  // tomes: Placebo code recipes use a blaze rod; a JSON/KubeJS recipe with the same id makes Placebo skip its own
  const T = (n, pattern) => R('apotheosis:' + n, 'apotheosis:' + n, pattern, { B: 'minecraft:book', S: 'thaumcraft:shard_fire' })
  T('helmet_tome', ['BBB', 'BSB']); T('chestplate_tome', ['BSB', 'BBB', 'BBB']); T('leggings_tome', ['BSB', 'B B', 'B B'])
  T('boots_tome', ['BSB', 'B B']); T('weapon_tome', ['B', 'B', 'S']); T('pickaxe_tome', ['BBB', ' S ', ' S '])
  T('fishing_tome', ['  S', ' SB', 'S B']); T('bow_tome', [' BS', 'B S', ' BS']); T('other_tome', ['BBB', 'BSB', 'BBB'])
  R('apotheosis:melonshelf', 'apotheosis:melonshelf', ['MMM', 'MXM', 'MMM'], { M: 'tfc:food/melon_slice', X: shelf })
})

