// RZ dev dump: only where kubejs/dump/enable.json exists (the test server). Off in the client pack and the playtest server.
let rzDumpOn = false
try { rzDumpOn = JsonIO.read('kubejs/dump/enable.json') != null } catch (e) {}
// RZ dev dump (temporary): writes kubejs/dump/*.json so the layer can be analysed offline. Remove once Layer 2 is final.
ServerEvents.recipes(event => {
  if (!rzDumpOn) return
  let out = {}
  let n = 0
  event.forEachRecipe({}, r => {
    n++
    try { out[String(r.getId())] = JSON.parse(String(r.json.toString())) } catch (e) { out[String(r.getId())] = { rz_err: String(e) } }
  })
  JsonIO.write('kubejs/dump/recipes_event.json', out)
  console.info('[rzdump] recipes in event: ' + n)
})

ServerEvents.loaded(event => {
  if (!rzDumpOn) return
  const $Registries = Java.loadClass('net.minecraft.core.registries.Registries')
  const $ItemStack = Java.loadClass('net.minecraft.world.item.ItemStack')
  const $BuiltIn = Java.loadClass('net.minecraft.core.registries.BuiltInRegistries')
  let server = event.server
  // final recipe list (after every mixin/filter)
  let fin = {}
  let inErr = 0
  try {
    server.getRecipeManager().getRecipes().forEach(r => {
      let o = {}
      try { o.type = String(r.getType()) } catch (e) { o.type = '?' }   // some mods (mekanism pigment_extracting) hand back odd objects
      try { o.out = String($BuiltIn.ITEM.getKey(r.getResultItem(server.registryAccess()).getItem())) + ' x' + r.getResultItem(server.registryAccess()).getCount() } catch (e) {}
      try {
        let ins = [], lst = r.getIngredients()
        for (let a = 0; a < lst.size(); a++) {
          let ids = []
          lst.get(a).getItemIds().forEach(x => { if (ids.length < 6) ids.push(String(x)) })
          ins.push(ids)
        }
        o.in = ins
      } catch (e) { if (inErr++ < 3) { let rid = '?'; try { rid = String(r.getId()) } catch (x) {} console.error('[rzdump] ingredients of ' + rid + ': ' + e) } }
      try { fin[String(r.getId())] = o } catch (e) {}
    })
  } catch (e) { console.error('[rzdump] final recipes: ' + e) }
  JsonIO.write('kubejs/dump/recipes_final.json', fin)
  // item tags
  let tags = {}
  try {
    let reg = server.registryAccess().registryOrThrow($Registries.ITEM)
    reg.getTags().forEach(p => {
      let ids = []
      p.getSecond().forEach(h => { try { ids.push(String(h.unwrapKey().get().location())) } catch (e) {} })
      tags[String(p.getFirst().location())] = ids
    })
  } catch (e) { console.error('[rzdump] tags: ' + e) }
  JsonIO.write('kubejs/dump/item_tags.json', tags)
  // items: vanilla food props + TFC food data + size/weight
  let items = {}
  let FoodCap = null
  try { FoodCap = Java.loadClass('net.dries007.tfc.common.capabilities.food.FoodCapability') } catch (e) { console.error('[rzdump] no FoodCapability ' + e) }
  $BuiltIn.ITEM.keySet().forEach(key => {
    let id = String(key)
    let o = {}
    try {
      let item = $BuiltIn.ITEM.get(key)
      let st = new $ItemStack(item)
      o.name = String(st.getHoverName().getString())
      let fp = item.getFoodProperties()
      if (fp) o.vanilla = [fp.getNutrition(), fp.getSaturationModifier()]
      if (FoodCap) {
        let f = FoodCap.get(st)
        if (f) { let d = f.getData(); o.tfc = String(d) }
      }
    } catch (e) { o.err = String(e) }
    items[id] = o
  })
  JsonIO.write('kubejs/dump/items.json', items)
  console.info('[rzdump] wrote recipes_final, item_tags, items')
})
