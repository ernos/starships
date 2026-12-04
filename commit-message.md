feat(balance): ramp enemy difficulty per sector, soften the opening sectors

Enemies were lethal from sector 1: three raiders with full health, accurate
aim and 3s fire cadence met a player who was still learning the flight model.

Replace the scattered per-stat formulas with a single difficulty curve
(`difficultyFor()` in §11) driven by `enemy*` rules:

- Power: hull, speed, turn rate, fire cadence, bolt speed and burst size now
  start at roughly half their old sector-1 values and climb every sector.
  The curve reaches the old sector-10 par around sector 10-12 and keeps going.
- Intelligence: new `spread` and `lead` dials widen early shots (~10.7 deg,
  no target leading) and tighten to veteran accuracy (~1.4 deg, full lead) by
  the mid-teens; attack runs lengthen and the break-off window shortens with
  sector, combat starts with a longer settle-in loop, and the boss seeker gets
  faster/tighter and less frequent at low sectors.
- Volume: opening waves field one fewer hostile (2 at sector 1 instead of 3).

All values live in `game.json` (with sane fallbacks in `DEFAULTS`), so the
curve can be retuned without touching code.

Verified in the shipped `dist/index.html` via the autopilot at a fixed
12-second exposure per sector: 0 hits at sectors 1-2, 1-2 hits at 3-6, 4 hits
by sector 7, and deaths at 8+ (matching the old build's mid-game). The old
build took 1 hit at sector 1 and 3 hits at sector 4 in the same harness, so
early sectors are measurably gentler while the late game is unchanged or
harder. Syntax check, build, `__gameState`, `__autoplay` and `__renderSlots`
(all five ships) all pass; no console errors.
