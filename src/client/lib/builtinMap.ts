import { useEffect, useState } from 'react';
import type { MapDef } from '../../shared/map';
import { editedMap, latestOverrides, onOverridesToo } from '../../shared/mapOverridesPending';
import { builtinMaps, loadBuiltinMaps } from './builtinMaps';

type Index = typeof import('./builtinIndex');
let index: Index | null = null;
let indexAsk: Promise<Index> | null = null;
/* the index (lib/builtinIndex.ts; a build-made module, so Node tests can't load it) */
export const loadBuiltinIndex = (): Promise<Index> =>
  (indexAsk ??= import('./builtinIndex').then(
    (m) => (index = m),
    (e) => {
      indexAsk = null;
      throw e;
    },
  ));
/* the index if it's here, else null */
export const builtinIndexNow = (): Index | null => index;
/* the index once it's here (null until then) */
export function useBuiltinIndex(): Index | null {
  const [m, setM] = useState(index);
  useEffect(() => {
    if (!m) void loadBuiltinIndex().then(setM, () => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return m;
}

const got = new Map<string, MapDef>();
const asks = new Map<string, Promise<MapDef | null>>();
const originals = new Map<string, MapDef>();

/* an edit applied in place, as shared/maps does, so whoever holds the map sees it */
function edit(def: MapDef, o: Record<string, MapDef> | null) {
  const e = o?.[def.id];
  if (!e) return;
  if (!originals.has(def.id)) originals.set(def.id, { ...def });
  const next = editedMap(originals.get(def.id)!, e);
  for (const k of Object.keys(def)) delete (def as unknown as Record<string, unknown>)[k];
  Object.assign(def, next);
}
onOverridesToo((o) => got.forEach((d) => edit(d, o)));

/* the map if it's here already (shared/maps or its own file), else null */
export const builtinMapNow = (id: string): MapDef | null => builtinMaps()?.BUILTIN_BY_ID[id] ?? got.get(id) ?? null;

/* the built-in map with this id, or null if there's none */
export function loadBuiltinMap(id: string): Promise<MapDef | null> {
  const now = builtinMapNow(id);
  if (now) return Promise.resolve(now);
  let ask = asks.get(id);
  if (!ask) {
    const whole = () => loadBuiltinMaps().then((m) => m.BUILTIN_BY_ID[id] ?? null);
    ask = (index ? Promise.resolve(index) : loadBuiltinIndex())
      .then((x) => x.builtinFile(id))
      .then((file) => (!file ? null : fetch(file).then((r) => (r.ok ? (r.json() as Promise<MapDef>) : Promise.reject(new Error(`${r.status}`))))))
      .then(
        (def) => {
          if (!def) return null;
          edit(def, latestOverrides());
          got.set(id, def);
          return def;
        },
        whole,
      )
      .finally(() => asks.delete(id));
    asks.set(id, ask);
  }
  return ask;
}

/* the maps with these ids, as each comes (missing until then, and for ids that aren't built-in maps) */
export function useBuiltinMapDefs(ids: readonly string[]): Record<string, MapDef> {
  const key = ids.join('\n');
  const have = () => Object.fromEntries(ids.flatMap((id) => (builtinMapNow(id) ? [[id, builtinMapNow(id)!]] : [])));
  const [defs, setDefs] = useState<Record<string, MapDef>>(have);
  useEffect(() => {
    let live = true;
    setDefs(have());
    for (const id of ids) if (!builtinMapNow(id)) void loadBuiltinMap(id).then((d) => live && d && setDefs((s) => (s[id] === d ? s : { ...s, [id]: d })), () => {});
    return () => void (live = false);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return defs;
}
