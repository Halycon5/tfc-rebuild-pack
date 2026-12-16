// RZ Origins layer: bridge between Origins powers and TFC survival.
// Origins conditions can't see TFC's climate or thirst, and Origins' "feed" action skips TFC nutrition.
// This script exposes them:
//   scoreboard rz_temp   = TFC ambient temperature at the player (deg C, rounded; includes season, time of day, rzclimate)
//   scoreboard rz_rain   = TFC annual rainfall at the player (mm)
//   scoreboard rz_thirst = TFC thirst (0..100)
// Powers read these with origins:scoreboard conditions (updated every 40 ticks).
//   /rzorigin eat <hunger> <water> <saturation> <grain> <fruit> <veg> <protein> <dairy>
//       feeds through TFC's own food data (hunger, thirst AND nutrition), e.g. protogen fuel.
//   /rzorigin thirst <amount>      adds (or removes, if negative) TFC thirst.
//   /rzorigin probe <x> <y> <z>    prints the TFC climate at a position (test server check).
// Origins runs these through execute_command as the player.

const $Climate = Java.loadClass('net.dries007.tfc.util.climate.Climate')
const $TFCFoodData = Java.loadClass('net.dries007.tfc.common.capabilities.food.TFCFoodData')
const $FoodData = Java.loadClass('net.dries007.tfc.common.capabilities.food.FoodData')
const $BlockPos = Java.loadClass('net.minecraft.core.BlockPos')
const $RzOriginsAPI = Java.loadClass('io.github.edwinmindcraft.origins.api.OriginsAPI')
const $RzApoliAPI = Java.loadClass('io.github.edwinmindcraft.apoli.api.ApoliAPI')

const RZO_OBJECTIVES = ['rz_temp', 'rz_rain', 'rz_thirst']

ServerEvents.loaded(event => {
  RZO_OBJECTIVES.forEach(o => event.server.runCommandSilent(`scoreboard objectives add ${o} dummy`))
  try {
    let lvl = event.server.overworld()
    let t = $Climate.getTemperature(lvl, new $BlockPos(0, 64, 0))
    console.info(`[rzorigins] bridge up; TFC temperature at 0,64,0 = ${t}`)
  } catch (e) { console.error('[rzorigins] climate probe failed: ' + e) }
  // load check: which powers / origins / layers Origins actually registered (a power whose JSON failed to parse is simply missing)
  console.info('[rzorigins] registry check start')
  try {
    let out = { powers: [], origins: [], layers: [] }
    let it = $RzApoliAPI.getPowers(event.server).keySet().iterator()
    while (it.hasNext()) out.powers.push(String(it.next()))
    console.info('[rzorigins] powers ' + out.powers.length)
    it = $RzOriginsAPI.getOriginsRegistry(event.server).keySet().iterator()
    while (it.hasNext()) out.origins.push(String(it.next()))
    it = $RzOriginsAPI.getLayersRegistry(event.server).keySet().iterator()
    while (it.hasNext()) out.layers.push(String(it.next()))
    out.main_layer = []
    let lr = $RzOriginsAPI.getLayersRegistry(event.server)
    let key = null
    it = lr.keySet().iterator()
    while (it.hasNext()) { let k = it.next(); if (String(k) == 'origins:origin') key = k }
    if (key) {
      let oi = lr.get(key).origins().iterator()
      while (oi.hasNext()) { let h = oi.next(); try { out.main_layer.push(String(h.unwrapKey().get().location())) } catch (e2) { out.main_layer.push('?') } }
    }
    JsonIO.write('kubejs/dump/origins.json', out)
    console.info('[rzorigins] registered ' + out.powers.length + ' powers, ' + out.origins.length + ' origins, ' + out.layers.length + ' layers')
  } catch (e) { console.error('[rzorigins] origins registry check failed: ' + e) }
})

function rzoSetScore(server, player, objective, value) {
  let sb = server.getScoreboard()
  let obj = sb.getObjective(objective)
  if (!obj) return
  // 2026-11-28: getScoreboardName() isn't reachable on ServerPlayer from KubeJS here (TypeError every tick); the profile name is the same string
  let name = player.username            // KubeJS's own player name property (documented for 1.20 KubeJS 6)
  if (!name) name = player.getGameProfile().getName()
  sb.getOrCreatePlayerScore(String(name), obj).setScore(Math.round(value))
}

PlayerEvents.tick(event => {
  let p = event.player
  if (p.level.isClientSide() || p.age % 40 != 0) return
  // 2026-12-15 dream rules (rzsoulframe 0.13.0): in the Soulframe's dream (Paradice, once called the Reverie) your body is
  // held where you lay down, so the climate scores keep their values from before (rzsoulframe freezes TFC hunger/thirst itself)
  let dim = String(p.level.dimension().location())
  if (dim == 'rzsoulframe:paradice' || dim == 'rzsoulframe:reverie') return
  try {
    let pos = p.blockPosition()
    rzoSetScore(p.server, p, 'rz_temp', $Climate.getTemperature(p.level, pos))
    rzoSetScore(p.server, p, 'rz_rain', $Climate.getRainfall(p.level, pos))
    let fd = p.getFoodData()
    if (fd instanceof $TFCFoodData) rzoSetScore(p.server, p, 'rz_thirst', fd.getThirst())
  } catch (e) { if (p.age % 2400 == 0) console.error('[rzorigins] tick: ' + e) }
})

ServerEvents.commandRegistry(event => {
  const { commands: Commands, arguments: Arguments } = event
  event.register(Commands.literal('rzorigin')
    .requires(s => s.hasPermission(2))
    .then(Commands.literal('eat')
      .then(Commands.argument('values', Arguments.GREEDY_STRING.create(event))
        .executes(ctx => {
          let p = ctx.source.getPlayer()
          if (!p) return 0
          let v = String(Arguments.GREEDY_STRING.getResult(ctx, 'values')).trim().split(/\s+/).map(Number)
          while (v.length < 8) v.push(0)
          let fd = p.getFoodData()
          if (fd instanceof $TFCFoodData) {
            fd.eat(new $FoodData(Math.round(v[0]), v[1], v[2], v[3], v[4], v[5], v[6], v[7], 1.0))
          } else {
            fd.eat(Math.round(v[0]), v[2])
          }
          return 1
        })))
    .then(Commands.literal('thirst')
      .then(Commands.argument('amount', Arguments.FLOAT.create(event))
        .executes(ctx => {
          let p = ctx.source.getPlayer()
          if (!p) return 0
          let fd = p.getFoodData()
          if (fd instanceof $TFCFoodData) fd.setThirst(Math.max(0, Math.min(100, fd.getThirst() + Arguments.FLOAT.getResult(ctx, 'amount'))))
          return 1
        })))
    .then(Commands.literal('probe')
      .then(Commands.argument('pos', Arguments.BLOCK_POS.create(event))
        .executes(ctx => {
          let pos = Arguments.BLOCK_POS.getResult(ctx, 'pos')
          let lvl = ctx.source.getLevel()
          let msg = `[rzorigins] probe ${pos.x} ${pos.y} ${pos.z}: temp ${$Climate.getTemperature(lvl, pos)} C, rain ${$Climate.getRainfall(lvl, pos)} mm`
          console.info(msg)
          ctx.source.sendSystemMessage(Text.of(msg))
          return 1
        })))
  )
})
