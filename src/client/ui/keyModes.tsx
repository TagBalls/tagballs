import { fmtCount, fullCount } from '../../shared/compactCount';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../lib/api';
import { useMe } from '../lib/me';
import { navigate } from '../lib/router';
import { prefetchRoute } from '../lib/lazyPage';
import { playOrAsk } from './firstPlay';
import { playLine } from '../lib/playLine';
import { FEATURED_BONUS, featuredOn, type FeaturedId } from '../../shared/featured';
import { CAPTURE_LABEL, CAPTURE_LINE } from '../../shared/captureLive';
import { KNOCK_LIVE } from '../../shared/knockLive';
import { BOOST_LIVE } from '../../shared/boostLive';
import { IconPlay } from './icons';
import { FEATURED_FALLBACK, type FeaturedCourse } from '../../shared/courses';
import './keyModes.css';
import { Link } from './bits';
import { t as tc } from '../../i18n/t/home';

/* The cards' pictures at the sizes they show (perf #15: 768 and 960 px files shown about 280 px wide): card sizes made
   by scripts/card-images.mjs into public/img/card, the full file for what's left; the browser picks by the card's width
   (four in a row from 1200 px, two below, one on a phone, ./keyModes.css and pages/home.css). */
const CARD_SET: Record<string, [string, number][]> = {
};
const CARD_SIZES = '(min-width: 1200px) 300px, (min-width: 421px) 50vw, 100vw';
function CardArt({ src }: { src: string }) {
  const set = CARD_SET[src];
  return (
    <span className="km-art" aria-hidden>
      <img src={src} srcSet={set?.map(([u, w]) => `${u} ${w}w`).join(', ')} sizes={set ? CARD_SIZES : undefined} alt="" width={384} height={216} loading="lazy" decoding="async" />
    </span>
  );
}

type KeyModeId = 'ctf' | 'gravity' | 'egg';
const KEY_MODES: { id: KeyModeId; title: string; line: string; art: string; queues: string[]; featured: FeaturedId[] }[] = [
  /* (one line for two-flag and one-flag maps, shared/captureLive.ts; 'nf' counts a room from before the merge) */
  { id: 'ctf', title: CAPTURE_LABEL, line: CAPTURE_LINE, art: '/img/plain.svg', queues: ['ctf', 'nf'], featured: ['classic', 'nf'] },
  { id: 'gravity', title: 'Gravity games', line: 'Side-view maps with jumps, boosts and loops.', art: '/img/plain.svg', queues: ['gravity'], featured: ['gravity'] },
  { id: 'egg', title: 'Eggball', line: 'Carry or throw the egg into your color\'s end zone.', art: '/img/plain.svg', queues: ['egg', 'egg6'], featured: ['egg'] },
];

/* the Quick Play line a card joins */
const keyQueue = (id: KeyModeId) => id;

const playKey = (id: KeyModeId, me: Parameters<typeof playOrAsk>[1]) => playOrAsk(() => playLine(keyQueue(id)), me);

const bonus = `+${Math.round(FEATURED_BONUS * 100)}% XP today`;

/* `prefix`: the page, for the test ids (home-…, games-…) */
/* `popular`: the card most played by people this week (server/sitestats.ts popularLine), tagged "Popular"; none, none */
/* `quiet`: every card's Play cue plain (Home, where Play now above the cards is the one primary button) */
export function KeyModes({ counts, prefix, compact, popular, quiet, course, noBonus }: { counts?: Partial<Record<string, number>>; prefix: 'home' | 'games'; compact?: boolean; popular?: string | null; quiet?: boolean; course?: FeaturedCourse; noBonus?: boolean }) {
  const me = useMe();
  const feat = noBonus ? undefined : featuredOn()?.id;
  const n = (qs: string[]) => qs.reduce((a, q) => a + (counts?.[q] ?? 0), 0);
  const feature = course ?? FEATURED_FALLBACK;
  const courseTo = `/course/${encodeURIComponent(feature.id)}`;
  return (
    <div className={`key-modes${compact ? ' compact' : ''}`} data-testid={`${prefix}-keys`}>
      {KEY_MODES.map((k, i) => {
        const now = n(k.queues);
        const card = (
          <button
            key={k.id}
            type="button"
            className={`km-card km-${k.id}${i === 0 && !quiet ? ' first' : ''}`}
            data-testid={`${prefix}-key-${k.id}`}
            aria-label={k.id === 'gravity' ? `Play ${feature.name}` : `Play ${k.title}`}
            onPointerEnter={() => prefetchRoute(k.id === 'gravity' ? courseTo : '/play')}
            onFocus={() => prefetchRoute(k.id === 'gravity' ? courseTo : '/play')}
            onClick={() => (k.id === 'gravity' ? navigate(courseTo) : playKey(k.id, me))}
          >
            <CardArt src={k.art} />
            {popular === k.id && <PopularTag prefix={prefix} />}
            <span className="km-body">
              <span className="km-title">{k.title}</span>
              <span className="km-line">{k.line}</span>
              <span className="km-foot">
                <span className="km-play" data-testid={`${prefix}-play-${k.id}`}><IconPlay size={13} />Play{k.id === 'gravity' && <span className="km-course" data-testid={`${prefix}-course`}>{feature.name}</span>}</span>
                {now > 0 && <span className="km-now" title={`${fullCount(now)} playing now`}><i />{fmtCount(now)} playing</span>}
                {feat && k.featured.includes(feat) && <span className="km-bonus" data-testid={`${prefix}-featured`}>{bonus}</span>}
              </span>
            </span>
          </button>
        );
        /* gravity: every course one click away (pages/Courses.tsx), a link under the card */
        return k.id === 'gravity' ? (
          <div key={k.id} className="km-wrap">
            {card}
            <Link to="/courses" className="km-courses" data-testid={`${prefix}-courses`}>{tc('home.courses.allCourses')}</Link>
          </div>
        ) : card;
      })}
      <MiniCard prefix={prefix} count={n(['mini', 'boost', 'duel', 'ofm', 'knock', 'hang'])} sunday={feat === 'sunday'} popular={popular === 'mini'} />
    </div>
  );
}

/* Mini-games: the whole card opens the list of everything else */
/* "Popular": in the card's art corner, so it moves nothing whether it shows or not */
function PopularTag({ prefix }: { prefix: string }) {
  return <span className="km-popular" role="img" aria-label="Most played this week" data-testid={`${prefix}-popular`}>Popular</span>;
}

function MiniCard({ prefix, count, sunday, popular }: { prefix: 'home' | 'games'; count: number; sunday: boolean; popular?: boolean }) {
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState<{ top: number; left: number; width: number } | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (!open) return;
    const shut = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    const away = () => setOpen(false);
    window.addEventListener('keydown', shut);
    window.addEventListener('resize', away);
    requestAnimationFrame(() => document.querySelector<HTMLElement>('.km-menu [role="menuitem"]')?.focus());
    return () => {
      window.removeEventListener('keydown', shut);
      window.removeEventListener('resize', away);
    };
  }, [open]);
  /* (straight in, as before: the tutorial offer is the key games' and the Play button's) */
  const quick = (mode: string) => playLine(mode);
  /* Hangout (shared/maps/hangout.ts): straight into a listed Hangout room, one with space or a new one */
  const hangout = async () => {
    try {
      const { code } = await api<{ code: string }>('/hangout', { method: 'POST', body: {} });
      navigate(`/g/${code}`);
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const item = (id: string, label: string, go: (() => void) | string, note?: string) => typeof go === 'string' ? (
    <Link key={id} to={go} className="km-item" role="menuitem" data-testid={`${prefix}-${id}`} onClick={() => setOpen(false)}>
      <span>{label}</span>
      {note && <span className="muted small">{note}</span>}
    </Link>
  ) : (
    <button key={id} type="button" className="km-item" role="menuitem" data-testid={`${prefix}-${id}`} onClick={() => { setOpen(false); go(); }}>
      <span>{label}</span>
      {note && <span className="muted small">{note}</span>}
    </button>
  );
  return (
    <>
      <button
        type="button"
        className={`km-card km-mini${open ? ' on' : ''}`}
        data-testid={`${prefix}-key-mini`}
        aria-haspopup="menu"
        aria-expanded={open}
        onPointerEnter={() => prefetchRoute('/play')}
        onFocus={() => prefetchRoute('/play')}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const width = Math.min(Math.max(r.width, 260), innerWidth - 16);
          setAt({ top: Math.min(r.bottom + 6, innerHeight - 420), left: Math.max(8, Math.min(r.left, innerWidth - width - 8)), width });
          setOpen((v) => !v);
        }}
      >
        <CardArt src="/img/plain.svg" />
        {popular && <PopularTag prefix={prefix} />}
        <span className="km-body">
          <span className="km-title">Mini-games</span>
          <span className="km-line">Boostball, Duel, Party and more.</span>
          <span className="km-foot">
            <span className="km-play ghost" data-testid={`${prefix}-more`}>Pick one</span>
            {count > 0 && <span className="km-now" title={`${fullCount(count)} playing now`}><i />{fmtCount(count)} playing</span>}
            {sunday && <span className="km-bonus">{bonus}</span>}
          </span>
        </span>
      </button>
      {err && <p className="form-err small">{err}</p>}
      {open && at && createPortal(
        <>
          <div className="km-scrim" onPointerDown={() => setOpen(false)} />
          <div className="km-menu" role="menu" aria-label="Mini-games" style={{ top: Math.max(8, at.top), left: at.left, width: at.width }} data-testid={`${prefix}-mini-list`}>
            {item('party', 'Party', () => quick('mini'), 'a new one each game')}
            {BOOST_LIVE && item('boost', 'Boostball', () => quick('boost'))}
            {item('duel', 'Duel', () => quick('duel'), '1 v 1')}
            {item('ofm', 'OFM', () => quick('ofm'), 'hold the flag')}
            {item('egg6', 'Ranked Eggball', () => quick('egg6'), '6 v 6')}
            {KNOCK_LIVE && item('knock', 'Knockout', () => quick('knock'))}
            {item('hangout', 'Hangout', () => void hangout(), 'no score')}
            {item('today', 'Today', '/daily', 'the daily maps')}
            {/* (off: shared/endlessLive.ts) */}
            
            {item('minis', 'All mini-games', '/minis', 'every one')}
          </div>
        </>,
        document.body,
      )}
    </>
  );
}
