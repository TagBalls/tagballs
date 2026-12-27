import type { PlayerInfo } from '../../shared/protocol';

const genericName = (n: number) => `Player ${n}`;

type Line = { id: number; name: string; text: string; peer?: number; peerName?: string; funTo?: string; vote?: { names?: string[] } };

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

class GenericNames {
  private nums = new Map<number, number>();
  /* every real name seen for a numbered id, so a line from someone who left still maps */
  private real = new Map<number, string>();
  private next = 1;
  private re: RegExp | null = null;

  /* the number for a person (assigning the next one); bots and you get none */
  numberOf(p: Pick<PlayerInfo, 'id' | 'name' | 'bot'>, you: number): number | null {
    if (p.bot || p.id === you) return null;
    let n = this.nums.get(p.id);
    if (n === undefined) {
      n = this.next++;
      this.nums.set(p.id, n);
    }
    if (p.name && this.real.get(p.id) !== p.name) {
      this.real.set(p.id, p.name);
      this.re = null;
    }
    return n;
  }

  /* a shown copy of the players map: others' names generic; objects for you and bots are the same ones */
  players(raw: ReadonlyMap<number, PlayerInfo>, you: number): Map<number, PlayerInfo> {
    const fresh = [...raw.values()].filter((p) => !p.bot && p.id !== you && !this.nums.has(p.id)).sort((a, b) => a.id - b.id);
    for (const p of fresh) this.numberOf(p, you);
    const out = new Map<number, PlayerInfo>();
    for (const [id, p] of raw) {
      const n = this.numberOf(p, you);
      out.set(id, n === null ? p : { ...p, name: genericName(n) });
    }
    return out;
  }

  /* the generic name for an id already numbered (a sender who left), or null */
  nameFor(id: number | undefined): string | null {
    const n = id === undefined ? undefined : this.nums.get(id);
    return n === undefined ? null : genericName(n);
  }

  /* real names of numbered people inside a text, as whole words, become their generic names */
  text(s: string): string {
    if (!s || !this.real.size) return s;
    if (!this.re) {
      const names = [...new Set(this.real.values())].filter((n) => n.trim().length >= 2).sort((a, b) => b.length - a.length);
      this.re = names.length ? new RegExp(`(?<![\\p{L}\\p{N}_])(${names.map(escape).join('|')})(?![\\p{L}\\p{N}_])`, 'gu') : null;
      if (!this.re) return s;
    }
    const byName = new Map<string, string>();
    for (const [id, name] of this.real) if (!byName.has(name)) byName.set(name, genericName(this.nums.get(id)!));
    return s.replace(this.re, (m) => byName.get(m) ?? m);
  }

  /* a shown copy of a chat line */
  line<L extends Line>(l: L, you: number): L {
    const name = l.id === you ? l.name : this.nameFor(l.id) ?? this.text(l.name);
    const out: L = { ...l, name, text: this.text(l.text) };
    if (l.peerName !== undefined) out.peerName = l.peer === you ? l.peerName : this.nameFor(l.peer) ?? this.text(l.peerName);
    if (l.funTo !== undefined) out.funTo = this.text(l.funTo);
    /* (a bots vote line lists its voters by name: ui/voteLine.ts) */
    if (l.vote?.names) out.vote = { ...l.vote, names: l.vote.names.map((n) => this.text(n)) };
    return out;
  }

  /* a whisper typed to a generic name ("/w "Player 3" hi", Player\ 3, Player 3) goes to the room with the real one,
     which the room resolves. Only a whisper's target: "Player 3" anywhere else in a line is plain text, never a mention
     (numbers are each viewer's own, so it names nobody for the others) */
  realWhisper(text: string): string {
    const m = /^(\/(?:w|whisper|msg)\s+)(?:"Player (\d+)"|Player\\? (\d+))(?=\s|$)/i.exec(text);
    if (!m) return text;
    const n = Number(m[2] ?? m[3]);
    const id = [...this.nums].find(([, v]) => v === n)?.[0];
    const real = id === undefined ? undefined : this.real.get(id);
    if (!real) return text;
    return `${m[1]}${real.includes(' ') ? `"${real}"` : real}${text.slice(m[0].length)}`;
  }
}

type EndLike = { players: readonly Pick<PlayerInfo, 'id' | 'name' | 'bot'>[] };

export class ShownNames<L extends Line, E extends EndLike> {
  playersReal = new Map<number, PlayerInfo>();
  private chatReal: L[] = [];
  private endReal: E | null = null;
  private gn: GenericNames | null = null;
  private kept: GenericNames | null = null;
  private sp: Map<number, PlayerInfo> | null = null;
  private sc: L[] | null = null;
  private se: E | null | undefined;
  private realLine = new WeakMap<L, L>();
  constructor(private you: () => number) {}

  get on() {
    return !!this.gn;
  }
  /* true when it changed; numbers stay for the connection across off and on */
  setOn(on: boolean): boolean {
    if (on === !!this.gn) return false;
    this.gn = on ? (this.kept ??= new GenericNames()) : null;
    this.drop();
    return true;
  }
  private drop() {
    this.sp = null;
    this.sc = null;
    this.se = undefined;
  }
  players(): Map<number, PlayerInfo> {
    return this.gn ? (this.sp ??= this.gn.players(this.playersReal, this.you())) : this.playersReal;
  }
  setPlayers(m: Map<number, PlayerInfo>) {
    this.playersReal = m;
    this.drop();
  }
  chat(): L[] {
    const gn = this.gn;
    if (!gn) return this.chatReal;
    if (!this.sc) {
      this.players();
      const you = this.you();
      this.sc = this.chatReal.map((l) => {
        const v = gn.line(l, you);
        this.realLine.set(v, l);
        return v;
      });
    }
    return this.sc;
  }
  setChat(lines: L[]) {
    this.chatReal = lines.map((l) => this.realLine.get(l) ?? l);
    this.sc = null;
  }
  end(): E | null {
    const gn = this.gn, e = this.endReal;
    if (!gn || !e) return e;
    if (this.se === undefined) {
      this.players();
      const you = this.you();
      this.se = { ...e, players: e.players.map((p) => ({ ...p, name: gn.nameFor(p.bot || p.id === you ? undefined : p.id) ?? p.name })) };
    }
    return this.se;
  }
  setEnd(e: E | null) {
    this.endReal = e;
    this.se = undefined;
  }
  /* a chat text on its way to the room: a whisper to "Player 3" names the real person (the room resolves names) */
  outText(text: string): string {
    return this.gn ? this.gn.realWhisper(text) : text;
  }
}
