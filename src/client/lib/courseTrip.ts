const KEY = 'tb-course-trips';
const MOST = 8;

interface Trip {
  code: string;
  from: string;
}

function read(): Trip[] {
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) ?? '[]') as unknown;
    return Array.isArray(v) ? v.filter((t): t is Trip => !!t && typeof t.code === 'string' && typeof t.from === 'string') : [];
  } catch {
    return [];
  }
}

/* a room made by a course's Play: back to `from` (default: the page you are on) when the run is done */
export function markCourseTrip(code: string, from = location.pathname + location.search) {
  try {
    const all = read().filter((t) => t.code !== code);
    all.push({ code, from: from.startsWith('/g/') ? '/maps' : from });
    sessionStorage.setItem(KEY, JSON.stringify(all.slice(-MOST)));
  } catch {
    /* (no storage: the custom game's end, as before) */
  }
}

/* the page to go back to after a run in this room, or null (not a course trip) */
export function courseTripFrom(code: string | null | undefined): string | null {
  if (!code) return null;
  return read().find((t) => t.code === code)?.from ?? null;
}

/* the built-in course after this one, in the pack's order, skipping retired ones (none after the last, nor for a
   generated course; from a retired course, the next offered one after it) */
export async function nextCourseId(mapId: string): Promise<string | null> {
  const { COURSE_PACK, isRetiredCourse } = await import('../../shared/maps/courses');
  const k = COURSE_PACK.findIndex((c) => c.def.id === mapId);
  if (k < 0) return null;
  return COURSE_PACK.slice(k + 1).find((c) => !isRetiredCourse(c.def.id))?.def.id ?? null;
}
