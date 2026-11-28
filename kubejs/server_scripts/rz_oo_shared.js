// Once-over, shared fixes owned by the build thread.
// IE multiblocks (arc furnace, excavator, bucket wheel, grist mill, IG alternator...) list immersiveengineering:storage_steel in their
// templates. IE's matcher accepts any block in the BLOCK tag forge:storage_blocks/steel, but TFC's steel block was only ever in the
// ITEM tag, and IE's own steel block is hidden (L4) - so those multiblocks could not be built. TFC steel blocks now count.
ServerEvents.tags('block', e => {
  e.add('forge:storage_blocks/steel', 'tfc:metal/block/steel')
  e.add('forge:storage_blocks', 'tfc:metal/block/steel')
})
// IE's steel storage slab (IG core drill, IP coker unit) has no tag path in IE's matcher: keep it, made 1:1 from TFC's steel slab.
ServerEvents.recipes(e => {
  e.shapeless('immersiveengineering:slab_storage_steel', ['tfc:metal/block/steel_slab']).id('rzpack:onceover/ie_steel_slab_from_tfc')
  e.shapeless('tfc:metal/block/steel_slab', ['immersiveengineering:slab_storage_steel']).id('rzpack:onceover/tfc_steel_slab_from_ie')
})
ServerEvents.loaded(e => {
  // check via the registry's tag list (BlockState.is(...) is overloaded and Rhino can't pick one)
  try {
    let reg = e.server.registryAccess().registryOrThrow(Java.loadClass('net.minecraft.core.registries.Registries').BLOCK)
    let ok = false
    reg.getTags().forEach(p => {
      if (String(p.getFirst().location()) == 'forge:storage_blocks/steel')
        p.getSecond().forEach(h => { try { if (String(h.unwrapKey().get().location()) == 'tfc:metal/block/steel') ok = true } catch (x) {} })
    })
    console.info('[rz_oo_shared] tfc steel block in block tag forge:storage_blocks/steel: ' + ok)
  } catch (x) { console.error('[rz_oo_shared] tag check failed: ' + x) }
})
