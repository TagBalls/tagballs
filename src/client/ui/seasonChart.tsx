/* The season chart and the past seasons list (shared/rankedSeasonLive.ts, behind RANKED_SEASON_LIVE): the season rating
   after each ranked game this season as one line, by game number, the peak marked and named, the last point dotted;
   hover or touch a point for its game number and rating (a touched point stays until the next touch). Plain inline SVG drawn at the width it is shown (labels keep
   their size on a phone), colours from the site's own tokens, no library. Under it the finished seasons as a plain
   table: season, final, peak, rank. Used by the ranked page (pages/Ranked.tsx, your own) and the profile's ranked
   section (RankedSeasonCard: GET /api/ranked/user, the same read the ranked tile makes, so one request). */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { t } from '../../i18n/t/ranked';
import { t as tg } from '../../i18n/t/game';
import { rankedUser } from '../lib/rankedUser';
import { rankedTierInfo, shownTier } from '../../shared/rankedTiers';
import type { SeasonChart as Chart, SeasonPast } from '../../shared/rankedSeasonLive';
import { SC_H as H, SC_PAD as PAD, chartGeom } from '../lib/seasonChartGeom';
import './seasonChart.css';

const tierName = (id: string) => rankedTierInfo(id)?.name ?? id;
const tierColor = (id: string) => rankedTierInfo(id)?.color;

export function SeasonChart({ chart }: { chart: Chart }) {
  const fig = useRef<HTMLElement>(null);
  const box = useRef<SVGSVGElement>(null);
  const [W, setW] = useState(560);
  const [hover, setHover] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = fig.current;
    if (!el) return;
    const fit = () => setW(Math.max(240, Math.round(el.clientWidth)));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const g = useMemo(() => chartGeom(chart, W), [chart, W]);
  const n = chart.pts.length;
  if (!n) return null;
  const last = chart.first + n - 1;
  const hoverMove = hover === null ? undefined : g.moves.find((m) => m.i === hover);
  const onMove = (e: React.PointerEvent) => {
    const r = box.current!.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    setHover(Math.max(0, Math.min(n - 1, Math.round(((px - PAD.l) / g.iw) * (n - 1)))));
  };
  return (
    <figure className="sc" ref={fig} data-testid="season-chart" data-points={n} data-peak={chart.peak}>
      <svg ref={box} className="sc-svg" width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img"
        aria-label={t('ranked.scAria', { n: last, lo: Math.min(...chart.pts), hi: Math.max(...chart.pts), peak: chart.peak })}
        onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={(e) => e.pointerType === 'mouse' && setHover(null)}>
        {/* (the tier bands behind everything, each named at the right where it is tall enough: rank over time) */}
        {g.bands.map((b) => (
          <g key={b.id} data-testid="season-chart-band" data-tier={b.id}>
            <rect className="sc-band" x={PAD.l} width={g.iw} y={b.top} height={b.h} style={{ fill: b.color }} />
            {b.label !== null && <text className="sc-band-label" x={W - PAD.r - 4} y={b.label} dy="0.32em" textAnchor="end" style={{ fill: b.color }}>{b.name}</text>}
          </g>
        ))}
        {g.ticks.map((v) => (
          <g key={v}>
            <line className="sc-grid" x1={PAD.l} x2={W - PAD.r} y1={g.y(v)} y2={g.y(v)} />
            <text className="sc-tick" x={PAD.l - 6} y={g.y(v)} dy="0.32em" textAnchor="end">{t('ranked.num', { n: v })}</text>
          </g>
        ))}
        <text className="sc-tick" x={PAD.l} y={H - 5}>{t('ranked.scGame', { n: chart.first })}</text>
        {n > 1 && <text className="sc-tick" x={W - PAD.r} y={H - 5} textAnchor="end">{t('ranked.num', { n: last })}</text>}
        {n > 1 && <path className="sc-line" d={g.d} />}
        {/* (a promotion or a drop on the point where it happened: a triangle under it, up or down, in the new tier's colour;
            under, so it never meets the peak's name above its point) */}
        {g.moves.map((m) => {
          const cx = g.x(m.i), cy = g.y(chart.pts[m.i]), base = cy + (m.up ? 14 : 7), tip = cy + (m.up ? 7 : 14);
          return (
            <path key={m.i} className="sc-move" data-testid="season-chart-move" data-up={m.up ? '1' : '0'} style={{ fill: m.color }}
              d={`M${(cx - 5).toFixed(1)} ${base.toFixed(1)} L${(cx + 5).toFixed(1)} ${base.toFixed(1)} L${cx.toFixed(1)} ${tip.toFixed(1)} Z`}>
              <title>{m.up ? t('ranked.scUp', { tier: m.name }) : t('ranked.scDown', { tier: m.name })}</title>
            </path>
          );
        })}
        <circle className="sc-dot" cx={g.x(n - 1)} cy={g.y(chart.pts[n - 1])} r={4} />
        {g.peak && (
          <g data-testid="season-chart-peak">
            <circle className="sc-peak" cx={g.peak.x} cy={g.peak.y} r={5} />
            <text className="sc-peak-label" x={g.peak.x} y={g.peak.y - 9} textAnchor={g.peak.anchor}>{t('ranked.scPeak', { n: chart.peak })}</text>
          </g>
        )}
        {hover !== null && (
          <g>
            <line className="sc-cross" x1={g.x(hover)} x2={g.x(hover)} y1={PAD.t} y2={H - PAD.b} />
            <circle className="sc-dot" cx={g.x(hover)} cy={g.y(chart.pts[hover])} r={4.5} />
          </g>
        )}
      </svg>
      {hover !== null && (
        <div className="sc-tip" style={{ left: `${Math.max(12, Math.min(88, (g.x(hover) / W) * 100))}%` }} data-testid="season-chart-tip">
          <b>{t('ranked.num', { n: chart.pts[hover] })}</b>
          <span>{t('ranked.scGame', { n: chart.first + hover })}</span>
          {hoverMove && <span className="sc-tip-move" data-testid="season-chart-tip-move" style={{ color: hoverMove.color }}>{hoverMove.up ? t('ranked.scUp', { tier: hoverMove.name }) : t('ranked.scDown', { tier: hoverMove.name })}</span>}
        </div>
      )}
      <figcaption className="sc-cap" data-testid="season-chart-cap">{t('ranked.scCap', { n: last, peak: chart.peak })}</figcaption>
    </figure>
  );
}

/* the finished seasons, newest first: season, final, peak, rank */
export function SeasonsList({ rows }: { rows: readonly SeasonPast[] }) {
  if (!rows.length) return null;
  return (
    <table className="rk-board sc-past panel" data-testid="season-past">
      <thead><tr><th>{t('ranked.colSeason')}</th><th className="n">{t('ranked.colFinal')}</th><th className="n">{t('ranked.colPeak')}</th><th className="n">{t('ranked.colRank')}</th></tr></thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.season} data-testid="season-past-row">
            <td>{t('ranked.pastSeason', { n: r.season })}</td>
            <td className="n"><span className="sc-tier" style={{ color: tierColor(r.tier) }}>{tierName(r.tier)}</span> {t('ranked.num', { n: r.rating })}</td>
            <td className="n">{t('ranked.num', { n: r.peak })}</td>
            <td className="n">{t('ranked.pastRank', { n: r.place })}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/* the profile's ranked section: one line (season, rating now, peak), the chart, the finished seasons. Nothing while
   the player has neither a placed season nor a finished one. */
interface UserSeason { view: { season: number; shown: { placement: unknown } | { rating: number; tier: string; settling?: boolean } }; chart?: Chart | null; seasons?: SeasonPast[] }
export function RankedSeasonCard({ userId }: { userId: number }) {
  const [d, setD] = useState<UserSeason | null>(null);
  useEffect(() => {
    setD(null);
    rankedUser<UserSeason>(userId).then(setD).catch(() => {});
  }, [userId]);
  if (!d || (!d.chart?.pts.length && !d.seasons?.length)) return null;
  const sh = d.view.shown;
  return (
    <section className="sc-card" data-testid="season-card">
      {d.chart?.pts.length ? (<>
        <p className="sc-meta" data-testid="season-meta" title={'rating' in sh && !shownTier(sh) ? tg('game.rankedPanel.settlingHint') : undefined}>
          {'rating' in sh ? (shownTier(sh) ? t('ranked.scMeta', { n: d.view.season, tier: tierName(sh.tier), rating: sh.rating, peak: d.chart.peak }) : t('ranked.scMetaSettling', { n: d.view.season, rating: sh.rating, peak: d.chart.peak })) : t('ranked.pastSeason', { n: d.view.season })}
        </p>
        <div className="panel sc-panel"><SeasonChart chart={d.chart} /></div>
      </>) : null}
      {d.seasons?.length ? (<>
        <h3 className="sc-h">{t('ranked.pastTitle')}</h3>
        <SeasonsList rows={d.seasons} />
      </>) : null}
    </section>
  );
}
