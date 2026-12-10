import type { TriggerDef } from '@/modules/triggers';

// Triggers edited in the browser are kept per level in localStorage until they are saved into level.json.
const key = (levelKey: string): string => 'lara-triggers:' + levelKey;

export function persistTriggers(levelKey: string, defs: TriggerDef[]): void {
  try { localStorage.setItem(key(levelKey), JSON.stringify(defs)); } catch { /* storage may be unavailable */ }
}

export function restoreTriggers(levelKey: string): TriggerDef[] | null {
  try {
    const raw = localStorage.getItem(key(levelKey));
    return raw ? (JSON.parse(raw) as TriggerDef[]) : null;
  } catch { return null; }
}
