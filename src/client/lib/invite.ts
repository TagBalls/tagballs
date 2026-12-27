
const KEY = 'tb:invite';

/* a kept code still young enough, or null */
export function keptInvite(now = Date.now()): string | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { c?: unknown; at?: number } | null;
    
    if (v) localStorage.removeItem(KEY);
  } catch {}
  return null;
}

