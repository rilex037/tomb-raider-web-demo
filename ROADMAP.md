# Roadmap

## WIP: cleanup + refactor (no gameplay change)
- All imports via `@/`
- Lara as self-contained module: controller only injects pieces; one file per state handler, collision check, camera hint and event
- Debug / recorder / replay / ghost live outside Lara; Lara only emits, debug consumes
- Level handling, loading and editor each a self-sustained module (extractable to another project)
- Single-responsibility split of App.ts, editor.ts, controller.ts
- Remove old debug code; replay + ghost become the regression test
- Decide whether the Python tools stay (wad2lara.py is needed; the rest of tools/test is probably replaceable)
- Rewrite README as the single canonical doc (fold in LARA.md)
- Simplify / consolidate code without changing behaviour
- Acceptance: a long replay recorded before the refactor must match after it, 100%

## Next: update all dependencies to latest
- three (currently r128) and @types/three (already 0.180, so they're mismatched today)
- vite (currently 2.x), plus whatever Node version it requires
- typescript, eslint, typescript-eslint, @eslint/js
- Fix breakage: GLTFLoader import path, colour management / output encoding, custom ShaderMaterial shaders (block, lara, sky), vite config and `?raw` imports
- Acceptance: the same replay still matches (simulation must be identical), and the rendered look is checked by eye, since the shaders may shift with newer three colour handling
- Lockfile regenerated, `npm run typecheck`, `lint` and `build` all clean

## Then: Tauri desktop build
- Wrap the Vite app in Tauri
- Native file access for level load / edit / save
- One small file-access interface so the browser version still works
- Test WebGL shaders on Windows / Mac / Linux webviews (fall back to Electron if flaky)

## Backlog
- Swimming/wading, ladders, monkey bars, corner shimmy, crouch-roll/sprint, pistols, pushables
- Audio for the footstep and sound hooks