/* Achievements: flairs you earn by playing (server/records.ts grants them). The running game's list is not part of this
   copy; two examples show how one is made. */
type Tier = 1 | 2 | 3 | 4 | 5;
type ProgressStat = 'captures' | 'games';
interface AchievementDef {
  id: string;
  tier: Tier;
  progress?: { stat: ProgressStat; goal: number };
}
export const ACHIEVEMENTS: AchievementDef[] = [
  { id: 'square', tier: 1 },
  { id: 'triangle', tier: 1, progress: { stat: 'captures', goal: 1 } },
];
