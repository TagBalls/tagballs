/* Flairs: the small picture beside a name. The running game's flairs are not part of this copy; these three plain ones
   were drawn for it. Add your own: an id, a name, how one gets it, and an SVG on a 16 by 16 grid. */
interface FlairDef {
  id: string;
  name: string;
  how: string;
  svg: string;
  /* an animated flair's picture at rest */
  still?: string;
}

const s = (body: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16">${body}</svg>`;

export const FLAIRS: FlairDef[] = [
  { id: 'disc', name: 'Disc', how: 'Make an account.', svg: s('<circle cx="8" cy="8" r="5.5" fill="#7fb7e8"/>') },
  { id: 'square', name: 'Square', how: 'Finish the tutorial.', svg: s('<rect x="3" y="3" width="10" height="10" fill="#8fd08f"/>') },
  { id: 'triangle', name: 'Triangle', how: 'Capture a flag.', svg: s('<path d="M8 2.5 14 13.5H2Z" fill="#e8b86a"/>') },
];
export const FLAIR_BY_ID: Record<string, FlairDef> = Object.fromEntries(FLAIRS.map((f) => [f.id, f]));
