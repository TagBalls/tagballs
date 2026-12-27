/* What the running game measures about itself is not part of this copy. These stand in for it: errors and notes go to
   the log, everything else is passed through. */
export class Ops {
  constructor(..._a: unknown[]) {}
  hostHealth(..._a: unknown[]) {}
  hostNote(text: string) {
    console.log(`hosts: ${text}`);
  }
  dbSize(_n: number | null) {}
  request<T>(_req: Request, f: () => T): T {
    return f();
  }
  job<T>(_name: string, f: () => T): T {
    return f();
  }
}
/* the commits a Rust room may be built at (RUST_GIT, separated by commas) */
export const rustGitsOf = (v: string | undefined): string[] => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);
