// Clay-like grout + caminite (parked/claymake-src/gen_claymake.py)
// Ember bore: TFC igneous rock under the blades replaces bedrock (embers:world_bottom).
ServerEvents.tags('block', e => {
  e.add('rzpack:ember_seam', ["tfc:rock/raw/granite", "tfc:rock/raw/diorite", "tfc:rock/raw/gabbro", "tfc:rock/raw/rhyolite", "tfc:rock/raw/basalt", "tfc:rock/raw/andesite", "tfc:rock/raw/dacite", "tfc:rock/hardened/granite", "tfc:rock/hardened/diorite", "tfc:rock/hardened/gabbro", "tfc:rock/hardened/rhyolite", "tfc:rock/hardened/basalt", "tfc:rock/hardened/andesite", "tfc:rock/hardened/dacite"])
})
// Knapping inputs. TFC only opens knapping (right-click in the air) for items in tfc:any_knapping,
// and the knapping types read their input from these tags.
ServerEvents.tags('item', e => {
  e.add('rzpack:grout_knapping', 'rzpack:seared_mortar')
  e.add('rzpack:caminite_knapping', 'embers:caminite_blend')
  e.add('tfc:any_knapping', ['rzpack:seared_mortar', 'embers:caminite_blend'])
})
