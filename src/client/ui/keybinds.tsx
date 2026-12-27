import { useEffect, useState } from 'react';
import { BOOST_LIVE } from '../../shared/boostLive';
import { FEEDBACK_LIVE } from '../../shared/feedbackLive';
import { DEFAULT_EMOTES } from '../../shared/unlocks';
import { ACTION_LABEL, DEFAULTS, EMOTE_ACTIONS, getSettings, keyLabel, setSettings, useSaveState, useSettings, type Action, type Macro, type Settings } from '../lib/settings';
import { allDefault, bindCode, clearSlot, isDefault, pressFor, resetAction, shortLabel, startCapture, stopCapture, type CaptureHandler } from '../lib/keyBindCapture';

import { isTouch } from '../lib/device';
import { useMe } from '../lib/me';
import { EmoteArt } from './emotes';

import './keybinds.css';
/* (the All keys bar's look, as on the Settings page: the game menu loads this list without that page) */
import './settingsSimple.css';

/* Every action with a main and an alt key: click one (or Tab to it and press Enter), press a key: done. Backspace clears,
   Escape cancels, a browser key is refused on the cap and it keeps listening (lib/keyBindCapture.ts pressFor). A key used by
   something else moves here: what had it shows None and the line above the list says so, with Undo (bindCode). While
   a cap listens nothing else on the page gets the key (the game, chat, the talk key: keyBindCapture's capture). A changed
   row has a reset; `resetAll` (the game menu's Keys) puts a Reset all on the line, with Undo. The line also says when
   your change is saved (lib/settings.ts useSaveState: Saved, or kept in this browser when the account save failed).
   `emotes` shows each emote key's emote next to it. `only`: just these actions (Settings > Voice's push to talk key),
   no headings. */
/* `fold` (the Settings page and the game menu): Move and Play first, every other key one click down under All keys
   (remembered in this browser; a key that clashes with another opens it, so a clash is never out of sight) */
export function KeyBinds({ emotes, only, fold, resetAll }: { emotes?: readonly string[]; only?: Action[]; fold?: boolean; resetAll?: boolean }) {
  const s = useSettings();
  const save = useSaveState();
  const [binding, setBinding] = useState<{ action: Action; slot: number } | null>(null);
  /* a refused key's reason, on the listening cap for a moment */
  const [refused, setRefused] = useState('');
  /* the line: what the last change did, and its undo (the keys and macros before it) */
  const [note, setNote] = useState<{ text: string; undo?: { keys: Settings['keys']; macros: Macro[] } } | null>(null);
  const [changed, setChanged] = useState(false);
  const [allOpen, setAllOpen] = useState(() => {
    try {
      return localStorage.getItem(ALL_KEYS) === '1';
    } catch {
      return false;
    }
  });
  const flipAll = () =>
    setAllOpen((v) => {
      try {
        localStorage.setItem(ALL_KEYS, v ? '0' : '1');
      } catch {
        /* private window: holds for this visit */
      }
      return !v;
    });
  const macrosNow = () => {
    const m = getSettings().macros;
    return Array.isArray(m) ? m : [];
  };
  /* a change, with the line's text and (when it took something away or reset) its undo */
  const apply = (next: { keys: Settings['keys']; macros?: Macro[] }, text = '', undoable = false) => {
    const was = { keys: getSettings().keys, macros: macrosNow() };
    setSettings(next.macros && JSON.stringify(next.macros) !== JSON.stringify(was.macros) ? { keys: next.keys, macros: next.macros } : { keys: next.keys });
    setNote(text ? { text, undo: undoable ? was : undefined } : null);
    setChanged(true);
  };
  const bindTo = (action: Action, slot: number, code: string) => {
    const b = bindCode(getSettings().keys, macrosNow(), action, slot, code);
    apply(b, b.took.length ? `${keyLabel(code)} taken from ${b.took.join(', ')}` : '', b.took.length > 0);
  };
  const resetRow = (a: Action) => {
    const b = resetAction(getSettings().keys, macrosNow(), a);
    apply(b, `${shortLabel(a)} reset${b.took.length ? `, taken from ${b.took.join(', ')}` : ''}`, true);
  };
  useEffect(() => {
    setRefused('');
    if (!binding) return;
    const h: CaptureHandler = {
      key: (e) => {
        const p = pressFor(e);
        if (p.kind === 'ignore') return;
        if (p.kind === 'refuse') return setRefused(p.why);
        if (p.kind === 'clear') apply({ keys: clearSlot(getSettings().keys, binding.action, binding.slot) });
        else if (p.kind === 'bind') bindTo(binding.action, binding.slot, p.code);
        setBinding(null);
      },
      /* (a middle, right or side button; the left one stays the page's: a click on the cap again stops listening) */
      mouse: (_e, code) => {
        bindTo(binding.action, binding.slot, code);
        setBinding(null);
      },
    };
    startCapture(h);
    return () => stopCapture(h);
  }, [binding]);
  useEffect(() => {
    if (!refused) return;
    const t = setTimeout(() => setRefused(''), 1500);
    return () => clearTimeout(t);
  }, [refused]);

  const macros = Array.isArray(s.macros) ? s.macros : [];
  /* (Boost's key once Boost is on: shared/boostLive.ts) */
  /* (the Feedback key once Feedback is on: shared/feedbackLive.ts) */
  const actions = (Object.keys(ACTION_LABEL) as Action[]).filter((a) => !EMOTE_ACTIONS.includes(a as never) && a !== 'emotePage' && a !== 'emoteHold' && a !== 'emoteKeys' && (a !== 'boost' || BOOST_LIVE) && (a !== 'feedback' || FEEDBACK_LIVE));
  const row = (a: Action, i?: number) => {
    const clash = [...new Set([0, 1].flatMap((slot) => undefined).filter(Boolean))].join(', ');
    /* "Jump (games with Jump on)": the name, then the bracket as a quiet second line */
    const lab = ACTION_LABEL[a].match(/^(.+?) \((.+)\)$/);
    return (
      <div key={a} className={`bind-row${only ? '' : ' kb-row'}`}>
        <span className={i !== undefined && emotes ? 'kb-emote-label' : undefined}>
          {lab ? <>{lab[1]}<small className="kb-detail">{lab[2]}</small></> : ACTION_LABEL[a]}
          {i !== undefined && emotes?.[i] ? <EmoteArt id={emotes[i]} size={22} /> : null}
        </span>
        {[0, 1].map((slot) => {
          const listening = binding?.action === a && binding.slot === slot;
          const code = s.keys[a]?.[slot];
          const also = listening ? '' : undefined;
          return (
            <button key={slot} type="button" className={`keycap${listening ? ' listening' : ''}${listening && refused ? ' refused' : ''}${!code && !listening ? ' blank' : ''}${also ? ' clash' : ''}${code?.startsWith('Mouse') && !listening ? ' mouse' : ''}`} aria-label={`${lab ? lab[1] : ACTION_LABEL[a]} ${slot ? 'alt' : 'main'} key: ${listening ? 'press a key' : code ? keyLabel(code) : 'none'}`} title={also ? `Also ${also}` : undefined} onClick={() => setBinding(listening ? null : { action: a, slot })}>
              {listening ? refused || 'Press a key' : code ? keyLabel(code) : 'None'}
            </button>
          );
        })}
        {only ? null : isDefault(s.keys, a) ? <span className="kb-reset-none" /> : <button type="button" className="kb-reset" data-testid="kb-reset" aria-label={`Reset ${lab ? lab[1] : ACTION_LABEL[a]}`} title="Reset" onClick={() => resetRow(a)}>↺</button>}
        {clash && !binding && <span className="kb-clash">Also {clash}</span>}
      </div>
    );
  };
  const saveText = !changed ? '' : save === 'saving' ? 'Saving' : save === 'failed' ? (typeof navigator !== 'undefined' && navigator.onLine === false ? 'Offline, kept here' : 'Kept here only') : 'Saved';
  const undo = note?.undo;
  const line = (
    <div className={`kb-note${only ? ' kb-in-list' : ''}`} data-testid="kb-note" role="status">
      <span className="kb-note-text">{note?.text}</span>
      {undo && <button type="button" className="link kb-undo" data-testid="kb-undo" onClick={() => { apply(undo); setNote(null); }}>Undo</button>}
      <span className={`kb-save${save === 'failed' ? ' failed' : ''}`} data-testid="kb-save">{saveText}</span>
      {resetAll && <button type="button" className="gm-mini" data-testid="kb-reset-all" disabled={allDefault(s.keys)} onClick={() => apply({ keys: { ...DEFAULTS.keys } }, 'Keys reset', true)}>Reset all</button>}
    </div>
  );
  if (only) return <div className="binds">{only.map((a) => row(a))}{(note || changed) && line}</div>;
  /* in groups, side by side on wide screens; anything not in a group lands in Other */
  const grouped = new Set(KEY_GROUPS.flatMap((g) => g.keys));
  const groups = KEY_GROUPS.map((g) => ({ title: g.title, keys: actions.filter((a) => g.keys.includes(a)) }));
  groups.find((g) => g.title === 'Other')!.keys.push(...actions.filter((a) => !grouped.has(a)));
  const head = (title: string) => <div className="bind-row bind-head"><span>{title}</span><span>Main</span><span>Alt</span></div>;
  const FIRST = new Set(['Move', 'Play']);
  const later = groups.filter((g) => g.keys.length && !FIRST.has(g.title));
  const laterKeys = [...later.flatMap((g) => g.keys), ...EMOTE_ACTIONS, ...([]), 'emoteKeys' as Action];
  const clashLater = !!fold && laterKeys.some((a) => [0, 1].some((slot) => false));
  const showAll = !fold || allOpen || clashLater;
  return (
    <>
      {line}
      <div className="binds bind-groups">
        {groups.filter((g) => g.keys.length && (showAll || FIRST.has(g.title))).map((g) => (
          <div key={g.title} className="bind-group">
            {head(g.title)}
            {g.keys.map((a) => row(a))}
          </div>
        ))}
        {showAll && (
          <div className="bind-group">
            {head('Emotes')}
            {EMOTE_ACTIONS.map((a, i) => row(a, i))}
            {/* the wheel's outer ring (lib/emotePage.ts): hold Alt, or tap the page key first */}
            
            
            {row('emoteKeys')}
          </div>
        )}
      </div>
      {fold && !clashLater && (
        <button type="button" className={`set-morebtn kb-all${allOpen ? ' on' : ''}`} aria-expanded={allOpen} data-testid="keys-all" onClick={flipAll}>
          <span>{allOpen ? 'Fewer keys' : `All keys (${laterKeys.length} more)`}</span>
          <span className="set-morechev" aria-hidden>{allOpen ? '▴' : '▾'}</span>
        </button>
      )}
    </>
  );
}
const ALL_KEYS = 'tagballs.settingsAllKeys';

const KEY_GROUPS: { title: string; keys: Action[] }[] = [
  { title: 'Move', keys: ['up', 'down', 'left', 'right'] },
  { title: 'Play', keys: ['action', 'horn', 'jump', 'boost', 'item', 'ability1', 'ability2', 'ability3', 'throw', 'callPass', 'tether', 'sling', 'spare', 'selfPop', 'spray'] },
  { title: 'Chat', keys: ['chat', 'teamChat', 'groupChat', 'quickChat', 'voice', 'voiceChannel', 'micMute'] },
  { title: 'View', keys: ['scoreboard', 'map', 'keysHud', 'camLeft', 'camRight', 'camTilt'] },
  { title: 'Other', keys: ['mute', 'switchTeam', 'funWheel', 'funThrow', 'tauntNext', 'emoteWheel', 'clip', 'pause', 'feedback', 'places'] },
];

export function GameKeysSection({ onApplied }: { onApplied: () => void }) {
  const s = useSettings();
  const me = useMe();
  const key = s.keys.keysHud?.[0];
  const touch = isTouch();
  return (
    <section className="gm-group kb-gm" aria-label="Keys">
      {!touch && <KeyBinds fold resetAll emotes={me?.cosmetics?.emotes ?? DEFAULT_EMOTES} />}
      
      {!touch && (
        <>
        <div className="gm-switches">
          <label className="gm-switch">
            <span>Show keys{key ? <kbd className="kb-hint">{keyLabel(key)}</kbd> : null}</span>
            <input type="checkbox" checked={!!s.showKeys} onChange={() => setSettings({ showKeys: !s.showKeys })} />
            <i />
          </label>
        </div>
        {/* (mouse look hides the cursor: game/escHint.tsx says it once a session, here it stays) */}
        <p className="kb-esc" data-testid="kb-esc"><kbd className="kb-hint">Esc</kbd> shows your cursor</p>
        </>
      )}
      {/* fixed keys (Play.tsx finale) */}
      {!touch && <p className="kb-fixed muted small" data-testid="keys-skip-replay">Skip a replay <kbd className="kb-hint">Space</kbd> <kbd className="kb-hint">Esc</kbd></p>}
    </section>
  );
}

/* The game menu's old key editor (its Edit link is gone: the Keys section edits in place); kept for its view. */
export function GameKeys({ onBack, onClose, onApplied }: { onBack: () => void; onClose: () => void; onApplied: () => void }) {
  const me = useMe();
  return (
    <div className="game-menu-wrap" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="game-menu kb-game" role="dialog" aria-label="Keys">
        <div className="game-menu-head">
          <button className="icon-btn" onClick={onBack} aria-label="Back">‹</button>
          <h2 className="gm-head-title">Keys</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">✕</button>
        </div>
        
        <KeyBinds emotes={me?.cosmetics?.emotes ?? DEFAULT_EMOTES} />
      </div>
    </div>
  );
}
