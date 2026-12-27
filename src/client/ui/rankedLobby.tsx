import { useEffect, useRef, useState } from 'react';
import { t } from '../../i18n/t/game';
import { chatRanked, declineRanked, readyRanked, voteRanked } from '../lib/rankedLine';
import type { RkView } from '../lib/rankedRules';
import { keyLabel, lobbyFeedback, lobbyLinesShown } from '../lib/rankedRules';
import { useSettings } from '../lib/settings';
import { isHiddenUser, useIgnores } from '../lib/ignore';
import { setFeedbackLobby } from '../lib/feedback';
import { LOBBY_QUICK, RANKED_LOBBY, RANKED_TEAMCHAT_LIVE, type LobbySeat, type RankedLobby } from '../../shared/ranked';
import { QUICK_BY_ID } from '../../shared/quickChat';
import { FLAG_KIND_NAME } from '../../shared/captureLive';
import { useBuiltinMapDefs } from '../lib/builtinMap';
import { MapPreview } from './MapPreview';
import { cleanText } from '../lib/cleanText';
import { ChatFilters } from './chatFilters';
import { breakNow } from '../lib/gameBreak';
import { rankedBreakOn } from '../../shared/rankedBreak';
import './rankedLobby.css';

type V = Extract<RkView, { k: 'check' }> & { lobby: RankedLobby };
const noFocus = (e: React.PointerEvent) => e.preventDefault();

export default function RankedLobbyCard({ v, keyCode, title, what }: { v: V; keyCode: string; title: string; what: string }) {
  const L = v.lobby;
  const joined = v.me;
  const people = L.teams.flat().filter((s) => !s.bot);
  const inNow = people.filter((s) => s.in).length;
  /* (Send feedback opened while the lobby is up carries its id and the lines this player saw, in that report only) */
  const seen = useRef<RankedLobby['chat']>([]);
  useEffect(() => setFeedbackLobby(() => lobbyFeedback(v.id, seen.current, (q) => QUICK_BY_ID[q]?.text ?? q)), [v.id]);
  return (
    <div className="rk-card rk-offer rk-lobby" role="alertdialog" aria-live="polite" aria-label={title} data-testid="rk-lobby">
      <div className="rk-head">
        <div className="rk-text">
          <b>{title}</b>
          <span className="rk-what" data-testid="rk-card-what">{what}</span>
        </div>
        {v.go !== null && v.go !== undefined ? (
          <span className="rkl-go" data-testid="rkl-go">{t('game.rankedLobby.starting', { n: v.go })}</span>
        ) : (
          <span className="rk-left" data-testid="rk-card-left" aria-label={t('game.rankedDock.leftLabel', { n: v.left })}>{v.left}<small>s</small></span>
        )}
      </div>
      <div className="rkl-teams" data-testid="rkl-teams">
        {L.teams.map((team, k) => (
          <ul key={k} className={`rkl-team ${k ? 'blue' : 'red'}`} aria-label={k ? t('game.rankedLobby.blue') : t('game.rankedLobby.red')} data-testid={`rkl-team-${k + 1}`}>
            {team.map((s, i) => <Seat key={i} s={s} />)}
          </ul>
        ))}
      </div>
      <Maps v={v} />
      {joined ? <Chat v={v} seen={seen} /> : null}
      <PullNote L={L} joined={joined} />
      <div className="rkl-foot">
        <span className="rk-count" data-testid="rk-card-ready">{t('game.rankedLobby.joined', { n: inNow, of: people.length })}</span>
        {joined && L.auto && (v.go === null || v.go === undefined) && (
          <div className="rk-acts">
            <button type="button" className="btn ghost" onPointerDown={noFocus} onClick={() => void declineRanked(v.id)} data-testid="rk-decline">{t('game.rankedDock.notNow')}</button>
          </div>
        )}
        {!joined && (
          <div className="rk-acts">
            <button type="button" className="btn primary" onPointerDown={noFocus} onClick={() => void readyRanked(v.id)} data-testid="rk-ready">{t('game.rankedLobby.join', { key: keyLabel(keyCode) })}</button>
            <button type="button" className="btn ghost" onPointerDown={noFocus} onClick={() => void declineRanked(v.id)} data-testid="rk-decline">{t('game.rankedDock.notNow')}</button>
          </div>
        )}
      </div>
      <div className="rk-bar" style={{ transform: `scaleX(${Math.min(1, v.left / Math.max(1, L.of / 1000))})` }} />
    </div>
  );
}

/* The ranked pull (shared/rankedBreak.ts): who is in a Casual game's overtime (World's names), and, joined from your
   own Casual game, when you move */
function PullNote({ L, joined }: { L: RankedLobby; joined: boolean }) {
  const b = joined && rankedBreakOn() ? breakNow() : null;
  if (!L.ot?.length && !b) return null;
  return (
    <div className="rkl-pull" role="status" data-testid="rkl-pull">
      {L.ot?.map((n, i) => <span key={i} data-testid="rkl-pull-ot">{t('game.rankedLobby.overtime', { name: cleanText(n, true) })}</span>)}
      {b && b.mo !== 'ot' && b.mo !== 'wait' && <span data-testid="rkl-pull-me">{b.mo === 'carry' ? t('game.rankedLobby.moveAfterFlag') : t('game.rankedLobby.moveAtBreak')}</span>}
    </div>
  );
}

function Seat({ s }: { s: LobbySeat }) {
  if (s.bot) return <li className="rkl-seat bot" data-testid="rkl-seat-bot">{t('game.rankedLobby.bot')}</li>;
  return (
    <li className={`rkl-seat${s.in ? ' in' : ''}${s.me ? ' me' : ''}`} data-testid={s.in ? 'rkl-seat-in' : 'rkl-seat-wait'}>
      <span className="rkl-dot" aria-hidden />
      <span className="rkl-name">{s.name && s.in ? cleanText(s.name, true) : s.me && s.name ? cleanText(s.name, true) : t('game.rankedLobby.waiting')}</span>
    </li>
  );
}

function Maps({ v }: { v: V }) {
  const L = v.lobby;
  const defs = useBuiltinMapDefs(L.maps.map((m) => m.id));
  if (L.maps.length < 2) return null;
  /* (the vote closed: the room is being made on L.pick; counts frozen, no more votes) */
  const closed = !!L.pick;
  return (
    <div className="rkl-maps-wrap">
      <span className="rkl-label" id={`rkl-pick-${v.id}`}>{t('game.rankedLobby.pick')}</span>
      <div className="rkl-maps" role="group" aria-labelledby={`rkl-pick-${v.id}`} data-testid="rkl-maps">
        {L.maps.map((m) => {
          const mine = L.vote === m.id;
          const pick = L.pick === m.id;
          const def = defs[m.id];
          return (
            <button key={m.id} type="button" className={`rkl-map${mine ? ' mine' : ''}${pick ? ' pick' : ''}${closed && !pick ? ' out' : ''}`} aria-pressed={mine} aria-current={pick || undefined} disabled={closed} title={m.name} onPointerDown={noFocus} onClick={() => void voteRanked(v.id, m.id)} data-testid={`rkl-map-${m.id}`}>
              <span className="rkl-art">{def ? <MapPreview def={def} maxW={132} maxH={74} eager /> : null}</span>
              <span className="rkl-mname">{m.name}</span>
              {m.flag && <span className="rkl-flag">{FLAG_KIND_NAME[m.flag]}</span>}
              <span className="rkl-n" aria-label={t('game.rankedLobby.votes', { n: m.n })} data-testid="rkl-map-n">{m.n}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function Chat({ v, seen }: { v: V; seen: React.MutableRefObject<RankedLobby['chat']> }) {
  const L = v.lobby;
  const [text, setText] = useState('');
  const [err, setErr] = useState('');
  /* (team only: World sends your own team's lines and nobody else's, RANKED_TEAMCHAT_LIVE) */
  const label = RANKED_TEAMCHAT_LIVE ? t('game.rankedLobby.teamChat') : t('game.rankedLobby.chat');
  const list = useRef<HTMLDivElement>(null);
  /* (as a game's chat: the viewer's "In-game chat you see" and their blocks and ignores, a new one at once) */
  const show = useSettings().chatShow;
  useIgnores();
  const lines = lobbyLinesShown(L, show, isHiddenUser);
  const last = lines[lines.length - 1]?.id ?? 0;
  seen.current = lines;
  useEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [last]);
  const send = async (line: { text: string } | { q: string }) => {
    const e = await chatRanked(v.id, line);
    setErr(e);
    if (!e && 'text' in line) setText('');
  };
  return (
    <div className="rkl-chat" data-testid="rkl-chat">
      <div className="rkl-lines" ref={list} aria-live="polite" data-testid="rkl-lines">
        {lines.map((l) => (
          <div key={l.id} className={`rkl-line${l.me ? ' me' : ''}${l.q ? ' quick' : ''}`} data-testid="rkl-line">
            <b className={l.side === 1 ? 'red' : 'blue'}>{cleanText(l.name, true)}</b> {l.q ? QUICK_BY_ID[l.q]?.text ?? '' : cleanText(l.text ?? '')}
          </div>
        ))}
      </div>
      {L.kid ? (
        <div className="rkl-quick" data-testid="rkl-quick" {...(RANKED_TEAMCHAT_LIVE ? { role: 'group', 'aria-label': label } : {})}>
          {LOBBY_QUICK.map((id) => (
            <button key={id} type="button" className="btn ghost sm" onPointerDown={noFocus} onClick={() => void send({ q: id })} data-testid={`rkl-q-${id}`}>{QUICK_BY_ID[id]?.text}</button>
          ))}
        </div>
      ) : (
        <form className="rkl-say" onSubmit={(e) => { e.preventDefault(); if (text.trim()) void send({ text }); }}>
          <input type="text" value={text} maxLength={RANKED_LOBBY.chatMax} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') (e.target as HTMLInputElement).blur(); }} placeholder={label} aria-label={label} data-testid="rkl-input" />
          <ChatFilters />
          <button type="submit" className="btn sm" disabled={!text.trim()} data-testid="rkl-send">{t('game.rankedLobby.send')}</button>
        </form>
      )}
      {err && <span className="rkl-err" role="status" data-testid="rkl-err">{err}</span>}
    </div>
  );
}
