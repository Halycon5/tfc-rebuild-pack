// Seared mortar + unfired pieces + crafting-table clay items (parked/claymake-src/gen_claymake.py).
// TFC heating (pit kiln, charcoal forge + bellows, firepit) fires the unfired pieces.
StartupEvents.registry('item', e => {
  e.create('rzpack:seared_mortar').displayName('Seared Mortar').texture('rzpack:item/seared_mortar').tooltip('Knap 5 like fire clay into seared pieces, then fire them')
  e.create('rzpack:unfired_seared_brick').displayName('Unfired Seared Brick').texture('rzpack:item/unfired_seared_brick').tooltip('Fire it: pit kiln, charcoal forge or any TFC heat')
  e.create('rzpack:unfired_seared_faucet').displayName('Unfired Seared Faucet').parentModel('rzpack:item/unfired/seared_faucet').tooltip('Fire it: pit kiln, charcoal forge or any TFC heat')
  e.create('rzpack:unfired_seared_channel').displayName('Unfired Seared Channel').parentModel('rzpack:item/unfired/seared_channel').tooltip('Fire it: pit kiln, charcoal forge or any TFC heat')
  e.create('rzpack:unfired_seared_table').displayName('Unfired Casting Table').parentModel('rzpack:item/unfired/seared_table').tooltip('Fire it: pit kiln, charcoal forge or any TFC heat')
  e.create('rzpack:unfired_seared_basin').displayName('Unfired Casting Basin').parentModel('rzpack:item/unfired/seared_basin').tooltip('Fire it: pit kiln, charcoal forge or any TFC heat')
  e.create('rzpack:unfired_caminite_brick').displayName('Unfired Caminite Brick').texture('rzpack:item/unfired_caminite_brick').tooltip('Fire it: pit kiln, charcoal forge or any TFC heat')
  e.create('rzpack:unfired_big_flower_pot').displayName('Unfired Big Flower Pot').texture('rzpack:item/unfired_big_flower_pot').tooltip('Fire it: pit kiln, charcoal forge or any TFC heat')
  e.create('rzpack:unfired_decorated_pot').displayName('Unfired Decorated Pot').texture('tfc:item/ceramic/unfired_vessel').tooltip('Fire it: pit kiln, charcoal forge or any TFC heat')
  e.create('rzpack:unfired_cake_stand').displayName('Unfired Cake Stand').texture('rzpack:item/unfired_cake_stand').tooltip('Fire it: pit kiln, charcoal forge or any TFC heat')
  e.create('rzpack:unfired_bobber').displayName('Unfired Bobber').texture('rzpack:item/unfired_bobber').tooltip('Fire it: pit kiln, charcoal forge or any TFC heat')
  e.create('rzpack:seared_controller_mold', 'tfc:mold').displayName('Controller Casting Basin').texture('rzpack:item/seared_controller_mold').capacity(400).fluidTagAccept('rzpack:controller_metal').tooltip('Fill with 400 mB copper in a crucible, like an ingot mold')
})
