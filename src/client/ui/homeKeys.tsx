import { keyLabel, useSettings, type Action } from '../lib/settings';
import { Link } from './bits';

const DIRS: Action[] = ['up', 'left', 'down', 'right'];
/* [words, action]; the menu is Esc's own (not a binding) */
const ROWS: [string, Action][] = [
  ['Powerup', 'action'],
  ['Chat', 'chat'],
  ['Team chat', 'teamChat'],
  ['Taunt', 'funThrow'],
  ['Use item', 'item'],
];

export function HomeKeys() {
  const s = useSettings();
  const k = s.keys;
  /* the move keys as sets, one cap each ("↑←↓→", "WASD"): the first key of every direction, then the second */
  const sets = [0, 1].map((i) => DIRS.map((d) => k[d]?.[i])).filter((set): set is string[] => set.every(Boolean)).map((set) => set.map(keyLabel).join(''));
  const rows = ROWS.map(([words, a]) => [words, k[a]?.[0]] as const).filter((r): r is readonly [string, string] => !!r[1]);
  return (
    <section className="home-keys" data-testid="home-howto" aria-labelledby="home-keys-h">
      <div className="home-side-h">
        <h2 id="home-keys-h">How to play</h2>
        <Link to="/tutorial" className="home-side-more" data-testid="home-howto-tutorial">Quick tutorial</Link>
      </div>
      <p className="home-keys-goal">Grab the other team's flag and bring it home.</p>
      <ul className="home-keys-list">
        {sets.length > 0 && (
          <li className="home-keys-move" data-testid="home-key-move">
            <span className="home-keys-caps">{sets.map((c, i) => <kbd key={i}>{c}</kbd>)}</span>
            <span>Move</span>
          </li>
        )}
        {rows.map(([words, code]) => (
          <li key={words} data-testid={`home-key-${words.toLowerCase().replace(' ', '-')}`}>
            <span className="home-keys-caps"><kbd>{keyLabel(code)}</kbd></span>
            <span>{words}</span>
          </li>
        ))}
        <li data-testid="home-key-menu">
          <span className="home-keys-caps"><kbd>Esc</kbd></span>
          <span>Scores and menu</span>
        </li>
      </ul>
    </section>
  );
}
