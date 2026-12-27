/* /minis: every mini-game as a card (ui/modeGrid.tsx). Pick one and you're in a public game of it right away (the
   mini-games Quick Play line, server hosted, people only: shared/findGameLive.ts PUBLIC_NO_BOTS); or Party, the line's
   rotation. From Home's More menu and Games. */
import { useEffect, useState } from 'react';
import { MINI_BY_ID, partyPool } from '../../shared/minis';
import { isOnline } from '../lib/net';
import { navigate } from '../lib/router';
import { ModeGrid, type ModePick } from '../ui/modeGrid';

export default function Minis() {
  const [busy, ] = useState(false);
  const [err, ] = useState('');
  const start = async (p: ModePick) => {
    if (busy) return;
    const game = p.kind === 'mini' ? MINI_BY_ID[p.id] : null;
    if (p.kind === 'mini' && !game) return;
    /* (a game with several maps, MiniDef.maps: one at random) */
    const gameMap = game ? (game.maps ?? [game.map])[Math.floor(Math.random() * (game.maps?.length ?? 1))] : undefined;
    /* offline: its map in the Sandbox, the one game that runs in this tab; Party picks one at random */
    if (!isOnline()) {
      const pool = partyPool();
      const map = gameMap ?? pool[Math.floor(Math.random() * pool.length)]?.map;
      if (map) navigate(`/sandbox?map=${encodeURIComponent(map)}`);
      return;
    }
    navigate(game ? `/play?mode=mini&map=${encodeURIComponent(gameMap!)}` : '/play?mode=mini');
  };
  /* /minis?play=<id> (Home's Boostball button): start that game at once, as a click on its card would */
  useEffect(() => {
    const id = new URLSearchParams(location.search).get('play');
    if (id && MINI_BY_ID[id]) void start({ kind: 'mini', id });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className="minis-page">
      {/* (a place of Play's layout, pages/PlayShell.tsx: its title and panel are the layout's; these on its title row) */}
      
      <p className="muted minis-lede">Short, silly games. Pick one and play now.</p>
      {err && <div className="form-err" style={{ marginBottom: 12 }}>{err}</div>}
      <div style={busy ? { opacity: 0.5, pointerEvents: 'none', transition: 'opacity .15s' } : undefined}>
        <ModeGrid pick={(p) => void start(p)} showMain={false} testid="minis-grid" />
      </div>
    </div>
  );
}
