interface KeptLook {
  /* the kept client's room, once it has one */
  room: string | null;
  /* when that client was made (GameClient.born) */
  born: number;
  /* abandoned: its leave was sent and its socket closed (GameClient.abandon) */
  dead: boolean;
  /* the game left on purpose and when (game/joinUrl.ts leftGameAt) */
  left: { id: string; at: number } | null;
}

export function mayShowKept(k: KeptLook): boolean {
  if (k.dead) return false;
  /* (a game joined again after leaving it, by its name from the Games list or a friend: a newer client, shown as any) */
  if (k.left && k.room !== null && k.room === k.left.id && k.born <= k.left.at) return false;
  return true;
}
