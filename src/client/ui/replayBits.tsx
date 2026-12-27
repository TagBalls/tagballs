/* The small replay pieces inside a game: the REC dot, and the end screen's link to the saved replay. */
import type { MatchRecorder } from '../game/recorder';
import { useEffect, useState } from 'react';
import { Link } from './bits';
import { NO_TEST_REPLAYS } from '../game/recordsRoom';
import { IconX } from './icons';
import '../game/replay.css';

export function RecDot({ rec, spectating }: { rec: MatchRecorder | null; spectating?: boolean }) {
  /* watching: recording is your call */
  if (rec && !rec.recording && spectating) {
    return (
      <button className="rec-dot idle" onClick={() => rec.arm()} data-tip="Record this game from now" aria-label="Record this game">
        <i />{rec.armed ? 'Waiting for the game' : 'Record'}
      </button>
    );
  }
  if (!rec?.recording) return null;
  return (
    <button className="rec-dot" onClick={() => rec.discard()} data-tip="Stop and discard this recording" aria-label="Recording. Stop and discard">
      <i />REC
    </button>
  );
}

const REPLAY_PILL_MS = 12_000;
export function ReplayLink({ rec, test }: { rec: MatchRecorder | null; test?: boolean }) {
  const [gone, setGone] = useState(false);
  const saved = !!rec && rec.state === 'saved' && !!rec.savedId;
  useEffect(() => {
    if (!saved) return;
    const t = setTimeout(() => setGone(true), REPLAY_PILL_MS);
    return () => clearTimeout(t);
  }, [saved]);
  if (test) return <span className="replay-saved muted" data-testid="replay-saved">{NO_TEST_REPLAYS}</span>;
  if (!rec || gone) return null;
  if (rec.state === 'saving') return <span className="replay-saved muted" data-testid="replay-saved">Saving replay</span>;
  if (!saved) return null;
  return (
    <span className="replay-saved" data-testid="replay-saved" role="status">
      Replay saved
      <Link to={`/replays/${rec.savedId}`} className="link">Watch</Link>
      <button type="button" className="replay-x" data-testid="replay-saved-x" aria-label="Hide" title="Hide" onClick={() => setGone(true)}><IconX size={12} /></button>
    </span>
  );
}
