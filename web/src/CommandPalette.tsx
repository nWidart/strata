import { Autocomplete } from '@base-ui/react/autocomplete';
import { useMemo, useState } from 'react';
import { ACTIONS, hintOf, isEnabled, labelOf, matchesKey, packActions, profileActions, type Action, type ActionContext } from './actions';
import { fuzzyMatch } from './fuzzy';
import { Modal } from './Dialog';
import type { Metamodel } from './model';
import { usePacks } from './packs';
import { closeFirst, marked, PaletteItem, PaletteSearch } from './PaletteSearch';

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
 *  with its group. Base UI's Autocomplete lists and navigates; the search is ours. */
export function CommandPalette({ context, mm, onClose }: { context: ActionContext; mm: Metamodel; onClose(): void }) {
  const [query, setQuery] = useState('');
  const packs = usePacks();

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

  const run = (entry: Entry) => {
    closeFirst(onClose, () => entry.action.run(context));
  };

  const option = (e: Entry, i: number) => (
    <PaletteItem key={e.action.id} index={i} value={e} onClick={() => run(e)}>
      {e.action.icon && <span className="palette-icon">{e.action.icon}</span>}
      <span className="palette-label">
        {marked(e.label, e.indices, e.group.length + 2)}
        {e.detail && <span className="palette-detail">{marked(e.detail, e.indices, e.group.length + 2 + e.label.length + 1)}</span>}
      </span>
      {searching && <span className="palette-group">{marked(e.group, e.indices, 0)}</span>}
      {e.hint && <kbd className="palette-hint">{e.hint}</kbd>}
    </PaletteItem>
  );

  // Consecutive entries of one group, for the headers shown without a query.
  const groups: { name: string; from: number; entries: Entry[] }[] = [];
  if (!searching) entries.forEach((e, i) => {
    const last = groups[groups.length - 1];
    if (last?.name === e.group) last.entries.push(e);
    else groups.push({ name: e.group, from: i, entries: [e] });
  });

  return (
    <Modal className="palette" label="Command palette" onDismiss={onClose}>
      <PaletteSearch
        query={query}
        onQuery={setQuery}
        label="Search actions"
        placeholder="Type an action…"
        onKeyDown={(e) => {
          if (matchesKey(e.nativeEvent, 'Mod+K')) { e.preventDefault(); onClose(); }
        }}
      >
        <Autocomplete.List className="palette-list" aria-label="Actions">
          {searching
            ? entries.map(option)
            : groups.map((g) => (
              <Autocomplete.Group key={g.name}>
                <Autocomplete.GroupLabel className="palette-heading">{g.name}</Autocomplete.GroupLabel>
                {g.entries.map((e, j) => option(e, g.from + j))}
              </Autocomplete.Group>
            ))}
          {!entries.length && <div className="palette-empty">No matching action</div>}
        </Autocomplete.List>
      </PaletteSearch>
      <div className="palette-foot" aria-hidden="true">
        <span><kbd>↑</kbd><kbd>↓</kbd> navigate</span>
        <span><kbd>↵</kbd> run</span>
        <span><kbd>Esc</kbd> close</span>
      </div>
    </Modal>
  );
}
