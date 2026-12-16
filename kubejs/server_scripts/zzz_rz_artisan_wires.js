// Wiring + scribing parts (parts thread, 2026-12-14; source parked/parts-src/wires). Needs rzartisan 0.9.0.
// Milk: "There are so many cables and wires that use different resources and methods of creation, so many different crafting
// methods that should have their own parts, such as scribing especially."
// 1. One wire per metal: TFC Items' anvil wire (rod -> wire) is the wire; Immersive Engineering's, Immersive Geology's and TFMG's
//    copies of the same metal are hidden, every recipe that made them (Create cutting/rolling, IE press, IG foundry) now makes
//    the TFC Items wire, and every recipe that named them takes it. Metals TFC Items lacks keep Immersive Geology's wire.
// 2. One empty spool (rzartisan:spool) instead of Create Addition's, TFMG's and Pantographs' reels.
// 3. One insulated wire (rzartisan:insulated_wire) instead of Powergrid's.
// 4. Cables are made from the cable part, wire coils are wire wound on a spool (pass 2, list RZ_CABLE_USES / RZ_SPOOL_USES).
// 5. Scribing (pass 3): one quill (ours; Artisanal's quill and Pantographs' pencil go), ink instead of black dye / ink sacs
//    in the scribing table, Thaumcraft scribing tools, labels, crafting patterns and knowledge scrolls.
// 7. Electronics (pass 4): one electron tube (Create's), one magnet (TFMG's), one transistor (PneumaticCraft's), one capacitor
//    (TFMG's). The copies are hidden; IE's blueprint, Powergrid's magnetizer, TFMG's assembly line and PNC's pressure chamber
//    keep making them, but now make the one part, so each machine is another way to the same component.
// 8. Gears and metal rods (pass 5, RZ_METAL_DUPES): TFC Items' gear and rod are the gear and rod of each metal; Immersive
//    Geology's gears and IE / Immersive Posts' metal sticks are hidden the same way as the wires (iron -> wrought iron).
// 9. Sheets (pass 6): Gems Realm's compat sheets (gemsrealm:c/<mod>/<metal>_sheet) fold into the pack's sheet of that metal
//    (TFC's, then TFC IE Addon / Metallum / NuclearCraft's). Gems Realm-only metals (Tinkers alloys, thaumium...) keep theirs.
// 10. Circuit boards (pass 6): each mod keeps its own board and chain, but the basic boards of IE, TFMG, PneumaticCraft and
//    NuclearCraft are one tier, so any of them is accepted (#rzpack:circuit_boards) wherever one is asked for (not in recipes
//    that make a board). Powergrid's integrated circuit stays its own (a later tier).
// 6. Books are bound at the scribe's bench: paper + a book binding; a writable book takes a quill and ink.
// Hidden list: client_scripts/parts/rz_wires_hide.js. Trade for scribing recipes: RZ_SCRIBE_TRADE (tailor until rzartisan has scribe).
const RZ_SCRIBE_TRADE = 'scribe'   // rzartisan 0.9.1+ (scribing tables)
const RZ_WIRE_DUPES = {
  'immersiveengineering:wire_copper': 'tfc_items:copper_wire',
  'immersiveengineering:wire_electrum': 'tfc_items:electrum_wire',
  'immersiveengineering:wire_aluminum': 'tfc_items:aluminum_wire',
  'immersiveengineering:wire_lead': 'tfc_items:lead_wire',
  'immersiveengineering:wire_steel': 'tfc_items:steel_wire',
  'immersivegeology:wire_bronze': 'tfc_items:bronze_wire',
  'immersivegeology:wire_gold': 'tfc_items:gold_wire',
  'immersivegeology:wire_iron': 'tfc_items:wrought_iron_wire',
  'immersivegeology:wire_stainless_steel': 'tfc_items:stainless_steel_wire',
  'immersivegeology:wire_tin': 'tfc_items:tin_wire',
  'immersivegeology:wire_zinc': 'tfc_items:zinc_wire',
  'tfmg:constantan_wire': 'tfc_items:constantan_wire',
}
const RZ_METAL_DUPES = {
  'immersivegeology:gear_aluminum': 'tfc_items:aluminum_gear',
  'immersivegeology:gear_bronze': 'tfc_items:bronze_gear',
  'immersivegeology:gear_chromium': 'tfc_items:chromium_gear',
  'immersivegeology:gear_copper': 'tfc_items:copper_gear',
  'immersivegeology:gear_gold': 'tfc_items:gold_gear',
  'immersivegeology:gear_lead': 'tfc_items:lead_gear',
  'immersivegeology:gear_nickel': 'tfc_items:nickel_gear',
  'immersivegeology:gear_silver': 'tfc_items:silver_gear',
  'immersivegeology:gear_stainless_steel': 'tfc_items:stainless_steel_gear',
  'immersivegeology:gear_steel': 'tfc_items:steel_gear',
  'immersivegeology:gear_tin': 'tfc_items:tin_gear',
  'immersivegeology:gear_zinc': 'tfc_items:zinc_gear',
  'immersivegeology:gear_iron': 'tfc_items:wrought_iron_gear',
  'immersiveposts:stick_lead': 'tfc_items:lead_rod',
  'immersiveposts:stick_constantan': 'tfc_items:constantan_rod',
  'immersiveposts:stick_electrum': 'tfc_items:electrum_rod',
  'immersiveposts:stick_uranium': 'tfc_items:uranium_rod',
  'immersiveengineering:stick_aluminum': 'tfc_items:aluminum_rod',
  'gemsrealm:c/embers/dawnstone_sheet': 'embers:dawnstone_plate',
  'gemsrealm:c/embers/lead_sheet': 'tfc_ie_addon:metal/sheet/lead',
  'gemsrealm:c/embers/silver_sheet': 'tfc:metal/sheet/silver',
  'gemsrealm:c/nuclearcraft/aluminum_sheet': 'tfc_ie_addon:metal/sheet/aluminum',
  'gemsrealm:c/nuclearcraft/bronze_sheet': 'tfc:metal/sheet/bronze',
  'gemsrealm:c/nuclearcraft/cobalt_sheet': 'tfc_metallum_modern:metal/sheet/cobalt',
  'gemsrealm:c/nuclearcraft/electrum_sheet': 'tfc_ie_addon:metal/sheet/electrum',
  'gemsrealm:c/nuclearcraft/lead_sheet': 'tfc_ie_addon:metal/sheet/lead',
  'gemsrealm:c/nuclearcraft/magnesium_sheet': 'immersivegeology:plate_magnesium',
  'gemsrealm:c/nuclearcraft/platinum_sheet': 'tfc_metallum_modern:metal/sheet/platinum',
  'gemsrealm:c/nuclearcraft/silver_sheet': 'tfc:metal/sheet/silver',
  'gemsrealm:c/nuclearcraft/steel_sheet': 'tfc:metal/sheet/steel',
  'gemsrealm:c/nuclearcraft/thorium_sheet': 'immersivegeology:plate_thorium',
  'gemsrealm:c/nuclearcraft/tin_sheet': 'tfc:metal/sheet/tin',
  'gemsrealm:c/nuclearcraft/uranium_sheet': 'tfc_ie_addon:metal/sheet/uranium',
  'gemsrealm:c/nuclearcraft/zinc_sheet': 'tfc:metal/sheet/zinc',
  'gemsrealm:c/nuclearcraft/zirconium_sheet': 'immersivegeology:plate_zirconium',
  'gemsrealm:c/tconstruct/cobalt_sheet': 'tfc_metallum_modern:metal/sheet/cobalt',
  'gemsrealm:c/tconstruct/rose_gold_sheet': 'tfc:metal/sheet/rose_gold',
  'gemsrealm:c/tconstruct/steel_sheet': 'tfc:metal/sheet/steel',
  'gemsrealm:c/tfc/bismuth_bronze_sheet': 'tfc:metal/sheet/bismuth_bronze',
  'gemsrealm:c/tfc/bismuth_sheet': 'tfc:metal/sheet/bismuth',
  'gemsrealm:c/tfc/black_bronze_sheet': 'tfc:metal/sheet/black_bronze',
  'gemsrealm:c/tfc/black_steel_sheet': 'tfc:metal/sheet/black_steel',
  'gemsrealm:c/tfc/blue_steel_sheet': 'tfc:metal/sheet/blue_steel',
  'gemsrealm:c/tfc/bronze_sheet': 'tfc:metal/sheet/bronze',
  'gemsrealm:c/tfc/cast_iron_sheet': 'tfc:metal/sheet/cast_iron',
  'gemsrealm:c/tfc/gold_sheet': 'tfc:metal/sheet/gold',
  'gemsrealm:c/tfc/nickel_sheet': 'tfc:metal/sheet/nickel',
  'gemsrealm:c/tfc/red_steel_sheet': 'tfc:metal/sheet/red_steel',
  'gemsrealm:c/tfc/rose_gold_sheet': 'tfc:metal/sheet/rose_gold',
  'gemsrealm:c/tfc/silver_sheet': 'tfc:metal/sheet/silver',
  'gemsrealm:c/tfc/steel_sheet': 'tfc:metal/sheet/steel',
  'gemsrealm:c/tfc/sterling_silver_sheet': 'tfc:metal/sheet/sterling_silver',
  'gemsrealm:c/tfc/tin_sheet': 'tfc:metal/sheet/tin',
  'gemsrealm:c/tfc/wrought_iron_sheet': 'tfc:metal/sheet/wrought_iron',
  'gemsrealm:c/tfc/zinc_sheet': 'tfc:metal/sheet/zinc',
  'gemsrealm:c/tfmg/constantan_sheet': 'tfc_ie_addon:metal/sheet/constantan',
  'gemsrealm:c/tfmg/steel_sheet': 'tfc:metal/sheet/steel',
  'gemsrealm:c/nuclearcraft/beryllium_sheet': 'nuclearcraft:beryllium_plate',
  'gemsrealm:c/nuclearcraft/boron_sheet': 'nuclearcraft:boron_plate',
  'gemsrealm:c/pantographsandwires/graphite_sheet': 'nuclearcraft:graphite_plate',
  'gemsrealm:c/nuclearcraft/graphite_sheet': 'nuclearcraft:graphite_plate',
  'gemsrealm:c/tfmg/lithium_sheet': 'nuclearcraft:lithium_plate',
  'gemsrealm:c/nuclearcraft/lithium_sheet': 'nuclearcraft:lithium_plate',
  'gemsrealm:c/aquaculture/neptunium_sheet': 'survivorsaquaculture:metal/sheet/neptunium',
}
const RZ_BOARDS = ['immersiveengineering:circuit_board', 'tfmg:circuit_board', 'pneumaticcraft:printed_circuit_board',
  'nuclearcraft:basic_electric_circuit']
const RZ_ELEC_DUPES = {
  'immersiveengineering:electron_tube': 'create:electron_tube',
  'powergrid:magnet': 'tfmg:magnet',
  'tfmg:transistor_item': 'pneumaticcraft:transistor',
  'pneumaticcraft:capacitor': 'tfmg:capacitor_item',
  // pass 7, materials: one sawdust (TFC Lumberjack's), one coke dust (TFC's), one coarse cloth (TFC burlap takes Farmer's
  // Delight canvas; looms and cotton that made canvas make burlap), and TFMG's screw (nothing made it) is the bolt part
  'immersiveengineering:sawdust': 'tfc_lumberjack:sawdust',
  'immersiveengineering:dust_coke': 'tfc:powder/coke',
  'farmersdelight:canvas': 'tfc:burlap_cloth',
  'tfmg:screw': 'rzartisan:bolts',
  // pass 8: one motor part (Industrial Renewal's; NuclearCraft's recipe makes it too), one wheat flour (TFC's), one cocoa bean
  // (Firmalife's), and TFC's candles are the candles (vanilla plain + 16 colours fold into tfc:candle and tfc:candle/<colour>)
  'nuclearcraft:motor': 'industrialrenewal:motor',
  'wizards_reborn:wheat_flour': 'tfc:food/wheat_flour',
  'minecraft:cocoa_beans': 'firmalife:food/cocoa_beans',
  'minecraft:candle': 'tfc:candle',
  'minecraft:white_candle': 'tfc:candle/white',
  'minecraft:orange_candle': 'tfc:candle/orange',
  'minecraft:magenta_candle': 'tfc:candle/magenta',
  'minecraft:light_blue_candle': 'tfc:candle/light_blue',
  'minecraft:yellow_candle': 'tfc:candle/yellow',
  'minecraft:lime_candle': 'tfc:candle/lime',
  'minecraft:pink_candle': 'tfc:candle/pink',
  'minecraft:gray_candle': 'tfc:candle/gray',
  'minecraft:light_gray_candle': 'tfc:candle/light_gray',
  'minecraft:cyan_candle': 'tfc:candle/cyan',
  'minecraft:purple_candle': 'tfc:candle/purple',
  'minecraft:blue_candle': 'tfc:candle/blue',
  'minecraft:brown_candle': 'tfc:candle/brown',
  'minecraft:green_candle': 'tfc:candle/green',
  'minecraft:red_candle': 'tfc:candle/red',
  'minecraft:black_candle': 'tfc:candle/black',
}
const RZ_PART_DUPES = {
  'artisanal:quill': 'rzartisan:quill',
  'pantographsandwires:pencil': 'rzartisan:quill',
  'createaddition:spool': 'rzartisan:spool',
  'tfmg:empty_spool': 'rzartisan:spool',
  'pantographsandwires:empty_wire_coil': 'rzartisan:spool',
  'powergrid:insulated_copper_wire': 'rzartisan:insulated_wire',
}
// pass 2: [output, what it took, what it takes now]. Energy cables and cable hubs/blocks: the bare copper (wire or ingot) that was
// the conductor becomes a sheathed cable. Higher-tier cables made from a lower one keep their upgrade recipe.
const RZ_CABLE_USES = [
  ['industrialrenewal:energy_cable_lv', '#forge:ingots/copper', 'rzartisan:cable'],
  ['powah:energy_cable_starter', '#forge:wires/copper', 'rzartisan:cable'],
  ['mekanism:basic_universal_cable', '#forge:ingots/steel', 'rzartisan:cable'],
  ['tfmg:cable_tube', '#forge:wires/copper', 'rzartisan:cable'],
  ['tfmg:diagonal_cable_block', '#forge:wires/copper', 'rzartisan:cable'],
  ['tfmg:copycat_cable_block', '#forge:wires/copper', 'rzartisan:cable'],
  ['tfmg:copper_cable_hub', '#forge:wires/copper', 'rzartisan:cable'],
  ['tfmg:aluminum_cable_hub', '#forge:wires/copper', 'rzartisan:cable'],
  ['tfmg:brass_cable_hub', '#forge:wires/copper', 'rzartisan:cable'],
  ['tfmg:steel_cable_hub', '#forge:wires/copper', 'rzartisan:cable'],
  ['tfmg:steel_casing_cable_hub', '#forge:wires/copper', 'rzartisan:cable'],
  ['tfmg:heavy_cable_hub', '#forge:wires/copper', 'rzartisan:cable'],
]
// wire coils: wire wound on our spool instead of on a stick
const RZ_SPOOL_USES = [
  ['immersiveengineering:wirecoil_copper', '#forge:rods/wooden'], ['immersiveengineering:wirecoil_electrum', '#forge:rods/wooden'],
  ['immersiveengineering:wirecoil_steel', '#forge:rods/wooden'], ['immersiveengineering:wirecoil_structure_steel', '#forge:rods/wooden'],
  ['immersiveengineering:wirecoil_redstone', '#forge:rods/wooden'], ['more_immersive_wires:ae_coil', '#forge:rods/wooden'],
  ['more_immersive_wires:ae_dense_coil', '#forge:rods/wooden'], ['powergrid:copper_coil', 'minecraft:stick'],
]
// pass 3: [output (or output regex), what it took, what it takes now]
const RZ_SCRIBE_USES = [
  [/^artisanal:crafting\/wood\/.*_scribing_table$/, 'minecraft:black_dye', 'rzartisan:ink'],   // by recipe id
  ['thaumcraft:scribing_tools', 'minecraft:feather', 'rzartisan:quill'],
  ['thaumcraft:scribing_tools', 'minecraft:ink_sac', 'rzartisan:ink'],
  ['thaumcraft:scribing_tools', '#forge:dyes/black', 'rzartisan:ink'],
  ['thaumcraft:scribing_tools_phial', 'minecraft:feather', 'rzartisan:quill'],
  ['thaumcraft:scribing_tools_phial', 'minecraft:ink_sac', 'rzartisan:ink'],
  ['thaumcraft:scribing_tools_phial', '#forge:dyes/black', 'rzartisan:ink'],
  ['thaumcraft:label', '#forge:dyes/black', 'rzartisan:ink'],
  ['nuclearcraft:crafting_pattern', '#forge:dusts/coal', 'rzartisan:ink'],
  ['wizards_reborn:knowledge_scroll', 'minecraft:ink_sac', 'rzartisan:ink'],
  ['wizards_reborn:knowledge_scroll', '#forge:feathers', 'rzartisan:quill'],
]
// the recipe audit (zz_rz_audit.js) re-adds recipes KubeJS filters can't see; it applies these swaps itself
global.rzCanon = Object.assign(global.rzCanon || {}, RZ_WIRE_DUPES, RZ_METAL_DUPES, RZ_PART_DUPES, RZ_ELEC_DUPES)
function rzWiresLoaded(id) { return Platform.isLoaded(id.split(':')[0]) && Item.exists(id) }

ServerEvents.tags('item', e => {
  if (!Platform.isLoaded('rzartisan') || !Platform.isLoaded('tfc_items')) return
  // the duplicates leave the wire tags, so a recipe whose result is a tag (IE metal press, Tinkers casting) makes the TFC Items wire
  Object.keys(RZ_WIRE_DUPES).forEach(d => { if (Item.exists(d) && Item.exists(RZ_WIRE_DUPES[d])) e.removeAllTagsFrom(d) })
  Object.keys(RZ_METAL_DUPES).forEach(d => { if (Item.exists(d) && Item.exists(RZ_METAL_DUPES[d])) e.removeAllTagsFrom(d) })
  e.add('forge:gears/iron', 'tfc_items:wrought_iron_gear')
  RZ_BOARDS.forEach(b => { if (Item.exists(b)) e.add('rzpack:circuit_boards', b) })
  // TFC's coke powder takes over IE's coke dust tags (fuel for TFMG's blast furnace, IE/IG recipes by tag)
  ;['forge:dusts/coal_coke', 'forge:dust/coal_coke', 'tfmg:blast_furnace_fuel'].forEach(t => e.add(t, 'tfc:powder/coke'))
  if (Item.exists('immersiveengineering:dust_coke')) e.removeAllTagsFrom('immersiveengineering:dust_coke')
  if (Item.exists('industrialrenewal:motor')) e.add('nuclearcraft:parts', 'industrialrenewal:motor')   // IE's crusher results are the tag
  // iron wire: TFC's iron is wrought iron
  e.add('forge:wires/iron', 'tfc_items:wrought_iron_wire')
  e.add('forge:wires', 'rzartisan:insulated_wire')
  e.add('forge:wires/insulated', 'rzartisan:insulated_wire')
  e.add('forge:spools', 'rzartisan:spool')
  // IE's circuit table looks for immersiveengineering:circuits/logic: the one electron tube joins it
  if (Item.exists('create:electron_tube')) e.add('immersiveengineering:circuits/logic', 'create:electron_tube')
})

ServerEvents.recipes(e => {
  if (!Platform.isLoaded('rzartisan')) return
  let nOut = 0, nIn = 0, nRe = 0, left = []
  // replaceInput can't edit types KubeJS has no schema for (rzartisan:work - most of the pack's recipes now -, IG foundry,
  // Create Addition rolling...). Every pass also edits the recipe JSON text of whatever is still unedited after replaceInput;
  // the edits pile up per recipe here and are re-added once, at the end, as rzpack:wires/<mod>/<path>
  const pending = {}
  const ingJson = s => s.startsWith('#') ? '{"tag":"' + s.slice(1) + '"}' : '{"item":"' + s + '"}'
  const rxFor = s => new RegExp(ingJson(s).replace(/[.*+?^${}()|[\]\\\/]/g, '\\$&').replace(/\\}$/, '(,"count":1)?\\}'), 'g')
  const viaJson = (filter, from, to) => {
    let n = 0
    e.forEachRecipe(Object.assign({ input: from }, filter), r => {
      const id = String(r.getId())
      const txt = pending[id] || String(r.json)
      const out = txt.replace(rxFor(from), ingJson(to))
      if (out !== txt) { pending[id] = out; n++ }
    })
    return n
  }
  const swap = (dupes, needTfci) => Object.keys(dupes).forEach(d => {
    const c = dupes[d]
    if (!rzWiresLoaded(d) || !Item.exists(c)) return
    if (needTfci && !Platform.isLoaded('tfc_items')) return
    nOut += e.countRecipes({ output: d }); nIn += e.countRecipes({ input: d })
    e.replaceOutput({ output: d }, d, c)
    e.replaceInput({ input: d }, d, c)
  })
  swap(RZ_WIRE_DUPES, true)
  swap(RZ_METAL_DUPES, true)
  swap(RZ_ELEC_DUPES, false)
  // empty reels: nothing makes the old ones any more (ours: lumber + a rod at the carpenter's bench)
  Object.keys(RZ_PART_DUPES).forEach(d => { if (rzWiresLoaded(d)) { nOut += e.countRecipes({ output: d }); e.remove({ output: d }) } })
  Object.keys(RZ_PART_DUPES).forEach(d => {
    if (!rzWiresLoaded(d)) return
    nIn += e.countRecipes({ input: d })
    e.replaceInput({ input: d }, d, RZ_PART_DUPES[d])
  })
  // pass 2: cables from the cable part, coils on spools
  let nCable = 0, nSpool = 0
  RZ_CABLE_USES.forEach(u => { if (Item.exists(u[0])) { nCable += e.countRecipes({ output: u[0], input: u[1] }); e.replaceInput({ output: u[0] }, u[1], u[2]); viaJson({ output: u[0] }, u[1], u[2]) } })
  RZ_SPOOL_USES.forEach(u => { if (Item.exists(u[0])) { nSpool += e.countRecipes({ output: u[0], input: u[1] }); e.replaceInput({ output: u[0] }, u[1], 'rzartisan:spool'); viaJson({ output: u[0] }, u[1], 'rzartisan:spool') } })
  // pass 3: scribing takes ink and our quill
  let nScribe = 0
  RZ_SCRIBE_USES.forEach(u => {
    if (typeof u[0] === 'string' && !Item.exists(u[0])) return
    const f = typeof u[0] === 'string' ? { output: u[0] } : { id: u[0] }
    nScribe += e.countRecipes(Object.assign({ input: u[1] }, f))
    e.replaceInput(f, u[1], u[2]); viaJson(f, u[1], u[2])
  })
  // the scribing tools refill takes ink too (its output is the tool itself)
  e.replaceInput({ id: 'thaumcraft:scribing_tools_refill' }, 'minecraft:ink_sac', 'rzartisan:ink')
  e.replaceInput({ id: 'thaumcraft:scribing_tools_refill' }, '#forge:dyes/black', 'rzartisan:ink')
  viaJson({ id: 'thaumcraft:scribing_tools_refill' }, 'minecraft:ink_sac', 'rzartisan:ink'); viaJson({ id: 'thaumcraft:scribing_tools_refill' }, '#forge:dyes/black', 'rzartisan:ink')
  // pass 6: any basic circuit board will do, except in a recipe that makes one
  let nBoard = 0
  RZ_BOARDS.forEach(b => {
    if (!Item.exists(b)) return
    const f = { not: { output: '#rzpack:circuit_boards' } }
    nBoard += e.countRecipes(Object.assign({ input: b }, f))
    e.replaceInput(f, b, '#rzpack:circuit_boards'); viaJson(f, b, '#rzpack:circuit_boards')
  })
  // books at the scribe's bench
  const work = (pattern, key, tool, result, count, id) => e.custom({ type: 'rzartisan:work', trade: RZ_SCRIBE_TRADE, tier: 'worktable',
    pattern: pattern, key: key, tools: [{ ingredient: { tag: tool }, damage: 1 }], result: { item: result, count: count } }).id('rzpack:scribe/' + id)
  // every other way to make a book or a writable book goes (grid recipes of any type, TFC's included)
  e.remove({ output: 'minecraft:book' })
  work(['PPP', ' B '], { P: { item: 'minecraft:paper' }, B: { item: 'rzartisan:book_binding' } }, 'tfc:sewing_needles', 'minecraft:book', 1, 'book')
  e.remove({ output: 'minecraft:writable_book' })
  work(['BQI'], { B: { item: 'minecraft:book' }, Q: { item: 'rzartisan:quill' }, I: { item: 'rzartisan:ink' } }, 'tfc:knives', 'minecraft:writable_book', 1, 'writable_book')
  // LAST: what replaceOutput/replaceInput could not edit (types KubeJS has no schema for: IG foundry, Create Addition rolling,
  // rzartisan:work...). Only recipes that still name a duplicate after every edit above are found here; their JSON is
  // rewritten and re-added as rzpack:wires/<mod>/<path> (doing this earlier hid them from the cable/spool/ink passes)
  const ALL = Object.assign({}, Platform.isLoaded('tfc_items') ? Object.assign({}, RZ_WIRE_DUPES, RZ_METAL_DUPES) : {}, RZ_PART_DUPES, RZ_ELEC_DUPES)
  Object.keys(ALL).forEach(d => {
    if (!rzWiresLoaded(d) || !Item.exists(ALL[d])) return
    const ed = r => {
      const id = String(r.getId()), txt = pending[id] || String(r.json)
      const out = txt.split('"' + d + '"').join('"' + ALL[d] + '"')
      if (out !== txt) pending[id] = out
    }
    e.forEachRecipe({ output: d }, ed); e.forEachRecipe({ input: d }, ed)
  })
  Object.keys(pending).forEach(id => {
    let txt = pending[id]
    Object.keys(ALL).forEach(d => { if (Item.exists(ALL[d])) txt = txt.split('"' + d + '"').join('"' + ALL[d] + '"') })   // every swap, whatever pass queued it
    let o = JSON.parse(txt)
    if (o.result && o.result.id && !o.result.item) { o.result.item = o.result.id; delete o.result.id }   // 1.20.5-style results
    e.remove({ id: id }); e.custom(o).id('rzpack:wires/' + id.replace(':', '/')); nRe++
  })
  Object.keys(Object.assign({}, RZ_WIRE_DUPES, RZ_METAL_DUPES, RZ_PART_DUPES, RZ_ELEC_DUPES)).forEach(d => {
    if (!rzWiresLoaded(d)) return
    let k = e.countRecipes({ output: d }) + e.countRecipes({ input: d })
    if (k > 0) left.push(d + ' x' + k)
  })
  console.info(`[rz_wires] wires/spools/insulated wire unified: ${nOut} making recipes moved, ${nIn} uses swapped (${nRe} by JSON rewrite); ${nCable} cable recipes take the cable part, ${nSpool} coils wind on a spool; ${nScribe} scribing recipes take ink/quill; ${nBoard} take any circuit board; books bound at the ${RZ_SCRIBE_TRADE}` +
    (left.length ? `; still named in recipes KubeJS could not edit: ${left.join(', ')}` : ''))
})
