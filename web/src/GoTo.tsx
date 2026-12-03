// ⌘P: go to any element, relationship or view by name. The search runs in the core; with no
// query the model's views are listed. ↵ opens a view or shows a concept (selected on the canvas
// when the open view shows it); ⇧↵ opens the first view showing the concept.
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { fuzzyMatch } from './fuzzy';
import { SearchIcon } from './icons';
import type { SearchHit, TreeItem } from './model';
import { ItemIcon } from './ModelTree';
import { TextInput } from './TextInput';
import { useWorkspace } from './workspaceState';

const LIMIT = 60;

export function GoTo({ onPick, onCreate, onClose }: { onPick(hit: SearchHit, inView: boolean): void; onCreate(name: string): void; onClose(): void }) {
  const { model, mm } = useWorkspace();
  const ref = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const id = useId();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);

  useEffect(() => ref.current?.showModal(), []);

  const views = useMemo(() => {
    const out: SearchHit[] = [];
    const walk = (items: TreeItem[], folder: string) => {
      for (const i of items) {
        if (i.kind === 'folder') walk(model.folderChildren(i.id) ?? [], i.name);
        else if (i.kind === 'view') out.push({ id: i.id, kind: 'view', name: i.name, type: i.type, folder, score: 0 });
      }
    };
    const top = model.folderChildren(null) ?? [];
    const diagrams = top.find((f) => f.type === 'diagrams');
    if (diagrams) walk(model.folderChildren(diagrams.id) ?? [], diagrams.name);
    return out;
  }, [model]);

  const hits = useMemo(() => (query.trim() ? model.search(query, LIMIT) : views), [model, query, views]);
  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const pick = (hit: SearchHit | undefined, inView: boolean) => {
    if (!hit) return;
    ref.current?.close();
    onClose();
    onPick(hit, inView);
  };
  const create = () => {
    ref.current?.close();
    onClose();
    onCreate(query.trim());
  };
  const typeLabel = (h: SearchHit) =>
    h.kind === 'view' ? 'View' : mm.elements.find((e) => e.name === h.type)?.label ?? mm.relationships.find((r) => r.name === h.type)?.label ?? h.type;

  return (
    <dialog
      ref={ref}
      className="palette goto"
      aria-label="Go to"
      closedby="any"
      onClose={onClose}
      onKeyDown={(e) => {
        const n = hits.length;
        if (e.key === 'ArrowDown') { e.preventDefault(); if (n) setActive((i) => (i + 1) % n); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); if (n) setActive((i) => (i - 1 + n) % n); }
        else if (e.key === 'Enter' && !n && query.trim()) { e.preventDefault(); create(); }
        else if (e.key === 'Enter') { e.preventDefault(); pick(hits[active], e.shiftKey); }
      }}
    >
      <label className="palette-search">
        <SearchIcon />
        <TextInput
          className="palette-input"
          role="combobox"
          aria-label="Go to element or view"
          aria-expanded="true"
          aria-controls={`${id}-list`}
          aria-activedescendant={hits.length ? `${id}-${active}` : undefined}
          aria-autocomplete="list"
          placeholder="Go to an element, relationship or view…"
          spellCheck={false}
          autoComplete="off"
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>
      <ul className="palette-list" role="listbox" id={`${id}-list`} aria-label="Results" ref={list}>
        {!query.trim() && views.length > 0 && <li className="palette-heading" role="presentation">Views</li>}
        {hits.map((h, i) => (
          <li
            key={h.id}
            id={`${id}-${i}`}
            data-index={i}
            role="option"
            aria-selected={i === active}
            className={`palette-item${i === active ? ' active' : ''}`}
            onPointerMove={() => i !== active && setActive(i)}
            onClick={(e) => pick(h, e.shiftKey)}
          >
            <ItemIcon kind={h.kind} type={h.type} />
            <span className="palette-label">{marked(h.name, query)}</span>
            {h.folder && <span className="palette-group">{h.folder}</span>}
            <span className="palette-type">{typeLabel(h)}</span>
          </li>
        ))}
        {query.trim() && !hits.length && (
          <li className="palette-empty">
            No match.{' '}
            <button className="link-btn palette-create" onClick={create}>Create element “{query.trim()}”…</button>
          </li>
        )}
      </ul>
      <div className="palette-foot" aria-hidden="true">
        <span><kbd>↑</kbd><kbd>↓</kbd> navigate</span>
        <span><kbd>↵</kbd> go to</span>
        <span><kbd>⇧↵</kbd> reveal in a view</span>
        <span><kbd>Esc</kbd> close</span>
      </div>
    </dialog>
  );
}

function marked(text: string, query: string): ReactNode {
  const m = query.trim() ? fuzzyMatch(query, text) : null;
  if (!m?.indices.length) return text;
  const hit = new Set(m.indices);
  const out: ReactNode[] = [];
  for (let i = 0; i < text.length; ) {
    const on = hit.has(i);
    let j = i + 1;
    while (j < text.length && hit.has(j) === on) j++;
    out.push(on ? <mark key={i}>{text.slice(i, j)}</mark> : text.slice(i, j));
    i = j;
  }
  return out;
}
