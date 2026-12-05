// A relationship matrix tab (PLAN.md §10): elements on two axes and, in each cell, the
// relationships between its row and its column. The core computes the filled cells
// (`OpenModel.matrix`); the grid renders only the rows and columns in view, under sticky
// headers, and the inspector follows the selection. An empty cell adds a relationship the
// rules allow (X2); Delete (`edit.deleteInTree`) deletes a cell's relationships from the model.
import { memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import type { Subject } from './actions';
import { ConnectPopover, type ConnectRequest } from './ConnectPopover';
import { Chevron } from './icons';
import { axisLabel, countLabel, relationshipLabel, type MatrixSettings } from './matrix';
import type { ElementTypeName, Matrix, MatrixAxis, MatrixCell, MatrixDirection, MatrixElement, RelationshipTypeName, TreeItem } from './model';
import { ItemIcon } from './ModelTree';
import { useModelRev, useWorkspace } from './workspaceState';

const CELL = 28;
const HEAD_W = 240;
const HEAD_H = 168;
const OVERSCAN = 4;

/** A selected cell; -1 for a header (row -1: a column header, column -1: a row header). */
interface At { row: number; column: number }
/** The selection by element ids, so it stays on the same elements when the matrix changes. */
interface Selected { row?: string; column?: string }

const DIRECTIONS: { id: MatrixDirection; label: string; arrow: string }[] = [
  { id: 'forward', label: 'Row to column', arrow: '→' },
  { id: 'reverse', label: 'Column to row', arrow: '←' },
  { id: 'both', label: 'Both directions', arrow: '↔' },
];
/** Swapping the axes turns row-to-column into column-to-row. */
const SWAPPED: Record<MatrixDirection, MatrixDirection> = { forward: 'reverse', reverse: 'forward', both: 'both' };

const toggled = <T,>(list: T[], x: T) => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x]);

export function MatrixPane({ settings, onChange, onFocus }: {
  settings: MatrixSettings;
  onChange(settings: MatrixSettings): void;
  /** Shows a concept in the inspector (and the tree when `reveal`). */
  onFocus(subject: Subject, reveal: boolean): void;
}) {
  const { model, mm, store, run } = useWorkspace();
  const pane = useRef<HTMLDivElement>(null);
  /** An empty cell's type list, and the ids of the new relationship's ends. */
  const [adding, setAdding] = useState<{ request: ConnectRequest; ends: [string, string] } | null>(null);
  const rev = useModelRev(model);
  const { rows, columns, relationshipTypes, direction, hideEmpty } = settings;
  const full = useMemo(() => model.matrix({ rows, columns, relationshipTypes, direction }), [model, rev, rows, columns, relationshipTypes, direction]); // eslint-disable-line react-hooks/exhaustive-deps
  const folders = useMemo(() => elementFolders(model.folderChildren.bind(model)), [model, rev]); // eslint-disable-line react-hooks/exhaustive-deps
  const labels = useMemo(() => ({ rows: axisLabel(rows, mm, model), columns: axisLabel(columns, mm, model) }), [rows, columns, mm, model, rev]); // eslint-disable-line react-hooks/exhaustive-deps

  // Hide empty: only the rows and columns with a cell, renumbered.
  const matrix = useMemo<Matrix>(() => (hideEmpty ? withoutEmpty(full) : full), [full, hideEmpty]);
  const index = useMemo(() => ({
    rows: new Map(matrix.rows.map((r, i) => [r.id, i])),
    columns: new Map(matrix.columns.map((c, i) => [c.id, i])),
    cells: new Map(matrix.cells.map((c) => [c.row * matrix.columns.length + c.column, c])),
  }), [matrix]);
  const cellAt = (a: At) => index.cells.get(a.row * matrix.columns.length + a.column);

  const [selected, setSelected] = useState<Selected | null>(null);
  const at = useMemo<At | null>(() => {
    if (!selected) return null;
    const row = selected.row ? index.rows.get(selected.row) ?? null : -1;
    const column = selected.column ? index.columns.get(selected.column) ?? null : -1;
    return row === null || column === null ? null : { row, column };
  }, [selected, index]);
  // A matrix opens with nothing selected: another tab's cell list goes.
  useEffect(() => store.set({ group: null }), [store]);

  /** Selects a cell or header and shows what it holds in the inspector. */
  const select = (next: At | null) => {
    setSelected(next && { row: matrix.rows[next.row]?.id, column: matrix.columns[next.column]?.id });
    if (!next) return store.set({ group: null, subject: null });
    const header = next.row < 0 ? matrix.columns[next.column] : next.column < 0 ? matrix.rows[next.row] : null;
    const rels = header ? [] : cellAt(next)?.relationships ?? [];
    store.set({ group: rels.length > 1 ? rels.map((r) => r.id) : null });
    if (header) onFocus({ id: header.id, kind: 'element', name: header.name }, false);
    else if (rels.length === 1) onFocus({ id: rels[0].id, kind: 'relationship', name: rels[0].name }, false);
    else store.set({ subject: null, selection: [] });
  };

  const element = (a: At) => (a.row < 0 ? matrix.columns[a.column] : matrix.rows[a.row]);
  const cell = at && at.row >= 0 && at.column >= 0 ? cellAt(at) : undefined;
  const activeLabel = !at ? '' : at.row < 0 || at.column < 0 ? `${at.row < 0 ? 'Column' : 'Row'} ${element(at)?.name}`
    : `${matrix.rows[at.row]?.name} and ${matrix.columns[at.column]?.name}: ${cell?.relationships.map((r) => relationshipLabel(mm, r.type)).join(', ') ?? 'no relationship'}`;
  const missing = !full.rows.length ? 'rows' : !full.columns.length ? 'columns' : null;

  /** ↵ or a click on an empty cell (its box on screen): the relationships the rules allow. */
  const add = (a: At, rect: DOMRect) => {
    // Column to row, the new relationship goes that way too; otherwise from the row's element.
    const [source, target] = direction === 'reverse' ? [matrix.columns[a.column], matrix.rows[a.row]] : [matrix.rows[a.row], matrix.columns[a.column]];
    const masks = model.relationshipsBetween(source.id, target.id);
    if (!masks) return;
    const p = pane.current!.getBoundingClientRect();
    const box = { x: rect.left - p.left, y: rect.top - p.top, width: rect.width, height: rect.height };
    setAdding({
      request: { at: box, avoid: box, source: source.name || 'Unnamed', target: target.name || 'Unnamed', masks },
      ends: [source.id, target.id],
    });
  };
  const close = () => {
    setAdding(null);
    pane.current?.querySelector<HTMLElement>('.matrix-scroll')?.focus();
  };
  const create = (type: RelationshipTypeName, reverse: boolean) => {
    const [source, target] = reverse ? [adding!.ends[1], adding!.ends[0]] : adding!.ends;
    close();
    const id = run({ type: 'createRelationship', source, target, relationshipType: type })?.created?.concepts[0];
    if (id) {
      store.set({ group: null });
      onFocus({ id, kind: 'relationship', name: model.concept(id)?.name ?? '' }, false);
    }
  };

  const update = (patch: Partial<MatrixSettings>) => onChange({ ...settings, ...patch });
  return (
    <div className="matrix" ref={pane}>
      <div className="matrix-bar" role="toolbar" aria-label="Matrix">
        <AxisPicker label="Rows" axis={rows} folders={folders} value={labels.rows} onChange={(rows) => update({ rows })} />
        <button className="icon-btn" aria-label="Swap rows and columns" data-tip="Swap rows and columns" onClick={() => update({ rows: columns, columns: rows, direction: SWAPPED[direction] })}>⇄</button>
        <AxisPicker label="Columns" axis={columns} folders={folders} value={labels.columns} onChange={(columns) => update({ columns })} />
        <span className="toolbar-sep" />
        <TypesPicker types={relationshipTypes} onChange={(relationshipTypes) => update({ relationshipTypes })} />
        <div className="segmented" role="group" aria-label="Direction">
          {DIRECTIONS.map((d) => (
            <button key={d.id} className={direction === d.id ? 'on' : ''} aria-pressed={direction === d.id} data-tip={d.label} aria-label={d.label} onClick={() => update({ direction: d.id })}>{d.arrow}</button>
          ))}
        </div>
        <label className="matrix-check">
          <input type="checkbox" checked={hideEmpty} onChange={(e) => update({ hideEmpty: e.target.checked })} />
          Hide empty
        </label>
        <span className="spacer" />
        <span className="matrix-count">{`${full.rows.length.toLocaleString()} × ${full.columns.length.toLocaleString()} · ${full.cells.length.toLocaleString()} filled`}</span>
      </div>
      {matrix.rows.length && matrix.columns.length ? (
        <Grid
          matrix={matrix}
          cells={index.cells}
          labels={labels}
          at={at}
          activeLabel={activeLabel}
          onSelect={select}
          onReveal={(a) => { const el = element(a); onFocus({ id: el.id, kind: 'element', name: el.name }, true); }}
          onAdd={add}
        />
      ) : (
        <div className="ws-empty matrix-empty">
          <p>{missing ? `No ${missing}: no element matches the ${missing}.` : 'No relationships between these elements.'}</p>
        </div>
      )}
      {adding && (
        <ConnectPopover
          request={adding.request}
          bounds={{ width: pane.current!.clientWidth, height: pane.current!.clientHeight }}
          onPick={create}
          onClose={close}
        />
      )}
    </div>
  );
}

/** The rows and columns in view, plus a few either side. */
interface Window { firstRow: number; lastRow: number; firstCol: number; lastCol: number }

/** The grid, apart from the toolbar so that scrolling re-renders only what scrolls. */
function Grid({ matrix, cells, labels, at, activeLabel, onSelect, onReveal, onAdd }: {
  matrix: Matrix;
  /** Cells by `row * columns + column`. */
  cells: ReadonlyMap<number, MatrixCell>;
  labels: { rows: string; columns: string };
  at: At | null;
  activeLabel: string;
  onSelect(at: At | null): void;
  /** ↵ on a header: its element in the model tree. */
  onReveal(at: At): void;
  /** ↵ or a click on an empty cell, with the cell's box on screen. */
  onAdd(at: At, box: DOMRect): void;
}) {
  const nRows = matrix.rows.length;
  const nCols = matrix.columns.length;
  const scroller = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<Window>({ firstRow: 0, lastRow: 0, firstCol: 0, lastCol: 0 });
  useLayoutEffect(() => {
    const el = scroller.current!;
    // Re-renders only when another row or column comes into view, not on every scrolled pixel.
    const measure = () => setView((w) => {
      const next = {
        firstRow: Math.max(0, Math.floor(el.scrollTop / CELL) - OVERSCAN),
        lastRow: Math.min(nRows, Math.ceil((el.scrollTop + el.clientHeight - HEAD_H) / CELL) + OVERSCAN),
        firstCol: Math.max(0, Math.floor(el.scrollLeft / CELL) - OVERSCAN),
        lastCol: Math.min(nCols, Math.ceil((el.scrollLeft + el.clientWidth - HEAD_W) / CELL) + OVERSCAN),
      };
      return (Object.keys(next) as (keyof Window)[]).every((k) => next[k] === w[k]) ? w : next;
    });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    el.addEventListener('scroll', measure, { passive: true });
    return () => { ro.disconnect(); el.removeEventListener('scroll', measure); };
  }, [nRows, nCols]);

  /** Scrolls a cell or header into view. */
  const reveal = (a: At) => {
    const el = scroller.current!;
    const into = (pos: number, scroll: 'scrollTop' | 'scrollLeft', room: number) => {
      if (pos < el[scroll]) el[scroll] = pos;
      else if (pos + CELL > el[scroll] + room) el[scroll] = pos + CELL - room;
    };
    if (a.row >= 0) into(a.row * CELL, 'scrollTop', el.clientHeight - HEAD_H);
    if (a.column >= 0) into(a.column * CELL, 'scrollLeft', el.clientWidth - HEAD_W);
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && at) {
      e.preventDefault();
      return onSelect(null);
    }
    // ↵ on a filled cell is left to the shortcuts (rename).
    if (e.key === 'Enter' && at && (at.row < 0 || at.column < 0 || isEmpty(at))) {
      e.preventDefault();
      return at.row < 0 || at.column < 0 ? onReveal(at) : onAdd(at, cellBox(at));
    }
    const page = Math.max(1, Math.floor((scroller.current!.clientHeight - HEAD_H) / CELL) - 1);
    const a = at ?? { row: 0, column: 0 };
    const move: Record<string, At> = {
      ArrowUp: { row: Math.max(a.column < 0 ? 0 : -1, a.row - 1), column: a.column },
      ArrowDown: { row: Math.min(nRows - 1, a.row + 1), column: a.column },
      ArrowLeft: { row: a.row, column: Math.max(a.row < 0 ? 0 : -1, a.column - 1) },
      ArrowRight: { row: a.row, column: Math.min(nCols - 1, a.column + 1) },
      PageUp: { row: Math.max(0, a.row - page), column: a.column },
      PageDown: { row: Math.min(nRows - 1, a.row + page), column: a.column },
      Home: { row: a.row, column: a.row < 0 ? 0 : -1 },
      End: { row: a.row, column: nCols - 1 },
    };
    const next = !(e.key in move) ? undefined : at ? move[e.key] : { row: 0, column: 0 };
    if (!next) return;
    e.preventDefault();
    onSelect(next);
    reveal(next);
  };

  const isEmpty = (a: At) => !cells.has(a.row * nCols + a.column);
  /** A cell's box on screen, from the cells' box. */
  const cellBox = (a: At, box = scroller.current!.querySelector('.matrix-cells')!.getBoundingClientRect()) =>
    new DOMRect(box.left + a.column * CELL, box.top + a.row * CELL, CELL, CELL);

  const activeId = `${useId()}-active`;
  // Clamped: a smaller matrix renders before the window is measured again.
  const { firstRow, firstCol } = view;
  const lastRow = Math.min(view.lastRow, nRows);
  const lastCol = Math.min(view.lastCol, nCols);
  const shown: ReactNode[] = [];
  for (let r = firstRow; r < lastRow; r++) {
    for (let c = firstCol; c < lastCol; c++) {
      const cell = cells.get(r * nCols + c);
      if (cell) shown.push(<Cell key={`${r}:${c}`} cell={cell} />);
    }
  }
  // A row or column with no cell is dimmed (none is when empty ones are hidden).
  const used = useMemo(() => ({ rows: new Set(matrix.cells.map((c) => c.row)), columns: new Set(matrix.cells.map((c) => c.column)) }), [matrix]);
  const head = (axis: 'row' | 'column', i: number) => {
    const header = axis === 'row' ? at?.row === i && at.column < 0 : at?.column === i && at.row < 0;
    const crossed = axis === 'row' ? at?.row === i && at.column >= 0 : at?.column === i && at.row >= 0;
    return (
      <Head
        key={i}
        el={axis === 'row' ? matrix.rows[i] : matrix.columns[i]}
        axis={axis}
        active={header ? { id: activeId, label: activeLabel } : undefined}
        state={header ? 'selected' : crossed ? 'cross' : undefined}
        dim={!(axis === 'row' ? used.rows : used.columns).has(i)}
        style={axis === 'row' ? { top: i * CELL, width: HEAD_W, height: CELL } : { left: HEAD_W + i * CELL, width: CELL, height: HEAD_H }}
        onClick={() => onSelect(axis === 'row' ? { row: i, column: -1 } : { row: -1, column: i })}
      />
    );
  };
  return (
    <div
      ref={scroller}
      className="matrix-scroll"
      role="grid"
      tabIndex={0}
      aria-label={`Relationships between ${labels.rows} and ${labels.columns}`}
      aria-rowcount={nRows + 1}
      aria-colcount={nCols + 1}
      aria-activedescendant={at ? activeId : undefined}
      onKeyDown={onKey}
    >
      <div className="matrix-space" style={{ width: HEAD_W + nCols * CELL, height: HEAD_H + nRows * CELL }}>
        <div className="matrix-colheads" style={{ width: HEAD_W + nCols * CELL, height: HEAD_H }}>
          <div className="matrix-corner" style={{ width: HEAD_W, height: HEAD_H }}>
            <span>{labels.columns} →</span>
            <span>↓ {labels.rows}</span>
          </div>
          {range(firstCol, lastCol).map((c) => head('column', c))}
        </div>
        <div className="matrix-rowheads" style={{ width: HEAD_W, height: nRows * CELL }}>
          {range(firstRow, lastRow).map((r) => head('row', r))}
        </div>
        <div
          className="matrix-cells"
          style={{ left: HEAD_W, top: HEAD_H, width: nCols * CELL, height: nRows * CELL, '--cell': `${CELL}px` } as CSSProperties}
          onClick={(e) => {
            const box = e.currentTarget.getBoundingClientRect();
            const a = { row: Math.floor((e.clientY - box.top) / CELL), column: Math.floor((e.clientX - box.left) / CELL) };
            onSelect(a);
            if (isEmpty(a)) onAdd(a, cellBox(a, box));
          }}
        >
          {at && at.row >= 0 && <div className="matrix-band row" style={{ top: at.row * CELL, height: CELL }} />}
          {at && at.column >= 0 && <div className="matrix-band column" style={{ left: at.column * CELL, width: CELL }} />}
          {shown}
        </div>
        {at && at.row >= 0 && at.column >= 0 && (
          <div id={activeId} role="gridcell" aria-label={activeLabel} className="matrix-active"
            style={{ left: HEAD_W + at.column * CELL, top: HEAD_H + at.row * CELL, width: CELL, height: CELL }} />
        )}
      </div>
    </div>
  );
}

const range = (from: number, to: number) => Array.from({ length: Math.max(0, to - from) }, (_, i) => from + i);

/** The matrix without rows and columns that have no cell, renumbered. */
function withoutEmpty(m: Matrix): Matrix {
  const keep = (n: number, used: Set<number>) => {
    const map = new Map<number, number>();
    for (let i = 0; i < n; i++) if (used.has(i)) map.set(i, map.size);
    return map;
  };
  const rows = keep(m.rows.length, new Set(m.cells.map((c) => c.row)));
  const columns = keep(m.columns.length, new Set(m.cells.map((c) => c.column)));
  return {
    rows: m.rows.filter((_, i) => rows.has(i)),
    columns: m.columns.filter((_, i) => columns.has(i)),
    cells: m.cells.map((c) => ({ ...c, row: rows.get(c.row)!, column: columns.get(c.column)! })),
  };
}

/** A cell's relationships: the first one's glyph, pointing from the row to the column (or back),
 *  and how many there are when more than one. */
const Cell = memo(function Cell({ cell }: { cell: MatrixCell }) {
  const { mm } = useWorkspace();
  const [first] = cell.relationships;
  const title = cell.relationships.map((r) => `${r.reverse ? '← ' : ''}${relationshipLabel(mm, r.type)}${r.name ? ` “${r.name}”` : ''}`).join('\n');
  return (
    <div className="matrix-cell" data-row={cell.row} data-column={cell.column} data-tip={title} style={{ left: cell.column * CELL, top: cell.row * CELL }}>
      <span className={first.reverse ? 'reverse' : undefined}><ItemIcon kind="relationship" type={first.type} /></span>
      {cell.relationships.length > 1 && <span className="matrix-n">{cell.relationships.length}</span>}
    </div>
  );
});

/** A row or column header: the element's glyph and name. `active` makes it the grid's active
 *  descendant. */
function Head({ el, axis, active, state, dim, style, onClick }: { el: MatrixElement; axis: 'row' | 'column'; active?: { id: string; label: string }; state?: 'selected' | 'cross'; dim: boolean; style: CSSProperties; onClick(): void }) {
  const { mm } = useWorkspace();
  return (
    <div id={active?.id} role={axis === 'row' ? 'rowheader' : 'columnheader'} aria-label={active?.label ?? el.name}
      className={['matrix-head', axis === 'row' ? 'row' : 'col', state, dim && 'dim'].filter(Boolean).join(' ')} style={style}
      data-tip={`${el.name || 'Unnamed'} · ${mm.elements.find((e) => e.name === el.type)?.label ?? el.type}`} data-id={el.id} onClick={onClick}>
      <ItemIcon kind="element" type={el.type} />
      <span className="matrix-head-name">{el.name || <em>Unnamed</em>}</span>
    </div>
  );
}

/** Folders that hold elements, depth first (not Views or Relations), with their depth. */
function elementFolders(children: (id: string | null) => TreeItem[] | null): { id: string; name: string; depth: number }[] {
  const out: { id: string; name: string; depth: number }[] = [];
  const walk = (id: string | null, depth: number) => {
    for (const f of children(id) ?? []) {
      if (f.kind !== 'folder' || f.type === 'diagrams' || f.type === 'relations') continue;
      out.push({ id: f.id, name: f.name, depth });
      if (f.hasChildren) walk(f.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

/** A labelled button opening a popover, placed under the button when it opens. */
function Dropdown({ label, value, children }: { label: string; value: string; children: ReactNode }) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const p = pop.current!;
    const place = (e: Event) => {
      if ((e as ToggleEvent).newState !== 'open' || !button.current) return;
      const b = button.current.getBoundingClientRect();
      p.style.left = `${Math.max(8, Math.min(b.left, window.innerWidth - p.offsetWidth - 8))}px`;
      p.style.top = `${b.bottom + 4}px`;
      p.style.maxHeight = `${window.innerHeight - b.bottom - 16}px`;
    };
    p.addEventListener('toggle', place);
    return () => p.removeEventListener('toggle', place);
  }, []);
  return (
    <>
      <button ref={button} className="matrix-pick" popoverTarget={id} data-tip={`${label}: ${value}`}>
        <span className="matrix-pick-label">{label}</span>
        <span className="matrix-pick-value">{value}</span>
        <Chevron open />
      </button>
      <div ref={pop} id={id} popover="auto" className="matrix-pop">{children}</div>
    </>
  );
}

/** A checkbox row with the type's glyph. */
function Option({ kind, type, label, checked, onChange }: { kind: 'element' | 'relationship'; type: string; label: string; checked: boolean; onChange(): void }) {
  return (
    <label className="matrix-option">
      <input type="checkbox" checked={checked} onChange={onChange} />
      <ItemIcon kind={kind} type={type} />
      {label}
    </label>
  );
}

function AxisPicker({ label, axis, folders, value, onChange }: { label: string; axis: MatrixAxis; folders: { id: string; name: string; depth: number }[]; value: string; onChange(axis: MatrixAxis): void }) {
  const { mm } = useWorkspace();
  return (
    <Dropdown label={label} value={value}>
      <div className="matrix-pop-head">
        <label className="matrix-folder">
          <span>Folder</span>
          <select value={axis.folder ?? ''} onChange={(e) => onChange({ ...axis, folder: e.target.value || undefined })} aria-label={`${label} folder`}>
            <option value="">Whole model</option>
            {folders.map((f) => <option key={f.id} value={f.id}>{`${' '.repeat(f.depth)}${f.name || 'Unnamed'}`}</option>)}
          </select>
        </label>
        <button className="link-btn" disabled={!axis.types.length} onClick={() => onChange({ ...axis, types: [] })}>All types</button>
      </div>
      {mm.layers.map((layer) => {
        // Junctions are connectors, not something a matrix lists (the core leaves them out).
        const types = mm.elements.filter((e) => e.layer === layer.id && e.aspect !== 'connector');
        return types.length > 0 && (
          <section key={layer.id} className="matrix-pop-section" aria-label={layer.label}>
            <h3>{layer.label}</h3>
            {types.map((t) => (
              <Option key={t.name} kind="element" type={t.name} label={t.label} checked={axis.types.includes(t.name)}
                onChange={() => onChange({ ...axis, types: toggled<ElementTypeName>(axis.types, t.name) })} />
            ))}
          </section>
        );
      })}
    </Dropdown>
  );
}

function TypesPicker({ types, onChange }: { types: RelationshipTypeName[]; onChange(types: RelationshipTypeName[]): void }) {
  const { mm } = useWorkspace();
  return (
    <Dropdown label="Relationships" value={countLabel(types, (t) => relationshipLabel(mm, t), 'All')}>
      <div className="matrix-pop-head">
        <span className="matrix-pop-title">Relationships</span>
        <button className="link-btn" disabled={!types.length} onClick={() => onChange([])}>All</button>
      </div>
      <section className="matrix-pop-section">
        {mm.relationships.map((r) => (
          <Option key={r.name} kind="relationship" type={r.name} label={r.label} checked={types.includes(r.name)} onChange={() => onChange(toggled(types, r.name))} />
        ))}
      </section>
    </Dropdown>
  );
}
