/* A small Refresh button for list pages: what you see comes from memory for a while (lib/pageCache.ts); this loads
   it again now. */
import { refreshPage } from '../lib/pageCache';

export function RefreshButton({ parts, label = 'Refresh' }: { parts: string[]; label?: string }) {
  return (
    <button type="button" className="page-refresh" onClick={() => refreshPage(parts)} aria-label={label} data-tip={label}>
      <svg width={15} height={15} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M21 12a9 9 0 1 1-2.64-6.36" />
        <path d="M21 3v6h-6" />
      </svg>
    </button>
  );
}
