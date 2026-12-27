/* The end of a course run started from a course's Play (lib/courseTrip.ts): Play again, Next map and Back on the end
   card in place of a custom game's, and back to the page you came from when the room would go to its lobby. */
import { useEffect, useState } from 'react';
import { isCourseMap } from '../../shared/runs';
import type { GameClient } from './client';
import { courseTripFrom, nextCourseId } from '../lib/courseTrip';
import { courseRunNext, coursesBack } from '../lib/coursePick';
import { navigate } from '../lib/router';
import { playForRecord } from '../ui/runRecords';

/* the page this room's run goes back to, or null: a private room a course's Play made, or one the Courses page
   started (lib/coursePick.ts coursesBack), on a course map */
export function courseTripOf(client: GameClient): string | null {
  const room = client.room;
  if (!room?.private || !isCourseMap(client.map?.def)) return null;
  return courseTripFrom(room.code) ?? coursesBack(client.map?.def.id);
}

/* the rooms whose run this page saw end (the end card drew its foot): only then does the lobby send you back */
const ended = new WeakSet<GameClient>();
/* the page to go back to now the room is at its lobby after a run, or null (before the first run: the lobby as ever) */
export function courseBackOf(client: GameClient): string | null {
  return ended.has(client) ? courseTripOf(client) : null;
}

export function CourseEndFoot({ client, from }: { client: GameClient; from: string }) {
  ended.add(client);
  const mapId = client.map?.def.id ?? '';
  const [next, setNext] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let on = true;
    nextCourseId(mapId).then((n) => on && setNext(n), () => {});
    return () => {
      on = false;
    };
  }, [mapId]);
  const host = !!(client.me?.host || client.me?.cohost);
  /* (a run of courses back to back from the Courses page goes on to its next course) */
  const runNext = from === '/courses' ? courseRunNext() : null;
  return (
    <>
      {host && <button className="btn primary" data-testid="course-again" onClick={() => { ended.delete(client); client.send({ t: 'start' }); }}>Play again</button>}
      {runNext ? (
        <button className="btn" data-testid="course-next" onClick={() => navigate(runNext)}>Next map</button>
      ) : next && (
        <button className="btn" data-testid="course-next" disabled={busy} onClick={() => { setBusy(true); playForRecord(next, from).catch(() => setBusy(false)); }}>Next map</button>
      )}
      <button className="btn" data-testid="course-back" onClick={() => navigate(from)}>{from === '/courses' ? 'Back to courses' : 'Back'}</button>
    </>
  );
}

/* the room went to its lobby after the run: back where the run was started from */
export function CourseBack({ from }: { from: string }) {
  useEffect(() => navigate(from), [from]);
  return null;
}
