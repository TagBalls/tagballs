/* door: the world door to arrive at (server-rs door.rs; a Hangout room only, an unknown door does nothing) */
const HOST_JOIN_KEYS = ['gid', 'auto', 'mode', 'seat', 'group', 'spectate', 'pw', 'up', 'region', 'regions', 'home', 'door'] as const;

export function hostJoinQuery(page: URL, ticket: string): URLSearchParams {
  const q = new URLSearchParams();
  for (const k of HOST_JOIN_KEYS) {
    const v = page.searchParams.get(k);
    if (v) q.set(k, v);
  }
  q.set('t', ticket);
  return q;
}
