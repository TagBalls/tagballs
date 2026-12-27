/* A shared replay, /r/<id>: anyone can watch it, signed in or not, in the same viewer as your own replays, with who
 shared it and a "Save to my replays" button (ui/replayShare.tsx). */
import { useEffect, useState } from 'react';
import { SHARING_OFF_MSG, type SharedReplayInfo } from '../../shared/replayShares';
import { Replay, ReplayError, type ReplayMeta } from '../game/replay';
import { api, shownName } from '../lib/api';
import { useMe } from '../lib/me';
import { Link } from '../ui/bits';
import { CloudReplayActions, sharingOn } from '../ui/replayShare';
import { Viewer } from './ReplayView';
import '../game/game.css';
import '../game/replay.css';

interface Loaded {
  replay: Replay;
  meta: ReplayMeta;
  file: ArrayBuffer;
  info: SharedReplayInfo | null;
  mine: boolean;
  canRemove: boolean;
}

/* a kept game's replay: its file, and the lines this viewer may see in place of any chat the file holds */
async function openGame(id: string): Promise<Loaded> {
  throw new ReplayError('This replay is gone or private.');
}

export default function CloudReplay({ id, game }: { id: string; game?: boolean }) {
  const me = useMe();
  const [data, setData] = useState<Loaded | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    let dead = false;
    (async () => {
      try {
        if (game) {
          const g = await openGame(id);
          if (!dead) setData(g);
          return;
        }
        if (!sharingOn()) throw new ReplayError(SHARING_OFF_MSG);
        const [r, res] = await Promise.all([
          api<{ replay: SharedReplayInfo; mine: boolean; canRemove: boolean }>(`/shared-replays/${encodeURIComponent(id)}`),
          fetch(`/api/shared-replays/${encodeURIComponent(id)}/file`, { credentials: 'same-origin' }),
        ]);
        if (!res.ok) throw new ReplayError('This replay isn’t shared anymore.');
        const file = await res.arrayBuffer();
        const replay = await Replay.open(file.slice(0));
        const meta: ReplayMeta = { ...replay.header, id: `shared-${id}`, title: '', starred: false, size: file.byteLength, map: replay.init.map };
        if (!dead) setData({ replay, meta, file, info: r.replay, mine: r.mine, canRemove: r.canRemove });
      } catch (e) {
        if (!dead) setErr(e instanceof ReplayError ? e.message : e instanceof Error && /shared|private/.test(e.message) ? e.message : 'This replay couldn’t be opened.');
      }
    })();
    return () => {
      dead = true;
    };
  }, [id, game]);
  if (err || !data) {
    return (
      <div className="play rv">
        <div className="rv-msg">
          {err ? <p>{err}</p> : <p className="muted">Loading replay</p>}
          {err && <Link to="/" className="btn">TagBalls home</Link>}
        </div>
      </div>
    );
  }
  if (!data.info) return <Viewer replay={data.replay} meta={data.meta} back={me ? '/replays' : '/'} sub="Game replay" />;
  const by = data.info.by ? shownName(data.info.by) : null;
  return (
    <Viewer
      replay={data.replay}
      meta={data.meta}
      back={me ? '/replays' : '/'}
      sub={by ? `Shared by ${by}` : 'Shared replay'}
      actions={<CloudReplayActions id={id} file={data.file} mine={data.mine} canRemove={data.canRemove} mapName={data.info.mapName} />}
    />
  );
}
