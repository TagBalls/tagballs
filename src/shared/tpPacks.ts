export interface TpPack {
  id: string;
  name: string;
  /* as credited by the pack */
  author: string;
  /* each name on its own, for royalties */
  authors: string[];
  folder: string;
  /* a pale floor */
  light: boolean;
  /* floor, wall, red ball, blue ball */
  swatch: [string, string, string, string];
  backdrop?: string;
  /* how a used boost, bomb or powerup shows it's coming back (respawnLook): 'ring' (missing), the lit sprite sweeping
     back in a circle; 'blink', no sweep: the dim tile blinks in its last second (packs whose art the sweep clashes with) */
  respawn?: 'ring' | 'blink';
}

const ALL_TP_PACKS: TpPack[] = [];
/* A build can leave these packs out (VITE_TP_PACKS=off): the picker then shows none and their images aren't shipped. */
const TP_OFF = (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_TP_PACKS === 'off';
export const TP_PACKS: TpPack[] = TP_OFF ? [] : ALL_TP_PACKS;
export const TP_PACK_BY_ID: Record<string, TpPack> = Object.fromEntries(TP_PACKS.map((p) => [p.id, p]));
export const tpPackUrl = (p: TpPack, file: string) => `/packs/tp/${p.folder}/${file}`;
/* a pack's respawn look: its own data's, else 'ring' (code packs, unknown ids) */
export const respawnLook = (id: string): 'ring' | 'blink' => TP_PACK_BY_ID[id]?.respawn ?? 'ring';
