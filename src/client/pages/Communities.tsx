import { useEffect, useRef, useState } from 'react';
import { useMe } from '../lib/me';
import { COMMUNITIES_ON, listPage, useMyCommunity } from '../lib/communities';
import { Link } from '../ui/bits';
import { RefreshButton } from '../ui/refresh';
import { SideBar, SideNav, type SideGroup } from '../ui/sideNav';
import { IconClock, IconGlobe, IconPlus, IconSearch, IconSpark, IconUsers, IconFlag } from '../ui/icons';
import { Emblem } from '../ui/communityTag';
import { CommunitySheet } from '../ui/communitySheet';
import { langLabel, modeLabel, regionLabel } from '../ui/communityLabels';
import { COMMUNITY_LANGS, COMMUNITY_MAX, COMMUNITY_REGIONS, CREATE_LEVEL, type CommunityList, type CommunityLite } from '../../shared/communities';
import { navigate } from '../lib/router';
import { useInSocial, useSocialKids } from '../ui/socialFrame';
import type { SideLink } from '../ui/sideNav';
import { plainClick } from '../lib/navClick';
import { t } from '../../i18n/t/social';
import { communityHref } from '../../shared/communityPath';
import './communities.css';

type Place = 'featured' | 'mine' | 'active' | 'new' | 'size' | `lang:${string}` | `region:${string}`;
const placeOfUrl = (): Place => {
  const s = new URLSearchParams(location.search);
  const l = s.get('list'), lang = s.get('lang'), region = s.get('region');
  if (lang && (COMMUNITY_LANGS as readonly string[]).includes(lang)) return `lang:${lang}`;
  if (region && (COMMUNITY_REGIONS as readonly string[]).includes(region)) return `region:${region}`;
  return l === 'mine' || l === 'active' || l === 'new' || l === 'size' ? l : 'featured';
};
const hrefOf = (p: string) =>
  p === 'featured' ? '/communities' : p.startsWith('lang:') ? `/communities?lang=${p.slice(5)}` : p.startsWith('region:') ? `/communities?region=${p.slice(7)}` : `/communities?list=${p}`;
const queryOf = (p: Place, q: string) => {
  const s = new URLSearchParams();
  if (q.length >= 2) s.set('q', q);
  if (p === 'new' || p === 'size') s.set('sort', p);
  if (p.startsWith('lang:')) s.set('lang', p.slice(5));
  if (p.startsWith('region:')) s.set('region', p.slice(7));
  return s.toString();
};

export default function Communities() {
  const me = useMe();
  const my = useMyCommunity(!!me);
  const [place, setPlace] = useState<Place>(placeOfUrl);
  const [q, setQ] = useState('');
  const [navOpen, setNavOpen] = useState(false);
  const [res, setRes] = useState<CommunityList | null>(null);
  const [err, setErr] = useState('');
  const [tries, setTries] = useState(0);
  const [making, setMaking] = useState(false);
  const term = q.trim();
  const opened = useRef(true);
  const findRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (opened.current) return void (opened.current = false);
    history.replaceState(history.state, '', hrefOf(place));
  }, [place]);
  useEffect(() => {
    if (!COMMUNITIES_ON || place === 'mine') return;
    let alive = true;
    setErr('');
    setRes(null);
    const tm = setTimeout(() => {
      listPage(queryOf(place, term)).then((r) => alive && setRes(r), (e) => alive && (setErr((e as Error).message), setRes({ rows: [], total: 0, page: 1, per: 24 })));
    }, term.length >= 2 ? 200 : 0);
    return () => (alive = false, clearTimeout(tm));
  }, [place, term.length >= 2 ? term : '', tries]);
  const go = (p: string) => {
    setNavOpen(false);
    setQ('');
    setPlace(p as Place);
  };
  const L = (id: string, label: string, icon: JSX.Element) => ({ id, label, href: hrefOf(id), icon, testid: `cm-nav-${id.replace(':', '-')}` });
  const groups: SideGroup[] = [
    { id: 'featured', label: t('social.communities.featured'), icon: <IconSpark size={15} />, sep: !my?.community, links: [L('featured', t('social.communities.featured'), <IconSpark size={15} />)] },
    ...(my?.community ? [{ id: 'mine', label: t('social.communities.yours'), icon: <IconFlag size={15} />, sep: true, links: [{ ...L('mine', t('social.communities.yours'), <IconFlag size={15} />), href: communityHref(my.community) }] }] : []),
    { id: 'active', label: t('social.communities.active'), icon: <IconUsers size={15} />, links: [L('active', t('social.communities.active'), <IconUsers size={15} />)] },
    { id: 'new', label: t('social.communities.new'), icon: <IconClock size={15} />, links: [L('new', t('social.communities.new'), <IconClock size={15} />)] },
    { id: 'size', label: t('social.communities.biggest'), icon: <IconPlus size={15} />, sep: true, links: [L('size', t('social.communities.biggest'), <IconPlus size={15} />)] },
    { id: 'lang', label: t('social.communities.language'), icon: <IconGlobe size={15} />, fold: true, links: COMMUNITY_LANGS.map((l) => L(`lang:${l}`, langLabel(l), <IconGlobe size={15} />)) },
    { id: 'region', label: t('social.communities.region'), icon: <IconGlobe size={15} />, fold: true, links: COMMUNITY_REGIONS.map((r) => L(`region:${r}`, regionLabel(r), <IconGlobe size={15} />)) },
  ];
  const [folded, setFolded] = useState<Record<string, boolean>>({});
  const searching = term.length >= 2;
  const cur = searching ? null : place;
  const curGroup = groups.find((g) => g.links.some((l) => l.id === place)) ?? groups[0];
  const onPick = (id: string) => (id === 'mine' && my?.community ? navigate(communityHref(my.community)) : go(id));
  const canMake = !!me && !!my?.canCreate;
  /* in Social: its places as Social's list under Communities (a language or region list while one of them is open, a
     step further in); a pick there switches the place here, as this page's own panel did */
  const social = useInSocial();
  const kids: SideLink[] = groups.flatMap((g) => (g.fold ? [{ ...g.links[0], id: g.id, label: g.label, icon: g.icon }, ...(g.links.some((l) => l.id === place) ? g.links.map((l) => ({ ...l, cls: 'sub' })) : [])] : g.links));
  useSocialKids(social ? { links: kids, cur, pick: (id) => onPick(groups.find((g) => g.fold && g.id === id)?.links[0].id ?? id) } : null);
  const rows = res?.rows ?? null;
  return (
    <div className="page cm-page">
      <div className="cm-top page-head">
        <h1>{t('social.communities.title')}<RefreshButton parts={['communities']} /></h1>
        <div className="page-find">
          <div className="cm-search">
            <IconSearch size={16} />
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('social.communities.find')} aria-label={t('social.communities.find')} maxLength={24} data-testid="cm-search" ref={findRef} />
          </div>
        </div>
      </div>
      <div className={social ? 'cm-in-social' : `store-layout${navOpen ? ' nav-open' : ''}`}>
        {!social && <SideBar name="cm" label={t('social.communities.title')} open={navOpen} onToggle={() => setNavOpen((v) => !v)} current={<>{curGroup.icon}<span>{curGroup.links.find((l) => l.id === place)?.label ?? curGroup.label}</span></>}>
          <SideNav name="cm" groups={groups} cur={cur} onPick={onPick} isOpen={(g) => folded[g.id] ?? (g.links.some((l) => l.id === place))} onFold={(g) => setFolded((f) => ({ ...f, [g.id]: !(f[g.id] ?? g.links.some((l) => l.id === place)) }))} />
        </SideBar>}
        <div className="store-main">
          {me !== undefined && !my?.community && my?.why !== 'kid' && (
            <div className="panel cm-intro" data-testid="cm-intro">
              <span className="cm-intro-t">{t('social.communities.what', { max: COMMUNITY_MAX })}</span>
              {canMake && <button type="button" className="btn sm primary" onClick={() => setMaking(true)} data-testid="cm-make">{t('social.communities.makeOne')}</button>}
              <button type="button" className="btn sm" onClick={() => (findRef.current?.focus(), findRef.current?.select())} data-testid="cm-find">{t('social.communities.findOne')}</button>
              {me && (my?.why === 'age' || my?.why === 'level') && <span className="muted small" data-testid="cm-make-later">{t('social.communities.makeLater', { level: CREATE_LEVEL })}</span>}
            </div>
          )}
          {me && my && !my.community && !!my.invites.length && (
            <div className="panel cm-invites" data-testid="cm-my-invites">
              {my.invites.map((i) => (
                <Link key={i.id} to={communityHref(i)} className="cm-invite-row">
                  <Emblem e={i.emblem} tag={i.tag} size={28} />
                  <span>{i.by ? t('social.communities.invitedBy', { name: i.name, by: i.by }) : t('social.communities.invited', { name: i.name })}</span>
                </Link>
              ))}
            </div>
          )}
          {err ? (
            <div className="panel cm-empty" data-testid="cm-error">
              <span>{t('social.communities.error')}</span>
              <button type="button" className="btn sm" onClick={() => setTries((n) => n + 1)} data-testid="cm-retry">{t('social.communities.retry')}</button>
            </div>
          ) : rows && !rows.length ? (
            <div className="panel cm-empty" data-testid="cm-empty">
              <span>{searching ? t('social.communities.noMatch', { q: term }) : place === 'featured' ? t('social.communities.none') : t('social.communities.noneHere')}</span>
              {!me && <Link to="/account" className="btn sm">{t('social.communities.signIn')}</Link>}
            </div>
          ) : (
            <>
              {!searching && place === 'featured' && <Featured rows={rows} />}
              <section className="cm-grid" data-testid="cm-list" aria-busy={!rows}>
                {(rows ?? Array.from({ length: 8 }, () => null)).slice(!searching && place === 'featured' ? 4 : 0).map((c, i) => (c ? <Card key={c.id} c={c} /> : <div key={i} className="cm-card skel" aria-hidden />))}
              </section>
              {!searching && place === 'featured' && rows && rows.length > 4 && <Link to={hrefOf('active')} className="cm-see-all" onClick={(e) => {
                if (!plainClick(e)) return;
                e.preventDefault();
                go('active');
              }}>{t('social.communities.seeAll')}</Link>}
            </>
          )}
          {me === null && <p className="muted small cm-out">{t('social.communities.signedOut')}</p>}
        </div>
      </div>
      {making && <CommunitySheet onClose={() => setMaking(false)} onDone={(id) => (setMaking(false), navigate(`/communities/${id}`))} />}
    </div>
  );
}

/* the most active ones this week: a hero and three beside it (real counts; boxes there before the answer) */
function Featured({ rows }: { rows: CommunityLite[] | null }) {
  const hero = rows?.[0] ?? null;
  const side = rows ? rows.slice(1, 4) : [null, null, null];
  return (
    /* (one community alone: the hero takes the whole row rather than leave the column empty) */
    <section className={`cm-feat${rows && rows.length < 2 ? ' one' : ''}`} data-testid="cm-featured">
      {hero ? (
        <Link to={communityHref(hero)} className="cm-hero" data-testid="cm-hero">
          <span className="cm-eyebrow">{hero.active ? t('social.communities.activeWeek', { n: hero.active }) : t('social.communities.newest')}</span>
          <span className="cm-hero-name"><Emblem e={hero.emblem} tag={hero.tag} size={56} /><span><b>{hero.name}</b> <span className="cm-hero-tag">[{hero.tag}]</span></span></span>
          {hero.about && <span className="cm-hero-about">{hero.about}</span>}
          <span className="cm-meta muted small">{[t('social.communities.membersShort', { n: hero.members }), modeLabel(hero.mode), langLabel(hero.lang), regionLabel(hero.region)].join(' · ')}</span>
        </Link>
      ) : (
        <div className="cm-hero skel" aria-hidden />
      )}
      {!(rows && rows.length < 2) && <div className="cm-side">
        {side.map((c, i) =>
          c ? (
            <Link key={c.id} to={communityHref(c)} className="cm-side-row">
              <Emblem e={c.emblem} tag={c.tag} size={36} />
              <span className="cm-side-t"><b>{c.name}</b><span className="muted small">[{c.tag}] · {t('social.communities.membersShort', { n: c.members })}</span></span>
            </Link>
          ) : rows ? null : (
            <div key={i} className="cm-side-row skel" aria-hidden />
          ),
        )}
      </div>}
    </section>
  );
}

function Card({ c }: { c: CommunityLite }) {
  return (
    <Link to={communityHref(c)} className="cm-card" data-testid="cm-card">
      <span className="cm-card-stage"><Emblem e={c.emblem} tag={c.tag} size={64} /></span>
      <b className="cm-card-name">{c.name}</b>
      <span className="cm-card-tag">[{c.tag}] · {modeLabel(c.mode)}</span>
      <span className="cm-card-about">{c.about || ' '}</span>
      <span className="cm-card-n muted small">{t('social.communities.membersShort', { n: c.members })}{c.active ? ` · ${t('social.communities.activeShort', { n: c.active })}` : ''}</span>
    </Link>
  );
}
