/// <reference types="vite/client" />

declare const __BUILD_TIME__: string;
/* development-only pages (vite.config.ts): true under the dev server, false in builds */
declare const __DEV_PAGES__: boolean;
/* the built-in maps' index (scripts/lib/builtinMapFiles.ts): [id, file hash, name, mode, width, height, flags] */
declare module 'virtual:tb-builtin-index' {
  const rows: [string, string, string, string, number, number, number][];
  export default rows;
}
