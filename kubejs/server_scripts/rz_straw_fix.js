// Milk 2026-11-28: one straw (tfc:straw). An earlier pass already points Farmer's Delight straw at tfc:straw, which turned
// Survivor's Delight's FD<->TFC straw conversions into tfc:straw -> tfc:straw loops (1 straw -> 3 straw was a free dupe).
ServerEvents.recipes(event => {
  ;['survivorsdelight:crafting/misc/tfc_straw2fd_straw', 'survivorsdelight:crafting/tfc_straw2fd_straw',
    'survivorsdelight:crafting/misc/fd_straw2tfc_straw', 'survivorsdelight:crafting/fd_straw2tfc_straw'
  ].forEach(id => event.remove({ id: id }))
})
