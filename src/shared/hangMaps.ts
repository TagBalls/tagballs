
/* the list, in the order shown: the room's own map (Treetop) first, then the other gravity one, then top-down */
export const HANG_PICKS: readonly string[] = ['hangout-park', 'hang-cave', 'hangout', 'hang-park', 'hangout-rink', 'hang-arena'];

/* GameState.hangMap: the vote going on (map id and name, who suggested it, who said yes and no, how many yes it needs,
   the tick it closes; keep: a vote to keep the map it's on), and the tick the room goes back to its own map */
interface HangVoteView { map: string; name: string; by: string; yes: number[]; no: number[]; need: number; until: number; keep?: boolean }
export interface HangMapState { vote?: HangVoteView; back?: number }
/* RoomInfo.hangMaps: the maps on offer (ids, in order) and the room's own */
export interface HangMapsInfo { ids: string[]; home: string }
