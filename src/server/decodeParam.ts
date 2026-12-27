export function decodeParam(part: string): string | null {
  try {
    return decodeURIComponent(part);
  } catch {
    return null;
  }
}
/* the 400 for a part that is not a valid escape */
export const badParam = (what = 'name') =>
  new Response(JSON.stringify({ error: `That ${what} is not valid.` }), { status: 400, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
