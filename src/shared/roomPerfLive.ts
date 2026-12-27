const g = globalThis as { __TB_ROOMPERF?: Record<string, boolean>; process?: { env?: Record<string, string | undefined> } };
const ALL = ['FLAGS', 'SWITCHES', 'BOT_IDLE', 'HOOKS', 'SNAP_MAPS', 'TIMERS', 'SEND', 'UWS', 'CORK', 'OPS_CPU', 'MODS', 'BRAIN_AUTO', 'PREP', 'DIRECT_TLS', 'HL_RING', 'ALLOC'];
const over: Record<string, boolean> = { ...(g.__TB_ROOMPERF ?? {}) };
for (const s of (g.process?.env?.TB_ROOMPERF ?? '').split(',').filter(Boolean)) {
  const name = s.replace(/^-/, '');
  if (name === 'all') { for (const k of ALL) over[k] = !s.startsWith('-'); }
  else over[name] = !s.startsWith('-');
}
const on = (name: string, live: boolean) => (typeof over[name] === 'boolean' ? over[name] : live);
const ROOM_PERF_FLAGS = on('FLAGS', true);
const ROOM_PERF_SWITCHES = on('SWITCHES', true);
const ROOM_PERF_BOT_IDLE = on('BOT_IDLE', true);
const ROOM_PERF_HOOKS = on('HOOKS', true);
const ROOM_PERF_SNAP_MAPS = on('SNAP_MAPS', true);
const ROOM_PERF_TIMERS = on('TIMERS', true);
export const ROOM_PERF_SEND = on('SEND', true);
const ROOM_PERF_UWS = on('UWS', true);
const ROOM_PERF_CORK = on('CORK', true);
const ROOM_PERF_OPS_CPU = on('OPS_CPU', true);
const ROOM_PERF_MODS = on('MODS', true);
const ROOM_PERF_BRAIN_AUTO = on('BRAIN_AUTO', true);
const ROOM_PERF_PREP = on('PREP', true);
const ROOM_PERF_DIRECT_TLS = on('DIRECT_TLS', true);
const ROOM_PERF_HL_RING = on('HL_RING', true);
const ROOM_PERF_ALLOC = on('ALLOC', true);
