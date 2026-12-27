/* Thumbs-up on the end screen (server/thumbs.ts): one 👍 a game to another player. The button sits in each row of the
   end screen's table; the server says who can get one (EndResult.thumbs) and checks everything again. */
import type { GameClient } from '../game/client';
import type { PlayerInfo } from '../../shared/protocol';
import './thumbs.css';

export function ThumbButton({ client, p }: { client: GameClient; p: PlayerInfo }) {
  const r = client.end;
  const t = client.thumbs;
  if (!r?.thumbs || p.id === client.you || p.bot || !r.thumbs.includes(p.id)) return null;
  const me = client.me;
  /* signed-in players who played; the server checks again */
  const canGive = !!me && me.registered && !me.bot && r.thumbs.includes(client.you);
  const gaveThem = t.gave === p.id;
  if (!canGive) return null;
  const done = !!t.gave;
  return (
    <button
      type="button"
      className={`thumb-btn${gaveThem ? ' on' : ''}`}
      disabled={done || t.sending}
      onClick={() => client.giveThumb(p.id)}
      title={gaveThem ? 'You gave them your 👍' : done ? 'One 👍 a game' : `Give ${p.name} a 👍`}
      aria-label={gaveThem ? `Gave ${p.name} a thumbs up` : `Give ${p.name} a thumbs up`}
      aria-pressed={gaveThem}
      data-testid={`thumb-${p.id}`}
    >
      👍
    </button>
  );
}

/* one line under the table: a refusal, or who gave you one */
export function ThumbNote({ client }: { client: GameClient }) {
  const r = client.end;
  const t = client.thumbs;
  if (!r) return null;
  const name = (id: number) => r.players.find((p) => p.id === id)?.name ?? client.players.get(id)?.name ?? 'Someone';
  if (!t.err && !t.got.length) return null;
  return (
    <p className="thumb-note" aria-live="polite">
      {t.got.length > 0 && <span>👍 from {t.got.map(name).join(', ')}</span>}
      {t.err && <span className="thumb-err">{t.err}</span>}
    </p>
  );
}
