
export const RQ_LOG = {
  /* kept this long, and at most this many rows (the oldest go first; World's alarm, server/rankedQueueLog.ts sweepRqLog) */
  keepMs: 90 * 86_400_000,
  keepRows: 20_000,
  /* rows the alarm deletes at most each time (one alarm every 5 minutes) */
  sweepMax: 500,
  latest: 50,
};

/* how a check ended: started (everyone accepted, the room was made), fell (someone did not accept and nobody took the
   seat: the rest back to the front of the line), busy (no server could make the room), restart (World restarted while
   it was open) */
export type RqHow = 'started' | 'fell' | 'busy' | 'restart';

/* One row, as stored and as the route sends it. Every field:
   at: when the check ended (ms); region; game (capture, egg, duel); side: people a side; bots: bot seats a side;
   line: people waiting in this game's line who could play in the region when the match formed (its own people
   included; a back-to-back game: those waiting besides the group; null after a restart); n: people in the match at its
   end; spread: the match's rating spread, best minus worst (null after a restart); gap: the two teams' mean ratings
   apart (null after a restart); waits: each person's time in line when the match formed, seconds, lowest first (empty
   for a back-to-back game and after a restart); hold: how long this match was held, ms, from the first pass that held
   it without a break to the hold's end or its forming (0: the pass before it formed held none of its people; holds
   happen only with the switch on); rep: seats refilled in the check; declined:
   people who pressed Not now or left the line during it; missed: people who did not answer in time; how; next: 1 for a
   back-to-back game's check (the same group's next game), 0 for a match from the line; q: 1 when the ranked queue's
   switch was on in this World */
export interface RqLogRow {
  at: number;
  region: string;
  /* shared/ranked.ts RankedFamily */
  game: 'capture' | 'egg' | 'duel';
  side: number;
  bots: number;
  line: number | null;
  n: number;
  spread: number | null;
  gap: number | null;
  waits: number[];
  hold: number;
  rep: number;
  declined: number;
  missed: number;
  how: RqHow;
  next: 0 | 1;
  q: 0 | 1;
}

