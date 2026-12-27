import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, shownName, type ListSummary, type MapList } from '../../lib/api';
import { useMe } from '../../lib/me';
import { mapInfo, creditLine } from '../../lib/mapInfo';
import { QUEUE_LABEL, queueOf, type Queue } from '../../../shared/maps/queues';
/* (the built-in maps load on first use; the form waits for them: lib/builtinMaps.ts) */
import { MapsReady, builtinMaps } from '../../lib/builtinMaps';
import { SANDBOX_MAP } from '../../../shared/maps/sandbox';
import { MINI_BY_ID } from '../../../shared/minis';
import { KNOCK_LIVE } from '../../../shared/knockLive';
import type { MapDef } from '../../../shared/map';
import { MapPreview } from '../MapPreview';
import { RateMap } from '../RateMap';
import { MapPowerupsLine } from '../mapPowerupsLine';
import type { ModePick } from '../modeGrid';
import { lazyPart } from '../lazyPart';
import { pickModeOf, peopleOf } from '../../lib/mapPick';
import { pickForMeNow } from '../../lib/mapPickFetch';
import { IconMap, IconSpark } from '../icons';
import { t as tg } from '../../../i18n/t/game';
/* the map picker: its own chunk, loaded when the host opens it */
const MapBrowser = lazyPart(() => import('../MapBrowser').then((m) => m.MapBrowser));
import { GameSettingsFields, type GameField, type GameValues } from '../gameSettings';
import { AdvancedSheet, type SheetPart } from '../rules';
import { MinPingSelect } from '../minPing';
import { gameRules } from '../../../shared/gameRules';
/* (the mode sheets read every built-in map: loaded with them, lib/builtinMaps.ts) */
const ModeGrid = lazyPart(() => import('../modeGrid').then((m) => m.ModeGrid));
const ModeSheet = lazyPart(() => import('../modeGrid').then((m) => m.ModeSheet));
const PartyGames = lazyPart(() => import('../modeGrid').then((m) => m.PartyGames));

interface SetupValues extends GameValues {
  mapId: string;
  /* the map's name when it isn't in the maps list (a draft, the room's own) */
  mapName?: string;
  party?: { rounds: number; games?: string[] } | null;
  list?: { id: string; name: string; shuffle?: boolean; pool?: boolean; at?: number; n?: number; next?: string } | null;
  pool?: string[] | null;
  minPing?: number;
  listed: boolean;
  sandbox?: boolean;
}
export type SetupPatch = Partial<Omit<GameValues, 'switching'>> & {
  switching?: GameValues['switching'];
  mapId?: string;
  party?: { rounds: number; games?: string[] } | null;
  list?: { id: string; name: string; shuffle: boolean; maps?: string[]; pool?: boolean } | null;
  pool?: string[];
  minPing?: number;
  listed?: boolean;
  sandbox?: boolean;
};

/* every mode the lobby offers (shared/modes.ts, the mini-games), then Party */
const MODES: Queue[] = ['ctf', 'nf', 'rally', 'egg', 'gravity', 'race', 'infect', 'trails', 'knock', 'disc', 'hang', 'mini'];

/* the map in play: its picture, large, then its name, size and maker, what it is, its powerups, rating it, and the host's
   Change map and Pick for me (acts) */
function LobbyMapCard({ def, onChange, acts }: { def: MapDef; onChange?: () => void; acts?: ReactNode }) {
  const info = useMemo(() => mapInfo(def), [def]);
  const facts = [info.size, `${info.w}×${info.h}`, creditLine(def)].filter(Boolean).join(' · ');
  /* (drawn at its largest, 176 x 99 on a tall screen; CSS shows it smaller where the column is shorter) */
  const art = <MapPreview def={def} maxW={176} maxH={99} eager />;
  return (
    <div className="lb-mapcard" data-testid="lobby-map" data-map={def.id}>
      {onChange ? (
        <button type="button" className="lb-mapcard-art" data-testid="lobby-map-art" title={tg('game.pick.change')} aria-label={tg('game.pick.change')} onClick={onChange}>{art}</button>
      ) : <span className="lb-mapcard-art">{art}</span>}
      <div className="lb-mapcard-text">
        <b className="lb-mapcard-name">{def.name}</b>
        <span className="lb-mapcard-facts" title={[facts, info.features.join(', ')].filter(Boolean).join(' · ')}>{facts}</span>
        {def.description && <p className="lb-mapcard-desc" title={def.description}>{def.description}</p>}
        <MapPowerupsLine def={def} />
      </div>
      {acts}
      <RateMap mapId={def.id} mapName={def.name} variant="card" />
    </div>
  );
}

const CORE: GameField[] = ['time', 'caps', 'gravity', 'flagReset', 'mode', 'teamSize', 'botLevel', 'bots'];
const CORE_SANDBOX: GameField[] = ['teamSize', 'botLevel', 'bots'];
const MORE: GameField[] = ['mercy', 'switching', 'botEase'];
const MORE_SANDBOX: GameField[] = ['botEase'];
/* (gameRules ids the rows above already show: not repeated in More settings' line) */
const ROW_RULES = new Set(['time', 'capLimit', 'airjump']);
/* (the rows a change lights up for everyone else: the fields' data-game names) */
const WATCH = ['timeLimitMin', 'capLimit', 'teamSize', 'botLevel', 'bots', 'gravityStyle', 'flagReset'] as const;

/* the setup form, once the built-in maps are here (lib/builtinMaps.ts) */
export function SetupForm(p: SetupFormProps) {
  /* (while the maps load: the shape of what's coming, not a blank column) */
  return (
    <MapsReady fallback={<div className="lb-setup lb-loading" data-testid="lobby-settings-loading" aria-busy="true"><div className="skel lb-skel lb-skel-map" /><div className="skel lb-skel lb-skel-chips" /><div className="skel lb-skel lb-skel-row" /><span className="muted small">Loading maps</span></div>}>
      <SetupFormReady {...p} />
    </MapsReady>
  );
}
type SetupFormProps = {
  v: SetupValues;
  canEdit: boolean;
  inviteOnly?: boolean;
  set: (patch: SetupPatch) => void;
  /* the map's own def when the place has it (the room's), for the mode's settings and the card */
  def?: MapDef | null;
  /* the mode when the map isn't in the list yet */
  fallbackMode?: Queue;
  /* a mark after a setting's label (a group's Now / Next game while its game is on) */
  tag?: (k: string) => ReactNode;
  /* a group: the Sandbox switch */
  sandboxOption?: boolean;
  /* the people in the room (not bots), for Pick for me */
  humans?: number;
  /* the room: tick several maps to play through (Browse maps) */
  usePool?: boolean;
  /* after the map list (a group's queue, the room's view of it) */
  mapExtra?: ReactNode;
  /* the Game tab's own fields (name, password, who can open a group) */
  gameExtra?: ReactNode;
  /* the Setups tab (a group's saved setups, the room's presets); no tab without it */
  setups?: ReactNode;
  /* the Maps tab's count (a group's queue) */
  mapsCount?: number;
  rulesNote?: ReactNode;
  advNote?: string;
  mapCard?: boolean;
  /* the most a side the place takes (ui/gameSettings.tsx; 12 unless given) */
  maxTeam?: number;
  /* who picks the game, for everyone else ("Sam picks the game.") */
  pickedBy?: string;
  /* the place keeps "Ease bots if the server lags" (the room does; a group's settings don't carry it) */
  ease?: boolean;
};
function SetupFormReady({ v, canEdit, set, def, fallbackMode = 'ctf', tag, sandboxOption, humans = 1, usePool, mapExtra, gameExtra, setups, mapsCount, rulesNote, advNote, mapCard = true, maxTeam, pickedBy, ease = true, inviteOnly }: SetupFormProps) {
  const { BUILTIN_BY_ID, rotationFor } = builtinMaps()!;
  const me = useMe();
  /* a published map that isn't the room's (a group's pick): read once, for its card and mode (the whole catalog is
     never read here: the picker pages the server's search) */
  const [fetched, setFetched] = useState<MapDef | null>(null);
  const known = BUILTIN_BY_ID[v.mapId] ?? (v.mapId === SANDBOX_MAP.id ? SANDBOX_MAP : undefined) ?? (def && def.id === v.mapId ? def : undefined);
  useEffect(() => {
    if (known || !v.mapId || v.mapId.startsWith('d-') || fetched?.id === v.mapId) return;
    let live = true;
    api<{ map: MapDef }>(`/maps/${encodeURIComponent(v.mapId)}`).then((r) => live && setFetched(r.map)).catch(() => {});
    return () => void (live = false);
  }, [v.mapId, !!known]);
  const [picker, setPicker] = useState(false);
  const [picking, setPicking] = useState(false);
  const [pickErr, setPickErr] = useState('');
  /* your lists, then other people's lists you starred (server/lists.ts) */
  const [myLists, setMyLists] = useState<ListSummary[] | null>(null);
  const [starLists, setStarLists] = useState<ListSummary[]>([]);
  const [listErr, setListErr] = useState('');
  useEffect(() => {
    if (!canEdit || !me) return;
    api<{ lists: ListSummary[] }>('/lists').then((r) => setMyLists(r.lists)).catch(() => setMyLists([]));
    api<{ lists: ListSummary[] }>('/lists/starred').then((r) => setStarLists(r.lists)).catch(() => setStarLists([]));
  }, [canEdit, me?.id]);
  const [sheet, setSheet] = useState<'modes' | 'party' | null>(null);
  /* More settings: the dialog, open at one of its parts (null: closed) */
  const [more, setMore] = useState<string | null>(null);
  /* everyone else: a row the host just changed lights up for a moment */
  const root = useRef<HTMLDivElement>(null);
  const seen = useRef<Record<string, unknown> | null>(null);
  useEffect(() => {
    const now: Record<string, unknown> = Object.fromEntries(WATCH.map((k) => [k, v[k]]));
    now.mapId = v.mapId;
    const was = seen.current;
    seen.current = now;
    if (canEdit || !was || !root.current) return;
    const lit: Element[] = [];
    for (const k of Object.keys(now)) {
      if (now[k] === was[k]) continue;
      const el = k === 'mapId' ? root.current.querySelector('.lb-mapcard') : root.current.querySelector(`[data-game="${k}"]`)?.closest('label');
      if (el) lit.push(el);
    }
    for (const el of lit) {
      el.classList.remove('lb-lit');
      void (el as HTMLElement).offsetWidth;
      el.classList.add('lb-lit');
    }
  }, [canEdit, v.mapId, ...WATCH.map((k) => v[k])]);

  const current: MapDef | undefined = known ?? (fetched?.id === v.mapId ? fetched : undefined);
  const shown = def && def.id === v.mapId ? def : current;
  const mode: Queue = current ? queueOf(current) : fallbackMode;
  const curMini = shown?.mini;
  const mapName = current?.name ?? v.mapName ?? (v.mapId.startsWith('d-') ? 'Your draft' : v.mapId);
  /* a mode's first map: its rotation's first built-in, else its top published map (one small request) */
  const pickMode = (q: Queue) => {
    const first = rotationFor(q).find((id) => BUILTIN_BY_ID[id] && queueOf(BUILTIN_BY_ID[id]) === q) ?? Object.values(BUILTIN_BY_ID).find((m) => queueOf(m) === q)?.id;
    if (first) return set({ mapId: first });
    void api<{ maps: { id: string }[] }>(`/maps?limit=1&sort=top&mode=${q}`).then((r) => r.maps[0] && set({ mapId: r.maps[0].id })).catch(() => {});
  };
  /* Pick for me: a top rated map of the mode for the people the game will have; again for another */
  const people = peopleOf(v.teamSize, v.bots, humans);
  const forMe = async () => {
    setPicking(true);
    setPickErr('');
    try {
      const p = await pickForMeNow(pickModeOf(mode), people, v.mapId);
      if (p) set({ mapId: p.id });
      else setPickErr(tg('game.pick.none'));
    } catch (e) {
      setPickErr((e as Error).message);
    } finally {
      setPicking(false);
    }
  };
  const partyOf = (p: { rounds?: number; games?: string[] } = {}) => ({ rounds: p.rounds ?? v.party?.rounds ?? 8, ...((p.games ?? v.party?.games) ? { games: p.games ?? v.party?.games } : {}) });
  const onModePick = (p: ModePick) => {
    setSheet(null);
    if (p.kind === 'party') return set({ party: partyOf() });
    if (v.party) set({ party: null });
    if (p.kind === 'mode') return pickMode(p.mode);
    /* (a style on its own map: Sumo's ring, one a side) */
    if (p.kind === 'map') return set({ mapId: p.id, ...(BUILTIN_BY_ID[p.id]?.sumo ? { teamSize: 1 } : {}) });
    const game = MINI_BY_ID[p.id];
    if (game) set({ mapId: game.map });
  };
  const pickList = async (id: string) => {
    setListErr('');
    if (!id) return set({ list: null });
    try {
      const r = await api<{ list: MapList }>(`/lists/${encodeURIComponent(id)}?lite=1`);
      if (!r.list.ids.length) return setListErr('That list is empty.');
      set({ list: { id, name: r.list.name, shuffle: !!v.list?.shuffle, maps: r.list.ids } });
    } catch (e) {
      setListErr((e as Error).message);
    }
  };
  const listOptions = [...(myLists ?? []).map((l) => ({ id: l.id, name: l.name })), ...(v.list && !v.list.pool && !myLists?.some((l) => l.id === v.list!.id) && !starLists.some((l) => l.id === v.list!.id) ? [{ id: v.list.id, name: v.list.name }] : [])];
  const t = (k: string) => tag?.(k) ?? null;
  const L = (text: string, k: string) => (tag ? <span className="gs-lab">{text}{t(k)}</span> : text);
  const modes = MODES.filter((q) => q !== 'knock' || KNOCK_LIVE || mode === 'knock');
  const game: GameValues = { timeLimitMin: v.timeLimitMin, capLimit: v.capLimit, mercy: v.mercy, teamSize: v.teamSize, bots: v.bots, botLevel: v.botLevel, botEase: v.botEase, flagReset: v.flagReset, gravityStyle: v.gravityStyle, switching: v.switching, rules: v.rules };

  const hasList = !v.sandbox && (!!v.list || (canEdit && !!me));
  /* what differs from a normal game and isn't one of the rows above: the More settings row says it, for everyone */
  const hostRules = shown && !v.sandbox ? gameRules({ def: shown, isPrivate: true, settings: { rules: v.rules, timeLimitMin: v.timeLimitMin, capLimit: v.capLimit, mercy: v.mercy, flagReset: v.flagReset, gravityStyle: v.gravityStyle } }).filter((r) => r.from !== 'map' && !ROW_RULES.has(r.id)).map((r) => r.text) : [];
  const changed = [
    ...hostRules,
    !v.sandbox && v.switching && v.switching !== 'fair' ? (v.switching === 'any' ? 'Team switch any time' : 'No team switching') : '',
    !v.sandbox && v.minPing ? `Minimum ping ${v.minPing} ms` : '',
    v.list ? `Map list ${v.list.name}` : '',
    !v.sandbox && (!v.listed || inviteOnly) ? 'Not in the games list' : '',
  ].filter(Boolean);

  /* the dialog's parts before Advanced: Rules, Maps, Game, Setups */
  const moreFields = (v.sandbox ? MORE_SANDBOX : MORE).filter((f) => ease || f !== 'botEase');
  const parts: SheetPart[] = [
    ...(moreFields.length || !v.sandbox ? [{
      key: 'rules',
      label: 'Rules',
      words: 'mercy team switch switching minimum ping ease bots lag',
      body: (
        <>
          <GameSettingsFields only={moreFields} s={game} queue={mode} def={shown} isHost={canEdit} tag={tag} set={(p) => set(p as SetupPatch)} />
          {!v.sandbox && (
            <label>
              {L('Minimum ping', 'minPing')}
              <MinPingSelect value={v.minPing} disabled={!canEdit} onPick={(ms) => set({ minPing: ms })} />
            </label>
          )}
          {rulesNote}
        </>
      ),
    }] : []),
    ...(hasList || mapExtra
      ? [{
          key: 'maps',
          label: 'Maps',
          words: 'map list order shuffle queue loop',
          body: (
            <>
              {hasList && (
                <>
                  <label>
                    {L('Map list', 'list')}
                    <select disabled={!canEdit} value={v.list?.pool ? 'pool' : v.list?.id ?? ''} data-testid="lobby-list" onChange={(e) => e.target.value !== 'pool' && void pickList(e.target.value)}>
                      <option value="">Off</option>
                      {v.list?.pool && <option value="pool">Picked maps</option>}
                      {listOptions.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                      {starLists.length > 0 && (
                        <optgroup label="Starred">
                          {starLists.map((l) => <option key={l.id} value={l.id}>{l.name}{l.owner ? ` by ${shownName(l.owner)}` : ''}</option>)}
                        </optgroup>
                      )}
                    </select>
                  </label>
                  {v.list && (
                    <label>
                      {L('Order', 'list')}
                      <select disabled={!canEdit} value={v.list.shuffle ? 'shuffle' : 'order'} onChange={(e) => set({ list: { id: v.list!.id, name: v.list!.name, shuffle: e.target.value === 'shuffle', ...(v.list!.pool ? { pool: true } : {}) } })}>
                        <option value="order">In order</option>
                        <option value="shuffle">Shuffled</option>
                      </select>
                    </label>
                  )}
                  {v.list && (v.list.at || v.list.n) ? (
                    <p className="lb-note lobby-list-note">
                      {v.list.at ? `Map ${v.list.at} of ${v.list.n}` : `${v.list.n} ${v.list.n === 1 ? 'map' : 'maps'}`}
                      {v.list.next ? <> · Next: <b>{v.list.next}</b></> : null}
                    </p>
                  ) : null}
                  {listErr && <p className="err small">{listErr}</p>}
                </>
              )}
              {mapExtra && <div className="lbm-block">{mapExtra}</div>}
            </>
          ),
        }]
      : []),
    {
      key: 'game',
      label: 'Game',
      words: 'name password where server computer host games list listed public private group open challenge champion',
      body: (
        <>
          {gameExtra}
          {!v.sandbox && (
            <label className="check">
              <input type="checkbox" disabled={!canEdit || inviteOnly} checked={v.listed && !inviteOnly} data-testid="lobby-listed" onChange={(e) => set({ listed: e.target.checked })} />
              Show in the games list{t('listed')}
            </label>
          )}
          {!v.sandbox && inviteOnly && <div className="muted" data-testid="lobby-invite-only">Test rooms are invite only.</div>}
        </>
      ),
    },
    ...(setups ? [{ key: 'setups', label: 'Setups', words: 'setups saved save load presets', body: <div className="lbm-block">{setups}</div> }] : []),
  ];

  const mapActs = canEdit ? (
    <div className="lb-map-acts">
      <button type="button" className="btn sm" data-testid="lobby-map-pick" aria-haspopup="dialog" title={mapName} onClick={() => setPicker(true)}>
        <IconMap size={15} />
        {tg('game.pick.change')}
      </button>
      {!v.party && (
        <button type="button" className="btn sm ghost lb-forme" data-testid="lobby-forme" disabled={picking} title={tg('game.pick.forMeTip', { n: people })} onClick={() => void forMe()}>
          <IconSpark size={15} />
          {tg('game.pick.forMe')}
        </button>
      )}
      {/* a sandbox can play the showcase (every map piece) */}
      {v.sandbox && mode === 'ctf' && v.mapId !== SANDBOX_MAP.id && <button type="button" className="btn ghost sm" onClick={() => set({ mapId: SANDBOX_MAP.id })}>Every piece</button>}
      {pickErr && <span className="err small" role="alert">{pickErr}</span>}
    </div>
  ) : null;

  return (
    <div className={`lb-setup${canEdit ? '' : ' lb-ro'}`} data-testid="lobby-settings" ref={root}>
      {/* ---- the map ---- */}
      <section className="lb-ess" data-testid="lobby-sec-map" aria-label="Map">
        {mapCard && shown ? (
          <LobbyMapCard def={shown} onChange={canEdit && !v.party ? () => setPicker(true) : undefined} acts={mapActs} />
        ) : (
          <div className="lb-mapcard lb-mapcard-bare">
            <div className="lb-mapcard-text"><b className="lb-mapcard-name">{mapName}</b></div>
            {mapActs}
          </div>
        )}
        {!canEdit && <p className="lb-note lb-who" data-testid="lobby-who-picks">{pickedBy ? `${pickedBy} picks the game.` : 'The host picks the game.'}</p>}
      </section>
      {picker && (
        <MapBrowser
          current={v.mapId}
          currentName={mapName}
          canPick={canEdit}
          mode={mode === 'any' ? undefined : (mode as Exclude<Queue, 'any'>)}
          people={people}
          onPick={(id) => { setPicker(false); set({ mapId: id }); }}
          onClose={() => setPicker(false)}
          listId={v.list?.id}
          onList={canEdit && me ? (id) => void pickList(id) : undefined}
          pool={usePool && v.list?.pool ? v.pool ?? [] : undefined}
          onPool={usePool && canEdit ? (ids) => { setPicker(false); set({ pool: ids }); } : undefined}
        />
      )}

      {/* ---- the settings most hosts change, a row each ---- */}
      <section className="lb-rows" data-testid="lobby-sec-teams" aria-label="Game">
        <label>
          <span className="lb-lab-row">
            {L('Mode', 'mapId')}
            <button type="button" className="link lb-lab-link" data-testid="lobby-all-modes" onClick={() => setSheet('modes')}>All modes</button>
          </span>
          <select disabled={!canEdit} value={v.party ? 'party' : mode} data-testid="lobby-mode" onChange={(e) => {
            /* Party mode (server/party.ts): a random mini-game each round; any other pick turns it off */
            if (e.target.value === 'party') return set({ party: partyOf() });
            if (v.party) set({ party: null });
            pickMode(e.target.value as Queue);
          }}>
            {modes.map((q) => <option key={q} value={q}>{QUEUE_LABEL[q]}</option>)}
            <option value="party">Party</option>
          </select>
        </label>
        {v.party && (
          <>
            <label data-testid="lobby-sec-party">
              {L('Rounds', 'party')}
              <select disabled={!canEdit} value={v.party.rounds} data-testid="party-rounds" onChange={(e) => set({ party: partyOf({ rounds: Number(e.target.value) }) })}>
                {[3, 5, 8, 10, 12, 15].map((n) => <option key={n} value={n}>{n} rounds</option>)}
              </select>
            </label>
            <label>
              {L('Party games', 'party')}
              <button type="button" className="btn ghost" disabled={!canEdit} data-testid="party-games" title="A random mini-game each round" onClick={() => setSheet('party')}>{v.party.games?.length ? `${v.party.games.length} picked` : 'All'}</button>
            </label>
          </>
        )}
        <GameSettingsFields only={v.sandbox ? CORE_SANDBOX : CORE} s={game} queue={mode} def={shown} isHost={canEdit} tag={tag} maxTeam={maxTeam} set={(p) => set(p as SetupPatch)} />
        {sandboxOption && (
          /* a sandbox (shared/sandbox.ts): no clock, bots and tools in a panel, nothing recorded */
          <label className="check" title="No clock, bots and tools to test with, nothing recorded">
            <input type="checkbox" disabled={!canEdit} checked={!!v.sandbox} data-testid="grp-sandbox" onChange={(e) => set({ sandbox: e.target.checked })} />
            Sandbox{t('sandbox')}
          </label>
        )}
      </section>
      {sheet === 'modes' && (
        <ModeSheet title={canEdit ? 'Pick a mode' : 'Modes and mini-games'} onClose={() => setSheet(null)}>
          <ModeGrid pick={canEdit ? onModePick : undefined} selected={{ mode, mini: curMini, party: !!v.party, sumo: !!shown?.sumo || !!shown?.rallyBall }} testid="lobby-mode-grid" />
        </ModeSheet>
      )}
      {sheet === 'party' && v.party && (
        <PartyGames games={v.party.games} onClose={() => setSheet(null)} onSave={(games) => {
          /* (and the map shown is one of the picked games: the first round plays it) */
          const first = games && !games.includes(curMini ?? '') ? MINI_BY_ID[games[0]]?.map : undefined;
          set({ party: { rounds: v.party?.rounds ?? 8, ...(games ? { games } : {}) }, ...(first ? { mapId: first } : {}) });
        }} />
      )}

      {/* ---- everything else: one row that says what differs, opening the dialog ---- */}
      <button type="button" className={`lb-more-btn${changed.length ? ' changed' : ''}`} aria-haspopup="dialog" aria-expanded={!!more} data-testid="lobby-more" onClick={() => setMore(parts[0].key)}>
        <span className="lb-more-k">{canEdit ? 'More settings' : 'All settings'}</span>
        <span className="lb-more-sum" data-testid="lobby-changed" title={changed.join(', ')}>{changed.length ? `${changed.length} changed: ${changed.join(', ')}` : canEdit ? 'Rules, maps, game, setups' : 'Read only'}</span>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden><path d="M9 6l6 6-6 6" /></svg>
      </button>
      {more && (
        <AdvancedSheet
          className="lb-sheet"
          title={canEdit ? 'Settings' : 'All settings'}
          extra={parts}
          first={more}
          rules={v.rules}
          isHost={canEdit}
          onChange={(rules) => set({ rules })}
          note={advNote}
          def={shown}
          noRules={!!v.sandbox}
          onClose={() => setMore(null)}
        />
      )}
    </div>
  );
}
