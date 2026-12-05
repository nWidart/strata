// The sidebar's Matrices list: the relationship matrices saved in the model (PLAN.md §10, X3),
// by name. A click or ↵ opens one, F2 renames it, ⌫ deletes it (undoable), right-click for more.
import { useMemo, useRef, useState } from 'react';
import { GridIcon, PlusIcon } from './icons';
import { InlineEdit } from './InlineEdit';
import { matrixName, matrixTitle, type MatrixEntry } from './matrix';
import { ROW } from './ModelTree';
import { useStore } from './store';
import { useWorkspace } from './workspaceState';

export function MatrixList({ matrices, onOpen, onStartRename, onRename, onDelete, onNew, onMenu }: {
  /** The model's saved matrices, by tab id. */
  matrices: ReadonlyMap<string, MatrixEntry>;
  onOpen(tab: string): void;
  onStartRename(tab: string): void;
  onRename(tab: string, name: string): void;
  /** Deletes at once, without asking: undo brings it back, and no element or relationship goes. */
  onDelete(tab: string): void;
  onNew(): void;
  onMenu(tab: string, x: number, y: number): void;
}) {
  const { model, mm, store } = useWorkspace();
  const active = useStore(store, (s) => s.active);
  const renaming = useStore(store, (s) => s.renaming);
  const list = useRef<HTMLDivElement>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const rows = useMemo(
    () => [...matrices].map(([tab, { matrix }]) => ({ tab, matrix })).sort((a, b) => a.matrix.name.localeCompare(b.matrix.name, undefined, { numeric: true })),
    [matrices],
  );
  const at = rows.findIndex((r) => r.tab === (cursor ?? active));

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.target !== list.current) return;
    const go = (i: number) => {
      const k = Math.max(0, Math.min(rows.length - 1, i));
      if (!rows[k]) return;
      setCursor(rows[k].tab);
      list.current?.querySelector(`#matrix-row-${k}`)?.scrollIntoView({ block: 'nearest' });
    };
    const row = rows[at];
    switch (e.key) {
      case 'ArrowDown': go(at + 1); break;
      case 'ArrowUp': go(at < 0 ? 0 : at - 1); break;
      case 'Home': go(0); break;
      case 'End': go(rows.length - 1); break;
      case 'Enter':
      case ' ':
        if (row) onOpen(row.tab);
        break;
      case 'F2':
        if (row) onStartRename(row.tab);
        break;
      case 'Backspace':
      case 'Delete':
        if (row) onDelete(row.tab);
        break;
      default:
        return;
    }
    // The list's own keys: the global shortcuts (Rename, Delete from model) are the tree's.
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    <>
      <div
        ref={list}
        className="tree matrix-list"
        role="listbox"
        aria-label="Matrices"
        tabIndex={0}
        aria-activedescendant={at >= 0 ? `matrix-row-${at}` : undefined}
        onKeyDown={onKeyDown}
        onFocus={(e) => { if (e.target === list.current && cursor === null && rows.length) setCursor(rows[0].tab); }}
      >
        <div className="tree-space" style={{ height: 16 + rows.length * ROW }}>
        {rows.map(({ tab, matrix }, i) => {
          const name = matrixName(matrix);
          const axes = matrixTitle(matrix, mm, model);
          return (
            <div
              key={tab}
              id={`matrix-row-${i}`}
              role="option"
              aria-selected={tab === active}
              className={['tree-row', tab === active ? 'current selected' : '', i === at ? 'cursor' : '', !matrix.name ? 'unnamed' : ''].filter(Boolean).join(' ')}
              style={{ top: 4 + i * ROW, paddingLeft: 8 }}
              data-tab={tab}
              data-tip={axes === name ? name : `${name} — ${axes}`}
              onClick={(e) => {
                if (e.target instanceof HTMLInputElement) return;
                setCursor(tab);
                onOpen(tab);
                list.current?.focus({ preventScroll: true });
              }}
              onDoubleClick={() => onStartRename(tab)}
              onContextMenu={(e) => { e.preventDefault(); setCursor(tab); onMenu(tab, e.clientX, e.clientY); }}
            >
              <span className="twisty" />
              <span className="item-icon matrix"><GridIcon /></span>
              {renaming?.where === 'matrices' && renaming.id === tab ? (
                <InlineEdit
                  className="inline-edit tree-rename"
                  value={matrix.name}
                  label={`Rename ${name}`}
                  escapeKeeps={renaming.created}
                  onCommit={(next) => { store.set({ renaming: null }); onRename(tab, next.trim() || matrix.name); list.current?.focus(); }}
                  onCancel={() => { store.set({ renaming: null }); list.current?.focus(); }}
                />
              ) : (
                <span className="tree-name">{name}</span>
              )}
            </div>
          );
        })}
        </div>
        {rows.length === 0 && (
          <p className="tree-empty">
            No matrices yet. A matrix lists the relationships between two sets of elements, and is saved in the model.
          </p>
        )}
      </div>
      <div className="matrix-list-foot">
        <button className="btn small" onClick={onNew}><PlusIcon />New matrix</button>
      </div>
    </>
  );
}
