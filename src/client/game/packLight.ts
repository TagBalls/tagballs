/* Light: Arcade's light counterpart, free for everyone. Arcade's pieces and styles (raised walls, soft shadows, shiny
   balls; flat floor tiles) on a pale cool floor, with every color picked again for a light floor (the numbers: scripts/pack-cover-test.ts).
   Pure data: render.ts PACK_THEMES and packs.ts PACKS list it. */
export const LIGHT_INFO = {
  id: 'light', name: 'Light', desc: 'Arcade on a light floor.',
  swatch: ['#d4d8df', '#5a6684', '#c41b38', '#1665d8'] as [string, string, string, string],
};

export const LIGHT_PACK = {
  c: {
    /* a pale cool floor (not white), the outside a step darker, walls well darker than the floor */
    voidHi: '#bcc3ce', speck: '#7d879c', void: '#a8b0bd', floorA: '#d4d8df', floorB: '#d0d5dd', grid: 'rgba(30,40,70,0.06)',
    wall: '#5a6684', wallTop: '#7a87a4', wallEdge: '#353e56', wallShade: '#4a5573',
    /* team colors deepened to hold about Arcade's contrast on the floor (red 4.0:1, blue 3.7:1) */
    red: '#c41b38', redDark: '#8c0f22', redSoft: 'rgba(196,27,56,0.2)', blue: '#1665d8', blueDark: '#0c3c8a', blueSoft: 'rgba(22,101,216,0.22)',
    yellow: '#c39100', yellowDark: '#7a5700',
    /* spikes dark on light, the opposite of Arcade's light ones on dark */
    spike: '#2f3546', spikeDark: '#121520',
    grip: '#0b9c82', blast: '#e2601a', hunter: '#4f8f0c', portal: '#7a4ae8',
    text: '#161b29', textDim: '#475069', labelStroke: 'rgba(255,255,255,0.92)', reserved: '#167a22',
    light: true,
    boost: '#e9a400', halo: 'rgba(24,30,48,0.8)', gate: '#14824a',
    ice: 'rgba(90,165,225,0.45)', iceLine: 'rgba(255,255,255,0.9)', mud: 'rgba(104,66,34,0.82)', mudDark: 'rgba(60,38,18,0.6)',
    rubber: '#4c1d95', rubberHi: '#a78bfa', rubberLo: '#7c3aed', rubberRim: '#5b21b6',
    /* sparks, rings and teamless respawn outlines, white on Arcade: dark slate here */
    fxInk: '#2a3247',
    /* a used boost, bomb or orb: a darker base and a pale empty track, so the refill's sweep reads (render.ts usedBase) */
    usedBase: 'rgba(42,50,71,0.2)', usedTrack: '#ffffff',
  },
  s: {
    floor: 'tiles', wall: 'panel', sky: 'plain',
    /* (no floor bevel: its shaded tile edges read as a heavy grid on a light floor) */
    floorBevel: false, wallBevel: true, wallShadow: true, glow: false, gloss: true, ballShadow: true, wallTexture: true,
  },
} as const;
