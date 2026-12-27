/* Keys a mode takes for itself while it needs them (Builder run's bar: 1 to 4, Q, Z and V, game/minis/builder.ts).
   A mode's own listener comes after the page's capture listeners added before it, so those that share a key check here
   first (ui/quickChat.tsx: Q). */
export const modeKeys: { claims: ((code: string) => boolean) | null } = { claims: null };
export const modeClaims = (code: string) => !!modeKeys.claims?.(code);
