import type { VoiceChannel } from '../../shared/voice';

/* a player as the page has them now */
interface MarkPlayer {
  team: number;
  user?: string;
  bot?: boolean;
}

/* the channel a room connection talks on, from the room's tag (no tag: Team) */
export const roomCh = (ch: string | undefined): VoiceChannel => (ch === 'all' ? 'all' : ch === 'nearby' ? 'nearby' : 'team');

/* the channel another player's talking shows on for you, or null: not one you hear */
export function markCh(youTeam: number | undefined, theirTeam: number | undefined, ch: VoiceChannel): VoiceChannel | null {
  if (ch === 'all' || ch === 'nearby' || ch === 'group') return ch;
  return youTeam !== undefined && theirTeam !== undefined && youTeam === theirTeam ? 'team' : null;
}

interface Mark {
  /* how loud (0.3 to 1: the ring's width) */
  lv: number;
  ch: VoiceChannel;
}

/* Everyone talking now that you hear in this game, by player id, with their channel: the room's connections talking
   (already heard by your settings: not muted, close enough on Nearby), group members talking on the group's call
   (matched to this game's players by account; never a bot), and you while you talk. */
export function talkMarks(o: {
  you: number;
  players: ReadonlyMap<number, MarkPlayer>;
  room: readonly { id: number; ch?: string; level: number }[];
  group?: readonly { user?: string; level: number }[];
  self?: { level: number; ch: VoiceChannel } | null;
}): Map<number, Mark> {
  const out = new Map<number, Mark>();
  const youTeam = o.players.get(o.you)?.team;
  for (const r of o.room) {
    if (r.id === o.you) continue;
    const ch = markCh(youTeam, o.players.get(r.id)?.team, roomCh(r.ch));
    if (ch) out.set(r.id, { lv: r.level, ch });
  }
  for (const g of o.group ?? []) {
    const u = g.user?.toLowerCase();
    if (!u) continue;
    for (const [id, pl] of o.players) if (id !== o.you && !pl.bot && pl.user?.toLowerCase() === u && !out.has(id)) out.set(id, { lv: g.level, ch: 'group' });
  }
  if (o.self) out.set(o.you, { lv: o.self.level, ch: o.self.ch });
  return out;
}

/* the mark beside a name: none on your own chat lines, else the talker's (null: not talking, or not one you hear) */
export function markFor(id: number, o: { you: number | null | undefined; chat?: boolean; marks: Readonly<Record<number, VoiceChannel>> | undefined }): VoiceChannel | null {
  if (o.chat && id === o.you) return null;
  return o.marks?.[id] ?? null;
}

/* A group member's mark (the group page, the lobby, the chat panel's group): you while you talk to the group (never
   on your own chat lines); a member the group's call hears talking (Group); else, in a game, the member's player
   talking on a channel you hear there (Team from a teammate, All), by account. */
export function memberMark(id: number, o: { you?: number | null; chat?: boolean; selfSpeaking: boolean; channel: VoiceChannel; peers: readonly { id: number; speaking: boolean; user?: string }[]; user?: string; inGame?: (user: string) => VoiceChannel | null }): VoiceChannel | null {
  if (id === o.you) return !o.chat && o.selfSpeaking && o.channel === 'group' ? 'group' : null;
  if (o.peers.some((p) => p.id === id && p.speaking)) return 'group';
  return o.user && o.inGame ? o.inGame(o.user) : null;
}
