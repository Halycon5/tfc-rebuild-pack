// Create Deco pass (crafting-tree thread 2026-12-14, parked/unify-src/pass_createdeco.py). Its zinc plates tag only held createdeco:zinc_sheet,
// which nothing makes: every zinc piece was uncraftable. TFC's zinc sheet stands in (as TFC sheets do for the other metals).
ServerEvents.tags('item', e => {
  e.remove('createdeco:internal/plates/zinc_plates', 'createdeco:zinc_sheet'); e.add('createdeco:internal/plates/zinc_plates', 'tfc:metal/sheet/zinc')
  e.remove('forge:plates/zinc', 'createdeco:zinc_sheet'); e.add('forge:plates/zinc', 'tfc:metal/sheet/zinc')
})
ServerEvents.recipes(e => {
  e.replaceInput({ input: 'createdeco:zinc_sheet' }, 'createdeco:zinc_sheet', 'tfc:metal/sheet/zinc')
})
