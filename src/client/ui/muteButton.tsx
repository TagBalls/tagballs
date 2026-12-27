import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { LazyMusicPicks } from './musicLazy';
import { isMuted, isSiteMuted, onMuteChange, onSiteMuteChange, setMuted, setSiteMuted } from '../game/muteState';
import { getSettings, setSettings, useSettings, type Settings } from '../lib/settings';
import { clickMute, noteLevel, nudge, panelShift, slide, volIcon, volPct, type VolChange, type VolChannel } from '../lib/navVolume';
import { IconMusic, IconMusicOff, IconSound, IconSoundLow, IconSoundOff } from './icons';
import { Link } from './bits';
import './muteButton.css';
import { gameMusicPlays, menuMusicPlays } from '../lib/musicWhere';
import { musicAway, onMusicAway, takeMusic } from '../game/music';

const useMuted = () => useSyncExternalStore(onMuteChange, isMuted);
const useSiteMuted = () => useSyncExternalStore(onSiteMuteChange, isSiteMuted);
/* the music this tab would play that another tab plays ('site' | 'game' | null) */
const useMusicAway = () => useSyncExternalStore(onMusicAway, musicAway, () => null);

/* each channel's stores (music: "muted" is its switch off) */
type Channel = { name: string; music: boolean; muted: () => boolean; setMuted: (m: boolean) => void; volume: () => number; patch: (v: number) => Partial<Settings> };
const CH: Record<VolChannel, Channel> = {
  game: { name: 'Game sound', music: false, muted: isMuted, setMuted, volume: () => getSettings().volume, patch: (v) => ({ volume: v }) },
  site: { name: 'Site sound', music: false, muted: isSiteMuted, setMuted: setSiteMuted, volume: () => getSettings().siteVolume ?? getSettings().volume, patch: (v) => ({ siteVolume: v }) },
  gameMusic: { name: 'Game music', music: true, muted: () => !gameMusicPlays(getSettings()), setMuted: (m) => setSettings({ musicOn: !m }), volume: () => getSettings().musicVolume, patch: (v) => ({ musicVolume: v }) },
  siteMusic: { name: 'Site music', music: true, muted: () => !menuMusicPlays(getSettings()), setMuted: (m) => setSettings({ menuMusicOn: !m }), volume: () => getSettings().siteMusicVolume ?? getSettings().musicVolume, patch: (v) => ({ siteMusicVolume: v }) },
};

/* what a panel in the game's top row keeps off (GameSound): the score at the top (Settings scoreAtTop), the Menu button
   and the toasts in the top middle; looked at once as the panel opens, never per frame (lib/navVolume.ts panelShift) */
const KEEP_OFF = '.play:not(.score-low) .hud-top > *, .pw-peek, .play .toasts > *';
/* the panel stays this long after the pointer leaves the icon and the panel */
const CLOSE_MS = 150;
/* the one panel up: opening another closes it at once, so two never show together */
let shown: (() => void) | null = null;
/* a tick at the new level while dragging, at most this often */
const TICK_MS = 120;
let tickAt = 0;
/* hear the level just set: sound.ts's countdown tick (sound.ts applies the volume from the settings as it loads, and
   asks a suspended audio context to resume with every sound) */
function tickNow(ch: VolChannel) {
  const now = performance.now();
  if (now - tickAt < TICK_MS) return;
  tickAt = now;
  void import('../game/sound').then(({ audioOut, sfx, siteSound }) => {
    audioOut();
    if (ch === 'site') siteSound(() => sfx.tick());
    else sfx.tick();
  });
}
function apply(ch: VolChannel, c: VolChange, hear = false) {
  const k = CH[ch];
  if (c.volume !== undefined) {
    noteLevel(c.volume, ch);
    setSettings(k.patch(c.volume));
  }
  if (c.muted !== undefined) k.setMuted(c.muted);
  /* (music on or moved here: this tab plays it, lib/musicTab.ts) */
  if (k.music && !k.muted() && k.volume() > 0) takeMusic();
  /* (the music is heard as it is: no tick over it) */
  if (hear && !k.music && !k.muted() && k.volume() > 0) tickNow(ch);
}

/* tid: the test ids' prefix (the top bar's 'nav'; the game's row, GameSound, 'pw'); ch: whose sound */
export function NavMute({ tid = 'nav', ch = 'site' }: { tid?: string; ch?: 'game' | 'site' }) {
  return <VolButton tid={tid} ch={ch} />;
}

/* a music button: the top bar's is the site's music (pages and lobbies), the game's row's the game's
   (lib/musicWhere.ts); a click switches it off and on, hovering drops its volume panel, as the speakers */
export function NavMusic({ ch = 'site', tid = 'nav' }: { ch?: 'game' | 'site'; tid?: string }) {
  return <VolButton tid={tid} ch={ch === 'game' ? 'gameMusic' : 'siteMusic'} />;
}

export function GameSound() {
  return (
    <span
      className="hud-snd"
      data-testid="pw-snd"
      onMouseDown={(e) => (e.target as HTMLElement).closest('button') && e.preventDefault()}
      onPointerUp={(e) => {
        const a = document.activeElement;
        if (a instanceof HTMLElement && e.currentTarget.contains(a)) a.blur();
      }}
    >
      <NavMute tid="pw" ch="game" />
      <NavMusic tid="pw" ch="game" />
    </span>
  );
}

/* the test ids: a speaker's `${tid}-mute` and `${tid}-vol-*`, a music button's `${tid}-music` and `${tid}-mvol-*` */
function VolButton({ tid, ch }: { tid: string; ch: VolChannel }) {
  const k = CH[ch];
  const gameMuted = useMuted(), siteMuted = useSiteMuted();
  const s = useSettings();
  const muted = ch === 'game' ? gameMuted : ch === 'site' ? siteMuted : ch === 'gameMusic' ? !gameMusicPlays(s) : !menuMusicPlays(s);
  /* (this music plays in another tab: a click takes it here) */
  const awayCh = useMusicAway();
  const away = !muted && ((ch === 'gameMusic' && awayCh === 'game') || (ch === 'siteMusic' && awayCh === 'site'));
  const press = () => (away ? takeMusic() : apply(ch, clickMute(k.volume(), k.muted(), ch)));
  const volume = ch === 'game' ? s.volume : ch === 'site' ? s.siteVolume ?? s.volume : ch === 'gameMusic' ? s.musicVolume : s.siteMusicVolume ?? s.musicVolume;
  const ids = k.music ? { btn: `${tid}-music`, p: `${tid}-mvol` } : { btn: `${tid}-mute`, p: `${tid}-vol` };
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLSpanElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const closeAt = useRef(0);
  /* (a tap: the panel opens and its own button mutes; a mouse: hover opens it and the icon mutes) */
  const touch = useRef(false);
  /* (open as the tap began: a tap's focus opens it first, so the tap itself decides from this) */
  const wasOpen = useRef(false);
  /* (Esc puts focus back on the speaker without opening the panel again) */
  const quietFocus = useRef(false);
  /* (a mouse over the speaker or its panel: losing focus there, such as the game's corner giving the keys back after a
     drag on the slider, keeps the panel up until the pointer leaves) */
  const over = useRef(false);
  const icon = volIcon(volume, muted);
  const Icon = k.music ? (icon === 'off' ? IconMusicOff : IconMusic) : icon === 'off' ? IconSoundOff : icon === 'low' ? IconSoundLow : IconSound;
  const iconSize = k.music ? 16 : 17;
  const off = icon === 'off';
  const shut = useRef(() => {
    clearTimeout(closeAt.current);
    setOpen(false);
  });
  const stay = () => {
    clearTimeout(closeAt.current);
    if (shown && shown !== shut.current) shown();
    shown = shut.current;
    setOpen(true);
  };
  const leave = () => {
    clearTimeout(closeAt.current);
    closeAt.current = window.setTimeout(() => setOpen(false), CLOSE_MS);
  };
  useEffect(() => () => {
    clearTimeout(closeAt.current);
    if (shown === shut.current) shown = null;
  }, []);
  /* (a tap opens it without stay(): it still takes the one place) */
  useEffect(() => {
    if (!open) {
      if (shown === shut.current) shown = null;
      return;
    }
    if (shown && shown !== shut.current) shown();
    shown = shut.current;
  }, [open]);
  /* in the game's top row: moved right, as it opens, off the score, the Menu button and the toasts */
  useLayoutEffect(() => {
    const el = panel.current;
    if (!open || !el?.closest('.hud-snd')) return;
    el.style.marginLeft = '';
    const dx = panelShift(el.getBoundingClientRect(), [...document.querySelectorAll(KEEP_OFF)].map((e) => e.getBoundingClientRect()), document.documentElement.clientWidth);
    if (dx) el.style.marginLeft = `${dx}px`;
  }, [open]);
  useEffect(() => {
    const b = btn.current;
    if (!b || !open) return;
    const wheel = (e: WheelEvent) => {
      if (!e.deltaY) return;
      const vol = k.volume(), muted = k.muted();
      const c = nudge(vol, muted, e.deltaY < 0 ? 1 : -1);
      if ((c.volume === undefined || c.volume === vol) && (c.muted === undefined || c.muted === muted)) return;
      e.preventDefault();
      apply(ch, c, true);
    };
    b.addEventListener('wheel', wheel, { passive: false });
    return () => b.removeEventListener('wheel', wheel);
  }, [open, ch, k]);
  /* open: a tap or click outside closes it (touch has no leaving) */
  useEffect(() => {
    if (!open) return;
    const out = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', out);
    return () => document.removeEventListener('pointerdown', out);
  }, [open]);
  return (
    <span
      className="nvol"
      ref={wrap}
      onPointerEnter={(e) => e.pointerType !== 'touch' && ((over.current = true), stay())}
      onPointerLeave={(e) => e.pointerType !== 'touch' && ((over.current = false), leave())}
      onFocus={() => (quietFocus.current ? (quietFocus.current = false) : stay())}
      onBlur={(e) => !over.current && !wrap.current?.contains(e.relatedTarget as Node) && setOpen(false)}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          e.stopPropagation();
          clearTimeout(closeAt.current);
          setOpen(false);
          if (document.activeElement !== btn.current) {
            quietFocus.current = true;
            btn.current?.focus({ preventScroll: true });
          }
        }
      }}
    >
      <button
        type="button" ref={btn} className={`nav-mute${off ? ' off' : ''}${away ? ' away' : ''}`} aria-label={k.name} aria-pressed={!off} aria-expanded={open} data-testid={ids.btn}
        onPointerDown={(e) => {
          touch.current = e.pointerType === 'touch';
          wasOpen.current = open;
        }}
        onClick={() => (touch.current ? setOpen(!wasOpen.current) : press())}
      >
        <Icon size={iconSize} />
      </button>
      {open && (
        <div ref={panel} className={`nav-menu nvol-panel${k.music ? ' nvol-music' : ''}`} role="group" aria-label={k.name} data-testid={`${ids.p}-panel`} onPointerDown={() => clearTimeout(closeAt.current)}>
          {/* (its name on hover: the game's and the site's buttons look alike) */}
          <b className="nvol-name" data-testid={`${ids.p}-name`}>{k.name}</b>
          {away && <span className="nvol-away" data-testid={`${ids.p}-away`}>Playing in another tab</span>}
          {k.music && <LazyMusicPicks tid={`${ids.p}-picks`} part="now" />}
          <div className="nvol-row">
            {touch.current && (
              <button type="button" className={`nvol-mute${off ? ' off' : ''}`} aria-label={k.name} aria-pressed={!off} data-testid={`${ids.p}-mute`} onClick={press}>
                <Icon size={iconSize} />
              </button>
            )}
            <input
              type="range" min={0} max={1} step={0.05} value={volume} aria-label="Volume" data-testid={`${ids.p}-slider`}
              onChange={(e) => apply(ch, slide(Number(e.target.value), k.muted()), true)}
            />
            <b className="nvol-pct" data-testid={`${ids.p}-pct`}>{muted ? (k.music ? 'Off' : 'Muted') : `${volPct(volume)}%`}</b>
          </div>
          {k.music && <LazyMusicPicks tid={`${ids.p}-picks`} part="picks" />}
          <Link to="/settings#sound" className="nvol-link" data-testid={`${ids.p}-settings`}>Sound settings</Link>
        </div>
      )}
    </span>
  );
}
