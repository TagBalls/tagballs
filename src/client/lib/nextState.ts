
type NextPhase = 'idle' | 'pressed' | 'marked' | 'refused' | 'going';
export interface NextS {
  s: NextPhase;
  /* failures in a row (5xx, network, the 4 s abort): from the third, the head says so */
  fails: number;
  /* the head's own text (a refusal, a 429's, the unreachable line); '' for the state's usual one */
  text: string;
}
export type NextE =
  | { t: 'press' }
  /* POST /api/wait/next answered 200: the view says next (marked) and whether it carries a go */
  | { t: 'ok'; next: boolean; go: boolean }
  /* any other answer of the line (the GET poll, a join): its you.next and go */
  | { t: 'poll'; next: boolean; go: boolean }
  /* 202: seated in a game World still hears as live (the press is early), or the server's Next cap (not yet): resend
     after its `wait` ms, kept within NEXT_EARLY_MS and NEXT_RESEND_MS */
  | { t: 'early'; wait?: number }
  /* 5xx, a network error, the 4 s abort */
  | { t: 'fail' }
  /* 429: the server's text and its retry (s) */
  | { t: 'busy'; text: string; retry: number }
  /* 409: next-ranked, next-group, next-watch: the server's text */
  | { t: 'refused'; text: string }
  /* 404: a World without /next (old): main's flow */
  | { t: 'gone' }
  | { t: 'leave' }
  /* the page moved to the found game (goReady) */
  | { t: 'moved' };
/* the reducer's answer: the state, and when to send the POST (ms from now), null: leave the schedule as it is,
   'stop': nothing more is sent */
interface NextStep {
  st: NextS;
  send: number | null | 'stop';
}

export const NEXT0: NextS = { s: 'idle', fails: 0, text: '' };
const NEXT_RESEND_MS = 3000;
const NEXT_EARLY_MS = 500;
export const NEXT_ABORT_MS = 4000;
const NEXT_FAILS_SAID = 3;
const NEXT_COPY = { next: 'Next game', joining: 'Joining', finding: 'Finding a game', found: 'Game found', unreachable: "Can't reach the server. Still trying." } as const;

const live = (s: NextPhase) => s === 'pressed' || s === 'marked';

export function nextState(st: NextS, e: NextE): NextStep {
  const keep: NextStep = { st, send: null };
  if (st.s === 'going') return e.t === 'moved' ? { st: NEXT0, send: 'stop' } : keep;
  if (e.t === 'leave') return { st: NEXT0, send: 'stop' };
  if (e.t === 'press') return st.s === 'idle' || st.s === 'refused' ? { st: { s: 'pressed', fails: 0, text: '' }, send: 0 } : keep;
  if (!live(st.s)) return keep;
  switch (e.t) {
    case 'ok':
      if (e.go) return { st: { s: 'going', fails: 0, text: '' }, send: 'stop' };
      /* (marked; or no mark yet, being placed: resend in 3 s either way) */
      return { st: { s: e.next ? 'marked' : 'pressed', fails: 0, text: '' }, send: NEXT_RESEND_MS };
    case 'poll':
      if (e.go) return { st: { s: 'going', fails: 0, text: '' }, send: 'stop' };
      /* (a World restart or a sweep dropped the mark: press again at once) */
      if (st.s === 'marked' && !e.next) return { st: { ...st, s: 'pressed' }, send: 0 };
      return keep;
    case 'early':
      return { st: { s: 'pressed', fails: 0, text: '' }, send: Math.min(NEXT_RESEND_MS, Math.max(NEXT_EARLY_MS, e.wait ?? 0)) };
    case 'fail': {
      const fails = st.fails + 1;
      return { st: { ...st, fails, text: fails >= NEXT_FAILS_SAID ? NEXT_COPY.unreachable : st.text }, send: NEXT_RESEND_MS };
    }
    case 'busy':
      return { st: { ...st, fails: 0, text: e.text }, send: Math.max(NEXT_RESEND_MS, e.retry * 1000) };
    case 'refused':
      return { st: { s: 'refused', fails: 0, text: e.text }, send: 'stop' };
    case 'gone':
      return { st: NEXT0, send: 'stop' };
    case 'moved':
      return keep;
  }
}

/* what the end screen's foot shows: the button's label, whether it takes a press, the head (null: main's own head) */
export function nextView(st: NextS): { button: string; disabled: boolean; head: string | null } {
  switch (st.s) {
    case 'idle':
      return { button: NEXT_COPY.next, disabled: false, head: null };
    case 'refused':
      return { button: NEXT_COPY.next, disabled: false, head: st.text };
    case 'going':
      return { button: NEXT_COPY.joining, disabled: true, head: NEXT_COPY.found };
    default:
      return { button: NEXT_COPY.joining, disabled: false, head: st.text || NEXT_COPY.finding };
  }
}
