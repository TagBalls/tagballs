/* The Rust room's module (room-wasm/, src/lib.rs's boundary) for a page or for Node: one room per instance. W1: the
   boundary and its proof; W2: connections as a socket carries them (connect, input, take, disconnect: what a page's
   GameClient sends and gets), used by src/server/rsRoom.ts.
   `new RsRoom(module, { log })`: with `log` true every call is written to a call log (calls()), which the native twin
   (src/bin/room-native.rs) plays back for the proof (tools/replay.mjs). A panic sets `panic` and the call throws; the
   instance is dead after it. */
const enc = new TextEncoder();
const dec = new TextDecoder();
/* what the module imports besides the panic's message: the C's wasi libc's stdio, entropy and exit (as
   src/server/brainRsLocal.ts answers the brain's module) */
const EBADF = 8, ENOSYS = 52;
function importsOf(mod, panic) {
  const out = {};
  for (const i of WebAssembly.Module.imports(mod)) {
    if (i.kind !== 'function') continue;
    const m = (out[i.module] ??= {});
    m[i.name] =
      i.module === 'env' && (i.name === 'room_panic' || i.name === 'brain_panic')
        ? panic
        : i.module === 'wasi_snapshot_preview1' && i.name.startsWith('fd_')
          ? () => EBADF
          : i.module === 'wasi_snapshot_preview1' && i.name === 'random_get'
            ? () => ENOSYS
            : () => {
                throw new Error(`room-wasm: ${i.module}.${i.name} is not here`);
              };
  }
  return out;
}

/* the call log: one byte for the call, then its arguments (u32 and f64 little-endian, bytes as u32 length + bytes) */
class Log {
  constructor() {
    this.parts = [];
  }
  u8(v) {
    this.parts.push(Uint8Array.of(v));
  }
  u32(v) {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, v >>> 0, true);
    this.parts.push(b);
  }
  f64(v) {
    const b = new Uint8Array(8);
    new DataView(b.buffer).setFloat64(0, v, true);
    this.parts.push(b);
  }
  bytes(d) {
    this.u32(d.length);
    this.parts.push(d.slice());
  }
  done() {
    const n = this.parts.reduce((a, p) => a + p.length, 0);
    const o = new Uint8Array(n);
    let k = 0;
    for (const p of this.parts) o.set(p, (k += p.length) - p.length);
    return o;
  }
}

export class RsRoom {
  constructor(mod, { log = false } = {}) {
    this.panic = '';
    this.x = new WebAssembly.Instance(mod, importsOf(mod, (p, n) => void (this.panic = dec.decode(new Uint8Array(this.x.memory.buffer, p, n))))).exports;
    this.log = log ? new Log() : null;
  }
  put(d) {
    const p = this.x.room_buf(d.length);
    new Uint8Array(this.x.memory.buffer, p, d.length).set(d);
  }
  got(n) {
    return new Uint8Array(this.x.memory.buffer, this.x.room_out(), n).slice();
  }
  /* {map, base, teams}; seed 0: the base's seed0; bots: the room's bots think in this instance's Rust brain */
  open(spec, seed = 0, bots = false) {
    const d = enc.encode(JSON.stringify(spec));
    this.log?.u8(1), this.log?.u32(seed), this.log?.u32(bots ? 1 : 0), this.log?.bytes(d);
    this.put(d);
    if (this.x.room_open(seed, bots ? 1 : 0) !== 0) throw new Error('room-wasm: room_open refused the room');
  }
  now(ms) {
    this.log?.u8(2), this.log?.f64(ms);
    this.x.room_now(ms);
  }
  day(ms) {
    this.log?.u8(14), this.log?.f64(ms);
    this.x.room_day(ms);
  }
  /* a person joining: {id} or {refused: reason} */
  join(j) {
    const d = enc.encode(JSON.stringify(j));
    this.put(d);
    const id = this.x.room_join();
    this.log?.u8(3), this.log?.bytes(d), this.log?.u32(id);
    return id > 0 ? { id } : { refused: id === 0 ? dec.decode(this.got(this.x.room_out_len())) : 'bad message' };
  }
  addBot(team, name = '') {
    const d = enc.encode(name);
    this.put(d);
    const id = this.x.room_add_bot(team);
    this.log?.u8(4), this.log?.u32(team), this.log?.bytes(d), this.log?.u32(id);
    return id;
  }
  leave(id) {
    this.log?.u8(5), this.log?.u32(id);
    return this.x.room_leave(id) === 1;
  }
  drop(id) {
    this.log?.u8(6), this.log?.u32(id);
    this.x.room_drop(id);
  }
  back(id) {
    this.log?.u8(7), this.log?.u32(id);
    this.x.room_back(id);
  }
  keys(id, sent) {
    this.log?.u8(8), this.log?.u32(id), this.log?.u32(sent);
    this.x.room_keys(id, sent >>> 0);
  }
  msg(id, m) {
    const d = enc.encode(typeof m === 'string' ? m : JSON.stringify(m));
    this.log?.u8(9), this.log?.u32(id), this.log?.bytes(d);
    this.put(d);
    this.x.room_msg(id);
  }
  brainReady(up) {
    this.log?.u8(10), this.log?.u32(up ? 1 : 0);
    this.x.room_brain_ready(up ? 1 : 0);
  }
  brainHeard(d) {
    this.log?.u8(11), this.log?.bytes(d);
    this.put(d);
    this.x.room_brain_heard();
  }
  step() {
    this.log?.u8(12);
    return this.x.room_step();
  }
  /* the tick's snapshot body for a ball (0: everyone's): the plain frame a Dedicated room's socket sends */
  snap(viewer = 0) {
    return this.got(this.x.room_snap(viewer));
  }
  /* the tick's text messages for a ball, as raw bytes ("\n" between) or as a list of strings */
  msgsRaw(viewer = 0) {
    return this.got(this.x.room_msgs(viewer));
  }
  msgs(viewer = 0) {
    const s = dec.decode(this.msgsRaw(viewer));
    return s ? s.split('\n') : [];
  }
  /* the step's messages for the brain (when the page carries it), raw: each kind u8 (1 text), len u32 LE, bytes */
  brainOutRaw() {
    return this.got(this.x.room_brain_out());
  }
  /* W2: a person joining as a socket would ({user, team, spectate, key, gid}): {id} (the connection) or {refused} */
  connect(j) {
    const d = enc.encode(JSON.stringify(j));
    this.put(d);
    const id = this.x.room_connect();
    this.log?.u8(15), this.log?.bytes(d), this.log?.u32(id);
    return id > 0 ? { id } : { refused: id === 0 ? dec.decode(this.got(this.x.room_out_len())) : 'bad message' };
  }
  /* a frame from the page: a string (text) or bytes (binary) */
  input(conn, data) {
    const text = typeof data === 'string';
    const d = text ? enc.encode(data) : data instanceof Uint8Array ? data : new Uint8Array(data);
    this.log?.u8(16), this.log?.u32(conn), this.log?.u32(text ? 1 : 2), this.log?.bytes(d);
    this.put(d);
    return this.x.room_in(conn, text ? 1 : 2) === 0;
  }
  /* the frames for that page since the last take, raw (op u8, len u32 LE, bytes each) */
  takeRaw(conn) {
    this.log?.u8(17), this.log?.u32(conn);
    return this.got(this.x.room_take(conn));
  }
  /* the same as a list: strings (text), Uint8Array (binary), null (closed: the room let it go) */
  take(conn) {
    const raw = this.takeRaw(conn);
    const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
    const list = [];
    for (let k = 0; k < raw.length; ) {
      const op = raw[k], n = dv.getUint32(k + 1, true);
      const b = raw.subarray(k + 5, k + 5 + n);
      list.push(op === 1 ? dec.decode(b) : op === 2 ? b : null);
      k += 5 + n;
    }
    return list;
  }
  disconnect(conn) {
    this.log?.u8(18), this.log?.u32(conn);
    this.x.room_disconnect(conn);
  }
  /* where the bots think: 1 in this instance, 0 the page's channel, 2 no bots' brain yet */
  brainWhere() {
    return this.x.room_brain_where();
  }
  close() {
    this.log?.u8(13);
    this.x.room_close();
  }
  calls() {
    return this.log?.done() ?? new Uint8Array();
  }
}
