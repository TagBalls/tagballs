import { useEffect, useState } from 'react';
import { api } from './api';
import { useMe } from './me';
import type { MyTeams } from '../../shared/teams';

let mineCache: MyTeams | null = null;
const mineSubs = new Set<(m: MyTeams) => void>();
export async function loadMyTeams() {
  const m = await api<MyTeams>('/teams/mine');
  mineCache = m;
  mineSubs.forEach((f) => f(m));
  return m;
}
export function useMyTeams() {
  const me = useMe();
  const [m, setM] = useState<MyTeams | null>(mineCache);
  useEffect(() => {
    mineSubs.add(setM);
    if (me) void loadMyTeams().catch(() => {});
    return () => void mineSubs.delete(setM);
  }, [me?.id]);
  return me ? m : null;
}

