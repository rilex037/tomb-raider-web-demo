import { emptyInput, type LaraInput } from '@/modules/lara/types';
import type { LaraController } from '@/modules/lara/LaraController';

/** the input Lara actually obeys this tick (nothing while disabled or in a no-control zone) */
export function effectiveInput(L: LaraController): LaraInput {
  return (L.mods.noControl || !L.enabled) ? emptyInput() : L.input;
}
