import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { MapDef } from '../../shared/map';
import { CAPTURE_LABEL } from '../../shared/captureLive';
import { miniOf, modeNameOf } from '../../shared/minis';
import type { GameClient } from '../game/client';
import './gameRules.css';

const SHOW_MS = 2000;

/* a game's mode as one key and the name players know it by */
function modeOf(def: Pick<MapDef, 'mode' | 'mini' | 'gravity'>): { key: string; name: string } {
  const m = miniOf(def);
  if (m) return { key: `mini:${m.id}`, name: m.name };
  if (def.gravity) return { key: 'gravity', name: 'Gravity' };
  if (def.mode === 'ctf' || def.mode === 'nf') return { key: 'ctf', name: CAPTURE_LABEL };
  return { key: def.mode, name: modeNameOf(def) };
}

/* this page's memory: the last game's mode in the room it was in, and the answer for the countdown being shown (both
   the banner and the start toast ask) */
let last: { room: string; key: string } | null = null;
let answer: { at: string; name: string | null } | null = null;
export function modeCallout(client: GameClient): string | null {
  const room = client.room?.id, def = client.mapDef;
  if (!room || !def || client.state.phase !== 'countdown') return null;
  const at = `${room}|${def.id}|${client.state.phaseEnds}`;
  if (answer?.at === at) return answer.name;
  const m = modeOf(def);
  const prev = last?.room === room ? last.key : null;
  last = { room, key: m.key };
  const name = (prev ? prev !== m.key : m.key !== 'ctf') ? m.name : null;
  answer = { at, name };
  return name;
}

export function ModeBanner({ client }: { client: GameClient }) {
  const phase = client.state.phase;
  const [show, setShow] = useState<{ name: string; key: number } | null>(null);
  useEffect(() => {
    if (phase !== 'countdown') return void setShow(null);
    const name = modeCallout(client);
    if (!name) return;
    setShow({ name, key: Date.now() });
    const id = setTimeout(() => setShow(null), SHOW_MS);
    return () => clearTimeout(id);
  }, [phase, client.mapDef?.id, client.room?.id]);
  /* (under the countdown's tip, however many lines the tip takes: a long tip wraps where the keys card narrows it) */
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = box.current, at = el?.offsetParent;
    const tip = document.querySelector('.countdown-tip .tip');
    if (!el || !at || !tip) return;
    const below = tip.getBoundingClientRect().bottom - at.getBoundingClientRect().top + 10;
    if (below > el.offsetTop) el.style.top = `${below}px`;
  }, [show?.key]);
  if (!show) return null;
  return (
    <div key={show.key} ref={box} className="mode-banner" role="status" data-testid="mode-banner">
      {show.name}
    </div>
  );
}
