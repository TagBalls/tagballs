/* A forum post's text with its formatting (shared/forumMarkdown.ts): parsed once per text and kept, drawn as React
   elements (never HTML). Plain runs go through the same masking and web-address links as other posts (postText.tsx
   postPieces); a [words](address) link goes only to http(s) addresses or this site's own pages. Spoilers open on a
   click or Enter. An image line draws the image only when the post's own list names it (ForumPost.images, from the
   forum: shared/forumImages.ts), from this site's address; staff-removed or unknown ones say so. Styles in postBody.css
   under .md-body. */
import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { parseMd, type MdBlock, type MdInline } from '../../shared/forumMarkdown';
import { forumImgUrl } from '../../shared/forumImages';
import { maskText } from '../../shared/profanity';
import { useSettings } from '../lib/settings';
import { Link } from './bits';
import { postPieces } from './postText';
import './postBody.css';

const kept = new Map<string, MdBlock[]>();
function parsedOf(text: string): MdBlock[] {
  let b = kept.get(text);
  if (!b) {
    b = parseMd(text);
    if (kept.size > 300) kept.delete(kept.keys().next().value!);
    kept.set(text, b);
  }
  return b;
}

type Opts = { slurs: boolean; swears: boolean };

function Spoiler({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <span className={`md-spoiler${open ? ' open' : ''}`} role="button" tabIndex={0} aria-label={open ? undefined : 'Spoiler, click to show'} onClick={() => setOpen(true)} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && setOpen(true)}>
      {children}
    </span>
  );
}

function inline(l: MdInline[], o: Opts, key = ''): ReactNode[] {
  return l.map((x, i) => {
    const k = `${key}${i}`;
    if (x.t === 'text') return <Fragment key={k}>{postPieces(x.v, o).map((p, j) => (p.href ? <a key={j} href={p.href} target="_blank" rel="nofollow ugc noopener noreferrer">{p.t}</a> : <Fragment key={j}>{p.t}</Fragment>))}</Fragment>;
    if (x.t === 'code') return <code key={k}>{maskText(x.v, { ...o, links: false })}</code>;
    if (x.t === 'b') return <strong key={k}>{inline(x.c, o, k)}</strong>;
    if (x.t === 'i') return <em key={k}>{inline(x.c, o, k)}</em>;
    if (x.t === 's') return <del key={k}>{inline(x.c, o, k)}</del>;
    if (x.t === 'spoiler') return <Spoiler key={k}>{inline(x.c, o, k)}</Spoiler>;
    if (x.t !== 'link') return null;
    return x.href.startsWith('/')
      ? <Link key={k} to={x.href}>{inline(x.c, o, k)}</Link>
      : <a key={k} href={x.href} target="_blank" rel="nofollow ugc noopener noreferrer">{inline(x.c, o, k)}</a>;
  });
}
const lines = (ls: MdInline[][], o: Opts) => ls.map((l, i) => <Fragment key={i}>{i > 0 && <br />}{inline(l, o)}</Fragment>);

export type PostImg = { id: string; w: number; h: number; removed?: true; url?: string };

function Img({ b, img, alt, acts }: { b: { id: string }; img: PostImg | undefined; alt: string; acts?: ReactNode }) {
  if (!img) return <p className="md-img-gone muted small">Image not available</p>;
  if (img.removed) return <p className="md-img-gone muted small">Image removed by staff</p>;
  const url = img.url ?? forumImgUrl(b.id);
  return (
    <figure className="md-img" data-testid="md-img">
      <a href={url} target="_blank" rel="noopener noreferrer"><img src={url} width={img.w} height={img.h} alt={alt || 'Image'} loading="lazy" decoding="async" /></a>
      {acts && <figcaption className="md-img-acts">{acts}</figcaption>}
    </figure>
  );
}

export function PostBody({ text, className, images, imageActs }: {
  text: string; className?: string;
  /* the images this post may draw (its own list from the forum; the writing box adds what was just uploaded) */
  images?: PostImg[];
  /* buttons under each image (Report, staff Remove) */
  imageActs?: (img: PostImg) => ReactNode;
}) {
  const s = useSettings();
  const o = { slurs: s.hideSlurs !== false, swears: s.hideSwearing !== false };
  const blocks = useMemo(() => parsedOf(text), [text]);
  const byId = useMemo(() => new Map((images ?? []).map((x) => [x.id, x])), [images]);
  return (
    <div className={`md-body${className ? ` ${className}` : ''}`} data-testid="md-body">
      {blocks.map((b, i) => {
        if (b.t === 'p') return <p key={i}>{lines(b.lines, o)}</p>;
        if (b.t === 'h') { const H = `h${b.level}` as 'h3'; return <H key={i}>{inline(b.c, o)}</H>; }
        if (b.t === 'quote') return <blockquote key={i}>{lines(b.lines, o)}</blockquote>;
        if (b.t === 'ul') return <ul key={i}>{b.items.map((it, j) => <li key={j}>{inline(it, o)}</li>)}</ul>;
        if (b.t === 'ol') return <ol key={i}>{b.items.map((it, j) => <li key={j}>{inline(it, o)}</li>)}</ol>;
        if (b.t === 'img') { const img = byId.get(b.id); return <Img key={i} b={b} img={img} alt={maskText(b.alt, { ...o, links: false })} acts={img && !img.removed && imageActs ? imageActs(img) : undefined} />; }
        if (b.t !== 'pre') return null;
        return <pre key={i}><code>{maskText(b.v, { ...o, links: false })}</code></pre>;
      })}
    </div>
  );
}
