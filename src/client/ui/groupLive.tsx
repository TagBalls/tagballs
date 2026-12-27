import { useEffect, useState } from 'react';
import type { GameClient } from '../game/client';
import { backToGroup, canEndGame, groupAction, useGroup } from '../lib/group';
import { GROUP_NOM_ON } from '../../shared/groupNomLive';
import { NextChip, PrivateSettings, PublicSettings, whenOf } from './groupSettings';
import { IconX } from './icons';
import { Link } from './bits';
import './groupLive.css';

/* open or shut (groupOpen.ts, so the top bar's group chip opens it without loading the settings) */
import { closeGroupSettings, groupSettingsShown, openGroupSettings, useGroupSettingsOpen } from './groupOpen';
export { openGroupSettings };

export function GroupLivePanel({ client }: { client: GameClient }) {
  const open = useGroupSettingsOpen();
  const g = useGroup();
  const [msg, setMsg] = useState('');
  /* leaving the group (or the game) shuts it */
  useEffect(() => {
    if (!g.code && groupSettingsShown()) closeGroupSettings();
  }, [g.code]);
  useEffect(() => () => closeGroupSettings(), []);
  if (!GROUP_NOM_ON || !open || !g.code || !g.view) return null;
  const view = g.view;
  const you = view.members.find((m) => m.id === view.you);
  const runs = view.leader === view.you || !!view.admin || !!you?.co;
  const leader = view.members.find((m) => m.id === view.leader);
  const red = view.members.filter((m) => m.col === 'red').length, blue = view.members.filter((m) => m.col === 'blue').length;
  const act = async (action: string, body: Record<string, unknown> = {}) => {
    setMsg('');
    try {
      return await groupAction(action, body);
    } catch (e) {
      setMsg((e as Error).message);
      return null;
    }
  };
  /* the room's host (the group's leader in its custom game) pauses from here too */
  const ph = client.state.phase;
  const canPause = !!client.room?.private && !client.room.sandbox && !!(client.me?.host || client.me?.cohost) && (ph === 'countdown' || ph === 'playing' || ph === 'overtime') && !client.end;
  const paused = !!client.state.pause && client.state.pause.go === undefined;
  /* End game: whoever may end it (the custom game's host or co-hosts, a group's leader in a public game only it plays) */
  const canEnd = canEndGame(client);
  const w = whenOf(view);
  const lobby = view.game?.kind === 'private' && view.game.warmup;
  return (
    <div className="glp" role="dialog" aria-label="Group settings" data-testid="group-live" onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') closeGroupSettings(); }}>
      <div className="glp-head">
        <h3>Group settings</h3>
        <NextChip view={view} />
        <button className="icon-btn" aria-label="Close" onClick={() => closeGroupSettings()}><IconX size={16} /></button>
      </div>
      <div className="glp-sub">
        <span className="muted small">
          {!runs ? `${leader?.name ?? 'The leader'} changes these.` : !w ? (lobby ? 'Lobby: changes apply now.' : 'Changes apply to the next game.') : view.game?.kind === 'public' ? 'Changes apply to the next game you start.' : 'Now: applies at once. Next game: when this one ends.'}
        </span>
        {canPause && (
          <button className="btn sm" data-testid="glp-pause" onClick={() => client.send({ t: 'pause', on: !paused })}>{paused ? 'Resume game' : 'Pause game'}</button>
        )}
        { }
        <button className="btn sm" data-testid="glp-back" onClick={() => { closeGroupSettings(); backToGroup(); }}>Back to group</button>
        {canEnd && <button className="btn sm danger" data-testid="glp-end" onClick={() => client.send({ t: 'endGame' })}>{ph === 'countdown' ? 'Cancel start' : 'End game'}</button>}
      </div>
      <div className="glp-body">
        {view.mode === 'public' ? <PublicSettings view={view} lead={runs} both={red > 0 && blue > 0} act={act} /> : <PrivateSettings view={view} lead={runs} act={act} />}
      </div>
      {msg && <p className="err small" role="alert">{msg}</p>}
      <div className="glp-foot">
        <Link to={`/group/${g.code}`} className="btn ghost sm">Group page</Link>
      </div>
    </div>
  );
}
