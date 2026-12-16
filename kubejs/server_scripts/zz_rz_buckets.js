// Vanilla buckets out (parts thread, 2026-12-14). Milk: "Vanilla buckets shouldn't be craftable, or included in crafting recipes."
// - nothing makes a vanilla bucket (empty, water, lava, milk, powder snow)
// - an empty vanilla bucket in a recipe -> TFC's wooden bucket (rewritten like the full ones below)
// - a full vanilla bucket in a recipe -> TFC's fluid ingredient (any TFC container holding 1000 mB of that fluid; in a
//   crafting grid TFC hands the emptied container back, like its own cake recipe). The rewritten copy gets the id
//   rzpack:nobucket/<mod>/<path>; the original is removed.
// Hidden in JEI / Unused tab by client_scripts/parts/rz_buckets_hide.js. Source: parked/parts-src/buckets.
// every recipe that takes one is rewritten as JSON (replaceInput can't edit types KubeJS has no schema for, e.g. rzartisan:work)
const RZ_VB_SWAP = {
  'minecraft:bucket': { item: 'tfc:wooden_bucket' },
  'minecraft:water_bucket': { type: 'tfc:fluid_item', fluid_ingredient: { ingredient: 'minecraft:water', amount: 1000 } },
  'minecraft:lava_bucket': { type: 'tfc:fluid_item', fluid_ingredient: { ingredient: 'minecraft:lava', amount: 1000 } },
  'minecraft:milk_bucket': { type: 'tfc:fluid_item', fluid_ingredient: { ingredient: { tag: 'tfc:milks' }, amount: 1000 } },
}
// tags that hand a vanilla bucket to recipes next to other items (milk bottles/cups, snowballs, metal buckets): the bucket leaves
const RZ_VB_UNTAG = ['forge:milk', 'c:foods/milk', 'c:milk', 'bakery:milk', 'forge:foods/milk', 'forge:milk/milk', 'farm_and_charm:milk',
  'forge:water', 'forge:water/water', 'ae2:can_remove_color', 'tfc:buckets', 'forge:buckets/empty', 'c:empty_buckets']
// tags that are only the vanilla bucket: rewritten in recipes like the bucket itself
const RZ_VB_TAGSWAP = { 'c:buckets/water': 'minecraft:water_bucket', 'forge:buckets/water': 'minecraft:water_bucket', 'c:water_buckets': 'minecraft:water_bucket',
  'farm_and_charm:water_bottles': 'minecraft:water_bucket', 'forge:buckets/milk': 'minecraft:milk_bucket', 'c:milk_buckets': 'minecraft:milk_bucket',
  'forge:buckets/lava': 'minecraft:lava_bucket', 'c:lava_buckets': 'minecraft:lava_bucket' }
ServerEvents.tags('item', e => {
  // flatten each tag without the buckets (a bucket that comes in through a nested tag can't be removed on its own)
  RZ_VB_UNTAG.forEach(t => {
    let keep = []
    try { e.get(t).getObjectIds().forEach(id => { id = String(id); if (RZ_VB_ALL.indexOf(id) < 0) keep.push(id) }) } catch (x) { return }
    e.removeAll(t)
    if (keep.length) e.add(t, keep)
  })
})
const RZ_VB_ALL = ['minecraft:bucket', 'minecraft:water_bucket', 'minecraft:lava_bucket', 'minecraft:milk_bucket',
  'minecraft:powder_snow_bucket']

ServerEvents.recipes(e => {
  let made = 0, rewritten = 0, left = []
  RZ_VB_ALL.forEach(b => { made += e.countRecipes({ output: b }); e.remove({ output: b }) })
  const found = {}   // id -> json text, every recipe taking any of the swapped buckets (one rewrite per recipe)
  Object.keys(RZ_VB_SWAP).forEach(b => e.forEachRecipe({ input: b }, r => { found[String(r.getId())] = String(r.json) }))
  Object.keys(found).forEach(id => {
    let txt = found[id], out = txt
    Object.keys(RZ_VB_SWAP).forEach(b => {
      const rx = new RegExp('\\{"item":"' + b.replace(':', '\\:') + '"(,"count":1)?\\}', 'g')
      out = out.replace(rx, JSON.stringify(RZ_VB_SWAP[b]))
    })
    Object.keys(RZ_VB_TAGSWAP).forEach(t => {
      out = out.split('{"tag":"' + t + '"}').join(JSON.stringify(RZ_VB_SWAP[RZ_VB_TAGSWAP[t]]))
    })
    if (out === txt) { left.push(id); return }   // reached through a tag or an odd shape: leave it, logged below
    // global.rzCanon (dupe -> kept part, set by zzz_rz_artisan_wires.js): this re-added copy is invisible to its filters
    if (global.rzCanon) Object.keys(global.rzCanon).forEach(d => { if (Item.exists(global.rzCanon[d])) out = out.split('"' + d + '"').join('"' + global.rzCanon[d] + '"') })
    let o = JSON.parse(out)
    if (o.result && o.result.id && !o.result.item) { o.result.item = o.result.id; delete o.result.id }   // some mods write 1.20.5-style results
    e.remove({ id: id })
    e.custom(o).id('rzpack:nobucket/' + id.replace(':', '/'))
    rewritten++
  })
  console.info(`[rz_buckets] removed ${made} bucket-making recipes, rewrote ${rewritten} recipes that took a vanilla bucket (empty -> wooden bucket, full -> TFC fluid)` +
    (left.length ? `; left as they were: ${left.join(', ')}` : ''))
})
