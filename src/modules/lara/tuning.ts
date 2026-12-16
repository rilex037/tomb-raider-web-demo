// What is (and is not) tunable now.
//
// Lara's DYNAMICS — run/walk/jump speeds, jump arcs, climb heights, slide speed, shimmy speed, roll
// distance — come straight out of the animation tables in the WAD (speed + acceleration per
// animation, jump commands, set-position commands) and the engine constants below. They are
// exactly the TR numbers, in TR units (1024 = 2 m block, 256 = 1 click = 0.5 m, 30 ticks/s):
//
//   auto step-up ........ up to 384 u (0.75 m); 128–384 plays the step-up animation
//   vault (CLIMB_2) ..... ledge 384–640 u  (0.75–1.25 m)   · pull-up (CLIMB_3) 640–896 u (1.25–1.75 m)
//   jump-up + grab ...... ledge up to 1920 u (3.75 m); 4 m is out of reach
//   gravity ............. 6 u/tick², terminal 128→+1/tick; fall damage from vertical speed:
//                         safe ≤ 140 u/tick (≈4 m jump), 154+ = death (≈8.5 m)
//   slide ............... TR slant > 2 clicks per block (26.6°) can't be climbed; 3 clicks (36.9°) slides
//   hang height ......... bounding box of the hang animation (read from the WAD)
//
// This file only keeps the knobs that are about YOUR MESH LEVEL (a triangle mesh has no TR
// "slant type" or sector flags, so we need thresholds) and the game around her.

export const T = {
  standHeight: 1.5,        // m — headroom needed to stand up on a ledge (CLIMB_2/3 end standing)
  crouchClearance: 1.0,    // m — minimum clearance to crouch / crawl (your table)
  lowCeilingClimb: true,   // vault / pull up onto a ledge whose ceiling is only crouch-high, and end crouched (TR itself refuses the standing climb)
  hangClearance: 0.5,      // m — free space above a ledge to hook the fingers over it
  grabReachAhead: 0.25,    // m — how far in front of her body (radius 0.195 m) a wall may be for a REACH / jump-up ledge grab. OpenLara: 128 u = 0.25 m (≈0.445 m from her centre). Raise it for a more forgiving long jump
  grabTolerance: 0.12,     // m — extra window when testing "hands crossed the ledge this tick"

  // slopes on a mesh (TR floor data stores 2-click vs 3-click slants; a mesh gives a continuous angle)
  walkSlopeDeg: 28,        // ledge tops flatter than this count as standable
  slideSlopeDeg: 36,       // steeper than this she can't climb it, and slides if she stands on it (TR: 2-click diagonal = 35.26°, 3-click = 36.87°)

  // look
  laraTexScale: 0.5,       // texture quantisation: 1 = atlas resolution, 0.5 = the chunky retro look, 0.25 = very chunky
  laraShade: 0.45,         // how much the light direction shades her (0 = flat)

  maxHealth: 100,
  respawnDelay: 3.0,       // s after the death animation starts

  // camera
  cameraDistance: 3.2,
  cameraHeight: 1.15,
  cameraPitch: 14,
};

/** Overwrite tuning values from a saved level (unknown keys and wrong types are ignored; nested objects merge). */
export function applyTuning(saved: Record<string, unknown>): void {
  const live = T as unknown as Record<string, unknown>;
  for (const k of Object.keys(saved)) {
    const cur = live[k];
    if (typeof cur === 'number' && typeof saved[k] === 'number') live[k] = saved[k];
    else if (cur && typeof cur === 'object') Object.assign(cur, saved[k]);
  }
}
