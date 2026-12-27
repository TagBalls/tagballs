import type { ReactNode } from 'react';
import { buildMenus, liveSwitches, type MenuIcon, type MenuId, type MenuItem } from '../lib/navMenus';
import { rankedOn } from '../lib/rankedOn';
import { useMe } from '../lib/me';
import { playLine } from '../lib/playLine';
import { joinerHref, joinerPageOn } from '../../shared/joinerPageLive';
import { navigate } from '../lib/router';
import { api } from '../lib/api';
import { plainClick } from '../lib/navClick';
import { playOrAsk } from './firstPlay';
import { Link } from './bits';
import { IconBot, IconBrush, IconChat, IconClock, IconCube, IconCup, IconFlag, IconGlobe, IconMap, IconMessage, IconPlay, IconPlus, IconSearch, IconShield, IconSpark, IconStar, IconSwap, IconThrow, IconTrophy, IconUser, IconUsers } from './icons';
import { Gem, IconBag } from './storebits';

/* (the Store's own name for its weekly shelf, as pages/Store.tsx SHELF_TAB) */
const SHELF = '';
let menus: Record<MenuId, MenuItem[]> | null = null;
const menuOf = (id: MenuId) => (menus ??= buildMenus(liveSwitches(rankedOn(), SHELF)))[id];

const svg = (d: ReactNode) => <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{d}</svg>;
const ICON: Record<MenuIcon, () => ReactNode> = {
  play: () => <IconPlay size={16} />,
  shield: () => <IconShield size={16} />,
  cup: () => <IconCup size={16} />,
  trophy: () => <IconTrophy size={16} />,
  hang: () => svg(<><circle cx="8" cy="12" r="4" /><circle cx="17" cy="9" r="3" /></>),
  spark: () => <IconSpark size={16} />,
  grav: () => svg(<path d="M4 18h5l3-8 3 8h5M12 4v3" />),
  egg: () => <IconThrow size={16} />,
  flag: () => <IconFlag size={16} />,
  map: () => <IconMap size={16} />,
  star: () => <IconStar size={16} />,
  user: () => <IconUser size={16} />,
  clock: () => <IconClock size={16} />,
  brush: () => <IconBrush size={16} />,
  cube: () => <IconCube size={16} />,
  bot: () => <IconBot size={16} />,
  users: () => <IconUsers size={16} />,
  chat: () => <IconChat size={16} />,
  search: () => <IconSearch size={16} />,
  globe: () => <IconGlobe size={16} />,
  msg: () => <IconMessage size={16} />,
  bag: () => <IconBag size={16} />,
  plus: () => <IconPlus size={16} />,
  gem: () => <Gem size={16} />,
  swap: () => <IconSwap size={16} />,
  pack: () => svg(<path d="M4 7l8-4 8 4-8 4zM4 12l8 4 8-4M4 17l8 4 8-4" />),
};

const onPath = (path: string, to: string) => {
  const [p, q] = to.split('?');
  return q ? path + location.search === to : path === p;
};

/* `pick`: a row was used (the menu closes); `path`: the page now, its row lit */
export function MenuRows({ id, path, pick }: { id: MenuId; path: string; pick: () => void }) {
  const me = useMe();
  const act = (it: MenuItem) => {
    /* (the joiner page on: Casual opens it, as the Play page's card does; shared/joinerPageLive.ts) */
    if (it.act === 'casual') playOrAsk(() => (joinerPageOn() ? navigate(joinerHref('casual')) : playLine('ctf')), me);
    else if (it.act === 'egg') playOrAsk(() => playLine('egg'), me);
    else void api<{ code: string }>('/hangout', { method: 'POST', body: {} }).then((r) => navigate(`/g/${r.code}`), () => {});
  };
  return (
    <>
      {menuOf(id).map((it) => [
        it.sep && <hr key={`${it.key}-hr`} />,
        <Link
          key={it.key}
          to={it.to}
          role="menuitem"
          className={!it.act && onPath(path, it.to) ? 'on' : undefined}
          data-testid={`${id}-menu-${it.key}`}
          onClick={(e) => {
            if (it.act && plainClick(e)) {
              e.preventDefault();
              act(it);
            }
            pick();
          }}
        >
          {ICON[it.icon]()}
          <span>{it.label}</span>
        </Link>,
      ])}
    </>
  );
}
