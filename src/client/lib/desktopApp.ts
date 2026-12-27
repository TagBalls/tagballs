/* openBrowser: one of the site's /desktop-signin pages in the system browser (apps from before it don't have it) */
export const desktopApp = (window as unknown as { tagballsDesktop?: { version: string; platform: string; openBrowser?: (url: string) => void } }).tagballsDesktop ?? null;
