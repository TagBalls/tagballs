export interface PushKeys { publicKey: string; privateJwk: JsonWebKey; subject: string }

/* the keys from the env (VAPID_PUBLIC_KEY, VAPID_PRIVATE_JWK), or null when either is missing or broken */
export function pushKeysFrom(publicKey?: string, privateJwk?: string, subject = 'mailto:support@tagballs.example'): PushKeys | null {
  if (!publicKey || !privateJwk) return null;
  try {
    const jwk = JSON.parse(privateJwk) as JsonWebKey;
    return jwk && jwk.kty === 'EC' && jwk.d ? { publicKey, privateJwk: jwk, subject } : null;
  } catch {
    return null;
  }
}
