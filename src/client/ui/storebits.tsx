import './gems.css';

export function Coin({ size = 14 }: { size?: number }) {
  return (
    <svg className="coin" width={size} height={size} viewBox="0 0 16 16" aria-hidden>
      <circle cx="8" cy="8" r="7" fill="#f2b632" />
      <circle cx="8" cy="8" r="5.2" fill="#ffd56b" stroke="#c98a12" strokeWidth="0.9" />
      {/* a C for credits: the plus belongs to the Plus mark */}
      <path d="M10.1 6.1a2.7 2.7 0 1 0 0 3.8" fill="none" stroke="#a86e08" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

/* The Plus mark wherever it shows (names, store, locker): the same gold coin as on ball labels and in chat, so Plus
   reads as one thing everywhere. `label` adds the word for places where the coin alone could be missed (prices). */
export function PlusMark({ title = 'TagBalls Plus member', size = 14, label, tip }: { title?: string; size?: number; label?: string; tip?: string }) {
  if (tip) return <span className={`plus-mark has-tip${label ? ' with-label' : ''}`} data-tip={tip} tabIndex={0} role="img" aria-label={tip} data-testid="plus-mark"><PlusIcon size={size} title="" />{label && <span aria-hidden>{label}</span>}</span>;
  return <span className={`plus-mark${label ? ' with-label' : ''}`} title={title}><PlusIcon size={size} title={title} />{label && <span>{label}</span>}</span>;
}

/* The quiet version for busy places like chat: a small gold coin with a plus, the same mark as on ball labels. */
export function PlusIcon({ size = 13, title = 'TagBalls Plus member' }: { size?: number; title?: string }) {
  return (
    <svg className="plus-icon" width={size} height={size} viewBox="0 0 16 16" {...(title ? { role: 'img', 'aria-label': title } : { 'aria-hidden': true })}>
      {title && <title>{title}</title>}
      <defs>
        <linearGradient id="plus-icon-g" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffe08a" />
          <stop offset="1" stopColor="#e9a628" />
        </linearGradient>
      </defs>
      <circle cx="8" cy="8" r="7" fill="url(#plus-icon-g)" stroke="#7a5208" strokeWidth="1.2" />
      <path d="M8 4.6v6.8M4.6 8h6.8" stroke="#3d2700" strokeWidth="1.9" strokeLinecap="round" />
    </svg>
  );
}

export function IconBag({ size = 17 }: { size?: number }) {
  return (
    <svg className="ico" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M5 8h14l-1.2 11.5a1.5 1.5 0 0 1-1.5 1.5H7.7a1.5 1.5 0 0 1-1.5-1.5z" />
      <path d="M9 10.5V7a3 3 0 0 1 6 0v3.5" />
    </svg>
  );
}

/* (one formatter for every price: toLocaleString makes a new one per call) */
let creditsFmt: Intl.NumberFormat | null = null;
export const fmtCredits = (n: number) => (creditsFmt ??= new Intl.NumberFormat('en-US')).format(n);
export const fmtGems = fmtCredits;

export function Gem({ size = 14 }: { size?: number }) {
  return (
    <svg className="gem" width={size} height={size} viewBox="0 0 16 16" aria-hidden>
      <defs>
        <linearGradient id="gem-g" x1="0" y1="0" x2="0.4" y2="1">
          <stop offset="0" stopColor="#a8f0ff" />
          <stop offset="0.45" stopColor="#5aa8ff" />
          <stop offset="1" stopColor="#8a5cff" />
        </linearGradient>
      </defs>
      <path d="M2.4 6 5.2 2.4h5.6L13.6 6 8 14.2z" fill="url(#gem-g)" stroke="#2b2f86" strokeWidth="0.9" strokeLinejoin="round" />
      <path d="M2.6 6h10.8M5.2 2.4 6.6 6 8 14M10.8 2.4 9.4 6 8 14M6.6 6 8 2.4 9.4 6" fill="none" stroke="#2b2f86" strokeWidth="0.6" strokeLinejoin="round" opacity="0.55" />
      <path d="M5.6 3.2 4.3 5.4h1.6z" fill="#fff" opacity="0.75" />
    </svg>
  );
}

