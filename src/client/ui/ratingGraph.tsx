/* Ranked on the profile: a rating-over-time line per ranked queue (one series, so no legend; tier lines behind it),
   with a hover crosshair and tooltip, and a strip of the last 20 ranked results. */
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { TIERS } from '../../shared/ranks';
import './ratingGraph.css';

/* at, game: left out for a viewer the player keeps their activity from (server/profileDays.ts): the graph goes by game
   number then */
export interface RatingPoint { at?: number; rating: number }
export interface RankedGame { game?: number; result: number; at?: number; d?: number }

/* drawn at the width it's shown, so the labels stay their real size on a phone */
const H = 170, PAD = { l: 40, r: 12, t: 12, b: 22 };
const day = (t: number) => new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' });

export function RatingGraph({ points, label }: { points: RatingPoint[]; label: string }) {
  const box = useRef<SVGSVGElement>(null);
  const fig = useRef<HTMLElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [W, setW] = useState(560);
  useLayoutEffect(() => {
    const el = fig.current;
    if (!el) return;
    const fit = () => setW(Math.max(260, Math.round(el.clientWidth)));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const g = useMemo(() => {
    const vals = points.map((p) => p.rating);
    let lo = Math.min(...vals), hi = Math.max(...vals);
    const pad = Math.max(15, (hi - lo) * 0.12);
    lo = Math.floor((lo - pad) / 25) * 25;
    hi = Math.ceil((hi + pad) / 25) * 25;
    const iw = W - PAD.l - PAD.r, ih = H - PAD.t - PAD.b;
    const x = (i: number) => PAD.l + (points.length === 1 ? iw / 2 : (i / (points.length - 1)) * iw);
    const y = (v: number) => PAD.t + ih - ((v - lo) / Math.max(1, hi - lo)) * ih;
    /* about four round ticks */
    const step = [25, 50, 100, 200, 250, 500].find((s) => (hi - lo) / s <= 4) ?? 1000;
    const ticks: number[] = [];
    for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) ticks.push(v);
    const tiers = TIERS.filter((t) => Number.isFinite(t.min) && t.min > lo && t.min < hi);
    const d = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p.rating).toFixed(1)}`).join(' ');
    return { lo, hi, x, y, ticks, tiers, d };
  }, [points, W]);
  if (!points.length) return null;
  const first = points[0], last = points[points.length - 1];
  const onMove = (e: React.PointerEvent) => {
    const r = box.current!.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    const iw = W - PAD.l - PAD.r;
    const i = Math.round(((px - PAD.l) / iw) * (points.length - 1));
    setHover(Math.max(0, Math.min(points.length - 1, i)));
  };
  const h = hover !== null ? points[hover] : null;
  const change = last.rating - first.rating;
  return (
    <figure className="rg" ref={fig}>
      <svg
        ref={box}
        className="rg-svg"
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`${label} rating over the last ${points.length} rated games: from ${first.rating} to ${last.rating}`}
        onPointerMove={onMove}
        onPointerLeave={() => setHover(null)}
      >
        {g.ticks.map((v) => (
          <g key={v}>
            <line className="rg-grid" x1={PAD.l} x2={W - PAD.r} y1={g.y(v)} y2={g.y(v)} />
            <text className="rg-tick" x={PAD.l - 6} y={g.y(v)} dy="0.32em" textAnchor="end">{v}</text>
          </g>
        ))}
        {g.tiers.map((t) => (
          <g key={t.id}>
            <line className="rg-tier" x1={PAD.l} x2={W - PAD.r} y1={g.y(t.min)} y2={g.y(t.min)} style={{ stroke: t.color }} />
            <text className="rg-tier-label" x={W - PAD.r - 2} y={g.y(t.min) - 3} textAnchor="end">{t.name}</text>
          </g>
        ))}
        <text className="rg-tick" x={PAD.l} y={H - 6}>{first.at !== undefined ? day(first.at) : '1'}</text>
        {points.length > 1 && <text className="rg-tick" x={W - PAD.r} y={H - 6} textAnchor="end">{last.at !== undefined ? day(last.at) : points.length}</text>}
        <path className="rg-line" d={g.d} />
        <circle className="rg-dot" cx={g.x(points.length - 1)} cy={g.y(last.rating)} r={4} />
        {h && hover !== null && (
          <g>
            <line className="rg-cross" x1={g.x(hover)} x2={g.x(hover)} y1={PAD.t} y2={H - PAD.b} />
            <circle className="rg-dot hover" cx={g.x(hover)} cy={g.y(h.rating)} r={4.5} />
          </g>
        )}
      </svg>
      {h && hover !== null && (
        <div className="rg-tip" style={{ left: `${(g.x(hover) / W) * 100}%` }}>
          <b>{h.rating}</b>
          <span>{h.at !== undefined ? day(h.at) : `#${hover + 1}`}</span>
        </div>
      )}
      <figcaption className="rg-cap">
        <span>Last {points.length} rated {points.length === 1 ? 'game' : 'games'}</span>
        <span className={change > 0 ? 'up' : change < 0 ? 'down' : ''}>{change > 0 ? '+' : ''}{change}</span>
      </figcaption>
    </figure>
  );
}

/* the last 20 ranked results, oldest on the left: W, L or T, with the rating change in the tooltip */
export function ResultStrip({ games }: { games: RankedGame[] }) {
  if (!games.length) return null;
  const list = [...games].reverse();
  const wins = games.filter((x) => x.result === 1).length, losses = games.filter((x) => x.result === -1).length;
  return (
    <div className="rs">
      <div className="rs-row" role="list" aria-label={`Last ${games.length} ranked games: ${wins} won, ${losses} lost`}>
        {list.map((x, i) => (
          <span key={x.game ?? `n${i}`} role="listitem" className={`rs-cell ${x.result === 1 ? 'w' : x.result === -1 ? 'l' : 't'}`} title={`${x.result === 1 ? 'Win' : x.result === -1 ? 'Loss' : 'Tie'}${x.d !== undefined ? `, ${x.d > 0 ? '+' : ''}${x.d}` : ''}${x.at !== undefined ? ` · ${day(x.at)}` : ''}`}>
            {x.result === 1 ? 'W' : x.result === -1 ? 'L' : 'T'}
          </span>
        ))}
      </div>
      <span className="rs-sum">{wins}–{losses}<span className="muted"> last {games.length}</span></span>
    </div>
  );
}
