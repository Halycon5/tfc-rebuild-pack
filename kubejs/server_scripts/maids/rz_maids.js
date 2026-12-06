// Maids layer: Touhou Little Maid + TFC Maid, Maid Useful Task, Maid Mining, Maids' Construct, Spice of Life: Maid, MaidUseHandCrank.
// Grounded version: no altar, gohei, power points, shrine, fairies or Touhou models. Maids are hired with a Hiring
// Contract (wrought iron era) and every kept TLM item is crafted from TFC materials on the normal grid.

const RZ_MAID_MODELS = [
  'touhou_little_maid:hakurei_reimu', // id kept by TLM as its default; our rebuilt jar renders it as the plain "Housemaid"
  'minecraft_15th:rana', 'minecraft_15th:natalie', 'minecraft_15th:dawn',
  'authors_and_credits:wine_fox_maid', 'geckolib:winefox', 'geckolib:winefox_survivor',
  'geckolib:winefox_salesperson', 'geckolib:foxmaid'
]

ServerEvents.recipes(e => {
  // the altar is gone, so every altar recipe goes (TLM's own and TFC Maid's overrides of them)
  e.remove({ type: 'touhou_little_maid:altar_crafting' })
  ;['touhou_little_maid:chair', 'touhou_little_maid:chair_show', 'touhou_little_maid:entity_id_copy',
    'touhou_little_maid:hakurei_gohei', 'touhou_little_maid:sanae_gohei'].forEach(id => e.remove({ id: id }))

  const R = id => 'rzpack:maids/' + id
  // hiring
  e.shapeless('rzpack:maid_contract', ['minecraft:paper', 'minecraft:paper', '#forge:feathers', '#forge:dyes/black',
    '#forge:ingots/gold', '#forge:ingots/wrought_iron']).id(R('maid_contract'))

  // backpacks: burlap -> wool -> silk, each upgrades the last
  e.shaped('touhou_little_maid:maid_backpack_small', ['BLB', 'L L', 'BCB'],
    { B: 'tfc:burlap_cloth', L: '#forge:leather', C: '#forge:ingots/copper' }).id(R('maid_backpack_small'))
  e.shaped('touhou_little_maid:maid_backpack_middle', ['WLW', 'LSL', 'WIW'],
    { W: 'tfc:wool_cloth', L: '#forge:leather', S: 'touhou_little_maid:maid_backpack_small', I: '#forge:ingots/bronze' }).id(R('maid_backpack_middle'))
  e.shaped('touhou_little_maid:maid_backpack_big', ['KLK', 'LML', 'KIK'],
    { K: 'tfc:silk_cloth', L: '#forge:leather', M: 'touhou_little_maid:maid_backpack_middle', I: '#forge:ingots/steel' }).id(R('maid_backpack_big'))
  e.shapeless('touhou_little_maid:crafting_table_backpack', ['touhou_little_maid:maid_backpack_middle', '#tfc:workbenches']).id(R('crafting_table_backpack'))
  e.shapeless('touhou_little_maid:tank_backpack', ['touhou_little_maid:maid_backpack_middle', '#tfc:barrels']).id(R('tank_backpack'))

  // household
  e.shaped('touhou_little_maid:maid_bed', ['WWW', 'LLL'], { W: '#minecraft:wool', L: '#tfc:lumber' }).id(R('maid_bed'))
  e.shaped(Item.of('touhou_little_maid:chair', '{ModelId:"touhou_little_maid:cushion",MountedHeight:0.0d,TameableCanRide:1b}'),
    [' W ', 'LLL', 'S S'], { W: 'tfc:wool_cloth', L: '#tfc:lumber', S: '#forge:rods/wooden' }).id(R('chair'))
  e.shaped('touhou_little_maid:picnic_basket', ['S S', 'SCS', 'WWW'], { S: 'tfc:straw', C: '#forge:chests/wooden', W: 'tfc:wool_cloth' }).id(R('picnic_basket'))
  e.shaped('touhou_little_maid:snack_cabinet', ['LGL', 'LCL', 'LLL'], { L: '#tfc:lumber', G: '#forge:glass_panes', C: '#forge:chests/wooden' }).id(R('snack_cabinet'))
  e.shaped('touhou_little_maid:bookshelf', ['LLL', 'BBB', 'LLL'], { L: '#tfc:lumber', B: 'minecraft:book' }).id(R('bookshelf'))
  e.shapeless('touhou_little_maid:gomoku', ['#tfc:lumber', '#tfc:lumber', '#tfc:lumber', '#forge:dyes/black', '#forge:dyes/white']).id(R('gomoku'))
  e.shapeless('touhou_little_maid:cchess', ['#tfc:lumber', '#tfc:lumber', '#tfc:lumber', '#forge:dyes/black', '#forge:dyes/red', 'minecraft:paper']).id(R('cchess'))
  e.shapeless('touhou_little_maid:wchess', ['#tfc:lumber', '#tfc:lumber', '#tfc:lumber', '#forge:dyes/black', '#forge:dyes/white', '#forge:rods/wooden']).id(R('wchess'))

  // tools for managing staff
  e.shaped('touhou_little_maid:servant_bell', [' S ', ' B ', 'BBB'], { S: '#forge:rods/wooden', B: '#forge:ingots/brass' }).id(R('servant_bell'))
  e.shaped('touhou_little_maid:trumpet', ['  B', 'BBB', 'B  '], { B: '#forge:sheets/brass' }).id(R('trumpet'))
  e.shaped('touhou_little_maid:kappa_compass', [' I ', 'IMI', ' I '], { I: '#forge:ingots/wrought_iron', M: 'tfc:powder/magnetite' }).id(R('work_compass'))
  e.shapeless('touhou_little_maid:smart_slab_empty', ['minecraft:paper', 'minecraft:paper', '#forge:leather', '#forge:dyes/black', '#forge:ingots/gold']).id(R('travel_papers'))

  // charms (maid curios): a brass setting on a cord plus one thing that says what it guards against
  const charm = (out, extra) => e.shapeless(out, ['#forge:string', '#forge:sheets/brass'].concat(extra)).id(R(out.split(':')[1]))
  charm('touhou_little_maid:fire_protect_bauble', ['tfc:gem/ruby'])
  charm('touhou_little_maid:drown_protect_bauble', ['tfc:gem/sapphire'])
  charm('touhou_little_maid:explosion_protect_bauble', ['tfc:gem/topaz'])
  charm('touhou_little_maid:magic_protect_bauble', ['tfc:gem/amethyst'])
  charm('touhou_little_maid:projectile_protect_bauble', ['#forge:sheets/wrought_iron'])
  charm('touhou_little_maid:fall_protect_bauble', ['#forge:feathers', '#forge:feathers'])
  charm('touhou_little_maid:item_magnet_bauble', ['tfc:powder/magnetite', 'tfc:powder/magnetite'])
  e.shapeless('touhou_little_maid:mute_bauble', ['tfc:wool_cloth', 'tfc:wool_cloth', 'minecraft:clay_ball']).id(R('mute_bauble'))
  e.shapeless('touhou_little_maid:nimble_fabric', ['tfc:silk_cloth', 'tfc:silk_cloth', '#forge:feathers', '#forge:feathers']).id(R('nimble_fabric'))
  e.shapeless('touhou_little_maid:ultramarine_orb_elixir', ['tfc:gem/emerald', 'tfc:gem/lapis_lazuli', 'tfc:gem/lapis_lazuli', 'minecraft:glass_bottle']).id(R('restorative_tonic'))
})

// no fairy mobs, anywhere (config also blacklists every dimension)
EntityEvents.spawned('touhou_little_maid:fairy', e => e.cancel())

const RzMaidEntityType = Java.loadClass('net.minecraft.world.entity.EntityType')

// Rhino threw 'redeclaration of var' on block-scoped consts in the film branch (2026-12-05, twice), so the
// revive lives in its own function with no block-scoped declarations
function rzReviveFromFilm(e, player, x, y, z) {
  var tag = e.item.nbt
  if (!tag || !tag.contains('MaidInfo')) return
  var opt = RzMaidEntityType.create(tag.getCompound('MaidInfo'), e.level)
  if (!opt.isPresent()) return
  var revived = opt.get()
  revived.setPos(x, y, z)
  revived.setHealth(revived.getMaxHealth())
  e.level.addFreshEntity(revived)
  e.item.shrink(1)
  player.tell(Text.gray('She pulls through, and is back on her feet.'))
  try { player.unlockAdvancement('touhou_little_maid:maid_base/reborn_maid') } catch (err) {}
  e.cancel()
}

BlockEvents.rightClicked(e => {
  if (String(e.hand) !== 'MAIN_HAND') return
  const id = e.item.id
  if (id !== 'rzpack:maid_contract' && id !== 'touhou_little_maid:film') return
  const player = e.player
  const pos = e.block.pos.relative(e.facing)
  const x = pos.x + 0.5, y = pos.y, z = pos.z + 0.5

  if (id === 'rzpack:maid_contract') {
    const maid = e.level.createEntity('touhou_little_maid:maid')
    maid.setPos(x, y, z)
    maid.setYRot(player.getYRot() + 180)
    try { maid.setModelId(RZ_MAID_MODELS[Math.floor(Math.random() * RZ_MAID_MODELS.length)]) } catch (err) {}
    maid.spawn()
    try { maid.tame(player) } catch (err) { maid.setTame(true); maid.setOwnerUUID(player.uuid) }
    if (!player.creative) e.item.shrink(1)
    player.tell(Text.gray('You sign the contract. Your new maid is ready to work.'))
    try { player.unlockAdvancement('touhou_little_maid:base/spawn_maid') } catch (err) {}
    e.cancel()
  } else {
    // a film is what a maid leaves behind; using it brings her back where you stand, gear and all
    rzReviveFromFilm(e, player, x, y, z)
  }
})
