/* Which WebAssembly module answers tb.pathTo in Rust (pathTo.ts) when its caller didn't hand one over: the Rust room's
   module a room was made with in this process (rsRoom.ts, a League match on the Rust room), else the bot brain's
   (brainRsSource.ts: the page's fetch, Node's file). A leaf with no imports, so the Workers that never load either take
   nothing from it. A module without the boundary (an older build) is passed over by pathTo.ts. */
let room: WebAssembly.Module | null = null;
let brain: (() => WebAssembly.Module | null) | null = null;

export function pathRsRoomModule(m: WebAssembly.Module) {
  room = m;
}
export function setPathRsBrainSource(f: () => WebAssembly.Module | null) {
  brain = f;
}
