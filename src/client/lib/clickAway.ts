import { useEffect } from 'react';
import { isGamePath } from './social';

/* `keep`: what else isn't outside (by default dialogs, menus, a card, toasts); a menu inside a dialog (a chat row's ⋯,
   ui/chatPanel.tsx) passes its own, so a click elsewhere in that dialog closes it */
const KEEP = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], .pcard, .toast, .toasts';
export function useClickAway(open: boolean, inside: () => (Element | null | undefined)[], close: () => void, keep = KEEP) {
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (!t || !t.isConnected || inside().some((el) => !!el && el.contains(t))) return;
      if (t.closest(keep)) return;
      close();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      /* (a game in play has Esc for its menu; a card or dialog closes first) */
      if (isGamePath() && document.querySelector('.game-keep:not(.away) .game-canvas')) return;
      if (document.querySelector('.pcard, [role="alertdialog"], .modal-back')) return;
      close();
    };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('keydown', key);
    };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
}
