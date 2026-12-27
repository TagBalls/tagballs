/* A group's map queue (shared/mapQueue.ts): the maps its custom games play after the lobby's map. The group page shows
   it with the custom game settings: the leader adds maps from the map browser, removes, reorders (drag on desktop, up
   and down on touch), shuffles once, clears and turns Loop on; everyone else sees it as it is. The game's lobby shows
   the same list, read-only. While the group's game runs, "Next" marks the map that loads after this game. Each entry
   may keep its own settings (a roster: time, caps, team size, gravity), shown on its row; leaders change them there. */
import { useEffect, useRef, useState } from 'react';
import { MAP_QUEUE_MAX, queueSettingsText, type MapQueueItem, type MapQueueSettings, type MapQueueView } from '../../shared/mapQueue';
import { QUEUE_LABEL, type Queue } from '../../shared/maps/queues';
import { lazyPart } from './lazyPart';
/* the map picker: its own chunk, loaded when opened */
const MapBrowser = lazyPart(() => import('./MapBrowser').then((m) => m.MapBrowser));
import { IconGear, IconPlus, IconX } from './icons';
import './mapQueue.css';

type Act = (action: string, body?: Record<string, unknown>) => Promise<unknown>;

const IconUp = ({ size = 14 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M6 15l6-6 6 6" />
  </svg>
);
const IconDown = ({ size = 14 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M6 9l6 6 6-6" />
  </svg>
);
const IconShuffle = ({ size = 14 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M16 4h4v4M4 20l16-16M20 16v4h-4M15 15l5 5M4 4l5 5" />
  </svg>
);
const IconLoop = ({ size = 14 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M17 2l4 4-4 4" />
    <path d="M3 11v-1a4 4 0 0 1 4-4h14" />
    <path d="M7 22l-4-4 4-4" />
    <path d="M21 13v1a4 4 0 0 1-4 4H3" />
  </svg>
);
const IconGrip = () => (
  <svg width="12" height="16" viewBox="0 0 12 16" aria-hidden>
    {[3, 8, 13].map((y) => [3, 9].map((x) => <circle key={`${x}${y}`} cx={x} cy={y} r="1.4" fill="currentColor" />))}
  </svg>
);

/* a roster entry's own settings: the leader's inline editor under its row */
function EntrySettings({ m, onSave, onClose }: { m: MapQueueItem; onSave: (s: MapQueueSettings | null) => void; onClose: () => void }) {
  const [s, setS] = useState<MapQueueSettings>(m.settings ?? {});
  const num = (k: 'timeLimitMin' | 'capLimit' | 'teamSize', v: string) => setS((x) => {
    const { [k]: _drop, ...rest } = x;
    return v === '' ? rest : { ...rest, [k]: Number(v) };
  });
  return (
    <div className="mapq-set" role="group" aria-label={`Settings for ${m.name}`}>
      <label>
        Time
        <select value={s.timeLimitMin ?? ''} onChange={(e) => num('timeLimitMin', e.target.value)}>
          <option value="">Same</option>
          {[1, 2, 3, 5, 6, 8, 10, 12, 15, 20, 30].map((n) => <option key={n} value={n}>{n} min</option>)}
        </select>
      </label>
      <label>
        Win at
        <select value={s.capLimit ?? ''} onChange={(e) => num('capLimit', e.target.value)}>
          <option value="">Same</option>
          <option value={0}>No limit</option>
          {[1, 2, 3, 4, 5, 7, 10].map((n) => <option key={n} value={n}>{n} caps</option>)}
        </select>
      </label>
      <label>
        Team size
        <select value={s.teamSize ?? ''} onChange={(e) => num('teamSize', e.target.value)}>
          <option value="">Same</option>
          {[1, 2, 3, 4, 5, 6, 8].map((n) => <option key={n} value={n}>{n} v {n}</option>)}
        </select>
      </label>
      {m.mode === 'gravity' && (
        <label>
          Gravity
          <select value={s.gravityStyle ?? ''} onChange={(e) => setS((x) => { const { gravityStyle: _g, ...rest } = x; return e.target.value ? { ...rest, gravityStyle: e.target.value as 'new' | 'classic' } : rest; })}>
            <option value="">Same</option>
            <option value="new">New</option>
            <option value="classic">Classic</option>
          </select>
        </label>
      )}
      <span className="mapq-set-acts">
        <button type="button" className="btn sm primary" onClick={() => onSave(Object.keys(s).length ? s : null)}>Save</button>
        <button type="button" className="btn sm ghost" onClick={onClose}>Cancel</button>
      </span>
    </div>
  );
}

/* the list itself; with `edit` the leader's controls on each row */
export function QueueList({ queue, edit, touch }: { queue: MapQueueView; edit?: Act; touch?: boolean }) {
  const [setting, setSetting] = useState(-1);
  const [drag, setDrag] = useState(-1);
  const [over, setOver] = useState(-1);
  const drop = (to: number) => {
    const from = drag;
    setDrag(-1);
    setOver(-1);
    if (!edit || from < 0 || from === to) return;
    void edit('queue', { op: 'move', from, to, map: queue.maps[from].mapId });
  };
  const n = queue.maps.length;
  return (
    <ol className={`mapq-list${edit ? ' edit' : ''}`}>
      {queue.maps.map((m, i) => {
        const next = queue.next === i, now = queue.at === i;
        return (
          <li
            key={`${i}:${m.mapId}`}
            className={`mapq-row${next ? ' next' : ''}${now ? ' now' : ''}${drag === i ? ' dragging' : ''}${over === i && drag >= 0 && drag !== i ? (drag < i ? ' over-below' : ' over-above') : ''}`}
            draggable={!!edit && !touch && setting !== i}
            onDragStart={(e) => {
              setDrag(i);
              e.dataTransfer.effectAllowed = 'move';
              e.dataTransfer.setData('text/plain', String(i));
            }}
            onDragOver={(e) => {
              if (drag < 0) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
              if (over !== i) setOver(i);
            }}
            onDragEnd={() => {
              setDrag(-1);
              setOver(-1);
            }}
            onDrop={(e) => {
              e.preventDefault();
              drop(i);
            }}
          >
            {edit && !touch && <span className="mapq-grip" title="Drag"><IconGrip /></span>}
            <span className="mapq-num">{i + 1}</span>
            <span className="mapq-name">
              <b>{m.name}</b>
              {m.mode && <span className="mapq-mode">{QUEUE_LABEL[m.mode as Queue] ?? ''}</span>}
              {m.settings && <span className="mapq-own" title="This map's own settings">{queueSettingsText(m.settings)}</span>}
            </span>
            {now && <span className="mapq-tag now">Now</span>}
            {next && <span className="mapq-tag next">Next</span>}
            {edit && (
              <span className="mapq-acts">
                {touch && (
                  <>
                    <button type="button" className="mapq-btn" aria-label={`Move ${m.name} up`} disabled={i === 0} onClick={() => void edit('queue', { op: 'move', from: i, to: i - 1, map: m.mapId })}><IconUp /></button>
                    <button type="button" className="mapq-btn" aria-label={`Move ${m.name} down`} disabled={i === n - 1} onClick={() => void edit('queue', { op: 'move', from: i, to: i + 1, map: m.mapId })}><IconDown /></button>
                  </>
                )}
                <button type="button" className={`mapq-btn${setting === i ? ' on' : ''}`} title="Settings for this map" aria-label={`Settings for ${m.name}`} aria-expanded={setting === i} onClick={() => setSetting(setting === i ? -1 : i)}><IconGear size={14} /></button>
                <button type="button" className="mapq-btn" title="Remove" aria-label={`Remove ${m.name}`} onClick={() => void edit('queue', { op: 'remove', i, map: m.mapId })}><IconX size={14} /></button>
              </span>
            )}
            {edit && setting === i && (
              <EntrySettings
                m={m}
                onClose={() => setSetting(-1)}
                onSave={(st) => {
                  setSetting(-1);
                  void edit('queue', { op: 'set', i, map: m.mapId, settings: st });
                }}
              />
            )}
          </li>
        );
      })}
    </ol>
  );
}

/* the group page's queue: the leader's editor, or the list as it is for everyone else (nothing when it's empty) */
export function QueueEditor({ queue, lead, act, touch, current, currentName }: {
  queue?: MapQueueView;
  lead: boolean;
  act: Act;
  touch: boolean;
  /* the custom game's own map, for the browser's "Now" */
  current: string;
  currentName: string;
}) {
  const [browse, setBrowse] = useState(false);
  const [sure, setSure] = useState(false);
  const sureTimer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(sureTimer.current), []);
  const n = queue?.maps.length ?? 0;
  if (!lead && !n) return null;
  const clear = () => {
    if (!sure) {
      setSure(true);
      clearTimeout(sureTimer.current);
      sureTimer.current = setTimeout(() => setSure(false), 3000);
      return;
    }
    setSure(false);
    void act('queue', { op: 'clear' });
  };
  return (
    <section className="mapq" aria-label="Map queue">
      <div className="mapq-head">
        <h3>Map queue</h3>
        <span className="mapq-count">{n}/{MAP_QUEUE_MAX}</span>
        {!lead && queue?.loop && <span className="mapq-tag loop"><IconLoop size={12} />Loop</span>}
        {lead && (
          <div className="mapq-tools">
            <button type="button" className="btn sm" disabled={n >= MAP_QUEUE_MAX} onClick={() => setBrowse(true)}><IconPlus size={14} />Add map</button>
            <button type="button" className="btn sm ghost" disabled={n < 2} onClick={() => void act('queue', { op: 'shuffle' })}><IconShuffle />Shuffle</button>
            <button type="button" className={`btn sm ghost${sure ? ' mapq-sure' : ''}`} disabled={!n} onClick={clear}>{sure ? 'Clear all?' : 'Clear'}</button>
            <label className={`mapq-loop${queue?.loop ? ' on' : ''}`}>
              <input type="checkbox" checked={!!queue?.loop} onChange={(e) => void act('queue', { op: 'loop', on: e.target.checked })} />
              <IconLoop />Loop
            </label>
          </div>
        )}
      </div>
      {n > 0 ? <QueueList queue={queue!} edit={lead ? act : undefined} touch={touch} /> : <p className="mapq-empty">No maps queued</p>}
      {browse && (
        <MapBrowser
          current={current}
          currentName={currentName}
          canPick
          onPick={(id) => {
            setBrowse(false);
            void act('queue', { op: 'add', map: id });
          }}
          onClose={() => setBrowse(false)}
        />
      )}
    </section>
  );
}
