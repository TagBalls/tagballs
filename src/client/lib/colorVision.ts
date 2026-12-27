import { contrast } from './colorMath';

export type ColorVision = 'default' | 'redGreen' | 'blueYellow' | 'contrast';
export const CV_ORDER: ColorVision[] = ['default', 'redGreen', 'blueYellow', 'contrast'];
export const CV_LABEL: Record<ColorVision, string> = {
  default: 'Default',
  redGreen: 'Red-green safe',
  blueYellow: 'Blue-yellow safe',
  contrast: 'High contrast',
};
export const CV_HINT: Record<ColorVision, string> = {
  default: "Each texture pack's own team colors.",
  redGreen: 'For protanopia and deuteranopia: pink-red and cyan-blue teams.',
  blueYellow: 'For tritanopia: crimson and teal teams.',
  contrast: 'Team colors that differ in brightness too, for any color vision.',
};

interface TeamSet {
  red: string;
  redDark: string;
  redSoft: string;
  blue: string;
  blueDark: string;
  blueSoft: string;
}
/* the site's team inks (CSS, a11y.css): text on the dark site and its game panels */
interface TeamInk {
  red: string;
  redInk: string;
  redDeep: string;
  blue: string;
  blueInk: string;
  blueDeep: string;
}

const hex2 = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const mix = (h: string, to: number, k: number) => '#' + hex2(h).map((v) => Math.round(v + (to - v) * k).toString(16).padStart(2, '0')).join('');
const soft = (h: string, a: number) => `rgba(${hex2(h).join(',')},${a})`;
const set = (red: string, blue: string, light: boolean, wash: number): TeamSet => ({
  red, redDark: mix(red, 0, 0.45), redSoft: soft(red, wash),
  blue, blueDark: mix(blue, 0, 0.45), blueSoft: soft(blue, wash),
});

const CV_PAIRS: Record<Exclude<ColorVision, 'default'>, { dark: [string, string]; light: [string, string] }> = {
  redGreen: { dark: ['#e2367e', '#33ddff'], light: ['#861330', '#1979ff'] },
  blueYellow: { dark: ['#df2040', '#20dfcf'], light: ['#861313', '#089186'] },
  contrast: { dark: ['#ff4d97', '#66f2ff'], light: ['#c91d48', '#081391'] },
};

/* the team colors a preset draws with on a dark or light floor; null: the pack's own */
export function cvTeams(cv: ColorVision | undefined, light: boolean): TeamSet | null {
  if (!cv || cv === 'default' || !CV_PAIRS[cv]) return null;
  const [r, b] = CV_PAIRS[cv][light ? 'light' : 'dark'];
  return set(r, b, light, cv === 'contrast' ? 0.34 : light ? 0.2 : 0.22);
}

/* The site's team inks for a preset: the dark-floor pair, lifted until text in it reads 4.5:1 on the darkest panel */
const PANEL = '#121a2b';
function readable(c: string) {
  let x = c;
  for (let i = 0; i < 20 && contrast(x, PANEL) < 4.5; i++) x = mix(x, 255, 0.08);
  return x;
}
function cvInk(cv: ColorVision | undefined): TeamInk | null {
  if (!cv || cv === 'default' || !CV_PAIRS[cv]) return null;
  const [r, b] = CV_PAIRS[cv].dark;
  return { red: r, redInk: readable(r), redDeep: mix(r, 0, 0.35), blue: b, blueInk: readable(b), blueDeep: mix(b, 0, 0.35) };
}

export const cvOf = (s: { colorVision?: ColorVision }): ColorVision => (s.colorVision && CV_ORDER.includes(s.colorVision) ? s.colorVision : 'default');
/* the device asks for more contrast (prefers-contrast: more, or a forced-colors mode such as Windows High Contrast) */
let contrastMq: MediaQueryList[] | null = null;
function deviceContrast() {
  if (!contrastMq) contrastMq = typeof matchMedia === 'undefined' ? [] : ['(prefers-contrast: more)', '(forced-colors: active)'].map((q) => matchMedia(q));
  return contrastMq.some((m) => m.matches);
}
export const teamMarksOn = (s: { teamMarks?: boolean; colorVision?: ColorVision }) => s.teamMarks ?? (cvOf(s) !== 'default' || deviceContrast());
/* the one line under the switch saying when it comes on by itself */
export const TEAM_MARKS_NOTE = 'On with any color vision preset, or when your device asks for more contrast.';

/* the page's side: the preset's team inks as CSS variables on <html> (a11y.css scopes them to team classes) */
let cssNow = '';
export function applyColorVisionCss(cv: ColorVision) {
  if (typeof document === 'undefined' || cv === cssNow) return;
  cssNow = cv;
  const el = document.documentElement, ink = cvInk(cv);
  if (!ink) {
    delete el.dataset.cv;
    for (const k of ['red', 'red-ink', 'red-deep', 'blue', 'blue-ink', 'blue-deep']) el.style.removeProperty(`--cv-${k}`);
    return;
  }
  el.dataset.cv = cv;
  el.style.setProperty('--cv-red', ink.red);
  el.style.setProperty('--cv-red-ink', ink.redInk);
  el.style.setProperty('--cv-red-deep', ink.redDeep);
  el.style.setProperty('--cv-blue', ink.blue);
  el.style.setProperty('--cv-blue-ink', ink.blueInk);
  el.style.setProperty('--cv-blue-deep', ink.blueDeep);
}
