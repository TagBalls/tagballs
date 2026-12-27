/* Verifies a "Sign in with Google" ID token with Web Crypto: Google's RS256 signature (keys fetched from Google and
 cached), audience (our client ID), issuer and expiry. Runs on Node and Cloudflare. */

interface GoogleClaims {
  sub: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  given_name?: string;
  aud: string;
  iss: string;
  exp: number;
}

let keys: { at: number; byKid: Map<string, CryptoKey> } | null = null;

async function googleKey(kid: string) {
  if (!keys || Date.now() - keys.at > 3600_000 || !keys.byKid.has(kid)) {
    const res = await fetch('https://www.googleapis.com/oauth2/v3/certs');
    if (!res.ok) throw new Error('Could not reach Google.');
    const { keys: jwks } = (await res.json()) as { keys: (JsonWebKey & { kid: string })[] };
    const byKid = new Map<string, CryptoKey>();
    for (const k of jwks) {
      byKid.set(k.kid, await crypto.subtle.importKey('jwk', k, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']));
    }
    keys = { at: Date.now(), byKid };
  }
  const key = keys.byKid.get(kid);
  if (!key) throw new Error('Unknown Google key.');
  return key;
}

const b64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(s.length / 4) * 4, '=')), (c) => c.charCodeAt(0));

export async function verifyGoogleToken(token: string, clientId: string): Promise<GoogleClaims> {
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('That Google sign-in is not valid.');
  let header: { alg: string; kid: string };
  try {
    header = JSON.parse(new TextDecoder().decode(b64url(parts[0])));
  } catch {
    throw new Error('That Google sign-in is not valid.');
  }
  if (header.alg !== 'RS256') throw new Error('That Google sign-in is not valid.');
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', await googleKey(header.kid), b64url(parts[2]) as BufferSource, new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  if (!ok) throw new Error('That Google sign-in is not valid.');
  const claims = JSON.parse(new TextDecoder().decode(b64url(parts[1]))) as GoogleClaims;
  if (claims.aud !== clientId) throw new Error('That Google sign-in was for another app.');
  if (claims.iss !== 'https://accounts.google.com' && claims.iss !== 'accounts.google.com') throw new Error('That Google sign-in is not valid.');
  if (claims.exp * 1000 < Date.now()) throw new Error('That Google sign-in expired. Try again.');
  return claims;
}
