/* A community's [TAG] in a member's name line (ui/communityTag.tsx CommunityTag, which loads this file only while
   COMMUNITIES_ON is on) */
import { useCommunityTag } from '../lib/communities';
import { Link } from './bits';

type T = NonNullable<ReturnType<typeof useCommunityTag>>;
const tagHref = (tag: T) => (/^\d+$/.test(tag.name) ? `/communities/${tag.id}` : `/community/${encodeURIComponent(tag.name.replace(/ /g, '_'))}`);
const TAG_STYLE = { font: '700 0.78em var(--body)', letterSpacing: '.04em', marginLeft: '.4em', textDecoration: 'none', whiteSpace: 'nowrap', verticalAlign: 'baseline' } as const;
export function TagOf({ name, plain }: { name: string | null | undefined; plain?: boolean }) {
  const tag = useCommunityTag(name);
  if (!tag) return null;
  if (plain) return <span className="cm-tag" style={{ ...TAG_STYLE, color: `color-mix(in srgb, ${tag.color} 78%, var(--ink))` }} data-testid="cm-tag">[{tag.tag}]</span>;
  return (
    <Link
      to={tagHref(tag)}
      title={tag.name}
      className="cm-tag"
      style={{ ...TAG_STYLE, color: `color-mix(in srgb, ${tag.color} 78%, var(--ink))` }}
      data-testid="cm-tag"
      onClick={(e) => e.stopPropagation()}
    >
      [{tag.tag}]
    </Link>
  );
}
