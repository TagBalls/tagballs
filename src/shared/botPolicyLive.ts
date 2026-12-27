/* The bot policy (server/botPolicy.ts, room.ts botPolicyTick): a room's bots play at their own level or the table's for
   how many bots it has, whichever is lower, so many bots thinking at once don't put the room's clock behind. Off: every
   bot plays at its own level, as before. */
export const BOT_POLICY_LIVE = true;
