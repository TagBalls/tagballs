/* The play style card on the profile (shared/playStyle.ts): a six-sided chart of where a player stands against every
   player in ranked games, Overall or one ranked mode at a time, with an archetype from the best sides. */
import { useState } from 'react';
import './playStyle.css';
import { STYLE_AXES, STYLE_VIEWS, archetypeOf, styleViewLabel, type StyleCard, type StyleView, type StyleViewCard } from '../../shared/playStyle';

const W = 360, H = 262, CX = W / 2, CY = H / 2, R = 88;
const at = (i: number, r: number): [number, number] => {
  const t = -Math.PI / 2 + (i * Math.PI) / 3;
  return [CX + r * Math.cos(t), CY + r * Math.sin(t)];
};
const ring = (f: number) => Array.from({ length: 6 }, (_, i) => at(i, R * f).map((n) => n.toFixed(1)).join(',')).join(' ');

function Radar({ view, card }: { view: StyleView; card: StyleViewCard }) {
  const axes = STYLE_AXES[view];
  const s = card.s;
  const shape = s ? axes.map((_, i) => at(i, (R * Math.max(0, Math.min(100, s[i] ?? 0))) / 100)) : null;
  return (
    <svg className="pstyle-radar" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={s ? `Play style: ${axes.map((x, i) => `${x.label} ${s[i] ?? 'none'}`).join(', ')}` : 'Play style: not enough ranked games yet'}>
      {[0.25, 0.5, 0.75, 1].map((f) => <polygon key={f} className={`pstyle-ring${f === 1 ? ' outer' : ''}`} points={ring(f)} />)}
      {axes.map((_, i) => {
        const [x, y] = at(i, R);
        return <line key={i} className="pstyle-spoke" x1={CX} y1={CY} x2={x.toFixed(1)} y2={y.toFixed(1)} />;
      })}
      {shape && <polygon className="pstyle-shape" points={shape.map((p) => p.map((n) => n.toFixed(1)).join(',')).join(' ')} />}
      {shape?.map(([x, y], i) => <circle key={i} className="pstyle-dot" cx={x.toFixed(1)} cy={y.toFixed(1)} r={3.2} />)}
      {axes.map((x, i) => {
        const [lx, ly] = at(i, R + 16);
        const side = Math.abs(lx - CX) < 2 ? 'middle' : lx > CX ? 'start' : 'end';
        const dy = Math.abs(lx - CX) < 2 ? (ly < CY ? -2 : 12) : 4;
        const raw = card.r[i];
        const v = s ? s[i] : null;
        return (
          <text key={x.key} className="pstyle-label" x={lx.toFixed(1)} y={(ly + dy).toFixed(1)} textAnchor={side} data-axis={x.key}>
            <title>{`${x.tip}${raw !== null && raw !== undefined ? `: ${x.show(raw)}` : ''}`}</title>
            <tspan className="k">{x.label}</tspan>
            {s && <tspan className="v" dx={6}>{v ?? '–'}</tspan>}
          </text>
        );
      })}
    </svg>
  );
}

export function PlayStyleCard({ card, mine }: { card: StyleCard; mine: boolean }) {
  const views = STYLE_VIEWS.filter((v) => card.views[v]);
  const [pick, setPick] = useState<StyleView>('all');
  const view = views.includes(pick) ? pick : views[0];
  const c = view && card.views[view];
  if (!view || !c) return null;
  const { type, best } = c.s ? archetypeOf(view, c.s) : { type: null, best: [] as string[] };
  const who = mine ? 'your' : 'their';
  return (
    <section className="panel pstyle" data-testid="play-style" data-view={view}>
      <div className="pstyle-head">
        <h3>Play style</h3>
        {views.length > 1 && (
          <div className="seg wrap" role="tablist" aria-label="Mode">
            {views.map((v) => <button key={v} type="button" role="tab" aria-selected={v === view} className={v === view ? 'on' : ''} onClick={() => setPick(v)} data-view={v}>{styleViewLabel(v)}</button>)}
          </div>
        )}
      </div>
      <div className={`pstyle-body${c.s ? '' : ' pstyle-wait'}`}>
        <Radar view={view} card={c} />
        <div className="pstyle-side">
          {c.s ? (
            <>
              {type && <span className="pill gold pstyle-type" data-testid="play-style-type">{type}</span>}
              {best.length > 0 && <p className="pstyle-best">Best: {best.join(' and ')}.</p>}
              <p className="muted small pstyle-note">Each side is {who} rank against players with {card.min}+ ranked games. 100 is the top.</p>
            </>
          ) : (
            <>
              <p className="pstyle-best" data-testid="play-style-empty">{c.games < card.min ? 'Not enough ranked games yet' : 'Not enough ranked players yet'}</p>
              {c.games < card.min && <p className="muted small pstyle-note">{c.games} of {card.min} played</p>}
            </>
          )}
        </div>
      </div>
    </section>
  );
}
