export type MapMode = 'ctf' | 'nf' | 'rally' | 'egg' | 'race' | 'hang' | 'infect' | 'trails' | 'disc' | 'mini' | 'knock';
import { FLAG_KIND_NAME } from './captureLive';

/* (capture the flag as one line, shared/captureLive.ts: the two flag modes by their kind's name, "Neutral flag") */
export const MODE_LABEL: Record<MapMode, string> = { ctf: FLAG_KIND_NAME.ctf, nf: FLAG_KIND_NAME.nf, rally: 'Rally', egg: 'Eggball', race: 'Race', hang: 'Hangout', infect: 'Infection', trails: 'Light trails', disc: 'Frisbee', mini: 'Mini-game', knock: 'Knockout' };
