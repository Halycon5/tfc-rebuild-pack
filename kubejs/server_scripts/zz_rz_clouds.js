// priority: 0
// Slow world-space clouds (Milk 2026-12-16, parked/clouds-src/gen_clouds.py). Simple Clouds keeps the world cloud speed in
// data/clouddata.dat; it multiplies every cloud region's drift (Project Atmosphere's wind-driven ones and Simple Clouds' own).
// 1.0 = Simple Clouds default. Set a little after start so the saved value has loaded first.
ServerEvents.loaded(event => {
  event.server.scheduleInTicks(100, () => {
    event.server.runCommandSilent('simpleclouds clouds speed set 0.3')
    console.info('[rzclouds] world cloud speed set to 0.3')
  })
})
