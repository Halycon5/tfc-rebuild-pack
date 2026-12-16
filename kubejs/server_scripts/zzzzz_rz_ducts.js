// priority: -1000
// One item transport family (ducts thread, 2026-12-16). Milk: "For item transport i want three different ones, nice and
// simple. Ducts, Insulated ducts and Aqueduct conveyors. And there should be compact and nice ways to manage the logistics."
// Every other mod's item pipe / transporter / item conveyor / chute / sorter goes; rzducts replaces it:
// - nothing makes a hidden one any more
// - every recipe that took one is rewritten as JSON to rzducts (pipes and conveyors -> rzducts:duct, sorters, extractors,
//   modules -> rzducts:duct_port), id rzpack:noduct/<mod>/<path>
// - melting / crushing a hidden one just goes
// Kept on purpose: Create belts, funnels, tunnels, arms, depots, chain conveyors and packagers (Create's own machines, they
// process items, not just carry them), NuclearCraft universal pipe (items + energy + fluid), AE2 and Functional Storage
// (storage networks, not transport), Embers' ember funnel (ember power).
// Hidden in JEI by client_scripts/rz_ducts_hide.js. Source: parked/ducts-src/kubejs.
const RZ_DUCT_SWAP = {
  'mekanism:basic_logistical_transporter': 'rzducts:duct',
  'mekanism:advanced_logistical_transporter': 'rzducts:duct',
  'mekanism:elite_logistical_transporter': 'rzducts:duct',
  'mekanism:ultimate_logistical_transporter': 'rzducts:duct',
  'mekanism:restrictive_transporter': 'rzducts:duct',
  'mekanism:diversion_transporter': 'rzducts:duct',
  'mekanism:logistical_sorter': 'rzducts:duct_port',
  'prettypipes:pipe': 'rzducts:duct',
  'prettypipes:pressurizer': 'rzducts:duct_port',
  'embers:item_pipe': 'rzducts:duct',
  'embers:item_extractor': 'rzducts:duct_port',
  'embers:item_transfer': 'rzducts:duct_port',
  'embers:item_dropper': 'rzducts:duct_port',
  'embers:item_vacuum': 'rzducts:duct_port',
  'immersiveengineering:conveyor_basic': 'rzducts:duct',
  'immersiveengineering:conveyor_redstone': 'rzducts:duct',
  'immersiveengineering:conveyor_dropper': 'rzducts:duct',
  'immersiveengineering:conveyor_vertical': 'rzducts:duct',
  'immersiveengineering:conveyor_splitter': 'rzducts:duct_port',
  'immersiveengineering:conveyor_extract': 'rzducts:duct_port',
  'immersiveengineering:sorter': 'rzducts:duct_port',
  'immersiveengineering:chute_copper': 'rzducts:duct',
  'immersiveengineering:chute_iron': 'rzducts:duct',
  'immersiveengineering:chute_steel': 'rzducts:duct',
  'immersiveengineering:chute_aluminum': 'rzducts:duct',
  'industrialrenewal:conveyor_bulk_basic': 'rzducts:duct',
  'industrialrenewal:conveyor_bulk_fast': 'rzducts:duct',
  'industrialrenewal:conveyor_bulk_express': 'rzducts:duct',
  'create:chute': 'rzducts:duct',
  'create:smart_chute': 'rzducts:duct_port',
}
// Pretty Pipes' modules, modifiers, terminals and wrench: the Duct Port does their job; nothing stands in for them
const RZ_DUCT_GONE = ['blank_module', 'crafting_terminal', 'item_terminal', 'pipe_frame', 'wrench', 'damage_filter_modifier',
  'filter_increase_modifier', 'mod_filter_modifier', 'nbt_filter_modifier', 'tag_filter_modifier', 'random_sorting_modifier',
  'round_robin_sorting_modifier', 'redstone_module', 'stack_size_module']
  .map(i => 'prettypipes:' + i)
;['low', 'medium', 'high'].forEach(t => ['crafting', 'extraction', 'filter', 'high_priority', 'low_priority', 'retrieval', 'speed']
  .forEach(m => RZ_DUCT_GONE.push('prettypipes:' + t + '_' + m + '_module')))   // (Rhino has no flatMap)
const RZ_DUCT_DROP_TYPES = ['tfc:heating', 'tconstruct:melting', 'create:crushing', 'create:milling', 'immersiveengineering:crusher',
  'mekanism:crushing', 'minecraft:smelting', 'minecraft:blasting', 'tfc:welding', 'embers:melting', 'immersiveengineering:arc_furnace',
  'create:sandpaper_polishing']

ServerEvents.recipes(e => {
  if (!Item.exists('rzducts:duct')) { console.warn('[rz_ducts] rzducts is not installed: other item transport left alone'); return }
  const hidden = Object.keys(RZ_DUCT_SWAP).concat(RZ_DUCT_GONE).filter(id => Item.exists(id))
  const quoted = hidden.map(h => '"' + h + '"')
  let made = 0, rewritten = 0, dropped = 0, left = []
  // one pass over every recipe's JSON, whatever its type (rzartisan's station recipes included): KubeJS's output/input
  // filters miss recipe types it has no schema for
  const found = {}
  e.forEachRecipe({}, r => {
    let txt = String(r.json)
    if (quoted.some(q => txt.indexOf(q) >= 0)) found[String(r.getId())] = txt
  })
  Object.keys(found).forEach(id => {
    let txt = found[id], o0 = JSON.parse(txt)
    let res = JSON.stringify([o0.result, o0.results, o0.output, o0.outputs, o0.recipe ? o0.recipe.result : null])
    if (quoted.some(q => res.indexOf(q) >= 0)) { e.remove({ id: id }); made++; return }   // makes a hidden item
    if (RZ_DUCT_DROP_TYPES.indexOf(String(o0.type)) >= 0) { e.remove({ id: id }); dropped++; return }
    let out = txt
    Object.keys(RZ_DUCT_SWAP).forEach(p => { out = out.split('"' + p + '"').join('"' + RZ_DUCT_SWAP[p] + '"') })
    if (RZ_DUCT_GONE.some(p => out.indexOf('"' + p + '"') >= 0)) { e.remove({ id: id }); dropped++; return }
    if (out === txt) { left.push(id); return }
    if (global.rzCanon) Object.keys(global.rzCanon).forEach(d => { if (Item.exists(global.rzCanon[d])) out = out.split('"' + d + '"').join('"' + global.rzCanon[d] + '"') })
    let o = JSON.parse(out)
    if (o.result && o.result.id && !o.result.item) { o.result.item = o.result.id; delete o.result.id }
    e.remove({ id: id })
    e.custom(o).id('rzpack:noduct/' + id.replace(':', '/'))
    rewritten++
  })
  console.info(`[rz_ducts] hid ${hidden.length} item transport items: removed ${made} recipes making them, rewrote ${rewritten} recipes to rzducts, dropped ${dropped}` +
    (left.length ? `; left as they were: ${left.join(', ')}` : ''))
})
