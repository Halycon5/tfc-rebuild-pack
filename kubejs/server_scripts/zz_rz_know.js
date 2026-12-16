// priority: 50
// Reizor loads scripts in directory order on Linux: keep the colony's own load order bridge > hearth > know > mine > orders > planner > shrinecamps
// RZ Know-how (colony owner thread, 2026-12-11). Milk: "Start from early progression and work your way up. Mining isn't
// possible if they never even know how to make a pickaxe."
//
//     Kohaku, make a pickaxe          Kohaku, make a stone axe          Kohaku, make a vessel
//
// A kitsune who is asked for a thing works back from it to what she lacks, the way a player does:
//   a pickaxe -> a pickaxe head and a stick -> the head is cast: a fired mold and molten copper -> the mold is clay, knapped
//   and fired in a pit kiln -> clay is dug with a shovel -> a shovel is a knapped head on a stick -> loose rocks, twigs ...
// She does not carry a list of these chains. She reads the game's own recipes (crafting, knapping, heating, casting) and the
// few things no recipe tells (what lies on the ground and which tool takes it, how a pit kiln is built and lit, how a vessel
// is filled and poured). Each time she finishes one small job she looks again at what she holds and what the world shows,
// and picks the next thing that is missing. What she has not seen yet she goes looking for, and remembers what she passes.
//
// Reads zz_rz_hearth.js (actions, plans, colony board). zz_rz_orders.js drives the "make" order with it.

var RZO_VERBS = (typeof RZO_VERBS != 'undefined' && RZO_VERBS) || {}
var RZO_PATTERNS = (typeof RZO_PATTERNS != 'undefined' && RZO_PATTERNS) || []
var RZO_HELP = (typeof RZO_HELP != 'undefined' && RZO_HELP) || []

var RZK = { GRID: 48, RINGS: 9, KILN_TEMP: 1400, SEEN_MAX: 24, LOOK_AGAIN: 12000, INF: 1e9, KEEP_WAY: false }
var RZK_GRASS = '^tfc:plant/(orchard_grass|bluegrass|fountain_grass|switchgrass|timothy_grass|raddia_grass|ryegrass|bromegrass|tall_fescue_grass|scutch_grass|star_grass)$'
var RZK_TREE = '^(dttfc|dynamictrees):[a-z_]+_branch$'
var RZK_TOOLS = { knife: '^tfc:(stone|metal)/knife/', shovel: '^tfc:(stone|metal)/shovel/', axe: '^tfc:(stone|metal)/axe/', hammer: '^tfc:(stone|metal)/hammer/', hoe: '^tfc:(stone|metal)/hoe/', pickaxe: '^tfc:metal/pickaxe/', saw: '^tfc:metal/saw/', chisel: '^tfc:metal/chisel/', pan: '^tfc:pan/(empty|filled)$' }
var RZK_WATER = '^(minecraft:water|tfc:fluid/(river_water|salt_water|spring_water))$'
// What no recipe tells: things that lie in the world, the block that gives them, the tool that takes them.
//   item: what she ends up holding.  blocks(ids): the blocks to break for those item ids (regex source).  seen: block ids she
//   notes when she passes them.  per: how many one block gives (roughly).  tool: the kind of tool she must hold.
var RZK_RAW = [
  { name: 'loose rocks', one: 'loose rock', item: /^tfc:rock\/(mossy_)?loose\/[a-z_]+$/, seen: /^tfc:rock\/(mossy_)?loose\//, per: 1, open: true, blocks: ids => '^(' + ids.join('|') + ')$' },
  // 2026-12-11: flux can be ground from shells as well as from four kinds of rock, and she walked a dacite country for flux stone
  // with no eye for the shells on a shore
  { name: 'shells', one: 'shell', item: /^tfc:groundcover\/(mollusk|clam|mussel|sea_urchin)$/, seen: /^tfc:groundcover\/(mollusk|clam|mussel|sea_urchin)$/, per: 1, open: true, blocks: ids => '^(' + ids.join('|') + ')$' },
  { name: 'sticks', one: 'stick', item: /^(minecraft:stick|tfc:wood\/twig\/[a-z_]+)$/, seen: /^(tfc:groundcover\/stick|tfc:wood\/twig\/[a-z_]+)$/, per: 1, open: true,
    blocks: ids => { var tw = ids.filter(i => /twig/.test(i)), a = ids.indexOf('minecraft:stick') >= 0 ? ['tfc:groundcover/stick'] : []; return '^(' + a.concat(tw).join('|') + ')$' } },
  { name: 'straw', one: 'straw', item: /^tfc:straw$/, seen: new RegExp(RZK_GRASS), per: 1, tool: 'knife', blocks: ids => RZK_GRASS },
  { name: 'clay', one: 'clay', item: /^minecraft:clay_ball$/, seen: /^tfc:clay(_grass)?\//, per: 2, tool: 'shovel', blocks: ids => '^tfc:clay(_grass)?/' },
  { name: 'logs', one: 'log', item: /^tfc:wood\/log\/[a-z_]+$/, seen: new RegExp(RZK_TREE), per: 8, tool: 'axe', tree: true,
    // 2026-12-12, 00:39: sent for maple logs (maple lumber for a workbench) she felled chestnut and hickory for fifteen minutes, 34 logs
    // of them, because any tree passed for the tree she wanted. Logs of a few kinds come from trees of those kinds.
    blocks: ids => { var sp = {}; ids.forEach(i => { var m = /^tfc:wood\/log\/([a-z_]+)$/.exec(i); if (m) sp[m[1]] = 1 }); var ks = Object.keys(sp)
      return ks.length && ks.length <= 6 ? '^(dttfc|dynamictrees):(' + ks.join('|') + ')_branch$' : RZK_TREE } },
  { name: 'ore nuggets', one: 'ore nugget', item: /^tfc:ore\/small_[a-z_]+$/, seen: /^tfc:ore\/small_[a-z_]+$/, per: 1, far: 8, open: true, blocks: ids => '^(' + ids.join('|') + ')$' },
  // the same nuggets, washed out of the ore gravel that lies in river beds (Milk's world: the ground often has no nuggets at all)
  { name: 'ore gravel', one: 'ore nugget', item: /^tfc:ore\/small_[a-z_]+$/, seen: /^tfc:deposit\//, per: 0.5, tool: 'pan', pan: true, bare: true, open: true,
    blocks: ids => '^tfc:deposit/(' + ids.map(i => i.replace(/^tfc:ore\/small_/, '')).join('|') + ')/' },
  // no item at all: hard rock lying bare under the sky, where a first anvil can be struck (noted as she passes, like the rest)
  { name: 'bare rock', one: 'bare rock', item: /^$/, seen: /^tfc:rock\/raw\/(granite|diorite|gabbro|rhyolite|basalt|andesite|dacite)$/, per: 1, top: true, blocks: ids => '^$' }
]
// What she can be asked for by name (anything else: the words are matched against what the recipes can make).
var RZK_NAMES = {
  pickaxe: '^tfc:metal/pickaxe/', pick: '^tfc:metal/pickaxe/', axe: '^tfc:(stone|metal)/axe/', knife: '^tfc:(stone|metal)/knife/', shovel: '^tfc:(stone|metal)/shovel/',
  hoe: '^tfc:(stone|metal)/hoe/', hammer: '^tfc:(stone|metal)/hammer/', javelin: '^tfc:(stone|metal)/javelin/', saw: '^tfc:metal/saw/', chisel: '^tfc:metal/chisel/',
  firestarter: '^tfc:firestarter$', vessel: '^tfc:ceramic/vessel$', 'small vessel': '^tfc:ceramic/vessel$', jug: '^tfc:ceramic/jug$', pot: '^tfc:ceramic/pot$', bowl: '^tfc:ceramic/bowl$',
  'large vessel': '^tfc:ceramic/large_vessel$', torch: '^tfc:torch$', torches: '^tfc:torch$', stick: '^minecraft:stick$', sticks: '^minecraft:stick$', straw: '^tfc:straw$', clay: '^minecraft:clay_ball$',
  thatch: '^tfc:thatch$', 'pickaxe head': '^tfc:metal/pickaxe_head/', 'saw blade': '^tfc:metal/saw_blade/',
  propick: '^tfc:metal/propick/', "prospector's pick": '^tfc:metal/propick/', 'prospectors pick': '^tfc:metal/propick/', scythe: '^tfc:metal/scythe/', sword: '^tfc:metal/sword/', mace: '^tfc:metal/mace/',
  bucket: '^tfc:wooden_bucket$', cobblestone: '^tfc:rock/cobble/', cobble: '^tfc:rock/cobble/', anvil: '^tfc:metal/anvil/', 'double ingot': '^tfc:metal/double_ingot/'
}

// ---- little skills (one small job each; the planner strings them together by looking at the world in between) ----
var RZK_SKILLS = {
  k_gather: { why: 'Know-how: walk to where the thing was seen ($at), take the tool for it, gather $n of the blocks ($re) within $r, pick up what falls ($keep).',
    steps: [{ 'do': 'journey', x: '$at.x', z: '$at.z', 'try': true },
      { 'if': { found: 'tool' }, then: [{ 'do': 'hold', item: '$tool', 'try': true }] },
      { 'do': 'gather', item: '$re', n: '$n', r: '$r', 'try': true },
      { 'if': { last: '\\(0 gathered\\)' }, then: [{ fail: 'none here' }] },
      { wait: 20 }, { 'do': 'pickup', r: 7, item: '$keep', 'try': true },
      { 'if': { did: 'pack full' }, then: [{ fail: 'pack full: no room in her pack for what she gathered' }] }] },
  k_fell: { why: 'Know-how: fell a grown tree near $at with her axe and pick up the logs and sticks.',
    steps: [{ find: 'tree', re: '$re', r: 28, min: 4, near: '$at', as: 't', 'else': [{ fail: 'none here' }] },
      { 'do': 'journey', x: '$t.x', z: '$t.z', 'try': true }, { 'do': 'hold', item: '~/axe/' },
      { 'do': 'dig', x: '$t.x', y: '$t.y', z: '$t.z', skipOnFail: true, 'try': true },
      { 'if': { last: 'could not get within reach' }, then: [{ fail: 'none here that I can get to' }] },   // she already carried logs, so a tree she never touched passed for felled, again and again
      { repeat: 4, steps: [{ wait: 100 }, { 'do': 'pickup', r: 12, item: '^tfc:wood/log/', 'try': true },
        { 'if': { did: 'pack full' }, then: [{ fail: 'pack full: no room in her pack for the logs' }] }] },
      { 'if': { not: { has: { item: '^tfc:wood/log/', n: 1 } } }, then: [{ fail: 'the tree fell but no logs came down where I could reach them' }] }] },
  k_pan: { why: 'Know-how: pan river gravel for ore. Walk to the gravel ($at), scoop a panful from a piece she can touch ($re), stand in the water and wash it; up to $n pans, or until she holds $want of $keep.',
    steps: [{ 'do': 'journey', x: '$at.x', z: '$at.z', near: 14, 'try': true },
      { repeat: '$n', steps: [
        { 'if': { not: { has: { item: '^tfc:pan/filled$', n: 1 } } }, then: [
          { find: 'block', re: '$re', near: '$at', r: 24, dy: 6, bare: true, as: 'd', 'else': [{ fail: 'none here' }] },
          { 'do': 'hold', item: '~^tfc:pan/empty$' },
          { 'do': 'pan', x: '$d.x', y: '$d.y', z: '$d.z' }] },
        { 'if': { has: { item: '^tfc:pan/filled$', n: 1 } }, then: [
          { repeat: 3, steps: [{ 'do': 'pan', wash: true, 'try': true }, { 'if': { last: 'washed' }, then: [{ 'break': true }] },
            { find: 'block', re: RZK_WATER, r: 10, dy: 4, as: 'w', 'else': [{ fail: 'no water near to wash the pan in' }] },
            { 'do': 'goto', x: '$w.x', y: '$w.y', z: '$w.z', 'try': true }, { wait: 80 }] },
          { 'if': { has: { item: '^tfc:pan/filled$', n: 1 } }, then: [{ fail: 'I could not get into the water to wash the pan' }] },
          { wait: 120, why: 'a panful takes six seconds to wash' }] },
        { 'if': { has: { item: '$keep', n: '$want' } }, then: [{ 'break': true }] }] }] },
  k_craft: { why: 'Know-how: make it in her hands (a crafting or knapping recipe by id).', steps: [{ 'do': 'craft', recipe: '$recipe', times: '$times' }] },
  k_charcoal_pit: { why: 'Know-how: a charcoal pit ($hole: two cells side by side in level earth). Dig the cells, pile the logs in, close every side, light one pile and cover both with the dug earth at once: a pile that touches air burns away. It smoulders for most of a day; she comes back and digs the charcoal out.',
    steps: [{ 'do': 'journey', x: '$hole.sx', z: '$hole.sz', 'try': true },
      { 'if': { not: { is: { x: '$hole.x', y: '$hole.y1', z: '$hole.z', re: '^minecraft:air$' } } }, then: [{ 'do': 'dig', x: '$hole.x', y: '$hole.y1', z: '$hole.z', 'try': true }, { wait: 10 }] },
      { 'if': { not: { is: { x: '$hole.x2', y: '$hole.y1', z: '$hole.z', re: '^minecraft:air$' } } }, then: [{ 'do': 'dig', x: '$hole.x2', y: '$hole.y1', z: '$hole.z', 'try': true }, { wait: 10 }] },
      { 'do': 'hold', item: '~/shovel/' },
      { 'if': { not: { is: { x: '$hole.x', y: '$hole.y', z: '$hole.z', re: '^(minecraft:air|tfc:log_pile)$' } } }, then: [{ 'do': 'dig', x: '$hole.x', y: '$hole.y', z: '$hole.z' }, { wait: 10 }] },
      { 'if': { not: { is: { x: '$hole.x2', y: '$hole.y', z: '$hole.z', re: '^(minecraft:air|tfc:log_pile)$' } } }, then: [{ 'do': 'dig', x: '$hole.x2', y: '$hole.y', z: '$hole.z' }, { wait: 10 }] },
      { wait: 20 }, { 'do': 'pickup', r: 6, item: '^tfc:dirt/', 'try': true },
      { 'do': 'logpile', x: '$hole.x', y: '$hole.y', z: '$hole.z', 'try': true }, { 'do': 'logpile', x: '$hole.x2', y: '$hole.y', z: '$hole.z', 'try': true },
      { 'if': { not: { is: { x: '$hole.x', y: '$hole.y', z: '$hole.z', re: '^tfc:log_pile$' } } }, then: [{ fail: 'the logs did not go into the pit' }] },
      { 'if': { not: { is: { x: '$hole.x2', y: '$hole.y', z: '$hole.z', re: '^tfc:log_pile$' } } }, then: [{ fail: 'the logs did not go into the second half of the pit' }] },
      { set: 'pit', to: '$hole' }, { skill: 'seal_pit', 'with': { top: false } },
      { 'if': { not: { has: { item: '^tfc:dirt/', n: 2 } } }, then: [{ skill: 'get_dirt', 'with': { n: 3 } }] },
      { 'do': 'goto', x: '$hole.sx', y: '$hole.sy', z: '$hole.sz', 'try': true, why: 'beside the pit: earth cannot be set where she stands' }, { wait: 40 },
      // 2026-12-11, her first pit: she lit it and then tried to cover both halves. Earth clicked onto the unlit pile opened the pile
      // instead (a player holds sneak there), fire stood on the lit half and hid its top from her, and the pit burned away open.
      // The far half is covered before anything burns; the lit half straight after, putting out the flame on it first.
      { 'do': 'place', item: '~^tfc:dirt/', x: '$hole.x2', y: '$hole.y1', z: '$hole.z', against: 'down', sneak: 'true', 'try': true }, { wait: 5 },
      { 'if': { is: { x: '$hole.x2', y: '$hole.y1', z: '$hole.z', re: '^minecraft:air$' } }, then: [{ fail: 'I could not cover the far half of the pit, so I did not light it' }] },
      { 'do': 'hold', item: '~firestarter' }, { 'do': 'use', x: '$hole.x', y: '$hole.y', z: '$hole.z', face: 'up', sneak: 'true', ticks: 72 },
      { repeat: 8, steps: [
        { 'if': { is: { x: '$hole.x', y: '$hole.y1', z: '$hole.z', re: '^minecraft:fire$' } }, then: [{ 'do': 'dig', x: '$hole.x', y: '$hole.y1', z: '$hole.z', 'try': true, skipOnFail: true }] },
        { 'do': 'place', item: '~^tfc:dirt/', x: '$hole.x', y: '$hole.y1', z: '$hole.z', against: 'down', 'try': true },
        { 'if': { is: { x: '$hole.x', y: '$hole.y1', z: '$hole.z', re: '^tfc:dirt/' } }, then: [{ 'break': true }] }, { wait: 3 }] },
      { wait: 20 }, { skill: 'put_out_fires' }, { skill: 'seal_pit', 'with': { top: true } },
      { 'if': { not: { is: { x: '$hole.x', y: '$hole.y', z: '$hole.z', re: 'burning_log_pile' } } }, then: [{ fail: 'the pit did not catch' }] }] },
  k_charcoal_close: { why: 'Know-how: a burning pit ($hole) that has come open is closed again at once: flames beaten out, every open face filled with earth. A pile that touches air burns to nothing.',
    steps: [{ 'do': 'journey', x: '$hole.sx', z: '$hole.sz', 'try': true }, { set: 'pit', to: '$hole' },
      { 'if': { not: { has: { item: '^tfc:dirt/', n: 2 } } }, then: [{ skill: 'get_dirt', 'with': { n: 3 } }] },
      { 'do': 'goto', x: '$hole.sx', y: '$hole.sy', z: '$hole.sz', 'try': true }, { wait: 30 },
      { skill: 'put_out_fires' }, { skill: 'seal_pit', 'with': { top: true } }] },
  k_charcoal_take: { why: 'Know-how: a burned-out pit ($hole): dig the earth cover off and the charcoal out, a layer at a time, with the shovel.',
    steps: [{ 'do': 'journey', x: '$hole.sx', z: '$hole.sz', 'try': true }, { 'do': 'hold', item: '~/shovel/' },
      { 'if': { is: { x: '$hole.x', y: '$hole.y1', z: '$hole.z', re: '^tfc:(dirt|grass)/' } }, then: [{ 'do': 'dig', x: '$hole.x', y: '$hole.y1', z: '$hole.z', 'try': true }, { wait: 10 }] },
      { 'if': { is: { x: '$hole.x2', y: '$hole.y1', z: '$hole.z', re: '^tfc:(dirt|grass)/' } }, then: [{ 'do': 'dig', x: '$hole.x2', y: '$hole.y1', z: '$hole.z', 'try': true }, { wait: 10 }] },
      { repeat: 20, steps: [{ find: 'block', re: '^tfc:charcoal_pile$', r: 3, dy: 2, near: '$hole', as: 'cp', 'else': [{ 'break': true }] },
        { 'do': 'dig', x: '$cp.x', y: '$cp.y', z: '$cp.z', 'try': true, skipOnFail: true }, { wait: 12 }, { 'do': 'pickup', r: 5, item: '^minecraft:charcoal$', 'try': true }] },
      { 'do': 'pickup', r: 6, item: '^(minecraft:charcoal$|tfc:dirt/)', 'try': true },
      { 'if': { not: { has: { item: '^minecraft:charcoal$', n: 1 } } }, then: [{ fail: 'no charcoal came out of the pit' }] }] },
  k_walk: { why: 'Know-how: walk to a place she remembers ($to).', steps: [{ 'do': 'journey', x: '$to.x', z: '$to.z', near: 4, 'try': true }] },
  k_anvil_strike: { why: 'Know-how: a first anvil. A hammer blow on the top of bare hard rock ($r) flattens it into a stone anvil. It never moves: the forge is dug beside it.',
    steps: [{ 'do': 'journey', x: '$r.x', z: '$r.z', near: 2, 'try': true }, { 'do': 'hold', item: '~/hammer/' }, { 'do': 'use', x: '$r.x', y: '$r.y', z: '$r.z', face: 'up' }, { wait: 5 },
      { 'if': { not: { is: { x: '$r.x', y: '$r.y', z: '$r.z', re: '/anvil/' } } }, then: [{ fail: 'the rock did not take the blow' }] }] },
  k_forge_stone: { why: 'Know-how: a forge needs stone on its four sides and under it. One cell of that ($w) is dug out and set with cobblestone, from where she can see into it ($s).',
    steps: [{ 'do': 'journey', x: '$s.x', z: '$s.z', near: 3, 'try': true }, { 'do': 'goto', x: '$s.x', y: '$s.y', z: '$s.z', exact: true, 'try': true }, { wait: 30 },
      { 'do': 'goto', x: '$s.x', y: '$s.y', z: '$s.z', exact: true, 'try': true }, { wait: 12 },
      { 'if': { not: { is: { x: '$w.x', y: '$w.y', z: '$w.z', re: '^minecraft:air$' } } }, then: [{ 'do': 'hold', item: '~/shovel/', 'try': true }, { 'do': 'dig', x: '$w.x', y: '$w.y', z: '$w.z' }, { wait: 10 }, { 'do': 'pickup', r: 4, item: '^tfc:(dirt|rock)/', 'try': true },
        { 'do': 'goto', x: '$s.x', y: '$s.y', z: '$s.z', exact: true, 'try': true }, { wait: 12 }] },
      { 'do': 'place', item: '~^tfc:rock/cobble/', x: '$w.x', y: '$w.y', z: '$w.z' }, { wait: 5 },
      { 'if': { not: { is: { x: '$w.x', y: '$w.y', z: '$w.z', re: '^tfc:rock/cobble/' } } }, then: [{ fail: 'the stone did not go into the forge wall' }] }] },
  k_forge_light: { why: 'Know-how: the forge itself ($forge: the hole, gy = the stone under it; $s = where she stands). Charcoal is laid in the hole seven deep ($more pieces still to lay) and lit with the firestarter, crouching, looking down at the top of the pile: a fire she cannot see lands on whatever is in the way. Then a few pieces more to burn.',
    steps: [{ 'do': 'journey', x: '$s.x', z: '$s.z', near: 3, 'try': true }, { 'do': 'goto', x: '$s.x', y: '$s.y', z: '$s.z', 'try': true }, { wait: 30 }, { 'do': 'hold', item: 'minecraft:charcoal' },
      { 'if': { is: { x: '$forge.x', y: '$forge.y', z: '$forge.z', re: '^minecraft:air$' } }, then: [{ 'do': 'use', x: '$forge.x', y: '$forge.gy', z: '$forge.z', face: 'up' }, { wait: 4 }] },
      { repeat: '$more', steps: [{ 'if': { prop: { x: '$forge.x', y: '$forge.y', z: '$forge.z', k: 'layers', v: 7 } }, then: [{ 'break': true }] }, { 'if': { prop: { x: '$forge.x', y: '$forge.y', z: '$forge.z', k: 'layers', v: 8 } }, then: [{ 'break': true }] },
        { 'do': 'hold', item: 'minecraft:charcoal', 'try': true }, { 'do': 'use', x: '$forge.x', y: '$forge.y', z: '$forge.z', face: 'up', 'try': true }, { wait: 4 }] },
      { 'do': 'hold', item: '~firestarter' }, { 'do': 'use', x: '$forge.x', y: '$forge.y', z: '$forge.z', face: 'up', ticks: 72, sneak: 'true' }, { wait: 10 },
      { 'if': { not: { is: { x: '$forge.x', y: '$forge.y', z: '$forge.z', re: 'charcoal_forge' } } }, then: [{ fail: 'the forge did not light' }] },
      { 'if': { has: { item: '^minecraft:charcoal$', n: 1 } }, then: [{ 'do': 'put', x: '$forge.x', y: '$forge.y', z: '$forge.z', item: 'minecraft:charcoal', n: 4, slot: 0, upto: 4, 'try': true }] }] },
  k_forge_feed: { why: 'Know-how: a forge eats charcoal while it burns. $n pieces more go in; one that has gone out ($relight) is lit again.',
    steps: [{ 'do': 'journey', x: '$s.x', z: '$s.z', near: 3, 'try': true }, { 'do': 'goto', x: '$s.x', y: '$s.y', z: '$s.z', 'try': true }, { wait: 30 },
      { 'do': 'put', x: '$forge.x', y: '$forge.y', z: '$forge.z', item: 'minecraft:charcoal', n: '$n', slot: 0, upto: 4, 'try': true },
      { 'if': { found: 'relight' }, then: [{ 'do': 'hold', item: '~firestarter' }, { 'do': 'use', x: '$forge.x', y: '$forge.y', z: '$forge.z', face: 'up', ticks: 72, sneak: 'true', 'try': true }, { wait: 10 }] }] },
  k_heat: { why: 'Know-how: metal is laid in the forge ($forge) to heat: $n of $item.',
    steps: [{ 'do': 'journey', x: '$s.x', z: '$s.z', near: 3, 'try': true }, { 'do': 'goto', x: '$s.x', y: '$s.y', z: '$s.z', 'try': true }, { wait: 30 },
      { 'do': 'put', x: '$forge.x', y: '$forge.y', z: '$forge.z', item: '$item', n: '$n', slot: 5, upto: 9 }] },
  k_hot_take: { why: 'Know-how: the pieces glow enough: out of the forge with them ($n of $item, hot enough to $need).',
    steps: [{ 'do': 'journey', x: '$s.x', z: '$s.z', near: 3, 'try': true }, { 'do': 'goto', x: '$s.x', y: '$s.y', z: '$s.z', 'try': true }, { wait: 30 },
      { 'do': 'hot', x: '$forge.x', y: '$forge.y', z: '$forge.z', item: '$item', n: '$n', need: '$need' }] },
  k_weld: { why: 'Know-how: two pieces at welding heat ($in1, $in2) are laid on the anvil ($a) with flux and joined with one hammer blow, before they cool.',
    steps: [{ 'do': 'journey', x: '$a.x', z: '$a.z', near: 2, 'try': true }, { 'do': 'hold', item: '~/hammer/' },
      { 'do': 'weld', x: '$a.x', y: '$a.y', z: '$a.z', in1: '$in1', in2: '$in2' }] },
  k_anvil_clear: { why: 'Know-how: pieces left lying on the anvil ($a) come back into her pack.',
    steps: [{ 'do': 'journey', x: '$a.x', z: '$a.z', near: 2, 'try': true }, { 'do': 'take', x: '$a.x', y: '$a.y', z: '$a.z', item: '*', slot: 0, upto: 1 }] },
  k_smith: { why: 'Know-how: a piece at working heat ($in) is laid on the anvil ($a) and hammered to shape ($recipe): each stroke moves the work, the last three must be the ones the piece asks for, and it must end on the mark. She works it out before every stroke from where it stands. If it cools she stops; it goes back in the forge.',
    steps: [{ 'do': 'journey', x: '$a.x', z: '$a.z', near: 2, 'try': true }, { 'do': 'hold', item: '~/hammer/' },
      { repeat: 60, steps: [{ 'do': 'smith', x: '$a.x', y: '$a.y', z: '$a.z', item: '$in', recipe: '$recipe', 'try': true },
        { 'if': { did: '"made"' }, then: [{ 'break': true }] }, { 'if': { did: '^ERROR' }, then: [{ 'break': true }] }, { wait: 6 }] },
      { 'if': { did: '^ERROR (?!not hot enough)' }, then: [{ fail: 'the smithing went wrong: $_did' }] }] },
  k_anvil_set: { why: 'Know-how: a metal anvil is set down by the forge ($b = the ground it stands on).',
    steps: [{ 'do': 'journey', x: '$b.x', z: '$b.z', near: 2, 'try': true }, { 'do': 'place', x: '$b.x', y: '$b.y+1', z: '$b.z', item: '$item', against: 'down' }, { wait: 5 },
      { 'if': { not: { is: { x: '$b.x', y: '$b.y+1', z: '$b.z', re: '/anvil/' } } }, then: [{ fail: 'the anvil did not go down' }] }] },
  k_bench_set: { why: 'Know-how: set the workbench down by camp ($b = the ground it stands on), where the bigger recipes are put together.',
    steps: [{ 'do': 'journey', x: '$b.x', z: '$b.z', near: 2, 'try': true }, { 'do': 'place', x: '$b.x', y: '$b.y+1', z: '$b.z', item: '$item', against: 'down' }, { wait: 5 },
      { 'if': { not: { is: { x: '$b.x', y: '$b.y+1', z: '$b.z', re: 'workbench|crafting_table' } } }, then: [{ fail: 'the workbench did not go down' }] }] },
  k_craft_at: { why: 'Know-how: a recipe too big for her hands: walk to the workbench ($b) and put it together there.',
    steps: [{ 'do': 'journey', x: '$b.x', z: '$b.z', near: 2, 'try': true }, { 'do': 'craft', recipe: '$recipe', times: '$times' }] },
  k_explore: { why: 'Know-how: walk to a place she has not looked at yet ($to); she notes what she passes.', steps: [{ 'do': 'journey', x: '$to.x', z: '$to.z', near: 12, 'try': true }] },
  k_stash: { why: 'Know-how: her pack is full: set down at camp ($home) what the job in hand does not use.',
    steps: [{ 'do': 'journey', x: '$home.x', z: '$home.z', 'try': true }, { 'do': 'stash', x: '$home.x', y: '$home.y', z: '$home.z', r: 2, grow: 3, must: true, item: '$item' }] },
  k_fetch: { why: 'Know-how: walk back for something that was set down ($at) and take $n of it ($item).',
    // 2026-12-11: supports lay at the end of the tunnel of a mine she had dug and left, 17 under the grass. She walked to the grass
    // over them three times and gave up. What lies down a mine ($via = the top of its stair) is gone in for by the stair, and she
    // comes out by it again.
    steps: [{ 'if': { found: 'via' }, then: [
        { 'do': 'journey', x: '$via.x', z: '$via.z', 'try': true },
        { 'do': 'goto', x: '$at.x', y: '$at.y', z: '$at.z', 'try': true },
        { repeat: 120, steps: [{ 'if': { not: { walking: true } }, then: [{ 'break': true }] }, { wait: 10 }] },
        { 'do': 'take', x: '$at.x', y: '$at.y', z: '$at.z', item: '$item', n: '$n' },
        { 'do': 'goto', x: '$via.x', y: '$via.y', z: '$via.z', 'try': true },
        { repeat: 120, steps: [{ 'if': { not: { walking: true } }, then: [{ 'break': true }] }, { wait: 10 }] }],
      'else': [{ 'do': 'journey', x: '$at.x', z: '$at.z', 'try': true }, { 'do': 'take', x: '$at.x', y: '$at.y', z: '$at.z', item: '$item', n: '$n' }] }] },
  k_pit: { why: 'Know-how: dig the one-block pit a kiln sits in ($k), clearing what grows on it.',
    steps: [{ 'do': 'journey', x: '$k.x', y: '$k.y+1', z: '$k.z-1', 'try': true },
      { 'if': { not: { is: { x: '$k.x', y: '$k.y+1', z: '$k.z', re: '^minecraft:air$' } } }, then: [{ 'do': 'dig', x: '$k.x', y: '$k.y+1', z: '$k.z', 'try': true }, { wait: 10 }] },
      { 'do': 'hold', item: '~/shovel/', 'try': true }, { 'do': 'dig', x: '$k.x', y: '$k.y', z: '$k.z' }, { wait: 10 }] },
  k_kiln_fire: { why: 'Know-how: a pit kiln. Set the pottery down in the pit ($k; $items = what goes in, up to four), 8 straw, 8 logs, light it with the firestarter. It burns for eight hours of the day; she comes back for it.',
    steps: [{ 'do': 'journey', x: '$k.x', y: '$k.y+1', z: '$k.z-1', 'try': true, why: 'beside the pit, never on it (2026-12-08: Shiro walked onto a lit pit and burned)' },
      { 'if': { and: [{ is: { x: '$k.x', y: '$k.y', z: '$k.z', re: '^tfc:placed_item$' } }, { empty: { x: '$k.x', y: '$k.y', z: '$k.z' } }] }, then: [{ 'do': 'dig', x: '$k.x', y: '$k.y', z: '$k.z', 'try': true }] },
      { 'if': { is: { x: '$k.x', y: '$k.y', z: '$k.z', re: '^minecraft:air$' } }, then: [
        { 'if': { has: { item: '$items', n: 1 } }, then: [{ 'do': 'placeitem', x: '$k.x', y: '$k.y', z: '$k.z', item: '$items_t', slot: 0, 'try': true }] },
        { 'if': { has: { item: '$items', n: 1 } }, then: [{ 'do': 'placeitem', x: '$k.x', y: '$k.y', z: '$k.z', item: '$items_t', slot: 1, 'try': true }] },
        { 'if': { has: { item: '$items', n: 1 } }, then: [{ 'do': 'placeitem', x: '$k.x', y: '$k.y', z: '$k.z', item: '$items_t', slot: 2, 'try': true }] },
        { 'if': { has: { item: '$items', n: 1 } }, then: [{ 'do': 'placeitem', x: '$k.x', y: '$k.y', z: '$k.z', item: '$items_t', slot: 3, 'try': true }] }] },
      { 'if': { is: { x: '$k.x', y: '$k.y', z: '$k.z', re: '^tfc:placed_item$' } }, then: [
        { 'do': 'hold', item: 'tfc:straw' }, { repeat: 8, steps: [{ 'do': 'use', x: '$k.x', y: '$k.y', z: '$k.z', face: 'up', 'try': true }] }] },
      { 'if': { not: { is: { x: '$k.x', y: '$k.y', z: '$k.z', re: '^tfc:pit_kiln$' } } }, then: [{ fail: 'the straw did not take: no pit kiln formed' }], why: 'Milk 2026-12-08: logs only go in once the straw is in' },
      { repeat: 10, steps: [{ 'if': { not: { is: { x: '$k.x', y: '$k.y', z: '$k.z', re: '^tfc:pit_kiln$' } } }, then: [{ 'break': true }] }, { 'if': { prop: { x: '$k.x', y: '$k.y', z: '$k.z', k: 'stage', v: '7' } }, then: [{ 'break': true }] }, { 'if': { prop: { x: '$k.x', y: '$k.y', z: '$k.z', k: 'stage', v: '15' } }, then: [{ 'break': true }] },
        { 'if': { prop: { x: '$k.x', y: '$k.y', z: '$k.z', k: 'stage', v: '8' } }, then: [{ 'break': true }] }, { 'do': 'hold', item: 'tfc:straw', 'try': true }, { 'do': 'use', x: '$k.x', y: '$k.y', z: '$k.z', face: 'up', 'try': true }], why: 'a kiln left half strawed (she was called away): finish the straw' },
      { repeat: 10, steps: [{ 'if': { not: { is: { x: '$k.x', y: '$k.y', z: '$k.z', re: '^tfc:pit_kiln$' } } }, then: [{ 'break': true }] }, { 'if': { prop: { x: '$k.x', y: '$k.y', z: '$k.z', k: 'stage', v: '15' } }, then: [{ 'break': true }], why: 'a full kiln takes no more logs; one more lands on top as a block and smothers it' },
        { 'do': 'hold', item: '~^tfc:wood/log/' }, { 'do': 'use', x: '$k.x', y: '$k.y', z: '$k.z', face: 'up', 'try': true }] },
      { repeat: 3, why: '2026-12-08: twice the 8th log landed on top as a block and the kiln would not light: take it off and put it in', steps: [{ 'if': { prop: { x: '$k.x', y: '$k.y', z: '$k.z', k: 'stage', v: '15' } }, then: [{ 'break': true }] },
        { 'if': { not: { is: { x: '$k.x', y: '$k.y+1', z: '$k.z', re: '^minecraft:air$' } } }, then: [{ 'do': 'dig', x: '$k.x', y: '$k.y+1', z: '$k.z', 'try': true }, { wait: 15 }, { 'do': 'pickup', r: 4, 'try': true }] },
        { 'do': 'hold', item: '~^tfc:wood/log/', 'try': true }, { 'do': 'use', x: '$k.x', y: '$k.y', z: '$k.z', face: 'up', 'try': true }, { wait: 10 }] },
      { 'if': { not: { prop: { x: '$k.x', y: '$k.y', z: '$k.z', k: 'stage', v: '15' } } }, then: [{ fail: 'the kiln is not full of logs, it will not light' }] },
      { 'do': 'journey', x: '$k.x', y: '$k.y+1', z: '$k.z-1', 'try': true },
      { 'if': { not: { is: { x: '$k.x', y: '$k.y+1', z: '$k.z', re: '^(minecraft:air|minecraft:fire)$' } } }, then: [{ 'do': 'dig', x: '$k.x', y: '$k.y+1', z: '$k.z', 'try': true }, { wait: 15 }, { 'do': 'pickup', r: 4, 'try': true }], why: 'a pit kiln only lights with air above it' },
      { repeat: 6, steps: [{ 'if': { is: { x: '$k.x', y: '$k.y+1', z: '$k.z', re: '^minecraft:fire$' } }, then: [{ 'break': true }] }, { 'do': 'hold', item: '~^tfc:firestarter$' }, { 'do': 'use', x: '$k.x', y: '$k.y', z: '$k.z', face: 'up', ticks: 72, sneak: 'true', 'try': true }, { wait: 30 }] },
      { 'if': { not: { is: { x: '$k.x', y: '$k.y+1', z: '$k.z', re: '^minecraft:fire$' } } }, then: [{ fail: 'the kiln would not catch' }] }] },
  k_kiln_take: { why: 'Know-how: the kiln has burned out ($k): take what was fired.',
    steps: [{ 'do': 'journey', x: '$k.x', y: '$k.y+1', z: '$k.z-1', 'try': true }, { 'if': { is: { x: '$k.x', y: '$k.y', z: '$k.z', re: '^tfc:pit_kiln$' } }, then: [{ fail: 'still burning' }] },
      { 'do': 'take', x: '$k.x', y: '$k.y', z: '$k.z', item: '*', n: 8 }] },
  k_pour: { why: 'Know-how: casting. Wait beside the kiln ($k) until it opens, lift the hot vessel out, pour its metal into the mold ($mold_t) while it is molten, let the mold cool, knock the casting out ($head).',
    steps: [{ 'do': 'journey', x: '$k.x', y: '$k.y+1', z: '$k.z-1', 'try': true },
      { repeat: 200, steps: [{ 'if': { not: { or: [{ is: { x: '$k.x', y: '$k.y', z: '$k.z', re: '^tfc:pit_kiln$' } }, { is: { x: '$k.x', y: '$k.y+1', z: '$k.z', re: '^minecraft:fire$' } }] } }, then: [{ 'break': true }] }, { wait: 60 }], why: 'still burning: wait beside it, the melt must be poured the moment it opens' },
      { 'do': 'take', x: '$k.x', y: '$k.y', z: '$k.z', item: '~^tfc:ceramic/vessel$', n: 1, 'try': true },
      { 'do': 'hold', item: '~^tfc:ceramic/vessel$', 'try': true },
      { repeat: 3, steps: [{ 'do': 'pour', item: '$mold_t', 'try': true }, { wait: 10 }] },
      { wait: 300, why: 'the mold cools before the casting comes out' },
      { repeat: 20, steps: [{ 'do': 'cast', item: '$mold_t', 'try': true }, { 'if': { did: 'nothing castable' }, then: [{ 'break': true }] }, { 'if': { did: 'still molten' }, then: [{ wait: 100 }] }], why: 'every mold that has set is knocked out (several molds, one melt)' },
      { 'if': { not: { has: { item: '$head', n: 1 } } }, then: [{ fail: 'nothing came out of the mold' }] }] }
}
if (typeof rzkBaseSkills0 == 'undefined') {
  var rzkBaseSkills0 = rzpSkills0
  rzpSkills0 = function () { var out = rzkBaseSkills0(); Object.keys(RZK_SKILLS).forEach(k => { out[k] = RZK_SKILLS[k] }); return out }
  rzpSkillsMemo = { at: 0, v: null }
}

// ---- panning (what no recipe tells): an empty pan is filled from ore gravel she can touch, then washed standing in water ----
function rzkPanAct(server, req) {
  var h = rzhGet(server, req), id = String(h.uuid), lv = h.level
  if (req.wash) {
    if (rzpCount(h, '^tfc:pan/filled$') < 1) return { washed: true, note: 'nothing in the pan' }
    var wrx = new RegExp(RZK_WATER), wx = Math.floor(h.getX()), wy = Math.floor(h.getY()), wz = Math.floor(h.getZ())
    if (!wrx.test(rzpBlockId(lv, wx, wy, wz)) && h.isInWater() && wrx.test(rzpBlockId(lv, wx, wy - 1, wz))) { h.setPos(h.getX(), wy - 0.35, h.getZ()); wy-- }   // afloat with her feet just over the water: she ducks down into it
    if (!wrx.test(rzpBlockId(lv, wx, wy, wz))) throw 'not standing in water'
    rzkBaseAct(server, { a: 'hold', h: id, item: '~^tfc:pan/filled$' })
    var r = rzkBaseAct(server, { a: 'useitem', h: id, ticks: 120 })
    if (rzpCount(h, '^tfc:pan/filled$') > 0) throw 'the pan would not wash (' + r.result + ')'
    return { washed: true, pack: r.pack }
  }
  if (rzpCount(h, '^tfc:pan/empty$') < 1) throw 'no empty pan'
  if (!req.direct) {   // out of arm's reach, on the river bed: she dives for it
    var far = Math.sqrt(Math.pow(h.getX() - req.x - 0.5, 2) + Math.pow(h.getEyeY() - req.y - 0.5, 2) + Math.pow(h.getZ() - req.z - 0.5, 2))
    var flat = Math.sqrt(Math.pow(h.getX() - req.x - 0.5, 2) + Math.pow(h.getZ() - req.z - 0.5, 2))
    if (flat > 22) return rzkBaseAct(server, { a: 'journey', h: id, x: req.x, z: req.z, near: 12 })   // still a long way off: to the bank first (the next panful dives)
    if (far > RZH_REACH - 0.8) return rzkBaseAct(server, { a: 'dive', h: id, x: req.x, y: req.y, z: req.z, then: { a: 'pan', x: req.x, y: req.y, z: req.z } })
  }
  rzhReach(h, req.x, req.y, req.z)   // in reach (or at the bottom of a dive)
  rzkBaseAct(server, { a: 'hold', h: id, item: '~^tfc:pan/empty$' })
  var u = rzkBaseAct(server, { a: 'use', h: id, x: req.x, y: req.y, z: req.z, face: 'up' })
  if (rzpCount(h, '^tfc:pan/filled$') < 1) throw 'the gravel would not come up (' + u.result + ')'
  return { scooped: [req.x, req.y, req.z] }
}
var rzkBaseAct   // at the top level: a var inside a block is not seen by the functions outside it here
if (!rzhAct.rzkPan) {
  rzkBaseAct = rzhAct
  rzhAct = function (server, req) { return String(req.a) == 'pan' ? rzkPanAct(server, req) : rzkBaseAct(server, req) }
  rzhAct.rzkPan = true
}
// ---- the recipe book: what the game itself says can be made from what ----
var $RZKCrafting = Java.loadClass('net.minecraft.world.item.crafting.CraftingRecipe')
var rzkIdx = null
function rzkIngIds(g) { var a = []; try { g.getItemIds().forEach(x => a.push(String(x))) } catch (e) { } return a }
function rzkIndex(server) {
  if (rzkIdx) return rzkIdx
  var t0 = Date.now(), rm = server.getRecipeManager(), ra = server.registryAccess(), all = rm.getRecipes().toArray()
  var idx = { byOut: {}, ore: {}, heatOf: {}, reMemo: {}, alloy: {}, n: 0 }
  for (let i = 0; i < all.length; i++) {
    var r = all[i], cls = String(r.getClass().getSimpleName()), kind = null
    if (cls == 'AlloyRecipe') {   // what a metal is mixed from: fluid -> [{ F, min, max }] (shares of the whole)
      try { var rg = r.getRanges(), ks = rg.keySet().toArray(), parts = []
        for (let j = 0; j < ks.length; j++) { var rv = rg.get(ks[j]); parts.push({ F: String($HReg.FLUIDS.getKey(ks[j].get().getFluid())), min: Number(rv.min()), max: Number(rv.max()) }) }
        idx.alloy[String($HReg.FLUIDS.getKey(r.getResult().getFluid()))] = parts } catch (e) { console.error('[rzknow] alloy ' + r.getId() + ': ' + e) }
      continue
    }
    if (cls == 'KnappingRecipe') kind = 'knap'; else if (cls == 'HeatingRecipe') kind = 'heat'; else if (cls == 'CastingRecipe') kind = 'cast'; else if (cls == 'WeldingRecipe') kind = 'weld'; else if (cls == 'AnvilRecipe') kind = 'anvil'
    else if (r instanceof $RZKCrafting) kind = 'craft'
    if (!kind) continue
    var res = null; try { res = r.getResultItem(ra) } catch (e) { res = null }
    if (kind == 'heat') {
      var hin = rzkIngIds(r.getIngredient()), temp = Number(r.getTemperature())
      try { var df = r.getDisplayOutputFluid(); if (df && !df.isEmpty()) hin.forEach(id => { idx.ore[id] = { fluid: String($HReg.FLUIDS.getKey(df.getFluid())), mb: Number(df.getAmount()), temp: temp } }) } catch (e) { }
      if (res && !res.isEmpty()) hin.forEach(id => { idx.heatOf[id] = { out: rzhId(res), temp: temp } })
    }
    if (!res || res.isEmpty()) continue
    var out = rzhId(res)
    if (kind == 'craft' && /^minecraft:(?!stick$)/.test(out)) continue   // vanilla leftovers the pack never uses
    ;(idx.byOut[out] = idx.byOut[out] || []).push({ kind: kind, id: String(r.getId()), out: out, n: Math.max(1, Number(res.getCount())), r: r }); idx.n++
  }
  // made by a process in the world, not a recipe in a grid: charcoal from a pit (two piles of 16 logs give about a dozen pieces)
  ;(idx.byOut['minecraft:charcoal'] = idx.byOut['minecraft:charcoal'] || []).push({ kind: 'charpit', id: 'rz:charcoal_pit', out: 'minecraft:charcoal', n: 12, r: null }); idx.n++
  idx.outs = Object.keys(idx.byOut)
  idx.items = []; $HReg.ITEMS.getKeys().forEach(k => { var id = String(k); if (/^(tfc|minecraft|firmalife|rz[a-z]*):/.test(id)) idx.items.push(id) })
  console.info('[rzknow] read ' + idx.n + ' recipes for ' + idx.outs.length + ' things in ' + (Date.now() - t0) + ' ms')
  rzkIdx = idx; return idx
}

// ---- a want: something to hold n of ----
function rzkNice(id) { try { return rzoShort(id) } catch (e) { return String(id).replace(/^[a-z_0-9]+:/, '').replace(/[\/_]/g, ' ') } }
function rzkWantRe(re, label) { return { key: 're:' + re, re: new RegExp(re), src: re, label: label || null } }
var rzkWants = {}, rzkWantSeq = 0
function rzkWantIng(g) {   // the same set of things is the same want everywhere (so what is worked out for it once serves every recipe)
  var ids = rzkIngIds(g); ids.sort(); var long = ids.join(','), w = rzkWants[long]
  if (!w) w = rzkWants[long] = { key: 'i' + (++rzkWantSeq), ing: g, ids: ids, label: null }
  return w
}
function rzkTest(w, st) { if (st.isEmpty()) return false; return w.ing ? w.ing.test(st) : w.re.test(rzhId(st)) }
function rzkStacks(h) { var a = [h.getMainHandItem()]; for (let i = 0; i < h.pack.getContainerSize(); i++) a.push(h.pack.getItem(i)); return a }
function rzkCount(h, w) { var n = 0; rzkStacks(h).forEach(s => { if (rzkTest(w, s)) n += s.getCount() * (w.wt && w.wt[rzhId(s)] || 1) }); return n }
function rzkHave(P, w) {   // the same count, worked out once per look at her situation
  var v = P.cnt[w.key]; if (v != null) return v
  if (!P.inv) { P.inv = {}; rzkStacks(P.h).forEach(s => { if (!s.isEmpty()) { var id = rzhId(s); P.inv[id] = (P.inv[id] || 0) + s.getCount() } }) }
  v = 0
  if (w.ids) { if (!w.idset) { w.idset = {}; w.ids.forEach(i => { w.idset[i] = 1 }) } Object.keys(P.inv).forEach(id => { if (w.idset[id]) v += P.inv[id] }) }
  else Object.keys(P.inv).forEach(id => { if (w.re.test(id)) v += P.inv[id] * (w.wt && w.wt[id] || 1) })   // wt: ore pieces count by the metal in them
  P.cnt[w.key] = v; return v
}
function rzkOutIds(idx, w) {   // the item ids that would satisfy the want
  if (w.ids) return w.ids
  if (!idx.reMemo[w.src]) { var a = idx.items.filter(id => w.re.test(id)); a.sort((x, y) => (idx.byOut[y] ? 1 : 0) - (idx.byOut[x] ? 1 : 0)); idx.reMemo[w.src] = a }
  return idx.reMemo[w.src]
}
function rzkLabel(idx, w) { if (w.label) return w.label; return (w.label = rzkLabel0(idx, w)) }
function rzkLabel0(idx, w) { var ids = rzkOutIds(idx, w); if (!ids.length) return w.src || 'that'; if (ids.every(i => /limestone|dolomite|chalk|marble|mollusk|clam|mussel|sea_urchin|shellfish|scute/.test(i))) return 'flux stone (limestone, chalk, dolomite, marble or shells)'; var raw = rzkRawOf(ids); if (raw && raw.one) return raw.one
  var p0 = ids[0].split('/')   // 2026-12-11: 'For supports I need a bismuth bronze saw' when any saw would do (she fetched her copper one)
  if (ids.length > 1 && p0.length == 3 && p0[0] == 'tfc:metal' && ids.every(i => i.indexOf(p0[0] + '/' + p0[1] + '/') == 0)) return p0[1].replace('_', ' ')
  return rzkNice(ids[0]) }
function rzkA(l) { return /s$|^(straw|clay|thatch|charcoal|flux|cobblestone|flux stone.*|.*lumber)$/.test(l) ? l : (/^[aeiou]/.test(l) ? 'an ' : 'a ') + l }
function rzkRawOf(ids) { for (let i = 0; i < RZK_RAW.length; i++) if (ids.some(id => RZK_RAW[i].item.test(id))) return RZK_RAW[i]; return null }
function rzkIdsRe(ids) { return '^(' + ids.slice(0, 60).map(s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')$' }

// ---- what she has seen: she notes what she passes (a section of the world at a time) and remembers where ----
var rzkCatMemo = {}
function rzkCat(id) { var v = rzkCatMemo[id]; if (v !== undefined) return v; v = -1; for (let i = 0; i < RZK_RAW.length; i++) if (RZK_RAW[i].seen.test(id)) { v = i; break } rzkCatMemo[id] = v; return v }
// 2026-12-11, 23:31: fifty minutes into an unattended run, one nugget short of a copper pickaxe head, she went round and round between a
// bismuth nugget lying in a cave 27 blocks under a river and silver gravel she could not get down to: each was struck off when she
// failed at it and noted again the next time she passed, because she noted things through solid rock. What lies on the ground or
// on a river bed is only noted where nothing solid is over it (air, water, leaves), and a place she failed at stays struck off
// for a day.
function rzkOpenAbove(lv, x, y, z) {
  var top = lv.getHeight($HHeightmap.MOTION_BLOCKING_NO_LEAVES, x, z)
  if (y >= top - 1) return true
  if (top - y > 14) return false
  for (let yy = y + 1; yy < top; yy++) { var id = rzpBlockId(lv, x, yy, z); if (!(id == 'minecraft:air' || /water|plant\/|leaves|branch|groundcover|snow/.test(id))) return false }
  return true
}
function rzkShun(c, name, at, r, now) { var l = []; (c.shun || []).forEach(e => { if (now - e.t < 24000 && now >= e.t) l.push(e) }); l.push({ n: name, x: at.x, z: at.z, r: r, t: now }); while (l.length > 40) l.shift(); c.shun = l }
function rzkLook(server, c, h) {   // look at one section near her that she has not looked at lately; -> true if she looked at one
  var lv = h.level, bx = Math.floor(h.getX()) >> 4, by = Math.floor(h.getY() + 1) >> 4, bz = Math.floor(h.getZ()) >> 4, now = server.tickCount
  var looked = c.looked = c.looked || {}, seen = c.seen = c.seen || {}, shun = []
  ;(c.shun || []).forEach(e => { if (now - e.t < 24000 && now >= e.t) shun.push({ n: String(e.n), x: Number(e.x), z: Number(e.z), r: Number(e.r) }) })
  for (let ring = 0; ring <= 1; ring++) for (let dx = -ring; dx <= ring; dx++) for (let dz = -ring; dz <= ring; dz++) for (let dyi = 0; dyi < 3; dyi++) {
    var dy = [0, -1, 1][dyi]
    if (ring == 1 && Math.abs(dx) != 1 && Math.abs(dz) != 1) continue
    var sx = bx + dx, sy = by + dy, sz = bz + dz, key = sx + ',' + sy + ',' + sz
    if (looked[key] != null && now - looked[key] < RZK.LOOK_AGAIN && now >= looked[key]) continue
    if (!rzpLoaded(lv, sx, sz)) continue
    looked[key] = now
    var ch = lv.getChunk(sx, sz), si = lv.getSectionIndex(sy << 4), secs = ch.getSections()
    if (si < 0 || si >= secs.length) continue
    var sec = secs[si]; if (sec.hasOnlyAir()) continue
    if (!sec.getStates().maybeHas(st => rzkCat(rzhBid(st.getBlock())) >= 0)) continue
    var first = {}, cnt = {}
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) {
      var st = sec.getBlockState(x, y, z); if (st.isAir()) continue
      var id = rzhBid(st.getBlock()), ci = rzkCat(id); if (ci < 0) continue
      var wx = (sx << 4) + x, wy = (sy << 4) + y, wz = (sz << 4) + z
      if (RZK_RAW[ci].bare && !rzpBare(lv, wx, wy, wz)) continue   // only what lies open under water or air
      if (RZK_RAW[ci].open && !rzkOpenAbove(lv, wx, wy, wz)) continue   // not through the rock
      if (shun.length && shun.some(e => e.n == RZK_RAW[ci].name && Math.abs(wx - e.x) <= e.r && Math.abs(wz - e.z) <= e.r)) continue   // a place she failed at
      if (RZK_RAW[ci].top) { if (y == 15 || !sec.getBlockState(x, y + 1, z).isAir() || !lv.canSeeSky(new $HBlockPos(wx, wy + 1, wz))) continue }   // bare under the open sky
      if (RZK_RAW[ci].tree) {   // only the foot of a grown trunk counts as a tree
        var below = y > 0 ? rzhBid(sec.getBlockState(x, y - 1, z).getBlock()) : rzpBlockId(lv, wx, wy - 1, wz)
        if (!/root|rooty|dirt|grass/.test(below) || /branch/.test(below)) continue
        if (Number(rzpProp(lv, wx, wy, wz, 'radius') || 0) < 4) continue
      }
      var k2 = ci + '|' + id; cnt[k2] = (cnt[k2] || 0) + 1
      if (!first[k2]) first[k2] = { x: wx, y: wy, z: wz, id: id }
    }
    Object.keys(first).forEach(k2 => { var ci = Number(k2.split('|')[0]), nm = RZK_RAW[ci].name, f = first[k2]; f.n = cnt[k2]; f.t = now; f.s = key
      if (nm == 'ore nuggets') rzkSign(c, f.id, f, now)
      var list = []; (seen[nm] || []).forEach(e => { if (!(String(e.s) == key && String(e.id) == f.id)) list.push(e) }); list.push(f)
      var same = list.filter(e => String(e.id) == f.id)
      if (same.length > RZK.SEEN_MAX) { var hm = c.center || f, far = null, fd = -1; same.forEach(e => { var d = Math.pow(e.x - hm.x, 2) + Math.pow(e.z - hm.z, 2); if (d > fd) { fd = d; far = e } }); list = list.filter(e => e !== far) }
      seen[nm] = list })
    return true
  }
  return false
}
function rzkWhere(c, h, raw, blockRe) {   // the nearest place she has seen blocks matching blockRe
  var rx = new RegExp(blockRe), best = null, bd = 1e18
  ;((c.seen || {})[raw.name] || []).forEach(e => { if (!rx.test(String(e.id))) return; var d = Math.pow(e.x - h.getX(), 2) + Math.pow(e.z - h.getZ(), 2); if (d < bd) { bd = d; best = e } })
  return best ? { x: Number(best.x), y: Number(best.y), z: Number(best.z), id: String(best.id), d: Math.sqrt(bd) } : null
}
// Small ore pieces on the ground mark a vein underneath. Picking them up must not lose the place: a sign is kept for good (up to 8 a kind, 24 apart).
function rzkSign(c, id, at, now) {
  var ore = String(id).replace(/^tfc:ore\/small_/, ''), all = c.signs = c.signs || {}, l = []; (all[ore] || []).forEach(e => l.push(e))
  if (l.some(e => Math.abs(e.x - at.x) + Math.abs(e.z - at.z) < 24)) return
  l.push({ x: at.x, y: at.y, z: at.z, t: now }); while (l.length > 8) l.shift(); all[ore] = l
}
function rzkForget(c, raw, at, r) { if (!c.seen || !c.seen[raw.name]) return; c.seen[raw.name] = c.seen[raw.name].filter(e => Math.abs(e.x - at.x) > r || Math.abs(e.z - at.z) > r) }
function rzkPassed(c, h, now) {   // a square of the search grid counts as looked over once she has stood near its middle (she sees three chunks across)
  var hm = c.places && c.places.home ? c.places.home : c.center, gx = Math.round((h.getX() - hm.x) / RZK.GRID), gz = Math.round((h.getZ() - hm.z) / RZK.GRID)
  if (Math.abs(h.getX() - (hm.x + gx * RZK.GRID)) > 14 || Math.abs(h.getZ() - (hm.z + gz * RZK.GRID)) > 14) return
  var ex = c.explored = c.explored || {}; if (!ex[gx + ',' + gz]) ex[gx + ',' + gz] = now
}
function rzkNextCell(c, h) {   // the nearest part of the land round home that nobody has walked to yet
  var hm = c.places && c.places.home ? c.places.home : c.center, ex = c.explored = c.explored || {}, best = null, bs = 1e18
  for (let gx = -RZK.RINGS; gx <= RZK.RINGS; gx++) for (let gz = -RZK.RINGS; gz <= RZK.RINGS; gz++) {
    if (!gx && !gz) continue
    if (ex[gx + ',' + gz]) continue
    var x = hm.x + gx * RZK.GRID, z = hm.z + gz * RZK.GRID, ring = Math.max(Math.abs(gx), Math.abs(gz))
    var s = ring * RZK.GRID * 0.35 + Math.sqrt(Math.pow(x - h.getX(), 2) + Math.pow(z - h.getZ(), 2))
    if (s < bs) { bs = s; best = { x: x, y: hm.y, z: z, key: gx + ',' + gz, ring: ring } }
  }
  return best
}

// ---- the workbench: a recipe wider than her two hands is put together at one. One that stands by home is used (hers, another
// kitsune's, Milk's); if there is none she makes one and sets it down a few steps from camp, clear of the kiln. ----
var RZK_BENCH = /workbench|crafting_table/
var rzkBenchW = rzkWantRe('^[a-z_0-9]+:(.*workbench|crafting_table)$', 'workbench')
function rzkBench(P) {   // -> { at: the bench that stands | null, site: the ground to set one on | null }
  if (P.benchAt) return P.benchAt
  var c = P.c, lv = P.lv, pl = c.places || {}, hm = pl.home || c.center, b = pl.camp_bench
  if (b && RZK_BENCH.test(rzpBlockId(lv, b.x, b.y, b.z))) return (P.benchAt = { at: b })
  var ring = rzhRing(8)
  for (let i = 0; i < ring.length; i++) for (let dy = -3; dy <= 4; dy++) { var x = hm.x + ring[i][0], y = hm.y + dy, z = hm.z + ring[i][1]
    if (RZK_BENCH.test(rzpBlockId(lv, x, y, z))) { pl.camp_bench = { x: x, y: y, z: z }; c.places = pl; return (P.benchAt = { at: pl.camp_bench }) } }
  var kk = pl.camp_kiln, site = null
  for (let i = 0; i < ring.length && !site; i++) { if (ring[i][2] < 9 || ring[i][2] > 49) continue
    var sx = hm.x + ring[i][0], sz = hm.z + ring[i][1]
    if (kk && Math.abs(kk.x - sx) < 6 && Math.abs(kk.z - sz) < 6) continue   // wood, well clear of the kiln's fire
    for (let sy = hm.y + 3; sy >= hm.y - 4; sy--) { var gid = rzpBlockId(lv, sx, sy, sz); if (rzpOpen(gid)) continue
      if (rzpSolidGround(gid) && rzpBlockId(lv, sx, sy + 1, sz) == 'minecraft:air' && rzpBlockId(lv, sx, sy + 2, sz) == 'minecraft:air') {
        var crowd = false; for (let ox = -1; ox <= 1 && !crowd; ox++) for (let oz = -1; oz <= 1 && !crowd; oz++) if (RZH_STOREISH.test(rzpBlockId(lv, sx + ox, sy + 1, sz + oz))) crowd = true   // not among the things set down at camp
        if (!crowd) site = { x: sx, y: sy, z: sz } }
      break } }
  return (P.benchAt = { at: null, site: site })
}

// ---- charcoal: logs smouldered under earth. A pit of two cells by camp (chosen once, remembered, its state read from the world). ----
var rzkCharW = rzkWantRe('^minecraft:charcoal$', 'charcoal')
function rzkPitSite(P) {
  var c = P.c, lv = P.lv, pl = c.places || {}
  if (pl.camp_pit) return pl.camp_pit
  if (c.pitNoneAt && P.server.tickCount - c.pitNoneAt < 2400 && P.server.tickCount >= c.pitNoneAt) return null
  var hm = pl.home || c.center, ring = rzhRing(36), kk = pl.camp_kiln, bb = pl.camp_bench
  var ground = (x, z) => { for (let y = hm.y + 12; y >= hm.y - 12; y--) { var id = rzpBlockId(lv, x, y, z); if (rzpSolidGround(id)) return rzpOpen(rzpBlockId(lv, x, y + 1, z)) ? y : null; if (!rzpOpen(id)) return null } return null }
  var earth = (x, y, z) => /^tfc:(dirt|grass|clay|clay_grass)\//.test(rzpBlockId(lv, x, y, z))
  for (let i = 0; i < ring.length; i++) { if (ring[i][2] < 64) continue
    var x = hm.x + ring[i][0], z = hm.z + ring[i][1], gy = ground(x, z); if (gy == null || ground(x + 1, z) != gy) continue
    if (kk && Math.abs(kk.x - x) < 7 && Math.abs(kk.z - z) < 7) continue
    if (bb && Math.abs(bb.x - x) < 5 && Math.abs(bb.z - z) < 5) continue
    var ok = true   // level all round both cells: the pit's walls are the ground itself
    for (let ox = -1; ox <= 2 && ok; ox++) for (let oz = -1; oz <= 1 && ok; oz++) if (ground(x + ox, z + oz) != gy) ok = false
    if (!ok || !earth(x, gy, z) || !earth(x + 1, gy, z) || !rzpSolidGround(rzpBlockId(lv, x, gy - 1, z)) || !rzpSolidGround(rzpBlockId(lv, x + 1, gy - 1, z))) continue
    var bad = false
    for (let ox = -3; ox <= 4 && !bad; ox++) for (let oz = -3; oz <= 3 && !bad; oz++) for (let oy = 0; oy <= 5 && !bad; oy++) { var bid = rzpBlockId(lv, x + ox, gy + oy, z + oz); if (bid != 'minecraft:air' && RZH_BURNS.test(bid) && !/^tfc:(grass|clay_grass)\//.test(bid)) bad = true }
    for (let ox = -5; ox <= 6 && !bad; ox++) for (let oz = -5; oz <= 5 && !bad; oz++) for (let oy = -1; oy <= 2 && !bad; oy++) if (RZH_KEEPAWAY.test(rzpBlockId(lv, x + ox, gy + oy, z + oz))) bad = true
    if (bad) continue
    pl.camp_pit = { x: x, y: gy, z: z }; c.places = pl
    try { rzcNote(P.server, P.m.name + ' picks a spot for the charcoal pit at ' + [x, gy, z]) } catch (e) { }
    return pl.camp_pit
  }
  c.pitNoneAt = P.server.tickCount
  return null
}
function rzkPit(P) {   // -> { hole, st: 'none' | 'ground' | 'burning' | 'done' }
  if (P.pit) return P.pit
  var s = rzkPitSite(P); if (!s) return (P.pit = { hole: null, st: 'none' })
  var lv = P.lv, ids = [rzpBlockId(lv, s.x, s.y, s.z), rzpBlockId(lv, s.x + 1, s.y, s.z)]
  var st = ids.some(i => /burning_log_pile/.test(i)) ? 'burning' : ids.some(i => /charcoal_pile/.test(i)) ? 'done' : ids.every(i => i == 'tfc:log_pile') ? 'laid' : 'ground'
  return (P.pit = { hole: { x: s.x, x2: s.x + 1, y: s.y, y1: s.y + 1, z: s.z, sx: s.x, sy: s.y + 1, sz: s.z - 1 }, st: st })
}
function rzkPitOpen(P, hole) {   // does a pile in the pit touch air or flame?
  var lv = P.lv, open = false
  ;[hole.x, hole.x2].forEach(x => { if (!/log_pile/.test(rzpBlockId(lv, x, hole.y, hole.z))) return
    ;[[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0]].forEach(d => { if (/^minecraft:(air|fire)$/.test(rzpBlockId(lv, x + d[0], hole.y + d[1], hole.z + d[2]))) open = true }) })
  return open
}
function rzkCharcoal(P, n, depth, label) {
  var pit = rzkPit(P), shovel = rzkTool('shovel')
  if (!pit.hole) return rzkNo('I can\'t find level earth within 36 blocks of home for a charcoal pit, clear of anything that burns', 4)
  if (pit.st == 'burning') {
    var site = P.c.places.camp_pit, now = P.server.tickCount
    if (rzkPitOpen(P, pit.hole)) {   // she tries for half a minute; a pit she cannot close is left to burn and built again
      if (!site.openAt || now < site.openAt || now - site.openAt > 6000) site.openAt = now
      if (now - site.openAt < 600) return rzkRun('k_charcoal_close', { hole: pit.hole }, 'closing the charcoal pit where it has come open', 2, [])
    }
    return { cost: 6, step: { wait: 200, doing: 'waiting for the charcoal pit to burn out', at: { x: pit.hole.x, z: pit.hole.z } }, chain: [], uses: [] }
  }
  if (pit.st == 'done') { var rs = rzkSolve(P, shovel, 1, depth + 1); if (!rs.ok) return rzkUp(rs, 2); return rzkRun('k_charcoal_take', { hole: pit.hole }, 'digging the charcoal out of the pit', 2, [shovel]) }
  // a pit with both piles laid and not yet lit (she was stopped, or the server was) is picked up where it stands: no more logs
  var ra = rzkAll(P, pit.st == 'laid' ? [[rzkFireW, 1], [shovel, 1]] : [[rzkLogW, 32], [rzkFireW, 1], [shovel, 1]], depth + 1); if (!ra.ok) return rzkUp(ra, 30)
  return rzkRun('k_charcoal_pit', { hole: pit.hole }, 'building and lighting a charcoal pit', 6, ra.uses)
}

// ---- the smithy: an anvil and a forge side by side. The first anvil is struck out of bare hard rock where it lies (she remembers
// where she saw some); the forge is a hole in the earth beside it, stone on four sides and under it, charcoal seven deep. All of its
// state is read from the world, so a restart, or work another kitsune did, is seen. ----
var RZK_ANVILRE = /^tfc:(rock|metal)\/anvil\//, RZK_HARDROCK = /^tfc:rock\/raw\/(granite|diorite|gabbro|rhyolite|basalt|andesite|dacite)$/
var rzkCobbleW = rzkWantRe('^tfc:rock/cobble/', 'cobblestone'), rzkFluxW = rzkWantRe('^tfc:powder/flux$', 'flux')
var $RZKForgeBlock = Java.loadClass('net.dries007.tfc.common.blocks.devices.CharcoalForgeBlock')
function rzkWre(idx, w) { return '~' + (w.src || rzkIdsRe(w.ids && w.ids.length ? w.ids : rzkOutIds(idx, w))) }
function rzkForgeSite(P, r) {   // earth within six blocks of the anvil rock where a forge can be dug: level in a cross two blocks each way, nothing that burns near
  var lv = P.lv, ring = rzhRing(6)
  var top = (x, z) => { for (let y = r.y + 3; y >= r.y - 3; y--) { var id = rzpBlockId(lv, x, y, z); if (rzpOpen(id)) continue; return rzpSolidGround(id) || $RZKForgeBlock.isForgeInsulationBlock(lv.getBlockState(new $HBlockPos(x, y, z))) ? y : null } return null }
  for (let i = 0; i < ring.length; i++) { if (ring[i][2] < 4) continue
    var x = r.x + ring[i][0], z = r.z + ring[i][1], gy = top(x, z); if (gy == null) continue
    if (!/^tfc:(dirt|grass|clay|clay_grass)\//.test(rzpBlockId(lv, x, gy, z))) continue
    var ok = rzpBlockId(lv, x, gy + 1, z) == 'minecraft:air' || rzpOpen(rzpBlockId(lv, x, gy + 1, z))
    ;[[0, -1], [1, 0], [0, 1], [-1, 0]].forEach(d => { for (let k = 1; k <= 2 && ok; k++) { var cx = x + d[0] * k, cz = z + d[1] * k; if (top(cx, cz) != gy || (cx == r.x && cz == r.z)) ok = false } })
    if (!ok) continue
    var under = rzpBlockId(lv, x, gy - 1, z), under2 = rzpBlockId(lv, x, gy - 2, z)
    if (!(rzpSolidGround(under) || /^tfc:rock\//.test(under)) || rzpOpen(under2) || /water|lava/.test(under2)) continue
    var bad = false
    for (let ox = -2; ox <= 2 && !bad; ox++) for (let oz = -2; oz <= 2 && !bad; oz++) for (let oy = 0; oy <= 4 && !bad; oy++) { var bid = rzpBlockId(lv, x + ox, gy + oy, z + oz); if (bid != 'minecraft:air' && (RZH_BURNS.test(bid) || RZH_KEEPAWAY.test(bid)) && !/^tfc:(grass|clay_grass)\//.test(bid)) bad = true }
    if (!bad) return { x: x, y: gy, z: z }
  }
  return null
}
function rzkSmithy(P) {   // -> { anvil: {x,y,z,tier} | null, rock: {x,y,z} | null, far: a rock she remembers but cannot see from here, f: the forge cell, fst, ... }
  if (P.smithy) return P.smithy
  var c = P.c, lv = P.lv, pl = c.places || {}, S = { anvil: null, rock: null, far: null, f: null }
  var hm = pl.home || c.center, here = e => rzpLoaded(lv, e.x >> 4, e.z >> 4)
  var read = a => { var aid = rzpBlockId(lv, a.x, a.y, a.z)
    if (RZK_ANVILRE.test(aid)) { var abe = lv.getBlockEntity(new $HBlockPos(a.x, a.y, a.z)); S.anvil = { x: a.x, y: a.y, z: a.z, tier: abe && abe.getTier ? Number(abe.getTier()) : 0 }; return true }
    if (RZK_HARDROCK.test(aid) && rzpBlockId(lv, a.x, a.y + 1, a.z) == 'minecraft:air') { S.rock = { x: a.x, y: a.y, z: a.z }; return true }
    return false }
  var a0 = pl.camp_anvil
  if (a0 && !here(a0)) S.far = a0
  else if (a0 && !read(a0)) { delete pl.camp_anvil; delete pl.camp_forge; a0 = null }
  if (!a0) {   // the nearest bare rock to home that she has seen, with earth for a forge beside it
    var no = c.noSmithy = c.noSmithy || {}, list = []
    ;((c.seen || {})['bare rock'] || []).forEach(e => { if (!no[e.x + ',' + e.y + ',' + e.z]) list.push({ x: Number(e.x), y: Number(e.y), z: Number(e.z), d: Math.pow(e.x - hm.x, 2) + Math.pow(e.z - hm.z, 2) }) })
    list.sort((p, q) => p.d - q.d)
    for (let i = 0; i < list.length && i < 6 && !S.rock && !S.anvil && !S.far; i++) { var e = list[i]
      if (!here(e)) { S.far = e; break }
      var fs = read(e) ? rzkForgeSite(P, e) : null
      if (!fs) { no[e.x + ',' + e.y + ',' + e.z] = 1; S.rock = null; S.anvil = null; continue }
      pl.camp_anvil = { x: e.x, y: e.y, z: e.z }; pl.camp_forge = fs; c.places = pl
      try { rzcNote(P.server, P.m.name + ' picks bare rock at ' + [e.x, e.y, e.z] + ' for an anvil, the forge beside it at ' + [fs.x, fs.y, fs.z]) } catch (er) { } }
  }
  if ((S.anvil || S.rock) && !pl.camp_forge) { var fs2 = rzkForgeSite(P, S.anvil || S.rock); if (fs2) { pl.camp_forge = fs2; c.places = pl } }
  if (pl.camp_anvil && (S.anvil || S.rock)) { var ast = S.anvil ? 'anvil' : 'rock'; if (pl.camp_anvil.st != ast) { pl.camp_anvil.st = ast; c.places = pl } }   // remembered for when she is away
  var f = (S.anvil || S.rock) ? pl.camp_forge : null
  if (f) { S.f = { x: f.x, y: f.y, z: f.z }
    var fid = rzpBlockId(lv, f.x, f.y, f.z), cells = [[0, -1, 0], [0, 0, -1], [1, 0, 0], [0, 0, 1], [-1, 0, 0]]   // under it first: she stands on the earth beside while it is open
    S.fst = /charcoal_forge/.test(fid) ? 'forge' : /charcoal_pile/.test(fid) ? 'pile' : fid == 'minecraft:air' ? 'hole' : 'ground'
    S.stand = { x: f.x, y: f.y + 1, z: f.z - 1 }
    S.walls = []
    cells.forEach(d => { var wx = f.x + d[0], wy = f.y + d[1], wz = f.z + d[2]
      if (!$RZKForgeBlock.isForgeInsulationBlock(lv.getBlockState(new $HBlockPos(wx, wy, wz)))) S.walls.push({ w: { x: wx, y: wy, z: wz }, s: d[1] ? S.stand : { x: f.x + d[0] * 2, y: f.y + 1, z: f.z + d[2] * 2 } }) })
    if (!c.anvilLookAt || P.server.tickCount - c.anvilLookAt > 200 || P.server.tickCount < c.anvilLookAt) { c.anvilLookAt = P.server.tickCount
      var ring5 = rzhRing(5), bestA = S.anvil
      for (let i = 0; i < ring5.length; i++) for (let dy = -2; dy <= 3; dy++) { var ax = f.x + ring5[i][0], ay = f.y + dy, az = f.z + ring5[i][1]; if (!RZK_ANVILRE.test(rzpBlockId(lv, ax, ay, az))) continue
        var ab2 = lv.getBlockEntity(new $HBlockPos(ax, ay, az)), at2 = ab2 && ab2.getTier ? Number(ab2.getTier()) : 0; if (!bestA || at2 > bestA.tier) bestA = { x: ax, y: ay, z: az, tier: at2 } }
      if (bestA && bestA !== S.anvil) { S.anvil = bestA; pl.camp_anvil = { x: bestA.x, y: bestA.y, z: bestA.z }; c.places = pl } }
    if (pl.camp_forge && pl.camp_forge.st != S.fst) { pl.camp_forge.st = S.fst; c.places = pl }
    S.layers = S.fst == 'pile' ? Number(rzpProp(lv, f.x, f.y, f.z, 'layers') || 1) : 0
    S.heat = S.fst == 'forge' ? Number(rzpProp(lv, f.x, f.y, f.z, 'heat_level') || 0) : 0   // 2026-12-11: read as 'heat', which a forge does not have: a burning forge always looked cold, and she spent her last firestarter 'lighting it again'
    S.fuel = 0; S.inside = []
    if (S.fst == 'forge') { var fbe = lv.getBlockEntity(new $HBlockPos(f.x, f.y, f.z)), fcap = fbe ? fbe.getCapability($HCaps.ITEM_HANDLER, null).orElse(null) : null
      if (fcap) { for (let i = 0; i <= 4; i++) S.fuel += fcap.getStackInSlot(i).getCount(); for (let i = 5; i <= 9; i++) { var fs3 = fcap.getStackInSlot(i); if (!fs3.isEmpty()) S.inside.push(fs3) } } }
  }
  return (P.smithy = S)
}
var RZK_ANVIL_TIERS = [null, 'copper', '(bronze|bismuth_bronze|black_bronze)', 'wrought_iron', 'steel', 'black_steel', '(red_steel|blue_steel)']
function rzkAnvilFor(P, tier, depth, label) {   // an anvil hard enough stands at the smithy (-> null), or the next job toward one
  var S = rzkSmithy(P)
  if (S.anvil && S.anvil.tier >= tier) return null
  if (tier <= 0) return rzkRun('k_anvil_strike', { r: S.rock }, 'striking an anvil out of the bare rock', 2, [rzkTool('hammer')])
  var names = RZK_ANVIL_TIERS.slice(tier).join('|'), aw = rzkWantRe('^tfc:metal/anvil/(' + names + ')$', RZK_ANVIL_TIERS[tier].replace(/[()]/g, '').split('|')[0] + ' anvil')
  var ra = rzkSolve(P, aw, 1, depth + 1); if (!ra.ok) return rzkUp(ra, 30)
  var f = S.f, lv = P.lv, ring = rzhRing(4), site = null
  for (let i = 0; i < ring.length && !site; i++) { if (ring[i][2] < 4) continue
    var x = f.x + ring[i][0], z = f.z + ring[i][1]; if (x == S.stand.x && z == S.stand.z) continue
    for (let y = f.y + 2; y >= f.y - 2; y--) { var gid = rzpBlockId(lv, x, y, z); if (rzpOpen(gid)) continue
      if ((rzpSolidGround(gid) || /^tfc:rock\/(raw|hardened|cobble)\//.test(gid)) && !RZK_ANVILRE.test(gid) && rzpBlockId(lv, x, y + 1, z) == 'minecraft:air' && rzpBlockId(lv, x, y + 2, z) == 'minecraft:air') site = { x: x, y: y, z: z }
      break } }
  if (!site) return rzkNo('there is no clear ground by the forge to set an anvil on', 5)
  return rzkRun('k_anvil_set', { b: site, item: '~^tfc:metal/anvil/(' + names + ')$' }, 'setting the anvil down by the forge', 2, [aw])
}
function rzkSmith(P, w, rc, n, depth, label) {
  var idx = P.idx, pre = rzkPre(idx, rc), h = P.h, hammer = rzkTool('hammer')
  var S = rzkSmithy(P), at = rzkSmithyAt(P, 'working ' + label); if (at && !S.far) return at
  if (S.far) { var r0 = rzkAll(P, [[hammer, 1], [pre['in'], 1]], depth + 1); return r0.ok ? rzkUp(at, 0, r0.uses) : rzkUp(r0, 20) }   // a smithy she remembers: walked to with the piece in hand
  var fv = { x: S.f.x, y: S.f.y, z: S.f.z }
  var an = rzkAnvilFor(P, pre.tier, depth, label); if (an) return an
  var abe = P.lv.getBlockEntity(new $HBlockPos(S.anvil.x, S.anvil.y, S.anvil.z)), acap = abe ? abe.getCapability($HCaps.ITEM_HANDLER, null).orElse(null) : null
  var on = acap ? acap.getStackInSlot(0) : null, onIt = on && !on.isEmpty() && rzkTest(pre['in'], on)
  if (acap && !onIt && (!on.isEmpty() || !acap.getStackInSlot(1).isEmpty())) return rzkRun('k_anvil_clear', { a: S.anvil }, 'taking the pieces back off the anvil', 1)
  var inF = 0; (S.inside || []).forEach(s => { if (rzkTest(pre['in'], s)) inF += s.getCount() })
  var needs = rzkForgeCoal(P, S), k = Math.min(n, 4) - inF - (onIt ? 1 : 0); needs.push([hammer, 1]); if (k > 0) needs.push([pre['in'], k])
  var ra = rzkAll(P, needs, depth + 1); if (!ra.ok) return rzkUp(ra, 20)
  var fu = rzkForgeUp(P, depth); if (fu) return rzkUp(fu, 10, ra.uses)
  var smith = () => rzkRun('k_smith', { a: S.anvil, 'in': rzkWre(idx, pre['in']), recipe: rc.id }, 'hammering ' + label + ' out on the anvil', 2, ra.uses)
  if (onIt) { var oq = $HHeat.get(on); if (!oq || oq.canWork()) return smith(); return rzkRun('k_anvil_clear', { a: S.anvil }, 'taking the cooled piece off the anvil to heat it again', 1, ra.uses) }
  if (rzkHotCount(h, pre['in'], 'work') >= 1) return smith()
  if (inF < 1) return rzkRun('k_heat', { forge: fv, s: S.stand, item: rzkWre(idx, pre['in']), n: 1 }, 'laying ' + rzkLabel(idx, pre['in']) + ' in the forge to heat', 3, ra.uses)
  var ready = 0; S.inside.forEach(s => { if (!rzkTest(pre['in'], s)) return; var q = $HHeat.get(s); if (q && q.getTemperature() >= q.getWorkingTemperature() + 40) ready += s.getCount() })
  if (ready >= 1) return rzkRun('k_hot_take', { forge: fv, s: S.stand, item: rzkWre(idx, pre['in']), n: 1, need: 'work' }, 'lifting the glowing ' + rzkLabel(idx, pre['in']) + ' out of the forge', 1, ra.uses)
  return { cost: 2, step: { wait: 10, doing: 'watching the ' + rzkLabel(idx, pre['in']) + ' heat in the forge' }, chain: [], uses: ra.uses || [] }
}

function rzkSmithyAt(P, what) {   // the next job toward having a place to smith at all, or null once the rock (or anvil) and the forge's ground are known
  var S = rzkSmithy(P)
  if (S.far) return rzkRun('k_walk', { to: { x: S.far.x, z: S.far.z } }, 'walking back to the bare rock I saw, for ' + what, 6)
  if (!S.anvil && !S.rock) { var cell = rzkNextCell(P.c, P.h)
    if (!cell) return rzkNo('I found no bare hard rock under the sky near home to strike a first anvil from, with earth beside it for a forge', 5)
    var ex = rzkRun('k_explore', { to: cell }, 'looking for bare rock to strike an anvil from (none seen yet)', 14 + cell.ring * 2); ex.step.cell = cell.key; ex.step.seek = true; return ex }
  if (!S.f) return rzkNo('there is no level earth by the anvil for a forge', 5)
  return null
}
// 2026-12-11: away from the smithy she could not see her forge, took it for not built, and set out to burn ten more charcoal for
// a forge that stood lit. What she last saw of it is remembered: a built forge wants a few pieces to burn, not seven to be made of.
function rzkForgeCoal(P, S) {   // the charcoal, and the firestarter unless the forge is seen burning (she walked 90 blocks to a cold forge without one, and back for it)
  if (S.fst == 'forge') return S.heat >= 1 ? [] : [[rzkFireW, 1]]
  var pf = (P.c.places || {}).camp_forge
  if (!S.fst && S.far && pf && pf.st == 'forge') return [[rzkCharW, 4], [rzkFireW, 1]]
  return [[rzkCharW, Math.max(0, 7 - (S.layers || 0)) + 3], [rzkFireW, 1]]
}
function rzkForgeUp(P, depth) {   // the next job toward a forge that burns with charcoal in it, or null when it does
  var S = rzkSmithy(P), f = S.f, shovel = rzkTool('shovel'), fv = { x: f.x, y: f.y, gy: f.y - 1, z: f.z }
  if (S.fst == 'ground') { var rs = rzkSolve(P, shovel, 1, depth + 1); if (!rs.ok) return rzkUp(rs, 2); return rzkRun('k_pit', { k: { x: f.x, y: f.y, z: f.z } }, 'digging the hole for a forge', 2, [shovel]) }
  if (S.fst == 'hole' && S.walls.length) { var rw = rzkAll(P, [[rzkCobbleW, S.walls.length], [shovel, 1]], depth + 1); if (!rw.ok) return rzkUp(rw, 4)
    return rzkRun('k_forge_stone', { w: S.walls[0].w, s: S.walls[0].s }, 'lining the forge with stone (' + S.walls.length + ' to go)', 3, rw.uses) }
  if (S.fst == 'hole' || S.fst == 'pile') { var more = Math.max(0, 7 - S.layers), rc2 = rzkAll(P, [[rzkCharW, more + 3], [rzkFireW, 1]], depth + 1); if (!rc2.ok) return rzkUp(rc2, 6)
    return rzkRun('k_forge_light', { forge: fv, s: S.stand, more: more }, 'laying charcoal in the forge and lighting it', 4, rc2.uses) }
  if (S.fuel < 2 || S.heat < 1) { var haveC = rzkHave(P, rzkCharW)
    if (S.fuel + haveC < 2) { var rc3 = rzkSolve(P, rzkCharW, 4, depth + 1); if (!rc3.ok) return rzkUp(rc3, 6) }
    if (S.heat < 1) { var rf = rzkSolve(P, rzkFireW, 1, depth + 1); if (!rf.ok) return rzkUp(rf, 2) }
    if (haveC > 0 || S.heat < 1) return rzkRun('k_forge_feed', Object.assign({ forge: fv, s: S.stand, n: Math.max(1, Math.min(5 - S.fuel, haveC)) }, S.heat < 1 ? { relight: true } : {}), S.heat < 1 ? 'lighting the forge again' : 'feeding the forge', 2, [rzkCharW]) }
  return null
}
function rzkHotCount(h, w, need) { var n = 0; rzkStacks(h).forEach(s => { if (!rzkTest(w, s)) return; var q = $HHeat.get(s); if (q && (need == 'work' ? q.canWork() : q.canWeld())) n += s.getCount() }); return n }
function rzkWeld(P, w, rc, n, depth, label) {
  var idx = P.idx, pre = rzkPre(idx, rc), h = P.h, hammer = rzkTool('hammer')
  var S = rzkSmithy(P), at = rzkSmithyAt(P, 'welding ' + label), farWalk = at && S.far ? at : null; if (at && !farWalk) return at   // a rock she remembers is walked to last, with everything in hand
  // pieces left on the anvil by a try that was cut short come off first
  if (S.anvil) { var abe = P.lv.getBlockEntity(new $HBlockPos(S.anvil.x, S.anvil.y, S.anvil.z)), acap = abe ? abe.getCapability($HCaps.ITEM_HANDLER, null).orElse(null) : null
    if (acap && (!acap.getStackInSlot(0).isEmpty() || !acap.getStackInSlot(1).isEmpty())) return rzkRun('k_anvil_clear', { a: S.anvil }, 'taking the pieces back off the anvil', 1) }
  var same = pre.a.key == pre.b.key, parts = same ? [[pre.a, 2]] : [[pre.a, 1], [pre.b, 1]]
  var inF = wq => { var k = 0; (S.inside || []).forEach(s => { if (rzkTest(wq, s)) k += s.getCount() }); return k }
  // everything for all of it in hand before the forge is lit: a forge eats charcoal for as long as it burns
  // the charcoal first: a pit smoulders most of a day, and the rest is made while it does
  var needs = rzkForgeCoal(P, S)
  needs.push([hammer, 1], [rzkFluxW, Math.min(n, 8)])
  parts.forEach(q => { var k = q[1] * Math.min(n, 8) - inF(q[0]); if (k > 0) needs.push([q[0], k]) })
  var ra = rzkAll(P, needs, depth + 1)
  if (!ra.ok) {   // while the charcoal burns she does not stand by the pit: the anvil can be struck meanwhile (a walk and one blow)
    if (ra.step && ra.step.wait != null && rzkHave(P, hammer) >= 1 && pre.tier <= 0) {
      var pa = (P.c.places || {}).camp_anvil
      if (farWalk && pa && pa.st != 'anvil') return rzkUp(farWalk, 0, ra.uses)
      if (!farWalk && !S.anvil && S.rock) { var an0 = rzkAnvilFor(P, pre.tier, depth, label); if (an0 && an0.step && an0.step.run == 'k_anvil_strike') return rzkUp(an0, 0, ra.uses) }
    }
    return rzkUp(ra, 20) }
  if (farWalk) return rzkUp(farWalk, 0, ra.uses)
  // the anvil before the fire: striking it costs nothing, and a lit forge eats charcoal while she does anything else
  var an = rzkAnvilFor(P, pre.tier, depth, label); if (an) return rzkUp(an, 0, ra.uses)
  var fu = rzkForgeUp(P, depth); if (fu) return rzkUp(fu, 10, ra.uses)
  var fv = { x: S.f.x, y: S.f.y, z: S.f.z }
  // hot in her pack: weld. Heating: wait by the forge and lift them out as they glow. Cold: lay them in.
  var cold = null, heating = null
  parts.forEach(q => { var hot = rzkHotCount(h, q[0], 'weld'), fN = inF(q[0]); if (hot >= q[1]) return
    if (hot + fN >= q[1]) { if (!heating) heating = q } else if (!cold) cold = [q[0], q[1] - hot - fN] })
  if (cold) return rzkRun('k_heat', { forge: fv, s: S.stand, item: rzkWre(idx, cold[0]), n: cold[1] }, 'laying ' + rzkLabel(idx, cold[0]) + ' in the forge to heat', 3, ra.uses)
  if (heating) { var ready = 0
    S.inside.forEach(s => { if (!rzkTest(heating[0], s)) return; var q = $HHeat.get(s); if (q && q.getTemperature() >= q.getWeldingTemperature() + 40) ready += s.getCount() })
    var wantOut = heating[1] - rzkHotCount(h, heating[0], 'weld')
    if (ready >= wantOut) return rzkRun('k_hot_take', { forge: fv, s: S.stand, item: rzkWre(idx, heating[0]), n: wantOut, need: 'weld' }, 'lifting the glowing ' + rzkLabel(idx, heating[0]) + ' out of the forge', 1, ra.uses)
    return { cost: 2, step: { wait: 10, doing: 'watching the ' + rzkLabel(idx, heating[0]) + ' heat in the forge' }, chain: [], uses: ra.uses || [] } }
  return rzkRun('k_weld', { a: S.anvil, in1: rzkWre(idx, pre.a), in2: rzkWre(idx, pre.b) }, 'welding ' + label + ' on the anvil', 1, ra.uses)
}

// ---- the kiln: where it is and what state it is in (read from the world, so a restart or another kitsune's work is seen) ----
function rzkKilnSite(P) {   // the colony's kiln pits if it has a kiln yard, else the pit by camp (chosen once, remembered)
  var c = P.c, lv = P.lv, pl = c.places || {}
  var yard = ['kiln_pit_3', 'kiln_pit_1', 'kiln_pit_2', 'kiln_pit_4', 'kiln_pit_5'].map(k => pl[k]).filter(q => !!q)
  if (yard.length) {
    for (let i = 0; i < yard.length; i++) { var q = yard[i], id = rzpBlockId(lv, q.x, q.y, q.z); if (id == 'tfc:pit_kiln' || id == 'tfc:placed_item') return { x: Number(q.x), y: Number(q.y), z: Number(q.z), yard: true } }   // one in use first
    return { x: Number(yard[0].x), y: Number(yard[0].y), z: Number(yard[0].z), yard: true }
  }
  if (pl.camp_kiln) return { x: Number(pl.camp_kiln.x), y: Number(pl.camp_kiln.y), z: Number(pl.camp_kiln.z) }
  // 2026-12-11: a camp in a wood on bumpy ground had no level, clear spot within 14 blocks and she gave the whole job up after a minute.
  // She looks as far as 36 blocks out, nearest first; if even that fails she looks again only after two minutes (the search is not cheap).
  if (c.kilnNoneAt && P.server.tickCount - c.kilnNoneAt < 2400 && P.server.tickCount >= c.kilnNoneAt) return null
  var hm = pl.home || c.center, ring = rzhRing(36)
  var ground = (x, z) => { for (let y = hm.y + 12; y >= hm.y - 12; y--) { var id = rzpBlockId(lv, x, y, z); if (rzpSolidGround(id)) return rzpOpen(rzpBlockId(lv, x, y + 1, z)) ? y : null; if (!rzpOpen(id)) return null } return null }
  for (let i = 0; i < ring.length; i++) {
    var dx = ring[i][0], dz = ring[i][1]; if (ring[i][2] < 49) continue   // well clear of camp and the things set down there
    var x = hm.x + dx, z = hm.z + dz, gy = ground(x, z); if (gy == null) continue
    if (ground(x + 1, z) != gy || ground(x - 1, z) != gy || ground(x, z + 1) != gy || ground(x, z - 1) != gy) continue   // level, solid on all four sides
    if (!rzpSolidGround(rzpBlockId(lv, x, gy - 1, z))) continue
    if (!/^tfc:(dirt|grass|clay|clay_grass)\//.test(rzpBlockId(lv, x, gy, z))) continue   // earth she can dig with a shovel
    var bad = false
    for (let ox = -2; ox <= 2 && !bad; ox++) for (let oz = -2; oz <= 2 && !bad; oz++) for (let oy = 0; oy <= 5 && !bad; oy++) { var bid = rzpBlockId(lv, x + ox, gy + oy, z + oz); if (bid != 'minecraft:air' && RZH_BURNS.test(bid) && !/^tfc:(grass|clay_grass)\//.test(bid)) bad = true }
    for (let ox = -5; ox <= 5 && !bad; ox++) for (let oz = -5; oz <= 5 && !bad; oz++) for (let oy = -1; oy <= 2 && !bad; oy++) if (RZH_KEEPAWAY.test(rzpBlockId(lv, x + ox, gy + oy, z + oz))) bad = true
    if (bad) continue
    pl.camp_kiln = { x: x, y: gy, z: z }; c.places = pl
    try { rzcNote(P.server, P.m.name + ' picks a spot for the camp kiln at ' + [x, gy, z]) } catch (e) { }
    return { x: x, y: gy, z: z }
  }
  c.kilnNoneAt = P.server.tickCount
  return null
}
// TFC makes the straw into a pit kiln only when the hole has a solid face on each of its four sides (and solid ground under it).
// 2026-12-12, run 24: one side of the camp kiln's pit had been opened after the spot was chosen: every walk to the kiln aimed her feet at the pit's own
// depth beside it, inside its wall, and her way up a steep bank cut it open (her walks there aim at the ground beside it now, k.y+1);
// the straw went in as a loose item three times and she gave the order up. -> the open sides
function rzkKilnOpen(lv, k) {
  var out = [], sides = [[1, 0, 'west'], [-1, 0, 'east'], [0, 1, 'north'], [0, -1, 'south']]
  sides.forEach(d => { var p = new $HBlockPos(k.x + d[0], k.y, k.z + d[1]); if (!lv.getBlockState(p).isFaceSturdy(lv, p, rzhDir(d[2]))) out.push({ x: k.x + d[0], y: k.y, z: k.z + d[1] }) })
  return out
}
function rzkKilnItems(lv, k) { var out = []; try { var be = lv.getBlockEntity(new $HBlockPos(k.x, k.y, k.z)), cap = be ? be.getCapability($HCaps.ITEM_HANDLER, null).orElse(null) : null; if (cap) for (let i = 0; i < cap.getSlots(); i++) { var s = cap.getStackInSlot(i); if (!s.isEmpty()) out.push(s) } } catch (e) { } return out }
function rzkKiln(P) {   // -> { k, st: 'none' | 'ground' (not dug) | 'pit' | 'holding' | 'building' | 'burning', items: [stacks] }
  if (P.kiln) return P.kiln
  var k = rzkKilnSite(P); if (!k) return (P.kiln = { k: null, st: 'none', items: [] })
  var lv = P.lv, id = rzpBlockId(lv, k.x, k.y, k.z), st = 'ground', items = []
  if (id == 'minecraft:air') st = 'pit'
  else if (id == 'tfc:placed_item') { items = rzkKilnItems(lv, k); st = items.length ? 'holding' : 'pit' }
  else if (id == 'tfc:pit_kiln') { items = rzkKilnItems(lv, k); st = rzpBlockId(lv, k.x, k.y + 1, k.z) == 'minecraft:fire' || String(rzpProp(lv, k.x, k.y, k.z, 'stage')) == '16' ? 'burning' : 'building' }
  if (st == 'burning') { try { rzkKilnHold(lv, P.c, k) } catch (e) { console.error('[rzknow] kiln hold: ' + e) } }
  var left = null; if (st == 'burning') { try { left = Number(lv.getBlockEntity(new $HBlockPos(k.x, k.y, k.z)).getTicksLeft()) } catch (e) { left = null } }
  return (P.kiln = { k: k, st: st, items: items, left: left })
}
// A lit kiln only burns while the world round it is awake. She goes off to look for ore while it burns, so the kiln's own
// chunk is kept awake until it has burned out (the same thing rzhKeepLoaded does for the ground she walks on).
function rzkKilnHold(lv, c, k) {
  var cx = k.x >> 4, cz = k.z >> 4
  c.kilnHold = { x: k.x, y: k.y, z: k.z }
  if (!lv.getForcedChunks().contains($HChunkPos.asLong(cx, cz))) lv.setChunkForced(cx, cz, true)
}
function rzkKilnTend(server) {   // every 10 s: a kiln that is still burning stays awake; one that has burned out is let go once nobody stands by it
  var lv = server.overworld()
  Object.keys(rzcBoards).forEach(nm => rzcWith(nm, () => {
    var c = rzcGet(); if (!c || !c.kilnHold) return
    var k = c.kilnHold, cx = Number(k.x) >> 4, cz = Number(k.z) >> 4
    if (rzpBlockId(lv, Number(k.x), Number(k.y), Number(k.z)) == 'tfc:pit_kiln') { if (!lv.getForcedChunks().contains($HChunkPos.asLong(cx, cz))) lv.setChunkForced(cx, cz, true); return }
    var near = false
    Object.keys(c.members || {}).forEach(id => { var e = rzcEnt(server, id); if (e && Math.abs((Math.floor(e.getX()) >> 4) - cx) <= 2 && Math.abs((Math.floor(e.getZ()) >> 4) - cz) <= 2) near = true })
    if (near) return   // her own ground-keeping holds this chunk now; let go after she has left
    lv.setChunkForced(cx, cz, false); delete c.kilnHold
  }))
}
function rzkVessel(idx, st) {   // what a small vessel holds: { ore: {fluid: mB of ore not yet melted}, metal: fluid id, mb, molten, comp: {fluid: mB} the metals its melt is made of }
  var v = null; try { v = $HVessel.get(st) } catch (e) { } if (!v) return null
  var out = { ore: {}, metal: null, mb: 0, molten: false, comp: {} }
  try { for (let i = 0; i < v.getSlots(); i++) { var s = v.getStackInSlot(i); if (s.isEmpty()) continue; var o = idx.ore[rzhId(s)]; if (o) out.ore[o.fluid] = (out.ore[o.fluid] || 0) + o.mb * s.getCount() } } catch (e) { }
  try { var fl = v.getFluidInTank(0); if (!fl.isEmpty()) { out.metal = String($HReg.FLUIDS.getKey(fl.getFluid())); out.mb = Number(fl.getAmount()); out.molten = !!v.isMolten() } } catch (e) { }
  // the melt part by part, as the vessel itself keeps it (a mix that came out wrong is "unknown metal", but it is still so much copper and so much tin)
  try { if (out.mb > 0) { var nb = v.serializeNBT(); if (nb.contains('alloy')) { var ct = nb.getCompound('alloy').getCompound('contents'); ct.getAllKeys().forEach(key => { var id = String(key), amt = Number(ct.getDouble(id)); if (amt > 0.5) out.comp[id.replace(':', ':metal/')] = amt }) } } } catch (e) { }
  return out
}
function rzkMoldFill(st) { try { var m = $HMold.get(st); if (!m) return 0; var fl = m.getFluidInTank(0); return fl.isEmpty() ? 0 : Number(fl.getAmount()) } catch (e) { return 0 } }

// ---- what lies set down round camp (piles on the ground, chests, big vessels): the things she can walk back for ----
function rzkIs(w, id) { if (w.ids) { if (!w.idset) { w.idset = {}; w.ids.forEach(i => { w.idset[i] = 1 }) } return !!w.idset[id] } return w.re.test(id) }
function rzkMineWay(P, at) {   // a thing set down in a mine of this camp: the top of that mine's stair, else null
  var best = null, bd = 1e9, ms = P.c.mines || {}
  Object.keys(ms).forEach(k => { var t = ms[k].top; if (!t || ms[k].via || at.y > t.y - 4) return
    var d = Math.sqrt(Math.pow(at.x - t.x, 2) + Math.pow(at.z - t.z, 2)); if (d > 64 || d >= bd) return
    bd = d; best = { x: Number(t.x), y: Number(t.y) + 1, z: Number(t.z) } })
  if (!best) return null
  try { if (rzpLoaded(P.lv, at.x >> 4, at.z >> 4) && P.lv.getHeight($HHeightmap.MOTION_BLOCKING_NO_LEAVES, at.x, at.z) <= at.y + 3) return null } catch (e) { }   // it lies in the open after all
  return best
}
function rzkCache(P) {   // id -> { x, y, z, n, d } (the nearest place that holds it)
  if (P.cache) return P.cache
  var c = P.c, lv = P.lv, h = P.h, out = {}, hm = c.center, pits = {}, mem = c.cacheMem = c.cacheMem || {}
  Object.keys(c.places || {}).forEach(k => { if (/^kiln_pit_|^camp_kiln$/.test(k)) { var q = c.places[k]; pits[q.x + ',' + q.z] = 1 }
    if (k == 'camp_pit') { var q2 = c.places[k]; pits[q2.x + ',' + q2.z] = 1; pits[(q2.x + 1) + ',' + q2.z] = 1 } })   // what stands in a kiln pit is not a store
  // the camp's own land, and round each place far from camp where she has set things down (an outpost, see rzkToward)
  var spots = [], spotK = {}, addSpot = (x, z, r) => { for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) { var k0 = ((x >> 4) + dx) + ',' + ((z >> 4) + dz); if (!spotK[k0]) { spotK[k0] = 1; spots.push([(x >> 4) + dx, (z >> 4) + dz]) } } }
  addSpot(Math.floor(Number(hm.x)), Math.floor(Number(hm.z)), 3)
  ;(c.outposts || []).forEach(e => addSpot(Math.floor(Number(e.x)), Math.floor(Number(e.z)), 1))
  try {
    for (let si = 0; si < spots.length; si++) {
      var cx = spots[si][0], cz = spots[si][1], ck = cx + ',' + cz
      // 2026-12-11: a hundred blocks from camp she forgot the flux, sticks and firestarter she had set down there (the land was out of
      // sight, so the look found nothing) and went searching the hills for flux stone. What she saw at camp last is remembered.
      if (!rzpLoaded(lv, cx, cz)) { (mem[ck] || []).forEach(e => { var d0 = Math.sqrt(Math.pow(e.x - h.getX(), 2) + Math.pow(e.z - h.getZ(), 2)); if (!out[e.id] || d0 < out[e.id].d) out[e.id] = { x: Number(e.x), y: Number(e.y), z: Number(e.z), n: Number(e.n), d: d0 } }); continue }
      var seenHere = []
      var bes = lv.getChunk(cx, cz).getBlockEntities().values().toArray()
      for (let i = 0; i < bes.length; i++) {
        var be = bes[i], p = be.getBlockPos(), x = p.getX(), y = p.getY(), z = p.getZ()
        if (pits[x + ',' + z]) continue
        if (!/^tfc:(placed_item|log_pile|ceramic\/large_vessel|wood\/chest\/)/.test(rzpBlockId(lv, x, y, z))) continue
        var cap = be.getCapability($HCaps.ITEM_HANDLER, null).orElse(null); if (!cap) continue
        var d = Math.sqrt(Math.pow(x - h.getX(), 2) + Math.pow(z - h.getZ(), 2)), here = {}
        for (let s = 0; s < cap.getSlots(); s++) { var st = cap.getStackInSlot(s); if (!st.isEmpty()) { var id = rzhId(st); here[id] = (here[id] || 0) + st.getCount() } }
        Object.keys(here).forEach(id => { seenHere.push({ id: id, x: x, y: y, z: z, n: here[id] }); if (!out[id] || d < out[id].d) out[id] = { x: x, y: y, z: z, n: here[id], d: d } })
      }
      if (seenHere.length) mem[ck] = seenHere.slice(0, 80); else if (mem[ck]) delete mem[ck]
    }
  } catch (e) { console.error('[rzknow] cache: ' + e) }
  return (P.cache = out)
}
function rzkCacheFind(P, w) { var cache = rzkCache(P), best = null, bid = null; Object.keys(cache).forEach(id => { if (rzkIs(w, id) && (!best || cache[id].d < best.d)) { best = cache[id]; bid = id } }); return best ? { x: best.x, y: best.y, z: best.z, n: best.n, d: best.d, id: bid } : null }

// ---- what the recipe book says in general: how much work each thing is (worked out once), so the ways to make a thing can be
//      ranked easiest first without walking every road each time she looks ----
var RZK_BASE = { 'loose rocks': 1, shells: 1, sticks: 1, straw: 2, clay: 3, logs: 3, 'ore nuggets': 8 }   // work per piece for what lies in the world
// An alloy by pieces. Every part must have an ore a pit kiln melts. The shares are worked out in small pieces (the measure she can
// always find): the fewest pieces, at least `mb` of metal in all, every part inside its share. Bronze for a pickaxe head: 9 copper, 1 tin.
function rzkAlloyParts(idx, F, mb) {
  var parts = []
  var ok = idx.alloy[F].every(a => { var ids = Object.keys(idx.ore).filter(i => idx.ore[i].fluid == a.F && idx.ore[i].temp <= RZK.KILN_TEMP && /^tfc:ore\/(small|poor|normal|rich)_/.test(i))
    ids.sort((x, y) => (/\/small_/.test(x) ? 0 : 1) - (/\/small_/.test(y) ? 0 : 1)); if (!ids.length || !/\/small_/.test(ids[0])) return false
    var w = rzkWantRe(rzkIdsRe(ids), a.F.replace(/^.*\//, '') + ' ore nuggets'); w.wt = {}; ids.forEach(i => { w.wt[i] = idx.ore[i].mb / idx.ore[ids[0]].mb })
    parts.push({ F: a.F, min: a.min, max: a.max, oreIds: ids, oreW: w, n: 0, unit: idx.ore[ids[0]].mb }); return true })
  if (!ok || !parts.length) return null
  var u = parts[0].unit; if (parts.some(q => q.unit != u)) return null
  for (let S = Math.ceil(mb / u); S <= Math.ceil(mb / u) + 30; S++) {   // S pieces in all
    var pick = [], fit = (i, left) => { if (i == parts.length) return left == 0
      for (let n = Math.max(1, Math.ceil(parts[i].min * S - 1e-9)); n <= Math.floor(parts[i].max * S + 1e-9) && n <= left; n++) { pick[i] = n; if (fit(i + 1, left - n)) return true }
      return false }
    if (fit(0, S)) { parts.forEach((q, i) => { q.n = pick[i] }); return parts }
  }
  return null
}
function rzkAlloyMb(parts, ore) {   // unmelted ore in a vessel ({fluid: mB}): how much of the alloy it will give, 0 if the shares are off
  var tot = 0; parts.forEach(q => { tot += ore[q.F] || 0 }); if (tot <= 0) return 0
  return parts.every(q => { var sh = (ore[q.F] || 0) / tot; return sh >= q.min - 1e-6 && sh <= q.max + 1e-6 }) ? tot : 0
}
// Which pieces from her pack go into the vessel: for each part every amount its pieces can add up to, then the smallest whole
// that is enough and keeps every share. -> [[item id, count]] or null
// 2026-12-11, 23:41: the first bronze came out an ingot of unknown metal. Her vessel still held 140 of copper from the castings before
// (every piece of copper ore she holds goes into a copper melt, and what the molds do not take stays in the vessel), so nine
// copper and one tin on top of it made a mix with four parts tin in a hundred. What the vessel already holds (base: {fluid: mB})
// is part of the mix: the pieces are chosen so that the whole comes out right.
function rzkAlloyPick(idx, parts, h, mb, base) {
  base = base || {}
  var sums = parts.map(q => { var kinds = [], acc = { 0: [] }
    q.oreIds.forEach(id => { var n = rzpCount(h, '^' + id + '$'); if (n > 0) kinds.push({ id: id, mb: idx.ore[id].mb, n: Math.min(n, 32) }) })
    kinds.forEach(kd => { var nx = {}; Object.keys(acc).forEach(sm => { for (let c = 0; c <= kd.n; c++) { var t = Number(sm) + c * kd.mb; if (t > mb * 4) break; if (nx[t] == null) nx[t] = c ? acc[sm].concat([[kd.id, c]]) : acc[sm] } }); acc = nx })
    return acc })
  var best = null, bt = 1e9, cur = []
  var go = (i, tot) => { if (tot >= bt) return
    if (i == parts.length) { if (tot < mb) return; if (parts.every((q, j) => { var sh = cur[j] / tot; return sh >= q.min - 1e-6 && sh <= q.max + 1e-6 })) { bt = tot; best = add.slice() } return }
    var b0 = Number(base[parts[i].F] || 0)
    Object.keys(sums[i]).forEach(sm => { if (Number(sm) + b0 <= 0) return; add[i] = sm; cur[i] = Number(sm) + b0; go(i + 1, tot + cur[i]) }) }
  var add = []
  go(0, 0)
  if (!best) return null
  var out = []; best.forEach((sm, i) => sums[i][sm].forEach(pc => out.push(pc))); return out
}
// How many small pieces of each part to add to what the vessel already holds: the fewest that make at least `mb` with every share right. -> [n per part] or null
function rzkAlloyFit(parts, mb, base) {
  for (let S = 0; S <= 40; S++) {
    var pick = [], fit = (i, left) => {
      if (i == parts.length) { if (left) return false; var tot = 0, am = parts.map((q, j) => { var a = Number(base[q.F] || 0) + pick[j] * q.unit; tot += a; return a })
        return tot >= mb && parts.every((q, j) => { var sh = am[j] / tot; return sh >= q.min - 1e-6 && sh <= q.max + 1e-6 }) }
      for (let n = 0; n <= left; n++) { pick[i] = n; if (fit(i + 1, left - n)) return true }
      return false }
    if (fit(0, S)) return pick.slice()
  }
  return null
}
function rzkIsTool(w) {   // a tool stays in her hands through a craft (it wears, it is not used up)
  if (w.tool == null) { w.tool = false; try { w.tool = !!(w.ids && w.ids.length && w.ids.every(id => $HReg.ITEMS.getValue(new $HRL(id)).getMaxDamage() > 0)) } catch (e) { w.tool = false } }
  return w.tool
}
function rzkPre(idx, rc) {   // what a recipe takes, read from the game once; null if it can't be read
  if (rc.pre !== undefined) return rc.pre
  if (rc.kind == 'charpit') return (rc.pre = {})
  var r = rc.r, pre = null
  try {
    if (rc.kind == 'craft') {
      var ings = r.getIngredients(), groups = {}, order = [], cnt0 = 0
      ings.forEach(g => { if (g.isEmpty()) return; cnt0++; var gw = rzkWantIng(g); if (!groups[gw.key]) { groups[gw.key] = [gw, 0]; order.push(gw.key) } groups[gw.key][1]++ })
      pre = { cnt: cnt0, big: r.getWidth ? (r.getWidth() > 2 || r.getHeight() > 2) : cnt0 > 4, needs: order.map(k => groups[k]) }
    } else if (rc.kind == 'knap') {
      var kt = r.getKnappingType(), inp = kt.inputItem(), own = r.getIngredient ? r.getIngredient() : null
      pre = { kw: rzkWantIng(own && !own.isEmpty() ? own : inp.ingredient()), use: Number(kt.amountToConsume()), hold: Number(inp.count()) }
    } else if (rc.kind == 'anvil') {
      pre = { 'in': rzkWantIng(r.getInput()), tier: Number(r.getMinTier()) }
    } else if (rc.kind == 'weld') {
      pre = { a: rzkWantIng(r.getFirstInput()), b: rzkWantIng(r.getSecondInput()), tier: Number(r.getTier()) }
    } else if (rc.kind == 'heat') {
      pre = { temp: Number(r.getTemperature()), uw: rzkWantIng(r.getIngredient()) }
    } else if (rc.kind == 'cast') {
      var fi = r.getFluidIngredient(), fluids = []
      try { fi.ingredient().all().forEach(f => fluids.push(String($HReg.FLUIDS.getKey(f)))) } catch (e) { }
      pre = { mb: Number(fi.amount()), F: fluids[0] || null, moldW: rzkWantIng(r.getIngredient()), oreIds: [], pots: [], nOre: 0 }
      // small pieces from the ground and the river, and the ore a mine gives (poor, normal, rich): all of it melts. Small first: it is
      // what she can find with empty hands, and the measure the rest is counted in (a normal piece is worth 2.5 small ones).
      if (pre.F) { pre.oreIds = Object.keys(idx.ore).filter(i => idx.ore[i].fluid == pre.F && idx.ore[i].temp <= RZK.KILN_TEMP && /^tfc:ore\/(small|poor|normal|rich)_/.test(i))
        pre.oreIds.sort((a, b) => (/\/small_/.test(a) ? 0 : 1) - (/\/small_/.test(b) ? 0 : 1)) }
      if (pre.oreIds.length) { pre.oreW = rzkWantRe(rzkIdsRe(pre.oreIds), pre.F.replace(/^.*\//, '') + ' ore nuggets')
        pre.nOre = Math.ceil(pre.mb / idx.ore[pre.oreIds[0]].mb)
        pre.oreW.wt = {}; pre.oreIds.forEach(i => { pre.oreW.wt[i] = idx.ore[i].mb / idx.ore[pre.oreIds[0]].mb })
        pre.parts = [{ F: pre.F, oreIds: pre.oreIds, oreW: pre.oreW, n: pre.nOre }]
        ;[pre.moldW, rzkVesselW].forEach(fw => { var fids = rzkOutIds(idx, fw), src = Object.keys(idx.heatOf).filter(u => fids.indexOf(idx.heatOf[u].out) >= 0); if (!src.length) return
          var uw = rzkWantRe(rzkIdsRe(src), rzkNice(src[0])); pre.pots.push({ fired: fw, unfired: uw, src: src }) }) }
      // no ore melts to it, but it is mixed from metals whose ores do (bronze: copper and tin): the same casting with a mixed vessel
      if (pre.F && !pre.oreIds.length && idx.alloy[pre.F]) { var ap = rzkAlloyParts(idx, pre.F, pre.mb)
        if (ap) { pre.parts = ap; pre.alloy = true
          ;[pre.moldW, rzkVesselW].forEach(fw => { var fids = rzkOutIds(idx, fw), src = Object.keys(idx.heatOf).filter(u => fids.indexOf(idx.heatOf[u].out) >= 0); if (!src.length) return
            var uw = rzkWantRe(rzkIdsRe(src), rzkNice(src[0])); pre.pots.push({ fired: fw, unfired: uw, src: src }) }) } }
    }
  } catch (e) { pre = null }
  rc.pre = pre; return pre
}
function rzkRecCost(idx, rc, est) {   // the work one piece costs by this recipe, given est(want) = the work one piece of each thing it takes costs
  var pre = rzkPre(idx, rc), INF = RZK.INF, t = 0, e
  if (!pre) return INF
  if (rc.kind == 'craft') {
    if (!pre.cnt) return INF
    t = pre.big ? 30 : 1
    for (let i = 0; i < pre.needs.length; i++) { e = est(pre.needs[i][0]); if (e >= INF) return INF; t += e * pre.needs[i][1] }
    return t / rc.n
  }
  if (rc.kind == 'knap') { e = est(pre.kw); return e >= INF ? INF : (1 + e * Math.max(1, pre.use)) / rc.n }
  if (rc.kind == 'charpit') { e = est(rzkLogW); return e >= INF ? INF : (60 + e * 32) / rc.n }
  if (rc.kind == 'anvil') { e = est(pre['in']); return e >= INF ? INF : (150 + e) / rc.n }   // a forge, a metal anvil, heat, a run of strokes
  if (rc.kind == 'weld') { e = est(pre.a); var e2 = est(pre.b); return e >= INF || e2 >= INF ? INF : (80 + e + e2) / rc.n }   // a forge, an anvil, flux, heat
  if (rc.kind == 'heat') { if (pre.temp > RZK.KILN_TEMP) return INF; e = est(pre.uw); return e >= INF ? INF : 30 + e }   // a firing: straw, logs, a fire, most of a day
  if (rc.kind == 'cast') {
    if (!pre.F || !pre.parts) return INF
    var em = est(pre.moldW), ev = est(rzkVesselW), eo = 0
    for (let i = 0; i < pre.parts.length; i++) { var e1 = est(pre.parts[i].oreW); if (e1 >= INF) return INF; eo += e1 * pre.parts[i].n }
    return em >= INF || ev >= INF ? INF : 40 + em + ev + eo + (pre.alloy ? 10 : 0)
  }
  return INF
}
function rzkLoreStep(idx, ms) {   // a little of the working-out at a time (it is two seconds of thought in all); -> true once it is done
  if (idx.sc) return true
  var S = idx.study, t0 = Date.now(), INF = RZK.INF
  if (!S) {
    S = idx.study = { recs: [], i: 0, round: 0, j: 0, changed: 0, sc: {}, spent: 0 }
    idx.items.forEach(id => { for (let i = 0; i < RZK_RAW.length; i++) if (RZK_RAW[i].item.test(id)) { S.sc[id] = RZK_BASE[RZK_RAW[i].name] || 3; break } })
    idx.outs.forEach(o => idx.byOut[o].forEach(rc => S.recs.push(rc)))
  }
  var sc = S.sc, recs = S.recs
  while (S.i < recs.length) { rzkPre(idx, recs[S.i++]); if ((S.i & 7) == 0 && Date.now() - t0 > ms) { S.spent += Date.now() - t0; return false } }
  if (!S.round) S.round = 1
  var est = w => {   // the easiest item of a want, worked out once per round
    if (w.rAt === S.round) return w.rsc
    var ids = rzkOutIds(idx, w), m = INF
    for (let i = 0; i < ids.length; i++) { var v = sc[ids[i]]; if (v != null && v < m) m = v }
    w.rAt = S.round; w.rsc = m; return m
  }
  for (;;) {
    while (S.j < recs.length) { var rc = recs[S.j++], c = rzkRecCost(idx, rc, est); rc.sc = c
      if (c < INF && (sc[rc.out] == null || c < sc[rc.out] - 0.01)) { sc[rc.out] = c; S.changed++ }
      if ((S.j & 31) == 0 && Date.now() - t0 > ms) { S.spent += Date.now() - t0; return false } }
    if (!S.changed || S.round >= 16) break
    S.round++; S.j = 0; S.changed = 0
  }
  idx.sc = sc; idx.study = null
  console.info('[rzknow] worked out how hard ' + Object.keys(sc).length + ' things are to make from ' + recs.length + ' recipes in ' + (S.spent + Date.now() - t0) + ' ms of thought (' + S.round + ' rounds)')
  return true
}
function rzkLore(idx) { while (!rzkLoreStep(idx, 1e9)) { } return idx.sc }
function rzkWsc(idx, w) {   // how hard a want is in general: its easiest item
  if (w.sc != null) return w.sc
  var sc = rzkLore(idx), ids = rzkOutIds(idx, w), m = RZK.INF
  for (let i = 0; i < ids.length; i++) { var v = sc[ids[i]]; if (v != null && v < m) m = v }
  w.sc = m; return m
}
function rzkEst(P, w) { return rzkHave(P, w) >= 1 ? 0 : rzkWsc(P.idx, w) }
function rzkCands(P, w, ids) {   // the recipes that make it, easiest first, counting what she already holds
  var idx = P.idx; rzkLore(idx)
  if (!w.cands) { var a = []; ids.forEach(id => (idx.byOut[id] || []).forEach(rc => a.push(rc))); a.sort((p, q) => p.sc - q.sc); w.cands = a.slice(0, 200) }
  var est = x => rzkEst(P, x), out = []
  for (let i = 0; i < w.cands.length; i++) { var e = rzkRecCost(idx, w.cands[i], est); if (e < RZK.INF) out.push({ rc: w.cands[i], e: e }) }
  out.sort((p, q) => p.e - q.e)
  return out
}
// ---- the planner: what is the next small job toward holding n of w? ----
// -> { ok: true } | { cost, step: { run, vars, doing } | { wait, doing } | { now: fn, doing }, chain: [labels], uses: [wants] } | { cost: INF, why, rank }
//    cost: the whole road, not the first step.  uses: the wants on this road that something she holds already serves (the rest of her pack is spare).
function rzkRun(skill, vars, doing, cost, uses) { return { cost: cost || 1, step: { run: skill, vars: vars, doing: doing }, chain: [], uses: uses || [] } }
function rzkNo(why, rank) { return { cost: RZK.INF, why: why, rank: rank || 0 } }   // rank: how much the reason tells (the best one is what she says)
function rzkUp(r, add, uses) {   // a copy: results are remembered and shared, never changed in place
  return r.ok || r.cost >= RZK.INF ? r : { cost: r.cost + (add || 0), step: r.step, chain: r.chain || [], uses: uses && uses.length ? (r.uses || []).concat(uses) : (r.uses || []), now: r.now }
}
function rzkFirst(r) { if (r && r.step) r.step.urgent = true; return r }   // a step that will not keep (metal about to be poured): done before the other needs
function rzkAll(P, needs, depth) {   // every need: the cost of all of it, and the first job that can be done now (waiting on one does not stop work on the next)
  var first = null, waiting = null, urgent = null, fetch = null, total = 0, uses = []
  for (let i = 0; i < needs.length; i++) {
    var r = rzkSolve(P, needs[i][0], needs[i][1], depth)
    if (r.ok) { uses.push(needs[i][0]); continue }
    if (r.cost >= RZK.INF) return r
    total += r.cost
    if (r.uses && r.uses.length) uses = uses.concat(r.uses)
    // 2026-12-11: with nine pack slots she fetched the flux, charcoal and hammer for a weld before the second ingot was cast, ran out of
    // room, set them down and fetched them again, round and round. A thing that only has to be picked up from where it was set down
    // is picked up last, when everything that must be made, gathered or waited for is done.
    if (r.step.urgent) { if (!urgent) urgent = r } else if (r.step.wait != null) { if (!waiting) waiting = r } else if (r.step.run == 'k_fetch' && (!r.chain || r.chain.length <= 1)) { if (!fetch) fetch = r } else if (!first) first = r
  }
  var pick = urgent || first || waiting || fetch
  return pick ? { cost: total, step: pick.step, chain: pick.chain || [], uses: uses, now: pick.now || uses } : { ok: true, cost: 0, uses: uses }
}
// 2026-12-11: the mine feeds the forge. A copper anvil is fourteen ingots, about a hundred and forty small pieces' worth of ore. She
// spent three hours walking the country for pieces lying on the ground and washing river gravel 260 blocks from camp, with a copper
// pickaxe at home and the place of a vein known. When a making wants ore by the dozen and she knows where a vein lies (a working of
// this camp with ore still in it, or a place where its small pieces lay), she goes and mines it: the mine order itself, run inside
// the making (RZO_VERBS.make below), until enough is home.
// 2026-12-15, Job 5: five copper nuggets short of her last two bronze ingots, Akane walked the country for a whole day looking for
// nuggets on the ground and gave up, with eight places known where copper lay on the ground over a vein. A mine was only thought of
// for a dozen pieces or more. A player who knows where a vein lies digs there before wandering: when the only other way is a search
// (onlySearch), a known vein is mined for any amount.
function rzkMineIt(P, w, ids, need, label, depth, onlySearch) {
  // 2026-12-15, Job 5: her copper mine ended because a walk home for logs failed (the gorge below camp), and from then on the whole
  // making order would not mine again: she went back to looking for nuggets on the ground, with the stair standing 12 down. A player
  // whose trip went wrong goes back to the mine; twice gone wrong in one order, she gets the ore another way.
  var od = P.m && P.m.order; if (!od || od.verb != 'make' || od.sub || (od.subNo && (od.subFails == null ? 1 : od.subFails) >= 2) || (od.subDone || 0) >= 6) return null
  if (typeof RZM_ORES == 'undefined' || typeof rzmSign == 'undefined') return null
  var ore = null; Object.keys(RZM_ORES).forEach(lb => { var re = new RegExp('^tfc:ore/(?:small_|poor_|normal_|rich_)?(?:' + RZM_ORES[lb] + ')$'); if (!ore && ids.some(i => re.test(i))) ore = lb })
  if (!ore) return null
  var open = false, openM = null; Object.keys(P.c.mines || {}).forEach(k => { var q = P.c.mines[k]; if (String(q.ore) == ore && q.state != 'abandoned' && q.state != 'worked out') { open = true; if (q.level && !openM) openM = q } })
  // 2026-12-11: with her own copper mine standing open sixty blocks from camp, she walked 317 blocks to wash river gravel for the
  // copper for one ingot, because a mine was only thought of for a dozen pieces or more. A mine that is already dug down to its ore
  // is the nearest ore there is: she goes back in for any amount, and brings a fair load while she is there.
  if (need < 12 && !openM && !onlySearch) return null
  if (!open && !rzmSign(P.c, P.h, RZM_ORES[ore]) && !Object.keys(P.c.known || {}).some(kk => new RegExp('^ore nugget: (' + RZM_ORES[ore] + ')$').test(kk))) return null
  var pk = rzkTool('pickaxe'), pr = rzkSolve(P, pk, 1, depth + 1)
  if (!pr.ok) return rzkUp(pr, 12)   // her pickaxe first
  if (openM) { var od0 = Math.sqrt(Math.pow(P.h.getX() - openM.top.x, 2) + Math.pow(P.h.getZ() - openM.top.z, 2))
    return { cost: 4 + need / 4 + od0 / 40, step: { sub: 'mine', what: ore, back: true, enough: Math.ceil(Math.max(need, 24) / 1.5), doing: 'going back into the ' + ore + ' mine for ore' }, chain: [], uses: [pk] } }
  return { cost: 14 + need / 4, step: { sub: 'mine', what: ore, enough: Math.ceil(Math.max(need, need < 12 ? 24 : 60) / 1.5), doing: 'going to mine ' + ore + ' ore (' + Math.round(need) + ' small pieces\' worth is more than the ground gives)' }, chain: [], uses: [pk] }
}
function rzkSubStart(ctx, sp) {
  var o = ctx.o, V = RZO_VERBS[sp.sub]
  var so = { id: o.id + 's' + ((o.subDone || 0) + 1), verb: sp.sub, args: { what: sp.what, enough: sp.enough, here: false }, text: sp.sub + ' ' + sp.what, by: o.by, byId: o.byId, at: null, state: 'active', given: ctx.server.tickCount, n: 0 }
  var sctx = rzoCtx(ctx.server, ctx.k, so), no = null
  try { no = V.check ? V.check(sctx) : null } catch (e) { no = 'something went wrong (' + e + ')' }
  if (no) { o.subNo = String(no); o.subFails = 2; return { wait: 2 } }   // the mine order itself says no: no use asking again
  o.sub = so; o.leaf = null
  ctx.say(sp.back ? 'My ' + sp.what + ' mine is the nearest ' + sp.what + ' there is. I\'ll go back in for it.' : 'That is more ' + sp.what + ' than I will find lying about. I\'ll mine it.')
  if (V.start) { try { V.start(sctx) } catch (e) { } }
  return { wait: 2 }
}
function rzkSubStep(ctx, res) {   // -> what the order driver takes, or null when the mining is over and the making goes on
  var o = ctx.o, so = o.sub, V = RZO_VERBS[so.verb], sctx = rzoCtx(ctx.server, ctx.k, so)
  var out = V.step(sctx, res)
  if (!out) return { wait: 2 }
  if (out.done != null || out.blocked != null) {
    o.sub = null; o.subDone = (o.subDone || 0) + 1; o.leaf = null
    if (out.blocked != null) { o.subFails = (o.subFails != null ? o.subFails : (o.subNo != null ? 1 : 0)) + 1; o.subNo = String(out.blocked)
      ctx.say('The mine will not serve: ' + out.blocked + '. ' + (o.subFails >= 2 ? 'I\'ll get the ore another way.' : 'I\'ll go back to it.')) } else if (out.done) ctx.say(out.done)
    return null
  }
  return out
}
function rzkSolve(P, w, n, depth) {   // rzkSolve1, and the step it comes back with is marked with the want it is for (see the look ahead in rzkToward)
  var r = rzkSolve1(P, w, n, depth)
  if (r && r.step && r.step.forKey == null) { r.step.forKey = String(w.key); r.step.forN = n }
  return r
}
function rzkSolve1(P, w, n, depth) {
  var h = P.h, idx = P.idx, have = rzkHave(P, w)
  if (have >= n) return { ok: true, cost: 0 }
  var mk = w.key + '#' + n
  if (P.memo[mk]) return P.memo[mk]
  if (depth > 12 || P.stack[w.key]) { P.cutLog.push(P.stack[w.key] ? w.key : '#'); return rzkNo('I go round in circles trying to make ' + rzkLabel(idx, w), -1) }
  if (P.nodes > 600) { if (!P.tired) { P.tired = true; console.info('[rzknow] lost the thread after ' + P.nodes + ' wants (' + rzkLabel(idx, w) + ')') } P.cutLog.push('#'); return rzkNo('I lost the thread thinking about how to make ' + rzkA(rzkLabel(idx, w)), 9) }
  P.stack[w.key] = true; P.nodes++
  var label = rzkLabel(idx, w), ids = rzkOutIds(idx, w), best = null, whyNot = null, whyRank = -9, cut0 = P.cutLog.length
  var take = r => { if (!r) return; if (r.cost >= RZK.INF) { if ((r.rank || 0) > whyRank) { whyNot = r.why; whyRank = r.rank || 0 } return } if (!best || r.cost < best.cost) best = r }
  // a. it is on its way: fired in the kiln, or lying in the burned-out pit
  var kl = rzkKiln(P)
  if (kl.items.length && (kl.st == 'burning' || kl.st == 'holding' || kl.st == 'building')) {
    var yields = kl.items.some(s => { var ho = idx.heatOf[rzhId(s)]; return rzkTest(w, s) || (ho && ids.indexOf(ho.out) >= 0) })
    if (yields) take(kl.st == 'holding' ? rzkRun('k_kiln_take', { k: kl.k }, 'taking the fired pottery out of the kiln', 1)
      : kl.st == 'burning' ? { cost: 2, step: { wait: 100, doing: 'waiting for the kiln to burn out (' + label + ' is in it)', at: { x: kl.k.x, z: kl.k.z } }, chain: [], uses: [] } : rzkKilnFire(P, depth, []))
  }
  // b. she set it down at camp earlier, or the colony has it in store
  if (!best) { var cs = rzkCacheFind(P, w)
    if (cs) { var via = rzkMineWay(P, cs)
      take(rzkRun('k_fetch', Object.assign({ at: { x: cs.x, y: cs.y, z: cs.z }, item: '~' + rzkIdsRe([cs.id]), n: Math.max(1, Math.ceil(Math.min(n - have, cs.n))) }, via ? { via: via } : {}), 'fetching ' + label + (via ? ' from where it was set down in the old mine' : ' from where it was set down'), 1 + cs.d / 40 + (via ? 1 : 0))) } }
  // c. it lies in the world
  //    2026-12-11: with river gravel in sight and a clay pan in her hands she still walked off to look for nuggets nobody had seen (and
  //    swam into trouble). A place she knows beats a search for one she does not: she only goes looking when no known source will do.
  if (!best) { var found = [], seeks = []
    RZK_RAW.forEach(raw => { var rids = ids.filter(i => raw.item.test(i)); if (!rids.length) return; var rr = rzkRaw(P, w, raw, rids, n - have, depth, label); if (rr) (rr.seek ? seeks : found).push(rr) })
    if (ids.length && /^tfc:ore\//.test(ids[0])) { var mr = rzkMineIt(P, w, ids, n - have, label, depth, !found.some(f => f.cost < RZK.INF)); if (mr) found.push(mr) }
    found.forEach(take); if (!best) seeks.forEach(take) }
  // d. a recipe makes it. The ways are ranked easiest first, by what the recipe book says in general and what she already
  //    holds; the first one that can be done here and now is her way (so she never walks every road to compare them).
  //    2026-12-11: for the forge's stone lining she went looking for loose rock of a kind nobody had seen (the first cobblestone in
  //    the book) with 48 places noted where the local rock lies. A way that starts with a search is only taken when no way that
  //    starts from something she knows turns up among the next ones.
  //    THE WAY SHE CHOSE (2026-12-11, 23:08): forty minutes into an unattended run she had gone from a copper pickaxe head to a bismuth
  //    bronze one (zinc 84 blocks off, then 152, bismuth 140) to a black bronze one (silver, 87 the other way), a hundred blocks at a
  //    time, because each look at her situation picked afresh whichever way looked a little shorter from where she stood. A player
  //    who has started on a way keeps to it. The way she took last time for this same want is looked at first; while it can still
  //    be done at all (even if its next step is a search), another way only replaces it if it is clearly shorter (under six tenths of it).
  if (!best) { var cands = rzkCands(P, w, ids), seekR = null, seekE = 0, bestRc = null, keptId = P.way ? P.way[w.key] : null, rrK = null
    if (keptId) { var kc = null; for (let i = 0; i < cands.length; i++) if (cands[i].rc.id == keptId) { kc = cands[i]; break }
      if (kc) { rrK = rzkRecipe(P, w, kc.rc, n - have, depth, label); if (!rrK || rrK.ok || rrK.cost >= RZK.INF || !rrK.step) rrK = null } }
    for (let i = 0; i < cands.length && i < (seekR ? 24 : 6) && !best; i++) {
      // 2026-12-11: at a camp where nothing was known yet, a stick (none seen) had her think through every metal shovel, saw and anvil in the
      // book for a way that started from something she knew, 600 wants deep, until she lost the thread. Past a way that starts with a
      // search she only looks at ways of the same kind (the same recipe with another rock or wood), never at roads the book calls longer.
      if (seekR && cands[i].e > seekE * 1.25 + 2) break
      var rr2 = rzkRecipe(P, w, cands[i].rc, n - have, depth, label)
      if (rr2 && !rr2.ok && rr2.cost < RZK.INF && rr2.step && rr2.step.seek) { if (!seekR) { seekR = rr2; seekE = cands[i].e } continue }   // the first such way, as the book lists them: at a new camp, where every way starts with a search, a cheaper-looking search for an anvil rock beat casting the pickaxe head (2026-12-11)
      // 2026-12-11: three copper nuggets short of a cast pickaxe head, she set out to build a copper anvil to hammer one instead (fourteen
      // ingots, and its first step, felling a tree, was something she knew). A known first step only beats a search when the whole way
      // is not much longer than the way with the search in it.
      if (seekR && rr2 && rr2.cost < RZK.INF && rr2.cost > seekR.cost + 10) continue
      take(rr2); if (best) bestRc = cands[i].rc.id }
    if (!best && seekR) take(seekR)
    if (rrK && bestRc != keptId && (!best || best.cost > 0.6 * rrK.cost)) { best = rrK; bestRc = keptId }
    if (P.way && best && bestRc) P.way[w.key] = bestRc }
  delete P.stack[w.key]
  var res = best || rzkNo(whyNot && whyRank > 0 ? whyNot : 'I don\'t know how to get ' + rzkA(label), Math.max(0, whyRank))
  if (best) res = { cost: best.cost, step: best.step, chain: [label].concat(best.chain || []), uses: have > 0 ? (best.uses || []).concat([w]) : (best.uses || []), now: best.now ? (have > 0 ? best.now.concat([w]) : best.now) : null }
  // an answer that was cut short because it led back to something she is already working out is only true here: not remembered
  var cutShort = false
  for (let i = cut0; i < P.cutLog.length; i++) if (P.cutLog[i] == '#' || P.stack[P.cutLog[i]]) { cutShort = true; break }
  if (!cutShort) P.memo[mk] = res
  return res
}
function rzkRaw(P, w, raw, ids, n, depth, label) {
  var c = P.c, h = P.h, blockRe = raw.blocks(ids), toolRe = raw.tool ? RZK_TOOLS[raw.tool] : null, uses = []
  var wk = raw.name + '|' + blockRe, spot = P.whereMemo[wk]; if (spot === undefined) spot = P.whereMemo[wk] = rzkWhere(c, h, raw, blockRe)
  if (raw.pan && !spot) return rzkNo('I have seen no ' + label + ' on the ground and no ore gravel in a river bed', 2)   // she does not go looking for gravel on its own: she notes it while she looks for the rest
  if (toolRe) { var tw = rzkTool(raw.tool), tr = rzkSolve(P, tw, 1, depth + 1); if (!tr.ok) return rzkUp(tr, raw.pan ? 8 : 2); uses.push(tw) }
  var nb = Math.max(1, Math.ceil(n / raw.per))
  if (spot) {
    var leaf = raw.tree ? rzkRun('k_fell', { at: spot, re: blockRe }, 'felling a tree for ' + label, 3 + spot.d / 40, uses)
      : raw.pan ? rzkRun('k_pan', { at: spot, re: blockRe, n: Math.min(nb + 4, 16), keep: rzkIdsRe(ids), want: rzkHave(P, w) + n }, 'panning river gravel for ' + label + (spot.d > 30 ? ' (' + Math.round(spot.d) + ' blocks away)' : ''), 6 + spot.d / 40 + nb, uses)
      : rzkRun('k_gather', Object.assign({ at: spot, re: blockRe, n: Math.min(nb, 16), r: 20, keep: ids.length ? rzkIdsRe(ids) : '.' }, toolRe ? { tool: '~' + toolRe } : {}), 'gathering ' + label + (spot.d > 30 ? ' (' + Math.round(spot.d) + ' blocks away)' : ''), 2 + spot.d / 40, uses)
    leaf.step.raw = raw.name; leaf.step.at = spot
    return leaf
  }
  var cell = rzkNextCell(c, h)
  if (!cell) return rzkNo('I looked everywhere within ' + RZK.RINGS * RZK.GRID + ' blocks of home and found no ' + label, 5)
  var ex = rzkRun('k_explore', { to: cell }, 'looking for ' + label + ' (none seen yet)', 12 + cell.ring * (raw.far || 2), uses)
  ex.step.cell = cell.key; ex.seek = true; ex.step.seek = true; ex.step.want = ids.length ? rzkIdsRe(ids) : null
  return ex
}
var rzkToolWants = {}
function rzkTool(kind) { return rzkToolWants[kind] || (rzkToolWants[kind] = rzkWantRe(RZK_TOOLS[kind], kind)) }
function rzkRecipe(P, w, rc, n, depth, label) {
  var idx = P.idx, r = rc.r, batches = Math.max(1, Math.ceil(n / rc.n)), needs = [], pre = rzkPre(idx, rc)
  if (!pre) return rzkNo('I can\'t read how ' + label + ' is made')
  if (rc.kind == 'charpit') return rzkCharcoal(P, n, depth, label)
  if (rc.kind == 'weld') return rzkWeld(P, w, rc, n, depth, label)
  if (rc.kind == 'anvil') return rzkSmith(P, w, rc, n, depth, label)
  if (rc.kind == 'craft') {
    if (!pre.cnt) return rzkNo('nothing goes into it')
    var bn = pre.big ? rzkBench(P) : null
    if (bn && !bn.at) {   // 2026-12-11: she used to stop here ("needs a workbench, and I have none within reach"); now she makes one and sets it by camp
      if (RZK_BENCH.test(rc.out)) return rzkNo('a workbench that needs a workbench', 0)
      if (!bn.site) return rzkNo(label + ' needs a workbench, and I found no clear ground by camp to set one on', 3)
      var rb = rzkSolve(P, rzkBenchW, 1, depth + 1); if (!rb.ok) return rb.cost >= RZK.INF ? rzkNo(label + ' needs a workbench, and I can\'t make one (' + (rb.why || '?') + ')', 3) : rzkUp(rb, 3)
      return rzkRun('k_bench_set', { b: bn.site, item: '~' + RZK_BENCH.source }, 'setting a workbench down by camp', 2, [rzkBenchW])
    }
    pre.needs.forEach(g => needs.push([g[0], rzkIsTool(g[0]) ? g[1] : g[1] * batches]))   // 2026-12-11: 12 supports are two rounds with ONE saw; she went off to make a second saw
    var ra = rzkAll(P, needs, depth + 1); if (!ra.ok) return rzkUp(ra, 1)
    if (bn) return rzkRun('k_craft_at', { b: bn.at, recipe: rc.id, times: batches }, 'putting together ' + rzkNice(rc.out) + ' at the workbench', 2, ra.uses)
    return rzkRun('k_craft', { recipe: rc.id, times: batches }, 'putting together ' + rzkNice(rc.out), 1, ra.uses)
  }
  if (rc.kind == 'knap') {
    var kw = pre.kw, use = pre.use, hold = pre.hold
    var rk = rzkSolve(P, kw, use * batches + Math.max(0, hold - use), depth + 1); if (!rk.ok) return rzkUp(rk, 1)
    return rzkRun('k_craft', { recipe: rc.id, times: batches }, 'knapping ' + rzkNice(rc.out), 1, [kw])
  }
  if (rc.kind == 'heat') {
    if (pre.temp > RZK.KILN_TEMP) return rzkNo(label + ' needs more heat than a pit kiln gives', 1)
    var uw = pre.uw
    var ru = rzkSolve(P, uw, batches, depth + 1); if (!ru.ok) return rzkUp(ru, 18)   // a firing is a long job: straw, logs, a fire, most of a day
    return rzkUp(rzkKilnFire(P, depth, uw.ids), 8, [uw])
  }
  if (rc.kind == 'cast') return rzkCast(P, w, rc, depth, label, n)
  return rzkNo('I don\'t know that craft yet')
}
// Loading and lighting the kiln with what she carries (ids = what must go in; any other unfired pottery she holds goes in too).
var rzkStrawW = rzkWantRe('^tfc:straw$', 'straw'), rzkLogW = rzkWantRe('^tfc:wood/log/', 'logs'), rzkFireW = rzkWantRe('^tfc:firestarter$', 'firestarter')
function rzkKilnFire(P, depth, ids) {
  var kl = rzkKiln(P), h = P.h, idx = P.idx
  if (!kl.k) return rzkNo('I can\'t find level, open ground within 36 blocks of home for a kiln, clear of anything that burns', 4)
  if (kl.st == 'burning') return { cost: 4, step: { wait: 100, doing: 'waiting for the kiln to burn out before I can use it', at: { x: kl.k.x, z: kl.k.z } }, chain: [], uses: [] }
  if (!kl.k.yard && (kl.st == 'pit' || kl.st == 'holding') && rzkKilnOpen(P.lv, kl.k).length) {   // as a player would: a pit that will not hold a kiln is emptied and a new one dug where the ground is level
    if (kl.items.length) return rzkRun('k_kiln_take', { k: kl.k }, 'taking the pottery back out of a kiln pit with an open side', 1)
    delete P.c.places.camp_kiln; P.kiln = null
    try { rzcNote(P.server, P.m.name + ' gives up the kiln pit at ' + [kl.k.x, kl.k.y, kl.k.z] + ': a side of it is open, and a kiln will not form') } catch (e) { }
    return rzkKilnFire(P, depth, ids)
  }
  if (kl.st == 'holding' && !kl.items.some(s => /unfired/.test(rzhId(s)) || rzkVessel(idx, s))) return rzkRun('k_kiln_take', { k: kl.k }, 'emptying the kiln pit', 1)
  var load = {}; ids.forEach(i => { load[i] = 1 })
  rzkStacks(h).forEach(s => { if (s.isEmpty()) return; var id = rzhId(s), ho = idx.heatOf[id]; if (ho && (/^tfc:ceramic\//.test(ho.out) || /^tfc:ceramic\/unfired_/.test(id)) && ho.temp <= RZK.KILN_TEMP) load[id] = 1 })   // unfired_: a pan comes out as tfc:pan/empty
  var lre = rzkIdsRe(Object.keys(load)), extra = [rzkWantRe(lre)]
  if (kl.st == 'ground') extra.push(rzkTool('shovel'))   // the pit is still to dig: the shovel stays with her
  var ra = rzkAll(P, [[rzkStrawW, 8], [rzkLogW, 8], [rzkFireW, 1]], depth + 1); if (!ra.ok) return rzkUp(ra, 0, extra)
  extra = extra.concat(ra.uses || [])
  if (kl.st == 'ground') { var sh = rzkSolve(P, rzkTool('shovel'), 1, depth + 1); if (!sh.ok) return rzkUp(sh, 0, extra); return rzkRun('k_pit', { k: kl.k }, 'digging the kiln pit', 1, extra) }
  return rzkRun('k_kiln_fire', { k: kl.k, items: lre, items_t: '~' + lre }, 'loading and lighting the pit kiln', 2, extra)
}
// A pan is clay too: if the ore will have to be washed out of a river (none known on the ground, gravel seen), it is shaped
// before the first firing, so one fire does for mold, vessel and pan.
var rzkPanPot = null
function rzkPanAhead(P, pre) {
  if (rzkHave(P, pre.oreW) >= pre.nOre) return null
  var ground = RZK_RAW.filter(q => q.name == 'ore nuggets')[0], gravel = RZK_RAW.filter(q => q.pan)[0]; if (!ground || !gravel) return null
  if (rzkWhere(P.c, P.h, ground, ground.blocks(pre.oreIds)) || !rzkWhere(P.c, P.h, gravel, gravel.blocks(pre.oreIds))) return null
  if (!rzkPanPot) rzkPanPot = { fired: rzkTool('pan'), unfired: rzkWantRe('^tfc:ceramic/unfired_pan$', 'unfired pan'), src: ['tfc:ceramic/unfired_pan'] }
  return rzkPanPot
}
// A casting: a fired mold and enough molten metal, poured the moment the kiln opens.
var rzkVesselW = rzkWantRe('^tfc:ceramic/vessel$', 'small vessel')
function rzkCast(P, w, rc, depth, label, n) {
  var idx = P.idx, h = P.h, r = rc.r
  if (!rzkPre(idx, rc)) return rzkNo('I can\'t read how ' + label + ' is cast')
  var mb = rc.pre.mb, F = rc.pre.F, moldW = rc.pre.moldW, oreIds = rc.pre.oreIds, oreW = rc.pre.oreW
  if (!F) return rzkNo('I can\'t tell what metal ' + label + ' is cast from')
  var metal = F.replace(/^.*\//, '')
  var parts = rc.pre.parts
  if (!parts) return rzkNo('I know no ore that melts to ' + metal + ' in a pit kiln' + (idx.alloy[F] ? ', and no way to mix it from ores that do' : ''), 1)
  // what a vessel's load will give of this metal. For a mix, metal already in the vessel counts as its part; any other metal in it spoils the mix
  var mixOf = v => { var mix = {}; Object.keys(v.ore).forEach(f => { mix[f] = v.ore[f] }); if (v.metal && v.mb && v.metal != F) { var cm = {}; if (v.comp && Object.keys(v.comp).length) Object.keys(v.comp).forEach(f => { cm[f] = v.comp[f] }); else cm[v.metal] = v.mb
      if (Object.keys(cm).some(f => !parts.some(q => q.F == f))) return null
      Object.keys(cm).forEach(f => { mix[f] = (mix[f] || 0) + cm[f] }) }
    return mix }   // the alloy itself in the vessel is left out: the game sets it aside and looks at the rest (TFC's Alloy.matches)
  var oreIn = v => { if (parts.length == 1) return v.ore[F] || 0; var mx = mixOf(v); return mx ? rzkAlloyMb(parts, mx) : 0 }
  var moldRe = rzkIdsRe(moldW.ids), headRe = rzkIdsRe([rc.out]), pourVars = { mold_t: '~' + moldRe, head: headRe }
  var mine = [moldW, rzkVesselW].concat(parts.map(q => q.oreW)).concat(rc.pre.pots.map(q => q.unfired))   // all of this is hers to keep while the casting is in hand
  var out = x => rzkUp(x, 0, mine)
  var stacks = rzkStacks(h), kl = rzkKiln(P)
  // the mold already holds the metal: wait for it to cool and knock it out
  if (stacks.some(s => rzkTest(moldW, s) && rzkMoldFill(s) >= mb)) return rzkRun('k_pour', Object.assign({ k: kl.k || { x: Math.floor(h.getX()), y: Math.floor(h.getY()), z: Math.floor(h.getZ()) + 1 } }, pourVars), 'letting the ' + label + ' cool in its mold', 1, mine)
  // the melt is in the kiln, or hot in her hands: stay with it and pour
  var loaded = s => { if (s.isEmpty() || rzhId(s) != 'tfc:ceramic/vessel') return false; var vi0 = rzkVessel(idx, s); return !!(vi0 && (vi0.mb || Object.keys(vi0.ore).length)) }
  var inKiln = kl.items.some(loaded), held = null   // a vessel with the ore in it; an empty one fresh from its own firing is not a melt
  stacks.forEach(s => { if (!s.isEmpty() && rzhId(s) == 'tfc:ceramic/vessel') { var vi = rzkVessel(idx, s); if (vi && (vi.mb || Object.keys(vi.ore).length)) held = vi } })
  var haveMold = rzkHave(P, moldW) >= 1
  // 2026-12-11: her first bronze went wrong and left 140 of unknown metal cold in her vessel. A wrong mix made of the right metals is
  // put right by what goes in next (mixOf counts its parts). A vessel that holds a metal this casting cannot use at all: a good metal,
  // an ingot's worth or more, is first cast into ingots (nothing wasted); what is left, or a spoiled mix, cannot be got out cold, and
  // a player throws such a vessel away and shapes a new one. So does she.
  var foul = v => !!(v && v.metal && v.mb > 0 && v.metal != F && !mixOf(v))
  if (!inKiln && foul(held) && held.mb >= 100 && !/unknown/.test(held.metal)) {
    var iw = rzkWantRe('^' + String(held.metal).replace('metal/', 'metal/ingot/') + '$', String(held.metal).replace(/^.*\//, '').replace(/_/g, ' ') + ' ingot')
    var ri = rzkSolve(P, iw, rzkHave(P, iw) + 1, depth + 1); if (ri && !ri.ok && ri.cost < RZK.INF) return out(rzkUp(ri, 5))
  }
  if (!inKiln && foul(held)) return { cost: 2, chain: [], uses: mine, step: { doing: 'throwing away a vessel spoiled with ' + String(held.metal).replace(/^.*\//, '').replace(/_/g, ' ') + ' metal', now: () => {
    var tossed = false, toss = st0 => { var ie = new $HItemEntity(h.level, h.getX(), h.getY() + 0.3, h.getZ(), st0.copy()); ie.setNeverPickUp(); h.level.addFreshEntity(ie); st0.shrink(st0.getCount()); tossed = true }
    rzkStacks(h).forEach(st0 => { if (!tossed && !st0.isEmpty() && rzhId(st0) == 'tfc:ceramic/vessel' && foul(rzkVessel(idx, st0))) toss(st0) })
    if (!tossed) throw 'I found no spoiled vessel after all'
  } } }
  if (inKiln && (kl.st == 'burning' || kl.st == 'holding')) {
    if (!haveMold) { var rm0 = rzkSolve(P, moldW, 1, depth + 1); if (!rm0.ok && rm0.cost < RZK.INF && rm0.step.wait == null) return out(rm0) }
    // 2026-12-11: she stood by the kiln for the whole melt with a charcoal pit still to build. A melt takes minutes: she works on
    // at whatever else the job needs and is back at the kiln before it opens. Once it is near, the pour comes before all else.
    if (kl.st == 'burning' && kl.left != null && kl.left > 1500) return { cost: 3, step: { wait: 100, doing: 'waiting for the kiln to melt the ' + metal, at: { x: kl.k.x, z: kl.k.z }, left: kl.left }, chain: [], uses: mine }
    return rzkFirst(rzkRun('k_pour', Object.assign({ k: kl.k }, pourVars), 'waiting by the kiln to pour the ' + metal, 1, mine))
  }
  if (held && held.metal == F && held.mb >= mb && held.molten && haveMold) return rzkFirst(rzkRun('k_pour', Object.assign({ k: kl.k }, pourVars), 'pouring the ' + metal, 1, mine))
  // both pieces of pottery are shaped before either is fired, so one fire does for both
  // 2026-12-11: more than one wanted (ingots for an anvil): up to three molds and three castings' worth of ore go into one melt,
  // since mold and vessel cool together and one mold takes one pour. Three molds and the vessel fill the kiln's four places.
  var unfired = [], panPot = null, kb = Math.max(1, Math.min(n || 1, 3))
  parts.some(q => !!(panPot = rzkPanAhead(P, { oreW: q.oreW, nOre: q.n * kb, oreIds: q.oreIds })))
  if (panPot) kb = Math.min(kb, 2)
  if (panPot) mine = mine.concat([panPot.fired, panPot.unfired])
  rc.pre.pots.concat(panPot ? [panPot] : []).forEach(q => { var wantN = q.fired === moldW ? kb : 1
    var done = rzkHave(P, q.fired) + kl.items.filter(s => q.src.indexOf(rzhId(s)) >= 0 || rzkTest(q.fired, s)).length
    var setDown = rzkCacheFind(P, q.fired); if (setDown) done += setDown.n   // 2026-12-11: her vessel waited at camp and she shaped a second one
    if (done + rzkHave(P, q.unfired) >= wantN) return; unfired.push([q.unfired, wantN - done]) })
  if (unfired.length && !(held && (held.mb >= mb || oreIn(held) >= mb))) { var ru = rzkAll(P, unfired, depth + 1); if (!ru.ok) return out(rzkUp(ru, 40)) }
  // a vessel that holds the ore (or a melt that went cold): into the kiln with it, mold in the pack
  if (held && ((held.metal == F && held.mb >= mb) || oreIn(held) + (held.metal == F ? held.mb : 0) >= mb)) {
    // 2026-12-12, run nineteen: a full pack by the kiln. To make room for its logs she set down the mold and the vessel of ore, then
    // fetched both straight back before the logs, nine times over, and gave up. A player leaves the mold at camp until the kiln opens
    // (the pour above fetches it while the metal melts), and never puts down the vessel she is about to fire to fetch its own fuel.
    if (!(rzkHave(P, moldW) >= 1 || rzkCacheFind(P, moldW))) { var rm = rzkSolve(P, moldW, 1, depth + 1); if (!rm.ok) return out(rzkUp(rm, 12)) }
    var kf = rzkUp(rzkKilnFire(P, depth, ['tfc:ceramic/vessel']), 10, mine)
    if (kf && kf.now) kf.now = kf.now.concat([rzkVesselW])   // the vessel is in hand for this step: never 'later'
    if (kf.step && kf.step.run == 'k_kiln_fire') kf.step = { run: 'k_kiln_fire', vars: { k: kf.step.vars.k, items: '^tfc:ceramic/vessel$', items_t: '~^tfc:ceramic/vessel$' }, doing: 'setting the vessel of ore in the kiln to melt' }
    return kf
  }
  // fired mold, fired vessel, the ore; then the ore goes into the vessel
  var oreN = parts.map(q => q.n * kb)
  if (parts.length > 1 && held) {   // a mix on top of what her vessel still holds: the pieces that make the whole come out right
    var hb = mixOf(held)
    if (!hb || Object.keys(hb).some(f => !parts.some(q => q.F == f))) return rzkNo('my vessel still holds ' + (held.metal ? Math.round(held.mb) + ' of ' + String(held.metal).replace(/^.*\//, '').replace(/_/g, ' ') + ' metal' : 'other ore') + ', which would spoil the ' + metal + ': it has to be emptied first, and I do not know how', 3)
    var fitN = rzkAlloyFit(parts, mb * kb, hb) || rzkAlloyFit(parts, mb, hb); if (fitN) oreN = fitN
  }
  var ra = rzkAll(P, [[moldW, kb], [rzkVesselW, 1]].concat(parts.map((q, i) => [q.oreW, oreN[i]]).filter(q => q[1] > 0)), depth + 1); if (!ra.ok) return out(rzkUp(ra, 22))
  return { cost: 20, chain: [], uses: mine, step: { doing: 'filling the vessel with ' + metal + ' ore', now: () => {
    rzhAct(P.server, { a: 'hold', h: P.id, item: '~^tfc:ceramic/vessel$' })
    if (parts.length > 1) {   // a mix: only the pieces that keep the shares right go in
      var vs = null; rzkStacks(h).forEach(s2 => { if (!vs && !s2.isEmpty() && rzhId(s2) == 'tfc:ceramic/vessel') vs = rzkVessel(idx, s2) })
      var base = vs ? mixOf(vs) : {}
      if (!base || Object.keys(base).some(f => !parts.some(q => q.F == f))) throw 'my vessel still holds ' + (vs.metal ? Math.round(vs.mb) + ' of ' + String(vs.metal).replace(/^.*\//, '').replace(/_/g, ' ') + ' metal' : 'other ore') + ', which would spoil the ' + metal + ': it has to be emptied first, and I do not know how'
      var pk = rzkAlloyPick(idx, parts, h, mb * kb, base) || rzkAlloyPick(idx, parts, h, mb, base); if (!pk) throw 'I cannot get the shares for ' + metal + ' right with the pieces I have'
      pk.forEach(pc => { rzhAct(P.server, { a: 'stow', h: P.id, item: pc[0], n: pc[1] }) }); return
    }
    oreIds.forEach(oi => { if (rzpCount(h, '^' + oi + '$') > 0) try { rzhAct(P.server, { a: 'stow', h: P.id, item: oi, n: 64 }) } catch (e) { } })
  } } }
}

// One look at her situation: the next small job toward the goal. -> rzkSolve's result, with P (the pass) attached, and
// drop: the kinds of thing in her pack that nothing on this road uses (set down at camp when the pack is full).
var rzkWays = global.rzkWays || (global.rzkWays = {})   // the way each kitsune chose for each want, per goal (on KubeJS's global: survives a reload of the scripts)
function rzkPass(server, k, goal, n, dry, assume) {   // assume: { want key: count } taken as already in her hands (a look ahead, never a step she runs blind)
  var c = rzcWith(k.board, () => rzcGet())
  var wk = rzkWays[k.id] || (rzkWays[k.id] = {}), gk = String(goal.key)
  if (!wk[gk]) { if (Object.keys(wk).length > 8) { rzkWays[k.id] = wk = {} } wk[gk] = {} }
  // 2026-12-12, 00:44: TURNED OFF. With this on, the fifteenth unattended run chose ash supports while her hands were empty and then kept
  // to them with 43 hickory logs in her pack, felling tree after tree for ash that never came. Keeping to a way must never mean
  // passing over what she already holds. The going round it was written for came from things noted through rock (fixed apart);
  // walking toward a thing already makes its way the shorter one. way: null leaves the choice fresh at every look.
  var P = { way: RZK.KEEP_WAY ? (dry ? Object.assign({}, wk[gk]) : wk[gk]) : null, server: server, h: k.h, id: k.id, m: k.m, c: c, lv: k.h.level, board: k.board, idx: rzkIndex(server), memo: {}, stack: {}, cutLog: [], nodes: 0, tired: false, cnt: {}, inv: null, whereMemo: {}, bench: null, cache: null, kiln: null }
  rzkTm = {}
  if (assume) Object.keys(assume).forEach(ak => { P.cnt[ak] = assume[ak] })
  var t0 = Date.now(), r = rzkSolve(P, goal, n || 1, 0), ms = Date.now() - t0, drop = {}, later = {}
  if (ms > 60) console.info('[rzknow] slow pass: ' + ms + ' ms, ' + P.nodes + ' wants looked at, for ' + k.name + ' ' + JSON.stringify(rzkTm))
  if (!r.ok && r.cost < RZK.INF) { var uses = (r.uses || []).concat([goal])
    for (let i = 0; i < k.h.pack.getContainerSize(); i++) { var s = k.h.pack.getItem(i); if (s.isEmpty() || s.getItem().isEdible()) continue; if (!uses.some(u => rzkTest(u, s))) drop[rzhId(s)] = 1; else if (r.now && !r.now.some(u => rzkTest(u, s))) later[rzhId(s)] = 1 } }
  // later: things the whole job needs but the step in hand does not (ore and a hammer while she fells trees for charcoal)
  return { ok: r.ok, cost: r.cost, why: r.why, step: r.step, chain: r.chain, P: P, ms: ms, drop: Object.keys(drop), later: Object.keys(later) }
}
function rzkGoal(server, words) {   // what she was asked for -> a want, or null
  var s = String(words || '').toLowerCase().replace(/\b(a|an|the|some|new|me|us|yourself|please)\b/g, ' ').replace(/\s+/g, ' ').trim(); if (!s) return null
  var idx = rzkIndex(server)
  if (RZK_NAMES[s]) return rzkWantRe(RZK_NAMES[s], s)
  if (/^[a-z_0-9]+:[a-z_0-9\/.]+$/.test(s) && idx.items.indexOf(s) >= 0) return rzkWantRe(rzkIdsRe([s]), rzkNice(s))   // an item by its id (the panel's "make what I'm holding")
  var mt = /^(stone|copper|bronze|bismuth bronze|black bronze|wrought iron|steel) (.+)$/.exec(s)
  if (mt && RZK_NAMES[mt[2]]) { var tool = RZK_NAMES[mt[2]].replace(/^\^tfc:\(stone\|metal\)\//, '').replace(/^\^tfc:metal\//, '').replace(/\/$/, '')
    return rzkWantRe(mt[1] == 'stone' ? '^tfc:stone/' + tool + '/' : '^tfc:metal/' + tool + '/' + mt[1].replace(/ /g, '_') + '$', s) }
  // 2026-12-11: by whole words, best fit first ("loom" used to give a bloomery, "barrel" a barrel rack, "leather" leather boots: the shortest
  // id that merely contained the letters). The name itself (4), a whole part of the id (3.5: tfc:wood/chest/oak for "chest"), the end of
  // the name or every word a part (3: wooden_bucket, tfc:metal/ingot/bronze for "bronze ingot"), every word a word of it (2), letters only (1).
  // Every equally good fit counts (any wood's chest will do: she makes the one she has the wood for).
  var plain = s.replace(/'/g, ''), forms = [plain.split(' ')]; if (/s$/.test(plain)) forms.push(plain.replace(/s$/, '').split(' '))
  var score = id => { var segs = id.split(/[:\/]/), last = segs[segs.length - 1], toks = id.split(/[:\/_]/), top = 0
    forms.forEach(ws => { var joined = ws.join('_'), sc = 0
      if (last == joined) sc = 4
      else if (segs.indexOf(joined) >= 1) sc = 3.5
      else if (last.length > joined.length && last.substring(last.length - joined.length - 1) == '_' + joined) sc = 3
      else if (ws.every(wd => segs.indexOf(wd) >= 1)) sc = 3
      else if (ws.every(wd => toks.indexOf(wd) >= 1)) sc = 2
      else if (ws.every(wd => id.indexOf(wd) >= 0)) sc = 1
      if (sc > top) top = sc })
    return top }
  var best = list => { var top = 0, hits = []; list.forEach(id => { var sc = score(String(id)); if (sc > top) { top = sc; hits = [String(id)] } else if (sc == top && sc > 0) hits.push(String(id)) }); return { top: top, hits: hits } }
  var bo = best(idx.outs), bi = best(idx.items)
  // a good fit among the things she can make wins ("chest" is a wooden chest she can build, not the vanilla chest she can't); only when
  // nothing she can make fits well does a thing she merely knows by name stand: she says she can't, and does not make the nearest-sounding thing
  var pick = bo.top >= 3 ? bo : bi.top >= 3 ? bi : bo
  if (!pick.hits.length) return null
  pick.hits.sort((a, b) => a.length - b.length)
  var hs = pick.hits.slice(0, 40)
  return rzkWantRe(rzkIdsRe(hs), hs.length == 1 ? rzkNice(hs[0]) : forms[forms.length - 1].join(' '))
}

var RZK_LOOKS = { make: 1, mine: 1 }   // orders under which she notes what she passes
var RZK_KEEP = /^(tfc:(stone|metal)\/|tfc:firestarter|tfc:ceramic\/|tfc:ore\/|tfc:wood\/log\/|tfc:straw$|minecraft:clay_ball$|minecraft:charcoal$|tfc:powder\/|tfc:wooden_bucket$|tfc:wood\/(lumber|planks|support|chest|barrel|workbench)\/)/   // spare, but worth carrying home

// One step toward holding n of a thing, for any order that needs it (the make order itself, a mine's pickaxe and supports).
// st: where what was tried is kept (the order for 'make', a note of its own for a kit). lead: how her doing line starts.
// -> { have: true } | what the order driver takes: { run, vars, doing } | { wait, doing } | { blocked }
function rzkToward(ctx, res, st, goal, label, n, lead, keep) {
  var o = ctx.o, server = ctx.server, c = ctx.c, h = ctx.h
  // how the last small job went
  if (res && st.leaf) {
    var lf = st.leaf; st.leaf = null
    if (res == 'done') { st.fullTried = false; st.placeFails = 0; if (lf.run != 'k_stash') st.fullN = 0; if (!/^k_(stash|fetch)$/.test(String(lf.run))) st.fullRuns = 0 }
    if (res != 'done' && lf.side) st.sideFails = (st.sideFails || 0) + 1   // a side job while something burns: its failing is not the order failing
    else if (res != 'done') {
      if (lf.raw && /none here|found no/.test(res)) { var rw = RZK_RAW.filter(q => q.name == lf.raw)[0]; if (rw && lf.at) { rzkForget(c, rw, lf.at, 18); rzkShun(c, rw.name, lf.at, 18, server.tickCount) } }
      // 2026-12-11: the nearest ore gravel lay too deep in a river to dive to. She tried that one spot three times and gave the whole order up.
      // When a thing lies in many places and one of them cannot be got at, that place is struck off and she goes to another, or looks on;
      // only after eight such places is it the job that fails.
      else if (lf.raw && lf.at && /^stuck|^error: (out of breath|too far|cannot see|could not)/.test(res) && (st.placeFails = (st.placeFails || 0) + 1) <= 8) { var rw3 = RZK_RAW.filter(q => q.name == lf.raw)[0]; if (rw3) { rzkForget(c, rw3, lf.at, 6); rzkShun(c, rw3.name, lf.at, 6, server.tickCount) }
        try { rzcNote(server, h.getName().getString() + ' strikes off the ' + lf.raw + ' at ' + [lf.at.x, lf.at.y, lf.at.z] + ': ' + String(res).replace(/^(stuck|error): /, '')) } catch (e) { } }
      // fullRuns: full packs since any real work was done. Setting one thing down and picking it up again, round and round, is not
      // work (sixteen minutes of it by the kiln, 2026-12-11): after eight she stops and says her pack is too small for the job.
      else if (/no room in her pack|pack full/.test(res) && (st.fullN = (st.fullN || 0) + 1) <= 4 && (st.fullRuns = (st.fullRuns || 0) + 1) <= 8) { st.full = true; st.fullTried = true }   // a full pack is not the job failing: she makes room first
      else { st.leafFails = st.leafFails || {}; var fk = lf.run + '|' + lf.doing; st.leafFails[fk] = (st.leafFails[fk] || 0) + 1
        if (st.leafFails[fk] >= 3) { var hole = ''
          // 2026-12-11: trapped in a cave 27 blocks down, what she said was that she could not take pottery out of a kiln 150 blocks away
          try { var gy0 = ctx.lv.getHeight($HHeightmap.MOTION_BLOCKING_NO_LEAVES, Math.floor(h.getX()), Math.floor(h.getZ())) - h.getY(); if (gy0 > 6 && rzhRoofed(ctx.lv, h)) hole = 'I am trapped under the ground, ' + Math.round(gy0) + ' blocks down at ' + [Math.floor(h.getX()), Math.floor(h.getY()), Math.floor(h.getZ())].join(' ') + ', and cannot walk or cut my way out. Bring me a pickaxe or dig me out. '; else if (!hole && /no walkable leg|no closer to|cannot get out/.test(String(res))) { var hh = rzhInHole(ctx.lv, h); if (hh) hole = 'I am down in a hole at ' + [Math.floor(h.getX()), Math.floor(h.getY()), Math.floor(h.getZ())].join(' ') + ' with walls up to ' + hh + ' high that I cannot get up. ' } } catch (e) { }
          return { blocked: hole + 'I tried ' + lf.doing + ' three times and it would not work (' + String(res).replace(/^stuck: /, '') + ')' } } }
    }
  }
  if (!rzkLoreStep(rzkIndex(server), 12)) return { wait: 10, doing: 'thinking about how ' + label + ' is made' }
  var r = rzkPass(server, ctx.k, goal, n || 1)
  if (r.ok) return { have: true }
  if (r.cost >= RZK.INF) return { blocked: r.why }
  // a small pack: what this job does not use is set down at camp (she fetches it back if a later step wants it)
  //   far from camp she does not walk home for rubbish (sand, leaves from a cut stair): that is set down where she stands; things worth
  //   keeping (tools, pottery, logs, ore) go home, and only once the pack is quite full
  if (keep) r.drop = r.drop.filter(id => !keep.test(id))   // what the order itself still needs (a miner's pickaxe while she makes supports)
  var full = !!st.full; st.full = false
  if (full && rzhTidy(h) > 0 && rzpFree(h) > 0) full = false   // stacks that had become the same put together: room after all
  // 2026-12-11: 37 logs for the charcoal pit, ore, hammer, flux and a vessel filled all nine places in her pack and nothing was spare,
  // so she could not pick her shovel back up and gave up. What the step in hand does not need waits at camp until its turn.
  if (full && !r.drop.length && r.later && r.later.length) r.drop = r.later
  // 2026-12-15, Job 5: by the kiln with fourteen bronze ingots (two still hot, each in a place of its own), flux, a hammer, charcoal and
  // seventeen logs, she went to pick up eight more logs for the charcoal pit, found no room four times, and the order ended. All of it
  // was for the anvil, so nothing counted as spare. A player who has to pick something up with a full pack first puts down what the
  // picking up does not need; each thing is fetched again when its own turn comes (a fetch is always done last).
  if (full && !r.drop.length && r.step && r.step.run == 'k_fetch' && r.step.vars && r.step.vars.item) {
    var fre = null; try { fre = new RegExp(String(r.step.vars.item).replace(/^~/, '')) } catch (e) { }
    if (fre) { var fd = {}
      for (let i = 0; i < h.pack.getContainerSize(); i++) { var fs = h.pack.getItem(i); if (fs.isEmpty() || fs.getItem().isEdible()) continue; var fid = rzhId(fs); if (!fre.test(fid)) fd[fid] = 1 }
      r.drop = Object.keys(fd) } }
  if (r.drop.length && (full || (rzpFree(h) < 2 && !(st.stashed && server.tickCount - st.stashed < 400 && server.tickCount >= st.stashed)))) {
    var hm = c.places && c.places.home ? c.places.home : c.center, far = rzoDist(h, hm) > 48, junk = r.drop.filter(id => !RZK_KEEP.test(id))
    if (far && junk.length) { st.stashed = server.tickCount - 300
      st.leaf = { run: 'k_stash', doing: 'setting down what I have no use for', raw: null, at: null }
      return { run: 'k_stash', vars: { home: { x: Math.floor(h.getX()), y: Math.floor(h.getY()), z: Math.floor(h.getZ()) }, item: '~' + rzkIdsRe(junk) }, doing: lead + ': setting down what I have no use for (' + junk.slice(0, 4).map(rzkNice).join(', ') + ')' } }
    if (!far || full || rzpFree(h) < 1) { st.stashed = server.tickCount
      // 2026-12-12, 00:33: at a mine 370 blocks from her camp she walked all the way home to set down a knife, a firestarter and two
      // logs. Far from home, what she will want again is set down where she is working: an outpost, remembered on the board and
      // looked over like the camp's own piles (rzkCache), so she finds it again. Not under a roof (a pile in a tunnel is in the way).
      // ctx.workAt: where the work in hand is, when it is not at camp (set by the mining order: the top of the mine).
      var at0 = hm
      if (ctx.workAt && rzoDist(h, hm) > 128 && Math.abs(ctx.workAt.x - h.getX()) + Math.abs(ctx.workAt.z - h.getZ()) < 96) { var ops = [], op = null;   // only when the work itself is out here (her mine): for work done at camp, things go home
        (c.outposts || []).forEach(e => ops.push({ x: Number(e.x), y: Number(e.y), z: Number(e.z) }))
        ops.forEach(e => { if (!op && Math.abs(e.x - h.getX()) + Math.abs(e.z - h.getZ()) < 96) op = e })
        var roofed = false; try { roofed = !!rzhRoofed(ctx.lv, h) } catch (e) { }
        if (!op && !roofed) { op = { x: Math.floor(h.getX()), y: Math.floor(h.getY()), z: Math.floor(h.getZ()) }; ops.push(op); while (ops.length > 6) ops.shift(); c.outposts = ops }
        if (op) at0 = op }
      st.leaf = { run: 'k_stash', doing: 'setting things down at camp', raw: null, at: null }
      return { run: 'k_stash', vars: { home: at0, item: '~' + rzkIdsRe(r.drop) }, doing: lead + ': setting down ' + (at0 === hm ? 'at camp' : 'where I am working') + ' what I don\'t need for it (' + r.drop.slice(0, 4).map(rzkNice).join(', ') + ')' } }
  }
  var sp = r.step, chain = r.chain || []
  var why = chain.length > 1 ? ' (for ' + chain.slice(0, -1).reverse().slice(0, 3).join(', for ') + ')' : ''
  ctx.m.doing = lead + ': ' + sp.doing + why
  var head = chain.length > 1 ? chain[1] : chain[0]
  if (head && st.saidHead != head && st.headCand != head) st.headCand = head   // a first look at a new place is a guess (she named black bronze, then copper, half a minute apart): she says what she needs once two looks running agree
  else if (head && st.saidHead != head) { st.saidHead = head; if (chain.length > 1) ctx.say('For ' + rzkA(label) + ' I need ' + rzkA(head) + (chain.length > 2 ? '. First: ' + chain[chain.length - 1] : '') + '.') }
  if (sp.sub) return { sub: sp }   // work that is an order of its own (mining the ore): the making order runs it
  var burns = sp.wait != null ? /kiln|charcoal pit/.exec(sp.doing) : null
  if (burns) {   // a kiln burns for minutes, a charcoal pit longer: she spends them looking over the land near camp, and notes what she passes
    var near = rzkNextCell(c, ctx.h)
    if (near && near.ring <= 2) {
      (c.explored = c.explored || {})[near.key] = server.tickCount
      ctx.m.doing = lead + ': looking over the land near camp while the ' + burns[0] + ' burns'
      st.leaf = { run: 'k_explore', doing: ctx.m.doing, raw: null, at: null }
      return { run: 'k_explore', vars: { to: near }, doing: ctx.m.doing }
    }
    // 2026-12-11: with the land near camp all seen she stood still 110 blocks from her pit for the rest of the burn: idle, and too far
    // to see the pit come open. She walks back to it, and while it burns lays in firewood and straw from near by for the next burn;
    // with that in hand she keeps watch on it.
    if (sp.at && Math.pow(h.getX() - sp.at.x, 2) + Math.pow(h.getZ() - sp.at.z, 2) > 20 * 20) {
      ctx.m.doing = lead + ': walking back to keep watch on the ' + burns[0]
      st.leaf = { run: 'k_walk', doing: ctx.m.doing, raw: null, at: null, side: true }
      return { run: 'k_walk', vars: { to: sp.at }, doing: ctx.m.doing }
    }
    if (sp.at && rzpFree(h) >= 3 && (st.sideFails || 0) < 2 && !(sp.left != null && sp.left < 3600)) {   // not with a pour three minutes off
      var stock = [[rzkLogW, 16], [rzkStrawW, 8]]
      for (let si = 0; si < stock.length; si++) {
        var rs = rzkPass(server, ctx.k, stock[si][0], stock[si][1]), ss = rs.step
        if (rs.ok || rs.cost >= RZK.INF || !ss) continue
        var toolFetch = ss.run == 'k_fetch' && rs.chain && rs.chain.length > 1   // the knife for the straw lies at camp: that is part of the gathering; the stock itself lying at camp is stock laid in
        if (!toolFetch && !/^k_(fell|gather)$/.test(String(ss.run))) continue
        var sa = ss.vars && ss.vars.at; if (!sa || Math.pow(sa.x - sp.at.x, 2) + Math.pow(sa.z - sp.at.z, 2) > 40 * 40) continue
        ctx.m.doing = lead + ': ' + ss.doing.replace(/ [(][0-9]+ blocks away[)]/, '') + ' for the next burn, while the ' + burns[0] + ' burns'
        st.leaf = { run: ss.run, doing: ctx.m.doing, raw: null, at: null, side: true }
        return { run: ss.run, vars: ss.vars, doing: ctx.m.doing }
      }
    }
    // 2026-12-12: with firewood and straw laid in she stood by the kiln for the rest of the burn, five minutes at a time in the
    // fourteenth run, with trees still to fell for the very supports the saw in the fire was for. She looks ahead: if the thing in
    // the fire were done, what would be next? If that still waits on the fire she supposes it done too, a few steps up the job.
    // The first thing she comes to that is gathered or felled near by, she gets on with. A look, at most every twenty seconds.
    if (sp.at && sp.forKey != null && rzpFree(h) >= 3 && (st.sideFails || 0) < 2 && !(sp.left != null && sp.left < 3600)
        && (st.aheadT == null || server.tickCount < st.aheadT || server.tickCount - st.aheadT >= 400)) {
      st.aheadT = server.tickCount
      try {
        var asm = {}, fk = String(sp.forKey), fn = Number(sp.forN) || 1, ah = null
        for (let ai = 0; ai < 4 && !ah; ai++) {
          if (asm[fk] != null) break   // supposing it done changed nothing
          asm[fk] = fn
          var ra2 = rzkPass(server, ctx.k, goal, n || 1, true, asm), sa2 = ra2.step
          if (ra2.ok || ra2.cost >= RZK.INF || !sa2) break
          if (/^k_(fell|gather|pan)$/.test(String(sa2.run))) { var aat = sa2.vars && sa2.vars.at; if (aat && Math.pow(aat.x - sp.at.x, 2) + Math.pow(aat.z - sp.at.z, 2) <= 40 * 40) ah = sa2; break }
          if (sa2.forKey == null) break
          fk = String(sa2.forKey); fn = Number(sa2.forN) || 1
        }
        if (ah) {
          ctx.m.doing = lead + ': ' + String(ah.doing).replace(/ [(][0-9]+ blocks away[)]/, '') + ', for what comes next, while the ' + burns[0] + ' burns'
          st.leaf = { run: ah.run, doing: ctx.m.doing, raw: null, at: null, side: true }
          st.aheadT = null   // found work: the next look comes as soon as this is done (only a look that finds nothing is spaced out)
          return { run: ah.run, vars: ah.vars, doing: ctx.m.doing }
        }
      } catch (e) { console.info('[rzknow] look ahead failed: ' + e) }
    }
    if (sp.at) { ctx.m.doing = lead + ': keeping watch on the ' + burns[0] + ' while it burns'; return { wait: sp.wait, doing: ctx.m.doing } }
  }
  if (sp.wait != null) return { wait: sp.wait, doing: ctx.m.doing }
  if (sp.now) { try { sp.now() } catch (e) { return { blocked: sp.doing + ' failed (' + e + ')' } } return { wait: 5 } }
  // 2026-12-11: sent for flux in a country with no flux stone, she would have walked every part of the land within 430 blocks of
  // home, hours of it, before saying a word. A whole day looking for one thing with none seen is where she stops and says so.
  if (sp.seek) { var sk = String(sp.doing).replace(/ \(none seen yet\)/, '').replace(/ \(for .*$/, '')
    if (!st.seek || st.seek.what != sk || server.tickCount < st.seek.last) st.seek = { what: sk, from: server.tickCount, n: 0, far: 0 }
    // 2026-12-15, Job 5: she picked up ten copper nuggets on the way and still said she had seen none all day. Finding some is a good
    // day: the day starts again from the find (more than she has held in this search: setting down and fetching back is no find).
    var sgot = sp.want ? rzpCount(h, String(sp.want)) : 0
    if (sgot > (st.seek.best || 0)) { if (st.seek.n > 0) { st.seek.from = server.tickCount; st.seek.n = 0; st.seek.far = 0 } st.seek.best = sgot }
    var hm2 = c.places && c.places.home ? c.places.home : c.center, to2 = sp.vars && sp.vars.to
    if (server.tickCount - st.seek.from > 24000) { var sv = st.seek; st.seek = null
      return { blocked: 'I spent a whole day ' + sv.what + ' and saw none: ' + sv.n + ' places walked to, the farthest ' + sv.far + ' blocks from home. If you know where some lies, tell me, or leave some at home' } }
    st.seek.n++; st.seek.last = server.tickCount; if (to2 && hm2) st.seek.far = Math.max(st.seek.far, Math.round(Math.sqrt(Math.pow(to2.x - hm2.x, 2) + Math.pow(to2.z - hm2.z, 2))))
  } else if (st.seek && server.tickCount - st.seek.last > 1200) st.seek = null
  if (sp.cell) (c.explored = c.explored || {})[sp.cell] = server.tickCount
  st.leaf = { run: sp.run, doing: sp.doing, raw: sp.raw || null, at: sp.at || null }
  return { run: sp.run, vars: sp.vars, doing: ctx.m.doing }
}
// ---- the order ----
RZO_PATTERNS.push([/^(?:make|craft|knap|cast|forge|fire|smelt)(?: me| us| yourself)? (?:(\d+) )?(.+)$/, 'make', m => ({ what: m[2], n: m[1] ? Number(m[1]) : 1 })])
RZO_HELP.push('make a pickaxe')
RZO_VERBS.make = {
  check: ctx => { var g = rzkGoal(ctx.server, ctx.o.args.what); if (!g) return 'I don\'t know what "' + ctx.o.args.what + '" is.'; ctx.o.args.goal = { src: g.src, label: rzkLabel(rzkIndex(ctx.server), g) }; return null },
  start: ctx => { ctx.say('I\'ll make ' + (ctx.o.args.n > 1 ? ctx.o.args.n + ' x ' + ctx.o.args.goal.label : rzkA(ctx.o.args.goal.label)) + '. I\'ll work out what it takes as I go.') },
  step: (ctx, res) => {
    var a = ctx.o.args
    if (ctx.o.sub) { var so = rzkSubStep(ctx, res); if (so) return so; res = null }
    var r = rzkToward(ctx, res, ctx.o, rzkWantRe(String(a.goal.src), String(a.goal.label)), a.goal.label, a.n || 1, 'making ' + a.goal.label)
    if (r.sub) return rzkSubStart(ctx, r.sub)
    return r.have ? { done: 'Done: I have ' + (a.n > 1 ? a.n + ' x ' : 'the ') + a.goal.label + '.' } : r
  }
}

// she notes what she passes while she is making something (one section of the world every half second)
ServerEvents.tick(event => {
  var server = event.server
  if (rzkIdx && rzkIdx.study) { try { rzkLoreStep(rzkIdx, 12) } catch (e) { console.error('[rzknow] lore: ' + e); rzkIdx.study = null; rzkIdx.sc = {} } }
  if (server.tickCount % 200 == 7) { try { rzkKilnTend(server) } catch (e) { console.error('[rzknow] kiln tend: ' + e) } }
  if (server.tickCount % 5 != 3 || typeof rzoMembers == 'undefined') return
  try { rzoMembers(server).forEach(k => { if (!k.h || !k.m.order || !RZK_LOOKS[k.m.order.verb]) return; var c = rzcWith(k.board, () => rzcGet()); if (c) { rzkLook(server, c, k.h); rzkPassed(c, k.h, server.tickCount) } }) } catch (e) { console.error('[rzknow] look: ' + e) }
})

// ---- looking in from outside (tests): what would she do next, and why ----
if (typeof rzkBaseOp == 'undefined') {
  var rzkBaseOp = rzbOp
  rzbOp = function (server, req) {
    if (String(req.op) != 'know') return rzkBaseOp(server, req)
    var k = rzoMembers(server).filter(q => q.name.toLowerCase() == String(req.to).toLowerCase())[0]; if (!k || !k.h) return { error: 'no kitsune called ' + req.to }
    var g = rzkGoal(server, req.text); if (!g) return { error: 'unknown thing ' + req.text }
    var r = rzkPass(server, k, g, Number(req.n || 1), true), c = r.P.c, seen = {}
    Object.keys(c.seen || {}).forEach(nm => { seen[nm] = c.seen[nm].length })
    return { goal: rzkLabel(r.P.idx, g), ok: !!r.ok, cost: r.cost, why: r.why || null, chain: r.chain || null, step: r.step ? { run: r.step.run || null, wait: r.step.wait != null ? r.step.wait : null, doing: r.step.doing, vars: r.step.vars || null } : null,
             kiln: { k: r.P.kiln ? r.P.kiln.k : null, st: r.P.kiln ? r.P.kiln.st : null }, drop: r.drop, cache: Object.keys(r.P.cache || {}), ms: r.ms, nodes: r.P.nodes, seen: seen, explored: Object.keys(c.explored || {}).length, pack: rzhPack(k.h) }
  }
}
console.info('[rzknow] know-how loaded: ' + RZK_RAW.length + ' kinds of raw things, ' + Object.keys(RZK_NAMES).length + ' names')

// Which part of a slow pass is slow (2026-12-11: passes of 1.2 s with five wants in them): the looks at the world, timed.
var rzkTm = {}
function rzkTimed(nm, f) { return function () { var t = Date.now(); try { return f.apply(this, arguments) } finally { var d = Date.now() - t; if (d > 5) rzkTm[nm] = (rzkTm[nm] || 0) + d } } }
rzkBench = rzkTimed('bench', rzkBench); rzkPitSite = rzkTimed('pitSite', rzkPitSite); rzkPit = rzkTimed('pit', rzkPit); rzkForgeSite = rzkTimed('forgeSite', rzkForgeSite)
rzkSmithy = rzkTimed('smithy', rzkSmithy); rzkKilnSite = rzkTimed('kilnSite', rzkKilnSite); rzkKiln = rzkTimed('kiln', rzkKiln); rzkCache = rzkTimed('cache', rzkCache)
rzkCands = rzkTimed('cands', rzkCands); rzkRaw = rzkTimed('raw', rzkRaw); rzkHave = rzkTimed('have', rzkHave); rzkCharcoal = rzkTimed('charcoal', rzkCharcoal)
