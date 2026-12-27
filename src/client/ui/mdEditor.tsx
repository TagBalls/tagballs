/* The forum's writing box (pages/Forum.tsx): Write and Preview tabs, a few buttons that add the marks around what's
   selected (bold, italic, link, quote, code, list), and pasting from a web page or a document turning its bold,
   italics, links, lists, quotes, headings and code into those marks (htmlToMd: read from the pasted HTML, never put
   into the page). What's stored is the text with its marks (shared/forumMarkdown.ts). With images on (`images`;
   shared/forumImagesLive.ts): an Image button, and pasted or dropped image files, each re-encoded and uploaded
   (forumImageUpload.ts) and put in as a line of its own; up to FORUM_IMG_PER_POST. Styles in postBody.css. */
import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent } from 'react';
import { FORUM_IMG_PER_POST, forumImgLine } from '../../shared/forumImages';
import { mdImageIds } from '../../shared/forumMarkdown';
import { encodeForumImage, uploadForumImage } from './forumImageUpload';
import { PostBody, type PostImg } from './postBody';

/* pasted HTML as the forum's marks (only these tags; everything else is its text) */
function htmlToMd(html: string, max = 20_000): string {
  const doc = new DOMParser().parseFromString(html.slice(0, 200_000), 'text/html');
  const walk = (n: Node, inPre = false): string => {
    if (n.nodeType === 3) return inPre ? n.textContent ?? '' : (n.textContent ?? '').replace(/\s+/g, ' ');
    if (n.nodeType !== 1) return '';
    const el = n as Element;
    const tag = el.tagName.toLowerCase();
    if (tag === 'script' || tag === 'style' || tag === 'img') return '';
    const kids = () => [...el.childNodes].map((c) => walk(c, inPre || tag === 'pre')).join('');
    const wrap = (m: string) => {
      const t = kids();
      return t.trim() ? `${m}${t.trim()}${m}` : t;
    };
    switch (tag) {
      case 'b': case 'strong': return wrap('**');
      case 'i': case 'em': return wrap('*');
      case 's': case 'del': case 'strike': return wrap('~~');
      case 'code': return inPre ? kids() : `\`${kids()}\``;
      case 'pre': return `\n\`\`\`\n${kids().replace(/\n+$/, '')}\n\`\`\`\n`;
      case 'a': {
        const href = el.getAttribute('href') ?? '';
        const t = kids().trim();
        return /^https?:\/\//i.test(href) ? (t && t !== href ? `[${t}](${href})` : href) : t;
      }
      case 'br': return '\n';
      case 'p': case 'div': return `\n${kids().trim()}\n`;
      case 'h1': case 'h2': case 'h3': case 'h4': case 'h5': case 'h6': return `\n${'#'.repeat(Math.max(1, Number(tag[1]) - 2))} ${kids().trim()}\n`;
      case 'blockquote': return `\n${kids().trim().split('\n').map((l) => `> ${l}`).join('\n')}\n`;
      case 'li': return `${kids().trim()}\n`;
      case 'ul': return `\n${[...el.children].filter((c) => c.tagName === 'LI').map((c) => `- ${walk(c).trim()}`).join('\n')}\n`;
      case 'ol': return `\n${[...el.children].filter((c) => c.tagName === 'LI').map((c, i) => `${i + 1}. ${walk(c).trim()}`).join('\n')}\n`;
      default: return kids();
    }
  };
  return walk(doc.body).replace(/\n{3,}/g, '\n\n').trim().slice(0, max);
}

export function MdEditor({ value, onChange, rows = 4, placeholder, label, autoFocus, maxLength, onKeyDown, mentions, images, known }: {
  value: string; onChange: (v: string) => void; rows?: number; placeholder?: string; label: string; autoFocus?: boolean; maxLength?: number;
  onKeyDown?: (e: KeyboardEvent<HTMLTextAreaElement>) => void;
  /* names to offer after "@" (the thread's posters) */
  mentions?: string[];
  /* images may be added (shared/forumImagesLive.ts); known: the post's images already (an edit) */
  images?: boolean;
  known?: PostImg[];
}) {
  const [tab, setTab] = useState<'write' | 'preview'>('write');
  const box = useRef<HTMLTextAreaElement>(null);
  /* the text now, for an upload that ends after more typing */
  const latest = useRef(value);
  latest.current = value;
  const [added, setAdded] = useState<PostImg[]>([]);
  const [busy, setBusy] = useState(0);
  const [imgErr, setImgErr] = useState('');
  const [drop, setDrop] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => () => added.forEach((a) => a.url && URL.revokeObjectURL(a.url)), []);
  const addFiles = async (list: File[]) => {
    const pics = list.filter((f) => f.type.startsWith('image/'));
    if (!images || !pics.length) return;
    const room = FORUM_IMG_PER_POST - mdImageIds(latest.current).length - busy;
    if (room <= 0) return setImgErr(`Up to ${FORUM_IMG_PER_POST} images a post.`);
    setImgErr(pics.length > room ? `Up to ${FORUM_IMG_PER_POST} images a post.` : '');
    for (const f of pics.slice(0, room)) {
      setBusy((n) => n + 1);
      try {
        const b = await encodeForumImage(f);
        const r = await uploadForumImage(b);
        setAdded((l) => [...l, { ...r, url: URL.createObjectURL(b) }]);
        const v = latest.current, el = box.current;
        const at = el && document.activeElement === el ? el.selectionStart : v.length;
        const before = v.slice(0, at), after = v.slice(at);
        const next = `${before}${before && !before.endsWith('\n') ? '\n' : ''}${forumImgLine(r.id)}\n${after}`;
        onChange(maxLength ? next.slice(0, maxLength) : next);
      } catch (e) {
        setImgErr((e as Error).message);
      } finally {
        setBusy((n) => n - 1);
      }
    }
  };
  /* "@" and a few letters just before the caret: the matching names, to pick one */
  const [at, setAt] = useState<{ from: number; q: string } | null>(null);
  const seeAt = (el: HTMLTextAreaElement) => {
    const m = /(?:^|[\s(])@([A-Za-z0-9_.-]{0,16})$/.exec(el.value.slice(0, el.selectionStart));
    setAt(m && mentions?.length ? { from: el.selectionStart - m[1].length, q: m[1].toLowerCase() } : null);
  };
  const picks = at ? (mentions ?? []).filter((n) => n.toLowerCase().startsWith(at.q)).slice(0, 5) : [];
  const pick = (name: string) => {
    if (!at || !box.current) return;
    const el = box.current, end = el.selectionStart;
    const next = `${value.slice(0, at.from)}${name} ${value.slice(end)}`;
    onChange(maxLength ? next.slice(0, maxLength) : next);
    setAt(null);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(at.from + name.length + 1, at.from + name.length + 1);
    });
  };
  /* put marks around the selection (or the word "text" when nothing is selected) and keep it selected */
  const mark = (fn: (sel: string) => [string, number, number]) => {
    const el = box.current;
    if (!el) return;
    const a = el.selectionStart, b = el.selectionEnd;
    const [ins, s0, s1] = fn(value.slice(a, b));
    const next = value.slice(0, a) + ins + value.slice(b);
    onChange(maxLength ? next.slice(0, maxLength) : next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(a + s0, a + s1);
    });
  };
  const around = (m: string, empty = 'text') => mark((sel) => {
    const t = sel || empty;
    return [`${m}${t}${m}`, m.length, m.length + t.length];
  });
  const lines = (prefix: (i: number) => string) => mark((sel) => {
    const t = (sel || 'text').split('\n').map((l, i) => `${prefix(i)}${l}`).join('\n');
    return [t, 0, t.length];
  });
  const tools: [string, string, () => void][] = [
    ['B', 'Bold', () => around('**')],
    ['I', 'Italic', () => around('*')],
    ['Link', 'Link', () => mark((sel) => [`[${sel || 'words'}](https://)`, (sel || 'words').length + 3, (sel || 'words').length + 11])],
    ['Quote', 'Quote', () => lines(() => '> ')],
    ['Code', 'Code', () => (value.slice(box.current?.selectionStart ?? 0, box.current?.selectionEnd ?? 0).includes('\n') ? mark((sel) => [`\`\`\`\n${sel}\n\`\`\``, 4, 4 + sel.length]) : around('`', 'code'))],
    ['List', 'List', () => lines(() => '- ')],
    ...(images ? [['Image', 'Add an image', () => file.current?.click()] as [string, string, () => void]] : []),
  ];
  const dropping = images ? {
    onDragOver: (e: DragEvent) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDrop(true); } },
    onDragLeave: () => setDrop(false),
    onDrop: (e: DragEvent) => { if (e.dataTransfer.files.length) { e.preventDefault(); setDrop(false); void addFiles([...e.dataTransfer.files]); } },
  } : {};
  return (
    <div className={`md-editor${drop ? ' drop' : ''}`} {...dropping}>
      {images && <input ref={file} type="file" accept="image/*" multiple hidden onChange={(e) => { void addFiles([...(e.target.files ?? [])]); e.target.value = ''; }} data-testid="md-image-file" />}
      <div className="md-bar" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'write'} className={`md-tab${tab === 'write' ? ' on' : ''}`} onClick={() => setTab('write')}>Write</button>
        <button type="button" role="tab" aria-selected={tab === 'preview'} className={`md-tab${tab === 'preview' ? ' on' : ''}`} onClick={() => setTab('preview')} data-testid="md-preview-tab">Preview</button>
        {tab === 'write' && (
          <span className="md-tools">
            {tools.map(([t, name, fn]) => <button key={t} type="button" className="md-tool" title={name} aria-label={name} onMouseDown={(e) => e.preventDefault()} onClick={fn}>{t}</button>)}
          </span>
        )}
      </div>
      {tab === 'write' ? (
        <textarea
          ref={box} value={value} rows={rows} placeholder={placeholder} aria-label={label} autoFocus={autoFocus} maxLength={maxLength}
          onChange={(e) => { onChange(e.target.value); seeAt(e.target); }} onKeyDown={onKeyDown} onBlur={() => setTimeout(() => setAt(null), 150)}
          onPaste={(e) => {
            const pics = images ? [...e.clipboardData.files].filter((f) => f.type.startsWith('image/')) : [];
            if (pics.length) {
              e.preventDefault();
              void addFiles(pics);
              return;
            }
            const html = e.clipboardData.getData('text/html');
            if (!html) return;
            const md = htmlToMd(html);
            if (!md) return;
            e.preventDefault();
            const el = e.currentTarget;
            const a = el.selectionStart, b = el.selectionEnd;
            const next = value.slice(0, a) + md + value.slice(b);
            onChange(maxLength ? next.slice(0, maxLength) : next);
          }}
        />
      ) : (
        <div className="md-preview" data-testid="md-preview">{value.trim() ? <PostBody text={value} images={[...(known ?? []), ...added]} /> : <span className="muted small">Nothing to preview.</span>}</div>
      )}
      {(busy > 0 || imgErr) && <span className="muted small md-upload" role="status" data-testid="md-upload">{busy > 0 ? 'Adding the image…' : imgErr}</span>}
      {tab === 'write' && picks.length > 0 && (
        <div className="md-mentions" role="listbox" aria-label="People in this thread" data-testid="md-mentions">
          {picks.map((n) => <button key={n} type="button" role="option" className="md-mention" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(n)}>@{n}</button>)}
        </div>
      )}
    </div>
  );
}
