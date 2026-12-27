/* Texture packs: every pack is drawn in code, so they stay crisp at any zoom and need no image files. */
import { LIGHT_INFO } from './packLight';
interface PackInfo {
  id: string;
  name: string;
  desc: string;
  /* swatches for the settings picker: floor, wall, red, blue */
  swatch: [string, string, string, string];
  backdrop?: string;
}

export const PACKS: PackInfo[] = [
  { id: 'arcade', name: 'Arcade', desc: 'Shiny balls, raised walls, soft shadows.', swatch: ['#232a3d', '#4b5878', '#ff3b55', '#2f8cff'] },
  LIGHT_INFO,
  { id: 'neon', name: 'Neon', desc: 'Dark glass and glowing edges.', swatch: ['#141a28', '#5b7cff', '#ff4d6d', '#3fa7ff'] },
  { id: 'paper', name: 'Paper', desc: 'Light, flat and calm.', swatch: ['#efe9dc', '#8b8476', '#e5484d', '#3e7bd6'] },
  { id: 'contrast', name: 'High contrast', desc: 'Maximum readability.', swatch: ['#000000', '#ffffff', '#ff2a2a', '#00a2ff'] },
  { id: 'midnight', name: 'Midnight', desc: 'Very dark and low glare, for long sessions.', swatch: ['#0f1116', '#1d2028', '#d8434f', '#3a78dc'] },
  { id: 'turf', name: 'Turf', desc: 'Mown grass, white lines, concrete stands.', swatch: ['#3f8a3c', '#9a9c98', '#ff3b4e', '#2b86ff'] },
  { id: 'circuit', name: 'Circuit', desc: 'Green board, copper traces, chip walls.', swatch: ['#145234', '#17191d', '#ff4057', '#3d8fff'] },
];

