interface MiniSize {
  size: number;
  bots: boolean;
}
export const MINI_SIZES: Record<string, MiniSize> = {
  keepaway: { size: 4, bots: true },
  koth: { size: 4, bots: true },
  spleef: { size: 4, bots: true },
  potato: { size: 4, bots: true },
  chairs: { size: 4, bots: true },
  redlight: { size: 4, bots: true },
  survival: { size: 4, bots: true },
  simon: { size: 4, bots: true },
  /* (two chasers at least and runners to chase) */
  freeze: { size: 6, bots: true },
  jugg: { size: 4, bots: true },
  joust: { size: 4, bots: true },
  gungame: { size: 4, bots: true },
  paint: { size: 4, bots: true },
  gold: { size: 4, bots: true },
  herd: { size: 4, bots: true },
  memory: { size: 4, bots: true },
  hockey: { size: 4, bots: true },
  curling: { size: 4, bots: true },
  bowling: { size: 4, bots: true },
  cannons: { size: 4, bots: true },
  dodge: { size: 4, bots: true },
  hoops: { size: 4, bots: true },
  volley: { size: 4, bots: true },
  sandvolley: { size: 4, bots: true },
  watervolley: { size: 4, bots: true },
  tilt: { size: 4, bots: true },
  arrows: { size: 4, bots: true },
  deatharrows: { size: 4, bots: true },
  ledgearrows: { size: 4, bots: true },
  /* (3 a side, as its Quick Play line) */
  boostball: { size: 6, bots: true },
  wisp: { size: 4, bots: true },
  knockout: { size: 4, bots: true },
  heavyweights: { size: 4, bots: true },
  /* (a rink to share; bots skate laps when the group turns them on) */
  skate: { size: 6, bots: true },
  dungeon: { size: 4, bots: true },
  bossfight: { size: 4, bots: true },
  /* (one Builder and runners; the room's runner bots fill, as the default it had with no line) */
  builder: { size: 4, bots: true },
};
