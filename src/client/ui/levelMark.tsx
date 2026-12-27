/* A gravity course's level (shared/courses.ts: Easy to Super Expert): its name in the level's colour, on Play's course
   cards and sheet (pages/Courses.tsx), the in-game course panel (ui/courseSwitch.tsx) and the map picker
   (ui/MapBrowser.tsx). The same names and colours everywhere (levelMark.css). */
import { useEffect, useState } from 'react';
import { levelKey, type CourseLevel } from '../../shared/courses';
import { api, type MapEntry } from '../lib/api';
import { t } from '../../i18n/t/home';
import './levelMark.css';

const LEVELS: CourseLevel[] = [1, 2, 3, 4, 5];
export const levelName = (l: CourseLevel) => t('home.courses.level', { l: levelKey(l) });
export function LevelMark({ l, testId = 'course-level' }: { l: CourseLevel; testId?: string }) {
  return <span className={`cp-lv lv-${l}`} data-testid={testId} data-level={l}>{levelName(l)}</span>;
}

/* the rated courses (first-party, Easy first: GET /api/courses' default order), for the map picker's marks and level
   chips: read once a tab, at most 4 pages (the rated ones come first; a page ending on an unrated map ends it) */
type RatedCourse = MapEntry & { level?: CourseLevel };
let rated: Promise<RatedCourse[]> | null = null;
function loadRated(): Promise<RatedCourse[]> {
  rated ??= (async () => {
    const out: RatedCourse[] = [];
    for (let page = 0; page < 4; page++) {
      const r = await api<{ courses: RatedCourse[]; total: number }>(`/courses?tab=builtin&page=${page}`);
      out.push(...r.courses.filter((c) => c.level));
      if (r.courses.some((c) => !c.level) || out.length >= r.total || !r.courses.length) break;
    }
    return out;
  })().catch(() => ((rated = null), []));
  return rated;
}
function useRatedCourses(): RatedCourse[] | null {
  const [list, setList] = useState<RatedCourse[] | null>(null);
  useEffect(() => {
    let live = true;
    void loadRated().then((l) => live && setList(l));
    return () => void (live = false);
  }, []);
  return list;
}
/* the levels that have a course on offer (retired ones are out of the list, shared/maps/courses.ts RETIRED_COURSES):
   a level with none shows no chip or option rather than an empty list; null until the list is read */
const offeredLevels = (list: readonly RatedCourse[]): CourseLevel[] => LEVELS.filter((l) => list.some((c) => c.level === l));
export function useOfferedLevels(): CourseLevel[] | null {
  const list = useRatedCourses();
  return list ? offeredLevels(list) : null;
}
/* a level select's options (ui/MapBrowser.tsx): every level until the list is read, then the offered ones */
export function LevelOptions() {
  const lv = useOfferedLevels();
  return <>{(lv ?? LEVELS).map((l) => <option key={l} value={l}>{levelName(l)}</option>)}</>;
}
