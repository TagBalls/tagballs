/* (its rules from styles.css: first-load CSS split) */

import { LazyMusicPicks } from '../ui/musicLazy';
import './Settings.styles.css';
import { applySearch } from '../lib/settingsSearch';
import { PACK_LEVEL } from '../../shared/unlocks';
import { ADAPTIVE } from '../../shared/adaptiveLive';
import { CONN_CHOICE } from '../../shared/connChoiceLive';
import { packOpenTo } from '../lib/packOpen';
import { LangPick } from '../ui/langPick';
import { FfaColorPick } from '../ui/ffaPick';
import { AvatarPick } from '../ui/avatarPick';
import { ANGLE_LABEL, ANGLE_ORDER, CHASE_DIST_LABEL, CHASE_UP_LABEL } from '../game/view3d/orbit';
import { CAM3D_MORE_LIVE } from '../game/view3d/cam3dLive';
import { VIEW_LABEL, type ViewSetting } from '../game/view3d/host';
import { BOOST_VIEW } from '../game/view3d/modeView';
import { MODE_LABEL, type MapMode } from '../../shared/mapModes';
import { minimap2dLive } from '../../shared/minimapLive';
import { MINIMAP_PREF_LABEL, MINIMAP_SIZE_LABEL, type MinimapPref, type MinimapSize } from '../../shared/minimap';
import { CAM_CONTROLS_LABEL, CAM_CONTROLS_ORDER, LOOK_SENS_MAX, LOOK_SENS_MIN, LOOK_TILT_LABEL, LOOK_TILT_ORDER, MOUSE_LOOK_LABEL, MOUSE_LOOK_ORDER } from '../game/view3d/cam3dMore';
import { EmoteArt } from '../ui/emotes';

import { DEFAULT_EMOTES } from '../../shared/unlocks';
import { PrivacySettings } from '../ui/privacy';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { type SwitchGroup, OTHERS_PETS_HINT, OTHERS_PETS_LABEL, OTHERS_PETS_ORDER, othersPetsMode, MY_PET_HINT, MY_PET_LABEL, MY_PET_ORDER, myPetMode, petPlayLabel, FFA_COLORS_HINT, FFA_COLORS_LABEL, FFA_COLORS_ORDER, ffaColorsMode, SKIN_LOOK_HINT, SKIN_LOOK_LABEL, SKIN_LOOK_ORDER, skinLookMode, PU_RINGS_HINT, PU_RINGS_LABEL, PU_RINGS_ORDER, groupAll, groupAllOn, groupById, groupChanged, groupReset, shownItems, switchDim, switchLock, switchNote, switchValue } from '../lib/visualToggles';
import { ACTION_LABEL, DEFAULTS, EMOTE_ACTIONS, MACRO_MAX, MACRO_TEXT_MAX, keyLabel, setSettings, useSettings, type Action, type Macro, type Settings as SettingsT } from '../lib/settings';
import { joinerPatch, joinerSet, useHostsWake } from '../lib/joiner';
import { startingWords } from '../ui/serverRows';
import { DEDICATED_CITY } from '../../shared/status';
import { BACKUP_NOTE, regionRuns } from '../../shared/roomRuns';
import { CHATBITS_ON } from '../../shared/chatBits';
import { GAMES_CHAT_LIVE } from '../../shared/gamesChatLive';
import { QuickChatSlots } from '../ui/quickChat';
import { NAME_SIZES, REGION_LABEL, arrowKeyAim, type NameSize } from '../lib/settings';
import { ARROWS_TILT_LIVE } from '../../shared/arrowsTiltLive';
import { ConnectionRow, NetcodeRow } from '../ui/serverNear';
import { savedHz, savedLockDown } from '../game/frameRate';
import { FrameRateSelect } from '../ui/frameRateSelect';
import { integratedGpu } from '../game/frameLock';
import { gpuClass, gpuName } from '../game/backdropCull';
import { gpuLine } from '../game/gpuKind';
import { GPU_LINE } from '../../shared/clientPerfLive';
import { BACKDROP_TIP, CONNECTION_CHOICE_TIP, CONNECTION_TIP, EVENT_MSGS_TIP, FRAME_RATE_TIP, NETCODE_TIP, QUALITY_ROW_TIP } from '../lib/settingTips';
import { HostPrefPick } from '../ui/hostedWhere';
import { LIGHT_NET_ON } from '../../shared/lightNetLive';
import { refreshMe, useMe } from '../lib/me';
import { sfx, setVolume, siteSound } from '../game/sound';
import { takeMusic } from '../game/music';
import { SFX_MORE_LIVE } from '../game/sfxMoreLive';
import { PACKS } from '../game/packs';
import { TP_PACKS, tpPackUrl } from '../../shared/tpPacks';
import { TP_SORTS, TP_SORT_LABEL, sortTpPacks, type TpSort } from '../../shared/tpPackOrder';
import { reloadOwned, useOwned } from '../lib/owned';
import { PackPreview } from '../ui/PackPreview';
import { PackBy } from '../ui/packBy';
import { Link } from '../ui/bits';
import { DesktopNotesToggle } from '../ui/Bell';
import { NotifySettings } from '../ui/notifySettings';
import { IconDownload, IconEye, IconKey, IconLock, IconMic, IconPlay, IconSound, IconUser, IconWifi } from '../ui/icons';
import { CV_HINT, CV_LABEL, CV_ORDER, TEAM_MARKS_NOTE, cvOf, cvTeams, teamMarksOn, type ColorVision } from '../lib/colorVision';
import { motionReduced, systemReducedMotion } from '../lib/motion';
import { TEXT_SIZES, type TextSize } from '../lib/textSize';
import { COLORS } from '../game/render';
import { autoLevel, autoNotch, autoPlain, loadAuto3, stepsLine } from '../game/autoNotch';
import { useHudStore } from '../game/useClient';
import { VoiceSettingsCard } from '../ui/voiceSettings';
import { AudioCard } from '../ui/audioSettings';
import { ReplaySettings } from './Replays';
import { OfflineSettings } from '../ui/offline';
import { Presets } from '../ui/presets';
import '../game/gmsets.css';
import '../ui/settingsSimple.css';
import { KeyBinds } from '../ui/keybinds';

import { returnChoice } from '../lib/gameReturnRule';
import { MUSIC_WHERE_LABEL, MUSIC_WHERE_ORDER, musicWhere, musicWherePatch, gameMusicPlays, menuMusicPlays, type MusicWhere } from '../lib/musicWhere';

import { SimPingRows } from '../ui/simPingRows';
import { t } from '../../i18n/t/account';

type Tab = 'controls' | 'display' | 'access' | 'sound' | 'voice' | 'network' | 'replays' | 'offline' | 'notifications' | 'privacy';
const TABS: { id: Tab; label: string; icon: typeof IconKey }[] = [
  { id: 'controls', label: 'Controls', icon: IconKey },
  { id: 'display', label: 'Display', icon: IconEye },
  /* color vision, team marks, reduce motion (lib/colorVision.ts, lib/motion.ts) */
  { id: 'access', label: 'Accessibility', icon: IconUser },
  { id: 'sound', label: 'Sound', icon: IconSound },
  { id: 'voice', label: 'Voice', icon: IconMic },
  { id: 'network', label: 'Network', icon: IconWifi },
  { id: 'replays', label: 'Replays', icon: IconPlay },
  /* maps kept on this device and drafts waiting to sync (ui/offline.tsx) */
  { id: 'offline', label: 'Offline', icon: IconDownload },
  /* desktop notifications, Web Push and the reminder switches (ui/notifySettings.tsx), while reminders are on */
  ...([]),
  { id: 'privacy', label: 'Privacy', icon: IconLock },
];

export default function Settings() {
  const s = useSettings();
  const me = useMe();

  const owned = useOwned(me?.id);
  const [tab, setTab] = useState<Tab>(() => (TABS.some((t) => `#${t.id}` === location.hash) ? (location.hash.slice(1) as Tab) : 'controls'));
  /* a link to another tab on this page (Voice's "Audio" opens #sound) */
  useEffect(() => {
    const on = () => {
      const h = location.hash.slice(1) as Tab;
      if (TABS.some((t) => t.id === h)) setTab(h);
    };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);

  useEffect(() => {
    history.replaceState(null, '', `#${tab}`);
  }, [tab]);

  /* Search settings: while it has words every tab's cards show, filtered to
     the rows whose label, tip or card heading has every word; Escape or clearing it brings the tabs back; / focuses it */
  const [q, setQ] = useState('');
  const searching = q.trim() !== '';
  const on = (id: Tab) => tab === id || searching;
  const body = useRef<HTMLDivElement>(null);
  const searchBox = useRef<HTMLInputElement>(null);
  const [hits, setHits] = useState(0);
  useLayoutEffect(() => {
    if (body.current) setHits(applySearch(body.current, q));
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      e.preventDefault();
      searchBox.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  /* chat macros: the same key capture, one row at a time */
  const macros: Macro[] = Array.isArray(s.macros) ? s.macros : [];
  const [macroBind, setMacroBind] = useState<number | null>(null);
  const [tpSort, pickTpSort] = useTpSort();
  const setMacro = (i: number, patch: Partial<Macro>) => setSettings({ macros: macros.map((m, j) => (j === i ? { ...m, ...patch } : m)) });
  useEffect(() => {
    if (macroBind === null) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === 'Escape') return setMacroBind(null);
      setMacro(macroBind, { key: e.code === 'Backspace' || e.code === 'Delete' ? '' : e.code });
      setMacroBind(null);
    };
    window.addEventListener('keydown', onKey, { capture: true });
    return () => window.removeEventListener('keydown', onKey, { capture: true });
  }, [macroBind, macros]);
  /* what else a key does, for the conflict mark on a macro key */
  const usedBy = (code: string, macro: number) => {
    if (!code) return '';
    const a = (Object.keys(s.keys) as Action[]).find((k) => s.keys[k]?.includes(code));
    if (a) return ACTION_LABEL[a] ?? a;
    const j = macros.findIndex((m, k) => k !== macro && m.key === code);
    return j >= 0 ? `Macro ${j + 1}` : '';
  };

  return (
    <div className="page settings">
      <div className="page-head">
        <div>
          <span className="eyebrow">Options</span>
          <h1>Settings</h1>
        </div>
        <span className="save-note muted">
          {me ? 'Saved to your account' : <>Saved in this browser. <Link to="/account">Sign in</Link> to sync.</>}
        </span>
      </div>

      <div className="set-search-bar" role="search">
        <input ref={searchBox} className="adv-search set-search" type="search" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape' && q) { e.preventDefault(); e.stopPropagation(); setQ(''); } }} placeholder="Search settings" aria-label="Search settings" aria-describedby="set-search-n" data-testid="set-search" />
        <span id="set-search-n" className="muted small" role="status" aria-live="polite" data-testid="set-search-n">{searching ? (hits ? `${hits} found` : 'Nothing found') : ''}</span>
      </div>
      <div className="settings-layout">
        <nav className="panel settings-tabs">
          {TABS.filter((x) => x.id !== 'privacy' || me).map(({ id, label, icon: Icon }) => (
            <button key={id} className={`settings-tab${tab === id && !searching ? ' on' : ''}`} onClick={() => { setTab(id); setQ(''); }}>
              <Icon size={18} />
              {label}
            </button>
          ))}
        </nav>

        <div ref={body}>
          {on('controls') && (
            <section className="panel set-card">
              <CardHead title="Keys" s={s} keys={['keys']} tip="Click a key, then press the new one. Backspace clears it, Escape cancels." />
              <KeyBinds fold />
            </section>
          )}
          {on('controls') && (
            /* back to your kept game when its next game starts while another page shows (lib/gameReturn.ts) */
            <section className="panel set-card" data-testid="settings-game-return">
              <div className="set-head"><h2>Between games</h2></div>
              <div className="set-return-row">
                <span>When my next game starts</span>
                <div className="seg" role="radiogroup" aria-label="When my next game starts">
                  {([['go', 'Take me to my game'], ['ask', 'Ask'], ['never', 'Never']] as const).map(([v, label]) => (
                    <button key={v} type="button" role="radio" aria-checked={returnChoice(s.gameReturn) === v} className={returnChoice(s.gameReturn) === v ? 'on' : ''} data-testid={`settings-game-return-${v}`} onClick={() => setSettings({ gameReturn: v })}>{label}</button>
                  ))}
                </div>
              </div>
            </section>
          )}
          {on('controls') && (
            <MoreSection id="controls" label="More controls">
              <section className="panel set-card">
                <div className="set-head"><h2>Aiming</h2></div>
                {/* Arrows (shared/arrowAim.ts): hold the Arrows key and the move keys aim, or aim at the pointer */}
                {ARROWS_TILT_LIVE && (
                  <label className="range region-row first has-tip" data-tip="What aims your arrows: the move keys while you hold the Arrows key, or your mouse.">
                    <span>Arrow aim</span>
                    <select value={arrowKeyAim(s) ? 'keys' : 'mouse'} onChange={(e) => setSettings({ arrowAim: e.target.value as 'keys' | 'mouse' })}>
                      <option value="keys">Keys</option>
                      <option value="mouse">Mouse</option>
                    </select>
                    <b />
                  </label>
                )}
                {/* Grapple (shared/abilities.ts nearestHold): the nearest wall, or at the pointer */}
                <label className={`range region-row has-tip${ARROWS_TILT_LIVE ? '' : ' first'}`} data-tip="Where your grapple grabs: the nearest wall, or wherever your mouse points.">
                  <span>Grapple aim</span>
                  <select value={s.grappleAim === 'pointer' ? 'pointer' : 'near'} onChange={(e) => setSettings({ grappleAim: e.target.value as 'near' | 'pointer' })}>
                    <option value="near">Nearest wall</option>
                    <option value="pointer">Pointer</option>
                  </select>
                  <b />
                </label>
              </section>
              <section className="panel set-card">
                {/* your keys and emotes together, switched in one click */}
                <div className="set-head"><h2 className="has-tip" data-tip="Save your keys and emotes together, and switch between sets in one click.">Loadouts</h2></div>
                
              </section>
              <section className="panel set-card emote-set-card">
                {/* which emote is on which key: pick a key, then an emote (the same picker as on your profile) */}
                <div className="set-head"><h2 className="has-tip" data-tip="Which emote each emote key shows. Pick a key, then an emote.">Your emotes</h2></div>
                {me ? (
                  null
                ) : (
                  <>
                    <p className="muted small" style={{ margin: '0 0 10px' }}><Link to="/account">Sign in</Link> to choose your emotes. Guests have these:</p>
                    <div className="emote-row-guest">
                      {DEFAULT_EMOTES.map((id, i) => (
                        <span key={i} className="emote-key-guest"><b>{keyLabel(s.keys[EMOTE_ACTIONS[i]]?.[0] ?? `Digit${i + 1}`)}</b>{id ? <EmoteArt id={id} size={26} /> : null}</span>
                      ))}
                    </div>
                  </>
                )}
              </section>
              {/* quick chat's first layer (ui/quickChat.tsx, with the chat bits on) */}
              {CHATBITS_ON && <QuickChatSlots />}
              <section className="panel set-card">
                <div className="set-head">
                  <h2 className="has-tip" data-tip="A key that sends a message you wrote, to your team or to everyone.">Chat macros</h2>
                  {macros.length > 0 && macros.length < MACRO_MAX && (
                    <button className="btn ghost sm" onClick={() => { setSettings({ macros: [...macros, { key: '', text: '', team: true }] }); setMacroBind(macros.length); }}>Add macro</button>
                  )}
                </div>
                {macros.length === 0 ? (
                  <div className="macro-empty">
                    <span className="muted">No macros yet.</span>
                    <button className="btn sm" onClick={() => { setSettings({ macros: [{ key: '', text: '', team: true }] }); setMacroBind(0); }}>Add macro</button>
                  </div>
                ) : (
                  <div className="macros">
                    {macros.map((m, i) => {
                      const listening = macroBind === i;
                      const clash = listening ? '' : usedBy(m.key, i);
                      return (
                        <div key={i} className="macro-row">
                          <button
                            className={`keycap${listening ? ' listening' : ''}${!m.key && !listening ? ' blank' : ''}${clash ? ' clash' : ''}`}
                            title={clash ? `Also ${clash}` : 'The key that sends it'}
                            onClick={() => setMacroBind(i)}
                          >
                            {listening ? 'Press a key' : m.key ? keyLabel(m.key) : 'Key'}
                          </button>
                          <input type="text" value={m.text} maxLength={MACRO_TEXT_MAX} placeholder="Message" aria-label={`Macro ${i + 1} message`} onChange={(e) => setMacro(i, { text: e.target.value.slice(0, MACRO_TEXT_MAX) })} />
                          <div className="seg" role="radiogroup" aria-label="Send to">
                            <button role="radio" aria-checked={!!m.team} className={m.team ? 'on' : ''} title="Only your team sees it" onClick={() => setMacro(i, { team: true })}>Team</button>
                            <button role="radio" aria-checked={!m.team} className={!m.team ? 'on' : ''} title="Everyone in the game sees it" onClick={() => setMacro(i, { team: false })}>All</button>
                          </div>
                          <button className="icon-btn macro-x" aria-label={`Remove macro ${i + 1}`} title="Remove" onClick={() => { setMacroBind(null); setSettings({ macros: macros.filter((_, j) => j !== i) }); }}>×</button>
                          {clash && <span className="macro-clash">Also {clash}</span>}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
              { }
              {me?.admin && (
                <section className="panel set-card">
                  <div className="set-head"><h2>Admin testing</h2></div>
                  <Toggle
                    label="Unlock everything"
                    tip="Wear and use every item while testing. Buying still works as for anyone."
                    value={s.adminUnlockAll !== false}
                    set={(v) => {
                      setSettings({ adminUnlockAll: v });
                      /* the setting reaches the account after a short wait; then reload what you own */
                      setTimeout(() => void refreshMe().then(() => reloadOwned(me.id)), 900);
                    }}
                  />
                </section>
              )}
            </MoreSection>
          )}

          {on('display') && (
            <>
              <section className="panel set-card">
                <div className="set-head"><h2>Presets</h2></div>
                <Presets manage />
              </section>
              {/* the two most changed, with the presets above: how good it looks and from where */}
              <section className="panel set-card" data-testid="set-basics">
                <div className="set-head"><h2>Basics</h2></div>
                <label className="range region-row first has-tip tip-lines" data-tip={QUALITY_ROW_TIP}>
                  <span>Quality</span>
                  <select value={s.quality ?? 'auto'} data-testid="set-quality" onChange={(e) => setSettings({ quality: e.target.value as SettingsT['quality'] })}>
                    <AutoOption />
                    <option value="high">High</option>
                    <option value="medium">Medium</option>
                    <option value="low">Low</option>
                  </select>
                  <b />
                </label>
                <label className="range region-row has-tip tip-lines" data-tip={FRAME_RATE_TIP}>
                  <span>Frame rate</span>
                  <FrameRateSelect value={s.frameRate ?? 'auto'} />
                  <b />
                </label>
                <div className="range region-row has-tip" data-testid="set-backdrop-row" data-tip={BACKDROP_TIP}>
                  <span>Backdrop</span>
                  
                  <b />
                </div>
                {GPU_LINE ? <GpuLine /> : <IgpuNote />}
                {/* (lowend) Auto never lowers the picture out of sight: what it has turned off on this device */}
                {(s.quality ?? 'auto') === 'auto' && <AutoLowered />}
                { }
                <Toggle label="Seasonal look" tip="Holiday decorations on Home and the Store at the time of year. Never in games." value={s.seasonalLook !== false} set={(v) => setSettings({ seasonalLook: v })} />
                {/* a small card for one of the site's features while you wait, after a game and on empty pages (ui/spotSlot.tsx);
                    the card's Don't show these turns it off here */}
                <Toggle label="Feature tips" tip="A small card about another part of the site while you wait, after a game and on empty pages." value={s.featureTips !== false} set={(v) => setSettings({ featureTips: v })} />
                {/* 2D, or a 3D view (game/view3d); side-view maps always draw in 2D */}
                <label className="range region-row has-tip" data-tip="How you see the game: flat from above, or one of the 3D cameras. Side-view maps are always 2D.">
                  <span>View</span>
                  <select value={s.view3d ?? '2d'} data-testid="set-view" onChange={(e) => setSettings({ view3d: e.target.value as SettingsT['view3d'], viewSet: true })}>
                    <option value="2d">2D</option>
                    <option value="top">3D top-down</option>
                    <option value="tilted">3D tilted</option>
                    <option value="chase">3D third person</option>
                    <option value="first">3D first person</option>
                    <option value="manual">3D free camera</option>
                  </select>
                  <b />
                </label>
                {/*: hidden while only English is on offer */}
                <LangPick />
              </section>
              <section className="panel set-card">
                <h2 className="has-tip" data-tip="How the arena and balls look. Only you see your pack.">Texture pack</h2>
                <div className="packs">
                  {PACKS.map((p) => {
                    const locked = !packOpenTo(p.id, me, owned);
                    const art = <PackPreview pack={p.id} />;
                    return (
                    <button key={p.id} className={`pack${s.pack === p.id && !locked ? ' on' : ''}${locked ? ' locked' : ''}`} disabled={locked} onClick={() => setSettings({ pack: p.id })}>
                      {art}
                      <span className="pack-head">
                        <b>{p.name}</b>
                        {locked ? <span className="pill">{PACK_LEVEL[p.id]}°</span> : s.pack === p.id && <span className="pill">In use</span>}
                      </span>
                      <span className="desc">{locked ? `Unlocks at ${PACK_LEVEL[p.id]}°.` : p.desc}</span>
                      <span className="pack-by">by TagBalls</span>
                    </button>
                    );
                  })}
                </div>
                { }
                <details className="set-more" open={TP_PACKS.some((p) => p.id === s.pack)}>
                  <summary><h3 className="packs-group">ClassicGame packs</h3><span className="set-more-n">{TP_PACKS.length}</span></summary>
                <div className="packs-bar">
                  <p className="muted">Made by ClassicGame players. Their makers earn royalties when you play with them.</p>
                  <select className="packs-sort" aria-label="Sort packs" data-testid="tp-sort" value={tpSort} onChange={(e) => pickTpSort(e.target.value as TpSort)}>
                    {TP_SORTS.map((k) => <option key={k} value={k}>{TP_SORT_LABEL[k]}</option>)}
                  </select>
                </div>
                <div className="packs tp">
                  {sortTpPacks(TP_PACKS, tpSort).map((p) => (
                    <button key={p.id} className={`pack${s.pack === p.id ? ' on' : ''}`} onClick={() => setSettings({ pack: p.id })}>
                      <img className="pack-preview" src={tpPackUrl(p, 'thumb.webp')} alt="" loading="lazy" decoding="async" />
                      <span className="pack-head">
                        <b>{p.name}</b>
                        {s.pack === p.id && <span className="pill">In use</span>}
                      </span>
                      <PackBy id={p.id} className="desc" />
                    </button>
                  ))}
                </div>
                </details>
              </section>
              {/* everything else, one click down (remembered in this browser) */}
              <MoreSection id="display" label="All display options">
              {/* the switches, in groups (lib/visualToggles.ts; the game's Esc menu shows the same) */}
              <GroupCard s={s} id="others">
                <label className="range first has-tip" data-tip="How see-through other players' names are.">
                  <span>Name opacity</span>
                  <input type="range" min={0} max={1} step={0.05} value={s.nameOpacity ?? 1} disabled={!s.showNames} onChange={(e) => setSettings({ nameOpacity: Number(e.target.value) })} />
                  <b>{Math.round((s.nameOpacity ?? 1) * 100)}%</b>
                </label>
                <label className="range region-row has-tip" data-tip="How big other players' names are.">
                  <span>Name size</span>
                  <select value={s.nameSize ?? 'large'} disabled={!s.showNames} data-testid="set-name-size" onChange={(e) => setSettings({ nameSize: e.target.value as NameSize })}>
                    {NAME_SIZES.map((n) => <option key={n.key} value={n.key}>{n.label}</option>)}
                  </select>
                  <b />
                </label>
                { }
                <label className="range region-row has-tip" data-tip={OTHERS_PETS_HINT}>
                  <span>Others' pets</span>
                  <select value={othersPetsMode(s)} disabled={s.competitive} data-testid="set-others-pets" onChange={(e) => setSettings({ othersPets: e.target.value as SettingsT['othersPets'] })}>
                    {OTHERS_PETS_ORDER.map((k) => <option key={k} value={k}>{OTHERS_PETS_LABEL[k]}</option>)}
                  </select>
                  <b />
                </label>
                {/* ball colors in free-for-all games (shared/ffaColors.ts) */}
                <label className="range region-row has-tip" data-tip={FFA_COLORS_HINT}>
                  <span>Free for all colors</span>
                  <select value={ffaColorsMode(s)} data-testid="set-ffa-colors" onChange={(e) => setSettings({ ffaColors: e.target.value as SettingsT['ffaColors'] })}>
                    {FFA_COLORS_ORDER.map((k) => <option key={k} value={k}>{FFA_COLORS_LABEL[k]}</option>)}
                  </select>
                  <b />
                </label>
                { }
                <label className="range region-row has-tip" data-tip={SKIN_LOOK_HINT}>
                  <span>Skins</span>
                  <select value={skinLookMode(s)} data-testid="set-skin-look" onChange={(e) => setSettings({ skinLook: e.target.value as SettingsT['skinLook'] })}>
                    {SKIN_LOOK_ORDER.map((k) => <option key={k} value={k}>{SKIN_LOOK_LABEL[k]}</option>)}
                  </select>
                  <b />
                </label>
              </GroupCard>
              <GroupCard s={s} id="mine">
                {/* your small picture by your name (ui/avatar.tsx, shared/avatars.ts): your ball, or one of the set */}
                <div className="range first av-row has-tip" data-tip="The small picture by your name: your ball, or one you pick." data-testid="set-avatar">
                  <span>Your picture</span>
                  <AvatarPick />
                </div>
                {/* your color in games without teams (ui/ffaPick.tsx, shared/ffaColors.ts) */}
                <div className="range ffa-row has-tip" data-tip="Your ball's color in games without teams." data-testid="set-ffa-color">
                  <span>Your color in free for all</span>
                  <FfaColorPick />
                </div>
                <label className="range has-tip" data-tip="How see-through your own name is.">
                  <span>My name opacity</span>
                  <input type="range" min={0} max={1} step={0.05} value={s.myNameOpacity ?? 1} disabled={!s.showNames} onChange={(e) => setSettings({ myNameOpacity: Number(e.target.value) })} />
                  <b>{Math.round((s.myNameOpacity ?? 1) * 100)}%</b>
                </label>
                { }
                <label className="range region-row has-tip" data-tip={MY_PET_HINT}>
                  <span>Your pet</span>
                  <select value={myPetMode(s)} disabled={s.myPet === false} data-testid="set-my-pet" onChange={(e) => setSettings({ myPetShow: e.target.value as SettingsT['myPetShow'] })}>
                    {MY_PET_ORDER.map((k) => <option key={k} value={k}>{MY_PET_LABEL[k]}</option>)}
                  </select>
                  <b />
                </label>
                { }
                <label className="range has-tip" data-tip="How much your pet shows while you play, when Your pet is Faint.">
                  <span>Your pet in play</span>
                  <input type="range" min={0} max={1} step={0.02} value={s.myPetPlay ?? 0.36} disabled={s.myPet === false || myPetMode(s) !== 'dim'} data-testid="set-my-pet-play" onChange={(e) => setSettings({ myPetPlay: Number(e.target.value) })} />
                  <b>{petPlayLabel(s.myPetPlay ?? 0.36)}</b>
                </label>
              </GroupCard>
              <GroupCard s={s} id="effects" />
              <GroupCard s={s} id="screen">
                {/* the 2D minimap (game/minimap2d.ts): Auto follows the mode, the map and the game's host */}
                {minimap2dLive() && (
                  <>
                    <label className="range region-row first has-tip" data-tip="The small map in the corner. Auto shows it on big maps.">
                      <span>Minimap</span>
                      <select value={s.minimap ?? 'auto'} data-testid="set-minimap" onChange={(e) => setSettings({ minimap: e.target.value as MinimapPref })}>
                        {(['auto', 'always', 'never'] as const).map((k) => <option key={k} value={k}>{MINIMAP_PREF_LABEL[k]}</option>)}
                      </select>
                      <b />
                    </label>
                    <label className="range region-row has-tip" data-tip="How big the small map is.">
                      <span>Minimap size</span>
                      <select value={s.minimapSize ?? 'small'} onChange={(e) => setSettings({ minimapSize: e.target.value as MinimapSize })}>
                        {(['small', 'medium'] as const).map((k) => <option key={k} value={k}>{MINIMAP_SIZE_LABEL[k]}</option>)}
                      </select>
                      <b />
                    </label>
                  </>
                )}
                {/* Powerup range rings (game/rangeRings.ts) */}
                <label className={`range region-row has-tip${minimap2dLive() ? '' : ' first'}`} data-tip={PU_RINGS_HINT}>
                  <span>Powerup range rings</span>
                  <select value={s.puRings ?? 'mine'} data-testid="set-pu-rings" onChange={(e) => setSettings({ puRings: e.target.value as SettingsT['puRings'] })}>
                    {PU_RINGS_ORDER.map((k) => <option key={k} value={k}>{PU_RINGS_LABEL[k]}</option>)}
                  </select>
                  <b />
                </label>
              </GroupCard>
              <GroupCard s={s} id="notes">
                {/* Game event messages (lib/visualToggles.ts eventMsgsOn): off by default; a custom game's host can show them */}
                <label className="range region-row first has-tip" data-tip={EVENT_MSGS_TIP}>
                  <span>Game event messages</span>
                  <select value={s.eventMsgs ? 'on' : 'off'} data-testid="set-event-msgs" onChange={(e) => setSettings({ eventMsgs: e.target.value === 'on' })}>
                    <option value="off">Off</option>
                    <option value="on">On</option>
                  </select>
                  <b />
                </label>
              </GroupCard>
              <GroupCard s={s} id="camera">
                {/* each mode's own view, as last picked in a game of it (game/view3d/modeView.ts) */}
                <ViewByModeRows s={s} />
                <label className="range region-row has-tip" data-tip="How steep the 3D camera looks down.">
                  <span>Camera angle</span>
                  <select value={s.camAngle ?? 'tilted'} onChange={(e) => setSettings({ camAngle: e.target.value as SettingsT['camAngle'] })}>
                    {ANGLE_ORDER.map((a) => <option key={a} value={a}>{ANGLE_LABEL[a]}</option>)}
                  </select>
                  <b />
                </label>
                <label className="range has-tip" data-tip="Third person: how far behind your ball the camera follows.">
                  <span>Follow distance</span>
                  <input type="range" min={0} max={2} step={1} value={s.chaseDist ?? 1} onChange={(e) => setSettings({ chaseDist: Number(e.target.value) })} />
                  <b>{CHASE_DIST_LABEL[s.chaseDist ?? 1]}</b>
                </label>
                <label className="range has-tip" data-tip="Third person: how high above your ball the camera follows.">
                  <span>Follow height</span>
                  <input type="range" min={0} max={2} step={1} value={s.chaseHeight ?? 1} onChange={(e) => setSettings({ chaseHeight: Number(e.target.value) })} />
                  <b>{CHASE_UP_LABEL[s.chaseHeight ?? 1]}</b>
                </label>
                {/* more 3D camera controls (CAM3D_MORE_LIVE): the widget and hints, mouse look and its feel */}
                {CAM3D_MORE_LIVE && (
                  <>
                    <label className="range region-row has-tip" data-tip="The on-screen buttons and hints for turning the 3D camera.">
                      <span>Camera controls</span>
                      <select value={s.camControls ?? 'show'} onChange={(e) => setSettings({ camControls: e.target.value as SettingsT['camControls'] })}>
                        {CAM_CONTROLS_ORDER.map((c) => <option key={c} value={c}>{CAM_CONTROLS_LABEL[c]}</option>)}
                      </select>
                      <b />
                    </label>
                    <label className="range region-row has-tip" data-tip="Turn the 3D camera with your mouse.">
                      <span>Mouse look</span>
                      <select value={s.mouseLook ?? 'off'} onChange={(e) => setSettings({ mouseLook: e.target.value as SettingsT['mouseLook'] })}>
                        {MOUSE_LOOK_ORDER.map((m) => <option key={m} value={m}>{MOUSE_LOOK_LABEL[m]}</option>)}
                      </select>
                      <b />
                    </label>
                    {/* mouse look's tilt in third person and free camera: free, or held at a preset (the Tilt key cycles it) */}
                    <label className="range region-row has-tip" data-tip="Third person and free camera: let the mouse tilt the camera, or hold it at a set tilt.">
                      <span>Look tilt</span>
                      <select value={s.lookTilt ?? 'free'} onChange={(e) => setSettings({ lookTilt: e.target.value as SettingsT['lookTilt'] })}>
                        {LOOK_TILT_ORDER.map((t) => <option key={t} value={t}>{LOOK_TILT_LABEL[t]}</option>)}
                      </select>
                      <b />
                    </label>
                    <label className="range has-tip" data-tip="How fast the camera turns when you move the mouse.">
                      <span>Look sensitivity</span>
                      <input type="range" min={LOOK_SENS_MIN} max={LOOK_SENS_MAX} step={0.05} value={s.lookSens ?? 1} onChange={(e) => setSettings({ lookSens: Number(e.target.value) })} />
                      <b>{(s.lookSens ?? 1).toFixed(2)}×</b>
                    </label>
                    <Toggle label="Invert Y" tip="Moving the mouse up looks down, like a plane." value={!!s.lookInvert} set={(v) => setSettings({ lookInvert: v })} />
                  </>
                )}
                <label className="range has-tip" data-tip="How far out you see when you watch a game.">
                  <span>Spectator zoom</span>
                  <input type="range" min={0.25} max={1.6} step={0.05} value={s.zoom} onChange={(e) => setSettings({ zoom: Number(e.target.value) })} />
                  <b>{Math.round(s.zoom * 100)}%</b>
                </label>
              </GroupCard>
              <section className="panel set-card">
                <CardHead title="Chat" s={s} keys={['chatShow', 'hideSlurs', 'hideSwearing', 'hideLinks']} />
                <label className="range region-row first has-tip" data-tip="Whose chat messages show in games.">
                  <span>Game chat</span>
                  <select value={s.chatShow ?? 'all'} onChange={(e) => setSettings({ chatShow: e.target.value as SettingsT['chatShow'] })}>
                    <option value="all">Everyone</option>
                    <option value="team">Team only</option>
                    <option value="off">Off</option>
                  </select>
                  <b />
                </label>
                <Toggle label="Hide slurs" tip="Hides hateful words in chat." value={s.hideSlurs !== false} set={(v) => setSettings({ hideSlurs: v })} />
                <Toggle label="Hide swearing" tip="Hides swear words in chat." value={s.hideSwearing !== false} set={(v) => setSettings({ hideSwearing: v })} />
                <Toggle label="Hide links" tip="Hides web links in chat." value={s.hideLinks === true} set={(v) => setSettings({ hideLinks: v })} />
              </section>
              {/* the Games page's global chat, its only place (shared/gamesChatLive.ts): no switch while it's off */}
              {GAMES_CHAT_LIVE && (
                <section className="panel set-card">
                  <CardHead title="Site" s={s} keys={['globalChat']} />
                  <Toggle first label="Global chat" tip="The chat for everyone on the site, on the Games page." value={s.globalChat !== false} set={(v) => setSettings({ globalChat: v })} />
                </section>
              )}
              {me && (
                <section className="panel set-card">
                  <CardHead title="Your account" s={s} keys={['showDegree', 'showDays', 'saveStats', 'forumOnProfile']} />
                  <Toggle first label="Show my degree" tip="Shows your level by your name." value={s.showDegree} set={(v) => setSettings({ showDegree: v })} />
                  <Toggle label="Show my milestones in Latest" tip="Lets others see your new levels and achievements in Latest." value={s.showActivity !== false} set={(v) => setSettings({ showActivity: v })} />
                  <Toggle label="Show my activity" tip="Your stats by day and when you played each game. Off: others see neither." value={s.showDays !== false} set={(v) => setSettings({ showDays: v })} />
                  <Toggle label="Save my stats" tip="Off: games don't count toward your stats, rating or win rate. You still earn XP and TagCoins." value={s.saveStats} set={(v) => setSettings({ saveStats: v })} />
                  { }
                  { }
                  <Toggle label="Show my forum activity on my profile" tip="Your forum posts, Thanks and Dev Blog comments. The forums still show them by your posts." value={s.forumOnProfile !== false} set={(v) => setSettings({ forumOnProfile: v })} />
                  
                  {<DesktopNotesToggle />}
                </section>
              )}
              </MoreSection>
            </>
          )}

          {on('sound') && (
            <>
            <GroupCard s={s} id="sound">
              <label className="range first has-tip" data-tip="How loud the game is.">
                <span>Game volume</span>
                <input
                  type="range" min={0} max={1} step={0.05} value={s.volume}
                  onChange={(e) => { setSettings({ volume: Number(e.target.value) }); setVolume(Number(e.target.value)); }}
                  onPointerUp={() => sfx.grab()}
                />
                <b>{Math.round(s.volume * 100)}%</b>
              </label>
              {/* the site's own sounds, apart from the game's (the top bar's speaker; game/sound.ts siteSound) */}
              <label className="range has-tip" data-tip="How loud the site is outside games: previews, chimes, the editor.">
                <span>Site volume</span>
                <input
                  type="range" min={0} max={1} step={0.05} value={s.siteVolume ?? s.volume} data-testid="set-site-volume"
                  onChange={(e) => setSettings({ siteVolume: Number(e.target.value) })}
                  onPointerUp={() => siteSound(() => sfx.grab())}
                />
                <b>{Math.round((s.siteVolume ?? s.volume) * 100)}%</b>
              </label>
              {/* where music plays: one choice over the two music switches (lib/musicWhere.ts) */}
              <label className="range region-row has-tip" data-tip="Only in a game: from the countdown to the end screen.">
                <span>Music</span>
                <select value={musicWhere(s)} data-testid="set-music-where" onChange={(e) => (setSettings(musicWherePatch(e.target.value as MusicWhere)), takeMusic())}>
                  {MUSIC_WHERE_ORDER.map((k) => <option key={k} value={k}>{MUSIC_WHERE_LABEL[k]}</option>)}
                </select>
                <b />
              </label>
              {/* the games' music and the site's, each its own volume (the game's music button's panel and the top bar's) */}
              <label className="range has-tip" data-tip="How loud the music is in games.">
                <span>Game music volume</span>
                <input type="range" min={0} max={1} step={0.05} value={s.musicVolume} disabled={!gameMusicPlays(s)} data-testid="set-music-volume" onChange={(e) => (setSettings({ musicVolume: Number(e.target.value) }), takeMusic())} />
                <b>{Math.round(s.musicVolume * 100)}%</b>
              </label>
              <label className="range has-tip" data-tip="How loud the music is on the site's pages and in lobbies.">
                <span>Site music volume</span>
                <input type="range" min={0} max={1} step={0.05} value={s.siteMusicVolume ?? s.musicVolume} disabled={!menuMusicPlays(s)} data-testid="set-site-music-volume" onChange={(e) => (setSettings({ siteMusicVolume: Number(e.target.value) }), takeMusic())} />
                <b>{Math.round((s.siteMusicVolume ?? s.musicVolume) * 100)}%</b>
              </label>
              <LazyMusicPicks tid="set-music" />
              <label className="range has-tip" data-tip="How loud other players' horns are.">
                <span>Horn volume</span>
                <input type="range" min={0} max={1} step={0.05} value={s.hornVolume ?? 1} disabled={s.hornsOn === false} onChange={(e) => setSettings({ hornVolume: Number(e.target.value) })} />
                <b>{Math.round((s.hornVolume ?? 1) * 100)}%</b>
              </label>
              <label className="range has-tip" data-tip={t('account.visualToggles.announcerHint')}>
                <span>{t('account.settings.announcerVolume')}</span>
                <input type="range" min={0} max={1} step={0.05} value={s.scoreVoiceVolume ?? 0.6} disabled={s.scoreVoiceOn === false} data-testid="set-announcer-volume" onChange={(e) => setSettings({ scoreVoiceVolume: Number(e.target.value) })} />
                <b>{Math.round((s.scoreVoiceVolume ?? 0.6) * 100)}%</b>
              </label>
              {SFX_MORE_LIVE && (
                <label className="range has-tip" data-tip="How loud rails, fans, conveyors, doors, crates and the rest of the map are.">
                  <span>Map sounds</span>
                  <input type="range" min={0} max={1} step={0.05} value={s.mapSoundVolume ?? 1} onChange={(e) => setSettings({ mapSoundVolume: Number(e.target.value) })} />
                  <b>{Math.round((s.mapSoundVolume ?? 1) * 100)}%</b>
                </label>
              )}
            </GroupCard>
            {/* the microphone, the output device, the mic test and the voice volume (ui/audioSettings.tsx) */}
            <AudioCard />
            </>
          )}

          {on('access') && <AccessSettings s={s} />}

          {on('voice') && <VoiceSettingsCard />}

          {on('replays') && <ReplaySettings Toggle={Toggle} />}

          {on('offline') && <OfflineSettings Toggle={Toggle} />}

          {on('notifications') && <NotifySettings Toggle={Toggle} />}

          {on('privacy') && me && <PrivacySettings />}

          {on('network') && (
            <section className="panel set-card">
              <CardHead title="Network" s={s} keys={['region', 'netcode', 'prediction', 'interpMs', 'hostHere', 'transport']} />
              <label className="range region-row has-tip" data-tip="The server you play on. Nearest picks the closest one.">
                <span>Server</span>
                {/* (several regions ticked in Joiner settings: shown as such, a pick here makes it one again) */}
                <select value={joinerSet(s).length > 1 ? 'several' : s.region} onChange={(e) => setSettings(joinerPatch(e.target.value === 'auto' ? [] : [e.target.value]))}>
                  <option value="auto">Nearest (automatic)</option>
                  {joinerSet(s).length > 1 && <option value="several" disabled>{joinerSet(s).map((r) => REGION_LABEL[r] ?? r).join(', ')}</option>}
                  <RegionOptions />
                </select>
                <b />
              </label>
              <p className="muted small" style={{ margin: 0 }} data-testid="backup-note">{BACKUP_NOTE}</p>
              {/* (what each choice feels like is its hover text, not a paragraph under it) */}
              <NetcodeRow s={s} tip={NETCODE_TIP} />
              {(ADAPTIVE || CONN_CHOICE) && <ConnectionRow s={s} plus={!!me?.plus || !!me?.unlockAll} tip={ADAPTIVE ? CONNECTION_TIP : CONNECTION_CHOICE_TIP} />}
              {!LIGHT_NET_ON && <label className="range has-tip" data-tip="With Netcode Off: how far behind other balls are drawn so they move smoothly.">
                <span>Smoothing</span>
                <input type="range" min={17} max={150} step={1} value={s.interpMs} onChange={(e) => setSettings({ interpMs: Number(e.target.value) })} />
                <b>{s.interpMs} ms</b>
              </label>}
              <div style={{ display: 'contents' }} title="Whether your group's games with bots run on your computer. Auto: on a fast computer, yes; Always; or Never."><HostPrefPick /></div>
            </section>
          )}
          {/* (Add ping, game/simLink.ts: one click down, this tab only) */}
          {on('network') && (
            <MoreSection id="network" label="More network">
              <SimPingRows />
            </MoreSection>
          )}
        </div>
      </div>
    </div>
  );
}

function AccessSettings({ s }: { s: SettingsT }) {
  const cv = cvOf(s);
  /* (the pair as games draw it now: the preset's, or your texture pack's own) */
  const pair = cvTeams(cv, false) ?? { red: COLORS.red, blue: COLORS.blue };
  return (
    <section className="panel set-card" data-testid="set-access">
      <CardHead title="Accessibility" s={s} keys={['textSize', 'colorVision', 'teamMarks', 'reduceMotion']} />
      {/* (lib/textSize.ts: the browser's own font size counts too) */}
      <label className="range region-row first has-tip" data-tip="Text on every page, in menus, chat, the scoreboard and the game's HUD, and names over balls. Your browser's font size counts too.">
        <span>Text size</span>
        <select value={s.textSize ?? 'normal'} data-testid="set-text-size" onChange={(e) => setSettings({ textSize: e.target.value as TextSize })}>
          {TEXT_SIZES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
        </select>
        <b />
      </label>
      <label className="range region-row has-tip" data-tip={CV_HINT[cv]}>
        <span>Color vision</span>
        <select value={cv} data-testid="set-color-vision" onChange={(e) => setSettings({ colorVision: e.target.value as ColorVision })}>
          {CV_ORDER.map((k) => <option key={k} value={k}>{CV_LABEL[k]}</option>)}
        </select>
        <span className="cv-pair" aria-hidden>
          <i style={{ background: pair.red }} />
          <i style={{ background: pair.blue }} />
        </span>
      </label>
      <Toggle label="Team marks" note={TEAM_MARKS_NOTE} tip="A broken ring round your teammates, your team's score underlined and its scoreboard rows marked. On the minimap, the other team are diamonds." value={teamMarksOn(s)} set={(v) => setSettings({ teamMarks: v })} />
      <Toggle
        label="Reduce motion"
        tip="No screen shake, flashes or moving backdrops, still banners and calmer celebrations, and no page animations."
        note={s.reduceMotion === undefined ? (systemReducedMotion() ? 'On, set by your device' : undefined) : undefined}
        value={motionReduced(s)}
        set={(v) => setSettings({ reduceMotion: v })}
      />
    </section>
  );
}

/* A card's title, with a button that puts just that card's settings back to their defaults (greyed out when they
   already are). */
function CardHead({ title, s, keys, after, tip }: { title: string; s: SettingsT; keys: (keyof SettingsT)[]; after?: () => void; tip?: string }) {
  const changed = keys.some((k) => JSON.stringify(s[k]) !== JSON.stringify(DEFAULTS[k]));
  return (
    <div className="set-head">
      <h2 className={tip ? 'has-tip' : undefined} data-tip={tip}>{title}</h2>
      <button
        className="btn ghost sm"
        disabled={!changed}
        title={changed ? `Put ${title.toLowerCase()} settings back to their defaults` : 'Already at the defaults'}
        onClick={() => {
          setSettings(Object.fromEntries(keys.map((k) => [k, structuredClone(DEFAULTS[k])])) as Partial<SettingsT>);
          after?.();
        }}
      >
        Reset to default
      </button>
    </div>
  );
}

/* One group of switches from lib/visualToggles.ts: its sliders and pickers first (children), then the switches. The
   heading has All off / All on (for the groups that have it) and Reset. A master switch that's on greys out the
   switches it overrides. */
function GroupCard({ s, id, children }: { s: SettingsT; id: SwitchGroup['id']; children?: ReactNode }) {
  const g = groupById(id);
  const allOn = groupAllOn(g, s);
  const changed = groupChanged(g, s);
  const staff = undefined;
  return (
    <section className="panel set-card">
      <div className="set-head">
        <h2>{g.title}</h2>
        <span className="set-acts">
          {g.bulk && <button className="gm-mini" onClick={() => setSettings(groupAll(g, !allOn))}>{allOn ? 'All off' : 'All on'}</button>}
          <button className="gm-mini" disabled={!changed} onClick={() => { setSettings(groupReset(g)); if (id === 'sound') setVolume(DEFAULTS.volume); }}>Reset</button>
        </span>
      </div>
      {children}
      {/* the switches two to a row on wide screens */}
      <div className={`set-switches${children ? '' : ' first'}`}>
        {shownItems(g, false).map((i) => {
          /* (a game's host can lock one off: switchLock, the reason on hover) */
          const lock = switchLock(i.key);
          return <Toggle key={i.key} label={i.label} tip={lock ?? i.hint} note={switchNote(i.key, s)} value={!lock && switchValue(s, i.key)} disabled={!!lock || switchDim(g, i, s)} set={(v) => setSettings({ [i.key]: v })} />;
        })}
      </div>
    </section>
  );
}

function Toggle({ label, hint, tip, note, value, set, first, disabled }: { label: string; hint?: string; tip?: string; note?: string; value: boolean; set: (v: boolean) => void; first?: boolean; disabled?: boolean }) {
  const t = tip ?? hint;
  return (
    <label className={`toggle${first ? ' first' : ''}${disabled ? ' dim' : ''}${t ? ' has-tip' : ''}`} data-tip={t}>
      <span>
        {label}
        {note && <small>{note}</small>}
      </span>
      <input type="checkbox" checked={value} disabled={disabled} onChange={(e) => set(e.target.checked)} />
      <i />
    </label>
  );
}

const VIEW_MODES = (Object.keys(MODE_LABEL) as MapMode[]).filter((m) => m !== 'hang');
function ViewByModeRows({ s }: { s: SettingsT }) {
  const opts = (Object.keys(VIEW_LABEL) as ViewSetting[]).map((v) => <option key={v} value={v}>{VIEW_LABEL[v]}</option>);
  return (
    <div className="view-modes" data-testid="view-by-mode">
      {VIEW_MODES.map((m) => (
        <label key={m} className="range region-row has-tip" data-tip="The view this mode starts in. Same as View follows the View setting.">
          <span>{MODE_LABEL[m]}</span>
          <select
            value={s.viewByMode?.[m] ?? ''}
            data-mode={m}
            onChange={(e) => {
              const next = { ...s.viewByMode };
              if (e.target.value) next[m] = e.target.value as ViewSetting;
              else delete next[m];
              setSettings({ viewByMode: next });
            }}
          >
            <option value="">Same as View</option>
            {opts}
          </select>
          <b />
        </label>
      ))}
      <label className="range region-row has-tip" data-tip="The view Boostball starts in.">
        <span>Boostball</span>
        <select value={s.viewBoost ?? BOOST_VIEW} data-mode="boostball" onChange={(e) => setSettings({ viewBoost: e.target.value as ViewSetting })}>
          {opts}
        </select>
        <b />
      </label>
    </div>
  );
}

/* the Server picker's regions: where its games run, a Dedicated server with its city (shared/status.ts
   DEDICATED_CITY) or a backup server */
function RegionOptions() {
  const { hosts, wake } = useHostsWake();
  const name = (k: string, v: string) => {
    if (!hosts.length) return v;
    const w = !hosts.some((h) => h.region === k) ? wake.find((x) => x.region === k && x.starting) : undefined;
    if (w) return `${regionRuns(v, 'dedicated', DEDICATED_CITY[k])} · ${startingWords(w)}`;
    return regionRuns(v, hosts.some((h) => h.region === k) ? 'dedicated' : 'cloud', DEDICATED_CITY[k]);
  };
  return <>{Object.entries(REGION_LABEL).map(([k, v]) => <option key={k} value={k}>{name(k, v)}</option>)}</>;
}

/* the classic packs' sort (Popular, Name, Author), remembered in this browser */
const TP_SORT_KEY = 'tagballs.tpSort';
function useTpSort(): [TpSort, (v: TpSort) => void] {
  const [v, setV] = useState<TpSort>(() => {
    try {
      const got = localStorage.getItem(TP_SORT_KEY);
      return TP_SORTS.includes(got as TpSort) ? (got as TpSort) : 'popular';
    } catch {
      return 'popular';
    }
  });
  const pick = (k: TpSort) => {
    setV(k);
    try {
      localStorage.setItem(TP_SORT_KEY, k);
    } catch {
      /* private window: holds for this visit */
    }
  };
  return [v, pick];
}

function MoreSection({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  const key = `tagballs.settingsMore.${id}`;
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem(key) === '1';
    } catch {
      return false;
    }
  });
  const flip = () =>
    setOpen((v) => {
      try {
        localStorage.setItem(key, v ? '0' : '1');
      } catch {
        /* private window: holds for this visit */
      }
      return !v;
    });
  return (
    <>
      <button type="button" className={`set-morebtn${open ? ' on' : ''}`} aria-expanded={open} data-testid={`set-more-${id}`} onClick={flip}>
        <span>{label}</span>
        <span className="set-morechev" aria-hidden>{open ? '▴' : '▾'}</span>
      </button>
      {open && <div className="set-morebody" data-testid={`set-more-${id}-body`}>{children}</div>}
    </>
  );
}

/* "Auto (High)": the level Auto draws at now (game/autoNotch.ts autoLevel), live while a game runs, else as kept here */
function AutoOption() {
  const live = useHudStore(autoNotch);
  return <option value="auto">{`Auto (${autoLevel(live || stepsLine(loadAuto3().on))})`}</option>;
}

/* Auto quality's steps on this device (game/autoNotch.ts): the game's live line while one runs, else the steps it
   kept for this device (tb:auto3), so Settings always says when Auto has lowered the picture */
function AutoLowered() {
  const live = useHudStore(autoNotch);
  const line = live || stepsLine(loadAuto3().on);
  if (!line) return null;
  return <p className="muted small" style={{ margin: '2px 0 8px' }} data-testid="set-auto-lowered">{autoPlain(line)}</p>;
}

/* the graphics chip the browser reports (game/gpuKind.ts), always; with the
   fix where the canvas is drawn in software, and the two-chip setting on a chip built into the processor */
function GpuLine() {
  const [g] = useState(() => gpuLine(gpuName(), gpuClass() !== 'nogl'));
  return (
    <p className="muted small" style={{ margin: '2px 0 8px' }} data-testid="set-graphics" data-kind={g.kind}>
      <span>Graphics: {g.name}</span>
      {g.hint && <><br /><span data-testid="set-graphics-hint">{g.hint}</span></>}
    </p>
  );
}

/* once, until dismissed: the page draws on a chip built into the processor while the screen runs over
   120 Hz and Frame rate Auto has had to lock lower in a game here; a laptop like that most often has a second, faster
   chip that the system or the browser picks at launch (a page cannot) */
const IGPU_KEY = 'tb:igpu-note';
function IgpuNote() {
  const [show, setShow] = useState(() => {
    try { if (localStorage.getItem(IGPU_KEY)) return false; } catch { return false; }
    return savedHz() > 120 && savedLockDown() && integratedGpu(gpuName());
  });
  if (!show) return null;
  const close = () => { try { localStorage.setItem(IGPU_KEY, '1'); } catch { /* private mode */ } setShow(false); };
  return (
    <p className="muted small" style={{ margin: '2px 0 8px', display: 'flex', gap: 8, alignItems: 'center' }} data-testid="set-igpu-note">
      <span>Drawing on integrated graphics. Set your browser to the high-performance chip in system graphics settings.</span>
      <button type="button" className="icon-btn" aria-label="Dismiss" onClick={close}>✕</button>
    </p>
  );
}
