
const RUST_START_POLLS = 150;
const RUST_START_POLL_MS = 100;
export const RUST_START_TRIES = 3;

/** main's loop: wait for "serving" while the process runs, at most polls x pollMs. A process that has exited ends the
    wait at once (it cannot start serving any more), exactly as main's `tb.exitCode === null` condition does */
export async function waitServing(p: { text: () => string; exitCode: () => number | null }, sleep: (ms: number) => Promise<unknown>, polls = RUST_START_POLLS, pollMs = RUST_START_POLL_MS): Promise<void> {
  for (let j = 0; j < polls && !p.text().includes('serving') && p.exitCode() === null; j++) await sleep(pollMs);
}

/** each process's state when the start failed: "eu a 1.2 s", "eu b exited 101", "eu c not yet at 15 s" */
export function startTimes(times: { tag: string; ms: number | null; exited?: number | string | null }[], waitedMs: number): string {
  return times.map((t) => `${t.tag} ${t.ms !== null ? `${(t.ms / 1000).toFixed(1)} s` : t.exited !== undefined && t.exited !== null ? `exited ${t.exited}` : `not yet at ${(waitedMs / 1000).toFixed(0)} s`}`).join(', ');
}

/** a word safe to print: letters only (an apostrophe or hyphen inside, under 20 long), or a number of at most 5 digits,
    with at most a bracket and closing punctuation. Allowed: "error:", "in", "use", "(os", "48)". Forbidden: anything
    with a slash, dot inside, colon inside, @, =, or a digit next to a letter */
const SAFE = /^\(?(?:[A-Za-z](?:[A-Za-z'-]{0,17}[A-Za-z])?|\d{1,5})\)?[:,;.]?$/;

/** a log path with its user part as ~ */
const tildePath = (p: string) => p.replace(/^\/(?:Users|home)\/[^/]+/, '~');

/** the leading words of a line up to the first one that is not plainly a word, then "... (see the log)" */
function keepLeading(line: string, log?: string): string {
  const ws = line.trim().split(/\s+/).filter(Boolean);
  const keep: string[] = [];
  for (const w of ws) { if (!SAFE.test(w) || keep.join(' ').length + w.length > 160) break; keep.push(w); }
  const cut = keep.length < ws.length;
  return `${keep.join(' ') || '(no plain words)'}${cut ? ' ...' : ''}${log ? ` (see the log: ${tildePath(log)})` : cut ? ' (see the log)' : ''}`;
}

/** the first line of a dead process's output that reads as the error (else its first line), leading words only */
export function firstErrorLine(text: string, log?: string): string {
  const ls = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const e = ls.find((l) => /error|panic|fatal|in use|no such file|not found|denied|failed/i.test(l)) ?? ls[0];
  return e === undefined ? `(no output)${log ? ` (log: ${tildePath(log)})` : ''}` : keepLeading(e, log);
}

