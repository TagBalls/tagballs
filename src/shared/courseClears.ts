/* A course's clears for its end screen and map page (server/courseClears.ts, client game/courseCard.tsx;
   GET /api/course/<map id>?size=): who cleared it first, the record, and where you are.

   First clear: the first account ever to finish the course at that team size (solo, duo, ...), kept for good: a
   faster time, an edit of the map or its maker resetting its boards never moves it. On a published map the maker's own
   clear is skipped while anyone else has one (the maker's editor tests are never saved: only a published map keeps
   times). A run staff take down (cheated, broken) loses its clear and the next earliest becomes the first.
   Names follow the profile rules: an account under 13, waiting to be deleted, or banned shows as "a player" (name
   null here), and is still counted. */

export interface CourseWho {
  /* the account name (its profile link), or null when the profile rules hide it */
  name: string | null;
  display?: string | null;
  /* a team clear or record: everyone on it, same rule */
  members?: { name: string | null; display?: string | null }[];
}

export interface CourseClears {
  mapId: string;
  size: number;
  /* at: absent where the profile rules keep that player's activity times from you. approx: the date was rebuilt from
     the oldest time kept (the clear is that old or older): shown as "about" */
  first?: CourseWho & { at?: number; approx?: true; ticks: number };
  /* at: absent by the same rule (a private player's record is often their first clear, the same moment) */
  record?: CourseWho & { at?: number; ticks: number };
  /* accounts (or teams) with a time on this version of the map, at this size */
  finishers: number;
  /* you, signed in with a time here: your best, its place (1 is the record) and the time and holder one place up;
     held: your best waits for staff (a held verified run, server/runs.ts): place 0, in no count until released */
  you?: { ticks: number; at: number; place: number; above?: CourseWho & { ticks: number; place: number }; held?: true };
  /* you hold the first clear */
  youFirst?: boolean;
}
