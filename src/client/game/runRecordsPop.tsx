import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { fmtRunTime, SIZE_NAME, type RunBoard, type RunRow } from '../../shared/runs';
import { api } from '../lib/api';

interface Line { key: string; rank: string; name: string; ticks: number; mine?: boolean; gap?: boolean }

const names = (r: RunRow) => (r.members ?? [r]).map((m) => m.display || m.name).join(', ');
const isMine = (r: RunRow, you: number | undefined) => you !== undefined && (r.members ?? [r]).some((m) => m.userId === you);

/* the lines: the top 10 by time, then your best when it isn't in them (the solver bot's time, board.tas, isn't shown) */
function popLines(b: RunBoard): Line[] {
  const you = b.you?.userId;
  const out: Line[] = b.top.map((r) => ({ key: `r${r.rank}-${r.userId}`, rank: String(r.rank), name: names(r), ticks: r.ticks, mine: isMine(r, you) }));
  if (b.you && !out.some((l) => l.mine)) out.push({ key: 'you', rank: String(b.you.rank), name: names(b.you), ticks: b.you.ticks, mine: true, gap: true });
  return out;
}

export function RunRecordsPop({ mapId, size, board, anchor, onClose }: { mapId: string; size: number; board: RunBoard | null; anchor: () => HTMLElement | null; onClose: () => void }) {
  /* the board the HUD has, then a fresh one (a time set since it loaded) */
  const [b, setB] = useState<RunBoard | null>(board);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    api<RunBoard>(`/runs/map/${encodeURIComponent(mapId)}?size=${size}`).then((x) => live && setB(x), () => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [mapId, size]);
  const box = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ left: number; top?: number; bottom?: number; maxHeight: number } | null>(null);
  /* over the run HUD's stack when it sits low (the score at the bottom), under it when it sits high; centered on it */
  useLayoutEffect(() => {
    const place = () => {
      const hud = anchor()?.closest('.run-hud') ?? anchor();
      const r = hud?.getBoundingClientRect();
      if (!r) return;
      const w = Math.min(300, innerWidth - 24), left = Math.max(12, Math.min(innerWidth - w - 12, r.left + r.width / 2 - w / 2));
      const low = r.top + r.height / 2 > innerHeight / 2;
      setAt(low ? { left, bottom: innerHeight - r.top + 8, maxHeight: Math.max(140, r.top - 20) } : { left, top: r.bottom + 8, maxHeight: Math.max(140, innerHeight - r.bottom - 20) });
    };
    place();
    addEventListener('resize', place);
    return () => removeEventListener('resize', place);
  }, []);
  /* (the HUD renders often: the listeners stay put, the latest close is called) */
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const out = (e: PointerEvent) => {
      const t = e.target as Element | null;
      /* (the Records button toggles it itself) */
      if (!box.current?.contains(t) && !anchor()?.contains(t)) close.current();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      close.current();
    };
    addEventListener('pointerdown', out, true);
    addEventListener('keydown', key, true);
    return () => {
      removeEventListener('pointerdown', out, true);
      removeEventListener('keydown', key, true);
    };
  }, []);
  const lines = b ? popLines(b) : [];
  const anyRun = !!b?.top.length || !!b?.you;
  const href = `/records/${encodeURIComponent(mapId)}${size > 1 ? `?size=${size}` : ''}`;
  return createPortal(
    /* (a press inside doesn't take the focus: Space and the arrows stay the game's; the link still opens) */
    <div className="run-pop" role="dialog" aria-label="Records" data-testid="run-records-pop" ref={box} style={at ?? { visibility: 'hidden' }} onMouseDown={(e) => e.preventDefault()}>
      <div className="run-pop-head">
        <b>Records</b>
        {b && <span>{b.mapName}{b.size > 1 ? ` · ${SIZE_NAME[b.size]}` : ''}</span>}
      </div>
      {!!lines.length && (
        <ol className="run-pop-rows" data-testid="run-pop-rows">
          {lines.map((l) => (
            <li key={l.key} className={`${l.mine ? 'mine' : ''}${l.gap ? ' gap' : ''}`.trim() || undefined} data-testid={l.mine ? 'run-pop-mine' : undefined}>
              <span className="rk">{l.rank}</span>
              <span className="nm">{l.name}</span>
              <b className="tm">{fmtRunTime(l.ticks)}</b>
            </li>
          ))}
        </ol>
      )}
      {!b ? <p className="run-pop-note">{failed ? 'Records didn’t load' : 'Loading'}</p> : !anyRun && <p className="run-pop-note" data-testid="run-pop-empty">No records yet</p>}
      <a className="run-pop-all" href={href} target="_blank" rel="noopener" data-testid="run-pop-all">All records</a>
    </div>,
    document.body,
  );
}
