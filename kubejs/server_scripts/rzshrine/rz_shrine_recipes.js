// rzshrine recipe fix (2026-12-06): the Shrine Heart and Wayshrine asked for tfc:jute_fiber only, while the almanac says "jute".
// Raw jute stalks (tfc:jute) now work too. Same recipe ids, so JEI and the jar's recipe stay one entry. Live with /reload.
ServerEvents.recipes(e => {
  const J = ['tfc:jute', 'tfc:jute_fiber']
  e.remove({ id: 'rzshrine:shrine_heart' })
  e.remove({ id: 'rzshrine:wayshrine' })
  e.shaped('rzshrine:shrine_heart', ['JSJ', 'LBL', 'BBB'], { J: J, S: '#forge:sheets/gold', L: '#tfc:lumber', B: '#tfc:rock/bricks' }).id('rzshrine:shrine_heart')
  e.shaped('rzshrine:wayshrine', [' J ', 'LCL', ' B '], { J: J, C: '#forge:sheets/copper', L: '#tfc:lumber', B: '#tfc:rock/bricks' }).id('rzshrine:wayshrine')
})
