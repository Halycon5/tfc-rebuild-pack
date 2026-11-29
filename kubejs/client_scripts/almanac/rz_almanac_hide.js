// Field Almanac replaces the mods' starter tutorial books (log: REBUILD_LOG "Field Almanac").
// JEI only: the items still exist. Reference books (TFC Field Guide, Thaumonomicon, Engineer's Manual, Hermetica,
// Arcanemicon, Ancient Codex, Encyclopedia of Tinkering, PneumaticCraft/NuclearCraft manuals, Housekeeper's Handbook) stay.
// Wrapped form (parked/jeifast-src/gen.js): this handler never runs in game; gen.js records it into #rzpack:jei_hidden
// and aaa_rz_jei_fast.js. Re-run gen.js only if this list changes.
;(typeof JEIEvents_hideItems_moved == 'function' ? JEIEvents_hideItems_moved : () => {})(event => {
  ;['materials_and_you', 'puny_smelting', 'mighty_smelting', 'fantastic_foundry', 'tinkers_gadgetry']
    .forEach(b => event.hide('tconstruct:' + b))
  // Industrial Renewal ships its Patchouli manual broken for 1.20; Dynamic Trees' guide is covered by the Almanac.
  ;['industrialrenewal:ir_manual', 'dynamictrees:guide'].forEach(id =>
    event.hide(Item.of('patchouli:guide_book', `{"patchouli:book":"${id}"}`)))
})
