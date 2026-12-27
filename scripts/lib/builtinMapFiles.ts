/* The built-in maps one at a time. shared/maps is about 1 MB of code
   (the imported classic maps and the maps built by code), run whole wherever it's imported: about 110 ms at 4x CPU. A
   page that needs one map takes it alone instead:
   - `virtual:tb-builtin-index`, a small index of every built-in map (id, file hash, name, mode, size, flags), imported
     by client/lib/builtinIndex.ts;
   - each map's MapDef as JSON at /assets/m/<id>-<hash>.json, fetched by client/lib/builtinMap.ts and long cached.
   Both are made here from shared/maps itself, run in Node (tsx), so they hold exactly what the full module holds.
   The dev server makes them on first ask and again after any change under src/shared. */
import type { Plugin } from 'vite';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const BUILTIN_INDEX_ID = 'virtual:tb-builtin-index';
const RESOLVED = '\0' + BUILTIN_INDEX_ID;
/* (also in client/lib/builtinIndex.ts and vite.config.ts PRECACHE_SKIP) */
const DIR = 'assets/m/';
/* index row flags */
const F_IMPORTED = 1, F_LISTED = 2, F_GRAVITY = 4;

interface Files {
  index: string;
  /* file name (assets/m/...) -> its JSON */
  bodies: Map<string, string>;
}

async function make(root: string): Promise<Files> {
  const { tsImport } = await import('tsx/esm/api');
  const M = (await tsImport(pathToFileURL(resolve(root, 'src/shared/maps/index.ts')).href, import.meta.url)) as typeof import('../../src/shared/maps');
  const listed = new Set(M.LISTED_MAPS.map((m) => m.id));
  const rows: [string, string, string, string, number, number, number][] = [];
  const bodies = new Map<string, string>();
  for (const m of M.BUILTIN_MAPS) {
    if (!/^[\w.-]+$/.test(m.id)) throw new Error(`built-in map id not usable in a file name: ${m.id}`);
    const json = JSON.stringify(m);
    const hash = createHash('sha256').update(json).digest('hex').slice(0, 10);
    bodies.set(`${DIR}${m.id}-${hash}.json`, json);
    rows.push([m.id, hash, m.name, m.mode, m.tiles[0]?.length ?? 0, m.tiles.length, (M.isImported(m.id) ? F_IMPORTED : 0) | (listed.has(m.id) ? F_LISTED : 0) | (m.gravity ? F_GRAVITY : 0)]);
  }
  return { index: `export default JSON.parse(${JSON.stringify(JSON.stringify(rows))});\n`, bodies };
}

export function builtinMapsPlugin(): Plugin {
  let root = '';
  let worker = false;
  let files: Promise<Files> | null = null;
  const get = () => (files ??= make(root));
  return {
    name: 'tagballs-builtin-maps',
    configResolved(c) {
      /* (the repo's root from the page's root, src/client: a config elsewhere, scripts/bench/vite.config.ts, made it
         look for the maps under scripts/bench and the dev server's pages never loaded) */
      root = resolve(c.root, '../..');
      worker = c.isWorker;
    },
    resolveId: (id) => (id === BUILTIN_INDEX_ID ? RESOLVED : null),
    async load(id) {
      return id === RESOLVED ? (await get()).index : null;
    },
    /* (the page's build only, when it has the index; a worker that can reach it uses the page's files) */
    async generateBundle() {
      if (worker || ![...this.getModuleIds()].includes(RESOLVED)) return;
      for (const [fileName, source] of (await get()).bodies) this.emitFile({ type: 'asset', fileName, source });
    },
    configureServer(server) {
      server.watcher.on('change', (f) => {
        if (!/[\\/]src[\\/]shared[\\/]/.test(f)) return;
        files = null;
        const m = server.moduleGraph.getModuleById(RESOLVED);
        if (m) server.moduleGraph.invalidateModule(m);
      });
      server.middlewares.use((req, res, next) => {
        const path = (req.url ?? '').split('?')[0].slice(1);
        if (!path.startsWith(DIR)) return next();
        void get().then(
          (f) => {
            const body = f.bodies.get(path);
            res.statusCode = body ? 200 : 404;
            res.setHeader('content-type', 'application/json');
            res.end(body ?? '');
          },
          (e) => next(e),
        );
      });
    },
  };
}
