// Milk 2026-11-28: hostile mobs only underground. Biome spawn lists are cut to Big Globe's cave biomes (feedback1 data);
// phantoms come from insomnia, not biomes, and would still hunt players on the surface: off.
ServerEvents.loaded(e => { e.server.runCommandSilent('gamerule doInsomnia false') })
