// Playtest feedback (Milk 2026-11-28): redstone comes from the magic path, made from hematite powder.
// Old routes off: cryolite/cinnabar crushing/grinding (TFC quern, IE crusher, Create milling/crushing, Mekanism enriching),
// Artisanal's powder recipe, Create's cinder-flour filling, NuclearCraft crystallizer/kugelblitz. Block <-> dust stays.
ServerEvents.recipes(e => {
  ;['tfc:quern/cryolite', 'tfc_ie_addon:crusher/cryolite', 'tfc_ie_addon:crusher/cinnabar', 'woodencog:crushing/crushing_cinnabar',
    'woodencog:crushing/milling_cinnabar', 'woodencog:crushing/crushing_cryolite', 'woodencog:crushing/milling_cryolite',
    'rzpack:l6/enriching/cinnabar', 'artisanal:crafting/redstone', 'create:filling/redstone', 'nuclearcraft:crystallizer/redstone',
    'nuclearcraft:kugelblitz_chamber/dusts_redstone', 'rzpack:l2/cutting/farm_and_charm/mincer/redstone_dust_from_redstone_ore',
    'rzpack:l2/cutting/farm_and_charm/mincer/redstone_dust_from_deepslate_redstone_ore'].forEach(id => e.remove({ id: id }))
  // Thaumcraft: hematite powder in the crucible with potentia + ignis (unlocked with the crucible itself)
  e.custom({ type: 'thaumcraft:crucible', catalyst: { item: 'tfc:powder/hematite' }, aspects: { potentia: 2, ignis: 1 },
             result: { item: 'minecraft:redstone', count: 2 }, research: 'CRUCIBLE' }).id('rzpack:feedback/redstone/crucible_hematite')
  // Wizards Reborn: hematite powder + arcanum dust in the wissen crystallizer (bulk route)
  e.custom({ type: 'wizards_reborn:wissen_crystallizer', output: { item: 'minecraft:redstone', count: 6 }, wissen: 300,
             ingredients: [{ item: 'wizards_reborn:arcanum_dust' }, { item: 'tfc:powder/hematite' }, { item: 'tfc:powder/hematite' },
                           { item: 'tfc:powder/hematite' }] }).id('rzpack:feedback/redstone/crystallizer_hematite')
})

// Milk 2026-11-28: no guardians -> no ocean monuments, so sponges get a TFC source: beach seaweed knitted into a wet sponge
// (dries to a sponge on the existing drying recipe). Tinkers' modifier removal/extraction and IE bottling need sponges.
ServerEvents.recipes(e => {
  e.shapeless('minecraft:wet_sponge', ['tfc:groundcover/seaweed', 'tfc:groundcover/seaweed', 'tfc:groundcover/seaweed', 'tfc:groundcover/seaweed'])
    .id('rzpack:feedback/sponge_from_seaweed')
})
