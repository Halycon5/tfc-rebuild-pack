// Makeover guns (parked/makeover-guns-src/gen_makeover_guns.py) - generated, do not hand-edit
// Removes the L12b techaddons:prma/* recipes that data/makeover_guns/recipes/prma replaces; tag for polymer gun furniture.
ServerEvents.recipes(e => {
  [
    'techaddons:prma/cutting/cartridge_primer',
    'techaddons:prma/cutting/cutting/ammo_components/long/brass_sheet_to_long_brass_casing',
    'techaddons:prma/cutting/cutting/ammo_components/long/copper_sheet_to_long_copper_casing',
    'techaddons:prma/cutting/cutting/ammo_components/long/iron_sheet_to_long_iron_casing',
    'techaddons:prma/cutting/cutting/ammo_components/medium/brass_sheet_to_medium_brass_casing',
    'techaddons:prma/cutting/cutting/ammo_components/medium/copper_sheet_to_medium_copper_casing',
    'techaddons:prma/cutting/cutting/ammo_components/medium/iron_sheet_to_medium_iron_casing',
    'techaddons:prma/cutting/cutting/ammo_components/small/brass_sheet_to_small_brass_casing',
    'techaddons:prma/cutting/cutting/ammo_components/small/copper_sheet_to_small_copper_casing',
    'techaddons:prma/cutting/cutting/ammo_components/small/iron_sheet_to_small_iron_casing',
    'techaddons:prma/cutting/shotgun_bearing',
    'techaddons:prma/cutting/shotgun_shell_base',
    'techaddons:prma/cutting/simple/ammo/308_head',
    'techaddons:prma/cutting/simple/ammo/30_06_head',
    'techaddons:prma/cutting/simple/ammo/338_head',
    'techaddons:prma/cutting/simple/ammo/357mag_head',
    'techaddons:prma/cutting/simple/ammo/45acp_head',
    'techaddons:prma/cutting/simple/ammo/46x30_head',
    'techaddons:prma/cutting/simple/ammo/50ae_head',
    'techaddons:prma/cutting/simple/ammo/50bmg_head',
    'techaddons:prma/cutting/simple/ammo/556x45_head',
    'techaddons:prma/cutting/simple/ammo/57x28_head',
    'techaddons:prma/cutting/simple/ammo/58x42_head',
    'techaddons:prma/cutting/simple/ammo/68x51fury_head',
    'techaddons:prma/cutting/simple/ammo/762x25_head',
    'techaddons:prma/cutting/simple/ammo/762x39_head',
    'techaddons:prma/cutting/simple/ammo/762x54_head',
    'techaddons:prma/cutting/simple/ammo/9mm_head',
    'techaddons:prma/mixing/high_power_ammunition_gunpowder_mixing',
    'techaddons:prma/mixing/long_ammunition_gunpowder_mixing',
    'techaddons:prma/mixing/medium_ammunition_gunpowder_mixing',
  ].forEach(id => e.remove({ id: id }))
})

ServerEvents.tags('item', e => {
  e.add('makeover_guns:polymer', ["pneumaticcraft:plastic", "immersiveengineering:plate_duroplast", "afc:rubber_bar"])
})
