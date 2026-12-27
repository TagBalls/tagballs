import { useEffect, useRef, useState } from 'react';
import { fmtBytes, REPLAY_EXT } from '../game/replay';
import { clearRecent, onOpenError, onRecentChanged, openReplayFile, recentFiles, reopen, takeLaunch, pendingOpenError, clearOpenError, type RecentFile } from '../lib/replayOpen';
import { IconPlay, IconUpload } from '../ui/icons';
import '../ui/replayOpen.css';

const when = (ms: number) => new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

export default function ReplayOpen() {
  const [err, setErr] = useState(pendingOpenError);
  const [busy, setBusy] = useState(false);
  const [recent, setRecent] = useState<RecentFile[]>(recentFiles);
  const file = useRef<HTMLInputElement>(null);
  const run = async (go: () => Promise<string>) => {
    setErr('');
    setBusy(true);
    const why = await go();
    setBusy(false);
    setErr(why);
    if (file.current) file.current.value = '';
  };
  useEffect(clearOpenError, []);
  /* (lib/seo.ts usePageMeta leaves a title a page set: replay paths are game screens there) */
  useEffect(() => void (document.title = 'Open replay file · TagBalls'), []);
  useEffect(() => onRecentChanged(() => setRecent(recentFiles())), []);
  useEffect(() => onOpenError(setErr), []);
  useEffect(() => void takeLaunch((f, h) => void run(() => openReplayFile(f, h))), []);

  return (
    <div className="page ro-page">
      <div className="page-head">
        <div>
          <span className="eyebrow">Replays</span>
          <h1>Open replay file</h1>
        </div>
      </div>
      <div className="ro-drop" data-testid="replay-open-drop">
        <IconPlay size={30} />
        <p>Drop a replay file here</p>
        <input ref={file} type="file" aria-label="Replay file" accept={`${REPLAY_EXT},application/octet-stream`} hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void run(() => openReplayFile(f)); }} />
        <button className="btn primary" disabled={busy} onClick={() => file.current?.click()}><IconUpload size={16} />Choose file</button>
      </div>
      {err && <div className="form-err" role="alert" data-testid="replay-open-err">{err}</div>}
      {recent.length > 0 && (
        <section className="ro-recent" aria-label="Recent files">
          <div className="ro-recent-head">
            <h2>Recent files</h2>
            <button className="btn sm" onClick={clearRecent}>Clear</button>
          </div>
          <ul className="ro-list" data-testid="replay-open-recent">
            {recent.map((r) => (
              <li key={`${r.hash}-${r.id}`}>
                <button className="ro-row" disabled={busy} onClick={() => void run(() => reopen(r))}>
                  <IconPlay size={16} />
                  <span className="ro-name">{r.name}</span>
                  <span className="ro-meta">{when(r.at)} · {fmtBytes(r.size)}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
