// Clay-like grout + caminite + crafting-table clay items (parked/claymake-src/gen_claymake.py).
// Knapped unfired pieces; TFC heating (pit kiln, charcoal forge, firepit) fires them.
StartupEvents.registry('item', e => {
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
})
