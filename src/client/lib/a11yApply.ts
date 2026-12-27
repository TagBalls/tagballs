/* Settings > Accessibility on every page: keeps <html>'s attributes in step with the settings (a11y.css, imported by
   main.tsx). Started once from main.tsx, before the first paint. */
import { getSettings, onSettings } from './settings';
import { applyColorVisionCss, cvOf } from './colorVision';
import { startMotion } from './motion';
import { applyTextSize, textScaleOf } from './textSize';
import { startDialogFocus } from './dialogFocus';

let started = false;
export function startA11y() {
  if (started) return;
  started = true;
  const apply = () => {
    applyColorVisionCss(cvOf(getSettings()));
    applyTextSize(textScaleOf(getSettings()));
  };
  apply();
  onSettings(apply);
  startMotion();
  /* every modal dialog: focus in, Tab kept inside, focus back on close (lib/dialogFocus.ts) */
  startDialogFocus();
}
