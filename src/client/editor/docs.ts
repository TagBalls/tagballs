/* Several maps at once (editor/tabsLive.ts): the maps this device keeps, one per document, and which browser tab is
   editing which.

   Storage (localStorage):
   - `tb.edoc.<key>`: one map and its save state ({ def, draftId, synced, base, okey, at }). The key is the map's own
     for good (`l` + 8 letters), whether or not it has an account draft yet; the URL is /editor?d=<key> until it has
     one, then /editor?draft=<id> (a draft opens its device copy when that has edits not saved yet).
   - `tb.edocs`: the list, newest first ({ k, name, at, draftId, w, h }), at most DOC_MAX; the oldest copies already
     saved to an account go first when the device runs out of room.
   - `tagballs.editorDraft` + `…Meta` (one draft per device, before): moved into a document the first time the editor
     opens (migrateLegacy), and again if an older tab writes it later.
   Per browser tab (sessionStorage `tb.etabs`): its editor tabs ({ tid, k?, url, name }) and the one shown, so a reload
   brings them back. A new window starts with none (opened with noopener) and shows the map in its URL.

   Who's editing (localStorage `tb.elive.<tab id>`, one per browser tab, refreshed every few seconds): the document it
   shows and whether it edits it ({ k, edit, since, at }). A tab opening a map another live tab edits shows it read-only
   and follows that tab's saves; "Edit here" takes it over (the later `since` wins), and the other tab steps back.
   Storage events tell the others at once; an entry not refreshed for LIVE_STALE ms is gone (a closed or crashed tab). */
import type { MapDef } from '../../shared/map';

export const DOC_PREFIX = 'tb.edoc.';
const INDEX = 'tb.edocs';
const LEGACY_DRAFT = 'tagballs.editorDraft';
const LEGACY_META = 'tagballs.editorDraftMeta';
const SESSION = 'tb.etabs';
export const LIVE_PREFIX = 'tb.elive.';
const DOC_MAX = 40;
const LIVE_STALE = 15_000;
export const LIVE_BEAT = 4_000;

interface DocMeta { draftId: string | null; synced: boolean; base: number | null; okey: string | null }
export interface LocalDoc extends DocMeta { def: MapDef; at: number }
export interface DocRow { k: string; name: string; at: number; draftId: string | null; w: number; h: number }

const okDef = (d: unknown): d is MapDef => !!d && typeof d === 'object' && Array.isArray((d as MapDef).tiles) && (d as MapDef).tiles.length > 0;
const read = <T>(k: string, fallback: T): T => {
  try {
    const v = localStorage.getItem(k);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
};

export function newDocKey(): string {
  for (;;) {
    const k = 'l' + Math.random().toString(36).slice(2, 10);
    if (/^l[a-z0-9]{6,}$/.test(k) && !localStorage.getItem(DOC_PREFIX + k)) return k;
  }
}
export const isDocKey = (k: string | null | undefined): k is string => !!k && /^l[a-z0-9]{6,12}$/.test(k);

export function listDocs(): DocRow[] {
  const l = read<DocRow[]>(INDEX, []);
  return Array.isArray(l) ? l.filter((r) => r && isDocKey(r.k)) : [];
}
function writeIndex(l: DocRow[]) {
  try {
    localStorage.setItem(INDEX, JSON.stringify(l));
  } catch {
    /* the list is rebuilt from what's there */
  }
}
export function readDoc(k: string): LocalDoc | null {
  if (!isDocKey(k)) return null;
  const v = read<Partial<LocalDoc> | null>(DOC_PREFIX + k, null);
  if (!v || !okDef(v.def)) return null;
  return {
    def: v.def,
    draftId: typeof v.draftId === 'string' ? v.draftId : null,
    synced: v.synced !== false,
    base: typeof v.base === 'number' ? v.base : null,
    okey: typeof v.okey === 'string' ? v.okey : null,
    at: typeof v.at === 'number' ? v.at : 0,
  };
}
/* the document holding an account draft, if this device has one */
export function docForDraft(draftId: string): string | null {
  return listDocs().find((r) => r.draftId === draftId)?.k ?? null;
}
/* Saves a map as document k (newest in the list). False when the device is out of room even after letting the
   oldest copies already in an account go. */
export function writeDoc(k: string, def: MapDef, meta: DocMeta): boolean {
  const at = Date.now();
  const body = JSON.stringify({ def, ...meta, at });
  const row: DocRow = { k, name: def.name || 'Untitled', at, draftId: meta.draftId, w: Math.max(0, ...def.tiles.map((r) => r.length)), h: def.tiles.length };
  let list = [row, ...listDocs().filter((r) => r.k !== k)];
  for (let tries = 0; tries < 12; tries++) {
    try {
      localStorage.setItem(DOC_PREFIX + k, body);
      break;
    } catch {
      /* full: the oldest synced copy goes (it's in the account), else the oldest of all but this one */
      const victim = [...list].reverse().find((r) => r.k !== k && r.draftId && !live().some((e) => e.k === r.k)) ?? (tries > 6 ? [...list].reverse().find((r) => r.k !== k) : undefined);
      if (!victim) return false;
      list = list.filter((r) => r.k !== victim.k);
      try { localStorage.removeItem(DOC_PREFIX + victim.k); } catch { /* storage off */ }
      if (tries === 11) return false;
    }
  }
  /* past DOC_MAX: the oldest saved-to-account copies go first */
  while (list.length > DOC_MAX) {
    const victim = [...list].reverse().find((r) => r.draftId) ?? list[list.length - 1];
    list = list.filter((r) => r.k !== victim.k);
    try { localStorage.removeItem(DOC_PREFIX + victim.k); } catch { /* storage off */ }
  }
  writeIndex(list);
  return true;
}
/* its draft id and save state, the map untouched (a sync finished, a guest map moved to the account) */
export function setDocMeta(k: string, meta: Partial<DocMeta>) {
  const d = readDoc(k);
  if (!d) return;
  try {
    localStorage.setItem(DOC_PREFIX + k, JSON.stringify({ ...d, ...meta }));
  } catch {
    return;
  }
  if (meta.draftId !== undefined) writeIndex(listDocs().map((r) => (r.k === k ? { ...r, draftId: meta.draftId ?? null } : r)));
}
export function dropDoc(k: string) {
  try { localStorage.removeItem(DOC_PREFIX + k); } catch { /* storage off */ }
  writeIndex(listDocs().filter((r) => r.k !== k));
}
/* the newest map on this device (Practice and the Sandbox play "the map in the editor" offline) */
export function newestDocDef(): MapDef | null {
  for (const r of listDocs()) {
    const d = readDoc(r.k);
    if (d) return d.def;
  }
  return null;
}

/* The one draft an older editor kept, as a document (its key), or null. Its draft id finds the document already
   holding that draft, so a later copy from an older tab lands there. */
export function migrateLegacy(): string | null {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(LEGACY_DRAFT);
  } catch {
    return null;
  }
  if (!raw) return null;
  const done = () => {
    try {
      localStorage.removeItem(LEGACY_DRAFT);
      localStorage.removeItem(LEGACY_META);
    } catch {
      /* storage off */
    }
  };
  let def: unknown;
  try {
    def = JSON.parse(raw);
  } catch {
    def = null;
  }
  /* (nothing usable: it goes; out of room: it stays where it is for the next try) */
  if (!okDef(def)) {
    done();
    return null;
  }
  const meta = read<Record<string, unknown>>(LEGACY_META, {});
  const draftId = typeof meta.draftId === 'string' ? meta.draftId : null;
  const k = (draftId && docForDraft(draftId)) || newDocKey();
  done();
  const ok = writeDoc(k, def, { draftId, synced: meta.synced !== false, base: typeof meta.base === 'number' ? meta.base : null, okey: typeof meta.okey === 'string' ? meta.okey : null });
  if (ok) return k;
  try {
    localStorage.setItem(LEGACY_DRAFT, raw);
    localStorage.setItem(LEGACY_META, JSON.stringify(meta));
  } catch {
    /* nothing more to do */
  }
  return null;
}

/* ---------- this browser tab's editor tabs ---------- */

export interface TabRow { tid: string; k: string | null; url: string; name: string }
export function readSession(): { tabs: TabRow[]; active: string | null } {
  try {
    const v = JSON.parse(sessionStorage.getItem(SESSION) || 'null');
    if (v && Array.isArray(v.tabs)) return { tabs: v.tabs.filter((t: TabRow) => t && typeof t.tid === 'string' && typeof t.url === 'string'), active: typeof v.active === 'string' ? v.active : null };
  } catch {
    /* none */
  }
  return { tabs: [], active: null };
}
export function writeSession(tabs: TabRow[], active: string | null) {
  try {
    sessionStorage.setItem(SESSION, JSON.stringify({ tabs, active }));
  } catch {
    /* this visit only */
  }
}
export const newTid = () => 't' + Math.random().toString(36).slice(2, 9);

/* ---------- who's editing what ---------- */

interface LiveEntry { tab: string; k: string | null; edit: boolean; since: number; at: number }
/* every other live browser tab's entry (stale ones are cleared) */
export function live(except?: string): LiveEntry[] {
  const out: LiveEntry[] = [];
  const now = Date.now();
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (!key?.startsWith(LIVE_PREFIX)) continue;
      const tab = key.slice(LIVE_PREFIX.length);
      if (tab === except) continue;
      const v = read<Partial<LiveEntry> | null>(key, null);
      if (!v || typeof v.at !== 'number' || now - v.at > LIVE_STALE) {
        localStorage.removeItem(key);
        continue;
      }
      out.push({ tab, k: typeof v.k === 'string' ? v.k : null, edit: v.edit === true, since: typeof v.since === 'number' ? v.since : 0, at: v.at });
    }
  } catch {
    /* storage off: no one else */
  }
  return out;
}
export function writeLive(tab: string, e: Omit<LiveEntry, 'tab' | 'at'>) {
  try {
    localStorage.setItem(LIVE_PREFIX + tab, JSON.stringify({ ...e, at: Date.now() }));
  } catch {
    /* storage off */
  }
}
export function clearLive(tab: string) {
  try { localStorage.removeItem(LIVE_PREFIX + tab); } catch { /* storage off */ }
}
/* another live tab editing document k (the one that wins: the latest `since`) */
export function editorOf(k: string, except: string): LiveEntry | null {
  return live(except).filter((e) => e.k === k && e.edit).sort((a, b) => b.since - a.since)[0] ?? null;
}
