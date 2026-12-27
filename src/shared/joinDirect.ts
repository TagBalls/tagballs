
/* how long World answers repeated polls with the same ticket before it signs a new one: the page keeps a goto for
   GOTO_FRESH_MS (40 s) after its age, so a ticket is dialled within 50 s of its 60 s (hostTicket.ts TICKET_MS) */
export const DIRECT_REUSE_MS = 10_000;

/* the answer's part (WaitView go.dg): `to`, the process's own TLS address and /ws; `t`, the signed ticket; `retry`, its
   retry proof when that process takes one (shared/directTls.ts); `age`, ms since World signed it (the page's own clock
   counts from its arrival less this, never World's clock); `life`, how long the ticket is good from its signing
   (hostTicket.ts TICKET_MS); `note`, World's one line for a game opened with a setting changed, as the hop's goto */
export interface DirectGo {
  to: string;
  t: string;
  retry?: string;
  age: number;
  life: number;
  note?: string;
}

