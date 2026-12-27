/* The emote key held past a tap (lib/emoteRelease.ts): that ring's emotes and their keys above your own ball, the one
   that will be sent picked, and what letting go does. Only you see it (nothing reaches the room until the release).
   Follows your ball every frame without re-rendering (its spot from the renderer, game/render.ts toScreen), kept
   inside the window. Players only. */
import { useEffect, useRef, useState } from 'react';
import { EMOTE_PAGE, EMOTE_SLOTS } from '../../shared/emotes';
import { DEFAULT_EMOTES } from '../../shared/unlocks';
import { useMe } from '../lib/me';
import { keyLabel, useSettings } from '../lib/settings';
import type { EmoteRelease } from '../lib/emoteRelease';
import { EmoteArt } from './emotes';

export function EmoteHoldPreview({ release, at, show }: { release: EmoteRelease; at: () => { x: number; y: number; k: number } | null; show: () => boolean }) {
  const me = useMe();
  const s = useSettings();
  const [, bump] = useState(0);
  useEffect(() => release.subscribe(() => bump((n) => n + 1)), [release]);
  const ref = useRef<HTMLDivElement>(null);
  const hold = release.holding();
  const on = !!hold && release.previewing(performance.now()) && show();
  useEffect(() => {
    if (!on) return;
    let raf = 0;
    const step = () => {
      const el = ref.current;
      const p = at();
      if (el) {
        if (p) {
          /* over the ball and its name, inside the window */
          const w = el.offsetWidth, h = el.offsetHeight;
          const x = Math.min(Math.max(p.x, w / 2 + 8), window.innerWidth - w / 2 - 8);
          const y = Math.max(p.y - p.k * 0.5 - 30, h + 8);
          el.style.transform = `translate(${Math.round(x - w / 2)}px, ${Math.round(y - h)}px)`;
          el.style.visibility = 'visible';
        } else el.style.visibility = 'hidden';
      }
      raf = requestAnimationFrame(step);
    };
    step();
    return () => cancelAnimationFrame(raf);
  }, [on, at]);
  if (!on || !hold) return null;
  const list = me?.cosmetics?.emotes ?? DEFAULT_EMOTES;
  const ring = hold.slot >= EMOTE_PAGE ? EMOTE_PAGE : 0;
  const slots = Array.from({ length: Math.min(EMOTE_PAGE, EMOTE_SLOTS - ring) }, (_, n) => ring + n).filter((i) => list[i]);
  return (
    <div ref={ref} className="emote-preview" role="status" aria-live="polite" data-testid="emote-preview" data-ring={ring ? 'outer' : 'inner'} data-pick={hold.slot}>
      <div className="emote-preview-row">
        {slots.map((i) => {
          const code = s.keys[`emote${i - ring + 1}` as 'emote1']?.[0];
          return (
            <span key={i} className={`emote-preview-item${i === hold.slot ? ' on' : ''}`} data-slot={i}>
              <EmoteArt id={list[i]} size={22} />
              {code && <b className="emote-keycap">{keyLabel(code)}</b>}
            </span>
          );
        })}
      </div>
      <p className="emote-preview-say">{ring ? 'Outer ring. ' : ''}Let go to send, Esc to cancel</p>
    </div>
  );
}
