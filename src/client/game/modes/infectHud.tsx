/* Infection on the game page: how many are left, whether you're a zombie, and who survived. */
import { INFECT, type ModeResult } from '../../../shared/modes';
import { TEAM_SPEC } from '../../../shared/constants';
import type { GameClient } from '../client';
import { t } from '../../../i18n/t/game';

export const INFECT_TIPS = ['Zombies are green. One touch and you turn.', 'Survivors win if anyone is left at the clock.', 'Zombies win once everyone has turned.', 'A fresh zombie can’t tag for a moment.'];

export function InfectHud({ client }: { client: GameClient }) {
  const st = client.state.mode;
  if (st?.k !== 'infect' || client.state.phase === 'warmup') return null;
  const [z, h] = client.state.score;
  const me = client.me;
  const zombie = me && me.team === INFECT.zombie;
  return (
    <div className="mode-status infect" data-testid="mode-status">
      <span className="infect-count"><b className="z">{z}</b> {z === 1 ? 'zombie' : 'zombies'}</span>
      <span className="dot" aria-hidden>·</span>
      <span className="infect-count"><b className="h">{h}</b> left</span>
      {me && me.team !== TEAM_SPEC && <span className={`infect-you ${zombie ? 'z' : 'h'}`}>{zombie ? 'You’re a zombie' : 'Run'}</span>}
      {st.slow && <span className="muted small">Zombies slower</span>}
      {!!st.hold && <span className="muted small" data-testid="infect-hold">{t('game.infect.hold')}</span>}
    </div>
  );
}

export function InfectEnd({ client, r }: { client: GameClient; r: Extract<ModeResult, { k: 'infect' }> }) {
  const name = (id: number) => client.end?.players.find((p) => p.id === id)?.name ?? client.players.get(id)?.name ?? 'Someone';
  return (
    <div className="mode-end infect">
      {r.left.length ? (
        <p><b>Survived:</b> {r.left.map(name).join(', ')}</p>
      ) : (
        <p><b>Everyone turned.</b> {r.order.length > 1 ? `Last one: ${name(r.order[r.order.length - 1])}.` : ''}</p>
      )}
      <p className="muted small">Patient zero: {name(r.first)}</p>
    </div>
  );
}
