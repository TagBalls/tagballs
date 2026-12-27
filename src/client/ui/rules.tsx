/* Private games: the host's advanced settings (shared/rules.ts) in the lobby, and the "Custom rules" badge that tells
 everyone a game plays differently. Non-hosts see the values, not the controls. */
import { abilityCfg, abilityTag } from '../../shared/abilitySets';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { RULE_DEFS, RULE_GROUPS, cleanRules, physicsName, ruleText, ruleValue, type RuleDef, type RuleGroup, type Rules } from '../../shared/rules';
import type { RoomInfo } from '../../shared/protocol';
import type { MapDef } from '../../shared/map';
import { ballRulesTags, modeCollide } from '../../shared/ballRules';
import { holdCollideFix } from './holdCollide';
import { t } from '../../i18n/t/game';
import { puMysteryTags } from '../../shared/puMystery';
import './rules.css';

export function PhysicsTag({ room }: { room: RoomInfo | null | undefined }) {
  if (!room?.private || physicsName(room.settings.rules) === 'Classic') return null;
  return <span className="physics-tag" title="Our own tuning of movement and boosts, not ClassicGame's">TagBalls physics</span>;
}

/* Mini games (shared/ballRules.ts): "No collisions", "No tagging", and "Mystery powerups" (shared/puMystery.ts), from
   the host's rules or the map's own defaults */
export function BallRulesTags({ room, def }: { room: RoomInfo | null | undefined; def: MapDef | null | undefined }) {
  if (!room?.private) return null;
  return (
    <>
      {ballRulesTags(room.settings.rules, def).map((t) => (
        <span key={t} className="physics-tag" title={t === 'No tagging' ? 'Touching an enemy pops nobody' : t === 'Free for all' ? 'Anyone can tag anyone, teammates too' : 'Balls pass through each other'}>{t}</span>
      ))}
      {puMysteryTags(true, room.settings.rules, def).map((t) => (
        <span key={t} className="physics-tag" title="Every orb is a ? until someone grabs it">{t}</span>
      ))}
      {/* abilities (shared/abilities.ts): the host's pick, else the map's */}
      {(() => {
        const t = abilityTag(abilityCfg(room.settings.rules, def, true));
        return t ? <span className="physics-tag" title="Every ball has these">{t}</span> : null;
      })()}
    </>
  );
}

/* Advanced settings: a row (or, in the one lobby, a tab-strip button) that opens a dialog. The dialog keeps its title,
   search and close button on top and Done along the bottom; only the sections between them scroll. Sections list on the
   left (desktop) with how many are changed; each section and each changed row resets to the default. */
/* note: the line in the dialog's footer instead of the usual one (the editor's Game settings) */
/* def: the game's map, for a mode's own collision default ("Map default (Off in this mode)", ballRules.ts modeCollide) */
export function AdvancedRules({ rules, isHost, onChange, note, variant = 'row', def }: { rules: Rules | undefined; isHost: boolean; onChange: (rules: Rules) => void; note?: string; variant?: 'row' | 'tab'; def?: Pick<MapDef, 'mode' | 'mini' | 'collisions'> | null }) {
  const [open, setOpen] = useState(false);
  const changed = changedCount(rules);
  return (
    <div className={variant === 'tab' ? 'adv adv-tabbed' : 'adv'}>
      {variant === 'tab' ? (
        <button type="button" className="adv-tab" aria-haspopup="dialog" data-testid="lobby-advanced" onClick={() => setOpen(true)}>
          Advanced
          {changed > 0 && <span className="adv-count">{changed}</span>}
          <span className="adv-caret" aria-hidden>›</span>
        </button>
      ) : (
        <button type="button" className="adv-toggle" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
          Advanced
          {changed > 0 ? <span className="adv-count">{changed} changed</span> : <span className="adv-hint">Movement, boosts, powerups, respawns</span>}
          <span className="adv-caret" aria-hidden>›</span>
        </button>
      )}
      {open && <AdvancedSheet rules={rules} isHost={isHost} onChange={onChange} note={note} def={def} onClose={() => setOpen(false)} />}
    </div>
  );
}

/* rules that differ from their defaults (hidden ones and the mode's own don't count here) */
const SHOWN = () => RULE_DEFS.filter((d) => d.group !== 'Mode' && !d.hidden);
function changedCount(rules: Rules | undefined) {
  return SHOWN().filter((d) => rules?.[d.key] !== undefined && rules[d.key] !== d.def).length;
}

/* A part of the settings dialog before the rules (the one lobby's More settings, ui/lobby/setupForm.tsx): its name in
   the list, what search matches it by, and its rows. key names its testids (lobby-tab-<key>, lobby-sec-<key>). */
export interface SheetPart { key: string; label: string; words: string; body: ReactNode }

/* extra: the one lobby's own parts first (Rules, Maps, Game, Setups), then Advanced's groups, one list and one search;
   title: the dialog's name (Advanced alone, or the lobby's Settings); first: the part to open at; noRules: the parts
   alone (a sandbox has no advanced rules) */
export function AdvancedSheet({ rules, isHost, onChange, note, onClose, def, extra, title = 'Advanced', first, noRules, className }: { rules: Rules | undefined; isHost: boolean; onChange: (rules: Rules) => void; note?: string; onClose: () => void; def?: Pick<MapDef, 'mode' | 'mini' | 'collisions'> | null; extra?: SheetPart[]; title?: string; first?: string; noRules?: boolean; className?: string }) {
  const r = rules ?? {};
  /* (Ball collisions' Map default when the map has none of its own and the mode passes through) */
  const zero: Partial<Record<string, string>> = !def?.collisions && modeCollide(r, def) === 'off' ? { collide: t('game.rules.collideModeOff') } : {};
  /* (Hold to turn needs enemies passing through: holdCollide.ts; said in the footer) */
  const [holdOff, setHoldOff] = useState(false);
  const send = (next: Rules) => {
    const fixed = holdCollideFix(next, def?.mode);
    setHoldOff(!!fixed);
    onChange(cleanRules(fixed ?? next));
  };
  const [q, setQ] = useState('');
  const [at, setAt] = useState<string | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const needle = q.trim().toLowerCase();
  const groups = RULE_GROUPS.filter((g) => g !== 'Mode' && !noRules).map((g) => {
    const defs = SHOWN().filter((d) => d.group === g);
    const hits = needle ? defs.filter((d) => `${d.label} ${d.tip ?? ''} ${g}`.toLowerCase().includes(needle)) : defs;
    return { g, defs, hits, changed: defs.filter((d) => r[d.key] !== undefined && r[d.key] !== d.def).length };
  });
  const total = groups.reduce((n, x) => n + x.changed, 0);
  const parts = (extra ?? []).map((x) => ({ ...x, hit: !needle || `${x.label} ${x.words}`.toLowerCase().includes(needle) }));
  useEffect(() => {
    /* (a mouse or pen: type to search at once; a phone would pop its keyboard) */
    if (matchMedia('(pointer: fine)').matches) search.current?.focus();
    if (first) requestAnimationFrame(() => jump(first, 'auto'));
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);
  /* the section in view lights up in the list */
  const onScroll = () => {
    const el = body.current;
    if (!el) return;
    const top = el.getBoundingClientRect().top + 8;
    let cur: string | null = null;
    for (const sec of el.querySelectorAll<HTMLElement>('[data-advgroup]')) if (sec.getBoundingClientRect().top <= top + 40) cur = sec.dataset.advgroup ?? null;
    setAt(cur ?? parts[0]?.key ?? groups[0]?.g ?? null);
  };
  const jump = (g: string, behavior: ScrollBehavior = 'smooth') => {
    const el = body.current?.querySelector<HTMLElement>(`[data-advgroup="${g}"]`);
    if (el && body.current) body.current.scrollTo({ top: el.offsetTop - body.current.offsetTop - 4, behavior });
    setAt(g);
  };
  const resetAll = () => {
    const next = { ...r };
    for (const d of SHOWN()) delete next[d.key];
    send(next);
  };
  const shownGroups = groups.filter((x) => x.hits.length);
  const shownParts = parts.filter((x) => x.hit);
  const firstOn = at ?? parts[0]?.key ?? groups[0]?.g;
  const line = holdOff ? t('game.rules.holdNeedsOff') : note ?? (total > 0 ? "Games with changed rules don't count for stats or rating." : isHost ? 'Changes apply right away, before the game starts.' : 'Set by the host.');
  return createPortal(
    <div className="adv-back" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        className={className ? `adv-sheet ${className}` : 'adv-sheet'}
        role="dialog"
        aria-modal="true"
        aria-label={extra ? title : 'Advanced settings'}
        data-testid="adv-sheet"
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') onClose();
        }}
        onKeyUp={(e) => e.stopPropagation()}
      >
        <header className="adv-sheet-head">
          <h2>{title}</h2>
          {total > 0 && <span className="adv-count">{total} changed</span>}
          <input ref={search} className="adv-search" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search settings" aria-label="Search settings" data-testid="adv-search" />
          <button type="button" className="icon-btn adv-x" aria-label="Close" title="Close" data-testid="adv-x" onClick={onClose}>✕</button>
        </header>
        <div className="adv-main">
          <nav className="adv-nav" aria-label="Sections">
            {parts.map((x) => (
              <button key={x.key} type="button" className={`${firstOn === x.key ? 'on' : ''}${x.hit ? '' : ' none'}`} disabled={!x.hit} data-testid={`lobby-tab-${x.key}`} onClick={() => jump(x.key)}>
                <span>{x.label}</span>
              </button>
            ))}
            {/* (the lobby's dialog: Advanced's groups under their own heading, which opens the first) */}
            {extra && groups.length > 0 && (
              <button type="button" className="adv-nav-head" data-testid="lobby-advanced" disabled={!shownGroups.length} onClick={() => shownGroups[0] && jump(shownGroups[0].g)}>
                Advanced
                {total > 0 && <span className="adv-dot" title={`${total} changed`}>{total}</span>}
              </button>
            )}
            {groups.map((x) => (
              <button key={x.g} type="button" className={`${firstOn === x.g ? 'on' : ''}${x.hits.length ? '' : ' none'}${extra ? ' adv-nav-sub' : ''}`} disabled={!x.hits.length} onClick={() => jump(x.g)}>
                <span>{x.g}</span>
                {x.changed > 0 && <span className="adv-dot" title={`${x.changed} changed`}>{x.changed}</span>}
              </button>
            ))}
          </nav>
          <div className="adv-body" ref={body} onScroll={onScroll}>
            {shownParts.map((x) => (
              <section key={x.key} className="adv-group adv-part" data-advgroup={x.key} data-testid={`lobby-sec-${x.key}`} aria-label={x.label}>
                <div className="adv-group-head"><b>{x.label}</b></div>
                <div className="adv-part-body">{x.body}</div>
              </section>
            ))}
            {shownGroups.map((x) => (
              <Group key={x.g} group={x.g} defs={x.hits} all={x.defs} changed={x.changed} rules={r} isHost={isHost} onSend={send} zero={zero} />
            ))}
            {!shownGroups.length && !shownParts.length && <p className="adv-empty">No settings match “{q.trim()}”.</p>}
          </div>
        </div>
        <footer className="adv-foot">
          <span className="adv-note" data-testid="adv-note">{line}</span>
          {isHost && total > 0 && <button type="button" className="btn sm ghost" onClick={resetAll}>Reset all</button>}
          <button type="button" className="btn sm primary adv-done" data-testid="adv-done" onClick={onClose}>Done</button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}

function Group({ group, defs, all, changed, rules, isHost, onSend, zero }: { group: RuleGroup; defs: RuleDef[]; all: RuleDef[]; changed: number; rules: Rules; isHost: boolean; onSend: (r: Rules) => void; zero: Partial<Record<string, string>> }) {
  const reset = () => {
    const next = { ...rules };
    for (const d of all) delete next[d.key];
    onSend(next);
  };
  return (
    <section className="adv-group" data-advgroup={group} aria-label={group}>
      <div className="adv-group-head">
        <b>{group}</b>
        {changed > 0 && <span className="adv-group-n">{changed} changed</span>}
        {isHost && changed > 0 && (
          <button type="button" className="link adv-reset" onClick={reset}>Reset section</button>
        )}
      </div>
      {defs.map((d) => (
        <Row
          key={d.key}
          d={d}
          value={ruleValue(rules, d.key)}
          zero={zero[d.key]}
          isHost={isHost}
          onSet={(v) => onSend({ ...rules, [d.key]: v })}
          onReset={() => {
            const next = { ...rules };
            delete next[d.key];
            onSend(next);
          }}
        />
      ))}
    </section>
  );
}

/* zero: the name of the value 0 in place of the rule's own (a mode's collision default) */
function Row({ d, value, isHost, onSet, onReset, zero }: { d: RuleDef; value: number; isHost: boolean; onSet: (v: number) => void; onReset: () => void; zero?: string }) {
  /* a slider shows where it is while dragging and sends once it's let go */
  const [draft, setDraft] = useState<number | null>(null);
  useEffect(() => setDraft(null), [value]);
  const shown = draft ?? value;
  const changed = value !== d.def;
  const commit = () => {
    if (draft !== null && draft !== value) onSet(draft);
    else setDraft(null);
  };
  const id = `adv-${d.key}`;
  return (
    <div className={`adv-row${changed ? ' changed' : ''}`} data-rule-row={d.key}>
      <label htmlFor={id}>
        <span className="adv-name">
          {d.label}
          {changed && <span className="adv-was">Default {ruleText(d, d.def)}</span>}
        </span>
        {d.tip && <small className="adv-tip">{d.tip}</small>}
      </label>
      <span className="adv-ctl">
        {!isHost ? (
          <span className="adv-val">{value === 0 && zero ? zero : ruleText(d, value)}</span>
        ) : d.unit === 'pick' ? (
          <select id={id} value={value} onChange={(e) => onSet(Number(e.target.value))}>
            {/* (an empty name is a value that can't be picked: Teams starts at 2) */}
            {d.options?.map((o, i) => (o ? <option key={i} value={i}>{i === 0 && zero ? zero : o}</option> : null))}
          </select>
        ) : d.unit === 'on' ? (
          <select id={id} value={value} onChange={(e) => onSet(Number(e.target.value))}>
            <option value={1}>On</option>
            <option value={0}>Off</option>
          </select>
        ) : (
          <span className="adv-slide">
            <input
              id={id}
              type="range"
              min={d.min}
              max={d.max}
              step={d.step}
              value={shown}
              onChange={(e) => setDraft(Number(e.target.value))}
              /* let go and the slider gives up focus, so the arrow keys steer your ball again */
              onPointerUp={(e) => e.currentTarget.blur()}
              onKeyUp={commit}
              onBlur={commit}
            />
            <output htmlFor={id} className="adv-val">{ruleText(d, shown)}</output>
          </span>
        )}
        {isHost && (
          <button type="button" className="adv-undo" aria-label={`Reset ${d.label}`} title={`Reset to ${ruleText(d, d.def)}`} disabled={!changed} onClick={onReset}>↺</button>
        )}
      </span>
    </div>
  );
}

/* The new modes' own settings (rules.ts 'Mode' group, shared/modes.ts): in the lobby's settings grid, beside time and
   caps, for a map of that mode only. */
export function ModeRuleSelects({ mode, mini, rules, isHost, onChange }: { mode: string | undefined; mini?: string; rules: Rules | undefined; isHost: boolean; onChange: (rules: Rules) => void }) {
  const defs = RULE_DEFS.filter((d) => d.group === 'Mode' && d.mode === mode && (!d.mini || d.mini === mini));
  if (!defs.length) return null;
  const values = (d: RuleDef) => {
    const out: number[] = [];
    for (let v = d.min; v <= d.max + 1e-9; v += d.step) out.push(Math.round(v * 1000) / 1000);
    return out;
  };
  return (
    <>
      {defs.map((d) => (
        <label key={d.key} title={d.tip}>
          {d.label}
          <select disabled={!isHost} value={ruleValue(rules, d.key)} data-rule={d.key} onChange={(e) => onChange(cleanRules({ ...(rules ?? {}), [d.key]: Number(e.target.value) }))}>
            {values(d).map((v) => <option key={v} value={v}>{ruleText(d, v)}</option>)}
          </select>
        </label>
      ))}
    </>
  );
}
