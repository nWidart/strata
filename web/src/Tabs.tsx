// One tab per open view or relationship matrix. Middle-click or × closes; ⌃Tab cycles; right-click for more.
import { useEffect, useRef } from 'react';
import { CloseIcon, DiagramIcon, GridIcon, PaperIcon } from './icons';
import { matrixTitle } from './matrix';
import { useStore } from './store';
import { useWorkspace } from './workspaceState';

export function Tabs({ onActivate, onClose, onMenu }: { onActivate(id: string): void; onClose(id: string): void; onMenu(id: string, x: number, y: number): void }) {
  const { model, mm, store } = useWorkspace();
  const tabs = useStore(store, (s) => s.tabs);
  const matrices = useStore(store, (s) => s.matrices);
  const active = useStore(store, (s) => s.active);
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    strip.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [active]);
  if (!tabs.length) return null;
  return (
    <div className="tabs" role="tablist" aria-label="Open views" ref={strip}>
      {tabs.map((id) => {
        const v = model.view(id);
        const matrix = matrices.get(id);
        const name = matrix ? matrixTitle(matrix, mm, model) : v?.name || 'Unnamed view';
        return (
          <div
            key={id}
            role="tab"
            tabIndex={id === active ? 0 : -1}
            aria-selected={id === active}
            className={`tab${id === active ? ' active' : ''}`}
            data-tip={name}
            data-view={id}
            onClick={() => onActivate(id)}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') onActivate(id); }}
            onAuxClick={(e) => { if (e.button === 1) { e.preventDefault(); onClose(id); } }}
            onMouseDown={(e) => { if (e.button === 1) e.preventDefault(); }}
            onContextMenu={(e) => { e.preventDefault(); onMenu(id, e.clientX, e.clientY); }}
          >
            <span className="tab-icon">{matrix ? <GridIcon /> : v?.kind === 'archimate' ? <DiagramIcon /> : <PaperIcon />}</span>
            <span className="tab-name">{name}</span>
            <button className="tab-close" aria-label={`Close ${name}`} data-tip="Close (middle-click)" onClick={(e) => { e.stopPropagation(); onClose(id); }}>
              <CloseIcon size={12} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
