/* Showboats on the server: the room runs the same rule as the clients' clock (shared/showboat.ts) on its own ball
   positions, so the showboat achievements (records.ts) and the profile's longest showboat can't be faked by a client.
   Per player, for the game: the longest showboat, each showboat cap's time, and each showboat they denied (they
   popped the showboating carrier).

   Counting rule (against farming with bots): a showboat only counts between people. The carrier is a person, and
   someone on the other team is a person at the moment it counts (the cap, the tag, or each update for the longest).
   A game of one person against bots never records one. Rooms only record while the game is live (playing or
   overtime), sandboxes never end so are never saved, and records.ts adds the usual rules (no custom-rules games). */

/* one player's showboats this game (ms) */
export interface ShowboatRecord {
  longest: number;
  /* each showboat cap: how long they showboated first */
  caps: number[];
  /* each showboat they ended by popping the carrier: how long it had run */
  denies: number[];
}

