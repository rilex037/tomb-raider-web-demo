// Lara — public surface of the module. Nothing outside this folder may be imported by files inside it
// (only `three`), so the folder can be lifted into another project as is.
export { LaraController, type LaraDeps } from '@/modules/lara/LaraController';
export { ChaseCamera, type LookInput } from '@/modules/lara/camera/ChaseCamera';
export { Hooks, type HookFn } from '@/modules/lara/events/Hooks';
export { WadData, type WadAnim } from '@/modules/lara/data/WadData';
export { WadRig } from '@/modules/lara/data/WadRig';
export { ST, A } from '@/modules/lara/ids';
export { STATE_NAMES } from '@/modules/lara/stateNames';
export { T, applyTuning } from '@/modules/lara/tuning';
export { emptyInput, defaultMods, type LaraInput, type LaraMods } from '@/modules/lara/types';
export type { CollisionPort, RigPort, GroundHit, RayHit } from '@/modules/lara/ports';
