/* "You're in a group", wherever you are (lib/group.ts has the state): a pill in the top bar (App.tsx Nav) and a chip
   in games (Play.tsx), both with the group's menu (GroupMenu: back to the group, invite, leave). From a game you're playing in, the link asks first like any
   other link away from a live game (the leave guard in lib/router.ts, LeaveConfirm in App.tsx). In a game the chip
   sits in the who's-here pill's row, just right of it (the replay REC button is under that pill). */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { backToGroup, leaveGroup, useGroup, type GroupChatLine } from '../lib/group';
import { navigate } from '../lib/router';
import { Link } from './bits';
import { IconGear, IconUsers } from './icons';
import { GROUP_NOM_ON } from '../../shared/groupNomLive';
import { openGroupSettings } from './groupOpen';
import { GROUP_MAX, groupTitle, type GroupView } from '../../shared/groups';

/* the last group chat line you've seen (on the group page, or in game chat), per group */
let seen = { code: '', id: 0 };
const lastId = (lines: GroupChatLine[]) => lines[lines.length - 1]?.id ?? 0;
const markSeen = (code: string, lines: GroupChatLine[]) => {
  seen = { code, id: Math.max(seen.code === code ? seen.id : 0, lastId(lines)) };
};
/* someone else said something since (lines from before this page load count as seen) */
const unread = (code: string, view: GroupView | null, lines: GroupChatLine[]) => {
  const from = seen.code === code ? seen.id : 0;
  return lines.some((l) => !l.sys && l.got > -Infinity && l.id > from && l.from !== view?.you);
};
const groupName = (view: GroupView | null) => {
  const lead = view?.members.find((m) => m.id === view.leader);
  return groupTitle(view?.name, lead?.name, 'Your group');
};

function GroupMenu({ where, close }: { where: 'game' | 'nav'; close: () => void }) {
  const g = useGroup();
  const [copied, setCopied] = useState(false);
  const [ask, setAsk] = useState(false);
  if (!g.code) return null;
  const code = g.code;
  const members = g.view?.members ?? [];
  const copy = () => navigator.clipboard?.writeText(`${location.origin}/group/${code}`).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }, () => {});
  const back = () => {
    close();
    if (where === 'game') backToGroup();
    else navigate(`/group/${code}`);
  };
  return (
    <div className={`group-menu gm-${where}`} role="menu" aria-label="Group" data-testid="group-menu" onMouseDown={(e) => { if ((e.target as HTMLElement).closest('button')) e.preventDefault(); }}>
      <div className="group-menu-head">
        <b>{groupName(g.view)}</b>
        <span data-testid="group-menu-size">{members.length} of {GROUP_MAX}</span>
      </div>
      {members.length > 0 && (
        <div className="group-menu-who">
          {members.map((m) => (
            <span key={m.id} className="game-group-name">
              {m.name}
              <em>{m.where === 'game' ? ' in a game' : m.where === 'page' ? ' at the group' : ' away'}</em>
            </span>
          ))}
        </div>
      )}
      <div className="group-menu-acts">
        <button type="button" role="menuitem" data-testid="group-menu-back" onClick={back}>Back to group</button>
        <button type="button" role="menuitem" data-testid="group-menu-invite" onClick={copy}>{copied ? 'Copied' : 'Invite'}</button>
        {ask ? (
          <div className="group-menu-ask" role="group" aria-label="Leave the group?">
            <span>Leave the group?</span>
            <button type="button" className="danger" data-testid="group-menu-leave-yes" onClick={() => { close(); void leaveGroup(); }}>Leave</button>
            <button type="button" data-testid="group-menu-leave-no" onClick={() => setAsk(false)}>Stay</button>
          </div>
        ) : (
          <button type="button" role="menuitem" data-testid="group-menu-leave" onClick={() => setAsk(true)}>Leave group</button>
        )}
      </div>
    </div>
  );
}

/* the menu's opening: a hover (it closes a moment after the pointer leaves), a click (it stays), a keyboard focus; Esc
   and a click outside close it */
function useGroupMenu() {
  const [open, setOpen] = useState<false | 'hover' | 'focus' | 'pin'>(false);
  const box = useRef<HTMLDivElement>(null);
  const leave = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => {
    if (!open) return;
    const out = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    /* (before the game's own Esc: the menu and the scoreboard stay shut) */
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      setOpen(false);
    };
    addEventListener('pointerdown', out, true);
    addEventListener('keydown', esc, true);
    return () => {
      removeEventListener('pointerdown', out, true);
      removeEventListener('keydown', esc, true);
    };
  }, [open]);
  useEffect(() => () => clearTimeout(leave.current), []);
  const props = {
    ref: box,
    onMouseEnter: () => {
      clearTimeout(leave.current);
      setOpen((o) => o || 'hover');
    },
    onMouseLeave: () => {
      clearTimeout(leave.current);
      leave.current = setTimeout(() => setOpen((o) => (o === 'hover' ? false : o)), 250);
    },
    /* (opened by the keyboard's focus: it goes with the focus) */
    onBlur: (e: React.FocusEvent<HTMLDivElement>) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOpen((o) => (o === 'focus' ? false : o));
    },
  };
  const toggle = () => setOpen((o) => (o === 'pin' ? false : 'pin'));
  const focus = (e: React.FocusEvent<HTMLElement>) => {
    if (e.currentTarget.matches(':focus-visible')) setOpen((o) => o || 'focus');
  };
  return { open: !!open, close: () => setOpen(false), props, toggle, focus };
}
const MenuBox = ({ m, where, children, className }: { m: ReturnType<typeof useGroupMenu>; where: 'game' | 'nav'; children: ReactNode; className: string }) => (
  <div className={`${className}${m.open ? ' menu-open' : ''}`} {...m.props}>
    {children}
    {m.open && <GroupMenu where={where} close={m.close} />}
  </div>
);

export function NavGroup({ path }: { path: string }) {
  const g = useGroup();
  const to = g.code ? `/group/${g.code}` : '';
  const here = !!to && path === to;
  const menu = useGroupMenu();
  useEffect(() => {
    if (here && g.code) markSeen(g.code, g.lines);
  }, [here, g.code, g.lines]);
  const { close } = menu;
  useEffect(() => close(), [path, g.code]);
  if (!g.code) return null;
  const n = g.view?.members.length;
  /* a game just started with you in it, or new chat */
  const starting = !!g.view?.go && !here;
  const dot = !here && (unread(g.code, g.view, g.lines) || starting);
  const name = groupName(g.view);
  /* (the item still goes to the group's page on a click; the menu on hover or a keyboard focus) */
  return (
    <MenuBox m={menu} where="nav" className="nav-group-box">
    <Link
      to={to}
      onFocus={menu.focus}
      className={`nav-group${here ? ' on' : ''}`}
      data-testid="nav-groups"
      data-tip={`${name}${n ? `: ${n} of ${GROUP_MAX}` : ''}`}
      aria-label={`${name}${n ? `, ${n} ${n === 1 ? 'member' : 'members'}` : ''}${dot ? ', new' : ''}`}
    >
      <IconUsers size={16} />
      <span className="nav-group-word nav-group-name">{name}</span>
      {n ? <b>{n}</b> : null}
      {dot && <i className="nav-group-dot" />}
    </Link>
    </MenuBox>
  );
}

/* in a game: group chat shows in game chat, so it counts as seen here. back: the Back to group button
   (ui/groupBackButton.tsx, from Play.tsx: passed in, as this file is on every page's first load and that code is for games) */
export function GameGroupChip({ back }: { back?: ReactNode }) {
  const g = useGroup();
  const menu = useGroupMenu();
  useEffect(() => {
    if (g.code) markSeen(g.code, g.lines);
  }, [g.code, g.lines]);
  /* right of the who's-here pill (.room-count, Play.tsx), which changes width as people come and go */
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    const rc = el?.parentElement?.querySelector<HTMLElement>('.room-count');
    if (!el) return;
    /* in the HUD's top row (Play.tsx .hud-tl-top) the row lays it out */
    if (el.parentElement?.classList.contains('hud-tl-top')) return;
    const place = () => {
      el.style.left = rc ? `${rc.offsetLeft + rc.offsetWidth + 8}px` : '12px';
      el.style.top = rc ? `${rc.offsetTop + (rc.offsetHeight - el.offsetHeight) / 2}px` : '12px';
    };
    place();
    const ro = new ResizeObserver(place);
    if (rc) ro.observe(rc);
    ro.observe(el);
    window.addEventListener('resize', place);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', place);
    };
  }, [g.code]);
  if (!g.code) return null;
  const members = g.view?.members ?? [];
  return (
    <div className="game-group" ref={box}>
      <MenuBox m={menu} where="game" className="game-group-menu-box">
        <button type="button" className="game-group-chip" data-testid="group-chip" aria-haspopup="menu" aria-expanded={menu.open} aria-label="Your group" onMouseDown={(e) => e.preventDefault()} onClick={menu.toggle} onFocus={menu.focus}>
          <IconUsers size={14} />
          <span>Group</span>
          {members.length > 0 && <b>{members.length}</b>}
        </button>
      </MenuBox>
      { }
      {back}
      {/* the group's settings over the game (ui/groupLive.tsx) */}
      {GROUP_NOM_ON && (
        <button className="game-group-gear" data-testid="group-chip-settings" aria-label="Group settings" title="Group settings" onClick={openGroupSettings}>
          <IconGear size={14} />
        </button>
      )}
    </div>
  );
}
