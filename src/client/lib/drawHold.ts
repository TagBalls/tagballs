let held = 0;
const listeners = new Set<() => void>();
export const drawHeld = () => held > 0;
/* hold the frames; the returned function lets go (once) */
export function holdDraw(): () => void {
  held++;
  listeners.forEach((l) => l());
  let done = false;
  return () => {
    if (done) return;
    done = true;
    held--;
    listeners.forEach((l) => l());
  };
}
export function onDrawHold(f: () => void) {
  listeners.add(f);
  return () => void listeners.delete(f);
}
