/* The forums' sections and subforums (shared/forums.ts FORUM_SECTIONS is the starting set): a table in the forum
   object's SQLite, so staff change them from the Sections panel (forum.ts sectionAdmin) without a deploy. One level
   deep: a section with no parent is a parent; a subforum has one. Each has a name, a line under it, who starts
   threads (everyone, or staff only), whether new threads start with replies off, a pin to the top of its parent, an
   order, and archived (off the home, no new threads, its threads still open by link).

   Seeded once (forum_meta 'sections-v1'): the starting set, and the first version's "Map requests" section (id maps)
   becomes the parent Maps, its threads moved under Maps > Map requests (logged in the staff log as TagBalls the first
   time World answers: pendingMoveLog). Old addresses keep working: /forum/s/maps is now Maps, threads keep their ids.
   Kept in memory per object (a few dozen rows), read again after every change. */
import type { Sql } from './db';
import { FORUM_SECTIONS, type ForumSection } from '../shared/forums';

export interface SectionRow { id: string; parent: string | null; name: string; blurb: string; staff_only: number; replies_off: number; pinned: number; sort: number; archived: number }

export function sectionsSchema(sql: Sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS forum_sections (id TEXT PRIMARY KEY, parent TEXT, name TEXT NOT NULL, blurb TEXT NOT NULL DEFAULT '', staff_only INTEGER NOT NULL DEFAULT 0,
    replies_off INTEGER NOT NULL DEFAULT 0, pinned INTEGER NOT NULL DEFAULT 0, sort INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0)`);
}

/* the starting set, once; returns how many threads moved from the old Map requests section */
export function seedSections(sql: Sql): number {
  if (sql.get("SELECT 1 FROM forum_meta WHERE key = 'sections-v1'")) return 0;
  FORUM_SECTIONS.forEach((s, i) => {
    sql.run(
      'INSERT OR IGNORE INTO forum_sections (id, parent, name, blurb, staff_only, replies_off, sort) VALUES (?, ?, ?, ?, ?, ?, ?)',
      s.id, s.parent ?? null, s.name, s.blurb, s.staffOnly ? 1 : 0, s.repliesOff ? 1 : 0, i,
    );
  });
  /* the first version's Map requests (id maps) is now the parent Maps: its threads go under Maps > Map requests */
  const moved = sql.run("UPDATE forum_threads SET section = 'map-requests' WHERE section = 'maps'").changes;
  if (moved) sql.run("INSERT OR REPLACE INTO forum_meta (key, value) VALUES ('maps-move-log', ?)", String(moved));
  sql.run("INSERT OR IGNORE INTO forum_meta (key, value) VALUES ('sections-v1', '1')");
  return moved;
}

export const sectionOf = (r: SectionRow): ForumSection => ({
  id: r.id, name: r.name, blurb: r.blurb, parent: r.parent,
  ...(r.staff_only ? { staffOnly: true } : {}), ...(r.replies_off ? { repliesOff: true } : {}), ...(r.pinned ? { pinned: true } : {}), ...(r.archived ? { archived: true } : {}),
});

export class Sections {
  private rows: SectionRow[] | null = null;
  private byId = new Map<string, SectionRow>();
  constructor(private sql: Sql) {}
  private load() {
    if (this.rows) return this.rows;
    this.rows = this.sql.all<SectionRow>('SELECT * FROM forum_sections ORDER BY sort, id');
    this.byId = new Map(this.rows.map((r) => [r.id, r]));
    return this.rows;
  }
  reload() {
    this.rows = null;
  }
  all() {
    return this.load();
  }
  get(id: string) {
    this.load();
    return this.byId.get(id);
  }
  /* the parents shown on the home, in order, each with its subforums (pinned first, then in order); archived left out */
  tree(): { parent: SectionRow; children: SectionRow[] }[] {
    const rows = this.load();
    return rows
      .filter((r) => !r.parent && !r.archived)
      .map((p) => ({ parent: p, children: rows.filter((c) => c.parent === p.id && !c.archived).sort((a, b) => b.pinned - a.pinned || a.sort - b.sort) }));
  }
  childrenOf(id: string) {
    return this.load().filter((c) => c.parent === id && !c.archived).sort((a, b) => b.pinned - a.pinned || a.sort - b.sort);
  }
}

/* a new section's id from its name: lower case words joined by hyphens, made unique */
export function sectionIdFor(sql: Sql, name: string): string {
  const base = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'section';
  let id = base;
  for (let n = 2; sql.get('SELECT 1 FROM forum_sections WHERE id = ?', id); n++) id = `${base}-${n}`;
  return id;
}
