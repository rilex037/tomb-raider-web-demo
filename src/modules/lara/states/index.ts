import { ST } from '@/modules/lara/ids';
import { back } from '@/modules/lara/states/back';
import { backFast } from '@/modules/lara/states/backFast';
import { compress } from '@/modules/lara/states/compress';
import { crawl, crawlBack, crawlForward, crawlTurnLeft, crawlTurnRight } from '@/modules/lara/states/crawl';
import { crouch, crouchTurnLeft, crouchTurnRight } from '@/modules/lara/states/crouch';
import { death } from '@/modules/lara/states/death';
import { fall } from '@/modules/lara/states/fall';
import { fallBack } from '@/modules/lara/states/fallBack';
import { grabbing } from '@/modules/lara/states/grabbing';
import { hang, shimmyLeft, shimmyRight } from '@/modules/lara/states/hang';
import { jump } from '@/modules/lara/states/jump';
import { jumpBack } from '@/modules/lara/states/jumpBack';
import { jumpLeft, jumpRight } from '@/modules/lara/states/jumpSide';
import { jumpUp } from '@/modules/lara/states/jumpUp';
import { reach } from '@/modules/lara/states/reach';
import { rollBack, rollForward } from '@/modules/lara/states/roll';
import { run } from '@/modules/lara/states/run';
import { slide, slideBack } from '@/modules/lara/states/slide';
import { splat } from '@/modules/lara/states/splat';
import { stand } from '@/modules/lara/states/stand';
import { stepLeft, stepRight } from '@/modules/lara/states/step';
import { fastDive, swan } from '@/modules/lara/states/swan';
import { turn } from '@/modules/lara/states/turn';
import { turnFast } from '@/modules/lara/states/turnFast';
import { walk } from '@/modules/lara/states/walk';
import type { StateHandler } from '@/modules/lara/states/types';

/** state id -> handler. A state with no entry does nothing. */
export const STATE_HANDLERS: Readonly<Record<number, StateHandler>> = {
  [ST.WALK]: walk, [ST.RUN]: run,
  [ST.STOP]: stand, [ST.POSE]: stand, [ST.LAND]: stand,
  [ST.JUMP]: jump, [ST.BACK_FAST]: backFast, [ST.BACK]: back,
  [ST.TURN_R]: turn, [ST.TURN_L]: turn, [ST.TURN_FAST]: turnFast,
  [ST.DEATH]: death, [ST.FALL]: fall, [ST.SPLAT]: splat, [ST.COMPRESS]: compress,
  [ST.HANG]: hang, [ST.HANG_L]: shimmyLeft, [ST.HANG_R]: shimmyRight, [ST.REACH]: reach, [ST.GRABBING]: grabbing,
  [ST.STEP_R]: stepRight, [ST.STEP_L]: stepLeft,
  [ST.ROLL_B]: rollBack, [ST.ROLL_F]: rollForward,
  [ST.SLIDE]: slide, [ST.SLIDE_BACK]: slideBack,
  [ST.JUMP_BACK]: jumpBack, [ST.JUMP_R]: jumpRight, [ST.JUMP_L]: jumpLeft, [ST.JUMP_UP]: jumpUp, [ST.FALL_BACK]: fallBack,
  [ST.SWAN]: swan, [ST.FAST_DIVE]: fastDive,
  [ST.CROUCH]: crouch, [ST.CROUCH_TL]: crouchTurnLeft, [ST.CROUCH_TR]: crouchTurnRight,
  [ST.CRAWL]: crawl, [ST.CRAWL_F]: crawlForward, [ST.CRAWL_B]: crawlBack, [ST.CRAWL_TL]: crawlTurnLeft, [ST.CRAWL_TR]: crawlTurnRight,
};
export type { StateHandler } from '@/modules/lara/states/types';
