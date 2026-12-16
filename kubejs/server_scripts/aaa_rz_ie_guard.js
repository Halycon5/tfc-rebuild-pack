// priority: 1000
// 2026-12-15: Immersive (IE-family) recipes whose output is a tag resolve that tag lazily, on first use. On Reizor (Linux)
// TFC asked for those outputs while tags were not ready and the server stopped ("Empty array?" in
// IEApi.getPreferredStackbyMod, then "Failed to load datapacks"). This script pins every such output to a concrete item
// while the tags are known (recipe load), so nothing is resolved later; a recipe whose output tag has no items is dropped.
// global.rzPinOut is also used by zz_rz_audit.js for the recipes it re-adds. Runs first and edits recipes in place, before any other script's output filter makes KubeJS build every recipe.
const RZ_OUT_KEYS = ['result', 'results', 'output', 'outputs', 'secondaries', 'byproducts', 'slag']
const RZ_PREF = ['minecraft', 'immersiveengineering']
function rzPick(t) {
  let ids = []
  try { Ingredient.of('#' + t).getItemIds().forEach(i => ids.push(String(i))) } catch (x) { return null }
  if (ids.length == 0) return null
  for (let ns of RZ_PREF) for (let i of ids) if (i.split(':')[0] == ns) return i
  return ids[0]
}
// returns false if some output tag is empty (drop the recipe), true otherwise; rewrites o in place
function rzPinNode(o, st) {
  if (o == null || typeof o != 'object') return
  if (Array.isArray(o)) { for (let k = 0; k < o.length; k++) { let r = rzPinOne(o[k], st); if (r !== undefined) o[k] = r; else rzPinNode(o[k], st) } return }
  Object.keys(o).forEach(k => { let r = rzPinOne(o[k], st); if (r !== undefined) o[k] = r; else rzPinNode(o[k], st) })
}
function rzPinOne(v, st) {
  if (v == null || typeof v != 'object' || Array.isArray(v)) return undefined
  let t = null, n = v.count
  if (typeof v.tag == 'string' && v.item === undefined) t = v.tag
  else if (v.base_ingredient && typeof v.base_ingredient.tag == 'string') t = v.base_ingredient.tag
  if (!t) return undefined
  let it = rzPick(t)
  if (!it) { st.empty = t; return v }
  st.pinned++
  let o = { item: it }; if (n !== undefined && n != 1) o.count = n
  return o
}
global.rzPinOut = j => {   // -> {changed, empty}
  let st = { pinned: 0, empty: null }
  if (!j || typeof j.type != 'string' || !j.type.startsWith('immersive')) return st
  RZ_OUT_KEYS.forEach(k => {
    if (j[k] === undefined) return
    let r = rzPinOne(j[k], st); if (r !== undefined) j[k] = r; else rzPinNode(j[k], st)
  })
  return st
}
const RZ_JsonParser = Java.loadClass('com.google.gson.JsonParser')
ServerEvents.recipes(e => {
  let seen = 0, pinned = 0, drop = []
  e.forEachRecipe({}, r => {
    let j
    try { j = JSON.parse(r.json.toString()) } catch (x) { return }
    if (typeof j.type != 'string' || !j.type.startsWith('immersive')) return
    seen++
    let st = global.rzPinOut(j)
    if (st.empty) { drop.push([String(r.getId()), st.empty]); return }
    if (!st.pinned) return
    RZ_OUT_KEYS.forEach(k => { if (j[k] !== undefined) r.json.add(k, RZ_JsonParser.parseString(JSON.stringify(j[k]))) })
    if (r.json.has('conditions')) r.json.remove('conditions')
    try { r.changed = true } catch (x) {}
    pinned++
  })
  drop.forEach(x => { e.remove({ id: x[0] }); console.warn('[rz_ie_guard] dropped ' + x[0] + ': output tag ' + x[1] + ' has no items') })
  console.info('[rz_ie_guard] Immersive recipes ' + seen + ', tag outputs pinned in ' + pinned + ', dropped ' + drop.length)
})
