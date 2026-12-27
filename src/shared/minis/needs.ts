/* What a mini-game map has (for MiniDef.needs, the editor's Check tab): tiles, end zones, crates and Mode pieces, read
 from the map as saved (no parse). */
import type { MapDef } from '../map';
import { marksOf, type MarkKind } from './marks';

const cells = (def: MapDef) => def.tiles.join('');
export const hasTile = (def: MapDef, ch: string) => cells(def).includes(ch);
export const countTile = (def: MapDef, ch: string) => cells(def).split(ch).length - 1;
/* an end zone of this team: red '[' or blue ']' */
export const hasZone = (def: MapDef, team: 1 | 2) => hasTile(def, team === 1 ? '[' : ']');
export const hasAnyZone = (def: MapDef) => hasZone(def, 1) || hasZone(def, 2);
export const crateCount = (def: MapDef) => (def.contraptions ?? []).filter((c) => c.kind === 'crate').length;
export const marks = (def: MapDef, k: MarkKind, team?: number) => marksOf(def, k, team).length;
/* a list of messages: each [problem?, message] that holds */
export const needsOf = (...rules: [boolean, string][]) => rules.filter(([bad]) => bad).map(([, m]) => m);
