// priority: -1000
// (Reizor loads KubeJS scripts in directory order, not by name: this must run after every other recipe script)
// One way to move power per tier (power thread, 2026-12-16; design doc https://claude.ai/artifact/PH7Mc5ZkPduEhNq84bYMDQ).
// Milk: "power too. i want a 4-way system." Every other mod's power line goes once ours covers it:
// - nothing makes a hidden item any more
// - every recipe that took one is rewritten as JSON to our stand-in (id rzpack:nogrid/<mod>/<path>)
// - melting / crushing a hidden item just goes (no stray metal from an item nobody can make)
// Tier 1 (rzgrid 0.1, the wiring spool): IE wire coils, Create Crafts & Additions spools/wires/connectors, Create New Age
// wires/connector. IE's own connectors, relays and transformers stay: the spool lays wire on them.
// Kept on purpose: More Immersive Wires (data wires, not power), IE redstone wire + structural ropes, Pantographs and Wires
// (train overhead lines), Crafts & Additions barbed wire (a fence) and redstone relay.
// Hidden in JEI by client_scripts/rz_grid_hide.js. Source: parked/grid-src/kubejs.
const RZ_GRID_SWAP = {
  // IE wire coils -> the wire itself (the spool carries it now)
  'immersiveengineering:wirecoil_copper': 'tfc_items:copper_wire',
  'immersiveengineering:wirecoil_electrum': 'tfc_items:electrum_wire',
  'immersiveengineering:wirecoil_steel': 'tfc_items:steel_wire',
  'immersiveengineering:wirecoil_copper_ins': 'rzartisan:insulated_wire',
  'immersiveengineering:wirecoil_electrum_ins': 'rzartisan:insulated_wire',
  // Create Crafts & Additions
  'createaddition:copper_spool': 'tfc_items:copper_wire',
  'createaddition:gold_spool': 'tfc_items:gold_wire',
  'createaddition:electrum_spool': 'tfc_items:electrum_wire',
  'createaddition:iron_spool': 'tfc_items:wrought_iron_wire',
  'createaddition:festive_spool': 'tfc_items:copper_wire',
  'createaddition:copper_wire': 'tfc_items:copper_wire',
  'createaddition:gold_wire': 'tfc_items:gold_wire',
  'createaddition:electrum_wire': 'tfc_items:electrum_wire',
  'createaddition:iron_wire': 'tfc_items:wrought_iron_wire',
  'createaddition:connector': 'immersiveengineering:connector_lv',
  'createaddition:small_light_connector': 'immersiveengineering:connector_lv',
  'createaddition:large_connector': 'immersiveengineering:connector_mv',
  // Create: New Age
  'create_new_age:copper_wire': 'tfc_items:copper_wire',
  'create_new_age:overcharged_iron_wire': 'tfc_items:wrought_iron_wire',
  'create_new_age:overcharged_golden_wire': 'tfc_items:gold_wire',
  'create_new_age:overcharged_diamond_wire': 'tfc_items:silver_wire',
  'create_new_age:electrical_connector': 'immersiveengineering:connector_lv',
}
// Tier 2 (rzgrid 0.2, ground cables): every other mod's energy cable, by its carrying rate. Only when rzgrid has cables.
const RZ_GRID_CABLES = {
  'industrialrenewal:energy_cable_lv': 'rzgrid:cloth_cable',
  'industrialrenewal:energy_cable_mv': 'rzgrid:rubber_cable',
  'industrialrenewal:energy_cable_hv': 'rzgrid:ceramic_cable',
  'powah:energy_cable_starter': 'rzgrid:cloth_cable',
  'powah:energy_cable_basic': 'rzgrid:cloth_cable',
  'powah:energy_cable_hardened': 'rzgrid:rubber_cable',
  'powah:energy_cable_blazing': 'rzgrid:ceramic_cable',
  'powah:energy_cable_niotic': 'rzgrid:ceramic_cable',
  'powah:energy_cable_spirited': 'rzgrid:ceramic_cable',
  'powah:energy_cable_nitro': 'rzgrid:ceramic_cable',
  'mekanism:basic_universal_cable': 'rzgrid:rubber_cable',
  'mekanism:advanced_universal_cable': 'rzgrid:ceramic_cable',
  'mekanism:elite_universal_cable': 'rzgrid:ceramic_cable',
  'mekanism:ultimate_universal_cable': 'rzgrid:ceramic_cable',
}
if (Item.exists('rzgrid:cloth_cable')) Object.keys(RZ_GRID_CABLES).forEach(k => { RZ_GRID_SWAP[k] = RZ_GRID_CABLES[k] })
// hidden with no stand-in (placed wire blocks)
const RZ_GRID_GONE = ['create_new_age:copper_wire_block', 'create_new_age:overcharged_iron_wire_block',
  'create_new_age:overcharged_golden_wire_block', 'create_new_age:overcharged_diamond_wire_block']
// a recipe of these types that eats a hidden item is dropped, not rewritten (melting it back would mint metal)
const RZ_GRID_DROP_TYPES = ['tfc:heating', 'tconstruct:melting', 'create:crushing', 'create:milling', 'immersiveengineering:crusher',
  'mekanism:crushing', 'minecraft:smelting', 'minecraft:blasting', 'tfc:welding', 'embers:melting', 'immersiveengineering:recycling']
global.rzGridHidden = Object.keys(RZ_GRID_SWAP).concat(RZ_GRID_GONE)

ServerEvents.recipes(e => {
  if (!Item.exists('rzgrid:wire_spool')) { console.warn('[rz_grid] rzgrid is not installed: other power lines left alone'); return }
  const hidden = Object.keys(RZ_GRID_SWAP).concat(RZ_GRID_GONE).filter(id => Item.exists(id))
  let made = 0, rewritten = 0, dropped = 0, left = []
  const quoted = hidden.map(id => '"' + id + '"')
  const outKeys = ['result', 'results', 'output', 'outputs']
  const found = {}
  // forEachRecipe sees only the mods' own recipes, not ones other scripts added this load (never walk e.addedRecipes:
  // doing so emptied the final recipe book, 2026-12-16)
  e.forEachRecipe({}, r => {
    let txt = String(r.json)
    if (!quoted.some(q => txt.indexOf(q) >= 0)) return
    let id = String(r.getId()), o
    try { o = JSON.parse(txt) } catch (x) { return }
    let outs = outKeys.map(k => o[k] === undefined ? '' : JSON.stringify(o[k])).join(' ')
    if (quoted.some(q => outs.indexOf(q) >= 0)) { e.remove({ id: id }); made++; return }   // makes a hidden item
    found[id] = txt
  })
  Object.keys(found).forEach(id => {
    let txt = found[id], out = txt
    let o0 = JSON.parse(txt)
    if (RZ_GRID_DROP_TYPES.indexOf(String(o0.type)) >= 0) { e.remove({ id: id }); dropped++; return }
    Object.keys(RZ_GRID_SWAP).forEach(p => { out = out.split('"' + p + '"').join('"' + RZ_GRID_SWAP[p] + '"') })
    if (RZ_GRID_GONE.some(p => out.indexOf('"' + p + '"') >= 0)) { e.remove({ id: id }); dropped++; return }
    if (out === txt) { left.push(id); return }
    if (global.rzCanon) Object.keys(global.rzCanon).forEach(d => { if (Item.exists(global.rzCanon[d])) out = out.split('"' + d + '"').join('"' + global.rzCanon[d] + '"') })
    let o = JSON.parse(out)
    if (o.result && o.result.id && !o.result.item && String(o.type).indexOf('tacz:') != 0) { o.result.item = o.result.id; delete o.result.id }
    e.remove({ id: id })
    e.custom(o).id('rzpack:nogrid/' + id.replace(':', '/'))
    rewritten++
  })
  console.info(`[rz_grid] hid ${hidden.length} wires/spools/connectors: removed ${made} recipes making them, rewrote ${rewritten} recipes to the stand-ins, dropped ${dropped}` +
    (left.length ? `; left as they were: ${left.join(', ')}` : ''))
})

// the hidden items leave every tag, so a tag ingredient (forge:wires/copper ...) never shows or takes one
ServerEvents.tags('item', e => {
  global.rzGridHidden.forEach(id => { if (Item.exists(id)) e.removeAllTagsFrom(id) })
})
