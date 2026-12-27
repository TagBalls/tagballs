import { rmSync } from 'node:fs';
/* (every test loads this first: stylesheet imports load as empty modules, so the mini-games' browser code loads in Node: cssStub.mjs) */
import './cssStub.mjs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const made = new Set();
process.on('exit', () => {
  for (const p of made) for (const s of ['', '-wal', '-shm', '-journal']) try { rmSync(p + s, { recursive: true, force: true }); } catch {}
});

export function tmpFile(name) {
  const dot = name.lastIndexOf('.');
  const base = dot > 0 ? name.slice(0, dot) : name, ext = dot > 0 ? name.slice(dot) : '';
  const p = join(tmpdir(), `${base}-${process.pid}${ext}`);
  made.add(p);
  return p;
}

/* can `port` be bound on 127.0.0.1 right now */
const bindable = (port) => new Promise((res) => {
  const s = createServer();
  s.once('error', () => res(false));
  s.listen(port, '127.0.0.1', () => s.close(() => res(true)));
});

export function freePort() {
  return new Promise((res, rej) => {
    const s = createServer();
    s.once('error', rej);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => res(port));
    });
  });
}

export async function freePorts(n, step = 1) {
  for (let tries = 0; tries < 200; tries++) {
    const span = Math.max(n, step);
    const start = Math.floor((20000 + Math.random() * 30000) / span) * span;
    let ok = true;
    for (let i = 0; i < n && ok; i++) ok = await bindable(start + i);
    if (ok) return Array.from({ length: n }, (_, i) => start + i);
  }
  throw new Error(`no ${n} free ports in a row`);
}
