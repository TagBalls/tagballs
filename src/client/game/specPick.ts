export function watchable(players: Iterable<{ id: number; team: number; spare?: boolean }>, alive: (id: number) => boolean, out: (id: number) => boolean, spec = 0): number[] {
  const inRound = [...players].filter((p) => p.team !== spec && !p.spare && !out(p.id)).sort((a, b) => a.team - b.team || a.id - b.id);
  const live = inRound.filter((p) => alive(p.id));
  return (live.length ? live : inRound).map((p) => p.id);
}
