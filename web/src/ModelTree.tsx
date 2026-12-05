// The sidebar: Views (the diagrams folder) or Model (the typed folders), as a lazily loaded tree
// with its own fixed-row windowing (26px rows, only the visible ones rendered), so a folder of
// 100,000 concepts scrolls like one of ten. Keyboard: arrows, Home/End, Enter.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent } from 'react';
import { ArchimateGlyph, layerToken } from './archimateIcons';
import type { Subject } from './actions';
import { Chevron, DiagramIcon, FileIcon, FolderIcon, PaperIcon } from './icons';
import type { ElementTypeName, ProfileData, RelationshipTypeName, TreeItem } from './model';
import { TREE_DRAG } from './canvasCreate';
import { InlineEdit } from './InlineEdit';
import { RelationshipGlyph } from './RelationshipGlyph';
import { useStore } from './store';
import { useModelRev, useWorkspace } from './workspaceState';

export const ROW = 26;
const OVERSCAN = 8;

interface Row {
  item: TreeItem;
  depth: number;
  parent: string | null;
}

export const subjectOf = (item: TreeItem): Subject => ({ id: item.id, kind: item.kind, name: item.name });

/** Icon for a tree item, search hit or inspector reference. */
export function ItemIcon({ kind, type }: { kind: TreeItem['kind']; type?: string }) {
  const { mm } = useWorkspace();
  if (kind === 'folder') return <span className="item-icon folder"><FolderIcon size={15} /></span>;
  if (kind === 'view') return <span className="item-icon view">{type === 'ArchimateDiagramModel' ? <DiagramIcon /> : <PaperIcon />}</span>;
  if (kind === 'relationship') return <span className="item-icon rel"><RelationshipGlyph type={type as RelationshipTypeName} /></span>;
  const t = mm.elements.find((e) => e.name === type);
  if (kind === 'element' && t) {
    return (
      <span className="item-icon glyph" style={{ '--layer': layerToken(t) } as CSSProperties}>
        <ArchimateGlyph type={t.name as ElementTypeName} />
      </span>
    );
  }
  return <span className="item-icon other"><FileIcon /></span>;
}

/** A specialization's image (an archive entry) as an icon, scaled to fit 16 px (as Archi's
 *  tree draws it); nothing when the file does not hold it. */
export function SpecializationImage({ path }: { path: string }) {
  const url = useWorkspace().model.imageUrl(path);
  return url && <span className="item-icon spec-image"><img src={url} alt="" draggable={false} /></span>;
}

/** The model's specializations by id, read again when an edit may change them. */
export function useProfiles(): Map<string, ProfileData> {
  const { model } = useWorkspace();
  useModelRev(model);
  const list = model.profiles();
  return useMemo(() => new Map(list.map((p) => [p.id, p])), [list]);
}

/** A relationship's label when it has no name: its ends. */
export const itemLabel = (item: Pick<TreeItem, 'name' | 'kind' | 'source' | 'target'>) =>
  item.name || (item.kind === 'relationship' ? `${item.source ?? '?'} → ${item.target ?? '?'}` : '');

export function ModelTree({ onOpenView, onSelect, onMenu }: {
  onOpenView(id: string): void;
  /** A concept or folder was chosen in the tree. */
  onSelect(item: TreeItem): void;
  onMenu(item: TreeItem, x: number, y: number): void;
}) {
  const { model, store, run } = useWorkspace();
  const rev = useModelRev(model);
  const renaming = useStore(store, (s) => s.renaming);
  const mode = useStore(store, (s) => s.sidebarMode);
  const expanded = useStore(store, (s) => s.expanded);
  const subject = useStore(store, (s) => s.subject);
  const active = useStore(store, (s) => s.active);
  const reveal = useStore(store, (s) => s.treeReveal);
  const profiles = useProfiles();
  const scroller = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [height, setHeight] = useState(600);
  const [cursor, setCursor] = useState<string | null>(null);

  // `rev`: the core's caches were cleared by an edit, so read the folders again.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const top = useMemo(() => model.folderChildren(null) ?? [], [model, rev]);
  const diagrams = top.find((f) => f.type === 'diagrams');
  const roots = useMemo(
    () => (mode === 'views' ? (diagrams ? model.folderChildren(diagrams.id) ?? [] : []) : top.filter((f) => f !== diagrams)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mode, model, top, diagrams, rev],
  );

  const rows = useMemo(() => {
    const out: Row[] = [];
    const walk = (items: TreeItem[], depth: number, parent: string | null) => {
      for (const item of items) {
        out.push({ item, depth, parent });
        if (item.kind === 'folder' && expanded.has(item.id)) walk(model.folderChildren(item.id) ?? [], depth + 1, item.id);
      }
    };
    walk(roots, 0, null);
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roots, expanded, model, rev]);
  const indexOf = useMemo(() => new Map(rows.map((r, i) => [r.item.id, i])), [rows]);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setHeight(el.clientHeight));
    ro.observe(el);
    setHeight(el.clientHeight);
    return () => ro.disconnect();
  }, []);

  const scrollTo = useCallback((i: number) => {
    const el = scroller.current;
    if (!el || i < 0) return;
    const y = i * ROW;
    if (y < el.scrollTop) el.scrollTop = y;
    else if (y + ROW > el.scrollTop + el.clientHeight) el.scrollTop = y + ROW - el.clientHeight;
  }, []);

  const toggle = useCallback((id: string, open?: boolean) => {
    store.set((s) => {
      const next = new Set(s.expanded);
      if (open ?? !next.has(id)) next.add(id);
      else next.delete(id);
      return { expanded: next };
    });
  }, [store]);

  // Reveal: expand the folders down to the item, switch sides if asked, scroll to it.
  const pending = useRef<string | null>(null);
  useEffect(() => {
    if (!reveal) return;
    const path = model.locate(reveal.id);
    if (!path) return;
    const isView = path[0] === diagrams?.id;
    store.set((s) => ({ expanded: new Set([...s.expanded, ...path]), sidebarMode: isView ? 'views' : 'model' }));
    pending.current = reveal.id;
    setCursor(reveal.id);
  }, [reveal, model, store, diagrams]);
  useEffect(() => {
    if (pending.current && indexOf.has(pending.current)) {
      const i = indexOf.get(pending.current)!;
      pending.current = null;
      const el = scroller.current;
      // Centre it when it is off screen.
      if (el && (i * ROW < el.scrollTop || i * ROW + ROW > el.scrollTop + el.clientHeight)) el.scrollTop = Math.max(0, i * ROW - el.clientHeight / 2);
    }
  }, [indexOf]);

  const activate = (row: Row) => {
    setCursor(row.item.id);
    if (row.item.kind === 'view') onOpenView(row.item.id);
    else if (row.item.kind === 'folder') {
      toggle(row.item.id);
      onSelect(row.item);
    } else onSelect(row.item);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return; // shortcuts go to the registry
    const i = cursor !== null ? indexOf.get(cursor) ?? -1 : -1;
    const go = (j: number) => {
      const r = rows[Math.max(0, Math.min(rows.length - 1, j))];
      if (!r) return;
      setCursor(r.item.id);
      scrollTo(indexOf.get(r.item.id)!);
      if (r.item.kind !== 'folder' && r.item.kind !== 'view') onSelect(r.item);
    };
    const row = rows[i];
    switch (e.key) {
      case 'ArrowDown': go(i + 1); break;
      case 'ArrowUp': go(i < 0 ? 0 : i - 1); break;
      case 'Home': go(0); break;
      case 'End': go(rows.length - 1); break;
      case 'PageDown': go(i + Math.floor(height / ROW)); break;
      case 'PageUp': go(i - Math.floor(height / ROW)); break;
      case 'ArrowRight':
        if (row?.item.kind === 'folder') {
          if (!expanded.has(row.item.id) && row.item.hasChildren) toggle(row.item.id, true);
          else go(i + 1);
        }
        break;
      case 'ArrowLeft':
        if (row?.item.kind === 'folder' && expanded.has(row.item.id)) toggle(row.item.id, false);
        else if (row?.parent) go(indexOf.get(row.parent) ?? i);
        break;
      case 'Enter':
      case ' ':
        if (row) activate(row);
        break;
      default:
        return;
    }
    e.preventDefault();
    e.stopPropagation();
  };

  const first = Math.max(0, Math.floor(scrollTop / ROW) - OVERSCAN);
  const last = Math.min(rows.length, Math.ceil((scrollTop + height) / ROW) + OVERSCAN);
  const cursorIndex = cursor !== null ? indexOf.get(cursor) : undefined;
  const selectedId = subject?.id;
  const label = mode === 'views' ? 'Views' : 'Model';

  return (
    <div
      ref={scroller}
      className="tree"
      role="tree"
      aria-label={label}
      tabIndex={0}
      aria-activedescendant={cursorIndex !== undefined ? `tree-row-${cursorIndex}` : undefined}
      onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
      onKeyDown={onKeyDown}
      onFocus={() => { if (cursor === null && rows.length) setCursor(rows[0].item.id); }}
      onContextMenu={(e) => {
        // Below the rows of Views, the menu is the Views folder's (New view), as in Archi.
        if (e.defaultPrevented || mode !== 'views' || !diagrams) return;
        e.preventDefault();
        onMenu(diagrams, e.clientX, e.clientY);
      }}
    >
      <div className="tree-space" style={{ height: rows.length * ROW }}>
        {rows.slice(first, last).map((row, k) => {
          const i = first + k;
          const { item, depth } = row;
          const isFolder = item.kind === 'folder';
          const open = isFolder && expanded.has(item.id);
          const label = itemLabel(item);
          const spec = item.specialization ? profiles.get(item.specialization) : undefined;
          return (
            <div
              key={item.id}
              id={`tree-row-${i}`}
              role="treeitem"
              aria-level={depth + 1}
              aria-expanded={isFolder ? open : undefined}
              aria-selected={item.id === selectedId || (item.kind === 'view' && item.id === active)}
              className={[
                'tree-row',
                item.id === selectedId ? 'selected' : '',
                item.kind === 'view' && item.id === active ? 'current' : '',
                i === cursorIndex ? 'cursor' : '',
                !item.used ? 'unused' : '',
                !item.name ? 'unnamed' : '',
              ].filter(Boolean).join(' ')}
              style={{ top: i * ROW, paddingLeft: 8 + depth * 16 }}
              data-id={item.id}
              data-kind={item.kind}
              data-tip={!item.used ? `${label || 'Unnamed'} — not shown in any view` : label || undefined}
              draggable={item.kind === 'element' || item.kind === 'relationship' || (item.kind === 'view' && item.type === 'ArchimateDiagramModel')}
              onDragStart={(e) => {
                // Dropped on a view, a concept is shown there (a view becomes a reference).
                e.dataTransfer.setData(TREE_DRAG, JSON.stringify({ id: item.id, type: item.type }));
                e.dataTransfer.effectAllowed = 'copy';
              }}
              onClick={(e) => {
                if (e.target instanceof HTMLInputElement) return;
                activate(row);
                // Focus follows the clicked pane: keys (F2, ⌫) now act on the tree's item.
                scroller.current?.focus({ preventScroll: true });
              }}
              onContextMenu={(e: MouseEvent) => {
                e.preventDefault();
                setCursor(item.id);
                onMenu(item, e.clientX, e.clientY);
              }}
            >
              <span
                className="twisty"
                onClick={(e) => {
                  if (!isFolder) return;
                  e.stopPropagation();
                  toggle(item.id);
                }}
              >
                {isFolder && item.hasChildren && <Chevron open={open} />}
              </span>
              {spec?.image && model.imageUrl(spec.image) ? <SpecializationImage path={spec.image} /> : <ItemIcon kind={item.kind} type={item.type} />}
              {renaming?.where === 'tree' && renaming.id === item.id ? (
                <InlineEdit
                  className="inline-edit tree-rename"
                  value={item.name}
                  label={`Rename ${label || 'unnamed item'}`}
                  onCommit={(name) => {
                    store.set({ renaming: null });
                    run({ type: 'rename', id: item.id, name });
                    scroller.current?.focus();
                  }}
                  onCancel={() => { store.set({ renaming: null }); scroller.current?.focus(); }}
                />
              ) : (
                <span className="tree-name">{label || <em>Unnamed</em>}</span>
              )}
              {spec && <span className="tree-spec">{spec.name}</span>}
              {isFolder && item.count > 0 && <span className="tree-count">{item.count}</span>}
            </div>
          );
        })}
      </div>
      {rows.length === 0 && <p className="tree-empty">{mode === 'views' ? 'This model has no views.' : 'This model is empty.'}</p>}
    </div>
  );
}
