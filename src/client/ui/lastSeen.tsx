/* Last on and last game: the line under a friend (Friends page, Online now) and the profile pills.
 Data: Friend.lastOn / lastGame, OnlineData.offline, GET /api/users/<name>/seen (server: src/server/social.ts). */
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { MODE_LABEL, type MapMode } from '../../shared/mapModes';
import { agoText, type LastGame, type SeenData } from '../../shared/social';
import './social.css';

/* "Volt, won 2 days ago" (or "lost", or nothing for a tie) */
function lastGameText(g: LastGame, now = Date.now()) {
  const when = agoText(g.at, now);
  const how = g.result === 1 ? 'won ' : g.result === -1 ? 'lost ' : '';
  return `${g.map || 'A map'}, ${how}${when}`;
}

const modeOf = (g: LastGame) => MODE_LABEL[g.mode as MapMode] ?? 'Capture the flag';
const tip = (g: LastGame) => `${modeOf(g)} · ${new Date(g.at).toLocaleString()}`;

export const lastGameTip = (g: LastGame | null | undefined) => (g ? `Last game: ${lastGameText(g)} (${modeOf(g)})` : undefined);

/* Profile: online now, or last on, and the last game. Nothing when they hide when they're online. */
export function ProfileSeen({ name }: { name: string }) {
  const [d, setD] = useState<SeenData | null>(null);
  useEffect(() => {
    let live = true;
    setD(null);
    api<SeenData>(`/users/${encodeURIComponent(name)}/seen`).then((r) => live && setD(r)).catch(() => {});
    return () => {
      live = false;
    };
  }, [name]);
  if (!d || !d.state) return null;
  const g = d.lastGame;
  return (
    <>
      {d.state === 'game' ? (
        <span className="pill green seen-pill"><i />In a game</span>
      ) : d.state === 'site' ? (
        <span className="pill green seen-pill"><i />Online</span>
      ) : d.lastOn ? (
        <span className="pill gray seen-pill" title={new Date(d.lastOn).toLocaleString()}><i />Last on {agoText(d.lastOn)}</span>
      ) : null}
      {g && (
        <span className="pill gray seen-game" title={tip(g)}>
          Last game: {g.mode !== 'ctf' && MODE_LABEL[g.mode as MapMode] ? `${MODE_LABEL[g.mode as MapMode]} on ` : ''}{lastGameText(g)}
        </span>
      )}
    </>
  );
}
