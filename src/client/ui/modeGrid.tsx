/* Every mode and mini-game as cards (the custom game lobby's mode picker, the Mini-games page, Party's game picks):
   the main modes, Party, then a Mini-games section with each game's arena, name, one-line rule, team or everyone for
   themselves, and how many it suits. A search and filters (teams, solo, gravity) narrow the games. The Experimental
   shelf (MiniDef.experimental) is a closed section at the bottom, not in Party's picks. */
import { useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { BUILTIN_BY_ID, BUILTIN_MAPS, QUEUE_LABEL, queueOf, rotationFor, type Queue } from '../../shared/maps';
import { MINI_BETA, MINI_EXPERIMENTAL, MINI_MAIN, randomMini, type MiniDef } from '../../shared/minis';
import { KNOCK_LIVE } from '../../shared/knockLive';
import { BOOST_LIVE } from '../../shared/boostLive';
import { KNOCK_MINI } from '../../shared/knock';
import { MapPreview } from './MapPreview';

import { t } from '../../i18n/t/game';
import './modeGrid.css';

export type ModePick = { kind: 'mode'; mode: Queue } | { kind: 'party' } | { kind: 'mini'; id: string } | { kind: 'map'; id: string };

/* the main modes (the lobby's Mode list), each with a line */
/* (map, label: a style of a mode played on its own map, Sumo on Circle; mini: a mini-game with its own line, Boostball) */
export const MAIN_MODES: { mode: Queue; line: string; map?: string; label?: string; mini?: string }[] = [
  { mode: 'ctf', line: 'Two flags. Take theirs to your side.' },
  { mode: 'nf', line: 'One flag in the middle. Take it to their side.' },
  { mode: 'rally', line: 'Knock the ball into their goal.' },
  /* (Rally (small ball): Rally on Pitch with a ball about a player's size, shared/kick.ts RALLY_SMALL) */
  { mode: 'rally', map: 'pitch-small', label: 'Rally (small ball)', line: 'A ball your size. Kick it into their goal.' },
  { mode: 'egg', line: 'Carry or pass the egg into their end zone.' },
  { mode: 'gravity', line: 'Capture the flag, side on, with gravity.' },
  { mode: 'race', line: 'Laps round a course, checkpoints in order.' },
  { mode: 'trails', line: 'Your trail is a wall. Last one in wins.' },
  /* (Knockout, shared/knock.ts, while KNOCK_LIVE) */
  ...(KNOCK_LIVE ? [{ mode: 'knock' as Queue, line: 'Knock them off the platform. Last ball on wins.' }, { mode: 'knock' as Queue, map: 'circle', label: 'Sumo', line: 'One ring, one on one. Push them out. Best of 5.' }] : []),
  { mode: 'infect', line: 'One zombie. A touch turns you.' },
  { mode: 'disc', line: 'Catch the disc in their end zone.' },
  /* (Boostball has its own line, shared/boostLive.ts: a mode here, not a Mini-games card) */
  ...(BOOST_LIVE ? [{ mode: 'mini' as Queue, map: 'mini-boostball', label: 'Boostball', mini: 'boostball', line: 'Hit the big ball into their goal.' }] : []),
  { mode: 'hang', line: 'No score, no clock. Toys to play with.' },
];
/* a mode's picture: the map it starts on */
const modeMap = (q: Queue) => {
  const id = rotationFor(q).find((x) => BUILTIN_BY_ID[x] && queueOf(BUILTIN_BY_ID[x]) === q) ?? BUILTIN_MAPS.find((m) => queueOf(m) === q)?.id;
  return id ? BUILTIN_BY_ID[id] : undefined;
};
const gravityGame = (m: MiniDef) => !!(m.gravity || BUILTIN_BY_ID[m.map]?.gravity);
/* Mini-games with a line of their own (Home's Mini-games list, the lobby's Modes): no card of their own when picking
   one game, so each is offered once (Party's picks keep them: a round of Party can still play Knockout) */
const OWN_LINE_MINIS: ReadonlySet<string> = new Set([...(BOOST_LIVE ? ['boostball'] : []), ...(KNOCK_LIVE ? [KNOCK_MINI] : [])]);

/* how many a game suits, as a few words */
const miniPlayers = (m: MiniDef) => m.players ?? (m.teams ? '2 v 2 to 6 v 6' : '3 to 12 players');

type Filter = 'all' | 'teams' | 'solo' | 'gravity';

export function ModeGrid({ pick, selected, picks, onPicks, showMain = true, party = true, testid }: {
  /* pick one (the lobby, the Mini-games page) */
  pick?: (p: ModePick) => void;
  /* the one in play now (sumo: the map shown is a style of its mode on its own map, Sumo or Rally (small ball)) */
  selected?: { mode?: string; mini?: string; party?: boolean; sumo?: boolean };
  /* or tick several (Party's games): the ids ticked, and the new list */
  picks?: string[];
  onPicks?: (ids: string[]) => void;
  showMain?: boolean;
  /* the Party card (off: Switch game, ui/switchGame.tsx, which switches one game) */
  party?: boolean;
  testid?: string;
}) {
  const [q, setQ] = useState('');
  const [f, setF] = useState<Filter>('all');
  const [games, extra] = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const keep = (m: MiniDef) => {
      /* (Party's picks: only games Party plays) */
      if (picks && m.noParty) return false;
      if (!picks && OWN_LINE_MINIS.has(m.id)) return false;
      if (f === 'teams' && !m.teams) return false;
      if (f === 'solo' && m.teams) return false;
      if (f === 'gravity' && !gravityGame(m)) return false;
      const text = `${m.name} ${m.rule} ${m.learn ?? ''}`.toLowerCase();
      return words.every((w) => text.includes(w));
    };
    return [MINI_MAIN.filter(keep), picks ? [] : MINI_EXPERIMENTAL.filter(keep)];
  }, [q, f]);
  /* (the shelf opens for a search, or when the game in play is on it) */
  const fresh = new Set<string>();
  const isNew = (id?: string) => !!id && fresh.has(id) && <span className="new-badge mgrid-new" data-new-mode={id}>{t('game.modeGrid.new')}</span>;
  const openExp = !!q.trim() || extra.some((m) => !selected?.party && selected?.mini === m.id);
  const multi = !!onPicks;
  const ticked = new Set(picks ?? []);
  const toggle = (id: string) => {
    const next = ticked.has(id) ? [...ticked].filter((x) => x !== id) : [...ticked, id];
    onPicks?.(next);
  };
  const card = (m: MiniDef) => {
    const on = multi ? ticked.has(m.id) : !selected?.party && selected?.mini === m.id;
    return (
      <button key={m.id} type="button" className={`mgrid-card${on ? ' on' : ''}${multi && !on ? ' off' : ''}`} data-mini-card={m.id} aria-pressed={multi ? on : undefined} onClick={() => (multi ? toggle(m.id) : pick?.({ kind: 'mini', id: m.id }))}>
        {BUILTIN_BY_ID[m.map] && <MapPreview def={BUILTIN_BY_ID[m.map]} maxW={150} maxH={70} />}
        <b>{m.name}{isNew(m.id)}{multi && <span className="mgrid-tick" aria-hidden>{on ? '✓' : ''}</span>}</b>
        <span className="mgrid-line">{m.rule}</span>
        { }
        <span className="mgrid-meta" title={MINI_BETA.has(m.id) ? `${m.name} (beta). Tell us what you think in Feedback or Discord.` : undefined}>
          {[m.teams ? 'Teams' : m.coop ? 'Co-op' : 'Solo', miniPlayers(m), m.experimental ? 'Experimental' : MINI_BETA.has(m.id) ? 'Beta' : ''].filter(Boolean).join(' · ')}
        </span>
      </button>
    );
  };
  return (
    <div className="mgrid" data-testid={testid ?? 'mode-grid'}>
      {showMain && !multi && (
        <>
          <h3 className="mgrid-h">Modes</h3>
          <div className="mgrid-cards">
            {MAIN_MODES.map((x) => ({ ...x, def: x.map ? BUILTIN_BY_ID[x.map] : modeMap(x.mode) })).filter((x) => x.def).map((x) => (
              <button key={x.map ?? x.mode} type="button" className={`mgrid-card${(x.mini ? selected?.mini === x.mini && !selected.party : selected?.mode === x.mode && !selected.party && !!x.map === !!selected.sumo) ? ' on' : ''}`} data-mode-card={x.map ? x.label?.toLowerCase() : x.mode} onClick={() => pick?.(x.map ? { kind: 'map', id: x.map } : { kind: 'mode', mode: x.mode })}>
                <MapPreview def={x.def!} maxW={150} maxH={70} />
                <b>{x.label ?? QUEUE_LABEL[x.mode]}{isNew(x.mini ?? x.mode)}</b>
                <span className="mgrid-line">{x.line}</span>
              </button>
            ))}
            {party && (
              <button type="button" className={`mgrid-card party${selected?.party ? ' on' : ''}`} data-mode-card="party" onClick={() => pick?.({ kind: 'party' })}>
                <span className="mgrid-party-art" aria-hidden>🎉</span>
                <b>Party</b>
                <span className="mgrid-line">A random mini-game every round, points across rounds.</span>
              </button>
            )}
          </div>
        </>
      )}
      <div className="mgrid-head">
        <h3 className="mgrid-h">Mini-games <span className="muted">{games.length}</span></h3>
        <div className="mgrid-tools">
          <input className="mgrid-search" placeholder="Search games" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search mini-games" />
          <div className="seg mgrid-seg" role="group" aria-label="Filter">
            {(['all', 'teams', 'solo', 'gravity'] as Filter[]).map((x) => (
              <button key={x} type="button" className={f === x ? 'on' : ''} data-filter={x} onClick={() => setF(x)}>{{ all: 'All', teams: 'Teams', solo: 'Solo', gravity: 'Gravity' }[x]}</button>
            ))}
          </div>
          {multi && (
            <span className="mgrid-multi">
              <button type="button" className="link" onClick={() => onPicks?.(MINI_MAIN.filter((m) => !m.noParty).map((m) => m.id))}>All</button>
              <button type="button" className="link" onClick={() => onPicks?.([])}>None</button>
            </span>
          )}
        </div>
      </div>
      <div className="mgrid-cards">
        { }
        {!multi && pick && games.length > 1 && (
          <button type="button" className="mgrid-card party" data-mini-card="random" onClick={() => pick({ kind: 'mini', id: randomMini(games) })}>
            <span className="mgrid-party-art" aria-hidden>🎲</span>
            <b>Random</b>
            <span className="mgrid-line">One of these, picked for you.</span>
          </button>
        )}
        {games.map(card)}
        {!games.length && !extra.length && <p className="muted">No games match.</p>}
      </div>
      {extra.length > 0 && (
        <details className="mgrid-exp" open={openExp || undefined} data-testid="mgrid-experimental">
          <summary className="mgrid-h">Experimental <span className="muted">{extra.length}</span></summary>
          <p className="muted mgrid-exp-note">Not in Party or the map vote.</p>
          <div className="mgrid-cards">{extra.map(card)}</div>
        </details>
      )}
    </div>
  );
}

/* the grid as a sheet over the page (the lobby; on the body, as the lobby's blur would hold a fixed box inside it) */
export function ModeSheet({ title, onClose, children, foot }: { title: string; onClose: () => void; children: ReactNode; foot?: ReactNode }) {
  return createPortal(
    <div className="mgrid-sheet" role="dialog" aria-label={title} onClick={(e) => e.target === e.currentTarget && onClose()} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <div className="mgrid-sheet-box">
        <div className="mgrid-sheet-head">
          <h2>{title}</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>✕</button>
        </div>
        {children}
        {foot && <div className="mgrid-sheet-foot">{foot}</div>}
      </div>
    </div>,
    document.body,
  );
}

/* Party's games: tick the ones in the rotation (2 or more; all when none are picked) */
export function PartyGames({ games, onSave, onClose }: { games?: string[]; onSave: (games: string[] | undefined) => void; onClose: () => void }) {
  const all = MINI_MAIN.filter((m) => !m.noParty).map((m) => m.id);
  const [draft, setDraft] = useState<string[]>(games?.length ? games : all);
  const few = draft.length < 2;
  return (
    <ModeSheet
      title="Party games"
      onClose={onClose}
      foot={
        <>
          <span className="muted">{few ? 'Pick 2 or more.' : `${draft.length} of ${all.length} in the rotation`}</span>
          <button type="button" className="btn primary" disabled={few} data-testid="party-games-save" onClick={() => { onSave(draft.length >= all.length ? undefined : draft); onClose(); }}>Done</button>
        </>
      }
    >
      <ModeGrid picks={draft} onPicks={setDraft} showMain={false} testid="party-games-grid" />
    </ModeSheet>
  );
}
