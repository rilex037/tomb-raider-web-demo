/** TR state ids. */
export const ST = {
  WALK: 0, RUN: 1, STOP: 2, JUMP: 3, POSE: 4, BACK_FAST: 5, TURN_R: 6, TURN_L: 7, DEATH: 8, FALL: 9, HANG: 10, REACH: 11, SPLAT: 12,
  LAND: 14, COMPRESS: 15, BACK: 16, GRABBING: 19, TURN_FAST: 20, STEP_R: 21, STEP_L: 22, ROLL_B: 23, SLIDE: 24, JUMP_BACK: 25,
  JUMP_R: 26, JUMP_L: 27, JUMP_UP: 28, FALL_BACK: 29, HANG_L: 30, HANG_R: 31, SLIDE_BACK: 32, ROLL_F: 45, SWAN: 52, FAST_DIVE: 53,
  CROUCH: 71, CRAWL: 80, CRAWL_F: 81, CRAWL_TL: 84, CRAWL_TR: 85, CRAWL_B: 86, CROUCH_TL: 105, CROUCH_TR: 106,
} as const;

/** Animation indices used by the handlers (same numbering as OpenLara / the TR4 WAD). */
export const A = {
  RUN: 0, STAND_L: 2, STAND_R: 3, STAND: 11, LANDING: 24, FALL_HANG: 98, SMASH_JUMP: 32, FALL_FORTH: 34, CLIMB_3: 42, CLIMB_2: 50,
  SMASH_RUN_L: 53, SMASH_RUN_R: 54, RUN_ASC_L: 55, RUN_ASC_R: 56, WALK_ASC_L: 57, WALK_ASC_R: 58, WALK_DESC_R: 59, WALK_DESC_L: 60,
  BACK_DESC_L: 61, BACK_DESC_R: 62, SLIDE_FORTH: 70, FALL_BACK: 93, HANG: 96, STAND_NORMAL: 103, SLIDE_BACK: 104, ROLL_BEGIN: 146, HANG_TO_CROUCH: 287,
} as const;

/** States in which the crouch toggle is read. */
export const GROUND_STATES: ReadonlySet<number> = new Set([
  ST.STOP, ST.POSE, ST.LAND, ST.CROUCH, ST.CRAWL, ST.CRAWL_F, ST.CRAWL_B, ST.CRAWL_TL, ST.CRAWL_TR, ST.CROUCH_TL, ST.CROUCH_TR,
]);
/** States that use the low (crouched) camera. */
export const CROUCH_STATES: ReadonlySet<number> = new Set([
  ST.CROUCH, ST.CRAWL, ST.CRAWL_F, ST.CRAWL_B, ST.CRAWL_TL, ST.CRAWL_TR, ST.CROUCH_TL, ST.CROUCH_TR,
]);
export const HANG_STATES: ReadonlySet<number> = new Set([ST.HANG, ST.HANG_L, ST.HANG_R, ST.GRABBING]);
