/* The 3D views' loader, shared by the game (Play.tsx) and replays (ReplayView.tsx).
   three.js and view3d.ts load with a dynamic import the first time a 3D view is wanted, so the 2D game never fetches
   them. No WebGL, a failed context or a lost one: 2D for the rest of the visit, with a note. */
import type { DrawInput, Renderer } from '../render';
import type { Frame3D, View3D, View3DMode } from './view3d';

export type { View3DMode };
/* Settings > Display > View. The ids stay as saved ('chase' shows as Third person, 'manual' as Free camera) */
export type ViewSetting = '2d' | 'top' | 'tilted' | 'chase' | 'first' | 'manual';
export const VIEW_LABEL: Record<ViewSetting, string> = { '2d': '2D', top: '3D top-down', tilted: '3D tilted', chase: '3D third person', first: '3D first person', manual: '3D free camera' };
export const VIEW_SHORT: Record<ViewSetting, string> = { '2d': '2D', top: 'Top-down', tilted: 'Tilted', chase: 'Third person', first: 'First person', manual: 'Free camera' };
/* the fewest words, where all six share a phone-wide row */
export const VIEW_TINY: Record<ViewSetting, string> = { '2d': '2D', top: 'Top', tilted: 'Tilted', chase: 'Third', first: 'First', manual: 'Free' };
export const VIEW_ORDER: ViewSetting[] = ['2d', 'top', 'tilted', 'chase', 'first', 'manual'];

export function webglAvailable() {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') ?? c.getContext('webgl'));
  } catch {
    return false;
  }
}

export class View3DHost {
  private v: View3D | null = null;
  private loading = false;
  private disposed = false;
  /* WebGL missing, failed or lost: 2D from here on */
  failed = false;
  constructor(private canvas: HTMLCanvasElement, private renderer: Renderer, private note: (text: string) => void) {}

  /* Each frame, the view wanted (null: 2D). True when the 3D view draws this frame; the first frames after a switch
     draw 2D while three.js loads. */
  ready(mode: View3DMode | null): boolean {
    if (!mode || this.failed) {
      if (this.v) this.stop();
      return false;
    }
    if (this.v) return true;
    if (!this.loading) this.start();
    return false;
  }

  /* (development: the view itself, for scripts poking at it) */
  get view() {
    return this.v;
  }
  /* the 3D view's numbers (tests, the frame-time check); null while 2D */
  stats() {
    return this.v?.stats() ?? null;
  }
  floorAB() {
    return this.v?.floorAB() ?? null;
  }
  floorMirror() {
    return this.v?.floorMirror() ?? null;
  }

  frame(d: DrawInput, dt: number, o: Frame3D) {
    if (!this.v) return;
    this.canvas.style.opacity = '0';
    this.v.frame(d, dt, o);
  }

  private start() {
    if (!webglAvailable()) return this.fail('3D isn’t available here. Showing 2D.');
    this.loading = true;
    /* (one more try after a moment: a deploy that just replaced the files, or a blip, shouldn't drop you to 2D) */
    import('./view3d')
      .catch(() => new Promise((r) => setTimeout(r, 1200)).then(() => import('./view3d')))
      .then((mod) => {
        this.loading = false;
        if (this.disposed || this.failed) return;
        const v = mod.View3D.create(this.canvas, this.renderer, () => this.fail('3D stopped. Showing 2D.'));
        if (!v) return this.fail('3D isn’t available here. Showing 2D.');
        this.v = v;
        this.renderer.pick3d = (x, y) => v.pick(x, y);
        this.renderer.project3d = (x, y) => v.project(x, y);
      })
      .catch(() => {
        this.loading = false;
        this.fail('3D didn’t load. Showing 2D.');
      });
  }

  private fail(text: string) {
    if (this.failed) return;
    this.failed = true;
    this.stop();
    this.note(text);
  }

  private stop() {
    this.v?.dispose();
    this.v = null;
    this.renderer.pick3d = null;
    this.renderer.project3d = null;
    this.canvas.style.opacity = '';
  }

  dispose() {
    this.disposed = true;
    this.stop();
  }
}
