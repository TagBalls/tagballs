/* A shared draft's or an invite code's co-editing session (cowork.ts), the part of a GameRoom named edit-<code> or
   edit-d-<draft>: no game, no engine (TS-OFF stage 8: it outlives the TypeScript room's removal). Its map and invite
   keys stay in the object's storage ('edit-map', 'edit-keys'), so the class keeps its name. Moved out of gameRoom.ts
   unchanged, but for the engine: a session no longer waits on Box2D (it never used it). */
import type { MapDef } from '../shared/map';
import { DOC_GONE_MSG, EditSession, editKeysOk, REVOKED_MSG, type EditKeys, type EditRole, type PushMap } from './cowork';
import type { EditRefused } from './mapShares';
import { callWorld, type WorldCallerEnv } from './cfCommon';

/* (the account a cookie belongs to, as World's user answers it: what a session needs of it) */
type UserLite = { id: number; name: string; display?: string; banned?: boolean; kid?: boolean };

export class EditRoom {
  private edit: EditSession | null = null;
  private editSave: ReturnType<typeof setTimeout> | null = null;
  constructor(private ctx: DurableObjectState, private env: WorldCallerEnv) {}

  private call(path: string, init?: RequestInit) {
    return callWorld(this.env, `https://world/__internal/${path}`, init).then((r) => {
      if (!r.ok) throw new Error(`home base answered ${r.status} for ${path}`);
      return r.json() as Promise<any>;
    });
  }

  /* this part's requests: a co-editing socket (x-room edit-<code> or edit-d-<draft>) and an access change; null: not one */
  async fetch(req: Request, u: URL): Promise<Response | null> {
    if (u.pathname === '/__internal/edit-access') return this.access(req);
    if (req.headers.get('upgrade')?.toLowerCase() !== 'websocket') return null;
    const name = req.headers.get('x-room') ?? '';
    if (name.startsWith('edit-d-')) return this.docSocket(req, name.slice(5));
    if (name.startsWith('edit-')) return this.editSocket(req);
    return null;
  }

  private async access(req: Request): Promise<Response> {
    /* (someone's access to this shared draft changed, mapShares.ts) */
    const b = (await req.json().catch(() => null)) as { user?: number | null; role?: EditRole | null; link?: string; guestsOnly?: boolean; msg?: string } | null;
    if (b && this.edit?.doc && (b.link === 'view' || b.link === 'edit')) {
      this.edit.dropLink(b.link, b.guestsOnly === true, typeof b.msg === 'string' ? b.msg.slice(0, 200) : REVOKED_MSG);
      return new Response('ok');
    }
    if (b && this.edit?.doc) this.edit.setAccess(Number.isInteger(b.user) ? b.user! : null, b.role ?? null, Number.isInteger(b.user) ? REVOKED_MSG : DOC_GONE_MSG);
    return new Response('ok');
  }

  /* A co-editing socket: the session's map is kept in this object's storage, so it outlives a quiet spell (everyone
     off testing it) and a restart. */
  /* A shared draft's session (edit-<draft id>, mapShares.ts): home base says who may join and with what role, and
     holds the map; the session saves back to the draft a moment after edits and when the last person leaves. */
  private async docSocket(req: Request, doc: string): Promise<Response> {
    const cookie = req.headers.get('cookie');
    /* (k: a draft link's token, draftLinks.ts) */
    const k = new URL(req.url).searchParams.get('k');
    const open = (await this.call(`edit-open?doc=${encodeURIComponent(doc)}${k ? `&k=${encodeURIComponent(k)}` : ''}`, { headers: cookie ? { cookie } : {} }).catch(() => ({ error: 'Could not reach the server. Try again.' }))) as
      | { role: EditRole; map: MapDef; name: string; userId: number | null; via?: 'view' | 'edit'; kid?: boolean }
      | { error: string };
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    server.accept();
    
    const conn = {
      send: (d: string | Uint8Array) => {
        try {
          server.send(d);
        } catch {
          /* closed mid-send */
        }
      },
      isOpen: () => server.readyState === 1,
      close: () => server.close(1000, 'bye'),
    };
    if ('error' in open) {
      conn.send(JSON.stringify({ t: 'error', msg: open.error }));
      conn.close();
      return new Response(null, { status: 101, webSocket: client });
    }
    if (!this.edit) {
      const s = new EditSession(open.map, doc);
      s.id = doc;
      s.onPush = this.pushPlaytest;
      const save = () => {
        if (this.editSave) clearTimeout(this.editSave);
        this.editSave = null;
        if (!s.def) return;
        const editors = s.takeEdited();
        void this.call('edit-save', { method: 'POST', body: JSON.stringify({ doc, def: s.def, editors, ...s.saveFrom() }) })
          /* at: when it saved (or null); refused: why not (mapShares.ts EditRefused: everyone in the session is told,
             cowork.ts notSaved). An older World answers only at. */
          .then((r: { at?: number | null; refused?: EditRefused }) => s.afterSave(r.refused ?? r.at, editors))
          .catch(() => {});
      };
      s.onChange = () => {
        if (!this.editSave) this.editSave = setTimeout(save, 1500);
      };
      s.onEmpty = () => {
        if (this.editSave) save();
        if (this.edit === s) this.edit = null;
      };
      this.edit = s;
    }
    const h = this.edit.join(conn, { name: open.name, userId: open.userId, role: open.role, via: open.via, kid: open.kid === true });
    if (h) {
      server.addEventListener('message', (e: MessageEvent) => h.onMessage(e.data as string));
      server.addEventListener('close', h.onClose);
      server.addEventListener('error', h.onClose);
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  /* a group playtest's push (cowork.ts): the session's draft into its room, through World, which knows where the room
     runs: its own GameRoom, or a Rust process (worker.ts playtest-push, server-rs playtest.rs) */
  private pushPlaytest: PushMap = (code, def, o) =>
    callWorld(this.env, 'https://world/__internal/playtest-push', { method: 'POST', body: JSON.stringify({ code, def, ...o }) })
      .then((r) => r.ok)
      .catch(() => false);

  private async editSocket(req: Request): Promise<Response> {
    if (!this.edit) {
      const saved = ((await this.ctx.storage.get('edit-map')) as MapDef | undefined) ?? null;
      const s = new EditSession(saved);
      s.id = (req.headers.get('x-room') ?? '').slice(5);
      s.onPush = this.pushPlaytest;
      /* the invite keys outlive a restart with the map, so a viewer's link never turns into an editor's */
      const keys = (await this.ctx.storage.get('edit-keys')) as EditKeys | undefined;
      if (editKeysOk(keys)) s.keys = keys;
      s.onKeys = (k) => void this.ctx.storage.put('edit-keys', k).catch(() => {});
      s.onChange = () => {
        if (this.editSave) return;
        this.editSave = setTimeout(() => {
          this.editSave = null;
          if (s.def) void this.ctx.storage.put('edit-map', s.def).catch(() => {});
        }, 2000);
      };
      this.edit = s;
    }
    const cookie = req.headers.get('cookie');
    const who = cookie ? ((await this.call('user', { headers: { cookie } }).catch(() => ({ user: null }))) as { user: UserLite | null }).user : null;
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    server.accept();
    
    const conn = {
      send: (d: string | Uint8Array) => {
        try {
          server.send(d);
        } catch {
          /* closed mid-send */
        }
      },
      isOpen: () => server.readyState === 1,
      close: () => server.close(1000, 'bye'),
    };
    const h = this.edit.join(conn, who && !who.banned ? { name: who.display || who.name, userId: who.id, kid: who.kid === true } : null);
    if (h) {
      server.addEventListener('message', (e: MessageEvent) => h.onMessage(e.data as string));
      server.addEventListener('close', h.onClose);
      server.addEventListener('error', h.onClose);
    }
    return new Response(null, { status: 101, webSocket: client });
  }
}
