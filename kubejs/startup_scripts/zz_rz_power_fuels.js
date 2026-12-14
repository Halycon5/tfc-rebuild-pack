// Claude, power balance thread, 2026-12-14 (parked/power-src): one power ladder, see README.md there
// Every item with TFC fuel data burns in every generator, boiler, burner and furnace-style slot, on BOTH sides.
// Burn ticks = TFC firepit duration x (temperature / 1350 C) x 0.85, so a fuel's worth follows TFC's own fuel data.
// TFC coal and lignite stay at 1952 ticks (TFC Create Handshake's number; it is client-only, so singleplayer and Reizor agree).
// Reference: charcoal 1530, bituminous coal + lignite 1952, IE coal coke / petcoke 3220, oak log 1030, peat 940, stick bundle 340.
// A 10 FE per burn tick is the pack's "full worth" of a fuel (README.md in parked/power-src).
const $RzPowFuel = Java.loadClass('net.dries007.tfc.util.Fuel')
const $RzPowRegs = Java.loadClass('net.minecraftforge.registries.ForgeRegistries')
const RZ_POW_FIXED = {'tfc:ore/bituminous_coal': 1952, 'tfc:ore/lignite': 1952}
const RZ_POW_CACHE = {}
let RZ_POW_READY = false
function rzPowReady() {
  if (!RZ_POW_READY) {
    try { RZ_POW_READY = $RzPowFuel.get(Item.of('minecraft:charcoal')) != null } catch (err) { RZ_POW_READY = false }
  }
  return RZ_POW_READY
}
// Rhino refuses a const/let declared inside try{} in a handler that runs many times ("redeclaration of var"): keep it in its own function
function rzPowTicks(fuel) {
  if (fuel == null) return -1
  return Math.max(20, Math.round(fuel.getDuration() * (fuel.getTemperature() / 1350.0) * 0.85 / 10) * 10)
}
function rzPowLookup(stack) {
  try { return rzPowTicks($RzPowFuel.get(stack)) } catch (err) { return -1 }
}
ForgeEvents.onEvent('net.minecraftforge.event.furnace.FurnaceFuelBurnTimeEvent', e => {
  const st = e.getItemStack()
  if (st.isEmpty()) return
  const id = String($RzPowRegs.ITEMS.getKey(st.getItem()))
  let t = RZ_POW_CACHE[id]
  if (t === undefined) {
    t = RZ_POW_FIXED[id]
    if (t === undefined) t = rzPowLookup(st)
    // TFC fuel data (and its tag cache) is ready only once a world's data has loaded: cache a miss only after charcoal resolves
    if (t > 0 || rzPowReady()) RZ_POW_CACHE[id] = t
  }
  if (t > 0) e.setBurnTime(t)
})
