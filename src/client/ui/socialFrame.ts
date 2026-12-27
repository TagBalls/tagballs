import { createContext, useContext, useEffect } from 'react';
import type { SideLink } from './sideNav';

export const SocialFrame = createContext(false);
export const useInSocial = () => useContext(SocialFrame);

export interface SocialKids { links: SideLink[]; cur: string | null; pick?: (id: string) => void }
export const SocialKidsSet = createContext<((k: SocialKids | null) => void) | null>(null);
export function useSocialKids(kids: SocialKids | null) {
  const set = useContext(SocialKidsSet);
  /* (handed over when what they say changes, not on every draw: their icons are new elements each time) */
  const key = kids ? `${kids.cur}|${kids.links.map((l) => `${l.id}:${l.label}:${l.href}:${l.n ?? ''}:${l.cls ?? ''}`).join(',')}` : '';
  useEffect(() => {
    if (!set) return;
    set(kids);
  }, [set, key]);
  useEffect(() => () => set?.(null), [set]);
}
