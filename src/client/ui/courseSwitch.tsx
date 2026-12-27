/* The host's in-game map and course switch (game/courseNext.ts): the map picker (ui/MapBrowser.tsx, the one a host
   picks with everywhere) over the game, which keeps running behind it, opened for the mode on now (a course: Gravity,
   Easy first, levels and your best). A pick then offers Switch now (asked once while a game is on: runs in progress
   end) and After this game, with Back to pick again. A race room's host also gets Race series in the picker's head: its
   setup (game/modes/raceSeriesUi.tsx) in the panel instead of the picker. Built when opened; nothing per frame. Clicks
   and keys stay in the panel (the ball never moves from them). */
import { useEffect, useState, type ReactNode } from 'react';
import type { GameClient } from '../game/client';
import { isCourseMap } from '../../shared/runs';
import { queueOf } from '../../shared/maps/queues';
import { api } from '../lib/api';
import { t } from '../../i18n/t/game';
import { closeCourses, nextFor, setNext, switchNow, type CoursePick } from '../game/courseNext';
import { lazyPart } from './lazyPart';
import { IconX } from './icons';
import './courseSwitch.css';

/* the map picker: its own chunk, shared with the lobby's */
const MapBrowser = lazyPart(() => import('./MapBrowser').then((m) => m.MapBrowser));
const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();

export function CourseSwitch({ client }: { client: GameClient }) {
  const room = client.room;
  const def = client.map?.def;
  const course = isCourseMap(def);
  const [pick, setPick] = useState<CoursePick | null>(null);
  const [ask, setAsk] = useState(false);
  /* (a race room's host: Race series instead of the list, raceSeriesUi.tsx) */
  const [series, setSeries] = useState(false);
  const canSeries = false;
  useEffect(() => {
    if (!pick && !series) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && (e.stopPropagation(), closeCourses());
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [!!pick || series]);
  if (!room) return null;
  const next = nextFor(client);
  const ph = client.state.phase;
  const on = ph === 'countdown' || ph === 'playing' || ph === 'overtime';
  const title = course ? t('game.course.change') : t('game.course.changeMap');
  const mode = course ? 'gravity' : def ? queueOf(def) : room.gravity ? 'gravity' : room.mode;
  const humans = [...client.players.values()].filter((p) => !p.bot && !p.spare).length;
  const seriesBtn = false;
  const panel = (body: ReactNode) => (
    <div className="game-menu-wrap cs-wrap" data-testid="course-switch" onPointerDown={(e) => { stop(e); if (e.target === e.currentTarget) closeCourses(); }} onMouseDown={stop} onKeyDown={stop} onKeyUp={stop} onWheel={stop}>
      <div className="game-menu cs-panel" role="dialog" aria-label={title}>
        <div className="game-menu-head cs-head">
          <h2>{title}</h2>
          
          <button className="icon-btn" aria-label="Close" data-testid="cs-close" onClick={closeCourses}><IconX size={16} /></button>
        </div>
        {body}
      </div>
    </div>
  );
  
  if (!pick) {
    return (
      <div data-testid="course-switch" onMouseDown={stop} onKeyUp={stop} onWheel={stop}>
        <MapBrowser current={room.mapId} currentName={room.mapName} canPick mode={mode} headAct={undefined} people={room.settings?.bots ? room.settings.teamSize * 2 : humans} onClose={closeCourses}
          onPick={(id, name) => {
            setPick({ id, name: name ?? id });
            setAsk(false);
            if (!name) void api<{ map: { name: string } }>(`/maps/${encodeURIComponent(id)}`).then((r) => setPick((p) => (p?.id === id ? { id, name: r.map.name } : p))).catch(() => {});
          }} />
      </div>
    );
  }
  return panel(
    <>
      <div className="cs-foot">
        <b className="cs-pick" data-testid="cs-pick">{pick.name}</b>
        <span className="cs-acts">
          <button type="button" className="btn ghost sm" data-testid="cs-back" onClick={() => setPick(null)}>{t('game.pick.change')}</button>
          {next && <button type="button" className="btn ghost sm" data-testid="cs-clear" onClick={() => setNext(client, null)}>{t('game.course.clear')}</button>}
          {ask ? (
            <>
              <span className="cs-ask">{t('game.course.ask')}</span>
              <button type="button" className="btn primary sm" data-testid="cs-now-yes" onClick={() => switchNow(client, pick)}>{t('game.course.switch')}</button>
              <button type="button" className="btn sm" onClick={() => setAsk(false)}>{t('game.course.keep')}</button>
            </>
          ) : (
            <>
              <button type="button" className="btn sm" data-testid="cs-after" disabled={ph === 'ended'} onClick={() => setNext(client, pick)}>{t('game.course.after')}</button>
              <button type="button" className="btn primary sm" data-testid="cs-now" disabled={pick.id === room.mapId} onClick={() => (on ? setAsk(true) : switchNow(client, pick))}>{t('game.course.switchNow')}</button>
            </>
          )}
        </span>
      </div>
      {next && <p className="muted small cs-next">{t('game.course.next', { name: next.name })}</p>}
    </>,
  );
}
