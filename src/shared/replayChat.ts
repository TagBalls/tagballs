/* A kept game's chat (REPLAY_CHAT_LIVE, server/replaysAll.ts): the lines the room sent during the game, kept in a
   file beside the replay (never inside it) and filtered here for each viewer before any line leaves the server.

   What a line holds: the tick, the sender's ball id, their account id (none for guests and bots), the name shown, the
   team, the scope (all chat, team chat, spectators' chat), the text or the quick phrase id, a bot mark, and for team
   and spectator lines the accounts that received the line live (`to`). Whispers, group chat, direct messages, voice
   and waiting-line chat are never recorded. The room caps a game at CHAT_LINES_MAX lines.

   visibleLines is the one rule for who sees what:
   - all chat: anyone who may watch the replay;
   - team and spectator chat: only accounts in the line's `to` (who got it live), and moderators;
   - an under-13 viewer: no other person's typed lines (as live: server-rs chat.rs); quick chat, bot lines, their own;
   - the viewer's blocked and ignored accounts: left out;
   - an account deleted or waiting to be deleted: its lines left out (and removed from the file: replaysAll.ts scrub). */

const CHAT_LINES_MAX = 2000;
/* the room's own cut (chat.rs: 140 UTF-16 units); kept files take at most this */
const CHAT_TEXT_MAX = 140;
const SCOPE_ALL = 0;
type ChatScope = 0 | 1 | 2;

/* a line as kept */
export interface KeptLine {
  k: number; // tick
  b: number; // ball id
  u: number | null; // account id; null: a guest or a bot
  n: string; // name shown
  tm: number; // team (0 spectators)
  s: ChatScope;
  x: string; // text (a quick line's phrase as shown)
  q?: string; // quick phrase id
  bot?: 1;
  to?: number[]; // team and spectator lines: the accounts that got it live
}
export interface ChatFile {
  v: 1;
  lines: KeptLine[];
}

const int = (v: unknown, lo: number, hi: number): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi ? v : null);
const str = (v: unknown, max: number): string | null => (typeof v === 'string' ? (v.length > max ? v.slice(0, max) : v) : null);
const ACCOUNT_MAX = 2 ** 40;

/* The room's `chat` list (record payload) checked into kept lines: anything malformed is dropped, the list is cut to
   CHAT_LINES_MAX, a team or spectator line without its audience is dropped (nobody could be shown it safely), and the
   lines are sorted by tick. */
function cleanChat(raw: unknown): KeptLine[] {
  if (!Array.isArray(raw)) return [];
  const out: KeptLine[] = [];
  for (const r of raw.slice(0, CHAT_LINES_MAX)) {
    if (!r || typeof r !== 'object' || Array.isArray(r)) continue;
    const o = r as Record<string, unknown>;
    const k = int(o.k, 0, 2 ** 31), b = int(o.b, 0, 65535), tm = int(o.tm, 0, 4), s = int(o.s, 0, 2) as ChatScope | null;
    const n = str(o.n, 40), x = str(o.x, CHAT_TEXT_MAX);
    if (k === null || b === null || tm === null || s === null || n === null || x === null || !x) continue;
    const u = o.u === null || o.u === undefined ? null : int(o.u, 1, ACCOUNT_MAX);
    if (u === null && o.u !== null && o.u !== undefined) continue;
    const line: KeptLine = { k, b, u, n, tm, s, x };
    if (typeof o.q === 'string' && /^[a-z0-9_-]{1,24}$/.test(o.q)) line.q = o.q;
    if (o.bot === 1 || o.bot === true) {
      line.bot = 1;
      line.u = null;
    }
    if (s !== SCOPE_ALL) {
      if (!Array.isArray(o.to)) continue;
      const to = [...new Set(o.to.slice(0, 64).map((v) => int(v, 1, ACCOUNT_MAX)).filter((v): v is number => v !== null))];
      line.to = to;
    }
    out.push(line);
  }
  return out.sort((a, b) => a.k - b.k);
}

export function parseChatFile(text: string): ChatFile | null {
  try {
    const o = JSON.parse(text) as ChatFile;
    if (!o || o.v !== 1 || !Array.isArray(o.lines)) return null;
    return { v: 1, lines: cleanChat(o.lines) };
  } catch {
    return null;
  }
}

