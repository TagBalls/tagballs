/* The site Worker's GameRoom and BotBrain since the three Workers: rooms and
   brains run in the game Worker (gameWorker.ts), and nothing in this Worker binds these classes any more. They stay
   exported, empty, only because the site's migrations made them (v2, v6): dropping them needs a deleted_classes
   migration, which would block a rollback to the one Worker. Objects already running at the cutover kept their old
   code (deferred updates) and finish on it. Removed at cleanup with migration v8. */
import { DurableObject } from 'cloudflare:workers';

const GONE = 'This game server moved. Join again.';

export class GameRoom extends DurableObject {
  override async fetch(): Promise<Response> {
    return new Response(GONE, { status: 410 });
  }
}

export class BotBrain extends DurableObject {
  override async fetch(): Promise<Response> {
    return new Response(GONE, { status: 410 });
  }
}
