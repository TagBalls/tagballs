export function networkOf(ip: string | null | undefined): string {
  const s = String(ip ?? '').trim().toLowerCase();
  if (!s) return '';
  const v4 = /^(?:::ffff:)?(\d{1,3}(?:\.\d{1,3}){3})$/.exec(s);
  if (v4) return v4[1];
  if (!s.includes(':')) return s;
  /* (a zone, fe80::1%eth0, isn't part of the address) */
  const a = s.split('%')[0];
  /* expand :: so the first four groups are real groups */
  const [head, tail] = a.split('::');
  const h = head ? head.split(':') : [];
  const t = tail !== undefined ? (tail ? tail.split(':') : []) : [];
  const groups = tail !== undefined ? [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t] : h;
  return groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':');
}
export function wakeNetOf(ip: string | null | undefined): string {
  const n = networkOf(ip);
  const g = n.split(':');
  if (g.length !== 4) return n;
  return `${g[0]}:${g[1]}:${g[2]}:${(parseInt(g[3], 16) >> 8).toString(16)}/56`;
}
/* an IPv6 network as people read it: "2001:db8:1:2::/64"; anything else as it is */
export const networkLabel = (net: string) => (net.includes(':') && !net.includes('::') && net.split(':').length === 4 ? `${net}::/64` : net);
