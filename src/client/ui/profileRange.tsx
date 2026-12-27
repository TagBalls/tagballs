/* The profile's Overview tiles with a switch (today, this week, this month, this season, all time) and the last 30 days
   as bars, games a day (the Stats tab shows the same periods as columns of one table, ui/ProfileStats.tsx, with these
   bars under it) (shared/profileDays.ts, server/profileDays.ts). On your own profile Played and the bars count
   every game you played, in your time zone; others get saved games in UTC days (`utc`). The other tiles count saved
   games, as the all-time tiles always have. The block keeps its height on
   every range: an empty range covers the tiles instead of removing them. */
import { useState } from 'react';
import './profileRange.styles.css';
import { t } from '../../i18n/t/account';
import { getLang } from '../../i18n/core';
import { fmtDuration } from './bits';
import { STRIP_DAYS, type ProfileDaysOut } from '../../shared/profileDays';
import type { PlayPair } from '../../shared/playTime';

type Range = 'today' | 'week' | 'month' | 'season' | 'all';
/* (literal keys: the catalog's types and i18n-lint read them) */
export const periodLabel = (r: Range) =>
  r === 'today' ? t('account.profilePlayTime.today') : r === 'week' ? t('account.profilePlayTime.week') : r === 'month' ? t('account.profilePlayTime.month') : r === 'season' ? t('account.profilePlayTime.season') : t('account.profilePlayTime.all');
const none = (r: Range) =>
  r === 'today' ? t('account.profileDays.noneToday') : r === 'week' ? t('account.profileDays.noneWeek') : r === 'month' ? t('account.profileDays.noneMonth') : t('account.profileDays.noneSeason');

export const hm = (secs: number) => {
  const m = Math.floor(Math.max(0, secs) / 60);
  return m >= 60 ? t('account.profilePlayTime.hm', { h: Math.floor(m / 60).toLocaleString(), m: m % 60 }) : t('account.profilePlayTime.m', { m });
};
/* a day number as its date (day numbers are dates at UTC midnight) */
const dateOf = (day: number, o: Intl.DateTimeFormatOptions) => new Date(day * 864e5).toLocaleDateString(getLang(), { timeZone: 'UTC', ...o });

export function ProfileRange({ totals, days }: { totals: Record<string, number>; days?: ProfileDaysOut }) {
  const open = days && !('hidden' in days) ? days : null;
  const ranges: Range[] = open ? ['today', 'week', 'month', ...(open.saved.season ? (['season'] as const) : []), 'all'] : ['all'];
  const [pick, setPick] = useState<Range>('all');
  const range: Range = ranges.includes(pick) ? pick : 'all';
  const s: Record<string, number> = range === 'all' || !open ? totals : (open.saved[range] as unknown as Record<string, number>);
  /* (hidden: no play pairs; Played all time is the totals' own) */
  const play: PlayPair | null = !open ? null : range === 'all' ? open.play.all : open.play[range]!;
  const empty = range !== 'all' && !s.games && !(play?.[1] ?? 0);
  const winRate = s.games ? Math.round((s.wins / s.games) * 100) : 0;
  const tiles: [string, string | number, boolean?][] = [
    ['Games', s.games], ['Win rate', `${winRate}%`, true], ['Captures', s.captures, true], ['Grabs', s.grabs], ['Tags', s.tags], ['Returns', s.returns],
    ['Hold', fmtDuration(s.hold)], ['Prevent', fmtDuration(s.prevent)], ['Pops', s.pops], ['Powerups', s.powerups], ['Bombs', s.bombs],
    ['Played', play ? hm(play[0]) : fmtDuration(s.play)],
  ];
  return (
    <div className="profile-range" data-testid="profile-range" data-range={range}>
      <div className="section-head">
        <div><span className="eyebrow">Totals</span><h2>Stats</h2></div>
        {ranges.length > 1 && (
          <div className="seg profile-range-seg" role="radiogroup" aria-label={t('account.profileDays.label')}>
            {ranges.map((r) => <button key={r} type="button" role="radio" aria-checked={r === range} className={r === range ? 'on' : ''} data-range={r} onClick={() => setPick(r)}>{periodLabel(r)}</button>)}
          </div>
        )}
      </div>
      <div className="profile-range-tiles">
        <div className="stat-tiles" aria-hidden={empty || undefined} style={empty ? { visibility: 'hidden' } : undefined}>
          {tiles.map(([k, v, hl]) => (
            <div key={k} className={`panel stat-tile${hl ? ' hl' : ''}`} data-tile={k}><span className="v">{v}</span><span className="k">{k}</span></div>
          ))}
        </div>
        {empty && <div className="panel profile-range-empty" data-testid="profile-range-empty">{none(range)}</div>}
      </div>
      {open ? <Strip strip={open.strip} since={open.since} utc={!!open.utc} /> : days && <p className="muted small profile-range-note" data-testid="profile-days-private">{t('account.profileDays.private')}</p>}
    </div>
  );
}

export function Strip({ strip, since, utc }: { strip: { end: number; g: number[]; s: number[] }; since: number; utc: boolean }) {
  const max = Math.max(1, ...strip.g);
  const total = strip.g.reduce((a, b) => a + b, 0);
  const first = strip.end - STRIP_DAYS + 1;
  return (
    <div className="panel profile-strip" data-testid="profile-strip">
      <div className="profile-strip-head">
        <span>{t('account.profileDays.strip')}</span>
        <span className="muted">{total ? t('account.profilePlayTime.games', { n: total }) : t('account.profileDays.stripNone')}</span>
      </div>
      <div className="profile-strip-bars">
        {strip.g.map((n, i) => {
          const tip = `${dateOf(first + i, { weekday: 'short', month: 'short', day: 'numeric' })}: ${t('account.profilePlayTime.games', { n })}${n ? `, ${hm(strip.s[i])}` : ''}`;
          return (
            <span key={i} className={`profile-strip-bar${n ? '' : ' zero'}${i === strip.g.length - 1 ? ' today' : ''}`} title={tip} aria-label={tip} data-games={n}>
              <i style={{ height: n ? `${Math.max(8, Math.round((n / max) * 100))}%` : undefined }} />
            </span>
          );
        })}
      </div>
      <p className="muted small profile-range-note" data-testid="profile-days-note">{utc ? t('account.profileDays.noteUtc') : t('account.profileDays.note', { date: dateOf(since, { day: 'numeric', month: 'short', year: 'numeric' }) })}</p>
    </div>
  );
}
