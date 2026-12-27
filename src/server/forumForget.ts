/* "Forget this account now", for the forum Worker (forum.ts keeps World's answer about a session for up to 30 s of
   reading): World calls forumForget when an account is banned, signs out, or asks to be deleted (which signs it out
   everywhere), and the forum drops what it kept, so the change shows there at once. Best effort: if the forum isn't
   reached, its 30 s run out anyway. Api sets the sender (forumHome.ts: the FORUM binding, or the Node process's core).
   No imports, so moderation.ts, privacy.ts and api.ts can all call it. */
let send: ((userId: number) => void) | null = null;
export function setForumForget(fn: ((userId: number) => void) | null) {
  send = fn;
}
export function forumForget(userId: number) {
  try {
    send?.(userId);
  } catch {
    /* best effort */
  }
}
