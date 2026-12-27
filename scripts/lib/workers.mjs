/* The Workers' configs, for the deploy, staging, local
   runs and tests.
   - parseJsonc: wrangler's config allows comments and trailing commas.
   - isSplit(cfg): the site config binds its rooms in another Worker (ROOMS has script_name): three Workers. Else one
     Worker, as before the cutover, and the deploy deploys the site alone.
   - devConfigs / devArgs: the configs written again for wrangler dev (which takes --compatibility-date and --var for the
     first config only): each with the local workerd's date, its own vars and absolute paths. One Worker: the site's
     alone. Used by the tests that run the Worker locally (scripts/lib/splitDev.ts runs one process per Worker). */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

/* deploy order: helpers, game and forum first (the site's bindings name them, so they must exist), the site last */
export const WORKER_FILES = { helpers: 'wrangler.helpers.jsonc', game: 'wrangler.game.jsonc', forum: 'wrangler.forum.jsonc', site: 'wrangler.jsonc' };
export const WORKER_NAMES = { helpers: 'example-helpers', game: 'example-game', forum: 'example-forum', site: 'tagballs' };
/* the newest date the local workerd (wrangler 4.147.0) runs */
export const LOCAL_COMPAT = '2026-10-08';

export function parseJsonc(text) {
  let out = '', i = 0, inStr = false;
  while (i < text.length) {
    const c = text[i], n = text[i + 1];
    if (inStr) {
      out += c;
      if (c === '\\') { out += n; i += 2; continue; }
      if (c === '"') inStr = false;
      i++;
      continue;
    }
    if (c === '"') { inStr = true; out += c; i++; continue; }
    if (c === '/' && n === '/') { while (i < text.length && text[i] !== '\n') i++; continue; }
    if (c === '/' && n === '*') { i = text.indexOf('*/', i + 2) + 2; continue; }
    out += c;
    i++;
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'));
}

export const readConfig = (root, name) => parseJsonc(readFileSync(join(root, WORKER_FILES[name]), 'utf8'));
export const isSplit = (siteCfg) => !!siteCfg.durable_objects?.bindings?.some((b) => b.name === 'ROOMS' && b.script_name);
/* the forum Worker (wrangler.forum.jsonc): the site binds its object (FORUM with script_name) */
export const hasForum = (siteCfg) => !!siteCfg.durable_objects?.bindings?.some((b) => b.name === 'FORUM' && b.script_name);
/* the Workers this tree deploys, in order */
export const workersOf = (root) => {
  const site = readConfig(root, 'site');
  return isSplit(site) ? ['helpers', 'game', ...(hasForum(site) ? ['forum'] : []), 'site'] : ['site'];
};

/* The deploy in waves: the site always last (it binds the others' objects, which must exist first), and before it the
   other Workers in waves, each after the ones its config binds by name (durable_objects script_name, services), so the
   Workers of one wave bind none of each other and deploy side by side. A binding to the site is to the running one.
   Today: helpers, game and forum together (each binds only the site's World), then the site. A binding cycle among
   them, or a config that can't be read, falls back to the list's own order, one at a time. */
export function waves(root, list) {
  const rest = list.filter((w) => w !== 'site');
  const byName = Object.fromEntries(rest.map((w) => [WORKER_NAMES[w], w]));
  const needs = {};
  try {
    for (const w of rest) {
      const cfg = readConfig(root, w);
      const named = [...(cfg.durable_objects?.bindings ?? []).map((b) => b.script_name), ...(cfg.services ?? []).map((b) => b.service)];
      needs[w] = new Set(named.map((x) => byName[x]).filter((x) => x && x !== w));
    }
  } catch {
    return list.map((w) => [w]);
  }
  const out = [], done = new Set();
  while (done.size < rest.length) {
    const wave = rest.filter((w) => !done.has(w) && [...needs[w]].every((d) => done.has(d)));
    if (!wave.length) return list.map((w) => [w]);
    for (const w of wave) done.add(w);
    out.push(wave);
  }
  if (list.includes('site')) out.push(['site']);
  return out;
}

/* Writes the configs into dir for wrangler dev; vars: { site: {...}, game: {...}, helpers: {...} } on top of each one's
   own. Returns { site, game?, helpers? } paths (game and helpers only with three Workers). */
export function devConfigs(root, dir, { compat = LOCAL_COMPAT, vars = {} } = {}) {
  mkdirSync(dir, { recursive: true });
  const out = {};
  for (const name of workersOf(root)) {
    const cfg = readConfig(root, name);
    delete cfg.$schema;
    cfg.main = resolve(root, cfg.main);
    if (cfg.assets) cfg.assets = { ...cfg.assets, directory: resolve(root, cfg.assets.directory) };
    cfg.compatibility_date = compat;
    cfg.vars = { ...(cfg.vars ?? {}), ...(vars[name] ?? {}) };
    out[name] = join(dir, `dev-${name}.jsonc`);
    writeFileSync(out[name], JSON.stringify(cfg, null, 2));
  }
  return out;
}

/* wrangler dev's -c arguments: the site first (it answers on --port), then the others in one process */
export function devArgs(root, dir, opts) {
  const c = devConfigs(root, dir, opts);
  return ['-c', c.site, ...(c.game ? ['-c', c.game] : []), ...(c.helpers ? ['-c', c.helpers] : []), ...(c.forum ? ['-c', c.forum] : [])];
}
