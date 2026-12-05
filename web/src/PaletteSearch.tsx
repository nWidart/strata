// What the command palette and Go to share: a search field over a list, on Base UI's
// Autocomplete (docs/ui-components.md). The list is always shown and its first item is
// highlighted; ↑ ↓ move, ↵ clicks the highlighted item. The callers search; Autocomplete only
// lists and navigates. A list that grows with the model is windowed with PaletteRows.
import { Autocomplete } from '@base-ui/react/autocomplete';
import { useVirtualizer, type Virtualizer } from '@tanstack/react-virtual';
import { createContext, useContext, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { SearchIcon } from './icons';
import { TextInput } from './TextInput';

type Rows = Virtualizer<Element, Element>;
const RowsContext = createContext<RefObject<Rows | null> | null>(null);

export function PaletteSearch<T>({ query, onQuery, label, placeholder, items, onKeyDown, onHighlight, children }: {
  query: string;
  onQuery(query: string): void;
  /** The field's name. */
  label: string;
  placeholder: string;
  /** Every result, in order, when the list is windowed with `PaletteRows`. */
  items?: readonly T[];
  /** Keys Autocomplete leaves alone: with a modifier, or Enter with nothing highlighted. */
  onKeyDown?(e: KeyboardEvent<HTMLInputElement>): void;
  /** The item under the highlight (`Autocomplete.Item`'s value), if any. */
  onHighlight?(item: T | undefined): void;
  /** `Autocomplete.List` and what goes with it. */
  children: ReactNode;
}) {
  const rows = useRef<Rows>(null);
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
      virtualized={!!items}
      items={items}
      onItemHighlighted={(item, { reason, index }) => {
        onHighlight?.(item);
        // A windowed list owns its scrolling: bring a result the keys reach into view.
        if (item !== undefined && reason !== 'pointer') rows.current?.scrollToIndex(index);
      }}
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
      <RowsContext.Provider value={rows}>{children}</RowsContext.Provider>
    </Autocomplete.Root>
  );
}

const ROW = 30;

/** `PaletteSearch`'s `items` as rows of the `Autocomplete.List` around them, which scrolls: only
 *  the rows in view are drawn. */
export function PaletteRows<T>({ row }: { row(item: T, index: number): ReactNode }) {
  const items = Autocomplete.useFilteredItems<T>();
  const rows = useContext(RowsContext)!;
  const spacer = useRef<HTMLDivElement>(null);
  // Where the rows start in the list, below a heading say.
  const [margin, setMargin] = useState(0);
  useLayoutEffect(() => setMargin(spacer.current!.offsetTop), []);
  const virtual = useVirtualizer({
    count: items.length,
    getScrollElement: () => spacer.current?.closest('[role="listbox"]') ?? null,
    estimateSize: () => ROW,
    overscan: 10,
    scrollMargin: margin,
  });
  useLayoutEffect(() => { rows.current = virtual; }, [rows, virtual]);
  // A new search starts at the top.
  useLayoutEffect(() => { virtual.scrollToOffset(0); }, [items, virtual]);
  return (
    <div ref={spacer} role="presentation" style={{ position: 'relative', height: virtual.getTotalSize() }}>
      {virtual.getVirtualItems().map((v) => (
        <div
          key={v.key}
          ref={virtual.measureElement}
          data-index={v.index}
          role="presentation"
          style={{ position: 'absolute', top: 0, left: 0, width: '100%', transform: `translateY(${v.start - margin}px)` }}
        >
          {row(items[v.index], v.index)}
        </div>
      ))}
    </div>
  );
}

/** One result: `active` while highlighted. `index` is its place in the whole list; `of` is the
 *  list's length when it is windowed, so assistive technology still counts every result. */
export function PaletteItem({ value, index, of, onClick, children }: {
  value: unknown;
  index: number;
  of?: number;
  onClick(e: MouseEvent): void;
  children: ReactNode;
}) {
  return (
    <Autocomplete.Item
      index={index}
      value={value}
      aria-setsize={of}
      aria-posinset={of === undefined ? undefined : index + 1}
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
