// Review thread pass 1 (parked/review-src/gen_review.py): tooltips for the shrine and yokai items that had none.
ItemEvents.tooltip(e => {
  if (Platform.isLoaded('rzshrine')) e.add("rzshrine:shrine_heart", [Text.gray("Place it in a shrine you built: it founds your civilization."), Text.gray("Use it for prestige, souls, blessings. You rise here when you fall.")])
  if (Platform.isLoaded('rzshrine')) e.add("rzshrine:wayshrine", [Text.gray("Carries pure land further from a shrine (within 8 chunks of one)."), Text.gray("Wants one offering a day: food, incense, candles or ofuda.")])
  if (Platform.isLoaded('rzshrine')) e.add("rzshrine:ofuda", [Text.gray("An offering for wayshrines that never spoils.")])
  if (Platform.isLoaded('rzshrine')) e.add("rzshrine:corrupted_altar", [Text.gray("Founds a kyuubi court: no pure land, souls taken in war, citizens charmed away.")])
  if (Platform.isLoaded('rzshrine')) e.add("rzshrine:sanctum_core", [Text.gray("Founds a society of golem mages. Gathers mana each day."), Text.gray("Sneak-use with 4 stone or metal blocks to raise a golem, or a gem to wake a familiar.")])
  if (Platform.isLoaded('rzyokai')) e.add("rzyokai:kegare_mask", [Text.gray("A kitsune Shrine Heart burns it clean for a little devotion and three souls."), Text.gray("A wayshrine will take it as a day's offering.")])
  if (Platform.isLoaded('rzyokai')) e.add("rzyokai:tatari_stone", [Text.gray("The heart of a yokai camp. Break it and the camp ends; its hoard spills out.")])
  if (Platform.isLoaded('rzyokai')) e.add(["rzyokai:corrupted_soil", "rzyokai:corrupted_stone", "rzyokai:corrupted_sand", "rzyokai:corrupted_wood"], [Text.gray("Tainted by a kegare shrine. It drags at the feet of the unmasked."), Text.gray("Pure land and purifying flame turn it back.")])
  if (Platform.isLoaded('rzyokai')) e.add(["rzyokai:petrified_soil", "rzyokai:petrified_stone", "rzyokai:petrified_sand", "rzyokai:petrified_wood"], [Text.gray("What an age of yokai left behind when it starved. The green takes it back in time.")])
})
