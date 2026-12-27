/* My maps as a small file system (server: src/server/mapFiles.ts, collaborators: src/server/mapShares.ts; client:
 src/client/ui/mapFiles.tsx). */
import type { MapVisibility } from './mapVisibility';

export type ShareRole = 'editor' | 'viewer';
export type DocRole = 'owner' | ShareRole;
export const isShareRole = (r: unknown): r is ShareRole => r === 'editor' || r === 'viewer';
export const ROLE_LABEL: Record<DocRole, string> = { owner: 'Owner', editor: 'Can edit', viewer: 'Can view' };

const TRASH_DAYS = 30;
export const TRASH_MS = TRASH_DAYS * 86_400_000;
export const FOLDER_NAME_MAX = 40;
export const FOLDERS_MAX = 100;
export const COLLABORATORS_MAX = 20;

export interface Folder { id: number; name: string; parent: number | null }

/* one row in My maps. key: the draft id (d-...) or the published map's id (u-...) */
export interface FileItem {
  key: string;
  kind: 'draft' | 'map' | 'shared';
  name: string;
  updated: number;
  w: number;
  h: number;
  mode: string;
  /* a draft: the published map it updates. A published map: its visibility */
  published?: string | null;
  visibility?: MapVisibility;
  plays: number;
  folder: number | null;
  /* when it went to the trash (ms), or null */
  trashed: number | null;
  /* a published map staff archived (server/mapPins.ts): listed only under Archived */
  archived?: boolean;
  /* a small picture of the map: rows of tile characters (thumbRows) */
  thumb: string[];
  owner?: string;
  role?: DocRole;
  /* your own drafts: how many people it's shared with */
  people?: number;
}

/* an invite to a map you haven't answered */
export interface ShareInvite { doc: string; name: string; owner: string; role: ShareRole; at: number }

export interface FilesList {
  folders: Folder[];
  items: FileItem[];
  invites: ShareInvite[];
  drafts: { count: number; max: number };
}

/* a person on a shared map */
export interface SharePerson { id: number; name: string; display: string | null; role: DocRole; pending: boolean }

/* the bell's share invite (notify.ts) */
export interface ShareNote { doc: string; map: string; role: ShareRole; pending: boolean; active?: boolean }

/* What a thumbnail keeps from a block of tiles, most important first: flags and goals, then walls, then the rest. */
const RANK: Record<string, number> = { R: 9, B: 9, Y: 9, Q: 9, e: 9, '[': 8, ']': 8, '#': 7, '=': 7, '7': 6, '9': 6, '1': 6, '3': 6, '*': 5, '@': 5, G: 5, w: 5, '~': 7, '&': 7, $: 7, O: 4, t: 6, T: 6, N: 6, S: 6, E: 6, W: 6, H: 6, L: 6, M: 6, C: 6, '8': 2, '2': 2, '4': 2, '6': 2, f: 2, y: 2, l: 2, a: 2, c: 3, P: 3, d: 6, D: 3, U: 3, I: 3, J: 3, K: 3, o: 4, m: 4, n: 4, p: 4, '%': 4, '(': 3, ')': 3, '±': 3, r: 3, b: 3, g: 3, h: 3, j: 3, k: 3, x: 3, i: 2, u: 2, '.': 1, ' ': 0 };

/* A map shrunk to at most maxW by maxH tiles, for previews in lists. */
export function thumbRows(tiles: string[], maxW = 48, maxH = 30): string[] {
  const h = tiles.length, w = Math.max(0, ...tiles.map((r) => r.length));
  if (!h || !w) return [];
  const k = Math.max(1, Math.ceil(Math.max(w / maxW, h / maxH)));
  if (k === 1) return tiles.map((r) => r.padEnd(w, ' '));
  const out: string[] = [];
  for (let y = 0; y < h; y += k) {
    let row = '';
    for (let x = 0; x < w; x += k) {
      let best = ' ', rank = -1;
      for (let yy = y; yy < Math.min(h, y + k); yy++) {
        const r = tiles[yy];
        for (let xx = x; xx < Math.min(w, x + k); xx++) {
          const c = r[xx] ?? ' ';
          const v = RANK[c] ?? 2;
          if (v > rank) {
            rank = v;
            best = c;
          }
        }
      }
      row += best;
    }
    out.push(row);
  }
  return out;
}

/* What a map is made of, for spotting the same map twice (the batch import, shared/mapBatch.ts; GET /api/files/hashes):
   its mode and its tiles, so a copy under another name, author or file still matches. FNV-1a twice, 64 bits. */
export function contentHash(mode: unknown, tiles: unknown): string {
  const s = `${typeof mode === 'string' ? mode : 'ctf'}\n${Array.isArray(tiles) ? tiles.join('\n') : ''}`;
  let a = 0x811c9dc5, b = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c, 0x01000193 + 2) >>> 0;
  }
  return a.toString(36) + b.toString(36);
}
