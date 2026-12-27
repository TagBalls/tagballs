/* A room back by its name on a Dedicated server after a Backup one (server/backupMove.ts: the whole room moved between
   games, its pages dialing the name again, game/client.ts init): the chat line that says so, else null. Pure, so
   scripts/backup-picked-test.ts runs it in Node. */
const MOVED_LINE = 'Moved to a Dedicated server';
export function movedToDedicated(was: { id: string; runsOn?: string } | null | undefined, now: { id: string; runsOn?: string }): string | null {
  return was && was.id === now.id && was.runsOn === 'cloud' && now.runsOn === 'dedicated' ? MOVED_LINE : null;
}
