export class NextRate {
  private log = new Map<string, number[]>();
  constructor(readonly n: number, readonly ms: number) {}
  /* (the key's stamps younger than ms, the older ones dropped) */
  private fresh(key: string, now: number): number[] {
    const t = this.log.get(key);
    if (!t) return [];
    while (t.length && now - t[0]! >= this.ms) t.shift();
    if (!t.length) this.log.delete(key);
    return t;
  }
  /* ms until the key may make another; 0: now */
  wait(key: string, now: number): number {
    const t = this.fresh(key, now);
    return t.length < this.n ? 0 : t[t.length - this.n]! + this.ms - now;
  }
  /* one creation for the key now, if fewer than n in the last ms: true and counted; else false, nothing counted */
  allow(key: string, now: number): boolean {
    const t = this.fresh(key, now);
    if (t.length >= this.n) return false;
    t.push(now);
    this.log.set(key, t);
    return true;
  }
  /* drop every key whose newest stamp is ms old */
  prune(now: number) {
    for (const [k, t] of this.log) if (!t.length || now - t[t.length - 1]! >= this.ms) this.log.delete(k);
  }
  size() {
    return this.log.size;
  }
  count(key: string, now: number) {
    return this.fresh(key, now).length;
  }
}
