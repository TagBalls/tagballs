import { defineConfig, searchForWorkspaceRoot, type Plugin } from 'vite';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { PRECACHE_CORE_LIVE, WASM_GAME_PRELOAD_LIVE } from './src/shared/loadingLive';
import { i18nShortKeys } from './scripts/i18n/shortKeys';
import { textRemPlugin } from './scripts/textRem';
import { builtinMapsPlugin } from './scripts/lib/builtinMapFiles';

/* (this tree's node_modules, often a link to the main checkout's: server.fs below) */
const nodeModules = join(fileURLToPath(new URL('.', import.meta.url)), 'node_modules');

/* Kept on first use instead (sw.js LAZY): the Bot Lab's files, once someone opens the Lab or the bot docs
   (client/league/offlineLab.ts), so the Lab runs offline after that. (Its QuickJS is our metered build,
   server/quickjs-metered.wasm.) */
const LAZY_GROUPS: Record<string, RegExp[]> = {};
/* PRECACHE_CORE_LIVE (shared/loadingLive.ts): the install keeps the first page's files only: these pages' chunks, all
   they import, their stylesheets, plus CORE_EXTRA; the rest goes in LAZY "offline" */
const CORE_PAGES = /\/src\/client\/(index\.html|pages\/Home\.tsx)$/;
/* the Lab's and the bot docs' own page files join the "lab" group (what they import beyond the first page's), so both
   pages open offline once the Lab has been opened, as they did before the first-page precache */
const LAB_PAGES = /^$/;
/* The "offline" group keeps only the code the pages that work offline can need (ui/offline.tsx worksOffline: keep the two
   lists the same): what the entry reaches, at once or on demand, except the pages that only say "You're offline"
   (Quick Play, the store, the map list, ...) and what only they need. Those are kept once opened online, as before. */
const OFFLINE_PAGES = /\/src\/client\/pages\/(Home|Editor|Sandbox|Tutorial|Learn|BotLeagueDocs|BotLab|Minis|Settings|Replays|ReplayView|Updates|About|Download|Wiki|Devblog|Profile)\.tsx$/;
const CORE_EXTRA = [/^assets\/(inter|space-grotesk)-latin-wght-normal-[\w-]+\.woff2$/, /^(manifest\.webmanifest|favicon\.svg)$/, /^icons\//];
const PRECACHE_SKIP = [/^assets\/view3d-/, /^assets\/(lab|hosted)\.worker-/, /\.wasm$/, /^assets\/.*-(cyrillic|cyrillic-ext|greek|greek-ext|vietnamese)-wght-/, /^(music|packs|botleague)\//, /^img\/updates\//, /^(og\.png|robots\.txt|index\.html|sw\.js|_headers|_redirects)$/, /\.(md|txt)$/, /^assets\/m\//];
function pwaPlugin(): Plugin {
  let outDir = '', root = '';
  let core: Set<string> | null = null;
  let labPages: Set<string> | null = null;
  let otherPages: Set<string> | null = null;
  /* every chunk and its stylesheets, and those an offline page can need (OFFLINE_PAGES) */
  let code: Set<string> | null = null;
  let offlineCode: Set<string> | null = null;
  return {
    name: 'tagballs-pwa',
    apply: 'build',
    configResolved(c) {
      root = c.root;
      outDir = resolve(c.root, c.build.outDir);
    },
    /* the page's own build (its entry is index.html): the first page's files, from the chunk graph */
    generateBundle(_o, bundle) {
      if (!Object.values(bundle).some((c) => c.type === 'chunk' && c.isEntry && /\/src\/client\/index\.html$/.test(c.facadeModuleId ?? ''))) return;
      /* a page chunk and everything it imports, with its stylesheets and assets */
      const closure = (pages: RegExp | ((c: { facadeModuleId: string | null; isEntry: boolean; isDynamicEntry: boolean }) => boolean), lazy = false) => {
        const want = typeof pages === 'function' ? pages : (c: { facadeModuleId: string | null }) => !!c.facadeModuleId && pages.test(c.facadeModuleId);
        const set = new Set<string>();
        const add = (f: string) => {
          const c = bundle[f];
          if (!c || set.has(f)) return;
          set.add(f);
          if (c.type !== 'chunk') return;
          c.imports.forEach(add);
          c.viteMetadata?.importedCss.forEach((x) => set.add(x));
          c.viteMetadata?.importedAssets.forEach((x) => set.add(x));
          if (lazy) for (const d of c.dynamicImports) if (!/\/src\/client\/pages\//.test((bundle[d] as { facadeModuleId?: string | null } | undefined)?.facadeModuleId ?? '')) add(d);
        };
        for (const c of Object.values(bundle)) if (c.type === 'chunk' && want(c)) add(c.fileName);
        return set;
      };
      core = closure(CORE_PAGES);
      labPages = closure(LAB_PAGES, true);
      otherPages = closure((c) => (c.isEntry || c.isDynamicEntry) && !LAB_PAGES.test(c.facadeModuleId ?? ''));
      code = new Set();
      for (const c of Object.values(bundle)) if (c.type === 'chunk') (code.add(c.fileName), c.viteMetadata?.importedCss.forEach((x) => code!.add(x)));
      /* from the entry, static and on demand, but not into a page that doesn't work offline when the entry loads it */
      const entry = closure((c) => c.isEntry);
      const seen = new Set<string>();
      const walk = (f: string) => {
        const c = bundle[f];
        if (!c || seen.has(f)) return;
        seen.add(f);
        if (c.type !== 'chunk') return;
        c.imports.forEach(walk);
        c.viteMetadata?.importedCss.forEach((x) => seen.add(x));
        c.viteMetadata?.importedAssets.forEach((x) => seen.add(x));
        for (const d of c.dynamicImports) {
          const dc = bundle[d];
          const page = dc?.type === 'chunk' ? (dc.facadeModuleId ?? '') : '';
          if (entry.has(f) && /\/src\/client\/pages\//.test(page) && !OFFLINE_PAGES.test(page)) continue;
          walk(d);
        }
      };
      for (const c of Object.values(bundle)) if (c.type === 'chunk' && c.isEntry) walk(c.fileName);
      offlineCode = seen;
    },
    async closeBundle() {
      /* the Web Worker bundles close first (no index.html yet); the page's own build closes last */
      if (!existsSync(join(outDir, 'index.html'))) return;
      const files: string[] = [];
      const walk = (dir: string) => {
        for (const f of readdirSync(dir)) {
          const full = join(dir, f);
          if (statSync(full).isDirectory()) walk(full);
          else files.push(relative(outDir, full).split('\\').join('/'));
        }
      };
      walk(outDir);
      const all = files.filter((f) => !PRECACHE_SKIP.some((r) => r.test(f))).sort();
      const inCore = (f: string) => !!core?.has(f) || CORE_EXTRA.some((r) => r.test(f));
      const pre = PRECACHE_CORE_LIVE && core ? all.filter(inCore) : all;
      /* (the Lab's and the docs' page files beyond the first page's: in the "lab" group; those only they need are out of
         "offline", those other pages need too are in both) */
      const labPage = (f: string) => !!labPages?.has(f) && !inCore(f) && !PRECACHE_SKIP.some((r) => r.test(f));
      const labOnly = (f: string) => labPage(f) && !otherPages?.has(f);
      /* (code no offline page needs: kept on use only) */
      const onlineOnly = (f: string) => !!code?.has(f) && !offlineCode?.has(f);
      const later = pre === all ? [] : all.filter((f) => !inCore(f) && !labOnly(f) && !onlineOnly(f));
      const shell = readFileSync(join(outDir, 'index.html'), 'utf8');
      const h = createHash('sha256').update(shell);
      /* (the offline group's bytes too: a changed sound is a new build) */
      for (const f of all) h.update(f).update(readFileSync(join(outDir, f)));
      /* (the lazy groups' hashed names too: a new Lab worker is a new build) */
      for (const f of files.filter((f) => Object.values(LAZY_GROUPS).flat().some((r) => r.test(f)) || labPage(f)).sort()) h.update(f);
      const version = h.digest('hex').slice(0, 16);
      const urls = pre.map((f) => `/${f}`);
      const lazy = Object.fromEntries(Object.entries(LAZY_GROUPS).map(([g, res]) => [g, files.filter((f) => res.some((r) => r.test(f)) || (g === 'lab' && labPage(f))).sort().map((f) => `/${f}`)]));
      if (later.length) lazy.offline = later.map((f) => `/${f}`);
      const src = readFileSync(join(root, 'pwa/sw.js'), 'utf8');
      const head = `const VERSION = ${JSON.stringify(version)};\nconst SHELL = ${JSON.stringify(shell)};\nconst PRECACHE = ${JSON.stringify(urls)};\nconst LAZY = ${JSON.stringify(lazy)};\n`;
      writeFileSync(join(outDir, 'sw.js'), head + src);
      const size = (l: string[]) => (l.reduce((n, f) => n + statSync(join(outDir, f)).size, 0) / 1048576).toFixed(1);
      console.log(`sw.js: version ${version}, ${urls.length} files precached (${size(pre)} MB)${later.length ? `, ${later.length} kept after the first page (${size(later)} MB)` : ''}`);
      /* this build's own hashed files, so the next deploy can keep them for tabs still on this build
         (scripts/carry-assets.mjs); written last, so it's in no precache */
      writeFileSync(join(outDir, 'build-files.json'), JSON.stringify({ version, files: files.filter((f) => f.startsWith('assets/')).sort() }));
    },
  };
}

/* The idle prefetch's file list (lib/lazyPage.ts warm): index.html carries, for each page file the entry loads on demand,
   the files it needs beyond the entry's own: its static imports and their stylesheets. The idle
   prefetch puts those in the HTTP cache without running them. In index.html (never cached, always this build's), as
   one list of names and each page's indexes into it. */
function pageFilesPlugin(): Plugin {
  return {
    name: 'tagballs-page-files',
    apply: 'build',
    /* Built-in maps stay out of the game pages' first load: shared/maps
       is about 900 KB of code, nearly all imported.json, run as it loads. A static import of it (or of a module that
       imports it) from Play, the Sandbox or the tutorial, or from the game page's early parts (Play.tsx EARLY_PARTS: a
       private or hosted game's first frame waits for them), stops the build. Import from shared/maps/queues.ts for a
       mode's queue and label, take one map with lib/builtinMap.ts and ids, names and modes from lib/builtinIndex.ts,
       or load all the maps with lib/builtinMaps.ts. */
    generateBundle() {
      const ids = [...this.getModuleIds()];
      const maps = ids.find((i) => /[\\/]src[\\/]shared[\\/]maps[\\/]index\.ts$/.test(i));
      if (!maps) return;
      for (const start of ids.filter((i) => /[\\/]src[\\/]client[\\/](pages[\\/](Play|Sandbox|Tutorial)|ui[\\/](hostPanel|lobby[\\/]RoomLobby|hostedWhere|MapBrowser|mapQueue|groupLive|rules|loadout|gameSettings)|game[\\/]view3d[\\/]CamWidget)\.tsx$/.test(i))) {
        const prev = new Map<string, string | null>([[start, null]]);
        const q = [start];
        while (q.length) {
          const m = q.shift()!;
          for (const d of this.getModuleInfo(m)?.importedIds ?? []) if (!prev.has(d)) (prev.set(d, m), q.push(d));
        }
        if (!prev.has(maps)) continue;
        const path: string[] = [];
        for (let c: string | null | undefined = maps; c; c = prev.get(c)) path.push(c.replace(/^.*[\\/]src[\\/]/, ''));
        this.error(`shared/maps is in a game page's first load: ${path.reverse().join(' -> ')}`);
      }
    },
    transformIndexHtml: {
      order: 'post',
      handler(_html, ctx) {
        const bundle = ctx.bundle;
        if (!bundle || !ctx.chunk) return [];
        type Chunk = { type: 'chunk'; fileName: string; facadeModuleId: string | null; imports: string[]; dynamicImports: string[]; viteMetadata?: { importedCss: Set<string> } };
        const chunk = (f: string) => (bundle[f]?.type === 'chunk' ? (bundle[f] as unknown as Chunk) : null);
        const closure = (f: string, set = new Set<string>()) => {
          const c = chunk(f);
          if (!c || set.has(f)) return set;
          set.add(f);
          c.imports.forEach((i) => closure(i, set));
          c.viteMetadata?.importedCss.forEach((x) => set.add(x));
          return set;
        };
        const entry = closure(ctx.chunk.fileName);
        const later = new Set<string>();
        /* (pages only: what the idle prefetch asks for) */
        for (const f of entry) chunk(f)?.dynamicImports.forEach((d) => !entry.has(d) && /[\\/]src[\\/]client[\\/]pages[\\/]/.test(chunk(d)?.facadeModuleId ?? '') && later.add(d));
        const names: string[] = [];
        const at = new Map<string, number>();
        const pages: Record<string, number[]> = {};
        for (const d of [...later].sort()) {
          const own = [...closure(d)].filter((f) => f !== d && !entry.has(f)).sort();
          pages[d.replace(/^assets\//, '')] = own.map((f) => {
            const n = f.replace(/^assets\//, '');
            if (!at.has(n)) (at.set(n, names.length), names.push(n));
            return at.get(n)!;
          });
        }
        return [{ tag: 'script', attrs: { type: 'application/json', id: 'tb-files' }, children: JSON.stringify({ f: names, p: pages }), injectTo: 'body' as const }];
      },
    },
  };
}

/* (TB_BUILD_TIME: a time given, so a rebuild of the same commit is the same bytes, index.html and the bot kit too: the
   deploy chain's early upload of the gate's build and the ship's own build, scripts/assets-early.mjs) */
const BUILD_TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/.test(process.env.TB_BUILD_TIME ?? '') ? process.env.TB_BUILD_TIME! : new Date().toISOString();

export default defineConfig({
  root: 'src/client',
  /* the dependency cache in this tree, one folder per dev server (TB_DEV_PORT), not node_modules/.vite: worktrees link
     the main tree's node_modules, so every tree and every chain lane shared one cache, and its root is in Vite's hash,
     so each new tree's dev server optimized it again under the others. Two lanes doing that at once collided
     (ENOTEMPTY), and the loser wrote a three-module set over it; pages then had two Reacts for the whole gate
 */
  cacheDir: resolve(fileURLToPath(new URL('.', import.meta.url)), '.vite-cache', process.env.TB_DEV_PORT ?? 'dev'),
  publicDir: '../../public',
  plugins: [
    /* font sizes as rem, so Text size and the browser's font size move them (scripts/textRem.ts, client/lib/textSize.ts) */
    textRemPlugin(),
    react(),
    /* message keys as short ids in builds */
    i18nShortKeys(),
    pwaPlugin(),
    pageFilesPlugin(),
    /* each built-in map on its own, with an index of them (scripts/lib/builtinMapFiles.ts) */
    builtinMapsPlugin(),
    /* the build's time, in index.html only (read by __BUILD_TIME__ below) */
    {
      name: 'tagballs-build-time',
      transformIndexHtml: () => [{ tag: 'meta', attrs: { name: 'tb-build', content: BUILD_TIME }, injectTo: 'head' as const }],
    } satisfies Plugin,
    /* the two Latin fonts every page shows text in start downloading with the page, not after the stylesheet;
       on an online game's address the Rust room's module (WASM_GAME_PRELOAD_LIVE) */
    {
      name: 'tagballs-font-preload',
      apply: 'build',
      transformIndexHtml: {
        order: 'post',
        handler(_html, ctx) {
          const files = Object.keys(ctx.bundle ?? {});
          const fonts = files
            .filter((f) => /\/(inter|space-grotesk)-latin-wght-normal-[\w-]+\.woff2$/.test(f))
            .map((f) => ({ tag: 'link', attrs: { rel: 'preload', href: `/${f}`, as: 'font', type: 'font/woff2', crossorigin: '' }, injectTo: 'head' as const }));
          /* an online game's address opened (/play, /g/<code>; one index.html serves every address, so a script picks):
             the Rust room's module and the physics start downloading with the document, at low priority, and the
             page's loaders take those downloads (WASM_GAME_PRELOAD_LIVE). As a fetch() asks (CORS, same-origin
             credentials), so the preload is the one the loader uses. */
          const game = WASM_GAME_PRELOAD_LIVE ? [/\/room_rs-[\w-]+\.wasm$/].map((re) => files.find((f) => re.test(f))).filter((f): f is string => !!f).map((f) => `/${f}`) : [];
          const hint = game.length
            ? [{ tag: 'script', children: `/^\\/(play(\\/|$)|g\\/)/.test(location.pathname)&&${JSON.stringify(game)}.forEach(function(h){var l=document.createElement('link');l.rel='preload';l.as='fetch';l.crossOrigin='anonymous';l.fetchPriority='low';l.href=h;document.head.appendChild(l)})`, injectTo: 'head-prepend' as const }]
            : [];
          return [...hint, ...fonts];
        },
      },
    } satisfies Plugin,
  ],
  /* (the room worker reaches lib/builtinIndex.ts through lib/api.ts) */
  worker: { plugins: () => [builtinMapsPlugin()] },
  /* when this build was made, shown in the footer so you can tell an old tab from a new one: read from index.html's
     tb-build meta (the tagballs-build-time plugin above), so no hashed file holds it and a rebuild of the same source keeps every hashed
     name (written into a chunk, it changed that chunk and, through the import paths, the name of nearly every other) */
  /* __DEV_PAGES__: development-only pages (the label tuning page, /dev/labels): false in builds, so they're left out.
     (a define, not import.meta.env.DEV: game/labelTune.ts also runs under Node tests, where import.meta.env is missing) */
  define: { __BUILD_TIME__: "(globalThis.document?.querySelector('meta[name=tb-build]')?.getAttribute('content') ?? '')", __DEV_PAGES__: JSON.stringify(!process.argv.includes('build')) },
  esbuild: { drop: ['debugger'], pure: ['console.log', 'console.debug'], legalComments: 'none' },
  build: {
    outDir: '../../dist/client',
    emptyOutDir: true,
    sourcemap: false,
    rolldownOptions: { output: { codeSplitting: { groups: [{ name: 'react', test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/, priority: 1 }, { name: 'boot', tags: ['$initial'] }] } } },
  },
  server: {
    port: Number(process.env.TB_DEV_PORT ?? 5197),
    fs: { allow: [searchForWorkspaceRoot(process.cwd()), ...(existsSync(nodeModules) ? [realpathSync(nodeModules)] : [])] },
    ...(process.env.TB_DEV_NO_WATCH === '1' ? { watch: null } : {}),
    proxy: {
      /* League bots over the bot API: a socket, before /api's plain requests */
      '/api/bot': { target: `ws://localhost:${process.env.TB_API_PORT ?? 8795}`, ws: true },
      '/api': `http://localhost:${process.env.TB_API_PORT ?? 8795}`,
      '/ws': { target: `ws://localhost:${process.env.TB_API_PORT ?? 8795}`, ws: true },
      /* games hosted on players' computers: the relay (server/relay.ts) */
      '/relay': { target: `ws://localhost:${process.env.TB_API_PORT ?? 8795}`, ws: true },
    },
  },
});
