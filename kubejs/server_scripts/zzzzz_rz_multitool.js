// rzmulti (Milk 2026-12-16: "just making four tools and making all things use them. And replace the hammer with any of the TFC
// hammers"): rzmulti's Wrench, Screwdriver and Wire Cutters, and any TFC hammer, stand in for every mod's version of that tool.
//  - every recipe that took an old tool takes the new one (Create wrench, IE hammer, Framed hammer -> #tfc:hammers, ...)
//  - grid recipes that now take a TFC hammer become TFC damage-inputs recipes, so the hammer is worn, not eaten
//  - the old tools can't be crafted any more, and leave JEI (#rzpack:jei_hidden, added here so only packs with this script hide them)
//  - our tools join the tags mods check for wrenches / screwdrivers / wire cutters; TFC hammers join the hammer tags
// Each changed recipe is re-added as rzpack:multitool/<ns>/<path>.
// Source: parked/multitool-src/kubejs/zzzzz_rz_multitool.js
const RZMULTI_OLD = {
  'create:wrench': 'wrench', 'supplementaries:wrench': 'wrench', 'ae2:certus_quartz_wrench': 'wrench', 'ae2:nether_quartz_wrench': 'wrench',
  'powah:wrench': 'wrench', 'prettypipes:wrench': 'wrench', 'framedblocks:framed_wrench': 'wrench', 'pneumaticcraft:pneumatic_wrench': 'wrench',
  'tfmg:electricians_wrench': 'wrench', 'mekanism:configurator': 'wrench', 'nuclearcraft:multitool': 'wrench',
  'immersiveengineering:hammer': 'hammer', 'embers:tinker_hammer': 'hammer', 'framedblocks:framed_hammer': 'hammer', 'mcw_tfc_aio:roofing_hammer': 'hammer',
  'immersiveengineering:screwdriver': 'screwdriver', 'tfmg:screwdriver': 'screwdriver', 'industrialrenewal:screwdriver': 'screwdriver',
  'framedblocks:framed_screwdriver': 'screwdriver',
  'immersiveengineering:wirecutter': 'cutters', 'powergrid:wire_cutter': 'cutters', 'mcw_tfc_aio:pliers': 'cutters',
}
// recipe ingredients that are tags of one tool kind
const RZMULTI_OLD_TAGS = {
  'immersiveengineering:tools/hammers': 'hammer', 'embers:tinker_hammer': 'hammer', 'forge:tools/hammers': 'hammer',
  'immersiveengineering:tools/wirecutters': 'cutters', 'powergrid:wire_cutters': 'cutters',
  'immersiveengineering:tools/screwdrivers': 'screwdriver', 'immersivetechnology:screwdrivers': 'screwdriver',
  'ae2:quartz_wrench': 'wrench',
}
// parts only the old tools were made from (TFC-IE's forged heads for IE's hammer and wire cutter)
const RZMULTI_ORPHANS = ['tfc_ie_addon:tool_head/ie_hammer', 'tfc_ie_addon:tool_head/wirecutter']
const RZMULTI_NEW = { wrench: { item: 'rzmulti:wrench' }, screwdriver: { item: 'rzmulti:screwdriver' }, cutters: { item: 'rzmulti:cutters' },
  hammer: { tag: 'tfc:hammers' } }

ServerEvents.tags('item', e => {
  if (!Platform.isLoaded('rzmulti')) return
  const ours = ['rzmulti:wrench', 'rzmulti:screwdriver', 'rzmulti:cutters']
  ;['c:tools', 'minecraft:tools', 'forge:tools', 'immersiveengineering:toolbox/tools', 'tfc:usable_on_tool_rack', 'framedblocks:disable_intangible'].forEach(t => e.add(t, ours))
  ;['forge:wrenches', 'forge:tools/wrench', 'mekanism:configurators', 'supplementaries:statue_tools'].forEach(t => e.add(t, 'rzmulti:wrench'))
  ;['immersiveengineering:tools/screwdrivers', 'immersivetechnology:screwdrivers'].forEach(t => e.add(t, 'rzmulti:screwdriver'))
  ;['immersiveengineering:tools/wirecutters', 'powergrid:wire_cutters'].forEach(t => e.add(t, 'rzmulti:cutters'))
  ;['immersiveengineering:tools/hammers', 'embers:tinker_hammer', 'forge:tools/hammers', 'immersivetechnology:formation_tools'].forEach(t => e.add(t, '#tfc:hammers'))
  e.add('rzpack:jei_hidden', Object.keys(RZMULTI_OLD).concat(RZMULTI_ORPHANS).filter(t => Item.exists(t)))
})

ServerEvents.recipes(e => {
  if (!Platform.isLoaded('rzmulti')) return
  const OLD = {}
  Object.keys(RZMULTI_OLD).forEach(t => { if (Item.exists(t)) OLD[t] = RZMULTI_OLD[t] })
  const OUT = { result: 1, results: 1, output: 1, outputs: 1 }
  // the old tools are no longer made
  const makesOld = o => Object.keys(o).some(k => OUT[k] && Object.keys(OLD).some(t => JSON.stringify(o[k]).indexOf('"' + t + '"') >= 0))
  const gone = {}
  Object.keys(OLD).concat(RZMULTI_ORPHANS.filter(t => Item.exists(t))).forEach(t => e.forEachRecipe({ output: t }, r => { gone[String(r.getId())] = true }))
  Object.keys(gone).forEach(id => e.remove({ id: id }))
  // IE's ore crushing with its hammer (a TFC pack crushes ores its own way; the pack has none left, a bare IE install does)
  e.remove({ type: 'immersiveengineering:hammer_crushing' })

  let st
  const swap = ing => {
    if (!ing || typeof ing !== 'object' || Array.isArray(ing)) return ing
    const role = (ing.item && OLD[ing.item]) || (ing.tag && RZMULTI_OLD_TAGS[ing.tag])
    if (!role) return ing
    st.n++
    if (role === 'hammer') st.hammer = true
    const out = Object.assign({}, RZMULTI_NEW[role])
    if (ing.count) out.count = ing.count
    return out
  }
  const walk = o => {
    if (!o || typeof o !== 'object') return o
    if (Array.isArray(o)) return o.map(x => { const y = swap(x); return y !== x ? y : walk(x) })
    Object.keys(o).forEach(k => {
      if (OUT[k]) return
      const y = swap(o[k])
      o[k] = y !== o[k] ? y : walk(o[k])
    })
    return o
  }
  const GRID = { 'minecraft:crafting_shaped': 'tfc:damage_inputs_shaped_crafting', 'minecraft:crafting_shapeless': 'tfc:damage_inputs_shapeless_crafting' }
  const done = {}
  let nRe = 0, nIng = 0, nWorn = 0
  const visit = r => {
    const id = String(r.getId())
    if (done[id] || gone[id] || id.indexOf('rzpack:multitool/') === 0) return
    done[id] = true
    let o
    try { o = JSON.parse(String(r.json)) } catch (x) { return }
    if (makesOld(o)) return
    st = { n: 0, hammer: false }
    walk(o)
    if (!st.n) return
    delete o.conditions
    if (o.result && o.result.id && !o.result.item) { o.result.item = o.result.id; delete o.result.id }
    if (st.hammer && GRID[o.type]) {
      // a TFC hammer in a crafting grid is worn, not eaten
      o = { type: GRID[o.type], recipe: o }; nWorn++
    } else if (st.hammer && o.type === 'immersiveengineering:blueprint') {
      // IE's workbench would eat a TFC hammer: the same inputs in a crafting grid instead
      o = { type: 'tfc:damage_inputs_shapeless_crafting', recipe: { type: 'minecraft:crafting_shapeless', ingredients: o.inputs.map(i => i.base_ingredient || i), result: o.result } }; nWorn++
    }
    e.remove({ id: id })
    e.custom(o).id('rzpack:multitool/' + id.replace(':', '/'))
    nRe++; nIng += st.n
  }
  Object.keys(OLD).forEach(t => e.forEachRecipe({ input: t }, visit))
  Object.keys(RZMULTI_OLD_TAGS).forEach(t => e.forEachRecipe({ input: '#' + t }, visit))
  console.info('rzmulti: the four tools stand in for the old ones in ' + nRe + ' recipes (' + nIng + ' ingredients, ' + nWorn +
    ' wear a TFC hammer); ' + Object.keys(gone).length + ' old tool recipes removed')
})
