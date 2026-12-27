/* Which picture scenes are in the build (scenes/picture.ts): a scene in PICTURE_KEYS is drawn from its file,
   src/client/assets/scenes/<key>.webp (3440x1440, under 400 KB; or .jpg) with an optional <key>-lq.webp (about 344x144,
   shown first). A scene whose file is missing is not offered: the picker leaves it out and the renderer loads nothing
   for it. Tests only: window.__TB_PICTURE { key: url } puts a picture in, { key: 'code' } its code-painted version. Kept
   apart from scenes/index.ts so the picker can ask without loading the scene code.
   The file list itself comes from scenes/pictureFiles.ts (Vite's import.meta.glob, page only), which main.tsx loads and
   which calls setPictureFiles, as lib/i18n.ts gives i18n/core.ts its chunks through setLoader: this module is reached
   by node-run code (render.ts, client.ts) and so never imports it; there the list is empty and no picture is offered. */
type Files = Record<string, () => Promise<string>>;
let FILES: Files = {};
export function setPictureFiles(f: Files) {
  FILES = f;
}
