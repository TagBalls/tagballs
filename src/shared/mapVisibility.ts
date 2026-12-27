/* Who can find and open a published map (server: src/server/mapVisibility.ts). Built-in maps are always public. */
export type MapVisibility = 'public' | 'unlisted' | 'private';

export const VISIBILITIES: readonly MapVisibility[] = ['public', 'unlisted', 'private'];
export const isVisibility = (v: unknown): v is MapVisibility => typeof v === 'string' && (VISIBILITIES as readonly string[]).includes(v);

/* the picker's options: a label and one line */
export const VISIBILITY_INFO: Record<MapVisibility, { label: string; desc: string }> = {
  public: { label: 'Public', desc: 'On the Maps page, in search and up for Quick Play.' },
  unlisted: { label: 'Unlisted', desc: 'Anyone with the link can play it. Not listed anywhere.' },
  private: { label: 'Private', desc: 'Only you. Players you invite to a game can play it there.' },
};
