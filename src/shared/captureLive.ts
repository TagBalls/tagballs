export const CAPTURE_LIVE = true;

/* the mode's name and line, in one place so a new name is a one-line change */
export const CAPTURE_LABEL = 'Capture the flag';
export const CAPTURE_LINE = 'Capture the flag or Neutral flag, the map decides.';
export const FLAG_KIND_NAME: Record<'ctf' | 'nf', string> = { ctf: 'Capture the flag', nf: 'Neutral flag' };
export const FLAG_KIND_SHORT: Record<'ctf' | 'nf', string> = { ctf: 'CTF', nf: 'NF' };
export const FLAG_KIND_LABEL: Record<'ctf' | 'nf', string> = { ctf: 'Two flags', nf: 'One flag' };
export const flagKind = (mode: string | undefined | null): string | null => (mode === 'ctf' || mode === 'nf' ? FLAG_KIND_SHORT[mode] : null);
