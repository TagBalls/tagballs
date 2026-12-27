import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent } from 'react';
import { EMOTE_ART, EMOTE_PAGE, EMOTE_SLOTS } from '../../shared/emotes';
import { DEFAULT_EMOTES } from '../../shared/unlocks';
import { useMe } from '../lib/me';
import { keyLabel, useSettings } from '../lib/settings';
import { emotePageArmed, emoteLegends, onEmotePage } from '../lib/emotePage';
import { EmoteArt } from '../ui/emotes';
import { t } from '../../i18n/t/game';
import { T } from '../ui/T';
import { typingNow } from '../lib/gameKeys';


/* what a click on the legend key's legend does: the same calls as the keys (pages/Play.tsx) */
interface LegendActs {
  emote: (slot: number) => void;
  fun?: () => void;
  throwFun?: () => void;
  horn?: () => void;
  spray?: () => void;
}

/* a press with the mouse takes no focus, so the game's keys stay the game's; a button focused otherwise (the keyboard, a
   screen reader) takes Enter and Space for itself: pressed, not chat or the powerup (the game's keys listen on window) */
const noFocus = (e: MouseEvent) => e.preventDefault();
const ownKeys = (e: KeyboardEvent) => {
  if (e.key === 'Enter' || e.key === ' ') e.stopPropagation();
};

export function EmoteLegend({ show, act }: { show: () => boolean; act?: LegendActs }) {
  const me = useMe();
  const s = useSettings();
  const [, bump] = useState(0);
  useEffect(() => onEmotePage(() => bump((n) => n + 1)), []);
  const ref = useRef<HTMLDivElement>(null);
  /* (above the score bar's top when it's at the bottom; measured as it shows, it only shows on a key) */
  useLayoutEffect(() => {
    const el = ref.current, box = el?.offsetParent;
    if (!el || !box) return;
    const hud = box.querySelector('.hud-top')?.getBoundingClientRect(), b = box.getBoundingClientRect();
    const low = hud && hud.height > 0 && hud.top > b.top + b.height / 2 ? b.bottom - hud.top + 10 : 0;
    el.style.bottom = low > 96 ? `${Math.round(low)}px` : '';
  });
  const now = performance.now();
  const { page, tab } = emoteLegends(now);
  const mode = tab !== 'off' ? 'tab' : page !== 'off' ? 'page' : null;
  if (!mode || !show() || typingNow() || document.querySelector('.qc-menu')) return null;
  const fading = (mode === 'tab' ? tab : page) === 'fading';
  const list = me?.cosmetics?.emotes ?? DEFAULT_EMOTES;
  const ring = (from: number) => Array.from({ length: Math.max(0, Math.min(EMOTE_PAGE, EMOTE_SLOTS - from)) }, (_, n) => from + n).filter((i) => list[i]);
  const inner = mode === 'tab' ? ring(0) : [];
  const outer = EMOTE_SLOTS > EMOTE_PAGE ? ring(EMOTE_PAGE) : [];
  if (!inner.length && !outer.length) return null;
  const keyOf = (n: number) => s.keys[`emote${n + 1}` as 'emote1']?.[0];
  const mod = s.keys.emoteHold?.[0] ?? s.keys.emotePage?.[0];
  const mods = [s.keys.emotePage?.[0], s.keys.emoteHold?.[0]].filter((k): k is string => !!k);
  const armed = emotePageArmed(now);
  const open = s.keys.emoteKeys?.[0];
  const cap = (code: string) => <b className="emote-legend-cap">{keyLabel(code)}</b>;
  /* clickable: the legend key's legend, while it's up (not fading, not the outer ring's own strip) */
  const click = !!act && mode === 'tab' && !fading;
  const tip = (name: string, key?: string) => (key ? t('game.emoteLegend.withKey', { name, key }) : name);
  /* (the legend key's legend: each item in its grid cell, row and column; the outer ring's own strip is a plain row) */
  const item = (i: number, from: number, at?: CSSProperties) => {
    const k = keyOf(i - from);
    if (!click)
      return (
        <span key={i} className="emote-strip-item" data-slot={i} style={at}>
          <EmoteArt id={list[i]} size={26} />
          {k && <b className="emote-keycap">{keyLabel(k)}</b>}
        </span>
      );
    const name = EMOTE_ART[list[i]]?.name ?? list[i];
    /* (the outer ring's key with the key that reaches it: "Alt 1") */
    const keys = k ? `${from && mod ? `${keyLabel(mod)} ` : ''}${keyLabel(k)}` : undefined;
    return (
      <button key={i} type="button" tabIndex={-1} className="emote-strip-item emote-legend-btn" data-slot={i} data-emote={list[i]} aria-label={name}
        data-tip={tip(name, keys)} style={at} onMouseDown={noFocus} onKeyDown={ownKeys} onClick={() => act!.emote(i)}>
        <EmoteArt id={list[i]} size={26} />
        {k && <b className="emote-keycap">{keyLabel(k)}</b>}
      </button>
    );
  };
  const funRow = click
    ? ([
        ['fun', t('game.emoteLegend.fun'), act!.fun, s.keys.funWheel?.[0]],
        /* (both of its keys, the player's own: Right click and ; by default, throw-key) */
        ['throw', t('game.emoteLegend.throw'), act!.throwFun, s.keys.funThrow?.[0], s.keys.funThrow?.[1]],
        ['horn', t('game.emoteLegend.horn'), act!.horn, s.keys.horn?.[0]],
        ['spray', t('game.emoteLegend.spray'), act!.spray, s.keys.spray?.[0]],
      ] as const).filter(([, , go]) => !!go)
    : [];
  const fun = ([id, label, go, key, key2]: (typeof funRow)[number] & { 4?: string }, at: CSSProperties) => (
    <button key={id} type="button" tabIndex={-1} className="emote-legend-btn emote-legend-fun" data-fun={id} data-tip={tip(label, key ? (key2 ? t('game.emoteLegend.outerKeys', { a: keyLabel(key), b: keyLabel(key2) }) : keyLabel(key)) : undefined)} style={at} onMouseDown={noFocus} onKeyDown={ownKeys} onClick={go}>
      {label}
    </button>
  );
  if (mode === 'page')
    return (
      <div ref={ref} className={`emote-strip${fading ? ' out' : ''}`} role="status" aria-label={t('game.emoteLegend.outer')} data-testid="emote-strip" data-state={fading ? 'fading' : 'on'}>
        {outer.map((i) => item(i, EMOTE_PAGE))}
      </div>
    );
  /* the grid: [the outer row's key] then one column per key (as many as the furthest emote on either row needs), then the
     separator and Fun, Horn and Spray, each placed in its own cell */
  const lead = outer.length > 0 && !!mod ? 1 : 0;
  const cols = Math.max(0, ...inner.map((i) => i + 1), ...outer.map((i) => i - EMOTE_PAGE + 1));
  const at = (row: number, col: number): CSSProperties => ({ gridRow: row, gridColumn: col });
  const outerRow = inner.length > 0 ? 2 : 1;
  const grid: CSSProperties = { gridTemplateColumns: `${lead ? 'auto ' : ''}repeat(${cols}, minmax(40px, max-content))${funRow.length ? ` auto${' auto'.repeat(funRow.length)}` : ''}` };
  return (
    <div ref={ref} className={`emote-strip emote-legend${fading ? ' out' : ''}${click ? ' click' : ''}`} style={grid} role={click ? 'group' : 'status'} aria-label={t('game.emoteLegend.all')} data-testid="emote-legend" data-state={fading ? 'fading' : 'on'}>
      {inner.length > 0 && (
        <div className={`emote-legend-row${armed ? ' dim' : ''}`} data-ring="inner">
          {inner.map((i) => item(i, 0, at(1, lead + i + 1)))}
          {funRow.length > 0 && <span className="emote-legend-sep" aria-hidden="true" style={at(1, lead + cols + 1)} />}
          {funRow.map((f, j) => fun(f, at(1, lead + cols + 2 + j)))}
        </div>
      )}
      {outer.length > 0 && (
        <div className={`emote-legend-row${armed ? ' on' : ''}`} data-ring="outer">
          {mods.length > 0 && (
            <span className={`emote-legend-mods${mods.length > 1 ? ' two' : ''}`} data-testid="emote-legend-mod" title={t('game.emoteLegend.outerKey', { key: mods.length > 1 ? t('game.emoteLegend.outerKeys', { a: keyLabel(mods[0]), b: keyLabel(mods[1]) }) : keyLabel(mods[0]) })} style={at(outerRow, 1)}>
              {mods.map((k) => <b key={k} className="emote-legend-mod" data-key={k}>{keyLabel(k)}</b>)}
            </span>
          )}
          {outer.map((i) => item(i, EMOTE_PAGE, at(outerRow, lead + i - EMOTE_PAGE + 1)))}
        </div>
      )}
      <div className="emote-legend-hint" data-testid="emote-legend-hint">
        <T m={open ? t.rich('game.emoteLegend.close', { key: cap(open), esc: cap('Escape') }, {}) : t.rich('game.emoteLegend.closeEsc', { esc: cap('Escape') }, {})} />
      </div>
    </div>
  );
}
