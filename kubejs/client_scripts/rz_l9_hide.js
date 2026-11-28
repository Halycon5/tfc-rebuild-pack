// Layer 9a (generated): Dynamic Trees seeds/branches/tools. The real saplings stay the item: they plant DT saplings.
JEIEvents.hideItems(event => {
  event.hide(/^(dynamictrees|dttfc|dtphc2|rztrees|dynamictreesplus):.*_(seed|branch)$/)
  event.hide(/^dynamictrees:.*_(sapling|leaves)$/)
  event.hide('dynamictrees:staff')
  event.hide('dynamictrees:dirt_bucket')
  event.hide('dynamictrees:dendro_potion')
  event.hide(/^(dynamictrees|dttfc|dtphc2|rztrees):.*_fruit$/)
})
