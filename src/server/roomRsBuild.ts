/* The Rust room module's build id: its stamp's module hash (src/server/room_rs.stamp `wasm`, written by
   scripts/room-wasm.mjs ensure, checked by its `check` against the module the deploy ships, not in git). A verified
   solo run names the build it was played on (shared/soloLog.ts SoloSubmit.build) and is replayed only on that build
   (server/soloVerify.ts). Set by whoever has the stamp: the page (client/lib/wasmSources.ts, the stamp as text), the
   helpers Worker (roomRsWorker.ts); Node reads the file beside this one. '' when unknown (nothing verifies). */
let build = '';
export const buildOfStamp = (stamp: string) => /^wasm ([0-9a-f]{16,64})$/m.exec(stamp)?.[1]?.slice(0, 16) ?? '';
export function roomRsBuild(): string {
  if (build) return build;
  const fs = (globalThis as { process?: { getBuiltinModule?: (n: string) => unknown } }).process?.getBuiltinModule?.('node:fs') as { readFileSync(p: URL, e: 'utf8'): string } | undefined;
  for (const p of ['./room_rs.stamp', '../src/server/room_rs.stamp']) {
    try {
      if (fs) build = buildOfStamp(fs.readFileSync(new URL(p, (import.meta as { url: string }).url), 'utf8'));
      if (build) break;
    } catch { /* the next place */ }
  }
  return build;
}
