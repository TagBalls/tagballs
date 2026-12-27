
/* constant time, over SHA-256 digests (so lengths don't show either) */
export async function keyOk(given: string | null, real: string | undefined): Promise<boolean> {
  if (!given || !real || real.length < 16) return false;
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([crypto.subtle.digest('SHA-256', enc.encode(given)), crypto.subtle.digest('SHA-256', enc.encode(real))]);
  const x = new Uint8Array(a), y = new Uint8Array(b);
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0;
}

