import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const held = new Set();
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const ownerOf = (dir) => { try { return Number(readFileSync(join(dir, 'owner'), 'utf8').trim()) || 0; } catch { return 0; } };
const ageOf = (p) => { try { return Date.now() - statSync(p).mtimeMs; } catch { return -1; } };

/** the holder of `dir` is gone: break the lock, under `<dir>.break` so only one waiter does */
function breakStale(dir, pid) {
  const brk = `${dir}.break`;
  try { mkdirSync(brk); } catch (e) {
    if (e.code !== 'EEXIST') throw e;
    /* (a breaker that died midway: its own folder is a few ms old at most while it works) */
    if (ageOf(brk) > 30e3) rmSync(brk, { recursive: true, force: true });
    return;
  }
  try {
    /* (still the same gone holder, read under the break lock: nobody else removes the folder meanwhile) */
    const now = ownerOf(dir);
    if (now === pid && (pid ? !alive(pid) : ageOf(dir) > 10e3)) rmSync(dir, { recursive: true, force: true });
  } finally {
    rmSync(brk, { recursive: true, force: true });
  }
}

/** hold `<target>.lock` until this process exits (again in the same process: a no-op) */
export function holdBuildLock(target, waitS = Number(process.env.TB_BUILD_LOCK_WAIT_S) || 45 * 60) {
  const dir = `${target}.lock`;
  if (held.has(dir)) return;
  mkdirSync(dirname(dir), { recursive: true });
  const end = Date.now() + waitS * 1000;
  let said = false;
  for (;;) {
    try {
      mkdirSync(dir);
      writeFileSync(join(dir, 'owner'), `${process.pid}\n`);
      held.add(dir);
      process.once('exit', () => { if (ownerOf(dir) === process.pid) rmSync(dir, { recursive: true, force: true }); });
      if (said) console.error(`build lock ${dir}: free, building`);
      return;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
    const pid = ownerOf(dir);
    if (pid ? !alive(pid) : ageOf(dir) > 10e3) { breakStale(dir, pid); continue; }
    if (Date.now() > end) throw new Error(`another build has held ${dir} for over ${Math.round(waitS / 60)} min (pid ${pid || 'unknown'})`);
    if (!said) console.error(`build lock ${dir}: another build is running there (pid ${pid || 'starting'}): waiting`);
    said = true;
    pause(500);
  }
}
