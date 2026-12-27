import { retryProof, signJoin, TICKET_MS } from './hostTicket';
import type { UserLite } from './hostTypes';
import { directOn } from '../shared/directTls';
import type { DirectGo } from '../shared/joinDirect';

/* a Dedicated server's process address, as World's match answers it (worker.ts /ws: `box`) */
const DEDICATED = /^wss:\/\/[a-z0-9.-]+(:\d+)?\/p\/\d{2,5}$/;
/* the hop would send this join to the process's own TLS address (gotoRoomHost `via`) */
export const directOk = (base: string, direct: unknown): direct is string => DEDICATED.test(base) && directOn(direct, base);

interface DirectMint {
  room: string;
  region: string;
  user: UserLite | null;
  /* the poll's address (cf-connecting-ip), for the ticket's network */
  ip: string | null;
  /* the process's address (World boxUrl) and its TLS address, process and retry (World withProc) */
  base: string;
  direct: unknown;
  proc?: unknown;
  retryOk?: boolean;
  /* World's one line for a game opened with a setting changed (worker.ts withNote), as the hop's goto carries it */
  note?: string;
}
export async function mintDirect(key: string, o: DirectMint, now: number): Promise<Omit<DirectGo, 'age'> | null> {
  if (!key || !directOk(o.base, o.direct)) return null;
  /* (the hop's own signer, hostTicket.ts signJoin: the same fields, matched false as for a join by name) */
  const { t, nonce } = await signJoin(key, { room: o.room, region: o.region, user: o.user, matched: false, ip: o.ip, proc: o.proc, base: o.base }, now);
  const retry = o.retryOk ? await retryProof(key, nonce) : undefined;
  /* (life: how long the ticket is good from its signing, so the page counts it down on its own clock, shared/joinDirect.ts) */
  return { to: `${o.direct}/ws`, t, life: TICKET_MS, ...(retry ? { retry } : {}), ...(o.note ? { note: o.note.slice(0, 320) } : {}) };
}
