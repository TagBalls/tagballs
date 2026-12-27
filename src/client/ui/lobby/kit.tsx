import { useEffect, useState, type ReactNode } from 'react';
import { IconCopy } from '../icons';
import { InviteFriends } from '../socialBits';
import './lobby.css';

type LobbyKind = 'group' | 'custom' | 'party';
const KIND_LABEL: Record<LobbyKind, string> = { group: 'Group', custom: 'Custom game', party: 'Party' };

export function LobbyShell({ kind, title, meta, actions, banner, left, right, bar, overlay, onHide, fit }: {
  kind: LobbyKind;
  title: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  banner?: ReactNode;
  left: ReactNode;
  right: ReactNode;
  bar: ReactNode;
  /* in the room, over the game (warmup): a panel with a close button (the gear brings it back) */
  overlay?: boolean;
  onHide?: () => void;
  /* one screen tall on a desktop (the group page) */
  fit?: boolean;
}) {
  return (
    /* (in the room it's also .lobby, for game.css's lobby rules) */
    <div className={`lb${overlay ? ' lb-overlay lobby' : ''}${fit ? ' lb-fit' : ''}`} data-testid="lobby" data-kind={kind}>
      <header className={`lb-head${overlay ? ' lobby-head' : ''}`}>
        <div className="lb-head-text">
          <span className="eyebrow lb-kind" data-testid="lobby-kind">{KIND_LABEL[kind]}</span>
          <div className="lb-title">{title}</div>
          {meta && <div className="lb-meta">{meta}</div>}
        </div>
        <div className="lb-head-actions">
          {actions}
          {onHide && <button className="icon-btn lb-hide" title="Close (the gear brings it back)" aria-label="Close game settings" onClick={onHide}>✕</button>}
        </div>
      </header>
      {banner}
      <div className="lb-main">
        <div className="lb-left">{left}</div>
        <div className="lb-right">
          {right}
          <footer className="lb-bar">{bar}</footer>
        </div>
      </div>
    </div>
  );
}

export function LobbySection({ title, aside, children, testid, className = '' }: { title: string; aside?: ReactNode; children: ReactNode; testid?: string; className?: string }) {
  return (
    <section className={`lb-sec ${className}`} data-testid={testid} aria-label={title}>
      <header className="lb-sec-head">
        <h3>{title}</h3>
        {aside}
      </header>
      <div className="lb-sec-body">{children}</div>
    </section>
  );
}

/* a copy button that says Copied for a moment */
function useCopied(): [boolean, (text: string) => void] {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(t);
  }, [copied]);
  return [copied, (text) => void navigator.clipboard?.writeText(text).then(() => setCopied(true))];
}

export function InviteBox({ link, code, group, friends = true, children, inline }: { link: string; code: string; group?: string; friends?: boolean; children?: ReactNode; inline?: boolean }) {
  const [copied, copy] = useCopied();
  const [codeCopied, copyCode] = useCopied();
  const codeBtn = (
    <button type="button" className="lb-code" title="Copy the code" data-testid="lobby-code" onClick={() => copyCode(code)}>
      <span>Code</span>
      <b>{codeCopied ? 'Copied' : code}</b>
    </button>
  );
  const linkField = <input readOnly value={link} onFocus={(e) => e.target.select()} onKeyDown={(e) => e.stopPropagation()} aria-label="Invite link" data-testid="lobby-link" />;
  const copyBtn = (
    <button type="button" className="btn sm" onClick={() => copy(link)}>
      <IconCopy size={15} />
      {copied ? 'Copied' : 'Copy link'}
    </button>
  );
  if (inline) {
    /* the head's row: code, link, Copy link, Invite friends */
    return (
      <div className="lb-invite-inline" role="group" aria-label="Invite">
        {codeBtn}
        {linkField}
        {copyBtn}
        {friends && <InviteFriends group={group} />}
        {children}
      </div>
    );
  }
  return (
    <section className="lb-card lb-invite" aria-label="Invite">
      <header className="lb-sec-head">
        <h3>Invite</h3>
        {codeBtn}
      </header>
      <div className="lb-link">
        {linkField}
        {copyBtn}
        {friends && <InviteFriends group={group} />}
      </div>
      {children}
    </section>
  );
}

/* ---------- team columns ---------- */

type BoardTone = 'red' | 'blue' | 'green' | 'gold' | 'spec' | 'here';
export interface BoardCol {
  key: string;
  label: string;
  tone: BoardTone;
  /* the button for moving yourself here (none: you're here, or can't be) */
  join?: { label: string; onClick: () => void } | null;
  /* after the count: the host's bot buttons */
  aside?: ReactNode;
  /* how many seats (shown as 2 / 4) */
  seats?: number;
  className?: string;
}
export interface BoardItem {
  id: number;
  col: string;
  you?: boolean;
  /* you may drag this card */
  movable?: boolean;
  node: ReactNode;
  /* the ⋯ menu's items (none: no menu) */
  menu?: ((close: () => void) => ReactNode) | null;
  /* the card's own label for the menu button */
  name: string;
  /* a bot (smaller, no menu) */
  bot?: boolean;
  className?: string;
}

/* open seats shown one by one up to this many; more, one line says how many */
const SEATS_SHOWN = 6;

export function TeamBoard({ cols, items, canDrop, onDrop, touch, empty, bots }: {
  cols: BoardCol[];
  items: BoardItem[];
  canDrop: (item: BoardItem, col: string) => boolean;
  onDrop: (item: BoardItem, col: string) => void;
  touch?: boolean;
  /* what an empty column without seats says */
  empty?: (col: BoardCol) => string;
  /* bots fill the open seats: they say Bot */
  bots?: boolean;
}) {
  const [drag, setDrag] = useState<{ id: number; x: number; y: number; over: string | null } | null>(null);
  const [menu, setMenu] = useState<number | null>(null);
  /* pointer drag (mouse and pen): past a few pixels it lifts, and the column under the pointer lights up */
  const startDrag = (e: React.PointerEvent, it: BoardItem) => {
    if (!it.movable || e.button !== 0 || e.pointerType === 'touch') return;
    if ((e.target as HTMLElement).closest('button, a, input, select')) return;
    const x0 = e.clientX, y0 = e.clientY;
    let lifted = false;
    const colAt = (x: number, y: number) => ((document.elementFromPoint(x, y) as HTMLElement | null)?.closest('[data-lbcol]') as HTMLElement | null)?.dataset.lbcol;
    const onMove = (ev: PointerEvent) => {
      if (!lifted && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return;
      lifted = true;
      setDrag({ id: it.id, x: ev.clientX, y: ev.clientY, over: colAt(ev.clientX, ev.clientY) ?? null });
    };
    const onUp = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      setDrag(null);
      if (!lifted) return;
      const col = colAt(ev.clientX, ev.clientY);
      if (col && col !== it.col && canDrop(it, col)) onDrop(it, col);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };
  useEffect(() => {
    if (menu === null) return;
    const close = (e: PointerEvent) => !(e.target as HTMLElement).closest('.lb-menu, .lb-more') && setMenu(null);
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [menu]);
  const dragged = drag ? items.find((i) => i.id === drag.id) : undefined;
  return (
    <div className={`lb-board${drag ? ' dragging' : ''}`} data-testid="lobby-board">
      {cols.map((col) => {
        const list = items.filter((i) => i.col === col.key);
        const over = drag?.over === col.key;
        const ok = dragged ? canDrop(dragged, col.key) : true;
        return (
          <section key={col.key} data-lbcol={col.key} className={`lb-col${col.className ? ` ${col.className}` : ''} t-${col.tone}${col.tone === 'spec' || col.tone === 'here' ? ' minor' : ''}${over ? (ok ? ' over' : ' over-no') : ''}`} aria-label={col.label}>
            <div className="lb-col-head">
              <span className="lb-col-name">{col.label}</span>
              <span className="lb-col-n">{col.seats ? `${list.length} / ${col.seats}` : list.length}</span>
              {col.aside}
              {col.join && (
                <button type="button" className="btn sm ghost lb-col-join" onClick={col.join.onClick} aria-label={`${col.join.label}: ${col.label}`}>{col.join.label}</button>
              )}
            </div>
            <div className="lb-col-list">
              {list.map((it) => (
                <div
                  key={it.id}
                  className={`lb-person${it.className ? ` ${it.className}` : ''}${it.you ? ' you' : ''}${it.bot ? ' bot' : ''}${it.movable && !touch ? ' movable' : ''}${drag?.id === it.id ? ' lifted' : ''}`}
                  onPointerDown={(e) => startDrag(e, it)}
                  data-person={it.id}
                  data-name={it.name}
                >
                  {it.node}
                  {it.menu && (
                    <button type="button" className="lb-more" aria-label={`Options for ${it.name}`} aria-expanded={menu === it.id} onClick={() => setMenu(menu === it.id ? null : it.id)}>⋯</button>
                  )}
                  {menu === it.id && it.menu && <div className="lb-menu" role="menu">{it.menu(() => setMenu(null))}</div>}
                </div>
              ))}
              {col.seats ? (() => {
                const open = Math.max(0, col.seats - list.length);
                if (open > SEATS_SHOWN) return <div className="lb-seat">{bots ? `${open} bots` : `${open} open seats`}</div>;
                return Array.from({ length: open }, (_, i) => <div key={i} className="lb-seat">{bots ? 'Bot' : 'Open seat'}</div>);
              })() : !list.length && <div className="lb-col-empty">{empty?.(col) ?? ''}</div>}
            </div>
          </section>
        );
      })}
      {drag && dragged && (
        <div className="lb-person lb-ghost" style={{ left: drag.x, top: drag.y }} aria-hidden>
          {dragged.node}
        </div>
      )}
    </div>
  );
}

export function StartBar({ left, note, extra, start }: {
  left?: ReactNode;
  note?: ReactNode;
  extra?: ReactNode;
  start?: { label: ReactNode; onClick: () => void; disabled?: boolean; testid?: string } | null;
}) {
  return (
    <div className="lb-bar-in">
      {left}
      <span className="lb-bar-fill" />
      {note && <span className="lb-bar-note muted small">{note}</span>}
      {extra}
      {start && (
        <button type="button" className="btn primary lb-start" disabled={start.disabled} data-testid={start.testid ?? 'lobby-start'} onClick={start.onClick}>
          {start.label}
        </button>
      )}
    </div>
  );
}
