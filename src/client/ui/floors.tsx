import { MAX_LAYERS, layerLabel, type MapDef } from '../../shared/map';

interface FloorsInfo { floors: string[]; planes: string[]; kinds: ('floor' | 'plane')[] }

/* every layer's name, by kind (the ground is a floor) */
export function floorsOf(def: Pick<MapDef, 'layers'>): FloorsInfo | null {
  const n = Math.min(Array.isArray(def.layers) ? def.layers.length : 0, MAX_LAYERS - 1);
  if (!n) return null;
  const out: FloorsInfo = { floors: [], planes: [], kinds: [] };
  for (let l = 0; l <= n; l++) {
    const kind = l && def.layers?.[l - 1]?.kind === 'plane' ? 'plane' : 'floor';
    out.kinds.push(kind);
    (kind === 'plane' ? out.planes : out.floors).push(layerLabel(def, l));
  }
  return out;
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
/* "3 floors", "2 floors, 1 plane" */
export const floorsLabel = (f: FloorsInfo) => [count(f.floors.length, 'floor'), ...(f.planes.length ? [count(f.planes.length, 'plane')] : [])].join(', ');
/* "Floors: Ground, Upper floor, Top floor. Planes: Basement." */
export const floorsTip = (f: FloorsInfo) => `Floors: ${f.floors.join(', ')}.${f.planes.length ? ` Planes: ${f.planes.join(', ')}.` : ''}`;

/* A stack of floors, the lowest at the bottom; `on`: the one lit (yours), else all alike */
export function IconFloors({ n, on = -1, size = 16 }: { n: number; on?: number; size?: number }) {
  const k = Math.max(1, Math.min(MAX_LAYERS, n));
  const gap = 24 / (k + 1);
  return (
    <svg className="ico floors-ico" width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      {Array.from({ length: k }, (_, i) => {
        const y = 24 - gap * (i + 1);
        return <path key={i} d={`M3 ${y} L12 ${y - 3.2} L21 ${y} L12 ${y + 3.2} Z`} fill={i === on ? '#9fe3ff' : 'currentColor'} fillOpacity={i === on ? 1 : on >= 0 ? 0.35 : 0.75} />;
      })}
    </svg>
  );
}
