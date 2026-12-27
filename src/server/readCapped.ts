export async function readCapped(req: Request, max: number, over: () => Error): Promise<string> {
  if (Number(req.headers.get('content-length') ?? NaN) > max) throw over();
  if (!req.body) return '';
  const reader = req.body.getReader();
  const parts: Uint8Array[] = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    got += value.byteLength;
    if (got > max) {
      await reader.cancel().catch(() => {});
      throw over();
    }
    parts.push(value);
  }
  const all = new Uint8Array(got);
  let o = 0;
  for (const p of parts) (all.set(p, o), (o += p.byteLength));
  return new TextDecoder().decode(all);
}
