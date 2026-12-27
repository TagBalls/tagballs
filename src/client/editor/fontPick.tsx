/* The text fonts as a list you can see: each font's name drawn in that font, as the walls (or map art) would be built
   (cadText.ts buildText), so you know what a font looks like before you pick it. Fonts load as the list opens (the
   Text sheet, a text shape's settings, map art's Text), never with the game. */
import { useEffect, useState } from 'react';
import { resolveNode } from '../../shared/cad';
import { TEXT_FONTS, buildText, loadFont } from './cadText';

/* each font's name as an SVG path, in a 0..1-high box: [d, width] */
const drawn = new Map<string, [string, number]>();
async function nameIn(id: string, label: string): Promise<[string, number] | null> {
  const key = `${id}|${label}`;
  const got = drawn.get(key);
  if (got) return got;
  let data;
  try { data = await loadFont(id); } catch { return null; }
  const n = buildText({ s: label, f: id, z: 1, t: 0.16 }, data, [0, 0], { w: 4000, h: 4000 });
  if (typeof n === 'string') return null;
  const flats = resolveNode(n, { w: 4000, h: 4000 });
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const f of flats) for (const p of f.pts) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
  if (!Number.isFinite(x0)) return null;
  const k = 1 / Math.max(0.01, y1 - y0);
  const d = flats.map((f) => [f.pts, ...(f.holes ?? [])].map((r) => `M${r.map((p) => `${((p[0] - x0) * k).toFixed(3)} ${((p[1] - y0) * k).toFixed(3)}`).join('L')}${f.closed ? 'Z' : ''}`).join('')).join('');
  const out: [string, number] = [d, (x1 - x0) * k];
  drawn.set(key, out);
  return out;
}
/* (the editor's own Basic font has capitals and digits only) */
const labelOf = (f: (typeof TEXT_FONTS)[number]) => (f.id === 'basic' ? 'BASIC' : f.name.replace(/^Hershey /, ''));

export function FontPick({ value, onPick, testid }: { value: string; onPick: (id: string) => void; testid?: string }) {
  const [, bump] = useState(0);
  useEffect(() => {
    let live = true;
    void (async () => {
      for (const f of TEXT_FONTS) {
        if (drawn.has(`${f.id}|${labelOf(f)}`)) continue;
        await nameIn(f.id, labelOf(f));
        if (live) bump((n) => n + 1);
      }
    })();
    return () => { live = false; };
  }, []);
  return (
    <div className="font-pick" role="listbox" aria-label="Font" data-testid={testid}>
      {TEXT_FONTS.map((f) => {
        const d = drawn.get(`${f.id}|${labelOf(f)}`);
        return (
          <button key={f.id} type="button" role="option" aria-selected={value === f.id} className={value === f.id ? 'on' : ''} data-font={f.id} aria-label={`${f.name}: ${f.note}`} data-tip={`${f.name}. ${f.note}.${f.kind === 'stroke' ? ' Lines of any thickness.' : ' Filled letters; holes stay open.'}`} onClick={() => onPick(f.id)}>
            {d ? (
              <svg height={18} width={Math.min(150, Math.max(18, d[1] * 18))} viewBox={`-0.05 -0.05 ${d[1] + 0.1} 1.1`} preserveAspectRatio="xMinYMid meet" aria-hidden>
                <path d={d[0]} fillRule="evenodd" />
              </svg>
            ) : <span className="font-pick-wait">{f.name}</span>}
            <small>{f.kind === 'stroke' ? 'Lines' : 'Filled'}</small>
          </button>
        );
      })}
    </div>
  );
}
