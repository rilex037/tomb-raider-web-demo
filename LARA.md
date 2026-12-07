# Lara — real TR4 engine behaviour

```
npm install
npm run dev            # http://localhost:4200
  ?course              # built-in test course (ledges 0.5–4 m, ramps 14/27/37/45°, gap pits 1–6 m, stairs, launch pad, zone, light switch)
  ?load=/test/lara_scrap.zip      # your map
npm run typecheck | npm run build
```

## What changed (the point of this build)
Lara is no longer "inspired by" TR — she **is** TR4 data driven by TR's own rules:

* **Model + animations: your `Lara_classic.wad`.** `tools/wad2lara.py` converts it (using the wadblender reader in `tools/wadblender/`, with one fix: the animation record's 32-bit 16.16 speed/accel was split in two by the original) into `public/models/lara_wad/` — the 15-segment skeleton from the mesh-tree push/pop table, LARA_SKIN meshes + LARA_SKIN_JOINTS seam meshes (blended between the two bones per `vertex_mapping.txt`), the texture atlas, all **710 animations** (17,567 keyframes: root offset + 15 rotations) and every animation's state id, speed, acceleration, **state-change dispatch table, and commands** (set-position, jump impulse, effects). Re-run it with any TRLE wad to swap the character.
* **Engine:** `src/lara/controller.ts` is OpenLara's `lara.h` ported 1:1 onto that data. Handlers pick a **goal state** from input; the animation's dispatch table decides at which frame the switch to the next animation happens; each animation's own speed/acceleration moves her; the end-of-animation commands (climb lift, jump impulse, roll's 180° turn) do the rest. 30 ticks/s, TR units (1024 = 2 m, 256 = 1 click = 0.5 m).
* So the numbers are TR's, not mine: run = 47 u/tick (2.75 m/s), walk 18, standing jump = anim 76/77 `(vSpeed −… , hSpeed …)`, slide 50 u/tick, shimmy 9 u/tick, fall damage from vertical speed (safe ≤ 140 u/tick, death ≥ 154).
* Collision: TR asks "floor/ceiling/wall at this sector". Your level is a triangle mesh, so `probe()`/`collideRoom()` answer the same questions (floor/ceiling relative to Lara in TR units and TR signs, wall via rays + body spheres), and OpenLara's thresholds are used unchanged.

## Verified on `?course` (headless, `tools/test/`)
| ledge | what the TR data does |
|---|---|
| 0.5 m | step-up animation while running (`RUN_UP_STEP`) |
| 1.0 m | `CLIMB_2CLICK` (anim 50) |
| 1.5 m | `CLIMB_3CLICK` (anim 42) |
| 2.0–3.5 m | `STAND_TO_JUMP_UP` → `JUMP_UP` → `REACH_TO_HANG` → `CLIMB_ON` |
| 4.0 m | refused → `WALL_SMASH` |

Jumps: running jump clears 4 and 5 m gaps, fails 6 m, **catches a 6 m gap with Action**. Standing jump clears 2–3 m, fails 4 m, **catches 4–5 m with Action**. 37° and 45° ramps can't be climbed and slide her down; 14° and 27° are walkable. Falls: 3–4.5 m free, 6.2 m −8 hp, 8.2 m −62 hp, 10 m dead. Roll ends facing backwards (effect command 0), release from hang plays the real drop.

## What changed in this round
* **Backward / side movement fixed.** The handlers passed angle offsets in degrees but the helpers subtracted them as radians, so Down, Shift+Down, side-steps, side/back jumps and shimmy all moved along a nonsense heading ("jumps to the side"). Down is TR4's real *small jump back* (anim 88–90); Shift+Down is the slow walk back.
* **Walk stops at edges.** TR's collision shift is now emulated: when the floor ahead is a drop/step she may not take, she is pushed back to the edge (Shift held = never steps off a drop > 0.75 m).
* **Crouch / crawl** (C toggles): stand ↔ crouch ↔ crawl, crouch-turn, crawl forward/back/turn, 1.0 m clearance (`T.crouchClearance`), refuses to stand without 1.5 m headroom, stands up automatically after leaving a low space.
* **Climbing is far more tolerant.** Ledge top is sampled across the wall (a hole/window in front no longer vetoes it), steep/overhanging faces count as wall, and ledges with only crouch headroom can be vaulted (ends crouched, `T.lowCeilingClimb`) or pulled onto from a hang with TR4's `HANG_TO_CROUCH`. On your map: 126 / 126 scanned ledge climbs succeed (was 93).
* **Vertical jump nudge** (TR4): hold Up while rising and she drifts forward, so a standing jump-up beside a step lands on top of it.
* **Camera jitter fixed:** the controller now takes the real frame delta, and the chase camera follows the *interpolated* position the model is drawn at. (Measured at 60 Hz: camera speed variation 0.000, previously alternating 0 / 2× speed.)
* **Look:** smooth per-vertex normals + shading from the dominant light's direction; retro texel quantisation back (`T.laraTexScale`, 1 = clean full-res atlas, 0.5 = chunky, default 0.5), UVs inset and texel-centre sampling to stop bleeding lines. `T.laraShade` controls the shading strength. Both are live in the Tuning tab.
* **Editor camera:** slower by default (2.5 m/s); hold **Space** for ×4 (Shift ×2, Ctrl ×0.25); E/Q up/down; mouse wheel = fast dolly.
* **Lights are occluded by default** (imported projects, new lights, the default room and the test course). **FPS counter** top-right.

## Controls (TR tank)
W/S run/back · A/D turn · Shift = Walk (side-step with A/D; stops at edges) · Space jump (hold a direction) · **E / left mouse** = Action (hold: grab, climb, shimmy) · X or W+S roll · C crouch / crawl (toggle) · Shift in the air = swan dive · V camera-relative · Shift+R respawn · F1 HUD · TAB editor.

## Not done yet
Swimming/wading, ladders, monkey bars, corner shimmy, crouch-roll/sprint, pistols/holsters, pushables. All of those exist as animations in the WAD (states 56+, 75+, 133+ …) — they just have no handler in `controller.ts` yet. Footstep/sound commands are emitted as hooks (`footstep`, `anim` with `kind: 'sound'|'effect'`, id, flags) but no audio is played.

## Hooks, triggers, editor
Unchanged from the previous build: `app.hooks.on('state'|'footstep'|'land'|'grab'|'release'|'climb'|'slide'|'roll'|'smash'|'damage'|'death'|'respawn'|'trigger'|'*', …)`. State names are now the TR4 names (`RUN_FORWARD`, `REACH`, `HANG`, `SHIMMY_LEFT` …). Triggers (editor tab) and zones (`lara.mods`) work as before; free editor camera, Triggers/Lara/Tuning tabs. `T` in `tuning.ts` now only holds the mesh-level thresholds (slope angles, headroom) — dynamics come from the WAD.

## Layout
`src/lara/wad.ts` WAD loader + rig + seam skinning · `controller.ts` engine · `stateNames.ts` · `hooks.ts` · `src/camera/` · `src/triggers/` · `src/level/course.ts` · `tools/wad2lara.py` · `tools/wadblender/` (reader, from veeti512/wadblender) · `tools/test/`.
Note: the converted assets are derived from a TRLE WAD (Core Design / Eidos content); keep them for your own use unless you have rights to redistribute.
