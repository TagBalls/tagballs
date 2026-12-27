/* The picture scenes' files in this build (page only: Vite's import.meta.glob, which node has not got). main.tsx loads
   this; nothing the renderer, the game client, shared or server code imports may (backdrop-scenes-test checks). */
import { setPictureFiles } from './files';

setPictureFiles(import.meta.glob<string>('../../assets/scenes/*.{webp,jpg}', { query: '?url', import: 'default' }));
