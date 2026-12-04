import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { ACTIONS, hintOf, isEnabled, labelOf, matchesKey, packActions, profileActions, type Action, type ActionContext } from './actions';
import { fuzzyMatch } from './fuzzy';
import { SearchIcon } from './icons';
import type { Metamodel } from './model';
import { usePacks } from './packs';
import { TextInput } from './TextInput';

interface Entry {
  action: Action;
  group: string;
  label: string;
  detail?: string;
  hint?: string;
  /** Matched characters of `${group}: ${label} ${detail}`, which is what the query is matched
   *  against. */
  indices: number[];
}

/** ⌘K: every action that applies to `context`, filtered by fuzzy search; ↵ runs, Esc closes.
 *  Without a query the actions are listed under their group; with one, by rank, each tagged
 *  with its group. */
export function CommandPalette({ context, mm, onClose }: { context: ActionContext; mm: Metamodel; onClose(): void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const id = useId();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const packs = usePacks();

  useEffect(() => ref.current?.showModal(), []);

  const searching = query.trim() !== '';
  const all = useMemo(
    () => [...ACTIONS, ...profileActions(mm, context), ...(searching ? packActions(mm, context, packs) : [])]
      .filter((a) => a.id !== 'palette.open' && isEnabled(a, context))
      .map((action) => ({ action, group: action.group, label: labelOf(action, context), detail: action.detail, hint: hintOf(action) })),
    [context, mm, packs, searching],
  );
  const entries = useMemo((): Entry[] => {
    if (!searching) {
      // Grouped, groups in order of first appearance; stable, so each keeps the registry order.
      const order = [...new Set(all.map((e) => e.group))];
      return [...all].sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group)).map((e) => ({ ...e, indices: [] }));
    }
    return all
      .flatMap((e) => {
        const m = fuzzyMatch(query, `${e.group}: ${e.label}${e.detail ? ` ${e.detail}` : ''}`);
        return m ? [{ ...e, indices: m.indices, score: m.score }] : [];
      })
      .sort((a, b) => b.score - a.score); // stable: ties keep the registry order
  }, [all, query, searching]);

  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const run = (entry: Entry | undefined) => {
    if (!entry) return;
    ref.current?.close();
    onClose(); // now, not on the dialog's close event: a shortcut may follow at once
    entry.action.run(context);
  };

  const move = (by: number) => entries.length && setActive((i) => (i + by + entries.length) % entries.length);

  const option = (e: Entry, i: number) => (
    <li
      key={e.action.id}
      id={`${id}-${i}`}
      data-index={i}
      role="option"
      aria-selected={i === active}
      className={`palette-item${i === active ? ' active' : ''}${''}`}
      onPointerMove={() => i !== active && setActive(i)}
      onClick={() => run(e)}
    >
      {e.action.icon && <span className="palette-icon">{e.action.icon}</span>}
      <span className="palette-label">
        {marked(e.label, e.indices, e.group.length + 2)}
        {e.detail && <span className="palette-detail">{marked(e.detail, e.indices, e.group.length + 2 + e.label.length + 1)}</span>}
      </span>
      {searching && <span className="palette-group">{marked(e.group, e.indices, 0)}</span>}
      {e.hint && <kbd className="palette-hint">{e.hint}</kbd>}
    </li>
  );

  // Consecutive entries of one group, for the headers shown without a query.
  const groups: { name: string; from: number; entries: Entry[] }[] = [];
  entries.forEach((e, i) => {
    const last = groups[groups.length - 1];
    if (last?.name === e.group) last.entries.push(e);
    else groups.push({ name: e.group, from: i, entries: [e] });
  });

  return (
    <dialog
      ref={ref}
      className="palette"
      aria-label="Command palette"
      closedby="any"
      onClose={onClose}
      onKeyDown={(e) => {
        if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
        else if (e.key === 'Enter') { e.preventDefault(); run(entries[active]); }
        else if (matchesKey(e.nativeEvent, 'Mod+K')) { e.preventDefault(); ref.current?.close(); }
      }}
    >
      <label className="palette-search">
        <SearchIcon />
        <TextInput
          className="palette-input"
          role="combobox"
          aria-label="Search actions"
          aria-expanded="true"
          aria-controls={`${id}-list`}
          aria-activedescendant={entries.length ? `${id}-${active}` : undefined}
          aria-autocomplete="list"
          placeholder="Type an action…"
          spellCheck={false}
          autoComplete="off"
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>
      <ul className="palette-list" role="listbox" id={`${id}-list`} aria-label="Actions" ref={list}>
        {searching
          ? entries.map(option)
          : groups.map((g, gi) => (
            <li key={g.name} role="group" aria-labelledby={`${id}-g${gi}`}>
              <div className="palette-heading" id={`${id}-g${gi}`} role="presentation">{g.name}</div>
              <ul role="presentation">{g.entries.map((e, j) => option(e, g.from + j))}</ul>
            </li>
          ))}
        {!entries.length && <li className="palette-empty">No matching action</li>}
      </ul>
      <div className="palette-foot" aria-hidden="true">
        <span><kbd>↑</kbd><kbd>↓</kbd> navigate</span>
        <span><kbd>↵</kbd> run</span>
        <span><kbd>Esc</kbd> close</span>
      </div>
    </dialog>
  );
}

/** `text` with the matched characters marked; `offset` is where `text` starts in the matched string. */
function marked(text: string, indices: number[], offset: number) {
  const hit = new Set(indices.map((i) => i - offset).filter((i) => i >= 0 && i < text.length));
  if (!hit.size) return text;
  const out: ReactNode[] = [];
  for (let i = 0; i < text.length; ) {
    const on = hit.has(i);
    let j = i + 1;
    while (j < text.length && hit.has(j) === on) j++;
    const s = text.slice(i, j);
    out.push(on ? <mark key={i}>{s}</mark> : s);
    i = j;
  }
  return out;
}
