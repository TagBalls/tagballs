/* In-game whispers from a name (shared/whisper.ts): the game page says who can be whispered and opens its chat box
   with "/w Name " typed; player cards and guest names call whisperTo. Nothing is set outside a game. */
export interface WhisperTarget {
  id?: number;
  user?: string;
  name: string;
}

interface WhisperHost {
  /* the in-game name to whisper, or null (not in this game, a bot, or you) */
  nameOf(p: WhisperTarget): string | null;
  /* the room would refuse it: you're a guest in a public game and they haven't messaged you (server/chatGuard.ts) */
  locked?(p: WhisperTarget): boolean;
  start(name: string): void;
}

/* the newest chat box wins (the end screen's chat over the game's); each removes itself when it goes */
const hosts: WhisperHost[] = [];
const host = () => hosts[hosts.length - 1];

export function addWhisperHost(h: WhisperHost) {
  hosts.push(h);
  return () => {
    const i = hosts.indexOf(h);
    if (i >= 0) hosts.splice(i, 1);
  };
}

export const whisperName = (p: WhisperTarget) => host()?.nameOf(p) ?? null;

/* Message on a name: 'ok', 'signin' (a guest in a public game may only reply to someone who messaged them first), or
   null (nobody to message here) */
export function messageState(p: WhisperTarget): 'ok' | 'signin' | null {
  if (!whisperName(p)) return null;
  return host()?.locked?.(p) ? 'signin' : 'ok';
}

export function whisperTo(p: WhisperTarget) {
  const name = whisperName(p);
  if (name && !host()?.locked?.(p)) host()?.start(name);
}

/* the site's sign-in, back to this page after (ui/signInMessage.tsx: from a game, in a new tab) */
export const signInHref = () => `/account?next=${encodeURIComponent(location.pathname + location.search)}`;
