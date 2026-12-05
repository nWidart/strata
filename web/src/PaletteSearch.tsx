// What the command palette and Go to share: a search field over a list, on Base UI's
// Autocomplete (docs/ui-components.md). The list is always shown and its first item is
// highlighted; ↑ ↓ move, ↵ clicks the highlighted item. The callers search; Autocomplete only
// lists and navigates.
import { Autocomplete } from '@base-ui/react/autocomplete';
import type { KeyboardEvent, MouseEvent, ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { SearchIcon } from './icons';
import { TextInput } from './TextInput';

export function PaletteSearch<T>({ query, onQuery, label, placeholder, onKeyDown, onHighlight, children }: {
  query: string;
  onQuery(query: string): void;
  /** The field's name. */
  label: string;
  placeholder: string;
  /** Keys Autocomplete leaves alone: with a modifier, or Enter with nothing highlighted. */
  onKeyDown?(e: KeyboardEvent<HTMLInputElement>): void;
  /** The item under the highlight (`Autocomplete.Item`'s value), if any. */
  onHighlight?(item: T | undefined): void;
  /** `Autocomplete.List` and what goes with it. */
  children: ReactNode;
}) {
  return (
    <Autocomplete.Root<T>
      open
      inline
      mode="none"
      autoHighlight="always"
      keepHighlight
      loopFocus
      value={query}
      // An item's press would put the item into the field; the palette closes instead.
      onValueChange={(value, details) => { if (details.reason !== 'item-press') onQuery(value); }}
      onItemHighlighted={onHighlight}
    >
      <label className="palette-search">
        <SearchIcon />
        <Autocomplete.Input
          render={<TextInput />}
          className="palette-input"
          aria-label={label}
          placeholder={placeholder}
          spellCheck={false}
          data-autofocus=""
          onKeyDown={onKeyDown}
        />
      </label>
      {children}
    </Autocomplete.Root>
  );
}

/** One result: `active` while highlighted. `index` is its place in the whole list. */
export function PaletteItem({ value, index, onClick, children }: {
  value: unknown;
  index: number;
  onClick(e: MouseEvent): void;
  children: ReactNode;
}) {
  return (
    <Autocomplete.Item
      index={index}
      value={value}
      className={({ highlighted }) => `palette-item${highlighted ? ' active' : ''}`}
      onClick={onClick}
    >
      {children}
    </Autocomplete.Item>
  );
}

/** Closes the palette now, then runs what was chosen: the focus goes back first (Base UI gives
 *  it back in a microtask queued as the palette unmounts), so a field the choice focuses keeps
 *  it, and a shortcut pressed at once is not taken for the palette's. */
export function closeFirst(onClose: () => void, then: () => void) {
  flushSync(onClose);
  queueMicrotask(then);
}

/** `text` with the matched characters marked; `offset` is where `text` starts in the matched string. */
export function marked(text: string, indices: number[], offset = 0) {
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
