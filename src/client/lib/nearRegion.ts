import { useEffect, useState } from 'react';
import { api } from './api';
import { REGION_LABEL } from './settings';

let cache: Promise<string | null> | null = null;
let known: { region: string | null } | null = null;
export function nearRegion(): Promise<string | null> {
  cache ??= api<{ near?: string }>('/near')
    .then((r) => (r.near && REGION_LABEL[r.near] ? r.near : null))
    .catch(() => null)
    .then((r) => {
      known = { region: r };
      return r;
    });
  return cache;
}

/* your region and whether the answer is in (done: false while it's asked) */
export function useNear(): { region: string | null; done: boolean } {
  const [st, setSt] = useState(() => (known ? { region: known.region, done: true } : { region: null, done: false }));
  useEffect(() => {
    if (st.done) return;
    let live = true;
    void nearRegion().then((r) => live && setSt({ region: r, done: true }));
    return () => {
      live = false;
    };
  }, []);
  return st;
}
export const useNearRegion = () => useNear().region;

/* "My region only (US West)", "(finding…)" while asked, plain when it can't be told; `short`: the chip's "My region" */
export function homeName(region: string | null, done: boolean, short = false): string {
  const word = short ? 'My region' : 'My region only';
  if (region && REGION_LABEL[region]) return `${word} (${REGION_LABEL[region]})`;
  return done ? word : `${word} (finding…)`;
}
