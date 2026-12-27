import { limit } from './limits';
import { networkOf } from '../shared/network';

/* each process's answer, at most this long (setTimeout, so a test's clock moves it) */
export const NAMED_ASK_MS = limit('namedAsk.NAMED_ASK_MS');
/* distinct room ids one client network may start asks for in a start-up window, and in all; past either the join
   waits the old way (for the room's report). The network is networkOf of the edge's own view of the address
   (cf-connecting-ip, passed to World as ?ip=): an IPv4 address as it is, an IPv6 one by its /N, so one home's /N is
   one network (2001:db8:1:2::1 and ::2 share 3 ids; 2001:db8:1:3::1 has its own) */
const NAMED_ASK_PER_IP = limit('namedAsk.NAMED_ASK_PER_IP');
const NAMED_ASK_MAX = limit('namedAsk.NAMED_ASK_MAX');

/* one ask per room id per start-up window: joins naming the same room share it, settled or not (a miss stays a miss:
   those joins wait for the report). null: over a cap, the old wait alone. Lives as long as World's window; clear() at
   its end */
export class NamedAsks<T> {
  private byRoom = new Map<string, Promise<T>>();
  private byIp = new Map<string, Set<string>>();
  constructor(
    private perIp = NAMED_ASK_PER_IP,
    private max = NAMED_ASK_MAX,
  ) {}
  get(room: string, ip: string, start: () => Promise<T>): Promise<T> | null {
    const on = this.byRoom.get(room);
    if (on) return on;
    const net = networkOf(ip);
    const mine = this.byIp.get(net) ?? new Set<string>();
    if (mine.size >= this.perIp || this.byRoom.size >= this.max) return null;
    mine.add(room);
    this.byIp.set(net, mine);
    const p = start();
    this.byRoom.set(room, p);
    return p;
  }
  get size() {
    return this.byRoom.size;
  }
  clear() {
    this.byRoom.clear();
    this.byIp.clear();
  }
}

/* the carry answer that says "the room is here" */
const holdsRoom = (r: unknown): boolean => (r as { refused?: unknown } | null)?.refused === 'already here';

/* settles with the value, or with `late` after ms (the work goes on, its answer unused) */
const capped = <T>(p: Promise<T>, ms: number, late: T): Promise<T> =>
  new Promise<T>((ok) => {
    const t = setTimeout(() => ok(late), ms);
    p.then(
      (v) => (clearTimeout(t), ok(v)),
      () => (clearTimeout(t), ok(late)),
    );
  });

/* the order holders are preferred in when more than one says it holds the room: a process not draining first, then
   the lowest id, then the lowest port. A rule on the processes alone, never on who answered first, so every join in
   the window lands on the same one whatever order the answers come in */
export const holderRank = (a: { id: string; port: number; drain?: boolean }, b: { id: string; port: number; drain?: boolean }): number =>
  Number(!!a.drain) - Number(!!b.drain) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) || a.port - b.port;

/* the first process in `procs`' order (callers sort by holderRank) that says it holds the room, settled as soon as every
   process before it has said no, failed or run out of time; null once all did. Answer order never changes the pick */
export const askHolder = <P>(procs: readonly P[], ask: (p: P) => Promise<unknown>, ms = NAMED_ASK_MS): Promise<P | null> =>
  new Promise<P | null>((done) => {
    /* each process's answer: undefined while it is out, else whether it holds the room */
    const said: (boolean | undefined)[] = procs.map(() => undefined);
    const look = () => {
      for (let i = 0; i < procs.length; i++) {
        if (said[i] === undefined) return;
        if (said[i]) return done(procs[i]);
      }
      done(null);
    };
    if (!procs.length) return done(null);
    procs.forEach((p, i) => {
      void capped(ask(p).then(holdsRoom), ms, false).then((yes) => {
        said[i] = yes;
        look();
      });
    });
  });
