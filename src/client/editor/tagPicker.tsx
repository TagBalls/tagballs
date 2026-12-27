/* The editor's map tags (shared/mapTags.ts): pick up to 8 from the list, add up to 3 of your own, and see the auto tags
   search gives the map from what's on it. */
import { useMemo, useState } from 'react';
import type { MapDef } from '../../shared/map';
import { TAGS, TAG_CUSTOM, TAG_PICKS, autoTags, cleanTags, isCuratedTag, tagLabel } from '../../shared/mapTags';
import '../ui/mapTags.css';

/* what each curated tag tells players, for its hover tip (shared/mapTags.ts TAGS) */
const TAG_TIPS: Record<string, string> = {
  fast: 'Fast: built for speed, with open lanes and boosts',
  technical: 'Technical: rewards precise moves and knowing the map',
  chaotic: 'Chaotic: lots going on at once, hazards and surprises',
  'team-play': 'Team play: won by working together, e.g. holding buttons or blocking for the flag carrier',
  '1v1': '1v1: made for one against one',
  small: 'Small: a tight map for a few players',
  big: 'Big: a large map for many players',
  gravity: 'Gravity: a side view map where balls fall and jump',
  parkour: 'Parkour: a course of jumps and tricky moves to get through',
  puzzle: 'Puzzle: work out how to get through, e.g. with buttons, gates and portals',
  race: 'Race: get from start to finish fastest',
  'mini-game': 'Mini-game: a small game of its own, not the usual flag game',
  'troll-free': 'Troll-free: nothing one player can use to spoil the game for everyone',
  beginner: 'Beginner: easy to learn, good for new players',
  competitive: 'Competitive: fair and balanced for serious games',
  fun: 'Fun: made for laughs more than for winning',
  art: 'Art: made to be looked at as much as played',
  symmetric: 'Symmetric: both sides match, so neither team has an edge',
  asymmetric: 'Asymmetric: the two sides differ on purpose',
  maze: 'Maze: twisty paths to find your way through',
  open: 'Open: wide spaces with few walls',
  defense: 'Defense: favors holding and guarding',
  offense: 'Offense: favors attacking and grabbing',
  powerups: 'Powerups: powerups matter a lot here',
  chill: 'Chill: relaxed and low stakes',
  remake: 'Remake: a new take on an older map',
};

/* `autoFrom`: the map the auto tags are worked out from (the editor passes a settled copy on big maps) */
export function TagPicker({ def, autoFrom, editable, commit }: { def: MapDef; autoFrom?: MapDef; editable: boolean; commit: (d: MapDef) => void }) {
  const autoDef = autoFrom ?? def;
  const auto = useMemo(() => autoTags(autoDef).map(tagLabel).join(', '), [autoDef]);
  const tags = cleanTags(def.tags).tags;
  const picks = tags.filter(isCuratedTag), custom = tags.filter((t) => !isCuratedTag(t));
  const [text, setText] = useState('');
  const [err, setErr] = useState('');
  const save = (next: string[]) => {
    const c = cleanTags(next);
    setErr(c.error ?? '');
    if (!c.error) commit({ ...def, tags: c.tags.length ? c.tags : undefined });
    return !c.error;
  };
  const toggle = (t: string) => save(tags.includes(t) ? tags.filter((x) => x !== t) : [...tags, t]);
  const addCustom = () => {
    const t = text.trim().toLowerCase().replace(/\s+/g, '-');
    if (!t) return;
    if (save([...tags, t])) setText('');
  };
  return (
    <div className="ed-tags" data-testid="editor-tags">
      <span className="ed-tags-k">Tags <span className="muted">{picks.length}/{TAG_PICKS}</span></span>
      <div className="mtag-row">
        {TAGS.map(([id, label]) => {
          const tip = `${TAG_TIPS[id] ?? label}. Players search and filter maps by tags; pick up to ${TAG_PICKS}.`;
          return <button key={id} type="button" className={`mtag${picks.includes(id) ? ' on' : ''}`} aria-pressed={picks.includes(id)} aria-label={label} title={tip} data-tip={tip} disabled={!editable || (!picks.includes(id) && picks.length >= TAG_PICKS)} onClick={() => toggle(id)}>{label}</button>;
        })}
      </div>
      <div className="ed-tags-custom">
        {custom.map((t) => (
          <button key={t} type="button" className="mtag own on" disabled={!editable} data-tip="Your own tag: click to remove it" onClick={() => toggle(t)}>{t} ×</button>
        ))}
        {custom.length < TAG_CUSTOM && (
          <input type="text" value={text} maxLength={20} placeholder="Your own tag" disabled={!editable} aria-label="Your own tag" data-tip={`Your own tag: up to ${TAG_CUSTOM}, 2 to 20 letters, numbers or dashes. Enter adds it.`}
            onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') addCustom(); }} onBlur={addCustom} />
        )}
      </div>
      {err && <span className="form-err small">{err}</span>}
      {/* (what tags are for, and the maps that share them: a new tab, so the map being made stays open) */}
      <span className="ed-tags-hint muted small" data-testid="editor-tags-hint">
        Players find maps by their tags. #words in the name or description count too.
        {tags.length > 0 && <> <a href={`/maps?tag=${encodeURIComponent(tags[0])}`} target="_blank" rel="noopener" data-testid="editor-tags-see">Maps tagged {tagLabel(tags[0])}</a></>}
      </span>
      <span className="ed-tags-auto muted small" data-tip="Auto tags: worked out from the map itself (mode, size, features). Search uses them too.">Auto: {auto}</span>
    </div>
  );
}
