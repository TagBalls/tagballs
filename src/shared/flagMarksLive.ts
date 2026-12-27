/* Flag indicators (shared/flagMarks.ts): the switch. On: off unless a custom game's host turns them on (rules.ts
   'flagMarks'). Off: every game shows them, as before, and the rule is hidden. */
export const FLAG_MARKS_LIVE: boolean = true;
/* (tests flip it: globalThis.__TB_FLAG_MARKS_OFF = true, set before the app loads, plays as with the switch off) */
export const flagMarksLive = () => FLAG_MARKS_LIVE && (globalThis as { __TB_FLAG_MARKS_OFF?: boolean }).__TB_FLAG_MARKS_OFF !== true;
