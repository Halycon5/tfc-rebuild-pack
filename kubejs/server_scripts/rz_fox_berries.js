// Milk 2026-11-28: the Fox origin's berry bonus (ThDilos thorigins:fox_food -> +1 food, +2 saturation, chance of a
// bonus berry or a random effect) applies to every raw berry in the pack, not just the 7 TFC ones in #minecraft:fox_food.
// rzpack:berries = raw, edible berries only (no jams, pies or drinks; no poisonous nightshade; cherries aren't berries).
// Glow berries keep their own separate fox power. Missing ids are skipped so a removed mod can't break the tag.
ServerEvents.tags('item', event => {
  const berries = [
    // TFC
    'tfc:food/blackberry', 'tfc:food/blueberry', 'tfc:food/bunchberry', 'tfc:food/cloudberry', 'tfc:food/cranberry',
    'tfc:food/elderberry', 'tfc:food/gooseberry', 'tfc:food/raspberry', 'tfc:food/snowberry', 'tfc:food/strawberry',
    'tfc:food/wintergreen_berry',
    // vanilla
    'minecraft:sweet_berries',
    // Pam's (the rzpack Pam crops drop these)
    'pamhc2crops:blackberryitem', 'pamhc2crops:blueberryitem', 'pamhc2crops:cloudberryitem', 'pamhc2crops:cranberryitem',
    'pamhc2crops:elderberryitem', 'pamhc2crops:huckleberryitem', 'pamhc2crops:juniperberryitem', 'pamhc2crops:mulberryitem',
    'pamhc2crops:raspberryitem', 'pamhc2crops:strawberryitem', 'pamhc2crops:wolfberryitem', 'pamhc2trees:gooseberryitem',
    // food mods
    'delightful:salmonberries', 'farm_and_charm:strawberry', 'createcafe:mana_berries'
  ].filter(id => Item.exists(id))
  event.add('rzpack:berries', berries)
  event.add('thorigins:fox_food', '#rzpack:berries')
  console.info(`[rz_fox_berries] ${berries.length} berries in rzpack:berries -> thorigins:fox_food`)
})
