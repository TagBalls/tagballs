import { useEffect, useMemo, useState } from 'react';
import type { MapDef } from '../../shared/map';
import { columnsOf, type AdventureDef } from '../../shared/adventure';
import type { CourseLevel } from '../../shared/courses';
import { t } from '../../i18n/t/adventure';
import { levelName } from '../ui/levelMark';
import { MapPreview } from '../ui/MapPreview';
import { LookBall } from '../ui/lookBall';
import { getSettings } from '../lib/settings';
import { loadStage, type AdvNode } from '../lib/adventureRun';

export type MapGraph = { start: number; goal: number; nodes: AdvNode[]; links: [number, number][] };
type MapRun = { route: number[]; open: number[]; on: boolean } | null;
type NodeState = 'done' | 'open' | 'locked' | 'gone' | 'off' | 'edit';

/* row height (desktop) and column height (phone), px */
const ROW_H = 118, COL_H = 112, PAD = 6;

/* each node's state for a run (none: only the Start is open) */
function nodeStates(g: MapGraph, run: MapRun): Map<number, NodeState> {
  const route = run?.route ?? [];
  const open = new Set(run ? (run.on ? run.open : []) : [g.start]);
  const done = new Set(route);
  /* still reachable from the last course cleared: the rest is off your route */
  const reach = new Set<number>();
  if (route.length) {
    const q = [route[route.length - 1]];
    while (q.length) {
      const a = q.pop()!;
      for (const [x, y] of g.links) if (x === a && !reach.has(y)) (reach.add(y), q.push(y));
    }
  }
  const out = new Map<number, NodeState>();
  for (const n of g.nodes) {
    out.set(n.n, done.has(n.n) ? 'done' : n.off ? 'off' : open.has(n.n) ? 'open' : route.length && !reach.has(n.n) ? 'gone' : 'locked');
  }
  return out;
}

const PIC = 192, COVER = { w: PIC, h: PIC };
function Pic({ node }: { node: AdvNode }) {
  const [def, setDef] = useState<MapDef | null>(null);
  useEffect(() => {
    /* (a course just added in the editor has no stage yet: an empty circle until it is saved) */
    if (node.off || !node.stage) return;
    let on = true;
    loadStage(node.stage).then((d) => on && setDef(d), () => {});
    return () => void (on = false);
  }, [node.stage, node.off]);
  /* (framed as a 192 px picture and drawn in the 64 px circle: at 64 px the cover's tile size, at least 6 px, showed a
     few tiles of empty floor, so every circle looked blank) */
  return <span className="am-pic">{def && <MapPreview def={def} maxW={PIC} maxH={PIC} cover={COVER} />}</span>;
}

/* `edit`: the maker's editor (pages/AdventureEdit.tsx): every course a button that selects it, `sel` ringed */
export function AdventureMap({ g, run, onPick, skin, edit, sel }: { g: MapGraph; run: MapRun; onPick?: (n: number) => void; skin?: string; edit?: boolean; sel?: number | null }) {
  const cols = useMemo(() => columnsOf({ ...g, hearts: 1, nodes: g.nodes.map((x) => ({ n: x.n, map: '', v: 0, row: x.row })) } as AdventureDef), [g]);
  const st = useMemo(() => (edit ? new Map<number, NodeState>(g.nodes.map((x) => [x.n, x.off ? 'off' : 'edit'])) : nodeStates(g, run)), [g, run, edit]);
  const rows = Math.max(1, ...cols.map((c) => c.length));
  const C = cols.length;
  /* where each node sits: desktop x in % of the width, y in px; phone x in %, y in px */
  const at = new Map<number, { x: number; y: number; vx: number; vy: number }>();
  const col = new Map<number, number>();
  cols.forEach((c, i) => c.forEach((n, j) => {
    const off = j - (c.length - 1) / 2;
    col.set(n, i);
    /* (y and vy: the picture's centre; a node's box starts 32 px above it) */
    at.set(n, { x: ((i + 0.5) / C) * 100, y: PAD + (rows / 2 + off - 0.5) * ROW_H + 40, vx: 50 + (off * 100) / rows, vy: PAD + i * COL_H + 40 });
  }));
  /* (room above the courses, on a desktop, for paths that skip a column) */
  const bow = g.links.some(([a, b]) => Math.abs((col.get(b) ?? 0) - (col.get(a) ?? 0)) > 1) ? 40 : 0;
  if (bow) for (const p of at.values()) p.y += bow;
  const H = rows * ROW_H + PAD * 2 + bow, VH = C * COL_H + PAD * 2;
  const route = run?.route ?? [];
  const onRoute = new Set(route.slice(1).map((b, i) => `${route[i]}>${b}`));
  const here = route.length ? route[route.length - 1] : null;
  const s = getSettings();
  const plain = s.quality === 'low' || s.reduceEffects;
  /* (the lines meet the pictures' centres) */
  const line = (vert: boolean) => g.links.map(([a, b]) => {
    const p = at.get(a), q = at.get(b);
    if (!p || !q) return null;
    const k = `${a}>${b}`;
    const cls = onRoute.has(k) ? 'am-l route' : st.get(b) === 'gone' || st.get(a) === 'gone' ? 'am-l gone' : 'am-l';
    /* (a path that skips a column bows out, so it never runs under the courses between) */
    const skip = Math.abs((col.get(b) ?? 0) - (col.get(a) ?? 0)) > 1;
    const [x1, y1, x2, y2] = vert ? [p.vx, p.vy, q.vx, q.vy] : [p.x, p.y, q.x, q.y];
    if (!skip) return <line key={k} className={cls} x1={x1} y1={y1} x2={x2} y2={y2} vectorEffect="non-scaling-stroke" />;
    const d = vert ? `M${x1} ${y1} Q${Math.min(97, Math.max(x1, x2) + 30)} ${(y1 + y2) / 2} ${x2} ${y2}` : `M${x1} ${y1} Q${(x1 + x2) / 2} ${Math.min(y1, y2) - 2 * bow - 8} ${x2} ${y2}`;
    return <path key={k} className={cls} d={d} fill="none" vectorEffect="non-scaling-stroke" />;
  });
  const word = (n: AdvNode) => (n.n === g.start ? t('adventure.start') : n.n === g.goal ? t('adventure.goal') : typeof n.level === 'number' ? levelName(n.level as CourseLevel) : '');
  const label = (n: AdvNode, s: NodeState) => [n.name ?? t('adventure.course'), word(n), s === 'edit' ? '' : s === 'done' ? t('adventure.cleared') : s === 'open' ? t('adventure.open') : s === 'off' ? t('adventure.off') : t('adventure.locked'), n.n === here ? t('adventure.here') : ''].filter(Boolean).join(', ');
  /* (keyboard: the open courses first in the tab order, in column order; the rest are not buttons) */
  return (
    <div className="am" role="group" aria-label={t('adventure.map')} data-testid="adv-map" style={{ ['--h' as string]: `${H}px`, ['--vh' as string]: `${VH}px` }}>
      <svg className="am-lines am-h" viewBox={`0 0 100 ${H}`} preserveAspectRatio="none" aria-hidden="true">{line(false)}</svg>
      <svg className="am-lines am-v" viewBox={`0 0 100 ${VH}`} preserveAspectRatio="none" aria-hidden="true">{line(true)}</svg>
      {cols.flat().map((n) => {
        const node = g.nodes.find((x) => x.n === n);
        const p = at.get(n);
        if (!node || !p) return null;
        const s = st.get(n)!;
        const open = (s === 'open' || !!edit) && !!onPick;
        const style = { ['--x' as string]: `${p.x}%`, ['--y' as string]: `${p.y - 32}px`, ['--vx' as string]: `${p.vx}%`, ['--vy' as string]: `${p.vy - 32}px` };
        const body = (
          <>
            <Pic node={node} />
            {s === 'done' && <span className="am-tick" aria-hidden="true">✓</span>}
            {n === here && (plain ? <span className="am-ball am-dot" aria-hidden="true" /> : <span className="am-ball" aria-hidden="true"><LookBall skin={skin} size={30} /></span>)}
            <span className="am-name">{node.name ?? t('adventure.course')}</span>
            <span className="am-word">{word(node)}</span>
          </>
        );
        return open
          ? <button key={n} type="button" className={`am-n ${s}${edit && sel === n ? ' sel' : ''}`} style={style} data-testid={`adv-node-${n}`} data-state={s} aria-label={label(node, s)} aria-pressed={edit ? sel === n : undefined} onClick={() => onPick!(n)}>{body}</button>
          : <div key={n} className={`am-n ${s}`} style={style} data-testid={`adv-node-${n}`} data-state={s} role="img" aria-label={label(node, s)}>{body}</div>;
      })}
    </div>
  );
}
