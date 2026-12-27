/* A small TURN relay for local tests only (the Node server with VOICE_TEST_TURN=1; never on the site, which uses
   Cloudflare's: voiceIce.ts). It lets the voice end-to-end tests run every connection the way the site does between
   strangers and with guests: through a relay, each browser asking for relay only (game/voiceMesh.ts relay), so a
   guest really hears a talker without either browser being handed the other's address (scripts/voice-e2e.mjs).

   UDP on 127.0.0.1, RFC 5766's parts browsers use: Binding, Allocate (one relayed UDP port per client), Refresh,
   CreatePermission, ChannelBind, Send and Data indications and ChannelData. The long-term credential handshake as
   browsers need it (Chrome drops a success response without a valid MESSAGE-INTEGRITY): a request without integrity
   gets 401 with a realm and nonce, and every success response carries MESSAGE-INTEGRITY keyed by the username, the
   realm and the one test password; requests' own integrity isn't checked (a local test relay). Allocations end with
   their lifetime or a Refresh of 0.
   With a secret (opts.secret: scripts/voice-renew-e2e.mjs, the Node server's VOICE_TEST_TURN_REST), credentials are
   the TURN REST kind, as Cloudflare's: username "<expiry, unix s>:<name>", password base64 HMAC-SHA1 of the username;
   a request with expired ones gets 401, and an allocation ends once the credentials it was made with run out, as
   Cloudflare ends the connection. An Allocate from a client address that holds an allocation made
   with other credentials gets 437, as RFC 5766 says (the browser then allocates from a new port). */
import { createSocket, type RemoteInfo, type Socket } from 'node:dgram';
import { createHash, createHmac } from 'node:crypto';

const MAGIC = 0x2112a442;
const M = { binding: 0x001, allocate: 0x003, refresh: 0x004, send: 0x006, data: 0x007, permission: 0x008, channel: 0x009 };
const REALM = 'tagballs-test';
const NONCE = 'a1b2c3d4e5f60718';
const A = { username: 0x0006, integrity: 0x0008, realm: 0x0014, nonce: 0x0015, mapped: 0x0001, xorPeer: 0x0012, data: 0x0013, xorRelayed: 0x0016, lifetime: 0x000d, channel: 0x000c, xorMapped: 0x0020, error: 0x0009 };
const LIFETIME = 600;

interface Alloc {
  client: RemoteInfo;
  relay: Socket;
  port: number;
  perms: Set<string>;
  /* channel number <-> "ip:port" */
  chans: Map<number, string>;
  peers: Map<string, number>;
  until: number;
  /* (secret: the username it was made with, and when its credentials run out, ms) */
  user: string;
  exp: number;
}

function xorAddr(ip: string, port: number): Buffer {
  const b = Buffer.alloc(8);
  b[1] = 0x01;
  b.writeUInt16BE(port ^ (MAGIC >>> 16), 2);
  const n = ip.split('.').reduce((t, x) => ((t << 8) | Number(x)) >>> 0, 0);
  b.writeUInt32BE((n ^ MAGIC) >>> 0, 4);
  return b;
}
function readXorAddr(v: Buffer): { ip: string; port: number } | null {
  if (v.length < 8 || v[1] !== 0x01) return null;
  const port = v.readUInt16BE(2) ^ (MAGIC >>> 16);
  const n = (v.readUInt32BE(4) ^ MAGIC) >>> 0;
  return { ip: [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.'), port };
}
function attrs(msg: Buffer): Map<number, Buffer> {
  const out = new Map<number, Buffer>();
  const end = Math.min(msg.length, 20 + msg.readUInt16BE(2));
  for (let i = 20; i + 4 <= end; ) {
    const t = msg.readUInt16BE(i), len = msg.readUInt16BE(i + 2);
    if (!out.has(t)) out.set(t, msg.subarray(i + 4, i + 4 + len));
    i += 4 + len + ((4 - (len % 4)) % 4);
  }
  return out;
}
function build(type: number, tid: Buffer, list: [number, Buffer][], key?: Buffer): Buffer {
  const body = Buffer.concat(list.map(([t, v]) => {
    const pad = (4 - (v.length % 4)) % 4;
    const h = Buffer.alloc(4);
    h.writeUInt16BE(t, 0);
    h.writeUInt16BE(v.length, 2);
    return Buffer.concat([h, v, Buffer.alloc(pad)]);
  }));
  const head = Buffer.alloc(20);
  head.writeUInt16BE(type, 0);
  head.writeUInt16BE(body.length + (key ? 24 : 0), 2);
  head.writeUInt32BE(MAGIC, 4);
  tid.copy(head, 8);
  const msg = Buffer.concat([head, body]);
  if (!key) return msg;
  /* MESSAGE-INTEGRITY: HMAC-SHA1 over everything before it, the length already counting it */
  const mi = Buffer.alloc(24);
  mi.writeUInt16BE(0x0008, 0);
  mi.writeUInt16BE(20, 2);
  createHmac('sha1', key).update(msg).digest().copy(mi, 4);
  return Buffer.concat([msg, mi]);
}
const u32 = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n, 0);
  return b;
};
const errAttr = (code: number, why: string) => Buffer.concat([Buffer.from([0, 0, Math.floor(code / 100), code % 100]), Buffer.from(why)]);

interface DevTurn {
  port: number;
  /* relayed packets so far (tests: the audio really went through it) */
  relayed(): number;
  /* relay allocations made so far (tests: a call of two never asks for one, scripts/call-e2e.mjs) */
  allocations(): number;
  /* allocations ended because their credentials ran out (secret only) */
  expired(): number;
  /* every allocation made and its end, for a test's details: client port, relay port, credentials' end (s), made and
     ended (ms) */
  history(): { client: number; relay: number; exp: number; at: number; end?: number }[];
  close(): void;
}

/* start one on 127.0.0.1: on `port`, else a free one (0) */
export function startDevTurn(password = 'tb-test', port = 0, opts: { secret?: string } = {}): Promise<DevTurn> {
  const sock = createSocket('udp4');
  const allocs = new Map<string, Alloc>();
  let relayed = 0, allocated = 0, expired = 0;
  const hist: { client: number; relay: number; exp: number; at: number; end?: number }[] = [];
  const secret = opts.secret;
  /* (secret: when this username's credentials run out, ms; 0 when it isn't one) */
  const expOf = (user: string) => (secret ? Number(/^(\d{1,12}):/.exec(user)?.[1] ?? 0) * 1000 : Infinity);
  const passOf = (user: string) => (secret ? createHmac('sha1', secret).update(user).digest('base64') : password);
  const keyOf = (r: RemoteInfo) => `${r.address}:${r.port}`;
  const reply = (r: RemoteInfo, b: Buffer) => sock.send(b, r.port, r.address);
  const drop = (k: string) => {
    const a = allocs.get(k);
    if (!a) return;
    allocs.delete(k);
    const h = hist.find((x) => x.relay === a.port && x.end === undefined);
    if (h) h.end = Date.now();
    try {
      a.relay.close();
    } catch {
      /* closed */
    }
  };
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [k, a] of allocs) {
      if (a.exp < now) {
        expired++;
        drop(k);
      } else if (a.until < now) drop(k);
    }
  }, secret ? 250 : 10_000);
  sweep.unref?.();

  sock.on('message', (msg, r) => {
    if (msg.length < 4) return;
    /* ChannelData: 0x4000 to 0x7FFF */
    if ((msg[0] & 0xc0) === 0x40) {
      const a = allocs.get(keyOf(r));
      const to = a?.chans.get(msg.readUInt16BE(0));
      if (!a || !to) return;
      const len = msg.readUInt16BE(2);
      const [ip, port] = to.split(':');
      relayed++;
      a.relay.send(msg.subarray(4, 4 + len), Number(port), ip);
      return;
    }
    if (msg.length < 20 || msg.readUInt32BE(4) !== MAGIC) return;
    const type = msg.readUInt16BE(0), method = type & 0x000f, cls = type & 0x0110;
    const tid = msg.subarray(8, 20), at = attrs(msg);
    /* (every method here is under 0x10, so a type is the method with the class bits) */
    const user = at.get(A.username)?.toString() ?? '';
    const key = createHash('md5').update(`${user}:${REALM}:${passOf(user)}`).digest();
    const ok = (list: [number, Buffer][]) => reply(r, build(0x0100 | method, tid, list, method === M.binding ? undefined : key));
    const fail = (code: number, why: string) => reply(r, build(0x0110 | method, tid, [[A.error, errAttr(code, why)]]));
    const k = keyOf(r), a = allocs.get(k);
    if (cls === 0x0010 && method === M.send) {
      const peer = at.get(A.xorPeer) && readXorAddr(at.get(A.xorPeer)!), data = at.get(A.data);
      if (!a || !peer || !data) return;
      relayed++;
      a.relay.send(data, peer.port, peer.ip);
      return;
    }
    if (cls !== 0x0000) return;
    if (method === M.binding) return ok([[A.xorMapped, xorAddr(r.address, r.port)]]);
    /* (the handshake: ask for the long-term credential first) */
    if (!at.has(A.integrity)) return reply(r, build(0x0110 | method, tid, [[A.error, errAttr(401, 'Unauthorized')], [A.realm, Buffer.from(REALM)], [A.nonce, Buffer.from(NONCE)]]));
    /* (secret: credentials past their time are refused, as Cloudflare's) */
    if (secret && !(expOf(user) > Date.now())) return reply(r, build(0x0110 | method, tid, [[A.error, errAttr(401, 'Unauthorized')], [A.realm, Buffer.from(REALM)], [A.nonce, Buffer.from(NONCE)]]));
    if (method === M.allocate) {
      if (a && secret && a.user !== user) return fail(437, 'Allocation Mismatch');
      if (a) return ok([[A.xorRelayed, xorAddr('127.0.0.1', a.port)], [A.xorMapped, xorAddr(r.address, r.port)], [A.lifetime, u32(LIFETIME)]]);
      const relay = createSocket('udp4');
      relay.bind(0, '127.0.0.1', () => {
        const n: Alloc = { client: r, relay, port: relay.address().port, perms: new Set(), chans: new Map(), peers: new Map(), until: Date.now() + LIFETIME * 1000, user, exp: expOf(user) };
        allocs.set(k, n);
        allocated++;
        hist.push({ client: r.port, relay: n.port, exp: n.exp / 1000, at: Date.now() });
        if (hist.length > 500) hist.shift();
        relay.on('message', (data, from) => {
          if (!n.perms.has(from.address)) return;
          relayed++;
          const ch = n.peers.get(`${from.address}:${from.port}`);
          if (ch !== undefined) {
            const h = Buffer.alloc(4);
            h.writeUInt16BE(ch, 0);
            h.writeUInt16BE(data.length, 2);
            sock.send(Buffer.concat([h, data]), n.client.port, n.client.address);
          } else sock.send(build(0x0017, Buffer.from(Array.from({ length: 12 }, () => Math.floor(Math.random() * 256))), [[A.xorPeer, xorAddr(from.address, from.port)], [A.data, data]]), n.client.port, n.client.address);
        });
        ok([[A.xorRelayed, xorAddr('127.0.0.1', n.port)], [A.xorMapped, xorAddr(r.address, r.port)], [A.lifetime, u32(LIFETIME)]]);
      });
      return;
    }
    if (!a) return fail(437, 'Allocation Mismatch');
    if (method === M.refresh) {
      const life = at.get(A.lifetime)?.readUInt32BE(0) ?? LIFETIME;
      if (life === 0) {
        drop(k);
        return ok([[A.lifetime, u32(0)]]);
      }
      a.until = Date.now() + Math.min(life, LIFETIME) * 1000;
      return ok([[A.lifetime, u32(Math.min(life, LIFETIME))]]);
    }
    if (method === M.permission) {
      for (const [t, v] of [...attrsAll(msg)]) if (t === A.xorPeer) {
        const p = readXorAddr(v);
        if (p) a.perms.add(p.ip);
      }
      return ok([]);
    }
    if (method === M.channel) {
      const ch = at.get(A.channel)?.readUInt16BE(0), p = at.get(A.xorPeer) && readXorAddr(at.get(A.xorPeer)!);
      if (ch === undefined || ch < 0x4000 || ch > 0x7fff || !p) return fail(400, 'Bad Request');
      a.chans.set(ch, `${p.ip}:${p.port}`);
      a.peers.set(`${p.ip}:${p.port}`, ch);
      a.perms.add(p.ip);
      return ok([]);
    }
    fail(400, 'Bad Request');
  });

  return new Promise((res, rej) => {
    sock.once('error', rej);
    sock.bind(port, '127.0.0.1', () => {
      sock.off('error', rej);
      res({
        port: sock.address().port,
        relayed: () => relayed,
        allocations: () => allocated,
        expired: () => expired,
        history: () => hist.map((h) => ({ ...h })),
        close: () => {
          clearInterval(sweep);
          for (const k of [...allocs.keys()]) drop(k);
          sock.close();
        },
      });
    });
  });
}

/* every attribute, repeats included (CreatePermission may name several peers) */
function attrsAll(msg: Buffer): [number, Buffer][] {
  const out: [number, Buffer][] = [];
  const end = Math.min(msg.length, 20 + msg.readUInt16BE(2));
  for (let i = 20; i + 4 <= end; ) {
    const t = msg.readUInt16BE(i), len = msg.readUInt16BE(i + 2);
    out.push([t, msg.subarray(i + 4, i + 4 + len)]);
    i += 4 + len + ((4 - (len % 4)) % 4);
  }
  return out;
}
