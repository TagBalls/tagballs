/* Instances of a WebAssembly module on a page's main thread (incident wasm-8mb).
   Blink (Chrome, Edge, Android WebView, the desktop app) refuses a synchronous `new WebAssembly.Instance` on a page's
   main thread when the module is over 8 MiB (1 << 23 bytes, custom sections included; v8_initializer.cc
   WasmInstanceOverride), even when the module was compiled asynchronously. Workers, Node and workerd have no such
   limit, nor do Firefox and Safari. The page opens the Rust room's module synchronously (its predictor, the Learn
   page's demo, a room in the page), so the module's loaders (rsRoomSource.ts, brainRsSource.ts) call warmInstances
   before they say the module is in: on the main thread it makes one instance at once to learn whether this browser
   allows that for this module. If it does (every module under 8 MiB, every browser but Blink's), instanceNow stays
   `new WebAssembly.Instance`, as before. If not, it makes SPARES instances with WebAssembly.instantiate (the loader
   waits for them), and instanceNow hands one out, its imports relayed to the caller's own, and starts the next;
   instanceReady says whether one is there, so a caller that can wait (the page's predictor) waits instead of failing.
   Anywhere else instanceNow is `new WebAssembly.Instance`. scripts/wasm-size-test.ts keeps every load site the page
   can reach on this path; scripts/wasm-limit-e2e.mjs plays it in Chrome with a 9 MB module. */

type Table = Record<string, Record<string, unknown>>;

/* instances kept ready per module where the main thread may not make one at once: the most a page asks for in one go
   is a room in the page's first game (its base, its features, the room, then the page's predictor); a spare costs its
   linear memory (about 2.5 MB for room_rs.wasm) */
const WASM_SPARES = 4;

interface Spare {
  inst: WebAssembly.Instance;
  bind(t: Table): void;
}
interface Pool {
  /* this thread makes an instance of it at once */
  sync: boolean;
  spares: Spare[];
  making: Set<Promise<void>>;
}
const pools = new WeakMap<WebAssembly.Module, Pool>();

/* a page's main thread (a worker has no document) */
const onMain = () => {
  const g = globalThis as { document?: unknown; window?: unknown };
  return g.document !== undefined && g.window !== undefined;
};
/* (the cast: the Workers' types have no instantiate or LinkError; only a page's main thread calls them) */
const W = WebAssembly as unknown as {
  instantiate(m: WebAssembly.Module, i: WebAssembly.Imports): Promise<WebAssembly.Instance>;
  LinkError: new (m: string) => Error;
};

/* imports that call whichever table the instance is later bound to; null when the module imports anything but functions
   (a memory or a table can't be relayed) */
function relay(mod: WebAssembly.Module): { imports: WebAssembly.Imports; bind(t: Table): void } | null {
  const list = WebAssembly.Module.imports(mod);
  if (list.some((i) => i.kind !== 'function')) return null;
  let to: Table | null = null;
  const out: Record<string, Record<string, (...a: unknown[]) => unknown>> = {};
  for (const i of list) (out[i.module] ??= {})[i.name] = (...a: unknown[]) => (to![i.module][i.name] as (...a: unknown[]) => unknown)(...a);
  return {
    imports: out as WebAssembly.Imports,
    bind(t) {
      /* (what `new WebAssembly.Instance` would refuse with a LinkError) */
      for (const i of list) if (typeof t[i.module]?.[i.name] !== 'function') throw new W.LinkError(`${i.module}.${i.name}: not a function`);
      to = t;
    },
  };
}

function fill(mod: WebAssembly.Module, pool: Pool) {
  while (!pool.sync && pool.spares.length + pool.making.size < WASM_SPARES) {
    const r = relay(mod);
    if (!r) return;
    const p: Promise<void> = W.instantiate(mod, r.imports).then(
      (inst) => void pool.spares.push({ inst, bind: r.bind }),
      (e) => console.warn('A WebAssembly instance could not be made ahead', e),
    );
    pool.making.add(p);
    void p.then(() => pool.making.delete(p));
  }
}

/* On a page's main thread: whether this browser makes an instance of the module at once, and if not its spares;
   resolves once instanceNow can answer (never rejects). Elsewhere: nothing. */
export function warmInstances(mod: WebAssembly.Module): Promise<void> {
  if (!onMain()) return Promise.resolve();
  let pool = pools.get(mod);
  if (!pool) {
    let sync = true;
    const r = relay(mod);
    if (r)
      try {
        /* (the probe: thrown away; a module this thread can't make at once throws Blink's RangeError here) */
        new WebAssembly.Instance(mod, r.imports);
      } catch (e) {
        sync = !(e instanceof RangeError);
      }
    pools.set(mod, (pool = { sync, spares: [], making: new Set() }));
  }
  fill(mod, pool);
  return Promise.all([...pool.making]).then(() => {});
}

/* whether instanceNow has an instance of the module for this thread now (false: a spare is still being made) */
export function instanceReady(mod: WebAssembly.Module): boolean {
  const pool = onMain() ? pools.get(mod) : undefined;
  return !pool || pool.sync || pool.spares.length > 0;
}

/* `new WebAssembly.Instance(mod, imports)`; on a page's main thread that can't make this module at once, one of its
   spares (and the next one started) */
export function instanceNow(mod: WebAssembly.Module, imports: WebAssembly.Imports): WebAssembly.Instance {
  const pool = onMain() ? pools.get(mod) : undefined;
  if (pool && !pool.sync) {
    const s = pool.spares.shift();
    fill(mod, pool);
    if (s) {
      s.bind(imports as unknown as Table);
      return s.inst;
    }
  }
  /* (none ready: Blink refuses it with a RangeError, which the callers handle as a failed open) */
  return new WebAssembly.Instance(mod, imports);
}
