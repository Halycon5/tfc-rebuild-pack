// priority: -1000
// (Reizor loads KubeJS scripts in directory order, not by name: this must run after every other recipe script)
// One fluid pipe family (pipes thread, 2026-12-16). Milk: "yes 100%, it should have all the functionality they have,
// so all of those should be hidden." Every other mod's fluid pipe / encased pipe / inline valve goes; rzpipes replaces it.
// - nothing makes a hidden pipe any more
// - every recipe that took one is rewritten as JSON to the rzpipes pipe of the same rough tier (id rzpack:nopipe/<mod>/<path>)
// - melting / heating a hidden pipe just goes (no stray metal from an item nobody can make)
// Kept on purpose: IR high pressure pipe (dam penstock, IR's own pressure protocol), Wizards Reborn steam pipes (magic
// steam is not a Forge fluid), NuclearCraft universal pipe (items + energy too), Mekanism gas tubes, PNC tubes, essentia
// tubes, Create valve handles / pumps / hose pulley, multiblock valves (Mek dynamic/boiler, Embers caminite valve).
// Named zzzzz_ so it runs after the rzartisan / virtual-station scripts. Hidden in JEI by client_scripts/rz_pipes_hide.js.
// Source: parked/pipes-src/kubejs.
const RZ_PIPE_SWAP = {
  // plain copper-tier fluid pipes
  'create:fluid_pipe': 'rzpipes:copper_pipe',
  'create:smart_fluid_pipe': 'rzpipes:copper_pipe',
  'create:encased_fluid_pipe': 'rzpipes:copper_pipe',
  'create:andesite_encased_fluid_pipe': 'rzpipes:copper_pipe',
  'create:brass_encased_fluid_pipe': 'rzpipes:copper_pipe',
  'create:railway_encased_fluid_pipe': 'rzpipes:copper_pipe',
  'copycats:copycat_fluid_pipe': 'rzpipes:copper_pipe',
  'ppfluids:fluid_pipe': 'rzpipes:copper_pipe',
  'embers:fluid_pipe': 'rzpipes:copper_pipe',
  'embers:fluid_extractor': 'rzpipes:copper_pipe',
  'immersiveengineering:fluid_pipe': 'rzpipes:copper_pipe',
  'industrialrenewal:fluid_pipe': 'rzpipes:copper_pipe',
  'mekanism:basic_mechanical_pipe': 'rzpipes:copper_pipe',
  'tfmg:aluminum_pipe': 'rzpipes:copper_pipe',
  'tfmg:aluminum_smart_fluid_pipe': 'rzpipes:copper_pipe',
  'tfmg:brass_pipe': 'rzpipes:copper_pipe',
  'tfmg:brass_smart_fluid_pipe': 'rzpipes:copper_pipe',
  'tfmg:plastic_pipe': 'rzpipes:copper_pipe',
  'tfmg:plastic_smart_fluid_pipe': 'rzpipes:copper_pipe',
  'wizards_reborn:fluid_pipe': 'rzpipes:copper_pipe',
  'wizards_reborn:fluid_extractor': 'rzpipes:copper_pipe',
  'wizards_reborn:arcane_wood_fluid_casing': 'rzpipes:copper_pipe',
  'wizards_reborn:innocent_wood_fluid_casing': 'rzpipes:copper_pipe',
  'wizards_reborn:cork_bamboo_fluid_casing': 'rzpipes:copper_pipe',
  'wizards_reborn:wisestone_fluid_casing': 'rzpipes:copper_pipe',
  'firmalife:copper_pipe': 'rzpipes:copper_pipe',
  'firmalife:oxidized_copper_pipe': 'rzpipes:copper_pipe',
  // iron tier
  'mekanism:advanced_mechanical_pipe': 'rzpipes:iron_pipe',
  'tfmg:cast_iron_pipe': 'rzpipes:iron_pipe',
  'tfmg:cast_iron_smart_fluid_pipe': 'rzpipes:iron_pipe',
  // steel tier
  'mekanism:elite_mechanical_pipe': 'rzpipes:steel_pipe',
  'tfmg:steel_pipe': 'rzpipes:steel_pipe',
  'tfmg:steel_smart_fluid_pipe': 'rzpipes:steel_pipe',
  'tfc:steel_pipe': 'rzpipes:steel_pipe',
  // top tier
  'mekanism:ultimate_mechanical_pipe': 'rzpipes:composite_pipe',
  // inline valves
  'create:fluid_valve': 'rzpipes:gate_valve',
  'tfmg:steel_fluid_valve': 'rzpipes:gate_valve',
  'tfmg:cast_iron_fluid_valve': 'rzpipes:gate_valve',
  'tfmg:aluminum_fluid_valve': 'rzpipes:gate_valve',
  'tfmg:brass_fluid_valve': 'rzpipes:gate_valve',
  'tfmg:plastic_fluid_valve': 'rzpipes:gate_valve',
  'industrialrenewal:valve_pipe_large': 'rzpipes:gate_valve',
  'engineersdecor:straight_pipe_valve': 'rzpipes:gate_valve',
  'engineersdecor:straight_pipe_valve_redstone': 'rzpipes:gate_valve',
  'engineersdecor:straight_pipe_valve_redstone_analog': 'rzpipes:gate_valve',
  'immersivetechnology:valve_fluid': 'rzpipes:gate_valve',
}
// also hidden, no stand-in: Create's mixed-casing encased pipes (made in-world from a Create pipe), and the machines
// that only ever worked through a hidden pipe: TFC's steel pump (walks tfc:steel_pipe), Firmalife's pumping station and
// greenhouse ports (walk Firmalife pipe; sprinklers now drink from any fluid handler next to them, see
// stage/defaultconfigs/firmalife-server.toml usePipesForSprinklers = false, so an rzpipes line under a floor sprinkler or
// over a ceiling sprinkler feeds it)
const RZ_PIPE_GONE = ['tfc:steel_pump', 'firmalife:pumping_station',
  'firmalife:copper_greenhouse_port', 'firmalife:exposed_copper_greenhouse_port', 'firmalife:weathered_copper_greenhouse_port',
  'firmalife:oxidized_copper_greenhouse_port', 'firmalife:iron_greenhouse_port', 'firmalife:rusted_iron_greenhouse_port',
  'firmalife:treated_wood_greenhouse_port', 'firmalife:weathered_treated_wood_greenhouse_port', 'firmalife:stainless_steel_greenhouse_port']
const RZ_PIPE_MIXED = ['brass_mixed', 'andesite_mixed', 'iron_mixed', 'copper_mixed', 'iron', 'iron_dark_oak', 'iron_spruce', 'iron_acacia',
  'copper_dark_oak', 'copper_spruce', 'copper_cherry', 'andesite_dark_oak', 'andesite_acacia', 'andesite_cherry', 'brass_spruce',
  'brass_acacia', 'brass_cherry', 'railway_andesite', 'railway_copper', 'railway_iron'].map(m => 'create_mixed_casing:' + m + '_encased_fluid_pipe')
// a recipe of these types that eats a hidden pipe is dropped, not rewritten (melting it back would mint metal)
const RZ_PIPE_DROP_TYPES = ['tfc:heating', 'tconstruct:melting', 'create:crushing', 'create:milling', 'immersiveengineering:crusher',
  'mekanism:crushing', 'minecraft:smelting', 'minecraft:blasting', 'tfc:welding', 'embers:melting']

ServerEvents.recipes(e => {
  if (!Item.exists('rzpipes:copper_pipe')) { console.warn('[rz_pipes] rzpipes is not installed: other pipes left alone'); return }
  const hidden = Object.keys(RZ_PIPE_SWAP).concat(RZ_PIPE_GONE, RZ_PIPE_MIXED).filter(id => Item.exists(id))
  let made = 0, rewritten = 0, dropped = 0, left = []
  // one pass over every recipe's JSON: KubeJS's input/output filters miss station recipes (rzartisan) and other custom types
  const quoted = hidden.map(id => '"' + id + '"')
  const outKeys = ['result', 'results', 'output', 'outputs']
  const found = {}   // id -> json text: every recipe still taking any hidden pipe (one rewrite per recipe)
  e.forEachRecipe({}, r => {
    let txt = String(r.json)
    if (!quoted.some(q => txt.indexOf(q) >= 0)) return
    let id = String(r.getId()), o
    try { o = JSON.parse(txt) } catch (x) { return }
    let outs = outKeys.map(k => o[k] === undefined ? '' : JSON.stringify(o[k])).join(' ')
    if (quoted.some(q => outs.indexOf(q) >= 0)) { e.remove({ id: id }); made++; return }   // makes a hidden pipe
    found[id] = txt
  })
  Object.keys(found).forEach(id => {
    let txt = found[id], out = txt
    let o0 = JSON.parse(txt)
    if (RZ_PIPE_DROP_TYPES.indexOf(String(o0.type)) >= 0) { e.remove({ id: id }); dropped++; return }
    Object.keys(RZ_PIPE_SWAP).forEach(p => { out = out.split('"' + p + '"').join('"' + RZ_PIPE_SWAP[p] + '"') })
    if (RZ_PIPE_GONE.concat(RZ_PIPE_MIXED).some(p => out.indexOf('"' + p + '"') >= 0)) { e.remove({ id: id }); dropped++; return }
    if (out === txt) { left.push(id); return }   // reached through a tag: leave it, logged below
    if (global.rzCanon) Object.keys(global.rzCanon).forEach(d => { if (Item.exists(global.rzCanon[d])) out = out.split('"' + d + '"').join('"' + global.rzCanon[d] + '"') })
    let o = JSON.parse(out)
    if (o.result && o.result.id && !o.result.item) { o.result.item = o.result.id; delete o.result.id }
    e.remove({ id: id })
    e.custom(o).id('rzpack:nopipe/' + id.replace(':', '/'))
    rewritten++
  })
  console.info(`[rz_pipes] hid ${hidden.length} pipes/valves: removed ${made} recipes making them, rewrote ${rewritten} recipes to rzpipes, dropped ${dropped}` +
    (left.length ? `; left as they were: ${left.join(', ')}` : ''))
})
