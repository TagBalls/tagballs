const mod = () => import('./replayOpen');
const off = (e: Event) => e.defaultPrevented || !!(e.target as Element | null)?.closest?.('.play:not(.rv),.tbe-canvas-wrap');
/* dropped or pasted: the first .tbreplay (and a drop's file handle, for Recent files: it can only be asked for now;
   replayOpen.ts checks it is that file's) */
const take = (e: Event, d?: DataTransfer | null) => {
  const l = [...(d?.files ?? [])], i = l.findIndex((f) => /\.tbreplay$/i.test(f.name));
  if (i < 0 || off(e)) return;
  e.preventDefault();
  let h: Promise<FileSystemHandle | null> | undefined;
  try {
    h = (d!.items[i] as DataTransferItem & { getAsFileSystemHandle?(): Promise<FileSystemHandle | null> }).getAsFileSystemHandle?.().catch(() => null);
  } catch { /* none: the list without reopening from disk */ }
  void mod().then((m) => m.dropped(l[i], h));
};
if (typeof window !== 'undefined') {
  addEventListener('dragover', (e) => {
    if (off(e) || ![...(e.dataTransfer?.items ?? [])].some((i) => i.kind === 'file' && /^(application\/octet-stream)?$/.test(i.type))) return;
    e.preventDefault();
    void mod().then((m) => m.hint());
  });
  addEventListener('drop', (e) => take(e, e.dataTransfer));
  addEventListener('paste', (e) => take(e, e.clipboardData));
}
