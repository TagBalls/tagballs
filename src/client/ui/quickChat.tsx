/* Quick chat (phrases in shared/quickChat.ts): the in-game menu, the end screen's row of buttons, and how a quick line
   looks in every chat: a compact pill with the group's icon, apart from typed lines. Good game lines sent close
   together fold into one. The menu: with the chat bits on (shared/chatBits.ts) a grid of your first-layer lines on
   1 to 9, 0, - and = (the quickChat key, Q by default, then one key); the key again shows the rest. Off: the group
   list (the key, the group's number, the phrase's number). */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { TEAM_SPEC } from '../../shared/constants';
import type { ClientMsg } from '../../shared/protocol';
import { CHATBITS_ON } from '../../shared/chatBits';
import { DEFAULT_QUICK_SLOTS, GG_ID, QUICK_BY_ID, QUICK_GROUPS, QUICK_GROUP_BY_ID, QUICK_SLOTS, collapseGG, isTeamPhrase, quickPage, quickPages, quickSlots, setQuickSlot, type Collapsed, type QuickGroup, type QuickGroupId, type QuickLineLike, type QuickPhrase } from '../../shared/quickChat';
import { ACTION_LABEL, getSettings, keyLabel, setSettings, useSettings, type Action } from '../lib/settings';
import { typingKey } from '../lib/gameKeys';
import './quickChat.css';
import { modeClaims } from '../game/modeKeys';
import { gameAway } from '../lib/gameKeep';
import { quickViewName, quickViewNext, quickViewOpen } from '../lib/chatCycle';
import { JOINER2_ON } from '../../shared/joinerLive';
import { isJoinerRoom } from '../../shared/joinerRules';

/* what the menu and the buttons need from the game client */
interface QuickClient {
  send: (msg: ClientMsg) => void;
  me?: { team: number } | null;
  you: number;
  chat: readonly (QuickLineLike & { at: number })[];
  subscribe: (l: () => void) => () => void;
  /* (the room: a Casual joiner game's end has no Rematch?, its next game is the pool's) */
  room?: { id: string } | null;
}

/* the phrase on a chat line, if it is one */
export const quickOf = (l: object) => {
  const id = (l as { quick?: unknown }).quick;
  return typeof id === 'string' ? QUICK_BY_ID[id] ?? null : null;
};

/* chat lines with Good game runs folded; `at` is each line's time in ms */
export function foldQuick<T extends QuickLineLike>(lines: readonly T[], at: (l: T) => number = (l) => (l as unknown as { at: number }).at): Collapsed<T>[] {
  return collapseGG(lines, at);
}

/* one small mark per group */
function QuickIcon({ group }: { group: QuickGroupId }) {
  const p = { width: 12, height: 12, viewBox: '0 0 12 12', 'aria-hidden': true, className: 'qc-icon' } as const;
  if (group === 'praise') return <svg {...p}><path d="M6 .8l1.5 3.3 3.6.4-2.7 2.4.8 3.5L6 8.6 2.8 10.4l.8-3.5L.9 4.5l3.6-.4z" fill="currentColor" /></svg>;
  if (group === 'team') return <svg {...p}><path d="M2.5 1v10" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /><path d="M3.4 1.6l7 2.4-7 2.6z" fill="currentColor" /></svg>;
  /* where: a map pin */
  if (group === 'where') return <svg {...p}><path d="M6 .7a3.8 3.8 0 0 1 3.8 3.8C9.8 7.3 6 11.3 6 11.3S2.2 7.3 2.2 4.5A3.8 3.8 0 0 1 6 .7zm0 2.3a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z" fill="currentColor" fillRule="evenodd" /></svg>;
  if (group === 'react') return <svg {...p}><path d="M6 1.2c2.8 0 5 1.8 5 4.1s-2.2 4.1-5 4.1c-.6 0-1.1-.1-1.6-.2L1.6 10.6l.8-2.3C1.5 7.6 1 6.5 1 5.3 1 3 3.2 1.2 6 1.2z" fill="currentColor" /></svg>;
  /* cheer: a megaphone */
  if (group === 'cheer') return <svg {...p}><path d="M1 4.6h2.2L8.6 1.6v8.8L3.2 7.4H1z" fill="currentColor" /><path d="M10 4.2c.6.5.6 3.1 0 3.6" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" fill="none" /></svg>;
  /* end: two balls bumping */
  return <svg {...p}><circle cx="3.6" cy="6.4" r="2.6" fill="currentColor" /><circle cx="8.6" cy="5.6" r="2.6" fill="currentColor" opacity=".65" /></svg>;
}

type LineOf<T> = Collapsed<T & QuickLineLike & { toTeam?: boolean; spec?: boolean }>;

/* A quick phrase in a chat: the sender, then the phrase in a pill. A folded Good game reads
   "Good game · Mira, Juno, +2" (everyone in the tooltip). nameOf draws a sender's name (a card link in games). */
export function QuickLine<T>({ line, nameOf }: { line: LineOf<T>; nameOf?: (l: QuickLineLike) => ReactNode }) {
  const q = quickOf(line);
  if (!q) return null;
  const name = nameOf ?? ((l: QuickLineLike) => <span className={`chat-name t${l.team}`}>{l.name}</span>);
  const many = (line.gg?.length ?? 0) > 1 ? line.gg! : null;
  const cls = `chat-line qc-line qc-${q.group}${line.toTeam ? ` team t${line.team}` : ''}${line.spec ? ' spec' : ''}${many ? ' qc-many' : ''}`;
  const pill = (
    <span className="qc-pill">
      <QuickIcon group={q.group} />
      <span className="qc-text">{q.text}</span>
    </span>
  );
  if (many) {
    const shown = many.length <= 3 ? many : many.slice(0, 2);
    return (
      <div className={cls} title={`${q.text}: ${many.map((l) => l.name).join(', ')}`}>
        {pill}
        <span className="qc-who">
          <span className="qc-dot" aria-hidden>·</span>
          {shown.map((l, i) => (
            <span key={l.id}>
              {i > 0 && ', '}
              {name(l)}
            </span>
          ))}
          {many.length > shown.length && <span className="qc-more">, +{many.length - shown.length}</span>}
        </span>
      </div>
    );
  }
  return (
    <div className={cls}>
      {line.spec && <span className="spec-tag">SPEC</span>}
      {name(line)}
      {pill}
    </div>
  );
}

const DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
const digitOf = (code: string) => {
  const m = /^(?:Digit|Numpad)([1-9])$/.exec(code);
  return m ? Number(m[1]) : 0;
};
const MOVES: Action[] = ['up', 'down', 'left', 'right'];
/* a key press in a text box belongs to the box (lib/gameKeys.ts) */
const typing = typingKey;

/* Does this key open quick chat? Only when nothing else uses it, so a key you already had on Q (an action or a
   macro) keeps doing that. */
function quickChatKey(code: string) {
  const s = getSettings();
  if (!s.keys.quickChat?.includes(code)) return false;
  if ((Object.keys(ACTION_LABEL) as Action[]).some((a) => a !== 'quickChat' && s.keys[a]?.includes(code))) return false;
  return !(Array.isArray(s.macros) && s.macros.some((m) => m?.key === code && m.text?.trim()));
}


/* The in-game menu. Closed, it takes no keys but its own. Open, it takes only the digits (unless one is a movement
   key), its own key (back, then close) and Escape; everything else, movement included, goes to the game. It closes
   after sending, and stays open until then. */
export function QuickChatMenu(props: { client: QuickClient; disabled?: boolean }) {
  return CHATBITS_ON ? <QuickChatGrid {...props} /> : <QuickChatGroups {...props} />;
}

function QuickChatGroups({ client, disabled }: { client: QuickClient; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const [group, setGroup] = useState<QuickGroup | null>(null);
  const state = useRef({ open, group, disabled });
  state.current = { open, group, disabled };
  const spectating = client.me?.team === TEAM_SPEC;
  const specRef = useRef(spectating);
  specRef.current = spectating;

  const close = () => {
    setOpen(false);
    setGroup(null);
  };
  const send = (id: string) => {
    client.send({ t: 'quick', id });
    close();
  };
  const pickGroup = (g: QuickGroup | undefined) => {
    if (!g || (g.team && specRef.current)) return;
    setGroup(g);
  };

  useEffect(() => {
    if (disabled) close();
  }, [disabled]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (gameAway()) return;
      if (typing(e) || e.altKey || e.ctrlKey || e.metaKey) return;
      /* (a mode's own key now: Builder run's bar, game/modeKeys.ts) */
      if (modeClaims(e.code)) return;
      const { open: isOpen, group: g, disabled: off } = state.current;
      if (!isOpen) {
        if (!off && !e.repeat && quickChatKey(e.code)) {
          e.preventDefault();
          setOpen(true);
          setGroup(null);
        }
        return;
      }
      const take = () => {
        e.preventDefault();
        e.stopPropagation();
      };
      if (e.code === 'Escape') {
        take();
        return close();
      }
      if (quickChatKey(e.code)) {
        take();
        if (!e.repeat) close();
        return;
      }
      if (e.code === 'Backspace' && g) {
        take();
        return setGroup(null);
      }
      const n = digitOf(e.code);
      if (!n || MOVES.some((a) => getSettings().keys[a]?.includes(e.code))) return;
      take();
      if (e.repeat) return;
      if (!g) return pickGroup(QUICK_GROUPS[n - 1]);
      const p = g.phrases[n - 1];
      if (p) send(p.id);
    };
    /* capture: an open menu's digits never reach the emote keys */
    window.addEventListener('keydown', onKey, { capture: true });
    return () => window.removeEventListener('keydown', onKey, { capture: true });
  }, []);

  if (!open) return null;
  const key = getSettings().keys.quickChat?.[0];
  return (
    <div className="qc-menu" role="menu" aria-label="Quick chat">
      <div className="qc-head">
        {group ? (
          <>
            <button className="qc-back" onPointerDown={(e) => { e.preventDefault(); setGroup(null); }} aria-label="Back">‹</button>
            <b className={`qc-${group.id}`}><QuickIcon group={group.id} /> {group.name}</b>
            {group.team && <span className="qc-note">Team only</span>}
          </>
        ) : (
          <>
            <b>Quick chat</b>
            {key && <kbd>{keyLabel(key)}</kbd>}
          </>
        )}
        <button className="qc-x" onPointerDown={(e) => { e.preventDefault(); close(); }} aria-label="Close">✕</button>
      </div>
      <div className="qc-list">
        {group
          ? group.phrases.map((p, i) => (
              <button key={p.id} role="menuitem" className={`qc-item qc-${group.id}`} onPointerDown={(e) => { e.preventDefault(); send(p.id); }}>
                <kbd>{DIGITS[i]}</kbd>
                <span>{p.text}</span>
              </button>
            ))
          : QUICK_GROUPS.map((g, i) => {
              const off = !!g.team && spectating;
              return (
                <button key={g.id} role="menuitem" className={`qc-item qc-${g.id}`} disabled={off} title={off ? 'Players only' : undefined} onPointerDown={(e) => { e.preventDefault(); pickGroup(g); }}>
                  <kbd>{DIGITS[i]}</kbd>
                  <QuickIcon group={g.id} />
                  <span>{g.name}</span>
                  <i className="qc-go" aria-hidden>›</i>
                </button>
              );
            })}
      </div>
    </div>
  );
}

/* ---------- the grid (shared/chatBits.ts) ---------- */

/* the first layer's keys, in order: the number row (and the number pad) */
const SLOT_KEYS: { label: string; codes: string[] }[] = [
  ...DIGITS.map((d) => ({ label: d, codes: [`Digit${d}`, `Numpad${d}`] })),
  { label: '0', codes: ['Digit0', 'Numpad0'] },
  { label: '-', codes: ['Minus', 'NumpadSubtract'] },
  { label: '=', codes: ['Equal', 'NumpadAdd'] },
];
const slotOf = (code: string) => SLOT_KEYS.findIndex((k) => k.codes.includes(code));

function QuickChatGrid({ client, disabled }: { client: QuickClient; disabled?: boolean }) {
  /* 0 closed, 1 the first layer, 2 and on the rest (shared/quickChat.ts quickPage) */
  const [page, setPage] = useState(0);
  const s = useSettings();
  const slots = quickSlots(s.quickSlots);
  const pages = quickPages(slots);
  const lines: QuickPhrase[] = quickPage(slots, page).slice(0, SLOT_KEYS.length).map((id) => QUICK_BY_ID[id]);
  const spectating = client.me?.team === TEAM_SPEC;
  const state = useRef({ page, disabled, lines, spectating, pages });
  state.current = { page, disabled, lines, spectating, pages };
  const off = (p: QuickPhrase) => isTeamPhrase(p) && spectating;

  const close = () => setPage(0);
  /* another view: shown, and the one it opens on next time (Settings quickView, this device's settings) */
  const turn = (pg: number, n: number, dir: 1 | -1) => {
    const next = quickViewNext(pg, n, dir);
    setPage(next);
    setSettings({ quickView: next });
  };
  const send = (p: QuickPhrase | undefined) => {
    if (!p || (isTeamPhrase(p) && state.current.spectating)) return;
    client.send({ t: 'quick', id: p.id });
    close();
  };

  useEffect(() => {
    if (disabled) close();
  }, [disabled]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (gameAway()) return;
      if (typing(e) || e.altKey || e.ctrlKey || e.metaKey) return;
      if (modeClaims(e.code)) return;
      const { page: pg, disabled: dis, lines: ls, pages: n } = state.current;
      if (!pg) {
        if (!dis && !e.repeat && quickChatKey(e.code)) {
          e.preventDefault();
          /* (on the view last picked with Tab) */
          setPage(quickViewOpen(getSettings().quickView, n));
        }
        return;
      }
      const take = () => {
        e.preventDefault();
        e.stopPropagation();
      };
      if (e.code === 'Escape') {
        take();
        return close();
      }
      if (quickChatKey(e.code)) {
        take();
        if (!e.repeat) close();
        return;
      }
      /* Tab (Shift+Tab back) switches the view, kept for next time */
      if (e.code === 'Tab') {
        take();
        if (!e.repeat) turn(pg, n, e.shiftKey ? -1 : 1);
        return;
      }
      if (e.code === 'Backspace' && pg >= 2) {
        take();
        return setPage(pg - 1);
      }
      const i = slotOf(e.code);
      if (i < 0 || MOVES.some((a) => getSettings().keys[a]?.includes(e.code))) return;
      take();
      if (!e.repeat) send(ls[i]);
    };
    window.addEventListener('keydown', onKey, { capture: true });
    return () => window.removeEventListener('keydown', onKey, { capture: true });
  }, []);

  if (!page) return null;
  const key = keyLabel(getSettings().keys.quickChat?.[0] ?? 'KeyQ');
  return (
    <div className="qc-menu qc-grid" role="menu" aria-label="Quick chat">
      <div className="qc-head">
        {/* the view's name, a click switches it too (Tab), never a hidden state */}
        <button type="button" className="qc-view" data-testid="qc-view" data-page={page} title="Switch view (Tab)" onPointerDown={(e) => { e.preventDefault(); turn(page, pages, 1); }}>
          <b>{quickViewName(page, pages)}</b>
          <kbd>Tab</kbd>
        </button>
        <button className="qc-x" onPointerDown={(e) => { e.preventDefault(); close(); }} aria-label="Close">✕</button>
      </div>
      <div className="qc-cells">
        {lines.map((p, i) => (
          <button key={p.id} role="menuitem" className={`qc-item qc-${p.group}`} disabled={off(p)} title={off(p) ? 'Players only' : isTeamPhrase(p) ? 'Team only' : undefined} onPointerDown={(e) => { e.preventDefault(); send(p); }}>
            <kbd>{SLOT_KEYS[i].label}</kbd>
            <QuickIcon group={p.group} />
            <span>{p.text}</span>
          </button>
        ))}
      </div>
      <button className="qc-foot" onPointerDown={(e) => { e.preventDefault(); close(); }}>
        <kbd>{key}</kbd>
        Close
      </button>
    </div>
  );
}

/* Settings > Controls: which lines are on the first layer. Picking one that's on another key swaps the two. */
export function QuickChatSlots() {
  const s = useSettings();
  const slots = quickSlots(s.quickSlots);
  const changed = slots.join() !== DEFAULT_QUICK_SLOTS.join();
  return (
    <section className="panel set-card qcs-card">
      <div className="set-head">
        <h2>Quick chat</h2>
        <button className="btn ghost sm" disabled={!changed} onClick={() => setSettings({ quickSlots: [...DEFAULT_QUICK_SLOTS] })}>Reset</button>
      </div>
      <div className="qcs-grid">
        {slots.slice(0, QUICK_SLOTS).map((id, i) => (
          <label key={i} className={`qcs-row qc-${QUICK_BY_ID[id].group}`}>
            <kbd>{keyLabel(s.keys.quickChat?.[0] ?? 'KeyQ')} {SLOT_KEYS[i].label}</kbd>
            <QuickIcon group={QUICK_BY_ID[id].group} />
            <select value={id} aria-label={`Quick chat key ${SLOT_KEYS[i].label}`} onChange={(e) => setSettings({ quickSlots: setQuickSlot(slots, i, e.target.value) })}>
              {QUICK_GROUPS.map((g) => (
                <optgroup key={g.id} label={g.team ? `${g.name} (team only)` : g.name}>
                  {g.phrases.map((p) => <option key={p.id} value={p.id}>{p.text}</option>)}
                </optgroup>
              ))}
            </select>
          </label>
        ))}
      </div>
    </section>
  );
}

/* The end screen's buttons: the End group, Good game first. Good game is once a game (the server says so too). */
export function EndQuickRow({ client }: { client: QuickClient }) {
  const [since] = useState(() => performance.now());
  const [, tick] = useState(0);
  useEffect(() => client.subscribe(() => tick((n) => n + 1)), [client]);
  const ggDone = client.chat.some((l) => l.quick === GG_ID && l.id === client.you && l.at >= since);
  return (
    <div className="qc-end-wrap">
      <div className="qc-end-row" role="group" aria-label="Quick chat">
        {QUICK_GROUP_BY_ID.end.phrases.filter((p) => !(p.id === 'rematch' && JOINER2_ON && isJoinerRoom(client.room?.id))).map((p) => (
          <button
            key={p.id}
            type="button"
            className={`btn sm${p.id === GG_ID ? ' primary' : ' ghost'} qc-end-btn`}
            disabled={p.id === GG_ID && ggDone}
            onClick={() => client.send({ t: 'quick', id: p.id })}
          >
            {p.text}
          </button>
        ))}
      </div>
    </div>
  );
}
