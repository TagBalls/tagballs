/* Short times for chat and lists, without the chat's code (ui/chat.tsx re-exports them) */
import { MOD_FOREVER } from '../../shared/social';

/* "now", "2m", "1h", "3d" */
export function ago(t: number, now = Date.now()) {
  const s = Math.max(0, (now - t) / 1000);
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

/* how long a mute has left: "for 23h", or nothing when it's for good */
export function mutedFor(until: number) {
  if (until >= MOD_FOREVER) return '';
  const m = Math.max(1, Math.ceil((until - Date.now()) / 60_000));
  return m < 60 ? ` for ${m}m` : ` for ${Math.ceil(m / 60)}h`;
}
