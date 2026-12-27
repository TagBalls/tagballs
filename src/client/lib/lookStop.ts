interface StopStore { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void }
const STOP_KEY = 'tb:lookStopped';

export function createLookStop(store: StopStore | null) {
  const read = () => {
    try {
      return store?.getItem(STOP_KEY) === '1';
    } catch {
      return false;
    }
  };
  let stopped = read();
  const write = (on: boolean) => {
    stopped = on;
    try {
      if (on) store?.setItem(STOP_KEY, '1');
      else store?.removeItem(STOP_KEY);
    } catch {
      /* storage off: this tab still knows */
    }
  };
  return {
    stopped: () => stopped,
    /* the player stopped (Stop looking, Stay here) */
    stop: () => write(true),
    /* the player's own start (the circle, Look, a Play pressed): allowed, and the stop is over */
    start: () => write(false),
    /* a start that isn't the player's own: allowed only while not stopped */
    autoStart: () => !stopped,
  };
}
