// ⌘P: go to any element, relationship or view by name. The search runs in the core; with no
// query the model's views are listed. ↵ opens a view or shows a concept (selected on the canvas
// when the open view shows it); ⇧↵ opens the first view showing the concept.
import { Autocomplete } from '@base-ui/react/autocomplete';
import { useMemo, useRef, useState } from 'react';
import { Modal } from './Dialog';
import { fuzzyMatch } from './fuzzy';
import type { SearchHit, TreeItem } from './model';
import { ItemIcon } from './ModelTree';
import { closeFirst, marked, PaletteItem, PaletteRows, PaletteSearch } from './PaletteSearch';
import { useWorkspace } from './workspaceState';

const LIMIT = 60;

export function GoTo({ onPick, onCreate, onClose }: { onPick(hit: SearchHit, inView: boolean): void; onCreate(name: string): void; onClose(): void }) {
  const { model, mm } = useWorkspace();
  const [query, setQuery] = useState('');
  const highlighted = useRef<SearchHit>(undefined);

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

  const searching = query.trim() !== '';
  const hits = useMemo(() => (searching ? model.search(query, LIMIT) : views), [model, query, searching, views]);

  const pick = (hit: SearchHit, inView: boolean) => {
    closeFirst(onClose, () => onPick(hit, inView));
  };
  const create = () => {
    closeFirst(onClose, () => onCreate(query.trim()));
  };
  const typeLabel = (h: SearchHit) =>
    h.kind === 'view' ? 'View' : mm.elements.find((e) => e.name === h.type)?.label ?? mm.relationships.find((r) => r.name === h.type)?.label ?? h.type;

  // A large model has hundreds of views: only the rows in view are drawn.
  const rows = <PaletteRows<SearchHit> row={(h, i) => (
    <PaletteItem index={i} of={hits.length} value={h} onClick={(e) => pick(h, e.shiftKey)}>
      <ItemIcon kind={h.kind} type={h.type} />
      <span className="palette-label">{searching ? marked(h.name, fuzzyMatch(query, h.name)?.indices ?? []) : h.name}</span>
      {h.folder && <span className="palette-group">{h.folder}</span>}
      <span className="palette-type">{typeLabel(h)}</span>
    </PaletteItem>
  )} />;

  return (
    <Modal className="palette goto" label="Go to" onDismiss={onClose}>
      <PaletteSearch<SearchHit>
        query={query}
        onQuery={setQuery}
        label="Go to element or view"
        placeholder="Go to an element, relationship or view…"
        items={hits}
        onHighlight={(h) => { highlighted.current = h; }}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          // Autocomplete takes a plain ↵ on a result; ⇧↵ and ↵ on no result are ours.
          if (e.shiftKey && highlighted.current) { e.preventDefault(); pick(highlighted.current, true); }
          else if (!hits.length && searching) { e.preventDefault(); create(); }
        }}
      >
        <Autocomplete.List className="palette-list" aria-label="Results">
          {searching ? rows : views.length > 0 && (
            <Autocomplete.Group>
              <Autocomplete.GroupLabel className="palette-heading">Views</Autocomplete.GroupLabel>
              {rows}
            </Autocomplete.Group>
          )}
          {searching && !hits.length && (
            <div className="palette-empty">
              No match.{' '}
              <button className="link-btn palette-create" onClick={create}>Create element “{query.trim()}”…</button>
            </div>
          )}
        </Autocomplete.List>
      </PaletteSearch>
      <div className="palette-foot" aria-hidden="true">
        <span><kbd>↑</kbd><kbd>↓</kbd> navigate</span>
        <span><kbd>↵</kbd> go to</span>
        <span><kbd>⇧↵</kbd> reveal in a view</span>
        <span><kbd>Esc</kbd> close</span>
      </div>
    </Modal>
  );
}
