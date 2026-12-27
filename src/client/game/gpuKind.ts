/* What the browser reports about the graphics chip, for the player (Settings: the Graphics line) and the
   slow-game offer: its class and a short name. Pure: the renderer string comes from game/backdropCull.ts gpuName (the
   WebGL renderer, read once), '' with no WebGL at all. A page cannot pick the chip a 2D canvas is drawn on: the browser
   (its hardware acceleration setting) and the system (Windows: Settings, Display, Graphics, per app) do. */
import { integratedGpu } from './frameLock';

type GpuKind = 'software' | 'integrated' | 'discrete' | 'unknown';

/* software: no WebGL, or a renderer that draws on the CPU (SwiftShader, llvmpipe, Microsoft Basic Render Driver);
   integrated: a chip built into the processor (frameLock.ts integratedGpu), Apple's one chip, a phone's;
   discrete: a graphics card (NVIDIA, AMD Radeon RX and Pro, Intel Arc A and B); else unknown (a renderer string the
   browser hides, such as Firefox's generic names or a privacy mode's) */
function gpuKind(r: string | null | undefined, webgl = true): GpuKind {
  if (!webgl) return 'software';
  const s = String(r ?? '');
  if (/swiftshader|llvmpipe|softpipe|software|basic render/i.test(s)) return 'software';
  if (!s.trim()) return 'unknown';
  if (integratedGpu(s) || /apple|\bm[1-9]\b|mali|adreno|powervr|videocore/i.test(s)) return 'integrated';
  if (/nvidia|geforce|rtx|gtx|quadro/i.test(s)) return 'discrete';
  if (/intel/i.test(s) && /arc/i.test(s)) return 'discrete';
  if (/radeon|amd/i.test(s)) return 'discrete';
  return 'unknown';
}

/* the chip's name without the browser's wrapping: ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11 vs_5_0 ps_5_0, D3D11)
   reads Intel(R) UHD Graphics 620 */
function gpuLabel(r: string | null | undefined): string {
  let s = String(r ?? '').trim();
  const angle = /^ANGLE \((.*)\)$/i.exec(s);
  if (angle) {
    const parts = angle[1].split(', ');
    s = parts.length >= 2 ? parts[1] : parts[0];
  }
  s = s
    .replace(/^ANGLE Metal Renderer:\s*/i, '')
    .replace(/\s*\(0x[0-9a-f]+\)/gi, '')
    .replace(/\s+OpenGL Engine$/i, '')
    .replace(/\s+(Direct3D\d*|D3D\d+|vs_\d_\d|ps_\d_\d)(\s+.*)?$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  return s.length > 60 ? `${s.slice(0, 57)}...` : s;
}

/* the Graphics line's words: the name, then one short line where the browser could draw faster */
export function gpuLine(r: string | null | undefined, webgl = true): { name: string; kind: GpuKind; hint: string } {
  const kind = gpuKind(r, webgl), name = gpuLabel(r);
  const hint =
    kind === 'software'
      ? 'Software drawing: the browser is not using a graphics card. Turn on hardware acceleration in the browser’s settings and restart it. On a laptop with two graphics chips, also set the browser to the high-performance chip in the system’s graphics settings.'
      : kind === 'integrated' && !/apple|\bm[1-9]\b|mali|adreno|powervr|videocore/i.test(String(r ?? ''))
        ? 'Integrated graphics. On a laptop with two graphics chips, set the browser to the high-performance chip in the system’s graphics settings.'
        : '';
  return { name: kind === 'software' ? 'Software drawing' : name || 'Not reported', kind, hint };
}
