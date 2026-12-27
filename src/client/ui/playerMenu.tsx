/* In a game: another player's menu, opened by clicking their name on the Tab scoreboard or the end screen. Profile
   (accounts; Add friend is on it), Message,
   Mute chat (lib/ignore.ts: hides their chat, whispers, emotes and horns for you), Mute horn (only their horn's sound:
   ui/hornMute.tsx), Mute voice (their voice, kept with
   your account: ui/voiceHud.tsx) and, in public games, Vote to kick
   (shared/voteKick.ts; the server checks every rule; players only, of players), and Invite to group for a player with
   an account (ui/groupInvite.tsx). Spectators' names on the scoreboard open it too. */
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { usesReservedName, type PlayerInfo } from '../../shared/protocol';
import { TEAM_SPEC } from '../../shared/constants';
import { voteKickOffered } from '../../shared/voteKick';
import type { GameClient } from '../game/client';
import { openCard } from '../lib/social';
import { messageState, whisperTo } from '../lib/whisper';
import { SignInToMessage } from './signInMessage';
import { Clean } from '../lib/cleanText';
import { IgnoreButton } from './IgnoreButton';
import { VoiceMuteButton } from './voiceHud';
import { HornMuteButton } from './hornMute';
import { InviteToGroupButton } from './groupInvite';
import { goToMsg } from '../lib/goTo';

/* how many people are playing (on a team: not spectators, bots or spare balls); only they vote and can be voted out */
const peopleIn = (client: GameClient) => [...client.players.values()].filter((p) => !p.bot && !p.spare && p.team !== TEAM_SPEC).length;

/* vote kick is offered here at all (public, not 1 v 1, 3 or more people) */
function voteKickHere(client: GameClient) {
  const room = client.room;
  return !!room && voteKickOffered({ isPrivate: !!room.private, teamSize: room.settings?.teamSize ?? 4, people: peopleIn(client) });
}

/* Vote to kick, or your vote on the one going ("Voted 2 of 3") */
function VoteKickButton({ client, p, mini }: { client: GameClient; p: PlayerInfo; mini?: boolean }) {
  if (p.id === client.you || p.bot || p.spare || p.team === TEAM_SPEC || client.players.get(client.you)?.team === TEAM_SPEC || !voteKickHere(client)) return null;
  const v = client.state.kick;
  const on = v?.id === p.id;
  const mine = on && v.votes.includes(client.you);
  const busy = !!v && !on;
  const label = mine ? `Voted ${v.votes.length} of ${v.need}` : on ? `Vote to kick ${v.votes.length} of ${v.need}` : 'Vote to kick';
  return (
    <button
      type="button"
      className={mini ? `vk-mini${on ? ' on' : ''}` : `btn sm ghost vk-btn${on ? ' on' : ''}`}
      disabled={mine || busy}
      title={busy ? `A vote to kick ${client.players.get(v!.id)?.name ?? v!.name} is going` : undefined}
      aria-pressed={mine}
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => {
        e.stopPropagation();
        client.send({ t: 'voteKick', id: p.id, name: client.realName(p.id) ?? p.name });
      }}
    >
      {label}
    </button>
  );
}

/* the name on the Tab scoreboard: a click opens the player's menu. Opened from the keyboard (Enter or Space on the
   name), focus moves to its first button and Esc brings it back to the name; a mouse click leaves focus where it was,
   so the game keeps its keys. */
export function PlayerMenuName({ client, p, className }: { client: GameClient; p: PlayerInfo; className?: string }) {
  const [at, setAt] = useState<{ left: number; top: number; keys: boolean } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const nameBtn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!at) return;
    if (at.keys) box.current?.querySelector<HTMLElement>('button:not(:disabled), a[href]')?.focus();
    const close = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setAt(null);
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      if (at.keys) nameBtn.current?.focus();
      setAt(null);
    };
    window.addEventListener('pointerdown', close, true);
    window.addEventListener('keydown', esc, true);
    return () => {
      window.removeEventListener('pointerdown', close, true);
      window.removeEventListener('keydown', esc, true);
    };
  }, [at]);
  const cls = `pname ${className ?? `sb-name${usesReservedName(p) ? ' reserved' : ''}`}`;
  return (
    <>
      <button
        ref={nameBtn}
        type="button"
        className={cls}
        aria-haspopup="dialog"
        aria-expanded={!!at}
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => {
          e.stopPropagation();
          const r = e.currentTarget.getBoundingClientRect();
          setAt(at ? null : { left: Math.max(8, Math.min(r.left, window.innerWidth - 248)), top: Math.min(r.bottom + 4, window.innerHeight - 200), keys: e.detail === 0 });
        }}
      >
        <Clean name text={p.name} />
      </button>
      {at &&
        createPortal(
          <div ref={box} className="pmenu" role="dialog" aria-label={p.name} data-testid="pmenu" style={{ left: at.left, top: at.top }} onKeyDown={(e) => e.stopPropagation()} onKeyUp={(e) => e.stopPropagation()}>
            <b className="pmenu-name"><Clean name text={p.name} /></b>
            <div className="pmenu-acts">
              {p.user && (
                <button type="button" className="btn sm ghost" onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAt(null); openCard({ user: p.user!, name: p.name, flair: p.flair, level: p.level, hideLevel: p.hideLevel, plus: p.plus, title: p.title, board: p.board }, { clientX: r.left, clientY: r.bottom }); }}>
                  Profile
                </button>
              )}
              {messageState(p) === 'signin' ? (
                <SignInToMessage className="btn sm ghost" onClick={() => setAt(null)} />
              ) : (
                <button type="button" className="btn sm ghost" onMouseDown={(e) => e.preventDefault()} onClick={() => { setAt(null); whisperTo(p); }}>Message</button>
              )}
              {!p.bot && <InviteToGroupButton user={p.user} />}
              {(() => {
                const m = goToMsg(client.room, client.players.get(client.you), p);
                return m && <button type="button" className="btn sm ghost" data-testid="pmenu-goto" onClick={() => { setAt(null); client.send(m); }}>Go to</button>;
              })()}
              <IgnoreButton player={{ id: p.id, user: p.user, name: p.name }} chat />
              {p.id !== client.you && <HornMuteButton player={{ id: p.id, user: p.user, name: p.name, bot: p.bot }} />}
              <VoiceMuteButton p={p} />
              <VoteKickButton client={client} p={p} />
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
