/* Wide stats tables keep their player column in place (styles.css .freeze): this marks a .freeze box that's scrolled
   sideways with data-sx, which shows the column's shadow edge. One listener for the whole page (scroll events don't
   bubble, so it listens in the capture phase). */
function mark(el: Element) {
  const on = (el as HTMLElement).scrollLeft > 0;
  if (on !== el.hasAttribute('data-sx')) el.toggleAttribute('data-sx', on);
}
export function installFreezeCols() {
  document.addEventListener('scroll', (e) => {
    const el = e.target;
    if (el instanceof Element && el.classList.contains('freeze')) mark(el);
  }, { capture: true, passive: true });
}
