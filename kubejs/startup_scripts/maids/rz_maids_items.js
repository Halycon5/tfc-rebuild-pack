// Maids layer: the one new item. Maids are hired with a contract instead of summoned at a shrine altar.
StartupEvents.registry('item', e => {
  e.create('rzpack:maid_contract')
    .displayName('Hiring Contract')
    .texture('touhou_little_maid:item/rz_maid_contract')
    .maxStackSize(16)
    .tooltip('Use on the ground to take on a maid. She is yours from the start.')
})
