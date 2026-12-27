
/* FNV-1a over a seed's text */
function seedHash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/* Picks lines, never the same one twice in a row for a kind of moment. A moment (`id`) keeps its line while it lasts
   (the live call is asked each frame). */
export class LinePicker {
  private last = new Map<string, number>();
  private memo = new Map<string, string>();

  pick(kind: string, pool: readonly string[], seed: string, id = ''): string {
    const key = id ? `${kind}|${id}` : '';
    if (key) {
      const had = this.memo.get(key);
      if (had !== undefined) return had;
    }
    const n = pool.length;
    if (!n) return '';
    const h = seedHash(`${kind}|${seed}`);
    let i = h % n;
    const was = this.last.get(kind);
    /* the same as last time: a step on, by a seeded amount, so it's never that one */
    if (n > 1 && i === was) i = (i + 1 + ((h >>> 8) % (n - 1))) % n;
    this.last.set(kind, i);
    const line = pool[i];
    if (key) {
      this.memo.set(key, line);
      if (this.memo.size > 64) this.memo.delete(this.memo.keys().next().value!);
    }
    return line;
  }

  clear() {
    this.last.clear();
    this.memo.clear();
  }
}

