
/* how many lazy built-in lists were filled in this realm (the start guard reads it; a number on globalThis so a bundle's
   copy of this module and the test's agree) */
function counted() {
  const g = globalThis as { __tbMapGen?: number };
  g.__tbMapGen = (g.__tbMapGen ?? 0) + 1;
}

export function countBuild() {
  const g = globalThis as { __tbMapBuild?: number };
  g.__tbMapBuild = (g.__tbMapBuild ?? 0) + 1;
}

export function once<T>(make: () => T): () => T {
  let done = false, value: T;
  return () => {
    if (!done) {
      value = make();
      done = true;
    }
    return value;
  };
}

/* a Proxy over `target` that runs fill() before anything reads or changes it; fill puts the contents into target itself */
function over<T extends object>(target: T, fill: () => void): T {
  let state = 0; /* 0 empty, 1 filling, 2 full */
  const ready = () => {
    if (state === 2) return;
    if (state === 1) throw new Error('shared/maps: a lazy built-in list was read while it was being made');
    state = 1;
    try {
      fill();
      counted();
      state = 2;
    } catch (e) {
      state = 0;
      throw e;
    }
  };
  return new Proxy(target, {
    get: (t, k) => (ready(), Reflect.get(t, k)),
    set: (t, k, v) => (ready(), Reflect.set(t, k, v)),
    has: (t, k) => (ready(), Reflect.has(t, k)),
    ownKeys: (t) => (ready(), Reflect.ownKeys(t)),
    getOwnPropertyDescriptor: (t, k) => (ready(), Reflect.getOwnPropertyDescriptor(t, k)),
    defineProperty: (t, k, d) => (ready(), Reflect.defineProperty(t, k, d)),
    deleteProperty: (t, k) => (ready(), Reflect.deleteProperty(t, k)),
  });
}

export function lazyList<T>(make: () => readonly T[]): T[] {
  const target: T[] = [];
  return over(target, () => {
    const items = make();
    for (let i = 0; i < items.length; i++) target.push(items[i]);
  });
}

export function lazyRecord<T>(make: () => Record<string, T>): Record<string, T> {
  /* (no prototype: these are looked up by names people send, and `constructor` or `toString` is no map) */
  const target: Record<string, T> = Object.create(null);
  return over(target, () => {
    Object.assign(target, make());
  });
}

/* a Set whose contents come from make() the first time anything asks (a Proxy can't stand in for a Set: its methods
   need the real one, so this is a Set that fills itself) */
class LazySet<T> extends Set<T> {
  #make: (() => Iterable<T>) | null;
  constructor(make: () => Iterable<T>) {
    super();
    this.#make = make;
  }
  #ready() {
    const make = this.#make;
    if (!make) return;
    this.#make = null;
    for (const v of make()) super.add(v);
    counted();
  }
  override has(v: T) { this.#ready(); return super.has(v); }
  override add(v: T) { this.#ready(); return super.add(v); }
  override delete(v: T) { this.#ready(); return super.delete(v); }
  override clear() { this.#ready(); super.clear(); }
  override get size() { this.#ready(); return super.size; }
  override forEach(cb: (value: T, key: T, set: Set<T>) => void, thisArg?: unknown) { this.#ready(); super.forEach(cb, thisArg); }
  override values() { this.#ready(); return super.values(); }
  override keys() { this.#ready(); return super.keys(); }
  override entries() { this.#ready(); return super.entries(); }
  override [Symbol.iterator]() { this.#ready(); return super.values(); }
}
/* (the set methods that read this set's own contents directly: union, intersection, isSubsetOf and the rest) */
for (const name of ['union', 'intersection', 'difference', 'symmetricDifference', 'isSubsetOf', 'isSupersetOf', 'isDisjointFrom'] as const) {
  const base = (Set.prototype as unknown as Record<string, ((...a: unknown[]) => unknown) | undefined>)[name];
  if (base) Object.defineProperty(LazySet.prototype, name, { value(this: LazySet<unknown>, ...a: unknown[]) { void this.size; return base.apply(this, a); }, writable: true, configurable: true });
}
export function lazySet<T>(make: () => Iterable<T>): Set<T> {
  return new LazySet(make);
}
