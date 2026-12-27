/* clipper-lib 6.4.2 (Angus Johnson's Clipper, Boost Software License 1.0) has no types of its own. cad.ts is the only
   user and goes through a few calls, so this stays loose. */
declare module 'clipper-lib' {
  /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
  const ClipperLib: any;
  export default ClipperLib;
}
