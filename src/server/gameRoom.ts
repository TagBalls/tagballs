/* Game rooms: GameRoom, one object per room name, exported by the game Worker
   (gameWorker.ts, example-game) with the BotBrain stand-in below. A GameRoom does two jobs by its name and path:
   - a region ping (/api/ping, ping-<region>): answered at once, nothing loaded;
   - a co-editing session (edit-<code>, edit-d-<draft>; cowork.ts): editRoom.ts, no engine, its map and invite keys in
     this object's storage (so the class keeps its name, and no migration is needed).
   The third, the TypeScript Backup room (a game World left on Cloudflare), is gone (TS-OFF stage 8, tsoff8c-90): games
   play on Rust rooms only, and the router never sends one here; a game socket that still arrives is told plainly. */
import { DurableObject } from 'cloudflare:workers';
import { EditRoom } from './editRoom';
import type { RoomEnv } from './gameRoomEnv';

/* BotBrain, the network bot brain's object (a room's bots thought for beside it, and once a champion's code), is gone
   (TS-OFF stage 7, R4): every server room thinks for its bots in process (tb-rooms, the degrade where its gate
   refuses), and a champion thinks in its own object (champObject.ts). The class stays, empty, for one deploy, because
   migration v1 made it: migration v3 (wrangler.game.jsonc) drops it once the site no longer binds it. */
export class BotBrain extends DurableObject {
  override async fetch(): Promise<Response> {
    return new Response('Gone.', { status: 410 });
  }
}

export class GameRoom extends DurableObject<RoomEnv> {
  private editPart = new EditRoom(this.ctx, this.env);
  override async fetch(req: Request): Promise<Response> {
    const u = new URL(req.url);
    /* a region ping (/api/ping): nothing to do but answer */
    if (u.pathname === '/__internal/ping') return new Response(null, { status: 204 });
    /* a co-editing session's socket or access change (editRoom.ts) */
    const edit = await this.editPart.fetch(req, u);
    if (edit) return edit;
    /* a game: none plays here any more (an old page or a stale link) */
    if (req.headers.get('upgrade')?.toLowerCase() === 'websocket') {
      const pair = new WebSocketPair();
      pair[1].accept();
      pair[1].send(JSON.stringify({ t: 'error', msg: 'No server could take this game right now. Try again in a minute.' }));
      pair[1].close(1000, 'gone');
      return new Response(null, { status: 101, webSocket: pair[0] });
    }
    return new Response('Not found.', { status: 404 });
  }
}
