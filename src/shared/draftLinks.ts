export type LinkKind = 'view' | 'edit';
export const isLinkKind = (k: unknown): k is LinkKind => k === 'view' || k === 'edit';

/* tokens: 26 letters and digits (about 134 bits). Code sessions' keys (cowork.ts) are 8 to 16, so they never mix */
export const LINK_TOKEN_LEN = 26;
export const isLinkToken = (k: unknown): k is string => typeof k === 'string' && /^[a-z0-9]{26}$/.test(k);

export interface DraftLink { kind: LinkKind; on: boolean; token: string | null; signedIn: boolean }
export type DraftLinks = Record<LinkKind, DraftLink>;
export const LINK_SIGNED_IN_DEFAULT: Record<LinkKind, boolean> = { view: false, edit: true };

export interface LinkOpen { doc: string; name: string; owner: string; role: 'owner' | 'editor' | 'viewer'; member: boolean; via: LinkKind | null; map?: unknown }

export const LINK_OFF_MSG = 'The owner turned off this link.';
export const LINK_RESET_MSG = 'The owner made a new link. Ask them for it.';
export const LINK_SIGN_IN_MSG = 'This link needs you to sign in.';
export const LINK_BAD_MSG = 'This link doesn’t work. Ask the owner for a new one.';

/* the link's address: edit links open the editor, view links a tester's address that opens it read only */
export const linkUrl = (origin: string, kind: LinkKind, doc: string, token: string) =>
  kind === 'edit' ? `${origin}/editor?draft=${doc}&k=${token}` : `${origin}/draft/${doc}?k=${token}`;
