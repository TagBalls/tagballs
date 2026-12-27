const g = globalThis as { __TB_ADAPT?: boolean; process?: { env?: Record<string, string | undefined> } };
const e = g.process?.env?.TB_ADAPT;
export const ADAPTIVE = g.__TB_ADAPT !== undefined ? g.__TB_ADAPT : e === '1' ? true : false;

/* a stall is a gap of several send intervals, never one late packet: at least STALL_INTERVALS intervals (three ticks
   at 60 a second) and over STALL_MS */
export const STALL_MS = 50;
export const STALL_INTERVALS = 3;
/* and it stands out of the link's own lateness (adapt-03): the gap's part over what the room sent must be more than
   JITTER_K times the smoothed jitter (the running median of that part's size over every snapshot). Jitter alone, of any
   size, makes late packets in proportion to itself and so no stalls; a lost segment costs a retransmit, a round trip
   or more, whatever the jitter. */
export const JITTER_K = 8;
/* the page's own hitch: a gap between two frames this long over a stall means the page, not the link, was late */
export const OWN_HITCH_MS = 40;
/* Whose fault: a mark needs the page's own evidence that its
   link, not the room, held things up. The evidence is the input echo: each snapshot says the newest input the room had
   heard when it made it (ack + queued), so the page knows the OLDEST input it sent that the room had not heard, sent at
   `u`. `stale` = arrival - u - rtt, where rtt is the least echo (a snapshot's arrival less the send of the newest input
   it heard) of the last ECHO_WINDOW_MS. Over a link at its usual speed it is under the link's jitter. It grows when the
   snapshot left the room long before it arrived (the way down held it) or when the input has been on its way up too
   long (the way up held it). A room that stopped hears everything at once when it runs again, so its snapshots are
   fresh: `stale` stays small however long it stopped.
   Two marks, each its own bar:
   - a down stall: the gap rule above (gap, intervals, JITTER_K) AND stale > max(STALE_MS, STALE_K x jitter)
   - an up stall (the acknowledgement lag, first class): stale > max(ACK_MS, ACK_K x jitter) on a snapshot that came on
     time; uplink-only loss shows here and nowhere else.
   With no input in flight a snapshot carries no evidence, so while the detector is armed (on a WebSocket, Auto, not
   pinned) the page's heartbeat (its current keys when they did not change) goes every ECHO_EVERY ticks, not 15: an
   input is always in flight to date the room by. Cost: about 11 more input messages a second up, about 0.7 KB/s with
   TCP's headers, only while armed; one more input a 4 ticks for the room to read. */
export const STALE_MS = 25;
export const STALE_K = 6;
export const ACK_MS = 150;
export const ACK_K = 8;
export const ECHO_WINDOW_MS = 10_000;
export const ECHO_EVERY = 4;
/* Sustained, not a spike (adapt-02): a stall is marked only when the last mark is MARK_APART_MS old, so a second holds
   one mark however many stalls or however long a gap; the detector fires when FIRE_MARKS marks lie inside
   FIRE_WINDOW_MS: stalls in five different seconds of ten. A delay spike or two a minute, a Wi-Fi scan, one long
   freeze: one mark each, never five. Loss on TCP stalls again and again: 5% loses three snapshots a second.
   The slow rule (adapt-03): SLOW_MARKS marks inside SLOW_WINDOW_MS also fire: loss that comes in bursts with quiet
   seconds between (a burst every few seconds) never fills five seconds of ten. Fifteen, not fewer: a link that holds a
   packet 4 times a minute and loses nothing must stay under it.
   Measured: scripts/adapt-trigger-test.ts (simulated links, and the recorded 0, 0.5 and 1% traces). */
export const MARK_APART_MS = 1000;
export const FIRE_MARKS = 5;
export const FIRE_WINDOW_MS = 10_000;
export const SLOW_MARKS = 15;
export const SLOW_WINDOW_MS = 60_000;
/* A move (client.ts pathSnap): at most MOVE_TRIES a game; after one that did not happen, none for MOVE_COOL_MS and the
   detector starts from nothing; the dial waits a random time up to MOVE_JITTER_MS, so the pages behind one stalled
   room or network do not all dial in the same second (tests: globalThis.__TB_ADAPT_JITTER, ms); the room's answer to
   the move key ask is waited for MOVE_ASK_MS. */
export const MOVE_TRIES = 2;
export const MOVE_COOL_MS = 30_000;
const MOVE_JITTER_MS = 2000;
export const MOVE_ASK_MS = 3000;
/* a room that answers "no key now" (it gives MOVE_KEYS_A_SECOND a process, server-rs ticket.rs: a stall of its own
   makes every page ask together) is asked again MOVE_NOKEY_MS to three times that later, MOVE_ASKS asks a game at most;
   such an answer is not one of the MOVE_TRIES */
export const MOVE_NOKEY_MS = 5000;
export const MOVE_ASKS = 6;
export const moveJitter = () => {
  const j = (globalThis as { __TB_ADAPT_JITTER?: number }).__TB_ADAPT_JITTER;
  return Math.random() * (typeof j === 'number' ? j : MOVE_JITTER_MS);
};
/* On WebTransport the page counts the snapshots that never came, in stretches: a stretch ends at a game's end, when the
   player leaves, or after STRETCH_MS measured (a Hangout, the Sandbox, a room played game after game with no end); a
   tab closed mid-game leaves its stretch on the device, judged at the next start (lib/netPath.ts). A stretch with
   CLEAN_LOSS or more of its snapshots missing, and at least LOSSY_MIN_MISSING of them, is lossy: the device stays on
   WebTransport and its clean time starts again from zero. Any other stretch adds to the device's clean time, across
   games and page loads; once that reaches CLEAN_MIN_MS with under CLEAN_LOSS missing, the next game starts on the
   WebSocket. */
export const CLEAN_LOSS = 0.001;
export const CLEAN_MIN_MS = 180_000;
export const LOSSY_MIN_MISSING = 2;
export const STRETCH_MS = 180_000;
/* the stretch in progress is kept on the device this often (measured time), so a closed tab loses at most this much */
export const KEEP_MS = 10_000;
/* a session that never opened (UDP blocked): Auto does not dial again from this device for this long */
export const UDP_RETRY_MS = 24 * 3600_000;
