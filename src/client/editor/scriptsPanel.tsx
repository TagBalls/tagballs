/* The editor's Scripts tab (shared/mapScript.ts, MAP_SCRIPTS_ON): the map's script in a plain code box with line
   numbers, its errors by line as you type (checked against the map: a gate that isn't there is an error), examples to
   drop in and the reference (shared/mapScriptDocs.ts). Typing is one undo step per pause; the map keeps the text in
   MapDef.script, so drafts, versions, live edit and Play here all carry it. */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react';
import { parseMap, type MapDef } from '../../shared/map';
import { compileScript, thingLookup, type ScriptError } from '../../shared/mapScript';
import { EVENTS, EXAMPLES, FUNCTIONS, INTRO, LANGUAGE, LIMITS, SCRIPT_WIKI, SCRIPT_WIKI_FOR, type Group } from '../../shared/mapScriptDocs';
import { SCRIPT_MAPS, SCRIPT_MAP_TIPS } from '../../shared/maps/scripted';
import { scriptMapCopy } from './modeTemplates';
import type { HoverStore } from './hoverPos';
import './scripts.css';

const LINE_PX = 18;

/* the pointer's tile, for writing gate(x, y) */
function Pointer({ store }: { store: HoverStore }) {
  const p = useSyncExternalStore(store.sub, store.get);
  return <span className="tbs-ptr muted small" data-testid="script-pointer">{p ? `Pointer ${p[0]}, ${p[1]}` : 'Point at a tile for its x, y'}</span>;
}

const Guide = ({ to, children = 'Full guide' }: { to: string; children?: string }) => <a href={to} target="_blank" rel="noopener" className="tbs-guide small" data-testid="script-guide">{children}</a>;

function RefGroup({ g }: { g: Group }) {
  return (
    <div className="tbs-ref-g">
      <h4>{g.title}{SCRIPT_WIKI_FOR[g.id] && <> <Guide to={SCRIPT_WIKI_FOR[g.id]}>More</Guide></>}</h4>
      {g.note && <p className="muted small">{g.note}</p>}
      <dl>
        {g.rows.map(([k, v]) => (
          <div key={k}><dt><code>{k}</code></dt><dd>{v}</dd></div>
        ))}
      </dl>
    </div>
  );
}

/* whole maps built around a script (shared/maps/scripted.ts), each opened as a new draft to read and change */
function ExampleMaps({ open, openMap }: { open: boolean; openMap: (def: MapDef, note: string) => void }) {
  const box = useRef<HTMLDetailsElement>(null);
  const pick = (id: string, name: string) => {
    openMap(scriptMapCopy(id)!, `Opened the ${name} example. Make it yours.`);
    /* (the new draft's script, from the top) */
    if (box.current) box.current.open = false;
    box.current?.closest('.tbs')?.scrollIntoView({ block: 'start' });
  };
  return (
    <details className="tbs-ref" open={open} ref={box} data-testid="script-maps">
      <summary data-tip="Example maps: whole maps built around a script, to open and learn from">Example maps</summary>
      <p className="muted small">Whole maps built around a script. Open one as a new draft to play it and read how it works.</p>
      {SCRIPT_MAPS.map((m) => (
        <div key={m.id} className="tbs-ex" data-map={m.id}>
          <div className="tbs-ex-head">
            <b>{m.name}</b>
            <button className="btn sm ghost" data-tip="Open this example map: opens it as a new draft to play and read; this map stays as it is" onClick={() => pick(m.id, m.name)}>Open this example map</button>
          </div>
          <p className="muted small tbs-ex-note">{SCRIPT_MAP_TIPS[m.id] ?? m.description}</p>
        </div>
      ))}
    </details>
  );
}

export function ScriptsPanel({ def, editable, commit, hover, openMap }: { def: MapDef; editable: boolean; commit: (next: MapDef, group?: string) => void; hover?: HoverStore; openMap?: (def: MapDef, note: string) => void }) {
  const [text, setText] = useState(def.script ?? '');
  /* the example maps start open on a map with no script yet */
  const [mapsOpen] = useState(() => !(def.script ?? '').trim());
  const ta = useRef<HTMLTextAreaElement>(null);
  const gutter = useRef<HTMLDivElement>(null);
  /* what we last committed, so an outside change (undo, a co-editor) shows but our own echo doesn't reset the box */
  const mine = useRef(def.script ?? '');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const defRef = useRef(def);
  defRef.current = def;
  useEffect(() => {
    const s = def.script ?? '';
    if (s !== mine.current) {
      mine.current = s;
      setText(s);
    }
  }, [def.script]);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const save = (s: string) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      const v = s.trim() ? s : undefined;
      mine.current = v ?? '';
      const next: MapDef = { ...defRef.current, script: v };
      if (!v) delete next.script;
      commit(next, 'script');
    }, 400);
  };
  const change = (s: string) => {
    setText(s);
    save(s);
  };

  /* the map's pieces, for errors about gates and buttons that aren't there (parsed again only when the map changes) */
  const lookup = useMemo(() => {
    try {
      return thingLookup(parseMap(def).features);
    } catch {
      return undefined;
    }
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [def.tiles, def.layers, def.objects]);
  const [errors, setErrors] = useState<ScriptError[]>([]);
  useEffect(() => {
    const id = setTimeout(() => setErrors(text.trim() ? compileScript(text, lookup).errors : []), 200);
    return () => clearTimeout(id);
  }, [text, lookup]);
  const bad = new Set(errors.map((e) => e.line));
  const lines = Math.max(1, text.split('\n').length);

  const jump = (line: number) => {
    const el = ta.current;
    if (!el) return;
    let at = 0;
    for (let i = 1; i < line && at >= 0; i++) at = text.indexOf('\n', at) + 1 || -1;
    if (at < 0) at = text.length;
    const end = text.indexOf('\n', at);
    el.focus();
    el.setSelectionRange(at, end < 0 ? text.length : end);
    el.scrollTop = Math.max(0, (line - 3) * LINE_PX);
  };
  const keys = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    /* (Escape lets Tab move focus on again) */
    if (e.key !== 'Tab' || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    const el = e.currentTarget;
    const a = el.selectionStart, b = el.selectionEnd;
    const s = text.slice(0, a) + '  ' + text.slice(b);
    change(s);
    requestAnimationFrame(() => el.setSelectionRange(a + 2, a + 2));
  };
  const addExample = (id: string) => {
    const ex = EXAMPLES.find((x) => x.id === id);
    if (!ex) return;
    change(text.trim() ? `${text.replace(/\s+$/, '')}\n\n${ex.src}\n` : `${ex.src}\n`);
  };

  return (
    <section className="tbe-sec tbs" data-testid="scripts-panel">
      <div className="tbs-head">
        <h3>Map script</h3>
        <span className={`tbs-status${errors.length ? ' bad' : ''}`} data-testid="script-status">
          {!text.trim() ? 'None' : errors.length ? `${errors.length} ${errors.length === 1 ? 'error' : 'errors'}` : 'No errors'}
        </span>
      </div>
      <div className="tbs-box" style={{ '--lh': `${LINE_PX}px` } as React.CSSProperties}>
        <div className="tbs-gutter" ref={gutter} aria-hidden>
          {Array.from({ length: lines }, (_, i) => <div key={i} className={bad.has(i + 1) ? 'bad' : undefined}>{i + 1}</div>)}
        </div>
        <textarea
          ref={ta}
          value={text}
          readOnly={!editable}
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          wrap="off"
          placeholder={'# React to the game\non start {\n  say("Good luck")\n}'}
          aria-label="Map script"
          data-tip="Map script: runs on the server in every game on this map and works its pieces. Errors show by line as you type."
          data-testid="script-text"
          onChange={(e) => change(e.target.value)}
          onKeyDown={keys}
          onScroll={(e) => {
            if (gutter.current) gutter.current.scrollTop = e.currentTarget.scrollTop;
          }}
        />
      </div>
      {errors.length > 0 && (
        <ul className="tbs-errors" data-testid="script-errors">
          {errors.map((e) => (
            <li key={`${e.line}:${e.msg}`}>
              <button className="link" data-tip="Go to this line in the script" onClick={() => jump(e.line)}>Line {e.line}</button> {e.msg}
            </li>
          ))}
        </ul>
      )}
      <div className="tbs-row">
        <select value="" disabled={!editable} onChange={(e) => addExample(e.target.value)} aria-label="Add an example" data-tip="Add an example: puts a ready-made script at the end of yours, to change as you like" data-testid="script-example">
          <option value="">Add an example</option>
          {EXAMPLES.map((x) => <option key={x.id} value={x.id}>{x.title}: {x.note}</option>)}
        </select>
        {hover && <Pointer store={hover} />}
      </div>
      <p className="muted small">Runs on the server in every game on this map. Play here to test it: errors and log() lines show in the game chat. <Guide to={SCRIPT_WIKI} /></p>
      {openMap && <ExampleMaps open={mapsOpen} openMap={openMap} />}
      <details className="tbs-ref" data-testid="script-ref">
        <summary data-tip="Reference: every event, function and limit a script can use, with examples">Reference</summary>
        <p className="small">{INTRO} <Guide to={SCRIPT_WIKI_FOR.top} /></p>
        {LANGUAGE.map((g) => <RefGroup key={g.id} g={g} />)}
        <RefGroup g={EVENTS} />
        {FUNCTIONS.map((g) => <RefGroup key={g.id} g={g} />)}
        <RefGroup g={LIMITS} />
        <h4>Examples <Guide to={SCRIPT_WIKI_FOR.examples}>More</Guide></h4>
        {EXAMPLES.map((x) => (
          <div key={x.id} className="tbs-ex">
            <div className="tbs-ex-head"><b>{x.title}</b><span className="muted small">{x.note}</span>{editable && <button className="btn sm ghost" data-tip="Add: puts this example at the end of your script" onClick={() => addExample(x.id)}>Add</button>}</div>
            <pre>{x.src}</pre>
          </div>
        ))}
      </details>
    </section>
  );
}
