
const ECHO_KEEP = 100;

/* a game line in the group chat */
export interface GameEcho {
  key: string;
  name: string;
  user?: string;
  text: string;
  /* a team line (your team's: the room sends no other) */
  toTeam: boolean;
  /* said by you */
  mine: boolean;
  /* performance.now() when it came, as the group's lines' `got` */
  at: number;
}

/* what is read of a game chat line (game/client.ts ChatLine) */
export interface EchoSource {
  id: number;
  name: string;
  text: string;
  toTeam: boolean;
  at: number;
  key: number;
  user?: string;
  system?: boolean;
  spec?: boolean;
  quick?: string;
  whisper?: unknown;
  fun?: string;
  vote?: unknown;
  bot?: boolean;
  note?: unknown;
}

/* a game line as the group's (null: not one for the group chat). game: which game client it came from (one number per
   client, so keys never meet across games); you: your player id there; members: the group's account names, lowercased */
export function echoOf(c: EchoSource, game: number, you: number, members: ReadonlySet<string>): GameEcho | null {
  if (c.system || c.whisper || c.spec || c.quick || c.fun || c.vote || c.bot || c.note || !c.text?.trim()) return null;
  const mine = c.id === you;
  if (!mine && !(c.user && members.has(c.user.toLowerCase()))) return null;
  return { key: `${game}:${c.key}`, name: c.name, user: c.user, text: c.text, toTeam: !!c.toTeam, mine, at: c.at };
}

/* `list` with `fresh` added: each key once, in the order they came, the newest ECHO_KEEP. The same array back when
   nothing was new (so a store can tell). */
export function addEchoes(list: readonly GameEcho[], fresh: readonly GameEcho[], keep = ECHO_KEEP): readonly GameEcho[] {
  const have = new Set(list.map((e) => e.key));
  const add = fresh.filter((e) => !have.has(e.key) && !!have.add(e.key));
  if (!add.length) return list;
  return [...list, ...add].sort((a, b) => a.at - b.at).slice(-keep);
}

/* Game chat (Settings): Off shows none of them, Team only your team's lines and your own. kid: an account under 13
   gets none at all, its own included */
export function echoShown(e: GameEcho, chatShow: 'all' | 'team' | 'off' | undefined, kid = false): boolean {
  if (kid) return false;
  if (chatShow === 'off') return e.mine;
  if (chatShow === 'team') return e.mine || e.toTeam;
  return true;
}

export type GroupItem<L> = { kind: 'group'; key: string; line: L } | { kind: 'game'; key: string; echo: GameEcho };

/* the group's lines and the game's in time order: group lines from before this page (got -Infinity) first, in id order
   as they came; then by when each came here, a group line first on a tie */
export function mergeGroupChat<L extends { id: number; got: number }>(lines: readonly L[], echoes: readonly GameEcho[]): GroupItem<L>[] {
  const out: GroupItem<L>[] = [];
  let i = 0, j = 0;
  while (i < lines.length || j < echoes.length) {
    const l = lines[i], e = echoes[j];
    if (l && (!e || l.got <= e.at)) {
      out.push({ kind: 'group', key: `g${l.id}`, line: l });
      i++;
    } else {
      out.push({ kind: 'game', key: `e${e.key}`, echo: e });
      j++;
    }
  }
  return out;
}
