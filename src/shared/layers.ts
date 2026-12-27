/* Collision layers: which walls a ball meets, and which balls meet each other. Shared by the server and prediction.

 A ball's layer is one byte, kept on the ball (physics.ts BallPower.layer) and sent in snapshots (protocol.ts BK_PIECE):
   - floor (bits 0-2, 0 to 7): the story the ball is on, 0 the ground. For multi-story maps, bridges and tunnels.
     Balls on different floors never touch, tag or grab each other (layersMeet).
   - track (bits 3-4): a loop's crossing lane (TRACK_A or TRACK_B), 0 when it's in no loop. A track only picks which of a
     loop's arcs are solid; balls on the same floor bump whatever their tracks.
 A fixture that is solid on some layers only carries a LayerMask in its user data ({ lm: LayerMask }). The world's
 pre-solve turns its contact off for any ball outside the mask (physics.ts), so this is a check per contact, not planck
 filter bits: 8 floors times 4 tracks would not fit in 16 category bits next to the ones air.ts already uses.
 Triggers are LayerZones: each tick before the step, every ball inside a zone's box gets the layer its rule returns.
 A track is transient: once the ball is outside every zone, it drops back to 0. A floor stays until a zone changes it
 (a bridge's ramps would set floor 1 on the way up and floor 0 on the way down). */

export const TRACK_A = 1, TRACK_B = 2;
export const floorOf = (layer: number) => layer & 7;
export const trackOf = (layer: number) => (layer >> 3) & 3;
export const layerOf = (floor: number, track: number) => (floor & 7) | ((track & 3) << 3);

/* bit f of floors: solid for balls on floor f; bit t of tracks: solid for balls on track t */
export interface LayerMask { floors: number; tracks: number }
export const ALL_TRACKS = 0xf;

/* Do two balls on these layers touch (bump, tag, grab)? Only on the same floor. */
export const layersMeet = (a: number, b: number) => floorOf(a) === floorOf(b);

/* A trigger: inside its box, rule gives the ball's new layer from where it is and its layer now. */
export interface LayerZone {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  rule: (x: number, y: number, layer: number) => number;
}

