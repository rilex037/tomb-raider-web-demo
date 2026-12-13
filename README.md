# Lara

The Tomb Raider engine rebuilt for the web: Lara driven by real TR4 animation data and TR's own state machine,
playing on 3dcraft block-grid levels lit by a classic TR vertex-gradient light rig. TypeScript + three.js, no
three.js lights, no physics engine.

```
npm install
npm run dev            # http://localhost:4200
npm run check          # typecheck + lint + module rules + regression test
npm run build          # dist/
```

URL options: `?course` (built-in movement test course) · `?load=<url>[,<url>…]` (level files) · `?replay=<url>` (a recording).
Sample level: `?load=/test/level.bin,/test/level.json`.

## Controls

| Input | Action |
|---|---|
| W / S | run / back |
| A / D | turn (with Shift: side-step, stops at edges) |
| Shift | walk (held); in the air: swan dive |
| Space | jump (hold a direction for side / back jumps) |
| E · left mouse · Ctrl | Action: hold to grab, climb, shimmy |
| X or W+S | roll |
| C | crouch / crawl (toggle) |
| V | camera-relative controls (WASD moves toward where the camera looks) |
| mouse · wheel | look · zoom |
| Shift+R | respawn |
| F1 | HUD |
| TAB | editor |
| R · P | record · replay the last recording |

## Architecture

Everything lives in self-contained modules under `src/modules/`. A module exposes one `index.ts`; other modules
import only that. `src/app/` wires the modules together and runs the frame loop. `npm run check:deps` enforces the
graph below.

```
lara      no dependencies (three only)      the character
look      —                                 look settings + shared shader uniforms (resolution, light curve, colour depth, fog)
level     look                              block levels: formats, mesh, light solve, sky, props, collision, loading
hud       —                                 overlay: health, toast, FPS, recording strip
triggers  lara                              level logic boxes
input     lara                              keyboard / mouse -> LaraInput
render    lara, level, look                 stage, object shader, blob shadow, character look
debug     lara, input                       record / replay / ghost
editor    lara, level, triggers, input, look  light rig, triggers, Lara, look, tuning tabs + free camera, undo, copy / paste
app       all                               composition root (src/app/App.ts)
content   level, triggers                   built-in test course
```

Imports use the `@/` alias (`@/modules/lara`). Tooling (editor, debug) consumes the game; the game never imports it.

### Lara (`src/modules/lara`)

Lara can be copied into another project as is: she imports only `three`, and talks to the world through two small
ports (`ports.ts`): a `CollisionPort` (floor / ceiling / ray / sphere push-out) and a `RigPort` (a skeleton to pose).

```
LaraController.ts   holds her state, public API (warp, teleport, impulse, damage, kill, tick, snapshot); wires the pieces
tick/               one 30 Hz tick: control -> animation -> collision -> bookkeeping
states/             ONE FILE PER STATE. { control(L), collide(L) }; index.ts maps state id -> handler
checks/             reusable rules: ceiling, wall, slide, fall, landing, climb up, hang, shimmy, headroom
collision/          probe (floor / ceiling at a point), collideRoom (TR's collision shift), ledge finder
anim/               animSet / animProcess: dispatch tables, end-of-animation commands, speed and gravity
control/            input mapping and the s_* helpers handlers share
camera/             ChaseCamera + the per-state camera hint
data/               WadData (animation database), WadRig (skeleton rendering)
events/Hooks.ts     the event bus
diagnostics/        trace sink: what the debug tooling listens to
snapshot.ts         full simulation state in / out (recordings start from it)
```

How she plays is TR's own: handlers pick a **goal state** from input, the animation's dispatch table decides when the
switch happens, each animation's speed / acceleration moves her, end-of-animation commands do lifts, jump impulses and
the roll's 180°. TR units (1024 = 2 m, 256 = one click = 0.5 m), 30 ticks a second. Floor / ceiling values keep TR's
signs (negative = above her) so OpenLara's thresholds apply unchanged.

**Adding a state:** create `states/<name>.ts` exporting a `StateHandler`, add one line to `states/index.ts`.

**What Lara emits**
- `hooks` (gameplay): `state` `land` `grab` `release` `climb` `slide` `roll` `smash` `impulse` `damage` `death` `scream`
  `footstep` `anim` `respawn_request`; `hooks.onEnter('HANG', fn)` is a shortcut for state changes.
- `tap` (diagnostics, silent when nobody listens): `call` (external warp / teleport / impulse / kill) and `trace`
  (every grab / climb / hang decision with the reason for a refusal). The recorder consumes these.

The game adds `respawn` and `trigger` (plus each trigger's own hook name) on the same bus: `app.hooks.on('*', …)`.

Not done yet: swimming, ladders, monkey bars, corner shimmy, crouch-roll, weapons, pushables. The animations exist in the
WAD; there is just no handler. Footstep / sound commands are emitted as hooks; no audio is played.

### Level (`src/modules/level`)

- `LevelRuntime` owns the loaded level: block model, mesh, light rig, sky, props, `world` (collision). `apply(content)`
  swaps the whole level; `loadLevelFiles(files)` turns files into content.
- Lights are never three.js lights. The rig is solved into per-vertex colours (linear gradient falloff, Gouraud between).
  Overlapping lights do not pile up: they combine with the `overlap` mode of the Look tab (default `max`: the brightest
  one wins, so lights side by side never blow out; `screen` stacks softly without clipping; `add` is the plain sum), then
  the level ambient is added on top. A light has colour + `intensity` (the old separate HDR multiplier `mul` is gone:
  older files get it folded into the intensity on load). The solve runs live on every edit. Per-light occlusion uses a
  voxel DDA through the block grid (on by default). Lara samples the same solve at her position.
- Surfaces steeper than 45° are not walkable: she slides.
- Props (`.glb` items of a project) use the same object shader as Lara with the level's vertex solve; opaque parts block her.
- Billboards (the image items of a project: trees …) are quads that turn around the vertical axis to face the camera (done on
  the GPU, `level/shaders/billboard.*`), alpha cut-out, snapped to the same texture-cell grid as the level, lit by the rig
  as free-standing points (no occlusion), no collision. The quad is 2 m tall × the picture's aspect, times the item's scale.
- The chase camera looks at a velocity-filtered point on her drawn body (root + hips offset), so stairs, climbs and root snaps
  do not jerk it; one wall ray pulls it in instantly and eases it back out. When it is close she dissolves (dithered, like
  TR4's see-through Lara). The drawn pose blends the previous tick's pose into the current one, like her position.
- Rendering defaults to native `devicePixelRatio`; the retro look comes from dithered sampling, triplanar projection and a
  world-anchored 16 cells/m dither grid, not a blurry canvas. Everything about the look is a setting (see Look below).

### Look (`src/modules/look`)

One `look` object holds every setting that changes how the game is drawn, and the shader uniforms for them. The uniforms
are shared by the level shader and the object shader (Lara, props), so one change restyles everything instantly. The
shared GLSL tail is `look.glsl`, included in both shaders as `<lara_look>`. Settings are remembered in this browser
(`localStorage`, key `lara-look`); the defaults reproduce the original look.

| Setting | What it does |
|---|---|
| render scale, smooth upscale | internal resolution (100 % / ½ / ⅓ / ¼ …), upscaled with hard pixels or smoothed |
| cells / m, softness | size of one texture cell on level surfaces (16 = original), how much a cell averages its texture |
| overlap | how overlapping lights combine: `max` / `screen` / `add` |
| gain, gamma, bands | global light brightness, gradient curve (<1 lifts darks), N visible light bands (dithered) |
| saturation, colour levels, dither | colour depth per channel (32 ≈ PS1, 8 = crunchy) with a 4×4 Bayer dither |
| fog, fog colour | exponential distance fog |
| Lara texture size, shading | Lara's own texture quantisation and directional shading (`T.laraTexScale`, `T.laraShade`) |

Presets: original (old additive blend), default, PS1, crunchy, clean.

### Editor (TAB)

The game keeps running; the camera becomes a free orbit (right-drag; Space ×4, Shift ×2, Ctrl ×0.25, E/Q up/down, F frames
the selection).

- **Global edit keys** (every object kind, every tab): **Ctrl+Z** undo, **Ctrl+Y** / **Ctrl+Shift+Z** redo, **Ctrl+C** copy the
  selected light or trigger, **Ctrl+V** paste it at the view centre. Copies carry every property. **Shift+drag** a gizmo
  handle clones the selection and moves the clone (one undo step). **Ctrl+drag** snaps (lights 0.2 m; triggers invert
  their snap checkbox). Undo covers lights, ambient, triggers, spawn, Look settings and tuning; one gesture (a slider
  drag, a gizmo drag, a held key) is one step. History is cleared when a level loads. Text fields keep their own native
  undo / copy / paste.
- **Lights**: add point / spot, move with the translate gizmo, position / intensity / range / colour /
  cone / penumbra / yaw / pitch / occlusion, ambient. Delete, arrows and PgUp / PgDn nudge.
- **Triggers**: boxes in world metres watching Lara's body centre. Kinds: checkpoint, teleport, kill, damage, heal,
  message, light, hook, launch, zone (noGrab, noJump, noClimb, noControl, slippery, speedScale, gravityScale). Fire on
  enter / exit / stay / action. Each firing is announced as hook `trigger` and the box's own hook name.
- **Lara**: teleport to view centre, set spawn, respawn, heal, kill, god mode, control scheme, live hook log.
- **Outliner** (above the tabs): one scrolling list of every object (lights, triggers; later enemies …) with a type filter.
  Click a row to select it and open its tab; × deletes.
- **Look**: the settings table above, live, with presets.
- **Tuning**: every number in `lara/tuning.ts`, live; saved into `level.json`.
- **Level**: *load level* opens a 3dcraft project `.zip` (or `level.bin` + `level.json`); the project's own lights are ignored.
  *export level data* saves everything set up in the editor (lights, ambient, spawn, triggers, tuning, look, sky) as one
  JSON; *load level data* applies such a file to the loaded level (one undo step). Old `level.json` sidecars load too.
- **Replay**: *record* starts / stops a recording (the file downloads on stop, same as **R**); *load replay* plays one back.
- Closing the editor (Tab) hands the mouse back to the game.

### Debug: record, replay, ghost

- **R** starts / stops a recording. Stopping downloads `lara-rec-<time>.json` and replays it as a ghost Lara beside
  you; **P** replays it again. The toast says whether the replay matched or where it diverged.
- A recording holds the full start state, then per rendered frame the delta time, pressed keys and resulting state, every
  hook event, external calls, and the trace. Its `how` field explains the format.
- Replays run through the real controller, so a recording is also a regression test (below).

## Testing

```
npm test               replay every test/fixtures/*.rec.json on aaa.zip, headless, plus the editor tests; fail on the first different frame
npm run test:update    rewrite the golden file after an INTENTIONAL gameplay change
npm run replay -- <level.zip> <recording.json>
```

`npm test` requires the replay to match the recording and every frame (pose, animation, speeds) and every grab / climb
decision to match `aaa.golden.json`, which was produced by the code before the module refactor, so refactors that keep
it green did not change gameplay. A test only covers what its recording does: when you fix or add a mechanic, record a
run that exercises it, drop `<name>.rec.json` (and its level) in `test/fixtures/`, and add a line to `cases` in
`test/replay.test.ts`.

## Formats

- `level.bin`: the 3dcraft block-mesh record (version 2): RLE cells along the cheapest axis, corner offsets at 1/4096
  block, face paints. Byte-identical to 3dcraft's `poly/N.bin`.
- level data (`lara-level-data`, written by *export level data*): `level` {key, blockScale, origin}, `ambient`, `laraSpawn`,
  `lights`, `events` (triggers), `tuning`, `look`, `sky`. The older `level.json` below is a subset of it.
- `level.json`: sidecar with `blockScale` (default 0.5 m), `origin`, `ambient`, `laraSpawn`, `lights`, `sky`, `events`
  (triggers), `tuning`.
- 3dcraft project `.zip`: `scene.bin` (format 3). Block meshes become the level (the largest wins), lights are
  ignored (the rig is built in the editor), `mats/<name>/a.*` become per-face diffuse textures, model items become props,
  image items become billboards. Level data / a `level.json` loaded together with the zip adds lights, spawn, triggers and tuning.

## Assets and tools

- `public/models/lara_wad/`: Lara's skeleton, meshes, 710 animations (states, dispatch tables, commands), keyframes, atlas.
  Generated by `tools/wad/wad2lara.py <Lara_classic.wad>` (needs Python 3; uses the vendored wadblender reader with one fix:
  the animation record's 16.16 speed / acceleration). Only needed to swap the character.
- `tools/headless/`: graphics-free level + Lara for tests. `tools/glsl-hook.mjs` lets node import `.glsl?raw`.
  `tools/check-deps.ts`: module rules.
- The converted assets derive from a TRLE WAD (Core Design / Eidos content): keep them for your own use unless you have
  the rights to redistribute them.
