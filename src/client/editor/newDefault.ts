import { blankMap, type MapDef } from '../../shared/map';
import { api } from '../lib/api';
import { blankOf } from './stamps';
import { emptyMap } from './clearMap';

export type Fill = 'walled' | 'floor' | 'empty';
export const FILL_NAMES: Record<Fill, string> = { walled: 'Wall border', floor: 'All floor', empty: 'Empty space' };
export type NewDefault =
  | { k: 'blank'; w: number; h: number; mode: MapDef['mode']; fill: Fill }
  | { k: 'builtin'; id: string; name: string }
  | { k: 'mine'; id: string; name: string };
export const FIRST_DEFAULT: NewDefault = { k: 'blank', w: 36, h: 22, mode: 'ctf', fill: 'walled' };
const KEY = 'tb.editor.newDefault';

export function readDefault(): NewDefault {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (v?.k === 'blank' && Number.isInteger(v.w) && Number.isInteger(v.h) && typeof v.mode === 'string' && (v.fill === 'walled' || v.fill === 'floor' || v.fill === 'empty')) return v;
    if ((v?.k === 'builtin' || v?.k === 'mine') && typeof v.id === 'string' && typeof v.name === 'string') return v;
  } catch {
    /* storage off */
  }
  return FIRST_DEFAULT;
}
export function writeDefault(d: NewDefault) {
  try { localStorage.setItem(KEY, JSON.stringify(d)); } catch { /* this visit */ }
}
/* a blank map of a size and mode, started as `fill` says */
export function blankFrom(w: number, h: number, mode: MapDef['mode'], fill: Fill): MapDef {
  if (fill === 'floor') return blankOf(w, h, mode);
  if (fill === 'empty') return { ...emptyMap(w, h), mode };
  return { ...blankMap(w, h), mode };
}
/* the default in a few words: "36×22 · Wall border · Capture the flag" or the template's name */
export function defaultWords(d: NewDefault, modeName: (m: string) => string): string {
  return d.k === 'blank' ? `${d.w}×${d.h} · ${FILL_NAMES[d.fill]} · ${modeName(d.mode)}` : d.name;
}
/* a map made from a template: a fresh starting copy, linked to nothing */
export function fromTemplate(def: MapDef): MapDef {
  const out: MapDef = { ...JSON.parse(JSON.stringify(def)), id: 'new' };
  delete out.source;
  return out;
}

/* ---------- your templates ---------- */
export const TEMPLATES_MAX = 20;
export interface TemplateRow { id: string; name: string; w: number; h: number; mode: string; updated: number }
interface LocalTemplate extends TemplateRow { map: MapDef }
const LKEY = 'tb.editor.templates';
const readLocal = (): LocalTemplate[] => {
  try {
    const v = JSON.parse(localStorage.getItem(LKEY) || '[]');
    return Array.isArray(v) ? v.filter((t) => t && typeof t.id === 'string' && Array.isArray(t.map?.tiles)) : [];
  } catch {
    return [];
  }
};
const writeLocal = (l: LocalTemplate[]) => {
  try {
    localStorage.setItem(LKEY, JSON.stringify(l));
    return true;
  } catch {
    return false;
  }
};
const sizeOf = (d: MapDef) => ({ w: Math.max(0, ...d.tiles.map((r) => r.length)), h: d.tiles.length });

export async function listTemplates(signedIn: boolean): Promise<TemplateRow[]> {
  if (signedIn) return (await api<{ templates: TemplateRow[] }>('/templates')).templates;
  return readLocal().map(({ map: _m, ...r }) => r).sort((a, b) => b.updated - a.updated);
}
export async function getTemplate(signedIn: boolean, id: string): Promise<MapDef | null> {
  if (signedIn) {
    try {
      return (await api<{ template: { map: MapDef } }>(`/templates/${encodeURIComponent(id)}`)).template.map;
    } catch {
      return null;
    }
  }
  return readLocal().find((t) => t.id === id)?.map ?? null;
}
export async function saveTemplate(signedIn: boolean, name: string, def: MapDef): Promise<TemplateRow> {
  const map = fromTemplate({ ...def, name });
  if (signedIn) return (await api<{ template: TemplateRow }>('/templates', { method: 'POST', body: { name, map } })).template;
  const l = readLocal();
  if (l.length >= TEMPLATES_MAX) throw new Error(`You have ${TEMPLATES_MAX} templates. Delete one to make room.`);
  const row: LocalTemplate = { id: `lt-${Math.random().toString(36).slice(2, 10)}`, name, ...sizeOf(map), mode: map.mode, updated: Date.now(), map };
  if (!writeLocal([row, ...l])) throw new Error('This device has no room for it. Sign in to keep templates in your account.');
  const { map: _m, ...out } = row;
  return out;
}
export async function renameTemplate(signedIn: boolean, id: string, name: string) {
  if (signedIn) return void (await api(`/templates/${encodeURIComponent(id)}`, { method: 'PATCH', body: { name } }));
  writeLocal(readLocal().map((t) => (t.id === id ? { ...t, name, map: { ...t.map, name }, updated: Date.now() } : t)));
}
export async function deleteTemplate(signedIn: boolean, id: string) {
  if (signedIn) return void (await api(`/templates/${encodeURIComponent(id)}`, { method: 'DELETE' }));
  writeLocal(readLocal().filter((t) => t.id !== id));
}
