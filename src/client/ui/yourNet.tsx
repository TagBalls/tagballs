import { YOUR_NET } from '../../shared/yourNet';
import { useYourNet } from '../game/yourNet';
import { IconWifi } from './icons';
import './yourNet.css';

/* (icon: the tight rows, the game lobby's: the words on hover and to screen readers) */
function YourNetTag({ on = true, icon = false }: { on?: boolean; icon?: boolean }) {
  if (!on) return null;
  return icon ? (
    <span className="yournet-tag yn-icon" data-testid="yournet-tag" title={YOUR_NET} aria-label={YOUR_NET} role="img"><IconWifi size={11} /></span>
  ) : (
    <span className="yournet-tag" data-testid="yournet-tag" title="On the same network as you">{YOUR_NET}</span>
  );
}
/* in a game, by player id (the room's marks for this admin) */
export function YourNetMark({ id, icon = false }: { id: number; icon?: boolean }) {
  return <YourNetTag on={useYourNet(id)} icon={icon} />;
}
