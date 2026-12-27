
export function withVoiceOpus(sdp: string, maxBitrate: number): string {
  const nl = sdp.includes('\r\n') ? '\r\n' : '\n';
  const lines = sdp.split(nl);
  const opus = new Set<string>();
  for (const l of lines) {
    const m = /^a=rtpmap:(\d+) opus\/48000/i.exec(l);
    if (m) opus.add(m[1]);
  }
  if (!opus.size) return sdp;
  const want: [string, string][] = [['usedtx', '1'], ['useinbandfec', '1'], ['maxaveragebitrate', String(Math.round(maxBitrate))]];
  const set = (params: string) => {
    const kv = params.split(';').map((p) => p.trim()).filter(Boolean);
    for (const [k, v] of want) {
      const i = kv.findIndex((p) => p.split('=')[0].toLowerCase() === k);
      if (i >= 0) kv[i] = `${k}=${v}`;
      else kv.push(`${k}=${v}`);
    }
    return kv.join(';');
  };
  const done = new Set<string>();
  const out: string[] = [];
  for (const l of lines) {
    const f = /^a=fmtp:(\d+) (.*)$/.exec(l);
    if (f && opus.has(f[1])) {
      out.push(`a=fmtp:${f[1]} ${set(f[2])}`);
      done.add(f[1]);
      continue;
    }
    out.push(l);
  }
  for (const pt of opus) {
    if (done.has(pt)) continue;
    const i = out.findIndex((l) => new RegExp(`^a=rtpmap:${pt} `).test(l));
    if (i >= 0) out.splice(i + 1, 0, `a=fmtp:${pt} ${set('')}`);
  }
  return out.join(nl);
}
