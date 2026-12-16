// Tier 2 (power thread, 2026-12-16): other mods' energy cables, replaced by rzgrid 0.2's ground cables. Install only with
// rzgrid 0.2+ (zzzzz_rz_grid.js swaps their recipes only when rzgrid:cloth_cable exists). Then: node parked/jeifast-src/gen.js
;(typeof JEIEvents_hideItems_moved == 'function' ? JEIEvents_hideItems_moved : () => {})(e => {
  e.hide('industrialrenewal:energy_cable_lv')
  e.hide('industrialrenewal:energy_cable_mv')
  e.hide('industrialrenewal:energy_cable_hv')
  e.hide('powah:energy_cable_starter')
  e.hide('powah:energy_cable_basic')
  e.hide('powah:energy_cable_hardened')
  e.hide('powah:energy_cable_blazing')
  e.hide('powah:energy_cable_niotic')
  e.hide('powah:energy_cable_spirited')
  e.hide('powah:energy_cable_nitro')
  e.hide('mekanism:basic_universal_cable')
  e.hide('mekanism:advanced_universal_cable')
  e.hide('mekanism:elite_universal_cable')
  e.hide('mekanism:ultimate_universal_cable')
})
