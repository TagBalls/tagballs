import { CAPACITY_DEFAULTS, mayPlace, serverReportOf, withBrake, type BrakeHealth, type CapacityProc, type PlaceGate, type ServerReport } from '../shared/capacity';
import { queueTeamSize } from '../shared/maps';
import type { HostHealth } from './hostPick';
import { ROOM_STALE_MS } from './reportPace';
import { rustAllProcs, rustProcBase, type RustProc } from './rustRooms';
import type { World } from './worker';

type CapacityHost = Pick<World, 'capBrake' | 'capConf' | 'dir' | 'rustProcHosts' | 'rustRoomsCfg'>;
/* a process's answer for its brake, with its server's open rooms and room processes' CPU summed over its processes'
   last answers within staleMs (the pair process of a rolling deploy shares the vCPUs with the one it replaces) */
export function capHealth(w: CapacityHost, id: string, h: HostHealth): BrakeHealth {
  const c = w.capConf() ?? CAPACITY_DEFAULTS;
  let rooms = 0, cpuRooms = 0;
  const seen = new Set<string>([h.url]);
  /* (every room process of the server, a draining one too: its rooms still run on the same vCPUs) */
  const gs: HostHealth[] = [h];
  for (const p of rustAllProcs(w.rustRoomsCfg())) {
    const base = rustProcBase(p);
    if (p.id !== id || p.backup || seen.has(base)) continue;
    seen.add(base);
    const g = w.rustProcHosts.lastGood(base);
    if (g && Math.abs(h.at - g.at) <= c.staleMs) gs.push(g);
  }
  for (const g of gs) {
    rooms += Math.max(0, g.rooms | 0);
    if (typeof g.cpu === 'number' && Number.isFinite(g.cpu)) cpuRooms += Math.max(0, g.cpu);
  }
  return { at: h.at, ok: h.ok, cpu: h.cpu, ...(h.cpuMachine !== undefined ? { cpuMachine: h.cpuMachine } : {}), tickP99: h.tickP99, cores: h.cores, vcpus: h.cores, rooms, cpuRooms };
}
function capReport(w: CapacityHost, id: string): ServerReport {
  const now = Date.now();
  const procs = rustAllProcs(w.rustRoomsCfg()).filter((p) => p.id === id && !p.backup);
  const seen = new Set<string>();
  const hs: CapacityProc[] = [];
  for (const p of procs) {
    const base = rustProcBase(p);
    const h = seen.has(base) ? undefined : w.rustProcHosts.lastGood(base);
    seen.add(base);
    if (h && !h.draining) hs.push(h);
  }
  const rooms = [...w.dir.values()].filter((e) => e.rust && !e.backup && e.host === id && now - e.at < ROOM_STALE_MS);
  return serverReportOf(id, hs, rooms);
}
/* rustChoose's weighted gate while CAPACITY_WEIGHTED is on ({} while off: today's rule exactly), one report per
   server per pick */
export function capGateOpt(w: CapacityHost): { gate?: (p: RustProc, h: HostHealth) => PlaceGate | null } {
  const c = w.capConf();
  if (!c) return {};
  const memo = new Map<string, ServerReport>();
  return {
    gate: (p, h) => {
      if (p.backup) return null;
      let r = memo.get(p.id);
      if (!r) memo.set(p.id, (r = capReport(w, p.id)));
      /* (the count, then this process's measured brake: shared/capacity.ts withBrake) */
      const now = Date.now();
      return withBrake(mayPlace(r, c, now, queueTeamSize(p.line) * 2), w.capBrake.state(h.url, now, c), c);
    },
  };
}
