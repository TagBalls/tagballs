/* The looks everyone has. The running game's looks are not part of this copy: these plain ones were made for it. Each
   list's first row is the default. Their drawing: client/game/plainLooks.ts. */
export interface SkinDef {
  id: string;
  name: string;
  level: number;
}

/* patterns over the team color, so teams stay easy to tell apart */
export const SKINS: SkinDef[] = [
  { id: 'classic', name: 'Plain', level: 0 },
  { id: 'band', name: 'Band', level: 0 },
  { id: 'halves', name: 'Halves', level: 0 },
  { id: 'cap', name: 'Cap', level: 0 },
];

/* horns: Space, when you hold no bomb */
export const HORNS: SkinDef[] = [
  { id: 'off', name: 'Off', level: 0 },
  { id: 'toot', name: 'Horn', level: 0 },
];

/* how a capture is celebrated */
export const CELEBS: SkinDef[] = [{ id: 'confetti', name: 'Paper', level: 0 }];

/* what a fast ball leaves behind */
export const TRAILS: SkinDef[] = [
  { id: 'none', name: 'None', level: 0 },
  { id: 'streak', name: 'Line', level: 0 },
];

/* what a ball does when it pops, when it appears, and the mark it leaves on the floor */
export const POPS: SkinDef[] = [{ id: 'classic', name: 'Plain', level: 0 }];
export const SPAWNS: SkinDef[] = [{ id: 'classic', name: 'Plain', level: 0 }];
export const SPLATS: SkinDef[] = [{ id: 'classic', name: 'Plain', level: 0 }];
