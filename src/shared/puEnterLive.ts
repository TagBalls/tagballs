export const PU_ENTER_LIVE = true;
/* (tests switch it for themselves: the room, the client's prediction and the bots read this) */
export const PU_ENTER = { on: PU_ENTER_LIVE };
/* Roll in for these rules: the custom-game rule Powerup pickup (rules.ts puPickup: 0 Roll in, 1 Over it, the old way).
   Public games pass no rules and roll in. (No import of rules.ts: it imports this file.) */
export const puRollIn = (rules: { puPickup?: number } | undefined) => PU_ENTER.on && !rules?.puPickup;
