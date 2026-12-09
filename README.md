# Lara — block levels + TR light rig

The Tomb Raider web demo, reduced to its core and wired to [3dcraft](https://github.com/rilex037/3dcraft_godot) block-grid levels.

- **World units are metres**: Lara is 1.6 m tall, the default level is a sealed 10×10 m room (20×20 blocks at 0.5 m, 3 m tall) with a warm ceiling light.
- **No three.js lights anywhere.** Lights are a rig of custom entries, solved into per-vertex colours the way classic TR did it: linear gradient falloff, values start at the level ambient and sum, polygon interiors just Gouraud-interpolate. Solves run live — move a light and the gradients follow every frame.
- **Same retro shaders as the demo**: dithered texture sampling, triplanar world projection (3dcraft's `uv_x/y/z`), material albedos as diffuse. Texture tiling uses 3dcraft's `UvTile` record param (0.3 in the default room = 0.3 repeats per 0.5 m block); the dither grid is world-anchored at 16 cells/m, like the demo's 128-cell UV quantization over its 40-unit floor — never per texture repeat, which collapses into giant flat patches. No PBR, no realtime lighting, unlimited light count. Rendering runs at native `devicePixelRatio`: the retro look comes from the dither, not a blurred canvas.
- **TAB** toggles the light-rig editor (HTML overlay). The game keeps running in realtime while you edit. Every gizmo (bulbs, spot cone wireframes, the manipulator) is editor-mode only. In the editor the camera becomes a free orbit around Lara (right-drag).

## Run

```
npm install
npm run dev        # http://localhost:4200
```

`npm run build` produces `dist/`.

## Controls

| Input | Action |
|---|---|
| W A S D | walk (Shift = sprint, Space = jump) |
| mouse click | pointer-lock camera look |
| **TAB** | toggle the light-rig editor |
| click bulb | select a light (the manipulator appears on it) |
| drag axis / plane handle | move the light along the axis / plane — a port of 3dcraft's `Gizmo.cs` translate tool (constant screen size, fat handles; when handles overlap, the one nearest the camera wins) |
| Shift while dragging | snap to the 0.2 m grid (3dcraft `MoveSnap`) |
| right-drag (editor) | orbit the camera around Lara — grab any axis, including the one hiding behind another head-on |
| DEL / arrows / PgUp PgDn | delete / nudge selected light |
| wheel (editor) | camera zoom |

## Editor

- **+ point / + spot** — new light lands on the surface in the middle of the view.
- Properties: position, intensity, range, colour + HDR multiplier, cone/penumbra/yaw/pitch (spots), **occluded** (per-light: occlusion via voxel DDA through the block grid — classic TR had no shadows, so it's off by default).
- **ambient** — the level's base vertex value (TR room ambient).
- **load** — a 3dcraft project `.zip`, **or** `level.bin` + `level.json` together.

## Debug recording

- **R** starts / stops a recording (red `REC` line at the top). Stopping downloads `lara-rec-<time>.json` and immediately replays it with a ghost; **P** replays the last recording again.
- **load state** (editor panel, below *load*) or `?load=<level>&replay=<url>` replays a recording: a ghost Lara repeats the whole run while you keep playing your own, and disappears when it ends. The toast then says whether the replay matched the recording or where it diverged.
- The file holds the full start state, then per rendered frame the delta time + pressed keys + the resulting state, every hook event, external calls (warp / teleport / impulse / kill) and a trace of every grab / climb / hang decision with the reason for each refusal (`trace[].why`, ledge probes, floor samples). The format is explained in the file's own `how` field, so it can be handed straight to an agent.

## Testing

- `?load=<url>[,<url>…]` loads level files at startup, e.g. `http://localhost:4200/?load=/test/3dcraft-room.zip` or `?load=/test/level.bin,/test/level.json` — the fixtures in `public/test/` are a real 3dcraft project zip (12×8 m painted room, 2 lights) and a `level.bin`+`level.json` pair (8×8 m room with a platform).
- `scripts/` (repo root of the workspace, not the app) holds the fixture generators and a Node round-trip test of the block-mesh record: `node test-poly-roundtrip.mjs` (write → read → compare grid, then write→read→write byte-identical).

## Formats

- `level.bin` — the 3dcraft block-mesh record (version 2): RLE cells along the cheapest axis, corner offsets at 1/4096 block, face paints. Byte-identical to 3dcraft's `poly/N.bin`, so the file can be dropped into a project zip; loaded levels round-trip byte-for-byte.
- `level.json` — the rig sidecar: `blockScale` (default 0.5 m), `origin`, `ambient`, `laraSpawn`, `lights`, and `events: []` reserved for future Lara logic / triggers.
- 3dcraft project `.zip` — `scene.bin` (format 3) is parsed: block-mesh items become the level (largest one wins for now), light items become rig lights, `mats/<name>/a.*` become diffuse textures applied per painted face, **model items (`blob/*.glb`) become props** placed with their pos/quat/scale + the inner normalising node. Props use the exact same object shader as Lara (dithered texture × light, cut-out alpha for leaves) with the level's per-vertex light solve; opaque parts (trunks) block Lara. Images, masks and env are ignored.

## Layout

```
src/level/    bin.ts (BinW/BinR varints), poly.ts (block grid + record IO),
              lightsolve.ts (TR gradient solve + DDA occlusion), levelmesh.ts,
              project.ts (scene.bin parser), zip.ts (project zip reader)
src/editor/   editor.ts — the TAB overlay, gizmos, drag, property panel
src/shaders/  block shader (level) + object shader (lara.*: Lara and every glb prop)
```

## Shadow

Lara's shadow is the TR1 one: a flat, hard-edged, 50% black octagon on the floor under her, turned with her facing, constant size (no soft circle, no shrinking in the air).

## Shadow

Lara has a subtle blob shadow: black at 50% in the centre, radial gradient to fully transparent at the rim, lying on the floor under her.

## Slopes

Surfaces steeper than 45° are not walkable: she slides down them (and can't climb them). The "lip" exception only forgives small bumps *above* the last walkable ground, never drops.
