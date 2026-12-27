/* The inspector's settings for the turned pieces (shared/simData/pieces.ts): a fan's, spring's and cannon's way (pieceOpts
   dir, eighths of a turn from → clockwise; 6, up, is the default and left unsaved, as clicking the tile round does), a
   loop's size, and the controls that wait for the next server update (editor/piecesNext.ts). Each pick is one map
   change, so it is one undo step and goes to co-editors like any other edit. R (Turn) turns a picked piece a quarter. */
import type { MapDef } from '../../shared/map';
import { CANNON_CHAR, FAN_CHAR, LOOP_BOOST_CHAR, LOOP_PLAIN_CHAR, LOOP_SIZES, PIECE, SPRING_CHAR, setPieceOpt } from '../../shared/simData/pieces';
import { FAN_PUSHES } from '../../shared/objects';
import { t as te } from '../../i18n/t/editor';
import type { P } from './ops';
import { Seg } from './inspector';
import './pieceDir.css';

const DIR_CHARS = CANNON_CHAR + SPRING_CHAR + FAN_CHAR;
const LOOP_CHARS = LOOP_BOOST_CHAR + LOOP_PLAIN_CHAR;
const ONEWAY_CHARS = 'NSEWHLMC';
/* the pieces this file gives settings (the inspector shows them right after one is painted) */
export const turnedPiece = (c: string | undefined) => !!c && (DIR_CHARS.includes(c) || LOOP_CHARS.includes(c));

/* the eight ways, clockwise from up */
const WAYS: [number, string][] = [[6, '↑'], [7, '↗'], [0, '→'], [1, '↘'], [2, '↓'], [3, '↙'], [4, '←'], [5, '↖']];
/* (each key written out: the i18n checks read them) */
const wayTips = (): Record<number, string> => ({ 6: te('editor.hints.dirUp'), 7: te('editor.hints.dirUpRight'), 0: te('editor.hints.dirRight'), 1: te('editor.hints.dirDownRight'), 2: te('editor.hints.dirDown'), 3: te('editor.hints.dirDownLeft'), 4: te('editor.hints.dirLeft'), 5: te('editor.hints.dirUpLeft') });
const dirOf = (def: Pick<MapDef, 'pieceOpts'>, q: P) => {
  const d = def.pieceOpts?.[`${q[0]},${q[1]}`]?.dir;
  return Number.isInteger(d) && d! >= 0 && d! < 8 ? d! : 6;
};
const common = (vals: number[]) => (vals.length && vals.every((v) => v === vals[0]) ? vals[0] : null);
const str = (v: number | null) => (v === null ? '' : String(v));

function DirSeg({ def, cells, onChange }: { def: MapDef; cells: P[]; onChange(next: MapDef): void }) {
  const way = common(cells.map((q) => dirOf(def, q)));
  const tips = wayTips();
  return (
    <div className="tbe-insp-seg wide tbe-dir8" role="radiogroup" aria-label={te('editor.piece.way')}>
      {WAYS.map(([v, a]) => (
        <button key={v} role="radio" aria-checked={way === v} className={way === v ? 'on' : ''} data-dir={v} aria-label={tips[v]} data-tip={tips[v]} onClick={() => way !== v && onChange(setPieceOpt(def, cells, { dir: v === 6 ? undefined : v }))}>{a}</button>
      ))}
    </div>
  );
}

export function TurnedPieceSettings({ def, cells, onChange }: { def: MapDef; cells: P[]; onChange(next: MapDef): void }) {
  const ch = (q: P) => def.tiles[q[1]]?.[q[0]];
  const fans = cells.filter((q) => ch(q) === FAN_CHAR), springs = cells.filter((q) => ch(q) === SPRING_CHAR), cannons = cells.filter((q) => ch(q) === CANNON_CHAR);
  const loops = cells.filter((q) => LOOP_CHARS.includes(ch(q) ?? '-'));
  const oneways: P[] = [];
  const o = (q: P) => def.pieceOpts?.[`${q[0]},${q[1]}`];
  const push = common(fans.map((q) => (typeof o(q)?.k === 'number' ? FAN_PUSHES.reduce((b, x) => (Math.abs(x - o(q)!.k!) < Math.abs(b - o(q)!.k!) ? x : b), FAN_PUSHES[0] as number) : 1)));
  const reach = common(fans.map((q) => o(q)?.len ?? PIECE.fanReach));
  const size = common(loops.map((q) => o(q)?.size ?? LOOP_SIZES[0]));
  const team = common(oneways.map((q) => def.tileTeam?.[`${q[0]},${q[1]}`] ?? 0));
  return (
    <>
      {fans.length > 0 && (
        <div className="tbe-insp-block" data-testid="piece-fan">
          <h4>{te('editor.piece.blows')}</h4>
          <DirSeg def={def} cells={fans} onChange={onChange} />
          
        </div>
      )}
      {springs.length > 0 && (
        <div className="tbe-insp-block" data-testid="piece-spring-way">
          <h4>{te('editor.piece.launches')}</h4>
          <DirSeg def={def} cells={springs} onChange={onChange} />
        </div>
      )}
      {cannons.length > 0 && (
        <div className="tbe-insp-block" data-testid="piece-cannon">
          <h4>{te('editor.piece.aim')}</h4>
          <DirSeg def={def} cells={cannons} onChange={onChange} />
        </div>
      )}
      {loops.length > 0 && (
        <div className="tbe-insp-block" data-testid="piece-loop">
          <h4>{te('editor.piece.size')}</h4>
          <Seg wide value={str(size)} opts={LOOP_SIZES.map((n) => [String(n), te('editor.piece.tiles', { n })])} onPick={(v) => onChange(setPieceOpt(def, loops, { size: Number(v) === LOOP_SIZES[0] ? undefined : Number(v) }))} />
        </div>
      )}
      {oneways.length > 0 && (
        <div className="tbe-insp-block" data-testid="piece-oneway-team">
          <h4>{te('editor.piece.passes')}</h4>
          <Seg wide value={str(team)} opts={[['0', te('editor.team.all')], ['1', te('editor.team.red')], ['2', te('editor.team.blue')]]} onPick={(v) => onChange(setOneWayTeam(def, oneways, Number(v)))} />
        </div>
      )}
    </>
  );
}

/* a one-way wall's team (MapDef.tileTeam; 0 clears it), for TEAM_ONEWAY_LIVE */
function setOneWayTeam(def: MapDef, cells: P[], team: number): MapDef {
  const rec = { ...(def.tileTeam ?? {}) };
  for (const q of cells) {
    if (!ONEWAY_CHARS.includes(def.tiles[q[1]]?.[q[0]] ?? '-')) continue;
    if (team >= 1 && team <= 4) rec[`${q[0]},${q[1]}`] = team;
    else delete rec[`${q[0]},${q[1]}`];
  }
  return { ...def, tileTeam: Object.keys(rec).length ? rec : undefined };
}
