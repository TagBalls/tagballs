import type { MapDef } from '../shared/map';
import { HAS, charsOf, floorOf } from '../shared/mapSearch';
import { mapQuality } from '../shared/mapQuality';
import { mapTags } from '../shared/mapTags';
import { BUILTIN_BY_ID, LISTED_MAPS, builtinAdded, isImported } from '../shared/maps';
import type { Db, Sql } from './db';
import { qualityOf } from './mapQuality';
import { vocabAdd } from './mapFts';
import { mapEditors } from './coEditors';

/* bump to re-index every map once (a new column, a new tokenizer) */
const INDEX_V = '4';
const TAGS_V = '1';
/* Each sort key has an index holding the order (the key, then plays for the views, then rid: a list's ORDER BY ends with
   rid so pages never shuffle) and every filter column, so a page and the pages before it are read from the index
   alone. The views' scores are NULL until a map qualifies (WHERE key IS NOT NULL reads only those). */
const SORT_INDEX: Record<string, string> = {
  created: 'created, rid', updated: 'updated, rid', name: 'name, rid', floor: 'floor, rid', plays: 'plays, rid', week: 'week, plays, rid',
  favs: 'favs, rid', up: 'up, rid', ratio: 'ratio, rid', hot: 'hot, plays, rid', trend: 'trend, plays, rid', top: 'top, plays, rid', promise: 'promise, plays, rid',
};
const FILTER_COLS = 'visibility, queue, quality, builtin, imported, author_id';

const triggersOk = new WeakMap<Sql, boolean>();

export function mapIndexSchema(sql: Sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS map_search (
    id TEXT PRIMARY KEY, updated INTEGER NOT NULL, created INTEGER NOT NULL DEFAULT 0, author_id INTEGER, visibility TEXT NOT NULL DEFAULT 'public',
    name TEXT NOT NULL, author TEXT NOT NULL, src_author TEXT NOT NULL DEFAULT '', descr TEXT NOT NULL DEFAULT '',
    mode TEXT NOT NULL DEFAULT 'ctf', gravity REAL NOT NULL DEFAULT 0, chars TEXT NOT NULL DEFAULT '', floor INTEGER NOT NULL DEFAULT 0,
    quality INTEGER NOT NULL DEFAULT 0, w INTEGER NOT NULL DEFAULT 0, h INTEGER NOT NULL DEFAULT 0)`);
  /* every tag of the map, author and auto (shared/mapTags.ts), space-separated with a space at each end */
  for (const col of ['tags TEXT', 'card TEXT', 'editors TEXT']) {
    try {
      sql.exec(`ALTER TABLE map_search ADD COLUMN ${col}`);
    } catch {
      /* already there */
    }
  }
  sql.exec('CREATE TABLE IF NOT EXISTS map_tag (tag TEXT NOT NULL, id TEXT NOT NULL, PRIMARY KEY (tag, id))');
  sql.exec('CREATE INDEX IF NOT EXISTS map_tag_id ON map_tag(id)');
  sql.exec('CREATE INDEX IF NOT EXISTS map_search_listed ON map_search(visibility, author_id)');
  sql.exec('CREATE INDEX IF NOT EXISTS map_search_created ON map_search(created)');
  sql.exec('CREATE INDEX IF NOT EXISTS map_search_updated ON map_search(updated)');
  /* the fallback freshness check reads these from the index, not from the rows */
  sql.exec('CREATE INDEX IF NOT EXISTS maps_cover ON maps(id, updated, created, author_id, visibility, author)');
  /* (indexes only the old in-memory search needed) */
  for (const old of ['map_search_mode', 'map_search_floor', 'map_search_quality']) sql.exec(`DROP INDEX IF EXISTS ${old}`);
  /* a new INDEX_V: map_rank and map_fts are rebuilt from the maps (they hold nothing else; the scores follow) */
  const v = sql.get<{ value: string }>("SELECT value FROM site_settings WHERE key = 'map_index_v'")?.value;
  if (v !== INDEX_V) {
    for (const t of ['map_fts_vocab', 'map_fts', 'map_rank']) sql.exec(`DROP TABLE IF EXISTS ${t}`);
    sql.run("DELETE FROM site_settings WHERE key = 'map_rank_state'");
  }

  sql.exec(`CREATE TABLE IF NOT EXISTS map_rank (
    rid INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE,
    builtin INTEGER NOT NULL DEFAULT 0, imported INTEGER NOT NULL DEFAULT 0, visibility TEXT NOT NULL DEFAULT 'public', author_id INTEGER,
    queue TEXT NOT NULL DEFAULT 'ctf', quality INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL DEFAULT 0, updated INTEGER NOT NULL DEFAULT 0,
    name TEXT NOT NULL DEFAULT '' COLLATE NOCASE, floor INTEGER NOT NULL DEFAULT 0, mode TEXT NOT NULL DEFAULT 'ctf', pieces INTEGER NOT NULL DEFAULT 0,
    plays INTEGER NOT NULL DEFAULT 0, week INTEGER NOT NULL DEFAULT 0, last_played INTEGER NOT NULL DEFAULT 0,
    up INTEGER NOT NULL DEFAULT 0, down INTEGER NOT NULL DEFAULT 0, meh INTEGER NOT NULL DEFAULT 0, favs INTEGER NOT NULL DEFAULT 0,
    ratio REAL NOT NULL DEFAULT -1, wilson REAL NOT NULL DEFAULT 0,
    hot REAL, trend REAL, top REAL, promise REAL, picked INTEGER,
    prev INTEGER NOT NULL DEFAULT 0, players INTEGER NOT NULL DEFAULT 0)`);
  for (const col of ['prev INTEGER NOT NULL DEFAULT 0', 'players INTEGER NOT NULL DEFAULT 0']) {
    try {
      sql.exec(`ALTER TABLE map_rank ADD COLUMN ${col}`);
    } catch {
      /* (already there) */
    }
  }
  for (const [k, cols] of Object.entries(SORT_INDEX)) sql.exec(`CREATE INDEX IF NOT EXISTS map_rank_${k} ON map_rank(${cols}, ${FILTER_COLS})`);
  sql.exec(`CREATE INDEX IF NOT EXISTS map_rank_picked ON map_rank(picked, rid, ${FILTER_COLS}) WHERE picked IS NOT NULL`);
  /* one mode's newest or most played, without walking the others */
  sql.exec('CREATE INDEX IF NOT EXISTS map_rank_queue_created ON map_rank(queue, created, rid, visibility, quality, builtin, imported, author_id)');
  sql.exec('CREATE INDEX IF NOT EXISTS map_rank_queue_plays ON map_rank(queue, plays, rid, visibility, quality, builtin, imported, author_id)');
  /* tab and mode counts read this alone */
  sql.exec(`CREATE INDEX IF NOT EXISTS map_rank_tabs ON map_rank(visibility, queue, builtin, imported, quality, pieces)`);
  sql.exec('CREATE INDEX IF NOT EXISTS map_rank_author ON map_rank(author_id, queue)');
  sql.exec('CREATE INDEX IF NOT EXISTS map_rank_builtin ON map_rank(builtin, imported) WHERE builtin = 1');
  /* words: unicode61 folds case and accents; prefix indexes make cas* cheap */
  sql.exec(`CREATE VIRTUAL TABLE IF NOT EXISTS map_fts USING fts5(name, author, src_author, descr, tags, pieces, tokenize = 'unicode61 remove_diacritics 2', prefix = '2 3')`);
  sql.exec(`CREATE VIRTUAL TABLE IF NOT EXISTS map_fts_vocab USING fts5vocab(map_fts, 'col')`);

  sql.exec('CREATE TABLE IF NOT EXISTS map_dirty (id TEXT PRIMARY KEY)');
  let ok = true;
  try {
    sql.exec('CREATE TRIGGER IF NOT EXISTS map_dirty_ins AFTER INSERT ON maps BEGIN INSERT OR IGNORE INTO map_dirty (id) VALUES (new.id); END');
    sql.exec('CREATE TRIGGER IF NOT EXISTS map_dirty_upd AFTER UPDATE OF id, name, author_id, author, def, created, updated, visibility ON maps BEGIN INSERT OR IGNORE INTO map_dirty (id) VALUES (old.id); INSERT OR IGNORE INTO map_dirty (id) VALUES (new.id); END');
    sql.exec('CREATE TRIGGER IF NOT EXISTS map_dirty_del AFTER DELETE ON maps BEGIN INSERT OR IGNORE INTO map_dirty (id) VALUES (old.id); END');
  } catch (e) {
    ok = false;
    console.error('map index: no triggers, comparing rows instead', e);
  }
  triggersOk.set(sql, ok);
  if (v !== INDEX_V) {
    sql.run('INSERT OR IGNORE INTO map_dirty (id) SELECT id FROM maps');
    sql.run('INSERT OR IGNORE INTO map_dirty (id) SELECT id FROM map_search');
    sql.run("INSERT INTO site_settings (key, value, updated) VALUES ('map_index_v', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated = excluded.updated", INDEX_V, Date.now());
  }
  if (sql.get<{ value: string }>("SELECT value FROM site_settings WHERE key = 'map_tags_v'")?.value !== TAGS_V) {
    sql.run('INSERT OR IGNORE INTO map_dirty (id) SELECT id FROM maps');
    sql.run("INSERT INTO site_settings (key, value, updated) VALUES ('map_tags_v', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated = excluded.updated", TAGS_V, Date.now());
  }
}

/* the index's tags column */
const tagsOf = (def: MapDef) => {
  try {
    return ` ${mapTags(def).join(' ')} `;
  } catch {
    return ' ';
  }
};
const scoreOf = (def: MapDef) => {
  try {
    return mapQuality(def).score;
  } catch {
    return 0;
  }
};

/* ---------- list cards ---------- */

/* A card draws its preview from the tiles, so it carries them, but never a huge map's: past CARD_CELLS a card gets a
   preview grid of at most CARD_W × CARD_H (each cell the commonest non-floor tile of its block, so walls and pieces
   show), marked `preview: true`, without the per-cell extras that wouldn't line up. Scripts never ride on cards. The
   whole map loads on the map page, Play or Remix. */
const CARD_CELLS = 20_000;
const CARD_W = 160;
const CARD_H = 100;
const CELL_KEYED = ['links', 'portals', 'oneWay', 'oneWayWeight', 'signs', 'holes', 'conveyorSpeed', 'tileTeam', 'bumperKick', 'wallMat', 'pieceOpts', 'shapes', 'drawn', 'wallStyle', 'portalRest', 'tileRest', 'puPick', 'puRotate', 'traps', 'contraptions', 'terrain', 'marks', 'spawnZones', 'objects', 'tracks', 'layers', 'art', 'checkpointsAt'];

const cellsOf = (tiles: string[]) => tiles.length * tiles.reduce((m, r) => Math.max(m, r.length), 0);
/* map_search.card holds the card only for these ('' for the rest, whose card is the map less its script) */
const needsPreview = (tiles: unknown) => Array.isArray(tiles) && cellsOf(tiles) > CARD_CELLS;
export function cardOf(def: MapDef): MapDef {
  const { script: _s, ...rest } = def as MapDef & { script?: unknown };
  const tiles = Array.isArray(def.tiles) ? def.tiles : [];
  const h = tiles.length, w = tiles.reduce((m, r) => Math.max(m, r.length), 0);
  if (w * h <= CARD_CELLS) return rest as MapDef;
  const k = Math.max(Math.ceil(w / CARD_W), Math.ceil(h / CARD_H));
  const out: string[] = [];
  for (let y = 0; y < h; y += k) {
    let row = '';
    for (let x = 0; x < w; x += k) {
      const n: Record<string, number> = {};
      let best = ' ', bestN = 0;
      for (let dy = 0; dy < k && y + dy < h; dy++) {
        const r = tiles[y + dy];
        for (let dx = 0; dx < k && x + dx < r.length; dx++) {
          let c = r[x + dx];
          if ('1379'.includes(c)) c = '#';
          /* floor counts a little less, so a block that's half wall reads as wall */
          const v = (n[c] = (n[c] ?? 0) + (c === '.' || c === ' ' ? 1 : 1.5));
          if (v > bestN) (best = c), (bestN = v);
        }
      }
      row += best;
    }
    out.push(row);
  }
  const slim = Object.fromEntries(Object.entries(rest).filter(([key]) => !CELL_KEYED.includes(key))) as unknown as MapDef;
  return { ...slim, tiles: out, preview: true } as MapDef;
}

/* ---------- the FTS row ---------- */

/* the pieces column: each has: word whose tiles are on the map (portal and portals both), its queue, and ctf for
   capture the flag maps, so a plain "portals" or "rally" finds maps that have it (as shared/mapSearch.ts matchDoc) */
const HAS_KEYS = Object.keys(HAS);
function piecesOf(chars: string, mode: string, gravity: number) {
  const out = HAS_KEYS.filter((k) => [...HAS[k]].some((c) => chars.includes(c)));
  out.push(gravity ? 'gravity' : mode);
  if (mode === 'ctf' && gravity) out.push('ctf');
  return out.join(' ');
}
/* has: as a bit per kind of piece (map_rank.pieces), so has:portal is a column test, not a word search */
const PIECE_GROUPS = [...new Set(Object.values(HAS))];
export const pieceBit = (h: string) => (HAS[h] ? 1 << PIECE_GROUPS.indexOf(HAS[h]) : 0);
const pieceBits = (chars: string) => PIECE_GROUPS.reduce((n, set, i) => ([...set].some((c) => chars.includes(c)) ? n | (1 << i) : n), 0);
/* tags as single tokens: team-play is teamplay */
const ftsTag = (t: string) => t.replace(/-/g, '');

interface FtsDoc { name: string; author: string; src_author: string; descr: string; tags: string; pieces: string }

function writeFts(sql: Sql, rid: number, doc: FtsDoc | null) {
  const old = sql.get<{ name: string; author: string; src_author: string; descr: string; tags: string; pieces: string }>('SELECT name, author, src_author, descr, tags, pieces FROM map_fts WHERE rowid = ?', rid);
  /* the same text as before: nothing to write (every built-in map after each restart, most re-indexed published maps) */
  if (old && doc && old.name === doc.name && old.author === doc.author && old.src_author === doc.src_author && old.descr === doc.descr && old.tags === doc.tags && old.pieces === doc.pieces) return;
  if (old) {
    vocabAdd(sql, old, -1);
    sql.run('DELETE FROM map_fts WHERE rowid = ?', rid);
  }
  if (!doc) return;
  sql.run('INSERT INTO map_fts (rowid, name, author, src_author, descr, tags, pieces) VALUES (?, ?, ?, ?, ?, ?, ?)', rid, doc.name, doc.author, doc.src_author, doc.descr, doc.tags, doc.pieces);
  vocabAdd(sql, doc, 1);
}

interface RankBase { id: string; builtin: number; imported: number; visibility: string; author_id: number | null; queue: string; mode: string; quality: number; created: number; updated: number; name: string; floor: number; pieces: number }
const RANK_KEYS = ['builtin', 'imported', 'visibility', 'author_id', 'queue', 'mode', 'quality', 'created', 'updated', 'name', 'floor', 'pieces'] as const;
function writeRank(sql: Sql, b: RankBase): number {
  /* the row as it is: unchanged, no write (each write rewrites the row's ~20 sort indexes, 21 billed rows) */
  const cur = sql.get<RankBase & { rid: number }>(`SELECT rid, ${RANK_KEYS.join(', ')} FROM map_rank WHERE id = ?`, b.id);
  if (cur && RANK_KEYS.every((k) => cur[k] === b[k])) return cur.rid;
  sql.run(
    `INSERT INTO map_rank (id, builtin, imported, visibility, author_id, queue, mode, quality, created, updated, name, floor, pieces) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET builtin = excluded.builtin, imported = excluded.imported, visibility = excluded.visibility, author_id = excluded.author_id,
     queue = excluded.queue, mode = excluded.mode, quality = excluded.quality, created = excluded.created, updated = excluded.updated, name = excluded.name, floor = excluded.floor, pieces = excluded.pieces`,
    b.id, b.builtin, b.imported, b.visibility, b.author_id, b.queue, b.mode, b.quality, b.created, b.updated, b.name, b.floor, b.pieces,
  );
  return sql.get<{ rid: number }>('SELECT rid FROM map_rank WHERE id = ?', b.id)!.rid;
}

/* a map's tags: only the ones that changed are written */
function writeTags(sql: Sql, id: string, tags: readonly string[]) {
  const want = new Set(tags);
  const have = new Set(sql.all<{ tag: string }>('SELECT tag FROM map_tag WHERE id = ?', id).map((r) => r.tag));
  for (const t of have) if (!want.has(t)) sql.run('DELETE FROM map_tag WHERE tag = ? AND id = ?', t, id);
  for (const t of want) if (!have.has(t)) sql.run('INSERT OR IGNORE INTO map_tag (tag, id) VALUES (?, ?)', t, id);
}

function dropMap(sql: Sql, id: string) {
  const rid = sql.get<{ rid: number }>('SELECT rid FROM map_rank WHERE id = ?', id)?.rid;
  if (rid !== undefined) {
    writeFts(sql, rid, null);
    sql.run('DELETE FROM map_rank WHERE rid = ?', rid);
  }
  sql.run('DELETE FROM map_search WHERE id = ?', id);
  sql.run('DELETE FROM map_tag WHERE id = ?', id);
}

/* how many times the index changed (searchCatalog's count cache keys on it) */
let version = 0;
export const indexVersion = () => version;
export const bumpIndex = () => void version++;

/* brings the index up to date (at most `limit` maps this call; the rest stay dirty for the next); answers how many
   maps were (re)indexed */
export function refreshMapIndex(sql: Sql, limit = Infinity): number {
  if (triggersOk.get(sql) === false) markStale(sql);
  const dirty = sql.all<{ id: string }>(`SELECT id FROM map_dirty${Number.isFinite(limit) ? ` LIMIT ${Math.max(1, Math.floor(limit))}` : ''}`);
  for (const { id } of dirty) {
    const r = sql.get<{ id: string; def: string; updated: number; created: number; author_id: number | null; visibility: string; author: string }>(
      'SELECT id, def, updated, created, author_id, visibility, author FROM maps WHERE id = ?', id,
    );
    let def: MapDef | null = null;
    try {
      def = r ? (JSON.parse(r.def) as MapDef) : null;
    } catch {
      def = null;
    }
    if (!r || !def) dropMap(sql, id);
    else {
      const tiles = Array.isArray(def.tiles) ? def.tiles : [];
      const chars = charsOf(tiles), floor = floorOf(tiles), quality = scoreOf(def), tags = tagsOf(def);
      const mode = def.mode ?? 'ctf', gravity = Number(def.gravity) || 0;
      const name = String(def.name ?? ''), srcAuthor = String(def.source?.author ?? ''), descr = String(def.description ?? '');
      /* credited co-editors: on cards as shown, and found by account and display name */
      const eds = mapEditors(sql, r.id);
      const authors = [r.author, ...eds.flatMap((e) => (e.display && e.display !== e.name ? [e.name, e.display] : [e.name]))].join(' ');
      sql.run(
        `INSERT INTO map_search (id, updated, created, author_id, visibility, name, author, src_author, descr, mode, gravity, chars, floor, quality, w, h, tags, card, editors)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET updated = excluded.updated, created = excluded.created, author_id = excluded.author_id,
         visibility = excluded.visibility, name = excluded.name, author = excluded.author, src_author = excluded.src_author,
         descr = excluded.descr, mode = excluded.mode, gravity = excluded.gravity, chars = excluded.chars, floor = excluded.floor,
         quality = excluded.quality, w = excluded.w, h = excluded.h, tags = excluded.tags, card = excluded.card, editors = excluded.editors`,
        r.id, r.updated, r.created, r.author_id, r.visibility, name, r.author, srcAuthor, descr, mode, gravity, chars, floor, quality,
        tiles.reduce((w, t) => Math.max(w, t.length), 0), tiles.length, tags, needsPreview(tiles) ? JSON.stringify(cardOf(def)) : '',
        eds.length ? JSON.stringify(eds.map((e) => e.display || e.name)) : '',
      );
      const tagList = tags.split(' ').filter(Boolean);
      writeTags(sql, r.id, tagList);
      const rid = writeRank(sql, { id: r.id, builtin: 0, imported: 0, visibility: r.visibility, author_id: r.author_id, queue: gravity ? 'gravity' : mode, mode, quality, created: r.created, updated: r.updated, name, floor, pieces: pieceBits(chars) });
      writeFts(sql, rid, { name, author: authors, src_author: srcAuthor, descr, tags: tagList.map(ftsTag).join(' '), pieces: piecesOf(chars, mode, gravity) });
    }
    sql.run('DELETE FROM map_dirty WHERE id = ?', id);
  }
  if (dirty.length) version++;
  return dirty.length;
}

/* without triggers: maps whose row is missing or out of date, and rows of deleted maps, are dirty */
function markStale(sql: Sql) {
  sql.run(`INSERT OR IGNORE INTO map_dirty (id) SELECT m.id FROM maps m LEFT JOIN map_search s ON s.id = m.id
    WHERE s.id IS NULL OR s.card IS NULL OR s.updated <> m.updated OR s.visibility <> m.visibility OR s.author <> m.author OR s.author_id IS NOT m.author_id`);
  sql.run("INSERT OR IGNORE INTO map_dirty (id) SELECT id FROM map_rank WHERE builtin = 0 AND id NOT IN (SELECT id FROM maps)");
}

/* ---------- built-in maps ---------- */

const builtinSeen = new WeakMap<Sql, Map<string, { def: MapDef; quality: number }>>();
const builtinQuality = new WeakMap<MapDef, number>();
function builtinQualityOf(db: Db, def: MapDef): number {
  let q = builtinQuality.get(def);
  if (q === undefined) builtinQuality.set(def, (q = qualityOf(db, def)));
  return q;
}
const builtinCards = new WeakMap<MapDef, MapDef>();
export const builtinCard = (def: MapDef) => {
  let c = builtinCards.get(def);
  if (!c) builtinCards.set(def, (c = cardOf(def)));
  return c;
};

export function syncBuiltins(db: Db) {
  const sql = db.sql;
  let seen = builtinSeen.get(sql);
  if (!seen) {
    builtinSeen.set(sql, (seen = new Map()));
    /* built-in maps no longer listed */
    const ids = new Set(LISTED_MAPS.map((m) => m.id));
    for (const r of sql.all<{ id: string }>('SELECT id FROM map_rank WHERE builtin = 1')) if (!ids.has(r.id)) dropMap(sql, r.id);
  }
  let changed = false;
  for (const m of LISTED_MAPS) {
    const def = BUILTIN_BY_ID[m.id] ?? m;
    const quality = builtinQualityOf(db, def);
    const was = seen.get(m.id);
    if (was && was.def === def && was.quality === quality) continue;
    seen.set(m.id, { def, quality });
    changed = true;
    const tiles = def.tiles ?? [];
    const created = builtinAdded(m.id);
    const mode = def.mode ?? 'ctf', gravity = Number(def.gravity) || 0, chars = charsOf(tiles);
    const rid = writeRank(sql, { id: m.id, builtin: 1, imported: isImported(m.id) ? 1 : 0, visibility: 'public', author_id: null, queue: gravity ? 'gravity' : mode, mode, quality, created, updated: created, name: def.name, floor: floorOf(tiles), pieces: pieceBits(chars) });
    if (!was || was.def !== def) {
      const tagList = tagsOf(def).split(' ').filter(Boolean);
      writeFts(sql, rid, { name: def.name, author: def.author ?? '', src_author: def.source?.author ?? '', descr: def.description ?? '', tags: tagList.map(ftsTag).join(' '), pieces: piecesOf(chars, mode, gravity) });
      writeTags(sql, m.id, tagList);
    }
  }
  if (changed) version++;
}
