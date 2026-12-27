/* The bar someone sees who opened a draft by link (shared/draftLinks.ts): whose it is, what they can do, and a big
 Play. Play is Play here (the game over the editor, from the spawn); Test game makes a private game of it; Join
 playtest goes into the group playtest when one is running. */
import { Link } from '../ui/bits';
import { IconEye, IconPencil, IconPlay } from '../ui/icons';
import './draftLinks.css';

export interface LinkInfo { owner: string; role: 'viewer' | 'editor'; signIn?: boolean; err?: string }

export function LinkBar(props: { info: LinkInfo; busy: boolean; touch: boolean; pt: boolean; onPlay(): void; onTest(): void; onJoinPt(): void }) {
  const { info } = props;
  if (info.err) {
    return (
      <div className="dl-bar err" role="status" data-testid="link-bar">
        <span className="dl-bar-k">{info.err}</span>
        {info.signIn && <Link to="/account" className="btn sm primary">Sign in</Link>}
      </div>
    );
  }
  return (
    <div className="dl-bar" role="status" data-testid="link-bar">
      <span className="dl-bar-k">
        {info.role === 'viewer' ? <IconEye size={16} /> : <IconPencil size={16} />}
        <span>Shared by <b>{info.owner || 'its owner'}</b></span>
      </span>
      <span className="dl-bar-acts">
        {props.pt && <button className="btn sm" onClick={props.onJoinPt} data-tip="Join playtest: go into the group game that's running on this map" data-testid="link-join-pt">Join playtest</button>}
        <button className="btn sm" disabled={props.busy} onClick={props.onTest} data-tip="Test game: a private game of this map with bots" data-testid="link-test">Test game</button>
        {!props.touch && <button className="btn primary dl-play" onClick={props.onPlay} data-tip="Play: try the map with your own ball, right here, from the spawn" data-testid="link-play"><IconPlay size={16} />Play</button>}
      </span>
    </div>
  );
}
