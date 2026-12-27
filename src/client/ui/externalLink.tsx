import type { ReactNode } from 'react';
import './externalLink.css';

function ExternalIcon({ size = 11 }: { size?: number }) {
  return (
    <svg className="ext-ico" width={size} height={size} viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M7 1.5h3.5V5M10.5 1.5 5.5 6.5M9 7.5v2.5a.5.5 0 0 1-.5.5h-6a.5.5 0 0 1-.5-.5v-6a.5.5 0 0 1 .5-.5H5" />
    </svg>
  );
}

/* `label`: the hover text and the accessible name (it should say it opens in a new tab) */
export function ExternalLink({ href, label, className, children, testId }: { href: string; label?: string; className?: string; children: ReactNode; testId?: string }) {
  const title = label ?? 'Opens in a new tab';
  return (
    <a className={`ext-link${className ? ` ${className}` : ''}`} href={href} target="_blank" rel="noopener noreferrer" title={title} aria-label={title} data-testid={testId}>
      {children}
      <ExternalIcon />
    </a>
  );
}
