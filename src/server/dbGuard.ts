
const DB_LINES = {
  /* the platform's limit for one Durable Object's SQLite database (Workers Paid; GB as 10^9, the lower reading) */
  limit: 10e9,
  /* 60%: an alert, nothing refused */
  warn: 6e9,
  /* 80%: an alert, and new bulk writes refused */
  full: 8e9,
};
type DbLevel = 'ok' | 'warn' | 'full';
export const dbLevel = (bytes: number | null | undefined): DbLevel =>
  typeof bytes !== 'number' || !Number.isFinite(bytes) ? 'ok' : bytes >= DB_LINES.full ? 'full' : bytes >= DB_LINES.warn ? 'warn' : 'ok';

/* writes that add many bytes, refused past the line (uploads, drafts, new maps and versions, imports, which arrive as
   drafts and maps). A route not listed keeps working. */
interface BulkWrite {
  methods: readonly string[];
  test: RegExp;
  what: string;
}
const BULK_WRITES: readonly BulkWrite[] = [
  /* (each also with a trailing slash: drafts.ts reads "/api/drafts/" as "/api/drafts") */
  { methods: ['POST'], test: /^\/api\/map-images\/?$/, what: 'map photos' },
  { methods: ['POST'], test: /^\/api\/(?:clips|home-clips)\/?$/, what: 'clips' },
  { methods: ['POST'], test: /^\/api\/shared-replays\/?$/, what: 'shared replays' },
  { methods: ['POST'], test: /^\/api\/feedback\/?$/, what: 'feedback (it can carry a clip)' },
  { methods: ['POST', 'PUT'], test: /^\/api\/drafts(?:\/[^/]*)?$/, what: 'drafts, and imports (they arrive as drafts)' },
  { methods: ['POST'], test: /^\/api\/shares\/[^/]+\/versions(?:\/\d+)?\/?$/, what: 'map versions' },
  { methods: ['POST'], test: /^\/api\/maps\/?$/, what: 'new and updated maps' },
  { methods: ['POST'], test: /^\/api\/maps\/[^/]+\/versions\/\d+\/restore\/?$/, what: 'a map version restored (a new version)' },
  { methods: ['PUT'], test: /^\/api\/admin\/maps\/[^/]+\/?$/, what: 'built-in map edits (mapOverrides.ts)' },
  { methods: ['POST'], test: /^\/api\/templates\/?$/, what: 'map templates (mapTemplates.ts)' },
  { methods: ['POST'], test: /^\/api\/adventures\/?$/, what: 'new adventures' },
  { methods: ['PUT'], test: /^\/api\/adventures\/a\d+\/?$/, what: 'adventure drafts' },
  { methods: ['POST'], test: /^\/api\/adventures\/a\d+\/publish\/?$/, what: 'adventures published' },
  { methods: ['POST'], test: /^\/api\/stamps\/?$/, what: 'stamps' },
];
export const isBulkWrite = (method: string, path: string) => BULK_WRITES.some((b) => b.methods.includes(method.toUpperCase()) && b.test.test(path));

const DB_FULL_MSG = 'Uploads and new map saves are paused for now. Try again later.';
export const dbFull = () =>
  new Response(JSON.stringify({ error: DB_FULL_MSG, full: true }), { status: 507, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
