// ⌘F: find and replace names, Archi's Find/Replace dialog as a panel over the canvas. The core
// finds (`find`) and replaces (`replace`, one undo step); this panel holds the options and the
// current hit. In a view it searches the view's objects (and connections, with Relations) and
// selects the hit on the canvas; in the model it searches the tree (relationships and the
// user's folders when asked) and shows the hit there. ↵ finds the next, ⇧↵ the previous.
import { useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { CloseIcon } from './icons';
import type { FindHit, FindQuery } from './model';
import { ItemIcon } from './ModelTree';
import { TextInput } from './TextInput';
import { useModelRev, useWorkspace } from './workspaceState';

export type FindScope = 'view' | 'model';

export interface FindPanelProps {
  /** The open view, if it is one that can be searched; the panel searches it unless the
   *  Model scope is chosen. */
  view: string | null;
  /** Shows a hit: selects it on the canvas or in the tree. */
  onShow(hit: FindHit, scope: FindScope): void;
  /** Selects every hit in the view (Archi's Find All). */
  onShowAll(hits: FindHit[]): void;
  onClose(): void;
}

export function FindReplace({ view, onShow, onShowAll, onClose }: FindPanelProps) {
  const { model, run } = useWorkspace();
  const rev = useModelRev(model);
  const typeLabel = useTypeLabel();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [text, setText] = useState('');
  const [with_, setWith] = useState('');
  const [caseSensitive, setCase] = useState(false);
  const [wholeWord, setWhole] = useState(false);
  const [relations, setRelations] = useState(false);
  const [folders, setFolders] = useState(false);
  const [chosen, setScope] = useState<FindScope>('view');
  const scope: FindScope = view ? chosen : 'model';
  const [current, setCurrent] = useState(-1);
  /** After a Replace: the match replaced, to move on from once the list is recomputed. */
  const pending = useRef<{ id: string; index: number } | null>(null);

  const query: FindQuery = useMemo(
    () => ({ text, caseSensitive, wholeWord, relations, folders, ...(scope === 'view' ? { view: view! } : {}) }),
    [text, caseSensitive, wholeWord, relations, folders, scope, view],
  );
  // Typing stays responsive on a large model; `rev`: names change with edits.
  const deferred = useDeferredValue(query);
  const hits = useMemo(() => model.find(deferred), [model, deferred, rev]);

  useEffect(() => input.current?.focus(), []);
  useEffect(() => setCurrent(-1), [query]);
  useEffect(() => {
    list.current?.querySelector(`[data-index="${current}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [current]);

  const show = (i: number) => {
    const hit = hits[i];
    if (!hit) return;
    setCurrent(i);
    onShow(hit, scope);
  };
  // The match after a replaced one, from the list the edit recomputed.
  useEffect(() => {
    const p = pending.current;
    if (!p) return;
    pending.current = null;
    // A match that no longer matches drops out and the next takes its place.
    const still = hits.findIndex((h) => h.id === p.id);
    const i = Math.min(still >= 0 ? still + 1 : p.index, hits.length - 1);
    if (i >= 0) show(i);
    else setCurrent(-1);
  }, [hits]);
  const step = (by: 1 | -1) => {
    const n = hits.length;
    if (n) show(current < 0 ? (by === 1 ? 0 : n - 1) : (current + by + n) % n);
  };
  /** Archi's Replace: the current hit (else the first), then on to the next. */
  const replaceOne = () => {
    const i = current < 0 ? 0 : current;
    const hit = hits[i];
    if (!hit) return;
    pending.current = { id: hit.id, index: i };
    run({ type: 'replace', query, with: with_, ids: [hit.id] });
  };
  const replaceAll = () => {
    if (hits.length) run({ type: 'replace', query, with: with_ });
  };

  const count = !text ? '' : hits.length ? `${current < 0 ? '–' : current + 1} of ${hits.length}` : 'No match';
  const toggle = (on: boolean, set: (v: boolean) => void, label: string, short: ReactNode) => (
    <button type="button" className={`icon-btn insp-toggle${on ? ' on' : ''}`} aria-pressed={on} aria-label={label} data-tip={label} onClick={() => set(!on)}>
      {short}
    </button>
  );

  return (
    <section
      className="find-panel"
      role="dialog"
      aria-label="Find and replace"
      onKeyDown={(e) => {
        e.stopPropagation(); // the canvas's single-key shortcuts must not fire while typing here
        if (e.key === 'Escape') { e.preventDefault(); onClose(); }
      }}
    >
      <div className="find-row">
        <TextInput
          ref={input}
          className="find-input"
          aria-label="Find"
          placeholder="Find"
          spellCheck={false}
          autoComplete="off"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); step(e.shiftKey ? -1 : 1); }
          }}
        />
        <span className="find-count" aria-live="polite">{count}</span>
        {toggle(caseSensitive, setCase, 'Match case', 'Aa')}
        {toggle(wholeWord, setWhole, 'Whole word', <u>ab</u>)}
        <button type="button" className="icon-btn" aria-label="Close" data-tip="Close (Esc)" onClick={onClose}><CloseIcon /></button>
      </div>
      <div className="find-row">
        <TextInput
          className="find-input"
          aria-label="Replace with"
          placeholder="Replace with"
          spellCheck={false}
          autoComplete="off"
          value={with_}
          onChange={(e) => setWith(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); if (e.metaKey || e.ctrlKey) replaceAll(); else replaceOne(); }
          }}
        />
        <button type="button" className="btn small" disabled={!hits.length} onClick={replaceOne}>Replace</button>
        <button type="button" className="btn small" disabled={!hits.length} onClick={replaceAll}>Replace all</button>
      </div>
      <div className="find-row find-options">
        <div className="segmented" role="radiogroup" aria-label="Scope">
          {(['view', 'model'] as const).map((s) => (
            <button
              key={s}
              type="button"
              role="radio"
              aria-checked={scope === s}
              className={scope === s ? 'on' : ''}
              disabled={s === 'view' && !view}
              onClick={() => setScope(s)}
            >
              {s === 'view' ? 'This view' : 'Model'}
            </button>
          ))}
        </div>
        <label className="insp-check"><input type="checkbox" checked={relations} onChange={(e) => setRelations(e.target.checked)} />Relations</label>
        {scope === 'model' && <label className="insp-check"><input type="checkbox" checked={folders} onChange={(e) => setFolders(e.target.checked)} />Folders</label>}
        {scope === 'view' && (
          <button type="button" className="link-btn" disabled={!hits.length} onClick={() => onShowAll(hits)}>Select all</button>
        )}
      </div>
      {hits.length > 0 && (
        <ul className="find-list" role="listbox" aria-label="Matches" ref={list}>
          {hits.map((h, i) => (
            <li
              key={h.id}
              data-index={i}
              role="option"
              aria-selected={i === current}
              className={`palette-item${i === current ? ' active' : ''}`}
              onClick={() => show(i)}
            >
              {h.kind && <ItemIcon kind={h.kind} type={h.type} />}
              <span className="palette-label">{marked(h)}</span>
              <span className="palette-type">{typeLabel(h)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** What a match is, as ⌘P labels it. */
function useTypeLabel() {
  const { mm } = useWorkspace();
  return (h: FindHit) =>
    h.kind === 'view' ? 'View' : h.kind === 'folder' ? 'Folder' : mm.elements.find((e) => e.name === h.type)?.label ?? mm.relationships.find((r) => r.name === h.type)?.label ?? '';
}

/** The name with each occurrence marked (the core's UTF-16 offsets). */
function marked(h: FindHit): ReactNode {
  const out: ReactNode[] = [];
  let at = 0;
  for (const [a, b] of h.marks) {
    if (a > at) out.push(h.text.slice(at, a));
    out.push(<mark key={a}>{h.text.slice(a, b)}</mark>);
    at = b;
  }
  out.push(h.text.slice(at));
  return out;
}
