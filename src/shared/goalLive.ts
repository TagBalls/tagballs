/* Reach the goal (shared/goal.ts): touch a goal piece to beat the map, with a time to finish and a clear condition.
   GOAL_LIVE false hides it everywhere: the editor's Win by option, the Goal piece, the sample maps and Try new stuff
   rows, and rooms never run it. Tests and screenshots switch it on for themselves with globalThis.__TB_GOAL = true
   set before this loads. */
const GOAL_LIVE: boolean = true;
export const GOAL_ON = GOAL_LIVE || (globalThis as { __TB_GOAL?: boolean }).__TB_GOAL === true;
