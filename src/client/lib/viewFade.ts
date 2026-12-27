const FADE_MS = 300;
import { motionReduced } from './motion';
/* the fades end on their own (animation end); this long, they're ended anyway */
export const FADE_BACKSTOP_MS = 2000;

/* (your Reduce motion switch, else the device's: lib/motion.ts) */
export const reducedMotion = () => motionReduced();

/* a still copy of `node` over everything, fading out; ids and test ids dropped (it's only a picture of the page) */
export function fadeOutCopy(node: HTMLElement) {
  if (reducedMotion() || !node.isConnected) return;
  const copy = node.cloneNode(true) as HTMLElement;
  for (const el of [copy, ...copy.querySelectorAll<HTMLElement>('[id], [data-testid]')]) {
    el.removeAttribute('id');
    el.removeAttribute('data-testid');
  }
  const box = document.createElement('div');
  box.className = 'view-fade';
  box.setAttribute('aria-hidden', 'true');
  box.inert = true;
  /* (where it is on screen now, so nothing jumps: the page's own box, not the window's scroll, which the game coming
     in above it may already have moved) */
  const top = node.getBoundingClientRect().top;
  copy.style.transform = `translateY(${top}px)`;
  box.appendChild(copy);
  document.body.appendChild(box);
  const done = () => box.remove();
  if (typeof box.animate !== 'function') return done();
  const a = box.animate([{ opacity: 1 }, { opacity: 0 }], { duration: FADE_MS, easing: 'ease', fill: 'forwards' });
  a.onfinish = done;
  a.oncancel = done;
  /* (a backstop: a tab in the background may never finish it) */
  setTimeout(done, FADE_BACKSTOP_MS);
}
